// Regression: ISSUE-010 — Typing in custom quiz count re-rendered setup DOM on change, swallowing the immediate click on Start button, and silently reverted invalid values
// Found by /qa on 2026-12-29
// Report: .gstack/qa-reports/qa-report-lang-learn-2026-12-29.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('ISSUE-010：自訂題數輸入與變更應局部更新 DOM 並提供提示，不重建設定頁吞掉開始測驗點擊', () => {
  const source = readFileSync(new URL('../assets/js/ui/quiz-view.js', import.meta.url), 'utf8');
  assert.match(source, /data-count-feedback/);
  const blockMatch = source.match(/const customCountInput = mount\.querySelector\('\[data-custom-count\]'\);[\s\S]*?customCountInput\?\.addEventListener\('keydown'/);
  assert.ok(blockMatch, '應找到自訂題數事件綁定區塊');
  assert.doesNotMatch(blockMatch[0], /renderSetup\s*\(/, '自訂題數 input/change 不得呼叫 renderSetup 重建整個設定 DOM');
  assert.match(blockMatch[0], /addEventListener\('input'/, '應即時監聽 input 同步合法自訂題數');
});
