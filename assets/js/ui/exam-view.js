/**
 * OK JLPT 風格檢定模擬考介面。
 *
 * 四個畫面狀態在同一頁切換：
 *   setup  → 選模擬卷、題量、計時與檢視最近紀錄
 *   taking → 考場作答（延後揭曉答案、倒數計時、標記待檢查、答題卡跳題）
 *   report → 180 分制成績單（合格線、OK 合格印章、分科進度條、逐題回顧網格）
 *   review → 單題／錯題快速解析（頂部題號捲動列、正誤對照、暖黃考點解析卡）
 */

import {
  EXAM_PRESETS,
  EXAM_SIZES,
  presetOf,
  buildExamPaper,
  buildRetryPaper,
  gradeExam,
  formatDuration,
} from '../core/jlpt-exam.js';
import { applySpeechFallback, bindSpeakButtons, cancel as cancelSpeech, SPEAK_ICON } from './speech.js';

const HISTORY_KEY = 'lang-learn.jlpt-exam-history.v1';
const MAX_HISTORY = 10;

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * 題幹含畫底線字時用 <u> 標出（先跳脫各段文字，永不把資料當 HTML 解析）。
 */
function underlinedHtml(text, underline) {
  const raw = String(text ?? '');
  const at = underline ? raw.indexOf(underline) : -1;
  if (at < 0) return esc(raw);
  return `${esc(raw.slice(0, at))}<u class="exam-underline">${esc(underline)}</u>${esc(raw.slice(at + underline.length))}`;
}

/**
 * 段落文字轉成 <p> 清單，並標出劃線句。
 */
function passageHtml(text, underline) {
  return String(text ?? '')
    .split(/\n+/)
    .filter(Boolean)
    .map((para) => `<p>${underlinedHtml(para, underline)}</p>`)
    .join('');
}

function loadHistory() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(HISTORY_KEY));
    return Array.isArray(raw) ? raw.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function saveHistoryEntry(entry) {
  try {
    const list = [entry, ...loadHistory()].slice(0, MAX_HISTORY);
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    /* 儲存不可用時只顯示在當次結果 */
  }
}

function clearHistory() {
  try {
    window.localStorage.removeItem(HISTORY_KEY);
  } catch {
    /* 忽略 */
  }
}

function formatDate(ts) {
  try {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '';
  }
}

/**
 * 初始化 JLPT 模擬檢定頁。
 */
