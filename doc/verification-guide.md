# 完整功能測試與驗證指南（Docker & K8s 多租戶）

本指南提供可直接複製執行的測試指令，涵蓋**本機 Docker** 與 **Kubernetes 多租戶** 兩大環境，依序驗證 SSH、ROS 2 / Rootless Docker & Compose、MoveIt 2、Isaac Sim 6.2、Blender 4.5 + MCP、輕量瀏覽器與安全隔離機制。

---

## 一、本機 Docker 完整測試步驟

### 0. 啟動容器（GPU + Rootless Docker + Isaac Sim 唯讀掛載）

```bash
docker run -d --name robot-infra \
  --gpus all --shm-size=8g \
  --security-opt seccomp="$(pwd)/charts/robot-infra/files/podman-rootless-seccomp.json" \
  --security-opt apparmor=unconfined \
  --cap-drop=ALL --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \
  -v robot-podman-storage:/home/ubuntu/.local/share/containers \
  -v /opt/isaac-sim:/opt/isaac-sim:ro \
  -p 8080:8080 -p 3389:3389 -p 2222:2222 -p 2223:2223 -p 3390:3390 \
  -e NVIDIA_DRIVER_CAPABILITIES=all \
  -e USER_NAME=dio \
  -e SELKIES_BASIC_AUTH_USER=dio \
  -e SELKIES_BASIC_AUTH_PASSWORD=changeme \
  -e PASSWD=changeme \
  docker.io/fritingo/robot-infra:minimal
```

> **註**：`--network=host` 模式下的 Rootless Podman 不需要 `/dev/net/tun`；僅在明確需要使用內層 bridge / slirp 網路時才需額外掛載 `--device /dev/net/tun:/dev/net/tun`。

確認容器與服務就緒：

```bash
docker ps --filter name=robot-infra
docker logs --tail=30 robot-infra
```

---

### 1. SSH 測試

1. **直連 SSH (`2222`)**：

```bash
ssh -p 2222 dio@localhost
```

2. **非互動命令驗證 `ros2` 環境**：

```bash
ssh -p 2222 dio@localhost 'bash -lc "source /opt/ros/jazzy/setup.bash && ros2 --help | head -n 5 && echo ROS_DOMAIN_ID=$ROS_DOMAIN_ID"'
```

3. **檢查 WebSocket SSH Proxy (`2223` / `/ssh`)**：

```bash
docker exec robot-infra ss -tlnp | grep -E '2222|2223|8080|3389|3390'
```

若本機已安裝 `websocat`，可測試透過 `:2223` 建立 SSH 連線：

```bash
ssh -o ProxyCommand="websocat --binary ws://localhost:2223/ssh" dio@localhost 'whoami && id'
```

---

### 2. ROS 2 與 Rootless Docker / Compose 測試

以下指令於容器內執行（透過 `docker exec -it -u dio robot-infra bash -l` 或 SSH 登入後執行）：

1. **FastDDS `127.0.0.1` 本機 `talker` / `listener` 測試**：

```bash
source /opt/ros/jazzy/setup.bash
ros2 run demo_nodes_cpp talker &
TALKER_PID=$!
timeout 8 ros2 run demo_nodes_cpp listener || true
kill $TALKER_PID 2>/dev/null || true
```

2. **Rootless Docker 內層 GPU 穿透測試**：

```bash
docker run --rm --gpus all ubuntu:24.04 nvidia-smi
```

3. **跨內外層 ROS 2 / UDP 通訊測試**：

> `ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET` 搭配 `/etc/ros/fastdds-localhost.xml` 可確保在隔離的 `/dev/shm` 之間僅透過 `127.0.0.1` UDPv4 互通；內層容器亦可使用 `fritingo/robot-infra:minimal`。

```bash
# 宿主容器背景啟動 talker
source /opt/ros/jazzy/setup.bash
ros2 run demo_nodes_cpp talker &
TALKER_PID=$!

# 內層 Rootless 容器以 --network=host 接收 topic（亦可使用 fritingo/robot-infra:minimal）
docker run --rm --network=host ros:jazzy-ros-base \
  bash -lc "source /opt/ros/jazzy/setup.bash && timeout 8 ros2 topic echo /chatter --once"

kill $TALKER_PID 2>/dev/null || true
```

4. **`docker compose` (`network_mode: host` + bind-mount) 與 `podman-prune-safe`**：

