# 2026-12-22-003：五套完整介面風格包（四款夜間風格＋日系教室，預設極簡墨夜）

## 基本資訊

- 日期／時區：2026-12-22（Asia/Taipei）
- 類型：畫面／外觀／主題系統／偏好與備份
- 狀態：已發布（Cloudflare Workers Version `4bc1ca94-319d-40b2-acde-1765ce4e6193`）；尚未合併 `main`
- 核准狀態與依據：使用者於對話明確選擇採用四款夜間風格包加既有日系教室，並指定預設風格為「極簡墨夜（obsidian）」
- 相關前次紀錄：[2026-12-21-003 全站純淺色日系教室改版](2026-12-21-003-pure-light-japanese-classroom.md)
- 分支／commit：`feature/add-cloud-sync`（本次提交記錄於 Git 歷史）

## 需求與原因

前次改版將全站收斂為單一純淺色日系教室風並建立三層模組化 CSS（`tokens.css` → `base.css` → `layout-*.css`）。使用者希望在不退回舊版「深淺 × 顏色 × 背景 × 風格」組合爆炸的前提下，補回夜間閱讀配色與多風格切換，並將預設介面設為低干擾的炭黑「極簡墨夜」。

因此採「單一完整風格包（`html[data-skin]`）」設計：一次成套切換色票、底紋、邊框線寬、陰影型態、圓角、系統字體與按鈕按壓回饋，避免自由排列組合造成破版或對比不足。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 預設視覺風格 | 固定單一純淺色日系教室風（無風格切換） | 預設為「極簡墨夜（`obsidian`）」，中性炭黑畫布、1px 細框、零點陣背景與柔和陰影 |
| 可選介面風格 | 無 | 提供五套完整風格包：`obsidian`（極簡墨夜，預設）、`midnight`（深夜書房，深藍石板）、`chalkboard`（夜間黑板，墨綠粉筆點陣）、`twilight`（暮紫夜讀，深靛紫）、`classroom`（日系教室，原純淺色文具風） |
| 日文／英文語區區隔 | 僅淺色薄荷綠／天藍 | 五套風格包皆各自保留日文／英文教室專屬強調色與細節（`body[data-lang='en']`） |
| 邊框、分隔線與章節標記 | 各版型 CSS 硬寫 `2px` / `2.5px` 粗框與虛線 | 變數化為 `--border-w`、`--border-w-strong`、`--border-w-soft`、`--line-style`、`--bg-pattern`、`--press-y`；現代夜間三套採 `1px` 實線與垂直色條標記，`chalkboard`/`classroom` 保留點陣與小花標記 |
| 設定面板與防閃爍啟動 | 僅含出題頻率與降低特效；`theme-boot.js` 只套用 `reducedEffects` | 設定面板最上方新增 5 選 1 迷你色票預覽卡片；`theme-boot.js` 在載入 CSS 前同步寫入 `data-skin`（預設 `obsidian`），換頁零閃白 |
| 本機備份與雲端同步 | 偏好白名單未含 `skin` | `core/backup.js`（v1）與 `core/learning-backup.js`（v2）納入合法 `skin` 值驗證並拒絕未知值；既有舊備份鍵名仍維持向下相容 |

## 規則、邊界與取捨

- **單一色碼來源**：全部五套風格與設定面板迷你色票預覽變數（`--swatch-*`）一律集中於 `assets/css/tokens.css`，其餘 CSS／JS／HTML 維持零硬編碼色碼。
- **夜間對比度策略**：四款夜間風格的 `--accent`、`--ok`、`--bad`、`--warn` 皆為高明度柔和色，搭配深色 `--accent-ink`，確保實心按鈕、藥丸標籤、連結與 15% 混底語法色塊在所有表面與分格卡上均達 WCAG AA `4.5:1`，控制項 `--border-strong` 達 `3:1`。
- **非法與損壞值回落**：`localStorage` 讀取失敗、JSON 損壞或出現非白名單 `skin` 時，`theme-boot.js` 與 `normalizeAppearance` 一律安全回落至 `obsidian`。
- **瀏覽器原生元件配色**：各風格同步設定 `color-scheme: dark`（四款夜間）與 `color-scheme: light`（`classroom`），捲軸與原生下拉選單隨風格切換。

## 影響檔案

- `assets/css/tokens.css`
- `assets/css/base.css`
- `assets/css/layout-home.css`、`layout-phonetics.css`、`layout-catalog.css`、`layout-quiz.css`、`layout-progress.css`、`layout-video.css`
- `assets/js/core/appearance.js`、`assets/js/core/backup.js`、`assets/js/core/learning-backup.js`
- `assets/js/ui/appearance.js`、`assets/js/ui/prefs.js`、`assets/js/ui/theme-boot.js`
- `tests/structure.test.js`、`tests/theme.test.js`、`tests/appearance-ui.test.js`、`tests/browser/suites/appearance-effects.mjs`

## 資料相容、遷移與回復

- 舊使用者的 `lang-learn.prefs.v1` 若無 `skin` 欄位，啟動時自動套用預設 `obsidian`，不覆寫或刪除既有學習紀錄、出題頻率、漢字模式或舊版欄位。
- 使用者可隨時在右上角「設定 → 介面風格」切回「日系教室（`classroom`）」。
- 回復方式：還原上述檔案提交即可恢復單一純淺色模式。

## 驗證指令與實際結果

- `node --test tests/structure.test.js tests/theme.test.js tests/appearance-ui.test.js tests/backup.test.js tests/learning-backup.test.js tests/build-site.test.js tests/module-preload.test.js tests/app-assets.test.js`：106/106 通過（涵蓋五套風格 × 日／英文共 10 組全表面、粉彩卡、語法角色與邊界 WCAG AA 檢查、零硬編碼色碼檢查與備份往返）。
- `node tests/browser/run.mjs --suite appearance-effects`：通過（320/375/1280px 零水平溢出、五套風格切換與跨頁保存、降特效與鍵盤焦點回歸）。
- Headless Chromium 實機截圖巡檢：檢視大廳、日文首頁（五套風格與展開設定面板）、英文首頁與日文影片歌詞頁，無 JS 例外與破版。

## 未完成項目

- `feature/add-cloud-sync` 分支尚未合併回 `main`。