export function initExamPage({ lang = 'ja', loadDataset, mount, noticeHost }) {
  applySpeechFallback(lang, noticeHost);
  bindSpeakButtons(mount, lang);

  const cache = { jlpt1: null, readings: null, jlpt5: null };
  let view = 'setup';
  let loading = false;
  let loadError = '';

  const setup = {
    presetId: 'n5-full',
    size: 'standard',
    timerMode: 'preset',
  };

  let paper = null;
  let answers = {};
  let flagged = new Set();
  let current = 0;
  let sheetOpen = false;
  let confirmSubmit = false;
  let elapsedSec = 0;
  let remainingSec = 0;
  let timerPaused = false;
  let timerExpired = false;
  let timerId = null;

  let graded = null;
  let reportFilter = 'all';
  let reviewFilter = 'wrong';
  let reviewCursor = 0;

  const stopTimer = () => {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
  };

  const updateTimerDom = () => {
    const clock = mount.querySelector('[data-exam-clock]');
    if (!clock || !paper) return;
    if (paper.timeLimitSec > 0) {
      clock.textContent = formatDuration(remainingSec);
      clock.classList.toggle('is-urgent', remainingSec > 0 && remainingSec <= 180);
      clock.classList.toggle('is-expired', timerExpired);
    } else {
      clock.textContent = formatDuration(elapsedSec);
    }
  };

  const startTimer = () => {
    stopTimer();
    timerId = window.setInterval(() => {
      if (view !== 'taking' || timerPaused) return;
      elapsedSec += 1;
      if (paper?.timeLimitSec > 0) {
        remainingSec = Math.max(0, remainingSec - 1);
        if (remainingSec === 0 && !timerExpired) {
          timerExpired = true;
          render();
          return;
        }
      }
      updateTimerDom();
    }, 1000);
  };

  async function ensurePresetData(preset) {
    const tasks = [];
    if (preset.needs.includes('jlpt1') && !cache.jlpt1) {
      tasks.push(loadDataset('ja', 'jlpt', { level: 1 }).then((d) => { cache.jlpt1 = d.jlpt; }));
    }
    if (preset.needs.includes('readings') && !cache.readings) {
      tasks.push(loadDataset('ja', 'reading').then((d) => { cache.readings = d.readings; }));
    }
    if (preset.needs.includes('jlpt5') && !cache.jlpt5) {
      tasks.push(loadDataset('ja', 'jlpt', { level: 5 }).then((d) => { cache.jlpt5 = d.jlptReading; }));
    }
    if (tasks.length) await Promise.all(tasks);
  }

  async function startExam() {
    const preset = presetOf(setup.presetId);
    loading = true;
    loadError = '';
    render();
    try {
      await ensurePresetData(preset);
      const timeLimitMin = setup.timerMode === 'none'
        ? 0
        : (setup.timerMode === 'preset' ? preset.defaultMinutes : Number(setup.timerMode));
      paper = buildExamPaper({
        presetId: preset.id,
        size: setup.size,
        timeLimitMin,
        jlptN5: cache.jlpt1 || [],
        readings: cache.readings || [],
        jlptN1Reading: cache.jlpt5 || [],
      });
      if (!paper.questions.length) {
        loadError = '這份模擬卷目前沒有可用題目，請改選其他卷別。';
        loading = false;
        render();
        return;
      }
      answers = {};
      flagged = new Set();
      current = 0;
      sheetOpen = false;
      confirmSubmit = false;
      elapsedSec = 0;
      remainingSec = paper.timeLimitSec;
      timerPaused = false;
      timerExpired = false;
      graded = null;
      view = 'taking';
      loading = false;
      render();
      startTimer();
    } catch {
      loading = false;
      loadError = '載入模擬考題庫失敗，請稍後再試。';
      render();
    }
  }

  function startRetryWrong() {
    if (!paper || !graded || !graded.wrongTotal) return;
    paper = buildRetryPaper(paper, graded);
    answers = {};
    flagged = new Set();
    current = 0;
    sheetOpen = false;
    confirmSubmit = false;
    elapsedSec = 0;
    remainingSec = 0;
    timerPaused = false;
    timerExpired = false;
    graded = null;
    view = 'taking';
    render();
    startTimer();
  }

  function submitExam() {
    stopTimer();
    cancelSpeech();
    graded = gradeExam(paper, answers, elapsedSec);
    if (!paper.isRetry) {
      saveHistoryEntry({
        at: Date.now(),
        presetId: paper.presetId,
        title: paper.title,
        levelLabel: paper.levelLabel,
        scaled180: graded.scaled180,
        passLine: graded.passLine,
        passed: graded.passed,
        correctCount: graded.correctCount,
        total: graded.total,
        elapsedSec: graded.elapsedSec,
      });
    }
    reportFilter = 'all';
    view = 'report';
    render();
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  }

  function openReview(index, filter = 'all') {
    if (!graded) return;
    reviewFilter = filter === 'wrong' && graded.wrongTotal > 0 ? 'wrong' : 'all';
    const indices = reviewIndices();
    const pos = indices.indexOf(index);
    reviewCursor = pos >= 0 ? pos : 0;
    view = 'review';
    render();
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  }

  function reviewIndices() {
    if (!graded) return [];
    return reviewFilter === 'wrong'
      ? graded.wrongIndices
      : graded.items.map((i) => i.index);
  }

  /* ── Setup View ───────────────────────────────────────────── */
  function renderSetup() {
    const preset = presetOf(setup.presetId);
    const history = loadHistory();
    const presetCards = EXAM_PRESETS.map((p) => {
      const active = p.id === setup.presetId;
      return `
        <button type="button" class="exam-preset-card${active ? ' is-selected' : ''}" data-exam-preset="${esc(p.id)}" aria-pressed="${active}">
          <div class="exam-preset-top">
            <span class="exam-level-badge">${esc(p.levelLabel)}</span>
            <span class="exam-preset-meta">合格線 ${p.passLine} / 180</span>
          </div>
          <h3>${esc(p.title)}</h3>
          <p>${esc(p.subtitle)}</p>
        </button>`;
    }).join('');

    const sizeChips = EXAM_SIZES.map((s) => {
      const count = preset.counts[s.id];
      const active = setup.size === s.id;
      return `<button type="button" class="chip${active ? ' on' : ''}" data-exam-size="${esc(s.id)}" aria-pressed="${active}">${esc(s.label)}（${count} 題）</button>`;
    }).join('');

    const timerOptions = [
      { value: 'preset', label: `建議計時（${preset.defaultMinutes} 分鐘）` },
      { value: 'none', label: '不計時（自由作答）' },
      { value: '15', label: '15 分鐘' },
      { value: '30', label: '30 分鐘' },
      { value: '45', label: '45 分鐘' },
    ].map((t) => {
      const active = setup.timerMode === t.value;
      return `<button type="button" class="chip${active ? ' on' : ''}" data-exam-timer="${esc(t.value)}" aria-pressed="${active}">${esc(t.label)}</button>`;
    }).join('');

    const historyHtml = history.length
      ? `<section class="card exam-history-card">
          <div class="exam-card-head">
            <h2>最近模擬考紀錄</h2>
            <button type="button" class="link-btn" data-exam-clear-history>清除紀錄</button>
          </div>
          <div class="exam-history-list">
            ${history.map((h) => `
              <div class="exam-history-row">
                <div>
                  <strong>${esc(h.title)}</strong>
                  <span class="exam-history-date">${esc(formatDate(h.at))} · 用時 ${esc(formatDuration(h.elapsedSec))}</span>
                </div>
                <div class="exam-history-score">
                  <span class="exam-pill ${h.passed ? 'is-ok' : 'is-bad'}">${h.passed ? 'OK 合格' : '未達標'}</span>
                  <strong>${h.scaled180}<small> / 180</small></strong>
                  <span class="exam-history-acc">${h.correctCount}/${h.total} 對</span>
                </div>
              </div>`).join('')}
          </div>
        </section>`
      : '';

    return `
      <section class="card exam-setup-card">
        <div class="exam-setup-section">
          <h2>1. 選擇模擬試卷</h2>
          <div class="exam-preset-grid">${presetCards}</div>
        </div>
        <div class="exam-setup-section">
          <h2>2. 選擇題量</h2>
          <div class="chips">${sizeChips}</div>
        </div>
        <div class="exam-setup-section">
          <h2>3. 計時方式</h2>
          <div class="chips">${timerOptions}</div>
          <p class="setting-note">作答中不立即顯示對錯，可隨時透過「答題卡」跳題或標記待檢查題目；交卷後一次產出 180 分制成績單與逐題考點解析。</p>
        </div>
        ${loadError ? `<p class="notice" role="alert">${esc(loadError)}</p>` : ''}
        <div class="actions">
          <button type="button" class="btn exam-start-btn" data-exam-start ${loading ? 'disabled' : ''}>
            ${loading ? '正在載入模擬試卷…' : `開始模擬考（${preset.counts[setup.size]} 題）`}
          </button>
          <a class="btn ghost" href="./quiz.html?source=jlpt">改用單題即時練習</a>
        </div>
      </section>
      ${historyHtml}`;
  }

  /* ── Taking View ──────────────────────────────────────────── */
  function renderTaking() {
    const q = paper.questions[current];
    const total = paper.questions.length;
    const answeredCount = Object.keys(answers).length;
    const unansweredCount = total - answeredCount;
    const chosen = answers[current] ?? null;
    const isFlagged = flagged.has(current);
    const pct = Math.round((answeredCount / total) * 100);

    const groups = [];
    const seen = new Map();
    paper.questions.forEach((item, idx) => {
      if (!seen.has(item.groupId)) {
        const g = { label: item.groupLabel, indices: [] };
        seen.set(item.groupId, g);
        groups.push(g);
      }
      seen.get(item.groupId).indices.push(idx);
    });

    const sheetHtml = sheetOpen
      ? `<section class="card exam-sheet-drawer" aria-label="答題卡">
          <div class="exam-card-head">
            <h2>答題卡（已答 ${answeredCount} / ${total}）</h2>
            <button type="button" class="btn ghost sm" data-exam-toggle-sheet>收合</button>
          </div>
          ${groups.map((g) => `
            <div class="exam-grid-group">
              <div class="exam-grid-head"><span>${esc(g.label)}</span></div>
              <div class="exam-num-grid">
                ${g.indices.map((idx) => {
                  const isAns = Object.prototype.hasOwnProperty.call(answers, idx);
                  const isCur = idx === current;
                  const isFlg = flagged.has(idx);
                  const cls = ['exam-num', isAns ? 'is-answered' : '', isCur ? 'is-current' : '', isFlg ? 'is-flagged' : ''].filter(Boolean).join(' ');
                  return `<button type="button" class="${cls}" data-exam-jump="${idx}" aria-label="跳至第 ${idx + 1} 題">${idx + 1}</button>`;
                }).join('')}
              </div>
            </div>`).join('')}
          <div class="exam-legend">
            <span><i class="exam-dot is-answered"></i>已作答</span>
            <span><i class="exam-dot"></i>未作答</span>
            <span><i class="exam-dot is-flagged"></i>標記待檢查</span>
          </div>
        </section>`
      : '';

    const passageBlock = q.passageA && q.passageB
      ? `<div class="exam-passage-dual">
          <div class="exam-passage">
            <div class="exam-passage-tag">文章 A</div>
            <div lang="ja">${passageHtml(q.passageA, q.underline)}</div>
          </div>
          <div class="exam-passage">
            <div class="exam-passage-tag">文章 B</div>
            <div lang="ja">${passageHtml(q.passageB, q.underline)}</div>
          </div>
        </div>`
      : q.passage
        ? `<div class="exam-passage">
            ${q.passageTitle ? `<div class="exam-passage-tag" lang="ja">${esc(q.passageTitle)}</div>` : ''}
            <div lang="ja">${passageHtml(q.passage, q.underline)}</div>
          </div>`
        : '';

    const confirmBanner = confirmSubmit
      ? `<div class="card exam-confirm-bar" role="alert">
          <p>${unansweredCount > 0 ? `還有 <strong>${unansweredCount} 題</strong> 尚未作答，確定現在交卷嗎？` : '全部題目都已作答，確定交卷查看成績單嗎？'}</p>
          <div class="actions">
            <button type="button" class="btn" data-exam-confirm-submit>確定交卷</button>
            <button type="button" class="btn ghost" data-exam-cancel-submit>繼續檢查</button>
          </div>
        </div>`
      : '';

    const expiredBanner = timerExpired
      ? `<div class="notice" role="status"><b>考試時間已到。</b>你可以立刻交卷，或先檢查完再送出。</div>`
      : '';

    return `
      <div class="exam-topbar card">
        <div class="exam-topbar-left">
          <span class="exam-level-badge">${esc(paper.levelLabel)}</span>
          <strong class="exam-paper-title">${esc(paper.title)}</strong>
          <span class="exam-progress-text">已答 ${answeredCount} / ${total}</span>
        </div>
        <div class="exam-topbar-right">
          <span class="exam-clock${paper.timeLimitSec > 0 && remainingSec <= 180 ? ' is-urgent' : ''}${timerExpired ? ' is-expired' : ''}" data-exam-clock>
            ${formatDuration(paper.timeLimitSec > 0 ? remainingSec : elapsedSec)}
          </span>
          <button type="button" class="btn ghost sm" data-exam-toggle-pause>${timerPaused ? '繼續計時' : '暫停'}</button>
          <button type="button" class="btn ghost sm" data-exam-toggle-sheet aria-expanded="${sheetOpen}">答題卡</button>
          <button type="button" class="btn sm" data-exam-ask-submit>交卷</button>
        </div>
        <div class="exam-bar-track"><div class="exam-bar-fill" style="width:${pct}%"></div></div>
      </div>

      ${expiredBanner}
      ${confirmBanner}
      ${sheetHtml}

      <article class="card exam-question-card">
        <div class="exam-q-head">
          <div class="exam-q-meta">
            <span>${esc(q.groupLabel)}</span>
            <span>·</span>
            <span>${esc(q.mondaiLabel)}</span>
            <span>·</span>
            <strong>第 ${q.number} / ${total} 題</strong>
          </div>
          <button type="button" class="exam-flag-btn${isFlagged ? ' is-flagged' : ''}" data-exam-flag aria-pressed="${isFlagged}">
            ${isFlagged ? '已標記檢查' : '標記待檢查'}
          </button>
        </div>
        ${q.ask && q.ask !== q.stem ? `<p class="exam-q-ask" lang="ja">${esc(q.ask)}</p>` : ''}
        ${passageBlock}
        <div class="exam-stem" lang="ja">${underlinedHtml(q.stem, q.passage ? null : q.underline)}</div>

        <div class="exam-options" role="radiogroup" aria-label="作答選項">
          ${q.options.map((opt, idx) => {
            const selected = chosen === opt;
            return `
              <button type="button" class="exam-opt${selected ? ' is-selected' : ''}" data-exam-opt="${idx}" role="radio" aria-checked="${selected}">
                <span class="exam-opt-num">${idx + 1}</span>
                <span class="exam-opt-text" lang="ja">${esc(opt)}</span>
              </button>`;
          }).join('')}
        </div>

        <div class="exam-nav-footer">
          <button type="button" class="btn ghost" data-exam-prev ${current === 0 ? 'disabled' : ''}>上一題</button>
          <button type="button" class="btn ghost sm" data-exam-quit>離開模擬考</button>
          ${current < total - 1
            ? '<button type="button" class="btn" data-exam-next>下一題</button>'
            : '<button type="button" class="btn" data-exam-ask-submit>檢查並交卷</button>'}
        </div>
      </article>`;
  }

  /* ── Report View (OK JLPT Style) ──────────────────────────── */
  function renderReport() {
    const passPct = Math.round((graded.passLine / 180) * 100);
    const totalPct = Math.min(100, Math.round((graded.scaled180 / 180) * 100));
    const minPct = Math.round((graded.sectionMin / 60) * 100);
    const deltaText = graded.delta >= 0
      ? `合格線 ${graded.passLine} 分 · 超出 ${graded.delta} 分`
      : `合格線 ${graded.passLine} 分 · 還差 ${Math.abs(graded.delta)} 分`;
    const statusHeadline = graded.passed
      ? '預計通過'
      : (graded.failReason === 'section-min' ? '單科未達基準分' : '尚未達合格線');

    const subjectRows = graded.subjects.map((s) => {
      if (!s.tested) {
        return `
          <div class="exam-subject-row is-untested">
            <span class="exam-subject-name">${esc(s.label)}</span>
            <div class="exam-subject-track">
              <span class="exam-tick" style="left:${minPct}%" aria-hidden="true"></span>
            </div>
            <span class="exam-subject-score is-mute">未測</span>
          </div>`;
      }
      const pct = Math.min(100, Math.round((s.scaled60 / 60) * 100));
      return `
        <div class="exam-subject-row">
          <span class="exam-subject-name">${esc(s.label)}</span>
          <div class="exam-subject-track">
            <div class="exam-subject-fill is-${esc(s.tone)}" style="width:${pct}%"></div>
            <span class="exam-tick" style="left:${minPct}%" aria-hidden="true"></span>
          </div>
          <span class="exam-subject-score${s.passedMin ? '' : ' is-warn'}">
            <strong>${s.scaled60}</strong><small>/60</small>
          </span>
        </div>`;
    }).join('');

    const groupsHtml = graded.groups.map((g) => {
      const visible = reportFilter === 'wrong'
        ? g.items.filter((i) => i.status !== 'correct')
        : g.items;
      if (reportFilter === 'wrong' && !visible.length) return '';
      return `
        <div class="exam-grid-group">
          <div class="exam-grid-head">
            <strong>${esc(g.label)}</strong>
            <span>${g.correct} / ${g.total} 對</span>
          </div>
          <div class="exam-num-grid">
            ${visible.map((item) => `
              <button type="button" class="exam-num is-${item.status}" data-exam-review-at="${item.index}"
                aria-label="第 ${item.number} 題（${item.status === 'correct' ? '答對' : item.status === 'wrong' ? '答錯' : '未作答'}）">${item.number}</button>`).join('')}
          </div>
        </div>`;
    }).filter(Boolean).join('');

    return `
      <div class="exam-report-stack">
        <section class="exam-hero-card">
          <div class="exam-hero-top">
            <div>
              <p class="exam-hero-sub">${esc(statusHeadline)} · ${esc(paper.title)}</p>
              <div class="exam-hero-score">
                <span class="exam-score-big">${graded.scaled180}</span>
                <span class="exam-score-max">/ 180</span>
              </div>
            </div>
            <div class="exam-stamp ${graded.passed ? 'is-pass' : 'is-fail'}" aria-label="${graded.passed ? 'OK 合格' : '未達標'}">
              <strong>${graded.passed ? 'OK' : '加油'}</strong>
              <span>${graded.passed ? '合格' : '未達標'}</span>
            </div>
          </div>
          <div class="exam-total-track">
            <div class="exam-total-fill" style="width:${totalPct}%"></div>
            <span class="exam-tick is-tall" style="left:${passPct}%" aria-hidden="true"></span>
          </div>
          <p class="exam-hero-caption">${esc(deltaText)}</p>
          <div class="exam-hero-meta">
            <span>答對 ${graded.correctCount} / ${graded.total} 題（${graded.accuracyPct}%）</span>
            <span>用時 ${formatDuration(graded.elapsedSec)}</span>
            <span>依本次作答科目換算 180 分制</span>
          </div>
        </section>

        <section class="card exam-subjects-card">
          <div class="exam-card-head">
            <h2>分科目得分</h2>
            <span class="exam-min-label">基準分 ${graded.sectionMin}</span>
          </div>
          <div class="exam-subject-list">${subjectRows}</div>
          <p class="setting-note">聽力目前尚未收錄官方音檔題庫，成績單誠實標註「未測」，不計入分數。</p>
        </section>

        <section class="card exam-mistake-cta">
          <div class="exam-mistake-info">
            <span class="exam-mistake-icon ${graded.wrongTotal ? 'is-bad' : 'is-ok'}" aria-hidden="true">${graded.wrongTotal ? '!' : '✓'}</span>
            <div>
              <strong>${graded.wrongTotal ? `${graded.wrongTotal} 道錯題` : '全部答對！零錯題'}</strong>
              <p>${graded.wrongTotal ? '逐題核對考點解析，或直接把這批錯題再考一次。' : '表現非常穩定，可以挑戰更高題量或 N1 讀解。'}</p>
            </div>
          </div>
          <div class="actions">
            ${graded.wrongTotal
              ? `<button type="button" class="btn" data-exam-go-review>去複習</button>
                 <button type="button" class="btn ghost" data-exam-retry-wrong>一鍵重做錯題</button>`
              : `<button type="button" class="btn" data-exam-review-at="0">瀏覽全部解析</button>`}
          </div>
        </section>

        <section class="card exam-grid-card">
          <div class="exam-card-head">
            <h2>逐題回顧</h2>
            <div class="exam-seg" role="tablist" aria-label="題號篩選">
              <button type="button" class="exam-seg-btn${reportFilter === 'all' ? ' is-active' : ''}" data-exam-report-filter="all" role="tab" aria-selected="${reportFilter === 'all'}">全部</button>
              <button type="button" class="exam-seg-btn${reportFilter === 'wrong' ? ' is-active' : ''}" data-exam-report-filter="wrong" role="tab" aria-selected="${reportFilter === 'wrong'}">只看答錯</button>
            </div>
          </div>
          ${groupsHtml || '<p class="setting-note">這一回沒有答錯的題目。</p>'}
          <div class="exam-legend">
            <span><i class="exam-dot is-correct"></i>答對</span>
            <span><i class="exam-dot is-wrong"></i>答錯</span>
            <span><i class="exam-dot is-unanswered"></i>未作答</span>
            <span class="exam-legend-tip">點題號看這一題</span>
          </div>
        </section>

        <div class="actions">
          <button type="button" class="btn" data-exam-new>再考一份新卷</button>
          <a class="btn ghost" href="./index.html">回日文首頁</a>
        </div>
      </div>`;
  }

  /* ── Single-Question Mistake Review View (OK JLPT Style) ──── */
  function renderReview() {
    const indices = reviewIndices();
    if (!indices.length) {
      reviewFilter = 'all';
      return renderReport();
    }
    const safePos = Math.min(Math.max(0, reviewCursor), indices.length - 1);
    const qIndex = indices[safePos];
    const q = paper.questions[qIndex];
    const item = graded.items[qIndex];
    const isWrongOnly = reviewFilter === 'wrong';

    const stripPills = [];
    let lastGroup = '';
    indices.forEach((idx, pos) => {
      const it = graded.items[idx];
      if (it.groupLabel !== lastGroup) {
        lastGroup = it.groupLabel;
        stripPills.push(`<span class="exam-strip-group">${esc(it.groupLabel)}</span>`);
      }
      const cls = ['exam-num', `is-${it.status}`, pos === safePos ? 'is-current' : ''].join(' ');
      stripPills.push(`<button type="button" class="${cls}" data-exam-review-pos="${pos}">${it.number}</button>`);
    });

    const statusBadge = item.status === 'correct'
      ? '<span class="exam-pill is-ok">答對</span>'
      : item.status === 'wrong'
        ? '<span class="exam-pill is-bad">答錯</span>'
        : '<span class="exam-pill is-mute">未作答</span>';

    const passageBlock = q.passageA && q.passageB
      ? `<div class="exam-passage-dual">
          <div class="exam-passage"><div class="exam-passage-tag">文章 A</div><div lang="ja">${passageHtml(q.passageA, q.underline)}</div></div>
          <div class="exam-passage"><div class="exam-passage-tag">文章 B</div><div lang="ja">${passageHtml(q.passageB, q.underline)}</div></div>
        </div>`
      : q.passage
        ? `<div class="exam-passage">
            ${q.passageTitle ? `<div class="exam-passage-tag" lang="ja">${esc(q.passageTitle)}</div>` : ''}
            <div lang="ja">${passageHtml(q.passage, q.underline)}</div>
            ${q.translation ? `<details class="exam-trans"><summary>查看中文翻譯</summary><p>${esc(q.translation)}</p></details>` : ''}
          </div>`
        : '';

    const explainList = q.optionExplains
      ? `<ul class="exam-explain-list">${q.options.map((opt, idx) => `
          <li><strong>${idx + 1}. <span lang="ja">${esc(opt)}</span></strong><p>${esc(q.optionExplains[opt] || '')}</p></li>`).join('')}</ul>`
      : `<p>${esc(q.note || '本題尚無額外考點說明。')}</p>`;

    return `
      <div class="exam-review-stack">
        <div class="exam-review-bar card">
          <button type="button" class="btn ghost sm" data-exam-back-report>← 返回成績單</button>
          <strong class="exam-review-title">${isWrongOnly ? '只看答錯' : '逐題解析'} · ${safePos + 1} / ${indices.length}</strong>
          <div class="exam-seg">
            <button type="button" class="exam-seg-btn${!isWrongOnly ? ' is-active' : ''}" data-exam-review-filter="all">全部</button>
            <button type="button" class="exam-seg-btn${isWrongOnly ? ' is-active' : ''}" data-exam-review-filter="wrong" ${graded.wrongTotal ? '' : 'disabled'}>只看答錯</button>
          </div>
        </div>

        <div class="exam-strip" aria-label="快速切換題號">${stripPills.join('')}</div>

        <article class="card exam-question-card">
          <div class="exam-q-head">
            <div class="exam-q-meta">
              <span>${esc(q.groupLabel)}</span>
              <span>·</span>
              <span>${esc(q.mondaiLabel)}</span>
              <span>·</span>
              <strong>第 ${q.number} 題</strong>
            </div>
            <div class="exam-q-tools">
              ${q.speakText ? `<button type="button" class="speak-btn" data-speak="${esc(q.speakText)}" data-speak-lang="ja">${SPEAK_ICON}<span>朗讀</span></button>` : ''}
              ${statusBadge}
            </div>
          </div>
          ${q.askZh ? `<p class="setting-note">${esc(q.askZh)}</p>` : ''}
          ${passageBlock}
          <div class="exam-stem" lang="ja">${underlinedHtml(q.stem, q.passage ? null : q.underline)}</div>

          <div class="exam-options is-review">
            ${q.options.map((opt, idx) => {
              const isCorrect = opt === q.answer;
              const isMine = opt === item.chosen;
              const cls = ['exam-opt', isCorrect ? 'is-correct' : '', isMine && !isCorrect ? 'is-wrong' : ''].filter(Boolean).join(' ');
              const badge = isCorrect ? '✓' : (isMine ? '×' : String(idx + 1));
              const tag = isCorrect
                ? (isMine ? '正確答案（你選對了）' : '正確答案')
                : (isMine ? '你的答案' : '');
              return `
                <div class="${cls}">
                  <span class="exam-opt-num">${badge}</span>
                  <span class="exam-opt-text" lang="ja">${esc(opt)}</span>
                  ${tag ? `<span class="exam-opt-tag">${esc(tag)}</span>` : ''}
                </div>`;
            }).join('')}
          </div>

          <div class="exam-explain-card">
            <div class="exam-explain-title">考點解析</div>
            ${explainList}
          </div>

          <div class="exam-nav-footer">
            <button type="button" class="btn ghost" data-exam-review-prev ${safePos === 0 ? 'disabled' : ''}>
              ${isWrongOnly ? '上一道錯題' : '上一題'}
            </button>
            ${graded.wrongTotal ? '<button type="button" class="btn ghost sm" data-exam-retry-wrong>重做全部錯題</button>' : ''}
            <button type="button" class="btn" data-exam-review-next ${safePos >= indices.length - 1 ? 'disabled' : ''}>
              ${isWrongOnly ? '下一道錯題' : '下一題'}
            </button>
          </div>
        </article>
      </div>`;
  }

  function render() {
    if (view === 'setup') mount.innerHTML = renderSetup();
    else if (view === 'taking') mount.innerHTML = renderTaking();
    else if (view === 'report') mount.innerHTML = renderReport();
    else if (view === 'review') mount.innerHTML = renderReview();
  }

  /* ── Events ──────────────────────────────────────────────── */
  mount.addEventListener('click', (event) => {
    const presetBtn = event.target.closest('[data-exam-preset]');
    if (presetBtn) {
      setup.presetId = presetBtn.dataset.examPreset;
      loadError = '';
      render();
      return;
    }
    const sizeBtn = event.target.closest('[data-exam-size]');
    if (sizeBtn) {
      setup.size = sizeBtn.dataset.examSize;
      render();
      return;
    }
    const timerBtn = event.target.closest('[data-exam-timer]');
    if (timerBtn) {
      setup.timerMode = timerBtn.dataset.examTimer;
      render();
      return;
    }
    if (event.target.closest('[data-exam-start]')) {
      void startExam();
      return;
    }
    if (event.target.closest('[data-exam-clear-history]')) {
      clearHistory();
      render();
      return;
    }
    const optBtn = event.target.closest('[data-exam-opt]');
    if (optBtn && view === 'taking') {
      const idx = Number(optBtn.dataset.examOpt);
      const q = paper.questions[current];
      if (q && idx >= 0 && idx < q.options.length) {
        answers[current] = q.options[idx];
        confirmSubmit = false;
        render();
      }
      return;
    }
    if (event.target.closest('[data-exam-flag]') && view === 'taking') {
      if (flagged.has(current)) flagged.delete(current);
      else flagged.add(current);
      render();
      return;
    }
    if (event.target.closest('[data-exam-toggle-sheet]') && view === 'taking') {
      sheetOpen = !sheetOpen;
      render();
      return;
    }
    if (event.target.closest('[data-exam-toggle-pause]') && view === 'taking') {
      timerPaused = !timerPaused;
      render();
      return;
    }
    const jumpBtn = event.target.closest('[data-exam-jump]');
    if (jumpBtn && view === 'taking') {
      current = Number(jumpBtn.dataset.examJump);
      sheetOpen = false;
      confirmSubmit = false;
      render();
      return;
    }
    if (event.target.closest('[data-exam-prev]') && view === 'taking') {
      if (current > 0) {
        current -= 1;
        confirmSubmit = false;
        render();
      }
      return;
    }
    if (event.target.closest('[data-exam-next]') && view === 'taking') {
      if (current < paper.questions.length - 1) {
        current += 1;
        confirmSubmit = false;
        render();
      }
      return;
    }
    if (event.target.closest('[data-exam-ask-submit]') && view === 'taking') {
      confirmSubmit = true;
      render();
      return;
    }
    if (event.target.closest('[data-exam-cancel-submit]') && view === 'taking') {
      confirmSubmit = false;
      render();
      return;
    }
    if (event.target.closest('[data-exam-confirm-submit]') && view === 'taking') {
      submitExam();
      return;
    }
    if (event.target.closest('[data-exam-quit]') && view === 'taking') {
      stopTimer();
      cancelSpeech();
      view = 'setup';
      render();
      return;
    }
    const reportFilterBtn = event.target.closest('[data-exam-report-filter]');
    if (reportFilterBtn && view === 'report') {
      reportFilter = reportFilterBtn.dataset.examReportFilter === 'wrong' ? 'wrong' : 'all';
      render();
      return;
    }
    if (event.target.closest('[data-exam-go-review]') && view === 'report') {
      openReview(graded.wrongIndices[0] ?? 0, 'wrong');
      return;
    }
    const reviewAt = event.target.closest('[data-exam-review-at]');
    if (reviewAt && view === 'report') {
      openReview(Number(reviewAt.dataset.examReviewAt), reportFilter);
      return;
    }
    if (event.target.closest('[data-exam-retry-wrong]')) {
      startRetryWrong();
      return;
    }
    if (event.target.closest('[data-exam-new]')) {
      stopTimer();
      view = 'setup';
      render();
      return;
    }
    if (event.target.closest('[data-exam-back-report]') && view === 'review') {
      cancelSpeech();
      view = 'report';
      render();
      return;
    }
    const revFilter = event.target.closest('[data-exam-review-filter]');
    if (revFilter && view === 'review') {
      const next = revFilter.dataset.examReviewFilter === 'wrong' ? 'wrong' : 'all';
      if (next !== reviewFilter) {
        const currentQ = reviewIndices()[reviewCursor] ?? 0;
        reviewFilter = next;
        const list = reviewIndices();
        const found = list.indexOf(currentQ);
        reviewCursor = found >= 0 ? found : 0;
        render();
      }
      return;
    }
    const revPos = event.target.closest('[data-exam-review-pos]');
    if (revPos && view === 'review') {
      reviewCursor = Number(revPos.dataset.examReviewPos);
      render();
      return;
    }
    if (event.target.closest('[data-exam-review-prev]') && view === 'review') {
      if (reviewCursor > 0) {
        reviewCursor -= 1;
        render();
      }
      return;
    }
    if (event.target.closest('[data-exam-review-next]') && view === 'review') {
      if (reviewCursor < reviewIndices().length - 1) {
        reviewCursor += 1;
        render();
      }
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
    if (view === 'taking' && paper) {
      if (['1', '2', '3', '4'].includes(event.key)) {
        const idx = Number(event.key) - 1;
        const q = paper.questions[current];
        if (q && idx < q.options.length) {
          answers[current] = q.options[idx];
          confirmSubmit = false;
          render();
        }
      } else if (event.key === 'ArrowRight' && current < paper.questions.length - 1) {
        current += 1;
        confirmSubmit = false;
        render();
      } else if (event.key === 'ArrowLeft' && current > 0) {
        current -= 1;
        confirmSubmit = false;
        render();
      } else if (event.key === 'f' || event.key === 'F') {
        if (flagged.has(current)) flagged.delete(current);
        else flagged.add(current);
        render();
      }
    } else if (view === 'review' && graded) {
      if (event.key === 'ArrowRight' && reviewCursor < reviewIndices().length - 1) {
        reviewCursor += 1;
        render();
      } else if (event.key === 'ArrowLeft' && reviewCursor > 0) {
        reviewCursor -= 1;
        render();
      }
    }
  });

  render();
}
