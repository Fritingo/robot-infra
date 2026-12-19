#!/usr/bin/env bash
set -euxo pipefail

SELKIES_VERSION="${1:-2.3.0}"
OUT_DIR="${2:-/opt/selkies/web-patched}"
SRC_DIR="/tmp/selkies-web-src"

cleanup() {
  rm -rf "${SRC_DIR}"
}
trap cleanup EXIT

rm -rf "${SRC_DIR}"
git clone --depth=1 --branch "${SELKIES_VERSION}" https://github.com/selkies-project/selkies.git "${SRC_DIR}"

python3 /tmp/patch-selkies-web-input.py "${SRC_DIR}/web/selkies-web-core/lib/input.ts"

# Newer TypeScript lib.dom types reject the string-typed keyboardLock getter (TS2322); widen it.
sed -i 's/get keyboardLock(): string {/get keyboardLock(): any {/' "${SRC_DIR}/web/selkies-web-core/lib/input.ts"

pushd "${SRC_DIR}/web/selkies-web-core"
npm install --no-audit --no-fund
npm run build
popd

pushd "${SRC_DIR}/web/selkies-dashboard"
npm install --no-audit --no-fund
npm run build
popd

rm -rf "${OUT_DIR}"
mkdir -p "${OUT_DIR}"
cp -a "${SRC_DIR}/web/selkies-dashboard/dist/." "${OUT_DIR}/"
chmod -R a+rX "${OUT_DIR}"

test -f "${OUT_DIR}/index.html"
grep -rq "_keyLastActivity" "${OUT_DIR}"
grep -rq "document.hasFocus" "${OUT_DIR}"

npm cache clean --force || true
rm -rf "${SRC_DIR}"
