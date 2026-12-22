/**
 * 影片嵌入與歌詞教學頁面介面（KAI Loop 風格融合純淺色日系文具教室）。
 *
 * 支援四種視圖：
 * - list：影片庫首頁（我的自訂 YouTube 影片＋內建免版權示範教材＋JSON 匯入匯出）
 * - watch：雙欄學習工作區（YouTube／示範播放器＋A-B 單句循環＋倍速＋假名／中文／盲聽＋點詞查字典收藏＋單句口說跟讀）
 * - editor：新增／編輯 YouTube 影片與 LRC／SRT／雙語歌詞（含檔案載入與即時格式預覽）
 * - sync：Tap-to-Sync 節拍對時器（邊播影片邊按 Enter 標記每句起迄時間）
 *
 * 播放中所有時間同步與互動均採局部 DOM 更新，絕不重繪播放器容器；
 * 所有非同步掛載、錄音、雲端辨識與讀檔均受單調遞增序號與中止控管保護，杜絕幽靈實例與資源洩漏。
 */

import {
  MAX_INPUT_CHARS,
  PLAYBACK_RATES,
  autoKanjiSegments,
  exportCuesToLrc,
  extractYoutubeId,
  finalizeTimedCues,
  findActiveCueIndex,
  formatTimestamp,
  parseLyricsInput,
  parseVideoBundleJson,
  serializeCuesForEditor,
  shouldLoopCue,
} from '../core/video-lyrics.js';
import { sentenceSegments, buildWordIndex, lookupWord, lookupKanji } from '../core/reading-lookup.js';
import { kanjiReadingSet } from '../core/kanji-quiz.js';
import { evaluateSpeakingAttempt } from '../core/speaking-quest.js';
import { FAVORITES_BOOK_ID } from '../core/library.js';
import { levelLabel } from '../data/shared/levels.js';
import { CLOUD_CONFIG } from '../config/cloud.js';
import { cloudMode } from '../core/cloud-origin.js';
import { speak, cancel as cancelSpeech, applySpeechFallback, SPEAK_ICON } from './speech.js';
import { createLibraryService } from './platform/library-service.js';
import { getLearningStore } from './platform/learning-store.js';
import { createDemoTimelinePlayer, createYoutubePlayer } from './platform/youtube-player.js';
import {
  deleteCustomVideo,
  exportCustomVideosJson,
  importCustomVideos,
  loadCustomVideos,
  loadVideoUiPrefs,
  saveCustomVideo,
  saveVideoUiPrefs,
} from './platform/video-store.js';

const MAX_SPEAK_MS = 10000;
const MAX_JSON_FILE_BYTES = 2_000_000;
const MAX_LYRICS_FILE_BYTES = 512_000;

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const getRecognitionCtor = () =>
  (typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null);

const supportsMediaRecorder = () =>
  typeof navigator !== 'undefined'
  && Boolean(navigator.mediaDevices?.getUserMedia)
  && typeof MediaRecorder !== 'undefined';

function pickAudioMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
    .find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 判斷事件焦點是否處於可編輯元件，避免快捷鍵干擾打字。
 */
function isEditableTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
}

/**
 * 判斷目前一句是否具備合法起迄時間軸（可供 A-B 單句循環）。
 */
function hasLoopableRange(cue) {
  return Boolean(cue && Number.isFinite(cue.startSec) && Number.isFinite(cue.endSec) && cue.endSec > cue.startSec);
}

/**
 * 將單句歌詞渲染成帶點詞查詢鈕的 HTML（有 ruby 用 sentenceSegments，否則自動切連續漢字）。
 */
function renderCueBodyHtml(cue, cueIndex, lang, blindLocked = false) {
  if (lang !== 'ja') return esc(cue.text);
  const tabAttr = blindLocked ? ' tabindex="-1"' : '';
  if (Array.isArray(cue.ruby) && cue.ruby.length) {
    return sentenceSegments(cue.text, cue.ruby).map((seg) => (seg.reading
      ? `<button class="vid-word-btn" type="button"${tabAttr} data-vid-lookup="${cueIndex}:${seg.at}" data-chunk="${esc(seg.text)}" data-chunk-reading="${esc(seg.reading)}"><ruby>${esc(seg.text)}<rt>${esc(seg.reading)}</rt></ruby></button>`
      : esc(seg.text))).join('');
  }
  return autoKanjiSegments(cue.text).map((seg) => (seg.lookup
    ? `<button class="vid-word-btn" type="button"${tabAttr} data-vid-lookup="${cueIndex}:${seg.at}" data-chunk="${esc(seg.text)}" data-chunk-reading="">${esc(seg.text)}</button>`
    : esc(seg.text))).join('');
}

/**
 * 初始化影片嵌入與歌詞教學頁面。
 */
