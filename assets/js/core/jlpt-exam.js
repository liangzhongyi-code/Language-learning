/**
 * OK JLPT 風格檢定模擬考核心邏輯（純函式，不碰 DOM 或瀏覽器全域）。
 *
 * 負責：
 * - 依模擬卷設定（N5 言語知識、N5 綜合含閱讀、N1 讀解）組裝有序的分區考卷；
 * - 延後計分：交卷後一次批改，輸出 180 分制換算總分、分科目 60 分制得分、
 *   基準分／合格線判定、逐題回顧分組與錯題清單；
 * - 依本次錯題與未作答題，一鍵組裝「錯題重做卷」。
 */

import { JLPT_MONDAI, JLPT_READING_TYPES, jlptMondaiOf, jlptReadingTypeOf } from './jlpt-mondai.js';
import { shuffle } from './shuffle.js';

/**
 * 模擬卷定義。
 * passLine 與 sectionMin 依 JLPT 官方標準（N5 總分 80/180、N1 總分 100/180，單科基準 19/60）。
 * 題庫尚無聽力音檔，因此聽力一律誠實標註「未測」，不虛構分數。
 */
export const EXAM_PRESETS = [
  {
    id: 'n5-lang',
    level: 1,
    levelLabel: 'N5',
    title: 'N5 言語知識模擬卷',
    subtitle: '文字語彙（漢字讀法・表記・文脈・類義）＋ 文法形式',
    passLine: 80,
    sectionMin: 19,
    defaultMinutes: 25,
    counts: { short: 15, standard: 30, full: 50 },
    needs: ['jlpt1'],
  },
  {
    id: 'n5-full',
    level: 1,
    levelLabel: 'N5',
    title: 'N5 綜合模擬卷（含閱讀）',
    subtitle: '文字語彙 ＋ 文法 ＋ 閱讀短文，完整體驗分科成績單',
    passLine: 80,
    sectionMin: 19,
    defaultMinutes: 40,
    counts: { short: 20, standard: 32, full: 44 },
    needs: ['jlpt1', 'readings'],
  },
  {
    id: 'n1-reading',
    level: 5,
    levelLabel: 'N1',
    title: 'N1 讀解專項模擬卷',
    subtitle: '短文・中文・長文・統合理解・主張理解・情報檢索',
    passLine: 100,
    sectionMin: 19,
    defaultMinutes: 35,
    counts: { short: 8, standard: 15, full: 25 },
    needs: ['jlpt5'],
  },
];

/**
 * 考卷題量檔位。
 */
export const EXAM_SIZES = [
  { id: 'short', label: '精簡卷', note: '快速暖身' },
  { id: 'standard', label: '標準卷', note: '推薦長度' },
  { id: 'full', label: '加長卷', note: '耐力訓練' },
];

/**
 * 成績單固定顯示的三個 JLPT 科目列（未出題的科目誠實標註未測）。
 */
export const EXAM_SUBJECTS = [
  { key: 'lang', label: '言語知識', tone: 'lang' },
  { key: 'reading', label: '閱讀', tone: 'reading' },
  { key: 'listening', label: '聽力', tone: 'listening' },
];

/**
 * 依 presetId 取得模擬卷定義；找不到時退回第一份。
 */
export function presetOf(presetId) {
  return EXAM_PRESETS.find((p) => p.id === presetId) ?? EXAM_PRESETS[0];
}

/**
 * 將 N5 單題轉成考卷題目格式。
 */
function toJlptSingleItem(item, rng) {
  const meta = jlptMondaiOf(item.section, item.mondai);
  const groupId = item.section === 'bunpou' ? 'grammar' : 'vocab';
  const groupLabel = item.section === 'bunpou' ? '文法' : '文字語彙';
  return {
    id: item.id,
    kind: 'jlpt-single',
    subjectKey: 'lang',
    groupId,
    groupLabel,
    mondaiLabel: meta ? `問題${meta.mondai} ${meta.label}` : `${item.section}-${item.mondai}`,
    ask: meta?.ask ?? '',
    askZh: meta?.askZh ?? '',
    stem: item.stem,
    underline: item.underline ?? null,
    passage: null,
    passageA: null,
    passageB: null,
    passageTitle: null,
    translation: null,
    options: shuffle(item.options, rng),
    answer: item.answer,
    note: item.note ?? '',
    optionExplains: null,
    speakText: item.stem.replace(/（　　）/g, item.answer),
  };
}

