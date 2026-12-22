# `robot-infra` v3.0.0 Ecosystem Live Verification & Improvement Report

**Date:** 2026-12-19  
**Unified Ecosystem Versions:** `robot-infra` **v3.0.0** · `robot-skill` **v3.3.0** · `robot-curobo` **v1.2.0**  
**Tested Container Image:** `docker.io/fritingo/robot-infra:v3.0.0` (`cf2e7d1ee156`, 8.53 GB)  
**Host GPU / Driver:** NVIDIA GeForce RTX 4070 Ti SUPER (16 GB VRAM / `16376 MiB`, `sm_89`) · Driver `595.112.07`

---

## 1. Test Environment & Kubernetes Cluster Status (Honest Scope Record)

### 1.1 Live Kubernetes Cluster Inspection (Read-Only)
- **Live Kubernetes API Status:** **NOT REACHABLE** during this verification run.
  - Host interface `enp10s0` currently holds DHCP IP `192.168.1.112/24`, whereas `kubectl` (`~/.kube/config`) and `kubelet.conf` target `https://192.168.1.108:6443`.
  - `kubelet.service` and `containerd.service` are `active (running)` (`127.0.0.1:10257`, `127.0.0.1:10259`, and `*:10250` listening), but static pod `etcd-dio-x870-pro-rs` is in `CrashLoopBackOff` and API port `6443` is not listening (`dial tcp 192.168.1.108:6443: connect: connection refused`).
  - Host networking and `kubeadm` configuration were intentionally **not** modified.
- **What Was NOT Run on a Live K8s Control Plane:** Live `kubectl apply`, live cluster `NetworkPolicy` pod-to-pod packet blocking, and live `scripts/test-pvc-recovery.sh` Pod-kill recovery were **not executed** against an active K8s API server. All Kubernetes manifest, RBAC, `NetworkPolicy`, `ResourceQuota`, Air-Gap registry, and B3 + NAS mount constraints were audited offline via `helm lint`, `scripts/render-fleet.sh`, and `scripts/verify-deploy.sh`.

### 1.2 Full Kubernetes-Equivalent GPU Container Runtime Execution
To verify every container-level v3.0 guarantee on real GPU hardware, `docker.io/fritingo/robot-infra:v3.0.0` was launched mirroring `deploy/00-robot-team-a/10-alice.yaml`:
- **Security & Account:** `--user 1000:1000` (fixed `dev` / `/home/dev`), `--cap-drop ALL --cap-add SETUID,SETGID,CHOWN,DAC_OVERRIDE,FOWNER,AUDIT_WRITE`, `--security-opt seccomp=charts/robot-workspace/files/podman-rootless-seccomp.json --security-opt apparmor=unconfined`, no `/dev/net/tun`, `SELKIES_ENABLE_HTTPS=false`.
- **GPU & Memory Mounts:** `--gpus all`, `-e NVIDIA_DRIVER_CAPABILITIES=all`, `--shm-size=4g`, tmpfs `/run/user/1000` (`1Gi`).
- **B3 + NAS 7-Mount Simulation:** persistent `/home/dev`, read-only `/opt/isaac-assets:ro`, `/opt/isaac-sim:ro`, `/opt/robot-skills:ro`, fresh B3 `emptyDir` `/home/dev/.local/share/containers` (with read-only `additionalimagestores` backed by intact `robot-podman-storage`), `/home/dev/.cache`, and `/tmp`.

---

## 2. Exact Gate & Live Verification Results

### 2.1 `robot-infra` v3.0.0 Offline Fleet & Live Runtime Gates

