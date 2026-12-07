# 2026-12-07-001：新增「日系筆記（測試中）」全站介面風格

## 基本資訊

- 日期／時區：2026-12-07（Asia/Taipei）
- 類型：畫面／外觀／介面質感
- 狀態：已發布 Workers（2026-12-07，Version `815e8801-ac53-45b5-a58c-c6ccc2736d43`）；未合併 main。
- 核准狀態與依據：使用者於對話中明確要求將「稍微收斂成乾淨的日系筆記風」加入可選風格，於選項標示「測試中」、不設為預設，並覆蓋全站頁面。
- change-id／規格：本次未新增 OpenSpec；延續既有外觀偏好與備份白名單契約，文件規範依 [AGENTS.md](../../AGENTS.md) 與 [範本](TEMPLATE.md)。
- 相關前次紀錄：[2026-11-27-001 統一 SVG 圖示、Bento 分區、雙欄工作區、結算圓環與 3 款介面質感](2026-11-27-001-ui-polish-styles-bento.md)。
- 分支／commit：`feature/add-cloud-sync`（詳見本次提交紀錄）。

## 需求與原因

使用者希望在既有的三款介面質感之外，新增一款參考日系文具手帳與柔和版新粗野主義、但收斂為乾淨耐看的「日系筆記」風格供測試體驗。該風格必須覆蓋全站所有頁面與深淺雙模式，但不可改動既有預設值，避免影響未主動切換的使用者。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 可選介面質感 | 提供「現代俐落（`modern`）」「溫潤圓角（`soft`）」「極簡紙本（`editorial`）」共 3 款，外觀面板以 3 欄排列 | 新增第 4 款「日系筆記（`notebook`）」，選項卡標示「測試中」徽章與「柔邊硬影」說明，外觀面板改為 2×2 網格；預設維持 `modern` |
| 全站視覺覆蓋 | 無日系文具描邊硬影風格 | 於 `:root[data-style='notebook']` 實作覆蓋全站 23 頁的樣式：系統圓體堆疊、深淺自適應柔邊描線與無模糊實色硬陰影、膠囊按鈕與搜尋框、圓形印章入口徽章與圓形朗讀鈕、虛線分隔線、頁首標題淡色螢光底線、入口與閱讀卡柔和粉彩分色、漢字大字格練字十字線，去掉波點底紋與卡通插畫 |
| 偏好啟動與備份 | 啟動腳本與備份白名單僅接受 3 種 `style` 值 | `theme-boot.js`、`normalizeAppearance()`、`backup.js` 與 `learning-backup.js` 同步支援 `notebook`，舊備份缺欄仍安全預設為 `modern` |

## 規則、邊界與取捨

- 正常路徑：使用者於「主題外觀」面板點選「日系筆記（測試中）」後，`<html data-style="notebook">` 即時套用於全站所有頁面，並隨 `lang-learn.prefs.v1`、手動備份與雲端同步保存。
- 空資料、失敗、取消、重試與競態：未設定偏好或舊備份缺少 `style` 時，一律回退預設 `modern`；未知 `style` 值於 `normalizeAppearance()`、`theme-boot.js` 回退 `modern`，於 `backup.js` 拒絕整個壞偏好區塊。
- 分級／語言／平台差異：不使用外部字型或 CDN，圓體採用本機／系統字型回退（`Hiragino Maru Gothic ProN`、`Yu Gothic UI`、`BIZ UDPGothic`、`PingFang TC` 等）；所有描邊、陰影與柔彩底色皆由既有通過 WCAG AA 驗證的語意 token 透過 `color-mix` 推導，深淺 2 模式 × 8 色票（共 16 組）皆適用。
- 降低特效相容：開啟「降低特效」時停用日系筆記的 hover／active 位移與卡片分色底色，維持實心 `--surface` 與靜態呈現。
- 取捨說明：相較參考站點，主動移除波點背景與吉祥物插畫、縮小描邊寬度（`1.5px–2px`）與硬陰影高度（`2px–4px`），並在五十音緊湊對照表保留輕量邊框，避免高密度表格過於擁擠。

