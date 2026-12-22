/**
 * 影片嵌入與歌詞教學純核心（不碰 DOM 或瀏覽器全域）。
 *
 * 負責：
 * 1. YouTube 網址／ID 白名單解析與驗證
 * 2. LRC、SRT、簡易雙語標記（含行內假名 漢字(かな)）與純歌詞解析
 * 3. 時間軸二分定位、A-B 單句循環判定與 LRC 匯出
 * 4. 私人自訂影片庫的資料清理、容量防線與 JSON 匯出匯入驗證
 */

export const MAX_CUSTOM_VIDEOS = 50;
export const MAX_CUES_PER_VIDEO = 500;
export const MAX_INPUT_CHARS = 200_000;
export const MAX_TITLE_LEN = 120;
export const MAX_ARTIST_LEN = 80;
export const MAX_TEXT_LEN = 400;
export const MAX_NOTE_LEN = 320;
export const DEFAULT_CUE_DURATION_SEC = 6;
export const PLAYBACK_RATES = Object.freeze([0.5, 0.75, 1, 1.25, 1.5]);

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/**
 * 嚴格驗證並擷取 11 碼 YouTube Video ID。
 * 只接受白名單 YouTube 網域的 http/https 網址或純 11 碼 ID，拒絕其他協定或網域。
 */
export function extractYoutubeId(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  if (YOUTUBE_ID_RE.test(raw)) return raw;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (!ALLOWED_YT_HOSTS.has(host)) return null;

  let candidate = '';
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    candidate = url.pathname.split('/').filter(Boolean)[0] || '';
  } else {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch' || !parts.length) {
      candidate = url.searchParams.get('v') || '';
    } else if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) {
      candidate = parts[1] || '';
    } else {
      candidate = url.searchParams.get('v') || '';
    }
  }
  return YOUTUBE_ID_RE.test(candidate) ? candidate : null;
}

/**
 * 解析行內假名標記：例如「晴(は)るる空(そら)に」拆為原文、ruby 陣列與完整假名讀音。
 * 僅在括號前為漢字且括號內全為假名時轉換，避免誤傷英文括號或一般附註。
 */
export function parseInlineRuby(rawText) {
  const input = String(rawText ?? '').trim();
  if (!input) return { text: '', reading: '', ruby: [] };
  const pattern = /([一-龯々ヶ]+)[（(]([ぁ-ゖァ-ヺー]+)[）)]/g;
  let text = '';
  let reading = '';
  const ruby = [];
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(input)) !== null) {
    const prefix = input.slice(lastIndex, match.index);
    text += prefix;
    reading += prefix;
    const kanji = match[1];
    const kana = match[2];
    const at = text.length;
    text += kanji;
    reading += kana;
    ruby.push({ text: kanji, reading: kana, at });
    lastIndex = pattern.lastIndex;
  }
  const tail = input.slice(lastIndex);
  text += tail;
  reading += tail;
  return { text, reading, ruby };
}

/**
 * 將 [mm:ss.xx] 或 hh:mm:ss,xxx 轉為秒數（保留到千分之一秒）；非法格式回傳 null。
 */
