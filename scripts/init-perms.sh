#!/usr/bin/env bash
set -euo pipefail

UNPRIVILEGED_MODE=false
if [[ "${STRICT_UNPRIVILEGED:-false}" == "true" ]] || ( [[ "$(id -u)" -ne 0 ]] && ! sudo-root -n true 2>/dev/null ); then
  UNPRIVILEGED_MODE=true
fi

run_root() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  elif [[ "${UNPRIVILEGED_MODE}" == "true" ]]; then
    return 0
  elif command -v sudo-root >/dev/null 2>&1; then
    sudo-root "$@"
  else
    "$@"
  fi
}

RUNTIME_DIR="${XDG_RUNTIME_DIR:-}"

RAW_USER="${USER_NAME:-${SELKIES_BASIC_AUTH_USER:-ubuntu}}"
if [[ "$RAW_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ && "$RAW_USER" != "root" ]]; then
  TARGET_USER="$RAW_USER"
else
  TARGET_USER="ubuntu"
fi
if [[ -z "$RUNTIME_DIR" ]]; then
  RUNTIME_DIR="/tmp/runtime-${TARGET_USER}"
fi

CUR_USER="$(getent passwd 1000 | cut -d: -f1)"
CUR_GRP="$(getent group 1000 | cut -d: -f1)"
TARGET_HOME="/home/${TARGET_USER}"

if [[ "${UNPRIVILEGED_MODE}" != "true" && "$TARGET_USER" != "$CUR_USER" ]] && ! id -u "$TARGET_USER" >/dev/null 2>&1; then
  cd /tmp
  if [[ "$TARGET_USER" != "ubuntu" ]]; then
    if [[ -d "$TARGET_HOME" && ! -L "$TARGET_HOME" ]]; then
      for skel_file in .bashrc .profile .bash_logout; do
        if [[ ! -e "${TARGET_HOME}/${skel_file}" && -f "/etc/skel/${skel_file}" ]]; then
          run_root cp "/etc/skel/${skel_file}" "${TARGET_HOME}/${skel_file}" || true
          run_root chown 1000:1000 "${TARGET_HOME}/${skel_file}" || true
        fi
      done
      if ! mountpoint -q /home/ubuntu 2>/dev/null; then
        run_root rm -rf /home/ubuntu || true
        run_root ln -sfn "$TARGET_HOME" /home/ubuntu
      fi
    elif [[ ! -e "$TARGET_HOME" ]]; then
      if mountpoint -q /home/ubuntu 2>/dev/null; then
        run_root ln -sfn /home/ubuntu "$TARGET_HOME"
      elif [[ -d /home/ubuntu && ! -L /home/ubuntu ]]; then
        run_root mv /home/ubuntu "$TARGET_HOME"
        run_root ln -sfn "$TARGET_HOME" /home/ubuntu
      else
        run_root mkdir -p "$TARGET_HOME"
        run_root chown 1000:1000 "$TARGET_HOME"
      fi
    fi
  fi
  run_root python3 -c '
import sys, os, tempfile

old_user, old_grp, new_user = sys.argv[1], sys.argv[2], sys.argv[3]
new_home = f"/home/{new_user}"

def atomic_rewrite(path, transform):
    if not os.path.exists(path):
        return
    st = os.stat(path)
    with open(path, "r", encoding="utf-8") as f:
        lines = f.readlines()
    new_lines = [transform(line) for line in lines]
    d = os.path.dirname(path)
    fd, tmp_path = tempfile.mkstemp(dir=d, prefix=os.path.basename(path) + ".")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.writelines(new_lines)
        os.chmod(tmp_path, st.st_mode & 0o7777)
        os.chown(tmp_path, st.st_uid, st.st_gid)
        os.replace(tmp_path, path)
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise

def tx_passwd(line):
    parts = line.rstrip("\n").split(":")
    if len(parts) >= 6 and parts[2] == "1000":
        parts[0] = new_user
        parts[5] = new_home
        return ":".join(parts) + "\n"
    return line

def tx_shadow(line):
    parts = line.rstrip("\n").split(":")
    if len(parts) >= 2 and parts[0] == old_user:
        parts[0] = new_user
        return ":".join(parts) + "\n"
    return line

def tx_group(line):
    parts = line.rstrip("\n").split(":")
    if len(parts) >= 4:
        if parts[2] == "1000":
            parts[0] = new_user
        members = [new_user if m == old_user else m for m in parts[3].split(",") if m]
        parts[3] = ",".join(members)
        return ":".join(parts) + "\n"
    return line

def tx_gshadow(line):
    parts = line.rstrip("\n").split(":")
    if len(parts) >= 4:
        if parts[0] == old_grp:
            parts[0] = new_user
        admins = [new_user if m == old_user else m for m in parts[2].split(",") if m]
        members = [new_user if m == old_user else m for m in parts[3].split(",") if m]
        parts[2] = ",".join(admins)
        parts[3] = ",".join(members)
        return ":".join(parts) + "\n"
    return line

atomic_rewrite("/etc/passwd", tx_passwd)
atomic_rewrite("/etc/shadow", tx_shadow)
atomic_rewrite("/etc/group", tx_group)
atomic_rewrite("/etc/gshadow", tx_gshadow)

def tx_subid(line):
    if line.startswith(old_user + ":"):
        return new_user + ":" + line.split(":", 1)[1]
    return line

for subfile in ("/etc/subuid", "/etc/subgid"):
    if os.path.exists(subfile) and os.path.getsize(subfile) > 0:
        atomic_rewrite(subfile, tx_subid)
' "$CUR_USER" "$CUR_GRP" "$TARGET_USER"
fi

if [[ ! -d /run/sshd ]]; then
  run_root mkdir -p /run/sshd || true
  run_root chmod 0755 /run/sshd || true
fi

if [[ ! -d /tmp/.X11-unix ]]; then
  run_root mkdir -p /tmp/.X11-unix || true
fi
run_root chmod 1777 /tmp/.X11-unix 2>/dev/null || chmod 1777 /tmp/.X11-unix 2>/dev/null || true

ACTIVE_USER="$(getent passwd 1000 | cut -d: -f1)"
ACTIVE_HOME="$(getent passwd 1000 | cut -d: -f6)"
if [[ "${UNPRIVILEGED_MODE}" == "true" && -n "${HOME:-}" && -d "${HOME}" ]]; then
  ACTIVE_HOME="${HOME}"
fi

# 修正 Kubelet 掛載第二 PVC (<HOME>/.local/share/containers) 時以 root 建立的中繼目錄權限
for d in \
  "${ACTIVE_HOME}" \
  "${ACTIVE_HOME}/.local" \
  "${ACTIVE_HOME}/.local/share" \
  "${ACTIVE_HOME}/.local/state" \
  "${ACTIVE_HOME}/.local/share/containers" \
  "${ACTIVE_HOME}/.config" \
  "${ACTIVE_HOME}/.ssh"; do
  if [[ ! -d "$d" ]]; then
    mkdir -p "$d" 2>/dev/null || run_root mkdir -p "$d" || true
  fi
  if [[ "$(stat -c '%u' "$d" 2>/dev/null || echo 0)" != "1000" ]]; then
    run_root chown 1000:1000 "$d" || true
  fi
done

mkdir -p "${RUNTIME_DIR}" "${RUNTIME_DIR}/pulse" 2>/dev/null \
  || run_root mkdir -p "${RUNTIME_DIR}" "${RUNTIME_DIR}/pulse" || true
if [[ "$(stat -c '%u' "${RUNTIME_DIR}" 2>/dev/null || echo 0)" != "1000" ]]; then
  run_root chown -R 1000:1000 "${RUNTIME_DIR}" || true
fi
chmod 700 "${RUNTIME_DIR}" 2>/dev/null || run_root chmod 700 "${RUNTIME_DIR}" || true
if [[ "${RUNTIME_DIR}" != "/tmp/runtime-ubuntu" && ! -e /tmp/runtime-ubuntu ]]; then
  ln -sfn "${RUNTIME_DIR}" /tmp/runtime-ubuntu 2>/dev/null || true
fi

PODMAN_RUN_DIR="/run/user/1000"
mkdir -p "${PODMAN_RUN_DIR}" 2>/dev/null || run_root mkdir -p "${PODMAN_RUN_DIR}" || true
if [[ "$(stat -c '%u' "${PODMAN_RUN_DIR}" 2>/dev/null || echo 0)" != "1000" ]]; then
  run_root chown 1000:1000 "${PODMAN_RUN_DIR}" || true
fi
chmod 0700 "${PODMAN_RUN_DIR}" 2>/dev/null || run_root chmod 0700 "${PODMAN_RUN_DIR}" || true

EFFECTIVE_PASSWD="${PASSWD:-${SELKIES_BASIC_AUTH_PASSWORD:-}}"
if [[ -z "${EFFECTIVE_PASSWD}" && -f /run/secrets/selkies-auth/LINUX_PASSWORD ]]; then
  EFFECTIVE_PASSWD="$(tr -d '\r\n' < /run/secrets/selkies-auth/LINUX_PASSWORD)"
fi

if [[ "${UNPRIVILEGED_MODE}" != "true" && -n "${EFFECTIVE_PASSWD}" ]]; then
  for _ in $(seq 1 5); do
    if printf '%s:%s\n' "${ACTIVE_USER}" "${EFFECTIVE_PASSWD}" | run_root chpasswd 2>/dev/null; then
      break
    fi
    sleep 0.5
  done
fi

# 匯出非機密 Pod 環境變數至 /tmp/pod-robotics.env（供 SSH 與桌面終端機 100% 繼承，絕不寫入密碼）
ENV_FILE="/tmp/pod-robotics.env"
: > "$ENV_FILE"
printf 'export USER=%q\n' "$ACTIVE_USER" >> "$ENV_FILE"
printf 'export LOGNAME=%q\n' "$ACTIVE_USER" >> "$ENV_FILE"
printf 'export HOME=%q\n' "$ACTIVE_HOME" >> "$ENV_FILE"
printf 'export XDG_RUNTIME_DIR=%q\n' "$RUNTIME_DIR" >> "$ENV_FILE"
printf 'export DOCKER_HOST=%q\n' "unix:///run/user/1000/podman.sock" >> "$ENV_FILE"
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
