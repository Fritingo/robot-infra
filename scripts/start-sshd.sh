#!/usr/bin/env bash
set -euo pipefail

export HOME="${HOME:-$(getent passwd 1000 | cut -d: -f6 || echo /home/ubuntu)}"
SSH_DIR="${HOME}/.ssh"
HOST_KEY_DIR="${SSH_DIR}/host_keys"
SSHD_CFG="${SSH_DIR}/sshd_config"
PID_FILE="/tmp/sshd-user.pid"

for _ in $(seq 1 30); do
  if [[ -d "$HOME" && -w "$HOME" ]]; then
    break
  fi
  sleep 1
done

mkdir -p "$SSH_DIR" "$HOST_KEY_DIR"
chmod 700 "$SSH_DIR" "$HOST_KEY_DIR"

if [[ -s /etc/ssh/ssh_host_keys/ssh_host_ed25519_key ]]; then
  cp /etc/ssh/ssh_host_keys/ssh_host_ed25519_key "${HOST_KEY_DIR}/ssh_host_ed25519_key"
  [[ -s /etc/ssh/ssh_host_keys/ssh_host_ed25519_key.pub ]] && cp /etc/ssh/ssh_host_keys/ssh_host_ed25519_key.pub "${HOST_KEY_DIR}/ssh_host_ed25519_key.pub"
fi
if [[ -s /etc/ssh/ssh_host_keys/ssh_host_rsa_key ]]; then
  cp /etc/ssh/ssh_host_keys/ssh_host_rsa_key "${HOST_KEY_DIR}/ssh_host_rsa_key"
  [[ -s /etc/ssh/ssh_host_keys/ssh_host_rsa_key.pub ]] && cp /etc/ssh/ssh_host_keys/ssh_host_rsa_key.pub "${HOST_KEY_DIR}/ssh_host_rsa_key.pub"
fi

if [[ ! -s "${HOST_KEY_DIR}/ssh_host_ed25519_key" ]]; then
  rm -f "${HOST_KEY_DIR}/ssh_host_ed25519_key" "${HOST_KEY_DIR}/ssh_host_ed25519_key.pub"
  ssh-keygen -q -t ed25519 -N "" -f "${HOST_KEY_DIR}/ssh_host_ed25519_key"
fi
if [[ ! -s "${HOST_KEY_DIR}/ssh_host_rsa_key" ]]; then
  rm -f "${HOST_KEY_DIR}/ssh_host_rsa_key" "${HOST_KEY_DIR}/ssh_host_rsa_key.pub"
  ssh-keygen -q -t rsa -b 4096 -N "" -f "${HOST_KEY_DIR}/ssh_host_rsa_key"
fi
chmod 600 "${HOST_KEY_DIR}"/ssh_host_*_key

touch "${SSH_DIR}/authorized_keys"
chmod 600 "${SSH_DIR}/authorized_keys"

# 支援環境變數或 Secret 檔案預先注入 SSH 公鑰（自動去重，不覆蓋使用者既有金鑰）
EXTRA_KEYS="${SSH_AUTHORIZED_KEYS:-}"
if [[ -z "${EXTRA_KEYS}" && -f /run/secrets/selkies-auth/SSH_AUTHORIZED_KEYS ]]; then
  EXTRA_KEYS="$(cat /run/secrets/selkies-auth/SSH_AUTHORIZED_KEYS)"
fi
if [[ -n "${EXTRA_KEYS}" ]]; then
  while IFS= read -r kline; do
    kline="${kline%$'\r'}"
    [[ -z "${kline}" || "${kline}" == \#* ]] && continue
    if ! grep -qxF "${kline}" "${SSH_DIR}/authorized_keys" 2>/dev/null; then
      printf '%s\n' "${kline}" >> "${SSH_DIR}/authorized_keys"
    fi
  done <<< "${EXTRA_KEYS}"
fi

# 刷新非機密 Pod 環境變數至 /tmp/pod-robotics.env（防止 sshd 單獨重啟時環境遺失）
ACTIVE_USER="$(getent passwd 1000 | cut -d: -f1)"
ACTIVE_HOME="$(getent passwd 1000 | cut -d: -f6)"
if [[ "${STRICT_UNPRIVILEGED:-false}" == "true" && -n "${HOME:-}" && -d "${HOME}" ]]; then
  ACTIVE_HOME="${HOME}"
fi
ACTIVE_RUNTIME="${XDG_RUNTIME_DIR:-/tmp/runtime-${ACTIVE_USER}}"
ENV_FILE="/tmp/pod-robotics.env"
: > "$ENV_FILE"
printf 'export USER=%q\n' "$ACTIVE_USER" >> "$ENV_FILE"
printf 'export LOGNAME=%q\n' "$ACTIVE_USER" >> "$ENV_FILE"
printf 'export HOME=%q\n' "$ACTIVE_HOME" >> "$ENV_FILE"
printf 'export XDG_RUNTIME_DIR=%q\n' "$ACTIVE_RUNTIME" >> "$ENV_FILE"
printf 'export DOCKER_HOST=%q\n' "${DOCKER_HOST:-unix:///run/user/1000/podman.sock}" >> "$ENV_FILE"
for var in \
  TZ ROS_DISTRO ROS_DOMAIN_ID ROS_AUTOMATIC_DISCOVERY_RANGE ROS_FASTDDS_PROFILE \
  FASTRTPS_DEFAULT_PROFILES_FILE FASTDDS_DEFAULT_PROFILES_FILE \
  SELKIES_BASIC_AUTH_USER BASIC_AUTH_USER SELKIES_FLAVOR SELKIES_ENCODER SELKIES_SESSION \
  NVIDIA_DRIVER_CAPABILITIES LIBGL_ALWAYS_SOFTWARE \
  VGL_DISPLAY ISAAC_SIM_RO_DIR ISAAC_ASSETS_RO_DIR \
  PODMAN_SOCKET_ENABLED ROBOT_SKILL_DIR BLENDER_MCP_PORT ISAAC_SIM_API_PORT BROWSER; do
  if [[ -n "${!var:-}" ]]; then
    printf 'export %s=%q\n' "$var" "${!var}" >> "$ENV_FILE"
  fi
done
chmod 0644 "$ENV_FILE" || true

PASS_AUTH="yes"
if [[ "${SSH_DISABLE_PASSWORD_AUTH:-false}" == "true" || "${STRICT_UNPRIVILEGED:-false}" == "true" ]]; then
  PASS_AUTH="no"
fi

cat <<EOF > "$SSHD_CFG"
Port 2222
ListenAddress 0.0.0.0
PidFile ${PID_FILE}

HostKey ${HOST_KEY_DIR}/ssh_host_ed25519_key
HostKey ${HOST_KEY_DIR}/ssh_host_rsa_key

StrictModes no
PubkeyAuthentication yes
AuthorizedKeysFile ${SSH_DIR}/authorized_keys
PasswordAuthentication ${PASS_AUTH}
KbdInteractiveAuthentication no
UsePAM yes

AllowTcpForwarding yes
X11Forwarding no
PrintMotd no
UseDNS no
TCPKeepAlive yes
ClientAliveInterval 30
ClientAliveCountMax 3
Subsystem sftp internal-sftp
EOF

chmod 600 "$SSHD_CFG"
unset _ROBOTICS_ENV_LOADED
exec /usr/sbin/sshd -D -e -f "$SSHD_CFG"