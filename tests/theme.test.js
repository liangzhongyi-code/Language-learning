import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { normalizeAppearance, DEFAULT_SKIN, SKINS, PALETTES, BACKGROUNDS, STYLES } from '../assets/js/core/appearance.js';
import { exportPayload, parseBackup } from '../assets/js/core/backup.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(ROOT, 'assets/js/ui/theme-boot.js'), 'utf8');

/**
 * 用最小的瀏覽器替身執行真正的啟動腳本，不只搜尋原始碼字串。
 */
function boot(raw, throws = false) {
  const document = { documentElement: { dataset: {} } };
  const window = {
    localStorage: {
      getItem() {
        if (throws) throw new Error('storage disabled');
        return raw;
      },
    },
  };
  vm.runInNewContext(source, { window, document, JSON, Set });
  return document.documentElement.dataset;
}

test('啟動腳本套用合法風格包與 reducedEffects，預設為極簡墨夜並安全忽略未知與舊版欄位', () => {
  assert.deepEqual(boot(JSON.stringify({ reducedEffects: true })), { skin: 'obsidian', reducedEffects: 'true' });
  assert.deepEqual(boot(JSON.stringify({ skin: 'midnight', reducedEffects: false })), { skin: 'midnight', reducedEffects: 'false' });
  assert.deepEqual(boot(JSON.stringify({ skin: 'chalkboard', reducedEffects: false })), { skin: 'chalkboard', reducedEffects: 'false' });
  assert.deepEqual(boot(JSON.stringify({ skin: 'twilight', reducedEffects: false })), { skin: 'twilight', reducedEffects: 'false' });
  assert.deepEqual(boot(JSON.stringify({ skin: 'classroom', reducedEffects: false })), { skin: 'classroom', reducedEffects: 'false' });
  assert.deepEqual(boot(JSON.stringify({ skin: 'unknown-skin', theme: 'dark', palette: 'mint', style: 'notebook', reducedEffects: false })), { skin: 'obsidian', reducedEffects: 'false' });
  assert.deepEqual(boot('{broken'), { skin: 'obsidian', reducedEffects: 'false' });
  assert.deepEqual(boot(null), { skin: 'obsidian', reducedEffects: 'false' });
  assert.deepEqual(boot(null, true), { skin: 'obsidian', reducedEffects: 'false' });
});

test('核心外觀正規化涵蓋五套風格包並維持歷史備份白名單向下相容', () => {
  assert.equal(DEFAULT_SKIN, 'obsidian');
  assert.deepEqual(SKINS.map((s) => s.value), ['obsidian', 'midnight', 'chalkboard', 'twilight', 'classroom']);
  assert.equal(PALETTES.length, 4);
  assert.equal(BACKGROUNDS.length, 3);
  assert.equal(STYLES.length, 4);
  for (const value of [null, [], 9, {}, { skin: 'midnight' }, { skin: 'bad' }, { theme: 'light' }, { palette: 'forest' }, { style: 'classroom' }, { skin: '__proto__', palette: 'constructor', background: '__proto__', style: 'glass', reducedEffects: 'false' }]) {
    const normalized = normalizeAppearance(value);
    assert.ok(SKINS.some((s) => s.value === normalized.skin));
    assert.equal(typeof normalized.reducedEffects, 'boolean');
  }
  assert.deepEqual(normalizeAppearance(null), { skin: 'obsidian', theme: 'light', palette: 'classic', background: 'plain', style: 'modern', reducedEffects: false });
  assert.equal(normalizeAppearance({ skin: 'twilight' }).skin, 'twilight');
});

test('介面風格包與歷史外觀偏好隨備份往返且不吃掉學習偏好', () => {
  const prefs = { skin: 'chalkboard', theme: 'light', palette: 'mint', background: 'dust', style: 'notebook', reducedEffects: true, kanjiMode: 'kana', grammarLines: false };
  const parsed = parseBackup(JSON.stringify(exportPayload({ prefs }, 123)));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.data.prefs, prefs);

  const badSkin = parseBackup(JSON.stringify(exportPayload({ prefs: { skin: 'hacker' } }, 123)));
  assert.equal(badSkin.ok, false);
});
