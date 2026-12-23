/**
 * 角落迷你學習小工具（桌寵模式）的純核心邏輯：
 * - 50 音 10 段漸進分組（從 あ行 5 字開始）與達標自動建議解鎖
 * - 50 音與 N5 單字（含待複習優先）的加權抽題與四選一干擾挑選
 * - 向下相容的設定與進度正規化（版本升級不壞檔）
 *
 * 本模組屬於 core 層，不存取 DOM 或瀏覽器全域，供網頁與 Node 測試共用。
 */

import { shuffle } from './shuffle.js';

export const WIDGET_SCHEMA_VERSION = 1;

/**
 * 50 音漸進分組：預設只開第一組 あ行，每組熟練達標後依序解鎖下一行。
 */
export const WIDGET_KANA_GROUPS = Object.freeze([
  { key: 'a', label: 'あ行', short: 'あ', type: 'seion', rows: ['あ'], hint: '最基礎 5 個母音，從這裡開始' },
  { key: 'ka', label: 'か行', short: 'か', type: 'seion', rows: ['か'], hint: 'k 音系列（か き く け こ）' },
  { key: 'sa', label: 'さ行', short: 'さ', type: 'seion', rows: ['さ'], hint: 's 音系列（さ し す せ そ）' },
  { key: 'ta', label: 'た行', short: 'た', type: 'seion', rows: ['た'], hint: 't 音系列（た ち つ て と）' },
  { key: 'na', label: 'な行', short: 'な', type: 'seion', rows: ['な'], hint: 'n 音系列（な に ぬ ね の）' },
  { key: 'ha', label: 'は行', short: 'は', type: 'seion', rows: ['は'], hint: 'h 音系列（は ひ ふ へ ほ）' },
  { key: 'ma', label: 'ま行', short: 'ま', type: 'seion', rows: ['ま'], hint: 'm 音系列（ま み む め も）' },
  { key: 'yarawa', label: 'や・ら・わ・ん', short: 'やらわ', type: 'seion', rows: ['や', 'ら', 'わ', 'ん'], hint: '清音收尾 11 字' },
  { key: 'dakuon', label: '濁音・半濁音', short: '濁音', types: ['dakuon', 'handakuon'], rows: null, hint: '右上加兩點或小圈（が～ぱ）' },
  { key: 'youon', label: '拗音', short: '拗音', type: 'youon', rows: null, hint: '合體音（きゃ・しゅ・ちょ…）' },
]);

export const WIDGET_GROUP_KEYS = Object.freeze(WIDGET_KANA_GROUPS.map((g) => g.key));
export const WIDGET_CONTENTS = Object.freeze(['kana', 'words']);
export const WIDGET_TABS = Object.freeze(['read', 'quiz']);
export const WIDGET_SCRIPTS = Object.freeze(['hiragana', 'katakana', 'mixed']);
export const WIDGET_QUIZ_MODES = Object.freeze(['glyph-to-romaji', 'romaji-to-glyph', 'audio-to-glyph']);
export const WIDGET_CYCLE_OPTIONS = Object.freeze([0, 15, 30, 60]);
export const WIDGET_VIEW_MODES = Object.freeze(['pet', 'mini']);
export const WIDGET_WORD_LEVELS = Object.freeze([1, 2, 3, 4, 5]);
export const WIDGET_WORD_LEVEL_LABELS = Object.freeze({ 1: 'N5', 2: 'N4', 3: 'N3', 4: 'N2', 5: 'N1' });
export const WIDGET_WORD_FILTERS = Object.freeze(['all', 'due', 'fav']);
export const DEFAULT_WIDGET_SHORTCUT = 'Alt+Q';

export function wordLevelLabel(level) {
  if (typeof level === 'string' && /^N[1-5]$/.test(level)) return level;
  return WIDGET_WORD_LEVEL_LABELS[Number(level)] || 'N5';
}

/**
 * 切換單字級別啟用狀態（N5–N1），至少保留一個級別避免題庫為空。
 */
export function toggleWordLevel(wordLevels, level) {
  const num = Number(level);
  if (!WIDGET_WORD_LEVELS.includes(num)) return wordLevels;
  const set = new Set((wordLevels || [1]).map(Number).filter((n) => WIDGET_WORD_LEVELS.includes(n)));
  if (!set.size) set.add(1);
  if (set.has(num)) {
    if (set.size <= 1) return WIDGET_WORD_LEVELS.filter((n) => set.has(n));
    set.delete(num);
  } else {
    set.add(num);
  }
  return WIDGET_WORD_LEVELS.filter((n) => set.has(n));
}

