# 多租戶 Compose 指南與維運 Runbook（v3.0）

本文件說明在 `robot-infra` v3.0（100 租戶 / 4 台專用 GPU 節點 / B3 + NAS NFS / 純內網 Air-Gap）環境中使用 Rootless `docker compose` 的規範、3 項強制 Smoke Test Gates 執行方式、常見故障排除、唯讀監控告警應對與叢集前置條件。

---

## 1. 租戶 `docker compose` 使用規範

在固定帳號 `dev`（UID `1000`，`/home/dev`）的 Rootless Podman 環境執行 `docker compose` 時，請遵守以下規則（完整 B3 掛載說明見 [B3 + NAS 開發者使用規範](b3-nas-developer-guide.md)）：

### 1.1 僅綁定高埠號 (`>= 1024`) 並使用 `network_mode: host`
- 非特權使用者無法綁定 `< 1024` 的低埠號（如 `80`、`443`）。
- 因預設不掛載 `/dev/net/tun`（`mountTun: false`），請在服務中設定 `network_mode: host`。
- 請將服務埠對應至 `1024` 以上（例如 `18080`），並避開系統保留埠：`8080`（Selkies）、`2222`/`2223`（SSH / WS）、`3389`/`3390`（XRDP / WS）、`8226`（Isaac API）、`9876`（Blender MCP）與個人 `udpMuxPort`（`59001–59100`）。

### 1.2 Bind-Mount（NAS 跨節點持久化）vs. Named Volumes（本機容器儲存：預設 NVMe PVC / 舊版暫存 `emptyDir`）
- 內層容器以 `dev`（UID `1000`）單一 UID User Namespace 執行。
- **需要跨 Pod 重啟與跨節點遷移保留的資料**：請 Bind-Mount 至 `/home/dev/...`（個人 NAS NFS PVC，40Gi），並確保目錄由 `dev:dev`（`1000:1000`）擁有。
- **高 IOPS 暫存資料 / Named Volumes**：Podman Named Volumes 存放在 `/home/dev/.local/share/containers`（**預設 `pvc` 模式**為 `60Gi` `robot-local-path` 節點本機 NVMe PVC，同節點 Pod 重啟會保留；**舊版 `emptyDir` 模式**下 Pod 重啟即清空），效能極佳，適合放置容器映像層、可重建快取或本機測試資料庫；跨節點關鍵資料仍應放 NAS `/home/dev`。

### 1.3 安全清理映像與容器 (`podman-prune-safe`)
- 切勿直接執行 `docker system prune -a --volumes` 以免誤刪作用中的資料卷。
- 建議定期執行 `podman-prune-safe` 僅清理已停止容器與懸空映像，避免觸發 `RobotTenantContainersPvcUsageHigh` (>85%，預設 `pvc` 模式)、`RobotTenantEmptyDirUsageHigh` (>85%) 或 GPU 節點 `/var/lib/kubelet` / `/var/lib/robot-local-path` (>80%，`RobotGpuNodeKubeletDiskUsageHigh`) 告警。

