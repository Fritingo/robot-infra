# 多租戶 Compose 指南與維運 Runbook

本文件說明在 `robot-infra` 多租戶 Kubernetes GPU 環境中使用 Rootless `docker compose` 的規範、3 項強制 Smoke Test Gates 執行方式、常見故障排除，以及叢集前置條件。

---

## 1. 租戶 `docker compose` 使用規範

在 Rootless Podman (`docker` 相容介面) 環境下執行 `docker compose` 時，請遵守以下規則：

### 1.1 僅綁定高埠號 (`>= 1024`)
- 非特權使用者無法綁定 `< 1024` 的低埠號（例如 `80`、`443`）。
- 請將對外埠號對應至 `1024` 以上（例如 `"18080:80"`），並避開系統保留埠：`8080`（Selkies）、`2222`/`2223`（SSH / WS）、`3389`/`3390`（XRDP / WS）。

### 1.2 Bind-mount 權限與 Named Volumes
- 內層容器預設以 `ubuntu`（UID `1000`）的 User Namespace 執行。
- **Bind-mount**：掛載宿主管線目錄（如 `./www:/www:rw`）時，確保目錄由 UID `1000` 擁有，否則容器內寫入會遇到 `Permission denied`。
- **Named Volumes**：資料庫或持久化狀態建議使用 Named Volumes（如 `volumes: [app-data:/data]`），由 Rootless Podman 自動管理子 UID 映射。

### 1.3 安全清理映像與容器 (`podman-prune-safe`)
- 切勿直接執行 `docker system prune -a --volumes` 以免誤刪持久化資料。
- 建議定期執行 `podman-prune-safe`（或 `docker container prune -f && docker image prune -f`）僅清理已停止的容器與懸空映像。

### 1.4 共享 GPU 與 ROS 2 FastDDS 通訊
- **GPU 穿透**：在 `compose.yaml` 中透過 `deploy.resources.reservations.devices`（或 `docker run --gpus all`）將外層 Pod 分配到的 GPU 傳遞給內層容器。
- **ROS 2 FastDDS**：若內層容器需與外層桌面（如 RViz2、Isaac Sim、Blender）進行 ROS 2 節點通訊，請設定 `network_mode: host` 並維持相同的 `ROS_DOMAIN_ID` 與 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp`。

---

## 2. 執行 3 項強制 Smoke Test Gates

在租戶 Pod 內執行 [`scripts/smoke-test-tenant.sh`](../scripts/smoke-test-tenant.sh) 即可一次驗證所有必要項目（任一 Gate 失敗將回傳非零退出碼）：

```bash
./scripts/smoke-test-tenant.sh
```

### 常用參數與環境變數
- `--cpu-only`：跳過 Gate A GPU 檢查（或當 `NVIDIA_VISIBLE_DEVICES=void` 時自動跳過）。
- `--no-rootless`：跳過 Rootless Podman / `docker compose` 相關檢查。
- `--check-netpol`：額外驗證 Cloud Metadata 端點 (`169.254.169.254`) 是否已被 `NetworkPolicy` 阻擋。
- `SMOKE_GPU_IMAGE`：覆寫 Gate A 內層 GPU 測試映像（預設 `ubuntu:24.04`）。
- `SMOKE_COMPOSE_IMAGE`：覆寫 Gate C `docker compose` 測試映像（預設 `alpine:3.20`）。

### 三項 Gate 檢查內容摘要
1. **Gate A — GPU & Hardware Acceleration**：外層 `nvidia-smi`、Vulkan/NVIDIA ICD 偵測、內層 `docker run --rm --gpus all <image> nvidia-smi`。
2. **Gate B — Remote Desktop, Supervision & Ownership**：`supervisorctl` 各服務（`selkies`、`sshd`、`ssh-ws`、`xrdp-sesman`、`xrdp`、`rdp-ws`、`podman`）為 `RUNNING`；監聽埠 `8080/2222/2223/3389/3390`；Selkies `/api/health` 回傳 `200`；`/dev/shm` 為 `tmpfs`；`${HOME}`、`/home/ubuntu/.local`、`/home/ubuntu/.local/share/containers`、`/run/user/$(id -u)` 皆為 UID `1000`。
3. **Gate C — Rootless `docker compose` & Security**：`DOCKER_HOST` 與 socket 存在、`docker info` 與 `docker compose version` 正常、`alpine` HTTP 服務於 `18080`（`network_mode: host`）啟動並驗證 bind-mount 讀寫、DNS 解析、Seccomp 阻擋 `SYS_bpf` / `SYS_keyctl`（回傳 `EPERM`）。

---

## 3. 故障排除 Runbook

### 3.1 `podman.sock` / `DOCKER_HOST` / `unshare -U` 失敗
- **現象**：`Cannot connect to the Docker daemon at unix:///run/user/1000/podman/podman.sock` 或 `unshare: operation not permitted`。
- **排查**：
  1. 確認 `echo $DOCKER_HOST` 指向 `/run/user/1000/podman/podman.sock` 且該 socket 存在。
  2. 檢查 `supervisorctl -c /etc/supervisord.conf status podman` 是否為 `RUNNING`。
  3. 確認 Pod 的 Seccomp / AppArmor 設定允許 `unshare(CLONE_NEWUSER)` 與 Rootless 所需權限。