```bash
mkdir -p /tmp/compose-smoke && cd /tmp/compose-smoke
cat <<'EOF' > compose.yaml
services:
  hello:
    image: alpine:3.20
    network_mode: host
    volumes:
      - /tmp/compose-smoke:/workspace
    command: ["sh", "-c", "echo COMPOSE_OK > /workspace/out.txt && cat /workspace/out.txt"]
EOF

docker compose up --abort-on-container-exit
docker compose down
podman-prune-safe
```

---

### 3. MoveIt 2 測試

於容器內（`dio` 帳號）執行：

```bash
source /opt/ros/jazzy/setup.bash

# 1. 檢查 MoveIt 2 套件
ros2 pkg list | grep moveit

# 2. 驗證 MoveItPy Python 綁定
python3 -c "import moveit; from moveit.planning import MoveItPy; print('MOVEIT_PY_OK')"

# 3. 檢查 move_group 動態連結庫無缺漏
ldd /opt/ros/jazzy/lib/moveit_ros_move_group/move_group | grep "not found" || echo "LDD_OK"
```

啟動 Panda MoveIt Demo 或 Setup Assistant（建議於 Selkies 桌面終端機內執行）：

```bash
# Panda MoveIt Demo（5 秒煙霧驗證或互動操作）
ros2 launch moveit_resources_panda_moveit_config demo.launch.py

# 或啟動 MoveIt Setup Assistant
ros2 launch moveit_setup_assistant setup_assistant.launch.py
```

---

### 4. Isaac Sim 6.2 測試

1. **於 Selkies 桌面 (`http://localhost:8080`) 直接執行**：

```bash
/opt/isaac-sim/isaac-sim.sh
```

2. **使用 `launch-isaac-sim`（GUI 5 秒煙霧測試，自動隔離個人快取）**：

```bash
ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim --/app/quitAfter=5
```

3. **`--headless` / `--python` 模式與宿主 `ros2 topic list` 互通**：

```bash
source /opt/ros/jazzy/setup.bash

# 背景啟動 headless Isaac Sim（啟用 ROS 2 Bridge）
ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim --headless --/app/quitAfter=30 &
ISAAC_PID=$!

sleep 10
ros2 topic list
kill $ISAAC_PID 2>/dev/null || true
```

---

### 5. Blender 4.5 + MCP + 輕量瀏覽器測試

1. **Blender 4.5 版本與背景匯出 `/tmp/test.usda`**：

```bash
blender --version
blender --background --python-expr "import bpy; bpy.ops.wm.usd_export(filepath='/tmp/test.usda'); print('USD_EXPORT_OK')"
ls -lh /tmp/test.usda
```

2. **Blender MCP 與 Node.js / npm 驗證**：

```bash
python3 -c "import blender_mcp.server; print('BLENDER_MCP_OK')"
# 或指定虛擬環境：/opt/mcp-for-blender/bin/python3 -c "import blender_mcp.server; print('BLENDER_MCP_OK')"
node --version && npm --version
```

3. **輕量瀏覽器（Epiphany）開啟測試（於 Selkies 桌面終端機執行）**：

> XFCE 面板預設的 Web Browser 圖示亦會透過 `/usr/local/bin/browser` 啟動 Epiphany；在單一 UID Rootless 模式下，`mig-podman` 會自動注入 `--user 0:0`，使帶有非 root `USER` 的映像（包含 `fritingo/robot-infra:minimal`）能正常啟動而不發生 `setresgid` 錯誤。

```bash
browser http://localhost:8080 &
```

---

### 6. 一鍵自動化 3-Gate 冒煙測試

從宿主機執行容器內的 3-Gate 冒煙測試（Gate A: GPU、Gate B: 桌面與權限、Gate C: Rootless Compose & 安全）：

```bash
docker cp scripts/smoke-test-tenant.sh robot-infra:/tmp/smoke-test-tenant.sh
docker exec -u dio robot-infra bash /tmp/smoke-test-tenant.sh --expect-no-tun
```

若要測試 **Strict Unprivileged（零提權）** 模式（關閉 `sudo` 與 Rootless Podman）：

```bash
docker run -d --name robot-infra-strict \
  --shm-size=4g \
  --cap-drop=ALL --security-opt no-new-privileges:true \
  -p 18080:8080 -p 12222:2222 \
  -e STRICT_UNPRIVILEGED=true \
  -e USER_NAME=dio -e SELKIES_BASIC_AUTH_USER=dio -e SELKIES_BASIC_AUTH_PASSWORD=changeme -e PASSWD=changeme \
  docker.io/fritingo/robot-infra:minimal
docker cp scripts/smoke-test-tenant.sh robot-infra-strict:/tmp/smoke-test-tenant.sh
docker exec -u dio robot-infra-strict bash /tmp/smoke-test-tenant.sh --strict-unprivileged --cpu-only --expect-no-tun
```

