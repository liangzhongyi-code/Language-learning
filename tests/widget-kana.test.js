import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kana } from '../assets/js/data/ja/kana.js';
import {
  WIDGET_SCHEMA_VERSION,
  WIDGET_KANA_GROUPS,
  widgetKanaGroupOf,
  buildWidgetKanaEntries,
  filterWidgetKana,
  normalizeWidgetState,
  recordWidgetAnswer,
  computeGroupStats,
  nextLockedGroup,
  unlockNextGroup,
  toggleGroupUnlock,
  toggleWordLevel,
  wordLevelLabel,
  itemWeight,
  pickWeightedItem,
  buildKanaQuestion,
  buildWidgetWordPool,
  buildWordQuestion,
  formatShortcutFromKeyEvent,
  isValidShortcutString,
} from '../assets/js/core/widget-kana.js';

const entries = buildWidgetKanaEntries(kana);

test('104 筆假名全部歸入 10 組漸進分組，預設只解鎖 あ行 5 字', () => {
  assert.equal(WIDGET_KANA_GROUPS.length, 10);
  for (const item of kana) {
    assert.ok(widgetKanaGroupOf(item), `假名缺少分組：${item.id}`);
  }
  assert.equal(entries.length, kana.length * 2);
  const aHira = filterWidgetKana(entries, { unlockedGroups: ['a'], script: 'hiragana' });
  assert.equal(aHira.length, 5);
  assert.deepEqual(aHira.map((e) => e.glyph), ['あ', 'い', 'う', 'え', 'お']);
});

test('分組達標規則：あ行全部練過、答滿 8 題且正確率 >= 80% 才建議解鎖か行', () => {
  const aHira = filterWidgetKana(entries, { unlockedGroups: ['a'], script: 'hiragana' });
  let progress = {};
  // 只答了 4 個字，未覆蓋全組，不應達標
  for (const item of aHira.slice(0, 4)) {
    progress = recordWidgetAnswer(progress, item.id, true, 100);
    progress = recordWidgetAnswer(progress, item.id, true, 200);
  }
  assert.equal(computeGroupStats('a', entries, progress, 'hiragana').readyToUnlockNext, false);

  // 補上第 5 個字但先答錯 3 次導致正確率低於 80%
  progress = recordWidgetAnswer(progress, aHira[4].id, false, 300);
  progress = recordWidgetAnswer(progress, aHira[4].id, false, 310);
  progress = recordWidgetAnswer(progress, aHira[4].id, false, 320);
  assert.equal(computeGroupStats('a', entries, progress, 'hiragana').readyToUnlockNext, false);

  // 繼續答對拉高正確率至 >= 80%
  for (let i = 0; i < 6; i += 1) {
    progress = recordWidgetAnswer(progress, aHira[4].id, true, 400 + i);
  }
  const st = computeGroupStats('a', entries, progress, 'hiragana');
  assert.equal(st.readyToUnlockNext, true);
  assert.equal(nextLockedGroup(['a'])?.key, 'ka');
  assert.deepEqual(unlockNextGroup(['a']), ['a', 'ka']);
});

test('手動開關分組至少保留一組，不會變成空題庫', () => {
  assert.deepEqual(toggleGroupUnlock(['a'], 'a'), ['a']);
  assert.deepEqual(toggleGroupUnlock(['a'], 'sa'), ['a', 'sa']);
  assert.deepEqual(toggleGroupUnlock(['a', 'sa'], 'a'), ['sa']);
});

