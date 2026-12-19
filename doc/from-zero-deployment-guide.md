# Robot-Infra v3.0 從零開始完整建置與部署手冊（B3 + NAS + GPU Local-Path）

本手冊適用於**離線 / 氣隙（Air-Gap）**且**與既有多團隊共用 K8s 叢集**的環境，完整說明如何從零開始完成：
- 檔案與離線映像準備（外網建置機 → 內網 `registry.internal:5000`）
- 4 台專用 GPU 節點作業系統、獨立 NVMe ext4、NVIDIA Runtime 與 Seccomp 設定
- StorageClass 建立（確認 `nas-nfs` + 僅綁定 GPU 節點的 `robot-local-path`）
- 建立 5 個團隊 Namespace 與將 **Isaac Sim 6.2**、**Isaac Offline Assets**、**`robot-skill`** 放上共用 ROX PVC
- 100 位租戶（5 團隊 × 20 人）離線渲染、CI 安全閘門檢查、部署與驗收
- Prometheus / Grafana 唯讀監控匯入

> **既有叢集安全承諾（Multi-Tenant Safe）**：除步驟 2（僅標記 `workload=robot-gpu` 的 4 台專用 GPU 節點）與步驟 3（獨立命名的 `robot-local-path` StorageClass 與 `robot-local-path` Namespace）外，所有團隊資源皆嚴格限定於 `robot-team-a` ～ `robot-team-e` 5 個 Namespace 內，不修改叢集預設 StorageClass、不裝 Cluster-wide DaemonSet、不使用空 `podSelector: {}` NetworkPolicy，絕不影響叢集上其他既有的 Service 與 Namespace。

---

## 0. 部署前架構與準備總表

### 0.1 硬體與儲存拓樸（100 位租戶）

| 元件 | 規格 / 數量 | 用途與隔離邊界 |
|---|---|---|
| **專用 GPU 節點** | 4 台（標記 `workload=robot-gpu` + `NoSchedule` Taint） | 每台建議掛載獨立 NVMe（`>= 2TB`）格式化為 `ext4` 掛於 `/var/lib/robot-local-path`，專門承載 25 位租戶的 Rootless Podman 容器層（每租戶 `60Gi`，25 × 60Gi = `1.5TB`） |
| **共享 NAS（NFSv4.1+）** | 既有 `nas-nfs` StorageClass（或靜態 NFS PV） | 1. 個人工作區 PVC `<user>-home`（`40Gi RWO` × 100 = `4TB`）<br>2. 團隊共享唯讀 ROX：Isaac Sim 6.2 主程式（`~25Gi`）、Isaac Offline Assets（`~100Gi`）、`robot-skill`（`~10Gi`） |
| **內網 Container Registry** | `registry.internal:5000`（Air-Gap 必備） | 存放工作區主映像、Local-Path Provisioner、BusyBox Helper、租戶子容器映像（如 `robot-curobo` / ROS 2） |
| **Ingress Controller** | 既有 `ingress-nginx`（Namespace `ingress-nginx`） | 提供 Selkies WebRTC（`:8080`）、WS-RDP（`:3390`）、WS-SSH（`:2223`）HTTP/WS 轉發（內網支援無 HTTPS 模式） |

### 0.2 必備預備檔案清單（建置前先備妥）

| 類別 | 檔案 / 套件 | 來源與版本 | 放哪裡 / 用途 |
|---|---|---|---|
| **專案程式碼** | 本儲存庫（`robot-infra` v3.0.0） | Git 專案根目錄 | 包含 `Dockerfile`、`charts/`、`infra/`、`fleet/`、`scripts/`、`monitoring/` |
| **Seccomp Profile** | `charts/robot-workspace/files/podman-rootless-seccomp.json` | 本專案內建 | 複製到 **4 台 GPU 節點**的 `/var/lib/kubelet/seccomp/podman-rootless-seccomp.json` |
| **工作區映像** | `registry.internal:5000/robot-infra/workspace:3.0.0` | 由本專案 `Dockerfile` 建置 | Ubuntu 24.04 + Selkies 2.3.0 + XRDP + ROS 2 Jazzy + Blender 4.5 LTS + Rootless Podman |
| **Provisioner 映像** | `registry.internal:5000/rancher/local-path-provisioner:v0.0.30` | 鏡像自 `docker.io/rancher/local-path-provisioner:v0.0.30` | `robot-local-path` 控制器使用 |
| **Helper 映像** | `registry.internal:5000/library/busybox:1.36` | 鏡像自 `docker.io/library/busybox:1.36` | `robot-local-path` 建立/回收本機 ext4 目錄並 `chown 1000:1000` |
| **選配子容器映像** | `registry.internal:5000/fritingo/robot-curobo:v1.2.0`（等） | 團隊自建 ROS2 / cuRobo 映像 | 租戶在容器內透過 `mig-podman` / `docker compose` 拉取 |
| **Isaac Sim 6.2** | Isaac Sim 6.2 Standalone Linux 發行版（解壓後含 `isaac-sim.sh`） | NVIDIA Isaac Sim 6.2 離線包 | 放上 NAS 唯讀共享目錄 → 掛載至 `/opt/isaac-sim`（ROX） |
| **Isaac Assets** | NVIDIA Isaac Sim 6.2 Offline Asset Packs（`Assets/Isaac/6.2/...`） | NVIDIA 離線資產壓縮檔 | 放上 NAS 唯讀共享目錄 → 掛載至 `/opt/isaac-assets`（ROX） |
| **`robot-skill`** | 團隊共用技能套件（含 Blender/Isaac/ROS2 工具與腳本） | 團隊內部 Git 封裝 | 放上 NAS 唯讀共享目錄 → 掛載至 `/opt/robot-skills`（ROX） |
| **租戶名單** | `fleet/tenants.csv`（搭配 `fleet/teams.yaml`） | 管理者依 5 團隊名單編輯 | 供 `scripts/render-fleet.sh` 一次產出 100 份租戶 YAML |

