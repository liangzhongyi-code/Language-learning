/**
 * 雲端共享影片庫與 Gemini YouTube 歌詞／字幕 AI 解析 API：
 * - GET /api/videos/status：回報 AI 解析服務狀態、登入狀態、角色與今日剩餘額度（未登入亦回 200，避免 401 噪音）
 * - GET /api/videos?lang=ja：列出 D1 雲端共享影片庫（須已登入白名單）
 * - POST /api/videos/analyze：輸入 YouTube 連結，先查 D1 快取（命中即秒回不扣額度），否則呼叫 Gemini Interactions API 解析後永久存入 D1
 * - DELETE /api/videos/:id：擁有者可刪任意影片，其餘成員可刪自己建立的影片
 *
 * 額度與安全規則：
 * - 擁有者（role === 'owner'）每日無上限，且可帶 force: true 強制重新解析覆蓋快取。
 * - 非擁有者（admin / member）每日限 3 首（依 Asia/Taipei 日期歸零）；快取命中與解析失敗皆不扣額度。
 * - GEMINI_API_KEY 只存放於 Worker Secret，絕不回傳給瀏覽器；只接受合法 11 碼 YouTube ID。
 */

import { json, error } from './http.js';
import { authenticate, requireUser, requireMatchingAccount } from './access.js';
import { nowSec } from './config.js';
import * as db from './db.js';

export const VIDEO_AI_DAILY_LIMIT = 3;
export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_GEMINI_BASE = 'https://generativelanguage.googleapis.com';
const GEMINI_API_REVISION = '2026-05-20';
const GEMINI_TIMEOUT_MS = 110_000;
const MAX_CUES = 300;
const ALLOWED_LANGS = new Set(['ja', 'en']);
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
]);

/**
 * 將 Unix 秒轉為 Asia/Taipei 的 YYYY-MM-DD（UTC+8，無夏令時間）。
 */
export function taipeiDayKey(unixSec) {
  const shifted = new Date((Number(unixSec) + 8 * 3600) * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 嚴格抽取 11 碼 YouTube 影片 ID，防止任意 URL 注入。
 */
export function extractYoutubeIdStrict(input) {
  const raw = String(input ?? '').trim();
  if (!raw || raw.length > 512) return null;
  if (YOUTUBE_ID_RE.test(raw)) return raw;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;
  if (host === 'youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
    return YOUTUBE_ID_RE.test(id) ? id : null;
  }
  const v = parsed.searchParams.get('v');
  if (v && YOUTUBE_ID_RE.test(v)) return v;
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length >= 2 && ['embed', 'shorts', 'live'].includes(parts[0]) && YOUTUBE_ID_RE.test(parts[1])) {
    return parts[1];
  }
  return null;
}

/**
 * 將 D1 資料列轉成前端影片頁可直接播放的物件格式。
 */
function rowToVideoDto(row, actor) {
  let tags = [];
  let cues = [];
  try { tags = JSON.parse(row.tags_json || '[]'); } catch { tags = []; }
  try { cues = JSON.parse(row.cues_json || '[]'); } catch { cues = []; }
  const isOwner = actor?.role === 'owner';
  const canDelete = Boolean(isOwner || (actor?.id && row.created_by_user_id && row.created_by_user_id === actor.id));
  return {
    id: row.id,
    lang: row.lang,
    source: 'cloud',
    youtubeId: row.youtube_id,
    title: row.title,
    artist: row.artist || '',
    level: Number(row.level) || 3,
    tags: Array.isArray(tags) ? tags : [],
    cues: Array.isArray(cues) ? cues : [],
    model: row.model || '',
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    canDelete,
    canRegenerate: Boolean(isOwner),
  };
}

const ANALYSIS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '歌曲或影片標題' },
    artist: { type: 'string', description: '歌手、創作者或頻道名稱（未知可空字串）' },
    level: { type: 'integer', minimum: 1, maximum: 5, description: '難度分級：1=N5, 2=N4, 3=N3, 4=N2, 5=N1' },
    tags: { type: 'array', items: { type: 'string' }, description: '最多 3 個繁體中文短標籤，如 抒情歌、日語口說、動漫主題曲' },
    cues: {
      type: 'array',
      description: '依時間順序排列的逐句歌詞或語音字幕，覆蓋整支影片',
      items: {
        type: 'object',
        properties: {
          startSec: { type: 'number', description: '本句開始秒數（精準至 0.1 秒）' },
          endSec: { type: 'number', description: '本句結束秒數（必須大於 startSec）' },
          text: { type: 'string', description: '日文原文（含漢字與假名）' },
          reading: { type: 'string', description: '本句完整平假名／片假名讀音（不含漢字）' },
          ruby: {
            type: 'array',
            description: '本句中每個漢字詞的讀音標註',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: '出現在本句中的漢字片段' },
                reading: { type: 'string', description: '該漢字片段的平假名讀音' },
                at: { type: 'integer', description: '該漢字片段在本句 text 中的 0-based 字元起始索引' },
              },
              required: ['text', 'reading'],
            },
          },
          zh: { type: 'string', description: '自然流暢的繁體中文翻譯（台灣用語）' },
          note: { type: 'string', description: '精簡文法或重點單字解說（繁體中文，可為空字串）' },
        },
        required: ['startSec', 'endSec', 'text', 'reading', 'zh'],
      },
    },
  },
  required: ['title', 'cues'],
};

