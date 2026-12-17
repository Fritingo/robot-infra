#!/usr/bin/env bash
set -euo pipefail

CHART="charts/robot-infra"
NS="test-ns"

check_profile() {
  local name="$1"
  shift
  echo "=== Testing profile: $name ==="
  local rendered
  rendered=$(helm template test-release "$CHART" --namespace "$NS" "$@")

  # Assert 0 cluster-scoped resources
  if echo "$rendered" | grep -qE '^kind: (ClusterRole|ClusterRoleBinding|Namespace|PersistentVolume|StorageClass|CustomResourceDefinition|Node|IngressClass)$'; then
    echo "FAIL [$name]: Found cluster-scoped resource!"
    exit 1
  fi

  # Assert 100% metadata.namespace match
  local kind_count ns_count
  kind_count=$(echo "$rendered" | grep -c '^kind:' || true)
  ns_count=$(echo "$rendered" | grep -c "^  namespace: ${NS}$" || true)
  if [ "$kind_count" -eq 0 ] || [ "$kind_count" -ne "$ns_count" ]; then
    echo "FAIL [$name]: kind count ($kind_count) != namespace '$NS' count ($ns_count)"
    exit 1
  fi
  echo "PASS [$name]: $kind_count resources, all scoped to $NS, 0 cluster-scoped"
}

helm lint "$CHART"

check_profile "default-gpu"
check_profile "mig-rootless-docker" \
  --set gpu.resourceName=nvidia.com/mig-1g.5gb \
  --set rootlessDocker.enabled=true
check_profile "cpu-websockets" \
  --set gpu.enabled=false \
  --set selkies.mode=websockets
check_profile "isaac-pvcs" \
  --set storage.sharedIsaacPvc.enabled=true \
  --set storage.sharedIsaacAssetsPvc.enabled=true
check_profile "multi-user-subdomain" \
  --set users.alice.user.rosDomainId=1 \
  --set users.bob.user.rosDomainId=2 \
  --set users.bob.gpu.enabled=false
check_profile "multi-user-subfolder" \
  --set ingress.routingMode=subfolder \
  --set users.alice.user.rosDomainId=1 \
  --set users.bob.user.rosDomainId=2

audit_manifest() {
  local file="$1"
  local expected_ns="$2"
  echo "=== Auditing manifest: $file ==="
  if [ ! -f "$file" ]; then
    echo "FAIL [$file]: missing manifest file"
    exit 1
  fi
  if grep -qE '^kind: (ClusterRole|ClusterRoleBinding|Namespace|PersistentVolume|StorageClass|CustomResourceDefinition|Node|IngressClass)$' "$file"; then
    echo "FAIL [$file]: Found cluster-scoped resource!"
    exit 1
  fi
  local kind_count ns_count
  kind_count=$(grep -c '^kind:' "$file" || true)
  ns_count=$(grep -c "^  namespace: ${expected_ns}$" "$file" || true)
  if [ "$kind_count" -eq 0 ] || [ "$kind_count" -ne "$ns_count" ]; then
    echo "FAIL [$file]: kind count ($kind_count) != namespace '$expected_ns' count ($ns_count)"
    exit 1
  fi
  echo "PASS [$file]: $kind_count resources, all scoped to $expected_ns, 0 cluster-scoped"
}

audit_manifest "examples/manifests/user1.yaml" "robot-dev"
audit_manifest "examples/manifests/user2.yaml" "robot-dev"

check_multi_user_profile() {
  local name="$1"
  shift
  local tmp_out
  tmp_out=$(mktemp)
  echo "=== Checking multi-user profile: $name ==="
  helm template test-release charts/robot-infra -n robot-dev "$@" > "$tmp_out"

  local dep_count svc_count ing_count
  dep_count=$(grep -c '^kind: Deployment$' "$tmp_out" || true)
  svc_count=$(grep -c '^kind: Service$' "$tmp_out" || true)
  ing_count=$(grep -c '^kind: Ingress$' "$tmp_out" || true)
  if [ "$dep_count" -ne 2 ] || [ "$svc_count" -ne 2 ] || [ "$ing_count" -ne 2 ]; then
    echo "FAIL [$name]: expected Deployment=2, Service=2, Ingress=2; got Deployment=$dep_count, Service=$svc_count, Ingress=$ing_count"
    rm -f "$tmp_out"
    exit 1
  fi

  for pattern in \
    "name: test-release-robot-infra-user1-personal" \
    "storage: 100Gi" \
    "name: test-release-robot-infra-user1-containers" \
    "storage: 50Gi" \
    "name: test-release-robot-infra-user2-personal" \
    '"helm.sh/resource-policy": keep' \
    'app.kubernetes.io/user: "user1"' \
    'app.kubernetes.io/user: "user2"'; do
    if ! grep -qF "$pattern" "$tmp_out"; then
      echo "FAIL [$name]: missing expected pattern: $pattern"
      rm -f "$tmp_out"
      exit 1
    fi
  done

  for path_regex in \
    "path: .*/ssh$" \
    "path: .*/rdp$" \
    "path: /(user1)?$"; do
    if ! grep -qE "$path_regex" "$tmp_out"; then
      echo "FAIL [$name]: missing expected ingress path matching: $path_regex"
      rm -f "$tmp_out"
      exit 1
    fi
  done

  if grep -qE 'name: .*shared-isaac-sim-pvc' "$tmp_out"; then
    echo "FAIL [$name]: shared-isaac-sim-pvc PVC should not be recreated"
    rm -f "$tmp_out"
    exit 1
  fi

  rm -f "$tmp_out"
  echo "PASS [$name]: multi-user Deployment=2, Service=2, Ingress=2, PVCs, selectors, and Ingress paths verified"
}

