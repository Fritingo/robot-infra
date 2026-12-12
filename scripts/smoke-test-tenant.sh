#!/usr/bin/env bash
set -euo pipefail

# Tenant Pod Smoke Test Script
# Implements 3 Mandatory Smoke Test Gates:
#   Gate A: GPU & Hardware Acceleration
#   Gate B: Remote Desktop, Supervision & Ownership
#   Gate C: Rootless docker compose & Security

CPU_ONLY=0
NO_ROOTLESS=0
CHECK_NETPOL=0

SMOKE_GPU_IMAGE="${SMOKE_GPU_IMAGE:-ubuntu:24.04}"
SMOKE_COMPOSE_IMAGE="${SMOKE_COMPOSE_IMAGE:-alpine:3.20}"

FAIL_COUNT=0
PASS_COUNT=0
SKIP_COUNT=0

usage() {
  cat <<'EOF'
Usage: smoke-test-tenant.sh [OPTIONS]

Options:
  --cpu-only       Skip GPU checks (Gate A)
  --no-rootless    Skip rootless Podman/Docker checks (Gate A inner GPU, Gate B podman, Gate C compose)
  --check-netpol   Verify cloud metadata endpoint (169.254.169.254) is unreachable
  -h, --help       Show this help message

Environment variables:
  SMOKE_GPU_IMAGE      Image for inner rootless GPU test (default: ubuntu:24.04)
  SMOKE_COMPOSE_IMAGE  Image for rootless docker compose test (default: alpine:3.20)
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

section() {
  echo ""
  echo "============================================================"
  echo " $*"
  echo "============================================================"
}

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
# Gate B — Remote Desktop, Supervision & Ownership
# ------------------------------------------------------------
section "Gate B — Remote Desktop, Supervision & Ownership"

# 1. supervisorctl status
SUPERVISOR_SERVICES=(selkies sshd ssh-ws xrdp-sesman xrdp rdp-ws)
if [[ "$NO_ROOTLESS" -eq 0 ]]; then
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

# 2. Listening ports
REQUIRED_PORTS=(8080 2222 2223 3389 3390)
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
      pass "Gate B.2: port $port is listening"
    else
      fail "Gate B.2: port $port is NOT listening"
    fi
  done
else
  fail "Gate B.2: neither ss nor netstat available to check listening ports"
fi

# 3. Selkies /api/health -> 200
HEALTH_CODE=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/api/health 2>/dev/null || echo "000")
if [[ "$HEALTH_CODE" == "200" ]]; then
  pass "Gate B.3: Selkies /api/health returned HTTP 200"
else
  fail "Gate B.3: Selkies /api/health returned HTTP $HEALTH_CODE (expected 200)"
fi

# 4. /dev/shm is tmpfs
SHM_FSTYPE=$(df -PT /dev/shm 2>/dev/null | awk 'NR==2 {print $2}' || true)
if [[ "$SHM_FSTYPE" == "tmpfs" ]]; then
  pass "Gate B.4: /dev/shm is tmpfs"
else
  fail "Gate B.4: /dev/shm fstype is '$SHM_FSTYPE' (expected tmpfs)"
fi

# 5. Ownership checks (UID 1000, NOT root)
OWNERSHIP_DIRS=(
  "${HOME}"
  "/home/ubuntu/.local"
  "/home/ubuntu/.local/share/containers"
  "/run/user/$(id -u)"
)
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
# Gate C — Rootless docker compose & Security
# ------------------------------------------------------------
section "Gate C — Rootless docker compose & Security"

if [[ "$NO_ROOTLESS" -eq 1 ]]; then
  skip "Gate C.1-C.3: Rootless docker compose checks skipped (--no-rootless)"
else
  # 1. DOCKER_HOST set & socket exists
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

  # 2. docker info & docker compose version
  if docker info >/dev/null 2>&1; then
    pass "Gate C.2a: docker info succeeded"
  else
    fail "Gate C.2a: docker info failed"
  fi

  if docker compose version >/dev/null 2>&1; then
    pass "Gate C.2b: docker compose version succeeded"
  else
    fail "Gate C.2b: docker compose version failed"
  fi

  # 3. Minimal alpine HTTP server via docker compose on host network port 18080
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
fi

# 4. DNS resolution
if getent hosts github.com >/dev/null 2>&1 || getent hosts kubernetes.default.svc.cluster.local >/dev/null 2>&1; then
  pass "Gate C.4: DNS resolution succeeded"
else
  fail "Gate C.4: DNS resolution failed"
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
