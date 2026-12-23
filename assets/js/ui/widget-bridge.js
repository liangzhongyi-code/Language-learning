/**
 * 角落桌寵 Windows 外殼（Tauri）與網頁之間的薄橋接層。
 *
 * - 在 Windows 桌寵外殼中：透過外殼注入的 window.__LANG_LEARN_WIDGET__ 呼叫原生指令
 *   （縮放三段尺寸、貼齊角落、拖曳無邊框視窗、全域快捷鍵、置頂、開機自啟、檢查與安裝更新）。
 * - 在一般瀏覽器中：優雅降級為網頁預覽模式，所有介面互動仍可運作不報錯。
 *
 * 注意：故意不碰 window.__TAURI__，避免與離線原生 SQLite repository 偵測（nativeInvoke）衝突。
 */

const RELEASE_PAGE = 'https://github.com/liangzhongyi-code/Language-learning/releases';

function api() {
  return typeof window !== 'undefined' && window.__LANG_LEARN_WIDGET__
    ? window.__LANG_LEARN_WIDGET__
    : null;
}

export function isDesktopWidget() {
  return Boolean(api() && typeof api().invoke === 'function');
}

async function call(command, payload = {}) {
  const host = api();
  if (!host || typeof host.invoke !== 'function') return null;
  return host.invoke(command, payload);
}

export async function getDesktopState() {
  if (!isDesktopWidget()) {
    return {
      desktop: false,
      version: 'web-preview',
      mode: 'mini',
      alwaysOnTop: false,
      shortcut: 'Alt+Q',
      autostart: false,
      releaseUrl: RELEASE_PAGE,
    };
  }
  try {
    const state = await call('widget_get_state');
    return {
      desktop: true,
      version: state?.version || '0.1.0',
      mode: state?.mode || 'mini',
      alwaysOnTop: state?.alwaysOnTop !== false,
      shortcut: state?.shortcut || 'Alt+Q',
      autostart: state?.autostart === true,
      releaseUrl: state?.releaseUrl || RELEASE_PAGE,
    };
  } catch {
    return {
      desktop: true,
      version: '0.1.0',
      mode: 'mini',
      alwaysOnTop: true,
      shortcut: 'Alt+Q',
      autostart: false,
      releaseUrl: RELEASE_PAGE,
    };
  }
}

export async function setDesktopMode(mode) {
  return call('widget_set_mode', { mode });
}

export async function snapDesktopCorner(corner) {
  return call('widget_snap_corner', { corner });
}

export async function setDesktopAlwaysOnTop(enabled) {
  return call('widget_set_always_on_top', { enabled: Boolean(enabled) });
}

export async function hideDesktopWindow() {
  return call('widget_hide');
}

export async function startDesktopDrag() {
  return call('widget_start_drag');
}

export async function startDesktopResize(direction) {
  return call('widget_start_resize', { direction });
}

export async function openDesktopAuthUrl(url) {
  return call('widget_open_auth_url', { url });
}

export async function setDesktopShortcut(shortcut) {
  return call('widget_set_shortcut', { shortcut });
}

export async function setDesktopAutostart(enabled) {
  return call('widget_set_autostart', { enabled: Boolean(enabled) });
}

export async function checkDesktopUpdate() {
  if (!isDesktopWidget()) {
    return {
      status: 'web',
      currentVersion: 'web',
      message: '目前為瀏覽器版，重新整理頁面即為最新內容；Windows 桌寵版內建一鍵自動更新。',
      releaseUrl: RELEASE_PAGE,
    };
  }
  return call('widget_check_update');
}

export async function installDesktopUpdate() {
  if (!isDesktopWidget()) return null;
  return call('widget_install_update');
}

export async function openDesktopReleasePage() {
  if (isDesktopWidget()) {
    try {
      await call('widget_open_release_page');
      return;
    } catch {
      /* 失敗時改用一般開啟 */
    }
  }
  window.open(RELEASE_PAGE, '_blank', 'noopener,noreferrer');
}

export function onDesktopEvent(handler) {
  if (typeof window === 'undefined' || typeof handler !== 'function') return () => {};
  const listener = (event) => {
    if (event?.detail) handler(event.detail);
  };
  window.addEventListener('lang-learn:desktop-event', listener);
  return () => window.removeEventListener('lang-learn:desktop-event', listener);
}
