# 邏輯變更紀錄：修正簡易模式與完整視窗縮放尺寸記憶、防止切模式與隱藏歸零及多螢幕位置還原（v0.1.7）

- 日期：2026-12-23
- 流水號：2026-12-23-010
- 狀態：已驗證並發布 GitHub Release `desktop-widget-v0.1.7`；未合併 `main`
- 關聯紀錄：延續 [2026-12-23-008 簡易模式可拉大小與外部快速登入](2026-12-23-008-simple-mode-resize-tts-fast-login.md)

## 需求與原因

使用者回報在 `v0.1.6` 拉好視窗大小後，切換模式或重新開啟時仍需重新拖拉尺寸。

經查 `desktop-widget/src-tauri/src/lib.rs` 發現三處造成尺寸記憶被蓋掉的根因：
1. **切模式時序覆寫**：`apply_mode` 先呼叫 `window.set_size(...)` 才更新 `current_mode`，從簡易模式展開回迷你模式（`288×366`）時，Windows 同步觸發的 `WindowEvent::Resized(288, 366)` 在 `current_mode` 仍為 `Pet` 的瞬間覆寫了 `pet_width`／`pet_height`。
2. **隱藏／最小化歸零**：Windows 隱藏或最小化視窗時可能觸發 `Resized(0, 0)`，經下限夾限後把原本拉好的尺寸重置回 `96×96`。
3. **完整視窗未記憶大小＋多螢幕還原偏移**：完整網站模式每次都重置回 `1160×820`；重開時未先依多螢幕清單比對上次座標所在螢幕。

## 變更前後

| 面向 | 變更前（v0.1.6） | 變更後（v0.1.7） |
|---|---|---|
| 簡易模式尺寸記憶 | 切回迷你或隱藏時易被 `Resized(288, 366)` 或 `Resized(0, 0)` 覆寫 | 切離前先呼叫 `capture_current_resizable_size` 寫入 `pet_width`/`pet_height`；導入 `programmatic_resize: AtomicBool` 保護並先切 `current_mode` 再 `set_size`；`WindowEvent::Resized` 略過程式縮放、`(0, 0)`、隱藏與最小化狀態 |
| 完整網站視窗尺寸記憶 | 每次展開固定為 `1160×820` | `WidgetPrefs` 新增 `full_width`／`full_height`（`#[serde(default)]`，夾限 `360–3840 × 480–2160`），展開完整網站自動還原上次拉好的大小 |
| 多螢幕位置還原 | 啟動時一律以主螢幕工作區夾限 | 啟動時先從 `available_monitors()` 找到包含上次 `(x, y)` 的螢幕工作區再夾限，避免副螢幕視窗被拉回主螢幕 |

## 規則與邊界

- 簡易模式尺寸夾限維持 `96×96` 至 `640×640`；完整視窗在最大化狀態下不覆寫普通視窗記憶尺寸。
- 隱藏（快捷鍵／系統匣／設定按鈕）、切換模式、失焦與關閉視窗時都會同步補存尺寸與座標到 `widget-state.json`。

## 取捨

- 以 `AtomicBool` 保護程式觸發的 `set_size`，避免依賴不同 Windows 版本的事件排程順序，確保跨模式切換絕不互相汙染記憶尺寸。

## 影響檔案

- `desktop-widget/package.json`、`desktop-widget/src-tauri/Cargo.toml`、`desktop-widget/src-tauri/Cargo.lock`、`desktop-widget/src-tauri/tauri.conf.json`
- `desktop-widget/src-tauri/src/state.rs`
- `desktop-widget/src-tauri/src/lib.rs`

## 資料相容、遷移與回復

- `widget-state.json` 維持 `schemaVersion: 1`，新增可選欄位 `full_width`／`full_height` 均設 `#[serde(default)]`，向下相容舊設定檔。

## 驗證指令與實際結果

- `cargo test`（於 `desktop-widget/src-tauri`）：4/4 通過（含 `clamp_pet_size`、`clamp_full_size` 與全部 13 項指令 ACL 驗證）。
- `tauri build`（簽章建置 `v0.1.7`）：產出 `語言學習桌寵_0.1.7_x64-setup.exe` 與 `.sig`。
- GitHub Release `desktop-widget-v0.1.7` 發布並驗證 `releases/latest/download/latest.json` 回傳 `0.1.7`。

## 未完成項目

- 待使用者於桌寵點「檢查更新 → 立即更新 v0.1.7」實機確認來回切換簡易／迷你／完整模式皆穩定保留尺寸。
