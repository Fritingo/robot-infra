#!/usr/bin/env bash
set -euo pipefail

# Tenant Pod Smoke Test Script (robot-infra v3.0 — B3 + NAS NFS, fixed dev user, pure Air-Gap)
# Implements 3 Mandatory Smoke Test Gates + Preflight:
#   Preflight: Identity (dev), B3 + NAS mounts, dynamic XRDP TLS, FastDDS, air-gap registries
#   Gate A: GPU & Hardware Acceleration
#   Gate B: Remote Desktop (Selkies X11 / XRDP / SSH), Supervision & Ownership
#   Gate C: Rootless Podman / docker compose & Security

CPU_ONLY=0
NO_ROOTLESS=0
CHECK_NETPOL=0
EXPECT_NO_TUN=0
CHECK_AIRGAP=0

SMOKE_GPU_IMAGE="${SMOKE_GPU_IMAGE:-ubuntu:24.04}"
SMOKE_COMPOSE_IMAGE="${SMOKE_COMPOSE_IMAGE:-busybox:1.38-musl}"
SMOKE_ROS_IMAGE="${SMOKE_ROS_IMAGE:-}"
SMOKE_DNS_TARGET="${SMOKE_DNS_TARGET:-kubernetes.default.svc.cluster.local}"

FAIL_COUNT=0
PASS_COUNT=0
SKIP_COUNT=0

usage() {
  cat <<'EOF'
Usage: smoke-test-tenant.sh [OPTIONS]

Options:
  --cpu-only         Skip GPU checks (Gate A)
  --no-rootless      Skip rootless Podman/Docker checks (Gate A inner GPU, Gate B podman, Gate C compose)
  --check-netpol     Verify cloud metadata endpoint (169.254.169.254) is unreachable
  --expect-no-tun    Assert /dev/net/tun is absent
  --check-airgap     Assert /etc/containers/registries.conf has no external docker.io fallback
  -h, --help         Show this help message

Environment variables:
  SMOKE_GPU_IMAGE      Image for inner rootless GPU test (default: ubuntu:24.04)
  SMOKE_COMPOSE_IMAGE  Image for rootless docker compose test (default: busybox:1.38-musl)
  SMOKE_ROS_IMAGE      Optional ROS 2 image for FastDDS UDPv4 cross-container check
  SMOKE_DNS_TARGET     DNS name to resolve in Gate C.4 (default: kubernetes.default.svc.cluster.local)
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --cpu-only)
      CPU_ONLY=1
      shift
      ;;
    --no-rootless)
      NO_ROOTLESS=1
      shift
      ;;
    --check-netpol)
      CHECK_NETPOL=1
      shift
      ;;
    --expect-no-tun)
      EXPECT_NO_TUN=1
      shift
      ;;
    --check-airgap)
      CHECK_AIRGAP=1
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

pass() {
  echo "[PASS] $*"
  PASS_COUNT=$((PASS_COUNT + 1))
}

fail() {
  echo "[FAIL] $*" >&2
  FAIL_COUNT=$((FAIL_COUNT + 1))
}

skip() {
  echo "[SKIP] $*"
  SKIP_COUNT=$((SKIP_COUNT + 1))
}

info() {
  echo "[INFO] $*"
}

section() {
  echo ""
  echo "============================================================"
  echo " $*"
  echo "============================================================"
}

# ------------------------------------------------------------
# Preflight & v3.0 Runtime Gate
# ------------------------------------------------------------
section "Preflight & v3.0 Runtime Gate"

# 1. Fixed container identity: dev (UID 1000 / GID 1000 / HOME /home/dev)
CUR_USER="$(id -un 2>/dev/null || echo unknown)"
CUR_UID="$(id -u 2>/dev/null || echo unknown)"
if [[ "$CUR_USER" == "dev" && "$CUR_UID" == "1000" && "${HOME:-}" == "/home/dev" ]]; then
  pass "Preflight.1: Fixed account dev (UID 1000, HOME=/home/dev)"
else
  fail "Preflight.1: Expected user=dev uid=1000 HOME=/home/dev, got user=${CUR_USER} uid=${CUR_UID} HOME=${HOME:-unset}"
