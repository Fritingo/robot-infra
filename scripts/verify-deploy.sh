#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEPLOY_DIR="${ROOT_DIR}/deploy"
TEAMS_FILE="${ROOT_DIR}/fleet/teams.yaml"
SKIP_AIRGAP="false"
SKIP_HELM_LINT="false"

usage() {
  cat <<EOF
Usage: $(basename "$0") [--deploy-dir PATH] [--teams-file PATH] [--skip-airgap] [--skip-helm-lint]

Automated CI gate for robot-infra v3.0 rendered manifests and Helm charts.
Validates:
  1. helm lint on charts/robot-platform and charts/robot-workspace
  2. Zero Cluster-Scoped resources, zero RBAC, and zero DaemonSet across deploy/
  3. Zero empty podSelector: {} in NetworkPolicies; strict tenant label lock
  4. Zero GlobalNetworkPolicy / CiliumClusterwideNetworkPolicy / ClusterNetworkPolicy
  5. Zero duplicate udpMuxPort / hostPort or duplicate Ingress host+path
  6. Team ResourceQuota >= sum of tenant requests/limits + PVCs + Pods (incl. ROX PVCs)
  7. Pure Air-Gap internal registry images + valid registries.conf TOML (unless --skip-airgap)
  8. v3.0 Deployment/Service/Ingress hardening, B3+NAS/local-containers mounts (0 NFS violations) + registries.conf
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --deploy-dir)
      DEPLOY_DIR="$2"
      shift 2
      ;;
    --teams-file)
      TEAMS_FILE="$2"
      shift 2
      ;;
    --skip-airgap)
      SKIP_AIRGAP="true"
      shift
      ;;
    --skip-helm-lint)
      SKIP_HELM_LINT="true"
      shift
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

if [[ "${SKIP_HELM_LINT}" != "true" ]]; then
  echo "=== [1/2] Running helm lint ==="
  helm lint "${ROOT_DIR}/charts/robot-platform" "${ROOT_DIR}/charts/robot-workspace"
fi

echo "=== [2/2] Auditing manifests in ${DEPLOY_DIR} ==="
python3 - "${DEPLOY_DIR}" "${TEAMS_FILE}" "${SKIP_AIRGAP}" <<'PYEOF'
import base64
import ipaddress
import os
import re
import sys
import tomllib
from collections import defaultdict
from decimal import Decimal
import yaml

deploy_dir, teams_file, skip_airgap_str = sys.argv[1:4]
skip_airgap = skip_airgap_str.lower() == "true"

FORBIDDEN_KINDS = {
    # RBAC / ServiceAccount
    "Role",
    "RoleBinding",
    "ClusterRole",
    "ClusterRoleBinding",
    "ServiceAccount",
    # Cluster-scoped resources
    "CustomResourceDefinition",
    "Namespace",
    "PersistentVolume",
    "StorageClass",
    "Node",
    "IngressClass",
    "MutatingWebhookConfiguration",
    "ValidatingWebhookConfiguration",
    "PriorityClass",
    "RuntimeClass",
    "CSIDriver",
    "CSINode",
    "VolumeAttachment",
    "PodSecurityPolicy",
    "DaemonSet",
    # Global / Cluster NetworkPolicies
    "GlobalNetworkPolicy",
    "CiliumClusterwideNetworkPolicy",
    "ClusterNetworkPolicy",
    "AdminNetworkPolicy",
    "BaselineAdminNetworkPolicy",
}

PRIVATE_KEY_RE = re.compile(r"BEGIN .* PRIVATE KEY")
QTY_RE = re.compile(r"^([0-9]+(?:\.[0-9]+)?)(Ki|Mi|Gi|Ti|Pi|Ei|K|M|G|T|P|E|m|k)?$")
BIN_MULTIPLIERS = {
    "Ki": Decimal(1024),
    "Mi": Decimal(1024 ** 2),
    "Gi": Decimal(1024 ** 3),
    "Ti": Decimal(1024 ** 4),
    "Pi": Decimal(1024 ** 5),
    "Ei": Decimal(1024 ** 6),
}
DEC_MULTIPLIERS = {
    "m": Decimal("0.001"),
    "k": Decimal(1000),
    "K": Decimal(1000),
    "M": Decimal(1000 ** 2),
    "G": Decimal(1000 ** 3),
    "T": Decimal(1000 ** 4),
    "P": Decimal(1000 ** 5),
    "E": Decimal(1000 ** 6),
}