---

## 二、Kubernetes 多租戶完整測試步驟

### 0. 前置檢查與部署

1. **Lint 與 Namespace-scoped 驗證**：

```bash
helm lint charts/robot-infra
bash scripts/verify-helm-scope.sh
```

2. **部署多租戶環境（以 `hardened-multitenant-gpu.yaml` 為例，亦可改用 `-f examples/users/user1.yaml -f examples/users/user2.yaml`）**：

> 部署前請先執行 `kubectl cluster-info` 確認叢集可連線（若出現 `connection refused`，請檢查主機 DHCP IP 與 kubeconfig 設定）。

```bash
kubectl cluster-info
helm upgrade --install robot-infra charts/robot-infra \
  --namespace robot-dev --create-namespace \
  -f examples/users/hardened-multitenant-gpu.yaml
```

3. **檢查 Pod / PVC / Ingress / ResourceQuota / LimitRange / NetworkPolicy 狀態**：

```bash
kubectl -n robot-dev get pods,pvc,ingress,resourcequota,limitrange,networkpolicy
```

---

### 1. 多租戶 SSH 測試

透過 Ingress WebSocket（`ws://alice.robot.local/ssh`、`ws://bob.robot.local/ssh`）或 `kubectl port-forward` 分別登入，確認帳號與家目錄獨立：

```bash
# 方式 A：透過 Ingress WebSocket（需本機安裝 websocat 並將 alice.robot.local / bob.robot.local 指向 Ingress IP）
ssh -o ProxyCommand="websocat --binary ws://alice.robot.local/ssh" alice@localhost 'whoami && echo $HOME'
ssh -o ProxyCommand="websocat --binary ws://bob.robot.local/ssh" bob@localhost 'whoami && echo $HOME'

# 方式 B：透過 kubectl port-forward 測試單一租戶 Pod
kubectl -n robot-dev port-forward svc/robot-infra-alice 12222:2222 &
PF_PID=$!
ssh -p 12222 alice@localhost 'whoami && echo $HOME'
kill $PF_PID 2>/dev/null || true
```

---

### 2. 多租戶 ROS 2 測試

確認 `alice` 與 `bob` 使用不同 `ROS_DOMAIN_ID` 彼此隔離，且各 Pod 內 Rootless Docker / Compose 與 FastDDS 正常互通：

```bash
# 檢查兩位租戶的 ROS_DOMAIN_ID
kubectl -n robot-dev exec -it deploy/robot-infra-alice -- bash -lc 'echo "alice ROS_DOMAIN_ID=$ROS_DOMAIN_ID"'
kubectl -n robot-dev exec -it deploy/robot-infra-bob -- bash -lc 'echo "bob ROS_DOMAIN_ID=$ROS_DOMAIN_ID"'

# 於 alice Pod 內測試 FastDDS 本機通訊與 Rootless Docker（Pod 預設以 UID 1000 執行）
kubectl -n robot-dev exec -it deploy/robot-infra-alice -- bash -lc '
  source /opt/ros/jazzy/setup.bash
  ros2 run demo_nodes_cpp talker &
  PID=$!
  timeout 6 ros2 topic echo /chatter --once
  kill $PID 2>/dev/null || true
  docker run --rm --gpus all ubuntu:24.04 nvidia-smi | head -n 10
'
```

---

### 3. 多租戶 MoveIt 2 測試

進入指定租戶 Pod 驗證 MoveIt 2 套件、`MoveItPy`、`move_group` 與 `colcon build`：

```bash
kubectl -n robot-dev exec -it deploy/robot-infra-alice -- bash -lc '
  source /opt/ros/jazzy/setup.bash
  ros2 pkg list | grep -c moveit
  python3 -c "import moveit; from moveit.planning import MoveItPy; print(\"MOVEIT_PY_OK\")"
  ldd /opt/ros/jazzy/lib/moveit_ros_move_group/move_group | grep "not found" || echo "LDD_OK"
  mkdir -p /tmp/ws/src && cd /tmp/ws && colcon build
'
```

---

### 4. 多租戶 Isaac Sim 6.2 測試

確認共享唯讀 `sharedIsaacPvc`（`/opt/isaac-sim:ro`）可由多位租戶同時使用，且個人快取自動隔離寫入各自 PVC `/home/<user>/.isaac-sim-6.2`：

