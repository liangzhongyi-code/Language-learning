// Regression: ISSUE-015 — kanaGroupMastered read nonexistent rec.seen/rec.correct instead of progress schema rec.n/rec.w
// Found by /qa on 2026-12-29
// Report: .gstack/qa-reports/qa-report-lang-learn-2026-12-29.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('ISSUE-015：kanaGroupMastered 應讀取 progress schema 的 n/w 欄位而非不存在的 seen/correct', () => {
  const source = readFileSync(new URL('../assets/js/ui/quiz-view.js', import.meta.url), 'utf8');
  const match = source.match(/const kanaGroupMastered = \(key\) => \{[\s\S]*?\n    \};/);
  assert.ok(match, '應找到 kanaGroupMastered 定義');
  assert.doesNotMatch(match[0], /rec\.seen|rec\.correct/, '不得讀取 progress schema 不存在的 rec.seen 或 rec.correct');
  assert.match(match[0], /rec\?\.n/, '應讀取 rec?.n');
  assert.match(match[0], /rec\.w/, '應讀取 rec.w');
});
