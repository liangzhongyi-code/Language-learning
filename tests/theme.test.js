import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { normalizeAppearance, PALETTES, BACKGROUNDS, STYLES } from '../assets/js/core/appearance.js';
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
  vm.runInNewContext(source, { window, document, JSON });
  return document.documentElement.dataset;
}

test('純淺色啟動腳本只套用 reducedEffects，並安全忽略舊版深色／色票／風格欄位', () => {
  assert.deepEqual(boot(JSON.stringify({ reducedEffects: true })), { reducedEffects: 'true' });
  assert.deepEqual(boot(JSON.stringify({ theme: 'dark', palette: 'mint', style: 'notebook', reducedEffects: false })), { reducedEffects: 'false' });
  assert.deepEqual(boot('{broken'), { reducedEffects: 'false' });
  assert.deepEqual(boot(null), { reducedEffects: 'false' });
  assert.deepEqual(boot(null, true), { reducedEffects: 'false' });
});

test('核心外觀正規化與歷史備份白名單保持向下相容，並拒絕未知值', () => {
  assert.equal(PALETTES.length, 4);
  assert.equal(BACKGROUNDS.length, 3);
  assert.equal(STYLES.length, 4);
  for (const value of [null, [], 9, {}, { theme: 'light' }, { palette: 'forest' }, { style: 'classroom' }, { palette: 'constructor', background: '__proto__', style: 'glass', reducedEffects: 'false' }]) {
    const normalized = normalizeAppearance(value);
    assert.equal(typeof normalized.reducedEffects, 'boolean');
  }
  assert.deepEqual(normalizeAppearance(null), { theme: 'light', palette: 'classic', background: 'plain', style: 'modern', reducedEffects: false });
});

test('歷史外觀偏好隨原有備份往返且不吃掉學習偏好', () => {
  const prefs = { theme: 'light', palette: 'mint', background: 'dust', style: 'notebook', reducedEffects: true, kanjiMode: 'kana', grammarLines: false };
  const parsed = parseBackup(JSON.stringify(exportPayload({ prefs }, 123)));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.data.prefs, prefs);
});
