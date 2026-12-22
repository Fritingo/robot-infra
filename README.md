# robot-infra v3.0

純內網（Air-Gap）、無 HTTPS、100 位開發者規模的 Kubernetes GPU 遙控桌面平台，專為 **ROS 2 Jazzy + MoveIt 2**、**Blender 4.5 LTS + MCP** 與 **Isaac Sim 6.2** 開發設計。

## v3.0 核心架構與原則

- **100 租戶 / 4 台專用 GPU 節點 / 5 個團隊 Namespace**：透過 `robot-team-a` ～ `robot-team-e`（每組 20 人）搭配 `workload=robot-gpu` 節點標籤、Toleration 與 `topologySpreadConstraints`，將 100 個租戶 Pod 均勻分散至 4 台專用 GPU 節點（每節點約 25–30 人）。
- **零 Cluster-Scoped 與零 RBAC**：所有部署物件皆為標準 Namespace-scoped 資源，不建立任何 `Role`、`RoleBinding`、`ClusterRole`、`ClusterRoleBinding`、`ServiceAccount`、`CRD` 或全域網路政策，且 Pod 強制 `automountServiceAccountToken: false`。
- **零干擾 `NetworkPolicy`**：所有團隊 `NetworkPolicy` 皆將 `podSelector` 鎖死於 `app.kubernetes.io/part-of: robot-infra` 與 `app.kubernetes.io/component: tenant`（絕不使用空 `podSelector: {}`），不影響同叢集其他業務。
- **純 Air-Gap 與無 HTTPS**：所有映像經由內部 Registry（如 `registry.internal:5000`）與共享 `robot-registries-conf` ConfigMap 鏡像拉取；Ingress 強制停用 HTTPS 重導向；Selkies X11（XFCE4）同時支援 **WebSockets**（含 `jpeg` 備援）與 **WebRTC**（每租戶獨立 `udpMuxPort` `59001–59100` + `rtc-config-airgap.json`）。
- **B3 + NAS 七重掛載架構（容器儲存雙模式）**：固定容器帳號 `dev`（UID/GID `1000`，家目錄 `/home/dev`），持久化資料寫入個人 NAS PVC（`/home/dev`，40Gi）與共享唯讀 ROX PVC（`/opt/isaac-assets`、`/opt/robot-skills`，可選掛載共享主程式 `/opt/isaac-sim`）；Podman `overlay` 層（`/home/dev/.local/share/containers`，60Gi）**預設採節點本機 PVC 模式**（`storage.containers.type: pvc`、`StorageClass: robot-local-path`、本機 `ext4`/`xfs` NVMe、`WaitForFirstConsumer` + `Retain` + `helm.sh/resource-policy: keep`，Pod 刪除重建後仍保留已拉取/建置的映像），亦可於 `fleet/teams.yaml` 或 `scripts/render-fleet.sh --containers-mode emptyDir` 切換回傳統 B3 `emptyDir`（60Gi 暫存）模式；**嚴禁**掛載於 `nas-nfs` 或任何 NFS StorageClass。其餘高速暫存寫入本機 `emptyDir`（`/home/dev/.cache` 10Gi、`/tmp` 8Gi）與記憶體 `tmpfs`（`/dev/shm` 4Gi、`/run/user/1000` 1Gi）。cuRobo / Warp JIT 快取可在持久化 NAS（`/home/dev/.local/curobo_cache/{warp,curobo}`）與本機暫存（`/home/dev/.cache`）間透過環境變數切換。
- **雙零迴圈 Helm Charts + 離線 CI 驗證**：拆分為團隊層 `charts/robot-platform` 與單租戶層 `charts/robot-workspace`，由 `fleet/{teams.yaml,tenants.csv}` 經 `scripts/render-fleet.sh` 一次產出 `deploy/` 清單，並由 `scripts/verify-deploy.sh` 執行 8 項自動化稽核。
- **唯讀監控與告警**：移除自動回收 CronJob 與 RBAC，改提供唯讀 `monitoring/prometheus-alerts.yaml` 與 `monitoring/grafana-gpu-fleet.json`，直接整合既有 Prometheus / DCGM Exporter / Grafana。

## 核心模組一覽