### 1.4 共享 GPU 與 ROS 2 FastDDS 通訊
- **GPU 穿透**：於 `compose.yaml` 透過 `deploy.resources.reservations.devices`（或 `docker run --gpus all`）傳遞外層 Pod 分配到的 GPU。
- **ROS 2 FastDDS**：設定 `network_mode: host`，掛載 `/etc/ros/fastdds-localhost.xml:/etc/ros/fastdds-localhost.xml:ro`，維持相同 `ROS_DOMAIN_ID` 與 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp`。

---

## 2. 執行 3 項強制 Smoke Test Gates

在租戶 Pod 內執行 [`scripts/smoke-test-tenant.sh`](../scripts/smoke-test-tenant.sh)（任一 Gate 失敗將回傳非零退出碼）：

```bash
./scripts/smoke-test-tenant.sh
```

### 常用參數與環境變數
- `--cpu-only`：跳過 Gate A GPU 檢查（或當 `NVIDIA_VISIBLE_DEVICES=void` 時自動跳過）。
- `--no-rootless`：跳過 Rootless Podman / `docker compose` 相關檢查。
- `--check-netpol`：額外驗證 Cloud Metadata 端點 (`169.254.169.254`) 與公網 Egress 是否已被 `NetworkPolicy` 阻擋。
- `--check-airgap`：驗證 `/etc/containers/registries.conf` 語法與內部 Registry 轉導設定。
- `SMOKE_GPU_IMAGE`：覆寫 Gate A 內層 GPU 測試映像（Air-Gap 請指定內部 Registry 映像，例如 `registry.internal:5000/library/ubuntu:24.04`）。
- `SMOKE_COMPOSE_IMAGE`：覆寫 Gate C `docker compose` 測試映像（預設 `busybox:1.38-musl`，Air-Gap 可指定 `registry.internal:5000/library/busybox:1.38-musl`）。

### 三項 Gate 檢查內容摘要
1. **Gate A — GPU & Hardware Acceleration**：外層 `nvidia-smi`、Vulkan/NVIDIA ICD 偵測、內層 `docker run --rm --gpus all <image> nvidia-smi`。
2. **Gate B — Remote Desktop, Dynamic TLS Key, B3 Mounts & Ownership**：`supervisorctl` 各服務（`selkies`、`sshd`、`ssh-ws`、`xrdp-sesman`、`xrdp`、`rdp-ws`、`podman`）為 `RUNNING`；監聽埠 `8080`/`${SSH_PORT:-2222}`/`2223`/`3389`/`3390`；Selkies `/api/health` 回傳 `200`；動態產生的 `/run/user/1000/xrdp/key.pem` 權限為 `0600`；B3 掛載（`/dev/shm` tmpfs、`/run/user/1000` tmpfs、`/home/dev/.local/share/containers` overlay）與 ROX 掛載（`/opt/isaac-assets`、`/opt/robot-skills`）正常；`${HOME}`（`/home/dev`）與運行目錄屬 `dev`（UID `1000`）。
3. **Gate C — Rootless `docker compose`, FastDDS & Security**：`DOCKER_HOST` 與 `podman.sock` 存在、`docker info`（`overlay`）與 `docker compose version` 正常、`busybox:1.38-musl` 服務於 `network_mode: host` 驗證 HTTP 與 bind-mount 讀寫、FastDDS localhost/SHM 檢查、Seccomp 阻擋 `SYS_bpf` / `SYS_keyctl`（`EPERM`）、無 ServiceAccount Token。

---

## 3. 故障排除與唯讀告警應對 Runbook

### 3.1 `podman.sock` / `DOCKER_HOST` / `unshare -U` 失敗
- **現象**：`Cannot connect to the Docker daemon at unix:///run/user/1000/podman.sock` 或 `unshare: operation not permitted`。
- **排查**：
  1. 確認 `echo $DOCKER_HOST` 指向 `/run/user/1000/podman.sock` 且該 socket 存在。
  2. 檢查 `supervisorctl -c /etc/supervisord.conf status podman` 是否為 `RUNNING`。
  3. 確認 4 台 GPU 節點已安裝 `/var/lib/kubelet/seccomp/podman-rootless-seccomp.json` 與（Ubuntu 24.04+）`podman-rootless` AppArmor Profile。

### 3.2 GPU / MIG / EGL Context Loss
- **現象**：`nvidia-smi` 失敗、Vulkan/EGL 初始化錯誤或重啟後遺失 GPU。
- **排查**：
  1. 確認 Pod `resources.requests/limits` 正確配置 `nvidia.com/gpu`（或 `+gfx` MIG 資源名稱）。
  2. 確認 `NVIDIA_DRIVER_CAPABILITIES=all` 與 `/usr/share/vulkan/icd.d/nvidia_icd.json` 存在。

### 3.3 遙控桌面黑畫面 / 動態 XRDP 金鑰異常
- **現象**：Selkies WebSockets 純 HTTP 連線黑畫面，或 XRDP 無法建立連線。
- **排查**：
  1. 純 HTTP Selkies 瀏覽器阻擋 WebCodecs 時，於側邊欄切換編碼器至 `JPEG`（詳見 [無 HTTPS 內網 Selkies 驗證指引](selkies-no-https-guide.md)）。
  2. 檢查 `/run/user/1000/xrdp/key.pem` 是否存在且權限為 `0600`（若缺失檢查 `/run/user/1000` tmpfs 空間與 `entrypoint.sh` 日誌）。
  3. 確認個人 NAS PVC `/home/dev` 掛載權限為 `1000:1000`（`fsGroupChangePolicy: OnRootMismatch`）。

