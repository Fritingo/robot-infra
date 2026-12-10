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

echo "All Helm scope checks passed!"
