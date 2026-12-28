# 2026-12-28-001 整合 Cloudflare Web Analytics 無 Cookie 流量分析與 Resend 問題回報郵件通知

- 狀態：已驗證並部署 Workers（Version `dc9e47b1-5d5c-4bff-822c-478655d63edb`；待站長填入 Web Analytics token 與 `RESEND_API_KEY` secret 啟用真實觀測與寄信）
- 類型：觀測與通知／前端設定／Worker 郵件整合／管理後台狀態

## 需求與原因

網站已穩定運行於 Cloudflare Workers 與 D1，但缺乏兩項日常維運可見度：
1. 無法在不引入廣告 Cookie 的前提下觀察各頁面的真實流量與核心網頁指標（Web Vitals）。
2. 使用者透過 `/report` 送出問題回報後，站長必須主動開啟 `/admin` 才會發現，容易漏看或延遲處理。

因此加入 Cloudflare Web Analytics（前端動態條件掛載）與 Resend 郵件通知（Worker 非同步背景寄信），兩者皆為選用開關：未填入 token／API Key 時完全靜默、零額外請求、不影響任何既有功能。

## 變更前後

- 變更前：
  - `assets/js/config/cloud.js` 僅含 `siteOrigin`、`legacyOrigins`、`newSiteUrl`，沒有流量分析設定與掛載機制。
  - `POST /api/reports` 僅將問題回報寫入 D1，無任何即時通知；管理後台也沒有郵件通知狀態檢視或測試寄信入口。
- 變更後：
  - `assets/js/config/cloud.js` 新增凍結欄位 `webAnalyticsToken`（預設空字串 `''`）。
  - `assets/js/ui/nav.js` 新增並於 `renderNav()`／`renderRootNav()` 呼叫 `installWebAnalytics()`：僅在 `cloudMode === 'cloud'`、非 Windows 桌寵外殼（`!window.__LANG_LEARN_WIDGET__`）且 token 符合 `/^[a-f0-9]{16,64}$/i` 時，於頁面非預渲染狀態下動態插入單一 `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"..."}'>`。
  - 新增 `worker/src/email.js`：以零外部依賴純 `fetch` 呼叫 Resend REST API（`/emails`），支援 8 秒逾時中止、HTML 逸出、主旨換行清洗、自動查詢 D1 `role = 'owner'` 作為預設收件人（亦支援 `RESEND_TO`／`RESEND_FROM` 覆寫），且僅在 `ENVIRONMENT === 'test'` 時允許 `RESEND_API_BASE`。
  - `worker/src/reports.js` 在 `POST /api/reports` 成功寫入 D1 後，透過 `ctx.waitUntil(notifyNewReport(...))` 非同步寄出新回報通知信；寄信失敗、逾時或未設定金鑰皆安全吸收，絕不延遲或中斷 `201` 回應。
  - `worker/src/index.js` 新增管理端點 `GET /api/admin/email/status`（工作人員限定）與 `POST /api/admin/email/test`（擁有者限定）。
  - `assets/js/ui/admin-view.js` 於「問題回報」分頁頂部加入精簡狀態列，顯示 Resend 啟用狀態，並於已啟用時提供擁有者限定「寄送測試信」按鈕。
  - 同步更新 `privacy.html` 與 `docs/cloud-setup.md`。

## 規則與邊界

1. 零外部靜態依賴維持：`tests/structure.test.js` 要求 `.html` 與 `.css` 不含外部網域引用，且 `run_worker_first` 維持 `['/api/*']` 不攔截靜態 HTML，故 beacon 改由 `nav.js` 在雲端正式站條件式動態掛載。
2. 預渲染保護：Speculation Rules 預渲染頁面期間若立即插入統計腳本會虛增瀏覽量，因此偵測 `document.prerendering` 時改掛 `prerenderingchange` 一次性監聽器。
3. 機密衛生（A13）：`RESEND_API_KEY` 只存於 Worker Secret，絕不寫入前端或版控，亦不輸出於任何 API 回應與 `console` 錯誤日誌。
4. 權限邊界：`GET /api/admin/email/status` 僅限 `owner`／`admin`（其餘 403 `NOT_STAFF`）；`POST /api/admin/email/test` 僅限 `owner`（`admin` 回 403 `OWNER_ONLY`），防止非擁有者反覆觸發寄信額度。
5. 失敗隔離：Resend API 回傳錯誤或網路逾時只記錄狀態碼／錯誤名稱，不影響 `POST /api/reports` 寫入結果與回應速度。

## 取捨

- Cloudflare Web Analytics token 放於公開前端設定 `assets/js/config/cloud.js` 而非透過 `/api` 動態讀取：beacon token 本身在瀏覽器端即為公開值，直接放在靜態前端可避免每頁多一次 Worker API 呼叫與延遲。
- Resend 預設寄件人採用 `語言學習 <onboarding@resend.dev>`：在尚未綁定自有網域前，只要站長以自己的信箱註冊 Resend 並設定 `RESEND_API_KEY`，即可立即收信；待未來綁定自有網域後再透過 `RESEND_FROM` 切換。

## 影響檔案

- `assets/js/config/cloud.js`
- `assets/js/ui/nav.js`
- `assets/js/ui/admin-view.js`
- `assets/css/layout-progress.css`
- `worker/src/email.js`（新增）
- `worker/src/db.js`
- `worker/src/reports.js`
- `worker/src/index.js`
- `privacy.html`
- `docs/cloud-setup.md`
- `tests/cloud-origin.test.js`
- `tests/worker-routing.test.js`
- `tests/worker-email.test.js`（新增）
- `tests/web-analytics.test.js`（新增）

## 資料相容／遷移／回復

- 無資料庫 schema 變更（沿用既有 `allowed_emails` 與 `issue_reports`）。
- 回復方式：清空 `webAnalyticsToken` 或刪除 `RESEND_API_KEY` secret 即立即停用；或執行 `npx wrangler rollback`。

## 驗證指令與實際結果

- `node --test tests/web-analytics.test.js tests/appearance-ui.test.js tests/worker-email.test.js tests/worker-reports.test.js tests/worker-routing.test.js tests/worker-secrets.test.js tests/cloud-origin.test.js tests/cloud-docs.test.js tests/structure.test.js tests/module-preload.test.js tests/build-site.test.js`：**69/69 通過**。
- `node --test tests/documentation-links.test.js tests/module-preload.test.js`：**2/2 通過**（`PASS preload 28 頁`）。
- `node tests/browser/run.mjs --suite reports-and-frequency`：**PASS**（涵蓋問題回報送出、管理後台 Resend 狀態列顯示與擁有者「寄送測試信」流程）。
- `node tests/browser/run.mjs --suite cloud-admin`：**PASS**。
- `npx.cmd wrangler deploy`：部署成功至 `https://lang-learn.lang-learn.workers.dev`（Version ID：`dc9e47b1-5d5c-4bff-822c-478655d63edb`）。

## 未完成項目

- 待站長於 Cloudflare Dashboard 建立 Web Analytics 取得 token 後填入 `assets/js/config/cloud.js` 並重新部署。
- 待站長於 Resend 取得 API Key 後執行 `npx.cmd wrangler secret put RESEND_API_KEY`，再於管理後台按「寄送測試信」完成真實收信驗收。
