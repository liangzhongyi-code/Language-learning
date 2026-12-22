/**
 * 私人影片歌詞庫與介面偏好儲存層（獨立於既有學習備份白名單）。
 *
 * - lang-learn.custom-videos.v1：保存使用者自行匯入的 YouTube 影片與歌詞（上限 50 部）
 * - lang-learn.video-ui.v1：保存播放器顯示開關（假名、中文、盲聽、自動捲動、語速）
 *
 * 刻意不寫入 lang-learn.prefs.v1，避免破壞既有 v1/v2 備份驗證與可攜偏好白名單。
 */

import { MAX_CUSTOM_VIDEOS, PLAYBACK_RATES, sanitizeVideoItem } from '../../core/video-lyrics.js';

const VIDEOS_KEY = 'lang-learn.custom-videos.v1';
const UI_PREF_KEY = 'lang-learn.video-ui.v1';

const DEFAULT_UI_PREFS = Object.freeze({
  showRuby: true,
  showZh: true,
  blindMode: false,
  autoScroll: true,
  rate: 1,
});

/**
 * 讀取本機自訂影片清單（依語言篩選，損毀資料自動略過不拋錯）。
 */
export function loadCustomVideos(lang = 'ja') {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(VIDEOS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => sanitizeVideoItem(item, { defaultLang: item?.lang || lang, allowNoYoutube: false }))
      .filter((item) => item && item.lang === lang);
  } catch {
    return [];
  }
}

/**
 * 讀取全部語言的自訂影片原始陣列，用於寫回時保留其他語言資料。
 */
function loadAllCustomVideos() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(VIDEOS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => sanitizeVideoItem(item, { defaultLang: item?.lang || 'ja', allowNoYoutube: false }))
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * 將完整自訂影片陣列寫入 localStorage，並回傳成功與否。
 */
function persistAll(list) {
  try {
    window.localStorage.setItem(VIDEOS_KEY, JSON.stringify(list.slice(0, MAX_CUSTOM_VIDEOS)));
    return { ok: true, error: '' };
  } catch (cause) {
    const quota = cause?.name === 'QuotaExceededError';
    return {
      ok: false,
      error: quota
        ? '瀏覽器本機儲存空間已滿，請先刪除舊的影片或匯出備份後再試。'
        : '無法寫入本機儲存空間（可能處於停用儲存的模式）。',
    };
  }
}

/**
 * 新增或覆寫一筆自訂影片（依 id 比對），超過上限時拒絕新增並回報原因。
 */
export function saveCustomVideo(rawItem, { lang = 'ja', now = Date.now() } = {}) {
  const clean = sanitizeVideoItem({ ...rawItem, lang, source: 'custom' }, { now, defaultLang: lang, allowNoYoutube: false });
  if (!clean) {
    return { ok: false, error: '請填入有效的 YouTube 網址／ID、標題與至少一句歌詞。', video: null };
  }
  const all = loadAllCustomVideos();
  const idx = all.findIndex((item) => item.id === clean.id);
  if (idx >= 0) {
    clean.createdAt = all[idx].createdAt || clean.createdAt;
    all[idx] = clean;
  } else {
    if (all.length >= MAX_CUSTOM_VIDEOS) {
      return { ok: false, error: `本機自訂影片已達上限（${MAX_CUSTOM_VIDEOS} 部），請先刪除不需要的項目。`, video: null };
    }
    all.unshift(clean);
  }
  const saved = persistAll(all);
  return saved.ok ? { ok: true, error: '', video: clean } : { ok: false, error: saved.error, video: null };
}

/**
 * 批次匯入多筆自訂影片（同 id 覆寫、新 id 加入，直到達到上限）。
 */
export function importCustomVideos(videos, { lang = 'ja', now = Date.now() } = {}) {
  const all = loadAllCustomVideos();
  let added = 0;
  let updated = 0;
  let skipped = 0;
  let seq = 0;
  for (const raw of videos || []) {
    const clean = sanitizeVideoItem({ ...raw, lang: raw.lang || lang, source: 'custom' }, { now: now + seq, defaultLang: lang, allowNoYoutube: false });
    seq += 1;
    if (!clean) {
      skipped += 1;
      continue;
    }
    const idx = all.findIndex((item) => item.id === clean.id);
    if (idx >= 0) {
      clean.createdAt = all[idx].createdAt || clean.createdAt;
      all[idx] = clean;
      updated += 1;
    } else if (all.length < MAX_CUSTOM_VIDEOS) {
      all.unshift(clean);
      added += 1;
    } else {
      skipped += 1;
    }
  }
  const saved = persistAll(all);
  return saved.ok
    ? { ok: true, error: '', added, updated, skipped }
    : { ok: false, error: saved.error, added: 0, updated: 0, skipped };
}

/**
 * 刪除指定 id 的自訂影片。
 */
export function deleteCustomVideo(id) {
  const all = loadAllCustomVideos();
  const next = all.filter((item) => item.id !== id);
  if (next.length === all.length) return { ok: true, error: '' };
  return persistAll(next);
}

/**
 * 匯出當前語言的自訂影片為可攜 JSON 字串。
 */
export function exportCustomVideosJson(lang = 'ja') {
  const list = loadCustomVideos(lang);
  return JSON.stringify({
    format: 'lang-learn-videos',
    version: 1,
    exportedAt: new Date().toISOString(),
    lang,
    videos: list,
  }, null, 2);
}

/**
 * 讀取播放器畫面顯示偏好。
 */
export function loadVideoUiPrefs() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(UI_PREF_KEY) || '{}');
    return {
      showRuby: typeof raw?.showRuby === 'boolean' ? raw.showRuby : DEFAULT_UI_PREFS.showRuby,
      showZh: typeof raw?.showZh === 'boolean' ? raw.showZh : DEFAULT_UI_PREFS.showZh,
      blindMode: typeof raw?.blindMode === 'boolean' ? raw.blindMode : DEFAULT_UI_PREFS.blindMode,
      autoScroll: typeof raw?.autoScroll === 'boolean' ? raw.autoScroll : DEFAULT_UI_PREFS.autoScroll,
      rate: PLAYBACK_RATES.includes(raw?.rate) ? raw.rate : DEFAULT_UI_PREFS.rate,
    };
  } catch {
    return { ...DEFAULT_UI_PREFS };
  }
}

/**
 * 保存播放器畫面顯示偏好（儲存不可用時靜默忽略）。
 */
export function saveVideoUiPrefs(prefs) {
  try {
    window.localStorage.setItem(UI_PREF_KEY, JSON.stringify({
      showRuby: Boolean(prefs.showRuby),
      showZh: Boolean(prefs.showZh),
      blindMode: Boolean(prefs.blindMode),
      autoScroll: Boolean(prefs.autoScroll),
      rate: PLAYBACK_RATES.includes(prefs.rate) ? prefs.rate : 1,
    }));
  } catch {
    /* 儲存不可用時僅維持當頁狀態 */
  }
}
