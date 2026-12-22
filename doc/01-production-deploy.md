# 01. 生產環境部署指南（100 租戶 / 4 GPU 節點 / Air-Gap）

本文件為 `robot-infra` **v3.0.0** 生產叢集唯一權威部署手冊，涵蓋 **100 位租戶、4 台專用 GPU 節點（`workload=robot-gpu`）、5 個團隊 Namespace（`robot-team-a`..`e`）、純內網 Air-Gap、無 HTTPS（HTTP-only）與 B3 + `robot-local-path` + NAS NFS**。

> 個人單機測試環境請改看 [02-single-node-dev.md](02-single-node-dev.md)。

---

## 1. 架構與 SSOT（Single Source of Truth）

- **零 Cluster-Scoped、零 RBAC**：`charts/` 與 `deploy/` 內嚴格禁止 `ClusterRole`、`Role`、`ServiceAccount`、`DaemonSet`、`Namespace`、`GlobalNetworkPolicy`。
- **雙 Chart 離線渲染**（相容資料夾掃描 `kubectl apply` Pipeline，無需 ArgoCD）：
  - `charts/robot-platform/`：每團隊 Namespace 1 份（`NetworkPolicy`、`ResourceQuota`、`LimitRange`、`robot-registries-conf` ConfigMap、共用 ROX PVCs）。
  - `charts/robot-workspace/`：每租戶 1 份（`Deployment`、`Service`、`Ingress`、個人 PVC）。
- **單一清冊**：
  - `fleet/teams.yaml`：定義 `defaults.registry.infraImages`、`defaults.storage.{containers,isaacAssets,robotSkills,isaacSim}`、`defaults.network.rdpRouter`、`defaults.registry.rolloutOnChange` 與 **`defaults.resourceQuota`**（各團隊自動繼承，必要時可於個別團隊覆寫）。
  - `fleet/overrides/<user>.yaml`（選填）：單一租戶特例覆寫（如 MIG `gpu.resourceName`、`extraEnv`、`podAnnotations`、`ingress.annotations`、`probes`），自動受 `values.schema.json` 與 `verify-deploy.sh` 驗證。
  - `fleet/tenants.csv`（11 欄，向下相容 10 欄）：
    ```csv
    user,team,gpu_count,cpu_req,cpu_lim,mem_req,mem_lim,nas_gi,udp_port,selkies_mode,containers_gi
    alice,robot-team-a,1,2,8,8Gi,24Gi,40,59001,webrtc,60
    eve,robot-team-c,1,2,8,8Gi,24Gi,60,59003,webrtc,80
    ```
    - `containers_gi`（選填，留空自動繼承團隊預設 `60Gi`）：同時控制 **`robot-local-path` PVC 容量**與 **`emptyDir` 模式下的 `sizeLimit`**，受團隊 `LimitRange`（上限 `200Gi`）與 `ResourceQuota` 保護。

---

## 2. 內網 Registry 說明（Harbor vs. 本機 `registry:2`）

- 生產環境建議使用**獨立的 Harbor（或單一中央 `registry:2`）**，**不需要**每台 GPU 節點各自架設一座 `registry.internal:5000`。
- Harbor 儲存的是容器映像檔層（OCI blobs），僅在 `pull` / `push` 時透過 HTTP(S) 存取，**不會**將租戶的 Podman `graphroot` 掛載在 NFS 上，因此**不違反**「嚴禁將 `containers` 掛在 NFS」的規範。
- 租戶叢集端透過 `ConfigMap/robot-registries-conf` 將 `docker.io`、`ghcr.io`、`quay.io`、`nvcr.io` 統一導向內網 Registry。

---

## 3. GPU 節點一次性初始化（僅限 4 台專用 GPU 節點）

```bash
# 檢視模式（零副作用）
./scripts/init-gpu-node.sh --check

# 套用 sysctl、安裝 seccomp profile 至 /var/lib/kubelet/seccomp/podman-rootless-seccomp.json、設定 containerd 內網 registry
sudo ./scripts/init-gpu-node.sh \
  --install-seccomp \
  --registry registry.internal:5000 \
  --insecure-registry
```

