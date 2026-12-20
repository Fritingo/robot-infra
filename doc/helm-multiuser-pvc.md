# 雙 Helm Charts、Fleet 清單與多租戶部署指南（v3.0）

`robot-infra` v3.0 徹底移除舊版單一大 Chart 與多用戶 `range` 迴圈，改採 **雙零迴圈 Helm Charts（`charts/robot-platform` + `charts/robot-workspace`）** 與 **Fleet 清單離線渲染流水線**，支援 **100 位租戶 / 5 個團隊 Namespace（`robot-team-a` ～ `robot-team-e`）/ 4 台專用 GPU 節點**，並嚴格保證 **零 Cluster-Scoped 資源與零 RBAC**。

---

## 1. 雙零迴圈 Helm Chart 架構

### 1.1 `charts/robot-platform`（每個團隊 Namespace 部署 1 份）
負責該團隊 Namespace 的共用治理與唯讀資源：
- **`templates/networkpolicy.yaml`**：標準 `networking.k8s.io/v1` `NetworkPolicy`，`podSelector` 強制鎖定 `app.kubernetes.io/part-of: robot-infra` 與 `app.kubernetes.io/component: tenant`（嚴禁 `{}`）；隔離橫向租戶互訪，僅放行 Ingress Controller（`:8080`/`:3390`/`:2223`）、內網用戶 CIDR（`:3389`/`:2222`/UDP `59001–59100`）、CoreDNS（`53`）、內部 Registry 與 `extraEgress`。
- **`templates/resourcequota.yaml`**：團隊 Namespace CPU、Memory、GPU、PVC 數量、總儲存與 Pod 上限。
- **`templates/limitrange.yaml`**：Container 與 PersistentVolumeClaim 預設與最大配額限制。
- **`templates/shared-resources.yaml`**：
  - 1 份團隊共享 `ConfigMap`（`robot-registries-conf`），將 `docker.io`、`ghcr.io`、`quay.io`、`nvcr.io` 導向內部 Air-Gap Registry（支援 `insecure = true`）。
  - 2 份團隊共享 NAS NFS `ReadOnlyMany` (ROX) PVC：`isaac-assets-rox`（掛載 `/opt/isaac-assets`）與 `robot-skills-rox`（掛載 `/opt/robot-skills`）。

### 1.2 `charts/robot-workspace`（每位租戶 1 份，零迴圈）
負責單一租戶工作區：
- **`templates/deployment.yaml`**：單容器（無 Sidecar）、固定帳號 `dev`（UID/GID `1000`，`fsGroupChangePolicy: OnRootMismatch`）、`strategy.type: Recreate`、`automountServiceAccountToken: false`、`nodeSelector: { workload: robot-gpu }` + 對應 Toleration + `topologySpreadConstraints`（`maxSkew: 1`），以及完整的 B3 + NAS 7 重掛載與 `robot-registries-conf`。
- **`templates/service.yaml`**：暴露 `selkies` (`8080`)、`xrdp` (`3389`)、`rdp-ws` (`3390`)、`ssh` (`2222`)、`ssh-ws` (`2223`)，以及選用 UDP `udp-mux`（`udpMuxPort`）。
- **`templates/ingress.yaml`**：純 HTTP Ingress（`ssl-redirect: "false"`、`force-ssl-redirect: "false"`、WebSocket 3600s timeout），路由 `/`、`/rdp`（`rdp-ws`）、`/ssh`（`ssh-ws`）。
- **`templates/pvc.yaml`**：個人 NAS NFS PVC（`<user>-home`，預設 `40Gi`，附帶 `helm.sh/resource-policy: keep`），以及預設 `storage.containers.type: pvc` 時的節點本機 NVMe PVC（`<user>-containers`，預設 `60Gi`，`StorageClass: robot-local-path`，`WaitForFirstConsumer` + `Retain`，附帶 `helm.sh/resource-policy: keep`）。

---

## 2. Fleet 清單（`fleet/teams.yaml` 與 `fleet/tenants.csv`）

### 2.1 `fleet/teams.yaml`
定義 5 個團隊 Namespace（`robot-team-a` ～ `robot-team-e`，每組上限 20 人）、內部 Registry（如 `registry.internal:5000`、`insecure: true`、CIDR）、Ingress 網域（`robot.internal`）、NAS StorageClass（`nas-nfs`）、容器儲存雙模式（預設 `storage.containers.type: pvc` / `robot-local-path` `60Gi`，可按團隊切換為 `emptyDir`）、用戶 CIDR（`10.0.0.0/8`）及各團隊 `ResourceQuota`（預設 `persistentvolumeclaims: "45"`、`requests.storage: "2600Gi"`）。

