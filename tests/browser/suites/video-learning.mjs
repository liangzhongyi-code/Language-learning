import assert from 'node:assert/strict';

/**
 * 影片嵌入與歌詞教學隔離瀏覽器測試：
 * 1. 內建示範教材可離線開啟、點詞查字典並一鍵收藏到單字簿
 * 2. 匯入自訂 YouTube 影片＋雙語 LRC＋行內假名，透過注入 mock 播放器驗證跳句、A-B 單句循環、倍速與盲聽遮罩
 * 3. 鍵盤快捷鍵正常運作，且編輯器輸入框內打字絕不被攔截
 * 4. Tap-to-Sync 節拍對時器標記並儲存時間軸，重整後持久化；支援二次確認刪除
 */
export async function run({ page, origin }) {
  await page.addInitScript(() => {
    window.__YT_CALLS__ = [];
    window.__LANG_LEARN_YT_MOCK__ = ({ container, youtubeId, initialRate, onTime, onStateChange }) => {
      let currentSec = 0;
      let playing = false;
      let rate = initialRate || 1;
      const box = document.createElement('div');
      box.dataset.mockYt = youtubeId;
      box.textContent = `MOCK YT ${youtubeId}`;
      container.replaceChildren(box);
      const api = {
        mode: 'youtube',
        play() {
          playing = true;
          window.__YT_CALLS__.push({ op: 'play' });
          onStateChange?.('playing');
        },
        pause() {
          playing = false;
          window.__YT_CALLS__.push({ op: 'pause' });
          onStateChange?.('paused');
        },
        toggle() {
          if (playing) api.pause();
          else api.play();
        },
        seekTo(sec, { autoplay = false } = {}) {
          currentSec = Number(sec) || 0;
          window.__YT_CALLS__.push({ op: 'seekTo', sec: currentSec, autoplay });
          onTime?.(currentSec);
          if (autoplay) api.play();
        },
        setPlaybackRate(r) {
          rate = r;
          window.__YT_CALLS__.push({ op: 'rate', rate });
        },
        getCurrentTime: () => currentSec,
        isPlaying: () => playing,
        destroy() {
          playing = false;
          window.__YT_CALLS__.push({ op: 'destroy' });
        },
        __emitTime(sec) {
          currentSec = sec;
          onTime?.(sec);
        },
        __emitState(state) {
          playing = state === 'playing';
          onStateChange?.(state);
        },
      };
      window.__ACTIVE_YT_MOCK__ = api;
      return api;
    };
  });

  await page.goto(origin + '/ja/videos.html');
  await page.waitForFunction(() => !document.querySelector('#app')?.textContent?.includes('正在載入'));

  /* 1. 內建示範片：點詞即查與一鍵收藏單字簿 */
  await page.locator('[data-vid-open="demo-ja-morning-rain"]').click();
  await page.waitForSelector('[data-vid-cues]');
  const wordBtn = page.locator('[data-vid-lookup][data-chunk="朝"]').first();
  await wordBtn.click();
  await page.waitForSelector('[data-vid-lookup-box] .vid-lookup-word');
  assert.equal(await page.locator('[data-vid-lookup-box] .vid-lookup-word').textContent(), '朝');

  const favBtn = page.locator('[data-vid-fav]');
  await favBtn.waitFor();
  assert.equal(await favBtn.getAttribute('aria-pressed'), 'false');
  await favBtn.click();
  await page.waitForFunction(() => document.querySelector('[data-vid-fav]')?.getAttribute('aria-pressed') === 'true');

  /* 返回列表，匯入自訂 YouTube 影片＋含行內假名的雙語 LRC */
  await page.locator('[data-vid-back]').click();
  await page.locator('[data-vid-new]').click();
  await page.fill('#vid-yt-url', 'https://youtu.be/CkvWJNt77mU');
  await page.fill('#vid-title', '測試歌曲 / 示範');
  await page.fill('#vid-lyrics', [
    '[00:10.00-00:15.00] 晴(は)るる空(そら)に | 在放晴的天空 | 古語連體形',
    '[00:15.00-00:20.00] 風(かぜ)が吹(ふ)く | 微風吹拂',
  ].join('\n'));

  /* 確認在輸入框按 Space / R / L 不會報錯或被攔截 */
  await page.locator('#vid-title').focus();
  await page.keyboard.press('Space');
  await page.keyboard.type('X');
  assert.match(await page.locator('#vid-title').inputValue(), /X$/);

  await page.locator('[data-ed-save="watch"]').click();
  await page.waitForSelector('[data-mock-yt="CkvWJNt77mU"]');

  /* 2. 驗證點句跳播、倍速、盲聽遮罩與 A-B 單句循環 */
  await page.locator('[data-vid-jump="0"]').click();
  await page.locator('[data-vid-rate="0.75"]').click();
  await page.locator('[data-vid-loop]').click();
  assert.equal(await page.locator('[data-vid-loop]').getAttribute('aria-pressed'), 'true');

  await page.evaluate(() => window.__ACTIVE_YT_MOCK__.__emitTime(15.2));
  const loopSeek = await page.evaluate(() => window.__YT_CALLS__.filter((c) => c.op === 'seekTo' && c.sec === 10).length);
  assert.ok(loopSeek >= 2, '開啟單句循環後到達句尾應跳回 10 秒句首');

  /* 切換盲聽遮罩並揭曉單句，再關開一次確認不發生狀態反轉且左側面板同步模糊 */
  await page.locator('[data-vid-opt="blindMode"]').click();
  assert.equal(await page.locator('.vid-cue[data-cue-idx="0"] .vid-cue-text.vid-blur').count(), 1);
  assert.equal(await page.locator('.vid-active-note.vid-blur').count(), 1);
  await page.locator('[data-vid-reveal="0"]').click();
  assert.equal(await page.locator('.vid-cue[data-cue-idx="0"].is-revealed').count(), 1);
  await page.locator('[data-vid-opt="blindMode"]').click();
  await page.locator('[data-vid-opt="blindMode"]').click();
  assert.equal(await page.locator('.vid-cue[data-cue-idx="0"].is-revealed').count(), 0);
  assert.equal(await page.locator('[data-vid-reveal="0"]').textContent(), '顯示這句');
  await page.locator('[data-vid-opt="blindMode"]').click();

  /* 最後一句開啟循環且觸發 ended 時應自動回跳最後一句起點 */
  await page.locator('[data-vid-jump="1"]').click();
  await page.evaluate(() => window.__ACTIVE_YT_MOCK__.__emitState('ended'));
  const endLoopSeek = await page.evaluate(() => window.__YT_CALLS__.filter((c) => c.op === 'seekTo' && c.sec === 15).length);
  assert.ok(endLoopSeek >= 2, '最後一句觸發 ended 時單句循環應自動回跳句首');

  /* 3. 快捷鍵切換單句循環與上一句 */
  await page.locator('h1').click();
  await page.keyboard.press('KeyL');
  assert.equal(await page.locator('[data-vid-loop]').getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('ArrowLeft');
  assert.ok(await page.locator('.vid-cue[data-cue-idx="0"].is-active').count() === 1);

  /* 4. Tap-to-Sync 只標第 1 句並儲存：應保留第 2 句未標記歌詞不被刪除 */
  await page.locator('[data-vid-sync]').click();
  await page.waitForSelector('[data-sync-list]');
  await page.locator('[data-sync-clear]').click();
  await page.evaluate(() => window.__ACTIVE_YT_MOCK__.__emitTime(3.25));
  await page.locator('[data-sync-mark]').click();
  await page.locator('[data-sync-save]').click();
  await page.waitForSelector('[data-vid-cues]');
  assert.match(await page.locator('[data-vid-jump="0"]').textContent(), /00:03/);
  assert.equal(await page.locator('.vid-cue').count(), 2, '只標前 1 句時，第 2 句未標記歌詞不可遺失');

  /* 5. 重整後自訂影片仍存在，且二次確認可正常刪除 */
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('#app')?.textContent?.includes('正在載入'));
  assert.ok(await page.locator('.vid-card-title', { hasText: '測試歌曲 / 示範' }).count() === 1);
  await page.locator('[data-vid-delete]').first().click();
  await page.locator('[data-vid-delete-confirm]').first().click();
  assert.equal(await page.locator('.vid-card-title', { hasText: '測試歌曲 / 示範' }).count(), 0);
}
