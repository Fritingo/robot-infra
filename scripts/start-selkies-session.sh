#!/usr/bin/env bash
set -euo pipefail

export HOME="${HOME:-/home/ubuntu}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-ubuntu}"
mkdir -p "${XDG_RUNTIME_DIR}"
chmod 0700 "${XDG_RUNTIME_DIR}"

# 沿用 PASSWD 作為預設 Basic Auth 密碼（若未單獨指定 SELKIES_BASIC_AUTH_PASSWORD）
if [ -z "${SELKIES_BASIC_AUTH_PASSWORD:-}" ] && [ -n "${PASSWD:-}" ]; then
  export SELKIES_BASIC_AUTH_PASSWORD="${PASSWD}"
fi

# 根據 SELKIES_WAYLAND 自動選擇預設桌面（labwc 或 xfce）
if [ "${SELKIES_WAYLAND:-false}" = "true" ]; then
  SESSION="${SELKIES_SESSION:-labwc}"
  if [ -z "${SESSION}" ] || [ "${SESSION}" = "auto" ] || [ "${SESSION}" = "xfce" ]; then
    SESSION="labwc"
  fi
else
  SESSION="${SELKIES_SESSION:-xfce}"
  if [ -z "${SESSION}" ] || [ "${SESSION}" = "auto" ] || [ "${SESSION}" = "labwc" ]; then
    SESSION="xfce"
  fi
fi

# selkies session 自動拉起 Xvfb（或 --wayland=true 無頭 Wayland）、PulseAudio 與桌面環境
ARGS=(
  "session"
  "--session=${SESSION}"
  "--port=${SELKIES_PORT:-8080}"
  "--quarantine-xdg=${SELKIES_QUARANTINE_XDG:-off}"
)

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
