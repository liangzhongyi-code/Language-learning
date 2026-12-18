import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { PALETTES, BACKGROUNDS, STYLES, normalizeAppearance } from '../assets/js/core/appearance.js';
import { FREQUENCY_PRESETS, normalizeQuizFrequency, frequencySummary } from '../assets/js/core/quiz-frequency.js';

/**
 * 執行真實 prefs 與外觀模組，僅用小型 DOM／儲存替身測跨模組事件。
 * 版面、原生 details 與鍵盤行為另外在瀏覽器驗證。
 */
function harness(initial = {}, fail = false, navEntry = null, { mode = 'off', anchors = [] } = {}) {
  let blocked = fail;
  const key = 'lang-learn.prefs.v1';
  const values = new Map([[key, JSON.stringify(initial)]]);
  const listeners = new Map();
  const docListeners = new Map();
  const controls = [
    ...['dark', 'light'].map((value) => ({ type: 'radio', value, dataset: { appearance: 'theme' } })),
    ...PALETTES.map(({ value }) => ({ type: 'radio', value, dataset: { appearance: 'palette' } })),
    ...BACKGROUNDS.map(({ value }) => ({ type: 'radio', value, dataset: { appearance: 'background' } })),
    ...STYLES.map(({ value }) => ({ type: 'radio', value, dataset: { appearance: 'style' } })),
    { type: 'checkbox', dataset: { appearance: 'reducedEffects' } },
  ];
  const status = { textContent: '' };
  const systemNote = { hidden: true };
  const paletteOverrideNote = { hidden: true };
  const panelListeners = new Map();
  const content = { top: 181, getBoundingClientRect() { return { top: this.top }; }, style: { setProperty(name, value) { this[name] = value; } } };
  const panel = {
    open: false,
    prepend() {},
    querySelectorAll: (selector) => selector === '[data-appearance]' ? controls : [],
    querySelector: (selector) => selector === '.appearance-panel' ? content
      : selector === '[data-appearance-status]' ? status
      : selector === '[data-system-effects]' ? systemNote
      : selector === '[data-palette-override-note]' ? paletteOverrideNote
      : { addEventListener() {}, focus() {} },
    addEventListener(type, callback) { panelListeners.set(type, callback); },
  };
  const body = { dataset: { lang: 'ja', page: 'home' }, html: '', insertAdjacentHTML(position, html) { this.html += html; } };
  const document = {
    body,
    documentElement: { dataset: {} },
    createElement: () => ({ dataset: {}, textContent: '' }),
    querySelector: () => panel,
    querySelectorAll: (selector) => selector === 'a[href]' ? anchors : [],
    addEventListener(type, callback) { docListeners.set(type, [...(docListeners.get(type) || []), callback]); },
  };
  const media = { matches: true, addEventListener(type, callback) { this.change = callback; } };
  const window = {
    innerHeight: 568,
    location: { origin: 'https://local.example.test' },
    localStorage: {
      getItem: (name) => values.get(name) ?? null,
      setItem(name, value) { if (blocked) throw new Error('quota'); values.set(name, value); },
    },
    matchMedia: () => media,
    addEventListener(type, callback) { listeners.set(type, [...(listeners.get(type) || []), callback]); },
    dispatchEvent(event) { for (const fn of listeners.get(event.type) || []) fn(event); },
  };
  const strip = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/^import .+;\r?\n/gm, '').replace(/\bexport /g, '');
  const code = strip('../assets/js/ui/prefs.js') + '\n' + strip('../assets/js/ui/appearance.js') + '\n' + strip('../assets/js/ui/nav.js');
  /* 搬家提示另有瀏覽器套件 cloud-gate；這裡只記錄導覽列有沒有用正確的位置與相對前綴呼叫它 */
  const banners = [];
  const renderLegacyBanner = (anchor, base) => { banners.push({ anchor, base }); return null; };
  const api = vm.runInNewContext(code + '\n({setAppearance, setQuizFrequency, bindAppearance, renderNav, renderRootNav, canonicalCloudHref});',
    { window, document, Event, PALETTES, BACKGROUNDS, STYLES, normalizeAppearance, FREQUENCY_PRESETS, normalizeQuizFrequency, frequencySummary, renderLegacyBanner, cloudMode: () => mode, CLOUD_CONFIG: {} },
    { importModuleDynamically: async () => ({ mountCloudView() {} }) });
  if (navEntry) api[navEntry]();
  else api.bindAppearance();
  return { ...api, banners, docListeners, values, key, window, document, controls, status, systemNote, paletteOverrideNote, media, panel, content, change: (input) => panelListeners.get('change')({ target: input }), toggle: () => panelListeners.get('toggle')(), allowStorage() { blocked = false; } };
}