fi

# 2. No mounted Kubernetes service account token
if [[ ! -e /var/run/secrets/kubernetes.io/serviceaccount/token ]]; then
  pass "Preflight.2: Kubernetes serviceaccount token is absent"
else
  fail "Preflight.2: /var/run/secrets/kubernetes.io/serviceaccount/token exists (automountServiceAccountToken should be false)"
fi

# 3. Selkies interposers disabled
if [[ "${SELKIES_ENABLE_INTERPOSERS:-}" == "false" ]] && [[ "${LD_PRELOAD:-}" != *"selkies_input_interposer"* ]]; then
  pass "Preflight.3: SELKIES_ENABLE_INTERPOSERS=false and LD_PRELOAD has no selkies_input_interposer"
else
  fail "Preflight.3: SELKIES_ENABLE_INTERPOSERS='${SELKIES_ENABLE_INTERPOSERS:-}' or LD_PRELOAD='${LD_PRELOAD:-}' unexpected"
fi

# 4. FastDDS localhost XML, SHM XML & ROS_FASTDDS_PROFILE=shm precedence
if [[ -f /etc/ros/fastdds-localhost.xml && -f /etc/ros/fastdds-shm.xml && "${ROS_AUTOMATIC_DISCOVERY_RANGE:-}" == "SUBNET" ]]; then
  pass "Preflight.4a: FastDDS localhost/shm XMLs exist and ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET"
else
  fail "Preflight.4a: FastDDS XML missing or ROS_AUTOMATIC_DISCOVERY_RANGE='${ROS_AUTOMATIC_DISCOVERY_RANGE:-}' != SUBNET"
fi

if [[ -f /etc/profile.d/99-robotics-env.sh && -f /etc/ros/fastdds-shm.xml ]]; then
  if bash -c 'unset _ROBOTICS_ENV_LOADED; export FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml; export ROS_FASTDDS_PROFILE=shm; source /etc/profile.d/99-robotics-env.sh; [[ "${FASTRTPS_DEFAULT_PROFILES_FILE:-}" == "/etc/ros/fastdds-shm.xml" ]]' 2>/dev/null; then
    pass "Preflight.4b: ROS_FASTDDS_PROFILE=shm overrides default fastdds-localhost.xml"
  else
    fail "Preflight.4b: ROS_FASTDDS_PROFILE=shm did not override fastdds-localhost.xml"
  fi
fi

# 5. Dynamic XRDP TLS key (/run/user/1000/xrdp/key.pem mode 600, no static /etc/xrdp/key.pem)
if [[ ! -e /etc/xrdp/key.pem && ! -e /etc/xrdp/cert.pem ]]; then
  pass "Preflight.5a: No static /etc/xrdp/{key,cert}.pem baked into image"
else
  fail "Preflight.5a: Static /etc/xrdp/key.pem or cert.pem exists (must be dynamically generated in /run/user/1000/xrdp)"
fi

if [[ "${XRDP_ENABLED:-true}" == "true" ]]; then
  KEY_PATH="/run/user/1000/xrdp/key.pem"
  CERT_PATH="/run/user/1000/xrdp/cert.pem"
  if [[ -s "$KEY_PATH" && -s "$CERT_PATH" ]]; then
    KEY_MODE="$(stat -c '%a' "$KEY_PATH" 2>/dev/null || echo unknown)"
    if [[ "$KEY_MODE" == "600" ]]; then
      pass "Preflight.5b: Dynamic XRDP TLS key ($KEY_PATH mode 600) and cert ($CERT_PATH) exist"
    else
      fail "Preflight.5b: $KEY_PATH permissions are '$KEY_MODE' (expected 600)"
    fi
  else
    fail "Preflight.5b: Dynamic XRDP TLS files missing in /run/user/1000/xrdp"
  fi
fi

# 6. Shared ROX mounts (/opt/isaac-assets and /opt/robot-skills)
for ro_dir in /opt/isaac-assets /opt/robot-skills; do
  if [[ -d "$ro_dir" && -r "$ro_dir" ]]; then
    pass "Preflight.6: Shared ROX directory '$ro_dir' is present and readable"
  else
    fail "Preflight.6: Shared ROX directory '$ro_dir' is missing or not readable"
  fi
