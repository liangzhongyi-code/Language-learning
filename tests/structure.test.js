import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTES } from '../assets/js/core/appearance.js';

/**
 * 這一支測的不是行為，而是「架構約定有沒有被違反」。
 * 這些規則靠 code review 守很容易漏，寫成測試就不會。
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 遞迴收集副檔名符合的檔案。
 *
 * 入口白名單只有根目錄同副檔名檔案，以及 assets/en/ja 三個來源目錄。
 * 工具、報告與測試不是網站來源，不應遞迴讀取；真正來源的讀取錯誤仍須拋出。
 */
function collect(dir, ext, out = [], fs = { readdirSync, statSync }, root = ROOT) {
  for (const name of fs.readdirSync(dir)) {
    if (dir === root && !['assets', 'en', 'ja'].includes(name) && !name.endsWith(ext)) continue;
    const full = join(dir, name);
    if (fs.statSync(full).isDirectory()) collect(full, ext, out, fs, root);
    else if (name.endsWith(ext)) out.push(full);
  }
  return out;
}

const rel = (p) => relative(ROOT, p).replace(/\\/g, '/');
const htmlFiles = collect(ROOT, '.html');
const jsFiles = collect(ROOT, '.js');
const cssFiles = collect(ROOT, '.css');

/* ── 頁面齊全 ─────────────────────────────────────────────── */

test('來源掃描只進入頁面與 assets 白名單，不碰工具目錄；來源讀取錯誤不可吞掉', () => {
  const fixtureRoot = join(ROOT, 'fixture');
  const visited = [];
  const fs = {
    readdirSync(dir) {
      visited.push(relative(fixtureRoot, dir).replace(/\\/g, '/'));
      if (dir === fixtureRoot) return ['.gstack', '.idea', 'node_modules', 'docs', 'openspec', 'tests', 'assets', 'en', 'ja', 'index.html', 'help.html'];
      if (dir === join(fixtureRoot, 'assets')) return ['feature.js'];
      if (['en', 'ja'].some(name => dir === join(fixtureRoot, name))) return ['index.html'];
      throw new Error('工具目錄不可被讀取');
    },
    statSync(file) { return { isDirectory: () => ['assets', 'en', 'ja'].some(name => file === join(fixtureRoot, name)) }; },
  };
  assert.deepEqual(collect(fixtureRoot, '.js', [], fs, fixtureRoot), [join(fixtureRoot, 'assets', 'feature.js')]);
  assert.deepEqual(visited, ['', 'assets', 'en', 'ja']);
  assert.throws(() => collect(fixtureRoot, '.js', [], { ...fs, readdirSync() { throw new Error('source denied'); } }, fixtureRoot), /source denied/);
});

test('所有網站頁面都存在', () => {
  /* 每日學習、練習、單字簿、歷程兩種語言各一頁（add-offline-study-suite） */
  const study = ['daily', 'practice', 'library', 'history'];
  const expected = [
    'index.html',
    'help.html', 'privacy.html', 'admin.html', 'report.html',
    'en/index.html', 'en/alphabet.html', 'en/vocabulary.html', 'en/grammar.html', 'en/quiz.html', 'en/speaking.html',
    /* guide 只有日文有——英文對中文使用者沒有「三套文字混著寫」這種要先解釋的門檻 */
    'ja/index.html', 'ja/guide.html', 'ja/kana.html', 'ja/kanji.html', 'ja/vocabulary.html', 'ja/grammar.html', 'ja/reading.html', 'ja/quiz.html', 'ja/exam.html', 'ja/speaking.html',
    ...study.flatMap((page) => [`en/${page}.html`, `ja/${page}.html`]),
  ];
  for (const page of expected) {
    assert.ok(existsSync(join(ROOT, page)), `缺少頁面：${page}`);
  }
  assert.equal(htmlFiles.length, expected.length, `HTML 檔數應為 ${expected.length}，實際 ${htmlFiles.length}`);
});

/**
 * 頂層 .html 不在 SITE_ENTRIES 的清單（H02）。Workers 版只發布白名單，新頁面忘了加入就會在新網址 404。
 */
function unpublishedRootPages(names, entries) {
  const published = new Set(entries.map((entry) => entry.path));
  return names.filter((name) => name.endsWith('.html') && !published.has(name));
}

