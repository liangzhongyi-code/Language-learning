/**
 * 雲端共享影片庫與 Gemini YouTube 解析 API 測試（真實本機 D1 + 本機假 Gemini 伺服器）。
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import worker from '../worker/src/index.js';
import { SESSION_COOKIE, sha256Hex, randomToken } from '../worker/src/session.js';
import {
  VIDEO_AI_DAILY_LIMIT,
  extractYoutubeIdStrict,
  sanitizeAnalyzedPayload,
  taipeiDayKey,
} from '../worker/src/videos.js';
import {
  createTestDb,
  workerEnv,
  clearTables,
  TEST_SITE,
} from './helpers/worker-env.mjs';

let db;
let mockServer;
let mockBase;
let mockCalls = [];
let mockBehavior = 'ok';

function startMockGemini() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        const body = JSON.parse(raw || '{}');
        mockCalls.push({
          url: req.url,
          apiKey: req.headers['x-goog-api-key'],
          revision: req.headers['api-revision'],
          body,
        });
        if (mockBehavior === 'fail-500') {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'simulated error' } }));
          return;
        }
        const videoUri = body.input?.find((p) => p.type === 'video')?.uri || '';
        const ytId = videoUri.split('v=')[1] || 'unknown';
        const analyzed = {
          title: `測試歌曲 ${ytId}`,
          artist: 'ヨルシカ',
          level: 2,
          tags: ['測試標籤', '抒情歌'],
          cues: [
            {
              startSec: 1.5,
              endSec: 5.2,
              text: '晴るる空に花を咲かせて',
              reading: 'はるるそらにはなをさかせて',
              ruby: [
                { text: '晴', reading: 'は', at: 0 },
                { text: '空', reading: 'そら', at: 99 }, // 刻意給錯索引，驗證自動校正
                { text: '花', reading: 'はな', at: 5 },
              ],
              zh: '在放晴的天空綻放花朵',
              note: '「咲かせて」是使役形て形。',
            },
            {
              startSec: 5.2,
              endSec: 9.8,
              text: '風になるように',
              reading: 'かぜになるように',
              ruby: [{ text: '風', reading: 'かぜ', at: 0 }],
              zh: '如同化作微風般',
              note: '',
            },
          ],
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: 'int_test',
          status: 'completed',
          steps: [
            {
              type: 'model_output',
              content: [{ type: 'text', text: JSON.stringify(analyzed) }],
            },
          ],
        }));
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
  const started = await startMockGemini();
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
  mockBehavior = 'ok';
});

async function seedUser(DB, { email, role = 'member', allowed = true, now = 1766448000 }) {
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
    .bind(tokenHash, id, now, now + 86400 * 7).run();
  return { id, email, token, role };
}

function makeEnv(nowSecVal = 1766448000, extra = {}) {
  return workerEnv(db.env.DB, {
    TEST_NOW: () => nowSecVal * 1000,
    GEMINI_API_KEY: 'test-gemini-key',
    GEMINI_API_BASE: mockBase,
    ...extra,
  });
}

function analyzeReq(token, payload, origin = TEST_SITE) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Cookie = `${SESSION_COOKIE}=${token}`;
  if (origin !== null) headers.Origin = origin;
  return new Request(`${TEST_SITE}/api/videos/analyze`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

test('純函式：YouTube ID 嚴格驗證、台灣日界與 ruby 索引校正', () => {
  assert.equal(extractYoutubeIdStrict('https://www.youtube.com/watch?v=CkvWJNt77mU'), 'CkvWJNt77mU');
  assert.equal(extractYoutubeIdStrict('https://youtu.be/CkvWJNt77mU?t=12'), 'CkvWJNt77mU');
  assert.equal(extractYoutubeIdStrict('https://evil.example.com/watch?v=CkvWJNt77mU'), null);
  assert.equal(extractYoutubeIdStrict('javascript:alert(1)'), null);

  // 2026-12-22T16:30:00Z = 2026-12-23T00:30:00+08:00
  assert.equal(taipeiDayKey(Date.parse('2026-12-22T16:30:00Z') / 1000), '2026-12-23');
  assert.equal(taipeiDayKey(Date.parse('2026-12-22T15:59:59Z') / 1000), '2026-12-22');

  const out = sanitizeAnalyzedPayload(JSON.stringify({
    title: '測試',
    cues: [{ startSec: 2, endSec: 1, text: '空を見る', reading: 'そらをみる', ruby: [{ text: '空', reading: 'そら', at: 50 }], zh: '看天空' }],
  }), { youtubeId: 'CkvWJNt77mU', lang: 'ja' });
  assert.equal(out.cues[0].ruby[0].at, 0);
  assert.ok(out.cues[0].endSec > out.cues[0].startSec);
});

test('GET /api/videos/status 正確區分未登入、擁有者無限次與一般成員每日 3 首', async () => {
  const env = makeEnv();
  const unauth = await worker.fetch(new Request(`${TEST_SITE}/api/videos/status`), env, {});
  assert.equal(unauth.status, 200);
  assert.equal((await unauth.json()).authenticated, false);

  const owner = await seedUser(db.env.DB, { email: 'owner@example.test', role: 'owner' });
  const rOwner = await worker.fetch(new Request(`${TEST_SITE}/api/videos/status`, {
    headers: { Cookie: `${SESSION_COOKIE}=${owner.token}` },
  }), env, {});
  const ownerBody = await rOwner.json();
  assert.equal(ownerBody.unlimited, true);
  assert.equal(ownerBody.remainingToday, null);

  const member = await seedUser(db.env.DB, { email: 'member@example.test', role: 'member' });
  const rMember = await worker.fetch(new Request(`${TEST_SITE}/api/videos/status`, {
    headers: { Cookie: `${SESSION_COOKIE}=${member.token}` },
  }), env, {});
  const memberBody = await rMember.json();
  assert.equal(memberBody.unlimited, false);
  assert.equal(memberBody.dailyLimit, VIDEO_AI_DAILY_LIMIT);
  assert.equal(memberBody.remainingToday, 3);
});

test('非擁有者每日限 3 首、D1 快取命中不扣額度、解析失敗不扣額度、隔日自動重置', async () => {
  const day1 = Math.floor(Date.parse('2026-12-23T02:00:00+08:00') / 1000);
  const day2 = Math.floor(Date.parse('2026-12-24T00:05:00+08:00') / 1000);
  const memberA = await seedUser(db.env.DB, { email: 'a@example.test', role: 'member', now: day1 });
  const memberB = await seedUser(db.env.DB, { email: 'b@example.test', role: 'member', now: day1 });

  const env1 = makeEnv(day1);

  /* 失敗不扣額度 */
  mockBehavior = 'fail-500';
  const failed = await worker.fetch(analyzeReq(memberA.token, { youtubeUrl: 'https://youtu.be/aaaaaaaaaaa', lang: 'ja' }), env1, {});
  assert.equal(failed.status, 502);
  mockBehavior = 'ok';

  /* 第 1 首成功：寫入 D1 且校正 ruby 索引 */
  const r1 = await worker.fetch(analyzeReq(memberA.token, { youtubeUrl: 'https://youtu.be/aaaaaaaaaaa', lang: 'ja' }), env1, {});
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.equal(d1.cached, false);
  assert.equal(d1.remainingToday, 2);
  assert.equal(d1.video.source, 'cloud');
  assert.equal(d1.video.cues[0].ruby[1].at, 3, '空 應被自動校正到索引 3');
  assert.equal(mockCalls.length, 2, '含前面失敗那次共呼叫過 2 次 mock');

  /* 成員 B 貼同一支影片：直接命中 D1 快取、不呼叫 Gemini、不扣 B 的額度 */
  const rCached = await worker.fetch(analyzeReq(memberB.token, { youtubeUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', lang: 'ja' }), env1, {});
  assert.equal(rCached.status, 200);
  const dCached = await rCached.json();
  assert.equal(dCached.cached, true);
  assert.equal(dCached.remainingToday, 3);
  assert.equal(mockCalls.length, 2, '命中快取不應再呼叫 Gemini');

  /* 成員 A 再解析第 2、3 首成功，第 4 首回 429 */
  const r2 = await worker.fetch(analyzeReq(memberA.token, { youtubeUrl: 'https://youtu.be/bbbbbbbbbbb', lang: 'ja' }), env1, {});
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).remainingToday, 1);

  const r3 = await worker.fetch(analyzeReq(memberA.token, { youtubeUrl: 'https://youtu.be/ccccccccccc', lang: 'ja' }), env1, {});
  assert.equal(r3.status, 200);
  assert.equal((await r3.json()).remainingToday, 0);

  const r4 = await worker.fetch(analyzeReq(memberA.token, { youtubeUrl: 'https://youtu.be/ddddddddddd', lang: 'ja' }), env1, {});
  assert.equal(r4.status, 429);
  assert.equal((await r4.json()).error, 'DAILY_LIMIT_REACHED');

  /* 隔天台灣時間 00:05 自動重置，可再次解析 */
  const rNextDay = await worker.fetch(analyzeReq(memberA.token, { youtubeUrl: 'https://youtu.be/ddddddddddd', lang: 'ja' }), makeEnv(day2), {});
  assert.equal(rNextDay.status, 200);
  assert.equal((await rNextDay.json()).remainingToday, 2);
});

