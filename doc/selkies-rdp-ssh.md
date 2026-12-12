# Selkies 桌面、XRDP 與 SSH 連線指南

本環境透過單一 Ingress 入口提供三種遠端存取方式：Selkies（`/`）、SSH（`/ssh`）與 XRDP（`/rdp`），同時保留本機直連埠。

- **統一帳號 (`USER_NAME`)**：Linux 系統帳號、SSH、XRDP 與 Selkies 共用同一組使用者名稱（由 `USER_NAME` 環境變數或 Helm `user.name` 設定）。

## 1. Selkies 遙控桌面 (`/`)

Selkies 2.3.0 預設監聽 `8080` 埠，支援 **WebRTC**（低延遲首選）與 **WebSockets**（受限網路備援），並相容 Wayland 桌面會話。

- **存取位址**：
  - Subdomain 模式：`http://<user>.robot.local/`
  - Subfolder 模式：`http://robot.local/<user>/`
- **傳輸模式切換**：
  - 預設 `selkies.mode=webrtc`；若處於嚴格防火牆或純 CPU 環境，可改為 `selkies.mode=websockets`。
  - 若需固定 WebRTC UDP 埠，可設定 `selkies.udpMuxPort`（預設 `0` 為自動）。
- **低延遲調校**：
  - 確保容器具備足夠 `/dev/shm`（預設 `shmSizeLimit: 8Gi`）。
  - 在 Selkies 前端介面可即時調整影像編碼（H.264 / VP8 / VP9）、FPS 上限與位元率以適應頻寬。

## 2. XRDP 遠端桌面 (`:3389` / `/rdp`)

XRDP 提供傳統 RDP 桌面連線（容器內監聽 `3389`，WebSocket 代理監聽 `3390`）。

- **本機 / Port-Forward 直連**：
  ```bash
  kubectl port-forward -n robot-dev svc/<release>-<user> 3389:3389
  # 使用 RDP 客戶端連線至 127.0.0.1:3389
  ```
- **透過 Ingress `/rdp` WebSocket 通道連線**：
  ```bash
  websocat -b tcp-listen:127.0.0.1:13389 ws://user1.robot.local/rdp
  # 將 RDP 客戶端連線至 127.0.0.1:13389
  ```
  > 若啟用 TLS，請將 `ws://` 改為 `wss://`。

## 3. SSH 遠端終端 (`:2222` / `/ssh`)

OpenSSH 監聽 `2222` 埠，WebSocket SSH 代理監聽 `2223` 埠。

- **本機 / Port-Forward 直連**：
  ```bash
  ssh -p 2222 developer@127.0.0.1
  ```
- **透過 Ingress `/ssh` WebSocket 通道連線**：
  ```bash
  ssh -o ProxyCommand="websocat -b ws://user1.robot.local/ssh" user1@localhost
  ```
  或寫入 `~/.ssh/config` 簡化指令：
  ```sshconfig
  Host robot-user1
    HostName localhost
    User user1
    ProxyCommand websocat -b ws://user1.robot.local/ssh
  ```

## 4. 內建輕量瀏覽器 (`browser` / `epiphany`)

桌面環境內建 **Epiphany (GNOME Web)**，XFCE 面板預設的 Web Browser 圖示會透過 `/usr/local/bin/browser` 啟動 Epiphany，亦可於終端機執行 `browser` 或 `epiphany` 啟動，用於檢視本地文件、Web UI 或除錯工具。

- 在 Kubernetes 預設 `RuntimeDefault` seccomp 設定下，啟動腳本會自動偵測並降級 WebKitGTK 沙盒（`WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1`），確保瀏覽器於無特權容器內正常運作。
