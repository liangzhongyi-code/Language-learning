# 2026-12-09-002：OK JLPT 模擬檢定流程、英日文口說關卡（含 Workers AI Whisper 備援）與松針薄荷主題

## 基本資訊

- 日期／時區：2026-12-09（Asia/Taipei）
- 類型：功能／外觀／平台 API
- 狀態：已發布（Cloudflare Workers Version ID `a804d01d-88c8-42a1-80a4-e05d6fba8627`）；已提交至 `feature/add-cloud-sync`，未合併 `main`
- 核准狀態與依據：使用者於對話中確認採用全部三項（OK JLPT 模擬檢定流程、松針薄荷配色、多鄰國風格口說關卡層級 1＋層級 2）並指示直接實作完成與部署
- change-id／規格：無另立 openspec；沿用 `docs/logic-changes/2026-10-22-002-jlpt-mock-implementation.md`、`docs/logic-changes/2026-10-23-002-jlpt-n1-reading-implementation.md` 與 `docs/logic-changes/2026-12-09-001-dual-accent-beta-palettes.md`
- 相關前次紀錄：[2026-12-09-001 新增 4 款雙強調色 Beta 主題](2026-12-09-001-dual-accent-beta-palettes.md)、[2026-11-26-002 漢字表、文法點排程、閱讀逐句朗讀與點詞、跟讀](2026-11-26-002-study-tools.md)
- 分支／commit：`feature/add-cloud-sync`（提交後補齊或以最新 git 歷史為準）

## 需求與原因

1. 既有日文測驗頁的 JLPT 模擬採「作答即揭曉對錯」模式，缺乏擬真考場節奏（不提前揭曉、答題卡跳題、交卷成績單、分科進度條與錯題集中複習）。使用者希望導入 OK JLPT 風格的檢定流程與柔和的松針薄荷視覺配色。
2. 既有跟讀僅附掛於日文漢字／文法／閱讀條目內，英文沒有獨立口說練習，且在 iPhone Safari 或 Firefox 等不支援 Web Speech 辨識的環境無法取得文字對比回饋。使用者希望新增英／日文多鄰國風格口說關卡，同時具備純前端即時辨識（層級 1）與透過現有 Cloudflare Worker 串接 Workers AI Whisper 的跨瀏覽器備援（層級 2）。
3. 本次不涵蓋：JLPT 官方聽力音檔題庫製作、發音音素級評分、AI 情境對話（層級 3）、Microsoft Clarity 導入。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 主題色票 | 12 款主題（8 款標準＋4 款 Beta 雙強調色） | 新增第 13 款「松針薄荷（`mint`）」主題，含深／淺雙模式，全數表面達 WCAG AA 對比 |
| 日文 JLPT 練習 | 僅可在 `ja/quiz.html` 逐題即時揭曉對錯 | 新增 `ja/exam.html`（「檢定」導覽頁籤），提供 N5 言語知識卷、N5 綜合模擬卷（含閱讀）、N1 讀解專項卷；作答中延後揭曉，具倒數計時、標記待檢查、答題卡跳題、180 分制成績單（合格線／OK 合格印章／分科 60 分制進度條與 19 分基準線／聽力誠實標註未測）、逐題回顧「全部／只看答錯」網格、單題錯題解析與暖黃考點解析卡、一鍵重做錯題 |
| 英／日文口說練習 | 僅日文部分頁面有單句跟讀按鈕；無英文口說頁；不支援 Web Speech 的瀏覽器只能錄音無文字比對 | 新增 `en/speaking.html` 與 `ja/speaking.html`（「口說」導覽頁籤），提供正常／慢速朗讀（0.65×）、連過統計、即時逐字／假名綠紅對比、「現在不方便說話（先跳過）」、結算待加強重練；支援自動／瀏覽器辨識（層級 1）／雲端 AI Whisper（層級 2）／只錄音自評四種引擎 |
| Worker API 與 D1 | 無語音辨識端點與用量資料表 | `wrangler.jsonc` 綁定 Workers AI（`AI`）；新增 D1 遷移 `0003_speech_usage.sql`；新增 `GET /api/speech/status` 與 `POST /api/speech/transcribe`（`@cf/openai/whisper-large-v3-turbo`，限已登入白名單使用者，每小時 60 次／每日 200 次，音檔上限 1 MB，不保存音訊）；刪除帳號一併清除 `speech_usage` |
| 桌機寬度導覽列右側群組 | `.topbar-right` 換行時靠左排列，展開「主題外觀」面板可能向左超出視窗 | `.topbar-right` 加上 `margin-left: auto`，換行時維持靠右對齊，面板始終在視窗內開啟 |