### 3.2 GPU / MIG / EGL Context Loss
- **現象**：`nvidia-smi` 失敗、Vulkan/EGL 初始化錯誤或容器重啟後 GPU 遺失。
- **排查**：
  1. 確認 Pod `resources.requests/limits` 正確配置 `nvidia.com/gpu`（或 MIG 資源名稱）。
  2. 確認 `NVIDIA_DRIVER_CAPABILITIES=all` 已設定，且 `/usr/share/vulkan/icd.d/nvidia_icd.json` 存在。
  3. 若使用 MIG，確認外層與內層映像皆相容於該 MIG slice。

### 3.3 遙控桌面黑畫面 / `~/.local` `root:root` 陷阱
- **現象**：Selkies 或 XRDP 連線後黑畫面，或 `podman` / 桌面服務無法寫入 `~/.local`。
- **原因**：PVC 首次掛載時可能由 `root:root` 擁有，導致 UID `1000` 無法寫入 `/home/ubuntu/.local` 或 `/home/ubuntu/.local/share/containers`。
- **解法**：啟用 Helm chart 的 `rootlessDocker.ownershipInitContainer.enabled=true`，確保 Pod 啟動前將掛載目錄權限修正為 `1000:1000`。

### 3.4 `exceeded quota` 與單卡 GPU `RollingUpdate` 死鎖
- **現象**：Namespace 設有 `ResourceQuota`（例如限制 `requests.nvidia.com/gpu: 1`），執行 `helm upgrade` 時新 Pod 卡在 `Pending` 並報 `exceeded quota`。
- **原因**：預設 `RollingUpdate` 策略會先建立新 Pod 再刪除舊 Pod，導致短時間內需要 2 顆 GPU 而觸發 Quota 死鎖。
- **解法**：對單卡 GPU 租戶 Deployment 使用 `strategy.type: Recreate`，確保先終止舊 Pod 釋放 GPU 與 Quota 後再啟動新 Pod。

---

## 4. 叢集前置條件 (Cluster Prerequisites)

部署強化多租戶 GPU 環境前，Kubernetes 叢集需滿足以下條件：

1. **NVIDIA GPU Operator / Container Toolkit**：節點需安裝 NVIDIA 驅動與 Container Toolkit，並暴露 `nvidia.com/gpu`（或 MIG）資源。
2. **支援 `NetworkPolicy` 的 CNI**：需使用支援標準 Kubernetes `NetworkPolicy` 的 CNI（例如 Calico、Cilium），否則 egress/metadata 隔離規則不會生效。
3. **`/dev/net/tun` 裝置支援**：Rootless Podman 網路（slirp4netns / pasta）預設使用 `/dev/net/tun`；若節點環境不允許掛載，請在 Helm values 設定 `mountTun: false`。
4. **PodSecurity 與 Seccomp/AppArmor 節點設定**：Namespace 需配置適當的 `PodSecurity` 標籤，且節點需支援套用自訂 Seccomp profile（如 `podman-rootless-seccomp.json`）。
