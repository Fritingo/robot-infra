#!/usr/bin/env bash
set -euo pipefail

export HOME="${HOME:-$(getent passwd 1000 | cut -d: -f6 || echo /home/ubuntu)}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-ubuntu}"
mkdir -p "${XDG_RUNTIME_DIR}"
chmod 0700 "${XDG_RUNTIME_DIR}"

# 沿用 PASSWD 作為預設 Basic Auth 密碼（若未單獨指定 SELKIES_BASIC_AUTH_PASSWORD）
if [ -z "${SELKIES_BASIC_AUTH_PASSWORD:-}" ] && [ -n "${PASSWD:-}" ]; then
  export SELKIES_BASIC_AUTH_PASSWORD="${PASSWD}"
fi

# 根據 SELKIES_WAYLAND 自動選擇預設桌面（labwc 或 xfce）
X11_SESSION="xfce"
WAYLAND_SESSION="labwc"
if [ -n "${SELKIES_SESSION:-}" ] && [ "${SELKIES_SESSION}" != "auto" ]; then
  if [ "${SELKIES_WAYLAND:-false}" = "true" ]; then
    if [ "${SELKIES_SESSION}" != "xfce" ]; then
      WAYLAND_SESSION="${SELKIES_SESSION}"
    fi
  else
    if [ "${SELKIES_SESSION}" != "labwc" ]; then
      X11_SESSION="${SELKIES_SESSION}"
    fi
  fi
fi

# 預設停用 Selkies LD_PRELOAD interposers（selkies_input_interposer.so 等會攔截 __xstat，
# 與 NVIDIA libnvidia-ngx / Isaac Sim 6.2 Vulkan RTX 初始化衝突導致 SIGSEGV）。
# 若需瀏覽器虛擬手把或虛擬攝影機，可設定 SELKIES_ENABLE_INTERPOSERS=true 啟用。
if [ "${SELKIES_ENABLE_INTERPOSERS:-false}" != "true" ]; then
  export SELKIES_INTERPOSER="${SELKIES_INTERPOSER:-none}"
  export SELKIES_WEBCAM_INTERPOSER="${SELKIES_WEBCAM_INTERPOSER:-none}"
  export FAKE_UDEV_LIB="${FAKE_UDEV_LIB:-none}"
fi

# selkies session 自動拉起 Xvfb（或 --wayland=true 無頭 Wayland）、PulseAudio 與桌面環境
ARGS=(
  "session"
  "--mode=${SELKIES_MODE:-websockets}"
  "--session=${X11_SESSION}"
  "--wayland-session=${WAYLAND_SESSION}"
  "--port=${SELKIES_PORT:-8080}"
  "--quarantine-xdg=${SELKIES_QUARANTINE_XDG:-off}"
)

if [ -n "${SELKIES_SUBFOLDER:-}" ]; then
  ARGS+=("--subfolder=${SELKIES_SUBFOLDER}")
fi

if [ -n "${SELKIES_WEB_ROOT:-}" ] && [ -f "${SELKIES_WEB_ROOT}/index.html" ]; then
  ARGS+=("--web-root=${SELKIES_WEB_ROOT}")
fi

if [ -n "${SELKIES_ADDR:-}" ]; then
  ARGS+=("--addr=${SELKIES_ADDR}")
else
  ARGS+=("--public")
fi

if [ "${SELKIES_USE_CPU:-false}" = "true" ] || [ "${NVIDIA_VISIBLE_DEVICES:-}" = "void" ]; then
  ARGS+=("--use-cpu=true")
fi

if [ "${SELKIES_WAYLAND:-false}" = "true" ]; then
  ARGS+=("--wayland=true")
fi

exec /usr/bin/selkies "${ARGS[@]}"
