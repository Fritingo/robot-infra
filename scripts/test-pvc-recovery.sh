#!/usr/bin/env bash
set -euo pipefail

# Automated Pod-kill PVC recovery chaos test
# Verifies that personal PVC markers, SSH host keys, UID 1000 ownership,
# /run/user/1000, and workspace ports survive a force-deleted Pod restart.

NS=""
DEPLOYMENT=""
USER_NAME="ubuntu"
STRICT_UNPRIVILEGED=0
TIMEOUT="300s"

usage() {
  cat <<'EOF'
Usage: test-pvc-recovery.sh --namespace <ns> --deployment <name> [OPTIONS]

Options:
  --namespace <ns>       Kubernetes namespace (required)
  --deployment <name>    Deployment name (required)
  --user <username>      Workspace user name (default: ubuntu)
  --strict-unprivileged  Skip Podman marker and XRDP port (3389, 3390) checks
  --timeout <duration>   kubectl wait timeout (default: 300s)
  -h, --help             Show this help message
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
    --strict-unprivileged)
      STRICT_UNPRIVILEGED=1
      shift
      ;;
    --timeout)
      TIMEOUT="$2"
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

echo "[STEP 1] Writing chaos markers and capturing SSH host key fingerprint..."
kubectl -n "$NS" exec "$POD" -- bash -c "
  set -euo pipefail
  mkdir -p '${HOME_DIR}/ros2_ws' '${HOME_DIR}/.cache/ov'
  echo '${MARKER_TOKEN}' > '${HOME_DIR}/ros2_ws/.chaos-marker'
  echo '${MARKER_TOKEN}' > '${HOME_DIR}/.cache/ov/.chaos-marker'
  if [[ '${STRICT_UNPRIVILEGED}' -eq 0 ]]; then
    mkdir -p '${HOME_DIR}/.local/share/containers'
    echo '${MARKER_TOKEN}' > '${HOME_DIR}/.local/share/containers/.chaos-marker'
  fi
"

SSH_FP_BEFORE=$(kubectl -n "$NS" exec "$POD" -- bash -c "
  for k in /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_rsa_key.pub; do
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

echo "[STEP 4] Verifying markers, SSH host key, UID 1000 ownership, /run/user/1000, and ports..."
kubectl -n "$NS" exec "$NEW_POD" -- bash -c "
  set -euo pipefail
  FAIL=0

  check_marker() {
    local path=\"\$1\"
    if [[ -f \"\$path\" ]] && [[ \"\$(cat \"\$path\")\" == \"${MARKER_TOKEN}\" ]]; then
      echo \"[PASS] Marker survived: \$path\"
    else
      echo \"[FAIL] Marker missing or mismatched: \$path\" >&2
      FAIL=1
    fi
  }

  check_marker '${HOME_DIR}/ros2_ws/.chaos-marker'
  check_marker '${HOME_DIR}/.cache/ov/.chaos-marker'
  if [[ '${STRICT_UNPRIVILEGED}' -eq 0 ]]; then
    check_marker '${HOME_DIR}/.local/share/containers/.chaos-marker'
  fi

  SSH_FP_AFTER=\"\"
  for k in /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_rsa_key.pub; do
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

  for dir in '${HOME_DIR}/.local' '${HOME_DIR}/.local/share/containers'; do
    if [[ '${STRICT_UNPRIVILEGED}' -eq 1 ]] && [[ \"\$dir\" == *\"containers\"* ]]; then
      continue
    fi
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

  if [[ -d /run/user/1000 ]]; then
    if find /run/user/1000 -maxdepth 2 -name '*.lock' -o -name '*.pid' 2>/dev/null | grep -q 'stale'; then
      echo \"[FAIL] Stale lock files found in /run/user/1000\" >&2
      FAIL=1
    else
      echo \"[PASS] /run/user/1000 healthy (no stale lock errors)\"
    fi
  else
    echo \"[FAIL] /run/user/1000 does not exist\" >&2
    FAIL=1
  fi

  LISTEN_OUT=\$(ss -tlnH 2>/dev/null || netstat -tln 2>/dev/null || true)
  if [[ '${STRICT_UNPRIVILEGED}' -eq 1 ]]; then
    REQ_PORTS=(8080 2222 2223)
  else
    REQ_PORTS=(8080 2222 2223 3389 3390)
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

echo "[PASS] PVC recovery chaos test succeeded for deployment/$DEPLOYMENT in namespace $NS"
