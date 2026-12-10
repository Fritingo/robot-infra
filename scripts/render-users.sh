#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NAMESPACE="${1:-robot-dev}"
CHART_DIR="${ROOT_DIR}/charts/robot-infra"
USERS_DIR="${ROOT_DIR}/examples/users"
MANIFESTS_DIR="${ROOT_DIR}/examples/manifests"

mkdir -p "${MANIFESTS_DIR}"

for values_file in "${USERS_DIR}"/*.yaml; do
  [ -e "${values_file}" ] || continue
  user_name="$(basename "${values_file}" .yaml)"
  out_file="${MANIFESTS_DIR}/${user_name}.yaml"
  helm template "robot-infra" "${CHART_DIR}" \
    --namespace "${NAMESPACE}" \
    -f "${values_file}" > "${out_file}"
  echo "Rendered ${out_file} (namespace=${NAMESPACE})"
done