> 若生產環境 Harbor 使用正式 TLS 憑證，請省略 `--insecure-registry`。

---

## 4. 儲存模式選擇（預設 `robot-local-path` PVC vs. Legacy `emptyDir`）

| 模式 | 參數 | Pod 重啟後 `localhost/robot-curobo` 等映像 | 叢集管理員一次性元件 |
|---|---|---|---|
| **預設：本地 NVMe PVC** | `--containers-mode pvc` | **保留**（同 GPU 節點 `WaitForFirstConsumer` + `Retain`） | 需先套用 `infra/local-path-gpu/local-path-gpu-nodes.yaml` |
| **Legacy：`emptyDir`** | `--containers-mode emptyDir` | **清空**（需重拉或重載） | 免安裝額外元件 |

安裝 `robot-local-path`（僅 PVC 模式需要）：

```bash
kubectl apply -f infra/local-path-gpu/local-path-gpu-nodes.yaml
kubectl -n robot-local-path rollout status deploy/local-path-provisioner --timeout=120s
```

### 選配共用 Isaac Sim 6.2 ROX PVC（`/opt/isaac-sim`）

在 `fleet/teams.yaml` 將 `defaults.storage.isaacSim.enabled` 改為 `true` 後執行 `./scripts/fleet-ctl.sh render`，即可為每個團隊自動產生 `isaac-sim-rox` PVC 並唯讀掛載至租戶 Pod 的 `/opt/isaac-sim`。

---

## 5. 單一入口 RDP 閘道（`infra/rdp-router` HA）

`infra/rdp-router/rdp-router.yaml` 預設配置 **`replicas: 2`、`topologySpreadConstraints` 與 `PodDisruptionBudget (minAvailable: 1)`**，全叢集只需暴露 **1 個 TCP `:3389`**，靠 RDP X.224 `Load balance info` 自動分流至對應租戶 Pod。

```bash
# 先渲染產生 infra/rdp-router/routes-configmap.yaml
./scripts/fleet-ctl.sh render
kubectl apply -f infra/rdp-router/rdp-router.yaml
kubectl apply -f infra/rdp-router/routes-configmap.yaml
kubectl -n robot-rdp-gateway rollout status deploy/rdp-router --timeout=120s
```

並於 `ingress-nginx` 的 `tcp-services` ConfigMap 將 `3389` 導向 `robot-rdp-gateway/rdp-router:3389`。

---

## 6. 渲染、驗證、建置 Secret 與部署

```bash
# 1) 依 fleet/{teams.yaml,tenants.csv} 渲染 deploy/、rdp-router routes 與 infra/ 映像同步
./scripts/fleet-ctl.sh render

# 2) CI 靜態閘門（helm lint、零 RBAC/Cluster-Scoped、NetworkPolicy 鎖定、配額與 Air-Gap）
./scripts/fleet-ctl.sh verify

# 3) 為尚未建立 Secret 的租戶批次產生隨機密碼（永不覆蓋既有 Secret；CSV 輸出至 repo 外且權限 0600）
./scripts/fleet-ctl.sh bootstrap-secrets --create-namespaces --output /tmp/robot-tenant-credentials.csv

# 4) 產出雙擊即用的 .rdp / .remmina 設定檔供發放給租戶
./scripts/fleet-ctl.sh export-rdp-profiles --host rdp.robot.internal --out-dir /tmp/robot-rdp-profiles

# 5) 套用各團隊平台與租戶 manifest
for d in deploy/00-*; do
  kubectl apply -f "$d/"
done
```

相關文件：[03-tenant-user-guide.md](03-tenant-user-guide.md) | [04-security-and-images.md](04-security-and-images.md) | [05-ops-and-troubleshooting.md](05-ops-and-troubleshooting.md) | [06-resource-tuning-and-monitoring.md](06-resource-tuning-and-monitoring.md)