### 0.3 管理者操作機（跳板機）必備工具

確認執行部署的跳板機已安裝：
- `kubectl`（已連線目標叢集且具備 `robot-team-a..e` 權限；步驟 2、3 需叢集管理員權限一次執行）
- `helm` v3.12+
- `python3` + `PyYAML`（`python3 -c 'import yaml'` 驗證，供 `render-fleet.sh` 與 `verify-deploy.sh` 使用）
- `docker` 或 `podman`（用於建置與推送映像至 `registry.internal:5000`）

---

## 階段 1：建置與準備所有離線映像（Air-Gap 打包）

> 若您的建置機無法直連內網 Registry，請先在有外網機器執行 `docker save -o *.tar`，再透過內部傳輸攜帶進內網 `docker load -i *.tar` 並 `docker push`。

### 1.1 建置 `robot-infra/workspace:3.0.0` 工作區主映像

在專案根目錄執行（預設建置 Ubuntu 24.04 + ROS 2 Jazzy + Selkies 2.3.0 + Blender 4.5 LTS + Rootless Podman）：

```bash
export REGISTRY="registry.internal:5000"

docker build \
  --platform linux/amd64 \
  --build-arg ROS_DISTRO=jazzy \
  --build-arg SELKIES_VERSION=2.3.0 \
  -t "${REGISTRY}/robot-infra/workspace:3.0.0" \
  .
```

### 1.2 鏡像 `robot-local-path` 所需基礎映像

```bash
docker pull --platform linux/amd64 docker.io/rancher/local-path-provisioner:v0.0.30
docker pull --platform linux/amd64 docker.io/library/busybox:1.36

docker tag docker.io/rancher/local-path-provisioner:v0.0.30 \
  "${REGISTRY}/rancher/local-path-provisioner:v0.0.30"
docker tag docker.io/library/busybox:1.36 \
  "${REGISTRY}/library/busybox:1.36"
```

### 1.3 推送至內網 Air-Gap Registry（或打包離線 `.tar`）

**情境 A：建置機可直接推送至內網 Registry**
```bash
docker push "${REGISTRY}/robot-infra/workspace:3.0.0"
docker push "${REGISTRY}/rancher/local-path-provisioner:v0.0.30"
docker push "${REGISTRY}/library/busybox:1.36"
```

**情境 B：完全氣隙環境（透過 `.tar` 搬運）**
```bash
# 外網建置機匯出
docker save -o robot-infra-v3.0.0-images.tar \
  "${REGISTRY}/robot-infra/workspace:3.0.0" \
  "${REGISTRY}/rancher/local-path-provisioner:v0.0.30" \
  "${REGISTRY}/library/busybox:1.36"

# 搬入內網跳板機後載入並推送
docker load -i robot-infra-v3.0.0-images.tar
docker push "${REGISTRY}/robot-infra/workspace:3.0.0"
docker push "${REGISTRY}/rancher/local-path-provisioner:v0.0.30"
docker push "${REGISTRY}/library/busybox:1.36"
```

> 若團隊有自建的子容器映像（例如 `robot-curobo:v1.2.0`、`ros:jazzy`、`nvidia/cuda:...`），亦請一併推送至 `registry.internal:5000`；工作區內部的 `/etc/containers/registries.conf` 會自動將 `docker.io`、`ghcr.io`、`quay.io`、`nvcr.io` 導向 `registry.internal:5000`。

---

## 階段 2：4 台專用 GPU 節點設定（僅動這 4 台節點）

請**僅在專供本平台使用的 4 台 GPU 節點**（假設名稱為 `gpu-node-01` ～ `gpu-node-04`）執行以下步驟，**完全不要動叢集其他節點**。

### 2.1 在每台 GPU 節點掛載獨立 NVMe ext4 至 `/var/lib/robot-local-path`

Rootless Podman 的 OverlayFS 容器層需要本機 POSIX `ext4`（或 `xfs` + `ftype=1`），**嚴禁使用 NFS**。強烈建議準備一顆獨立 NVMe（至少 `2TB`）掛載於 `/var/lib/robot-local-path`，避免撐爆 `/` 系統碟導致 kubelet 驅逐 Pod：

