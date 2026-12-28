/**
 * 角落迷你學習小工具頁面邏輯：
 * - 桌寵待機態（~116×116）＋ 閒置閃卡自動輪播 ＋ 移開淡化
 * - 迷你學習態（~280×356）：50 音分組閱讀與四選一 ＋ 達標一鍵解鎖下一行 ＋ N5 單字／待複習無縫切換
 * - 與 Windows Tauri 桌寵外殼串接：縮放三段大小、拖曳、貼齊四角、置頂、全域快捷鍵、開機自啟、檢查與安裝更新
 */

import { kana as KANA_DATA } from '../data/ja/kana.js';
import { loadWords } from '../data/catalog.js';
import {
  WIDGET_KANA_GROUPS,
  WIDGET_CYCLE_OPTIONS,
  WIDGET_WORD_LEVELS,
  WIDGET_WORD_LEVEL_LABELS,
  DEFAULT_WIDGET_SHORTCUT,
  buildWidgetKanaEntries,
  filterWidgetKana,
  normalizeWidgetState,
  recordWidgetAnswer,
  computeGroupStats,
  nextLockedGroup,
  unlockNextGroup,
  toggleGroupUnlock,
  toggleWordLevel,
  pickWeightedItem,
  buildKanaQuestion,
  buildWidgetWordPool,
  buildWordQuestion,
  formatShortcutFromKeyEvent,
} from '../core/widget-kana.js';
import { speak, isSupported as speechSupported } from './speech.js';
import { getLearningStore, newOperationId } from './platform/learning-store.js';
import { cloudMode } from '../core/cloud-origin.js';
import { CLOUD_CONFIG } from '../config/cloud.js';
import {
  getDesktopState,
  setDesktopMode,
  snapDesktopCorner,
  setDesktopAlwaysOnTop,
  hideDesktopWindow,
  startDesktopDrag,
  startDesktopResize,
  openDesktopAuthUrl,
  setDesktopShortcut,
  setDesktopAutostart,
  checkDesktopUpdate,
  installDesktopUpdate,
  openDesktopReleasePage,
  onDesktopEvent,
} from './widget-bridge.js';

const STORAGE_KEY = 'lang-learn.widget.v1';

const SCRIPT_LABELS = { hiragana: '平假名', katakana: '片假名', mixed: '平＋片' };
const QUIZ_MODE_LABELS = {
  'glyph-to-romaji': '看字選音',
  'romaji-to-glyph': '看音選字',
  'audio-to-glyph': '聽音選字',
};

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function loadState() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
    return normalizeWidgetState(raw);
  } catch {
    return normalizeWidgetState(null);
  }
}

function saveState(state) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* 儲存受限時維持本頁記憶體運作 */
  }
}

