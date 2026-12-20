# B3 + NAS 開發者使用規範（v3.0）

本文件說明 `robot-infra` v3.0 在 100 位開發者、4 台專用 GPU 節點（每節點 25–30 人）與純內網（Air-Gap）環境下所採用的 **B3 + NAS NFS 七重掛載架構**。請每位開發者務必了解哪些目錄會隨 Pod 重啟保留、哪些屬本機暫存，以及 `docker compose` 與 Air-Gap Registry 的最佳實踐。

---

## 1. 固定帳號與 B3 + NAS 七重掛載一覽

v3.0 取消動態帳號改名，所有租戶容器內部統一使用固定帳號 **`dev`（UID `1000` / GID `1000`，家目錄 `/home/dev`）**，由團隊 Namespace（`robot-team-a` ～ `robot-team-e`）與個人 PVC 實現完全隔離。

每個租戶 Pod 皆掛載以下 **7 個 B3 + NAS NFS 磁碟區**，外加 1 份唯讀的 `registries.conf`：

| # | 容器掛載路徑 | 儲存後端 | 預設容量 / 模式 | Pod 重啟後是否保留 | 用途與開發者注意事項 |
| :---: | :--- | :--- | :---: | :---: | :--- |
| 1 | `/home/dev` | 個人 NAS NFS PVC (`<user>-home`) | `40Gi` (RWO) | **永久保留** | 程式碼、`ros2_ws`、Blender/USD 專案、設定檔、`/home/dev/.ssh/host_keys` 與 Git 倉庫。 |
| 2 | `/opt/isaac-assets`<br>`/opt/robot-skills`<br>`/opt/isaac-sim` *(選用)* | 共享 NAS NFS ROX PVC (`isaac-assets-rox`, `robot-skills-rox`, 選用 `isaac-sim-rox`) | 團隊共享 (ROX, 唯讀) | **永久保留（唯讀）** | 團隊共用的離線 Isaac Sim 資產庫、`robot-skill` 套件與選用的共享 Isaac Sim 6.2 主程式；容器內不可寫入。 |
| 3 | `/home/dev/.local/share/containers` | **預設 `pvc` 模式**：節點本機 NVMe PVC (`<user>-containers`, `robot-local-path`, `WaitForFirstConsumer` + `Retain`)<br>**舊版 `emptyDir` 模式**：節點本機 `emptyDir` | `60Gi` | **`pvc` 模式：重啟保留（本機節點）**<br>`emptyDir` 模式：重啟清空 | Rootless Podman `overlay` 驅動的 `graphroot`（`/home/dev/.local/share/containers/storage`），存放拉取/建置的容器映像與容器層；**嚴禁掛載於 `nas-nfs` 或任何 NFS StorageClass**。 |
| 4 | `/home/dev/.cache` | 節點本機 `emptyDir` | `10Gi` | **重啟清空（暫存）** | Vulkan/NVIDIA Shader、Warp/CUDA JIT、`pip`/`uv`、Blender 與 Isaac Sim 執行期快取。 |
| 5 | `/tmp` | 節點本機 `emptyDir` | `8Gi` | **重啟清空（暫存）** | X11 socket (`/tmp/.X11-unix`)、暫存編譯產物與臨時測試檔案。 |
| 6 | `/dev/shm` | 記憶體 `emptyDir` (`medium: Memory`) | `4Gi` | **重啟清空（RAM）** | Selkies 影像緩衝、Isaac Sim 與 FastDDS SHM（`ROS_FASTDDS_PROFILE=shm`）共享記憶體；計入 Pod 記憶體配額。 |
| 7 | `/run/user/1000` | 記憶體 `emptyDir` (`medium: Memory`) | `1Gi` | **重啟清空（RAM）** | Podman `runroot`（`/run/user/1000/containers`）、`podman.sock`（`DOCKER_HOST=unix:///run/user/1000/podman.sock`）與動態產生的 XRDP TLS 金鑰（`/run/user/1000/xrdp/key.pem`, `0600`）。 |
| + | `/etc/containers/registries.conf` | 團隊 ConfigMap (`robot-registries-conf`) | `subPath` 唯讀 | **由平台統一管理** | 將 `docker.io`、`ghcr.io`、`quay.io`、`nvcr.io` 自動導向內部 Air-Gap Registry。 |

