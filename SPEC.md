# `robot-infra` 核心功能規格書（Core Functional Specification）

> **基準版本**：`origin/main` (`2bbc746`) · **架構代號**：`v6`（Unified Zenoh `rmw_zenoh_cpp` + Selkies 2.3.0 Rust + Dual-Flavor）
> **相關文件**：[README.md](./README.md) · [docs/MANUAL.md](./docs/MANUAL.md)

---

## 1. 系統定位與核心架構

`robot-infra` 為面向 **Air-Gapped（離線內網）多租戶 GPU 開發環境** 的機器人模擬與雲端桌面基礎設施，目標是在 Kubernetes（MIG GPU 切分）與單機 Docker 環境中，為每位開發者提供可透過瀏覽器存取的 3D 模擬桌面、Rootless GPU 容器、統一 Zenoh ROS 2 通訊匯流排與 AI 輔助 3D 資產管線。

### 1.1 Dual-Flavor 映像規格

| 項目 | `fritingo/robot-infra:selkies-v7`（預設） | `fritingo/robot-infra:egl-v7`（備用） |
| :--- | :--- | :--- |
| **建置檔** | [docker/Dockerfile.selkies](./docker/Dockerfile.selkies) | [docker/Dockerfile.egl](./docker/Dockerfile.egl) |
| **基底映像** | `ubuntu:24.04`（純淨系統） | `ghcr.io/selkies-project/nvidia-egl-desktop:24.04-20250427` |
| **串流引擎** | **Selkies 2.3.0（Rust 原生輸入管線）** + `SELKIES_WEB_ROOT=/opt/selkies/web-patched` | 內建 `selkies-gstreamer` + `nginx` |
| **桌面環境** | XFCE4 + `Xvfb -r` + `keyboards.xml`（停用雙重自動重複）；支援 `SELKIES_WAYLAND=true`（`labwc` + `xwayland`） | KDE Plasma |
| **ROS 2 / Zenoh** | ROS 2 Jazzy + `rmw_zenoh_cpp` + `/opt/robot-infra/zenoh-overlay/jazzy` + `rmw_zenohd` | ROS 2 Jazzy + `rmw_zenoh_cpp` + `/opt/robot-infra/zenoh-overlay/jazzy` + `rmw_zenohd` |
| **主要用途** | 多租戶瀏覽器遠端桌面（WebRTC/WebSockets）、Blender 4.5.17 + MCP、Isaac Sim 6.2 | 相容性備援映像（`NGINX_PORT=8080`, `SELKIES_PORT=8081`） |

---

## 2. 功能需求（Functional Requirements: `FR-01` ~ `FR-08`）

### `FR-01` 瀏覽器遠端桌面與輸入防護（Selkies 2.3.0 Rust）
- **需求**：提供低延遲 WebRTC / WebSockets 遠端桌面，支援 3D/GL/Vulkan 硬體加速渲染，並防止瀏覽器端卡鍵（Stuck Keyboard）。
- **實作**：
  - `selkies-v7` 採用 Selkies 2.3.0（Rust）搭配 `SELKIES_WEB_ROOT=/opt/selkies/web-patched`（`selkies-core.js` 含焦點遺失 / IME 組字 / 心跳釋放保護）。
  - X11 模式以 `Xvfb -r` 停用原生雙重自動重複，並透過 XFCE `keyboards.xml` 統一鍵盤重複行為；亦支援 `SELKIES_WAYLAND=true` 切換至 `labwc` + `xwayland`。
  - 內建 `config/nvidia_icd.json`、`config/10_nvidia.json` 與 `config/nvidia_layers.json`，並由 `config/99-robotics-env.sh` 自動偵測 `${XDG_RUNTIME_DIR}/selkies-*/Xauthority`。

### `FR-02` Unified Zenoh ROS 2 通訊匯流排（`rmw_zenoh_cpp`）
- **需求**：所有 ROS 2 節點（主機、Podman 容器、K8s Sidecar、實體機器人）統一使用 `rmw_zenoh_cpp` 進行跨網路與跨容器通訊，取代傳統 Fast DDS Multicast。
- **實作**：
  - 預設環境變數：`RMW_IMPLEMENTATION=rmw_zenoh_cpp`、`ZENOH_SESSION_CONFIG_URI=/etc/ros/zenoh-session.json5`。
  - `zenoh-session.json5` 設定本地端 `connect` 至 `tcp/127.0.0.1:7447`（Pod 內 `zenoh-router` 或單機 `rmw_zenohd`）。
  - 單機 Docker 模式由 `supervisord` 啟動本地 `rmw_zenohd`；K8s 模式由 `zenoh-router` Sidecar 接管 `7447`（TCP）與 `7448`（WebSocket）。

