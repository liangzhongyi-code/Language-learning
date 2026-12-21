/**
 * 語言首頁的「今日學習」卡片與左側田字格「今日一詞」大字卡：
 * 只計算預覽、不建立清單，進入每日頁才實際保存。
 */
import { awaitLearningStore } from './storage-gate.js';
import { createDailyService } from './platform/daily-service.js';
import { storageMessage } from './platform/learning-store.js';
import { loadPrefs } from './prefs.js';
import { levelLabel } from '../data/shared/levels.js';
import { speakTextOf } from '../core/speech-text.js';
import { bindSpeakButtons } from './speech.js';

const POS_LABEL = {
  noun: '名詞',
  verb: '動詞',
  adjective: '形容詞',
  adverb: '副詞',
  other: '常用詞',
};

const esc = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * 依當日日期從題庫穩定挑出一筆代表單字，填入首頁左側「今日一詞」大字卡並掛載朗讀。
 */
function renderWordOfDay(lang, words, level) {
  const host = document.getElementById('wotd');
  if (!host || !Array.isArray(words) || !words.length) return;
  const now = new Date();
  const daySeed = now.getFullYear() * 1000 + (now.getMonth() + 1) * 37 + now.getDate();
  const picked = words[daySeed % words.length];
  if (!picked) return;
  const pos = POS_LABEL[picked.pos] || '常用詞';
  const reading = picked.reading
    ? `${picked.reading}${picked.romaji ? ` · ${picked.romaji}` : ''}`
    : (picked.romaji || pos);
  const speakText = speakTextOf(picked, lang);
  host.dataset.speak = speakText;
  host.dataset.speakLang = lang;
  host.setAttribute('aria-label', `今日一詞：${picked.target}，${picked.zh}，點一下聽發音`);
  host.innerHTML = `
    <span class="wotd-badge">今日一詞 · ${esc(levelLabel(lang, level))} ${esc(pos)}</span>
    <div class="wotd-main">
      <div class="wotd-word" lang="${esc(lang)}">${esc(picked.target)}</div>
      <div class="wotd-reading">${esc(reading)}</div>
      <div class="wotd-meaning">${esc(picked.zh)}</div>
    </div>
    <div class="wotd-foot">
      <span>點一下聽發音</span>
      <span aria-hidden="true">🔊</span>
    </div>`;
  bindSpeakButtons(host.parentElement || host, lang);
}

export function renderTodayCard(mount, { lang, words }) {
  if (!mount) return;
  const prefs = loadPrefs();
  const settings = {
    level: [1, 2, 3, 4, 5].includes(prefs[`daily.${lang}.level`]) ? prefs[`daily.${lang}.level`] : 1,
    newLimit: [0, 5, 10, 20].includes(prefs[`daily.${lang}.newLimit`]) ? prefs[`daily.${lang}.newLimit`] : 5,
    reviewLimit: 20,
  };
  renderWordOfDay(lang, words, settings.level);

  awaitLearningStore(mount, async (store) => {
    try {
      const view = await createDailyService({ store, lang, words }).preview(settings);
      const s = view.summary;
      const done = view.plan.status === 'completed';
      const parts = [];
      if (s.reviewCount) parts.push(`待複習 <b>${s.reviewCount}</b>`);
      if (s.newCount) parts.push(`新字 <b>${s.newCount}</b>`);
      if (s.completedCount) parts.push(`已完成 <b>${s.completedCount}</b>`);
      mount.innerHTML = `
        <div class="card today-card">
          <div class="stats">
            <div>
              <div class="lbl">今日學習 · ${levelLabel(lang, settings.level)}</div>
              <p class="daily-summary">${done ? '今天的清單已完成。' : parts.join('　·　') || '今天沒有待辦。'}${s.remainingDue ? `　另有 <b>${s.remainingDue}</b> 個到期題排在下一段` : ''}</p>
            </div>
            <div class="spacer"></div>
            <a class="btn ghost sm" href="./daily.html">${done ? '查看今日' : s.completedCount ? '繼續今日學習' : '查看清單'}</a>
          </div>
        </div>`;
    } catch (error) {
      mount.innerHTML = `<p class="stats-due" role="alert">今日清單暫時無法計算：${storageMessage(error)}</p>`;
    }
  });
}
