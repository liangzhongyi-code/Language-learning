/**
 * 共用單排日系教室導覽列。
 *
 * 每個 HTML 不重複手抄導覽結構，一律由這裡在執行期注入。
 * 頁面只要在 <body> 上標好 data-lang 與 data-page 即可。
 * 頂部核心保留 6 個主要頁籤，其餘進階工具收斂至「更多 ▾」下拉選單，
 * 讓導覽列維持單排清爽。
 */

import { appearanceHtml, bindAppearance } from './appearance.js';
import { CLOUD_CONFIG } from '../config/cloud.js';
import { cloudMode } from '../core/cloud-origin.js';
import { renderLegacyBanner } from './legacy-banner.js';

function addCloudAccount(root) {
  if (cloudMode(window.location.origin, CLOUD_CONFIG) !== 'cloud') return;
  const mount = () => {
    const host = document.createElement('div');
    host.dataset.cloudAccount = '';
    document.querySelector('.topbar-right')?.prepend(host);
    void import('./cloud-view.js').then(({ mountCloudView }) => mountCloudView(host, { root }))
      .catch(() => { host.textContent = '雲端暫時無法使用；仍可在本機學習。'; });
  };
  if (document.prerendering) {
    document.addEventListener('prerenderingchange', mount, { once: true });
  } else {
    mount();
  }
}

/**
 * 在 Windows 桌寵外殼內展開為完整網站時，於導覽列右側提供「縮回角落」按鈕。
 * 一般瀏覽器中 window.__LANG_LEARN_WIDGET__ 不存在，此函式直接返回。
 */
function addDesktopReturnButton(jaPrefix) {
  const host = typeof window !== 'undefined' ? window.__LANG_LEARN_WIDGET__ : null;
  if (!host || typeof host.invoke !== 'function') return;
  const right = document.querySelector?.('.topbar-right');
  if (!right) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'widget-return-btn';
  btn.textContent = '↙ 縮回角落';
  btn.title = '切回角落迷你學習視窗';
  btn.addEventListener('click', async () => {
    try {
      await host.invoke('widget_set_mode', { mode: 'mini' });
    } catch {
      /* 忽略外殼模式切換錯誤，仍導回迷你頁 */
    }
    window.location.href = pageHref(jaPrefix, 'widget.html', isCloudSite());
  });
  right.prepend(btn);
}

/**
 * 將站內相對 .html 連結轉成 Cloudflare Workers（auto-trailing-slash）的正式路徑，
 * 避免每次切頁多一次 307 網路往返。僅在 cloud 站啟用；GitHub Pages 與本機維持 .html。
 */
export function canonicalCloudHref(href) {
  if (typeof href !== 'string' || !href) return href;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return href;
  const hashAt = href.indexOf('#');
  const withoutHash = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const hash = hashAt >= 0 ? href.slice(hashAt) : '';
  const queryAt = withoutHash.indexOf('?');
  const path = queryAt >= 0 ? withoutHash.slice(0, queryAt) : withoutHash;
  const query = queryAt >= 0 ? withoutHash.slice(queryAt) : '';
  let clean = path;
  if (clean === 'index.html') clean = './';
  else if (clean.endsWith('/index.html')) clean = clean.slice(0, -'index.html'.length);
  else if (clean.endsWith('.html')) clean = clean.slice(0, -'.html'.length);
  return clean + query + hash;
}

const isCloudSite = () => cloudMode(window.location.origin, CLOUD_CONFIG) === 'cloud';

const CF_WEB_ANALYTICS_BEACON = 'https://static.cloudflareinsights.com/beacon.min.js';
const CF_WEB_ANALYTICS_TOKEN_RE = /^[a-f0-9]{16,64}$/i;

/**
 * 僅在雲端正式站、非桌寵外殼且已填入合法 token 時，動態掛載 Cloudflare Web Analytics 無 Cookie 統計腳本。
 * 頁面處於 Speculation Rules 預渲染期間時會延後至正式啟用後才注入，避免虛增瀏覽次數。
 */
