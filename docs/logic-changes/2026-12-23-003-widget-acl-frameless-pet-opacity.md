# 邏輯變更紀錄：修復桌寵遠端指令 ACL、移除外框與捲軸、縮至 96×96 極小態並支援 0% 透明度

- 日期：2026-12-23
- 流水號：2026-12-23-003
- 狀態：已驗證並部署 Workers（Version `8c6607f3-5db0-48e2-aae2-445c91933451`）；Windows v0.1.2 安裝包於本機簽章重建；未合併 `main`
- 關聯紀錄：延續 [2026-12-22-007 角落迷你學習模式與 Windows 桌寵外殼](2026-12-22-007-desktop-corner-widget.md)、[2026-12-23-001 桌寵最小模式右箭頭與自由錄製快捷鍵](2026-12-23-001-widget-arrow-and-custom-shortcut.md)

## 需求與原因

使用者於 Windows 實裝 `v0.1.1` 後回報以下異常與體驗問題：
1. 切換桌寵小模式後視窗沒有縮小，仍維持迷你模式大小，且無法順利展開回設定／學習介面。
2. 視窗外圈出現矩形細框、頂部白線與右側捲軸。
3. 設定抽屜內的「左上／右上／左下／右下」貼角定位與視窗拖曳皆無反應。
4. 待機透明度下限希望由 35% 放寬至 0%，且確認設定抽屜內所有功能皆可正常運作。

經排查 Tauri 2.13.1 原始碼（`src/webview/mod.rs`），根本原因如下：
- **遠端來源 App ACL 缺漏**：Tauri 2.13.1 對非本機來源（`https://lang-learn.lang-learn.workers.dev/*`）呼叫自訂 App 命令強制要求顯式 ACL 授權；先前 `capabilities/widget.json` 僅列插件權限，未宣告 11 個自訂 `widget_*` 命令，導致所有原生 IPC 命令（縮放、貼角、拖曳、置頂、自啟、快捷鍵、隱藏、檢查更新）在執行期遭拒，而 `widget-bridge.js` 吞掉初始錯誤造成畫面誤判已連線但功能全數失效。
- **Windows DWM 邊框與捲軸**：`tauri.conf.json` 預設啟用 `shadow: true`，在無邊框透明視窗上觸發 Windows 11 DWM 畫出矩形外框與頂部白線；WebView2 預設背景未設透明且 `html` 層未套用透明與 `overflow: hidden`，加上 `.w-stage` 內距造成捲軸。
- **桌寵尺寸與展開入口**：舊版桌寵態 `124×124` 偏大且下方按鈕僅懸停顯示，未提供固定展開入口或雙擊展開。

## 變更前後

| 面向 | 變更前（v0.1.1） | 變更後（v0.1.2） |
|---|---|---|
| 遠端來源 IPC 權限 | 僅列插件權限；11 個 `widget_*` 在遠端網址全數遭 Tauri ACL 拒絕 | 新增 `permissions/widget-commands.toml` 定義 `allow-widget-commands` 並掛載於 `capabilities/widget.json`，附 Rust 單元測試驗證官方網域允許、非白名單拒絕 |
| 無邊框外框與捲軸 | `shadow` 預設 `true`，WebView2 背景未透明、`html` 未透明且有 `4px` 留白與捲軸 | `tauri.conf.json` 設 `shadow: false`、`minWidth/minHeight: 72`；Rust 設 `Color(0,0,0,0)` 透明背景；`BRIDGE_INIT_SCRIPT` 與 CSS 讓 `html.is-desktop-widget` 全透明無捲軸無外距 |
| 桌寵極小模式尺寸與展開 | `124×124`，僅懸停出現底部列 | 縮小至 `96×96` 緊貼字母；右上常駐微透明 `⤢` 展開鈕、懸停顯示 `🔊 / → / 展開` 列，並支援**雙擊任意空白處**展開回迷你學習與設定介面 |
| 視窗拖曳與縮放錨點 | `mousedown` 直接拖曳（易吃掉點擊）、縮放固定錨定右下角、拖曳時高頻寫檔 | 改為 `4px` 移動門檻觸發 `widget_start_drag`（同時支援設定抽屜標題列拖曳）；`apply_mode` 依視窗所在象限自動錨定最近角落；`Moved` 存檔節流 `350ms` 並於失焦／關閉補存 |
| 待機透明度 | 下限 35%（滑桿 `35–100%`），且 `:focus-within` 易鎖住不淡化 | 放寬下限至 **0%**（滑桿 `0–100%`），拖動即時更新數值且自動啟用淡化；滑鼠移開時自動釋放按鈕焦點，確保 0% 立即生效且移回或按快捷鍵即恢復 |
| 設定項目回饋 | 貼角、置頂、開機自啟、切模式失敗時無狀態提示或直接中斷 | 全數桌面控制項加上明確的成功／失敗回饋訊息與安全錯誤處理；尚無雲端 Release JSON 時回報清楚繁中說明 |