| 模組 | 技術與預設配置 | 說明 |
| :--- | :--- | :--- |
| 遙控桌面 | Selkies X11 / XFCE4 (`8080`)、XRDP (`3389` / `/rdp` `3390` · 選配 `rdp-router`) | 無 HTTPS 內網適用：WebSockets (`jpeg` fallback) / WebRTC (`udpMuxPort` `59001–59100`)；XRDP 啟動動態產生 `/run/user/1000/xrdp/key.pem` (`0600`)，可搭 `infra/rdp-router` 共享單一 TCP `:3389` |
| 遠端終端 | OpenSSH (`2222` / `/ssh` `2223`) | 支援 `${SSH_PORT:-2222}` 設定與 Ingress `/ssh` WebSocket 通道；Host Keys 持久化於 `/home/dev/.ssh/host_keys` |
| 機器人開發 | ROS 2 Jazzy + MoveIt 2 (`rmw_fastrtps_cpp`) | 預設 FastDDS `127.0.0.1` UDPv4 單 Pod 隔離，可選 `ROS_FASTDDS_PROFILE=shm` 64MB Zero-Copy |
| 3D 與模擬 | Blender 4.5 LTS + MCP (`9876`)、Isaac Sim 6.2 (`8226`) | 透過 ROX PVC 共享 `/opt/isaac-assets` 與 `/opt/robot-skills`，內建 `launch-isaac-sim` 與 `blender-mcp-launch` |
| 容器執行 | Rootless Podman / Docker (`mig-podman`) + `docker compose` | `overlay` 驅動落盤於本機 NVMe PVC（`robot-local-path`，60Gi，預設）或 `emptyDir`（60Gi 暫存），嚴禁 NFS；`runroot` 與 `podman.sock` 位於 `/run/user/1000` |
| 編排與驗證 | `charts/robot-platform` + `charts/robot-workspace` | 單一真實來源 `fleet/{teams.yaml,tenants.csv}` → `scripts/render-fleet.sh` → `scripts/verify-deploy.sh` → `kubectl apply -R -f deploy/` |
| 唯讀監控 | Prometheus Alerts + Grafana Dashboard | 24h GPU 閒置榜、VRAM 用量（`DCGM_FI_DEV_FB_USED`）、NAS PVC (>85%)、Containers Local-Path PVC (>85%)、`emptyDir` (>85%)、GPU 節點 `/var/lib/kubelet` & `/var/lib/robot-local-path` (>80%)、`OOMKilled` 與 4 節點負載分佈 |

## 三倉庫生態統一版本矩陣與整合

本平台與 Agent 技能包 **`robot-skill`** 及 cuRobo v2 GPU 運動規劃模組 **`robot-curobo`** 採統一版本與 B3 + NAS 掛載規範：

| 倉庫 | 統一版本 | 映像 / Bundle 標籤 | 職責與整合路徑 |
| :--- | :---: | :--- | :--- |
| **`robot-infra`** | **v3.0.0** | `fritingo/robot-infra:v3.0.0`, `:minimal`, `:latest`（內網鏡像如 `registry.internal:5000/robot-infra/workspace:3.0.0`） | 100 租戶 Air-Gap Kubernetes GPU 桌面平台、固定帳號 `dev`（UID/GID `1000`）、B3 + NAS 七重掛載、雙零迴圈 Helm Charts（`robot-platform` + `robot-workspace` `3.0.0`） |
| **`robot-skill`** | **v3.3.0** | 離線技能包 `fritingo/robot-skill:v3`, `:v3.3.0`, `:latest`（非 K8s Pod 映像） | Blender 4.5 + Isaac Sim 6.2 + ROS 2 Jazzy + MoveIt 2 技能包與預檢工具；於管理機解包一次放上團隊共享 ROX PVC 唯讀掛載於 **`/opt/robot-skills`** |
| **`robot-curobo`** | **v1.2.0** | 離線技能包 `fritingo/robot-curobo:v1`, `:v1.2.0`, `:latest`；內層執行期映像 `robot-curobo:v2-jazzy` | 以 Rootless Podman（`mig-podman`）解耦執行 NVIDIA cuRobo v2；外層↔內層強制使用 FastDDS `127.0.0.1` UDPv4-only（`/etc/ros/fastdds-localhost.xml`），持久化 Warp/cuRobo JIT 快取建議導向 `/home/dev/.local/curobo_cache/{warp,curobo}` |

> 整合細節與 B3 + NAS 快取取捨請參閱 [B3 + NAS 開發者使用規範](doc/03-tenant-user-guide.md) 與 [ROS 2 FastDDS 與 Rootless Docker 指南](doc/03-tenant-user-guide.md)。

## Docker Images 總覽與 `local-path-provisioner` 用途說明