def parse_quantity(val):
    s = str(val).strip()
    m = QTY_RE.match(s)
    if not m:
        raise ValueError(f"Unrecognized Kubernetes quantity: {val!r}")
    num = Decimal(m.group(1))
    unit = m.group(2)
    if not unit:
        return num
    if unit in BIN_MULTIPLIERS:
        return num * BIN_MULTIPLIERS[unit]
    return num * DEC_MULTIPLIERS[unit]


def fail_list(errors):
    print(f"\nVERIFICATION FAILED ({len(errors)} error(s)):", file=sys.stderr)
    for err in errors:
        print(f"  [FAIL] {err}", file=sys.stderr)
    sys.exit(1)


errors = []

if not os.path.isdir(deploy_dir):
    fail_list([f"Deploy directory does not exist: {deploy_dir}"])

# Load expected internal registry host & NAS StorageClass from fleet/teams.yaml
registry_host = None
nas_sc = "nas-nfs"
tcfg = {}
if os.path.isfile(teams_file):
    with open(teams_file, "r", encoding="utf-8") as tf:
        tcfg = yaml.safe_load(tf) or {}
    nas_sc = ((tcfg.get("defaults") or {}).get("storage") or {}).get("nasStorageClass", "nas-nfs")
if not skip_airgap:
    if not os.path.isfile(teams_file):
        fail_list([f"Teams file not found for air-gap validation: {teams_file}"])
    registry_host = ((tcfg.get("defaults") or {}).get("registry") or {}).get("host")
    if not registry_host:
        fail_list([f"defaults.registry.host missing in {teams_file}"])

yaml_files = []
for root, _, files in os.walk(deploy_dir):
    for fn in sorted(files):
        if fn.endswith((".yaml", ".yml")):
            yaml_files.append(os.path.join(root, fn))
yaml_files.sort()

if not yaml_files:
    fail_list([f"No YAML manifests found under {deploy_dir}"])

# Tracking structures
seen_udp_ports = {}         # port -> source description
seen_ingress_routes = {}    # (host, path) -> source description
ns_quotas = {}              # ns -> hard dict (parsed Decimal)
ns_usage = defaultdict(lambda: defaultdict(Decimal))
ns_has_netpol = set()
ns_has_reg_cm = set()
ns_list = set()
ns_pvcs = {}                # (ns, name) -> (loc, doc)
containers_pvc_refs = []    # (loc, ns, claim, user_lbl)
containers_pvc_count = 0
containers_emptydir_count = 0
containers_nfs_violations = 0
total_docs = 0
total_deployments = 0
total_services = 0
total_ingresses = 0
total_netpols = 0

