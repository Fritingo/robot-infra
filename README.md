# `robot-infra` — Air-Gapped 多租戶 GPU 機器人開發與模擬平台 (`v6`)

面向離線內網（Air-Gapped）Kubernetes（MIG GPU 切分）與單機 Docker 環境的機器人基礎設施，整合 **Unified Zenoh (`rmw_zenoh_cpp`)**、**Selkies 2.3.0 (Rust) / EGL 雙風味遠端桌面**、**Rootless GPU Podman** 與 **Blender 4.5 + MCP → Isaac Sim 6.2 → ROS 2** 開發管線。

---

## 文件導覽（Documentation Map）

| 文件 | 說明 |
| :--- | :--- |
| [SPEC.md](./SPEC.md) | 核心功能規格書（Dual-Flavor、`FR-01`~`FR-08`、介面/NFR/AC、已知設計缺陷與改進路線圖） |
| [docs/MANUAL.md](./docs/MANUAL.md) | 完整操作手冊（Air-Gapped 部署、MIG/Podman、Zenoh Sidecar/Hub、故障排除） |
| [docs/index.html](./docs/index.html) | 互動式網頁手冊入口 |
| [docs/blender-isaac-ros.html](./docs/blender-isaac-ros.html) | Blender 4.5 + MCP → Isaac Sim 6.2 → ROS 2 串接指南 |

---

## Dual-Flavor 映像與離線 Base64 分塊

| Flavor | 映像標籤 | 基底與串流引擎 | Base64 分塊 | 完整 tar SHA256 |
| :--- | :--- | :--- | :--- | :--- |
| **Selkies（預設）** | `fritingo/robot-infra:selkies-v6` | `ubuntu:24.04` + XFCE4 + **Selkies 2.3.0 (Rust)**（支援 `SELKIES_WAYLAND=true`） | `selkies-v6_00` ~ `02`（3 塊） | `ae58ac79ee23939f8c693b8961c10ff9dedf0e1144521f2643baec8431e9a1d6` |
| **EGL（備用）** | `fritingo/robot-infra:egl-v6` | `nvidia-egl-desktop:24.04` + `selkies-gstreamer` + `nginx` | `egl-v6_00` ~ `07`（8 塊） | `3738b360361d109b2dc754f7d36b1bac5c24423f25830c942e6ad386bfdf2f8b` |

---

## 核心能力摘要

- **Unified Zenoh (`rmw_zenoh_cpp`)**：全系統預設使用 `zenoh-session.json5` 連線 `127.0.0.1:7447`，單機由 `rmw_zenohd` 服務，K8s 由 `zenoh-router` Sidecar（[scripts/start-zenoh-sidecar.sh](./scripts/start-zenoh-sidecar.sh)）對接中心 Zenoh Hub（ACL + 影像降採樣）。
- **Selkies 2.3.0 (Rust) 防卡鍵串流**：結合 `Xvfb -r`、`keyboards.xml` 與 `SELKIES_WEB_ROOT=/opt/selkies/web-patched`，確保 `auto repeat: off` 與焦點切換不殘留按鍵。
- **Rootless GPU Podman (`mig-podman`)**：自動注入 GPU/Vulkan/EGL、`Xauthority` 與 `/opt/robot-infra/zenoh-overlay/jazzy`，讓無特權容器免重編譯直連 Unified Zenoh。
- **實體機器人橋接 (`ros-bridge`)**：管理遠端 Zenoh Router 連線與高頻影像主題降採樣保護。
- **AI 3D 模擬管線**：內建 Blender 4.5.17 LTS + `mcp-for-blender` (`1.30.0`) 與 Isaac Sim 6.2 啟動器（[scripts/launch-isaac-sim](./scripts/launch-isaac-sim)）。

---

## 快速開始（Quick Start）

### 1. 單機 Docker（`selkies-v6`）
```bash
# 若為離線 Base64 分塊還原：cat selkies-v6_* | base64 -d | docker load
docker run -d --name robot-dev --gpus all \
  -p 8080:8080 -p 7447:7447 \
  -e NVIDIA_DRIVER_CAPABILITIES=all \
  fritingo/robot-infra:selkies-v6
# 瀏覽器開啟 http://localhost:8080，健康檢查：curl http://localhost:8080/api/health
```

### 2. Kubernetes（Helm）
```bash
helm upgrade --install robotics-infra ./charts/robotics-infra -n robotics --create-namespace
helm upgrade --install user-alice ./charts/selkies-user -n robotics \
  --set selkies.flavor=selkies --set image.tag=selkies-v6
```

### 3. Blender + MCP → Isaac Sim 6.2 → ROS 2
```bash
blender-mcp-launch          # 啟動 Blender 4.5.17 + MCP Server (127.0.0.1:9876)
launch-isaac-sim            # 啟動 Isaac Sim 6.2（含 Vulkan ICD 與 Xauthority 自動偵測）
ros2 topic list             # 透過 Unified Zenoh (rmw_zenoh_cpp) 檢視話題
```

---

## 目錄結構總覽

| 目錄 | 用途 |
| :--- | :--- |
| [docker/](./docker/) | `Dockerfile.selkies`（`selkies-v6`）與 `Dockerfile.egl`（`egl-v6`）建置檔 |
| [charts/](./charts/) | Helm Charts（`robotics-infra`、`selkies-user`、`coturn-infra`） |
| [k8s/](./k8s/) | Kustomize 基底與元件（`flavor-egl`、`seccomp-podman-localhost`、`apparmor-unconfined`） |
| [config/](./config/) | `zenoh-session.json5`、`zenoh-router-pod.json5`、`zenoh-hub.json5`、Vulkan/EGL ICD、環境設定 |
| [scripts/](./scripts/) | `mig-podman`、`ros-bridge`、`launch-isaac-sim`、`blender-mcp-launch`、`start-zenoh-sidecar.sh` |
| [deploy/](./deploy/) | 離線部署腳本與 `verify-helm-namespace-scope.sh` |
| [monitoring/](./monitoring/) | Prometheus 指標匯出與監控設定 |
| [docs/](./docs/) | 完整操作手冊（`MANUAL.md`）與互動式網頁文件 |
