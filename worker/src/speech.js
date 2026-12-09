/**
 * 雲端 AI 語音辨識備援 API（Cloudflare Workers AI Whisper）：
 * - GET /api/speech/status：回報雲端 AI 辨識是否啟用與目前是否已登入（不洩漏個人資料）
 * - POST /api/speech/transcribe：已登入使用者上傳短錄音（上限 1 MB），透過 Workers AI Whisper 轉成文字
 *
 * 隱私與防濫用保護：
 * - 僅保存匿名化次數紀錄於 speech_usage 供速率限制（每小時 60 次、每日 200 次），絕不寫入音訊內容。
 * - POST 請求在路由前由 checkOrigin 驗證本站 Origin，再由 requireMatchingAccount 驗證登入與白名單。
 */

import { json, error } from './http.js';
import { authenticate, requireMatchingAccount } from './access.js';
import { accessMode, nowSec } from './config.js';
import * as db from './db.js';

export const SPEECH_MODEL = '@cf/openai/whisper-large-v3-turbo';
export const AUDIO_MAX_BYTES = 1_048_576;
export const SPEECH_HOUR_WINDOW_SEC = 3600;
export const SPEECH_DAY_WINDOW_SEC = 86400;
export const SPEECH_HOUR_LIMIT = 60;
export const SPEECH_DAY_LIMIT = 200;

const ALLOWED_LANGS = new Set(['en', 'ja']);

/**
 * 將 Uint8Array 安全轉成 Base64，避免大陣列造成 Function.apply 堆疊溢位。
 */
export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * GET /api/speech/status：前端用來決定是否顯示「雲端 AI 辨識」選項，未登入時回 200（authenticated: false）避免主控台 401 噪音。
 */
export async function handleSpeechStatus(request, env) {
  const available = Boolean(env.AI && typeof env.AI.run === 'function');
  let authenticated = false;
  if (env.DB) {
    const auth = await authenticate(request, env);
    authenticated = Boolean(auth.user);
  }
  return json({
    available,
    authenticated,
    model: available ? SPEECH_MODEL : null,
    limitPerHour: SPEECH_HOUR_LIMIT,
    limitPerDay: SPEECH_DAY_LIMIT,
  });
}

/**
 * POST /api/speech/transcribe：將短錄音送交 Workers AI Whisper 轉寫為文字。
 */
export const handleSpeechTranscribe = requireMatchingAccount(async (request, env, ctx, url, { user, tokenHash }) => {
  if (!env.AI || typeof env.AI.run !== 'function') {
    return error('AI_UNAVAILABLE', 503);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return error('BAD_REQUEST', 400);
  }

  const lang = String(form.get('lang') ?? '').trim().toLowerCase();
  if (!ALLOWED_LANGS.has(lang)) {
    return error('INVALID_LANG', 400);
  }

  const audio = form.get('audio');
  if (!audio || typeof audio.arrayBuffer !== 'function') {
    return error('MISSING_AUDIO', 400);
  }

  const buffer = await audio.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength === 0) {
    return error('EMPTY_AUDIO', 400);
  }
  if (bytes.byteLength > AUDIO_MAX_BYTES) {
    return error('AUDIO_TOO_LARGE', 413);
  }

  const now = nowSec(env);
  const hourSince = now - SPEECH_HOUR_WINDOW_SEC;
  const daySince = now - SPEECH_DAY_WINDOW_SEC;
  const usage = await db.recordSpeechUsage(env.DB, {
    id: crypto.randomUUID(),
    userId: user.id,
    tokenHash,
    mode: accessMode(env),
    lang,
    byteSize: bytes.byteLength,
    now,
    hourSince,
    daySince,
    hourLimit: SPEECH_HOUR_LIMIT,
    dayLimit: SPEECH_DAY_LIMIT,
  });

  if (!usage.access) return error('UNAUTHENTICATED', 401);
  if (!usage.access.allowed) return error('NOT_ALLOWED', 403);
  if (!usage.written) {
    const hourCount = Number(usage.hour?.count) || 0;
    const hitHour = hourCount >= SPEECH_HOUR_LIMIT;
    const oldest = Number(hitHour ? usage.hour?.oldest : usage.day?.oldest) || now;
    const windowSec = hitHour ? SPEECH_HOUR_WINDOW_SEC : SPEECH_DAY_WINDOW_SEC;
    const retryAfter = Math.max(1, oldest + windowSec - now);
    return json({ error: 'RATE_LIMITED' }, 429, { 'Retry-After': String(retryAfter) });
  }

  let aiResult;
  try {
    aiResult = await env.AI.run(SPEECH_MODEL, {
      audio: bytesToBase64(bytes),
      language: lang,
      vad_filter: true,
    });
  } catch (cause) {
    console.error('worker: speech transcribe failed', cause?.name ?? 'Error');
    return error('TRANSCRIBE_FAILED', 502);
  }

  const text = typeof aiResult?.text === 'string' ? aiResult.text.trim() : '';
  const usedHour = (Number(usage.hour?.count) || 0) + 1;
  const usedDay = (Number(usage.day?.count) || 0) + 1;

  return json({
    text,
    lang,
    model: SPEECH_MODEL,
    remainingHour: Math.max(0, SPEECH_HOUR_LIMIT - usedHour),
    remainingDay: Math.max(0, SPEECH_DAY_LIMIT - usedDay),
  });
});
