#!/usr/bin/env bash
set -euo pipefail

if [ "${XRDP_ENABLED:-true}" != "true" ]; then
    echo "XRDP is disabled (XRDP_ENABLED=${XRDP_ENABLED:-}); exiting."
    exit 0
fi

if [ "${STRICT_UNPRIVILEGED:-false}" = "true" ] || ( [ "$(id -u)" -ne 0 ] && ! sudo-root -n true 2>/dev/null ); then
    echo "[start-xrdp-sesman] Unprivileged runtime (STRICT_UNPRIVILEGED or no sudo-root); skipping xrdp-sesman." >&2
    exit 0
fi

mkdir -p /tmp/xrdp
sudo-root mkdir -p /var/run/xrdp
cp /etc/xrdp/sesman.ini /tmp/xrdp/sesman.ini

exec sudo-root /usr/sbin/xrdp-sesman --nodaemon -c /tmp/xrdp/sesman.ini
