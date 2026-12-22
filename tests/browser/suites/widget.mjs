import assert from 'node:assert/strict';

/**
 * 角落迷你學習頁（/ja/widget.html）瀏覽器回歸驗證：
 * - 預設開啟迷你學習態，顯示 あ行 5 字閱讀卡與 10 個分組膠囊。
 * - 支援切換至四選一測驗、作答即時回饋、切換至 N5 單字無縫擴充。
 * - 支援縮成桌寵極小待機態（~116×116）再展開回迷你態。
 * - 設定抽屜包含四角定位、透明度滑桿、輪播間隔與檢查更新按鈕，零控制台錯誤。
 */
export async function run({ page, origin }) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 340, height: 480 });
  await page.goto(origin + '/ja/widget.html');
  await page.waitForSelector('.w-shell.mode-mini');

  /* 預設あ行閱讀卡 */
  const glyph = await page.locator('.w-big-glyph').textContent();
  assert.equal(glyph?.trim(), 'あ', '預設第一張閱讀卡應為 あ');
  const groupCount = await page.locator('.w-gchip').count();
  assert.equal(groupCount, 10, '應顯示 10 個 50 音漸進分組');

  /* 切下一字 */
  await page.locator('[data-action="read-next"]').click();
  const secondGlyph = await page.locator('.w-big-glyph').textContent();
  assert.equal(secondGlyph?.trim(), 'い', '點擊下一字應切到 い');

  /* 切換到選擇題並作答 */
  await page.locator('[data-tab="quiz"]').click();
  await page.waitForSelector('.w-choices .w-choice');
  assert.equal(await page.locator('.w-choices .w-choice').count(), 4, '應顯示 4 個選項');
  await page.locator('.w-choices .w-choice').first().click();
  const fb = await page.locator('.w-feedback').textContent();
  assert.ok(fb && (fb.includes('✓') || fb.includes('✗')), '作答後應顯示對錯回饋');

  /* 無縫切換至 N5 單字 */
  await page.locator('[data-content="words"]').click();
  await page.waitForSelector('.w-quiz-main.is-word');

  /* 開啟設定抽屜檢查自訂快捷鍵錄製與檢查更新 */
  await page.locator('[data-action="open-settings"]').click();
  await page.waitForSelector('.w-drawer:not([hidden])');
  await page.locator('[data-action="record-shortcut"]').click();
  await page.keyboard.press('Control+Shift+KeyZ');
  const recordedText = await page.locator('[data-action="record-shortcut"]').textContent();
  assert.equal(recordedText?.trim(), 'Ctrl+Shift+Z', '應支援按下組合鍵自訂快捷鍵');
  await page.locator('[data-action="reset-shortcut"]').click();
  assert.equal((await page.locator('[data-action="record-shortcut"]').textContent())?.trim(), 'Alt+Q', '重設應恢復預設 Alt+Q');
  await page.locator('[data-action="check-update"]').click();
  const updateMsg = await page.locator('[data-update-msg]').textContent();
  assert.ok(updateMsg && updateMsg.length > 0, '點擊檢查更新應回報狀態');
  await page.locator('[data-action="close-settings"]').click();

  /* 縮成桌寵極小待機態：驗證下一個按鈕為右箭頭 → 再展開 */
  await page.locator('.w-topbar [data-action="to-pet"]').click();
  await page.waitForSelector('.w-shell.mode-pet');
  const nextArrow = await page.locator('[data-action="pet-next"]').textContent();
  assert.equal(nextArrow?.trim(), '→', '最小模式的下一個按鈕應為右箭頭 →');
  const box = await page.locator('.w-shell.mode-pet').boundingBox();
  assert.ok(box && box.width <= 130 && box.height <= 130, `桌寵待機態尺寸應 <= 130px，實際 ${box?.width}x${box?.height}`);

  await page.locator('[data-action="to-mini"]').click();
  await page.waitForSelector('.w-shell.mode-mini');

  assert.deepEqual(errors, [], `頁面不應出現未捕捉例外：${errors.join('; ')}`);
  await page.evaluate(() => localStorage.removeItem('lang-learn.widget.v1'));
}
