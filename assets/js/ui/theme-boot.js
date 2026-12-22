/**
 * 在樣式表載入前套用已保存的介面風格包與降特效設定，避免頁面載入瞬間閃爍。
 * 預設風格為極簡墨夜（obsidian）；舊版 localStorage 內殘留的 theme/palette/style/background
 * 會安全忽略，未知 skin 一律回落至 obsidian。
 */
(() => {
  const VALID_SKINS = new Set(['obsidian', 'midnight', 'chalkboard', 'twilight', 'classroom']);
  let stored;
  try {
    stored = JSON.parse(window.localStorage.getItem('lang-learn.prefs.v1'));
  } catch {
    /* 儲存被停用或內容損壞時維持預設 */
  }
  const skin = typeof stored?.skin === 'string' && VALID_SKINS.has(stored.skin) ? stored.skin : 'obsidian';
  document.documentElement.dataset.skin = skin;
  document.documentElement.dataset.reducedEffects = String(stored?.reducedEffects === true);
})();