| Scope | Verification Command / Scenario | Result | Key Evidence |
| :--- | :--- | :---: | :--- |
| **Shell Syntax** | `bash -n scripts/*.sh scripts/mig-podman scripts/launch-isaac-sim scripts/podman-prune-safe config/99-robotics-env.sh` | **PASS** | Exit 0 across all scripts and profile hooks |
| **Dual Helm Charts** | `helm lint charts/robot-platform charts/robot-workspace` | **PASS** | `2 chart(s) linted, 0 chart(s) failed` |
| **Offline Fleet CI Gate** | `./scripts/render-fleet.sh && ./scripts/verify-deploy.sh` | **PASS** | `15` rendered files / `70` resources; 0 Cluster-Scoped, 0 RBAC, 0 empty `podSelector: {}`, quotas & 7 B3+NAS mounts verified |
| **Live 3-Gate Smoke Test** | `smoke-test-tenant.sh --expect-no-tun` (`SMOKE_ROS_IMAGE=ros:jazzy-ros-base`) | **PASS** | **PASS: 48 \| FAIL: 0 \| SKIP: 0** (Preflight 1–9, Gate A, Gate B, Gate C all green) |
| **Custom Port + Air-Gap + SHM** | `SSH_PORT=2225 SSH_WS_PORT=2226 ROS_FASTDDS_PROFILE=shm` + `robot-registries-conf` + `smoke-test-tenant.sh --cpu-only --no-rootless --expect-no-tun --check-airgap` | **PASS** | **PASS: 35 \| FAIL: 0 \| SKIP: 2** (`2225`/`2226` listening, `FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-shm.xml`, Air-Gap TOML PASS) |
| **Live Feature Probes** | `launch-isaac-sim --headless` (`ISAAC_DRY_RUN=1`), `mig-podman`, `tenant-gpu-status`, `ssh-keyscan` | **PASS** | Default `/home/dev/.isaac-sim-6.2/cache` & `ISAAC_CACHE_ROOT=/home/dev/.local/isaac_cache` verified; `mig-podman` multi-arch `x86_64-linux-gnu`, `XAUTHORITY` auto-discovery (`/run/user/1000/selkies-session-*/Xauthority` → `/tmp/.mig-podman.xauth`), forced `/etc/ros/fastdds-localhost.xml` even under outer `ROS_FASTDDS_PROFILE=shm`; `tenant-gpu-status` JSON (`active_isaac_procs: 0`, `gpu_mem_total_mib: 16376`); `ssh-keyscan -p 2222` returned RSA + Ed25519 keys |
| **Live K8s Control Plane** | `kubectl apply` / live `NetworkPolicy` / `test-pvc-recovery.sh` | **NOT RUN** | Control plane `192.168.1.108:6443` refused connection (`etcd` CrashLoopBackOff after host DHCP IP change to `192.168.1.112`) |

#### Live 3-Gate Breakdown (`smoke-test-tenant.sh --expect-no-tun`)
- **Preflight (1–9):** Fixed `dev` UID `1000` `/home/dev`, zero K8s SA token, `SELKIES_ENABLE_INTERPOSERS=false`, FastDDS `localhost` & `shm` profile switch, zero static `/etc/xrdp/{key,cert}.pem`, dynamic `/run/user/1000/xrdp/key.pem` (`0600`), ROX mounts `/opt/isaac-assets`, `/opt/robot-skills`, and `/opt/isaac-sim`, B3 `storage.conf` (`overlay`), `blender_mcp.pth`, `tenant-gpu-status` valid JSON, no `/dev/net/tun`.
- **Gate A (GPU & Vulkan):** Outer `nvidia-smi`, `vulkaninfo --summary`, and inner rootless Podman GPU passthrough (`ubuntu:24.04`) all passed.
- **Gate B (Desktop, Services & Ownership):** All 7 `supervisord` services `RUNNING` (`selkies`, `sshd`, `ssh-ws`, `xrdp-sesman`, `xrdp`, `rdp-ws`, `podman`), ports `8080/2222/2223/3389/3390` listening, Selkies `/api/health` HTTP `200`, persistent `/home/dev/.ssh/host_keys`, `/dev/shm` & `/run/user/1000` on `tmpfs`, all 5 key directories owned by UID `1000`.
- **Gate C (Rootless Podman, Compose, FastDDS & Seccomp):** `DOCKER_HOST` + `/run/user/1000/podman.sock`, `docker info`, `overlay` driver, `docker compose` HTTP server on `:18080` + RW bind-mount + `down`, FastDDS UDPv4 cross-container check, DNS, and Seccomp `SYS_bpf`/`SYS_keyctl` → `EPERM`.

