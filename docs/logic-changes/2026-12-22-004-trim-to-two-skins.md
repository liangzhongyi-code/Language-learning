# 2026-12-22-004：精簡介面風格包，僅保留「極簡墨夜」與原版「日系教室」

## 基本資訊

- 日期／時區：2026-12-22（Asia/Taipei）
- 類型：畫面／外觀／主題系統
- 狀態：已發布（Cloudflare Workers Version `c782803f-469b-4614-8f37-49c9cdb0eaa1`）；尚未合併 `main`
- 核准狀態與依據：使用者檢視線上版本後，決定移除深藍／墨綠／深紫三款夜間風格，僅保留黑色「極簡墨夜（預設）」與原版「日系教室」
- 相關前次紀錄：[2026-12-22-003 五套完整介面風格包](2026-12-22-003-five-skin-presets.md)
- 分支／commit：`feature/add-cloud-sync`（本次提交記錄於 Git 歷史）

## 需求與原因

使用者實機體驗五套風格後，確認深色背景在多色變化上容易受限，收斂為「一黑（極簡墨夜，預設）＋一淺（原版日系教室）」最乾淨耐看，也減少色票維護成本。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 可選介面風格 | 5 套（`obsidian`、`midnight`、`chalkboard`、`twilight`、`classroom`） | 2 套（`obsidian` 極簡墨夜［預設］、`classroom` 日系教室［原版淺色］），於設定面板並排顯示 |
| 已移除風格值之相容性 | `midnight`、`chalkboard`、`twilight` 為合法值 | `theme-boot.js` 與 `normalizeAppearance` 遇到上述舊值時自動安全回落至預設 `obsidian`；備份解析拒絕非白名單 `skin` |
| 樣式表體積 | `tokens.css` 含 5 套色票與 5 組預覽變數 | 移除 3 套色票區塊與對應 CSS 規則，僅保留雙風格定義 |

## 規則、邊界與取捨

- 預設風格維持 `obsidian`（極簡墨夜），兩套風格皆保有日文／英文強調色區隔與 WCAG AA 對比度檢查。
- 原先選過已移除風格的瀏覽器開啟頁面時，由 `theme-boot.js` 於 CSS 載入前直接回落為 `obsidian`，不閃爍也不報錯。

## 影響檔案

- `assets/css/tokens.css`、`assets/css/base.css`
- `assets/js/core/appearance.js`、`assets/js/ui/theme-boot.js`
- `tests/structure.test.js`、`tests/theme.test.js`、`tests/appearance-ui.test.js`、`tests/browser/suites/appearance-effects.mjs`

## 資料相容、遷移與回復

- 舊有學習紀錄與其餘偏好不受影響；若 `localStorage` 殘留已移除的 `skin` 值，自動改套 `obsidian`。
- 回復方式：還原本次提交即可恢復五套風格。

## 驗證指令與實際結果

- `node --test tests/structure.test.js tests/theme.test.js tests/appearance-ui.test.js tests/backup.test.js tests/learning-backup.test.js tests/build-site.test.js tests/module-preload.test.js tests/app-assets.test.js`：106/106 通過。
- `npm run check:preload`：PASS preload 27 頁。
- `node tests/browser/run.mjs --suite appearance-effects`：PASS（確認設定面板僅 2 張風格卡，預設極簡墨夜與原版日系教室跨頁切換正常）。

## 未完成項目

- `feature/add-cloud-sync` 分支尚未合併回 `main`。