test('根頁與語言內頁只有外觀入口，且可直接切換並保存深淺模式與測試中風格', () => {
  for (const navEntry of ['renderNav', 'renderRootNav']) {
    const h = harness({}, false, navEntry);
    assert.equal((h.document.body.html.match(/data-appearance-panel/g) || []).length, 1);
    assert.doesNotMatch(h.document.body.html, /data-theme-toggle/);
    assert.match(h.document.body.html, /value="notebook"[\s\S]*日系筆記<span class="appearance-tag">測試中<\/span>/);
    assert.match(h.document.body.html, /value="classroom"[\s\S]*日系教室<span class="appearance-tag">同步配色<\/span>/);
    assert.equal(h.document.documentElement.dataset.style, 'modern');
    assert.equal(h.paletteOverrideNote.hidden, true);
    for (const theme of ['light', 'dark']) {
      h.change(h.controls.find((c) => c.dataset.appearance === 'theme' && c.value === theme));
      assert.equal(h.document.documentElement.dataset.theme, theme);
      assert.equal(JSON.parse(h.values.get(h.key)).theme, theme);
      assert.equal(h.controls.find((c) => c.value === theme).checked, true);
    }
    h.change(h.controls.find((c) => c.dataset.appearance === 'style' && c.value === 'notebook'));
    assert.equal(h.document.documentElement.dataset.style, 'notebook');
    assert.equal(JSON.parse(h.values.get(h.key)).style, 'notebook');
    assert.equal(h.paletteOverrideNote.hidden, true);
    h.change(h.controls.find((c) => c.dataset.appearance === 'style' && c.value === 'classroom'));
    assert.equal(h.document.documentElement.dataset.style, 'classroom');
    assert.equal(JSON.parse(h.values.get(h.key)).style, 'classroom');
    assert.equal(h.paletteOverrideNote.hidden, false);
  }
});

test('H06 兩種導覽列都在導覽列後接上搬家提示，站內連結用本頁的相對前綴', () => {
  for (const [navEntry, base] of [['renderNav', '../'], ['renderRootNav', './']]) {
    const h = harness({}, false, navEntry);
    assert.deepEqual(h.banners.map((call) => call.base), [base], navEntry);
    assert.equal(h.banners[0].anchor, h.panel, `${navEntry} 應以導覽列（.topbar）為插入位置`);
  }
});

test('外觀設定寫入同一份 prefs，且保留漢字與學習設定', () => {
  const h = harness({ kanjiMode: 'kana', grammarLines: false });
  h.setAppearance('palette', 'mint');
  h.setAppearance('background', 'dust');
  h.setAppearance('style', 'editorial');
  h.setAppearance('theme', 'light');
  const prefs = JSON.parse(h.values.get(h.key));
  assert.equal(prefs.kanjiMode, 'kana');
  assert.equal(prefs.grammarLines, false);
  assert.equal(prefs.palette, 'mint');
  assert.equal(prefs.background, 'dust');
  assert.equal(prefs.style, 'editorial');
  assert.equal(h.document.documentElement.dataset.style, 'editorial');
  assert.equal(h.document.documentElement.dataset.theme, 'light');
  assert.equal(h.controls.find((c) => c.value === 'mint').checked, true);
  assert.equal(h.controls.find((c) => c.value === 'editorial').checked, true);
  assert.match(h.status.textContent, /已套用並儲存/);
});

