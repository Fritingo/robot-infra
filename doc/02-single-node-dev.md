# 02. 個人單機測試部署指南（Single-Node Dev / K8s）

本文件提供在單台 Ubuntu + NVIDIA GPU 工作站上快速建立 `robot-infra` **v3.0.0** 驗證環境的最小步驟（區隔於 [01-production-deploy.md](01-production-deploy.md) 的 100 租戶生產部署）。

---

## 1. 前置環境

- Ubuntu 24.04 + NVIDIA 驅動 + `nvidia-container-toolkit`
- `kubeadm` / `kubectl` / `helm` / `docker`（單機節點需移除 `control-plane` taint 並貼上 `workload=robot-gpu:NoSchedule` 標籤）
- CNI（如 Calico v3.29.1）與 `nvidia-device-plugin` 已就緒，確認 `nvidia.com/gpu` ≥ 1

```bash
kubectl get node -o jsonpath='{.items[0].status.allocatable.nvidia\.com/gpu}{"\n"}'
```

---

## 2. 本機 HTTP Air-Gap Registry 與 Seccomp 初始化

```bash
# 啟動本機 registry:2（若尚未執行）
docker run -d --restart=always -p 5000:5000 --name robot-registry registry:2

# 確認 /etc/hosts 有 registry.internal 指向本機 IP，並初始化 GPU 節點設定
sudo ./scripts/init-gpu-node.sh \
  --install-seccomp \
  --registry registry.internal:5000 \
  --insecure-registry
```

推入測試用映像至 `registry.internal:5000`（完整清單見 [04-security-and-images.md](04-security-and-images.md)）：

```bash
docker tag fritingo/robot-infra:v3.0.0 registry.internal:5000/robot-infra/workspace:3.0.0
docker push registry.internal:5000/robot-infra/workspace:3.0.0

docker pull rancher/local-path-provisioner:v0.0.39
docker tag rancher/local-path-provisioner:v0.0.39 registry.internal:5000/rancher/local-path-provisioner:v0.0.39
docker push registry.internal:5000/rancher/local-path-provisioner:v0.0.39

docker pull busybox:1.38-musl
docker tag busybox:1.38-musl registry.internal:5000/library/busybox:1.38-musl
docker push registry.internal:5000/library/busybox:1.38-musl
```

---

## 3. 啟動 `robot-local-path` 與單機 `alice` 測試租戶

使用統一維運工具 `scripts/fleet-ctl.sh` 的 `dev-bootstrap` 一鍵建立 Namespace、Secret 與 3 條本機 `hostPath` `nas-nfs` PV（模擬 NAS）：

```bash
# 1) 安裝 local-path-provisioner
kubectl apply -f infra/local-path-gpu/local-path-gpu-nodes.yaml
kubectl -n robot-local-path rollout status deploy/local-path-provisioner --timeout=120s

# 2) 建立測試用 alice-auth Secret 與 static hostPath PVs
./scripts/fleet-ctl.sh dev-bootstrap --user alice --team robot-team-a --password changeme

# 3) 部署平台與 alice Workspace
./scripts/fleet-ctl.sh render
kubectl apply -f deploy/00-robot-team-a/00-platform.yaml
kubectl apply -f deploy/00-robot-team-a/10-alice.yaml
kubectl -n robot-team-a rollout status deploy/alice --timeout=180s
```

驗證 GPU 與儲存恢復：

```bash
kubectl -n robot-team-a exec -it deploy/alice -- /bin/bash -lc "tenant-gpu-status"
./scripts/test-pvc-recovery.sh -n robot-team-a -d alice
```

---

## 4. 單機 Ingress（免 `:31599` Port）與 `rdp-router` 實測

將 `ingress-nginx-controller` 切為 `hostNetwork: true`，即可直接走 `:80`（Selkies Web）與 `:3389`（單一入口 RDP）：

```bash
kubectl -n ingress-nginx patch deploy ingress-nginx-controller \
  -p '{"spec":{"template":{"spec":{"hostNetwork":true,"dnsPolicy":"ClusterFirstWithHostNet"}}}}'
kubectl -n ingress-nginx rollout status deploy/ingress-nginx-controller --timeout=120s

# 綁定本機域名
grep -q 'alice.robot.internal' /etc/hosts || echo "127.0.0.1 alice.robot.internal" | sudo tee -a /etc/hosts
grep -q 'rdp.robot.internal' /etc/hosts || echo "127.0.0.1 rdp.robot.internal" | sudo tee -a /etc/hosts
```

### 測試 Selkies HTTP 桌面
瀏覽器開啟 `http://alice.robot.internal/`（Basic Auth：`dev` / `changeme`）。

### 測試原生 RDP（`rdp-router`）
```bash
# 直接使用 xfreerdp3 連線
xfreerdp3 /v:rdp.robot.internal /u:dev /p:changeme /load-balance-info:alice /cert:ignore
```

> Remmina 圖形介面請點左上角 **`+`** 新增設定檔（勿用搜尋列輸入 `http://.../rdp`），Server 填 `rdp.robot.internal`，Advanced 頁籤的 `Load balance info` 填 `alice`。

---

## 5. 單機清理

```bash
./scripts/fleet-ctl.sh dev-teardown --user alice --team robot-team-a
```
（此指令只刪除 3 條 static PV，保留 `/var/lib/robot-nas` 內檔案。）