test('50 音四選一僅從已解鎖範圍抽干擾選項，並避開同音重複', () => {
  const aPool = filterWidgetKana(entries, { unlockedGroups: ['a'], script: 'hiragana' });
  const q = buildKanaQuestion(aPool, aPool[0], { mode: 'glyph-to-romaji', rng: () => 0.42 });
  assert.equal(q.choices.length, 4);
  assert.equal(q.choices.filter((c) => c.correct).length, 1);
  assert.ok(q.choices.every((c) => ['a', 'i', 'u', 'e', 'o'].includes(c.label)));

  const dakuPool = filterWidgetKana(entries, { unlockedGroups: ['dakuon'], script: 'hiragana' });
  const jiItem = dakuPool.find((e) => e.romaji === 'ji');
  const qJi = buildKanaQuestion(dakuPool, jiItem, { mode: 'romaji-to-glyph', rng: () => 0.25 });
  assert.ok(!qJi.choices.some((c) => c.id.includes('ja-k-di')), 'じ 與 ぢ 同音不可同時出現');
});

test('N5 單字無縫擴充：待複習詞排最前且權重更高，四選一中文正解唯一', () => {
  const sampleWords = [
    { id: 'ja-w-1', target: '雨', reading: 'あめ', zh: '雨', category: 'nature' },
    { id: 'ja-w-2', target: '海', reading: 'うみ', zh: '海', category: 'nature' },
    { id: 'ja-w-3', target: '山', reading: 'やま', zh: '山', category: 'nature' },
    { id: 'ja-w-4', target: '空', reading: 'そら', zh: '天空', category: 'nature' },
    { id: 'ja-w-5', target: '猫', reading: 'ねこ', zh: '貓', category: 'animal' },
  ];
  const pool = buildWidgetWordPool(sampleWords, ['ja-w-4']);
  assert.equal(pool[0].id, 'ja-w-4');
  assert.equal(pool[0].isDue, true);
  assert.ok(itemWeight(pool[0], {}) > itemWeight(pool[1], {}));

  const picked = pickWeightedItem(pool, {}, { excludeId: 'ja-w-1', rng: () => 0.01 });
  assert.notEqual(picked.id, 'ja-w-1');

  const q = buildWordQuestion(pool, pool[0], { rng: () => 0.3 });
  assert.equal(q.choices.length, 4);
  assert.equal(q.choices.filter((c) => c.correct).length, 1);
  assert.equal(q.answerLabel, '天空');
});

test('設定與進度正規化支援全版本向下相容，損壞或非法值自動回落安全預設', () => {
  const legacy = normalizeWidgetState({
    unlockedGroups: ['a', 'ka', 'removed-group'],
    idleOpacity: -0.2,
    cycleSeconds: 999,
    futureUnknownKey: 'ignore-me',
    progress: {
      'ja-k-a-hira': { right: 3, wrong: 1, streak: 2, lastAt: 1000 },
      '__proto__': { right: 99 },
    },
  });
  assert.equal(legacy.schemaVersion, WIDGET_SCHEMA_VERSION);
  assert.deepEqual(legacy.unlockedGroups, ['a', 'ka']);
  assert.equal(legacy.idleOpacity, 0);
  assert.equal(normalizeWidgetState({ idleOpacity: 0 }).idleOpacity, 0);
  assert.equal(normalizeWidgetState({ idleOpacity: 1.5 }).idleOpacity, 1);
  assert.equal(legacy.cycleSeconds, 30);
  assert.deepEqual(legacy.progress['ja-k-a-hira'], { right: 3, wrong: 1, streak: 2, lastAt: 1000 });
  assert.equal(Object.prototype.hasOwnProperty.call(legacy.progress, '__proto__'), false);

  const fallback = normalizeWidgetState('corrupt');
  assert.deepEqual(fallback.unlockedGroups, ['a']);
  assert.equal(fallback.content, 'kana');
  assert.equal(fallback.viewMode, 'mini');
});

