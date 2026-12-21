# 2026-12-21-003：全站全面改版為純淺色日系教室風與模組化 CSS 架構

## 基本資訊

- 日期／時區：2026-12-21（Asia/Taipei）
- 類型：畫面／外觀／樣式架構／導覽
- 狀態：已發布（Cloudflare Workers `bc3c7b19-b09c-4f98-93c4-0fae537647ca`；`feature/add-cloud-sync`，未合併 `main`）
- 核准狀態與依據：使用者確認日系教室風設計預覽並指示開始全面更換
- change-id／規格：無獨立 OpenSpec change，依設計預覽與既有結構護欄落地
- 相關前次紀錄：[2026-12-21-001 移除「日系教室」介面風格](2026-12-21-001-remove-japanese-classroom-style.md)、[2026-12-21-002 新增網站專屬頁籤 LOGO](2026-12-21-002-brand-logo-favicon.md)
- 分支／commit：`feature/add-cloud-sync`（提交於本紀錄建立完成後立即執行，詳見 Git 歷史）

## 需求與原因

先前網站把深淺雙模式、多組色票、4 種介面質感與 3 種背景特效全部堆疊在單一 5,045 行的 `assets/css/theme.css` 內，造成語意層重疊、淺色色彩濁化、頂部導覽列折成兩排，難以呈現乾淨一致的日系文具教室閱讀感。

本次改版將全站統一為純淺色日系文具教室風，拆分模組化樣式表、收斂頂部導覽列為單排，並將大廳、英日文首頁與學習歷程頁升級為對應的骨架結構。深色模式與 Microsoft Clarity 不在本次範圍內。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 樣式表架構 | 全站 29 頁共用單一 5,045 行 `assets/css/theme.css` | 拆分為 `tokens.css`（唯一色票來源）、`base.css` 與 5 支版型 CSS（`layout-home.css`、`layout-phonetics.css`、`layout-catalog.css`、`layout-quiz.css`、`layout-progress.css`），每頁僅載入所需 3 支 CSS |
| 外觀切換與設定面板 | 右上角「主題外觀」含深淺模式、4 色票、4 質感、3 背景、降低特效、出題頻率 | 固定純淺色日系教室風（日文薄荷綠、英文天藍）；右上角改為精簡「設定」面板，保留「自由測驗出題頻率」2×2 卡片與滑桿，以及「降低特效」與系統減少動態提示 |
| 語言頁頂部導覽列 | 日文 14 個頁籤全部攤平於頂部，易折行擁擠 | 左側保留「← 大廳」與品牌標誌（Plan C `.brand-logo`），中央單排 6 個核心分頁＋「更多 ▾」下拉選單收斂其餘頁面，右側整合雲端同步、設定、切換語言與教學 |
| 大廳 `index.html` | 雙欄入口卡與功能介紹 | 改為「1 番線 語言學習月台 · 2 條路線」彩條路線卡（日文薄荷綠 `LL01`、英文天藍 `LL02`），下方保留馬卡龍介紹卡與本機／Google 備份面板 |
| 英／日文首頁 | 縱向統計摘要搭配多組 `.grid-cards` | 改為非對稱 Bento 版面：左側田字格「今日一詞」大字卡（點整張卡即朗讀），右側歡迎標語＋今日清單摘要＋三格馬卡龍統計卡＋4 欄馬卡龍印章功能卡，下方收斂 4 欄進階工具小列 |
| 學習歷程頁 | 四張縱向堆疊 `.card` | 升級為三欄儀表板（左側 4 張馬卡龍數據卡、中央五週學習日曆、右側成就徽章），下方雙欄排列回饋設定與每日提醒 |
| 舊偏好與備份相容 | 預設 `theme: 'dark'`、`background: 'aurora'` | 預設 `theme: 'light'`、`background: 'plain'`；`theme-boot.js` 僅套用 `reducedEffects`，舊 `localStorage` 與 v1/v2 備份內既有 `theme`/`palette`/`background`/`style` 欄位仍合法保留且不報錯 |

## 規則、邊界與取捨

- 正常路徑：
  - 全站所有十六進位色碼（`#rrggbb`）集中於 `assets/css/tokens.css`，其餘 CSS、HTML、JS 均禁止寫入色碼。
  - 日文／預設畫布為薄荷紙色（`#f4faf5`）配薄荷綠強調色；`body[data-lang="en"]` 自動切換天藍紙色（`#f4f8fd`）與天藍強調色。
  - 所有前景色（`--text`、`--dim`、`--mute`、`--accent`、`--ok`、`--bad`、`--warn`）在 4 個淺色表面及 `--accent-ink` 於 `--accent` 上均滿足 WCAG AA 4.5:1；9 個語法角色色在 15% 淺底上滿足 4.5:1；`--border-strong`（`#3d2e28`）在各表面滿足 3:1 以上。
  - `[hidden]` 於 `base.css` 明確設為 `display: none !important`，防止 `.btn` 等 flex 規則蓋過隱藏控制項。
- 空資料、失敗、取消、重試與競態：
  - `localStorage` 停用或內容損毀時，`theme-boot.js` 安全回落至 `data-reduced-effects="false"`。
  - 首頁 `#today`、`#stats` 與 `#wotd` 保持獨立錯誤隔離，題庫或 IndexedDB 異常不阻斷導覽列與設定面板。
  - 單排導覽列的「更多 ▾」下拉選單支援點外側自動關閉與 Escape 鍵關閉並歸還焦點；若當前頁在「更多」清單內，觸發鈕高亮顯示。
- 分級／語言／平台差異：
  - 日文頁與英文頁維持各自的進階工具與語言對照切換；Cloudflare Workers 上維持無 `.html` 連結轉寫，本機與 GitHub Pages 保留 `.html`。
  - 行動端（320px、375px）維持零水平溢出且保留 44px 觸控高度。
