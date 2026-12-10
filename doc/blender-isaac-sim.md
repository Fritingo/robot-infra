# Blender 4.5 LTS 與 Isaac Sim 6.2 指南

## 1. Blender 4.5 LTS 與 MCP 整合

映像檔內建 **Blender 4.5 LTS** 與 **Node.js 22 LTS**（含 `npm` / `npx`），可直接進行 3D 建模、USD 資產匯出與 AI 輔助控制。

- **USD 匯出**：於 Blender 中選擇 `File -> Export -> Universal Scene Description (.usd/.usda/.usdc)`，即可匯出供 Isaac Sim 載入的場景或機器人模型。
- **啟動 Blender MCP**：
  ```bash
  blender-mcp-launch
  ```
  該腳本會自動啟動 Blender 並載入 MCP 擴充套件，方便外部 MCP Client（或透過 `npx`）進行自動化場景操作。

## 2. Isaac Sim 6.2 唯讀掛載與啟動

透過 `storage.sharedIsaacPvc` 與 `storage.sharedIsaacAssetsPvc`，多用戶可共享同一份 Isaac Sim 6.2 主程式與資產庫（建議以 `ReadOnlyMany` 或唯讀掛載避免多 Pod 寫入衝突）。

使用內建的 `launch-isaac-sim` 包裝腳本啟動（會自動設定快取目錄至用戶家目錄並處理 GPU/ROS 2 環境）：

- **GUI 桌面模式**（需搭配 Selkies 或 XRDP）：
  ```bash
  launch-isaac-sim
  ```
- **Headless 無頭模式**（適合遠端串流或背景模擬）：
  ```bash
  launch-isaac-sim --headless
  ```
- **Python 腳本模式**：
  ```bash
  launch-isaac-sim --python /path/to/your_script.py
  ```

> **Selkies `LD_PRELOAD` 相容性說明**：容器預設停用 Selkies 的 `LD_PRELOAD` interposers（`SELKIES_ENABLE_INTERPOSERS=false`），以避免 `selkies_input_interposer.so` 攔截 `__xstat` 導致 Isaac Sim 6.2 在 Vulkan RTX 初始化（`libnvidia-ngx`）時發生 SIGSEGV；因此無論透過 `launch-isaac-sim` 或直接執行 `/opt/isaac-sim/isaac-sim.sh` 皆可正常於 Selkies 桌面啟動。若需使用瀏覽器虛擬手把或虛擬攝影機，可設定 `SELKIES_ENABLE_INTERPOSERS=true` 重新啟用（`launch-isaac-sim` 仍會防禦性移除相關 interposers）。

## 3. `isaacsim.ros2.bridge` 與宿主 ROS 2 FastDDS 通訊

`launch-isaac-sim` 會自動配置與系統一致的 `RMW_IMPLEMENTATION=rmw_fastrtps_cpp` 與 `FASTRTPS_DEFAULT_PROFILES_FILE`（指向 `fastdds-localhost.xml`），確保 `isaacsim.ros2.bridge` 與桌面上的 ROS 2 Jazzy 節點直接互通：

1. 在 Isaac Sim 中啟用 `isaacsim.ros2.bridge` 擴充套件並啟動模擬。
2. 於桌面終端機執行 `ros2 topic list`，即可看到來自 Isaac Sim 的 `/clock`、`/tf` 或感測器話題。
