/**
 * 測驗頁。設定 → 作答 → 結果三個狀態在同一頁切換。
 *
 * 這一層刻意做得很薄：抽題、干擾選項、計分全部在 core/quiz-engine.js，
 * 統計在 core/stats.js。這裡只負責把資料畫出來、把點擊轉成函式呼叫。
 *
 * 固定題面與已提交答案保存至交易儲存；重開可續答，未提交的填空草稿不保存。
 * 答題數逐題累計，全部完成才增加一局，結果畫面不再重算。
 */

import {
  buildSession,
  drawNextQuestion,
  answer,
  isCorrect,
  poolOf,
  progressPercent,
  isAnswered,
  hasKanaVersion,
  KANJI_MODES,
  MIN_POOL,
} from '../core/quiz-engine.js';
import { summarize } from '../core/stats.js';
import { emptyProgress, weakest, dueIds } from '../core/progress.js';
import {
  FREQUENCY_PRESETS,
  normalizeQuizFrequency,
  buildItemWeights,
  frequencySummary,
} from '../core/quiz-frequency.js';
import {
  resolveQuizCount,
  clampCustomCount,
  CUSTOM_COUNT_MIN,
  CUSTOM_COUNT_MAX,
  scopeState,
  scopeTotals,
  strandedReason,
} from '../core/quiz-setup.js';
import { issueReportOf, encodeIssueCode } from '../core/issue-code.js';
import { levelLabel, levelsOf } from '../data/shared/levels.js';
import { JLPT_KIND_KEYS, jlptKindKeyOf, jlptKindsAt } from '../core/jlpt-mondai.js';
import {
  KANA_SCRIPTS,
  KANA_SCRIPT_KEYS,
  KANA_SCRIPT_LABEL,
  KANA_GROUPS,
  KANA_GROUP_KEYS,
  KANA_SEION_GROUP_KEYS,
  kanaEntries,
  kanaFilter,
} from '../core/kana-quiz.js';
import { COMBO_RULES, COMBO_RULE_KEYS, comboEntries, comboFilter } from '../core/kana-combo.js';
import { KANJI_SCOPES, KANJI_SCOPE_KEYS, kanjiFilter } from '../core/kanji-quiz.js';
import { GRAMMAR_BLANK } from '../core/grammar-quiz.js';
import { KANA_SECTIONS, kanaGridHtml } from './kana-chart.js';
import { applySpeechFallback, bindSpeakButtons, SPEAK_ICON } from './speech.js';
import { loadPrefs, setPref, savePrefs, PREFS_IMPORTED_EVENT, PREFS_CHANGED_EVENT } from './prefs.js';
import { awaitLearningStore } from './storage-gate.js';
import { newOperationId, storageMessage } from './platform/learning-store.js';
import { createQuizService } from './platform/quiz-service.js';

const DIRECTION_LABEL = {
  zh2target: { en: '中翻英', ja: '中翻日' },
  target2zh: { en: '英翻中', ja: '日翻中' },
  mixed: { en: '混合', ja: '混合' },
};

const SOURCE_LABEL = { words: '單字', sentences: '句型', mixed: '單字 + 句型', cloze: '填空', scene: '情境', reading: '閱讀', jlpt: 'JLPT 模擬', kana: '五十音', kanji: '漢字讀音', grammar: '文法' };

/**
 * 一個題源至少要有幾題才能開局。
 * 其他題源要從題庫抽三個干擾選項，所以至少四題；JLPT 模擬題的選項寫在每一題裡，
 * 一題就能出——只練「問題2 表記」這種窄範圍時，不能因為湊不到四題就把選項灰掉。
 */
const minPoolOf = (source) => (source === 'jlpt' ? 1 : MIN_POOL);

/**
 * 會受「出題方向」影響的題型。
 * 其餘題型的題面與選項語言是固定的，選了方向也不會有任何變化。
 */
const DIRECTIONAL_SOURCES = ['words', 'sentences', 'mixed'];

/**
 * 五十音的出題方向。內部沿用 target2zh／zh2target，學習紀錄才不必新增方向；
 * 畫面上說的是「看假名」「看羅馬音」，沒有中文的事。
 */
const KANA_DIRECTION_LABEL = { target2zh: '看假名選羅馬音', zh2target: '看羅馬音選假名', mixed: '兩種都出' };

/**
 * 五十音的兩種題型。組合讀法是進階：單一假名認得之後，練兩個以上的假名放在一起怎麼唸。
 * 組合讀法多一個「看漢字選讀音」，內部仍是 target2zh，靠 ja-kj- 的 id 分開記。
 */
const KANA_KINDS = [['single', '單一假名'], ['combo', '組合讀法（進階）']];
const COMBO_DIRECTION_LABEL = { ...KANA_DIRECTION_LABEL, kanji: '看漢字選讀音' };

/**
 * 漢字讀音題的方向，同樣沿用 target2zh／zh2target
 */
const KANJI_DIRECTION_LABEL = { target2zh: '看字選讀音', zh2target: '看讀音選字', mixed: '兩種都出' };

/**
 * 沒有 JLPT 分級、也沒有漢字顯示切換的題源：五十音在 N5 之前；漢字與文法點目前只有 N5，
 * 而漢字題本身就是考漢字，切成假名就沒得考了。
 */
const PLAIN_SOURCES = ['kana', 'kanji', 'grammar'];

/**
 * 換不成假名的題源，各自的原因。
 * 那排按鈕收起來之後還是要交代一句，否則使用者只會看到「我明明選了卻還是漢字」。
 */
const NO_KANA_REASON = {
  scene: '四個選項是連場合一起寫死的，沒有假名版',
  reading: '整篇短文沒有假名版',
  jlpt: 'JLPT 本身就在考漢字，題面照考試原樣呈現',
};

/**
 * 出題範圍。
 *
 * 這一排不是新題型，而是套在題型上的篩子——「易錯的填空題」是成立的組合。
 * 做成獨立的一排而不是多兩顆題型膠囊，就是為了讓它跟題型自由組合。
 */
const SCOPE_LABEL = { all: '全部', weak: '只練易錯', due: '今天該複習' };

/* 膠囊上的標籤是動作（「只練易錯」），寫進句子裡要換成名詞 */
const SCOPE_NOUN = { weak: '還沒練熟的題目', due: '今天該複習的題目' };

/**
 * 某個範圍在這個題源湊不滿一局時的說明。
 *
 * 兩種原因要分開講，給的建議完全相反：
 *   題目確實在這個題源裡、只是還不夠多 → 再練幾局，換題型只會更少；
 *   題目在別的題源裡 → 換題型才找得到。
 * 分不清楚的話會叫一個「只錯過 3 個單字」的人去換題型，換過去是 0。
 *
 * 每個範圍各報自己的交集數，不能用一個數字描述兩個——
 * 易錯有 3 題、到期有 0 題時，共用一個數字會把 3 安在到期頭上。
 */
function strandedNote(stranded, scopeTotals, scopeSizes, sourceLabel, minPool = MIN_POOL) {
  const lines = stranded.map((s) => {
    const total = scopeTotals[s] || 0;
    const here = scopeSizes[s] || 0;
    const noun = esc(SCOPE_NOUN[s]);
    return strandedReason({ here, total }) === 'short'
      ? `你有 ${total} 個${noun}，還不夠出一局（至少要 ${minPool} 題），再練幾局就會出現。`
      : `你有 ${total} 個${noun}，但只有 ${here} 個在${esc(sourceLabel)}裡，不夠出一局（至少要 ${minPool} 題）。換個題型看看。`;
  });
  return `<p class="setting-note">${lines.join('<br>')}</p>`;
}

const SCOPE_NOTE = {
  all: '',
  weak: '只出你錯過、而且還沒練熟的題目，錯得最兇的優先。FSRS 依能力是否練熟判斷，不承諾固定答對次數。干擾選項仍然從完整題庫抽。',
  due: '依能力排程，只出今天（含之前）到期的題目。FSRS 依實際作答安排下一次複習，未到期答對不把日期往後推。',
};

const KANJI_MODE_LABEL = {
  show: '照常顯示',
  ruby: '標在假名上',
  kana: '只顯示假名',
};

const KANJI_MODE_NOTE = {
  show: '日文平常的寫法。漢字看得懂的話，這一局其實是在考漢字而不是日文。',
  ruby: '讀的是下面那行假名，漢字用小字標在上面——想不起來怎麼唸時抬頭就看得到。要真的考自己就用「只顯示假名」。',
  kana: '題目與選項一律用假名，考的是「這個詞怎麼唸」。本來就沒有漢字的詞（コーヒー）維持原樣。',
};

/**
 * 讀出存起來的漢字模式。舊版布林值的轉換在 prefs.js 就做掉了，
 * 這裡只擋「存進去的字串根本不是三種之一」。
 */
function storedKanjiMode() {
  const mode = loadPrefs().kanjiMode;
  return KANJI_MODES.includes(mode) ? mode : 'show';
}

const esc = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * 把「讀假名、漢字標在上面」畫出來。
 *
 * pairs 是 core 給的 [{ text, ruby }]，沒有這份資料就退回純文字，
 * 所以三種漢字模式共用同一條繪製路徑，畫面層不必各自判斷模式。
 * ruby 為空的段落一律不套 <ruby>——助詞與片假名沒有漢字可標，
 * 全部包起來只會讓每一段都多撐出一行標註的高度。
 *
 * 整串一定要包在單一元素裡。.opt 與 .prompt 都是帶 gap 的 flex 容器，
 * 直接吐出好幾個 <ruby> 的話，每一塊都會變成獨立的 flex item 被 gap 推開，
 * 一句話會散成「わたし　は　のみます」。
 */
function rubyHtml(pairs, fallback) {
  if (!Array.isArray(pairs) || !pairs.length) return esc(fallback);
  if (!pairs.some((p) => p.ruby)) return esc(pairs.map((p) => p.text).join(''));
  const inner = pairs
    .map((p) => (p.ruby ? `<ruby>${esc(p.text)}<rt>${esc(p.ruby)}</rt></ruby>` : esc(p.text)))
    .join('');
  return `<span class="rb">${inner}</span>`;
}

/**
 * JLPT 題面：底線字包成 <u>。底線字在 schema 保證只出現一次，這裡仍只切第一處，
 * 前後兩段與底線字都各自跳脫，題面字串本身永遠不會被當成 HTML。
 * 整句包在單一 span 裡：.prompt 是帶 gap 的 flex 容器，原因同 rubyHtml。
 */
function underlinedHtml(text, underline) {
  const at = underline ? String(text).indexOf(underline) : -1;
  if (at < 0) return `<span>${esc(text)}</span>`;
  return `<span>${esc(text.slice(0, at))}<u>${esc(underline)}</u>${esc(text.slice(at + underline.length))}</span>`;
}