```bash
# 登入每台 GPU 節點（假設獨立 NVMe 裝置為 /dev/nvme1n1，請務必用 lsblk 確認避免格錯碟！）
lsblk

# 1. 格式化為 ext4（關閉預留給 root 的 5% 可多拿空間：-m 1）
sudo mkfs.ext4 -F -m 1 -L robot-local-path /dev/nvme1n1

# 2. 建立掛載點並寫入 /etc/fstab（使用 UUID 避免開機順序變動）
sudo mkdir -p /var/lib/robot-local-path
UUID=$(sudo blkid -s UUID -o value /dev/nvme1n1)
echo "UUID=${UUID} /var/lib/robot-local-path ext4 defaults,noatime,nodiratime 0 2" | sudo tee -a /etc/fstab

# 3. 立即掛載並驗證檔案系統類型為 ext4
sudo mount -a
df -Th /var/lib/robot-local-path
# 預期輸出 Type 欄位為 ext4，容量 >= 2T
```

### 2.2 確認 NVIDIA Driver、Container Toolkit 與 containerd

在每台 GPU 節點確認：
1. `nvidia-smi` 正常顯示實體 GPU 或 MIG 分片（若使用 MIG 或 GPU Time-Slicing，請確認 `nvidia-device-plugin` 已在該 4 台節點回報對應 `nvidia.com/gpu` 數量，例如每台 25 份配額以容納 100 位租戶）。
2. `/etc/containerd/config.toml` 已設定：
   - 內網 `registry.internal:5000` 的 HTTP/自簽 CA 信任（`insecure_skip_verify` 或 `ca` 憑證）
   - NVIDIA Container Runtime 正常啟用。

### 2.3 複製 Seccomp Profile 並執行節點初始化腳本

專案提供的 `scripts/init-gpu-node.sh` 會**冪等（Idempotent）**完成以下所有節點級前置條件：
- 設定 `kernel.unprivileged_userns_clone=1`、`user.max_user_namespaces>=28633`、`net.ipv4.ip_unprivileged_port_start=0`（並處理 Ubuntu 24.04 `kernel.apparmor_restrict_unprivileged_userns=0`）
- 確保 `overlay`、`fuse`、`ip_tables`、`nf_nat`、`nf_conntrack` 核心模組載入與開機自動載入
- 建立並驗證 `/var/lib/robot-local-path`（自動拒絕 NFS / `nosuid` / `nodev`）
- 複製 `podman-rootless-seccomp.json` 至 `/var/lib/kubelet/seccomp/podman-rootless-seccomp.json`
- 驗證 `uid 1000` subuid/subgid 支援（容器內建 `dev:100000:65536`）

將專案檔案（至少 `scripts/init-gpu-node.sh` 與 `charts/robot-workspace/files/podman-rootless-seccomp.json`）複製到每台 GPU 節點並執行：

```bash
# 1. 先乾跑（Dry-Run）檢查將修改哪些 sysctl / 目錄 / 檔案（完全不寫入）
sudo bash scripts/init-gpu-node.sh \
  --seccomp-src charts/robot-workspace/files/podman-rootless-seccomp.json \
  --local-path-dir /var/lib/robot-local-path \
  --dry-run

# 2. 確認無誤後正式套用
sudo bash scripts/init-gpu-node.sh \
  --seccomp-src charts/robot-workspace/files/podman-rootless-seccomp.json \
  --local-path-dir /var/lib/robot-local-path

# 3. 檢查 Seccomp 檔案與掛載狀態
ls -la /var/lib/kubelet/seccomp/podman-rootless-seccomp.json
stat -f -c '%T' /var/lib/robot-local-path   # 預期輸出：ext2/ext3 (ext4)
```

### 2.4 在 K8s 為 4 台 GPU 節點加上專屬 Label 與 Taint

回到管理者跳板機，**僅對這 4 台 GPU 節點**加上 `workload=robot-gpu` Label 與 `NoSchedule` Taint（確保其他業務不會被排進來，也確保 `robot-local-path` PVC 只會建在這 4 台節點）：

```bash
for NODE in gpu-node-01 gpu-node-02 gpu-node-03 gpu-node-04; do
  kubectl label node "${NODE}" workload=robot-gpu --overwrite
  kubectl taint node "${NODE}" workload=robot-gpu:NoSchedule --overwrite
done

# 驗證僅有 4 台節點帶有該 Label
kubectl get nodes -l workload=robot-gpu -o custom-columns=NAME:.metadata.name,STATUS:.status.conditions[-1].type,TAINTS:.spec.taints
```

---

## 階段 3：確認與建立 StorageClass

本架構使用 **2 個 StorageClass**，彼此職責明確分離：
1. **`nas-nfs`**（NAS NFSv4.1+）：存放個人工作區 `/home/dev`（`40Gi RWO`）與團隊唯讀共享資產（ROX）。
2. **`robot-local-path`**（僅限 `workload=robot-gpu` 節點的本機 ext4）：存放 Rootless Podman 容器映像層 `/home/dev/.local/share/containers`（`60Gi RWO`），讓 Pod 重啟或升級時無需重新 `podman pull`。

### 3.1 確認既有 `nas-nfs` StorageClass

檢查叢集是否已具備 NAS NFS StorageClass（若您的叢集命名不是 `nas-nfs`，請記下實際名稱，稍後於 `fleet/teams.yaml` 的 `defaults.nasStorageClass` 改為實際名稱）：

```bash
kubectl get storageclass
```

