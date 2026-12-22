#!/usr/bin/env bash
set -euo pipefail

# Unified Day-2 Operations CLI for robot-infra v3.0
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEAMS_FILE="${ROOT_DIR}/fleet/teams.yaml"
TENANTS_FILE="${ROOT_DIR}/fleet/tenants.csv"

usage() {
  cat <<'EOF'
Usage: ./scripts/fleet-ctl.sh <command> [options]

Commands:
  render [args...]              Run scripts/render-fleet.sh (SSOT render -> deploy/, rdp-router, infra/)
  verify [args...]              Run scripts/verify-deploy.sh (helm lint + CI safety & quota gate)
  status [--teams-file PATH]    Show live fleet summary across all team Namespaces via kubectl
  prune [options]               Find (and optionally delete) orphaned tenant Deployment/Service/Ingress
      --teams-file PATH         (never deletes PVCs or Secrets; dry-run by default)
      --tenants-file PATH
      --apply                   Actually delete orphaned workloads
  reset-local-pvc [options]     Failover helper: delete ONLY <user>-containers local PVC & restart Pod
      --user NAME               Tenant username (required)
      --team NS                 Team namespace (required)
      --apply                   Actually delete local PVC & restart Deployment (never touches NAS <user>-home)
  bootstrap-secrets [options]   Create missing <user>-auth Secrets (never overwrites existing Secrets)
      --teams-file PATH
      --tenants-file PATH
      --output PATH             New credentials CSV (default: /tmp/robot-tenant-credentials.csv, mode 0600; MUST be outside repo)
      --create-namespaces       Also ensure team Namespaces exist before creating Secrets
      --dry-run
  export-rdp-profiles [options] Generate double-clickable <user>.rdp & <user>.remmina profiles for rdp-router
      --tenants-file PATH
      --host HOST               Single-entrypoint RDP hostname (default: rdp.robot.internal)
      --out-dir DIR             Output directory (default: /tmp/robot-rdp-profiles; outside repo)
      --allow-in-repo
  dev-bootstrap [options]       Single-node dev helper: create team NS, <user>-auth Secret, and 3 static hostPath nas-nfs PVs
      --user NAME               Tenant user (default: alice)
      --team NS                 Team namespace (default: robot-team-a)
      --password PW             Auth password (default: changeme)
      --nas-root DIR            Host root for mock NAS dirs (default: /var/lib/robot-nas)
      --skills-dir DIR          Host directory for robot-skills-rox (auto-detects sibling ../robot-skill)
      --dry-run
  dev-teardown [options]        Delete the 3 static dev hostPath PVs created by dev-bootstrap (keeps host files)
      --user NAME               Tenant user (default: alice)
      --team NS                 Team namespace (default: robot-team-a)
      --dry-run
EOF
}

is_inside_repo() {
  local target_abs
  target_abs="$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$1")"
  local repo_abs
  repo_abs="$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$ROOT_DIR")"
  [[ "$target_abs" == "$repo_abs" || "$target_abs" == "${repo_abs}/"* ]]
}

cmd_status() {
  local teams="$TEAMS_FILE"
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --teams-file) teams="$2"; shift 2 ;;
      *) echo "ERROR: Unknown option $1" >&2; exit 2 ;;
    esac
  done
  local ns_list
  ns_list="$(python3 - "$teams" <<'PY'
import sys, yaml
cfg = yaml.safe_load(open(sys.argv[1], encoding="utf-8")) or {}
for ns in sorted((cfg.get("teams") or {}).keys()):
    print(ns)
