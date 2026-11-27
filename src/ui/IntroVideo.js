export const INTRO_VIDEO_URL = 'video/intro.mp4';

const PRELOAD_DELAY_MS = 600;
const PRE_END_FADE_LEAD_SEC = 0.35;
const FADE_TO_GAME_MS = 350;
const FALLBACK_FADE_MS = 260;
const FALLBACK_NOTICE_MS = 650;
const LOAD_TIMEOUT_MS = 9000;
const PREPARE_MAX_MS = 22000;
const DEFAULT_PLAYBACK_TIMEOUT_MS = 16000;

/**
 * Full-screen cinematic intro video player with styled preparation loading screen,
 * controlled error-reporting fallback, and fade transition into live gameplay.
 *
 * @param {HTMLElement} parentEl
 */
export function createIntroVideoOverlay(parentEl) {
  const overlayEl = document.createElement('div');
  overlayEl.className = 'intro-video-overlay';
  overlayEl.setAttribute('aria-hidden', 'true');
  overlayEl.innerHTML = `
    <video
      class="intro-video js-intro-video"
      playsinline
      webkit-playsinline
      preload="auto"
    ></video>
    <div class="intro-video-loading js-intro-loading" role="status" aria-live="polite">
      <div class="intro-loading-card">
        <div class="intro-loading-spinner" aria-hidden="true"></div>
        <div class="intro-loading-title">DEPLOYING TO LAST ZONE</div>
        <div class="intro-loading-text js-intro-loading-text">Preparing battleground...</div>
      </div>
    </div>
    <div class="intro-video-fallback js-intro-fallback" role="status" aria-live="polite"></div>
  `;
  parentEl.appendChild(overlayEl);

  const videoEl = /** @type {HTMLVideoElement} */ (overlayEl.querySelector('.js-intro-video'));
  const loadingTextEl = /** @type {HTMLElement} */ (overlayEl.querySelector('.js-intro-loading-text'));
  const fallbackEl = /** @type {HTMLElement} */ (overlayEl.querySelector('.js-intro-fallback'));

  let disposed = false;
  let active = false;
  let transitioning = false;
  let preloadTriggered = false;
  let videoListenersAttached = false;

  let preloadTimerId = 0;
  let loadTimeoutId = 0;
  let playbackTimeoutId = 0;
  let fallbackNoticeTimerId = 0;
  let fadeGameTimerId = 0;
  let rafId = 0;
  let rafSubId = 0;
  let prepareSafetyId = 0;

  /** @type {(() => void) | null} */
  let currentOnPreloadMatch = null;
  /** @type {(() => Promise<unknown>) | null} */
  let currentWaitForReady = null;
  /** @type {(() => void) | null} */
  let currentOnReadyForMatch = null;
  /** @type {(() => void) | null} */
  let currentOnComplete = null;
  /** @type {((reason: string) => void) | null} */
  let currentOnFallback = null;
  /** @type {((error: unknown) => void) | null} */
  let currentOnPrepareFailed = null;
  let playSessionId = 0;

  const setLoadingText = (text) => {
    if (loadingTextEl) {
      loadingTextEl.textContent = text;
    }
  };

  const clearTimers = () => {
    window.clearTimeout(preloadTimerId);
    window.clearTimeout(loadTimeoutId);
    window.clearTimeout(playbackTimeoutId);
    window.clearTimeout(fallbackNoticeTimerId);
    window.clearTimeout(fadeGameTimerId);
    window.clearTimeout(prepareSafetyId);
    window.cancelAnimationFrame(rafId);
    window.cancelAnimationFrame(rafSubId);
    preloadTimerId = 0;
    loadTimeoutId = 0;
    playbackTimeoutId = 0;
    fallbackNoticeTimerId = 0;
    fadeGameTimerId = 0;
    prepareSafetyId = 0;
    rafId = 0;
    rafSubId = 0;
  };

  const unloadVideo = () => {
    try {
      videoEl.pause();
    } catch {
      // Ignore media pause errors during teardown
    }
    if (videoEl.hasAttribute('src')) {
      videoEl.removeAttribute('src');
      videoEl.load();
    }
  };

  const resetVisualClasses = () => {
    overlayEl.classList.remove(
      'is-active',
      'is-preparing',
      'is-fallback',
      'is-fading-to-black',
      'is-fading-out',
      'is-fast-fade'
    );
    videoEl.classList.remove('is-ready');
    if (fallbackEl) fallbackEl.textContent = '';
    overlayEl.setAttribute('aria-hidden', 'true');
  };

  const clearCallbacks = () => {
    currentOnPreloadMatch = null;
    currentWaitForReady = null;
    currentOnReadyForMatch = null;
    currentOnComplete = null;
    currentOnFallback = null;
    currentOnPrepareFailed = null;
  };

  const finishAndReset = () => {
    clearTimers();
    detachVideoListeners();
    unloadVideo();
    resetVisualClasses();
    active = false;
    transitioning = false;
    preloadTriggered = false;
    const doneCb = currentOnComplete;
    clearCallbacks();
    doneCb?.();
  };

  const abortFromPrepareFailure = (error) => {
    if (disposed) return;
    playSessionId += 1;
    clearTimers();
    detachVideoListeners();
    unloadVideo();
    resetVisualClasses();
    active = false;
    transitioning = false;
    preloadTriggered = false;
    const failedCb = currentOnPrepareFailed;
    const doneCb = currentOnComplete;
    clearCallbacks();
    console.error('[IntroVideo] Match initialization failed before intro playback:', error);
    failedCb?.(error);
    doneCb?.();
  };

  const armPlaybackTimeout = () => {
    window.clearTimeout(playbackTimeoutId);
    const durSec = videoEl.duration;
    const remainingSec =
      Number.isFinite(durSec) && durSec > 0
        ? Math.max(3.0, durSec - (videoEl.currentTime || 0) + 4.0)
        : DEFAULT_PLAYBACK_TIMEOUT_MS / 1000;
    playbackTimeoutId = window.setTimeout(() => {
      if (active && !transitioning && !document.hidden) {
        triggerFallback('Intro video playback timed out');
      }
    }, remainingSec * 1000);
  };

  const scheduleMatchPreload = () => {
    if (preloadTriggered || preloadTimerId !== 0 || !currentOnPreloadMatch) return;
    preloadTimerId = window.setTimeout(() => {
      preloadTimerId = 0;
      if (disposed || !active || transitioning || preloadTriggered) return;
      preloadTriggered = true;
      const preloadCb = currentOnPreloadMatch;
      currentOnPreloadMatch = null;
      preloadCb?.();
    }, PRELOAD_DELAY_MS);
  };

  const revealMatchAfterReady = (fadeMs) => {
    const session = playSessionId;
    const waitCb = currentWaitForReady;
    const readyCb = currentOnReadyForMatch;
    currentWaitForReady = null;
    currentOnReadyForMatch = null;
    currentOnPreloadMatch = null;

    const proceed = () => {
      if (disposed || !active || session !== playSessionId) return;
      readyCb?.();

      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (disposed || !active || session !== playSessionId) return;
        if (fadeMs === FALLBACK_FADE_MS) {
          overlayEl.classList.add('is-fast-fade');
        }
        overlayEl.classList.add('is-fading-out');
        fadeGameTimerId = window.setTimeout(() => {
          fadeGameTimerId = 0;
          if (!disposed && session === playSessionId) {
            finishAndReset();
          }
        }, fadeMs);
      });
    };

    if (waitCb) {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        proceed();
      };
      const safetyId = window.setTimeout(done, 8000);
      Promise.resolve()
        .then(() => waitCb())
        .catch((err) => {
          console.error('[IntroVideo] Match readiness wait error:', err);
        })
        .finally(() => {
          window.clearTimeout(safetyId);
          done();
        });
    } else {
      proceed();
    }
  };

  const triggerBlackTransition = () => {
    if (disposed || !active || transitioning) return;
    transitioning = true;
    clearTimers();
    detachVideoListeners();
    overlayEl.classList.remove('is-preparing', 'is-fallback');

    if (!preloadTriggered && currentOnPreloadMatch) {
      preloadTriggered = true;
      const preloadCb = currentOnPreloadMatch;
      currentOnPreloadMatch = null;
      preloadCb?.();
    }

    revealMatchAfterReady(FADE_TO_GAME_MS);
  };

  const triggerFallback = (reason = 'Intro video unavailable') => {
    if (disposed || !active || transitioning) return;
    transitioning = true;
    const session = playSessionId;
    clearTimers();
    detachVideoListeners();
    unloadVideo();
    overlayEl.classList.remove('is-preparing');

    console.error(`[IntroVideo] Controlled fallback activated: ${reason}`);
    const fallbackCb = currentOnFallback;
    currentOnFallback = null;
    fallbackCb?.(reason);

    if (fallbackEl) {
      fallbackEl.textContent = `${reason}. Entering match...`;
    }
    overlayEl.classList.add('is-fallback');

    if (!preloadTriggered && currentOnPreloadMatch) {
      preloadTriggered = true;
      const preloadCb = currentOnPreloadMatch;
      currentOnPreloadMatch = null;
      preloadCb?.();
    }

    fallbackNoticeTimerId = window.setTimeout(() => {
      fallbackNoticeTimerId = 0;
      if (disposed || !active || session !== playSessionId) return;
      revealMatchAfterReady(FALLBACK_FADE_MS);
    }, FALLBACK_NOTICE_MS);
  };

  const revealPlayingVideo = () => {
    if (disposed || !active || transitioning) return;
    window.clearTimeout(loadTimeoutId);
    loadTimeoutId = 0;
    videoEl.classList.add('is-ready');
    if (overlayEl.classList.contains('is-preparing')) {
      const session = playSessionId;
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (disposed || !active || transitioning || session !== playSessionId) return;
        overlayEl.classList.remove('is-preparing');
      });
    }
  };

  const onLoadedMetadata = () => {
    if (disposed || !active || transitioning) return;
    armPlaybackTimeout();
  };

  const onLoadedData = () => {
    if (disposed || !active || transitioning) return;
    videoEl.classList.add('is-ready');
    armPlaybackTimeout();
  };

  const onPlaying = () => {
    if (disposed || !active || transitioning) return;
    revealPlayingVideo();
    armPlaybackTimeout();
    scheduleMatchPreload();
  };

  const onTimeUpdate = () => {
    if (disposed || !active || transitioning || document.hidden) return;
    if (videoEl.currentTime > 0 && overlayEl.classList.contains('is-preparing')) {
      revealPlayingVideo();
      scheduleMatchPreload();
    }
    const dur = videoEl.duration;
    if (Number.isFinite(dur) && dur > 1.2 && videoEl.currentTime >= dur - PRE_END_FADE_LEAD_SEC) {
      triggerBlackTransition();
    }
  };

  const onEnded = () => {
    triggerBlackTransition();
  };

  const onError = () => {
    const code = videoEl.error?.code;
    triggerFallback(code ? `Intro video failed to load (media error ${code})` : 'Intro video failed to load');
  };

  const onVisibilityChange = () => {
    if (disposed || !active || transitioning) return;
    if (document.hidden) {
      window.clearTimeout(playbackTimeoutId);
      playbackTimeoutId = 0;
    } else {
      if (videoEl.ended) {
        triggerBlackTransition();
        return;
      }
      if (videoEl.paused) {
        const p = videoEl.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            videoEl.muted = true;
            const retry = videoEl.play();
            if (retry && typeof retry.catch === 'function') {
              retry.catch((err) => {
                triggerFallback(`Intro video resume blocked (${err?.name || 'autoplay error'})`);
              });
            }
          });
        }
      }
      armPlaybackTimeout();
    }
  };

  function attachVideoListeners() {
    if (videoListenersAttached) return;
    videoListenersAttached = true;
    videoEl.addEventListener('loadedmetadata', onLoadedMetadata);
    videoEl.addEventListener('loadeddata', onLoadedData);
    videoEl.addEventListener('playing', onPlaying);
    videoEl.addEventListener('timeupdate', onTimeUpdate);
    videoEl.addEventListener('ended', onEnded);
    videoEl.addEventListener('error', onError);
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function detachVideoListeners() {
    if (!videoListenersAttached) return;
    videoListenersAttached = false;
    videoEl.removeEventListener('loadedmetadata', onLoadedMetadata);
    videoEl.removeEventListener('loadeddata', onLoadedData);
    videoEl.removeEventListener('playing', onPlaying);
    videoEl.removeEventListener('timeupdate', onTimeUpdate);
    videoEl.removeEventListener('ended', onEnded);
    videoEl.removeEventListener('error', onError);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }

  return {
    isActive() {
      return active;
    },

    /**
     * Shows a visible loading overlay while preparing the match, then plays the intro video
     * reliably and transitions straight into gameplay only after the intro completes.
     *
     * @param {object} options
     * @param {boolean} [options.muted=false]
     * @param {number} [options.volume=0.85]
     * @param {() => Promise<unknown>} [options.prepare]
     * @param {() => void} [options.onPreloadMatch]
     * @param {() => Promise<unknown>} [options.waitForReady]
     * @param {() => void} options.onReadyForMatch
     * @param {() => void} [options.onComplete]
     * @param {(reason: string) => void} [options.onFallback]
     * @param {(error: unknown) => void} [options.onPrepareFailed]
     * @returns {boolean}
     */
    play({
      muted = false,
      volume = 0.85,
      prepare,
      onPreloadMatch,
      waitForReady,
      onReadyForMatch,
      onComplete,
      onFallback,
      onPrepareFailed,
    }) {
      if (disposed || active) return false;

      playSessionId += 1;
      active = true;
      transitioning = false;
      preloadTriggered = false;
      currentOnPreloadMatch = onPreloadMatch || null;
      currentWaitForReady = waitForReady || null;
      currentOnReadyForMatch = onReadyForMatch;
      currentOnComplete = onComplete || null;
      currentOnFallback = onFallback || null;
      currentOnPrepareFailed = onPrepareFailed || null;

      clearTimers();
      resetVisualClasses();
      setLoadingText('Preparing battleground...');
      overlayEl.classList.add('is-active', 'is-preparing');
      overlayEl.setAttribute('aria-hidden', 'false');

      videoEl.muted = Boolean(muted);
      videoEl.volume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.85));
      videoEl.loop = false;

      const session = playSessionId;

      const startVideo = () => {
        if (disposed || !active || transitioning || session !== playSessionId) return;
        // Keep .is-preparing visible until onLoadedData/onPlaying so the user never sees a black flash
        setLoadingText('Starting briefing...');
        attachVideoListeners();

        loadTimeoutId = window.setTimeout(() => {
          loadTimeoutId = 0;
          if (active && !transitioning && session === playSessionId) {
            triggerFallback('Intro video load timed out');
          }
        }, LOAD_TIMEOUT_MS);

        videoEl.src = INTRO_VIDEO_URL;
        videoEl.load();

        try {
          const playPromise = videoEl.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch((firstErr) => {
              if (!active || transitioning || disposed || session !== playSessionId) return;
              // Retry once muted in case mobile WebView rejected unmuted autoplay
              videoEl.muted = true;
              const retry = videoEl.play();
              if (retry && typeof retry.catch === 'function') {
                retry.catch((retryErr) => {
                  if (!active || transitioning || disposed || session !== playSessionId) return;
                  triggerFallback(
                    `Intro video playback blocked (${retryErr?.name || firstErr?.name || 'autoplay error'})`
                  );
                });
              }
            });
          }
        } catch (err) {
          triggerFallback(`Intro video failed to start (${err?.message || 'playback error'})`);
        }
      };

      if (prepare) {
        let settled = false;
        prepareSafetyId = window.setTimeout(() => {
          prepareSafetyId = 0;
          if (!settled && active && session === playSessionId) {
            settled = true;
            abortFromPrepareFailure(new Error('Match preparation timed out'));
          }
        }, PREPARE_MAX_MS);

        // Wait 2 animation frames so the styled loading overlay paints before heavy match work runs
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          if (disposed || !active || session !== playSessionId) return;
          rafSubId = window.requestAnimationFrame(() => {
            rafSubId = 0;
            if (disposed || !active || session !== playSessionId) return;
            Promise.resolve()
              .then(() => prepare())
              .then((ok) => {
                if (settled || disposed || !active || session !== playSessionId) return;
                settled = true;
                window.clearTimeout(prepareSafetyId);
                prepareSafetyId = 0;
                if (ok === false) {
                  abortFromPrepareFailure(new Error('Match initialization returned false'));
                  return;
                }
                startVideo();
              })
              .catch((err) => {
                if (settled || disposed || !active || session !== playSessionId) return;
                settled = true;
                window.clearTimeout(prepareSafetyId);
                prepareSafetyId = 0;
                abortFromPrepareFailure(err);
              });
          });
        });
      } else {
        startVideo();
      }

      return true;
    },

    cancel() {
      if (!active && !transitioning) return;
      playSessionId += 1;
      clearTimers();
      detachVideoListeners();
      unloadVideo();
      resetVisualClasses();
      active = false;
      transitioning = false;
      preloadTriggered = false;
      clearCallbacks();
    },

    dispose() {
      disposed = true;
      playSessionId += 1;
      clearTimers();
      detachVideoListeners();
      unloadVideo();
      active = false;
      transitioning = false;
      preloadTriggered = false;
      clearCallbacks();
      overlayEl.remove();
    },
  };
}