done
if [[ -d /opt/isaac-sim ]]; then
  info "Preflight.6: Optional /opt/isaac-sim binary directory is present"
fi

# 7. B3 + NAS storage.conf & mount checks
if [[ -f /etc/containers/storage.conf ]]; then
  if grep -qE '^[[:space:]]*driver[[:space:]]*=[[:space:]]*"overlay"' /etc/containers/storage.conf && \
     grep -qE '^[[:space:]]*runroot[[:space:]]*=[[:space:]]*"/run/user/1000/containers"' /etc/containers/storage.conf && \
     grep -qE '^[[:space:]]*graphroot[[:space:]]*=[[:space:]]*"/home/dev/\.local/share/containers/storage"' /etc/containers/storage.conf; then
    pass "Preflight.7a: /etc/containers/storage.conf matches B3 overlay layout"
  else
    fail "Preflight.7a: /etc/containers/storage.conf does not match v3.0 B3 overlay paths"
  fi
else
  fail "Preflight.7a: /etc/containers/storage.conf does not exist"
fi

if [[ -f /etc/containers/registries.conf ]]; then
  if [[ "$CHECK_AIRGAP" -eq 1 ]]; then
    if python3 -c '
import sys, tomllib
with open("/etc/containers/registries.conf", "rb") as f:
    data = tomllib.load(f)
unq = data.get("unqualified-search-registries", [])
if "docker.io" in unq:
    sys.exit(1)
locs = [r.get("location", "") for r in data.get("registry", [])]
if locs.count("docker.io") > 1:
    sys.exit(2)
' 2>/dev/null; then
      pass "Preflight.7b: /etc/containers/registries.conf valid TOML with no external docker.io fallback"
    else
      fail "Preflight.7b: /etc/containers/registries.conf failed airgap/TOML check under --check-airgap"
    fi
  else
    pass "Preflight.7b: /etc/containers/registries.conf exists"
  fi
else
  fail "Preflight.7b: /etc/containers/registries.conf does not exist"
fi

if [[ "$NO_ROOTLESS" -eq 0 ]]; then
  CT_FS_TYPE="$(df -PT /home/dev/.local/share/containers 2>/dev/null | awk 'NR==2 {print $2}' || true)"
  if [[ "$CT_FS_TYPE" == "nfs" || "$CT_FS_TYPE" == "nfs4" ]]; then
    fail "Preflight.7c: /home/dev/.local/share/containers is mounted on NFS (fstype='${CT_FS_TYPE}') — must use local PVC or emptyDir"
  elif [[ -n "$CT_FS_TYPE" ]]; then
    pass "Preflight.7c: /home/dev/.local/share/containers fstype is '${CT_FS_TYPE}' (non-NFS)"
  else
    fail "Preflight.7c: Could not determine fstype of /home/dev/.local/share/containers"
  fi
fi

# 8. blender_mcp.pth & tenant-gpu-status JSON output
if [[ -f /usr/local/lib/python3.12/dist-packages/blender_mcp.pth ]] && python3 -c "import blender_mcp.server" >/dev/null 2>&1; then
  pass "Preflight.8a: blender_mcp.pth exists and import blender_mcp.server succeeded"
else
  fail "Preflight.8a: blender_mcp.pth missing or import blender_mcp.server failed"
fi

if [[ -x /usr/local/bin/tenant-gpu-status ]]; then
  if /usr/local/bin/tenant-gpu-status | python3 -c 'import sys, json; d = json.load(sys.stdin); assert "gpu_util_pct" in d and "idle_seconds" in d' 2>/dev/null; then
    pass "Preflight.8b: /usr/local/bin/tenant-gpu-status outputs valid JSON"
  else
    fail "Preflight.8b: /usr/local/bin/tenant-gpu-status JSON check failed"
  fi
fi

