/**
 * 多鄰國風格口說關卡核心邏輯（純函式，不碰 DOM 或瀏覽器全域）。
 *
 * 支援英文（逐字對齊＋縮寫展開）與日文（複用 shadow-compare 的原文／假名雙參照比對），
 * 並負責組裝口說關卡題組與結算統計。
 *
 * 注意：語音辨識結果受口音、麥克風與辨識引擎影響，只能反映「系統是否聽懂你說的句子」，
 * 並不等於專業發音評分；畫面文案須保持誠實。
 */

import { compareSpeech } from './shadow-compare.js';
import { shuffle } from './shuffle.js';

export const SPEAKING_PASS_THRESHOLD = 0.75;
export const SPEAKING_PERFECT_THRESHOLD = 0.92;
export const SPEAKING_CLOSE_THRESHOLD = 0.55;

export const SPEAKING_COUNTS = [5, 8, 12];

const EN_CONTRACTIONS = new Map([
  ["i'm", ['i', 'am']],
  ["you're", ['you', 'are']],
  ["we're", ['we', 'are']],
  ["they're", ['they', 'are']],
  ["he's", ['he', 'is']],
  ["she's", ['she', 'is']],
  ["it's", ['it', 'is']],
  ["that's", ['that', 'is']],
  ["there's", ['there', 'is']],
  ["don't", ['do', 'not']],
  ["doesn't", ['does', 'not']],
  ["didn't", ['did', 'not']],
  ["isn't", ['is', 'not']],
  ["aren't", ['are', 'not']],
  ["wasn't", ['was', 'not']],
  ["weren't", ['were', 'not']],
  ["won't", ['will', 'not']],
  ["can't", ['cannot']],
  ["couldn't", ['could', 'not']],
  ["haven't", ['have', 'not']],
  ["hasn't", ['has', 'not']],
  ["i've", ['i', 'have']],
  ["i'll", ['i', 'will']],
  ["we'll", ['we', 'will']],
]);

/**
 * 將英文句子切成正規化詞元陣列（小寫、展開常見縮寫、移除標點）。
 */
