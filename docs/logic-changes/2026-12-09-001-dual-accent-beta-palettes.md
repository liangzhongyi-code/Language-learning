# 2026-12-09-001：新增 4 款雙強調色 Beta 主題

## 基本資訊

- 日期／時區：2026-12-09（Asia/Taipei）
- 類型：畫面／外觀／主題系統
- 狀態：已發布 Workers（2026-12-09，Version `d3ac43bf-1112-4a6c-9f66-3c8d90b1c704`）；未合併 main。
- 核准狀態與依據：使用者參考企業後台（深色導覽列＋中性淺底＋品牌色與操作色分離）的配色建議，明確要求「4 組都採用、加到專案中、標示 Beta」。
- change-id／規格：本次未新增 OpenSpec；沿用既有 `palette` 偏好、備份白名單與 WCAG AA 測試。
- 相關前次紀錄：[2026-11-26-003 全站視覺翻新與 8 款可自選主題](2026-11-26-003-visual-redesign-themes.md)、[2026-11-27-001 統一 SVG 圖示、Bento 分區、雙欄工作區、結算圓環與 3 款介面質感](2026-11-27-001-ui-polish-styles-bento.md)。
- 分支／commit：`feature/add-cloud-sync`（未提交）。

## 需求與原因

原 8 款主題都以單一強調色染整頁，使用者希望有「畫面不全是同一種顏色」的選項。新增 4 款雙強調色主題：導覽列採深色並使用「品牌色」，頁內按鈕與連結採另一個「操作色」，主畫布維持中性色。不在此次範圍：不改版面結構、不改原 8 款主題色票。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 主題數量 | 8 款（`classic`、`midnight`、`forest`、`warm`、`sakura`、`violet`、`sunset`、`mono`） | 12 款；新增 `amber`（午夜琥珀）、`terracotta`（暖炭陶橘）、`amethyst`（墨紫鈷藍）、`pine`（森綠松石），皆標示 `Beta` |
| 色彩分工 | 導覽、按鈕、圖示皆由同一個 `--accent` 延伸 | 新 4 款另設 `--brand-*` 變數：導覽列深色底與目前頁籤用品牌色，按鈕／連結／進度仍用 `--accent`，兩色色相不同 |
| 外觀面板 | 標題固定「8 款」，無標籤 | 標題依 `PALETTES.length` 顯示，Beta 款顯示 `Beta` 標籤與雙色預覽（深色導覽條＋卡片＋按鈕色條） |

## 規則、邊界與取捨

- 正常路徑：新主題同樣支援深色與淺色；`theme-boot.js` 白名單與 `normalizeAppearance()` 同步，重新整理不閃色。
- 空資料、失敗、取消、重試與競態：未知 `palette` 值仍回退 `classic`；舊備份不含新值不受影響。
- 分級／語言／平台差異：全站與 APP 共用同一份 CSS；不新增外部資源。
- 導覽列深色規則只套在這 4 款，且不改 `backdrop-filter`，「降低特效」與系統減少動態仍可關閉模糊。
- 取捨：不新增設定開關，沿用既有主題選擇；Beta 表示色票可能依回饋微調。

## 影響範圍

- `assets/js/core/appearance.js`、`assets/js/ui/theme-boot.js`、`assets/js/ui/appearance.js`：主題清單、啟動白名單、面板標題與 Beta 標籤。
- `assets/css/theme.css`：4 款深淺色票、`--brand-*` 變數、深色導覽列規則與雙色預覽。
- `index.html`、`help.html`：主題數量說明。
- `tests/theme.test.js`、`tests/appearance-ui.test.js`：12 款、Beta 標籤與備份往返。

## 資料相容、遷移與回復

`palette` 偏好新增 4 個合法值，無資料遷移。回復時移除上述項目即可；已選新主題的使用者會回到 `classic`。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-09 | 以腳本驗證 8 組新色票（4 款×深淺）的內文、語意色、按鈕、品牌膠囊與邊界對比 | 全數達 WCAG AA（4.5:1／3:1） | — |
| 2026-12-09 | `node --test tests/theme.test.js tests/structure.test.js tests/appearance-ui.test.js tests/backup-validation-regression.test.js tests/documentation-links.test.js`、`npm run check:preload` | 47/47 PASS；preload 23 頁 PASS | Chromium 與部署另列下一列 |

| 2026-12-09 | Chromium `appearance-effects`、`backup-content-regressions`；`npx wrangler deploy`；正式站 4 個資源檢查 | `appearance-effects` 56 組像素＋88 組 computed 零失敗；備份套件 PASS；部署成功（Version `d3ac43bf-1112-4a6c-9f66-3c8d90b1c704`）；`/`、`appearance.js`、`theme-boot.js`、`theme.css` 皆 200 且含新主題與「12 款主題」 | 真機視覺人工抽檢待做 |

## 未完成項目與發布狀態

- 尚待處理：真機實際觀感抽檢；合併 `main` 維持暫緩。
- 提交／發布證據：已發布至 Cloudflare Workers（Version `d3ac43bf-1112-4a6c-9f66-3c8d90b1c704`），並推送至 `origin/feature/add-cloud-sync`。

## 後續更正／取代

無。
