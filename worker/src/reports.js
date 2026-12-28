/**
 * 問題回報 API：
 * - POST /api/reports：已登入使用者提交回報（1 小時上限 10 筆）
 * - GET /api/reports/mine：已登入使用者查看自己送出的回報紀錄與處理狀態
 * - GET /api/admin/reports：管理員（owner / admin）查看收件箱
 * - PATCH /api/admin/reports/:id：管理員標記狀態（open / read / resolved）
 */
import { json, error } from './http.js';
import { requireMatchingAccount } from './access.js';
import { requireStaff } from './admin.js';
import { accessMode, nowSec } from './config.js';
import * as db from './db.js';
import { notifyNewReport } from './email.js';

const BODY_MAX = 8192;
const SUMMARY_MAX = 100;
const DETAIL_MAX = 2000;
const PAGE_PATH_MAX = 120;
const ISSUE_CODE_MAX = 4000;
const REPORT_RATE_WINDOW_SEC = 3600;
const REPORT_RATE_LIMIT = 10;

const CATEGORIES = new Set(['question', 'ui', 'bug', 'suggestion', 'other']);
const STATUSES = new Set(['open', 'read', 'resolved']);
const REPORT_ID_PATTERN = /^[a-f0-9-]{8,64}$/i;

const ms = (seconds) => (seconds === null || seconds === undefined ? null : seconds * 1000);

/**
 * 讀取 JSON 物件 body；格式不符或過大回 null。
 */
async function readJsonBody(request) {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > BODY_MAX) return null;
  const text = await request.text();
  if (text.length > BODY_MAX) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * 移除控制字元並裁切前後空白（保留換行與 tab 供詳細說明排版）。
 */
function cleanText(value, { multiline = false } = {}) {
  if (typeof value !== 'string') return null;
  const pattern = multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g;
  return value.replace(pattern, '').trim();
}

function toUserReport(row) {
  return {
    id: row.id,
    category: row.category,
    pagePath: row.page_path ?? null,
    summary: row.summary,
    detail: row.detail,
    issueCode: row.issue_code ?? null,
    status: row.status,
    createdAt: ms(row.created_at),
    updatedAt: ms(row.updated_at),
  };
}

function toAdminReport(row) {
  return {
    ...toUserReport(row),
    userEmail: row.user_email,
    userNickname: row.user_nickname ?? null,
    resolvedBy: row.resolved_by ?? null,
  };
}

/**
 * POST /api/reports：已登入使用者送出問題回報。
 */
export const handleCreateReport = requireMatchingAccount(async (request, env, ctx, url, { user, tokenHash }) => {
  const body = await readJsonBody(request);
  if (!body) return error('BAD_REQUEST', 400);

  if (typeof body.category !== 'string' || !CATEGORIES.has(body.category)) {
    return error('INVALID_CATEGORY', 400);
  }
  const summary = cleanText(body.summary);
  if (!summary || Array.from(summary).length > SUMMARY_MAX) {
    return error('INVALID_SUMMARY', 400);
  }
  const detail = cleanText(body.detail, { multiline: true });
  if (!detail || Array.from(detail).length > DETAIL_MAX) {
    return error('INVALID_DETAIL', 400);
  }

  let pagePath = null;
  if (body.pagePath !== undefined && body.pagePath !== null && body.pagePath !== '') {
    const cleaned = cleanText(body.pagePath);
    if (cleaned === null || Array.from(cleaned).length > PAGE_PATH_MAX) {
      return error('INVALID_PAGE_PATH', 400);
    }
    pagePath = cleaned || null;
  }

  let issueCode = null;
  if (body.issueCode !== undefined && body.issueCode !== null && body.issueCode !== '') {
    const cleaned = cleanText(body.issueCode);
    if (cleaned === null || cleaned.length > ISSUE_CODE_MAX) {
      return error('INVALID_ISSUE_CODE', 400);
    }
    issueCode = cleaned || null;
  }

  const now = nowSec(env);
  const since = now - REPORT_RATE_WINDOW_SEC;
  const id = crypto.randomUUID();
  const result = await db.insertIssueReport(env.DB, {
    id,
    userId: user.id,
    userEmail: user.email,
    tokenHash,
    mode: accessMode(env),
    category: body.category,
    pagePath,
    summary,
    detail,
    issueCode,
    now,
    since,
    rateLimit: REPORT_RATE_LIMIT,
  });

  if (!result.access) return error('UNAUTHENTICATED', 401);
  if (!result.access.allowed) return error('NOT_ALLOWED', 403);
  if (!result.written) {
    const oldest = Number(result.recent?.oldest) || now;
    const retryAfter = Math.max(1, oldest + REPORT_RATE_WINDOW_SEC - now);
    return json({ error: 'RATE_LIMITED' }, 429, { 'Retry-After': String(retryAfter) });
  }

  const notifyTask = notifyNewReport(env, {
    id,
    category: body.category,
    pagePath,
    summary,
    detail,
    issueCode,
    userEmail: user.email,
    createdAt: now,
  });
  if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(notifyTask);
  else void notifyTask.catch(() => {});

  return json({
    id,
    category: body.category,
    pagePath,
    summary,
    detail,
    issueCode,
    status: 'open',
    createdAt: ms(now),
    updatedAt: ms(now),
  }, 201);
});

/**
 * GET /api/reports/mine：查詢目前登入使用者自己提交的回報紀錄。
 */
export const handleListMyReports = requireMatchingAccount(async (request, env, ctx, url, { user }) => {
  const rows = await db.listUserReports(env.DB, user.id);
  return json({ reports: rows.map(toUserReport) });
});

/**
 * GET /api/admin/reports：工作人員查看問題回報收件箱，支援 ?status=open|read|resolved。
 */
export const handleAdminListReports = requireStaff(async (request, env, ctx, url) => {
  const statusParam = url.searchParams.get('status');
  let status = null;
  if (statusParam !== null && statusParam !== '' && statusParam !== 'all') {
    if (!STATUSES.has(statusParam)) return error('INVALID_STATUS', 400);
    status = statusParam;
  }
  const { rows, counts } = await db.listAdminReports(env.DB, { status });
  return json({ reports: rows.map(toAdminReport), counts });
});

/**
 * PATCH /api/admin/reports/:id：工作人員更新回報狀態（open / read / resolved）。
 */
export const handleAdminUpdateReport = requireStaff(async (request, env, ctx, url, { user, tokenHash, params }) => {
  const id = String(params?.id ?? '');
  if (!REPORT_ID_PATTERN.test(id)) return error('NOT_FOUND', 404);
  const body = await readJsonBody(request);
  if (!body || typeof body.status !== 'string' || !STATUSES.has(body.status)) {
    return error('INVALID_STATUS', 400);
  }
  const existing = await db.findIssueReport(env.DB, id);
  if (!existing) return error('NOT_FOUND', 404);

  const updated = await db.updateIssueReportStatus(env.DB, {
    id,
    status: body.status,
    actor: user,
    tokenHash,
    now: nowSec(env),
  });
  if (!updated) return error('CONFLICT', 409);
  return json({
    id: updated.id,
    status: updated.status,
    updatedAt: ms(updated.updated_at),
    resolvedBy: updated.resolved_by ?? null,
  });
});