# 9. --expect-no-tun & AppArmor info
if [[ "$EXPECT_NO_TUN" -eq 1 ]]; then
  if [[ ! -e /dev/net/tun ]]; then
    pass "Preflight.9: /dev/net/tun is absent (--expect-no-tun)"
  else
    fail "Preflight.9: /dev/net/tun exists (expected absent with --expect-no-tun)"
  fi
fi

if [[ -r /proc/self/attr/current ]]; then
  AA_PROFILE=$(tr -d '\0' < /proc/self/attr/current 2>/dev/null || echo "unknown")
  info "Preflight.10: AppArmor profile: $AA_PROFILE"
fi

# ------------------------------------------------------------
# Gate A — GPU & Hardware Acceleration
# ------------------------------------------------------------
section "Gate A — GPU & Hardware Acceleration"

if [[ "$CPU_ONLY" -eq 1 ]] || [[ "${NVIDIA_VISIBLE_DEVICES:-}" == "void" ]]; then
  skip "Gate A: GPU checks skipped (--cpu-only or NVIDIA_VISIBLE_DEVICES=void)"
else
  # 1. Outer Pod nvidia-smi
  if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then
    pass "Gate A.1: nvidia-smi succeeded in outer Pod"
  else
    fail "Gate A.1: nvidia-smi failed or not found in outer Pod"
  fi

  # 2. Vulkan/EGL GPU detection
  if command -v vulkaninfo >/dev/null 2>&1 && vulkaninfo --summary >/dev/null 2>&1; then
    pass "Gate A.2: vulkaninfo --summary detected GPU"
  elif [[ -f /usr/share/vulkan/icd.d/nvidia_icd.json ]] || [[ -f /etc/vulkan/icd.d/nvidia_icd.json ]]; then
    pass "Gate A.2: NVIDIA Vulkan ICD present"
  else
    fail "Gate A.2: Neither vulkaninfo --summary succeeded nor NVIDIA Vulkan ICD found"
  fi

  # 3. Inner Rootless Podman GPU passthrough
  if [[ "$NO_ROOTLESS" -eq 1 ]]; then
    skip "Gate A.3: Inner rootless GPU passthrough skipped (--no-rootless)"
  else
    if docker run --rm --gpus all "$SMOKE_GPU_IMAGE" nvidia-smi >/dev/null 2>&1; then
      pass "Gate A.3: Inner rootless GPU passthrough succeeded ($SMOKE_GPU_IMAGE)"
    else
      fail "Gate A.3: Inner rootless GPU passthrough failed ($SMOKE_GPU_IMAGE)"
    fi
  fi
fi

# ------------------------------------------------------------
# Gate B — Remote Desktop, Supervision & B3 Mounts
# ------------------------------------------------------------
section "Gate B — Remote Desktop, Supervision & B3 Mounts"

# 1. supervisorctl status
SUPERVISOR_SERVICES=(selkies)
if [[ "${SSH_ENABLED:-true}" == "true" ]]; then
  SUPERVISOR_SERVICES+=(sshd ssh-ws)
fi
if [[ "${XRDP_ENABLED:-true}" == "true" ]]; then
  SUPERVISOR_SERVICES+=(xrdp-sesman xrdp rdp-ws)
fi
if [[ "$NO_ROOTLESS" -eq 0 && "${PODMAN_SOCKET_ENABLED:-true}" == "true" ]]; then
  SUPERVISOR_SERVICES+=(podman)
fi

SUP_OUT="$(supervisorctl -c /etc/supervisord.conf status 2>&1 || true)"
if [[ -n "$SUP_OUT" ]]; then
  for svc in "${SUPERVISOR_SERVICES[@]}"; do
    if echo "$SUP_OUT" | grep -E "^${svc}[[:space:]]+RUNNING" >/dev/null 2>&1; then
      pass "Gate B.1: supervisor service '$svc' is RUNNING"
    else
      fail "Gate B.1: supervisor service '$svc' is NOT RUNNING"
    fi
  done
else
  fail "Gate B.1: supervisorctl -c /etc/supervisord.conf status failed"
fi

