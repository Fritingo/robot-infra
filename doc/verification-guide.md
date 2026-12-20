# 完整功能測試與驗證指南（v3.0 Docker & K8s Fleet）

本指南提供可直接執行的測試指令，涵蓋 **本機 Docker** 與 **Kubernetes v3.0 Fleet（5 團隊 Namespace / 雙零迴圈 Charts / 100 租戶架構）** 兩大環境，依序驗證離線渲染與 CI 稽核、SSH、Selkies（無 HTTPS WebSockets / WebRTC）、XRDP、ROS 2 / Rootless Docker & Compose、MoveIt 2、Isaac Sim 6.2、Blender 4.5 + MCP 與安全隔離機制。

---

## 一、本機 Docker 完整測試步驟（固定 `dev` 帳號 / UID 1000）

### 0. 啟動容器（GPU + Rootless Docker + B3 模擬掛載）

```bash
docker run -d --name robot-infra \
  --gpus all --shm-size=4g \
  --security-opt seccomp="$(pwd)/charts/robot-workspace/files/podman-rootless-seccomp.json" \
  --security-opt apparmor=unconfined \
  --cap-drop=ALL --cap-add=SETUID --cap-add=SETGID --cap-add=CHOWN \
  --cap-add=FOWNER --cap-add=DAC_OVERRIDE --cap-add=AUDIT_WRITE \
  -v robot-podman-storage:/home/dev/.local/share/containers \
  -v /opt/isaac-assets:/opt/isaac-assets:ro \
  -v /opt/robot-skills:/opt/robot-skills:ro \
  -p 8080:8080 -p 3389:3389 -p 2222:2222 -p 2223:2223 -p 3390:3390 \
  -e NVIDIA_DRIVER_CAPABILITIES=all \
  -e SELKIES_MODE=websockets \
  -e SELKIES_ENABLE_HTTPS=false \
  -e SELKIES_BASIC_AUTH_USER=dev \
  -e SELKIES_BASIC_AUTH_PASSWORD=changeme \
  -e PASSWD=changeme \
  registry.internal:5000/robot-infra/workspace:3.0.0
```

> **註**：`--network=host` 模式下的 Rootless Podman 不需要 `/dev/net/tun`；容器內帳號固定為 `dev`（UID `1000`，家目錄 `/home/dev`）。

確認容器與服務就緒：
```bash
docker ps --filter name=robot-infra
docker logs --tail=30 robot-infra
```

### 1. SSH 與動態 XRDP TLS 金鑰測試

```bash
# 1. 直連 SSH (2222)
ssh -p 2222 dev@localhost 'whoami && id && echo $HOME'

# 2. 驗證服務監聽埠與動態 XRDP key.pem (必須為 0600)
docker exec robot-infra bash -lc '
  ss -tlnp | grep -E "2222|2223|8080|3389|3390"
  stat -c "%a %U:%G %n" /run/user/1000/xrdp/key.pem
  ls -la /home/dev/.ssh/host_keys
'

# 3. WebSocket SSH Proxy (2223 / /ssh)
ssh -o ProxyCommand="websocat --binary ws://localhost:2223/ssh" dev@localhost 'whoami && id'
```

### 2. ROS 2 與 Rootless Docker / Compose 測試

於容器內（`docker exec -it -u dev robot-infra bash -l` 或 SSH 登入）執行：

```bash
# 1. FastDDS 127.0.0.1 本機 talker / listener
source /opt/ros/jazzy/setup.bash
ros2 run demo_nodes_cpp talker &
TALKER_PID=$!
timeout 8 ros2 run demo_nodes_cpp listener || true
kill $TALKER_PID 2>/dev/null || true

# 2. Rootless Docker 內層 GPU 穿透（確認 overlay 驅動落於 /home/dev/.local/share/containers）
podman info --format '{{.Store.GraphDriverName}} | {{.Store.GraphRoot}} | {{.Store.RunRoot}}'
docker run --rm --gpus all registry.internal:5000/library/ubuntu:24.04 nvidia-smi

# 3. docker compose (network_mode: host + bind-mount) 與 podman-prune-safe
mkdir -p /tmp/compose-smoke && cd /tmp/compose-smoke
cat <<'EOF' > compose.yaml
services:
  hello:
    image: registry.internal:5000/library/busybox:1.38-musl
    network_mode: host
    volumes:
      - /tmp/compose-smoke:/workspace
    command: ["sh", "-c", "echo COMPOSE_OK > /workspace/out.txt && cat /workspace/out.txt"]
EOF
docker compose up --abort-on-container-exit
docker compose down
podman-prune-safe
```

### 3. MoveIt 2、Isaac Sim 6.2 與 Blender 4.5 + MCP 測試

```bash
# MoveIt 2
source /opt/ros/jazzy/setup.bash
ros2 pkg list | grep moveit
python3 -c "import moveit; from moveit.planning import MoveItPy; print('MOVEIT_PY_OK')"
ldd /opt/ros/jazzy/lib/moveit_ros_move_group/move_group | grep "not found" || echo "LDD_OK"

# Isaac Sim 6.2 (5 秒 headless 煙霧測試，快取隔離於 /home/dev/.cache)
ISAAC_ENABLE_ROS2_BRIDGE=1 launch-isaac-sim --headless --/app/quitAfter=5

# Blender 4.5 USD 匯出與 MCP
blender --version
blender --background --python-expr "import bpy; bpy.ops.wm.usd_export(filepath='/tmp/test.usda'); print('USD_EXPORT_OK')"
python3 -c "import blender_mcp.server; print('BLENDER_MCP_OK')"
```

