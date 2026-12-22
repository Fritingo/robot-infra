# 05. Day-2 維運與故障排除

---

## 1. 統一維運 CLI（`scripts/fleet-ctl.sh`）

| 指令 | 用途 |
|---|---|
| `./scripts/fleet-ctl.sh render` | 依 `fleet/{teams.yaml,tenants.csv}` 渲染 `deploy/`、`infra/rdp-router/routes-configmap.yaml` 並同步 `infra/` 映像版本 |
| `./scripts/fleet-ctl.sh verify` | 執行 `helm lint` 與 `scripts/verify-deploy.sh` 靜態安全閘門 |
| `./scripts/fleet-ctl.sh status` | 彙整 5 個團隊 Namespace 的 Pod Ready、PVC Bound 與 GPU 請求總覽 |
| `./scripts/fleet-ctl.sh prune` | 比對 `tenants.csv` 列出／清理（加 `--apply`）已移除租戶的孤兒 `Deployment/Service/Ingress`（預設 dry-run，**永不刪除 PVC / Secret**） |
| `./scripts/fleet-ctl.sh reset-local-pvc --user <user> --team <ns> [--apply]` | GPU 節點故障切換：僅刪除 `<user>-containers` 本地 PVC 並重啟 Pod（**永不動 NAS `<user>-home`**，預設 dry-run） |
| `./scripts/fleet-ctl.sh bootstrap-secrets` | 批次補齊遺失的 `<user>-auth` Secret（永不覆蓋既有 Secret） |
| `./scripts/fleet-ctl.sh export-rdp-profiles` | 依 `tenants.csv` 產出 `<user>.rdp` 與 `<user>.remmina` 設定檔 |
| `./scripts/fleet-ctl.sh dev-bootstrap` / `dev-teardown` | 單機開發環境建立/清理 `nas-nfs` `hostPath` PVs |

---

## 2. CI 自動化驗證與監控

- **GitHub Actions CI**（`.github/workflows/ci.yml`）：自動執行 `bash -n`、`helm lint`、`./scripts/test-charts.sh`（13 項正向/負向與 `values.schema.json` 測試）、`render-fleet.sh` diff 檢查、`verify-deploy.sh`（PVC 與 `emptyDir` 雙模式）與 `infra/rdp-router` 的 `go test`。
- **唯讀監控**（免裝新 Operator）：
  - `monitoring/prometheus-alerts.yaml`：GPU 長期閒置、NAS PVC > 85%、`emptyDir` > 85%、`/var/lib/kubelet` > 80%、OOMKilled 告警。
  - `monitoring/grafana-gpu-fleet.json`：GPU 閒置排行、VRAM、PVC 水位與節點負載分佈。
- **執行期 Smoke Test**：
  - `./scripts/smoke-test-tenant.sh`：驗證桌面、SSH、XRDP、FastDDS 與 `mig-podman`。
  - `./scripts/test-pvc-recovery.sh -n <ns> -d <user>`：驗證 Pod 強制刪除重啟後的 NAS、`robot-local-path` PVC 與 SSH Host Key 持久化。

---

## 3. 常見故障排除速查

| 症狀 | 原因 | 解法 |
|---|---|---|
| `http: server gave HTTP response to HTTPS client` | Docker / `containerd` 預設用 HTTPS 存取 HTTP-only 內網 Registry | 執行 `sudo ./scripts/init-gpu-node.sh --registry registry.internal:5000 --insecure-registry` 並重啟 `containerd` / `docker` |
| `CreateContainerError`（找不到 seccomp profile） | kubelet 尋找 `/var/lib/kubelet/seccomp/podman-rootless-seccomp.json` | 執行 `sudo ./scripts/init-gpu-node.sh --install-seccomp` |
| `local-path-provisioner` helper 報 `Illegal option -a` | `v0.0.39` 傳入 `-a` 參數 | 確認使用新版 `infra/local-path-gpu/local-path-gpu-nodes.yaml`（已改為 POSIX `while [ $# -gt 0 ]` 解析） |
| `local-path-provisioner` 或 `nvidia-device-plugin` 一直 Pending | CNI 未安裝或節點為 `NotReady` / 缺乏 GPU runtime | 確認 Calico Ready，並執行 `sudo nvidia-ctk runtime configure --runtime=containerd --set-as-default && sudo systemctl restart containerd` |
| Remmina 輸入 `http://.../rdp` 或搜尋列直連失敗 | Remmina 搜尋列不支援 URL 與 `Load balance info` | 點左上角 **`+`** 新增設定檔（或匯入 `fleet-ctl.sh export-rdp-profiles` 產出的 `.remmina`），Server 填 `rdp.robot.internal`，`Load balance info` 填 `<user>` |
| 租戶 `containers` 空間接近上限 | 舊映像或 build cache 累積 | 租戶內執行 `podman-prune-safe`；若長期需要更大空間，調整 `fleet/tenants.csv` 該使用者的 `containers_gi` |

## 4. GPU 節點故障搬遷 SOP（`robot-local-path` 本地 PVC 切換）

預設模式下，`<user>-containers` PVC 使用 `robot-local-path`（`WaitForFirstConsumer` + `nodeAffinity` + `Retain`）綁定在特定 GPU 節點的本地 NVMe。若該 GPU 節點硬體故障：

- **個人 NAS `/home/dev`（`<user>-home`）完全安全**，程式碼、Git、`.ssh/host_keys` 與 cuRobo/Warp JIT 快取均不受影響。
- 租戶 Pod 換到其他健康節點時會因舊 `<user>-containers` PVC 黏在壞節點而卡 `Pending`。
- **單一租戶快速恢復**：
  ```bash
  # 先預覽（預設 dry-run，內建防呆拒絕任何包含 nfs 的 PVC）
  ./scripts/fleet-ctl.sh reset-local-pvc --user alice --team robot-team-a

  # 確認無誤後執行搬遷（僅刪除 alice-containers，重套 manifest 並重啟 Pod）
  ./scripts/fleet-ctl.sh reset-local-pvc --user alice --team robot-team-a --apply
  ```
- **批次搬遷**：先對故障節點 `kubectl cordon <dead-node>`，再對該節點上受影響的租戶逐一執行 `reset-local-pvc --apply`，讓新 PVC 在健康 GPU 節點自動建立。

歷史驗證與修正紀錄請參閱 `doc/archive/`。個別資源調整與監控告警詳見 [06-resource-tuning-and-monitoring.md](06-resource-tuning-and-monitoring.md)。
