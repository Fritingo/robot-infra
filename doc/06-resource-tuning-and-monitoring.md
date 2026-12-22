# 06. 個別資源調整與監控告警操作手冊

本文件整理 `robot-infra` **v3.0.0** 上線後的兩大日常維運工作：**Part A（調整個別租戶 / 團隊資源）**與**Part B（Prometheus / Grafana 唯讀監控與告警處置）**。

---

## Part A：調整個別資源完整 SOP

### 1. 單一租戶標準資源（`fleet/tenants.csv`）

所有租戶的標準資源配額皆由 `fleet/tenants.csv`（單一真實來源，11 欄）統一管理：

```csv
user,team,gpu_count,cpu_req,cpu_lim,mem_req,mem_lim,nas_gi,udp_port,selkies_mode,containers_gi
alice,robot-team-a,1,2,8,8Gi,24Gi,40,59001,webrtc,60
eve,robot-team-c,1,2,8,8Gi,24Gi,60,59003,webrtc,80
```

| 欄位 | 說明 |
| :--- | :--- |
| `cpu_req` / `cpu_lim` | CPU Request / Limit（例如 `2`、`8`） |
| `mem_req` / `mem_lim` | 記憶體 Request / Limit（例如 `8Gi`、`24Gi`） |
| `gpu_count` | 分配給該租戶的 GPU 數量（通常為 `1`） |
| `nas_gi` | 個人 NAS PVC（`<user>-home`）容量（Gi） |
| `containers_gi` | 本機 Podman 儲存（`<user>-containers` PVC 或 `emptyDir` `sizeLimit`）容量（Gi），留空則繼承團隊預設 `60Gi` |
| `selkies_mode` | `webrtc` 或 `websockets` |
| `udp_port` | WebRTC `udpMuxPort`（`59001–59100`，不可重複） |

**標準套用流程：**

```bash
# 1. 編輯 fleet/tenants.csv 修改目標使用者欄位
# 2. 重新渲染 deploy/ 與 rdp-router 路由表
./scripts/fleet-ctl.sh render

# 3. 靜態安全與配額驗證（必過）
./scripts/fleet-ctl.sh verify

# 4. 僅套用有變更的團隊或單一租戶檔
kubectl apply -f deploy/00-robot-team-a/10-alice.yaml
kubectl -n robot-team-a rollout status deploy/alice --timeout=180s
```

---

### 2. 單一租戶進階特例（`fleet/overrides/<user>.yaml`）

當個別租戶需要不屬於 `tenants.csv` 欄位的進階設定時，建立 `fleet/overrides/<user>.yaml`（自動受 `values.schema.json` 與 `verify-deploy.sh` 驗證）：

```yaml
# 範例：fleet/overrides/alice.yaml
gpu:
  resourceName: nvidia.com/mig-1g.5gb

extraEnv:
  - name: ROS_FASTDDS_PROFILE
    value: shm

scheduling:
  nodeSelector:
    kubernetes.io/hostname: gpu-node-02

probes:
  startup:
    failureThreshold: 36

ingress:
  annotations:
    nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
```

修改後執行 `./scripts/fleet-ctl.sh render && ./scripts/fleet-ctl.sh verify` 並重新 `kubectl apply`。

---

### 3. 單一團隊配額與預設（`fleet/teams.yaml`）

團隊層級的 `resourceQuota`、`limitRange`、`storage.isaacSim.enabled`、`registry.rolloutOnChange` 等預設定義在 `fleet/teams.yaml` 的 `defaults:`，可在個別團隊底下覆寫：

```yaml
teams:
  - name: robot-team-a
    resourceQuota:
      requests.nvidia.com/gpu: "24"
    storage:
      isaacSim:
        enabled: true
    registry:
      rolloutOnChange: true
```

套用方式：

```bash
./scripts/fleet-ctl.sh render && ./scripts/fleet-ctl.sh verify
kubectl apply -f deploy/00-robot-team-a/00-platform.yaml
```

---

### 4. 重要注意事項

