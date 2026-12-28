// Regression: ISSUE-001 — Unlimited quiz submitUnlimited wrote reviewEvents without a session, breaking backup export & cloud sync
// Found by /qa on 2026-12-29
// Report: .gstack/qa-reports/qa-report-lang-learn-2026-12-29.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuizService } from '../assets/js/ui/platform/quiz-service.js';
import { createLearningStore } from '../assets/js/ui/platform/learning-store.js';
import { createMemoryRepository } from './helpers/memory-repository.js';
import { drawNextQuestion } from '../assets/js/core/quiz-engine.js';
import { validateLearning } from '../assets/js/core/learning-schema.js';
import { encodeBackupCode, decodeBackupCode } from '../assets/js/core/backup-code.js';
import { parseLearningBackup } from '../assets/js/core/learning-backup.js';
import { kana } from '../assets/js/data/ja/kana.js';

const T0 = Date.UTC(2026, 11, 29, 1, 0);

function setup() {
  const repository = createMemoryRepository({ now: () => T0 });
  const store = createLearningStore({ repository, now: () => T0 });
  const service = createQuizService({ store, lang: 'ja', now: () => T0 });
  return { repository, store, service };
}

test('ISSUE-001：無限連刷答多題並結束後，完整學習資料可正常匯出與編解碼備份且不干擾 listActive', async () => {
  const { store, service } = setup();
  const sessionId = 'quiz-unlim-qa-1';
  const q1 = drawNextQuestion({
    lang: 'ja', kana, source: 'kana', kanaScript: 'hiragana', kanaGroups: ['ka'],
    direction: 'target2zh', rng: () => 0.12,
  });
  const q2 = drawNextQuestion({
    lang: 'ja', kana, source: 'kana', kanaScript: 'hiragana', kanaGroups: ['sa'],
    direction: 'target2zh', rng: () => 0.45,
  });

  await service.submitUnlimited({
    sessionId, entryId: `${sessionId}:0`, source: 'kana', question: q1,
    response: q1.correctIndex, reviewId: 'rv-unlim-1', answeredAt: T0,
  });
  // 中途未按「結束並看結果」也必須可匯出備份
  const midBackup = await store.exportBackup();
  assert.deepEqual(validateLearning(midBackup.learning).errors, []);
  assert.equal((await service.listActive()).length, 0, '無限連刷不應出現在固定題序續答清單');

  await service.submitUnlimited({
    sessionId, entryId: `${sessionId}:1`, source: 'kana', question: q2,
    response: (q2.correctIndex + 1) % q2.options.length, reviewId: 'rv-unlim-2', answeredAt: T0 + 1000,
  });
  // 重送同一 reviewId 必須冪等不重複加入 session
  const replay = await service.submitUnlimited({
    sessionId, entryId: `${sessionId}:1`, source: 'kana', question: q2,
    response: (q2.correctIndex + 1) % q2.options.length, reviewId: 'rv-unlim-2', answeredAt: T0 + 1000,
  });
  assert.equal(replay.value.replay, true);

  await service.finishUnlimited({ source: 'kana', sessionId });

  const backup = await store.exportBackup();
  assert.deepEqual(validateLearning(backup.learning).errors, []);
  assert.equal(backup.learning.sessions[sessionId].orderedEntryIds.length, 2);
  assert.equal(backup.learning.sessions[sessionId].submittedReviewIds.length, 2);
  assert.equal(backup.stats.byScope['ja:kana'].answered, 2);
  assert.equal(backup.stats.byScope['ja:kana'].sessions, 1);

  const code = await encodeBackupCode(backup);
  const parsed = parseLearningBackup(await decodeBackupCode(code));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.errors, []);
});
