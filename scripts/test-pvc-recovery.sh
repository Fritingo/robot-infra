#!/usr/bin/env bash
set -euo pipefail

# Automated Pod-kill B3 + NAS PVC recovery chaos test (robot-infra v3.0)
# Verifies after force-deleting a tenant Pod:
#   1. Personal NAS PVC (/home/dev/ros2_ws) & SSH host keys (/home/dev/.ssh/host_keys) survive.
#   2. /home/dev/.cache emptyDir resets cleanly; /home/dev/.local/share/containers persists in pvc mode (default) or resets in emptyDir mode.
#   3. UID 1000 (dev) ownership, /run/user/1000 tmpfs, dynamic XRDP TLS key (0600), and workspace ports recover.

NS=""
DEPLOYMENT=""
USER_NAME="dev"
TIMEOUT="300s"
CONTAINERS_MODE="auto"

usage() {
  cat <<'EOF'
Usage: test-pvc-recovery.sh --namespace <ns> --deployment <name> [OPTIONS]

Options:
  --namespace <ns>                  Kubernetes namespace (required)
  --deployment <name>               Deployment name (required)
  --user <username>                 Container account name (default: dev)
  --timeout <duration>              kubectl wait timeout (default: 300s)
  --containers-mode auto|pvc|emptyDir
                                    Expected persistence mode for /home/dev/.local/share/containers (default: auto)
  -h, --help                        Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --namespace|-n)
      NS="$2"
      shift 2
      ;;
    --deployment|-d)
      DEPLOYMENT="$2"
      shift 2
      ;;
    --user|-u)
      USER_NAME="$2"
      shift 2
      ;;
    --timeout)
      TIMEOUT="$2"
      shift 2
      ;;
    --containers-mode)
      CONTAINERS_MODE="$2"
      shift 2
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

if [[ -z "$NS" ]] || [[ -z "$DEPLOYMENT" ]]; then
  echo "Error: --namespace and --deployment are required" >&2
  usage >&2
  exit 2
fi

if [[ "$CONTAINERS_MODE" != "auto" && "$CONTAINERS_MODE" != "pvc" && "$CONTAINERS_MODE" != "emptyDir" ]]; then
  echo "Error: --containers-mode must be one of: auto, pvc, emptyDir (got '$CONTAINERS_MODE')" >&2
  exit 2
fi

