import assert from 'node:assert/strict';

/**
 * 驗證：
 * 1. 自由測驗設定與頂部外觀設定面板的「出題頻率」雙向即時同步與持久化。
 * 2. 問題回報頁的未登入閘門、登入送出、防 XSS 與歷史紀錄顯示。
 * 3. 管理後台「問題回報」分頁收件箱：篩選、解碼題目代碼、標記已讀與已解決。
 */
export async function run({ page, origin }) {
  /* ── 1. 自由測驗出題頻率設定與同步 ── */
  await page.goto(origin + '/ja/quiz.html');
  await page.locator('[data-set="quizFreqPreset"][data-value="balanced"]').waitFor();
  assert.equal(
    await page.locator('[data-set="quizFreqPreset"][data-value="balanced"]').getAttribute('aria-pressed'),
    'true',
  );

  await page.locator('[data-set="quizFreqPreset"][data-value="weak"]').click();
  assert.equal(
    await page.locator('[data-set="quizFreqPreset"][data-value="weak"]').getAttribute('aria-pressed'),
    'true',
  );

  /* 打開頂部外觀設定面板，應同步選中「加強易錯」且滑桿數值一致 */
  await page.locator('.appearance-toggle').click();
  assert.equal(await page.locator('[data-freq-preset][value="weak"]').isChecked(), true);
  assert.equal(await page.locator('[data-freq-range="weak"]').inputValue(), '4.5');

  /* 在頂部設定面板切回「少出已對」，測驗設定畫面應即時跟著更新 */
  await page.locator('[data-freq-preset][value="fresh"]').check();
  assert.equal(
    await page.locator('[data-set="quizFreqPreset"][data-value="fresh"]').getAttribute('aria-pressed'),
    'true',
  );

  /* 在測驗頁展開進階微調並調整倍率，應切換為自訂並寫入 prefs */
  await page.locator('[data-freq-advanced] > summary').click();
  await page.locator('[data-quiz-freq-range="weak"]').evaluate((el) => {
    el.value = '3.5';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.locator('.chip.is-custom-badge').waitFor();
  const savedPrefs = await page.evaluate(async () => (await import('/assets/js/ui/prefs.js')).loadPrefs());
  assert.equal(savedPrefs.quizFreqPreset, 'custom');
  assert.equal(savedPrefs.quizWeakWeight, '3.5');
  assert.equal(savedPrefs.quizMasteredWeight, '0.2');

  /* ── 2. 問題回報頁閘門與送出 + 管理後台收件箱 ── */
  const xss = '<img src=x onerror="window.reportXss = true">';
  const reports = [];
  let account = null;

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const body = req.postDataJSON();
    const fail = (status, code) => route.fulfill({ status, json: { error: code } });

    if (path === '/api/me') {
      return account ? route.fulfill({ json: account }) : fail(401, 'UNAUTHENTICATED');
    }
    if (path === '/api/reports' && method === 'POST') {
      const item = {
        id: `11111111-1111-4111-8111-00000000000${reports.length + 1}`,
        userEmail: account.email,
        userNickname: '測試成員',
        category: body.category,
        pagePath: body.pagePath || null,
        summary: body.summary,
        detail: body.detail,
        issueCode: body.issueCode || null,
        status: 'open',
        createdAt: 1_760_000_000_000,
        updatedAt: 1_760_000_000_000,
        resolvedBy: null,
      };
      reports.unshift(item);
      return route.fulfill({ status: 201, json: item });
    }
    if (path === '/api/reports/mine' && method === 'GET') {
      return route.fulfill({ json: { reports: reports.filter((r) => r.userEmail === account.email) } });
    }
    if (path === '/api/admin/members' && method === 'GET') {
      return route.fulfill({ json: { members: [{ email: 'owner@example.test', role: 'owner', inAllowlist: true }] } });
    }
    if (path === '/api/admin/reports' && method === 'GET') {
      const status = url.searchParams.get('status');
      const filtered = status ? reports.filter((r) => r.status === status) : reports;
      const counts = {
        total: reports.length,
        open: reports.filter((r) => r.status === 'open').length,
        read: reports.filter((r) => r.status === 'read').length,
        resolved: reports.filter((r) => r.status === 'resolved').length,
      };
      return route.fulfill({ json: { reports: filtered, counts } });
    }
    if (path === '/api/admin/email/status' && method === 'GET') {
      return route.fulfill({ json: { configured: true, from: '語言學習 <onboarding@resend.dev>', recipientCount: 1 } });
    }
    if (path === '/api/admin/email/test' && method === 'POST') {
      return route.fulfill({ json: { ok: true, id: 'email_browser_test', recipientCount: 1 } });
    }
    if (path.startsWith('/api/admin/reports/') && method === 'PATCH') {
      const id = decodeURIComponent(path.slice('/api/admin/reports/'.length));
      const target = reports.find((r) => r.id === id);
      if (!target) return fail(404, 'NOT_FOUND');
      target.status = body.status;
      target.resolvedBy = body.status === 'resolved' ? account.email : null;
      target.updatedAt = 1_760_000_060_000;
      return route.fulfill({ json: { id: target.id, status: target.status, updatedAt: target.updatedAt, resolvedBy: target.resolvedBy } });
    }
    return fail(404, 'NOT_FOUND');
  });

  const mountReport = async (cloudEnabled = true) => {
    await page.goto(origin + '/__harness__');
    await page.evaluate(async (enabled) => {
      const { initReportPage } = await import('/assets/js/ui/report-view.js');
      await initReportPage({ mount: document.querySelector('#app'), cloudEnabled: enabled });
    }, cloudEnabled);
  };

  await mountReport(false);
  assert.equal(await page.locator('#app [role="status"]').innerText(), '此頁只在新網址可用');

  await mountReport(true);
  assert.equal(await page.locator('#app form').count(), 0);
  await page.locator('#app .report-gate a', { hasText: '用 Google 登入' }).waitFor();

  account = { accountId: 'u-1', email: 'member@example.test', role: 'member' };
  await mountReport(true);
  await page.locator('#report-category').selectOption('ui');
  await page.locator('#report-page').fill('/ja/quiz');
  await page.locator('#report-summary').fill(`畫面問題 ${xss}`);
  await page.locator('#report-detail').fill(`操作步驟 ${xss}`);
  await page.locator('#app button[type="submit"]').click();
  await page.locator('#app .report-item-title', { hasText: `畫面問題 ${xss}` }).waitFor();
  assert.equal(await page.evaluate(() => window.reportXss), undefined);

  /* 切換成 owner 進管理後台，切到「問題回報」分頁標記已讀與已解決 */
  account = { accountId: 'u-owner', email: 'owner@example.test', role: 'owner' };
  await page.goto(origin + '/__harness__');
  await page.evaluate(async () => {
    const { initAdminPage } = await import('/assets/js/ui/admin-view.js');
    await initAdminPage({ mount: document.querySelector('#app'), cloudEnabled: true });
  });
  await page.getByRole('tab', { name: '問題回報' }).click();
  await page.locator('.admin-report-card', { hasText: `畫面問題 ${xss}` }).waitFor();
  assert.equal(await page.evaluate(() => window.reportXss), undefined);
  await page.locator('.admin-notify-bar', { hasText: 'Resend 郵件通知：已啟用' }).waitFor();
  await page.getByRole('button', { name: '寄送測試信', exact: true }).click();
  await page.locator('#app [role="status"]', { hasText: '已寄出測試通知信' }).waitFor();

  await page.getByRole('button', { name: '標為已讀', exact: true }).click();
  await page.locator('.admin-report-card .report-status.is-read').waitFor();

  await page.getByRole('button', { name: '標為已解決', exact: true }).click();
  await page.locator('.admin-report-card .report-status.is-resolved').waitFor();
  await page.locator('.admin-report-card', { hasText: '處理者：owner@example.test' }).waitFor();
}
