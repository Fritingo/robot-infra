# Kubernetes 專用 GPU 節點設定與 B3 + NAS 架構指南（v3.0）

本指南說明為承載 **100 位開發者 / 4 台專用 GPU 節點（每節點約 25–30 人）** 所需之節點一次性設定、Seccomp/AppArmor 配置、Taint/Label 隔離，以及 **B3 + NAS NFS** 儲存與磁碟容量規劃。

> **嚴格警告**：`scripts/init-gpu-node.sh` 與以下節點調優 **僅限於 4 台專用 GPU 節點（`workload=robot-gpu`）手動執行一次**，**切勿**在控制平面節點或其他共用業務節點執行！

---

## 1. 專用 GPU 節點 Label 與 Taint 隔離

為避免租戶 Pod 排程到一般業務節點，亦防止非機器人業務搶佔 GPU 節點資源，請於 4 台專用 GPU 節點套用專屬標籤與污點（與 `charts/robot-workspace` 內建 `nodeSelector` / `tolerations` 對應）：

```bash
for NODE in gpu-node-1 gpu-node-2 gpu-node-3 gpu-node-4; do
  kubectl label node "${NODE}" workload=robot-gpu --overwrite
  kubectl taint node "${NODE}" workload=robot-gpu:NoSchedule --overwrite
done
```

搭配 `charts/robot-workspace` 的 `topologySpreadConstraints`（`maxSkew: 1`、`topologyKey: kubernetes.io/hostname`、`whenUnsatisfiable: ScheduleAnyway`），100 個租戶 Pod 會自動均勻分散於 4 台節點（每節點約 25–30 人）。

---

## 2. 專用 GPU 節點一次性核心參數調優 (`scripts/init-gpu-node.sh`)

單台 GPU 節點同時運行 25–30 個租戶 Pod（每個含 `supervisord`、XFCE4、Selkies、ROS 2、Rootless Podman 與 Isaac Sim）時，Linux 預設核心上限會迅速耗盡。

請**僅在 4 台專用 GPU 節點**執行 `scripts/init-gpu-node.sh`：

```bash
# 先以乾跑模式檢查目前 sysctl、containerd、userns、/var/lib/robot-local-path 與 NVIDIA Runtime 狀態
sudo bash scripts/init-gpu-node.sh --dry-run

# 確認目標為專用 GPU 節點後套用並持久化至 /etc/sysctl.d/99-robot-gpu-node.conf，同時建立並驗證 /var/lib/robot-local-path
sudo bash scripts/init-gpu-node.sh

# 叢集管理員一次性安裝 node-local StorageClass（robot-local-path，Namespace robot-local-path，嚴格隔離於 4 台 workload=robot-gpu 節點，位於 deploy/ 與 charts/ 之外）
kubectl apply -f infra/local-path-gpu/local-path-gpu-nodes.yaml
```

> **`/var/lib/robot-local-path` 驗證規則**：`scripts/init-gpu-node.sh` 會自動建立 `/var/lib/robot-local-path` 並驗證其為節點本機 `ext4`/`xfs` 檔案系統（若偵測到 `nfs`/`nfs4` 立即中止），同時提醒預留至少 `30 × 60Gi ≈ 1.8TB+` 專用高速 NVMe 空間。

`scripts/init-gpu-node.sh` 會持久化下列 **4 項關鍵 `sysctl` 參數**：

| 參數 | Linux 預設值 | v3.0 專用 GPU 節點設定 | 原因與影響（30 租戶/節點） |
| :--- | :---: | :---: | :--- |
| `fs.inotify.max_user_instances` | `128` | **`8192`** | 每個租戶 Pod 消耗約 20–50 個 inotify instance；30 人同時開啟桌面、IDE 與 ROS 2 需充足餘裕。 |
| `fs.inotify.max_user_watches` | `65536` | **`2097152`** | 支撐 30 位開發者同時開啟大型 `ros2_ws`、Blender 資產與 IDE 檔案監控。 |
| `fs.aio-max-nr` | `65536` | **`1048576`** | 避免高密度容器與模擬 I/O 併發時觸發非同步 I/O context 耗盡。 |
| `kernel.pid_max` | `32768` / `4194304` | **`4194304`** | 防止 30 個租戶 Pod + 巢狀 Rootless Podman 容器耗盡全機 PID。 |

> 若需支援高頻 ROS 2 FastDDS 16MB UDPv4 buffer 與大型模擬器記憶體映射，可視節點狀況於同檔補充 `net.core.rmem_max=67108864`、`net.core.wmem_max=67108864` 與 `vm.max_map_count=262144`。

---

## 3. Seccomp 與 AppArmor 節點前置作業

1. **Seccomp Profile（Rootless Podman 必備）**：
   將 [podman-rootless-seccomp.json](../charts/robot-workspace/files/podman-rootless-seccomp.json) 複製至 4 台 GPU 節點的 Kubelet seccomp 目錄：
   ```bash
   sudo mkdir -p /var/lib/kubelet/seccomp
   sudo cp charts/robot-workspace/files/podman-rootless-seccomp.json /var/lib/kubelet/seccomp/podman-rootless-seccomp.json
   ```
2. **AppArmor Profile（Ubuntu 24.04+ 節點建議）**：
   Ubuntu 24.04+ 預設啟用 `kernel.apparmor_restrict_unprivileged_userns=1`。請於 4 台 GPU 節點安裝最小權限的 `podman-rootless` Profile（取代 `Unconfined`）：
   ```bash
   sudo bash security/apparmor/install-apparmor-profile.sh
   ```

