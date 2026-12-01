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
  DEFAULT_SESSION="labwc"
else
  DEFAULT_SESSION="xfce"
fi
SESSION="${SELKIES_SESSION:-${DEFAULT_SESSION}}"

# selkies session 自動拉起 Xvfb（或 --wayland=true 無頭 Wayland）、PulseAudio 與桌面環境
ARGS=(
  "session"
  "--session=${SESSION}"
  "--port=${SELKIES_PORT:-8080}"
)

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
else
  # X11 模式下停用 Xvfb 原生 auto-repeat，避免與 Selkies _key_repeat_loop 重複
  (
    for _ in $(seq 1 30); do
      _disp="${DISPLAY:-}"
      if [ -z "${_disp}" ] && [ -S /tmp/.X11-unix/X0 ]; then
        _disp=":0"
      fi
      if [ -n "${_disp}" ] && DISPLAY="${_disp}" xset -r >/dev/null 2>&1; then
        break
      fi
      sleep 1
    done
  ) &
fi

exec /usr/bin/selkies "${ARGS[@]}"