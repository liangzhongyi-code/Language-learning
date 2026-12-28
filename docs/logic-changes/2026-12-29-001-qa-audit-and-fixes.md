# 2026-12-29-001：全站 QA 稽核與邏輯、排版、相容性修復

## 基本資訊

- 日期／時區：2026-12-29（Asia/Taipei）
- 類型：修復／資料契約／排程／介面與響應式排版／相容性／文件同步
- 狀態：已驗證（已提交並待推送至 `feature/add-cloud-sync`；尚未重新部署至 Cloudflare Workers）
- 核准狀態與依據：使用者於 2026-12-29 明確要求執行全站完整 `/qa` 測試並直接修復邏輯與跑版問題
- change-id／規格：跨既有 `add-daily-learning`、`add-offline-study-suite`、`add-jlpt-mock-source`、`add-jlpt-n1-reading` 與 `feature/add-cloud-sync` 功能之缺陷修復
- 相關前次紀錄：[2026-12-27-001 主畫面測驗頁新增 50 音單行細項分組與不限題數／自訂題數](2026-12-27-001-main-kana-fine-groups-unlimited-quiz.md)、[2026-10-15-002 文法頁連接線只畫畫面附近](2026-10-15-002-grammar-render.md)
- 分支／commit：`feature/add-cloud-sync`（`63ed9a0`～`dc84ab2`，共 15 筆獨立修復提交）

## 需求與原因

針對線上正式站（`https://lang-learn.lang-learn.workers.dev/`，部署自 `feature/add-cloud-sync`）全站 31 頁與本機隔離環境 8 大端對端寫入流程執行完整 `/qa` 檢驗，發現 15 項涵蓋資料契約破壞、狀態鎖死、互動吞點擊、WCAG 對比度失效、響應式裁切、ES2020 解析失敗與說明文件過時之實質缺陷，需逐項從根因修復並補齊回歸測試。

