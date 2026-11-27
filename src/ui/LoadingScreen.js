const LOADING_LOGO_SVG = `
  <svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <circle cx="32" cy="32" r="27" fill="#0e1d36" stroke="#091324" stroke-width="5"/>
    <circle cx="32" cy="32" r="22" fill="#173866" stroke="#38bdf8" stroke-width="4" stroke-dasharray="10 5"/>
    <circle cx="32" cy="32" r="12" fill="none" stroke="#ffd426" stroke-width="3.5"/>
    <circle cx="32" cy="32" r="4.5" fill="#ef4444" stroke="#091324" stroke-width="2"/>
    <path d="M32 3V13M32 51V61M3 32H13M51 32H61" stroke="#fff394" stroke-width="4" stroke-linecap="round"/>
  </svg>
`;

const SURVIVOR_TIPS = [
  'Deploy your parachute early to glide further toward quiet loot.',
  'Stay inside the shrinking safe zone or use medkits to survive the storm.',
  'Use hills, trees, and structures as cover while rotating into the safe zone.',
  'Switch between primary weapons with 1 and 2, or toss grenades with G.',
];

/**
 * Boot Loading Screen shown before the Main Menu / Lobby.
 * Renders immediately with zero external asset dependencies and smoothly
 * animates a GPU-composited progress bar through real initialization stages.
 *
 * @param {HTMLElement} parentEl
 */
export function createLoadingScreen(parentEl) {
  const tip = SURVIVOR_TIPS[Math.floor(Math.random() * SURVIVOR_TIPS.length)];
  const reducedMotion =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const root = document.createElement('div');
  root.id = 'loading-screen';
  root.className = 'loading-screen is-visible';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.setAttribute('aria-label', 'Loading Last Zone');

  root.innerHTML = `
    <div class="loading-backdrop" aria-hidden="true"></div>
    <div class="loading-horizon" aria-hidden="true"></div>

    <div class="loading-stage">
      <div class="lz-logo-lockup loading-logo-lockup">
        <div class="lz-logo-emblem">${LOADING_LOGO_SVG}</div>
        <div class="lz-logo-text-group">
          <div class="lz-logo-title" data-text="LAST ZONE">
            <span class="lz-logo-title-fill">LAST ZONE</span>
          </div>
          <div class="lz-logo-banner">BATTLE ROYALE</div>
        </div>
      </div>

      <div class="loading-progress-panel">
        <div class="loading-meta-row">
          <span class="loading-stage-label js-loading-label">Starting up</span>
          <span class="loading-percent js-loading-percent">0%</span>
        </div>
        <div
          class="loading-bar-frame js-loading-bar"
          role="progressbar"
          aria-label="Game loading progress"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow="0"
        >
          <div class="loading-bar-track">
            <div class="loading-bar-fill js-loading-bar-fill"></div>
          </div>
        </div>
      </div>

      <p class="loading-tip">${tip}</p>
    </div>
  `;

  parentEl.appendChild(root);

  const labelEl = /** @type {HTMLElement} */ (root.querySelector('.js-loading-label'));
  const percentEl = /** @type {HTMLElement} */ (root.querySelector('.js-loading-percent'));
  const barFrameEl = /** @type {HTMLElement} */ (root.querySelector('.js-loading-bar'));
  const barFillEl = /** @type {HTMLElement} */ (root.querySelector('.js-loading-bar-fill'));

  const createdAtMs = performance.now();
  const minDisplayMs = reducedMotion ? 180 : 900;

  let visible = true;
  let disposed = false;
  let targetProgress = 0.06;
  let displayProgress = 0;
  let lastShownPct = -1;
  let completing = false;
  let fadingOut = false;
  let holdElapsedMs = 0;
  let fadeTimer = 0;
  /** @type {(() => void) | null} */
  let onCompleteCb = null;

  const applyVisualProgress = (ratio) => {
    const clamped = Math.max(0, Math.min(1, ratio));
    barFillEl.style.transform = `scaleX(${clamped.toFixed(4)})`;
    const pct = Math.round(clamped * 100);
    if (pct !== lastShownPct) {
      lastShownPct = pct;
      percentEl.textContent = `${pct}%`;
      barFrameEl.setAttribute('aria-valuenow', String(pct));
    }
  };

  const beginFadeOut = () => {
    if (disposed || fadingOut) return;
    fadingOut = true;
    root.classList.add('is-fading-out');
    const cb = onCompleteCb;
    onCompleteCb = null;
    if (cb) {
      cb();
    }
    fadeTimer = window.setTimeout(() => {
      if (disposed) return;
      visible = false;
      root.classList.remove('is-visible');
      root.remove();
    }, reducedMotion ? 80 : 320);
  };

  applyVisualProgress(0);

  return {
    isVisible() {
      return visible;
    },

    /**
     * Advances target progress (0..1) and updates the stage label.
     * @param {number} ratio
     * @param {string} [stageLabel]
     */
    setProgress(ratio, stageLabel) {
      if (disposed || fadingOut) return;
      targetProgress = Math.max(targetProgress, Math.min(1, ratio));
      if (stageLabel) {
        labelEl.textContent = stageLabel;
      }
    },

    /**
     * Marks boot work complete and smoothly finishes the bar to 100% before fading out.
     * @param {() => void} [onDone]
     */
    complete(onDone) {
      if (disposed || fadingOut) {
        onDone?.();
        return;
      }
      completing = true;
      targetProgress = 1;
      labelEl.textContent = 'Ready';
      onCompleteCb = onDone || null;
    },

    /**
     * Updates smooth progress bar interpolation each frame.
     * @param {number} dt
     */
    update(dt) {
      if (disposed || !visible || fadingOut) return;

      const clampedDt = Math.min(Math.max(dt, 0.001), 0.1);
      if (reducedMotion) {
        displayProgress = targetProgress;
      } else {
        const speed = completing ? 7.5 : 5.2;
        const step = 1 - Math.exp(-speed * clampedDt);
        displayProgress += (targetProgress - displayProgress) * step;
        if (targetProgress - displayProgress < 0.004) {
          displayProgress = targetProgress;
        }
      }

      applyVisualProgress(displayProgress);

      if (completing && displayProgress >= 0.996) {
        applyVisualProgress(1);
        const totalElapsed = performance.now() - createdAtMs;
        if (totalElapsed >= minDisplayMs) {
          holdElapsedMs += clampedDt * 1000;
          if (holdElapsedMs >= (reducedMotion ? 20 : 150)) {
            beginFadeOut();
          }
        }
      }
    },

    dispose() {
      disposed = true;
      visible = false;
      window.clearTimeout(fadeTimer);
      onCompleteCb = null;
      root.remove();
    },
  };
}
