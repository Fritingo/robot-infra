# `robot-infra` 核心功能規格書（Core Functional Specification）

> **基準版本**：`main`（v8 修復合併後）· **架構代號**：`v8`（Unified Zenoh `rmw_zenoh_cpp` + Selkies 2.3.0 Rust + Dual-Flavor）
> **相關文件**：[README.md](./README.md) · [docs/MANUAL.md](./docs/MANUAL.md)

---

## 1. 系統定位與核心架構

`robot-infra` 為面向 **Air-Gapped（離線內網）多租戶 GPU 開發環境** 的機器人模擬與雲端桌面基礎設施，目標是在 Kubernetes（MIG GPU 切分）與單機 Docker 環境中，為每位開發者提供可透過瀏覽器存取的 3D 模擬桌面、Rootless GPU 容器、統一 Zenoh ROS 2 通訊匯流排與 AI 輔助 3D 資產管線。

### 1.1 Dual-Flavor 映像規格

| 項目 | `fritingo/robot-infra:selkies-v8`（預設） | `fritingo/robot-infra:egl-v8`（備用） |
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
  - `selkies-v8` 採用 Selkies 2.3.0（Rust）搭配 `SELKIES_WEB_ROOT=/opt/selkies/web-patched`（`selkies-core.js` 含焦點遺失 / IME 組字 / 心跳釋放保護）。
  - X11 模式以 `Xvfb -r` 停用原生雙重自動重複，並透過 XFCE `keyboards.xml` 統一鍵盤重複行為；亦支援 `SELKIES_WAYLAND=true` 切換至 `labwc` + `xwayland`。
  - 內建 `config/nvidia_icd.json`、`config/10_nvidia.json` 與 `config/nvidia_layers.json`，並由 `config/99-robotics-env.sh` 自動偵測 `${XDG_RUNTIME_DIR}/selkies-*/Xauthority`。

### `FR-02` Unified Zenoh ROS 2 通訊匯流排（`rmw_zenoh_cpp`）
- **需求**：所有 ROS 2 節點（主機、Podman 容器、K8s Sidecar、實體機器人）統一使用 `rmw_zenoh_cpp` 進行跨網路與跨容器通訊，取代傳統 DDS Multicast（Isaac Sim 內建 bridge 例外，見 `FR-06`）。
- **實作**：
  - 預設環境變數：`RMW_IMPLEMENTATION=rmw_zenoh_cpp`、`ZENOH_SESSION_CONFIG_URI=/etc/ros/zenoh-session.json5`。
  - `zenoh-session.json5` 設定本地端 `connect` 至 `tcp/127.0.0.1:7447`（Pod 內 `zenoh-router` 或單機 `rmw_zenohd`）。
  - 單機 Docker 模式由 `supervisord` 啟動本地 `rmw_zenohd`；K8s 模式由 `zenoh-router` Sidecar 接管 `7447`（TCP）與 `7448`（WebSocket）。

### `FR-03` Kubernetes `zenoh-router` Sidecar 與中心 Hub 拓撲
- **需求**：在 K8s Pod 中將 ROS 2 路由與使用者桌面解耦，支援多租戶安全上行至中心 Zenoh Hub。
- **實作**：
  - Sidecar 腳本 [scripts/start-zenoh-sidecar.sh](./scripts/start-zenoh-sidecar.sh) 依據 [config/zenoh-router-pod.json5](./config/zenoh-router-pod.json5) 啟動 `zenohd`，對內監聽 `127.0.0.1:7447`（供桌面與 Podman `host` 網路連線），對外透過 mTLS/TLS 連線至中心 Zenoh Hub（`charts/robotics-infra`）。
  - Hub 端設定（[config/zenoh-hub.json5](./config/zenoh-hub.json5) 與 `charts/robotics-infra/templates/zenoh-hub-configmap.yaml`）實作白名單 ACL（`hub_whitelist`）與影像主題降採樣（Downsampling）。設定檔為範本，`__ROS_DOMAIN_ID__` 由 `start-zenoh-sidecar.sh` / supervisor 以 `ROS_DOMAIN_ID`（預設 `0`、僅數字）渲染；Helm `rosZenohHub.domainId` 同步，`allowedTopics` 為 domain 相對路徑。
  - 選配租戶隔離 `rosZenohHub.acl.tenants: [{name, topicPrefix[, username]}]`：每租戶僅可存取 `<domain>/<topicPrefix>/**` 與共用白名單，需 `transport.auth.usrpwd` 字典 Secret（缺少則 Helm 失敗）。

