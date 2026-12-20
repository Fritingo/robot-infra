# Rootless Docker（Podman-in-Pod）安全性架構與稽核報告（v3.0）

本文件針對 `robot-infra` v3.0 在純內網（Air-Gap）、100 租戶規模 Kubernetes GPU 叢集中啟用 Rootless Docker（底層為 `mig-podman` + Podman Rootless）之整體安全性架構進行深度稽核，明確區分 **Pod 內部（Pod-scoped）** 與 **宿主節點（Host-node-scoped）** 的影響半徑（Blast Radius），並提供 v3.0 強化檢查清單。

---

## 1. 架構總覽（v3.0 Architecture Overview）

為了在無特權（`privileged: false`）、零 RBAC 的 Kubernetes Pod 內提供開發者原生 `docker` / `docker compose` 體驗，系統採用以下元件組合：

| 元件 / 設定 | 路徑 / 位置 | 核心設計與用途 |
| :--- | :--- | :--- |
| **固定帳號 `dev` (UID 1000)** | `/home/dev` | 取消動態改名，全叢集統一 `runAsUser: 1000`、`runAsGroup: 1000`、`fsGroup: 1000`、`fsGroupChangePolicy: OnRootMismatch`。 |
| **`mig-podman` 包裝器** | `/usr/local/bin/mig-podman`（`docker` symlink） | 攔截 `docker run` / `podman run`，預設注入 `--pid=host`、`--network=host`、X11（`/tmp/.X11-unix`）、GPU 裝置（`/dev/nvidia*`）、`--security-opt label=disable` 與 `--ulimit` 資源限制。 |
| **單一 UID 映射** | `/etc/subuid`（空）、`/etc/subgid`（空） | 避免在無特權 Pod 內依賴 `newuidmap` / `newgidmap`（需 `CAP_SYS_ADMIN`），僅映射單一 UID（1000 → 內層容器 UID 0）。 |
| **B3 `storage.conf`** | `config/storage.conf` → `/etc/containers/storage.conf` | 明確指定 `driver = "overlay"`、`runroot = "/run/user/1000/containers"`、`graphroot = "/home/dev/.local/share/containers/storage"`，並啟用 `ignore_chown_errors = "true"`。 |
| **`containers.conf`** | `/etc/containers/containers.conf` | 設定 `keyring = false`，避免呼叫被 Seccomp 阻擋的 `keyctl` / `add_key` / `request_key` syscall。 |
| **Seccomp 設定檔** | `charts/robot-workspace/files/podman-rootless-seccomp.json` | 採 `SCMP_ACT_ALLOW` 搭配 49 個高風險 kernel syscalls Denylist（阻擋 `bpf`、`io_uring_*`、`keyctl`、`ptrace`、`userfaultfd` 等）。 |
| **限縮 `sudoers`** | `/etc/sudoers.d/dev` | v3.0 移除 `NOPASSWD:ALL`，僅白名單化啟動與執行期腳本所需之極少數系統指令（`chpasswd`、`xrdp`、`xrdp-sesman`、`mkdir`、`chown`、`chmod`）。 |
| **動態 XRDP TLS 金鑰** | `/run/user/1000/xrdp/key.pem` (`0600`) | 映像檔不含靜態金鑰；每次 Pod 啟動動態產生於記憶體 `tmpfs`（`/run/user/1000`），重啟即換新。 |

---

## 2. 安全態勢與威脅矩陣（Pod-scoped vs. Host-node-scoped）

