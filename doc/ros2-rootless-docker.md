# ROS 2 FastDDS 與 Rootless Docker 指南（v3.0）

## 1. ROS 2 預設 FastDDS 配置（單 Pod 本機通訊，無跨 Pod）

本環境採用 **ROS 2 Jazzy**，預設 RMW 為 `rmw_fastrtps_cpp`（僅限單一 Pod 內通訊，不跨 Pod），搭配 `ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET` 與 `/etc/ros/fastdds-localhost.xml`（設定 `interfaceWhiteList: 127.0.0.1`、`useBuiltinTransports=false` 與 `16MB` UDPv4 socket buffer），確保 Outer Pod 與 Rootless Podman 在各自隔離的 `/dev/shm` 下穩定互通，同時避免同 GPU 節點 25–30 位租戶互相干擾。

- **多用戶隔離**：透過 `ROS_DOMAIN_ID` 為不同租戶指定獨立 Domain（建議 `0..101`，避免落入 Linux ephemeral port 範圍）。
- **高頻影像 / 複雜系統優化（Opt-in SHM）**：
  - 同 Pod 外層若執行 Isaac Sim 多相機 + MoveIt 2 + Nav2，可設定 `ROS_FASTDDS_PROFILE=shm` 切換至 `/etc/ros/fastdds-shm.xml`（啟用 64MB Zero-Copy `SHM` + `127.0.0.1` UDPv4）；但外層與內層 `mig-podman` 互通時請維持 `/etc/ros/fastdds-localhost.xml`（UDPv4-only），除非明確加上 `MIG_PODMAN_SHARE_IPC=1`。
  - 單一 Pod 同 `ROS_DOMAIN_ID` 下 FastDDS Participant 上限約 120 個；複雜系統建議使用 **ROS 2 Composable Nodes** 共用單一 Participant。
  - 若使用 `docker compose` 啟動 ROS 2 服務，請於 `compose.yaml` 掛載 `/etc/ros/fastdds-localhost.xml:/etc/ros/fastdds-localhost.xml:ro` 並設定 `network_mode: host`、`FASTRTPS_DEFAULT_PROFILES_FILE` 與 `ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET`。
- **驗證本機通訊**：
  ```bash
  ros2 topic list
  ros2 run demo_nodes_cpp talker &
  ros2 run demo_nodes_cpp listener
  ```

---

## 2. ROS 2 MoveIt 2 機械手臂規劃套件

映像檔預裝 **MoveIt 2**（ROS 2 Jazzy）核心與開發套件：

- **預裝套件**：`moveit`、`moveit_py`、`moveit_servo`、`moveit_visual_tools`、`moveit_setup_assistant`、`moveit_resources_panda_moveit_config`。
- **快速驗證指令**：
  ```bash
  # 1. 檢查已安裝的 MoveIt 2 套件
  ros2 pkg list | grep moveit

  # 2. 驗證 MoveItPy Python 介面
  python3 -c "from moveit.planning import MoveItPy; print('MoveItPy OK')"

  # 3. 啟動 MoveIt Setup Assistant 或 Panda Demo
  ros2 launch moveit_setup_assistant setup_assistant.launch.py
  ros2 launch moveit_resources_panda_moveit_config demo.launch.py
  ```

---

## 3. Rootless Docker (`docker` / `mig-podman`) 與 B3 儲存

v3.0 在每個租戶 Pod 預設啟用 Rootless Podman（`docker` symlink 指向 `/usr/local/bin/mig-podman`）與 `podman.sock`（`DOCKER_HOST=unix:///run/user/1000/podman.sock`）。

- **B3 本機 `overlay` 儲存配置（`config/storage.conf`）**：
  - `driver = "overlay"`
  - `runroot = "/run/user/1000/containers"`（`1Gi` 記憶體 `tmpfs`）
  - `graphroot = "/home/dev/.local/share/containers/storage"`（**預設**：`60Gi` 節點本機 NVMe PVC `robot-local-path`，Pod 重啟保留映像；**舊版 B3**：`60Gi` 節點本機 `emptyDir`，嚴禁落於 NAS NFS）
  - 詳見 [B3 + NAS 開發者使用規範](b3-nas-developer-guide.md)。
- **GPU 與 `nvidia-smi` 穿透**：
  - `mig-podman` 會自動偵測宿主的 NVIDIA GPU / MIG 裝置並穿透至巢狀容器內，支援 `docker run --gpus all ...`。
  - Air-Gap 內網驗證方式（內部 Registry 鏡像）：
    ```bash
    docker run --rm --gpus all registry.internal:5000/nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi
    ```
- **解決 `cannot clone: Operation not permitted`**：
  - **Kubernetes (`charts/robot-workspace`)**：已自動套用 `podman-rootless-seccomp.json` 與 AppArmor 設定（Ubuntu 24.04+ 節點推薦 `Localhost/podman-rootless`）。
  - **本機 `docker run`**：需加上 `--security-opt seccomp="$(pwd)/charts/robot-workspace/files/podman-rootless-seccomp.json" --security-opt apparmor=unconfined` 與 6 個最小 Capabilities（`SETUID`, `SETGID`, `CHOWN`, `FOWNER`, `DAC_OVERRIDE`, `AUDIT_WRITE`）。
