#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# WARNING — DEDICATED GPU NODES ONLY (workload=robot-gpu)
# ==============================================================================
# ONLY run this script manually ONCE on the 4 dedicated GPU nodes labeled
# `workload=robot-gpu` (hosting up to 30 robot-infra tenants per node).
# NEVER run this script on control-plane, storage, ingress, or other shared
# cluster nodes, and NEVER deploy it as a cluster-wide DaemonSet.
# ==============================================================================

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SYSCTL_FILE="/etc/sysctl.d/99-robot-gpu-node.conf"
LOCAL_PATH_DIR="${LOCAL_PATH_DIR:-/var/lib/robot-local-path}"
SECCOMP_DST="/var/lib/kubelet/seccomp/podman-rootless-seccomp.json"
DEFAULT_SECCOMP_SRC="${ROOT_DIR}/charts/robot-workspace/files/podman-rootless-seccomp.json"
DRY_RUN=0
CHECK_ONLY=0
INSTALL_SECCOMP=0
SECCOMP_SRC="${DEFAULT_SECCOMP_SRC}"
REGISTRY_HOST=""
INSECURE_REGISTRY=0

declare -A TARGET_SYSCTL=(
  ["fs.inotify.max_user_instances"]="8192"
  ["fs.inotify.max_user_watches"]="2097152"
  ["fs.aio-max-nr"]="1048576"
  ["kernel.pid_max"]="4194304"
)

SYSCTL_KEYS=(
  "fs.inotify.max_user_instances"
  "fs.inotify.max_user_watches"
  "fs.aio-max-nr"
  "kernel.pid_max"
)

usage() {
  cat <<'EOF'
Usage: sudo ./scripts/init-gpu-node.sh [OPTIONS]

One-time manual host tuning and readiness check for the 4 dedicated GPU nodes
(workload=robot-gpu). NEVER run on non-GPU cluster nodes.

Options:
  --dry-run                Print planned changes and run read-only node checks without modifying the host
  --check                  Verify sysctl values, containerd, unprivileged userns, NVIDIA runtime, /var/lib/robot-local-path, and seccomp profile (read-only)
  --install-seccomp [PATH] Install podman-rootless-seccomp.json directly to /var/lib/kubelet/seccomp/podman-rootless-seccomp.json
  --registry HOST          Configure /etc/containerd/certs.d/HOST/hosts.toml and containerd config_path
  --insecure-registry      Use HTTP (instead of HTTPS) for --registry in hosts.toml
  -h, --help               Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --check)
      CHECK_ONLY=1
      shift
      ;;
    --install-seccomp)
      INSTALL_SECCOMP=1
      if [[ $# -ge 2 && "${2}" != -* ]]; then
        SECCOMP_SRC="$2"
        shift 2
      else
        shift
      fi
      ;;
    --registry)
      REGISTRY_HOST="${2:?--registry requires HOST[:PORT]}"
      shift 2
      ;;
    --insecure-registry)
      INSECURE_REGISTRY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

PASS_COUNT=0
WARN_COUNT=0
FAIL_COUNT=0

ok()   { echo "[OK]   $*"; PASS_COUNT=$((PASS_COUNT + 1)); }
warn() { echo "[WARN] $*" >&2; WARN_COUNT=$((WARN_COUNT + 1)); }
fail() { echo "[FAIL] $*" >&2; FAIL_COUNT=$((FAIL_COUNT + 1)); }
info() { echo "[INFO] $*"; }

render_sysctl_conf() {
  cat <<'EOF'
# Managed by robot-infra v3.0 scripts/init-gpu-node.sh
# Dedicated GPU nodes (workload=robot-gpu) ONLY — 30 tenants/node tuning
fs.inotify.max_user_instances=8192
fs.inotify.max_user_watches=2097152
fs.aio-max-nr=1048576
kernel.pid_max=4194304
EOF
}

apply_sysctl() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    info "DRY-RUN: would write ${SYSCTL_FILE} with:"
    render_sysctl_conf | sed 's/^/  /'
    info "DRY-RUN: would run 'sysctl --system' (or 'sysctl -p ${SYSCTL_FILE}')"
    return 0
  fi

  if [[ "$(id -u)" -ne 0 ]]; then
    echo "[ERROR] Applying sysctl requires root privileges (use sudo, or run with --check / --dry-run)." >&2
    exit 1
  fi

  info "Writing persistent sysctl configuration to ${SYSCTL_FILE}..."
  mkdir -p /etc/sysctl.d
  render_sysctl_conf > "${SYSCTL_FILE}"
  chmod 0644 "${SYSCTL_FILE}"

  if command -v sysctl >/dev/null 2>&1; then
    sysctl -p "${SYSCTL_FILE}"
  else
    echo "[ERROR] 'sysctl' command not found." >&2
    exit 1
  fi
}

