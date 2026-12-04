/**
 * 自由測驗的出題頻率權重計算與無放回加權抽樣（純函式、不碰 DOM）。
 *
 * 讓使用者可依學習狀態調整「易錯題加權」與「已答對題降權」：
 *   - 沒作答過的新題基準權重固定為 1。
 *   - 曾答錯且尚未練熟（未達 SRS 畢業盒）的題目依 weakWeight 加權，並按錯誤率微調。
 *   - 已練熟或曾無錯答對的題目依 masteredWeight 降權（答對一次溫和下降、兩次以上或畢業套滿降權）。
 *   - 權重一律保留下限，不把任何合法題目歸零，避免題庫較小時抽不出題。
 */

import { isGraduated } from './srs.js';
import { sample } from './shuffle.js';

/**
 * 可選的預設出題頻率模式。
 */
export const FREQUENCY_PRESETS = Object.freeze([
  {
    value: 'balanced',
    label: '均衡',
    note: '易錯題加權 2.5×、已答對題降至 0.5×，兼顧弱點複習與新題。',
    weakWeight: '2.5',
    masteredWeight: '0.5',
  },
  {
    value: 'weak',
    label: '加強易錯',
    note: '易錯題加權 4.5×、已答對題降至 0.3×，集中攻克常錯題。',
    weakWeight: '4.5',
    masteredWeight: '0.3',
  },
  {
    value: 'fresh',
    label: '少出已對',
    note: '已答對題大幅降至 0.2×、易錯題 2×，優先多練新題與不熟題。',
    weakWeight: '2',
    masteredWeight: '0.2',
  },
  {
    value: 'random',
    label: '完全隨機',
    note: '所有題目權重相同（1×），維持純均勻隨機抽題。',
    weakWeight: '1',
    masteredWeight: '1',
  },
]);

/**
 * 偏好設定允許儲存的模式與倍率離散值（供 prefs 與備份白名單共用）。
 */
export const FREQUENCY_PRESET_VALUES = Object.freeze([
  ...FREQUENCY_PRESETS.map((preset) => preset.value),
  'custom',
]);

export const WEAK_WEIGHT_STEPS = Object.freeze(['1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5']);
export const MASTERED_WEIGHT_STEPS = Object.freeze(['0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8', '0.9', '1']);

const DEFAULT_PRESET = FREQUENCY_PRESETS[0];

/**
 * 將倍率字串或數字正規化到允許的步進清單內；不合法時回傳預設字串。
 */
function snapStep(value, steps, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  let best = fallback;
  let bestDiff = Infinity;
  for (const step of steps) {
    const diff = Math.abs(Number(step) - num);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = step;
    }
  }
  return best;
}

/**
 * 依倍率反查是否剛好對應某組預設模式；沒有就回傳 'custom'。
 */
export function matchFrequencyPreset(weakWeight, masteredWeight) {
  const weak = snapStep(weakWeight, WEAK_WEIGHT_STEPS, DEFAULT_PRESET.weakWeight);
  const mastered = snapStep(masteredWeight, MASTERED_WEIGHT_STEPS, DEFAULT_PRESET.masteredWeight);
  const found = FREQUENCY_PRESETS.find((preset) => preset.weakWeight === weak && preset.masteredWeight === mastered);
  return found ? found.value : 'custom';
}

/**
 * 正規化出題頻率偏好，確保 UI、備份與抽題引擎拿到一致的數值。
 */
export function normalizeQuizFrequency(prefs = {}) {
  const rawPreset = FREQUENCY_PRESET_VALUES.includes(prefs?.quizFreqPreset)
    ? prefs.quizFreqPreset
    : DEFAULT_PRESET.value;
  if (rawPreset !== 'custom') {
    const preset = FREQUENCY_PRESETS.find((item) => item.value === rawPreset) || DEFAULT_PRESET;
    return {
      quizFreqPreset: preset.value,
      quizWeakWeight: preset.weakWeight,
      quizMasteredWeight: preset.masteredWeight,
      weakWeight: Number(preset.weakWeight),
      masteredWeight: Number(preset.masteredWeight),
    };
  }
  const quizWeakWeight = snapStep(prefs?.quizWeakWeight, WEAK_WEIGHT_STEPS, DEFAULT_PRESET.weakWeight);
  const quizMasteredWeight = snapStep(prefs?.quizMasteredWeight, MASTERED_WEIGHT_STEPS, DEFAULT_PRESET.masteredWeight);
  const quizFreqPreset = matchFrequencyPreset(quizWeakWeight, quizMasteredWeight);
  return {
    quizFreqPreset,
    quizWeakWeight,
    quizMasteredWeight,
    weakWeight: Number(quizWeakWeight),
    masteredWeight: Number(quizMasteredWeight),
  };
}

