# 無 HTTPS 內網 Selkies 驗證指引（v3.0）

`robot-infra` v3.0 專為**純內網（Air-Gap）、無 HTTPS（純 HTTP）**環境設計：Ingress 強制停用 TLS 重導向（`ssl-redirect: "false"`、`force-ssl-redirect: "false"`），容器內固定設定 `SELKIES_ENABLE_HTTPS="false"` 並僅執行 **X11 (XFCE4)** 桌面會話。

本指引說明在沒有 HTTPS 憑證的內網環境下，如何驗證 **Selkies WebSockets**、**Selkies WebRTC（含 `udpMuxPort` 與 Chrome 非安全來源處理）**、**XRDP (`:3389` / `/rdp`)** 與 **OpenSSH (`:2222` / `/ssh`)**。

---

## 1. 模式比較：WebSockets vs. WebRTC（純 HTTP 內網）

在 `fleet/tenants.csv` 中，每位租戶可透過 `selkies_mode`（`websockets` 或 `webrtc`）與 `udp_port`（`0` 或 `59001–59100`）獨立選擇傳輸模式：

| 特性 | WebSockets (`SELKIES_MODE=websockets`) | WebRTC (`SELKIES_MODE=webrtc`) |
| :--- | :--- | :--- |
| **建議場景** | **純 HTTP 內網預設首選**、嚴格防火牆、無須額外開 UDP 埠 | 需要最低延遲 3D/模擬互動，且用戶端至 GPU 節點 UDP 可達 |
| **Ingress / 網路路徑** | 單一 HTTP/WS 入口 (`http://<user>.robot.internal/`)，走 Ingress → Pod `:8080` | 信令走 HTTP/WS (`:8080`)，媒體流走每租戶專屬 `hostPort` UDP (`udpMuxPort` `59001–59100`) |
| **編碼器設定** | `SELKIES_ENCODER` 支援硬體編碼與 **`jpeg` 備援**（在無 HTTPS 環境下瀏覽器不支援 WebCodecs 時自動降級 `jpeg` 確保一定出畫面） | 硬體 / 軟體 H.264 / VP8 / VP9 / AV1；搭配 `/etc/selkies/rtc-config.json`（源自 `config/rtc-config-airgap.json`，空 `iceServers: []`）純內網直連 |
| **瀏覽器無 HTTPS 限制** | **開箱即用**（`jpeg` 模式不需 Secure Context，任何內網瀏覽器直接連線） | 部分新版瀏覽器於 `http://` 非安全來源會限制 WebCodecs / 剪貼簿 / 特定 WebRTC API，可能需加上 Chrome Flag（見 §3.3） |

---

## 2. 驗證 Selkies WebSockets 模式（無 HTTPS 推薦）

### 2.1 容器環境檢查

```bash
kubectl -n robot-team-a exec deploy/<release> -- bash -lc '
  supervisorctl -c /etc/supervisord.conf status selkies
  env | grep -E "^SELKIES_"
  curl -fsS http://127.0.0.1:8080/api/health && echo " -> SELKIES_HEALTH_OK"
'
```

預期關鍵環境變數：
- `SELKIES_MODE=websockets`
- `SELKIES_ENABLE_HTTPS=false`
- `SELKIES_ENCODER` 包含 `jpeg` 備援（例如 `h264enc,h265enc,vp9enc,av1enc,jpeg` 或在純無 HTTPS 測試中顯式切換至 `jpeg`）

### 2.2 瀏覽器非 HTTPS 行為與 `jpeg` 編碼器備援

1. 開啟瀏覽器造訪 `http://<user>.robot.internal/`，輸入 Basic Auth 帳號密碼。
2. **無 HTTPS 下的 WebCodecs 行為**：
   - 現代 Chromium / Firefox 僅在 **Secure Context**（`https://` 或 `http://localhost`）開放 `VideoDecoder`（WebCodecs）與 `navigator.clipboard`。
   - 當使用者以 `http://<user>.robot.internal/` 連線時，若前端嘗試使用 H.264/VP9 WebCodecs 發生黑畫面或解碼器不可用，請於 Selkies 側邊欄（Settings → Video Encoder）切換為 **`JPEG`**，或於工作區設定 `SELKIES_ENCODER=jpeg`。
   - `jpeg` 模式透過標準 WebSocket + Canvas 渲染，完全不依賴 HTTPS / WebCodecs，可於任何純 HTTP 內網瀏覽器穩定顯示 XFCE4 桌面。
