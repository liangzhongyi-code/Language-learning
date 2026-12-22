# 2026-12-22-006：使用教學頁新增 Google 登入白名單聯絡信箱

## 基本資訊

- 日期／時區：2026-12-22（Asia/Taipei）
- 類型：頁面說明文案（不影響執行行為）
- 狀態：已發布（Cloudflare Workers Version `ded85de7-5b6b-4b00-9c76-80846b85ca07`）；尚未合併 `main`
- 核准狀態與依據：使用者要求於使用教學頁公開聯絡信箱，供需要開通 Google 登入白名單的使用者聯繫
- 分支／commit：`feature/add-cloud-sync`（本次提交記錄於 Git 歷史）

## 需求與原因

網站的雲端同步功能採用 Google 帳號白名單制。為讓有跨裝置同步需求的使用者知道如何申請開通，於使用教學頁新增管理者聯絡信箱說明。

## 變更前與變更後

| 情境 | 變更前 | 變更後 |
|---|---|---|
| `help.html` 頁首導言 | 僅提示日文入門手冊連結 | 新增 Google 登入開通聯絡信箱與跳轉至 `#cloud-sync` 的說明 |
| `help.html` 雲端同步區塊（`#cloud-sync`） | 僅說明採白名單制、未開放帳號會顯示提示 | 新增聯絡信箱說明，引導來信提供欲開通的 Google 信箱 |

## 規則、邊界與取捨

- 因 APP 打包守門腳本（`app/scripts/stage-web.mjs`）拒絕 `mailto:` 等外部 scheme 以維持離線封裝安全邊界，信箱改以行內 `<code>` 顯示，方便直接複製且不放寬打包安全檢查。
- 本次僅更新靜態說明文字，不影響任何執行邏輯、資料結構或權限驗證。

## 影響檔案

- `help.html`

## 資料相容、遷移與回復

- 無資料結構或儲存變更；還原本次提交即可回復原說明文字。

## 驗證指令與實際結果

- `node --test tests/structure.test.js tests/app-assets.test.js tests/build-site.test.js tests/module-preload.test.js`：65/65 通過。
- `npm run check:preload`：PASS preload 27 頁。
- `npm run deploy`：部署成功至 `https://lang-learn.lang-learn.workers.dev`（Version ID `ded85de7-5b6b-4b00-9c76-80846b85ca07`）。

## 未完成項目

- `feature/add-cloud-sync` 分支尚未合併回 `main`。
