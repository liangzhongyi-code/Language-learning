/**
 * 問題回報 API 與管理後台收件箱測試（真實本機 D1）。
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';
import { SESSION_COOKIE, sha256Hex, randomToken } from '../worker/src/session.js';
import {
  createTestDb,
  workerEnv,
  clearTables,
  TEST_SITE,
} from './helpers/worker-env.mjs';

let db;
before(async () => { db = await createTestDb(); });
after(async () => { await db.dispose(); });
beforeEach(async () => { await clearTables(db.env.DB); });

async function seedUser(DB, { email, role = 'member', nickname = null, allowed = true, now = 1700000000 }) {
  const id = crypto.randomUUID();
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  if (allowed) {
    await DB.prepare('INSERT INTO allowed_emails(email, nickname, role, created_at) VALUES (?, ?, ?, ?)')
      .bind(email, nickname, role, now).run();
  }
  await DB.prepare('INSERT INTO users(id, google_sub, email, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, `sub-${id}`, email, now, now).run();
  await DB.prepare('INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, id, now, now + 86400).run();
  return { id, email, token };
}

function api(path, { method = 'GET', token, body, origin = TEST_SITE, accountId } = {}) {
  const headers = {};
  if (token) headers.Cookie = `${SESSION_COOKIE}=${token}`;
  if (method !== 'GET' && origin !== null) headers.Origin = origin;
  if (accountId) headers['X-Cloud-Account'] = accountId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request(`${TEST_SITE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('未登入與不在名單的使用者不能讀取或送出問題回報', async () => {
  const env = workerEnv(db.env.DB, { TEST_NOW: () => 1700000000_000 });
  const r1 = await worker.fetch(api('/api/reports', {
    method: 'POST',
    body: { category: 'bug', summary: 'test', detail: 'detail' },
  }), env, {});
  assert.equal(r1.status, 401);

  const r2 = await worker.fetch(api('/api/reports/mine'), env, {});
  assert.equal(r2.status, 401);

  const outsider = await seedUser(db.env.DB, { email: 'outsider@example.test', allowed: false });
  const r3 = await worker.fetch(api('/api/reports', {
    method: 'POST',
    token: outsider.token,
    body: { category: 'bug', summary: 'test', detail: 'detail' },
  }), env, {});
  assert.equal(r3.status, 403);
  assert.deepEqual(await r3.json(), { error: 'NOT_ALLOWED' });

  /* 寫入必須帶合法 Origin */
  const member = await seedUser(db.env.DB, { email: 'm@example.test', role: 'member' });
  const badOrigin = await worker.fetch(api('/api/reports', {
    method: 'POST',
    token: member.token,
    origin: 'https://evil.example.test',
    body: { category: 'bug', summary: 'test', detail: 'detail' },
  }), env, {});
  assert.equal(badOrigin.status, 403);
  assert.deepEqual(await badOrigin.json(), { error: 'BAD_ORIGIN' });
});

test('已登入使用者可提交與查詢自己的回報，欄位驗證與 1 小時 10 則上限生效', async () => {
  const env = workerEnv(db.env.DB, { TEST_NOW: () => 1700000000_000 });
  const alice = await seedUser(db.env.DB, { email: 'alice@example.test', role: 'member', nickname: '愛麗絲', now: 1700000000 });
  const bob = await seedUser(db.env.DB, { email: 'bob@example.test', role: 'member', now: 1700000000 });

  const badCat = await worker.fetch(api('/api/reports', {
    method: 'POST',
    token: alice.token,
    body: { category: 'invalid', summary: '標題', detail: '內容' },
  }), env, {});
  assert.equal(badCat.status, 400);
  assert.deepEqual(await badCat.json(), { error: 'INVALID_CATEGORY' });

  const emptySummary = await worker.fetch(api('/api/reports', {
    method: 'POST',
    token: alice.token,
    body: { category: 'ui', summary: '   ', detail: '內容' },
  }), env, {});
  assert.equal(emptySummary.status, 400);
  assert.deepEqual(await emptySummary.json(), { error: 'INVALID_SUMMARY' });

  const createdRes = await worker.fetch(api('/api/reports', {
    method: 'POST',
    token: alice.token,
    body: {
      category: 'question',
      pagePath: '/ja/quiz',
      summary: '翻譯怪怪的',
      detail: '第三題的中文翻譯少了一個字',
      issueCode: 'langissue1:abc.12345678',
    },
  }), env, {});
  assert.equal(createdRes.status, 201);
  const created = await createdRes.json();
  assert.equal(created.category, 'question');
  assert.equal(created.status, 'open');
  assert.equal(created.pagePath, '/ja/quiz');

  /* Alice 看得到自己的回報，Bob 看不到 Alice 的回報 */
  const aliceMine = await (await worker.fetch(api('/api/reports/mine', { token: alice.token }), env, {})).json();
  assert.equal(aliceMine.reports.length, 1);
  assert.equal(aliceMine.reports[0].id, created.id);

  const bobMine = await (await worker.fetch(api('/api/reports/mine', { token: bob.token }), env, {})).json();
  assert.deepEqual(bobMine.reports, []);

  /* 再送 9 則到達上限 10 則，第 11 則回 429 + Retry-After */
  for (let i = 0; i < 9; i += 1) {
    const res = await worker.fetch(api('/api/reports', {
      method: 'POST',
      token: alice.token,
      body: { category: 'other', summary: `回報 ${i}`, detail: `細節 ${i}` },
    }), env, {});
    assert.equal(res.status, 201);
  }
  const limited = await worker.fetch(api('/api/reports', {
    method: 'POST',
    token: alice.token,
    body: { category: 'other', summary: '第 11 則', detail: '應被擋下' },
  }), env, {});
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
});