export async function mountWidget(root) {
  if (!root) return;

  const allKanaEntries = buildWidgetKanaEntries(KANA_DATA);
  let state = loadState();
  let desktop = await getDesktopState();
  const levelWordCache = new Map();
  let wordPool = [];
  let dueWordIds = [];
  let favoriteWordIds = [];
  let wordsLoading = false;
  let metaLoaded = false;

  let readIndex = 0;
  let currentQuestion = null;
  let answered = null;
  let autoNextTimer = null;
  let cycleTimer = null;
  let isHovering = false;
  let settingsOpen = false;
  let recordingShortcut = false;
  let shortcutMsg = '';
  let settingMsg = '';
  let suppressDragClick = false;
  let miniHealTimer = null;
  let lastMiniHealAt = 0;
  const isCloudOrigin = cloudMode(window.location.origin, CLOUD_CONFIG) === 'cloud';
  let cloudAccount = null;
  let cloudSyncStatus = isCloudOrigin ? 'checking' : 'local';
  let cloudSyncText = isCloudOrigin ? '正在確認雲端帳號…' : '本機離線模式';
  let cloudActions = [];
  let cloudNote = '';
  let cloudRunner = null;
  let cloudApiRef = null;
  let authPollTimer = null;
  let authPolling = false;
  let updateInfo = {
    status: 'idle',
    message: desktop.desktop
      ? `目前版本 v${desktop.version}，點擊檢查 GitHub Releases 最新版。`
      : '目前為瀏覽器預覽版；重新整理頁面即為最新內容。',
    version: '',
    releaseUrl: desktop.releaseUrl,
  };

  function stopAuthPolling() {
    if (authPollTimer) {
      window.clearInterval(authPollTimer);
      authPollTimer = null;
    }
    authPolling = false;
  }

  async function reloadWordsIfNeeded() {
    metaLoaded = false;
    if (state.content !== 'words') return;
    await ensureWordsLoaded({ forceMeta: true });
    render();
  }

  async function initCloudAccount() {
    if (!isCloudOrigin) return;
    try {
      const [
        { createCloudApi },
        { createCloudBaseline },
        { createCloudSyncRunner },
        { presentSyncState },
      ] = await Promise.all([
        import('./platform/cloud-api.js'),
        import('./platform/cloud-baseline.js'),
        import('./platform/cloud-sync-runner.js'),
        import('./cloud-view.js'),
      ]);
      cloudApiRef = createCloudApi();
      const account = await cloudApiRef.me();
      cloudAccount = account || null;
      if (cloudRunner) {
        try { cloudRunner.stop(); } catch { /* 略過 */ }
        cloudRunner = null;
      }
      if (!cloudAccount) {
        cloudSyncStatus = 'signed-out';
        cloudSyncText = '尚未登入（目前進度只存在本機）';
        cloudActions = [];
        render();
        return;
      }
      const learningStore = getLearningStore();
      const baseline = createCloudBaseline();
      cloudRunner = createCloudSyncRunner({
        api: cloudApiRef,
        store: learningStore,
        baseline,
        accountId: cloudAccount.accountId,
        exportBackup: async () => {
          const { portablePrefs } = await import('./learning-backup-view.js');
          return learningStore.exportBackup({ prefs: portablePrefs() });
        },
      });
      cloudRunner.subscribe((st) => {
        const presented = presentSyncState(st);
        cloudSyncStatus = st.status;
        cloudSyncText = presented.text || '已連線';
        cloudActions = presented.actions || [];
        render();
      });
      void cloudRunner.start();
    } catch {
      cloudSyncStatus = 'error';
      cloudSyncText = '暫時無法確認雲端狀態（本機學習不受影響）';
      cloudActions = [];
      render();
    }
  }

  async function applyCloudSnapshotInWidget() {
    if (!cloudRunner) return;
    cloudNote = '正在下載並套用雲端紀錄…';
    render();
    try {
      const [{ createRestoreController }, { loadPrefs, savePrefs, migratePrefs, PREFS_IMPORTED_EVENT }, { PORTABLE_STORES, REMINDER_KEY }] = await Promise.all([
        import('../core/restore-controller.js'),
        import('./prefs.js'),
        import('../core/learning-snapshot.js'),
      ]);
      const learningStore = getLearningStore();
      const { text, revision: cloudRevision } = await cloudRunner.downloadCloud();
      const controller = createRestoreController({
        readCurrent: async () => {
          const { meta, rows } = await learningStore.read([...PORTABLE_STORES]);
          return {
            meta,
            data: {
              schemaVersion: 2,
              timeZone: meta.timeZone,
              stats: { schemaVersion: 1, byScope: rows.stats },
              progress: { schemaVersion: 1, items: rows.progress },
              learning: {
                itemStates: rows.itemStates,
                reviewEvents: rows.reviewEvents,
                dailyPlans: rows.dailyPlans,
                studySessions: rows.studySessions,
                dailyLedger: rows.dailyLedger,
                studyCalendar: rows.studyCalendar,
                achievementUnlocks: rows.achievementUnlocks,
              },
              books: rows.books,
              notes: rows.notes,
              intents: rows.intents,
              reminders: rows.reminders[REMINDER_KEY] ?? null,
              prefs: loadPrefs(),
            },
          };
        },
        commitLearning: async (prepared) => {
          const fresh = await learningStore.ready();
          const committed = await learningStore.repository.restoreLearning({
            operationId: newOperationId('widget-cloud', Date.now()),
            epoch: fresh.dataEpoch,
            expectedRevision: fresh.revision,
            payload: prepared,
          }, { reason: 'google' });
          return committed;
        },
        savePreferences: (prefs) => {
          const ok = savePrefs(migratePrefs(prefs));
          if (ok) window.dispatchEvent(new Event(PREFS_IMPORTED_EVENT));
          return ok;
        },
      });
      await controller.preview(text);
      const result = await controller.confirm({ learning: true, preferences: true });
      if (result.learningSaved) {
        learningStore.notifyRestored(result.committed);
        await cloudRunner.recordCloudApplied({
          revision: result.committed.revision,
          dataEpoch: result.committed.dataEpoch,
          cloudRevision,
        });
      }
      cloudNote = '✓ 已套用雲端學習紀錄與待複習題庫。';
      await reloadWordsIfNeeded();
    } catch (err) {
      try { await cloudRunner.cancelCloudApply(); } catch { /* 略過 */ }
      cloudNote = `套用雲端紀錄失敗：${err?.message || '請稍後再試'}`;
      render();
    }
  }

  async function startDesktopFastLogin() {
    if (!isCloudOrigin) return;
    if (!desktop.desktop) {
      const { cloudLoginHref } = await import('./cloud-view.js');
      window.location.href = cloudLoginHref(window.location);
      return;
    }
    stopAuthPolling();
    cloudNote = '正在開啟系統瀏覽器進行快速登入…';
    authPolling = true;
    render();
    try {
      const res = await fetch('/api/auth/desktop/init', { method: 'POST', credentials: 'same-origin' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.loginUrl || !data?.pollToken) {
        throw new Error(data?.message || '無法發起快速登入');
      }
      await openDesktopAuthUrl(data.loginUrl);
      cloudNote = '已開啟系統瀏覽器，請在瀏覽器中點「確認登入桌寵」…';
      render();
      const pollToken = data.pollToken;
      const deadline = Date.now() + (Number(data.expiresIn) || 300) * 1000;
      authPollTimer = window.setInterval(async () => {
        if (!authPolling) return;
        if (Date.now() > deadline) {
          stopAuthPolling();
          cloudNote = '快速登入已逾時（5 分鐘），請再試一次。';
          render();
          return;
        }
        try {
          const r = await fetch('/api/auth/desktop/claim', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ pollToken }),
          });
          const claim = await r.json().catch(() => null);
          if (claim?.status === 'authenticated') {
            stopAuthPolling();
            cloudNote = `✓ 已成功登入 ${claim.email}，正在同步雲端題庫…`;
            render();
            await initCloudAccount();
            await reloadWordsIfNeeded();
          } else if (claim?.status === 'expired' || r.status === 403) {
            stopAuthPolling();
            cloudNote = r.status === 403
              ? '此 Google 帳號尚未加入白名單，請先聯絡管理員開通。'
              : '登入連結已過期，請重新點擊登入。';
            render();
          }
        } catch {
          /* 短暫網路波動時繼續下一次輪詢 */
        }
      }, 1500);
    } catch (err) {
      stopAuthPolling();
      cloudNote = `快速登入失敗：${err?.message || err}`;
      render();
    }
  }

  function recordWidgetAnswerToMainStore(q, correct) {
    if (!q?.item) return;
    const sourceId = q.kind === 'words' ? q.item.id : q.item.baseId;
    if (!sourceId) return;
    const store = getLearningStore();
    void store.recordQuizSession({
      lang: 'ja',
      source: q.kind === 'words' ? 'words' : 'kana',
      session: { questions: [{ sourceId, ok: Boolean(correct) }] },
      summary: { total: 1, correct: correct ? 1 : 0 },
      operationId: newOperationId('widget'),
    }).catch(() => {
      /* 本機資料庫未就緒或受限時不干擾作答流程 */
    });
  }

  if (desktop.desktop) {
    document.documentElement.classList.add('is-desktop-widget');
    document.body.classList.add('is-desktop');
    if (desktop.mode === 'pet' || desktop.mode === 'mini') {
      state = normalizeWidgetState({ ...state, viewMode: desktop.mode });
    }
  }

  async function loadWordLevelCached(level) {
    if (levelWordCache.has(level)) return levelWordCache.get(level);
    const rows = await loadWords('ja', { level });
    levelWordCache.set(level, rows);
    return rows;
  }

  /**
   * 讀取本機 IndexedDB 的今日待複習與收藏單字 ID，並按需載入勾選的 N5–N1 級別。
   * 切到「待複習」或「收藏」篩選時自動補齊全部 5 級，確保跨級別的待複習與收藏詞都能出現。
   */
  async function ensureWordsLoaded({ forceMeta = false } = {}) {
    wordsLoading = true;
    try {
      if (!metaLoaded || forceMeta) {
        const meta = await loadLearningWordMeta();
        dueWordIds = meta.dueIds;
        favoriteWordIds = meta.favIds;
        metaLoaded = true;
      }
      const needAllLevels = (state.wordFilter === 'due' && dueWordIds.length > 0)
        || (state.wordFilter === 'fav' && favoriteWordIds.length > 0);
      const targetLevels = needAllLevels ? [...WIDGET_WORD_LEVELS] : state.wordLevels;
      const chunks = await Promise.all(targetLevels.map((lv) => loadWordLevelCached(lv)));
      const combined = chunks.flat();
      wordPool = buildWidgetWordPool(combined, dueWordIds, {
        favoriteIds: favoriteWordIds,
        filter: state.wordFilter,
      });
    } catch {
      wordPool = [];
    } finally {
      wordsLoading = false;
    }
  }

  async function loadLearningWordMeta() {
    try {
      const store = getLearningStore();
      await store.ready();
      const snap = await store.querySnapshot({ stores: ['itemStates', 'books'] });
      const now = Date.now();
      const dueIds = [];
      for (const row of Object.values(snap?.itemStates || {})) {
        if (row?.lang === 'ja' && typeof row.itemId === 'string' && row.itemId.startsWith('ja-w-') && Number(row.dueAt) <= now) {
          dueIds.push(row.itemId);
        }
      }
      const favSet = new Set();
      for (const book of Object.values(snap?.books || {})) {
        if (!Array.isArray(book?.wordIds)) continue;
        for (const id of book.wordIds) {
          if (typeof id === 'string' && id.startsWith('ja-w-')) favSet.add(id);
        }
      }
      return { dueIds, favIds: [...favSet] };
    } catch {
      return { dueIds: [], favIds: [] };
    }
  }

  function activePool() {
    if (state.content === 'words') return wordPool;
    return filterWidgetKana(allKanaEntries, {
      unlockedGroups: state.unlockedGroups,
      script: state.script,
    });
  }

  function currentReadItem() {
    const pool = activePool();
    if (!pool.length) return null;
    readIndex = ((readIndex % pool.length) + pool.length) % pool.length;
    return pool[readIndex];
  }

  function say(text) {
    if (state.muted || !text) return;
    try {
      speak(text, 'ja');
    } catch {
      /* 無語音環境靜默降級 */
    }
  }

  function clearTimers() {
    if (autoNextTimer) {
      window.clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
  }

  function nextQuestion({ speakAudio = true } = {}) {
    clearTimers();
    answered = null;
    const pool = activePool();
    if (!pool.length) {
      currentQuestion = null;
      return;
    }
    const excludeId = currentQuestion?.item?.id ?? null;
    const item = pickWeightedItem(pool, state.progress, { excludeId });
    currentQuestion = state.content === 'words'
      ? buildWordQuestion(pool, item)
      : buildKanaQuestion(pool, item, { mode: state.quizMode });
    if (speakAudio && currentQuestion && (currentQuestion.mode === 'audio-to-glyph' || state.content === 'words')) {
      say(currentQuestion.speakText);
    }
  }

  function restartCycleTimer() {
    if (cycleTimer) {
      window.clearInterval(cycleTimer);
      cycleTimer = null;
    }
    if (state.viewMode !== 'pet' || !state.cycleSeconds) return;
    cycleTimer = window.setInterval(() => {
      if (isHovering || settingsOpen || document.hidden) return;
      const pool = activePool();
      if (pool.length <= 1) return;
      readIndex = (readIndex + 1) % pool.length;
      render();
    }, state.cycleSeconds * 1000);
  }

  function updateState(patch, { rebuildQuestion = false } = {}) {
    state = normalizeWidgetState({ ...state, ...patch });
    saveState(state);
    if (rebuildQuestion) nextQuestion({ speakAudio: false });
    restartCycleTimer();
    render();
  }

  async function switchViewMode(mode) {
    if (mode === 'full') {
      if (desktop.desktop) {
        try {
          await setDesktopMode('full');
        } catch (err) {
          settingMsg = `切換完整網站失敗：${err?.message || err}`;
          render();
          return;
        }
      }
      window.location.href = './index.html';
      return;
    }
    settingsOpen = false;
    recordingShortcut = false;
    state = normalizeWidgetState({ ...state, viewMode: mode });
    saveState(state);
    if (desktop.desktop) {
      try {
        await setDesktopMode(mode);
      } catch (err) {
        settingMsg = `視窗縮放未生效：${err?.message || err}`;
      }
    }
    restartCycleTimer();
    render();
  }

  function computeUnlockRecommendation() {
    if (state.content !== 'kana') return null;
    const next = nextLockedGroup(state.unlockedGroups);
    if (!next) return null;
    const latestUnlockedKey = state.unlockedGroups[state.unlockedGroups.length - 1];
    const stats = computeGroupStats(latestUnlockedKey, allKanaEntries, state.progress, state.script);
    if (!stats.readyToUnlockNext) return null;
    const latestGroup = WIDGET_KANA_GROUPS.find((g) => g.key === latestUnlockedKey);
    return { latestLabel: latestGroup?.label || latestUnlockedKey, next, stats };
  }

  function renderResizeHandles() {
    if (!desktop.desktop) return '';
    return ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se']
      .map((dir) => `<div class="w-resize w-resize-${dir}" data-resize="${dir}" aria-hidden="true"></div>`)
      .join('');
  }

  function renderPetView() {
    const item = currentReadItem();
    const isWord = state.content === 'words';
    const glyph = isWord ? (item?.target || '單字') : (item?.glyph || 'あ');
    const reading = isWord
      ? (item?.reading && item.reading !== item.target ? item.reading : '')
      : (item?.pairGlyph ? `${item.pairGlyph} · ${item.romaji}` : (item?.romaji || 'a'));
    const sub = isWord ? (item?.zh || '載入中…') : '';
    const badge = isWord
      ? (item?.isDue ? '待複習' : (item?.levelLabel || 'N5'))
      : (state.muted ? '靜音' : '50音');
    return `
      <div class="w-pet" data-drag-handle>
        ${renderResizeHandles()}
        <span class="w-pet-badge">${esc(badge)}</span>
        <button type="button" class="w-pet-expand" data-action="to-mini" title="展開學習與設定" aria-label="展開學習與設定">⤢</button>
        <div class="w-pet-glyph${isWord ? ' is-word' : ''}">${esc(glyph)}</div>
        ${reading ? `<div class="w-pet-reading">${esc(reading)}</div>` : ''}
        ${sub ? `<div class="w-pet-sub">${esc(sub)}</div>` : ''}
        <div class="w-pet-actions">
          <button type="button" class="w-pet-mini-btn" data-action="speak-current" title="發音" aria-label="發音">${state.muted ? '🔇' : '🔊'}</button>
          <button type="button" class="w-pet-mini-btn" data-action="pet-next" title="下一個" aria-label="下一個">→</button>
        </div>
      </div>`;
  }

  function renderGroupBar() {
    if (state.content === 'words') {
      const selectedSet = new Set(state.wordLevels);
      return `<div class="w-groups" aria-label="單字級別與篩選">
        <button type="button" class="w-gchip${state.wordFilter === 'due' ? ' is-on' : ''}" data-word-filter="due" title="只練今日待複習單字">待複習${dueWordIds.length > 0 ? ` ${dueWordIds.length}` : ''}</button>
        <button type="button" class="w-gchip${state.wordFilter === 'fav' ? ' is-on' : ''}" data-word-filter="fav" title="只練收藏與單字簿詞彙">★收藏${favoriteWordIds.length > 0 ? ` ${favoriteWordIds.length}` : ''}</button>
        ${WIDGET_WORD_LEVELS.map((lv) => {
          const on = state.wordFilter === 'all' && selectedSet.has(lv);
          return `<button type="button" class="w-gchip${on ? ' is-on' : ''}" data-word-level="${lv}" title="切換 ${WIDGET_WORD_LEVEL_LABELS[lv]} 單字">${WIDGET_WORD_LEVEL_LABELS[lv]}</button>`;
        }).join('')}
      </div>`;
    }
    const unlockedSet = new Set(state.unlockedGroups);
    return `<div class="w-groups" aria-label="50 音分組">
      ${WIDGET_KANA_GROUPS.map((g) => {
        const on = unlockedSet.has(g.key);
        const st = on ? computeGroupStats(g.key, allKanaEntries, state.progress, state.script) : null;
        const done = Boolean(st?.readyToUnlockNext);
        const cls = `w-gchip${on ? ' is-on' : ' is-locked'}${done ? ' is-done' : ''}`;
        const mark = done ? '✓' : on ? '' : '🔒';
        return `<button type="button" class="${cls}" data-toggle-group="${g.key}" title="${esc(g.hint)}">${mark}${esc(g.short)}</button>`;
      }).join('')}
    </div>`;
  }

  function renderUnlockBanner() {
    const rec = computeUnlockRecommendation();
    if (!rec) return '';
    return `<div class="w-unlock-banner" role="status">
      <span>🎉 ${esc(rec.latestLabel)}達標 (${rec.stats.accuracy}%)</span>
      <button type="button" data-action="unlock-next">解鎖${esc(rec.next.short)}</button>
    </div>`;
  }

  function renderEmptyWordState() {
    if (wordsLoading) {
      return `<div class="w-read-card"><div class="w-pair-line">正在載入單字題庫…</div></div>`;
    }
    const msg = state.wordFilter === 'due'
      ? '目前沒有今日待複習單字'
      : state.wordFilter === 'fav'
        ? '目前尚未收藏任何日文單字'
        : '目前沒有符合條件的單字';
    return `<div class="w-read-card">
      <div class="w-pair-line">${esc(msg)}</div>
      <button type="button" class="w-action-btn primary" data-action="word-reset-filter">切回已選級別單字</button>
    </div>`;
  }

  function renderReadTab() {
    const pool = activePool();
    const item = currentReadItem();
    if (!item) {
      return state.content === 'words'
        ? renderEmptyWordState()
        : `<div class="w-read-card"><div class="w-pair-line">正在載入題庫…</div></div>`;
    }
    const isWord = state.content === 'words';
    const counter = `${readIndex + 1} / ${pool.length}`;
    if (isWord) {
      const tag = item.isDue
        ? `<span class="w-due-tag">待複習 · ${esc(item.levelLabel)}</span>`
        : `${esc(item.levelLabel)} 單字${item.isFav ? ' ★' : ''}`;
      return `
        <div class="w-read-card">
          <div class="w-read-meta">
            <span>${tag}</span>
            <span>${counter}</span>
          </div>
          <div class="w-big-glyph is-word" data-action="speak-current" title="點擊發音">${esc(item.target)}</div>
          <div class="w-pair-line">
            <span>${esc(item.reading)}</span>
          </div>
          <div class="w-example" data-action="speak-current">
            <strong>${esc(item.zh)}</strong>
            ${item.romaji ? `<span>${esc(item.romaji)}</span>` : ''}
          </div>
        </div>
        <div class="w-read-nav">
          <button type="button" class="w-nav-btn" data-action="read-prev">← 上一個</button>
          <button type="button" class="w-nav-btn" data-action="speak-current">${state.muted ? '🔇 靜音' : '🔊 唸'}</button>
          <button type="button" class="w-nav-btn primary" data-action="read-next">下一個 →</button>
        </div>`;
    }
    const scriptTag = item.script === 'hiragana' ? '平假名' : '片假名';
    const pairTag = item.script === 'hiragana' ? '片' : '平';
    return `
      <div class="w-read-card">
        <div class="w-read-meta">
          <span>${esc(scriptTag)}${item.seionSource ? ` · ←${esc(item.seionSource)}` : ''}</span>
          <span>${counter}</span>
        </div>
        <div class="w-big-glyph" data-action="speak-current" title="點擊發音">${esc(item.glyph)}</div>
        <div class="w-pair-line">
          <span>${esc(item.romaji)}</span>
          <span class="w-pair-alt">${pairTag} ${esc(item.pairGlyph)}</span>
        </div>
        ${item.exampleWord ? `<button type="button" class="w-example" data-action="speak-example" title="唸例字">
          <strong>${esc(item.exampleWord)}</strong><span>${esc(item.exampleZh)}</span>
        </button>` : ''}
      </div>
      <div class="w-read-nav">
        <button type="button" class="w-nav-btn" data-action="read-prev">← 上一字</button>
        <button type="button" class="w-nav-btn" data-action="speak-current">${state.muted ? '🔇 靜音' : '🔊 唸'}</button>
        <button type="button" class="w-nav-btn primary" data-action="read-next">下一字 →</button>
      </div>`;
  }

  function renderQuizTab() {
    if (!currentQuestion) nextQuestion({ speakAudio: false });
    const q = currentQuestion;
    if (!q) {
      return state.content === 'words'
        ? renderEmptyWordState()
        : `<div class="w-read-card"><div class="w-pair-line">正在準備題目…</div></div>`;
    }
    const isWord = q.kind === 'words';
    const st = state.content === 'kana'
      ? computeGroupStats(state.unlockedGroups[state.unlockedGroups.length - 1], allKanaEntries, state.progress, state.script)
      : null;
    const progressHint = st
      ? `進度 ${st.practiced}/${st.total} · 正確率 ${st.accuracy}%`
      : (q.item.isDue ? `待複習 · ${q.item.levelLabel}` : `${q.item.levelLabel} 單字四選一`);
    const feedbackCls = answered ? (answered.correct ? 'w-feedback ok' : 'w-feedback bad') : '';
    const feedbackText = answered
      ? (answered.correct
        ? (isWord ? `✓ ${q.item.target} = ${q.item.zh}` : `✓ ${q.item.glyph}（${q.item.romaji}）· ${q.item.exampleWord} ${q.item.exampleZh}`)
        : `✗ 正解：${q.answerLabel}${isWord ? '' : `（${q.item.hiragana}/${q.item.katakana}）`}`)
      : '';
    const subReading = q.reading || (!answered && q.mode === 'audio-to-glyph' ? '點一下再聽一次' : '');

    return `
      <div class="w-quiz-head">
        <span>${esc(progressHint)}</span>
        ${!isWord ? `<button type="button" class="w-quiz-mode-btn" data-action="cycle-quiz-mode">${esc(QUIZ_MODE_LABELS[state.quizMode])}</button>` : ''}
      </div>
      <button type="button" class="w-quiz-prompt" data-action="speak-quiz" title="點擊聽發音">
        <span class="w-quiz-main${isWord ? ' is-word' : ''}">${esc(q.prompt)}</span>
        ${subReading ? `<span class="w-quiz-reading">${esc(subReading)}</span>` : ''}
      </button>
      <div class="w-choices">
        ${q.choices.map((c, idx) => {
          let cls = `w-choice${isWord ? ' is-word' : ''}`;
          if (answered) {
            if (c.correct) cls += ' is-ok';
            else if (answered.chosenId === c.id) cls += ' is-bad';
          }
          return `<button type="button" class="${cls}" data-choice-idx="${idx}" ${answered ? 'disabled' : ''}>${esc(c.label)}</button>`;
        }).join('')}
      </div>
      ${answered ? `<div class="${feedbackCls}" role="status" aria-live="polite">
        <span class="w-feedback-text">${esc(feedbackText)}</span>
        <button type="button" data-action="quiz-next">下一題 →</button>
      </div>` : ''}`;
  }

  function renderCloudGroup() {
    if (!isCloudOrigin) return '';
    const hasCloudPull = cloudActions.includes('cloud');
    const hasLocalPush = cloudActions.includes('local');
    return `
      <div class="w-set-group">
        <div class="w-set-title">Google 雲端帳號與進度同步</div>
        <div class="w-update-box">
          ${cloudAccount
            ? `<div class="w-cloud-email">${esc(cloudAccount.email)}</div>
               <div class="w-cloud-badge" data-widget-cloud-status>${esc(cloudSyncText)}</div>`
            : `<div data-widget-cloud-status>${esc(cloudSyncText)}</div>`}
          ${cloudNote ? `<div class="w-shortcut-hint" role="status">${esc(cloudNote)}</div>` : ''}
          <div class="w-update-actions">
            ${!cloudAccount && !authPolling
              ? `<button type="button" class="w-action-btn primary" data-action="desktop-fast-login">${desktop.desktop ? '用瀏覽器快速登入 Google' : '登入 Google 同步'}</button>`
              : ''}
            ${authPolling
              ? '<button type="button" class="w-action-btn" data-action="cancel-fast-login">取消登入</button>'
              : ''}
            ${cloudAccount
              ? '<button type="button" class="w-action-btn" data-action="cloud-sync-now">立即同步</button>'
              : ''}
            ${cloudAccount && hasCloudPull
              ? '<button type="button" class="w-action-btn primary" data-action="cloud-use-remote">套用雲端紀錄</button>'
              : ''}
            ${cloudAccount && hasLocalPush
              ? '<button type="button" class="w-action-btn" data-action="cloud-use-local">以本機更新雲端</button>'
              : ''}
          </div>
        </div>
      </div>`;
  }

  function renderSettingsDrawer() {
    const pct = Math.round(state.idleOpacity * 100);
    return `
      <section class="w-drawer" ${settingsOpen ? '' : 'hidden'} aria-label="桌寵設定">
        <div class="w-drawer-head" data-drag-handle title="拖曳可移動視窗">
          <h2>簡易模式與更新設定</h2>
          <button type="button" class="w-icon-btn" data-action="close-settings" aria-label="關閉設定">✕</button>
        </div>

        ${renderCloudGroup()}

        <div class="w-set-group">
          <div class="w-set-title">視窗角落與大小</div>
          <div class="w-corners">
            <button type="button" data-snap="tl">↖ 左上</button>
            <button type="button" data-snap="tr">↗ 右上</button>
            <button type="button" data-snap="bl">↙ 左下</button>
            <button type="button" data-snap="br">↘ 右下</button>
          </div>
          <div class="w-row">
            <button type="button" class="w-action-btn" data-action="to-pet">簡易模式</button>
            <button type="button" class="w-action-btn" data-action="to-full">展開完整站</button>
            ${desktop.desktop ? '<button type="button" class="w-action-btn" data-action="hide-window">隱藏</button>' : ''}
          </div>
          ${settingMsg ? `<div class="w-shortcut-hint" role="status">${esc(settingMsg)}</div>` : ''}
        </div>

        <div class="w-set-group">
          <div class="w-set-title">簡易模式顯示與輪播</div>
          <label class="w-row">
            <span>移開自動淡化</span>
            <input type="checkbox" data-setting="fadeOnLeave" ${state.fadeOnLeave ? 'checked' : ''}>
          </label>
          <label class="w-row">
            <span data-opacity-label>待機透明度 ${pct}%</span>
            <input type="range" min="0" max="100" step="5" value="${pct}" data-setting="idleOpacity">
          </label>
          <div class="w-setting-note" data-opacity-note>${pct === 0 ? '移開滑鼠時完全隱形（0%），滑鼠移回角落或按快捷鍵即刻顯示。' : '滑鼠移開時淡化為此透明度，移入立即恢復清晰。簡易模式可拉邊框放大。'}</div>
          <label class="w-row">
            <span>簡易模式自動輪播</span>
            <select data-setting="cycleSeconds">
              ${WIDGET_CYCLE_OPTIONS.map((sec) => `<option value="${sec}" ${state.cycleSeconds === sec ? 'selected' : ''}>${sec === 0 ? '關閉' : `每 ${sec} 秒`}</option>`).join('')}
            </select>
          </label>
          <label class="w-row">
            <span>答對自動切下一題</span>
            <input type="checkbox" data-setting="autoAdvance" ${state.autoAdvance ? 'checked' : ''}>
          </label>
        </div>

        <div class="w-set-group">
          <div class="w-set-title">Windows 桌寵系統功能</div>
          <div class="w-row">
            <span>隱藏／顯示快捷鍵</span>
            <div class="w-shortcut-ctrl">
              <button type="button" class="w-shortcut-btn${recordingShortcut ? ' is-recording' : ''}" data-action="record-shortcut" aria-pressed="${recordingShortcut}" title="點擊後按下想要的組合鍵（Esc 取消）">${recordingShortcut ? '請按組合鍵…' : esc(desktop.shortcut)}</button>
              ${desktop.shortcut !== DEFAULT_WIDGET_SHORTCUT ? '<button type="button" class="w-shortcut-reset" data-action="reset-shortcut" title="恢復預設 Alt+Q">重設</button>' : ''}
            </div>
          </div>
          ${shortcutMsg ? `<div class="w-shortcut-hint" role="status">${esc(shortcutMsg)}</div>` : ''}
          <label class="w-row">
            <span>永遠置頂</span>
            <input type="checkbox" data-setting="alwaysOnTop" ${desktop.alwaysOnTop ? 'checked' : ''} ${desktop.desktop ? '' : 'disabled'}>
          </label>
          <label class="w-row">
            <span>開機自動啟動</span>
            <input type="checkbox" data-setting="autostart" ${desktop.autostart ? 'checked' : ''} ${desktop.desktop ? '' : 'disabled'}>
          </label>
        </div>

        <div class="w-set-group">
          <div class="w-set-title">檢查更新（全版本相容）</div>
          <div class="w-update-box">
            <div data-update-msg>${esc(updateInfo.message)}</div>
            <div class="w-update-actions">
              <button type="button" class="w-action-btn" data-action="check-update" ${updateInfo.status === 'checking' || updateInfo.status === 'installing' ? 'disabled' : ''}>檢查更新</button>
              ${updateInfo.status === 'available' ? `<button type="button" class="w-action-btn primary" data-action="install-update">立即更新 v${esc(updateInfo.version)}</button>` : ''}
              <button type="button" class="w-action-btn" data-action="open-releases">手動下載頁</button>
            </div>
          </div>
        </div>
      </section>`;
  }

  function renderMiniView() {
    const nextScript = state.script === 'hiragana' ? '平假名' : state.script === 'katakana' ? '片假名' : '平＋片';
    return `
      <header class="w-topbar" data-drag-handle title="拖曳可移動視窗">
        <div class="w-brand">
          <div class="w-seg" role="group" aria-label="學習內容">
            <button type="button" data-content="kana" aria-pressed="${state.content === 'kana'}">50音</button>
            <button type="button" data-content="words" aria-pressed="${state.content === 'words'}">單字</button>
          </div>
        </div>
        <div class="w-tools">
          <button type="button" class="w-icon-btn${state.muted ? ' is-muted' : ''}" data-action="toggle-mute" title="${state.muted ? '解除靜音' : '靜音'}" aria-label="靜音開關">${state.muted ? '🔇' : '🔊'}</button>
          ${desktop.desktop ? `<button type="button" class="w-icon-btn" data-action="toggle-pin" aria-pressed="${desktop.alwaysOnTop}" title="永遠置頂" aria-label="永遠置頂">📌</button>` : ''}
          <button type="button" class="w-icon-btn" data-action="to-pet" title="切換簡易模式（可拉大小）" aria-label="切換簡易模式">▾</button>
          <button type="button" class="w-icon-btn" data-action="to-full" title="展開完整網站" aria-label="展開完整網站">↗</button>
          <button type="button" class="w-icon-btn" data-action="open-settings" title="設定與檢查更新" aria-label="設定與檢查更新">⚙</button>
        </div>
      </header>

      <div class="w-subbar" data-drag-handle title="拖曳空白處可移動視窗">
        <div class="w-tabs" role="tablist">
          <button type="button" class="w-tab" role="tab" data-tab="read" aria-selected="${state.tab === 'read'}">閱讀卡</button>
          <button type="button" class="w-tab" role="tab" data-tab="quiz" aria-selected="${state.tab === 'quiz'}">選擇題</button>
        </div>
        ${state.content === 'kana'
          ? `<button type="button" class="w-script-btn" data-action="cycle-script" title="切換平假名／片假名／混合">${esc(nextScript)}</button>`
          : `<span class="w-script-btn">${wordsLoading ? '載入中…' : `共 ${wordPool.length} 詞`}</span>`}
      </div>

      ${renderGroupBar()}
      ${renderUnlockBanner()}

      <div class="w-body">
        ${state.tab === 'read' ? renderReadTab() : renderQuizTab()}
      </div>
      ${renderSettingsDrawer()}`;
  }

  function render() {
    const prevDrawer = settingsOpen ? root.querySelector('.w-drawer') : null;
    const prevDrawerScroll = prevDrawer ? prevDrawer.scrollTop : 0;
    const wasAtDrawerBottom = Boolean(
      prevDrawer && prevDrawerScroll > 0 && prevDrawer.scrollTop + prevDrawer.clientHeight >= prevDrawer.scrollHeight - 4,
    );
    const prevBodyScroll = root.querySelector('.w-body')?.scrollTop || 0;
    const idleOpacity = state.fadeOnLeave ? state.idleOpacity : 1;
    const shellClass = `w-shell mode-${state.viewMode}${settingsOpen ? ' is-settings-open' : ''}${isHovering ? ' is-hovering' : ''}`;
    root.innerHTML = `
      <div class="w-web-bar">
        <h1 class="w-web-title">角落迷你學習模式（網頁預覽）</h1>
        <a href="./index.html">回日文教室 →</a>
      </div>
      <div class="${shellClass}" style="--w-idle-opacity:${idleOpacity}">
        ${state.viewMode === 'pet' ? renderPetView() : renderMiniView()}
      </div>`;
    if (settingsOpen && prevDrawerScroll > 0) {
      const drawer = root.querySelector('.w-drawer');
      if (drawer) drawer.scrollTop = wasAtDrawerBottom ? drawer.scrollHeight : prevDrawerScroll;
    }
    if (prevBodyScroll > 0) {
      const body = root.querySelector('.w-body');
      if (body) body.scrollTop = prevBodyScroll;
    }
  }

  /* ── 拖曳無邊框視窗與簡易模式八方向手動縮放（桌面外殼專用） ── */
  root.addEventListener('mousedown', (event) => {
    suppressDragClick = false;
    if (!desktop.desktop || event.button !== 0) return;
    const resizeEl = event.target.closest('[data-resize]');
    if (resizeEl && state.viewMode === 'pet') {
      event.preventDefault();
      suppressDragClick = true;
      void startDesktopResize(resizeEl.dataset.resize).catch(() => {});
      return;
    }
    if (event.target.closest('button, input, select, a, label')) return;
    if (!event.target.closest('[data-drag-handle]')) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
    };
    const onMove = (moveEvent) => {
      if ((moveEvent.buttons & 1) === 0) {
        cleanup();
        return;
      }
      if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) >= 4) {
        cleanup();
        suppressDragClick = true;
        void startDesktopDrag().catch(() => {});
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  });

  /* 桌面迷你模式若因系統拖曳／跨螢幕 DPI 意外被壓縮過小，自動還原回正常 288×366 尺寸 */
  if (desktop.desktop) {
    window.addEventListener('resize', () => {
      if (state.viewMode !== 'mini') return;
      if (window.innerWidth >= 240 && window.innerHeight >= 300) return;
      if (miniHealTimer) window.clearTimeout(miniHealTimer);
      miniHealTimer = window.setTimeout(() => {
        miniHealTimer = null;
        if (state.viewMode !== 'mini') return;
        if (window.innerWidth >= 240 && window.innerHeight >= 300) return;
        const now = Date.now();
        if (now - lastMiniHealAt < 600) return;
        lastMiniHealAt = now;
        void setDesktopMode('mini').catch(() => {});
      }, 150);
    });
  }

  /* 桌寵模式雙擊任意空白處立即展開回迷你學習與設定介面 */
  root.addEventListener('dblclick', (event) => {
    if (state.viewMode !== 'pet') return;
    if (event.target.closest('button, input, select, a')) return;
    if (event.target.closest('.w-pet')) {
      void switchViewMode('mini');
    }
  });

  function syncHoverClass(hover) {
    isHovering = hover;
    const shell = root.querySelector('.w-shell');
    if (shell) shell.classList.toggle('is-hovering', hover);
    if (!hover && !settingsOpen && !recordingShortcut) {
      const active = document.activeElement;
      if (active && root.contains(active) && typeof active.blur === 'function') {
        active.blur();
      }
    }
  }

  document.addEventListener('mouseenter', () => syncHoverClass(true));
  document.addEventListener('mouseleave', () => syncHoverClass(false));
  window.addEventListener('blur', () => syncHoverClass(false));

  /* ── 統一事件委派 ── */
  root.addEventListener('click', async (event) => {
    if (suppressDragClick) {
      suppressDragClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const target = event.target.closest('button, [data-action]');
    if (!target) return;

    const content = target.dataset.content;
    if (content && content !== state.content) {
      if (content === 'words') await ensureWordsLoaded();
      readIndex = 0;
      updateState({ content }, { rebuildQuestion: true });
      return;
    }

    const tab = target.dataset.tab;
    if (tab && tab !== state.tab) {
      updateState({ tab }, { rebuildQuestion: tab === 'quiz' });
      return;
    }

    const groupKey = target.dataset.toggleGroup;
    if (groupKey) {
      const nextGroups = toggleGroupUnlock(state.unlockedGroups, groupKey);
      readIndex = 0;
      updateState({ unlockedGroups: nextGroups }, { rebuildQuestion: true });
      return;
    }

    const wordLevel = target.dataset.wordLevel;
    if (wordLevel) {
      const lv = Number(wordLevel);
      const nextLevels = state.wordFilter !== 'all'
        ? [lv]
        : toggleWordLevel(state.wordLevels, lv);
      readIndex = 0;
      state = normalizeWidgetState({ ...state, wordLevels: nextLevels, wordFilter: 'all' });
      saveState(state);
      render();
      await ensureWordsLoaded();
      nextQuestion({ speakAudio: false });
      restartCycleTimer();
      render();
      return;
    }

    const wordFilter = target.dataset.wordFilter;
    if (wordFilter) {
      const nextFilter = state.wordFilter === wordFilter ? 'all' : wordFilter;
      readIndex = 0;
      state = normalizeWidgetState({ ...state, wordFilter: nextFilter });
      saveState(state);
      render();
      await ensureWordsLoaded({ forceMeta: true });
      nextQuestion({ speakAudio: false });
      restartCycleTimer();
      render();
      return;
    }

    const snap = target.dataset.snap;
    if (snap) {
      const cornerLabels = { tl: '左上角', tr: '右上角', bl: '左下角', br: '右下角' };
      if (!desktop.desktop) {
        settingMsg = `網頁預覽模式無法移動系統視窗；Windows 桌寵版會立即貼齊${cornerLabels[snap] || '指定角落'}。`;
        render();
        return;
      }
      try {
        await snapDesktopCorner(snap);
        settingMsg = `已貼齊螢幕${cornerLabels[snap] || '角落'}。`;
      } catch (err) {
        settingMsg = `移動視窗失敗：${err?.message || err}`;
      }
      render();
      return;
    }

    if (target.dataset.choiceIdx !== undefined && currentQuestion && !answered) {
      const choice = currentQuestion.choices[Number(target.dataset.choiceIdx)];
      if (!choice) return;
      answered = { chosenId: choice.id, correct: choice.correct };
      const nextProgress = recordWidgetAnswer(state.progress, currentQuestion.item.id, choice.correct);
      state = normalizeWidgetState({ ...state, progress: nextProgress });
      saveState(state);
      recordWidgetAnswerToMainStore(currentQuestion, choice.correct);
      say(currentQuestion.speakText);
      render();
      if (choice.correct && state.autoAdvance) {
        clearTimers();
        autoNextTimer = window.setTimeout(() => {
          nextQuestion();
          render();
        }, 780);
      }
      return;
    }

    const action = target.dataset.action;
    if (!action) return;

    if (action === 'to-pet') {
      await switchViewMode('pet');
    } else if (action === 'to-mini') {
      await switchViewMode('mini');
    } else if (action === 'to-full') {
      await switchViewMode('full');
    } else if (action === 'hide-window') {
      try {
        await hideDesktopWindow();
      } catch (err) {
        settingMsg = `隱藏視窗失敗：${err?.message || err}`;
        render();
      }
    } else if (action === 'toggle-mute') {
      updateState({ muted: !state.muted });
    } else if (action === 'toggle-pin') {
      const next = !desktop.alwaysOnTop;
      try {
        await setDesktopAlwaysOnTop(next);
        desktop = { ...desktop, alwaysOnTop: next };
      } catch (err) {
        settingMsg = `切換置頂失敗：${err?.message || err}`;
      }
      render();
    } else if (action === 'open-settings') {
      settingsOpen = true;
      recordingShortcut = false;
      settingMsg = '';
      render();
    } else if (action === 'close-settings') {
      settingsOpen = false;
      recordingShortcut = false;
      shortcutMsg = '';
      settingMsg = '';
      render();
    } else if (action === 'record-shortcut') {
      recordingShortcut = !recordingShortcut;
      shortcutMsg = recordingShortcut
        ? '請按下組合鍵或功能鍵（例：Ctrl+Shift+A、Alt+Z、F13），按 Esc 取消。'
        : '';
      render();
    } else if (action === 'reset-shortcut') {
      recordingShortcut = false;
      await applyShortcutChange(DEFAULT_WIDGET_SHORTCUT);
    } else if (action === 'cycle-script') {
      const order = ['hiragana', 'katakana', 'mixed'];
      const next = order[(order.indexOf(state.script) + 1) % order.length];
      readIndex = 0;
      updateState({ script: next }, { rebuildQuestion: true });
    } else if (action === 'cycle-quiz-mode') {
      const order = ['glyph-to-romaji', 'romaji-to-glyph', 'audio-to-glyph'];
      const next = order[(order.indexOf(state.quizMode) + 1) % order.length];
      updateState({ quizMode: next }, { rebuildQuestion: true });
    } else if (action === 'read-prev') {
      const pool = activePool();
      if (pool.length) readIndex = (readIndex - 1 + pool.length) % pool.length;
      render();
    } else if (action === 'read-next' || action === 'pet-next') {
      const pool = activePool();
      if (pool.length) readIndex = (readIndex + 1) % pool.length;
      render();
    } else if (action === 'speak-current') {
      const item = currentReadItem();
      if (item) say(state.content === 'words' ? (item.reading || item.target) : item.hiragana);
    } else if (action === 'speak-example') {
      const item = currentReadItem();
      if (item?.exampleWord) say(item.exampleWord);
    } else if (action === 'speak-quiz') {
      if (currentQuestion) say(currentQuestion.speakText);
    } else if (action === 'quiz-next') {
      nextQuestion();
      render();
    } else if (action === 'word-reset-filter') {
      readIndex = 0;
      state = normalizeWidgetState({ ...state, wordFilter: 'all' });
      saveState(state);
      await ensureWordsLoaded();
      nextQuestion({ speakAudio: false });
      render();
    } else if (action === 'unlock-next') {
      const nextGroups = unlockNextGroup(state.unlockedGroups);
      updateState({ unlockedGroups: nextGroups }, { rebuildQuestion: true });
    } else if (action === 'check-update') {
      updateInfo = { ...updateInfo, status: 'checking', message: '正在檢查最新版本…' };
      render();
      try {
        const res = await checkDesktopUpdate();
        if (!res || res.status === 'web') {
          updateInfo = {
            status: 'latest',
            version: '',
            message: res?.message || '目前為瀏覽器版，重新整理即為最新內容。',
            releaseUrl: res?.releaseUrl || desktop.releaseUrl,
          };
        } else if (res.available) {
          updateInfo = {
            status: 'available',
            version: res.version || '',
            message: `發現新版本 v${res.version}（目前 v${res.currentVersion}）${res.notes ? `：${res.notes}` : ''}`,
            releaseUrl: res.releaseUrl || desktop.releaseUrl,
          };
        } else if (res.error) {
          updateInfo = {
            status: 'error',
            version: '',
            message: `自動檢查未完成（${res.error}），可點下方「手動下載頁」覆蓋安裝，資料會完整保留。`,
            releaseUrl: res.releaseUrl || desktop.releaseUrl,
          };
        } else {
          updateInfo = {
            status: 'latest',
            version: '',
            message: `目前已是最新版本（v${res.currentVersion || desktop.version}）。`,
            releaseUrl: res.releaseUrl || desktop.releaseUrl,
          };
        }
      } catch (err) {
        updateInfo = {
          status: 'error',
          version: '',
          message: `檢查失敗：${err?.message || '網路無法連線'}；可改用「手動下載頁」覆蓋安裝。`,
          releaseUrl: desktop.releaseUrl,
        };
      }
      render();
    } else if (action === 'install-update') {
      updateInfo = { ...updateInfo, status: 'installing', message: '正在下載並驗證更新檔，完成後將自動重啟…' };
      render();
      try {
        await installDesktopUpdate();
      } catch (err) {
        updateInfo = {
          status: 'error',
          version: '',
          message: `自動安裝未完成（${err?.message || '安裝中斷'}），原有版本不受影響，請點「手動下載頁」覆蓋安裝。`,
          releaseUrl: desktop.releaseUrl,
        };
        render();
      }
    } else if (action === 'desktop-fast-login') {
      await startDesktopFastLogin();
    } else if (action === 'cancel-fast-login') {
      stopAuthPolling();
      cloudNote = '已取消快速登入。';
      render();
    } else if (action === 'cloud-sync-now') {
      cloudNote = '';
      if (cloudRunner) void cloudRunner.retry();
      else await initCloudAccount();
    } else if (action === 'cloud-use-remote') {
      await applyCloudSnapshotInWidget();
    } else if (action === 'cloud-use-local') {
      if (cloudRunner) {
        cloudNote = '正在以本機紀錄更新雲端…';
        render();
        await cloudRunner.resolveConflict('local');
        cloudNote = '✓ 已更新雲端紀錄。';
        render();
      }
    } else if (action === 'open-releases') {
      await openDesktopReleasePage();
    }
  });

  /* 透明度滑桿拖動時即時更新數值與預覽，避免重繪吃掉拖曳游標 */
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.dataset?.setting !== 'idleOpacity') return;
    const pct = Math.max(0, Math.min(100, Math.round(Number(el.value) || 0)));
    const nextFade = pct < 100 ? true : state.fadeOnLeave;
    state = normalizeWidgetState({ ...state, idleOpacity: pct / 100, fadeOnLeave: nextFade });
    const label = root.querySelector('[data-opacity-label]');
    if (label) label.textContent = `待機透明度 ${pct}%`;
    const note = root.querySelector('[data-opacity-note]');
    if (note) {
      note.textContent = pct === 0
        ? '移開滑鼠時完全隱形（0%），滑鼠移回角落或按快捷鍵即刻顯示。'
        : '滑鼠移開時淡化為此透明度，移入立即恢復清晰。';
    }
    const fadeBox = root.querySelector('[data-setting="fadeOnLeave"]');
    if (fadeBox && fadeBox.checked !== state.fadeOnLeave) fadeBox.checked = state.fadeOnLeave;
    const shell = root.querySelector('.w-shell');
    if (shell) shell.style.setProperty('--w-idle-opacity', String(state.fadeOnLeave ? state.idleOpacity : 1));
  });

  root.addEventListener('change', async (event) => {
    const el = event.target;
    const key = el.dataset?.setting;
    if (!key) return;
    if (key === 'fadeOnLeave') {
      updateState({ fadeOnLeave: el.checked });
    } else if (key === 'autoAdvance') {
      updateState({ autoAdvance: el.checked });
    } else if (key === 'idleOpacity') {
      const pct = Math.max(0, Math.min(100, Math.round(Number(el.value) || 0)));
      const nextFade = pct < 100 ? true : state.fadeOnLeave;
      state = normalizeWidgetState({ ...state, idleOpacity: pct / 100, fadeOnLeave: nextFade });
      saveState(state);
    } else if (key === 'cycleSeconds') {
      updateState({ cycleSeconds: Number(el.value) });
    } else if (key === 'alwaysOnTop') {
      try {
        await setDesktopAlwaysOnTop(el.checked);
        desktop = { ...desktop, alwaysOnTop: el.checked };
        settingMsg = el.checked ? '已開啟永遠置頂。' : '已關閉永遠置頂。';
      } catch (err) {
        el.checked = desktop.alwaysOnTop;
        settingMsg = `切換永遠置頂失敗：${err?.message || err}`;
      }
      render();
    } else if (key === 'autostart') {
      try {
        await setDesktopAutostart(el.checked);
        desktop = { ...desktop, autostart: el.checked };
        settingMsg = el.checked ? '已開啟開機自動啟動。' : '已關閉開機自動啟動。';
      } catch (err) {
        el.checked = desktop.autostart;
        settingMsg = `切換開機自啟失敗：${err?.message || err}`;
      }
      render();
    }
  });

  async function applyShortcutChange(shortcut) {
    if (!desktop.desktop) {
      desktop = { ...desktop, shortcut };
      shortcutMsg = `已測試錄製「${shortcut}」（Windows 桌寵版會註冊為系統全域快捷鍵）。`;
      render();
      return;
    }
    try {
      await setDesktopShortcut(shortcut);
      desktop = { ...desktop, shortcut };
      shortcutMsg = `已套用全域快捷鍵「${shortcut}」。`;
    } catch (err) {
      shortcutMsg = `快捷鍵註冊失敗：${err?.message || '可能已被其他軟體佔用'}，已維持「${desktop.shortcut}」。`;
    }
    render();
  }

  window.addEventListener('keydown', (event) => {
    if (!recordingShortcut || !settingsOpen) return;
    event.preventDefault();
    event.stopPropagation();
    const res = formatShortcutFromKeyEvent(event);
    if (res.pending) return;
    if (res.cancel) {
      recordingShortcut = false;
      shortcutMsg = '';
      render();
      return;
    }
    if (!res.ok) {
      shortcutMsg = res.reason;
      render();
      return;
    }
    recordingShortcut = false;
    void applyShortcutChange(res.shortcut);
  }, true);

  /* 接收來自系統匣選單的狀態切換事件 */
  onDesktopEvent((detail) => {
    if (detail.type === 'mode' && (detail.mode === 'pet' || detail.mode === 'mini')) {
      settingsOpen = false;
      state = normalizeWidgetState({ ...state, viewMode: detail.mode });
      saveState(state);
      restartCycleTimer();
      render();
    } else if (detail.type === 'pin') {
      desktop = { ...desktop, alwaysOnTop: Boolean(detail.enabled) };
      render();
    } else if (detail.type === 'open-update') {
      settingsOpen = true;
      if (state.viewMode === 'pet') {
        state = normalizeWidgetState({ ...state, viewMode: 'mini' });
        void setDesktopMode('mini');
      }
      render();
      root.querySelector('[data-action="check-update"]')?.click();
    }
  });

  if (state.content === 'words') {
    await ensureWordsLoaded();
  }
  restartCycleTimer();
  render();
  void initCloudAccount();
}