export function initVideoPage({
  lang = 'ja',
  builtinVideos = [],
  words = [],
  kanji = [],
  mount,
  noticeHost,
} = {}) {
  if (!mount) return;
  applySpeechFallback(lang, noticeHost);

  const wordIndex = buildWordIndex(words);
  const isCloudOrigin = cloudMode(window.location.origin, CLOUD_CONFIG) === 'cloud';
  const hasBrowserSpeech = Boolean(getRecognitionCtor());
  const hasRecorder = supportsMediaRecorder();

  let cloudSpeech = { available: false, authenticated: false };
  let cloudVideoStatus = {
    loaded: false,
    available: false,
    authenticated: false,
    role: '',
    unlimited: false,
    dailyLimit: 3,
    usedToday: 0,
    remainingToday: 3,
  };
  let cloudVideos = [];
  let aiUrlInput = '';
  let aiAnalyzing = false;
  let aiStatusText = '';
  let aiStatusKind = 'info';
  let libraryService = null;
  let favoriteIds = new Set();
  let favoriteReady = false;
  let favoriteSavingId = '';

  try {
    const store = getLearningStore();
    libraryService = createLibraryService({ store });
    void libraryService.snapshot().then((snap) => {
      const ids = snap?.books?.[FAVORITES_BOOK_ID]?.wordIds;
      favoriteIds = new Set(Array.isArray(ids) ? ids : []);
      favoriteReady = true;
      updateLookupPanel();
    }).catch(() => {
      favoriteReady = false;
    });
  } catch {
    favoriteReady = false;
  }

  async function refreshCloudVideos() {
    if (!isCloudOrigin) return;
    try {
      const statusRes = await fetch('/api/videos/status', { credentials: 'same-origin' });
      if (statusRes.ok) {
        const st = await statusRes.json();
        cloudVideoStatus = {
          loaded: true,
          available: Boolean(st.available),
          authenticated: Boolean(st.authenticated),
          role: st.role || '',
          unlimited: Boolean(st.unlimited),
          dailyLimit: Number(st.dailyLimit) || 3,
          usedToday: Number(st.usedToday) || 0,
          remainingToday: st.remainingToday === null ? null : Number(st.remainingToday ?? 3),
        };
      }
      if (cloudVideoStatus.authenticated) {
        const listRes = await fetch(`/api/videos?lang=${encodeURIComponent(lang)}`, { credentials: 'same-origin' });
        if (listRes.ok) {
          const data = await listRes.json();
          cloudVideos = Array.isArray(data?.videos) ? data.videos : [];
        }
      } else {
        cloudVideos = [];
      }
      if (view === 'list') render();
    } catch {
      /* 網路暫時異常時不影響本機曲庫與內建示範 */
    }
  }

  if (isCloudOrigin) {
    void fetch('/api/speech/status', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        cloudSpeech = {
          available: Boolean(data.available),
          authenticated: Boolean(data.authenticated),
        };
        updateActivePanel();
      })
      .catch(() => {});
    void refreshCloudVideos();
  }

  let view = 'list';
  let customVideos = loadCustomVideos(lang);
  let uiPrefs = loadVideoUiPrefs();
  let bannerMsg = '';
  let bannerKind = 'info';

  /* ── 當前學習或對時中的狀態（含單調序號防護） ── */
  let currentVideo = null;
  let activePlayer = null;
  let playerMountSeq = 0;
  let playerState = 'paused';
  let playerNotice = '';
  let currentSec = 0;
  let activeCueIdx = 0;
  let loopEnabled = false;
  let lastLoopJumpAt = 0;
  let lookupState = null;
  let revealedCues = new Set();

  /* ── 單句口說跟讀狀態（含序號、AbortController 與回放管理） ── */
  let speakOpen = false;
  let speakListening = false;
  let speakReady = false;
  let speakStopping = false;
  let speakTranscribing = false;
  let speakEngine = hasBrowserSpeech ? 'browser' : 'cloud';
  let speakLive = '';
  let speakStatus = '';
  let speakResult = null;
  let speakAudioUrl = null;
  let speakSessionSeq = 0;
  let activeRec = null;
  let activeRecorder = null;
  let activeStream = null;
  let activeSpeakTimer = null;
  let activeTranscribeAbort = null;
  let activeReplayAudio = null;

  /* ── 編輯器狀態 ── */
  let editorDraft = null;
  let pendingDeleteId = '';

  /* ── Tap-to-Sync 狀態 ── */
  let syncCues = [];
  let syncCursor = 0;
  let syncNotice = '';

  function setBanner(msg, kind = 'info') {
    bannerMsg = msg;
    bannerKind = kind;
  }

  function renderBannerHtml() {
    if (!bannerMsg) return '';
    const isBad = bannerKind === 'bad';
    return `<div class="notice${isBad ? ' vid-notice-bad' : ''}" role="${isBad ? 'alert' : 'status'}">${esc(bannerMsg)}</div>`;
  }

  function stopReplayAudio() {
    if (activeReplayAudio) {
      try {
        activeReplayAudio.pause();
        activeReplayAudio.src = '';
      } catch { /* 已停止 */ }
      activeReplayAudio = null;
    }
  }

  /**
   * 強制中止進行中的錄音、辨識與雲端轉寫（會遞增 speakSessionSeq 令所有延遲回呼自動失效）。
   */
  function abortSpeakingSession() {
    speakSessionSeq += 1;
    if (activeSpeakTimer) {
      window.clearTimeout(activeSpeakTimer);
      activeSpeakTimer = null;
    }
    if (activeTranscribeAbort) {
      try { activeTranscribeAbort.abort(); } catch { /* 已中止 */ }
      activeTranscribeAbort = null;
    }
    const rec = activeRec;
    const recorder = activeRecorder;
    const stream = activeStream;
    activeRec = null;
    activeRecorder = null;
    activeStream = null;
    try { rec?.abort(); } catch { /* 已停 */ }
    try { if (recorder?.state === 'recording') recorder.stop(); } catch { /* 已停 */ }
    stream?.getTracks().forEach((t) => t.stop());
    speakListening = false;
    speakReady = false;
    speakStopping = false;
    speakTranscribing = false;
  }

  function resetSpeakingState() {
    abortSpeakingSession();
    stopReplayAudio();
    if (speakAudioUrl) {
      URL.revokeObjectURL(speakAudioUrl);
      speakAudioUrl = null;
    }
    speakLive = '';
    speakStatus = '';
    speakResult = null;
  }

  function destroyPlayer() {
    playerMountSeq += 1;
    if (activePlayer) {
      try { activePlayer.destroy(); } catch { /* 已銷毀 */ }
      activePlayer = null;
    }
    playerState = 'paused';
    playerNotice = '';
  }

  function teardownSession() {
    destroyPlayer();
    resetSpeakingState();
    cancelSpeech();
    lookupState = null;
    revealedCues = new Set();
    loopEnabled = false;
    speakOpen = false;
    syncNotice = '';
  }

  function allVideos() {
    return [...cloudVideos, ...customVideos, ...builtinVideos];
  }

  function findVideoById(id) {
    return allVideos().find((v) => v.id === id) || null;
  }

  function scrollPanelOnMobile(selector) {
    if (window.innerWidth > 900) return;
    const el = mount.querySelector(selector);
    el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  /* ── 局部 DOM 更新（不重繪播放器容器） ── */
  function updateTimeUi() {
    const timeEl = mount.querySelector('[data-vid-time]');
    if (timeEl) timeEl.textContent = formatTimestamp(currentSec);

    const syncClock = mount.querySelector('[data-sync-clock]');
    if (syncClock) syncClock.textContent = formatTimestamp(currentSec, { decimals: 2 });

    if (activePlayer?.mode === 'demo' && currentVideo) {
      const timed = currentVideo.cues.filter((c) => Number.isFinite(c.endSec));
      const maxEnd = timed.length ? Math.max(...timed.map((c) => c.endSec)) : 1;
      const pct = Math.min(100, Math.max(0, (currentSec / maxEnd) * 100));
      const fill = mount.querySelector('[data-vid-demo-bar]');
      if (fill) fill.style.width = `${pct}%`;
    }
  }

  function updatePlayButtonUi() {
    const btn = mount.querySelector('[data-vid-toggle]');
    if (!btn) return;
    btn.textContent = playerState === 'playing' ? '⏸ 暫停' : '▶ 播放';
    btn.setAttribute('aria-pressed', String(playerState === 'playing'));
  }

  function updateLoopButtonUi() {
    const btn = mount.querySelector('[data-vid-loop]');
    if (!btn) return;
    const cue = currentVideo?.cues?.[activeCueIdx];
    const loopable = hasLoopableRange(cue);
    if (!loopable && loopEnabled) loopEnabled = false;
    btn.disabled = !loopable;
    btn.classList.toggle('on', loopEnabled);
    btn.setAttribute('aria-pressed', String(loopEnabled));
    btn.textContent = loopEnabled ? '🔁 單句循環 ON' : '🔁 單句循環';
  }

  function isCueBlurred(idx) {
    return Boolean(uiPrefs.blindMode && !revealedCues.has(idx));
  }

  function updateDemoStageText() {
    if (!currentVideo) return;
    const cue = currentVideo.cues[activeCueIdx] || currentVideo.cues[0];
    if (!cue) return;
    const blurred = isCueBlurred(activeCueIdx);
    const lineEl = mount.querySelector('[data-vid-demo-line]');
    const zhEl = mount.querySelector('[data-vid-demo-zh]');
    if (lineEl) {
      lineEl.textContent = cue.text;
      lineEl.classList.toggle('vid-blur', blurred);
    }
    if (zhEl) {
      zhEl.textContent = uiPrefs.showZh ? (cue.zh || '') : '';
      zhEl.classList.toggle('vid-blur', blurred);
    }
  }

  function highlightActiveCue({ scroll = true } = {}) {
    const list = mount.querySelector('[data-vid-cues]');
    if (!list) return;
    list.querySelectorAll('.vid-cue.is-active').forEach((el) => {
      el.classList.remove('is-active');
      el.removeAttribute('aria-current');
    });
    const nextEl = list.querySelector(`.vid-cue[data-cue-idx="${activeCueIdx}"]`);
    if (nextEl) {
      nextEl.classList.add('is-active');
      nextEl.setAttribute('aria-current', 'true');
      if (scroll && uiPrefs.autoScroll && typeof nextEl.scrollIntoView === 'function') {
        nextEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
    updateLoopButtonUi();
    updateDemoStageText();
    updateActivePanel();
  }

  function updateActivePanel() {
    const panel = mount.querySelector('[data-vid-active-panel]');
    if (!panel || !currentVideo) return;
    const cue = currentVideo.cues[activeCueIdx] || currentVideo.cues[0];
    if (!cue) {
      panel.innerHTML = '';
      return;
    }

    const blurred = isCueBlurred(activeCueIdx);
    const canCloud = isCloudOrigin && cloudSpeech.available && cloudSpeech.authenticated && hasRecorder;
    const effectiveEngine = speakEngine === 'cloud' && canCloud
      ? 'cloud'
      : hasBrowserSpeech
        ? 'browser'
        : canCloud
          ? 'cloud'
          : 'none';

    const speakSection = speakOpen
      ? `<div class="vid-speak-box">
          <div class="vid-speak-row">
            <button type="button" class="btn sm" data-vid-speak-mic ${effectiveEngine === 'none' || speakTranscribing ? 'disabled' : ''}>
              ${speakTranscribing ? '雲端辨識中…' : speakListening ? '⏹ 停止說話' : '🎤 開始跟讀這一句'}
            </button>
            <button type="button" class="btn ghost sm" data-vid-speak-sample>${SPEAK_ICON}<span>慢速示範</span></button>
            ${speakAudioUrl ? '<button type="button" class="btn ghost sm" data-vid-speak-replay>▶ 聽我唸的</button>' : ''}
            ${canCloud && hasBrowserSpeech
              ? `<button type="button" class="chip sm${effectiveEngine === 'cloud' ? ' on' : ''}" data-vid-speak-engine="${effectiveEngine === 'cloud' ? 'browser' : 'cloud'}">
                  ${effectiveEngine === 'cloud' ? '目前：雲端 Whisper' : '切雲端 Whisper'}
                </button>`
              : ''}
            <button type="button" class="link-btn" data-vid-speak-close>收合</button>
          </div>
          ${speakListening && speakLive ? `<p class="setting-note" lang="${esc(lang)}">即時辨識：${esc(speakLive)}</p>` : ''}
          ${speakStatus ? `<p class="setting-note" role="status">${esc(speakStatus)}</p>` : ''}
          ${effectiveEngine === 'none' ? '<p class="setting-note">此瀏覽器未提供語音辨識；登入 Google 雲端帳號即可啟用 Workers AI Whisper 辨識。</p>' : ''}
          ${speakResult
            ? `<div class="vid-speak-result">
                <p><strong>${speakResult.passed ? '過關' : '再試一次'} · 吻合度 ${speakResult.scorePct}%</strong></p>
                <div class="vid-speak-tokens" lang="${esc(lang)}">
                  ${speakResult.tokens.map((t) => `<span class="${t.ok ? 'is-ok' : 'is-miss'}">${esc(t.text)}</span>`).join(speakResult.unit === 'word' ? ' ' : '')}
                </div>
                <p class="setting-note">系統聽到：<span lang="${esc(lang)}">${esc(speakResult.heard || '（未辨識到內容）')}</span></p>
              </div>`
            : ''}
        </div>`
      : '';

    panel.innerHTML = `
      <div class="vid-active-head">
        <strong>第 ${activeCueIdx + 1} / ${currentVideo.cues.length} 句</strong>
        <div class="actions">
          <button type="button" class="btn ghost sm" data-vid-tts-active>${SPEAK_ICON}<span>系統朗讀</span></button>
          <button type="button" class="btn ghost sm" data-vid-open-speak aria-expanded="${speakOpen}">🎤 跟讀這一句</button>
        </div>
      </div>
      <p class="vid-active-note${blurred ? ' vid-blur' : ''}" lang="${esc(lang)}">${esc(cue.text)}</p>
      ${cue.note ? `<p class="vid-cue-note">💡 ${esc(cue.note)}</p>` : ''}
      ${speakSection}
    `;
  }

  function updateLookupPanel() {
    const box = mount.querySelector('[data-vid-lookup-box]');
    if (!box) return;
    if (!lookupState) {
      box.innerHTML = `
        <p class="vid-lookup-head"><strong>點詞即查 · 單字簿連動</strong></p>
        <p class="setting-note">點擊右側歌詞中有虛線底線的漢字詞，可即時查詢單字意思、漢字讀音，並一鍵加入收藏單字簿。</p>`;
      return;
    }
    const { chunk, reading, word, kanjiItems } = lookupState;
    const isFav = Boolean(word && favoriteIds.has(word.id));
    const saving = Boolean(word && favoriteSavingId === word.id);
    const speakTarget = reading || word?.reading || chunk;
    const kanjiList = kanjiItems.map((k) =>
      `<li><b lang="ja">${esc(k.char)}</b>${k.char !== k.trad ? `（繁體 ${esc(k.trad)}）` : ''}　${esc(k.meaning)}　<span lang="ja">${esc(kanjiReadingSet(k))}</span></li>`).join('');

    box.innerHTML = `
      <div class="vid-lookup-head">
        <span class="vid-lookup-word" lang="${esc(lang)}">${esc(chunk)}</span>
        ${reading ? `<span class="setting-note">本句讀音：<b lang="ja">${esc(reading)}</b></span>` : ''}
        <button type="button" class="speak" data-speak="${esc(speakTarget)}" data-speak-lang="${esc(lang)}" aria-label="朗讀">${SPEAK_ICON}</button>
        ${word && favoriteReady
          ? `<button type="button" class="btn ghost sm" data-vid-fav="${esc(word.id)}" aria-pressed="${isFav}" ${saving ? 'disabled' : ''}>
              ${isFav ? '★ 已收藏至單字簿' : '☆ 加入收藏單字簿'}
            </button>`
          : ''}
        <button type="button" class="link-btn" data-vid-lookup-close>關閉</button>
      </div>
      ${word
        ? `<p>單字題庫：<b lang="${esc(lang)}">${esc(word.target)}</b>${word.reading ? `（<span lang="ja">${esc(word.reading)}</span>）` : ''} ${esc(word.zh)}</p>`
        : '<p class="setting-note">站內單字庫未收錄這個詞（可能為歌詞專有名詞或活用複合詞）。</p>'}
      ${kanjiList ? `<p class="setting-label">相關漢字</p><ul class="vid-lookup-list">${kanjiList}</ul>` : ''}
    `;
  }

  /**
   * 統一同步整份歌詞清單的假名、中文與盲聽遮罩狀態（含 .is-revealed、揭曉按鈕與內部點詞焦點）。
   */
  function applyLyricsDisplayClasses() {
    const list = mount.querySelector('[data-vid-cues]');
    if (!list) return;
    list.classList.toggle('hide-ruby', !uiPrefs.showRuby);
    list.querySelectorAll('.vid-cue').forEach((li) => {
      const idx = Number(li.dataset.cueIdx);
      const revealed = revealedCues.has(idx);
      const blurred = Boolean(uiPrefs.blindMode && !revealed);
      li.classList.toggle('is-revealed', Boolean(uiPrefs.blindMode && revealed));

      const textEl = li.querySelector('.vid-cue-text');
      if (textEl) {
        textEl.classList.toggle('vid-blur', blurred);
        textEl.querySelectorAll('.vid-word-btn').forEach((btn) => {
          if (blurred) btn.setAttribute('tabindex', '-1');
          else btn.removeAttribute('tabindex');
        });
      }

      const zhEl = li.querySelector('.vid-cue-zh');
      if (zhEl) {
        zhEl.hidden = !uiPrefs.showZh;
        zhEl.classList.toggle('vid-blur', blurred);
      }

      const revealBtn = li.querySelector('[data-vid-reveal]');
      if (revealBtn) {
        revealBtn.hidden = !uiPrefs.blindMode;
        revealBtn.setAttribute('aria-pressed', String(revealed));
        revealBtn.textContent = revealed ? '隱藏這句' : '顯示這句';
      }
    });
    updateDemoStageText();
    updateActivePanel();
  }

  /* ── 播放時間同步處理（支援 A-B 單句循環與最後一句 ENDED 循環） ── */
  function handlePlayerTime(sec, seq) {
    if (seq !== playerMountSeq) return;
    currentSec = sec;
    updateTimeUi();
    if (view !== 'watch' || !currentVideo) return;

    const currentCue = currentVideo.cues[activeCueIdx];
    const nowMs = Date.now();
    const isLastCue = activeCueIdx === currentVideo.cues.length - 1;
    const padEndSec = isLastCue ? 0 : 0.12;
    if (loopEnabled && currentCue && nowMs - lastLoopJumpAt > 180 && shouldLoopCue(currentCue, sec, { loopEnabled: true, padEndSec })) {
      lastLoopJumpAt = nowMs;
      activePlayer?.seekTo(currentCue.startSec, { autoplay: true });
      return;
    }

    if (!loopEnabled) {
      const found = findActiveCueIndex(currentVideo.cues, sec);
      if (found >= 0 && found !== activeCueIdx) {
        activeCueIdx = found;
        resetSpeakingState();
        highlightActiveCue({ scroll: true });
      }
    }
  }

  function jumpToCue(index, { autoplay = true } = {}) {
    if (!currentVideo || !currentVideo.cues.length) return;
    const clamped = Math.max(0, Math.min(currentVideo.cues.length - 1, index));
    activeCueIdx = clamped;
    resetSpeakingState();
    highlightActiveCue({ scroll: true });
    const cue = currentVideo.cues[clamped];
    if (Number.isFinite(cue.startSec) && activePlayer) {
      lastLoopJumpAt = 0;
      activePlayer.seekTo(cue.startSec, { autoplay });
    }
  }

  async function mountPlayerForCurrentVideo() {
    destroyPlayer();
    const seq = playerMountSeq;
    const targetVideo = currentVideo;
    const targetView = view;
    const stage = mount.querySelector('[data-vid-stage]');
    if (!stage || !targetVideo) return;

    const onStateChange = (state) => {
      if (seq !== playerMountSeq) return;
      if (state === 'ended' && view === 'watch' && loopEnabled && currentVideo) {
        const cue = currentVideo.cues[activeCueIdx];
        if (hasLoopableRange(cue)) {
          lastLoopJumpAt = Date.now();
          activePlayer?.seekTo(cue.startSec, { autoplay: true });
          return;
        }
      }
      playerState = state === 'playing' ? 'playing' : 'paused';
      updatePlayButtonUi();
    };

    if (!targetVideo.youtubeId) {
      activePlayer = createDemoTimelinePlayer({
        cues: targetVideo.cues,
        lang,
        initialRate: uiPrefs.rate,
        onTime: (sec) => handlePlayerTime(sec, seq),
        onStateChange,
      });
      currentSec = activePlayer.getCurrentTime();
      updateTimeUi();
      updateDemoStageText();
      return;
    }

    try {
      const created = await createYoutubePlayer({
        container: stage,
        youtubeId: targetVideo.youtubeId,
        initialRate: uiPrefs.rate,
        onTime: (sec) => handlePlayerTime(sec, seq),
        onStateChange,
        onError: (code) => {
          if (seq !== playerMountSeq) return;
          playerNotice = view === 'sync'
            ? `YouTube 播放器暫時無法載入（${code}），暫時無法在節拍對時器中播放影片。`
            : `YouTube 播放器暫時無法載入（${code}）；你仍可點選右側歌詞朗讀、查詞或跟讀。`;
          const noteEl = mount.querySelector('[data-vid-player-notice]');
          if (noteEl) {
            noteEl.textContent = playerNotice;
            noteEl.hidden = false;
          }
        },
      });
      if (seq !== playerMountSeq || view !== targetView || currentVideo?.id !== targetVideo.id) {
        try { created?.destroy?.(); } catch { /* 過期實例立即銷毀 */ }
        return;
      }
      activePlayer = created;
      if (view === 'sync') updateSyncListUi();
    } catch {
      if (seq !== playerMountSeq || view !== targetView || currentVideo?.id !== targetVideo.id) {
        return;
      }
      if (view === 'sync') {
        const noteEl = mount.querySelector('[data-vid-player-notice]');
        if (noteEl) {
          noteEl.textContent = playerNotice || '目前無法連線至 YouTube，暫時無法在節拍對時器中播放影片。';
          noteEl.hidden = false;
        }
        updateSyncListUi();
        return;
      }
      stage.innerHTML = renderDemoStageHtml(targetVideo.cues[activeCueIdx]);
      activePlayer = createDemoTimelinePlayer({
        cues: targetVideo.cues,
        lang,
        initialRate: uiPrefs.rate,
        onTime: (sec) => handlePlayerTime(sec, seq),
        onStateChange,
      });
      updateDemoStageText();
      const noteEl = mount.querySelector('[data-vid-player-notice]');
      if (noteEl) {
        noteEl.textContent = playerNotice || '目前無法連線至 YouTube，已自動切換為純歌詞朗讀模式。';
        noteEl.hidden = false;
      }
    }
  }

  /* ── 單句口說跟讀引擎（具序號與 AbortController 保護） ── */
  async function transcribeCueWithCloud(blob, cue, sessionSeq) {
    if (sessionSeq !== speakSessionSeq) return;
    speakTranscribing = true;
    speakStatus = '雲端 AI（Whisper）正在辨識這一句…';
    updateActivePanel();
    const controller = new AbortController();
    activeTranscribeAbort = controller;
    try {
      const form = new FormData();
      const ext = blob.type.includes('mp4') ? 'm4a' : (blob.type.includes('ogg') ? 'ogg' : 'webm');
      form.append('audio', blob, `lyric.${ext}`);
      form.append('lang', lang);
      const res = await fetch('/api/speech/transcribe', {
        method: 'POST',
        body: form,
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (sessionSeq !== speakSessionSeq) return;
      const data = await res.json().catch(() => ({}));
      if (sessionSeq !== speakSessionSeq) return;
      speakTranscribing = false;
      activeTranscribeAbort = null;
      if (!res.ok) {
        speakStatus = data?.error === 'RATE_LIMITED'
          ? '已達每小時雲端辨識上限，請稍後再試或切換瀏覽器辨識。'
          : '雲端辨識暫時失敗，請再試一次。';
        updateActivePanel();
        return;
      }
      if (!data?.text) {
        speakStatus = '沒有聽到明顯語音，靠近麥克風再唸一次。';
        updateActivePanel();
        return;
      }
      speakResult = evaluateSpeakingAttempt({
        lang,
        heard: data.text,
        target: cue.text,
        reading: cue.reading || cue.text,
      });
      speakStatus = '';
      updateActivePanel();
    } catch (cause) {
      if (cause?.name === 'AbortError' || sessionSeq !== speakSessionSeq) return;
      speakTranscribing = false;
      activeTranscribeAbort = null;
      speakStatus = '無法連線到雲端辨識服務。';
      updateActivePanel();
    }
  }

  async function startCueSpeaking() {
    if (!currentVideo || speakListening || speakTranscribing) return;
    const cue = currentVideo.cues[activeCueIdx];
    if (!cue) return;
    activePlayer?.pause();
    cancelSpeech();
    resetSpeakingState();

    const canCloud = isCloudOrigin && cloudSpeech.available && cloudSpeech.authenticated && hasRecorder;
    const engine = speakEngine === 'cloud' && canCloud ? 'cloud' : (hasBrowserSpeech ? 'browser' : (canCloud ? 'cloud' : 'none'));
    if (engine === 'none') return;

    const sessionSeq = speakSessionSeq;
    speakListening = true;
    speakReady = false;
    speakStopping = false;
    speakStatus = engine === 'browser' ? '請唸出上面這一句歌詞…' : '錄音中，唸完後點「停止說話」送出辨識…';
    updateActivePanel();

    if (hasRecorder) {
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (sessionSeq !== speakSessionSeq) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        activeStream = stream;
        const mimeType = pickAudioMimeType();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        activeRecorder = recorder;
        const chunks = [];
        recorder.addEventListener('dataavailable', (e) => { if (e.data?.size) chunks.push(e.data); });
        recorder.addEventListener('stop', () => {
          stream.getTracks().forEach((t) => t.stop());
          if (activeStream === stream) activeStream = null;
          if (activeRecorder === recorder) activeRecorder = null;
          if (sessionSeq !== speakSessionSeq) return;
          if (!chunks.length) {
            if (engine === 'cloud') {
              speakListening = false;
              speakReady = false;
              speakStopping = false;
              speakStatus = '沒有錄到聲音，靠近麥克風再試一次。';
              updateActivePanel();
            }
            return;
          }
          const blob = new Blob(chunks, { type: chunks[0].type || mimeType || 'audio/webm' });
          if (speakAudioUrl) URL.revokeObjectURL(speakAudioUrl);
          speakAudioUrl = URL.createObjectURL(blob);
          if (engine === 'cloud') void transcribeCueWithCloud(blob, cue, sessionSeq);
          else updateActivePanel();
        });
        recorder.start();
        speakReady = true;
      } catch {
        stream?.getTracks().forEach((t) => t.stop());
        if (activeStream === stream) activeStream = null;
        if (sessionSeq !== speakSessionSeq) return;
        if (engine === 'cloud') {
          speakListening = false;
          speakReady = false;
          speakStatus = '無法取得麥克風權限，請在瀏覽器網站設定允許麥克風。';
          updateActivePanel();
          return;
        }
      }
    }

    if (sessionSeq !== speakSessionSeq) return;

    if (engine === 'browser') {
      const SR = getRecognitionCtor();
      const rec = new SR();
      activeRec = rec;
      rec.lang = lang === 'ja' ? 'ja-JP' : 'en-US';
      rec.interimResults = true;
      rec.maxAlternatives = 4;
      let gotFinal = false;

      rec.onresult = (event) => {
        if (rec !== activeRec || sessionSeq !== speakSessionSeq) return;
        let interim = '';
        const finals = [];
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const r = event.results[i];
          if (r.isFinal) {
            for (let j = 0; j < r.length; j += 1) finals.push(r[j].transcript);
          } else {
            interim += r[0]?.transcript || '';
          }
        }
        if (interim) {
          speakLive = interim;
          updateActivePanel();
        }
        if (finals.length) {
          gotFinal = true;
          speakListening = false;
          speakReady = false;
          speakStopping = false;
          activeRec = null;
          if (activeSpeakTimer) {
            window.clearTimeout(activeSpeakTimer);
            activeSpeakTimer = null;
          }
          try { if (activeRecorder?.state === 'recording') activeRecorder.stop(); } catch { /* 已停 */ }
          speakResult = evaluateSpeakingAttempt({
            lang,
            heard: finals,
            target: cue.text,
            reading: cue.reading || cue.text,
          });
          speakStatus = '';
          updateActivePanel();
        }
      };

      rec.onerror = (event) => {
        if (rec !== activeRec || sessionSeq !== speakSessionSeq) return;
        if (event.error === 'aborted') return;
        abortSpeakingSession();
        speakStatus = event.error === 'not-allowed'
          ? '麥克風或語音辨識權限被拒絕。'
          : '瀏覽器辨識失敗，請再試一次。';
        updateActivePanel();
      };

      rec.onend = () => {
        if (rec !== activeRec || sessionSeq !== speakSessionSeq) return;
        const wasActive = speakListening || speakStopping;
        speakListening = false;
        speakReady = false;
        speakStopping = false;
        activeRec = null;
        if (activeSpeakTimer) {
          window.clearTimeout(activeSpeakTimer);
          activeSpeakTimer = null;
        }
        try { if (activeRecorder?.state === 'recording') activeRecorder.stop(); } catch { /* 已停 */ }
        if (!gotFinal && wasActive) {
          if (speakLive) {
            speakResult = evaluateSpeakingAttempt({
              lang,
              heard: [speakLive],
              target: cue.text,
              reading: cue.reading || cue.text,
            });
            speakStatus = '';
          } else {
            speakStatus = '沒有聽到明顯語音，再唸一次看看。';
          }
          updateActivePanel();
        }
      };

      try {
        rec.start();
        speakReady = true;
      } catch {
        abortSpeakingSession();
        speakStatus = '瀏覽器語音辨識啟動失敗。';
        updateActivePanel();
        return;
      }
    }

    activeSpeakTimer = window.setTimeout(() => {
      if (sessionSeq === speakSessionSeq) stopCueSpeaking({ keepSession: true });
    }, MAX_SPEAK_MS);
  }

  /**
   * 正常結束錄音：
   * - 若尚未完成 getUserMedia（!speakReady）即按停止，直接中止整次工作階段避免背景幽靈錄音。
   * - 已啟動時保留 activeRec 與 speakSessionSeq，讓瀏覽器派發最終 onresult／onend 或 MediaRecorder 送出雲端轉寫。
   */
  function stopCueSpeaking({ keepSession = true } = {}) {
    if (!speakListening) return;
    if (!keepSession || !speakReady) {
      abortSpeakingSession();
      speakStatus = '';
      updateActivePanel();
      return;
    }
    speakListening = false;
    speakReady = false;
    speakStopping = true;
    if (activeSpeakTimer) {
      window.clearTimeout(activeSpeakTimer);
      activeSpeakTimer = null;
    }
    if (activeRec) {
      speakStatus = '正在整理語音辨識結果…';
      try { activeRec.stop(); } catch { /* 已停 */ }
    }
    try { if (activeRecorder?.state === 'recording') activeRecorder.stop(); } catch { /* 已停 */ }
    updateActivePanel();
  }

  /* ── Views HTML ── */
  function renderDemoStageHtml(cue) {
    const blurred = isCueBlurred(activeCueIdx);
    return `
      <div class="vid-demo-stage">
        <span class="vid-demo-badge">內建朗讀時間軸模式 · 離線可用</span>
        <div>
          <p class="vid-demo-line${blurred ? ' vid-blur' : ''}" data-vid-demo-line lang="${esc(lang)}">${esc(cue?.text || '')}</p>
          <p class="vid-demo-zh${blurred ? ' vid-blur' : ''}" data-vid-demo-zh>${uiPrefs.showZh ? esc(cue?.zh || '') : ''}</p>
        </div>
        <div class="vid-demo-progress"><i data-vid-demo-bar style="width:0%"></i></div>
      </div>`;
  }

  async function runAiAnalyze(youtubeUrl, { force = false } = {}) {
    if (aiAnalyzing) return;
    const ytId = extractYoutubeId(youtubeUrl);
    if (!ytId) {
      aiStatusText = '請貼上有效的 YouTube 影片網址或 11 碼 ID。';
      aiStatusKind = 'bad';
      if (view === 'list') render();
      else { setBanner(aiStatusText, 'bad'); render(); }
      return;
    }
    aiAnalyzing = true;
    aiStatusKind = 'info';
    aiStatusText = force
      ? '正在請 Gemini 重新聆聽解析影片並更新雲端曲庫，約需 15～40 秒…'
      : '正在檢查雲端曲庫或由 Gemini 解析歌詞與翻譯，約需 15～40 秒，請稍候…';
    if (view === 'list') render();
    else { setBanner(aiStatusText, 'info'); render(); }

    try {
      const res = await fetch('/api/videos/analyze', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ youtubeUrl, lang, force }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msgMap = {
          UNAUTHENTICATED: '請先登入 Google 帳號後再使用 AI 影片解析。',
          NOT_ALLOWED: '此帳號尚未開放雲端功能。',
          AI_NOT_CONFIGURED: '站台尚未設定 GEMINI_API_KEY，請先改用手動匯入歌詞。',
          DAILY_LIMIT_REACHED: `今日 AI 解析已達上限（${data.dailyLimit || 3} 首），明天（台灣時間 00:00）會自動重置；你仍可直接點開雲端曲庫既有的影片，或手動貼上歌詞。`,
          INVALID_YOUTUBE_URL: '無法辨識此 YouTube 網址，請確認為公開影片連結。',
          UPSTREAM_RATE_LIMITED: 'Gemini API 目前請求較多，請稍候一分鐘再試（本次未扣額度）。',
          AI_TIMEOUT: '影片解析逾時，建議選擇 10 分鐘以內的公開影片再試（本次未扣額度）。',
        };
        const msg = msgMap[data?.error] || 'AI 解析未完成（可能為不公開／受限影片或網路異常，本次未扣額度），請稍後再試。';
        aiAnalyzing = false;
        aiStatusText = msg;
        aiStatusKind = 'bad';
        if (data?.error === 'DAILY_LIMIT_REACHED') {
          cloudVideoStatus = { ...cloudVideoStatus, usedToday: data.usedToday ?? cloudVideoStatus.dailyLimit, remainingToday: 0 };
        }
        setBanner(msg, 'bad');
        render();
        return;
      }

      aiAnalyzing = false;
      aiUrlInput = '';
      if (typeof data.usedToday === 'number') {
        cloudVideoStatus = {
          ...cloudVideoStatus,
          unlimited: Boolean(data.unlimited),
          dailyLimit: Number(data.dailyLimit) || cloudVideoStatus.dailyLimit,
          usedToday: data.usedToday,
          remainingToday: data.remainingToday === null ? null : Number(data.remainingToday ?? 0),
        };
      }
      const video = data.video;
      if (video) {
        cloudVideos = [video, ...cloudVideos.filter((v) => v.id !== video.id)];
        aiStatusText = data.cached
          ? '此影片已在雲端曲庫中，已直接為您開啟且不扣今日額度！'
          : 'AI 解析完成並已存入雲端曲庫，之後點開即可直接播放！';
        aiStatusKind = 'info';
        openWatch(video, { banner: aiStatusText });
        return;
      }
      render();
    } catch {
      aiAnalyzing = false;
      aiStatusText = '連線失敗，無法完成 AI 解析（本次未扣額度），請確認網路後重試。';
      aiStatusKind = 'bad';
      setBanner(aiStatusText, 'bad');
      render();
    }
  }

  async function deleteCloudVideoItem(id) {
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        setBanner('無法刪除這部雲端影片（可能沒有權限或已被刪除）。', 'bad');
        render();
        return;
      }
      cloudVideos = cloudVideos.filter((v) => v.id !== id);
      pendingDeleteId = '';
      setBanner('已從雲端曲庫移除該部影片。');
      render();
    } catch {
      setBanner('網路異常，未能刪除雲端影片。', 'bad');
      render();
    }
  }

  function renderVideoCard(v) {
    const isCustom = v.source === 'custom';
    const isCloud = v.source === 'cloud';
    const canDelete = isCustom || (isCloud && v.canDelete);
    const hasTimes = v.cues.some((c) => Number.isFinite(c.startSec));
    const confirming = pendingDeleteId === v.id;
    return `
      <article class="vid-card${isCloud ? ' is-cloud' : isCustom ? '' : ' is-demo'}">
        <div class="vid-card-head">
          <div>
            <h3 class="vid-card-title">${esc(v.title)}</h3>
            ${v.artist ? `<p class="vid-card-artist">${esc(v.artist)}</p>` : ''}
          </div>
          <span class="tag">${esc(levelLabel(lang, v.level))}</span>
        </div>
        <div class="vid-card-tags">
          ${isCloud ? '<span class="tag vid-tag-cloud">☁️ 雲端曲庫</span>' : ''}
          <span class="tag">${v.cues.length} 句歌詞</span>
          <span class="tag">${v.youtubeId ? 'YouTube 嵌入' : '內建朗讀示範'}</span>
          ${!hasTimes ? '<span class="tag">待對時</span>' : ''}
          ${(v.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
        </div>
        <div class="vid-card-actions">
          <button type="button" class="btn sm" data-vid-open="${esc(v.id)}">開始學習 →</button>
          ${isCustom ? `<button type="button" class="btn ghost sm" data-vid-edit="${esc(v.id)}">編輯</button>` : ''}
          ${isCustom && v.youtubeId ? `<button type="button" class="btn ghost sm" data-vid-sync="${esc(v.id)}">節拍對時</button>` : ''}
          ${isCloud && v.canRegenerate ? `<button type="button" class="btn ghost sm" data-vid-reanalyze="${esc(v.youtubeId)}" ${aiAnalyzing ? 'disabled' : ''}>重新解析</button>` : ''}
          ${canDelete
            ? confirming
              ? `<button type="button" class="btn ghost sm" data-vid-delete-confirm="${esc(v.id)}" data-vid-delete-source="${esc(v.source)}">確定刪除</button>
                 <button type="button" class="link-btn" data-vid-delete-cancel>取消</button>`
              : `<button type="button" class="link-btn" data-vid-delete="${esc(v.id)}">刪除</button>`
            : ''}
        </div>
      </article>`;
  }

  function renderCloudAiBox() {
    if (!isCloudOrigin) return '';
    if (!cloudVideoStatus.loaded) {
      return `<section class="card vid-ai-card" aria-label="AI 影片解析">
        <p class="setting-note">正在確認雲端曲庫與 AI 解析狀態…</p>
      </section>`;
    }
    if (!cloudVideoStatus.authenticated) {
      return `<section class="card vid-ai-card" aria-label="AI 影片解析">
        <div class="vid-ai-head">
          <h2>✨ AI 一鍵解析 YouTube 影片與雲端曲庫</h2>
          <span class="tag">需登入 Google</span>
        </div>
        <p class="setting-note">點右上角登入 Google 帳號後，只要貼上公開 YouTube 網址，Gemini 就會自動產生時間軸歌詞、漢字假名、中文翻譯與文法筆記，並永久存進雲端曲庫供日後直接播放（一般成員每日 3 首，已解析影片直接開啟不扣額度）。</p>
      </section>`;
    }
    const quotaText = cloudVideoStatus.unlimited
      ? '擁有者 · 每日無上限'
      : `今日剩餘 ${cloudVideoStatus.remainingToday ?? 0} / ${cloudVideoStatus.dailyLimit} 首`;
    const exhausted = !cloudVideoStatus.unlimited && (cloudVideoStatus.remainingToday ?? 0) <= 0;
    return `<section class="card vid-ai-card" aria-label="AI 影片解析">
      <div class="vid-ai-head">
        <h2>✨ AI 一鍵解析 YouTube 影片</h2>
        <span class="tag vid-ai-quota">${esc(quotaText)}</span>
      </div>
      <p class="setting-note">貼上公開 YouTube 網址，自動產生逐句時間軸、漢字振假名、繁體中文翻譯並存入雲端曲庫；已收錄的影片會直接秒開且不扣次數。</p>
      <div class="vid-ai-row">
        <input type="text" data-ai-url value="${esc(aiUrlInput)}" placeholder="貼上公開 YouTube 網址（例：https://www.youtube.com/watch?v=...）" ${aiAnalyzing ? 'disabled' : ''}>
        <button type="button" class="btn" data-ai-submit ${aiAnalyzing || !cloudVideoStatus.available ? 'disabled' : ''}>
          ${aiAnalyzing ? '⏳ 解析中…' : exhausted ? '檢查曲庫（今日額度已滿）' : '✨ AI 解析並加入曲庫'}
        </button>
      </div>
      ${!cloudVideoStatus.available ? '<p class="setting-note">尚未設定站台 GEMINI_API_KEY，暫時無法呼叫 AI 解析。</p>' : ''}
      ${aiStatusText ? `<p class="notice${aiStatusKind === 'bad' ? ' vid-notice-bad' : ''}" role="${aiStatusKind === 'bad' ? 'alert' : 'status'}">${esc(aiStatusText)}</p>` : ''}
    </section>`;
  }

  function renderListView() {
    const cloudSection = isCloudOrigin && cloudVideoStatus.authenticated
      ? `<div class="vid-sec-head">
           <h2>☁️ 雲端共享曲庫（解析一次，點開即播）</h2>
           <span class="setting-note">共 ${cloudVideos.length} 部</span>
         </div>
         ${cloudVideos.length
           ? `<div class="vid-grid">${cloudVideos.map(renderVideoCard).join('')}</div>`
           : '<div class="card"><p>雲端曲庫還是空的，直接在上方貼上第一支公開 YouTube 網址試試看吧！</p></div>'}`
      : '';

    const customSection = customVideos.length
      ? `<div class="vid-grid">${customVideos.map(renderVideoCard).join('')}</div>`
      : `<div class="card">
          <p>尚未匯入本機手動歌詞影片。若想自行貼 LRC／SRT 字幕，點下方「<strong>＋ 手動匯入歌詞（本機）</strong>」即可。</p>
        </div>`;

    return `
      ${renderBannerHtml()}
      ${renderCloudAiBox()}
      ${cloudSection}

      <div class="vid-toolbar">
        <div class="vid-toolbar-actions">
          <button type="button" class="btn ghost" data-vid-new>＋ 手動匯入歌詞（本機）</button>
          <button type="button" class="btn ghost" data-vid-import-json>匯入歌單 JSON</button>
          <button type="button" class="btn ghost" data-vid-export-json ${customVideos.length ? '' : 'disabled'}>匯出本機歌單</button>
          <input type="file" accept=".json,application/json" hidden data-vid-json-file>
        </div>
        <span class="setting-note">本機自訂影片：${customVideos.length} / 50 部</span>
      </div>

      <div class="vid-sec-head">
        <h2>本機手動匯入（僅存於此瀏覽器）</h2>
      </div>
      ${customSection}

      <div class="vid-sec-head">
        <h2>內建示範教材（免版權、離線可用）</h2>
      </div>
      <div class="vid-grid">
        ${builtinVideos.map(renderVideoCard).join('')}
      </div>
    `;
  }

  function renderWatchView() {
    const v = currentVideo;
    const hasTimes = v.cues.some((c) => Number.isFinite(c.startSec));
    const currentLoopable = hasLoopableRange(v.cues[activeCueIdx]);
    const ratesHtml = PLAYBACK_RATES.map((r) => `
      <button type="button" class="chip sm${uiPrefs.rate === r ? ' on' : ''}" data-vid-rate="${r}" aria-pressed="${uiPrefs.rate === r}">${r}x</button>`).join('');

    const cuesHtml = v.cues.map((cue, idx) => {
      const revealed = revealedCues.has(idx);
      const blurred = Boolean(uiPrefs.blindMode && !revealed);
      return `
        <li class="vid-cue${idx === activeCueIdx ? ' is-active' : ''}${uiPrefs.blindMode && revealed ? ' is-revealed' : ''}" data-cue-idx="${idx}"${idx === activeCueIdx ? ' aria-current="true"' : ''}>
          <div class="vid-cue-top">
            <button type="button" class="vid-cue-jump" data-vid-jump="${idx}">
              ▶ ${Number.isFinite(cue.startSec) ? esc(formatTimestamp(cue.startSec)) : `#${idx + 1}`}
            </button>
            <div class="vid-cue-tools">
              <button type="button" class="link-btn" data-vid-reveal="${idx}" aria-pressed="${revealed}" ${uiPrefs.blindMode ? '' : 'hidden'}>${revealed ? '隱藏這句' : '顯示這句'}</button>
              <button type="button" class="speak" data-speak="${esc(lang === 'ja' ? (cue.reading || cue.text) : cue.text)}" data-speak-lang="${esc(lang)}" title="朗讀這一句" aria-label="朗讀這一句">${SPEAK_ICON}</button>
              <button type="button" class="btn ghost sm" data-vid-cue-speak="${idx}">🎤 跟讀</button>
            </div>
          </div>
          <p class="vid-cue-text${blurred ? ' vid-blur' : ''}" lang="${esc(lang)}">${renderCueBodyHtml(cue, idx, lang, blurred)}</p>
          ${cue.zh ? `<p class="vid-cue-zh${blurred ? ' vid-blur' : ''}"${uiPrefs.showZh ? '' : ' hidden'}>${esc(cue.zh)}</p>` : ''}
          ${cue.note ? `<p class="vid-cue-note">💡 ${esc(cue.note)}</p>` : ''}
        </li>`;
    }).join('');

    return `
      ${renderBannerHtml()}
      <div class="vid-top-bar">
        <div class="vid-top-meta">
          <button type="button" class="btn ghost sm" data-vid-back>← 所有影片</button>
          <h2 class="vid-top-title">${esc(v.title)}</h2>
          <span class="tag">${esc(levelLabel(lang, v.level))}</span>
        </div>
        <div class="actions">
          ${v.source === 'custom' ? `<button type="button" class="btn ghost sm" data-vid-edit="${esc(v.id)}">編輯歌詞</button>` : ''}
          ${v.source === 'custom' && v.youtubeId ? `<button type="button" class="btn ghost sm" data-vid-sync="${esc(v.id)}">節拍對時</button>` : ''}
          ${v.source === 'cloud' && v.canRegenerate ? `<button type="button" class="btn ghost sm" data-vid-reanalyze="${esc(v.youtubeId)}" ${aiAnalyzing ? 'disabled' : ''}>🔄 AI 重新解析</button>` : ''}
          ${hasTimes ? '<button type="button" class="btn ghost sm" data-vid-export-lrc>匯出 LRC</button>' : ''}
        </div>
      </div>

      ${!hasTimes && v.source === 'custom'
        ? '<div class="notice" role="status">這支影片的歌詞還沒有時間軸，建議先點右上角「節拍對時」，邊播邊按 Enter 標記每句起點。</div>'
        : ''}

      <div class="vid-workspace">
        <div class="vid-left">
          <section class="card vid-player-card" aria-label="影片播放與控制">
            <div class="vid-stage" data-vid-stage>
              ${v.youtubeId ? '' : renderDemoStageHtml(v.cues[activeCueIdx])}
            </div>
            <p class="notice" data-vid-player-notice hidden role="status"></p>

            <div class="vid-controls">
              <button type="button" class="btn ghost sm" data-vid-prev>⏮ 上一句</button>
              <button type="button" class="btn sm" data-vid-toggle aria-pressed="false">▶ 播放</button>
              <button type="button" class="btn ghost sm" data-vid-next>⏭ 下一句</button>
              <button type="button" class="chip sm" data-vid-loop aria-pressed="false" ${currentLoopable ? '' : 'disabled'}>🔁 單句循環</button>
              <span class="vid-time-pill" data-vid-time>00:00</span>
            </div>

            <div class="vid-rates">
              <span class="vid-toggles-label">語速</span>
              ${ratesHtml}
            </div>

            <div class="vid-toggles">
              <span class="vid-toggles-label">顯示</span>
              ${lang === 'ja' ? `<button type="button" class="chip sm${uiPrefs.showRuby ? ' on' : ''}" data-vid-opt="showRuby" aria-pressed="${uiPrefs.showRuby}">標假名</button>` : ''}
              <button type="button" class="chip sm${uiPrefs.showZh ? ' on' : ''}" data-vid-opt="showZh" aria-pressed="${uiPrefs.showZh}">顯示中文</button>
              <button type="button" class="chip sm${uiPrefs.blindMode ? ' on' : ''}" data-vid-opt="blindMode" aria-pressed="${uiPrefs.blindMode}">盲聽遮罩</button>
              <button type="button" class="chip sm${uiPrefs.autoScroll ? ' on' : ''}" data-vid-opt="autoScroll" aria-pressed="${uiPrefs.autoScroll}">自動捲動</button>
            </div>

            <p class="vid-shortcuts">快捷鍵：<kbd>Space</kbd> 播放暫停 · <kbd>R</kbd> 重播本句 · <kbd>L</kbd> 單句循環 · <kbd>←</kbd>/<kbd>→</kbd> 上下一句</p>
          </section>

          <section class="card vid-active-panel" data-vid-active-panel aria-label="當前句與單句跟讀"></section>
          <section class="card vid-lookup-card" data-vid-lookup-box aria-label="點詞查字典與收藏" aria-live="polite"></section>
        </div>

        <section class="card vid-lyrics-card" aria-label="逐句歌詞時間軸">
          <div class="vid-lyrics-head">
            <h2>逐句歌詞（點時間碼即跳播）</h2>
            <span class="setting-note">${v.cues.length} 句</span>
          </div>
          <ol class="vid-cues${uiPrefs.showRuby ? '' : ' hide-ruby'}" data-vid-cues>
            ${cuesHtml}
          </ol>
        </section>
      </div>
    `;
  }

  function renderEditorView() {
    const d = editorDraft;
    const ytId = extractYoutubeId(d.youtubeInput);
    const parsed = parseLyricsInput(d.lyricsText);
    const ytStatus = !d.youtubeInput.trim()
      ? '<span class="vid-preview-pill">請貼上 YouTube 影片網址或 11 碼 ID</span>'
      : ytId
        ? `<span class="vid-preview-pill is-ok">✓ 有效 YouTube ID：${esc(ytId)}</span>`
        : '<span class="vid-preview-pill is-bad">✕ 無法辨識 YouTube 網址（請使用 youtube.com 或 youtu.be 連結）</span>';

    const lyricsStatus = !parsed.cues.length
      ? '<span class="vid-preview-pill">尚未偵測到歌詞</span>'
      : parsed.hasTimestamps
        ? `<span class="vid-preview-pill is-ok">✓ 偵測到 ${parsed.format.toUpperCase()} 格式 · 共 ${parsed.cues.length} 句（含時間軸）</span>`
        : `<span class="vid-preview-pill">純歌詞 · 共 ${parsed.cues.length} 句（儲存後可用節拍對時器打時間軸）</span>`;

    return `
      <div class="vid-top-bar">
        <div class="vid-top-meta">
          <button type="button" class="btn ghost sm" data-vid-back>← 返回列表</button>
          <h2 class="vid-top-title">${d.id ? '編輯自訂影片' : '匯入 YouTube 影片與歌詞'}</h2>
        </div>
      </div>

      ${renderBannerHtml()}

      <section class="card vid-form-card" aria-label="匯入與編輯表單">
        <div class="vid-field">
          <label for="vid-yt-url">1. YouTube 網址或影片 ID（必填）</label>
          <input id="vid-yt-url" type="text" data-ed-field="youtubeInput" value="${esc(d.youtubeInput)}"
                 placeholder="例如：https://www.youtube.com/watch?v=CkvWJNt77mU 或 https://youtu.be/...">
          <div data-ed-yt-status>${ytStatus}</div>
        </div>

        <div class="vid-form-grid">
          <div class="vid-field">
            <label for="vid-title">2. 標題（必填）</label>
            <input id="vid-title" type="text" data-ed-field="title" value="${esc(d.title)}" placeholder="例如：晴る / ヨルシカ">
          </div>
          <div class="vid-field">
            <label for="vid-artist">歌手／頻道（選填）</label>
            <input id="vid-artist" type="text" data-ed-field="artist" value="${esc(d.artist)}" placeholder="例如：ヨルシカ">
          </div>
        </div>

        <div class="vid-form-grid">
          <div class="vid-field">
            <label for="vid-level">難度分級</label>
            <select id="vid-level" data-ed-field="level">
              ${[1, 2, 3, 4, 5].map((lv) => `<option value="${lv}"${Number(d.level) === lv ? ' selected' : ''}>${esc(levelLabel(lang, lv))}</option>`).join('')}
            </select>
          </div>
          <div class="vid-field">
            <label for="vid-file-btn">從電腦載入字幕檔（選填，上限 500 KB）</label>
            <div class="actions">
              <button id="vid-file-btn" type="button" class="btn ghost sm" data-ed-load-file>選擇 .lrc / .srt / .txt 檔</button>
              <input type="file" accept=".lrc,.srt,.txt,text/plain" hidden data-ed-file-input>
            </div>
          </div>
        </div>

        <div class="vid-field">
          <label for="vid-lyrics">3. 歌詞與時間軸（支援 LRC、SRT、簡易雙語或純歌詞）</label>
          <textarea id="vid-lyrics" data-ed-field="lyricsText" placeholder="[00:12.40] 貴方(あなた)の風(かぜ)になるように | 願化作吹拂著你的風 | 文法備註&#10;[00:18.00] 晴(は)るる空(そら)に花(はな)を咲(さ)かせて | 在放晴的天空綻放花朵">${esc(d.lyricsText)}</textarea>
          <div data-ed-lyrics-status>${lyricsStatus}</div>
          <p class="setting-note">提示：用 <code>漢字(かな)</code> 可自動產生假名標註；用 <code>|</code> 分隔可加上中文翻譯與文法筆記；沒有時間碼也沒關係，儲存後點「進入節拍對時」就能邊聽邊按 Enter 標時間。</p>
        </div>

        <div class="actions">
          <button type="button" class="btn" data-ed-save="watch">儲存並開始學習</button>
          <button type="button" class="btn ghost" data-ed-save="sync">儲存並進入節拍對時</button>
          <button type="button" class="link-btn" data-vid-back>取消</button>
        </div>
      </section>
    `;
  }

  function renderSyncView() {
    const v = currentVideo;
    const markedCount = syncCues.filter((c) => Number.isFinite(c.startSec)).length;
    const cuesHtml = syncCues.map((cue, idx) => {
      const cls = idx === syncCursor
        ? ' is-sync-next'
        : Number.isFinite(cue.startSec)
          ? ' is-sync-done'
          : '';
      return `
        <li class="vid-cue${cls}" data-sync-idx="${idx}">
          <div class="vid-cue-top">
            <span class="vid-cue-jump">${Number.isFinite(cue.startSec) ? esc(formatTimestamp(cue.startSec, { decimals: 2 })) : `#${idx + 1} 待標記`}</span>
            ${idx === syncCursor ? '<span class="tag">← 下一句（按 Enter 標記）</span>' : ''}
          </div>
          <p class="vid-cue-text" lang="${esc(lang)}">${esc(cue.text)}</p>
          ${cue.zh ? `<p class="vid-cue-zh">${esc(cue.zh)}</p>` : ''}
        </li>`;
    }).join('');

    return `
      ${renderBannerHtml()}
      <div class="vid-top-bar">
        <div class="vid-top-meta">
          <button type="button" class="btn ghost sm" data-sync-cancel>← 返回學習頁</button>
          <h2 class="vid-top-title">節拍對時器 · ${esc(v.title)}</h2>
        </div>
        <div class="actions">
          <button type="button" class="btn sm" data-sync-save ${markedCount ? '' : 'disabled'}>💾 儲存時間軸（已標 ${markedCount}/${syncCues.length}）</button>
        </div>
      </div>

      <p class="notice" data-sync-notice ${syncNotice ? '' : 'hidden'} role="status">${esc(syncNotice)}</p>

      <div class="vid-workspace">
        <div class="vid-left">
          <section class="card vid-player-card" aria-label="節拍對時播放器">
            <div class="vid-stage" data-vid-stage></div>
            <p class="notice" data-vid-player-notice hidden role="status"></p>
            <div class="vid-controls">
              <button type="button" class="btn sm" data-vid-toggle aria-pressed="false">▶ 播放影片</button>
              <button type="button" class="btn ghost sm" data-sync-rewind>↺ 倒轉 5 秒</button>
              <span class="vid-time-pill" data-sync-clock>00:00.00</span>
            </div>
            <div class="vid-sync-bar">
              <button type="button" class="btn" data-sync-mark ${!activePlayer || syncCursor >= syncCues.length ? 'disabled' : ''}>📍 標記這一句開頭（Enter）</button>
              <button type="button" class="btn ghost sm" data-sync-undo ${syncCursor <= 0 ? 'disabled' : ''}>↩ 退回上一句</button>
              <button type="button" class="link-btn" data-sync-clear>全部清空重標</button>
            </div>
            <p class="vid-shortcuts">播放影片後，每當唱到「高亮那一句」開頭就按一次 <kbd>Enter</kbd>，標完按右上角「儲存時間軸」。未標記的句子會完整保留不會遺失。</p>
          </section>
        </div>

        <section class="card vid-lyrics-card" aria-label="待標記歌詞清單">
          <div class="vid-lyrics-head">
            <h2>待標記歌詞（${markedCount} / ${syncCues.length}）</h2>
          </div>
          <ol class="vid-cues" data-sync-list>${cuesHtml}</ol>
        </section>
      </div>
    `;
  }

  function updateSyncListUi() {
    const list = mount.querySelector('[data-sync-list]');
    if (!list) return;
    const markedCount = syncCues.filter((c) => Number.isFinite(c.startSec)).length;
    const saveBtn = mount.querySelector('[data-sync-save]');
    if (saveBtn) {
      saveBtn.textContent = `💾 儲存時間軸（已標 ${markedCount}/${syncCues.length}）`;
      saveBtn.disabled = markedCount === 0;
    }
    const markBtn = mount.querySelector('[data-sync-mark]');
    if (markBtn) markBtn.disabled = !activePlayer || syncCursor >= syncCues.length;
    const undoBtn = mount.querySelector('[data-sync-undo]');
    if (undoBtn) undoBtn.disabled = syncCursor <= 0;
    const head = mount.querySelector('.vid-lyrics-head h2');
    if (head) head.textContent = `待標記歌詞（${markedCount} / ${syncCues.length}）`;
    const noticeEl = mount.querySelector('[data-sync-notice]');
    if (noticeEl) {
      noticeEl.textContent = syncNotice;
      noticeEl.hidden = !syncNotice;
    }

    list.querySelectorAll('.vid-cue').forEach((li) => {
      const idx = Number(li.dataset.syncIdx);
      const cue = syncCues[idx];
      li.classList.toggle('is-sync-next', idx === syncCursor);
      li.classList.toggle('is-sync-done', idx !== syncCursor && Number.isFinite(cue?.startSec));
      const jump = li.querySelector('.vid-cue-jump');
      if (jump) {
        jump.textContent = Number.isFinite(cue?.startSec)
          ? formatTimestamp(cue.startSec, { decimals: 2 })
          : `#${idx + 1} 待標記`;
      }
      const existingTag = li.querySelector('.tag');
      if (idx === syncCursor && !existingTag) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = '← 下一句（按 Enter 標記）';
        li.querySelector('.vid-cue-top')?.appendChild(tag);
      } else if (idx !== syncCursor && existingTag) {
        existingTag.remove();
      }
    });
    const nextEl = list.querySelector(`.vid-cue[data-sync-idx="${syncCursor}"]`);
    nextEl?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  function render() {
    if (view === 'list') {
      teardownSession();
      mount.innerHTML = renderListView();
    } else if (view === 'watch') {
      mount.innerHTML = renderWatchView();
      updateActivePanel();
      updateLookupPanel();
      void mountPlayerForCurrentVideo();
    } else if (view === 'editor') {
      teardownSession();
      mount.innerHTML = renderEditorView();
    } else if (view === 'sync') {
      resetSpeakingState();
      mount.innerHTML = renderSyncView();
      void mountPlayerForCurrentVideo();
    }
  }

  function openWatch(video, { banner = '' } = {}) {
    if (!video) return;
    teardownSession();
    editorDraft = null;
    currentVideo = video;
    activeCueIdx = 0;
    currentSec = video.cues[0]?.startSec ?? 0;
    setBanner(banner);
    view = 'watch';
    render();
  }

  function openEditor(video = null) {
    teardownSession();
    setBanner('');
    pendingDeleteId = '';
    editorDraft = video
      ? {
        id: video.id,
        youtubeInput: video.youtubeId,
        title: video.title,
        artist: video.artist || '',
        level: video.level || 1,
        tags: Array.isArray(video.tags) ? [...video.tags] : [],
        lyricsText: serializeCuesForEditor(video.cues),
      }
      : {
        id: '',
        youtubeInput: '',
        title: '',
        artist: '',
        level: 1,
        tags: [],
        lyricsText: '',
      };
    view = 'editor';
    render();
  }

  function openSync(video) {
    if (!video || !video.youtubeId) return;
    teardownSession();
    editorDraft = null;
    currentVideo = video;
    currentSec = 0;
    activeCueIdx = 0;
    syncNotice = '';
    syncCues = video.cues.map((c) => ({ ...c }));
    const firstUnmarked = syncCues.findIndex((c) => !Number.isFinite(c.startSec));
    syncCursor = firstUnmarked >= 0 ? firstUnmarked : 0;
    view = 'sync';
    render();
  }

  function markSyncPoint() {
    if (view !== 'sync' || syncCursor >= syncCues.length) return;
    if (!activePlayer) {
      syncNotice = '播放器尚未就緒，請稍候片刻再標記時間點。';
      updateSyncListUi();
      return;
    }
    const t = Math.round((activePlayer.getCurrentTime() ?? currentSec) * 1000) / 1000;
    const prevCue = syncCursor > 0 ? syncCues[syncCursor - 1] : null;
    if (prevCue && Number.isFinite(prevCue.startSec) && t < prevCue.startSec) {
      syncNotice = `提醒：第 ${syncCursor + 1} 句標記時間（${formatTimestamp(t, { decimals: 2 })}）早於上一句（${formatTimestamp(prevCue.startSec, { decimals: 2 })}），若標錯可點「退回上一句」重標。`;
    } else {
      syncNotice = '';
    }
    syncCues[syncCursor].startSec = t;
    syncCues[syncCursor].endSec = null;
    syncCursor += 1;
    updateSyncListUi();
  }

  function undoSyncPoint() {
    if (view !== 'sync' || syncCursor <= 0) return;
    syncCursor -= 1;
    syncCues[syncCursor].startSec = null;
    syncCues[syncCursor].endSec = null;
    syncNotice = '';
    updateSyncListUi();
  }

  /* ── 鍵盤快捷鍵（絕不攔截輸入框、組字中、長按連發與修飾鍵） ── */
  function handleKeyDown(event) {
    if (event.repeat || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;

    const targetTag = event.target?.tagName;
    if (view === 'watch' && currentVideo) {
      if (event.code === 'Space' && !['BUTTON', 'A', 'SUMMARY'].includes(targetTag)) {
        event.preventDefault();
        activePlayer?.toggle();
        return;
      }
      if (event.code === 'KeyR') {
        event.preventDefault();
        jumpToCue(activeCueIdx, { autoplay: true });
        return;
      }
      if (event.code === 'KeyL') {
        const cue = currentVideo.cues[activeCueIdx];
        if (!hasLoopableRange(cue)) return;
        event.preventDefault();
        loopEnabled = !loopEnabled;
        if (loopEnabled && (currentSec < cue.startSec || currentSec >= cue.endSec)) {
          lastLoopJumpAt = 0;
          activePlayer?.seekTo(cue.startSec, { autoplay: playerState === 'playing' });
        }
        updateLoopButtonUi();
        return;
      }
      if (event.code === 'ArrowLeft') {
        event.preventDefault();
        jumpToCue(activeCueIdx - 1, { autoplay: true });
        return;
      }
      if (event.code === 'ArrowRight') {
        event.preventDefault();
        jumpToCue(activeCueIdx + 1, { autoplay: true });
      }
    } else if (view === 'sync' && currentVideo) {
      if (event.code === 'Enter' && !['BUTTON', 'A', 'SUMMARY'].includes(targetTag)) {
        event.preventDefault();
        markSyncPoint();
      } else if (event.code === 'Backspace' && !['BUTTON', 'A', 'SUMMARY'].includes(targetTag)) {
        event.preventDefault();
        undoSyncPoint();
      }
    }
  }

  document.addEventListener('keydown', handleKeyDown);
  window.addEventListener('pagehide', teardownSession);

  /* ── 事件委派 ── */
  mount.addEventListener('click', (event) => {
    const target = event.target;

    /* 列表操作 */
    if (target.closest('[data-vid-new]')) {
      openEditor(null);
      return;
    }
    const openBtn = target.closest('[data-vid-open]');
    if (openBtn) {
      openWatch(findVideoById(openBtn.dataset.vidOpen));
      return;
    }
    const editBtn = target.closest('[data-vid-edit]');
    if (editBtn) {
      openEditor(findVideoById(editBtn.dataset.vidEdit));
      return;
    }
    const syncBtn = target.closest('[data-vid-sync]');
    if (syncBtn) {
      openSync(findVideoById(syncBtn.dataset.vidSync));
      return;
    }
    const delBtn = target.closest('[data-vid-delete]');
    if (delBtn) {
      pendingDeleteId = delBtn.dataset.vidDelete;
      render();
      return;
    }
    if (target.closest('[data-vid-delete-cancel]')) {
      pendingDeleteId = '';
      render();
      return;
    }
    const delConfirm = target.closest('[data-vid-delete-confirm]');
    if (delConfirm) {
      if (delConfirm.dataset.vidDeleteSource === 'cloud') {
        void deleteCloudVideoItem(delConfirm.dataset.vidDeleteConfirm);
        return;
      }
      const res = deleteCustomVideo(delConfirm.dataset.vidDeleteConfirm);
      pendingDeleteId = '';
      customVideos = loadCustomVideos(lang);
      setBanner(res.ok ? '已刪除該部自訂影片。' : res.error, res.ok ? 'info' : 'bad');
      render();
      return;
    }
    if (target.closest('[data-ai-submit]')) {
      const inputEl = mount.querySelector('[data-ai-url]');
      if (inputEl) aiUrlInput = inputEl.value;
      void runAiAnalyze(aiUrlInput, { force: false });
      return;
    }
    const reanalyzeBtn = target.closest('[data-vid-reanalyze]');
    if (reanalyzeBtn) {
      void runAiAnalyze(reanalyzeBtn.dataset.vidReanalyze, { force: true });
      return;
    }
    if (target.closest('[data-vid-export-json]')) {
      downloadTextFile(`lang-learn-videos-${lang}.json`, exportCustomVideosJson(lang), 'application/json;charset=utf-8');
      setBanner('已匯出你的個人影片歌單 JSON。');
      render();
      return;
    }
    if (target.closest('[data-vid-import-json]')) {
      mount.querySelector('[data-vid-json-file]')?.click();
      return;
    }

    /* 返回列表 */
    if (target.closest('[data-vid-back]')) {
      editorDraft = null;
      view = 'list';
      setBanner('');
      render();
      return;
    }

    /* 播放控制 */
    if (target.closest('[data-vid-toggle]')) {
      activePlayer?.toggle();
      return;
    }
    if (target.closest('[data-vid-prev]')) {
      jumpToCue(activeCueIdx - 1, { autoplay: true });
      return;
    }
    if (target.closest('[data-vid-next]')) {
      jumpToCue(activeCueIdx + 1, { autoplay: true });
      return;
    }
    if (target.closest('[data-vid-loop]') && currentVideo) {
      const cue = currentVideo.cues[activeCueIdx];
      if (!hasLoopableRange(cue)) return;
      loopEnabled = !loopEnabled;
      if (loopEnabled && (currentSec < cue.startSec || currentSec >= cue.endSec)) {
        lastLoopJumpAt = 0;
        activePlayer?.seekTo(cue.startSec, { autoplay: playerState === 'playing' });
      }
      updateLoopButtonUi();
      return;
    }
    const rateBtn = target.closest('[data-vid-rate]');
    if (rateBtn) {
      const rate = Number(rateBtn.dataset.vidRate);
      if (PLAYBACK_RATES.includes(rate)) {
        uiPrefs = { ...uiPrefs, rate };
        saveVideoUiPrefs(uiPrefs);
        activePlayer?.setPlaybackRate(rate);
        mount.querySelectorAll('[data-vid-rate]').forEach((b) => {
          const on = Number(b.dataset.vidRate) === rate;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', String(on));
        });
      }
      return;
    }
    const optBtn = target.closest('[data-vid-opt]');
    if (optBtn) {
      const key = optBtn.dataset.vidOpt;
      if (key in uiPrefs) {
        uiPrefs = { ...uiPrefs, [key]: !uiPrefs[key] };
        saveVideoUiPrefs(uiPrefs);
        if (key === 'blindMode' && !uiPrefs.blindMode) revealedCues.clear();
        optBtn.classList.toggle('on', uiPrefs[key]);
        optBtn.setAttribute('aria-pressed', String(uiPrefs[key]));
        applyLyricsDisplayClasses();
      }
      return;
    }

    /* 跳句、盲聽揭曉、單句朗讀 */
    const jumpBtn = target.closest('[data-vid-jump]');
    if (jumpBtn) {
      jumpToCue(Number(jumpBtn.dataset.vidJump), { autoplay: true });
      return;
    }
    const revealBtn = target.closest('[data-vid-reveal]');
    if (revealBtn) {
      const idx = Number(revealBtn.dataset.vidReveal);
      if (revealedCues.has(idx)) revealedCues.delete(idx);
      else revealedCues.add(idx);
      applyLyricsDisplayClasses();
      return;
    }
    const speakBtn = target.closest('[data-speak]');
    if (speakBtn) {
      activePlayer?.pause();
      speak(speakBtn.dataset.speak, speakBtn.dataset.speakLang || lang, { el: speakBtn });
      return;
    }
    if (target.closest('[data-vid-tts-active]') && currentVideo) {
      const cue = currentVideo.cues[activeCueIdx];
      if (cue) {
        activePlayer?.pause();
        speak(lang === 'ja' ? (cue.reading || cue.text) : cue.text, lang, {
          el: target.closest('button'),
          rate: uiPrefs.rate,
        });
      }
      return;
    }

    /* 點詞查字典與一鍵收藏單字簿 */
    const lookupBtn = target.closest('[data-vid-lookup]');
    if (lookupBtn && currentVideo) {
      const [idxStr, atStr] = lookupBtn.dataset.vidLookup.split(':');
      const idx = Number(idxStr);
      if (isCueBlurred(idx)) return;
      const cue = currentVideo.cues[idx];
      if (!cue) return;
      const chunk = lookupBtn.dataset.chunk || '';
      const reading = lookupBtn.dataset.chunkReading || '';
      const word = lookupWord(wordIndex, cue.text, Number(atStr), chunk, reading);
      const kanjiItems = lookupKanji(kanji, chunk);
      lookupState = { chunk, reading, word, kanjiItems };
      updateLookupPanel();
      scrollPanelOnMobile('[data-vid-lookup-box]');
      return;
    }
    if (target.closest('[data-vid-lookup-close]')) {
      lookupState = null;
      updateLookupPanel();
      return;
    }
    const favBtn = target.closest('[data-vid-fav]');
    if (favBtn && libraryService) {
      const wordId = favBtn.dataset.vidFav;
      if (!wordId || favoriteSavingId) return;
      favoriteSavingId = wordId;
      updateLookupPanel();
      void libraryService.toggleFavorite(wordId).then(() => libraryService.snapshot()).then((snap) => {
        const ids = snap?.books?.[FAVORITES_BOOK_ID]?.wordIds;
        favoriteIds = new Set(Array.isArray(ids) ? ids : []);
        favoriteSavingId = '';
        updateLookupPanel();
      }).catch(() => {
        favoriteSavingId = '';
        updateLookupPanel();
      });
      return;
    }

    /* 單句口說跟讀 */
    if (target.closest('[data-vid-open-speak]')) {
      speakOpen = !speakOpen;
      if (!speakOpen) resetSpeakingState();
      else activePlayer?.pause();
      updateActivePanel();
      return;
    }
    const cueSpeakBtn = target.closest('[data-vid-cue-speak]');
    if (cueSpeakBtn && currentVideo) {
      const idx = Number(cueSpeakBtn.dataset.vidCueSpeak);
      activeCueIdx = idx;
      speakOpen = true;
      activePlayer?.pause();
      resetSpeakingState();
      highlightActiveCue({ scroll: false });
      scrollPanelOnMobile('[data-vid-active-panel]');
      return;
    }
    if (target.closest('[data-vid-speak-close]')) {
      speakOpen = false;
      resetSpeakingState();
      updateActivePanel();
      return;
    }
    if (target.closest('[data-vid-speak-mic]')) {
      if (speakListening) stopCueSpeaking({ keepSession: true });
      else void startCueSpeaking();
      return;
    }
    if (target.closest('[data-vid-speak-sample]') && currentVideo) {
      const cue = currentVideo.cues[activeCueIdx];
      if (cue) speak(lang === 'ja' ? (cue.reading || cue.text) : cue.text, lang, { rate: 0.65 });
      return;
    }
    if (target.closest('[data-vid-speak-replay]') && speakAudioUrl) {
      stopReplayAudio();
      activeReplayAudio = new Audio(speakAudioUrl);
      activeReplayAudio.addEventListener('ended', () => { activeReplayAudio = null; }, { once: true });
      activeReplayAudio.play().catch(() => { activeReplayAudio = null; });
      return;
    }
    const engBtn = target.closest('[data-vid-speak-engine]');
    if (engBtn) {
      speakEngine = engBtn.dataset.vidSpeakEngine === 'cloud' ? 'cloud' : 'browser';
      resetSpeakingState();
      updateActivePanel();
      return;
    }

    /* 匯出單首 LRC */
    if (target.closest('[data-vid-export-lrc]') && currentVideo) {
      const lrc = exportCuesToLrc(currentVideo.cues, { title: currentVideo.title, artist: currentVideo.artist });
      const safeName = (currentVideo.title || 'lyrics').replace(/[\\/:*?"<>|]/g, '_').slice(0, 48);
      downloadTextFile(`${safeName}.lrc`, lrc);
      return;
    }

    /* 編輯器操作 */
    if (target.closest('[data-ed-load-file]')) {
      mount.querySelector('[data-ed-file-input]')?.click();
      return;
    }
    const saveBtn = target.closest('[data-ed-save]');
    if (saveBtn && editorDraft) {
      const mode = saveBtn.dataset.edSave;
      const ytId = extractYoutubeId(editorDraft.youtubeInput);
      const parsed = parseLyricsInput(editorDraft.lyricsText);
      const title = (editorDraft.title || parsed.meta.title || '').trim();
      const artist = (editorDraft.artist || parsed.meta.artist || '').trim();
      if (!ytId) {
        setBanner('請貼上有效的 YouTube 網址或 11 碼影片 ID。', 'bad');
        render();
        return;
      }
      if (!title) {
        setBanner('請輸入這支影片的標題。', 'bad');
        render();
        return;
      }
      if (!parsed.cues.length) {
        setBanner('請至少輸入一句歌詞。', 'bad');
        render();
        return;
      }
      const saved = saveCustomVideo({
        id: editorDraft.id || `custom-${Date.now()}`,
        youtubeId: ytId,
        title,
        artist,
        level: Number(editorDraft.level) || 1,
        tags: editorDraft.tags || [],
        cues: parsed.cues,
      }, { lang });
      if (!saved.ok) {
        setBanner(saved.error, 'bad');
        render();
        return;
      }
      customVideos = loadCustomVideos(lang);
      if (mode === 'sync') openSync(saved.video);
      else openWatch(saved.video);
      return;
    }

    /* Tap-to-Sync 操作 */
    if (target.closest('[data-sync-mark]')) {
      markSyncPoint();
      return;
    }
    if (target.closest('[data-sync-undo]')) {
      undoSyncPoint();
      return;
    }
    if (target.closest('[data-sync-clear]')) {
      syncCues = syncCues.map((c) => ({ ...c, startSec: null, endSec: null }));
      syncCursor = 0;
      syncNotice = '';
      updateSyncListUi();
      return;
    }
    if (target.closest('[data-sync-rewind]')) {
      const prev = Math.max(0, (activePlayer?.getCurrentTime?.() ?? currentSec) - 5);
      activePlayer?.seekTo(prev, { autoplay: true });
      return;
    }
    if (target.closest('[data-sync-cancel]') && currentVideo) {
      openWatch(currentVideo);
      return;
    }
    if (target.closest('[data-sync-save]') && currentVideo) {
      const merged = finalizeTimedCues(syncCues, { preserveOrder: true });
      const saved = saveCustomVideo({ ...currentVideo, cues: merged }, { lang });
      if (!saved.ok) {
        syncNotice = saved.error || '儲存時間軸失敗，請稍後再試。';
        updateSyncListUi();
        return;
      }
      customVideos = loadCustomVideos(lang);
      openWatch(saved.video);
    }
  });

  /* 編輯器與 AI 輸入即時預覽 */
  mount.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target?.matches?.('[data-ai-url]')) {
      event.preventDefault();
      aiUrlInput = event.target.value;
      void runAiAnalyze(aiUrlInput, { force: false });
    }
  });

  mount.addEventListener('input', (event) => {
    if (event.target?.matches?.('[data-ai-url]')) {
      aiUrlInput = event.target.value;
      return;
    }
    const field = event.target?.dataset?.edField;
    if (!field || !editorDraft) return;
    editorDraft[field] = event.target.value;

    if (field === 'youtubeInput') {
      const ytId = extractYoutubeId(editorDraft.youtubeInput);
      const box = mount.querySelector('[data-ed-yt-status]');
      if (box) {
        box.innerHTML = !editorDraft.youtubeInput.trim()
          ? '<span class="vid-preview-pill">請貼上 YouTube 影片網址或 11 碼 ID</span>'
          : ytId
            ? `<span class="vid-preview-pill is-ok">✓ 有效 YouTube ID：${esc(ytId)}</span>`
            : '<span class="vid-preview-pill is-bad">✕ 無法辨識 YouTube 網址（請使用 youtube.com 或 youtu.be 連結）</span>';
      }
    } else if (field === 'lyricsText') {
      const parsed = parseLyricsInput(editorDraft.lyricsText);
      const box = mount.querySelector('[data-ed-lyrics-status]');
      if (box) {
        box.innerHTML = !parsed.cues.length
          ? '<span class="vid-preview-pill">尚未偵測到歌詞</span>'
          : parsed.hasTimestamps
            ? `<span class="vid-preview-pill is-ok">✓ 偵測到 ${parsed.format.toUpperCase()} 格式 · 共 ${parsed.cues.length} 句（含時間軸）</span>`
            : `<span class="vid-preview-pill">純歌詞 · 共 ${parsed.cues.length} 句（儲存後可用節拍對時器打時間軸）</span>`;
      }
      if (!editorDraft.title && parsed.meta.title) {
        editorDraft.title = parsed.meta.title;
        const titleInput = mount.querySelector('#vid-title');
        if (titleInput) titleInput.value = parsed.meta.title;
      }
      if (!editorDraft.artist && parsed.meta.artist) {
        editorDraft.artist = parsed.meta.artist;
        const artistInput = mount.querySelector('#vid-artist');
        if (artistInput) artistInput.value = parsed.meta.artist;
      }
    }
  });

  /* 檔案選擇（匯入歌單 JSON 或字幕檔；先檢檔案大小再讀檔並防跨視圖競態） */
  mount.addEventListener('change', async (event) => {
    const input = event.target;
    if (input?.matches?.('[data-vid-json-file]')) {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      if (file.size > MAX_JSON_FILE_BYTES) {
        setBanner('歌單檔案超過 2 MB 上限，已略過讀取。', 'bad');
        render();
        return;
      }
      const text = await file.text().catch(() => '');
      if (view !== 'list') return;
      const parsed = parseVideoBundleJson(text, { defaultLang: lang });
      if (!parsed.ok) {
        setBanner(parsed.error, 'bad');
        render();
        return;
      }
      const res = importCustomVideos(parsed.videos, { lang });
      customVideos = loadCustomVideos(lang);
      setBanner(res.ok
        ? `歌單匯入完成：新增 ${res.added} 部、更新 ${res.updated} 部${res.skipped ? `、略過 ${res.skipped} 部` : ''}。`
        : res.error, res.ok ? 'info' : 'bad');
      render();
      return;
    }
    if (input?.matches?.('[data-ed-file-input]') && editorDraft) {
      const file = input.files?.[0];
      const draftRef = editorDraft;
      input.value = '';
      if (!file) return;
      if (file.size > MAX_LYRICS_FILE_BYTES) {
        setBanner('字幕檔案超過 500 KB 上限，請挑選純文字字幕檔。', 'bad');
        render();
        return;
      }
      const text = (await file.text().catch(() => '')).slice(0, MAX_INPUT_CHARS);
      if (view !== 'editor' || editorDraft !== draftRef || !text.trim()) return;
      editorDraft.lyricsText = text;
      const parsed = parseLyricsInput(text);
      if (!editorDraft.title && parsed.meta.title) editorDraft.title = parsed.meta.title;
      if (!editorDraft.artist && parsed.meta.artist) editorDraft.artist = parsed.meta.artist;
      setBanner('');
      render();
    }
  });

  render();
}