export function installWebAnalytics({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  config = CLOUD_CONFIG,
} = {}) {
  if (!doc || !win) return false;
  if (cloudMode(win.location?.origin, config) !== 'cloud') return false;
  if (win.__LANG_LEARN_WIDGET__) return false;
  const token = typeof config?.webAnalyticsToken === 'string' ? config.webAnalyticsToken.trim() : '';
  if (!CF_WEB_ANALYTICS_TOKEN_RE.test(token)) return false;
  const mount = () => {
    if (doc.querySelector?.('script[data-cf-beacon]')) return;
    const script = doc.createElement('script');
    script.defer = true;
    script.src = CF_WEB_ANALYTICS_BEACON;
    script.setAttribute('data-cf-beacon', JSON.stringify({ token }));
    (doc.head || doc.body || doc.documentElement)?.appendChild(script);
  };
  if (doc.prerendering) {
    doc.addEventListener?.('prerenderingchange', mount, { once: true });
  } else {
    mount();
  }
  return true;
}

function pageHref(prefix, file, cloud) {
  const raw = `${prefix}${file}`;
  return cloud ? canonicalCloudHref(raw) : raw;
}

function rewriteAnchor(anchor) {
  const raw = anchor?.getAttribute?.('href');
  if (!raw) return;
  const next = canonicalCloudHref(raw);
  if (next !== raw) anchor.setAttribute('href', next);
}

/**
 * 在 cloud 站把頁內既有與動態產生的 .html 連結一併轉為無 307 路徑。
 */
function normalizeCloudLinks() {
  if (!isCloudSite() || !document.querySelectorAll) return;
  document.querySelectorAll('a[href]').forEach(rewriteAnchor);
  if (document.documentElement?.dataset?.cloudLinksBound) return;
  if (document.documentElement?.dataset) document.documentElement.dataset.cloudLinksBound = '1';
  const handle = (event) => {
    const anchor = event.target?.closest?.('a[href]');
    if (anchor) rewriteAnchor(anchor);
  };
  document.addEventListener('pointerover', handle, { passive: true });
  document.addEventListener('focusin', handle, { passive: true });
  document.addEventListener('click', handle, true);
}

/**
 * 啟用瀏覽器原生 Speculation Rules（Chromium 支援，其餘瀏覽器安全忽略）：
 * 1. 核心導覽分頁（.tabs a）與大廳路線卡（.line-card）以 immediate 立刻在背景預抓 HTML，
 *    無論桌機冷點擊或手機觸控都能省下一次完整網路往返（僅 2～5 個 2–4 KB HTML）。
 * 2. 其餘站內連結在游標停留或按下時預抓（moderate），不預先浪費流量。
 * 3. 各語言常用頁面於游標停留或按下時預渲染（prerender），達成近零延遲切頁。
 */
function installSpeculationRules() {
  if (typeof HTMLScriptElement === 'undefined' || !HTMLScriptElement.supports?.('speculationrules')) return;
  if (typeof navigator !== 'undefined' && navigator.connection?.saveData) return;
  if (!document.head || document.head.querySelector('script[type="speculationrules"]')) return;
  const script = document.createElement('script');
  script.type = 'speculationrules';
  script.textContent = JSON.stringify({
    prefetch: [
      {
        where: {
          and: [
            { selector_matches: '.tabs > a[href], .line-card[href]' },
            { not: { selector_matches: '[aria-current="page"]' } },
            { not: { href_matches: '/api/*' } },
            { not: { href_matches: '/admin*' } },
          ],
        },
        eagerness: 'immediate',
      },
      {
        where: {
          and: [
            { href_matches: '/*' },
            { not: { href_matches: '/api/*' } },
            { not: { href_matches: '/admin*' } },
          ],
        },
        eagerness: 'moderate',
      },
    ],
    prerender: [{
      where: {
        and: [
          {
            or: [
              { href_matches: '/ja/' },
              { href_matches: '/ja/kana*' },
              { href_matches: '/ja/kanji*' },
              { href_matches: '/ja/vocabulary*' },
              { href_matches: '/ja/grammar*' },
              { href_matches: '/ja/reading*' },
              { href_matches: '/ja/videos*' },
              { href_matches: '/ja/guide*' },
              { href_matches: '/ja/quiz*' },
              { href_matches: '/ja/history*' },
              { href_matches: '/ja/speaking*' },
              { href_matches: '/ja/exam*' },
              { href_matches: '/ja/practice*' },
              { href_matches: '/ja/daily*' },
              { href_matches: '/ja/library*' },
              { href_matches: '/en/' },
              { href_matches: '/en/alphabet*' },
              { href_matches: '/en/vocabulary*' },
              { href_matches: '/en/grammar*' },
              { href_matches: '/en/quiz*' },
              { href_matches: '/en/history*' },
              { href_matches: '/en/speaking*' },
              { href_matches: '/en/practice*' },
              { href_matches: '/en/daily*' },
              { href_matches: '/en/library*' },
              { href_matches: '/help*' },
              { href_matches: '/privacy*' },
            ],
          },
          { not: { selector_matches: '[aria-current="page"]' } },
        ],
      },
      eagerness: 'moderate',
    }],
  });
  document.head.appendChild(script);
}

