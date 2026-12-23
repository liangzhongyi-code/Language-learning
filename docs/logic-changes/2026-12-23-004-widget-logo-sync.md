# 邏輯變更紀錄：同步 Windows 桌寵應用程式、系統匣與安裝檔圖示為網頁版 LOGO（v0.1.3）

- 日期：2026-12-23
- 流水號：2026-12-23-004
- 狀態：已驗證並於本機簽章建置 `v0.1.3` 安裝檔；不影響網頁執行行為；未合併 `main`
- 關聯紀錄：延續 [2026-12-23-003 修復桌寵遠端指令 ACL 與極小態](2026-12-23-003-widget-acl-frameless-pet-opacity.md)

## 需求與原因

使用者安裝 Windows 桌寵後發現桌面／系統匣／安裝檔圖示仍沿用早期舊版 `L+あ` 圖示，與網站目前採用的方案 C 頁籤 LOGO（[favicon.svg](../../assets/icons/favicon.svg)）不一致，要求改回與網頁相同。

## 變更前後

- **變更前**：`desktop-widget/src-tauri/icons/` 內為舊版黑底藍字 `L` 圖示。
- **變更後**：由網頁 [favicon.svg](../../assets/icons/favicon.svg) 以 1024×1024 透明底高解析渲染，透過 `tauri icon` 重新產出全套 Windows 圖示（`32x32.png`、`128x128.png`、`128x128@2x.png`、`icon.png`、`icon.ico`），並將版本升至 `0.1.3` 重新簽章打包 NSIS 安裝檔。

## 規則與邊界

- 純圖示資源替換與版本號遞增，不變更任何視窗、權限、儲存或線上網站行為。

## 取捨

- 清除 `tauri icon` 額外產出的 iOS／Android／Appx／ICNS 檔案，僅保留 Windows 桌寵實際使用的 5 份圖示以維持儲存庫精簡。

## 影響檔案

- `desktop-widget/src-tauri/icons/32x32.png`
- `desktop-widget/src-tauri/icons/128x128.png`
- `desktop-widget/src-tauri/icons/128x128@2x.png`
- `desktop-widget/src-tauri/icons/icon.png`
- `desktop-widget/src-tauri/icons/icon.ico`
- `desktop-widget/package.json`、`desktop-widget/src-tauri/Cargo.toml`、`desktop-widget/src-tauri/tauri.conf.json`、`desktop-widget/src-tauri/Cargo.lock`

## 資料相容、遷移與回復

- 覆蓋安裝 `v0.1.3` 完全保留既有學習進度、登入狀態與桌寵位置／快捷鍵設定。

## 驗證指令與實際結果

- 目視檢視 `128x128@2x.png`：透明圓角與網頁版方案 C LOGO（綠／藍／橘色條＋`あ`／`A` 圓章）完全一致。
- `tauri build`（簽章建置 `v0.1.3`）：產出 `語言學習桌寵_0.1.3_x64-setup.exe` 與 `.sig`。

## 未完成項目

- 待使用者覆蓋安裝 `v0.1.3` 確認桌面捷徑與系統匣圖示已更新為網頁同款 LOGO。