- **PVC 僅能擴容、不可縮容**：無論是 `nas_gi`（`nas-nfs`）或 `containers_gi`（`robot-local-path`），縮減數字會被 Kubernetes 拒絕；擴容時亦須確認對應 StorageClass 已設定 `allowVolumeExpansion: true`。
- **`Recreate` 短暫中斷**：租戶 `Deployment` 採 `strategy.type: Recreate`（避免兩顆 Pod 同時搶同一顆 GPU 與 RWO PVC），套用資源變更時該租戶桌面與連線會有數秒至數十秒中斷。
- **移除離職租戶流程（保留資料不刪 PVC）**：
  1. 自 `fleet/tenants.csv` 移除該使用者列。
  2. 執行 `./scripts/fleet-ctl.sh render && ./scripts/fleet-ctl.sh verify`。
  3. 先乾跑確認孤兒物件：`./scripts/fleet-ctl.sh prune`
  4. 確認無誤後清理 `Deployment/Service/Ingress`：`./scripts/fleet-ctl.sh prune --apply`（**永不自動刪除 PVC 與 Secret**）。

---

## Part B：後續監控與告警完整操作手冊

本平台採**零 RBAC、唯讀監控**設計，直接整合叢集既有的 Prometheus、DCGM Exporter 與 Grafana。

### 1. 前置 Exporter 需求與 Prometheus Scrape 設定

所需 Exporter：
- **NVIDIA DCGM Exporter**：`DCGM_FI_DEV_GPU_UTIL`、`DCGM_FI_DEV_FB_USED`、`DCGM_FI_DEV_FB_FREE`
- **kubelet / cAdvisor**：`kubelet_volume_stats_*`、`container_fs_usage_bytes`
- **kube-state-metrics**：`kube_node_labels`、`kube_pod_container_status_*`、`kube_pod_container_resource_limits`
- **node-exporter**：`node_filesystem_avail_bytes`、`node_filesystem_size_bytes`、`node_uname_info`

> [!IMPORTANT]
> **DCGM Exporter 必須設定 `honor_labels: true`**，否則 Prometheus 會覆寫 exporter 輸出的 `namespace` 與 `pod` 標籤，導致所有依租戶篩選的 GPU 告警與 Grafana 面板失效。

```yaml
scrape_configs:
  - job_name: dcgm-exporter
    honor_labels: true
    kubernetes_sd_configs:
      - role: endpoints
    relabel_configs:
      - source_labels: [__meta_kubernetes_service_label_app]
        regex: nvidia-dcgm-exporter
        action: keep
```

---

### 2. 載入 `monitoring/prometheus-alerts.yaml` 與離線驗證

**離線驗證（使用 `promtool`）：**

```bash
docker run --rm -v "$(pwd)/monitoring:/monitoring:ro" --entrypoint promtool \
  prom/prometheus:latest check rules /monitoring/prometheus-alerts.yaml

docker run --rm -v "$(pwd)/monitoring:/monitoring:ro" --entrypoint promtool \
  prom/prometheus:latest test rules /monitoring/prometheus-alerts-test.yaml
```

**載入方式：**
1. **Standalone Prometheus**：將 `monitoring/prometheus-alerts.yaml` 加入 `prometheus.yml` 的 `rule_files:` 並 reload Prometheus。
2. **Prometheus Operator**：將檔案中的 `groups:` 區塊內嵌至 `PrometheusRule` CRD 的 `spec:` 下方並 `kubectl apply`。

---

### 3. 匯入 `monitoring/grafana-gpu-fleet.json` 與面板解讀

1. 登入 Grafana → **Dashboards → Import**。
2. 上傳 `monitoring/grafana-gpu-fleet.json`。
3. 綁定既有的 Prometheus 資料來源變數（`${datasource}`）。