const SHORTCUT_CODE_MAP = Object.freeze({
  Space: 'Space',
  Tab: 'Tab',
  Backquote: 'Backquote',
  Minus: 'Minus',
  Equal: 'Equal',
  BracketLeft: 'BracketLeft',
  BracketRight: 'BracketRight',
  Comma: 'Comma',
  Period: 'Period',
  Slash: 'Slash',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  Delete: 'Delete',
});

const MODIFIER_ONLY_CODES = new Set([
  'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight',
  'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
]);

const FORBIDDEN_SHORTCUTS = new Set(['Alt+F4', 'Ctrl+Alt+Delete']);

function isFnKeyName(key) {
  return /^(?:F[1-9]|F1[0-9]|F2[0-4])$/.test(key);
}

function normalizePrimaryKeyCode(code) {
  if (typeof code !== 'string' || !code || MODIFIER_ONLY_CODES.has(code)) return null;
  if (/^Key([A-Z])$/.test(code)) return code.slice(3);
  if (/^Digit([0-9])$/.test(code)) return code.slice(5);
  if (isFnKeyName(code)) return code;
  if (Object.prototype.hasOwnProperty.call(SHORTCUT_CODE_MAP, code)) return SHORTCUT_CODE_MAP[code];
  return null;
}

function keyCodeToFnKey(keyCode) {
  const n = Number(keyCode);
  if (Number.isInteger(n) && n >= 112 && n <= 135) return `F${n - 111}`;
  return null;
}

/**
 * 將鍵盤事件轉成 Tauri GlobalShortcut 標準字串（優先使用 event.code，開注音／日文輸入法也能精準錄製）。
 * 回傳 { ok: true, shortcut }、{ ok: false, pending: true }（僅按修飾鍵中）或 { ok: false, reason }。
 */
export function formatShortcutFromKeyEvent(ev) {
  if (!ev || typeof ev !== 'object') return { ok: false, reason: '無效的按鍵輸入。' };
  if (ev.code === 'Escape' || ev.key === 'Escape') return { ok: false, cancel: true };
  if (MODIFIER_ONLY_CODES.has(ev.code)) return { ok: false, pending: true };
  const primary = normalizePrimaryKeyCode(ev.code)
    || (isFnKeyName(ev.key) ? ev.key : null)
    || keyCodeToFnKey(ev.keyCode);
  if (!primary) return { ok: false, reason: '此按鍵不支援，請改用英文字母、數字、方向鍵、空白鍵或 F1–F24。' };

  const mods = [];
  if (ev.ctrlKey) mods.push('Ctrl');
  if (ev.altKey) mods.push('Alt');
  if (ev.shiftKey) mods.push('Shift');
  if (ev.metaKey) mods.push('Super');

  const isFnKey = isFnKeyName(primary);
  if (!isFnKey && mods.length === 0) {
    return { ok: false, reason: '請搭配 Ctrl、Alt 或 Shift（單獨功能鍵支援 F1–F24），避免平常打字誤觸。' };
  }
  if (!isFnKey && mods.length === 1 && mods[0] === 'Shift') {
    return { ok: false, reason: '只按 Shift＋字元會干擾打字，請加按 Ctrl 或 Alt。' };
  }

  const shortcut = [...mods, primary].join('+');
  if (FORBIDDEN_SHORTCUTS.has(shortcut)) {
    return { ok: false, reason: `${shortcut} 為系統保留按鍵，請換一組快捷鍵。` };
  }
  return { ok: true, shortcut };
}

/**
 * 驗證已保存的快捷鍵字串格式是否合法。
 */
export function isValidShortcutString(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 48) return false;
  if (FORBIDDEN_SHORTCUTS.has(raw)) return false;
  const parts = raw.split('+');
  if (!parts.length || parts.length > 5) return false;
  const primary = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  const validMods = new Set(['Ctrl', 'Alt', 'Shift', 'Super']);
  if (new Set(mods).size !== mods.length || mods.some((m) => !validMods.has(m))) return false;
  const isFnKey = isFnKeyName(primary);
  const isPrimary = isFnKey
    || /^[A-Z0-9]$/.test(primary)
    || Object.values(SHORTCUT_CODE_MAP).includes(primary);
  if (!isPrimary) return false;
  if (!isFnKey && mods.length === 0) return false;
  if (!isFnKey && mods.length === 1 && mods[0] === 'Shift') return false;
  return true;
}