test('儲存被拒絕後連續更換外觀仍保留本頁狀態，並明確提醒', () => {
  const h = harness({}, true);
  h.setAppearance('palette', 'violet');
  h.setAppearance('background', 'dust');
  h.setAppearance('theme', 'light');
  assert.equal(h.document.documentElement.dataset.palette, 'violet');
  assert.equal(h.document.documentElement.dataset.background, 'dust');
  assert.equal(h.document.documentElement.dataset.theme, 'light');
  assert.match(h.status.textContent, /無法保存/);
  h.setAppearance('theme', 'dark');
  assert.match(h.status.textContent, /無法保存/, '切回預設值不代表寫入成功');
  h.allowStorage();
  h.setAppearance('reducedEffects', true);
  const saved = JSON.parse(h.values.get(h.key));
  assert.equal(saved.palette, 'violet', '恢復儲存時先前未存成功的配色也要保存');
  assert.equal(saved.background, 'dust');
});

test('備份匯入與其他分頁變更會同步根節點和已展開面板', () => {
  const h = harness({ palette: 'mint', background: 'dust' });
  h.values.set(h.key, JSON.stringify({ theme: 'light' }));
  h.window.dispatchEvent(new Event('lang-learn:prefs-imported'));
  assert.equal(h.document.documentElement.dataset.palette, 'classic');
  assert.equal(h.document.documentElement.dataset.background, 'aurora');
  assert.equal(h.controls.find((c) => c.value === 'light').checked, true);
  h.values.set(h.key, JSON.stringify({ palette: 'mono', reducedEffects: true }));
  h.window.dispatchEvent({ type: 'storage', key: h.key });
  assert.equal(h.document.documentElement.dataset.palette, 'mono');
  assert.equal(h.controls.find((c) => c.type === 'checkbox').checked, true);
});

test('系統減少動態提示隨系統變更，且不冒充使用者已勾選', () => {
  const h = harness();
  assert.equal(h.systemNote.hidden, false);
  assert.equal(h.controls.find((c) => c.type === 'checkbox').checked, false);
  h.media.matches = false;
  h.media.change();
  assert.equal(h.systemNote.hidden, true);
});

test('外觀面板依實際導覽高度與視窗大小保留底部空間', () => {
  const h = harness();
  h.panel.open = true;
  h.toggle();
  assert.equal(h.content.style['--appearance-room'], '371px');
  h.window.innerHeight = 400;
  h.window.dispatchEvent({ type: 'resize' });
  assert.equal(h.content.style['--appearance-room'], '203px');
  h.window.innerHeight = 100;
  h.window.dispatchEvent({ type: 'resize' });
  assert.equal(h.content.style['--appearance-room'], '0px');
});

test('canonicalCloudHref 僅轉寫站內相對 .html 並保留 query 與 hash', () => {
  const { canonicalCloudHref } = harness();
  assert.equal(canonicalCloudHref('index.html'), './');
  assert.equal(canonicalCloudHref('./index.html'), './');
  assert.equal(canonicalCloudHref('../index.html'), '../');
  assert.equal(canonicalCloudHref('./ja/index.html'), './ja/');
  assert.equal(canonicalCloudHref('./kanji.html'), './kanji');
  assert.equal(canonicalCloudHref('./quiz.html?source=kana'), './quiz?source=kana');
  assert.equal(canonicalCloudHref('./grammar.html#points'), './grammar#points');
  assert.equal(canonicalCloudHref('../help.html?from=nav#sync'), '../help?from=nav#sync');
  assert.equal(canonicalCloudHref('https://example.com/a.html'), 'https://example.com/a.html');
  assert.equal(canonicalCloudHref('#section'), '#section');
  assert.equal(canonicalCloudHref('mailto:test@example.com'), 'mailto:test@example.com');
});