> **為什麼不把 `/home/dev/.local/share/containers` 放在 NAS NFS？**
> Podman `overlay` 驅動高度依賴 Linux `xattr`、檔案鎖與大量小檔 metadata IOPS；在 NFS 上直接作為 `graphroot` 會導致 `overlay` 失敗或效能極度低落。將 `.local/share/containers` 與 `.cache` 覆蓋掛載於節點本機 NVMe/SSD（預設 `robot-local-path` 本機 PVC 或舊版 `emptyDir`），同時保留 `/home/dev` 落於 NAS PVC，即可兼顧**程式碼跨節點持久化**與**本機 `overlay` 高速執行**。

---

## 2. 什麼資料會跨 Pod 重啟保留 vs. 什麼會消失？

### 會保留
- `/home/dev/workspace/`、`/home/dev/ros2_ws/`、`/home/dev/projects/` 等個人專案與原始碼（NAS PVC，跨節點保留）
- `/home/dev/compose/` 中的 `compose.yaml`、`Dockerfile`、設定檔與需要持久化的資料庫/模型資料目錄
- `/home/dev/.ssh/`（含 `authorized_keys` 與系統自動持久化於 `/home/dev/.ssh/host_keys` 的 SSH Host Keys）
- `/home/dev/.bashrc`、`/home/dev/.gitconfig`、IDE 個人設定
- `/home/dev/.local/curobo_cache/{warp,curobo}`（選用：若將 cuRobo / Warp JIT 快取導向持久化 NAS 路徑）
- `/home/dev/.local/share/containers`（**僅預設 `pvc` 模式**，落於原節點 `robot-local-path` 本機 NVMe PVC：Pod 刪除/重建後保留已拉取/建置的 Podman/Docker 映像與 Named Volumes；`helm.sh/resource-policy: keep`）

### 會清空（位於本機 `emptyDir` 或記憶體 `tmpfs`，Pod 重建 / 排程至他節點後歸零）
- `/home/dev/.local/share/containers`（僅舊版 **`emptyDir` 模式**，以 `storage.containers.type: emptyDir` 或 `--containers-mode emptyDir` 啟用時）：所有已 `docker pull` / `docker build` 的映像檔、已建立的容器、以及 **Podman Named Volumes**！
- `/home/dev/.cache`：Shader、Warp、`pip`、`npm` 等快取（重建後會自動重新生成或自內網快取拉取）。
- `/tmp`、`/dev/shm`、`/run/user/1000`：所有臨時檔案、IPC 記憶體與執行期 socket。

> **重要提醒**：
> 1. 個人 NAS PVC 預設 `40Gi`；當使用率超過 **85%** 時 Prometheus (`RobotTenantNasPvcUsageHigh`) 會觸發告警。請勿將大型未壓縮資料集或容器 tar 檔堆積在 `/home/dev`。
> 2. **本機儲存容量上限與告警**：
>    - **預設 `pvc` 模式（`robot-local-path`）**：個人本機容器 PVC（`<user>-containers` `60Gi`）使用率超過 **85%** 觸發 `RobotTenantContainersPvcUsageHigh`；其餘本機 `emptyDir`（`.cache` `10Gi` + `/tmp` `8Gi` = **18Gi**）超過 **85%** 觸發 `RobotTenantEmptyDirUsageHigh`；GPU 節點 `/`、`/var/lib/kubelet` 或 `/var/lib/robot-local-path` 超過 **80%** 觸發 `RobotGpuNodeKubeletDiskUsageHigh`。
>    - **舊版 `emptyDir` 模式（`--containers-mode emptyDir`）**：本機 `emptyDir` 合計上限 **78Gi**（`60Gi + 10Gi + 8Gi`），超限時 kubelet 會直接驅逐（Evict）Pod。
>    - 無論哪種模式，皆請定期執行 **`podman-prune-safe`** 清理無用映像與停止的容器。

---

## 3. `docker compose` Bind-Mount 最佳實踐

