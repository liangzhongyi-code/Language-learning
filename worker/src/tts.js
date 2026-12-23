/**
 * 輕量朗讀音訊備援：GET /api/tts?lang=ja&text=...
 * 專供未安裝系統日文／英文語音包的裝置（例如 Windows WebView2 桌寵）在 Web Speech 無對應語音時備援發音。
 * 嚴格限制語言白名單與字數上限，並以 Cloudflare 邊緣長期快取避免重複向外部請求。
 */
import { error } from './http.js';

const ALLOWED_LANGS = new Set(['ja', 'en']);
const MAX_TEXT_LEN = 80;

export async function handleTts(request, env, ctx, url) {
  const lang = String(url.searchParams.get('lang') ?? 'ja').trim().toLowerCase();
  const text = String(url.searchParams.get('text') ?? '').trim();
  if (!ALLOWED_LANGS.has(lang)) return error('INVALID_INPUT', 400);
  if (!text || text.length > MAX_TEXT_LEN) return error('INVALID_INPUT', 400);

  const upstream = new URL('https://translate.google.com/translate_tts');
  upstream.searchParams.set('ie', 'UTF-8');
  upstream.searchParams.set('tl', lang);
  upstream.searchParams.set('client', 'tw-ob');
  upstream.searchParams.set('q', text);

  let resp;
  try {
    resp = await fetch(upstream.href, {
      headers: { 'user-agent': 'Mozilla/5.0' },
      cf: { cacheTtl: 604800, cacheEverything: true },
    });
  } catch {
    return error('TTS_UNAVAILABLE', 502);
  }
  if (!resp.ok) return error('TTS_UNAVAILABLE', 502);

  const audio = await resp.arrayBuffer();
  return new Response(audio, {
    status: 200,
    headers: {
      'content-type': 'audio/mpeg',
      'cache-control': 'public, max-age=604800',
    },
  });
}