export function initQuizPage({ lang, words = [], sentences = [], scenes = [], readings = [], jlpt = [], jlptReading = [], kana = [], kanaWords = [], kanji = [], grammarPoints = [], dataProvider, dataMeta = {}, onDataRetry, mount, noticeHost }) {
  const sourceKeys = { words: ['words'], sentences: ['sentences'], mixed: ['words', 'sentences'], cloze: ['sentences'], scene: ['scenes'], reading: ['readings'], jlpt: ['jlpt', 'jlptReading'], kana: ['kana', 'kanaWords'], kanji: ['kanji'], grammar: ['grammarPoints'] };
  const lazy = typeof dataProvider === 'function';
  const loadedKeys = new Set(lazy ? [] : ['words', 'sentences', 'scenes', 'readings', 'jlpt', 'jlptReading', 'kana', 'kanaWords', 'kanji', 'grammarPoints']);
  /**
   * JLPT 題庫按級別分檔載入：只練 N5 的人不下載 N1 讀解。
   * 這裡記已載入的級別與各級資料，jlpt／jlptReading 永遠是已載入各級的合集。
   */
  const jlptLoaded = new Map();
  const jlptLevelsNeeded = () => (config.level === 'all' ? [1, 2, 3, 4, 5] : [Number(config.level)]);
  let sourceGeneration = 0;
  let sourceLoading = false;
  let sourceError = '';
  const sourceReady = (source) => (source === 'jlpt' && lazy
    ? jlptLevelsNeeded().every((level) => jlptLoaded.has(level))
    : sourceKeys[source].every((key) => loadedKeys.has(key)));
  /* 選 JLPT 題源時的預設級別：今日學習的級別偏好，沒有就 N5 */
  const dailyLevel = () => {
    const pref = loadPrefs()[`daily.${lang}.level`];
    return [1, 2, 3, 4, 5].includes(pref) ? pref : 1;
  };
  /**
   * 設定值。題源可由網址參數預選，供單字頁與文法頁的捷徑使用。
   */
  const params = new URLSearchParams(window.location.search);
  const requested = params.get('source');
  const config = {
    /**
     * 先放 words，真正的採用在下面——要等 poolSize 定義好才問得到題庫。
     * 光比對名稱不夠：英文沒有情境題，`?source=scene` 會讓題型那一排
     * 沒有任何一顆膠囊是選取狀態，使用者看不出這局會考什麼，
     * 按了開始才跳出一句帶內部代號的「題源 scene 只有 0 筆」。
     */
    source: 'words',
    /**
     * 題數模式：'fixed'（固定或自訂正整數）、'all'（全部）、'unlimited'（不限題數無限連刷）。
     * 預設 10 題；支援單行五十音與各題型反覆循環刷滿指定題數，不再被小分組上限夾死。
     */
    countMode: 'fixed',
    count: 10,
    autoAdvance: false,
    /**
     * 閱讀題的問法與選項語言。
     * 存在偏好設定裡而不是只活在這一局——「我要用哪種方式練」是長期選擇，
     * 每次重開都回到預設會很煩。
     */
    readingAskIn: loadPrefs().readingAskIn === 'target' ? 'target' : 'zh',
    /**
     * 漢字怎麼顯示。只有日文有意義——英文沒有漢字可藏，
     * 所以這排按鈕在英文的測驗頁不出現，值也永遠是 show。
     */
    kanjiMode: lang === 'ja' ? storedKanjiMode() : 'show',
    /**
     * 日文測驗的 JLPT 難度隔離。all 表示不分級，數字 1–5 對應 N5–N1。
     * 不存成長期偏好：切換題型時某些級別可能根本沒有足夠題目，
     * 記住它會讓下次開頁直接落在一個不能開始的狀態。
     */
    level: 'all',
    /**
     * 出題範圍：all / weak / due。
     * 不記進偏好——「今天該複習」是當下的狀態不是長期選擇，
     * 記住它會讓人下次打開時莫名其妙只剩三題可出。
     */
    scope: 'all',
    /**
     * 題數不再只分固定／全部；保留 direction 設定。
     */
    direction: 'zh2target',
    /**
     * JLPT 模擬題要練哪些題型（core/jlpt-mondai.js 的 key），預設全部。
     * 不記進偏好：題型是這一局想加強什麼，跟漢字模式那種長期習慣不同。
     */
    mondai: [...JLPT_KIND_KEYS],
    /**
     * 五十音：哪一套、哪些範圍、哪個方向。預設是完全沒學過的人該開始的地方——
     * 平假名、最前面 15 個、看假名選羅馬音。模式可由網址的 script 帶入，供對照表頁的按鈕使用。
     * 方向另外存，不跟單字題的「中翻日」共用，兩邊的預設不同。
     */
    kanaScript: KANA_SCRIPT_KEYS.includes(params.get('script')) ? params.get('script') : 'hiragana',
    kanaGroups: [KANA_GROUP_KEYS[0]],
    kanaDirection: 'target2zh',
    /* 題型與組合規則：對照表頁的「練組合讀法」按鈕以 kind=combo 帶入；規則預設三種全選 */
    kanaKind: params.get('kind') === 'combo' ? 'combo' : 'single',
    kanaRules: [...COMBO_RULE_KEYS],
    /* 漢字：範圍（全部／寫法和繁體不同的）與方向。範圍可由網址的 scope 帶入，供漢字頁的按鈕使用 */
    kanjiScope: KANJI_SCOPE_KEYS.includes(params.get('scope')) ? params.get('scope') : 'all',
    kanjiDirection: 'target2zh',
    /* 進階頻率微調區塊在重繪時保持原本展開狀態 */
    freqAdvancedOpen: false,
  };
  let internalPrefWrite = false;
  const currentFrequency = () => normalizeQuizFrequency(loadPrefs());
  const saveFrequency = (patch) => {
    const prev = currentFrequency();
    const next = normalizeQuizFrequency(
      Object.prototype.hasOwnProperty.call(patch, 'quizFreqPreset')
        ? { quizFreqPreset: patch.quizFreqPreset }
        : {
          quizFreqPreset: 'custom',
          quizWeakWeight: patch.quizWeakWeight ?? prev.quizWeakWeight,
          quizMasteredWeight: patch.quizMasteredWeight ?? prev.quizMasteredWeight,
        },
    );
    internalPrefWrite = true;
    try {
      savePrefs({
        ...loadPrefs(),
        quizFreqPreset: next.quizFreqPreset,
        quizWeakWeight: next.quizWeakWeight,
        quizMasteredWeight: next.quizMasteredWeight,
      });
    } finally {
      internalPrefWrite = false;
    }
    return next;
  };
  const isComboKanji = () => config.kanaKind === 'combo' && config.kanaDirection === 'kanji';

  /**
   * 題源的完整題池。JLPT 模擬題另外依勾選的題型篩一次，
   * 其餘地方（級別、範圍、題數）就能跟其他題源走同一套計算。
   */
  const sourcePool = (source) => {
    const pool = poolOf(source, words, sentences, scenes, readings, jlpt, jlptReading, kana, kanji, grammarPoints);
    if (source === 'kanji') return kanjiFilter(pool, { scope: config.kanjiScope });
    if (source === 'kana' && config.kanaKind === 'combo') {
      return comboFilter(comboEntries(kanaWords), { script: config.kanaScript, rules: config.kanaRules, kanji: isComboKanji() });
    }
    if (source === 'kana') return kanaFilter(pool, { script: config.kanaScript, groups: config.kanaGroups });
    return source === 'jlpt' ? pool.filter((item) => config.mondai.includes(jlptKindKeyOf(item))) : pool;
  };

  /**
   * JLPT 的題數一律看目錄的分布：題庫按級別載入，已載入的只是其中幾級，
   * 拿它算「全部」或其他級別的題數會少算。沒有目錄（測試直接給資料）時才看實際題池。
   */
  const jlptFromMeta = () => Boolean(dataMeta.jlptByMondai);
  const jlptCountAt = (level, keys = config.mondai) => (jlptFromMeta()
    ? keys.reduce((sum, key) => sum + (dataMeta.jlptByMondai[level]?.[key] || 0), 0)
    : poolOf('jlpt', [], [], [], [], jlpt, jlptReading).filter((item) => item.level === level && keys.includes(jlptKindKeyOf(item))).length);

  let session = null;
  let unlimitedContext = null;
  let autoAdvanceTimer = null;
  const clearAutoAdvance = () => {
    if (autoAdvanceTimer) {
      window.clearTimeout(autoAdvanceTimer);
      autoAdvanceTimer = null;
    }
  };
  const supportsRepeat = (source) => source !== 'reading' && source !== 'jlpt';
  const PRESET_COUNTS = [10, 20, 30, 50];
  /**
   * 保存狀態：saving／saved／failed／offline。每题落盤前不能換題，
   * 失敗保留同一個 reviewId 供重試，不重複計數。
   */
  let saveState = null;
  let saveError = '';
  let saveErrorCode = '';
  let quizService = null;
  let savedSessionId = null;
  let pendingReview = null;
  let resumable = [];
  /* 交易式學習儲存；未就緒或使用者選擇不保存時為 null */
  let store = null;
  let offline = false;
  /* 範圍膠囊用的逐題紀錄快照，保存成功或回到設定畫面時重讀 */
  let progressCache = emptyProgress();
  /* 目前所在的畫面，鍵盤快捷鍵只在作答時生效 */
  let phase = 'setup';
  /* 閱讀短文的展開狀態，以 passageId 為鍵。重繪要靠它才不會把使用者的操作蓋掉 */
  let passageOpen = {};
  /**
   * 五十音題的對照表小抄。used 只在作答前翻開時成立，這一題會記成用過提示；
   * 作答後再翻是對答案，不影響紀錄。key 換題就重來。
   */
  let kanaPeek = { key: null, open: false, used: false };
  /* 每題的回報說明與產生過的代碼；作答造成重繪時不能把使用者剛打的字洗掉 */
  const issueStates = new Map();
  /* 設定畫面最後一次算出來的範圍 id 與上限，start() 直接用它，畫面與實際才不會分家 */
  let lastSetup = null;

  /**
   * 鍵盤提示與數字徽章的顯示。
   *
   * 觸控裝置預設藏起來——手機沒有鍵盤，「可按鍵盤 1-4」只是雜訊。
   * 但不能只靠 media query 決定：接了藍芽鍵盤的平板在 CSS 眼裡仍然是
   * pointer: coarse，那樣會把提示藏給真正用得到的人看不到。
   *
   * 所以不猜有沒有鍵盤，等它自己出現——按下任何一個鍵就把提示放出來並記住。
   * 問題回報欄位雖然可以輸入文字，但下方快捷鍵處理會先讓 textarea 通過，
   * 不會把描述裡的數字誤當成答案。
   */
  const KEYBOARD_CLASS = 'has-keyboard';
  let keyboardSeen = loadPrefs().keyboardSeen === true;
  if (keyboardSeen) document.documentElement.classList.add(KEYBOARD_CLASS);

  function noticeKeyboard(event) {
    if (keyboardSeen) return;
    /* 單獨的修飾鍵不算——它們可能來自輔具或系統，不代表有一整組鍵盤 */
    if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) return;
    keyboardSeen = true;
    document.documentElement.classList.add(KEYBOARD_CLASS);
    setPref('keyboardSeen', true);
  }

  /**
   * 未載入的題源使用 metadata，載入後以 core 實際題池為準；每次接收資料清除衍生快取。
   */
  const poolSizeCache = new Map();
  function poolSize(source) {
    if (!poolSizeCache.has(source)) {
      if (source === 'jlpt') {
        poolSizeCache.set(source, [1, 2, 3, 4, 5].reduce((sum, level) => sum + jlptCountAt(level), 0));
        return poolSizeCache.get(source);
      }
      /* 五十音膠囊顯示假名總數，不受模式與範圍影響——沒選範圍時膠囊不能跟著消失 */
      if (source === 'kana') return sourceReady(source) ? kana.length : dataMeta.kana || 0;
      /* 漢字與文法點膠囊顯示總數，不受範圍影響 */
      if (source === 'kanji') return sourceReady(source) ? kanji.length : dataMeta.kanji || 0;
      if (source === 'grammar') return sourceReady(source) ? grammarPoints.length : dataMeta.grammarPoints || 0;
      const counts = { words: dataMeta.words, sentences: dataMeta.sentences,
        cloze: dataMeta.cloze ?? dataMeta.sentences, scene: dataMeta.scenes, reading: dataMeta.readingQuestions,
        mixed: source === 'mixed' ? poolSize('words') + poolSize('sentences') : 0 };
      poolSizeCache.set(source, sourceReady(source)
        ? sourcePool(source).length : counts[source] || 0);
    }
    return poolSizeCache.get(source);
  }

  /* JLPT 膠囊顯示完整題數，不受題型勾選影響——全部取消勾選時膠囊不能跟著消失 */
  const jlptTotal = () => [1, 2, 3, 4, 5].reduce((sum, level) => sum + jlptCountAt(level, JLPT_KIND_KEYS), 0);

  /* 某個 JLPT 題型在某一級有幾題，不受勾選影響，題型膠囊上的數字用它 */
  const mondaiCountAt = (key, level) => jlptCountAt(level, [key]);

  function countsAtLevels(source) {
    if (source === 'jlpt') {
      return Object.fromEntries(levelsOf('ja').map(({ level }) => [level, jlptCountAt(level)]));
    }
    if (sourceReady(source)) {
      const pool = sourcePool(source);
      return Object.fromEntries(levelsOf('ja').map(({ level }) => [level, pool.filter((item) => item.level === level).length]));
    }
    const maps = { words: dataMeta.wordsByLevel, sentences: dataMeta.sentencesByLevel,
      cloze: dataMeta.clozeByLevel ?? dataMeta.sentencesByLevel, scene: dataMeta.scenesByLevel,
      reading: dataMeta.readingQuestionsByLevel };
    if (source !== 'mixed') return maps[source] || {};
    const wordCounts = countsAtLevels('words');
    const sentenceCounts = countsAtLevels('sentences');
    return Object.fromEntries(levelsOf('ja').map(({ level }) => [level,
      (wordCounts[level] || 0) + (sentenceCounts[level] || 0)]));
  }

  /**
   * 每次選源或重試增加世代；晚到成功／失敗都不修改題庫、設定或已恢復的題面。
   */
  async function loadSource() {
    const generation = ++sourceGeneration;
    const source = config.source;
    sourceLoading = !sourceReady(source);
    sourceError = '';
    lastSetup = null;
    renderSetup();
    if (!sourceLoading) return;
    try {
      /* JLPT 只載入還沒載過的級別，逐級要，各級結果分開存 */
      const levels = source === 'jlpt' ? jlptLevelsNeeded().filter((level) => !jlptLoaded.has(level)) : [];
      const datasets = source === 'jlpt'
        ? await Promise.all(levels.map((level) => dataProvider(source, { level })))
        : [await dataProvider(source)];
      if (generation !== sourceGeneration || phase !== 'setup' || config.source !== source) return;
      if (datasets.some((dataset) => !dataset || sourceKeys[source].some((key) => !Array.isArray(dataset[key])))) {
        throw new Error('題庫資料格式不完整');
      }
      if (source === 'jlpt') {
        levels.forEach((level, i) => jlptLoaded.set(level, datasets[i]));
        const loaded = [...jlptLoaded.keys()].sort((a, b) => a - b).map((level) => jlptLoaded.get(level));
        jlpt = loaded.flatMap((part) => part.jlpt);
        jlptReading = loaded.flatMap((part) => part.jlptReading);
      } else {
        const [dataset] = datasets;
        if (sourceKeys[source].includes('words')) words = dataset.words;
        if (sourceKeys[source].includes('sentences')) sentences = dataset.sentences;
        if (sourceKeys[source].includes('scenes')) scenes = dataset.scenes;
        if (sourceKeys[source].includes('readings')) readings = dataset.readings;
        if (sourceKeys[source].includes('kana')) kana = dataset.kana;
        if (sourceKeys[source].includes('kanaWords')) kanaWords = dataset.kanaWords;
        if (sourceKeys[source].includes('kanji')) kanji = dataset.kanji;
        if (sourceKeys[source].includes('grammarPoints')) grammarPoints = dataset.grammarPoints;
        sourceKeys[source].forEach((key) => loadedKeys.add(key));
      }
      poolSizeCache.clear();
      levelIdCache.clear();
    } catch {
      if (generation !== sourceGeneration || phase !== 'setup' || config.source !== source) return;
      sourceError = `${SOURCE_LABEL[source]}題庫載入失敗，請重試。${typeof onDataRetry === 'function' ? '重試會重新載入頁面；已存紀錄保留，臨時測驗設定會重設。' : ''}`;
    }
    sourceLoading = false;
    renderSetup();
  }

  /**
   * 依目前選擇的 JLPT 級別切出題庫。
   * 英文頁永遠回完整題庫；日文的 all 也不做任何篩選。
   */
  function poolAtLevel(source, level = config.level) {
    const pool = sourcePool(source);
    if (lang !== 'ja' || level === 'all') return pool;
    return pool.filter((item) => item.level === Number(level));
  }

  /**
   * 某一級在所有題型裡實際存在的題目 id。
   * mixed 與 cloze 都重用單字／句子的 id，Set 會自然去重；閱讀題則要先攤平才拿得到題目 id。
   */
  const levelIdCache = new Map();
  function idsAtLevel(level) {
    if (level === 'all') return null;
    if (!levelIdCache.has(level)) {
      const numeric = Number(level);
      const all = [...words, ...sentences, ...scenes, ...poolOf('reading', words, sentences, scenes, readings),
        ...poolOf('jlpt', [], [], [], [], jlpt, jlptReading)];
      levelIdCache.set(level, new Set(all.filter((item) => item.level === numeric).map((item) => item.id)));
    }
    return levelIdCache.get(level);
  }

  /**
   * 某個範圍涵蓋哪些題目 id，全部則是 null。
   *
   * progress 由呼叫端傳進來，讓一次重畫只讀一次學習紀錄——
   * 那是一個最大近 900KB 的 JSON.parse，同一個 tick 內讀三次沒有意義。
   * 但也不做跨 tick 的快取：上一局剛答完的結果要立刻反映在
   * 「今天該複習（N）」上面，快取住的話使用者會看到一個過期的數字。
   */
  function scopeIdsFrom(progress, scope) {
    if (scope === 'all') return null;
    return scope === 'weak' ? weakest(progress, { lang }) : dueIds(progress, lang, Date.now());
  }

  const scopeIds = (scope) =>
    scope === 'all' ? null : scopeIdsFrom(progressCache, scope);

  /**
   * 從交易儲存重讀逐題紀錄；讀不到時保留上一份快照，不拿空資料畫出「沒有到期」。
   */
  async function refreshProgress() {
    if (!store) return;
    try {
      progressCache = (await store.legacyView(lang)).progress;
      if (quizService) resumable = await quizService.listActive();
    } catch {
      /* 保留舊快照，保存訊息另由結果畫面顯示 */
    }
  }

  /* 目前題源 ∩ 某個範圍有幾題 */
  function sizeWithin(source, ids, level = config.level) {
    const pool = poolAtLevel(source, level);
    if (!ids) return pool.length;
    const set = new Set(ids);
    return pool.filter((item) => set.has(item.id)).length;
  }

  /* 題數與範圍的判斷全部在 core，這裡只是把 config 餵進去 */
  const resolveCount = (limit, source = config.source) => resolveQuizCount({
    countMode: config.countMode,
    count: config.count,
    limit,
    allowRepeat: supportsRepeat(source),
  });

  /**
   * 網址指定的題源，要這個語言真的出得出題才採用。
   * 問 poolSize 而不是查白名單，同時解決「名稱有沒有效」與
   * 「這個語言有沒有這份題庫」兩件事——後者是白名單永遠答不了的。
   */
  /**
   * 用自有屬性檢查，而不是 `SOURCE_LABEL[requested]` 的真值判斷。
   *
   * 後者會吃到繼承來的屬性：`?source=toString` 查到 Object.prototype.toString
   * 這個函式，真值成立；接著 poolOf 認不得這個名字、落到預設分支回傳
   * words + sentences（7755 筆，遠超過門檻），於是 config.source 被設成
   * 'toString'——題型那一排沒有任何膠囊選取、實際卻照混合出題，
   * 而畫面上每個 SOURCE_LABEL[config.source] 都會印出一段函式原始碼。
   * 這正是下面那段註解說要擋掉的失敗模式，只是換一個入口進來。
   *
   * 不用 Object.hasOwn：它是 ES2022，Safari 15.4 以下沒有，而這一行在
   * initQuizPage 裡無條件執行、沒有 try/catch——舊 iPhone 開測驗頁會拿到一片
   * 空白連錯誤訊息都沒有。全站其餘語法最新只到 ES2020，沒有理由在這裡拉高底線。
   */
  const isSource = Object.prototype.hasOwnProperty.call(SOURCE_LABEL, requested ?? '');
  if (isSource && poolSize(requested) >= minPoolOf(requested)) {
    config.source = requested;
    if (requested === 'jlpt') config.level = dailyLevel();
  }

  /* ── 設定畫面 ─────────────────────────────────────────── */

  function renderSetup(errorMessage) {
    const chips = (name, options, current) =>
      options
        .map(
          ([value, label, disabled = false]) =>
            `<button class="chip" data-set="${name}" data-value="${value}" aria-pressed="${
              String(value) === String(current)
            }" ${disabled ? 'disabled' : ''}>${esc(label)}</button>`
        )
        .join('');

    /**
     * 三個範圍各自涵蓋目前這個題源的幾題。
     * 學習紀錄只讀一次、題庫只取一次——兩者都是這一頁最貴的操作。
     */
    const progress = progressCache;
    const fullPool = sourcePool(config.source);
    const levelCounts = countsAtLevels(config.source);
    const minPool = minPoolOf(config.source);
    /**
     * JLPT 題型膠囊：只列目前級別有題目的題型（N5 是文字・語彙・文法，N1 是讀解），
     * 不分級時列出各級有題目的全部題型。勾選但目前級別沒有題目的題型不算數。
     */
    const kindLevel = config.level === 'all' ? null : Number(config.level);
    const jlptKinds = config.source !== 'jlpt' ? [] : jlptKindsAt(kindLevel)
      .map((k) => ({ ...k, count: kindLevel ? mondaiCountAt(k.key, kindLevel)
        : [1, 2, 3, 4, 5].reduce((sum, level) => sum + mondaiCountAt(k.key, level), 0) }))
      .filter((k) => k.count > 0);
    const jlptPicked = jlptKinds.some((k) => config.mondai.includes(k.key));
    const isKana = config.source === 'kana';
    const isCombo = isKana && config.kanaKind === 'combo';
    const isPlain = PLAIN_SOURCES.includes(config.source);
    const kanaPicked = isCombo ? config.kanaRules.length > 0 : config.kanaGroups.length > 0;
    /* 組合讀法各規則在目前模式／方向下有幾個詞 */
    const comboAll = isCombo ? comboEntries(kanaWords) : [];
    const comboCountOf = (key) => comboFilter(comboAll, { script: config.kanaScript, rules: [key], kanji: isComboKanji() }).length;

    /**
     * 組合讀法的設定：模式（看漢字時收起來，讀音一律平假名）、組合規則、怎麼考。
     * 規則的說明直接寫在這裡——這就是「兩個假名放一起為什麼唸法不同」的答案。
     */
    const comboSettingsHtml = () => `${isComboKanji() ? '' : `<div class="setting">
          <label>模式</label>
          <div class="chips">${chips('kanaScript', KANA_SCRIPTS.map((s) => [s.key, s.label]), config.kanaScript)}</div>
          <p class="setting-note">${config.kanaScript === 'hiragana' ? '一般的詞用平假名寫出讀音。'
            : config.kanaScript === 'katakana' ? '片假名的組合題都是外來語，例如 コーヒー（咖啡）。' : '平假名的詞和片假名的外來語混著出。'}</p>
        </div>`}
        <div class="setting">
          <label>組合（可複選）</label>
          <div class="chips">${COMBO_RULES.map(({ key, label }) =>
            `<button class="chip" type="button" data-kana-rule="${key}" aria-pressed="${config.kanaRules.includes(key)}">${esc(label)}${
              sourceReady('kana') ? `（${comboCountOf(key)}）` : ''}</button>`
          ).join('')}</div>
          <p class="setting-note">${kanaPicked
            ? COMBO_RULES.filter((r) => config.kanaRules.includes(r.key)).map((r) => `<b>${esc(r.label.split(' ')[0])}</b>：${esc(r.note)}`).join('<br>')
            : '至少要選一種組合才能開始。'}</p>
        </div>
        <div class="setting">
          <label>怎麼考</label>
          <div class="chips">${chips('kanaDirection', Object.entries(COMBO_DIRECTION_LABEL), config.kanaDirection)}</div>
          <p class="setting-note">${isComboKanji()
            ? '漢字沒辦法從字形猜出唸法，同一個字在不同詞裡也常唸得不一樣（日 在 日本 唸 に、在 今日 整個詞唸 きょう），只能一個詞一個詞記。選項是把正確讀音照常見錯誤改一處，順便複習上面的組合規則。'
            : '選錯的選項都是常見的錯法：漏掉小っ、把小ょ看成大よ、少拉一拍。答錯時看看自己是哪一條沒掌握。'}</p>
        </div>`;
    /* 各範圍在目前模式下有幾題；混合模式一個音算兩題；並依本機進度標出已熟練分組 */
    const kanaAll = isKana ? kanaEntries(kana) : [];
    const kanaCountOf = (key) => kanaFilter(kanaAll, { script: config.kanaScript, groups: [key] }).length;
    const kanaGroupMastered = (key) => {
      if (!sourceReady('kana')) return false;
      const items = kanaFilter(kanaAll, { script: config.kanaScript, groups: [key] });
      if (!items.length) return false;
      let totalSeen = 0;
      let totalCorrect = 0;
      for (const item of items) {
        const rec = progress?.items?.[item.id];
        const seen = Number(rec?.n) || 0;
        if (!rec || seen <= 0) return false;
        const wrong = Number(rec.w) || 0;
        totalSeen += seen;
        totalCorrect += Math.max(0, seen - wrong);
      }
      return totalSeen >= items.length && (totalCorrect / totalSeen) >= 0.8;
    };
    const isCustomCount = config.countMode === 'fixed' && !PRESET_COUNTS.includes(config.count);
    const countNoteText = (poolTotal) => (config.countMode === 'unlimited'
      ? '不限制總題數：每答完一題立即抽出下一題（不會連出同一題），隨時可點「結束並看結果」結算並檢討錯題。'
      : supportsRepeat(config.source) && config.countMode === 'fixed' && poolTotal > 0 && config.count > poolTotal
        ? `目前範圍共有 ${poolTotal} 筆，本局會依出題頻率循環抽滿 ${config.count} 題（相鄰不重複），單獨選一行也能刷到熟。`
        : '可點「不限題數」一路連刷，或在右側輸入任意自訂題數（1～500 題）。');

    /**
     * 切換題型後，原本的級別可能不足四題。
     * 例如句型沒有 N2/N1、情境的 N4 目前只有三題；這時退回「全部」，
     * 不留下沒有任何膠囊選中、按開始才爆錯的幽靈狀態。
     */
    if (lang === 'ja' && config.level !== 'all' && (levelCounts[config.level] || 0) < minPool) {
      config.level = 'all';
    }
    const pool = config.level === 'all'
      ? fullPool
      : fullPool.filter((item) => item.level === Number(config.level));
    const idsByScope = {
      all: null,
      weak: scopeIdsFrom(progress, 'weak'),
      due: scopeIdsFrom(progress, 'due'),
    };
    const levelIds = idsAtLevel(config.level);
    const totals = scopeTotals(idsByScope, levelIds);
    const sizeOf = (scope) => {
      const ids = idsByScope[scope];
      if (!ids) return pool.length;
      const set = new Set(ids);
      return pool.filter((item) => set.has(item.id)).length;
    };
    const scopeSizes = { all: sourceReady(config.source) ? pool.length
      : config.level === 'all' ? poolSize(config.source) : levelCounts[config.level] || 0,
      weak: sizeOf('weak'), due: sizeOf('due') };

    /**
     * 哪幾顆膠囊該出現、選著的那顆還算不算數、哪些範圍被卡住——
     * 判斷全部在 core/quiz-setup.js，這裡只負責把數字餵進去再畫出來。
     */
    const {
      choices: scopeChoices,
      scope,
      stranded,
      limit: total,
    } = scopeState({
      sizes: scopeSizes,
      totals,
      scope: config.scope,
      minPool,
    });
    // 冷載入的空池不代表範圍不足；等題源就緒後才套用 fallback，避免吃掉使用者的選擇。
    if (sourceReady(config.source)) {
      config.scope = scope;
      lastSetup = { idsByScope, limit: total, level: config.level };
    }

    mount.innerHTML = `
      <div class="card">
        ${resumable.length ? `<div class="notice"><b>有尚未完成的測驗</b><p>已提交答案可接續，未提交輸入不保留。</p><div class="actions">${resumable.slice(0, 5).map((round) => `<button type="button" class="btn ghost" data-resume-quiz="${esc(round.sessionId)}">繼續${esc(SOURCE_LABEL[round.source])}（${round.answered}/${round.total}）</button>`).join('')}</div></div>` : ''}
        <div class="setting">
          <label>題型</label>
          <div class="chips">${chips('source', [
            /* 五十音排最前面：它是其他題型的前提，只有日文有 */
            ...(poolSize('kana') ? [['kana', `五十音（${poolSize('kana')}）`]] : []),
            /* 漢字讀音與文法點緊接在五十音後面，同樣只有日文 */
            ...(poolSize('kanji') ? [['kanji', `漢字讀音（${poolSize('kanji')}）`]] : []),
            ...(poolSize('grammar') ? [['grammar', `文法（${poolSize('grammar')}）`]] : []),
            ['words', `單字（${poolSize('words')}）`],
            ['sentences', `句型（${poolSize('sentences')}）`],
            ['mixed', `混合（${poolSize('mixed')}）`],
            ['cloze', `填空（${poolSize('cloze')}）`],
            /**
             * 情境題只有日文有資料——自稱與敬語體系是日文特有的，
             * 英文沒有對應的東西可考。沒有資料時整顆膠囊不出現，
             * 而不是出現一顆按了會說「題庫不足」的死按鈕。
             */
            ...(poolSize('scene') ? [['scene', `情境（${poolSize('scene')}）`]] : []),
            /* 閱讀題顯示的是題數不是篇數——使用者選的是這一局要作答幾題 */
            ...(poolSize('reading') ? [['reading', `閱讀（${poolSize('reading')}）`]] : []),
            /* JLPT 模擬題只有日文；英文頁沒有資料，膠囊不出現 */
            ...(jlptTotal() ? [['jlpt', `JLPT 模擬（${jlptTotal()}）`]] : []),
          ], config.source)}</div>
        </div>

        ${
          /**
           * JLPT 題型可以複選，例如只練「問題2 表記」。
           * 數字跟著目前的級別走；全部取消勾選時開始鍵停用並說明，而不是按了才報錯。
           */
          config.source === 'jlpt'
            ? `<div class="setting">
          <label>題型（可複選）</label>
          <div class="chips">${jlptKinds.map(({ key, label, count }) =>
            `<button class="chip" type="button" data-mondai="${esc(key)}" aria-pressed="${config.mondai.includes(key)}">${esc(`${label}（${count}）`)}</button>`
          ).join('')}</div>
          <p class="setting-note">${!jlptPicked
            ? '至少要選一種有題目的題型才能開始。'
            : config.level === 'all'
              ? '不分級時讀解題型不標問題號（各級號碼不同）。選項照考試形式寫在每一題裡，不會跨級。'
              : Number(config.level) === 1
                ? '文字・語彙的問題1～4 與文法的問題1 各自編號，照 JLPT 試卷的分法。選項照考試形式寫在每一題裡，不會跨級。'
                : '問題號照官方試卷的編號。讀解一篇短文的題目會一起出，題數可能比選的多幾題；作答後可看每個選項的解說。'}</p>
        </div>`
            : ''
        }

        ${
          /**
           * 五十音的模式、範圍與方向。假名是 N5 之前的東西，沒有 JLPT 難度可分，
           * 也沒有漢字，所以下面那兩排都收起來。
           */
          isKana
            ? `<div class="setting">
          <label>練什麼</label>
          <div class="chips">${chips('kanaKind', KANA_KINDS, config.kanaKind)}</div>
          <p class="setting-note">${isCombo
            ? '兩個以上的假名放在一起，唸法會跟一個一個唸不一樣。題目都是 N5 的常用詞，答完會說明每一處怎麼唸。'
            : '一個一個認假名。都認得之後，再來挑戰「組合讀法」。'}</p>
        </div>
        ${isCombo ? comboSettingsHtml() : `<div class="setting">
          <label>模式</label>
          <div class="chips">${chips('kanaScript', KANA_SCRIPTS.map((s) => [s.key, s.label]), config.kanaScript)}</div>
          <p class="setting-note">${esc(KANA_SCRIPTS.find((s) => s.key === config.kanaScript).note)}</p>
          <p class="setting-note">一個字都不認得也沒關係：先看一遍<a href="./kana.html">五十音對照表</a>，再回來猜猜看，答完會告訴你正解。</p>
        </div>
        <div class="setting">
          <div class="quiz-setting-head">
            <label>範圍（可單行細選／多行複選）</label>
            <div class="quiz-quick-actions">
              <button class="quiz-quick-btn" type="button" data-kana-quick="a">只選 あ行</button>
              <button class="quiz-quick-btn" type="button" data-kana-quick="seion">全選清音</button>
              <button class="quiz-quick-btn" type="button" data-kana-quick="all">全選全部</button>
            </div>
          </div>
          <div class="chips">${KANA_GROUPS.map(({ key, label }) => {
            const mastered = kanaGroupMastered(key);
            return `<button class="chip${mastered ? ' is-mastered' : ''}" type="button" data-kana-group="${key}" aria-pressed="${config.kanaGroups.includes(key)}">${mastered ? '✓ ' : ''}${esc(label)}${
              sourceReady('kana') ? `（${kanaCountOf(key)}）` : ''}</button>`;
          }).join('')}</div>
          <p class="setting-note">${!kanaPicked
            ? '至少要選一個範圍才能開始。'
            : config.kanaGroups.length <= 3
              ? KANA_GROUPS.filter((g) => config.kanaGroups.includes(g.key)).map((g) => esc(g.note)).join('<br>')
              : `已勾選 ${config.kanaGroups.length} 組，共 ${sourceReady('kana') ? kanaFilter(kanaAll, { script: config.kanaScript, groups: config.kanaGroups }).length : '…'} 題可用；可自由搭配「不限題數」或任意題數反覆練習。`}</p>
        </div>
        <div class="setting">
          <label>怎麼考</label>
          <div class="chips">${chips('kanaDirection', Object.entries(KANA_DIRECTION_LABEL), config.kanaDirection)}</div>
          <p class="setting-note">羅馬音是用英文字母標出來的唸法，例如 あ 唸 a、か 唸 ka。</p>
        </div>`}`
            : ''
        }

        ${config.source === 'kanji' ? `<div class="setting">
          <label>範圍</label>
          <div class="chips">${chips('kanjiScope', KANJI_SCOPES.map((s) => [s.key,
            `${s.label}${sourceReady('kanji') ? `（${kanjiFilter(kanji, { scope: s.key }).length}）` : ''}`]), config.kanjiScope)}</div>
          <p class="setting-note">${esc(KANJI_SCOPES.find((s) => s.key === config.kanjiScope).note)}字形和意思你多半看得懂，這裡只考日文怎麼唸。完整的表在<a href="./kanji.html">漢字表</a>。</p>
        </div>
        <div class="setting">
          <label>怎麼考</label>
          <div class="chips">${chips('kanjiDirection', Object.entries(KANJI_DIRECTION_LABEL), config.kanjiDirection)}</div>
          <p class="setting-note">選項是一整組讀音：「音」是音讀（多半用在兩個字以上的詞），「訓」是訓讀（多半是單獨一個字或接假名時）。</p>
        </div>` : ''}
        ${config.source === 'grammar' ? `<div class="setting">
          <p class="setting-note">N5 文法點，一個文法點一筆紀錄，每次從它的幾道題裡抽一題；選「今天該複習」就是排程到期的那些。說明與例句在<a href="./grammar.html#points">文法頁</a>。</p>
        </div>` : ''}

        ${
          lang === 'ja' && !isPlain
            ? `<div class="setting">
          <label>JLPT 難度</label>
          <div class="chips">${chips(
            'level',
            [['all', `全部（${poolSize(config.source)}）`]].concat(
              levelsOf('ja').map(({ level, label }) => [
                level,
                `${label}（${levelCounts[level] || 0}）`,
                (levelCounts[level] || 0) < minPool,
              ])
            ),
            config.level
          )}</div>
          <p class="setting-note">${
            config.source === 'jlpt'
              ? `${config.level === 'all' ? '不分級。' : `只出 ${esc(levelLabel('ja', Number(config.level)))} 題目。`}每一題的選項都寫在題目裡，不會跨級。`
              : config.level === 'all'
                ? '不分級，題目與自動抽出的干擾選項可能來自 N5 到 N1。'
                : `只出 ${levelsOf('ja').find((item) => item.level === Number(config.level))?.label} 題目；干擾選項與填空候選詞仍取自完整題源，可能跨級。`
          }　灰色級別表示目前題型${minPool === 1 ? '沒有題目' : `不足 ${minPool} 題`}。</p>
        </div>`
            : ''
        }

        ${
          /**
           * 只有單字、句型、混合三種題型吃「出題方向」。
           *
           * 填空題一律看中文填目標語言、情境題一律看中文場合選目標語言說法、
           * 閱讀題的語言由下面那個開關決定——這三種選了方向也不會有任何變化。
           * 留著一組按了沒反應的設定，比直接收起來更容易讓人以為是壞掉了。
           */
          !DIRECTIONAL_SOURCES.includes(config.source)
            ? ''
            : `<div class="setting">
          <label>出題方向</label>
          <div class="chips">${chips(
            'direction',
            [
              ['zh2target', DIRECTION_LABEL.zh2target[lang]],
              ['target2zh', DIRECTION_LABEL.target2zh[lang]],
              ['mixed', '混合'],
            ],
            config.direction
          )}</div>
        </div>`
        }

        ${
          /**
           * 隱藏漢字：日文限定，而且只有換得掉的題源才給開關。
           *
           * 情境題的四個選項與閱讀題的短文都沒有假名版，
           * 開了也不會有任何變化——與其擺一顆按了沒反應的按鈕，
           * 不如收起來，另外用一行字說明為什麼這一局仍然是漢字。
           */
          lang !== 'ja' || isPlain
            ? ''
            : hasKanaVersion(config.source)
              ? `<div class="setting">
          <label>漢字</label>
          <div class="chips">${chips(
            'kanjiMode',
            KANJI_MODES.map((mode) => [mode, KANJI_MODE_LABEL[mode]]),
            config.kanjiMode
          )}</div>
          <p class="setting-note">${KANJI_MODE_NOTE[config.kanjiMode]}</p>
        </div>`
              : config.kanjiMode !== 'show'
                ? `<p class="setting-note">「${esc(KANJI_MODE_LABEL[config.kanjiMode])}」對${esc(
                    SOURCE_LABEL[config.source]
                  )}題無效——${NO_KANA_REASON[config.source]}，這一局仍然會出現漢字。</p>`
                : ''
        }

        ${
          /**
           * 閱讀題專屬的開關，只在選了閱讀題時出現。
           * 兩種模式差很多：中文版純粹測「讀懂了沒」，
           * 目標語言版連題目都要先讀懂，接近 JLPT 讀解的實戰形式。
           */
          config.source === 'reading'
            ? `<div class="setting">
          <label>問法與選項的語言</label>
          <div class="chips">${chips(
            'readingAskIn',
            [
              ['zh', '中文（測讀懂了沒）'],
              ['target', `${lang === 'ja' ? '日文' : '英文'}（全外語，接近實戰）`],
            ],
            config.readingAskIn
          )}</div>
          <p class="setting-note">${
            config.readingAskIn === 'target'
              ? '題目與選項都是外語，連題目都要先讀懂——答錯時分不出是短文沒讀懂還是題目沒讀懂。'
              : '短文是外語、題目與選項是中文，答錯就是短文沒讀懂，原因很單純。'
          }</p>
        </div>`
            : ''
        }

        ${
          /**
           * 出題範圍。沒有任何範圍出得出題就整排收起來——
           * 第一次來的人還沒有學習紀錄，給他兩顆永遠按不下去的按鈕沒有意義。
           * 練過幾局之後它自己會出現。
           */
          scopeChoices.length
            ? `<div class="setting">
          <label>範圍</label>
          <div class="chips">${chips(
            'scope',
            [['all', `${SCOPE_LABEL.all}（${scopeSizes.all}）`]].concat(
              scopeChoices.map((s) => [s, `${SCOPE_LABEL[s]}（${scopeSizes[s]}）`])
            ),
            config.scope
          )}</div>
          ${SCOPE_NOTE[config.scope] ? `<p class="setting-note">${SCOPE_NOTE[config.scope]}</p>` : ''}
          ${stranded.length ? strandedNote(stranded, totals, scopeSizes, SOURCE_LABEL[config.source], minPool) : ''}
        </div>`
            : stranded.length
              ? strandedNote(stranded, totals, scopeSizes, SOURCE_LABEL[config.source], minPool)
              : ''
        }

        <div class="setting">
          <label>出題頻率</label>
          <div class="chips">${chips(
            'quizFreqPreset',
            FREQUENCY_PRESETS.map((p) => [p.value, p.label]),
            currentFrequency().quizFreqPreset
          )}${currentFrequency().quizFreqPreset === 'custom' ? '<span class="chip is-custom-badge" aria-current="true">自訂倍率</span>' : ''}</div>
          <p class="setting-note">${esc(
            (FREQUENCY_PRESETS.find((p) => p.value === currentFrequency().quizFreqPreset)?.note || '使用自訂出題倍率。')
              + (currentFrequency().quizFreqPreset === 'random' ? '' : `（${frequencySummary(currentFrequency())}）`)
          )}</p>
          <details class="freq-advanced" data-freq-advanced ${config.freqAdvancedOpen ? 'open' : ''}>
            <summary>進階倍率微調</summary>
            <div class="freq-advanced-body">
              <label class="freq-range-row">
                <span>易錯題加權（1×～5×）</span>
                <input type="range" min="1" max="5" step="0.5" value="${esc(currentFrequency().quizWeakWeight)}" data-quiz-freq-range="weak">
                <output data-quiz-freq-out="weak">${esc(currentFrequency().quizWeakWeight)}×</output>
              </label>
              <label class="freq-range-row">
                <span>已答對題降權（0.1×～1×）</span>
                <input type="range" min="0.1" max="1" step="0.1" value="${esc(currentFrequency().quizMasteredWeight)}" data-quiz-freq-range="mastered">
                <output data-quiz-freq-out="mastered">${esc(currentFrequency().quizMasteredWeight)}×</output>
              </label>
            </div>
          </details>
        </div>

        <div class="setting">
          <label>題數</label>
          <div class="chips">${chips('count', [
            ['unlimited', '不限題數（無限連刷）'],
            [10, '10 題'],
            [20, '20 題'],
            [30, '30 題'],
            [50, '50 題'],
            ['all', `全部（${total}）`],
          ], resolveCount(total).chip)}<label class="quiz-count-custom${isCustomCount ? ' is-active' : ''}">
            <span>自訂</span>
            <input type="number" min="${CUSTOM_COUNT_MIN}" max="${CUSTOM_COUNT_MAX}" step="1" inputmode="numeric"
              value="${esc(config.countMode === 'fixed' ? config.count : '')}"
              placeholder="題數" aria-label="自訂題數" data-custom-count>
            <span>題</span>
          </label></div>
          <p class="setting-note" data-count-note>${countNoteText(total)}</p>
          <p class="setting-note" data-count-feedback role="status" aria-live="polite" hidden></p>
        </div>

        ${errorMessage ? `<div class="notice"><b>無法開始：</b>${esc(errorMessage)}</div>` : ''}
        ${sourceLoading || sourceError ? `<div class="notice" role="status" aria-live="polite">${sourceLoading ? '正在載入題庫…' : esc(sourceError)}${sourceError ? '<button class="btn ghost" type="button" data-source-retry>重試載入</button>' : ''}</div>` : ''}

        <div class="actions">
          <button class="btn" type="button" data-start ${sourceLoading || sourceError || !sourceReady(config.source)
            || (config.source === 'jlpt' && !jlptPicked) || (isKana && !kanaPicked) ? 'disabled' : ''}>開始測驗</button>
        </div>
        <p class="setting-note quiz-backup-link">測驗紀錄會自動保存在這個瀏覽器；要匯出請到<a href="../index.html#backup">全站首頁的「備份與還原」</a>。</p>
      </div>`;

    mount.querySelectorAll('[data-set]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const { set, value } = chip.dataset;

        if (set === 'count') {
          if (value === 'unlimited') {
            config.countMode = 'unlimited';
          } else if (value === 'all') {
            config.countMode = 'all';
          } else {
            config.countMode = 'fixed';
            config.count = clampCustomCount(value, 10);
          }
        } else if (set === 'kanjiMode') {
          config.kanjiMode = value;
          setPref('kanjiMode', value);
        } else if (set === 'quizFreqPreset') {
          saveFrequency({ quizFreqPreset: value });
        } else {
          config[set] = value;
          /* 單一假名沒有「看漢字選讀音」，切回去時方向退回預設 */
          if (set === 'kanaKind' && value === 'single' && config.kanaDirection === 'kanji') config.kanaDirection = 'target2zh';
          /* 這一項是長期偏好，切了就記住 */
          if (set === 'readingAskIn') setPref('readingAskIn', value);
        }

        /**
         * 這裡不再夾限題數。
         * 上限是隨題源與範圍浮動的衍生值，交給 countWithin／countChipOf
         * 在每次重畫時當場算——寫回 config 的話就會黏住，切一次小範圍
         * 再切回來，使用者選的 10 題會變成整個題庫。
         */
        /**
         * 切到 JLPT 時，級別若是「全部」就改成今日學習的級別：JLPT 題庫按級別分檔，
         * 預設全部等於一進來就下載五級（含 N1 長文）。使用者之後手動選「全部」則照選。
         * JLPT 換級別也可能要載入新的一級，所以同樣走 loadSource。
         */
        if (set === 'source' && value === 'jlpt' && config.level === 'all') config.level = dailyLevel();
        if (set === 'source' || (set === 'level' && config.source === 'jlpt')) loadSource();
        else renderSetup();
      });
    });

    /* 題型複選：切換後題數會變，衍生的題數快取與上一次的範圍計算都要作廢 */
    mount.querySelectorAll('[data-mondai]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const key = chip.dataset.mondai;
        config.mondai = config.mondai.includes(key)
          ? config.mondai.filter((k) => k !== key)
          : JLPT_KIND_KEYS.filter((k) => k === key || config.mondai.includes(k));
        poolSizeCache.delete('jlpt');
        lastSetup = null;
        renderSetup();
      });
    });

    /* 五十音範圍快捷全選與單行複選 */
    mount.querySelectorAll('[data-kana-quick]').forEach((button) => {
      button.addEventListener('click', () => {
        const mode = button.dataset.kanaQuick;
        if (mode === 'a') config.kanaGroups = [KANA_GROUP_KEYS[0]];
        else if (mode === 'seion') config.kanaGroups = [...KANA_SEION_GROUP_KEYS];
        else if (mode === 'all') config.kanaGroups = [...KANA_GROUP_KEYS];
        lastSetup = null;
        renderSetup();
      });
    });

    mount.querySelectorAll('[data-kana-group]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const key = chip.dataset.kanaGroup;
        config.kanaGroups = KANA_GROUP_KEYS.filter((k) => (k === key) !== config.kanaGroups.includes(k));
        lastSetup = null;
        renderSetup();
      });
    });

    const customCountInput = mount.querySelector('[data-custom-count]');
    const customCountWrap = customCountInput?.closest('.quiz-count-custom');
    const countNoteEl = mount.querySelector('[data-count-note]');
    const countFeedbackEl = mount.querySelector('[data-count-feedback]');
    const syncCustomCount = (raw, { commit = false } = {}) => {
      const text = String(raw ?? '').trim();
      const parsed = text === '' ? NaN : Number(text);
      const validInt = Number.isInteger(parsed) && parsed >= CUSTOM_COUNT_MIN && parsed <= CUSTOM_COUNT_MAX;
      if (!commit) {
        if (validInt) {
          config.countMode = 'fixed';
          config.count = parsed;
          if (countFeedbackEl) { countFeedbackEl.textContent = ''; countFeedbackEl.hidden = true; }
        } else if (text !== '' && countFeedbackEl) {
          countFeedbackEl.textContent = `請輸入 ${CUSTOM_COUNT_MIN}～${CUSTOM_COUNT_MAX} 之間的整數。`;
          countFeedbackEl.hidden = false;
        }
      } else {
        const next = clampCustomCount(text, config.count);
        const adjusted = !validInt;
        config.countMode = 'fixed';
        config.count = next;
        if (customCountInput) customCountInput.value = String(next);
        if (countFeedbackEl) {
          if (adjusted) {
            countFeedbackEl.textContent = `自訂題數限 ${CUSTOM_COUNT_MIN}～${CUSTOM_COUNT_MAX} 題，已調整為 ${next} 題。`;
            countFeedbackEl.hidden = false;
          } else {
            countFeedbackEl.textContent = '';
            countFeedbackEl.hidden = true;
          }
        }
      }
      const activeChip = String(resolveCount(total).chip);
      mount.querySelectorAll('[data-set="count"]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.value) === activeChip ? 'true' : 'false');
      });
      if (customCountWrap) {
        const customActive = config.countMode === 'fixed' && !PRESET_COUNTS.includes(config.count);
        customCountWrap.classList.toggle('is-active', customActive);
      }
      if (countNoteEl) countNoteEl.textContent = countNoteText(total);
    };
    customCountInput?.addEventListener('input', () => syncCustomCount(customCountInput.value, { commit: false }));
    customCountInput?.addEventListener('change', () => syncCustomCount(customCountInput.value, { commit: true }));
    customCountInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        syncCustomCount(customCountInput.value, { commit: true });
      }
    });

    /* 組合規則複選，規則與五十音範圍相同 */
    mount.querySelectorAll('[data-kana-rule]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const key = chip.dataset.kanaRule;
        config.kanaRules = COMBO_RULE_KEYS.filter((k) => (k === key) !== config.kanaRules.includes(k));
        lastSetup = null;
        renderSetup();
      });
    });

    const freqDetails = mount.querySelector('[data-freq-advanced]');
    freqDetails?.addEventListener('toggle', () => { config.freqAdvancedOpen = freqDetails.open; });
    mount.querySelectorAll('[data-quiz-freq-range]').forEach((slider) => {
      const kind = slider.dataset.quizFreqRange;
      const out = mount.querySelector(`[data-quiz-freq-out="${kind}"]`);
      slider.addEventListener('input', () => {
        if (out) out.textContent = `${slider.value}×`;
      });
      slider.addEventListener('change', () => {
        saveFrequency(kind === 'weak' ? { quizWeakWeight: slider.value } : { quizMasteredWeight: slider.value });
        renderSetup();
      });
    });

    mount.querySelector('[data-start]').addEventListener('click', start);
    mount.querySelector('[data-source-retry]')?.addEventListener('click', () => {
      if (typeof onDataRetry === 'function') onDataRetry(config.source);
      else loadSource();
    });
    mount.querySelectorAll('[data-resume-quiz]').forEach((button) => button.addEventListener('click', () => resumeQuiz(button.dataset.resumeQuiz)));
  }

  async function start() {
    if (phase !== 'setup' || sourceLoading || sourceError || !sourceReady(config.source)) return;
    const customInput = mount.querySelector('[data-custom-count]');
    if (customInput && customInput.value.trim() !== '' && config.countMode === 'fixed') {
      config.count = clampCustomCount(customInput.value, config.count);
    }
    phase = 'starting';
    mount.querySelectorAll('button').forEach((button) => { button.disabled = true; });
    try {
      resetPlayState();
      /**
       * 直接用設定畫面最後一次畫出來的那份範圍與上限，不重新讀。
       *
       * 重讀會讓畫面與實際分家：「今天該複習」是時間相依的，畫完設定畫面到
       * 按下開始之間若剛好跨過一個到期時點，膠囊寫「全部（5）」卻出 6 題。
       * 使用者按下去的就是他看到的那個數字——所見即所得比「最新」重要。
       * 上一局的結果仍會反映：backToSetup 一定會重畫，重畫就會重讀。
       */
      let onlyIds = lastSetup?.idsByScope[config.scope] ?? scopeIds(config.scope);
      const limit = lastSetup?.limit ?? sizeWithin(config.source, onlyIds);
      const selectedLevel = lastSetup?.level ?? config.level;
      if (lang === 'ja' && selectedLevel !== 'all') {
        const scopeSet = onlyIds ? new Set(onlyIds) : null;
        onlyIds = poolAtLevel(config.source, selectedLevel)
          .filter((item) => !scopeSet || scopeSet.has(item.id)).map((item) => item.id);
      }
      const resolved = resolveCount(limit);
      const weights = buildItemWeights(progressCache, currentFrequency());
      const effectiveDirection = config.source === 'kanji' ? config.kanjiDirection : config.source === 'grammar' ? 'target2zh'
        : config.source !== 'kana' ? config.direction : isComboKanji() ? 'target2zh' : config.kanaDirection;
      const baseParams = {
        lang,
        words,
        sentences,
        scenes,
        readings,
        jlpt,
        jlptReading,
        kana,
        source: config.source,
        mondai: config.source === 'jlpt' ? config.mondai : null,
        kanaScript: config.kanaScript,
        kanaGroups: config.kanaGroups,
        kanaKind: config.kanaKind,
        kanaRules: config.kanaRules,
        kanaKanji: isComboKanji(),
        kanaWords,
        kanji,
        grammarPoints,
        kanjiScope: config.kanjiScope,
        direction: effectiveDirection,
        readingAskIn: config.readingAskIn,
        kanjiMode: config.kanjiMode,
        level: null,
        onlyIds,
      };
      if (resolved.unlimited) {
        const firstQuestion = drawNextQuestion({ ...baseParams, weights });
        unlimitedContext = { ...baseParams, selectedLevel };
        session = {
          lang,
          source: config.source,
          direction: effectiveDirection,
          level: selectedLevel === 'all' ? null : Number(selectedLevel),
          questions: [firstQuestion],
          cursor: 0,
          unlimited: true,
        };
        savedSessionId = newOperationId('quiz-unlim');
      } else {
        unlimitedContext = null;
        session = buildSession({
          ...baseParams,
          weights,
          allowRepeat: supportsRepeat(config.source),
          count: resolved.count,
        });
        session.level = selectedLevel === 'all' ? null : Number(selectedLevel);
        savedSessionId = null;
      }
      saveState = null;
      saveError = '';
      pendingReview = null;
      if (!session.unlimited && quizService && !offline) {
        const created = await quizService.start(session, { kanjiMode: hasKanaVersion(session.source) ? config.kanjiMode : 'show' });
        savedSessionId = created.sessionId;
      }
      phase = 'playing';
      renderQuestion();
    } catch (error) {
      phase = 'setup';
      renderSetup(error.message);
    }
  }

  /**
   * 從儲存題面接續，不重抽題、不重算已提交答案；所有設定以保存的那局為準。
   */
  async function resumeQuiz(id) {
    if (phase !== 'setup' || !quizService) return;
    ++sourceGeneration;
    sourceLoading = false;
    sourceError = '';
    lastSetup = null;
    phase = 'starting';
    mount.querySelectorAll('button').forEach((button) => { button.disabled = true; });
    try {
      const saved = await quizService.resume(id);
      session = saved.quiz;
      savedSessionId = saved.sessionId;
      config.source = session.source;
      if (session.source === 'kana') {
        /* 保存的是題面不是設定：模式與範圍由題目反推，按「再玩一局」才會接著練同一類 */
        const scripts = new Set(session.questions.map((q) => q.kanaScript));
        config.kanaScript = scripts.size === 1 && KANA_SCRIPT_KEYS.includes([...scripts][0]) ? [...scripts][0] : 'mixed';
        config.kanaDirection = session.direction;
        /* 組合讀法的題面帶著 kanaKind；規則取這一局出現過的，看漢字的局方向還原成 kanji */
        const comboQs = session.questions.filter((q) => q.kanaKind === 'combo');
        config.kanaKind = comboQs.length ? 'combo' : 'single';
        if (comboQs.length) {
          const rules = new Set(comboQs.flatMap((q) => q.kanaRules || []));
          if (rules.size) config.kanaRules = COMBO_RULE_KEYS.filter((k) => rules.has(k));
          if (comboQs.every((q) => q.kanaKanji)) config.kanaDirection = 'kanji';
        }
        /* 續答不經過選題源，對照表小抄要的假名表在這裡補載；載不到就只給連結，不擋續答 */
        if (lazy && !loadedKeys.has('kana')) {
          try {
            ({ kana, kanaWords } = await dataProvider('kana'));
            loadedKeys.add('kana');
            loadedKeys.add('kanaWords');
            poolSizeCache.clear();
            levelIdCache.clear();
          } catch {
            /* 小抄改顯示對照表頁的連結 */
          }
        }
        const groups = new Set(kanaEntries(kana).filter((e) => session.questions.some((q) => q.sourceId === e.id)).map((e) => e.group));
        if (groups.size) config.kanaGroups = KANA_GROUP_KEYS.filter((k) => groups.has(k));
      } else if (session.source === 'kanji') config.kanjiDirection = session.direction;
      else if (session.source !== 'grammar') config.direction = session.direction;
      config.level = session.level ?? 'all';
      config.kanjiMode = saved.kanjiMode;
      config.countMode = 'fixed';
      config.count = session.questions.length;
      unlimitedContext = null;
      if (session.source === 'reading') config.readingAskIn = session.questions[0]?.promptLang === lang ? 'target' : 'zh';
      pendingReview = null;
      saveState = saved.done ? 'saved' : null;
      saveError = '';
      resetPlayState();
      phase = 'playing';
      if (saved.done) renderResult();
      else renderQuestion();
    } catch (error) {
      phase = 'setup';
      loadSource();
    }
  }

  /**
   * 暫停這局：丟掉未提交輸入，已保存題面與答案仍可從設定畫面續答。
   */
  function backToSetup() {
    if (phase === 'playing' && ['saving', 'failed'].includes(saveState)) return;
    session = null;
    pendingReview = null;
    saveState = null;
    resetPlayState();
    phase = 'setup';
    refreshProgress().then(() => { if (phase === 'setup') loadSource(); });
  }

  /* ── 作答畫面 ─────────────────────────────────────────── */

  function renderQuestion(errorMessage) {
    const q = session.questions[session.cursor];
    if (q.kind === 'cloze') renderClozeQuestion(errorMessage);
    else renderChoiceQuestion();
  }

  /**
   * 題號與進度條，兩種題型共用
   */
  function quizTop(index, total, label) {
    const difficulty = lang === 'ja' && session.level ? `${levelLabel('ja', session.level)} · ` : '';
    if (session.unlimited) {
      const doneList = session.questions.filter(isAnswered);
      const doneCount = doneList.length;
      const rightCount = doneList.filter(isCorrect).length;
      const acc = doneCount ? Math.round((rightCount / doneCount) * 100) : 0;
      return `
        <div class="quiz-top">
          <span class="progress-text">第 ${index + 1} 題（不限題數）· ${doneCount ? `正確 ${rightCount}/${doneCount}（${acc}%）· ` : ''}${difficulty}${esc(label)}</span>
          <span class="bar"><i style="width:${doneCount ? acc : 0}%"></i></span>
        </div>`;
    }
    return `
        <div class="quiz-top">
          <span class="progress-text">第 ${index + 1} / ${total} 題 · ${difficulty}${esc(label)}</span>
          <span class="bar"><i style="width:${progressPercent(session)}%"></i></span>
        </div>`;
  }

  const issueKeyOf = (question, index) => `${index}:${question.sourceId}`;
  const answerStampOf = (question) => JSON.stringify({
    answeredIndex: question.answeredIndex ?? null,
    submitted: question.submitted ?? false,
    filled: question.filled ?? null,
  });

  function issueStateFor(question, index) {
    const key = issueKeyOf(question, index);
    const answerStamp = answerStampOf(question);
    if (!issueStates.has(key)) {
      issueStates.set(key, { open: false, description: '', code: '', message: '', answerStamp });
    }
    const state = issueStates.get(key);
    if (state.answerStamp !== answerStamp) {
      state.answerStamp = answerStamp;
      state.code = '';
      state.message = '';
    }
    return state;
  }

  /**
   * 每題共用的問題回報欄位。
   * 代碼會帶題目 id、畫面快照與當局設定，但不會帶整份學習紀錄。
   */
  function issueReportHtml(question, index) {
    const state = issueStateFor(question, index);
    return `
      <details class="issue-report" data-issue data-issue-key="${esc(issueKeyOf(question, index))}" ${state.open ? 'open' : ''}>
        <summary>這題有問題？產生回報代碼</summary>
        <div class="issue-body">
          <p class="setting-note">題目 ID：<code>${esc(question.sourceId)}</code>。請簡單寫下哪裡不對，再把代碼傳給我；代碼不包含其他題目的學習紀錄。</p>
          <label class="issue-label">問題描述（選填，最多 300 字）
            <textarea class="field issue-description" data-issue-description rows="3" maxlength="300"
              placeholder="例如：中文翻譯不自然、正解可能有兩個、假名有誤……">${esc(state.description)}</textarea>
          </label>
          <div class="actions">
            <button class="btn ghost sm" type="button" data-issue-copy>複製回報代碼</button>
          </div>
          <div class="issue-output" data-issue-output ${state.code ? '' : 'hidden'}>
            <label class="issue-label">回報代碼
              <textarea class="backup-code issue-code" data-issue-code rows="3" readonly>${esc(state.code)}</textarea>
            </label>
          </div>
          <p class="issue-message" data-issue-message role="status" aria-live="polite">${esc(state.message)}</p>
        </div>
      </details>`;
  }

  function bindIssueReport(question, index) {
    const panel = mount.querySelector('[data-issue]');
    if (!panel) return;
    const state = issueStateFor(question, index);
    const description = panel.querySelector('[data-issue-description]');
    const codeBox = panel.querySelector('[data-issue-code]');
    const output = panel.querySelector('[data-issue-output]');
    const status = panel.querySelector('[data-issue-message]');
    const key = issueKeyOf(question, index);

    panel.addEventListener('toggle', () => {
      state.open = panel.open;
    });
    description.addEventListener('input', () => {
      if (state.description === description.value) return;
      state.description = description.value;
      state.code = '';
      state.message = '';
      codeBox.value = '';
      output.hidden = true;
      status.textContent = '';
    });
    panel.querySelector('[data-issue-copy]').addEventListener('click', async () => {
      state.description = description.value;
      const report = issueReportOf({
        session,
        question,
        index,
        settings: {
          direction: question.direction,
          kanjiMode: hasKanaVersion(session.source) ? config.kanjiMode : 'show',
          readingAskIn: session.source === 'reading' ? config.readingAskIn : null,
          scope: config.scope,
        },
        description: state.description,
      });
      state.code = encodeIssueCode(report);
      const generatedCode = state.code;
      codeBox.value = generatedCode;
      output.hidden = false;

      let copied = false;
      try {
        await navigator.clipboard.writeText(generatedCode);
        copied = true;
      } catch {
        /* 剪貼簿被擋時保留畫面上的代碼，讓使用者手動複製 */
      }
      /* 等待權限期間若使用者已作答或換題，舊結果不能覆蓋新畫面的狀態 */
      if (state.code !== generatedCode) return;
      state.message = copied
        ? '已複製。把這串回報代碼貼給我即可定位題目。'
        : '剪貼簿不給用，已在下方顯示代碼；請全選後複製。';
      const livePanel = mount.querySelector('[data-issue]');
      if (livePanel?.dataset.issueKey === key) {
        const liveStatus = livePanel.querySelector('[data-issue-message]');
        const liveCode = livePanel.querySelector('[data-issue-code]');
        const liveOutput = livePanel.querySelector('[data-issue-output]');
        liveStatus.textContent = state.message;
        liveCode.value = generatedCode;
        liveOutput.hidden = false;
        if (!copied) {
          liveCode.focus();
          liveCode.select();
        }
      }
    });
  }

  /**
   * 五十音題的對照表小抄：只放這一題那一套假名，收合著，需要才翻。
   *
   * 作答前翻開不擋也不扣分——完全不認得的人本來就該邊看邊記；
   * 但這題等於是抄的，不能當作記住了，所以保存時標成用過提示，排程會早點再問一次。
   */
  function kanaPeekHtml(q, index, answered) {
    const key = `${index}:${q.sourceId}`;
    if (kanaPeek.key !== key) kanaPeek = { key, open: false, used: false };
    if (!kana.length) return '<p class="setting-note"><a href="./kana.html">打開五十音對照表</a></p>';
    const rules = q.kanaKind === 'combo'
      ? `<p class="setting-label">組合讀法</p><ul class="combo-rules">${COMBO_RULES.map((r) =>
        `<li><b>${esc(r.label)}</b>　${esc(r.note)}</li>`).join('')}</ul>`
      : '';
    const grids = rules + KANA_SECTIONS.map((section) =>
      `<p class="setting-label">${esc(section.label)}</p>${kanaGridHtml(section, kana, q.kanaScript, { compact: true })}`).join('');
    return `
      <details class="kana-peek" data-kana-peek ${kanaPeek.open ? 'open' : ''}>
        <summary>${answered ? '對照五十音表' : '想不起來？翻五十音表'}</summary>
        ${answered ? '' : '<p class="setting-note">先翻表再作答，對錯照樣記錄，但這題會當作還沒記住，早點再排回來複習。</p>'}
        ${grids}
      </details>`;
  }

  function renderChoiceQuestion() {
    const index = session.cursor;
    const q = session.questions[index];
    const total = session.questions.length;
    const answered = q.answeredIndex !== null;
    const isLast = index === total - 1;

    /**
     * 題面是目標語言時才提供朗讀；中翻外的題面是中文，沒有朗讀的意義。
     * 閱讀題的 speakText 是 null（整篇短文不提供朗讀），也要一起擋掉，
     * 否則會畫出一顆按了唸不出東西的按鈕。
     */
    /* 五十音題由題面欄位判斷。唸出來就是答案，所以題面不放朗讀鍵，作答後才出現在正解旁 */
    const isKana = Boolean(q.kanaScript);
    const promptSpeak =
      !isKana && q.direction === 'target2zh' && q.speakText
        ? `<button class="speak" type="button" data-speak="${esc(q.speakText)}"
             data-speak-lang="${lang}" title="朗讀題目" aria-label="朗讀題目">${SPEAK_ICON}</button>`
        : '';

    const options = q.options
      .map((option, i) => {
        let cls = 'opt';
        let mark = '';
        if (answered) {
          if (i === q.correctIndex) {
            cls += ' is-correct';
            mark = '<span class="mark">正解</span>';
          } else if (i === q.answeredIndex) {
            cls += ' is-wrong';
            mark = '<span class="mark">你選的</span>';
          }
        }
        const button = `<button class="${cls}" type="button" data-opt="${i}" ${answered ? 'disabled' : ''}>
            <span class="key">${i + 1}</span>${rubyHtml(option.ruby, option.text)}${mark}
          </button>`;

        /**
         * 作答後在正解旁邊補一顆朗讀鍵，讓使用者聽正確的說法。
         * speakText 的檢查跟上面題面那顆是同一道守衛，不能只擋一邊——
         * 閱讀題切到全外語模式時 optionLang 不是 zh，漏掉這個條件就會
         * 在正解旁畫出一顆 data-speak 為空、按了完全沒反應的按鈕。
         */
        const needsSpeak = answered && i === q.correctIndex && q.optionLang !== 'zh' && q.speakText;
        return needsSpeak
          ? `<div class="opt-row">${button}<button class="speak tall" type="button"
               data-speak="${esc(q.speakText)}" data-speak-lang="${lang}"
               title="朗讀正解" aria-label="朗讀正解">${SPEAK_ICON}</button></div>`
          : button;
      })
      .join('');

    /**
     * JLPT 模擬題的題面上方是日文問法，作答後補上中文對照。
     * 先給中文就等於幫忙讀懂題目，考試時沒有這個待遇，所以等選完才出現。
     */
    const isJlpt = Boolean(q.mondaiKey);
    /* JLPT 讀解：一篇（或 A、B 兩篇）短文帶多題，選項各有解說 */
    const isJlptReading = isJlpt && Boolean(q.passageId);
    const askZhHtml = isJlpt && q.askZh ? `<br><span class="ask-zh">問法：${esc(q.askZh)}</span>` : '';

    /**
     * 讀解題的逐選項解說：選錯時先列「你選的」與「正解」兩段，答對時先列正解；
     * 其餘選項收進可展開的區塊。學 N1 讀解最需要知道的是自己掉進哪個陷阱，
     * 但一次攤開四段太長，會把下一題推出畫面。
     */
    const explainHtml = (i, tag) => `<p class="opt-explain"><b>${esc(tag)}${i + 1}. ${esc(q.options[i].text)}</b><br>${esc(q.options[i].explain ?? '')}</p>`;
    const readingFeedback = () => {
      const chosen = q.answeredIndex;
      const first = chosen === q.correctIndex ? [q.correctIndex] : [chosen, q.correctIndex];
      const rest = q.options.map((_, i) => i).filter((i) => !first.includes(i));
      const tagOf = (i) => (i === q.correctIndex ? '正解 ' : i === chosen ? '你選的 ' : '');
      return `<div class="feedback${chosen === q.correctIndex ? ' good' : ''}">${chosen === q.correctIndex ? '答對了。' : '答錯了。'}
          ${first.map((i) => explainHtml(i, tagOf(i))).join('')}
          <details class="opt-explain-more"><summary>看其他選項的解說</summary>${rest.map((i) => explainHtml(i, '')).join('')}</details>
          ${askZhHtml.replace(/^<br>/, '')}
        </div>`;
    };

    const feedback = !answered
      ? ''
      : isJlptReading
        ? readingFeedback()
        : q.answeredIndex === q.correctIndex
          ? `<div class="feedback good">答對了。${q.note ? esc(q.note) : ''}${askZhHtml}</div>`
          : `<div class="feedback">正解是 <b>${rubyHtml(
              q.options[q.correctIndex].ruby,
              q.options[q.correctIndex].text
            )}</b>。${
              q.note ? `<br>${esc(q.note)}` : ''
            }${askZhHtml}</div>`;

    /**
     * 情境題的場合描述與閱讀題的短文都放在題面之上。
     * 不能併進題面：這一題問的是「該怎麼自稱」，而場合是判斷的依據，
     * 兩者混成一段長句之後，使用者會分不清哪一句才是問題。
     *
     * 閱讀題多一個標題與作答後才出現的中文翻譯——
     * 先給翻譯就沒得考了，所以要等他選完才顯示。
     */
    const hasPassage = Boolean(q.passageId);
    /* 閱讀題源特有的標題與中文翻譯；JLPT 讀解沒有這兩樣 */
    const isReading = hasPassage && !isJlptReading;

    /**
     * 同一篇短文的第二題以後預設收合。
     *
     * 一篇會連出三到四題，每一題都把整篇攤開的話，讀過的人每次都要捲過
     * 三百多個像素才看得到選項。第一題攤開讓他讀，之後收起來但隨時能點開回頭查。
     */
    const previous = index > 0 ? session.questions[index - 1] : null;
    const sameAsPrevious = hasPassage && previous?.passageId === q.passageId;

    /**
     * 展開狀態要跟著使用者走，不能每次重繪都回到預設。
     *
     * 作答會整塊重建 innerHTML，如果照 sameAsPrevious 重新決定 open，
     * 使用者手動收起來的短文會在選完答案的瞬間又攤開，把剛出現的
     * 「正解／你選的」標記推出視窗；反過來手動展開的也會被收掉，
     * 正好是他要對照原文的那一刻。sameAsPrevious 只當作第一次出現時的初始值。
     */
    if (hasPassage && !(q.passageId in passageOpen)) {
      passageOpen[q.passageId] = !sameAsPrevious;
    }
    const isOpen = hasPassage && passageOpen[q.passageId];

    /**
     * JLPT 讀解的短文區塊：題型說明在上，短文可收合；統合理解分 A、B 兩段標示。
     * 劃線句在每段裡各自找（只會出現在其中一段），找到就包成 <u>，其餘一律跳脫。
     */
    const jlptPassage = () => {
      const block = (text, label) => `<div class="jlpt-passage-part">${label ? `<b class="jlpt-passage-label">${label}</b>` : ''}${
        underlinedHtml(text, q.passageUnderline)}</div>`;
      const body = q.passageA
        ? block(q.passageA, 'A') + block(q.passageB, 'B')
        : block(q.passage, '');
      return `<div class="context" lang="ja">${esc(q.context)}</div>
        <details class="context passage jlpt-passage" lang="ja" data-passage="${esc(q.passageId)}" ${isOpen ? 'open' : ''}>
          <summary class="passage-title">文章（第 ${q.questionNo} 題／共 ${q.questionCount} 題）</summary>${body}
        </details>`;
    };

    const context = isJlptReading
      ? jlptPassage()
      : !q.context
        ? ''
        : isReading
          ? `<details class="context passage" lang="${lang}" data-passage="${esc(q.passageId)}" ${isOpen ? 'open' : ''}>
               <summary class="passage-title">${esc(q.title)}</summary>${esc(q.context)}
             </details>`
          : isJlpt
            ? `<div class="context" lang="ja">${esc(q.context)}</div>`
            : `<div class="context">${esc(q.context)}</div>`;
    const translation =
      isReading && answered
        ? `<details class="translation"><summary>對照中文翻譯</summary><p>${esc(q.translation)}</p></details>`
        : '';

    /* 題型標籤：閱讀、JLPT 與情境有自己的名字，其餘顯示出題方向 */
    const isCombo = q.kanaKind === 'combo';
    const isKanji = Boolean(q.kanjiChar);
    const isGrammar = Boolean(q.grammarTitle);
    /* 文法題的標籤不寫文法點名稱：寫出「〜たいです」就等於把答案貼在題目上 */
    const topLabel = isKanji ? SOURCE_LABEL.kanji : isGrammar ? SOURCE_LABEL.grammar : isKana
      ? isCombo
        ? `${SOURCE_LABEL.kana} · ${q.kanaKanji ? '漢字讀音' : `組合讀法 · ${KANA_SCRIPT_LABEL[q.kanaScript]}`}`
        : `${SOURCE_LABEL.kana} · ${KANA_SCRIPT_LABEL[q.kanaScript]}`
      : isReading
      ? SOURCE_LABEL.reading
      : isJlpt
        ? `${SOURCE_LABEL.jlpt} ${q.mondaiLabel}`
        : q.context
          ? SOURCE_LABEL.scene
          : DIRECTION_LABEL[q.direction][lang];

    mount.innerHTML = `
      <div class="card">
        ${quizTop(index, total, topLabel)}

        ${context}
        ${isJlptReading
          ? `<div class="prompt jlpt-ask" lang="ja"><span>${esc(q.prompt)}</span></div>`
          : isJlpt
            ? `<div class="prompt jlpt-stem" lang="ja">${underlinedHtml(q.prompt, q.underline)}</div>`
            : isKana
              ? `<div class="prompt kana-prompt${isCombo ? ' is-word' : ''}" lang="${q.promptLang === 'ja' ? 'ja' : 'en'}">${esc(q.prompt)}</div>`
              : isKanji
                ? `<div class="prompt ${q.direction === 'target2zh' ? 'kana-prompt' : 'kanji-reading-prompt'}" lang="ja">${esc(q.prompt)}</div>`
                : isGrammar
                  ? `<div class="prompt grammar-prompt" lang="ja"><span>${esc(q.prompt).replace(GRAMMAR_BLANK, `<span class="grammar-blank">${GRAMMAR_BLANK}</span>`)}</span></div><p class="grammar-zh">${esc(q.grammarZh)}</p>`
              : `<div class="prompt">${rubyHtml(q.promptRuby, q.prompt)}${promptSpeak}</div>`}
        <div class="prompt-sub">${
          isReading ? '依短文內容作答'
            : isJlptReading ? `依文章內容作答${q.focusLabel ? `　·　考點：${esc(q.focusLabel)}` : ''}`
              : isJlpt ? '選出最適合的答案'
                : isKanji ? (q.direction === 'target2zh' ? '這個字的日文讀音是哪一組？' : '哪一個字有這一組讀音？')
                : isGrammar ? '選出填進空格最合適的一個'
                : isCombo ? (q.kanaKanji ? '這個詞怎麼唸？選出它的假名讀音'
                  : q.direction === 'target2zh' ? '這個詞怎麼唸？選出它的羅馬音' : `哪一個寫法唸作「${esc(q.prompt)}」？`)
                : isKana ? (q.direction === 'target2zh' ? `這個${KANA_SCRIPT_LABEL[q.kanaScript]}怎麼唸？選出它的羅馬音` : `哪一個${KANA_SCRIPT_LABEL[q.kanaScript]}唸作「${esc(q.prompt)}」？`)
                  : `選出正確的${q.optionLang === 'zh' ? '中文意思' : '說法'}`
        }<span class="kbd-hint">　·　可按鍵盤 1-4</span></div>

        <div class="opts${isKana || (isKanji && q.direction === 'zh2target') ? ' kana-opts' : ''}${
          /* 有一顆標了漢字，四顆就一起加行距——否則會排成高低不一的階梯 */
          q.options.some((o) => o.ruby?.some((p) => p.ruby)) ? ' has-ruby' : ''
        }">${options}</div>
        ${feedback}
        <div data-question-save role="status" aria-live="polite">${questionSaveHtml()}</div>
        ${translation}
        ${issueReportHtml(q, index)}

        <div class="actions">
          <button class="btn" type="button" data-next ${answered && canAdvance() ? '' : 'disabled'}>${
            !session.unlimited && isLast ? '看結果' : '下一題 →'
          }</button>
          ${session.unlimited
            ? `<button class="btn ghost" type="button" data-finish-unlimited ${['saving', 'failed'].includes(saveState) ? 'disabled' : ''}>${
              session.questions.some(isAnswered) ? '結束並看結果' : '返回設定'
            }</button>`
            : `<button class="btn ghost" type="button" data-quit ${['saving', 'failed'].includes(saveState) ? 'disabled' : ''}>暫停這局</button>`}
          <label class="quiz-auto-toggle" title="答對後自動切換到下一題">
            <input type="checkbox" data-auto-advance ${config.autoAdvance ? 'checked' : ''}>
            <span>答對自動下一題</span>
          </label>
        </div>
        ${isKana ? kanaPeekHtml(q, index, answered) : ''}
      </div>`;

    /* 朗讀一律走 bindSpeakButtons 的事件委派，這裡只綁作答與流程控制 */
    mount.querySelectorAll('[data-opt]').forEach((button) => {
      button.addEventListener('click', () => choose(Number(button.dataset.opt)));
    });
    mount.querySelector('[data-kana-peek]')?.addEventListener('toggle', (event) => {
      kanaPeek.open = event.currentTarget.open;
      if (kanaPeek.open && q.answeredIndex === null) kanaPeek.used = true;
    });
    mount.querySelector('[data-passage]')?.addEventListener('toggle', (event) => {
      passageOpen[event.currentTarget.dataset.passage] = event.currentTarget.open;
    });
    mount.querySelector('[data-next]').addEventListener('click', next);
    mount.querySelector('[data-quit]')?.addEventListener('click', backToSetup);
    mount.querySelector('[data-finish-unlimited]')?.addEventListener('click', finishUnlimitedSession);
    mount.querySelector('[data-auto-advance]')?.addEventListener('change', (event) => {
      config.autoAdvance = Boolean(event.currentTarget.checked);
      if (!config.autoAdvance) clearAutoAdvance();
    });
    bindIssueReport(q, index);
    bindQuestionRetry();
  }

  /* ── 填空題 ───────────────────────────────────────────── */

  /**
   * 填空題作答中的暫存。
   *
   * assign 記的是「哪一格放了候選區的第幾張」而不是文字：同一句要填兩個「を」時，
   * 只記文字就分不出使用者用掉的是哪一張，候選區會少扣一張。
   * order 記的是放置的先後順序，退格鍵要靠它才知道「最後填的」是哪一格。
   * 換題就整組重來——這一頁本來就不支援回上一題。
   */
  let draft = null;

  /**
   * 快取鍵不能只看題號。
   *
   * 每一局都從第 0 題開始，所以「上一局的第 1 題」與「這一局的第 1 題」題號相同，
   * 只比對題號會讓新題目撿到上一局的暫存：空格一載入就被填好使用者沒放過的詞，
   * 兩局空格數不同時 allFilled 還會拿舊陣列算出 true，提交鍵在畫面還有空格時就變成可按。
   * 一併比對 sourceId 與空格數，任何一項不同就重建。
   */
  function draftFor(q, index) {
    const stale =
      !draft ||
      draft.index !== index ||
      draft.sourceId !== q.sourceId ||
      draft.assign.length !== q.blanks.length;

    if (stale) {
      draft = {
        index,
        sourceId: q.sourceId,
        assign: q.blanks.map(() => null),
        order: [],
        word: null,
        blank: null,
      };
    }
    return draft;
  }

  /* 換局時把畫面暫存丟掉：填空作答、閱讀展開狀態與題目回報草稿 */
  function resetPlayState() {
    clearAutoAdvance();
    draft = null;
    passageOpen = {};
    kanaPeek = { key: null, open: false, used: false };
    issueStates.clear();
  }

  /* 清空一格，同時把它從放置順序裡拿掉 */
  function clearBlank(state, blankIndex) {
    if (state.assign[blankIndex] === null) return;
    state.assign[blankIndex] = null;
    const at = state.order.lastIndexOf(blankIndex);
    if (at !== -1) state.order.splice(at, 1);
  }

  /**
   * 把候選詞放進空格。
   * 那一格原本有東西就先退回候選區，不做交換——
   * 交換在只有兩格時很方便，格數一多就變成猜不到的行為。
   */
  function place(state, blankIndex, wordIndex) {
    const previous = state.assign.indexOf(wordIndex);
    if (previous !== -1) clearBlank(state, previous);
    clearBlank(state, blankIndex);
    state.assign[blankIndex] = wordIndex;
    state.order.push(blankIndex);
    state.word = null;
    state.blank = null;
  }

  function renderClozeQuestion(errorMessage) {
    const index = session.cursor;
    const q = session.questions[index];
    const total = session.questions.length;
    const answered = isAnswered(q);
    const isLast = index === total - 1;
    const state = draftFor(q, index);

    /* 已提交的題目改看 q.filled，逐格標出對錯；未提交則看作答中的暫存 */
    const blankHtml = (blankIndex) => {
      /* 填進去的字要標哪個漢字，看的是「這張候選詞是誰」，不是這一格該填誰 */
      const rubyFor = (text) => {
        const at = q.bank.indexOf(text);
        return at === -1 ? null : q.bankRuby?.[at] || null;
      };
      const withRuby = (text) => {
        const ruby = rubyFor(text);
        return ruby ? rubyHtml([{ text, ruby }], text) : esc(text);
      };

      if (answered) {
        const chosen = q.filled[blankIndex];
        const right = q.blanks[blankIndex].answer;
        const ok = chosen === right;
        return `<span class="cz-blank ${ok ? 'is-correct' : 'is-wrong'}">${withRuby(chosen)}${
          ok ? '' : `<i class="cz-fix">${withRuby(right)}</i>`
        }</span>`;
      }
      const wordIndex = state.assign[blankIndex];
      const filledText = wordIndex === null ? '' : q.bank[wordIndex];
      const active = state.blank === blankIndex ? ' is-active' : '';
      return `<button class="cz-blank is-open${filledText ? ' is-filled' : ''}${active}"
          type="button" data-blank="${blankIndex}"
          aria-label="第 ${blankIndex + 1} 個空格${filledText ? `，目前是 ${esc(filledText)}` : '，尚未填入'}"
        >${withRuby(filledText)}</button>`;
    };

    /**
     * 詞間隔由 core 決定（英文有空白、日文沒有），這裡不再自己判斷語言。
     *
     * 但間隔必須包成實體元素才畫得出來：.cz-line 是 flex 容器，
     * 而 flex 會把「只含空白的文字節點」整個丟棄——
     * 直接 join(' ') 的結果是畫面上出現「study abroadin Japan」，
     * core 特地為英文準備的空白被版面抵銷掉。
     */
    const gapHtml = q.gap ? `<span class="cz-gap">${esc(q.gap)}</span>` : '';
    const line = q.segments
      .map((seg) =>
        seg.type === 'text'
          ? `<span class="cz-text">${rubyHtml(seg.ruby ? [seg] : null, seg.text)}</span>`
          : blankHtml(seg.blankIndex)
      )
      .join(gapHtml);

    const used = new Set(state.assign.filter((v) => v !== null));
    const bank = answered
      ? ''
      : `<div class="cz-bank" aria-label="候選詞">${q.bank
          .map((text, i) => {
            const isUsed = used.has(i);
            const active = state.word === i ? ' is-active' : '';
            const ruby = q.bankRuby?.[i];
            return `<button class="cz-word${isUsed ? ' is-used' : ''}${active}" type="button"
                data-word="${i}" draggable="${!isUsed}"
                aria-pressed="${state.word === i}"
              ><span class="key">${i + 1}</span>${
                ruby ? rubyHtml([{ text, ruby }], text) : esc(text)
              }</button>`;
          })
          .join('')}</div>`;

    const allFilled = state.assign.every((v) => v !== null);
    const rightCount = answered
      ? q.blanks.filter((b, i) => q.filled[i] === b.answer).length
      : 0;

    const feedback = !answered
      ? ''
      : rightCount === q.blanks.length
        ? `<div class="feedback good">全部填對。${q.note ? esc(q.note) : ''}</div>`
        : `<div class="feedback">
             ${q.blanks.length} 格對了 ${rightCount} 格，紅色格子右邊是正解。
             ${q.note ? `<br>${esc(q.note)}` : ''}
           </div>`;

    /* 提交後補一顆朗讀鍵，讓使用者聽完整正確的句子 */
    const answerSpeak = answered
      ? `<button class="speak" type="button" data-speak="${esc(q.speakText)}"
           data-speak-lang="${lang}" title="朗讀整句" aria-label="朗讀整句">${SPEAK_ICON}</button>`
      : '';

    mount.innerHTML = `
      <div class="card">
        ${quizTop(index, total, '填空')}

        <div class="prompt">${esc(q.prompt)}${answerSpeak}</div>
        <div class="prompt-sub">${
          answered
            ? '對照下方的正解，再看一次語序說明'
            : '點候選詞再點空格' +
              /* 拖放在觸控裝置上根本不會觸發，講了就是假的，所以無條件藏掉 */
              '<span class="drag-hint">，或直接把候選詞拖進空格</span>' +
              '<span class="kbd-hint">　·　可按鍵盤數字選詞、Enter 提交</span>'
        }</div>

        <div class="cz-line" lang="${lang}">${line}</div>
        ${bank}
        ${errorMessage ? `<div class="notice">${esc(errorMessage)}</div>` : ''}
        ${feedback}
        <div data-question-save role="status" aria-live="polite">${questionSaveHtml()}</div>
        ${issueReportHtml(q, index)}

        <div class="actions">
          ${
            answered
              ? `<button class="btn" type="button" data-next ${canAdvance() ? '' : 'disabled'}>${!session.unlimited && isLast ? '看結果' : '下一題 →'}</button>`
              : `<button class="btn" type="button" data-submit ${allFilled ? '' : 'disabled'}>${
                  allFilled ? '提交' : `還有 ${state.assign.filter((v) => v === null).length} 格沒填`
                }</button>`
          }
          ${session.unlimited
            ? `<button class="btn ghost" type="button" data-finish-unlimited ${['saving', 'failed'].includes(saveState) ? 'disabled' : ''}>${
              session.questions.some(isAnswered) ? '結束並看結果' : '返回設定'
            }</button>`
            : `<button class="btn ghost" type="button" data-quit ${['saving', 'failed'].includes(saveState) ? 'disabled' : ''}>暫停這局</button>`}
        </div>
      </div>`;

    if (!answered) bindClozeInteractions(q, state);
    mount.querySelector('[data-submit]')?.addEventListener('click', submitCloze);
    mount.querySelector('[data-next]')?.addEventListener('click', next);
    mount.querySelector('[data-quit]')?.addEventListener('click', backToSetup);
    mount.querySelector('[data-finish-unlimited]')?.addEventListener('click', finishUnlimitedSession);
    bindIssueReport(q, index);
    bindQuestionRetry();

    /**
     * 剛好填滿最後一格時把提交鍵帶進視野。
     *
     * 實測 375×812 的手機：句子加候選詞排完，提交鍵底部落在 818px——
     * 差六個像素，但使用者看到的是「填完了，然後呢」。
     * 只在「這一次填滿」時捲，每填一格都捲會很暈。
     */
    if (!answered && allFilled && !state.scrolled) {
      state.scrolled = true;
      mount.querySelector('[data-submit]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    if (!allFilled) state.scrolled = false;
  }

  /**
   * 填空題的點擊與拖放。
   *
   * 兩種操作都要能用：桌機習慣拖，手機根本拖不動（HTML5 拖放在觸控裝置上不觸發），
   * 所以點選才是主要路徑，拖放只是加分。
   */
  function bindClozeInteractions(q, state) {
    mount.querySelectorAll('[data-word]').forEach((chip) => {
      const wordIndex = Number(chip.dataset.word);

      chip.addEventListener('click', () => {
        /* 點已經用掉的候選詞＝把它從空格收回來 */
        const at = state.assign.indexOf(wordIndex);
        if (at !== -1) {
          clearBlank(state, at);
          state.word = null;
          state.blank = null;
        } else if (state.blank !== null) {
          place(state, state.blank, wordIndex);
        } else {
          state.word = state.word === wordIndex ? null : wordIndex;
          state.blank = null;
        }
        renderQuestion();
      });

      chip.addEventListener('dragstart', (event) => {
        if (state.assign.includes(wordIndex)) return event.preventDefault();
        event.dataTransfer.setData('text/plain', String(wordIndex));
        event.dataTransfer.effectAllowed = 'move';
      });
    });

    mount.querySelectorAll('[data-blank]').forEach((slot) => {
      const blankIndex = Number(slot.dataset.blank);

      slot.addEventListener('click', () => {
        /**
         * 手上已經選好詞的話，一律照做——就算那一格已經有東西也直接換掉。
         * 反過來（清空並忽略選取）會讓「我選了這個字、點了這一格」變成沒反應，
         * 使用者只會再點一次，結果又把剛換上去的清掉。
         * 被換下來的詞會自動回到候選區，因為 assign 裡不再有它的索引。
         */
        if (state.word !== null) {
          place(state, blankIndex, state.word);
        } else if (state.assign[blankIndex] !== null) {
          clearBlank(state, blankIndex);
          state.blank = null;
        } else {
          state.blank = state.blank === blankIndex ? null : blankIndex;
        }
        renderQuestion();
      });

      /* dragover 一定要擋掉預設行為，否則瀏覽器不會觸發 drop */
      slot.addEventListener('dragover', (event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        slot.classList.add('is-over');
      });
      slot.addEventListener('dragleave', () => slot.classList.remove('is-over'));
      slot.addEventListener('drop', (event) => {
        event.preventDefault();
        const wordIndex = Number(event.dataTransfer.getData('text/plain'));
        if (!Number.isInteger(wordIndex) || !q.bank[wordIndex]) return;
        place(state, blankIndex, wordIndex);
        renderQuestion();
      });
    });
  }

  function submitCloze() {
    const q = session.questions[session.cursor];
    if (isAnswered(q)) return;
    const state = draftFor(q, session.cursor);
    if (state.assign.some((v) => v === null)) return;

    /**
     * answerCloze 的兩個錯誤訊息是寫給使用者看的（「還有空格沒填」「格式不符」），
     * 不接住的話會變成 console 裡的未捕捉例外，畫面上完全沒有反應——
     * 使用者只會看到按了提交什麼都沒發生。
     */
    try {
      answer(session, session.cursor, state.assign.map((i) => q.bank[i]));
    } catch (error) {
      renderQuestion(error.message);
      return;
    }
    renderQuestion();
    persistAnswer(state.assign.map((i) => q.bank[i]));
    mount.querySelector('[data-next]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function choose(optionIndex) {
    const q = session.questions[session.cursor];
    if (q.answeredIndex !== null) return;
    answer(session, session.cursor, optionIndex);
    renderQuestion();
    persistAnswer(optionIndex);

    /**
     * 作答後把「下一題」帶進視野。
     *
     * 實測 720px 高的筆電視窗：四個選項加上回饋文字之後，
     * 按鈕底部落在 751px——每一題都要手動捲動才能繼續，一局就是十次。
     * 句子題的選項更長，落差更大。
     * block:'nearest' 只在真的看不到時才捲，大螢幕上完全不動。
     */
    mount.querySelector('[data-next]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function next() {
    clearAutoAdvance();
    const q = session.questions[session.cursor];
    if (!isAnswered(q) || !canAdvance()) return;
    if (session.unlimited && unlimitedContext) {
      const weights = buildItemWeights(progressCache, currentFrequency());
      const nextQ = drawNextQuestion({ ...unlimitedContext, weights, excludeId: q.sourceId });
      session.questions.push(nextQ);
      session.cursor = session.questions.length - 1;
      saveState = null;
      pendingReview = null;
      renderQuestion();
      return;
    }
    if (session.cursor < session.questions.length - 1) {
      session.cursor += 1;
      saveState = null;
      pendingReview = null;
      renderQuestion();
    } else {
      renderResult();
    }
  }

  async function finishUnlimitedSession() {
    if (!session?.unlimited || ['saving', 'failed'].includes(saveState)) return;
    clearAutoAdvance();
    const answeredList = session.questions.filter(isAnswered);
    if (!answeredList.length) {
      backToSetup();
      return;
    }
    session.questions = answeredList;
    session.cursor = answeredList.length - 1;
    if (quizService && !offline) {
      try {
        await quizService.finishUnlimited({ source: session.source, sessionId: savedSessionId });
        saveState = 'saved';
      } catch (error) {
        saveState = 'failed';
        saveError = storageMessage(error);
      }
    } else {
      saveState = 'offline';
    }
    renderResult();
  }

  /* ── 結果畫面 ─────────────────────────────────────────── */

  function renderResult() {
    phase = 'result';
    const s = summarize(session);

    /* 最後一題交易已完成局數；結果畫面只畫檢討，不再重算。 */

    /**
     * 錯題的朗讀一律用 speakText（目標語言，日文為假名），不分出題方向。
     * 不能拿 correctText 代替：外翻中的正解是中文，日文的正解是漢字，
     * 兩種都送不出正確的發音。
     */
    const wrongItems = s.wrongList
      .map(
        (w) => `
        <div class="wrong">
          ${
            /**
             * 閱讀題帶短文標題、情境題帶場合描述。
             * 少了這一行，「他怎麼從車站到公司？」在檢討畫面上認不出是哪一篇；
             * 情境題更嚴重——場合就是判斷的全部依據。
             */
            w.title
              ? `<div class="wrong-src">${esc(w.title)}</div>`
              : w.context
                ? `<div class="wrong-src">${esc(w.context)}</div>`
                : ''
          }
          <div class="q">${esc(w.prompt)}${
            w.speakText
              ? `<button class="speak" type="button" data-speak="${esc(w.speakText)}"
                   data-speak-lang="${lang}" title="朗讀正確說法" aria-label="朗讀正確說法">${SPEAK_ICON}</button>`
              : ''
          }</div>
          <div class="ans">
            <i class="no">✕ ${w.chosenText === null ? '（未作答）' : esc(w.chosenText)}</i>
            <i class="yes">✓ ${esc(w.correctText)}</i>
          </div>
          ${w.note ? `<div class="why">${esc(w.note)}</div>` : ''}
        </div>`
      )
      .join('');

    const pct = Math.max(0, Math.min(100, Number(s.accuracy) || 0));
    const ringTier = pct >= 80 ? 'is-great' : pct >= 50 ? 'is-mid' : 'is-low';
    const ringOffset = (263.89 * (1 - pct / 100)).toFixed(2);

    mount.innerHTML = `
      <div class="card">
        <div class="score-hero">
          <div class="score-ring ${ringTier}" aria-hidden="true">
            <svg viewBox="0 0 100 100">
              <circle class="ring-track" cx="50" cy="50" r="42" />
              <circle class="ring-fill" cx="50" cy="50" r="42" stroke-dasharray="263.89" stroke-dashoffset="${ringOffset}" />
            </svg>
            <span class="ring-pct">${pct}%</span>
          </div>
          <div class="score">
            <b>${s.correct} / ${s.total}</b>
            <span>正確率 ${s.accuracy}%　·　${esc(SOURCE_LABEL[session.source])}</span>
          </div>
        </div>

        ${
          s.wrongList.length === 0
            ? `<div class="feedback good" style="margin-top:18px">全部答對——這一組你已經很熟了，換個題源或加大題數試試。</div>`
            : `<div class="wrong-list">${wrongItems}</div>`
        }

        <div data-save-status role="status" aria-live="polite">${saveStatusHtml()}</div>

        <div class="actions">
          <button class="btn" type="button" data-again>再玩一局</button>
          ${session.source === 'kana' ? '<a class="btn ghost" href="./kana.html">看五十音對照表</a>' : ''}
          ${session.source === 'kanji' ? '<a class="btn ghost" href="./kanji.html">看漢字表</a>' : ''}
          ${session.source === 'grammar' ? '<a class="btn ghost" href="./grammar.html#points">看文法說明</a>' : ''}
          <a class="btn ghost" href="./index.html">回首頁</a>
        </div>
      </div>`;

    mount.querySelector('[data-again]').addEventListener('click', backToSetup);
  }

  /**
   * 保存狀態的文字。只有交易真的完成才說「已保存」，保存中不先報成功。
   */
  function saveStatusHtml() {
    if (saveState === 'saving') return '<p class="hint">正在保存這一局…</p>';
    if (saveState === 'saved') return '<p class="hint">這一局已保存。</p>';
    if (saveState === 'offline') return '<div class="notice"><b>這一局沒有保存。</b>學習紀錄目前無法使用，測驗本身不受影響。</div>';
    if (saveState === 'failed') return `<div class="notice">尚未保存：${esc(saveError)}</div>`;
    return '';
  }

  function canAdvance() {
    return offline || saveState === 'saved';
  }

  function questionSaveHtml() {
    if (saveState === 'saving') return '<p class="hint">正在保存這一題…</p>';
    if (saveState === 'saved') return '<p class="hint">已保存。</p>';
    if (saveState === 'offline') return '<p class="hint">這次練習不保存，關頁後無法續答。</p>';
    if (saveState === 'failed') {
      const needsReload = ['ENTRY_CONFLICT', 'STALE_EPOCH', 'STALE_PLAN', 'OPERATION_MISMATCH', 'INVALID_DATA', 'UNSUPPORTED', 'UNSUPPORTED_VERSION'].includes(saveErrorCode);
      return `<div class="notice">這題尚未保存：${esc(saveError)}<div class="actions">${needsReload
        ? '<button class="btn" type="button" data-question-reload>重新載入並同步紀錄</button>'
        : '<button class="btn" type="button" data-question-retry>重試保存</button>'}</div></div>`;
    }
    return '';
  }

  function bindQuestionRetry() {
    mount.querySelector('[data-question-retry]')?.addEventListener('click', () => persistAnswer());
    mount.querySelector('[data-question-reload]')?.addEventListener('click', () => window.location.reload());
  }

  function updateQuestionSave() {
    const host = mount.querySelector('[data-question-save]');
    if (host) { host.innerHTML = questionSaveHtml(); bindQuestionRetry(); }
    const nextButton = mount.querySelector('[data-next]');
    if (nextButton) nextButton.disabled = !canAdvance();
    const quitButton = mount.querySelector('[data-quit], [data-finish-unlimited]');
    if (quitButton) quitButton.disabled = ['saving', 'failed'].includes(saveState);
  }

  /**
   * 每題保存，重試保留答案、reviewId 與時間，不再重判或整局重算。
   */
  async function persistAnswer(response) {
    if (saveState === 'saving') return;
    const target = session;
    const cursor = target.cursor;
    const currentQ = target.questions[cursor];
    const scheduleAutoNext = () => {
      if (!config.autoAdvance || phase !== 'playing' || session !== target || target.cursor !== cursor) return;
      if (currentQ?.kind !== 'choice' || !isCorrect(currentQ)) return;
      clearAutoAdvance();
      autoAdvanceTimer = window.setTimeout(() => {
        autoAdvanceTimer = null;
        if (phase === 'playing' && session === target && target.cursor === cursor && canAdvance()) {
          next();
        }
      }, 680);
    };
    if (!quizService || offline) {
      saveState = 'offline';
      updateQuestionSave();
      scheduleAutoNext();
      return;
    }
    if (!pendingReview) pendingReview = { sessionId: savedSessionId, index: cursor, response,
      reviewId: newOperationId('quiz-rv'), answeredAt: Date.now(),
      hintUsed: Boolean(currentQ.kanaScript) && kanaPeek.used };
    saveState = 'saving';
    updateQuestionSave();
    try {
      if (target.unlimited) {
        await quizService.submitUnlimited({
          sessionId: savedSessionId,
          entryId: `${savedSessionId}:${cursor}`,
          source: target.source,
          question: currentQ,
          response: pendingReview.response,
          reviewId: pendingReview.reviewId,
          answeredAt: pendingReview.answeredAt,
          kanjiMode: hasKanaVersion(target.source) ? config.kanjiMode : 'show',
          hintUsed: pendingReview.hintUsed,
        });
      } else {
        await quizService.submit(pendingReview);
      }
      saveState = 'saved';
    } catch (error) {
      saveState = 'failed';
      saveErrorCode = error?.code ?? '';
      saveError = storageMessage(error);
    }
    if (session === target) {
      updateQuestionSave();
      if (saveState === 'saved') scheduleAutoNext();
    }
  }

  /* ── 鍵盤操作 ─────────────────────────────────────────── */

  /**
   * 快捷鍵只在作答畫面生效，而且焦點在按鈕或連結上時一律讓路。
   *
   * 少了這兩道守衛，Enter 會被無條件攔截並 preventDefault，
   * 結果畫面上「再玩一局」「回首頁」按了沒反應——純鍵盤使用者會卡在那一頁出不來。
   */
  const INTERACTIVE = 'button, a[href], input, select, textarea, summary, [contenteditable]';
  const TEXT_ENTRY = 'input, select, textarea, [contenteditable]';

  document.addEventListener('keydown', (event) => {
    /* 手機在回報欄位叫出的虛擬鍵盤不算實體鍵盤，不能因此放出數字快捷鍵提示 */
    if (!event.target.closest?.(TEXT_ENTRY)) noticeKeyboard(event);
    if (phase !== 'playing' || !session) return;
    if (['saving', 'failed'].includes(saveState)) return;
    if (event.target.closest?.(INTERACTIVE)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    const q = session.questions[session.cursor];
    if (!q) return;

    const answered = isAnswered(q);
    const digit = event.key >= '1' && event.key <= '9' ? Number(event.key) - 1 : -1;

    if (q.kind === 'cloze') {
      /**
       * 數字選候選詞，選完自動落進第一個空格——
       * 鍵盤使用者沒有「點空格」這個動作，要求他先選格子等於卡死。
       */
      if (!answered && digit >= 0 && digit < q.bank.length) {
        const state = draftFor(q, session.cursor);
        if (state.assign.includes(digit)) return;
        const target = state.blank !== null ? state.blank : state.assign.indexOf(null);
        if (target === -1) return;
        event.preventDefault();
        place(state, target, digit);
        renderQuestion();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (answered) next();
        else submitCloze();
      } else if (event.key === 'Backspace') {
        /**
         * 退格清掉「最後填的」那一格——照放置順序，不是照位置。
         *
         * 不能用「陣列裡索引最大的非空格」：先填第 3 格再填第 1 格時，
         * 那樣會清掉第 3 格（最早填、而且可能是填對的那格），
         * 使用者剛放好的第 1 格反而動不到。純鍵盤使用者沒有點空格可以繞過。
         */
        const state = draftFor(q, session.cursor);
        const last = state.order.length ? state.order[state.order.length - 1] : -1;
        if (answered || last === -1) return;
        event.preventDefault();
        clearBlank(state, last);
        renderQuestion();
      }
      return;
    }

    if (digit >= 0 && digit < 4 && digit < q.options.length) {
      event.preventDefault();
      choose(digit);
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (answered) {
        event.preventDefault();
        next();
      }
    }
  });

  /**
   * 語音降級與朗讀委派由這裡負責，與其他四支 view 一致。
   * 頁面只需要呼叫 renderNav() 與 initQuizPage()，不必自己補呼叫。
   */
  applySpeechFallback(lang, noticeHost);
  bindSpeakButtons(mount, lang);

  const syncExternalPrefs = () => {
    if (internalPrefWrite || phase !== 'setup') return;
    renderSetup();
  };
  window.addEventListener(PREFS_CHANGED_EVENT, syncExternalPrefs);
  window.addEventListener(PREFS_IMPORTED_EVENT, syncExternalPrefs);

  /**
   * 學習紀錄就緒後才畫設定畫面：範圍膠囊要用到逐題紀錄，未就緒時不能畫出假的 0。
   * 儲存無法使用時可選擇先練習，但結果頁會明說這次不保存。
   */
  awaitLearningStore(mount, async (ready) => {
    store = ready;
    quizService = createQuizService({ store, lang });
    await refreshProgress();
    await loadSource();
  }, { onSkip: () => { offline = true; loadSource(); } });
}