```bash
# 同時於 alice 與 bob Pod 驗證唯讀掛載與個人快取目錄
for USER in alice bob; do
  kubectl -n robot-dev exec -it "deploy/robot-infra-${USER}" -- bash -lc '
    ls -ld /opt/isaac-sim
    ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim --headless --/app/quitAfter=5
    ls -ld "$HOME/.isaac-sim-6.2"
  '
done
```

---

### 5. 多租戶 Blender 4.5 + MCP 測試

於租戶 Pod 驗證 Blender USD 匯出至個人 PVC、`blender-mcp-launch` 與 Pod 重啟後資料留存：

```bash
# 1. 匯出 USD 至個人 PVC 並驗證 blender-mcp-launch
kubectl -n robot-dev exec -it deploy/robot-infra-alice -- bash -lc '
  blender --background --python-expr "import bpy; bpy.ops.wm.usd_export(filepath=\"/home/alice/tenant-test.usda\"); print(\"USD_OK\")"
  which blender-mcp-launch
'

# 2. 重啟 Pod 後確認檔案仍留存於個人 PVC
kubectl -n robot-dev rollout restart deploy/robot-infra-alice
kubectl -n robot-dev rollout status deploy/robot-infra-alice --timeout=120s
kubectl -n robot-dev exec -it deploy/robot-infra-alice -- ls -lh /home/alice/tenant-test.usda
```

---

### 6. 多租戶安全隔離與 3-Gate 驗證

1. **執行 3-Gate 冒煙測試與 NetworkPolicy 驗證（含阻擋 `169.254.169.254`）**：

```bash
ALICE_POD=$(kubectl -n robot-dev get pod -l app.kubernetes.io/user=alice -o jsonpath='{.items[0].metadata.name}')
kubectl -n robot-dev cp scripts/smoke-test-tenant.sh "${ALICE_POD}:/tmp/smoke-test-tenant.sh"
kubectl -n robot-dev exec -it deploy/robot-infra-alice -- bash -lc 'bash /tmp/smoke-test-tenant.sh --check-netpol'
```

2. **驗證跨租戶網路隔離、`ResourceQuota`、`LimitRange` 與 `automountServiceAccountToken: false`**：

```bash
# 確認 alice Pod 無法連線至 bob Pod（預期超時失敗）
BOB_IP=$(kubectl -n robot-dev get pod -l app.kubernetes.io/user=bob -o jsonpath='{.items[0].status.podIP}')
kubectl -n robot-dev exec -it deploy/robot-infra-alice -- timeout 3 bash -c "cat < /dev/null > /dev/tcp/${BOB_IP}/2222" && echo "UNEXPECTED_ALLOW" || echo "NETPOL_ISOLATION_OK"

# 確認 ServiceAccount Token 未自動掛載
kubectl -n robot-dev exec -it deploy/robot-infra-alice -- ls /var/run/secrets/kubernetes.io/serviceaccount/token 2>&1 || true

# 檢視 ResourceQuota 與 LimitRange 生效狀態
kubectl -n robot-dev describe resourcequota
kubectl -n robot-dev describe limitrange
```

---

### 7. Air-Gap MIG +gfx、AppArmor、Strict Unprivileged 與 PVC 災難復原測試

1. **於 Ubuntu 24.04+ 節點安裝自訂 AppArmor Profile（`podman-rootless`）**：

```bash
sudo bash security/apparmor/install-apparmor-profile.sh
```

2. **部署 Air-Gap MIG `+gfx` 環境**：

```bash
helm upgrade --install robot-infra charts/robot-infra --namespace robot-dev --create-namespace -f examples/users/values-airgap-mig-gfx.yaml
```

3. **部署 Strict Unprivileged 環境（無提權、無 Rootless Podman）**：

```bash
helm upgrade --install robot-sim charts/robot-infra --namespace robot-sim --create-namespace -f examples/users/values-strict-unprivileged.yaml
```

4. **執行對應的 Pod 內 `smoke-test-tenant.sh` 驗證**：

```bash
# Standard / Air-gap MIG (+gfx)
bash /tmp/smoke-test-tenant.sh --expect-no-tun --check-airgap --check-netpol

# Strict Unprivileged
bash /tmp/smoke-test-tenant.sh --strict-unprivileged --expect-no-tun
```

5. **執行自動化 Pod-kill PVC 災難復原 Chaos 測試**：

```bash
bash scripts/test-pvc-recovery.sh --namespace robot-dev --deployment robot-infra-alice --user alice
```
