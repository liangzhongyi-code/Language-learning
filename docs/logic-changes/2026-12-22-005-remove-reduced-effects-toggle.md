# 2026-12-22-005：移除設定面板中的「降低特效」手動開關

## 基本資訊

- 日期／時區：2026-12-22（Asia/Taipei）
- 類型：畫面／外觀／設定精簡
- 狀態：已發布（Cloudflare Workers Version `7997866c-e40a-4d59-8ce4-ff1f4f45b601`）；尚未合併 `main`
- 核准狀態與依據：使用者確認重構後已無重特效動畫，同意自設定面板移除手動「降低特效」開關，改由系統無障礙設定自動控制
- 相關前次紀錄：[2026-12-22-004 精簡介面風格包](2026-12-22-004-trim-to-two-skins.md)、[2026-10-08-002 背景可見度](2026-10-08-002-appearance-effects.md)
- 分支／commit：`feature/add-cloud-sync`（本次提交記錄於 Git 歷史）

## 需求與原因

全站樣式重構完成後，CSS 已不含任何 `@keyframes` 動畫，舊版「介面動態 → 降低特效」勾選框僅能關閉輕微 `transition` 與頂部導覽列毛玻璃（`backdrop-filter: blur(8px)`），實質體感極低且佔據設定面板空間。網站底層已透過 `@media (prefers-reduced-motion: reduce)` 自動跟隨作業系統的減少動態設定，因此移除此手動開關以簡化設定面板。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 設定面板項目 | 介面風格＋自由測驗出題頻率＋「介面動態（降低特效）」區塊與系統提示 | 僅保留介面風格（極簡墨夜／日系教室）與自由測驗出題頻率 |
| 根節點屬性與啟動腳本 | `theme-boot.js` 與 `ui/appearance.js` 寫入 `data-reduced-effects`；`base.css` 以 `:root[data-reduced-effects='true']` 停用過渡與模糊 | 移除 `data-reduced-effects` 寫入及對應 CSS 規則；保留 `@media (prefers-reduced-motion: reduce)` 自動停用動畫、過渡與導覽列模糊 |
| 舊版備份匯入 | 備份與偏好白名單允許 `reducedEffects` 布林欄位 | 維持白名單相容，既有含 `reducedEffects` 的備份檔仍可正常匯入且不報錯 |

## 規則、邊界與取捨

- 保留 `@media (prefers-reduced-motion: reduce)` 無障礙支援，開啟系統「減少動態」時仍自動關閉過渡與 `.topbar` 模糊並改為實色底。
- 不影響答題提示音設定（`effectsEnabled`「音效」為獨立開關）。
- `core/appearance.js`、`ui/prefs.js`、`core/backup.js`、`core/learning-backup.js` 等歷史相容白名單維持不變，避免舊備份解析失敗。

## 影響檔案

- `assets/css/base.css`
- `assets/js/ui/appearance.js`、`assets/js/ui/theme-boot.js`
- `tests/structure.test.js`、`tests/theme.test.js`、`tests/appearance-ui.test.js`、`tests/browser/suites/appearance-effects.mjs`

## 資料相容、遷移與回復

- 舊裝置 `localStorage` 中殘留的 `reducedEffects` 欄位會被安全忽略，不影響現有風格包與學習紀錄。
- 回復方式：還原本次提交即可恢復手動開關與 `data-reduced-effects` 規則。

## 驗證指令與實際結果

- `node --test tests/structure.test.js tests/theme.test.js tests/appearance-ui.test.js tests/backup.test.js tests/learning-backup.test.js tests/build-site.test.js tests/module-preload.test.js tests/app-assets.test.js`：105/105 通過。
- `npm run check:preload`：PASS preload 27 頁。
- `node tests/browser/run.mjs --suite appearance-effects`：PASS（確認設定面板不再顯示 `[data-appearance="reducedEffects"]`，且 `prefers-reduced-motion: reduce` 仍能自動關閉 `.topbar` 模糊）。
- `npm run deploy`：部署成功至 `https://lang-learn.lang-learn.workers.dev`（Version ID `7997866c-e40a-4d59-8ce4-ff1f4f45b601`）。

## 未完成項目

- `feature/add-cloud-sync` 分支尚未合併回 `main`。
