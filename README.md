# `robot-infra` — Air-Gapped 多租戶 GPU 機器人開發與模擬平台（`v8`）

面向離線內網 Kubernetes（MIG GPU 切分）與單機 Docker 的機器人基礎設施：**Selkies 2.3.0 (Rust) / EGL 雙風味遠端桌面**、**Unified Zenoh (`rmw_zenoh_cpp`)**、**Rootless GPU Podman** 與 **Blender 4.5 + MCP → Isaac Sim 6.2 → ROS 2** 管線。

## 文件導覽

| 文件 | 說明 |
| :--- | :--- |
| [README.md](./README.md) | 專案總覽、架構說明、快速開始（本文件） |
| [SPEC.md](./SPEC.md) | 功能規格（FR/NFR/AC、介面）與設計缺陷處置紀錄 |
| [docs/MANUAL.md](./docs/MANUAL.md) | 完整操作手冊（部署、MIG/Podman、Zenoh、Seccomp、排障） |
| [docs/index.html](./docs/index.html) | 互動式網頁手冊入口 |
| [docs/blender-isaac-ros.html](./docs/blender-isaac-ros.html) | Blender + MCP → Isaac Sim → ROS 2 串接指南 |

## 架構說明

```mermaid
flowchart TB
    B["Browser"] -->|"HTTPS 443"| IN["Ingress-NGINX :443"]
    IN -->|"/ (Web 桌面)"| SK
    IN -->|"/ssh (WebSocket)"| SSH["websocat :2223 → sshd :2222"]
    IN -->|"/zenoh (WSS, Basic Auth)"| ZP["zenoh-ws-auth-proxy :7448"]

    subgraph POD["per-user Pod (selkies-user)"]
        SK["Selkies 2.3.0 Rust / EGL flavor :8080"]
        subgraph ROS["ROS 2 Jazzy"]
            RN["rmw_zenoh_cpp nodes"] --> ZR["pod-local zenoh-router 127.0.0.1:7447"]
        end
        BL["Blender 4.5 + mcp-for-blender :9876"] --> IS["Isaac Sim 6.2<br/>bundled Fast DDS bridge<br/>(ISAAC_ROS2_RMW)"]
        PM["rootless Podman via mig-podman<br/>(jazzy + noble overlay)"] --> ZR
        SK --- BL
        ZP --> ZR
    end

    subgraph INFRA["namespace: robotics-infra"]
        RTC["rtc-config (iceServers 空)"]
        HUB["Zenoh Hub<br/>domain-parameterized ACL + tenant isolation"]
        NP["NetworkPolicy"]
        MON["monitoring (Prometheus / Grafana)"]
    end

    ZR -->|"mTLS / WSS"| HUB
    SK -.-> RTC
    POD -.-> NP
    POD -.-> MON
```

## Flavor 與離線 Base64 分塊

| Flavor | 映像標籤 | 基底與串流 | 分塊 | 完整 tar SHA256 |
| :--- | :--- | :--- | :--- | :--- |
| **Selkies（預設）** | `fritingo/robot-infra:selkies-v9` | `ubuntu:24.04` + XFCE4 + Selkies 2.3.0 (Rust) + XRDP，支援 `SELKIES_WAYLAND=true` | `selkies-v9_NN`（共 `2` 塊） | `6e6f6e4a52fe68f438df93e2a1d3babad2ecd00b48bd78dd23b0f496f67e3af6` |
| **EGL（備用）** | `fritingo/robot-infra:egl-v9` | `nvidia-egl-desktop:24.04` + `selkies-gstreamer` + `nginx` + XRDP | `egl-v9_NN`（共 `5` 塊） | `1b00c095942784f4ad7e640235071e1fcea08b4ef09791d8ccb31bb006456a06` |

還原：`cat selkies-v9_* | base64 -d | docker load`（EGL 同理改前綴）。

## v8 重點改進

- **Seccomp**：預設 `RuntimeDefault`；僅 `podman.enabled=true` 才用 `Localhost`（`podman-rootless-seccomp.json`）。
- **Zenoh Hub**：`ROS_DOMAIN_ID` 參數化（不再硬編碼 `0/`），可選 `rosZenohHub.acl.tenants` 租戶隔離（需 usrpwd 憑證）。
- **`ISAAC_ROS2_RMW`**：Isaac 內建 bridge 為 Fast DDS，`auto` 於啟用 bridge 時切 `rmw_fastrtps_cpp`（`ISAAC_DRY_RUN=1` 可預覽）。
- **`mig-podman` 防呆**：僅 jazzy + noble 映像才注入 Zenoh overlay，其餘警告略過（`MIG_PODMAN_ZENOH_FORCE=1` 覆寫）。
- **遺留清理**：移除根目錄 `Dockerfile`、`package.json`、`server.js`、`patch-selkies-input.py` 等；文件與 Chart 中繼資料同步 v8。

