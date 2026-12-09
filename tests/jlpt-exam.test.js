/**
 * OK JLPT 模擬檢定核心（core/jlpt-exam.js）單元測試。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EXAM_PRESETS,
  buildExamPaper,
  buildRetryPaper,
  gradeExam,
  formatDuration,
} from '../assets/js/core/jlpt-exam.js';
import { jlpt as jlptN5 } from '../assets/js/data/catalog/ja-jlpt-1.js';
import { readings as jaReadings } from '../assets/js/data/catalog/ja-readings.js';
import { jlptReading as jlptN1Reading } from '../assets/js/data/catalog/ja-jlpt-5.js';

const fixedRng = () => 0.42;

test('buildExamPaper 可正確組裝 N5 言語知識、N5 綜合含閱讀與 N1 讀解三種模擬卷', () => {
  assert.equal(EXAM_PRESETS.length, 3);

  const n5Lang = buildExamPaper({ presetId: 'n5-lang', size: 'standard', jlptN5, rng: fixedRng });
  assert.equal(n5Lang.questions.length, 30);
  assert.equal(n5Lang.passLine, 80);
  assert.equal(n5Lang.timeLimitSec, 25 * 60);
  assert.ok(n5Lang.questions.every((q, i) => q.number === i + 1 && q.options.includes(q.answer)));
  /* 文字語彙應排在文法之前 */
  const firstGrammar = n5Lang.questions.findIndex((q) => q.groupId === 'grammar');
  const lastVocab = n5Lang.questions.map((q) => q.groupId).lastIndexOf('vocab');
  assert.ok(firstGrammar > lastVocab && lastVocab >= 0);

  const n5Full = buildExamPaper({
    presetId: 'n5-full',
    size: 'short',
    timeLimitMin: 0,
    jlptN5,
    readings: jaReadings,
    rng: fixedRng,
  });
  assert.equal(n5Full.questions.length, 20);
  assert.equal(n5Full.timeLimitSec, 0);
  assert.ok(n5Full.questions.some((q) => q.subjectKey === 'lang'));
  assert.ok(n5Full.questions.some((q) => q.subjectKey === 'reading' && q.passage));

  const n1Read = buildExamPaper({
    presetId: 'n1-reading',
    size: 'short',
    jlptN1Reading,
    rng: fixedRng,
  });
  assert.equal(n1Read.questions.length, 8);
  assert.equal(n1Read.passLine, 100);
  assert.ok(n1Read.questions.every((q) => q.subjectKey === 'reading' && (q.passage || (q.passageA && q.passageB))));
});

test('gradeExam 計算 180 分制、合格線、單科基準分與未測科目誠實標註', () => {
  const paper = buildExamPaper({
    presetId: 'n5-full',
    size: 'short',
    jlptN5,
    readings: jaReadings,
    rng: fixedRng,
  });

  /* 情況 1：全對 → 180/180 合格，聽力標註未測 */
  const allCorrect = Object.fromEntries(paper.questions.map((q, i) => [i, q.answer]));
  const perfect = gradeExam(paper, allCorrect, 325);
  assert.equal(perfect.scaled180, 180);
  assert.equal(perfect.passed, true);
  assert.equal(perfect.delta, 100);
  assert.equal(perfect.wrongTotal, 0);
  assert.equal(perfect.subjects.find((s) => s.key === 'lang').scaled60, 60);
  assert.equal(perfect.subjects.find((s) => s.key === 'reading').scaled60, 60);
  assert.equal(perfect.subjects.find((s) => s.key === 'listening').tested, false);
  assert.equal(perfect.subjects.find((s) => s.key === 'listening').scaled60, null);

  /* 情況 2：總分達標但閱讀單科全錯（0/60 < 19）→ 單科未達基準分判定不通過 */
  const failReading = {};
  paper.questions.forEach((q, i) => {
    if (q.subjectKey === 'lang') failReading[i] = q.answer;
    else failReading[i] = q.options.find((o) => o !== q.answer);
  });
  const secFail = gradeExam(paper, failReading, 400);
  assert.ok(secFail.scaled180 >= paper.passLine, '言語知識全對應使總分超過 80');
  assert.equal(secFail.passed, false);
  assert.equal(secFail.failReason, 'section-min');
  assert.equal(secFail.subjects.find((s) => s.key === 'reading').passedMin, false);

  /* 情況 3：全未作答 → 0/180 未達標，且全部列入 wrongIndices 供重做 */
  const empty = gradeExam(paper, {}, 12);
  assert.equal(empty.scaled180, 0);
  assert.equal(empty.passed, false);
  assert.equal(empty.failReason, 'total');
  assert.equal(empty.unansweredCount, paper.questions.length);
  assert.equal(empty.wrongTotal, paper.questions.length);
});

test('buildRetryPaper 只抽出答錯與未作答題目並重新編號', () => {
  const paper = buildExamPaper({ presetId: 'n5-lang', size: 'short', jlptN5, rng: fixedRng });
  const answers = {};
  paper.questions.forEach((q, i) => {
    if (i < 12) answers[i] = q.answer;
    else if (i === 12) answers[i] = q.options.find((o) => o !== q.answer);
    /* 13, 14 留空未作答 */
  });
  const graded = gradeExam(paper, answers, 180);
  assert.equal(graded.wrongCount, 1);
  assert.equal(graded.unansweredCount, 2);
  assert.deepEqual(graded.wrongIndices, [12, 13, 14]);

  const retry = buildRetryPaper(paper, graded, fixedRng);
  assert.equal(retry.isRetry, true);
  assert.equal(retry.timeLimitSec, 0);
  assert.equal(retry.questions.length, 3);
  assert.deepEqual(retry.questions.map((q) => q.number), [1, 2, 3]);
  assert.deepEqual(retry.questions.map((q) => q.id), [12, 13, 14].map((i) => paper.questions[i].id));
});

test('formatDuration 正確格式化分與秒', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(65), '01:05');
  assert.equal(formatDuration(1500), '25:00');
  assert.equal(formatDuration(-5), '00:00');
});