### `FR-03` Kubernetes `zenoh-router` Sidecar 與中心 Hub 拓撲
- **需求**：在 K8s Pod 中將 ROS 2 路由與使用者桌面解耦，支援多租戶安全上行至中心 Zenoh Hub。
- **實作**：
  - Sidecar 腳本 [scripts/start-zenoh-sidecar.sh](./scripts/start-zenoh-sidecar.sh) 依據 [config/zenoh-router-pod.json5](./config/zenoh-router-pod.json5) 啟動 `zenohd`，對內監聽 `127.0.0.1:7447`（供桌面與 Podman `host` 網路連線），對外透過 mTLS/TLS 連線至中心 Zenoh Hub（`charts/robotics-infra`）。
  - Hub 端設定（[config/zenoh-hub.json5](./config/zenoh-hub.json5) 與 `charts/robotics-infra/templates/zenoh-hub-configmap.yaml`）實作白名單 ACL（`hub_whitelist`）與影像主題降採樣（Downsampling，`0/**/sensor_msgs::msg::dds_::Image_/**`）。

### `FR-04` Rootless GPU 容器與 Podman Jazzy Zenoh Overlay（`mig-podman`）
- **需求**：允許使用者在無特權（Rootless）Pod 中執行 GPU 加速的 ROS 2 / Isaac / 自訂容器，並自動繼承 Unified Zenoh 設定。
- **實作**：
  - [scripts/mig-podman](./scripts/mig-podman) 封裝 `podman run`，自動注入 `--net=host`、GPU/Vulkan/EGL 裝置、`${XDG_RUNTIME_DIR}/selkies-*/Xauthority`、`RMW_IMPLEMENTATION=rmw_zenoh_cpp` 與 `ZENOH_SESSION_CONFIG_URI=/etc/ros/zenoh-session.json5`。
  - 當偵測到 `ROS_DISTRO=jazzy`（或映像名稱含 `jazzy` / `MIG_PODMAN_ZENOH=1`）時，唯讀掛載主機 `/opt/robot-infra/zenoh-overlay/jazzy` 並注入 `AMENT_PREFIX_PATH` 與 `LD_LIBRARY_PATH`，使任意 Jazzy 容器免重編譯即可使用 `rmw_zenoh_cpp`。

### `FR-05` 實體機器人橋接與安全防護（`ros-bridge`）
- **需求**：提供 CLI 工具管理遠端 Zenoh Router 連線、主題降採樣與安全狀態檢查。
- **實作**：
  - [scripts/ros-bridge](./scripts/ros-bridge) 支援 `connect`、`status`、`check`、`disconnect` 等子命令，管理實體機器人 Zenoh 路由與影像頻寬保護。

### `FR-06` Blender 4.5 + MCP → Isaac Sim 6.2 → ROS 2 管線
- **需求**：支援透過 Model Context Protocol (MCP) 由 AI 驅動 Blender 4.5.17 建模與匯出 USD，並在 Isaac Sim 6.2 中載入模擬與發布 ROS 2 感測器資料。
- **實作**：
  - 內建 Blender 4.5.17 LTS 與 `mcp-for-blender`（`1.30.0`），透過 [scripts/blender-mcp-launch](./scripts/blender-mcp-launch) 啟動。
  - [scripts/launch-isaac-sim](./scripts/launch-isaac-sim) 負責啟動 Isaac Sim 6.2（含 Vulkan ICD 與 `Xauthority` 偵測），並於 `ISAAC_ENABLE_ROS2_BRIDGE=1` 時設定 ROS 2 環境。

### `FR-07` Air-Gapped Base64 分塊離線交付
- **需求**：在無 Docker Registry 連線的離線內網中，提供可驗證完整性的分塊映像交付機制。
- **實作**：
  - `selkies-v7` 切分為 `selkies-v7_00` ~ `selkies-v7_02`（共 3 塊）；`egl-v7` 切分為 `egl-v7_00` ~ `egl-v7_07`（共 8 塊），皆附帶 SHA256 校驗碼，透過 `cat <prefix>_* | base64 -d | docker load` 還原。

