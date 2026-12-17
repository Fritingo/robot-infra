#!/usr/bin/env bash
set -euo pipefail

if [ "${PODMAN_SOCKET_ENABLED:-true}" != "true" ]; then
  echo "[start-podman-service] PODMAN_SOCKET_ENABLED=${PODMAN_SOCKET_ENABLED}; skipping podman system service." >&2
  exit 0
fi

if [ "${STRICT_UNPRIVILEGED:-false}" = "true" ]; then
  echo "[start-podman-service] STRICT_UNPRIVILEGED=true; skipping podman system service." >&2
  exit 0
fi

if ! unshare -U true 2>/dev/null; then
  echo "[start-podman-service] User namespaces unavailable (unshare -U failed); skipping podman system service." >&2
  exit 0
fi

PODMAN_RUN_DIR="/run/user/1000"
if [ ! -d "${PODMAN_RUN_DIR}" ]; then
  mkdir -p "${PODMAN_RUN_DIR}" 2>/dev/null || sudo-root mkdir -p "${PODMAN_RUN_DIR}"
fi
if [ "$(stat -c '%u' "${PODMAN_RUN_DIR}" 2>/dev/null || echo 0)" != "1000" ]; then
  sudo-root chown 1000:1000 "${PODMAN_RUN_DIR}"
fi
chmod 0700 "${PODMAN_RUN_DIR}" 2>/dev/null || sudo-root chmod 0700 "${PODMAN_RUN_DIR}"

SOCK_PATH="${PODMAN_SOCKET_PATH:-${PODMAN_RUN_DIR}/podman.sock}"
rm -f "${SOCK_PATH}"
if [ -d "${PODMAN_RUN_DIR}/libpod/tmp" ]; then
  rm -f "${PODMAN_RUN_DIR}"/libpod/tmp/*.lock 2>/dev/null || true
fi

PODMAN_GLOBAL_ARGS=()
if [ -z "${CONTAINERS_STORAGE_CONF:-}" ]; then
  _sdir="${HOME:-/home/ubuntu}/.local/share/containers"
  mkdir -p "${_sdir}" 2>/dev/null || true
  _fstype="$(stat -L -f -c '%T' "${_sdir}" 2>/dev/null || true)"
  if [ "${_fstype}" = "overlayfs" ] && [ ! -c /dev/fuse ]; then
    PODMAN_GLOBAL_ARGS+=(--storage-driver=vfs --storage-opt vfs.ignore_chown_errors=true)
    echo "[start-podman-service] ${_sdir} is on overlayfs without /dev/fuse; using vfs storage driver." >&2
  fi
  unset _sdir _fstype
fi

if [ ! -c /dev/net/tun ] && [ -z "${CONTAINERS_CONF_OVERRIDE:-}" ]; then
  _hostnet_conf="${PODMAN_RUN_DIR}/containers-hostnet.conf"
  printf '[containers]\nnetns = "host"\n' > "${_hostnet_conf}"
  export CONTAINERS_CONF_OVERRIDE="${_hostnet_conf}"
  echo "[start-podman-service] /dev/net/tun unavailable; setting CONTAINERS_CONF_OVERRIDE=${_hostnet_conf} (netns=host)." >&2
  unset _hostnet_conf
fi

export XDG_RUNTIME_DIR="${PODMAN_RUN_DIR}"
exec /usr/bin/podman "${PODMAN_GLOBAL_ARGS[@]}" system service --time=0 "unix://${SOCK_PATH}"
