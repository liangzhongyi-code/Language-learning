# 2026-12-23-002：Gemini YouTube 影片一鍵 AI 解析與 D1 雲端共享曲庫

## 基本資訊

- 日期／時區：2026-12-23（Asia/Taipei）
- 類型：功能／後端 API／D1 資料庫／AI 整合
- 狀態：已發布 Cloudflare Workers（Version `c7af2f00-92bb-4e8f-870a-a61ea9513ff9`，遠端 D1 `0004_cloud_videos.sql` 已套用且 `available: true`）；尚未合併 `main`
- 核准狀態與依據：使用者已設定 Cloudflare Secret `GEMINI_API_KEY`，核准採用 Gemini YouTube URL 影片理解＋D1 雲端共享曲庫＋非擁有者每日 3 首限額
- 相關前次紀錄：[2026-12-22-002 日文影片嵌入與歌詞教學模組](2026-12-22-002-video-lyrics-learning.md)
- 分支／commit：`feature/add-cloud-sync`（本次提交記錄於 Git 歷史）

## 需求與原因

使用者上傳任意 YouTube 連結（MV、Live、Cover 或教學片）時，外部歌詞庫時間軸容易對不上或查無資料。改由伺服器端使用 `GEMINI_API_KEY` 直接將公開 YouTube 網址交由 Gemini 解析，並將結果永久存入 D1 共享曲庫，第二次點開即可直接播放，無須重複解析。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 影片與歌詞匯入方式 | 僅能手動貼上 LRC／SRT／純歌詞並存於單一瀏覽器 `localStorage` | 新增「✨ AI 一鍵解析 YouTube 影片」：已登入成員貼上公開 YouTube 網址即由 Gemini Interactions API（`gemini-4-hydrogen`）產出時間軸、日文原文、假名、漢字 ruby 標註、繁體中文翻譯與文法筆記，並永久存入 D1 `cloud_videos` |
| 重複開啟或跨裝置觀看 | 換裝置或換帳號無法看到，須重新匯入 | 所有已登入成員直接從「☁️ 雲端共享曲庫」點開即播；重複貼同一支已收錄網址直接命中 D1 快取秒開，不重複呼叫 Gemini、不扣額度 |
| 每日額度控管 | 無 | 依台灣日期（`Asia/Taipei`）記錄於 D1 `video_ai_usage`：擁有者（`owner`）無上限且可強制重新解析；非擁有者每日限 3 首（快取命中與解析失敗皆不扣額度） |
| 刪除權限與帳號清理 | 無雲端資料 | 擁有者可刪任意雲端影片，一般成員可刪自己建立的影片；刪除帳號時一併清除 `video_ai_usage` 並去識別化 `cloud_videos` 建立者欄位 |

## 規則、邊界與取捨

- `GEMINI_API_KEY` 僅透過 Cloudflare Secret 注入 Worker，不進版控也不回傳前端。
- 後端嚴格驗證 11 碼 YouTube ID 並固定組裝 `https://www.youtube.com/watch?v=<id>`，杜絕 SSRF 或任意 URL 注入；寫入端點皆受既有 `checkOrigin` 與 `requireMatchingAccount` 保護。
- `sanitizeAnalyzedPayload` 自動校正 AI 回傳的 `ruby` 字元索引、收斂重疊時間軸並限制上限 300 句，避免前端 `<ruby>` 錯位。
- 保留原本的「本機手動匯入（LRC／SRT／純歌詞＋節拍對時）」與「內建示範教材」，未登入訪客仍可離線或於本機使用。

## 影響檔案

- D1 與 Worker：`worker/migrations/0004_cloud_videos.sql`、`worker/src/db.js`、`worker/src/videos.js`、`worker/src/index.js`
- 前端：`assets/js/ui/video-view.js`、`assets/css/layout-video.css`、`ja/videos.html`
- 測試：`tests/helpers/worker-env.mjs`、`tests/worker-videos.test.js`

## 資料相容、遷移與回復

- `0004_cloud_videos.sql` 全數使用 `CREATE TABLE IF NOT EXISTS` 與 `CREATE INDEX IF NOT EXISTS`，可重複執行且不影響既有資料表。
- 既有使用者本機 `localStorage` 中的手動匯入影片不受影響，仍列於「本機手動匯入」區塊。
- 回復方式：還原本次提交並重新部署即可；新增的 D1 表不干擾舊版 Worker。

## 驗證指令與實際結果

- `node --test tests/worker-videos.test.js tests/worker-speech.test.js tests/structure.test.js tests/app-assets.test.js`：67/67 通過（含本機 Miniflare D1 與假 Gemini 伺服器驗證快取命中、非擁有者 3 首上限、失敗不扣額度、台灣日界重置、擁有者無限次與刪除權限隔離）。
- `npm run check:preload`：PASS preload 28 頁。
- `node tests/browser/run.mjs --suite video-learning`：`PASS video-learning`。
- `npx.cmd wrangler d1 migrations apply lang-learn --remote`：遠端 D1 套用 `0004_cloud_videos.sql` 成功。
- `npm run deploy`：部署成功至 `https://lang-learn.lang-learn.workers.dev`（Version ID `c7af2f00-92bb-4e8f-870a-a61ea9513ff9`）；線上 `GET /api/videos/status` 回傳 `available: true, dailyLimit: 3, model: "gemini-4-hydrogen"`。

## 未完成項目

- 尚未以真實 Google 帳號於線上頁面實際貼一支 YouTube 公開影片進行首次端對端 AI 解析測試（待使用者於線上實測確認）。
- `feature/add-cloud-sync` 分支尚未合併回 `main`。