function buildPrompt(lang) {
  if (lang === 'en') {
    return [
      '請仔細聆聽這支公開 YouTube 影片的完整音訊，將所有英文歌詞或對白逐句轉寫為精準時間軸教材，並嚴格輸出 JSON。',
      '規則：',
      '1. startSec 與 endSec 單位為秒（小數點一位），嚴格對齊影片實際發聲時間，不可重疊或倒退。',
      '2. text 為英文原文，reading 留空或同 text，zh 為自然繁體中文翻譯（台灣用語），note 寫一句精簡片語或文法重點（無重點可空字串）。',
      '3. 若是歌曲，略過純音樂間奏；每句長度適中，方便單句循環跟讀。',
    ].join('\n');
  }
  return [
    '請仔細聆聽這支公開 YouTube 影片的完整日文音訊（歌曲或對白），製作給台灣日文學習者使用的逐句歌詞／字幕教材，並嚴格依 JSON Schema 輸出。',
    '規則：',
    '1. startSec 與 endSec 單位為秒（精準到 0.1 秒），嚴格對齊影片實際唱出或說出的秒數，時間遞增不倒退。',
    '2. text 為日文原文（保留正確漢字），reading 為整句純假名讀音（不可留漢字）。',
    '3. ruby 列出本句每個漢字詞 { text, reading, at }，at 是該漢字詞在 text 中的 0-based 字元索引。',
    '4. zh 為自然流暢的繁體中文翻譯（台灣用語）；note 為一句簡短實用的文法或單字提示（30 字以內，若該句重複副歌可簡短或留空）。',
    '5. 盡量完整收錄整支影片的每句歌詞或台詞，略過純音樂前奏與間奏。',
  ].join('\n');
}

/**
 * 從 Gemini Interactions API（支援新版 steps 與舊版 outputs）取出最終文字輸出。
 */
export function extractGeminiOutputText(payload) {
  if (!payload || typeof payload !== 'object') return '';
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }
  const collectTexts = (arr) => {
    const out = [];
    for (const entry of arr || []) {
      if (!entry || typeof entry !== 'object') continue;
      if (entry.type === 'text' && typeof entry.text === 'string') out.push(entry.text);
      if (Array.isArray(entry.content)) out.push(...collectTexts(entry.content));
      if (Array.isArray(entry.outputs)) out.push(...collectTexts(entry.outputs));
      if (Array.isArray(entry.parts)) {
        for (const p of entry.parts) {
          if (typeof p?.text === 'string') out.push(p.text);
        }
      }
    }
    return out;
  };
  if (Array.isArray(payload.steps)) {
    const texts = collectTexts(payload.steps);
    if (texts.length) return texts[texts.length - 1].trim();
  }
  if (Array.isArray(payload.outputs)) {
    const texts = collectTexts(payload.outputs);
    if (texts.length) return texts[texts.length - 1].trim();
  }
  if (Array.isArray(payload.candidates)) {
    const parts = payload.candidates[0]?.content?.parts || [];
    const joined = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('').trim();
    if (joined) return joined;
  }
  return '';
}