3. 確認畫面可正常操作滑鼠鍵盤、開啟 XFCE 終端機與 `browser`（Epiphany）。

---

## 3. 驗證 Selkies WebRTC 模式（無 HTTPS + Air-Gap `udpMuxPort`）

### 3.1 確認 per-user `udpMuxPort` 與 `rtc-config-airgap.json`

每位啟用 WebRTC 的租戶在 `fleet/tenants.csv` 必須分配唯一 `udp_port`（範圍 **`59001–59100`**，由 `scripts/verify-deploy.sh` 自動檢查無重複），Pod 會綁定對應的 UDP `hostPort` 並透過 `NetworkPolicy` 僅開放內網用戶 CIDR (`ingressClientCidrs`) 存取。

檢查 Pod 內 WebRTC 與 Air-Gap ICE 設定：

```bash
kubectl -n robot-team-a exec deploy/alice -- bash -lc '
  env | grep -E "SELKIES_MODE|SELKIES_WEBRTC_UDP_MUX_PORT|SELKIES_WEBRTC_PUBLIC_IP|SELKIES_WEBRTC_ICE_LITE|SELKIES_ENABLE_HTTPS"
  cat /etc/selkies/rtc-config.json
  ss -ulnp | grep -E "590[0-9]{2}|59100"
'
```

`config/rtc-config-airgap.json`（掛載/建置於容器內 `/etc/selkies/rtc-config.json`）內容應為純內網零外部 STUN/TURN 設定：
```json
{"lifetimeDuration":"86400s","iceServers":[],"blockStatus":"NOT_BLOCKED","iceTransportPolicy":"all"}
```

### 3.2 確認用戶端至 GPU 節點 UDP 連通性

WebRTC 媒體封包直接打向 Pod 所在 GPU 節點的 `udpMuxPort`（例如 `59001/UDP`）。當 `udpMuxPort > 0` 時，`charts/robot-workspace/templates/deployment.yaml` 會透過 Downward API 自動注入節點 IP（`status.hostIP`）至 `SELKIES_WEBRTC_PUBLIC_IP`（若多網卡環境需指定特定對外 IP，可於租戶 values 設定 `selkies.publicIpOverride` 覆寫）：
1. 確認企業內網防火牆 / 安全群組允許開發者電腦網段（`ingressClientCidrs`）對 4 台 GPU 節點連線 UDP `59001–59100`。
2. 確認 `NetworkPolicy` 已放行該租戶 Namespace 的 `udpPortRange`（預設 `59001–59100`）。

### 3.3 Chrome / Edge 非安全來源旗標（僅於瀏覽器限制 Secure Context 時使用）

若使用 `http://<user>.robot.internal/` 連線時需要完整啟用 **WebCodecs 硬體解碼、雙向剪貼簿同步或進階 WebRTC API**，可在開發者端 Chrome / Edge 啟動參數加入：

```bash
google-chrome \
  --unsafely-treat-insecure-origin-as-secure="http://<user>.robot.internal"
```

或在 Chrome 網址列開啟 `chrome://flags/#unsafely-treat-insecure-origin-as-secure`，填入 `http://<user>.robot.internal`（多網域以逗號分隔），選擇 **Enabled** 後重啟瀏覽器。

> **免設定替代方案**：若企業端點禁止修改瀏覽器旗標，請直接改用 **Selkies WebSockets (`jpeg`)** 或 **XRDP (`:3389` / `/rdp`)**。

---

## 4. 驗證 XRDP（`:3389` 直連 / `/rdp` WebSocket 通道）

v3.0 不在映像檔中預埋靜態金鑰；Pod 啟動時 `scripts/entrypoint.sh` 會動態在記憶體磁碟 `/run/user/1000/xrdp/` 產生私鑰 `key.pem`（權限 `0600`）與憑證 `cert.pem`（`0644`）。

### 4.1 容器內檢查

