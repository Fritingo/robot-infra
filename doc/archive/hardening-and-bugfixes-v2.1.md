# Hardening and Bugfixes v2.1

> **Historical Changelog Note (v2.1):** This document is preserved as the historical v2.1 changelog. In `robot-infra` v3.0, automatic idle GPU reclamation (`idleReclaim` CronJob / `idle-gpu-reclaimer.py`) was replaced by read-only Prometheus alerts (`monitoring/prometheus-alerts.yaml`) and Grafana dashboard (`monitoring/grafana-gpu-fleet.json`), dynamic user renaming was replaced by fixed user `dev` (`/home/dev`), and the single multi-user chart was replaced by `charts/robot-platform` + `charts/robot-workspace`. See [SPEC.md](..../SPEC.md) for the v3.0 specification.

This document summarizes the 14 hardening and bugfix items addressed in `robot-infra` v2.1:

1. **Helm `user.auth.username` default**: Changed default from hardcoded personal username to `""`.
2. **Helm `idleReclaim` & `podAnnotations`**: Added `idleReclaim` and `podAnnotations` support to tenant Pod templates.
3. **`ROS_FASTDDS_PROFILE=shm` precedence (`config/99-robotics-env.sh`)**: `ROS_FASTDDS_PROFILE=shm` now overrides `/etc/ros/fastdds-localhost.xml` while still honoring custom user XML paths.
4. **`ROS_FASTDDS_PROFILE=shm` in `scripts/launch-isaac-sim`**: Applied identical `ROS_FASTDDS_PROFILE=shm` override logic and added `FASTDDS_` to `ISAAC_DRY_RUN=1` env output.
5. **`ISAAC_CACHE_ROOT` & `ISAAC_XDG_ROOT` override (`scripts/launch-isaac-sim`)**: Converted `ISAAC_KIT_PORTABLE_ROOT`, `ISAAC_CACHE_ROOT`, and `ISAAC_XDG_ROOT` to `${VAR:-default}` and exported `ISAAC_CACHE_ROOT` and `ISAAC_XDG_ROOT`.
6. **`mig-podman` X11 `XAUTHORITY` preservation (`scripts/mig-podman`)**: Expanded candidate paths (`selkies-session-*/Xauthority`, `/tmp/runtime-ubuntu/selkies-session-*/Xauthority`, `.mutter-Xwaylandauth.*`) and removed the destructive `RESOLVED_XAUTH="${XAUTHORITY:-}"` overwrite.
7. **`mig-podman` multi-arch `LIB_DIR` (`scripts/mig-podman`)**: Replaced hardcoded `/usr/lib/x86_64-linux-gnu` with `dpkg-architecture -qDEB_HOST_MULTIARCH` and `uname -m` fallback.
8. **`docker compose` without `/dev/net/tun` (`scripts/start-podman-service.sh`)**: Automatically sets `CONTAINERS_CONF_OVERRIDE` with `[containers]\nnetns = "host"` when `/dev/net/tun` is absent.
9. **`mig-podman compose` `/dev/net/tun` guidance (`scripts/mig-podman`)**: Emits clear guidance when `/dev/net/tun` is unavailable.
10. **Stale `monitoring/exporter/__pycache__` removal**: Removed stale `.pyc` and empty `monitoring/exporter/` directory.
11. **Tenant GPU status CLI (`scripts/tenant-gpu-status.sh` -> `/usr/local/bin/tenant-gpu-status`)**: Outputs JSON with GPU utilization, memory, active Selkies/SSH/XRDP/Isaac/Podman counts, `is_active`, and `idle_seconds`.
12. **Idle GPU Reclaimer (`monitoring/idle-gpu-reclaimer.py`)**: Stdlib Python 3 namespace-scoped reclaimer with `DRY_RUN=true` default.
13. **Smoke test sync (`scripts/smoke-test-tenant.sh`)**: Added `ROS_FASTDDS_PROFILE=shm` subshell check, `tomllib` airgap check, and `/usr/local/bin/tenant-gpu-status` JSON check.
14. **Documentation sync**: Updated `README.md`, `SPEC.md`, `doc/tenant-compose-runbook.md`, `doc/gpu-idle-reclaim-and-monitoring.md`, and this changelog.