/**
 * 計算單一題目的出題權重。
 * 未作答過的新題固定為 1；完全隨機（兩倍率皆為 1）時全體皆為 1。
 */
export function itemWeight(record, frequency) {
  const { weakWeight, masteredWeight } = normalizeQuizFrequency(frequency);
  if (weakWeight === 1 && masteredWeight === 1) return 1;
  const n = Number(record?.n) || 0;
  if (!Number.isFinite(n) || n <= 0) return 1;
  const w = Math.max(0, Number(record?.w) || 0);
  const graduated = isGraduated(record);

  if (w > 0 && !graduated) {
    const errorRatio = Math.min(1, w / n);
    /* 曾錯但未畢業：依錯誤率在「基礎加權」與「滿倍率」之間平滑放大 */
    const weight = 1 + (weakWeight - 1) * (0.6 + 0.4 * errorRatio);
    return Math.max(0.05, Math.min(10, weight));
  }

  if (graduated || (w === 0 && n >= 2)) {
    return Math.max(0.05, Math.min(10, masteredWeight));
  }

  /* 只答對一次、還未滿熟練門檻：溫和降權，落在 1 與 masteredWeight 中間 */
  return Math.max(0.05, Math.min(10, 0.5 + 0.5 * masteredWeight));
}

/**
 * 為一批題目建立 { [id]: weight } 權重表。
 * 若目前設定為完全隨機或無任何進度紀錄，回傳 null 讓測驗引擎走原本的純隨機路徑。
 */
export function buildItemWeights(progress, frequency) {
  const norm = normalizeQuizFrequency(frequency);
  if (norm.weakWeight === 1 && norm.masteredWeight === 1) return null;
  const items = progress?.items;
  if (!items || typeof items !== 'object') return null;
  const entries = Object.entries(items);
  if (!entries.length) return null;
  const weights = {};
  let hasNonUnit = false;
  for (const [id, record] of entries) {
    const weight = itemWeight(record, norm);
    if (weight !== 1) {
      weights[id] = weight;
      hasNonUnit = true;
    }
  }
  return hasNonUnit ? weights : null;
}

/**
 * Efraimidis-Spirakis 無放回加權抽樣。
 * 每個項目依 key = -ln(U) / weight 排序取前 count 筆，權重越高越容易被抽到且絕不重複。
 */
export function weightedSample(list, count, weightOf, rng = Math.random) {
  if (!Array.isArray(list) || count <= 0) return [];
  const take = Math.min(count, list.length);
  if (typeof weightOf !== 'function') return sample(list, take, rng);

  const scored = list.map((item, index) => {
    const rawWeight = Number(weightOf(item));
    const weight = Number.isFinite(rawWeight) && rawWeight > 0 ? rawWeight : 1;
    const u = Math.min(1 - 1e-12, Math.max(1e-12, Number(rng())));
    return { item, key: -Math.log(u) / weight, index };
  });
  scored.sort((a, b) => (a.key !== b.key ? a.key - b.key : a.index - b.index));
  return scored.slice(0, take).map((entry) => entry.item);
}

/**
 * 給設定畫面與外觀面板共用的目前倍率摘要文字。
 */
export function frequencySummary(prefs) {
  const norm = normalizeQuizFrequency(prefs);
  if (norm.weakWeight === 1 && norm.masteredWeight === 1) {
    return '所有題目權重相同（1×），純隨機出題。';
  }
  return `易錯題 ${norm.quizWeakWeight}× · 新題 1× · 已答對題 ${norm.quizMasteredWeight}×`;
}