PY
)"
  printf "%-16s %-14s %-14s %-10s\n" "TEAM_NS" "PODS(READY)" "PVCS(BOUND)" "GPU_REQ"
  printf "%-16s %-14s %-14s %-10s\n" "-------" "-----------" "-----------" "-------"
  local non_ready=()
  while IFS= read -r ns; do
    [[ -z "$ns" ]] && continue
    if ! kubectl get ns "$ns" >/dev/null 2>&1; then
      printf "%-16s %-14s %-14s %-10s\n" "$ns" "no-ns" "-" "-"
      continue
    fi
    read -r p_ready p_total gpu_sum pvc_bound pvc_total < <(python3 - "$ns" <<'PY'
import json, subprocess, sys
ns = sys.argv[1]
pods = json.loads(subprocess.check_output(["kubectl", "-n", ns, "get", "pods", "-o", "json"], text=True)).get("items", [])
pvcs = json.loads(subprocess.check_output(["kubectl", "-n", ns, "get", "pvc", "-o", "json"], text=True)).get("items", [])
p_total = len(pods)
p_ready = 0
gpu = 0
for p in pods:
    conds = {c["type"]: c["status"] for c in p.get("status", {}).get("conditions", [])}
    if conds.get("Ready") == "True":
        p_ready += 1
    for c in p.get("spec", {}).get("containers", []):
        g = (c.get("resources", {}).get("requests") or {}).get("nvidia.com/gpu", 0)
        try:
            gpu += int(g)
        except Exception:
            pass
pvc_total = len(pvcs)
pvc_bound = sum(1 for v in pvcs if v.get("status", {}).get("phase") == "Bound")
print(p_ready, p_total, gpu, pvc_bound, pvc_total)
PY
)
    printf "%-16s %-14s %-14s %-10s\n" "$ns" "${p_ready}/${p_total}" "${pvc_bound}/${pvc_total}" "$gpu_sum"
    while IFS= read -r line; do
      [[ -n "$line" ]] && non_ready+=("$ns: $line")
    done < <(kubectl -n "$ns" get pods --no-headers 2>/dev/null | awk '$2 !~ /^1\/1$/ || $3 != "Running" {print $1, $2, $3}' || true)
  done <<< "$ns_list"

  if [[ "${#non_ready[@]}" -gt 0 ]]; then
    echo ""
    echo "Non-Ready Pods:"
    printf "  - %s\n" "${non_ready[@]}"
  fi
}

cmd_prune() {
  local teams="$TEAMS_FILE"
  local tenants="$TENANTS_FILE"
  local apply=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --teams-file) teams="$2"; shift 2 ;;
      --tenants-file) tenants="$2"; shift 2 ;;
      --apply) apply=1; shift ;;
      *) echo "ERROR: Unknown option $1" >&2; exit 2 ;;
    esac
  done
  python3 - "$teams" "$tenants" "$apply" <<'PY'
import csv, io, json, subprocess, sys, yaml

teams_path, tenants_path, apply_flag = sys.argv[1], sys.argv[2], int(sys.argv[3])
cfg = yaml.safe_load(open(teams_path, encoding="utf-8")) or {}
team_ns = sorted((cfg.get("teams") or {}).keys())

lines = [l for l in open(tenants_path, encoding="utf-8").read().splitlines() if l.strip() and not l.lstrip().startswith("#")]
active = set()
for row in csv.DictReader(io.StringIO("\n".join(lines))):
    active.add((row["team"].strip(), row["user"].strip()))