test('cloud 站導覽列與頁內連結移除 .html 避免 307；非 cloud 站保留 .html', () => {
  const makeAnchor = (href) => ({
    href,
    getAttribute: (name) => (name === 'href' ? href : null),
    setAttribute(name, value) { if (name === 'href') { href = value; this.href = value; } },
  });
  const cloudAnchors = [makeAnchor('./daily.html'), makeAnchor('./quiz.html?source=kana'), makeAnchor('https://example.com/x.html')];
  const cloudNav = harness({}, false, 'renderNav', { mode: 'cloud', anchors: cloudAnchors });
  assert.match(cloudNav.document.body.html, /href="\.\.\/"/);
  assert.match(cloudNav.document.body.html, /href="\.\/kanji"/);
  assert.match(cloudNav.document.body.html, /href="\.\.\/help"/);
  assert.doesNotMatch(cloudNav.document.body.html, /\.html/);
  assert.deepEqual(cloudAnchors.map((a) => a.href), ['./daily', './quiz?source=kana', 'https://example.com/x.html']);

  const dynamicAnchor = makeAnchor('./reading.html#sec');
  const clickHandlers = cloudNav.docListeners.get('click') || [];
  assert.ok(clickHandlers.length >= 1);
  for (const fn of clickHandlers) fn({ target: { closest: () => dynamicAnchor } });
  assert.equal(dynamicAnchor.href, './reading#sec');

  const cloudRoot = harness({}, false, 'renderRootNav', { mode: 'cloud' });
  assert.match(cloudRoot.document.body.html, /href="\.\/ja\/"/);
  assert.match(cloudRoot.document.body.html, /href="\.\/en\/"/);
  assert.match(cloudRoot.document.body.html, /href="\.\/help"/);
  assert.doesNotMatch(cloudRoot.document.body.html, /\.html/);

  const localNav = harness({}, false, 'renderNav', { mode: 'off' });
  assert.match(localNav.document.body.html, /href="\.\/kanji\.html"/);
  assert.match(localNav.document.body.html, /href="\.\.\/index\.html"/);
});

test('設定面板可調整自由測驗出題頻率預設模式與進階倍率並保存到 prefs', () => {
  const panel = harness({}, false, 'renderNav');
  assert.match(panel.document.body.html, /主題風格（4 款）/);
  for (const value of ['classic', 'mono', 'violet', 'mint']) {
    assert.match(panel.document.body.html, new RegExp(`data-appearance="palette" value="${value}"`));
    panel.setAppearance('palette', value);
    assert.equal(JSON.parse(panel.values.get(panel.key)).palette, value);
  }
  assert.doesNotMatch(panel.document.body.html, /<span class="appearance-tag">Beta<\/span>/);
  assert.match(panel.document.body.html, /class="freq-preset-grid"/);
  assert.doesNotMatch(panel.document.body.html, /appearance-modes freq-presets/);
  const h = harness({}, false, 'renderNav');
  assert.match(h.document.body.html, /data-freq-preset/);
  assert.match(h.document.body.html, /data-freq-range="weak"/);
  assert.match(h.document.body.html, /data-freq-range="mastered"/);

  h.setQuizFrequency({ quizFreqPreset: 'weak' });
  let saved = JSON.parse(h.values.get(h.key));
  assert.equal(saved.quizFreqPreset, 'weak');
  assert.equal(saved.quizWeakWeight, '4.5');
  assert.equal(saved.quizMasteredWeight, '0.3');

  h.setQuizFrequency({ quizWeakWeight: '3.5' });
  saved = JSON.parse(h.values.get(h.key));
  assert.equal(saved.quizFreqPreset, 'custom');
  assert.equal(saved.quizWeakWeight, '3.5');
  assert.equal(saved.quizMasteredWeight, '0.3');

  h.setQuizFrequency({ quizFreqPreset: 'random' });
  saved = JSON.parse(h.values.get(h.key));
  assert.equal(saved.quizFreqPreset, 'random');
  assert.equal(saved.quizWeakWeight, '1');
  assert.equal(saved.quizMasteredWeight, '1');
});
