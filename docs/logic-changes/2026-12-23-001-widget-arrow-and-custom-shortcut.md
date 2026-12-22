# 2026-12-23-001：桌寵最小模式右箭頭與自由錄製自訂快捷鍵

## 基本資訊

- 日期／時區：2026-12-23（Asia/Taipei）
- 類型：畫面／互動／Windows 桌面外殼
- 狀態：網頁已發布 Cloudflare Workers（Version `ae447325-730d-49ca-956f-5b9743fbc362`）；Windows 安裝包 `v0.1.1`（3.56 MiB）已於本機簽章建置；尚未合併 `main`
- 核准狀態與依據：使用者回饋最小模式「下一個」按鈕改用箭頭圖示，並要求可自由自訂隱藏／顯示快捷鍵
- 相關前次紀錄：[2026-12-22-007 角落迷你學習模式與 Windows 桌寵外殼](2026-12-22-007-desktop-corner-widget.md)
- 分支／commit：`feature/add-cloud-sync`（本次提交記錄於 Git 歷史）

## 需求與原因

最小待機態原本的「下一個」按鈕為旋轉符號 `↻`，視覺上較像重新整理；快捷鍵原本為固定 5 組下拉選單，無法依個人習慣自訂組合鍵。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 最小待機態「下一個」按鈕 | 顯示 `↻` | 改為右箭頭 `→` |
| 快速隱藏／顯示快捷鍵設定 | 僅能從 5 組預設下拉選單挑選 | 改為「點擊按鈕直接按下組合鍵錄製」＋一鍵重設 `Alt+Q`；支援 `Ctrl`/`Alt`/`Shift`/`Super` 搭配主鍵或單獨 `F1`–`F12` |
| 輸入法與誤觸防護 | 寫死白名單 | 前端以 `event.code` 轉正規化字串（開注音／日文輸入法也不會錄錯字），前後端共同拒絕單按字元、單按 `Shift+字元`、`Alt+F4` 與 `Ctrl+Alt+Delete` |
| Windows 桌寵版號 | `0.1.0` | 升版至 `0.1.1` 以便覆蓋更新 |

## 規則、邊界與取捨

- 錄製快捷鍵按 `Esc` 可直接取消；若新快捷鍵在作業系統層註冊失敗（已被其他軟體佔用），Rust 後端會自動復原原本可用的快捷鍵並回報錯誤。
- 網頁預覽版同樣可點擊測試錄製並顯示提示，不會因缺少原生外殼而報錯。

## 影響檔案

- `assets/js/core/widget-kana.js`、`assets/js/ui/widget-view.js`、`assets/css/layout-widget.css`
- `desktop-widget/src-tauri/src/state.rs`、`desktop-widget/src-tauri/src/lib.rs`、`desktop-widget/src-tauri/tauri.conf.json`、`desktop-widget/src-tauri/Cargo.toml`、`desktop-widget/package.json`
- `tests/widget-kana.test.js`、`tests/browser/suites/widget.mjs`

## 資料相容、遷移與回復

- 舊版 `widget-state.json` 保存的 `Alt+Q` 等快捷鍵均通過新的 `is_valid_shortcut` 驗證，覆蓋升級 `v0.1.1` 後完整保留原設定與學習紀錄。
- 回復方式：還原本次提交即可。

## 驗證指令與實際結果

- `node --test tests/widget-kana.test.js tests/structure.test.js`：31/31 通過。
- `node tests/browser/run.mjs --suite widget`：`PASS widget`（驗證錄製 `Ctrl+Shift+Z`、重設 `Alt+Q` 與最小模式右箭頭 `→`）。
- `cargo test --manifest-path desktop-widget/src-tauri/Cargo.toml`：3/3 通過。
- `npm run deploy`：部署成功至 `https://lang-learn.lang-learn.workers.dev`（Version ID `ae447325-730d-49ca-956f-5b9743fbc362`）。
- 本機建置簽章 `v0.1.1`：`語言學習桌寵_0.1.1_x64-setup.exe`（3.56 MiB）與 `.sig` 簽章檔產出成功。

## 未完成項目

- `feature/add-cloud-sync` 分支尚未合併回 `main`。