儀表板共 4 列（11 個資料面板）：
- **GPU 閒置與利用率（Row 1）**：24h GPU 閒置排行榜（101）、閒置租戶數（102）、利用率趨勢（103）。
- **VRAM（Row 2）**：各租戶 VRAM 用量 `FB_USED`（201）與使用率百分比（202）。
- **儲存水位（Row 3）**：`*-home` 與 `*-containers` PVC 使用率（301）、GPU 節點 `/` + `/var/lib/kubelet` + `/var/lib/robot-local-path` 磁碟使用率（302）、`emptyDir` 使用率（303）。
- **節點分佈與健康（Row 4）**：各 GPU 節點租戶分佈（401）、團隊 Namespace 分佈（402）、`OOMKilled` 列表（403）、`Tenant Pod Restarts (1h)`（404）。

---

### 4. 逐條告警處置 Runbook

| Alert | Severity | 觸發條件 | 診斷指令與標準解法 |
| :--- | :---: | :--- | :--- |
| `RobotTenantGpuLongTermIdle` | `warning` | 24h 平均 GPU 利用率 `< 5%` 持續 `30m` | 至 Grafana 閒置排行確認租戶與節點，聯繫擁有者確認是否仍需 GPU；若需回收，依 Part A §4 移除租戶並 `prune --apply`。 |
| `RobotTenantNasPvcUsageHigh` | `warning` | `*-home` PVC 使用率 `> 85%` 持續 `15m` | 進 Pod 檢查 `du -sh /home/dev/* \| sort -h`，請開發者清理大型 build 產物，或調高 `fleet/tenants.csv` 的 `nas_gi`。 |
| `RobotTenantContainersPvcUsageHigh` | `warning` | `*-containers` PVC 使用率 `> 85%` 持續 `15m` | 執行 `kubectl -n <ns> exec deploy/<user> -- podman-prune-safe` 清理未使用映像與層；若長期不足，調高 `containers_gi`。 |
| `RobotTenantEmptyDirUsageHigh` | `warning` | `container_fs_usage_bytes` / 限額 `> 85%` 持續 `10m` | 檢查 `/home/dev/.cache` 與 `/tmp`（預設 PVC 模式 fallback 為 `18Gi`；若用 `--containers-mode emptyDir`，需將規則中的 fallback 調為 `78Gi`）。 |
| `RobotGpuNodeKubeletDiskUsageHigh` | `critical` | GPU 節點 `/`、`/var/lib/kubelet`、`/var/lib/robot-local-path` `> 80%` 持續 `10m` | 先查 `du -sh /var/lib/robot-local-path/*`，要求高用量租戶執行 `podman-prune-safe` 避免觸發 DiskPressure eviction。<br>**提醒**：本規則透過 `node_uname_info.nodename` 對應 `kube_node_labels` 的 `node`，若 OS hostname 與 K8s node name（或 FQDN）不一致，將不會匹配。 |
| `RobotTenantPodOOMKilled` | `critical` | `last_terminated_reason{reason="OOMKilled"} > 0` 且過去 **15 分鐘內 `restarts_total` 有增加**（避免歷史 OOM 永久誤報），持續 `1m` | 檢查 `kubectl -n <ns> describe pod <pod>`、Grafana Panel 404（`Tenant Pod Restarts (1h)`）、`/dev/shm`（4Gi）與 `/run/user/1000`（1Gi），必要時調高 `fleet/tenants.csv` 的 `mem_lim`。 |

---

### 5. 無監控環境的輕量巡檢

若叢集尚未部署 Prometheus / Grafana，可使用內建指令快速巡檢：

```bash
# 查看 5 個團隊 Namespace 的 Pod Ready、PVC Bound 與 GPU 請求總覽
./scripts/fleet-ctl.sh status

# 檢查是否有與 tenants.csv 不一致的孤兒租戶負載
./scripts/fleet-ctl.sh prune

# 檢查單一租戶 GPU 狀態與 VRAM
kubectl -n robot-team-a exec deploy/alice -- tenant-gpu-status
```

相關文件：[01-production-deploy.md](01-production-deploy.md) | [05-ops-and-troubleshooting.md](05-ops-and-troubleshooting.md)
