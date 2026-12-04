# 2026-12-04-001：自由測驗出題頻率調整與已登入問題回報收件箱

## 基本資訊

- 日期／時區：2026-12-04（Asia/Taipei）
- 類型：功能／測驗抽題／後端 API／管理後台／資料表遷移
- 狀態：已發布 Workers（2026-12-04，Version `17f87241-2cfe-4094-97f0-1654f7b8befa`）；遠端 D1 遷移已套用；未合併 main。
- 核准狀態與依據：使用者提出兩項需求並明確確認規格：（1）自由測驗加入「預設模式＋進階倍率微調」的出題頻率設定且同步進全站設定面板，不改動新題型練習與今日學習；（2）新增限已登入使用者可見的問題回報頁，並在 `admin.html` 以獨立精簡收件箱顯示列表與已讀／已解決標記，不動測驗頁原有代碼複製流程。
- change-id／規格：本次未新增 OpenSpec；沿用既有學習進度、偏好白名單與雲端同步管理架構。
- 相關前次紀錄：[2026-11-27-002 切頁效能優化](2026-11-27-002-page-switch-perf.md)、[2026-11-13-001 雲端同步與 Workers 託管](2026-11-13-001-cloud-sync.md)。
- 分支／commit：`feature/add-cloud-sync`（詳見本次提交紀錄）。

## 需求與原因

1. 自由測驗在「全部」範圍內原本一律採均勻隨機抽題，已熟練答對的題目與常錯題目出現機率相同，不易集中加強易錯題或減少重複刷到已答對題目；使用者希望可依習慣調整出題頻率，並在設定面板也能同步調整。
2. 使用者希望在網站內提供「問題回報」頁面讓使用者直接回饋題目或介面問題，並在管理後台集中查看與追蹤處理狀態；初期先限定已登入的使用者才能看到入口與送出回報。

不在此次範圍：不改動「新題型練習（`practice`）」與「今日學習（`daily`）」的抽題／FSRS 排程；不改動自由測驗作答區既有的 `langissue1:...` 代碼複製流程；不導入第三方行為分析腳本。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 自由測驗抽題權重 | `buildSession()` 採均勻隨機 `sample()`／`shuffle()`，易錯題與已答對題出現機率相同 | 新增 `core/quiz-frequency.js` 與無放回加權抽樣 `weightedSample()`：依逐題紀錄計算權重（新題 1×、易錯未畢業題依錯誤率放大至 `weakWeight`、已答對一次溫和降權、熟練／連對降為 `masteredWeight`），支援一般選擇／填空題與按篇抽題的閱讀／JLPT 題型 |
| 出題頻率設定與同步 | 測驗頁與設定面板皆無出題頻率選項 | 測驗設定畫面與頂部「主題外觀」設定面板均提供 4 種預設模式（`均衡`、`加強易錯`、`少出已對`、`完全隨機`）及可展開的「進階倍率微調」（易錯 `1×～5×`、已答對 `0.1×～1×`），兩處透過 `PREFS_CHANGED_EVENT` 即時同步並納入備份與雲端快照白名單 |
| 問題回報入口與頁面 | 無站內回報頁面，僅能手動複製題目代碼 | 新增 `report.html` 與 `report-view.js`；入口僅於已登入使用者的導覽列「雲端同步」選單顯示。未登入直接造訪時只顯示說明與登入連結，不呈現表單；登入後可送出回報（含選填 `langissue1:...` 代碼）並查看自己的回報處理狀態 |
| 管理後台收件箱與資料庫 | `admin.html` 僅有成員管理名單；D1 無問題回報表 | 新增 D1 migration `0002_issue_reports.sql`（`issue_reports` 表）與 `/api/reports`、`/api/reports/mine`、`/api/admin/reports`、`/api/admin/reports/:id` 路由；`admin.html` 改為「成員管理／問題回報」雙分頁（預設停在成員管理），收件箱可篩選狀態、自動安全解碼附帶的 `langissue1:...` 代碼，並標記「已讀」「已解決」或「重新開啟」 |

## 規則、邊界與取捨

- 正常路徑：
  - 預設模式為「均衡」（`quizFreqPreset: 'balanced'`、`quizWeakWeight: '2.5'`、`quizMasteredWeight: '0.5'`）；切換至「完全隨機」（`1× / 1×`）或無任何作答紀錄時，`buildItemWeights()` 回傳 `null`，直接走原純隨機路徑。
  - 已登入使用者透過 `POST /api/reports` 送出回報後可在下方「我的回報紀錄」即時看到最新狀態；管理員（`owner`／`admin`）切換至 `admin.html` 的「問題回報」分頁即可檢視並標記狀態。
- 空資料、失敗、取消、重試與競態：
  - 所有權重皆設下限（`0.05`）與上限（`10`），不把任何題目權重歸零，避免題數較多時抽不滿一局。
  - 回報 API 強制通過 `checkOrigin()` 與 `requireMatchingAccount()`；未登入回 `401 UNAUTHENTICATED`，不在白名單回 `403 NOT_ALLOWED`，一般成員存取 `/api/admin/reports*` 回 `403 NOT_STAFF`。
  - 每位使用者每小時最多送出 10 則回報，超過回 `429 RATE_LIMITED` 與 `Retry-After`；主旨（1～100 字）、詳細說明（1～2000 字）、頁面路徑（≤120 字）與代碼（≤4000 字）均於前後端雙重驗證，前端渲染一律以 `textContent` 防 XSS。
  - 帳號執行「刪除我的雲端資料」（`DELETE /api/account`）時，同一交易內一併刪除該使用者的 `issue_reports` 紀錄，與 [privacy.html](../../privacy.html) 說明一致。