### `FR-08` 可觀測性與監控匯出
- **需求**：提供 Zenoh Router、WebRTC/Turn 與 GPU/Pod 狀態指標。
- **實作**：
  - `charts/robotics-infra/files/robot_metrics_exporter.py` 與 `monitoring/` 提供 Prometheus 指標匯出，檢查 `zenoh_bridge:7447` 與 `zenoh_ws:7448` TCP 存活狀態。

---

## 3. 介面規格（Ports, CLIs, Environment Variables）

### 3.1 網路埠（Ports）

| Port | 協定 | 服務 | 說明 |
| :--- | :--- | :--- | :--- |
| `8080` | TCP (HTTP/WS) | Selkies 2.3.0 / `nginx` (`egl-v7`) | 瀏覽器遠端桌面入口與 `/api/health` |
| `8081` | TCP | `selkies-gstreamer` (`egl-v7` 內部) | `egl-v7` 內部串流埠（避免與 `nginx` 8080 碰撞） |
| `7447` | TCP | `zenohd` / `rmw_zenohd` | 本地與叢集 Zenoh Router 通訊埠 |
| `7448` | TCP (WS) | `zenohd` WebSocket | Zenoh WebSocket 橋接埠 |
| `50000-51000` | UDP | WebRTC ICE/RTP | 客戶端直連節點媒體串流範圍 |
| `3478` | UDP/TCP | `coturn` | Air-Gapped 環境 TURN 中繼伺服器 |

### 3.2 核心 CLI 工具

| CLI | 路徑 | 用途 |
| :--- | :--- | :--- |
| `mig-podman` | [scripts/mig-podman](./scripts/mig-podman) | Rootless GPU Podman 封裝（自動注入 Vulkan/X11/Zenoh Overlay） |
| `ros-bridge` | [scripts/ros-bridge](./scripts/ros-bridge) | Zenoh 實體機器人連線與降採樣管理 |
| `launch-isaac-sim` | [scripts/launch-isaac-sim](./scripts/launch-isaac-sim) | Isaac Sim 6.2 啟動器（Vulkan/X11/ROS 2 Bridge） |
| `blender-mcp-launch` | [scripts/blender-mcp-launch](./scripts/blender-mcp-launch) | Blender 4.5.17 + `mcp-for-blender` 啟動器 |
| `start-zenoh-sidecar.sh` | [scripts/start-zenoh-sidecar.sh](./scripts/start-zenoh-sidecar.sh) | K8s `zenoh-router` Sidecar 啟動腳本 |

### 3.3 關鍵環境變數

- `RMW_IMPLEMENTATION=rmw_zenoh_cpp`
- `ZENOH_SESSION_CONFIG_URI=/etc/ros/zenoh-session.json5`
- `SELKIES_WEB_ROOT=/opt/selkies/web-patched`
- `SELKIES_WAYLAND=true|false`（`selkies-v7` 切換 `labwc` + `xwayland`）
- `SELKIES_USE_CPU=true|false`（無 GPU 測試/CPU fallback）
- `MIG_PODMAN_ZENOH=1`（強制為容器注入 Jazzy Zenoh Overlay）
- `ISAAC_ENABLE_ROS2_BRIDGE=1`（啟用 Isaac Sim 6.2 ROS 2 Bridge 環境）

---

## 4. 非功能性與安全基準（`NFR-01` ~ `NFR-05`）

- **`NFR-01` 離線可運行性（Air-Gapped）**：所有基礎映像、Python/Node 套件、Zenoh Overlay 與 Blender/MCP 皆於建置期封裝，運行期不依賴外部網際網路。
- **`NFR-02` Namespace 隔離**：Helm Charts 與 Kustomize 清單不得包含 Cluster-Scoped 資源（由 [deploy/verify-helm-namespace-scope.sh](./deploy/verify-helm-namespace-scope.sh) 驗證 0 個叢集層級資源）。
- **`NFR-03` 最小權限容器安全**：Pod 預設以非特權使用者（`ubuntu`）運行，透過 `podman-rootless.json` Seccomp Profile 支援 Rootless Podman（註：Helm 預設值待修正，見第 7 節）。
- **`NFR-04` 頻寬保護**：Zenoh Hub 對高頻影像主題（`Image_`）強制執行降採樣，防止單一相機串流癱瘓多租戶網路。
- **`NFR-05` 輸入穩定性**：`Xvfb -r`、`keyboards.xml` 與 `selkies-core.js` 三層防護確保 `auto repeat: off` 與焦點切換不殘留按鍵狀態。