for path in yaml_files:
    rel_path = os.path.relpath(path, deploy_dir)
    raw = open(path, "r", encoding="utf-8").read()

    # Check glued --- separators
    for lineno, line in enumerate(raw.splitlines(), start=1):
        if "---" in line and line.strip() != "---":
            errors.append(f"{rel_path}:{lineno}: Glued YAML document separator: {line!r}")

    # Check raw private key leakage
    if PRIVATE_KEY_RE.search(raw):
        errors.append(f"{rel_path}: Raw private key material found")

    # Determine expected namespace from parent folder if named 00-<ns>
    parent_dir = os.path.basename(os.path.dirname(path))
    expected_ns = parent_dir[3:] if parent_dir.startswith("00-") else None

    try:
        docs = [d for d in yaml.safe_load_all(raw) if d is not None]
    except Exception as exc:
        errors.append(f"{rel_path}: YAML parse error: {exc}")
        continue

    for idx, doc in enumerate(docs):
        if not isinstance(doc, dict):
            errors.append(f"{rel_path}#{idx}: Non-mapping YAML document")
            continue
        total_docs += 1
        kind = doc.get("kind", "")
        meta = doc.get("metadata") or {}
        name = meta.get("name", "<unnamed>")
        ns = meta.get("namespace")
        loc = f"{rel_path} ({kind}/{name})"

        # Check 1 & 3: Forbidden kinds (Cluster-Scoped, RBAC, Global/Cluster NetPol)
        if kind in FORBIDDEN_KINDS:
            errors.append(f"{loc}: Forbidden Cluster-Scoped / RBAC / Global-Policy kind '{kind}'")
            continue

        if not ns:
            errors.append(f"{loc}: Missing metadata.namespace")
            continue
        if expected_ns and ns != expected_ns:
            errors.append(f"{loc}: metadata.namespace '{ns}' != expected folder namespace '{expected_ns}'")
        ns_list.add(ns)

        # Secret base64 private key check (if any Secret exists)
        if kind == "Secret":
            for sk, sv in (doc.get("data") or {}).items():
                if isinstance(sv, str):
                    try:
                        dec = base64.b64decode(sv).decode("utf-8", errors="ignore")
                        if PRIVATE_KEY_RE.search(dec):
                            errors.append(f"{loc}: Base64-encoded private key in key '{sk}'")
                    except Exception:
                        pass

        # Check 2: NetworkPolicy strict scoping
        if kind == "NetworkPolicy":
            total_netpols += 1
            ns_has_netpol.add(ns)
            if doc.get("apiVersion") != "networking.k8s.io/v1":
                errors.append(f"{loc}: NetworkPolicy must use apiVersion networking.k8s.io/v1")
            spec = doc.get("spec") or {}
            pod_sel = spec.get("podSelector")
            if not isinstance(pod_sel, dict) or not pod_sel:
                errors.append(f"{loc}: NetworkPolicy has empty or missing podSelector ({{}} is strictly forbidden)")
            else:
                ml = pod_sel.get("matchLabels") or {}
                if ml.get("app.kubernetes.io/part-of") != "robot-infra" or ml.get("app.kubernetes.io/component") != "tenant":
                    errors.append(
                        f"{loc}: NetworkPolicy podSelector.matchLabels must lock "
                        f"app.kubernetes.io/part-of=robot-infra and app.kubernetes.io/component=tenant (got {ml})"
                    )
            # Validate CIDRs, no lateral tenant ingress, no 0.0.0.0/0 egress in air-gap
            for direction in ("ingress", "egress"):
                for r_idx, rule in enumerate(spec.get(direction) or []):
                    peers = rule.get("from" if direction == "ingress" else "to") or []
                    if direction == "ingress" and not peers:
                        errors.append(f"{loc}: Ingress rule #{r_idx} has empty 'from' (would allow all pods including lateral tenants)")
                    for p_idx, peer in enumerate(peers):
                        if direction == "ingress":
                            p_sel = peer.get("podSelector")
                            ns_sel = peer.get("namespaceSelector")
                            if p_sel is not None and ns_sel is None:
                                errors.append(f"{loc}: Ingress rule #{r_idx} peer #{p_idx} allows same-namespace podSelector (lateral traffic forbidden)")
                            if isinstance(p_sel, dict) and (p_sel.get("matchLabels") or {}).get("app.kubernetes.io/component") == "tenant":
                                errors.append(f"{loc}: Ingress rule #{r_idx} peer #{p_idx} allows lateral tenant-to-tenant traffic")
                        ip_block = peer.get("ipBlock")
                        if ip_block:
                            try:
                                cidr = ipaddress.ip_network(ip_block["cidr"], strict=False)
                            except Exception as exc:
                                errors.append(f"{loc}: Invalid CIDR in {direction} rule #{r_idx}: {exc}")
                                continue
                            if direction == "egress" and not skip_airgap and str(cidr) == "0.0.0.0/0":
                                errors.append(f"{loc}: Air-gap violation: NetworkPolicy egress allows 0.0.0.0/0")
                            for exc_cidr in ip_block.get("except") or []:
                                exc_net = ipaddress.ip_network(exc_cidr, strict=False)
                                if not exc_net.subnet_of(cidr) or exc_net == cidr:
                                    errors.append(f"{loc}: Invalid ipBlock.except {exc_cidr} for {cidr}")

        # Check 5a: ResourceQuota collection
        elif kind == "ResourceQuota":
            hard = (doc.get("spec") or {}).get("hard") or {}
            parsed_hard = {}
            for rk, rv in hard.items():
                try:
                    parsed_hard[rk] = parse_quantity(rv)
                except ValueError as exc:
                    errors.append(f"{loc}: Invalid ResourceQuota value {rk}={rv}: {exc}")
            ns_quotas[ns] = parsed_hard

        # Check 5b: PersistentVolumeClaim usage tracking & local-containers non-NFS validation
        elif kind == "PersistentVolumeClaim":
            ns_pvcs[(ns, name)] = (loc, doc)
            ns_usage[ns]["persistentvolumeclaims"] += Decimal(1)
            pvc_spec = doc.get("spec") or {}
            storage_req = ((pvc_spec.get("resources") or {}).get("requests") or {}).get("storage")
            if storage_req:
                try:
                    ns_usage[ns]["requests.storage"] += parse_quantity(storage_req)
                except ValueError as exc:
                    errors.append(f"{loc}: Invalid PVC storage quantity {storage_req}: {exc}")
            pvc_labels = meta.get("labels") or {}
            if pvc_labels.get("app.kubernetes.io/storage-type") == "local-containers" or name.endswith("-containers"):
                sc_name = str(pvc_spec.get("storageClassName") or "").strip()
                if not sc_name or sc_name.lower() == str(nas_sc).lower() or "nfs" in sc_name.lower():
                    containers_nfs_violations += 1
                    errors.append(
                        f"{loc}: local-containers PVC must use a non-empty, non-NFS StorageClass "
                        f"(got {sc_name!r}, nasStorageClass={nas_sc!r})"
                    )
                access_modes = pvc_spec.get("accessModes") or []
                if "ReadWriteMany" in access_modes:
                    containers_nfs_violations += 1
                    errors.append(
                        f"{loc}: local-containers PVC must NOT use ReadWriteMany accessMode (got {access_modes})"
                    )

        # Check 6b: ConfigMap robot-registries-conf TOML check
        elif kind == "ConfigMap" and name == "robot-registries-conf":
            ns_has_reg_cm.add(ns)
            conf_text = (doc.get("data") or {}).get("registries.conf", "")
            if not conf_text.strip():
                errors.append(f"{loc}: Missing registries.conf data key")
            else:
                try:
                    parsed_toml = tomllib.loads(conf_text)
                except Exception as exc:
                    errors.append(f"{loc}: Invalid TOML in registries.conf: {exc}")
                else:
                    if not skip_airgap:
                        unqual = parsed_toml.get("unqualified-search-registries") or []
                        if registry_host not in unqual:
                            errors.append(f"{loc}: unqualified-search-registries {unqual} missing '{registry_host}'")
                        prefixes = {r.get("prefix"): r for r in (parsed_toml.get("registry") or []) if r.get("prefix")}
                        for req_pub in ("docker.io", "ghcr.io", "quay.io", "nvcr.io"):
                            entry = prefixes.get(req_pub)
                            if not entry or not str(entry.get("location", "")).startswith(registry_host):
                                errors.append(f"{loc}: registries.conf must redirect '{req_pub}' to '{registry_host}'")

        # Check 4, 5c, 6a, 7: Deployment validation
        elif kind == "Deployment":
            total_deployments += 1
            spec = doc.get("spec") or {}
            replicas = Decimal(spec.get("replicas", 1))
            ns_usage[ns]["pods"] += replicas

            # Strategy Recreate
            strat_type = (spec.get("strategy") or {}).get("type")
            if strat_type != "Recreate":
                errors.append(f"{loc}: strategy.type must be 'Recreate' (got {strat_type!r})")

            tpl = spec.get("template") or {}
            tpl_labels = (tpl.get("metadata") or {}).get("labels") or {}
            for req_lbl, req_val in (
                ("app.kubernetes.io/part-of", "robot-infra"),
                ("app.kubernetes.io/component", "tenant"),
                ("app.kubernetes.io/name", "robot-workspace"),
            ):
                if tpl_labels.get(req_lbl) != req_val:
                    errors.append(f"{loc}: Pod template label {req_lbl} must be {req_val!r} (got {tpl_labels.get(req_lbl)!r})")
            for req_key in ("app.kubernetes.io/instance", "app.kubernetes.io/user"):
                if not tpl_labels.get(req_key):
                    errors.append(f"{loc}: Pod template missing required label {req_key}")

            pod_spec = tpl.get("spec") or {}
            if pod_spec.get("automountServiceAccountToken") is not False:
                errors.append(f"{loc}: automountServiceAccountToken must be false")

            # nodeSelector.workload == robot-gpu
            node_sel = pod_spec.get("nodeSelector") or {}
            if node_sel.get("workload") != "robot-gpu":
                errors.append(f"{loc}: nodeSelector.workload must be 'robot-gpu' (got {node_sel})")

            # tolerations matching workload=robot-gpu:NoSchedule
            tols = pod_spec.get("tolerations") or []
            has_gpu_tol = any(
                t.get("key") == "workload"
                and t.get("operator") == "Equal"
                and t.get("value") == "robot-gpu"
                and t.get("effect") == "NoSchedule"
                for t in tols
            )
            if not has_gpu_tol:
                errors.append(f"{loc}: Missing toleration workload=robot-gpu:NoSchedule")

            # topologySpreadConstraints
            tsc = pod_spec.get("topologySpreadConstraints") or []
            has_tsc = any(
                c.get("topologyKey") == "kubernetes.io/hostname"
                and ((c.get("labelSelector") or {}).get("matchLabels") or {}).get("app.kubernetes.io/part-of") == "robot-infra"
                and ((c.get("labelSelector") or {}).get("matchLabels") or {}).get("app.kubernetes.io/component") == "tenant"
                for c in tsc
            )
            if not has_tsc:
                errors.append(f"{loc}: Missing topologySpreadConstraints on kubernetes.io/hostname for robot-infra/tenant")

            # podSecurityContext
            psc = pod_spec.get("securityContext") or {}
            if psc.get("fsGroupChangePolicy") != "OnRootMismatch":
                errors.append(f"{loc}: securityContext.fsGroupChangePolicy must be 'OnRootMismatch' (got {psc.get('fsGroupChangePolicy')!r})")
            for field in ("runAsUser", "runAsGroup", "fsGroup"):
                if psc.get(field) != 1000:
                    errors.append(f"{loc}: securityContext.{field} must be 1000 (got {psc.get(field)!r})")

            # Volumes map
            volumes = {v["name"]: v for v in (pod_spec.get("volumes") or []) if "name" in v}

            # Air-gap image check on initContainers too
            for ic in pod_spec.get("initContainers") or []:
                img = ic.get("image", "")
                if not skip_airgap and not img.startswith(f"{registry_host}/"):
                    errors.append(f"{loc}: Non-internal initContainer image '{img}' (must start with '{registry_host}/')")

            containers = pod_spec.get("containers") or []
            if not containers:
                errors.append(f"{loc}: Deployment has no containers")
                continue

            for c in containers:
                img = c.get("image", "")
                if not skip_airgap and not img.startswith(f"{registry_host}/"):
                    errors.append(f"{loc}: Non-internal container image '{img}' (must start with '{registry_host}/')")

                # Resource usage aggregation
                res = c.get("resources") or {}
                reqs = res.get("requests") or {}
                lims = res.get("limits") or {}
                if "cpu" in reqs:
                    ns_usage[ns]["requests.cpu"] += parse_quantity(reqs["cpu"]) * replicas
                if "cpu" in lims:
                    ns_usage[ns]["limits.cpu"] += parse_quantity(lims["cpu"]) * replicas
                if "memory" in reqs:
                    ns_usage[ns]["requests.memory"] += parse_quantity(reqs["memory"]) * replicas
                if "memory" in lims:
                    ns_usage[ns]["limits.memory"] += parse_quantity(lims["memory"]) * replicas
                if "nvidia.com/gpu" in reqs:
                    ns_usage[ns]["requests.nvidia.com/gpu"] += parse_quantity(reqs["nvidia.com/gpu"]) * replicas
                if "nvidia.com/gpu" in lims:
                    ns_usage[ns]["limits.nvidia.com/gpu"] += parse_quantity(lims["nvidia.com/gpu"]) * replicas

                # Check duplicate udpMuxPort / hostPort
                env_map = {e["name"]: e.get("value") for e in (c.get("env") or []) if "name" in e}
                if env_map.get("SELKIES_ENABLE_HTTPS") != "false":
                    errors.append(f"{loc}: SELKIES_ENABLE_HTTPS must be 'false'")

                mux_val = env_map.get("SELKIES_WEBRTC_UDP_MUX_PORT")
                mux_int = int(mux_val) if mux_val and str(mux_val).isdigit() else 0
                if mux_int > 0:
                    if mux_int in seen_udp_ports:
                        errors.append(f"{loc}: Duplicate udpMuxPort {mux_int} (already used by {seen_udp_ports[mux_int]})")
                    else:
                        seen_udp_ports[mux_int] = f"{ns}/{name}"

                for p in c.get("ports") or []:
                    hp = p.get("hostPort")
                    if hp:
                        hp_int = int(hp)
                        if hp_int in seen_udp_ports and seen_udp_ports[hp_int] != f"{ns}/{name}":
                            errors.append(f"{loc}: Duplicate hostPort {hp_int} (already used by {seen_udp_ports[hp_int]})")
                        elif hp_int not in seen_udp_ports:
                            seen_udp_ports[hp_int] = f"{ns}/{name}"

                # Verify exact 7 B3 + NAS mounts + registries.conf
                mounts = {m["mountPath"]: m for m in (c.get("volumeMounts") or []) if "mountPath" in m}
                user_lbl = tpl_labels.get("app.kubernetes.io/user", "")

                # 1. /home/dev -> PVC (<user>-home)
                m_home = mounts.get("/home/dev")
                if not m_home:
                    errors.append(f"{loc}: Missing mount /home/dev")
                else:
                    v = volumes.get(m_home["name"], {})
                    claim = (v.get("persistentVolumeClaim") or {}).get("claimName")
                    if not claim or (user_lbl and claim != f"{user_lbl}-home"):
                        errors.append(f"{loc}: /home/dev must mount PVC '{user_lbl}-home' (got {v})")

                # 2a & 2b. /opt/isaac-assets & /opt/robot-skills -> ROX PVCs
                for mpath, expected_claim in (
                    ("/opt/isaac-assets", "isaac-assets-rox"),
                    ("/opt/robot-skills", "robot-skills-rox"),
                ):
                    mm = mounts.get(mpath)
                    if not mm or not mm.get("readOnly"):
                        errors.append(f"{loc}: Missing readOnly mount {mpath}")
                    else:
                        v = volumes.get(mm["name"], {})
                        claim = (v.get("persistentVolumeClaim") or {}).get("claimName")
                        if claim != expected_claim:
                            errors.append(f"{loc}: {mpath} must mount PVC '{expected_claim}' (got {claim!r})")

                # 3. /home/dev/.local/share/containers -> local non-NFS PVC or B3 emptyDir with sizeLimit
                m_ct = mounts.get("/home/dev/.local/share/containers")
                if not m_ct:
                    errors.append(f"{loc}: Missing mount /home/dev/.local/share/containers")
                else:
                    v = volumes.get(m_ct["name"], {})
                    if "nfs" in v or "hostPath" in v:
                        containers_nfs_violations += 1
                        errors.append(f"{loc}: /home/dev/.local/share/containers must NOT use nfs or hostPath (got {v})")
                    elif "persistentVolumeClaim" in v:
                        claim = (v.get("persistentVolumeClaim") or {}).get("claimName")
                        if not claim:
                            errors.append(f"{loc}: /home/dev/.local/share/containers PVC claimName is empty (got {v})")
                        elif user_lbl and claim == f"{user_lbl}-home":
                            containers_nfs_violations += 1
                            errors.append(
                                f"{loc}: /home/dev/.local/share/containers must NOT reuse home PVC '{user_lbl}-home'"
                            )
                        else:
                            containers_pvc_refs.append((loc, ns, claim, user_lbl))
                            containers_pvc_count += 1
                    elif "emptyDir" in v:
                        ed = v.get("emptyDir")
                        if not isinstance(ed, dict) or not ed.get("sizeLimit"):
                            errors.append(
                                f"{loc}: /home/dev/.local/share/containers emptyDir must specify sizeLimit (got {v})"
                            )
                        else:
                            containers_emptydir_count += 1
                    else:
                        errors.append(
                            f"{loc}: /home/dev/.local/share/containers must be backed by local PVC or emptyDir with sizeLimit (got {v})"
                        )

                # 4, 5. Disk emptyDirs with sizeLimit
                for mpath in ("/home/dev/.cache", "/tmp"):
                    mm = mounts.get(mpath)
                    if not mm:
                        errors.append(f"{loc}: Missing B3 emptyDir mount {mpath}")
                    else:
                        v = volumes.get(mm["name"], {})
                        ed = v.get("emptyDir")
                        if not isinstance(ed, dict) or not ed.get("sizeLimit"):
                            errors.append(f"{loc}: {mpath} must be backed by emptyDir with sizeLimit (got {v})")

                # 6, 7. Memory emptyDirs with medium=Memory and sizeLimit
                for mpath in ("/dev/shm", "/run/user/1000"):
                    mm = mounts.get(mpath)
                    if not mm:
                        errors.append(f"{loc}: Missing Memory emptyDir mount {mpath}")
                    else:
                        v = volumes.get(mm["name"], {})
                        ed = v.get("emptyDir")
                        if not isinstance(ed, dict) or ed.get("medium") != "Memory" or not ed.get("sizeLimit"):
                            errors.append(f"{loc}: {mpath} must be backed by Memory emptyDir with sizeLimit (got {v})")

                # 8. /etc/containers/registries.conf -> ConfigMap robot-registries-conf
                m_reg = mounts.get("/etc/containers/registries.conf")
                if not m_reg or m_reg.get("subPath") != "registries.conf" or not m_reg.get("readOnly"):
                    errors.append(f"{loc}: Missing readOnly subPath registries.conf mount at /etc/containers/registries.conf")
                else:
                    v = volumes.get(m_reg["name"], {})
                    cm_name = (v.get("configMap") or {}).get("name")
                    if cm_name != "robot-registries-conf":
                        errors.append(f"{loc}: /etc/containers/registries.conf must mount ConfigMap 'robot-registries-conf' (got {cm_name!r})")

        # Service validation (rdp-ws bug fix & full selector)
        elif kind == "Service":
            total_services += 1
            spec = doc.get("spec") or {}
            sel = spec.get("selector") or {}
            for req_key in (
                "app.kubernetes.io/part-of",
                "app.kubernetes.io/component",
                "app.kubernetes.io/name",
                "app.kubernetes.io/instance",
                "app.kubernetes.io/user",
            ):
                if not sel.get(req_key):
                    errors.append(f"{loc}: Service selector missing required label '{req_key}'")
            port_names = {p.get("name") for p in (spec.get("ports") or [])}
            if "xrdp-ws" in port_names:
                errors.append(f"{loc}: Service uses legacy broken port name 'xrdp-ws'; must be 'rdp-ws'")
            for req_port in ("selkies", "xrdp", "rdp-ws", "ssh", "ssh-ws"):
                if req_port not in port_names:
                    errors.append(f"{loc}: Service missing required port '{req_port}' (found: {sorted(port_names)})")

        # Ingress validation (no HTTPS, no duplicate host+path)
        elif kind == "Ingress":
            total_ingresses += 1
            ann = meta.get("annotations") or {}
            if ann.get("nginx.ingress.kubernetes.io/ssl-redirect") != "false":
                errors.append(f"{loc}: Ingress missing ssl-redirect: \"false\"")
            if ann.get("nginx.ingress.kubernetes.io/force-ssl-redirect") != "false":
                errors.append(f"{loc}: Ingress missing force-ssl-redirect: \"false\"")
            spec = doc.get("spec") or {}
            if spec.get("tls"):
                errors.append(f"{loc}: Ingress must be HTTP-only (no spec.tls allowed in v3.0)")
            paths_seen_here = set()
            for rule in spec.get("rules") or []:
                host = rule.get("host", "")
                for p in ((rule.get("http") or {}).get("paths") or []):
                    path_str = p.get("path", "")
                    paths_seen_here.add(path_str)
                    route_key = (host, path_str)
                    if route_key in seen_ingress_routes:
                        errors.append(
                            f"{loc}: Duplicate Ingress route {host}{path_str} "
                            f"(already defined in {seen_ingress_routes[route_key]})"
                        )
                    else:
                        seen_ingress_routes[route_key] = f"{ns}/{name}"
            for req_path in ("/", "/rdp", "/ssh"):
                if req_path not in paths_seen_here:
                    errors.append(f"{loc}: Ingress missing required path '{req_path}'")