- 分級／語言／平台差異：
  - 出題頻率屬純前端偏好與抽題演算法，於 Workers 正式站、GitHub Pages、本機預覽與 Tauri APP 全平台一致生效；舊備份缺此欄位時自動採用預設「均衡」。
  - `report.html` 與 `admin.html` 同屬雲端站專屬頁，不打包進離線 APP 清單（`app/assets-manifest.json`），但在 Workers 白名單 `tools/build-site.mjs` 發布。
- 為什麼採這個方案？放棄什麼？
  - 採用 Efraimidis-Spirakis 無放回加權抽樣（`O(N log N)`），避免重複抽題且不影響大題庫流暢度；放棄為每個題目建立固定排序，保留練習變化性。
  - `admin.html` 採雙分頁且延遲載入問題回報列表，既保持後台精簡，又讓既有成員管理測試與初始載入零額外負擔。

## 影響範圍

- `assets/js/core/quiz-frequency.js`：新增出題頻率預設、正規化、單題權重與無放回加權抽樣純核心。
- `assets/js/core/quiz-engine.js`：`buildSession()`、`sampleReadingQuestions()`、`sampleJlptQuestions()` 支援選填 `weights`。
- `assets/js/ui/prefs.js`、`assets/js/ui/appearance.js`、`assets/js/ui/quiz-view.js`：新增出題頻率偏好預設、設定介面與 `PREFS_CHANGED_EVENT` 雙向同步。
- `assets/js/core/backup.js`、`assets/js/core/learning-backup.js`、`assets/js/ui/learning-backup-view.js`：將 3 個頻率偏好鍵納入可攜偏好與備份白名單。
- `worker/migrations/0002_issue_reports.sql`、`worker/src/db.js`、`worker/src/reports.js`、`worker/src/index.js`：新增 D1 `issue_reports` 資料表與 4 條回報 API 路由，並更新 `deleteAccount()`。
- `report.html`、`assets/js/ui/report-view.js`、`assets/js/ui/cloud-view.js`、`admin.html`、`assets/js/ui/admin-view.js`、`privacy.html`、`assets/css/theme.css`、`tools/build-site.mjs`：新增問題回報頁、登入選單入口、管理後台精簡收件箱、隱私說明與樣式。
- `tests/quiz-frequency.test.js`、`tests/worker-reports.test.js`、`tests/appearance-ui.test.js`、`tests/structure.test.js`、`tests/helpers/worker-env.mjs`、`tests/browser/suites/backup-content-regressions.mjs`、`tests/browser/suites/reports-and-frequency.mjs`：補齊單元、Worker D1 與 Chromium 測試。
- 各 HTML 頁面之 `<link rel="modulepreload">` 區塊（由 `node tools/build-preload.mjs` 自動更新）。

## 資料相容、遷移與回復

- 前端偏好新增 3 個字串欄位（`quizFreqPreset`、`quizWeakWeight`、`quizMasteredWeight`），舊本機資料與舊備份缺欄時自動套用預設「均衡」，無須遷移。
- Cloudflare D1 新增可重複執行（idempotent）遷移 `worker/migrations/0002_issue_reports.sql` 建立 `issue_reports` 資料表與索引，不更動既有資料表結構。回復程式不影響既有快照與成員資料。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-04 | `node tools/build-preload.mjs`、全量 `npm test`、定向複驗（`appearance-ui`／`worker-reports`／`quiz-frequency`／`structure`／`documentation-links`）、`npm run check:preload`、`npm run check:catalog` | `build-preload` 更新 23 頁並通過 `--check`；全量 `npm test` 首輪 1513/1519（6 項測試輔助設定修正後複跑 `appearance-ui`＋`worker-reports`＋`quiz-frequency` 18/18 PASS、`appearance-ui`＋`structure`＋`documentation-links` 36/36 PASS）；`check:catalog`（22 資源）PASS | 修正測試輔助與面板位置後採定向複跑，未再全量重跑無關單元測試 |
| 2026-12-04 | Chromium `reports-and-frequency`、`cloud-admin`、`backup-content-regressions`、`appearance-effects`、`cloud-hosting` | 五組套件全數 PASS（含測驗頁與設定面板出題頻率雙向同步、未登入閘門／防 XSS／後台收件箱標記已讀與已解決、備份偏好漂移 20 項、`appearance-effects` 40 組像素＋56 組 computed 零失敗、`cloud-hosting` 35 路徑 404） | 其餘無關瀏覽器套件未全量重跑 |
| 2026-12-04 | 遠端 D1 遷移（`wrangler d1 migrations apply lang-learn --remote`）、`npx wrangler deploy` 與正式站 12 項煙霧檢查 | `0002_issue_reports.sql` 遠端套用成功（4 commands，0.99ms）；部署成功（Version ID：`17f87241-2cfe-4094-97f0-1654f7b8befa`，上傳 38 檔）。`/report`、`/admin`、`/ja/quiz`、`/privacy` 與新增 JS 模組皆回 200 且含新版標記；未登入 `/api/reports/mine`、`POST /api/reports`、`/api/admin/reports` 全回 401；`/_headers`、`/package.json` 回 404 | 正式站真實 Google 帳號登入送出回報與後台點選流程待人工實測 |

## 未完成項目與發布狀態

- 尚待處理：合併 `main` 維持暫緩；正式站真實 Google 帳號登入後實測「問題回報」與「管理後台收件箱」。
- 提交／發布證據：已套用遠端 D1 遷移並發布至 Cloudflare Workers（`https://lang-learn.lang-learn.workers.dev`，Version `17f87241-2cfe-4094-97f0-1654f7b8befa`），並推送至 `origin/feature/add-cloud-sync`。

## 後續更正／取代

無。