check_multi_user_profile "multi-user-subdomain" \
  -f examples/users/user1.yaml \
  -f examples/users/user2.yaml
check_multi_user_profile "multi-user-subfolder" \
  --set ingress.routingMode=subfolder \
  -f examples/users/user1.yaml \
  -f examples/users/user2.yaml

check_hardened_multitenant_gpu() {
  local name="hardened-multitenant-gpu"
  local tmp_out
  tmp_out=$(mktemp)
  echo "=== Checking profile: $name ==="

  local extra_args=()
  if [ -f "examples/users/hardened-multitenant-gpu.yaml" ]; then
    extra_args+=(-f "examples/users/hardened-multitenant-gpu.yaml")
  fi
  extra_args+=(
    --set limitRange.enabled=true
    --set tenantQuota.enabled=true
    --set networkPolicy.enabled=true
    --set rootlessDocker.enabled=true
    --set rootlessDocker.ownershipInitContainer.enabled=true
  )

  helm template test-release "$CHART" --namespace "$NS" "${extra_args[@]}" > "$tmp_out"

  # 0 cluster-scoped resources
  if grep -qE '^kind: (ClusterRole|ClusterRoleBinding|Namespace|PersistentVolume|StorageClass|CustomResourceDefinition|Node|IngressClass)$' "$tmp_out"; then
    echo "FAIL [$name]: Found cluster-scoped resource!"
    rm -f "$tmp_out"
    exit 1
  fi

  # 100% metadata.namespace match
  local kind_count ns_count
  kind_count=$(grep -c '^kind:' "$tmp_out" || true)
  ns_count=$(grep -c "^  namespace: ${NS}$" "$tmp_out" || true)
  if [ "$kind_count" -eq 0 ] || [ "$kind_count" -ne "$ns_count" ]; then
    echo "FAIL [$name]: kind count ($kind_count) != namespace '$NS' count ($ns_count)"
    rm -f "$tmp_out"
    exit 1
  fi

  # Required hardened resources and fields
  for pattern in \
    "kind: LimitRange" \
    "kind: ResourceQuota" \
    "kind: NetworkPolicy" \
    "medium: Memory" \
    "nvidia.com/gpu:" \
    "automountServiceAccountToken: false" \
    "proxy-read-timeout"; do
    if ! grep -qF "$pattern" "$tmp_out"; then
      echo "FAIL [$name]: missing expected pattern: $pattern"
      rm -f "$tmp_out"
      exit 1
    fi
  done

  # Validate every NetworkPolicy ipBlock.except is a strict subnet of ipBlock.cidr
  if ! python3 - "$tmp_out" <<'PY'
import ipaddress
import sys
import yaml

with open(sys.argv[1], "r", encoding="utf-8") as f:
    docs = [d for d in yaml.safe_load_all(f) if d]

for doc in docs:
    if doc.get("kind") != "NetworkPolicy":
        continue
    spec = doc.get("spec", {})
    for direction in ("ingress", "egress"):
        for rule in spec.get(direction, []) or []:
            peers = rule.get("from", []) if direction == "ingress" else rule.get("to", [])
            for peer in peers or []:
                ip_block = peer.get("ipBlock")
                if not ip_block:
                    continue
                cidr = ipaddress.ip_network(ip_block["cidr"], strict=False)
                for exc in ip_block.get("except", []) or []:
                    exc_net = ipaddress.ip_network(exc, strict=False)
                    if not exc_net.subnet_of(cidr) or exc_net == cidr:
                        print(f"Invalid ipBlock.except {exc} for cidr {cidr}", file=sys.stderr)
                        sys.exit(1)
PY
  then
    echo "FAIL [$name]: NetworkPolicy ipBlock.except CIDR validation failed"
    rm -f "$tmp_out"
    exit 1
  fi

  rm -f "$tmp_out"
  echo "PASS [$name]: $kind_count resources, hardened multi-tenant GPU assertions & NetworkPolicy CIDRs verified"
}