export function tokenizeEnglish(text) {
  const cleaned = String(text || '')
    .normalize('NFKC')
    .replace(/[’`]/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .replace(/-/g, ' ');
  const rawWords = cleaned.split(/\s+/).filter(Boolean);
  const tokens = [];
  for (const raw of rawWords) {
    const trimmed = raw.replace(/^'+|'+$/g, '');
    if (!trimmed) continue;
    if (EN_CONTRACTIONS.has(trimmed)) {
      tokens.push(...EN_CONTRACTIONS.get(trimmed));
    } else if (trimmed === 'cannot') {
      tokens.push('cannot');
    } else {
      tokens.push(trimmed);
    }
  }
  return tokens;
}

/**
 * 保留原文顯示用字詞，但以正規化詞元做最長共同子序列對齊。
 */
function alignWords(refDisplayWords, refNormWords, heardNormWords) {
  const a = refNormWords;
  const b = heardNormWords;
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const matched = new Array(a.length).fill(false);
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) {
      matched[i] = true;
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i += 1;
    else j += 1;
  }
  const denom = a.length + b.length;
  const score = denom ? (2 * dp[0][0]) / denom : 0;
  return {
    score,
    tokens: refDisplayWords.map((word, idx) => ({ text: word, ok: matched[idx] ?? false })),
  };
}

/**
 * 英文口說比對：逐字對齊並展開常見縮寫（例如 I'm / I am）。
 */
export function compareEnglishSpeech({ heard, target }) {
  const displayWords = String(target || '').trim().split(/\s+/).filter(Boolean);
  /**
   * 建出「顯示字詞 → 正規化比對詞元」對應；目標句若有縮寫，也展開為同長度或逐詞對齊。
   */
  const expandedPairs = [];
  for (const word of displayWords) {
    const pieces = tokenizeEnglish(word);
    if (!pieces.length) continue;
    if (pieces.length === 1) {
      expandedPairs.push({ display: word, norm: pieces[0] });
    } else {
      for (const p of pieces) expandedPairs.push({ display: p, norm: p });
    }
  }
  const refDisplay = expandedPairs.map((p) => p.display);
  const refNorm = expandedPairs.map((p) => p.norm);
  const rawCandidates = (Array.isArray(heard) ? heard : [heard])
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  let best = {
    score: 0,
    heard: '',
    tokens: refDisplay.map((text) => ({ text, ok: false })),
  };
  for (const candidate of rawCandidates) {
    const heardTokens = tokenizeEnglish(candidate);
    if (!heardTokens.length) continue;
    const aligned = alignWords(refDisplay, refNorm, heardTokens);
    if (aligned.score > best.score || (!best.heard && candidate)) {
      best = { score: aligned.score, heard: candidate, tokens: aligned.tokens };
    }
  }
  const rounded = Math.round(best.score * 100) / 100;
  const verdict = rounded >= SPEAKING_PERFECT_THRESHOLD
    ? 'perfect'
    : rounded >= SPEAKING_PASS_THRESHOLD
      ? 'good'
      : rounded >= SPEAKING_CLOSE_THRESHOLD
        ? 'close'
        : 'retry';
  return {
    score: rounded,
    scorePct: Math.round(rounded * 100),
    passed: rounded >= SPEAKING_PASS_THRESHOLD,
    verdict,
    heard: best.heard,
    tokens: best.tokens,
    unit: 'word',
  };
}

/**
 * 統一的英／日文口說嘗試評定入口。
 */
export function evaluateSpeakingAttempt({ lang = 'ja', heard, target, reading = '' }) {
  if (lang === 'en') {
    return compareEnglishSpeech({ heard, target });
  }
  const rawList = (Array.isArray(heard) ? heard : [heard]).map((s) => String(s || '').trim()).filter(Boolean);
  const result = compareSpeech({ heard: rawList, target, reading });
  const verdict = result.score >= SPEAKING_PERFECT_THRESHOLD
    ? 'perfect'
    : result.score >= SPEAKING_PASS_THRESHOLD
      ? 'good'
      : result.score >= SPEAKING_CLOSE_THRESHOLD
        ? 'close'
        : 'retry';
  return {
    score: result.score,
    scorePct: Math.round(result.score * 100),
    passed: result.score >= SPEAKING_PASS_THRESHOLD,
    verdict,
    heard: rawList[0] || result.heard || '',
    reference: result.reference,
    tokens: result.chars.map((c) => ({ text: c.ch, ok: c.ok })),
    unit: 'char',
  };
}

/**
 * 從句型題庫抽取一局口說關卡。
 */
export function buildSpeakingDeck({ lang = 'ja', sentences = [], level = 'all', count = 8, rng = Math.random } = {}) {
  const pool = sentences.filter((s) => {
    if (!s?.target) return false;
    if (level === 'all') return true;
    return Number(s.level) === Number(level);
  });
  const take = Math.min(pool.length, Math.max(1, Number(count) || 8));
  const picked = shuffle(pool, rng).slice(0, take).map((s, idx) => ({
    index: idx,
    id: s.id,
    zh: s.zh || '',
    target: s.target,
    reading: s.reading || s.target,
    note: s.note || '',
    level: s.level ?? 1,
    category: s.category || '',
  }));
  return {
    lang,
    level,
    total: picked.length,
    items: picked,
  };
}

/**
 * 統計一局口說關卡的完成結果與待加強句子。
 */
export function summarizeSpeakingQuest(items = [], records = {}) {
  let passedCount = 0;
  let selfPassedCount = 0;
  let skippedCount = 0;
  let scoreSum = 0;
  let scoredCount = 0;
  const retryItems = [];

  for (const item of items) {
    const rec = records[item.index];
    if (!rec || rec.status === 'skipped') {
      skippedCount += 1;
      retryItems.push({ ...item, record: rec ?? { status: 'skipped', bestScorePct: 0 } });
      continue;
    }
    if (rec.status === 'passed') {
      passedCount += 1;
      scoreSum += Number(rec.bestScorePct) || 0;
      scoredCount += 1;
    } else if (rec.status === 'manual') {
      selfPassedCount += 1;
    } else {
      retryItems.push({ ...item, record: rec });
    }
  }

  return {
    total: items.length,
    passedCount,
    selfPassedCount,
    completedCount: passedCount + selfPassedCount,
    skippedCount,
    avgScorePct: scoredCount ? Math.round(scoreSum / scoredCount) : null,
    retryItems,
  };
}