# Cross-validate containers PVC references against rendered PVCs
for loc, ns, claim, user_lbl in containers_pvc_refs:
    if (ns, claim) in ns_pvcs:
        _, pvc_doc = ns_pvcs[(ns, claim)]
        pvc_spec = pvc_doc.get("spec") or {}
        sc_name = str(pvc_spec.get("storageClassName") or "").strip()
        if not sc_name or sc_name.lower() == str(nas_sc).lower() or "nfs" in sc_name.lower():
            containers_nfs_violations += 1
            errors.append(
                f"{loc}: containers PVC '{claim}' in namespace '{ns}' must use a non-empty, non-NFS StorageClass "
                f"(got {sc_name!r}, nasStorageClass={nas_sc!r})"
            )
        access_modes = pvc_spec.get("accessModes") or []
        if "ReadWriteMany" in access_modes:
            containers_nfs_violations += 1
            errors.append(
                f"{loc}: containers PVC '{claim}' in namespace '{ns}' must NOT use ReadWriteMany (got {access_modes})"
            )
    elif user_lbl and claim == f"{user_lbl}-containers":
        errors.append(f"{loc}: Referenced containers PVC '{claim}' not found in rendered manifests for namespace '{ns}'")

# Check 5d: ResourceQuota sufficiency per team Namespace
QUOTA_KEYS = (
    "requests.cpu",
    "limits.cpu",
    "requests.memory",
    "limits.memory",
    "requests.nvidia.com/gpu",
    "limits.nvidia.com/gpu",
    "requests.storage",
    "persistentvolumeclaims",
    "pods",
)
for ns in sorted(ns_list):
    if ns not in ns_quotas:
        errors.append(f"Namespace '{ns}': Missing ResourceQuota manifest")
        continue
    if ns not in ns_has_netpol:
        errors.append(f"Namespace '{ns}': Missing NetworkPolicy manifest")
    if ns not in ns_has_reg_cm:
        errors.append(f"Namespace '{ns}': Missing ConfigMap/robot-registries-conf")
    quota = ns_quotas[ns]
    usage = ns_usage[ns]
    for qk in QUOTA_KEYS:
        if qk not in quota:
            errors.append(f"Namespace '{ns}': ResourceQuota missing hard key '{qk}'")
            continue
        used_val = usage.get(qk, Decimal(0))
        if quota[qk] < used_val:
            errors.append(
                f"Namespace '{ns}': ResourceQuota '{qk}' ({quota[qk]}) < sum of workloads/PVCs ({used_val})"
            )

if errors:
    fail_list(errors)

print(
    f"PASS: Verified {len(yaml_files)} files / {total_docs} resources across {len(ns_list)} team Namespaces "
    f"({total_deployments} Deployments, {total_services} Services, {total_ingresses} Ingresses, {total_netpols} NetworkPolicies)."
)
print(
    f"      0 Cluster-Scoped/RBAC/GlobalNetPol/DaemonSet | 0 empty podSelectors | "
    f"0 duplicate udpMuxPorts ({len(seen_udp_ports)} allocated) | "
    f"0 duplicate Ingress routes ({len(seen_ingress_routes)} routes) | "
    f"containers_storage (pvc={containers_pvc_count}, emptyDir={containers_emptydir_count}, {containers_nfs_violations} NFS violations) | "
    f"All ResourceQuotas sufficient | Air-Gap={'SKIPPED' if skip_airgap else f'OK ({registry_host})'}"
)
PYEOF
