# robot-infra Specification

## Overview

`robot-infra` provides a streamlined, single-image, single-chart remote desktop for robotics development (ROS 2 Jazzy + MoveIt 2, Blender, Isaac Sim) on Kubernetes, with a built-in lightweight browser (`Epiphany / browser`).

## Design Principles

1. **Single-Namespace Isolation**: Every Kubernetes resource (`Deployment`, `Service`, `Ingress`, `PersistentVolumeClaim`, `ConfigMap`, `Secret`, `LimitRange`, `ResourceQuota`, `NetworkPolicy`) is strictly scoped to `.Release.Namespace`. Zero cluster-scoped resources (`ClusterRole`, `ClusterRoleBinding`, `Namespace`, `PersistentVolume`, etc.) are created.
2. **Zero Sidecars**: The pod runs a single `robot-infra` container without sidecar proxies, metrics exporters, or external message routers.
3. **Least-Privilege Security**:
   - **Default / Rootless Podman**: `automountServiceAccountToken: false`, `runAsUser: 1000`, `runAsGroup: 1000`, `fsGroup: 1000`, `seccompProfile: podman-rootless-seccomp.json`, `appArmorProfile` via `security.appArmor` (`Localhost/podman-rootless` on Ubuntu 24.04+ or `Unconfined` fallback), `mountTun: false` by default, `allowPrivilegeEscalation: true`, `capabilities.drop: [ALL]`, `capabilities.add: [SETUID, SETGID, CHOWN, DAC_OVERRIDE, FOWNER, AUDIT_WRITE]`.
   - **Strict Unprivileged (`security.strictUnprivileged: true`)**: `allowPrivilegeEscalation: false`, `capabilities.drop: [ALL]`, `RuntimeDefault` Seccomp/AppArmor, passwordless `sudo` disabled (empty `/etc/sudoers.d`), Rootless Podman disabled.
   - See `doc/rootless-docker-security.md` for Rootless Docker security audit and hardening details.

## Chart Configuration (`charts/robot-infra/values.yaml`)

| Section | Key | Default | Description |
| :--- | :--- | :--- | :--- |
| `user` | `name`, `timezone`, `rosDomainId` | `developer`, `UTC`, `0` | Container user, timezone, and ROS 2 domain |
| `user.auth` | `username`, `password`, `existingSecret` | `developer`, `changeme`, `""` | Basic auth credentials or pre-existing Secret |
| `image` | `repository`, `tag` | `docker.io/fritingo/robot-infra`, `minimal` | Unified container image |
| `selkies` | `port`, `mode`, `udpMuxPort` | `8080`, `webrtc`, `0` | Selkies streaming transport and port |
| `xrdp` | `enabled`, `port`, `wsPort`, `ingressPath` | `true`, `3389`, `3390`, `/rdp` | Optional XRDP server and WebSocket proxy |
| `ssh` | `enabled`, `port`, `wsPort`, `ingressPath` | `true`, `2222`, `2223`, `/ssh` | OpenSSH and WebSocket SSH proxy |
| `gpu` | `enabled`, `resourceName`, `count` | `true`, `nvidia.com/gpu`, `1` | GPU resource request/limit and `nodeSelector` |
| `storage` | `personalPvc`, `sharedIsaacPvc`, `sharedIsaacAssetsPvc` | `personalPvc` enabled (`30Gi`) | Home directory and optional shared Isaac Sim PVCs |
| `rootlessDocker` | `enabled`, `mountTun`, `storage`, `socket`, `ownershipInitContainer` | `false`, `false`, `pvc (20Gi)`, `true`, `false` | Rootless Podman/Docker, `podman.sock`, and ownership guard |
| `security` | `strictUnprivileged`, `appArmor.type`, `appArmor.localhostProfile` | `false`, `Unconfined`, `podman-rootless` | Strict unprivileged mode and AppArmor profile selection |
| `airgap.registries` | `enabled`, `unqualifiedSearchRegistries`, `blockDockerIo`, `mirrors` | `false`, `[]`, `false`, `[]` | Air-gap container registry mirrors (`registries.conf`) |
| `robotSkill` | `mode`, `mountPath`, `existingClaim` | `disabled`, `/opt/robot-skill`, `""` | Shared ROX `robot-skill` preload PVC mount |
| `sshHostKeys` | `enabled`, `existingSecret`, `autoGenerate` | `false`, `""`, `true` | Persistent SSH host keys across Pod restarts |
| `storage.tmpDirSizeLimit` / `resources.guaranteedQos` / `workspacePorts` | `tmpDirSizeLimit`, `guaranteedQos`, `workspacePorts` | `2Gi`, `false`, `8226, 9876` | `/tmp` emptyDir limit, Guaranteed QoS, and workspace ports |
| `strategy` | `type`, `rollingUpdate` | `Recreate`, `maxSurge: 0` | Deployment update strategy (avoids single-GPU deadlock) |
| `limitRange` | `enabled`, `container`, `pvc` | `false` | Optional namespace-scoped `LimitRange` (CPU/memory/storage) |
| `tenantQuota` | `enabled`, `hard`, `extendedResources` | `false` | Optional namespace-scoped `ResourceQuota` incl. GPU/MIG keys |
| `networkPolicy` | `enabled`, `allowPublicEgress`, `allowRegistryCidrs` | `false`, `true`, `[]` | Default-deny Ingress/Egress `NetworkPolicy` |
| `ingress` | `enabled`, `routingMode`, `baseDomain`, `host`, `proxyBodySize`, `tls` | `true`, `subdomain`, `robot.local`, `""`, `4g`, `false` | HTTP/WebSocket ingress routing (`subdomain` or `subfolder`) |
| `users` | `users.<name>` | `{}` | Multi-user overrides merged onto global defaults |
| `shmSizeLimit` | `shmSizeLimit` | `8Gi` | `/dev/shm` memory-backed `emptyDir` limit |

## Verification

`scripts/verify-helm-scope.sh` runs `helm lint`, `helm template` across 9 profiles (`default-gpu`, `mig-rootless-docker`, `cpu-websockets`, `isaac-pvcs`, `multi-user-subdomain`, `multi-user-subfolder`, `hardened-multitenant-gpu` with `NetworkPolicy` CIDR strict-subnet validation, `values-airgap-mig-gfx.yaml`, and `values-strict-unprivileged.yaml`), and audits `examples/manifests/{user1,user2}.yaml`. It asserts 0 cluster-scoped kinds, zero sidecar containers, and 100% `metadata.namespace` match. Runtime features are verified end-to-end via `scripts/smoke-test-tenant.sh` (3 Gates, including `--expect-no-tun`, `--check-airgap`, and `--strict-unprivileged`) and `scripts/test-pvc-recovery.sh` (Pod-kill PVC recovery chaos test).

## Helm Values & Idle Reclaim Additions (v2.1)

- `user.auth.username`: defaults to `""` (empty string) so deployments without explicit auth override do not hardcode a personal username.
- `idleReclaim`: configures Pod-level idle GPU reclamation opt-out (`robotics.io/idle-reclaim: "false"`).
- `podAnnotations`: arbitrary annotations merged onto the tenant Pod template.
