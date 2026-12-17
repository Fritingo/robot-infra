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
  python3 - "${out_file}" <<'PYEOF'
import base64, re, sys, yaml

path = sys.argv[1]
raw = open(path, "r", encoding="utf-8").read()
pat = re.compile(r"BEGIN .* PRIVATE KEY")
if pat.search(raw):
    print(f"ERROR: raw private key found in {path}", file=sys.stderr)
    sys.exit(1)
for doc in yaml.safe_load_all(raw):
    if not isinstance(doc, dict) or doc.get("kind") != "Secret":
        continue
    for k, v in (doc.get("data") or {}).items():
        if isinstance(v, str):
            try:
                decoded = base64.b64decode(v).decode("utf-8", errors="ignore")
            except Exception:
                continue
            if pat.search(decoded):
                print(f"ERROR: base64-encoded private key found in {path} (Secret/{doc['metadata']['name']} key={k})", file=sys.stderr)
                sys.exit(1)
PYEOF
  echo "Rendered ${out_file} (namespace=${NAMESPACE})"
done
