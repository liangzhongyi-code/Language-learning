# 2026-12-22-007：角落迷你學習模式（/ja/widget）與 Windows Tauri 2 桌寵外殼

## 基本資訊

- 日期／時區：2026-12-22（Asia/Taipei）
- 類型：功能／新頁面／Windows 桌面外殼／自動更新
- 狀態：網頁端已發布 Cloudflare Workers（Version `95c7cdad-9288-4913-846b-edb7966dc970`）；Windows NSIS 簽章安裝包 `v0.1.0`（3.56 MiB）已於本機建置並通過 Rust 與前端測試；尚未發布首版 GitHub Release，尚未合併 `main`
- 核准狀態與依據：使用者確認採用路線 A（Tauri 輕量外殼載入線上版）並實作全部必備項目與 6 項加值功能
- 分支／commit：`feature/add-cloud-sync`（本次提交記錄於 Git 歷史）

## 需求與原因

使用者希望在電腦螢幕角落常駐一個如桌寵般小巧的日文學習工具，從零基礎 50 音開始逐步練習，支援全域快捷鍵秒藏／秒現、不需重裝即可同步最新題庫、並具備全版本相容的檢查與立即更新機制。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 角落迷你學習頁 | 無專屬迷你版面，既有頁面最小寬度約 360px | 新增 `ja/widget.html`、`assets/js/core/widget-kana.js`、`assets/js/ui/widget-view.js` 與 `assets/css/layout-widget.css`，支援桌寵極小待機態（`~116×116`）與迷你學習態（`~280×356`） |
| 50 音學習節奏 | 既有五十音測驗一次分三組（每組 15～16 字） | 新增 10 段漸進分組（預設僅解鎖「あ行」5 字），答對率達 80% 且全組練過後自動推薦一鍵解鎖下一行，亦支援手動開關 |
| 單字銜接 | 須切換不同頁面 | 同一個迷你視窗內可直接切換「50 音」與「N5 詞」，並讀取本機 IndexedDB 的今日待複習單字優先出題 |
| 桌寵待機體驗 | 無 | 支援閒置閃卡自動輪播（關／15／30／60 秒，滑鼠移入暫停）、待機透明度調整（35%～100%）與移開自動淡化、一鍵靜音開關 |
| Windows 桌面外殼 | 僅有離線原型 `app/`（最小 360×560、無托盤／快捷鍵／自動更新） | 新增獨立輕量專案 `desktop-widget/`（Tauri 2）：無邊框透明縮放（`124×124` ↔ `288×366` ↔ `1160×820`）、系統匣、全域快捷鍵（預設 `Alt+Q` 可自訂）、永遠置頂、開機自啟、貼齊四角與多螢幕越界自動拉回、單一實例保護、斷網重試啟動頁 |
| 檢查與自動更新 | 無 | 內建 `tauri-plugin-updater` 搭配 GitHub Releases `latest.json` 與 minisign 簽章驗證、NSIS `currentUser` 免管理員覆蓋安裝、`schemaVersion` 向下相容設定檔、失敗時保留原版並提供「手動下載頁」按鈕，另新增 `.github/workflows/release-desktop-widget.yml` 自動發版工作流 |

## 規則、邊界與取捨

- 桌面外殼明確關閉 `withGlobalTauri`（不注入 `window.__TAURI__`），改由 `initialization_script` 僅於官方 Workers 網域與本機啟動頁注入 `window.__LANG_LEARN_WIDGET__`，避免觸發網站 `nativeInvoke()` 誤切離線 SQLite，並維持與瀏覽器版完全相同的 IndexedDB ＋ Google 雲端同步流程。
- 導覽白名單僅放行本機啟動頁、`https://lang-learn.lang-learn.workers.dev` 與 Google OAuth 登入網域；第三方頁面（含 Google 登入頁）不取得任何 IPC 權限。
- 簽章私鑰存放於開發者本機安全目錄與 GitHub Actions Secrets，絕不納入專案版本控制；`tauri.conf.json` 僅包含公開驗證金鑰（pubkey）。
- 完整站導覽列在偵測到桌面外殼時自動於右側顯示「↙ 縮回角落」按鈕；一般瀏覽器不受影響，且日文「更多 ▾」選單新增「角落迷你模式」入口。

## 影響檔案

- 網頁端：`ja/widget.html`、`assets/css/layout-widget.css`、`assets/css/base.css`、`assets/js/core/widget-kana.js`、`assets/js/ui/widget-bridge.js`、`assets/js/ui/widget-view.js`、`assets/js/ui/nav.js`
- 打包與測試清單：`app/assets-manifest.json`、`app/prototype-manifest.json`、`tests/structure.test.js`、`tests/app-assets.test.js`、`tests/module-preload.test.js`、`tests/widget-kana.test.js`、`tests/browser/suites/widget.mjs`
- Windows 外殼與發版：`desktop-widget/`、`desktop-widget/src-tauri/`、`.github/workflows/release-desktop-widget.yml`

## 資料相容、遷移與回復

- 迷你頁設定與進度存於 `localStorage` 鍵 `lang-learn.widget.v1`（含 `schemaVersion: 1`），未知或損壞欄位自動回落預設值。
- 桌面外殼視窗狀態存於 `%LOCALAPPDATA%/io.github.liangzhongyicode.langlearn.widget/widget-state.json`（Rust `#[serde(default)]` 全版本相容，不隨覆蓋安裝刪除）。
- 回復方式：還原本次提交並重新部署 Workers；既有的 27 頁與離線 `app/` 不受破壞。

## 驗證指令與實際結果

- `npm run build:preload`：`PASS preload 28 頁（已更新）`。
- `node --test tests/widget-kana.test.js tests/structure.test.js tests/app-assets.test.js tests/build-site.test.js tests/module-preload.test.js tests/appearance-ui.test.js`：80/80 通過。
- `node tests/browser/run.mjs --suite widget`：`PASS widget`（驗證あ行閱讀、四選一、N5 單字切換、設定抽屜與檢查更新、縮放至 `<=130×130` 桌寵態再展開，零控制台錯誤）。
- `cargo test --manifest-path desktop-widget/src-tauri/Cargo.toml`：3/3 通過（向下相容狀態檔、四角與越界保護、導覽白名單）。
- `npm run deploy`：部署成功至 `https://lang-learn.lang-learn.workers.dev`（Version ID `95c7cdad-9288-4913-846b-edb7966dc970`）。
- 本機執行簽章建置（`desktop-widget` `tauri build`）：成功產出 `語言學習桌寵_0.1.0_x64-setup.exe`（3.56 MiB）與 `.sig` 簽章檔。

## 未完成項目

- GitHub 倉庫尚未填入 `TAURI_SIGNING_PRIVATE_KEY` Secret 與建立首版 `widget-v0.1.0` Release（完成後「檢查更新」即可正式由雲端驗證更新）。
- `feature/add-cloud-sync` 分支尚未合併回 `main`。
