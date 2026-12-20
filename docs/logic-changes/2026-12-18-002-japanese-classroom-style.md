# 2026-12-18-002：新增「日系教室（同步配色）」獨立介面風格

## 基本資訊

- 日期／時區：2026-12-18（Asia/Taipei）
- 類型：畫面／外觀／主題系統
- 狀態：已發布（Cloudflare Workers Version ID `0c9800c5-2e70-41aa-9e83-59ae4e108aa3`）；提交推送至 `feature/add-cloud-sync`，未合併 `main`
- 核准狀態與依據：使用者確認新增獨立第 5 款介面風格「日系教室」（保留「日系筆記」12 色頂條分格），並指定選中時一鍵同步鎖定這套專屬配色（淺色＝薄荷點點紙＋可可棕粗描邊＋草綠圓鈕＋馬卡龍 5 色粉彩；深色＝護眼可可夜讀版）
- change-id／規格：無另立 openspec；延續 [2026-12-18-001 精簡四款主題色、重設計出題頻率元件與日系月台多色分格](2026-12-18-001-palette-trim-freq-ui-notebook-stripes.md)
- 分支／commit：`feature/add-cloud-sync`（提交後以最新 git 歷史為準）

## 需求與原因

使用者喜歡參考頁面的「日系粉彩教室／手帳風」完整視覺語言（薄荷點點底紙、溫暖深可可棕粗描邊與下硬陰影、5 色馬卡龍粉彩入口與統計卡、純白圓形圖示徽章、長膠囊篩選列、實心草綠播放圓鈕、斜紋薄荷測驗進度條、奶油黃答對高亮與虛線薄荷空狀態卡），希望不必手動組合就能透過單一樣式切換，全站同步套用這套配色與風格。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 介面質感清單（`STYLES`） | 4 款（`modern`、`soft`、`editorial`、`notebook`） | 5 款，新增 `classroom`（標籤「日系教室」、副標「粉彩點點紙」、徽章「同步配色」），完整保留既有 4 款風格 |
| 選用「日系教室」時的配色行為 | 介面質感一律沿用使用者選擇的 4 款主題色 | 以更高優先權選擇器同步鎖定日系教室專屬深／淺雙模式配色（淺色為薄荷奶油點點紙＋深可可棕墨線 `#42322d`＋草綠強調色＋5 色馬卡龍粉彩；深色為可可夜讀版）；外觀面板自動顯示提示說明目前為專屬同步配色、仍可切換深／淺模式 |
| 全站元件視覺（`data-style="classroom"`） | 無此樣式 | 頂欄虛線底線與粉彩膠囊頁籤、梅花分區標題、5 色馬卡龍粉彩入口／統計／成就／檢定卷卡、純白圓形圖示徽章、純白粗框單字／五十音／漢字／閱讀卡、長膠囊篩選列與實心草綠選中膠囊、實心草綠播放圓鈕、斜紋薄荷進度條、奶油黃答對選項卡、虛線淡薄荷空狀態與提示卡 |

## 規則、邊界與取捨

- 正常路徑：
  - `classroom` 透過 `:root[data-palette][data-style='classroom']` 與 `:root[data-theme='light'][data-palette][data-style='classroom']` 鎖定全站語意色與粉彩變數，確保無論先前選擇哪一款 `data-palette` 皆能一鍵呈現一致配色；切回其他 4 款風格時立即恢復套用原本所選的 4 款主題色。
  - 深／淺模式全數表面（`--bg`、`--surface`、`--surface-2`、`--surface-3`）與 5 色馬卡龍粉彩底（`--cr-p1`～`--cr-p5`）均納入 `tests/structure.test.js` 的 WCAG AA 4.5:1 內文與 3:1 控制項對比自動檢查。
- 降低特效與相容性：
  - 開啟「降低特效」時關閉卡片與按鈕的 hover 位移動畫，保留靜態點點底紙與馬卡龍粉彩分格。
  - `backup.js` 共用 `STYLES`，`style: 'classroom'` 自動支援 v1／v2 備份匯出與還原。
- 取捨：
  - 保留「日系筆記（12 色彩條分格）」與「日系教室（同步粉彩配色）」並存，讓使用者可依場合在「自選 4 色主題＋彩條分格」與「一鍵完整粉彩手帳」之間切換。

## 影響範圍

- 核心與啟動：`assets/js/core/appearance.js`、`assets/js/ui/theme-boot.js`、`assets/js/ui/appearance.js`
- 樣式：`assets/css/theme.css`
- 頁面文案：`index.html`、`help.html`
- 測試：`tests/structure.test.js`、`tests/theme.test.js`、`tests/appearance-ui.test.js`

## 資料相容、遷移與回復

- 不更動 IndexedDB 結構、D1 資料表或現有使用者偏好鍵；舊版備份維持完全相容。
- 若需回復，移除 `STYLES` 與 `theme-boot.js` 中的 `'classroom'` 與 `theme.css` 對應區塊，已選用該樣式的本機設定會自動安全回退至 `'modern'`。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-18 | `node --test tests/structure.test.js tests/theme.test.js tests/appearance-ui.test.js tests/backup-validation-regression.test.js` | PASS（46/46 通過，含 `classroom` 深／淺模式與 5 色馬卡龍粉彩 WCAG AA 對比、240 種外觀組合與同步配色提示切換） | 無 |
| 2026-12-18 | `npm run check:preload` | PASS（26 頁預載清單一致） | 無 |
| 2026-12-18 | `node tests/browser/run.mjs --suite backup-content-regressions` | PASS（20/20 通過） | 無 |
| 2026-12-18 | 無頭 Chromium 實拍多頁截圖檢視（淺色日文首頁含 `palette=violet` 同步鎖定驗證、單字頁、測驗頁、深色可可夜讀首頁與外觀面板） | PASS（薄荷點點紙、可可棕粗描邊、5 色馬卡龍粉彩卡、草綠播放圓鈕、虛線提示卡與今日卡片內距皆對齊清晰） | 實機手機觸控待人工確認 |
| 2026-12-18 | `npx wrangler deploy` | PASS（Cloudflare Workers Version ID `0c9800c5-2e70-41aa-9e83-59ae4e108aa3`，上傳 6 個更新靜態資產） | 無 |

## 未完成項目與發布狀態

- 尚待處理：無功能缺漏；待線上實測確認手感。
- 提交／發布狀態：已部署至 Cloudflare Workers（`https://lang-learn.lang-learn.workers.dev`，Version ID `0c9800c5-2e70-41aa-9e83-59ae4e108aa3`）並提交推送至 `origin/feature/add-cloud-sync`，不合併 `main`。

## 後續更正／取代

- 2026-12-21：已由 [2026-12-21-001 移除「日系教室」介面風格，僅保留「日系筆記」](2026-12-21-001-remove-japanese-classroom-style.md) 取代並移除此風格。