## 規則、邊界與取捨

- 正常路徑：
  - 模擬檢定以官方合格線（N5 80/180、N1 100/180）與單科基準分（19/60，該科題數 ≥ 4 題時檢查）判定 `OK 合格` 或 `未達標`。最近 10 次成績保存在獨立鍵 `lang-learn.jlpt-exam-history.v1`，不更動可攜備份偏好白名單。
  - 口說關卡英文採逐詞 LCS 對齊並展開常見縮寫（`I'm`／`I am`、`don't`／`do not` 等）；日文沿用 `core/shadow-compare.js` 雙參照（原句與假名讀音）比對；過關門檻 75%、完美門檻 92%。引擎偏好存於獨立鍵 `lang-learn.speaking.v1`。
  - 雲端 AI 辨識僅在雲端網域啟用；未登入時 `GET /api/speech/status` 回 200 `{ available, authenticated: false }` 避免主控台 401 噪音；`POST /api/speech/transcribe` 強制檢查 Origin、session 與白名單，使用 D1 單次 `batch` 同時核對權限與每小時／每日額度，只寫入匿名次數紀錄，絕不儲存錄音。
- 空資料、失敗、取消、重試與競態：
  - 題庫尚無官方聽力音檔，成績單將聽力列標註「未測」而非造假分數。
  - 瀏覽器辨識報錯（如 `service-not-allowed`、`network`）或無內建辨識時，畫面提供一鍵切換「雲端 AI 辨識」或「只錄音自評」。
  - `POST /api/speech/transcribe` 對空白音檔（400）、超過 1 MB（413）、不支援語言（400）、未綁定 AI（503）、超額（429 附 `Retry-After`）回傳明確錯誤碼並於前端轉成中文提示。
- 分級／語言／平台差異：
  - `ja/exam.html` 僅限日文（依現有 JLPT N5 255 題、日文閱讀 32 題、N1 讀解 350 題）；切語言會安全退回英文首頁。
  - `speaking.html` 同時支援 `en` 與 `ja`，導覽列切換語言會停留在對方的口說頁。
  - 錄音自動挑選瀏覽器支援的 MIME（依序 `audio/webm;codecs=opus`、`audio/webm`、`audio/mp4`、`audio/ogg;codecs=opus`）以相容桌面 Chromium 與 iPhone Safari。
- 為什麼採這個方案？放棄什麼？
  - 採獨立頁 `ja/exam.html` 與 `en/ja/speaking.html` 而非塞入 `quiz.html`，避免干擾既有自由測驗逐題交易保存與 FSRS 排程。
  - 檢定歷史與口說引擎設定採獨立本機鍵而不納入備份白名單，避免破壞舊版備份還原相容性（已以 `backup-content-regressions` 驗證）。
  - 口說關卡不寫入 FSRS 學習對錯統計，因語音辨識受麥克風與口音影響，畫面誠實說明「系統是否聽懂」而非發音評分。

## 影響範圍

- 外觀與樣式：`assets/js/core/appearance.js`、`assets/js/ui/theme-boot.js`、`assets/css/theme.css`、`index.html`、`help.html`
- OK JLPT 模擬檢定：`assets/js/core/jlpt-exam.js`、`assets/js/ui/exam-view.js`、`ja/exam.html`
- 多鄰國風格口說關卡：`assets/js/core/speaking-quest.js`、`assets/js/ui/speaking-view.js`、`assets/js/ui/speech.js`（新增選用 `rate` 語速參數）、`en/speaking.html`、`ja/speaking.html`
- 導覽、啟動、清單與預載：`assets/js/ui/nav.js`、`assets/js/ui/page-boot.js`、`app/assets-manifest.json`、`tools/build-preload.mjs`、`ja/index.html`、`en/index.html`、`privacy.html`（及經 `build-preload.mjs` 更新的 26 頁預載區塊）
- Cloudflare Worker 與 D1：`wrangler.jsonc`、`worker/migrations/0003_speech_usage.sql`、`worker/src/speech.js`、`worker/src/db.js`、`worker/src/index.js`
- 測試：`tests/jlpt-exam.test.js`、`tests/speaking-quest.test.js`、`tests/worker-speech.test.js`、`tests/browser/suites/exam-and-speaking.mjs`、`tests/structure.test.js`、`tests/theme.test.js`、`tests/appearance-ui.test.js`、`tests/helpers/worker-env.mjs`