| 威脅情境 / 攻擊向量 | 影響半徑 | v3.0 防護機制 | 殘餘風險等級 |
| :--- | :--- | :--- | :--- |
| **Pod 內 UID 1000 提權** | **Pod-scoped** | `privileged: false`、`capabilities.drop: [ALL]`、僅 6 個最小 capabilities、限縮 `/etc/sudoers.d/dev`（無 `NOPASSWD:ALL`）、Seccomp 阻擋 49 syscalls | 低（無法取得宿主 root） |
| **巢狀容器逃逸至外層 Pod** | **Pod-scoped** | 外層 Pod 具獨立 PID/Network Namespace，且每位開發者專屬單一 Pod 與個人 PVC | 低（限單一租戶 Pod） |
| **存取 K8s API / 跨租戶 RBAC 濫用** | **Cluster-scoped（已完全阻斷）** | `automountServiceAccountToken: false` + 零 Cluster-Scoped + 零 RBAC（無 `ServiceAccount`/`Role`/`ClusterRole`） | **無** |
| **跨租戶橫向網路滲透或誤傷他業務** | **Namespace / Cluster-scoped（已阻斷）** | 團隊 `NetworkPolicy` 將 `podSelector` 硬鎖於 `part-of: robot-infra` + `component: tenant`（嚴禁 `{}`），禁止橫向租戶互訪，預設阻斷公網 Egress | **無** |
| **透過 `/dev/net/tun` `hostPath` 攻擊** | **Host-node-scoped** | 預設 `mountTun: false`（完全不掛載宿主 `/dev/net/tun`） | **無** |
| **透過 `appArmorProfile: Unconfined` + `userns` 觸發 Kernel CVE** | **Host-node-scoped** | Seccomp 封鎖 `io_uring_*`、`bpf`、`userfaultfd`、`keyctl`；Ubuntu 24.04+ 節點安裝自訂 `Localhost/podman-rootless` AppArmor Profile | 低～中（搭配定期節點核心修補） |
| **映像檔靜態金鑰外洩（XRDP / SSH）** | **Fleet-scoped（已消除）** | XRDP 金鑰啟動動態生成於 `/run/user/1000/xrdp/key.pem` (`0600`)；SSH Host Keys 各自持久化於個人 PVC `/home/dev/.ssh/host_keys` | **無** |
| **Fork bomb / 磁碟灌爆導致 GPU 節點失穩** | **Host-node-scoped** | `--ulimit core=0 --ulimit nofile=65536 --ulimit nproc=2048` + 本機容器儲存配額（預設 `robot-local-path` PVC `60Gi` + `emptyDir` `sizeLimit` `10Gi`/`8Gi`，或舊版 `emptyDir` `60Gi`/`10Gi`/`8Gi`）+ `ResourceQuota` + Prometheus >80%/85% 告警 | 低 |

---

## 3. 深度控制項說明

### 3.1 `privileged: false` + 6 個最小 Capabilities + 限縮 `sudoers`
- 外層 Pod 先丟棄所有 Capabilities（`drop: [ALL]`），僅保留 `SETUID`、`SETGID`、`CHOWN`、`DAC_OVERRIDE`、`FOWNER`、`AUDIT_WRITE` 6 項，完全不含 `CAP_SYS_ADMIN`、`CAP_NET_ADMIN`、`CAP_SYS_PTRACE`。
- v3.0 移除了舊版 `NOPASSWD:ALL`，將 `/etc/sudoers.d/dev` 限縮為僅允許啟動/權限修復所需之明確二進位路徑，降低 Pod 內任意提權風險。

### 3.2 `podman-rootless-seccomp.json` 與自訂 AppArmor Profile (`podman-rootless`)
- `charts/robot-workspace/files/podman-rootless-seccomp.json` 允許 Rootless Podman 建立 User Namespace 所需的 `unshare` / `clone(CLONE_NEWUSER)`，同時明確 Denylist 49 個高風險核心 syscall（含 `adjtimex`、`bpf`、`io_uring_*`、`kexec_load`、`keyctl`、`perf_event_open`、`ptrace`、`reboot`、`syslog`、`userfaultfd`、`vhangup`）。
- 在 Ubuntu 24.04+ GPU 節點上，建議安裝最小權限自訂 AppArmor Profile（取代 `Unconfined`）：
  ```bash
  sudo ./security/apparmor/install-apparmor-profile.sh
  ```
  該 Profile 開放 `userns` 同時拒絕 `/proc/kcore`、`/sys/firmware/**`、`/sys/kernel/security/**`、`/boot/**` 與 `umount /`。

