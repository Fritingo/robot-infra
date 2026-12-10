#!/usr/bin/env bash
set -euo pipefail

/usr/local/bin/init-perms.sh

CUR_USER="$(getent passwd 1000 | cut -d: -f1)"
CUR_HOME="$(getent passwd 1000 | cut -d: -f6)"

export USER="${CUR_USER}"
export LOGNAME="${CUR_USER}"
export HOME="${CUR_HOME}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-ubuntu}"

cd "${HOME}" 2>/dev/null || true

exec /usr/bin/supervisord -n -c /etc/supervisord.conf