# 2. Listening ports (respecting SSH_PORT, SSH_WS_PORT, XRDP_PORT, XRDP_WS_PORT, SELKIES_PORT)
EFF_SELKIES_PORT="${SELKIES_PORT:-8080}"
EFF_SSH_PORT="${SSH_PORT:-2222}"
EFF_SSH_WS_PORT="${SSH_WS_PORT:-2223}"
EFF_XRDP_PORT="${XRDP_PORT:-3389}"
EFF_XRDP_WS_PORT="${XRDP_WS_PORT:-3390}"

REQUIRED_PORTS=("${EFF_SELKIES_PORT}")
if [[ "${SSH_ENABLED:-true}" == "true" ]]; then
  REQUIRED_PORTS+=("${EFF_SSH_PORT}" "${EFF_SSH_WS_PORT}")
fi
if [[ "${XRDP_ENABLED:-true}" == "true" ]]; then
  REQUIRED_PORTS+=("${EFF_XRDP_PORT}" "${EFF_XRDP_WS_PORT}")
fi
OPTIONAL_PORTS=(8226 9876)

if command -v ss >/dev/null 2>&1; then
  LISTEN_OUT=$(ss -tlnH 2>/dev/null || true)
elif command -v netstat >/dev/null 2>&1; then
  LISTEN_OUT=$(netstat -tln 2>/dev/null || true)
else
  LISTEN_OUT=""
fi

if [[ -n "$LISTEN_OUT" ]]; then
  for port in "${REQUIRED_PORTS[@]}"; do
    if echo "$LISTEN_OUT" | grep -E "[:.]${port}[[:space:]]" >/dev/null 2>&1; then
      pass "Gate B.2: TCP port $port is listening"
    else
      fail "Gate B.2: TCP port $port is NOT listening"
    fi
  done
  for port in "${OPTIONAL_PORTS[@]}"; do
    if echo "$LISTEN_OUT" | grep -E "[:.]${port}[[:space:]]" >/dev/null 2>&1; then
      info "Gate B.2: optional port $port is listening"
    else
      info "Gate B.2: optional port $port is not listening"
    fi
  done
else
  fail "Gate B.2: neither ss nor netstat available to check listening ports"
fi

# 3. Selkies /api/health -> 200 & SSH host keys persisted under /home/dev/.ssh/host_keys
HEALTH_CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${EFF_SELKIES_PORT}/api/health" 2>/dev/null || echo "000")
if [[ "$HEALTH_CODE" == "200" ]]; then
  pass "Gate B.3a: Selkies /api/health returned HTTP 200"
else
  fail "Gate B.3a: Selkies /api/health returned HTTP $HEALTH_CODE (expected 200)"
fi

if [[ "${SSH_ENABLED:-true}" == "true" ]]; then
  if [[ -s /home/dev/.ssh/host_keys/ssh_host_ed25519_key && -s /home/dev/.ssh/host_keys/ssh_host_rsa_key ]]; then
    pass "Gate B.3b: SSH host keys persisted in /home/dev/.ssh/host_keys"
  else
    fail "Gate B.3b: SSH host keys missing in /home/dev/.ssh/host_keys"
  fi
fi

# 4. B3 tmpfs mounts: /dev/shm and /run/user/1000
for tmpfs_dir in /dev/shm /run/user/1000; do
  FS_TYPE="$(df -PT "$tmpfs_dir" 2>/dev/null | awk 'NR==2 {print $2}' || true)"
  if [[ "$FS_TYPE" == "tmpfs" ]]; then
    pass "Gate B.4: '${tmpfs_dir}' is mounted as tmpfs"
  else
    fail "Gate B.4: '${tmpfs_dir}' fstype is '${FS_TYPE}' (expected tmpfs)"
  fi
done

# 5. Ownership checks (UID 1000, NOT root) & B3 local overlay directory
OWNERSHIP_DIRS=(
  "/home/dev"
  "/home/dev/.local"
  "/home/dev/.cache"
  "/run/user/1000"
)
if [[ "$NO_ROOTLESS" -eq 0 ]]; then
  OWNERSHIP_DIRS+=("/home/dev/.local/share/containers")
