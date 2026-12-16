# Kubernetes Node 節點設定與 NFS PVC 架構指南

本指南說明在多租戶 Kubernetes 節點上部署 `robot-infra` 所需之核心參數（`sysctl`）、Seccomp/AppArmor 設定、GPU/MIG 建議，以及 **K8s NFS PVC** 儲存架構與容量規劃。

---

## 1. Node 核心參數調優 (`/etc/sysctl.d/99-robot-infra.conf`)

當單一節點同時承載 5–30 位開發者（每位啟動 `supervisord`、XFCE、D-Bus、ROS 2、Podman 與 Isaac Sim）時，Linux 預設值會率先成為瓶頸。請於每個 Worker Node 建立 `/etc/sysctl.d/99-robot-infra.conf` 並執行 `sudo sysctl --system`：

```ini
# 1. inotify 實例與監控數量（防止多租戶桌面與 ROS 2 / VS Code 報 "Too many open files"）
fs.inotify.max_user_instances = 4096
fs.inotify.max_user_watches = 1048576

# 2. UDPv4 Socket Buffer（供 ROS 2 FastDDS 16MB 影像/點雲傳輸不掉包）
net.core.rmem_max = 67108864
net.core.wmem_max = 67108864
net.core.rmem_default = 8388608
net.core.wmem_default = 8388608
net.core.netdev_max_backlog = 16384

# 3. 記憶體映射與 PID 上限（供 Isaac Sim / Blender / 多容器環境）
vm.max_map_count = 262144
kernel.pid_max = 4194304
```

### 各項參數說明
| 參數 | Linux 預設值 | 建議值 | 原因與影響 |
| :--- | :---: | :---: | :--- |
| `fs.inotify.max_user_instances` | `128` | `4096` | 每個 Pod 約消耗 15–30 個 inotify instance；預設 `128` 在約 5–8 人時即會觸發 `Too many open files`。 |
| `fs.inotify.max_user_watches` | `65536` | `1048576` | 支援多人同時開啟大型 `ros2_ws`、Blender 資產與 IDE 檔案監控。 |
| `net.core.rmem_max` / `wmem_max` | `212992` (208KB) | `67108864` (64MB) | FastDDS `fastdds-localhost.xml` 與 `fastdds-shm.xml` 設定 16MB UDPv4 buffer；若核心上限僅 208KB，720p/1080p RGB-D 影像拆片必掉包。 |
| `net.core.rmem_default` / `wmem_default` | `212992` | `8388608` (8MB) | 提升未顯式指定 buffer 的 ROS 2 / WebSocket 連線吞吐量。 |
| `net.core.netdev_max_backlog` | `1000` | `16384` | 避免高頻感測器與串流封包於 `lo` / 網卡佇列丟棄。 |
| `vm.max_map_count` | `65530` | `262144` | Isaac Sim 6.2、Vulkan RTX 與大型 Python/C++ 模擬器需要較高的虛擬記憶體映射上限。 |
| `kernel.pid_max` | `32768` / `4194304` | `4194304` | 防止高密度多租戶 Pod + 巢狀 Podman 容器耗盡 PID。 |

---

## 2. Seccomp 與 AppArmor 節點前置作業

1. **Seccomp Profile（啟用 `rootlessDocker.enabled: true` 時必備）**：
   將 [podman-rootless-seccomp.json](../charts/robot-infra/files/podman-rootless-seccomp.json) 複製至每個 Worker Node 的 Kubelet seccomp 目錄：
   ```bash
   sudo mkdir -p /var/lib/kubelet/seccomp
   sudo cp charts/robot-infra/files/podman-rootless-seccomp.json /var/lib/kubelet/seccomp/podman-rootless-seccomp.json
   ```
2. **AppArmor Profile（Ubuntu 24.04+ 節點建議）**：
   Ubuntu 24.04+ 預設封鎖非特權 `userns`。請於每個 Worker Node 安裝最小權限的 `podman-rootless` Profile（取代 `Unconfined`）：
   ```bash
   sudo bash security/apparmor/install-apparmor-profile.sh
   ```
   並於 Helm 啟用 `security.appArmor.enabled=true`（`type: Localhost`, `localhostProfile: podman-rootless`）。

---

## 3. GPU / MIG、Kubelet 與 Ingress 設定