```bash
kubectl -n robot-team-a exec deploy/<release> -- bash -lc '
  supervisorctl -c /etc/supervisord.conf status xrdp-sesman xrdp rdp-ws
  stat -c "%a %U:%G %n" /run/user/1000/xrdp/key.pem /run/user/1000/xrdp/cert.pem
  ss -tlnp | grep -E "3389|3390"
'
```
預期：`/run/user/1000/xrdp/key.pem` 權限為 `600` 且屬 `dev:dev`，監聽埠 `3389`（XRDP）與 `3390`（`rdp-ws`）皆處於 `LISTEN`。

### 4.2 連線驗證

- **方式 A：透過 HTTP Ingress `/rdp` WebSocket 通道**（無須直連節點）：
  ```bash
  websocat -b tcp-listen:127.0.0.1:13389 ws://<user>.robot.internal/rdp
  # 以 Remmina / FreeRDP / Windows 遠端桌面連線至 127.0.0.1:13389，帳號為 dev
  ```
- **方式 B：`kubectl port-forward` 直連 `:3389`**：
  ```bash
  kubectl -n robot-team-a port-forward svc/<release> 13389:3389
  # 使用 RDP 客戶端連線至 127.0.0.1:13389，帳號為 dev
  ```

---

## 5. 驗證 OpenSSH（`:2222` 直連 / `/ssh` WebSocket 通道）

v3.0 `scripts/start-sshd.sh` 讀取 `SSH_PORT`（預設 `2222`）並將 SSH Host Keys 持久化於 `/home/dev/.ssh/host_keys`（NAS PVC），Pod 重啟後指紋維持不變。

### 5.1 容器內檢查

```bash
kubectl -n robot-team-a exec deploy/<release> -- bash -lc '
  supervisorctl -c /etc/supervisord.conf status sshd ssh-ws
  ls -la /home/dev/.ssh/host_keys
  ss -tlnp | grep -E "2222|2223"
'
```

### 5.2 連線驗證

- **方式 A：透過 HTTP Ingress `/ssh` WebSocket 通道**：
  ```bash
  ssh -o ProxyCommand="websocat -b ws://<user>.robot.internal/ssh" dev@localhost 'whoami && id && echo $HOME'
  ```
- **方式 B：`kubectl port-forward` 直連 `:2222`**：
  ```bash
  kubectl -n robot-team-a port-forward svc/<release> 12222:2222 &
  PF_PID=$!
  ssh -p 12222 dev@127.0.0.1 'whoami && echo $HOME'
  kill $PF_PID
  ```
  預期輸出帳號為 `dev`、家目錄為 `/home/dev`。

---

## 6. 快速故障排查對照

| 現象 | 常見原因 | 排查方式 |
| :--- | :--- | :--- |
| `http://<user>.robot.internal/` 自動跳轉 `https://` | Ingress Controller 全域強制 TLS 或缺少 annotation | 確認 Ingress 具備 `nginx.ingress.kubernetes.io/ssl-redirect: "false"` 與 `force-ssl-redirect: "false"` |
| WebSockets 連線成功但畫面全黑 | 純 HTTP 瀏覽器阻擋 WebCodecs 硬解 | 於 Selkies 側邊欄切換編碼器為 `JPEG`，或設 `SELKIES_ENCODER=jpeg` |
| WebRTC 卡在 ICE Connecting | 用戶端至 GPU 節點 `udpMuxPort` 不通，或 `udp_port` 衝突 | 執行 `./scripts/verify-deploy.sh` 檢查埠號唯一性；檢查 `NetworkPolicy` `ingressClientCidrs` 與內網 UDP `59001–59100` 防火牆 |
| XRDP 無法連線或報 TLS 錯誤 | `/run/user/1000` 未正確掛載或 `key.pem` 權限非 `0600` | 檢查 `df -h /run/user/1000` 與 `stat /run/user/1000/xrdp/key.pem` |
| SSH 重啟後提示 Host Key Changed | `/home/dev` NAS PVC 未掛載導致每次重建金鑰 | 確認 `/home/dev` 掛載至 `<user>-home` PVC 且 `/home/dev/.ssh/host_keys` 存在 |
