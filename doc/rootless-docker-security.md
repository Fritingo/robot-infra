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
| **透過 `/dev/net/tun` `hostPath` 進行網路層攻擊** | **Host-node-scoped** | 預設 `rootlessDocker.mountTun: false`（完全移除 `/dev/net/tun` `hostPath`）；僅在明確需要 slirp4netns / pasta 橋接網路時才手動開啟 | **無**（預設已移除） |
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
- **強化方案（自訂 AppArmor Profile 與節點部署）**：本專案已於 `security/apparmor/podman-rootless` 提供生產環境用 Ubuntu 24.04+ AppArmor Profile（僅開放 `userns` 與受限的 Podman/桌面權限，並明確拒絕 `/proc/kcore`、`/sys/firmware/**`、`/sys/kernel/security/**`、`/boot/**` 與 `umount /`）。請先於所有目標 Kubernetes 節點執行安裝腳本：

```bash
sudo ./security/apparmor/install-apparmor-profile.sh
```

接著在 Helm `values.yaml` 中設定 `security.appArmor` 改用 `Localhost`：

```yaml
security:
  appArmor:
    type: Localhost
    localhostProfile: podman-rootless
```

### 3.5 巢狀容器共享範圍（`--pid=host`、`--network=host`、X11 與 GPU）
- **`--pid=host` 與 `--network=host`**：在 `mig-podman` 中傳給內層容器的 `--pid=host` 與 `--network=host`，其「host」指的是**外層 Kubernetes Pod 的 Namespace**，**而非宿主節點（Host Node）**。外層 Pod 本身並未設定 `hostPID: true` 或 `hostNetwork: true`。
- **X11 與 GPU 暴露**：預設掛載 `/tmp/.X11-unix` 與 `/dev/nvidia*`。若巢狀容器執行不受信任的程式碼，可透過環境變數關閉：
  - `MIG_PODMAN_NO_X11=1`：停用 X11 socket 掛載。
  - `MIG_PODMAN_NO_GPU=1`：停用 GPU 裝置與 NVIDIA 環境變數注入。

### 3.6 `/dev/net/tun` `hostPath` 掛載（預設已停用）
`values.yaml` 預設設定 `rootlessDocker.mountTun: false`，完全不掛載宿主節點的 `/dev/net/tun` `hostPath`。由於 `mig-podman` 預設使用 `--network=host`（共享 Pod 網路），一般情境下無需 `/dev/net/tun`；僅在明確需要 `slirp4netns` 或 `pasta` 橋接網路模式時，才需將 `rootlessDocker.mountTun` 設為 `true`。

### 3.7 `automountServiceAccountToken: false` 與單一 Namespace / PVC 隔離
- **零叢集憑證**：`deployment.yaml` 在 `spec.template.spec` 層級強制設定 `automountServiceAccountToken: false`，確保外層 Pod 及所有巢狀容器內皆不存在 `/var/run/secrets/kubernetes.io/serviceaccount/token`，即使發生 Pod 內提權也無法存取 Kubernetes API Server。
- **單一 Namespace 與 PVC 隔離**：所有資源（Deployment、Service、Ingress、PVC）皆嚴格部署於單一目標 Namespace（無 ClusterRole / ClusterRoleBinding），且每位使用者擁有獨立的 PVC，避免跨使用者資料外洩。

### 3.8 `--security-opt label=disable` 與 `--ulimit` 資源防護
- **`--security-opt label=disable`**：停用內層容器的 SELinux MCS 標籤隔離（避免在未設定 SELinux 的宿主或單一 UID 映射下無法存取掛載目錄）。在僅以 AppArmor / Seccomp 為主的 Ubuntu 節點上屬預期行為。
- **`--ulimit` 資源防護**：`mig-podman` 預設強制注入：
  - `--ulimit core=0`：禁止產生 core dump，避免敏感記憶體資料寫入磁碟或耗盡 PVC 空間。
  - `--ulimit nofile=65536`：限制單一巢狀容器開啟的檔案描述符數量。
  - `--ulimit nproc=2048`：限制單一巢狀容器的程序數，防範 Fork Bomb。

