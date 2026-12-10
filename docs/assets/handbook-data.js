/* robot-infra v2.0.0 (minimal) — Single-Image, Single-Chart Architecture Data */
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
    { id: 'quickstart', num: '03', title: '快速啟動與部署模式', short: '部署模式' },
    { id: 'helm-chart', num: '04', title: 'Helm Chart 與權限隔離', short: 'Helm 與安全' },
    { id: 'operations', num: '05', title: '日常連線與操作指南', short: '連線操作' },
    { id: 'blender-mcp', num: '06', title: 'Blender MCP × Isaac Sim', short: 'Blender & Isaac' },
    { id: 'verification', num: '07', title: '驗證規範與排錯指南', short: '驗證與排錯' },
    { id: 'reference', num: '08', title: '參數字典與專案結構', short: '參數參考' }
  ],

  /* Interactive SVG Topology Data — Aligned 100% with v2.0 Minimal Single-Pod Architecture */
  topology: {
    flows: [
      {
        id: 'all',
        label: '全路徑總覽',
        summary: '單一 Namespace、零 Sidecar、單一 robot-infra Pod 承載所有遠端桌面、SSH、ROS 2 與仿真工作負載。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-selkies', 'pod-xrdp', 'pod-ssh', 'pod-ros', 'pod-blender', 'pod-podman', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-client-xrdp', 'e-ingress-svc', 'e-svc-selkies', 'e-svc-ssh', 'e-svc-xrdp', 'e-selkies-ros', 'e-ros-blender', 'e-podman-gpu', 'e-pod-pvc']
      },
      {
        id: 'desktop',
        label: 'Selkies 桌面 (:8080)',
        summary: '瀏覽器經 Ingress `/` → Service `:8080` → Selkies 2.3.0 (Rust) WebRTC / WebSockets，內含兩層防卡鍵補丁與 X11/Wayland 雙模式。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-selkies', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-ingress-svc', 'e-svc-selkies', 'e-selkies-ros', 'e-pod-pvc']
      },
      {
        id: 'ssh',
        label: 'SSH / WebSocket (/ssh)',
        summary: '終端機與 VS Code Remote 可經 Ingress `/ssh` → `websocat :2223` → Rootless `sshd :2222`；或直接 Port-Forward `2222`。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-ssh', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-ingress-svc', 'e-svc-ssh', 'e-pod-pvc']
      },
      {
        id: 'xrdp',
        label: 'XRDP 桌面 (:3389)',
        summary: '原生 RDP 用戶端經 Service / Port-Forward `:3389` 連線至非 Root XRDP + `xorgxrdp`，透過 `startwm.sh` 啟動完整 XFCE4 與 ROS 2 環境。',
        activeNodes: ['client', 'svc', 'pod-xrdp', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-xrdp', 'e-svc-xrdp', 'e-pod-pvc']
      },
      {
        id: 'sim',
        label: 'ROS 2 + Blender + Isaac',
        summary: '容器內 FastDDS 鎖定 `127.0.0.1` 零干擾通訊，搭配 Blender 4.5.17 MCP (`:9876`) 與唯讀共享 Isaac Sim 6.2 PVC。',
        activeNodes: ['pod-selkies', 'pod-ros', 'pod-blender', 'pvc-storage'],
        activeEdges: ['e-selkies-ros', 'e-ros-blender', 'e-pod-pvc']
      },
      {
        id: 'podman',
        label: 'Rootless Podman / MIG',
        summary: '啟用 `rootlessDocker.enabled=true` 時套用 `podman-rootless-seccomp.json`，透過 `mig-podman` (`docker` 軟連結) 執行無特權子容器並自動穿透 NVIDIA/MIG 裝置。',
        activeNodes: ['pod-ssh', 'pod-podman', 'pvc-storage'],
        activeEdges: ['e-podman-gpu', 'e-pod-pvc']
      }
    ],

    nodes: {
      client: {
        id: 'client',
        title: '開發者用戶端',
        subtitle: 'Browser / VS Code / RDP Client',
        layer: 'External Client',
        port: 'HTTPS / WSS / TCP',
        desc: '支援現代瀏覽器（WebRTC / WebSockets）、VS Code Remote-SSH（直連或 websocat ProxyCommand）與標準 RDP 用戶端（Windows / macOS / Remmina）。',
        metrics: { cpu: 12, ram: 24, gpu: 18, cpuText: '1.2 cores', ramText: '1.9 / 8 GiB', gpuText: 'Decode 18%' },
        details: [
          'Selkies 網頁內建 Focus Guard 與卡鍵自動釋放補丁（450ms / 1200ms）',
          '內網無須外部 STUN/TURN（預設 SELKIES_AIRGAPPED=true）',
          '支援剪貼簿同步、Gamepad 與多螢幕縮放'
        ]
      },
      ingress: {
        id: 'ingress',
        title: 'Namespace Ingress',
        subtitle: 'Single-Namespace HTTP/WSS Entry',
        layer: 'Kubernetes Routing',
        port: '/ → 8080 · /ssh → 2223',
        desc: '嚴格建立於 `.Release.Namespace` 內。單一 Host（預設 `selkies.local`）同時代理桌面串流 `/` 與 WebSocket SSH `/ssh`，內建 3600 秒長連線超時設定。',
        metrics: { cpu: 4, ram: 8, gpu: 0, cpuText: '0.08 cores', ramText: '128 MiB', gpuText: 'N/A (0%)' },
        details: [
          '路徑 `/` → Service `selkies` (8080)',
          '路徑 `/ssh` → Service `ssh-ws` (2223)',
          'Nginx proxy-read/send-timeout = 3600s 防止 WebSocket 斷線'
        ]
      },
      svc: {
        id: 'svc',
        title: 'ClusterIP Service',
        subtitle: 'robot-infra (Namespace-Scoped)',
        layer: 'Kubernetes Service',
        port: '8080 · 3389 · 2222 · 2223',
        desc: '提供統一的 Namespace 內部端點與 `kubectl port-forward` 入口，依據 `values.yaml` 動態暴露 Selkies（含可選 UDP Mux）、XRDP、SSH 與 SSH-WS 連接埠。',
        metrics: { cpu: 2, ram: 3, gpu: 0, cpuText: '0.02 cores', ramText: '32 MiB', gpuText: 'N/A (0%)' },
        details: [
          '8080/TCP: Selkies Web UI & Signaling (選配 udpMuxPort/UDP)',
          '3389/TCP: XRDP 遠端桌面（xrdp.enabled=true）',
          '2222/TCP & 2223/TCP: OpenSSH 與 websocat WS 隧道'
        ]
      },
      'pod-selkies': {
        id: 'pod-selkies',
        title: 'Selkies 2.3.0 (Rust)',
        subtitle: 'Priority 40 · X11 XFCE4 / Wayland labwc',
        layer: 'Single Pod Process',
        port: ':8080 (WebRTC / WS)',
        desc: 'Rust 重寫版 Selkies 引擎，支援 NVENC 硬體編碼（H.264/H.265/VP9/AV1/JPEG）與雙層防卡鍵保護。透過 `SELKIES_WAYLAND=true` 可切換至 `labwc` + XWayland。',
        metrics: { cpu: 28, ram: 22, gpu: 34, cpuText: '2.2 / 8 cores', ramText: '3.5 / 16 GiB', gpuText: 'NVENC 34%' },
        details: [
          'Xvfb wrapper 自動附加 `-r` 停用 X11 autorepeat',
          '網頁前端載自 `/opt/selkies/web-patched` 防卡鍵補丁目錄',
          '無外部依賴：air-gapped `rtc-config.json` (`iceServers: []`)'
        ]
      },
      'pod-xrdp': {
        id: 'pod-xrdp',
        title: 'XRDP + xorgxrdp',
        subtitle: 'Priority 45/46 · Non-Root TLS 1.2/1.3',
        layer: 'Single Pod Process',
        port: ':3389 (RDP)',
        desc: '透過 `sudo-root` 啟動 `xrdp-sesman` 與 `xrdp`，移除 `pam_loginuid.so` / `pam_limits.so` 並設定 `Xwrapper.config` 讓 UID 1000 容器穩定運行 RDP 會話。',
        metrics: { cpu: 11, ram: 14, gpu: 8, cpuText: '0.9 / 8 cores', ramText: '2.2 / 16 GiB', gpuText: 'GLX 8%' },
        details: [
          '自動產生自簽 TLS 憑證 `/etc/xrdp/{cert,key}.pem`',
          '`/etc/xrdp/startwm.sh` 自動載入 `99-robotics-env.sh` 與 `/tmp/pod-robotics.env`',
          '可透過 `xrdp.enabled=false` 隨時停用'
        ]
      },
      'pod-ssh': {
        id: 'pod-ssh',
        title: 'Rootless SSH + websocat',
        subtitle: 'Priority 50/55 · Ed25519/RSA Persistent',
        layer: 'Single Pod Process',
        port: ':2222 (TCP) · :2223 (WS)',
        desc: '非 Root `sshd` 將主機金鑰持久化於 `~/.ssh/host_keys` 避免 Pod 重建後出現 Host Key 警告；`websocat v1.14.1` 將 `:2223` WebSocket 轉發至 `127.0.0.1:2222`。',
        metrics: { cpu: 3, ram: 4, gpu: 0, cpuText: '0.2 / 8 cores', ramText: '0.6 / 16 GiB', gpuText: '0%' },
        details: [
          '支援 `SSH_AUTHORIZED_KEYS` 與 `SSH_DISABLE_PASSWORD_AUTH=true`',
          '每次啟動自動重新整理 `/tmp/pod-robotics.env` 確保非互動 SSH 繼承 GPU/ROS 環境',
          '`websocat` 啟用 `--ping-interval 30` 維持穿透連線'
        ]
      },
      'pod-ros': {
        id: 'pod-ros',
        title: 'ROS 2 Jazzy + FastDDS',
        subtitle: 'MoveIt 2 · ros2_control · Localhost Lock',
        layer: 'Robotics Runtime',
        port: '127.0.0.1 (ROS_DOMAIN_ID=0)',
        desc: '預裝 ROS 2 Jazzy Desktop、MoveIt 2 與 `ros2_control`。透過 `/etc/ros/fastdds-localhost.xml` 關閉內建多播傳輸並鎖定 `127.0.0.1` 白名單，避免跨 Pod 網路風暴。',
        metrics: { cpu: 46, ram: 42, gpu: 68, cpuText: '3.7 / 8 cores', ramText: '6.7 / 16 GiB', gpuText: 'Sim/Render 68%' },
        details: [
          '預設 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp`（無需外部 Zenoh Hub）',
          '四重 Shell 入口注入環境變數（含空 PVC 與非互動指令）',
          '`launch-isaac-sim` 支援 `ISAAC_ENABLE_ROS2_BRIDGE=1` ABI 淨化'
        ]
      },
      'pod-blender': {
        id: 'pod-blender',
        title: 'Blender 4.5.17 + MCP',
        subtitle: 'Node.js 22.23.5 · mcp-for-blender 2.4.1',
        layer: '3D & AI Toolchain',
        port: '127.0.0.1:9876 (TCP MCP)',
        desc: '內建 Blender 4.5.17 LTS、Node.js 22.23.5 LTS 與 `mcp-for-blender` 2.4.1。啟動指令 `blender-mcp-launch` 搭配 `99_enable_blender_mcp.py` 離線自動啟用 Addon 與 MCP Socket。',
        metrics: { cpu: 38, ram: 36, gpu: 61, cpuText: '3.0 / 8 cores', ramText: '5.8 / 16 GiB', gpuText: 'Cycles/EEVEE 61%' },
        details: [
          '離線安全預設：`use_online_access = False`',
          '`BLENDER_MCP_AUTOSTART=1` 自動監聽 `127.0.0.1:9876`',
          '可匯出 OpenUSD / URDF 與 Isaac Sim 6.2 無縫協作'
        ]
      },
      'pod-podman': {
        id: 'pod-podman',
        title: 'Rootless Podman (mig-podman)',
        subtitle: 'docker symlink · Custom Seccomp · VFS Auto',
        layer: 'Nested Container Engine',
        port: 'Local OCI Runtime',
        desc: '當 `rootlessDocker.enabled=true` 時啟用。以單一 UID 1000 模式運作，自動偵測 K8s `/proc` 遮罩與 overlayfs 狀態（無 `/dev/fuse` 自動切 `vfs`），並穿透 NVIDIA/MIG 裝置與 X11/ROS 設定。',
        metrics: { cpu: 24, ram: 31, gpu: 45, cpuText: '1.9 / 8 cores', ramText: '5.0 / 16 GiB', gpuText: 'MIG Pass 45%' },
        details: [
          '`/usr/local/bin/docker` 指向 `/usr/local/bin/mig-podman`',
          '自動注入 `--pid=host --cgroups=no-conmon` 繞過遮罩限制',
          'Seccomp 切換為 `podman-rootless-seccomp.json`（保留 `unshare`/`mount`）'
        ]
      },
      'pvc-storage': {
        id: 'pvc-storage',
        title: 'PVCs & /dev/shm',
        subtitle: 'Personal 30Gi · Shared Isaac RO · 8Gi SHM',
        layer: 'Storage & Shared Memory',
        port: '/home/ubuntu · /opt/isaac-sim*',
        desc: '個人工作區 PVC（30Gi RWO）持久化程式碼與設定；Isaac Sim 6.2（50Gi RWX）與資產庫（100Gi RWX）以唯讀掛載共享，所有快取自動導向 `~/.isaac-sim-6.2/`；搭配 8Gi 記憶體 `/dev/shm`。',
        metrics: { cpu: 5, ram: 52, gpu: 0, cpuText: 'I/O Wait 5%', ramText: 'SHM 4.1 / 8 GiB', gpuText: 'N/A (0%)' },
        details: [
          '`personalPvc` (30Gi RWO) → `/home/ubuntu`',
          '`sharedIsaacPvc` (50Gi RWX RO) → `/opt/isaac-sim`',
          '`containers` PVC (20Gi RWO) → `/home/ubuntu/.local/share/containers`'
        ]
      }
    },

    tourSteps: [
      {
        nodeId: 'client',
        flowId: 'all',
        title: '步驟 1 / 6 — 開發者用戶端入口',
        body: '開發者可依情境自由選擇三種存取方式：瀏覽器開啟 Selkies 網頁桌面（WebRTC/WebSockets）、VS Code Remote 經由 `/ssh` WebSocket 或埠 2222 開發、或使用原生 RDP 用戶端連線至埠 3389。無需安裝任何額外代理程式。'
      },
      {
        nodeId: 'ingress',
        flowId: 'desktop',
        title: '步驟 2 / 6 — 單一 Namespace Ingress 路由',
        body: '新版 `charts/robot-infra` v2.0 嚴格遵守「零叢集層級資源」原則。單一 Namespace 內的 Ingress 透過同一個網域將 `/` 導向 Selkies (`8080`)、將 `/ssh` 導向 `websocat` (`2223`)，並配置 3600 秒超時維持長連線穩定。'
      },
      {
        nodeId: 'pod-selkies',
        flowId: 'desktop',
        title: '步驟 3 / 6 — Selkies 2.3.0 Rust 串流核心',
        body: '容器內由非 Root `supervisord` 統一管理所有程序，零 Sidecar。Selkies 2.3.0 Rust 版消除了舊版 Python watchdog 限制，並內建「Xvfb `-r` + 前端 Focus Guard」雙層防卡鍵機制，支援 X11 XFCE4 與 Wayland `labwc` 切換。'
      },
      {
        nodeId: 'pod-ssh',
        flowId: 'ssh',
        title: '步驟 4 / 6 — Rootless SSH 與 WebSocket 隧道',
        body: '`start-sshd.sh` 以 UID 1000 運行 OpenSSH (`:2222`) 並將主機金鑰保存於個人 PVC `~/.ssh/host_keys`。搭配 `websocat v1.14.1` (`:2223`)，即使企業防火牆封鎖 TCP 22，仍可透過 HTTPS `/ssh` 無痛使用 VS Code Remote。'
      },
      {
        nodeId: 'pod-ros',
        flowId: 'sim',
        title: '步驟 5 / 6 — ROS 2 Jazzy 與 Blender MCP 工具鏈',
        body: '移除舊版 Zenoh Hub 與多餘中介層後，ROS 2 Jazzy 透過 `fastdds-localhost.xml` 鎖定 `127.0.0.1` 執行本機零干擾通訊。同容器預裝 Blender 4.5.17 LTS、Node.js 22.23.5 與 `mcp-for-blender` 2.4.1 (`:9876`)，可直接串接 AI 建模與 Isaac Sim 6.2。'
      },
      {
        nodeId: 'pvc-storage',
        flowId: 'podman',
        title: '步驟 6 / 6 — 共享唯讀儲存與 Rootless Podman',
        body: '多使用者可透過 `ReadWriteMany` + `readOnly: true` 共享 50Gi Isaac Sim 主程式與 100Gi 資產庫，由 `launch-isaac-sim` 將寫入快取導向個人 PVC。若需在 Pod 內建置容器，啟用 `rootlessDocker` 即掛載 20Gi 儲存卷與客製 Seccomp Profile。'
      }
    ]
  },

  /* Supervisord Process & Port Matrix */
  processes: [
    { priority: '1', name: 'init-perms', port: '—', trigger: '啟動一次（autorestart=false）', role: '初始化 `/home/ubuntu` skel、同步使用者密碼（`PASSWD` / `SELKIES_BASIC_AUTH_PASSWORD`）與權限修復。' },
    { priority: '40', name: 'selkies', port: '8080 / TCP (選配 UDP Mux)', trigger: '常駐（start-selkies-session.sh）', role: '啟動 Selkies 2.3.0 Rust、Xvfb (`-r`) 或 Wayland `labwc`，提供 WebRTC/WebSockets 桌面。' },
    { priority: '45', name: 'xrdp-sesman', port: '內部 Unix/TCP', trigger: 'XRDP_ENABLED=true', role: '透過 `sudo-root` 啟動 XRDP Session Manager，建立 Xorgxrdp 顯示會話。' },
    { priority: '46', name: 'xrdp', port: '3389 / TCP', trigger: 'XRDP_ENABLED=true', role: '透過 `sudo-root` 監聽 TLS 1.2/1.3 RDP 連線，會話透過 `/etc/xrdp/startwm.sh` 進入 XFCE4。' },
    { priority: '50', name: 'sshd', port: '2222 / TCP', trigger: 'SSH_ENABLED=true', role: 'Rootless OpenSSH 服務，持久化 `~/.ssh/host_keys` 並更新 `/tmp/pod-robotics.env`。' },
    { priority: '55', name: 'ssh-ws', port: '2223 / TCP', trigger: 'SSH_ENABLED=true', role: '`websocat v1.14.1` 二進位代理，將 Ingress `/ssh` WebSocket 轉發至 `127.0.0.1:2222`。' },
    { priority: 'On-Demand', name: 'blender-mcp', port: '9876 / TCP (127.0.0.1)', trigger: 'blender-mcp-launch', role: '啟動 Blender 4.5.17 並由 `99_enable_blender_mcp.py` 離線開啟 MCP TCP Socket。' }
  ],

  /* Chapter 2: Deep Dive Subsystems */
  subsystems: [
    {
      id: 'selkies-rust',
      tag: 'REMOTE DESKTOP · :8080',
      title: 'Selkies 2.3.0 (Rust) 與雙層防卡鍵保護',
      summary: '從舊版 Python/GStreamer 重構為官方 Rust `.deb` 套件，具備低延遲 NVENC 編碼、完全離線 Air-Gapped 預設值與 X11/Wayland 雙會話模式。',
      bullets: [
        'Layer 1（伺服端 X11）：`/opt/selkies/libexec/selkies/Xvfb` 包裝腳本強制注入 `-r` 停用 X11 自動連發，並配合 `config/keyboards.xml` 鎖定 XFCE4 設定。',
        'Layer 2（前端瀏覽器）：建置階段執行 `scripts/build-selkies-web.sh` + `scripts/patch-selkies-web-input.py` 產出 `/opt/selkies/web-patched`，加入 `document.hasFocus()` 保護、非修飾鍵 450ms（單鍵）/ 1200ms（多鍵）逾時自動釋放、IME `Unidentified` 清理與游標移動修飾鍵同步修復。',
        'Air-Gapped 預設：`SELKIES_AIRGAPPED=true`、`/etc/selkies/rtc-config.json`（`iceServers: []`）、`/etc/selkies/apps-catalog.yml`，內網零外連逾時。',
        '編碼器清單：`h264enc,h265enc,vp9enc,av1enc,jpeg`（已移除 2.3.0 不再提供的 `h264enc-striped`）；可透過 `SELKIES_WAYLAND=true` 切換至 `labwc` + `xwayland`。'
      ],
      snippetTitle: 'scripts/start-selkies-session.sh 核心啟動參數',
      snippet: `SELKIES_WEB_ROOT=/opt/selkies/web-patched
SELKIES_MODE=webrtc              # 或 websockets (CPU 模式推薦)
SELKIES_ENABLE_DUAL_MODE=true    # 同時支援 WebRTC 與 WebSockets
SELKIES_AIRGAPPED=true           # 停用外部 STUN/TURN 與線上目錄
SELKIES_WAYLAND=false            # true 時切換 --wayland-session=labwc`
    },
    {
      id: 'xrdp-nonroot',
      tag: 'RDP PROTOCOL · :3389',
      title: '非 Root 容器內的 XRDP + xorgxrdp 會話',
      summary: '為習慣原生 Windows 遠端桌面、macOS Windows App 或 Remmina 的開發者提供第二條低耗能桌面通道，且完全符合 Pod UID 1000 安全規範。',
      bullets: [
        '建置階段預先註解 PAM 中的 `pam_loginuid.so` 與 `pam_limits.so`，並於 `/etc/X11/Xwrapper.config` 設定 `allowed_users=anybody`、`needs_root_rights=no`。',
        '啟動腳本 `start-xrdp-sesman.sh` (priority 45) 與 `start-xrdp.sh` (priority 46) 透過限定權限的 `sudo-root` 執行並自動產生 `/etc/xrdp/{cert,key}.pem`（TLS 1.2/1.3）。',
        '會話入口 `/etc/xrdp/startwm.sh` 會設定 `XRDP_SESSION=1`、`XDG_SESSION_TYPE=x11`，並主動載入 `/etc/profile.d/99-robotics-env.sh` 與 `/tmp/pod-robotics.env`，確保開啟終端機即可使用 `ros2` 與 GPU。'
      ],
      snippetTitle: 'config/xrdp/xrdp.ini 安全與顯示重點',
      snippet: `port=3389
security_layer=tls
ssl_protocols=TLSv1.2, TLSv1.3
max_bpp=32
# 會話登入後執行 /etc/xrdp/startwm.sh -> startxfce4`
    },
    {
      id: 'ssh-ws',
      tag: 'TERMINAL & IDE · :2222 / :2223',
      title: 'Rootless OpenSSH 與 websocat /ssh 隧道',
      summary: '兼顧傳統 TCP SSH 與僅開放 HTTP/HTTPS 443 埠的企業 Kubernetes 網路環境，讓 VS Code Remote-SSH 無論內外網都能穩定連線。',
      bullets: [
        '`start-sshd.sh` 以非 Root 身份在 `0.0.0.0:2222` 運行 `sshd -D -e`，自動將 Ed25519 與 RSA-4096 主機金鑰保存至 `~/.ssh/host_keys`，Pod 重建不變動指紋。',
        '支援 `SSH_AUTHORIZED_KEYS`（自動寫入 `~/.ssh/authorized_keys`）與 `SSH_DISABLE_PASSWORD_AUTH=true` 強化金鑰認證。',
        '`ssh-ws` 以 `websocat v1.14.1 --binary --exit-on-eof --ping-interval 30` 監聽 `:2223` 並轉發至 `127.0.0.1:2222`，配合 Ingress `/ssh` 路徑達成零額外 LoadBalancer 連線。'
      ],
      snippetTitle: 'supervisor/ssh-ws.conf 隧道命令',
      snippet: `command=/usr/local/bin/websocat --binary --exit-on-eof --ping-interval 30 \\
  ws-l:0.0.0.0:2223 tcp:127.0.0.1:2222`
    },
    {
      id: 'ros2-fastdds',
      tag: 'ROBOTICS MIDDLEWARE · 127.0.0.1',
      title: 'ROS 2 Jazzy 本機隔離 FastDDS 與四重環境注入',
      summary: '捨棄舊版跨 Pod Zenoh Hub 與 CycloneDDS 維護負擔，回歸 ROS 2 Jazzy 原生 FastDDS (`rmw_fastrtps_cpp`) 搭配嚴格的本機回環白名單。',
      bullets: [
        '`/etc/ros/fastdds-localhost.xml` 設定 `<useBuiltinTransports>false</useBuiltinTransports>`，僅啟用單一 `UDPv4` Transport 且 `<interfaceWhiteList><address>127.0.0.1</address></interfaceWhiteList>`。',
        '搭配 `ROS_AUTOMATIC_DISCOVERY_RANGE=LOCALHOST` 與可自訂的 `ROS_DOMAIN_ID`（預設 `0`），確保同一叢集的多個開發者 Pod 絕不互相汙染 Topic。',
        '四重 Shell 入口注入（`/etc/profile.d/99-robotics-env.sh`、`/etc/bash.bashrc`、`/etc/environment`、`BASH_ENV`）：即使全新空白個人 PVC 掛載於 `/home/ubuntu` 或執行非互動 `ssh ... "ros2 topic list"`，所有 ROS 2 與顯示變數依然自動就位。'
      ],
      snippetTitle: 'config/fastdds-localhost.xml 核心片段',
      snippet: `<transport_descriptor>
  <transport_id>localhost_udp</transport_id>
  <type>UDPv4</type>
  <interfaceWhiteList>
    <address>127.0.0.1</address>
  </interfaceWhiteList>
</transport_descriptor>`
    },
    {
      id: 'rootless-podman',
      tag: 'NESTED CONTAINERS · mig-podman',
      title: 'Rootless Podman (`docker` 別名) 與自動環境適應',
      summary: '無需 `privileged: true` 也不需要 Docker-in-Docker Sidecar，透過單一 UID Rootless Podman 搭配客製 Seccomp Profile 安全運行開發子容器。',
      bullets: [
        '鏡像建置時清空 `/etc/subuid` 與 `/etc/subgid` 並於 `config/storage.conf` 啟用 `ignore_chown_errors = "true"`，實現零 userns 映射依賴的單一 UID 模式。',
        '包裝指令 `/usr/local/bin/mig-podman`（軟連結為 `/usr/local/bin/docker`）具備三項自動適應：(1) 偵測 `~/.local/share/containers` 位於 overlayfs 且無 `/dev/fuse` 時自動切換 `--storage-driver vfs`；(2) 偵測 K8s `/proc/*` 遮罩時自動加入 `--pid=host --cgroups=no-conmon`；(3) 自動掛載 NVIDIA/MIG 裝置、Vulkan/EGL ICD、X11 與 `fastdds-localhost.xml`。',
        'Helm 啟用 `rootlessDocker.enabled=true` 時自動將 Pod Seccomp 切換為 `podman-rootless-seccomp.json` 並掛載獨立 20Gi PVC 避開 overlay-on-overlay。'
      ],
      snippetTitle: '透過 docker / mig-podman 執行 GPU ROS 子容器',
      snippet: `# docker 已指向 /usr/local/bin/mig-podman
docker run --rm --gpus all ros:jazzy ros2 topic list
mig-podman info --format '{{.Store.GraphDriverName}}'`
    },
    {
      id: 'isaac-mig',
      tag: 'SIMULATION & GPU · ISAAC SIM 6.2',
      title: 'NVIDIA MIG 切分與共享唯讀 Isaac Sim 6.2',
      summary: '支援完整 GPU、NVIDIA MIG 切片（如 `nvidia.com/mig-1g.5gb` 或 RTX PRO 6000 切片）與純 CPU 模式，並透過 RWX 唯讀 PVC 讓多人共享同一份 150Gi 仿真檔案。',
      bullets: [
        '`storage.sharedIsaacPvc` (50Gi RWX) 與 `storage.sharedIsaacAssetsPvc` (100Gi RWX) 以 `readOnly: true` 掛載於 `/opt/isaac-sim` 與 `/opt/isaac-sim-assets`。',
        '啟動器 `scripts/launch-isaac-sim` 自動將 Kit 資料、Shader、GL、CUDA、Warp、Mesa 與 XDG 快取全部重定向至可寫入的個人 PVC `~/.isaac-sim-6.2/`。',
        '強制鎖定 NVIDIA Vulkan/EGL ICD（`nvidia_icd.json`、`nvidia_layers.json`、`10_nvidia.json`），避免軟體渲染器 llvmpipe 搶佔裝置。',
        '啟用 `ISAAC_ENABLE_ROS2_BRIDGE=1` 時，自動從 `LD_LIBRARY_PATH` 清除 `/opt/ros/*`，避免系統 Jazzy 與 Isaac 內建 ROS 2 函式庫發生 ABI 衝突。'
      ],
      snippetTitle: 'launch-isaac-sim 常用啟動方式',
      snippet: `# 啟動 Isaac Sim GUI（自動鎖定 Vulkan ICD 與個人快取）
launch-isaac-sim

# 啟用 Isaac Sim 內建 ROS 2 Bridge（自動隔離 LD_LIBRARY_PATH）
ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim`
    }
  ],

  /* Chapter 3: Interactive Deployment Profiles (matches README.md & verify-helm-scope.sh) */
  deployProfiles: [
    {
      id: 'docker-local',
      name: '0. 本機 Docker (GPU)',
      badge: '單機開發',
      gpu: 'All Host GPUs (--gpus all)',
      transport: 'Selkies WebRTC (:8080) + XRDP (:3389) + SSH (:2222)',
      desc: '無需 Kubernetes 叢集，直接在具備 NVIDIA Container Toolkit 的工作站一鍵啟動完整環境。',
      command: `docker run -d --name robot-infra \\
  --gpus all --shm-size=8g \\
  -p 8080:8080 -p 3389:3389 -p 2222:2222 \\
  -e NVIDIA_DRIVER_CAPABILITIES=all \\
  -e SELKIES_BASIC_AUTH_USER=developer \\
  -e SELKIES_BASIC_AUTH_PASSWORD=changeme \\
  -e PASSWD=changeme \\
  docker.io/fritingo/robot-infra:minimal`,
      notes: [
        '無 GPU 主機可移除 `--gpus all` 並加上 `-e SELKIES_MODE=websockets`',
        '掛載個人目錄可加上 `-v $PWD/workspace:/home/ubuntu/workspace`'
      ]
    },
    {
      id: 'default-gpu',
      name: '1. Helm 預設 GPU',
      badge: 'verify-profile #1',
      gpu: 'nvidia.com/gpu: 1',
      transport: 'WebRTC (:8080) · Ingress `/` & `/ssh`',
      desc: '標準單一 Namespace Kubernetes 部署，掛載 30Gi 個人 PVC 與 8Gi `/dev/shm`，套用 `RuntimeDefault` Seccomp。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set user.auth.password="your-secure-password" \\
  --set ingress.host="robot-dev.example.com"`,
      notes: [
        '零叢集資源：所有 Deployment / Service / Ingress / PVC / Secret 皆位於 `robot-dev`',
        '生產環境建議改用 `--set user.auth.existingSecret="my-robot-auth"` 避免密碼進入 Helm release values'
      ]
    },
    {
      id: 'cpu-websockets',
      name: '2. 純 CPU + WebSockets',
      badge: 'verify-profile #3',
      gpu: '無 GPU (gpu.enabled=false)',
      transport: 'WebSockets (:8080) · 免 UDP 埠',
      desc: '適用於無 GPU 節點、僅進行 ROS 2 演算法開發、或是受限網路無法使用 WebRTC UDP 的環境。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set gpu.enabled=false \\
  --set selkies.mode=websockets \\
  --set user.auth.password="your-secure-password"`,
      notes: [
        '完全透過 TCP/HTTP/WebSocket 傳輸畫面，穿透性最佳',
        '自動略過 `nvidia.com/gpu` 資源請求與 GPU nodeSelector'
      ]
    },
    {
      id: 'mig-rootless-docker',
      name: '3. NVIDIA MIG + Rootless 容器',
      badge: 'verify-profile #2',
      gpu: 'nvidia.com/mig-1g.5gb: 1',
      transport: 'WebRTC (:8080) + 20Gi Containers PVC',
      desc: '多人高密度共享單張實體卡（如 A100/H100/RTX PRO 6000），同時在 Pod 內安全執行 `docker` / `mig-podman`。',
      command: `# 1. (選配) 參考 charts/robot-infra/examples/mig-parted-config.yaml 切分節點 MIG
# 2. 節點需預先放置 /var/lib/kubelet/seccomp/podman-rootless-seccomp.json
helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set gpu.resourceName=nvidia.com/mig-1g.5gb \\
  --set rootlessDocker.enabled=true \\
  --set user.auth.password="your-secure-password"`,
      notes: [
        '啟用 `rootlessDocker.enabled=true` 會自動建立 20Gi `containers` PVC 並掛載 `/dev/net/tun`',
        'Pod `seccompProfile` 自動從 `RuntimeDefault` 切換為 `Localhost: podman-rootless-seccomp.json`'
      ]
    },
    {
      id: 'isaac-pvcs',
      name: '4. 共享 Isaac Sim 6.2 PVCs',
      badge: 'verify-profile #4',
      gpu: 'nvidia.com/gpu: 1 (需支援 Vulkan/RTX)',
      transport: 'WebRTC (:8080) + 唯讀 RWX 掛載',
      desc: '掛載跨使用者共享的 50Gi Isaac Sim 主程式與 100Gi 資產庫，大幅節省叢集儲存空間與映像體積。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set storage.sharedIsaacPvc.enabled=true \\
  --set storage.sharedIsaacAssetsPvc.enabled=true \\
  --set storage.sharedIsaacPvc.existingClaim="shared-isaac-sim" \\
  --set storage.sharedIsaacAssetsPvc.existingClaim="shared-isaac-assets"`,
      notes: [
        '兩個共享 PVC 在 Deployment 中皆以 `readOnly: true` 掛載，防止單一開發者誤改主程式',
        '若未指定 `existingClaim`，Chart 會在當前 Namespace 建立 50Gi / 100Gi `ReadWriteMany` PVC'
      ]
    }
  ],

  /* Chapter 4: Helm Resources & Security */
  helmResources: [
    { kind: 'Deployment', file: 'templates/deployment.yaml', scope: 'Namespace', details: '單副本 (`replicas: 1`)、`strategy: Recreate`（避免 RWO PVC 鎖定衝突）、單一 `robot-infra` 容器（零 Sidecar），含 `/api/health` readiness/liveness probe。' },
    { kind: 'Service', file: 'templates/service.yaml', scope: 'Namespace', details: 'ClusterIP 服務，固定提供 `selkies` (`8080`)，依開關動態加入 `selkies-udp` (`udpMuxPort`)、`xrdp` (`3389`)、`ssh` (`2222`)、`ssh-ws` (`2223`)。' },
    { kind: 'Ingress', file: 'templates/ingress.yaml', scope: 'Namespace', details: '條件啟用（`ingress.enabled=true`），單一 Host 映射 `/` → `8080` 與 `/ssh` → `2223`，可選 TLS Secret 與客製 Annotations。' },
    { kind: 'PersistentVolumeClaim', file: 'templates/pvc.yaml', scope: 'Namespace', details: '依設定按需建立最多 4 種 PVC：`personal` (30Gi RWO)、`containers` (20Gi RWO)、`isaac` (50Gi RWX)、`isaac-assets` (100Gi RWX)；支援 `existingClaim` 復用。' },
    { kind: 'Secret', file: 'templates/secret.yaml', scope: 'Namespace', details: '當 `user.auth.existingSecret` 為空時自動建立 `Opaque` Secret，存放 `username` 與 `password` 並注入容器環境變數。' }
  ],

  pvcMounts: [
    { name: 'personalPvc', defaultOn: '啟用 (30Gi RWO)', mountPath: '/home/ubuntu', access: 'Read-Write', purpose: '持久化程式碼、ROS workspace、SSH host keys (`~/.ssh/host_keys`) 與 Isaac 個人快取 (`~/.isaac-sim-6.2/`)。' },
    { name: 'sharedIsaacPvc', defaultOn: '停用 (50Gi RWX)', mountPath: '/opt/isaac-sim', access: 'Read-Only', purpose: '多開發者共享的 NVIDIA Isaac Sim 6.2 執行檔與 Kit 套件，唯讀掛載防止覆寫。' },
    { name: 'sharedIsaacAssetsPvc', defaultOn: '停用 (100Gi RWX)', mountPath: '/opt/isaac-sim-assets', access: 'Read-Only', purpose: '共享 USD 場景、機器人模型與材質資產庫，供 `launch-isaac-sim` 讀取。' },
    { name: 'rootlessDocker.storage', defaultOn: '停用 (20Gi RWO)', mountPath: '/home/ubuntu/.local/share/containers', access: 'Read-Write', purpose: '提供 Podman 專屬檔案系統，避免在容器根目錄 overlayfs 上層疊寫入。' },
    { name: 'dshm (emptyDir)', defaultOn: '啟用 (8Gi Memory)', mountPath: '/dev/shm', access: 'Read-Write', purpose: '供 Selkies 影像緩衝、Chromium/Blender 與 FastDDS 共享記憶體使用。' }
  ],

  /* Chapter 5: Daily Operations Commands */
  operationsTabs: [
    {
      id: 'web',
      label: 'Selkies 網頁桌面',
      title: '透過 Ingress 或 Port-Forward 存取 Selkies 2.3.0',
      steps: [
        {
          label: '方式 A：透過 Ingress 瀏覽器開啟',
          code: `# 確認 Ingress Host 與狀態
kubectl -n robot-dev get ingress

# 瀏覽器開啟（預設帳號 developer / 密碼見 user.auth.password）
# http://selkies.local/`
        },
        {
          label: '方式 B：無 Ingress 時使用 Port-Forward',
          code: `kubectl -n robot-dev port-forward svc/robot-infra 8080:8080
# 瀏覽器開啟 http://127.0.0.1:8080/`
        },
        {
          label: '切換至 Wayland (labwc) 會話模式',
          code: `helm upgrade robot-infra charts/robot-infra \\
  --namespace robot-dev --reuse-values \\
  --set selkies.wayland=true`
        }
      ]
    },
    {
      id: 'ssh',
      label: 'SSH 與 VS Code',
      title: '標準 TCP 2222 與 WebSocket /ssh 雙模式連線',
      steps: [
        {
          label: '方式 A：Port-Forward 直連 TCP 2222',
          code: `kubectl -n robot-dev port-forward svc/robot-infra 2222:2222
ssh -p 2222 ubuntu@127.0.0.1`
        },
        {
          label: '方式 B：透過 Ingress /ssh + websocat（適用 VS Code Remote-SSH）',
          code: `# 寫入本機 ~/.ssh/config（需於本機安裝 websocat）
Host robot-dev
  HostName selkies.local
  User ubuntu
  ProxyCommand websocat --binary wss://%h/ssh
  # 若未啟用 TLS 則改用 ws://%h/ssh`
        },
        {
          label: '驗證非互動 SSH 是否自動載入 ROS 2 環境',
          code: `ssh -p 2222 ubuntu@127.0.0.1 "which ros2 && echo ROS_DOMAIN_ID=\$ROS_DOMAIN_ID && env | grep RMW"`
        }
      ]
    },
    {
      id: 'xrdp',
      label: 'XRDP (:3389)',
      title: '使用原生 RDP 用戶端連線至 XFCE4 桌面',
      steps: [
        {
          label: '建立本機 3389 通道並連線',
          code: `kubectl -n robot-dev port-forward svc/robot-infra 3389:3389

# Windows: mstsc -> 127.0.0.1:3389
# macOS:   Windows App -> 127.0.0.1:3389
# Linux:   xfreerdp /v:127.0.0.1:3389 /u:ubuntu /cert:ignore`
        },
        {
          label: '檢查容器內 XRDP 服務狀態與日誌',
          code: `kubectl -n robot-dev exec deploy/robot-infra -- \\
  supervisorctl -c /etc/supervisord.conf status xrdp xrdp-sesman`
        }
      ]
    },
    {
      id: 'ros-podman',
      label: 'ROS 2 與 Podman',
      title: 'ROS 2 本機通訊測試與 Rootless 子容器',
      steps: [
        {
          label: '驗證 FastDDS Localhost 隔離',
          code: `# 容器終端機內執行
echo "RMW=$RMW_IMPLEMENTATION"
echo "FASTRTPS_DEFAULT_PROFILES_FILE=$FASTRTPS_DEFAULT_PROFILES_FILE"
ros2 run demo_nodes_cpp talker &
ros2 topic list`
        },
        {
          label: '使用 docker / mig-podman 執行子容器（需啟用 rootlessDocker）',
          code: `# docker 已軟連結至 mig-podman，自動處理 /proc 遮罩與 GPU/MIG 傳遞
docker images
docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi`
        }
      ]
    }
  ],

  /* Chapter 7: Verification Checklist & Troubleshooting */
  verificationItems: [
    {
      id: 'chk-helm-scope',
      group: 'A. Helm Chart 靜態與 Scope 驗證（官方腳本）',
      title: '執行 scripts/verify-helm-scope.sh 驗證全部 4 組 Profile',
      cmd: 'bash scripts/verify-helm-scope.sh',
      expect: '依序對 default-gpu、mig-rootless-docker、cpu-websockets、isaac-pvcs 執行 helm lint + helm template，斷言 0 cluster-scoped kinds 且 100% metadata.namespace 一致。'
    },
    {
      id: 'chk-pod-security',
      group: 'A. Helm Chart 靜態與 Scope 驗證（官方腳本）',
      title: '確認零 Sidecar 與非 Root UID 1000 運行狀態',
      cmd: 'kubectl -n robot-dev get pod -o jsonpath="{.items[0].spec.containers[*].name}" && kubectl -n robot-dev exec deploy/robot-infra -- id',
      expect: '僅回傳單一容器 `robot-infra`，且 `id` 為 `uid=1000(ubuntu) gid=1000(ubuntu)`。'
    },
    {
      id: 'chk-supervisor',
      group: 'B. 執行期核心服務冒煙測試',
      title: '確認 supervisord 全部程序狀態正常且健康端點回應 200',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- sh -c "supervisorctl -c /etc/supervisord.conf status && curl -sf http://127.0.0.1:8080/api/health"',
      expect: '`init-perms` 為 EXITED，`selkies`、`xrdp-sesman`、`xrdp`、`sshd`、`ssh-ws` 為 RUNNING；`/api/health` 回傳 HTTP 200。'
    },
    {
      id: 'chk-selkies-patch',
      group: 'B. 執行期核心服務冒煙測試',
      title: '驗證 Selkies 2.3.0 雙層防卡鍵補丁與 Air-Gapped 設定',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- sh -c "grep -n \'\\-r\' /opt/selkies/libexec/selkies/Xvfb && ls -d /opt/selkies/web-patched && cat /etc/selkies/rtc-config.json"',
      expect: 'Xvfb 包裝檔含 `-r`、存在 `/opt/selkies/web-patched` 且 `rtc-config.json` 中 `iceServers` 為空陣列 `[]`。'
    },
    {
      id: 'chk-ros-fastdds',
      group: 'C. ROS 2、GPU 與工具鏈測試',
      title: '確認 ROS 2 Jazzy FastDDS 鎖定 127.0.0.1 且無外部干擾',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- bash -lc "echo $RMW_IMPLEMENTATION && grep 127.0.0.1 $FASTRTPS_DEFAULT_PROFILES_FILE && ros2 doctor --report | head -n 12"',
      expect: '`rmw_fastrtps_cpp` 指向 `/etc/ros/fastdds-localhost.xml`，且含 `127.0.0.1` 白名單。'
    },
    {
      id: 'chk-gpu-vulkan',
      group: 'C. ROS 2、GPU 與工具鏈測試',
      title: '驗證 NVIDIA GPU / MIG 與 Vulkan ICD 鎖定',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- bash -lc "nvidia-smi -L && vulkaninfo --summary 2>/dev/null | grep -E \'deviceName|driverName\'"',
      expect: '列出指派之實體 GPU 或 MIG Slice，且 Vulkan 驅動為 NVIDIA 而非 llvmpipe。'
    },
    {
      id: 'chk-blender-mcp',
      group: 'C. ROS 2、GPU 與工具鏈測試',
      title: '驗證 Blender 4.5.17、Node.js 22.23.5 與 mcp-for-blender',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- bash -lc "blender --version | head -n 1 && node -v && which blender-mcp-launch"',
      expect: '回報 Blender 4.5.17 LTS、Node `v22.23.5` 與 `/usr/local/bin/blender-mcp-launch`。'
    },
    {
      id: 'chk-mig-podman',
      group: 'C. ROS 2、GPU 與工具鏈測試',
      title: '（若啟用 rootlessDocker）驗證 mig-podman 驅動與子容器執行',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra -- bash -lc "docker info --format \'{{.Store.GraphDriverName}}\' && docker run --rm alpine:3.20 echo ok"',
      expect: '回傳 `overlay` 或自動降級之 `vfs`，並成功輸出 `ok`。'
    }
  ],

  troubleshooting: [
    {
      category: '輸入與串流',
      symptom: '瀏覽器遠端桌面切換視窗或中文輸入法時出現按鍵連發卡死',
      cause: 'WebRTC/WebSocket 在視窗失焦或 IME composition 期間可能遺失 keyup 事件，X11 server 若開啟 autorepeat 會持續觸發重複字元。',
      fix: '本版本已內建雙層修復：確認容器內 `SELKIES_WEB_ROOT=/opt/selkies/web-patched` 未被覆蓋，且 `/opt/selkies/libexec/selkies/Xvfb` 包裝腳本保留 `-r` 參數。前端超過 450ms（單鍵）或 1200ms（多鍵）無重複事件即自動補送 keyup。'
    },
    {
      category: '網路與連線',
      symptom: '內網/防火牆環境下 WebRTC 畫面長時間黑屏或 ICE 無法連線',
      cause: '企業防火牆常封鎖隨機 UDP 連接埠；若未開啟單一 UDP Mux 埠或改用 WebSockets，WebRTC 媒體流無法建立。',
      fix: '做法 1：切為 TCP 穿透模式 `--set selkies.mode=websockets`。做法 2：固定單一 UDP 埠 `--set selkies.udpMuxPort=3478` 並視需要填入 `selkies.publicIpOverride`。'
    },
    {
      category: 'Rootless Podman',
      symptom: 'Pod 內執行 docker/podman 出現 `/proc/acpi` 遮罩錯誤或 overlayfs 無法掛載',
      cause: 'Kubernetes 預設為非特權容器遮罩部分 `/proc` 路徑；若未掛載專屬 PVC，`~/.local/share/containers` 位於容器根目錄 overlayfs 且缺乏 `/dev/fuse`。',
      fix: '請一律使用預裝的 `docker` / `mig-podman` 包裝指令（會自動偵測並附加 `--pid=host --cgroups=no-conmon` 與降級 `--storage-driver vfs`），並在 Helm 啟用 `--set rootlessDocker.enabled=true` 以掛載 20Gi 專屬 PVC 與 `podman-rootless-seccomp.json`。'
    },
    {
      category: '環境變數',
      symptom: '掛載全新空白個人 PVC 後，非互動 SSH 找不到 `ros2` 或 `DISPLAY`',
      cause: '空白 PVC 會覆蓋容器原始 `/home/ubuntu/.bashrc`，導致僅寫在使用者家目錄的環境初始化失效。',
      fix: 'v2.0 已透過 `init-perms` 補齊 skel 並建立四重系統級入口（`/etc/profile.d/99-robotics-env.sh`、`/etc/bash.bashrc`、`/etc/environment`、`BASH_ENV`），搭配 `start-sshd.sh` 更新 `/tmp/pod-robotics.env`。若仍缺失，檢查 `init-perms` 是否正常 EXITED。'
    },
    {
      category: 'Isaac Sim 6.2',
      symptom: '啟動 Isaac Sim 報錯權限不足（Read-only file system）或 ROS 2 Bridge 崩潰',
      cause: '共享 `/opt/isaac-sim` 為唯讀掛載，直接呼叫原生執行檔會嘗試寫入快取；直接啟用 ROS 2 Bridge 會與系統 `/opt/ros/jazzy` 的 `LD_LIBRARY_PATH` 發生 ABI 衝突。',
      fix: '一律透過 `launch-isaac-sim` 啟動（自動將快取導向 `~/.isaac-sim-6.2/` 並鎖定 NVIDIA Vulkan ICD）；使用橋接器時加上 `ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim` 自動清理 `LD_LIBRARY_PATH`。'
    },
    {
      category: 'XRDP',
      symptom: 'XRDP 登入後立即黑屏閃退或無法啟動 Xorgxrdp',
      cause: '在非 Root 容器內，標準 PAM 模組 `pam_loginuid.so` / `pam_limits.so` 或 `Xwrapper.config` 權限不足會中止會話。',
      fix: '確認使用者密碼已由 `init-perms` 同步（`PASSWD` 與 `user.auth.password` 一致），並檢視 `/var/log/xrdp.log` 與 `supervisorctl status xrdp xrdp-sesman`。'
    }
  ],

  /* Chapter 8: Complete values.yaml & ENV Reference Dictionary */
  valuesReference: [
    { section: 'user', key: 'user.name', def: 'developer', desc: '顯示用使用者標籤與預設識別名稱（容器實際 Linux 帳號為 UID 1000 `ubuntu`）。' },
    { section: 'user', key: 'user.timezone', def: 'UTC', desc: '注入 `TZ` 環境變數，設定容器時區（例如 `Asia/Taipei`）。' },
    { section: 'user', key: 'user.rosDomainId', def: '0', desc: '注入 `ROS_DOMAIN_ID`，搭配 `fastdds-localhost.xml` 隔離本機 ROS 2 通訊域。' },
    { section: 'user', key: 'user.auth.username', def: 'developer', desc: 'Selkies Basic Auth 登入帳號（未指定 `existingSecret` 時生效）。' },
    { section: 'user', key: 'user.auth.password', def: 'changeme', desc: '同時作為 Selkies Basic Auth 與容器 `ubuntu` (SSH/XRDP) 密碼。' },
    { section: 'user', key: 'user.auth.existingSecret', def: '""', desc: '引用同 Namespace 既有 Secret（需含 `username`、`password` 鍵），省略時由 Chart 自動建立。' },
    { section: 'image', key: 'image.repository', def: 'docker.io/fritingo/robot-infra', desc: '統一單一映像儲存庫位置。' },
    { section: 'image', key: 'image.tag', def: 'minimal', desc: '現行極簡單一架構版本標籤。' },
    { section: 'image', key: 'image.pullPolicy', def: 'IfNotPresent', desc: 'Kubernetes 映像拉取策略（離線內網環境建議維持 `IfNotPresent` 或 `Never`）。' },
    { section: 'selkies', key: 'selkies.port', def: '8080', desc: 'Selkies 2.3.0 Web UI 與 Signaling 監聽埠。' },
    { section: 'selkies', key: 'selkies.mode', def: 'webrtc', desc: '串流傳輸模式：`webrtc`（低延遲）或 `websockets`（純 TCP 穿透 / CPU 推薦）。' },
    { section: 'selkies', key: 'selkies.udpMuxPort', def: '0', desc: '大於 0 時啟用單一固定 UDP Mux 埠並於 Service 暴露對應 UDP Port。' },
    { section: 'selkies', key: 'selkies.publicIpOverride', def: '""', desc: 'NAT 環境下指定給 WebRTC ICE Candidate 的外部 IP。' },
    { section: 'selkies', key: 'selkies.wayland', def: 'false', desc: '`false` 啟動 X11 XFCE4；`true` 切換為 Wayland `labwc` + `xwayland`。' },
    { section: 'selkies', key: 'selkies.framerate', def: '30', desc: '預設串流影格率（FPS）。' },
    { section: 'selkies', key: 'selkies.videoBitrate', def: '4000', desc: '預設視訊串流位元率（Kbps）。' },
    { section: 'selkies', key: 'selkies.enableBasicAuth', def: 'true', desc: '是否啟用 Selkies HTTP Basic 認證保護。' },
    { section: 'xrdp', key: 'xrdp.enabled', def: 'true', desc: '控制是否啟動 `xrdp` / `xrdp-sesman` 並於 Service 暴露 3389 埠。' },
    { section: 'xrdp', key: 'xrdp.port', def: '3389', desc: 'XRDP 監聽與 Service 埠號。' },
    { section: 'ssh', key: 'ssh.enabled', def: 'true', desc: '控制是否啟動 Rootless `sshd` 與 `websocat` 代理。' },
    { section: 'ssh', key: 'ssh.port', def: '2222', desc: '非 Root OpenSSH TCP 埠號。' },
    { section: 'ssh', key: 'ssh.wsPort', def: '2223', desc: '`websocat` WebSocket-to-SSH 代理監聽埠。' },
    { section: 'ssh', key: 'ssh.ingressPath', def: '/ssh', desc: 'Ingress 轉發至 `ssh.wsPort` 的 URL 路徑前綴。' },
    { section: 'gpu', key: 'gpu.enabled', def: 'true', desc: '是否請求 NVIDIA GPU / MIG 資源；`false` 進入純 CPU 模式。' },
    { section: 'gpu', key: 'gpu.resourceName', def: 'nvidia.com/gpu', desc: 'GPU 資源鍵名，支援整卡或 MIG 切片（如 `nvidia.com/mig-1g.5gb`）。' },
    { section: 'gpu', key: 'gpu.count', def: '1', desc: '配置給單一 Pod 的 GPU 或 MIG 切片數量。' },
    { section: 'gpu', key: 'gpu.nodeSelector', def: '{}', desc: '指定排程至特定 GPU 型號或 MIG 標籤節點的 Selector。' },
    { section: 'storage', key: 'storage.personalPvc.*', def: 'enabled: true, 30Gi RWO', desc: '個人家目錄 `/home/ubuntu` 持久化宣告，支援 `existingClaim` 與 `storageClassName`。' },
    { section: 'storage', key: 'storage.sharedIsaacPvc.*', def: 'enabled: false, 50Gi RWX', desc: '唯讀共享 Isaac Sim 6.2 主程式掛載至 `/opt/isaac-sim`。' },
    { section: 'storage', key: 'storage.sharedIsaacAssetsPvc.*', def: 'enabled: false, 100Gi RWX', desc: '唯讀共享 Isaac Sim 資產庫掛載至 `/opt/isaac-sim-assets`。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.enabled', def: 'false', desc: '啟用 Pod 內 Rootless Podman/Docker、20Gi 儲存卷與專屬 Seccomp。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.seccompProfile', def: 'Localhost: podman-rootless-seccomp.json', desc: '放行無特權容器所需 `unshare`/`mount` syscall 的客製 Seccomp Profile。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.mountTun', def: 'true', desc: '掛載 `/dev/net/tun` 供 slirp4netns / pasta 子容器網路使用。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.storage.size', def: '20Gi', desc: '掛載於 `/home/ubuntu/.local/share/containers` 的 RWO PVC 容量。' },
    { section: 'ingress', key: 'ingress.enabled', def: 'true', desc: '是否於同一 Namespace 建立 Ingress 物件。' },
    { section: 'ingress', key: 'ingress.host', def: 'selkies.local', desc: '同時承載 `/` 桌面與 `/ssh` 隧道的虛擬主機網域。' },
    { section: 'ingress', key: 'ingress.tls.enabled', def: 'false', desc: '啟用 HTTPS/WSS TLS 終止（搭配 `ingress.tls.secretName`）。' },
    { section: 'resources', key: 'resources.requests / limits', def: '2–8 CPU · 4–16Gi RAM', desc: '單一 `robot-infra` 容器的預設 CPU 與記憶體配置上限。' },
    { section: 'resources', key: 'shmSizeLimit', def: '8Gi', desc: '掛載於 `/dev/shm` 的記憶體型 `emptyDir` 上限。' },
    { section: 'security', key: 'podSecurityContext', def: 'UID/GID/fsGroup 1000 · RuntimeDefault', desc: '強制 Pod 以非 Root `ubuntu` 運行並啟用預設 Seccomp。' },
    { section: 'security', key: 'containerSecurityContext', def: 'drop ALL · add 6 caps', desc: '`privileged: false`，僅授予 `SETUID, SETGID, CHOWN, DAC_OVERRIDE, FOWNER, AUDIT_WRITE`。' }
  ],

  repoTree: `robot-infra/
├── Dockerfile                              # 單一統一映像 (Ubuntu 24.04 + Selkies 2.3.0 + ROS 2 Jazzy + Blender 4.5.17)
├── README.md                               # 快速啟動與 4 種 Helm 部署指引
├── SPEC.md                                 # 單一 Namespace、零 Sidecar、最小權限規格書
├── charts/
│   └── robot-infra/                        # 唯一 Helm Chart (v2.0.0, appVersion: minimal)
│       ├── Chart.yaml
│       ├── values.yaml                     # 全部可調參數預設值
│       ├── files/
│       │   └── podman-rootless-seccomp.json
│       ├── examples/
│       │   └── mig-parted-config.yaml      # NVIDIA MIG 切分範本
│       └── templates/                      # 僅 5 種 Namespace-Scoped 資源
│           ├── _helpers.tpl
│           ├── deployment.yaml
│           ├── ingress.yaml
│           ├── pvc.yaml
│           ├── secret.yaml
│           └── service.yaml
├── config/                                 # 容器內系統、串流、ROS 與工具鏈設定
│   ├── 99-robotics-env.sh                  # ROS 2 / DISPLAY / pod-robotics.env 載入入口
│   ├── fastdds-localhost.xml               # FastDDS 127.0.0.1 白名單隔離設定
│   ├── rtc-config-airgap.json              # Air-Gapped 空 iceServers 設定
│   ├── apps-catalog-airgap.yml             # 離線應用目錄
│   ├── containers.conf / storage.conf / registries.conf
│   ├── 10_nvidia.json / nvidia_icd.json / nvidia_layers.json
│   ├── keyboards.xml / xfwm4.xml           # X11 XFCE4 防卡鍵與視窗管理
│   ├── labwc/{rc.xml,menu.xml,autostart}   # Wayland labwc 桌面設定
│   ├── xrdp/{xrdp.ini,sesman.ini}          # 非 Root XRDP TLS 設定
│   └── blender/99_enable_blender_mcp.py    # 離線自動啟用 Blender MCP Addon (:9876)
├── scripts/                                # 啟動、修補、容器包裝與驗證腳本
│   ├── init-perms.sh                       # Priority 1: 家目錄 skel 與密碼同步
│   ├── start-selkies-session.sh            # Priority 40: Selkies 2.3.0 (X11/Wayland)
│   ├── start-xrdp-sesman.sh / start-xrdp.sh / xrdp-startwm.sh
│   ├── start-sshd.sh                       # Priority 50: Rootless SSH 與 host keys 持久化
│   ├── build-selkies-web.sh / patch-selkies-web-input.py
│   ├── mig-podman                          # docker 軟連結目標，自動處理 MIG/VFS/proc
│   ├── launch-isaac-sim                    # 唯讀 PVC + 個人快取 + Vulkan ICD + ROS Bridge
│   ├── install-blender-mcp.sh / blender-mcp-launch
│   ├── split-push-b64.sh                   # 離線環境 Base64 分片傳輸輔助腳本
│   └── verify-helm-scope.sh                # 4 Profile lint + 0 cluster-scoped 驗證腳本
├── supervisor/                             # 非 Root supervisord 程序定義
│   ├── supervisord-nonroot.conf
│   ├── init-perms.conf / selkies.conf / xrdp-sesman.conf / xrdp.conf
│   └── sshd.conf / ssh-ws.conf
└── docs/                                   # 互動式架構與操作手冊 (本網站)
    ├── index.html
    └── assets/handbook-data.js`
};
