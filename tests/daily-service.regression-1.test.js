// Regression: ISSUE-002 — Switching daily newLimit to 0 permanently locked today's empty plan when raised back to 5/10/20
// Found by /qa on 2026-12-29
// Report: .gstack/qa-reports/qa-report-lang-learn-2026-12-29.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryRepository } from './helpers/memory-repository.js';
import { createLearningStore } from '../assets/js/ui/platform/learning-store.js';
import { createDailyService } from '../assets/js/ui/platform/daily-service.js';
import { validateLearning } from '../assets/js/core/learning-schema.js';
import { words } from '../assets/js/data/ja/words.js';

const T0 = Date.UTC(2026, 11, 29, 1, 0);
const baseSettings = { level: 1, newLimit: 5, reviewLimit: 20 };

function setup() {
  const repository = createMemoryRepository({ now: () => T0 });
  const store = createLearningStore({ repository, legacyStorage: null, now: () => T0 });
  const service = createDailyService({ store, lang: 'ja', words, now: () => T0, rng: () => 0.42 });
  return { repository, store, service };
}

test('ISSUE-002：每日新字由 5 切為 0 再切回 5 與 10，應恢復對應數量新字且備份驗證通過', async () => {
  const { store, service } = setup();
  let view = await service.today(baseSettings);
  assert.equal(view.plan.orderedEntries.length, 5);
  assert.equal(view.plan.status, 'active');

  view = await service.today({ ...baseSettings, newLimit: 0 });
  assert.equal(view.plan.orderedEntries.length, 0);
  assert.equal(view.plan.status, 'completed');

  view = await service.today({ ...baseSettings, newLimit: 5 });
  assert.equal(view.plan.orderedEntries.length, 5);
  assert.equal(view.plan.status, 'active');
  assert.ok(view.next.entry, '切回 5 個後應有可開始的項目');

  view = await service.today({ ...baseSettings, newLimit: 10 });
  assert.equal(view.plan.orderedEntries.length, 10);
  assert.equal(view.plan.status, 'active');

  const backup = await store.exportBackup();
  assert.deepEqual(validateLearning(backup.learning).errors, []);
});

test('ISSUE-002：初次以 0 個建立空清單後調高為 5 個，應產生 5 個新字', async () => {
  const { store, service } = setup();
  let view = await service.today({ ...baseSettings, newLimit: 0 });
  assert.equal(view.plan.orderedEntries.length, 0);
  assert.equal(view.plan.status, 'completed');

  view = await service.today({ ...baseSettings, newLimit: 5 });
  assert.equal(view.plan.orderedEntries.length, 5);
  assert.equal(view.plan.status, 'active');
  assert.deepEqual(validateLearning((await store.exportBackup()).learning).errors, []);
});

test('ISSUE-002：已開始 1 題後將額度由 5 調高為 10，保留已開始題面並同步擴增 session', async () => {
  const { store, service } = setup();
  let view = await service.today(baseSettings);
  const firstEntry = view.plan.orderedEntries[0];
  await service.prepare(view.plan.planId, firstEntry.entryId);

  view = await service.today({ ...baseSettings, newLimit: 10 });
  assert.equal(view.plan.orderedEntries.length, 10);
  assert.equal(view.plan.orderedEntries[0].entryId, firstEntry.entryId);
  assert.equal(view.plan.orderedEntries[0].status, 'prepared');
  assert.equal(view.session.orderedEntryIds.length, 10);
  assert.deepEqual(validateLearning((await store.exportBackup()).learning).errors, []);
});