/**
 * 校正單句的 ruby 漢字標註索引，確保每個 { text, reading, at } 嚴格對齊 cue.text 且不重疊。
 */
function alignRubyItems(text, rawRuby) {
  if (!text || !Array.isArray(rawRuby) || !rawRuby.length) return [];
  const aligned = [];
  let cursor = 0;
  for (const item of rawRuby) {
    const surface = String(item?.text ?? '').trim();
    const reading = String(item?.reading ?? '').trim();
    if (!surface || !reading || surface === reading) continue;
    let at = Number.isInteger(item?.at) ? item.at : -1;
    if (at < cursor || text.slice(at, at + surface.length) !== surface) {
      at = text.indexOf(surface, cursor);
    }
    if (at < 0) continue;
    aligned.push({ text: surface, reading, at });
    cursor = at + surface.length;
  }
  return aligned;
}

/**
 * 清理並驗證 Gemini 回傳的 JSON，確保欄位完整且符合前端播放器要求。
 */
export function sanitizeAnalyzedPayload(rawText, { youtubeId, lang }) {
  const cleaned = String(rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) throw new Error('EMPTY_AI_RESPONSE');
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('INVALID_AI_JSON');
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.cues)) {
    throw new Error('INVALID_AI_SCHEMA');
  }

  const cues = [];
  let lastStart = -1;
  for (const raw of parsed.cues) {
    if (cues.length >= MAX_CUES) break;
    const text = String(raw?.text ?? '').trim().slice(0, 300);
    if (!text) continue;
    let startSec = Number(raw?.startSec);
    if (!Number.isFinite(startSec) || startSec < 0) {
      startSec = lastStart >= 0 ? Math.round((lastStart + 3) * 10) / 10 : 0;
    } else {
      startSec = Math.round(startSec * 100) / 100;
    }
    if (startSec < lastStart) startSec = lastStart;
    let endSec = Number(raw?.endSec);
    if (!Number.isFinite(endSec) || endSec <= startSec) {
      endSec = Math.round((startSec + 3.5) * 100) / 100;
    } else {
      endSec = Math.round(endSec * 100) / 100;
    }
    lastStart = startSec;
    const reading = String(raw?.reading ?? '').trim().slice(0, 400);
    const zh = String(raw?.zh ?? '').trim().slice(0, 300);
    const note = String(raw?.note ?? '').trim().slice(0, 200);
    const ruby = lang === 'ja' ? alignRubyItems(text, raw?.ruby) : [];
    cues.push({
      id: `c${cues.length + 1}`,
      startSec,
      endSec,
      text,
      reading: reading || text,
      ruby,
      zh,
      note,
    });
  }

  // 收斂相鄰句尾時間避免重疊
  for (let i = 0; i < cues.length - 1; i += 1) {
    if (cues[i].endSec > cues[i + 1].startSec && cues[i + 1].startSec > cues[i].startSec) {
      cues[i].endSec = cues[i + 1].startSec;
    }
  }

  if (!cues.length) throw new Error('NO_CUES_EXTRACTED');

  const title = String(parsed.title ?? '').trim().slice(0, 120) || `YouTube 影片（${youtubeId}）`;
  const artist = String(parsed.artist ?? '').trim().slice(0, 80);
  const rawLevel = Number(parsed.level);
  const level = Number.isInteger(rawLevel) && rawLevel >= 1 && rawLevel <= 5 ? rawLevel : 3;
  const tags = Array.isArray(parsed.tags)
    ? parsed.tags.map((t) => String(t ?? '').trim().slice(0, 20)).filter(Boolean).slice(0, 3)
    : [];

  return { title, artist, level, tags, cues };
}

/**
 * 呼叫 Gemini Interactions REST API 解析公開 YouTube 影片。
 */