---

## 5. 驗收標準（Acceptance Criteria: `AC-01` ~ `AC-07`）

| 編號 | 驗收項目 | 驗證方式與預期結果 |
| :--- | :--- | :--- |
| `AC-01` | 靜態語法與 Chart 檢查 | `bash -n`、`python3 -m py_compile`、`helm lint`、`helm template`、`kubectl kustomize k8s/base` 與 `verify-helm-namespace-scope.sh` 全數 PASS。 |
| `AC-02` | Selkies 2.3.0 服務健康 | `GET /api/health` 回傳 `OK`，`selkies --version` 為 `selkies 2.3.0`，日誌顯示載入 `/opt/selkies/web-patched`。 |
| `AC-03` | 輸入防卡鍵基準 | 容器內 `xset q \| grep "auto repeat:"` 回傳 `auto repeat: off`。 |
| `AC-04` | Unified Zenoh RMW 連通 | `RMW_IMPLEMENTATION=rmw_zenoh_cpp`、`rmw_zenohd` 運行中，`ros2 topic pub` 與 `ros2 topic echo --once` 可正常收發訊息。 |
| `AC-05` | 工具鏈可用性 | `mig-podman --help`、`ros-bridge`、`node -v` (`v22.23.5`)、`blender --version` (`Blender 4.5.17 LTS`) 與 `mcp-for-blender` (`1.30.0`) stdio 握手皆正常。 |
| `AC-06` | Wayland 模式切換 | `SELKIES_WAYLAND=true` 下 `labwc`、`wlr-randr` 與 `xdpyinfo -display :0` 正常運作。 |
| `AC-07` | GPU Vulkan/EGL 渲染 | 具備相容 NVIDIA 驅動與 `+gfx` MIG Profile 時，`nvidia-smi` 與 `vulkaninfo` 正常列舉裝置。 |

---

## 6. 實測驗證摘要（`2bbc746`）

- **靜態與 Chart 檢查**：`bash -n`、`py_compile`、`helm lint`（3 個 Charts）、`helm template`、`kustomize`、`verify-helm-namespace-scope.sh`（0 個 cluster-scoped 資源）全數 **PASS**。
- **Docker 建置**：`docker build -t fritingo/robot-infra:selkies-v7 -f docker/Dockerfile.selkies .` **PASS**。
- **活體容器測試（`SELKIES_USE_CPU=true`）**：`selkies 2.3.0`、`/api/health`、`auto repeat: off`、`rmw_zenoh_cpp` + `rmw_zenohd` pub/sub、`Blender 4.5.17 LTS`、`mcp-for-blender 1.30.0`、`SELKIES_WAYLAND=true`（`labwc`）全數 **PASS**。（註：測試宿主機因 `nvidia-container-cli` 驅動版本不匹配而跳過 `--gpus all` 硬體測試）。

---

## 7. 已知設計缺陷與改進路線圖（Design Flaws & Improvement Roadmap）

以下彙整自架構稽核與實測驗證之具體技術債與改進方向（依嚴重度排序）：

### 7.1 Critical
1. **Helm `charts/selkies-user/values.yaml` 全域預設 `seccompProfile.type: Unconfined`**：
   - **現況**：`charts/selkies-user/values.yaml:225-226` 將 `podSecurityContext.seccompProfile.type` 設為 `Unconfined`，而 `k8s/base/deployment.yaml:35` 則正確使用 `RuntimeDefault`（僅在需要 Podman 時透過 `k8s/components/seccomp-podman-localhost` 套用 `podman-rootless-seccomp.json`）。
   - **改進方向**：將 Helm 預設 `seccompProfile.type` 改為 `RuntimeDefault`，僅在 `podman.enabled: true` 時切換為 `Localhost`（`podman-rootless-seccomp.json`）。