### 3.4 唯讀 Prometheus 告警應對 (`monitoring/prometheus-alerts.yaml`)
v3.0 不再執行任何自動縮容 CronJob，改由告警觸發人工維運決策：
- **`RobotTenantGpuLongTermIdle`**（24h 平均 GPU 利用率 < 5%）：於 Grafana **GPU Fleet Dashboard** 檢視 24h 閒置榜（`namespace` / `pod` / `label_app_kubernetes_io_user`），確認開發者狀態後再決定是否手動 `kubectl scale --replicas=0`。
- **`RobotTenantNasPvcUsageHigh`**（個人 NAS PVC > 85%）：通知開發者清理 `/home/dev` 大型產物，或在 `fleet/tenants.csv` 調高 `nas_gi` 後重新執行 `render-fleet.sh` / `verify-deploy.sh`。
- **`RobotTenantContainersPvcUsageHigh`**（個人 `<user>-containers` 本機 NVMe PVC > 85%，預設 `pvc` 模式）：於租戶 Pod 執行 `podman-prune-safe` 清理未使用映像與容器層。
- **`RobotTenantEmptyDirUsageHigh`**（本機 `emptyDir` > 85%，預設模式為 `.cache` 10Gi + `/tmp` 8Gi = 18Gi；`emptyDir` 模式為 78Gi）與 **`RobotGpuNodeKubeletDiskUsageHigh`**（GPU 節點 `/`、`/var/lib/kubelet` 或 `/var/lib/robot-local-path` > 80%）：立即於高佔用租戶 Pod 執行 `podman-prune-safe` 或清理 `/home/dev/.cache`、`/tmp`，避免 kubelet 觸發 DiskPressure Eviction。
- **`RobotTenantPodOOMKilled`**：檢查 `/dev/shm`（4Gi）或 `/run/user/1000`（1Gi）是否被寫滿，或於 `fleet/tenants.csv` 調升該租戶 `mem_lim`。

### 3.5 `exceeded quota` 與 GPU `RollingUpdate` 死鎖
- 所有租戶 Deployment 強制設定 `strategy.type: Recreate`（由 `scripts/verify-deploy.sh` 強制檢核），避免更新時短暫需要 2 倍 GPU 而卡在 `Pending`。

---

## 4. 叢集前置條件 (Cluster Prerequisites)

1. **4 台專用 GPU 節點 (`workload=robot-gpu`)**：完成標籤、Taint、`scripts/init-gpu-node.sh` 一次性調優、NVIDIA GPU Operator / Container Toolkit 與足夠容量的本機 NVMe 磁碟（預設 `pvc` 模式需掛載 `/var/lib/robot-local-path` `>= 2TB` 並安裝 `infra/local-path-gpu/local-path-gpu-nodes.yaml`；若採 `--containers-mode emptyDir` 則免裝 `local-path-gpu`，改由 `/var/lib/kubelet` 承載 `78Gi/人`）。
2. **支援標準 `NetworkPolicy` 的 CNI**（Calico / Cilium 等）：確保零干擾團隊隔離規則生效。
3. **雙 StorageClass（`nas-nfs` + 預設 `robot-local-path`）**：`nas-nfs` 負責個人 RWO PVC（`<user>-home`）與團隊共享 ROX PVC（`isaac-assets-rox`、`robot-skills-rox`）；預設 `robot-local-path` 負責 GPU 節點本機 ext4/xfs 容器層 PVC（`<user>-containers`，若採 `emptyDir` 模式則免建）。
4. **內部 Air-Gap Registry 與既有監控堆疊**：內部 Registry（如 `registry.internal:5000`）已同步基礎映像；叢集既有 Prometheus + DCGM Exporter + kube-state-metrics + node-exporter + Grafana 可直接匯入 `monitoring/prometheus-alerts.yaml` 與 `monitoring/grafana-gpu-fleet.json`。
