# 2026-12-18-001：精簡四款主題色、重設計出題頻率元件與日系月台多色分格

## 基本資訊

- 日期／時區：2026-12-18（Asia/Taipei）
- 類型：畫面／外觀／主題系統
- 狀態：已發布（Cloudflare Workers Version ID `f1b6eb31-a5d4-4ed7-b9df-e2210e96849f`）；提交推送至 `feature/add-cloud-sync`，未合併 `main`
- 核准狀態與依據：使用者於對話中指示只保留深藍、黑、紫、綠四色並確認採用 4 款精簡組合（經典靛藍、極簡墨韻、暮紫星雲、松針薄荷），要求重設計破版的「自由測驗出題頻率」控制項，並將日系風格升級為每格不同顏色分隔的月台路線卡樣式
- change-id／規格：無另立 openspec；延續 [2026-12-07-001 新增日系筆記風格](2026-12-07-001-notebook-style.md)、[2026-12-09-001 新增 4 款雙強調色 Beta 主題](2026-12-09-001-dual-accent-beta-palettes.md) 與 [2026-12-09-002 OK JLPT 模擬檢定、口說與松針薄荷](2026-12-09-002-jlpt-exam-speaking-mint.md)
- 分支／commit：`feature/add-cloud-sync`（提交後以最新 git 歷史為準）

## 需求與原因

1. 原先 13 款主題色（含 4 款 Beta 雙強調色）過多且色彩分散，使用者要求僅保留深藍、黑、紫、綠四種核心色系。
2. 外觀設定面板內的「自由測驗出題頻率」共用雙欄分段器 `.appearance-modes`，在「日系筆記」風格套用 `border-radius: var(--radius-pill)` 時，2×2 網格被塞入巨型橢圓外框導致角落破版，且裸露原生 radio 圓點影響質感。
3. 使用者希望日系風格除原有粗描邊與硬陰影外，能呈現像路線月台卡般「每個格子各自有鮮明彩色頂條、同色圖示方塊與圓形箭頭徽章」的清晰分格效果。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 可選主題色票 | 13 款（含深海星夜、抹茶森綠、溫潤和紙、櫻霞暮粉、琥珀晚霞與 4 款 Beta 雙主色） | 精簡為 4 款：`classic`（經典靛藍）、`mono`（極簡墨韻）、`violet`（暮紫星雲）、`mint`（松針薄荷），移除其餘 9 款色票與 Beta 導覽覆寫 |
| 自由測驗出題頻率與顯示模式控制項 | 出題頻率共用 `.appearance-modes`，在日系筆記風格下出現大膠囊破版並顯示原生 radio 圓點 | 出題頻率獨立為 `.freq-preset-grid` 2×2 卡片按鈕網格（每格顯示模式名稱、倍率短標與精緻選取點）；「顯示模式」改為含月亮／太陽 SVG 圖示之分段切換器，透明 `input` 鋪滿按鈕以維持點擊與自動化測試相容，4 種介面風格皆不破版 |
| 日系筆記（`notebook`）介面風格 | 卡片僅靠 7% 極淡整面底色做 6 色區隔，視覺分格不明顯 | 定義深／淺雙模式 12 色月台路線色（`--nb-c1`～`--nb-c12`），全站多格卡片網格（首頁入口卡、閱讀短文、模擬檢定卷、五十音、漢字、成就、單字簿、每日學習、統計摘要與單字列）皆加上獨立彩色頂條（或側條）、同色圓角圖示方塊、右上實心彩色圓形箭頭徽章與淡彩標籤，且連續分區錯開起始色 |

## 規則、邊界與取捨

- 正常路徑：
  - `PALETTES` 與 `theme-boot.js` 同步限定為 `['classic', 'mono', 'violet', 'mint']`，4 款主題深／淺模式皆通過 WCAG AA 4.5:1 內文與 3:1 控制項邊界檢查。
  - 隱藏原生 radio 採 `position: absolute; inset: 0; opacity: 0` 鋪滿 `<label>`，並對內部裝飾元素設 `pointer-events: none`，兼顧無原生圓點、鍵盤 `:focus-visible` 外框與瀏覽器自動化 `.check()` 點擊穩定性。
- 空資料、舊資料相容與退回：
  - 若使用者本機 `localStorage` 或既有備份保存已移除色票（例如 `forest`、`warm`、`amber`），`theme-boot.js` 與 `normalizeAppearance()` 皆安全回退至 `classic`（經典靛藍），不拋錯也不影響其他學習偏好。
  - 開啟「降低特效」時僅關閉日系卡片的 hover 位移動畫，保留靜態多色頂條分格辨識度。
- 取捨：
  - 選擇直接升級現有「日系筆記」風格而非另開第五款風格，避免外觀設定選項過度膨脹；保留「測試中」標籤以便後續依實測微調。

## 影響範圍

- 核心與啟動：`assets/js/core/appearance.js`、`assets/js/ui/theme-boot.js`、`assets/js/ui/appearance.js`
- 樣式：`assets/css/theme.css`
- 頁面文案：`index.html`、`help.html`
- 測試：`tests/theme.test.js`、`tests/appearance-ui.test.js`、`tests/backup-validation-regression.test.js`、`tests/browser/suites/backup-content-regressions.mjs`、`tests/browser/suites/grammar-links.mjs`

## 資料相容、遷移與回復

- 不更動 IndexedDB 結構、D1 資料表或備份 v1／v2 欄位格式；舊偏好若含已移除色票，載入時自動退回 `classic`。
- 若需回復舊色票，可還原 `appearance.js`、`theme-boot.js` 與 `theme.css` 的對應色票區塊。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-18 | `node --test tests/structure.test.js tests/theme.test.js tests/appearance-ui.test.js tests/backup-validation-regression.test.js tests/quiz-frequency.test.js` | PASS（51/51 通過，含 4 款主題深淺 WCAG AA 對比、192 種外觀組合、舊色票安全退回 `classic`、出題頻率權重與備份驗證） | 無 |
| 2026-12-18 | `npm run check:preload` | PASS（26 頁預載清單一致） | 無 |
| 2026-12-18 | `node tests/browser/run.mjs --suite appearance-effects` | PASS（24 pixelCases、24 computedCases、0 failures） | 無 |
| 2026-12-18 | `node tests/browser/run.mjs --suite backup-content-regressions` | PASS（20/20 通過，驗證透明 radio `.check()` 與偏好遷移相容） | 無 |
| 2026-12-18 | `node tests/browser/run.mjs --suite grammar-links` | PASS（切換淺色松針薄荷配色後文法連接線重繪正確） | 無 |
| 2026-12-18 | 無頭 Chromium 實拍截圖檢視（外觀面板深色日系、日文首頁淺色松針薄荷日系、日文首頁深色經典靛藍日系） | PASS（出題頻率 2×2 卡片對齊無破版，全站卡片呈現 12 色頂條、同色圖示方塊與實心圓形箭頭） | 實機手機觸控待人工確認 |
| 2026-12-18 | `npx wrangler deploy` | PASS（Cloudflare Workers Version ID `f1b6eb31-a5d4-4ed7-b9df-e2210e96849f`，上傳 6 個更新靜態資產） | 無 |

## 未完成項目與發布狀態

- 尚待處理：無功能缺漏；待實機確認新版日系分格與出題頻率卡片手感。
- 提交／發布狀態：已部署至 Cloudflare Workers（`https://lang-learn.lang-learn.workers.dev`，Version ID `f1b6eb31-a5d4-4ed7-b9df-e2210e96849f`）並提交推送至 `origin/feature/add-cloud-sync`，不合併 `main`。

## 後續更正／取代

無。
