import { MAP_ORDER, MAPS } from '../data/maps.js';
import { gameEvents, GAME_EVENTS } from '../core/EventBus.js';

const LOGO_CROSSHAIR_SVG = `
  <svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <circle cx="32" cy="32" r="27" fill="#0e1d36" stroke="#091324" stroke-width="5"/>
    <circle cx="32" cy="32" r="22" fill="#173866" stroke="#38bdf8" stroke-width="4" stroke-dasharray="10 5"/>
    <circle cx="32" cy="32" r="12" fill="none" stroke="#ffd426" stroke-width="3.5"/>
    <circle cx="32" cy="32" r="4.5" fill="#ef4444" stroke="#091324" stroke-width="2"/>
    <path d="M32 3V13M32 51V61M3 32H13M51 32H61" stroke="#fff394" stroke-width="4" stroke-linecap="round"/>
  </svg>
`;

const PLAY_ICON_SVG = `
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M7.5 4.8c0-1.1 1.2-1.8 2.2-1.2l10.2 6.6c.9.6.9 1.9 0 2.5L9.7 19.3c-1 .6-2.2-.1-2.2-1.2V4.8z" stroke="#091324" stroke-width="1.8" stroke-linejoin="round"/>
  </svg>
`;

const SETTINGS_ICON_SVG = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3.2" fill="rgba(255,255,255,0.2)"/>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
  </svg>
`;

const ABOUT_ICON_SVG = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9.2" fill="rgba(255,255,255,0.16)"/>
    <path d="M12 16v-4.5"/>
    <circle cx="12" cy="8" r="0.9" fill="currentColor" stroke="none"/>
  </svg>
`;

const QUIT_ICON_SVG = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
    <polyline points="16 17 21 12 16 7"/>
    <line x1="21" y1="12" x2="9" y2="12"/>
  </svg>
`;

const COIN_SVG = `
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="10" fill="#ffd426" stroke="#091324" stroke-width="2.2"/>
    <circle cx="12" cy="12" r="6.8" fill="#f59e0b" stroke="#fff275" stroke-width="1.4"/>
    <path d="M12 8v8M9.5 10.2c0-1 1.1-1.7 2.5-1.7s2.5.7 2.5 1.7-1.1 1.6-2.5 1.6-2.5.7-2.5 1.7 1.1 1.7 2.5 1.7 2.5-.7 2.5-1.7" stroke="#78350f" stroke-width="1.7" stroke-linecap="round"/>
  </svg>
`;

const STAR_SVG = `
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M12 2.4l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.2l-5.8 3.1 1.1-6.5L2.6 9.2l6.5-.9L12 2.4z" fill="#ffd426" stroke="#091324" stroke-width="2" stroke-linejoin="round"/>
    <path d="M12 5.2l1.6 3.3 3.6.5-2.6 2.5.6 3.6L12 13.4l-3.2 1.7.6-3.6-2.6-2.5 3.6-.5L12 5.2z" fill="#fff275"/>
  </svg>
`;

const DIAMOND_SVG = `
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <polygon points="7,3 17,3 22,9 12,21 2,9" fill="#38bdf8" stroke="#091324" stroke-width="2" stroke-linejoin="round"/>
    <polyline points="2,9 22,9" stroke="#bae6fd" stroke-width="1.6"/>
  </svg>
`;

const MENU_ENTER_FS_SVG = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 3H5a2 2 0 0 0-2 2v3" />
    <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
    <path d="M3 16v3a2 2 0 0 0 2 2h3" />
    <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
  </svg>
`;

const MENU_EXIT_FS_SVG = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 3v3a2 2 0 0 1-2 2H3" />
    <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
    <path d="M3 16h3a2 2 0 0 1 2 2v3" />
    <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
  </svg>
`;

const CLOSE_X_SVG = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">
    <line x1="6" y1="6" x2="18" y2="18" />
    <line x1="18" y1="6" x2="6" y2="18" />
  </svg>
`;

