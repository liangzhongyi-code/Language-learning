# 2026-12-22-002：日文影片嵌入與歌詞教學模組（YouTube 循環、點詞收藏、單句跟讀與節拍對時）

## 基本資訊

- 日期／時區：2026-12-22（Asia/Taipei）
- 類型：功能／新頁面／純核心／本機儲存
- 狀態：已發布（Cloudflare Workers Version `738c7c63-842a-4d3d-bd95-c524beb09493`）；尚未合併 `main`
- 核准狀態與依據：使用者檢閱影片歌詞教學實作計畫後核准直接實作並進行完整漏洞審查
- change-id／規格：外部實作計畫（`2026-12-22-lang-learn-影片歌詞教學實作計畫.html`）
- 相關前次紀錄：[2026-11-26-002 閱讀點詞與跟讀](2026-11-26-002-study-tools.md)、[2026-12-09-002 口說關卡與 Whisper 備援](2026-12-09-002-jlpt-exam-speaking-mint.md)、[2026-12-21-003 純淺色日系教室改版](2026-12-21-003-pure-light-japanese-classroom.md)
- 分支／commit：`feature/add-cloud-sync`（本次提交記錄於 Git 歷史）

## 需求與原因

使用者希望在站內嵌入 YouTube 影片並結合歌詞進行精聽、單句循環、點詞查字典與口說跟讀訓練（參考 KAI Loop 的影片跟讀體驗）。

為了兼顧「想練任意歌曲與影片」及「遵守著作權與零靜態外部網域約束」，採行以下設計：
1. 不在公開專案硬編碼商業歌曲完整歌詞；內建 2 支免版權原創教學示範教材（附逐句假名、中文與文法筆記，離線以站內假名朗讀模擬時間軸運作）。
2. 提供私人本機「匯入 YouTube 影片與歌詞」精靈，支援任意 YouTube 網址與 LRC／SRT／區間雙語標記／行內假名 `漢字(かな)`／純歌詞，以及內建「節拍對時器（Tap-to-Sync）」，僅保存於使用者個人瀏覽器 `localStorage` 並可匯出／匯入 JSON 與 LRC。
3. 深度複用既有 `core/reading-lookup.js`、`ui/platform/library-service.js` 與 `core/speaking-quest.js`（瀏覽器 Web Speech API＋已登入 Workers AI Whisper 備援）。

不在本次範圍：
- 英文教室 `en/videos.html` 頁面啟用（核心與 UI 模組已預留 `lang` 參數，待後續開通）。
- Cloudflare D1 私人影片跨裝置同步表（本次先採本機儲存＋歌單 JSON 匯出匯入，不異動既有學習備份格式）。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 日文教室影片歌詞教學入口 | 無此功能 | 新增 `ja/videos.html`，於日文導覽列「更多 ▾」與日文首頁「進階練習與工具」提供入口 |
| 影片播放與單句循環 | 僅文字朗讀與跟讀 | 執行期動態載入 YouTube IFrame API（`youtube-nocookie.com`），支援逐句高亮、點時間碼跳播、A-B 單句循環（含最後一句 `ended` 自動回跳）、`0.5x–1.5x` 倍速、假名／中文／盲聽遮罩與快捷鍵 |
| 歌詞來源與時間軸製作 | 無 | 支援貼上或載入 `.lrc`、`.srt`、區間雙語與行內假名 `漢字(かな)`；純歌詞可進入 Tap-to-Sync 節拍對時器邊播邊按 `Enter` 打時間軸（部分對時保留未標記句） |
| 歌詞點詞查字典與單字簿連動 | 僅閱讀短文頁支援 | 歌詞頁複用 `reading-lookup` 與 `library-service`：有 `ruby` 用手寫讀音、無 `ruby` 自動切連續漢字，點詞即時查字典／漢字表並可一鍵加入收藏單字簿；同時修復 `sentenceSegments` 忽略 `ruby.at` 造成重複漢字錯位與 `ます` 形誤判助詞 `ま` 的邊界 |
| 單句口說跟讀 | 需切至獨立口說頁 | 歌詞工作區內建單句跟讀抽屜，自動暫停影片並複用雙引擎口說評比與錄音回放 |

## 規則、邊界與取捨

- **正常路徑**：進入 `ja/videos.html` 可直接開啟內建示範教材或匯入個人 YouTube 影片＋歌詞；播放期間僅局部更新 DOM，不重繪 YouTube iframe。
- **安全與輸入防線**：
  - `extractYoutubeId` 嚴格限定 YouTube 白名單網域與 11 碼 `[A-Za-z0-9_-]{11}` ID，拒絕非白名單網址與非 http/https 協定。
  - 所有動態輸出均經 `esc()` 逸出；檔案匯入前先檢查 `file.size`（JSON 上限 2 MB、字幕檔上限 500 KB 且截斷 `200,000` 字元），防止大檔凍結與配額耗盡；單帳號本機上限 50 部、單部上限 500 句、`ruby` 與 `createdAt` 皆設上限與格式驗證。
