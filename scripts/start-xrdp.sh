#!/usr/bin/env bash
set -euo pipefail

if [ "${XRDP_ENABLED:-true}" != "true" ]; then
    echo "XRDP is disabled (XRDP_ENABLED=${XRDP_ENABLED:-}); exiting."
    exit 0
fi

XRDP_TLS_DIR="/run/user/1000/xrdp"
mkdir -p /tmp/xrdp "${XRDP_TLS_DIR}"
chmod 0700 "${XRDP_TLS_DIR}"
if [ ! -s "${XRDP_TLS_DIR}/key.pem" ] || [ ! -s "${XRDP_TLS_DIR}/cert.pem" ]; then
    openssl req -x509 -newkey rsa:2048 -nodes \
        -keyout "${XRDP_TLS_DIR}/key.pem" \
        -out "${XRDP_TLS_DIR}/cert.pem" \
        -days 365 \
        -subj "/CN=robot-infra-xrdp-$(hostname 2>/dev/null || echo dev)" >/dev/null 2>&1
fi
chmod 0600 "${XRDP_TLS_DIR}/key.pem"
chmod 0644 "${XRDP_TLS_DIR}/cert.pem"

sudo-root /usr/bin/mkdir -p /var/run/xrdp
sed "0,/^port=/{s/^port=.*/port=${XRDP_PORT:-3389}/}" /etc/xrdp/xrdp.ini > /tmp/xrdp/xrdp.ini
grep -q '^port=-1$' /tmp/xrdp/xrdp.ini || { echo "ERROR: [Xorg] port=-1 missing in /tmp/xrdp/xrdp.ini" >&2; exit 1; }

exec sudo-root /usr/sbin/xrdp --nodaemon -c /tmp/xrdp/xrdp.ini
