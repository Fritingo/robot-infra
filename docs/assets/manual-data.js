// =============================================================================
// Robot-Infra v8 Dual-Flavor (selkies-v8 & egl-v8) — 完整功能使用手冊資料集（12 大模組）
// 100% 對應實際程式碼庫（docker/Dockerfile.{egl,selkies}, scripts/, config/, supervisor/, charts/, k8s/, deploy/, monitoring/）
// =============================================================================
window.FEATURE_MANUAL_MODULES = [
  {
    id: 'selkies-desktop',
    num: '01',
    category: '桌面與存取',
    icon: 'monitor',
    color: 'var(--accent)',
    title: 'Selkies 2.3.0 (Rust) / EGL 雙風味遠端桌面、Wayland 與三模串流引擎',
    subtitle: 'selkies-v8 (XFCE / Wayland labwc) & egl-v8 (KDE) · WebRTC UDP Mux / Coturn / WebSockets · 3 層防卡鍵',
    audience: '開發者 · 維運工程師',
    overview:
      '提供零外掛瀏覽器遠端 Linux 桌面，支援 fritingo/robot-infra:selkies-v8（乾淨 Ubuntu 24.04 + XFCE4 或 SELKIES_WAYLAND=true 啟用 labwc + xwayland + 官方 Selkies 2.3.0 (Rust)）與 fritingo/robot-infra:egl-v8（KDE + VirtualGL/EGL + nginx:8080/selkies:8081）雙風味。專為純內網（Air-Gapped）與單一 Ingress IP 環境設計，並內建 3 層卡鍵／黏滯按鍵防護。',
    capabilities: [
      '三種純內網傳輸模式：webrtc-udp-mux（0 中繼、最低延遲）、webrtc-coturn（跨隔離私網中繼）、websockets（UDP 全封鎖保底），且預設開啟 SELKIES_ENABLE_DUAL_MODE=true 讓使用者於側邊欄即時切換。',
      'Wayland 支援與 3 層防卡鍵保護：:selkies-v8 設 SELKIES_WAYLAND=true 即自動切換 labwc + xwayland；同時結合 Xvfb -r、input_handler.py keysym 重置與 selkies-core.js 焦點遺失釋放徹底防止卡鍵。',
      '硬體 / 軟體渲染自適應：具備 RTX GPU / +gfx MIG 時透過 EGL + NVENC 以 60 FPS / 12 Mbps 串流；套用 gpu-none 時自動切換 Mesa llvmpipe 軟體渲染與 x264。',
      '100% 離線防外洩：強制掛載 selkies-airgap-rtc-config（{"iceServers": []}），杜絕瀏覽器與串流端嘗試連線 Google/Cloudflare 公網 STUN。',
      '動態解析度調整（SELKIES_ENABLE_RESIZE=true）、剪貼簿同步、PipeWire/PulseAudio 音訊串流與免認證本機健康探針 /api/health。'
    ],
    architectureFlow: [
      { stage: '1. 瀏覽器信令與網頁', target: 'https://<user>.selkies.local/', detail: 'Ingress-NGINX (443) 終結 TLS 後轉發至 Service:80 → Pod:8080（Selkies 內建 HTTP Basic Auth 驗證）' },
      { stage: '2. 媒體通道協商', target: 'UDP hostPort 50001..50999 或 /api/websockets', detail: 'WebRTC UDP Mux 模式直接宣告 status.hostIP + ICE-lite 單埠直連；若切換 WebSockets 則全程複用 Ingress TCP 443' },
      { stage: '3. 容器內啟動鏈', target: 'supervisord → init-perms → X11/PipeWire → start-selkies.sh', detail: '先修正 PVC 與 /tmp/.X11-unix 權限，再等待 /tmp/.X11-unix/X20 與 PipeWire-Pulse socket 就緒才啟動串流' },
      { stage: '4. 影像擷取與編碼', target: 'Xorg/Xvfb (:20) → NVENC / x264', detail: '以 env -u LD_PRELOAD 啟動 /usr/bin/selkies 避免預載函式庫衝突，依 SELKIES_ENCODER 清單優先選用硬體 H.264' }
    ],
    principles: [
      {
        heading: '啟動時序與 Socket 同步機制（scripts/start-selkies.sh）',
        body: '容器 ENTRYPOINT 為非 Root（USER ubuntu, UID 1000）執行的 supervisord。start-selkies.sh 在 priority=40 啟動後，會主動輪詢 /tmp/.X11-unix/X*（最多 30 秒，預設對應 :20）確認 X Server 就緒，並等待 ${XDG_RUNTIME_DIR}/pulse/native（最多 5 秒）避免初始音訊爆音或斷線，最後清除 LD_PRELOAD 執行 /usr/bin/selkies --public --port=8080。'
      },
      {
        heading: '單埠 WebRTC UDP Mux + ICE-lite 零中繼原理',
        body: '傳統 WebRTC 需開放大範圍動態 UDP 埠並依賴外網 STUN 探測 NAT。Robot-Infra 將 SELKIES_WEBRTC_ICE_LITE=true、SELKIES_WEBRTC_PUBLIC_IP 透過 K8s Downward API 動態注入 status.hostIP，並把每個使用者的所有 WebRTC 媒體收斂至單一唯一的 hostPort（如 dio=50001、alice=50002），讓辦公網瀏覽器直接 0 跳數打到 GPU Worker Node。'
      },
      {
        heading: '編碼器優先序清單與 UI 解鎖設計',
        body: '環境變數 SELKIES_ENCODER 預設為逗號分隔清單 h264enc,h265enc,vp9enc,av1enc,h264enc-striped,jpeg。第一項決定啟動時的預設編碼器（h264enc 在有 NVENC 時自動硬編、無 GPU 時自動退回 x264）；保留完整清單可讓使用者在瀏覽器側邊欄自由切換編碼器而不被鎖死。同理 SELKIES_AUDIO_BITRATE 刻意留空以避免鎖定音訊選單。'
      },
      {
        heading: '純內網 STUN 封鎖與優雅停機（preStop）',
        body: '透過掛載 /etc/selkies/rtc-config.json（內容為 {"iceServers": []}）並設定 SELKIES_RTC_CONFIG_JSON，從程式端禁止 ICE 收集公網 STUN 候選位址（避免純內網白等逾時 15 秒）。Deployment 同時配置 /api/health 探針與 terminationGracePeriodSeconds: 60，確保重建或休眠前桌面工作階段完整落盤。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：瀏覽器登入與選擇串流模式',
        explain: '開啟 https://<user>.selkies.local（本機 Docker 為 http://localhost:8080），使用 auth.env 內的 SELKIES_BASIC_AUTH_USER 與 WEB_PASSWORD 登入。若辦公室防火牆阻擋 UDP，點選畫面左側 Selkies 側邊欄即可即時切換為 WebSockets 傳輸。',
        lang: 'bash',
        code: `# 確認使用者 Ingress 網域與對應 Pod 狀態
kubectl -n robotics get ingress,pod -l app.kubernetes.io/user=dio

# 若為無 Ingress 單節點環境（套用 components/service-nodeport），查詢動態 NodePort：
kubectl -n robotics get svc dio-selkies-svc -o jsonpath='http://localhost:{.spec.ports[?(@.name=="http")].nodePort}\n'`
      },
      {
        stepTitle: '步驟 2：檢視桌面服務狀態、健康端點與 UDP Mux 埠綁定',
        explain: '進入容器後可檢查 supervisord 所有常駐行程、呼叫免認證 /api/health，並核對核心 UDP Socket 是否已綁定該使用者的專屬 UDP Mux 埠（例如 50001 = 0xC351）。',
        lang: 'bash',
        code: `# 檢視所有容器內服務狀態
supervisorctl status

# 驗證 Selkies 服務健康度（K8s liveness/readiness 探針實際呼叫此路徑）
curl -fsS http://127.0.0.1:8080/api/health && echo ""

# 確認 50001 (十六進位 C351) UDP Mux 埠已成功監聽
cat /proc/net/udp | grep -i C351

# 單獨重啟桌面串流（不影響 sshd 或執行中的 ROS 2 節點）
supervisorctl restart selkies`
      },
      {
        stepTitle: '步驟 3：切換為純 TCP WebSockets 或純 CPU 模式',
        explain: '在嚴格封鎖 UDP 的企業網段，或是不需要 GPU 的開發者（如 alice），直接於 k8s/users/<user>/kustomization.yaml 啟用對應 Kustomize 積木即可，完全無須修改基底模板。',
        lang: 'yaml',
        code: `# k8s/users/<user>/kustomization.yaml
components:
  - ../../components/transport-websockets   # 移除 UDP hostPort，強制 100% 走 TCP 443
  - ../../components/gpu-none               # 移除 GPU 與 rtx-gfx 標籤，啟用 Mesa llvmpipe 軟體渲染
# 注意：啟用 transport-websockets 時，請同步註解該檔案下方針對 ports/3 的 UDP JSON patch`
      }
    ],
    configs: [
      { key: 'SELKIES_MODE', def: 'webrtc', file: 'Dockerfile / patch.yaml', effect: '預設串流模式（webrtc 或 websockets）；搭配 SELKIES_ENABLE_DUAL_MODE=true 允許即時切換。' },
      { key: 'SELKIES_WEBRTC_UDP_MUX_PORT', def: '50001（每人唯一）', file: 'k8s/users/<user>/patch.yaml', effect: '單埠 WebRTC UDP Mux 埠號，必須與 Pod containerPort/hostPort 一致且全叢集唯一。' },
      { key: 'SELKIES_WEBRTC_ICE_LITE', def: 'true (K8s) / false (本機)', file: 'k8s/base/deployment.yaml', effect: 'K8s UDP Mux 模式必開 true；走 Coturn 或本機 Docker 測試須設為 false。' },
      { key: 'SELKIES_ENCODER', def: 'h264enc,h265enc,vp9enc,...', file: 'Dockerfile', effect: '首項為預設編碼器，切勿縮減為單一值以免鎖死瀏覽器 UI 切換選單。' },
      { key: 'SELKIES_RTC_CONFIG_JSON', def: '/etc/selkies/rtc-config.json', file: 'charts/robotics-infra', effect: '指向空 iceServers 設定，徹底防止純內網觸發公網 STUN 連線。' }
    ],
    gotchas: [
      { symptom: '在 GPU 主機本機開瀏覽器測 WebRTC 無法連線或黑畫面', cause: 'K8s 節點對自身 hostIP 的 UDP Hairpin NAT 迴流限制。', fix: '請從區網內另一台電腦的瀏覽器測試 WebRTC UDP Mux，或先切為 WebSockets 驗證。' },
      { symptom: '套用 transport-websockets 後 kubectl apply -k 報 JSON patch 錯誤', cause: '元件移除了 containers[0].ports[3]，但使用者 kustomization.yaml 仍保留對 ports/3 的 replace patch。', fix: '開啟 transport-websockets 時，將使用者 kustomization.yaml 下方的 ports/3 patch 一併註解。' },
      { symptom: '畫面清晰度或更新率不如預期', cause: '位元率上限過低或誤落入軟體渲染。', fix: '檢查 nvidia-smi 與 glxinfo | grep renderer，並視內網頻寬調高 SELKIES_VIDEO_BITRATE（如 20000）。' }
    ]
  },

  {
    id: 'rootless-ssh-ws',
    num: '02',
    category: '桌面與存取',
    icon: 'terminal',
    color: 'var(--indigo)',
    title: 'Rootless OpenSSH 與單一 Ingress 443 WebSocket 隧道',
    subtitle: '零 NodePort / 零額外 IP・支援 SSH、SFTP 與 VS Code Remote-SSH 持久化存取',
    audience: '開發者 · 維運工程師',
    overview:
      '無需為每位開發者開啟獨立的 K8s NodePort 或 LoadBalancer IP，所有終端機操作、檔案傳輸（SFTP / scp / rsync）與 VS Code Remote-SSH 皆複用既有單一 Ingress TCP 443 的 /ssh 路徑（wss://<user>.selkies.local/ssh），且容器內以完全非 Root 身分（UID 1000）安全運行。',
    capabilities: [
      '單一 Ingress 443 穿透：整合在個人網域 wss://<user>.selkies.local/ssh，防火牆無須放行任何 TCP 22 或高埠段。',
      'Host Keys 持久化：首次啟動時自動於個人 PVC（~/.ssh/host_keys）產生 Ed25519 與 RSA-4096 主機金鑰，Pod 重建或休眠喚醒後不再跳出 REMOTE HOST IDENTIFICATION HAS CHANGED 警告。',
      'SSH 登入自動繼承完整 Pod 環境：無須手動 export ROS 2 或 GPU 變數，連進 SSH 即可直接執行 ros2、nvidia-smi、rviz2（自動對應桌面 DISPLAY）。',
      '支援 SSH 公鑰自動注入（SSH_AUTHORIZED_KEYS 環境變數或 Secret 檔案掛載）與純金鑰鎖定（SSH_DISABLE_PASSWORD_AUTH=true）。'
    ],
    architectureFlow: [
      { stage: '1. 本機 SSH / VS Code', target: 'ProxyCommand websocat --binary', detail: '將標準 SSH 二進位串流打包為 WebSocket Binary Frame，經 TLS 443 送往個人域名 /ssh' },
      { stage: '2. Ingress-NGINX', target: 'Exact /ssh → Service:2223', detail: '長連線設定 proxy-read/send-timeout: 3600 與 proxy-buffering: off，防止中繼緩衝拖慢互動延遲' },
      { stage: '3. 容器內 ssh-ws', target: 'websocat :2223 → 127.0.0.1:2222', detail: 'supervisor/ssh-ws.conf 啟用 --ping-interval 30 定期送出 WebSocket Ping 保活，防止代理閒置斷線' },
      { stage: '4. Rootless sshd', target: 'sshd -D -f ~/.ssh/sshd_config (:2222)', detail: '以 ubuntu (UID 1000) 執行，登入時載入 /etc/profile.d/99-robotics-env.sh 與 /tmp/pod-robotics.env' }
    ],
    principles: [
      {
        heading: '為何非 Root 容器能運行 OpenSSH？（PAM 與 StrictModes 調整）',
        body: '標準 sshd 預設以 root 啟動並透過 PAM 模組 pam_loginuid.so 寫入 /proc/self/loginuid 及透過 pam_limits.so 呼叫 setrlimit，這在非特權容器內會直接導致認證通過卻立即斷線。Dockerfile 建置階段已註解 /etc/pam.d/sshd 的 pam_loginuid.so 與 pam_limits.so，並由 scripts/start-sshd.sh 產生專屬設定檔（Port 2222、StrictModes no、PidFile /tmp/sshd-ubuntu.pid、Subsystem sftp internal-sftp）。'
      },
      {
        heading: '無密碼外洩的 Pod 環境繼承機制（/tmp/pod-robotics.env）',
        body: 'OpenSSH 在建立新登入工作階段時會清空父行程的大部分環境變數，導致透過 SSH 登入時遺失 K8s 注入的 ROS_BRIDGE_HUB_ENDPOINT、NVIDIA_DRIVER_CAPABILITIES 等設定。v5 在 init-perms.sh 與 start-sshd.sh 中，只將白名單內的 16 個「非機密」環境變數安全匯出至 /tmp/pod-robotics.env（絕不寫入 PASSWD 或 WEB_PASSWORD），再由 /etc/profile.d/99-robotics-env.sh 與 /etc/bash.bashrc 自動 source，並自動掃描 /tmp/.X11-unix/X* 補上 DISPLAY。'
      },
      {
        heading: '雙向保活防斷線（WebSocket Ping + SSH KeepAlive）',
        body: '企業內網常存在 Reverse Proxy 或防火牆的閒置逾時切斷機制。本平台同時在 WebSocket 層（ssh-ws.conf 設 --ping-interval 30）與 SSH 協定層（sshd_config 設 TCPKeepAlive yes、ClientAliveInterval 30、ClientAliveCountMax 3）建立雙重保活，確保長時間編譯或 VS Code 閒置數小時不斷線。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：取得本機端 websocat 二進位檔（純內網可直接從 Pod 複製）',
        explain: '無須外網下載，直接從已啟動的容器複製完全相同版本的靜態編譯 websocat 執行檔至開發筆電。',
        lang: 'bash',
        code: `# 從 K8s Pod 複製至本機（純內網適用）
kubectl -n robotics cp dio-selkies-<pod-hash>:/usr/local/bin/websocat ~/.local/bin/websocat
chmod +x ~/.local/bin/websocat

# 或從本機 Docker 容器複製
docker cp selkies-v8:/usr/local/bin/websocat ~/.local/bin/websocat`
      },
      {
        stepTitle: '步驟 2：設定 ~/.ssh/config 供終端機與 VS Code Remote-SSH 共用',
        explain: '注意 SSH 登入使用者名稱一律固定為 ubuntu（容器內 Linux 帳號），不可填入 dio 或加上 https://。自簽憑證內網需保留 -k 旗標。',
        lang: 'text',
        code: `# ~/.ssh/config
Host dio-robot
  HostName dio.selkies.local
  User ubuntu
  ProxyCommand websocat --binary --exit-on-eof -k wss://%h/ssh
  ServerAliveInterval 30
  ServerAliveCountMax 3`
      },
      {
        stepTitle: '步驟 3：連線驗證、VS Code 遠端開啟與金鑰自動注入',
        explain: '連線成功後可直接檢查自動繼承的 ROS 2 與 DISPLAY 環境；若需免密碼登入，只需把公鑰寫入 auth.env 的 SSH_AUTHORIZED_KEYS 並可選開 SSH_DISABLE_PASSWORD_AUTH=true。',
        lang: 'bash',
        code: `# 1. 直接連線測試
ssh dio-robot 'whoami && echo "DISPLAY=$DISPLAY ROS_DOMAIN_ID=$ROS_DOMAIN_ID HUB=$ROS_BRIDGE_HUB_ENDPOINT"'

# 2. 不改 ssh config 的單行連線方式
ssh -o ProxyCommand="websocat --binary --exit-on-eof -k wss://dio.selkies.local/ssh" ubuntu@dio.selkies.local

# 3. 透過 SFTP / scp 傳輸檔案
scp ./my_pkg.tar.gz dio-robot:~/ws/

# 4. 本機 Docker 測試直連（免 Ingress）
ssh -p 2222 ubuntu@localhost`
      }
    ],
    configs: [
      { key: 'LINUX_PASSWORD / PASSWD', def: 'auth.env 隨機 24 字元', file: 'k8s/users/<user>/auth.env', effect: '由 init-perms.sh 透過 chpasswd 同步為 ubuntu 的 SSH 與 sudo 密碼。' },
      { key: 'SSH_AUTHORIZED_KEYS', def: '選填（多行公鑰）', file: 'auth.env 或 Secret 掛載', effect: 'start-sshd.sh 自動去重附加至 ~/.ssh/authorized_keys，絕不覆蓋使用者手動新增之金鑰。' },
      { key: 'SSH_DISABLE_PASSWORD_AUTH', def: 'false', file: 'k8s/users/<user>/patch.yaml', effect: '設為 true 時強制關閉密碼登入，僅允許 SSH 公鑰驗證。' },
      { key: '--ping-interval 30', def: '30 秒', file: 'supervisor/ssh-ws.conf', effect: 'WebSocket 層主動保活，防止 Ingress-NGINX 或企業代理切斷長連線。' }
    ],
    gotchas: [
      { symptom: 'SSH 連上瞬間出現 kex_exchange_identification: Connection closed by remote host', cause: '誤用了 websocat -t（文字模式）或 ProxyCommand 未加 --binary，導致 SSH 二進位封包被破壞。', fix: '務必使用 websocat --binary --exit-on-eof -k wss://<host>/ssh。' },
      { symptom: '輸入正確 WEB_PASSWORD 卻一直 Permission denied', cause: '混淆了網頁帳號/密碼與 Linux 帳號/密碼。', fix: 'SSH 帳號永遠是 ubuntu，密碼對應 auth.env 的 LINUX_PASSWORD（非 WEB_PASSWORD）。' },
      { symptom: 'ssh 指令報 Could not resolve hostname https://dio.selkies.local/ssh', cause: '把網址直接傳給 ssh 目標主機。', fix: 'ssh 目標僅填主機名（ubuntu@dio.selkies.local），完整 wss:// 路徑放在 ProxyCommand 內。' }
    ]
  },

  {
    id: 'ros2-zenoh-isolation',
    num: '03',
    category: 'ROS 2 通訊',
    icon: 'shield',
    color: 'var(--emerald)',
    title: 'ROS 2 Jazzy + 統一 Zenoh (rmw_zenoh_cpp) 零組播隔離',
    subtitle: '零組播隔離（無須改 NetworkPolicy）・雙容器 Pod Sidecar・mig-podman Overlay 自動注入',
    audience: '開發者 · 系統架構師',
    overview:
      '全面採用統一 Zenoh（rmw_zenoh_cpp）架構。每個使用者 Pod 由 selkies-desktop 與獨立 zenoh-router Sidecar（512Mi、readOnlyRootFilesystem、無 /dev/shm）組成，透過 tcp/127.0.0.1:7447 通訊，對 K8s CNI 產生 0 pps 廣播外洩，並原生相容 L7 Ingress WSS 與 Podman 隔離。',
    capabilities: [
      '零組播隔離（Zero-Multicast）：完全不依賴 UDP Multicast，無須修改 K8s NetworkPolicy 即可在同節點多 Pod 間達到 100% 物理隔離。',
      'L7 Ingress WSS 原生相容：zenohd 原生支援 WebSocket，可直接走單一 Ingress 443（wss://<user>.selkies.local/zenoh）跨 Pod 連線。',
      'Podman 隔離與記憶體安全：mig-podman 自動注入 Jazzy rmw_zenoh_cpp Overlay（/opt/robot-infra/zenoh-overlay/jazzy）、私有 IPC（--shm-size=2g，可設 MIG_PODMAN_SHARE_IPC=1 切換）與 oom_score_adj / nice / --ulimit 護欄。',
      'Egress 影像降採樣：中央 zenoh-hub 與 ros-bridge --image-hz 預設 3 Hz 降採樣，防止高頻影像塞爆跨 Pod 頻寬。'
    ],
    architectureFlow: [
      { stage: '1. Shell 自動初始化', target: '/etc/profile.d/99-robotics-env.sh', detail: '自動載入 /opt/ros/jazzy/setup.bash 並設定 RMW_IMPLEMENTATION=rmw_zenoh_cpp 與 ZENOH_SESSION_CONFIG_URI=/etc/ros/zenoh-session.json5' },
      { stage: '2. Pod Sidecar Router', target: 'zenoh-router (config/zenoh-router-pod.json5)', detail: '獨立 Sidecar 容器（512Mi、readOnlyRootFilesystem、無 /dev/shm），僅監聽 127.0.0.1:7447，禁用多播偵測' },
      { stage: '3. 同 Pod 內外層互通', target: '外層 Pod ↔ mig-podman 內層容器', detail: 'mig-podman 自動注入 /opt/robot-infra/zenoh-overlay/jazzy 與 /etc/ros/zenoh-session.json5，透過 127.0.0.1:7447 零設定互通' },
      { stage: '4. 跨 Pod 物理邊界', target: 'eth0 (Pod CNI 介面)', detail: '無任何 UDP Multicast 封包流出 eth0，dio 與 alice 彼此不可見，跨 Pod 須經 ros-bridge 與 zenoh-hub' }
    ],
    principles: [
      {
        heading: '為何選用統一 Zenoh 而非 DDS 多播',
        body: '傳統 DDS（Fast DDS / CycloneDDS）預設依賴 UDP Multicast 進行節點探索，在單節點 Flannel 或同子網 L2 網路上極易發生跨 Pod 串擾，且難以直接穿透 L7 Ingress WebSocket。改用統一 Zenoh（rmw_zenoh_cpp）後，所有通訊收斂至 tcp/127.0.0.1:7447，無須修改 K8s NetworkPolicy 即可實現零組播隔離，同時原生支援 L7 Ingress WSS 與中央 Hub Egress 影像降採樣。'
      },
      {
        heading: 'mig-podman 自動 Overlay 注入與私有 IPC',
        body: '官方 docker.io/library/ros:jazzy-ros-base 預設未含 rmw_zenoh_cpp。mig-podman 會自動唯讀掛載 /opt/robot-infra/zenoh-overlay/jazzy 與 /etc/ros/zenoh-session.json5，讓標準映像開箱即用 rmw_zenoh_cpp；同時預設使用私有 IPC（--shm-size=2g，可用 MIG_PODMAN_SHARE_IPC=1 切回 --ipc=host）並套用 oom_score_adj / nice / --ulimit 保護桌面。'
      },
      {
        heading: '全域 /etc/profile.d 掛載空白 PVC 不失效原理',
        body: '許多容器把 source /opt/ros/jazzy/setup.bash 寫在 /home/ubuntu/.bashrc，一旦 K8s 掛載全新的空白個人 PVC 到 /home/ubuntu 就會全部遺失。Robot-Infra 將所有初始化腳本寫在 /etc/profile.d/99-robotics-env.sh 並附加至 /etc/bash.bashrc，無論 PVC 是全新建立或跨叢集遷移，登入終端機永遠自動生效。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：檢查 ROS 2 Zenoh 環境與 Sidecar 連線',
        explain: '在桌面終端機或 SSH 連線內確認 RMW_IMPLEMENTATION=rmw_zenoh_cpp 與 ZENOH_SESSION_CONFIG_URI 已自動生效。',
        lang: 'bash',
        code: `echo "ROS_DISTRO=$ROS_DISTRO"
echo "ROS_DOMAIN_ID=$ROS_DOMAIN_ID"
echo "RMW_IMPLEMENTATION=$RMW_IMPLEMENTATION"
echo "ZENOH_SESSION_CONFIG_URI=$ZENOH_SESSION_CONFIG_URI"
cat /etc/ros/zenoh-session.json5`
      },
      {
        stepTitle: '步驟 2：驗證同 Pod 外層與 mig-podman 內層容器零設定互通',
        explain: '在外層 Pod 發布測試 Topic，於內層標準 ros:jazzy-ros-base 容器內直接訂閱，驗證 mig-podman 自動注入的 Zenoh Overlay 可無縫互通。',
        lang: 'bash',
        code: `# 終端機 1（外層 Pod）：發布私有 Topic
ros2 topic pub /private/ping std_msgs/msg/String "{data: 'hello-from-pod'}" -r 1

# 終端機 2（同 Pod 內層 mig-podman 容器）：直接訂閱
mig-podman run --rm docker.io/library/ros:jazzy-ros-base \\
  bash -c 'source /opt/ros/jazzy/setup.bash && ros2 topic echo /private/ping --once'`
      },
      {
        stepTitle: '步驟 3：驗證跨 Pod 零組播隔離與調整編譯平行數',
        explain: '在另一位使用者（alice）的 Pod 內執行 ros2 topic list 應完全看不到 /private/ping。',
        lang: 'bash',
        code: `# 在 alice Pod 內驗證：完全看不到 dio 的 /private/ping（回傳空）
ros2 topic list | grep private || echo "PASS: 跨 Pod 100% 零組播隔離"

# 臨時覆寫防搶核預設值加速編譯（預設為 4）
CMAKE_BUILD_PARALLEL_LEVEL=8 colcon build --symlink-install`
      }
    ],
    configs: [
      { key: 'RMW_IMPLEMENTATION', def: 'rmw_zenoh_cpp', file: '/etc/profile.d/99-robotics-env.sh', effect: '預設統一 Zenoh，零組播隔離且原生支援 L7 Ingress WSS。' },
      { key: 'ZENOH_SESSION_CONFIG_URI', def: '/etc/ros/zenoh-session.json5', file: 'config/zenoh-session.json5', effect: 'Pod 內 ROS 2 Node 專用設定，直連本機 zenoh-router Sidecar（tcp/127.0.0.1:7447）。' },
      { key: 'ZENOH_ROUTER_CONFIG_URI', def: '/etc/ros/zenoh-router-pod.json5', file: 'config/zenoh-router-pod.json5', effect: 'Pod 內 zenoh-router Sidecar 設定，禁用多播偵測。' },
      { key: 'CMAKE_BUILD_PARALLEL_LEVEL / MAKEFLAGS', def: '4 / -j4', file: '/etc/profile.d/99-robotics-env.sh', effect: '防止單人編譯大型 ROS 工作區吃滿整台節點核心，保護同卡桌面流暢度。' }
    ],
    gotchas: [
      { symptom: '內層自行啟動的原生 podman run 容器無法與外層互通', cause: '未使用 mig-podman，導致內層容器缺少 /opt/robot-infra/zenoh-overlay/jazzy 與 /etc/ros/zenoh-session.json5。', fix: '統一改用 mig-podman run，會自動注入 Zenoh Overlay、私有 IPC (--shm-size=2g) 與資源護欄。' }
    ]
  },

  {
    id: 'ros-bridge-zenoh',
    num: '04',
    category: 'ROS 2 通訊',
    icon: 'radio',
    color: 'var(--amber)',
    title: '純 Zenoh 跨 Pod / 跨實體機 ros-bridge 與中央 zenoh-hub',
    subtitle: '強制 HTTP Basic Auth (401) + --allow 白名單 + --image-hz 3 Hz 降採樣・L7 Ingress WSS',
    audience: '開發者 · 維運工程師',
    overview:
      '在統一 Zenoh（rmw_zenoh_cpp）架構下，ros-bridge 進化為純 Zenoh CLI，無須額外的 DDS 橋接程式轉譯。透過單一 Ingress 443（L7 WSS）或中央 zenoh-hub（ACL 含 @ros2_lv/0/** Liveliness Token、3 Hz 影像降採樣），實現受控跨 Pod 與跨實體機器人互通。',
    capabilities: [
      '純 Zenoh CLI 指令：支援 hub、connect、serve、status、stop，並提供 --allow 正規白名單與 --image-hz 影像降採樣參數。',
      '中央 zenoh-hub：採用 config/zenoh-hub.json5，內建 ACL（含 @ros2_lv/0/** 讓 ROS 2 Graph 探索正常運作）、3 Hz 影像降採樣與 L7 Ingress WSS。',
      '雙層安全防護：zenoh-ws-auth-proxy.py (:7448) 在 WebSocket 升級前強制檢查 Basic Auth（未授權回 401）；--allow 嚴格過濾可跨 Pod 的 Topic。',
      '共用 zenoh-hub 佔用 0 GPU（NVIDIA_VISIBLE_DEVICES=void），且採 RollingUpdate (maxSurge: 1, maxUnavailable: 0) 零中斷更新。'
    ],
    architectureFlow: [
      { stage: '1. Pod 內 Zenoh Router', target: 'zenoh-router Sidecar (:7447)', detail: '獨立 Sidecar 容器（512Mi、readOnlyRootFilesystem、無 /dev/shm），負責本機 ROS 2 節點路由' },
      { stage: '2. 認證 WebSocket 隧道', target: 'ros-bridge (hub / connect / serve)', detail: '透過環境變數傳遞帳密，支援 --allow 白名單與 --image-hz 降採樣' },
      { stage: '3. 入口強制驗證', target: 'zenoh-ws-auth-proxy.py (:7448)', detail: '以 hmac.compare_digest 常數時間比對 Authorization Header，未通過立即回 401 並關閉連線' },
      { stage: '4. 中央 zenoh-hub 轉發', target: 'config/zenoh-hub.json5', detail: '驗證通過後經 L7 Ingress WSS 轉發，套用 ACL (@ros2_lv/0/**) 與 3 Hz 影像降採樣' }
    ],
    principles: [
      {
        heading: 'zenoh-ws-auth-proxy.py 握手前驗證與零密碼外洩設計',
        body: '一般 websocat 無法執行 HTTP Basic Auth，若直接暴露 :7448 或裸 TCP :7447，任何同叢集 Pod 都能直接窺探所有 ROS 2 訊息。v5 的 zenoh-ws-auth-proxy.py（純 Python asyncio）作為 :7448 前置守門員：先讀取 HTTP 請求標頭（上限 16KB、逾時 5 秒），若為 GET /healthz 直接回 200 供 K8s Probe 使用；其餘連線皆以 hmac.compare_digest 常數時間驗證 Basic Auth（防時序攻擊），通過才開啟內部連線轉發至 127.0.0.1:17448（websocat）→ 127.0.0.1:7447（zenoh-router）。同時在 Hub 啟用 auth 時，K8s Service 會移除 7447 埠且 zenoh-router 僅綁定 127.0.0.1:7447，物理杜絕裸連繞過。'
      },
      {
        heading: 'Topic 白名單動態編譯機制（--allow）',
        body: '執行 ros-bridge 傳入 --allow "/shared/.*" 時，腳本會於 /tmp/ros-bridge-ubuntu/bridge.json5 自動產生 Zenoh ros2dds 插件設定，將正則同步套用至 publishers、subscribers、service_servers、service_clients、action_servers、action_clients 六大通道，並加上 --no-multicast-scouting 防止區域網自動掃描。未匹配白名單的 /private/* 絕對不會離開本 Pod。'
      },
      {
        heading: '為何透過環境變數 WEBSOCAT_BASIC_AUTH 傳憑證？',
        body: '若以命令列參數傳遞帳號密碼，會直接暴露於 ps aux 或 /proc/<pid>/cmdline，且 websocat 的 -H 參數在多旗標組合下容易發生解析錯位。scripts/ros-bridge 改以 env "WEBSOCAT_BASIC_AUTH=${AUTH_CREDS}" 傳遞給 websocat（由 websocat 原生負責 Base64 編碼），兼顧安全與穩定；同時所有橋接日誌超過 10MB 自動輪替。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '模式 A：多人星狀共用 Hub（最推薦，免查 K8s Service）',
        explain: '前提：維運已於 charts/robotics-infra 開啟 rosZenohHub.enabled=true，且使用者已啟用 components/cross-pod-ros（自動注入 ROS_BRIDGE_HUB_ENDPOINT）。兩位開發者在各自 Pod 執行相同指令即可僅針對 /shared/.* 互通。',
        lang: 'bash',
        code: `# 在 dio 與 alice 各自的 Pod 內執行（帳密取自 robotics-infra-zenoh-hub-auth Secret）
ros-bridge hub -u 'ros-hub:<ZENOH_HUB_PASSWORD>' --allow '/shared/.*'

# 檢查橋接行程與監聽埠狀態
ros-bridge status

# 在 dio 發布兩個 Topic：/shared/chat（允許）與 /private/secret（阻擋）
ros2 topic pub /shared/chat std_msgs/msg/String "{data: 'from-dio'}" -r 1 &
ros2 topic pub /private/secret std_msgs/msg/String "{data: 'top-secret'}" -r 1 &

# 在 alice 端檢查：僅能收到 /shared/chat，絕對看不到 /private/secret
ros2 topic list | grep -E 'shared|private'`
      },
      {
        stepTitle: '模式 B：Peer-to-Peer 跨 Pod / 跨實體機（複用個人 Ingress 443）',
        explain: '不需部署共用 Hub，一方執行 serve 開放自己的個人 /zenoh 端點，另一方（Pod 或實驗室筆電/實體機器人）以 connect 帶入對方帳號密碼即可互通。',
        lang: 'bash',
        code: `# 1. 服務端（例如 alice Pod）：開放白名單 Topic
ros-bridge serve --allow '/shared/.*|/robot/cmd_vel'

# 2. 連線端（例如 dio Pod 或外部實體機器人）：經 Ingress 443 連線（-k 允許內網自簽憑證）
ros-bridge connect wss://alice.selkies.local/zenoh \
  -u 'alice:<ALICE_WEB_PASSWORD>' \
  --allow '/shared/.*|/robot/cmd_vel' -k`
      },
      {
        stepTitle: '驗證未授權攔截（401）、查日誌與停止橋接',
        explain: '可隨時以 curl 驗證 :7448 確實攔截未授權連線；開發完成後執行 stop 立即中斷跨 Pod 通道。',
        lang: 'bash',
        code: `# 驗證未帶憑證連線 Hub 必回 401 Unauthorized
curl -s -o /dev/null -w "HTTP %{http_code}\n" http://robotics-infra-zenoh-hub:7448/

# 檢視橋接與隧道日誌
ros-bridge logs

# 停止背景橋接與 websocat 隧道
ros-bridge stop`
      }
    ],
    configs: [
      { key: 'ROS_BRIDGE_HUB_ENDPOINT', def: 'ws://robotics-infra-zenoh-hub:7448', file: 'k8s/components/cross-pod-ros', effect: '由 Kustomize 自動注入，讓使用者輸入 ros-bridge hub 免查 K8s Service。' },
      { key: '--allow REGEX', def: '留空（放行全部）', file: 'ros-bridge CLI', effect: '強烈建議必填（如 "/shared/.*"），限制跨 Pod 可見之 Topic / Service / Action。' },
      { key: '-n / --namespace NS', def: '無前綴', file: 'ros-bridge CLI', effect: '跨機器人整合時自動為對端 Topic 加上命名空間前綴（如 /robot_a），避免 /tf 或 /odom 撞名。' },
      { key: 'ZENOH_WS_AUTH_ENABLED', def: 'auto（跟隨 Selkies Auth）', file: 'scripts/zenoh-ws-auth-proxy.py', effect: '自動偵測 Basic Auth 狀態並優先讀取 ROS_BRIDGE_AUTH_PASSWORD → SELKIES_BASIC_AUTH_PASSWORD。' },
      { key: 'rosZenohHub.auth.enabled', def: 'true', file: 'charts/robotics-infra/values.yaml', effect: '為 true 時鎖死裸 7447 埠僅限 127.0.0.1，強制全流量經 :7448 Basic Auth。' }
    ],
    gotchas: [
      { symptom: 'ros-bridge hub 連線失敗，logs 顯示 HTTP 401 Unauthorized', cause: '未加 -u user:pass 或密碼與 robotics-infra-zenoh-hub-auth Secret 不符。', fix: '使用 kubectl -n robotics get secret robotics-infra-zenoh-hub-auth 核對帳密並以單引號包覆特殊字元（如 !）。' },
      { symptom: 'ros-bridge 顯示 RUNNING 但對端看不到 Topic', cause: '雙方 --allow 正則未交集，或 NetworkPolicy 啟用時未放行 Egress 至 Ingress / Hub。', fix: '檢查 ros-bridge status 的 ALLOW 欄位，並確認 Helm networkPolicy.allowEgressToIngress=true。' }
    ]
  },

  {
    id: 'mig-podman',
    num: '05',
    category: '容器與模擬',
    icon: 'box',
    color: 'var(--rose)',
    title: 'mig-podman 無特權 Pod 內嵌 Rootless 容器引擎',
    subtitle: '免 privileged: true・自動解決 K8s /proc 遮罩・一鍵直通 GPU / MIG / Vulkan / X11 / ROS 2',
    audience: '開發者 · 資安稽核',
    overview:
      '機器人開發高度依賴不同版本的 ROS、CUDA、PyTorch 或廠商 SDK，但傳統在 K8s Pod 內跑 Docker-in-Docker（DinD）必須開啟極高風險的 privileged: true。mig-podman 是專為非特權 K8s MIG Pod 設計的 Rootless Podman Wrapper，讓開發者在 cap-drop ALL 嚴格安全基線下，像本機一樣拉取、建置並執行具完整 GPU 與 GUI 的開發容器。',
    capabilities: [
      '零特權安全執行：不需 privileged: true、不需掛載宿主機 Docker Socket（杜絕容器逃逸），完全相容客製 podman-rootless-seccomp.json。',
      'K8s 非特權 /proc 遮罩自動適配：自動偵測環境並注入 --pid=host --cgroups=no-conmon，徹底消除 mount proc: Operation not permitted 錯誤。',
      '全自動硬體與圖形直通：自動掃描並掛載實體 GPU / MIG 字元裝置、NVIDIA 驅動 .so、EGL/Vulkan ICD 與 X11 Socket，內層容器可直接跑 nvidia-smi、rviz2、Gazebo 與 PyTorch CUDA。',
      '外層 ROS 2 無縫互通：自動共享 Pod 內部 network/ipc（非 Worker Node 宿主機）並對 jazzy + noble 映像自動唯讀掛載 Zenoh overlay（rmw_zenoh_cpp + /etc/ros/zenoh-session.json5）。',
      '獨立持久化儲存：第二顆 80Gi PVC 獨立掛載於 ~/.local/share/containers，避免拉取大型 AI 映像塞爆個人家目錄。'
    ],
    architectureFlow: [
      { stage: '1. 指令攔截與尊重覆寫', target: 'mig-podman run / create', detail: 'pull/build/ps/images 直接透傳原生 podman；run/create 先掃描使用者參數，絕不覆蓋已手動指定的 --network/--ipc/--pid' },
      { stage: '2. K8s 環境偵測', target: '/proc/self/mountinfo 掃描', detail: '偵測到 K8s 遮罩 /proc/(acpi|kcore|keys|scsi) 時自動注入 --pid=host --cgroups=no-conmon（僅共享本 Pod PID NS）' },
      { stage: '3. GPU / X11 自動組裝', target: '/dev/nvidia* + libcuda.so* + /tmp/.X11-unix', detail: '動態檢查存在的裝置與 ICD JSON 並唯讀掛載（同時相容 Linux MIG 與本機 WSL2 /dev/dxg）' },
      { stage: '4. ROS 2 設定透傳', target: 'ZENOH_* / RMW_IMPLEMENTATION', detail: '解析 file:// 路徑並自動以 :ro 掛載 json5 設定檔；overlay 僅對 jazzy + noble 映像注入，確保內層容器同樣鎖定 127.0.0.1' }
    ],
    principles: [
      {
        heading: 'Single-UID Rootless Podman 原理（免 newuidmap）',
        body: '標準 Rootless Podman 依賴 /etc/subuid 與 SetUID 程式 newuidmap 建立多段 UID 映射，但非特權 K8s 容器通常缺乏外層 CAP_SETUID 跨 UserNS 映射權限。Dockerfile 刻意清空 /etc/subuid 與 /etc/subgid，搭配 config/storage.conf 的 driver="overlay" 與 ignore_chown_errors="true"，讓 Podman 以純 Single-UID 模式運行，完全免呼叫 newuidmap 且維持原生 overlayfs 效能。'
      },
      {
        heading: '為何 K8s Pod 內跑 Podman 會報 mount proc: Operation not permitted？',
        body: 'Kubelet 為了資安會將非特權 Pod 內的 /proc/acpi、/proc/kcore、/proc/keys、/proc/scsi 等路徑做 bind-mount 遮罩（maskedPaths）。當內層 crun 嘗試在新的 PID Namespace 掛載全新 procfs 時，Linux 核心會因既有遮罩而拒絕掛載。v5 的 scripts/mig-podman 主動檢查 /proc/self/mountinfo，一旦偵測到 K8s 遮罩便自動注入 --pid=host（僅共享當前 Pod 的 PID namespace，完全看不到 Worker Node 宿主機行程）與 --cgroups=no-conmon，一勞永逸解決報錯。'
      },
      {
        heading: 'config/containers.conf 關鍵防護設計',
        body: '設定 default_sysctls=[] 避免嘗試寫入唯讀 /proc/sys/net/ipv4/ping_group_range 而失敗；設定 keyring=false 停止建立 kernel session keyring，使客製 Seccomp Profile 能繼續嚴格封鎖高危的 keyctl/add_key/request_key；設定 cgroups="disabled" 與 default_rootless_network_cmd="pasta" 以無 systemd 方式提供完整容器網路。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：驗證 GPU、CUDA 與 ROS 2 內外層互通',
        explain: '直接以 mig-podman 取代 podman 拉取與啟動標準映像檔，即可獲得 GPU 與外層 ROS 2 互通能力。',
        lang: 'bash',
        code: `# 拉取官方 ROS 2 Jazzy 基礎映像檔
mig-podman pull docker.io/library/ros:jazzy-ros-base

# 驗證內層容器同時擁有 GPU 存取與外層 ROS 2 環境變數
mig-podman run --rm docker.io/library/ros:jazzy-ros-base \
  bash -c 'nvidia-smi --query-gpu=name,memory.total --format=csv,noheader && \
           echo "DOMAIN=$ROS_DOMAIN_ID RMW=$RMW_IMPLEMENTATION ZENOH_CFG=$ZENOH_SESSION_CONFIG_URI"'`
      },
      {
        stepTitle: '步驟 2：Dry-Run 預覽自動注入參數與進階模式（無頭 / 隔離網路）',
        explain: '透過環境變數開關可彈性關閉 GPU 或 X11 直通，或用 MIG_PODMAN_DRY_RUN=1 檢查最終組裝出的完整 podman 命令列。',
        lang: 'bash',
        code: `# 1. 預覽自動注入的所有 --device / -v / -e 參數（除錯神器）
MIG_PODMAN_DRY_RUN=1 mig-podman run --rm ubuntu:24.04 true

# 2. 無頭純運算批次訓練（關閉 X11 掛載）並改用獨立 pasta 網路
MIG_PODMAN_NO_X11=1 mig-podman run --rm --network=pasta ubuntu:24.04 uname -a

# 3. 純 CPU 測試（停用 GPU 裝置掛載）
MIG_PODMAN_NO_GPU=1 mig-podman run --rm ubuntu:24.04 echo "CPU only"`
      },
      {
        stepTitle: '步驟 3：在 Single-UID 容器內建置映像檔與使用 apt-get',
        explain: '容器內已預設 BUILDAH_ISOLATION=chroot 支援 podman build；若在 Single-UID 內層容器執行 apt-get，需加 -o APT::Sandbox::User=root 避免 _apt 降權失敗。',
        lang: 'bash',
        code: `# 內層容器臨時安裝套件（避免 Single-UID 觸發 _apt 權限錯誤）
mig-podman run --rm -it ubuntu:24.04 \
  bash -c 'apt-get -o APT::Sandbox::User=root update && apt-get -o APT::Sandbox::User=root install -y htop'

# 在 Pod 內直接建置專案專屬開發映像檔
mig-podman build -t my-robot-dev:latest .`
      }
    ],
    configs: [
      { key: 'MIG_PODMAN_NO_GPU', def: '0', file: 'scripts/mig-podman', effect: '設為 1 時停用所有 /dev/nvidia*、驅動 .so 與 Vulkan/EGL ICD 掛載。' },
      { key: 'MIG_PODMAN_NO_X11', def: '0', file: 'scripts/mig-podman', effect: '設為 1 時不掛載 /tmp/.X11-unix 與 DISPLAY，適合背景訓練任務。' },
      { key: 'MIG_PODMAN_ZENOH', def: 'auto', file: 'scripts/mig-podman', effect: 'auto 透傳外層 RMW/XML；1 強制切 rmw_zenoh_cpp；0 關閉所有 ROS 2 變數透傳。' },
      { key: 'MIG_PODMAN_DRY_RUN', def: '0', file: 'scripts/mig-podman', effect: '設為 1 僅印出最終組裝的 podman 指令不實際執行。' },
      { key: 'BUILDAH_ISOLATION', def: 'chroot', file: 'k8s/base/deployment.yaml', effect: '讓非特權環境下的 podman build 可正常執行 RUN 指令。' }
    ],
    gotchas: [
      { symptom: 'Ubuntu 24.04 K8s 節點上執行 mig-podman 報 unshare / user namespace Permission denied', cause: 'Ubuntu 24.04 核心預設啟用 kernel.apparmor_restrict_unprivileged_userns=1 封鎖無特權 UserNS。', fix: '於使用者 kustomization.yaml 啟用 components/apparmor-unconfined 積木。' },
      { symptom: '手動傳入 --device ://nvidia.com 導致語法錯誤', cause: 'CDI 裝置語法錯誤或 Pod 內未安裝宿主機 CDI 規範。', fix: '直接使用 mig-podman run，完全不需手動指定 --device，腳本會自動掛載該 Pod 的 GPU / MIG 切片。' },
      { symptom: '容器啟動後 ~/.local/share/containers 報 Permission denied', cause: 'Kubelet 掛載第二 PVC 時以 root 建立中繼資料夾 .local/.local/share。', fix: 'v5 的 init-perms.sh 已在啟動時自動 chown 修正；舊映像可手動執行 /usr/local/bin/init-perms.sh。' }
    ]
  },

  {
    id: 'launch-isaac-sim',
    num: '06',
    category: '容器與模擬',
    icon: 'cpu',
    color: 'var(--accent)',
    title: 'launch-isaac-sim 共用唯讀 PVC 啟動 NVIDIA Isaac Sim 6.2',
    subtitle: '單份 ReadOnlyMany 本體 + 離線資產共享・個人可寫快取隔離・GUI / Headless / Python 三模',
    audience: '機器人模擬開發者 · 維運工程師',
    overview:
      'NVIDIA Isaac Sim 6.2 本體與離線資產動輒數十至上百 GB，若每位開發者各自複製一份將嚴重浪費儲存空間與拉取時間。launch-isaac-sim 實現「一份共用唯讀 PVC（ROX）供全員掛載，所有寫入與快取自動重導向個人可寫 PVC」架構，並針對純內網離線環境與 RTX PRO 6000 +gfx MIG 做好所有防踩坑設定。',
    capabilities: [
      '三種執行模式：預設 GUI（整合 Selkies X11 桌面）、--headless（無頭高速渲染訓練）、--python <script.py>（呼叫內建 python.sh 執行 Standalone 腳本）。',
      '唯讀本體零衝突寫入隔離：自動建立 ~/.isaac-sim-6.2/{kit,cache,xdg}，將 Kit Portable Root、GL/Vulkan/Mesa Shader、CUDA JIT (4GiB)、Warp 與 Python Bytecode 全數導向個人 PVC。',
      '純內網離線資產自動接軌：偵測 /opt/isaac-sim-assets 存在時自動注入 ISAACSIM_ASSET_ROOT 與 Kit 資產根路徑參數，並強制關閉 Omniverse 遠端遙測。',
      '啟動前硬體自檢（Preflight）：自動檢查 nvidia-smi 與 vulkaninfo，若誤配純運算 MIG（非 +gfx）或缺乏 NVIDIA_DRIVER_CAPABILITIES=all 立即給出明確錯誤提示。'
    ],
    architectureFlow: [
      { stage: '1. 共用唯讀掛載', target: '/opt/isaac-sim & /opt/isaac-sim-assets (ROX)', detail: '由 k8s/components/shared-isaac-sim 以 readOnly: true 掛載給所有需要的開發者 Pod' },
      { stage: '2. 個人快取重導向', target: '~/.isaac-sim-6.2/{kit,cache,xdg} + /tmp', detail: '重導向 8 類編譯與著色器快取至個人 PVC，並把 TMPDIR 導向容器本地 /tmp 避免消耗 PVC IOPS' },
      { stage: '3. Vulkan / GPU 鎖定', target: 'VK_DRIVER_FILES=nvidia_icd.json', detail: '強制鎖定 NVIDIA Vulkan ICD 防止誤選 llvmpipe，並對單 MIG 切片鎖定 multiGpu=false、activeGpu=0' },
      { stage: '4. Kit / Python 啟動', target: 'isaac-sim.sh 或 python.sh', detail: '切換工作目錄至 $HOME（防誤寫唯讀目錄），依模式注入 --portable-root、--no-window 或 ROS 2 Bridge' }
    ],
    principles: [
      {
        heading: '為何需要大量環境變數重導向才能從唯讀 PVC 啟動？',
        body: 'Omniverse Kit 啟動時預設會嘗試寫入安裝目錄下的 kit/cache、kit/data、kit/logs 與 Python __pycache__，並由 NVIDIA 驅動在預設家目錄清理大型著色器快取。scripts/launch-isaac-sim 在執行前先切換工作目錄至 $HOME，傳入 --portable-root，並同時設定 __GL_SHADER_DISK_CACHE_SKIP_CLEANUP=1（防止大型 RTX Shader 被自動清空重編譯）、CUDA_CACHE_MAXSIZE=4GiB、WARP_CACHE_PATH、MESA_SHADER_CACHE_DIR 與 PYTHONPYCACHEPREFIX，使唯讀 PVC 完全不被觸碰，第二次啟動速度大幅提升。'
      },
      {
        heading: '+gfx MIG 切片與 Vulkan 硬體鎖定檢核原理',
        body: '傳統 A100/H100 的純運算 MIG 不具備圖形渲染管線，Isaac Sim 啟動時可能靜默退回 CPU Mesa llvmpipe 軟體渲染導致畫面卡死。腳本啟動前會鎖定 VK_DRIVER_FILES 與 VK_ICD_FILENAMES 指向 nvidia_icd.json，並呼叫 vulkaninfo --summary 確認回傳的 deviceName 包含 NVIDIA；同時關閉 --/renderer/multiGpu/enabled=false 避免單一 MIG 切片重複探測多卡引發崩潰。'
      },
      {
        heading: 'ROS 2 Bridge 函式庫防衝突載入順序',
        body: 'Isaac Sim 內建了自己的 ros2.core 函式庫。腳本僅在尚未設定 AMENT_PREFIX_PATH 時才 source /opt/ros/jazzy/setup.bash，並維持系統統一的 RMW_IMPLEMENTATION=rmw_zenoh_cpp 與 LOCALHOST 設定；注意 Isaac Sim 內建 ROS 2 bridge 預設使用 Fast DDS（ISAAC_ROS2_RMW=auto，launch-isaac-sim 新增切換開關）。確保開啟 ISAAC_ENABLE_ROS2_BRIDGE=1 後可與外層 MoveIt 2 及內層 mig-podman 穩定互通。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：Dry-Run 預覽完整快取路徑與啟動參數',
        explain: '即使尚未掛載實際 Isaac Sim PVC 也可先檢查環境變數與命令列組裝是否正確。',
        lang: 'bash',
        code: `# 跳過硬體前檢並預覽無頭模式啟動指令與全部環境變數
ISAAC_SKIP_PREFLIGHT=1 ISAAC_DRY_RUN=1 launch-isaac-sim --headless`
      },
      {
        stepTitle: '步驟 2：啟動 GUI 模式（含 ROS 2 Bridge）與無頭訓練模式',
        explain: '在 Selkies 桌面終端機或 SSH（自動偵測 DISPLAY）直接執行即可；批次強化學習或資料生成建議改用 --headless。',
        lang: 'bash',
        code: `# 1. 啟動完整 GUI 並自動載入 isaacsim.ros2.bridge 擴充套件
ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim

# 2. 無頭 GPU 渲染模式（免開啟視窗，節省桌面編碼資源）
launch-isaac-sim --headless`
      },
      {
        stepTitle: '步驟 3：執行 Standalone Python 模擬腳本',
        explain: '若共用目錄存在 kit/portable.txt，於 SimulationApp 的 extra_args 補上 --portable-root 可確保 Standalone 腳本同樣不寫入唯讀目錄。',
        lang: 'bash',
        code: `# 直接呼叫 Isaac Sim 內建 python.sh 執行腳本
launch-isaac-sim --python ~/ws/scripts/pick_place.py --num_envs 64

# Python 腳本內建議寫法：
# import os
# from isaacsim import SimulationApp
# app = SimulationApp({"headless": True, "extra_args": ["--portable-root", os.environ["ISAAC_KIT_PORTABLE_ROOT"]]})`
      }
    ],
    configs: [
      { key: 'ISAAC_SIM_RO_DIR', def: '/opt/isaac-sim', file: 'scripts/launch-isaac-sim', effect: '共用唯讀 Isaac Sim 6.2 PVC 路徑（次選 /mnt/shared/isaac-sim-6.2）。' },
      { key: 'ISAAC_ASSETS_RO_DIR', def: '/opt/isaac-sim-assets', file: 'scripts/launch-isaac-sim', effect: '共用離線資產 PVC，自動對應 ISAACSIM_ASSET_ROOT（純內網免連外下載）。' },
      { key: 'ISAAC_USER_ROOT', def: '~/.isaac-sim-6.2', file: 'scripts/launch-isaac-sim', effect: '個人可寫快取、日誌與著色器根目錄。' },
      { key: 'ISAAC_ENABLE_ROS2_BRIDGE', def: '0', file: '環境變數', effect: '設為 1 時自動附加 --enable isaacsim.ros2.bridge。' },
      { key: 'CUDA_CACHE_MAXSIZE', def: '4294967296 (4 GiB)', file: 'scripts/launch-isaac-sim', effect: 'CUDA JIT / PTX 磁碟快取上限，加速重複啟動。' }
    ],
    gotchas: [
      { symptom: '啟動時報 [ERROR] Vulkan 未偵測到 NVIDIA 硬體渲染裝置', cause: 'Pod 分配到非 +gfx 純運算 MIG 切片，或未設定 NVIDIA_DRIVER_CAPABILITIES=all。', fix: '確認節點已套用 +gfx MIG Profile（1g.24gb+gfx / 2g.48gb+gfx）且 Deployment 已設 NVIDIA_DRIVER_CAPABILITIES=all。' },
      { symptom: 'robot-infra:selkies 中 nvidia-smi 正常，但 Isaac Sim 6.2 / vulkaninfo 報 Driver Version: 0.00 | Graphics API: Vulkan 與 [Error] [omni.rtx] No device could be created（docker exec / SSH 執行 vulkaninfo 報 Authorization required）', cause: '純淨 ubuntu:24.04 缺少 NVIDIA Vulkan/EGL ICD 清單（/etc/vulkan/icd.d/nvidia_icd.json、/usr/share/glvnd/egl_vendor.d/10_nvidia.json、/etc/vulkan/implicit_layer.d/nvidia_layers.json），且 selkies session 將 Xauthority 置於 ${XDG_RUNTIME_DIR}/selkies-session-*/Xauthority。', fix: 'docker/Dockerfile.selkies 已內建 config/nvidia_icd.json、config/10_nvidia.json 與 config/nvidia_layers.json（僅放置於 /etc/vulkan/icd.d/ 以避免重複列舉 GPU），並由 config/99-robotics-env.sh、scripts/launch-isaac-sim 與 scripts/mig-podman 自動偵測 ${XDG_RUNTIME_DIR}/selkies-*/Xauthority。' },
      { symptom: '找不到 /opt/isaac-sim/isaac-sim.sh', cause: '尚未掛載共用唯讀 PVC。', fix: '於使用者 kustomization.yaml 啟用 components/shared-isaac-sim 並確認 ROX PVC 已 Bound。' }
    ]
  },

  {
    id: 'gpu-mig-zero-blast',
    num: '07',
    category: 'GPU 與維運',
    icon: 'layers',
    color: 'var(--amber)',
    title: 'RTX PRO 6000 +gfx MIG 零爆炸半徑切卡與多卡混部保護',
    subtitle: '與 H200 / H100 / A100 / B300 共存同一叢集・免改 ClusterPolicy・線上 Pod 防切卡鎖',
    audience: '叢集維運工程師（SRE / Infra）',
    overview:
      '企業級 AI 叢集經常同時混部 H200 / H100 / A100 / B300 訓練節點與 RTX PRO 6000 Blackwell 圖形開發節點。若直接修改全域 NVIDIA GPU Operator 的 ClusterPolicy 或覆寫 MIG ConfigMap，極易觸發全叢集 nvidia-mig-manager 重載甚至誤切訓練卡。Robot-Infra 提供四重硬體保護腳本與三重排程鎖定，確保 100% 零爆炸半徑。',
    capabilities: [
      '單卡切分彈性：支援 all-1g.24gb.gfx（單卡 4 人 × 24GB）、all-2g.48gb.gfx（單卡 2 人 × 48GB）與 rtx6000-mixed-1x2g-2x1g-gfx（1×48GB + 2×24GB 混切）。',
      '原地非破壞合併（--in-place）：以 yq 將 PRO 6000 Profile 增量併入現行 ConfigMap 並自動備份，完全不動 ClusterPolicy，讓 H200/H100/A100/B300 零重載。',
      '線上工作負載防斷線保護：變更目標節點 mig.config 前自動偵測該節點是否有 Running 的 selkies Pod，有線上用戶立即拒絕切卡。',
      '基礎元件 0 GPU 寄宿：無純 CPU 節點時，zenoh-hub 與 coturn 集中排程至 PRO 6000 節點並設 NVIDIA_VISIBLE_DEVICES=void，絕不觸碰訓練卡也不佔用任何 MIG 切片。'
    ],
    architectureFlow: [
      { stage: '1. 策略與混部掃描', target: 'ClusterPolicy + 全叢集 GPU 節點', detail: '讀取現行 mig.strategy（mixed/single）；若為 single 且訓練卡已切 MIG 則主動禁止混切 Profile' },
      { stage: '2. 硬體型號硬阻擋', target: 'nvidia.com/gpu.product 校驗', detail: '凡含 H200/H100/A100/B200/B300/GB200/GB300 立即 ABORT；僅放行匹配 PRO 6000 / RTX 6000 之節點' },
      { stage: '3. 線上 Pod 檢查', target: 'Running selkies Pods', detail: '偵測目標節點仍有線上開發者桌面時拒絕切卡，引導先執行 manage-user.sh hibernate' },
      { stage: '4. 原地合併與標記', target: 'yq 增量合併 + 3 組節點標籤', detail: '自動備份至 /tmp 後原地套用 ConfigMap，僅對驗證節點貼上 gpu-pool、rtx-gfx 與 mig.config' }
    ],
    principles: [
      {
        heading: '為何預設採用「原地合併 ConfigMap」而非修改 ClusterPolicy？',
        body: '修改 NVIDIA GPU Operator 的 ClusterPolicy.spec.migManager.config.name 會觸發 Operator 重新滾動整個叢集所有 GPU 節點的 nvidia-mig-manager DaemonSet。透過 apply-pro6000-mig-safe.sh 預設的 --in-place 模式，腳本讀取現行 ConfigMap，以 yq eval-all \'select(fileIndex == 0) * select(fileIndex == 1)\' 僅增量補入 3 個 rtx6000 +gfx Profile，並逐一驗證所有既有訓練節點使用的 mig.config 鍵值 100% 保留，其他節點完全無感。'
      },
      {
        heading: 'mig.strategy=mixed 與 single 的避坑邏輯',
        body: '在 mixed 策略下，節點可同時暴露不同規格資源（nvidia.com/mig-1g.24gb.gfx 與 nvidia.com/mig-2g.48gb.gfx）；但在 single 策略下，節點僅能均切並統一暴露為 nvidia.com/gpu。腳本會自動偵測全叢集狀態：若發現 H200/H100 已在 single 策略下切卡，會硬性中止混切 Profile 並提醒改用均切（如 all-2g.48gb.gfx）搭配 nvidia.com/gpu: 1，避免變更全域策略導致既有訓練任務全部 Pending。'
      },
      {
        heading: 'Deployment 三重排程防誤落鎖定（components/node-pin-pro6000）',
        body: '為了 100% 防止開發者 Pod 或共用元件誤調度到昂貴的 H200/B300 節點，系統同時結合三道鎖：① nodeSelector 鎖定 robot-infra/gpu-pool: rtx-pro-6000 與 gpu.capability/rtx-gfx: "true"；② nodeAffinity 顯式 NotIn 排除所有 A100/H100/H200/B200/B300/GB200/GB300 產品型號；③ 資源配額精確申請 +gfx MIG 切片。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：執行唯讀 Preflight 確認叢集 GPU Operator 現況',
        explain: '切卡前先零修改檢視所有 GPU 節點的型號、驅動版本（需 R570+）、Taints 與現行 mig.strategy。',
        lang: 'bash',
        code: `./deploy/manage-user.sh preflight`
      },
      {
        stepTitle: '步驟 2：先 Dry-Run 預演，確認無誤再 --apply 切卡',
        explain: '預設套用混切 rtx6000-mixed-1x2g-2x1g-gfx（1×48GB + 2×24GB）；可透過環境變數 MIG_PROFILE 改選均切 all-1g.24gb.gfx 或 all-2g.48gb.gfx。',
        lang: 'bash',
        code: `# 1. 零修改預演（驗證型號白名單、線上 Pod 與合併後鍵值完整性）
./deploy/gpu-operator/apply-pro6000-mig-safe.sh --dry-run pro6000-node-01

# 2. 正式套用（原地備份並更新 ConfigMap，不動 ClusterPolicy）
./deploy/gpu-operator/apply-pro6000-mig-safe.sh --apply pro6000-node-01

# 若叢集為 mig.strategy=single，改套均切 Profile：
MIG_PROFILE=all-2g.48gb.gfx ./deploy/gpu-operator/apply-pro6000-mig-safe.sh --apply pro6000-node-01`
      },
      {
        stepTitle: '步驟 3：驗證節點已上報 +gfx MIG 可分配資源',
        explain: '約 30~60 秒後 nvidia-mig-manager 完成切分，確認節點 status.allocatable 已出現對應 MIG 切片數量。',
        lang: 'bash',
        code: `kubectl get node pro6000-node-01 \
  -o custom-columns='NODE:.metadata.name,CFG:.metadata.labels.nvidia\.com/mig\.config,1G_GFX:.status.allocatable.nvidia\.com/mig-1g\.24gb\.gfx,2G_GFX:.status.allocatable.nvidia\.com/mig-2g\.48gb\.gfx'`
      }
    ],
    configs: [
      { key: 'MIG_PROFILE', def: 'rtx6000-mixed-1x2g-2x1g-gfx', file: 'apply-pro6000-mig-safe.sh', effect: '可選 all-1g.24gb.gfx、all-2g.48gb.gfx 或 rtx6000-mixed-1x2g-2x1g-gfx。' },
      { key: '--in-place / --separate-cm', def: '--in-place', file: 'apply-pro6000-mig-safe.sh', effect: '預設原地更新既有 ConfigMap 免改 ClusterPolicy；需要獨立 ConfigMap 時才用 --separate-cm。' },
      { key: 'gpu-mig-1g-24gb-gfx / 2g-48gb-gfx', def: '未啟用（預設整卡）', file: 'k8s/components/', effect: '於使用者 kustomization.yaml 選擇對應的 +gfx MIG 切片配額。' },
      { key: 'node-pin-pro6000', def: '選配積木', file: 'k8s/components/node-pin-pro6000', effect: '多卡混部生產叢集必開，硬性鎖定 PRO 6000 並排除訓練卡。' }
    ],
    gotchas: [
      { symptom: '切卡被腳本 [ABORT] 攔截並提示有線上執行中的桌面 Pod', cause: '目標 PRO 6000 節點仍有 Running 的開發者 Pod，直接切 MIG 會重置 GPU 造成資料遺失。', fix: '請先用 ./deploy/manage-user.sh hibernate <user> 優雅休眠該節點上的開發者，切卡完成後再 wake。' },
      { symptom: 'nvidia-mig-manager 報 Profile 不支援 +gfx', cause: 'GPU 驅動版本低於 R570 或目標卡非 RTX PRO 6000 Blackwell。', fix: '確認驅動主版號為 R570+（preflight 項目 1 可檢視 DRIVER 欄位）。' }
    ]
  },

  {
    id: 'user-lifecycle-kustomize',
    num: '08',
    category: 'GPU 與維運',
    icon: 'sliders',
    color: 'var(--emerald)',
    title: '生產級零中斷使用者生命週期管理與 Kustomize 積木系統',
    subtitle: '單人獨立上線・24 字元強密碼自動生成與弱密碼攔截・一鍵休眠釋放 GPU（100% 保留 PVC）',
    audience: '叢集維運工程師（SRE / Admin）',
    overview:
      '多人開發平台最怕「為了新增或調整一位新人，整批 apply 意外重啟全體線上開發者的桌面」。Robot-Infra 將使用者層與基礎設施層徹底解耦：基礎設施用 Helm 管一次，日常使用者則由 manage-user.sh 搭配純 Kustomize 進行單人獨立建檔、強密碼保護、獨立上線與閒置休眠，並提供 12 個即插即用功能積木。',
    capabilities: [
      '單人零爆炸半徑部署：每位使用者擁有獨立目錄 k8s/users/<user>/ 與獨立 namePrefix（<user>-*），上線或升級單一使用者絕不干擾任何其他線上人員。',
      '自動化安全建檔（create）：自動檢查全體 patch.yaml 防止 UDP Mux 埠衝突，以 Python secrets 產生兩組獨立的 24 字元高強度密碼寫入 chmod 600 auth.env。',
      '弱密碼上線攔截（apply）：偵測到 auth.env 仍含 ChangeMe / TestPassword / 123456 時直接 ABORT，強制杜絕範例密碼流入生產環境。',
      '閒置休眠與瞬間喚醒（hibernate / wake）：下班或出差時一鍵縮容 Deployment 至 0 立即歸還稀缺的 GPU / MIG 切片，同時 100% 保留個人家目錄與 Podman 雙 PVC。'
    ],
    architectureFlow: [
      { stage: '1. 上線前總檢核', target: './deploy/manage-user.sh preflight', detail: '純唯讀檢查 GPU Operator、StorageClass、Ingress/TLS、PSA/OPA、Prometheus 與節點可分配資源' },
      { stage: '2. 建檔與防撞檢核', target: 'create <user> --udp-port 50003', detail: '驗證 DNS 名稱、掃描 UDP 埠唯一性、產生 24 字元隨機密碼與個人 kustomization.yaml / patch.yaml' },
      { stage: '3. 積木自由組合', target: 'k8s/components/* (12 個模組)', detail: '取消註解即可開關 MIG、純 CPU、Seccomp、AppArmor、監控、跨 Pod ROS、Isaac Sim 或 WebSockets' },
      { stage: '4. 單人上線與休眠', target: 'apply / hibernate / wake / status', detail: '僅針對單一使用者目錄執行 kubectl apply -k，或獨立縮放 <user>-selkies Deployment' }
    ],
    principles: [
      {
        heading: '為何 Deployment 強制採用 strategy.type: Recreate？',
        body: '每位開發者的個人 PVC（100Gi）與 Podman PVC（80Gi）為 ReadWriteOnce（RWO）區塊儲存，且每位使用者綁定單一 GPU / MIG 切片與專屬 UDP hostPort。若使用預設 RollingUpdate，新舊 Pod 同時存在會立即發生 RWO Multi-Attach 鎖死、GPU 配額不足或 hostPort 搶埠卡死。改採 Recreate 搭配 preStop 優雅停機，確保舊 Pod 乾淨釋放全部硬體與儲存鎖後，新 Pod 才瞬間接手。'
      },
      {
        heading: '12 個可插拔 Kustomize Components 疊加原理',
        body: 'k8s/base/ 僅保留最小通用基線（整卡 GPU、ClusterIP、Unconfined Seccomp）。所有進階能力皆封裝為獨立的 Kustomize Component（位於 k8s/components/）：例如 gpu-none 同時以 $patch: delete 移除 GPU 配額與 gpu.capability/rtx-gfx 標籤並注入 LIBGL_ALWAYS_SOFTWARE=1；monitoring 動態注入 :9108 Sidecar 容器與 Service 埠；smarter-device-tun 移除 /dev/net/tun hostPath 並改申報 Device Plugin 資源。所有積木互不汙染，可依個人需求任意混搭。'
      },
      {
        heading: 'Helm 零 Cluster-Scoped 嚴格隔離保證',
        body: '基礎設施層 charts/robotics-infra 設計為嚴格單一 Namespace 隔離：0 ClusterRole、0 ClusterRoleBinding、0 StorageClass、0 IngressClass、0 CRD，確保在受限的多租戶企業叢集中絕不越權影響其他部門。可隨時以 ./deploy/verify-helm-namespace-scope.sh 進行自動化稽核。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：新增一位開發者（自動生成強密碼與防撞檢查）',
        explain: '一行指令建立完整目錄、隨機強密碼與對應 MIG / PRO 6000 積木設定，不影響任何線上成員。',
        lang: 'bash',
        code: `# 建立新開發者 bob（分配唯一 UDP 埠 50003、1g.24gb+gfx MIG 與 PRO 6000 鎖定）
./deploy/manage-user.sh create bob --flavor selkies --udp-port 50003 --mig 1g --pin-pro6000
# 若需完整 VirtualGL/EGL KDE 桌面：
# ./deploy/manage-user.sh create bob --flavor egl --udp-port 50003 --mig 1g --pin-pro6000

# 檢視產生的隨機帳密（限管理員留存交付，切勿推上公開 Git）
cat k8s/users/bob/auth.env`
      },
      {
        stepTitle: '步驟 2：Dry-Run 預覽渲染結果並單獨上線',
        explain: '先檢視最終產出的 K8s YAML，確認後單獨套用 bob，其他開發者 100% 零中斷。',
        lang: 'bash',
        code: `# 1. 乾跑預覽渲染後的完整 YAML
./deploy/manage-user.sh apply bob --dry-run | head -n 60

# 2. 單獨上線 bob（內建弱密碼檢查，測試環境若使用範例密碼可加 --allow-demo-password）
./deploy/manage-user.sh apply bob

# 3. 檢視全體開發者 Deployment / Pod / PVC 總覽
./deploy/manage-user.sh status`
      },
      {
        stepTitle: '步驟 3：閒置休眠釋放 GPU 與工作時喚醒',
        explain: '休眠後 GPU / MIG 切片立即歸還給其他成員使用，個人程式碼與 Podman 映像 100% 留存於 PVC。',
        lang: 'bash',
        code: `# 休眠（縮容至 0，立即釋放 GPU 並完整保留雙 PVC）
./deploy/manage-user.sh hibernate bob

# 喚醒（恢復至 1 副本，約 15 秒即可重新開啟桌面與 SSH）
./deploy/manage-user.sh wake bob`
      }
    ],
    configs: [
      { key: 'k8s/users/<user>/auth.env', def: 'chmod 600 隨機密鑰', file: 'Secret Generator', effect: '產生 <user>-selkies-auth Secret（WEB_PASSWORD、LINUX_PASSWORD、可選 SSH_AUTHORIZED_KEYS）。' },
      { key: 'k8s/users/<user>/patch.yaml', def: '獨立映像釘選與環境覆寫', file: 'Kustomize Patch', effect: '控制個人登入帳號、UDP Mux 埠、映像檔版本標籤與 CPU/RAM 配額。' },
      { key: 'k8s/components/monitoring', def: '預設關閉', file: 'Kustomize Component', effect: '啟用 Selkies /api/metrics 並附加 0 GPU 的 :9108 Prometheus Sidecar。' },
      { key: 'k8s/components/smarter-device-tun', def: '預設關閉', file: 'Kustomize Component', effect: '移除 /dev/net/tun hostPath，改申請 smarter-devices/net_tun 通過 OPA Gatekeeper。' }
    ],
    gotchas: [
      { symptom: '執行 kubectl apply -k k8s/users 造成多人同時重啟斷線', cause: '批次目錄包含全部使用者，改動共用 base 會一次套用到所有人。', fix: '生產環境請永遠使用 ./deploy/manage-user.sh apply <user> 執行單人獨立變更。' },
      { symptom: 'manage-user.sh apply 被 [ABORT] 拒絕並顯示範例弱密碼警告', cause: 'auth.env 仍保留 ChangeMe 或 TestPassword 範例字串。', fix: '替換為高強度隨機密碼；僅本機測試可暫時加上 --allow-demo-password。' }
    ]
  },

  {
    id: 'monitoring-prometheus-grafana',
    num: '09',
    category: '監控與資安',
    icon: 'activity',
    color: 'var(--indigo)',
    title: '零依賴全棧監控（Prometheus Sidecar :9108 + 22 面板離線 Grafana）',
    subtitle: '免改映像・無密碼外洩橋接・自動清洗高基數指標防止 TSDB 爆炸・12 條實戰告警規則',
    audience: '維運工程師（SRE）· 平台管理者',
    overview:
      '傳統 K8s 的 cAdvisor 與 NVIDIA DCGM 只能看到 CPU/記憶體/GPU 佔用，完全無法掌握「開發者遠端桌面是否卡頓掉幀、WebRTC RTT 延遲多高、/dev/shm 是否快被 ROS 2 點雲寫爆、sshd/zenoh-ws 埠是否存活」。Robot-Infra 內建純 Python 標準庫打造的 :9108 Sidecar Exporter，直接銜接生產 kube-prometheus-stack 與 100% 離線 Grafana Dashboard。',
    capabilities: [
      '零額外依賴與零新映像：robot_metrics_exporter.py 僅使用 Python 3 標準函式庫，直接複用主映像跑成 Read-Only、0 GPU 的 Sidecar 容器，不增加任何離線搬運與 CVE 負擔。',
      '無密碼外洩認證橋接：Sidecar 透過 Pod 內本機迴路 127.0.0.1:8080/api/metrics 代為送出 Basic Auth，Prometheus 端完全無須持有任何使用者的密碼 Secret。',
      '自動清洗高基數指標：主動丟棄 Selkies 原始高基數的 webrtc_statistics_info（避免把動態數值塞進 Label 撐爆 Prometheus TSDB），改以正則萃取出乾淨的數值型 Gauge。',
      '內建 12 條實戰告警規則與 22 面板離線 Grafana Dashboard（支援 K8s ConfigMap 自動掛載與無 K8s 本機 Docker Compose 一鍵體驗）。'
    ],
    architectureFlow: [
      { stage: '1. 內部資料採集', target: '127.0.0.1:8080/api/metrics & statvfs', detail: 'Sidecar 每輪抓取 Selkies 內部指標、探測 5 大核心埠存活，並以唯讀 statvfs 讀取 /dev/shm 與雙 PVC 使用率' },
      { stage: '2. 清洗與轉換', target: 'robot_metrics_exporter.py (:9108)', detail: '過濾高基數 webrtc_statistics_info 與 GC 雜訊，輸出乾淨 selkies_webrtc_rtt_ms / jitter / frames_dropped 等數值 Gauge' },
      { stage: '3. 內部安全抓取', target: 'Prometheus ServiceMonitor → :9108/metrics', detail: 'NetworkPolicy 僅放行 monitoring Namespace 抓取 9108 埠，絕不經由 Ingress 對外暴露' },
      { stage: '4. 視覺化與告警', target: 'Grafana (22 面板) + PrometheusRule (12 條)', detail: '依 user 標籤分人檢視 FPS、延遲、SHM/PVC 容量、Podman 容器數與 Zenoh Hub 健康狀態' }
    ],
    principles: [
      {
        heading: '如何防止 Prometheus TSDB 基數爆炸（Cardinality Explosion）？',
        body: 'Selkies 內建的 webrtc_statistics_info 會將即時變動的 RTT、位元率與封包計數以 Prometheus Label 形式輸出，每次抓取都會在 TSDB 建立全新的 Time Series，多人上線數小時就會耗盡 Prometheus 記憶體。robot_metrics_exporter.py 的 _filter_selkies_exposition() 與 _parse_webrtc_stats_info() 會直接丟棄該 Info 指標，改從字串中解析出 8 項純數值 Gauge（selkies_webrtc_rtt_ms、selkies_webrtc_jitter_ms、selkies_webrtc_packets_lost、selkies_webrtc_frames_dropped、selkies_webrtc_client_fps 等），並統一注入 user="<username>" 標籤，使資料量維持恆定低水位。'
      },
      {
        heading: '單一腳本雙模式（selkies / zenoh-hub）設計',
        body: '透過 EXPORTER_MODE 環境變數切換：在使用者 Pod 內為 selkies 模式，監控 5 埠（8080/2222/2223/7448/7447）、Selkies 串流指標、/dev/shm、個人 PVC、Podman PVC 與 Rootless 容器數；在共用 Zenoh Hub Pod 內切換為 zenoh-hub 模式，專注監控 7447/7448 存活與活躍連線數。本機 Docker Compose 測試時可額外開啟 ENABLE_LOCAL_HOST_METRICS=true 補齊無 cAdvisor/DCGM 時的本機指標。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：K8s 生產環境對接既有 kube-prometheus-stack',
        explain: '於 Helm 基礎設施開啟 ServiceMonitor、PrometheusRule 與 Grafana Dashboard 自動探索 ConfigMap，並在使用者端掛載 components/monitoring。',
        lang: 'bash',
        code: `# 1. 透過 Helm 啟用監控物件（若 Prometheus 有指定 release 標籤，請一併設定額外 labels）
helm upgrade --install robotics-infra ./charts/robotics-infra -n robotics \
  --set monitoring.exporterConfigMap.enabled=true \
  --set monitoring.serviceMonitor.enabled=true \
  --set monitoring.prometheusRule.enabled=true \
  --set monitoring.grafanaDashboard.enabled=true

# 2. 在使用者 k8s/users/<user>/kustomization.yaml 取消註解：
#    - ../../components/monitoring
# 再單獨套用：
./deploy/manage-user.sh apply dio`
      },
      {
        stepTitle: '步驟 2：直接於叢集內檢視清洗後的 :9108/metrics 指標',
        explain: '確認 Sidecar 已正常回報所有自訂數值指標與服務存活狀態。',
        lang: 'bash',
        code: `# 直接向使用者 Pod 的內部 :9108 Sidecar 查詢指標
kubectl -n robotics exec deploy/dio-selkies -c metrics-exporter -- \
  python3 -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:9108/metrics').read().decode())" \
  | grep -E '^(selkies_webrtc_|robot_service_up|robot_storage_|robot_podman_)'`
      },
      {
        stepTitle: '步驟 3：無 K8s 測試機一鍵啟動完整監控展示棧',
        explain: '使用專案內建的 monitoring/docker-compose.yml，一鍵拉起 Selkies + Exporter + Prometheus + 預載 22 面板的離線 Grafana。',
        lang: 'bash',
        code: `cd monitoring
docker compose up -d

# 開啟瀏覽器驗證：
# - Selkies 桌面：http://localhost:8080
# - Exporter 原始指標：http://localhost:9108/metrics
# - Prometheus：http://localhost:9090
# - Grafana（自動載入 Robot-Infra Dashboard）：http://localhost:3001`
      }
    ],
    configs: [
      { key: 'EXPORTER_MODE', def: 'selkies', file: 'robot_metrics_exporter.py', effect: '可選 selkies（使用者 Pod）或 zenoh-hub（共用 Hub Pod）。' },
      { key: 'EXPORTER_PORT', def: '9108', file: 'robot_metrics_exporter.py', effect: '內部 Prometheus 抓取埠，絕不掛入對外 Ingress。' },
      { key: 'monitoring.serviceMonitor.enabled', def: 'false', file: 'charts/robotics-infra/values.yaml', effect: '生產環境已裝 kube-prometheus-stack 時設為 true 自動探索抓取。' },
      { key: 'networkPolicy.allowMonitoringScrape', def: 'true', file: 'charts/robotics-infra/values.yaml', effect: '允許 monitoring Namespace 的 Prometheus 存取 :9108 埠。' }
    ],
    gotchas: [
      { symptom: 'Prometheus Targets 看不到 robotics Namespace 的 ServiceMonitor', cause: '企業既有的 kube-prometheus-stack 設有 serviceMonitorSelector（例如 release: kube-prometheus-stack）。', fix: '先執行 ./deploy/manage-user.sh preflight 查看項目 [5/6] 的 SM_SELECTOR，並於 Helm values 補上對應標籤。' },
      { symptom: 'selkies_webrtc_rtt_ms 尚無數值', cause: '該使用者目前沒有開啟瀏覽器 WebRTC 工作階段（WebSockets 模式不產生 WebRTC 統計）。', fix: '屬於正常行為；待使用者以 WebRTC 連線桌面後即自動上報。' }
    ]
  },

  {
    id: 'security-init-chain',
    num: '10',
    category: '監控與資安',
    icon: 'shield-check',
    color: 'var(--rose)',
    title: '縱深防禦安全基線與容器初始化鏈（Seccomp / AppArmor / NetworkPolicy / init-perms）',
    subtitle: '免 privileged・封鎖 45 高危 Syscall・阻斷橫向移動與 Metadata IP・Trivy CVE 清零',
    audience: '資安工程師 · 維運工程師',
    overview:
      '機器人開發環境同時需要圖形介面、SSH、容器內建置容器（Podman）與 ROS 2 通訊，極易在安全性上被迫妥協。Robot-Infra 採用 6 層縱深防禦（Defense-in-Depth），在完全不開啟 privileged: true 的前提下，精準控制 Linux Capabilities、Syscall、AppArmor、網路微隔離與映像漏洞，並透過 init-perms.sh 確保非特權啟動的可靠性。',
    capabilities: [
      '最小能力集（Least Privilege）：cap-drop ALL 後僅精準保留 6 項必要 Linux Capability（SETUID、SETGID、CHOWN、FOWNER、DAC_OVERRIDE、AUDIT_WRITE）。',
      '客製 Seccomp Profile（podman-rootless-seccomp.json）：封鎖 45 個高危系統呼叫（如 bpf、kexec_load、ptrace、keyctl、add_key、unshare 以外危險呼叫），同時放行 Rootless Podman 所需的 UserNS 操作。',
      '無 hostPath 滿足 OPA Gatekeeper：透過 components/smarter-device-tun 取代 /dev/net/tun hostPath 掛載，符合嚴格企業 PSA / OPA 規範。',
      '租戶網路微隔離（NetworkPolicy）：阻斷使用者 Pod 彼此橫向直連、永久封鎖雲端 Metadata IP（169.254.169.254/32），同時顯式放行 Ingress 回連解決 Calico/Cilium DNAT 盲區。',
      'Trivy HIGH / CRITICAL CVE 歸零：建置期自動移除無用的 ipp-usb、nginx、apache2-utils，並升級全系統套件、yq v4.54.3、pillow>=13.0.0 與 msgpack>=1.2.4。'
    ],
    architectureFlow: [
      { stage: '1. 映像供應鏈防護', target: 'Dockerfile Step 5 + SHA256 校驗', detail: '驗證官方 Selkies SHA256SUMS，清除 86+ 項遺留元件 CVE 並鎖定 USER ubuntu 執行身分' },
      { stage: '2. 節點核心層限制', target: 'Seccomp (Localhost) + AppArmor + 6 Caps', detail: '封鎖 45 高危 Syscall；Ubuntu 24.04 搭配 AppArmor 放行 UserNS 兼顧安全與 Rootless Podman' },
      { stage: '3. 容器啟動初始化', target: 'init-perms.sh (priority=1, oneshot)', detail: '修正 Kubelet 第二 PVC 中繼目錄 .local 權限、設定 /tmp/.X11-unix (1777)、同步 PASSWD 並匯出非機密環境' },
      { stage: '4. 網路與配額邊界', target: 'NetworkPolicy + LimitRange + Ephemeral Quota', detail: '阻斷跨 Pod 橫向掃描與 169.254.169.254，限制單容器最大資源與 12Gi 暫存碟防寫爆節點' }
    ],
    principles: [
      {
        heading: '為何 init-perms.sh 是解決 K8s 雙 PVC 掛載權限衝突的關鍵？',
        body: '當 Kubelet 在已掛載 /home/ubuntu（第一 PVC）之下，再將第二顆 Podman PVC 掛載到深層路徑 /home/ubuntu/.local/share/containers 時，若中繼目錄 .local 或 .local/share 尚不存在，Kubelet 會以 root:root (UID 0) 自動建立這些資料夾，導致 UID 1000 的 ubuntu 帳號無法寫入桌面設定、Python pip --user 或 Podman 儲存區。v5 的 init-perms.sh 在 supervisord priority=1 優先執行，逐一檢查 7 個關鍵路徑與 XDG_RUNTIME_DIR，若擁有者非 UID 1000 立即以 sudo-root 修正為 ubuntu:ubuntu，徹底杜絕桌面黑屏與 Podman 權限錯誤。'
      },
      {
        heading: 'NetworkPolicy 解決 Calico / Cilium Ingress DNAT 盲區原理',
        body: '若僅在 Egress 規則中將整個 Pod CIDR（如 10.244.0.0/16）列入 except 以阻斷跨 Pod 橫向互連，當使用者在 Pod 內執行 ros-bridge connect wss://alice.selkies.local/zenoh 時，流量連到 Ingress Service IP 後會被 kube-proxy DNAT 成 Ingress-NGINX 的 Pod IP（同樣落在 Pod CIDR 內）而慘遭誤殺。charts/robotics-infra 的 networkpolicy.yaml 顯式加入 allowEgressToIngress 規則，精準放行至 ingress-nginx Namespace 的 80/443 埠，同時持續阻斷所有其他使用者 Pod 橫向連線。'
      },
      {
        heading: '單容器防爆碟與防搶資源（LimitRange + ephemeral-storage）',
        body: '除 Namespace 層級的 LimitRange（上限 32C / 128Gi）外，Deployment 基底為每個開發者容器設定 ephemeral-storage requests 2Gi / limits 12Gi，並將所有 supervisord 服務（desktop、selkies、sshd、ssh-ws、zenoh-ws）與 ros-bridge 日誌強制設定 10MB × 2 輪替上限，防止失控的 ROS 2 錯誤日誌寫爆節點根磁碟引發全節點 DiskPressure 驅逐。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：分發客製 Seccomp Profile 至所有 RTX PRO 6000 節點',
        explain: '啟用 components/seccomp-podman-localhost 前，須先將 JSON 檔複製到目標節點的 kubelet seccomp 目錄。',
        lang: 'bash',
        code: `# 在每台 RTX PRO 6000 Worker Node 上執行：
sudo mkdir -p /var/lib/kubelet/seccomp/profiles
sudo cp charts/robotics-infra/files/podman-rootless-seccomp.json \
  /var/lib/kubelet/seccomp/profiles/podman-rootless.json
sudo chmod 0644 /var/lib/kubelet/seccomp/profiles/podman-rootless.json`
      },
      {
        stepTitle: '步驟 2：啟用多租戶 NetworkPolicy 與稽核 Helm Namespace 隔離',
        explain: '於 Calico / Cilium 叢集開啟 NetworkPolicy，並使用內建稽核腳本確認 Helm Chart 零 Cluster-Scoped 資源。',
        lang: 'bash',
        code: `# 1. 稽核 Helm Chart 100% 單一 Namespace 隔離（預期輸出 PASS 且 0 Cluster-Scoped）
./deploy/verify-helm-namespace-scope.sh

# 2. 開啟生產租戶 NetworkPolicy（依實際叢集修改 podCidr 與 clientCidrs）
helm upgrade --install robotics-infra ./charts/robotics-infra -n robotics \
  --set networkPolicy.enabled=true \
  --set networkPolicy.podCidr="10.244.0.0/16"`
      },
      {
        stepTitle: '步驟 3：容器內驗證非 Root 身分、Seccomp 與目錄權限',
        explain: '快速確認執行中 Pod 的 UID、Linux Capabilities、Seccomp 模式與關鍵目錄擁有者是否符合安全基線。',
        lang: 'bash',
        code: `# 檢查 UID、Seccomp 狀態 (2 = Filter 模式) 與生效 Capabilities
id
grep -E '^(Seccomp|CapEff|CapPrm):' /proc/self/status

# 確認關鍵 PVC 目錄均由 ubuntu (1000) 擁有
ls -ld /home/ubuntu /home/ubuntu/.local /home/ubuntu/.local/share/containers /tmp/runtime-ubuntu`
      }
    ],
    configs: [
      { key: 'podman-rootless-seccomp.json', def: '封鎖 45 高危 syscall', file: 'charts/robotics-infra/files/', effect: '搭配 components/seccomp-podman-localhost 啟用，兼顧資安與 Rootless Podman。' },
      { key: 'networkPolicy.enabled', def: 'false（多租戶建議 true）', file: 'charts/robotics-infra/values.yaml', effect: '啟用 Pod 層級 Ingress/Egress 微隔離，阻斷跨使用者橫向連線與 Metadata IP。' },
      { key: 'limitRange.enabled', def: 'true', file: 'charts/robotics-infra/values.yaml', effect: '限制單容器最高 32C / 128Gi，防止誤填超額資源。' },
      { key: 'ephemeral-storage', def: '2Gi req / 12Gi limit', file: 'k8s/base/deployment.yaml', effect: '防止容器內暫存檔或失控日誌寫爆 Worker Node 磁碟。' }
    ],
    gotchas: [
      { symptom: '啟用 seccomp-podman-localhost 後 Pod 卡在 CreateContainerError', cause: '目標節點尚未放置 /var/lib/kubelet/seccomp/profiles/podman-rootless.json。', fix: '先將 JSON 檔分發至所有 PRO 6000 節點後再重新建立 Pod。' },
      { symptom: '啟用 NetworkPolicy 後 ros-bridge 連不上外部 Ingress 或私有 Registry', cause: 'podCidr 或 allowedEgressCidrs 未對應實際企業網段。', fix: '於 Helm values 確認 networkPolicy.podCidr 與 allowedEgressCidrs 包含私有 Harbor / Git / 辦公網段。' }
    ]
  },

  {
    id: 'image-compat-verification',
    num: '11',
    category: '驗證與測試',
    icon: 'flask-conical',
    color: 'var(--emerald)',
    title: '多版本映像檔兩階段驗證方法與底層概念（:egl vs :selkies）',
    subtitle: '等價 K8s 本機沙盒 7 項煙霧測試・Helm 契約對齊・Podman 三層核心鎖・BuildKit / SSH 環境防呆',
    audience: '平台維運工程師 · 映像建置維護者 · QA',
    overview:
      '當平台維護多個桌面基礎映像變體（例如基於 NVIDIA EGL Desktop + nginx 的 fritingo/robot-infra:egl，與基於乾淨 Ubuntu 24.04 + Selkies 2.3.0 (Rust) 的 fritingo/robot-infra:selkies）時，在推上 Kubernetes 叢集前必須先通過「兩階段相容性驗證」：階段一於本機刻意以等價 K8s 安全限縮與空白 PVC 執行 7 項煙霧測試，提早暴露權限、/proc 掛載、建置產物與 SSH 環境問題；階段二再驗證 Helm 模板變數、健康探針與 Ingress 端對端路由。',
    capabilities: [
      '映像介面契約核對：逐一確認 8080 串流、Basic Auth 變數（BASIC_AUTH_* vs SELKIES_BASIC_AUTH_*）、2222 / 2223 / 7448 埠號與 GPU Vulkan/OpenGL 渲染路徑。',
      '等價 K8s 安全沙盒復現：本機 docker run 主動套用 --cap-drop=ALL、6 項必要 Capability、客製 Seccomp Profile、AppArmor / systempaths 與空白 /home/ubuntu 掛載，避免「本機特權能跑、上 K8s 就爆」。',
      '系統化 7 項本機煙霧測試：涵蓋啟動穩定性、supervisord 與 4 埠監聽、8080 認證與鍵盤 xev 無卡鍵、GPU/VirtualGL、非互動式 SSH 與 WebSocket 2223、ROS 2 Jazzy + Zenoh 7448、Rootless Podman 與 mig-podman。',
      '底層因果鏈整理：釐清 Rootless Podman 三層核心鎖、Legacy Docker Builder 吞掉 heredoc 產出 0-byte 檔，以及非互動式 SSH 跳過 /etc/bash.bashrc 的完整原理與永久防呆。',
      '精準區分正常現象與真故障：明確紀錄 vglrun glxinfo -B、zenohd STOPPED 與 no subuid ranges found 等預期行為，避免驗證人員誤判。'
    ],
    architectureFlow: [
      { stage: '1. 建置與契約檢查', target: 'DOCKER_BUILDKIT=1 + 介面矩陣', detail: '確認 docker-buildx 已啟用且關鍵腳本非 0 bytes，核對 :egl 與 :selkies 的認證變數與埠號契約' },
      { stage: '2. 階段一：本機等價 K8s 沙盒', target: '空白 PVC + 6 Caps + Seccomp（7 項測試）', detail: '逐項驗證 supervisord、8080/2222/2223/7448、xev 鍵盤、Vulkan/VirtualGL、SSH/WS、ROS 2/Zenoh 與 Podman' },
      { stage: '3. 階段二：Helm 與 K8s 銜接', target: 'helm template + Probe + securityContext', detail: '補齊 :egl 的 BASIC_AUTH_* 映射、對齊 AppArmor/procMount，並檢查 tcpSocket/httpGet 探針不撞 401' },
      { stage: '4. Ingress 端對端驗收', target: 'HTTPS /・/ssh・/zenoh + Isaac Sim / ros-bridge', detail: '驗證經 Ingress-NGINX 的桌面串流、WebSocket SSH、授權跨 Pod 橋接與 3D 模擬器啟動' }
    ],
    principles: [
      {
        heading: '概念一：:egl 與 :selkies 的介面契約差異（Basic Auth、埠號隔離與 OpenGL/Vulkan 路徑）',
        body: '兩個映像在 2222 (sshd)、2223 (ssh-ws)、7448 (zenoh-ws) 與 /api/health (免認證 200) 完全對齊，但有三個架構差異由 Helm charts/selkies-user v1.2.0 的 selkies.flavor: "auto" 自動橋接：(1) 8080 入口與 Basic Auth：:selkies 由 /usr/bin/selkies 直接監聽 8080 並讀取 SELKIES_BASIC_AUTH_*；:egl 則預設隔離 NGINX_PORT=8080（讀取 BASIC_AUTH_*，對 / 維持 401、對 /health 與 /api/health 免認證回 200）與內部 SELKIES_PORT=8081（SELKIES_METRICS_HTTP_PORT=9081），並透過 scripts/patch-egl-entrypoint.py 支援 SELKIES_DISABLE_INTERNAL_TURN=true 與無 GPU 自動降級 x264enc。(2) 鍵盤輸入：若 v5 出現 keyup 卡鍵（按一下無限重複），可透過 --flavor egl 切換至原生 KDE + selkies-gstreamer 徹底解決。(3) Vulkan 與 OpenGL 路徑：:selkies 基於乾淨 ubuntu:24.04，必須內建 NVIDIA Vulkan/EGL ICD（nvidia_icd.json、10_nvidia.json、nvidia_layers.json）與 selkies-*/Xauthority 自動偵測，Isaac Sim 6.2 才能枚舉 RTX GPU；:egl 的 OpenGL 加速則於 :20 經由 vglrun（VirtualGL）轉發至 NVIDIA。'
      },
      {
        heading: '概念二：Rootless Podman 巢狀執行的「三層核心鎖」因果鏈',
        body: '在容器內執行非特權 Rootless Podman 會依序撞上三層 Linux 核心安全限制，必須看懂因果順序才能正確解鎖：\n【第一層鎖・AppArmor 阻擋 MS_BIND】Ubuntu 24.04 預設套用 docker-default AppArmor Profile，即使 Seccomp 已放行 mount，仍會在掛載 overlay 時報 mount .../overlay, flags: 0x1000: permission denied（0x1000 即 Linux MS_BIND）。解法是加上 --security-opt apparmor=unconfined（K8s 對應 securityContext.appArmorProfile.type: Unconfined）。\n【第二層鎖・/proc 子掛載阻擋新建 procfs】Linux 核心規定只要 /proc 底下存在任何子掛載，非特權 UserNS 就禁止執行 mount proc。就算透過 --security-opt systempaths=unconfined（K8s 對應 procMount: Unmasked）移除預設 masked paths，只要容器掛載了 GPU（--gpus all），NVIDIA Container Toolkit 仍會掛入 /proc/driver/nvidia (tmpfs) 與 /proc/driver/nvidia/gpus/...，導致 Podman 仍報 crun: mount \'proc\' to \'proc\': Operation not permitted。\n【第三層鎖・--pid=host 與 cgroups=disabled 互斥】若直接對 podman run 加 --pid=host，因 config/containers.conf 設為 cgroups = "disabled"，Podman 會強制要求私有 PID Namespace 以回收孤兒行程，直接拒絕並報 containers not creating Cgroups must create a private PID namespace: invalid argument。\n【兩條正確解方】解方 A（保留 cgroups="disabled" 與私有 PID NS）：改用 -v /proc:/proc 以 bind-mount 掛入外層 /proc（或寫入 containers.conf 的 volumes = ["/proc:/proc"]），既繞過新建 procfs 又不碰觸 Cgroups 衝突（切勿在 cgroups="disabled" 時設 pidns="host"）。解方 B（mig-podman 採用的自動偵測模式）：同時指定 --pid=host --cgroups=no-conmon。'
      },
      {
        heading: '概念三：Legacy Docker Builder 靜默吞掉 Heredoc 導致 0-byte 檔案（已實體檔案化根治）',
        body: 'Ubuntu 24.04 透過 apt 安裝的 docker.io 預設不含 docker-buildx，執行 docker build 時會自動退回舊版 legacy builder（DOCKER_BUILDKIT=0）。Legacy builder 不支援 BuildKit heredoc 語法，遇到 Dockerfile 的 RUN cat <<\'EOF\' > /etc/profile.d/99-robotics-env.sh 時不會報語法錯，卻直接寫出 0 bytes 空檔，進而造成容器內找不到 ros2 指令。目前專案已將 /etc/profile.d/99-robotics-env.sh 與非 Root supervisord.conf 抽離為實體檔案（config/99-robotics-env.sh、supervisor/supervisord-nonroot.conf），並以 scripts/patch-supervisord.py 與 scripts/patch-egl-entrypoint.py 取代 Dockerfile 內建 heredoc；建置時仍建議安裝 docker-buildx 並帶 DOCKER_BUILDKIT=1。'
      },
      {
        heading: '概念四：非互動式 SSH、inotify 耗盡與 Isaac Sim 6.2 Vulkan ICD 缺失根因',
        body: '除了非互動式 SSH 遺失環境變數（透過 _ROBOTICS_ENV_LOADED + BASH_ENV=/etc/profile.d/99-robotics-env.sh + /etc/environment 雙寫根治）外，實測另揭露兩個多租戶與模擬關鍵根因：(1) 多租戶節點 fs.inotify.max_user_instances 耗盡時，Selkies 內建 watchdog.observers 會拋 OSError: [Errno 24] inotify instance limit reached 導致桌面閃退；現已於 docker/Dockerfile.selkies 修補為自動回退 PollingObserver，並於 supervisor/supervisord-nonroot.conf 補齊 supervisor.rpcinterface_factory。(2) 乾淨 ubuntu:24.04 的 :selkies 雖有 nvidia-smi，但若缺少 /etc/vulkan/icd.d/nvidia_icd.json、/usr/share/glvnd/egl_vendor.d/10_nvidia.json 與 /etc/vulkan/implicit_layer.d/nvidia_layers.json，Isaac Sim 6.2 會報 Driver Version: 0.00 與 [omni.rtx] No device could be created；補齊 3 個 ICD 檔並讓 XAUTHORITY 自動偵測 ${XDG_RUNTIME_DIR}/selkies-*/Xauthority 後（完全不改 Isaac Sim 本體），RTX Viewport 即正常啟動。'
      },
      {
        heading: '概念五：辨識三個「正常現象（非錯誤）」避免測試誤判',
        body: '實測中常有三個容易被誤認為故障的正常現象：(1) 在 :egl 的 DISPLAY=:20 直接執行 glxinfo -B 看到 Mesa / llvmpipe：因為 :egl 的 OpenGL 加速需透過 VirtualGL 轉發，請改以 DISPLAY=:20 vglrun glxinfo -B 驗證 NVIDIA renderer；(2) supervisorctl status 顯示 zenohd STOPPED：因為 supervisor/zenohd.conf 刻意設為 autostart=false，由使用者執行 ros-bridge 時按需啟動；(3) podman info 印出 WARN[0000] "/" is not a shared mount 或 no subuid ranges found：前者為容器內掛載傳播預期提示，後者為刻意採用的 Single-UID Rootless Podman 模式（無需亦不建議回填 /etc/subuid）。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '階段一（1/3）：以「等價 K8s 安全參數 + 空白 PVC」啟動待測映像',
        explain: '切換 TAG=egl 或 TAG=selkies 即可對兩版映像執行完全一致的沙盒驗證；刻意掛載空目錄模擬 K8s 首次掛載空白 PVC。',
        lang: 'bash',
        code: `# 0. 建置期防呆（若自行重編映像，務必啟用 BuildKit）
# sudo apt-get install -y docker-buildx
# DOCKER_BUILDKIT=1 docker build -f docker/Dockerfile.egl -t fritingo/robot-infra:egl .
# DOCKER_BUILDKIT=1 docker build -f docker/Dockerfile.selkies -t fritingo/robot-infra:selkies .

TAG=egl   # 換成 selkies 即可對另一版本執行完全相同的測試
mkdir -p /tmp/test-pvc-\${TAG}

docker run -d --name verify-\${TAG} --gpus all --shm-size=4g \\
  -p 18080:8080 -p 12222:2222 -p 12223:2223 -p 17448:7448 \\
  -v /tmp/test-pvc-\${TAG}:/home/ubuntu \\
  -e PASSWD=testpass \\
  -e BASIC_AUTH_USER=dio -e BASIC_AUTH_PASSWORD=testpass \\
  -e SELKIES_BASIC_AUTH_USER=dio -e SELKIES_BASIC_AUTH_PASSWORD=testpass \\
  -e SELKIES_DISABLE_INTERNAL_TURN=true \\
  -e ZENOH_WS_AUTH_USER=ros-hub -e ZENOH_WS_AUTH_PASSWORD=testzenoh \\
  -e ROS_DOMAIN_ID=0 -e RMW_IMPLEMENTATION=rmw_zenoh_cpp \\
  --cap-drop=ALL \\
  --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \\
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \\
  --security-opt seccomp=$(pwd)/charts/robotics-infra/files/podman-rootless-seccomp.json \\
  --security-opt apparmor=unconfined \\
  --security-opt systempaths=unconfined \\
  --device /dev/net/tun --device /dev/fuse \\
  fritingo/robot-infra:\${TAG}

# 測試 1：等待 15 秒確認容器穩定 Up（未 CrashLoop）
sleep 15 && docker ps --filter name=verify-\${TAG}`
      },
      {
        stepTitle: '階段一（2/3）：驗證 supervisord、4 埠監聽、8080 認證/健康檢查與 GPU / 鍵盤',
        explain: '確認 init-perms 正常結束、/api/health 免認證回 200、/ 無帳密回 401 / 帶帳密回 200，並以 Vulkan + VirtualGL 驗證 GPU。',
        lang: 'bash',
        code: `# 測試 2：supervisord 狀態（init-perms EXITED、核心服務 RUNNING、zenohd STOPPED 屬正常）與埠號檢查
docker exec verify-\${TAG} supervisorctl status
docker exec verify-\${TAG} ss -tlnp | grep -E ':(8080|8081|9081|2222|2223|7448)\\b'

# 測試 3：8080 健康檢查與 Basic Auth（/api/health=200、/ 無帳密=401、帶帳密=200）
curl -s -o /dev/null -w "/api/health=%{http_code}\\n" http://127.0.0.1:18080/api/health
curl -s -o /dev/null -w "/ no-auth=%{http_code}\\n" http://127.0.0.1:18080/
curl -s -o /dev/null -w "/ with-auth=%{http_code}\\n" -u dio:testpass http://127.0.0.1:18080/
# 另於瀏覽器開啟 http://127.0.0.1:18080/，在桌面終端執行：
# DISPLAY=:20 xev -event keyboard   # 確認每個按鍵皆為成對 KeyPress + KeyRelease、無重複卡鍵

# 測試 4：GPU 與顯示環境（確認 Vulkan ICD 列出實體 RTX，:egl OpenGL 經 vglrun）
docker exec verify-\${TAG} nvidia-smi --query-gpu=name,driver_version --format=csv
docker exec verify-\${TAG} bash -lc 'vulkaninfo --summary 2>/dev/null | grep -E "deviceName|driverName" | head -n 6'
docker exec verify-\${TAG} bash -lc 'DISPLAY=:20 vglrun glxinfo -B 2>/dev/null | grep -E "OpenGL vendor|OpenGL renderer"'`
      },
      {
        stepTitle: '階段一（3/3）：驗證非互動式 SSH/WS、ROS 2 Jazzy、Zenoh 401 與 Rootless Podman',
        explain: '確認空白 PVC 下非互動式 SSH 仍能載入 ROS_DISTRO / DISPLAY，且 Rootless Podman 以 -v /proc:/proc 通過巢狀測試。',
        lang: 'bash',
        code: `# 測試 5：非 Root OpenSSH (2222) + 非互動式環境載入 + WebSocket SSH (2223)
sshpass -p testpass ssh -o StrictHostKeyChecking=no -p 12222 ubuntu@127.0.0.1 \\
  'id && echo "ROS=$ROS_DISTRO RMW=$RMW_IMPLEMENTATION DISPLAY=$DISPLAY" && which ros2'
sshpass -p testpass ssh -o StrictHostKeyChecking=no \\
  -o ProxyCommand="websocat -b ws://127.0.0.1:12223/" ubuntu@localhost 'echo WS_SSH_OK'

# 測試 6：ROS 2 Jazzy 本機通訊 + 7448 Zenoh Auth Proxy (401) + 橋接工具
docker exec verify-\${TAG} bash -lc '
  (ros2 topic pub -r 2 --times 8 /verify_ping std_msgs/msg/String "{data: ok}" >/dev/null 2>&1 &)
  timeout 6 ros2 topic echo /verify_ping --once
'
curl -s -o /dev/null -w "zenoh-no-auth=%{http_code}\\n" http://127.0.0.1:17448/
docker exec verify-\${TAG} which ros-bridge zenohd

# 測試 7：Rootless Podman（搭配 -v /proc:/proc 繞過 NVIDIA /proc/driver/nvidia 子掛載鎖）與 mig-podman
docker exec verify-\${TAG} podman info --format '{{.Store.GraphDriverName}} / {{.Host.Security.Rootless}}'
docker exec verify-\${TAG} podman run --rm -v /proc:/proc docker.io/library/alpine:3.20 echo PODMAN_OK
docker exec verify-\${TAG} test -x /usr/local/bin/mig-podman && echo MIG_PODMAN_OK

# 測試完畢清理
docker rm -f verify-\${TAG} && rm -rf /tmp/test-pvc-\${TAG}`
      },
      {
        stepTitle: '階段二：Helm Chart v1.2.0 雙版本部署（--flavor egl|selkies）與模板檢核',
        explain: 'charts/selkies-user v1.2.0 支援 selkies.flavor: "auto"、自動埠號隔離、自動 Probe 與 GPU 降級，可直接切換 egl 與 selkies。',
        lang: 'bash',
        code: `# 1. 一鍵切換部署（Selkies 預設版 vs EGL 防卡鍵版）
./deploy/deploy.sh dio --flavor selkies
./deploy/deploy.sh dio --flavor egl

# 2. 或以 Helm 直接指定 flavor values 檔並以 helm template 檢核渲染結果
helm template selkies-dio ./charts/selkies-user -n robotics \\
  -f deploy/shared-defaults.yaml -f deploy/flavors/egl.yaml -f deploy/users/dio.yaml \\
  | grep -E -A2 'NGINX_PORT|SELKIES_PORT|BASIC_AUTH_|SELKIES_DISABLE_INTERNAL_TURN|livenessProbe|readinessProbe'

# 3. 驗證 0 Cluster-Scoped 隔離與 Ingress 端對端連線
./deploy/verify-helm-namespace-scope.sh
# - 瀏覽器開 https://dio.selkies.local/ 驗證桌面串流與 xev 無卡鍵
# - ssh -o ProxyCommand="websocat --binary --exit-on-eof -k wss://dio.selkies.local/ssh" ubuntu@dio.selkies.local
# - 桌面內驗證 launch-isaac-sim（RTX Viewport）與 ros-bridge 跨 Pod 橋接`
      }
    ],
    configs: [
      { key: 'selkies.flavor / encoder / probe.type', def: '"auto" / "auto" / "auto"', file: 'charts/selkies-user/values.yaml (v1.2.0)', effect: '依 image.tag 自動切換 egl 或 selkies（egl 用 tcpSocket + NGINX 8080/8081；selkies 用 httpGet /api/health）。' },
      { key: 'NGINX_PORT / SELKIES_PORT / METRICS', def: '8080 / 8081 / 9081 (:egl)', file: 'docker/Dockerfile.egl', effect: '隔離 nginx 入口與內部 selkies-gstreamer，並讓 /health 與 /api/health 免認證回 200（/ 維持 401）。' },
      { key: 'nvidia_icd.json / 10_nvidia.json / nvidia_layers.json', def: '內建於 :selkies', file: 'config/ + docker/Dockerfile.selkies', effect: '補齊乾淨 ubuntu:24.04 缺少的 NVIDIA Vulkan/EGL ICD，讓 Isaac Sim 6.2 正確枚舉 RTX GPU。' },
      { key: 'XAUTHORITY (selkies-*/Xauthority)', def: '自動偵測', file: 'config/99-robotics-env.sh / launch-isaac-sim', effect: '修正 docker exec / SSH 執行 vulkaninfo 與 GUI 工具出現 Authorization required 的問題。' },
      { key: 'apparmor=unconfined / volumes = ["/proc:/proc"]', def: 'Ubuntu 24.04 + GPU 必配', file: 'k8s/components/apparmor-unconfined/ + containers.conf', effect: '同時解鎖 AppArmor MS_BIND (0x1000) 與 NVIDIA /proc/driver/nvidia 子掛載鎖。' },
      { key: 'BASH_ENV + /etc/environment', def: '/etc/profile.d/99-robotics-env.sh', file: 'config/99-robotics-env.sh', effect: '實體檔案化徹底消除 0-byte heredoc 風險，並確保非互動式 SSH 載入 ROS 2 與 DISPLAY。' }
    ],
    gotchas: [
      { symptom: 'robot-infra:selkies 啟動閃退報 OSError: [Errno 24] inotify instance limit reached', cause: '多租戶節點 fs.inotify.max_user_instances 耗盡，watchdog.observers 建立 InotifyObserver 失敗。', fix: '新版 Dockerfile.selkies 已修補 watchdog 自動回退 PollingObserver，並補齊 supervisord-nonroot.conf 的 rpcinterface_factory。' },
      { symptom: 'robot-infra:selkies 開 Isaac Sim 6.2 報 Driver Version: 0.00 與 [omni.rtx] No device could be created', cause: '乾淨 ubuntu:24.04 缺少 NVIDIA Vulkan/EGL ICD JSON 檔，且 XAUTHORITY 漏掉 selkies-session-*/Xauthority。', fix: '新版已安裝 config/nvidia_icd.json、10_nvidia.json、nvidia_layers.json 並更新 XAUTHORITY 自動偵測（不修改 Isaac Sim）。' },
      { symptom: 'podman run 報 mount .../overlay, flags: 0x1000: permission denied', cause: 'Ubuntu 24.04 的 docker-default AppArmor 擋住容器內 MS_BIND (0x1000)，即使 Seccomp 已放行。', fix: '本機加 --security-opt apparmor=unconfined；K8s 套用 components/apparmor-unconfined（appArmorProfile.type: Unconfined）。' },
      { symptom: 'podman run 報 crun: mount \'proc\' to \'proc\': Operation not permitted 或 --pid=host Cgroups 衝突', cause: '--gpus all 會掛入 /proc/driver/nvidia 子掛載阻擋 mount proc，且 --pid=host 與 cgroups="disabled" 互斥。', fix: '保留 cgroups="disabled" 時用 -v /proc:/proc；或改用 mig-podman（--pid=host --cgroups=no-conmon）。' },
      { symptom: '非互動式 SSH (ssh ... \'cmd\') 印不出 ROS_DISTRO / DISPLAY 或環境檔變 0 bytes', cause: 'Legacy builder 吞掉 heredoc，且 sshd 清空 ENV + /etc/bash.bashrc [ -z "$PS1" ] && return 提前跳出。', fix: '已改用實體檔 config/99-robotics-env.sh（含 _ROBOTICS_ENV_LOADED），並將 BASH_ENV 與 ROS PATH 雙寫 /etc/environment 與 Dockerfile ENV。' }
    ]
  },

  {
    id: 'blender-mcp-isaac-ros',
    num: '12',
    category: '模擬與監控',
    icon: 'sparkles',
    color: 'var(--indigo)',
    title: 'Blender 4.5.17 LTS + mcp-for-blender → Isaac Sim 6.2 → ROS 2 Jazzy（v6 新功能）',
    subtitle: 'AI Agent 自然語言建模（MCP 127.0.0.1:9876）· OpenUSD / URDF 匯出 · OmniGraph ROS 2 控制與離線 Base64 還原',
    audience: '機器人演算法工程師 · 模擬開發者 · AI Agent 使用者',
    overview:
      'v6 雙風味映像（fritingo/robot-infra:selkies-v8 與 egl-v8）透過 scripts/install-blender-mcp.sh 預裝 Node.js 22.23.5 LTS、Blender 4.5.17 LTS 與 mcp-for-blender 2.4.1，讓外部或容器內 AI Agent 經由 Model Context Protocol (MCP) 直接驅動 Blender 建模並匯出 OpenUSD/URDF，無縫載入 Isaac Sim 6.2 與 ROS 2 Jazzy 進行閉迴路關節控制。',
    capabilities: [
      '預裝開箱工具鏈：Node.js 22.23.5 LTS（node/npm/npx）、Blender 4.5.17 LTS（/usr/local/bin/blender）、mcp-for-blender 2.4.1（/usr/local/bin/mcp-for-blender、blender-mcp、uv、uvx）。',
      '自動啟用 MCP Addon：建置期已將 blender_mcp_addon.py 與 99_enable_blender_mcp.py 安裝至 Blender startup，透過 blender-mcp-launch 一鍵啟動即可監聽 TCP 127.0.0.1:9876。',
      '雙路線模型匯出：支援 OpenUSD（.usd/.usda，保留 PBR 材質與階層供 Isaac Sim 原生載入）與 URDF + .stl/.dae（先以 robot_state_publisher 驗 TF 再交由 URDF Importer）。',
      'OmniGraph ROS 2 Bridge 閉迴路控制：對接預設 ROS_DOMAIN_ID=0 與統一 Zenoh（127.0.0.1:7447；Isaac 內建 bridge 預設 Fast DDS，ISAAC_ROS2_RMW=auto），透過 /joint_states 與 /joint_command 即時銜接 ros2_control 與 MoveIt 2。',
      '支援離線 Base64 分塊還原（scripts/split-push-b64.sh）：selkies-v8_00..02 與 egl-v8_00..07 皆附完整 tar SHA256 校驗碼（selkies-v8 tar SHA256：3c4ea1ee1d46a83daf391a23698ed866506b228cbc532b9bba6bd05ed8aa0c56；egl-v8 tar SHA256：d0109f82f37029c60cc9080fa53e2a7e00a68fc65db7375519665552f73ea04a），滿足完全氣隙內網交付。'
    ],
    architectureFlow: [
      { stage: '1. AI Agent (MCP Client)', target: 'stdio → /usr/local/bin/mcp-for-blender', detail: 'Claude / Cursor / Antigravity 在容器內本機或透過 docker exec -i 呼叫 MCP Server' },
      { stage: '2. Blender 4.5.17 LTS', target: 'TCP 127.0.0.1:9876 (blender_mcp_addon)', detail: '以公尺制 Z-Up 建立 Link 階層、執行 Apply Transform，匯出 OpenUSD (.usd) 或 URDF' },
      { stage: '3. Isaac Sim 6.2', target: 'Articulation Root + OmniGraph ROS 2 Bridge', detail: '掛載 Physics Scene、Joint Drive 與 ROS2 Publish/Subscribe Joint State（Domain 0）' },
      { stage: '4. ROS 2 Jazzy 控制', target: '/joint_states ↔ /joint_command', detail: '以 ros2 topic / ros2_control / MoveIt 2 / RViz2 控制，需要跨 Pod 時再開 ros-bridge hub' }
    ],
    principles: [
      {
        heading: 'Blender MCP 隔離虛擬環境與自動啟動機制（scripts/install-blender-mcp.sh）',
        body: 'mcp-for-blender 2.4.1、blender-mcp 與 uv/uvx 安裝於獨立虛擬環境 /opt/mcp-for-blender 並連結至 /usr/local/bin，避免污染系統與 ROS 2 Python 套件；同時將 bundled addon.py 安裝至 Blender 4.5 的 addons_core/blender_mcp_addon.py 與 startup/99_enable_blender_mcp.py。執行 blender-mcp-launch 時會自動載入 99-robotics-env.sh（補齊 DISPLAY / WAYLAND_DISPLAY），設定 BLENDER_MCP_AUTOSTART=1 與 BLENDER_MCP_PORT=9876 後啟動 Blender。'
      },
      {
        heading: 'OpenUSD vs URDF 匯出路線與物理模擬注意事項',
        body: '路線 A（OpenUSD .usd/.usda）為 Isaac Sim 原生格式，可完整保留 PBR 材質、場景階層與變換，匯出前務必確認單位為公尺（Meters）、軸向 Z-Up 並套用 Scale=1.0（bpy.ops.object.transform_apply）。路線 B（URDF + .stl/.dae）適合已有 ROS 2 xacro/URDF 描述檔的團隊，可先以 ros2 launch urdf_tutorial display.launch.py 確認 TF 無誤，再由 Isaac Sim URDF Importer 轉為 Articulation。'
      },
      {
        heading: 'Air-Gapped 離線 Base64 分塊還原機制（scripts/split-push-b64.sh）',
        body: '針對對單一檔案大小或 Registry 單層體積有限制的離線內網，scripts/split-push-b64.sh 先執行 docker save 計算完整 tar SHA256，再以 split -b 800M 切分並 base64 編碼，封裝成極簡 busybox:1.38-musl 分塊映像（selkies-v8_00..02 共 3 塊、egl-v8_00..07 共 8 塊）。內網取出 /opt/data/*.b64 後以 cat ... | base64 -d 還原並比對 SHA256 即可 100% 無損匯入。'
      }
    ],
    usageSteps: [
      {
        stepTitle: '步驟 1：容器桌面一鍵啟動 Blender + MCP Server（:9876）',
        explain: '執行 blender-mcp-launch 會自動補齊 DISPLAY/WAYLAND_DISPLAY 並啟動監聽 127.0.0.1:9876 的 Blender MCP Addon。',
        lang: 'bash',
        code: `# 在 Selkies / EGL 桌面終端執行
blender-mcp-launch

# 驗證安裝版本與 MCP 埠號
blender --version | head -n 1
node --version
ss -tlnp | grep 9876`
      },
      {
        stepTitle: '步驟 2：設定 AI Agent MCP Client（本機容器內或主機 docker exec）',
        explain: '將以下 JSON 加入 Claude / Cursor / Antigravity 的 MCP 設定即可直接用自然語言操作 Blender 建模並匯出 USD。',
        lang: 'json',
        code: `{
  "mcpServers": {
    "blender-in-container": {
      "command": "/usr/local/bin/mcp-for-blender",
      "args": []
    },
    "blender-from-host": {
      "command": "docker",
      "args": ["exec", "-i", "<container_name>", "/usr/local/bin/mcp-for-blender"]
    }
  }
}`
      },
      {
        stepTitle: '步驟 3：匯出 OpenUSD → 啟動 Isaac Sim 6.2 → ROS 2 Jazzy 關節控制',
        explain: '在 Blender 以 bpy.ops.wm.usd_export 匯出模型後，於 Isaac Sim 加入 Articulation Root 與 OmniGraph ROS 2 Bridge，再用 ros2 指令實測雙向控制。',
        lang: 'bash',
        code: `# 1. 啟動 Isaac Sim 6.2（自動啟用 ROS 2 Bridge）
ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim

# 2. 在另一個終端驗證 Isaac Sim 發布的 /joint_states 並發送 /joint_command
ros2 topic list
ros2 topic echo /joint_states --once
ros2 topic pub --once /joint_command sensor_msgs/msg/JointState \\
  "{name: ['joint_1', 'joint_2'], position: [0.5, -0.8]}"`
      }
    ],
    configs: [
      { key: 'BLENDER_MCP_AUTOSTART / BLENDER_MCP_PORT', def: '1 / 9876', file: 'scripts/blender-mcp-launch', effect: '控制 Blender 啟動時是否自動啟動 MCP TCP 服務與監聽埠號（綁定 127.0.0.1）。' },
      { key: '/usr/local/bin/mcp-for-blender', def: 'v2.4.1 (/opt/mcp-for-blender)', file: 'scripts/install-blender-mcp.sh', effect: 'AI Agent stdio MCP Server 入口，支援本機與 docker exec -i 跨容器呼叫。' },
      { key: 'ROS_DOMAIN_ID', def: '0', file: 'config/99-robotics-env.sh', effect: '確保 Isaac Sim OmniGraph ROS2 Context 與容器內 ROS 2 Jazzy 零設定互通。' }
    ],
    gotchas: [
      { symptom: 'MCP Client 無法連線到 Blender（Connection refused 127.0.0.1:9876）', cause: 'Blender 尚未啟動或手動啟動時未開啟 MCP Addon 連線。', fix: '改用 blender-mcp-launch 啟動；或於 Blender 3D Viewport 按 N → MCP for Blender 分頁 → 點擊 Connect to MCP server。' },
      { symptom: '匯入 Isaac Sim 後機械手臂尺寸異常或關節爆飛', cause: 'Blender 建模未套用 Scale=1.0 或使用公分制未轉公尺制。', fix: '匯出 USD 前務必對所有物件執行 Apply Transform（Rotation & Scale）並確認 Z-Up 公尺制與關節原點對齊。' }
    ]
  }
];