const BRUSH_BANNER_SVG = `
  <svg class="lz-tagline-brush" viewBox="0 0 320 56" preserveAspectRatio="none" aria-hidden="true">
    <path d="M18 11 C82 6, 224 5, 304 10 L316 20 L296 31 L312 43 C232 49, 86 50, 12 45 L4 33 L18 22 Z"
      fill="#091324" opacity="0.9"/>
    <path d="M22 14 C86 10, 220 9, 296 13 L305 22 L288 30 L298 40 C224 44, 88 45, 18 41 L12 31 L24 23 Z"
      fill="#112240" stroke="#ffd426" stroke-width="2.2" stroke-opacity="0.72"/>
  </svg>
`;

function canQuitEnvironment() {
  if (typeof window === 'undefined') return false;
  const w = /** @type {any} */ (window);
  return Boolean(w.Capacitor || w.cordova || w.electronAPI || window.opener);
}

/**
 * Main Menu / Lobby Overlay + 2D Backdrop + Transparent 3D Character Layer.
 *
 * @param {HTMLElement} parentEl
 * @param {object} options
 * @param {import('../core/PlayerProfile.js').PlayerProfileManager} options.profileManager
 * @param {() => void} options.onPlay
 * @param {() => void} options.onOpenSettings
 * @param {() => void} options.onToggleFullscreen
 * @param {() => boolean} options.isFullscreen
 */
