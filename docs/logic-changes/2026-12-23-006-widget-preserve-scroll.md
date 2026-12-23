# 邏輯變更紀錄：桌寵設定抽屜重繪時保留捲動位置

- 日期：2026-12-23
- 流水號：2026-12-23-006
- 狀態：已驗證並部署 Workers；不需重裝桌寵 `.exe`；未合併 `main`
- 關聯紀錄：延續 [2026-12-23-005 桌寵支援 F13–F24 與發布 GitHub Release](2026-12-23-005-widget-f13-arrow-release.md)

## 需求與原因

使用者捲到設定抽屜底部點擊「檢查更新」時，因 `render()` 重建 DOM，`.w-drawer` 的 `scrollTop` 被重設為 `0`，畫面會跳回最上方，看不到更新狀態文字。

## 變更前後

- **變更前**：每次 `render()` 重寫 `root.innerHTML`，`.w-drawer` 與 `.w-body` 捲動位置歸零。
- **變更後**：`render()` 在重寫 DOM 前記錄 `.w-drawer`（於開啟狀態）與 `.w-body` 的 `scrollTop`，重繪完成立即還原；操作「檢查更新」、開關置頂／自啟或快捷鍵都不再跳回頂部。

## 規則與邊界

- 僅在 `settingsOpen === true` 時保留 `.w-drawer` 捲動位置；關閉後重新開啟設定仍從頂部顯示。

## 取捨

- 直接在單一 `render()` 入口統一保存並還原捲動位置，一併涵蓋設定抽屜內所有會觸發重繪的按鈕，無須拆分多套局部 DOM 更新。

## 影響檔案

- `assets/js/ui/widget-view.js`
- `tests/browser/suites/widget.mjs`

## 資料相容、遷移與回復

- 純前端介面捲動狀態保存，無資料結構異動；因桌寵資源已設 `max-age=0, must-revalidate`，現有桌寵重開或重新載入即直接生效。

## 驗證指令與實際結果

- `node tests/browser/run.mjs --suite widget`：`PASS widget`（驗證將 `.w-drawer` 捲至最底後點擊「檢查更新」，重繪前後 `scrollTop` 維持不變）。
- `npx wrangler deploy`：已部署至 `https://lang-learn.lang-learn.workers.dev`。

## 未完成項目

- 無。
