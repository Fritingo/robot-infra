# Rootless Docker（Podman-in-Pod）安全性架構與稽核報告

本文件針對 `robot-infra` 在 Kubernetes Pod（含 NVIDIA MIG 切分環境）中啟用 Rootless Docker（底層為 `mig-podman` + Podman Rootless）之整體安全性架構進行深度稽核，明確區分 **Pod 內部（Pod-scoped）** 與 **宿主節點（Host-node-scoped）** 的影響半徑（Blast Radius），並提供生產環境強化（Hardening）檢查清單與具體設定範例。

---

## 1. 架構總覽（Architecture Overview）

為了在無特權（`privileged: false`）的 Kubernetes Pod 內提供開發者接近原生的 `docker` CLI 體驗，系統採用以下元件組合：

| 元件 / 設定 | 路徑 / 位置 | 核心設計與用途 |
| :--- | :--- | :--- |
| **`mig-podman` 包裝器** | `/usr/local/bin/mig-podman`（`docker` symlink） | 攔截 `docker run` / `podman run`，預設注入 `--pid=host`、`--network=host`、X11（`/tmp/.X11-unix`）、GPU 裝置（`/dev/nvidia*` 與 `NVIDIA_VISIBLE_DEVICES`）、`--security-opt label=disable` 與 `--ulimit` 資源限制。 |
| **單一 UID 映射** | `/etc/subuid`（空）、`/etc/subgid`（空） | 避免在無特權 Pod 內依賴 `newuidmap` / `newgidmap`（需額外 setuid 或 `CAP_SETUID` 於宿主 userns），僅映射單一 UID（1000 → 容器內 UID 0）。 |
| **`storage.conf`** | `/etc/containers/storage.conf` | 設定 `ignore_chown_errors = "true"`（搭配 `overlay`），解決單一 UID 映射下多層映像檔 `chown` 失敗問題。 |
| **`containers.conf`** | `/etc/containers/containers.conf` | 設定 `keyring = false`，避免在受限容器環境中呼叫被 seccomp 阻擋的 `keyctl` / `add_key` / `request_key` syscall。 |
| **Seccomp 設定檔** | `charts/robot-infra/files/podman-rootless-seccomp.json` | 透過 Helm `ConfigMap` 掛載或節點本機載入，採 `SCMP_ACT_ALLOW` 預設允許並封鎖 49 個高風險 kernel syscalls。 |
| **Helm `rootlessDocker` 開關** | `charts/robot-infra/values.yaml` | 預設 `rootlessDocker.enabled: false`（使用 `RuntimeDefault` seccomp）。僅在需要 Pod 內執行容器時才顯式開啟。 |

---

## 2. 安全態勢與威脅矩陣（Pod-scoped vs. Host-node-scoped）

在多租戶或開發者共用的 Kubernetes 叢集中，必須嚴格區分攻擊面是侷限於「單一使用者的 Pod 內」還是可能「波及宿主節點（Host Node）或其他租戶」。

| 威脅情境 / 攻擊向量 | 影響半徑 | 現行防護機制 | 殘餘風險等級 |
| :--- | :--- | :--- | :--- |
| **Pod 內普通使用者（UID 1000）提權至 Pod 內 UID 0** | **Pod-scoped** | `privileged: false`、`capabilities.drop: [ALL]`、僅保留 6 個最小 capabilities、seccomp 阻擋 49 個 syscalls、User Namespace 隔離 | 低（僅限 Pod 內，無法取得宿主 root） |
| **巢狀容器逃逸至外層 Pod（`--pid=host` / `--network=host`）** | **Pod-scoped** | Pod 本身有獨立 PID/Network Namespace，外層 Pod 僅為該單一使用者所有 | 低（屬同租戶單一 Pod 範圍，不影響其他使用者） |
| **透過 K8s ServiceAccount Token 存取叢集 API** | **Cluster-scoped（已阻斷）** | `automountServiceAccountToken: false`（外層 Pod 與巢狀容器皆無 Token） | **無**（已完全阻斷） |
| **透過 `/dev/net/tun` `hostPath` 進行網路層攻擊** | **Host-node-scoped** | 僅在需要 slirp4netns / pasta 橋接網路時掛載；預設 `--network=host` 可設 `rootlessDocker.mountTun: false` 完全移除 | 低～中（建議關閉 `mountTun`） |
| **透過 `appArmorProfile: Unconfined` + `userns` 觸發 Kernel CVE** | **Host-node-scoped** | Seccomp 封鎖 `io_uring_*`、`bpf`、`userfaultfd`、`keyctl` 等常見提權 syscall；建議改用自訂 AppArmor profile | 中（依賴 Kernel 修補與 Seccomp） |
| **透過 GPU 裝置（`/dev/nvidia*`）或 X11 進行側通道 / DoS** | **Pod-scoped / GPU-slice-scoped** | MIG 硬體切分隔離 GPU 記憶體與算力；可透過 `MIG_PODMAN_NO_X11=1` / `MIG_PODMAN_NO_GPU=1` 關閉 | 低 |
| **Fork bomb / FD 耗盡導致宿主節點不穩定** | **Pod-scoped / Host-node-scoped** | `--ulimit core=0 --ulimit nofile=65536 --ulimit nproc=2048` + Pod `resources.limits` | 低 |

