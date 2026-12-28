// Regression: ISSUE-009 — Creating/renaming a wordbook with an empty or duplicate name showed generic storage failure instead of validation message
// Found by /qa on 2026-12-29
// Report: .gstack/qa-reports/qa-report-lang-learn-2026-12-29.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryActionErrorMessage } from '../assets/js/ui/library-view.js';
import { LearningError } from '../assets/js/core/learning-errors.js';

test('ISSUE-009：單字簿領域驗證錯誤直接呈現具體原因，不誤報成紀錄保存未完成', () => {
  assert.equal(
    libraryActionErrorMessage(new LearningError('INVALID_DATA', '單字簿名稱不可空白。')),
    '單字簿名稱不可空白。',
  );
  assert.equal(
    libraryActionErrorMessage(new LearningError('ENTRY_CONFLICT', '已有同名單字簿。')),
    '已有同名單字簿。',
  );
  assert.equal(
    libraryActionErrorMessage(new LearningError('QUOTA_EXCEEDED', '單字簿已達上限。')),
    '單字簿已達上限。',
  );
  assert.match(
    libraryActionErrorMessage(new LearningError('STORAGE_ABORTED', 'boom')),
    /紀錄保存未完成/,
  );
});