test('擁有者無每日上限、可強制重新解析，且刪除權限正確隔離', async () => {
  const now = Math.floor(Date.parse('2026-12-23T02:00:00+08:00') / 1000);
  const owner = await seedUser(db.env.DB, { email: 'owner@example.test', role: 'owner', now });
  const member = await seedUser(db.env.DB, { email: 'member@example.test', role: 'member', now });
  const env = makeEnv(now);

  /* 擁有者連續解析 4 首都不受限 */
  for (const id of ['11111111111', '22222222222', '33333333333', '44444444444']) {
    const res = await worker.fetch(analyzeReq(owner.token, { youtubeUrl: `https://youtu.be/${id}`, lang: 'ja' }), env, {});
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.unlimited, true);
    assert.equal(body.cached, false);
  }
  assert.equal(mockCalls.length, 4);

  /* 擁有者可強制重新解析 */
  const forced = await worker.fetch(analyzeReq(owner.token, { youtubeUrl: 'https://youtu.be/11111111111', lang: 'ja', force: true }), env, {});
  assert.equal(forced.status, 200);
  assert.equal((await forced.json()).cached, false);
  assert.equal(mockCalls.length, 5);

  /* 列表可查到 4 首 */
  const listRes = await worker.fetch(new Request(`${TEST_SITE}/api/videos?lang=ja`, {
    headers: { Cookie: `${SESSION_COOKIE}=${member.token}` },
  }), env, {});
  assert.equal(listRes.status, 200);
  const listed = await listRes.json();
  assert.equal(listed.videos.length, 4);

  /* 一般成員不能刪除擁有者的影片（403） */
  const forbiddenDel = await worker.fetch(new Request(`${TEST_SITE}/api/videos/yt-ja-11111111111`, {
    method: 'DELETE',
    headers: { Cookie: `${SESSION_COOKIE}=${member.token}`, Origin: TEST_SITE },
  }), env, {});
  assert.equal(forbiddenDel.status, 403);

  /* 擁有者可刪除任意影片（200） */
  const okDel = await worker.fetch(new Request(`${TEST_SITE}/api/videos/yt-ja-11111111111`, {
    method: 'DELETE',
    headers: { Cookie: `${SESSION_COOKIE}=${owner.token}`, Origin: TEST_SITE },
  }), env, {});
  assert.equal(okDel.status, 200);
});
