/* robot-infra v2.0.0 (minimal + multi-user + /rdp WS) — Ground-Truth Architecture Data */
window.HANDBOOK_DATA = {
  meta: {
    version: '2.0.0',
    image: 'docker.io/fritingo/robot-infra:minimal',
    chart: 'charts/robot-infra',
    baseOs: 'Ubuntu 24.04 LTS',
    rosDistro: 'ROS 2 Jazzy',
    selkiesVersion: '2.3.0 (Rust)',
    blenderVersion: '4.5.17 LTS + mcp-for-blender 2.4.1',
    nodeVersion: '22.23.5 LTS',
    isaacVersion: 'Isaac Sim 6.2 (Shared RO PVC)'
  },

  chapters: [
    { id: 'overview', num: '01', title: '系統總架構與互動拓撲', short: '架構拓撲' },
    { id: 'features', num: '02', title: '核心子系統與運作原理', short: '運作原理' },
    { id: 'quickstart', num: '03', title: '快速啟動與多用戶部署', short: '部署模式' },
    { id: 'helm-chart', num: '04', title: 'Helm 多用戶與 By-User PVC', short: 'Helm 與 PVC' },
    { id: 'operations', num: '05', title: '日常連線與操作指南', short: '連線操作' },
    { id: 'blender-mcp', num: '06', title: 'Blender MCP × Isaac Sim', short: 'Blender & Isaac' },
    { id: 'verification', num: '07', title: '驗證規範與排錯指南', short: '驗證與排錯' },
    { id: 'reference', num: '08', title: '參數字典與專案結構', short: '參數參考' }
  ],

  /* Interactive SVG Topology Data — Aligned with Single-Ingress (/, /ssh, /rdp) + Multi-User Stack */
  topology: {
    flows: [
      {
        id: 'all',
        label: '全路徑總覽',
        summary: '單一 Namespace、零 Sidecar、單一 Ingress 同時代理 / (Selkies)、/ssh (OpenSSH) 與 /rdp (XRDP)，支援 users.<name> 多用戶獨立堆疊。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-selkies', 'pod-xrdp', 'pod-ssh', 'pod-ros', 'pod-blender', 'pod-podman', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-client-xrdp', 'e-ingress-svc', 'e-svc-selkies', 'e-svc-ssh', 'e-svc-xrdp', 'e-selkies-ros', 'e-ros-blender', 'e-podman-gpu', 'e-pod-pvc']
      },
      {
        id: 'desktop',
        label: 'Selkies 桌面 (/)',
        summary: '瀏覽器經 Ingress `/` (Subdomain `user.robot.local/` 或 Subfolder `robot.local/user`) → Service `:8080` → Selkies 2.3.0 (Rust) WebRTC / WebSockets。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-selkies', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-ingress-svc', 'e-svc-selkies', 'e-selkies-ros', 'e-pod-pvc']
      },
      {
        id: 'ssh',
        label: 'SSH / WS (/ssh)',
        summary: '終端機與 VS Code Remote 經 Ingress `/ssh` → Service `:2223` (`websocat`) → Rootless `sshd :2222`；亦可直接 Port-Forward `2222`。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-ssh', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-ingress-svc', 'e-svc-ssh', 'e-pod-pvc']
      },
      {
        id: 'xrdp',
        label: 'XRDP / WS (/rdp)',
        summary: 'RDP 用戶端可經 Ingress `/rdp` → `rdp-ws :3390` (`websocat`) → `xrdp :3389`，或直接 Port-Forward `3389` 連線至非 Root XFCE4 桌面。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-xrdp', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-client-xrdp', 'e-ingress-svc', 'e-svc-xrdp', 'e-pod-pvc']
      },
      {
        id: 'sim',
        label: 'ROS 2 + Blender + Isaac',
        summary: 'FastDDS 鎖定 `127.0.0.1` UDPv4 並依 `user.rosDomainId` 隔離，整合 Blender 4.5.17 MCP (`:9876`) 與共享唯讀 Isaac Sim 6.2 (`isaacsim.ros2.bridge`)。',
        activeNodes: ['pod-selkies', 'pod-ros', 'pod-blender', 'pvc-storage'],
        activeEdges: ['e-selkies-ros', 'e-ros-blender', 'e-pod-pvc']
      },
      {
        id: 'podman',
        label: 'Rootless Podman / MIG',
        summary: '`rootlessDocker.enabled=true` 套用 `podman-rootless-seccomp.json` 與專屬 PVC，透過 `docker` (`mig-podman`) 穿透 NVIDIA/MIG 並與宿主共享 FastDDS。',
        activeNodes: ['pod-ssh', 'pod-podman', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-podman-gpu', 'e-pod-pvc']
      }
    ],

    nodes: {
      client: {
        id: 'client',
        title: '開發者用戶端',
        subtitle: 'Browser / VS Code / RDP + websocat',
        layer: 'External Client',
        port: 'HTTP(S) / WS(S) / TCP',
        desc: '支援瀏覽器直連 Selkies 桌面、VS Code Remote-SSH 透過 `websocat` 走 `/ssh`，以及原生 RDP 用戶端透過本機 `websocat` 走 `/rdp` 或 Port-Forward `:3389`。',
        metrics: { cpu: 12, ram: 24, gpu: 18, cpuText: '1.2 cores', ramText: '1.9 / 8 GiB', gpuText: 'Decode 18%' },
        details: [
          'Selkies 網頁內建 Focus Guard 與卡鍵自動釋放（450ms / 1200ms）',
          'SSH 透過 `ProxyCommand websocat -b ws://<host>/ssh` 穿透防火牆',
          'RDP 透過 `websocat -b tcp-listen:127.0.0.1:13389 ws://<host>/rdp` 穿透'
        ]
      },
      ingress: {
        id: 'ingress',
        title: '單一 Ingress 入口',
        subtitle: 'Subdomain / Subfolder · 4g Body · 3600s',
        layer: 'Kubernetes Routing',
        port: '/ → 8080 · /ssh → 2223 · /rdp → 3390',
        desc: '支援 `subdomain`（`<user>.robot.local`）與 `subfolder`（`robot.local/<user>`）雙路由模式。單一入口同時代理 Selkies、SSH 與 XRDP 三條 WebSocket 通道。',
        metrics: { cpu: 4, ram: 8, gpu: 0, cpuText: '0.08 cores', ramText: '128 MiB', gpuText: 'N/A (0%)' },
        details: [
          '路徑 `/` (或 `/<user>`) → Service `:8080` (Selkies)',
          '路徑 `/ssh` (或 `/<user>/ssh`) → Service `:2223` (ssh-ws)',
          '路徑 `/rdp` (或 `/<user>/rdp`) → Service `:3390` (rdp-ws)',
          '預設關閉 proxy-buffering、`proxy-body-size: 4g`、長連線超時 3600s'
        ]
      },
      svc: {
        id: 'svc',
        title: 'By-User ClusterIP Service',
        subtitle: 'Selector: app.kubernetes.io/user=<name>',
        layer: 'Kubernetes Service',
        port: '8080 · 3389 · 3390 · 2222 · 2223',
        desc: '為單一用戶或 `users.<name>` 的每位用戶建立獨立 ClusterIP Service，透過 `app.kubernetes.io/user` 精準導向對應 Pod，同時支援 `kubectl port-forward`。',
        metrics: { cpu: 2, ram: 3, gpu: 0, cpuText: '0.02 cores', ramText: '32 MiB', gpuText: 'N/A (0%)' },
        details: [
          '8080/TCP: Selkies Web UI & Signaling（可選 udpMuxPort/UDP）',
          '3389/TCP & 3390/TCP: XRDP 原生埠與 `rdp-ws` WebSocket 代理',
          '2222/TCP & 2223/TCP: OpenSSH 原生埠與 `ssh-ws` WebSocket 代理'
        ]
      },
      'pod-selkies': {
        id: 'pod-selkies',
        title: 'Selkies 2.3.0 (Rust)',
        subtitle: 'Priority 40 · X11 XFCE4 / Wayland labwc',
        layer: 'Single Pod Process',
        port: ':8080 (WebRTC / WS)',
        desc: 'Rust 重寫版 Selkies 引擎，具備 NVENC 硬體編碼（H.264/H.265/VP9/AV1/JPEG）、雙層防卡鍵保護與 Air-Gapped 離線預設值，支援 `selkies.wayland=true` 切換 `labwc`。',
        metrics: { cpu: 28, ram: 22, gpu: 34, cpuText: '2.2 / 8 cores', ramText: '3.5 / 16 GiB', gpuText: 'NVENC 34%' },
        details: [
          'Xvfb wrapper 自動附加 `-r` 停用 X11 autorepeat',
          '網頁前端載自 `/opt/selkies/web-patched` 防卡鍵補丁目錄',
          '純 CPU 或受限網路可切換 `selkies.mode=websockets`'
        ]
      },
      'pod-xrdp': {
        id: 'pod-xrdp',
        title: 'XRDP + rdp-ws Bridge',
        subtitle: 'Priority 45/46/47 · TLS 1.2/1.3 · WS /rdp',
        layer: 'Single Pod Process',
        port: ':3389 (TCP) · :3390 (WS)',
        desc: '非 Root 容器內執行 `xrdp-sesman`、`xrdp`（`:3389`）與全新 `rdp-ws`（`websocat :3390 -> 127.0.0.1:3389`），讓使用者免開 LoadBalancer 即可透過 Ingress `/rdp` 使用原生 RDP 客戶端。',
        metrics: { cpu: 11, ram: 14, gpu: 8, cpuText: '0.9 / 8 cores', ramText: '2.2 / 16 GiB', gpuText: 'GLX 8%' },
        details: [
          '`start-rdp-ws.sh` (Priority 47) 以 `websocat --binary --ping-interval 30` 轉發至 3389',
          '`/etc/xrdp/startwm.sh` 自動載入 `99-robotics-env.sh` 與 `/tmp/pod-robotics.env`',
          '可透過 `xrdp.enabled=false` 一併停用 XRDP 與 rdp-ws'
        ]
      },
      'pod-ssh': {
        id: 'pod-ssh',
        title: 'Rootless SSH + ssh-ws',
        subtitle: 'Priority 50/55 · Persistent Host Keys',
        layer: 'Single Pod Process',
        port: ':2222 (TCP) · :2223 (WS)',
        desc: '非 Root `sshd` 將 Ed25519 / RSA-4096 主機金鑰持久化於 `~/.ssh/host_keys`；`websocat v1.14.1` 監聽 `:2223` 將 Ingress `/ssh` 轉發至 `127.0.0.1:2222`。登入帳號與 Linux 系統帳號由 `USER_NAME` 統一。',
        metrics: { cpu: 3, ram: 4, gpu: 0, cpuText: '0.2 / 8 cores', ramText: '0.6 / 16 GiB', gpuText: '0%' },
        details: [
          '統一帳號：Linux 系統、SSH、XRDP 與 Selkies 共用 `USER_NAME`（UID 1000 動態重命名）',
          '啟動時同步 `/tmp/pod-robotics.env` 確保非互動 SSH 具備 ROS 2 與 GPU 環境',
          '原生相容 VS Code Remote-SSH（直連或 websocat ProxyCommand）'
        ]
      },
      'pod-ros': {
        id: 'pod-ros',
        title: 'ROS 2 Jazzy + FastDDS',
        subtitle: 'rmw_fastrtps_cpp · 127.0.0.1 UDPv4',
        layer: 'Robotics Runtime',
        port: '127.0.0.1 (user.rosDomainId)',
        desc: '預裝 ROS 2 Jazzy Desktop、MoveIt 2 與 `ros2_control`。使用 `/etc/ros/fastdds-localhost.xml` 鎖定 `127.0.0.1` UDPv4 白名單，無需 Zenoh 代理，並支援宿主與巢狀容器互通。',
        metrics: { cpu: 46, ram: 42, gpu: 68, cpuText: '3.7 / 8 cores', ramText: '6.7 / 16 GiB', gpuText: 'Sim/Render 68%' },
        details: [
          '每位用戶可設定獨立 `user.rosDomainId`（如 user1=1, user2=2）',
          '支援宿主與 Rootless Docker 巢狀容器透過 `--network host` 即時互通 Topic',
          '支援 `launch-isaac-sim` 自動對齊 FastDDS 與 `isaacsim.ros2.bridge`'
        ]
      },
      'pod-blender': {
        id: 'pod-blender',
        title: 'Blender 4.5.17 + MCP',
        subtitle: 'Node.js 22.23.5 · OpenUSD · :9876',
        layer: '3D & AI Toolchain',
        port: '127.0.0.1:9876 (TCP MCP)',
        desc: '內建 Blender 4.5.17 LTS、Node.js 22.23.5 LTS（含 `npm`/`npx`）與 `mcp-for-blender 2.4.1`，可透過 `blender-mcp-launch` 離線啟用 MCP 並匯出 `.usd/.usda/.usdc` 給 Isaac Sim 6.2。',
        metrics: { cpu: 38, ram: 36, gpu: 61, cpuText: '3.0 / 8 cores', ramText: '5.8 / 16 GiB', gpuText: 'Cycles/EEVEE 61%' },
        details: [
          '離線安全預設：`99_enable_blender_mcp.py` 關閉 `use_online_access`',
          '`BLENDER_MCP_AUTOSTART=1` 自動監聽 `127.0.0.1:9876`',
          '完整支援 `File -> Export -> Universal Scene Description` 匯出 USD'
        ]
      },
      'pod-podman': {
        id: 'pod-podman',
        title: 'Rootless Docker (mig-podman)',
        subtitle: 'docker alias · GPU/MIG Pass · VFS Auto',
        layer: 'Nested Container Engine',
        port: 'Local OCI Runtime',
        desc: '啟用 `rootlessDocker.enabled=true` 後提供 `docker` 指令（底層 `mig-podman`），自動穿透 NVIDIA GPU / MIG、無專屬 PVC 時自動降級 `vfs`，並透過 `podman-rootless-seccomp.json` + `appArmorProfile: Unconfined` 解決 `cannot clone` 限制。',
        metrics: { cpu: 24, ram: 31, gpu: 45, cpuText: '1.9 / 8 cores', ramText: '5.0 / 16 GiB', gpuText: 'MIG Pass 45%' },
        details: [
          '支援 `docker run --rm --gpus all ... nvidia-smi` 驗證 GPU 穿透',
          '建議掛載 `rootlessDocker.storage`（預設 20Gi）使用 `overlay` 驅動',
          'Helm 自動套用 `podman-rootless-seccomp.json` + `appArmorProfile.type=Unconfined`'
        ]
      },
      'pvc-storage': {
        id: 'pvc-storage',
        title: 'By-User & Shared PVCs',
        subtitle: 'keepOnDelete · existingClaim · 8Gi SHM',
        layer: 'Storage & Shared Memory',
        port: '/home/ubuntu · /opt/isaac-sim*',
        desc: '支援每位用戶獨立覆寫 `personalPvc` 與 `rootlessDocker.storage` 容量與 StorageClass（預設加上 `helm.sh/resource-policy: keep` 防誤刪），同時透過 `existingClaim` 唯讀共享 Isaac Sim 6.2。',
        metrics: { cpu: 5, ram: 52, gpu: 0, cpuText: 'I/O Wait 5%', ramText: 'SHM 4.1 / 8 GiB', gpuText: 'N/A (0%)' },
        details: [
          '`personalPvc` (預設 30Gi RWO, `keepOnDelete: true`) → `/home/ubuntu`',
          '`rootlessDocker.storage` (預設 20Gi RWO, `keepOnDelete: true`) → `~/.local/share/containers`',
          '`sharedIsaacPvc` / `sharedIsaacAssetsPvc` (RWX RO, 支援 `existingClaim` 不重複建立)'
        ]
      }
    },

    tourSteps: [
      {
        nodeId: 'client',
        flowId: 'all',
        title: '步驟 1 / 6 — 單一入口三協定用戶端',
        body: '開發者可任選瀏覽器（Selkies `/`）、VS Code Remote-SSH（`/ssh`）或原生 RDP 客戶端（`/rdp`）連線至工作站。三者皆支援透過標準 HTTP/WebSocket 穿透企業防火牆，免開多組 LoadBalancer。'
      },
      {
        nodeId: 'ingress',
        flowId: 'xrdp',
        title: '步驟 2 / 6 — 單一 Ingress 三路分流與 Subdomain / Subfolder 模式',
        body: '新版 `charts/robot-infra` 支援 `subdomain`（`user1.robot.local`）與 `subfolder`（`robot.local/user1`）雙路由模式。單一 Ingress 同時轉發 `/` (`8080`)、`/ssh` (`2223`) 與全新 `/rdp` (`3390`)，並預設 4g body limit 與 3600s 長連線超時。'
      },
      {
        nodeId: 'pod-selkies',
        flowId: 'desktop',
        title: '步驟 3 / 6 — Selkies 2.3.0 (Rust) 與非 Root Supervisord',
        body: '單一 `robot-infra` Pod 零 Sidecar，由 UID 1000 `supervisord` 管理所有服務。Selkies 2.3.0 Rust 提供低延遲 WebRTC / WebSockets 串流、雙層防卡鍵補丁，並支援切換 Wayland `labwc`。'
      },
      {
        nodeId: 'pod-xrdp',
        flowId: 'xrdp',
        title: '步驟 4 / 6 — 全新 XRDP WebSocket 橋接 (`rdp-ws :3390`)',
        body: '除了原本的 `:3389` 直連，本版新增 Priority 47 `rdp-ws` 服務（`start-rdp-ws.sh`），使用 `websocat` 將 `:3390` WebSocket 轉發至 `127.0.0.1:3389`，讓使用者透過 Ingress `/rdp` 安全開啟原生 RDP 桌面。'
      },
      {
        nodeId: 'pod-ros',
        flowId: 'sim',
        title: '步驟 5 / 6 — ROS 2 FastDDS、Blender 4.5 MCP 與 Isaac Sim 6.2',
        body: 'ROS 2 Jazzy 以 `fastdds-localhost.xml` 鎖定 `127.0.0.1` UDPv4 並依 `user.rosDomainId` 隔離，能直接與 `isaacsim.ros2.bridge` 及 Rootless Docker 巢狀容器互通。同容器預裝 Blender 4.5.17 LTS 與 MCP 工具鏈。'
      },
      {
        nodeId: 'pvc-storage',
        flowId: 'podman',
        title: '步驟 6 / 6 — 多用戶 By-User PVC 與防誤刪保護',
        body: '透過 `users.<name>` 可於同一 Namespace 部署多組完全隔離的用戶堆疊（如 `user1` 配 MIG + 100Gi PVC + 50Gi Docker PVC、`user2` 配純 CPU + 50Gi PVC），並預設附加 `helm.sh/resource-policy: keep` 防止誤刪資料。'
      }
    ]
  },

  /* Supervisord Process & Port Matrix */
  processes: [
    { priority: 'Boot (Entrypoint)', name: 'entrypoint.sh → init-perms.sh', port: '—', trigger: '容器 CMD 同步前置執行（init-perms.conf autostart=false）', role: '以原子重寫將 UID/GID 1000 動態重命名為 `USER_NAME`、建立 `/home/<user> -> /home/ubuntu` 軟連結、修復 PVC 中繼目錄權限、同步密碼並匯出 `/tmp/pod-robotics.env`，最後 `exec supervisord`。' },
    { priority: '40', name: 'selkies', port: '8080 / TCP (選配 UDP Mux)', trigger: '常駐（start-selkies.sh）', role: '啟動 Selkies 2.3.0 Rust、Xvfb (`-r`) 或 Wayland `labwc`，提供 `/`（或 Subfolder `/<user>`）桌面串流。' },
    { priority: '45', name: 'xrdp-sesman', port: '內部 Unix/TCP', trigger: 'XRDP_ENABLED=true', role: '透過 `sudo-root` 啟動 XRDP Session Manager，建立 `xorgxrdp` 顯示會話。' },
    { priority: '46', name: 'xrdp', port: '3389 / TCP', trigger: 'XRDP_ENABLED=true', role: '透過 `sudo-root` 監聽 TLS 1.2/1.3 RDP 連線，透過 `/etc/xrdp/startwm.sh` 進入 XFCE4。' },
    { priority: '47', name: 'rdp-ws', port: '3390 / TCP', trigger: 'XRDP_ENABLED=true', role: '`start-rdp-ws.sh` 執行 `websocat --binary --ping-interval 30`，將 Ingress `/rdp` 轉發至 `127.0.0.1:3389`。' },
    { priority: '50', name: 'sshd', port: '2222 / TCP', trigger: 'SSH_ENABLED=true', role: 'Rootless OpenSSH 服務，持久化 `~/.ssh/host_keys`，使用與系統一致之 `USER_NAME` 登入。' },
    { priority: '55', name: 'ssh-ws', port: '2223 / TCP', trigger: 'SSH_ENABLED=true', role: '`websocat v1.14.1` 二進位代理，將 Ingress `/ssh` WebSocket 轉發至 `127.0.0.1:2222`。' },
    { priority: 'On-Demand', name: 'blender-mcp', port: '9876 / TCP (127.0.0.1)', trigger: 'blender-mcp-launch', role: '啟動 Blender 4.5.17 並由 `99_enable_blender_mcp.py` 離線啟用 MCP Addon。' }
  ],

  /* Chapter 2: Deep Dive Subsystems */
  subsystems: [
    {
      id: 'selkies-rust',
      tag: 'REMOTE DESKTOP · :8080 · /',
      title: 'Selkies 2.3.0 (Rust) 與雙層防卡鍵保護',
      summary: '採用官方 Rust `.deb` 套件，具備低延遲 NVENC 硬體編碼、Air-Gapped 離線預設值、雙層防卡鍵機制，以及 X11 XFCE4 / Wayland `labwc` 雙會話模式。',
      bullets: [
        'Layer 1（伺服端）：`/opt/selkies/libexec/selkies/Xvfb` 包裝腳本強制注入 `-r` 停用 X11 autorepeat，配合 `config/keyboards.xml` 鎖定 XFCE4 設定。',
        'Layer 2（瀏覽器前端）：建置階段經 `build-selkies-web.sh` + `patch-selkies-web-input.py` 產出 `/opt/selkies/web-patched`，實作 `document.hasFocus()` 保護、450ms/1200ms 逾時補送 keyup 與 IME 清理。',
        '低延遲與離線預設：`SELKIES_AIRGAPPED=true`、`rtc-config-airgap.json` (`iceServers: []`)、預設 8Gi `/dev/shm`，受限網路或 CPU 模式可切換 `selkies.mode=websockets`。'
      ],
      snippetTitle: 'scripts/start-selkies-session.sh 核心預設參數',
      snippet: `SELKIES_WEB_ROOT=/opt/selkies/web-patched
SELKIES_MODE=webrtc              # 受限網路或 CPU 節點改 websockets
SELKIES_ENABLE_DUAL_MODE=true    # 雙協定相容
SELKIES_AIRGAPPED=true           # 停用外部 STUN/TURN 與線上目錄
SELKIES_WAYLAND=false            # true 切換 Wayland labwc`
    },
    {
      id: 'xrdp-ws',
      tag: 'XRDP OVER WEBSOCKET · :3389 / :3390 · /rdp',
      title: '非 Root XRDP 與 Ingress `/rdp` WebSocket 通道',
      summary: '在傳統 `:3389` 直連之外，全新加入 Priority 47 `rdp-ws`（`:3390`）將 RDP 流量封裝為二進位 WebSocket，透過單一 Ingress `/rdp` 即可穿透企業防火牆。',
      bullets: [
        '容器建置時註解 `pam_loginuid.so` / `pam_limits.so` 並設定 `Xwrapper.config`，透過限定權限 `sudo-root` 安全啟動 `xrdp-sesman` 與 TLS 1.2/1.3 `xrdp`。',
        '`scripts/start-rdp-ws.sh` 監聽 `0.0.0.0:3390` 並透過 `websocat --binary --exit-on-eof --ping-interval 30` 轉發至 `127.0.0.1:3389`。',
        '`/etc/xrdp/startwm.sh` 自動載入 `99-robotics-env.sh` 與 `/tmp/pod-robotics.env`，登入桌面即具備完整 ROS 2 與 GPU 變數。'
      ],
      snippetTitle: 'scripts/start-rdp-ws.sh 核心轉發邏輯',
      snippet: `exec /usr/local/bin/websocat --binary --exit-on-eof --ping-interval 30 \\
  "ws-l:0.0.0.0:\${XRDP_WS_PORT:-3390}" \\
  "tcp:127.0.0.1:\${XRDP_PORT:-3389}"`
    },
    {
      id: 'ssh-ws',
      tag: 'OPENSSH & WEBSOCKET · :2222 / :2223 · /ssh',
      title: 'Rootless OpenSSH 與 `/ssh` 隧道',
      summary: '完全以 UID 1000 非 Root 身份運行 OpenSSH，持久化主機金鑰並搭配 `websocat` 代理，讓終端機與 VS Code Remote-SSH 在任何網路環境皆可連線。',
      bullets: [
        '`start-sshd.sh`（Priority 50）將 Ed25519 與 RSA-4096 主機金鑰保存至個人 PVC `~/.ssh/host_keys`，Pod 重建不改變指紋。',
        '`ssh-ws`（Priority 55）將 `:2223` WebSocket 轉發至 `127.0.0.1:2222`，對應 Ingress `/ssh`（或 Subfolder 模式的 `/<user>/ssh`）。',
        '每次啟動自動刷新 `/tmp/pod-robotics.env`，確保非互動 SSH 指令亦能直接呼叫 `ros2` 與 GPU 工具。'
      ],
      snippetTitle: '本機 ~/.ssh/config 透過 Ingress /ssh 連線',
      snippet: `Host robot-user1
  HostName localhost
  User user1
  ProxyCommand websocat -b ws://user1.robot.local/ssh
  # 若啟用 TLS 請改用 wss://user1.robot.local/ssh`
    },
    {
      id: 'ros2-fastdds',
      tag: 'ROS 2 JAZZY · 127.0.0.1 UDPv4',
      title: 'FastDDS 本機隔離與跨巢狀容器互通',
      summary: '預設 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp` 搭配 `fastdds-localhost.xml` 鎖定 `127.0.0.1` UDPv4，無需 Zenoh 路由器即可穩定支援多用戶與巢狀容器通訊。',
      bullets: [
        '`/etc/ros/fastdds-localhost.xml` 停用內建多播傳輸，僅放行 `127.0.0.1` UDPv4 白名單；多用戶可透過 `users.<name>.user.rosDomainId` 各自隔離。',
        '四重 Shell 入口注入（`/etc/profile.d/99-robotics-env.sh`、`/etc/bash.bashrc`、`/etc/environment`、`BASH_ENV`），空個人 PVC 與非互動 SSH 均自動生效。',
        '巢狀容器使用 `--network host` 搭配相同 `ROS_DOMAIN_ID` 與 `rmw_fastrtps_cpp`，可直接與宿主桌面即時互通 ROS 2 Topic。'
      ],
      snippetTitle: '宿主 (Outer) 與巢狀容器 (Inner) FastDDS 互通驗證',
      snippet: `# 1. 巢狀容器啟動 Talker
docker run --rm -it --network host \\
  -e ROS_DOMAIN_ID=$ROS_DOMAIN_ID \\
  -e RMW_IMPLEMENTATION=rmw_fastrtps_cpp \\
  osrf/ros:jazzy-desktop ros2 run demo_nodes_cpp talker

# 2. 桌面終端機啟動 Listener
ros2 run demo_nodes_cpp listener`
    },
    {
      id: 'rootless-podman',
      tag: 'NESTED CONTAINERS · mig-podman · APPARMOR UNCONFINED',
      title: 'Rootless Docker (`mig-podman`)、AppArmor 放寬與自動 VFS 降級',
      summary: '啟用 `rootlessDocker.enabled=true` 後無需特權容器或 DinD Sidecar，透過客製 Seccomp + AppArmor Unconfined 安全解決 `cannot clone` 並在非特權 Pod 內執行 GPU/MIG 子容器。',
      bullets: [
        '`/usr/local/bin/docker` 指向 `/usr/local/bin/mig-podman`，自動穿透宿主 NVIDIA GPU / MIG 裝置與 Vulkan/EGL ICD。',
        '解決 `cannot clone: Operation not permitted`：Helm 自動於 Pod 套用 `podman-rootless-seccomp.json` 與 `appArmorProfile.type=Unconfined`；本機 `docker run` 則加上 `--security-opt seccomp=... --security-opt apparmor=unconfined` 與 6 項 Capabilities。',
        '建議掛載 `rootlessDocker.storage`（預設 20Gi RWO、`keepOnDelete: true`）以使用 `overlay` 驅動；無持久化 Volume 時自動降級為 `vfs` 確保容器照常啟動。'
      ],
      snippetTitle: '驗證巢狀容器 GPU 穿透與驅動狀態',
      snippet: `docker info --format '{{.Store.GraphDriverName}}'
docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi`
    },
    {
      id: 'multiuser-helm',
      tag: 'MULTI-USER · UNIFIED USER_NAME · ENTRYPOINT BOOTSTRAP',
      title: '統一帳號 (`USER_NAME`)、多用戶編排與獨立 Manifest 渲染',
      summary: '容器啟動入口 `scripts/entrypoint.sh` 會先同步執行 `init-perms.sh`，將 UID/GID 1000 原子重命名為 `USER_NAME`（或 Helm `user.name`），再 `exec supervisord`，讓 Linux、SSH、XRDP 與 Selkies 完全共用單一帳號。',
      bullets: [
        '動態帳號同步：`init-perms.sh` 原子改寫 `/etc/{passwd,shadow,group,gshadow}` 並建立 `/home/<user> -> /home/ubuntu` 軟連結，同時修正 Kubelet 掛載第二 PVC 造成的中繼目錄權限，最後寫入 `/tmp/pod-robotics.env`（絕不寫入密碼）。',
        '多用戶展開：透過 `users.<name>` 深度合併全域預設值，Subfolder 模式下 Deployment 會自動注入 `SELKIES_SUBFOLDER="/<user>"` 並調整健康檢查路徑為 `/<user>/api/health`。',
        '內附 `scripts/render-users.sh` 將 `examples/users/*.yaml` 逐一渲染至 `examples/manifests/*.yaml`，支援純 `kubectl apply` 與 GitOps 維運。'
      ],
      snippetTitle: 'scripts/entrypoint.sh 啟動流程（UID 1000:1000）',
      snippet: `/usr/local/bin/init-perms.sh
CUR_USER="$(getent passwd 1000 | cut -d: -f1)"
CUR_HOME="$(getent passwd 1000 | cut -d: -f6)"
export USER="\${CUR_USER}" LOGNAME="\${CUR_USER}" HOME="\${CUR_HOME}"
exec /usr/bin/supervisord -n -c /etc/supervisord.conf`
    }
  ],

  /* Chapter 3: Interactive Deployment Profiles (matches README.md & verify-helm-scope.sh 6 profiles + local Docker) */
  deployProfiles: [
    {
      id: 'docker-local',
      name: '0. 本機 Docker (GPU + Rootless)',
      badge: '單機完整啟動',
      gpu: 'All Host GPUs (--gpus all)',
      transport: 'Selkies (:8080) · XRDP (:3389 / :3390) · SSH (:2222 / :2223)',
      desc: '直接在具備 NVIDIA Container Toolkit 的工作站啟動完整環境，含 Seccomp、AppArmor Unconfined、6 項最小 Capabilities 與統一帳號 `USER_NAME`。',
      command: `docker run -d --name robot-infra \\
  --gpus all --shm-size=8g \\
  --security-opt seccomp="$(pwd)/charts/robot-infra/files/podman-rootless-seccomp.json" \\
  --security-opt apparmor=unconfined \\
  --cap-drop=ALL --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \\
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \\
  -v robot-podman-storage:/home/ubuntu/.local/share/containers \\
  --device /dev/net/tun:/dev/net/tun \\
  -p 8080:8080 -p 3389:3389 -p 2222:2222 \\
  -e NVIDIA_DRIVER_CAPABILITIES=all \\
  -e USER_NAME=dio \\
  -e SELKIES_BASIC_AUTH_USER=dio \\
  -e SELKIES_BASIC_AUTH_PASSWORD=changeme \\
  -e PASSWD=changeme \\
  docker.io/fritingo/robot-infra:minimal`,
      notes: [
        '`USER_NAME` 會同步重命名容器 UID 1000 帳號，讓 Linux、SSH、XRDP 與 Selkies 使用相同帳號（本例為 `dio`）',
        '離線 Base64 還原映像（`minimal_00..02`）：`cat minimal_* | base64 -d | docker load`',
        '無 GPU 主機可移除 `--gpus all` 並加上 `-e SELKIES_MODE=websockets`'
      ]
    },
    {
      id: 'default-gpu',
      name: '1. 單用戶 GPU (預設)',
      badge: 'verify-profile #1',
      gpu: 'nvidia.com/gpu: 1',
      transport: 'Subdomain developer.robot.local (/ · /ssh · /rdp)',
      desc: '標準單用戶單一 Namespace 部署，自動建立 30Gi `personalPvc`（`keepOnDelete: true`）與 8Gi `/dev/shm`。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set user.auth.password="your-secure-password" \\
  --set ingress.baseDomain="robot.example.com"`,
      notes: [
        'Ingress 單一入口自動同時配置 `/` (`8080`)、`/ssh` (`2223`) 與 `/rdp` (`3390`)',
        '正式環境建議搭配 `--set user.auth.existingSecret="my-auth-secret"`'
      ]
    },
    {
      id: 'multi-user-subdomain',
      name: '2. 多用戶 Subdomain',
      badge: 'verify-profile #5',
      gpu: '異質混排：user1 (MIG 24GB) + user2 (純 CPU)',
      transport: 'user1.robot.local · user2.robot.local',
      desc: '在單一 Namespace 內以同一個 Helm Release 同時部署多個完全隔離的用戶堆疊，各自擁有專屬 PVC、ROS Domain ID 與 GPU/CPU 配額。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  -f examples/users/user1.yaml -f examples/users/user2.yaml`,
      notes: [
        '`user1`: MIG `nvidia.com/mig-1g.24gb.gfx`、ROS Domain 1、100Gi 家目錄 + 50Gi Docker PVC + 唯讀共享 Isaac Sim PVC',
        '`user2`: 純 CPU (`gpu.enabled=false`)、WebSockets 模式、ROS Domain 2、50Gi 家目錄 PVC'
      ]
    },
    {
      id: 'multi-user-subfolder',
      name: '3. 多用戶 Subfolder',
      badge: 'verify-profile #6',
      gpu: '異質混排（同上）',
      transport: 'robot.local/user1 · robot.local/user2',
      desc: '若企業 DNS 或 TLS 憑證不支援萬用字元子網域（`*.robot.local`），可切換為單一網域路徑前綴路由模式。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set ingress.routingMode=subfolder \\
  --set ingress.baseDomain=robot.local \\
  -f examples/users/user1.yaml -f examples/users/user2.yaml`,
      notes: [
        '自動產生 `/user1` (`8080`)、`/user1/ssh` (`2223`) 與 `/user1/rdp` (`3390`) 路徑',
        '無需為每位新增用戶申請額外 DNS A 紀錄或 Wildcard 憑證'
      ]
    },
    {
      id: 'mig-rootless-docker',
      name: '4. MIG + Rootless Docker',
      badge: 'verify-profile #2',
      gpu: 'nvidia.com/mig-1g.5gb: 1',
      transport: 'WebRTC (:8080) + 20Gi Containers PVC',
      desc: '適合多人高密度共享單張 NVIDIA GPU，並於 Pod 內安全執行 `docker` / `mig-podman` 建置或測試子容器。',
      command: `# 節點需先部署 /var/lib/kubelet/seccomp/podman-rootless-seccomp.json
helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set gpu.resourceName=nvidia.com/mig-1g.5gb \\
  --set rootlessDocker.enabled=true \\
  --set user.auth.password="your-secure-password"`,
      notes: [
        '自動套用 `podman-rootless-seccomp.json` 與 `appArmorProfile.type=Unconfined` 避免 `cannot clone: Operation not permitted`，並掛載 `/dev/net/tun`',
        '建立專屬 `containers` PVC（預設 20Gi，`keepOnDelete: true`）提供高效能 `overlay` 驅動'
      ]
    },
    {
      id: 'cpu-websockets',
      name: '5. 純 CPU + WebSockets',
      badge: 'verify-profile #3',
      gpu: '無 GPU (gpu.enabled=false)',
      transport: '純 TCP WebSockets (免開 UDP)',
      desc: '適用於純演算法開發、無 GPU 節點，或嚴格企業防火牆僅放行 HTTP/HTTPS 443 埠的環境。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set gpu.enabled=false \\
  --set selkies.mode=websockets \\
  --set user.auth.password="your-secure-password"`,
      notes: [
        '自動省略 GPU 資源請求與節點親和限制',
        '搭配 `/ssh` 與 `/rdp` WebSocket，所有協定皆可走單一 80/443 Ingress'
      ]
    },
    {
      id: 'isaac-pvcs',
      name: '6. 共享 Isaac Sim 6.2 PVCs',
      badge: 'verify-profile #4',
      gpu: 'nvidia.com/gpu: 1 (支援 Vulkan/RTX)',
      transport: 'WebRTC (:8080) + 唯讀共享掛載',
      desc: '多人透過 `existingClaim` 唯讀共享同一份 50Gi Isaac Sim 主程式與 100Gi 資產庫，大幅節省儲存與部署時間。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set storage.sharedIsaacPvc.enabled=true \\
  --set storage.sharedIsaacPvc.existingClaim="shared-isaac-sim-pvc" \\
  --set storage.sharedIsaacAssetsPvc.enabled=true \\
  --set storage.sharedIsaacAssetsPvc.existingClaim="shared-isaac-assets-pvc"`,
      notes: [
        '設定 `existingClaim` 時 Chart 不會重複建立 PVC，直接掛載既有 RWX Claim',
        '容器內透過 `launch-isaac-sim` 自動將所有可寫快取導向個人 PVC `~/.isaac-sim-6.2/`'
      ]
    }
  ],

  /* Chapter 4: Helm Resources & By-User PVC */
  helmResources: [
    { kind: 'Deployment', file: 'templates/deployment.yaml', scope: 'Namespace (By-User)', details: '每位用戶 1 座單副本（`strategy: Recreate`）、零 Sidecar 之 `robot-infra` Deployment，帶標籤 `app.kubernetes.io/user: "<name>"`。' },
    { kind: 'Service', file: 'templates/service.yaml', scope: 'Namespace (By-User)', details: '依 `app.kubernetes.io/user` 導流，動態暴露 `selkies` (`8080`)、選配 `udp-mux`、`xrdp` (`3389`)、`rdp-ws` (`3390`)、`ssh` (`2222`)、`ssh-ws` (`2223`)。' },
    { kind: 'Ingress', file: 'templates/ingress.yaml', scope: 'Namespace (By-User)', details: '支援 `subdomain` / `subfolder` 雙模式，單一入口暴露 `/`、`ssh.ingressPath` (`/ssh`) 與 `xrdp.ingressPath` (`/rdp`)，預設 `proxy-body-size: 4g`、3600s 超時與關閉 buffering。' },
    { kind: 'PersistentVolumeClaim', file: 'templates/pvc.yaml', scope: 'Namespace (By-User)', details: '依每位用戶設定建立 `personal`、`containers`、`isaac`、`isaac-assets` PVC；`personalPvc` 與 `rootlessDocker.storage` 預設加上 `"helm.sh/resource-policy": keep`，指定 `existingClaim` 則略過建立。' },
    { kind: 'Secret', file: 'templates/secret.yaml', scope: 'Namespace (By-User)', details: '當用戶未指定 `user.auth.existingSecret` 時自動建立獨立 `Opaque` Secret 保存 `username` 與 `password`。' }
  ],

  pvcMounts: [
    { name: 'storage.personalPvc', defaultOn: '啟用 · 30Gi RWO · keepOnDelete: true', mountPath: '/home/ubuntu', access: 'Read-Write', purpose: '用戶個人程式碼、ROS workspace、SSH host keys 與 Isaac Sim 快取；支援每位用戶獨立覆寫容量與 StorageClass。' },
    { name: 'rootlessDocker.storage', defaultOn: '隨 rootlessDocker · 20Gi RWO · keepOnDelete: true', mountPath: '/home/ubuntu/.local/share/containers', access: 'Read-Write', purpose: 'Rootless Podman 專屬儲存卷（支援 `existingClaim`），避免 overlay-on-overlay 並啟用 `overlay` 驅動。' },
    { name: 'storage.sharedIsaacPvc', defaultOn: '停用 · 50Gi RWX', mountPath: '/opt/isaac-sim', access: 'Read-Only', purpose: '共享 NVIDIA Isaac Sim 6.2 主程式，多用戶建議以 `existingClaim` 掛載同一份 RWX PVC。' },
    { name: 'storage.sharedIsaacAssetsPvc', defaultOn: '停用 · 100Gi RWX', mountPath: '/opt/isaac-sim-assets', access: 'Read-Only', purpose: '共享 USD 場景與機器人資產庫，供 `launch-isaac-sim` 唯讀讀取。' },
    { name: 'dshm (emptyDir)', defaultOn: '啟用 · 8Gi Memory', mountPath: '/dev/shm', access: 'Read-Write', purpose: '提供 Selkies 影像緩衝、Blender 與 FastDDS 共享記憶體。' }
  ],

  /* Chapter 5: Daily Operations Commands */
  operationsTabs: [
    {
      id: 'web',
      label: 'Selkies 桌面 (/)',
      title: '透過 Subdomain / Subfolder Ingress 或 Port-Forward 存取 Selkies 2.3.0',
      steps: [
        {
          label: '方式 A：透過 Ingress 瀏覽器存取（Subdomain / Subfolder）',
          code: `# 檢視每位用戶對應的 Ingress Host 與路徑
kubectl -n robot-dev get ingress

# Subdomain 模式（預設）：http://user1.robot.local/
# Subfolder 模式：        http://robot.local/user1/`
        },
        {
          label: '方式 B：Port-Forward 直連指定用戶 Service',
          code: `kubectl -n robot-dev port-forward svc/robot-infra-user1 8080:8080
# 瀏覽器開啟 http://127.0.0.1:8080/`
        },
        {
          label: '切換為 Wayland (labwc) 桌面會話',
          code: `helm upgrade robot-infra charts/robot-infra \\
  --namespace robot-dev --reuse-values \\
  --set selkies.wayland=true`
        }
      ]
    },
    {
      id: 'xrdp',
      label: 'XRDP (:3389 / /rdp)',
      title: '透過 Ingress /rdp WebSocket 通道或 Port-Forward 使用原生 RDP',
      steps: [
        {
          label: '方式 A：透過 Ingress `/rdp` WebSocket 通道連線（推薦，免開 3389 防火牆）',
          code: `# 1. 在本機啟動 websocat 轉發至本地 13389 埠（TLS 環境改用 wss://）
websocat -b tcp-listen:127.0.0.1:13389 ws://user1.robot.local/rdp

# 2. 使用 Windows 遠端桌面 / macOS Windows App / Remmina 連線至：
#    127.0.0.1:13389`
        },
        {
          label: '方式 B：透過 kubectl port-forward 直連 3389',
          code: `kubectl -n robot-dev port-forward svc/robot-infra-user1 3389:3389
# Linux 範例：xfreerdp /v:127.0.0.1:3389 /u:ubuntu /cert:ignore`
        },
        {
          label: '確認容器內 xrdp、xrdp-sesman 與 rdp-ws 狀態',
          code: `kubectl -n robot-dev exec deploy/robot-infra-user1 -- \\
  supervisorctl -c /etc/supervisord.conf status xrdp xrdp-sesman rdp-ws`
        }
      ]
    },
    {
      id: 'ssh',
      label: 'SSH (:2222 / /ssh)',
      title: '標準 TCP 2222 與 Ingress /ssh WebSocket 隧道（VS Code Remote）',
      steps: [
        {
          label: '方式 A：透過 Ingress `/ssh` 單行指令或 ~/.ssh/config',
          code: `# 單行連線
ssh -o ProxyCommand="websocat -b ws://user1.robot.local/ssh" user1@localhost

# 寫入本機 ~/.ssh/config（VS Code Remote-SSH 可直接選擇 Host robot-user1）
Host robot-user1
  HostName localhost
  User user1
  ProxyCommand websocat -b ws://user1.robot.local/ssh`
        },
        {
          label: '方式 B：Port-Forward 直連 TCP 2222',
          code: `kubectl -n robot-dev port-forward svc/robot-infra-user1 2222:2222
ssh -p 2222 developer@127.0.0.1`
        }
      ]
    },
    {
      id: 'ros-podman',
      label: 'ROS 2 與 Rootless Docker',
      title: 'FastDDS 本機通訊、GPU 穿透與巢狀容器互通測試',
      steps: [
        {
          label: '1. 測試本機 FastDDS (127.0.0.1 UDPv4)',
          code: `ros2 topic list
ros2 run demo_nodes_cpp talker &
ros2 run demo_nodes_cpp listener`
        },
        {
          label: '2. 驗證 Rootless Docker GPU/MIG 穿透與儲存驅動',
          code: `docker info --format '{{.Store.GraphDriverName}}'
docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi`
        },
        {
          label: '3. 宿主與巢狀容器 ROS 2 FastDDS 跨容器通訊測試',
          code: `# 視窗 1：在巢狀容器內啟動 Talker
docker run --rm -it --network host \\
  -e ROS_DOMAIN_ID=$ROS_DOMAIN_ID \\
  -e RMW_IMPLEMENTATION=rmw_fastrtps_cpp \\
  osrf/ros:jazzy-desktop ros2 run demo_nodes_cpp talker

# 視窗 2：在桌面終端機（Outer）接收訊息
ros2 run demo_nodes_cpp listener`
        }
      ]
    }
  ],

  /* Chapter 7: Verification Checklist & Troubleshooting */
  verificationItems: [
    {
      id: 'chk-helm-scope',
      group: 'A. 官方 Helm Scope、6 組 Profile 與多用戶 Manifest 驗證',
      title: '執行 scripts/verify-helm-scope.sh（涵蓋 6 Profiles + user1/user2 Manifests 審計）',
      cmd: 'bash scripts/verify-helm-scope.sh',
      expect: '通過 helm lint、6 組 Profile（含 multi-user-subdomain / multi-user-subfolder）、2 份預渲染 Manifest 審計，並驗證 0 cluster-scoped、100% namespace 一致、`/ssh` + `/rdp` + `/` 路徑與 `keepOnDelete` policy。'
    },
    {
      id: 'chk-render-users',
      group: 'A. 官方 Helm Scope、6 組 Profile 與多用戶 Manifest 驗證',
      title: '測試 scripts/render-users.sh 重新渲染獨立用戶 Manifests',
      cmd: 'bash scripts/render-users.sh robot-dev && ls -lh examples/manifests/',
      expect: '於 `examples/manifests/` 產出可單獨 `kubectl apply` 的 `user1.yaml` 與 `user2.yaml`。'
    },
    {
      id: 'chk-supervisor',
      group: 'B. 執行期核心服務與三協定 WebSocket 冒煙測試',
      title: '確認零 Sidecar、UID 1000 及全部 Supervisord 服務（含 rdp-ws）正常運行',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- sh -c "id && supervisorctl -c /etc/supervisord.conf status && curl -sf http://127.0.0.1:8080/api/health"',
      expect: '`uid=1000(ubuntu)`；`selkies`、`xrdp-sesman`、`xrdp`、`rdp-ws`、`sshd`、`ssh-ws` 全數 RUNNING；`/api/health` 回應 200。'
    },
    {
      id: 'chk-rdp-ssh-ws',
      group: 'B. 執行期核心服務與三協定 WebSocket 冒煙測試',
      title: '驗證 Ingress `/ssh` 與 `/rdp` 兩個 WebSocket 隧道連通性',
      cmd: 'websocat -b tcp-listen:127.0.0.1:13389 ws://user1.robot.local/rdp & ssh -o ProxyCommand="websocat -b ws://user1.robot.local/ssh" user1@localhost "echo SSH_WS_OK"',
      expect: 'SSH WebSocket 印出 `SSH_WS_OK`，且 RDP 客戶端可經 `127.0.0.1:13389` 開啟登入畫面。'
    },
    {
      id: 'chk-ros-fastdds',
      group: 'C. ROS 2、Rootless Docker、Blender MCP 與 Isaac Sim 測試',
      title: '確認 ROS 2 Jazzy FastDDS 本機白名單與跨巢狀容器通訊',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- bash -lc "echo $RMW_IMPLEMENTATION && grep 127.0.0.1 $FASTRTPS_DEFAULT_PROFILES_FILE"',
      expect: '顯示 `rmw_fastrtps_cpp` 且 `/etc/ros/fastdds-localhost.xml` 鎖定 `127.0.0.1`。'
    },
    {
      id: 'chk-gpu-podman',
      group: 'C. ROS 2、Rootless Docker、Blender MCP 與 Isaac Sim 測試',
      title: '驗證 NVIDIA GPU / MIG 與 Rootless Docker (`mig-podman`) 穿透',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- bash -lc "nvidia-smi -L && docker info --format \'{{.Store.GraphDriverName}}\' && docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi"',
      expect: '容器與巢狀容器皆正確列出指派 GPU/MIG 裝置，儲存驅動為 `overlay`（有 PVC）或自動降級 `vfs`。'
    },
    {
      id: 'chk-blender-isaac',
      group: 'C. ROS 2、Rootless Docker、Blender MCP 與 Isaac Sim 測試',
      title: '驗證 Blender 4.5.17 + MCP、Node 22.23.5 與 `launch-isaac-sim`',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- bash -lc "blender --version | head -n 1 && node -v && which blender-mcp-launch launch-isaac-sim"',
      expect: '回報 Blender 4.5.17 LTS、Node `v22.23.5`，且兩個啟動腳本皆位於 `/usr/local/bin/`。'
    }
  ],

  troubleshooting: [
    {
      category: '輸入與串流',
      symptom: '瀏覽器切換分頁或輸入中文時出現按鍵卡死連發',
      cause: '瀏覽器失焦或 IME composition 期間遺失 keyup，X11 autorepeat 持續觸發重複鍵碼。',
      fix: '確認 `SELKIES_WEB_ROOT=/opt/selkies/web-patched` 且 `/opt/selkies/libexec/selkies/Xvfb` 保留 `-r` 參數，內建雙層防卡鍵會在 450ms（單鍵）/ 1200ms（多鍵）自動補送 keyup。'
    },
    {
      category: 'XRDP / /rdp',
      symptom: '無法連線 `/rdp` WebSocket 或原生 RDP 登入後閃退',
      cause: 'Ingress 未停用 proxy-buffering / 未啟用 HTTP 1.1 升級，或 `rdp-ws` 未啟動、密碼未同步。',
      fix: '檢查 `supervisorctl status xrdp xrdp-sesman rdp-ws` 與 `/tmp/rdp-ws.log`；確認 Ingress 保留預設的 `proxy-http-version: "1.1"` 與 `proxy-buffering: "off"`，並以 `websocat -b` 二進位模式連線。'
    },
    {
      category: '多用戶路由',
      symptom: '新增多位用戶時不想逐一設定 DNS 子網域',
      cause: '預設 `ingress.routingMode=subdomain` 會為每位用戶產生 `<user>.<baseDomain>` 虛擬主機。',
      fix: '將 `--set ingress.routingMode=subfolder` 與 `--set ingress.baseDomain=robot.local` 套用至 Helm，即可統一經單一網域 `robot.local/<user>`、`/ssh` 與 `/rdp` 分流。'
    },
    {
      category: 'Rootless Docker',
      symptom: '巢狀容器報 `cannot clone: Operation not permitted` 或無 PVC 時 overlay 啟動失敗',
      cause: 'Rootless Podman 建立 User Namespace 時會受限於預設 Seccomp 與 AppArmor；無獨立 PVC 時 `~/.local/share/containers` 位於容器根目錄 overlayfs。',
      fix: 'Helm 啟用 `rootlessDocker.enabled=true` 會自動套用 `podman-rootless-seccomp.json` 與 `appArmorProfile.type=Unconfined`；本機 `docker run` 請加上 `--security-opt seccomp=... --security-opt apparmor=unconfined` 與 6 項 Capabilities。無 PVC 時 `mig-podman` 會自動降級 `vfs`。'
    },
    {
      category: 'Isaac Sim 6.2',
      symptom: '共享唯讀 `/opt/isaac-sim` 寫入失敗，或 `isaacsim.ros2.bridge` 與宿主 Topic 不通',
      cause: '直接執行原生二進位檔會試圖寫入唯讀 PVC，或系統 `/opt/ros/jazzy` 的 `LD_LIBRARY_PATH` 造成 ABI 衝突。',
      fix: '一律使用 `launch-isaac-sim`（支援 GUI、`--headless`、`--python`），其會自動重定向快取至 `~/.isaac-sim-6.2/`、對齊 `fastdds-localhost.xml` 與 `ROS_DOMAIN_ID`，並於 `ISAAC_ENABLE_ROS2_BRIDGE=1` 時自動淨化 `LD_LIBRARY_PATH`。'
    },
    {
      category: 'PVC 資料保護',
      symptom: '執行 `helm uninstall` 後擔心用戶家目錄與 Docker 映像檔遭刪除',
      cause: '一般 Helm 資源預設會隨 Release 移除而回收。',
      fix: '`storage.personalPvc.keepOnDelete` 與 `rootlessDocker.storage.keepOnDelete` 預設皆為 `true`，會於 PVC 寫入 `"helm.sh/resource-policy": keep`；若重新部署時要掛回舊資料，請填入 `existingClaim`。'
    }
  ],

  /* Chapter 8: Complete values.yaml Parameter Dictionary (Updated for Multi-User + /rdp + keepOnDelete) */
  valuesReference: [
    { section: 'user', key: 'user.name', def: 'developer', desc: '預設用戶名稱與單用戶模式之資源識別字（`app.kubernetes.io/user`）。' },
    { section: 'user', key: 'user.timezone', def: 'UTC', desc: '設定容器時區 `TZ`（如 `Asia/Taipei`）。' },
    { section: 'user', key: 'user.rosDomainId', def: '0', desc: '設定 `ROS_DOMAIN_ID`，多用戶可各自指定不同值隔離本機 FastDDS。' },
    { section: 'user', key: 'user.auth.username', def: 'developer', desc: 'Selkies Basic Auth 登入帳號（未設 `existingSecret` 時生效）。' },
    { section: 'user', key: 'user.auth.password', def: 'changeme', desc: 'Selkies Basic Auth 與容器 `ubuntu` 密碼（SSH / XRDP）。' },
    { section: 'user', key: 'user.auth.existingSecret', def: '""', desc: '引用同 Namespace 既有 Secret（含 `username`、`password` 鍵）。' },
    { section: 'image', key: 'image.repository', def: 'docker.io/fritingo/robot-infra', desc: '單一統一容器映像儲存庫。' },
    { section: 'image', key: 'image.tag', def: 'minimal', desc: '現行極簡單一架構版本標籤。' },
    { section: 'image', key: 'image.pullPolicy', def: 'IfNotPresent', desc: '映像拉取策略（離線內網可用 `Never`）。' },
    { section: 'selkies', key: 'selkies.port', def: '8080', desc: 'Selkies 2.3.0 Web UI 與 Signaling 埠。' },
    { section: 'selkies', key: 'selkies.mode', def: 'webrtc', desc: '傳輸模式：`webrtc`（低延遲）或 `websockets`（純 TCP / CPU 推薦）。' },
    { section: 'selkies', key: 'selkies.udpMuxPort', def: '0', desc: '大於 0 時固定單一 WebRTC UDP Mux 埠並暴露於 Service。' },
    { section: 'selkies', key: 'selkies.publicIpOverride', def: '""', desc: 'NAT 環境下覆寫 WebRTC ICE Candidate 對外 IP。' },
    { section: 'selkies', key: 'selkies.wayland', def: 'false', desc: '`false` 啟動 X11 XFCE4；`true` 切換 Wayland `labwc` + `xwayland`。' },
    { section: 'selkies', key: 'selkies.framerate', def: '30', desc: '預設串流影格率上限（FPS）。' },
    { section: 'selkies', key: 'selkies.videoBitrate', def: '4000', desc: '預設串流視訊位元率（Kbps）。' },
    { section: 'selkies', key: 'selkies.enableBasicAuth', def: 'true', desc: '是否啟用 Selkies HTTP Basic 驗證。' },
    { section: 'xrdp', key: 'xrdp.enabled', def: 'true', desc: '啟用或停用 `xrdp`、`xrdp-sesman` 與 `rdp-ws` 服務。' },
    { section: 'xrdp', key: 'xrdp.port', def: '3389', desc: '原生 XRDP TCP 監聽埠。' },
    { section: 'xrdp', key: 'xrdp.wsPort', def: '3390', desc: '`rdp-ws` (`websocat`) WebSocket-to-RDP 代理監聽埠。' },
    { section: 'xrdp', key: 'xrdp.ingressPath', def: '/rdp', desc: 'Ingress 轉發至 `xrdp.wsPort` 的路徑前綴（Subfolder 自動加 `/<user>`）。' },
    { section: 'ssh', key: 'ssh.enabled', def: 'true', desc: '啟用或停用 Rootless `sshd` 與 `ssh-ws` 服務。' },
    { section: 'ssh', key: 'ssh.port', def: '2222', desc: 'Rootless OpenSSH TCP 埠。' },
    { section: 'ssh', key: 'ssh.wsPort', def: '2223', desc: '`ssh-ws` (`websocat`) WebSocket-to-SSH 代理監聽埠。' },
    { section: 'ssh', key: 'ssh.ingressPath', def: '/ssh', desc: 'Ingress 轉發至 `ssh.wsPort` 的路徑前綴。' },
    { section: 'gpu', key: 'gpu.enabled', def: 'true', desc: '是否配置 NVIDIA GPU / MIG；`false` 切換純 CPU 模式。' },
    { section: 'gpu', key: 'gpu.resourceName', def: 'nvidia.com/gpu', desc: 'GPU 資源名稱，支援整卡或 MIG（如 `nvidia.com/mig-1g.24gb.gfx`）。' },
    { section: 'gpu', key: 'gpu.count', def: '1', desc: '配置給每位用戶 Pod 的 GPU / MIG 數量。' },
    { section: 'gpu', key: 'gpu.nodeSelector', def: '{}', desc: '指定排程至特定 GPU 節點之 NodeSelector。' },
    { section: 'storage', key: 'storage.personalPvc.*', def: 'enabled: true, 30Gi RWO, keepOnDelete: true', desc: '用戶家目錄 `/home/ubuntu` PVC，支援 `existingClaim`、`storageClassName` 與防誤刪 `keepOnDelete`。' },
    { section: 'storage', key: 'storage.sharedIsaacPvc.*', def: 'enabled: false, 50Gi RWX', desc: '唯讀掛載 `/opt/isaac-sim`，支援 `existingClaim` 多用戶共享。' },
    { section: 'storage', key: 'storage.sharedIsaacAssetsPvc.*', def: 'enabled: false, 100Gi RWX', desc: '唯讀掛載 `/opt/isaac-sim-assets`，支援 `existingClaim` 多用戶共享。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.enabled', def: 'false', desc: '啟用 Pod 內 Rootless Docker (`mig-podman`)、客製 Seccomp 與 AppArmor Unconfined。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.seccompProfile', def: 'Localhost: podman-rootless-seccomp.json', desc: '放行無特權容器所需 `clone`/`unshare`/`mount` 系統呼叫之 Localhost Seccomp。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.appArmorProfile', def: 'type: Unconfined', desc: '啟用 `rootlessDocker` 時套用 `Unconfined`，解決 Rootless Podman `cannot clone: Operation not permitted`。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.mountTun', def: 'true', desc: '掛載 `/dev/net/tun` 供子容器網路使用。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.storage.*', def: '20Gi RWO, keepOnDelete: true', desc: 'Rootless 容器映像儲存卷，支援 `existingClaim`、`size`、`storageClassName` 與 `keepOnDelete`。' },
    { section: 'ingress', key: 'ingress.enabled', def: 'true', desc: '是否為每位用戶於同 Namespace 建立 Ingress。' },
    { section: 'ingress', key: 'ingress.routingMode', def: 'subdomain', desc: '多用戶路由模式：`subdomain` (`<user>.<baseDomain>`) 或 `subfolder` (`<baseDomain>/<user>`)。' },
    { section: 'ingress', key: 'ingress.baseDomain', def: 'robot.local', desc: '搭配 `routingMode` 自動組合之基礎網域。' },
    { section: 'ingress', key: 'ingress.host', def: '""', desc: '手動覆寫最終 Hostname（留空時依 `routingMode` + `baseDomain` 自動產生）。' },
    { section: 'ingress', key: 'ingress.proxyBodySize', def: '"4g"', desc: '設定 `nginx.ingress.kubernetes.io/proxy-body-size` 支援大型模型與資產上傳。' },
    { section: 'ingress', key: 'ingress.tls.*', def: 'enabled: false, secretName: ""', desc: '啟用 HTTPS / WSS TLS 終止與憑證 Secret。' },
    { section: 'users', key: 'users.<name>', def: '{}', desc: '多用戶覆寫表：非空時為每個鍵渲染獨立堆疊並深度合併全域預設值。' },
    { section: 'resources', key: 'resources / shmSizeLimit', def: '2–8 CPU · 4–16Gi RAM · 8Gi SHM', desc: '容器計算配額與 `/dev/shm` 記憶體型 `emptyDir` 上限。' },
    { section: 'security', key: 'podSecurityContext / containerSecurityContext', def: 'UID 1000 · drop ALL · 6 caps', desc: '非 Root `runAsUser: 1000`、`privileged: false`，僅授予 `SETUID, SETGID, CHOWN, DAC_OVERRIDE, FOWNER, AUDIT_WRITE`。' }
  ],

  repoTree: `robot-infra/
├── Dockerfile                              # 單一映像 (Ubuntu 24.04 + Selkies 2.3.0 + XRDP/WS + SSH/WS + ROS 2 + Blender 4.5)
├── README.md                               # 架構原則、快速開始與詳細指南索引
├── SPEC.md                                 # 單一 Namespace、零 Sidecar、6 Profile 驗證規格書
├── doc/                                    # 模組化 Markdown 操作指南
│   ├── selkies-rdp-ssh.md                  # Selkies / XRDP (:3389 & /rdp) / SSH (:2222 & /ssh) 指南
│   ├── ros2-rootless-docker.md             # ROS 2 FastDDS 與 Rootless Docker (mig-podman) 互通指南
│   ├── blender-isaac-sim.md                # Blender 4.5 MCP、USD 匯出與 Isaac Sim 6.2 指南
│   └── helm-multiuser-pvc.md               # Helm users.<name> 多用戶、Subdomain/Subfolder 與 By-User PVC
├── charts/
│   └── robot-infra/                        # 唯一 Helm Chart (v2.0.0, appVersion: minimal)
│       ├── Chart.yaml
│       ├── values.yaml                     # 全域預設值 + users.<name> 多用戶覆寫入口
│       ├── files/podman-rootless-seccomp.json
│       ├── examples/mig-parted-config.yaml
│       └── templates/                      # 僅 5 種 Namespace-Scoped 資源（支援 By-User 展開）
│           ├── _helpers.tpl
│           ├── deployment.yaml / service.yaml / ingress.yaml / pvc.yaml / secret.yaml
├── examples/
│   ├── users/{user1,user2}.yaml            # 多用戶覆寫範例（MIG+Docker vs 純 CPU）
│   └── manifests/{user1,user2}.yaml        # scripts/render-users.sh 預渲染之獨立 YAML
├── config/                                 # 系統環境、FastDDS、Air-Gapped Selkies、XRDP、Blender MCP 設定
│   ├── 99-robotics-env.sh / fastdds-localhost.xml
│   ├── rtc-config-airgap.json / apps-catalog-airgap.yml
│   ├── containers.conf / storage.conf / registries.conf
│   ├── 10_nvidia.json / nvidia_icd.json / nvidia_layers.json
│   ├── keyboards.xml / xfwm4.xml / labwc/* / xrdp/*
│   └── blender/99_enable_blender_mcp.py
├── scripts/                                # 啟動入口、動態帳號、多用戶渲染與 Scope 驗證腳本
│   ├── entrypoint.sh                       # CMD 入口：先同步執行 init-perms.sh，再 exec supervisord
│   ├── init-perms.sh                       # 動態重命名 UID 1000 為 USER_NAME、同步密碼與 /tmp/pod-robotics.env
│   ├── start-selkies-session.sh / start-sshd.sh
│   ├── start-xrdp-sesman.sh / start-xrdp.sh / start-rdp-ws.sh / xrdp-startwm.sh
│   ├── build-selkies-web.sh / patch-selkies-web-input.py
│   ├── mig-podman / launch-isaac-sim / install-blender-mcp.sh / blender-mcp-launch
│   ├── render-users.sh                     # 批次渲染 examples/users/*.yaml -> examples/manifests/*.yaml
│   ├── split-push-b64.sh
│   └── verify-helm-scope.sh                # 驗證 6 Profiles + Manifests 審計 + 多用戶斷言
├── supervisor/                             # 非 Root supervisord 程序定義（含 Priority 47 rdp-ws.conf）
│   ├── supervisord-nonroot.conf
│   └── init-perms.conf / selkies.conf / xrdp-sesman.conf / xrdp.conf / rdp-ws.conf / sshd.conf / ssh-ws.conf
└── docs/                                   # 互動式架構與操作手冊 (GitHub Pages / 本網站)
    ├── .nojekyll
    ├── index.html
    └── assets/handbook-data.js`
};
