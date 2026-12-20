# 2026-12-21-002：新增網站專屬頁籤 LOGO（Favicon）與導覽列品牌標誌

## 基本資訊

- 日期／時區：2026-12-21（Asia/Taipei）
- 類型：畫面／品牌識別／資產
- 狀態：已發布（Cloudflare Workers Version ID `f812bad9-a589-4653-90ad-3c7d2fcc2d30`）；提交推送至 `feature/add-cloud-sync`，未合併 `main`
- 核准狀態與依據：使用者要求設計網頁頁籤 LOGO，檢視 4 款提案後確認採用「方案 C（日系三色彩條小卡）」，並同步取代導覽列左上角「語言學習」旁的小圓點
- change-id／規格：無另立 openspec
- 分支／commit：`feature/add-cloud-sync`（提交後以最新 git 歷史為準）

## 需求與原因

先前全站 HTML 頁面未設定 favicon，瀏覽器頁籤只顯示預設灰色地球圖示，導覽列左上角「語言學習」旁亦僅為單色小方點。本次新增呼應「日系筆記」視覺語言的專屬 LOGO，提升頁籤、書籤與 iOS 主畫面的辨識度。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 瀏覽器頁籤與 iOS 主畫面圖示 | 未宣告 favicon，瀏覽器顯示預設地球圖示 | 新增 `assets/icons/favicon.svg`（方案 C：圓角白卡＋深墨粗描邊＋頂部綠／藍／橘三色彩條＋`あ`/`A` 雙圓徽章）、`assets/icons/favicon-32.png`（32×32）與 `assets/icons/apple-touch-icon.png`（180×180），並以相對路徑掛載至全站 29 個 HTML 頁面 |
| 導覽列左上角品牌標誌 | `.topbar-in .home::before` 顯示單色小方點／圓點 | 改為載入 `assets/icons/favicon.svg` 的 `24×24` `.brand-logo` 圖示，hover 時輕微縮放（開啟「降低特效」時停用位移） |
| 結構守門測試與 App 資產清單 | 未檢查頁面是否掛載圖示；`app/assets-manifest.json` 未收錄 `assets/icons` | `tests/structure.test.js` 強制驗證圖示資產存在且每頁皆掛載三種圖示連結；`app/assets-manifest.json` 將 `assets/icons` 納入打包目錄 |

## 規則、邊界與取捨

- 正常路徑：所有頁面一律使用相對路徑（頂層頁 `./assets/icons/...`、`en/` 與 `ja/` 子頁 `../assets/icons/...`），維持對 GitHub Pages 子路徑與 Cloudflare Workers 的完全相容。
- 色碼隔離：導覽列採 `<img src="...favicon.svg">` 而非在 JS／HTML 內聯含 hex 的 `<svg>`，符合 `tests/structure.test.js`「色碼僅存於 `theme.css`」之架構防線。

## 影響範圍

- 新增圖示資產：`assets/icons/favicon.svg`、`assets/icons/favicon-32.png`、`assets/icons/apple-touch-icon.png`
- 導覽列與樣式：`assets/js/ui/nav.js`、`assets/css/theme.css`
- 全站 HTML 頁面：5 頂層頁（`index.html`、`help.html`、`privacy.html`、`admin.html`、`report.html`）＋ `en/`、`ja/` 全數子頁（共 29 頁）
- 打包清單與測試：`app/assets-manifest.json`、`tests/structure.test.js`

## 資料相容、遷移與回復

- 純靜態資產與 HTML `<head>` 標記新增，不影響任何 IndexedDB、D1、偏好或備份相容性。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-21 | `node --test tests/structure.test.js tests/theme.test.js tests/appearance-ui.test.js tests/app-packaging.test.js` | PASS（40/40 通過，驗證 3 份圖示資產存在且全站每頁均掛載相對路徑圖示、零色碼外洩） | 無 |
| 2026-12-21 | `npm run check:preload` | PASS（26 頁預載清單一致） | 無 |
| 2026-12-21 | 無頭 Chromium 實測根頁 `/` 與子頁 `/ja/index.html` 圖片載入並截圖檢視 `.topbar` | PASS（`imgLoaded: true`，導覽列品牌 LOGO 清晰銳利無破圖） | 真實 iOS 加入主畫面圖示待實機確認 |
| 2026-12-21 | `npx wrangler deploy` | PASS（Cloudflare Workers Version ID `f812bad9-a589-4653-90ad-3c7d2fcc2d30`，上傳 34 個靜態資產） | 無 |

## 未完成項目與發布狀態

- 尚待處理：無。
- 提交／發布狀態：已部署至 Cloudflare Workers（`https://lang-learn.lang-learn.workers.dev`，Version ID `f812bad9-a589-4653-90ad-3c7d2fcc2d30`）並提交推送至 `origin/feature/add-cloud-sync`，不合併 `main`。

## 後續更正／取代

無。