/**
 * 僅在雲端正式站、頁面完成載入且閒置後，低優先權溫熱全站其餘版型 CSS 與核心分頁腳本進瀏覽器 HTTP 快取，
 * 避免使用者首次點擊其他分頁時還得等待第二次網路往返下載 layout-*.css 與 *-view.js。
 * 同一分頁生命週期只溫熱一次，且在省流量模式或背景預渲染狀態下略過。
 */
function warmCoreAssets(prefix) {
  if (!isCloudSite() || typeof fetch !== 'function' || document.prerendering) return;
  if (typeof navigator !== 'undefined' && navigator.connection?.saveData) return;
  const WARM_KEY = 'lang-learn.warmed.v1';
  try {
    if (window.sessionStorage?.getItem(WARM_KEY) === '1') return;
  } catch {
    /* 無痕或停用 storage 時退回記憶體旗標 */
  }
  const run = () => {
    try { window.sessionStorage?.setItem(WARM_KEY, '1'); } catch { /* 略過 */ }
    const loaded = new Set(
      [...document.querySelectorAll('link[rel="stylesheet"], link[rel="modulepreload"]')]
        .map((el) => { try { return new URL(el.href, document.baseURI).pathname; } catch { return ''; } })
        .filter(Boolean),
    );
    const targets = [
      'assets/css/layout-home.css',
      'assets/css/layout-phonetics.css',
      'assets/css/layout-catalog.css',
      'assets/css/layout-quiz.css',
      'assets/css/layout-progress.css',
      'assets/css/layout-video.css',
      'assets/js/data/catalog.js',
      'assets/js/ui/speech.js',
      'assets/js/ui/kana-view.js',
      'assets/js/ui/kana-chart.js',
      'assets/js/ui/vocab-view.js',
      'assets/js/ui/grammar-view.js',
      'assets/js/ui/quiz-view.js',
      'assets/js/ui/history-view.js',
      'assets/js/ui/stats-view.js',
      'assets/js/ui/today-card.js',
    ];
    for (const rel of targets) {
      let url;
      try {
        url = new URL(`${prefix}${rel}`, document.baseURI);
      } catch {
        continue;
      }
      if (loaded.has(url.pathname)) continue;
      void fetch(url.href, { priority: 'low', credentials: 'same-origin' }).catch(() => {});
    }
  };
  const schedule = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 1500 });
    } else {
      window.setTimeout(run, 400);
    }
  };
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule, { once: true });
}

/**
 * 每個語言的頁面清單。core: true 顯示於單排頂部導覽列；其餘收斂至「更多 ▾」。
 * key 相同者互為對方語言的同功能頁。
 */
