# syntax=docker/dockerfile:1.7
# ==============================================================================
# Stage 1: Build patched Selkies Web UI (no npm/git cache in final image)
# ==============================================================================
FROM node:22-slim AS selkies-web-builder

ARG SELKIES_VERSION=2.3.0
ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    python3 \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY scripts/patch-selkies-web-input.py /tmp/patch-selkies-web-input.py
COPY scripts/build-selkies-web.sh /tmp/build-selkies-web.sh
RUN chmod +x /tmp/patch-selkies-web-input.py /tmp/build-selkies-web.sh \
    && /tmp/build-selkies-web.sh "${SELKIES_VERSION}" /opt/selkies/web-patched

# ==============================================================================
# Stage 1b: Build patched docker-compose binary (pinned Go + pinned x/net, x/crypto, otel)
# ==============================================================================
FROM golang:1.26.12-bookworm AS compose-builder

ARG COMPOSE_VERSION=v5.8.1
ARG TARGETARCH

RUN set -eux; \
    git clone --depth=1 --branch "${COMPOSE_VERSION}" https://github.com/docker/compose.git /src/compose; \
    cd /src/compose; \
    go get \
      golang.org/x/net@v0.65.0 \
      golang.org/x/crypto@v0.62.0 \
      go.opentelemetry.io/otel@v1.48.0 \
      go.opentelemetry.io/otel/sdk@v1.48.0 \
      go.opentelemetry.io/otel/trace@v1.48.0; \
    go mod tidy; \
    MOD="$(awk '/^module /{print $2}' go.mod)"; \
    CGO_ENABLED=0 GOOS=linux GOARCH="${TARGETARCH:-amd64}" \
      go build -trimpath \
      -ldflags="-s -w -X ${MOD}/internal.Version=${COMPOSE_VERSION}" \
      -o /out/docker-compose ./cmd

# ==============================================================================
# Stage 2: Fritingo/robot-infra (Ubuntu 24.04 + Selkies 2.3.0 + XRDP + ROS 2 Jazzy)
# ==============================================================================
FROM ubuntu:24.04

ARG ROS_DISTRO=jazzy
ARG SELKIES_VERSION=2.3.0
ARG WEBSOCAT_VERSION=v1.14.2
ARG WEBSOCAT_SHA256_AMD64=cd26f92cb507f620e2d54fe6e126f4dc191f3eee90f2b53bccf07eac0645ec84
ARG WEBSOCAT_SHA256_ARM64=cdd6b0bee24c81c537cb9ef257b433625355e0bbe002235f8df1e70acbd2c1dd
ARG YQ_VERSION=v4.55.1
ARG YQ_SHA256_AMD64=6e92be74575f4a03255b0aff9f7fcba37071a26c955387d4f62ca21ed4e190e9
ARG YQ_SHA256_ARM64=69d0349df0e6b6bcedc7261d4672c09169505fbbbce277e4a20dcec8ee7580e9
ARG DEBIAN_FRONTEND=noninteractive

USER root