- **非同步競態與資源生命週期防護（經雙子代理獨立審查後加固）**：
  - 播放器掛載採單調遞增 `playerMountSeq`，快速切頁／換片時過期 `YT.Player` 立即銷毀；`loadYoutubeApi` 失敗或逾時時移除失效 `<script>` 並以單一等待佇列取代巢狀全域回呼，避免重試永遠卡逾時。
  - 單句跟讀採 `speakSessionSeq` + `AbortController` + 區域 `stream` 與 `activeReplayAudio` 控管；切句／收合／離頁會立即中止雲端辨識、釋放麥克風與停止重播音軌，避免延遲 `MediaRecorder.stop` 或 `SpeechRecognition.onend` 覆寫新句。
- **互動邊界與離線降級**：
  - 離線或 YouTube API 載入失敗時自動降級為站內朗讀模擬播放器；無時間軸句子停用循環按鈕與 `L` 快捷鍵；盲聽遮罩同步套用於左側當前句與 Demo 舞台並阻擋未揭曉時誤觸點詞；`handleKeyDown` 忽略輸入框、修飾鍵、`isComposing` 與長按 `repeat`。
- **取捨**：為通過全站零靜態外域規範且不破壞既有 v1/v2 備份驗證，YouTube IFrame API 採執行期動態載入，自訂影片與顯示偏好存於獨立 `localStorage` 鍵（`lang-learn.custom-videos.v1`、`lang-learn.video-ui.v1`），不寫入 `lang-learn.prefs.v1`。

## 影響範圍

- [ja/videos.html](../../ja/videos.html)：新增日文影片與歌詞教學頁面（無靜態外域引用）。
- [assets/css/layout-video.css](../../assets/css/layout-video.css)：新增影片庫、雙欄工作區、盲聽遮罩、編輯器與節拍對時樣式（零硬編碼色碼）。
- [assets/js/core/video-lyrics.js](../../assets/js/core/video-lyrics.js)：新增純核心（YouTube ID 驗證、LRC/SRT/雙語與行內假名解析、時間軸定位、A-B 循環判定、序列化、清理驗證與 `autoKanjiSegments`）。
- [assets/js/core/reading-lookup.js](../../assets/js/core/reading-lookup.js)：`sentenceSegments` 改優先使用 `r.at` 對齊重複漢字；`lookupWord` 僅將 `まで` 視為助詞，不再誤判 `ます` 形。
- [assets/js/data/ja/videos.js](../../assets/js/data/ja/videos.js)：新增 2 支免版權原創日文示範教材。
- [assets/js/ui/platform/youtube-player.js](../../assets/js/ui/platform/youtube-player.js)：新增 YouTube IFrame API 動態封裝與離線朗讀模擬時間軸播放器。
- [assets/js/ui/platform/video-store.js](../../assets/js/ui/platform/video-store.js)：新增私人自訂影片本機儲存與顯示偏好層。
- [assets/js/ui/video-view.js](../../assets/js/ui/video-view.js)：新增影片庫、雙欄學習工作區、匯入編輯器與 Tap-to-Sync 節拍對時器 UI。
- [assets/js/ui/page-boot.js](../../assets/js/ui/page-boot.js)、[assets/js/ui/nav.js](../../assets/js/ui/nav.js)、[ja/index.html](../../ja/index.html)、[tools/build-preload.mjs](../../tools/build-preload.mjs)、[app/assets-manifest.json](../../app/assets-manifest.json)：新增 `ja/videos.html` 頁面啟動、導覽入口、預載清單與首頁卡片。
- [tests/video-lyrics.test.js](../../tests/video-lyrics.test.js)、[tests/browser/suites/video-learning.mjs](../../tests/browser/suites/video-learning.mjs)、[tests/structure.test.js](../../tests/structure.test.js)：新增純核心單元測試、隔離瀏覽器 E2E 測試與頁面清單更新。

## 資料相容、遷移與回復