## 快速開始

```bash
# 1. 單機 Docker（離線請先還原分塊）
docker run -d --name robot-dev --gpus all -p 8080:8080 -p 7447:7447 \
  -e NVIDIA_DRIVER_CAPABILITIES=all fritingo/robot-infra:selkies-v9
curl http://localhost:8080/api/health        # 瀏覽器開啟 http://localhost:8080

# 2. Kubernetes（Helm）
helm upgrade --install robotics-infra ./charts/robotics-infra -n robotics --create-namespace
helm upgrade --install user-alice ./charts/selkies-user -n robotics \
  --set image.tag=selkies-v9 --set user.auth.webPassword='<密碼>'
# 需 Rootless Podman：加 --set podman.enabled=true，並先在節點放置
# /var/lib/kubelet/seccomp/podman-rootless-seccomp.json

# 3. Blender → Isaac Sim → ROS 2（容器內）
blender-mcp-launch                           # Blender + MCP (127.0.0.1:9876)
ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim  # auto → Fast DDS（僅 127.0.0.1）
ros2 topic list                              # 預設 rmw_zenoh_cpp
```

> Isaac 內建 bridge 與 Zenoh 節點互通，需 pod 內 `rmw_fastrtps_cpp` 節點或 fastrtps↔zenoh 中繼節點。

## 離線保證、低延遲調校與 XRDP

- **純內網 / 離線保證（Air-Gapped）**：映像內建 `/etc/selkies/rtc-config.json`（`{"iceServers": []}`），搭配 `SELKIES_AIRGAPPED=true` 與 `SELKIES_DISABLE_INTERNAL_TURN=true`，徹底禁止接觸外網 STUN/TURN。可用 `docker run --network none` 或 `--internal` 網路驗證零外連啟動與 `/api/health` 正常。
- **Docker 延遲診斷與低延遲參數**：
  - 若出現 **NVML mismatch**（驅動/函式庫版本不符）或無 GPU，Selkies 會自動退回 **CPU x264** 編碼（延遲較高）。
  - **WebRTC NAT vs WebSockets/UDPMUX**：Docker 預設 bridge NAT 會阻擋 WebRTC UDP，導致退回 TCP/WebSockets 或卡頓；建議在內網使用 `webrtc-udp-mux`（直連 `UDP` 埠）或 `--network host`。
  - **低延遲 `docker run` 建議參數**：`-e SELKIES_WEBRTC_PACER=false -e SELKIES_FRAMERATE=30 -e SELKIES_VIDEO_BITRATE=4000`（純 CPU 環境可再加 `-e SELKIES_ENCODER=jpeg` 降低編碼延遲）。
- **XRDP 遠端桌面（Port `3389`）與延遲比較**：
  - 設定 `-e XRDP_ENABLED=true -e XRDP_PORT=3389`（Helm 可設 `--set xrdp.enabled=true`）並開放 `3389/TCP`。
  - 使用 `xfreerdp`、Remmina 或 Windows 遠端桌面連線至 `<host>:3389`，帳號 `ubuntu`、密碼為 `PASSWD`（或 `LINUX_PASSWORD`）。
  - **延遲比較**：Selkies（`:8080`）走 WebRTC/GPU 硬體編碼，適合 3D/Isaac Sim/Blender 高幀率互動；XRDP（`:3389`）走傳統 RDP 繪圖指令，純 CPU 辦公/終端機操作體感延遲更低且無瀏覽器 WebRTC NAT 問題。

## 目錄總覽

| 目錄 | 用途 |
| :--- | :--- |
| [docker/](./docker/) | `Dockerfile.selkies`（`selkies-v9`）、`Dockerfile.egl`（`egl-v9`） |
| [charts/](./charts/) | Helm：`robotics-infra`、`selkies-user`、`coturn-infra` |
| [k8s/](./k8s/) | Kustomize 基底與元件（`flavor-egl`、`seccomp-podman-localhost` 等） |
| [config/](./config/) | `zenoh-session/router-pod/hub.json5`、Vulkan/EGL ICD、環境設定 |
| [scripts/](./scripts/) | `mig-podman`、`ros-bridge`、`launch-isaac-sim`、`blender-mcp-launch`、`start-zenoh-sidecar.sh` |
| [supervisor/](./supervisor/) | `supervisord` 服務設定 |
| [deploy/](./deploy/) | 部署腳本、`manage-user.sh`、`verify-helm-namespace-scope.sh` |
| [monitoring/](./monitoring/) | Prometheus 匯出器、告警與 Grafana |
| [docs/](./docs/) | `MANUAL.md` 與網頁文件 |

> 根目錄已不再有 `Dockerfile`、`package.json`、`server.js`；映像一律由 `docker/` 建置。
