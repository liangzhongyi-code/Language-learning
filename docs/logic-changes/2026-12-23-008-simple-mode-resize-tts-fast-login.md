# 邏輯變更紀錄：修復窄視窗面板破圖、補齊日文語音備援、簡易模式可拉大小與外部瀏覽器快速登入（v0.1.6）

- 日期：2026-12-23
- 流水號：2026-12-23-008
- 狀態：已驗證並部署遠端 D1、Workers 與 GitHub Release `desktop-widget-v0.1.6`；未合併 `main`
- 關聯紀錄：延續 [2026-12-23-007 桌寵啟動強制清舊快取與強化 F13](2026-12-23-007-widget-cache-flush-pet-clean-f13.md)

## 需求與原因

使用者回饋四類實機問題與升級需求：
1. **窄視窗破圖**：在完整網站窄視窗點開「設定」面板時，面板左半部切出螢幕外；需一併盤點其餘頁面是否變形或水平溢出。
2. **桌寵發音無聲與僅顯示漢字**：Windows 若未安裝系統日文語音包（`ja-JP`），Edge WebView2 的 `speechSynthesis` 無日文語音導致點 `🔊` 無聲；且 N5 單字在精簡模式只顯示漢字＋中文，漏掉平假名讀音。
3. **「桌寵模式」改版為「簡易模式」**：閒置時隱藏所有按鈕只留純淨學習內容、放大主字與下方假名／片假名對照，並支援手動拖拉邊緣自由調整大小（最小下限為原 `96×96`）且記憶尺寸。
4. **外部瀏覽器快速登入與雲端進度連動**：透過系統預設瀏覽器（Chrome／Edge）一鍵完成 Google 登入，免在 WebView2 重打帳密，並在桌寵設定顯示登入帳號、同步狀態與雙向作答紀錄回寫。

## 變更前後

| 面向 | 變更前（v0.1.5） | 變更後（v0.1.6） |
|---|---|---|
| 全站下拉面板與窄視窗防破圖 | `.appearance-panel`／`.cloud-menu-panel`／`.nav-more-menu` 固定 `right: 0`，窄視窗左半切出；`/ja/grammar.html` 在 480px 水平溢出 6px | `@media (max-width: 820px)` 改相對導覽列展開，並於 `appearance.js`／`nav.js`／`cloud-view.js` 動態以 `--popover-shift-x` 夾在視窗安全邊距內；修正文法卡片 `.blk` 換行與 `overflow-x: clip`，10 頁 480px 檢查零溢出 |
| Windows WebView2 日文發音 | 僅依賴本機 `speechSynthesis`，未裝 Windows 日文語音包即靜音 | 新增 Worker `GET /api/tts?lang=ja|en&text=...`（長快取 7 天、限 80 字）；`assets/js/ui/speech.js` 偵測裝置無目標語音時自動改播同源 `/api/tts` MP3 並快取 Blob，全站與桌寵皆有聲 |
| 簡易模式（原桌寵模式） | 固定 `96×96` 不可縮放；N5 單字僅顯示漢字與中文；右上 `⤢` 閒置微顯 | 改名「簡易模式」；支援八方向邊緣拖拉手動縮放（下限 `96×96`、上限 `640×640` 並記於 `widget-state.json`）；改用 `container-type: size`＋`cqmin` 隨視窗等比放大字體與假名；50 音顯示平片假名對照、N5 單字顯示平假名讀音＋中文；閒置完全隱藏按鈕，滑入才顯示 `⤢`／`🔊`／`→` |
| 外部瀏覽器快速登入與雲端同步 | 只能在 WebView2 展開完整站重打 Google 帳密，桌寵頁無帳號與同步顯示，作答不回寫主站 | 新增 D1 `0005_desktop_auth.sql`（`desktop_auth_grants`）與 `/api/auth/desktop/{init,start,approve,claim}`；Rust 新增 `widget_open_auth_url`（嚴格白名單）與 `widget_start_resize`；桌寵設定顯示登入帳號、同步狀態、「用瀏覽器快速登入 Google」與「套用雲端紀錄／立即同步」，作答同步回寫 `learning-store` 觸發雲端上傳 |

