# GPU Idle Reclaim and Monitoring

## Overview

Each tenant Pod includes `/usr/local/bin/tenant-gpu-status` (sourced from `scripts/tenant-gpu-status.sh`), which reports GPU utilization, active desktop/SSH/container sessions, and idle duration as a single-line JSON object.

## `tenant-gpu-status` JSON Schema

```json
{
  "user": "ubuntu",
  "hostname": "robot-tenant-0",
  "gpu_util_pct": 0,
  "gpu_mem_used_mib": 128,
  "gpu_mem_total_mib": 24576,
  "active_selkies_conns": 0,
  "active_ssh_conns": 0,
  "active_xrdp_conns": 0,
  "active_isaac_procs": 0,
  "active_podman_containers": 0,
  "is_active": false,
  "idle_seconds": 3600
}
```

A Pod is considered active (`is_active: true`) when any of the following is true:
- `gpu_util_pct > 5`
- `active_selkies_conns > 0`
- `active_ssh_conns > 0`
- `active_xrdp_conns > 0`
- `active_isaac_procs > 0`
- `active_podman_containers > 0`

## `monitoring/idle-gpu-reclaimer.py`

A namespace-scoped Python 3 (stdlib-only) reclaimer that queries running tenant Pods via `kubectl exec` and scales down their owning `StatefulSet` or `Deployment` to `0` replicas when `idle_seconds >= IDLE_THRESHOLD_SECONDS`.

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `NAMESPACE` | `robotics` | Kubernetes namespace to inspect |
| `LABEL_SELECTOR` | `app.kubernetes.io/component=tenant` | Pod label selector |
| `IDLE_THRESHOLD_SECONDS` | `7200` | Idle seconds before scale-to-0 |
| `DRY_RUN` | `true` | When `true`, logs actions without scaling |

### Opt-out

Set the Pod annotation `robotics.io/idle-reclaim: "false"` (via `idleReclaim.enabled: false` or `podAnnotations` in Helm values) to exempt a tenant Pod from automatic reclamation.
