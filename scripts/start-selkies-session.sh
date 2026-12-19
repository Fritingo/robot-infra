#!/usr/bin/env bash
set -euo pipefail

export HOME="${HOME:-/home/dev}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-dev}"
mkdir -p "${XDG_RUNTIME_DIR}"
chmod 0700 "${XDG_RUNTIME_DIR}"

# 沿用 PASSWD 作為預設 Basic Auth 密碼（若未單獨指定 SELKIES_BASIC_AUTH_PASSWORD）
if [ -z "${SELKIES_BASIC_AUTH_PASSWORD:-}" ] && [ -n "${PASSWD:-}" ]; then
  export SELKIES_BASIC_AUTH_PASSWORD="${PASSWD}"
fi

# 預設 X11 桌面為 XFCE4（v3.0 純 X11，不啟用 Wayland）
X11_SESSION="${SELKIES_SESSION:-xfce}"
if [ -z "${X11_SESSION}" ] || [ "${X11_SESSION}" = "auto" ]; then
  X11_SESSION="xfce"
fi

# 確保非 HTTPS 內網下 WebSockets 模式保有 jpeg 軟體回退編碼器
export SELKIES_ENCODER="${SELKIES_ENCODER:-h264enc,h265enc,vp9enc,av1enc,jpeg}"

# 標準化 WebRTC UDP Mux 埠號（空字串回退 0，非 0 時由 Selkies 2.3.0 綁定單一固定 UDP 埠）
if [ -z "${SELKIES_WEBRTC_UDP_MUX_PORT:-}" ]; then
  export SELKIES_WEBRTC_UDP_MUX_PORT=0
fi

# 預設停用 Selkies LD_PRELOAD interposers（selkies_input_interposer.so 等會攔截 __xstat，
# 與 NVIDIA libnvidia-ngx / Isaac Sim 6.2 Vulkan RTX 初始化衝突導致 SIGSEGV）。
# 若需瀏覽器虛擬手把或虛擬攝影機，可設定 SELKIES_ENABLE_INTERPOSERS=true 啟用。
if [ "${SELKIES_ENABLE_INTERPOSERS:-false}" != "true" ]; then
  export SELKIES_INTERPOSER="${SELKIES_INTERPOSER:-none}"
  export SELKIES_WEBCAM_INTERPOSER="${SELKIES_WEBCAM_INTERPOSER:-none}"
  export FAKE_UDEV_LIB="${FAKE_UDEV_LIB:-none}"
fi

# selkies session 自動拉起 Xvfb、PulseAudio 與 X11 XFCE4 桌面環境
# 同時支援 SELKIES_MODE=websockets（預設，無 HTTPS 內網即開即用）與 SELKIES_MODE=webrtc（搭配 udpMuxPort）
ARGS=(
  "session"
  "--mode=${SELKIES_MODE:-websockets}"
  "--session=${X11_SESSION}"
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

exec /usr/bin/selkies "${ARGS[@]}"