> 若需要新建 NFS StorageClass，請使用貴單位既有 NAS 團隊提供的 NFS CSI Driver（`csi-driver-nfs`）或 `nfs-subdir-external-provisioner`，並確認 NAS export 端已設定：
> - **個人 `/home/dev` 掛載路徑**：建議使用 `NFSv4.1+`、關閉 `root_squash` 或將匿名/存取權對應至 `uid/gid 1000`（容器內以 `fsGroup: 1000`、`runAsUser: 1000` 運行），並保留充足配額（`>= 5TB`）。
> - **共享資產目錄（Isaac Sim / Assets / Skills）**：可由管理者單點寫入，K8s 節點端唯讀掛載即可。

### 3.2 建立 GPU 節點專用 `robot-local-path` StorageClass（一次性安裝）

`infra/local-path-gpu/local-path-gpu-nodes.yaml` 已採用專屬的 `PROVISIONER_NAME: robot-infra.io/local-path` 與獨立 RBAC 命名，即使既有叢集已經跑了 K3s / Rancher 預設的 `rancher.io/local-path`，也不會互相搶 PVC 或發生名稱衝突。

確認該檔案內的內網 Registry 位址（預設為 `registry.internal:5000/rancher/local-path-provisioner:v0.0.30` 與 `registry.internal:5000/library/busybox:1.36`）符合您的環境後，由叢集管理員一次性套用：

```bash
kubectl apply -f infra/local-path-gpu/local-path-gpu-nodes.yaml
```

驗證控制器僅排程在 `workload=robot-gpu` 節點，且沒有搶走叢集預設 StorageClass：

```bash
# 1. 確認 Provisioner Pod 正常 Running 且排程在 gpu-node-0x
kubectl -n robot-local-path get pods -o wide

# 2. 確認 StorageClass 參數：
#    - is-default-class=false
#    - volumeBindingMode=WaitForFirstConsumer
#    - reclaimPolicy=Retain
#    - allowedTopologies 鎖定 workload=robot-gpu
kubectl get sc robot-local-path -o yaml
```

---

## 階段 4：建立團隊 Namespace 與放上 Isaac Sim 6.2 / Assets / `robot-skill` PVC

> **為何要先做這步？** `deploy/00-robot-team-*/00-platform.yaml` 不包含 `Namespace` 物件（避免影響既有叢集權限），而且所有租戶 Pod 都會以 `ReadOnlyMany` (ROX) 掛載共用資料，必須先讓共用 PVC 就緒並放入檔案，租戶 Pod 啟動後才能直接使用 `launch-isaac-sim` 與 `/opt/robot-skills`。

### 4.1 預建 5 個團隊 Namespace

```bash
for TEAM in a b c d e; do
  kubectl create namespace "robot-team-${TEAM}" --dry-run=client -o yaml | kubectl apply -f -
  kubectl label namespace "robot-team-${TEAM}" \
    app.kubernetes.io/part-of=robot-infra \
    robot.infra/team="team-${TEAM}" \
    --overwrite
done
```

### 4.2 規劃 NAS 共享唯讀目錄結構（一次上傳，5 個團隊共用零複製）

在 NAS 伺服器上建立單一份共享匯出目錄（假設 NAS IP 為 `10.100.10.20`，匯出路徑 `/export/robot-shared`）：

```text
/export/robot-shared/
├── isaac-sim-6.2/          # Isaac Sim 6.2 Standalone 主程式（解壓後最頂層須有 isaac-sim.sh、python.sh、kit/、exts/）
├── isaac-assets/           # NVIDIA Isaac Sim 6.2 Offline Asset Packs（含 Assets/Isaac/6.2/... 或直接解壓的資產根目錄）
└── robot-skills/           # robot-skill v3.3.0 團隊共用技能套件（含 SKILL.md、scripts/ 等）
```

> ⚠️ **目錄權限必設（否則容器內 `uid 1000` 會報 Permission Denied）**：
> 在 NAS 上放完所有檔案後，務必設定所有檔案為「全員可讀、目錄與可執行腳本可進入/執行」：
> ```bash
> # 於 NAS 主機或掛載該 export 的管理機執行
> chmod -R a+rX /export/robot-shared/isaac-sim-6.2 \
>               /export/robot-shared/isaac-assets \
>               /export/robot-shared/robot-skills
> chmod +x /export/robot-shared/isaac-sim-6.2/isaac-sim.sh \
>          /export/robot-shared/isaac-sim-6.2/python.sh \
>          /export/robot-shared/isaac-sim-6.2/isaac-sim.selector.sh 2>/dev/null || true
> ```

### 4.3 將 Isaac Sim 6.2、Isaac Assets、`robot-skill` 上傳至 NAS（兩種做法擇一）

#### 做法 A（最推薦・生產標準）：直接放上 NAS，再為 5 個 Namespace 靜態綁定到同一份 NAS 目錄

**優點**：全叢集只需存 **1 份** Isaac Sim 6.2（~25Gi）與 **1 份** Assets（~100Gi），**不會因為 5 個團隊重複複製 5 倍空間**，且原生支援 `ReadOnlyMany`（不會踩到部分動態 NFS Provisioner 不支援 ROX 動態建置的坑）。