### 3.3 零 Cluster-Scoped、零 RBAC 與零干擾 `NetworkPolicy`
- v3.0 移除了所有需權限的自動化元件（包括舊版自動回收 CronJob 與 RBAC）；所有監控均為唯讀 Prometheus 查詢與 Grafana 儀表板。
- 若啟用預設的 `robot-local-path` 本機 NVMe PVC 模式，叢集管理員會**獨立於 `deploy/` 與 `charts/` 之外**一次性套用 `infra/local-path-gpu/local-path-gpu-nodes.yaml`（專屬於 `robot-local-path` Namespace 與 `workload=robot-gpu` 節點，具獨立 RBAC 命名與 `is-default-class: "false"`）；若採 `--containers-mode emptyDir` 則完全無須安裝此元件。
- 每次產出 `deploy/` 後，`scripts/verify-deploy.sh` 強制驗證：
  1. 0 個 Cluster-Scoped、RBAC 或 `DaemonSet` 物件。
  2. 所有 `NetworkPolicy` 皆鎖定 `app.kubernetes.io/part-of: robot-infra` 與 `app.kubernetes.io/component: tenant`（絕不出現 `podSelector: {}`）。
  3. 所有 Deployment 皆具備 `automountServiceAccountToken: false`，且 `/home/dev/.local/share/containers` 嚴禁掛載任何 NFS StorageClass。

### 3.4 純 Air-Gap Registry 與 ROX 共享儲存安全模型
- 團隊共用 `ConfigMap/robot-registries-conf` 唯讀掛載至 `/etc/containers/registries.conf`，將所有主流公開 Registry 轉導至內部 Registry，搭配 `NetworkPolicy` 阻斷公網 Egress，杜絕未授權外部映像流入。
- `/opt/isaac-assets` 與 `/opt/robot-skills` 以 `ReadOnlyMany` (ROX) 與 `readOnly: true` 掛載，避免單一租戶竄改共享資產污染其他開發者。

### 3.5 巢狀容器共享範圍與 `--ulimit`
- `mig-podman` 傳遞的 `--pid=host` 與 `--network=host` 僅指向**外層租戶 Pod 的 Namespace**，絕非宿主 GPU 節點（Pod 不使用 `hostPID` 或 `hostNetwork`）。
- 執行不受信任映像時可關閉 X11 與 GPU 分享：
  ```bash
  MIG_PODMAN_NO_X11=1 MIG_PODMAN_NO_GPU=1 docker run --rm <image>
  ```
- 內建 `--ulimit core=0 --ulimit nofile=65536 --ulimit nproc=2048` 防止 core dump 佔滿儲存與 Fork Bomb。

---

## 4. 生產環境強化檢查清單（v3.0）

- [ ] **CI 閘道必過**：每次修改 `fleet/{teams.yaml,tenants.csv}` 後執行 `./scripts/render-fleet.sh && ./scripts/verify-deploy.sh`，確認 8 大檢核全數通過。
- [ ] **僅於 4 台專用 GPU 節點初始化**：確認 `scripts/init-gpu-node.sh` 與 `podman-rootless-seccomp.json`、`install-apparmor-profile.sh` 僅部署於 `workload=robot-gpu` 節點。
- [ ] **維持 `/dev/net/tun` 關閉**：確認 `mountTun: false` 未開啟。
- [ ] **驗證動態金鑰與 Seccomp**：執行 `scripts/smoke-test-tenant.sh` 確認 `/run/user/1000/xrdp/key.pem` 為 `0600`、Seccomp 阻擋 `SYS_bpf` / `SYS_keyctl`（`EPERM`）、無 ServiceAccount Token。
- [ ] **建置可重現與供應鏈校验**：`Dockerfile` 鎖定明確 Go 版本與模組版本（無 `:latest`/`@latest`），並驗證 `websocat` 與 `yq` SHA256 校驗碼。

---

## 5. 歷史映像檔 CVE 掃描基準參考（Trivy + Grype）

`robot-infra` 映像檔持續維持建置階段升級 Ruby `zlib` / `erb`、多階段固定版本 Go 建置 `docker-compose`（升級 `golang.org/x/crypto`、`x/net`、`otel`）與 `npm` 修補，將 Fixable CRITICAL 維持為 **0**（v3.0 僅保留純 X11/XFCE4 桌面堆疊並移除靜態建置期 XRDP 金鑰以進一步縮小攻擊面）。
