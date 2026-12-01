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

RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-ubuntu}"

if [[ ! -d /run/sshd ]]; then
  run_root mkdir -p /run/sshd || true
  run_root chmod 0755 /run/sshd || true
fi

if [[ ! -d /tmp/.X11-unix ]]; then
  run_root mkdir -p /tmp/.X11-unix || true
fi
run_root chmod 1777 /tmp/.X11-unix 2>/dev/null || chmod 1777 /tmp/.X11-unix 2>/dev/null || true

# 修正 Kubelet 掛載第二 PVC (/home/ubuntu/.local/share/containers) 時以 root 建立的中繼目錄權限
for d in \
  /home/ubuntu \
  /home/ubuntu/.local \
  /home/ubuntu/.local/share \
  /home/ubuntu/.local/state \
  /home/ubuntu/.local/share/containers \
  /home/ubuntu/.config \
  /home/ubuntu/.ssh; do
  if [[ ! -d "$d" ]]; then
    mkdir -p "$d" 2>/dev/null || run_root mkdir -p "$d" || true
  fi
  if [[ "$(stat -c '%u' "$d" 2>/dev/null || echo 0)" != "1000" ]]; then
    run_root chown ubuntu:ubuntu "$d" || true
  fi
done

mkdir -p "${RUNTIME_DIR}" "${RUNTIME_DIR}/pulse" 2>/dev/null \
  || run_root mkdir -p "${RUNTIME_DIR}" "${RUNTIME_DIR}/pulse" || true
if [[ "$(stat -c '%u' "${RUNTIME_DIR}" 2>/dev/null || echo 0)" != "1000" ]]; then
  run_root chown -R ubuntu:ubuntu "${RUNTIME_DIR}" || true
fi
chmod 700 "${RUNTIME_DIR}" 2>/dev/null || run_root chmod 700 "${RUNTIME_DIR}" || true

EFFECTIVE_PASSWD="${PASSWD:-}"
if [[ -z "${EFFECTIVE_PASSWD}" && -f /run/secrets/selkies-auth/LINUX_PASSWORD ]]; then
  EFFECTIVE_PASSWD="$(tr -d '\r\n' < /run/secrets/selkies-auth/LINUX_PASSWORD)"
fi

if [[ -n "${EFFECTIVE_PASSWD}" ]]; then
  for _ in $(seq 1 5); do
    if printf 'ubuntu:%s\n' "${EFFECTIVE_PASSWD}" | run_root chpasswd 2>/dev/null; then
      break
    fi
    sleep 0.5
  done
fi

# 匯出非機密 Pod 環境變數至 /tmp/pod-robotics.env（供 SSH 與桌面終端機 100% 繼承，絕不寫入密碼）
ENV_FILE="/tmp/pod-robotics.env"
: > "$ENV_FILE"
for var in \
  TZ ROS_DISTRO ROS_DOMAIN_ID RMW_IMPLEMENTATION ROS_AUTOMATIC_DISCOVERY_RANGE \
  ZENOH_SESSION_CONFIG_URI ZENOH_ROUTER_CONFIG_URI ZENOH_ROUTER_CHECK_ATTEMPTS ZENOH_SIDECAR_MANAGED \
  ROS_BRIDGE_HUB_ENDPOINT ROS_BRIDGE_HUB_WSS_URL ROS_BRIDGE_INSECURE_TLS \
  SELKIES_BASIC_AUTH_USER BASIC_AUTH_USER SELKIES_FLAVOR SELKIES_ENCODER SELKIES_SESSION \
  NVIDIA_DRIVER_CAPABILITIES LIBGL_ALWAYS_SOFTWARE \
  VGL_DISPLAY ISAAC_SIM_RO_DIR ISAAC_ASSETS_RO_DIR; do
  if [[ -n "${!var:-}" ]]; then
    printf 'export %s=%q\n' "$var" "${!var}" >> "$ENV_FILE"
  fi
done
chmod 0644 "$ENV_FILE" || true
