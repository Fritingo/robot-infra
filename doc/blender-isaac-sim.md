# Blender 4.5 LTS 與 Isaac Sim 6.2 指南（v3.0）

## 1. Blender 4.5 LTS 與 MCP 整合

映像檔內建 **Blender 4.5 LTS** 與 **Node.js 22 LTS**（含 `npm` / `npx`），可直接進行 3D 建模、USD 資產匯出與 AI 輔助控制（MCP 埠 `9876`）。

- **USD 匯出**：於 Blender 中選擇 `File -> Export -> Universal Scene Description (.usd/.usda/.usdc)`，匯出至個人持久化 NAS 目錄 `/home/dev/...`，供 Isaac Sim 載入。
- **啟動 Blender MCP**：
  ```bash
  blender-mcp-launch
  ```
  該腳本會自動啟動 Blender 並載入 MCP 擴充套件，方便自動化場景操作與幾何稽核。
- **共享技能資源**：團隊共享唯讀 ROX PVC 掛載於 **`/opt/robot-skills`**（環境變數 `ROBOT_SKILL_DIR=/opt/robot-skills`），可直接呼叫內建 Blender / Isaac / ROS 2 驗證工具。

---

## 2. Isaac Sim 6.2 唯讀資產掛載與啟動（B3 + NAS）

在 v3.0 B3 + NAS 架構下：
- 團隊共享離線資產庫以 `ReadOnlyMany` (ROX) PVC 唯讀掛載於 **`/opt/isaac-assets`**（環境變數 `ISAAC_ASSETS_RO_DIR=/opt/isaac-assets`）；若將共享主程式放於 `/opt/isaac-sim` 或 `/opt/isaac-assets/isaac-sim-6.2`，可透過 `ISAAC_SIM_RO_DIR` 指定（詳見 [從零開始完整建置與部署手冊 §4.4](from-zero-deployment-guide.md)）。
- 個人 Shader / Warp / Kit 執行期快取導向節點本機 `emptyDir`（`/home/dev/.cache` `10Gi` 或 `/tmp` `8Gi`），避免高 IOPS 寫入打爆共用 NAS NFS。可使用環境變數覆寫：`ISAAC_CACHE_ROOT`、`ISAAC_KIT_PORTABLE_ROOT`、`ISAAC_XDG_ROOT`（另見 [B3 + NAS 開發者使用規範](b3-nas-developer-guide.md) 之容器儲存雙模式說明）。

使用內建的 `launch-isaac-sim` 包裝腳本啟動：

- **GUI 桌面模式**（透過 Selkies X11 / XFCE4 或 XRDP）：
  ```bash
  launch-isaac-sim
  ```
- **Headless 無頭模式**（適合遠端 API `:8226` 或背景模擬）：
  ```bash
  launch-isaac-sim --headless
  ```
- **Python 腳本模式**：
  ```bash
  launch-isaac-sim --python /home/dev/projects/your_script.py
  ```

> **Selkies `LD_PRELOAD` 相容性說明**：容器預設停用 Selkies 的 `LD_PRELOAD` interposers（`SELKIES_ENABLE_INTERPOSERS=false`），以避免 `selkies_input_interposer.so` 攔截 `__xstat` 導致 Isaac Sim 6.2 在 Vulkan RTX 初始化（`libnvidia-ngx`）時發生 SIGSEGV；因此無論透過 `launch-isaac-sim` 或直接執行 `/opt/isaac-sim/isaac-sim.sh` 皆可正常於 Selkies X11 桌面啟動。若需使用瀏覽器虛擬手把或虛擬攝影機，可設定 `SELKIES_ENABLE_INTERPOSERS=true` 重新啟用（`launch-isaac-sim` 仍會防禦性移除相關 interposers）。

---

## 3. `isaacsim.ros2.bridge` 與宿主 ROS 2 FastDDS 通訊

`launch-isaac-sim` 會自動配置與系統一致的 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp` 與 `FASTRTPS_DEFAULT_PROFILES_FILE`（預設指向 `/etc/ros/fastdds-localhost.xml`；若外層同 Pod 需高頻多相機零拷貝傳輸，可設定 `ROS_FASTDDS_PROFILE=shm` 切換至 `/etc/ros/fastdds-shm.xml`）：

1. 在 Isaac Sim 中啟用 `isaacsim.ros2.bridge`（或啟動時設定 `ISAAC_ENABLE_ROS2_BRIDGE=1`）並開始模擬。
2. 於桌面終端機執行 `ros2 topic list`，即可看到來自 Isaac Sim 的 `/clock`、`/tf` 與感測器話題。