const PAGES = {
  en: [
    { key: 'home', file: 'index.html', label: '首頁', core: true },
    { key: 'pron', file: 'alphabet.html', label: '字母發音', core: true },
    { key: 'vocab', file: 'vocabulary.html', label: '單字', core: true },
    { key: 'grammar', file: 'grammar.html', label: '文法', core: true },
    { key: 'quiz', file: 'quiz.html', label: '測驗', core: true },
    { key: 'history', file: 'history.html', label: '歷程', core: true },
    { key: 'daily', file: 'daily.html', label: '今日學習', note: '每日清單' },
    { key: 'practice', file: 'practice.html', label: '拼寫與聽力', note: '實戰輸入' },
    { key: 'speaking', file: 'speaking.html', label: '口說關卡', note: '開口比對' },
    { key: 'library', file: 'library.html', label: '單字簿', note: '收藏筆記' },
  ],
  ja: [
    { key: 'home', file: 'index.html', label: '首頁', core: true },
    { key: 'pron', file: 'kana.html', label: '五十音', core: true },
    { key: 'vocab', file: 'vocabulary.html', label: '單字', core: true },
    { key: 'grammar', file: 'grammar.html', label: '文法', core: true },
    { key: 'quiz', file: 'quiz.html', label: '測驗', core: true },
    { key: 'history', file: 'history.html', label: '歷程', core: true },
    { key: 'daily', file: 'daily.html', label: '今日學習', note: '每日清單' },
    { key: 'guide', file: 'guide.html', label: '入門手冊', note: '三套文字' },
    { key: 'kanji', file: 'kanji.html', label: '漢字表', note: 'N5 常用' },
    { key: 'reading', file: 'reading.html', label: '閱讀短文', note: '逐句跟讀' },
    { key: 'videos', file: 'videos.html', label: '影片歌詞', note: '循環跟讀' },
    { key: 'exam', file: 'exam.html', label: 'JLPT 模擬檢定', note: '180 分制' },
    { key: 'practice', file: 'practice.html', label: '假名輸入與聽寫', note: '實戰輸入' },
    { key: 'speaking', file: 'speaking.html', label: '日文口說關卡', note: '開口比對' },
    { key: 'library', file: 'library.html', label: '單字簿', note: '收藏筆記' },
    { key: 'widget', file: 'widget.html', label: '角落迷你模式', note: '桌寵小卡' },
  ],
};

const LANG_LABEL = { en: '英文', ja: '日文' };
const ROOM_TITLE = { en: '英文教室', ja: '日文教室' };

/**
 * HTML 逸出，避免資料裡的角括號破壞結構
 */
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * 綁定「更多 ▾」下拉選單的點擊外側收合與 Escape 鍵關閉
 */
function clampPopoverInViewport(el) {
  if (!el) return;
  el.style.setProperty('--popover-shift-x', '0px');
  const rect = el.getBoundingClientRect();
  let shiftX = 0;
  if (rect.left < 12) shiftX = 12 - rect.left;
  else if (rect.right > window.innerWidth - 12) shiftX = (window.innerWidth - 12) - rect.right;
  if (shiftX !== 0) el.style.setProperty('--popover-shift-x', `${Math.round(shiftX)}px`);
}

function bindNavMore() {
  const more = document.querySelector?.('.nav-more');
  if (!more) return;
  const menu = more.querySelector?.('.nav-more-menu');
  const fit = () => { if (more.open) clampPopoverInViewport(menu); };
  more.addEventListener?.('toggle', fit);
  window.addEventListener?.('resize', fit);
  document.addEventListener?.('click', (event) => {
    if (more.open && !more.contains(event.target)) more.open = false;
  });
  more.addEventListener?.('keydown', (event) => {
    if (event.key === 'Escape' && more.open) {
      event.preventDefault();
      more.open = false;
      more.querySelector('summary')?.focus();
    }
  });
}

/**
 * 注入語言子頁單排導覽列。
 * 全站一律相對路徑，才能部署在 GitHub Pages 的子路徑底下。
 */
