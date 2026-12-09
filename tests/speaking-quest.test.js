/**
 * 多鄰國風格口說關卡核心（core/speaking-quest.js）單元測試。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tokenizeEnglish,
  evaluateSpeakingAttempt,
  buildSpeakingDeck,
  summarizeSpeakingQuest,
} from '../assets/js/core/speaking-quest.js';
import { sentences as enSentences } from '../assets/js/data/catalog/en-sentences.js';
import { sentences as jaSentences } from '../assets/js/data/catalog/ja-sentences.js';

const fixedRng = () => 0.31;

test('tokenizeEnglish 正確展開英文常見縮寫與正規化標點', () => {
  assert.deepEqual(tokenizeEnglish("I'm drinking coffee!"), ['i', 'am', 'drinking', 'coffee']);
  assert.deepEqual(tokenizeEnglish("She doesn't watch TV."), ['she', 'does', 'not', 'watch', 'tv']);
  assert.deepEqual(tokenizeEnglish("I can't go."), ['i', 'cannot', 'go']);
});

test('英文口說比對支援縮寫互通、逐字標示與門檻判定', () => {
  const contraction = evaluateSpeakingAttempt({
    lang: 'en',
    heard: "I don't drink coffee",
    target: 'I do not drink coffee',
  });
  assert.equal(contraction.passed, true);
  assert.equal(contraction.verdict, 'perfect');
  assert.equal(contraction.scorePct, 100);
  assert.ok(contraction.tokens.every((t) => t.ok));

  const partial = evaluateSpeakingAttempt({
    lang: 'en',
    heard: 'I drink tea',
    target: 'I drink coffee every day',
  });
  assert.equal(partial.passed, false);
  assert.equal(partial.tokens.find((t) => t.text === 'drink').ok, true);
  assert.equal(partial.tokens.find((t) => t.text === 'coffee').ok, false);

  const empty = evaluateSpeakingAttempt({
    lang: 'en',
    heard: '',
    target: 'She has a cat',
  });
  assert.equal(empty.passed, false);
  assert.equal(empty.scorePct, 0);
  assert.ok(empty.tokens.every((t) => !t.ok));
});

test('日文口說比對同時比對原句漢字與假名讀音', () => {
  const byKanji = evaluateSpeakingAttempt({
    lang: 'ja',
    heard: '私はコーヒーを飲みます',
    target: '私はコーヒーを飲みます',
    reading: 'わたしはコーヒーをのみます',
  });
  assert.equal(byKanji.passed, true);
  assert.equal(byKanji.verdict, 'perfect');

  const byKana = evaluateSpeakingAttempt({
    lang: 'ja',
    heard: 'わたしはコーヒーをのみます',
    target: '私はコーヒーを飲みます',
    reading: 'わたしはコーヒーをのみます',
  });
  assert.equal(byKana.passed, true);
  assert.equal(byKana.scorePct, 100);

  const miss = evaluateSpeakingAttempt({
    lang: 'ja',
    heard: 'おはようございます',
    target: '私はコーヒーを飲みます',
    reading: 'わたしはコーヒーをのみます',
  });
  assert.equal(miss.passed, false);
  assert.equal(miss.verdict, 'retry');
});

test('buildSpeakingDeck 與 summarizeSpeakingQuest 正確篩選難度與統計結算', () => {
  const enDeck = buildSpeakingDeck({ lang: 'en', sentences: enSentences, level: 1, count: 5, rng: fixedRng });
  assert.equal(enDeck.total, 5);
  assert.ok(enDeck.items.every((it) => it.level === 1));

  const jaDeck = buildSpeakingDeck({ lang: 'ja', sentences: jaSentences, level: 'all', count: 8, rng: fixedRng });
  assert.equal(jaDeck.total, 8);

  const summary = summarizeSpeakingQuest(enDeck.items, {
    0: { status: 'passed', bestScorePct: 100 },
    1: { status: 'passed', bestScorePct: 80 },
    2: { status: 'manual', bestScorePct: 100 },
    3: { status: 'skipped', bestScorePct: 0 },
    4: { status: 'retry', bestScorePct: 50 },
  });
  assert.equal(summary.passedCount, 2);
  assert.equal(summary.selfPassedCount, 1);
  assert.equal(summary.completedCount, 3);
  assert.equal(summary.skippedCount, 1);
  assert.equal(summary.avgScorePct, 90);
  assert.equal(summary.retryItems.length, 2);
});