/**
 * 將站內日文閱讀短文（ja-readings）展平為考卷閱讀題組。
 */
function toReadingItems(readings, targetCount, rng) {
  const ordered = shuffle(readings, rng);
  const picked = [];
  for (const passage of ordered) {
    if (picked.length >= targetCount) break;
    for (const q of passage.questions) {
      if (picked.length >= targetCount) break;
      const correctOpt = q.options.find((o) => o.correct);
      const rawOpts = shuffle(q.options, rng);
      picked.push({
        id: q.id,
        kind: 'reading',
        subjectKey: 'reading',
        groupId: 'reading',
        groupLabel: '閱讀',
        mondaiLabel: `閱讀短文・${passage.title}`,
        ask: '次の文章を読んで、質問に答えてください。',
        askZh: q.ask?.zh ?? '',
        stem: q.ask?.target ?? q.ask?.zh ?? '',
        underline: null,
        passage: passage.passage,
        passageA: null,
        passageB: null,
        passageTitle: passage.title,
        translation: passage.translation ?? null,
        options: rawOpts.map((o) => o.target),
        answer: correctOpt?.target ?? rawOpts[0]?.target ?? '',
        note: q.note ?? '',
        optionExplains: null,
        speakText: passage.passage,
      });
    }
  }
  return picked;
}

/**
 * 將 N1 讀解短文組（jlptReading）依官方問題號順序組裝為考卷題目。
 */
function toJlptReadingItems(sets, targetCount, rng) {
  const byType = new Map();
  for (const t of JLPT_READING_TYPES) byType.set(t.type, []);
  for (const s of sets) {
    if (byType.has(s.type)) byType.get(s.type).push(s);
  }
  const picked = [];
  const typeOrder = JLPT_READING_TYPES.map((t) => t.type);
  const shuffledByType = new Map(typeOrder.map((type) => [type, shuffle(byType.get(type) || [], rng)]));
  const cursors = new Map(typeOrder.map((type) => [type, 0]));

  /**
   * 輪流從各讀解大問抽文章，讓一份考卷涵蓋多種讀解題型，同時保有同一篇文章的小題連在一起。
   */
  let progressed = true;
  while (picked.length < targetCount && progressed) {
    progressed = false;
    for (const type of typeOrder) {
      if (picked.length >= targetCount) break;
      const pool = shuffledByType.get(type);
      const idx = cursors.get(type);
      if (idx >= pool.length) continue;
      cursors.set(type, idx + 1);
      progressed = true;
      const set = pool[idx];
      const meta = jlptReadingTypeOf(set.type);
      const mondaiNum = meta?.mondaiByLevel?.[set.level];
      const mondaiLabel = meta
        ? (mondaiNum ? `問題${mondaiNum} ${meta.label}` : meta.label)
        : `讀解 ${set.type}`;
      for (const q of set.questions) {
        if (picked.length >= targetCount) break;
        const pairs = q.options.map((text, i) => ({
          text,
          explain: Array.isArray(q.explain) ? (q.explain[i] ?? '') : '',
        }));
        const arranged = meta?.shuffle === false ? pairs : shuffle(pairs, rng);
        const explainMap = {};
        for (const p of arranged) explainMap[p.text] = p.explain;
        picked.push({
          id: q.id,
          kind: 'jlpt-reading',
          subjectKey: 'reading',
          groupId: `dokkai-${set.type}`,
          groupLabel: meta?.label ?? '讀解',
          mondaiLabel,
          ask: meta?.ask ?? '',
          askZh: meta?.askZh ?? '',
          stem: q.ask,
          underline: set.underline ?? null,
          passage: set.passage ?? null,
          passageA: set.passageA ?? null,
          passageB: set.passageB ?? null,
          passageTitle: null,
          translation: null,
          options: arranged.map((p) => p.text),
          answer: q.answer,
          note: explainMap[q.answer] ?? '',
          optionExplains: explainMap,
          speakText: q.ask,
        });
      }
    }
  }

  /**
   * 最後依 JLPT 讀解大問順序排列，維持題號由問題 8 到問題 13 遞增。
   */
  const orderOf = (groupId) => {
    const i = JLPT_READING_TYPES.findIndex((t) => t.key === groupId);
    return i < 0 ? 99 : i;
  };
  picked.sort((a, b) => orderOf(a.groupId) - orderOf(b.groupId));
  return picked;
}

