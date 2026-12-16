# ROS 2 FastDDS 與 Rootless Docker 指南

## 1. ROS 2 預設 FastDDS 配置（單 Pod 本機通訊，無跨 Pod）

本環境採用 **ROS 2 Jazzy**，預設 RMW 為 `rmw_fastrtps_cpp`（僅限單一 Pod 內通訊，不跨 Pod），並搭配 `ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET` 與 `/etc/ros/fastdds-localhost.xml`（設定 `interfaceWhiteList: 127.0.0.1`、`useBuiltinTransports=false` 與 `16MB` UDPv4 socket buffer），確保 Outer Pod 與 Rootless Podman 在各自隔離的 `/dev/shm` 下穩定互通，同時避免同 Node 多租戶干擾實體網卡與 CNI。

- **多用戶隔離**：透過 `user.rosDomainId` 為不同用戶指定獨立的 `ROS_DOMAIN_ID`（建議 `0..101`，避免落入 Linux ephemeral port 範圍）。
- **高頻影像 / 複雜系統優化（Opt-in SHM）**：
  - 若同 Pod 內需執行 Isaac Sim 多相機 + MoveIt 2 + Nav2 等高頻大頻寬系統，可設定 `ROS_FASTDDS_PROFILE=shm` 切換至 `/etc/ros/fastdds-shm.xml`（啟用 64MB Zero-Copy `SHM` + `127.0.0.1` UDPv4）；若同時需與 Rootless Podman 互通，請於 `docker run` 加上 `MIG_PODMAN_SHARE_IPC=1`。
  - 單一 Pod 同 `ROS_DOMAIN_ID` 下 FastDDS Participant 上限約 120 個；複雜系統建議使用 **ROS 2 Composable Nodes** 共用單一 Participant。
  - 若使用 `docker compose` 啟動 ROS 2 服務，請於 `compose.yaml` 手動掛載 `/etc/ros/fastdds-localhost.xml:/etc/ros/fastdds-localhost.xml:ro` 並設定 `network_mode: host`、`FASTRTPS_DEFAULT_PROFILES_FILE` 與 `ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET`。
- **驗證本機通訊**：
  ```bash
  ros2 topic list
  ros2 run demo_nodes_cpp talker &
  ros2 run demo_nodes_cpp listener
  ```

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

## 3. Rootless Docker (`docker` / `mig-podman`)

啟用 `rootlessDocker.enabled=true` 後，容器內會提供 `docker` 指令（底層由 `mig-podman` 驅動），支援在非特權 Pod 內執行巢狀容器。

- **GPU 與 `nvidia-smi` 穿透**：
  - `mig-podman` 會自動偵測宿主的 NVIDIA GPU / MIG 裝置並穿透至巢狀容器內，支援 `docker run --gpus all ...`。
  - 驗證方式：
    ```bash
    docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi
    ```
- **解決 `cannot clone: Operation not permitted`**：
  - Rootless Podman 建立 User Namespace 時需要放寬 `clone` 系統呼叫與 AppArmor 限制。
  - **Helm**：啟用 `rootlessDocker.enabled=true` 時會自動套用 `podman-rootless-seccomp.json` 與 `appArmorProfile.type=Unconfined`。
  - **本機 `docker run`**：需加上 `--security-opt seccomp="$(pwd)/charts/robot-infra/files/podman-rootless-seccomp.json" --security-opt apparmor=unconfined` 與必要 Capabilities（`SETUID`, `SETGID`, `CHOWN`, `FOWNER`, `DAC_OVERRIDE`, `AUDIT_WRITE`）。
- **無 Volume 時自動 `vfs` 降級與儲存建議**：
  - 建議為 Rootless Docker 掛載獨立 PVC（`rootlessDocker.storage`，預設 `20Gi`）以使用 `overlay` 儲存驅動，避免 `vfs` 複製整層映像檔造成慢速與空間膨脹。
  - 若未掛載持久化 Volume（例如純 `emptyDir` 環境），`mig-podman` 會自動降級為 `vfs` 驅動，確保容器仍可正常啟動。
  - 執行 CUDA / Warp / cuRobo 等任務時，建議將 JIT 快取目錄（例如 `~/.cache/warp`、`~/.nv/ComputeCache`）掛載至持久化路徑，避免每次重建容器重複編譯。
- **單一 UID Rootless 自動處理 `--user 0:0`**：
  - 在單一 UID（無 subuid/subgid）Rootless 模式下，`mig-podman` 會自動注入 `--user 0:0`，讓預設使用非 root `USER` 的映像（包括 `fritingo/robot-infra:minimal`）也能正常執行，不會發生 `setresgid` 錯誤。
- **單一 UID `podman build` 與網路自動處理**：
  - 在單一 UID 模式下執行 `docker build` / `podman build` 時，Ubuntu/Debian `apt-get` 預設會降權至 `_apt` 使用者而失敗；請於 `Dockerfile` 的 `apt-get update` 前加入：
    ```dockerfile
    RUN echo 'APT::Sandbox::User "root";' > /etc/apt/apt.conf.d/99no-sandbox
    ```
  - 若 Pod 未掛載 `/dev/net/tun`（例如 `rootlessDocker.mountTun: false`）且未手動指定 `--network`/`--net`，`mig-podman build` 會自動注入 `--network=host` 與 `--security-opt label=disable` 以繞過 `pasta` 失敗。

- **安全性與最小權限強化**：
  - 若需限制巢狀容器存取 X11 或 GPU，可設定 `MIG_PODMAN_NO_X11=1` 與 `MIG_PODMAN_NO_GPU=1`；若不需要 slirp4netns TUN 介面，可於 Helm 設定 `rootlessDocker.mountTun: false`。
  - 完整安全稽核、seccomp/AppArmor 說明與強化建議請參閱 [Rootless Docker 安全性稽核與強化指南](rootless-docker-security.md)。

## 4. 宿主持續體與巢狀容器 ROS 2 通訊測試

由於兩者共享本機網路（`127.0.0.1` UDPv4）與相同的 `ROS_DOMAIN_ID`，宿主持續體（outer）與 Rootless Docker 內（inner）可直接透過 FastDDS 互通：

1. **在巢狀容器內啟動 Talker**：
   ```bash
   docker run --rm -it --network host \
     -e ROS_DOMAIN_ID=$ROS_DOMAIN_ID \
     -e RMW_IMPLEMENTATION=rmw_fastrtps_cpp \
     osrf/ros:jazzy-desktop ros2 run demo_nodes_cpp talker
   ```
2. **在桌面終端機（Outer）接收訊息**：
   ```bash
   ros2 run demo_nodes_cpp listener
   ```
   若能即時印出 `[INFO] [listener]: I heard: [Hello World: ...]`，即代表跨容器 FastDDS 通訊正常。
