/**
 * YouTube IFrame Player 執行期配接器＋無外部影片時的站內朗讀模擬播放器。
 *
 * 刻意在執行期動態載入 YouTube IFrame API（不寫入靜態 HTML），
 * 以維持全站零靜態外部網域相依，並在離線或 YouTube 無法連線時優雅降級。
 * 測試環境可透過 window.__LANG_LEARN_YT_MOCK__ 注入模擬播放器，無須連外網。
 */

import { speak, cancel as cancelSpeech } from '../speech.js';

const YT_API_SRC = 'https://www.youtube.com/iframe_api';
const YT_HOST = 'https://www.youtube-nocookie.com';
const API_LOAD_TIMEOUT_MS = 8000;

let ytApiPromise = null;
let ytCallbackBound = false;
const ytReadyWaiters = new Set();

/**
 * 綁定單一全域 onYouTubeIframeAPIReady 派發器，避免重試時層層疊加閉包。
 */
function ensureGlobalYtReadyHook() {
  if (ytCallbackBound) return;
  ytCallbackBound = true;
  const prevReady = typeof window.onYouTubeIframeAPIReady === 'function' ? window.onYouTubeIframeAPIReady : null;
  window.onYouTubeIframeAPIReady = () => {
    try { prevReady?.(); } catch { /* 保留既有監聽 */ }
    for (const notify of [...ytReadyWaiters]) {
      ytReadyWaiters.delete(notify);
      try { notify(); } catch { /* 隔離個別等待者錯誤 */ }
    }
  };
}

/**
 * 按需載入 YouTube IFrame API（全分頁共用單一請求；失敗或逾時時移除失效 script 以利重試）。
 */