- **單一 UID Rootless 自動處理 `--user 0:0` 與 `podman build`**：
  - 維持 `/etc/subuid` 與 `/etc/subgid` 為空，`mig-podman` 自動注入 `--user 0:0` 與 `ignore_chown_errors = "true"`。
  - 在單一 UID 模式下執行 `docker build` / `podman build` 時，Ubuntu/Debian `apt-get` 預設會降權至 `_apt` 而失敗；請於 `Dockerfile` 的 `apt-get update` 前加入：
    ```dockerfile
    RUN echo 'APT::Sandbox::User "root";' > /etc/apt/apt.conf.d/99no-sandbox
    ```
  - 因 `mountTun: false`（不掛載 `/dev/net/tun`），`mig-podman build` 會自動注入 `--network=host` 與 `--security-opt label=disable`。
- **定期清理與快取管理（B3 + NAS cuRobo / Warp JIT 取捨）**：
  - 預設暫存快取落於 `/home/dev/.cache`（`10Gi` 本機 `emptyDir`，I/O 最快但 Pod 重建會清空，導致 Warp/cuRobo 重新冷編譯）。
  - 若需跨 Pod 重啟保存已編譯的 Warp / cuRobo JIT 快取，請明確設定環境變數指向持久化 NAS 目錄：
    ```bash
    export WARP_CACHE_DIR=/home/dev/.local/curobo_cache/warp
    export CUROBO_CACHE_DIR=/home/dev/.local/curobo_cache/curobo
    ```
    （此目錄位於個人 `40Gi` NAS PVC，超過 85% 會觸發告警；詳見 [B3 + NAS 開發者使用規範](b3-nas-developer-guide.md)）。
  - 請定期執行 `podman-prune-safe` 防止 `/home/dev/.local/share/containers` 超過 `60Gi`（預設 `pvc` 模式於 >85% 觸發 `RobotTenantContainersPvcUsageHigh`；`emptyDir` 模式於 >85% 觸發 `RobotTenantEmptyDirUsageHigh`）。
- **安全性與最小權限強化**：
  - 執行不受信任映像時可設定 `MIG_PODMAN_NO_X11=1 MIG_PODMAN_NO_GPU=1`。
  - 完整安全稽核請參閱 [Rootless Docker 安全性稽核與強化指南](rootless-docker-security.md)。

---

## 4. 宿主持續體與巢狀容器 ROS 2 通訊測試

由於外層租戶 Pod 與內層 Rootless 容器共享 Pod 本機網路（`127.0.0.1` UDPv4）與相同的 `ROS_DOMAIN_ID`，可直接透過 FastDDS 互通：

1. **在巢狀容器內啟動 Talker**：
   ```bash
   docker run --rm -it --network host \
     -e ROS_DOMAIN_ID=$ROS_DOMAIN_ID \
     -e RMW_IMPLEMENTATION=rmw_fastrtps_cpp \
     -e ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET \
     -e FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml \
     -v /etc/ros/fastdds-localhost.xml:/etc/ros/fastdds-localhost.xml:ro \
     registry.internal:5000/osrf/ros:jazzy-desktop ros2 run demo_nodes_cpp talker
   ```
2. **在桌面終端機（Outer）接收訊息**：
   ```bash
   ros2 run demo_nodes_cpp listener
   ```
   若能即時印出 `[INFO] [listener]: I heard: [Hello World: ...]`，即代表跨容器 FastDDS 通訊正常。

---

## 5. 三倉庫生態整合：`robot-skill` v3.3.0 與 `robot-curobo` v1.2.0

| 倉庫 | 版本 | 標籤 | 在本環境中的整合方式 |
| :--- | :---: | :--- | :--- |
| **`robot-infra`** | **v3.0.0** | `fritingo/robot-infra:v3.0.0`, `:minimal`, `:latest` | 固定帳號 `dev`（UID/GID `1000`）、ROS 2 Jazzy + MoveIt 2、FastDDS profiles、Rootless `mig-podman` |
| **`robot-skill`** | **v3.3.0** | `fritingo/robot-skill:v3`, `:v3.3.0`, `:latest` | 唯讀掛載於 `/opt/robot-skills`（ROX PVC）；於容器內執行 `python3 /opt/robot-skills/skills/robot-infra-orchestrator/scripts/env_preflight.py --pretty` 檢查 FastDDS / Podman / B3 掛載 |
| **`robot-curobo`** | **v1.2.0** | `fritingo/robot-curobo:v1`, `:v1.2.0`, `:latest` | 以 `mig-podman`（`--network=host`）解耦執行 cuRobo v2 + PyTorch CUDA；外層↔內層**強制維持 `/etc/ros/fastdds-localhost.xml`（`127.0.0.1` UDPv4-only，停用 SHM）**，即使外層已設定 `ROS_FASTDDS_PROFILE=shm` 亦不可將 SHM 跨出 Podman 邊界（除非另設 `MIG_PODMAN_SHARE_IPC=1`） |