test('單字級別支援 N5–N1 複選（至少保留一級）與待複習／收藏篩選，舊設定自動補齊預設值', () => {
  assert.equal(wordLevelLabel(1), 'N5');
  assert.equal(wordLevelLabel(2), 'N4');
  assert.equal(wordLevelLabel(5), 'N1');
  assert.deepEqual(toggleWordLevel([1], 1), [1]);
  assert.deepEqual(toggleWordLevel([1], 2), [1, 2]);
  assert.deepEqual(toggleWordLevel([1, 2], 1), [2]);

  const multiLevel = [
    { id: 'ja-w-1', target: '雨', reading: 'あめ', zh: '雨', level: 1 },
    { id: 'ja-w-2', target: '経験', reading: 'けいけん', zh: '經驗', level: 2 },
    { id: 'ja-w-3', target: '環境', reading: 'かんきょう', zh: '環境', level: 3 },
  ];
  const allPool = buildWidgetWordPool(multiLevel, ['ja-w-3'], { favoriteIds: ['ja-w-2'], filter: 'all' });
  assert.equal(allPool[0].id, 'ja-w-3');
  assert.equal(allPool[0].levelLabel, 'N3');
  assert.equal(allPool[1].id, 'ja-w-2');
  assert.equal(allPool[1].isFav, true);

  const duePool = buildWidgetWordPool(multiLevel, ['ja-w-3'], { favoriteIds: ['ja-w-2'], filter: 'due' });
  assert.deepEqual(duePool.map((w) => w.id), ['ja-w-3']);

  const favPool = buildWidgetWordPool(multiLevel, ['ja-w-3'], { favoriteIds: ['ja-w-2'], filter: 'fav' });
  assert.deepEqual(favPool.map((w) => w.id), ['ja-w-2']);

  const legacyNorm = normalizeWidgetState({ content: 'words' });
  assert.deepEqual(legacyNorm.wordLevels, [1]);
  assert.equal(legacyNorm.wordFilter, 'all');
});

test('自訂快捷鍵錄製支援任意合法組合鍵與注音環境下的 event.code，並擋掉單字元與系統保留鍵', () => {
  assert.deepEqual(
    formatShortcutFromKeyEvent({ code: 'KeyZ', key: 'ㄈ', ctrlKey: true, altKey: false, shiftKey: true, metaKey: false }),
    { ok: true, shortcut: 'Ctrl+Shift+Z' },
  );
  assert.deepEqual(
    formatShortcutFromKeyEvent({ code: 'F9', key: 'F9', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }),
    { ok: true, shortcut: 'F9' },
  );
  assert.deepEqual(
    formatShortcutFromKeyEvent({ code: 'F13', key: 'F13', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }),
    { ok: true, shortcut: 'F13' },
  );
  assert.deepEqual(
    formatShortcutFromKeyEvent({ code: '', key: 'Unidentified', keyCode: 124, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }),
    { ok: true, shortcut: 'F13' },
  );
  assert.deepEqual(
    formatShortcutFromKeyEvent({ code: 'F24', key: 'F24', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }),
    { ok: true, shortcut: 'Ctrl+F24' },
  );
  assert.equal(formatShortcutFromKeyEvent({ code: 'ControlLeft', ctrlKey: true }).pending, true);
  assert.equal(formatShortcutFromKeyEvent({ code: 'Escape', key: 'Escape' }).cancel, true);
  assert.equal(formatShortcutFromKeyEvent({ code: 'KeyA', key: 'a' }).ok, false);
  assert.equal(formatShortcutFromKeyEvent({ code: 'KeyA', key: 'A', shiftKey: true }).ok, false);
  assert.equal(formatShortcutFromKeyEvent({ code: 'F4', key: 'F4', altKey: true }).ok, false);

  assert.equal(isValidShortcutString('Ctrl+Alt+Space'), true);
  assert.equal(isValidShortcutString('F8'), true);
  assert.equal(isValidShortcutString('F13'), true);
  assert.equal(isValidShortcutString('F24'), true);
  assert.equal(isValidShortcutString('F25'), false);
  assert.equal(isValidShortcutString('Alt+F4'), false);
  assert.equal(isValidShortcutString('A'), false);
});