check_hardened_multitenant_gpu

check_airgap_mig_gfx() {
  local val_file="examples/users/values-airgap-mig-gfx.yaml"
  if [ ! -f "$val_file" ]; then
    echo "SKIP [airgap-mig-gfx]: $val_file not found"
    return 0
  fi
  local name="airgap-mig-gfx"
  local tmp_out
  tmp_out=$(mktemp)
  echo "=== Checking profile: $name ==="
  helm template test-release "$CHART" --namespace "$NS" -f "$val_file" > "$tmp_out"

  if grep -qE '^kind: (ClusterRole|ClusterRoleBinding|Namespace|PersistentVolume|StorageClass|CustomResourceDefinition|Node|IngressClass)$' "$tmp_out"; then
    echo "FAIL [$name]: Found cluster-scoped resource!"
    rm -f "$tmp_out"
    exit 1
  fi

  local kind_count ns_count
  kind_count=$(grep -c '^kind:' "$tmp_out" || true)
  ns_count=$(grep -c "^  namespace: ${NS}$" "$tmp_out" || true)
  if [ "$kind_count" -eq 0 ] || [ "$kind_count" -ne "$ns_count" ]; then
    echo "FAIL [$name]: kind count ($kind_count) != namespace '$NS' count ($ns_count)"
    rm -f "$tmp_out"
    exit 1
  fi

  if grep -qF "/dev/net/tun" "$tmp_out"; then
    echo "FAIL [$name]: /dev/net/tun should be ABSENT"
    rm -f "$tmp_out"
    exit 1
  fi

  for pattern in \
    "automountServiceAccountToken: false" \
    "podman-rootless" \
    "Localhost" \
    "registries.conf" \
    "kind: ConfigMap" \
    "kind: Secret" \
    "kind: LimitRange" \
    "kind: ResourceQuota" \
    "kind: NetworkPolicy"; do
    if ! grep -qF "$pattern" "$tmp_out"; then
      echo "FAIL [$name]: missing expected pattern: $pattern"
      rm -f "$tmp_out"
      exit 1
    fi
  done

  if ! python3 - "$tmp_out" <<'PY'
import ipaddress
import sys
import yaml

with open(sys.argv[1], "r", encoding="utf-8") as f:
    docs = [d for d in yaml.safe_load_all(f) if d]

for doc in docs:
    kind = doc.get("kind")
    if kind == "Deployment":
        containers = doc.get("spec", {}).get("template", {}).get("spec", {}).get("containers", [])
        if len(containers) > 1:
            print(f"Deployment has {len(containers)} containers (expected <= 1, 0 sidecars)", file=sys.stderr)
            sys.exit(1)
        for c in containers:
            res = c.get("resources", {})
            req = res.get("requests", {})
            lim = res.get("limits", {})
            if not req or req != lim:
                print(f"Container {c.get('name')} not Guaranteed QoS: requests={req} limits={lim}", file=sys.stderr)
                sys.exit(1)
    elif kind == "NetworkPolicy":
        spec = doc.get("spec", {})
        for direction in ("ingress", "egress"):
            for rule in spec.get(direction, []) or []:
                peers = rule.get("from", []) if direction == "ingress" else rule.get("to", [])
                for peer in peers or []:
                    ip_block = peer.get("ipBlock")
                    if not ip_block:
                        continue
                    if direction == "egress" and ip_block.get("cidr") == "0.0.0.0/0" and not ip_block.get("except"):
                        print("Public 0.0.0.0/0 egress without except found", file=sys.stderr)
                        sys.exit(1)
                    cidr = ipaddress.ip_network(ip_block["cidr"], strict=False)
                    for exc in ip_block.get("except", []) or []:
                        exc_net = ipaddress.ip_network(exc, strict=False)
                        if not exc_net.subnet_of(cidr) or exc_net == cidr:
                            print(f"Invalid ipBlock.except {exc} for cidr {cidr}", file=sys.stderr)
                            sys.exit(1)
PY
  then
    echo "FAIL [$name]: Deployment/QoS/NetworkPolicy validation failed"
    rm -f "$tmp_out"
    exit 1
  fi

  rm -f "$tmp_out"
  echo "PASS [$name]: $kind_count resources, airgap/MIG/AppArmor/QoS/NetworkPolicy verified"
}

