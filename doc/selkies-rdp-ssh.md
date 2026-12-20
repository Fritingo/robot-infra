# Selkies 桌面、XRDP 與 SSH 連線指南（v3.0）

本環境為**純內網（Air-Gap）、無 HTTPS（純 HTTP）**架構，透過單一 Ingress 入口提供三種遠端存取方式：Selkies（`/`）、SSH（`/ssh`）與 XRDP（`/rdp`），同時保留直連埠與 per-user WebRTC UDP 埠。

- **固定容器帳號 (`dev`)**：v3.0 所有租戶 Pod 內 Linux 系統帳號、SSH 與 XRDP 皆統一為固定帳號 **`dev`（UID/GID `1000`，家目錄 `/home/dev`）**；Selkies Basic Auth 帳號密碼則依租戶憑證（`existingSecret` 或環境變數）個別配置。
- 關於無 HTTPS 環境下 WebSockets (`jpeg` fallback) 與 WebRTC (`udpMuxPort` + Chrome 旗標) 的詳細驗證步驟，請參閱 [無 HTTPS 內網 Selkies 驗證指引](selkies-no-https-guide.md)。

---

## 1. Selkies X11 (XFCE4) 遙控桌面 (`/`)

Selkies 預設監聽 `8080` 埠，於 v3.0 僅採用穩定的 **X11 (XFCE4)** 桌面會話，並強制停用容器內 HTTPS（`SELKIES_ENABLE_HTTPS=false`）。

- **存取位址（HTTP-only）**：
  - Subdomain 模式：`http://<user>.robot.internal/`（Ingress 強制設定 `ssl-redirect: "false"` 與 `force-ssl-redirect: "false"`）
- **傳輸模式切換（於 `fleet/tenants.csv` 的 `selkies_mode` 與 `udp_port` 配置）**：
  - **WebSockets (`SELKIES_MODE=websockets`)**：純 HTTP 內網預設推薦；`SELKIES_ENCODER` 內含 `jpeg` 編碼器備援，瀏覽器在非 HTTPS 環境無法啟用 WebCodecs 時仍可順暢顯示。
  - **WebRTC (`SELKIES_MODE=webrtc`)**：搭配純內網空 ICE 設定檔 `config/rtc-config-airgap.json`、每租戶專屬 `udpMuxPort`（`59001–59100`，對應 Pod UDP `hostPort`）與 Downward API 自動注入之 `SELKIES_WEBRTC_PUBLIC_IP`（`status.hostIP`，可由 `selkies.publicIpOverride` 覆寫），確保零外部 STUN/TURN 依賴與最低延遲。
- **效能調校**：
  - 確保 `/dev/shm` 掛載 `4Gi` 記憶體 `emptyDir`（B3 預設）。
  - 於 Selkies 側邊欄可即時切換影像編碼（H.264 / H.265 / VP9 / AV1 / JPEG）、FPS 與位元率。

---

## 2. XRDP 遠端桌面（`rdp-router` 單一入口 / `:3389` / `/rdp`）

XRDP 提供傳統 RDP 桌面連線（容器內監聽 `3389`，WebSocket 代理 `rdp-ws` 監聽 `3390`）。

- **動態 TLS 金鑰**：v3.0 映像檔不含靜態金鑰；每次 Pod 啟動時由 `scripts/entrypoint.sh` 動態於 `/run/user/1000/xrdp/` 產生 `key.pem`（`0600`）與 `cert.pem`（`0644`）。
- **推薦：單一入口多租戶原生 RDP（`infra/rdp-router`，免 `websocat`、免開 100 個 IP/Port）**：
  - 全叢集僅於 `ingress-nginx` 暴露 **1 個 TCP `:3389`**（`--tcp-services-configmap` → `robot-rdp-gateway/rdp-router:3389`），由 [infra/rdp-router/](../infra/rdp-router/README.md) 解析 X.224 `Load balance info` / `Cookie` / `tsv://` 並轉發至 `<user>.<team>.svc.cluster.local:3389`。
  - **Remmina 設定**（請點左上角 **`+`** 新增連線，勿用上方快速列）：
    - Protocol：`RDP`
    - Server：`rdp.robot.internal`（單機測試亦可用 `alice.robot.internal`）
    - Username：`dev`
    - Password：`<tenant-password>`
    - **Advanced（進階）→ Load balance info**：`<user>`（例如 `alice`、`bob`）
  - **FreeRDP (`xfreerdp3`) 連線範例**：
    ```bash
    xfreerdp3 /v:rdp.robot.internal /u:dev /p:changeme /load-balance-info:alice /cert:ignore
    ```
- **備援 1：本機 / Port-Forward 直連**：
  ```bash
  kubectl -n robot-team-a port-forward svc/<release> 13389:3389
  # 使用 RDP 客戶端連線至 127.0.0.1:13389（帳號 dev）
  ```
- **備援 2：透過 HTTP Ingress `/rdp` WebSocket 通道連線**：
  ```bash
  websocat --binary -E tcp-l:127.0.0.1:13389 ws://<user>.robot.internal/rdp
  # 將 RDP 客戶端連線至 127.0.0.1:13389（帳號 dev）
  ```

---

## 3. OpenSSH 遠端終端 (`:2222` / `/ssh`)

OpenSSH 監聽 `${SSH_PORT:-2222}` 埠，WebSocket SSH 代理 `ssh-ws` 監聽 `2223` 埠。Host Keys 自動持久化於個人 NAS PVC 的 `/home/dev/.ssh/host_keys`，Pod 重啟後指紋不變。

- **本機 / Port-Forward 直連**：
  ```bash
  kubectl -n robot-team-a port-forward svc/<release> 12222:2222
  ssh -p 12222 dev@127.0.0.1
  ```
- **透過 HTTP Ingress `/ssh` WebSocket 通道連線**：
  ```bash
  ssh -o ProxyCommand="websocat -b ws://<user>.robot.internal/ssh" dev@localhost
  ```
  或寫入 `~/.ssh/config` 簡化指令：
  ```sshconfig
  Host robot-alice
    HostName localhost
    User dev
    ProxyCommand websocat -b ws://alice.robot.internal/ssh
  ```

---

## 4. 內建輕量瀏覽器 (`browser` / `epiphany`)

桌面環境內建 **Epiphany (GNOME Web)**，XFCE4 面板預設的 Web Browser 圖示會透過 `/usr/local/bin/browser` 啟動 Epiphany，亦可於終端機執行 `browser` 或 `epiphany` 啟動，用於檢視本地文件、Web UI 或除錯工具。

- 在無特權 Kubernetes 容器與 Seccomp 限制下，啟動腳本會自動降級 WebKitGTK 沙盒（`WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1`），確保瀏覽器穩定運作。