## 資料相容、遷移與回復

- 舊有 IndexedDB 學習紀錄、`lang-learn.prefs.v1` 與備份格式（v1／v2）完全相容，未更動任何既有欄位。
- D1 新增 `0003_speech_usage.sql`（可重複執行 `CREATE TABLE IF NOT EXISTS` 與 `CREATE INDEX IF NOT EXISTS`），不影響既有 `users`、`sessions`、`snapshots`、`issue_reports` 等表。
- 若需回復，可移除新頁面與路由並停用 Workers AI 綁定；既有資料不受影響。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-09 | `node --test tests/structure.test.js tests/theme.test.js tests/appearance-ui.test.js tests/jlpt-exam.test.js tests/speaking-quest.test.js tests/worker-speech.test.js tests/worker-routing.test.js tests/worker-reports.test.js` | PASS（59/59 通過，含 13 款主題 WCAG AA 對比、core 層邊界、本地 D1 與 Whisper mock 速率上限及刪帳清理） | 未呼叫真實外部 Workers AI 模型推論 |
| 2026-12-09 | `npm run check:preload` | PASS（26 頁預載清單一致） | 無 |
| 2026-12-09 | `node tests/browser/run.mjs --suite exam-and-speaking` | PASS（Chromium 端對端驗證模擬考作答→跳題→交卷成績單→錯題解析→重做錯題，以及英／日文口說關卡模擬辨識與跳過結算） | 瀏覽器語音辨識以測試替身模擬，未測真實麥克風收音 |
| 2026-12-09 | `node tests/browser/run.mjs --suite module-preload` | PASS（26 頁與各查詢變體預載與實載模組完全一致） | 無 |
| 2026-12-09 | `APPEARANCE_CASE_FILTER='mint' node tests/browser/run.mjs --suite appearance-effects` | PASS（4 組像素量測＋8 組 computed，0 失敗；並順帶揪出並修復 `.topbar-right` 換行靠左問題） | 其餘舊款配色於前次紀錄驗證 |
| 2026-12-09 | `node tests/browser/run.mjs --suite backup-content-regressions` | PASS（20/20 備份相容與偏好護欄通過） | 無 |
| 2026-12-09 | `npx wrangler d1 migrations apply lang-learn --remote` | PASS（套用 `0003_speech_usage.sql`，3 commands，1.07ms） | 無 |
| 2026-12-09 | `npx wrangler deploy` | PASS（Version ID `a804d01d-88c8-42a1-80a4-e05d6fba8627`，綁定 `DB`、`AI`、`ASSETS`） | 無 |
| 2026-12-09 | 線上站 HTTP 冒煙檢查（`/ja/exam`、`/ja/speaking`、`/en/speaking`、`/api/speech/status`、未登入 `POST /api/speech/transcribe`） | PASS（頁面皆 200；`/api/speech/status` 回 `available: true` 與 `@cf/openai/whisper-large-v3-turbo`；未登入轉寫回 `401 UNAUTHENTICATED`） | 真實 Google 登入後的實機 iPhone Safari／桌機麥克風錄音轉寫需人工實測 |

## 未完成項目與發布狀態

- 尚待處理：
  - 人工以已登入帳號在桌機瀏覽器與 iPhone Safari 實測真實麥克風錄音與 Workers AI Whisper 轉寫準確度。
  - JLPT 聽力音檔題庫與 N4～N2 模擬題尚未補齊，成績單目前對聽力維持誠實標註「未測」。
- 提交／發布證據：Cloudflare Workers 已部署至 `https://lang-learn.lang-learn.workers.dev`（Version ID `a804d01d-88c8-42a1-80a4-e05d6fba8627`）；已提交推送至 `origin/feature/add-cloud-sync`，未合併 `main`。

## 後續更正／取代

無。