不在此次範圍：重構網站整體視覺風格（另以 `/gemini-frontend-design` 產出優化建議供後續決策）、安裝並執行 `wrangler` Worker 後端整合測試或重新部署 Cloudflare Workers。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 無限連刷作答後匯出備份或雲端同步（ISSUE-001） | `submitUnlimited()` 只寫 `reviewEvents` 未建 `sessions`，導致 `validateLearning()` 外鍵失敗，複製代碼、下載檔案與雲端同步全面無法匯出 | 每次 `submitUnlimited()` 同步維護對應的 `completed` session（含 `orderedEntryIds`、`submittedReviewIds`、`questionSnapshots`），備份匯出與同步全程合法且不干擾 `listActive()` |
| 每日學習新字額度由 `5 → 0 → 5/10/20`（ISSUE-002） | 切為 `0 個` 後清單轉為空陣列且 `status: 'completed'`；再調回 `5/10/20 個` 時 `daily-service` 略過且 `revisePendingNew` 不補槽位，當日永遠卡在 0 題 | 空額度計畫（0 筆且 `sessionId === null`）或進行中新字段在 `newLimit` 提高時，透過 `revisePendingNew` 依剩餘額度補足未開始新字槽位，複習段仍維持不插入新字 |
| 文法頁 390px 手機版語序色塊卡（ISSUE-004） | `.gram-list > .card` 使用單值 `contain-intrinsic-size: auto 440px` 且缺 `minmax(0, 1fr)` 與 `min-width: 0`，使畫面外卡片撐寬整欄至 440px，右側色塊、標籤、解說與朗讀鈕遭裁切 | 改用 `contain-intrinsic-block-size: auto 440px` 搭配 `grid-template-columns: minmax(0, 1fr)` 與 `min-width: 0`，保留 `content-visibility: auto`，390px 零裁切 |
| 單字頁桌機 4 欄卡片（ISSUE-005） | `.word` 三欄橫排壓縮 `.word-main` 至 70–92px 並套用 `overflow-wrap: anywhere`，導致 `noodle`、`cheese`、`ラーメン`、`コーヒー`、`ぎゅうにゅう` 字中斷行 | 將 `.word-tags` 移至 `.word-main` 下方靠左排列並改用 `overflow-wrap: break-word`，中英日單字單行完整顯示 |
| 教室頁 390px 手機導覽列（ISSUE-006） | `.topbar-right` 設 `flex-shrink: 0` 使 `flex-wrap: wrap` 無法生效，最右側「教學」鈕超出 375px 遭裁切；`.tabs` 露出原生水平捲軸 | 行動斷點改為 `flex-shrink: 1; max-width: 100%` 並微調緊湊內距，`.tabs` 隱藏原生捲軸條 |
| 已選 `.chip` 與已收藏星號 hover（ISSUE-007） | `.chip:hover:not(:disabled)` 權重 `(0,3,0)` 蓋掉 `.chip[aria-pressed='true']` `(0,2,0)` 背景為 `--accent-soft` 卻保留 `--accent-ink`，對比度崩跌至 ~1.2:1 | 排除已選狀態覆蓋並明確定義已選 hover 保持 `--accent` 配 `--accent-ink`（含 `.chip.on` 與已收藏按鈕） |
| JLPT N5 綜合模擬卷閱讀題（ISSUE-008） | `toReadingItems()` 將同一問句同時填入 `ask` 與 `stem`，文章上下重複顯示相同題幹 | `ask` 改為大題指導語「次の文章を読んで、質問に答えてください。」，`exam-view` 亦防禦性避免 `ask === stem` 重複輸出 |
| 單字簿空白名稱建立／改名（ISSUE-009） | 直接送進 `service.create('')` 後，`library-view` 未將 `INVALID_DATA` 等領域錯誤納入白名單，誤報「沒有變更：紀錄保存未完成」 | 前端先檢核空白並聚焦輸入欄，並由 `libraryActionErrorMessage()` 直接呈現領域驗證訊息（`INVALID_DATA`、`ENTRY_CONFLICT`、`QUOTA_EXCEEDED`、`INVALID_OPERATION`） |
| 測驗頁自訂題數輸入（ISSUE-010） | `change` 事件呼叫 `renderSetup()` 重建整份設定 DOM，輸入後立即點「開始測驗」會被吞掉；輸入無效數值靜默彈回無說明 | 改為就地局部同步 DOM 與膠囊選取狀態，不重建設定區塊；無效或超限數值顯示明確行內回饋訊息 |
| 學習歷程頁桌機格線與手機回饋設定（ISSUE-011） | 3 欄格線中右欄成就卡被迫單欄縱排 9 項撐高，左兩欄下方空出 ~500px；手機版「安靜模式」遭長說明壓成直排 | 上排改為統計卡＋五週日曆雙欄齊平，成就卡改全寬 3×3 矩陣；回饋設定改採結構化 `.history-toggle`，標題 `white-space: nowrap` |
| `/ja/widget` 簡易模式與無障礙標題（ISSUE-012） | `.w-pet-expand` 僅於 `:hover` 顯示導致觸控裝置無可見展開鈕；整頁缺少 `<h1>` | 於 `@media (hover: none), (pointer: coarse)` 常駐顯示 `.w-pet-expand` 與 `.w-pet-actions`；將 `.w-web-bar` 標題改為 `<h1 class="w-web-title">` |
| 使用教學、隱私權與單字／影片文案（ISSUE-013） | `help.html` 殘留已移除的「主題外觀／4 色票」；`privacy.html` 漏列英文口說與 YouTube AI 解析；日文單字搜尋欄寫「英文或拼音」；影片頁空狀態寫「點下方」 | 全面對齊現行設定面板、出題規則、AI 隱私揭露、依語言切換單字搜尋 placeholder 及修正「點上方」方位 |
| 日文首頁工具格與管理頁未登入畫面（ISSUE-014） | 日文首頁「進階練習與工具」5 張卡排 4 欄留 1 孤兒卡；`/admin` 未登入僅呈現裸字「需要管理權限」且無登入入口 | 補入第 6 張「角落迷你學習模式」改 3×2 滿格；`admin-view` 以 `.card.report-gate` 包裝狀態文字（精確維持「需要管理權限」且無 `<button>`）並於未登入時附 Google 登入連結 |
| 五十音單行熟練標記（ISSUE-015） | `kanaGroupMastered()` 誤讀不存在的 `rec.seen` / `rec.correct`，熟練標記永遠為 `false` | 改讀 `progress` 契約的 `rec.n` 與 `rec.w`，以 `Math.max(0, seen - wrong)` 正確計算正確率 |
| Windows `check:catalog` 與 ES2020 相容（ISSUE-016、017） | `build-catalog.mjs --check` 未正規化 CRLF 導致 Windows 檢查失敗；`video-lyrics.js` 與 `video-view.js` 含 ES2021 數字分隔底線違反 ES2020 解析守門 | 檢查前將 `\r\n` 正規化為 `\n`；移除 `200_000`、`2_000_000`、`512_000` 底線分隔符 |

## 規則、邊界與取捨