/**
 * 依題型比例從 N5 言語知識題庫抽題，並按官方問題順序排列。
 */
function sampleN5Lang(jlptN5, vocabCount, grammarCount, rng) {
  const byKey = new Map(JLPT_MONDAI.map((m) => [m.key, []]));
  for (const item of jlptN5) {
    const key = `${item.section}-${item.mondai}`;
    if (byKey.has(key)) byKey.get(key).push(item);
  }
  const vocabKeys = ['moji-1', 'moji-2', 'goi-3', 'goi-4'];
  const pickedVocab = [];
  const basePerKey = Math.floor(vocabCount / vocabKeys.length);
  let remainder = vocabCount - basePerKey * vocabKeys.length;
  const leftover = [];
  for (const key of vocabKeys) {
    const shuffled = shuffle(byKey.get(key) || [], rng);
    const take = basePerKey + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    pickedVocab.push(...shuffled.slice(0, take));
    leftover.push(...shuffled.slice(take));
  }
  if (pickedVocab.length < vocabCount && leftover.length) {
    pickedVocab.push(...shuffle(leftover, rng).slice(0, vocabCount - pickedVocab.length));
  }
  const keyOrder = (item) => JLPT_MONDAI.findIndex((m) => m.section === item.section && m.mondai === item.mondai);
  pickedVocab.sort((a, b) => keyOrder(a) - keyOrder(b));

  const grammarPool = shuffle(byKey.get('bunpou-1') || [], rng);
  const pickedGrammar = grammarPool.slice(0, grammarCount);

  return [
    ...pickedVocab.map((item) => toJlptSingleItem(item, rng)),
    ...pickedGrammar.map((item) => toJlptSingleItem(item, rng)),
  ];
}

/**
 * 組裝一份完整的模擬考卷。
 */
export function buildExamPaper({
  presetId = 'n5-lang',
  size = 'standard',
  timeLimitMin = null,
  jlptN5 = [],
  readings = [],
  jlptN1Reading = [],
  rng = Math.random,
} = {}) {
  const preset = presetOf(presetId);
  const sizeKey = Object.prototype.hasOwnProperty.call(preset.counts, size) ? size : 'standard';
  const targetCount = preset.counts[sizeKey];
  let items = [];

  if (preset.id === 'n5-lang') {
    const grammarCount = Math.max(4, Math.round(targetCount * 0.34));
    const vocabCount = Math.max(4, targetCount - grammarCount);
    items = sampleN5Lang(jlptN5, vocabCount, grammarCount, rng);
  } else if (preset.id === 'n5-full') {
    const readingCount = Math.min(readings.reduce((sum, r) => sum + r.questions.length, 0), Math.max(8, Math.round(targetCount * 0.35)));
    const langTotal = Math.max(8, targetCount - readingCount);
    const grammarCount = Math.max(4, Math.round(langTotal * 0.34));
    const vocabCount = Math.max(4, langTotal - grammarCount);
    items = [
      ...sampleN5Lang(jlptN5, vocabCount, grammarCount, rng),
      ...toReadingItems(readings, readingCount, rng),
    ];
  } else if (preset.id === 'n1-reading') {
    items = toJlptReadingItems(jlptN1Reading, targetCount, rng);
  }

  const questions = items.map((q, idx) => ({ ...q, number: idx + 1 }));
  const minutes = timeLimitMin === 0
    ? 0
    : (Number.isFinite(timeLimitMin) && timeLimitMin > 0 ? timeLimitMin : preset.defaultMinutes);

  return {
    id: `${preset.id}-${sizeKey}`,
    presetId: preset.id,
    levelLabel: preset.levelLabel,
    title: preset.title,
    size: sizeKey,
    passLine: preset.passLine,
    sectionMin: preset.sectionMin,
    timeLimitSec: minutes * 60,
    isRetry: false,
    questions,
  };
}