### `FR-04` Rootless GPU 容器與 Podman Jazzy Zenoh Overlay（`mig-podman`）
- **需求**：允許使用者在無特權（Rootless）Pod 中執行 GPU 加速的 ROS 2 / Isaac / 自訂容器，並自動繼承 Unified Zenoh 設定。
- **實作**：
  - [scripts/mig-podman](./scripts/mig-podman) 封裝 `podman run`，自動注入 `--net=host`、GPU/Vulkan/EGL 裝置、`${XDG_RUNTIME_DIR}/selkies-*/Xauthority`、`RMW_IMPLEMENTATION=rmw_zenoh_cpp` 與 `ZENOH_SESSION_CONFIG_URI=/etc/ros/zenoh-session.json5`。
  - 僅當映像 `ROS_DISTRO=jazzy` **且** `/etc/os-release` 為 noble（24.04）時，才唯讀掛載 `/opt/robot-infra/zenoh-overlay/jazzy` 並注入 `AMENT_PREFIX_PATH` 與 `LD_LIBRARY_PATH`；不符則警告並略過（映像自帶 `librmw_zenoh_cpp.so` 時仍僅傳 RMW/ZENOH 環境變數）。`MIG_PODMAN_ZENOH_FORCE=1` 強制注入、`MIG_PODMAN_ZENOH=0` 停用。

### `FR-05` 實體機器人橋接與安全防護（`ros-bridge`）
- **需求**：提供 CLI 工具管理遠端 Zenoh Router 連線、主題降採樣與安全狀態檢查。
- **實作**：
  - [scripts/ros-bridge](./scripts/ros-bridge) 支援 `connect`、`status`、`check`、`disconnect` 等子命令，管理實體機器人 Zenoh 路由與影像頻寬保護。

### `FR-06` Blender 4.5 + MCP → Isaac Sim 6.2 → ROS 2 管線
- **需求**：支援透過 Model Context Protocol (MCP) 由 AI 驅動 Blender 4.5.17 建模與匯出 USD，並在 Isaac Sim 6.2 中載入模擬與發布 ROS 2 感測器資料。
- **實作**：
  - 內建 Blender 4.5.17 LTS 與 `mcp-for-blender`：pip 套件 2.4.1，MCP serverInfo 回報 1.30.0，透過 [scripts/blender-mcp-launch](./scripts/blender-mcp-launch) 啟動。
  - [scripts/launch-isaac-sim](./scripts/launch-isaac-sim) 負責啟動 Isaac Sim 6.2（含 Vulkan ICD 與 `Xauthority` 偵測），並由 `ISAAC_ROS2_RMW=auto|fastrtps|zenoh` 決定 bridge RMW：`auto` + `ISAAC_ENABLE_ROS2_BRIDGE=1` 時改用 Isaac 內建 Fast DDS（`rmw_fastrtps_cpp`，僅 `127.0.0.1` 的產生式 XML）；`ISAAC_DRY_RUN=1` 僅列印環境不啟動。

### `FR-07` Air-Gapped Base64 分塊離線交付
- **需求**：在無 Docker Registry 連線的離線內網中，提供可驗證完整性的分塊映像交付機制。
- **實作**：
  - `selkies-v8` 切分為 `selkies-v8_NN`（共 `3` 塊）；`egl-v8` 切分為 `egl-v8_NN`（共 `8` 塊），完整 tar SHA256 分別為 selkies-v8 `3c4ea1ee1d46a83daf391a23698ed866506b228cbc532b9bba6bd05ed8aa0c56`、egl-v8 `d0109f82f37029c60cc9080fa53e2a7e00a68fc65db7375519665552f73ea04a`，透過 `cat <prefix>_* | base64 -d | docker load` 還原。

### `FR-08` 可觀測性與監控匯出
- **需求**：提供 Zenoh Router、WebRTC/Turn 與 GPU/Pod 狀態指標。
- **實作**：
  - `charts/robotics-infra/files/robot_metrics_exporter.py` 與 `monitoring/` 提供 Prometheus 指標匯出，檢查 `zenoh_bridge:7447` 與 `zenoh_ws:7448` TCP 存活狀態。

---

## 3. 介面規格（Ports, CLIs, Environment Variables）

### 3.1 網路埠（Ports）

