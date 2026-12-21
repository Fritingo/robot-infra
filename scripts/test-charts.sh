#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLAT="${ROOT_DIR}/charts/robot-platform"
WORK="${ROOT_DIR}/charts/robot-workspace"
TMP="$(mktemp -d -t robot-chart-tests-XXXXXX)"
trap 'rm -rf "${TMP}"' EXIT

PASS=0
fail_test() {
  echo "[FAIL] $1" >&2
  exit 1
}
pass_test() {
  PASS=$((PASS + 1))
  echo "[PASS] $1"
}
expect_fail() {
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then
    fail_test "${label} (expected non-zero exit)"
  else
    pass_test "${label}"
  fi
}

# 1. helm lint
helm lint "${PLAT}" "${WORK}" >/dev/null || fail_test "1. helm lint"
pass_test "1. helm lint (both charts)"

# 2. robot-platform: sharedStorage.isaacSim.enabled=true
helm template robot-platform "${PLAT}" -n robot-team-a \
  --set sharedStorage.isaacSim.enabled=true > "${TMP}/plat-isaac.yaml"
grep -q "name: isaac-sim-rox" "${TMP}/plat-isaac.yaml" || fail_test "2. isaac-sim-rox PVC missing"
pass_test "2. robot-platform sharedStorage.isaacSim.enabled=true"

# 3. robot-platform: extraEgress, cidr except, ports, extraHard
cat > "${TMP}/plat-extra.yaml" <<'EOF'
networkPolicy:
  ingressClientCidrs:
    - cidr: "10.0.0.0/8"
      except:
        - "10.99.0.0/16"
  ports:
    selkies: 8081
  extraEgress:
    - name: internal-gitlab
      cidrs:
        - "10.102.0.0/16"
      ports:
        - protocol: TCP
          port: 443
resourceQuota:
  extraHard:
    configmaps: "20"
EOF
helm template robot-platform "${PLAT}" -n robot-team-a -f "${TMP}/plat-extra.yaml" > "${TMP}/plat-extra-out.yaml"
grep -q "10.99.0.0/16" "${TMP}/plat-extra-out.yaml" || fail_test "3. cidr except missing"
grep -q "10.102.0.0/16" "${TMP}/plat-extra-out.yaml" || fail_test "3. extraEgress missing"
grep -q "port: 8081" "${TMP}/plat-extra-out.yaml" || fail_test "3. networkPolicy.ports override missing"
grep -q 'configmaps: "20"' "${TMP}/plat-extra-out.yaml" || fail_test "3. resourceQuota.extraHard missing"
pass_test "3. robot-platform extraEgress / except / ports / extraHard"

# 4. robot-workspace: isaacSimEnabled, publicIpOverride, MIG resourceName, extraEnv, annotations, startupProbe
cat > "${TMP}/work-extra.yaml" <<'EOF'
tenant:
  user: alice
selkies:
  udpMuxPort: 59001
  publicIpOverride: "10.20.30.40"
gpu:
  resourceName: nvidia.com/mig-1g.10gb
  count: 1
storage:
  sharedRox:
    isaacSimEnabled: true
extraEnv:
  - name: ROS_FASTDDS_PROFILE
    value: shm
podAnnotations:
  custom.io/owner: alice
ingress:
  annotations:
    nginx.ingress.kubernetes.io/proxy-read-timeout: "7200"
EOF
helm template alice "${WORK}" -n robot-team-a -f "${TMP}/work-extra.yaml" > "${TMP}/work-extra-out.yaml"
grep -q "mountPath: /opt/isaac-sim" "${TMP}/work-extra-out.yaml" || fail_test "4. /opt/isaac-sim mount missing"
grep -q "10.20.30.40" "${TMP}/work-extra-out.yaml" || fail_test "4. publicIpOverride missing"
grep -q "nvidia.com/mig-1g.10gb: 1" "${TMP}/work-extra-out.yaml" || fail_test "4. MIG resourceName missing"
grep -q "ROS_FASTDDS_PROFILE" "${TMP}/work-extra-out.yaml" || fail_test "4. extraEnv missing"
grep -q "custom.io/owner: alice" "${TMP}/work-extra-out.yaml" || fail_test "4. podAnnotations missing"
grep -q "startupProbe:" "${TMP}/work-extra-out.yaml" || fail_test "4. startupProbe missing"
pass_test "4. robot-workspace isaacSim / publicIpOverride / MIG / extraEnv / annotations / startupProbe"

