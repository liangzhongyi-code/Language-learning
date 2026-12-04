import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FREQUENCY_PRESETS,
  normalizeQuizFrequency,
  matchFrequencyPreset,
  itemWeight,
  buildItemWeights,
  weightedSample,
  frequencySummary,
} from '../assets/js/core/quiz-frequency.js';
import { buildSession } from '../assets/js/core/quiz-engine.js';
import { parseBackup, exportPayload } from '../assets/js/core/backup.js';
import { parseLearningBackup, exportLearningBackup } from '../assets/js/core/learning-backup.js';

/**
 * 簡易可重現 LCG 亂數器，讓加權抽樣的統計分布測試完全穩定。
 */
function seededRng(seed = 123456789) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('預設模式與自訂倍率正規化符合邊界，不合法值安全回退預設', () => {
  assert.equal(FREQUENCY_PRESETS.length, 4);
  const def = normalizeQuizFrequency({});
  assert.equal(def.quizFreqPreset, 'balanced');
  assert.equal(def.weakWeight, 2.5);
  assert.equal(def.masteredWeight, 0.5);

  const weak = normalizeQuizFrequency({ quizFreqPreset: 'weak' });
  assert.equal(weak.weakWeight, 4.5);
  assert.equal(weak.masteredWeight, 0.3);

  const custom = normalizeQuizFrequency({ quizFreqPreset: 'custom', quizWeakWeight: '3.6', quizMasteredWeight: '0.18' });
  assert.equal(custom.quizFreqPreset, 'custom');
  assert.equal(custom.quizWeakWeight, '3.5');
  assert.equal(custom.quizMasteredWeight, '0.2');

  /* 若自訂數值剛好等於某個預設檔，自動對齊回該預設名稱 */
  assert.equal(matchFrequencyPreset('1', '1'), 'random');
  assert.equal(normalizeQuizFrequency({ quizFreqPreset: 'custom', quizWeakWeight: '1', quizMasteredWeight: '1' }).quizFreqPreset, 'random');

  const invalid = normalizeQuizFrequency({ quizFreqPreset: 'nope', quizWeakWeight: 'NaN', quizMasteredWeight: '-5' });
  assert.equal(invalid.quizFreqPreset, 'balanced');
  assert.match(frequencySummary(def), /2\.5×/);
  assert.match(frequencySummary({ quizFreqPreset: 'random' }), /純隨機/);
});

test('itemWeight 正確區分新題、易錯題、答對一次與已熟練題', () => {
  const freq = normalizeQuizFrequency({ quizFreqPreset: 'balanced' });
  const unseen = itemWeight(undefined, freq);
  const weakHeavy = itemWeight({ n: 4, w: 4, box: 1 }, freq);
  const weakMild = itemWeight({ n: 4, w: 1, box: 2 }, freq);
  const onceRight = itemWeight({ n: 1, w: 0, box: 2 }, freq);
  const mastered = itemWeight({ n: 3, w: 0, box: 4 }, freq);
  const graduatedAfterMiss = itemWeight({ n: 5, w: 1, box: 4 }, freq);

  assert.equal(unseen, 1);
  assert.ok(weakHeavy > weakMild && weakMild > unseen, '易錯題高於新題，錯誤率越高權重越大');
  assert.ok(unseen > onceRight && onceRight > mastered, '已答對題低於新題，熟練題再低於只對一次');
  assert.equal(mastered, 0.5);
  assert.equal(graduatedAfterMiss, 0.5);

  /* 完全隨機模式一律等權重 1 */
  assert.equal(itemWeight({ n: 4, w: 4, box: 1 }, { quizFreqPreset: 'random' }), 1);
  assert.equal(buildItemWeights({ items: { 'ja-w-1': { n: 4, w: 4, box: 1 } } }, { quizFreqPreset: 'random' }), null);
});

test('weightedSample 無重複且顯著提高高權重項目的中選率', () => {
  const pool = [
    { id: 'weak-1' }, { id: 'weak-2' },
    { id: 'new-1' }, { id: 'new-2' },
    { id: 'done-1' }, { id: 'done-2' },
  ];
  const weights = { 'weak-1': 5, 'weak-2': 5, 'done-1': 0.2, 'done-2': 0.2 };
  const rng = seededRng(20261204);
  const counts = { weak: 0, unseen: 0, done: 0 };

  for (let i = 0; i < 600; i += 1) {
    const picked = weightedSample(pool, 2, (item) => weights[item.id] ?? 1, rng);
    assert.equal(picked.length, 2);
    assert.notEqual(picked[0].id, picked[1].id, '無放回抽樣不得重複');
    for (const item of picked) {
      if (item.id.startsWith('weak')) counts.weak += 1;
      else if (item.id.startsWith('new')) counts.unseen += 1;
      else counts.done += 1;
    }
  }
  assert.ok(counts.weak > counts.unseen * 2, `易錯題應明顯高於新題：${JSON.stringify(counts)}`);
  assert.ok(counts.unseen > counts.done * 2, `新題應明顯高於已答對題：${JSON.stringify(counts)}`);
});

