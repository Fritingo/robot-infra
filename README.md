# Robot-Infra v6 — 純內網多使用者 GPU/CPU 機器人開發與模擬平台（Dual-Flavor 雙映像架構）

> **v6 Dual-Flavor 雙映像架構：`fritingo/robot-infra:selkies-v6`（乾淨 `ubuntu:24.04` + XFCE / Wayland `labwc` + 官方 Selkies v2.2.1 `.deb`）與 `fritingo/robot-infra:egl-v6`（`nvidia-egl-desktop:24.04` KDE + `selkies-gstreamer` + `nginx`）**
> 完整預裝 **ROS 2 Jazzy + MoveIt 2 + `ros2_control` + Fast DDS 本機鎖定（`127.0.0.1` + SHM，`ROS_DOMAIN_ID=0` 全域統一且跨 Pod 物理隔離）+ 認證版 `ros-bridge` / Zenoh Hub + Rootless Podman (`mig-podman`) + Rootless WebSocket SSH + Blender 4.5.17 LTS & `mcp-for-blender` 2.4.1 + Node.js 22.23.5 LTS + Prometheus & Grafana**

本專案提供一套專為**完全離線純內網（Air-Gapped）**、**單一 Ingress IP 受限環境**與**多型號 GPU 混部叢集（共存 H200 / H100 / A100 / B300，嚴格僅觸及 RTX PRO 6000 且更新零中斷）**設計的生產級 Kubernetes 多使用者機器人開發平台。

---

## 線上互動技術手冊與文件總覽（與 `docs/` 100% 同步）

> 線上互動式技術與操作手冊（GitHub Pages）：**https://fritingo.github.io/robot-infra/**
> 本機啟動文件預覽伺服器：`npm start`（或 `node server.js`）→ 開啟 `http://localhost:3000`
> Helm 單一 Namespace 隔離稽核：`./deploy/verify-helm-namespace-scope.sh`