1. 將離線套件解壓到 NAS 對應目錄（在可存取 NAS 的管理機執行）：
   ```bash
   # 範例：掛載 NAS 到管理機 /mnt/robot-shared
   sudo mkdir -p /mnt/robot-shared
   sudo mount -t nfs4 10.100.10.20:/export/robot-shared /mnt/robot-shared

   # 1. 解壓 Isaac Sim 6.2 Standalone
   mkdir -p /mnt/robot-shared/isaac-sim-6.2
   unzip -q isaac-sim-standalone-6.2.0-linux-x86_64.zip -d /mnt/robot-shared/isaac-sim-6.2
   # 確認頂層檔案存在：
   ls -l /mnt/robot-shared/isaac-sim-6.2/isaac-sim.sh /mnt/robot-shared/isaac-sim-6.2/python.sh

   # 2. 解壓 Isaac Sim 6.2 Offline Assets（多包壓縮檔解壓至同一根目錄）
   mkdir -p /mnt/robot-shared/isaac-assets
   unzip -q isaac-sim-assets-robots_and_sensors-6.2.0.zip -d /mnt/robot-shared/isaac-assets
   unzip -q isaac-sim-assets-environments-6.2.0.zip -d /mnt/robot-shared/isaac-assets
   unzip -q isaac-sim-assets-materials_and_props-6.2.0.zip -d /mnt/robot-shared/isaac-assets

   # 3. 放入團隊 robot-skill 套件
   mkdir -p /mnt/robot-shared/robot-skills
   rsync -av --delete ./robot-skill/ /mnt/robot-shared/robot-skills/

   # 4. 統一開放唯讀權限（讓各租戶 uid 1000 可讀不可寫）
   chmod -R a+rX /mnt/robot-shared/isaac-sim-6.2 \
                 /mnt/robot-shared/isaac-assets \
                 /mnt/robot-shared/robot-skills
   ```

2. 為 5 個團隊預建 **Static PV**（透過 `claimRef` 精準綁定每個團隊的 `isaac-assets-rox` 與 `robot-skills-rox` PVC，以及選配的 `isaac-sim-rox` PVC），並搭配 `storageClassName: "nas-nfs"`（或留空 `""` 並同步調整 `fleet/teams.yaml` 的 `sharedStorage.storageClassName`）：

   > 註：在套用 `00-platform.yaml` 之前先建立以下靜態 PV，K8s 就會直接將 `00-platform.yaml` 內的 `isaac-assets-rox` / `robot-skills-rox` PVC 綁定到這份共享的 NAS 目錄，而不會觸發動態建置 5 份空目錄。

   ```bash
   NAS_SERVER="10.100.10.20"
   NAS_BASE="/export/robot-shared"
   SC_NAME="nas-nfs"   # 須與 fleet/teams.yaml 的 nasStorageClass 一致

   for TEAM in a b c d e; do
     NS="robot-team-${TEAM}"
     cat <<EOF | kubectl apply -f -
   apiVersion: v1
   kind: PersistentVolume
   metadata:
     name: pv-${NS}-isaac-assets-rox
   spec:
     capacity:
       storage: 100Gi
     accessModes:
       - ReadOnlyMany
     persistentVolumeReclaimPolicy: Retain
     storageClassName: "${SC_NAME}"
     claimRef:
       namespace: "${NS}"
       name: isaac-assets-rox
     mountOptions:
       - nfsvers=4.1
       - ro
     nfs:
       server: "${NAS_SERVER}"
       path: "${NAS_BASE}/isaac-assets"
       readOnly: true
   ---
   apiVersion: v1
   kind: PersistentVolume
   metadata:
     name: pv-${NS}-robot-skills-rox
   spec:
     capacity:
       storage: 10Gi
     accessModes:
       - ReadOnlyMany
     persistentVolumeReclaimPolicy: Retain
     storageClassName: "${SC_NAME}"
     claimRef:
       namespace: "${NS}"
       name: robot-skills-rox
     mountOptions:
       - nfsvers=4.1
       - ro
     nfs:
       server: "${NAS_SERVER}"
       path: "${NAS_BASE}/robot-skills"
       readOnly: true
   ---
   apiVersion: v1
   kind: PersistentVolume
   metadata:
     name: pv-${NS}-isaac-sim-rox
   spec:
     capacity:
       storage: 30Gi
     accessModes:
       - ReadOnlyMany
     persistentVolumeReclaimPolicy: Retain
     storageClassName: "${SC_NAME}"
     claimRef:
       namespace: "${NS}"
       name: isaac-sim-rox
     mountOptions:
       - nfsvers=4.1
       - ro
     nfs:
       server: "${NAS_SERVER}"
       path: "${NAS_BASE}/isaac-sim-6.2"
       readOnly: true
   ---
   apiVersion: v1
   kind: PersistentVolumeClaim
   metadata:
     name: isaac-sim-rox
     namespace: "${NS}"
   spec:
     accessModes:
       - ReadOnlyMany
     storageClassName: "${SC_NAME}"
     volumeName: pv-${NS}-isaac-sim-rox
     resources:
       requests:
         storage: 30Gi
   EOF
   done
   ```

#### 做法 B：若無法直接存取 NAS，改由暫時性 Uploader Pod 寫入動態建置的 PVC