| Port | 協定 | 服務 | 說明 |
| :--- | :--- | :--- | :--- |
| `8080` | TCP (HTTP/WS) | Selkies 2.3.0 / `nginx` (`egl-v8`) | 瀏覽器遠端桌面入口與 `/api/health` |
| `8081` | TCP | `selkies-gstreamer` (`egl-v8` 內部) | `egl-v8` 內部串流埠（避免與 `nginx` 8080 碰撞） |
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
- `SELKIES_WAYLAND=true|false`（`selkies-v8` 切換 `labwc` + `xwayland`）
- `SELKIES_USE_CPU=true|false`（無 GPU 測試/CPU fallback）
- `MIG_PODMAN_ZENOH=1|0`（啟用/停用 Zenoh 注入）、`MIG_PODMAN_ZENOH_FORCE=1`（略過 jazzy+noble 檢查強制注入 overlay）
- `ISAAC_ENABLE_ROS2_BRIDGE=1`（啟用 Isaac Sim 6.2 ROS 2 Bridge）、`ISAAC_ROS2_RMW=auto|fastrtps|zenoh`、`ISAAC_DRY_RUN=1`
- `ROS_DOMAIN_ID`（預設 `0`；同時渲染 Zenoh Hub ACL 範本）
- Helm：`rosZenohHub.domainId`、`rosZenohHub.acl.tenants`、`rosZenohHub.acl.usrpwdSecretName`、`podman.enabled`、`podman.seccompProfile`

---

## 4. 非功能性與安全基準（`NFR-01` ~ `NFR-05`）

- **`NFR-01` 離線可運行性（Air-Gapped）**：所有基礎映像、Python/Node 套件、Zenoh Overlay 與 Blender/MCP 皆於建置期封裝，運行期不依賴外部網際網路。
- **`NFR-02` Namespace 隔離**：Helm Charts 與 Kustomize 清單不得包含 Cluster-Scoped 資源（由 [deploy/verify-helm-namespace-scope.sh](./deploy/verify-helm-namespace-scope.sh) 驗證 0 個叢集層級資源）。
- **`NFR-03` 最小權限容器安全**：Pod 預設以非特權使用者（`ubuntu`）運行，Seccomp 預設 `RuntimeDefault`（Helm 與 `k8s/base` 一致）；僅 `podman.enabled=true` 時改用 `Localhost` 的 `podman-rootless-seccomp.json`（節點路徑 `/var/lib/kubelet/seccomp/podman-rootless-seccomp.json`，Kustomize 用 `components/seccomp-podman-localhost`）。
- **`NFR-04` 頻寬保護與隔離**：Zenoh Hub 對高頻影像主題強制降採樣；ACL 隨 `ROS_DOMAIN_ID` 參數化，可選租戶前綴隔離（需 usrpwd 憑證）。
- **`NFR-05` 輸入穩定性**：`Xvfb -r`、`keyboards.xml` 與 `selkies-core.js` 三層防護確保 `auto repeat: off` 與焦點切換不殘留按鍵狀態。

---

## 5. 驗收標準（Acceptance Criteria: `AC-01` ~ `AC-07`）

| 編號 | 驗收項目 | 驗證方式與預期結果 |
| :--- | :--- | :--- |
| `AC-01` | 靜態語法與 Chart 檢查 | `bash -n`、`python3 -m py_compile`、`helm lint`、`helm template`、`kubectl kustomize k8s/base` 與 `verify-helm-namespace-scope.sh` 全數 PASS。 |
| `AC-02` | Selkies 2.3.0 服務健康 | `GET /api/health` 回傳 `OK`，`selkies --version` 為 `selkies 2.3.0`，日誌顯示載入 `/opt/selkies/web-patched`。 |
| `AC-03` | 輸入防卡鍵基準 | 容器內 `xset q \| grep "auto repeat:"` 回傳 `auto repeat: off`。 |
| `AC-04` | Unified Zenoh RMW 連通 | `RMW_IMPLEMENTATION=rmw_zenoh_cpp`、`rmw_zenohd` 運行中，`ros2 topic pub` 與 `ros2 topic echo --once` 可正常收發訊息。 |
| `AC-05` | 工具鏈可用性 | `mig-podman --help`、`ros-bridge`、`node -v` (`v22.23.5`)、`blender --version` (`Blender 4.5.17 LTS`) 與 `mcp-for-blender`（pip 套件 2.4.1，serverInfo 回報 1.30.0） stdio 握手皆正常。 |
| `AC-06` | Wayland 模式切換 | `SELKIES_WAYLAND=true` 下 `labwc`、`wlr-randr` 與 `xdpyinfo -display :0` 正常運作。 |
| `AC-07` | GPU Vulkan/EGL 渲染 | 具備相容 NVIDIA 驅動與 `+gfx` MIG Profile 時，`nvidia-smi` 與 `vulkaninfo` 正常列舉裝置。 |

---

## 6. 驗證方法摘要