if [[ "$CONTAINERS_MODE" == "auto" ]]; then
  CONTAINERS_MODE=$(kubectl -n "$NS" get deployment "$DEPLOYMENT" -o json \
    | python3 -c "
import json, sys
dep = json.load(sys.stdin)
vols = ((dep.get('spec') or {}).get('template') or {}).get('spec', {}).get('volumes') or []
for v in vols:
    if v.get('name') == 'containers-storage':
        if 'persistentVolumeClaim' in v:
            print('pvc')
            sys.exit(0)
        if 'emptyDir' in v:
            print('emptyDir')
            sys.exit(0)
print('unknown')
")
  if [[ "$CONTAINERS_MODE" != "pvc" && "$CONTAINERS_MODE" != "emptyDir" ]]; then
    echo "FAIL: Could not auto-detect containers-storage volume mode for deployment/$DEPLOYMENT in $NS (got '$CONTAINERS_MODE')" >&2
    exit 1
  fi
fi
echo "[INFO] containers-storage persistence mode: $CONTAINERS_MODE"

get_pod() {
  local selector
  selector=$(kubectl -n "$NS" get deployment "$DEPLOYMENT" -o jsonpath='{.spec.selector.matchLabels}' 2>/dev/null \
    | python3 -c "import json,sys; d=json.load(sys.stdin); print(','.join(f'{k}={v}' for k,v in d.items()))")
  kubectl -n "$NS" get pods -l "$selector" --field-selector=status.phase=Running -o jsonpath='{.items[0].metadata.name}'
}

POD=$(get_pod)
if [[ -z "$POD" ]]; then
  echo "FAIL: No Running pod found for deployment/$DEPLOYMENT in namespace $NS" >&2
  exit 1
fi
echo "[INFO] Target Pod: $POD (namespace=$NS, user=$USER_NAME)"

MARKER_TOKEN="chaos-$(date +%s)-$$"
HOME_DIR="/home/${USER_NAME}"

echo "[STEP 1] Writing NAS + ephemeral B3 markers and capturing SSH host key fingerprint..."
kubectl -n "$NS" exec "$POD" -- bash -c "
  set -euo pipefail
  mkdir -p '${HOME_DIR}/ros2_ws' '${HOME_DIR}/.cache/ov' '${HOME_DIR}/.local/share/containers'
  echo '${MARKER_TOKEN}' > '${HOME_DIR}/ros2_ws/.chaos-marker'
  echo '${MARKER_TOKEN}' > '${HOME_DIR}/.cache/ov/.chaos-marker'
  echo '${MARKER_TOKEN}' > '${HOME_DIR}/.local/share/containers/.chaos-marker'
"

SSH_FP_BEFORE=$(kubectl -n "$NS" exec "$POD" -- bash -c "
  for k in '${HOME_DIR}/.ssh/host_keys/ssh_host_ed25519_key.pub' '${HOME_DIR}/.ssh/host_keys/ssh_host_rsa_key.pub'; do
    if [[ -f \"\$k\" ]]; then
      ssh-keygen -lf \"\$k\" | awk '{print \$2}'
      exit 0
    fi
  done
  exit 1
")
echo "[INFO] SSH host key fingerprint before kill: $SSH_FP_BEFORE"

echo "[STEP 2] Force-deleting Pod $POD..."
kubectl -n "$NS" delete pod "$POD" --force --grace-period=0

echo "[STEP 3] Waiting for replacement Pod to become Ready (timeout=$TIMEOUT)..."
SELECTOR=$(kubectl -n "$NS" get deployment "$DEPLOYMENT" -o jsonpath='{.spec.selector.matchLabels}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print(','.join(f'{k}={v}' for k,v in d.items()))")
kubectl -n "$NS" wait --for=condition=Ready pod -l "$SELECTOR" --timeout="$TIMEOUT"

NEW_POD=$(get_pod)
if [[ -z "$NEW_POD" ]] || [[ "$NEW_POD" == "$POD" ]]; then
  echo "FAIL: Replacement Pod not found or same as old Pod ($NEW_POD)" >&2
  exit 1
fi
echo "[INFO] Replacement Pod Ready: $NEW_POD"

echo "[STEP 4] Verifying NAS persistence, B3 ephemeral reset, SSH host key, dynamic XRDP TLS, UID 1000, and ports..."
kubectl -n "$NS" exec "$NEW_POD" -- bash -c "
  set -euo pipefail
  FAIL=0

  # 1. Personal NAS PVC marker must survive
  NAS_MARKER='${HOME_DIR}/ros2_ws/.chaos-marker'
  if [[ -f \"\$NAS_MARKER\" ]] && [[ \"\$(cat \"\$NAS_MARKER\")\" == \"${MARKER_TOKEN}\" ]]; then
    echo \"[PASS] NAS PVC marker survived: \$NAS_MARKER\"
    rm -f \"\$NAS_MARKER\"
  else
    echo \"[FAIL] NAS PVC marker missing or mismatched: \$NAS_MARKER\" >&2
    FAIL=1
  fi

  # 2a. Ephemeral cache emptyDir marker must be cleared after Pod recreation
  CACHE_MARKER='${HOME_DIR}/.cache/ov/.chaos-marker'
  if [[ ! -e \"\$CACHE_MARKER\" ]]; then
    echo \"[PASS] Ephemeral B3 emptyDir cleared on restart: \$CACHE_MARKER\"
  else
    echo \"[FAIL] Ephemeral B3 marker unexpectedly persisted: \$CACHE_MARKER\" >&2
    FAIL=1
  fi

  # 2b. /home/dev/.local/share/containers marker check based on containers_mode
  CT_MARKER='${HOME_DIR}/.local/share/containers/.chaos-marker'
  if [[ '${CONTAINERS_MODE}' == 'pvc' ]]; then
    if [[ -f \"\$CT_MARKER\" ]] && [[ \"\$(cat \"\$CT_MARKER\")\" == \"${MARKER_TOKEN}\" ]]; then
      echo \"[PASS] Local containers PVC marker survived: \$CT_MARKER\"
      rm -f \"\$CT_MARKER\"
    else
      echo \"[FAIL] Local containers PVC marker missing or mismatched: \$CT_MARKER\" >&2
      FAIL=1
    fi
  else
    if [[ ! -e \"\$CT_MARKER\" ]]; then
      echo \"[PASS] Ephemeral B3 containers emptyDir cleared on restart: \$CT_MARKER\"
    else
      echo \"[FAIL] Ephemeral B3 containers marker unexpectedly persisted: \$CT_MARKER\" >&2
      FAIL=1
    fi
  fi

  # 3. SSH host key persisted under /home/dev/.ssh/host_keys
  SSH_FP_AFTER=\"\"
  for k in '${HOME_DIR}/.ssh/host_keys/ssh_host_ed25519_key.pub' '${HOME_DIR}/.ssh/host_keys/ssh_host_rsa_key.pub'; do
    if [[ -f \"\$k\" ]]; then
      SSH_FP_AFTER=\$(ssh-keygen -lf \"\$k\" | awk '{print \$2}')
      break
    fi
  done
  if [[ \"\$SSH_FP_AFTER\" == \"${SSH_FP_BEFORE}\" ]]; then
    echo \"[PASS] SSH host key fingerprint preserved: \$SSH_FP_AFTER\"
  else
    echo \"[FAIL] SSH host key fingerprint changed: before=${SSH_FP_BEFORE} after=\$SSH_FP_AFTER\" >&2
    FAIL=1
  fi

  # 4. UID 1000 ownership across NAS home & B3 mounts
  for dir in '${HOME_DIR}' '${HOME_DIR}/.local' '${HOME_DIR}/.cache' '${HOME_DIR}/.local/share/containers' '/run/user/1000'; do
    if [[ -e \"\$dir\" ]]; then
      uid=\$(stat -L -c '%u' \"\$dir\")
      if [[ \"\$uid\" == \"1000\" ]]; then
        echo \"[PASS] \$dir owned by UID 1000\"
      else
        echo \"[FAIL] \$dir owned by UID \$uid (expected 1000)\" >&2
        FAIL=1
      fi
    else
      echo \"[FAIL] \$dir does not exist\" >&2
      FAIL=1
    fi
  done

  # 5. Dynamic XRDP TLS key regenerated in /run/user/1000/xrdp with mode 0600
  if [[ \"\${XRDP_ENABLED:-true}\" == \"true\" ]]; then
    if [[ -s /run/user/1000/xrdp/key.pem && -s /run/user/1000/xrdp/cert.pem ]]; then
      KEY_MODE=\$(stat -c '%a' /run/user/1000/xrdp/key.pem 2>/dev/null || echo unknown)
      if [[ \"\$KEY_MODE\" == \"600\" ]]; then
        echo \"[PASS] Dynamic XRDP TLS key regenerated (/run/user/1000/xrdp/key.pem mode 600)\"
      else
        echo \"[FAIL] /run/user/1000/xrdp/key.pem mode is \$KEY_MODE (expected 600)\" >&2
        FAIL=1
      fi
    else
      echo \"[FAIL] Dynamic XRDP TLS key/cert missing in /run/user/1000/xrdp\" >&2
      FAIL=1
    fi
  fi

  # 6. /run/user/1000 health
  if [[ -d /run/user/1000 ]]; then
    if find /run/user/1000 -maxdepth 2 \\( -name '*.lock' -o -name '*.pid' \\) 2>/dev/null | grep -q 'stale'; then
      echo \"[FAIL] Stale lock files found in /run/user/1000\" >&2
      FAIL=1
    else
      echo \"[PASS] /run/user/1000 healthy (no stale lock errors)\"
    fi
  else
    echo \"[FAIL] /run/user/1000 does not exist\" >&2
    FAIL=1
  fi

  # 7. Workspace ports (respecting SELKIES_PORT, SSH_PORT, SSH_WS_PORT, XRDP_PORT, XRDP_WS_PORT)
  LISTEN_OUT=\$(ss -tlnH 2>/dev/null || netstat -tln 2>/dev/null || true)
  REQ_PORTS=(\"\${SELKIES_PORT:-8080}\")
  if [[ \"\${SSH_ENABLED:-true}\" == \"true\" ]]; then
    REQ_PORTS+=(\"\${SSH_PORT:-2222}\" \"\${SSH_WS_PORT:-2223}\")
  fi
  if [[ \"\${XRDP_ENABLED:-true}\" == \"true\" ]]; then
    REQ_PORTS+=(\"\${XRDP_PORT:-3389}\" \"\${XRDP_WS_PORT:-3390}\")
  fi
  for p in \"\${REQ_PORTS[@]}\"; do
    if echo \"\$LISTEN_OUT\" | grep -qE \"[:.]\${p}[[:space:]]\"; then
      echo \"[PASS] Port \$p is listening\"
    else
      echo \"[FAIL] Port \$p is NOT listening\" >&2
      FAIL=1
    fi
  done
  for p in 8226 9876; do
    if echo \"\$LISTEN_OUT\" | grep -qE \"[:.]\${p}[[:space:]]\"; then
      echo \"[INFO] Optional port \$p is listening\"
    else
      echo \"[INFO] Optional port \$p is not listening\"
    fi
  done

  exit \$FAIL
"

echo "[PASS] B3 + NAS PVC recovery chaos test succeeded for deployment/$DEPLOYMENT in namespace $NS"