### 2.2 `robot-skill` v3.3.0 & `robot-curobo` v1.2.0 Live & Static Gates

| Repository | Verification Gate | Result | Exact Evidence |
| :--- | :--- | :---: | :--- |
| **`robot-skill` v3.3.0** | In-Container `validate_isaac_ros.py --plugin-dir /opt/robot-skills --strict` | **PASS** | `0 error(s), 0 warning(s)` |
| **`robot-skill` v3.3.0** | In-Container `env_preflight.py` | **PASS** | `user=dev`, `uid=1000`, `is_robot_infra_pod=true`, `single_uid_mode=true`, `podman_sock_exists=true`, `vulkan_nvidia=true`, ports `8080/2222/2223/3389/3390` open *(note: live run flagged `tier_for_mb(16376)` mapping to `"24gb"`; fixed immediately in v3.3.0 to report `"16gb"`)* |
| **`robot-skill` v3.3.0** | `python3 -W error::ResourceWarning -m unittest discover -s tests -v` | **PASS** | **55/55 PASS** (`0.573s`); all 6 `SKILL.md` 33–105 lines / 2,973–5,905 bytes (`<= 220` / `12,000`); `rules/AGENTS.md` has no YAML frontmatter; `project-overview.html` == `docs/index.html` |
| **`robot-curobo` v1.2.0** | In-Container `curobo_podman_preflight.py` | **PASS** | `ready: true`, `issues: []`, `curobo_image_present: true`, `storage_driver: overlay`, `cache_persistence: persistent` (`/home/dev/.local/curobo_cache/{curobo,warp}`); ephemeral `/home/dev/.cache/...` override accurately reports `cache_persistence: ephemeral` with actionable warning |
| **`robot-curobo` v1.2.0** | Live `curobo_podman_ctl.py smoke` (`localhost/robot-curobo:v2-jazzy`) | **PASS** | `SMOKE_OK 2.9.1+cu128 1.20.1` (`cuda:0 NVIDIA GeForce RTX 4070 Ti SUPER 16 GiB sm_89`, Warp cache `/root/.cache/warp/1.20.1`) |
| **`robot-curobo` v1.2.0** | Live Warp CUDA JIT Persistence Check (B3 + NAS) | **PASS** | Compiled `wp___main___a4960db.sm89.cubin` in `300.21 ms` directly into persistent `/home/dev/.local/curobo_cache/warp/1.20.1/` (`48K`, `dev:dev`, `WARP_JIT_OK`) |
| **`robot-curobo` v1.2.0** | Live Outer ROS 2 ↔ Inner `mig-podman` FastDDS UDPv4 Bridge | **PASS** | Outer `ros2 topic echo` received `data: pong_v3` from inner `localhost/robot-curobo:v2-jazzy` (`ROS_DOMAIN_ID=42`, `/etc/ros/fastdds-localhost.xml`) |
| **`robot-curobo` v1.2.0** | Host Unit Tests, Strict Validator & `robot-skill` Merge Test | **PASS** | **11/11 PASS** (`0.361s`); `validate_curobo_skill.py --strict`: `0 errors, 0 warnings`; `SKILL.md` 45 lines / 4,313 bytes; `merge_into_robot_skill.sh` + `validate_isaac_ros.py --strict`: `0 error(s), 0 warning(s)` |

---

## 3. Improvements Discovered & Fixed Across All 3 Repositories

### 3.1 `robot-infra` v3.0.0 Runtime Fixes (Live-Verified)
1. **v2→v3 Podman SQLite `db.sql` Crash-Loop Auto-Migration (`scripts/start-podman-service.sh`)**:
   - *Root Cause:* Mounting a legacy v2.x Podman volume (created under a legacy non-`dev` home path) at v3.0 `/home/dev/.local/share/containers` caused `podman` to exit `125` (`database configuration mismatch`) and spin-restart infinitely under `supervisord` (`startsecs=0`).
   - *Fix:* Auto-migrates `DBConfig` (`StaticDir`/`GraphRoot`/`VolumeDir`/`RunRoot`/`TmpDir`) with a `.pre-v3-migrate.bak` backup when `ContainerConfig`/`PodConfig` are empty, or logs an actionable error and sleeps 5s if active containers exist. Verified live on a temporary copy of `db.sql` (preserving `robot-podman-storage`).
