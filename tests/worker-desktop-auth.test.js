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

before(async () => {
  db = await createTestDb();
});

after(async () => {
  if (db) await db.dispose();
});

beforeEach(async () => {
  await clearTables(db.env.DB);
  await db.env.DB.prepare('DELETE FROM desktop_auth_grants').run();
});

async function seedSession(email, role = 'owner', now = 1700000000) {
  const userId = `u-${Math.random().toString(36).slice(2, 10)}`;
  await db.env.DB.prepare(
    'INSERT INTO allowed_emails(email, nickname, role, created_at, added_by) VALUES (?, ?, ?, ?, ?)',
  ).bind(email, 'tester', role, now, 'seed').run();
  await db.env.DB.prepare(
    'INSERT INTO users(id, google_sub, email, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(userId, `sub-${userId}`, email, now, now).run();
  const token = randomToken(32);
  await db.env.DB.prepare(
    'INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  ).bind(await sha256Hex(token), userId, now, now + 3600).run();
  return `${SESSION_COOKIE}=${token}`;
}

function req(path, { method = 'GET', origin = TEST_SITE, cookie = '', body, contentType } = {}) {
  const headers = {};
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  if (contentType) headers['content-type'] = contentType;
  return new Request(`${TEST_SITE}${path}`, { method, headers, body });
}

test('桌寵外部瀏覽器快速登入完整流程：init → 未登入導向 OAuth → 已登入確認頁 → approve → claim 一次性領取 session', async () => {
  const now = Math.floor(Date.now() / 1000);
  const env = workerEnv(db.env.DB);
  const browserCookie = await seedSession('owner@example.com', 'owner', now);

  // 1. 桌寵初始化快速登入
  const initRes = await worker.fetch(req('/api/auth/desktop/init', { method: 'POST' }), env);
  assert.equal(initRes.status, 200);
  const initData = await initRes.json();
  assert.ok(initData.loginUrl.startsWith(`${TEST_SITE}/api/auth/desktop/start?code=`));
  assert.equal(initData.pollToken.length, 43);
  const code = new URL(initData.loginUrl).searchParams.get('code');

  // 2. 尚未核准前，claim 回傳 pending
  const pendingRes = await worker.fetch(
    req('/api/auth/desktop/claim', {
      method: 'POST',
      contentType: 'application/json',
      body: JSON.stringify({ pollToken: initData.pollToken }),
    }),
    env,
  );
  assert.equal(pendingRes.status, 200);
  assert.deepEqual(await pendingRes.json(), { status: 'pending' });

  // 3. 瀏覽器未登入開 start：302 導向標準 /api/auth/start 並帶 returnTo
  const unauthStart = await worker.fetch(req(`/api/auth/desktop/start?code=${code}`), env);
  assert.equal(unauthStart.status, 302);
  assert.ok(unauthStart.headers.get('location').includes('/api/auth/start?returnTo='));

  // 4. 瀏覽器已登入開 start：顯示確認頁含 email 與核准表單
  const authStart = await worker.fetch(req(`/api/auth/desktop/start?code=${code}`, { cookie: browserCookie }), env);
  assert.equal(authStart.status, 200);
  const startHtml = await authStart.text();
  assert.ok(startHtml.includes('owner@example.com'));
  assert.ok(startHtml.includes('/api/auth/desktop/approve'));

  // 5. 瀏覽器送出 approve
  const approveRes = await worker.fetch(
    req('/api/auth/desktop/approve', {
      method: 'POST',
      cookie: browserCookie,
      contentType: 'application/x-www-form-urlencoded',
      body: new URLSearchParams({ code }).toString(),
    }),
    env,
  );
  assert.equal(approveRes.status, 200);
  assert.ok((await approveRes.text()).includes('已完成桌寵登入'));

  // 6. 桌寵 claim 成功並取得正式 HttpOnly session cookie
  const claimRes = await worker.fetch(
    req('/api/auth/desktop/claim', {
      method: 'POST',
      contentType: 'application/json',
      body: JSON.stringify({ pollToken: initData.pollToken }),
    }),
    env,
  );
  assert.equal(claimRes.status, 200);
  const setCookie = claimRes.headers.get('set-cookie') || '';
  assert.ok(setCookie.includes('__Host-ll_session='), '應簽發正式 session cookie');
  const claimData = await claimRes.json();
  assert.equal(claimData.status, 'authenticated');
  assert.equal(claimData.email, 'owner@example.com');

  // 用領到的 cookie 呼叫 /api/me 驗證確實已登入
  const desktopCookie = setCookie.split(';')[0];
  const meRes = await worker.fetch(req('/api/me', { cookie: desktopCookie }), env);
  assert.equal(meRes.status, 200);
  assert.equal((await meRes.json()).email, 'owner@example.com');

  // 7. 重複 claim 必須失效（一次性消耗）
  const replayRes = await worker.fetch(
    req('/api/auth/desktop/claim', {
      method: 'POST',
      contentType: 'application/json',
      body: JSON.stringify({ pollToken: initData.pollToken }),
    }),
    env,
  );
  assert.equal(replayRes.status, 200);
  assert.deepEqual(await replayRes.json(), { status: 'expired' });
});

test('桌寵快速登入拒絕壞 Origin 與無效憑證，且 /api/tts 驗證語言與長度', async () => {
  const env = workerEnv(db.env.DB);
  const badOrigin = await worker.fetch(
    req('/api/auth/desktop/init', { method: 'POST', origin: 'https://evil.example.com' }),
    env,
  );
  assert.equal(badOrigin.status, 403);

  const badStart = await worker.fetch(req('/api/auth/desktop/start?code=short'), env);
  assert.equal(badStart.status, 400);

  const badTtsLang = await worker.fetch(req('/api/tts?lang=fr&text=bonjour'), env);
  assert.equal(badTtsLang.status, 400);

  const emptyTts = await worker.fetch(req('/api/tts?lang=ja&text='), env);
  assert.equal(emptyTts.status, 400);

  const longTts = await worker.fetch(req(`/api/tts?lang=ja&text=${'あ'.repeat(81)}`), env);
  assert.equal(longTts.status, 400);
});
