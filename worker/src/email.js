/**
 * Resend 郵件通知模組（純 fetch，零執行期依賴）：
 * - 使用者提交問題回報（POST /api/reports）成功寫入 D1 後，透過 ctx.waitUntil 非同步寄信通知站長。
 * - GET /api/admin/email/status：工作人員查看郵件通知是否已啟用與收件人數（不外洩密鑰與完整信箱）。
 * - POST /api/admin/email/test：擁有者寄送一封測試信，立即驗證 RESEND_API_KEY 與收信狀態。
 *
 * 環境變數：
 * - RESEND_API_KEY（Worker Secret，未設定時靜默略過，不影響主流程）
 * - RESEND_FROM（選填；未設定時使用 Resend 免費沙盒寄件人「語言學習 <onboarding@resend.dev>」）
 * - RESEND_TO（選填；逗號分隔收件人，未設定時自動查詢 D1 allowed_emails 中 role = 'owner' 的信箱）
 * - RESEND_API_BASE（僅 ENVIRONMENT === 'test' 時有效，供測試指向本機假伺服器）
 */

import { json, error } from './http.js';
import { requireStaff } from './admin.js';
import { isTestEnv, nowSec, siteOrigin } from './config.js';
import * as db from './db.js';

export const DEFAULT_RESEND_BASE = 'https://api.resend.com';
export const DEFAULT_RESEND_FROM = '語言學習 <onboarding@resend.dev>';
const SEND_TIMEOUT_MS = 8_000;
const EMAIL_PATTERN = /^[^\s@\u0000-\u001f\u007f]+@[^\s@\u0000-\u001f\u007f]+\.[^\s@\u0000-\u001f\u007f]+$/;

const CATEGORY_LABELS = new Map([
  ['question', '題目／翻譯錯誤'],
  ['ui', '畫面或操作問題'],
  ['bug', '功能異常'],
  ['suggestion', '功能建議'],
  ['other', '其他'],
]);

/**
 * HTML 逸出，確保使用者輸入的回報內容不會破壞郵件結構或觸發腳本。
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 清除主旨中的換行與控制字元，並截斷過長文字。
 */
