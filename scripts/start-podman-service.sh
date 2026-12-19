#!/usr/bin/env bash
set -euo pipefail

if [ "${PODMAN_SOCKET_ENABLED:-true}" != "true" ]; then
  echo "[start-podman-service] PODMAN_SOCKET_ENABLED=${PODMAN_SOCKET_ENABLED}; skipping podman system service." >&2
  exit 0
fi

if ! unshare -U true 2>/dev/null; then
  echo "[start-podman-service] User namespaces unavailable (unshare -U failed); skipping podman system service." >&2
  exit 0
fi

PODMAN_RUN_DIR="/run/user/1000"
if [ ! -d "${PODMAN_RUN_DIR}/containers" ]; then
  mkdir -p "${PODMAN_RUN_DIR}/containers" 2>/dev/null || sudo-root /usr/bin/mkdir -p "${PODMAN_RUN_DIR}/containers"
fi
if [ "$(stat -c '%u' "${PODMAN_RUN_DIR}" 2>/dev/null || echo 0)" != "1000" ]; then
  sudo-root /usr/bin/chown -R 1000:1000 "${PODMAN_RUN_DIR}"
fi
chmod 0700 "${PODMAN_RUN_DIR}" 2>/dev/null || sudo-root /usr/bin/chmod 0700 "${PODMAN_RUN_DIR}"

SOCK_PATH="${PODMAN_SOCKET_PATH:-${PODMAN_RUN_DIR}/podman.sock}"
rm -f "${SOCK_PATH}"
if [ -d "${PODMAN_RUN_DIR}/libpod/tmp" ]; then
  rm -f "${PODMAN_RUN_DIR}"/libpod/tmp/*.lock 2>/dev/null || true
fi

PODMAN_GLOBAL_ARGS=()
_sdir="${HOME:-/home/dev}/.local/share/containers"
mkdir -p "${_sdir}/storage" 2>/dev/null || true

# Auto-migrate legacy v2.x Podman SQLite db.sql (/home/ubuntu -> /home/dev) when no containers/pods exist
_db_sql="${_sdir}/storage/db.sql"
if [ -f "${_db_sql}" ] && command -v python3 >/dev/null 2>&1; then
  if ! python3 - "${_db_sql}" "${_sdir}/storage" "${PODMAN_RUN_DIR}" <<'PY'
import os, shutil, sqlite3, sys

db_path, target_root, target_run_base = sys.argv[1], sys.argv[2], sys.argv[3]
target_static = f"{target_root}/libpod"
target_vol = f"{target_root}/volumes"
target_run = f"{target_run_base}/containers"
target_tmp = f"{target_run_base}/libpod/tmp"

try:
    con = sqlite3.connect(db_path)
    row = con.execute(
        "SELECT StaticDir, GraphRoot, VolumeDir, RunRoot, TmpDir FROM DBConfig WHERE ID=1"
    ).fetchone()
    if not row:
        con.close()
        sys.exit(0)
    static_dir, graph_root, vol_dir, run_root, tmp_dir = row
    if (
        static_dir == target_static
        and graph_root == target_root
        and vol_dir == target_vol
        and run_root == target_run
        and tmp_dir == target_tmp
    ):
        con.close()
        sys.exit(0)

    c_cnt = con.execute("SELECT COUNT(*) FROM ContainerConfig").fetchone()[0]
    p_cnt = con.execute("SELECT COUNT(*) FROM PodConfig").fetchone()[0]
    if c_cnt > 0 or p_cnt > 0:
        sys.stderr.write(
            f"[start-podman-service] ERROR: Podman db.sql graphroot mismatch "
            f"(db={graph_root} != target={target_root}) with {c_cnt} containers / {p_cnt} pods; "
            f"manual migration or fresh emptyDir required.\n"
        )
        con.close()
        sys.exit(2)

    bak = f"{db_path}.pre-v3-migrate.bak"
    if not os.path.exists(bak):
        shutil.copy2(db_path, bak)
    con.execute(
        "UPDATE DBConfig SET StaticDir=?, GraphRoot=?, VolumeDir=?, RunRoot=?, TmpDir=? WHERE ID=1",
        (target_static, target_root, target_vol, target_run, target_tmp),
    )
    con.commit()
    con.close()
    sys.stderr.write(
        f"[start-podman-service] Migrated legacy Podman db.sql DBConfig "
        f"({graph_root} -> {target_root}; backup={bak}).\n"
    )
except Exception as exc:
    sys.stderr.write(f"[start-podman-service] WARNING: db.sql check skipped ({exc}).\n")
PY
  then
    # Avoid tight supervisor crash-restart loop (startsecs=0) on unmigratable DB mismatch
    sleep 5
    exit 1
  fi
fi
unset _db_sql

if [ -z "${CONTAINERS_STORAGE_CONF:-}" ]; then
  _fstype="$(stat -L -f -c '%T' "${_sdir}" 2>/dev/null || true)"
  if [ "${_fstype}" = "overlayfs" ] && [ ! -c /dev/fuse ]; then
    PODMAN_GLOBAL_ARGS+=(--storage-driver=vfs --storage-opt vfs.ignore_chown_errors=true)
    echo "[start-podman-service] ${_sdir} is on overlayfs without /dev/fuse; using vfs storage driver." >&2
  fi
  unset _fstype
fi
unset _sdir

if [ ! -c /dev/net/tun ] && [ -z "${CONTAINERS_CONF_OVERRIDE:-}" ]; then
  _hostnet_conf="${PODMAN_RUN_DIR}/containers-hostnet.conf"
  printf '[containers]\nnetns = "host"\n' > "${_hostnet_conf}"
  export CONTAINERS_CONF_OVERRIDE="${_hostnet_conf}"
  echo "[start-podman-service] /dev/net/tun unavailable; setting CONTAINERS_CONF_OVERRIDE=${_hostnet_conf} (netns=host)." >&2
  unset _hostnet_conf
fi

export XDG_RUNTIME_DIR="${PODMAN_RUN_DIR}"
exec /usr/bin/podman "${PODMAN_GLOBAL_ARGS[@]}" system service --time=0 "unix://${SOCK_PATH}"