| 章節 | 互動式主入口（SPA 錨點） | 獨立靜態頁（GitHub Pages） | 涵蓋核心內容 |
| ---: | :--- | :--- | :--- |
| **1** | [系統總架構與雙映像比較](./docs/index.html#overview) | [`docs/index.html`](./docs/index.html) | 互動式 SVG 資料流拓撲、Guided Tour、節點即時資源指標 Tooltip、`:selkies-v6` vs `:egl-v6` 對照 |
| **2** | [完整功能使用手冊（12 大模組）](./docs/index.html#feature-manual) | `docs/assets/manual-data.js` | 從功能定位、底層原理、資料流到實戰指令、參數與排錯之 12 模組深度手冊 |
| **3** | [最小啟動方案（含離線還原）](./docs/index.html#minimal-start) | [`docs/minimal-start.html`](./docs/minimal-start.html) | Docker（GPU/CPU/Wayland）、單節點 K8s、Helm、Kustomize 與離線 Base64 分塊還原 |
| **4** | [K8s 功能地圖與 Namespace 隔離](./docs/index.html#k8s-architecture) | [`docs/k8s-architecture.html`](./docs/k8s-architecture.html) | 0 Cluster-Scoped 保證、13 個 Kustomize 積木、3 個 Helm Charts 與 6 大上線前檢核 |
| **5** | [各環境操作與測試指令大全](./docs/index.html#operations) | [`docs/operations.html`](./docs/operations.html) | `kubectl`、`manage-user.sh`、`ros2`、`ros-bridge`、WebSocket SSH、`mig-podman` |
| **6** | [端對端功能驗證指南](./docs/index.html#verification) | [`docs/verification.html`](./docs/verification.html) | 7 大端對端驗證關卡、`:egl` vs `:selkies` 等價 K8s 沙盒兩階段驗證與底層概念 |
| **7** | [Blender + MCP → Isaac Sim → ROS 2](./docs/index.html#blender-mcp) | [`docs/blender-isaac-ros.html`](./docs/blender-isaac-ros.html) | v6 Blender 4.5.17 LTS + `mcp-for-blender` 2.4.1 → OpenUSD/URDF → Isaac Sim 6.2 → ROS 2 |
| **8** | [實戰嘗試紀錄與排解大全（18 項）](./docs/index.html#troubleshooting) | [`docs/lessons-and-troubleshooting.html`](./docs/lessons-and-troubleshooting.html) | 真實 K8s / GPU / Podman / SSH / 卡鍵 / Vulkan ICD / inotify 18 大根因與永久解法 |
| **9** | [參數字典、安全與 CVE 報告](./docs/index.html#reference) | [`docs/reference.html`](./docs/reference.html) | 全平台可控環境變數與 Helm 參數、非 Root 安全基線與 Trivy CVE 清零報告 |
| **10** | [專案資料夾與開關指南](./docs/index.html#project-structure) | 整合於 `docs/index.html` | 全儲存庫 11 個資料夾與根目錄檔案之職責、使用方式與啟停開關 |

---

## 目錄

1. [v6 核心亮點與 Dual-Flavor 雙映像架構](#1-v6-核心亮點與-dual-flavor-雙映像架構)
2. [取得映像檔與離線 Base64 分塊還原（Air-Gapped）](#2-取得映像檔與離線-base64-分塊還原air-gapped)
3. [系統架構、三種純內網傳輸模式與專案目錄分工](#3-系統架構三種純內網傳輸模式與專案目錄分工)
4. [容器建置參數與環境變數完整字典](#4-容器建置參數與環境變數完整字典)
5. [內建工具使用指南（`mig-podman` / `launch-isaac-sim` / `ros-bridge` / `blender-mcp-launch` / `supervisord`）](#5-內建工具使用指南mig-podman--launch-isaac-sim--ros-bridge--blender-mcp-launch--supervisord)
6. [本機 Docker 建置與快速測試（Linux / Windows / Wayland）](#6-本機-docker-建置與快速測試linux--windows--wayland)
7. [Kubernetes 基礎設施層（Helm `charts/robotics-infra`）](#7-kubernetes-基礎設施層helm-chartsrobotics-infra)
8. [Kubernetes 使用者層（Kustomize `k8s/` + 6 大上線前檢核 + `manage-user.sh`）](#8-kubernetes-使用者層kustomize-k8s--6-大上線前檢核--manage-usersh)
9. [（選配）全 Helm 雙映像使用者部署（`charts/selkies-user` v1.2.0）](#9-選配全-helm-雙映像使用者部署chartsselkies-user-v120)
10. [NVIDIA GPU Operator `+gfx` MIG 安全切分](#10-nvidia-gpu-operator-gfx-mig-安全切分)
11. [Blender 4.5 + MCP → Isaac Sim 6.2 → ROS 2 Jazzy 全流程](#11-blender-45--mcp--isaac-sim-62--ros-2-jazzy-全流程)
12. [Prometheus + Grafana 監控系統](#12-prometheus--grafana-監控系統)
13. [生產安全基線與 Trivy CVE 修補報告](#13-生產安全基線與-trivy-cve-修補報告)
14. [常見問題排解（18 大實戰根因與永久解法）](#14-常見問題排解18-大實戰根因與永久解法)

---

## 1. v6 核心亮點與 Dual-Flavor 雙映像架構

### 1.1 v6 重大演進亮點

1. **Dual-Flavor 雙映像架構根除鍵盤卡鍵（`selkies-v6` / `egl-v6`）**：
   - 早期單一映像將 Selkies v2.2.1 `.deb` 疊加在 `nvidia-egl-desktop:24.04`（KDE + `fcitx`）上，造成輸入層衝突與 `keyup` 無限連擊。現已拆分為兩個獨立純淨映像，並由 Helm `charts/selkies-user`（`selkies.flavor: "auto"`）與 Kustomize `components/flavor-egl` 自動對齊埠號、Basic Auth 變數與健康探針。
   - 同步實作 **3 層防卡鍵保護**（`Xvfb -r`、`input_handler.py` keysym 重置、`selkies-core.js` 焦點遺失釋放）並於 `:selkies-v6` 新增 **`SELKIES_WAYLAND=true`（`labwc` + `xwayland`）** 支援。
2. **Blender 4.5.17 LTS + `mcp-for-blender` 2.4.1 + Node.js 22.23.5 LTS 開箱整合**：
   - 雙風味映像皆透過 `scripts/install-blender-mcp.sh` 預裝 **Node.js 22.23.5 LTS**、**Blender 4.5.17 LTS**、**`mcp-for-blender` 2.4.1**（`/usr/local/bin/mcp-for-blender`、`blender-mcp`、`uv`、`uvx`）、自動啟用之 `blender_mcp_addon.py`（TCP `127.0.0.1:9876`）與一鍵腳本 `blender-mcp-launch`。
3. **ROS 2 Jazzy 統一 `ROS_DOMAIN_ID=0` + Fast DDS 物理隔離 + 認證 Zenoh 橋接**：
   - 依 `config/99-robotics-env.sh` 預設採用 **`RMW_IMPLEMENTATION=rmw_fastrtps_cpp`**、`ROS_AUTOMATIC_DISCOVERY_RANGE=LOCALHOST` 與 `/etc/ros/fastdds.xml`（僅允許 `127.0.0.1` + `SHM`，物理封鎖 `eth0` 多播），與官方 `ros:jazzy-ros-base` 內層 `mig-podman` 容器零設定直通，跨 Pod 預設 100% 物理隔離；亦保留 `/etc/ros/cyclonedds.xml` 供按需切換或 `zenoh-bridge-ros2dds` 使用。
   - 跨 Pod / 實體機協作統一經由具 Basic Auth（`scripts/zenoh-ws-auth-proxy.py`，未認證回 `401`，裸 `:7447` 鎖定本機）與 `--allow` 白名單的 `ros-bridge` / `robotics-infra-zenoh-hub`。
4. **Isaac Sim 6.2 開箱 Vulkan/EGL ICD 與多租戶穩定性強化**：
   - `:selkies-v6` 內建 `config/nvidia_icd.json`、`config/10_nvidia.json`、`config/nvidia_layers.json` 與 `${XDG_RUNTIME_DIR}/selkies-*/Xauthority` 自動偵測；修補 `watchdog` 在 `fs.inotify.max_user_instances` 耗盡時自動回退 `PollingObserver`；所有關鍵設定檔實體化（消除 Legacy Docker Builder 0-byte heredoc 陷阱）。
5. **零中斷更新、單一 Namespace 隔離與防搶核**：
   - 所有 3 個 Helm Chart 皆為 **0 Cluster-Scoped 資源**；`apply-pro6000-mig-safe.sh` 原地增量更新 MIG ConfigMap 免動 `ClusterPolicy`；`manage-user.sh` 單人獨立部署/休眠釋放 GPU；全域預設 `CMAKE_BUILD_PARALLEL_LEVEL=4` 與 `MAKEFLAGS=-j4` 防止編譯搶核。

### 1.2 Dual-Flavor 雙映像完整比較

| 比較項目 | `fritingo/robot-infra:selkies-v6`（預設推薦） | `fritingo/robot-infra:egl-v6`（完整 EGL/KDE） |
| :--- | :--- | :--- |
| **Dockerfile** | [`docker/Dockerfile.selkies`](./docker/Dockerfile.selkies) | [`docker/Dockerfile.egl`](./docker/Dockerfile.egl) |
| **基礎映像與桌面** | 純淨 `ubuntu:24.04` + XFCE4（可切 Wayland `labwc` + `xwayland`）+ 官方 Selkies v2.2.1 `.deb` | 原生 `nvidia-egl-desktop:24.04`（KDE Plasma + 完整 VirtualGL/EGL） |
| **前端與內部埠** | `/usr/bin/selkies` 直聽 `SELKIES_PORT=8080` | `nginx`（`NGINX_PORT=8080`）反代 `selkies-gstreamer`（`SELKIES_PORT=8081`，指標 `9081`） |
| **Basic Auth 變數** | `SELKIES_BASIC_AUTH_USER` / `SELKIES_BASIC_AUTH_PASSWORD` | `BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD`（`/api/health` 與 `/health` 免認證回 `200`） |
| **視訊編碼器** | `h264enc,h265enc,vp9enc,av1enc,h264enc-striped,jpeg`（自動 NVENC / x264） | `nvh264enc`（GPU）/ 自動降級 `x264enc`（CPU） |
| **傳輸協定** | WebRTC UDP Mux / Direct / Coturn / WebSockets（雙模切換） | WebRTC Direct / Coturn |
| **Ingress 路由模式** | Subdomain & Subfolder 皆支援 | Subdomain（`<user>.selkies.local`） |
| **GPU / Isaac Sim 6.2** | 內建 NVIDIA Vulkan/EGL ICD 與 `selkies-*/Xauthority` 自動偵測 | 原生 Vulkan + `vglrun` VirtualGL OpenGL |
| **v6 內建工具鏈** | ROS 2 Jazzy + MoveIt 2 + Podman + Node.js 22.23.5 + Blender 4.5.17 + `mcp-for-blender` 2.4.1 | 同左（完整一致） |
| **適用場景** | 輕量快速啟動、純 CPU / GPU 混部、Wayland、WebSockets 穿透、Subfolder Ingress | 偏好完整 KDE + VirtualGL/EGL 桌面環境 |

---

## 2. 取得映像檔與離線 Base64 分塊還原（Air-Gapped）

### 2.1 Docker Hub 直接拉取（聯網環境）

```bash
# 預設推薦：Selkies v6 風味（別名標籤 :selkies）
docker pull fritingo/robot-infra:selkies-v6

# 完整 KDE/EGL 風味（別名標籤 :egl）
docker pull fritingo/robot-infra:egl-v6
```

### 2.2 離線 Base64 分塊還原指南（`selkies-v6` / `egl-v6`）

當目標環境僅能透過分塊映像或 Base64 檔案搬運（由 [`scripts/split-push-b64.sh`](./scripts/split-push-b64.sh) 以每塊 800M 封裝為 `busybox:1.38-musl` 映像並置於 `/opt/data/*.b64`）：

```bash
# （選配）若從 Registry 拉取分塊映像並取出 .b64 檔案（以 selkies-v6 為例，00..02）
for i in 00 01 02; do
  docker pull "fritingo/robot-infra:selkies-v6_${i}"
  CID=$(docker create "fritingo/robot-infra:selkies-v6_${i}")
  docker cp "${CID}:/opt/data/selkies-v6_${i}.b64" "./selkies-v6_${i}.b64"
  docker rm -f "${CID}" >/dev/null
done

# 合併解碼、驗證 SHA256 並匯入 Docker / Podman / containerd
cat selkies-v6_* | base64 -d > robot-infra-selkies-v6.tar
sha256sum robot-infra-selkies-v6.tar
docker load -i robot-infra-selkies-v6.tar
# containerd (K8s 節點) 請改執行：
# sudo ctr -n k8s.io images import robot-infra-selkies-v6.tar
```

- **`fritingo/robot-infra:selkies-v6_00..02`**（共 3 塊，完整 tar SHA256）：
  `ae58ac79ee23939f8c693b8961c10ff9dedf0e1144521f2643baec8431e9a1d6`
- **`fritingo/robot-infra:egl-v6_00..07`**（共 8 塊，完整 tar SHA256）：
  `3738b360361d109b2dc754f7d36b1bac5c24423f25830c942e6ad386bfdf2f8b`

### 2.3 內網私有 Harbor / Registry 同步與自行分塊

```bash
# 方式 A：推送至內網私有 Registry
docker tag fritingo/robot-infra:selkies-v6 registry.local/robotics/robot-infra:selkies-v6
docker push registry.local/robotics/robot-infra:selkies-v6

# 方式 B：使用內建腳本自行切分為 Base64 分塊映像
./scripts/split-push-b64.sh fritingo/robot-infra:selkies-v6 registry.local/robotics/robot-infra selkies-v6_ 800M
```

---

## 3. 系統架構、三種純內網傳輸模式與專案目錄分工

### 3.1 單一 Ingress 443 入口 + 零外網 STUN 設計

所有開發者共用單一 Ingress-NGINX IP（TCP 443），零個人 LoadBalancer IP、零 SSH NodePort：

- **Web 桌面與信令**：`https://<user>.selkies.local/` → Ingress-NGINX → `Service:80` → `Pod:8080`（Basic Auth；`/api/health` 免認證探針回 `200`）
- **SSH WebSocket 隧道**：`wss://<user>.selkies.local/ssh` → Ingress-NGINX → `Service:2223` → `Pod:2223`（`websocat --binary --ping-interval 30`）→ `127.0.0.1:2222`（Rootless `sshd`）
- **跨 Pod / 跨實體機 ROS 2 橋接**：`wss://<user>.selkies.local/zenoh`（或叢集內 `ws://robotics-infra-zenoh-hub:7448`）→ `Pod:7448`（`zenoh-ws-auth-proxy.py` Basic Auth）→ `127.0.0.1:7447`（`zenoh-bridge-ros2dds v1.10.2`）
- **離線 RTC 防外洩**：全面掛載 `selkies-airgap-rtc-config`（`{"iceServers": []}`），徹底禁止連線 `stun.l.google.com` 或 `stun.cloudflare.com`。

### 3.2 三種純內網傳輸模式比較

| 模式 | 媒體通道 | 延遲表現 | 額外 IP 需求 | 適用內網拓撲 |
| :--- | :--- | :--- | :---: | :--- |
| **`webrtc-udp-mux`（預設推薦）** | 瀏覽器直連 GPU 節點 `status.hostIP:<50001..50050>`（UDP + `ICE-lite`） | **最低（0 中繼）** | **0** | 辦公電腦可直接 UDP 連通 GPU Worker Node |
| **`webrtc-coturn`** | 經由單一內部 Coturn 節點中繼（HMAC 動態憑證） | 低（1 跳內網） | 共用 1 邊界 IP | GPU 節點在隔離私網，僅邊界節點可通辦公網 |
| **`websockets`** | 100% 走單一 Ingress TCP 443（`/api/websockets`，`:selkies` 支援） | 中 | **0** | 防火牆全面封鎖 UDP 之嚴格受限網路 |

### 3.3 專案目錄分工（100% 對齊目前儲存庫）

```text
robot-infra/
├── Dockerfile                                    # 傳統整合建置參考檔
├── docker/
│   ├── Dockerfile.selkies                        # ★ Selkies v6 映像（ubuntu:24.04 + XFCE/Wayland + Selkies v2.2.1 + Blender/MCP）
│   └── Dockerfile.egl                            # ★ EGL v6 映像（nvidia-egl-desktop:24.04 KDE + selkies-gstreamer + nginx + Blender/MCP）
├── README.md                                     # 本完整同步技術與操作手冊
├── server.js / package.json                      # 本機文件預覽 Express 伺服器（port 3000）
├── docs/                                         # ★ GitHub Pages 互動式技術手冊（10 章 SPA + 獨立靜態頁）
│   ├── index.html                                # 互動式主手冊（SVG 資料流、Guided Tour、節點資源 Tooltip、10 章整合）
│   ├── assets/{manual-data.js,app.js,style.css}  # 12 大功能模組深度資料集與靜態頁樣式
│   ├── minimal-start.html / k8s-architecture.html / operations.html
│   ├── verification.html / lessons-and-troubleshooting.html / reference.html
│   ├── blender-isaac-ros.html                    # Blender 4.5 + MCP → Isaac Sim → ROS 2 專章
│   └── .nojekyll                                 # 停用 Jekyll，直接提供純靜態網站
├── config/
│   ├── 99-robotics-env.sh                        # ★ 全域 ROS 2 Jazzy / Fast DDS / Wayland / X11 / Xauthority 自動偵測
│   ├── fastdds.xml                               # ★ 預設 Fast DDS Profile（鎖 127.0.0.1 + SHM，物理封鎖 eth0 多播）
│   ├── cyclonedds.xml                            # CycloneDDS 本機鎖定設定（供相容切換與 zenoh-bridge 使用）
│   ├── nvidia_icd.json / 10_nvidia.json / nvidia_layers.json  # :selkies 用 NVIDIA Vulkan / EGL ICD 清單
│   ├── containers.conf / storage.conf / registries.conf       # Single-UID Rootless Podman 設定
│   ├── xfwm4.xml / keyboards.xml                 # XFCE4 視窗與鍵盤預設設定
│   ├── labwc/                                    # Wayland labwc 視窗合成器組態
│   └── blender/                                  # Blender MCP 自動啟用啟動腳本
├── scripts/
│   ├── init-perms.sh                             # 容器啟動修正 PVC .local 權限、同步 PASSWD、匯出 /tmp/pod-robotics.env
│   ├── start-selkies.sh / start-selkies-session.sh # X11/Wayland 桌面與 Selkies v2.2.1 啟動腳本
│   ├── start-sshd.sh                             # 持久化 Host Keys 並啟動 Rootless sshd (:2222)
│   ├── zenoh-ws-auth-proxy.py                    # :7448 Basic Auth WebSocket 代理（未認證回 401）
│   ├── mig-podman                                # 自動直通 MIG/GPU/Vulkan/X11/Fast DDS 與 K8s /proc 適配包裝器
│   ├── ros-bridge                                # 跨 Pod / 實體機 ROS 2 橋接 CLI（serve / connect / hub / status / stop）
│   ├── launch-isaac-sim                          # 唯讀 PVC 啟動 Isaac Sim 6.2（快取全導向個人 PVC）
│   ├── install-blender-mcp.sh                    # 建置期安裝 Node.js 22.23.5 + Blender 4.5.17 + mcp-for-blender 2.4.1
│   ├── blender-mcp-launch                        # ★ 一鍵啟動 Blender 並自動開啟 MCP Addon (:9876)
│   ├── patch-egl-entrypoint.py / patch-selkies-input.py / patch-supervisord.py  # 建置期輸入防卡鍵與服務修補
│   └── split-push-b64.sh                         # 離線 Base64 分塊切分與推送腳本
├── supervisor/
│   ├── supervisord-nonroot.conf                  # ★ 非 Root 映像 supervisord 主組態（含 rpcinterface_factory）
│   └── {init-perms,selkies,sshd,ssh-ws,zenoh-ws,zenohd}.conf
├── charts/
│   ├── robotics-infra/                           # ★ 基礎設施層 Helm Chart（0 Cluster-Scoped，含可選 rosZenohHub / 監控）
│   ├── selkies-user/                             # ★ 全 Helm 使用者 Chart v1.2.0（selkies.flavor: auto|selkies|egl）
│   └── coturn-infra/                             # （選配）獨立 Coturn Helm Chart
├── k8s/                                          # ★ 使用者層純 kubectl apply -k（免 Helm）
│   ├── base/                                     # 共用 Deployment / PVC / Service / Ingress 基底
│   ├── components/                               # 13 個可插拔 Kustomize 積木（含 flavor-egl, gpu-none, apparmor-unconfined 等）
│   └── users/{dio,alice}/                        # 個別使用者 overlay 與批次 kustomization.yaml
├── monitoring/                                   # Prometheus + Grafana（docker-compose.yml + :9108 Exporter + 22 面板 Dashboard）
├── coturn/                                       # 內網自建修補版 Coturn Dockerfile
└── deploy/
    ├── flavors/{selkies,egl}.yaml                # Helm 雙映像預設覆寫值
    ├── gpu-operator/{custom-mig-parted-config.yaml,apply-pro6000-mig-safe.sh}
    ├── manage-user.sh                            # ★ 單人零中斷生命週期 CLI（preflight / create / apply / hibernate / wake）
    ├── deploy.sh                                 # Helm 雙映像部署腳本（--flavor selkies|egl）
    ├── verify-helm-namespace-scope.sh            # Helm 0 Cluster-Scoped 稽核腳本
    └── shared-defaults.yaml / users/{dio,alice}.yaml
```

---

## 4. 容器建置參數與環境變數完整字典

### 4.1 建置參數（`--build-arg`）

| 參數名稱 | 預設值 | 說明 |
| :--- | :--- | :--- |
| `ROS_DISTRO` | `jazzy` | 安裝之 ROS 2 發行版（對應 Ubuntu 24.04） |
| `SELKIES_VERSION` | `2.2.1` | 官方 GitHub Releases Selkies `.deb` 版本（SHA256 驗證） |
| `WEBSOCAT_VERSION` | `v1.14.1` | `/ssh` 與 `/zenoh` WebSocket 二進位隧道版本 |
| `ZENOH_BRIDGE_VERSION` | `1.10.2` | 跨 Pod 橋接用 `zenoh-bridge-ros2dds` 版本 |
| `YQ_VERSION` | `v4.54.3` | 升級取代基底舊版 `/usr/bin/yq`（消除 Go stdlib CVE） |
| `NODE_VERSION` / `BLENDER_VERSION` / `MCP_FOR_BLENDER_VERSION` | `22.23.5` / `4.5.17` / `2.4.1` | `scripts/install-blender-mcp.sh` 預裝之 v6 AI/3D 開發工具鏈版本 |

### 4.2 Selkies / EGL 桌面、Wayland 與網路環境變數

| 環境變數 | 預設值 | 可選值 / 格式 | 作用與注意事項 |
| :--- | :--- | :--- | :--- |
| `SELKIES_PORT` / `NGINX_PORT` | `8080`（`:egl` 為 `NGINX_PORT=8080`, `SELKIES_PORT=8081`） | TCP 埠號 | `:selkies` 直聽 `8080`；`:egl` 由 nginx `8080` 代理內部 `8081` |
| `SELKIES_MODE` | `webrtc` | `webrtc` \| `websockets` | 預設串流傳輸模式；搭配 `SELKIES_ENABLE_DUAL_MODE=true` 可即時切換 |
| `SELKIES_WAYLAND` / `SELKIES_SESSION` | `false` / `xfce` | `true` \| `false` / `xfce` \| `labwc` | `:selkies-v6` 設 `SELKIES_WAYLAND=true` 自動啟用 `labwc` + `xwayland` |
| `SELKIES_ENABLE_BASIC_AUTH` | `true` | `true` \| `false` | 啟用 HTTP Basic Auth（K8s TLS 由 Ingress 終結，`SELKIES_ENABLE_HTTPS=false`） |
| `SELKIES_BASIC_AUTH_USER` / `PASSWORD` | `ubuntu` / （無） | 帳密字串 | `:selkies` 登入憑證（`:egl` 之 nginx 讀取 `BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD`） |
| `PASSWD` | （無） | 密鑰字串 | `init-perms.sh` 啟動時同步為 `ubuntu` 的 SSH / `sudo` 密碼 |
| `SELKIES_ENCODER` | `h264enc,h265enc,vp9enc,av1enc,h264enc-striped,jpeg` | 逗號分隔清單 | 第一項為預設編碼器（自動 NVENC/x264）；**切勿縮為單一值**以免鎖死 UI 選單 |
| `SELKIES_FRAMERATE` / `VIDEO_BITRATE` | `60` / `12000` | FPS / Kbps | 預設 60fps / 12 Mbps；`SELKIES_AUDIO_BITRATE` 建議留空保留選單彈性 |
| `SELKIES_WEBRTC_ICE_LITE` | `false`（K8s UDP Mux 為 `true`） | `true` \| `false` | `webrtc-udp-mux` 必設 `true`；Coturn 或本機測試設 `false` |
| `SELKIES_WEBRTC_UDP_MUX_PORT` / `PUBLIC_IP` | （未設） | `50001..50999` / `status.hostIP` | 單埠 UDP Mux，須與 Pod `hostPort` 一致且全叢集唯一 |
| `SELKIES_RTC_CONFIG_JSON` | `/etc/selkies/rtc-config.json` | 路徑 | 指向 `{"iceServers": []}` 徹底停用公網 STUN |
| `SELKIES_DISABLE_INTERNAL_TURN` | `true`（Helm/Kustomize） | `true` \| `false` | 停用 `:egl` 基底多餘內部 `turnserver`（純內網建議開啟） |

### 4.3 系統、GPU、ROS 2、Podman 與 Blender MCP 環境變數

| 環境變數 | 預設值 | 說明 |
| :--- | :--- | :--- |
| `ROS_DISTRO` / `ROS_DOMAIN_ID` | `jazzy` / `0` | 全體統一 `0`，無須背誦不同 Domain ID，內層 `mig-podman` 原生零設定直通 |
| `RMW_IMPLEMENTATION` | `rmw_fastrtps_cpp` | **預設 Fast DDS**（與官方 `ros:jazzy-ros-base` 一致）；可按需切 `rmw_cyclonedds_cpp` |
| `ROS_AUTOMATIC_DISCOVERY_RANGE` | `LOCALHOST` | 限制 ROS 2 探索範圍僅限本機 `lo` |
| `FASTDDS_DEFAULT_PROFILES_FILE` | `/etc/ros/fastdds.xml` | 強制僅用 `127.0.0.1` + `SHM`，物理封鎖 `eth0` 多播外洩 |
| `CYCLONEDDS_URI` | `file:///etc/ros/cyclonedds.xml` | 供 `zenoh-bridge-ros2dds` 與選用 CycloneDDS 時鎖定 `lo` |
| `ROS_BRIDGE_HUB_ENDPOINT` / `WSS_URL` | （`cross-pod-ros` 注入） | 指向共用認證 Hub（如 `ws://robotics-infra-zenoh-hub:7448`），使用者免查 K8s Service |
| `NVIDIA_DRIVER_CAPABILITIES` | `all` | 注入 `compute,utility,graphics,video,display` 完整圖形/編碼/光追能力 |
| `DISPLAY` / `WAYLAND_DISPLAY` / `XAUTHORITY` | 自動偵測 | `99-robotics-env.sh` 自動掃描 `X*`、`wayland-*` 與 `selkies-*/Xauthority` |
| `CMAKE_BUILD_PARALLEL_LEVEL` / `MAKEFLAGS` | `4` / `-j4` | 防止單人 `colcon build` 搶滿整機 CPU 核心導致同卡他人桌面掉幀 |
| `BUILDAH_ISOLATION` | `chroot` | 讓非特權 Rootless Podman/Buildah `build` 正常執行 |
| `BLENDER_MCP_AUTOSTART` / `BLENDER_MCP_PORT` | `1` / `9876` | 由 `blender-mcp-launch` 注入，控制 Blender 啟動時自動監聽 TCP `127.0.0.1:9876` |

---

## 5. 內建工具使用指南（`mig-podman` / `launch-isaac-sim` / `ros-bridge` / `blender-mcp-launch` / `supervisord`）

### 5.1 `mig-podman`（無特權 GPU / ROS 2 容器包裝器）
- `mig-podman run/create` 自動注入 `--security-opt label=disable`、`--network=host`、`--ipc=host`、K8s `/proc` 遮罩自動偵測（`--pid=host --cgroups=no-conmon`）、MIG/GPU 裝置與 Vulkan/EGL ICD 唯讀掛載、X11 `DISPLAY`/`XAUTHORITY` 及 Fast DDS / CycloneDDS 設定檔。
- 可控環境變數：`MIG_PODMAN_NO_GPU=1`、`MIG_PODMAN_NO_X11=1`、`MIG_PODMAN_ZENOH=auto|1|0`、`MIG_PODMAN_DRY_RUN=1`。
```bash
mig-podman run --rm -it docker.io/library/ros:jazzy-ros-base nvidia-smi
MIG_PODMAN_DRY_RUN=1 mig-podman run --rm ubuntu:24.04 true
```

### 5.2 `launch-isaac-sim`（唯讀 PVC 啟動 Isaac Sim 6.2）
- 支援 GUI 預設模式、`--headless` 無頭渲染模式與 `--python <script.py>` Standalone 模式；所有快取導向個人 PVC（`${HOME}/.isaac-sim-6.2`），自動同意 EULA 並附帶 `--/exts/omni.kit.telemetry/enabled=false`。
- 可控環境變數：`ISAAC_SIM_RO_DIR`（預設 `/opt/isaac-sim`）、`ISAAC_ASSETS_RO_DIR`（`/opt/isaac-sim-assets`）、`ISAAC_ENABLE_ROS2_BRIDGE=1`、`ISAAC_SKIP_PREFLIGHT=1`、`ISAAC_DRY_RUN=1`。
```bash
ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim
launch-isaac-sim --python ~/ws/scripts/pick_place.py --num_envs 64
```

### 5.3 `ros-bridge`（免查 K8s Service・跨 Pod / 實體機受控橋接）
- 支援 `serve`、`connect`、`hub`、`status`、`logs`、`stop`；搭配 `:7448` Basic Auth（未授權回 `401`）與 `--allow` 正規白名單雙層卡控。
```bash
# 連入共用認證 Zenoh Hub，僅放行 /shared/* 白名單 Topic
ros-bridge hub -u 'ros-hub:ChangeMeZenohHubAuth!2026' --allow '/shared/.*'
ros-bridge status

# 或點對點連至另一位使用者的 Ingress /zenoh
ros-bridge serve --allow '/shared/.*'
ros-bridge connect wss://alice.selkies.local/zenoh -u 'alice:<WEB_PASSWORD>' -k --allow '/shared/.*'
```

### 5.4 `blender-mcp-launch`（v6 新增：一鍵啟動 Blender + MCP Server）
```bash
# 在容器桌面啟動 Blender 4.5.17 LTS 並自動啟用 MCP Addon（監聽 127.0.0.1:9876）
blender-mcp-launch

# 自訂 MCP 埠號或直接啟動 stdio MCP Server
blender-mcp-launch --port 9876
blender-mcp-launch --mcp-server
```

### 5.5 `supervisord` 容器背景服務控制
容器以非 Root（`USER ubuntu`, UID 1000）運行 `supervisord`，管理 `init-perms`（oneshot）、`selkies`（`:8080`，`:egl` 為 `8081`）、`sshd`（`:2222`）、`ssh-ws`（`:2223`）、`zenoh-ws`（`:7448`）與 `zenohd`（預設 `STOPPED`，按需啟動）：
```bash
supervisorctl status
supervisorctl restart selkies
```

---

## 6. 本機 Docker 建置與快速測試（Linux / Windows / Wayland）

### 6.1 本機建置雙映像（建議啟用 BuildKit）
```bash
DOCKER_BUILDKIT=1 docker build -f docker/Dockerfile.selkies -t fritingo/robot-infra:selkies-v6 .
DOCKER_BUILDKIT=1 docker build -f docker/Dockerfile.egl -t fritingo/robot-infra:egl-v6 .
```

### 6.2 Linux / WSL2 快速啟動（`selkies-v6` GPU / CPU / Wayland 與 `egl-v6`）
```bash
# 方案 A：selkies-v6（GPU，預設推薦）
docker rm -f test-robot-selkies 2>/dev/null || true
docker run -d --name test-robot-selkies \
  --gpus all --shm-size=4g \
  --cap-drop=ALL \
  --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \
  --security-opt seccomp="$(pwd)/charts/robotics-infra/files/podman-rootless-seccomp.json" \
  --security-opt apparmor=unconfined \
  --device /dev/net/tun:/dev/net/tun \
  -v selkies-podman-storage:/home/ubuntu/.local/share/containers \
  -p 8080:8080 -p 2222:2222 -p 2223:2223 -p 7448:7448 \
  -e TZ=Asia/Taipei \
  -e PASSWD="TestPassword123!" \
  -e SELKIES_BASIC_AUTH_USER="dio" \
  -e SELKIES_BASIC_AUTH_PASSWORD="TestPassword123!" \
  -e SELKIES_MODE="websockets" \
  fritingo/robot-infra:selkies-v6

# 方案 B：selkies-v6 啟用 Wayland（labwc + xwayland）
docker run -d --name selkies-wayland --gpus all --shm-size=4g \
  -p 8080:8080 -e PASSWD="TestPassword123!" \
  -e SELKIES_BASIC_AUTH_USER="dio" -e SELKIES_BASIC_AUTH_PASSWORD="TestPassword123!" \
  -e SELKIES_WAYLAND=true \
  fritingo/robot-infra:selkies-v6

# 方案 C：selkies-v6 純 CPU 模式（免 GPU，Mesa llvmpipe）
docker run -d --name test-robot-cpu --shm-size=4g \
  -p 8080:8080 -p 2223:2223 \
  -e PASSWD="TestPassword123!" \
  -e SELKIES_BASIC_AUTH_USER="alice" -e SELKIES_BASIC_AUTH_PASSWORD="TestPassword123!" \
  -e SELKIES_MODE="websockets" \
  -e NVIDIA_VISIBLE_DEVICES="void" -e NVIDIA_DRIVER_VERSION="none" -e LIBGL_ALWAYS_SOFTWARE="1" \
  fritingo/robot-infra:selkies-v6

# 方案 D：egl-v6（KDE + VirtualGL/EGL，nginx:8080 / selkies:8081）
docker run -d --name test-robot-egl \
  --gpus all --shm-size=4g \
  --cap-drop=ALL \
  --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \
  --security-opt seccomp="$(pwd)/charts/robotics-infra/files/podman-rootless-seccomp.json" \
  --security-opt apparmor=unconfined \
  --device /dev/net/tun:/dev/net/tun \
  -v egl-podman-storage:/home/ubuntu/.local/share/containers \
  -p 8080:8080 -p 2222:2222 -p 2223:2223 -p 7448:7448 \
  -e TZ=Asia/Taipei -e PASSWD="TestPassword123!" \
  -e NGINX_PORT="8080" -e SELKIES_PORT="8081" \
  -e BASIC_AUTH_USER="dio" -e BASIC_AUTH_PASSWORD="TestPassword123!" \
  -e SELKIES_DISABLE_INTERNAL_TURN="true" \
  fritingo/robot-infra:egl-v6
```

### 6.3 啟動後快速驗證
- **瀏覽器桌面**：`http://localhost:8080`（帳號 `dio` / 密碼 `TestPassword123!`）
- **本機 SSH**：`ssh -p 2222 ubuntu@localhost`
- **WebSocket SSH**：`ssh -o ProxyCommand="websocat --binary --exit-on-eof -k wss://dio.selkies.local/ssh" ubuntu@dio.selkies.local`

---

## 7. Kubernetes 基礎設施層（Helm `charts/robotics-infra`）

維運團隊以 Helm 部署一次 `charts/robotics-infra`（嚴格 **0 Cluster-Scoped**，全部資源鎖定於 `-n robotics`）：

```bash
# 1. 建立 Namespace 與共用 Wildcard TLS Secret
kubectl create namespace robotics
kubectl -n robotics create secret tls selkies-wildcard-tls \
  --cert=wildcard.selkies.local.crt --key=wildcard.selkies.local.key

# 2. 分發客製 Seccomp Profile 至各 GPU Worker Node
sudo mkdir -p /var/lib/kubelet/seccomp/profiles
sudo cp charts/robotics-infra/files/podman-rootless-seccomp.json \
  /var/lib/kubelet/seccomp/profiles/podman-rootless.json

# 3. 部署基礎設施層（含認證版共用 Zenoh Hub）並稽核單一 Namespace 隔離
helm upgrade --install robotics-infra ./charts/robotics-infra \
  -n robotics --create-namespace --set rosZenohHub.enabled=true
./deploy/verify-helm-namespace-scope.sh
```

| 關鍵參數路徑 | 預設值 | 說明 |
| :--- | :--- | :--- |
| `airGapRtcConfig.enabled` | `true` | 建立空 `iceServers: []` 的共用 RTC ConfigMap（純內網必開） |
| `networkPolicy.enabled` | `false` | Calico/Cilium 多租戶環境可設 `true`（自動放行 Ingress、Monitoring `:9108` 與 UDP Mux） |
| `limitRange.enabled` / `resourceQuota.enabled` | `true` / `false` | Namespace 單容器上下限與總配額防呆 |
| `rosZenohHub.enabled` / `auth.enabled` | `false` / `true` | 共用跨 Pod 認證中繼（佔 0 GPU、RollingUpdate 零中斷、強制 `:7448` Basic Auth） |
| `monitoring.exporterConfigMap.enabled` | `true` | 建立 `:9108` Exporter ConfigMap；`serviceMonitor` / `prometheusRule` / `grafanaDashboard` 可對接既有棧 |
| `coturn.enabled` | `false` | 隔離私網無法使用 UDP Mux 時啟用共用內部 Coturn |

---

## 8. Kubernetes 使用者層（Kustomize `k8s/` + 6 大上線前檢核 + `manage-user.sh`）

### 8.1 全部 13 個可插拔 Kustomize Components（`k8s/components/`）

| Component 路徑 | 實際作用 | 適用時機 |
| :--- | :--- | :--- |
| `../../components/flavor-egl` | 切換為 `:egl` 雙埠架構（`NGINX_PORT=8080` / `SELKIES_PORT=8081`、`BASIC_AUTH_*`、TCP Probe） | 需要完整 KDE + VirtualGL/EGL 桌面 |
| `../../components/apparmor-unconfined` | 設定 `appArmorProfile.type: Unconfined` | Ubuntu 24.04 開啟 unprivileged userns 限制時必開 |
| `../../components/seccomp-podman-localhost` | 切換客製 Seccomp `profiles/podman-rootless.json`（封鎖 45 高危 syscall） | Linux 生產環境強烈建議必開 |
| `../../components/smarter-device-tun` | 以 `smarter-devices/net_tun: 1` 取代 `hostPath: /dev/net/tun` | OPA Gatekeeper 禁止 `hostPath` 的叢集 |
| `../../components/cross-pod-ros` | 注入 `ROS_BRIDGE_HUB_ENDPOINT`、`WSS_URL` 與 `INSECURE_TLS=1` | 搭配 `rosZenohHub.enabled=true` 免查 Service |
| `../../components/gpu-none` | 移除 GPU 與 `rtx-gfx` 標籤並啟用純 CPU 軟體渲染 | 純 CPU 開發者（如 `alice`）混部 |
| `../../components/gpu-mig-1g-24gb-gfx` | 申請 `nvidia.com/mig-1g.24gb.gfx: 1` | RTX PRO 6000 1g.24gb+gfx 切片 |
| `../../components/gpu-mig-2g-48gb-gfx` | 申請 `nvidia.com/mig-2g.48gb.gfx: 1` | RTX PRO 6000 2g.48gb+gfx 切片（Isaac Sim 主力） |
| `../../components/node-pin-pro6000` | 鎖定 PRO 6000 並以 `nodeAffinity NotIn` 排除 H200/H100/A100/B300 | 多型號 GPU 混部生產叢集 |
| `../../components/monitoring` | 啟用 `SELKIES_ENABLE_METRICS_HTTP=true` 與 `:9108` Read-Only Sidecar | 納入生產 Prometheus + Grafana 監控 |
| `../../components/shared-isaac-sim` | 唯讀掛載 `isaac-sim-6-2-shared-ro-pvc` 與離線資產 PVC | 需執行 Isaac Sim 6.2 的開發者 |
| `../../components/transport-websockets` | 移除 UDP `hostPort`，強制 100% 走單一 Ingress TCP 443 | 防火牆全面封鎖 UDP 之網路 |
| `../../components/service-nodeport` | 將 Service 轉為動態 NodePort | 無 Ingress Controller 的單節點測試環境 |

### 8.2 推上生產環境前必確認的 6 大檢核（`./deploy/manage-user.sh preflight`）

1. **GPU Operator 現況**：確認 `ClusterPolicy` 的 `mig.strategy`（`mixed` vs `single`）、R570+ 驅動與節點 Taints。
2. **StorageClass 種類**：選用支援 Hard Quota 的區塊型儲存（`ceph-rbd` / `longhorn` / `topolvm`）；**嚴禁對 `selkies-podman-pvc` 使用 NFS**（僅唯讀 `shared-isaac-sim` ROX 適合 NFS/CephFS）。
3. **共用 Ingress-NGINX 規範**：確認預設 `IngressClass`、`selkies-wildcard-tls` Secret、WebSocket 長連線與 `proxy-body-size: 4g`。
4. **叢集資安門檻（PSA / OPA / AppArmor）**：確認 Ubuntu 24.04 AppArmor、Seccomp JSON 分發、以及是否需改開 `smarter-device-tun` 與 `transport-websockets`。
5. **`kube-prometheus-stack` 標籤**：核對 `serviceMonitorSelector` 與 `ruleSelector`（如 `release: kube-prometheus-stack`）。
6. **單台 RTX PRO 6000 (96GB) 實體規格**：支援 3–4 人建議 **CPU ≥ 32–64 vCPU、RAM ≥ 128–256 GiB、NVMe SSD ≥ 1–1.5 TB、`podPidsLimit ≥ 4096`**。

### 8.3 單人零中斷生命週期操作（`deploy/manage-user.sh`）

```bash
chmod +x deploy/manage-user.sh
./deploy/manage-user.sh preflight
./deploy/manage-user.sh create bob --flavor selkies --udp-port 50003 --mig 1g
./deploy/manage-user.sh apply bob --dry-run
./deploy/manage-user.sh apply bob        # 單人獨立套用，絕不影響其他在線使用者
./deploy/manage-user.sh hibernate bob    # replicas=0 釋放 MIG GPU，100% 保留個人 PVC
./deploy/manage-user.sh wake bob
./deploy/manage-user.sh status
```

---

## 9. （選配）全 Helm 雙映像使用者部署（`charts/selkies-user` v1.2.0）

`charts/selkies-user` 支援 `selkies.flavor: "auto"`、`selkies.encoder: "auto"`、`selkies.probe.type: "auto"` 與 `selkies.wayland: true|false`：

```bash
# 1. 部署 Selkies 風味（預設）
./deploy/deploy.sh dio --flavor selkies
# 或原生 Helm：
helm upgrade --install selkies-dio ./charts/selkies-user -n robotics \
  -f deploy/shared-defaults.yaml -f deploy/flavors/selkies.yaml -f deploy/users/dio.yaml

# 2. 部署 EGL 風味（KDE + nginx:8080 / selkies:8081 + tcpSocket 探針）
./deploy/deploy.sh dio --flavor egl

# 3. 啟用 Wayland (labwc + xwayland) 或純 CPU 模式覆寫
helm upgrade --install selkies-dio ./charts/selkies-user -n robotics \
  -f deploy/shared-defaults.yaml -f deploy/flavors/selkies.yaml -f deploy/users/dio.yaml \
  --set selkies.wayland=true --set selkies.session=auto
```

---

## 10. NVIDIA GPU Operator `+gfx` MIG 安全切分

[`deploy/gpu-operator/custom-mig-parted-config.yaml`](./deploy/gpu-operator/custom-mig-parted-config.yaml) 提供 RTX PRO 6000 Blackwell (96GB) 四組 Profile：`all-disabled`、`all-1g.24gb.gfx`（4×24GB）、`all-2g.48gb.gfx`（2×48GB）與主力混切 `rtx6000-mixed-1x2g-2x1g-gfx`（1×48GB + 2×24GB）。

```bash
chmod +x deploy/gpu-operator/apply-pro6000-mig-safe.sh
# 強制檢查目標必為 RTX PRO 6000 且無線上使用者 Pod，原地合併 ConfigMap 免改 ClusterPolicy
./deploy/gpu-operator/apply-pro6000-mig-safe.sh --dry-run <pro6000-node-1>
./deploy/gpu-operator/apply-pro6000-mig-safe.sh --apply <pro6000-node-1>
```

---

## 11. Blender 4.5 + MCP → Isaac Sim 6.2 → ROS 2 Jazzy 全流程

`selkies-v6` 與 `egl-v6` 皆預裝 **Node.js 22.23.5 LTS**、**Blender 4.5.17 LTS** 與 **`mcp-for-blender` 2.4.1**，實現「AI Agent 自然語言建模 → OpenUSD/URDF 匯出 → Isaac Sim 6.2 物理模擬 → ROS 2 Jazzy 關節控制」完整閉環（詳見 [第 7 章專文](./docs/index.html#blender-mcp) / [`docs/blender-isaac-ros.html`](./docs/blender-isaac-ros.html)）：

```text
AI Agent (Claude / Cursor / Antigravity)
   │  stdio / MCP
   ▼
mcp-for-blender 2.4.1 (/usr/local/bin/mcp-for-blender)
   │  TCP 127.0.0.1:9876
   ▼
Blender 4.5.17 LTS (blender_mcp_addon 自動啟用)
   │  匯出 OpenUSD (.usd/.usda) 或 URDF + Mesh (.stl/.dae)
   ▼
Isaac Sim 6.2 (Articulation Root + Physics Scene + OmniGraph ROS 2 Bridge)
   │  /joint_states (Pub) ◄──► /joint_command (Sub)
   ▼
ROS 2 Jazzy (ros2_control / MoveIt 2 / Fast DDS 127.0.0.1 + Zenoh Bridge)
```

1. **啟動 Blender + MCP**：在遠端桌面終端機執行 `blender-mcp-launch`（自動啟用 Addon 並監聽 `127.0.0.1:9876`）。
2. **設定 MCP Client**：
   - 容器內本機：`{"mcpServers":{"blender":{"command":"/usr/local/bin/mcp-for-blender","args":[]}}}`
   - 主機跨容器：`{"mcpServers":{"blender":{"command":"docker","args":["exec","-i","<container>","/usr/local/bin/mcp-for-blender"]}}}`
3. **建模與匯出**：使用公尺制（Meters）與 Z-Up、`Apply Transform`（Scale=1.0），以 `bpy.ops.wm.usd_export(filepath="/home/ubuntu/arm_2dof.usd", export_materials=True)` 匯出 OpenUSD（或 URDF + `.stl/.dae`）。
4. **Isaac Sim 6.2 + ROS 2 控制**：執行 `launch-isaac-sim` 載入 USD、掛上 Articulation Root 與 OmniGraph `ROS2 Publish/Subscribe Joint State`（Domain `0`），再於終端機實測：
   ```bash
   ros2 topic list
   ros2 topic echo /joint_states
   ros2 topic pub --once /joint_command sensor_msgs/msg/JointState \
     "{name: ['joint_1', 'joint_2'], position: [0.5, -0.8]}"
   ```

---

## 12. Prometheus + Grafana 監控系統

支援 6 大指標層級（串流 QoE FPS/RTT/掉幀、高基數清洗、RTX PRO 6000 MIG DCGM、Memory/`/dev/shm`/CPU Throttling、PVC 空間、服務與 `ros-bridge` 健康），提供 22 面板離線 Grafana Dashboard 與 12 條 Prometheus 告警：

```bash
# 生產 K8s（對接既有 kube-prometheus-stack，零額外 Server）
helm upgrade --install robotics-infra ./charts/robotics-infra -n robotics \
  --set monitoring.serviceMonitor.enabled=true \
  --set monitoring.prometheusRule.enabled=true \
  --set monitoring.grafanaDashboard.enabled=true

# 本機測試機一鍵啟動（Grafana :3000 / Prometheus :9090 / Exporter :9108）
docker compose -f monitoring/docker-compose.yml up -d
```

---

## 13. 生產安全基線與 Trivy CVE 修補報告

- **非 Root 與最小權限**：`USER ubuntu`（UID/GID/fsGroup `1000`）、`privileged: false`、`hostNetwork/PID/IPC: false`、`capabilities.drop: ["ALL"]` 僅留 `SETUID`、`SETGID`、`CHOWN`、`FOWNER`、`DAC_OVERRIDE`、`AUDIT_WRITE`。
- **客製 Seccomp Profile**：[`podman-rootless-seccomp.json`](./charts/robotics-infra/files/podman-rootless-seccomp.json) 封鎖 45 項高危 syscall（`bpf`、`io_uring_*`、`ptrace`、`kexec_load`、`keyctl`、`init_module` 等）。
- **Trivy CVE 修補成果**：可修補 **CRITICAL 100% 清零（71 → 0）**、可修補 **HIGH 實質清零（1,104 → 0，僅餘 2 項 Firefox PPA epoch 誤報）**、Python `pillow 13.0.0` / `msgpack 1.2.4` 與移除 `ipp-usb` 後漏洞全清零。
  ```bash
  docker run --rm -v /var/run/docker.sock:/var/run/docker.sock \
    aquasec/trivy:latest image --ignore-unfixed --severity CRITICAL,HIGH fritingo/robot-infra:selkies-v6
  ```

---

## 14. 常見問題排解（18 大實戰根因與永久解法）

1. **Helm NetworkPolicy `ipBlock.except` 報錯**：已於 `_helpers.tpl` 加入 `cidrIsStrictSubset` 過濾，並預設 `networkPolicy.enabled=false`。
2. **非 MIG 顯卡（如 RTX 4070 Ti SUPER）與預設 StorageClass**：`k8s/base/deployment.yaml` 預設申請通用 `nvidia.com/gpu: 1`（MIG 改為獨立積木）；`pvc.yaml` 省略 `storageClassName` 自動沿用預設值。
3. **單節點 `ingress-nginx` hostNetwork Webhook 拒連**：安裝時加上 `--set controller.admissionWebhooks.enabled=false` 與 `--set controller.watchIngressWithoutClass=true`。
4. **桌面跳出 `.local/share/user-places.xbel: Permission denied`**：`init-perms.sh` 啟動時自動遞迴修正掛載第二 PVC 產生的 `.local` 目錄權限。
5. **`mig-podman` 報 `mount proc: Operation not permitted` 或非法 `--device ://nvidia.com`**：`mig-podman` 已自動偵測 K8s `/proc` 遮罩並注入 `--pid=host --cgroups=no-conmon`。
6. **WebSocket SSH 失敗或登入後遺失環境變數**：帳號固定為 `ubuntu`、密碼為 `LINUX_PASSWORD`、`websocat` 必加 `--binary --exit-on-eof -k`；已移除 `pam_limits.so` 並加入 `--ping-interval 30` 與 `/tmp/pod-robotics.env`。
7. **跨 Pod ROS 2 未開橋接卻互見 Topic**：`config/fastdds.xml` 硬鎖 `127.0.0.1` + `SHM`，物理封鎖 `eth0` 多播。
8. **WebRTC UDP Mux (50001) 本機測試連不通或撞埠**：請由區網另台電腦測試避免 Hairpin NAT；重開機殘留的 `UnexpectedAdmissionError` Pod 須刪除釋放 `hostPort`。
9. **主機重開機後 `kubectl` 連 6443 被拒**：執行 `sudo swapoff -a && sudo sed -i '/swap/s/^/#/' /etc/fstab && sudo systemctl restart kubelet`。
10. **本機 `docker push` 權限不足**：將使用者加入 `docker` 群組或以 `sudo DOCKER_CONFIG=$HOME/.docker` 沿用已登入憑證。
11. **Podman 報 `mount .../overlay, flags: 0x1000: permission denied`**：Ubuntu 24.04 AppArmor 阻擋 `MS_BIND`；本機加 `--security-opt apparmor=unconfined`，K8s 套用 `components/apparmor-unconfined`。
12. **Podman 報 `crun: mount 'proc'` 且 `--pid=host` 與 `cgroups="disabled"` 互斥**：保留 `cgroups="disabled"` 時加 `-v /proc:/proc`；或改用 `mig-podman`（`--pid=host --cgroups=no-conmon`）。
13. **Legacy Docker Builder 產出 0-byte 環境檔**：已將 `config/99-robotics-env.sh` 與 `supervisor/supervisord-nonroot.conf` 實體化取代 heredoc，建置建議加 `DOCKER_BUILDKIT=1`。
14. **非互動式 SSH 遺失 `ROS_DISTRO` / `DISPLAY`**：已透過 `_ROBOTICS_ENV_LOADED` + `BASH_ENV=/etc/profile.d/99-robotics-env.sh` + `/etc/environment` 雙寫根治。
15. **多租戶 `:selkies` 報 `OSError: [Errno 24] inotify instance limit reached`**：`Dockerfile.selkies` 已修補 `watchdog` 自動回退 `PollingObserver`，生產節點建議 `sysctl fs.inotify.max_user_instances=1024`。
16. **`:selkies` 啟動 Isaac Sim 6.2 報 `Driver Version: 0.00` / `[omni.rtx] No device could be created`**：已內建 `nvidia_icd.json`、`10_nvidia.json`、`nvidia_layers.json` 與 `selkies-*/Xauthority` 自動偵測。
17. **`:egl` 8080/8081 埠碰撞、401 Probe 與多餘內部 `turnserver`**：Helm `selkies.flavor: "auto"` 與 `components/flavor-egl` 自動隔離 `NGINX_PORT=8080` / `SELKIES_PORT=8081`、停用內部 TURN 並套用免認證探針。
18. **瀏覽器遠端桌面卡鍵 / 黏滯按鍵（Stuck Keyboard）**：已實作 3 層防護（`Xvfb -r`、`input_handler.py` keysym/keymap 重置、`selkies-core.js` 焦點遺失釋放），且 `:selkies-v6` 支援 `SELKIES_WAYLAND=true`（`labwc` + `xwayland`）與 `:egl-v6` 雙風味切換。
