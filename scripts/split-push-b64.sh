#!/usr/bin/env bash
set -euo pipefail

NO_PUSH=false
POSITIONAL=()

while [ "$#" -gt 0 ]; do
  case "$1" in
    --no-push)
      NO_PUSH=true
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--no-push] <source_image> <target_repo> <tag_prefix> [chunk_size=800M]"
      exit 0
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

if [ "${#POSITIONAL[@]}" -lt 3 ] || [ "${#POSITIONAL[@]}" -gt 4 ]; then
  echo "Usage: $0 [--no-push] <source_image> <target_repo> <tag_prefix> [chunk_size=800M]" >&2
  exit 1
fi

SOURCE_IMAGE="${POSITIONAL[0]}"
TARGET_REPO="${POSITIONAL[1]}"
TAG_PREFIX="${POSITIONAL[2]}"
CHUNK_SIZE="${POSITIONAL[3]:-800M}"

WORKDIR="$(mktemp -d)"
trap 'rm -rf "${WORKDIR}"' EXIT

TAR_PATH="${WORKDIR}/image.tar"
docker save "${SOURCE_IMAGE}" -o "${TAR_PATH}"
TAR_SHA256="$(sha256sum "${TAR_PATH}" | awk '{print $1}')"
echo "Full docker save tar SHA256: ${TAR_SHA256}"

split -b "${CHUNK_SIZE}" -d -a 2 "${TAR_PATH}" "${WORKDIR}/chunk_"
rm -f "${TAR_PATH}"

TAGS=()
CHUNK_COUNT=0
BUILD_CTX="${WORKDIR}/ctx"
for CHUNK_FILE in "${WORKDIR}"/chunk_*; do
  SUFFIX="${CHUNK_FILE##*chunk_}"
  B64_NAME="${TAG_PREFIX}${SUFFIX}.b64"
  rm -rf "${BUILD_CTX}"
  mkdir -p "${BUILD_CTX}"
  base64 "${CHUNK_FILE}" > "${BUILD_CTX}/${B64_NAME}"
  rm -f "${CHUNK_FILE}"

  cat <<EOF > "${BUILD_CTX}/Dockerfile"
FROM busybox:1.38-musl
COPY ${B64_NAME} /opt/data/${B64_NAME}
EOF

  TAG="${TARGET_REPO}:${TAG_PREFIX}${SUFFIX}"
  docker build --platform linux/amd64 --provenance=false --sbom=false -t "${TAG}" -f "${BUILD_CTX}/Dockerfile" "${BUILD_CTX}"
  if [ "${NO_PUSH}" = false ]; then
    docker push "${TAG}"
  fi

  rm -rf "${BUILD_CTX}"
  TAGS+=("${TAG}")
  CHUNK_COUNT=$((CHUNK_COUNT + 1))
done

echo "Chunk count: ${CHUNK_COUNT}"
echo "Tags:"
for TAG in "${TAGS[@]}"; do
  echo "  ${TAG}"
done
