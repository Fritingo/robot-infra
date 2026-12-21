#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEAMS_FILE="${ROOT_DIR}/fleet/teams.yaml"
TENANTS_FILE="${ROOT_DIR}/fleet/tenants.csv"
DEPLOY_DIR="${ROOT_DIR}/deploy"
OVERRIDES_DIR="${ROOT_DIR}/fleet/overrides"
CONTAINERS_MODE=""
ROLLOUT_REG_CHECKSUM="false"

usage() {
  cat <<EOF
Usage: $(basename "$0") [--teams-file PATH] [--tenants-file PATH] [--deploy-dir PATH] [--overrides-dir PATH] [--containers-mode pvc|emptyDir] [--rollout-registry-checksum]

Renders team platform manifests (charts/robot-platform) and single-tenant workspace
manifests (charts/robot-workspace) from fleet/teams.yaml, fleet/tenants.csv, and optional
fleet/overrides/<user>.yaml into deploy/00-<team>/{00-platform.yaml,10-<user>.yaml}.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --teams-file)
      TEAMS_FILE="$2"
      shift 2
      ;;
    --tenants-file)
      TENANTS_FILE="$2"
      shift 2
      ;;
    --deploy-dir)
      DEPLOY_DIR="$2"
      shift 2
      ;;
    --overrides-dir)
      OVERRIDES_DIR="$2"
      shift 2
      ;;
    --rollout-registry-checksum)
      ROLLOUT_REG_CHECKSUM="true"
      shift
      ;;
    --containers-mode)
      CONTAINERS_MODE="$2"
      if [[ "${CONTAINERS_MODE}" != "pvc" && "${CONTAINERS_MODE}" != "emptyDir" ]]; then
        echo "ERROR: Invalid --containers-mode '${CONTAINERS_MODE}' (must be pvc or emptyDir)" >&2
        exit 1
      fi
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

for cmd in helm python3; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "ERROR: Required command not found: ${cmd}" >&2
    exit 1
  fi
done

python3 - "${ROOT_DIR}" "${TEAMS_FILE}" "${TENANTS_FILE}" "${DEPLOY_DIR}" "${CONTAINERS_MODE}" "${OVERRIDES_DIR}" "${ROLLOUT_REG_CHECKSUM}" <<'PYEOF'
import copy
import csv
import hashlib
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import yaml

root_dir, teams_file, tenants_file, deploy_dir, containers_mode_override, overrides_dir, rollout_reg_checksum_flag = sys.argv[1:8]
force_rollout_reg_checksum = rollout_reg_checksum_flag.lower() == "true"
platform_chart = os.path.join(root_dir, "charts", "robot-platform")
workspace_chart = os.path.join(root_dir, "charts", "robot-workspace")

