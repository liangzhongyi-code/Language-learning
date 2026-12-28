// Regression: ISSUE-008 — JLPT N5 composite mock exam rendered reading question prompt twice (as both ask and stem)
// Found by /qa on 2026-12-29
// Report: .gstack/qa-reports/qa-report-lang-learn-2026-12-29.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExamPaper } from '../assets/js/core/jlpt-exam.js';
import { jlpt } from '../assets/js/data/ja/jlpt.js';
import { readings } from '../assets/js/data/ja/readings.js';

test('ISSUE-008：N5 綜合模擬卷閱讀題的大題指導語 ask 與題幹 stem 不應重複為同一句問句', () => {
  const paper = buildExamPaper({
    presetId: 'n5-full',
    sizeId: 'short',
    jlpt,
    readings,
    rng: () => 0.25,
  });
  const readingQs = paper.questions.filter((q) => q.subjectKey === 'reading');
  assert.ok(readingQs.length > 0, '應包含閱讀題');
  for (const q of readingQs) {
    assert.ok(q.stem && q.stem.length > 0, '每題閱讀應有題幹 stem');
    assert.notEqual(q.ask, q.stem, `閱讀題 ${q.id} 的 ask 與 stem 不得重複相同問句`);
  }
});
