import { SKINS, normalizeAppearance } from '../core/appearance.js';
import { FREQUENCY_PRESETS, normalizeQuizFrequency, frequencySummary } from '../core/quiz-frequency.js';
import { loadPrefs, savePrefs, PREFS_KEY, PREFS_IMPORTED_EVENT, PREFS_CHANGED_EVENT } from './prefs.js';

export const APPEARANCE_EVENT = 'lang-learn:appearance-changed';
let state = normalizeAppearance(loadPrefs());
let freqState = normalizeQuizFrequency(loadPrefs());
let panel;
const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');

function syncSystemEffects() {
  const note = panel?.querySelector('[data-system-effects]');
  if (note) note.hidden = !motionPreference?.matches;
}

/**
 * 同步介面風格、降特效與自由測驗出題頻率到 DOM，不重建控制項以保留鍵盤焦點。
 */
function apply() {
  const root = document.documentElement;
  root.dataset.skin = state.skin;
  root.dataset.reducedEffects = String(state.reducedEffects);
  panel?.querySelectorAll('[data-appearance]').forEach((input) => {
    const key = input.dataset.appearance;
    input.checked = input.type === 'checkbox' ? state[key] : state[key] === input.value;
  });
  panel?.querySelectorAll?.('[data-freq-preset]')?.forEach((input) => {
    input.checked = freqState.quizFreqPreset === input.value;
  });
  const weakSlider = panel?.querySelector?.('[data-freq-range="weak"]');
  if (weakSlider) weakSlider.value = freqState.quizWeakWeight;
  const masteredSlider = panel?.querySelector?.('[data-freq-range="mastered"]');
  if (masteredSlider) masteredSlider.value = freqState.quizMasteredWeight;
  const weakOut = panel?.querySelector?.('[data-freq-value="weak"]');
  if (weakOut) weakOut.textContent = `${freqState.quizWeakWeight}×`;
  const masteredOut = panel?.querySelector?.('[data-freq-value="mastered"]');
  if (masteredOut) masteredOut.textContent = `${freqState.quizMasteredWeight}×`;
  const freqNote = panel?.querySelector?.('[data-freq-summary]');
  if (freqNote) {
    freqNote.textContent = `${freqState.quizFreqPreset === 'custom' ? '自訂倍率：' : ''}${frequencySummary(freqState)}`;
  }
  syncSystemEffects();
  window.dispatchEvent(new Event(APPEARANCE_EVENT));
}

export function setAppearance(key, value) {
  if (!Object.prototype.hasOwnProperty.call(state, key)) return;
  state = normalizeAppearance({ ...state, [key]: value });
  const saved = savePrefs({ ...loadPrefs(), ...state });
  apply();
  const status = panel?.querySelector('[data-appearance-status]');
  if (status) status.textContent = saved ? '已套用並儲存。' : '已套用；瀏覽器無法保存，重新開啟後可能恢復預設。';
}

export function setQuizFrequency(patch) {
  const nextRaw = Object.prototype.hasOwnProperty.call(patch, 'quizFreqPreset')
    ? { quizFreqPreset: patch.quizFreqPreset }
    : {
      quizFreqPreset: 'custom',
      quizWeakWeight: patch.quizWeakWeight ?? freqState.quizWeakWeight,
      quizMasteredWeight: patch.quizMasteredWeight ?? freqState.quizMasteredWeight,
    };
  freqState = normalizeQuizFrequency(nextRaw);
  const saved = savePrefs({
    ...loadPrefs(),
    quizFreqPreset: freqState.quizFreqPreset,
    quizWeakWeight: freqState.quizWeakWeight,
    quizMasteredWeight: freqState.quizMasteredWeight,
  });
  apply();
  const status = panel?.querySelector('[data-appearance-status]');
  if (status) status.textContent = saved ? '已套用並儲存。' : '已套用；瀏覽器無法保存，重新開啟後可能恢復預設。';
}

function reload() {
  const loaded = loadPrefs();
  state = normalizeAppearance(loaded);
  freqState = normalizeQuizFrequency(loaded);
  apply();
}

apply();
window.addEventListener(PREFS_IMPORTED_EVENT, reload);
window.addEventListener(PREFS_CHANGED_EVENT, reload);
if (motionPreference?.addEventListener) motionPreference.addEventListener('change', syncSystemEffects);
else motionPreference?.addListener?.(syncSystemEffects);
window.addEventListener('storage', (event) => {
  if (event.key === PREFS_KEY || event.key === null) reload();
});

