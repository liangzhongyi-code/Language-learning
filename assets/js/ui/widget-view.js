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
  DEFAULT_WIDGET_SHORTCUT,
  buildWidgetKanaEntries,
  filterWidgetKana,
  normalizeWidgetState,
  recordWidgetAnswer,
  computeGroupStats,
  nextLockedGroup,
  unlockNextGroup,
  toggleGroupUnlock,
  pickWeightedItem,
  buildKanaQuestion,
  buildWidgetWordPool,
  buildWordQuestion,
  formatShortcutFromKeyEvent,
} from '../core/widget-kana.js';
import { speak, isSupported as speechSupported } from './speech.js';
import { getLearningStore } from './platform/learning-store.js';
import {
  isDesktopWidget,
  getDesktopState,
  setDesktopMode,
  snapDesktopCorner,
  setDesktopAlwaysOnTop,
  hideDesktopWindow,
  startDesktopDrag,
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
  let n5Words = [];
  let dueWordIds = [];
  let wordsLoaded = false;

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
  let updateInfo = {
    status: 'idle',
    message: desktop.desktop
      ? `目前版本 v${desktop.version}，點擊檢查 GitHub Releases 最新版。`
      : '目前為瀏覽器預覽版；重新整理頁面即為最新內容。',
    version: '',
    releaseUrl: desktop.releaseUrl,
  };

  if (desktop.desktop) {
    document.documentElement.classList.add('is-desktop-widget');
    document.body.classList.add('is-desktop');
    if (desktop.mode === 'pet' || desktop.mode === 'mini') {
      state = normalizeWidgetState({ ...state, viewMode: desktop.mode });
    }
  }

  /**
   * 讀取 N5 單字與本機 IndexedDB 的今日待複習 ID，無縫銜接 50 音之後的學習。
   */
  async function ensureWordsLoaded() {
    if (wordsLoaded) return;
    wordsLoaded = true;
    try {
      const [words, due] = await Promise.all([
        loadWords('ja', { level: 1 }),
        loadDueWordIds(),
      ]);
      dueWordIds = due;
      n5Words = buildWidgetWordPool(words, dueWordIds);
    } catch {
      n5Words = [];
    }
  }

  async function loadDueWordIds() {
    try {
      const store = getLearningStore();
      await store.ready();
      const snap = await store.querySnapshot({ stores: ['itemStates'] });
      const now = Date.now();
      const ids = [];
      for (const row of Object.values(snap?.itemStates || {})) {
        if (row?.lang === 'ja' && typeof row.itemId === 'string' && row.itemId.startsWith('ja-w-') && Number(row.dueAt) <= now) {
          ids.push(row.itemId);
        }
      }
      return ids;
    } catch {
      return [];
    }
  }

  function activePool() {
    if (state.content === 'words') return n5Words;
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
    if (state.muted || !text || !speechSupported()) return;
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

  function renderPetView() {
    const item = currentReadItem();
    const isWord = state.content === 'words';
    const glyph = isWord ? (item?.target || '單字') : (item?.glyph || 'あ');
    const sub = isWord ? (item?.zh || '載入中…') : (item?.romaji || 'a');
    const badge = isWord ? (item?.isDue ? '待複習' : 'N5') : (state.muted ? '靜音' : '50音');
    return `
      <div class="w-pet" data-drag-handle title="拖曳移動 · 雙擊或點右下 ⤢ 展開學習介面">
        <span class="w-pet-badge">${esc(badge)}</span>
        <button type="button" class="w-pet-expand" data-action="open-pet-settings" title="開啟設定" aria-label="開啟設定">⚙</button>
        <div class="w-pet-glyph${isWord ? ' is-word' : ''}">${esc(glyph)}</div>
        <div class="w-pet-sub">${esc(sub)}</div>
        <div class="w-pet-actions">
          <button type="button" class="w-pet-mini-btn" data-action="speak-current" title="發音" aria-label="發音">${state.muted ? '🔇' : '🔊'}</button>
          <button type="button" class="w-pet-mini-btn" data-action="pet-next" title="下一個" aria-label="下一個">→</button>
          <button type="button" class="w-pet-mini-btn primary" data-action="to-mini" title="展開學習介面" aria-label="展開學習介面">⤢</button>
        </div>
      </div>`;
  }

  function renderGroupBar() {
    if (state.content !== 'kana') return '';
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

  function renderReadTab() {
    const pool = activePool();
    const item = currentReadItem();
    if (!item) {
      return `<div class="w-read-card"><div class="w-pair-line">正在載入題庫…</div></div>`;
    }
    const isWord = state.content === 'words';
    const counter = `${readIndex + 1} / ${pool.length}`;
    if (isWord) {
      return `
        <div class="w-read-card">
          <div class="w-read-meta">
            <span>${item.isDue ? '<span class="w-due-tag">今日待複習</span>' : 'N5 單字'}</span>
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
      return `<div class="w-read-card"><div class="w-pair-line">正在準備題目…</div></div>`;
    }
    const isWord = q.kind === 'words';
    const st = state.content === 'kana'
      ? computeGroupStats(state.unlockedGroups[state.unlockedGroups.length - 1], allKanaEntries, state.progress, state.script)
      : null;
    const progressHint = st
      ? `進度 ${st.practiced}/${st.total} · 正確率 ${st.accuracy}%`
      : (q.item.isDue ? '優先複習到期單字' : 'N5 單字四選一');
    const feedbackCls = answered ? (answered.correct ? 'w-feedback ok' : 'w-feedback bad') : 'w-feedback';
    const feedbackText = answered
      ? (answered.correct
        ? (isWord ? `✓ ${q.item.target} = ${q.item.zh}` : `✓ ${q.item.glyph}（${q.item.romaji}）· ${q.item.exampleWord} ${q.item.exampleZh}`)
        : `✗ 正解：${q.answerLabel}${isWord ? '' : `（${q.item.hiragana}/${q.item.katakana}）`}`)
      : (q.mode === 'audio-to-glyph' ? '點上方再聽一次發音' : '點擊選項作答');

    return `
      <div class="w-quiz-head">
        <span>${esc(progressHint)}</span>
        ${!isWord ? `<button type="button" class="w-quiz-mode-btn" data-action="cycle-quiz-mode">${esc(QUIZ_MODE_LABELS[state.quizMode])}</button>` : ''}
      </div>
      <button type="button" class="w-quiz-prompt" data-action="speak-quiz" title="點擊聽發音">
        <span class="w-quiz-main${isWord ? ' is-word' : ''}">${esc(q.prompt)}</span>
        ${q.reading ? `<span class="w-quiz-reading">${esc(q.reading)}</span>` : ''}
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
      <div class="${feedbackCls}" role="status" aria-live="polite">
        <span>${esc(feedbackText)}</span>
        ${answered ? '<button type="button" data-action="quiz-next">下一題 →</button>' : ''}
      </div>`;
  }

  function renderSettingsDrawer() {
    const pct = Math.round(state.idleOpacity * 100);
    return `
      <section class="w-drawer" ${settingsOpen ? '' : 'hidden'} aria-label="桌寵設定">
        <div class="w-drawer-head" data-drag-handle title="拖曳可移動視窗">
          <h2>桌寵與更新設定</h2>
          <button type="button" class="w-icon-btn" data-action="close-settings" aria-label="關閉設定">✕</button>
        </div>

        <div class="w-set-group">
          <div class="w-set-title">視窗角落與大小</div>
          <div class="w-corners">
            <button type="button" data-snap="tl">↖ 左上</button>
            <button type="button" data-snap="tr">↗ 右上</button>
            <button type="button" data-snap="bl">↙ 左下</button>
            <button type="button" data-snap="br">↘ 右下</button>
          </div>
          <div class="w-row">
            <button type="button" class="w-action-btn" data-action="to-pet">縮成桌寵</button>
            <button type="button" class="w-action-btn" data-action="to-full">展開完整站</button>
            ${desktop.desktop ? '<button type="button" class="w-action-btn" data-action="hide-window">隱藏</button>' : ''}
          </div>
          ${settingMsg ? `<div class="w-shortcut-hint" role="status">${esc(settingMsg)}</div>` : ''}
        </div>

        <div class="w-set-group">
          <div class="w-set-title">桌寵顯示與輪播</div>
          <label class="w-row">
            <span>移開自動淡化</span>
            <input type="checkbox" data-setting="fadeOnLeave" ${state.fadeOnLeave ? 'checked' : ''}>
          </label>
          <label class="w-row">
            <span data-opacity-label>待機透明度 ${pct}%</span>
            <input type="range" min="0" max="100" step="5" value="${pct}" data-setting="idleOpacity">
          </label>
          <div class="w-setting-note" data-opacity-note>${pct === 0 ? '移開滑鼠時完全隱形（0%），滑鼠移回角落或按快捷鍵即刻顯示。' : '滑鼠移開時淡化為此透明度，移入立即恢復清晰。'}</div>
          <label class="w-row">
            <span>桌寵自動輪播</span>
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
            <button type="button" data-content="words" aria-pressed="${state.content === 'words'}">N5詞</button>
          </div>
        </div>
        <div class="w-tools">
          <button type="button" class="w-icon-btn${state.muted ? ' is-muted' : ''}" data-action="toggle-mute" title="${state.muted ? '解除靜音' : '靜音'}" aria-label="靜音開關">${state.muted ? '🔇' : '🔊'}</button>
          ${desktop.desktop ? `<button type="button" class="w-icon-btn" data-action="toggle-pin" aria-pressed="${desktop.alwaysOnTop}" title="永遠置頂" aria-label="永遠置頂">📌</button>` : ''}
          <button type="button" class="w-icon-btn" data-action="to-pet" title="縮成桌寵大小" aria-label="縮成桌寵大小">▾</button>
          <button type="button" class="w-icon-btn" data-action="to-full" title="展開完整網站" aria-label="展開完整網站">↗</button>
          <button type="button" class="w-icon-btn" data-action="open-settings" title="設定與檢查更新" aria-label="設定與檢查更新">⚙</button>
        </div>
      </header>

      <div class="w-subbar">
        <div class="w-tabs" role="tablist">
          <button type="button" class="w-tab" role="tab" data-tab="read" aria-selected="${state.tab === 'read'}">閱讀卡</button>
          <button type="button" class="w-tab" role="tab" data-tab="quiz" aria-selected="${state.tab === 'quiz'}">選擇題</button>
        </div>
        ${state.content === 'kana'
          ? `<button type="button" class="w-script-btn" data-action="cycle-script" title="切換平假名／片假名／混合">${esc(nextScript)}</button>`
          : `<span class="w-script-btn">${dueWordIds.length > 0 ? `待複習 ${dueWordIds.length}` : `共 ${n5Words.length} 詞`}</span>`}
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
        <span>角落迷你學習模式（網頁預覽）</span>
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

  /* ── 拖曳無邊框視窗（桌面外殼專用，採 4px 移動門檻避免吃掉點擊與雙擊展開） ── */
  root.addEventListener('mousedown', (event) => {
    if (!desktop.desktop || event.button !== 0) return;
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
        void startDesktopDrag().catch(() => {});
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  });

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
    } else if (action === 'open-pet-settings') {
      await switchViewMode('mini');
      settingsOpen = true;
      recordingShortcut = false;
      settingMsg = '';
      render();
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
}
