#!/usr/bin/env bash
set -euo pipefail
if [ "${STRICT_UNPRIVILEGED:-false}" = "true" ]; then
  echo "XRDP WS bridge disabled (STRICT_UNPRIVILEGED=true); exiting."
  exit 0
fi
if [ "${XRDP_ENABLED:-true}" != "true" ]; then
  echo "XRDP WS bridge disabled (XRDP_ENABLED=${XRDP_ENABLED:-}); exiting."
  exit 0
fi
exec /usr/local/bin/websocat --binary --exit-on-eof --ping-interval 30 \
  "ws-l:0.0.0.0:${XRDP_WS_PORT:-3390}" \
  "tcp:127.0.0.1:${XRDP_PORT:-3389}"