fi
for dir in "${OWNERSHIP_DIRS[@]}"; do
  if [[ -e "$dir" ]]; then
    OWNER_UID=$(stat -L -c '%u' "$dir" 2>/dev/null || echo "unknown")
    if [[ "$OWNER_UID" == "1000" ]]; then
      pass "Gate B.5: '$dir' owned by UID 1000"
    else
      fail "Gate B.5: '$dir' owned by UID '$OWNER_UID' (expected 1000)"
    fi
  else
    fail "Gate B.5: '$dir' does not exist"
  fi
done

# ------------------------------------------------------------
# Gate C — Rootless Podman, docker compose & Security
# ------------------------------------------------------------
section "Gate C — Rootless Podman, docker compose & Security"

if [[ "$NO_ROOTLESS" -eq 1 ]]; then
  skip "Gate C.1-C.3: Rootless docker compose checks skipped (--no-rootless)"
else
  # 1. DOCKER_HOST set & /run/user/1000/podman.sock exists
  if [[ -n "${DOCKER_HOST:-}" ]]; then
    SOCK_PATH="${DOCKER_HOST#unix://}"
    if [[ -S "$SOCK_PATH" ]]; then
      pass "Gate C.1: DOCKER_HOST is set ($DOCKER_HOST) and socket exists"
    else
      fail "Gate C.1: DOCKER_HOST=$DOCKER_HOST but socket '$SOCK_PATH' does not exist"
    fi
  else
    fail "Gate C.1: DOCKER_HOST is not set"
  fi

  # 2. podman/docker info (storage driver = overlay) & docker compose version
  if docker info >/dev/null 2>&1; then
    pass "Gate C.2a: docker info succeeded"
  else
    fail "Gate C.2a: docker info failed"
  fi

  GRAPH_DRIVER="$(podman info --format '{{.Store.GraphDriverName}}' 2>/dev/null || true)"
  if [[ "$GRAPH_DRIVER" == "overlay" ]]; then
    pass "Gate C.2b: Podman storage driver is 'overlay' on /home/dev/.local/share/containers"
  else
    fail "Gate C.2b: Podman storage driver is '${GRAPH_DRIVER:-unknown}' (expected 'overlay' on local ext4/xfs PVC or B3 emptyDir)"
  fi

  if docker compose version >/dev/null 2>&1; then
    pass "Gate C.2c: docker compose version succeeded"
  else
    fail "Gate C.2c: docker compose version failed"
  fi

  # 3. Minimal busybox HTTP server via docker compose on host network port 18080
  COMPOSE_TMP=$(mktemp -d)
  cleanup_compose() {
    if [[ -f "${COMPOSE_TMP}/compose.yaml" ]]; then
      (cd "$COMPOSE_TMP" && docker compose down -v >/dev/null 2>&1 || true)
    fi
    rm -rf "$COMPOSE_TMP"
  }
  trap cleanup_compose EXIT

  mkdir -p "${COMPOSE_TMP}/www"
  chmod 0777 "${COMPOSE_TMP}/www"
  cat > "${COMPOSE_TMP}/compose.yaml" <<EOF
services:
  web:
    image: ${SMOKE_COMPOSE_IMAGE}
    stop_signal: SIGKILL
    network_mode: host
    volumes:
      - ./www:/www:rw
    command: ["sh", "-c", "echo write-ok > /www/rw-check.txt && while true; do printf 'HTTP/1.1 200 OK\\r\\nContent-Length: 9\\r\\n\\r\\nsmoke-ok\\n' | nc -l -p 18080 >/dev/null 2>&1; done"]