## 影響範圍

- `assets/js/core/appearance.js`：於 `STYLES` 新增 `{ value: 'notebook', label: '日系筆記', note: '柔邊硬影', badge: '測試中' }`，預設仍為 `modern`。
- `assets/js/ui/theme-boot.js`：白名單加入 `'notebook'`，避免已選此風格者載入閃爍。
- `assets/js/ui/appearance.js`：將介面質感改為 4 款 2×2 排列，並渲染選項上的 `測試中` 徽章（`.appearance-tag`）。
- `assets/css/theme.css`：新增 `.appearance-tag`、`.preview-style-notebook`、修補 `.appearance-choice input` 的 `z-index` 避免預覽層遮擋 radio 圓點，並補齊完整的 `:root[data-style='notebook']` 全站深淺覆蓋樣式。
- `index.html`、`help.html`：同步更新首頁特色徽章（「8 款主題 × 4 種風格」）與使用教學中的介面質感說明。
- `tests/theme.test.js`、`tests/appearance-ui.test.js`、`tests/backup-validation-regression.test.js`：擴充至 384 種外觀組合驗證、確認預設維持 `modern`、驗證選項渲染「測試中」標籤與備份往返。
- `docs/logic-changes/2026-12-07-001-notebook-style.md`、`docs/logic-changes/README.md`：記錄本次變更與驗證結果。

## 資料相容、遷移與回復

於既有的可選字串偏好 `style` 合法值集合新增 `'notebook'`，不更動資料結構或既有預設值（`modern`），無需資料遷移。回復時還原上述變更即可；若舊版程式讀到 `'notebook'` 會安全回退 `modern`。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-07 | `node --test tests/theme.test.js tests/appearance-ui.test.js tests/structure.test.js tests/backup-validation-regression.test.js tests/backup.test.js`、`npm run check:preload`、`npm run check:catalog` | 定向 60/60 PASS（含 384 種外觀組合、WCAG AA 深淺對比、結構約定與備份往返）；`check:preload`（23 頁）與 `check:catalog`（22 資源）全數 PASS | 未跑全量 `npm test` 與全量瀏覽器套件 |
| 2026-12-07 | Chromium `backup-content-regressions`、`appearance-effects`（`1280 dark/light classic`，4 組像素）與多頁日系筆記實測（25 頁 × 桌機 1280 / 手機 390＋8 張截圖目視檢查） | `backup-content-regressions` 與 `appearance-effects` 全數 PASS；25 頁雙視窗零水平溢出、零頁錯誤，確認預設維持 `modern`、選項顯示「測試中」；依目視與自動化抓出並修補 `.appearance-choice input` 層級、`.opt.is-correct`/`.opt.is-wrong` 底色與 `.kanji-cell.is-diff` 邊框優先序後重測通過 | fixture server 未掛 `/report.html`（已於正式站煙霧檢查補驗）；真機 Safari／Android 待人工抽檢 |
| 2026-12-07 | `npx wrangler deploy` 與正式站 10 項煙霧檢查（`https://lang-learn.lang-learn.workers.dev`） | 部署成功（Version ID：`815e8801-ac53-45b5-a58c-c6ccc2736d43`，上傳 6 檔）；`/`、`/help`、`/ja/`、`/report`、`/assets/js/core/appearance.js`、`/assets/js/ui/theme-boot.js`、`/assets/js/ui/appearance.js`、`/assets/css/theme.css` 皆回 200 且含新版標記；`/api/me` 回 401；`/package.json` 回 404 | 真機與其餘 6 款色票待日常使用抽檢 |

## 未完成項目與發布狀態

- 尚待處理：合併 `main` 維持暫緩；此風格標示為「測試中」，後續依實際使用回饋再決定是否微調或轉正。
- 提交／發布證據：已發布至 Cloudflare Workers（`https://lang-learn.lang-learn.workers.dev`，Version `815e8801-ac53-45b5-a58c-c6ccc2736d43`），並推送至 `origin/feature/add-cloud-sync`。

## 後續更正／取代

無。