## 規則與邊界

- **快速登入安全邊界**：`code` 與 `pollToken` 皆為 32 bytes 隨機值、資料庫僅存 SHA-256 雜湊、5 分鐘過期、一次性原子消耗；`widget_open_auth_url` 僅放行 `https://lang-learn.lang-learn.workers.dev/api/auth/desktop/start?code=<43字元>`，仍套用既有 Google 白名單驗證。
- **語音備援邊界**：`/api/tts` 僅接受 `lang` 為 `ja` 或 `en`、字數 1–80 字；前端僅呼叫同源 `/api/tts`，不引入外部網域引用。
- **向下相容**：`WidgetPrefs` 新增 `pet_width`／`pet_height` 均帶 `#[serde(default)]`，舊版設定檔與 `v0.1.5` 覆蓋升級完全相容。

## 取捨

- 快速登入採用伺服器端一次性授權交接＋短輪詢（1.5 秒），不額外註冊 Windows 自訂協議（`lang-learn://`）也不需修改 Google Cloud Console Redirect URI，避免瀏覽器跳出外部協議攔截視窗。

## 影響檔案

- `assets/css/base.css`、`assets/css/layout-catalog.css`、`assets/css/layout-widget.css`
- `assets/js/ui/appearance.js`、`assets/js/ui/nav.js`、`assets/js/ui/cloud-view.js`、`assets/js/ui/speech.js`
- `assets/js/ui/widget-bridge.js`、`assets/js/ui/widget-view.js`、`ja/widget.html`
- `worker/migrations/0005_desktop_auth.sql`（新增）
- `worker/src/desktop-auth.js`（新增）、`worker/src/tts.js`（新增）、`worker/src/db.js`、`worker/src/index.js`
- `desktop-widget/package.json`、`desktop-widget/src-tauri/Cargo.toml`、`desktop-widget/src-tauri/Cargo.lock`、`desktop-widget/src-tauri/tauri.conf.json`
- `desktop-widget/src-tauri/permissions/widget-commands.toml`、`desktop-widget/src-tauri/gen/schemas/*`
- `desktop-widget/src-tauri/src/state.rs`、`desktop-widget/src-tauri/src/lib.rs`
- `tests/worker-desktop-auth.test.js`（新增）、`tests/browser/suites/widget.mjs`

## 資料相容、遷移與回復

- D1 遷移 `0005_desktop_auth.sql` 使用 `CREATE TABLE IF NOT EXISTS` 與 `CREATE INDEX IF NOT EXISTS`，可安全重複執行且不影響既有資料表。
- `v0.1.5` 透過內建「檢查更新 → 立即更新 v0.1.6」覆蓋升級，完整保留學習進度與設定。

## 驗證指令與實際結果

- `npm run build:preload` ＋ `npm run check:preload`：`PASS preload 28 頁`。
- `node --test tests/worker-desktop-auth.test.js tests/widget-kana.test.js tests/structure.test.js tests/app-assets.test.js tests/appearance-ui.test.js`：78/78 通過（含快速登入全流程、一次性防重放、壞 Origin 拒絕與 `/api/tts` 參數驗證）。
- `node tests/browser/run.mjs --suite widget`：`PASS widget`（含 10 個主要頁面 480px 窄視窗零水平溢出、設定面板左右不切邊、簡易模式八方向縮放與假名顯示）。
- `cargo test`（於 `desktop-widget/src-tauri`）：4/4 通過（含全部 13 項原生指令 ACL、簡易模式尺寸夾限與快速登入網址白名單）。
- 遠端 D1 遷移、Workers 部署、`v0.1.6` 簽章打包與 GitHub Release `desktop-widget-v0.1.6` 線上驗證通過。

## 未完成項目

- 待使用者升級 `v0.1.6` 後於實體桌面體驗簡易模式邊緣拖拉縮放、WebView2 日文發音與外部瀏覽器一鍵登入。