2. **`mig-podman` `MIG_PODMAN_DRY_RUN=1` Formatting & `RMW_IMPLEMENTATION` Injection (`scripts/mig-podman`)**:
   - *Root Cause:* `printf '[mig-podman] %q'` repeated `[mig-podman] ` on every token without spaces; `RMW_IMPLEMENTATION` was not explicitly passed into nested containers.
   - *Fix:* Corrected formatting to `printf '[mig-podman]'; printf ' %q' ...; printf '\n'` and injected `-e "RMW_IMPLEMENTATION=${RMW_IMPLEMENTATION:-rmw_fastrtps_cpp}"`. Verified live (`DRY_RUN_PREFIX_COUNT=1`).
3. **Default Outer Pod `RMW_IMPLEMENTATION` Export (`config/99-robotics-env.sh`, `scripts/init-perms.sh`)**:
   - *Root Cause:* Outer shells had `FASTRTPS_DEFAULT_PROFILES_FILE` set while `RMW_IMPLEMENTATION` remained unset (`env_preflight.py` reported `"rmw": null`).
   - *Fix:* Exported `RMW_IMPLEMENTATION="${RMW_IMPLEMENTATION:-rmw_fastrtps_cpp}"` so `ros2`, `env_preflight.py`, and `curobo_podman_preflight.py` always observe `rmw_fastrtps_cpp`.

### 3.2 `robot-skill` v3.3.0 Improvements & v3.0 Alignment
1. **Eliminated Hardcoded Paths & Stale v2 Artifacts:** Removed a hardcoded host home directory path, legacy single-chart `values.yaml` references, and stale `idleReclaim` CronJob references (replaced with v3.0 read-only monitoring `tenant-gpu-status`, `monitoring/prometheus-alerts.yaml`, `monitoring/grafana-gpu-fleet.json`); migrated the legacy Isaac assets mount path to v3.0 `/opt/isaac-assets` (keeping legacy fallback) and added `/opt/robot-skills`; fixed broken CLI names in `README.md` (`blender_mcp_client.py`, `isaac_remote_client.py`) and cross-skill names in `SKILL.md`; aligned `usd-urdf-physics.md` with Kit 110 `URDFImporter` / `URDFImporterConfig`.
2. **Upgraded Preflight, Probe, Validator & Troubleshooting Docs:**
   - `env_preflight.py`: defaults to `/opt/isaac-assets` + `/opt/robot-skills` and `/home/dev`, removes v2 `wayland_display`, renames `xrdp_ws` → `rdp_ws`, supports env-override port probing (`SSH_PORT`, `ISAAC_SIM_API_PORT`, `BLENDER_MCP_PORT`, `SELKIES_PORT`, `XRDP_PORT`, `XRDP_WS_PORT`), validates fixed `dev` UID `1000`, `SELKIES_ENABLE_HTTPS`, dynamic `/run/user/1000/xrdp/key.pem` (`0600`) vs static `/etc/xrdp/key.pem`, B3 + NAS layout (`storage.conf` `overlay`, `registries.conf`, `.local/share/containers`, `.cache`, `.ssh/host_keys`, `/run/user/1000`), and `ROS_FASTDDS_PROFILE=shm`; refined `tier_for_mb()` (`>=80000` → `96gb`, `>=40000` → `48gb`, `>=20000` → `24gb`, `>=12000` → `16gb`, else `sub-12gb`) based on live 16 GB RTX 4070 Ti SUPER feedback.
   - `ros2_live_probe.py`: switched user fallback from legacy user to `"dev"`, added `ROS_FASTDDS_PROFILE` to `RUN_ENV_KEYS`, and corrected QoS docstring from CycloneDDS to FastDDS/DDS.
   - `isaac_remote_client.py`: honors `ISAAC_SIM_API_PORT` (default `8226`).
   - `validate_isaac_ros.py`: allows fixed v3.0 container home `/home/dev/` in `check_report()` while continuing to reject personal or legacy `/home/<user>/` paths.
   - `bridge_verification.sh` & `references/troubleshooting-qa.md`: prints `ROS_FASTDDS_PROFILE`, checks `/etc/ros/fastdds-shm.xml`, `/etc/containers/registries.conf`, `/opt/isaac-assets`, and `/opt/robot-skills`, and documents the v2→v3 Podman SQLite `db.sql` (`exit 125`) auto-migration behavior.
