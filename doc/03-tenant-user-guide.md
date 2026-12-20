# 03. 租戶與開發者使用手冊

本手冊說明進入 `robot-infra` **v3.0.0** 租戶桌面（固定帳號 `dev`，UID/GID `1000`）後的連線方式、儲存規則、Rootless Podman、ROS 2 Jazzy、Blender 4.5 MCP 與 Isaac Sim 6.2 操作規範。

---

## 1. 連線入口（純內網 HTTP-only，無 HTTPS）

| 服務 | 入口 | 備註 |
|---|---|---|
| **Selkies X11 (XFCE4)** | `http://<user>.robot.internal/` | 預設 HTTP Basic Auth（`<user>-auth` Secret）；支援 `websockets`（含 `jpeg` 保底）與 `webrtc`（獨立 `udpMuxPort` `59001–59100`） |
| **原生 RDP（推薦）** | `rdp.robot.internal:3389` | 經 `rdp-router` 單一入口分流；填 `Load balance info: <user>`，或直接匯入管理員以 `./scripts/fleet-ctl.sh export-rdp-profiles` 產出的 `<user>.rdp` / `<user>.remmina` |
| **RDP WebSocket 保底** | `ws://<user>.robot.internal/rdp` | 僅供無直連 `3389` 網路時搭配 `websocat` 使用 |
| **SSH / SSH-WS** | `<node>:${SSH_PORT:-2222}` 或 `ws://<user>.robot.internal/ssh` | Host Keys 持久化於 `/home/dev/.ssh/host_keys` |

---

## 2. 儲存架構與配額（7 條掛載）

| 路徑 | 預設類型與容量 | 重啟後保留 | 說明 |
|---|---|---|---|
| `/home/dev` | NAS NFS PVC (`40Gi` 起，`nas_gi`) | 是 | 程式碼、Git、`.ssh/host_keys`、**cuRobo/Warp JIT 快取** `/home/dev/.local/curobo_cache/{warp,curobo}` |
| `/opt/isaac-assets` | 共用 NAS ROX PVC | 是（唯讀） | 離線 Isaac Sim 資產（嚴禁寫入） |
| `/opt/robot-skills` | 共用 NAS ROX PVC | 是（唯讀） | 共用 Agent Skill 外掛（嚴禁寫入） |
| `/opt/isaac-sim`（選配） | 共用 NAS ROX PVC | 是（唯讀） | 當 `defaults.storage.isaacSim.enabled=true` 時掛載 |
| `/home/dev/.local/share/containers` | `robot-local-path` 本地 PVC（預設 `60Gi`，可依 `containers_gi` 個人調整） | 同節點保留（`emptyDir` 模式清空） | Rootless Podman `overlay` `graphroot`；**嚴禁掛在 NFS** |
| `/home/dev/.cache` | 本地 `emptyDir` (`10Gi`) | **否** | VS Code / 瀏覽器 / pip / shader 暫存 |
| `/tmp` | 本地 `emptyDir` (`8Gi`) | **否** | 系統與 `supervisord` log |
| `/dev/shm` | Memory `tmpfs` (`4Gi`) | **否** | ROS 2 FastDDS SHM / Chrome |
| `/run/user/1000` | Memory `tmpfs` (`1Gi`) | **否** | `podman.sock`、動態 XRDP TLS key (`0600`) |

> 清理容器映像與 build cache 請使用 `podman-prune-safe`，避免超過個人 `containers_gi` 上限。

---

## 3. Rootless Podman 與 `docker compose`

- 所有容器命令請透過 `mig-podman`（映像內已 symlink 為 `/usr/local/bin/docker`）。
- 預設 `mountTun: false`，因此 `docker compose` 與 `docker run` 一律使用 **`--network=host`**（Compose 中設定 `network_mode: host`）。
- Air-Gap 映像來源自動透過 `/etc/containers/registries.conf` 導向內網 Registry。

---

## 4. ROS 2 Jazzy 與 FastDDS

- 預設環境變數：
  - `RMW_IMPLEMENTATION=rmw_fastrtps_cpp`
  - `ROS_AUTOMATIC_DISCOVERY_RANGE=SUBNET`
  - `FASTRTPS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml`
  - `FASTDDS_DEFAULT_PROFILES_FILE=/etc/ros/fastdds-localhost.xml`
- 外層 Pod（Isaac Sim 6.2）與內層 `mig-podman`（如 `robot-curobo`）**必須**維持 `127.0.0.1` UDPv4-only 的 `fastdds-localhost.xml`（勿混用 SHM，除非明確設定 `MIG_PODMAN_SHARE_IPC=1`）。
- 外層同 Pod 內多節點若需 Zero-Copy SHM，可 opt-in 設定 `ROS_FASTDDS_PROFILE=shm`。

---

## 5. Blender 4.5 MCP 與 Isaac Sim 6.2

- **Blender MCP**：執行 `blender-mcp-launch` 啟動 TCP `127.0.0.1:9876`。
- **Isaac Sim 6.2**：一律使用 `launch-isaac-sim` 啟動（自動帶入 `--portable-root "$ISAAC_KIT_PORTABLE_ROOT"` 與離線 `ISAACSIM_ASSET_ROOT=/opt/isaac-assets`），所有可寫快取位於 `/home/dev/.isaac-sim-6.2`。