若您的環境只能使用 `nas-nfs` 動態建置 PVC（且無法登入 NAS 主機）：
1. 先套用該團隊的 `00-platform.yaml` 讓 `isaac-assets-rox` 與 `robot-skills-rox` 進入 `Bound` 狀態（若您的動態 NFS Provisioner 拒絕 `ReadOnlyMany`，請將該 PVC 改以 `ReadWriteMany` 建置，並依賴 Pod 的 `volumeMounts[].readOnly: true` 強制唯讀）。
2. 在目標 Namespace 啟動一個短暫的 uploader Pod，將檔案 `kubectl cp` 或從內網檔案伺服器下載解壓進掛載目錄，完成後立刻刪除 uploader Pod：
   ```bash
   # 範例：以 robot-team-a 寫入 isaac-assets-rox 與 robot-skills-rox
   cat <<'EOF' | kubectl -n robot-team-a apply -f -
   apiVersion: v1
   kind: Pod
   metadata:
     name: shared-data-uploader
   spec:
     restartPolicy: Never
     containers:
       - name: uploader
         image: registry.internal:5000/library/busybox:1.36
         command: ["sh", "-c", "sleep 3600"]
         volumeMounts:
           - name: isaac-assets
             mountPath: /data/isaac-assets
           - name: robot-skills
             mountPath: /data/robot-skills
     volumes:
       - name: isaac-assets
         persistentVolumeClaim:
           claimName: isaac-assets-rox
       - name: robot-skills
         persistentVolumeClaim:
           claimName: robot-skills-rox
   EOF

   kubectl -n robot-team-a wait --for=condition=Ready pod/shared-data-uploader --timeout=60s

   # 複製檔案進 PVC（大檔案建議於容器內用 wget/curl 從內網 HTTP 檔案站下載解壓更快）
   kubectl -n robot-team-a cp ./robot-skill/. shared-data-uploader:/data/robot-skills/
   kubectl -n robot-team-a exec shared-data-uploader -- chmod -R a+rX /data/isaac-assets /data/robot-skills

   # 上傳完成後務必刪除暫時 Pod（避免佔用團隊 ResourceQuota）
   kubectl -n robot-team-a delete pod shared-data-uploader
   ```

### 4.4 關於 `/opt/isaac-sim`（Isaac Sim 6.2 主程式）掛載的重要說明

> ⚠️ **目前版本架構注意**：
> 目前 `charts/robot-platform` 與 `charts/robot-workspace` 預設已自動建立並掛載：
> - `isaac-assets-rox` → `/opt/isaac-assets`（唯讀）
> - `robot-skills-rox` → `/opt/robot-skills`（唯讀）
>
> 但容器內 `scripts/launch-isaac-sim` 預設尋找的 **Isaac Sim 6.2 主程式路徑 `/opt/isaac-sim/isaac-sim.sh`**（`ISAAC_SIM_DIR=/opt/isaac-sim`），目前尚未在 `charts/robot-workspace/templates/deployment.yaml` 內建預設掛載項目。您有以下 **2 種選擇**讓租戶啟動 Isaac Sim 6.2：
>
> 1. **方式 1（推薦：全團隊共用單份 `/opt/isaac-sim` ROX PVC）**：
>    將步驟 4.3 建立好的 `isaac-sim-rox` PVC 掛載到 `charts/robot-workspace/templates/deployment.yaml` 的 `/opt/isaac-sim`（`readOnly: true`），並在 `fleet/teams.yaml` 確認 `ResourceQuota` 已預留 `isaac-sim-rox`（目前配額為 `45` 個 PVC / `2600Gi`，20 人需 42 個 PVC + 1 個 `isaac-sim-rox` = 43 個 PVC、`2140Gi`，配額完全足夠）。
> 2. **方式 2（單一資產 PVC 子路徑掛載，免改 PVC 數量）**：
>    將 `isaac-sim-6.2/` 直接放進 `/export/robot-shared/isaac-assets/isaac-sim-6.2/`，並讓租戶（或在 `99-robotics-env.sh` / Deployment env 中）設定：
>    ```bash
>    export ISAAC_SIM_DIR=/opt/isaac-assets/isaac-sim-6.2
>    launch-isaac-sim
>    ```
>    此方式不需新增 PVC，直接透過既有 `isaac-assets-rox` 掛載即可執行 `launch-isaac-sim`。

---

## 階段 5：配置團隊參數、建立認證 Secret、離線渲染與安全閘門部署

### 5.1 編輯 `fleet/teams.yaml` 與 `fleet/tenants.csv`

開啟 `fleet/teams.yaml`，依實際環境修改 `defaults` 區段：

