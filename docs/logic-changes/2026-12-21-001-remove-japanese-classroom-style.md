# 2026-12-21-001：移除「日系教室」介面風格，僅保留「日系筆記」

## 基本資訊

- 日期／時區：2026-12-21（Asia/Taipei）
- 類型：畫面／外觀／主題系統
- 狀態：已發布（Cloudflare Workers Version ID `588db021-ca3e-41aa-b64f-b2da67655a5d`）；提交推送至 `feature/add-cloud-sync`，未合併 `main`
- 核准狀態與依據：使用者於對話中明確指示移除「日系教室」樣式，只保留「日系筆記」的介面風格
- change-id／規格：無另立 openspec；取代 [2026-12-18-002 新增「日系教室（同步配色）」獨立介面風格](2026-12-18-002-japanese-classroom-style.md)
- 分支／commit：`feature/add-cloud-sync`（提交後以最新 git 歷史為準）

## 需求與原因

使用者決定精簡日系風格選項，移除獨立的「日系教室（同步配色）」風格，介面質感維持原本 4 款，並只保留「日系筆記（12 色頂條分格）」作為日系風格入口。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 介面質感清單（`STYLES`） | 5 款（`modern`、`soft`、`editorial`、`notebook`、`classroom`） | 4 款（`modern`、`soft`、`editorial`、`notebook`），移除 `classroom`（日系教室） |
| 外觀設定面板與樣式表 | 包含 `classroom` 專屬同步配色覆寫、提示文字與 `.preview-style-classroom` 預覽樣式 | 完整移除 `classroom` 樣式與同步配色提示；全站維持 4 款主題 × 4 款介面質感 |
| 舊偏好回退 | 本機或舊備份可套用 `style: 'classroom'` | 若本機或舊備份曾保存 `style: 'classroom'`，`theme-boot.js` 與 `normalizeAppearance()` 皆安全退回預設 `'modern'` |

## 規則、邊界與取捨

- 正常路徑：`STYLES` 與 `theme-boot.js` 同步限定為 `['modern', 'soft', 'editorial', 'notebook']`，共 192 種合法外觀組合。
- 舊資料相容：本機 `localStorage` 或既有備份若含已移除的 `style: 'classroom'`，啟動與正規化流程會自動回退至 `'modern'`，不報錯且不影響其他學習偏好。

## 影響範圍

- 核心與啟動：`assets/js/core/appearance.js`、`assets/js/ui/theme-boot.js`、`assets/js/ui/appearance.js`
- 樣式：`assets/css/theme.css`
- 頁面文案：`index.html`、`help.html`
- 測試：`tests/structure.test.js`、`tests/theme.test.js`、`tests/appearance-ui.test.js`

## 資料相容、遷移與回復

- 不更動 IndexedDB、D1 或備份 v1／v2 欄位結構。
- 已於 `tests/theme.test.js` 新增 `{ style: 'classroom' }` 回退測試，驗證舊設定安全回退至 `'modern'`。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-21 | `node --test tests/structure.test.js tests/theme.test.js tests/appearance-ui.test.js tests/backup-validation-regression.test.js` | PASS（46/46 通過，含 192 種合法外觀組合、4 款主題 WCAG AA 對比與 `{ style: 'classroom' }` 安全回退驗證） | 無 |
| 2026-12-21 | `npm run check:preload` | PASS（26 頁預載清單一致） | 無 |
| 2026-12-21 | `npx wrangler deploy` | PASS（Cloudflare Workers Version ID `588db021-ca3e-41aa-b64f-b2da67655a5d`） | 無 |

## 未完成項目與發布狀態

- 尚待處理：無。
- 提交／發布狀態：已部署至 Cloudflare Workers（`https://lang-learn.lang-learn.workers.dev`，Version ID `588db021-ca3e-41aa-b64f-b2da67655a5d`）並提交推送至 `origin/feature/add-cloud-sync`，不合併 `main`。

## 後續更正／取代

無。