EXPECTED_HEADER_V1 = [
    "user",
    "team",
    "gpu_count",
    "cpu_req",
    "cpu_lim",
    "mem_req",
    "mem_lim",
    "nas_gi",
    "udp_port",
    "selkies_mode",
]
EXPECTED_HEADER_V2 = EXPECTED_HEADER_V1 + ["containers_gi"]
DNS1123_RE = re.compile(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")


def deep_merge(base, override):
    result = copy.deepcopy(base)
    if not isinstance(override, dict):
        return result
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(result.get(k), dict):
            result[k] = deep_merge(result[k], v)
        else:
            result[k] = copy.deepcopy(v)
    return result


def helm_template(release_name, chart_dir, namespace, values_dict, tmpdir):
    val_path = os.path.join(tmpdir, f"{namespace}-{release_name}-values.yaml")
    with open(val_path, "w", encoding="utf-8") as vf:
        yaml.safe_dump(values_dict, vf, sort_keys=False)
    cmd = [
        "helm",
        "template",
        release_name,
        chart_dir,
        "--namespace",
        namespace,
        "-f",
        val_path,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        print(f"ERROR: helm template failed for {namespace}/{release_name}:\n{res.stderr}", file=sys.stderr)
        sys.exit(1)
    return res.stdout


with open(teams_file, "r", encoding="utf-8") as tf:
    teams_cfg = yaml.safe_load(tf) or {}

defaults = teams_cfg.get("defaults") or {}
teams = teams_cfg.get("teams") or {}
if not teams:
    print(f"ERROR: No teams defined in {teams_file}", file=sys.stderr)
    sys.exit(1)

# Read CSV stripping blank lines and # comment lines
with open(tenants_file, "r", encoding="utf-8") as cf:
    data_lines = [
        line for line in cf.read().splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]

if not data_lines:
    print(f"ERROR: No rows found in {tenants_file}", file=sys.stderr)
    sys.exit(1)

reader = csv.reader(io.StringIO("\n".join(data_lines)))
header = [h.strip() for h in next(reader)]
if header == EXPECTED_HEADER_V1:
    active_header = EXPECTED_HEADER_V1
elif header == EXPECTED_HEADER_V2:
    active_header = EXPECTED_HEADER_V2
else:
    print(
        f"ERROR: Unexpected CSV header in {tenants_file}.\n"
        f"  Expected (v1): {','.join(EXPECTED_HEADER_V1)}\n"
        f"  Expected (v2): {','.join(EXPECTED_HEADER_V2)}\n"
        f"  Got:           {','.join(header)}",
        file=sys.stderr,
    )
    sys.exit(1)

tenants = []
seen_users = set()
seen_udp_ports = {}
team_counts = {t: 0 for t in teams}

for row_num, raw_row in enumerate(reader, start=2):
    if len(raw_row) != len(active_header):
        print(f"ERROR: Row {row_num} has {len(raw_row)} columns (expected {len(active_header)}): {raw_row}", file=sys.stderr)
        sys.exit(1)
    row = dict(zip(active_header, [c.strip() for c in raw_row]))
    user = row["user"]
    team = row["team"]
    if not DNS1123_RE.match(user):
        print(f"ERROR: Row {row_num}: invalid DNS-1123 username '{user}'", file=sys.stderr)
        sys.exit(1)
    if user in seen_users:
        print(f"ERROR: Row {row_num}: duplicate tenant user '{user}'", file=sys.stderr)
        sys.exit(1)
    seen_users.add(user)

    if team not in teams:
        print(f"ERROR: Row {row_num}: unknown team '{team}' (defined: {sorted(teams.keys())})", file=sys.stderr)
        sys.exit(1)

    team_counts[team] += 1
    cap = int((teams[team] or {}).get("capacity", 20))
    if team_counts[team] > cap:
        print(f"ERROR: Team '{team}' exceeded capacity {cap} at user '{user}'", file=sys.stderr)
        sys.exit(1)

    mode = row["selkies_mode"]
    if mode not in ("websockets", "webrtc"):
        print(f"ERROR: Row {row_num}: user '{user}' has invalid selkies_mode '{mode}' (must be websockets|webrtc)", file=sys.stderr)
        sys.exit(1)

    gpu_count = int(row["gpu_count"])
    if gpu_count < 0:
        print(f"ERROR: Row {row_num}: user '{user}' has negative gpu_count {gpu_count}", file=sys.stderr)
        sys.exit(1)

    nas_gi = int(row["nas_gi"])
    if nas_gi <= 0:
        print(f"ERROR: Row {row_num}: user '{user}' has non-positive nas_gi {nas_gi}", file=sys.stderr)
        sys.exit(1)

    containers_gi_raw = row.get("containers_gi", "")
    containers_gi = None
    if containers_gi_raw != "":
        try:
            containers_gi = int(containers_gi_raw)
        except ValueError:
            print(f"ERROR: Row {row_num}: user '{user}' has invalid containers_gi '{containers_gi_raw}' (must be positive integer or blank)", file=sys.stderr)
            sys.exit(1)
        if containers_gi <= 0:
            print(f"ERROR: Row {row_num}: user '{user}' has non-positive containers_gi {containers_gi}", file=sys.stderr)
            sys.exit(1)

    udp_port = int(row["udp_port"])
    net_cfg = deep_merge(defaults.get("network") or {}, (teams[team] or {}).get("network") or {})
    udp_range = net_cfg.get("udpPortRange") or {}
    udp_from = int(udp_range.get("from", 59001))
    udp_to = int(udp_range.get("to", 59100))

    if mode == "webrtc" and udp_port <= 0:
        print(f"ERROR: Row {row_num}: user '{user}' uses webrtc mode but udp_port={udp_port}", file=sys.stderr)
        sys.exit(1)
    if udp_port > 0:
        if udp_port < udp_from or udp_port > udp_to:
            print(
                f"ERROR: Row {row_num}: user '{user}' udp_port={udp_port} outside team range {udp_from}-{udp_to}",
                file=sys.stderr,
            )
            sys.exit(1)
        if udp_port in seen_udp_ports:
            print(
                f"ERROR: Row {row_num}: duplicate udp_port={udp_port} for '{user}' (already used by '{seen_udp_ports[udp_port]}')",
                file=sys.stderr,
            )
            sys.exit(1)
        seen_udp_ports[udp_port] = user

    tenants.append(
        {
            "user": user,
            "team": team,
            "gpu_count": gpu_count,
            "cpu_req": row["cpu_req"],
            "cpu_lim": row["cpu_lim"],
            "mem_req": row["mem_req"],
            "mem_lim": row["mem_lim"],
            "nas_gi": nas_gi,
            "containers_gi": containers_gi,
            "udp_port": udp_port,
            "selkies_mode": mode,
            "ros_domain_id": ((len(tenants)) % 232) + 1,
        }
    )

# Clean old generated 00-* folders in deploy_dir before regenerating
os.makedirs(deploy_dir, exist_ok=True)
for entry in os.listdir(deploy_dir):
    full = os.path.join(deploy_dir, entry)
    if entry.startswith("00-") and os.path.isdir(full):
        shutil.rmtree(full)

def strip_none(obj):
    if isinstance(obj, dict):
        return {k: strip_none(v) for k, v in obj.items() if v is not None}
    if isinstance(obj, list):
        return [strip_none(x) for x in obj]
    return obj


def load_user_override(user):
    if not overrides_dir or not os.path.isdir(overrides_dir):
        return {}
    for ext in (".yaml", ".yml"):
        cand = os.path.join(overrides_dir, f"{user}{ext}")
        if os.path.isfile(cand):
            with open(cand, "r", encoding="utf-8") as of:
                data = yaml.safe_load(of) or {}
            if not isinstance(data, dict):
                print(f"ERROR: Override file {cand} must contain a YAML mapping", file=sys.stderr)
                sys.exit(1)
            ov_user = (data.get("tenant") or {}).get("user")
            if ov_user is not None and ov_user != user:
                print(f"ERROR: Override file {cand} cannot change tenant.user ('{ov_user}' != '{user}')", file=sys.stderr)
                sys.exit(1)
            return data
    return {}


team_registry_checksums = {}
with tempfile.TemporaryDirectory(prefix="robot-fleet-render-") as tmpdir:
    # 1. Render per-team platform manifests
    for team_name in sorted(teams.keys()):
        team_merged = deep_merge(defaults, teams[team_name] or {})
        reg = team_merged.get("registry") or {}
        net = team_merged.get("network") or {}
        ing = team_merged.get("ingress") or {}
        stor = team_merged.get("storage") or {}

        np_vals = {
            "enabled": net.get("enabled"),
            "ingressControllerNamespaceSelector": ing.get("controllerNamespaceSelector"),
            "ingressControllerPodSelector": ing.get("controllerPodSelector"),
            "ingressClientCidrs": net.get("ingressClientCidrs"),
            "ports": net.get("ports"),
            "udpPortRange": net.get("udpPortRange"),
            "dnsNamespaceSelector": net.get("dnsNamespaceSelector"),
            "dnsPodSelector": net.get("dnsPodSelector"),
            "dnsCidrs": net.get("dnsCidrs"),
            "registryEgress": {
                "cidrs": reg.get("cidrs"),
                "namespaceSelector": reg.get("namespaceSelector"),
                "podSelector": reg.get("podSelector"),
                "ports": reg.get("ports"),
            },
            "rdpRouter": net.get("rdpRouter"),
            "extraEgress": net.get("extraEgress"),
        }
        reg_vals = {
            "configMapName": reg.get("configMapName"),
            "host": reg.get("host"),
            "insecure": reg.get("insecure"),
            "shortNameMode": reg.get("shortNameMode"),
            "mirroredRegistries": reg.get("mirroredRegistries"),
        }
        shared_stor_vals = {
            "storageClassName": stor.get("nasStorageClass"),
            "keepOnDelete": stor.get("keepOnDelete"),
            "isaacAssets": stor.get("isaacAssets"),
            "robotSkills": stor.get("robotSkills"),
            "isaacSim": stor.get("isaacSim"),
        }

        platform_values = strip_none({
            "networkPolicy": np_vals,
            "resourceQuota": team_merged.get("resourceQuota"),
            "limitRange": team_merged.get("limitRange"),
            "registry": reg_vals,
            "sharedStorage": shared_stor_vals,
        })
        if isinstance(team_merged.get("platformValues"), dict):
            platform_values = deep_merge(platform_values, team_merged["platformValues"])

        team_dir = os.path.join(deploy_dir, f"00-{team_name}")
        os.makedirs(team_dir, exist_ok=True)
        out_path = os.path.join(team_dir, "00-platform.yaml")
        rendered = helm_template("robot-platform", platform_chart, team_name, platform_values, tmpdir)
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(rendered)

        # Compute SHA256 of rendered registries.conf for optional subPath rollout checksum
        for doc in yaml.safe_load_all(rendered):
            if isinstance(doc, dict) and doc.get("kind") == "ConfigMap":
                rc = (doc.get("data") or {}).get("registries.conf")
                if rc:
                    team_registry_checksums[team_name] = hashlib.sha256(rc.encode("utf-8")).hexdigest()
                    break

    # 2. Render per-tenant workspace manifests
    overrides_applied = 0
    for t in tenants:
        team_name = t["team"]
        user = t["user"]
        team_merged = deep_merge(defaults, teams[team_name] or {})
        reg = team_merged.get("registry") or {}
        ing = team_merged.get("ingress") or {}
        stor = team_merged.get("storage") or {}
        selk = team_merged.get("selkies") or {}
        auth = team_merged.get("auth") or {}

        secret_suffix = auth.get("existingSecretSuffix", "-auth")
        existing_secret = f"{user}{secret_suffix}" if secret_suffix else ""

        stor_containers = copy.deepcopy(stor.get("containers") or {})
        stor_ephemeral = copy.deepcopy(stor.get("ephemeral") or {})
        if containers_mode_override:
            stor_containers["type"] = containers_mode_override
        if t["containers_gi"] is not None:
            stor_containers["size"] = f"{t['containers_gi']}Gi"
            stor_ephemeral["containersSizeLimit"] = f"{t['containers_gi']}Gi"

        selk_vals = copy.deepcopy(selk)
        selk_vals["mode"] = t["selkies_mode"]
        selk_vals["enableHttps"] = False
        selk_vals["udpMuxPort"] = t["udp_port"]

        gpu_vals = copy.deepcopy(team_merged.get("gpu") or {})
        gpu_vals["enabled"] = t["gpu_count"] > 0
        gpu_vals["count"] = t["gpu_count"]

        workspace_values = strip_none({
            "tenant": {
                "user": user,
                "timezone": "UTC",
                "rosDomainId": t["ros_domain_id"],
                "auth": {
                    "existingSecret": existing_secret,
                    "usernameKey": "username",
                    "passwordKey": "password",
                },
            },
            "image": team_merged.get("image"),
            "selkies": selk_vals,
            "xrdp": team_merged.get("xrdp"),
            "ssh": team_merged.get("ssh"),
            "podman": team_merged.get("podman"),
            "workspacePorts": team_merged.get("workspacePorts"),
            "gpu": gpu_vals,
            "resources": {
                "requests": {
                    "cpu": t["cpu_req"],
                    "memory": t["mem_req"],
                },
                "limits": {
                    "cpu": t["cpu_lim"],
                    "memory": t["mem_lim"],
                },
            },
            "probes": team_merged.get("probes"),
            "scheduling": team_merged.get("scheduling"),
            "podSecurityContext": team_merged.get("podSecurityContext"),
            "containerSecurityContext": team_merged.get("containerSecurityContext"),
            "storage": {
                "home": {
                    "enabled": True,
                    "storageClassName": stor.get("nasStorageClass"),
                    "accessMode": "ReadWriteOnce",
                    "size": f"{t['nas_gi']}Gi",
                    "keepOnDelete": stor.get("keepOnDelete"),
                },
                "containers": stor_containers,
                "sharedRox": {
                    "isaacAssetsClaimName": (stor.get("isaacAssets") or {}).get("name"),
                    "robotSkillsClaimName": (stor.get("robotSkills") or {}).get("name"),
                    "isaacSimEnabled": bool((stor.get("isaacSim") or {}).get("enabled", False)),
                    "isaacSimClaimName": (stor.get("isaacSim") or {}).get("name"),
                },
                "registriesConfigMapName": reg.get("configMapName"),
                "ephemeral": stor_ephemeral,
            },
            "ingress": {
                "enabled": ing.get("enabled"),
                "className": ing.get("className"),
                "baseDomain": ing.get("baseDomain"),
                "proxyBodySize": ing.get("proxyBodySize"),
                "annotations": ing.get("annotations"),
            },
            "podAnnotations": team_merged.get("podAnnotations"),
            "extraEnv": team_merged.get("extraEnv"),
        })

        if isinstance(team_merged.get("workspaceValues"), dict):
            workspace_values = deep_merge(workspace_values, team_merged["workspaceValues"])

        if (force_rollout_reg_checksum or bool(reg.get("rolloutOnChange", False))) and team_name in team_registry_checksums:
            workspace_values.setdefault("podAnnotations", {})["checksum/registries-conf"] = team_registry_checksums[team_name]

        user_override = load_user_override(user)
        if user_override:
            workspace_values = deep_merge(workspace_values, user_override)
            overrides_applied += 1

        team_dir = os.path.join(deploy_dir, f"00-{team_name}")
        out_path = os.path.join(team_dir, f"10-{user}.yaml")
        rendered = helm_template(user, workspace_chart, team_name, workspace_values, tmpdir)
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(rendered)

print(f"Rendered {len(teams)} team platforms and {len(tenants)} tenant workspaces into {deploy_dir} (overrides applied: {overrides_applied})")
for team_name in sorted(teams.keys()):
    print(f"  - 00-{team_name}: 1 platform + {team_counts[team_name]} tenants")

# Also generate the hot-reloaded allowlist ConfigMap for infra/rdp-router when deploying to the default deploy/ dir
rdp_router_dir = os.path.join(root_dir, "infra", "rdp-router")
if os.path.isdir(rdp_router_dir) and os.path.abspath(deploy_dir) == os.path.abspath(os.path.join(root_dir, "deploy")):
    import json as _json
    routes = {}
    for t in sorted(tenants, key=lambda x: (x["team"], x["user"])):
        target = f"{t['user']}.{t['team']}.svc.cluster.local:3389"
        routes[t["user"].lower()] = target
        routes[f"{t['team']}/{t['user']}".lower()] = target
    routes_cm = {
        "apiVersion": "v1",
        "kind": "ConfigMap",
        "metadata": {
            "name": "rdp-router-routes",
            "namespace": "robot-rdp-gateway",
            "labels": {
                "app.kubernetes.io/part-of": "robot-infra",
                "app.kubernetes.io/component": "rdp-router",
                "app.kubernetes.io/name": "rdp-router",
            },
        },
        "data": {
            "routes.json": _json.dumps(routes, indent=2, sort_keys=True) + "\n",
        },
    }
    routes_out = os.path.join(rdp_router_dir, "routes-configmap.yaml")
    with open(routes_out, "w", encoding="utf-8") as rf:
        yaml.safe_dump(routes_cm, rf, sort_keys=False)
    print(f"Rendered {len(tenants)} tenant routes ({len(routes)} keys) into {routes_out}")

# Sync companion infra/ manifests from fleet/teams.yaml SSOT when rendering to default deploy/
if os.path.abspath(deploy_dir) == os.path.abspath(os.path.join(root_dir, "deploy")):
    def_reg = defaults.get("registry") or {}
    reg_host = str(def_reg.get("host", "registry.internal:5000")).rstrip("/")
    infra_imgs = def_reg.get("infraImages") or {}
    lp_prov = infra_imgs.get("localPathProvisioner")
    lp_busybox = infra_imgs.get("busybox")
    rdp_img = infra_imgs.get("rdpRouter")

    def sync_image_lines(path, patterns):
        if not os.path.isfile(path):
            return
        with open(path, "r", encoding="utf-8") as f:
            orig = f.read()
        updated = orig
        for rx, repl in patterns:
            updated = re.sub(rx, repl, updated)
        if updated != orig:
            with open(path, "w", encoding="utf-8") as f:
                f.write(updated)
            print(f"Synced SSOT image refs in {path}")

    lp_manifest = os.path.join(root_dir, "infra", "local-path-gpu", "local-path-gpu-nodes.yaml")
    if lp_prov and lp_busybox:
        sync_image_lines(
            lp_manifest,
            [
                (r"(image:\s*)\S+/rancher/local-path-provisioner:\S+", rf"\g<1>{reg_host}/{lp_prov}"),
                (r"(image:\s*)\S+/library/busybox:\S+", rf"\g<1>{reg_host}/{lp_busybox}"),
            ],
        )
    rdp_manifest = os.path.join(root_dir, "infra", "rdp-router", "rdp-router.yaml")
    if rdp_img:
        sync_image_lines(
            rdp_manifest,
            [
                (r"(image:\s*)\S+/robot-infra/rdp-router:\S+", rf"\g<1>{reg_host}/{rdp_img}"),
            ],
        )
PYEOF