export function parseTimestampSec(raw) {
  const s = String(raw ?? '').trim().replace(',', '.');
  const m = /^(?:(\d{1,2}):)?(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?$/.exec(s);
  if (!m) return null;
  const hours = m[1] ? Number(m[1]) : 0;
  const mins = Number(m[2]);
  const secs = Number(m[3]);
  if (m[1] && mins >= 60) return null;
  if (secs >= 60) return null;
  const fracStr = (m[4] || '').padEnd(3, '0').slice(0, 3);
  const frac = fracStr ? Number(fracStr) / 1000 : 0;
  const total = hours * 3600 + mins * 60 + secs + frac;
  return Number.isFinite(total) && total >= 0 ? Math.round(total * 1000) / 1000 : null;
}

/**
 * 將秒數格式化為 mm:ss（或含十分之一／百分之一秒），以整數四捨五入避免 IEEE-754 往返截斷漂移。
 */
export function formatTimestamp(sec, { decimals = 0 } = {}) {
  if (!Number.isFinite(sec) || sec < 0) return '--:--';
  const clamped = Math.max(0, sec);
  const d = Math.max(0, Math.min(2, decimals));
  if (d === 0) {
    const totalWhole = Math.floor(clamped + 1e-9);
    const mins = Math.floor(totalWhole / 60);
    const secs = totalWhole % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const factor = 10 ** d;
  const totalTicks = Math.round(clamped * factor);
  const totalWhole = Math.floor(totalTicks / factor);
  const frac = totalTicks % factor;
  const mins = Math.floor(totalWhole / 60);
  const secs = totalWhole % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(frac).padStart(d, '0')}`;
}

/**
 * 切分「原文 | 中文翻譯 | 文法備註」單行結構。
 * 先以放寬上限解析行內假名，再對產出的純文字與讀音套用 MAX_TEXT_LEN，避免切斷最後一組 漢字(かな)。
 */
function splitPipeFields(line) {
  const parts = String(line ?? '').split('|').map((p) => p.trim());
  const rawMain = (parts[0] || '').slice(0, MAX_TEXT_LEN * 2);
  const parsed = parseInlineRuby(rawMain);
  const text = parsed.text.slice(0, MAX_TEXT_LEN);
  const ruby = parsed.ruby.filter((r) => r.at + r.text.length <= text.length);
  return {
    text,
    reading: (parsed.reading || text).slice(0, MAX_TEXT_LEN),
    ruby,
    zh: (parts[1] || '').slice(0, MAX_TEXT_LEN),
    note: (parts[2] || '').slice(0, MAX_NOTE_LEN),
  };
}

/**
 * 清理 SRT 常見格式標記（<i>、<b>、{\an8} 等）。
 */
function stripSrtMarkup(line) {
  return String(line ?? '')
    .replace(/\{\\[^}]+\}/g, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .trim();
}

/**
 * 嘗試解析 SRT 字幕內容。回傳 null 代表輸入不是 SRT 格式。
 */
function tryParseSrt(source) {
  const arrowRe = /(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/;
  if (!arrowRe.test(source)) return null;
  const blocks = source.replace(/^\uFEFF/, '').split(/\r?\n\s*\r?\n/);
  const hasKana = /[ぁ-ゖァ-ヺ]/;
  const cues = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map(stripSrtMarkup).filter(Boolean);
    if (!lines.length) continue;
    const timeIdx = lines.findIndex((l) => arrowRe.test(l));
    if (timeIdx < 0) continue;
    const m = arrowRe.exec(lines[timeIdx]);
    const startSec = parseTimestampSec(m[1]);
    const endSec = parseTimestampSec(m[2]);
    if (startSec === null || endSec === null) continue;
    const bodyLines = lines.slice(timeIdx + 1);
    if (!bodyLines.length) continue;

    /* 若第 2 行同為日文假名句且第一行未用 | 分隔，視為日文換行合併至原文，避免被誤判成中文翻譯 */
    let mainRaw = bodyLines[0];
    let rest = bodyLines.slice(1);
    if (!mainRaw.includes('|') && rest.length && hasKana.test(mainRaw) && hasKana.test(rest[0]) && !rest[0].includes('|')) {
      mainRaw = `${mainRaw} ${rest[0]}`;
      rest = rest.slice(1);
    }
    const first = splitPipeFields(mainRaw);
    if (!first.text) continue;
    const zh = first.zh || (rest[0] || '').slice(0, MAX_TEXT_LEN);
    const note = first.note || rest.slice(1).join(' ').slice(0, MAX_NOTE_LEN);
    cues.push({
      startSec,
      endSec: endSec > startSec ? endSec : startSec + DEFAULT_CUE_DURATION_SEC,
      text: first.text,
      reading: first.reading,
      ruby: first.ruby,
      zh,
      note,
    });
    if (cues.length >= MAX_CUES_PER_VIDEO) break;
  }
  return cues;
}

/**
 * 補齊缺少 endSec 的時間軸並賦予穩定序號 id。
 * 預設維持歌詞原始順序（preserveOrder: true）以免部分對時或退回重標時重排歌詞；
 * 僅在解析多時間標籤展開的 LRC 時可設 preserveOrder: false 依時間排序。
 */
export function finalizeTimedCues(rawCues, { preserveOrder = true } = {}) {
  const valid = [...rawCues].filter((c) => c && c.text);
  const list = preserveOrder
    ? valid
    : [...valid].sort((a, b) => (a.startSec ?? Infinity) - (b.startSec ?? Infinity));
  return list.slice(0, MAX_CUES_PER_VIDEO).map((cue, idx) => {
    const startSec = Number.isFinite(cue.startSec) ? Math.max(0, Math.round(cue.startSec * 1000) / 1000) : null;
    let endSec = Number.isFinite(cue.endSec) && startSec !== null && cue.endSec > startSec
      ? Math.round(cue.endSec * 1000) / 1000
      : null;
    if (startSec !== null && endSec === null) {
      const next = list.slice(idx + 1).find((n) => Number.isFinite(n.startSec) && n.startSec > startSec);
      if (next) {
        endSec = Math.round(next.startSec * 1000) / 1000;
      } else {
        endSec = Math.round((startSec + DEFAULT_CUE_DURATION_SEC) * 1000) / 1000;
      }
    }
    return {
      id: `c${idx + 1}`,
      startSec,
      endSec,
      text: String(cue.text).slice(0, MAX_TEXT_LEN),
      reading: String(cue.reading || cue.text).slice(0, MAX_TEXT_LEN),
      ruby: Array.isArray(cue.ruby) ? cue.ruby : [],
      zh: String(cue.zh || '').slice(0, MAX_TEXT_LEN),
      note: String(cue.note || '').slice(0, MAX_NOTE_LEN),
    };
  });
}

/**
 * 解析使用者貼上的歌詞（自動辨識 SRT、LRC／區間標記、混合部分對時或無時間碼純文字）。
 * 回傳 { format, hasTimestamps, meta: { title, artist }, cues }。
 */
export function parseLyricsInput(rawText) {
  const source = String(rawText ?? '').slice(0, MAX_INPUT_CHARS).trim();
  const meta = { title: '', artist: '' };
  if (!source) return { format: 'empty', hasTimestamps: false, meta, cues: [] };

  const srtCues = tryParseSrt(source);
  if (srtCues && srtCues.length) {
    return { format: 'srt', hasTimestamps: true, meta, cues: finalizeTimedCues(srtCues, { preserveOrder: false }) };
  }

  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const tsPart = '(?:\\d{1,2}:)?\\d{1,3}:\\d{2}(?:\\.\\d{1,3})?';
  const lrcRangeRe = new RegExp(`^\\[(${tsPart})\\s*-\\s*(${tsPart})\\]\\s*(.*)$`);
  const lrcTagsRe = new RegExp(`^((?:\\[${tsPart}\\])+)\\s*(.*)$`);
  const metaTagRe = /^\[(ti|ar|al|by|offset):([^\]]*)\]$/i;

  const entries = [];
  let hasTimed = false;
  let hasMultiTagExpansion = false;
  let hasUntimed = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const metaMatch = metaTagRe.exec(line);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const val = metaMatch[2].trim();
      if (key === 'ti' && !meta.title) meta.title = val.slice(0, MAX_TITLE_LEN);
      if (key === 'ar' && !meta.artist) meta.artist = val.slice(0, MAX_ARTIST_LEN);
      continue;
    }
    const rangeMatch = lrcRangeRe.exec(line);
    if (rangeMatch) {
      const startSec = parseTimestampSec(rangeMatch[1]);
      const endSec = parseTimestampSec(rangeMatch[2]);
      const fields = splitPipeFields(rangeMatch[3]);
      if (startSec !== null && fields.text) {
        hasTimed = true;
        entries.push({
          startSec,
          endSec: endSec !== null && endSec > startSec ? endSec : null,
          ...fields,
        });
      }
      continue;
    }
    const tagMatch = lrcTagsRe.exec(line);
    if (tagMatch) {
      const tagBlock = tagMatch[1];
      const fields = splitPipeFields(tagMatch[2]);
      const stamps = [...tagBlock.matchAll(/\[([^\]]+)\]/g)]
        .map((m) => parseTimestampSec(m[1]))
        .filter((s) => s !== null);
      if (!fields.text) {
        /* 空時間戳行常作為前一句間奏結尾時間 */
        const endMark = stamps[0];
        const prev = entries[entries.length - 1];
        if (prev && Number.isFinite(prev.startSec) && endMark !== undefined && prev.endSec === null && endMark > prev.startSec) {
          prev.endSec = endMark;
        }
        continue;
      }
      if (stamps.length > 1) hasMultiTagExpansion = true;
      for (const startSec of stamps) {
        hasTimed = true;
        entries.push({ startSec, endSec: null, ...fields });
      }
      continue;
    }
    /* 無時間碼純歌詞行：於混合部分對時或純歌詞模式下皆完整保留 */
    const fields = splitPipeFields(line);
    if (fields.text) {
      hasUntimed = true;
      entries.push({ startSec: null, endSec: null, ...fields });
    }
  }

  if (hasTimed) {
    /* 若全部都有時間碼（典型 LRC 或多標籤副歌展開），先依時間排序再合併同時間雙語；若含未標記句則保留原順序以免錯亂 */
    const ordered = (!hasUntimed || hasMultiTagExpansion) && !hasUntimed
      ? [...entries].sort((a, b) => a.startSec - b.startSec)
      : entries;
    const merged = [];
    for (const item of ordered) {
      const prev = merged[merged.length - 1];
      if (prev && Number.isFinite(prev.startSec) && Number.isFinite(item.startSec) && Math.abs(prev.startSec - item.startSec) <= 0.05) {
        if (!prev.zh && !item.zh) {
          prev.zh = item.text;
        } else {
          prev.note = prev.note ? `${prev.note} / ${item.text}`.slice(0, MAX_NOTE_LEN) : item.text.slice(0, MAX_NOTE_LEN);
        }
        if (item.note && prev.note !== item.note) {
          prev.note = prev.note ? `${prev.note} / ${item.note}`.slice(0, MAX_NOTE_LEN) : item.note;
        }
        if (prev.endSec === null && item.endSec !== null) prev.endSec = item.endSec;
      } else {
        merged.push(item);
      }
    }
    return { format: 'lrc', hasTimestamps: true, meta, cues: finalizeTimedCues(merged, { preserveOrder: true }) };
  }

  const plain = entries.slice(0, MAX_CUES_PER_VIDEO).map((item, idx) => ({
    id: `c${idx + 1}`,
    ...item,
  }));
  return { format: 'plain', hasTimestamps: false, meta, cues: plain };
}

/**
 * 依播放秒數找出目前高亮句索引；逐句掃描所有帶時間碼的項目，
 * 即使中間或開頭存在未標記時間的句子，後方已標記句仍可正確高亮。
 */
export function findActiveCueIndex(cues, currentSec) {
  if (!Array.isArray(cues) || !cues.length || !Number.isFinite(currentSec)) return -1;
  let bestIdx = -1;
  let bestStart = -1;
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    if (!Number.isFinite(cue?.startSec)) continue;
    if (cue.startSec > currentSec + 0.02) continue;
    if (Number.isFinite(cue.endSec) && currentSec > cue.endSec + 0.35) continue;
    if (cue.startSec >= bestStart) {
      bestStart = cue.startSec;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * 判斷單句循環是否已到達尾端應跳回句首。
 */
export function shouldLoopCue(cue, currentSec, { loopEnabled = false, padEndSec = 0.12 } = {}) {
  if (!loopEnabled || !cue || !Number.isFinite(currentSec)) return false;
  if (!Number.isFinite(cue.startSec) || !Number.isFinite(cue.endSec)) return false;
  if (cue.endSec <= cue.startSec) return false;
  return currentSec >= cue.endSec + Math.max(0, padEndSec);
}

/**
 * 將歌詞序列還原為含行內假名的可編輯文字（供編輯教材與匯出 LRC）。
 */
export function formatCueInlineText(cue) {
  const text = String(cue?.text || '');
  const ruby = Array.isArray(cue?.ruby) ? cue.ruby : [];
  if (!ruby.length) return text;
  let out = '';
  let cursor = 0;
  for (const r of ruby) {
    const hinted = Number.isInteger(r.at) && r.at >= cursor && text.startsWith(r.text, r.at) ? r.at : -1;
    const at = hinted >= 0 ? hinted : text.indexOf(r.text, cursor);
    if (at < 0) continue;
    out += text.slice(cursor, at);
    out += `${r.text}(${r.reading})`;
    cursor = at + r.text.length;
  }
  out += text.slice(cursor);
  return out;
}

/**
 * 將教材轉成可編輯的歌詞時間軸文字。
 */
export function serializeCuesForEditor(cues = []) {
  return cues.map((cue) => {
    const bodyParts = [formatCueInlineText(cue)];
    if (cue.zh) bodyParts.push(cue.zh);
    else if (cue.note) bodyParts.push('');
    if (cue.note) bodyParts.push(cue.note);
    const body = bodyParts.join(' | ');
    if (Number.isFinite(cue.startSec) && Number.isFinite(cue.endSec)) {
      return `[${formatTimestamp(cue.startSec, { decimals: 2 })}-${formatTimestamp(cue.endSec, { decimals: 2 })}] ${body}`;
    }
    if (Number.isFinite(cue.startSec)) {
      return `[${formatTimestamp(cue.startSec, { decimals: 2 })}] ${body}`;
    }
    return body;
  }).join('\n');
}

/**
 * 將教材匯出為標準 LRC 文字（便於備份或在其他播放器使用）。
 */
export function exportCuesToLrc(cues = [], { title = '', artist = '' } = {}) {
  const out = [];
  if (title) out.push(`[ti:${title}]`);
  if (artist) out.push(`[ar:${artist}]`);
  for (const cue of cues) {
    if (!Number.isFinite(cue.startSec)) continue;
    const stamp = `[${formatTimestamp(cue.startSec, { decimals: 2 })}]`;
    out.push(`${stamp} ${cue.text}`);
    if (cue.zh) out.push(`${stamp} ${cue.zh}`);
  }
  return out.join('\n');
}

/**
 * 清理單一 ruby 標記，確保僅含合法字串、索引與數量上限。
 */
function sanitizeRuby(list, textLen) {
  if (!Array.isArray(list)) return [];
  const limit = Math.min(textLen, 120);
  const out = [];
  for (const item of list) {
    if (out.length >= limit) break;
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text || '').trim().slice(0, 30);
    const reading = String(item.reading || '').trim().slice(0, 60);
    if (!text || !reading) continue;
    const at = Number.isInteger(item.at) && item.at >= 0 && item.at < textLen ? item.at : undefined;
    out.push(at === undefined ? { text, reading } : { text, reading, at });
  }
  return out;
}

/**
 * 嚴格驗證並正規化一筆影片教材，防止汙染欄位或非法 YouTube ID。
 */
export function sanitizeVideoItem(raw, { now = Date.now(), defaultLang = 'ja', allowNoYoutube = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const lang = raw.lang === 'en' || raw.lang === 'ja' ? raw.lang : defaultLang;
  const youtubeId = raw.youtubeId ? extractYoutubeId(raw.youtubeId) : '';
  if (!youtubeId && !allowNoYoutube) return null;

  const title = String(raw.title ?? '').trim().slice(0, MAX_TITLE_LEN);
  if (!title) return null;

  const artist = String(raw.artist ?? '').trim().slice(0, MAX_ARTIST_LEN);
  const rawLevel = Number(raw.level);
  const level = Number.isInteger(rawLevel) && rawLevel >= 1 && rawLevel <= 5 ? rawLevel : 1;
  const tags = Array.isArray(raw.tags)
    ? [...new Set(raw.tags.map((t) => String(t ?? '').trim().slice(0, 24)).filter(Boolean))].slice(0, 6)
    : [];

  const rawCues = Array.isArray(raw.cues) ? raw.cues : [];
  const cleanedCues = [];
  for (const c of rawCues) {
    if (!c || typeof c !== 'object') continue;
    const text = String(c.text ?? '').trim().slice(0, MAX_TEXT_LEN);
    if (!text) continue;
    const startSec = Number.isFinite(c.startSec) && c.startSec >= 0 ? Math.round(c.startSec * 1000) / 1000 : null;
    const endSec = Number.isFinite(c.endSec) && startSec !== null && c.endSec > startSec
      ? Math.round(c.endSec * 1000) / 1000
      : null;
    cleanedCues.push({
      id: `c${cleanedCues.length + 1}`,
      startSec,
      endSec,
      text,
      reading: String(c.reading ?? text).trim().slice(0, MAX_TEXT_LEN) || text,
      ruby: sanitizeRuby(c.ruby, text.length),
      zh: String(c.zh ?? '').trim().slice(0, MAX_TEXT_LEN),
      note: String(c.note ?? '').trim().slice(0, MAX_NOTE_LEN),
    });
    if (cleanedCues.length >= MAX_CUES_PER_VIDEO) break;
  }
  if (!cleanedCues.length) return null;

  /* 保留原始歌詞順序（不把未標記句強行搬到最後），僅為有 startSec 且缺 endSec 的句子補齊結束時間 */
  const cues = finalizeTimedCues(cleanedCues, { preserveOrder: true });

  const rawId = String(raw.id ?? '').trim();
  const safeId = /^[A-Za-z0-9_-]{3,64}$/.test(rawId) ? rawId : `custom-${now}`;
  const isoNow = new Date(now).toISOString();
  const validCreatedAt = typeof raw.createdAt === 'string'
    && raw.createdAt.length <= 40
    && !Number.isNaN(Date.parse(raw.createdAt))
    ? raw.createdAt
    : isoNow;

  return {
    id: safeId,
    lang,
    source: raw.source === 'builtin' ? 'builtin' : 'custom',
    youtubeId: youtubeId || '',
    title,
    artist,
    level,
    tags,
    cues,
    createdAt: validCreatedAt,
    updatedAt: isoNow,
  };
}

/**
 * 當歌詞沒有手寫 ruby 標記時，自動切出連續漢字片段供點詞查字典與漢字表。
 * 若該句已有 ruby，交由 reading-lookup 的 sentenceSegments 處理。
 */
export function autoKanjiSegments(text) {
  const input = String(text ?? '');
  if (!input) return [];
  const pattern = /[一-龯々ヶ]+/g;
  const segments = [];
  let cursor = 0;
  let match;
  while ((match = pattern.exec(input)) !== null) {
    if (match.index > cursor) {
      segments.push({ text: input.slice(cursor, match.index), at: cursor, lookup: false });
    }
    segments.push({ text: match[0], at: match.index, lookup: true, reading: '' });
    cursor = pattern.lastIndex;
  }
  if (cursor < input.length) {
    segments.push({ text: input.slice(cursor), at: cursor, lookup: false });
  }
  return segments;
}

/**
 * 驗證並解析使用者匯入的歌單 JSON 檔案。
 */
export function parseVideoBundleJson(jsonText, { now = Date.now(), defaultLang = 'ja' } = {}) {
  const rawStr = String(jsonText ?? '').trim();
  if (!rawStr || rawStr.length > 2_000_000) {
    return { ok: false, error: '檔案為空或超過大小上限（2 MB）。', videos: [] };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawStr);
  } catch {
    return { ok: false, error: 'JSON 格式不正確，無法解析。', videos: [] };
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.videos) ? parsed.videos : null;
  if (!list) {
    return { ok: false, error: '找不到 videos 陣列，請確認是本工具匯出的歌單檔案。', videos: [] };
  }
  const videos = [];
  let seq = 0;
  for (const entry of list) {
    const clean = sanitizeVideoItem({ ...entry, source: 'custom' }, { now: now + seq, defaultLang });
    if (clean) {
      videos.push(clean);
      seq += 1;
    }
    if (videos.length >= MAX_CUSTOM_VIDEOS) break;
  }
  if (!videos.length) {
    return { ok: false, error: '檔案中沒有有效的 YouTube 影片與歌詞資料。', videos: [] };
  }
  return { ok: true, error: '', videos };
}