驗證依 `AC-01` ~ `AC-07` 執行；本機 GPU 測試受限於 `nvidia-smi` driver/library mismatch 時，改以 `SELKIES_USE_CPU=true` 進行，並於結果中註明。實際結果見 7.2。

---

## 7. 設計缺陷處置紀錄（原「已知設計缺陷與改進路線圖」）

先前路線圖之缺陷已於 v8 全數處置，以下為處置紀錄。驗證證據來自各修復分支的實測（Helm template、dry-run、stub podman、容器內 `rmw_zenohd`）。

### 7.1 處置項目

| # | 缺陷 | 狀態 | 修復方式與檔案 | 驗證證據 | 殘餘限制 |
| :-- | :--- | :--- | :--- | :--- | :--- |
| 1 | Helm 預設 `seccompProfile: Unconfined` | 已修復 | [charts/selkies-user/values.yaml](./charts/selkies-user/values.yaml) 預設 `RuntimeDefault`，`podman.enabled=true` 才用 `Localhost`（`podman-rootless-seccomp.json`）；`templates/deployment.yaml` 單一 `seccompProfile` 鍵；`k8s/base/deployment.yaml` 由 `Unconfined` 修正為 `RuntimeDefault`；[components/seccomp-podman-localhost](./k8s/components/seccomp-podman-localhost) 檔名與 chart 對齊 | `helm template`：預設→RuntimeDefault；podman→Localhost；podman+Unconfined→僅 `Unconfined`；改用 EGL 映像標籤→仍為 RuntimeDefault；`helm lint` ×3、`verify-helm-namespace-scope.sh` PASS；kustomize base 與 `flavor-egl` / `transport-websockets` / `seccomp-podman-localhost` 建置 OK | Kustomize 使用者若需 Podman 必須自行加入 component；節點須預先發佈 Profile |
| 2 | Isaac Sim bridge 與 `rmw_zenoh_cpp` 相容性 | 已修復（靜態/dry-run） | [scripts/launch-isaac-sim](./scripts/launch-isaac-sim) 新增 `ISAAC_ROS2_RMW=auto\|fastrtps\|zenoh`；`auto`+bridge→`rmw_fastrtps_cpp` 並清除 Zenoh/ROS 環境，產生僅 `127.0.0.1` 的 Fast DDS XML | 實查 Isaac 6.2 `exts/isaacsim.ros2.core/jazzy/lib` 內含 Fast DDS（`librmw_fastrtps_cpp.so`、`libfastrtps.so.2.14.6`），`exts/isaacsim.ros2.*` 無 `rmw_zenoh`；dry-run 驗證 auto / zenoh / fastrtps / 非法值（報錯）；產生之 XML 可解析；`bash -n` OK | **Isaac Sim 未能實際啟動**：本機 `nvidia-smi` 顯示 driver/library mismatch，僅完成靜態與 dry-run 驗證。內建 bridge 為 Fast DDS，與 Zenoh 節點互通需 pod 內 fastrtps 節點或一端 fastrtps、一端 zenoh 的中繼節點；`ros-bridge` 僅為 zenohd 中繼，不做 DDS↔Zenoh 轉譯 |
| 3 | `mig-podman` overlay 與 Jazzy/noble 強耦合 | 已修復 | [scripts/mig-podman](./scripts/mig-podman) 注入前檢查映像 `ROS_DISTRO` 與 `/etc/os-release`（noble/24.04），不符→WARN 並略過；`MIG_PODMAN_ZENOH_FORCE=1` 覆寫 | stub podman dry-run：jazzy-noble→注入；humble-jammy→2 WARN、無 overlay/RMW；humble-jammy+自帶 zenoh→僅 RMW/ZENOH env；FORCE=1→注入；`ZENOH=0`→無 zenoh 參數 | 檢查依賴 `podman image inspect` 與 `run --entrypoint cat`；未知映像於 mode 1 一律略過 |
| 4 | Hub `0/` 硬編碼與共用 ACL | 已修復 | [config/zenoh-hub.json5](./config/zenoh-hub.json5) 改為 `__ROS_DOMAIN_ID__` 範本；[scripts/start-zenoh-sidecar.sh](./scripts/start-zenoh-sidecar.sh) 與 `supervisor/zenohd.conf` 渲染；`charts/robotics-infra` 新增 `domainId`、domain 相對 `allowedTopics`、`acl.tenants` / `usrpwdSecretName` | 預設輸出與修改前逐位元相同；`domainId=5`→全為 `5/...`；2 租戶 render 有效、無 Secret→明確失敗；映像內 `rmw_zenohd` 載入渲染設定無錯；Python zenoh 實測：domain 5 匿名僅收 `5/cmd_vel`、`5/shared`，租戶 alice/bob 互相隔離、錯誤密碼被拒 | 租戶 ACL 需 usrpwd 憑證，否則無租戶區分；`@ros2_lv/<domain>/**` 探索資訊仍 domain 共用（node/topic 名稱可見），僅資料/服務面隔離 |
| 5 | 遺留檔案與過時中繼資料 | 已修復 | 移除根目錄 `Dockerfile`、`scripts/patch-selkies-input.py`、`package.json`、`bun.lock`、`server.js`、`project-overview.html`、`metadata.json`、`public/`；`.dockerignore` / `.gitignore` 同步；`Chart.yaml` 升為 `1.3.0` / appVersion `v8`、「Selkies 2.3.0」；`docs/*.html` 與 `manual-data.js` 同步 v8 / Zenoh | 全倉 grep 無任何 CI、chart、script 引用被移除檔案；CI 僅建置 `docker/Dockerfile.{egl,selkies}`；HTML tag 平衡檢查通過 | `manual-data.js` 因無 node 未做語法機檢；歷史敘述（如 v5 keyup bug）刻意保留 |