test('管理後台收件箱限工作人員存取，可篩選狀態並標記已讀與已解決，刪除帳號一併清除回報', async () => {
  const env = workerEnv(db.env.DB, { TEST_NOW: () => 1700001000_000 });
  const owner = await seedUser(db.env.DB, { email: 'owner@example.test', role: 'owner', now: 1700001000 });
  const admin = await seedUser(db.env.DB, { email: 'admin@example.test', role: 'admin', now: 1700001000 });
  const member = await seedUser(db.env.DB, { email: 'learner@example.test', role: 'member', nickname: '小練', now: 1700001000 });

  const created = await (await worker.fetch(api('/api/reports', {
    method: 'POST',
    token: member.token,
    body: { category: 'ui', pagePath: '/ja/kanji', summary: '按鈕偏左', detail: '手機版右側按鈕換行' },
  }), env, {})).json();

  /* 一般成員不能進入管理收件箱 */
  const memberList = await worker.fetch(api('/api/admin/reports', { token: member.token }), env, {});
  assert.equal(memberList.status, 403);
  assert.deepEqual(await memberList.json(), { error: 'NOT_STAFF' });

  const memberPatch = await worker.fetch(api(`/api/admin/reports/${created.id}`, {
    method: 'PATCH',
    token: member.token,
    body: { status: 'read' },
  }), env, {});
  assert.equal(memberPatch.status, 403);

  /* 管理員可列出收件箱並附帶回報者暱稱與統計數 */
  const inbox = await (await worker.fetch(api('/api/admin/reports', { token: admin.token }), env, {})).json();
  assert.equal(inbox.reports.length, 1);
  assert.equal(inbox.reports[0].userEmail, 'learner@example.test');
  assert.equal(inbox.reports[0].userNickname, '小練');
  assert.deepEqual(inbox.counts, { total: 1, open: 1, read: 0, resolved: 0 });

  /* 標為已讀 */
  const readRes = await worker.fetch(api(`/api/admin/reports/${created.id}`, {
    method: 'PATCH',
    token: admin.token,
    body: { status: 'read' },
  }), env, {});
  assert.equal(readRes.status, 200);
  const readBody = await readRes.json();
  assert.equal(readBody.status, 'read');
  assert.equal(readBody.resolvedBy, null);

  /* 標為已解決（owner 操作，記錄 resolvedBy） */
  const resolvedRes = await worker.fetch(api(`/api/admin/reports/${created.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { status: 'resolved' },
  }), env, {});
  assert.equal(resolvedRes.status, 200);
  const resolvedBody = await resolvedRes.json();
  assert.equal(resolvedBody.status, 'resolved');
  assert.equal(resolvedBody.resolvedBy, 'owner@example.test');

  /* 依狀態篩選 */
  const onlyOpen = await (await worker.fetch(api('/api/admin/reports?status=open', { token: owner.token }), env, {})).json();
  assert.equal(onlyOpen.reports.length, 0);
  assert.deepEqual(onlyOpen.counts, { total: 1, open: 0, read: 0, resolved: 1 });

  /* 刪除帳號同時清除該使用者的問題回報 */
  const delRes = await worker.fetch(api('/api/account', { method: 'DELETE', token: member.token }), env, {});
  assert.equal(delRes.status, 204);

  const afterDel = await (await worker.fetch(api('/api/admin/reports', { token: owner.token }), env, {})).json();
  assert.equal(afterDel.reports.length, 0);
  assert.deepEqual(afterDel.counts, { total: 0, open: 0, read: 0, resolved: 0 });
});
