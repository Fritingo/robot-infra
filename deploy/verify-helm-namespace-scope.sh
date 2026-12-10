#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# verify-helm-namespace-scope.sh
# 稽核全部 Helm Charts（robotics-infra / selkies-user / coturn-infra）：
#   1. 0 個 Cluster-Scoped 資源（絕不修改叢集全域設定）
#   2. 100% 資源的 metadata.namespace 皆嚴格等於指定 Namespace
# ==============================================================================

TEST_NS="${1:-ns-audit-test}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

audit_chart() {
  local name="$1"
  shift
  local rendered
  rendered="$(helm template "$@")"

  RENDERED_YAML="$rendered" python3 - "$name" "$TEST_NS" <<'PY'
import os, sys, re

chart_name = sys.argv[1]
expected_ns = sys.argv[2]
raw = os.environ["RENDERED_YAML"]

CLUSTER_SCOPED_KINDS = {
    "Namespace",
    "ClusterRole",
    "ClusterRoleBinding",
    "StorageClass",
    "IngressClass",
    "CustomResourceDefinition",
    "PersistentVolume",
    "ValidatingWebhookConfiguration",
    "MutatingWebhookConfiguration",
    "PriorityClass",
    "RuntimeClass",
    "ClusterPolicy",
}

docs = [d for d in re.split(r"(?m)^---\s*$", raw) if d.strip()]
kinds = []
errors = []

for idx, doc in enumerate(docs, 1):
    # Remove comment-only lines
    lines = [ln for ln in doc.splitlines() if not ln.strip().startswith("#") and ln.strip()]
    if not lines:
        continue
    kind_m = re.search(r"(?m)^kind:\s*(\S+)", doc)
    if not kind_m:
        continue
    kind = kind_m.group(1).strip('"\'')
    kinds.append(kind)
    if kind in CLUSTER_SCOPED_KINDS:
        errors.append(f"[{chart_name}] doc #{idx}: 偵測到禁止的 Cluster-Scoped 資源 kind={kind}")
        continue

    ns_m = re.search(r"(?ms)^metadata:\s*\n(?:[ \t]+[^\n]*\n)*?[ \t]+namespace:\s*([^\s#]+)", doc)
    if not ns_m:
        errors.append(f"[{chart_name}] doc #{idx} (kind={kind}): 缺少 metadata.namespace")
    else:
        ns_val = ns_m.group(1).strip('"\'')
        if ns_val != expected_ns:
            errors.append(f"[{chart_name}] doc #{idx} (kind={kind}): namespace={ns_val} != {expected_ns}")

if errors:
    for e in errors:
        print(f"ERROR: {e}", file=sys.stderr)
    sys.exit(1)

print(f"[OK] {chart_name}: 共 {len(kinds)} 個資源，0 個 Cluster-Scoped，100% 鎖定 namespace={expected_ns}")
print(f"     Kinds: {', '.join(kinds)}")
PY
}

cd "$REPO_ROOT"

audit_chart "charts/robotics-infra (全功能開啟)" \
  audit-infra ./charts/robotics-infra -n "$TEST_NS" \
  --set networkPolicy.enabled=true \
  --set resourceQuota.enabled=true \
  --set coturn.enabled=true \
  --set rosZenohHub.enabled=true \
  --set rosZenohHub.ingress.enabled=true \
  --set monitoring.serviceMonitor.enabled=true \
  --set monitoring.prometheusRule.enabled=true \
  --set monitoring.grafanaDashboard.enabled=true

audit_chart "charts/selkies-user (selkies GPU + podman + monitoring)" \
  audit-user-selkies-gpu ./charts/selkies-user -n "$TEST_NS" \
  -f deploy/shared-defaults.yaml -f deploy/flavors/selkies.yaml -f deploy/users/dio.yaml \
  --set podman.enabled=true --set monitoring.enabled=true

audit_chart "charts/selkies-user (selkies CPU + websockets + subfolder)" \
  audit-user-selkies-cpu-ws ./charts/selkies-user -n "$TEST_NS" \
  -f deploy/shared-defaults.yaml -f deploy/flavors/selkies.yaml -f deploy/users/dio.yaml \
  --set gpu.enabled=false --set transport.mode=websockets --set ingress.routingMode=subfolder

audit_chart "charts/selkies-user (selkies Coturn)" \
  audit-user-selkies-coturn ./charts/selkies-user -n "$TEST_NS" \
  -f deploy/shared-defaults.yaml -f deploy/flavors/selkies.yaml -f deploy/users/dio.yaml \
  --set transport.mode=webrtc-coturn

audit_chart "charts/selkies-user (egl GPU + monitoring)" \
  audit-user-egl-gpu ./charts/selkies-user -n "$TEST_NS" \
  -f deploy/shared-defaults.yaml -f deploy/flavors/egl.yaml -f deploy/users/dio.yaml \
  --set monitoring.enabled=true

audit_chart "charts/selkies-user (egl CPU + Coturn)" \
  audit-user-egl-cpu-coturn ./charts/selkies-user -n "$TEST_NS" \
  -f deploy/shared-defaults.yaml -f deploy/flavors/egl.yaml -f deploy/users/dio.yaml \
  --set gpu.enabled=false --set transport.mode=webrtc-coturn

audit_chart "charts/selkies-user (selkies GPU + cross-pod rosBridge)" \
  audit-user-selkies-ros-bridge ./charts/selkies-user -n "$TEST_NS" \
  -f deploy/shared-defaults.yaml -f deploy/flavors/selkies.yaml -f deploy/users/dio.yaml \
  --set rosBridge.enabled=true --set rosBridge.hubAutoConnect=true --set rosBridge.hubWssUrl=wss://zenoh.selkies.local/zenoh

audit_chart "charts/selkies-user (selkies GPU + XRDP)" \
  audit-user-selkies-xrdp ./charts/selkies-user -n "$TEST_NS" \
  -f deploy/shared-defaults.yaml -f deploy/flavors/selkies.yaml -f deploy/users/dio.yaml \
  --set xrdp.enabled=true

audit_chart "charts/coturn-infra" \
  audit-coturn ./charts/coturn-infra -n "$TEST_NS"

echo "[PASS] 全部 Helm Charts 嚴格通過單一 Namespace (${TEST_NS}) 隔離稽核！"
