#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROFILE_SRC="${SCRIPT_DIR}/podman-rootless"
PROFILE_DST="/etc/apparmor.d/podman-rootless"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Error: must be run as root (e.g. sudo $0)" >&2
  exit 1
fi

if [[ ! -f "${PROFILE_SRC}" ]]; then
  echo "Error: AppArmor profile not found at ${PROFILE_SRC}" >&2
  exit 1
fi

install -m 0644 "${PROFILE_SRC}" "${PROFILE_DST}"
apparmor_parser -r -W "${PROFILE_DST}"

echo "Verifying AppArmor profile status..."
aa-status | grep -E "(^|\s)podman-rootless(\s|$)"
echo "Installed and loaded ${PROFILE_DST} successfully."
