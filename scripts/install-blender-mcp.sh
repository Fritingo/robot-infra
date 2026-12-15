#!/usr/bin/env bash
set -euxo pipefail

NODE_VERSION="${NODE_VERSION:-22.24.0}"
BLENDER_VERSION="${BLENDER_VERSION:-4.5.17}"
BLENDER_SERIES="${BLENDER_SERIES:-4.5}"
MCP_FOR_BLENDER_VERSION="${MCP_FOR_BLENDER_VERSION:-2.4.1}"

ARCH="$(dpkg --print-architecture)"
case "${ARCH}" in
  amd64) NODE_ARCH="x64" ;;
  arm64) NODE_ARCH="arm64" ;;
  *)
    echo "Unsupported architecture: ${ARCH}" >&2
    exit 1
    ;;
esac

# 1. Node.js 22 LTS + npm/npx
NODE_TARBALL="/tmp/node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz" -o "${NODE_TARBALL}"
tar -xJf "${NODE_TARBALL}" --strip-components=1 -C /usr/local --no-same-owner
rm -f "${NODE_TARBALL}"
npm install -g npm@latest --no-audit --no-fund
mkdir -p /tmp/npm-tar-patch
npm --prefix /tmp/npm-tar-patch install --no-audit --no-fund tar@7.5.24
rm -rf /usr/local/lib/node_modules/npm/node_modules/tar
cp -a /tmp/npm-tar-patch/node_modules/tar /usr/local/lib/node_modules/npm/node_modules/tar
rm -rf /tmp/npm-tar-patch
rm -rf /usr/local/bin/corepack /usr/local/lib/node_modules/corepack
find /usr/local/lib/node_modules/npm -type d \( -name 'docs' -o -name 'doc' -o -name 'man' -o -name 'test' -o -name 'tests' \) -exec rm -rf {} +
find /usr/local/lib/node_modules/npm -type f \( -name '*.md' -o -name 'CHANGELOG*' \) -delete
npm cache clean --force
rm -rf /root/.npm
node --version && npm --version && npx --version

# 2. Blender 4.5.17 LTS
if [ "${ARCH}" = "amd64" ]; then
  BLENDER_TARBALL="/tmp/blender-${BLENDER_VERSION}-linux-x64.tar.xz"
  curl -fsSL "https://download.blender.org/release/Blender${BLENDER_SERIES}/blender-${BLENDER_VERSION}-linux-x64.tar.xz" -o "${BLENDER_TARBALL}"
  mkdir -p /opt/blender
  tar -xJf "${BLENDER_TARBALL}" --strip-components=1 -C /opt/blender --no-same-owner
  rm -f "${BLENDER_TARBALL}"
  /opt/blender/${BLENDER_SERIES}/python/bin/python3.11 -m pip install --no-cache-dir --upgrade \
    "urllib3>=2.8.0" "setuptools>=83.0.0" "requests>=2.33.0" "idna>=3.15" "pip>=26.2.0"
  ln -sf /opt/blender/blender /usr/local/bin/blender

  mkdir -p /usr/share/applications
  cat <<'EOF' > /usr/share/applications/blender.desktop
[Desktop Entry]
Name=Blender
GenericName=3D Modeler
Comment=3D modeling, animation, rendering and post-production
Exec=/usr/local/bin/blender %f
Icon=blender
Terminal=false
Type=Application
Categories=Graphics;3DGraphics;
MimeType=application/x-blender;
EOF
else
  apt-get update && apt-get install -y --no-install-recommends blender && rm -rf /var/lib/apt/lists/*
fi
blender --version

# 3. MCP for Blender (mcp-for-blender + blender-mcp)
python3 -m venv /opt/mcp-for-blender
/opt/mcp-for-blender/bin/pip install --no-cache-dir --upgrade \
  "pip>=26.2.0" "setuptools>=83.0.0" "urllib3>=2.8.0" "idna>=3.15" "requests>=2.33.0"
/opt/mcp-for-blender/bin/pip install --no-cache-dir \
  "mcp-for-blender==${MCP_FOR_BLENDER_VERSION}" \
  "blender-mcp"

ln -sf /opt/mcp-for-blender/bin/mcp-for-blender /usr/local/bin/mcp-for-blender

if [ -x /opt/mcp-for-blender/bin/blender-mcp ]; then
  ln -sf /opt/mcp-for-blender/bin/blender-mcp /usr/local/bin/blender-mcp
else
  cat <<'EOF' > /usr/local/bin/blender-mcp
#!/usr/bin/env bash
exec /opt/mcp-for-blender/bin/mcp-for-blender "$@"
EOF
  chmod 0755 /usr/local/bin/blender-mcp
fi

ADDON_SRC="$(find /opt/mcp-for-blender/lib -path '*/site-packages/blender_mcp/bundled/addon.py' -print -quit)"
if [ -z "${ADDON_SRC}" ] || [ ! -f "${ADDON_SRC}" ]; then
  echo "ERROR: bundled addon.py not found under /opt/mcp-for-blender/lib" >&2
  exit 1
fi

install -d -m 0755 /usr/share/blender-mcp
install -m 0644 "${ADDON_SRC}" /usr/share/blender-mcp/addon.py

ADDONS_DIR="/opt/blender/${BLENDER_SERIES}/scripts/addons_core"
STARTUP_DIR="/opt/blender/${BLENDER_SERIES}/scripts/startup"
if [ ! -d "${ADDONS_DIR}" ]; then
  DETECTED_ADDONS="$(find /usr/share/blender -maxdepth 3 -type d -name 'addons*' -print -quit || true)"
  if [ -n "${DETECTED_ADDONS}" ]; then
    ADDONS_DIR="${DETECTED_ADDONS}"
    STARTUP_DIR="$(dirname "${DETECTED_ADDONS}")/startup"
  fi
fi

install -d -m 0755 "${ADDONS_DIR}" "${STARTUP_DIR}"
install -m 0644 "${ADDON_SRC}" "${ADDONS_DIR}/blender_mcp_addon.py"
install -m 0644 /tmp/99_enable_blender_mcp.py "${STARTUP_DIR}/99_enable_blender_mcp.py"

# 4. Slim Node.js, Blender, and Python caches without removing runtime features
rm -rf /usr/local/include/node /usr/local/CHANGELOG.md /usr/local/README.md
if [ -d "/opt/blender/${BLENDER_SERIES}/datafiles/locale" ]; then
  find "/opt/blender/${BLENDER_SERIES}/datafiles/locale" -mindepth 1 -maxdepth 1 \
    ! -name 'en*' ! -name 'zh_*' ! -name 'languages' -exec rm -rf {} +
fi
rm -rf /opt/blender/${BLENDER_SERIES}/python/lib/python*/test \
       /opt/blender/${BLENDER_SERIES}/python/lib/python*/idlelib \
       /opt/blender/${BLENDER_SERIES}/python/lib/python*/tkinter \
       /opt/blender/${BLENDER_SERIES}/python/lib/python*/ensurepip \
       /opt/blender/blender-thumbnailer
find /opt/blender /opt/mcp-for-blender \( -type d -name '__pycache__' -o -type f -name '*.pyc' \) -exec rm -rf {} +
rm -rf /root/.cache /root/.npm

/opt/mcp-for-blender/bin/python3 -B -c "import blender_mcp.server; print('MCP_OK')"
