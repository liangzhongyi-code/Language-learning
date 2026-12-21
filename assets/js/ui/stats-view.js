/**
 * 語言首頁的統計摘要（馬卡龍三格迷你數據卡）。
 *
 * 沒有紀錄時顯示引導文案而不是 0%——一個從沒玩過的人看到「正確率 0%」
 * 會以為自己很爛，那是資料呈現的錯，不是他的錯。
 *
 * 資料來源是交易式學習儲存（IndexedDB）；就緒前只顯示載入狀態，
 * 讀取失敗交給 storage-gate 顯示救援選項，不畫出一個假的空白統計。
 */

import { statsOfLang } from '../core/stats.js';
import { progressOfLang } from '../core/progress.js';
import { awaitLearningStore } from './storage-gate.js';
import { storageMessage } from './platform/learning-store.js';

const LANG_LABEL = { en: '英文', ja: '日文' };

function dueLine(p) {
  const parts = [
    p.due ? `今天有 <b>${p.due}</b> 個題目該複習` : '',
    p.weak ? `<b>${p.weak}</b> 個還沒練熟` : '',
  ].filter(Boolean);
  return `${parts.join('　·　')}。測驗頁的「範圍」可以只練這些。`;
}

/**
 * 畫出某個語言的累計統計，並掛上清除按鈕
 */
export function renderLangStats(mount, lang) {
  if (!mount) return;

  let clearNotice = '';
  const noticeHtml = () => (clearNotice ? `<p class="stats-due" role="status">${clearNotice}</p>` : '');
  const clearButton = '<button class="btn ghost sm" data-clear>清除紀錄</button>';

  async function draw(store) {
    let view;
    try {
      view = await store.legacyView(lang);
    } catch (error) {
      mount.innerHTML = `<p class="stats-due" role="alert">${storageMessage(error)}</p>`;
      return;
    }
    const s = statsOfLang(view.stats, lang);
    const p = progressOfLang(view.progress, lang, Date.now());

    if (!s.hasData) {
      mount.innerHTML = `
        <div class="stats mini-stats">
          <div class="mini-stat is-peach">
            <div class="num">—</div>
            <div class="lbl">累計正確率</div>
          </div>
          <div class="mini-stat is-mint">
            <div class="num">0</div>
            <div class="lbl">已完成局數</div>
          </div>
          <div class="mini-stat is-butter">
            <div class="num">${p.tracked || 0}</div>
            <div class="lbl">已追蹤題數</div>
          </div>
        </div>
        <div class="hero-stats-foot">
          <span class="hint">還沒有${LANG_LABEL[lang]}的練習紀錄——開始第一局吧。</span>
          ${p.tracked ? clearButton : ''}
        </div>
        ${p.tracked ? `<p class="stats-due">還有 <b>${p.tracked}</b> 筆逐題紀錄，複習排程照常。</p>` : ''}${noticeHtml()}`;
      bindClear(store);
      return;
    }

    mount.innerHTML = `
      <div class="stats mini-stats">
        <div class="mini-stat is-peach">
          <div class="num">${s.accuracy}<small>%</small></div>
          <div class="lbl">累計正確率</div>
        </div>
        <div class="mini-stat is-mint">
          <div class="num">${s.sessions}</div>
          <div class="lbl">已完成局數</div>
        </div>
        <div class="mini-stat is-butter">
          <div class="num">${s.correct}<small>/${s.answered}</small></div>
          <div class="lbl">答對 / 總題數</div>
        </div>
      </div>
      <div class="hero-stats-foot">
        ${p.due || p.weak ? `<p class="stats-due">${dueLine(p)}</p>` : '<span></span>'}
        ${clearButton}
      </div>
      ${noticeHtml()}`;
    bindClear(store);
  }

  function bindClear(store) {
    mount.querySelector('[data-clear]')?.addEventListener('click', async () => {
      const ok = window.confirm(
        '確定要清除全部的學習紀錄嗎？\n\n這會一併清掉英文與日文的統計、逐題紀錄與複習排程、每日清單、單字簿、筆記、成就與還原點，而且無法復原。設定會保留。\n\n建議先到首頁的「備份」帶走一份。'
      );
      if (!ok) return;
      try {
        await store.clearAll();
        clearNotice = '已清除全部學習紀錄。';
      } catch (error) {
        clearNotice = `沒有清除任何資料：${storageMessage(error)}`;
      }
      await draw(store);
    });
  }

  awaitLearningStore(mount, draw);
}