---

## 3. 深度控制項稽核與殘餘風險分析

### 3.1 `privileged: false` + `capabilities.drop: [ALL]` + 6 個最小 Capabilities
外層 Pod 嚴格禁止 `privileged: true`，並先丟棄所有 Linux Capabilities（`drop: [ALL]`），僅授予 Rootless Podman 與 `sudo` 運作所需的 6 個最小 Capabilities：
- `SETUID`、`SETGID`：切換使用者與群組識別碼。
- `CHOWN`、`DAC_OVERRIDE`、`FOWNER`：處理容器映像檔解壓與檔案權限（配合 `ignore_chown_errors`）。
- `AUDIT_WRITE`：`sudo` 寫入稽核日誌所需。

**殘餘風險**：缺少 `CAP_SYS_ADMIN`、`CAP_NET_ADMIN`、`CAP_SYS_PTRACE` 等高危權限，即使在 Pod 內取得 UID 0，也無法掛載宿主檔案系統或修改宿主網路介面。

### 3.2 `allowPrivilegeEscalation: true` 與 `sudo-root`（`#1000 ALL=(ALL) NOPASSWD:ALL`）
為了讓 Podman 建立 User Namespace 並允許開發者在開發環境中安裝套件，容器內設定了 `allowPrivilegeEscalation: true` 與免密碼 `sudo`。
- **風險分析**：容器內 UID 1000 可隨時透過 `sudo` 成為該 Pod 內的 UID 0。
- **邊界控制**：該 UID 0 仍受到外層 Pod 的 **6 個 Capabilities 上限**、**Seccomp 設定檔** 以及 **Kubernetes Pod Namespace** 的嚴格限制，無法突破至宿主節點（Host Node）。
- **強化建議**：若生產環境不需要開發者在容器內執行 `apt install` 或 `sudo`，應移除 `/etc/sudoers.d/` 設定，並評估是否可改以 `allowPrivilegeEscalation: false` 運作。

### 3.3 `podman-rootless-seccomp.json`（Denylist）vs. `RuntimeDefault`（Allowlist）
- **架構權衡**：Kubernetes 預設的 `RuntimeDefault` 採 Allowlist（預設拒絕，僅允許白名單），會阻擋 Rootless Podman 建立 User Namespace 所需的 `unshare`、`clone`（含 `CLONE_NEWUSER`）、`mount`（於 userns 內）等操作。因此 `podman-rootless-seccomp.json` 採用 `SCMP_ACT_ALLOW` 搭配 **49 個高風險 syscall 的 Denylist**（包含 `adjtimex`、`bpf`、`io_uring_enter/register/setup`、`kexec_load`、`keyctl`、`perf_event_open`、`ptrace`、`reboot`、`syslog`、`userfaultfd`、`vhangup` 等）。
- **預設關閉原則**：正因 Denylist 的攻擊面大於 Allowlist，Helm Chart 中 `rootlessDocker.enabled` 預設為 `false`，確保不需要 Pod 內建置/執行容器的 Pod 維持使用更嚴格的 `RuntimeDefault`。

### 3.4 `appArmorProfile: Unconfined`（Ubuntu 24.04+ `userns` 限制）
Ubuntu 24.04+ 預設啟用 `kernel.apparmor_restrict_unprivileged_userns=1`，會阻擋未受信任程序建立 Unprivileged User Namespace。為讓 Rootless Podman 運作，Helm 預設在開啟 `rootlessDocker` 時設定 `appArmorProfile.type: Unconfined`。
- **殘餘風險**：`Unconfined` 移除了 AppArmor 對該 Pod 的強制存取控制（MAC），擴大 Kernel `userns` 相關 CVE 的暴露面。
- **強化方案（自訂 AppArmor Profile）**：建議在宿主節點載入僅開放 `userns` 的自訂 AppArmor Profile（例如 `podman-rootless`），並在 Helm 中改用 `Localhost`：

```apparmor
# /etc/apparmor.d/podman-rootless
abi <abi/4.0>,
include <tunables/global>

profile podman-rootless flags=(attach_disconnected,mediate_deleted) {
  include <abstractions/base>

  # 僅允許建立 user namespace，其餘維持受限
  userns,

  # 允許網路、檔案與程序執行（依實際需求進一步收斂）
  network,
  capability,
  file,
  mount,
  umount,
  pivot_root,
  ptrace peer=@{profile_name},
  signal peer=@{profile_name},
}
```