3. **Version Bump & Tests:** Bumped `3.2.0` → `3.3.0` across `plugin.json`, `Dockerfile.bundle`, `README.md`, `plugins/robot-infra/README.md`, `project-overview.html`, and `docs/index.html` (byte-for-byte synced); added 6 new `V330InfraV3Alignment` unit tests (55/55 PASS, `0.572s`).

### 3.3 `robot-curobo` v1.2.0 Improvements & v3.0 Alignment
1. **B3 + NAS Persistent JIT Cache Default (`~/.local/curobo_cache/{warp,curobo}`):** Updated `curobo_podman_ctl.py`, `curobo_podman_preflight.py`, and `examples/e2e_custom_arm_curobo/scripts/run_e2e_curobo.sh` to default Warp/cuRobo JIT caches to persistent NAS `~/.local/curobo_cache/{warp,curobo}` (with `WARP_CACHE_DIR`, `CUROBO_CACHE_DIR`, `CUROBO_CACHE_ROOT`, and `CUROBO_CACHE_MODE=ephemeral` overrides) and added `cache_persistence` ephemeral-path detection & warning in preflight.
2. **Outer→Inner FastDDS SHM Leakage Guard:** Fixed `curobo_podman_ctl.py` and `run_e2e_curobo.sh` so outer `ROS_FASTDDS_PROFILE=shm` (`/etc/ros/fastdds-shm.xml`) never leaks into isolated `mig-podman` containers; both `FASTRTPS_DEFAULT_PROFILES_FILE` and `FASTDDS_DEFAULT_PROFILES_FILE` are forced to `/etc/ros/fastdds-localhost.xml` (override via `CUROBO_FASTDDS_PROFILE`), with `outer_fastdds_shm_active` detection in preflight and fallback in `docker/entrypoint_curobo.sh`.
3. **B3 + NAS ROX Probes & Air-Gap Build Support:** Preflight probes `/opt/isaac-assets`, `/opt/robot-skills`, `/opt/isaac-sim`, `~/.isaac-sim-6.2/kit`, `~/.local/share/containers`, and `/etc/containers/registries.conf`; parameterized `docker/Dockerfile.curobo` (`BASE_IMAGE`, `CUROBO_PIP_SPEC`, `PIP_INDEX_URL`, `PIP_TRUSTED_HOST`), merged redundant APT layers, and added `--base-image` / `--build-arg` to `curobo_podman_ctl.py build`.
4. **Version Bump, Hygiene & Tests:** Bumped `1.1.0` → `1.2.0` across `plugin.json`, `Dockerfile.bundle`, `README.md`, `plugins/robot-curobo/README.md`, `rules/AGENTS.md`, `SKILL.md`, references, and `doc/architecture-fixes-and-decisions.md`; removed stale v2 references (legacy Helm scope script and `v2.1.0`); fixed skipped `isaac_sim_curobo_bridge.py` test path and added 4 new v3.0 unit tests (11/11 PASS).

### 3.4 Cross-Repo Documentation Unification
- Unified the 3-repository compatibility matrix, fixed `dev` account (`1000:1000`), B3 + NAS 7-mount + optional `/opt/isaac-sim` ROX layout, persistent vs. ephemeral cuRobo/Warp JIT cache guidance, and FastDDS/SHM boundary rules across [README.md](../../README.md), [SPEC.md](..../SPEC.md), [b3-nas-developer-guide.md](../03-tenant-user-guide.md), and [ros2-rootless-docker.md](../03-tenant-user-guide.md), synchronized with `robot-skill` v3.3.0 and `robot-curobo` v1.2.0.

