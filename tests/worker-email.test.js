/**
 * Resend 郵件通知模組與管理後台郵件狀態／測試 API 測試（真實本機 D1 + 本機假 Resend 伺服器）。
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import worker from '../worker/src/index.js';
import { DEFAULT_RESEND_BASE, DEFAULT_RESEND_FROM, resendApiBase } from '../worker/src/email.js';
import { SESSION_COOKIE, sha256Hex, randomToken } from '../worker/src/session.js';
import {
  createTestDb,
  workerEnv,
  clearTables,
  TEST_SITE,
} from './helpers/worker-env.mjs';

const FAKE_RESEND_KEY = 're_test_secret_key_0123456789abcdef';

let db;
let mockServer;
let mockBase;
let mockCalls = [];
let mockStatus = 200;

function startMockResend() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        const body = JSON.parse(raw || '{}');
        mockCalls.push({
          method: req.method,
          url: req.url,
          auth: req.headers.authorization,
          body,
        });
        if (mockStatus >= 400) {
          res.writeHead(mockStatus, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'simulated resend failure' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: `email_${mockCalls.length}` }));
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, base: `http://127.0.0.1:${addr.port}` });
    });
  });
}

before(async () => {
  db = await createTestDb();
  const started = await startMockResend();
  mockServer = started.server;
  mockBase = started.base;
});

after(async () => {
  await db.dispose();
  await new Promise((done) => mockServer.close(done));
});

beforeEach(async () => {
  await clearTables(db.env.DB);
  mockCalls = [];
  mockStatus = 200;
});

async function seedUser(DB, { email, role = 'member', nickname = null, allowed = true, now = 1766900000 }) {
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

function api(path, { method = 'GET', token, body, origin = TEST_SITE } = {}) {
  const headers = {};
  if (token) headers.Cookie = `${SESSION_COOKIE}=${token}`;
  if (method !== 'GET' && origin !== null) headers.Origin = origin;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request(`${TEST_SITE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function createWaitCtx() {
  const tasks = [];
  return {
    ctx: { waitUntil(promise) { tasks.push(promise); } },
    flush: () => Promise.all(tasks),
  };
}

test('RESEND_API_BASE 覆寫僅在 ENVIRONMENT === test 時生效', () => {
  assert.equal(resendApiBase({ RESEND_API_BASE: 'http://127.0.0.1:9999' }), DEFAULT_RESEND_BASE);
  assert.equal(resendApiBase({ ENVIRONMENT: 'production', RESEND_API_BASE: 'http://127.0.0.1:9999' }), DEFAULT_RESEND_BASE);
  assert.equal(resendApiBase({ ENVIRONMENT: 'test', RESEND_API_BASE: 'http://127.0.0.1:9999/' }), 'http://127.0.0.1:9999');
});

test('未設定 RESEND_API_KEY 時送出回報照常寫入 201 且不呼叫 Resend', async () => {
  const env = workerEnv(db.env.DB, { TEST_NOW: () => 1766900000_000, RESEND_API_BASE: mockBase });
  await seedUser(db.env.DB, { email: 'owner@example.test', role: 'owner' });
  const member = await seedUser(db.env.DB, { email: 'member@example.test', role: 'member' });

  const { ctx, flush } = createWaitCtx();
  const res = await worker.fetch(api('/api/reports', {
    method: 'POST',
    token: member.token,
    body: { category: 'bug', summary: '按鈕沒反應', detail: '點了沒有變化' },
  }), env, ctx);
  assert.equal(res.status, 201);
  await flush();
  assert.equal(mockCalls.length, 0);
});

test('設定 RESEND_API_KEY 後提交問題回報會自動透過 waitUntil 寄信給 owner，且內容完整 HTML 逸出', async () => {
  const env = workerEnv(db.env.DB, {
    TEST_NOW: () => 1766900000_000,
    RESEND_API_KEY: FAKE_RESEND_KEY,
    RESEND_API_BASE: mockBase,
  });
  await seedUser(db.env.DB, { email: 'owner@example.test', role: 'owner', nickname: '站長' });
  const member = await seedUser(db.env.DB, { email: 'alice@example.test', role: 'member', nickname: '愛麗絲' });

  const { ctx, flush } = createWaitCtx();
  const res = await worker.fetch(api('/api/reports', {
    method: 'POST',
    token: member.token,
    body: {
      category: 'question',
      pagePath: '/ja/quiz',
      summary: '翻譯有誤 <script>alert(1)</script>',
      detail: '第三題 <b>漢字</b> 讀音怪怪的',
      issueCode: 'langissue1:demo.12345678',
    },
  }), env, ctx);
  assert.equal(res.status, 201);
  await flush();

  assert.equal(mockCalls.length, 1);
  const call = mockCalls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.url, '/emails');
  assert.equal(call.auth, `Bearer ${FAKE_RESEND_KEY}`);
  assert.equal(call.body.from, DEFAULT_RESEND_FROM);
  assert.deepEqual(call.body.to, ['owner@example.test']);
  assert.equal(call.body.reply_to, 'alice@example.test');
  assert.match(call.body.subject, /\[語言學習\] 新問題回報（題目／翻譯錯誤）/);
  assert.equal(call.body.html.includes('<script>alert(1)</script>'), false, 'HTML 內文不可含未逸出腳本');
  assert.ok(call.body.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(call.body.html.includes('愛麗絲（alice@example.test）'));
  assert.ok(call.body.html.includes(`${TEST_SITE}/admin`));
  assert.ok(call.body.text.includes('第三題 <b>漢字</b> 讀音怪怪的'));
});

test('Resend 失敗或回 500 不會影響問題回報 201 寫入，且絕不將 API Key 印出到 console', async () => {
  mockStatus = 500;
  const env = workerEnv(db.env.DB, {
    TEST_NOW: () => 1766900000_000,
    RESEND_API_KEY: FAKE_RESEND_KEY,
    RESEND_API_BASE: mockBase,
  });
  await seedUser(db.env.DB, { email: 'owner@example.test', role: 'owner' });
  const member = await seedUser(db.env.DB, { email: 'bob@example.test', role: 'member' });

  const errors = [];
  const origError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const { ctx, flush } = createWaitCtx();
    const res = await worker.fetch(api('/api/reports', {
      method: 'POST',
      token: member.token,
      body: { category: 'ui', summary: '版面偏左', detail: '手機版偏左' },
    }), env, ctx);
    assert.equal(res.status, 201);
    const bodyText = await res.text();
    assert.equal(bodyText.includes(FAKE_RESEND_KEY), false);
    await flush();
  } finally {
    console.error = origError;
  }

  assert.equal(mockCalls.length, 1);
  assert.equal(errors.join('\n').includes(FAKE_RESEND_KEY), false, '錯誤日誌不可洩漏 RESEND_API_KEY');

  /* 回報仍已確實寫入 D1 */
  const mine = await (await worker.fetch(api('/api/reports/mine', { token: member.token }), env, {})).json();
  assert.equal(mine.reports.length, 1);
});

