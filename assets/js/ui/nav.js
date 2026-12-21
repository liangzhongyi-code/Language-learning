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
  const host = document.createElement('div');
  host.dataset.cloudAccount = '';
  document.querySelector('.topbar-right')?.prepend(host);
  void import('./cloud-view.js').then(({ mountCloudView }) => mountCloudView(host, { root }))
    .catch(() => { host.textContent = '雲端暫時無法使用；仍可在本機學習。'; });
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
 * 游標停留在站內連結或按下時才觸發（moderate），不預先浪費流量；
 * 純閱讀／查詢頁允許背景預渲染，具寫入副作用的頁面僅預抓 HTML。
 */
function installSpeculationRules() {
  if (typeof HTMLScriptElement === 'undefined' || !HTMLScriptElement.supports?.('speculationrules')) return;
  if (typeof navigator !== 'undefined' && navigator.connection?.saveData) return;
  if (!document.head || document.head.querySelector('script[type="speculationrules"]')) return;
  const script = document.createElement('script');
  script.type = 'speculationrules';
  script.textContent = JSON.stringify({
    prefetch: [{
      where: {
        and: [
          { href_matches: '/*' },
          { not: { href_matches: '/api/*' } },
          { not: { href_matches: '/admin*' } },
        ],
      },
      eagerness: 'moderate',
    }],
    prerender: [{
      where: {
        or: [
          { href_matches: '/*/kana*' },
          { href_matches: '/*/kanji*' },
          { href_matches: '/*/vocabulary*' },
          { href_matches: '/*/grammar*' },
          { href_matches: '/*/reading*' },
          { href_matches: '/*/guide*' },
          { href_matches: '/*/alphabet*' },
          { href_matches: '/help*' },
          { href_matches: '/privacy*' },
        ],
      },
      eagerness: 'moderate',
    }],
  });
  document.head.appendChild(script);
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
    { key: 'exam', file: 'exam.html', label: 'JLPT 模擬檢定', note: '180 分制' },
    { key: 'practice', file: 'practice.html', label: '假名輸入與聽寫', note: '實戰輸入' },
    { key: 'speaking', file: 'speaking.html', label: '日文口說關卡', note: '開口比對' },
    { key: 'library', file: 'library.html', label: '單字簿', note: '收藏筆記' },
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
function bindNavMore() {
  const more = document.querySelector?.('.nav-more');
  if (!more) return;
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
  normalizeCloudLinks();
  installSpeculationRules();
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
  normalizeCloudLinks();
  installSpeculationRules();
}