check_strict_unprivileged() {
  local val_file="examples/users/values-strict-unprivileged.yaml"
  if [ ! -f "$val_file" ]; then
    echo "SKIP [strict-unprivileged]: $val_file not found"
    return 0
  fi
  local name="strict-unprivileged"
  local tmp_out
  tmp_out=$(mktemp)
  echo "=== Checking profile: $name ==="
  helm template test-release "$CHART" --namespace "$NS" -f "$val_file" > "$tmp_out"

  if grep -qE '^kind: (ClusterRole|ClusterRoleBinding|Namespace|PersistentVolume|StorageClass|CustomResourceDefinition|Node|IngressClass)$' "$tmp_out"; then
    echo "FAIL [$name]: Found cluster-scoped resource!"
    rm -f "$tmp_out"
    exit 1
  fi

  local kind_count ns_count
  kind_count=$(grep -c '^kind:' "$tmp_out" || true)
  ns_count=$(grep -c "^  namespace: ${NS}$" "$tmp_out" || true)
  if [ "$kind_count" -eq 0 ] || [ "$kind_count" -ne "$ns_count" ]; then
    echo "FAIL [$name]: kind count ($kind_count) != namespace '$NS' count ($ns_count)"
    rm -f "$tmp_out"
    exit 1
  fi

  for forbidden in "/dev/net/tun" "containers-storage"; do
    if grep -qF "$forbidden" "$tmp_out"; then
      echo "FAIL [$name]: forbidden pattern found: $forbidden"
      rm -f "$tmp_out"
      exit 1
    fi
  done

  for pattern in \
    "automountServiceAccountToken: false" \
    "allowPrivilegeEscalation: false" \
    "RuntimeDefault" \
    "STRICT_UNPRIVILEGED" \
    "/etc/sudoers.d"; do
    if ! grep -qF "$pattern" "$tmp_out"; then
      echo "FAIL [$name]: missing expected pattern: $pattern"
      rm -f "$tmp_out"
      exit 1
    fi
  done

  if ! python3 - "$tmp_out" <<'PY'
import sys
import yaml

with open(sys.argv[1], "r", encoding="utf-8") as f:
    docs = [d for d in yaml.safe_load_all(f) if d]

for doc in docs:
    if doc.get("kind") == "Deployment":
        containers = doc.get("spec", {}).get("template", {}).get("spec", {}).get("containers", [])
        if len(containers) > 1:
            print(f"Deployment has {len(containers)} containers (expected <= 1, 0 sidecars)", file=sys.stderr)
            sys.exit(1)
PY
  then
    echo "FAIL [$name]: Deployment sidecar check failed"
    rm -f "$tmp_out"
    exit 1
  fi

  rm -f "$tmp_out"
  echo "PASS [$name]: $kind_count resources, strict-unprivileged assertions verified"
}

check_airgap_mig_gfx
check_strict_unprivileged

check_nfs_multitenant_and_guards() {
  local val_file="examples/users/values-nfs-multitenant.yaml"
  local name="nfs-multitenant"
  local tmp_out
  tmp_out=$(mktemp)
  echo "=== Checking profile: $name ==="
  helm template test-release "$CHART" --namespace "$NS" -f "$val_file" > "$tmp_out"

  for pattern in \
    "mountPath: /home/alice" \
    "mountPath: /home/bob" \
    "mountPath: /home/alice/.local/share/containers" \
    "mountPath: /home/bob/.local/share/containers" \
    'value: "websockets"' \
    "sizeLimit: 30Gi"; do
    if ! grep -qF "$pattern" "$tmp_out"; then
      echo "FAIL [$name]: missing expected pattern: $pattern"
      rm -f "$tmp_out"
      exit 1
    fi
  done

  if grep -qF "hostPort:" "$tmp_out"; then
    echo "FAIL [$name]: unexpected hostPort in websockets mode"
    rm -f "$tmp_out"
    exit 1
  fi
  rm -f "$tmp_out"
  echo "PASS [$name]: /home/<user> paths, emptyDir containers-storage, and 0 hostPort verified"

  echo "=== Checking guard: duplicate selkies.udpMuxPort ==="
  if helm template test-release "$CHART" --namespace "$NS" \
    --set users.alice.selkies.udpMuxPort=59000 \
    --set users.bob.selkies.udpMuxPort=59000 >/dev/null 2>&1; then
    echo "FAIL [udpMuxPort-guard]: expected helm template to reject duplicate udpMuxPort across users"
    exit 1
  fi
  echo "PASS [udpMuxPort-guard]: duplicate selkies.udpMuxPort rejected"
}