- 不改動既有學習紀錄 IndexedDB schema、D1 資料表、雲端同步快照或 `lang-learn.prefs.v1` 可攜偏好白名單；v1/v2 備份完全相容。
- 自訂影片獨立存放於 `localStorage['lang-learn.custom-videos.v1']`，顯示偏好存於 `localStorage['lang-learn.video-ui.v1']`，並提供單獨 JSON 匯出／匯入。
- 回復時移除新頁與對應模組、還原接線檔並重跑 `node tools/build-preload.mjs` 即可，不影響任何既有學習資料。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-22 | `npm run check:preload` | PASS（`PASS preload 27 頁`） | — |
| 2026-12-22 | `node --test tests/video-lyrics.test.js tests/reading-lookup.test.js tests/structure.test.js tests/build-site.test.js` | PASS（36/36，含結構守門、重複漢字 `ruby.at`、LRC/SRT/部分對時回歸） | 未跑其餘無關題庫單元測試 |
| 2026-12-22 | `node tests/browser/run.mjs --suite video-learning` | PASS（示範片點詞收藏、LRC 匯入、mock YouTube 跳句／A-B 循環／最後一句 `ended` 循環、盲聽防反轉、快捷鍵、部分對時保留、重整持久化與二次刪除） | 真實 YouTube 外部網路 iframe 播放與真機 Safari 需線上實測 |
| 2026-12-22 | `node tests/browser/run.mjs --suite page-loading` | PASS | — |
| 2026-12-22 | `node tests/browser/run.mjs --suite module-preload` | PASS（全部 27 頁＋所有級別／題源變體預載與實際載入一致） | — |
| 2026-12-22 | `node --test tests/backup-validation-regression.test.js tests/learning-backup.test.js tests/speaking-quest.test.js` | PASS（24/24，既有備份與口說核心零回歸） | — |
| 2026-12-22 | `npx wrangler deploy` | PASS（Version ID `738c7c63-842a-4d3d-bd95-c524beb09493`）＋線上 `/ja/videos` HTTP 200、0 JS 例外、雙視圖截圖驗證 | — |

## 未完成項目與發布狀態

- 尚待處理：英文教室 `en/videos.html` 與雲端 D1 私人影片跨裝置同步（視後續需求決定是否追加）。
- 提交／發布證據：已部署 Cloudflare Workers（`https://lang-learn.lang-learn.workers.dev/ja/videos`，Version `738c7c63-842a-4d3d-bd95-c524beb09493`）；已提交並推送至 `origin/feature/add-cloud-sync`（不合併 `main`）。

## 後續更正／取代

- **2026-12-22 二次複查修復（Workers Version `24360240-3380-46c1-bd06-f7aad9e23cb6`）**：
  1. `video-view.js`：修正 `getUserMedia` 等待期間按停止導致背景幽靈錄音（新增 `speakReady`）；修正 `browser` 模式手動停止／逾時提早清空 `activeRec` 造成辨識結果遺失與文案卡死（新增 `speakStopping`，保留 `activeRec` 至 `onend`）；補上 `cloud` 模式空錄音提示與 `sync` 模式專屬錯誤文案。
  2. `video-lyrics.js`：`formatTimestamp` 改以整數四捨五入消除百分秒往返 -0.01s 浮點漂移；`parseLyricsInput`、`sanitizeVideoItem` 與 `data-sync-save` 改為保留原始歌詞順序與混合部分對時未標記句；`findActiveCueIndex` 改為逐句掃描所有帶時間句，不再因開頭／中間未標記句失效。
  3. `reading-lookup.js`：補上常見多字助詞（`だけ`/`ばかり`/`なら` 等）、剩餘全假名檢查與動詞／形容詞活用語尾相容性加分，修正無 `reading` 純漢字查錯多義動詞（`外に出た`→`出る`、`駅に着いた`→`着く`、`事件が起こった`→`起こる`、`話だけ`→`話`）。
  4. `youtube-player.js`：示範播放器到 `duration` 呼叫 `onTime` 後先檢查 `currentSec >= duration` 再觸發 `pause('ended')`，避免最後一句單句循環雙重 `seekTo` 截斷朗讀。
  5. `nav.js`：Speculation Rules 的 `immediate` 選擇器由 `.tabs a[href]` 收斂為 `.tabs > a[href]`，避免誤抓「更多 ▾」下拉選單內全部頁面。
  6. `video-store.js`：`importCustomVideos` 迴圈帶入遞增時間戳避免同毫秒重複 ID。
  7. APP 打包與預載測試同步：`app/scripts/stage-web.mjs` 白名單補入 `assets/icons`，同步更新 `app/prototype-manifest.json`、`tests/app-assets.test.js` 與 `tests/module-preload.test.js` 至 27 頁。
  8. 驗證：`node --test tests/video-lyrics.test.js tests/reading-lookup.test.js tests/structure.test.js tests/build-site.test.js tests/module-preload.test.js tests/app-assets.test.js` **74/74 PASS**、`npm run check:preload` PASS、Chromium `video-learning` PASS。