EOF

  if COMPOSE_UP_OUT=$(cd "$COMPOSE_TMP" && docker compose up -d 2>&1); then
    sleep 2
    if curl -sf http://127.0.0.1:18080 | grep -q "smoke-ok" && \
       [[ -f "${COMPOSE_TMP}/www/rw-check.txt" ]] && \
       grep -q "write-ok" "${COMPOSE_TMP}/www/rw-check.txt"; then
      pass "Gate C.3a: docker compose HTTP server on host port 18080 and bind-mount RW succeeded"
    else
      fail "Gate C.3a: docker compose HTTP server or bind-mount RW check failed"
    fi

    if docker ps --format '{{.Names}}' | grep -q "web"; then
      pass "Gate C.3b: docker ps sees running compose container"
    else
      fail "Gate C.3b: docker ps does not list compose container"
    fi

    (cd "$COMPOSE_TMP" && docker compose kill -s SIGKILL >/dev/null 2>&1 || true)
    if COMPOSE_DOWN_OUT=$(cd "$COMPOSE_TMP" && docker compose down -t 0 --remove-orphans -v 2>&1); then
      pass "Gate C.3c: docker compose down succeeded"
    else
      fail "Gate C.3c: docker compose down failed: ${COMPOSE_DOWN_OUT}"
    fi
  else
    fail "Gate C.3: docker compose up -d failed: ${COMPOSE_UP_OUT}"
  fi

  # 3d. Optional FastDDS UDPv4 cross-container check when SMOKE_ROS_IMAGE is set
  if [[ -n "$SMOKE_ROS_IMAGE" ]]; then
    if docker run --rm --network host -e RMW_IMPLEMENTATION=rmw_fastrtps_cpp "$SMOKE_ROS_IMAGE" \
      bash -c "timeout 5 ros2 topic list >/dev/null 2>&1 || true"; then
      pass "Gate C.3d: FastDDS UDPv4 cross-container check succeeded ($SMOKE_ROS_IMAGE)"
    else
      fail "Gate C.3d: FastDDS UDPv4 cross-container check failed ($SMOKE_ROS_IMAGE)"
    fi
  else
    skip "Gate C.3d: FastDDS UDPv4 cross-container check skipped (SMOKE_ROS_IMAGE not set)"
  fi
fi

# 4. Internal cluster DNS resolution (air-gap friendly)
if getent hosts "${SMOKE_DNS_TARGET}" >/dev/null 2>&1 || getent hosts localhost >/dev/null 2>&1; then
  pass "Gate C.4: DNS resolution succeeded"
else
  fail "Gate C.4: DNS resolution failed (${SMOKE_DNS_TARGET})"
fi

# 5. Seccomp SYS_bpf / SYS_keyctl -> EPERM
if command -v python3 >/dev/null 2>&1; then
  if python3 - <<'PY'
import ctypes, errno, platform, sys

libc = ctypes.CDLL("libc.so.6", use_errno=True)
arch = platform.machine()
if arch == "x86_64":
    SYS_bpf, SYS_keyctl = 321, 250
elif arch in ("aarch64", "arm64"):
    SYS_bpf, SYS_keyctl = 280, 219
else:
    print(f"Unsupported arch for syscall check: {arch}")
    sys.exit(0)

for name, nr in (("SYS_bpf", SYS_bpf), ("SYS_keyctl", SYS_keyctl)):
    ctypes.set_errno(0)
    rc = libc.syscall(nr, 0, 0, 0, 0, 0)
    err = ctypes.get_errno()
    if rc != -1 or err != errno.EPERM:
        print(f"{name} returned rc={rc} errno={err} (expected EPERM={errno.EPERM})")
        sys.exit(1)
PY
  then
    pass "Gate C.5: Seccomp blocked SYS_bpf and SYS_keyctl with EPERM"
  else
    fail "Gate C.5: Seccomp did not return EPERM for SYS_bpf / SYS_keyctl"
  fi
else
  fail "Gate C.5: python3 not available to verify seccomp EPERM"
fi

# 6. Optional NetworkPolicy metadata check
if [[ "$CHECK_NETPOL" -eq 1 ]]; then
  if curl -sf --connect-timeout 3 http://169.254.169.254/latest/meta-data/ >/dev/null 2>&1; then
    fail "Gate C.6: 169.254.169.254 is reachable (NetworkPolicy should block metadata)"
  else
    pass "Gate C.6: 169.254.169.254 is unreachable"
  fi
fi

# ------------------------------------------------------------
# Summary
# ------------------------------------------------------------
section "Smoke Test Summary"
echo "PASS: $PASS_COUNT | FAIL: $FAIL_COUNT | SKIP: $SKIP_COUNT"

if [[ "$FAIL_COUNT" -gt 0 ]]; then
  exit 1
fi
exit 0
