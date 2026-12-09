import assert from 'node:assert/strict';

/**
 * 端對端驗證：
 * 1. OK JLPT 模擬檢定完整流程（開考 → 作答＋標記 → 答題卡跳題 → 交卷成績單 → 分科與錯題檢視 → 重做錯題）。
 * 2. 多鄰國風格英／日文口說關卡（模擬 Web Speech API 即時辨識、假名切換、跳過與結算畫面）。
 */
export async function run({ page, origin }) {
  /* ── 1. OK JLPT 模擬檢定流程 ─────────────────────────────── */
  await page.goto(origin + '/ja/exam.html');
  await page.waitForSelector('[data-exam-start]');

  /* 切換松針薄荷主題（淺色）確認檢定頁可正常套用 */
  await page.evaluate(async () => {
    const { setAppearance } = await import('/assets/js/ui/appearance.js');
    setAppearance('theme', 'light');
    setAppearance('palette', 'mint');
  });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.palette), 'mint');

  /* 選精簡卷（20 題）＋ 不計時 → 開始模擬考 */
  await page.locator('[data-exam-preset="n5-full"]').click();
  await page.locator('[data-exam-size="short"]').click();
  await page.locator('[data-exam-timer="none"]').click();
  await page.locator('[data-exam-start]').click();

  await page.waitForSelector('.exam-question-card');
  assert.match(await page.locator('.exam-progress-text').textContent(), /已答 0 \/ 20/);

  /* 第 1 題作答並標記待檢查 */
  await page.locator('[data-exam-opt="0"]').click();
  await page.locator('[data-exam-flag]').click();
  assert.match(await page.locator('.exam-progress-text').textContent(), /已答 1 \/ 20/);

  /* 打開答題卡並跳到第 18 題（閱讀區） */
  await page.locator('[data-exam-toggle-sheet]').click();
  await page.waitForSelector('.exam-sheet-drawer');
  await page.locator('[data-exam-jump="17"]').click();
  await page.waitForSelector('.exam-passage');
  await page.locator('[data-exam-opt="1"]').click();

  /* 交卷確認 → 產出成績單 */
  await page.locator('[data-exam-ask-submit]').first().click();
  await page.waitForSelector('[data-exam-confirm-submit]');
  await page.locator('[data-exam-confirm-submit]').click();

  await page.waitForSelector('.exam-hero-card');
  assert.match(await page.locator('.exam-subjects-card').textContent(), /言語知識/);
  assert.match(await page.locator('.exam-subjects-card').textContent(), /閱讀/);
  assert.match(await page.locator('.exam-subjects-card').textContent(), /聽力[\s\S]*未測/);

  /* 逐題回顧切換「只看答錯」並進入錯題解析 */
  await page.locator('[data-exam-report-filter="wrong"]').click();
  await page.locator('[data-exam-go-review]').click();
  await page.waitForSelector('.exam-explain-card');
  assert.match(await page.locator('.exam-review-title').textContent(), /只看答錯/);
  assert.match(await page.locator('.exam-explain-title').textContent(), /考點解析/);

  /* 點下一道錯題與一鍵重做錯題 */
  await page.locator('[data-exam-review-next]').click();
  assert.match(await page.locator('.exam-review-title').textContent(), /只看答錯 · 2 \//);
  await page.locator('[data-exam-retry-wrong]').click();
  await page.waitForSelector('.exam-question-card');
  assert.match(await page.locator('.exam-paper-title').textContent(), /錯題重做/);

  /* ── 2. 多鄰國風格英文與日文口說關卡（純前端辨識） ─────────── */
  await page.addInitScript(() => {
    class FakeSpeechRecognition {
      constructor() {
        this.lang = 'en-US';
        this.interimResults = false;
        this.maxAlternatives = 1;
      }
      start() {
        const text = window.__fakeSpeechReply || '';
        setTimeout(() => {
          const item = Object.assign([{ transcript: text, confidence: 0.98 }], { isFinal: true });
          this.onresult?.({ resultIndex: 0, results: [item] });
          this.onend?.();
        }, 20);
      }
      stop() {}
      abort() {}
    }
    window.SpeechRecognition = FakeSpeechRecognition;
  });

  /* 英文口說：第 1 題說對過關，第 2～5 題跳過 → 進結算頁 */
  await page.goto(origin + '/en/speaking.html');
  await page.waitForSelector('[data-speak-start]');
  await page.locator('[data-speak-count="5"]').click();
  await page.locator('[data-speak-engine="browser"]').click();
  await page.locator('[data-speak-start]').click();
  await page.waitForSelector('.speak-target');

  const firstTarget = (await page.locator('.speak-target').textContent()).trim();
  await page.evaluate((reply) => { window.__fakeSpeechReply = reply; }, firstTarget);
  await page.locator('[data-speak-mic]').click();
  await page.waitForSelector('.speak-feedback');
  assert.match(await page.locator('.speak-feedback').textContent(), /過關 · 吻合度 100%/);
  assert.match(await page.locator('.speak-streak-pill').textContent(), /連過 1 題/);

  await page.locator('[data-speak-next]').click();
  for (let i = 0; i < 4; i += 1) {
    await page.locator('[data-speak-skip]').click();
  }
  await page.waitForSelector('.speak-retry-card');
  assert.match(await page.locator('.exam-hero-card').textContent(), /1[\s\S]*\/ 5 句過關/);
  assert.match(await page.locator('.exam-hero-card').textContent(), /跳過 4 句/);

  /* 日文口說：確認假名開關與假名讀音過關判定 */
  await page.goto(origin + '/ja/speaking.html');
  await page.waitForSelector('[data-speak-start]');
  await page.locator('[data-speak-count="5"]').click();
  await page.locator('[data-speak-engine="browser"]').click();
  await page.locator('[data-speak-start]').click();
  await page.waitForSelector('.speak-target');

  const jaReading = await page.locator('.speak-reading').count()
    ? (await page.locator('.speak-reading').textContent()).trim()
    : (await page.locator('.speak-target').textContent()).trim();
  await page.evaluate((reply) => { window.__fakeSpeechReply = reply; }, jaReading);
  await page.locator('[data-speak-mic]').click();
  await page.waitForSelector('.speak-feedback');
  assert.match(await page.locator('.speak-feedback').textContent(), /過關/);

  /* 還原外觀設定避免影響後續 */
  await page.evaluate(async () => {
    localStorage.removeItem('lang-learn.prefs.v1');
    localStorage.removeItem('lang-learn.jlpt-exam-history.v1');
    localStorage.removeItem('lang-learn.speaking.v1');
  });
}
