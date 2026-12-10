# robot-infra Specification

## Overview

`robot-infra` provides a streamlined, single-image, single-chart remote desktop for robotics development (ROS 2, Isaac Sim) on Kubernetes.

## Design Principles

1. **Single-Namespace Isolation**: Every Kubernetes resource (`Deployment`, `Service`, `Ingress`, `PersistentVolumeClaim`, `Secret`) is strictly scoped to `.Release.Namespace`. Zero cluster-scoped resources (`ClusterRole`, `ClusterRoleBinding`, `Namespace`, `PersistentVolume`, etc.) are created.
2. **Zero Sidecars**: The pod runs a single `robot-infra` container without sidecar proxies, metrics exporters, or external message routers.
3. **Least-Privilege Security**:
   - Pod security context: `runAsUser: 1000`, `runAsGroup: 1000`, `fsGroup: 1000`, `seccompProfile: RuntimeDefault` (or `podman-rootless-seccomp.json` when `rootlessDocker.enabled=true`).
   - Container security context: `privileged: false`, `allowPrivilegeEscalation: true`, `capabilities.drop: [ALL]`, `capabilities.add: [SETUID, SETGID, CHOWN, DAC_OVERRIDE, FOWNER, NET_BIND_SERVICE]`.

## Chart Configuration (`charts/robot-infra/values.yaml`)

| Section | Key | Default | Description |
| :--- | :--- | :--- | :--- |
| `user` | `name`, `timezone`, `rosDomainId` | `developer`, `UTC`, `0` | Container user, timezone, and ROS 2 domain |
| `user.auth` | `username`, `password`, `existingSecret` | `developer`, `changeme`, `""` | Basic auth credentials or pre-existing Secret |
| `image` | `repository`, `tag` | `docker.io/fritingo/robot-infra`, `minimal` | Unified container image |
| `selkies` | `port`, `mode`, `udpMuxPort` | `8080`, `webrtc`, `0` | Selkies streaming transport and port |
| `xrdp` | `enabled`, `port` | `true`, `3389` | Optional XRDP server |
| `ssh` | `enabled`, `port`, `wsPort`, `ingressPath` | `true`, `2222`, `2223`, `/ssh` | OpenSSH and WebSocket SSH proxy |
| `gpu` | `enabled`, `resourceName`, `count` | `true`, `nvidia.com/gpu`, `1` | GPU resource request/limit and `nodeSelector` |
| `storage` | `personalPvc`, `sharedIsaacPvc`, `sharedIsaacAssetsPvc` | `personalPvc` enabled (`30Gi`) | Home directory and optional shared Isaac Sim PVCs |
| `rootlessDocker` | `enabled`, `mountTun`, `storage` | `false`, `true`, `20Gi` | Rootless Podman/Docker with custom seccomp profile |
| `ingress` | `enabled`, `host`, `tls` | `true`, `selkies.local`, `false` | HTTP/WebSocket ingress routing |
| `shmSizeLimit` | `shmSizeLimit` | `8Gi` | `/dev/shm` memory-backed `emptyDir` limit |

## Verification

`scripts/verify-helm-scope.sh` runs `helm lint` and `helm template` across 4 profiles:
1. `default-gpu`
2. `mig-rootless-docker`
3. `cpu-websockets`
4. `isaac-pvcs`

It asserts 0 cluster-scoped kinds and 100% `metadata.namespace` match.
