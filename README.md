# robot-infra

Minimal, single-image, single-namespace Kubernetes environment for GPU-accelerated ROS 2 and Isaac Sim remote desktops.

## Architecture

- **Single Container Image**: `docker.io/fritingo/robot-infra:minimal`
  - **Remote Desktop & Access**: Selkies 2.3.0 (WebRTC / WebSockets on port `8080`), XRDP (`3389`), OpenSSH (`2222`), and SSH-over-WebSocket (`2223` via `/ssh`)
  - **Robotics & Simulation**: ROS 2 Jazzy (default FastDDS `rmw_fastrtps_cpp`), Blender 4.5 LTS + MCP, Node.js 22 LTS + `npm`/`npx`, MIG + Isaac Sim 6.2 support
  - **Containers**: Rootless Docker (`docker`/`mig-podman`, `rootlessDocker.enabled=true`)
- **Single Helm Chart**: [`charts/robot-infra`](charts/robot-infra/Chart.yaml)
  - 100% namespace-scoped (0 cluster-scoped resources, 0 sidecars)
  - Supports full NVIDIA GPUs, NVIDIA MIG slices, or CPU-only mode

## Quick Start

### 0. Run Locally with Docker (GPU)

```bash
docker run -d --name robot-infra \
  --gpus all --shm-size=8g \
  -p 8080:8080 -p 3389:3389 -p 2222:2222 \
  -e NVIDIA_DRIVER_CAPABILITIES=all \
  -e SELKIES_BASIC_AUTH_USER=developer \
  -e SELKIES_BASIC_AUTH_PASSWORD=changeme \
  -e PASSWD=changeme \
  docker.io/fritingo/robot-infra:minimal
```

### 1. Deploy with Helm (Default GPU)

```bash
helm upgrade --install robot-infra charts/robot-infra \
  --namespace robot-dev --create-namespace \
  --set user.auth.password="your-secure-password"
```

### 2. CPU-Only + WebSockets Mode

```bash
helm upgrade --install robot-infra charts/robot-infra \
  --namespace robot-dev --create-namespace \
  --set gpu.enabled=false \
  --set selkies.mode=websockets
```

### 3. NVIDIA MIG + Rootless Containers

See [`charts/robot-infra/examples/mig-parted-config.yaml`](charts/robot-infra/examples/mig-parted-config.yaml) for MIG partitioning.

```bash
helm upgrade --install robot-infra charts/robot-infra \
  --namespace robot-dev --create-namespace \
  --set gpu.resourceName=nvidia.com/mig-1g.5gb \
  --set rootlessDocker.enabled=true
```

### 4. Shared Isaac Sim PVCs

```bash
helm upgrade --install robot-infra charts/robot-infra \
  --namespace robot-dev --create-namespace \
  --set storage.sharedIsaacPvc.enabled=true \
  --set storage.sharedIsaacAssetsPvc.enabled=true
```

## Accessing the Desktop

- **WebRTC / WebSockets**: Open `http://<ingress-host>/` (default `selkies.local`) or port-forward `8080`.
- **SSH**: Connect via port `2222` or WebSocket path `/ssh` on port `2223`.
- **XRDP**: Connect via RDP client to port `3389`.

## Verification

Validate chart linting and namespace-scoping across all 4 deployment profiles:

```bash
bash scripts/verify-helm-scope.sh
```