| 欄位 | 說明 | 範例值 |
|---|---|---|
| `defaults.image.repository` / `tag` | 階段 1 推入內網的工作區映像 | `registry.internal:5000/robot-infra/workspace` / `3.0.0` |
| `defaults.storage.nasStorageClass` | 既有 NAS NFS StorageClass 名稱 | `nas-nfs` |
| `defaults.storage.containers.type` | 預設 `pvc`（使用 `robot-local-path` 讓 `docker images` 重啟不消失）；若要退回 `emptyDir` 改為 `emptyDir` | `pvc` |
| `defaults.storage.containers.storageClassName` | 階段 3 建立的 GPU 節點專用 StorageClass | `robot-local-path` |
| `defaults.storage.containers.size` | 每位租戶容器映像層容量 | `60Gi` |
| `defaults.ingress.baseDomain` | 租戶網址基底網域（渲染為 `<user>.<baseDomain>`，須將 `*.robot.internal` 指向 Ingress IP） | `robot.internal` |
| `defaults.network.ingressClientCidrs` | 允許連入 XRDP/SSH/WebRTC UDP 的內網網段 | `["10.0.0.0/8"]` |
| `defaults.registry.cidrs` | 內網 Registry 所在網段（可再於 `defaults.network.extraEgress` 加入內網 GitLab/PyPI/APT） | `["10.100.0.0/16"]` |

接著編輯 `fleet/tenants.csv`（1 列 = 1 位租戶，10 欄格式固定如下，最多 100 列）：
```csv
user,team,gpu_count,cpu_req,cpu_lim,mem_req,mem_lim,nas_gi,udp_port,selkies_mode
alice,robot-team-a,1,2,8,8Gi,24Gi,40,59001,webrtc
bob,robot-team-a,1,2,8,8Gi,24Gi,40,0,websockets
```
> 注意：`webrtc` 租戶必須在 `59001–59100` 範圍內分配全車隊唯一的 `udp_port`（100 人剛好 1 人 1 埠，並透過 Downward API 自動注入 `status.hostIP` 作為 `SELKIES_WEBRTC_PUBLIC_IP`）；`websockets` 租戶填 `0`（免佔用 `hostPort`）。

### 5.2 為每位租戶預建 `<user>-auth` Secret（密碼不進 Git）

為避免明文密碼寫進 `deploy/` YAML，每個租戶 Pod 都會從同 Namespace 的 Secret `<user>-auth` 讀取登入帳號與密碼（鍵名固定為 `username` 與 `password`）：

```bash
# 單一租戶建立範例（以 robot-team-a 的 alice 為例）
kubectl -n robot-team-a create secret generic alice-auth \
  --from-literal=username='alice' \
  --from-literal=password='請替換為強密碼!' \
  --dry-run=client -o yaml | kubectl apply -f -
```

> 100 位租戶可由管理員撰寫一次性批次腳本（從內部密碼庫 / Vault / CSV 讀取，切勿將密碼 CSV 提交進 Git）於各自 `robot-team-a..e` Namespace 建完 `<user>-auth` Secret。

### 5.3 離線渲染 YAML 並執行 CI 安全閘門驗證

```bash
# 1. 產出 deploy/00-robot-team-a..e/ 下的 00-platform.yaml 與 10-<user>.yaml
#    （預設讀取 fleet/teams.yaml + fleet/tenants.csv，--containers-mode 預設為 pvc）
./scripts/render-fleet.sh

# 2. 執行自動化安全與多租戶隔離閘門檢查（未通過絕不可部署！）
./scripts/verify-deploy.sh
```

`verify-deploy.sh` 會強制檢查（任一失敗即回傳非 0 退出碼）：
- 零 Cluster-Scoped 資源（無 `ClusterRole`、`ClusterRoleBinding`、`StorageClass`、`Namespace`、`DaemonSet`、`CiliumClusterwideNetworkPolicy` 等）
- 零空 `podSelector: {}` NetworkPolicy（絕不誤殺既有業務）
- 所有租戶 `containers` PVC 嚴禁使用 NFS / RWX，且綁定 `robot-local-path` + `ReadWriteOnce`
- `seccompProfile: Localhost` + `podman-rootless-seccomp.json`、`privileged: false`（搭配 `drop: [ALL]` + 6 項最小 Caps；`allowPrivilegeEscalation: true` 僅供 Rootless Podman `newuidmap` 使用）
- 團隊 `ResourceQuota` 足夠涵蓋所有租戶的 CPU / Memory / GPU / Storage / PVC 數量
- 零預設弱密碼（`changeme` / `dev` / `ubuntu`）

### 5.4 部署至 K8s 叢集

先套用 5 個團隊的平台層（`00-platform.yaml`：NetworkPolicy、ResourceQuota、LimitRange、Registry ConfigMap、共用 ROX PVC），確認共用 PVC 全部 `Bound` 後，再套用租戶層：

```bash
# 1. 先套用各團隊平台層
for DIR in deploy/00-robot-team-*; do
  kubectl apply -f "${DIR}/00-platform.yaml"
done

# 檢查 5 個團隊的共享 ROX PVC 是否皆為 Bound
kubectl get pvc -A -l 'app.kubernetes.io/part-of=robot-infra' | grep -E 'isaac|skills'

# 2. 套用租戶工作區（建議先單測一位租戶，例如 alice，驗收通過後再批次套用全部）
kubectl apply -f deploy/00-robot-team-a/10-alice.yaml

# 確認 alice Pod 排程在 workload=robot-gpu 節點、兩個 PVC（alice-home 與 alice-containers）皆 Bound
kubectl -n robot-team-a get pod,pvc -l app.kubernetes.io/instance=alice -o wide

# 3. 單人驗收無誤後，批次部署全車隊
for DIR in deploy/00-robot-team-*; do
  kubectl apply -f "${DIR}/"
done
```