完整 4 大類離線映像清單請見權威總表 [從零開始完整建置與部署手冊 §0.4](doc/01-production-deploy.md#04-docker-images-完整盤點總表4-大分類與-local-path-provisioner-用途說明)，快速摘要如下：

1. **Production Air-Gap 執行期映像（須同步至 `registry.internal:5000`）**：
   - **核心工作區（一律必備）**：`registry.internal:5000/robot-infra/workspace:3.0.0`（對應 `fritingo/robot-infra:v3.0.0`）。
   - **僅預設 `robot-local-path` PVC 模式需要（`emptyDir` 模式免用）**：
     - `registry.internal:5000/rancher/local-path-provisioner:v0.0.39`（來源 `docker.io/rancher/local-path-provisioner:v0.0.39`；單倉預檢鏡像 `docker.io/fritingo/robot-infra:local-path-provisioner-v0.0.39`）：僅排程於 4 台 `workload=robot-gpu` 節點，以專屬 `PROVISIONER_NAME=robot-infra.io/local-path` 監聽 `robot-local-path` PVC，動態於 `/var/lib/robot-local-path` 建立 `60Gi` 本機 ext4/xfs PV，讓 Podman 映像層跨 Pod 重啟不消失且完全不碰 NFS。
     - `registry.internal:5000/library/busybox:1.38-musl`（來源 `docker.io/library/busybox:1.38-musl`；單倉預檢鏡像 `docker.io/fritingo/robot-infra:busybox-1.38-musl`）：Provisioner 按需啟動的短暫 `helper-pod`，執行目錄 `setup`（`mkdir -m 0755` + `chown 1000:1000`）與 `teardown`（亦同時兼任 `smoke-test-tenant.sh` Gate C.3 `SMOKE_COMPOSE_IMAGE` 預設映像，取代 `alpine:3.20` 並減少內網鏡像數量）。
     - **若採舊版 B3 暫存模式（`storage.containers.type: emptyDir` / `./scripts/render-fleet.sh --containers-mode emptyDir`），完全不需要 `local-path-provisioner`，也無須安裝 `infra/local-path-gpu/local-path-gpu-nodes.yaml`。**
   - **單一入口多租戶 RDP 路由（選配免 `websocat`）**：`registry.internal:5000/robot-infra/rdp-router:3.0.0`（Docker Hub：`fritingo/robot-infra:rdp-router-3.0.0`，見 [infra/rdp-router/README.md](infra/rdp-router/README.md)），僅開放單一 TCP `:3389`，依 Remmina `Load balance info` / `Cookie` / `tsv://` 分流至各租戶。
   - **選配內層 / 冒煙映像**：`robot-curobo:v2-jazzy`（cuRobo v2 執行期）、`library/ubuntu:24.04`（`SMOKE_GPU_IMAGE`）、`library/busybox:1.38-musl`（`SMOKE_COMPOSE_IMAGE`，與 Local-Path Helper 共用，免額外鏡像 `alpine`）、`library/ros:jazzy-ros-base`（`SMOKE_ROS_IMAGE` / cuRobo 基底）。
2. **離線技能發佈包（非 K8s 執行期 Pod）**：`fritingo/robot-skill:v3.3.0` 與 `fritingo/robot-curobo:v1.2.0`（基於 `busybox:1.38-musl` 封裝 `.zip`），於管理機解包一次放上 `/opt/robot-skills` ROX PVC。
3. **外網建置機 `FROM` 基底映像（K8s 不拉取）**：`node:22-slim`、`golang:1.26.12-bookworm`、`ubuntu:24.04`、`ros:jazzy-ros-base`、`busybox:1.38-musl`。
4. **叢集既有基礎設施（不由本倉庫部署）**：`ingress-nginx`、CoreDNS、NVIDIA GPU Operator / `dcgm-exporter`、Prometheus / Grafana、既有 NAS NFS CSI（`nas-nfs`）。

## 快速開始

### 1. GPU 專用節點一次性初始化（僅限 4 台 `workload=robot-gpu` 節點）

```bash
# 先乾跑檢查節點狀態（切勿在非 GPU 節點執行）
sudo bash scripts/init-gpu-node.sh --dry-run

# 套用 4 項高密度核心參數（/etc/sysctl.d/99-robot-gpu-node.conf）並建立/驗證 /var/lib/robot-local-path（本機 ext4/xfs）
sudo bash scripts/init-gpu-node.sh

# 叢集管理員一次性安裝 node-local StorageClass 與 Provisioner（獨立於 deploy/ 與 charts/ 之外；僅預設 pvc 模式需要，--containers-mode emptyDir 可略過）
kubectl apply -f infra/local-path-gpu/local-path-gpu-nodes.yaml
```

> 同時將 `charts/robot-workspace/files/podman-rootless-seccomp.json` 複製至 `/var/lib/kubelet/seccomp/`，並於 Ubuntu 24.04+ 節點安裝 `security/apparmor/install-apparmor-profile.sh`。詳見 [Kubernetes 專用 GPU 節點設定指南](doc/01-production-deploy.md)。

### 2. 編輯 Fleet 清單並離線渲染 / 驗證

```bash
# 1. 編輯團隊配額與內部 Registry 設定：fleet/teams.yaml
# 2. 編輯租戶清冊（最多 100 列）：fleet/tenants.csv

# 3. 產出所有團隊與租戶的 Kubernetes YAML 至 deploy/
./scripts/render-fleet.sh

# 4. 執行 CI 安全與配額閘道（必須 100% 通過才可套用）
./scripts/verify-deploy.sh

# 5. 分團隊或整批套用至叢集（前提：團隊 Namespace 已由叢集管理員預先建立）
kubectl apply -f deploy/00-robot-team-a/
```

### 3. 本機 Docker 單機驗證（固定 `dev` 帳號 / UID 1000）

```bash
docker run -d --name robot-infra \
  --gpus all --shm-size=4g \
  --security-opt seccomp="$(pwd)/charts/robot-workspace/files/podman-rootless-seccomp.json" \
  --security-opt apparmor=unconfined \
  --cap-drop=ALL --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \
  -v robot-podman-storage:/home/dev/.local/share/containers \
  -p 8080:8080 -p 3389:3389 -p 2222:2222 -p 2223:2223 -p 3390:3390 \
  -e NVIDIA_DRIVER_CAPABILITIES=all \
  -e SELKIES_MODE=websockets \
  -e SELKIES_ENABLE_HTTPS=false \
  -e SELKIES_BASIC_AUTH_USER=dev \
  -e SELKIES_BASIC_AUTH_PASSWORD=changeme \
  -e PASSWD=changeme \
  registry.internal:5000/robot-infra/workspace:3.0.0
```

### 4. 匯入唯讀監控規則與 Grafana 儀表板

- **Prometheus**：將 [monitoring/prometheus-alerts.yaml](monitoring/prometheus-alerts.yaml) 加入 Prometheus `rule_files:`（或將 `groups:` 內嵌至既有 `PrometheusRule`）。
- **Grafana**：於 Grafana UI 選擇 **Dashboards → Import**，上傳 [monitoring/grafana-gpu-fleet.json](monitoring/grafana-gpu-fleet.json) 並綁定既有 Prometheus 資料來源。

## 詳細操作指南

- [從零開始完整建置與部署手冊（節點設定、StorageClass、Isaac Sim ROX PVC、全車隊上線）](doc/01-production-deploy.md)
- [B3 + NAS 開發者使用規範（7 重掛載、持久化與 Air-Gap Registry）](doc/03-tenant-user-guide.md)
- [無 HTTPS 內網 Selkies 驗證指引（WebSockets / WebRTC / XRDP / SSH）](doc/03-tenant-user-guide.md)
- [Selkies 桌面、XRDP 與 SSH 連線指南](doc/03-tenant-user-guide.md)
- [雙 Helm Charts、Fleet 清單與多租戶部署指南](doc/01-production-deploy.md)
- [Kubernetes 專用 GPU 節點設定與 B3 + NAS 架構指南](doc/01-production-deploy.md)
- [ROS 2 FastDDS 與 Rootless Docker 指南](doc/03-tenant-user-guide.md)
- [Rootless Docker 安全性稽核與強化指南](doc/04-security-and-images.md)
- [Blender 4.5 LTS 與 Isaac Sim 6.2 指南](doc/03-tenant-user-guide.md)
- [多租戶 Compose 指南與維運 Runbook](doc/03-tenant-user-guide.md)
- [完整功能測試與驗證指南（v3.0 Docker、K8s Fleet 與 PVC 災難復原）](doc/05-ops-and-troubleshooting.md)
- [個別資源調整與監控告警操作手冊（`tenants.csv` / `overrides` / Prometheus / Grafana Runbook）](doc/06-resource-tuning-and-monitoring.md)
- [v3.0.0 實機驗證與三倉庫改進報告（`robot-infra` v3.0.0 / `robot-skill` v3.3.0 / `robot-curobo` v1.2.0）](doc/archive/v3-cluster-and-skill-verification-report.md)
- [v3.0.0 Trivy CVE 安全稽核與漏洞修復報告（0 Fixable HIGH/CRITICAL、0 Secrets）](doc/archive/v3-cve-security-audit.md)
- [歷史報告：v2.x 端對端真實 GPU 驗證報告](doc/archive/e2e-verification-report.md) · [v2.1 強化與修復紀錄](doc/archive/hardening-and-bugfixes-v2.1.md)