test('buildSession 傳入 weights 時對一般題與閱讀短文生效，未傳入時維持原有均勻抽樣', () => {
  const words = Array.from({ length: 12 }, (_, i) => ({
    id: `ja-w-${i}`,
    level: 1,
    category: 'test',
    target: `詞${i}`,
    reading: `ことば${i}`,
    zh: `意思${i}`,
  }));
  const progress = {
    schemaVersion: 1,
    items: {
      'ja-w-0': { n: 5, w: 5, box: 1 },
      'ja-w-1': { n: 5, w: 5, box: 1 },
      'ja-w-2': { n: 4, w: 0, box: 4 },
      'ja-w-3': { n: 4, w: 0, box: 4 },
    },
  };
  const weights = buildItemWeights(progress, { quizFreqPreset: 'weak' });
  const rng = seededRng(42);
  let weakHits = 0;
  let masteredHits = 0;
  for (let i = 0; i < 200; i += 1) {
    const session = buildSession({ lang: 'ja', words, source: 'words', count: 3, weights, rng });
    const ids = session.questions.map((q) => q.sourceId);
    assert.equal(new Set(ids).size, 3);
    weakHits += ids.filter((id) => id === 'ja-w-0' || id === 'ja-w-1').length;
    masteredHits += ids.filter((id) => id === 'ja-w-2' || id === 'ja-w-3').length;
  }
  assert.ok(weakHits > masteredHits * 4, `加強易錯應明顯偏向易錯題（weak=${weakHits}, mastered=${masteredHits}）`);

  /* 閱讀題：按篇加權抽樣 */
  const readings = Array.from({ length: 4 }, (_, p) => ({
    id: `ja-r-${p}`,
    level: 1,
    title: `短文${p}`,
    passage: `內容${p}`,
    questions: [
      { id: `ja-r-${p}-q1`, ask: `問${p}A`, askZh: `問${p}A`, options: ['A', 'B', 'C', 'D'], optionsZh: ['甲', '乙', '丙', '丁'], answer: 0 },
      { id: `ja-r-${p}-q2`, ask: `問${p}B`, askZh: `問${p}B`, options: ['A', 'B', 'C', 'D'], optionsZh: ['甲', '乙', '丙', '丁'], answer: 1 },
    ],
  }));
  const readingWeights = { 'ja-r-0-q1': 5, 'ja-r-0-q2': 5, 'ja-r-3-q1': 0.1, 'ja-r-3-q2': 0.1 };
  let p0 = 0;
  let p3 = 0;
  const rRng = seededRng(99);
  for (let i = 0; i < 150; i += 1) {
    const session = buildSession({ lang: 'ja', words, readings, source: 'reading', count: 2, weights: readingWeights, rng: rRng });
    if (session.questions[0].passageId === 'ja-r-0') p0 += 1;
    if (session.questions[0].passageId === 'ja-r-3') p3 += 1;
  }
  assert.ok(p0 > p3 * 4, `閱讀短文應依篇平均權重偏向易錯短文（p0=${p0}, p3=${p3}）`);
});

test('出題頻率偏好可通過 v1 與 v2 備份驗證並還原', () => {
  const prefs = {
    theme: 'dark',
    quizFreqPreset: 'custom',
    quizWeakWeight: '4',
    quizMasteredWeight: '0.2',
  };
  const v1 = parseBackup(JSON.stringify(exportPayload({ prefs }, 1700000000000)));
  assert.equal(v1.ok, true);
  assert.deepEqual(v1.data.prefs, prefs);

  const badV1 = parseBackup(JSON.stringify(exportPayload({ prefs: { quizFreqPreset: 'hacked' } }, 1700000000000)));
  assert.equal(badV1.ok, false);

  const v2Raw = exportLearningBackup({ prefs }, 1700000000000);
  const v2 = parseLearningBackup(JSON.stringify(v2Raw));
  assert.equal(v2.ok, true);
  assert.deepEqual(v2.data.prefs, prefs);
});