### 2.2 `fleet/tenants.csv`
採用單一平面 CSV 管理最多 100 位開發者，欄位如下：
```csv
user,team,gpu_count,cpu_req,cpu_lim,mem_req,mem_lim,nas_gi,udp_port,selkies_mode
alice,robot-team-a,1,4,8,16Gi,32Gi,40,59001,webrtc
bob,robot-team-a,1,4,8,16Gi,32Gi,40,0,websockets
```
- `udp_port`：啟用 WebRTC 時須分配 `59001–59100` 內全域唯一埠號；WebSockets 模式可設 `0`。
- 擴充至 100 位租戶時，只需於 `fleet/tenants.csv` 新增列並確認對應團隊配額足夠即可。

---

## 3. 離線渲染、CI 驗證與部署流程

```bash
# 1. 檢查兩個 Helm Chart 語法
helm lint charts/robot-platform charts/robot-workspace

# 2. 從 fleet/teams.yaml + fleet/tenants.csv 產出所有 deploy/ Manifests（預設 containers-mode=pvc；可加 --containers-mode emptyDir 切回舊版）
./scripts/render-fleet.sh
# 輸出目錄結構：
#   deploy/00-robot-team-a/00-platform.yaml
#   deploy/00-robot-team-a/10-<user>.yaml
#   ...
#   deploy/00-robot-team-e/00-platform.yaml

# 3. 執行自動化 CI 安全與配額驗證（8 大硬性規則）
./scripts/verify-deploy.sh

# 4. 逐團隊套用至叢集（團隊 Namespace 由叢集管理員預先建立）
kubectl apply -f deploy/00-robot-team-a/
```

### `scripts/verify-deploy.sh` 強制攔截條件
1. 任何 Cluster-Scoped 資源、RBAC（`Role`、`RoleBinding`、`ClusterRole`、`ClusterRoleBinding`、`ServiceAccount`、`CRD`、`Namespace`、`PersistentVolume`、`StorageClass`、`Node`、`IngressClass`）或 **`DaemonSet`**。
2. 任何 `NetworkPolicy` 出現空 `podSelector: {}` 或缺少 `app.kubernetes.io/part-of: robot-infra` / `app.kubernetes.io/component: tenant`。
3. 任何全域網路政策（`GlobalNetworkPolicy`、`CiliumClusterwideNetworkPolicy`、`ClusterNetworkPolicy`）。
4. 跨租戶重複的 `udpMuxPort` 或重複的 Ingress `host + path`。
5. 團隊 `ResourceQuota` 小於該 Namespace 所有租戶（含共享 ROX PVC 與本機容器 PVC）之 CPU/RAM/GPU/PVC/Pod 加總。
6. Air-Gap 模式下存在任何非內部 Registry 的公開映像。
7. 任何將 `/home/dev/.local/share/containers` 掛載於 `nas-nfs` 或 NFS StorageClass 的設定。
8. 任一 `Deployment` 缺少 `Recreate`、`OnRootMismatch`、`automountServiceAccountToken: false`、`workload: robot-gpu` nodeSelector/toleration、`topologySpreadConstraints`、7 項 B3+NAS 掛載 + `registries.conf`，或 `Service` 缺少 `rdp-ws` 埠。

---

## 4. B3 + NAS 儲存配置一覽

每位租戶 Pod 皆掛載 7 個標準磁碟區（詳見 [B3 + NAS 開發者使用規範](b3-nas-developer-guide.md)）：
- **持久化 NAS PVC**：`/home/dev`（個人 `<user>-home`，預設 `40Gi`）、`/opt/isaac-assets`（ROX `isaac-assets-rox`）、`/opt/robot-skills`（ROX `robot-skills-rox`）。
- **容器儲存（雙模式，嚴禁 NFS）**：`/home/dev/.local/share/containers`（預設 **`pvc` 模式**：`<user>-containers`, `60Gi`, `robot-local-path` 本機 NVMe PVC；舊版 **`emptyDir` 模式**：`60Gi` 暫存 `emptyDir`）。
- **節點本機 `emptyDir`**：`/home/dev/.cache`（`10Gi`）、`/tmp`（`8Gi`）。
- **記憶體 `tmpfs`**：`/dev/shm`（`4Gi`）、`/run/user/1000`（`1Gi`）。