export function renderNav() {
  const { lang, page } = document.body.dataset;
  if (!lang || !PAGES[lang]) return;

  const cloud = isCloudSite();
  const other = lang === 'en' ? 'ja' : 'en';
  const otherPage = PAGES[other].find((p) => p.key === page) || PAGES[other][0];

  const corePages = PAGES[lang].filter((p) => p.core);
  const morePages = PAGES[lang].filter((p) => !p.core);
  const inMore = morePages.some((p) => p.key === page);

  const coreTabs = corePages
    .map((p) => {
      const current = p.key === page ? ' aria-current="page"' : '';
      return `<a href="${pageHref('./', p.file, cloud)}"${current}>${esc(p.label)}</a>`;
    })
    .join('');

  const moreLinks = morePages
    .map((p) => {
      const current = p.key === page ? ' aria-current="page"' : '';
      return `<a href="${pageHref('./', p.file, cloud)}"${current}>${esc(p.label)}<span>${esc(p.note || '')}</span></a>`;
    })
    .join('');

  const moreHtml = morePages.length
    ? `<details class="nav-more"><summary${inMore ? ' class="is-active"' : ''}>更多 ▾</summary><div class="nav-more-menu">${moreLinks}</div></details>`
    : '';

  const html = `
    <header class="topbar">
      <div class="topbar-in">
        <div class="topbar-left">
          <a class="pill-btn nav-lobby-btn" href="${pageHref('../', 'index.html', cloud)}">← 大廳</a>
          <a class="home" href="${pageHref('./', 'index.html', cloud)}"><img class="brand-logo" src="../assets/icons/favicon.svg" alt="" width="28" height="28" aria-hidden="true"><span>${esc(ROOM_TITLE[lang])}</span></a>
        </div>
        <nav class="tabs" aria-label="${esc(LANG_LABEL[lang])}學習項目">${coreTabs}${moreHtml}</nav>
        <div class="topbar-right">
          ${appearanceHtml()}
          <a class="lang-switch" href="${pageHref(`../${other}/`, otherPage.file, cloud)}"
             title="切換到${esc(LANG_LABEL[other])}的同一個功能">切換${esc(LANG_LABEL[other])}</a>
          <a class="help-link" href="${pageHref('../', 'help.html', cloud)}">教學</a>
        </div>
      </div>
    </header>`;

  document.body.insertAdjacentHTML('afterbegin', html);
  renderLegacyBanner(document.querySelector('.topbar'), '../');
  bindAppearance();
  bindNavMore();
  addCloudAccount('../');
  addDesktopReturnButton(lang === 'ja' ? './' : '../ja/');
  normalizeCloudLinks();
  installSpeculationRules();
  warmCoreAssets('../');
  installWebAnalytics();
}

/**
 * 根目錄頁面（index.html / help.html / privacy.html / report.html / admin.html）用的簡化導覽列
 */
export function renderRootNav(currentKey, { account = true } = {}) {
  const cloud = isCloudSite();
  const html = `
    <header class="topbar">
      <div class="topbar-in">
        <div class="topbar-left">
          <a class="home" href="${pageHref('./', 'index.html', cloud)}"><img class="brand-logo" src="./assets/icons/favicon.svg" alt="" width="28" height="28" aria-hidden="true"><span>語言學習</span></a>
        </div>
        <nav class="tabs" aria-label="語言教室">
          <a href="${pageHref('./ja/', 'index.html', cloud)}">日文教室</a>
          <a href="${pageHref('./en/', 'index.html', cloud)}">英文教室</a>
        </nav>
        <div class="topbar-right">
          ${appearanceHtml()}
          <a class="help-link" href="${pageHref('./', 'help.html', cloud)}"
             ${currentKey === 'help' ? 'aria-current="page"' : ''}>使用教學</a>
        </div>
      </div>
    </header>`;
  document.body.insertAdjacentHTML('afterbegin', html);
  renderLegacyBanner(document.querySelector('.topbar'), './');
  bindAppearance();
  if (account) addCloudAccount('./');
  addDesktopReturnButton('./ja/');
  normalizeCloudLinks();
  installSpeculationRules();
  warmCoreAssets('./');
  installWebAnalytics();
}