---

## 階段 6：上線驗收與監控匯入

### 6.1 三重驗收腳本（3-Gate Smoke Test）

將內建煙霧測試傳入運行中的租戶 Pod 執行（驗證 GPU / CUDA、Rootless Podman + `mig-podman`、FastDDS ROS 2、`/home/dev` 與 `/home/dev/.local/share/containers` 掛載型別、`/opt/isaac-assets` 與 `/opt/robot-skills` 唯讀性、網路隔離）：

```bash
kubectl -n robot-team-a exec -i deploy/alice -- \
  bash -s -- --expect-no-tun --check-airgap < scripts/smoke-test-tenant.sh
```

### 6.2 驗證 Pod 重啟後 `docker images` 不遺失（PVC Recovery 測試）

此腳本會自動偵測 `pvc` 模式，並在容器內建立測試映像與 `/home/dev` 測試檔 → 刪除 Pod 等待重建 → 驗證重建後 `/home/dev` 檔案與 `podman images` 容器映像皆完整保留、無需重新 `pull`：

```bash
./scripts/test-pvc-recovery.sh \
  --namespace robot-team-a \
  --deployment alice
```

### 6.3 驗證 Isaac Sim 6.2 啟動與無 HTTPS 遠端連線

1. **Isaac Sim 乾跑與啟動檢查**（於租戶容器內執行）：
   ```bash
   kubectl -n robot-team-a exec -it deploy/alice -- bash -lc '
     ls -ld /opt/isaac-assets /opt/robot-skills /opt/isaac-sim 2>&1
     launch-isaac-sim --dry-run
   '
   ```
   若採用步驟 4.4 方式 2，請將指令改為 `ISAAC_SIM_DIR=/opt/isaac-assets/isaac-sim-6.2 launch-isaac-sim --dry-run`。

2. **遠端連線測試**（請確認內網 DNS 已將 `*.robot.internal` 指向 Ingress IP）：
   - **Selkies WebRTC 桌面（無 HTTPS 模式）**：瀏覽器開啟 `http://alice.robot.internal/`（Chrome/Edge 若遇剪貼簿/音訊限制，請見 `doc/selkies-no-https-guide.md`）。
   - **XRDP**：`mstsc` / Remmina 連線或透過 `/rdp` WebSocket：`websocat -b tcp-listen:127.0.0.1:13389 ws://alice.robot.internal/rdp`。
   - **SSH**：`ssh -o ProxyCommand="websocat -b ws://alice.robot.internal/ssh" dev@localhost`，登入後驗證 `echo $RMW_IMPLEMENTATION` 為 `rmw_fastrtps_cpp`、`docker info` 與 `nvidia-smi` 正常。

### 6.4 匯入唯讀監控告警與 Grafana 儀表板（不碰現有 Prometheus / Grafana）

本專案的監控設定僅為唯讀告警規則與 Grafana JSON，不會修改叢集既有的監控堆疊：

1. **Prometheus**：將 `monitoring/prometheus-alerts.yaml` 加入既有 Prometheus `rule_files:`（或將其 `groups:` 區塊內嵌至既有 `PrometheusRule` CRD）。
2. **Grafana**：開啟既有 Grafana UI → **Dashboards → Import → Upload dashboard JSON file** → 選擇 `monitoring/grafana-gpu-fleet.json`（已對齊標準 NVIDIA DCGM Exporter 指標 `DCGM_FI_DEV_GPU_UTIL`、`DCGM_FI_DEV_FB_USED` 與 `DCGM_FI_DEV_FB_FREE`）。

---

## 階段 7：日常維運速查

### 7.1 切換 `robot-local-path` PVC 與 `emptyDir` 模式

若個別團隊或測試環境想臨時改回無狀態 `emptyDir`（例如節點暫無獨立 NVMe）：
```bash
./scripts/render-fleet.sh --config fleet/teams.yaml --out deploy --containers-mode emptyDir
./scripts/verify-deploy.sh --dir deploy
```

### 7.2 租戶離職 / 回收空間

因為 `robot-local-path` StorageClass 預設 `reclaimPolicy: Retain`，且 PVC 帶有 `helm.sh/resource-policy: keep`（防止誤刪遺失資料），當租戶永久離職需釋放空間時，請依序清理：
1. 刪除租戶 Deployment / Service / Ingress。
2. 確認資料已備份後刪除 `<user>-home` 與 `<user>-containers` PVC。
3. 刪除對應的 `Released` PV，並登入該 PV 所在的 GPU 節點清理 `/var/lib/robot-local-path/pvc-...` 目錄。

### 7.3 單台 GPU 節點硬體故障復原流程

因為 `<user>-containers` PVC 綁定於特定 GPU 節點（`local-path`），若某台 GPU 節點發生**永久性硬體損毀**：
1. 租戶個人程式碼與專案資料全部保存在 NAS 的 `<user>-home` PVC，**完全不會遺失**。
2. 管理者僅需刪除受影響租戶的 `<user>-containers` PVC，並重新套用租戶 YAML；Pod 會自動排程至其他 3 台健康 GPU 節點並重建全新 `60Gi` ext4 容器層，租戶重新從內網 `registry.internal:5000` 拉回子容器映像即可恢復工作。