- 為什麼採這個方案？放棄什麼？
  - 放棄在單一 5,045 行 `theme.css` 上繼續疊加覆寫與維護深淺雙模式多色票，改以純淺色單一設計系統搭配按版型分層的 7 支 CSS，徹底消除樣式衝突並加快首次繪製速度。
  - 保留 `core/appearance.js` 內既有白名單常數供 `core/backup.js` 驗證，避免既有使用者的歷史備份檔因移除色票而無法還原。

## 影響範圍

- 樣式表：新增 `assets/css/tokens.css`、`assets/css/base.css`、`assets/css/layout-home.css`、`assets/css/layout-phonetics.css`、`assets/css/layout-catalog.css`、`assets/css/layout-quiz.css`、`assets/css/layout-progress.css`；移除 `assets/css/theme.css`。
- UI 與核心邏輯：
  - `assets/js/ui/nav.js`：重構為單排 6 核心頁籤＋「更多 ▾」下拉選單與「← 大廳」連結。
  - `assets/js/ui/appearance.js`、`assets/js/ui/theme-boot.js`、`assets/js/ui/prefs.js`、`assets/js/core/appearance.js`：收斂為純淺色設定面板（出題頻率＋降特效），維持 `DEFAULT_PORTABLE_PREFS` 單一來源一致與歷史備份相容。
  - `assets/js/ui/today-card.js`、`assets/js/ui/stats-view.js`、`assets/js/ui/history-view.js`：新增首頁「今日一詞」田字格朗讀、馬卡龍三格迷你數據卡（保留 `.stats` class）與學習歷程三欄儀表板。
- 頁面骨架：更新全部 29 個 HTML（`index.html`、`ja/index.html`、`en/index.html` 改寫骨架；其餘 26 頁更新 CSS 引用與 `build-preload` 區塊；`admin.html` 補上 `data-page="admin"`）。
- 測試護欄：更新 `tests/structure.test.js`、`tests/theme.test.js`、`tests/appearance-ui.test.js`、`tests/worker-routing.test.js`、`tests/browser-worker-server.test.js` 及瀏覽器測試套件 `tests/browser/suites/{appearance-effects,backup-content-regressions,exam-and-speaking,grammar-links,vocab-favorites,cloud-hosting}.mjs`。

## 資料相容、遷移與回復

- 不變更 IndexedDB 結構、D1 資料庫結構、雲端同步協議或 v1/v2 備份格式。
- 舊版 `localStorage['lang-learn.prefs.v1']` 與歷史備份檔內含有的 `theme`、`palette`、`background`、`style` 鍵仍可正常解析、保留與往返，不會觸發驗證失敗或清除使用者學習紀錄。
- 若需回復，只需透過 Git 還原本次 commit 並重新部署 Workers。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-21 | `node --test tests/structure.test.js tests/theme.test.js tests/appearance-ui.test.js tests/backup-validation-regression.test.js tests/learning-backup.test.js tests/quiz-frequency.test.js tests/grammar-layout.test.js tests/build-site.test.js` | PASS 89/89（含全站色碼集中、日英 WCAG AA 4.5:1、語法角色 4.5:1、控制項邊界 3:1、29 頁樣板與 favicon 檢查） | 未涵蓋原生 Tauri 打包測試 |
| 2026-12-21 | `node --test tests/worker-routing.test.js`、`node --test tests/browser-worker-server.test.js` | 分別 PASS（5/5 與 2/2），確認 `/assets/css/tokens.css` 靜態快取標頭與本機 Worker 路由正常 | 無 |
| 2026-12-21 | `npm run check:preload` 與 `npm run build:site` | `PASS preload 26 頁`、`dist-site` 建置成功 | 無 |
| 2026-12-21 | `node tests/browser/run.mjs --suite <suite>` 逐項執行 10 支 Chromium 套件（`appearance-effects`、`backup-content-regressions`、`reports-and-frequency`、`page-loading`、`exam-and-speaking`、`vocab-favorites`、`study-pages`、`kana-quiz`、`module-preload`、`grammar-links`） | 10 支已執行套件全數 PASS（涵蓋 320/375/1280px 零溢出、單排導覽、降特效、備份偏好、出題頻率、模擬考、口說、文法 SVG 線與 26 頁預載一致性） | 未執行完整 31 支 `--suite all` 與真機 iOS/Android 測試 |
| 2026-12-21 | Headless Chromium 拍攝 7 張頁面截圖人工檢視（大廳、日文／英文首頁桌機與手機、五十音、單字、歷程），並修正 `[hidden]` 覆蓋與首頁小卡斷行後複查 | 確認無破版、隱藏元件不外露、單排導覽與馬卡龍分格對齊設計預覽 | 無 |
| 2026-12-21 | `npx wrangler deploy` 與線上 HTTP GET 查驗 | 部署成功，Version ID `bc3c7b19-b09c-4f98-93c4-0fae537647ca`；線上 `/`、`/ja/`、`/en/`、`/assets/css/{tokens,base,layout-home}.css` 回 `200`，舊 `/assets/css/theme.css` 回 `404` | 未以真人 Google 帳號實測雲端同步登入流程 |

## 未完成項目與發布狀態

- 尚待處理：全站尚未合併回 `main` 分支；若日後有深色模式需求，可於 `tokens.css` 另行擴充而不污染基底層。
- 提交／發布證據：Cloudflare Workers 正式站 `https://lang-learn.lang-learn.workers.dev`，Version ID `bc3c7b19-b09c-4f98-93c4-0fae537647ca`；Git 已推送至 `origin/feature/add-cloud-sync`。

## 後續更正／取代

無。