const SAME_SOUND = [['o', 'wo'], ['ji', 'di'], ['zu', 'du']];
const soundOf = (romaji) => SAME_SOUND.find((set) => set.includes(romaji))?.[0] ?? romaji;

/**
 * 判斷一筆假名資料屬於哪一個漸進分組。
 */
export function widgetKanaGroupOf(item) {
  if (!item) return null;
  for (const group of WIDGET_KANA_GROUPS) {
    const typeMatch = Array.isArray(group.types)
      ? group.types.includes(item.type)
      : group.type === item.type;
    if (!typeMatch) continue;
    if (!group.rows || group.rows.includes(item.row)) return group.key;
  }
  return null;
}

/**
 * 把假名表攤平成帶分組與字體（平／片）的學習項目。
 */
export function buildWidgetKanaEntries(kanaList) {
  return (kanaList || []).flatMap((item) => {
    const group = widgetKanaGroupOf(item);
    if (!group) return [];
    return ['hiragana', 'katakana'].map((script) => ({
      ...item,
      id: `${item.id}-${script === 'hiragana' ? 'hira' : 'kata'}`,
      baseId: item.id,
      script,
      group,
      glyph: item[script],
      pairGlyph: script === 'hiragana' ? item.katakana : item.hiragana,
    }));
  });
}

/**
 * 依已解鎖分組與平／片／混合模式篩選目前啟用的假名池。
 */
export function filterWidgetKana(entries, { unlockedGroups = ['a'], script = 'hiragana' } = {}) {
  const allowed = new Set(Array.isArray(unlockedGroups) && unlockedGroups.length ? unlockedGroups : ['a']);
  return (entries || []).filter((e) => allowed.has(e.group) && (script === 'mixed' || e.script === script));
}

/**
 * 清理並正規化單筆學習進度。
 */
function normalizeEntryProgress(raw) {
  const right = Number.isInteger(raw?.right) && raw.right > 0 ? raw.right : 0;
  const wrong = Number.isInteger(raw?.wrong) && raw.wrong > 0 ? raw.wrong : 0;
  const streak = Number.isInteger(raw?.streak) && raw.streak > 0 ? raw.streak : 0;
  const lastAt = Number.isFinite(raw?.lastAt) && raw.lastAt > 0 ? raw.lastAt : 0;
  return { right, wrong, streak, lastAt };
}

/**
 * 全版本向下相容的設定與進度正規化。
 * 舊版或未來版若增減欄位，這裡逐欄回落安全預設，不拋錯也不清掉進度。
 */
export function normalizeWidgetState(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const validGroups = Array.isArray(obj.unlockedGroups)
    ? [...new Set(obj.unlockedGroups.filter((k) => WIDGET_GROUP_KEYS.includes(k)))]
    : [];
  const unlockedGroups = validGroups.length ? validGroups : ['a'];
  const rawOpacity = Number(obj.idleOpacity);
  const idleOpacity = Number.isFinite(rawOpacity)
    ? Math.round(Math.min(1, Math.max(0, rawOpacity)) * 100) / 100
    : 0.78;
  const cycleSeconds = WIDGET_CYCLE_OPTIONS.includes(Number(obj.cycleSeconds))
    ? Number(obj.cycleSeconds)
    : 30;
  const progress = {};
  if (obj.progress && typeof obj.progress === 'object') {
    for (const [key, val] of Object.entries(obj.progress)) {
      if (typeof key !== 'string' || !key || key === '__proto__' || key === 'constructor') continue;
      progress[key] = normalizeEntryProgress(val);
    }
  }
  const validLevels = Array.isArray(obj.wordLevels)
    ? WIDGET_WORD_LEVELS.filter((n) => obj.wordLevels.map(Number).includes(n))
    : [];
  const wordLevels = validLevels.length ? validLevels : [1];
  const wordFilter = WIDGET_WORD_FILTERS.includes(obj.wordFilter) ? obj.wordFilter : 'all';
  return {
    schemaVersion: WIDGET_SCHEMA_VERSION,
    content: WIDGET_CONTENTS.includes(obj.content) ? obj.content : 'kana',
    tab: WIDGET_TABS.includes(obj.tab) ? obj.tab : 'read',
    script: WIDGET_SCRIPTS.includes(obj.script) ? obj.script : 'hiragana',
    quizMode: WIDGET_QUIZ_MODES.includes(obj.quizMode) ? obj.quizMode : 'glyph-to-romaji',
    unlockedGroups,
    wordLevels,
    wordFilter,
    muted: obj.muted === true,
    autoAdvance: obj.autoAdvance !== false,
    cycleSeconds,
    idleOpacity,
    fadeOnLeave: obj.fadeOnLeave !== false,
    viewMode: WIDGET_VIEW_MODES.includes(obj.viewMode) ? obj.viewMode : 'mini',
    progress,
  };
}

