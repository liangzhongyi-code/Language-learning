# 2026-12-23-012：修正迷你學習模式拖曳時視窗縮成一球（v0.1.8）

## 基本資訊

- 日期／時區：2026-12-23（Asia/Taipei）
- 類型：修復／Windows 桌面外殼／前端互動防護
- 狀態：已發布（Workers `af968d89-39db-48be-a99c-963dfdb6c0fa`、GitHub Release `desktop-widget-v0.1.8`）
- 核准狀態與依據：使用者於 2026-12-23 回報在迷你學習模式答題完拖動視窗會縮成約 `103×109` 小球，要求修復
- change-id／規格：不適用（缺陷修復）
- 相關前次紀錄：[2026-12-23-010 修正簡易模式與完整視窗縮放尺寸記憶及多螢幕還原](2026-12-23-010-widget-persist-resize-v017.md)
- 分支／commit：`feature/add-cloud-sync`（本次提交同步納入）

## 需求與原因

1. 在 `v0.1.7` 以前，`apply_frameless_style` 與 `apply_mode` 對 `Mini` 模式（`288×366`）將 `min_size` 錯設為 `96×96`（`PET_MIN_SIZE`）、未設 `max_size`，且未停用 `WS_MAXIMIZEBOX`（`maximizable` 維持 `true`）；同時 `WindowEvent::Resized` 在 `Mini` 模式直接忽略不矯正。
2. 當使用者在 `Mini` 模式答完題後拖動視窗（特別是雙螢幕或靠近螢幕邊緣觸發 Windows Snap／還原事件），Windows `WM_GETMINMAXINFO` 允許把 `Mini` 視窗壓縮回接近 `96×96` 的大小（實測截圖 `103×109`），使 `mode-mini` 的工具列與頁籤擠成一球且無法自行復原。
3. 此外，Windows 無邊框拖曳結束時 `tao` 會補發 `WM_LBUTTONUP`，若滑鼠剛好停在按鈕上方可能誤觸點擊。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| `Mini` 模式視窗尺寸約束（`desktop-widget/src-tauri/src/lib.rs`） | `min_size = 96×96`、`max_size = None`、`maximizable = true` | `min_size = max_size = 288×366`、`resizable = false`、`maximizable = false` |
| `Pet` 模式視窗尺寸約束 | `min_size = 96×96`、`max_size = None`、`maximizable = true` | `min_size = 96×96`、`max_size = 640×640`、`resizable = true`、`maximizable = false` |
| `Mini` 模式拖曳或系統事件引發異常縮放 | `WindowEvent::Resized` 直接略過，視窗卡在縮小尺寸 | `ensure_mini_size` 與 `WindowEvent::Resized` 偵測偏離 `288×366` 超過 `2px` 立即鎖回 `288×366`；`widget_start_drag` 拖曳前亦先檢查矯正 |
| 模式切換順序（`apply_mode`／`setup`） | 先設舊／共用的 `min_size` 再 `set_size` | 先清除舊 `min/max` 約束 → 套用樣式 → `set_size` → 鎖定新模式 `min/max` 約束 |
| 前端拖曳結束與異常壓縮自癒（`assets/js/ui/widget-view.js`） | 無殘留點擊攔截、無 `Mini` 尺寸自癒；僅頂部工具列可拖曳 | 攔截無新 `mousedown` 的拖曳殘留 `click`；桌面 `Mini` 若視窗小於 `240×300` 自動呼叫 `setDesktopMode('mini')` 恢復；副標題列空白處亦可拖曳 |

## 規則、邊界與取捨

- 正常路徑：三種模式各有專屬邊界：`Pet`（`96×96`～`640×640`，不可最大化）、`Mini`（固定 `288×366`，不可縮放／不可最大化）、`Full`（最小 `360×480`，無上限，可最大化）。
- 空資料、失敗、取消、重試與競態：
  - 程式內部矯正尺寸全程包在 `programmatic_resize` `AtomicBool` 保護中，不會遞迴觸發事件或污染 `pet_width`/`pet_height`。
  - 忽略 `(0, 0)`、隱藏或最小化狀態，不干擾快捷鍵隱藏。
  - 前端 `suppressDragClick` 在下次新的 `mousedown` 時立刻歸零，避免吃掉拖曳完後立即進行的正常點擊；前端自癒設 `150ms` 防抖與 `600ms` 冷卻避免重複呼叫。
- 分級／語言／平台差異：原生視窗約束與矯正僅在 Windows Tauri 桌面外殼生效；網頁預覽模式不受影響。
- 為什麼採這個方案？放棄什麼？採原生 Win32 `WM_GETMINMAXINFO` 鎖定＋`WindowEvent::Resized` 矯正＋前端自癒三層防護，既讓舊版 `.exe` 連上新版 Workers 後也能即時彈回，又在新版 `v0.1.8` 從系統層杜絕變形。

## 影響範圍

- `desktop-widget/src-tauri/src/lib.rs`：新增 `mode_size_bounds`、`clear_size_bounds`、`apply_size_bounds`、`ensure_mini_size`，更新 `apply_frameless_style`、`apply_mode`、`widget_start_drag`、`setup`、`WindowEvent::Resized` 與 Rust 單元測試 `mini_mode_locks_size_bounds_to_prevent_drag_collapse`。
- `desktop-widget/src-tauri/Cargo.toml`、`desktop-widget/src-tauri/tauri.conf.json`、`desktop-widget/package.json`：版本號升至 `0.1.8`。
- `assets/js/ui/widget-view.js`：加入拖曳殘留點擊攔截、桌面 `Mini` 尺寸自癒防呆與 `.w-subbar` 空白拖曳區。
- `tests/browser/suites/widget.mjs`：補上模擬 `103×109` 壓縮觸發 `widget_set_mode('mini')` 自動復原的回歸案例。

## 資料相容、遷移與回復

- `widget-state.json` 與學習資料格式無變動，從 `v0.1.0`–`v0.1.7` 更新皆完整保留設定與 `pet_width`/`pet_height` 記憶。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-23 | `cargo test --manifest-path desktop-widget\src-tauri\Cargo.toml` | PASS（5/5 通過，含 `mini_mode_locks_size_bounds_to_prevent_drag_collapse`） | 未於自動化中驅動真實雙螢幕 Win32 拖曳 |
| 2026-12-23 | `node --test tests/widget-kana.test.js tests/structure.test.js`、`npm run check:preload` | PASS（32/32、preload 28 頁） | 不含全站其他單元測試 |
| 2026-12-23 | `node tests/browser/run.mjs --suite widget` | PASS（含模擬 `103×109` 壓縮自癒與拖曳後即時開設定） | 瀏覽器層模擬桌面橋接 |
| 2026-12-23 | `npx.cmd wrangler deploy` | PASS（Workers Version `af968d89-39db-48be-a99c-963dfdb6c0fa`） | — |
| 2026-12-23 | Tauri 簽章建置 `v0.1.8` 並發布 GitHub Release `desktop-widget-v0.1.8` | PASS（產出 `3.60 MiB` 簽章安裝包並驗證 `latest.json`） | 待使用者點擊一鍵更新至 `v0.1.8` 實測雙螢幕拖曳 |

## 未完成項目與發布狀態

- 尚待處理：使用者於桌寵「設定 → 檢查更新」升級至 `v0.1.8` 實測拖曳手感。
- 提交／發布證據：Workers Version `af968d89-39db-48be-a99c-963dfdb6c0fa`；GitHub Release `desktop-widget-v0.1.8`；本批次 commit 推送至 `feature/add-cloud-sync`。

## 後續更正／取代

無。