test('管理端點權限、RESEND_TO／RESEND_FROM 覆寫與擁有者測試寄信', async () => {
  const envUnconfigured = workerEnv(db.env.DB, {
    TEST_NOW: () => 1766900000_000,
    RESEND_API_BASE: mockBase,
  });
  const envConfigured = workerEnv(db.env.DB, {
    TEST_NOW: () => 1766900000_000,
    RESEND_API_KEY: FAKE_RESEND_KEY,
    RESEND_FROM: '語言學習通知 <noreply@example.com>',
    RESEND_TO: 'ops1@example.test, ops2@example.test, invalid-email',
    RESEND_API_BASE: mockBase,
  });
  const owner = await seedUser(db.env.DB, { email: 'owner@example.test', role: 'owner' });
  const admin = await seedUser(db.env.DB, { email: 'admin@example.test', role: 'admin' });
  const member = await seedUser(db.env.DB, { email: 'member@example.test', role: 'member' });

  /* 一般成員被拒絕 */
  const memberStatus = await worker.fetch(api('/api/admin/email/status', { token: member.token }), envConfigured, {});
  assert.equal(memberStatus.status, 403);
  assert.deepEqual(await memberStatus.json(), { error: 'NOT_STAFF' });

  /* 管理員可查狀態，但不能寄測試信 */
  const adminStatus = await worker.fetch(api('/api/admin/email/status', { token: admin.token }), envConfigured, {});
  assert.equal(adminStatus.status, 200);
  const statusJson = await adminStatus.json();
  assert.deepEqual(statusJson, {
    configured: true,
    from: '語言學習通知 <noreply@example.com>',
    recipientCount: 2,
  });
  assert.equal(JSON.stringify(statusJson).includes(FAKE_RESEND_KEY), false);

  const adminTest = await worker.fetch(api('/api/admin/email/test', { method: 'POST', token: admin.token }), envConfigured, {});
  assert.equal(adminTest.status, 403);
  assert.deepEqual(await adminTest.json(), { error: 'OWNER_ONLY' });

  /* 擁有者在未設定金鑰時回 503 EMAIL_NOT_CONFIGURED */
  const unconfTest = await worker.fetch(api('/api/admin/email/test', { method: 'POST', token: owner.token }), envUnconfigured, {});
  assert.equal(unconfTest.status, 503);
  assert.deepEqual(await unconfTest.json(), { error: 'EMAIL_NOT_CONFIGURED' });

  /* 擁有者在已設定金鑰時可寄測試信 */
  const okTest = await worker.fetch(api('/api/admin/email/test', { method: 'POST', token: owner.token }), envConfigured, {});
  assert.equal(okTest.status, 200);
  assert.deepEqual(await okTest.json(), { ok: true, id: 'email_1', recipientCount: 2 });
  assert.equal(mockCalls.length, 1);
  assert.deepEqual(mockCalls[0].body.to, ['ops1@example.test', 'ops2@example.test']);
  assert.equal(mockCalls[0].body.from, '語言學習通知 <noreply@example.com>');

  /* Resend 回錯誤時回 502 EMAIL_SEND_FAILED */
  mockStatus = 500;
  const origError = console.error;
  console.error = () => {};
  try {
    const failTest = await worker.fetch(api('/api/admin/email/test', { method: 'POST', token: owner.token }), envConfigured, {});
    assert.equal(failTest.status, 502);
    assert.deepEqual(await failTest.json(), { error: 'EMAIL_SEND_FAILED' });
  } finally {
    console.error = origError;
  }
});