- 正常路徑：無限連刷每答一題即寫入或追加同一筆 `status: 'completed'` session；每日學習在純新字段且額度提高時補齊 `pending` 槽位；單字簿與測驗自訂題數先在前端即時回饋再進服務層。
- 空資料、失敗、取消、重試與競態：`submitUnlimited` 保留同一 `reviewId` 冪等重送不重複寫入；`revisePendingNew` 若原計畫為已完成且已建 session（`sessionId !== null`）則不重開已完成局；有到期複習題或複習段時絕不插入新字。
- 分級／語言／平台差異：中英日皆受惠於導覽列、單字卡、文法卡、歷程頁與 `.chip` 對比修復；`/ja/widget` 桌面外殼模式 `.w-web-bar` 維持 `display: none`，不影響 `288×366` 桌面尺寸約束。
- 取捨說明：針對 Pass 3 觀察到自訂單字簿（僅含 `魚`、`寿司`）進入 `practice.html?book=...` 顯示 0 題，查證係因 `assets/js/data/ja/practice.js` 為人工核對種子題庫且刻意排除中日同形字（`魚`）所致，屬於既有規格「不跨級、不拿全題庫補題」，本次不更改出題規則，僅列為後續 UX 提示優化項目。

## 影響範圍

- 核心邏輯：`assets/js/core/daily-plan.js`、`assets/js/core/jlpt-exam.js`、`assets/js/core/video-lyrics.js`
- 平台與頁面 UI：`assets/js/ui/platform/quiz-service.js`、`assets/js/ui/platform/daily-service.js`、`assets/js/ui/quiz-view.js`、`assets/js/ui/exam-view.js`、`assets/js/ui/library-view.js`、`assets/js/ui/vocab-view.js`、`assets/js/ui/video-view.js`、`assets/js/ui/history-view.js`、`assets/js/ui/widget-view.js`、`assets/js/ui/admin-view.js`
- 樣式與頁面：`assets/css/base.css`、`assets/css/layout-catalog.css`、`assets/css/layout-progress.css`、`assets/css/layout-widget.css`、`assets/css/layout-home.css`、`ja/index.html`、`help.html`、`privacy.html`
- 工具與新增回歸測試：`tools/build-catalog.mjs`、`tests/quiz-service.regression-1.test.js`、`tests/daily-service.regression-1.test.js`、`tests/jlpt-exam.regression-1.test.js`、`tests/library-view.regression-1.test.js`、`tests/quiz-view-custom-count.regression-1.test.js`、`tests/quiz-kana.regression-1.test.js`

## 資料相容、遷移與回復

不改變任何 IndexedDB store、索引、schema 版本或 localStorage 鍵名。新產生的無限連刷事件符合既有 v2 `sessions` 與 `reviewEvents` 關聯契約；每項修復皆為單一獨立 commit，必要時可個別 `git revert`。既有瀏覽器若於本次修復前曾因無限連刷殘留孤兒事件，需透過清除紀錄或另案遷移處理，本次未動既有資料。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-29 | 瀏覽器實測線上站全站 31 頁（桌面 1440×900 與手機 390×844）與本機隔離環境 8 大端對端寫入流程 | 完整盤點 15 項實質缺陷並截圖存證 | 真帳號 Google OAuth 登入、Cloudflare Workers 部署後線上重測 |
| 2026-12-29 | `node tools/build-preload.mjs --check` 與 `node tools/build-catalog.mjs --check` | 28 頁 preload PASS；22 檔 catalog PASS | 無 |
| 2026-12-29 | `node --test`（全部非 `worker-*` 前端與核心測試，含 6 支新回歸測試與 ES2020 解析守門） | 1,421 PASS / 0 FAIL / 4 SKIP（缺 `ts-fsrs` 開發依賴） | `worker-*.test.js` 與 `browser-worker-server.test.js`（本機未安裝 `wrangler`） |
| 2026-12-29 | 本機伺服器（`http://127.0.0.1:4173`）瀏覽器修復後重測 12 項驗收與截圖核對 | 12/12 PASS、0 Console Error | Workers 線上環境部署後複驗 |

## 未完成項目與發布狀態

- 尚待處理：執行 `wrangler deploy` 將最新 `feature/add-cloud-sync` 部署到 `lang-learn.lang-learn.workers.dev`；於已安裝開發依賴環境補跑 `worker-*.test.js` 與 `ts-fsrs` 上游對照測試。
- 提交／發布證據：已提交於 `feature/add-cloud-sync`（`63ed9a0`～`dc84ab2` 及本文件提交）；線上 Workers 尚未重新部署。

## 後續更正／取代

無。