- **NVIDIA GPU / MIG**：
  - 若使用 RTX PRO 6000 等支援 `+gfx` 的 MIG，請切分含圖形功能的 Profile（例如 `nvidia.com/mig-1g.24gb.gfx`），純運算 MIG 無法執行 Isaac Sim / Blender OpenGL/Vulkan 渲染。
  - 單卡無 MIG 時，Helm 預設 `strategy.type: Recreate`，避免滾動更新與 `ResourceQuota` 死鎖。
- **Kubelet `podPidsLimit`**：若叢集有設定 `podPidsLimit`，建議至少設為 **`4096`**（單純 ROS 2 + Isaac Sim + Podman 約需 500–1500 個 threads/PIDs）。
- **NGINX Ingress Controller**：
  - Chart 已預設注入 `proxy-read-timeout: "3600"`、`proxy-send-timeout: "3600"`、`proxy-connect-timeout: "30"`、`proxy-http-version: "1.1"`、`proxy-buffering: "off"` 與 `websocket-services`。
  - 多租戶部署請維持 `selkies.mode: websockets` 與 `selkies.udpMuxPort: 0`，避免同 Node 多人綁定 `hostPort` 衝突。

---

## 4. K8s NFS PVC 架構與效能建議

若叢集僅提供 **NFS PVC**（無 Block Storage / Ceph RBD / Local NVMe CSI），請依下列原則配置，可參考範本 [examples/users/values-nfs-multitenant.yaml](../examples/users/values-nfs-multitenant.yaml)：

| 掛載路徑 | 可否使用 NFS | 建議配置與注意事項 |
| :--- | :---: | :--- |
| `/home/<user>` (`storage.personalPvc`) | **可以** | 存放程式碼、`ros2_ws`、Blender 專案。建議 NFS Server 掛載選項使用 `nfsvers=4.1,rsize=1048576,wsize=1048576,noatime,actimeo=60`。若 NFS 啟用 `root_squash`，請確保目錄預先具備 UID `1000` 可寫權限，並設定 `rootlessDocker.ownershipInitContainer.enabled: false`。 |
| `/opt/isaac-sim` (`sharedIsaacPvc`) | **可以（唯讀）** | `ReadOnlyMany` (ROX) 多人共享唯讀掛載。 |
| `/opt/isaac-sim-assets` (`sharedIsaacAssetsPvc`) | **可以（唯讀）** | `ReadOnlyMany` (ROX) 多人共享離線資產庫。 |
| `/opt/robot-skill` (`robotSkill.mode: roxPvc`) | **可以（唯讀）** | `ReadOnlyMany` (ROX) 多人共享技能套件。 |
| `/home/<user>/.local/share/containers` (`rootlessDocker.storage`) | **禁止使用 NFS** | Podman `overlay` / `vfs` 需要 Linux `xattr`、`flock` 與大量小檔 metadata IOPS，在 NFS 上會直接失敗或極度卡頓。**NFS 叢集請務必設為 `rootlessDocker.storage.type: emptyDir`**（使用 Node 本機磁碟，`emptyDirSizeLimit: 30Gi`）。 |

> **低 IOPS NFS 額外優化**：若 NFS IOPS 較低，啟動 Isaac Sim 6.2 時可設定 `ISAAC_CACHE_ROOT=/tmp/isaac-cache`，將 Shader / CUDA JIT / Warp 快取導向容器本機 `/tmp`（`emptyDir`）。

---

## 5. 單一 Node 容量與 Loading 規劃

| 工作負載類型 | 單人 GPU / VRAM | 單人 CPU / RAM（含 `/dev/shm`） | 單 Node 可承載人數（參考） |
| :--- | :--- | :---: | :--- |
| **輕量 ROS 2 開發** | CPU-only 或共享 | 2–4C / 4–8 GiB | 64C/256G 節點約 **16–30 人** |
| **中度開發**（MoveIt 2 + Blender + Podman） | 4–8 GB 或 MIG `1g` | 4–6C / 12–16 GiB | 依 MIG 切片數量（16–32 人） |
| **重度模擬**（Isaac Sim 6.2 GUI + ROS 2 Bridge） | **16–24 GB VRAM**（MIG `1g.24gb.gfx`） | **6–8C / 24–32 GiB** | 4 卡 RTX PRO 6000（16 切片）最多 **16 人**；8 卡最多 **32 人** |

> 映像檔已預設鎖定 `CMAKE_BUILD_PARALLEL_LEVEL=4` 與 `MAKEFLAGS=-j4`，可防止單人執行 `colcon build` 時打滿整台 Node 的 CPU。
