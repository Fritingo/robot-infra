#!/usr/bin/env bash
set -euo pipefail

/usr/local/bin/init-perms.sh

export USER="dev"
export LOGNAME="dev"
export HOME="/home/dev"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-dev}"

# Dynamically generate per-Pod XRDP TLS certificate and private key in tmpfs (/run/user/1000/xrdp)
XRDP_TLS_DIR="/run/user/1000/xrdp"
mkdir -p "${XRDP_TLS_DIR}"
chmod 0700 "${XRDP_TLS_DIR}"
if [[ ! -s "${XRDP_TLS_DIR}/key.pem" || ! -s "${XRDP_TLS_DIR}/cert.pem" ]]; then
  openssl req -x509 -newkey rsa:2048 -nodes \
    -keyout "${XRDP_TLS_DIR}/key.pem" \
    -out "${XRDP_TLS_DIR}/cert.pem" \
    -days 365 \
    -subj "/CN=robot-infra-xrdp-$(hostname 2>/dev/null || echo dev)" >/dev/null 2>&1
fi
chmod 0600 "${XRDP_TLS_DIR}/key.pem"
chmod 0644 "${XRDP_TLS_DIR}/cert.pem"

cd "${HOME}" 2>/dev/null || true

exec /usr/bin/supervisord -n -c /etc/supervisord.conf
