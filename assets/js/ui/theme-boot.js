/**
 * 在樣式表載入前套用已保存的降特效設定，避免頁面載入瞬間閃過不必要的動畫。
 * 全站固定為純淺色日系教室風；舊版 localStorage 內殘留的 theme/palette/style/background
 * 會安全忽略，不影響啟動。
 */
(() => {
  let stored;
  try {
    stored = JSON.parse(window.localStorage.getItem('lang-learn.prefs.v1'));
  } catch {
    /* 儲存被停用或內容損壞時維持預設 */
  }
  document.documentElement.dataset.reducedEffects = String(stored?.reducedEffects === true);
})();
