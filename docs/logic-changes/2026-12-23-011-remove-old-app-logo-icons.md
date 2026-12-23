# 2026-12-23-011：移除專案內舊版 App LOGO 並全面統一為網站 LOGO

## 基本資訊

- 日期／時區：2026-12-23（Asia/Taipei）
- 類型：資源／圖示統一，不影響執行行為
- 狀態：已驗證
- 核准狀態與依據：使用者於 2026-12-23 明確要求將舊版（藍框 L 與綠色圖樣）LOGO 從專案中移除，並排查 Windows 搜尋仍顯示舊圖示的原因
- change-id／規格：不適用（純圖示資源清理與統一）
- 相關前次紀錄：[2026-12-21-002 新增網站專屬頁籤 LOGO](2026-12-21-002-brand-logo-favicon.md)、[2026-12-23-004 同步 Windows 桌寵圖示為網頁版 LOGO](2026-12-23-004-widget-logo-sync.md)
- 分支／commit：`feature/add-cloud-sync`（本次提交同步納入）

## 需求與原因

1. 專案的 `app/src-tauri/`（舊 Tauri 原型／Android 打包殼）仍留有最初版的藍框 `L`＋綠弧舊 LOGO 原始檔（`app-icon.svg`）與 65 個衍生圖示檔，與網站及 Windows 桌寵已採用的新版「あ / A 視窗」LOGO 不一致。
2. 使用者在 Windows 搜尋「語言學習桌寵」時仍看到舊 LOGO。查證後確認已安裝的 `v0.1.7` 執行檔（`lang-learn-widget.exe`）內嵌圖示已為新版，舊圖示是 Windows Search 的本機 `AppIconCache` 快取了首次安裝 `v0.1.0`／`v0.1.1` 時的舊圖。
3. 不在此次範圍：網站前端程式碼、Cloudflare Workers 部署與 Windows 桌寵程式邏輯（`v0.1.7` 安裝包本身已內嵌新版 LOGO，不需重發版本）。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| 舊版 LOGO 原始檔 `app/src-tauri/app-icon.svg` | 存在於專案內，描繪舊版藍框 `L` 與綠色圖樣 | 直接自專案移除 |
| `app/src-tauri/icons/*`（Windows／macOS／Store／iOS／Android） | 全部 50 個圖檔皆為舊版藍框 `L` 圖樣 | 以 `desktop-widget/src-tauri/icons/icon.png`（對應 `assets/icons/favicon.svg`）重新產生，全數統一為新版「あ / A 視窗」LOGO |
| `app/src-tauri/gen/android/app/src/main/res/mipmap-*` | 15 個 Android 啟動圖示皆為舊版藍框 `L` 圖樣 | 同步重建為新版 LOGO，並補齊 Tauri 產生的自適應圖示 XML（`mipmap-anydpi-v26/ic_launcher.xml`、`values/ic_launcher_background.xml`） |
| 使用者本機 Windows 搜尋圖示 | 顯示 `v0.1.0` 遺留在 `Microsoft.Windows.Search_*\LocalState\AppIconCache` 的舊快取圖 | 刪除該 App 專用快取檔並刷新開始功能表捷徑與 Shell 通知 |

## 規則、邊界與取捨

- 正常路徑：`app/src-tauri/tauri.app.conf.json` 與 `tests/app-android-package-flow.test.js` 仍要求 `app/src-tauri/icons/` 存在必要圖示檔（`32x32.png`、`128x128.png`、`128x128@2x.png`、`icon.ico`、`icon.png` 與 Android `mipmap-*`），因此將零引用的 `app-icon.svg` 直接移除，其餘 65 個衍生圖檔全面改由新版 LOGO 重新產出覆蓋，確保專案內零殘留舊圖且不破壞 `app/` 建置契約。
- 空資料、失敗、取消、重試與競態：不適用（純靜態圖示資產）。
- 分級／語言／平台差異：涵蓋 `app/` 的 Windows（`.ico`、Store SquareLogo）、macOS（`.icns`）、iOS（`AppIcon-*.png`）與 Android（`mipmap-*`）。
- 為什麼採這個方案？放棄什麼？放棄直接清空 `app/src-tauri/icons/` 目錄（會讓 `app/` 的 Windows／Android 封裝設定與來源雜湊檢查失敗），改採移除舊 SVG＋全量重建新圖示，既徹底消除舊圖也維持建置完整。

## 影響範圍

- `app/src-tauri/app-icon.svg`：已刪除。
- `app/src-tauri/icons/*`（含 `android/` 與 `ios/` 子目錄）：全部重新產出為新版「あ / A 視窗」LOGO。
- `app/src-tauri/gen/android/app/src/main/res/mipmap-*/*`、`mipmap-anydpi-v26/ic_launcher.xml`、`values/ic_launcher_background.xml`：同步更新為新版 Android 啟動圖示。

## 資料相容、遷移與回復

- 無學習資料、資料庫或設定格式變動。
- 若需回復，透過 Git 還原本次 commit 即可。

## 驗證紀錄

| 日期 | 指令／人工操作 | 實際結果 | 未覆蓋部分 |
|---|---|---|---|
| 2026-12-23 | 檢查 `git ls-files` 與 `git status`，確認 `app/` 66 個圖示資產全數刪除或更新（`Untouched: 0`），並抽樣目視檢查 `icon.png`、Android `ic_launcher.png`、iOS `AppIcon-512@2x.png` | PASS（全部皆為新版「あ / A 視窗」LOGO，專案內已無舊藍框 `L` 圖示） | 未重新執行原生 Android APK／iOS 真機打包 |
| 2026-12-23 | `node --test tests/app-android-package-flow.test.js tests/app-assets.test.js tests/structure.test.js` | PASS（74/74 通過） | 不含全量瀏覽器測試（本次未改網站與執行程式） |
| 2026-12-23 | 抽取已安裝 `v0.1.7` 的 `lang-learn-widget.exe` 內嵌圖示並清除本機 `Microsoft.Windows.Search_*\LocalState\AppIconCache` 舊快取與重寫開始功能表 `.lnk` | PASS（確認 exe 內嵌圖示為新版，已清掉舊快取檔） | Windows 搜尋記憶體快取可能需使用者重開工作列搜尋或重新登入才會立刻重繪 |

## 未完成項目與發布狀態

- 尚待處理：無（Workers 與 Windows 桌寵 `v0.1.7` 已含新版圖示，不需額外部署）。
- 提交／發布證據：隨本次 `feature/add-cloud-sync` commit 推送至遠端。

## 後續更正／取代

無。