/**
 * 記錄一題作答結果（回傳新 progress 物件，不修改輸入）。
 */
export function recordWidgetAnswer(progress, itemId, correct, now = Date.now()) {
  const prev = normalizeEntryProgress(progress?.[itemId]);
  const next = {
    right: prev.right + (correct ? 1 : 0),
    wrong: prev.wrong + (correct ? 0 : 1),
    streak: correct ? prev.streak + 1 : 0,
    lastAt: now,
  };
  return { ...(progress || {}), [itemId]: next };
}

/**
 * 計算單一分組的掌握統計與是否已達標建議解鎖下一行。
 * 達標條件：
 * - 該組至少 80% 的字有作答紀錄（且 5 字組須全部練過）
 * - 該組累計作答次數 >= max(8, 字數)
 * - 該組正確率 >= 80%
 */
export function computeGroupStats(groupKey, entries, progress, script = 'hiragana') {
  const items = (entries || []).filter(
    (e) => e.group === groupKey && (script === 'mixed' || e.script === script),
  );
  let practiced = 0;
  let mastered = 0;
  let right = 0;
  let wrong = 0;
  for (const item of items) {
    const stat = normalizeEntryProgress(progress?.[item.id]);
    const total = stat.right + stat.wrong;
    if (total > 0) practiced += 1;
    if (stat.streak >= 2 || (stat.right >= 2 && stat.right / total >= 0.8)) mastered += 1;
    right += stat.right;
    wrong += stat.wrong;
  }
  const attempts = right + wrong;
  const accuracy = attempts > 0 ? Math.round((right / attempts) * 100) : 0;
  const total = items.length;
  const minPracticed = total <= 5 ? total : Math.ceil(total * 0.8);
  const minAttempts = Math.max(8, total);
  const readyToUnlockNext = total > 0
    && practiced >= minPracticed
    && attempts >= minAttempts
    && accuracy >= 80;
  return {
    groupKey,
    total,
    practiced,
    mastered,
    attempts,
    accuracy,
    readyToUnlockNext,
  };
}

/**
 * 找出下一個尚未解鎖的 50 音分組；全部解鎖時回傳 null。
 */
export function nextLockedGroup(unlockedGroups) {
  const set = new Set(unlockedGroups || []);
  return WIDGET_KANA_GROUPS.find((g) => !set.has(g.key)) ?? null;
}

/**
 * 解鎖下一個尚未解鎖的分組，回傳依順序排列的新清單。
 */
export function unlockNextGroup(unlockedGroups) {
  const next = nextLockedGroup(unlockedGroups);
  if (!next) return WIDGET_GROUP_KEYS.filter((k) => (unlockedGroups || []).includes(k));
  const merged = new Set([...(unlockedGroups || []), next.key]);
  return WIDGET_GROUP_KEYS.filter((k) => merged.has(k));
}

/**
 * 手動切換單一分組啟用狀態；若取消後會為空，則保留原本清單避免出不了題。
 */
export function toggleGroupUnlock(unlockedGroups, groupKey) {
  if (!WIDGET_GROUP_KEYS.includes(groupKey)) return unlockedGroups;
  const set = new Set(unlockedGroups || ['a']);
  if (set.has(groupKey)) {
    if (set.size <= 1) return [...set];
    set.delete(groupKey);
  } else {
    set.add(groupKey);
  }
  return WIDGET_GROUP_KEYS.filter((k) => set.has(k));
}

/**
 * 計算單題抽題權重：錯越多、尚未練過、待複習權重越高；連對熟練權重降低。
 */
export function itemWeight(item, progress) {
  const stat = normalizeEntryProgress(progress?.[item.id]);
  const total = stat.right + stat.wrong;
  let w = 1;
  if (total === 0) {
    w = 2.2;
  } else {
    const errorRate = stat.wrong / total;
    w = 1 + errorRate * 3 + Math.min(stat.wrong, 4) * 0.4;
    if (stat.streak >= 3) w *= 0.45;
    else if (stat.streak >= 2) w *= 0.7;
  }
  if (item.isDue) w *= 2.4;
  return Math.max(0.2, w);
}

/**
 * 加權隨機挑出下一題，盡量避開剛做過的那一題。
 */