orphans = []
for ns in team_ns:
    chk = subprocess.run(["kubectl", "get", "ns", ns], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if chk.returncode != 0:
        continue
    res = subprocess.run(
        [
            "kubectl", "-n", ns, "get", "deployments,services,ingresses",
            "-l", "app.kubernetes.io/part-of=robot-infra,app.kubernetes.io/component=tenant",
            "-o", "json",
        ],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        print(f"[WARN] Failed querying {ns}: {res.stderr.strip()}", file=sys.stderr)
        continue
    items = json.loads(res.stdout).get("items", [])
    for item in items:
        kind = item.get("kind", "")
        name = (item.get("metadata") or {}).get("name", "")
        user = ((item.get("metadata") or {}).get("labels") or {}).get("app.kubernetes.io/user", "")
        if user and (ns, user) not in active:
            orphans.append((ns, kind, name, user))

print("[SAFE] PVCs and Secrets are never deleted by prune.")
if not orphans:
    print("No orphaned tenant workloads found.")
    sys.exit(0)

print(f"Found {len(orphans)} orphaned tenant workload(s):")
for ns, kind, name, user in orphans:
    if apply_flag:
        print(f"  [DELETE] {ns}: {kind}/{name} (removed user={user})")
        subprocess.check_call(["kubectl", "-n", ns, "delete", kind, name])
    else:
        print(f"  [DRY-RUN] would delete {ns}: {kind}/{name} (removed user={user})")
if not apply_flag:
    print("Re-run with --apply to delete the orphaned workload(s) above.")
PY
}

cmd_reset_local_pvc() {
  local user=""
  local team=""
  local apply=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --user) user="$2"; shift 2 ;;
      --team) team="$2"; shift 2 ;;
      --apply) apply=1; shift ;;
      *) echo "ERROR: Unknown option $1" >&2; exit 2 ;;
    esac
  done
  if [[ -z "$user" || -z "$team" ]]; then
    echo "ERROR: --user and --team are required for reset-local-pvc" >&2
    exit 2
  fi
  local pvc="${user}-containers"
  echo "[SAFE] Personal NAS PVC ${team}/${user}-home and Secret ${team}/${user}-auth are NEVER touched."
  local sc
  if ! sc="$(kubectl -n "$team" get pvc "$pvc" -o jsonpath='{.spec.storageClassName}' 2>/dev/null)"; then
    echo "ERROR: PVC ${team}/${pvc} not found." >&2
    exit 1
  fi
  if [[ "${sc,,}" == *nfs* ]]; then
    echo "ERROR: Refusing to delete ${team}/${pvc} because storageClassName '${sc}' contains 'nfs'." >&2
    exit 1
  fi
  if [[ "$apply" -eq 0 ]]; then
    echo "[DRY-RUN] would delete local PVC ${team}/${pvc} (storageClass=${sc})"
    echo "[DRY-RUN] would re-apply deploy/00-${team}/10-${user}.yaml (if present) and restart deploy/${user}"
    echo "Re-run with --apply to execute failover."
    return 0
  fi
  kubectl -n "$team" delete pvc "$pvc" --wait=false
  if [[ -f "${ROOT_DIR}/deploy/00-${team}/10-${user}.yaml" ]]; then
    kubectl apply -f "${ROOT_DIR}/deploy/00-${team}/10-${user}.yaml"
  fi
  kubectl -n "$team" rollout restart "deploy/${user}"
  echo "[DONE] Triggered local containers PVC reset and failover for ${team}/${user}."
}

cmd_bootstrap_secrets() {
  local teams="$TEAMS_FILE"
  local tenants="$TENANTS_FILE"
  local out_csv="/tmp/robot-tenant-credentials.csv"
  local create_ns=0
  local dry_run=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --teams-file) teams="$2"; shift 2 ;;
      --tenants-file) tenants="$2"; shift 2 ;;
      --output) out_csv="$2"; shift 2 ;;
      --create-namespaces) create_ns=1; shift ;;
      --dry-run) dry_run=1; shift ;;
      *) echo "ERROR: Unknown option $1" >&2; exit 2 ;;
    esac
  done
  if is_inside_repo "$out_csv"; then
    echo "ERROR: --output must be outside the Git repository (${out_csv})" >&2
    exit 1
  fi

  local created=0 skipped=0
  local tmp_out=""
  if [[ "$dry_run" -eq 0 ]]; then
    tmp_out="$(mktemp)"
    echo "user,team,secret,username,password" > "$tmp_out"
  fi

  while IFS=, read -r user team; do
    [[ -z "$user" || -z "$team" ]] && continue
    local secret="${user}-auth"
    if [[ "$create_ns" -eq 1 && "$dry_run" -eq 0 ]]; then
      kubectl create ns "$team" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
    fi
    if kubectl -n "$team" get secret "$secret" >/dev/null 2>&1; then
      echo "[SKIP] ${team}/${secret} already exists"
      skipped=$((skipped + 1))
      continue
    fi
    local pw
    pw="$(python3 -c 'import secrets, string; a=string.ascii_letters+string.digits; print("".join(secrets.choice(a) for _ in range(16)))')"
    if [[ "$dry_run" -eq 1 ]]; then
      echo "[DRY-RUN] would create ${team}/${secret} (username=dev)"
    else
      kubectl -n "$team" create secret generic "$secret" \
        --from-literal=username=dev \
        --from-literal=password="$pw" \
        --dry-run=client -o yaml | kubectl apply -f - >/dev/null
      echo "${user},${team},${secret},dev,${pw}" >> "$tmp_out"
      echo "[CREATED] ${team}/${secret}"
    fi
    created=$((created + 1))
  done < <(python3 - "$tenants" <<'PY'
import csv, io, sys
lines = [l for l in open(sys.argv[1], encoding="utf-8").read().splitlines() if l.strip() and not l.lstrip().startswith("#")]
r = csv.DictReader(io.StringIO("\n".join(lines)))
for row in r:
    print(f"{row['user'].strip()},{row['team'].strip()}")
PY
)

  if [[ "$dry_run" -eq 0 && "$created" -gt 0 ]]; then
    install -m 0600 "$tmp_out" "$out_csv"
    rm -f "$tmp_out"
    echo "Wrote ${created} new credential(s) to ${out_csv} (mode 0600). Skipped ${skipped} existing."
  elif [[ -n "$tmp_out" ]]; then
    rm -f "$tmp_out"
    echo "Summary: created=${created}, skipped=${skipped}"
  else
    echo "Dry-run summary: would_create=${created}, would_skip=${skipped}"
  fi
}