check_sysctl_values() {
  echo ""
  echo "=== 1. Kernel sysctl tuning (30 tenants/node) ==="
  for key in "${SYSCTL_KEYS[@]}"; do
    target="${TARGET_SYSCTL[$key]}"
    current="$(sysctl -n "$key" 2>/dev/null || echo "")"
    if [[ -z "$current" ]]; then
      fail "sysctl ${key} is unreadable (target >= ${target})"
    elif [[ "$current" =~ ^[0-9]+$ ]] && (( current >= target )); then
      ok "sysctl ${key}=${current} (target >= ${target})"
    else
      fail "sysctl ${key}=${current} is below target ${target}"
    fi
  done

  if [[ -f "${SYSCTL_FILE}" ]]; then
    ok "Persistent file ${SYSCTL_FILE} exists"
  else
    if [[ "$DRY_RUN" -eq 1 ]]; then
      info "Persistent file ${SYSCTL_FILE} not yet created (dry-run)"
    else
      warn "Persistent file ${SYSCTL_FILE} does not exist yet"
    fi
  fi
}

check_containerd() {
  echo ""
  echo "=== 2. containerd Runtime ==="
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet containerd 2>/dev/null; then
    ok "systemd service 'containerd' is active"
  elif [[ -S /run/containerd/containerd.sock ]]; then
    ok "/run/containerd/containerd.sock exists"
  else
    fail "containerd is not active and /run/containerd/containerd.sock was not found"
  fi

  if [[ -f /etc/containerd/config.toml ]]; then
    if grep -qiE 'config_path\s*=\s*""' /etc/containerd/config.toml 2>/dev/null; then
      warn "/etc/containerd/config.toml has an empty config_path=\"\" (containerd 2.x transfer.v1.local may ignore certs.d; set config_path = \"/etc/containerd/certs.d\")"
    elif grep -qiE 'config_path\s*=\s*".*:.*"' /etc/containerd/config.toml 2>/dev/null; then
      warn "/etc/containerd/config.toml uses a colon-separated config_path (recommend setting exactly config_path = \"/etc/containerd/certs.d\")"
    elif grep -qiE 'config_path\s*=\s*"/etc/containerd/certs\.d"' /etc/containerd/config.toml 2>/dev/null; then
      ok "/etc/containerd/config.toml points config_path to /etc/containerd/certs.d"
    fi
  fi

  if [[ -n "$REGISTRY_HOST" && -f "/etc/containerd/certs.d/${REGISTRY_HOST}/hosts.toml" ]]; then
    ok "Registry hosts.toml exists for ${REGISTRY_HOST}"
  fi
}

check_userns() {
  echo ""
  echo "=== 3. Unprivileged User Namespaces & AppArmor (Rootless Podman) ==="
  if [[ -r /proc/sys/kernel/unprivileged_userns_clone ]]; then
    uclone="$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null || echo "")"
    if [[ "$uclone" == "1" ]]; then
      ok "kernel.unprivileged_userns_clone=1"
    else
      fail "kernel.unprivileged_userns_clone=${uclone} (must be 1 for rootless Podman)"
    fi
  else
    info "kernel.unprivileged_userns_clone not present on this kernel (standard on Ubuntu 24.04+)"
  fi

  if [[ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]]; then
    aa_restrict="$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo "")"
    if [[ "$aa_restrict" == "0" ]]; then
      ok "kernel.apparmor_restrict_unprivileged_userns=0 (unprivileged userns allowed)"
    else
      warn "kernel.apparmor_restrict_unprivileged_userns=${aa_restrict} (Ubuntu 24.04 AppArmor restricts userns; tenant Pods MUST use appArmorProfile: Unconfined or a dedicated Podman profile)"
    fi
  else
    info "kernel.apparmor_restrict_unprivileged_userns not present on this kernel"
  fi

  if command -v unshare >/dev/null 2>&1 && unshare -U true 2>/dev/null; then
    ok "Host 'unshare -U true' succeeded"
  else
    warn "Host 'unshare -U true' failed (verify userns/AppArmor settings for rootless Podman)"
  fi
}