function sanitizeSubject(value, maxChars = 120) {
  const cleaned = String(value ?? '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim();
  const chars = Array.from(cleaned);
  return chars.length > maxChars ? `${chars.slice(0, maxChars - 1).join('')}…` : cleaned;
}

/**
 * 將 Unix 秒格式化為台灣時間（YYYY-MM-DD HH:mm）。
 */
function formatTaipeiTime(unixSec) {
  const shifted = new Date((Number(unixSec) + 8 * 3600) * 1000);
  const y = shifted.getUTCFullYear();
  const mo = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  const h = String(shifted.getUTCHours()).padStart(2, '0');
  const mi = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${y}-${mo}-${d} ${h}:${mi} (UTC+8)`;
}

/**
 * 取得 Resend API 基底網址；僅測試環境允許以 RESEND_API_BASE 覆寫。
 */
export function resendApiBase(env) {
  if (isTestEnv(env) && env?.RESEND_API_BASE) {
    return String(env.RESEND_API_BASE).replace(/\/+$/, '');
  }
  return DEFAULT_RESEND_BASE;
}

/**
 * 檢查是否已設定 RESEND_API_KEY。
 */
export function isEmailConfigured(env) {
  return typeof env?.RESEND_API_KEY === 'string' && env.RESEND_API_KEY.trim().length > 0;
}

/**
 * 決定寄件人標頭；未設定 RESEND_FROM 時採用 Resend 預設沙盒寄件人。
 */
export function resolveFrom(env) {
  const custom = typeof env?.RESEND_FROM === 'string' ? env.RESEND_FROM.replace(/[\r\n]+/g, '').trim() : '';
  return custom || DEFAULT_RESEND_FROM;
}

/**
 * 解析收件人清單：優先讀取 env.RESEND_TO（逗號分隔），否則自動讀取 D1 的 owner 信箱。
 */
export async function resolveRecipients(env) {
  const raw = typeof env?.RESEND_TO === 'string' ? env.RESEND_TO : '';
  if (raw.trim()) {
    const parsed = [...new Set(
      raw.split(',')
        .map((item) => db.normalizeEmail(item))
        .filter((item) => item.length > 0 && item.length <= 254 && EMAIL_PATTERN.test(item)),
    )];
    if (parsed.length > 0) return parsed;
  }
  if (!env?.DB) return [];
  const owners = await db.listOwnerEmails(env.DB);
  return [...new Set(owners.map((email) => db.normalizeEmail(email)).filter((email) => EMAIL_PATTERN.test(email)))];
}

/**
 * 呼叫 Resend REST API 寄送單封郵件；絕不記錄 API Key 或信件內文。
 */
export async function sendResendEmail(env, { to, subject, html, text, replyTo } = {}) {
  if (!isEmailConfigured(env)) return { ok: false, skipped: true, reason: 'NOT_CONFIGURED' };
  const recipients = Array.isArray(to) ? to.filter(Boolean) : [];
  if (recipients.length === 0) return { ok: false, skipped: true, reason: 'NO_RECIPIENT' };

  const payload = {
    from: resolveFrom(env),
    to: recipients,
    subject: sanitizeSubject(subject),
    html,
    text,
  };
  if (typeof replyTo === 'string' && EMAIL_PATTERN.test(replyTo.trim())) {
    payload.reply_to = replyTo.trim();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const response = await fetch(`${resendApiBase(env)}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error('email: resend http error', response.status);
      return { ok: false, status: response.status, reason: 'HTTP_ERROR' };
    }
    const data = await response.json().catch(() => ({}));
    return { ok: true, id: typeof data?.id === 'string' ? data.id : null };
  } catch (cause) {
    console.error('email: resend network error', cause?.name ?? 'Error');
    return { ok: false, reason: 'NETWORK_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 新問題回報寫入成功後的非同步郵件通知。任何失敗皆安全吸收，絕不影響回報 API 回應。
 */
export async function notifyNewReport(env, report) {
  if (!isEmailConfigured(env)) return { ok: false, skipped: true, reason: 'NOT_CONFIGURED' };
  try {
    const recipients = await resolveRecipients(env);
    if (recipients.length === 0) return { ok: false, skipped: true, reason: 'NO_RECIPIENT' };

    let nickname = report.userNickname ?? null;
    if (!nickname && env?.DB && report.userEmail) {
      const allowed = await db.findAllowed(env.DB, report.userEmail).catch(() => null);
      nickname = allowed?.nickname ?? null;
    }

    const categoryLabel = CATEGORY_LABELS.get(report.category) ?? report.category;
    const who = nickname ? `${nickname}（${report.userEmail}）` : (report.userEmail || '未提供');
    const timeText = formatTaipeiTime(report.createdAt ?? nowSec(env));
    const origin = siteOrigin(env);
    const adminUrl = origin ? `${origin}/admin` : '';

    const subject = `[語言學習] 新問題回報（${categoryLabel}）：${sanitizeSubject(report.summary, 60)}`;
    const textLines = [
      '收到一則新的使用者問題回報：',
      '',
      `分類：${categoryLabel}`,
      `回報者：${who}`,
      `時間：${timeText}`,
      report.pagePath ? `發生頁面：${report.pagePath}` : '',
      `主旨：${report.summary}`,
      '',
      '詳細說明：',
      report.detail,
      report.issueCode ? `\n附帶題目回報代碼（請至管理後台解碼檢視）：${String(report.issueCode).slice(0, 120)}` : '',
      adminUrl ? `\n前往管理後台處理：${adminUrl}` : '',
    ].filter((line) => line !== '');

    const html = [
      '<div style="font-family:system-ui,-apple-system,sans-serif;line-height:1.6;color:#111827;max-width:600px">',
      '<h2 style="margin:0 0 12px;font-size:18px">收到新的問題回報</h2>',
      '<table style="border-collapse:collapse;width:100%;margin-bottom:14px;font-size:14px">',
      `<tr><td style="padding:4px 8px 4px 0;color:#4b5563;white-space:nowrap">分類</td><td style="padding:4px 0"><strong>${escapeHtml(categoryLabel)}</strong></td></tr>`,
      `<tr><td style="padding:4px 8px 4px 0;color:#4b5563;white-space:nowrap">回報者</td><td style="padding:4px 0">${escapeHtml(who)}</td></tr>`,
      `<tr><td style="padding:4px 8px 4px 0;color:#4b5563;white-space:nowrap">時間</td><td style="padding:4px 0">${escapeHtml(timeText)}</td></tr>`,
      report.pagePath ? `<tr><td style="padding:4px 8px 4px 0;color:#4b5563;white-space:nowrap">頁面</td><td style="padding:4px 0"><code>${escapeHtml(report.pagePath)}</code></td></tr>` : '',
      '</table>',
      `<p style="margin:0 0 8px;font-size:15px"><strong>${escapeHtml(report.summary)}</strong></p>`,
      `<div style="padding:12px 14px;background:#f3f4f6;border-radius:8px;white-space:pre-wrap;font-size:14px">${escapeHtml(report.detail)}</div>`,
      report.issueCode ? '<p style="margin:12px 0 0;font-size:13px;color:#4b5563">此回報附帶題目診斷代碼，請於管理後台展開自動解碼檢視。</p>' : '',
      adminUrl ? `<p style="margin:16px 0 0"><a href="${escapeHtml(adminUrl)}" style="display:inline-block;padding:8px 16px;background:#10b981;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">前往管理後台處理</a></p>` : '',
      '</div>',
    ].filter(Boolean).join('');

    return await sendResendEmail(env, {
      to: recipients,
      subject,
      html,
      text: textLines.join('\n'),
      replyTo: report.userEmail,
    });
  } catch (cause) {
    console.error('email: notify report error', cause?.name ?? 'Error');
    return { ok: false, reason: 'UNEXPECTED_ERROR' };
  }
}

/**
 * GET /api/admin/email/status：查詢 Resend 郵件通知設定狀態（工作人員限定）。
 */
export const handleAdminEmailStatus = requireStaff(async (request, env) => {
  const configured = isEmailConfigured(env);
  const recipients = await resolveRecipients(env);
  return json({
    configured,
    from: resolveFrom(env),
    recipientCount: recipients.length,
  });
});

/**
 * POST /api/admin/email/test：寄送一封 Resend 測試通知信（僅限擁有者）。
 */
export const handleAdminEmailTest = requireStaff(async (request, env, ctx, url, { user }) => {
  if (user.role !== 'owner') return error('OWNER_ONLY', 403);
  if (!isEmailConfigured(env)) return error('EMAIL_NOT_CONFIGURED', 503);
  const recipients = await resolveRecipients(env);
  if (recipients.length === 0) return error('EMAIL_NO_RECIPIENT', 400);

  const timeText = formatTaipeiTime(nowSec(env));
  const origin = siteOrigin(env);
  const adminUrl = origin ? `${origin}/admin` : '';
  const result = await sendResendEmail(env, {
    to: recipients,
    subject: '[語言學習] Resend 郵件通知測試成功',
    text: [
      '這是一封來自「語言學習」管理後台的測試通知信。',
      `發送時間：${timeText}`,
      `操作帳號：${user.email}`,
      adminUrl ? `管理後台：${adminUrl}` : '',
    ].filter(Boolean).join('\n'),
    html: [
      '<div style="font-family:system-ui,-apple-system,sans-serif;line-height:1.6;color:#111827;max-width:560px">',
      '<h2 style="margin:0 0 10px;font-size:18px">Resend 郵件通知已正常運作</h2>',
      '<p style="margin:0 0 8px;font-size:14px">這是一封來自「語言學習」管理後台的測試信。日後有使用者提交問題回報時，系統會即時寄信通知你。</p>',
      `<p style="margin:0;font-size:13px;color:#4b5563">發送時間：${escapeHtml(timeText)}<br>觸發帳號：${escapeHtml(user.email)}</p>`,
      adminUrl ? `<p style="margin:14px 0 0"><a href="${escapeHtml(adminUrl)}" style="color:#059669">開啟管理後台</a></p>` : '',
      '</div>',
    ].filter(Boolean).join(''),
  });

  if (!result.ok) return error('EMAIL_SEND_FAILED', 502);
  return json({ ok: true, id: result.id, recipientCount: recipients.length });
});