---

## 4. GPU / MIG、Kubelet 與純 HTTP Ingress 設定

- **NVIDIA GPU / MIG**：
  - 使用支援 `+gfx` 的 MIG（如 RTX PRO 6000 `nvidia.com/mig-1g.24gb.gfx`）以支援 Isaac Sim / Blender OpenGL 與 Vulkan 渲染；純運算 MIG 無法執行圖形管線。
  - 所有租戶 Deployment 強制設定 `strategy.type: Recreate`，避免更新時因 GPU Quota 不足造成死鎖。
- **本機 NVMe 與 `/var/lib/kubelet` 磁碟規劃（關鍵，依容器儲存雙模式區分）**：
  - **預設 `robot-local-path` PVC 模式（推薦）**：
    - `/var/lib/robot-local-path`：每租戶 `<user>-containers` 佔 `60Gi`（30 人 ≈ `1.8TB`），建議掛載獨立 **2 TB ～ 4 TB 高速 NVMe `ext4`/`xfs`**（需一次性安裝 `infra/local-path-gpu/local-path-gpu-nodes.yaml`，詳見 [local-path-gpu README](../infra/local-path-gpu/README.md)）。
    - `/var/lib/kubelet`：每租戶本機 `emptyDir` 最高 `18Gi`（`10Gi` `.cache` + `8Gi` `/tmp`，30 人 ≈ `540Gi`），建議預留至少 **1 TB** 獨立空間。
  - **舊版 `emptyDir` 模式（`--containers-mode emptyDir`）**：
    - 無須安裝 `infra/local-path-gpu/local-path-gpu-nodes.yaml`，也不需拉取 `rancher/local-path-provisioner:v0.0.39` 與 `busybox:1.38-musl`。
    - 每位租戶最高使用 **78Gi** 節點本機 `emptyDir`（`60Gi` Podman `overlay` + `10Gi` `.cache` + `8Gi` `/tmp`），單節點 30 人時建議為 `/var/lib/kubelet` 獨立掛載 **2.5 TB ～ 4 TB 高速 NVMe RAID/LVM**。
  - 搭配 `monitoring/prometheus-alerts.yaml` 中的 `RobotGpuNodeKubeletDiskUsageHigh`（同時監控 `/`、`/var/lib/kubelet` 與 `/var/lib/robot-local-path` >80% 嚴重告警）、`RobotTenantContainersPvcUsageHigh`（>85%）與 `RobotTenantEmptyDirUsageHigh`（>85%）。
- **Kubelet `podPidsLimit`**：建議至少設為 **`4096`**（單租戶 ROS 2 + Isaac Sim + Podman 約需 500–1500 threads/PIDs）。
- **純 HTTP Ingress Controller**：
  - `charts/robot-workspace` 預設注入 `ssl-redirect: "false"`、`force-ssl-redirect: "false"`、`proxy-read-timeout: "3600"`、`proxy-send-timeout: "3600"`、`proxy-http-version: "1.1"`、`proxy-buffering: "off"`。

---

## 5. B3 + NAS NFS 儲存架構原則

| 掛載路徑 | 儲存後端 | 建議配置與注意事項 |
| :--- | :---: | :--- |
| `/home/dev` (`<user>-home`, 40Gi) | **NAS NFS PVC (RWO)** | 存放程式碼、`ros2_ws`、Blender 專案、`/home/dev/.ssh/host_keys`。建議 NFSv4.1 (`rsize=1048576,wsize=1048576,noatime,actimeo=60`)；Deployment 預設 `fsGroupChangePolicy: OnRootMismatch` 避免大型家目錄啟動遞迴 `chown` 卡死。 |
| `/opt/isaac-assets` (`isaac-assets-rox`) | **NAS NFS PVC (ROX)** | 團隊共享唯讀離線 Isaac Sim 資產庫（每團隊 Namespace 1 份）。 |
| `/opt/robot-skills` (`robot-skills-rox`) | **NAS NFS PVC (ROX)** | 團隊共享唯讀 `robot-skill` 套件（每團隊 Namespace 1 份）。 |
| `/home/dev/.local/share/containers` (60Gi) | **預設：`robot-local-path` 本機 NVMe PVC**<br>**舊版：節點本機 `emptyDir`** | **嚴禁掛載 `nas-nfs` 或任何 NFS StorageClass**（Chart、`scripts/verify-deploy.sh` 與 `scripts/init-gpu-node.sh` 三重攔截）。供 Podman `overlay` 作為 `graphroot`，須落於 GPU 節點本機 `ext4`/`xfs` NVMe（`/var/lib/robot-local-path`，30 人約需 `1.8TB+`）。 |
| `/home/dev/.cache` (10Gi) & `/tmp` (8Gi) | **節點本機 `emptyDir`** | 吸收 Shader、Warp、pip 與臨時編譯 IOPS，保護共用 NAS 頻寬。 |
| `/dev/shm` (4Gi) & `/run/user/1000` (1Gi) | **記憶體 `emptyDir` (`tmpfs`)** | 存放共享記憶體、Podman `runroot`、`podman.sock` 與動態 XRDP TLS 金鑰（`0600`）。 |

> 映像檔已預設鎖定 `CMAKE_BUILD_PARALLEL_LEVEL=4` 與 `MAKEFLAGS=-j4`，防止單人執行 `colcon build` 時打滿整台 GPU 節點 CPU。