check_nvidia() {
  echo ""
  echo "=== 4. NVIDIA Container Runtime & GPU Status ==="
  if command -v nvidia-smi >/dev/null 2>&1; then
    if gpu_list="$(nvidia-smi -L 2>/dev/null)" && [[ -n "$gpu_list" ]]; then
      gpu_count="$(printf '%s\n' "$gpu_list" | wc -l | tr -d ' ')"
      ok "nvidia-smi detected ${gpu_count} GPU/MIG entries"
      printf '%s\n' "$gpu_list" | sed 's/^/  /'
    else
      fail "nvidia-smi returned no GPUs (is this really a dedicated GPU node?)"
    fi
  else
    fail "nvidia-smi not found (NVIDIA driver not installed on this host)"
  fi

  if command -v nvidia-container-runtime >/dev/null 2>&1 || command -v nvidia-ctk >/dev/null 2>&1; then
    ok "NVIDIA Container Toolkit binary found ($(command -v nvidia-container-runtime || command -v nvidia-ctk))"
  else
    fail "Neither nvidia-container-runtime nor nvidia-ctk found"
  fi

  if [[ -f /etc/containerd/config.toml ]]; then
    if grep -qi 'nvidia' /etc/containerd/config.toml 2>/dev/null; then
      ok "/etc/containerd/config.toml references NVIDIA runtime"
    elif compgen -G "/etc/containerd/conf.d/*nvidia*.toml" >/dev/null 2>&1; then
      ok "/etc/containerd/conf.d/*nvidia*.toml configures NVIDIA runtime"
    else
      warn "Neither /etc/containerd/config.toml nor /etc/containerd/conf.d/ references NVIDIA runtime (verify GPU Operator / RuntimeClass)"
    fi
  else
    info "/etc/containerd/config.toml not present (may be managed elsewhere or by GPU Operator)"
  fi
}

apply_local_path_dir() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    info "DRY-RUN: would create ${LOCAL_PATH_DIR} (mode 0755)"
    return 0
  fi

  if [[ "$(id -u)" -ne 0 ]]; then
    echo "[ERROR] Creating ${LOCAL_PATH_DIR} requires root privileges (use sudo, or run with --check / --dry-run)." >&2
    exit 1
  fi

  info "Ensuring local-path storage directory ${LOCAL_PATH_DIR} exists (mode 0755)..."
  mkdir -p "${LOCAL_PATH_DIR}"
  chmod 0755 "${LOCAL_PATH_DIR}"
}

check_local_path_storage() {
  echo ""
  echo "=== 5. Local-Path Persistent Container Storage (/var/lib/robot-local-path) ==="
  local probe_dir="${LOCAL_PATH_DIR}"
  if [[ ! -d "$probe_dir" ]]; then
    if [[ "$DRY_RUN" -eq 1 || "$CHECK_ONLY" -eq 1 ]]; then
      warn "${LOCAL_PATH_DIR} does not exist yet; probing nearest existing parent directory"
    else
      fail "${LOCAL_PATH_DIR} does not exist"
    fi
    while [[ ! -d "$probe_dir" && "$probe_dir" != "/" ]]; do
      probe_dir="$(dirname "$probe_dir")"
    done
  else
    ok "Directory ${LOCAL_PATH_DIR} exists"
  fi

  local fstype=""
  if command -v findmnt >/dev/null 2>&1; then
    fstype="$(findmnt -n -o FSTYPE --target "$probe_dir" 2>/dev/null || echo "")"
  fi
  if [[ -z "$fstype" ]]; then
    fstype="$(df -PT "$probe_dir" 2>/dev/null | awk 'NR==2 {print $2}' || echo "")"
  fi

  if [[ "$fstype" =~ ^nfs ]]; then
    fail "${LOCAL_PATH_DIR} (via ${probe_dir}) is backed by NFS (${fstype}) — refusing to proceed!"
    echo "[ERROR] NFS is strictly forbidden for ${LOCAL_PATH_DIR}. Mount a local ext4/xfs NVMe volume instead." >&2
    exit 1
  elif [[ "$fstype" == "ext4" || "$fstype" == "xfs" ]]; then
    ok "Filesystem for ${probe_dir} is ${fstype}"
  else
    fail "Unsupported or undetected filesystem '${fstype:-unknown}' for ${probe_dir} (require ext4 or xfs)"
  fi

  local mount_info=""
  local total_gb=""
  local mountpoint=""
  if command -v df >/dev/null 2>&1; then
    mount_info="$(df -BG "$probe_dir" 2>/dev/null | awk 'NR==2 {print $2, $4, $6}' || echo "")"
    if [[ -n "$mount_info" ]]; then
      total_gb="$(awk '{gsub(/G/, "", $1); print $1}' <<< "$mount_info")"
      local avail_gb
      avail_gb="$(awk '{print $2}' <<< "$mount_info")"
      mountpoint="$(awk '{print $3}' <<< "$mount_info")"
      info "Mountpoint: ${mountpoint} | Total: ${total_gb}G | Available: ${avail_gb}"
    fi
  fi

  info "Capacity planning: 30 tenants x 60Gi ≈ 1.8TB+, recommend dedicated >= 2TB-4TB NVMe RAID/LVM for /var/lib/robot-local-path"
  if [[ "$total_gb" =~ ^[0-9]+$ ]] && (( total_gb < 1800 )); then
    warn "Detected total capacity ${total_gb}G on ${mountpoint:-$probe_dir} is below recommended 1800Gi minimum"
  fi
}