check_nfs_multitenant_and_guards

check_security_and_hardening_fixes() {
  echo "=== Checking security & hardening fixes ==="
  python3 - "$CHART" "$NS" "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" <<'PYEOF'
import base64, glob, os, re, subprocess, sys, tomllib, yaml

chart, ns, root_dir = sys.argv[1], sys.argv[2], sys.argv[3]

def render(*args):
    return subprocess.check_output(["helm", "template", "test-release", chart, "--namespace", ns, *args], text=True)

# 1. Glued --- check & 3. airgap-multitenant ConfigMap + tomllib docker.io check
airgap_out = render("-f", os.path.join(root_dir, "examples/users/values-airgap-mig-gfx.yaml"))
bad_sep = [(i, l) for i, l in enumerate(airgap_out.splitlines(), 1) if "---" in l and l != "---"]
assert not bad_sep, f"Glued --- lines found: {bad_sep}"
airgap_docs = [d for d in yaml.safe_load_all(airgap_out) if d is not None]
reg_cms = [d for d in airgap_docs if d.get("kind") == "ConfigMap" and d["metadata"]["name"].endswith("-registries")]
assert len(reg_cms) == 2, f"Expected 2 registries ConfigMaps, got {[c['metadata']['name'] for c in reg_cms]}"
for cm in reg_cms:
    parsed = tomllib.loads(cm["data"]["registries.conf"])
    docker_regs = [r for r in parsed.get("registry", []) if r.get("location") == "docker.io" or r.get("prefix") == "docker.io"]
    assert len(docker_regs) <= 1, f"Conflicting docker.io entries in {cm['metadata']['name']}: {docker_regs}"

# 2. Service.spec.selector & 4. alice/bob Secret username
for svc in [d for d in airgap_docs if d.get("kind") == "Service"]:
    sel = svc["spec"]["selector"]
    assert "app.kubernetes.io/instance" in sel and "app.kubernetes.io/name" in sel, f"Service selector too broad: {sel}"

secrets = {d["metadata"]["name"]: d for d in airgap_docs if d.get("kind") == "Secret"}
assert secrets["test-release-robot-infra-alice-auth"]["stringData"]["username"] == "alice"
assert secrets["test-release-robot-infra-bob-auth"]["stringData"]["username"] == "bob"

# 5. strictUnprivileged + xrdp.enabled=true conflict
strict_out = render("--set", "security.strictUnprivileged=true", "--set", "xrdp.enabled=true")
strict_docs = [d for d in yaml.safe_load_all(strict_out) if d is not None]
for svc in [d for d in strict_docs if d.get("kind") == "Service"]:
    ports = [p["name"] for p in svc["spec"]["ports"]]
    assert "xrdp-ws" not in ports, f"xrdp-ws port should be disabled under strictUnprivileged: {ports}"

# 6. idleReclaim.enabled=true + podAnnotations
ir_out = render("--set", "idleReclaim.enabled=true", "--set", "podAnnotations.foo=bar")
ir_docs = [d for d in yaml.safe_load_all(ir_out) if d is not None]
ir_kinds = {d.get("kind") for d in ir_docs}
for k in ("ServiceAccount", "Role", "RoleBinding", "ConfigMap", "CronJob"):
    assert k in ir_kinds, f"Missing {k} when idleReclaim.enabled=true"
for dep in [d for d in ir_docs if d.get("kind") == "Deployment"]:
    tpl = dep["spec"]["template"]
    assert tpl["metadata"]["annotations"]["foo"] == "bar"
    assert tpl["spec"]["automountServiceAccountToken"] is False

# 7. Base64-decoded BEGIN .* PRIVATE KEY scan on examples/manifests/*.yaml
pat = re.compile(r"BEGIN .* PRIVATE KEY")
for mpath in sorted(glob.glob(os.path.join(root_dir, "examples/manifests/*.yaml"))):
    raw = open(mpath, "r", encoding="utf-8").read()
    assert not pat.search(raw), f"Raw private key in {mpath}"
    for doc in yaml.safe_load_all(raw):
        if isinstance(doc, dict) and doc.get("kind") == "Secret":
            for k, v in (doc.get("data") or {}).items():
                if isinstance(v, str):
                    dec = base64.b64decode(v).decode("utf-8", errors="ignore")
                    assert not pat.search(dec), f"Base64 private key in {mpath} ({doc['metadata']['name']}/{k})"

print("PASS [security-hardening]: all 7 security & hardening assertions verified")
PYEOF
}

check_security_and_hardening_fixes

echo "All Helm scope checks passed!"
