# robot-infra

單一映像檔、單一 Namespace 的 Kubernetes GPU 遙控桌面環境，專為 ROS 2、Blender 與 Isaac Sim 開發設計。

## 核心架構與原則

- **單一容器映像檔 (`docker.io/fritingo/robot-infra:minimal`)**：整合桌面串流、開發工具與容器執行環境，零 Sidecar。
- **單一 Namespace Helm Chart (`charts/robot-infra`)**：100% Namespace-scoped（零 Cluster-scoped 資源），支援全卡 GPU、NVIDIA MIG 或純 CPU 模式。
- **ROS 2 預設 FastDDS**：採用 `rmw_fastrtps_cpp` 搭配 `127.0.0.1` UDPv4 本機通訊，無需額外 Zenoh 代理。
- **單一 Ingress 入口**：透過 WebSocket 同時暴露 `/`（Selkies 桌面）、`/ssh`（OpenSSH）與 `/rdp`（XRDP）。

## 核心功能一覽

| 模組 | 技術與預設配置 | 說明 |
| :--- | :--- | :--- |
| 遙控桌面 | Selkies 2.3.0 (`8080`) / XRDP (`3389`) | 支援 WebRTC / WebSockets 與 Wayland，Ingress 暴露 `/` 與 `/rdp` |
| 遠端連線 | OpenSSH (`2222`) / WS Proxy (`2223`) | 支援直連與 Ingress `/ssh` WebSocket 通道 |
| 機器人開發 | ROS 2 Jazzy (`rmw_fastrtps_cpp`) | 預設 FastDDS `127.0.0.1` UDPv4，開箱即用 |
| 3D 與模擬 | Blender 4.5 LTS + MCP、Isaac Sim 6.2 | 支援 USD 匯出、`launch-isaac-sim` 與 ROS 2 Bridge |
| 容器執行 | Rootless Docker (`mig-podman`) | 支援 GPU / `nvidia-smi` 穿透與無 Volume 自動 `vfs` 降級 |
| 多用戶與儲存 | `users.<name>`、By-User PVC | 支援 Subdomain / Subfolder 路由與獨立 / 共享 PVC |

## 快速開始

### 1. 本機 Docker (GPU)

```bash
docker run -d --name robot-infra \
  --gpus all --shm-size=8g \
  --security-opt seccomp="$(pwd)/charts/robot-infra/files/podman-rootless-seccomp.json" \
  --security-opt apparmor=unconfined \
  --cap-drop=ALL --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \
  -v robot-podman-storage:/home/ubuntu/.local/share/containers \
  --device /dev/net/tun:/dev/net/tun \
  -p 8080:8080 -p 3389:3389 -p 2222:2222 \
  -e NVIDIA_DRIVER_CAPABILITIES=all \
  -e USER_NAME=dio \
  -e SELKIES_BASIC_AUTH_USER=dio \
  -e SELKIES_BASIC_AUTH_PASSWORD=changeme \
  -e PASSWD=changeme \
  docker.io/fritingo/robot-infra:minimal
```

> 離線 Base64 還原（`fritingo/robot-infra:minimal_00..02`，tar SHA256 `c42d0214db68bf6c211c31d40bb178461390ce31919cb00194d0382a87804c52`）：`cat minimal_* | base64 -d | docker load`

### 2. Helm 單用戶部署 (GPU)

```bash
helm upgrade --install robot-infra charts/robot-infra \
  --namespace robot-dev --create-namespace \
  --set user.auth.password="your-secure-password"
```

### 3. Helm 多用戶部署

```bash
helm upgrade --install robot-infra charts/robot-infra \
  --namespace robot-dev --create-namespace \
  -f examples/users/user1.yaml -f examples/users/user2.yaml
```

## 詳細操作指南

- [Selkies 桌面、XRDP 與 SSH 連線指南](doc/selkies-rdp-ssh.md)
- [ROS 2 FastDDS 與 Rootless Docker 指南](doc/ros2-rootless-docker.md)
- [Blender 4.5 LTS 與 Isaac Sim 6.2 指南](doc/blender-isaac-sim.md)
- [Helm 多用戶部署與 By-User PVC 指南](doc/helm-multiuser-pvc.md)
