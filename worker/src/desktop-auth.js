/**
 * Windows 桌寵外部瀏覽器快速登入交接：
 * 1. POST /api/auth/desktop/init    — 桌寵產生 5 分鐘有效的一次性 code + 私密 pollToken
 * 2. GET  /api/auth/desktop/start   — 在系統預設瀏覽器開啟；未登入自動走 Google OAuth，已登入顯示確認頁
 * 3. POST /api/auth/desktop/approve — 使用者在瀏覽器點擊確認核准（驗證 session 與白名單）
 * 4. POST /api/auth/desktop/claim   — 桌寵輪詢領取；已核准即一次性刪除交接紀錄並對桌寵簽發正式 session cookie
 */
import { siteOrigin, nowSec } from './config.js';
import { randomToken, sha256Hex, createSession, sessionCookie } from './session.js';
import { authenticate, isEmailAllowed } from './access.js';
import { json, error } from './http.js';
import * as db from './db.js';

const GRANT_TTL = 300;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const escHtml = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function htmlPage(title, bodyHtml, status = 200) {
  const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(title)} · 語言學習桌寵</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; padding: 24px;
    background: #0f1115; color: #f0f3f7;
    font-family: "Segoe UI", "Microsoft JhengHei", system-ui, sans-serif;
    display: flex; align-items: center; justify-content: center;
  }
  main {
    width: 100%; max-width: 440px;
    background: #181a1f; border: 1.5px solid #353b4a;
    border-radius: 18px; padding: 28px 24px;
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.45);
  }
  h1 { margin: 0 0 10px; font-size: 20px; color: #5cd69a; }
  p { margin: 0 0 14px; font-size: 14.5px; line-height: 1.65; color: #c7d0dc; }
  .email {
    display: inline-block; padding: 6px 12px; border-radius: 10px;
    background: #222630; border: 1px solid #3c4252;
    color: #f0f3f7; font-weight: 700; font-size: 14px; margin-bottom: 16px;
  }
  .actions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 8px; }
  button, a.btn {
    display: inline-flex; align-items: center; justify-content: center;
    min-height: 42px; padding: 0 18px; border-radius: 999px;
    font-size: 14.5px; font-weight: 800; cursor: pointer; text-decoration: none;
    border: 1.5px solid #3c4252; background: #222630; color: #f0f3f7;
  }
  button.primary { background: #5cd69a; border-color: #5cd69a; color: #0c1310; }
  button.primary:hover { filter: brightness(1.06); }
  .note { font-size: 12.5px; color: #8c96a6; margin-top: 14px; margin-bottom: 0; }
</style>
</head>
<body><main>${bodyHtml}</main></body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

/**
 * POST /api/auth/desktop/init：建立一次性 5 分鐘授權交接碼與輪詢憑證。
 */
export async function handleDesktopAuthInit(request, env) {
  const origin = siteOrigin(env);
  if (!origin) return error('INTERNAL', 500);
  const now = nowSec(env);
  const code = randomToken(32);
  const pollToken = randomToken(32);
  await db.purgeExpiredDesktopGrants(env.DB, now);
  await db.insertDesktopGrant(env.DB, {
    codeHash: await sha256Hex(code),
    pollHash: await sha256Hex(pollToken),
    now,
    expiresAt: now + GRANT_TTL,
  });
  return json({
    loginUrl: `${origin}/api/auth/desktop/start?code=${encodeURIComponent(code)}`,
    pollToken,
    expiresIn: GRANT_TTL,
  });
}

/**
 * GET /api/auth/desktop/start?code=...：
 * 若瀏覽器尚未登入本站，自動導入標準 Google OAuth；登入後顯示確認按鈕完成桌寵授權。
 */
export async function handleDesktopAuthStart(request, env, ctx, url) {
  const origin = siteOrigin(env);
  const code = String(url.searchParams.get('code') ?? '').trim();
  if (!TOKEN_RE.test(code)) {
    return htmlPage(
      '登入連結無效',
      '<h1>登入連結無效</h1><p>這個桌寵快速登入連結格式不正確，請回到「語言學習桌寵」重新點擊登入。</p>',
      400,
    );
  }
  const now = nowSec(env);
  const grant = await db.findDesktopGrantByCodeHash(env.DB, await sha256Hex(code));
  if (!grant || grant.status !== 'pending' || !(grant.expires_at > now)) {
    return htmlPage(
      '登入連結已過期',
      '<h1>登入連結已過期或已使用</h1><p>為了帳號安全，快速登入連結僅有效 5 分鐘且只能使用一次。請回到桌寵重新點擊「用瀏覽器快速登入」。</p>',
      410,
    );
  }

  const auth = await authenticate(request, env);
  if (auth.response) {
    const returnTo = `/api/auth/desktop/start?code=${encodeURIComponent(code)}`;
    return new Response(null, {
      status: 302,
      headers: {
        location: `${origin}/api/auth/start?returnTo=${encodeURIComponent(returnTo)}`,
        'cache-control': 'no-store',
      },
    });
  }

  return htmlPage(
    '確認登入語言學習桌寵',
    `<h1>確認登入語言學習桌寵</h1>
     <p>即將使用以下已登入的 Google 帳號連動本機的「語言學習桌寵」，同步你的學習進度與待複習題庫：</p>
     <div class="email">${escHtml(auth.user.email)}</div>
     <form method="POST" action="/api/auth/desktop/approve">
       <input type="hidden" name="code" value="${escHtml(code)}">
       <div class="actions">
         <button type="submit" class="primary">確認登入桌寵</button>
         <a class="btn" href="/api/auth/start?returnTo=${encodeURIComponent(`/api/auth/desktop/start?code=${encodeURIComponent(code)}`)}">改用其他 Google 帳號</a>
       </div>
     </form>
     <p class="note">若這不是你本人在桌面桌寵點擊的操作，直接關閉此分頁即可。</p>`,
  );
}

/**
 * POST /api/auth/desktop/approve：使用者於瀏覽器點擊確認後核准一次性交接碼。
 */
export async function handleDesktopAuthApprove(request, env) {
  const auth = await authenticate(request, env);
  if (auth.response) {
    return htmlPage(
      '登入狀態已失效',
      '<h1>請重新登入</h1><p>你的瀏覽器登入工作階段已失效或不在白名單內，請回到桌寵重新發起登入。</p>',
      401,
    );
  }
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  let code = '';
  if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
    const form = await request.formData().catch(() => null);
    code = String(form?.get('code') ?? '').trim();
  } else {
    const body = await request.json().catch(() => null);
    code = String(body?.code ?? '').trim();
  }
  if (!TOKEN_RE.test(code)) {
    return htmlPage('驗證碼無效', '<h1>驗證碼無效</h1><p>請回到桌寵重新發起快速登入。</p>', 400);
  }
  const now = nowSec(env);
  const ok = await db.approveDesktopGrant(env.DB, {
    codeHash: await sha256Hex(code),
    userId: auth.user.id,
    now,
  });
  if (!ok) {
    return htmlPage(
      '登入連結已過期',
      '<h1>登入連結已過期或已使用</h1><p>請回到「語言學習桌寵」重新點擊「用瀏覽器快速登入」。</p>',
      410,
    );
  }
  return htmlPage(
    '已完成桌寵登入',
    `<h1>✓ 已完成桌寵登入</h1>
     <p>帳號 <strong>${escHtml(auth.user.email)}</strong> 已授權給本機「語言學習桌寵」。</p>
     <p>現在可以安全關閉這個分頁，桌寵會在 1～2 秒內自動完成同步。</p>`,
  );
}

/**
 * POST /api/auth/desktop/claim：桌寵輪詢領取正式 session cookie。
 */
export async function handleDesktopAuthClaim(request, env) {
  const body = await request.json().catch(() => null);
  const pollToken = String(body?.pollToken ?? '').trim();
  if (!TOKEN_RE.test(pollToken)) return error('INVALID_INPUT', 400);

  const now = nowSec(env);
  const pollHash = await sha256Hex(pollToken);
  const row = await db.findDesktopGrantByPollHash(env.DB, pollHash);
  if (!row || !(row.expires_at > now)) {
    return json({ status: 'expired' });
  }
  if (row.status !== 'approved' || !row.user_id || !row.email) {
    return json({ status: 'pending' });
  }
  if (!(await isEmailAllowed(env, row.email))) {
    await db.consumeApprovedDesktopGrant(env.DB, pollHash, now);
    return error('NOT_ALLOWED', 403);
  }

  const consumed = await db.consumeApprovedDesktopGrant(env.DB, pollHash, now);
  if (!consumed) return json({ status: 'expired' });

  await db.purgeExpiredSessions(env.DB, now);
  const token = await createSession(env.DB, consumed.user_id, now);
  return json(
    { status: 'authenticated', email: row.email, role: row.role ?? 'member' },
    200,
    { 'set-cookie': sessionCookie(token) },
  );
}
