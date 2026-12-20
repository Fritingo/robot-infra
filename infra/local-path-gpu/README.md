# Local-Path Storage Provisioner for Dedicated GPU Nodes (`robot-local-path`)

This directory contains the **one-time manual cluster-admin manifest** for provisioning node-local persistent storage on the dedicated GPU nodes (`workload=robot-gpu`) under `/var/lib/robot-local-path`.

## What `local-path-provisioner:v0.0.39` & `busybox:1.38-musl` Do (and When You Do NOT Need Them)

- **`docker.io/rancher/local-path-provisioner:v0.0.39`** (Docker Hub mirror: `docker.io/fritingo/robot-infra:local-path-provisioner-v0.0.39`, internal registry: `registry.internal:5000/rancher/local-path-provisioner:v0.0.39`): A lightweight controller pinned to the 4 `workload=robot-gpu` nodes under custom `PROVISIONER_NAME=robot-infra.io/local-path`. Whenever a tenant Pod in default `storage.containers.type: pvc` mode requests a `robot-local-path` PVC (`<user>-containers`, `60Gi`), it dynamically binds a node-local `ext4`/`xfs` directory under `/var/lib/robot-local-path` so Rootless Podman `overlay` image layers survive Pod restarts without touching NFS.
- **`docker.io/library/busybox:1.38-musl`** (Docker Hub mirror: `docker.io/fritingo/robot-infra:busybox-1.38-musl`, internal registry: `registry.internal:5000/library/busybox:1.38-musl`): A transient `helper-pod` spawned by the provisioner on the target `workload=robot-gpu` node to run `setup` (`mkdir -m 0755` + `chown 1000:1000` for fixed UID `1000` `dev`) and `teardown` (`rm -rf`). Also reused as `SMOKE_COMPOSE_IMAGE` in `scripts/smoke-test-tenant.sh`.
- **When NOT needed (`emptyDir` fallback mode)**: If you deploy tenants with legacy B3 ephemeral container storage (`storage.containers.type: emptyDir` in `fleet/teams.yaml` or `./scripts/render-fleet.sh --containers-mode emptyDir`), you **do NOT need** to apply `local-path-gpu-nodes.yaml` and you **do NOT need** to mirror `rancher/local-path-provisioner:v0.0.39` or `library/busybox:1.38-musl`.
- For the complete 4-category Docker Images inventory across `robot-infra`, `robot-skill`, and `robot-curobo`, see [../../doc/from-zero-deployment-guide.md](../../doc/from-zero-deployment-guide.md).

## Isolation Guarantee

This manifest is intentionally kept **outside `deploy/` and `charts/`**. It is deployed once into the dedicated `robot-local-path` namespace and is never touched, reconciled, or removed by tenant or platform chart deployments.

## Prerequisites

1. **Host initialization**: Run `scripts/init-gpu-node.sh` on every `workload=robot-gpu` node first to create `/var/lib/robot-local-path` and verify that it resides on a local `ext4` or `xfs` filesystem (never NFS).
2. **Air-gap image mirroring**: Mirror the following images into the internal registry before applying:
   - `rancher/local-path-provisioner:v0.0.39` -> `registry.internal:5000/rancher/local-path-provisioner:v0.0.39`
   - `library/busybox:1.38-musl` -> `registry.internal:5000/library/busybox:1.38-musl`

   Example:
   ```bash
   docker pull rancher/local-path-provisioner:v0.0.39
   docker tag rancher/local-path-provisioner:v0.0.39 registry.internal:5000/rancher/local-path-provisioner:v0.0.39
   docker push registry.internal:5000/rancher/local-path-provisioner:v0.0.39

   docker pull library/busybox:1.38-musl
   docker tag library/busybox:1.38-musl registry.internal:5000/library/busybox:1.38-musl
   docker push registry.internal:5000/library/busybox:1.38-musl
   ```

## One-Time Installation

```bash
kubectl apply -f infra/local-path-gpu/local-path-gpu-nodes.yaml
```

Verify the provisioner and `StorageClass`:

```bash
kubectl -n robot-local-path get pods,svc,cm
kubectl get storageclass robot-local-path
```

## Key Design Details

- **Dedicated RBAC & Provisioner Name**: Uses unique RBAC names (`robot-local-path-provisioner-role`, `robot-local-path-provisioner-bind`) and a dedicated provisioner identifier (`robot-infra.io/local-path`) to avoid any collision with an existing `rancher.io/local-path` installation in the cluster.
- **GPU-node scheduling**: Both the provisioner Deployment and its `helperPod.yaml` tolerate `workload=robot-gpu:NoSchedule`. The `StorageClass` restricts topology to `workload=robot-gpu`.
- **Non-default `StorageClass`**: `robot-local-path` is explicitly annotated `storageclass.kubernetes.io/is-default-class: "false"` so unrelated cluster workloads do not bind to GPU-node local disks.
- **`WaitForFirstConsumer`**: Volume binding is deferred until a Pod is scheduled, ensuring the PV is created on the same GPU node where the tenant Pod runs.
- **`Retain` reclaim policy**: Deleting a PVC does **not** automatically delete data under `/var/lib/robot-local-path` on the node. Cluster admins must inspect and clean up retained PV directories manually when decommissioning a tenant.
- **Ownership**: The `setup` script creates each volume directory with mode `0755` and runs `chown 1000:1000` so the fixed UID/GID `1000` (`dev`) user can write immediately.
