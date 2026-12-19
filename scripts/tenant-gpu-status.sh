#!/usr/bin/env bash
# Report tenant GPU utilization, active sessions/processes, and idle state as JSON.
set -euo pipefail

USER_NAME="${USER:-$(id -un 2>/dev/null || echo dev)}"
HOST_NAME="$(hostname 2>/dev/null || echo unknown)"

gpu_util_pct=0
gpu_mem_used_mib=0
gpu_mem_total_mib=0

if command -v nvidia-smi >/dev/null 2>&1; then
  _smi_line="$(nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits 2>/dev/null | head -n1 || true)"
  if [[ -n "$_smi_line" ]]; then
    IFS=',' read -r _u _mu _mt <<< "$_smi_line"
    _u="$(echo "${_u:-0}" | tr -dc '0-9')"
    _mu="$(echo "${_mu:-0}" | tr -dc '0-9')"
    _mt="$(echo "${_mt:-0}" | tr -dc '0-9')"
    gpu_util_pct="${_u:-0}"
    gpu_mem_used_mib="${_mu:-0}"
    gpu_mem_total_mib="${_mt:-0}"
  fi
fi

_count_conns() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -Htan state established "( sport = :${port} )" 2>/dev/null | wc -l | tr -d ' '
  else
    echo 0
  fi
}

active_selkies_conns="$(_count_conns "${SELKIES_PORT:-8080}")"
active_ssh_conns="$(_count_conns "${SSH_PORT:-${SSHD_PORT:-2222}}")"
active_xrdp_conns="$(_count_conns "${XRDP_PORT:-3389}")"

active_isaac_procs="$({ pgrep -f 'isaac-sim|omni\.isaac' 2>/dev/null || true; } | wc -l)"
active_isaac_procs="${active_isaac_procs//[[:space:]]/}"
active_isaac_procs="${active_isaac_procs:-0}"

active_podman_containers=0
if command -v podman >/dev/null 2>&1; then
  _xdg_rt="${XDG_RUNTIME_DIR:-/run/user/$(id -u 2>/dev/null || echo 1000)}"
  active_podman_containers="$({ XDG_RUNTIME_DIR="${_xdg_rt}" podman ps -q 2>/dev/null || true; } | wc -l)"
  active_podman_containers="${active_podman_containers//[[:space:]]/}"
  active_podman_containers="${active_podman_containers:-0}"
fi

is_active=false
if (( gpu_util_pct > 5 || active_selkies_conns > 0 || active_ssh_conns > 0 || active_xrdp_conns > 0 || active_isaac_procs > 0 || active_podman_containers > 0 )); then
  is_active=true
fi

STAMP_FILE="${TENANT_IDLE_STAMP_FILE:-/tmp/.tenant-last-active}"
now_ts="$(date +%s)"
idle_seconds=0
if [[ "$is_active" == "true" ]]; then
  echo "$now_ts" > "$STAMP_FILE" 2>/dev/null || true
  idle_seconds=0
else
  if [[ -f "$STAMP_FILE" ]]; then
    last_ts="$(cat "$STAMP_FILE" 2>/dev/null | tr -dc '0-9' || echo "$now_ts")"
    last_ts="${last_ts:-$now_ts}"
    idle_seconds=$(( now_ts - last_ts ))
    (( idle_seconds < 0 )) && idle_seconds=0
  else
    echo "$now_ts" > "$STAMP_FILE" 2>/dev/null || true
    idle_seconds=0
  fi
fi

cat <<EOF
{"user":"${USER_NAME}","hostname":"${HOST_NAME}","gpu_util_pct":${gpu_util_pct},"gpu_mem_used_mib":${gpu_mem_used_mib},"gpu_mem_total_mib":${gpu_mem_total_mib},"active_selkies_conns":${active_selkies_conns},"active_ssh_conns":${active_ssh_conns},"active_xrdp_conns":${active_xrdp_conns},"active_isaac_procs":${active_isaac_procs},"active_podman_containers":${active_podman_containers},"is_active":${is_active},"idle_seconds":${idle_seconds}}
EOF