export function appearanceHtml() {
  return `<details class="appearance" data-appearance-panel>
    <summary class="appearance-toggle">設定</summary>
    <section class="appearance-panel" aria-label="學習設定">
      <div class="appearance-head"><div><h2>學習設定</h2><p>調整介面風格、自由測驗出題頻率與介面動態，所有頁面即時套用。</p></div>
        <button type="button" class="appearance-close" data-appearance-close aria-label="關閉設定">×</button></div>
      <fieldset class="skin-fieldset"><legend>介面風格</legend>
        <div class="skin-grid">
          ${SKINS.map((s) => `<label class="skin-card" data-skin-opt="${s.value}"><input type="radio" name="appearance-skin" data-appearance="skin" value="${s.value}"><span class="skin-swatch" aria-hidden="true"><span class="skin-swatch-card"></span><span class="skin-swatch-dot"></span></span><span class="skin-meta"><span class="skin-title">${s.label}</span><small class="skin-note">${s.note}</small></span></label>`).join('')}
        </div>
      </fieldset>
      <fieldset class="freq-fieldset"><legend>自由測驗出題頻率</legend>
        <div class="freq-preset-grid">
          ${FREQUENCY_PRESETS.map((p) => {
            const ratio = p.weakWeight === '1' && p.masteredWeight === '1'
              ? '全題 1× 均等'
              : `易錯 ${p.weakWeight}× · 已對 ${p.masteredWeight}×`;
            return `<label class="freq-card"><input type="radio" name="quiz-freq-preset" data-freq-preset value="${p.value}"><span class="freq-card-head"><span class="freq-card-title">${p.label}</span><span class="freq-card-dot" aria-hidden="true"></span></span><small class="freq-card-ratio">${ratio}</small></label>`;
          }).join('')}
        </div>
        <p class="freq-summary-note" data-freq-summary></p>
        <details class="freq-advanced">
          <summary>進階倍率微調</summary>
          <label class="freq-range-row"><span>易錯題加權</span><input type="range" min="1" max="5" step="0.5" data-freq-range="weak"><output data-freq-value="weak"></output></label>
          <label class="freq-range-row"><span>已答對題降權</span><input type="range" min="0.1" max="1" step="0.1" data-freq-range="mastered"><output data-freq-value="mastered"></output></label>
        </details>
      </fieldset>
      <fieldset><legend>介面動態</legend>
        <label class="appearance-effects"><input type="checkbox" data-appearance="reducedEffects">降低特效</label>
        <p class="appearance-note">勾選後關閉過渡動畫與導覽列模糊效果。</p>
        <p class="appearance-note" data-system-effects hidden>系統目前已啟用「減少動態」，頁面已自動停用動畫與模糊效果。</p>
      </fieldset>
      <p class="appearance-status" data-appearance-status role="status" aria-live="polite">選擇會自動保存，也會跟著備份匯出。</p>
    </section>
  </details>`;
}

/**
 * 非模態面板：不攔截頁面操作，Escape／關閉鍵回到入口，點外側收合。
 */
export function bindAppearance() {
  panel = document.querySelector('[data-appearance-panel]');
  if (!panel) return;
  apply();
  const fitPanel = () => {
    if (!panel.open) return;
    const content = panel.querySelector('.appearance-panel');
    const room = Math.max(0, window.innerHeight - content.getBoundingClientRect().top - 16);
    content.style.setProperty('--appearance-room', `${room}px`);
  };
  panel.addEventListener('toggle', fitPanel);
  window.addEventListener('resize', fitPanel);
  const close = (restoreFocus) => {
    panel.open = false;
    if (restoreFocus) panel.querySelector('summary').focus();
  };
  panel.addEventListener('change', (event) => {
    const input = event.target;
    if (input.dataset?.appearance) {
      setAppearance(input.dataset.appearance, input.type === 'checkbox' ? input.checked : input.value);
    } else if (input.dataset?.freqPreset !== undefined) {
      setQuizFrequency({ quizFreqPreset: input.value });
    } else if (input.dataset?.freqRange === 'weak') {
      setQuizFrequency({ quizWeakWeight: input.value });
    } else if (input.dataset?.freqRange === 'mastered') {
      setQuizFrequency({ quizMasteredWeight: input.value });
    }
  });
  panel.querySelector('[data-appearance-close]').addEventListener('click', () => close(true));
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panel.open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  });
  document.addEventListener('click', (event) => {
    if (panel.open && !panel.contains(event.target)) close(false);
  });
}