export function pickWeightedItem(pool, progress, { excludeId = null, rng = Math.random } = {}) {
  if (!pool || !pool.length) return null;
  const candidates = pool.length > 1 && excludeId
    ? pool.filter((item) => item.id !== excludeId)
    : pool;
  const weights = candidates.map((item) => itemWeight(item, progress));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let target = rng() * total;
  for (let i = 0; i < candidates.length; i += 1) {
    target -= weights[i];
    if (target <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

/**
 * 建立一題 50 音四選一。干擾選項只從同套字體、已解鎖池挑選（避開同音重複）。
 */
export function buildKanaQuestion(pool, item, { mode = 'glyph-to-romaji', rng = Math.random } = {}) {
  if (!item) return null;
  const sameScript = (pool || []).filter((e) => e.script === item.script && e.id !== item.id);
  const fallbackPool = (pool || []).filter((e) => e.id !== item.id);
  const source = sameScript.length >= 3 ? sameScript : fallbackPool;
  const takenSounds = new Set([soundOf(item.romaji)]);
  const distractors = [];
  for (const cand of shuffle(source, rng)) {
    const snd = soundOf(cand.romaji);
    if (takenSounds.has(snd)) continue;
    takenSounds.add(snd);
    distractors.push(cand);
    if (distractors.length === 3) break;
  }
  const choices = shuffle([item, ...distractors], rng).map((entry) => ({
    id: entry.id,
    label: mode === 'glyph-to-romaji' ? entry.romaji : entry.glyph,
    sub: mode === 'glyph-to-romaji' ? '' : '',
    correct: entry.id === item.id,
  }));
  return {
    kind: 'kana',
    mode,
    item,
    prompt: mode === 'glyph-to-romaji'
      ? item.glyph
      : mode === 'romaji-to-glyph'
        ? item.romaji
        : '🔊',
    speakText: item.hiragana,
    answerLabel: mode === 'glyph-to-romaji' ? item.romaji : item.glyph,
    choices,
  };
}

/**
 * 整理日文單字池（支援 N5–N1、今日待複習與收藏篩選），待複習詞優先排最前。
 */
export function buildWidgetWordPool(words, dueWordIds = [], { favoriteIds = [], filter = 'all' } = {}) {
  const dueSet = new Set(dueWordIds || []);
  const favSet = new Set(favoriteIds || []);
  const mapped = (words || [])
    .filter((w) => w && w.id && w.target && w.zh)
    .map((w) => {
      const levelNum = Number.isInteger(w.level) ? w.level : ({ N5: 1, N4: 2, N3: 3, N2: 4, N1: 5 }[w.level] || 1);
      return {
        id: w.id,
        target: w.target,
        reading: w.reading || w.target,
        romaji: w.romaji || '',
        zh: w.zh,
        category: w.category || '',
        level: levelNum,
        levelLabel: wordLevelLabel(levelNum),
        isDue: dueSet.has(w.id),
        isFav: favSet.has(w.id),
      };
    });
  const filtered = filter === 'due'
    ? mapped.filter((w) => w.isDue)
    : filter === 'fav'
      ? mapped.filter((w) => w.isFav)
      : mapped;
  return filtered.sort((a, b) => (
    Number(b.isDue) - Number(a.isDue)
    || Number(b.isFav) - Number(a.isFav)
  ));
}

/**
 * 建立一題 N5 單字四選一（看日文＋讀音選中文），優先從同分類挑干擾選項。
 */
export function buildWordQuestion(pool, item, { rng = Math.random } = {}) {
  if (!item) return null;
  const others = (pool || []).filter((w) => w.id !== item.id && w.zh !== item.zh);
  const sameCat = shuffle(others.filter((w) => w.category && w.category === item.category), rng);
  const diffCat = shuffle(others.filter((w) => !w.category || w.category !== item.category), rng);
  const takenZh = new Set([item.zh]);
  const distractors = [];
  for (const cand of [...sameCat, ...diffCat]) {
    if (takenZh.has(cand.zh)) continue;
    takenZh.add(cand.zh);
    distractors.push(cand);
    if (distractors.length === 3) break;
  }
  const choices = shuffle([item, ...distractors], rng).map((entry) => ({
    id: entry.id,
    label: entry.zh,
    correct: entry.id === item.id,
  }));
  return {
    kind: 'words',
    mode: 'word-to-zh',
    item,
    prompt: item.target,
    reading: item.reading !== item.target ? item.reading : '',
    speakText: item.reading || item.target,
    answerLabel: item.zh,
    choices,
  };
}