cmd_export_rdp_profiles() {
  local tenants="$TENANTS_FILE"
  local host="rdp.robot.internal"
  local out_dir="/tmp/robot-rdp-profiles"
  local allow_in_repo=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --tenants-file) tenants="$2"; shift 2 ;;
      --host) host="$2"; shift 2 ;;
      --out-dir) out_dir="$2"; shift 2 ;;
      --allow-in-repo) allow_in_repo=1; shift ;;
      *) echo "ERROR: Unknown option $1" >&2; exit 2 ;;
    esac
  done
  if [[ "$allow_in_repo" -eq 0 ]] && is_inside_repo "$out_dir"; then
    echo "ERROR: --out-dir must be outside the Git repository (${out_dir}); pass --allow-in-repo to override." >&2
    exit 1
  fi
  mkdir -p "$out_dir"
  local count=0
  while IFS=, read -r user team; do
    [[ -z "$user" || -z "$team" ]] && continue
    cat > "${out_dir}/${user}.rdp" <<EOF
full address:s:${host}:3389
username:s:dev
loadbalanceinfo:s:${user}
prompt for credentials:i:1
authentication level:i:0
enablecredsspsupport:i:0
screen mode id:i:2
desktopwidth:i:1920
desktopheight:i:1080
session bpp:i:32
EOF
    cat > "${out_dir}/${user}.remmina" <<EOF
[remmina]
name=robot-${user} (${team})
protocol=RDP
server=${host}
username=dev
loadbalanceinfo=${user}
ignore-tls-errors=1
resolution_mode=2
colordepth=32
window_maximize=1
EOF
    count=$((count + 1))
  done < <(python3 - "$tenants" <<'PY'
import csv, io, sys
lines = [l for l in open(sys.argv[1], encoding="utf-8").read().splitlines() if l.strip() and not l.lstrip().startswith("#")]
r = csv.DictReader(io.StringIO("\n".join(lines)))
for row in r:
    print(f"{row['user'].strip()},{row['team'].strip()}")
PY
)
  echo "Exported ${count} .rdp and ${count} .remmina profile(s) for ${host}:3389 into ${out_dir}"
}

