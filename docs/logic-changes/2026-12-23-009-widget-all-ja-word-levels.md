# 邏輯變更紀錄：桌寵日文單字擴充至 N5–N1 全級別（7,608 詞）、待複習與收藏篩選

- 日期：2026-12-23
- 流水號：2026-12-23-009
- 狀態：已驗證並部署 Workers（無須重裝 `.exe`）；未合併 `main`
- 關聯紀錄：延續 [2026-12-23-008 修復窄視窗面板破圖、日文語音備援、簡易模式可拉大小與外部瀏覽器快速登入](2026-12-23-008-simple-mode-resize-tts-fast-login.md)

## 需求與原因

先前桌寵（`/ja/widget`）的單字模式只寫死載入 `level: 1`（N5 共 703 詞），使用者確認專案題庫已涵蓋日文 N5–N1 共 7,608 詞後，要求擴充桌寵支援完整日文單字級別與個人待複習／收藏篩選。

## 變更前後

| 面向 | 變更前 | 變更後 |
|---|---|---|
| 桌寵單字範圍 | 固定僅載入 N5（703 詞） | 開放日文 **N5（703）／N4（644）／N3（2,051）／N2（1,611）／N1（2,599）** 全 5 級共 **7,608 詞**，支援單選與複選疊加，按需載入並快取各級模組 |
| 篩選與個人題庫 | 僅將 N5 待複習排前 | 新增頂部膠囊列：**`待複習`**、**`★收藏`**、**`N5`–`N1`**；切到「待複習」或「收藏」時自動補齊跨級別單字（含主站自訂單字簿與收藏簿），無符合詞彙時提供安全空狀態與一鍵切回 |
| 介面標示 | 頂部按鈕標示 `N5詞`，簡易模式固定標 `N5` | 頂部改為 `單字`，簡易模式與閱讀／測驗卡動態顯示實際級別（`N5`–`N1`）與 `待複習`／`★` 標記 |

## 規則與邊界

- `wordLevels` 預設 `[1]`（N5），手動取消時至少保留 1 個級別避免空題庫；舊版 `lang-learn.widget.v1` 無 `wordLevels`／`wordFilter` 欄位時自動向下相容回落 `[1]` 與 `'all'`。
- 純前端網頁擴充，不更動 Tauri 原生權限或版本號，現有 `v0.1.6` 桌寵重開即直接套用。

## 取捨

- 按使用者勾選的級別才動態呼叫 `loadWords('ja', { level })` 並快取於記憶體，避免一打開桌寵就載入全部 7,608 詞造成初始流量與記憶體浪費。

## 影響檔案

- `assets/js/core/widget-kana.js`
- `assets/js/ui/widget-view.js`
- `tests/widget-kana.test.js`
- `tests/browser/suites/widget.mjs`

## 資料相容、遷移與回復

- `lang-learn.widget.v1` 維持 `schemaVersion: 1`，新增可選欄位 `wordLevels` 與 `wordFilter`，全版本向下相容。

## 驗證指令與實際結果

- `node --test tests/widget-kana.test.js tests/structure.test.js tests/app-assets.test.js`：68/68 通過（含 N5–N1 複選、待複習／收藏篩選與舊設定相容）。
- `npm run check:preload`：`PASS preload 28 頁`。
- `node tests/browser/run.mjs --suite widget`：`PASS widget`（驗證 N5–N1 五個級別與待複習／收藏膠囊、勾選 N4 即時合併至 1,347 詞、空收藏狀態一鍵切回）。
- `npx wrangler deploy`：已部署至 `https://lang-learn.lang-learn.workers.dev`。

## 未完成項目

- 英文 A1–C1（4,033 詞）桌寵支援保留為後續可選項目（本次依需求先完成日文全級別）。