---

## 4. Unified 3-Repo Compatibility Matrix & Verification Commands

### 4.1 Compatibility Matrix

| Component | Unified Version | Container / Bundle Tags | Storage & Runtime Contract |
| :--- | :---: | :--- | :--- |
| **`robot-infra`** | **v3.0.0** | `fritingo/robot-infra:v3.0.0`, `:minimal`, `:latest` (air-gap mirror e.g. `registry.internal:5000/robot-infra/workspace:3.0.0`) | Fixed `dev` (`1000:1000`, `/home/dev`); B3+NAS 7 mounts (`/home/dev` 40Gi NAS, `/opt/isaac-assets` & `/opt/robot-skills` ROX + optional `/opt/isaac-sim` ROX, `.local/share/containers` 60Gi **default `robot-local-path` local NVMe PVC** via `infra/local-path-gpu/` or legacy B3 `emptyDir` via `--containers-mode emptyDir`, `.cache` 10Gi `emptyDir`, `/tmp` 8Gi `emptyDir`, `/dev/shm` 4Gi RAM, `/run/user/1000` 1Gi RAM) + `robot-registries-conf`; dual zero-loop Helm charts `robot-platform` & `robot-workspace` (`3.0.0`) |
| **`robot-skill`** | **v3.3.0** | `fritingo/robot-skill:v3`, `:v3.3.0`, `:latest` | Plugin `plugins/robot-infra` (`3.3.0`) mounted ROX at `/opt/robot-skills`; preflight/probe/validator CLIs aligned with fixed `dev`, B3+NAS, dynamic XRDP TLS (`0600`), and `ROS_FASTDDS_PROFILE` |
| **`robot-curobo`** | **v1.2.0** | `fritingo/robot-curobo:v1`, `:v1.2.0`, `:latest` | Plugin `plugins/robot-curobo` (`1.2.0`); inner `mig-podman` (`--network=host`); mandatory outer↔inner `/etc/ros/fastdds-localhost.xml` (UDPv4-only, no SHM); persistent NAS JIT cache `/home/dev/.local/curobo_cache/{warp,curobo}` (ephemeral opt-in `/home/dev/.cache`) |

### 4.2 Reproducible Verification Commands

```bash
# 1. robot-infra: syntax, dual Helm lint, fleet offline render & CI safety gate
cd /path/to/robot-infra
bash -n scripts/*.sh scripts/mig-podman scripts/launch-isaac-sim scripts/podman-prune-safe config/99-robotics-env.sh
helm lint charts/robot-platform charts/robot-workspace
./scripts/render-fleet.sh && ./scripts/verify-deploy.sh

# 2. robot-infra: inside running v3.0.0 container (3-Gate smoke test)
bash /path/to/smoke-test-tenant.sh --expect-no-tun

# 3. robot-skill v3.3.0: unit tests & strict static validation
cd /path/to/robot-skill
python3 -W error::ResourceWarning -m unittest discover -s tests -v
python3 plugins/robot-infra/skills/robot-infra-orchestrator/scripts/validate_isaac_ros.py \
  --plugin-dir plugins/robot-infra --strict

# 4. robot-curobo v1.2.0: unit tests, strict validation & merged plugin check
cd /path/to/robot-curobo
python3 -W error::ResourceWarning -m unittest discover -s tests -v
python3 plugins/robot-curobo/skills/curobo-podman-motion/scripts/validate_curobo_skill.py \
  --plugin-dir plugins/robot-curobo --strict
python3 plugins/robot-curobo/skills/curobo-podman-motion/scripts/curobo_podman_preflight.py --pretty

# 5. Live Kubernetes deployment (run once K8s control plane API is reachable)
kubectl cluster-info
kubectl apply -f deploy/00-robot-team-a/
bash scripts/test-pvc-recovery.sh --namespace robot-team-a --deployment alice --user dev
```