test('H02 每個頂層 .html 都在 tools/build-site.mjs 的 SITE_ENTRIES 中', async () => {
  const { SITE_ENTRIES } = await import('../tools/build-site.mjs');
  assert.deepEqual(unpublishedRootPages(readdirSync(ROOT), SITE_ENTRIES), [], '頂層頁面沒有加入 SITE_ENTRIES，Workers 版不會發布');
});

test('H02 頂層頁面白名單檢查本身有效（自我驗證）', () => {
  const entries = [{ path: 'index.html' }, { path: 'en' }];
  assert.deepEqual(unpublishedRootPages(['index.html', 'new.html', 'en', 'README.md'], entries), ['new.html']);
});

/* ── 相對路徑與零外部依賴 ─────────────────────────────────── */

test('沒有任何絕對根路徑引用，才能部署在 Pages 的子路徑底下', () => {
  for (const file of htmlFiles) {
    const src = readFileSync(file, 'utf8');
    const hits = src.match(/(?:href|src)="\//g) || [];
    assert.equal(hits.length, 0, `${rel(file)} 出現 ${hits.length} 個絕對根路徑`);
  }
});

test('沒有任何外部網域的資源引用', () => {
  for (const file of htmlFiles) {
    const src = readFileSync(file, 'utf8');
    const hits = src.match(/(?:href|src)="https?:\/\//g) || [];
    assert.equal(hits.length, 0, `${rel(file)} 引用了外部網域`);
  }
  for (const file of cssFiles) {
    const src = readFileSync(file, 'utf8');
    const hits = src.match(/url\(\s*['"]?https?:\/\//g) || [];
    assert.equal(hits.length, 0, `${rel(file)} 的 CSS 引用了外部網域`);
  }
});

test('package.json 沒有執行期依賴', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const deps = Object.keys(pkg.dependencies || {});
  assert.deepEqual(deps, [], `不該有 dependencies，實際：${deps}`);
});

test('存在 .nojekyll，Pages 才不會忽略底線開頭的資源', () => {
  assert.ok(existsSync(join(ROOT, '.nojekyll')));
});

/* ── 樣式集中 ─────────────────────────────────────────────── */

test('HTML 內沒有 <style> 區塊，樣式一律走 theme.css', () => {
  for (const file of htmlFiles) {
    const src = readFileSync(file, 'utf8');
    assert.ok(!/<style[\s>]/i.test(src), `${rel(file)} 內嵌了 <style>`);
  }
});

test('色碼只出現在 theme.css，其他檔案一律用 CSS 變數', () => {
  const HEX = /#[0-9a-fA-F]{3,8}\b/g;
  const offenders = [];
  for (const file of [...jsFiles, ...cssFiles, ...htmlFiles]) {
    const name = rel(file);
    if (name === 'assets/css/theme.css') continue;
    const hits = readFileSync(file, 'utf8').match(HEX) || [];
    if (hits.length) offenders.push(`${name}：${[...new Set(hits)].join(' ')}`);
  }
  assert.deepEqual(offenders, [], `色碼外洩：\n${offenders.join('\n')}`);
});

/* ── 題庫原始碼 ───────────────────────────────────────────── */

/**
 * 找出物件實字裡重複的鍵。
 *
 * 這是手寫題庫特有的坑：JS 允許 `{ a: 1, a: 2 }`，後者靜靜覆蓋前者，
 * 不報錯、執行期驗證也看不出來，因為它只看得到最終值。
 * 只能掃原始碼文字。
 *
 * 只把「前一個非空白字元是 { 或 ,」的 `名稱:` 當成物件鍵，
 * 避免把三元運算子的 `cond ? a : b` 誤判成鍵。
 */
function findDuplicateKeys(source) {
  const KEY = /([A-Za-z_$][\w$]*)\s*:/y;
  const found = [];
  const stack = [];
  let i = 0;
  let line = 1;
  let quote = null;
  let prev = '';

  while (i < source.length) {
    const c = source[i];
    if (c === '\n') line += 1;

    if (quote) {
      if (c === '\\') { i += 2; continue; }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; i += 1; continue; }
    if (c === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') line += 1;
        i += 1;
      }
      i += 2;
      continue;
    }
    if (c === '{') { stack.push(new Map()); prev = c; i += 1; continue; }
    if (c === '}') { stack.pop(); prev = c; i += 1; continue; }

    if (stack.length && (prev === '{' || prev === ',')) {
      KEY.lastIndex = i;
      const m = KEY.exec(source);
      if (m) {
        const scope = stack[stack.length - 1];
        if (scope.has(m[1])) found.push(`${m[1]}：第 ${scope.get(m[1])} 行與第 ${line} 行重複`);
        else scope.set(m[1], line);
        i = KEY.lastIndex;
        prev = ':';
        continue;
      }
    }

    if (!/\s/.test(c)) prev = c;
    i += 1;
  }
  return found;
}

test('題庫檔案沒有重複的物件鍵（重複鍵會被靜靜覆蓋，執行期驗證抓不到）', () => {
  const dataFiles = jsFiles.filter((f) => rel(f).startsWith('assets/js/data/'));
  assert.ok(dataFiles.length >= 8, '找不到題庫檔');

  const offenders = [];
  for (const file of dataFiles) {
    const dups = findDuplicateKeys(readFileSync(file, 'utf8'));
    if (dups.length) offenders.push(`${rel(file)}\n  ${dups.join('\n  ')}`);
  }
  assert.deepEqual(offenders, [], `\n${offenders.join('\n')}`);
});

test('重複鍵偵測本身是有效的（自我驗證）', () => {
  const good = 'export const a = [{ id: 1, zh: "x" }, { id: 2, zh: "y" }];';
  const bad = 'export const a = [{ id: 1, zh: "x", id: 3 }];';
  const ternary = 'const x = cond ? alpha : beta; const o = { a: 1 };';
  assert.deepEqual(findDuplicateKeys(good), []);
  assert.equal(findDuplicateKeys(bad).length, 1, '應該抓到重複的 id');
  assert.deepEqual(findDuplicateKeys(ternary), [], '三元運算子不可被誤判為物件鍵');
});

/* ── 文字對比度 ───────────────────────────────────────────── */

/**
 * 從 theme.css 的 :root 取出所有十六進位色彩變數
 */
function themeColors(selector = ':root {') {
  const css = readFileSync(join(ROOT, 'assets/css/theme.css'), 'utf8');
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `找不到主題色票：${selector}`);
  const root = css.slice(start, css.indexOf('}', start));
  const map = {};
  for (const m of root.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) map[m[1]] = m[2];
  return map;
}

/**
 * WCAG 2.1 的相對亮度
 */
function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * 兩色的對比度，1 到 21
 */
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * 把半透明前景疊到不透明背景，得到瀏覽器實際畫出的六碼色彩。
 */
function blend(foreground, background, alpha) {
  const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mixed = channels(foreground).map((value, i) =>
    Math.round(value * alpha + channels(background)[i] * (1 - alpha))
  );
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

test('對比度計算本身正確（自我驗證）', () => {
  assert.equal(Math.round(contrast('#ffffff', '#000000')), 21);
  assert.equal(Math.round(contrast('#ffffff', '#ffffff')), 1);
});

test('深色與淺色模式的內文色都在所有表面上達到 WCAG AA 的 4.5:1', () => {
  const surfaces = ['--bg', '--surface', '--surface-2', '--surface-3'];
  /**
   * 全部用在實際內文上的色，不是純裝飾。
   *
   * 前三個是文字三階（頁面說明、卡片說明、統計引導文案）。
   * 後四個是語意色，它們同樣會直接當文字顏色用——
   * 例如備份面板的警告文字、答對／答錯的回饋、首頁的到期題數。
   * 少了它們，README 承諾的「文字顏色在任何表面上都達到 AA」就是空頭支票：
   * 有人拿 --warn 加一段新文字並把色調暗，測試會全綠而實際跌破 4.5:1。
   */
  const foregrounds = ['--text', '--dim', '--mute', '--accent', '--ok', '--bad', '--warn'];

  const failures = [];
  for (const [mode, selector] of [['深色', ':root {'], ['淺色', ":root[data-theme='light']"]]) {
    const c = themeColors(selector);
    for (const fg of foregrounds) {
      for (const bg of surfaces) {
        const ratio = contrast(c[fg], c[bg]);
        if (ratio < 4.5) failures.push(`${mode} ${fg}(${c[fg]}) on ${bg}(${c[bg]}) = ${ratio.toFixed(2)}:1`);
      }
    }
  }
  assert.deepEqual(failures, [], `\n${failures.join('\n')}`);
});

test('深色與淺色模式的語法角色色都達到 4.5:1', () => {
  const expected = [
    '--r-subject', '--r-verb', '--r-object', '--r-time', '--r-place',
    '--r-adjective', '--r-negation', '--r-particle', '--r-other',
  ];
  const failures = [];
  let darkRoles;
  for (const [mode, selector] of [['深色', ':root {'], ['淺色', ":root[data-theme='light']"]]) {
    const c = themeColors(selector);
    const roles = Object.keys(c).filter((name) => name.startsWith('--r-')).sort();
    assert.deepEqual(roles, [...expected].sort(), `${mode}色票的語法角色必須完整，不能偷偷繼承另一套主題`);
    if (!darkRoles) darkRoles = roles;
    else assert.deepEqual(roles, darkRoles, '深淺色的語法角色集合必須一致');

    for (const name of roles) {
      const hex = c[name];
      const actualBackground = blend(hex, c['--surface'], 0.15);
      const ratio = contrast(hex, actualBackground);
      if (ratio < 4.5) failures.push(`${mode} ${name}(${hex}) on ${actualBackground} = ${ratio.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(failures, [], `\n${failures.join('\n')}`);
});

test('深色與淺色模式的控制項邊界都達到 3:1', () => {
  const failures = [];
  for (const [mode, selector] of [['深色', ':root {'], ['淺色', ":root[data-theme='light']"]]) {
    const c = themeColors(selector);
    for (const bg of ['--surface', '--surface-2']) {
      const ratio = contrast(c['--border-strong'], c[bg]);
      if (ratio < 3) failures.push(`${mode} --border-strong on ${bg} = ${ratio.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(failures, [], `\n${failures.join('\n')}`);

  const css = readFileSync(join(ROOT, 'assets/css/theme.css'), 'utf8');
  for (const selector of ['.btn.ghost', '.chip', '.field', '.filter', '.backup-code', '.opt', '.cz-word']) {
    const start = css.indexOf(`\n${selector} {`) + 1;
    assert.ok(start >= 0, `找不到控制項樣式：${selector}`);
    const block = css.slice(start, css.indexOf('}', start));
    assert.match(block, /(?:border|border-color):[^;]*var\(--border-strong\)/, `${selector} 必須真的使用達標邊界色`);
  }
  assert.match(css, /\.lang-switch, \.help-link, \.appearance-toggle, \.appearance-close \{[\s\S]*?border:[^;]*var\(--border-strong\)/);
});

test('共用導覽列統一由外觀面板提供持久化的黑白模式切換', () => {
  const nav = readFileSync(join(ROOT, 'assets/js/ui/nav.js'), 'utf8');
  const appearance = readFileSync(join(ROOT, 'assets/js/ui/appearance.js'), 'utf8');
  const prefs = readFileSync(join(ROOT, 'assets/js/ui/prefs.js'), 'utf8');
  const backup = readFileSync(join(ROOT, 'assets/js/ui/backup-view.js'), 'utf8');
  const boot = readFileSync(join(ROOT, 'assets/js/ui/theme-boot.js'), 'utf8');
  const css = readFileSync(join(ROOT, 'assets/css/theme.css'), 'utf8');
  assert.doesNotMatch(nav, /themeToggleHtml|bindThemeToggle|data-theme-toggle/, '不保留第二個獨立主題入口');
  assert.equal((nav.match(/bindAppearance\(\);/g) || []).length, 2, '兩種導覽都必須直接綁定外觀面板');
  for (const [value, label] of [['dark', '深色'], ['light', '淺色']]) {
    assert.ok(appearance.includes(`data-appearance="theme" value="${value}">${label}</label>`), '主題 radio 必須有可見標籤');
  }
  assert.match(appearance, /addEventListener\(PREFS_IMPORTED_EVENT, reload\)/);
  assert.equal((nav.match(/\$\{appearanceHtml\(\)\}/g) || []).length, 2);
  assert.match(appearance, /savePrefs\(\{ \.\.\.loadPrefs\(\), \.\.\.state \}\)/);
  assert.match(backup, /dispatchEvent\(new Event\(PREFS_IMPORTED_EVENT\)\)/);
  assert.match(prefs, /theme:\s*'dark'/);
  assert.match(boot, /localStorage\.getItem\('lang-learn\.prefs\.v1'\)/);
  assert.match(css, /:root\[data-theme='light'\]/);
  const hoverAt = css.indexOf('.blk.clickable:hover {');
  const hover = css.slice(hoverAt, css.indexOf('}', hoverAt));
  assert.doesNotMatch(hover, /filter:/, 'hover 不可把小字一起增亮而破壞淺色對比');

  for (const file of htmlFiles) {
    const html = readFileSync(file, 'utf8');
    const bootAt = html.indexOf('theme-boot.js');
    const cssAt = html.indexOf('theme.css');
    assert.ok(bootAt >= 0 && bootAt < cssAt, `${rel(file)} 必須在 CSS 前同步主題，避免閃色`);
  }
});

test('每套外觀配色的深淺內文、主按鈕與控制項邊界都有足夠對比', () => {
  for (const theme of ['dark', 'light']) {
    for (const { value: palette } of PALETTES) {
      const c = {
        ...themeColors(),
        ...(theme === 'light' ? themeColors(":root[data-theme='light'] {") : {}),
        ...(palette !== 'classic' ? themeColors(`:root[data-palette='${palette}'] {`) : {}),
        ...(theme === 'light' && palette !== 'classic' ? themeColors(`:root[data-theme='light'][data-palette='${palette}'] {`) : {}),
      };
      for (const fg of ['--text', '--dim', '--mute', '--accent', '--ok', '--bad', '--warn']) {
        for (const bg of ['--bg', '--surface', '--surface-2', '--surface-3']) {
          assert.ok(contrast(c[fg], c[bg]) >= 4.5, `${theme}/${palette}: ${fg} on ${bg}`);
        }
      }
      assert.ok(contrast(c['--accent-ink'], c['--accent']) >= 4.5, `${theme}/${palette}: 主按鈕`);
      for (const bg of ['--bg', '--surface', '--surface-2']) {
        assert.ok(contrast(c['--border-strong'], c[bg]) >= 3, `${theme}/${palette}: 控制項 on ${bg}`);
      }
    }
    const classroom = {
      ...themeColors(),
      ...(theme === 'light' ? themeColors(":root[data-theme='light'] {") : {}),
      ...themeColors(":root[data-palette][data-style='classroom'] {"),
      ...(theme === 'light' ? themeColors(":root[data-theme='light'][data-palette][data-style='classroom'] {") : {}),
    };
    for (const fg of ['--text', '--dim', '--mute', '--accent', '--ok', '--bad', '--warn']) {
      for (const bg of ['--bg', '--surface', '--surface-2', '--surface-3']) {
        assert.ok(contrast(classroom[fg], classroom[bg]) >= 4.5, `${theme}/classroom: ${fg} on ${bg}`);
      }
    }
    for (const fg of ['--text', '--dim']) {
      for (const bg of ['--cr-p1', '--cr-p2', '--cr-p3', '--cr-p4', '--cr-p5']) {
        assert.ok(contrast(classroom[fg], classroom[bg]) >= 4.5, `${theme}/classroom: ${fg} on ${bg}`);
      }
    }
    assert.ok(contrast(classroom['--accent-ink'], classroom['--accent']) >= 4.5, `${theme}/classroom: 主按鈕`);
    for (const bg of ['--bg', '--surface', '--surface-2']) {
      assert.ok(contrast(classroom['--border-strong'], classroom[bg]) >= 3, `${theme}/classroom: 控制項 on ${bg}`);
    }
  }
});

/* ── 分層邊界 ─────────────────────────────────────────────── */

test('speechSynthesis 只出現在 ui/speech.js', () => {
  const offenders = jsFiles
    .filter((f) => rel(f) !== 'assets/js/ui/speech.js')
    .filter((f) => /speechSynthesis|SpeechSynthesisUtterance/.test(readFileSync(f, 'utf8')))
    .map(rel);
  assert.deepEqual(offenders, [], 'Web Speech API 必須集中在 speech.js');
});

/**
 * core 層一律不得碰的全域。
 *
 * 用詞界比對而不是 `'document.'` 這種子字串比對——後者擋不住
 * `const d = document;`、`globalThis.document`、`const { document } = globalThis`
 * 這幾種等效寫法，等於留了三個後門。
 */
const BROWSER_GLOBALS = /\b(document|window|globalThis|self|localStorage|sessionStorage|navigator|location|alert|fetch)\b/;

/**
 * 不在上面清單裡、core 可以用的 Web API——它們同時存在於 Node 18+ 與瀏覽器，
 * 純值進純值出、沒有環境狀態，所以 node:test 直接跑得動。目前用到的：
 *   TextEncoder / TextDecoder、btoa / atob、CompressionStream / DecompressionStream（core/backup-code.js）
 * 要加新的請先確認兩件事：Node 也有、以及它不會摸到使用者環境
 * （Blob 的 URL、crypto.subtle 的金鑰、structuredClone 的 transfer 都不算純運算）。
 */

test('core 層不得碰 DOM 或瀏覽器全域', () => {
  const coreFiles = jsFiles.filter((f) => rel(f).startsWith('assets/js/core/'));
  assert.ok(coreFiles.length >= 6, '找不到 core 模組');

  const offenders = [];
  for (const file of coreFiles) {
    const src = readFileSync(file, 'utf8');
    /* 註解裡提到這些字沒關係，只看實際的程式碼 */
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const hit = code.match(BROWSER_GLOBALS);
    if (hit) offenders.push(`${rel(file)} 使用了 ${hit[1]}`);
  }
  assert.deepEqual(offenders, [], `core 層必須維持純函式：\n${offenders.join('\n')}`);
});

test('core 層的守門測試本身擋得住等效寫法（自我驗證）', () => {
  const bypasses = [
    'const d = document;',
    'globalThis.document.body',
    'const { document } = globalThis;',
    'sessionStorage.setItem("a", 1)',
    'navigator.language',
  ];
  for (const code of bypasses) {
    assert.match(code, BROWSER_GLOBALS, `這種寫法應該被擋下：${code}`);
  }
  assert.doesNotMatch('const documentation = 1;', BROWSER_GLOBALS, '詞界比對不可誤判相似字');
});

test('core 層不得 import ui 層', () => {
  const offenders = jsFiles
    .filter((f) => rel(f).startsWith('assets/js/core/'))
    .filter((f) => /from\s+['"][^'"]*\/ui\//.test(readFileSync(f, 'utf8')))
    .map(rel);
  assert.deepEqual(offenders, [], '依賴方向必須是 頁面 → UI → Core → 資料');
});

/* ── 頁面樣板一致性 ─────────────────────────────────────────── */

test('每個頁面都有 charset、viewport 與 theme.css', () => {
  for (const file of htmlFiles) {
    const src = readFileSync(file, 'utf8');
    const name = rel(file);
    assert.match(src, /<meta charset="utf-8">/i, `${name} 缺 charset`);
    assert.match(src, /name="viewport"/i, `${name} 缺 viewport`);
    assert.match(src, /assets\/css\/theme\.css/, `${name} 沒有載入 theme.css`);
    assert.match(src, /<html lang="zh-Hant">/, `${name} 缺 lang 屬性`);
  }
});

test('語言子頁都標了 data-lang 與 data-page 供導覽列使用', () => {
  for (const file of htmlFiles.filter((f) => /\/(en|ja)\//.test(rel(f)))) {
    const src = readFileSync(file, 'utf8');
    assert.match(src, /data-lang="(en|ja)"/, `${rel(file)} 缺 data-lang`);
    assert.match(src, /data-page="[a-z]+"/, `${rel(file)} 缺 data-page`);
  }
});

test('沒有巢狀 button，避免瀏覽器重組 DOM 結構', () => {
  for (const file of htmlFiles) {
    const src = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    let depth = 0;
    let maxDepth = 0;
    for (const tag of src.match(/<\/?button[\s>]/gi) || []) {
      depth += tag.startsWith('</') ? -1 : 1;
      maxDepth = Math.max(maxDepth, depth);
    }
    assert.ok(maxDepth <= 1, `${rel(file)} 有巢狀 <button>`);
    assert.equal(depth, 0, `${rel(file)} 的 <button> 開合不平衡`);
  }
});
