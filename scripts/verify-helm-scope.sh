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

echo "All Helm scope checks passed!"
