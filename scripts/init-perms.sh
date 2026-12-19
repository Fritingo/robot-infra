#!/usr/bin/env bash
set -euo pipefail

run_root() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  elif command -v sudo-root >/dev/null 2>&1; then
    sudo-root "$@"
  else
    "$@"
  fi
}

ACTIVE_USER="dev"
ACTIVE_HOME="/home/dev"
RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-dev}"

if [[ ! -d /run/sshd ]]; then
  run_root /usr/bin/mkdir -p /run/sshd || true
  run_root /usr/bin/chmod 0755 /run/sshd || true
fi

if [[ ! -d /tmp/.X11-unix ]]; then
  run_root /usr/bin/mkdir -p /tmp/.X11-unix || true
fi
chmod 1777 /tmp/.X11-unix 2>/dev/null || run_root /usr/bin/chmod 1777 /tmp/.X11-unix 2>/dev/null || true

# 確保個人 NAS PVC (/home/dev) 與 B3 emptyDir 掛載中繼目錄權限歸屬 UID 1000 (dev)
for d in \
  "${ACTIVE_HOME}" \
  "${ACTIVE_HOME}/.local" \
  "${ACTIVE_HOME}/.local/share" \
  "${ACTIVE_HOME}/.local/state" \
  "${ACTIVE_HOME}/.local/share/containers" \
  "${ACTIVE_HOME}/.local/share/containers/storage" \
  "${ACTIVE_HOME}/.cache" \
  "${ACTIVE_HOME}/.config" \
  "${ACTIVE_HOME}/.ssh"; do
  if [[ ! -d "$d" ]]; then
    mkdir -p "$d" 2>/dev/null || run_root /usr/bin/mkdir -p "$d" || true
  fi
  if [[ "$(stat -c '%u' "$d" 2>/dev/null || echo 0)" != "1000" ]]; then
    run_root /usr/bin/chown 1000:1000 "$d" || true
  fi
done

# 空白個人 NAS PVC 初次掛載時自動補齊基礎 Shell 設定檔
for skel_file in .bashrc .profile .bash_logout; do
  if [[ ! -e "${ACTIVE_HOME}/${skel_file}" && -f "/etc/skel/${skel_file}" ]]; then
    cp "/etc/skel/${skel_file}" "${ACTIVE_HOME}/${skel_file}" 2>/dev/null || true
  fi
done

mkdir -p "${RUNTIME_DIR}" "${RUNTIME_DIR}/pulse" 2>/dev/null \
  || run_root /usr/bin/mkdir -p "${RUNTIME_DIR}" "${RUNTIME_DIR}/pulse" || true
if [[ "$(stat -c '%u' "${RUNTIME_DIR}" 2>/dev/null || echo 0)" != "1000" ]]; then
  run_root /usr/bin/chown -R 1000:1000 "${RUNTIME_DIR}" || true
fi
chmod 0700 "${RUNTIME_DIR}" 2>/dev/null || run_root /usr/bin/chmod 0700 "${RUNTIME_DIR}" || true

PODMAN_RUN_DIR="/run/user/1000"
mkdir -p "${PODMAN_RUN_DIR}" "${PODMAN_RUN_DIR}/containers" "${PODMAN_RUN_DIR}/xrdp" 2>/dev/null \
  || run_root /usr/bin/mkdir -p "${PODMAN_RUN_DIR}" "${PODMAN_RUN_DIR}/containers" "${PODMAN_RUN_DIR}/xrdp" || true
if [[ "$(stat -c '%u' "${PODMAN_RUN_DIR}" 2>/dev/null || echo 0)" != "1000" ]]; then
  run_root /usr/bin/chown -R 1000:1000 "${PODMAN_RUN_DIR}" || true
fi
chmod 0700 "${PODMAN_RUN_DIR}" "${PODMAN_RUN_DIR}/xrdp" 2>/dev/null \
  || run_root /usr/bin/chmod 0700 "${PODMAN_RUN_DIR}" "${PODMAN_RUN_DIR}/xrdp" || true

EFFECTIVE_PASSWD="${PASSWD:-${SELKIES_BASIC_AUTH_PASSWORD:-}}"
if [[ -z "${EFFECTIVE_PASSWD}" && -f /run/secrets/selkies-auth/LINUX_PASSWORD ]]; then
  EFFECTIVE_PASSWD="$(tr -d '\r\n' < /run/secrets/selkies-auth/LINUX_PASSWORD)"
fi

if [[ -n "${EFFECTIVE_PASSWD}" ]]; then
  for _ in $(seq 1 5); do
    if printf '%s:%s\n' "${ACTIVE_USER}" "${EFFECTIVE_PASSWD}" | run_root /usr/sbin/chpasswd 2>/dev/null; then
      break
    fi
    sleep 0.5
  done
fi

# 匯出非機密 Pod 環境變數至 /tmp/pod-robotics.env（供 SSH 與桌面終端機 100% 繼承，絕不寫入密碼）
ENV_FILE="/tmp/pod-robotics.env"
: > "$ENV_FILE"
printf 'export USER=%q\n' "$ACTIVE_USER" >> "$ENV_FILE"
printf 'export LOGNAME=%q\n' "$ACTIVE_USER" >> "$ENV_FILE"
printf 'export HOME=%q\n' "$ACTIVE_HOME" >> "$ENV_FILE"
printf 'export XDG_RUNTIME_DIR=%q\n' "$RUNTIME_DIR" >> "$ENV_FILE"
printf 'export DOCKER_HOST=%q\n' "unix:///run/user/1000/podman.sock" >> "$ENV_FILE"
for var in \
  TZ ROS_DISTRO RMW_IMPLEMENTATION ROS_DOMAIN_ID ROS_AUTOMATIC_DISCOVERY_RANGE ROS_FASTDDS_PROFILE \
  FASTRTPS_DEFAULT_PROFILES_FILE FASTDDS_DEFAULT_PROFILES_FILE \
  SELKIES_BASIC_AUTH_USER BASIC_AUTH_USER SELKIES_MODE SELKIES_ENCODER SELKIES_SESSION \
  SELKIES_WEBRTC_UDP_MUX_PORT \
  SSH_ENABLED SSH_PORT SSH_WS_PORT XRDP_ENABLED XRDP_PORT XRDP_WS_PORT \
  NVIDIA_DRIVER_CAPABILITIES LIBGL_ALWAYS_SOFTWARE \
  VGL_DISPLAY ISAAC_SIM_RO_DIR ISAAC_ASSETS_RO_DIR \
  PODMAN_SOCKET_ENABLED ROBOT_SKILL_DIR BLENDER_MCP_PORT ISAAC_SIM_API_PORT BROWSER; do
  if [[ -n "${!var:-}" ]]; then
    printf 'export %s=%q\n' "$var" "${!var}" >> "$ENV_FILE"
  fi
done
chmod 0644 "$ENV_FILE" || true
