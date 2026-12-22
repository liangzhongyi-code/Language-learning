/**
 * 外觀設定的合法值。匯入舊備份或手改資料時，逐欄回到安全預設。
 */
export const DEFAULT_SKIN = 'obsidian';
export const SKINS = [
  { value: 'obsidian', label: '極簡墨夜', note: '炭黑專注' },
  { value: 'midnight', label: '深夜書房', note: '深藍石板' },
  { value: 'chalkboard', label: '夜間黑板', note: '墨綠粉筆' },
  { value: 'twilight', label: '暮紫夜讀', note: '深紫溫潤' },
  { value: 'classroom', label: '日系教室', note: '淺色文具' },
];
export const PALETTES = [
  { value: 'classic', label: '經典靛藍', note: '沉靜深藍' },
  { value: 'mono', label: '極簡墨韻', note: '純粹墨黑' },
  { value: 'violet', label: '暮紫星雲', note: '俐落深紫' },
  { value: 'mint', label: '松針薄荷', note: '護眼森綠' },
];
export const BACKGROUNDS = [
  { value: 'plain', label: '純色', note: '專注閱讀' },
  { value: 'aurora', label: '柔光', note: '漸層光暈' },
  { value: 'dust', label: '微塵', note: '光點與柔光' },
];
export const STYLES = [
  { value: 'modern', label: '現代俐落', note: '細線微影' },
  { value: 'soft', label: '溫潤圓角', note: '柔和立體' },
  { value: 'editorial', label: '極簡紙本', note: '襯線閱讀' },
  { value: 'notebook', label: '日系筆記', note: '彩條分格', badge: '測試中' },
];

export function normalizeAppearance(value) {
  return {
    skin: SKINS.some((s) => s.value === value?.skin) ? value.skin : DEFAULT_SKIN,
    theme: value?.theme === 'dark' ? 'dark' : 'light',
    palette: PALETTES.some((p) => p.value === value?.palette) ? value.palette : 'classic',
    background: BACKGROUNDS.some((b) => b.value === value?.background) ? value.background : 'plain',
    style: STYLES.some((s) => s.value === value?.style) ? value.style : 'modern',
    reducedEffects: value?.reducedEffects === true,
  };
}