由於 Podman **Named Volumes** 位於 `/home/dev/.local/share/containers/storage/volumes`（預設 `pvc` 模式下於原節點保留，舊版 `emptyDir` 模式下 Pod 重啟即清空；跨節點持久化資料仍須放 NAS `/home/dev`），在 B3 + NAS 架構下撰寫 `compose.yaml` 請遵循以下原則：

1. **需要持久化的狀態 → Bind-Mount 至 `/home/dev/...`（NAS PVC）**：
   - 例如原始碼、訓練權重輸出、設定檔、輕量 SQLite / 匯出資料。
   - 目錄需由 UID `1000`（`dev`）擁有，確保容器內單一 UID 映射（`1000 → 0`）具備讀寫權限。
2. **高 IOPS 暫存資料庫 / 編譯快取 / 影像暫存 → 使用 Named Volume 或 Bind-Mount 至 `/tmp` / `/home/dev/.cache`**：
   - 例如大量小檔編譯快取、暫存 PostgreSQL/Redis 測試實例，避免打爆共用 NAS NFS IOPS。
3. **強制使用 `network_mode: host` 並僅綁定高埠號 (`>= 1024`)**：
   - 預設 `mountTun: false`（不掛載 `/dev/net/tun`），`network_mode: host` 可直接共享外層 Pod 網路並與桌面 ROS 2 FastDDS 互通。
   - 避開系統保留埠：`8080`（Selkies）、`3389`/`3390`（XRDP/WS）、`2222`/`2223`（SSH/WS）、`8226`（Isaac API）、`9876`（Blender MCP）及個人 `udpMuxPort`（`59001–59100`）。

### 範例 `compose.yaml`（B3 + NAS 標準寫法）

```yaml
services:
  ros-worker:
    image: registry.internal:5000/osrf/ros:jazzy-ros-base
    network_mode: host
    environment:
      - ROS_DOMAIN_ID=${ROS_DOMAIN_ID:-0}
      - RMW_IMPLEMENTATION=rmw_fastrtps_cpp
      - ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET
      - FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml
    volumes:
      # 持久化程式碼與輸出（NAS PVC，Pod 重啟保留）
      - /home/dev/projects/my-robot:/workspace:rw
      # 唯讀共享技能與資產（ROX PVC）
      - /opt/robot-skills:/opt/robot-skills:ro
      # FastDDS 本機設定（唯讀）
      - /etc/ros/fastdds-localhost.xml:/etc/ros/fastdds-localhost.xml:ro
      # 高 IOPS 編譯暫存（本機 emptyDir，Pod 重啟可重建）
      - /home/dev/.cache/colcon-build:/workspace/build:rw
```

4. **自建映像請推送回內部 Registry**：
   - 在舊版 `emptyDir` 模式（或需跨節點遷移）下，`/home/dev/.local/share/containers` 於 Pod 重建/換節點後會清空；若使用 `docker build` 建置了需要長期保留的專案映像，請在建置完成後執行 `docker push registry.internal:5000/<team>/<image>:<tag>`。

---

## 4. 純內網 Air-Gap Registry 規範

本平台部署於完全斷網（Air-Gap）的內部網路，`NetworkPolicy` 預設阻斷對公網的 Egress，所有容器映像皆透過掛載於 `/etc/containers/registries.conf` 的團隊 ConfigMap (`robot-registries-conf`) 轉導至內部 Registry（預設範例為 `registry.internal:5000`）：

1. **自動鏡像轉導**：
   - `docker.io`、`ghcr.io`、`quay.io`、`nvcr.io` 皆已透過 `[[registry]]`（`prefix` + `location`）直接重導向至內部 Registry（純 Air-Gap 無上游回落）。
   - 未帶 Registry 前綴的短名稱（例如 `ubuntu:24.04`）會透過 `unqualified-search-registries` 直接向內部 Registry 搜尋，不連外網。
   - 若內部 Registry 為純 HTTP（無 HTTPS 憑證），ConfigMap 已配置 `insecure = true`，無須在容器內額外安裝憑證。