### 4. 一鍵自動化 3-Gate 冒煙測試

```bash
docker cp scripts/smoke-test-tenant.sh robot-infra:/tmp/smoke-test-tenant.sh
docker exec -u dev robot-infra bash /tmp/smoke-test-tenant.sh --expect-no-tun
```

---

## 二、Kubernetes v3.0 Fleet 離線稽核與多租戶測試

### 0. Helm Lint、離線渲染與 8 項 CI 安全閘道

```bash
# 1. 檢查雙零迴圈 Helm Charts 語法
helm lint charts/robot-platform charts/robot-workspace

# 2. 從 fleet/teams.yaml 與 fleet/tenants.csv 產出 deploy/
./scripts/render-fleet.sh

# 3. 執行自動化 CI 安全、配額、Air-Gap 與 B3 掛載驗證
./scripts/verify-deploy.sh

# 4. 驗證唯讀監控規則 YAML 與 Grafana JSON 語法
python3 -c "import yaml, json; yaml.safe_load(open('monitoring/prometheus-alerts.yaml')); json.load(open('monitoring/grafana-gpu-fleet.json')); print('MONITORING_VALID_OK')"
```

### 1. 部署至目標團隊 Namespace（以 `robot-team-a` 為例）

> 前提：叢集管理員已預先建立 `robot-team-a` ～ `robot-team-e` Namespaces，並於 4 台專用 GPU 節點完成 `workload=robot-gpu` 標籤/Taint 與 `sudo bash scripts/init-gpu-node.sh`；若採預設 `robot-local-path` PVC 模式（非 `--containers-mode emptyDir`），亦須已一次性套用 `kubectl apply -f infra/local-path-gpu/local-path-gpu-nodes.yaml`。

```bash
kubectl cluster-info
kubectl apply -f deploy/00-robot-team-a/
kubectl -n robot-team-a get pods,pvc,ingress,resourcequota,limitrange,networkpolicy -o wide
```

確認所有租戶 Pod 均調度於具備 `workload=robot-gpu` 標籤的 4 台專用 GPU 節點，且跨節點分佈均勻（`maxSkew: 1`）。

### 2. 多租戶無 HTTPS Selkies、XRDP 與 SSH 驗證

詳細無 HTTPS 瀏覽器與 WebRTC `udpMuxPort` 驗證流程請見 [無 HTTPS 內網 Selkies 驗證指引](selkies-no-https-guide.md)。

```bash
# SSH WebSocket 通道驗證（所有租戶容器內統一為 dev 帳號、/home/dev 家目錄）
ssh -o ProxyCommand="websocat --binary ws://alice.robot.internal/ssh" dev@localhost 'whoami && echo $HOME'

# 透過 kubectl port-forward 驗證單一租戶 SSH（Release 名稱即租戶 user 名稱，例如 alice）
kubectl -n robot-team-a port-forward svc/alice 12222:2222 &
PF_PID=$!
ssh -p 12222 dev@127.0.0.1 'whoami && echo $HOME && ls -la /home/dev/.ssh/host_keys'
kill $PF_PID 2>/dev/null || true
```

### 3. 多租戶 B3 + NAS 掛載與 3-Gate 冒煙驗證

```bash
ALICE_POD=$(kubectl -n robot-team-a get pod -l app.kubernetes.io/user=alice -o jsonpath='{.items[0].metadata.name}')
kubectl -n robot-team-a cp scripts/smoke-test-tenant.sh "${ALICE_POD}:/tmp/smoke-test-tenant.sh"
kubectl -n robot-team-a exec -it "${ALICE_POD}" -- bash -lc '
  bash /tmp/smoke-test-tenant.sh --expect-no-tun --check-airgap --check-netpol
'
```

### 4. 驗證零干擾 `NetworkPolicy`、零 Token 與 PVC 災難復原

```bash
# 1. 確認 alice 無法橫向連線至同團隊 bob Pod（預期超時失敗）
BOB_IP=$(kubectl -n robot-team-a get pod -l app.kubernetes.io/user=bob -o jsonpath='{.items[0].status.podIP}')
kubectl -n robot-team-a exec -it "${ALICE_POD}" -- timeout 3 bash -c "cat < /dev/null > /dev/tcp/${BOB_IP}/2222" && echo "UNEXPECTED_ALLOW" || echo "NETPOL_ISOLATION_OK"

# 2. 確認 automountServiceAccountToken: false（容器內無 Token）
kubectl -n robot-team-a exec -it "${ALICE_POD}" -- ls /var/run/secrets/kubernetes.io/serviceaccount/token 2>&1 || echo "NO_SA_TOKEN_OK"

# 3. 驗證持久化邊界：/home/dev (NAS PVC) 永遠留存；/home/dev/.local/share/containers 在 pvc 模式下留存、在 emptyDir 模式下重建
kubectl -n robot-team-a exec "${ALICE_POD}" -- bash -lc 'echo "PERSIST_OK" > /home/dev/pvc-check.txt'
kubectl -n robot-team-a rollout restart deploy/alice
kubectl -n robot-team-a rollout status deploy/alice --timeout=120s
kubectl -n robot-team-a exec deploy/alice -- cat /home/dev/pvc-check.txt

# 4. 執行自動化 Pod-kill PVC 災難復原測試（支援 --containers-mode auto|pvc|emptyDir，預設 auto）
bash scripts/test-pvc-recovery.sh --namespace robot-team-a --deployment alice --user dev --containers-mode auto
```