# 5. render-fleet.sh with per-user override + --rollout-registry-checksum
mkdir -p "${TMP}/overrides"
cat > "${TMP}/overrides/alice.yaml" <<'EOF'
extraEnv:
  - name: ALICE_CUSTOM_FLAG
    value: "1"
EOF
"${ROOT_DIR}/scripts/render-fleet.sh" \
  --deploy-dir "${TMP}/deploy-ov" \
  --overrides-dir "${TMP}/overrides" \
  --rollout-registry-checksum >/dev/null
grep -q "ALICE_CUSTOM_FLAG" "${TMP}/deploy-ov/00-robot-team-a/10-alice.yaml" || fail_test "5. alice override missing"
! grep -q "ALICE_CUSTOM_FLAG" "${TMP}/deploy-ov/00-robot-team-a/10-bob.yaml" || fail_test "5. alice override leaked to bob"
grep -q "checksum/registries-conf:" "${TMP}/deploy-ov/00-robot-team-a/10-alice.yaml" || fail_test "5. alice checksum missing"
grep -q "checksum/registries-conf:" "${TMP}/deploy-ov/00-robot-team-a/10-bob.yaml" || fail_test "5. bob checksum missing"
"${ROOT_DIR}/scripts/verify-deploy.sh" --deploy-dir "${TMP}/deploy-ov" --skip-helm-lint >/dev/null || fail_test "5. verify-deploy failed"
pass_test "5. render-fleet.sh per-user override + --rollout-registry-checksum + verify-deploy"

# 6. render-fleet.sh 10-column v1 CSV backward compatibility
cat > "${TMP}/tenants-v1.csv" <<'EOF'
user,team,gpu_count,cpu_req,cpu_lim,mem_req,mem_lim,nas_gi,udp_port,selkies_mode
alice,robot-team-a,1,2,8,8Gi,24Gi,40,59001,webrtc
EOF
"${ROOT_DIR}/scripts/render-fleet.sh" --tenants-file "${TMP}/tenants-v1.csv" --deploy-dir "${TMP}/deploy-v1" >/dev/null
grep -q "storage: 60Gi" "${TMP}/deploy-v1/00-robot-team-a/10-alice.yaml" || fail_test "6. v1 CSV default 60Gi missing"
pass_test "6. render-fleet.sh 10-column v1 CSV backward compatibility"

# 7–13. Negative guards (template fail + values.schema.json)
expect_fail "7. reject storage.containers.storageClassName=nas-nfs" \
  helm template alice "${WORK}" -n robot-team-a --set storage.containers.storageClassName=nas-nfs
expect_fail "8. reject storage.containers.accessMode=ReadWriteMany" \
  helm template alice "${WORK}" -n robot-team-a --set storage.containers.accessMode=ReadWriteMany
expect_fail "9. reject storage.containers.type=invalid" \
  helm template alice "${WORK}" -n robot-team-a --set storage.containers.type=invalid
expect_fail "10. reject unknown typo key selkies.basicAuth=true" \
  helm template alice "${WORK}" -n robot-team-a --set selkies.basicAuth=true
expect_fail "11. reject containerSecurityContext.privileged=true" \
  helm template alice "${WORK}" -n robot-team-a --set containerSecurityContext.privileged=true
expect_fail "12. reject selkies.enableHttps=true" \
  helm template alice "${WORK}" -n robot-team-a --set selkies.enableHttps=true
expect_fail "13. reject unknown robot-platform key registry.badKey=1" \
  helm template robot-platform "${PLAT}" -n robot-team-a --set registry.badKey=1

echo "=== ALL ${PASS}/13 HELM CHART TESTS PASSED ==="