function loadYoutubeApi() {
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ensureGlobalYtReadyHook();

  ytApiPromise = new Promise((resolve, reject) => {
    let settled = false;
    let injectedScript = null;

    const onReady = () => {
      if (window.YT && typeof window.YT.Player === 'function') {
        finish(true, window.YT);
      } else {
        finish(false, new Error('YT_API_INVALID'));
      }
    };

    const finish = (ok, value) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      ytReadyWaiters.delete(onReady);
      if (!ok) {
        ytApiPromise = null;
        if (injectedScript) {
          injectedScript.remove();
          injectedScript = null;
        }
      }
      if (ok) resolve(value);
      else reject(value);
    };

    const timer = window.setTimeout(() => {
      finish(false, new Error('YT_API_TIMEOUT'));
    }, API_LOAD_TIMEOUT_MS);

    ytReadyWaiters.add(onReady);

    const existing = document.querySelector(`script[src="${YT_API_SRC}"]`);
    if (!existing) {
      const script = document.createElement('script');
      script.src = YT_API_SRC;
      script.async = true;
      script.addEventListener('error', () => finish(false, new Error('YT_API_LOAD_ERROR')), { once: true });
      injectedScript = script;
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

/**
 * 內建免版權示範教材專用：沒有綁定 YouTube ID 時，以假名朗讀搭配時間軸模擬推進。
 */
export function createDemoTimelinePlayer({
  cues = [],
  lang = 'ja',
  initialRate = 1,
  onTime,
  onStateChange,
} = {}) {
  const timed = cues.filter((c) => Number.isFinite(c.startSec) && Number.isFinite(c.endSec));
  const duration = timed.length ? Math.max(...timed.map((c) => c.endSec)) : 1;
  let currentSec = timed[0]?.startSec ?? 0;
  let rate = initialRate || 1;
  let playing = false;
  let timer = null;
  let lastTick = 0;
  let lastSpokenIdx = -1;

  const findIndexAt = (sec) => timed.findIndex((c) => sec >= c.startSec - 0.05 && sec < c.endSec);

  const speakCueAt = (idx) => {
    if (idx < 0 || idx >= timed.length) return;
    const cue = timed[idx];
    speak(lang === 'ja' ? (cue.reading || cue.text) : cue.text, lang, { rate });
  };

  const stopTimer = () => {
    if (timer) {
      window.clearInterval(timer);
      timer = null;
    }
  };

  const pause = (reason = 'paused') => {
    if (!playing) return;
    playing = false;
    stopTimer();
    cancelSpeech();
    onStateChange?.(reason);
  };

  const play = () => {
    if (playing) return;
    if (currentSec >= duration - 0.05) {
      currentSec = timed[0]?.startSec ?? 0;
    }
    playing = true;
    lastTick = performance.now();
    lastSpokenIdx = findIndexAt(currentSec);
    speakCueAt(lastSpokenIdx);
    onStateChange?.('playing');
    stopTimer();
    timer = window.setInterval(() => {
      if (!playing) return;
      const now = performance.now();
      const dt = Math.min(0.25, Math.max(0, (now - lastTick) / 1000));
      lastTick = now;
      currentSec += dt * rate;
      if (currentSec >= duration) {
        currentSec = duration;
        onTime?.(currentSec);
        if (playing && currentSec >= duration) pause('ended');
        return;
      }
      const idx = findIndexAt(currentSec);
      if (idx >= 0 && idx !== lastSpokenIdx) {
        lastSpokenIdx = idx;
        speakCueAt(idx);
      }
      onTime?.(currentSec);
    }, 80);
  };

  return {
    mode: 'demo',
    play,
    pause: () => pause('paused'),
    toggle() { if (playing) pause('paused'); else play(); },
    seekTo(sec, { autoplay = false } = {}) {
      currentSec = Math.max(0, Math.min(duration, Number(sec) || 0));
      const idx = findIndexAt(currentSec);
      lastSpokenIdx = idx;
      onTime?.(currentSec);
      if (playing || autoplay) {
        cancelSpeech();
        if (!playing) play();
        else speakCueAt(idx);
      }
    },
    setPlaybackRate(nextRate) {
      rate = Number(nextRate) || 1;
    },
    getCurrentTime: () => currentSec,
    isPlaying: () => playing,
    destroy() {
      playing = false;
      stopTimer();
      cancelSpeech();
    },
  };
}

/**
 * 掛載真實 YouTube 嵌入式播放器（支援測試注入 __LANG_LEARN_YT_MOCK__）。
 * 任何初始化逾時、同步例外或錯誤皆確保銷毀底層 YT.Player 與清除輪詢計時器。
 */
export async function createYoutubePlayer({
  container,
  youtubeId,
  initialRate = 1,
  onReady,
  onTime,
  onStateChange,
  onError,
} = {}) {
  if (!container || !youtubeId) {
    throw new Error('MISSING_YOUTUBE_TARGET');
  }

  if (typeof window.__LANG_LEARN_YT_MOCK__ === 'function') {
    return window.__LANG_LEARN_YT_MOCK__({
      container,
      youtubeId,
      initialRate,
      onReady,
      onTime,
      onStateChange,
      onError,
    });
  }

  let YT;
  try {
    YT = await loadYoutubeApi();
  } catch (cause) {
    onError?.(cause?.message || 'YT_API_UNAVAILABLE');
    throw cause;
  }

  const slot = document.createElement('div');
  slot.className = 'vid-yt-mount';
  container.replaceChildren(slot);

  let destroyed = false;
  let playing = false;
  let pollTimer = null;
  let readyTimer = null;
  let pendingRate = initialRate || 1;
  let player = null;

  const stopPoll = () => {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const cleanup = () => {
    destroyed = true;
    playing = false;
    if (readyTimer) {
      window.clearTimeout(readyTimer);
      readyTimer = null;
    }
    stopPoll();
    try { player?.destroy?.(); } catch { /* 已移除 */ }
    player = null;
  };

  const startPoll = () => {
    stopPoll();
    pollTimer = window.setInterval(() => {
      if (destroyed || !player || typeof player.getCurrentTime !== 'function') return;
      const t = Number(player.getCurrentTime());
      if (Number.isFinite(t)) onTime?.(t);
    }, 80);
  };

  await new Promise((resolve, reject) => {
    let settled = false;
    const rejectClean = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    readyTimer = window.setTimeout(() => {
      rejectClean(new Error('YT_PLAYER_READY_TIMEOUT'));
    }, API_LOAD_TIMEOUT_MS);

    try {
      player = new YT.Player(slot, {
        host: YT_HOST,
        videoId: youtubeId,
        width: '100%',
        height: '100%',
        playerVars: {
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          cc_load_policy: 0,
        },
        events: {
          onReady() {
            if (destroyed) return;
            if (readyTimer) {
              window.clearTimeout(readyTimer);
              readyTimer = null;
            }
            try { player.setPlaybackRate?.(pendingRate); } catch { /* 略過不支援倍速 */ }
            if (!settled) {
              settled = true;
              onReady?.();
              resolve();
            }
          },
          onStateChange(event) {
            if (destroyed) return;
            const state = event?.data;
            if (state === YT.PlayerState.PLAYING) {
              playing = true;
              startPoll();
              onStateChange?.('playing');
            } else if (state === YT.PlayerState.ENDED) {
              playing = false;
              stopPoll();
              const t = Number(player?.getCurrentTime?.());
              if (Number.isFinite(t)) onTime?.(t);
              onStateChange?.('ended');
            } else if (state === YT.PlayerState.PAUSED) {
              playing = false;
              stopPoll();
              const t = Number(player?.getCurrentTime?.());
              if (Number.isFinite(t)) onTime?.(t);
              onStateChange?.('paused');
            } else if (state === YT.PlayerState.BUFFERING) {
              onStateChange?.('buffering');
            }
          },
          onError(event) {
            if (destroyed) return;
            const code = event?.data ?? 'UNKNOWN';
            onError?.(`YT_ERROR_${code}`);
            if (!settled) {
              rejectClean(new Error(`YT_ERROR_${code}`));
            }
          },
        },
      });
    } catch (cause) {
      rejectClean(cause);
    }
  });

  return {
    mode: 'youtube',
    play() {
      if (!destroyed) player?.playVideo?.();
    },
    pause() {
      if (!destroyed) player?.pauseVideo?.();
    },
    toggle() {
      if (destroyed) return;
      if (playing) player?.pauseVideo?.();
      else player?.playVideo?.();
    },
    seekTo(sec, { autoplay = false } = {}) {
      if (destroyed) return;
      const target = Math.max(0, Number(sec) || 0);
      player?.seekTo?.(target, true);
      onTime?.(target);
      if (autoplay) player?.playVideo?.();
    },
    setPlaybackRate(nextRate) {
      pendingRate = Number(nextRate) || 1;
      if (!destroyed) {
        try { player?.setPlaybackRate?.(pendingRate); } catch { /* 略過 */ }
      }
    },
    getCurrentTime() {
      if (destroyed || !player || typeof player.getCurrentTime !== 'function') return 0;
      const t = Number(player.getCurrentTime());
      return Number.isFinite(t) ? t : 0;
    },
    isPlaying: () => playing,
    destroy: cleanup,
  };
}