/**
 * 依據已批改的成績，把答錯與未作答的題目抽出成為「錯題重做卷」。
 */
export function buildRetryPaper(paper, graded, rng = Math.random) {
  const wrongSet = new Set(graded.wrongIndices);
  const picked = paper.questions
    .filter((_, idx) => wrongSet.has(idx))
    .map((q, idx) => ({
      ...q,
      options: q.groupId === 'dokkai-joho' ? [...q.options] : shuffle(q.options, rng),
      number: idx + 1,
    }));
  return {
    ...paper,
    id: `${paper.id}-retry`,
    title: `${paper.title}（錯題重做）`,
    timeLimitSec: 0,
    isRetry: true,
    questions: picked,
  };
}

/**
 * 批改整份模擬考卷，產出成績單資料。
 */
export function gradeExam(paper, answers = {}, elapsedSec = 0) {
  const questions = paper?.questions ?? [];
  const items = questions.map((q, index) => {
    const chosen = Object.prototype.hasOwnProperty.call(answers, index) ? answers[index] : null;
    const status = chosen === null || chosen === undefined || chosen === ''
      ? 'unanswered'
      : (chosen === q.answer ? 'correct' : 'wrong');
    return {
      index,
      number: q.number ?? index + 1,
      id: q.id,
      subjectKey: q.subjectKey,
      groupId: q.groupId,
      groupLabel: q.groupLabel,
      chosen,
      answer: q.answer,
      status,
    };
  });

  const total = items.length;
  const correctCount = items.filter((i) => i.status === 'correct').length;
  const wrongCount = items.filter((i) => i.status === 'wrong').length;
  const unansweredCount = items.filter((i) => i.status === 'unanswered').length;
  const wrongIndices = items.filter((i) => i.status !== 'correct').map((i) => i.index);
  const accuracyPct = total ? Math.round((correctCount / total) * 100) : 0;
  const scaled180 = total ? Math.round((correctCount / total) * 180) : 0;

  const subjects = EXAM_SUBJECTS.map((sub) => {
    const subItems = items.filter((i) => i.subjectKey === sub.key);
    const subTotal = subItems.length;
    const subCorrect = subItems.filter((i) => i.status === 'correct').length;
    const tested = subTotal > 0;
    const scaled60 = tested ? Math.round((subCorrect / subTotal) * 60) : null;
    const passedMin = !tested || subTotal < 4 ? true : scaled60 >= paper.sectionMin;
    return {
      ...sub,
      tested,
      total: subTotal,
      correct: subCorrect,
      scaled60,
      passedMin,
    };
  });

  /**
   * 逐題回顧分組：維持題號出現順序。
   */
  const groupOrder = [];
  const groupMap = new Map();
  for (const item of items) {
    if (!groupMap.has(item.groupId)) {
      const entry = { id: item.groupId, label: item.groupLabel, items: [], correct: 0, total: 0 };
      groupMap.set(item.groupId, entry);
      groupOrder.push(entry);
    }
    const group = groupMap.get(item.groupId);
    group.items.push(item);
    group.total += 1;
    if (item.status === 'correct') group.correct += 1;
  }

  const testedSubjects = subjects.filter((s) => s.tested);
  const allMinPassed = testedSubjects.every((s) => s.passedMin);
  const passLine = paper.passLine ?? 80;
  const delta = scaled180 - passLine;
  const passed = total > 0 && scaled180 >= passLine && allMinPassed;
  const failReason = passed
    ? null
    : (scaled180 < passLine ? 'total' : 'section-min');

  return {
    total,
    correctCount,
    wrongCount,
    unansweredCount,
    wrongTotal: wrongIndices.length,
    wrongIndices,
    accuracyPct,
    scaled180,
    passLine,
    sectionMin: paper.sectionMin ?? 19,
    delta,
    passed,
    failReason,
    elapsedSec: Math.max(0, Math.round(elapsedSec)),
    subjects,
    groups: groupOrder,
    items,
  };
}

/**
 * 將秒數格式化為 MM:SS。
 */
export function formatDuration(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
