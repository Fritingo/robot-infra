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

SYSCTL_FILE="/etc/sysctl.d/99-robot-gpu-node.conf"
DRY_RUN=0
CHECK_ONLY=0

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
  --dry-run    Print planned sysctl changes and run read-only node checks without modifying the host
  --check      Verify sysctl values, containerd, unprivileged userns, and NVIDIA runtime/GPU status (read-only)
  -h, --help   Show this help message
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

  if command -v containerd >/dev/null 2>&1; then
    info "containerd version: $(containerd --version 2>/dev/null || echo unknown)"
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
    else
      warn "/etc/containerd/config.toml has no 'nvidia' runtime stanza (verify GPU Operator / RuntimeClass)"
    fi
  else
    info "/etc/containerd/config.toml not present (may be managed elsewhere or by GPU Operator)"
  fi
}

echo "=============================================================================="
echo " robot-infra v3.0 — Dedicated GPU Node Tuning (workload=robot-gpu ONLY)"
echo " Hostname: $(hostname 2>/dev/null || echo unknown)"
echo " Mode:     $(if [[ "$CHECK_ONLY" -eq 1 ]]; then echo 'CHECK (read-only)'; elif [[ "$DRY_RUN" -eq 1 ]]; then echo 'DRY-RUN (no changes)'; else echo 'APPLY + CHECK'; fi)"
echo "=============================================================================="

if [[ "$CHECK_ONLY" -eq 0 ]]; then
  apply_sysctl
fi

check_sysctl_values
check_containerd
check_userns
check_nvidia

echo ""
echo "=============================================================================="
echo " Summary: OK=${PASS_COUNT} | WARN=${WARN_COUNT} | FAIL=${FAIL_COUNT}"
echo "=============================================================================="

if [[ "$FAIL_COUNT" -gt 0 ]]; then
  exit 1
fi
exit 0
