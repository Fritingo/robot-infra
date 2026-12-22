/* robot-infra v3.0.0 — Ground-Truth Architecture, B3+NAS+Local-Path, rdp-router, Trivy 0 CVE, Zero-Interference NetPol & Read-Only Monitoring Handbook Data */
window.HANDBOOK_DATA = {
  meta: {
    version: '3.0.0',
    image: 'registry.internal:5000/robot-infra/workspace:3.0.0',
    publicImage: 'docker.io/fritingo/robot-infra:v3.0.0',
    rdpRouterImage: 'registry.internal:5000/robot-infra/rdp-router:3.0.0',
    charts: 'charts/robot-platform + charts/robot-workspace (v3.0.0)',
    baseOs: 'Ubuntu 24.04 LTS',
    rosDistro: 'ROS 2 Jazzy + MoveIt 2 (rmw_fastrtps_cpp)',
    selkiesVersion: '2.3.0 (X11 XFCE4 · HTTP-only · WS + WebRTC udpMuxPort)',
    blenderVersion: '4.5.17 LTS + mcp-for-blender',
    nodeVersion: '22 LTS (tar@8.1.10 shim)',
    isaacVersion: 'Isaac Sim 6.2 (Shared NAS ROX PVC)',
    ecosystem: 'robot-infra v3.0.0 · robot-skill v3.3.0 · robot-curobo v1.2.0'
  },

  chapters: [
    { id: 'overview', num: '01', title: 'v3.0 艦隊架構與互動拓撲', short: '架構拓撲' },
    { id: 'features', num: '02', title: '核心原理與可視化剖析', short: '原理圖解' },
    { id: 'security', num: '03', title: '零干擾網路、安全與 Trivy CVE 稽核', short: '安全與 CVE' },
    { id: 'node-storage', num: '04', title: 'B3 + NAS + Local-Path 儲存與節點調校', short: '儲存與節點' },
    { id: 'quickstart', num: '05', title: 'Fleet 清冊與離線部署流水線', short: '部署流水線' },
    { id: 'operations', num: '06', title: '雙零迴圈 Charts 與唯讀監控', short: 'Charts 與監控' },
    { id: 'blender-mcp', num: '07', title: '三倉庫生態與實機 E2E 驗證', short: 'E2E 生態' },
    { id: 'verification', num: '08', title: 'CI 閘門、3-Gate 冒煙與排錯', short: '驗證與排錯' },
    { id: 'reference', num: '09', title: '雙 Chart 參數字典與目錄結構', short: '參數參考' }
  ],

  /* Interactive SVG Topology Data — Aligned with v3.0.0 Dual Zero-Loop Charts + B3+NAS+Local-Path + rdp-router + Zero-Interference NetPol */
  topology: {
    flows: [
      {
        id: 'all',
        label: '全路徑總覽 (v3.0)',
        summary: '100 租戶均攤於 4 台專用 GPU 節點（`workload=robot-gpu`，~25–30 人/節點）與 5 個團隊 Namespace（`robot-team-a..e`）；0 Cluster-Scoped、0 RBAC、零干擾 NetworkPolicy、`rdp-router` 單一入口、B3 + NAS + Local-Path 七重掛載與 Trivy 0 可修補 CVE 基線。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-selkies', 'pod-xrdp', 'pod-ssh', 'pod-ros', 'pod-blender', 'pod-podman', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-client-xrdp', 'e-ingress-svc', 'e-svc-selkies', 'e-svc-ssh', 'e-svc-xrdp', 'e-selkies-ros', 'e-ros-blender', 'e-podman-gpu', 'e-pod-pvc']
      },
      {
        id: 'desktop',
        label: 'Selkies X11 (WS / WebRTC)',
        summary: '無 HTTPS 純內網專用：Ingress HTTP `/` → `:8080`（WebSockets 支援 `jpeg` 保底編碼），或搭配每租戶獨立 `udpMuxPort`（`59001–59100` `hostPort`）+ `rtc-config-airgap.json` + Downward API `status.hostIP` 走 WebRTC 低延遲串流。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-selkies', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-ingress-svc', 'e-svc-selkies', 'e-selkies-ros', 'e-pod-pvc']
      },
      {
        id: 'ssh',
        label: 'OpenSSH (/ssh · :2222)',
        summary: '終端機與 VS Code Remote 經 HTTP Ingress `/ssh` → `:2223` (`websocat`) → 固定 `dev` Rootless `sshd`（`${SSH_PORT:-2222}`）；Ed25519 + RSA 4096 Host Keys 持久化於個人 NAS `/home/dev/.ssh/host_keys`。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-ssh', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-ingress-svc', 'e-svc-ssh', 'e-pod-pvc']
      },
      {
        id: 'xrdp',
        label: 'XRDP (rdp-router / :3389 / /rdp)',
        summary: '推薦透過單一入口 `infra/rdp-router`（`rdp.robot.internal:3389` + `Load balance info: <user>`，免 `websocat`）直連原生 XRDP，亦保留 `/rdp` → `rdp-ws :3390` → `xrdp :3389`；啟動動態生成 `/run/user/1000/xrdp/key.pem` (`0600`)。',
        activeNodes: ['client', 'ingress', 'svc', 'pod-xrdp', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-client-ingress', 'e-client-xrdp', 'e-ingress-svc', 'e-svc-xrdp', 'e-pod-pvc']
      },
      {
        id: 'sim',
        label: 'ROS 2 + MoveIt 2 + cuRobo',
        summary: '預設匯出 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp` 與 `fastdds-localhost.xml`（127.0.0.1 UDPv4，跨 Outer ↔ Inner `mig-podman` / `robot-curobo` 互通），外層可選 `ROS_FASTDDS_PROFILE=shm` 64MB Zero-Copy。',
        activeNodes: ['pod-selkies', 'pod-ros', 'pod-blender', 'pvc-storage'],
        activeEdges: ['e-selkies-ros', 'e-ros-blender', 'e-pod-pvc']
      },
      {
        id: 'podman',
        label: 'Rootless Podman / Compose',
        summary: '100 租戶全員啟用 `podman.sock` + `docker compose`，`overlay` 預設落盤於 GPU 節點專用 `robot-local-path` 本機 ext4 PVC (`60Gi`，Pod 重建保留 `docker images`)，並相容 `emptyDir` 模式與 v2→v3 SQLite `db.sql` 自動遷移。',
        activeNodes: ['pod-ssh', 'pod-podman', 'pod-ros', 'pvc-storage'],
        activeEdges: ['e-podman-gpu', 'e-pod-pvc']
      }
    ],

    nodes: {
      client: {
        id: 'client',
        title: '100 位內網開發者',
        subtitle: 'HTTP Browser · WebRTC UDP · rdp-router · VS Code',
        layer: 'Air-Gap Intranet Client',
        port: 'HTTP / WS / UDP 59001-59100 / TCP 3389·2222',
        desc: '無 HTTPS 內網環境下的三層保底連線：主力 Selkies WebRTC（每租戶獨立 UDP Mux 埠）或 WebSockets（`jpeg` 保底），搭配單一入口原生 XRDP（`rdp-router :3389` / `/rdp`）與 VS Code Remote-SSH（`:2222` / `/ssh`）。',
        metrics: { cpu: 12, ram: 22, gpu: 18, cpuText: '1.2 cores', ramText: '1.8 / 8 GiB', gpuText: 'Decode 18%' },
        details: [
          'HTTP-only Ingress（`ssl-redirect: "false"`）存取 `http://<user>.robot.internal/`',
          '原生 RDP（免 `websocat`）：Remmina / `xfreerdp3` 連 `rdp.robot.internal:3389` 帶 `Load balance info: <user>`',
          '備援隧道：`ProxyCommand websocat -b ws://<user>.robot.internal/ssh` 與 `/rdp`（帳號固定 `dev`）'
        ]
      },
      ingress: {
        id: 'ingress',
        title: 'HTTP Ingress + rdp-router + 零干擾 NetPol',
        subtitle: 'podSelector 鎖死 tenant · 0 全域政策',
        layer: 'Team Platform & Gateway Layer',
        port: '/ → 8080 · /ssh → 2223 · /rdp → 3390 · TCP 3389',
        desc: 'Ingress 停用 TLS 重導並設 3600s WebSocket 超時；選配 `rdp-router` 讓 100 人共享單一 TCP `:3389`。團隊 `NetworkPolicy` 強制將 `podSelector` 鎖定 `part-of=robot-infra` + `component=tenant`（嚴禁 `{}`），絕不影響同叢集其他 Namespace 或既有 Service。',
        metrics: { cpu: 4, ram: 8, gpu: 0, cpuText: '0.08 cores', ramText: '128 MiB', gpuText: 'N/A (0%)' },
        details: [
          'Ingress：僅放行 `ingress-nginx`（`8080/2223/3390`）、`robot-rdp-gateway/rdp-router`（`3389`）與內網用戶 CIDR',
          'Egress：僅放行 CoreDNS (`53`)、內網 Registry CIDR 與可選 `extraEgress`；阻斷租戶橫向互連',
          '零 RBAC、零 Cluster-Scoped、每個租戶 Pod 皆設 `automountServiceAccountToken: false`'
        ]
      },
      svc: {
        id: 'svc',
        title: '單租戶 ClusterIP Service',
        subtitle: 'Selector: part-of + component + name + instance + user',
        layer: 'Tenant Workspace (robot-workspace)',
        port: '8080 · 3389/3390 · 2222/2223 · udp-mux · 8226 · 9876',
        desc: '由 `charts/robot-workspace` 為每位租戶獨立產生（零迴圈），完整 5 標籤 Selector 杜絕串流；支援 `rdp-router` 直連 `<user>.<team>.svc.cluster.local:3389`，WebRTC 模式自動附加 `udp-mux` 埠。',
        metrics: { cpu: 2, ram: 3, gpu: 0, cpuText: '0.02 cores', ramText: '32 MiB', gpuText: 'N/A (0%)' },
        details: [
          '8080/TCP：Selkies X11 WebSockets / WebRTC Signaling',
          '3389/3390 (`xrdp`/`rdp-ws`) & 2222/2223 (`ssh`/`ssh-ws`)',
          '8226/TCP (`isaac-api`)、9876/TCP (`blender-mcp`) 與選配 UDP `59001–59100` (`udp-mux`)'
        ]
      },
      'pod-selkies': {
        id: 'pod-selkies',
        title: 'Selkies 2.3.0 X11 + Epiphany',
        subtitle: 'Priority 40 · XFCE4 Only · WS & WebRTC',
        layer: 'Single Pod Process (UID 1000 dev)',
        port: ':8080 · UDP 59001–59100',
        desc: 'v3.0 移除 Wayland `labwc`，專注穩定的 X11 XFCE4 + Xvfb (`-r`) 與防卡鍵前端；同時保留 WebSockets（內含 `jpeg` 無 HTTPS 保底編碼）與 WebRTC `udpMuxPort` + `rtc-config-airgap.json`。',
        metrics: { cpu: 26, ram: 20, gpu: 32, cpuText: '2.1 / 8 cores', ramText: '4.8 / 24 GiB', gpuText: 'NVENC 32%' },
        details: [
          '強制 `SELKIES_ENABLE_HTTPS=false`、`SELKIES_AIRGAPPED=true` 與 `SELKIES_ENABLE_INTERPOSERS=false`（防 Isaac Sim SIGSEGV）',
          'WebSockets 預設 `h264enc,h265enc,vp9enc,av1enc,jpeg` 確保無 HTTPS 瀏覽器可回退 `jpeg`',
          'WebRTC 模式啟用 `SELKIES_WEBRTC_ICE_LITE=true`、單人固定 `hostPort` (`59001–59100`) 與自動注入 `status.hostIP`'
        ]
      },
      'pod-xrdp': {
        id: 'pod-xrdp',
        title: 'XRDP + rdp-router / rdp-ws + 動態 TLS Key',
        subtitle: 'Priority 45/46/47 · 0600 Runtime Key',
        layer: 'Single Pod Process (UID 1000 dev)',
        port: ':3389 (TCP) · :3390 (WS)',
        desc: 'v3.0 全員保留 XRDP 作為無 HTTPS 絕對保底桌面；支援選配 `infra/rdp-router` 讓 100 人共享單一 TCP `:3389`（免 `websocat`），並於啟動時在記憶體 `/run/user/1000/xrdp/key.pem` 動態產生 `0600` 私鑰（映像內零靜態私鑰）。',
        metrics: { cpu: 10, ram: 12, gpu: 8, cpuText: '0.8 / 8 cores', ramText: '2.8 / 24 GiB', gpuText: 'GLX 8%' },
        details: [
          '單一入口原生 RDP：Remmina / `xfreerdp3` 連 `rdp.robot.internal:3389` 帶 `Load balance info: <user>`',
          'TLS 1.2/1.3 憑證存於 `/run/user/1000/xrdp/{cert,key}.pem`（RAM `emptyDir`，`0600`）',
          '備援 `rdp-ws` (`websocat v1.14.2`) 將 HTTP Ingress `/rdp` 轉發至 `127.0.0.1:3389`'
        ]
      },
      'pod-ssh': {
        id: 'pod-ssh',
        title: 'Rootless SSH + ssh-ws (dev)',
        subtitle: 'Priority 50/55 · NAS Persistent Host Keys',
        layer: 'Single Pod Process (UID 1000 dev)',
        port: ':2222 (TCP) · :2223 (WS)',
        desc: '固定登入帳號 `dev`（UID 1000），支援動態 `${SSH_PORT:-2222}`；已於 Dockerfile 清除建置期 `/etc/ssh/ssh_host_*`，改於個人 NAS PVC `/home/dev/.ssh/host_keys` 持久化 Ed25519 + RSA 4096 主機金鑰，Pod 重建指紋不變。',
        metrics: { cpu: 3, ram: 4, gpu: 0, cpuText: '0.2 / 8 cores', ramText: '0.8 / 24 GiB', gpuText: '0%' },
        details: [
          '無須叢集 Secret 管理百組主機私鑰，個人 NAS PVC 天然保存指紋',
          '支援透過 `SSH_AUTHORIZED_KEYS` 自動去重注入公鑰',
          '`ssh-ws` (`:2223`) 搭配 Ingress `/ssh` 支援 VS Code Remote-SSH 免直連防火牆'
        ]
      },
      'pod-ros': {
        id: 'pod-ros',
        title: 'ROS 2 Jazzy + MoveIt 2',
        subtitle: 'RMW_IMPLEMENTATION=rmw_fastrtps_cpp · Dual FastDDS',
        layer: 'Robotics & Motion Planning',
        port: '127.0.0.1 (auto rosDomainId 1..232)',
        desc: 'v3.0 實跑修復：`Dockerfile`、`/etc/environment`、`99-robotics-env.sh`、`init-perms.sh` 與 `mig-podman` 全面預設匯出 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp`，確保外層 Shell、`robot-skill` 預檢與內層 `robot-curobo` 一致互通。',
        metrics: { cpu: 44, ram: 38, gpu: 64, cpuText: '3.5 / 8 cores', ramText: '9.1 / 24 GiB', gpuText: 'Sim/Plan 64%' },
        details: [
          '預設 `fastdds-localhost.xml`（16MB UDPv4 `127.0.0.1`）：Outer ↔ Inner `mig-podman` / `robot-curobo` 強制規範',
          '外層同 Pod 大流量可設 `ROS_FASTDDS_PROFILE=shm` 啟用 `fastdds-shm.xml`（64MB Zero-Copy）',
          '`render-fleet.sh` 自動為 100 租戶分配 `ROS_DOMAIN_ID`（1..232）'
        ]
      },
      'pod-blender': {
        id: 'pod-blender',
        title: 'Blender 4.5.17 + Isaac 6.2 + Skill',
        subtitle: 'robot-skill v3.3.0 · robot-curobo v1.2.0',
        layer: '3D, Simulation & Ecosystem',
        port: ':9876 (MCP) · :8226 (Isaac API)',
        desc: '整合三倉庫統一規範：團隊共享 ROX `/opt/robot-skills`（`robot-skill v3.3.0`）與 `/opt/isaac-assets`，內層 `mig-podman` 執行 `robot-curobo v1.2.0` 並將 Warp/cuRobo JIT 快取持久化於 NAS `/home/dev/.local/curobo_cache/`。',
        metrics: { cpu: 36, ram: 34, gpu: 62, cpuText: '2.9 / 8 cores', ramText: '8.2 / 24 GiB', gpuText: 'RTX/cuRobo 62%' },
        details: [
          'Isaac Sim `:ro` 掛載搭配 `ISAAC_CACHE_ROOT` 覆寫避開唯讀與 NAS IOPS 熱點',
          '實測 RTX 4070 Ti SUPER 上 `robot-curobo` Warp CUDA JIT `300.21 ms` 寫入持久化 NAS 快取',
          '隔離虛擬環境已清除舊版 `pip`/`setuptools@70.3.0` 殘留，`blender_mcp.server` 完整可用'
        ]
      },
      'pod-podman': {
        id: 'pod-podman',
        title: 'Rootless Podman + Compose',
        subtitle: 'overlay on robot-local-path PVC (or emptyDir) · db.sql Auto-Migrate',
        layer: 'Nested Container Engine (100% Tenants)',
        port: '/run/user/1000/podman.sock',
        desc: '全員啟用 `podman.sock` + `docker compose`（固定 Go `1.26.12` + Compose `v5.8.1` 編譯）。`config/storage.conf` 鎖定原生 `overlay` 預設落於 GPU 節點本機 `robot-local-path` ext4 PVC (`60Gi`，Pod 重建保留 `docker images`；亦可透過 `--containers-mode emptyDir` 切回暫存模式)，並實作 v2→v3 SQLite `db.sql` 路徑自動遷移防止 exit 125 崩潰循環。',
        metrics: { cpu: 24, ram: 28, gpu: 45, cpuText: '1.9 / 8 cores', ramText: '6.7 / 24 GiB', gpuText: 'GPU Pass 45%' },
        details: [
          '共享團隊 `ConfigMap/robot-registries-conf` 將 `docker.io`/`ghcr.io`/`quay.io`/`nvcr.io` 全導內網 Registry',
          '`start-podman-service.sh` 偵測舊 `/home/ubuntu` `db.sql` 時先備份 `.pre-v3-migrate.bak` 再自動更新 `DBConfig`',
          '`mig-podman` 修正 `MIG_PODMAN_DRY_RUN=1` 單一前綴輸出，強制注入 `RMW_IMPLEMENTATION` 與 `fastdds-localhost.xml`'
        ]
      },
      'pvc-storage': {
        id: 'pvc-storage',
        title: 'B3 + NAS + GPU Local-Path 七重儲存',
        subtitle: 'NAS Home 40Gi + ROX · GPU Local-Path 60Gi · Cache 18Gi · RAM 5Gi',
        layer: 'B3 + NAS + Local-Path Hybrid Storage',
        port: '/home/dev · .local/share/containers · .cache · /run/user/1000',
        desc: '兼顧持久性與零 NFS 鎖檔的 7 重掛載：程式碼與資料永久存於個人 NAS PVC；Podman `overlay`（60Gi）預設使用僅限 `workload=robot-gpu` 節點的 `robot-local-path` 本機 ext4 PVC（重啟免重拉映像，亦支援切回 `emptyDir`）；`.cache`（10Gi）與 `/tmp`（8Gi）掛本機 `emptyDir`。',
        metrics: { cpu: 5, ram: 42, gpu: 0, cpuText: 'I/O Wait 5%', ramText: 'SHM+Run 2.1/5 GiB', gpuText: 'N/A (0%)' },
        details: [
          '持久層（NAS）：`/home/dev`（個人 40Gi RWO）+ `/opt/isaac-assets` & `/opt/robot-skills`（團隊共用 ROX）',
          '容器映像層（GPU Local-Path PVC 預設）：`<user>-containers` (`60Gi`, `robot-local-path` 本機 ext4，重啟保留 `docker images`，嚴禁 NFS)',
          '暫存與記憶體層：`.cache 10Gi` + `/tmp 8Gi`（Disk emptyDir）+ `/dev/shm 4Gi` + `/run/user/1000 1Gi`（Memory emptyDir）'
        ]
      }
    },

    tourSteps: [
      {
        nodeId: 'client',
        flowId: 'all',
        title: '步驟 1 / 6 — 100 人無 HTTPS 內網三層保底連線與 rdp-router',
        body: 'v3.0 針對純內網無 HTTPS 環境設計：網頁主力走 Selkies X11 WebRTC（每租戶獨立 UDP Mux `59001–59100`）或 WebSockets（`jpeg` 保底），原生桌面支援透過 `infra/rdp-router` 共享單一 TCP `:3389`（免 `websocat`），並保留 `/rdp` 與 OpenSSH (`/ssh`)。'
      },
      {
        nodeId: 'ingress',
        flowId: 'all',
        title: '步驟 2 / 6 — 零干擾 NetworkPolicy 與零 RBAC 邊界',
        body: '5 個團隊 Namespace 各自套用 `charts/robot-platform`：`NetworkPolicy` 強制鎖定 `part-of=robot-infra` + `component=tenant`（嚴禁空 `podSelector: {}`），僅放行 Ingress、`robot-rdp-gateway/rdp-router` 與內網 CIDR，對叢集其他既有服務零影響。'
      },
      {
        nodeId: 'pod-selkies',
        flowId: 'desktop',
        title: '步驟 3 / 6 — 固定帳號 dev、瘦身 X11 桌面與零靜態金鑰',
        body: '移除 Wayland `labwc`、動態 `/etc/passwd` 重寫與建置期靜態 SSH/Snakeoil/XRDP 金鑰。容器固定 `dev`（UID 1000 / `/home/dev`），XRDP 於 `/run/user/1000/xrdp/key.pem` 動態生成 `0600` 私鑰，SSH Host Keys 存於個人 NAS PVC。'
      },
      {
        nodeId: 'pod-ros',
        flowId: 'sim',
        title: '步驟 4 / 6 — ROS 2 Jazzy、RMW 預設修復與三倉庫生態',
        body: '外層與 `mig-podman` 全面預設匯出 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp`。外層↔內層（如 `robot-curobo v1.2.0`）強制走 `fastdds-localhost.xml` 127.0.0.1 UDPv4；同容器高頻感測器可切 `ROS_FASTDDS_PROFILE=shm`。'
      },
      {
        nodeId: 'pod-podman',
        flowId: 'podman',
        title: '步驟 5 / 6 — 全員 Rootless Compose、Air-Gap 鏡像與 DB 自動遷移',
        body: '100 租戶共享團隊 `robot-registries-conf` 全數指向內網 Registry（零外網限流）。`start-podman-service.sh` 內建 v2→v3 SQLite `db.sql` 路徑自動遷移，避免掛載舊卷時發生 exit 125 崩潰循環。'
      },
      {
        nodeId: 'pvc-storage',
        flowId: 'podman',
        title: '步驟 6 / 6 — B3 + NAS + Local-Path 七重掛載保護 NAS 與同節點 30 人',
        body: '程式碼與資料永久存於 NAS `/home/dev`；Podman `overlay`（60Gi）預設掛載於僅限 GPU 節點的 `robot-local-path` 本機 ext4 PVC（Pod 重建保留映像，亦支援 `--containers-mode emptyDir` 切回暫存模式），`.cache`（10Gi）與 `/tmp`（8Gi）走本機 `emptyDir`，兼顧原生 `overlay` 滿速與擋掉 60–80% NAS 小檔寫入。'
      }
    ]
  },

  /* Supervisord Process & Port Matrix */
  processes: [
    { priority: 'Boot (Entrypoint)', name: 'entrypoint.sh → init-perms.sh', port: '—', trigger: '容器 CMD 同步前置執行', role: '對齊固定帳號 `dev`（UID 1000）NAS/B3 目錄權限、於 `/run/user/1000/xrdp/` 動態生成 `0600` XRDP TLS 私鑰、同步密碼並匯出 `/tmp/pod-robotics.env`（含 `RMW_IMPLEMENTATION`），隨後 `exec supervisord`。' },
    { priority: '40', name: 'selkies', port: '8080 / TCP · UDP 59001–59100', trigger: '常駐（start-selkies.sh）', role: '啟動 Selkies 2.3.0 X11 XFCE4（無 Wayland）、Xvfb (`-r`) 與 `/api/health`；支援無 HTTPS 內網 `websockets`（含 `jpeg` 保底）與 `webrtc`（`udpMuxPort`）。' },
    { priority: '45', name: 'xrdp-sesman', port: '內部 Unix/TCP', trigger: 'XRDP_ENABLED=true（全員預設啟用）', role: '透過最小化 `/etc/sudoers.d/dev` 啟動 XRDP Session Manager（已移除寬鬆 `NOPASSWD:ALL`）。' },
    { priority: '46', name: 'xrdp', port: '3389 / TCP', trigger: 'XRDP_ENABLED=true', role: '使用 `/run/user/1000/xrdp/{cert,key}.pem` 提供 TLS 1.2/1.3 原生 RDP 連線；可透過 `infra/rdp-router` 共享單一 `:3389` 入口直連。' },
    { priority: '47', name: 'rdp-ws', port: '3390 / TCP', trigger: 'XRDP_ENABLED=true', role: '`start-rdp-ws.sh` 執行 `websocat v1.14.2`（SHA256 校驗），將 HTTP Ingress `/rdp` 轉發至 `127.0.0.1:3389`。' },
    { priority: '50', name: 'sshd', port: '${SSH_PORT:-2222} / TCP', trigger: 'SSH_ENABLED=true', role: '固定 `dev` Rootless OpenSSH，支援自訂 `SSH_PORT` 並將 Ed25519 + RSA 4096 主機金鑰持久化於 `/home/dev/.ssh/host_keys`。' },
    { priority: '55', name: 'ssh-ws', port: '${SSH_WS_PORT:-2223} / TCP', trigger: 'SSH_ENABLED=true', role: '`websocat` 二進位代理，將 HTTP Ingress `/ssh` WebSocket 轉發至 `127.0.0.1:${SSH_PORT:-2222}`。' },
    { priority: '60', name: 'podman-service', port: '/run/user/1000/podman.sock', trigger: 'PODMAN_SOCKET_ENABLED=true（全員）', role: '啟動前自動檢查/遷移 v2→v3 SQLite `db.sql`（備份 `.pre-v3-migrate.bak`），無 `/dev/net/tun` 時注入 `netns="host"` 支撐 `docker compose`。' },
    { priority: 'On-Demand', name: 'mig-podman · launch-isaac-sim · blender-mcp · tenant-gpu-status', port: 'CLI · 8226 · 9876', trigger: '開發者與維運診斷按需執行', role: '`mig-podman`（`docker` 別名）自動穿透 GPU/X11 與注入 `RMW_IMPLEMENTATION`；`tenant-gpu-status` 提供單 Pod JSON 診斷；另有 `podman-prune-safe` 與 `browser`。' }
  ],

  /* Chapter 2: Core Subsystems (6 Balanced Cards in 2-Column Grid) */
  subsystems: [
    {
      id: 'selkies-no-https',
      tag: 'HTTP-ONLY REMOTE DESKTOP · X11 XFCE4 · NO WAYLAND',
      title: '無 HTTPS 內網遠端桌面：Selkies WebRTC / WebSockets + XRDP 三層保底',
      summary: 'v3.0 移除 Wayland `labwc`，聚焦 X11 XFCE4 與 XRDP。因 Chrome/Edge 在非 HTTPS 下封鎖 WebCodecs (`VideoDecoder`)，平台透過三層傳輸確保 100 人在純 HTTP 內網穩定操作。',
      bullets: [
        '**第 1 層（WebRTC 主力）**：設定 `selkies_mode=webrtc` + 每人獨立 `udpMuxPort`（`59001–59100` `hostPort`）+ `rtc-config-airgap.json`（空 ICE）與自動注入 `status.hostIP`，瀏覽器允許純 HTTP 下接收 WebRTC 影音與鍵鼠。',
        '**第 2 層（WebSockets 備援）**：`selkies_mode=websockets` 預設納入 `jpeg` 軟體編碼回退（不依賴 WebCodecs），免開 UDP 防火牆。',
        '**第 3 層（XRDP + SSH 保底）**：原生 XRDP（`rdp-router :3389` / `/rdp`）使用啟動動態 `0600` TLS key；OpenSSH（`:2222` / `/ssh`）支援 VS Code Remote。'
      ],
      snippetTitle: 'fleet/tenants.csv（11 欄）切換 WebRTC / WebSockets 與單人容器空間',
      snippet: `# 欄位：user,team,gpu_count,cpu_req,cpu_lim,mem_req,mem_lim,nas_gi,udp_port,selkies_mode,containers_gi
# WebRTC 模式（指定唯一 udp_port 59001..59100，containers_gi 留空繼承預設 60Gi）
alice,robot-team-a,1,2,8,8Gi,24Gi,40,59001,webrtc,60

# WebSockets 模式（udp_port=0，免 hostPort，內建 jpeg 保底編碼；eve 可個別調大容器空間至 80Gi）
bob,robot-team-a,1,2,8,8Gi,24Gi,40,0,websockets,60
eve,robot-team-c,1,2,8,8Gi,24Gi,60,59003,webrtc,80`
    },
    {
      id: 'rdp-router-gateway',
      tag: 'SINGLE-ENTRYPOINT RDP HA · X.224 ROUTING · ZERO WEBSOCAT · SCRATCH GO',
      title: '單一入口多租戶 RDP X.224 高可用路由 Proxy（`infra/rdp-router`）',
      summary: '讓 100 位開發者共享 `ingress-nginx` 上唯一 1 個 TCP `:3389` 入口，預設高可用（`replicas: 2` + `topologySpreadConstraints` + `PodDisruptionBudget`），使用原生 Remmina / `xfreerdp3` / Windows `mstsc` 直連，免 `websocat` 且零 RBAC、Trivy `0/0` CVE。',
      bullets: [
        '**X.224 首包解析與安全重寫**：解析 TPKT + X.224 Connection Request 中的 `Load balance info`、`Cookie: msts=`、`mstshash=` 或 `tsv://` Token，核對白名單後剝除路由 Cookie 並完整保留 `RDP_NEG_REQ`。',
        '**自動熱重載與一鍵匯出設定檔**：`./scripts/fleet-ctl.sh render` 自動同步 `routes-configmap.yaml`（熱重載免重啟）；`./scripts/fleet-ctl.sh export-rdp-profiles` 一鍵批次產出雙擊即用的 `<user>.rdp` 與 `<user>.remmina`。',
        '**極小攻擊面與嚴格 NetworkPolicy**：基於 `scratch` + 靜態 Go（UID `65532`、唯讀根檔案系統、0 RBAC）；租戶 `NetworkPolicy` 僅放行 `robot-rdp-gateway/rdp-router` → `:3389`。'
      ],
      snippetTitle: '產出雙擊 RDP 設定檔與原生連線（免 websocat，共享單一 :3389）',
      snippet: `# 1. 批次匯出全艦隊 .rdp / .remmina 設定檔供發放給租戶（輸出於 repo 外）
./scripts/fleet-ctl.sh export-rdp-profiles --host rdp.robot.internal --out-dir /tmp/robot-rdp-profiles

# 2. FreeRDP (xfreerdp3) 直接連線（帳號固定 dev）
xfreerdp3 /v:rdp.robot.internal /u:dev /p:changeme /load-balance-info:alice /cert:ignore`
    },
    {
      id: 'podman-b3-migrate',
      tag: 'ROOTLESS PODMAN + COMPOSE · NATIVE OVERLAY · V2→V3 DB MIGRATION',
      title: '全員 Rootless Podman、`docker compose` 與 SQLite `db.sql` 自動遷移',
      summary: '100 租戶全員啟用 `podman.sock`（固定 Go `1.26.12` 編譯 `docker-compose v5.8.1`）。容器層預設掛載 GPU 節點專用 `robot-local-path` 本機 ext4 PVC (`60Gi`，重啟保留 `docker images`，嚴禁 NFS；亦可透過 `--containers-mode emptyDir` 切回暫存模式）。',
      bullets: [
        '**v2→v3 `db.sql` 自動遷移**：`start-podman-service.sh` 偵測舊 `/home/ubuntu` 路徑與 `/home/dev/.local/share/containers/storage` 不符時，先備份 `.pre-v3-migrate.bak`，無活躍容器自動更新 `DBConfig`，有活躍容器則記錄指引並緩停防無限重啟。',
        '**Air-Gap 零限流**：每團隊共享 1 份 `ConfigMap/robot-registries-conf`，將 `docker.io` / `ghcr.io` / `quay.io` / `nvcr.io` 全部導向 `registry.internal:5000`。',
        '**`mig-podman` 修復**：修正 `MIG_PODMAN_DRY_RUN=1` 重複 `[mig-podman]` 前綴問題，並強制注入 `-e RMW_IMPLEMENTATION=${RMW_IMPLEMENTATION:-rmw_fastrtps_cpp}`。'
      ],
      snippetTitle: '驗證 Rootless Podman、overlay 驅動與 mig-podman 乾跑',
      snippet: `# 1. 驗證原生 overlay 與內網 registries.conf
docker info --format '{{.Store.GraphDriverName}}'
cat /etc/containers/registries.conf

# 2. 乾跑檢查 mig-podman 注入的 GPU / FastDDS / RMW_IMPLEMENTATION
MIG_PODMAN_DRY_RUN=1 docker run --rm ubuntu:24.04 echo ok

# 3. 定期清理 60Gi 容器儲存（預設 robot-local-path PVC 或 emptyDir）避免觸發 85% 告警
podman-prune-safe`
    },
    {
      id: 'ros2-fastdds',
      tag: 'ROS 2 JAZZY + MOVEIT 2 · FASTDDS BOUNDARY RULE',
      title: 'FastDDS 雙組態邊界（127.0.0.1 UDPv4 跨容器 vs 64MB SHM 同容器）',
      summary: '外層 Shell（`Dockerfile` + `99-robotics-env.sh` + `init-perms.sh`）與內層 `mig-podman` 全面預設匯出 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp`，明確劃分跨容器 UDPv4 與同容器 SHM 邊界。',
      bullets: [
        '**跨容器強制規範（`fastdds-localhost.xml`）**：外層 Pod 與內層 `mig-podman`（含 `robot-curobo v1.2.0`）預設 `/dev/shm` 彼此隔離，**必須**維持 `127.0.0.1` 16MB UDPv4-only 互通。',
        '**外層同容器高頻寬（`fastdds-shm.xml`）**：外層 ROS 2 節點可設 `ROS_FASTDDS_PROFILE=shm` 啟用 64MB Zero-Copy SHM，而 `mig-podman` 與 `curobo_podman_ctl.py` 會自動阻擋 SHM 設定外洩至內層容器。',
        '**自動域隔離**：`render-fleet.sh` 自動依序指派 `ROS_DOMAIN_ID`（`1..232`）。'
      ],
      snippetTitle: '驗證 RMW_IMPLEMENTATION 與外層↔內層 FastDDS 互通',
      snippet: `# 外層 Shell 預設已匯出 RMW_IMPLEMENTATION=rmw_fastrtps_cpp
echo "RMW=$RMW_IMPLEMENTATION PROFILE=$FASTRTPS_DEFAULT_PROFILES_FILE"

# 即使外層啟用 ROS_FASTDDS_PROFILE=shm，內層 mig-podman 仍強制注入 fastdds-localhost.xml
docker run --rm --network host ubuntu:24.04 env | grep -E 'RMW_IMPLEMENTATION|FASTRTPS'`
    },
    {
      id: 'fleet-pipeline',
      tag: 'UNIFIED FLEET-CTL CLI · VALUES SCHEMA · PER-USER OVERRIDES · CI',
      title: '統一維運 `fleet-ctl.sh`、個別特例覆寫與 13 項 Chart Schema 測試',
      summary: '拆分為團隊層 `robot-platform` 與單租戶層 `robot-workspace`（兩者皆具 `values.schema.json` 嚴格驗證），以統一 Day-2 CLI `scripts/fleet-ctl.sh` 驅動離線渲染、批次憑證初始化、孤兒清理、故障搬遷與 GitHub Actions CI。',
      bullets: [
        '**三層 SSOT 清冊**：`fleet/teams.yaml`（團隊共用與 `infraImages` 映像版本）＋ `fleet/tenants.csv`（11 欄含 `containers_gi`）＋ `fleet/overrides/<user>.yaml`（單一租戶 MIG / `extraEnv` / `probes` / `ingress.annotations` 特例）。',
        '**零明文密碼與防呆清理**：`fleet-ctl.sh bootstrap-secrets` 批次補齊遺失 Secret（CSV 輸出 repo 外 `0600`）；`prune` 與 `reset-local-pvc` 預設乾跑且永不碰觸個人 NAS PVC 與 Secret。',
        '**完整 CI 與 Schema 閘門**：`.github/workflows/ci.yml` 自動執行 `bash -n`、`helm lint`、`test-charts.sh`（13 項正/負向測試）、`render-fleet.sh` diff、`verify-deploy.sh`（PVC+emptyDir）、`go test` 與 `promtool check/test rules`。'
      ],
      snippetTitle: '使用統一維運 CLI（fleet-ctl.sh）完成日常變更與交付',
      snippet: `# 1. 編輯 fleet/tenants.csv 或 fleet/overrides/<user>.yaml
# 2. 離線渲染 deploy/、rdp-router 路由表並同步 infra/ 映像版本
./scripts/fleet-ctl.sh render

# 3. 執行 CI 安全、零干擾 NetPol、配額與 13 項 Schema 測試
./scripts/fleet-ctl.sh verify && ./scripts/test-charts.sh

# 4. 批次補齊遺失 Secret（永不覆蓋既有）並檢視艦隊即時狀態
./scripts/fleet-ctl.sh bootstrap-secrets --create-namespaces --output /tmp/robot-tenant-credentials.csv
./scripts/fleet-ctl.sh status`
    },
    {
      id: 'trivy-cve-hardening',
      tag: 'TRIVY v0.77.0 AUDIT · 0 FIXABLE HIGH/CRITICAL · 0 SECRETS',
      title: 'Trivy 全映像安全修補：0 可修補 HIGH/CRITICAL 與 0 靜態密鑰',
      summary: '針對全部工作區、Local-Path Provisioner、Helper、RDP Router 與三倉庫離線技能包完成 Trivy 掃描修補，全數通過 `--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1` 零漏洞閘道。',
      bullets: [
        '**Node 22 npm `tar` 修補（21 HIGH → 0）**：將內建 `tar@7.5.24` 升至 `tar@8.1.10`，並以 `config/npm-tar-v7-shim.js` 維持 CommonJS v7-stream 相容（實測 `npm pack` 正常）。',
        '**移除隔離 venv `pip` 與建置期金鑰（`4 HIGH → 0` Secrets）**：清除 `/opt/mcp-for-blender` 與 Blender Python 內嵌舊版 `setuptools@70.3.0`，並於 apt layer 刪除靜態 SSH / Snakeoil / XRDP 私鑰。',
        '**外部相依全升級**：`local-path-provisioner` 升至 `v0.0.39`（消除 81 項 CVE），統一採用 `busybox:1.38-musl` 取代 EOL `alpine:3.20` 與 `busybox:1.36`。'
      ],
      snippetTitle: '可重現 Trivy 零可修補漏洞閘道掃描指令',
      snippet: `for img in \\
  docker.io/fritingo/robot-infra:v3.0.0 \\
  rancher/local-path-provisioner:v0.0.39 \\
  library/busybox:1.38-musl \\
  docker.io/fritingo/robot-infra:rdp-router-3.0.0; do
  docker run --rm -v /var/run/docker.sock:/var/run/docker.sock \\
    aquasec/trivy:latest image --scanners vuln,secret \\
    --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 "$img"
done`
    }
  ],

  /* Chapter 3: v3.0 Security Hardening Matrix */
  securityTiers: [
    {
      tier: '邊界 1 · 叢集零侵入',
      badge: '0 Cluster-Scoped · 0 RBAC',
      rootless: '全部 70+ 渲染物件均為 Namespace-scoped',
      caps: '`automountServiceAccountToken: false`（防 K8s API 滲透）',
      seccompAppArmor: '零 Role / RoleBinding / ClusterRole / ServiceAccount / CRD / GlobalNetPol',
      isolation: '僅靠 `nodeSelector: workload=robot-gpu` + `toleration` 鎖定 4 台專用 GPU 節點',
      useCase: '確保本平台部署與維運對同叢集其他業務 Namespace、Service 與非 GPU 節點零影響。'
    },
    {
      tier: '邊界 2 · 零干擾 NetworkPolicy',
      badge: '嚴禁 podSelector: {}',
      rootless: '每個團隊 NS 1 份標準 `networking.k8s.io/v1`',
      caps: '硬鎖 `part-of=robot-infra` + `component=tenant`',
      seccompAppArmor: '禁止租戶 Pod 橫向互連；預設阻斷 `0.0.0.0/0` 公網 Egress',
      isolation: '僅放行 Ingress NS、`robot-rdp-gateway/rdp-router`、內網用戶 CIDR、CoreDNS (`53`)、內網 Registry CIDR 與可選 `extraEgress`',
      useCase: '即使 Namespace 內存在其他服務或監控 Pod，也不受本平台 NetworkPolicy 誤攔。'
    },
    {
      tier: '邊界 3 · 容器、供應鏈與憑證硬化',
      badge: 'UID 1000 dev · Trivy 0/0',
      rootless: '全員 Rootless Podman（`mountTun: false`）',
      caps: 'drop ALL + 6 最小 Caps · 窄化 `/etc/sudoers.d/dev`（移除 `NOPASSWD:ALL`）',
      seccompAppArmor: 'Seccomp: `podman-rootless-seccomp.json`（擋 49 syscalls）· 可選 `Localhost/podman-rootless` AppArmor',
      isolation: 'Trivy `0/0` 可修補 CVE 與 `0` 靜態密鑰；動態 `/run/user/1000/xrdp/key.pem` (`0600`)；鎖定 Go 1.26.12 / Compose v5.8.1 與 `websocat`/`yq` SHA256',
      useCase: '同時滿足 100 人全員跑 `docker compose` 與純內網企業資安稽核要求。'
    }
  ],

  /* Chapter 3: Trivy Before/After Visual Drop Cards */
  cveMetrics: [
    {
      label: 'robot-infra:v3.0.0 (可修補 CVE)',
      before: 22,
      after: 0,
      beforeLabel: '修補前',
      afterLabel: '修補後',
      pctDrop: '22 → 0 (-100%)',
      note: '修補 21× npm tar@7.5.24（升 tar@8.1.10 shim）+ 1× setuptools@70.3.0 + 4→0 靜態密鑰'
    },
    {
      label: 'local-path-provisioner',
      before: 81,
      after: 0,
      beforeLabel: 'v0.0.30',
      afterLabel: 'v0.0.39',
      pctDrop: '81 → 0 (-100%)',
      note: '由 EOL Alpine 3.20.3 (4C / 77H) 升級至 v0.0.39，保留 PROVISIONER_NAME 與相容 CLI'
    },
    {
      label: 'Smoke / Helper / Router / Skills',
      before: 2,
      after: 0,
      beforeLabel: '修補前',
      afterLabel: '修補後',
      pctDrop: '0 / 0 PASS',
      note: 'alpine:3.20 (2H) → busybox:1.38-musl (0/0)；rdp-router、robot-skill 與 robot-curobo 皆 0/0'
    }
  ],

  /* Chapter 3: Full Trivy Audit Matrix (Aligned with doc/04-security-and-images.md & doc/archive/v3-cve-security-audit.md) */
  trivyAuditTable: [
    {
      image: 'fritingo/robot-infra:v3.0.0',
      before: '0 C / 22 H',
      after: '0 C / 0 H',
      secrets: '4 HIGH → 0',
      unfixed: '43 C / 597 H (上游無修補)',
      summary: '升級 `tar@8.1.10` (`npm-tar-v7-shim.js`)、卸載隔離 venv `pip`、清除建置期靜態 SSH/Snakeoil/XRDP 私鑰並執行 `apt-get upgrade`。'
    },
    {
      image: 'rancher/local-path-provisioner:v0.0.39',
      before: '4 C / 77 H',
      after: '0 C / 0 H',
      secrets: '0 → 0',
      unfixed: '0 C / 0 H',
      summary: '取代 `v0.0.30`（EOL Alpine 3.20.3），更新 `infra/local-path-gpu/local-path-gpu-nodes.yaml` 並支援 `-a` 參數迴圈解析。'
    },
    {
      image: 'library/busybox:1.38-musl',
      before: '0 C / 2 H (alpine:3.20)',
      after: '0 C / 0 H',
      secrets: '0 → 0',
      unfixed: '0 C / 0 H',
      summary: '統一用於 Local-Path Helper Pod、`SMOKE_COMPOSE_IMAGE`（取代 EOL `alpine:3.20`）與離線技能發佈包基底。'
    },
    {
      image: 'fritingo/robot-infra:rdp-router-3.0.0',
      before: '0 C / 0 H',
      after: '0 C / 0 H',
      secrets: '0 → 0',
      unfixed: '0 C / 0 H',
      summary: '`golang:1.26.12-bookworm` 零依賴靜態編譯至 `scratch`（UID `65532`、唯讀根檔案系統、0 RBAC）。'
    },
    {
      image: 'robot-skill:v3.3.0 · robot-curobo:v1.2.0',
      before: '0 C / 0 H',
      after: '0 C / 0 H',
      secrets: '0 → 0',
      unfixed: '0 C / 0 H',
      summary: '基於 `busybox:1.38-musl` 封裝最終版 `.zip` + `SHA256SUMS`，與三倉庫文件及映像標籤完全同步。'
    }
  ],

  netpolRules: [
    { dir: '對象鎖定 (podSelector)', target: 'app.kubernetes.io/part-of=robot-infra + app.kubernetes.io/component=tenant', desc: '**絕不使用空 `podSelector: {}`**，確保同 Namespace 或叢集內其他既有 Service 與非租戶 Pod 100% 不受管制。' },
    { dir: 'Ingress (HTTP 代理)', target: 'namespace: ingress-nginx → TCP 8080 / 3390 / 2223', desc: '放行 Ingress Controller 存取 Selkies (`/`)、RDP-WS (`/rdp`) 與 SSH-WS (`/ssh`)；阻斷同 Namespace 租戶間橫向流量。' },
    { dir: 'Ingress (RDP Router)', target: 'namespace: robot-rdp-gateway (pod: app.kubernetes.io/name=rdp-router) → TCP 3389', desc: '放行單一入口多租戶 X.224 路由 Proxy (`infra/rdp-router`) 依白名單分流連線至租戶 XRDP `:3389`。' },
    { dir: 'Ingress (內網直連)', target: 'ingressClientCidrs (10.0.0.0/8) → TCP 3389 / 2222 · UDP 59001–59100', desc: '放行公司內網網段直連原生 XRDP、OpenSSH 與 Selkies WebRTC UDP Mux 埠段。' },
    { dir: 'Egress (核心 DNS)', target: 'kube-system / k8s-app=kube-dns (+ 可選 dnsCidrs) → UDP & TCP 53', desc: '放行叢集與內部 DNS 解析。' },
    { dir: 'Egress (純內網 Registry)', target: 'registryEgress (10.100.0.0/16: 5000/80/443) + extraEgress', desc: '封鎖公網外洩，僅放行內網 Harbor/Registry 及選配內網 GitLab/APT/PyPI；NAS NFS 由節點 Kubelet 掛載，無需放行 Pod Egress 碰觸 NAS。' }
  ],

  /* Chapter 4: B3 + NAS + Local-Path 7-Mount Layout & GPU Node Tuning */
  sysctlTable: [
    { param: 'fs.inotify.max_user_instances', val: '8192', why: '單節點 30 位開發者同時開啟 VS Code、ROS 2、Podman 與桌面環境時，避免 `Too many open files`。' },
    { param: 'fs.inotify.max_user_watches', val: '2097152', why: '支撐單節點 30 人併發 `colcon build` 與 IDE 檔案監聽上限。' },
    { param: 'fs.aio-max-nr', val: '1048576', why: '避免 30 個高密度容器與內層資料庫/模擬器同時觸發非同步 I/O 配額不足。' },
    { param: 'kernel.pid_max', val: '4194304', why: '支撐單節點 30 個 Pod（每 Pod 含 XFCE4 + ROS 2 + Isaac Sim + Compose 多行程）併發執行。' },
    { param: 'GPU 本機容器碟 (/var/lib/robot-local-path)', val: '獨立 2–4 TB NVMe (ext4/xfs)', why: '預設 `robot-local-path` PVC 模式承載 30 人 × `60Gi` = 1.8TB 持久化 Podman 映像層（`init-gpu-node.sh` 會拒絕 NFS）。' },
    { param: 'Kubelet 本機磁碟 (/var/lib/kubelet)', val: '預設 ≥1 TB / emptyDir 模式 2.5–4 TB', why: '預設 PVC 模式承載 30 人 × `18Gi` (`.cache`+`/tmp`) = 540Gi；若採 `--containers-mode emptyDir` 則承載 30 人 × `78Gi` = 2.34TB。' },
    { param: '節點標籤與污點 (僅限 4 台 GPU)', val: 'workload=robot-gpu:NoSchedule', why: '透過 `scripts/init-gpu-node.sh` 手動一次性設定，不動叢集其他節點、免裝全域 DaemonSet。' }
  ],

  nfsStorageMatrix: [
    { mount: '1. /home/dev (個人 PVC)', nfsSafe: 'NAS NFS (永久 RW)', mode: 'RWO 40Gi · keepOnDelete', detail: '存放程式碼、Git、`docker-compose.yml`、Compose bind-mount 資料、`.ssh/host_keys` 與可選持久化 cuRobo/Warp JIT 快取（`/home/dev/.local/curobo_cache/`）。' },
    { mount: '2. /opt/isaac-assets & /opt/robot-skills', nfsSafe: 'NAS NFS (團隊 ROX)', mode: 'ReadOnlyMany (100Gi / 10Gi)', detail: '全團隊共用 1 份唯讀資產與 `robot-skill v3.3.0`，省下 100 份重複空間（詳見 `doc/01-production-deploy.md` 靜態 PV 共用與 `/opt/isaac-sim` 掛載指引）。' },
    { mount: '3. /home/dev/.local/share/containers', nfsSafe: '禁止放 NAS！(GPU Local ext4)', mode: 'robot-local-path PVC (60Gi 預設) / emptyDir', detail: 'Podman 原生 `overlay` `graphroot`：預設由僅限 `workload=robot-gpu` 節點的 `robot-local-path` 建立本機 ext4 PVC（Pod 重建保留 `docker images`），可透過 `--containers-mode emptyDir` 退回無狀態 `emptyDir`。' },
    { mount: '4. /home/dev/.cache', nfsSafe: '改掛本機減壓 NAS', mode: 'Node 本機 emptyDir (10Gi)', detail: '吸收 VS Code、瀏覽器、pip、npm、Shader 零碎小檔，幫 NAS 降低 **60–80% IOPS 壓力**。' },
    { mount: '5. /tmp', nfsSafe: 'Node 本機暫存', mode: 'Node 本機 emptyDir (8Gi)', detail: '存放 X11 socket、編譯暫存與 Isaac Sim 本機暫存（`ISAAC_CACHE_ROOT`）。' },
    { mount: '6. /dev/shm & 7. /run/user/1000', nfsSafe: '記憶體高速通道', mode: 'Memory emptyDir (4Gi / 1Gi)', detail: '`/dev/shm` 供 FastDDS/Chrome/Isaac 使用；`/run/user/1000` 供 `podman.sock`、`runroot` 與啟動動態 `0600` XRDP TLS key。' }
  ],

  capacityTable: [
    { tier: '單租戶基準 (標準 GPU/MIG)', perUser: 'Req 2C / 8Gi · Lim 8C / 24Gi · 1 GPU · 40Gi NAS · 60Gi Local PVC · 18Gi Cache', capacity: '25–30 人 / GPU 節點', notes: '單人 `Memory emptyDir` 佔 5Gi（計入 Pod Memory limit）；`Recreate` + `OnRootMismatch`。' },
    { tier: '單台專用 GPU 節點 (workload=robot-gpu)', perUser: '64–96 Cores · 384–512 GiB RAM · 獨立 2–4 TB NVMe (/var/lib/robot-local-path)', capacity: '4 台 GPU 節點支撐 100 人', notes: '透過 `topologySpreadConstraints` (`maxSkew: 1`) 自動均攤；需執行 1 次 `init-gpu-node.sh` 與安裝 `infra/local-path-gpu`。' },
    { tier: '單團隊 Namespace (robot-team-a..e)', perUser: 'Quota: Req 80C / 320Gi · Lim 160C / 640Gi · 20 GPU · 2600Gi Storage', capacity: '20 人 / 團隊 × 5 團隊 = 100 人', notes: '含 45 PVC / 25 Pod 上限（20 個人 NAS PVC + 20 個人 Local-Path PVC + 共享 ROX PVC + 緩衝）。' }
  ],

  /* Chapter 5: v3.0 Fleet Pipeline & 7 Deployment Scenarios */
  deployProfiles: [
    {
      id: 'fleet-pipeline',
      name: '1. 100 人 Fleet 離線渲染 + Pipeline 套用（主力）',
      badge: 'PRODUCTION PIPELINE',
      gpu: '5 Team NS × 20 人 · 4 GPU Nodes (workload=robot-gpu)',
      transport: '零 ArgoCD · 資料夾掃描 kubectl apply · 8 項 CI 閘門',
      desc: 'v3.0 標準交付流程（詳見 `doc/01-production-deploy.md`）：維護 `fleet/teams.yaml`、`fleet/tenants.csv`（11 欄）與選填 `fleet/overrides/<user>.yaml`，透過統一 CLI `./scripts/fleet-ctl.sh` 離線渲染、驗證、批次補齊 Secret、匯出 `.rdp`/`.remmina` 並套用至叢集。',
      command: `# 1. 依 fleet/{teams.yaml,tenants.csv,overrides/} 離線渲染 deploy/、rdp-router 與 infra/ 映像同步
./scripts/fleet-ctl.sh render

# 2. 執行 CI 安全、零干擾 NetPol、配額與 Air-Gap 稽核（必須 100% 通過）
./scripts/fleet-ctl.sh verify

# 3. 批次產生遺失的 <user>-auth Secret（永不覆蓋既有；CSV 權限 0600 存於 repo 外）
./scripts/fleet-ctl.sh bootstrap-secrets --create-namespaces --output /tmp/robot-tenant-credentials.csv

# 4. 產出雙擊即用的 .rdp / .remmina 連線設定檔並套用各團隊目錄
./scripts/fleet-ctl.sh export-rdp-profiles --host rdp.robot.internal --out-dir /tmp/robot-rdp-profiles
for d in deploy/00-*; do kubectl apply -f "$d/"; done`,
      notes: [
        '團隊 Namespace（`robot-team-a`..`e`）由叢集管理員或 `--create-namespaces` 建立，Chart 絕不渲染 Namespace 或任何 Cluster-Scoped 物件',
        '單機個人開發測試改用 `./scripts/fleet-ctl.sh dev-bootstrap`（詳見 `doc/02-single-node-dev.md`）；個別資源調校與離職清理見 `doc/06-resource-tuning-and-monitoring.md`'
      ]
    },
    {
      id: 'gpu-node-init',
      name: '2. 專用 GPU 節點一次性初始化（僅限 4 台）',
      badge: 'DEDICATED GPU NODES ONLY',
      gpu: 'Label + Taint: workload=robot-gpu:NoSchedule',
      transport: '免 Ansible · 免全域 DaemonSet · 零影響其他節點',
      desc: '先對 4 台 GPU 節點打上專屬標籤與污點，再於該 4 台手動執行一次 `scripts/init-gpu-node.sh`（自動套用 30 人/節點 sysctl、安裝 `podman-rootless-seccomp.json`、設定 containerd 內網 Registry 與驗證 `/var/lib/robot-local-path`）；若採預設 `pvc` 模式，再一次性套用 `infra/local-path-gpu/local-path-gpu-nodes.yaml`。',
      command: `# 1. 叢集端隔離 4 台專用 GPU 節點（其他節點完全不動）
kubectl label nodes gpu-node-{1..4} workload=robot-gpu
kubectl taint nodes gpu-node-{1..4} workload=robot-gpu:NoSchedule

# 2. 於這 4 台 GPU 節點先唯讀檢視（--check），再一次性套用 sysctl + Seccomp + 內網 Registry
./scripts/init-gpu-node.sh --check
sudo ./scripts/init-gpu-node.sh \\
  --install-seccomp \\
  --registry registry.internal:5000 \\
  --insecure-registry

# 3. 一次性安裝 GPU 節點專用 local-path Provisioner（僅預設 pvc 模式需要；emptyDir 模式可略過）
kubectl apply -f infra/local-path-gpu/local-path-gpu-nodes.yaml
kubectl -n robot-local-path rollout status deploy/local-path-provisioner --timeout=120s`,
      notes: [
        '若生產環境 Harbor 使用正式 TLS 憑證，請省略 `--insecure-registry`；詳細說明見 `doc/01-production-deploy.md §2–§3`',
        '寫入 `/etc/sysctl.d/99-robot-gpu-node.conf` 與 `/var/lib/kubelet/seccomp/podman-rootless-seccomp.json`，並強制拒絕 NFS 作為 `/var/lib/robot-local-path`'
      ]
    },
    {
      id: 'rdp-router-deploy',
      name: '3. 單一入口原生 RDP 高可用閘道 (rdp-router HA)',
      badge: 'OPTIONAL SINGLE-PORT :3389 (HA 2×)',
      gpu: '100 租戶共享單一 TCP :3389 · 免 websocat',
      transport: 'replicas: 2 · PDB minAvailable: 1 · scratch Go (0 RBAC · Trivy 0/0)',
      desc: '當開發者希望使用原生 Remmina / `xfreerdp3` / Windows `mstsc` 直連而免除本機安裝 `websocat` 時，一次性部署高可用 `infra/rdp-router`（2 副本 + `PodDisruptionBudget`）並於 `ingress-nginx` 暴露單一 TCP `3389`。',
      command: `# 1. 確保已由 ./scripts/fleet-ctl.sh render 更新 routes-configmap.yaml 後套用 rdp-router HA
./scripts/fleet-ctl.sh render
kubectl apply -f infra/rdp-router/rdp-router.yaml
kubectl apply -f infra/rdp-router/routes-configmap.yaml

# 2. 於 ingress-nginx 的 tcp-services ConfigMap 加入單一轉發規則：
#    data:
#      "3389": "robot-rdp-gateway/rdp-router:3389"

# 3. 驗證部署、產出雙擊 .rdp/.remmina 設定檔並以原生 xfreerdp3 連線
kubectl -n robot-rdp-gateway rollout status deploy/rdp-router --timeout=120s
./scripts/fleet-ctl.sh export-rdp-profiles --host rdp.robot.internal --out-dir /tmp/robot-rdp-profiles
xfreerdp3 /v:rdp.robot.internal /u:dev /p:changeme /load-balance-info:alice /cert:ignore`,
      notes: [
        '團隊 `NetworkPolicy` 預設已啟用 `networkPolicy.rdpRouter.enabled: true`，僅允許 `robot-rdp-gateway/rdp-router` 存取租戶 TCP `:3389`',
        '每次新增或刪除租戶後執行 `./scripts/fleet-ctl.sh render` 並 `kubectl apply -f infra/rdp-router/routes-configmap.yaml` 即自動熱重載，免重啟 `rdp-router` Pod'
      ]
    },
    {
      id: 'nas-rox-isaac',
      name: '4. NAS 共享資產與選配 Isaac Sim / Robot-Skills ROX PVC',
      badge: 'SHARED NAS ROX (1 COPY FOR 100 USERS)',
      gpu: 'ReadOnlyMany NAS NFS · 省下 100 倍空間',
      transport: '管理機離線解包上傳 · 5 Team NS 共用 · 選配 /opt/isaac-sim',
      desc: '對應 `doc/01-production-deploy.md §4` 與 `doc/03-tenant-user-guide.md §5`：將 Isaac Sim 6.2 資產與離線技能發佈包（`robot-skill:v3.3.0` / `robot-curobo:v1.2.0`）一次上傳至 NAS 唯讀目錄，並可在 `fleet/teams.yaml` 啟用 `defaults.storage.isaacSim.enabled: true` 自動掛載 `/opt/isaac-sim`。',
      command: `# 1. 於管理機自離線技能包取出 .zip（非 K8s 執行映像），校驗 SHA256 後解壓至 NAS /export/robot-skills
cid=$(docker create registry.internal:5000/fritingo/robot-skill:v3.3.0)
docker cp "$cid:/bundle/." ./skills-bundle/ && docker rm "$cid"
(cd skills-bundle && sha256sum -c SHA256SUMS && unzip -o robot-skill-v3-bundle.zip -d /mnt/nas/robot-skills)

# 2. 將 Isaac Sim 6.2 套件或資產上傳至 NAS（權限設 0755/0644 唯讀）
rsync -avh --progress ./isaac-sim-assets/ /mnt/nas/isaac-assets/

# 3. 選配啟用 /opt/isaac-sim：將 fleet/teams.yaml 中 defaults.storage.isaacSim.enabled 設為 true 後重新渲染
./scripts/fleet-ctl.sh render && ./scripts/fleet-ctl.sh verify

# 4. 驗證租戶 Pod 內唯讀掛載
kubectl -n robot-team-a exec deploy/alice -- ls -la /opt/robot-skills /opt/isaac-assets`,
      notes: [
        '容器內執行 Isaac Sim 務必搭配 `ISAAC_CACHE_ROOT=/tmp/isaac-cache`，將 Shader/Kit 暫存寫入本機 `emptyDir` 而非唯讀 NAS',
        '詳見 `doc/01-production-deploy.md §4`（生產共享 ROX）與 `doc/02-single-node-dev.md §3`（`fleet-ctl.sh dev-bootstrap` 單機靜態 PV）'
      ]
    },
    {
      id: 'no-https-verify',
      name: '5. 無 HTTPS 內網雙傳輸模式（WebRTC vs WebSockets）',
      badge: 'HTTP-ONLY VERIFICATION',
      gpu: 'WebRTC (udpMuxPort 59001–59100) / WebSockets (jpeg fallback)',
      transport: 'Ingress ssl-redirect=false · XRDP :3389 保底',
      desc: '透過 `fleet/tenants.csv` 第 9–10 欄逐人切換 `webrtc`（配唯一 `udp_port`）或 `websockets`（`udp_port=0`，含 `jpeg` 保底編碼），方便在貴司無 HTTPS 內網先行 A/B 實測。',
      command: `# 1. 檢視已渲染之 WebRTC 租戶（alice: UDP 59001）與 WebSockets 租戶（bob: 0）
grep -E 'SELKIES_MODE|UDP_MUX|hostPort' deploy/00-robot-team-a/10-alice.yaml deploy/00-robot-team-a/10-bob.yaml

# 2. 若 WebRTC 跨網段需指定 GPU 節點對外 IP，可於 workspace values 覆寫：
#    selkies.publicIpOverride: "<GPU_NODE_LAN_IP>"

# 3. 任何瀏覽器異常時，直接透過 rdp-router 或 /rdp WebSocket 保底連線
websocat -b tcp-listen:127.0.0.1:13389 ws://alice.robot.internal/rdp`,
      notes: [
        '若同叢集 Ingress 走純 HTTP，Chrome/Edge 封鎖 WebCodecs 時 WebSockets 會自動回退 `jpeg`；或改用 `webrtc` 走 `RTCPeerConnection`',
        '詳見 `doc/03-tenant-user-guide.md` 完整無 HTTPS 診斷表'
      ]
    },
    {
      id: 'docker-local',
      name: '6. 本機 Docker 單機驗證（固定 dev / UID 1000）',
      badge: 'SINGLE-HOST SMOKE TEST',
      gpu: 'All Host GPUs (--gpus all)',
      transport: 'Selkies (:8080) · XRDP (:3389/3390) · SSH (:2222/2223)',
      desc: '對應 `README.md` 與 `doc/archive/v3-cluster-and-skill-verification-report.md` 實測指令：固定帳號 `dev`（`/home/dev`）、動態 `0600` XRDP key、無 `/dev/net/tun`、49-syscall Seccomp。',
      command: `docker run -d --name robot-infra \\
  --gpus all --shm-size=4g \\
  --security-opt seccomp="$(pwd)/charts/robot-workspace/files/podman-rootless-seccomp.json" \\
  --security-opt apparmor=unconfined \\
  --cap-drop=ALL --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \\
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \\
  -v robot-podman-storage:/home/dev/.local/share/containers \\
  -p 8080:8080 -p 3389:3389 -p 2222:2222 -p 2223:2223 -p 3390:3390 \\
  -e NVIDIA_DRIVER_CAPABILITIES=all \\
  -e SELKIES_MODE=websockets \\
  -e SELKIES_ENABLE_HTTPS=false \\
  -e SELKIES_BASIC_AUTH_USER=dev \\
  -e SELKIES_BASIC_AUTH_PASSWORD=changeme \\
  -e PASSWD=changeme \\
  registry.internal:5000/robot-infra/workspace:3.0.0`,
      notes: [
        '掛載既有 v2.x `/home/ubuntu` Podman Volume 時，`start-podman-service.sh` 會自動備份並遷移 `db.sql`',
        '啟動後可於容器內執行 `bash scripts/smoke-test-tenant.sh --expect-no-tun` 跑完整 48 項 3-Gate 測試（預設使用 `busybox:1.38-musl`）'
      ]
    },
    {
      id: 'monitoring-import',
      name: '7. 匯入唯讀 Prometheus 告警、promtool 測試與 Grafana 儀表板',
      badge: 'READ-ONLY MONITORING (0 RBAC)',
      gpu: '對接既有 Prometheus + NVIDIA DCGM Exporter (honor_labels: true) + Grafana',
      transport: '純拉取指標 · promtool 單元測試 · 零自動縮容控制器',
      desc: '對應 `doc/06-resource-tuning-and-monitoring.md Part B`：將 6 條告警規則（含 `prometheus-alerts-test.yaml` 單元測試）與 4 列 12 圖表（共 16 panels，含 Panel 404 `Tenant Pod Restarts (1h)`）匯入既有監控系統。',
      command: `# 1. 離線驗證告警語法與 promtool 單元測試（CI 同步自動執行）
docker run --rm -v "$(pwd)/monitoring:/monitoring:ro" --entrypoint promtool \\
  prom/prometheus:latest check rules /monitoring/prometheus-alerts.yaml
docker run --rm -v "$(pwd)/monitoring:/monitoring:ro" --entrypoint promtool \\
  prom/prometheus:latest test rules /monitoring/prometheus-alerts-test.yaml

# 2. Prometheus 載入 monitoring/prometheus-alerts.yaml（DCGM scrape 務必設 honor_labels: true）
# 3. Grafana → Dashboards → Import 上傳 monitoring/grafana-gpu-fleet.json (16 panels)

# 4. 無監控環境快速巡檢與單租戶即時狀態
./scripts/fleet-ctl.sh status
kubectl -n robot-team-a exec deploy/alice -- /usr/local/bin/tenant-gpu-status`,
      notes: [
        '**DCGM Exporter 必須設 `honor_labels: true`**，否則 Prometheus 會覆寫 `namespace`/`pod` 標籤導致依租戶篩選之 GPU 告警與 Grafana 面板失效',
        '`RobotTenantPodOOMKilled` 僅於過去 15 分鐘內 `restarts_total` 有增加時觸發，避免歷史 OOM 造成永久誤報'
      ]
    }
  ],

  /* Chapter 5B: Complete 4-Category Docker Images Inventory (Ground Truth Across All 3 Repos) */
  dockerImages: [
    {
      cat: '1. Air-Gap 執行期 · 核心必備',
      image: 'registry.internal:5000/robot-infra/workspace:3.0.0',
      source: 'robot-infra/Dockerfile (Docker Hub: fritingo/robot-infra:v3.0.0)',
      when: '一律必備',
      role: '租戶 GPU 桌面主 Pod（Ubuntu 24.04 + Selkies 2.3.0 X11/XFCE4 + XRDP + SSH + ROS 2 Jazzy + MoveIt 2 + Blender 4.5.17 MCP + Rootless Podman + docker-compose v5.8.1；Trivy 0 Fixable CVE / 0 Secrets）。'
    },
    {
      cat: '1. Air-Gap 執行期 · Local-Path PVC 專用',
      image: 'registry.internal:5000/rancher/local-path-provisioner:v0.0.39',
      source: 'docker.io/rancher/local-path-provisioner:v0.0.39（鏡像：fritingo/robot-infra:local-path-provisioner-v0.0.39）',
      when: '僅預設 robot-local-path PVC 模式需要（emptyDir 模式免用）',
      role: '以專屬 PROVISIONER_NAME=robot-infra.io/local-path 監聽 workload=robot-gpu 節點上的 robot-local-path PVC，於 /var/lib/robot-local-path 建立 60Gi 本機 ext4/xfs PV 讓 Podman 映像跨重啟保留（Trivy 0/0 CVE）。'
    },
    {
      cat: '1. Air-Gap 執行期 · Local-Path Helper',
      image: 'registry.internal:5000/library/busybox:1.38-musl',
      source: 'docker.io/library/busybox:1.38-musl（鏡像：fritingo/robot-infra:busybox-1.38-musl）',
      when: '僅預設 robot-local-path PVC 模式需要（亦為 SMOKE_COMPOSE_IMAGE 預設映像）',
      role: 'Provisioner 按需於 workload=robot-gpu 節點啟動之短暫 helper-pod，執行 setup (mkdir -m 0755 + chown 1000:1000) 與 teardown (rm -rf)，並兼任 Gate C.3 compose 冒煙測試映像（取代 EOL alpine:3.20）。'
    },
    {
      cat: '1. Air-Gap 執行期 · 單一入口 RDP 路由',
      image: 'registry.internal:5000/robot-infra/rdp-router:3.0.0',
      source: 'infra/rdp-router/Dockerfile (Docker Hub: fritingo/robot-infra:rdp-router-3.0.0)',
      when: '選配（原生 Remmina / xfreerdp3 免 websocat）',
      role: '零依賴靜態 Go X.224 路由 Proxy（scratch、UID 65532、0 RBAC、Trivy 0/0 CVE）；全叢集只開單一 TCP :3389，依 Load balance info 分流至各租戶。'
    },
    {
      cat: '1. Air-Gap 執行期 · 選配內層 / 冒煙',
      image: 'robot-curobo:v2-jazzy · ubuntu:24.04 · busybox:1.38-musl · ros:jazzy-ros-base',
      source: 'robot-curobo/docker/Dockerfile.curobo 與官方映像（皆鏡像至 registry.internal:5000）',
      when: '選配（cuRobo v2 租戶 / smoke-test-tenant.sh）',
      role: '內層 Rootless Podman GPU 運動規劃（localhost/robot-curobo:v2-jazzy）與 3-Gate 冒煙測試（SMOKE_GPU_IMAGE / SMOKE_COMPOSE_IMAGE / SMOKE_ROS_IMAGE）。'
    },
    {
      cat: '2. 離線技能發佈包（非 K8s Pod）',
      image: 'fritingo/robot-skill:v3.3.0 (:v3) · fritingo/robot-curobo:v1.2.0 (:v1)',
      source: 'robot-skill/Dockerfile.bundle · robot-curobo/Dockerfile.bundle (busybox:1.38-musl)',
      when: '管理機一次性解包上傳 NAS',
      role: '封裝 .zip + SHA256SUMS；於管理機 docker create && docker cp 解包一次放上 /opt/robot-skills ROX PVC（注意：非 cuRobo 執行期容器）。'
    },
    {
      cat: '3. 外網建置機 FROM 基底（K8s 不拉取）',
      image: 'node:22-slim · golang:1.26.12-bookworm · ubuntu:24.04 · ros:jazzy-ros-base · busybox:1.38-musl',
      source: 'Dockerfile / infra/rdp-router/Dockerfile / Dockerfile.curobo / Dockerfile.bundle',
      when: '僅外網建置機 docker build',
      role: '編譯 Selkies Web UI、docker-compose v5.8.1、rdp-router、workspace 基底、cuRobo 基底與離線發佈包外殼；K8s 叢集完全不會拉取。'
    },
    {
      cat: '4. 叢集既有基礎設施（不由本倉庫部署）',
      image: 'ingress-nginx · CoreDNS · NVIDIA GPU Operator / dcgm-exporter · Prometheus · Grafana · NAS NFS CSI',
      source: '叢集既有維運堆疊',
      when: '叢集既有服務',
      role: '本專案不部署也不修改上述元件，僅唯讀匯入 monitoring/prometheus-alerts.yaml 與 grafana-gpu-fleet.json。'
    }
  ],

  /* Chapter 6: Dual Zero-Loop Helm Charts (8 Templates Total, 0 RBAC) */
  helmResources: [
    { kind: 'NetworkPolicy', file: 'robot-platform/templates/networkpolicy.yaml', scope: 'Team NS (1× / Team)', details: '零干擾核心：`podSelector` 硬鎖 `part-of=robot-infra` + `component=tenant`（嚴禁 `{}`）；隔離橫向流量並放行 Ingress、`rdp-router` (`robot-rdp-gateway` → `:3389`)、內網 CIDR、CoreDNS 與內網 Registry。' },
    { kind: 'ResourceQuota', file: 'robot-platform/templates/resourcequota.yaml', scope: 'Team NS (1× / Team)', details: '鎖定每團隊 20 人配額上限（預設 Req 80C/320Gi、Lim 160C/640Gi、20 GPU、2600Gi Storage、45 PVC、25 Pods）。' },
    { kind: 'LimitRange', file: 'robot-platform/templates/limitrange.yaml', scope: 'Team NS (1× / Team)', details: '限制單容器預設/最大 CPU & RAM（最大 16C / 64Gi）與單 PVC 上限（1Gi–200Gi）。' },
    { kind: 'ConfigMap + ROX PVCs', file: 'robot-platform/templates/shared-resources.yaml', scope: 'Team NS (1× / Team)', details: '建立 1 份團隊共用 `robot-registries-conf`（重導 `docker.io`/`ghcr.io`/`quay.io`/`nvcr.io` 至內網 Registry）與 2 份共享唯讀 NAS ROX PVC（`isaac-assets-rox`、`robot-skills-rox`）。' },
    { kind: 'Deployment', file: 'robot-workspace/templates/deployment.yaml', scope: 'Tenant (1× / User)', details: '零迴圈單租戶 Pod：`Recreate`、`automountServiceAccountToken: false`、固定 `dev` (`1000:1000`, `OnRootMismatch`)、`workload=robot-gpu` + `topologySpreadConstraints`、WebRTC 自動注入 `status.hostIP`、7 重 B3+NAS+Local-Path 掛載 + `registries.conf`。' },
    { kind: 'Service', file: 'robot-workspace/templates/service.yaml', scope: 'Tenant (1× / User)', details: '完整 5 標籤 Selector，暴露 `selkies (8080)`、`xrdp (3389)`、`rdp-ws (3390)`、`ssh (2222)`、`ssh-ws (2223)`、`isaac-api (8226)`、`blender-mcp (9876)` 與可選 UDP `udp-mux`。' },
    { kind: 'Ingress', file: 'robot-workspace/templates/ingress.yaml', scope: 'Tenant (1× / User)', details: '純 HTTP（`ssl-redirect: "false"`, `force-ssl-redirect: "false"`, 無 `spec.tls`），3600s WebSocket 超時，路由 `/`、`Exact /rdp`、`Exact /ssh`。' },
    { kind: 'PersistentVolumeClaim', file: 'robot-workspace/templates/pvc.yaml', scope: 'Tenant (1–2× / User)', details: '建立個人 NAS PVC（`<user>-home` 40Gi `nas-nfs`）與預設的 GPU 本機 ext4 PVC（`<user>-containers` 60Gi `robot-local-path`，含 Helm 檢查嚴禁 NFS）；兩者皆帶 `helm.sh/resource-policy: keep`。' }
  ],

  /* Chapter 6A: v3.0 Read-Only Prometheus + DCGM Alerts (Zero RBAC) */
  idleMonitoringSignals: [
    { field: 'RobotTenantGpuLongTermIdle', source: 'DCGM Exporter (DCGM_FI_DEV_GPU_UTIL)', meaning: '`avg_over_time(...{namespace=~"robot-team-.*"}[24h]) < 5` 持續 30m；於 Grafana 閒置榜置頂提示管理員聯繫租戶釋放 GPU（不自動縮容）。' },
    { field: 'Per-Tenant GPU VRAM %', source: 'DCGM Exporter (DCGM_FI_DEV_FB_USED / FREE)', meaning: '以 `namespace, pod, label_app_kubernetes_io_user` 呈現單人 VRAM 用量與占比，快速辨識 OOM 或閒置佔卡。' },
    { field: 'RobotTenantNasPvcUsageHigh', source: 'Kubelet (kubelet_volume_stats_*)', meaning: '個人 NAS PVC (`<user>-home`) 使用率 `> 85%` 持續 15m 觸發警告，提醒清理大型建置產物或調整 `nas_gi`。' },
    { field: 'RobotTenantContainersPvcUsageHigh', source: 'Kubelet (kubelet_volume_stats_*)', meaning: '個人 GPU Local-Path PVC (`<user>-containers` 60Gi，預設 `pvc` 模式) 使用率 `> 85%` 持續 15m 告警，提醒執行 `podman-prune-safe` 清理映像層。' },
    { field: 'RobotTenantEmptyDirUsageHigh', source: 'cAdvisor (container_fs_usage_bytes)', meaning: '個人本機 `emptyDir` 使用率 `> 85%` 持續 10m 告警（預設 PVC 模式預算 `18Gi` = `.cache` 10Gi + `/tmp` 8Gi；`--containers-mode emptyDir` 為 `78Gi`）。' },
    { field: 'RobotGpuNodeKubeletDiskUsageHigh', source: 'Node Exporter × kube_node_labels', meaning: '僅鎖定 `label_workload="robot-gpu"` 4 台 GPU 節點，監控 `/`、`/var/lib/kubelet` 與 `/var/lib/robot-local-path` 使用率 `> 80%` 立即 Critical 告警。' },
    { field: 'RobotTenantPodOOMKilled', source: 'kube-state-metrics', meaning: '偵測 `last_terminated_reason{reason="OOMKilled"} > 0` 且**過去 15 分鐘內 `restarts_total` 有增加**（避免歷史 OOM 永久誤報）立即 Critical 告警，協助核對 `/dev/shm (4Gi)`、`/run/user/1000 (1Gi)` 與 `mem_lim` 配額。' }
  ],

  pvcMounts: [
    { name: '1. home-nas (<user>-home)', defaultOn: '個人 NAS PVC · 40Gi RWO · keep', mountPath: '/home/dev', access: 'Read-Write (持久)', purpose: '開發程式碼、Git、`docker-compose.yml`、Compose bind-mount 資料、`.ssh/host_keys` 與持久化 cuRobo JIT 快取。' },
    { name: '2. isaac-assets-rox & robot-skills-rox', defaultOn: '團隊共用 NAS ROX · 100Gi / 10Gi', mountPath: '/opt/isaac-assets · /opt/robot-skills', access: 'Read-Only (共享)', purpose: '100 人唯讀共享 Isaac Sim 資產與 `robot-skill v3.3.0`（詳見 `doc/01-production-deploy.md` 靜態 PV 共用與 `/opt/isaac-sim` 設定）。' },
    { name: '3. containers-storage (<user>-containers)', defaultOn: 'GPU Local-Path PVC · 60Gi RWO (可切 emptyDir)', mountPath: '/home/dev/.local/share/containers', access: 'Read-Write (本機 ext4 持久)', purpose: 'Rootless Podman 原生 `overlay` `graphroot`；Pod 重建免重拉 `docker images`，且 `allowedTopologies` 鎖死 `workload=robot-gpu` 節點。' },
    { name: '4. dev-cache', defaultOn: '節點本機 emptyDir · 10Gi', mountPath: '/home/dev/.cache', access: 'Read-Write (本機)', purpose: '承接瀏覽器、VS Code、pip、npm、Shader 零碎快取，大幅減輕 NAS IOPS 負載。' },
    { name: '5. tmp-dir', defaultOn: '節點本機 emptyDir · 8Gi', mountPath: '/tmp', access: 'Read-Write (本機)', purpose: 'X11 socket、暫存編譯與 `ISAAC_CACHE_ROOT` 暫存區。' },
    { name: '6. dshm · 7. runtime-dir · + registries', defaultOn: 'RAM 4Gi + RAM 1Gi + Shared CM', mountPath: '/dev/shm · /run/user/1000 · /etc/containers/registries.conf', access: 'RW (RAM) / RO (CM)', purpose: 'FastDDS/Isaac 共享記憶體、`podman.sock` + 動態 `0600` XRDP TLS key、以及團隊共享 Air-Gap Registry 鏡像設定。' }
  ],

  /* Chapter 6B: Daily Operations Commands */
  operationsTabs: [
    {
      id: 'fleet-ops',
      label: 'Fleet CLI 與資源調校',
      title: '透過 scripts/fleet-ctl.sh、tenants.csv 與 fleet/overrides/<user>.yaml 管理 100 人與 Day-2 搬遷',
      steps: [
        {
          label: '1. 修改 tenants.csv / overrides/<user>.yaml 後渲染、驗證並執行 13 項 Chart Schema 測試',
          code: `./scripts/fleet-ctl.sh render
./scripts/fleet-ctl.sh verify
./scripts/test-charts.sh`
        },
        {
          label: '2. 批次補齊 Secret、套用變更、離職孤兒清理（prune）與 GPU 節點故障搬遷（reset-local-pvc）',
          code: `# 批次補齊遺失 Secret（永不覆蓋既有）與檢視 5 個團隊狀態
./scripts/fleet-ctl.sh bootstrap-secrets --create-namespaces --output /tmp/robot-tenant-credentials.csv
./scripts/fleet-ctl.sh status

# 離職租戶移除 tenants.csv 列後清理孤兒 Workload（預設乾跑，永不刪 PVC/Secret）
./scripts/fleet-ctl.sh prune && ./scripts/fleet-ctl.sh prune --apply

# GPU 節點故障時僅重設單租戶 local-path PVC 並重啟（永不動個人 NAS <user>-home）
./scripts/fleet-ctl.sh reset-local-pvc --user alice --team robot-team-a --apply`
        }
      ]
    },
    {
      id: 'web-xrdp',
      label: 'Selkies / rdp-router / SSH',
      title: '無 HTTPS 內網連線（Selkies HTTP · 原生 rdp-router :3389 · /rdp · /ssh · 帳號固定 dev）',
      steps: [
        {
          label: '1. 網頁桌面（Selkies X11）與推薦原生 RDP（rdp-router 單一 :3389，免 websocat）',
          code: `# 瀏覽器存取（HTTP-only）：http://alice.robot.internal/
# 推薦原生 RDP（透過 rdp-router 單一入口，免 websocat）：
xfreerdp3 /v:rdp.robot.internal /u:dev /p:changeme /load-balance-info:alice /cert:ignore

# 備援 /rdp WebSocket 隧道（未部署 rdp-router 時使用）：
websocat -b tcp-listen:127.0.0.1:13389 ws://alice.robot.internal/rdp`
        },
        {
          label: '2. VS Code Remote-SSH 走 /ssh WebSocket（帳號固定 dev）與服務巡檢',
          code: `ssh -o ProxyCommand="websocat -b ws://alice.robot.internal/ssh" dev@localhost

# 檢查容器內所有 7 個 Supervisord 服務與動態 XRDP TLS 金鑰權限
kubectl -n robot-team-a exec deploy/alice -- bash -lc \\
  'supervisorctl -c /etc/supervisord.conf status && ls -l /run/user/1000/xrdp/'`
        }
      ]
    },
    {
      id: 'compose',
      label: 'Rootless Compose (B3)',
      title: '全員 Rootless Podman、docker compose、NAS 持久化與安全清理',
      steps: [
        {
          label: '1. 驗證原生 overlay、podman.sock、Air-Gap Registry 與 GPU 穿透',
          code: `ls -l /run/user/1000/podman.sock
docker info --format '{{.Store.GraphDriverName}}'
docker run --rm --gpus all registry.internal:5000/nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi
docker compose version`
        },
        {
          label: '2. 檢查本機容器儲存（預設 robot-local-path PVC / emptyDir）與個人 NAS 空間並定期清理',
          code: `podman-prune-safe
df -h /home/dev /home/dev/.local/share/containers /home/dev/.cache /tmp /dev/shm /run/user/1000`
        }
      ]
    },
    {
      id: 'ros-curobo',
      label: 'ROS 2 + cuRobo v1.2',
      title: 'RMW_IMPLEMENTATION 預設驗證、FastDDS 邊界與 cuRobo NAS JIT 快取',
      steps: [
        {
          label: '1. 驗證外層 RMW_IMPLEMENTATION 與跨內層 mig-podman FastDDS UDPv4 互通',
          code: `echo "RMW=$RMW_IMPLEMENTATION PROFILE=$FASTRTPS_DEFAULT_PROFILES_FILE"
MIG_PODMAN_DRY_RUN=1 docker run --rm ubuntu:24.04 true | grep -oE 'RMW_IMPLEMENTATION=[^ ]+|FASTRTPS_DEFAULT_PROFILES_FILE=[^ ]+'`
        },
        {
          label: '2. 啟用持久化 NAS cuRobo / Warp JIT 快取（避免 Pod 重建重編）',
          code: `export WARP_CACHE_DIR=/home/dev/.local/curobo_cache/warp
export CUROBO_CACHE_DIR=/home/dev/.local/curobo_cache/curobo
python3 /opt/robot-skills/skills/robot-infra-orchestrator/scripts/env_preflight.py`
        }
      ]
    },
    {
      id: 'monitoring',
      label: '唯讀監控 (Prometheus)',
      title: '既有 Prometheus + DCGM Exporter 查詢與單 Pod 狀態診斷（零 RBAC）',
      steps: [
        {
          label: '1. 單 Pod 即時診斷 JSON（含 GPU、活躍連線、Isaac 與 Podman 容器數）',
          code: `kubectl -n robot-team-a exec deploy/alice -- /usr/local/bin/tenant-gpu-status`
        },
        {
          label: '2. 核心 PromQL（24h GPU 閒置榜 / NAS PVC > 85% / GPU 節點硬碟 > 80%）',
          code: `# 24h GPU 閒置租戶 (<5%)
avg_over_time(DCGM_FI_DEV_GPU_UTIL{namespace=~"robot-team-.*"}[24h]) < 5

# 個人 NAS / Containers PVC 水位 > 85%
(kubelet_volume_stats_used_bytes{namespace=~"robot-team-.*"} / kubelet_volume_stats_capacity_bytes{namespace=~"robot-team-.*"}) > 0.85`
        }
      ]
    }
  ],

  /* Chapter 7: v3.0.0 Ecosystem & Real GPU Verification Benchmarks */
  e2eBenchmarks: [
    { metric: 'v3.0.0 實機 3-Gate 冒煙', value: 'PASS 48 / FAIL 0 / SKIP 0', note: 'RTX 4070 Ti SUPER (16 GB) + Driver 595.112.07 完整通過 Preflight 1–9 + Gate A/B/C' },
    { metric: 'Trivy v0.77.0 全映像 CVE 閘道', value: '0 Fixable C/H · 0 Secrets', note: '涵蓋 workspace:3.0.0、local-path-provisioner:v0.0.39、busybox:1.38-musl、rdp-router-3.0.0 與兩套技能包' },
    { metric: 'v3.0.0 自訂埠 + SHM + Air-Gap', value: 'PASS 35 / FAIL 0', note: '驗證 SSH_PORT=2225、ROS_FASTDDS_PROFILE=shm 與 robot-registries-conf TOML' },
    { metric: 'robot-skill v3.3.0 整合驗證', value: '55/55 Tests · 0 Errors', note: 'validate_isaac_ros.py --strict 零警告；env_preflight.py 對齊 dev/B3/動態 XRDP TLS' },
    { metric: 'robot-curobo v1.2.0 實機實測', value: '11/11 Tests · 300.21ms JIT', note: 'Warp CUDA JIT (sm_89) 持久化寫入 /home/dev/.local/curobo_cache/warp；跨容器 FastDDS 收到 pong_v3' },
    { metric: 'Blender → Isaac → MoveIt 2 E2E', value: '3/3 Targets · 0/33 碰撞', note: '6-DOF 客製機械臂閉迴路追蹤誤差 ≤ 0.0162 rad (0.93°)，對比無規劃 7/21 碰撞' }
  ],

  /* Chapter 8: Verification Checklist (8 Items) & Troubleshooting */
  verificationItems: [
    {
      id: 'chk-v3-syntax-lint',
      group: 'A. 離線語法、雙 Helm Charts、Schema 測試與 CI 安全閘門',
      title: '檢查 Shell 語法、雙 Helm Chart Lint、13 項 Schema/矩陣測試並驗證 deploy/ 全量清單',
      cmd: 'bash -n scripts/*.sh scripts/legacy/*.sh scripts/mig-podman scripts/launch-isaac-sim scripts/podman-prune-safe config/99-robotics-env.sh && ./scripts/fleet-ctl.sh render && ./scripts/fleet-ctl.sh verify && ./scripts/test-charts.sh',
      expect: '全部 0 錯誤：`test-charts.sh` 13/13 PASS（驗證 `values.schema.json`、`overrides/`、`--rollout-registry-checksum` 與負向防呆），且 0 Cluster-Scoped、0 RBAC、0 空 `podSelector: {}`、0 重複埠號。'
    },
    {
      id: 'chk-v3-trivy',
      group: 'A. 離線語法、雙 Helm Charts、Schema 測試與 CI 安全閘門',
      title: '對所有推送至內網 Registry 的核心與相依映像執行 Trivy 零可修補漏洞與零密鑰閘道',
      cmd: 'docker run --rm -v /var/run/docker.sock:/var/run/docker.sock aquasec/trivy:latest image --scanners vuln,secret --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 docker.io/fritingo/robot-infra:v3.0.0',
      expect: '回傳 Exit Code 0（`0` 可修補 `HIGH/CRITICAL` 與 `0` 靜態密鑰）；同樣驗證 `local-path-provisioner:v0.0.39`、`busybox:1.38-musl` 與 `rdp-router-3.0.0`。'
    },
    {
      id: 'chk-v3-gpu-node',
      group: 'A. 離線語法、雙 Helm Charts、Schema 測試與 CI 安全閘門',
      title: '僅於 4 台專用 GPU 節點套用 workload=robot-gpu 標籤/污點、sysctl、Seccomp 與內網 Registry',
      cmd: './scripts/init-gpu-node.sh --check && sudo ./scripts/init-gpu-node.sh --install-seccomp --registry registry.internal:5000 --insecure-registry',
      expect: '4 項高密度核心參數（`inotify` 8192/2097152、`aio-max-nr` 1048576、`pid_max` 4194304）、`/var/lib/kubelet/seccomp/podman-rootless-seccomp.json`、`/var/lib/robot-local-path` 非 NFS 與 containerd 全部 PASS；非 GPU 節點零改動。'
    },
    {
      id: 'chk-v3-smoke',
      group: 'B. 單租戶 Pod 3-Gate 冒煙與無 HTTPS / rdp-router 實測',
      title: '在運行中 v3.0 Pod 內執行 3-Gate 冒煙測試（固定 dev、動態 XRDP key、Podman/Compose）',
      cmd: 'kubectl -n robot-team-a exec deploy/alice -- bash /path/to/smoke-test-tenant.sh --expect-no-tun --check-airgap',
      expect: '確認 UID 1000 `dev`、`/run/user/1000/xrdp/key.pem` (`0600`)、7 項 Supervisord 服務 RUNNING、`overlay` 驅動、`docker compose`（預設 `busybox:1.38-musl`）與 `SYS_bpf`/`SYS_keyctl` → `EPERM`。'
    },
    {
      id: 'chk-v3-nohttps',
      group: 'B. 單租戶 Pod 3-Gate 冒煙與無 HTTPS / rdp-router 實測',
      title: '實測無 HTTPS 內網下 Selkies WebRTC (`udpMuxPort`) / WebSockets (`jpeg`) 與 /rdp 備援',
      cmd: 'curl -fsS http://alice.robot.internal/api/health && websocat -b tcp-listen:127.0.0.1:13389 ws://alice.robot.internal/rdp',
      expect: 'Selkies `/api/health` 回傳 200 且畫面可互動操作；XRDP `/rdp` WebSocket 隧道可正常登入 `dev`。'
    },
    {
      id: 'chk-v3-rdp-router',
      group: 'B. 單租戶 Pod 3-Gate 冒煙與無 HTTPS / rdp-router 實測',
      title: '（選配）實測 rdp-router HA（replicas: 2）單一入口 TCP :3389 與 Go 單元測試',
      cmd: '(cd infra/rdp-router && go test -v ./...) && kubectl -n robot-rdp-gateway rollout status deploy/rdp-router && xfreerdp3 /v:rdp.robot.internal /u:dev /p:changeme /load-balance-info:alice /cert:ignore',
      expect: 'Go 單元與回環代理測試全過；無須 `websocat` 即直達 `alice.robot-team-a.svc.cluster.local:3389` 的 XFCE4 桌面，未在白名單的任意名稱會被立即拒絕。'
    },
    {
      id: 'chk-v3-pvc-chaos',
      group: 'C. B3 + NAS + Local-Path 災難復原與監控驗證',
      title: '刪除 Pod 驗證 NAS 資料、SSH Host Key 與容器儲存雙模式（PVC 保留 / emptyDir 重置）',
      cmd: 'bash scripts/test-pvc-recovery.sh --namespace robot-team-a --deployment alice --user dev --containers-mode auto',
      expect: 'Pod 重建後 `/home/dev` 檔案與 `/home/dev/.ssh/host_keys` 指紋 100% 保留；`/home/dev/.local/share/containers` 在預設 `pvc` 模式下保留映像層，在 `emptyDir` 模式下乾淨重置。'
    },
    {
      id: 'chk-v3-monitoring',
      group: 'C. B3 + NAS + Local-Path 災難復原與監控驗證',
      title: '執行 promtool 告警單元測試並匯入 16-Panel Grafana 儀表板核對 DCGM 指標',
      cmd: 'docker run --rm -v "$(pwd)/monitoring:/monitoring:ro" --entrypoint promtool prom/prometheus:latest test rules /monitoring/prometheus-alerts-test.yaml && python3 -c "import json; print(len(json.load(open(\'monitoring/grafana-gpu-fleet.json\'))[\'panels\']))"',
      expect: '`promtool test rules` 全部 PASS，Grafana 16 個面板（4 列 12 圖表，含 Panel 404 `Tenant Pod Restarts (1h)`）正常顯示且 DCGM Exporter 已設 `honor_labels: true`。'
    }
  ],

  troubleshooting: [
    {
      category: 'v2→v3 升級遷移 (已修復)',
      symptom: '掛載舊版 v2 (`/home/ubuntu`) Podman Volume 至 v3 (`/home/dev`) 時，`podman-service` 報 exit 125 無限重啟',
      cause: 'Podman SQLite `db.sql` 內 `DBConfig` 紀錄了舊路徑 `/home/ubuntu/.local/share/containers/storage`，與 v3 固定帳號 `dev` 路徑不符。',
      fix: 'v3.0.0 `start-podman-service.sh` 已內建自動遷移：偵測路徑不符時先備份 `.pre-v3-migrate.bak`，若無活躍容器/Pod 自動更新 `DBConfig`；若有活躍容器則印出指引並 sleep 5 防止無限重啟，清空本機 `emptyDir` 或重建儲存卷即可。'
    },
    {
      category: '單一入口 RDP (rdp-router)',
      symptom: '使用 Remmina / `xfreerdp3` 連 `rdp.robot.internal:3389` 時立即斷線或找不到目標租戶',
      cause: '客戶端未填寫 `Load balance info`、`routes-configmap.yaml` 未同步新租戶，或團隊 `NetworkPolicy` 未放行 `robot-rdp-gateway` Namespace。',
      fix: '確認客戶端已填 `Load balance info: <user>`（或 `<team>/<user>`）、已執行 `./scripts/render-fleet.sh` 並套用 `infra/rdp-router/routes-configmap.yaml`，且 `charts/robot-platform` 之 `networkPolicy.rdpRouter.enabled` 為 `true`（可用 `kubectl -n robot-rdp-gateway logs deploy/rdp-router` 查閱精確路由日誌）。'
    },
    {
      category: 'Trivy 資安稽核',
      symptom: '對 `fritingo/robot-infra:v3.0.0` 執行 Trivy 不加 `--ignore-unfixed` 時仍看到 `linux-libc-dev` 或 `libwebkitgtk` 告警',
      cause: 'Ubuntu 24.04 官方對 `linux-libc-dev`（43C/595H，僅為 `build-essential` 使用者空間 C 標頭檔，容器內無 Kernel）與 `libwebkitgtk-6.0-4`（2H，`CVE-2026-3909`）尚未釋出修補版本。',
      fix: '請以 `--scanners vuln,secret --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1` 驗證可修補閘道（回報 `0/0` 與 `0` Secrets）；完整風險評估與 RepoDigest 清單見 `doc/04-security-and-images.md` 與 `doc/archive/v3-cve-security-audit.md §4–§5`。'
    },
    {
      category: 'GPU 節點故障搬遷 (robot-local-path)',
      symptom: '某台 GPU 節點硬體故障後，受影響租戶 Pod 卡在 `Pending`（舊 `<user>-containers` PVC 黏在壞節點）',
      cause: '`robot-local-path` 採 `WaitForFirstConsumer` + `nodeAffinity` + `Retain` 綁定於原 GPU 節點本地 NVMe；個人 NAS `/home/dev` (`<user>-home`) 完全不受影響。',
      fix: '先對故障節點 `kubectl cordon <dead-node>`，再對受影響租戶執行 `./scripts/fleet-ctl.sh reset-local-pvc --user <user> --team <ns>`（先乾跑確認防呆，再加 `--apply` 僅刪除 `<user>-containers` 並重啟 Pod，永不動 NAS `/home/dev`）；詳見 `doc/05-ops-and-troubleshooting.md §4`。'
    },
    {
      category: '無 HTTPS 網頁桌面',
      symptom: '無 HTTPS 內網以瀏覽器開啟 Selkies WebSockets 黑畫面或解碼器報錯',
      cause: 'Chrome / Edge 在非 HTTPS 來源下封鎖 WebCodecs (`VideoDecoder`) 硬體解碼 API。',
      fix: '優先切換該用戶為 `selkies_mode=webrtc` + 唯一 `udp_port`（`59001–59100`）；若內網禁 UDP，則維持 `websockets` 並確認 `SELKIES_ENCODER` 包含 `jpeg` 軟體回退（或由企業 Chrome 原則將內網域名加入 `InsecureOriginsTreatedAsSecure`），並隨時可用 `rdp-router` 或 `/rdp` 保底。'
    },
    {
      category: 'WebRTC 跨節點漂移 (已修復)',
      symptom: 'WebRTC 模式信令成功但無法建立 UDP 媒體連線（卡在 ICE Connecting）',
      cause: 'Pod 跨 4 台 GPU 節點漂移時，`hostPort` 綁在 GPU 節點 IP，若未注入節點 IP，Selkies SDP 可能廣告無法路由的 Pod CIDR IP。',
      fix: '`charts/robot-workspace/templates/deployment.yaml` 已內建 Downward API（`status.hostIP`）在 `udpMuxPort > 0` 時自動注入 `SELKIES_WEBRTC_PUBLIC_IP`（若多網卡需指定特定 IP，仍可用 `fleet/overrides/<user>.yaml` 覆寫 `selkies.publicIpOverride`），並確認 `NetworkPolicy` 的 `ingressClientCidrs` 包含用戶端網段。'
    },
    {
      category: 'B3 + NAS + Local-Path 儲存邊界',
      symptom: '想確認 Pod 重建後 `docker images` 是否保留，或避免 NAS IOPS 過高',
      cause: '為避開 NFS 不支援 `overlay`，`/home/dev/.local/share/containers`（預設 60Gi，可於 `tenants.csv` 第 11 欄 `containers_gi` 逐人調整）掛於僅限 GPU 節點的 `robot-local-path` 本機 ext4 PVC（重啟保留映像；若切 `--containers-mode emptyDir` 則重建清空）。',
      fix: '程式碼、資料庫與 Compose 持久資料一律 bind-mount 於 `/home/dev/...`（NAS 永久保存）；容器映像層由 `robot-local-path` 本機 ext4 PVC 保存；cuRobo/Warp JIT 快取設 `WARP_CACHE_DIR=/home/dev/.local/curobo_cache/warp`。'
    },
    {
      category: 'ROS 2 FastDDS / RMW (已修復)',
      symptom: '外層 Shell / SSH 顯示 `RMW_IMPLEMENTATION` 未設定，或開啟 `ROS_FASTDDS_PROFILE=shm` 後外層與內層 `mig-podman` / `robot-curobo` 無法互通',
      cause: '外層與內層容器 `/dev/shm` 預設隔離，SHM 傳輸無法跨容器邊界；早期外層 Shell 與 `sshd` 未顯式匯出 `RMW_IMPLEMENTATION`。',
      fix: '已於 `Dockerfile`、`99-robotics-env.sh`、`init-perms.sh`、`start-sshd.sh` 與 `mig-podman` 全面預設匯出 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp`，且 `mig-podman` 永遠強制對內層注入 `fastdds-localhost.xml`（127.0.0.1 UDPv4）。'
    },
    {
      category: 'Grafana DCGM 與監控告警',
      symptom: '匯入 `monitoring/grafana-gpu-fleet.json` 後 GPU / VRAM 面板顯示 No Data 或依租戶篩選失效',
      cause: 'Prometheus 抓取 NVIDIA DCGM Exporter 時未設定 `honor_labels: true`（導致 `namespace`/`pod` 標籤被覆寫），或節點 OS hostname 與 K8s node name 不一致。',
      fix: '於 Prometheus DCGM scrape job 加上 `honor_labels: true`（詳見 `doc/06-resource-tuning-and-monitoring.md Part B`）；儀表板與告警規則皆已對齊 `DCGM_FI_DEV_FB_USED` / `DCGM_FI_DEV_FB_FREE`，並可用 `promtool test rules monitoring/prometheus-alerts-test.yaml` 離線驗證。'
    }
  ],

  /* Chapter 9: Complete v3.0.0 Dual-Chart & Fleet Parameter Dictionary */
  valuesReference: [
    { section: 'fleet', key: 'fleet/teams.yaml → defaults.registry.host / infraImages', def: 'registry.internal:5000', desc: '純內網 Air-Gap Registry 網址與輔助映像版本 SSOT（`localPathProvisioner` / `busybox` / `rdpRouter`），由 `fleet-ctl.sh render` 自動同步至 `infra/`。' },
    { section: 'fleet', key: 'fleet/teams.yaml → defaults.registry.rolloutOnChange', def: 'false', desc: '選配啟用 `checksum/registries-conf` Pod annotation（亦可執行 `render-fleet.sh --rollout-registry-checksum`），讓更新 `robot-registries-conf` 自動觸發可控滾動重啟。' },
    { section: 'fleet', key: 'fleet/teams.yaml → defaults.storage.nasStorageClass / isaacSim', def: 'nas-nfs / isaacSim.enabled=false', desc: 'NAS NFS StorageClass 名稱與選配團隊共用 `isaac-sim-rox` (50Gi → `/opt/isaac-sim`) 唯讀 PVC 開關。' },
    { section: 'fleet', key: 'fleet/tenants.csv → udp_port / selkies_mode / containers_gi', def: '59001..59100 / webrtc|websockets / 60', desc: '11 欄扁平清冊（向下相容 10 欄）；`containers_gi` 逐人控制 `robot-local-path` PVC 或 `emptyDir` `sizeLimit`（上限受團隊 `LimitRange` 200Gi 保護）。' },
    { section: 'fleet', key: 'fleet/overrides/<user>.yaml', def: '選填（見 _example.yaml.tpl）', desc: '單一租戶進階特例覆寫（如 MIG `gpu.resourceName`、`extraEnv`、`scheduling.nodeSelector`、`probes.startup`、`ingress.annotations`），受 `values.schema.json` 驗證。' },
    { section: 'platform-netpol', key: 'networkPolicy.enabled', def: 'true', desc: '建立零干擾團隊 `NetworkPolicy`（`podSelector` 硬鎖 `part-of=robot-infra` + `component=tenant`，絕不用 `{}`）。' },
    { section: 'platform-netpol', key: 'networkPolicy.ingressControllerNamespaceSelector', def: 'kubernetes.io/metadata.name: ingress-nginx', desc: '僅放行指定 Ingress Controller Namespace 存取 `:8080`、`:3390` 與 `:2223`。' },
    { section: 'platform-netpol', key: 'networkPolicy.rdpRouter (enabled / ns / podSelector)', def: 'true / robot-rdp-gateway / rdp-router', desc: '放行單一入口 RDP X.224 高可用路由 Proxy (`infra/rdp-router`) 連線至租戶 XRDP `:3389`。' },
    { section: 'platform-netpol', key: 'networkPolicy.ingressClientCidrs / udpPortRange', def: '["10.0.0.0/8"] / 59001..59100', desc: '放行內網用戶直連 XRDP (`:3389`)、SSH (`:2222`) 與 Selkies WebRTC UDP 埠段（支援 `except` 排除網段）。' },
    { section: 'platform-netpol', key: 'networkPolicy.registryEgress / extraEgress', def: '10.100.0.0/16:5000,80,443 / []', desc: '放行內網 Registry 與選配內網 GitLab/APT/PyPI；預設封鎖公網外洩。' },
    { section: 'platform-quota', key: 'resourceQuota.hard / extraHard', def: '80C/320Gi · 20 GPU · 2600Gi · 45 PVC', desc: '每團隊 20 人配額總上限（含個人 NAS + Local-Path 雙 PVC 與共享 ROX），支援 `extraHard` 擴充並由 `verify-deploy.sh` 稽核。' },
    { section: 'platform-shared', key: 'registry.mirroredRegistries / insecure', def: 'docker.io,ghcr.io,quay.io,nvcr.io / true', desc: '於團隊 1 份 `robot-registries-conf` ConfigMap 內將公網前綴全數重導內網 Registry。' },
    { section: 'platform-shared', key: 'sharedStorage.isaacAssets / robotSkills / isaacSim', def: 'ROX 100Gi / 10Gi / 50Gi(選配)', desc: '每團隊建立 1 份唯讀共享 NAS PVC，供所有 20 位成員以 `readOnly: true` 掛載。' },
    { section: 'workspace-tenant', key: 'tenant.user / tenant.rosDomainId', def: 'developer / 1', desc: '租戶識別名稱（`app.kubernetes.io/user`、PVC/Ingress 名稱）；容器內 Linux 帳號固定為 `dev` (UID 1000)。' },
    { section: 'workspace-tenant', key: 'tenant.auth.existingSecret', def: '<user>-auth (fleet-ctl 預設)', desc: '引用預建憑證 Secret（可由 `fleet-ctl.sh bootstrap-secrets` 批次生成），確保 Git `deploy/` 目錄零明文密碼。' },
    { section: 'workspace-desktop', key: 'selkies.mode / selkies.encoder / selkies.udpMuxPort', def: 'websockets / h264..,jpeg / 0', desc: '無 HTTPS 內網雙傳輸開關：`websockets` 內建 `jpeg` 保底；`webrtc` 搭配 `udpMuxPort` 啟用 `ICE_LITE`（支援 `publicIpOverride`）。' },
    { section: 'workspace-desktop', key: 'xrdp.enabled / port / wsPort / ingressPath', def: 'true / 3389 / 3390 / /rdp', desc: '全員啟用 XRDP + `rdp-ws` 保底桌面，啟動動態產生 `/run/user/1000/xrdp/key.pem` (`0600`)。' },
    { section: 'workspace-desktop', key: 'ssh.enabled / port / wsPort / ingressPath', def: 'true / 2222 / 2223 / /ssh', desc: '固定 `dev` OpenSSH（讀取 `${SSH_PORT:-2222}`）與 `/ssh` WebSocket；Host Keys 存於 NAS `/home/dev/.ssh/host_keys`。' },
    { section: 'workspace-sched', key: 'scheduling.nodeSelector / tolerations / topologySpread', def: 'workload: robot-gpu / maxSkew: 1', desc: '僅調度至 4 台專用 GPU 節點並均勻分散（~25–30 人/節點），完全不碰其他節點。' },
    { section: 'workspace-sec', key: 'podSecurityContext.fsGroupChangePolicy', def: 'OnRootMismatch (UID/GID/fsGroup=1000)', desc: '避免 Pod 重啟時對 NAS 大量檔案遞迴 `chown` 造成啟動卡頓。' },
    { section: 'workspace-sec', key: 'podSecurityContext.seccompProfile / containerSecurityContext', def: 'podman-rootless-seccomp.json / drop ALL + 6 Caps', desc: '封鎖 49 項高風險 Syscall、`privileged: false`、`automountServiceAccountToken: false`（`values.schema.json` 強制阻擋提權）。' },
    { section: 'workspace-storage', key: 'storage.home.storageClassName / size', def: 'nas-nfs / 40Gi (RWO, keepOnDelete)', desc: '個人持久化 NAS PVC，掛載至 `/home/dev`。' },
    { section: 'workspace-storage', key: 'storage.containers.type / storageClassName / size', def: 'pvc / robot-local-path / 60Gi (可切 emptyDir)', desc: 'Podman 原生 `overlay` 層：預設使用僅限 GPU 節點的本機 ext4 PVC（重啟免重拉映像），內建 Helm 檢查與 Schema 嚴禁 NFS。' },
    { section: 'workspace-storage', key: 'storage.ephemeral.cacheSizeLimit / tmpSizeLimit', def: '10Gi / 8Gi (Disk emptyDir)', desc: 'B3 本機高速隔離區：減壓 NAS 之 `.cache` 與 `/tmp`。' },
    { section: 'workspace-storage', key: 'storage.ephemeral.shmSizeLimit / runtimeDirSizeLimit', def: '4Gi / 1Gi (Memory emptyDir)', desc: '`/dev/shm` 與 `/run/user/1000` 記憶體掛載上限。' },
    { section: 'workspace-ingress', key: 'ingress.className / baseDomain / proxyBodySize', def: 'nginx / robot.internal / 4g', desc: 'HTTP-only Ingress（強制 `ssl-redirect: "false"`、`force-ssl-redirect: "false"`，3600s 超時，支援 `ingress.annotations` 覆寫）。' }
  ],

  repoTree: `robot-infra/  (v3.0.0 — 100 Tenants / 4 GPU Nodes / 5 Team NS / B3+NAS+Local-Path / rdp-router HA / Trivy 0 CVE)
├── Dockerfile                                    # 固定 dev(1000)、X11 only、鎖定 Go 1.26.12 + Compose v5.8.1 + Trivy 0 Fixable CVE
├── README.md                                     # v3.0 總覽、三倉庫版本矩陣與快速開始
├── SPEC.md                                       # v3.0 完整架構規格書（含 B3+NAS+Local-Path、零干擾 NetPol 與 cuRobo 快取指引）
├── .github/workflows/ci.yml                      # GitHub Actions 8 階段自動化 CI（bash -n / helm lint / test-charts / drift / go test / promtool）
├── infra/                                        # 一次性由叢集管理員安裝（完全獨立於 deploy/ 與 charts/）
│   ├── local-path-gpu/                           # 僅綁 workload=robot-gpu 之 StorageClass (robot-local-path, Retain, non-default)
│   │   ├── local-path-gpu-nodes.yaml             # Provisioner v0.0.39 + busybox:1.38-musl + PROVISIONER_NAME=robot-infra.io/local-path
│   │   └── README.md
│   └── rdp-router/                               # 選配單一入口高可用 RDP X.224 Proxy（replicas: 2 + PDB, scratch Go, 0 RBAC, Trivy 0/0）
│       ├── Dockerfile · go.mod · main.go · main_test.go
│       ├── rdp-router.yaml · routes-configmap.yaml
│       └── README.md
├── fleet/                                        # 100 人單一真實來源 (SSOT)
│   ├── teams.yaml                                # 5 團隊 NS、內網 Registry、infraImages、NAS/Local-Path/IsaacSim SC、Quota 與 NetPol
│   ├── tenants.csv                               # 11 欄租戶扁平清冊（1 列 = 1 人，含 udp_port、selkies_mode 與 containers_gi）
│   └── overrides/                                # 選填單一租戶進階特例覆寫（<user>.yaml，自動受 values.schema.json 驗證）
│       ├── README.md · _example.yaml.tpl
├── charts/                                       # 雙零迴圈 Helm Charts (v3.0.0, 0 Cluster-Scoped, 0 RBAC, JSON Schema 驗證)
│   ├── robot-platform/                           # 團隊平台層 (1× / Team NS)
│   │   ├── Chart.yaml · values.yaml · values.schema.json
│   │   └── templates/{_helpers.tpl,networkpolicy.yaml,resourcequota.yaml,limitrange.yaml,shared-resources.yaml}
│   └── robot-workspace/                          # 單租戶工作區層 (1× / User, 零 range 迴圈)
│       ├── Chart.yaml · values.yaml · values.schema.json
│       ├── files/podman-rootless-seccomp.json    # 封鎖 49 項高風險 Syscall
│       └── templates/{_helpers.tpl,deployment.yaml,service.yaml,ingress.yaml,pvc.yaml}
├── deploy/                                       # 離線渲染產出（供既有資料夾掃描 Pipeline 執行 kubectl apply）
│   ├── 00-robot-team-a/{00-platform.yaml,10-alice.yaml,10-bob.yaml}
│   └── 00-robot-team-{b..e}/...                  # 5 團隊 × (平台 + 租戶 YAML)
├── monitoring/                                   # 純唯讀監控（對接既有 Prometheus + DCGM Exporter + Grafana）
│   ├── prometheus-alerts.yaml                    # 6 條告警規則（GPU 24h 閒置 / NAS / Containers PVC / emptyDir / 節點 / OOM 15m）
│   ├── prometheus-alerts-test.yaml               # promtool test rules 離線單元測試集
│   └── grafana-gpu-fleet.json                    # 16-Panel (4 列 12 圖表) 唯讀艦隊儀表板
├── config/                                       # 99-robotics-env.sh、npm-tar-v7-shim.js、storage.conf (overlay)、雙 FastDDS、XRDP、Air-Gap Selkies
├── scripts/                                      # fleet-ctl.sh、render-fleet.sh、verify-deploy.sh、test-charts.sh、init-gpu-node.sh、smoke-test-tenant.sh、test-pvc-recovery.sh、start-*
│   └── legacy/split-push-b64.sh                  # 舊版空氣隔離分片工具（封存）
├── security/apparmor/                            # 客製 AppArmor Profile (podman-rootless) 與安裝腳本
├── supervisor/                                   # 單一整合檔 supervisord-nonroot.conf（7 項常駐服務，移除分散 .conf）
├── doc/                                          # v3.0 6 篇精簡權威手冊 + archive 歷史審計報告
│   ├── 01-production-deploy.md                   # 生產環境部署指南（100 租戶 / 4 GPU 節點 / Air-Gap / HA rdp-router）
│   ├── 02-single-node-dev.md                     # 個人單機測試部署指南（fleet-ctl.sh dev-bootstrap）
│   ├── 03-tenant-user-guide.md                   # 租戶與開發者使用手冊（連線 / 7 條掛載 / Rootless Compose / ROS 2 / Blender / Isaac）
│   ├── 04-security-and-images.md                 # 安全架構重點與權威 4 類 Docker 映像檔清單
│   ├── 05-ops-and-troubleshooting.md             # Day-2 維運 CLI（fleet-ctl.sh）、CI、故障排除與 GPU 節點搬遷 SOP
│   ├── 06-resource-tuning-and-monitoring.md      # 個別資源調整 SOP（tenants.csv / overrides）與監控告警處置手冊
│   └── archive/                                  # 歷史驗證與 CVE 審計報告（v3-cve-security-audit / v3-cluster-and-skill / e2e / v2.1）
└── docs/                                         # 互動式可視化架構與操作手冊 (GitHub Pages / 本網站，支援手機與電腦桌面切換)
    ├── .nojekyll
    ├── index.html
    └── assets/handbook-data.js`
};
