# Helm 多用戶部署與 By-User PVC 指南

`charts/robot-infra` 採用單一 Namespace 設計，可透過 `users.<name>` 在同一個 Helm Release 中部署多個彼此隔離的用戶環境。

## 1. 多用戶部署方式

### 方式 A：使用 Helm `-f` 覆寫部署
```bash
helm upgrade --install robot-infra charts/robot-infra \
  --namespace robot-dev --create-namespace \
  -f examples/users/user1.yaml -f examples/users/user2.yaml
```

### 方式 B：渲染並套用獨立 YAML Manifests
```bash
bash scripts/render-users.sh robot-dev
kubectl apply -f examples/manifests/user1.yaml -f examples/manifests/user2.yaml
```

## 2. By-User PVC 完整設定

每個用戶皆可獨立覆寫儲存設定，未覆寫的欄位會繼承全域預設值：

| 欄位 | 說明 | 預設值 |
| :--- | :--- | :--- |
| `storage.personalPvc` | 用戶家目錄 `/home/<user>` 持久化儲存 | `enabled: true`, `size: 30Gi` |
| `rootlessDocker.storage` | Rootless Docker (`mig-podman`) 儲存設定 | `type: pvc`, `size: 20Gi`, `emptyDirSizeLimit: 20Gi` |
| `storage.sharedIsaacPvc` | 共享 Isaac Sim 6.2 主程式 PVC（支援 `existingClaim`） | `enabled: false` |
| `storage.sharedIsaacAssetsPvc` | 共享 Isaac Sim 資產庫 PVC（支援 `existingClaim`） | `enabled: false` |
| `existingClaim` | 指定既有的 PVC 名稱，略過自動建立 | `""` |
| `keepOnDelete` | 加上 `helm.sh/resource-policy: keep` 防止誤刪資料 | `true`（`personalPvc`） |
| `storageClassName` | 指定 Kubernetes StorageClass | `""`（使用叢集預設） |

範例（在 `users.user1` 下自訂 PVC）：
```yaml
users:
  user1:
    storage:
      personalPvc:
        size: 50Gi
        storageClassName: fast-nvme
        keepOnDelete: true
      sharedIsaacPvc:
        enabled: true
        existingClaim: shared-isaac-sim-6-2
    rootlessDocker:
      enabled: true
      storage:
        size: 30Gi
```

> 若需啟用多租戶 `ResourceQuota`、`LimitRange` 與 `NetworkPolicy` 隔離，或部署 Air-Gap MIG / Strict Unprivileged 環境，可參考 [examples/users/hardened-multitenant-gpu.yaml](../examples/users/hardened-multitenant-gpu.yaml)、[examples/users/values-airgap-mig-gfx.yaml](../examples/users/values-airgap-mig-gfx.yaml)、[examples/users/values-strict-unprivileged.yaml](../examples/users/values-strict-unprivileged.yaml) 與 [多租戶 Compose 指南與維運 Runbook](tenant-compose-runbook.md)。

## 3. Ingress 路由模式 (`subdomain` / `subfolder`)

- **`subdomain`（預設）**：`ingress.routingMode=subdomain`，搭配 `ingress.baseDomain=robot.local`，自動產生 `http://user1.robot.local/`、`ws://user1.robot.local/ssh`、`ws://user1.robot.local/rdp`。
- **`subfolder`**：`ingress.routingMode=subfolder`，透過單一網域路徑區分用戶，如 `http://robot.local/user1/`。

## 4. 驗證 Chart 與 Namespace 隔離

執行驗證腳本以檢查 `helm lint`、9 種部署 Profile（含 `hardened-multitenant-gpu`、`values-airgap-mig-gfx`、`values-strict-unprivileged` 與 `NetworkPolicy` CIDR 驗證）的渲染結果，以及確保零 Cluster-scoped 資源：
```bash
bash scripts/verify-helm-scope.sh
```
