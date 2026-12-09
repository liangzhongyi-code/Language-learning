/**
 * 多鄰國風格英／日文口說關卡介面（層級 1 純前端 ＋ 層級 2 Cloudflare Workers AI Whisper 備援）。
 *
 * 辨識引擎選擇保存在獨立 localStorage 鍵（lang-learn.speaking.v1），不放進可攜偏好白名單：
 * 麥克風與辨識引擎屬於單台裝置能力，不應跟著備份搬移。
 *
 * 口說關卡不寫入測驗對錯紀錄，只呈現當次關卡進度與連勝，並誠實告知辨識結果的邊界。
 */

import {
  SPEAKING_COUNTS,
  buildSpeakingDeck,
  evaluateSpeakingAttempt,
  summarizeSpeakingQuest,
} from '../core/speaking-quest.js';
import { speak, cancel as cancelSpeech, applySpeechFallback, SPEAK_ICON } from './speech.js';
import { CLOUD_CONFIG } from '../config/cloud.js';
import { cloudMode } from '../core/cloud-origin.js';

const ENGINE_KEY = 'lang-learn.speaking.v1';
const MAX_RECORD_MS = 10000;

const MIC_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v5"/><path d="M8 22h8"/></svg>';
const STOP_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
const PLAY_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const SLOW_ICON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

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
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function loadEnginePref() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(ENGINE_KEY));
    return ['auto', 'browser', 'cloud', 'record'].includes(raw?.engine) ? raw.engine : 'auto';
  } catch {
    return 'auto';
  }
}

function saveEnginePref(engine) {
  try {
    window.localStorage.setItem(ENGINE_KEY, JSON.stringify({ engine }));
  } catch {
    /* 儲存不可用時僅維持當頁狀態 */
  }
}

const VERDICT_COPY = {
  perfect: '太棒了！辨識非常清楚，幾乎逐字對上。',
  good: '過關！辨識系統聽得懂你說的句子。',
  close: '很接近了！注意紅色標記的字詞，再聽一次慢速示範試試看。',
  retry: '辨識結果與原句差距較大，先點慢速朗讀跟著唸一遍。',
};

const ENGINE_LABELS = {
  auto: '自動（瀏覽器優先，必要時切換雲端 AI）',
  browser: '瀏覽器語音辨識（純前端免費）',
  cloud: '雲端 AI 辨識（Workers AI Whisper）',
  record: '只錄音自評（完全不上傳）',
};

/**
 * 初始化英／日文口說關卡頁。
 */
