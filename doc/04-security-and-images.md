# 04. 安全架構與 Docker 映像檔總覽

本文件彙整 `robot-infra` **v3.0.0** 的資安硬化設計、Trivy CVE 狀態與**唯一權威的 4 類 Docker 映像檔清單**。

---

## 1. 安全架構重點

1. **零 RBAC、零 Cluster-Scoped（`charts/` & `deploy/`）**：租戶層完全不使用 `ServiceAccount`、`Role`、`ClusterRole`、`DaemonSet` 或 `GlobalNetworkPolicy`（`automountServiceAccountToken: false`）。
2. **`NetworkPolicy` 零干擾鎖定**：所有 `NetworkPolicy` 的 `podSelector` 強制鎖定 `app.kubernetes.io/part-of: robot-infra` + `app.kubernetes.io/component: tenant`，嚴禁空 `{}`。
3. **固定最小權限帳號與 Seccomp**：固定 `dev`（UID/GID `1000`），`privileged: false`，搭配 `/var/lib/kubelet/seccomp/podman-rootless-seccomp.json`（透過 `init-gpu-node.sh --install-seccomp` 安裝）。
4. **無建置期靜態私鑰**：建置期移除 `/etc/xrdp/{cert,key}.pem`、`/etc/ssh/ssh_host_*`、`ssl-cert-snakeoil.*`；XRDP TLS 金鑰於啟動期動態生成於 `/run/user/1000/xrdp/key.pem`（權限 `0600`），SSH Host Keys 持久化於 `/home/dev/.ssh/host_keys`。
5. **精簡 `supervisord-nonroot.conf`**：7 項服務（`selkies`、`xrdp-sesman`、`xrdp`、`rdp-ws`、`sshd`、`ssh-ws`、`podman`）集中管理於單一 `supervisor/supervisord-nonroot.conf`，移除未啟動的 `init-perms.conf`。
6. **CVE 修補與追蹤**：
   - `Dockerfile` 透過 `tar@8.1.10` 與 `config/npm-tar-v7-shim.js` 修補 npm 內建 `tar` 的 21 項 HIGH CVE；此 shim 為暫時性方案，待 Node.js 22 LTS 內建 npm `tar >= 8.1.10` 後移除。
   - 移除 Blender / MCP 唯讀 venv 內不需要的 `pip`（消除 `setuptools@70.3.0` CVE-2025-47273，系統 `pip3` 保留完整）。
   - 詳細歷史審計報告見 [archive/v3-cve-security-audit.md](archive/v3-cve-security-audit.md)。

---

## 2. 權威 Docker 映像檔清單（4 類）

所有內網 Air-Gap 映像檔均由 `fleet/teams.yaml` 統一管理，並由 `./scripts/fleet-ctl.sh render` 自動同步至 `infra/` manifest。

| 類別 | Docker Hub 上游映像 | 內網 Air-Gap 對應 | 用途 | Trivy HIGH/CRITICAL (fixable) |
|---|---|---|---|---|
| **1. 租戶工作區主映像** | `fritingo/robot-infra:v3.0.0`（`:minimal`, `:latest`） | `registry.internal:5000/robot-infra/workspace:3.0.0` | ROS 2 Jazzy、MoveIt 2、Selkies 2.3.0、XRDP、SSH、Rootless Podman、Blender 4.5 + MCP | `0 / 0` |
| **2. 本地 NVMe PVC 元件**（僅預設 PVC 模式需要） | `rancher/local-path-provisioner:v0.0.39` | `registry.internal:5000/rancher/local-path-provisioner:v0.0.39` | GPU 節點本地 NVMe 動態 PVC（`/var/lib/robot-local-path`） | `0 / 0` |
| **2b. Helper / Smoke 基礎映像** | `busybox:1.38-musl` | `registry.internal:5000/library/busybox:1.38-musl` | `local-path-provisioner` setup/teardown helper 與 `SMOKE_COMPOSE_IMAGE` | `0 / 0` |
| **3. 單一入口 RDP 閘道** | `fritingo/robot-infra:rdp-router-3.0.0`（視發布 tag） | `registry.internal:5000/robot-infra/rdp-router:3.0.0` | X.224 `Load balance info` 多租戶 RDP 代理（HA `replicas: 2`） | `0 / 0` |
| **4. 選配離線 Skill Bundle** | `fritingo/robot-skill:v3`（`:v3.3.0`, `:latest`）<br>`fritingo/robot-curobo:v1`（`:v1.2.0`, `:latest`） | 依需求匯入內網 Registry | 離線 zip Skill 套件（`busybox:1.38-musl`）；cuRobo 實作容器則於租戶內以 `mig-podman` 建置 `localhost/robot-curobo:v2-jazzy` | `0 / 0` |

### 掃描指令

```bash
docker run --rm \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v /tmp/trivy-cache:/root/.cache/ \
  aquasec/trivy:latest image \
  --scanners vuln,secret --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 \
  docker.io/fritingo/robot-infra:v3.0.0
```
