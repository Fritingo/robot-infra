# robot-infra v3.0 Specification

## 1. Overview

`robot-infra` v3.0 is a pure Air-Gap, HTTP-only, multi-tenant Kubernetes GPU remote desktop platform for robotics development (**ROS 2 Jazzy + MoveIt 2**, **Blender 4.5 LTS + MCP**, **Isaac Sim 6.2**, **Rootless Podman/Docker + `docker compose`**, and built-in **Epiphany** lightweight browser).

It is engineered for **100 concurrent developers** across **4 dedicated GPU nodes** (~25–30 tenants/node, `workload=robot-gpu`) organized into **5 team Namespaces** (`robot-team-a` through `robot-team-e`, 20 tenants/team), using a **B3 + NAS NFS** hybrid storage layout and strictly **zero Cluster-Scoped resources** and **zero RBAC**.

---

## 2. Architecture & Hard Design Principles

1. **Fixed Scale & Topology**:
   - **100 Tenants / 5 Team Namespaces**: `robot-team-a`, `robot-team-b`, `robot-team-c`, `robot-team-d`, `robot-team-e` (20 tenants per team).
   - **4 Dedicated GPU Nodes**: All tenant Pods target `nodeSelector: { workload: robot-gpu }` with matching toleration (`workload=robot-gpu:NoSchedule`) and `topologySpreadConstraints` (`maxSkew: 1`, `kubernetes.io/hostname`, `whenUnsatisfiable: ScheduleAnyway`) to distribute ~25–30 tenants evenly per node.
2. **Zero Cluster-Scoped Resources & Zero RBAC**:
   - Generated manifests under `deploy/` contain **only** standard Namespace-scoped workload, networking, storage, and quota objects (`Deployment`, `Service`, `Ingress`, `PersistentVolumeClaim`, `ConfigMap`, `Secret`, `LimitRange`, `ResourceQuota`, `NetworkPolicy`).
   - Strictly **0** `ClusterRole`, `ClusterRoleBinding`, `Role`, `RoleBinding`, `ServiceAccount`, `CRD`, `Namespace`, `PersistentVolume`, `StorageClass`, `GlobalNetworkPolicy`, or `CiliumClusterwideNetworkPolicy`.
   - Every tenant Pod enforces `automountServiceAccountToken: false`.
3. **Zero-Interference `NetworkPolicy`**:
   - Every team `NetworkPolicy` hard-locks `spec.podSelector` to:
     ```yaml
     podSelector:
       matchLabels:
         app.kubernetes.io/part-of: robot-infra
         app.kubernetes.io/component: tenant
     ```
   - Empty `podSelector: {}` is strictly forbidden so non-tenant workloads in the cluster/namespace are never impacted.
   - Ingress allows only the configured Ingress Controller namespace (`:8080` Selkies, `:3390` RDP-WS, `:2223` SSH-WS) and internal client CIDRs (`:3389` XRDP, `:2222` SSH, and WebRTC UDP `59001–59100`). Lateral tenant-to-tenant traffic is blocked.
   - Egress allows CoreDNS (`53/UDP+TCP`), internal Registry CIDR/Namespace, and extensible internal services (`extraEgress`); public internet egress is denied by default.
4. **Pure Air-Gap & HTTP-Only (No HTTPS)**:
   - Container images pull exclusively from the internal Registry (e.g., `registry.internal:5000`); shared `ConfigMap/robot-registries-conf` redirects `docker.io`, `ghcr.io`, `quay.io`, and `nvcr.io` to the internal mirror (`insecure = true` supported for HTTP-only internal registries).
   - Ingress disables TLS redirects (`ssl-redirect: "false"`, `force-ssl-redirect: "false"`).
   - Selkies runs X11 (XFCE4 only) with `SELKIES_ENABLE_HTTPS="false"`, supporting `SELKIES_MODE=websockets` (with `jpeg` encoder fallback for non-HTTPS browsers) and `SELKIES_MODE=webrtc` (per-user `udpMuxPort` in `59001–59100` + `config/rtc-config-airgap.json` with empty `iceServers: []`).