### 7.2 High
2. **Isaac Sim 6.2 內部 ROS 2 Bridge 與 `rmw_zenoh_cpp` 相容性風險**：
   - **現況**：[scripts/launch-isaac-sim](./scripts/launch-isaac-sim)（`L184-194`）固定匯出 `RMW_IMPLEMENTATION=rmw_zenoh_cpp` 與 `ZENOH_SESSION_CONFIG_URI=/etc/ros/zenoh-session.json5`，但 Isaac Sim 6.2 內建 `isaacsim.ros2.bridge` 自帶 `ros2.core/jazzy/lib`（Fast DDS），可能與系統 `rmw_zenoh_cpp` 發生 C++/Protobuf/Zenoh ABI 衝突或無法載入。
   - **改進方向**：於 `launch-isaac-sim` 啟用 `ISAAC_ENABLE_ROS2_BRIDGE=1` 時預設使用 `rmw_fastrtps_cpp`（鎖定 `127.0.0.1`），或針對 Isaac Sim 6.2 內建 Python/函式庫完成 `rmw_zenoh_cpp` 相容性實測並明訂支援矩陣。
3. **`mig-podman` Zenoh Overlay 與 Jazzy / Ubuntu 24.04 ABI 強耦合**：
   - **現況**：[scripts/mig-podman](./scripts/mig-podman)（`L277-297`）在 `MIG_PODMAN_ZENOH=1` 或映像含 `jazzy` 時直接注入 `/opt/robot-infra/zenoh-overlay/jazzy` 至 `LD_LIBRARY_PATH` 與 `AMENT_PREFIX_PATH`，未檢查容器內 `/etc/os-release`（`VERSION_CODENAME=noble`）或實際 `ROS_DISTRO`，非 Jazzy / 非 Ubuntu 24.04 容器將發生符號/ABI 錯誤。
   - **改進方向**：注入前先檢查 `/etc/os-release` 與 `ROS_DISTRO=jazzy`，不符時輸出警告並略過 Overlay 掛載，避免破壞容器 `LD_LIBRARY_PATH`。
4. **Zenoh Hub `0/` Domain 硬編碼與共用 `hub_whitelist` ACL**：
   - **現況**：[config/zenoh-hub.json5](./config/zenoh-hub.json5)（`L21-63`）與 `charts/robotics-infra/templates/zenoh-hub-configmap.yaml`（`L57-107`）將所有 `all_sessions` 綁定至單一共用 `hub_whitelist`，缺乏跨使用者 Namespace 隔離；且 `allow_whitelisted_topics` 硬編碼 `0/` 前綴，若 `ROS_DOMAIN_ID != 0` 將無法匹配。
   - **改進方向**：參數化 `ROS_DOMAIN_ID`（或於規格中明訂僅支援 Domain `0`），並於多租戶隔離需求出現時導入 `0/<user>/**` 前綴原則。

### 7.3 Medium
5. **根目錄遺留檔案與舊版修補腳本未清理**：
   - **現況**：根目錄仍存在舊版 `Dockerfile`（`v5` / `SELKIES_VERSION=2.2.1`）、`scripts/patch-selkies-input.py`（及 `scripts/__pycache__/`），以及未被 `docker/Dockerfile.*` 使用的 `package.json`、`server.js`、`project-overview.html`。
   - **改進方向**：將上述遺留檔案移至 `legacy/` 或移除，保持倉庫整潔。
6. **Helm `Chart.yaml` 元資料過時**：
   - **現況**：`charts/selkies-user/Chart.yaml`（`L3,6`）與 `charts/robotics-infra/Chart.yaml`（`L6`）仍標示 `Selkies v2.2.1` 與 `appVersion: "5.0.0"`，與 `selkies-v7`（2.3.0）及 `v6` 架構不符。
   - **改進方向**：將 `Chart.yaml` 的 `appVersion` 與 `description` 更新為 `v6` / `Selkies 2.3.0`。
7. **部分 HTML 靜態文件仍有舊版 Fast DDS / 2.2.1 殘留**：
   - **現況**：`docs/index.html`、`docs/reference.html`、`docs/operations.html` 與 `docs/assets/manual-data.js` 仍存有 `rmw_fastrtps_cpp`、`fastdds.xml` 與 `Selkies v2.2.1` 敘述。
   - **改進方向**：分批將剩餘 HTML 與 `manual-data.js` 同步為 `rmw_zenoh_cpp` 與 `Selkies 2.3.0`。
8. **`verify-helm-namespace-scope.sh` 缺少執行權限 (`+x`)**：
   - **現況**：[deploy/verify-helm-namespace-scope.sh](./deploy/verify-helm-namespace-scope.sh) 缺少 `+x` 權限，直接執行 `./deploy/verify-helm-namespace-scope.sh` 會失敗，需以 `bash` 呼叫。
   - **改進方向**：補上 `chmod +x deploy/verify-helm-namespace-scope.sh`。