async function callGeminiYoutubeAnalysis(env, { youtubeId, lang }) {
  const apiKey = String(env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) throw new Error('AI_NOT_CONFIGURED');
  const model = String(env.GEMINI_VIDEO_MODEL ?? '').trim() || DEFAULT_GEMINI_MODEL;
  const base = String(env.GEMINI_API_BASE ?? '').trim().replace(/\/+$/, '') || DEFAULT_GEMINI_BASE;
  const endpoint = `${base}/v1beta/interactions`;

  const body = {
    model,
    input: [
      { type: 'text', text: buildPrompt(lang) },
      { type: 'video', uri: `https://www.youtube.com/watch?v=${youtubeId}` },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: ANALYSIS_RESPONSE_SCHEMA,
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': GEMINI_API_REVISION,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err?.name === 'AbortError') throw new Error('AI_TIMEOUT');
    throw new Error('AI_NETWORK_ERROR');
  }
  clearTimeout(timer);

  if (!response.ok) {
    let detail = '';
    try {
      const errJson = await response.json();
      detail = String(errJson?.error?.message || '').slice(0, 180);
    } catch { /* 略過 */ }
    const err = new Error(response.status === 429 ? 'UPSTREAM_RATE_LIMITED' : 'UPSTREAM_FAILED');
    err.status = response.status;
    err.detail = detail;
    throw err;
  }

  const payload = await response.json();
  const text = extractGeminiOutputText(payload);
  const sanitized = sanitizeAnalyzedPayload(text, { youtubeId, lang });
  return { ...sanitized, model };
}

/**
 * GET /api/videos/status：查詢 AI 服務可用性、登入角色與今日剩餘額度。
 */
export async function handleVideoStatus(request, env) {
  const configured = Boolean(String(env.GEMINI_API_KEY ?? '').trim());
  const model = String(env.GEMINI_VIDEO_MODEL ?? '').trim() || DEFAULT_GEMINI_MODEL;
  const now = nowSec(env);
  const dayKey = taipeiDayKey(now);

  if (!env.DB) {
    return json({ available: configured, authenticated: false, dailyLimit: VIDEO_AI_DAILY_LIMIT, dayKey, model });
  }
  const auth = await authenticate(request, env);
  if (!auth.user) {
    return json({ available: configured, authenticated: false, dailyLimit: VIDEO_AI_DAILY_LIMIT, dayKey, model });
  }
  const unlimited = auth.user.role === 'owner';
  const usedToday = await db.countVideoAiUsageForDay(env.DB, auth.user.id, dayKey);
  return json({
    available: configured,
    authenticated: true,
    role: auth.user.role,
    unlimited,
    dailyLimit: VIDEO_AI_DAILY_LIMIT,
    usedToday,
    remainingToday: unlimited ? null : Math.max(0, VIDEO_AI_DAILY_LIMIT - usedToday),
    dayKey,
    model,
  });
}

/**
 * GET /api/videos?lang=ja：列出雲端共享影片庫。
 */
export const handleListVideos = requireUser(async (request, env, ctx, url, { user }) => {
  const lang = String(url.searchParams.get('lang') ?? 'ja').trim().toLowerCase();
  if (!ALLOWED_LANGS.has(lang)) return error('INVALID_LANG', 400);
  const rows = await db.listCloudVideos(env.DB, lang, 100);
  return json({
    videos: rows.map((row) => rowToVideoDto(row, user)),
  });
});

/**
 * POST /api/videos/analyze：輸入 YouTube 網址，快取命中直接秒回；否則呼叫 Gemini 解析後永久存 D1。
 */
export const handleAnalyzeVideo = requireMatchingAccount(async (request, env, ctx, url, { user }) => {
  let body;
  try {
    body = await request.json();
  } catch {
    return error('BAD_REQUEST', 400);
  }
  const lang = String(body?.lang ?? 'ja').trim().toLowerCase();
  if (!ALLOWED_LANGS.has(lang)) return error('INVALID_LANG', 400);

  const youtubeId = extractYoutubeIdStrict(body?.youtubeUrl ?? body?.youtubeId);
  if (!youtubeId) return error('INVALID_YOUTUBE_URL', 400);

  const isOwner = user.role === 'owner';
  const force = Boolean(body?.force === true && isOwner);
  const now = nowSec(env);
  const dayKey = taipeiDayKey(now);

  // 1. 先查 D1 共享曲庫：若已存在且非強制重跑，直接秒回且不扣當日額度
  const existing = await db.findCloudVideoByYoutubeId(env.DB, lang, youtubeId);
  if (existing && !force) {
    const usedToday = await db.countVideoAiUsageForDay(env.DB, user.id, dayKey);
    return json({
      video: rowToVideoDto(existing, user),
      cached: true,
      unlimited: isOwner,
      dailyLimit: VIDEO_AI_DAILY_LIMIT,
      usedToday,
      remainingToday: isOwner ? null : Math.max(0, VIDEO_AI_DAILY_LIMIT - usedToday),
      dayKey,
    });
  }

  // 2. 尚未快取：檢查金鑰與每日額度
  if (!String(env.GEMINI_API_KEY ?? '').trim()) {
    return error('AI_NOT_CONFIGURED', 503);
  }
  const usedBefore = await db.countVideoAiUsageForDay(env.DB, user.id, dayKey);
  if (!isOwner && usedBefore >= VIDEO_AI_DAILY_LIMIT) {
    return json({
      error: 'DAILY_LIMIT_REACHED',
      dailyLimit: VIDEO_AI_DAILY_LIMIT,
      usedToday: usedBefore,
      remainingToday: 0,
      dayKey,
    }, 429);
  }

  // 3. 呼叫 Gemini 直接解析 YouTube 公開影片
  let analyzed;
  try {
    analyzed = await callGeminiYoutubeAnalysis(env, { youtubeId, lang });
  } catch (err) {
    const code = err?.message || 'AI_FAILED';
    if (code === 'AI_NOT_CONFIGURED') return error('AI_NOT_CONFIGURED', 503);
    if (code === 'UPSTREAM_RATE_LIMITED') return error('UPSTREAM_RATE_LIMITED', 429);
    if (code === 'AI_TIMEOUT') return error('AI_TIMEOUT', 504);
    console.error('worker: video analyze failed', code, err?.status ?? '', err?.detail ?? '');
    return json({ error: 'ANALYZE_FAILED', reason: code }, 502);
  }

  // 4. 成功後寫入 D1 共享曲庫，並記錄一次今日用量（失敗絕不扣額度）
  const id = `yt-${lang}-${youtubeId}`;
  const saved = await db.upsertCloudVideo(env.DB, {
    id,
    lang,
    youtubeId,
    title: analyzed.title,
    artist: analyzed.artist,
    level: analyzed.level,
    tagsJson: JSON.stringify(analyzed.tags),
    cuesJson: JSON.stringify(analyzed.cues),
    model: analyzed.model,
    userId: user.id,
    email: user.email,
    now,
  });

  await db.recordVideoAiUsage(env.DB, {
    id: crypto.randomUUID(),
    userId: user.id,
    dayKey,
    youtubeId,
    now,
  });

  const usedToday = usedBefore + 1;
  return json({
    video: rowToVideoDto(saved, user),
    cached: false,
    unlimited: isOwner,
    dailyLimit: VIDEO_AI_DAILY_LIMIT,
    usedToday,
    remainingToday: isOwner ? null : Math.max(0, VIDEO_AI_DAILY_LIMIT - usedToday),
    dayKey,
  });
});

/**
 * DELETE /api/videos/:id：刪除雲端曲庫中的影片。
 */
export const handleDeleteVideo = requireMatchingAccount(async (request, env, ctx, url, { user, params }) => {
  const id = decodeURIComponent(String(params?.id ?? '')).trim();
  if (!id || id.length > 64) return error('BAD_REQUEST', 400);
  const existing = await db.findCloudVideoById(env.DB, id);
  if (!existing) return error('NOT_FOUND', 404);
  const isOwner = user.role === 'owner';
  if (!isOwner && existing.created_by_user_id !== user.id) {
    return error('FORBIDDEN', 403);
  }
  const deleted = await db.deleteCloudVideo(env.DB, { id, actorId: user.id, isOwner });
  if (!deleted) return error('NOT_FOUND', 404);
  return json({ ok: true, id });
});
