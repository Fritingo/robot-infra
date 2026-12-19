#!/usr/bin/env bash
set -euo pipefail

if [ "${XRDP_ENABLED:-true}" != "true" ]; then
    echo "XRDP is disabled (XRDP_ENABLED=${XRDP_ENABLED:-}); exiting."
    exit 0
fi

mkdir -p /tmp/xrdp
sudo-root /usr/bin/mkdir -p /var/run/xrdp
cp /etc/xrdp/sesman.ini /tmp/xrdp/sesman.ini

exec sudo-root /usr/sbin/xrdp-sesman --nodaemon -c /tmp/xrdp/sesman.ini
