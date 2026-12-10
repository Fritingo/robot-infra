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

## Multi-User Deployment

Deploy multiple isolated users in a single Helm release via `users.<name>` overrides (with `subdomain` or `subfolder` ingress routing):

```bash
helm upgrade --install robot-infra charts/robot-infra \
  --namespace robot-dev --create-namespace \
  --set users.user1.user.rosDomainId=1 \
  --set users.user2.user.rosDomainId=2 \
  --set users.user2.gpu.enabled=false
```

Or render and apply the pre-configured per-user manifests (`examples/users/user1.yaml`, `examples/users/user2.yaml`):

```bash
bash scripts/render-users.sh robot-dev
kubectl apply -f examples/manifests/user1.yaml -f examples/manifests/user2.yaml
```

## Accessing the Desktop

- **Selkies (`/`)**: Open `http://<user>.robot.local/` (subdomain) or `http://robot.local/<user>/` (subfolder).
- **SSH (`/ssh`)**: Connect over WebSocket using `websocat`:
  ```bash
  ssh -o ProxyCommand="websocat -b ws://user1.robot.local/ssh" user1@localhost
  ```
- **RDP (`/rdp`)**: Tunnel XRDP over WebSocket using `websocat` and connect your RDP client to `localhost:13389`:
  ```bash
  websocat -b tcp-listen:127.0.0.1:13389 ws://user1.robot.local/rdp
  ```

## Verification

Validate chart linting and namespace-scoping across all 4 deployment profiles:

```bash
bash scripts/verify-helm-scope.sh
```