export function initSpeakingPage({ lang = 'ja', sentences = [], mount, noticeHost }) {
  applySpeechFallback(lang, noticeHost);

  const isCloudOrigin = cloudMode(window.location.origin, CLOUD_CONFIG) === 'cloud';
  const hasBrowserSpeech = Boolean(getRecognitionCtor());
  const hasRecorder = supportsMediaRecorder();

  let cloudStatus = {
    checked: !isCloudOrigin,
    available: false,
    authenticated: false,
    limitPerHour: 60,
  };

  let view = 'setup';
  const setup = {
    level: 'all',
    count: 8,
    engine: loadEnginePref(),
    showReading: true,
  };

  let deck = null;
  let cursor = 0;
  let streak = 0;
  let bestStreak = 0;
  let records = {};

  let listening = false;
  let transcribing = false;
  let liveTranscript = '';
  let statusText = '';
  let errorCode = '';
  let lastAttempt = null;
  let audioUrl = null;

  let activeRecognition = null;
  let activeRecorder = null;
  let activeStream = null;
  let activeTimer = null;
  let recordTick = null;
  let recordSec = 0;

  const availableLevels = [...new Set(sentences.map((s) => Number(s.level)).filter((n) => n >= 1))].sort((a, b) => a - b);

  function resolveEngine() {
    if (setup.engine === 'browser') return hasBrowserSpeech ? 'browser' : (hasRecorder ? 'record' : 'none');
    if (setup.engine === 'cloud') {
      if (isCloudOrigin && cloudStatus.available && cloudStatus.authenticated && hasRecorder) return 'cloud';
      return 'cloud-blocked';
    }
    if (setup.engine === 'record') return hasRecorder ? 'record' : 'none';
    /* auto 模式：優先瀏覽器，不支援時若雲端 AI 已登入則自動用雲端 AI，否則退回只錄音 */
    if (hasBrowserSpeech) return 'browser';
    if (isCloudOrigin && cloudStatus.available && cloudStatus.authenticated && hasRecorder) return 'cloud';
    if (hasRecorder) return 'record';
    return 'none';
  }

  function stopMedia() {
    if (activeTimer) {
      window.clearTimeout(activeTimer);
      activeTimer = null;
    }
    if (recordTick) {
      window.clearInterval(recordTick);
      recordTick = null;
    }
    try { activeRecognition?.abort(); } catch { /* 已停 */ }
    try { if (activeRecorder?.state === 'recording') activeRecorder.stop(); } catch { /* 已停 */ }
    activeStream?.getTracks().forEach((t) => t.stop());
    activeRecognition = null;
    activeRecorder = null;
    activeStream = null;
    listening = false;
  }

  function resetCardState() {
    stopMedia();
    cancelSpeech();
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      audioUrl = null;
    }
    transcribing = false;
    liveTranscript = '';
    statusText = '';
    errorCode = '';
    lastAttempt = null;
    recordSec = 0;
  }

  function startQuest(customItems = null) {
    resetCardState();
    if (Array.isArray(customItems) && customItems.length) {
      deck = {
        lang,
        level: setup.level,
        total: customItems.length,
        items: customItems.map((it, index) => ({ ...it, index })),
      };
    } else {
      deck = buildSpeakingDeck({ lang, sentences, level: setup.level, count: setup.count });
    }
    if (!deck.items.length) return;
    cursor = 0;
    streak = 0;
    bestStreak = 0;
    records = {};
    view = 'quest';
    render();
  }

  function applyEvaluation(heardInput, engineUsed) {
    const item = deck.items[cursor];
    const result = evaluateSpeakingAttempt({
      lang,
      heard: heardInput,
      target: item.target,
      reading: item.reading,
    });
    lastAttempt = { ...result, engineUsed };
    const prev = records[cursor];
    const bestScorePct = Math.max(prev?.bestScorePct || 0, result.scorePct);
    if (result.passed) {
      if (prev?.status !== 'passed') {
        streak += 1;
        bestStreak = Math.max(bestStreak, streak);
      }
      records[cursor] = { status: 'passed', bestScorePct, attempts: (prev?.attempts || 0) + 1 };
    } else {
      streak = 0;
      records[cursor] = {
        status: prev?.status === 'passed' ? 'passed' : 'retry',
        bestScorePct,
        attempts: (prev?.attempts || 0) + 1,
      };
    }
    statusText = '';
    errorCode = '';
    render();
  }

  async function transcribeWithCloud(blob) {
    transcribing = true;
    statusText = '雲端 AI（Whisper）正在辨識你的發音…';
    errorCode = '';
    render();
    try {
      const form = new FormData();
      const ext = blob.type.includes('mp4') ? 'm4a' : (blob.type.includes('ogg') ? 'ogg' : 'webm');
      form.append('audio', blob, `speaking.${ext}`);
      form.append('lang', lang);
      const response = await fetch('/api/speech/transcribe', {
        method: 'POST',
        body: form,
        credentials: 'same-origin',
      });
      const payload = await response.json().catch(() => ({}));
      transcribing = false;
      if (!response.ok) {
        errorCode = payload?.error || `HTTP_${response.status}`;
        const msgs = {
          UNAUTHENTICATED: '請先點右上角「用 Google 登入同步」，才能使用雲端 AI 辨識。',
          NOT_ALLOWED: '此帳號尚未開放雲端功能，可改用瀏覽器辨識或只錄音自評。',
          RATE_LIMITED: '已達每小時雲端辨識上限，請稍後再試，或先切回瀏覽器辨識／只錄音自評。',
          AI_UNAVAILABLE: '目前環境尚未啟用雲端 AI 辨識，請改用瀏覽器辨識或只錄音自評。',
          AUDIO_TOO_LARGE: '這段錄音太長了，請唸得精簡一點再試一次。',
        };
        statusText = msgs[errorCode] || '雲端 AI 辨識暫時失敗，請再試一次或改用只錄音自評。';
        render();
        return;
      }
      if (!payload?.text) {
        statusText = '雲端 AI 沒有聽到明顯語音，靠近麥克風再唸一次看看。';
        render();
        return;
      }
      applyEvaluation(payload.text, 'cloud');
    } catch {
      transcribing = false;
      errorCode = 'NETWORK';
      statusText = '無法連線到雲端 AI 辨識服務，請檢查網路或改用只錄音自評。';
      render();
    }
  }

  async function startListening() {
    if (listening || transcribing) return;
    const engine = resolveEngine();
    if (engine === 'none' || engine === 'cloud-blocked') {
      render();
      return;
    }
    stopMedia();
    cancelSpeech();
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      audioUrl = null;
    }
    liveTranscript = '';
    lastAttempt = null;
    errorCode = '';
    recordSec = 0;
    listening = true;
    statusText = engine === 'browser'
      ? '請開始大聲唸出上面的句子…'
      : (engine === 'cloud' ? '錄音中，唸完後點「停止並辨識」…' : '錄音中，唸完後點「停止錄音」…');
    render();

    const finishRecordingUi = () => {
      listening = false;
      if (activeTimer) { window.clearTimeout(activeTimer); activeTimer = null; }
      if (recordTick) { window.clearInterval(recordTick); recordTick = null; }
      render();
    };

    recordTick = window.setInterval(() => {
      if (!listening) return;
      recordSec += 1;
      const el = mount.querySelector('[data-speaking-sec]');
      if (el) el.textContent = `${recordSec} 秒`;
    }, 1000);

    if (hasRecorder) {
      try {
        activeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mimeType = pickAudioMimeType();
        activeRecorder = mimeType ? new MediaRecorder(activeStream, { mimeType }) : new MediaRecorder(activeStream);
        const chunks = [];
        activeRecorder.addEventListener('dataavailable', (e) => { if (e.data?.size) chunks.push(e.data); });
        activeRecorder.addEventListener('stop', () => {
          activeStream?.getTracks().forEach((t) => t.stop());
          activeStream = null;
          if (!chunks.length) {
            if (engine === 'cloud') {
              statusText = '沒有錄到聲音，請確認麥克風後再試一次。';
              render();
            }
            return;
          }
          const blob = new Blob(chunks, { type: chunks[0].type || mimeType || 'audio/webm' });
          if (audioUrl) URL.revokeObjectURL(audioUrl);
          audioUrl = URL.createObjectURL(blob);
          if (engine === 'cloud') {
            void transcribeWithCloud(blob);
          } else if (engine === 'record') {
            statusText = '錄好了！點「聽我剛才唸的」跟原句對照，滿意就按「我唸得不錯」。';
            render();
          } else {
            render();
          }
        });
        activeRecorder.start();
      } catch {
        if (engine === 'cloud' || engine === 'record') {
          statusText = '無法使用麥克風（可能被瀏覽器拒絕），請到網站設定允許麥克風權限。';
          finishRecordingUi();
          return;
        }
      }
    }

    if (engine === 'browser') {
      const SR = getRecognitionCtor();
      const recognition = new SR();
      activeRecognition = recognition;
      recognition.lang = lang === 'ja' ? 'ja-JP' : 'en-US';
      recognition.interimResults = true;
      recognition.maxAlternatives = 4;
      let gotFinal = false;

      recognition.onresult = (event) => {
        let interim = '';
        const finals = [];
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          if (res.isFinal) {
            for (let j = 0; j < res.length; j += 1) finals.push(res[j].transcript);
          } else {
            interim += res[0]?.transcript || '';
          }
        }
        if (interim) {
          liveTranscript = interim;
          const liveNode = mount.querySelector('[data-speaking-live]');
          if (liveNode) liveNode.textContent = interim;
        }
        if (finals.length) {
          gotFinal = true;
          try { if (activeRecorder?.state === 'recording') activeRecorder.stop(); } catch { /* 已停 */ }
          listening = false;
          if (activeTimer) { window.clearTimeout(activeTimer); activeTimer = null; }
          if (recordTick) { window.clearInterval(recordTick); recordTick = null; }
          applyEvaluation(finals, 'browser');
        }
      };

      recognition.onerror = (event) => {
        if (event.error === 'aborted') return;
        errorCode = event.error || 'unknown';
        const messages = {
          'not-allowed': '麥克風或語音辨識權限被拒絕了，請在瀏覽器設定開啟權限。',
          'service-not-allowed': '這個瀏覽器不允許內建語音辨識，建議切換為「雲端 AI 辨識」或「只錄音自評」。',
          network: '瀏覽器內建語音辨識暫時連不上，建議改用「雲端 AI 辨識」或「只錄音自評」。',
          'no-speech': '沒有聽到聲音，靠近麥克風再唸一次。',
          'audio-capture': '找不到可用的麥克風。',
        };
        statusText = messages[event.error] || '瀏覽器語音辨識失敗了，可再試一次或切換辨識引擎。';
        try { if (activeRecorder?.state === 'recording') activeRecorder.stop(); } catch { /* 已停 */ }
        finishRecordingUi();
      };

      recognition.onend = () => {
        if (!gotFinal && listening) {
          try { if (activeRecorder?.state === 'recording') activeRecorder.stop(); } catch { /* 已停 */ }
          if (liveTranscript) {
            listening = false;
            if (activeTimer) { window.clearTimeout(activeTimer); activeTimer = null; }
            if (recordTick) { window.clearInterval(recordTick); recordTick = null; }
            applyEvaluation([liveTranscript], 'browser');
            return;
          }
          if (!statusText || statusText.includes('請開始')) statusText = '沒有聽到明顯語音，再試一次看看。';
          finishRecordingUi();
        }
      };

      try {
        recognition.start();
      } catch {
        statusText = '瀏覽器語音辨識啟動失敗，請切換為「雲端 AI 辨識」或「只錄音自評」。';
        errorCode = 'start-failed';
        finishRecordingUi();
        return;
      }
    }

    activeTimer = window.setTimeout(() => {
      stopListening();
    }, MAX_RECORD_MS);
  }

  function stopListening() {
    if (!listening) return;
    listening = false;
    if (activeTimer) { window.clearTimeout(activeTimer); activeTimer = null; }
    if (recordTick) { window.clearInterval(recordTick); recordTick = null; }
    try { activeRecognition?.stop(); } catch { /* 已停 */ }
    try { if (activeRecorder?.state === 'recording') activeRecorder.stop(); } catch { /* 已停 */ }
    render();
  }

  function advance(mode) {
    if (mode === 'skip') {
      streak = 0;
      if (!records[cursor] || records[cursor].status === 'retry') {
        records[cursor] = { status: 'skipped', bestScorePct: records[cursor]?.bestScorePct || 0 };
      }
    } else if (mode === 'manual') {
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
      records[cursor] = { status: 'manual', bestScorePct: 100 };
    }
    resetCardState();
    if (cursor < deck.items.length - 1) {
      cursor += 1;
      render();
    } else {
      view = 'summary';
      render();
    }
  }

  /* ── Views ────────────────────────────────────────────────── */
  function renderSetup() {
    const engine = resolveEngine();
    const levelChips = [
      { value: 'all', label: `全部程度（${sentences.length} 句）` },
      ...availableLevels.map((lv) => ({
        value: String(lv),
        label: `Lv.${lv}（${sentences.filter((s) => Number(s.level) === lv).length} 句）`,
      })),
    ].map((c) => `
      <button type="button" class="chip${String(setup.level) === c.value ? ' on' : ''}" data-speak-level="${esc(c.value)}" aria-pressed="${String(setup.level) === c.value}">${esc(c.label)}</button>`).join('');

    const countChips = SPEAKING_COUNTS.map((n) => `
      <button type="button" class="chip${setup.count === n ? ' on' : ''}" data-speak-count="${n}" aria-pressed="${setup.count === n}">${n} 句</button>`).join('');

    const engineOptions = [
      {
        id: 'auto',
        title: '自動選擇（推薦）',
        desc: hasBrowserSpeech
          ? '優先使用免費的瀏覽器語音辨識；辨識異常或手機不支援時可一鍵改用雲端 AI。'
          : (cloudStatus.available && cloudStatus.authenticated
            ? '偵測到此瀏覽器無內建語音辨識，已自動改用雲端 AI（Workers AI Whisper）。'
            : '偵測到此瀏覽器無內建語音辨識；登入 Google 即可啟用雲端 AI，或先用只錄音自評。'),
      },
      {
        id: 'browser',
        title: '瀏覽器語音辨識（純前端免費）',
        desc: hasBrowserSpeech
          ? '即時逐字顯示你唸出的句子（Chrome / Edge 支援最佳；Chrome 會將音訊送到 Google 辨識）。'
          : '目前這個瀏覽器不支援 Web Speech 辨識（Firefox 或部分行動瀏覽器）。',
        disabled: !hasBrowserSpeech,
      },
      {
        id: 'cloud',
        title: '雲端 AI 辨識（Workers AI Whisper）',
        desc: !isCloudOrigin
          ? '需在雲端站登入後使用，跨瀏覽器與 iPhone Safari 皆支援。'
          : !cloudStatus.checked
            ? '正在確認雲端 AI 服務狀態…'
            : !cloudStatus.available
              ? '目前部署尚未綁定 Workers AI。'
              : !cloudStatus.authenticated
                ? '需先點右上角「用 Google 登入同步」才能使用（每小時上限 60 次，不保存錄音）。'
                : `已就緒！跨瀏覽器與 iPhone Safari 適用（每小時上限 ${cloudStatus.limitPerHour} 次，辨識完即丟棄不保存）。`,
      },
      {
        id: 'record',
        title: '只錄音自評（不上傳）',
        desc: hasRecorder
          ? '錄音只留在這個分頁的記憶體裡，播給自己聽並與標準朗讀對照，最保護隱私。'
          : '此瀏覽器無法存取麥克風。',
        disabled: !hasRecorder,
      },
    ];

    const engineCards = engineOptions.map((opt) => {
      const selected = setup.engine === opt.id;
      return `
        <button type="button" class="speak-engine-card${selected ? ' is-selected' : ''}" data-speak-engine="${esc(opt.id)}" ${opt.disabled ? 'disabled' : ''} aria-pressed="${selected}">
          <strong>${esc(opt.title)}</strong>
          <span>${esc(opt.desc)}</span>
        </button>`;
    }).join('');

    const blockedNote = engine === 'cloud-blocked'
      ? `<p class="notice" role="status">${!isCloudOrigin
        ? '雲端 AI 辨識僅於線上雲端站提供，請先切換為「瀏覽器語音辨識」或「只錄音自評」。'
        : '請先點右上角「用 Google 登入同步」再使用雲端 AI 辨識，或先改用瀏覽器辨識／只錄音自評。'}</p>`
      : '';

    return `
      <section class="card speak-setup-card">
        <div class="exam-setup-section">
          <h2>1. 選擇句型難度</h2>
          <div class="chips">${levelChips}</div>
        </div>
        <div class="exam-setup-section">
          <h2>2. 本局關卡題數</h2>
          <div class="chips">${countChips}</div>
        </div>
        <div class="exam-setup-section">
          <h2>3. 選擇語音辨識方式</h2>
          <div class="speak-engine-grid">${engineCards}</div>
          <p class="setting-note">語音辨識可驗證「系統是否聽懂你唸的句子」，但不等同專業腔調評分；隨時都能回放自己的錄音核對細節。</p>
        </div>
        ${blockedNote}
        <div class="actions">
          <button type="button" class="btn" data-speak-start ${engine === 'none' || engine === 'cloud-blocked' || !sentences.length ? 'disabled' : ''}>
            開始口說關卡（${Math.min(setup.count, sentences.length)} 句）
          </button>
        </div>
      </section>`;
  }

  function renderQuest() {
    const item = deck.items[cursor];
    const engine = resolveEngine();
    const doneCount = Object.values(records).filter((r) => r.status === 'passed' || r.status === 'manual' || r.status === 'skipped').length;
    const progressPct = Math.round(((cursor + (records[cursor]?.status === 'passed' ? 1 : 0)) / deck.total) * 100);
    const engineBadge = engine === 'cloud'
      ? '雲端 AI Whisper'
      : engine === 'browser'
        ? '瀏覽器辨識'
        : '只錄音自評';

    const showCloudSwitch = isCloudOrigin && cloudStatus.available && cloudStatus.authenticated && hasRecorder && engine !== 'cloud';

    const tokensHtml = lastAttempt
      ? `<div class="speak-feedback is-${lastAttempt.verdict}" aria-live="polite">
          <div class="speak-feedback-head">
            <strong>${lastAttempt.passed ? '過關' : '再試一次'} · 吻合度 ${lastAttempt.scorePct}%</strong>
            <span class="speak-engine-pill">${lastAttempt.engineUsed === 'cloud' ? 'Workers AI Whisper' : '瀏覽器辨識'}</span>
          </div>
          <p class="speak-verdict-text">${esc(VERDICT_COPY[lastAttempt.verdict])}</p>
          <div class="speak-tokens" lang="${esc(lang)}">
            ${lastAttempt.tokens.map((t) => `<span class="speak-tok ${t.ok ? 'is-ok' : 'is-miss'}">${esc(t.text)}</span>`).join(lastAttempt.unit === 'word' ? ' ' : '')}
          </div>
          <p class="setting-note">系統聽到：<span lang="${esc(lang)}">${esc(lastAttempt.heard || '（未辨識到內容）')}</span></p>
        </div>`
      : '';

    const micLabel = transcribing
      ? '雲端 AI 辨識中…'
      : listening
        ? (engine === 'cloud' ? '停止並送出辨識' : '點擊停止')
        : (lastAttempt ? '再唸一次' : '點擊開始說話');

    return `
      <div class="speak-quest-stack">
        <div class="speak-hud card">
          <div class="speak-hud-top">
            <button type="button" class="btn ghost sm" data-speak-quit>← 結束</button>
            <div class="speak-bar-track"><div class="speak-bar-fill" style="width:${Math.max(4, progressPct)}%"></div></div>
            <span class="speak-hud-count">${cursor + 1} / ${deck.total}</span>
          </div>
          <div class="speak-hud-meta">
            <span class="speak-engine-pill">${esc(engineBadge)}</span>
            ${streak > 0 ? `<span class="speak-streak-pill">連過 ${streak} 題</span>` : `<span class="setting-note">已完成 ${doneCount} / ${deck.total}</span>`}
          </div>
        </div>

        <article class="card speak-card">
          <div class="speak-prompt-top">
            <span class="speak-task-label">大聲唸出這一句</span>
            ${lang === 'ja' && item.reading && item.reading !== item.target
              ? `<button type="button" class="chip sm${setup.showReading ? ' on' : ''}" data-speak-toggle-reading aria-pressed="${setup.showReading}">${setup.showReading ? '隱藏假名' : '顯示假名'}</button>`
              : ''}
          </div>

          <p class="speak-zh">${esc(item.zh)}</p>
          <p class="speak-target" lang="${esc(lang)}">${esc(item.target)}</p>
          ${lang === 'ja' && setup.showReading && item.reading && item.reading !== item.target
            ? `<p class="speak-reading" lang="ja">${esc(item.reading)}</p>` : ''}

          <div class="speak-audio-row">
            <button type="button" class="btn ghost" data-speak-normal>${SPEAK_ICON}<span>正常速度聽</span></button>
            <button type="button" class="btn ghost" data-speak-slow>${SLOW_ICON}<span>慢速聽</span></button>
            ${audioUrl ? `<button type="button" class="btn ghost" data-speak-mine>${PLAY_ICON}<span>聽我剛才唸的</span></button>` : ''}
          </div>

          <div class="speak-mic-zone">
            <button type="button" class="speak-mic-btn${listening ? ' is-listening' : ''}" data-speak-mic ${transcribing ? 'disabled' : ''}>
              <span class="speak-mic-circle" aria-hidden="true">${listening ? STOP_ICON : MIC_ICON}</span>
              <span class="speak-mic-label">${esc(micLabel)}</span>
            </button>
            ${listening ? `<p class="speak-live-line" aria-live="polite">${engine === 'browser'
              ? `即時辨識：<span data-speaking-live lang="${esc(lang)}">${esc(liveTranscript || '聆聽中…')}</span>`
              : `錄音計時：<span data-speaking-sec>${recordSec} 秒</span>（最長 10 秒）`}</p>` : ''}
            ${statusText ? `<p class="setting-note speak-status" role="status" aria-live="polite">${esc(statusText)}</p>` : ''}
            ${errorCode && (showCloudSwitch || engine !== 'record')
              ? `<div class="actions speak-fallback-actions">
                  ${showCloudSwitch ? '<button type="button" class="btn ghost sm" data-speak-switch="cloud">改用雲端 AI 辨識（Whisper）</button>' : ''}
                  ${hasRecorder && engine !== 'record' ? '<button type="button" class="btn ghost sm" data-speak-switch="record">改用只錄音自評</button>' : ''}
                </div>`
              : ''}
          </div>

          ${tokensHtml}

          <div class="speak-footer">
            <button type="button" class="link-btn" data-speak-skip>現在不方便說話（先跳過）</button>
            <div class="actions">
              ${engine === 'record' && audioUrl
                ? '<button type="button" class="btn" data-speak-self-pass>我唸得不錯，下一題</button>'
                : lastAttempt?.passed
                  ? `<button type="button" class="btn" data-speak-next>${cursor < deck.total - 1 ? '下一題' : '查看本局結算'}</button>`
                  : (lastAttempt ? `<button type="button" class="btn ghost" data-speak-next>${cursor < deck.total - 1 ? '先看下一題' : '前往結算'}</button>` : '')}
            </div>
          </div>
        </article>
      </div>`;
  }

  function renderSummary() {
    const sum = summarizeSpeakingQuest(deck.items, records);
    const retryList = sum.retryItems.length
      ? `<section class="card speak-retry-card">
          <h2>待加強或跳過的句子（${sum.retryItems.length} 句）</h2>
          <div class="speak-retry-list">
            ${sum.retryItems.map((it) => `
              <div class="speak-retry-row">
                <div>
                  <strong lang="${esc(lang)}">${esc(it.target)}</strong>
                  <p class="setting-note">${esc(it.zh)}${lang === 'ja' && it.reading && it.reading !== it.target ? ` · ${esc(it.reading)}` : ''}</p>
                </div>
                <button type="button" class="btn ghost sm" data-speak-sample="${esc(lang === 'ja' ? it.reading : it.target)}">${SPEAK_ICON}<span>聽發音</span></button>
              </div>`).join('')}
          </div>
        </section>`
      : '';

    return `
      <div class="speak-quest-stack">
        <section class="exam-hero-card">
          <p class="exam-hero-sub">口說關卡完成 · ${lang === 'ja' ? '日文' : '英文'}</p>
          <div class="exam-hero-score">
            <span class="exam-score-big">${sum.completedCount}</span>
            <span class="exam-score-max">/ ${sum.total} 句過關</span>
          </div>
          <div class="exam-hero-meta">
            <span>最高連過 ${bestStreak} 題</span>
            ${sum.avgScorePct !== null ? `<span>平均辨識吻合度 ${sum.avgScorePct}%</span>` : ''}
            <span>跳過 ${sum.skippedCount} 句</span>
          </div>
        </section>

        ${retryList}

        <div class="actions">
          ${sum.retryItems.length ? '<button type="button" class="btn" data-speak-retry-missed>重練待加強句子</button>' : ''}
          <button type="button" class="btn${sum.retryItems.length ? ' ghost' : ''}" data-speak-again>再來一局新句子</button>
          <button type="button" class="btn ghost" data-speak-back-setup>調整設定</button>
        </div>
      </div>`;
  }

  function render() {
    if (view === 'setup') mount.innerHTML = renderSetup();
    else if (view === 'quest') mount.innerHTML = renderQuest();
    else if (view === 'summary') mount.innerHTML = renderSummary();
  }

  /* ── Events ──────────────────────────────────────────────── */
  mount.addEventListener('click', (event) => {
    const levelBtn = event.target.closest('[data-speak-level]');
    if (levelBtn) {
      setup.level = levelBtn.dataset.speakLevel === 'all' ? 'all' : Number(levelBtn.dataset.speakLevel);
      render();
      return;
    }
    const countBtn = event.target.closest('[data-speak-count]');
    if (countBtn) {
      setup.count = Number(countBtn.dataset.speakCount);
      render();
      return;
    }
    const engineBtn = event.target.closest('[data-speak-engine]');
    if (engineBtn) {
      setup.engine = engineBtn.dataset.speakEngine;
      saveEnginePref(setup.engine);
      render();
      return;
    }
    if (event.target.closest('[data-speak-start]')) {
      startQuest();
      return;
    }
    if (event.target.closest('[data-speak-toggle-reading]')) {
      setup.showReading = !setup.showReading;
      render();
      return;
    }
    if (event.target.closest('[data-speak-normal]') && deck) {
      const item = deck.items[cursor];
      speak(lang === 'ja' ? item.reading : item.target, lang, { el: event.target.closest('button') });
      return;
    }
    if (event.target.closest('[data-speak-slow]') && deck) {
      const item = deck.items[cursor];
      speak(lang === 'ja' ? item.reading : item.target, lang, { el: event.target.closest('button'), rate: 0.65 });
      return;
    }
    if (event.target.closest('[data-speak-mine]') && audioUrl) {
      new Audio(audioUrl).play().catch(() => {
        statusText = '錄音播放失敗。';
        render();
      });
      return;
    }
    if (event.target.closest('[data-speak-mic]') && view === 'quest') {
      if (listening) stopListening();
      else void startListening();
      return;
    }
    const switchBtn = event.target.closest('[data-speak-switch]');
    if (switchBtn) {
      setup.engine = switchBtn.dataset.speakSwitch;
      saveEnginePref(setup.engine);
      errorCode = '';
      statusText = `已切換為「${ENGINE_LABELS[setup.engine] || setup.engine}」，請再試一次。`;
      render();
      return;
    }
    if (event.target.closest('[data-speak-skip]') && view === 'quest') {
      advance('skip');
      return;
    }
    if (event.target.closest('[data-speak-self-pass]') && view === 'quest') {
      advance('manual');
      return;
    }
    if (event.target.closest('[data-speak-next]') && view === 'quest') {
      advance('next');
      return;
    }
    if (event.target.closest('[data-speak-quit]')) {
      resetCardState();
      view = 'setup';
      render();
      return;
    }
    const sampleBtn = event.target.closest('[data-speak-sample]');
    if (sampleBtn) {
      speak(sampleBtn.dataset.speakSample, lang, { el: sampleBtn });
      return;
    }
    if (event.target.closest('[data-speak-retry-missed]') && deck) {
      const sum = summarizeSpeakingQuest(deck.items, records);
      startQuest(sum.retryItems);
      return;
    }
    if (event.target.closest('[data-speak-again]')) {
      startQuest();
      return;
    }
    if (event.target.closest('[data-speak-back-setup]')) {
      resetCardState();
      view = 'setup';
      render();
    }
  });

  render();

  if (isCloudOrigin) {
    void fetch('/api/speech/status', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        cloudStatus = {
          checked: true,
          available: Boolean(data?.available),
          authenticated: Boolean(data?.authenticated),
          limitPerHour: Number(data?.limitPerHour) || 60,
        };
        if (view === 'setup') render();
      })
      .catch(() => {
        cloudStatus = { checked: true, available: false, authenticated: false, limitPerHour: 60 };
        if (view === 'setup') render();
      });
  }
}
