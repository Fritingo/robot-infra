# Local-Path Storage Provisioner for Dedicated GPU Nodes (`robot-local-path`)

This directory contains the **one-time manual cluster-admin manifest** for provisioning node-local persistent storage on the dedicated GPU nodes (`workload=robot-gpu`) under `/var/lib/robot-local-path`.

## Isolation Guarantee

This manifest is intentionally kept **outside `deploy/` and `charts/`**. It is deployed once into the dedicated `robot-local-path` namespace and is never touched, reconciled, or removed by tenant or platform chart deployments.

## Prerequisites

1. **Host initialization**: Run `scripts/init-gpu-node.sh` on every `workload=robot-gpu` node first to create `/var/lib/robot-local-path` and verify that it resides on a local `ext4` or `xfs` filesystem (never NFS).
2. **Air-gap image mirroring**: Mirror the following images into the internal registry before applying:
   - `rancher/local-path-provisioner:v0.0.30` -> `registry.internal:5000/rancher/local-path-provisioner:v0.0.30`
   - `library/busybox:1.36` -> `registry.internal:5000/library/busybox:1.36`

   Example:
   ```bash
   docker pull rancher/local-path-provisioner:v0.0.30
   docker tag rancher/local-path-provisioner:v0.0.30 registry.internal:5000/rancher/local-path-provisioner:v0.0.30
   docker push registry.internal:5000/rancher/local-path-provisioner:v0.0.30

   docker pull library/busybox:1.36
   docker tag library/busybox:1.36 registry.internal:5000/library/busybox:1.36
   docker push registry.internal:5000/library/busybox:1.36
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