export function createMainMenu(
  parentEl,
  { profileManager, onPlay, onOpenSettings, onToggleFullscreen, isFullscreen }
) {
  const showQuit = canQuitEnvironment();

  const root = document.createElement('div');
  root.id = 'main-menu';
  root.className = 'main-menu is-visible';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Last Zone Lobby');

  root.innerHTML = `
    <div class="lobby-bg-stage" aria-hidden="true">
      <img
        class="lobby-bg-img js-lobby-bg-img"
        src="ui/lobby-bg.webp"
        alt=""
        draggable="false"
        decoding="async"
        fetchpriority="high"
      />
    </div>
    <div class="lobby-left-scrim" aria-hidden="true"></div>

    <div class="lobby-hud">
      <div class="lobby-top-left">
        <div class="lz-logo-lockup">
          <div class="lz-logo-emblem">${LOGO_CROSSHAIR_SVG}</div>
          <div class="lz-logo-text-group">
            <div class="lz-logo-title" data-text="LAST ZONE">
              <span class="lz-logo-title-fill">LAST ZONE</span>
            </div>
            <div class="lz-logo-banner">BATTLE ROYALE</div>
          </div>
        </div>

        <nav class="lobby-left-stack" aria-label="Main menu actions">
          <button type="button" class="btn-primary lobby-play-btn js-play-btn">
            ${PLAY_ICON_SVG}
            <span>PLAY</span>
          </button>
          <button type="button" class="btn-secondary lobby-nav-btn js-open-settings">
            ${SETTINGS_ICON_SVG}
            <span>Settings</span>
          </button>
          <button type="button" class="btn-secondary lobby-nav-btn js-open-about">
            ${ABOUT_ICON_SVG}
            <span>About</span>
          </button>
          ${
            showQuit
              ? `<button type="button" class="btn-secondary lobby-nav-btn js-quit-btn">
                  ${QUIT_ICON_SVG}
                  <span>Quit</span>
                </button>`
              : ''
          }
        </nav>
      </div>

      <div class="lobby-top-right">
        <div class="pill lobby-coins-pill" aria-label="Coins">
          ${COIN_SVG}
          <span class="pill-value js-coins-value">0</span>
          <button type="button" class="pill-plus-btn js-coins-plus" disabled aria-disabled="true" title="Coins shop coming soon">+</button>
        </div>

        <div class="pill lobby-level-pill" aria-label="Player level">
          ${STAR_SVG}
          <span class="pill-value js-level-value">Lv. 1</span>
        </div>

        <div class="pill lobby-diamonds-pill" hidden aria-hidden="true">
          ${DIAMOND_SVG}
          <span class="pill-value js-diamonds-value">0</span>
        </div>

        <button type="button" class="icon-btn js-menu-fs" aria-label="Toggle fullscreen" title="Toggle fullscreen">
          ${MENU_ENTER_FS_SVG}
        </button>
        <button type="button" class="icon-btn js-menu-settings" aria-label="Open settings" title="Settings">
          ${SETTINGS_ICON_SVG}
        </button>
      </div>

      <div class="lobby-map-panel" role="radiogroup" aria-label="Select Battlefield Map">
        <div class="lobby-map-header">
          <span class="lobby-map-heading">BATTLEFIELD</span>
          <span class="lobby-map-active-pill js-map-active-pill">20 Players</span>
        </div>
        <div class="lobby-map-list js-map-list"></div>
      </div>

      <div class="lobby-bottom-left">
        <div class="pill lobby-survivor-pill">
          <span class="lobby-survivor-dot js-survivor-dot"></span>
          <span class="pill-value js-survivor-badge">Player</span>
        </div>
      </div>

      <div class="lobby-bottom-right">
        <div class="lz-tagline-banner">
          ${BRUSH_BANNER_SVG}
          <span class="lz-tagline-text">
            Drop <span class="is-gold">&middot;</span> Loot <span class="is-gold">&middot;</span> <span class="is-gold">Survive</span>
          </span>
        </div>
      </div>
    </div>

    <!-- About Modal -->
    <div class="lz-modal-overlay js-about-modal" role="dialog" aria-modal="true" aria-label="About Last Zone">
      <div class="lz-modal-card">
        <div class="lz-modal-header">
          <h2 class="lz-modal-title">About Last Zone</h2>
          <button type="button" class="icon-btn modal-close-icon-btn js-close-about" aria-label="Close about">
            ${CLOSE_X_SVG}
          </button>
        </div>

        <div class="lz-panel-box about-block">
          <div class="about-lead js-about-lead">Drop onto Island Wilds, scavenge weapons &amp; gear, and outlast tactical bots as the safe zone closes in.</div>
          <div class="about-badges-row">
            <span class="about-tag js-about-map-tag">Island Wilds · 20 Players</span>
            <span class="about-tag">100% Offline 3D</span>
          </div>
        </div>

        <div class="lz-panel-box about-block">
          <span class="lz-section-label">Controls</span>
          <div class="about-controls-list">
            <div><strong>Move / Steer:</strong> Left Joystick or WASD / Arrows</div>
            <div><strong>Jump / Parachute:</strong> Jump / Deploy button or Space</div>
            <div><strong>Fire / Aim:</strong> Fire button or Space (drag screen to look around)</div>
            <div><strong>Gear &amp; Actions:</strong> Reload [R], Medkit [Q], Grenade [G], Pick Up [E / F]</div>
          </div>
        </div>

        <div class="modal-actions-row">
          <button type="button" class="btn-primary js-done-about" style="flex: 1;">Got It</button>
        </div>
      </div>
    </div>
  `;

  parentEl.appendChild(root);

  const bgImg = /** @type {HTMLImageElement} */ (root.querySelector('.js-lobby-bg-img'));

  let disposed = false;
  let triedPngFallback = false;
  let bgReady = false;
  /** @type {(() => void) | null} */
  let resolveReady = null;
  const readyPromise = new Promise((resolve) => {
    resolveReady = resolve;
  });

  const markReady = () => {
    if (bgReady) return;
    bgReady = true;
    if (!disposed) {
      root.classList.add('is-ready');
    }
    resolveReady?.();
    resolveReady = null;
  };

  const decodeAndReveal = () => {
    if (disposed || bgReady) return;
    if (typeof bgImg.decode === 'function') {
      bgImg
        .decode()
        .then(markReady)
        .catch(() => {
          if (!disposed) markReady();
        });
    } else {
      markReady();
    }
  };

  const onBgLoad = () => {
    if (bgImg.naturalWidth > 0) {
      decodeAndReveal();
    }
  };

  const onBgError = () => {
    if (disposed) return;
    if (!triedPngFallback) {
      triedPngFallback = true;
      bgImg.src = 'ui/lobby-bg.png';
      return;
    }
    root.classList.add('is-bg-fallback');
    markReady();
  };

  bgImg.addEventListener('load', onBgLoad);
  bgImg.addEventListener('error', onBgError);
  if (bgImg.complete && bgImg.naturalWidth > 0) {
    decodeAndReveal();
  }
  const readySafetyTimer = window.setTimeout(markReady, 1500);

  const playBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.js-play-btn'));
  const openSettingsBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.js-open-settings'));
  const openAboutBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.js-open-about'));
  const quitBtn = /** @type {HTMLButtonElement | null} */ (root.querySelector('.js-quit-btn'));
  const fsBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.js-menu-fs'));
  const gearBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.js-menu-settings'));

  const coinsEl = /** @type {HTMLElement} */ (root.querySelector('.js-coins-value'));
  const levelEl = /** @type {HTMLElement} */ (root.querySelector('.js-level-value'));
  const diamondsEl = /** @type {HTMLElement} */ (root.querySelector('.js-diamonds-value'));
  const survivorDotEl = /** @type {HTMLElement} */ (root.querySelector('.js-survivor-dot'));
  const survivorBadgeEl = /** @type {HTMLElement} */ (root.querySelector('.js-survivor-badge'));
  const mapListEl = /** @type {HTMLElement} */ (root.querySelector('.js-map-list'));
  const mapActivePillEl = /** @type {HTMLElement} */ (root.querySelector('.js-map-active-pill'));
  const aboutLeadEl = /** @type {HTMLElement} */ (root.querySelector('.js-about-lead'));
  const aboutMapTagEl = /** @type {HTMLElement} */ (root.querySelector('.js-about-map-tag'));

  const aboutModal = /** @type {HTMLElement} */ (root.querySelector('.js-about-modal'));
  const closeAboutBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.js-close-about'));
  const doneAboutBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.js-done-about'));

  // Build Island Wilds battlefield card inside the Lobby HUD
  const mapButtons = MAP_ORDER.map((mapId) => {
    const mapCfg = MAPS[mapId];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lobby-map-card';
    btn.dataset.mapId = mapCfg.id;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-label', `${mapCfg.name}, ${mapCfg.subtitle}, ${mapCfg.badgeText}`);

    const thumbWrap = document.createElement('span');
    thumbWrap.className = 'lobby-map-thumb-wrap';
    const thumb = document.createElement('img');
    thumb.className = 'lobby-map-thumb';
    thumb.src = mapCfg.previewImage;
    thumb.alt = '';
    thumb.draggable = false;
    thumb.decoding = 'async';
    thumbWrap.appendChild(thumb);

    const meta = document.createElement('span');
    meta.className = 'lobby-map-meta';

    const titleRow = document.createElement('span');
    titleRow.className = 'lobby-map-title-row';

    const title = document.createElement('span');
    title.className = 'lobby-map-name';
    title.textContent = mapCfg.name;

    const badge = document.createElement('span');
    badge.className = 'lobby-map-count';
    badge.textContent = mapCfg.badgeText;

    titleRow.append(title, badge);

    const sub = document.createElement('span');
    sub.className = 'lobby-map-subtitle';
    sub.textContent = mapCfg.subtitle;

    meta.append(titleRow, sub);
    btn.append(thumbWrap, meta);
    mapListEl.appendChild(btn);
    return btn;
  });

  let visible = true;
  let aboutOpen = false;
  let isLaunching = false;

  const setLaunching = (launching) => {
    isLaunching = Boolean(launching);
    playBtn.disabled = isLaunching;
    playBtn.setAttribute('aria-disabled', String(isLaunching));
  };

  const setAboutOpen = (open, silent = false) => {
    if (aboutOpen === open) return;
    aboutOpen = open;
    aboutModal.classList.toggle('is-open', open);
    if (!silent) {
      gameEvents.emit(open ? GAME_EVENTS.UI_MENU_OPEN : GAME_EVENTS.UI_MENU_CLOSE);
    }
  };

  const syncFromProfile = () => {
    const prof = profileManager.get();
    const selectedMap = profileManager.getSelectedMap();

    coinsEl.textContent = String(prof.coins ?? 0);
    levelEl.textContent = `Lv. ${prof.level ?? 1}`;
    diamondsEl.textContent = String(prof.diamonds ?? 0);

    survivorDotEl.style.background = '#38bdf8';
    survivorBadgeEl.textContent = prof.name;
    mapActivePillEl.textContent = selectedMap.badgeText;
    aboutMapTagEl.textContent = `${selectedMap.name} \u00B7 ${selectedMap.badgeText}`;
    aboutLeadEl.textContent = `Drop into ${selectedMap.name}, scavenge weapons & gear, and outlast ${selectedMap.botCount} tactical bots as the safe zone closes in.`;

    for (const btn of mapButtons) {
      const active = btn.dataset.mapId === selectedMap.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    }
  };

  const syncFullscreenIcon = () => {
    const active = isFullscreen();
    fsBtn.innerHTML = active ? MENU_EXIT_FS_SVG : MENU_ENTER_FS_SVG;
    fsBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
  };

  const unsubProfile = profileManager.subscribe(syncFromProfile);
  syncFromProfile();
  syncFullscreenIcon();

  // Event listeners
  const onMapClick = (e) => {
    e.stopPropagation();
    const btn = /** @type {HTMLElement} */ (e.currentTarget);
    if (btn.dataset.mapId) {
      gameEvents.emit(GAME_EVENTS.UI_TAP);
      profileManager.setSelectedMapId(btn.dataset.mapId);
    }
  };

  const onPlayClick = (e) => {
    e.stopPropagation();
    if (disposed || isLaunching) return;
    setLaunching(true);
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    setAboutOpen(false, true);
    onPlay();
  };

  const onOpenAbout = (e) => {
    e.stopPropagation();
    setAboutOpen(true);
  };
  const onCloseAbout = (e) => {
    e.stopPropagation();
    setAboutOpen(false);
  };
  const onAboutBackdrop = (e) => {
    if (e.target === aboutModal) {
      setAboutOpen(false);
    }
  };

  const onSettingsClick = (e) => {
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    setAboutOpen(false, true);
    onOpenSettings();
  };

  const onFsClick = (e) => {
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    onToggleFullscreen();
  };

  const onQuitClick = (e) => {
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    const w = /** @type {any} */ (window);
    if (w.Capacitor?.Plugins?.App?.exitApp) {
      w.Capacitor.Plugins.App.exitApp();
    } else if (w.navigator?.app?.exitApp) {
      w.navigator.app.exitApp();
    } else if (w.electronAPI?.quit) {
      w.electronAPI.quit();
    } else {
      window.close();
    }
  };

  playBtn.addEventListener('click', onPlayClick);
  openSettingsBtn.addEventListener('click', onSettingsClick);
  openAboutBtn.addEventListener('click', onOpenAbout);
  quitBtn?.addEventListener('click', onQuitClick);
  fsBtn.addEventListener('click', onFsClick);
  gearBtn.addEventListener('click', onSettingsClick);

  closeAboutBtn.addEventListener('click', onCloseAbout);
  doneAboutBtn.addEventListener('click', onCloseAbout);
  aboutModal.addEventListener('click', onAboutBackdrop);

  for (const btn of mapButtons) {
    btn.addEventListener('click', onMapClick);
  }
  document.addEventListener('fullscreenchange', syncFullscreenIcon);
  document.addEventListener('webkitfullscreenchange', syncFullscreenIcon);

  return {
    whenReady() {
      return readyPromise;
    },

    isVisible() {
      return visible;
    },

    hasOpenSubModal() {
      return aboutOpen;
    },

    closeSubModals() {
      setAboutOpen(false);
    },

    setGraphicsPreset(_presetId) {},

    setAspect(_aspect) {},

    setLaunching,

    show() {
      visible = true;
      setLaunching(false);
      root.classList.add('is-visible');
      setAboutOpen(false, true);
      syncFromProfile();
      syncFullscreenIcon();
    },

    hide() {
      visible = false;
      setAboutOpen(false, true);
      root.classList.remove('is-visible');
    },

    update(_dt) {},

    render(_rendererCtx) {},

    dispose() {
      disposed = true;
      window.clearTimeout(readySafetyTimer);
      bgImg.removeEventListener('load', onBgLoad);
      bgImg.removeEventListener('error', onBgError);
      unsubProfile();
      playBtn.removeEventListener('click', onPlayClick);
      openSettingsBtn.removeEventListener('click', onSettingsClick);
      openAboutBtn.removeEventListener('click', onOpenAbout);
      quitBtn?.removeEventListener('click', onQuitClick);
      fsBtn.removeEventListener('click', onFsClick);
      gearBtn.removeEventListener('click', onSettingsClick);

      closeAboutBtn.removeEventListener('click', onCloseAbout);
      doneAboutBtn.removeEventListener('click', onCloseAbout);
      aboutModal.removeEventListener('click', onAboutBackdrop);

      for (const btn of mapButtons) {
        btn.removeEventListener('click', onMapClick);
      }
      document.removeEventListener('fullscreenchange', syncFullscreenIcon);
      document.removeEventListener('webkitfullscreenchange', syncFullscreenIcon);

      root.remove();
    },
  };
}
