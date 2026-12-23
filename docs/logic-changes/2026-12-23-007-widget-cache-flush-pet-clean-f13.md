# 邏輯變更紀錄：桌寵啟動強制清除舊快取、移除底部展開鈕與強化 F13 偵測（v0.1.5）

- 日期：2026-12-23
- 流水號：2026-12-23-007
- 狀態：已驗證並發布 Workers 與 GitHub Release `desktop-widget-v0.1.5`；未合併 `main`
- 關聯紀錄：延續 [2026-12-23-005 桌寵支援 F13–F24 與發布 GitHub Release](2026-12-23-005-widget-f13-arrow-release.md)、[2026-12-23-006 桌寵設定抽屜重繪時保留捲動位置](2026-12-23-006-widget-preserve-scroll.md)

## 需求與原因

使用者透過內建自動更新升至 `v0.1.4` 後，截圖顯示畫面仍跑著先前 `v0.1.2` 的舊版前端 JS（包含舊的 `F1–F12` 限制、舊版底部「展開」按鈕與未保留捲動位置），同時希望：
1. 極小模式只保留右上角 `⤢` 展開鈕，移除底部「展開」按鈕。
2. 解決按任何設定按鈕（含錄製 `F13`、檢查更新）都跳回最上方與無法綁定 `F13` 的問題。

根因確認：
- 舊版 Workers `/assets/*` 曾回傳 `stale-while-revalidate=86400`（24 小時），導致 WebView2 磁碟快取持續先餵舊版 `widget-view.js` 與 `widget-kana.js`，即使升級 `v0.1.4` 且伺服器已改標頭，既有快取項目在 24 小時內仍會優先被使用。
- 部分巨集鍵盤或滑鼠側鍵送出的 `F13` 可能缺乏 `event.code` 或只帶 Windows `keyCode=124`。

## 變更前後

| 面向 | 變更前（v0.1.4） | 變更後（v0.1.5） |
|---|---|---|
| 啟動器快取刷新 | `desktop-widget/dist/index.html` 僅 `no-store` 檢查頁面，未刷新已快取的 4 支桌寵 JS／CSS | 啟動時以 `fetch(..., { mode: 'no-cors', cache: 'reload' })` 主動覆寫 `/ja/widget` 與 4 支核心桌寵資源的磁碟快取，並將 `_headers` 改為 `no-cache, must-revalidate`；不影響登入 Cookie 與學習資料 |
| 桌寵極小模式按鈕 | 底部含「展開」或三顆按鈕，卡片容器帶有大型懸停文字提示 | **僅保留右上角 `⤢` 展開鈕**；移除底部展開鈕，底部僅留 `🔊`（發音）與 `→`（下一個）；移除卡片外層會擋字的 `title` 提示（僅保留個別按鈕簡短提示） |
| `F13`–`F24` 偵測 | 僅讀 `ev.code` 與 `ev.key` | 補上 `ev.keyCode`（`112–135` 對應 `F1–F24`，含 `124 → F13`），相容巨集鍵盤與滑鼠側鍵 |

## 規則與邊界

- `cache: 'reload'` 僅針對官方 Workers 的 5 個桌寵前端檔案，絕不清除瀏覽資料、Cookie、`localStorage` 或 IndexedDB。
- 展開回迷你學習／設定介面方式：點右上角 **`⤢`** 或雙擊桌寵空白處。

## 取捨

- 以 `cache: 'reload'` 在啟動器覆寫磁碟快取，比在 HTML 加手動版本查詢參數更能相容專案既有的 `stage-web.mjs` 與 `build-preload.mjs` 靜態路徑校驗。

## 影響檔案

- `assets/js/core/widget-kana.js`
- `assets/js/ui/widget-view.js`
- `desktop-widget/dist/index.html`
- `tools/build-site.mjs`
- `desktop-widget/package.json`、`desktop-widget/src-tauri/Cargo.toml`、`desktop-widget/src-tauri/tauri.conf.json`、`desktop-widget/src-tauri/Cargo.lock`
- `tests/widget-kana.test.js`、`tests/browser/suites/widget.mjs`

## 資料相容、遷移與回復

- 由 `v0.1.4` 透過內建「設定 → 檢查更新 → 立即更新 v0.1.5」升級，啟動後立即刷除舊 JS 快取並完整保留學習進度與登入狀態。

## 驗證指令與實際結果

- `node --test tests/widget-kana.test.js tests/build-site.test.js tests/worker-routing.test.js tests/structure.test.js`：40/40 通過（含 `keyCode=124` 對應 `F13` 與本機 Wrangler 9 條 `_headers` 規則）。
- `npm run check:preload`：`PASS preload 28 頁`。
- `node tests/browser/run.mjs --suite widget`：`PASS widget`（驗證右上保留 `⤢`、底部已無展開鈕、設定抽屜捲動位置保留與 `F13` 錄製）。
- `cargo test`：4/4 通過。
- Workers 部署與 GitHub Release `desktop-widget-v0.1.5` 線上驗證通過。

## 未完成項目

- 待使用者以內建「檢查更新」升級至 `v0.1.5` 實機驗證 `F13` 綁定、不跳頁與右上 `⤢` 極小卡片。