cmd_dev_bootstrap() {
  local user="alice"
  local team="robot-team-a"
  local password="changeme"
  local nas_root="/var/lib/robot-nas"
  local skills_dir="${ROOT_DIR}/../robot-skill/plugins/robot-infra"
  local dry_run=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --user) user="$2"; shift 2 ;;
      --team) team="$2"; shift 2 ;;
      --password) password="$2"; shift 2 ;;
      --nas-root) nas_root="$2"; shift 2 ;;
      --skills-dir) skills_dir="$2"; shift 2 ;;
      --dry-run) dry_run=1; shift ;;
      *) echo "ERROR: Unknown option $1" >&2; exit 2 ;;
    esac
  done
  if [[ "$dry_run" -eq 1 ]]; then
    echo "[DRY-RUN] would create Namespace ${team}, Secret ${team}/${user}-auth, and 3 static hostPath nas-nfs PVs:"
    echo "  - dev-${user}-home -> ${nas_root}/${user}-home (40Gi RWO)"
    echo "  - dev-isaac-assets-rox -> ${nas_root}/isaac-assets (100Gi ROX)"
    echo "  - dev-robot-skills-rox -> ${skills_dir} (10Gi ROX)"
    return 0
  fi
  sudo mkdir -p "${nas_root}/${user}-home" "${nas_root}/isaac-assets"
  sudo chown -R 1000:1000 "${nas_root}"
  kubectl create ns "$team" --dry-run=client -o yaml | kubectl apply -f -
  kubectl -n "$team" create secret generic "${user}-auth" \
    --from-literal=username=dev --from-literal=password="$password" \
    --dry-run=client -o yaml | kubectl apply -f -
  cat <<EOF | kubectl apply -f -
apiVersion: v1
kind: PersistentVolume
metadata:
  name: dev-${user}-home
spec:
  capacity:
    storage: 40Gi
  accessModes: [ReadWriteOnce]
  storageClassName: nas-nfs
  persistentVolumeReclaimPolicy: Retain
  hostPath:
    path: ${nas_root}/${user}-home
    type: DirectoryOrCreate
  claimRef:
    namespace: ${team}
    name: ${user}-home
---
apiVersion: v1
kind: PersistentVolume
metadata:
  name: dev-isaac-assets-rox
spec:
  capacity:
    storage: 100Gi
  accessModes: [ReadOnlyMany]
  storageClassName: nas-nfs
  persistentVolumeReclaimPolicy: Retain
  hostPath:
    path: ${nas_root}/isaac-assets
    type: DirectoryOrCreate
  claimRef:
    namespace: ${team}
    name: isaac-assets-rox
---
apiVersion: v1
kind: PersistentVolume
metadata:
  name: dev-robot-skills-rox
spec:
  capacity:
    storage: 10Gi
  accessModes: [ReadOnlyMany]
  storageClassName: nas-nfs
  persistentVolumeReclaimPolicy: Retain
  hostPath:
    path: ${skills_dir}
    type: Directory
  claimRef:
    namespace: ${team}
    name: robot-skills-rox
EOF
}

cmd_dev_teardown() {
  local user="alice"
  local team="robot-team-a"
  local dry_run=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --user) user="$2"; shift 2 ;;
      --team) team="$2"; shift 2 ;;
      --dry-run) dry_run=1; shift ;;
      *) echo "ERROR: Unknown option $1" >&2; exit 2 ;;
    esac
  done
  if [[ "$dry_run" -eq 1 ]]; then
    echo "[DRY-RUN] would delete static PVs dev-${user}-home, dev-isaac-assets-rox, dev-robot-skills-rox"
    return 0
  fi
  kubectl delete pv "dev-${user}-home" dev-isaac-assets-rox dev-robot-skills-rox --ignore-not-found
  echo "Deleted static dev PVs (host files preserved)."
}

[[ $# -eq 0 ]] && { usage; exit 0; }
SUB="$1"; shift
case "$SUB" in
  render) exec "${ROOT_DIR}/scripts/render-fleet.sh" "$@" ;;
  verify) exec "${ROOT_DIR}/scripts/verify-deploy.sh" "$@" ;;
  status) cmd_status "$@" ;;
  prune) cmd_prune "$@" ;;
  reset-local-pvc) cmd_reset_local_pvc "$@" ;;
  bootstrap-secrets) cmd_bootstrap_secrets "$@" ;;
  export-rdp-profiles) cmd_export_rdp_profiles "$@" ;;
  dev-bootstrap) cmd_dev_bootstrap "$@" ;;
  dev-teardown) cmd_dev_teardown "$@" ;;
  -h|--help) usage ;;
  *) echo "ERROR: Unknown command '${SUB}'" >&2; usage >&2; exit 2 ;;
esac
