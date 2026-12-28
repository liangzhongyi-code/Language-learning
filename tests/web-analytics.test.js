/**
 * Cloudflare Web Analytics 動態掛載條件測試：
 * 驗證只在雲端正式站、非桌寵外殼、具合法十六進位 token 且非預渲染時掛載單一 beacon 腳本。
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const CLOUD_ORIGIN = 'https://lang-learn.example.workers.dev';
const VALID_TOKEN = '0123456789abcdef0123456789abcdef';

let installWebAnalytics;
const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');

before(async () => {
  /* nav.js 會靜態載入 appearance.js，需先提供最小 DOM 替身供模組初始化 */
  globalThis.document = { documentElement: { dataset: {} }, querySelector: () => null, addEventListener() {} };
  globalThis.window = {
    location: { origin: 'http://localhost:8787' },
    localStorage: { getItem: () => null, setItem() {} },
    addEventListener() {},
    dispatchEvent() {},
  };
  ({ installWebAnalytics } = await import('../assets/js/ui/nav.js'));
});

after(() => {
  if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
  else delete globalThis.document;
  if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
  else delete globalThis.window;
});

function createFakeDoc({ prerendering = false } = {}) {
  const appended = [];
  const listeners = new Map();
  const doc = {
    prerendering,
    head: {
      appendChild(node) {
        appended.push(node);
        return node;
      },
    },
    createElement(tag) {
      const attrs = new Map();
      return {
        tagName: tag.toUpperCase(),
        defer: false,
        src: '',
        attrs,
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
      };
    },
    querySelector(selector) {
      if (selector === 'script[data-cf-beacon]') {
        return appended.find((n) => n.tagName === 'SCRIPT' && n.attrs.has('data-cf-beacon')) ?? null;
      }
      return null;
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    activatePrerender() {
      doc.prerendering = false;
      const fn = listeners.get('prerenderingchange');
      listeners.delete('prerenderingchange');
      fn?.();
    },
    appended,
  };
  return doc;
}

test('雲端正式站且具合法 token 時動態插入單一 Cloudflare Web Analytics beacon，重複呼叫不重複掛載', () => {
  const doc = createFakeDoc();
  const win = { location: { origin: CLOUD_ORIGIN } };
  const config = { siteOrigin: CLOUD_ORIGIN, legacyOrigins: [], newSiteUrl: '', webAnalyticsToken: VALID_TOKEN };

  assert.equal(installWebAnalytics({ doc, win, config }), true);
  assert.equal(doc.appended.length, 1);
  const script = doc.appended[0];
  assert.equal(script.defer, true);
  assert.equal(script.src, 'https://static.cloudflareinsights.com/beacon.min.js');
  assert.deepEqual(JSON.parse(script.getAttribute('data-cf-beacon')), { token: VALID_TOKEN });

  /* 重複呼叫不會插入第二支腳本 */
  assert.equal(installWebAnalytics({ doc, win, config }), true);
  assert.equal(doc.appended.length, 1);
});

test('留空、非法 token、非雲端站或桌寵外殼皆完全不掛載統計腳本', () => {
  const baseConfig = { siteOrigin: CLOUD_ORIGIN, legacyOrigins: ['https://old.example.github.io'], newSiteUrl: '', webAnalyticsToken: VALID_TOKEN };

  for (const badToken of ['', '   ', 'short123', 'not-hex-token-zzzzzzzzzzzzzzzz', '"><script>alert(1)</script>']) {
    const doc = createFakeDoc();
    assert.equal(
      installWebAnalytics({ doc, win: { location: { origin: CLOUD_ORIGIN } }, config: { ...baseConfig, webAnalyticsToken: badToken } }),
      false,
      `非法 token 不應掛載：${badToken}`,
    );
    assert.equal(doc.appended.length, 0);
  }

  for (const origin of ['http://localhost:8787', 'https://old.example.github.io', 'tauri://localhost', '']) {
    const doc = createFakeDoc();
    assert.equal(
      installWebAnalytics({ doc, win: { location: { origin } }, config: baseConfig }),
      false,
      `非雲端站不應掛載：${origin}`,
    );
    assert.equal(doc.appended.length, 0);
  }

  const widgetDoc = createFakeDoc();
  assert.equal(
    installWebAnalytics({ doc: widgetDoc, win: { location: { origin: CLOUD_ORIGIN }, __LANG_LEARN_WIDGET__: {} }, config: baseConfig }),
    false,
    '桌寵外殼內不應掛載網站流量統計',
  );
  assert.equal(widgetDoc.appended.length, 0);
});

test('Speculation Rules 預渲染期間延後至 prerenderingchange 才掛載統計腳本', () => {
  const doc = createFakeDoc({ prerendering: true });
  const win = { location: { origin: CLOUD_ORIGIN } };
  const config = { siteOrigin: CLOUD_ORIGIN, legacyOrigins: [], newSiteUrl: '', webAnalyticsToken: VALID_TOKEN };

  assert.equal(installWebAnalytics({ doc, win, config }), true);
  assert.equal(doc.appended.length, 0, '預渲染中不可先送出 pageview');

  doc.activatePrerender();
  assert.equal(doc.appended.length, 1, '頁面正式啟用後才注入 beacon');
});