### 3.9 `security.strictUnprivileged: true` 租戶設定檔
針對不需要 `sudo` 與 Pod 內建置/執行容器的高安全性多租戶環境，可啟用 `security.strictUnprivileged: true`：
- **`allowPrivilegeEscalation: false`**：於 Kubernetes `securityContext` 強制停用權限提升，核心層級鎖定 `NoNewPrivs=1`。
- **`RuntimeDefault` Seccomp**：使用 Kubernetes 預設 Allowlist Seccomp Profile，不載入 `podman-rootless-seccomp.json`。
- **清空 `/etc/sudoers.d`**：容器啟動或映像檔層級不保留免密碼 `sudo` 規則，徹底消除 Pod 內 UID 1000 提權至 UID 0 的路徑。
- **無 Podman / 無 `/dev/net/tun`**：停用 `rootlessDocker` 與 `mountTun`，維持最小化攻擊面。

### 3.10 Air-Gap `airgap.registries` ConfigMap 與 `robot-skill` ROX PVC 安全模型
- **Air-Gap `airgap.registries` ConfigMap**：在離線（Air-Gap）叢集中，搭配 `networkPolicy.allowPublicEgress: false` 阻斷對外 443/80 連線後，透過 `airgap.registries` ConfigMap 掛載內部容器映像檔倉庫（Registry）設定，僅允許透過 `networkPolicy.allowRegistryCidrs` 存取受信任的私有 Registry。
- **無 `subuid/subgid`（單一 UID Rootless 模式）說明**：
  - 本映像檔刻意維持 `/etc/subuid` 與 `/etc/subgid` 為空，搭配 `storage.conf` 的 `ignore_chown_errors = "true"` 與 `mig-podman` 自動注入 `--user 0:0`。
  - 實測於非特權 K8s Pod（`/proc` 遮罩）內，即使為 `newuidmap` 設定 `CAP_SETUID`/`CAP_SETGID`，多 UID 映射仍會因缺少 `CAP_SYS_ADMIN` 而回傳 `Operation not permitted`。維持單一 UID 模式可徹底避免授予 `CAP_SYS_ADMIN`，確保多租戶容器隔離安全。
- **`robot-skill` ROX PVC 安全模型**：共享技能套件儲存區（`robot-skill`）採用 `ReadOnlyMany`（`ROX`）PVC 掛載至各使用者 Pod（`readOnly: true`），確保開發者 Pod 僅能讀取已驗證的技能資源，無法竄改或寫入共享磁碟區，防止跨租戶供應鏈污染。

---

## 4. 生產環境強化檢查清單（Production Hardening Checklist）

### Kubernetes / Helm 層級
- [ ] **非必要不開啟**：僅針對確實需要 `docker build` / `docker run` 的使用者開啟 `rootlessDocker.enabled: true`，其餘維持 `false`（`RuntimeDefault`）。
- [ ] **維持 `/dev/net/tun` 關閉**：確認 `rootlessDocker.mountTun` 維持預設 `false` 以避免 `hostPath` 掛載。
- [ ] **確認 Token 停用**：驗證渲染後的 Deployment 包含 `automountServiceAccountToken: false`。
- [ ] **替換 AppArmor `Unconfined`**：於 Ubuntu 24.04+ 節點執行 `sudo ./security/apparmor/install-apparmor-profile.sh`，並將 Helm `security.appArmor` 設為 `type: Localhost, localhostProfile: podman-rootless`。
- [ ] **高安全租戶啟用嚴格模式**：對不需容器建置的租戶設定 `security.strictUnprivileged: true`（`allowPrivilegeEscalation: false`、`NoNewPrivs=1`、`RuntimeDefault`、無 `/etc/sudoers.d`）。
- [ ] **設定 Pod 資源上限**：確保 `resources.limits.cpu` 與 `resources.limits.memory` 已設定，防止巢狀容器耗盡節點資源。