install_seccomp_profile() {
  if [[ "$INSTALL_SECCOMP" -eq 0 ]]; then
    return 0
  fi
  if [[ ! -f "$SECCOMP_SRC" ]]; then
    echo "[ERROR] Seccomp profile source not found: ${SECCOMP_SRC}" >&2
    exit 1
  fi
  if [[ "$DRY_RUN" -eq 1 ]]; then
    info "DRY-RUN: would install ${SECCOMP_SRC} -> ${SECCOMP_DST} (mode 0644)"
    return 0
  fi
  if [[ "$(id -u)" -ne 0 ]]; then
    echo "[ERROR] Installing seccomp profile requires root privileges (use sudo)." >&2
    exit 1
  fi
  mkdir -p "$(dirname "$SECCOMP_DST")"
  install -m 0644 "$SECCOMP_SRC" "$SECCOMP_DST"
  info "Installed seccomp profile to ${SECCOMP_DST}"
}

configure_containerd_registry() {
  if [[ -z "$REGISTRY_HOST" ]]; then
    return 0
  fi
  local scheme="https"
  [[ "$INSECURE_REGISTRY" -eq 1 ]] && scheme="http"
  local hosts_file="/etc/containerd/certs.d/${REGISTRY_HOST}/hosts.toml"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    info "DRY-RUN: would write ${hosts_file} with server = \"${scheme}://${REGISTRY_HOST}\""
    info "DRY-RUN: would set config_path = \"/etc/containerd/certs.d\" in /etc/containerd/config.toml"
    return 0
  fi
  if [[ "$(id -u)" -ne 0 ]]; then
    echo "[ERROR] Configuring containerd registry requires root privileges (use sudo)." >&2
    exit 1
  fi
  mkdir -p "$(dirname "$hosts_file")"
  cat > "$hosts_file" <<EOF
server = "${scheme}://${REGISTRY_HOST}"

[host."${scheme}://${REGISTRY_HOST}"]
  capabilities = ["pull", "resolve"]
EOF
  chmod 0644 "$hosts_file"
  if [[ -f /etc/containerd/config.toml ]]; then
    sed -i 's|config_path = "/etc/containerd/certs.d:/etc/docker/certs.d"|config_path = "/etc/containerd/certs.d"|g' /etc/containerd/config.toml
    sed -i 's|config_path = ""|config_path = "/etc/containerd/certs.d"|g' /etc/containerd/config.toml
  fi
  info "Configured ${hosts_file} (${scheme}). Restart containerd: sudo systemctl restart containerd"
}

check_seccomp_profile() {
  echo ""
  echo "=== 6. Kubelet Seccomp Profile (podman-rootless-seccomp.json) ==="
  if [[ -f "$SECCOMP_DST" ]]; then
    ok "Seccomp profile present at ${SECCOMP_DST}"
  elif [[ -f "/var/lib/kubelet/seccomp/profiles/podman-rootless-seccomp.json" ]]; then
    warn "Seccomp profile found under seccomp/profiles/ instead of ${SECCOMP_DST} (Kubelet reads ${SECCOMP_DST} for localhostProfile: podman-rootless-seccomp.json)"
  else
    warn "Seccomp profile missing at ${SECCOMP_DST} (run with --install-seccomp)"
  fi
}

echo "=============================================================================="
echo " robot-infra v3.0 — Dedicated GPU Node Tuning (workload=robot-gpu ONLY)"
echo " Hostname: $(hostname 2>/dev/null || echo unknown)"
echo " Mode:     $(if [[ "$CHECK_ONLY" -eq 1 ]]; then echo 'CHECK (read-only)'; elif [[ "$DRY_RUN" -eq 1 ]]; then echo 'DRY-RUN (no changes)'; else echo 'APPLY + CHECK'; fi)"
echo "=============================================================================="

if [[ "$CHECK_ONLY" -eq 0 ]]; then
  apply_sysctl
  apply_local_path_dir
  install_seccomp_profile
  configure_containerd_registry
fi

check_sysctl_values
check_containerd
check_userns
check_nvidia
check_local_path_storage
check_seccomp_profile

echo ""
echo "=============================================================================="
echo " Summary: OK=${PASS_COUNT} | WARN=${WARN_COUNT} | FAIL=${FAIL_COUNT}"
echo "=============================================================================="

if [[ "$FAIL_COUNT" -gt 0 ]]; then
  exit 1
fi
exit 0
