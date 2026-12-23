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

  /* 切換到選擇題並作答：未作答前不顯示佔位提示列，作答後才出現回饋 */
  await page.locator('[data-tab="quiz"]').click();
  await page.waitForSelector('.w-choices .w-choice');
  assert.equal(await page.locator('.w-choices .w-choice').count(), 4, '應顯示 4 個選項');
  assert.equal(await page.locator('.w-feedback').count(), 0, '未作答前不應顯示「點擊選項作答」佔位框');
  await page.locator('.w-choices .w-choice').first().click();
  const fb = await page.locator('.w-feedback').textContent();
  assert.ok(fb && (fb.includes('✓') || fb.includes('✗')), '作答後應顯示對錯回饋');

  /* 無縫切換至完整日文單字（N5–N1 ＋ 待複習 ＋ 收藏） */
  await page.locator('[data-content="words"]').click();
  await page.waitForSelector('.w-quiz-main.is-word');
  assert.equal(await page.locator('[data-word-level]').count(), 5, '單字模式應顯示 N5–N1 共 5 個級別膠囊');
  assert.equal(await page.locator('[data-word-filter="due"]').count(), 1, '應顯示待複習篩選膠囊');
  assert.equal(await page.locator('[data-word-filter="fav"]').count(), 1, '應顯示收藏篩選膠囊');

  /* 切換至 N4 並確認題庫動態載入擴充 */
  const n5CountText = await page.locator('.w-script-btn').textContent();
  await page.locator('[data-word-level="2"]').click();
  await page.waitForFunction((prev) => {
    const t = document.querySelector('.w-script-btn')?.textContent || '';
    return t.includes('共') && t !== prev;
  }, n5CountText);
  const n5n4CountText = await page.locator('.w-script-btn').textContent();
  assert.ok(n5n4CountText && n5n4CountText.includes('1347'), `勾選 N5+N4 應合併為 1347 詞，實際 ${n5n4CountText}`);

  /* 點空收藏篩選應顯示安全空狀態並可一鍵切回 */
  await page.locator('[data-word-filter="fav"]').click();
  await page.waitForSelector('[data-action="word-reset-filter"]');
  await page.locator('[data-action="word-reset-filter"]').click();
  await page.waitForSelector('.w-quiz-main.is-word');

  /* 開啟設定抽屜檢查 0% 透明度、自訂快捷鍵錄製與檢查更新 */
  await page.locator('[data-action="open-settings"]').click();
  await page.waitForSelector('.w-drawer:not([hidden])');
  const opacityInput = page.locator('input[data-setting="idleOpacity"]');
  assert.equal(await opacityInput.getAttribute('min'), '0', '透明度滑桿最小值應支援 0%');
  await opacityInput.fill('0');
  await opacityInput.dispatchEvent('input');
  await opacityInput.dispatchEvent('change');
  assert.equal((await page.locator('[data-opacity-label]').textContent())?.trim(), '待機透明度 0%', '拖到 0% 應即時更新文字');
  await page.locator('[data-action="record-shortcut"]').click();
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F13', key: 'F13', bubbles: true, cancelable: true }));
  });
  assert.equal((await page.locator('[data-action="record-shortcut"]').textContent())?.trim(), 'F13', '應支援錄製 F13 功能鍵');
  await page.locator('[data-action="record-shortcut"]').click();
  await page.keyboard.press('Control+Shift+KeyZ');
  const recordedText = await page.locator('[data-action="record-shortcut"]').textContent();
  assert.equal(recordedText?.trim(), 'Ctrl+Shift+Z', '應支援按下組合鍵自訂快捷鍵');
  await page.locator('[data-action="reset-shortcut"]').click();
  assert.equal((await page.locator('[data-action="record-shortcut"]').textContent())?.trim(), 'Alt+Q', '重設應恢復預設 Alt+Q');
  await page.evaluate(() => {
    const d = document.querySelector('.w-drawer');
    if (d) d.scrollTop = d.scrollHeight;
  });
  const scrollBeforeUpdate = await page.evaluate(() => document.querySelector('.w-drawer')?.scrollTop || 0);
  await page.locator('[data-action="check-update"]').click();
  const updateMsg = await page.locator('[data-update-msg]').textContent();
  assert.ok(updateMsg && updateMsg.length > 0, '點擊檢查更新應回報狀態');
  const scrollAfterUpdate = await page.evaluate(() => {
    const d = document.querySelector('.w-drawer');
    return d ? { top: d.scrollTop, max: d.scrollHeight - d.clientHeight } : { top: 0, max: 0 };
  });
  assert.ok(
    scrollBeforeUpdate > 0 && scrollAfterUpdate.top >= Math.min(scrollBeforeUpdate, scrollAfterUpdate.max) - 4,
    `點檢查更新不應跳回頂部（前 ${scrollBeforeUpdate}，後 ${scrollAfterUpdate.top}/${scrollAfterUpdate.max}）`,
  );
  await page.locator('[data-action="close-settings"]').click();

  /* 縮成簡易模式：保留右上 ⤢ 展開，底部僅留發音與右箭頭 →，顯示漢字假名讀音，並支援雙擊展開 */
  await page.locator('.w-topbar [data-action="to-pet"]').click();
  await page.waitForSelector('.w-shell.mode-pet');
  const nextArrow = await page.locator('[data-action="pet-next"]').textContent();
  assert.equal(nextArrow?.trim(), '→', '簡易模式的下一個按鈕應為右箭頭 →');
  assert.equal(await page.locator('.w-pet-actions [data-action="to-mini"]').count(), 0, '簡易模式底部不應再顯示展開按鈕');
  assert.equal((await page.locator('.w-pet-expand').textContent())?.trim(), '⤢', '右上角應保留 ⤢ 展開按鈕');
  const box = await page.locator('.w-shell.mode-pet').boundingBox();
  assert.ok(box && box.width <= 120 && box.height <= 120, `簡易模式網頁預覽尺寸應精巧，實際 ${box?.width}x${box?.height}`);

  await page.locator('.w-pet').dblclick({ position: { x: 48, y: 48 } });
  await page.waitForSelector('.w-shell.mode-mini');

  await page.locator('.w-topbar [data-action="to-pet"]').click();
  await page.waitForSelector('.w-shell.mode-pet');
  await page.locator('.w-pet-expand').click({ force: true });
  await page.waitForSelector('.w-shell.mode-mini');

  /* 驗證桌面外殼橋接：四角貼齊、置頂、開機自啟、拖曳、切桌寵與展開、快捷鍵與隱藏皆正確呼叫指令 */
  await page.addInitScript(() => {
    window.__MOCK_CALLS__ = [];
    window.__LANG_LEARN_WIDGET__ = {
      invoke(cmd, args = {}) {
        window.__MOCK_CALLS__.push({ cmd, args });
        if (cmd === 'widget_get_state') {
          return Promise.resolve({
            version: '0.1.2',
            mode: 'mini',
            alwaysOnTop: true,
            shortcut: 'Alt+Q',
            autostart: false,
            releaseUrl: 'https://github.com/liangzhongyi-code/Language-learning/releases',
          });
        }
        if (cmd === 'widget_check_update') {
          return Promise.resolve({
            available: false,
            currentVersion: '0.1.2',
            version: null,
            notes: null,
            releaseUrl: 'https://github.com/liangzhongyi-code/Language-learning/releases',
            error: null,
          });
        }
        return Promise.resolve(null);
      },
    };
  });
  await page.setViewportSize({ width: 288, height: 366 });
  await page.goto(origin + '/ja/widget.html');
  await page.waitForSelector('html.is-desktop-widget body.is-desktop .w-shell.mode-mini');

  /* 無捲軸檢查（含選擇題未作答、作答後、達標橫幅下皆不可出現捲軸或溢出） */
  await page.locator('[data-tab="quiz"]').click();
  await page.waitForSelector('.w-choices .w-choice');
  const bodyOverflowQuiz = await page.evaluate(() => {
    const body = document.querySelector('.w-body');
    return {
      doc: document.documentElement.scrollHeight > window.innerHeight || document.documentElement.scrollWidth > window.innerWidth,
      bodyScroll: body ? body.scrollHeight - body.clientHeight : 0,
      overflowY: body ? getComputedStyle(body).overflowY : '',
    };
  });
  assert.equal(bodyOverflowQuiz.doc, false, '桌面模式不應出現水平或垂直捲軸');
  assert.equal(bodyOverflowQuiz.overflowY, 'hidden', '主內容區應停用拉桿捲軸');
  assert.ok(bodyOverflowQuiz.bodyScroll <= 1, `選擇題在 288×366 下應完整容納不溢出（超出 ${bodyOverflowQuiz.bodyScroll}px）`);

  /* 拖曳門檻測試：按下移動超過 4px 應觸發 widget_start_drag */
  const topbarBox = await page.locator('.w-topbar').boundingBox();
  await page.mouse.move(topbarBox.x + 120, topbarBox.y + 12);
  await page.mouse.down();
  await page.mouse.move(topbarBox.x + 132, topbarBox.y + 18);
  await page.mouse.up();

  /* 模擬桌面迷你態異常被壓縮至 103×109 時應自動呼叫 widget_set_mode('mini') 恢復 */
  await page.setViewportSize({ width: 103, height: 109 });
  await page.waitForFunction(() => (
    (window.__MOCK_CALLS__ || []).some((c) => c.cmd === 'widget_set_mode' && c.args?.mode === 'mini')
  ));
  await page.setViewportSize({ width: 288, height: 366 });

  /* 設定抽屜全部桌面控制項測試 */
  await page.locator('[data-action="open-settings"]').click();
  await page.waitForSelector('.w-drawer:not([hidden])');
  await page.locator('[data-snap="tl"]').click();
  await page.locator('[data-snap="br"]').click();
  await page.locator('input[data-setting="alwaysOnTop"]').uncheck();
  await page.locator('input[data-setting="autostart"]').check();
  await page.locator('[data-action="record-shortcut"]').click();
  await page.keyboard.press('Alt+KeyW');
  await page.locator('[data-action="check-update"]').click();
  await page.locator('[data-action="hide-window"]').click();
  await page.locator('.w-drawer [data-action="to-pet"]').click();
  await page.waitForSelector('.w-shell.mode-pet');
  /* 簡易模式支援八方向手動縮放邊緣 */
  const seHandle = await page.locator('[data-resize="se"]').boundingBox();
  assert.ok(seHandle, '桌面簡易模式應渲染右下縮放感應角');
  await page.mouse.move(seHandle.x + 4, seHandle.y + 4);
  await page.mouse.down();
  await page.mouse.up();
  await page.locator('.w-pet-expand').click({ force: true });
  await page.waitForSelector('.w-shell.mode-mini');

  const calls = await page.evaluate(() => window.__MOCK_CALLS__);
  const cmds = calls.map((c) => c.cmd);
  for (const required of [
    'widget_get_state',
    'widget_start_drag',
    'widget_start_resize',
    'widget_snap_corner',
    'widget_set_always_on_top',
    'widget_set_autostart',
    'widget_set_shortcut',
    'widget_check_update',
    'widget_hide',
    'widget_set_mode',
  ]) {
    assert.ok(cmds.includes(required), `桌面橋接應呼叫 ${required}，實際呼叫：${cmds.join(', ')}`);
  }
  assert.ok(calls.some((c) => c.cmd === 'widget_snap_corner' && c.args.corner === 'tl'), '應支援貼齊左上角');
  assert.ok(calls.some((c) => c.cmd === 'widget_snap_corner' && c.args.corner === 'br'), '應支援貼齊右下角');
  assert.ok(calls.some((c) => c.cmd === 'widget_set_mode' && c.args.mode === 'pet'), '應通知外殼切換簡易模式');
  assert.ok(calls.some((c) => c.cmd === 'widget_set_mode' && c.args.mode === 'mini'), '應通知外殼展開回迷你');

  /* 窄視窗（480px）全站防破圖檢查：設定面板與更多選單不得超出視窗左右邊界，主要頁面無水平溢出 */
  await page.setViewportSize({ width: 480, height: 760 });
  for (const path of ['/ja/index.html', '/ja/daily.html', '/ja/kana.html', '/ja/vocabulary.html', '/ja/grammar.html', '/ja/kanji.html', '/ja/quiz.html', '/ja/exam.html', '/ja/videos.html', '/en/index.html']) {
    await page.goto(origin + path);
    await page.waitForSelector('.topbar');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 2, `${path} 在 480px 窄視窗不應水平溢出（超出 ${overflow}px）`);
  }
  await page.goto(origin + '/ja/index.html');
  await page.locator('.appearance-toggle').click();
  await page.waitForSelector('.appearance[open] .appearance-panel');
  const panelBox = await page.locator('.appearance-panel').boundingBox();
  assert.ok(
    panelBox && panelBox.x >= 4 && panelBox.x + panelBox.width <= 476,
    `480px 視窗下設定面板不可切出畫面外（x=${panelBox?.x}, right=${panelBox ? panelBox.x + panelBox.width : 0}）`,
  );

  assert.deepEqual(errors, [], `頁面不應出現未捕捉例外：${errors.join('; ')}`);
  await page.evaluate(() => localStorage.removeItem('lang-learn.widget.v1'));
}