### Docker CLI / 執行期層級
- [ ] **執行不受信任映像檔時關閉硬體與顯示分享**：
  ```bash
  MIG_PODMAN_NO_X11=1 MIG_PODMAN_NO_GPU=1 docker run --rm <untrusted-image>
  ```
- [ ] **驗證 Seccomp 生效**：於 Pod 內確認 `/etc/containers/containers.conf` 與 `podman-rootless-seccomp.json` 已正確套用，且 `adjtimex`、`bpf`、`io_uring_setup`、`syslog`、`vhangup` 等 syscall 均回傳 `EPERM`。

---

## 5. 映像檔 CVE 掃描與體積優化前後對比（Before / After CVE & Image Size）

針對 `fritingo/robot-infra:minimal` 使用 `aquasec/trivy:latest`（`--severity CRITICAL,HIGH,MEDIUM`）進行掃描之基準與重建後對比：

| 指標 | 優化前（Baseline） | 優化後（After Rebuild） | 變化 |
| :--- | :---: | :---: | :---: |
| **映像檔磁碟佔用（Disk Usage）** | `8.56GB` | `8.47GB`（Content Size: `2.06GB`） | `-90MB` |
| **Fixable CRITICAL** | `3` | `0` | **`-3`（清零）** |
| **Fixable HIGH** | `109` | `22` | **`-87`（-79.8%）** |
| **Fixable MEDIUM** | `107` | `10` | **`-97`（-90.7%）** |
| **Total CRITICAL / HIGH / MEDIUM** | `45 / 657 / 3396` | `42 / 568 / 3297` | `-3 / -89 / -99` |

### 針對指定 CVE 之驗證狀態（Trivy + Grype）
- **`CVE-2026-27820`（Ruby `zlib`）**：已於映像檔建置階段升級 Ruby `zlib` 至 `3.3.1`（並移除舊版預設 `zlib 3.0.0` gemspec/so）；Trivy 回報 **0** 筆，Grype 亦已清除 `GHSA-g857-hhfv-j68w`（僅 Ubuntu `ruby3.2`/`libruby3.2` deb 套件因上游尚未釋出 USN 而列為 `fix=[]`）。同步升級 `erb` 至 `6.1.0` 清除 `GHSA-q339-8rmv-2mhv`。
- **`CVE-2026-39832` / `CVE-2026-39833`（`golang.org/x/crypto`）**：`docker-compose` v5.8.1 已改由多階段 Go 建置並升級 `x/crypto`、`x/net` 與 `otel` 至最新版，同時清除 `CVE-2026-78661`（HIGH）與 3 項 `otel` MEDIUM；Trivy 與 Grype 均為 **0** 筆。
- **`CVE-2026-137199`（`cross-spawn`）**：`npm` 12.2.3 已無 `cross-spawn`，Trivy 與 Grype 均為 **0** 筆；並將 `npm` 內嵌 `tar` 修補至 `7.5.24` 清除 `CVE-2026-140242`。

### 殘餘可修補項目說明（Upstream-Bundled）
重建後剩餘的 22 個 Fixable HIGH 與 10 個 Fixable MEDIUM 均來自上游二進位檔或執行環境內嵌相依套件：
- **Node.js `npm` 12.2.3 內嵌 `tar` (`7.5.24`)**：21 HIGH / 1 MEDIUM（`npm` 12.x 與 `tar@8` 不相容）。
- **`selkies` PyInstaller 內嵌 `setuptools` (`70.3.0`)**：1 HIGH (`CVE-2025-47273`) / 1 MEDIUM (`CVE-2026-59890`)。
- **其餘系統 / Node 相依**：`glob` `13.0.6`（3 MEDIUM）、`minimatch` `10.2.5`（2 MEDIUM）、Ubuntu `libgphoto2-*` `2.5.31-2.1ubuntu1.2`（3 MEDIUM）。