## 規則與邊界

- **安全邊界不放寬**：`allow-widget-commands` 僅套用於 `widget` capability（限 `main` 視窗與 `local`／`https://lang-learn.lang-learn.workers.dev/*`），且 Rust 端每個命令仍保留 `ensure_trusted_caller` 雙重驗證；第三方網域（含 Google OAuth 頁面）無法呼叫任何桌寵命令。
- **0% 透明度防走失**：僅調整 CSS `opacity`，不設 `pointer-events: none` 與 `set_ignore_cursor_events`，滑鼠移回角落、按自訂全域快捷鍵或點擊系統匣圖示皆可立即恢復顯示。
- **不暴露 `window.__TAURI__`**：維持 `withGlobalTauri: false`，僅透過受信任網域注入的 `window.__LANG_LEARN_WIDGET__` 橋接，不影響全站 IndexedDB 與雲端同步。

## 取捨

- 採用顯式 `permissions/widget-commands.toml` 集中宣告 11 個自訂命令，而非自動產生 22 份分散的 `allow-*/deny-*` 檔案，讓權限審查一眼看清且避免誤放寬。
- 桌寵大小取 `96×96` logical px，在「緊貼字母再大一點」與「能放下發音／下一字／展開三顆可點擊按鈕」間取得平衡。

## 影響檔案

- `desktop-widget/src-tauri/permissions/widget-commands.toml`（新增）
- `desktop-widget/src-tauri/capabilities/widget.json`
- `desktop-widget/src-tauri/tauri.conf.json`
- `desktop-widget/src-tauri/Cargo.toml`
- `desktop-widget/package.json`
- `desktop-widget/src-tauri/src/state.rs`
- `desktop-widget/src-tauri/src/lib.rs`
- `assets/js/core/widget-kana.js`
- `assets/js/ui/widget-view.js`
- `assets/css/layout-widget.css`
- `tests/widget-kana.test.js`
- `tests/browser/suites/widget.mjs`

## 資料相容、遷移與回復

- `lang-learn.widget.v1` 與 `widget-state.json` 結構維持 `schemaVersion: 1`；既有設定檔無縫沿用，`idleOpacity` 僅放寬有效下限從 `0.35` 至 `0`，不改動既有使用者的非 0 透明度值。
- 覆蓋安裝 `語言學習桌寵_0.1.2_x64-setup.exe` 會沿用相同 `identifier` 與 `AppData` 資料，不遺失學習進度與登入工作階段。

## 驗證指令與實際結果

- `node --test tests/widget-kana.test.js tests/structure.test.js tests/theme.test.js tests/app-assets.test.js`：70/70 通過（含 0% 透明度邊界與全站 28 頁結構檢查）。
- `npm run check:preload`：`PASS preload 28 頁`。
- `node tests/browser/run.mjs --suite widget`：`PASS widget`（驗證 0% 透明度即時更新、96×96 桌寵尺寸、雙擊展開、`⤢` 展開、桌面模式零捲軸、4px 拖曳門檻，以及四角定位／置頂／自啟／快捷鍵／檢查更新／隱藏／縮放全部指令呼叫）。
- `cargo test`（於 `desktop-widget/src-tauri`）：4/4 通過，包含新增 `acl_tests::remote_workers_origin_is_allowed_all_widget_commands` 實際驗證編譯後的 `RuntimeAuthority` 允許官方 Workers 網域呼叫全數 11 個指令並拒絕非白名單網域。
- `npx wrangler deploy`：成功部署至 `https://lang-learn.lang-learn.workers.dev`（Version ID `8c6607f3-5db0-48e2-aae2-445c91933451`）。
- Windows `v0.1.2` NSIS 簽章建置：驗證建置輸出與 `.sig` 檔存在。

## 未完成項目

- GitHub Actions Secret（`TAURI_SIGNING_PRIVATE_KEY`）與首版 `widget-v*` GitHub Release 尚未建立，故自動更新目前會友善提示「雲端尚未發布新版本安裝檔」，待正式發布 GitHub Release 後即可啟用一鍵線上升級。
- 尚未於使用者實體桌面完成 `v0.1.2` 覆蓋安裝後的視覺與 0% 透明度實機手感驗收。
