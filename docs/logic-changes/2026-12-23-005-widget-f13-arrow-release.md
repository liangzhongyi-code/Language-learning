# 邏輯變更紀錄：桌寵支援 F13–F24 快捷鍵、極小態展開改箭頭、即時快取重驗與發布首版 GitHub Release（v0.1.4）

- 日期：2026-12-23
- 流水號：2026-12-23-005
- 狀態：已驗證並發布 Workers（Version `b4b100c5-d243-49a4-a84d-af5c6419a8ae`）與 GitHub Release `desktop-widget-v0.1.4`；未合併 `main`
- 關聯紀錄：延續 [2026-12-23-003 修復桌寵遠端指令 ACL 與極小態](2026-12-23-003-widget-acl-frameless-pet-opacity.md)、[2026-12-23-004 同步 Windows 桌寵圖示](2026-12-23-004-widget-logo-sync.md)

## 需求與原因

使用者安裝 `v0.1.3` 後回饋四項細節需求：
1. 無法把隱藏／顯示快捷鍵設為 `F13`（先前白名單只到 `F12`）。
2. 縮到最小（桌寵模式）後的「展開」按鈕文字希望改為箭頭圖樣。
3. 待機透明度下限在舊快取視窗下仍顯示 `35%`，希望確實能拉到 `0%` 且立即生效。
4. 點擊「檢查更新」失敗，原因是 GitHub Releases 尚未發布 `latest.json` 與簽章安裝檔。

## 變更前後

| 面向 | 變更前（v0.1.3） | 變更後（v0.1.4） |
|---|---|---|
| 功能鍵快捷鍵 | 僅允許 `F1`–`F12` | 前後端同步擴充至 **`F1`–`F24`**（含 `F13` 與搭配修飾鍵如 `Ctrl+F24`），並補上 `ev.key` 備援相容滑鼠／巨集鍵盤送出的虛擬 `F13` 事件 |
| 桌寵極小模式按鈕 | 右上 `⤢`、底部 `🔊 / → / 展開` | 底部改為三顆等寬圖示鈕 **`🔊 / → / ⤢`**（展開改為雙向箭頭圖樣），右上角改為 **`⚙`** 一鍵直達設定抽屜，並維持雙擊空白處展開 |
| 桌寵資源快取與 0% 透明度 | `/assets/*` 預設 `max-age=600, stale-while-revalidate=86400`，WebView2 在更新後 10 分鐘內可能沿用舊版 JS（導致仍看到舊下限 `35%`） | 在 `tools/build-site.mjs` 的 `_headers` 為 `/ja/widget`、`/ja/widget.html` 與 4 支桌寵 JS／CSS 設定 `public, max-age=0, must-revalidate`，每次開啟即以 ETag 重驗，0% 透明度與新版介面立即生效 |
| GitHub Release 自動更新 | 尚未建立任何 Release，`releases/latest/download/latest.json` 回傳 404 | 於 `liangzhongyi-code/Language-learning` 發布正式簽章 Release `desktop-widget-v0.1.4`（標記 Latest），隨附 `latest.json`、`lang-learn-widget_0.1.4_x64-setup.exe` 與 `.sig`，舊版 `v0.1.3` 點擊「檢查更新 → 立即更新」即可自動驗證簽章並升級 |

## 規則與邊界

- `F1`–`F24` 驗證規則在前端 `assets/js/core/widget-kana.js` 與 Rust `desktop-widget/src-tauri/src/state.rs` 完全一致，超過 `F24`（例如 `F25`）與系統保留鍵（`Alt+F4`、`Ctrl+Alt+Delete`）仍拒絕。
- `latest.json` 的 `windows-x86_64` 與 `windows-x86_64-nsis` 均指向 GitHub Release 內的 ASCII 檔名安裝包與真實 minisign 簽章，與 `tauri.conf.json` 內嵌公鑰成對驗證。
- `_headers` 僅針對桌寵專屬 6 條路徑改為 `max-age=0, must-revalidate`，其餘全站頁面與題庫快取策略不變。

## 取捨

- 本次以 `gh release create desktop-widget-v0.1.4 --latest` 直接發布本機簽章建置的安裝檔與 `latest.json`，避免在尚未設定 GitHub Actions `TAURI_SIGNING_PRIVATE_KEY` Secret 前觸發失敗的 `widget-v*` Workflow。

## 影響檔案

- `assets/js/core/widget-kana.js`
- `assets/js/ui/widget-view.js`
- `assets/css/layout-widget.css`
- `tools/build-site.mjs`
- `desktop-widget/package.json`、`desktop-widget/src-tauri/Cargo.toml`、`desktop-widget/src-tauri/tauri.conf.json`、`desktop-widget/src-tauri/Cargo.lock`
- `desktop-widget/src-tauri/src/state.rs`、`desktop-widget/src-tauri/src/lib.rs`
- `tests/widget-kana.test.js`、`tests/browser/suites/widget.mjs`

## 資料相容、遷移與回復

- `v0.1.3` 透過內建「設定 → 檢查更新 → 立即更新」覆蓋升級至 `v0.1.4`，`widget-state.json` 與 WebView2 `localStorage`／IndexedDB／Google 登入工作階段完整保留。

## 驗證指令與實際結果

- `node --test tests/widget-kana.test.js tests/build-site.test.js tests/worker-routing.test.js tests/structure.test.js`：40/40 通過（本機 Wrangler 解析 9 條 `_headers` 規則通過）。
- `npm run check:preload`：`PASS preload 28 頁`。
- `node tests/browser/run.mjs --suite widget`：`PASS widget`（驗證 `F13` 錄製、0% 透明度、`⤢` 箭頭按鈕、`⚙` 直達設定與全桌面橋接指令）。
- `cargo test`（於 `desktop-widget/src-tauri`）：4/4 通過（包含 `"F13".parse::<Shortcut>()`、`"F24".parse::<Shortcut>()` 與遠端 ACL 驗證）。
- `npx wrangler deploy`：成功部署至 `https://lang-learn.lang-learn.workers.dev`（Version ID `b4b100c5-d243-49a4-a84d-af5c6419a8ae`）。
- 線上驗證 `releases/latest/download/latest.json` 與 Workers `Cache-Control` 標頭：確認皆回傳 HTTP 200 且簽章與快取標頭正確。

## 未完成項目

- 若未來想改由 GitHub Actions 雲端自動建置發布，仍可另補 `TAURI_SIGNING_PRIVATE_KEY` Secret 並推送 `widget-v*` 標籤；目前以 `gh release create` 已完整支援桌寵端自動檢查與一鍵更新。
