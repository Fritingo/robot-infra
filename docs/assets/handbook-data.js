/* robot-infra v2.0.0 — Ground-Truth Architecture, Security, NFS & E2E Visual Handbook Data */
window.HANDBOOK_DATA = {
  meta: {
    version: '2.0.0',
    image: 'docker.io/fritingo/robot-infra:minimal',
    chart: 'charts/robot-infra',
    baseOs: 'Ubuntu 24.04 LTS',
    rosDistro: 'ROS 2 Jazzy + MoveIt 2',
    selkiesVersion: '2.3.0 (Rust · Default WebSockets)',
    blenderVersion: '4.5.17 LTS + mcp-for-blender 2.4.1',
    nodeVersion: '22.23.5 LTS',
    isaacVersion: 'Isaac Sim 6.2 (Shared RO/ROX PVC)',
    tarSha256: '58142031e1d68e6898582f1bf3a1cd7301001d6bfaccc671f340b6b56e3b0d9a'
  },

  chapters: [
    { id: 'overview', num: '01', title: '系統總架構與互動拓撲', short: '架構拓撲' },
    { id: 'features', num: '02', title: '核心原理與可視化剖析', short: '原理圖解' },
    { id: 'security', num: '03', title: '三級安全、網路隔離與 CVE', short: '安全模型' },
    { id: 'node-storage', num: '04', title: 'K8s 節點調校與 NFS 儲存', short: '節點與 NFS' },
    { id: 'quickstart', num: '05', title: '快速啟動與 10 種部署模式', short: '部署模式' },
    { id: 'operations', num: '06', title: 'Helm 10 模板與日常操作', short: 'Helm 與操作' },
    { id: 'blender-mcp', num: '07', title: 'Blender × Isaac × MoveIt 2 E2E', short: 'E2E 流水線' },
    { id: 'verification', num: '08', title: '多層驗證閘道與排錯指南', short: '驗證與排錯' },
    { id: 'reference', num: '09', title: '完整參數字典與專案結構', short: '參數參考' }
  ],

  /* Interactive SVG Topology Data — Aligned with 10 Namespace Templates + Single Ingress + Hardening */
  topology: {
    flows: [
      {
        id: 'all',
        label: '全路徑總覽',
        summary: '單一 Namespace（10 模板 · 0 Cluster-Scoped · 0 Sidecars）、NetworkPolicy 預設拒絕邊界、單一 Ingress 代理 / · /ssh · /rdp，支援多用戶隔離與 Rootless Compose。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-selkies', 'pod-xrdp', 'pod-ssh', 'pod-ros', 'pod-blender', 'pod-podman', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-client-xrdp', 'e-ingress-svc', 'e-svc-selkies', 'e-svc-ssh', 'e-svc-xrdp', 'e-selkies-ros', 'e-ros-blender', 'e-podman-gpu', 'e-pod-pvc']
      },
      {
        id: 'desktop',
        label: 'Selkies 桌面 (/)',
        summary: '預設 `selkies.mode=websockets`（免開 UDP/hostPort 衝突）經 Ingress `/` → Service `:8080` → Selkies 2.3.0 (Rust) 與內建 Epiphany 瀏覽器，亦可選切 WebRTC / Wayland `labwc`。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-selkies', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-ingress-svc', 'e-svc-selkies', 'e-selkies-ros', 'e-pod-pvc']
      },
      {
        id: 'ssh',
        label: 'SSH / WS (/ssh)',
        summary: '終端機與 VS Code Remote 經 Ingress `/ssh` → `:2223` (`websocat`) → Rootless `sshd :2222`；支援 K8s Secret 固定主機金鑰（`/etc/ssh/ssh_host_keys`）或 `~/.ssh/host_keys`。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-ssh', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-ingress-svc', 'e-svc-ssh', 'e-pod-pvc']
      },
      {
        id: 'xrdp',
        label: 'XRDP / WS (/rdp)',
        summary: '原生 RDP 用戶端經 Ingress `/rdp` → `rdp-ws :3390` (`websocat`) → `xrdp :3389`（TLS 1.2/1.3），或 Port-Forward `:3389` 進入 XFCE4 桌面。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-xrdp', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-client-xrdp', 'e-ingress-svc', 'e-svc-xrdp', 'e-pod-pvc']
      },
      {
        id: 'sim',
        label: 'ROS 2 + MoveIt 2 + Isaac',
        summary: 'ROS 2 Jazzy + MoveIt 2 (`moveit_py`/`moveit_servo`) 預設使用 16MB UDPv4 `fastdds-localhost.xml`（或 64MB `fastdds-shm.xml`），整合 Blender 4.5 MCP (`:9876`) 與 Isaac Sim 6.2 (`:8226`)。',
        activeNodes: ['pod-selkies', 'pod-ros', 'pod-blender', 'pvc-storage'],
        activeEdges: ['e-selkies-ros', 'e-ros-blender', 'e-pod-pvc']
      },
      {
        id: 'podman',
        label: 'Rootless Docker / Compose',
        summary: '`rootlessDocker.enabled=true` 搭配客製 AppArmor (`podman-rootless`) 與 49-syscall Seccomp、`/run/user/1000/podman.sock` 支援 `docker compose`，預設 `mountTun: false` 更安全。',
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
        desc: '瀏覽器直連 Selkies 桌面（預設 WebSockets 零防火牆門檻）；VS Code Remote-SSH 透過 `websocat` 走 `/ssh`；原生 RDP 客戶端透過 `websocat` 走 `/rdp` 或 Port-Forward `:3389`。',
        metrics: { cpu: 12, ram: 24, gpu: 18, cpuText: '1.2 cores', ramText: '1.9 / 8 GiB', gpuText: 'Decode 18%' },
        details: [
          'Selkies 網頁內建 Focus Guard 與卡鍵自動釋放（450ms / 1200ms）',
          'SSH：`ProxyCommand websocat -b ws://<host>/ssh`',
          'RDP：`websocat -b tcp-listen:127.0.0.1:13389 ws://<host>/rdp`'
        ]
      },
      ingress: {
        id: 'ingress',
        title: '單一 Ingress + NetworkPolicy',
        subtitle: 'Subdomain / Subfolder · Default-Deny NetPol',
        layer: 'Kubernetes Edge & Policy',
        port: '/ → 8080 · /ssh → 2223 · /rdp → 3390',
        desc: '支援 `subdomain` 與 `subfolder` 雙路由模式。啟用 `networkPolicy.enabled=true` 後僅允許來自 `ingress-nginx` 的 `8080/2223/3390` 入站，Egress 封鎖 RFC1918 與 `169.254.0.0/16` 雲端中繼資料。',
        metrics: { cpu: 4, ram: 8, gpu: 0, cpuText: '0.08 cores', ramText: '128 MiB', gpuText: 'N/A (0%)' },
        details: [
          'Ingress：`/` (`8080`)、`/ssh` (`2223`)、`/rdp` (`3390`)，`proxy-body-size: 4g`、3600s 超時',
          'NetworkPolicy：放行 `kube-dns:53`、公開 `443/80`（排除內網/Metadata）與 `allowRegistryCidrs`',
          'Pod 強制設定 `automountServiceAccountToken: false` 防止 K8s API 橫向滲透'
        ]
      },
      svc: {
        id: 'svc',
        title: 'By-User ClusterIP Service',
        subtitle: 'Selector: app.kubernetes.io/user=<name>',
        layer: 'Kubernetes Service',
        port: '8080 · 3389/3390 · 2222/2223 · 8226 · 9876',
        desc: '每位用戶建立獨立 ClusterIP Service，除了三大連線埠，亦暴露工作站內部 API 埠（`isaac-api :8226`、`blender-mcp :9876`）方便同 Namespace 或 Port-Forward 整合。',
        metrics: { cpu: 2, ram: 3, gpu: 0, cpuText: '0.02 cores', ramText: '32 MiB', gpuText: 'N/A (0%)' },
        details: [
          '8080/TCP：Selkies WebSockets / WebRTC Signaling',
          '3389/3390 & 2222/2223：XRDP / SSH 原生與 WebSocket 埠',
          '8226/TCP (`isaac-api`) & 9876/TCP (`blender-mcp`)：可透過 `workspacePorts` 調整'
        ]
      },
      'pod-selkies': {
        id: 'pod-selkies',
        title: 'Selkies 2.3.0 (Rust) + Epiphany',
        subtitle: 'Priority 40 · Default WebSockets · X11/Wayland',
        layer: 'Single Pod Process',
        port: ':8080 (WS / WebRTC)',
        desc: '預設 `selkies.mode=websockets` 避免多租戶 `hostPort` 衝突，具備 NVENC 硬體編碼、雙層防卡鍵保護與 Air-Gapped 離線設定，並內建輕量 `browser` (Epiphany)。',
        metrics: { cpu: 28, ram: 22, gpu: 34, cpuText: '2.2 / 8 cores', ramText: '3.5 / 16 GiB', gpuText: 'NVENC 34%' },
        details: [
          'Xvfb wrapper 注入 `-r` 停用重複按鍵 + `/opt/selkies/web-patched` 前端防卡鍵',
          '內建 `scripts/browser`（GNOME Web / Epiphany）無須啟動重量級 Chromium',
          '可切換 `selkies.wayland=true` (`labwc`) 或 `selkies.mode=webrtc`'
        ]
      },
      'pod-xrdp': {
        id: 'pod-xrdp',
        title: 'XRDP + rdp-ws Bridge',
        subtitle: 'Priority 45/46/47 · TLS 1.2/1.3 · WS /rdp',
        layer: 'Single Pod Process',
        port: ':3389 (TCP) · :3390 (WS)',
        desc: '非 Root 容器內執行 `xrdp-sesman`、`xrdp`（`:3389`）與 `rdp-ws`（`websocat :3390 -> 127.0.0.1:3389`），透過單一 Ingress `/rdp` 支援原生 RDP 客戶端。',
        metrics: { cpu: 11, ram: 14, gpu: 8, cpuText: '0.9 / 8 cores', ramText: '2.2 / 16 GiB', gpuText: 'GLX 8%' },
        details: [
          '`start-rdp-ws.sh` (Priority 47) 以 `websocat --binary --ping-interval 30` 橋接',
          '`/etc/xrdp/startwm.sh` 自動載入 `99-robotics-env.sh` 與 `/tmp/pod-robotics.env`',
          '於 `strictUnprivileged` 模式下建議搭配 `xrdp.enabled=false` 或改用 Selkies'
        ]
      },
      'pod-ssh': {
        id: 'pod-ssh',
        title: 'Rootless SSH + ssh-ws',
        subtitle: 'Priority 50/55 · Secret / PVC Host Keys',
        layer: 'Single Pod Process',
        port: ':2222 (TCP) · :2223 (WS)',
        desc: 'UID 1000 非 Root OpenSSH；支援 `sshHostKeys.enabled=true` 從 K8s Secret 唯讀掛載 `/etc/ssh/ssh_host_keys` (`0440`)，或持久化於 `~/.ssh/host_keys`，Pod 重建指紋不變。',
        metrics: { cpu: 3, ram: 4, gpu: 0, cpuText: '0.2 / 8 cores', ramText: '0.6 / 16 GiB', gpuText: '0%' },
        details: [
          '統一帳號：Linux 系統、SSH、XRDP 與 Selkies 共用動態重命名的 `USER_NAME`',
          '`ssh-ws`（Priority 55）將 Ingress `/ssh` 轉發至 `127.0.0.1:2222`',
          '啟動時自動刷新 `/tmp/pod-robotics.env`，非互動 SSH 即具備完整 ROS 2/GPU 環境'
        ]
      },
      'pod-ros': {
        id: 'pod-ros',
        title: 'ROS 2 Jazzy + MoveIt 2',
        subtitle: 'FastDDS 16MB UDPv4 · 64MB SHM Optional',
        layer: 'Robotics & Motion Planning',
        port: '127.0.0.1 (user.rosDomainId)',
        desc: '預裝 ROS 2 Jazzy Desktop、完整 MoveIt 2（`moveit_py`、`moveit_servo`、`moveit_visual_tools`、OMPL）與 `CMAKE_BUILD_PARALLEL_LEVEL=4` 編譯節流，預設 16MB UDPv4 FastDDS。',
        metrics: { cpu: 46, ram: 42, gpu: 68, cpuText: '3.7 / 8 cores', ramText: '6.7 / 16 GiB', gpuText: 'Sim/Render 68%' },
        details: [
          '`fastdds-localhost.xml`：16MB UDPv4 `127.0.0.1`，跨 Outer ↔ Inner 容器穩定互通',
          '`fastdds-shm.xml`：64MB SHM + 16MB UDPv4，適合同容器高頻 RGB-D / 點雲傳輸',
          '實機 GPU E2E 驗證 MoveIt 2 OMPL 避障 0/33 碰撞（對比無規劃 7/21 碰撞）'
        ]
      },
      'pod-blender': {
        id: 'pod-blender',
        title: 'Blender 4.5.17 + MCP + Isaac',
        subtitle: 'Node 22.23.5 · OpenUSD · :9876 / :8226',
        layer: '3D & Simulation Pipeline',
        port: ':9876 (MCP) · :8226 (Isaac API)',
        desc: '預裝 Blender 4.5.17 LTS、Node.js 22.23.5 LTS 與離線 `mcp-for-blender 2.4.1`，並透過 `launch-isaac-sim` 對接共享唯讀 Isaac Sim 6.2 與 `isaacsim.ros2.bridge`。',
        metrics: { cpu: 38, ram: 36, gpu: 61, cpuText: '3.0 / 8 cores', ramText: '5.8 / 16 GiB', gpuText: 'RTX/Cycles 61%' },
        details: [
          'SSOT YAML → Blender 4.5 連續 6-DOF 機械臂與 PBR 貼圖 → URDF / USD 匯出',
          '`launch-isaac-sim` 自動淨化 `LD_LIBRARY_PATH` 並支援 `ISAAC_CACHE_ROOT=/tmp/isaac-cache`',
          '離線安全預設：`99_enable_blender_mcp.py` 關閉 `use_online_access`'
        ]
      },
      'pod-podman': {
        id: 'pod-podman',
        title: 'Rootless Docker + Compose',
        subtitle: 'mig-podman · podman.sock · 49 Syscalls Blocked',
        layer: 'Nested Container Engine',
        port: '/run/user/1000/podman.sock',
        desc: '提供 `docker` (`mig-podman`) 與 `docker compose`（走 `podman.sock`），強制 `--ulimit core=0/nofile=65536/nproc=2048`，預設 `mountTun: false` 消除 `/dev/net/tun` 暴露。',
        metrics: { cpu: 24, ram: 31, gpu: 45, cpuText: '1.9 / 8 cores', ramText: '5.0 / 16 GiB', gpuText: 'MIG Pass 45%' },
        details: [
          '支援客製 AppArmor `podman-rootless`（取代 Unconfined）+ 49-syscall Seccomp',
          '內建 `podman-prune-safe` 定期清理無用層避免 PVC 爆滿',
          '支援 `MIG_PODMAN_NO_X11=1` / `MIG_PODMAN_NO_GPU=1` 精細權限控制'
        ]
      },
      'pvc-storage': {
        id: 'pvc-storage',
        title: 'By-User PVC · NFS/Local · Air-Gap',
        subtitle: 'personal · containers (Block/emptyDir) · ROX · SHM 8Gi',
        layer: 'Storage & Config Mounts',
        port: '/home/<user> · /opt/isaac-sim* · /opt/robot-skill',
        desc: 'NFS 叢集下 `/home/<user>` 與唯讀資產（Isaac / `robot-skill`）可安全使用 NFS，`~/.local/share/containers` 則改用 Node-local `emptyDir`（30Gi）或 Block PVC；另掛載 4Gi `/tmp`、1Gi `/run/user/1000`、8Gi `/dev/shm` 與 `registries.conf`。',
        metrics: { cpu: 5, ram: 52, gpu: 0, cpuText: 'I/O Wait 5%', ramText: 'SHM 4.1 / 8 GiB', gpuText: 'N/A (0%)' },
        details: [
          '個人家目錄：`/home/<user>` (`personalPvc` 30Gi RWO, `keepOnDelete: true`)',
          '容器層儲存：`~/.local/share/containers`（`type: pvc` Block RWO 或 NFS 專用 `type: emptyDir`）',
          '唯讀共享：`/opt/isaac-sim`、`/opt/isaac-sim-assets`、`/opt/robot-skill` (ROX) + `/etc/containers/registries.conf`'
        ]
      }
    },

    tourSteps: [
      {
        nodeId: 'client',
        flowId: 'all',
        title: '步驟 1 / 6 — 零防火牆門檻的三協定用戶端',
        body: '現行版本將 Selkies 預設傳輸改為 `websockets`（免開 UDP/hostPort 衝突），搭配 `/ssh` 與 `/rdp` 二進位 WebSocket 隧道，所有開發工具皆可透過單一 HTTP/HTTPS 443 Ingress 連線。'
      },
      {
        nodeId: 'ingress',
        flowId: 'xrdp',
        title: '步驟 2 / 6 — 單一 Ingress 與 Default-Deny NetworkPolicy',
        body: '單一 Ingress 同時代理 `/`、`8080`、`/ssh`、`2223` 與 `/rdp`、`3390`；啟用 `networkPolicy.enabled=true` 後僅允許 `ingress-nginx` 入站，並封鎖所有 RFC1918 內網與 `169.254.0.0/16` 雲端中繼資料存取。'
      },
      {
        nodeId: 'pod-selkies',
        flowId: 'desktop',
        title: '步驟 3 / 6 — 單一 Pod 零 Sidecar 與動態帳號同步',
        body: '`entrypoint.sh` 先同步執行 `init-perms.sh` 將 UID 1000 原子重命名為 `USER_NAME`、掛載家目錄至 `/home/<user>`，再由 UID 1000 `supervisord` 啟動 Selkies 2.3.0、XRDP/rdp-ws、SSH/ssh-ws 與 `podman-service`。'
      },
      {
        nodeId: 'pod-ros',
        flowId: 'sim',
        title: '步驟 4 / 6 — ROS 2 Jazzy + MoveIt 2 與雙模式 FastDDS',
        body: '容器預裝完整 MoveIt 2（`moveit_py` / `moveit_servo` / OMPL）。預設 `fastdds-localhost.xml`（16MB UDPv4）支援宿主與巢狀容器穩定互通；高頻感測器則可切換 64MB SHM `fastdds-shm.xml`。'
      },
      {
        nodeId: 'pod-podman',
        flowId: 'podman',
        title: '步驟 5 / 6 — 強化版 Rootless Docker、Compose 與三級安全',
        body: '`rootlessDocker` 透過 `podman.sock` 原生支援 `docker compose`，預設 `mountTun: false` 移除 `/dev/net/tun` 暴露，並可部署客製 AppArmor `podman-rootless` 或無特權 `strictUnprivileged: true` 模式。'
      },
      {
        nodeId: 'pvc-storage',
        flowId: 'podman',
        title: '步驟 6 / 6 — NFS 共享儲存 vs Node-Local 容器卷設計',
        body: '在多節點 NFS 叢集中，`/home/<user>`、Isaac Sim 與 `robot-skill` (ROX) 可共享 NFS；而 `~/.local/share/containers` 可設 `rootlessDocker.storage.type: emptyDir` 落於 Node 本機磁碟，避免 NFS overlayfs 報錯。'
      }
    ]
  },

  /* Supervisord Process & Port Matrix */
  processes: [
    { priority: 'Boot (Entrypoint)', name: 'entrypoint.sh → init-perms.sh', port: '—', trigger: '容器 CMD 同步前置執行', role: '將 UID/GID 1000 原子重命名為 `USER_NAME`、對齊 `/home/<user>` 掛載與權限、同步密碼並匯出 `/tmp/pod-robotics.env`，隨後 `exec supervisord`。' },
    { priority: '40', name: 'selkies', port: '8080 / TCP (預設 WS)', trigger: '常駐（start-selkies.sh）', role: '啟動 Selkies 2.3.0 Rust、Xvfb (`-r`) 或 Wayland `labwc`，提供 `/` 桌面串流與 `/api/health` 健康檢查。' },
    { priority: '45', name: 'xrdp-sesman', port: '內部 Unix/TCP', trigger: 'XRDP_ENABLED=true', role: '透過受限 `sudo-root` 啟動 XRDP Session Manager（`strictUnprivileged` 模式下受阻，建議停用 XRDP）。' },
    { priority: '46', name: 'xrdp', port: '3389 / TCP', trigger: 'XRDP_ENABLED=true', role: '監聽 TLS 1.2/1.3 原生 RDP 連線，透過 `/etc/xrdp/startwm.sh` 載入 ROS 2 環境並啟動 XFCE4。' },
    { priority: '47', name: 'rdp-ws', port: '3390 / TCP', trigger: 'XRDP_ENABLED=true', role: '`start-rdp-ws.sh` 執行 `websocat --binary --ping-interval 30`，將 Ingress `/rdp` 轉發至 `127.0.0.1:3389`。' },
    { priority: '50', name: 'sshd', port: '2222 / TCP', trigger: 'SSH_ENABLED=true', role: 'Rootless OpenSSH，優先讀取 `/etc/ssh/ssh_host_keys` Secret，否則持久化於 `~/.ssh/host_keys`。' },
    { priority: '55', name: 'ssh-ws', port: '2223 / TCP', trigger: 'SSH_ENABLED=true', role: '`websocat v1.14.1` 二進位代理，將 Ingress `/ssh` WebSocket 轉發至 `127.0.0.1:2222`。' },
    { priority: '60', name: 'podman-service', port: '/run/user/1000/podman.sock', trigger: 'PODMAN_SOCKET_ENABLED=true', role: '`start-podman-service.sh` 暴露 Docker 相容 Unix Socket（`DOCKER_HOST`），讓租戶於 Pod 內執行 `docker compose`。' },
    { priority: 'On-Demand', name: 'blender-mcp / isaac-sim / browser', port: '9876 · 8226 (TCP)', trigger: '使用者按需啟動', role: '`blender-mcp-launch` (`:9876`)、`launch-isaac-sim` (`:8226` API) 與輕量 `browser` (Epiphany)。' }
  ],

  /* Chapter 2: Core Subsystems */
  subsystems: [
    {
      id: 'selkies-rust',
      tag: 'REMOTE DESKTOP · :8080 · DEFAULT WEBSOCKETS',
      title: 'Selkies 2.3.0 (Rust)、防卡鍵補丁與內建 Epiphany 瀏覽器',
      summary: '新版將預設模式改為 `selkies.mode=websockets`（`udpMuxPort=0`），徹底消除多租戶 `hostPort` 搶佔與企業防火牆 UDP 阻擋問題，同時保留 WebRTC 與 Wayland `labwc` 切換能力。',
      bullets: [
        '雙層防卡鍵：伺服端 Xvfb wrapper 注入 `-r` 停用重複按鍵；前端 `/opt/selkies/web-patched` 具備 `document.hasFocus()` 保護與 450ms/1200ms 逾時補送 keyup。',
        'Air-Gapped 離線預設：`SELKIES_AIRGAPPED=true` 與 `rtc-config-airgap.json` (`iceServers: []`)，不向外部查詢 STUN/TURN。',
        '內建輕量瀏覽器 `scripts/browser`（GNOME Epiphany），無需安裝吃記憶體的 Chromium 即可查閱本地文件與監控介面。'
      ],
      snippetTitle: '預設 Selkies 傳輸與切換參數',
      snippet: `SELKIES_MODE=websockets          # 預設純 TCP，無多租戶 hostPort 衝突
SELKIES_WEBRTC_UDP_MUX_PORT=0    # 僅在需要低延遲 WebRTC 單埠時開啟
SELKIES_AIRGAPPED=true           # 離線環境停用外部 ICE 與線上應用目錄
SELKIES_WAYLAND=false            # true 可切換 Wayland labwc + xwayland`
    },
    {
      id: 'ros2-fastdds',
      tag: 'ROS 2 JAZZY + MOVEIT 2 · DUAL FASTDDS PROFILES',
      title: 'FastDDS 雙傳輸組態（16MB UDPv4 vs 64MB SHM）與 MoveIt 2',
      summary: '容器預裝完整 MoveIt 2（`moveit_py`、`moveit_servo`、`moveit_visual_tools`、Panda 範例）與 `CMAKE_BUILD_PARALLEL_LEVEL=4` 防止編譯吃光多租戶 CPU，並內建兩套 FastDDS 調校檔。',
      bullets: [
        '預設 `fastdds-localhost.xml`：鎖定 `127.0.0.1` UDPv4 白名單，將 `sendBufferSize` / `receiveBufferSize` 調大至 **16 MB**（`16777216`），跨 Outer Pod ↔ Inner Rootless Podman（彼此 `/dev/shm` 隔離）仍穩定零封包遺失。',
        '高頻寬可選 `fastdds-shm.xml`：啟用 **64 MB SHM**（`segment_size: 67108864`）加上 16 MB UDPv4，適合同一容器內的 RGB-D 影像與高密度 LiDAR 點雲零拷貝傳輸。',
        '每位用戶由 `user.rosDomainId` 隔離，四重 Shell 入口注入確保互動桌面與非互動 SSH 均即時生效。'
      ],
      snippetTitle: '切換 64MB SHM 高頻寬模式或跨巢狀容器驗證',
      snippet: `# 1. 同一容器高頻點雲 / RGB-D 切換至 64MB SHM 模式
export FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-shm.xml

# 2. Outer Pod ↔ Inner Rootless Container 互通（使用預設 fastdds-localhost.xml）
docker run --rm -it --network host \\
  -e ROS_DOMAIN_ID=$ROS_DOMAIN_ID \\
  -e RMW_IMPLEMENTATION=rmw_fastrtps_cpp \\
  osrf/ros:jazzy-desktop ros2 run demo_nodes_cpp talker`
    },
    {
      id: 'rootless-compose',
      tag: 'NESTED CONTAINERS · PODMAN.SOCK · NO /DEV/NET/TUN',
      title: 'Rootless Docker (`mig-podman`)、`docker compose` 與資源防呆',
      summary: '以 `podman.sock` 提供完整 `docker compose` 能力，預設關閉 `mountTun: false` 移除 `/dev/net/tun` HostPath 攻擊面，並透過 `mig-podman` 自動注入 `ulimit` 與 GPU/MIG 穿透。',
      bullets: [
        '`start-podman-service.sh` 監聽 `unix:///run/user/1000/podman.sock`（`DOCKER_HOST`），讓多容器 ROS 2 / AI 開發堆疊直接在 Pod 內 `docker compose up`。',
        '`mig-podman` 強制套用 `--ulimit core=0 --ulimit nofile=65536 --ulimit nproc=2048` 防止 Fork Bomb 與 Core Dump 撐爆 PVC，並支援 `MIG_PODMAN_NO_X11=1` / `MIG_PODMAN_NO_GPU=1`。',
        '內建 `podman-prune-safe` 安全清理未使用的映像與建置快取；無專屬 Volume 時自動降級 `vfs`。'
      ],
      snippetTitle: '容器內使用 docker compose 與安全清理磁碟',
      snippet: `# 確認 Rootless Socket 與儲存驅動
echo "$DOCKER_HOST"
docker info --format '{{.Store.GraphDriverName}}'

# 透過 Podman Socket 執行 Compose 並定期安全瘦身
docker compose up -d
podman-prune-safe`
    },
    {
      id: 'xrdp-ssh-ws',
      tag: 'UNIFIED USER_NAME · /SSH · /RDP · HOSTKEY SECRET',
      title: '統一帳號 (`USER_NAME`)、SSH HostKey Secret 與三協定穿透',
      summary: '`entrypoint.sh` 在 `supervisord` 之前同步重命名 UID 1000 為 `USER_NAME` 並對齊 `/home/<user>`，讓 Selkies、SSH 與 XRDP 共用單一登入身分，並支援 K8s Secret 預先注入固定 SSH 主機金鑰。',
      bullets: [
        '`sshHostKeys.enabled=true` 會將 K8s Secret 掛載至 `/etc/ssh/ssh_host_keys`（權限 `0440`），即使清空 PVC 重建 Pod，VS Code Remote-SSH 也不會跳出 `REMOTE HOST IDENTIFICATION HAS CHANGED` 警告。',
        '`rdp-ws`（`:3390`）與 `ssh-ws`（`:2223`）皆以 `websocat --binary --ping-interval 30` 運作，無需開通 2222/3389 LoadBalancer。',
        '`/tmp`（4Gi `emptyDir`）與 `/run/user/1000`（1Gi Memory `emptyDir`）獨立配額，避免暫存檔污染個人 PVC。'
      ],
      snippetTitle: '透過單一 Ingress 連線 SSH 與 XRDP',
      snippet: `# VS Code / 終端機走 /ssh WebSocket
ssh -o ProxyCommand="websocat -b ws://alice.robot.local/ssh" alice@localhost

# 原生 RDP 客戶端走 /rdp WebSocket
websocat -b tcp-listen:127.0.0.1:13389 ws://alice.robot.local/rdp`
    }
  ],

  /* Chapter 3: Security Tiers, CVE Hardening & NetworkPolicy */
  securityTiers: [
    {
      tier: 'Tier 1 · Standard',
      badge: '單人 / 開發環境預設',
      rootless: '選配 (預設 false)',
      caps: 'drop ALL + 6 Caps (SETUID/SETGID/CHOWN/DAC_OVERRIDE/FOWNER/AUDIT_WRITE)',
      seccompAppArmor: 'Seccomp: RuntimeDefault · AppArmor: 預設（啟用 Podman 時可切客製檔）',
      isolation: 'UID 1000 · automountServiceAccountToken: false · 0 Sidecars',
      useCase: '單機 Docker、團隊內部測試環境，快速啟動 Selkies + XRDP + SSH + ROS 2。'
    },
    {
      tier: 'Tier 2 · Hardened Multi-Tenant',
      badge: '多人 GPU / MIG 生產環境推薦',
      rootless: '啟用 (mountTun: false · podman.sock)',
      caps: 'drop ALL + 6 Caps · ulimit (nproc=2048, nofile=65536, core=0)',
      seccompAppArmor: 'Seccomp: podman-rootless-seccomp.json (擋 49 syscalls) · AppArmor: Localhost/podman-rootless',
      isolation: 'Default-Deny NetworkPolicy + ResourceQuota + LimitRange + Guaranteed QoS + Air-Gap registries.conf',
      useCase: '企業多租戶 GPU / MIG 叢集，需要同時支援巢狀 Rootless Docker/Compose 與嚴格租戶隔離。'
    },
    {
      tier: 'Tier 3 · Strict Unprivileged',
      badge: '零提權 / 高合規環境',
      rootless: '停用 (PODMAN_SOCKET_ENABLED=false)',
      caps: 'drop ALL (0 Capabilities) · allowPrivilegeEscalation: false (NoNewPrivs=1)',
      seccompAppArmor: 'Seccomp: RuntimeDefault · AppArmor: RuntimeDefault · 空唯讀 /etc/sudoers.d',
      isolation: '完全符合 K8s Pod Security Standards (Restricted)，搭配 Default-Deny NetworkPolicy',
      useCase: '金融 / 軍工 / 強制 Pod Security Admission (Restricted) 叢集，不需要 Pod 內巢狀容器。'
    }
  ],

  cveMetrics: [
    { label: 'Fixable CRITICAL', before: 3, after: 0, pctDrop: '-100%', note: '高危關鍵漏洞全數清零' },
    { label: 'Fixable HIGH', before: 109, after: 22, pctDrop: '-79.8%', note: '移除冗餘套件並升級核心程式庫' },
    { label: 'Fixable MEDIUM', before: 107, after: 10, pctDrop: '-90.7%', note: '大幅縮減攻擊面與映像體積 (8.56GB → 8.47GB)' }
  ],

  netpolRules: [
    { dir: 'Ingress (允許)', target: 'namespace: ingress-nginx → TCP 8080 / 2223 / 3390', desc: '僅允許 Ingress Controller 進入 Selkies、SSH-WS 與 RDP-WS，封鎖跨租戶 Pod-to-Pod 直接連線。' },
    { dir: 'Egress (允許)', target: 'kube-system / kube-dns → UDP & TCP 53', desc: '允許叢集 DNS 解析，支援內部 Service 與私有 Registry 網域查詢。' },
    { dir: 'Egress (條件允許)', target: '0.0.0.0/0 TCP 443 / 80 (排除內網與 Metadata)', desc: '啟用 `allowPublicHttpsEgress` 時可連外網套件庫，同時強制排除 `10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16` 與 `127.0.0.0/8`。' },
    { dir: 'Egress (Air-Gap 白名單)', target: 'allowRegistryCidrs (如 10.20.0.0/16)', desc: '離線叢集關閉外網後，僅精準放行內網 Harbor / 私有 Mirror CIDR，配合 `registries.conf` 封鎖 `docker.io`。' }
  ],

  /* Chapter 4: K8s Node Tuning & NFS Multi-Tenant */
  sysctlTable: [
    { param: 'fs.inotify.max_user_instances', val: '4096', why: '避免多租戶 VS Code、ROS 2、MoveIt 2 與 Podman 同時監控檔案時發生 `Too many open files`。' },
    { param: 'fs.inotify.max_user_watches', val: '1048576', why: '支撐 16–32 位開發者的 IDE / colcon build 檔案監聽需求。' },
    { param: 'net.core.rmem_max / wmem_max', val: '67108864 (64 MB)', why: '解鎖 FastDDS 16MB UDPv4 Socket Buffer，防止高頻 TF / 影像話題於 Loopback 掉封包。' },
    { param: 'net.core.rmem_default / wmem_default', val: '8388608 (8 MB)', why: '提升預設 Socket 緩衝區，降低 Selkies WebSockets 與 DDS 突發延遲。' },
    { param: 'net.core.netdev_max_backlog', val: '16384', why: '提高多用戶同時串流與模擬時的網路封包排隊深度。' },
    { param: 'vm.max_map_count', val: '262144', why: '滿足 Isaac Sim 6.2、Blender 4.5 與大型 MoveIt 2 行程記憶體映射需求。' },
    { param: 'kernel.pid_max / Kubelet podPidsLimit', val: '4194304 / >= 4096', why: '支援單 Pod 內 XFCE4 + ROS 2 多節點 + Isaac Sim + Rootless Podman 多行程並發。' }
  ],

  nfsStorageMatrix: [
    { mount: '/home/<user> (personalPvc)', nfsSafe: '安全 (RW)', mode: 'NFS v4.1 RWO/RWX', detail: '存放程式碼、ROS workspace、URDF/USD。掛載建議 `nfsvers=4.1,rsize=1048576,wsize=1048576,noatime,actimeo=60`。' },
    { mount: '/opt/isaac-sim & /opt/isaac-sim-assets', nfsSafe: '安全 (ROX 共享)', mode: 'ReadOnlyMany', detail: '多節點共享同一份 50Gi Isaac 主程式與 100Gi 資產庫；建議設 `ISAAC_CACHE_ROOT=/tmp/isaac-cache` 避開 NFS 寫入熱點。' },
    { mount: '/opt/robot-skill (robotSkill)', nfsSafe: '安全 (ROX 共享)', mode: 'ReadOnlyMany', detail: '團隊共用機器人技能庫與自動化腳本（`robotSkill.mode: roxPvc`）。' },
    { mount: '~/.local/share/containers', nfsSafe: '禁止使用 NFS！', mode: 'emptyDir (Node 本機) 或 Block RWO', detail: 'Rootless Podman 的 `overlay`/`fuse-overlayfs` 在 NFS 上會因檔鎖與 xattr 失敗。NFS 叢集請設 `rootlessDocker.storage.type: emptyDir` (`30Gi`)，並關閉 `ownershipInitContainer` 相容 `root_squash`。' }
  ],

  capacityTable: [
    { tier: 'Light (輕量 ROS 2 / 程式碼開發)', perUser: '2–4 CPU · 4–8 GiB RAM · 無 GPU / 小 MIG', capacity: '16–30 位用戶 / 64C 256G 節點', notes: '純 CPU WebSockets 或演算法開發，適合教學與 CI 測試。' },
    { tier: 'Medium (MoveIt 2 + Blender + Podman)', perUser: '4–6 CPU · 12–16 GiB RAM · 8–12 GB VRAM', capacity: '16–32 位用戶（依 MIG 切片數）', notes: '日常 3D 建模、運動規劃與巢狀容器建置的標準配置。' },
    { tier: 'Heavy (Isaac Sim 6.2 GUI + RTX 模擬)', perUser: '6–8 CPU · 24–32 GiB RAM · 16–24 GB VRAM', capacity: '16 位用戶 (4× RTX PRO 6000) · 32 位 (8×)', notes: '建議 `nvidia.com/mig-1g.24gb.gfx` + Guaranteed QoS + 本機 NVMe `/tmp` 快取。' }
  ],

  /* Chapter 5: 10 Real Deployment Profiles */
  deployProfiles: [
    {
      id: 'docker-local',
      name: '0. 本機 Docker (最新指令)',
      badge: '單機工作站',
      gpu: 'All Host GPUs (--gpus all)',
      transport: 'Selkies (:8080) · XRDP (:3389) · SSH (:2222)',
      desc: '最新版單機啟動指令：已移除 `--device /dev/net/tun` 降低權限，Podman 儲存卷路徑直接對齊動態 `USER_NAME`（`/home/dio/.local/share/containers`）。',
      command: `docker run -d --name robot-infra \\
  --gpus all --shm-size=8g \\
  --security-opt seccomp="$(pwd)/charts/robot-infra/files/podman-rootless-seccomp.json" \\
  --security-opt apparmor=unconfined \\
  --cap-drop=ALL --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \\
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \\
  -v robot-podman-storage:/home/dio/.local/share/containers \\
  -p 8080:8080 -p 3389:3389 -p 2222:2222 \\
  -e NVIDIA_DRIVER_CAPABILITIES=all \\
  -e USER_NAME=dio \\
  -e SELKIES_BASIC_AUTH_USER=dio \\
  -e SELKIES_BASIC_AUTH_PASSWORD=changeme \\
  -e PASSWD=changeme \\
  docker.io/fritingo/robot-infra:minimal`,
      notes: [
        '不再需要 `--device /dev/net/tun`，Rootless 子容器預設走 `--network=host` 或 slirp4netns/pasta',
        '離線 Base64 分片還原映像（SHA256 `58142031...e3b0d9a`）：`cat minimal_* | base64 -d | docker load`',
        '若已於主機安裝客製 AppArmor，可改用 `--security-opt apparmor=podman-rootless`'
      ]
    },
    {
      id: 'default-gpu',
      name: '1. 單用戶 GPU (預設 WS)',
      badge: 'verify-profile #1',
      gpu: 'nvidia.com/gpu: 1',
      transport: 'Subdomain · WebSockets (/ · /ssh · /rdp)',
      desc: '標準單用戶單一 Namespace 部署，預設採用 `selkies.mode=websockets`、30Gi `personalPvc`（`keepOnDelete: true`）、4Gi `/tmp` 與 8Gi `/dev/shm`。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set user.auth.password="your-secure-password" \\
  --set ingress.baseDomain="robot.example.com"`,
      notes: [
        '預設 `automountServiceAccountToken: false` 與 `strategy.type: Recreate` 避免單 GPU 滾動更新卡死',
        '正式環境建議搭配 `--set user.auth.existingSecret="my-auth-secret"`'
      ]
    },
    {
      id: 'multi-user-subdomain',
      name: '2. 多用戶 Subdomain',
      badge: 'verify-profile #5',
      gpu: '異質混排：user1 (MIG 24GB) + user2 (純 CPU)',
      transport: 'user1.robot.local · user2.robot.local',
      desc: '同一 Namespace 內以單一 Release 部署多位隔離用戶，各自擁有獨立 PVC、ROS Domain ID 與 GPU/CPU 配置。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  -f examples/users/user1.yaml -f examples/users/user2.yaml`,
      notes: [
        '`user1`: MIG `nvidia.com/mig-1g.24gb.gfx`、ROS Domain 1、100Gi 家目錄 + 50Gi Docker PVC + 共享 Isaac Sim',
        '`user2`: 純 CPU (`gpu.enabled=false`)、WebSockets、ROS Domain 2、50Gi 家目錄 PVC'
      ]
    },
    {
      id: 'multi-user-subfolder',
      name: '3. 多用戶 Subfolder',
      badge: 'verify-profile #6',
      gpu: '異質混排（同上）',
      transport: 'robot.local/user1 · robot.local/user2',
      desc: '單一網域路徑前綴路由模式，免申請 Wildcard DNS 與萬用字元憑證。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set ingress.routingMode=subfolder \\
  --set ingress.baseDomain=robot.local \\
  -f examples/users/user1.yaml -f examples/users/user2.yaml`,
      notes: [
        '自動配置 `/user1` (`8080`)、`/user1/ssh` (`2223`)、`/user1/rdp` (`3390`) 與 `/user1/api/health` 探針'
      ]
    },
    {
      id: 'hardened-multitenant',
      name: '4. 強化多租戶 GPU',
      badge: 'verify-profile #7',
      gpu: 'alice (整卡 GPU) + bob (MIG 24GB)',
      transport: 'Default-Deny NetPol + ResourceQuota + LimitRange',
      desc: '生產級多租戶安全組合：一次啟用 `networkPolicy`、`tenantQuota`、`limitRange`、`podman.sock` 與 `ownershipInitContainer`。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set networkPolicy.enabled=true \\
  --set tenantQuota.enabled=true \\
  --set limitRange.enabled=true \\
  --set rootlessDocker.enabled=true \\
  --set rootlessDocker.ownershipInitContainer.enabled=true \\
  -f examples/users/user1.yaml -f examples/users/user2.yaml`,
      notes: [
        '對應驗證範例 `examples/manifests/hardened-multitenant-gpu.yaml`',
        'NetworkPolicy 僅放行 `ingress-nginx` 入站與 DNS/公開 HTTPS（排除 RFC1918 + `169.254.0.0/16`）'
      ]
    },
    {
      id: 'airgap-mig-gfx',
      name: '5. Air-Gap MIG+GFX',
      badge: 'verify-profile #8',
      gpu: 'nvidia.com/mig-1g.24gb.gfx + Guaranteed QoS',
      transport: '封鎖外網 · 私有 Harbor Mirror · Custom AppArmor',
      desc: '全離線企業機房範本：關閉公開 Egress、掛載 `registries.conf`（封鎖 `docker.io` 並重導內網 Harbor）、啟用客製 AppArmor `podman-rootless`、固定 `sshHostKeys` 與 `robotSkill` ROX PVC。',
      command: `# 1. 各 GPU 節點先安裝客製 AppArmor 與 Seccomp Profile
sudo bash security/apparmor/install-apparmor-profile.sh

# 2. 部署 Air-Gap MIG+GFX 多租戶
helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set gpu.resourceName=nvidia.com/mig-1g.24gb.gfx \\
  --set resources.guaranteedQos=true \\
  --set security.appArmor.enabled=true \\
  --set networkPolicy.enabled=true \\
  --set networkPolicy.allowPublicHttpsEgress=false \\
  --set "networkPolicy.allowRegistryCidrs={10.20.0.0/16}" \\
  --set airgap.registries.enabled=true \\
  --set airgap.registries.blockDockerIo=true \\
  --set sshHostKeys.enabled=true \\
  --set robotSkill.mode=roxPvc`,
      notes: [
        '`resources.guaranteedQos=true` 令 CPU/RAM `requests == limits` 取得 Guaranteed QoS 避免被驅逐',
        '參考 `examples/manifests/values-airgap-mig-gfx.yaml`（注意多用戶 ConfigMap 命名差異請見驗證注意事項）'
      ]
    },
    {
      id: 'strict-unprivileged',
      name: '6. Strict Unprivileged',
      badge: 'verify-profile #9',
      gpu: 'nvidia.com/gpu: 1 (Guaranteed QoS)',
      transport: 'NoNewPrivs=1 · 0 Caps · 空唯讀 /etc/sudoers.d',
      desc: '極致零提權模式：相容 Kubernetes Pod Security Standards `Restricted`，移除全部 Linux Capabilities 並強制停用 Rootless Podman。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set security.strictUnprivileged=true \\
  --set xrdp.enabled=false \\
  --set resources.guaranteedQos=true \\
  --set networkPolicy.enabled=true \\
  --set tenantQuota.enabled=true \\
  --set sshHostKeys.enabled=true`,
      notes: [
        '自動設定 `allowPrivilegeEscalation: false`、`capabilities.drop: [ALL]`、`RuntimeDefault` Seccomp/AppArmor 與空唯讀 `/etc/sudoers.d`',
        '建議一併加上 `--set xrdp.enabled=false`，改以 Selkies (`/`) 與 Rootless SSH (`/ssh`) 存取'
      ]
    },
    {
      id: 'nfs-multitenant',
      name: '7. NFS 多租戶叢集',
      badge: 'NFS Production',
      gpu: 'nvidia.com/mig-1g.24gb.gfx (4–8 GPU 節點)',
      transport: 'NFS Home/ROX + Node-Local emptyDir Containers',
      desc: '專為 NFS 為主儲存的 K8s 叢集設計：家目錄與 Isaac/Skill 使用 NFS，Podman 儲存自動切為 Node-local `emptyDir`（30Gi）並關閉 `ownershipInitContainer` 相容 `root_squash`。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  -f examples/users/values-nfs-multitenant.yaml`,
      notes: [
        '`rootlessDocker.storage.type: emptyDir` (`30Gi`) 徹底避免 Podman `overlay` 於 NFS 上崩潰',
        '`rootlessDocker.ownershipInitContainer.enabled: false` 避免 NFS `root_squash` 觸發 `chown` 失敗',
        'Isaac Sim 啟動可搭配 `ISAAC_CACHE_ROOT=/tmp/isaac-cache` 將快取留在 Node 本機磁碟'
      ]
    },
    {
      id: 'mig-rootless-docker',
      name: '8. MIG + Rootless Docker',
      badge: 'verify-profile #2',
      gpu: 'nvidia.com/mig-1g.5gb: 1',
      transport: 'WebSockets (:8080) + 20Gi Containers PVC',
      desc: '輕量單租戶 MIG 切片搭配 Block RWO PVC 提供 `overlay` 儲存驅動與 `docker compose`。',
      command: `helm upgrade --install robot-infra charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set gpu.resourceName=nvidia.com/mig-1g.5gb \\
  --set rootlessDocker.enabled=true \\
  --set user.auth.password="your-secure-password"`,
      notes: [
        '節點需預先部署 `/var/lib/kubelet/seccomp/podman-rootless-seccomp.json`',
        '若節點已安裝客製 AppArmor，請補加 `--set security.appArmor.enabled=true`'
      ]
    },
    {
      id: 'cpu-isaac',
      name: '9. 純 CPU 或共享 Isaac',
      badge: 'verify-profile #3 & #4',
      gpu: '無 GPU (`gpu.enabled=false`) 或 共享 ROX Isaac PVC',
      transport: '純 TCP WebSockets / 唯讀共享掛載',
      desc: '可快速切換純 CPU 演算法節點，或透過 `existingClaim` 多人共享同一份 50Gi Isaac Sim 6.2 與 100Gi 資產庫。',
      command: `# A. 純 CPU 開發站
helm upgrade --install robot-cpu charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set gpu.enabled=false --set selkies.mode=websockets

# B. 共享既有 Isaac Sim 6.2 PVCs (不重複建立)
helm upgrade --install robot-isaac charts/robot-infra \\
  --namespace robot-dev --create-namespace \\
  --set storage.sharedIsaacPvc.enabled=true \\
  --set storage.sharedIsaacPvc.existingClaim="shared-isaac-sim-pvc" \\
  --set storage.sharedIsaacAssetsPvc.enabled=true \\
  --set storage.sharedIsaacAssetsPvc.existingClaim="shared-isaac-assets-pvc"`,
      notes: [
        '指定 `existingClaim` 時模板直接引用既有 PVC，不會重複建卷'
      ]
    }
  ],

  /* Chapter 6: 10 Namespace-Scoped Helm Templates & Mounts */
  helmResources: [
    { kind: 'Deployment', file: 'templates/deployment.yaml', scope: 'Namespace (By-User)', details: '單副本（預設 `Recreate` 防單 GPU 死鎖）、0 Sidecars、`automountServiceAccountToken: false`，支援 `strictUnprivileged`、`guaranteedQos` 與選配 `ownershipInitContainer`。' },
    { kind: 'Service', file: 'templates/service.yaml', scope: 'Namespace (By-User)', details: '依 `app.kubernetes.io/user` 導流，暴露 `8080` (`selkies`)、`3389/3390` (`xrdp`/`rdp-ws`)、`2222/2223` (`ssh`/`ssh-ws`) 與 `8226/9876` (`isaac-api`/`blender-mcp`)。' },
    { kind: 'Ingress', file: 'templates/ingress.yaml', scope: 'Namespace (By-User)', details: '支援 `subdomain` / `subfolder` 雙模式，單一入口代理 `/`、`/ssh`、`/rdp`，預設 `proxy-body-size: 4g`、3600s 超時與關閉 buffering。' },
    { kind: 'PersistentVolumeClaim', file: 'templates/pvc.yaml', scope: 'Namespace (By-User)', details: '動態管理 `personal`、`containers` (僅 `type: pvc`)、`isaac`、`isaac-assets` 與 `robot-skill` (ROX)；個人與容器卷預設 `helm.sh/resource-policy: keep`。' },
    { kind: 'Secret', file: 'templates/secret.yaml', scope: 'Namespace (By-User)', details: '未指定 `user.auth.existingSecret` 時建立獨立 `Opaque` Secret 保存 `username` 與 `password`。' },
    { kind: 'NetworkPolicy', file: 'templates/networkpolicy.yaml', scope: 'Namespace (Release)', details: '`networkPolicy.enabled=true` 時建立 Default-Deny Ingress/Egress，僅放行 `ingress-nginx`、`kube-dns`、公開 443/80（排除內網/Metadata）與私有 Registry CIDR。' },
    { kind: 'ResourceQuota', file: 'templates/resourcequota.yaml', scope: 'Namespace (Release)', details: '`tenantQuota.enabled=true` 時鎖定 Namespace 總 CPU、RAM、PVC、Pod、Storage 與 GPU/MIG 擴展資源上限（`extendedResources`）。' },
    { kind: 'LimitRange', file: 'templates/limitrange.yaml', scope: 'Namespace (Release)', details: '`limitRange.enabled=true` 時為容器與 PVC 設定最小/最大與預設資源邊界，防止單一租戶無限制申請。' },
    { kind: 'ConfigMap', file: 'templates/configmap-registries.yaml', scope: 'Namespace (Release)', details: '`airgap.registries.enabled=true` 時產生 `/etc/containers/registries.conf` 供 Rootless Podman 指向內網 Mirror 並封鎖 `docker.io`。' },
    { kind: 'Secret (SSH HostKeys)', file: 'templates/secret-ssh-hostkeys.yaml', scope: 'Namespace (By-User)', details: '`sshHostKeys.enabled=true` 時以 `0440` 唯讀掛載固定 Ed25519/RSA 主機金鑰至 `/etc/ssh/ssh_host_keys`，Pod 重建指紋不變。' }
  ],

  pvcMounts: [
    { name: 'storage.personalPvc', defaultOn: '啟用 · 30Gi RWO · keepOnDelete', mountPath: '/home/<user>', access: 'Read-Write', purpose: '用戶程式碼、ROS workspace 與快取（可安全使用 NFS 或 Block PVC）。' },
    { name: 'rootlessDocker.storage', defaultOn: '隨 rootlessDocker · 20Gi (pvc 或 emptyDir)', mountPath: '/home/<user>/.local/share/containers', access: 'Read-Write', purpose: 'Podman 映像與容器層。Block 叢集用 `type: pvc`，NFS 叢集**必須**改用 `type: emptyDir`。' },
    { name: 'storage.sharedIsaacPvc / Assets', defaultOn: '停用 · 50Gi / 100Gi RWX', mountPath: '/opt/isaac-sim*', access: 'Read-Only', purpose: '多人透過 `existingClaim` 唯讀共享 Isaac Sim 6.2 主程式與 USD 資產庫。' },
    { name: 'robotSkill (mode: roxPvc)', defaultOn: '停用 · 5Gi ROX', mountPath: '/opt/robot-skill', access: 'Read-Only', purpose: '多租戶唯讀共享機器人技能與工具腳本。' },
    { name: 'airgap.registries / sshHostKeys', defaultOn: '條件啟用 · ConfigMap / Secret', mountPath: '/etc/containers/registries.conf · /etc/ssh/ssh_host_keys', access: 'Read-Only', purpose: '離線 Registry 重導設定與固定 SSH 主機金鑰（`0440`）。' },
    { name: 'dshm · tmp-dir · runtime-dir', defaultOn: '常駐 · 8Gi RAM · 4Gi Disk · 1Gi RAM', mountPath: '/dev/shm · /tmp · /run/user/1000', access: 'Read-Write', purpose: '分別提供 FastDDS/Selkies SHM、隔離暫存空間（含 `ISAAC_CACHE_ROOT`）與 `podman.sock`。' }
  ],

  /* Chapter 6B: Daily Operations Commands */
  operationsTabs: [
    {
      id: 'web',
      label: 'Selkies 桌面 (/)',
      title: '透過 Ingress (預設 WebSockets) 或 Port-Forward 存取 Selkies 2.3.0',
      steps: [
        {
          label: '方式 A：透過 Ingress 瀏覽器存取（Subdomain / Subfolder）',
          code: `kubectl -n robot-dev get ingress
# Subdomain（預設）：http://user1.robot.local/
# Subfolder：        http://robot.local/user1/`
        },
        {
          label: '方式 B：Port-Forward 直連與啟動內建 Epiphany 瀏覽器',
          code: `kubectl -n robot-dev port-forward svc/robot-infra-user1 8080:8080
# 桌面內快速開啟輕量瀏覽器：
browser https://docs.ros.org/en/jazzy/`
        }
      ]
    },
    {
      id: 'xrdp',
      label: 'XRDP (/rdp · :3389)',
      title: '透過 Ingress /rdp WebSocket 通道或 Port-Forward 使用原生 RDP',
      steps: [
        {
          label: '方式 A：透過 Ingress `/rdp` WebSocket 通道（免開 3389 防火牆）',
          code: `websocat -b tcp-listen:127.0.0.1:13389 ws://user1.robot.local/rdp
# Windows 遠端桌面 / macOS Windows App / Remmina 連線至 127.0.0.1:13389`
        },
        {
          label: '方式 B：Port-Forward 直連與檢查服務狀態',
          code: `kubectl -n robot-dev port-forward svc/robot-infra-user1 3389:3389
kubectl -n robot-dev exec deploy/robot-infra-user1 -- \\
  supervisorctl -c /etc/supervisord.conf status xrdp xrdp-sesman rdp-ws`
        }
      ]
    },
    {
      id: 'ssh',
      label: 'SSH (/ssh · :2222)',
      title: 'Ingress /ssh WebSocket 隧道、VS Code Remote 與 Port-Forward',
      steps: [
        {
          label: '方式 A：單行指令或 ~/.ssh/config（支援 VS Code Remote-SSH）',
          code: `ssh -o ProxyCommand="websocat -b ws://user1.robot.local/ssh" user1@localhost

# 寫入 ~/.ssh/config：
Host robot-user1
  HostName localhost
  User user1
  ProxyCommand websocat -b ws://user1.robot.local/ssh`
        },
        {
          label: '方式 B：Port-Forward 直連 TCP 2222',
          code: `kubectl -n robot-dev port-forward svc/robot-infra-user1 2222:2222
ssh -p 2222 user1@127.0.0.1`
        }
      ]
    },
    {
      id: 'ros-fastdds',
      label: 'ROS 2 + MoveIt 2',
      title: 'FastDDS 16MB UDPv4 / 64MB SHM 與 MoveIt 2 檢驗',
      steps: [
        {
          label: '1. 驗證預設 FastDDS 16MB UDPv4 跨巢狀容器互通',
          code: `# 視窗 1（巢狀容器 Talker）
docker run --rm -it --network host \\
  -e ROS_DOMAIN_ID=$ROS_DOMAIN_ID \\
  -e RMW_IMPLEMENTATION=rmw_fastrtps_cpp \\
  osrf/ros:jazzy-desktop ros2 run demo_nodes_cpp talker

# 視窗 2（宿主桌面 Listener）
ros2 run demo_nodes_cpp listener`
        },
        {
          label: '2. 同容器高頻感測器切換 64MB SHM 並檢查 MoveIt 2 套件',
          code: `export FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-shm.xml
ros2 pkg list | grep -E 'moveit_core|moveit_py|moveit_servo'`
        }
      ]
    },
    {
      id: 'compose',
      label: 'Rootless Docker / Compose',
      title: '透過 podman.sock 執行 docker compose 與安全磁碟清理',
      steps: [
        {
          label: '1. 驗證 Podman Socket、GPU 穿透與 docker compose',
          code: `ls -l /run/user/1000/podman.sock
docker info --format '{{.Store.GraphDriverName}}'
docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi
docker compose version`
        },
        {
          label: '2. 安全清理未使用的映像與建置快取',
          code: `podman-prune-safe
df -h "$HOME" "$HOME/.local/share/containers" /tmp`
        }
      ]
    }
  ],

  /* Chapter 7: Real GPU E2E Metrics (doc/e2e-verification-report.md) */
  e2eBenchmarks: [
    { metric: 'GPU 實機平台', value: 'RTX 4070 Ti SUPER (16 GB)', note: '單一 robot-infra:minimal 容器內完成全鏈路' },
    { metric: 'Blender 4.5 幾何連續性', value: 'detached_links: []', note: '6-DOF 客製機械臂 + PBR 貼圖 + URDF/STL/OBJ 自動驗證' },
    { metric: 'MoveIt 2 OMPL 規劃成功率', value: '3 / 3 Targets (100%)', note: 'RRTConnect + FollowJointTrajectory 閉迴路追蹤' },
    { metric: '關節最大追蹤誤差', value: '≤ 0.0162 rad (0.93°)', note: 'Isaac Sim 6.2 PhysX DriveAPI 與 ROS 2 /joint_states 同步' },
    { metric: '動態障礙物避障對比', value: '0 / 33 vs 7 / 21 碰撞', note: 'MoveIt 2 障礙避讓零碰撞，對比無規劃直插 7/21 狀態碰撞' }
  ],

  /* Chapter 8: Verification Checklist & Troubleshooting */
  verificationItems: [
    {
      id: 'chk-helm-scope',
      group: 'A. 靜態 Helm Scope 與 9 Profiles / 13 Manifests 審計',
      title: '執行 scripts/verify-helm-scope.sh（9 組 Profile + CIDR + Guaranteed QoS + 0 Sidecars）',
      cmd: 'bash scripts/verify-helm-scope.sh',
      expect: '通過 helm lint、9 組 Profile（含 `hardened-multitenant-gpu`、`airgap-mig-gfx`、`strict-unprivileged`）與預渲染 Manifest 審計，確保 0 Cluster-Scoped 與嚴格 CIDR 子網驗證。'
    },
    {
      id: 'chk-node-sysctl',
      group: 'A. 靜態 Helm Scope 與 9 Profiles / 13 Manifests 審計',
      title: '套用 K8s 節點 Sysctl 調校與客製 AppArmor Profile（多租戶 GPU 節點）',
      cmd: 'sudo sysctl --system && sudo bash security/apparmor/install-apparmor-profile.sh && sudo aa-status | grep podman-rootless',
      expect: '`fs.inotify.max_user_instances=4096`、`rmem_max=67108864` 生效，且 `podman-rootless` AppArmor Profile 處於 enforce 狀態。'
    },
    {
      id: 'chk-smoke-gates',
      group: 'B. 執行期 3 大強制冒煙閘道（smoke-test-tenant.sh）',
      title: '執行 Gate A (GPU/Vulkan) + Gate B (Supervisord/SHM/UID 1000) + Gate C (Compose/Seccomp EPERM)',
      cmd: 'bash scripts/smoke-test-tenant.sh --namespace robot-dev --pod <pod-name> --check-netpol --expect-no-tun',
      expect: 'Gate A 驗證主容器與巢狀容器 GPU/Vulkan；Gate B 驗證全部服務 RUNNING 與 `/api/health` 200；Gate C 驗證 `docker compose` 與 `SYS_bpf`/`SYS_keyctl` 回傳 `EPERM`；無 `/dev/net/tun` 掛載。'
    },
    {
      id: 'chk-strict-unpriv',
      group: 'B. 執行期 3 大強制冒煙閘道（smoke-test-tenant.sh）',
      title: '若部署 Strict Unprivileged 模式，驗證 NoNewPrivs=1 與 0 Capabilities',
      cmd: 'bash scripts/smoke-test-tenant.sh --namespace robot-dev --pod <pod-name> --strict-unprivileged',
      expect: '`/proc/self/status` 確認 `NoNewPrivs: 1`、`CapEff: 0000000000000000` 且 `/etc/sudoers.d` 為空唯讀目錄。'
    },
    {
      id: 'chk-pvc-chaos',
      group: 'C. PVC 混沌復原與端到端機器人工具鏈',
      title: '執行 scripts/test-pvc-recovery.sh 驗證 Pod 強刪後資料與 SSH 金鑰持久性',
      cmd: 'bash scripts/test-pvc-recovery.sh --namespace robot-dev --deployment robot-infra-user1',
      expect: '刪除 Pod 觸發重建後，個人家目錄測試檔與 SSH Host Key 指紋保持 100% 一致。'
    },
    {
      id: 'chk-ros-e2e',
      group: 'C. PVC 混沌復原與端到端機器人工具鏈',
      title: '驗證 ROS 2 Jazzy + MoveIt 2、FastDDS 16MB/64MB、Blender 4.5 與 Isaac Sim',
      cmd: 'kubectl -n robot-dev exec deploy/robot-infra-user1 -- bash -lc "ros2 pkg list | grep moveit_py && blender --version | head -n 1 && ls -l /etc/ros/fastdds-*.xml /usr/local/bin/launch-isaac-sim"',
      expect: '確認 `moveit_py`、Blender 4.5.17、`fastdds-localhost.xml`、`fastdds-shm.xml` 與 `launch-isaac-sim` 全數就緒。'
    }
  ],

  troubleshooting: [
    {
      category: 'NFS 叢集儲存',
      symptom: '在 NFS 叢集啟用 Rootless Docker 時，Podman 報 overlayfs / xattr / lock 或 chown (root_squash) 錯誤',
      cause: 'Rootless Podman 的 `overlay` / `fuse-overlayfs` 驅動不支援 NFS 檔案系統語意；若 NFS 啟用 `root_squash`，InitContainer 以 UID 0 執行 `chown` 亦會被拒絕。',
      fix: '請套用 `examples/users/values-nfs-multitenant.yaml`：將 `rootlessDocker.storage.type` 設為 `emptyDir`（Node 本機磁碟，如 `30Gi`），並設 `rootlessDocker.ownershipInitContainer.enabled=false`。家目錄與 Isaac/Skill ROX 仍可安心使用 NFS。'
    },
    {
      category: 'Air-Gap 離線映像',
      symptom: '離線機房內 `docker pull` 仍嘗試連向 `docker.io` 或卡在 NetworkPolicy Egress 逾時',
      cause: '未掛載私有 Registry 重導設定或 NetworkPolicy 未將內網 Harbor CIDR 加入白名單。',
      fix: '啟用 `airgap.registries.enabled=true` + `blockDockerIo=true` + 設定 `mirrors`，並將內網 Harbor IP 段加入 `networkPolicy.allowRegistryCidrs`（同時將 `allowPublicHttpsEgress` 設為 `false`）。'
    },
    {
      category: 'Strict Unprivileged',
      symptom: '啟用 `security.strictUnprivileged=true` 後 XRDP 無法啟動或 `docker` 指令不可用',
      cause: 'Strict Unprivileged 強制 `NoNewPrivs=1`、`capabilities.drop: [ALL]` 與空唯讀 `/etc/sudoers.d`，因此 `sudo-root`（XRDP 依賴）與 Rootless Podman UserNS 均會刻意停用。',
      fix: '此模式請設定 `xrdp.enabled=false` 與 `rootlessDocker.enabled=false`，改由 Selkies WebSockets (`/`) 與 Rootless SSH (`/ssh`) 進行開發。'
    },
    {
      category: 'ROS 2 FastDDS',
      symptom: '高頻 RGB-D / 點雲話題掉幀，或切換 `fastdds-shm.xml` 後與巢狀容器互通失敗',
      cause: '預設 `fastdds-localhost.xml`（16MB UDPv4）在超高頻影像下受限於節點 `rmem_max`；而 `fastdds-shm.xml` 使用 `/dev/shm`，無法跨越彼此 `/dev/shm` 隔離的 Outer ↔ Inner 容器。',
      fix: '先於 K8s 節點套用 `net.core.rmem_max=67108864`（`doc/k8s-node-setup.md`）。同容器大流量可設 `FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-shm.xml`；跨巢狀容器通訊請維持預設 `fastdds-localhost.xml`。'
    },
    {
      category: '輸入與串流',
      symptom: '瀏覽器切分頁出現按鍵卡死，或多租戶部署時 WebRTC 連接埠衝突',
      cause: '早期 WebRTC 固定 `hostPort` 容易在同節點多租戶環境衝突；瀏覽器失焦則可能遺失 keyup 事件。',
      fix: '現行預設已切為 `selkies.mode=websockets`（`udpMuxPort: 0`）徹底消除埠衝突；並確認 `SELKIES_WEB_ROOT=/opt/selkies/web-patched` 與 Xvfb `-r` 維持啟用。'
    },
    {
      category: 'Isaac Sim 6.2',
      symptom: '共享唯讀 `/opt/isaac-sim` 寫入失敗、NFS 卡頓，或 `isaacsim.ros2.bridge` ABI 衝突',
      cause: '直接執行原生二進位會寫入唯讀掛載或把大量 Shader 快取寫向 NFS，且系統 `/opt/ros/jazzy` 的 `LD_LIBRARY_PATH` 會與內建橋接庫衝突。',
      fix: '一律使用 `launch-isaac-sim`（NFS 叢集可設 `ISAAC_CACHE_ROOT=/tmp/isaac-cache` 留在 Node 本機），啟用 `ISAAC_ENABLE_ROS2_BRIDGE=1` 時會自動淨化 `LD_LIBRARY_PATH` 並對齊 `ROS_DOMAIN_ID`。'
    }
  ],

  /* Chapter 9: Complete values.yaml Parameter Dictionary */
  valuesReference: [
    { section: 'user', key: 'user.name', def: 'developer', desc: '預設用戶名稱、動態重命名 UID 1000 帳號與 `app.kubernetes.io/user` 標籤值。' },
    { section: 'user', key: 'user.timezone', def: 'UTC', desc: '容器時區 `TZ`（如 `Asia/Taipei`）。' },
    { section: 'user', key: 'user.rosDomainId', def: '0', desc: '獨立 `ROS_DOMAIN_ID`，多用戶各自隔離本機 FastDDS。' },
    { section: 'user', key: 'user.auth.username', def: 'developer', desc: 'Selkies Basic Auth 帳號（多用戶建議與用戶名一致或使用 `existingSecret`）。' },
    { section: 'user', key: 'user.auth.password', def: 'changeme', desc: 'Selkies / SSH / XRDP 預設密碼（生產環境請務必更換或改用 `existingSecret`）。' },
    { section: 'user', key: 'user.auth.existingSecret', def: '""', desc: '引用同 Namespace 既有憑證 Secret（含 `username`、`password`）。' },
    { section: 'image', key: 'image.repository', def: 'docker.io/fritingo/robot-infra', desc: '單一統一容器映像儲存庫。' },
    { section: 'image', key: 'image.tag', def: 'minimal', desc: '現行單映像版本標籤。' },
    { section: 'image', key: 'image.pullPolicy', def: 'IfNotPresent', desc: '映像拉取策略（離線節點預載映像時可用 `Never`）。' },
    { section: 'selkies', key: 'selkies.port', def: '8080', desc: 'Selkies 2.3.0 Web UI 與串流埠。' },
    { section: 'selkies', key: 'selkies.mode', def: 'websockets', desc: '現行預設為 `websockets`（免開 UDP/hostPort）；內網低延遲可選 `webrtc`。' },
    { section: 'selkies', key: 'selkies.udpMuxPort', def: '0', desc: '大於 0 時暴露固定 WebRTC UDP Mux 埠。' },
    { section: 'selkies', key: 'selkies.wayland', def: 'false', desc: '`false` 啟動 X11 XFCE4；`true` 切換 Wayland `labwc` + `xwayland`。' },
    { section: 'selkies', key: 'selkies.framerate / videoBitrate', def: '30 / 4000', desc: '串流影格率上限（FPS）與視訊位元率（Kbps）。' },
    { section: 'selkies', key: 'selkies.enableBasicAuth', def: 'true', desc: '是否啟用 Selkies HTTP Basic 驗證。' },
    { section: 'xrdp', key: 'xrdp.enabled', def: 'true', desc: '是否啟用 `xrdp`、`xrdp-sesman` 與 `rdp-ws`（`strictUnprivileged` 建議設 `false`）。' },
    { section: 'xrdp', key: 'xrdp.port / wsPort', def: '3389 / 3390', desc: '原生 XRDP TCP 埠與 `rdp-ws` (`websocat`) WebSocket 埠。' },
    { section: 'xrdp', key: 'xrdp.ingressPath', def: '/rdp', desc: 'Ingress 轉發至 `rdp-ws` 的路徑。' },
    { section: 'ssh', key: 'ssh.enabled', def: 'true', desc: '是否啟用 Rootless `sshd` 與 `ssh-ws`。' },
    { section: 'ssh', key: 'ssh.port / wsPort', def: '2222 / 2223', desc: 'Rootless OpenSSH TCP 埠與 `ssh-ws` WebSocket 埠。' },
    { section: 'ssh', key: 'ssh.ingressPath', def: '/ssh', desc: 'Ingress 轉發至 `ssh-ws` 的路徑。' },
    { section: 'ssh', key: 'sshHostKeys.enabled', def: 'false', desc: '建立並唯讀掛載 K8s Secret 至 `/etc/ssh/ssh_host_keys` (`0440`) 固定指紋。' },
    { section: 'workspace', key: 'workspacePorts.isaacApi', def: '8226', desc: 'Service 暴露之 Isaac Sim 內部 API 埠。' },
    { section: 'workspace', key: 'workspacePorts.blenderMcp', def: '9876', desc: 'Service 暴露之 Blender MCP 埠。' },
    { section: 'gpu', key: 'gpu.enabled', def: 'true', desc: '是否掛載 NVIDIA GPU / MIG；`false` 切換純 CPU 模式。' },
    { section: 'gpu', key: 'gpu.resourceName / count', def: 'nvidia.com/gpu / 1', desc: '支援整卡或 MIG（如 `nvidia.com/mig-1g.24gb.gfx`）。' },
    { section: 'resources', key: 'resources.guaranteedQos', def: 'false', desc: '設為 `true` 時將 CPU/RAM `requests` 鎖定等於 `limits` 取得 Guaranteed QoS。' },
    { section: 'resources', key: 'strategy.type', def: 'Recreate', desc: '預設 `Recreate` 避免單 GPU / Quota 滾動更新卡死；可選 `RollingUpdate`。' },
    { section: 'storage', key: 'storage.personalPvc.*', def: 'enabled: true, 30Gi RWO, keepOnDelete: true', desc: '掛載至 `/home/<user>`，支援 `existingClaim`、`storageClassName` 與防誤刪。' },
    { section: 'storage', key: 'storage.tmpDirSizeLimit', def: '4Gi', desc: '獨立 `/tmp` `emptyDir` 上限（亦可供 NFS 節點存放 `ISAAC_CACHE_ROOT`）。' },
    { section: 'storage', key: 'storage.shmSizeLimit', def: '8Gi', desc: '`/dev/shm` 記憶體型 `emptyDir` 上限。' },
    { section: 'storage', key: 'storage.sharedIsaacPvc.*', def: 'enabled: false, 50Gi RWX', desc: '唯讀掛載 `/opt/isaac-sim`，支援 `existingClaim` 多租戶共享。' },
    { section: 'storage', key: 'storage.sharedIsaacAssetsPvc.*', def: 'enabled: false, 100Gi RWX', desc: '唯讀掛載 `/opt/isaac-sim-assets`，支援 `existingClaim`。' },
    { section: 'storage', key: 'robotSkill.mode', def: 'none', desc: '設為 `roxPvc` 時唯讀掛載團隊共用 `/opt/robot-skill` PVC。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.enabled', def: 'false', desc: '啟用 Pod 內 Rootless Docker (`mig-podman`) 與 49-syscall Seccomp。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.mountTun', def: 'false', desc: '預設關閉消除 `/dev/net/tun` HostPath 攻擊面。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.socket.enabled / path', def: 'true / /run/user/1000/podman.sock', desc: '啟用 Rootless Podman Unix Socket 與 `DOCKER_HOST` 支援 `docker compose`。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.storage.type', def: 'pvc', desc: '`pvc`（Block RWO 20Gi）或 `emptyDir`（Node 本機磁碟，**NFS 叢集必選**）。' },
    { section: 'rootlessDocker', key: 'rootlessDocker.ownershipInitContainer.enabled', def: 'false', desc: '啟用輕量 `busybox:1.36` InitContainer 修復 PVC UID 1000 權限（NFS `root_squash` 請保持 `false`）。' },
    { section: 'security', key: 'security.strictUnprivileged', def: 'false', desc: '極致零提權模式：`NoNewPrivs=1`、`drop ALL`、`RuntimeDefault`、空唯讀 `/etc/sudoers.d`、停用 Podman。' },
    { section: 'security', key: 'security.appArmor.enabled / localhostProfile', def: 'false / podman-rootless', desc: '啟用客製 AppArmor Profile（取代 Unconfined），需先於節點執行 `install-apparmor-profile.sh`。' },
    { section: 'security', key: 'networkPolicy.enabled', def: 'false', desc: '建立 Default-Deny Ingress/Egress NetworkPolicy，封鎖內網與 `169.254.0.0/16` Metadata。' },
    { section: 'security', key: 'networkPolicy.allowPublicHttpsEgress / allowRegistryCidrs', def: 'true / []', desc: 'Air-Gap 環境設 `false` 並於 `allowRegistryCidrs` 僅放行內網 Harbor CIDR。' },
    { section: 'security', key: 'tenantQuota.enabled / extendedResources', def: 'false / {}', desc: '啟用 Namespace `ResourceQuota`，可透過 `extendedResources` 限制 GPU / MIG 總數。' },
    { section: 'security', key: 'limitRange.enabled', def: 'false', desc: '啟用 Namespace `LimitRange` 限制容器與 PVC 最小/最大配額。' },
    { section: 'airgap', key: 'airgap.registries.enabled / blockDockerIo', def: 'false / false', desc: '掛載 `/etc/containers/registries.conf` ConfigMap 重導內網 Mirror 並封鎖 `docker.io`。' },
    { section: 'ingress', key: 'ingress.routingMode / baseDomain', def: 'subdomain / robot.local', desc: '支援 `subdomain` (`<user>.<baseDomain>`) 或 `subfolder` (`<baseDomain>/<user>`)。' },
    { section: 'ingress', key: 'ingress.proxyBodySize / tls.enabled', def: '"4g" / false', desc: '大型資產上傳限制與 HTTPS/WSS TLS 憑證開關。' },
    { section: 'users', key: 'users.<name>', def: '{}', desc: '多用戶覆寫表：非空時深度合併全域預設值，為每位用戶渲染獨立隔離堆疊。' }
  ],

  repoTree: `robot-infra/
├── Dockerfile                                    # 單一映像 (Ubuntu 24.04 + Selkies 2.3.0 + ROS 2 Jazzy + MoveIt 2 + Blender 4.5 + Epiphany)
├── README.md                                     # 專案總覽、最新單機 Docker 指令與指南索引
├── SPEC.md                                       # 單一 Namespace、零 Sidecar 規格書
├── doc/                                          # 模組化架構、安全、節點調校與驗證文件
│   ├── selkies-rdp-ssh.md                        # Selkies / XRDP (/rdp) / SSH (/ssh) 連線操作指南
│   ├── ros2-rootless-docker.md                   # ROS 2 FastDDS (16MB UDPv4 / 64MB SHM) 與 Rootless Docker/Compose
│   ├── blender-isaac-sim.md                      # Blender 4.5 MCP、USD 匯出與 Isaac Sim 6.2 指南
│   ├── helm-multiuser-pvc.md                     # Helm users.<name> 多用戶、Subdomain/Subfolder 與 By-User PVC
│   ├── rootless-docker-security.md               # 三級安全模型、AppArmor、49-Syscall Seccomp 與 CVE 瘦身報告
│   ├── k8s-node-setup.md                         # K8s 節點 Sysctl、NFS 掛載準則與單節點 16–32 人容量估算
│   ├── tenant-compose-runbook.md                 # 租戶內 docker compose 與 podman-prune-safe 運維手冊
│   ├── verification-guide.md                     # 9 Helm Profiles、3 強制冒煙閘道與 PVC 混沌測試指南
│   └── e2e-verification-report.md                # 實機 RTX 4070 Ti SUPER 全鏈路 E2E 驗證報告 (Blender→Isaac→MoveIt 2)
├── charts/robot-infra/                           # 唯一 Helm Chart (v2.0.0, appVersion: minimal)
│   ├── Chart.yaml / values.yaml
│   ├── files/podman-rootless-seccomp.json        # 封鎖 49 項高風險 Syscall 之 Localhost Seccomp
│   ├── examples/mig-parted-config.yaml           # NVIDIA MIG 切片範例
│   └── templates/                                # 10 種 100% Namespace-Scoped 模板 (0 Cluster-Scoped)
│       ├── _helpers.tpl
│       ├── deployment.yaml / service.yaml / ingress.yaml / pvc.yaml / secret.yaml
│       ├── networkpolicy.yaml / resourcequota.yaml / limitrange.yaml
│       └── configmap-registries.yaml / secret-ssh-hostkeys.yaml
├── security/apparmor/                            # 客製 AppArmor Profile (podman-rootless) 與節點安裝腳本
├── examples/
│   ├── users/{user1,user2,values-nfs-multitenant}.yaml
│   ├── manifests/{user1,user2,hardened-multitenant-gpu,values-airgap-mig-gfx,values-strict-unprivileged,values-nfs-multitenant}.yaml
│   └── e2e_custom_arm/                           # 實機 6-DOF 客製機械臂 SSOT + Blender + MoveIt 2 驗證專案
├── config/                                       # 系統環境、雙 FastDDS (localhost/shm)、Air-Gap Selkies、XRDP、Blender MCP
├── scripts/                                      # entrypoint、init-perms、start-*、browser、mig-podman、verify-helm-scope、smoke-test-tenant、test-pvc-recovery
├── supervisor/                                   # 非 Root supervisord 程序定義（含 rdp-ws 與 podman-service）
└── docs/                                         # 互動式可視化架構與操作手冊 (GitHub Pages / 本網站)
    ├── .nojekyll
    ├── index.html
    └── assets/handbook-data.js`
};