2. **開發者拉取與推送規範**：
   - 建議在 `Dockerfile` 與 `compose.yaml` 中明確使用內部完整映像路徑（例如 `registry.internal:5000/library/ubuntu:24.04`），確保團隊間可重現且不依賴別名猜測。
   - 若所需基礎映像尚未存在於內部 Registry，請聯絡平台管理員透過離線同步流程匯入內部 Registry，勿嘗試繞過 `registries.conf`。
3. **驗證本機 Podman 儲存與 Registry 設定**：
   ```bash
   # 確認 storage driver 為 overlay 且 graphroot / runroot 落在 B3 路徑
   podman info --format '{{.Store.GraphDriverName}} | graph={{.Store.GraphRoot}} | run={{.Store.RunRoot}}'

   # 確認共享 registries.conf 已正確掛載
   cat /etc/containers/registries.conf

   # 安全清理已停止容器與懸空映像（避免撐爆 60Gi 本機容器儲存：預設 robot-local-path PVC 或舊版 emptyDir）
   podman-prune-safe
   ```

---

## 5. cuRobo / Warp JIT 快取取捨與 `robot-skill` / `robot-curobo` 生態整合

在 B3 + NAS 架構下，`/home/dev/.cache` 屬於節點本機 **暫存 `emptyDir`（`10Gi`）**，而 `/home/dev` 屬於 **持久化 NAS NFS PVC（`40Gi`）**。執行 `robot-curobo`（cuRobo v2 + NVIDIA Warp）時請依情境選擇 JIT 快取策略：

| 快取策略 | 路徑與環境變數 | 優點 | 注意事項 |
| :--- | :--- | :--- | :--- |
| **持久化 NAS 快取（推薦給長期開發）** | `WARP_CACHE_DIR=/home/dev/.local/curobo_cache/warp`<br>`CUROBO_CACHE_DIR=/home/dev/.local/curobo_cache/curobo` | 跨 Pod 重啟 / 跨節點重排程保留已編譯 CUDA/Warp PTX，免去每次 ~20 秒冷啟動重編譯 | 計入個人 `40Gi` NAS PVC 配額（`>85%` 觸發 `RobotTenantNasPvcUsageHigh` 告警），請勿囤積舊版快取 |
| **本機暫存快取（預設高速 I/O）** | `/home/dev/.cache`（`10Gi` 本機 `emptyDir`） | 節點本機 SSD/NVMe 高速讀寫、零 NAS IOPS 負載 | Pod 重建或搬移至他節點後清空，下次啟動須重新 JIT 編譯 |

### 三倉庫生態版本對齊

- **`robot-infra` v3.0.0**（`fritingo/robot-infra:v3.0.0`, `:minimal`, `:latest`，內網如 `registry.internal:5000/robot-infra/workspace:3.0.0`）：提供固定 `dev` 帳號、B3 + NAS 七重掛載（容器層預設 `robot-local-path` 本機 NVMe PVC，可選 `emptyDir`）與 Rootless `mig-podman`。
- **`robot-skill` v3.3.0**（離線技能發佈包 `fritingo/robot-skill:v3`, `:v3.3.0`, `:latest`，解包至團隊共享 ROX PVC `/opt/robot-skills`）：內含 `env_preflight.py`、`validate_isaac_ros.py` 等預檢工具。
- **`robot-curobo` v1.2.0**（離線技能發佈包 `fritingo/robot-curobo:v1`, `:v1.2.0`, `:latest`；內層可執行映像 `robot-curobo:v2-jazzy`）：於內層 `mig-podman` 執行 cuRobo v2，內外層通訊一律維持 `--network=host` 與 FastDDS `/etc/ros/fastdds-localhost.xml`（`127.0.0.1` UDPv4-only，詳見 [ROS 2 FastDDS 與 Rootless Docker 指南](ros2-rootless-docker.md)）。

> 完整離線 Air-Gap Docker 映像清單（含 `rancher/local-path-provisioner:v0.0.39` 與 `busybox:1.38-musl` 僅於預設 `robot-local-path` PVC 模式需要、`emptyDir` 模式免用）請參閱 [從零開始完整建置與部署手冊](from-zero-deployment-guide.md)。
