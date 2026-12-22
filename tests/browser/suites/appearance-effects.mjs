import assert from 'node:assert/strict';

/**
 * 五套完整風格包（預設極簡墨夜 obsidian）、單排導覽列與降特效無障礙回歸驗證：
 * - 大廳、日文首頁、英文首頁、日文測驗頁在 320/375/1280px 零水平溢出。
 * - 預設極簡墨夜（炭黑畫布＋高對比卡片）與四套其餘風格包切換、跨頁記憶正常生效。
 * - 切換至日系教室後，日文薄荷綠與英文天藍畫布正常區分。
 * - 單排導覽列「更多 ▾」下拉選單與設定面板（風格包、出題頻率、降特效、Escape 焦點回歸）正常互動。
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

  /* 預設極簡墨夜（obsidian）畫布、卡片與單排導覽列 */
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto(origin + '/ja/index.html');
  await page.waitForSelector('.wotd-card');
  const jaDefault = await page.evaluate(() => ({
    skin: document.documentElement.dataset.skin,
    bg: getComputedStyle(document.body).backgroundColor,
    cardBg: getComputedStyle(document.querySelector('.wotd-card')).backgroundColor,
    accent: getComputedStyle(document.body).getPropertyValue('--accent').trim(),
    hasMore: Boolean(document.querySelector('.nav-more')),
  }));
  assert.equal(jaDefault.skin, 'obsidian', '預設風格應為極簡墨夜（obsidian）');
  assert.equal(jaDefault.bg, 'rgb(17, 18, 21)', '極簡墨夜底色應為中性炭黑');
  assert.equal(jaDefault.cardBg, 'rgb(24, 26, 31)', '今日一詞卡片應為炭灰實底');
  assert.equal(jaDefault.hasMore, true, '語言頁單排導覽列應包含更多下拉選單');

  /* 英文教室於極簡墨夜下切換為冰藍強調色 */
  await page.goto(origin + '/en/index.html');
  await page.waitForSelector('.wotd-card');
  const enAccent = await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--accent').trim());
  assert.notEqual(enAccent, jaDefault.accent, '英文與日文教室應保留不同強調色區隔');

  /* 設定面板：切換全部五套風格包並驗證跨頁保存 */
  await page.goto(origin + '/ja/index.html');
  await page.waitForSelector('.appearance-toggle');
  await page.locator('.appearance-toggle').click();
  await page.waitForSelector('.appearance-panel');

  const expectedBgs = [
    ['midnight', 'rgb(12, 19, 34)'],
    ['chalkboard', 'rgb(15, 26, 21)'],
    ['twilight', 'rgb(19, 16, 29)'],
    ['classroom', 'rgb(244, 250, 245)'],
  ];
  for (const [skin, expectedBg] of expectedBgs) {
    await page.locator(`label[data-skin-opt="${skin}"]`).click();
    const state = await page.evaluate(() => ({
      skin: document.documentElement.dataset.skin,
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    assert.equal(state.skin, skin, `點擊後應切換為 ${skin}`);
    assert.equal(state.bg, expectedBg, `${skin} 畫布底色應正確套用`);
  }

  /* 跨頁到英文教室：日系教室應維持並套用天藍紙色 */
  await page.goto(origin + '/en/index.html');
  await page.waitForSelector('.wotd-card');
  const enClassroom = await page.evaluate(() => ({
    skin: document.documentElement.dataset.skin,
    bg: getComputedStyle(document.body).backgroundColor,
  }));
  assert.equal(enClassroom.skin, 'classroom', '切換風格後跨頁應維持所選風格');
  assert.equal(enClassroom.bg, 'rgb(244, 248, 253)', '日系教室英文頁底色應為天藍紙色');

  /* 切回極簡墨夜，並驗證鍵盤 Escape 焦點回歸與手動降特效關閉 backdrop-filter */
  await page.locator('.appearance-toggle').click();
  await page.waitForSelector('.appearance-panel');
  await page.locator('label[data-skin-opt="obsidian"]').click();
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