### 3.5 巢狀容器共享範圍（`--pid=host`、`--network=host`、X11 與 GPU）
- **`--pid=host` 與 `--network=host`**：在 `mig-podman` 中傳給內層容器的 `--pid=host` 與 `--network=host`，其「host」指的是**外層 Kubernetes Pod 的 Namespace**，**而非宿主節點（Host Node）**。外層 Pod 本身並未設定 `hostPID: true` 或 `hostNetwork: true`。
- **X11 與 GPU 暴露**：預設掛載 `/tmp/.X11-unix` 與 `/dev/nvidia*`。若巢狀容器執行不受信任的程式碼，可透過環境變數關閉：
  - `MIG_PODMAN_NO_X11=1`：停用 X11 socket 掛載。
  - `MIG_PODMAN_NO_GPU=1`：停用 GPU 裝置與 NVIDIA 環境變數注入。

### 3.6 `/dev/net/tun` `hostPath` 掛載
當 `rootlessDocker.enabled: true` 且 `rootlessDocker.mountTun: true` 時，Pod 會透過 `hostPath` 掛載宿主節點的 `/dev/net/tun`（用於 `slirp4netns` 或 `pasta` 網路模式）。
- **強化建議**：由於 `mig-podman` 預設使用 `--network=host`（共享 Pod 網路），大多數情境下並不需要 `/dev/net/tun`。建議在 `values.yaml` 中設定：
  ```yaml
  rootlessDocker:
    enabled: true
    mountTun: false
  ```
  即可完全移除 `hostPath` 掛載，消除此項宿主節點接觸面。

### 3.7 `automountServiceAccountToken: false` 與單一 Namespace / PVC 隔離
- **零叢集憑證**：`deployment.yaml` 在 `spec.template.spec` 層級強制設定 `automountServiceAccountToken: false`，確保外層 Pod 及所有巢狀容器內皆不存在 `/var/run/secrets/kubernetes.io/serviceaccount/token`，即使發生 Pod 內提權也無法存取 Kubernetes API Server。
- **單一 Namespace 與 PVC 隔離**：所有資源（Deployment、Service、Ingress、PVC）皆嚴格部署於單一目標 Namespace（無 ClusterRole / ClusterRoleBinding），且每位使用者擁有獨立的 PVC，避免跨使用者資料外洩。

### 3.8 `--security-opt label=disable` 與 `--ulimit` 資源防護
- **`--security-opt label=disable`**：停用內層容器的 SELinux MCS 標籤隔離（避免在未設定 SELinux 的宿主或單一 UID 映射下無法存取掛載目錄）。在僅以 AppArmor / Seccomp 為主的 Ubuntu 節點上屬預期行為。
- **`--ulimit` 資源防護**：`mig-podman` 預設強制注入：
  - `--ulimit core=0`：禁止產生 core dump，避免敏感記憶體資料寫入磁碟或耗盡 PVC 空間。
  - `--ulimit nofile=65536`：限制單一巢狀容器開啟的檔案描述符數量。
  - `--ulimit nproc=2048`：限制單一巢狀容器的程序數，防範 Fork Bomb。

---

## 4. 生產環境強化檢查清單（Production Hardening Checklist）

### Kubernetes / Helm 層級
- [ ] **非必要不開啟**：僅針對確實需要 `docker build` / `docker run` 的使用者開啟 `rootlessDocker.enabled: true`，其餘維持 `false`（`RuntimeDefault`）。
- [ ] **關閉 `/dev/net/tun`**：若巢狀容器僅使用預設 `--network=host`，設定 `rootlessDocker.mountTun: false` 以移除 `hostPath`。
- [ ] **確認 Token 停用**：驗證渲染後的 Deployment 包含 `automountServiceAccountToken: false`。
- [ ] **替換 AppArmor `Unconfined`**：在 Ubuntu 24.04+ 節點部署自訂 `podman-rootless` AppArmor Profile，並將 Helm 的 `appArmorProfile` 改為 `type: Localhost, localhostProfile: podman-rootless`。
- [ ] **設定 Pod 資源上限**：確保 `resources.limits.cpu` 與 `resources.limits.memory` 已設定，防止巢狀容器耗盡節點資源。

### Docker CLI / 執行期層級
- [ ] **執行不受信任映像檔時關閉硬體與顯示分享**：
  ```bash
  MIG_PODMAN_NO_X11=1 MIG_PODMAN_NO_GPU=1 docker run --rm <untrusted-image>
  ```
- [ ] **驗證 Seccomp 生效**：於 Pod 內確認 `/etc/containers/containers.conf` 與 `podman-rootless-seccomp.json` 已正確套用，且 `adjtimex`、`bpf`、`io_uring_setup`、`syslog`、`vhangup` 等 syscall 均回傳 `EPERM`。