# ==============================================================================
# 1. 基礎系統、GPU EGL/Vulkan/pixelflux 依賴、輕量桌面 (XFCE)、XRDP、OpenSSH、Rootless Podman、Python 與輕量瀏覽器
# ==============================================================================
RUN printf '%s\n' \
      'path-exclude /usr/share/doc/*' \
      'path-exclude /usr/share/man/*' \
      'path-exclude /usr/share/info/*' \
      'path-exclude /usr/share/lintian/*' \
      'path-exclude /usr/share/linda/*' \
      'path-exclude /usr/share/gtk-doc/*' \
      > /etc/dpkg/dpkg.cfg.d/01_nodoc \
    && apt-get update \
    && apt-get upgrade -y --no-install-recommends \
      -o Dpkg::Options::="--force-confdef" \
      -o Dpkg::Options::="--force-confold" \
    && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    gnupg2 \
    lsb-release \
    locales \
    sudo \
    supervisor \
    git \
    tmux \
    vim-tiny \
    iproute2 \
    openssh-server \
    # X11 / 虛擬顯示 / 輕量桌面 / XRDP / 音訊（供 selkies 與 XRDP session 啟動完整桌面）
    xvfb \
    x11-xserver-utils \
    x11-utils \
    x11-xkb-utils \
    xkb-data \
    xauth \
    dbus-x11 \
    xfce4 \
    xfce4-terminal \
    xrdp \
    xorgxrdp \
    xserver-xorg-core \
    openssl \
    fonts-wqy-zenhei \
    pulseaudio \
    pulseaudio-utils \
    epiphany-browser \
    # NVIDIA EGL / OpenGL / Vulkan 與 Selkies pixelflux 擷取引擎必要系統函式庫
    libegl1 \
    libgl1 \
    libgles2 \
    libglvnd0 \
    libglx-mesa0 \
    libvulkan1 \
    libgbm1 \
    libpixman-1-0 \
    libxkbcommon0 \
    vulkan-tools \
    mesa-utils \
    # Rootless Podman
    podman \
    netavark \
    aardvark-dns \
    iptables \
    passt \
    slirp4netns \
    uidmap \
    fuse-overlayfs \
    # Python venv/pip 與桌面剪貼簿/自動化工具
    python3-venv \
    python3-pip \
    xdotool \
    xclip \
    netcat-openbsd \
    && locale-gen en_US.UTF-8 \
    && rm -f /etc/ssh/ssh_host_* \
             /etc/ssl/private/ssl-cert-snakeoil.key \
             /etc/ssl/certs/ssl-cert-snakeoil.pem \
             /etc/xrdp/cert.pem /etc/xrdp/key.pem \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/*

ENV LANG=en_US.UTF-8 \
    LC_ALL=en_US.UTF-8 \
    ROS_DISTRO=${ROS_DISTRO}

# 固定容器帳號 dev (UID 1000 / GID 1000 / Home /home/dev) 與最小權限 sudoers
RUN if id -u ubuntu >/dev/null 2>&1; then \
      usermod -l dev -d /home/dev -m ubuntu \
      && groupmod -n dev ubuntu; \
    elif ! id -u dev >/dev/null 2>&1; then \
      groupadd -g 1000 dev \
      && useradd -m -s /bin/bash -u 1000 -g 1000 -d /home/dev dev; \
    fi \
    && usermod -s /bin/bash -aG video,audio dev \
    && (getent group render >/dev/null && usermod -aG render dev || true) \
    && rm -f /etc/sudoers.d/ubuntu \
    && printf '%s\n' \
         'dev ALL=(root) NOPASSWD: /usr/sbin/chpasswd, /sbin/chpasswd, /usr/sbin/xrdp, /sbin/xrdp, /usr/sbin/xrdp-sesman, /sbin/xrdp-sesman, /usr/bin/mkdir, /bin/mkdir, /usr/bin/chown, /bin/chown, /usr/bin/chmod, /bin/chmod' \
         > /etc/sudoers.d/dev \
    && chmod 0440 /etc/sudoers.d/dev \
    && visudo -cf /etc/sudoers.d/dev

# ==============================================================================
# 2. 安裝 ROS 2 Jazzy Desktop + 完整 MoveIt 2 + ros2_control
# ==============================================================================
RUN curl -sSL https://raw.githubusercontent.com/ros/rosdistro/master/ros.key \
      -o /usr/share/keyrings/ros-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/ros-archive-keyring.gpg] http://packages.ros.org/ros2/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME}") main" \
      > /etc/apt/sources.list.d/ros2.list \
    && apt-get update && apt-get install -y --no-install-recommends \
      ros-${ROS_DISTRO}-desktop \
      ros-${ROS_DISTRO}-moveit \
      ros-${ROS_DISTRO}-moveit-py \
      ros-${ROS_DISTRO}-moveit-servo \
      ros-${ROS_DISTRO}-moveit-visual-tools \
      ros-${ROS_DISTRO}-moveit-resources-panda-moveit-config \
      ros-${ROS_DISTRO}-vision-msgs \
      ros-${ROS_DISTRO}-ros2-control \
      ros-${ROS_DISTRO}-ros2-controllers \
      python3-colcon-common-extensions \
      python3-rosdep \
      python3-vcstool \
      build-essential \
    && (rosdep init || true) \
    && apt-get autoremove --purge -y \
    && rm -rf /usr/share/doc/* /usr/share/man/* /usr/share/info/* /usr/share/javascript/mathjax/* /var/lib/apt/lists/* /var/cache/apt/*

# Patch Ruby default gems (zlib >=3.3.1 for CVE-2026-27820, erb >=6.1.0 for GHSA-q339-8rmv-2mhv)
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ruby-dev; \
    gem install --no-document zlib erb; \
    rm -rf /usr/lib/ruby/gems/3.2.0/specifications/default/zlib-*.gemspec \
           /usr/lib/ruby/gems/3.2.0/specifications/default/erb-*.gemspec \
           /usr/lib/ruby/gems/3.2.0/gems/zlib-3.0.* \
           /usr/lib/ruby/gems/3.2.0/gems/erb-4.0.* \
           /usr/lib/*/ruby/3.2.0/zlib.so \
           /usr/lib/ruby/3.2.0/erb.rb \
           /usr/lib/ruby/3.2.0/erb; \
    ruby -rzlib -rerb -e 'puts "RUBY_PATCHED zlib=#{Zlib::VERSION} erb=#{ERB::VERSION}"'; \
    apt-get purge -y ruby-dev; \
    apt-get autoremove --purge -y; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/* /root/.local/share/gem /root/.gem

# ==============================================================================
# 3. 安裝官方 Selkies v2.3.0 .deb（安裝至 /opt/selkies 與 /usr/bin/selkies）
# ==============================================================================
RUN set -eux; \
    ARCH="$(dpkg --print-architecture)"; \
    PKG="selkies-${SELKIES_VERSION}-${ARCH}.deb"; \
    BASE_URL="https://github.com/selkies-project/selkies/releases/download/${SELKIES_VERSION}"; \
    mkdir -p /tmp/selkies-pkg; \
    cd /tmp/selkies-pkg; \
    curl -fsSLO "${BASE_URL}/${PKG}"; \
    curl -fsSLO "${BASE_URL}/SHA256SUMS"; \
    sha256sum --check --ignore-missing SHA256SUMS; \
    apt-get update; \
    apt-get install -y --no-install-recommends "./${PKG}"; \
    rm -rf /tmp/selkies-pkg /var/lib/apt/lists/*; \
    if [ -x /opt/selkies/libexec/selkies/Xvfb ] && [ ! -x /opt/selkies/libexec/selkies/Xvfb.real ]; then \
      mv /opt/selkies/libexec/selkies/Xvfb /opt/selkies/libexec/selkies/Xvfb.real; \
      printf '#!/bin/sh\nexec /opt/selkies/libexec/selkies/Xvfb.real "$@" -r\n' > /opt/selkies/libexec/selkies/Xvfb; \
      chmod 0755 /opt/selkies/libexec/selkies/Xvfb; \
    fi; \
    rm -f /opt/selkies/lib/selkies/preload/*_32.so /usr/lib/i386-linux-gnu/selkies_*; \
    /usr/bin/selkies --version | grep -q "2.3.0"

# ==============================================================================
# 4. 安裝 websocat（支援 Ingress /ssh WebSocket 隧道）
# ==============================================================================
RUN set -eux; \
    ARCH="$(uname -m)"; \
    case "${ARCH}" in \
      x86_64)  WS_ARCH="x86_64-unknown-linux-musl"; WS_SHA256="${WEBSOCAT_SHA256_AMD64}" ;; \
      aarch64) WS_ARCH="aarch64-unknown-linux-musl"; WS_SHA256="${WEBSOCAT_SHA256_ARM64}" ;; \
      *) echo "Unsupported architecture: ${ARCH}" && exit 1 ;; \
    esac; \
    curl -fsSL "https://github.com/vi/websocat/releases/download/${WEBSOCAT_VERSION}/websocat.${WS_ARCH}" \
      -o /usr/local/bin/websocat; \
    echo "${WS_SHA256}  /usr/local/bin/websocat" | sha256sum -c -; \
    chmod 0755 /usr/local/bin/websocat

# ==============================================================================
# 5. Python pip 設定、pillow/msgpack 安全更新、yq 與 sudo-root
# ==============================================================================
RUN set -eux; \
    printf '[global]\nbreak-system-packages = true\n' > /etc/pip.conf; \
    chmod 0644 /etc/pip.conf; \
    pip3 install --no-cache-dir --upgrade "pillow>=13.0.0" "msgpack>=1.2.4"; \
    ARCH="$(dpkg --print-architecture)"; \
    case "${ARCH}" in \
      amd64) YQ_SHA256="${YQ_SHA256_AMD64}" ;; \
      arm64) YQ_SHA256="${YQ_SHA256_ARM64}" ;; \
      *) echo "Unsupported architecture: ${ARCH}" && exit 1 ;; \
    esac; \
    curl -fsSL "https://github.com/mikefarah/yq/releases/download/${YQ_VERSION}/yq_linux_${ARCH}" -o /usr/bin/yq; \
    echo "${YQ_SHA256}  /usr/bin/yq" | sha256sum -c -; \
    chmod 0755 /usr/bin/yq; \
    if [ -f /usr/bin/sudo ] && [ ! -L /usr/bin/sudo ]; then \
      chmod 4755 /usr/bin/sudo; \
      ln -snf /usr/bin/sudo /usr/bin/sudo-root; \
    fi

COPY config/containers.conf /etc/containers/containers.conf
COPY config/storage.conf /etc/containers/storage.conf
COPY config/registries.conf /etc/containers/registries.conf

# Single-UID Rootless Podman：清空 /etc/subuid 與 /etc/subgid，搭配 storage.conf 的 ignore_chown_errors="true"
RUN : > /etc/subuid && : > /etc/subgid && chmod 0644 /etc/subuid /etc/subgid

# ==============================================================================
# 5.5 ROS 2 FastDDS Localhost 設定（Pod ↔ Podman ↔ Isaac Sim 跨 /dev/shm UDPv4）
# ==============================================================================
RUN mkdir -p /etc/ros
COPY config/fastdds-localhost.xml /etc/ros/fastdds-localhost.xml
COPY config/fastdds-shm.xml /etc/ros/fastdds-shm.xml
RUN chmod 0644 /etc/ros/fastdds-localhost.xml /etc/ros/fastdds-shm.xml

RUN mkdir -p /etc/vulkan/icd.d /etc/vulkan/implicit_layer.d /usr/share/glvnd/egl_vendor.d
COPY config/nvidia_icd.json /etc/vulkan/icd.d/nvidia_icd.json
COPY config/nvidia_layers.json /etc/vulkan/implicit_layer.d/nvidia_layers.json
COPY config/10_nvidia.json /usr/share/glvnd/egl_vendor.d/10_nvidia.json
RUN chmod 0644 /etc/vulkan/icd.d/nvidia_icd.json /etc/vulkan/implicit_layer.d/nvidia_layers.json /usr/share/glvnd/egl_vendor.d/10_nvidia.json \
    && test -s /etc/vulkan/icd.d/nvidia_icd.json \
    && test -s /etc/vulkan/implicit_layer.d/nvidia_layers.json \
    && test -s /usr/share/glvnd/egl_vendor.d/10_nvidia.json

# ==============================================================================
# 6. 全域 Shell 環境初始化（掛載空白個人 PVC 依然自動載入）
# ==============================================================================
COPY config/99-robotics-env.sh /etc/profile.d/99-robotics-env.sh

RUN test -s /etc/profile.d/99-robotics-env.sh \
    && chmod 0644 /etc/profile.d/99-robotics-env.sh \
    && echo 'source /etc/profile.d/99-robotics-env.sh' >> /etc/bash.bashrc \
    && sed -i 's|^PATH="\(.*\)"|PATH="/opt/ros/jazzy/bin:\1"|' /etc/environment \
    && printf '%s\n' \
      'BASH_ENV=/etc/profile.d/99-robotics-env.sh' \
      'ROS_DISTRO=jazzy' \
      'RMW_IMPLEMENTATION=rmw_fastrtps_cpp' \
      'ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET' \
      'FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml' \
      'FASTDDS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml' \
      'DOCKER_HOST=unix:///run/user/1000/podman.sock' \
      >> /etc/environment \
    && bash -c 'source /opt/ros/jazzy/setup.bash && env | grep -E "^(AMENT_PREFIX_PATH|PYTHONPATH|LD_LIBRARY_PATH|ROS_VERSION|ROS_PYTHON_VERSION)="' >> /etc/environment

# ==============================================================================
# 7. Node.js 22 LTS + Blender 4.5 LTS + MCP for Blender
# ==============================================================================
COPY scripts/install-blender-mcp.sh /tmp/install-blender-mcp.sh
COPY config/blender/99_enable_blender_mcp.py /tmp/99_enable_blender_mcp.py
COPY config/npm-tar-v7-shim.js /tmp/npm-tar-v7-shim.js
RUN chmod +x /tmp/install-blender-mcp.sh \
    && /tmp/install-blender-mcp.sh \
    && echo '/opt/mcp-for-blender/lib/python3.12/site-packages' > /usr/local/lib/python3.12/dist-packages/blender_mcp.pth \
    # Upgrade npm bundled tar to >=8.1.10 (fixes 21 HIGH CVEs CVE-2026-140118..CVE-2026-140252) with CJS v7 shim
    && mkdir -p /tmp/npm-tar8-patch \
    && npm --prefix /tmp/npm-tar8-patch install --no-audit --no-fund tar@8.1.10 \
    && rm -rf /usr/local/lib/node_modules/npm/node_modules/tar \
    && cp -a /tmp/npm-tar8-patch/node_modules/tar /usr/local/lib/node_modules/npm/node_modules/tar \
    && cp /tmp/npm-tar-v7-shim.js /usr/local/lib/node_modules/npm/node_modules/tar/dist/commonjs/v7-shim.js \
    && node -e 'const fs=require("fs"),p="/usr/local/lib/node_modules/npm/node_modules/tar/package.json",pkg=JSON.parse(fs.readFileSync(p,"utf8"));pkg.main="./dist/commonjs/v7-shim.js";if(pkg.exports&&pkg.exports["."]&&pkg.exports["."].require){if(typeof pkg.exports["."].require==="string")pkg.exports["."].require="./dist/commonjs/v7-shim.js";else pkg.exports["."].require.default="./dist/commonjs/v7-shim.js";}fs.writeFileSync(p,JSON.stringify(pkg,null,2)+"\n");' \
    && rm -rf /tmp/npm-tar8-patch /tmp/npm-tar-v7-shim.js \
    && find /usr/local/lib/node_modules/npm -type d \( -name 'docs' -o -name 'doc' -o -name 'man' -o -name 'test' -o -name 'tests' \) -exec rm -rf {} + \
    && find /usr/local/lib/node_modules/npm -type f \( -name '*.md' -o -name 'CHANGELOG*' \) -delete \
    && npm cache clean --force \
    && rm -rf /root/.npm \
    && node --version && npm --version && npx --version \
    # Remove pip from locked root-owned Blender/MCP venvs (eliminates pip/_vendor/bom.cdx.json setuptools@70.3.0 CVE-2025-47273; system pip3 stays intact)
    && /opt/mcp-for-blender/bin/python3 -m pip uninstall -y pip \
    && /opt/blender/4.5/python/bin/python3.11 -m pip uninstall -y pip \
    && find /opt/blender /opt/mcp-for-blender \( -type d -name '__pycache__' -o -type f -name '*.pyc' \) -exec rm -rf {} + \
    && rm -rf /root/.cache /tmp/install-blender-mcp.sh /tmp/99_enable_blender_mcp.py \
    && /opt/mcp-for-blender/bin/python3 -B -c "import blender_mcp.server; print('MCP_OK')" \
    && blender --version

COPY --from=selkies-web-builder /opt/selkies/web-patched /opt/selkies/web-patched

COPY --chmod=0755 scripts/browser /usr/local/bin/browser
RUN mkdir -p /usr/local/share/applications \
    && printf '%s\n' \
      '[Desktop Entry]' \
      'Version=1.0' \
      'Name=Web Browser' \
      'GenericName=Web Browser' \
      'Comment=Browse the Web' \
      'Exec=/usr/local/bin/browser %U' \
      'Icon=org.gnome.Epiphany' \
      'Terminal=false' \
      'Type=Application' \
      'Categories=Network;WebBrowser;' \
      'MimeType=text/html;text/xml;application/xhtml+xml;x-scheme-handler/http;x-scheme-handler/https;' \
      > /usr/local/share/applications/browser.desktop \
    && chmod 0644 /usr/local/share/applications/browser.desktop \
    && cp /usr/local/share/applications/browser.desktop /usr/share/applications/browser.desktop \
    && if [ -x /usr/bin/epiphany ] && [ ! -x /usr/bin/epiphany.real ]; then \
         mv /usr/bin/epiphany /usr/bin/epiphany.real; \
         ln -snf /usr/local/bin/browser /usr/bin/epiphany; \
       fi \
    && if [ -f /usr/share/applications/org.gnome.Epiphany.desktop ]; then \
         sed -i 's|^Exec=.*|Exec=/usr/local/bin/browser %U|g; s|^Name=Web$|Name=Web Browser (Epiphany)|; /^DBusActivatable=/d' /usr/share/applications/org.gnome.Epiphany.desktop; \
       fi \
    && if [ -f /usr/share/xfce4/helpers/epiphany.desktop ]; then \
         sed -i 's|^X-XFCE-Binaries=.*|X-XFCE-Binaries=/usr/local/bin/browser;epiphany;org.gnome.Epiphany;|' /usr/share/xfce4/helpers/epiphany.desktop; \
       fi \
    && ln -snf /usr/local/bin/browser /usr/local/bin/epiphany \
    && if [ -f /etc/xdg/xfce4/helpers.rc ] && grep -q '^WebBrowser=' /etc/xdg/xfce4/helpers.rc; then \
         sed -i 's/^WebBrowser=.*/WebBrowser=epiphany/' /etc/xdg/xfce4/helpers.rc; \
       else \
         mkdir -p /etc/xdg/xfce4 && echo 'WebBrowser=epiphany' >> /etc/xdg/xfce4/helpers.rc; \
       fi \
    && update-alternatives --install /usr/bin/x-www-browser x-www-browser /usr/local/bin/browser 100

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/*

COPY --chmod=0755 scripts/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY scripts/init-perms.sh /usr/local/bin/init-perms.sh
COPY scripts/start-selkies-session.sh /usr/local/bin/start-selkies.sh
COPY scripts/start-sshd.sh /usr/local/bin/start-sshd.sh
COPY scripts/mig-podman /usr/local/bin/mig-podman
COPY --chmod=0755 scripts/start-podman-service.sh /usr/local/bin/start-podman-service.sh
COPY --chmod=0755 scripts/podman-prune-safe /usr/local/bin/podman-prune-safe
COPY --chmod=0755 scripts/tenant-gpu-status.sh /usr/local/bin/tenant-gpu-status
COPY scripts/launch-isaac-sim /usr/local/bin/launch-isaac-sim
COPY scripts/blender-mcp-launch /usr/local/bin/blender-mcp-launch
RUN mkdir -p /run/sshd /run/user/1000 /etc/supervisor/conf.d \
    && chown dev:dev /run/sshd \
    && chown 1000:1000 /run/user/1000 \
    && chmod 0700 /run/user/1000 \
    && chmod 0755 \
    /run/sshd \
    /usr/local/bin/init-perms.sh \
    /usr/local/bin/start-selkies.sh \
    /usr/local/bin/start-sshd.sh \
    /usr/local/bin/mig-podman \
    /usr/local/bin/launch-isaac-sim \
    /usr/local/bin/blender-mcp-launch \
    && ln -snf /usr/local/bin/mig-podman /usr/local/bin/docker

COPY --from=compose-builder /out/docker-compose /usr/local/bin/docker-compose
RUN chmod 0755 /usr/local/bin/docker-compose \
    && mkdir -p /usr/libexec/docker/cli-plugins \
    && ln -snf /usr/local/bin/docker-compose /usr/libexec/docker/cli-plugins/docker-compose \
    && /usr/local/bin/docker-compose version

# 建立專為非 Root (dev) 設計的乾淨 supervisord.conf（pid/sock/log 全寫入 /tmp）
COPY supervisor/supervisord-nonroot.conf /etc/supervisor/supervisord.conf
RUN mkdir -p /etc/xdg/xfce4/xfconf/xfce-perchannel-xml
COPY config/xfwm4.xml /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/xfwm4.xml
COPY config/keyboards.xml /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/keyboards.xml
RUN test -s /etc/profile.d/99-robotics-env.sh && test -s /etc/supervisor/supervisord.conf \
    && ln -snf /etc/supervisor/supervisord.conf /etc/supervisord.conf \
    && rm -f /etc/ssh/sshd_config.d/*.conf || true \
    && sed -i 's/^session\s\+required\s\+pam_loginuid.so/#session required pam_loginuid.so/' /etc/pam.d/sshd \
    && sed -i 's/^session\s\+required\s\+pam_limits.so/#session required pam_limits.so/' /etc/pam.d/sshd

COPY supervisor/init-perms.conf /etc/supervisor/conf.d/init-perms.conf
COPY supervisor/podman.conf /etc/supervisor/conf.d/podman.conf
COPY supervisor/selkies.conf /etc/supervisor/conf.d/selkies.conf
COPY supervisor/sshd.conf /etc/supervisor/conf.d/sshd.conf
COPY supervisor/ssh-ws.conf /etc/supervisor/conf.d/ssh-ws.conf
COPY supervisor/xrdp-sesman.conf /etc/supervisor/conf.d/xrdp-sesman.conf
COPY supervisor/xrdp.conf /etc/supervisor/conf.d/xrdp.conf

# ==============================================================================
# 7b. Air-Gapped Selkies 設定與 XRDP Server (非 Root + 啟動動態 TLS 金鑰)
# ==============================================================================
RUN mkdir -p /etc/selkies
COPY config/rtc-config-airgap.json /etc/selkies/rtc-config.json
COPY config/apps-catalog-airgap.yml /etc/selkies/apps-catalog.yml

RUN sed -i 's/^session\s\+required\s\+pam_loginuid.so/#session required pam_loginuid.so/' /etc/pam.d/xrdp-sesman \
    && sed -i 's/^session\s\+required\s\+pam_limits.so/#session required pam_limits.so/' /etc/pam.d/xrdp-sesman \
    && printf 'allowed_users=anybody\nneeds_root_rights=no\n' > /etc/X11/Xwrapper.config \
    && rm -f /etc/xrdp/cert.pem /etc/xrdp/key.pem \
             /etc/ssh/ssh_host_* \
             /etc/ssl/private/ssl-cert-snakeoil.key /etc/ssl/certs/ssl-cert-snakeoil.pem \
    && xrdp-keygen xrdp /etc/xrdp/rsakeys.ini \
    && chmod 0644 /etc/xrdp/rsakeys.ini

COPY config/xrdp/xrdp.ini /etc/xrdp/xrdp.ini
COPY config/xrdp/sesman.ini /etc/xrdp/sesman.ini
COPY --chmod=0755 scripts/xrdp-startwm.sh /etc/xrdp/startwm.sh
COPY --chmod=0755 scripts/start-xrdp-sesman.sh /usr/local/bin/start-xrdp-sesman.sh
COPY --chmod=0755 scripts/start-xrdp.sh /usr/local/bin/start-xrdp.sh
COPY supervisor/rdp-ws.conf /etc/supervisor/conf.d/rdp-ws.conf
COPY --chmod=0755 scripts/start-rdp-ws.sh /usr/local/bin/start-rdp-ws.sh

RUN mkdir -p /opt/isaac-assets /opt/robot-skills && chmod 0755 /opt/isaac-assets /opt/robot-skills

# ==============================================================================
# 8. NVIDIA Container Toolkit、Selkies 2.3.0 與 ROS 2 預設環境變數
# ==============================================================================
ENV NVIDIA_VISIBLE_DEVICES=all \
    NVIDIA_DRIVER_CAPABILITIES=all \
    SELKIES_SESSION=xfce \
    SELKIES_PORT=8080 \
    SELKIES_MODE=websockets \
    SELKIES_ENABLE_DUAL_MODE=true \
    SELKIES_ENABLE_HTTPS=false \
    SELKIES_ENABLE_BASIC_AUTH=true \
    SELKIES_ENCODER=h264enc,h265enc,vp9enc,av1enc,jpeg \
    SELKIES_WEB_ROOT=/opt/selkies/web-patched \
    SELKIES_QUARANTINE_XDG=off \
    SELKIES_FRAMERATE=30 \
    SELKIES_VIDEO_BITRATE=4000 \
    SELKIES_ENABLE_RESIZE=true \
    SELKIES_WEBRTC_ICE_LITE=false \
    SELKIES_WEBRTC_PACER=false \
    SELKIES_WEBRTC_UDP_MUX_PORT=0 \
    SELKIES_RTC_CONFIG_JSON=/etc/selkies/rtc-config.json \
    SELKIES_APPS_CATALOG=/etc/selkies/apps-catalog.yml \
    SELKIES_UI_SIDEBAR_SHOW_APPS=false \
    SELKIES_AIRGAPPED=true \
    SELKIES_ENABLE_INTERPOSERS=false \
    XRDP_ENABLED=true \
    XRDP_PORT=3389 \
    XRDP_WS_PORT=3390 \
    SSH_ENABLED=true \
    SSH_PORT=2222 \
    SSH_WS_PORT=2223 \
    ROS_DOMAIN_ID=0 \
    RMW_IMPLEMENTATION=rmw_fastrtps_cpp \
    ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET \
    FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml \
    FASTDDS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml \
    BASH_ENV=/etc/profile.d/99-robotics-env.sh \
    DOCKER_HOST=unix:///run/user/1000/podman.sock \
    PODMAN_SOCKET_ENABLED=true \
    BROWSER=/usr/local/bin/browser \
    WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 \
    WEBKIT_DISABLE_DMABUF_RENDERER=1 \
    ISAAC_ASSETS_RO_DIR=/opt/isaac-assets \
    ROBOT_SKILL_DIR=/opt/robot-skills \
    BLENDER_MCP_PORT=9876 \
    ISAAC_SIM_API_PORT=8226 \
    OMNI_KIT_TELEMETRY_ENABLED=0 \
    PATH="/opt/ros/jazzy/bin:${PATH}"

RUN rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt/* /var/log/*.log /root/.cache /tmp/* \
    /usr/share/doc/* /usr/share/man/* /usr/share/info/* \
    && if [ -d /usr/share/locale ]; then \
         find /usr/share/locale -mindepth 1 -maxdepth 1 \
           ! -name 'en*' ! -name 'zh*' ! -name 'C*' ! -name 'locale.alias' -exec rm -rf {} +; \
       fi

USER 1000:1000
WORKDIR /home/dev

EXPOSE 8080 3389 3390 2222 2223

CMD ["/usr/local/bin/entrypoint.sh"]
