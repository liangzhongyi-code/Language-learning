/**
 * 共用導覽列。
 *
 * 每個 HTML 不重複手抄導覽結構，一律由這裡在執行期注入。
 * 頁面只要在 <body> 上標好 data-lang 與 data-page 即可。
 *
 * 切換語言時會停在「相同功能」的頁面而不是跳回首頁——
 * 從英文單字頁切過去會到日文單字頁。靠 key 對應，不是靠檔名。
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
 * 每個語言的頁面清單。key 相同者互為對方語言的同功能頁。
 */
const PAGES = {
  en: [
    { key: 'home', file: 'index.html', label: '首頁' },
    { key: 'daily', file: 'daily.html', label: '今日' },
    { key: 'pron', file: 'alphabet.html', label: '字母發音' },
    { key: 'vocab', file: 'vocabulary.html', label: '單字' },
    { key: 'grammar', file: 'grammar.html', label: '文法' },
    { key: 'quiz', file: 'quiz.html', label: '測驗' },
    { key: 'practice', file: 'practice.html', label: '練習' },
    { key: 'speaking', file: 'speaking.html', label: '口說' },
    { key: 'library', file: 'library.html', label: '單字簿' },
    { key: 'history', file: 'history.html', label: '歷程' },
  ],
  ja: [
    { key: 'home', file: 'index.html', label: '首頁' },
    /**
     * 入門手冊只有日文有。
     * 英文對中文使用者沒有「三套文字混著寫」這種需要先解釋的門檻——
     * 為了對稱硬生一頁英文版出來，內容會空得很明顯。
     * 切語言時 key 找不到對應會退回對方的首頁，這條路 renderNav 已經處理了。
     */
    { key: 'guide', file: 'guide.html', label: '入門' },
    { key: 'daily', file: 'daily.html', label: '今日' },
    { key: 'pron', file: 'kana.html', label: '五十音' },
    { key: 'kanji', file: 'kanji.html', label: '漢字' },
    { key: 'vocab', file: 'vocabulary.html', label: '單字' },
    { key: 'grammar', file: 'grammar.html', label: '文法' },
    { key: 'reading', file: 'reading.html', label: '閱讀' },
    { key: 'quiz', file: 'quiz.html', label: '測驗' },
    { key: 'exam', file: 'exam.html', label: '檢定' },
    { key: 'practice', file: 'practice.html', label: '練習' },
    { key: 'speaking', file: 'speaking.html', label: '口說' },
    { key: 'library', file: 'library.html', label: '單字簿' },
    { key: 'history', file: 'history.html', label: '歷程' },
  ],
};

const LANG_LABEL = { en: '英文', ja: '日文' };

/**
 * HTML 逸出，避免資料裡的角括號破壞結構
 */
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * 注入導覽列。
 * 全站一律相對路徑，才能部署在 GitHub Pages 的子路徑底下。
 */
export function renderNav() {
  const { lang, page } = document.body.dataset;
  if (!lang || !PAGES[lang]) return;

  const cloud = isCloudSite();
  const other = lang === 'en' ? 'ja' : 'en';
  const otherPage = PAGES[other].find((p) => p.key === page) || PAGES[other][0];

  const tabs = PAGES[lang]
    .map((p) => {
      const current = p.key === page ? ' aria-current="page"' : '';
      return `<a href="${pageHref('./', p.file, cloud)}"${current}>${esc(p.label)}</a>`;
    })
    .join('');

  const html = `
    <header class="topbar">
      <div class="topbar-in">
        <a class="home" href="${pageHref('../', 'index.html', cloud)}"><img class="brand-logo" src="../assets/icons/favicon.svg" alt="" width="24" height="24" aria-hidden="true"><span>語言學習</span></a>
        <nav class="tabs" aria-label="${esc(LANG_LABEL[lang])}學習項目">${tabs}</nav>
        <div class="topbar-right">
          ${appearanceHtml()}
          <a class="lang-switch" href="${pageHref(`../${other}/`, otherPage.file, cloud)}"
             title="切換到${esc(LANG_LABEL[other])}的同一個功能">${esc(LANG_LABEL[other])}</a>
          <a class="help-link" href="${pageHref('../', 'help.html', cloud)}">使用教學</a>
        </div>
      </div>
    </header>`;

  document.body.insertAdjacentHTML('afterbegin', html);
  renderLegacyBanner(document.querySelector('.topbar'), '../');
  bindAppearance();
  addCloudAccount('../');
  normalizeCloudLinks();
  installSpeculationRules();
}

/**
 * 根目錄頁面（index.html / help.html）用的簡化導覽列
 */
export function renderRootNav(currentKey, { account = true } = {}) {
  const cloud = isCloudSite();
  const html = `
    <header class="topbar">
      <div class="topbar-in">
        <a class="home" href="${pageHref('./', 'index.html', cloud)}"><img class="brand-logo" src="./assets/icons/favicon.svg" alt="" width="24" height="24" aria-hidden="true"><span>語言學習</span></a>
        <nav class="tabs" aria-label="語言">
          <a href="${pageHref('./en/', 'index.html', cloud)}">英文</a>
          <a href="${pageHref('./ja/', 'index.html', cloud)}">日文</a>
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
