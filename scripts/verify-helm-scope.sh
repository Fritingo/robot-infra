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

echo "All Helm scope checks passed!"