### 7.2 v8 驗證結果

| 項目 | 結果 |
| :--- | :--- |
| 靜態檢查（`bash -n` / `py_compile` / `helm lint` / kustomize） | PASS（`bash -n`、`py_compile`、`helm lint` ×3、`verify-helm-namespace-scope.sh`、kustomize base 與 13 個 components；components 須搭配 base，不可獨立 build） |
| `selkies-v8` 映像建置與 `egl-v8` 映像建置 | PASS（兩映像皆由 `main` 建置，所有 COPY 正常，刪除根 `Dockerfile` 無影響） |
| `selkies-v8` 活體測試（health、auto repeat、Zenoh domain 0/5、Hub 渲染、Wayland） | PASS（CPU fallback：health、2.3.0、auto repeat off、web-patched、Zenoh pub/echo domain 0 與 5、Hub 範本渲染 domain 5 且 zenohd RUNNING、Wayland labwc/wlr-randr/xdpyinfo）。已修復 supervisord `%` 插值缺陷（`zenohd.conf` 改用 `$(dirname)`） |
| `egl-v8` 活體測試（HTTP 200、ros2 pub/sub） | PASS（有但書）：無 GPU 時 Xvfb 於 libEGL_nvidia segfault（既有行為），需 `-e __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/50_mesa.json` 才能 CPU 啟動；啟動後 HTTP 200（無認證 401）、node/blender/mcp、`rmw_zenoh_cpp` pub/echo 正常。真實 GPU 未驗證 |
| `launch-isaac-sim` dry-run 與 `mig-podman` stub 檢查 | PASS（dry-run：auto→zenoh、auto+bridge→fastrtps、fastrtps、zenoh）；`mig-podman` fake-podman：noble/jazzy 注入、jammy/humble 略過。**Isaac Sim 實機未啟動** |
| 殘留引用檢查（`git grep` 已移除檔案） | PASS（已清除 `npm start`、`server.js`、`project-overview` 等引用） |

> **GPU 限制**：宿主機 `nvidia-smi` / `docker --gpus all` 回報 driver/library version mismatch，故所有活體測試以 `SELKIES_USE_CPU=true` 進行；GPU/Vulkan（`AC-07`）與 Isaac Sim 實機未驗證。

### 7.3 離線保證、低延遲參數與 XRDP 規格補充

- **Air-Gapped 離線保證**：映像內建 `/etc/selkies/rtc-config.json`（`iceServers: []`），搭配 `SELKIES_AIRGAPPED=true` 與 `SELKIES_DISABLE_INTERNAL_TURN=true`；可透過 `docker run --network none` 或 `--internal` 網路驗證零外網 STUN/TURN 依賴。
- **低延遲調校（Docker / CPU Fallback）**：若發生 NVML mismatch 會退回 CPU x264；建議設定 `SELKIES_WEBRTC_PACER=false`、`SELKIES_FRAMERATE=30`、`SELKIES_VIDEO_BITRATE=4000`，純 CPU 環境可設 `SELKIES_ENCODER=jpeg`。WebRTC 受限於 Docker NAT 時可改用 `webrtc-udp-mux` 或 WebSockets。
- **XRDP 介面（選配）**：`XRDP_ENABLED=true`、`XRDP_PORT=3389`（TCP `3389`），使用 `ubuntu` + `PASSWD` 透過 `xfreerdp` / Remmina / Windows RDP 連線；適合純 CPU 低延遲終端與視窗操作，與 Selkies（`:8080`）互補。
