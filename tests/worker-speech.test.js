/**
 * 雲端 AI 語音辨識備援 API（/api/speech/status 與 /api/speech/transcribe）測試（真實本機 D1）。
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';
import { SESSION_COOKIE, sha256Hex, randomToken } from '../worker/src/session.js';
import { SPEECH_MODEL, AUDIO_MAX_BYTES, SPEECH_HOUR_LIMIT } from '../worker/src/speech.js';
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

async function seedUser(DB, { email, role = 'member', allowed = true, now = 1700000000 }) {
  const id = crypto.randomUUID();
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  if (allowed) {
    await DB.prepare('INSERT INTO allowed_emails(email, nickname, role, created_at) VALUES (?, ?, ?, ?)')
      .bind(email, null, role, now).run();
  }
  await DB.prepare('INSERT INTO users(id, google_sub, email, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, `sub-${id}`, email, now, now).run();
  await DB.prepare('INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, id, now, now + 86400).run();
  return { id, email, token };
}

function makeFormRequest({ token, lang = 'ja', bytes = new Uint8Array([1, 2, 3, 4]), origin = TEST_SITE, includeAudio = true } = {}) {
  const form = new FormData();
  if (lang !== null) form.append('lang', lang);
  if (includeAudio) form.append('audio', new Blob([bytes], { type: 'audio/webm' }), 'clip.webm');
  const headers = {};
  if (token) headers.Cookie = `${SESSION_COOKIE}=${token}`;
  if (origin !== null) headers.Origin = origin;
  return new Request(`${TEST_SITE}/api/speech/transcribe`, {
    method: 'POST',
    headers,
    body: form,
  });
}

test('GET /api/speech/status 回報 AI 啟用與登入狀態，未登入也不噴 401', async () => {
  const noAiEnv = workerEnv(db.env.DB, { TEST_NOW: () => 1700000000_000 });
  const r1 = await worker.fetch(new Request(`${TEST_SITE}/api/speech/status`), noAiEnv, {});
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), {
    available: false,
    authenticated: false,
    model: null,
    limitPerHour: SPEECH_HOUR_LIMIT,
    limitPerDay: 200,
  });

  const user = await seedUser(db.env.DB, { email: 'alice@example.test' });
  const aiEnv = workerEnv(db.env.DB, {
    TEST_NOW: () => 1700000000_000,
    AI: { run: async () => ({ text: 'ok' }) },
  });
  const r2 = await worker.fetch(new Request(`${TEST_SITE}/api/speech/status`, {
    headers: { Cookie: `${SESSION_COOKIE}=${user.token}` },
  }), aiEnv, {});
  assert.equal(r2.status, 200);
  const body = await r2.json();
  assert.equal(body.available, true);
  assert.equal(body.authenticated, true);
  assert.equal(body.model, SPEECH_MODEL);
});

test('POST /api/speech/transcribe 驗證 Origin、登入、白名單與欄位大小限制', async () => {
  const aiCalls = [];
  const env = workerEnv(db.env.DB, {
    TEST_NOW: () => 1700000000_000,
    AI: {
      async run(model, input) {
        aiCalls.push({ model, input });
        return { text: '私はコーヒーを飲みます' };
      },
    },
  });

  /* 未登入 401 */
  const unauth = await worker.fetch(makeFormRequest({}), env, {});
  assert.equal(unauth.status, 401);

  /* 偽造 Origin 403 */
  const member = await seedUser(db.env.DB, { email: 'm@example.test' });
  const badOrigin = await worker.fetch(makeFormRequest({ token: member.token, origin: 'https://evil.example.test' }), env, {});
  assert.equal(badOrigin.status, 403);
  assert.deepEqual(await badOrigin.json(), { error: 'BAD_ORIGIN' });

  /* 不在白名單 403 */
  const outsider = await seedUser(db.env.DB, { email: 'out@example.test', allowed: false });
  const denied = await worker.fetch(makeFormRequest({ token: outsider.token }), env, {});
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: 'NOT_ALLOWED' });

  /* 未綁定 AI 503 */
  const noAi = await worker.fetch(makeFormRequest({ token: member.token }), workerEnv(db.env.DB, { TEST_NOW: () => 1700000000_000 }), {});
  assert.equal(noAi.status, 503);
  assert.deepEqual(await noAi.json(), { error: 'AI_UNAVAILABLE' });

  /* 不支援的語言 400 */
  const badLang = await worker.fetch(makeFormRequest({ token: member.token, lang: 'fr' }), env, {});
  assert.equal(badLang.status, 400);
  assert.deepEqual(await badLang.json(), { error: 'INVALID_LANG' });

  /* 空音檔 400 */
  const empty = await worker.fetch(makeFormRequest({ token: member.token, bytes: new Uint8Array(0) }), env, {});
  assert.equal(empty.status, 400);
  assert.deepEqual(await empty.json(), { error: 'EMPTY_AUDIO' });

  /* 超過 1 MB 413 */
  const huge = await worker.fetch(makeFormRequest({ token: member.token, bytes: new Uint8Array(AUDIO_MAX_BYTES + 1) }), env, {});
  assert.equal(huge.status, 413);
  assert.deepEqual(await huge.json(), { error: 'AUDIO_TOO_LARGE' });

  assert.equal(aiCalls.length, 0);
});

test('POST /api/speech/transcribe 成功呼叫 Whisper、落盤用量且遵守每小時上限，刪帳號一併清除', async () => {
  const aiCalls = [];
  const env = workerEnv(db.env.DB, {
    TEST_NOW: () => 1700000000_000,
    AI: {
      async run(model, input) {
        aiCalls.push({ model, input });
        return { text: '  I drink coffee  ' };
      },
    },
  });
  const alice = await seedUser(db.env.DB, { email: 'alice@example.test' });

  const ok = await worker.fetch(makeFormRequest({ token: alice.token, lang: 'en', bytes: new Uint8Array([65, 66, 67]) }), env, {});
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.text, 'I drink coffee');
  assert.equal(body.lang, 'en');
  assert.equal(body.model, SPEECH_MODEL);
  assert.equal(body.remainingHour, SPEECH_HOUR_LIMIT - 1);
  assert.equal(aiCalls.length, 1);
  assert.equal(aiCalls[0].model, SPEECH_MODEL);
  assert.equal(aiCalls[0].input.audio, 'QUJD');
  assert.equal(aiCalls[0].input.language, 'en');
  assert.equal(aiCalls[0].input.vad_filter, true);

  /* 補滿每小時額度後第 61 次應回 429 RATE_LIMITED */
  const stmts = [];
  for (let i = 0; i < SPEECH_HOUR_LIMIT - 1; i += 1) {
    stmts.push(db.env.DB.prepare('INSERT INTO speech_usage(id, user_id, lang, byte_size, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(`fill-${i}`, alice.id, 'en', 128, 1700000000 - 10));
  }
  await db.env.DB.batch(stmts);

  const limited = await worker.fetch(makeFormRequest({ token: alice.token, lang: 'en' }), env, {});
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'RATE_LIMITED' });
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);

  /* 刪除帳號應一併刪除 speech_usage */
  const del = await worker.fetch(new Request(`${TEST_SITE}/api/account`, {
    method: 'DELETE',
    headers: { Cookie: `${SESSION_COOKIE}=${alice.token}`, Origin: TEST_SITE },
  }), env, {});
  assert.equal(del.status, 204);
  const left = await db.env.DB.prepare('SELECT COUNT(*) AS count FROM speech_usage WHERE user_id = ?').bind(alice.id).first();
  assert.equal(Number(left.count), 0);
});
