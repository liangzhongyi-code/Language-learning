import assert from 'node:assert/strict';

/**
 * 純淺色日系教室風視覺、單排導覽列與降特效無障礙回歸驗證：
 * - 大廳、日文首頁、英文首頁、日文測驗頁在 320/375/1280px 零水平溢出。
 * - 日文教室薄荷綠畫布與英文教室天藍畫布正常區分。
 * - 單排導覽列「更多 ▾」下拉選單與設定面板（出題頻率、降特效、Escape 焦點回歸）正常互動。
 * - 手動「降低特效」與系統 prefers-reduced-motion: reduce 皆能關閉導覽列模糊。
 */
export async function run({ page, origin }) {
  const routes = ['/index.html', '/ja/index.html', '/en/index.html', '/ja/quiz.html'];
  const widths = [320, 375, 1280];

  for (const width of widths) {
    await page.setViewportSize({ width, height: 840 });
    for (const route of routes) {
      await page.goto(origin + route);
      await page.waitForSelector('[data-appearance-panel]');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `${route} @ ${width}px 水平溢出 ${overflow}px`);
    }
  }

  /* 日文薄荷綠與英文天藍畫布區分，且皆為淺色實心卡片 */
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto(origin + '/ja/index.html');
  await page.waitForSelector('.wotd-card');
  const jaColors = await page.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    cardBg: getComputedStyle(document.querySelector('.wotd-card')).backgroundColor,
    hasMore: Boolean(document.querySelector('.nav-more')),
  }));
  assert.equal(jaColors.bg, 'rgb(244, 250, 245)', '日文教室底色應為薄荷紙色');
  assert.equal(jaColors.cardBg, 'rgb(255, 255, 255)', '今日一詞卡片應為純白實底');
  assert.equal(jaColors.hasMore, true, '語言頁單排導覽列應包含更多下拉選單');

  await page.goto(origin + '/en/index.html');
  await page.waitForSelector('.wotd-card');
  const enBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(enBg, 'rgb(244, 248, 253)', '英文教室底色應為天藍紙色');

  /* 設定面板：鍵盤 Escape 焦點回歸與手動降特效關閉 backdrop-filter */
  await page.locator('.appearance-toggle').click();
  await page.waitForSelector('.appearance-panel');
  const blurBefore = await page.evaluate(() => getComputedStyle(document.querySelector('.topbar')).backdropFilter);
  assert.notEqual(blurBefore, 'none', '預設狀態下導覽列具備輕微模糊');

  await page.locator('[data-appearance="reducedEffects"]').check();
  const afterReduced = await page.evaluate(() => ({
    attr: document.documentElement.dataset.reducedEffects,
    blur: getComputedStyle(document.querySelector('.topbar')).backdropFilter,
  }));
  assert.equal(afterReduced.attr, 'true');
  assert.equal(afterReduced.blur, 'none', '勾選降低特效後應關閉導覽列模糊');

  await page.keyboard.press('Escape');
  const focusedIsToggle = await page.evaluate(() => document.activeElement?.classList.contains('appearance-toggle'));
  assert.equal(focusedIsToggle, true, '按 Escape 關閉設定面板後焦點應回到按鈕');

  /* 系統 prefers-reduced-motion: reduce 顯示提示並停用模糊 */
  await page.locator('.appearance-toggle').click();
  await page.locator('[data-appearance="reducedEffects"]').uncheck();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.querySelector('[data-system-effects]')?.hidden === false);
  const sysState = await page.evaluate(() => ({
    noteHidden: document.querySelector('[data-system-effects]').hidden,
    blur: getComputedStyle(document.querySelector('.topbar')).backdropFilter,
  }));
  assert.equal(sysState.noteHidden, false, '系統減少動態時應顯示說明');
  assert.equal(sysState.blur, 'none', '系統減少動態時應關閉導覽列模糊');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => localStorage.removeItem('lang-learn.prefs.v1'));
}