5. **Fixed Container Account `dev` & Least-Privilege Runtime**:
   - Single fixed UID/GID `1000:1000` user `dev` with home `/home/dev` — no runtime `/etc/passwd` rewriting.
   - `podSecurityContext`: `runAsUser: 1000`, `runAsGroup: 1000`, `fsGroup: 1000`, `fsGroupChangePolicy: OnRootMismatch`.
   - Narrowed `/etc/sudoers.d/dev` (no `NOPASSWD:ALL`), `privileged: false`, `capabilities.drop: [ALL]` + 6 minimal capabilities (`SETUID`, `SETGID`, `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `AUDIT_WRITE`), `podman-rootless-seccomp.json` (denylist of 49 syscalls), optional `Localhost/podman-rootless` AppArmor profile, and `mountTun: false` by default.
   - Zero static TLS keys in the image: XRDP dynamically generates `/run/user/1000/xrdp/key.pem` (`0600`) and `cert.pem` (`0644`) at Pod startup. OpenSSH binds `Port ${SSH_PORT:-2222}` and persists host keys directly on the tenant NAS PVC at `/home/dev/.ssh/host_keys`.
   - Zero Sidecars: single container per tenant Pod supervised by `supervisord`.

---

## 3. B3 + NAS NFS 7-Mount Storage Layout

Podman `overlay` storage and high-IOPS caches must never run on NFS. Every tenant Pod mounts the following **7 B3 + NAS NFS volumes** plus the shared `registries.conf`:

| # | Mount Path | Backing Volume | Size / Mode | Persistence | Purpose |
| :---: | :--- | :--- | :---: | :---: | :--- |
| 1 | `/home/dev` | Personal NAS NFS PVC (`<user>-home`) | `40Gi` (RWO) | **Persistent** | Developer code, `ros2_ws`, Blender/USD projects, `~/.ssh/host_keys` |
| 2 | `/opt/isaac-assets`<br>`/opt/robot-skills` | Shared NAS NFS ROX PVCs (`isaac-assets-rox`, `robot-skills-rox`) | Shared (ROX, `readOnly: true`) | **Persistent (RO)** | Shared offline Isaac Sim assets and `robot-skill` bundles |
| 3 | `/home/dev/.local/share/containers` | Node local `emptyDir` | `60Gi` | Ephemeral | Rootless Podman `overlay` `graphroot` (`/home/dev/.local/share/containers/storage`) |
| 4 | `/home/dev/.cache` | Node local `emptyDir` | `10Gi` | Ephemeral | Shader / Warp / pip / Blender / Isaac Sim caches |
| 5 | `/tmp` | Node local `emptyDir` | `8Gi` | Ephemeral | Temporary scratch space, X11 sockets, transient builds |
| 6 | `/dev/shm` | Memory `emptyDir` (`medium: Memory`) | `4Gi` | Ephemeral (RAM) | Shared memory for Selkies, Isaac Sim, FastDDS SHM |
| 7 | `/run/user/1000` | Memory `emptyDir` (`medium: Memory`) | `1Gi` | Ephemeral (RAM) | Podman `runroot`, `podman.sock`, dynamic XRDP TLS key (`0600`) |
| + | `/etc/containers/registries.conf` | Shared ConfigMap (`robot-registries-conf`) | `subPath`, `readOnly: true` | Config | Air-gap mirror redirection (`docker.io`/`ghcr.io`/`quay.io`/`nvcr.io`) |

Podman storage configuration (`config/storage.conf`):
```ini
[storage]
driver = "overlay"
runroot = "/run/user/1000/containers"
graphroot = "/home/dev/.local/share/containers/storage"

[storage.options.overlay]
ignore_chown_errors = "true"

[storage.options.vfs]
ignore_chown_errors = "true"
```

---

## 4. Dual Zero-Loop Helm Charts (`version: 3.0.0`)

Multi-user Helm template range loops are eliminated in favor of two clean, zero-loop charts rendered offline by `scripts/render-fleet.sh`:

### 4.1 `charts/robot-platform/` (1 Release per Team Namespace)

| Template | Resource Kind | Responsibility |
| :--- | :--- | :--- |
| `templates/networkpolicy.yaml` | `NetworkPolicy` | Zero-interference `podSelector` (`part-of: robot-infra` + `component: tenant`), Ingress/Egress isolation |
| `templates/resourcequota.yaml` | `ResourceQuota` | Team Namespace CPU, Memory, GPU, PVC count, storage, and Pod caps |
| `templates/limitrange.yaml` | `LimitRange` | Default and max `Container` and `PersistentVolumeClaim` bounds |
| `templates/shared-resources.yaml` | `ConfigMap`, `PersistentVolumeClaim` | Shared `robot-registries-conf` ConfigMap + `isaac-assets-rox` & `robot-skills-rox` ROX PVCs |

### 4.2 `charts/robot-workspace/` (1 Release per Tenant, Zero Range Loops)

| Template | Resource Kind | Responsibility |
| :--- | :--- | :--- |
| `templates/deployment.yaml` | `Deployment` | Single-container tenant Pod (`Recreate`, `automountServiceAccountToken: false`, `OnRootMismatch`, `workload=robot-gpu` scheduling + `topologySpreadConstraints`, 7 B3+NAS mounts + `registries.conf`, fixed `dev` user) |
| `templates/service.yaml` | `Service` | Exposes `selkies` (`8080`), `xrdp` (`3389`), `rdp-ws` (`3390`), `ssh` (`2222`), `ssh-ws` (`2223`), and optional UDP `udp-mux` (`udpMuxPort`) |
| `templates/ingress.yaml` | `Ingress` | HTTP-only (`ssl-redirect: "false"`, WebSocket 3600s timeouts), routes `/`, `/rdp` (`rdp-ws`), `/ssh` (`ssh-ws`) |
| `templates/pvc.yaml` | `PersistentVolumeClaim` | Personal NAS NFS PVC (`<user>-home`, default `40Gi`, `helm.sh/resource-policy: keep`) |

Required Pod & Deployment labels on every tenant:
- `app.kubernetes.io/part-of: robot-infra`
- `app.kubernetes.io/component: tenant`
- `app.kubernetes.io/name: robot-workspace`
- `app.kubernetes.io/instance: <release>`
- `app.kubernetes.io/user: <tenant-user>`

Workspace exposed container ports:
- `8080` (`selkies`), `3389` (`xrdp`), `3390` (`rdp-ws`), `2222` (`ssh`), `2223` (`ssh-ws`), `59001–59100` (`udp-mux` UDP + `hostPort` when `udpMuxPort > 0`), `8226` (`isaac-api`), `9876` (`blender-mcp`).

---

## 5. Fleet Inventory, Offline Rendering & CI Verification

| Path | Role |
| :--- | :--- |
| `fleet/teams.yaml` | Defines `robot-team-a`..`robot-team-e`, internal Registry (`registry.internal:5000`), ingress domain (`robot.internal`), NAS StorageClass (`nas-nfs`), client CIDRs, and team `ResourceQuota` limits |
| `fleet/tenants.csv` | Flat tenant table: `user,team,gpu_count,cpu_req,cpu_lim,mem_req,mem_lim,nas_gi,udp_port,selkies_mode` |
| `scripts/render-fleet.sh` | Parses `fleet/{teams.yaml,tenants.csv}` and runs `helm template` to generate `deploy/00-<team>/00-platform.yaml` and `deploy/00-<team>/10-<user>.yaml` |
| `scripts/verify-deploy.sh` | Offline CI gate checking: (1) `helm lint`, (2) zero Cluster-Scoped & zero RBAC, (3) zero `podSelector: {}` and strict `part-of`/`component` labels on all `NetworkPolicy`, (4) zero Global/Cluster NetworkPolicies, (5) unique `udpMuxPort` & Ingress `host+path`, (6) team `ResourceQuota >= sum(tenants + shared PVCs)`, (7) internal air-gap image registry enforcement, (8) `Recreate`, `OnRootMismatch`, `automountServiceAccountToken: false`, `workload=robot-gpu`, `topologySpreadConstraints`, 7 B3+NAS mounts + `registries.conf`, and `rdp-ws` Service port |
| `scripts/init-gpu-node.sh` | One-time manual sysctl & host readiness script **strictly for the 4 dedicated GPU nodes** (`fs.inotify.max_user_instances=8192`, `fs.inotify.max_user_watches=2097152`, `fs.aio-max-nr=1048576`, `kernel.pid_max=4194304`) |
| `scripts/smoke-test-tenant.sh` | In-Pod 3-Gate runtime smoke test verifying GPU/Vulkan, X11 Selkies/XRDP/SSH services, dynamic `/run/user/1000/xrdp/key.pem` (`0600`), B3 mounts, Rootless Podman/`docker compose`, FastDDS, and Seccomp |

---

## 6. Read-Only Monitoring (Zero RBAC / No Auto-Reclaim)

Automatic idle-Pod scale-down (`CronJob` + RBAC) is removed in v3.0. Observability is strictly read-only via existing cluster Prometheus, DCGM Exporter, kube-state-metrics, node-exporter, and Grafana:

- **`monitoring/prometheus-alerts.yaml`**: Standard Prometheus alerting rules covering:
  1. `RobotTenantGpuLongTermIdle`: `avg_over_time(DCGM_FI_DEV_GPU_UTIL{namespace=~"robot-team-.*"}[24h]) < 5`
  2. `RobotTenantNasPvcUsageHigh`: Per-user NAS PVC usage `> 85%`
  3. `RobotTenantEmptyDirUsageHigh`: Tenant local `emptyDir` / ephemeral storage usage `> 85%`
  4. `RobotGpuNodeKubeletDiskUsageHigh`: 4 dedicated GPU nodes (`workload=robot-gpu`) `/var/lib/kubelet` disk usage `> 80%`
  5. `RobotTenantPodOOMKilled`: Tenant container `OOMKilled` termination events
- **`monitoring/grafana-gpu-fleet.json`**: Import-ready Grafana dashboard with 4 panel groups:
  1. 24h GPU Idle Leaderboard by Tenant (`namespace`, `pod`, `label_app_kubernetes_io_user`)
  2. Per-User GPU VRAM Usage (`DCGM_FI_FB_USED` / `DCGM_FI_FB_FREE`)
  3. NAS PVC Usage % & GPU Node `/var/lib/kubelet` + `emptyDir` Disk Watermarks
  4. 30-Tenants/Node Load Distribution Across 4 GPU Nodes (`workload=robot-gpu`) & `OOMKilled` Events
