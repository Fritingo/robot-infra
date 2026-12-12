#!/usr/bin/env bash
set -euo pipefail

if [ "${XRDP_ENABLED:-true}" != "true" ]; then
    echo "XRDP is disabled (XRDP_ENABLED=${XRDP_ENABLED:-}); exiting."
    exit 0
fi

if [ "${STRICT_UNPRIVILEGED:-false}" = "true" ] || ( [ "$(id -u)" -ne 0 ] && ! sudo-root -n true 2>/dev/null ); then
    echo "[start-xrdp] Unprivileged runtime (STRICT_UNPRIVILEGED or no sudo-root); skipping xrdp." >&2
    exit 0
fi

mkdir -p /tmp/xrdp
sudo-root mkdir -p /var/run/xrdp
sed "0,/^port=/{s/^port=.*/port=${XRDP_PORT:-3389}/}" /etc/xrdp/xrdp.ini > /tmp/xrdp/xrdp.ini
grep -q '^port=-1$' /tmp/xrdp/xrdp.ini || { echo "ERROR: [Xorg] port=-1 missing in /tmp/xrdp/xrdp.ini" >&2; exit 1; }

exec sudo-root /usr/sbin/xrdp --nodaemon -c /tmp/xrdp/xrdp.ini
