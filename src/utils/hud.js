import { AMMO_TYPES, WEAPONS } from '../data/weapons.js';
import { gameEvents, GAME_EVENTS } from '../core/EventBus.js';

/**
 * Fixed-zone Phase 5B HUD overlay:
 * - top-left: FPS counter (small, semi-transparent, rounded average)
 * - top-center: Alive: 20 | Kills: 0 | MM:SS timer, flight banner
 * - top-right: Minimap + vertical stack [Fullscreen -> Settings Gear -> Kill feed]
 * - bottom-left: movement joystick container
 * - bottom-center: Airborne ALT / SPD / Target POI bar OR grounded Pick Up + HP + 2-slot Weapon switcher
 * - bottom-right: Glossy JUMP / DEPLOY (airborne) OR grounded 3x2 action cluster (AIM/AUTO/Grenade/Reload/Medkit/FIRE)
 * - Modals: Glossy Settings overlay (pauses gameplay) + "You were eliminated" summary screen
 */

const ENTER_FULLSCREEN_SVG = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 3H5a2 2 0 0 0-2 2v3" />
    <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
    <path d="M3 16v3a2 2 0 0 0 2 2h3" />
    <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
  </svg>
`;

const EXIT_FULLSCREEN_SVG = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 3v3a2 2 0 0 1-2 2H3" />
    <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
    <path d="M3 16h3a2 2 0 0 1 2 2v3" />
    <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
  </svg>
`;

const GEAR_SVG = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
`;

const PAUSE_SVG = `
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <rect x="6" y="5" width="4" height="14" rx="1.2" />
    <rect x="14" y="5" width="4" height="14" rx="1.2" />
  </svg>
`;

const HIT_MARKER_SVG = `
  <svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
    <line x1="6" y1="6" x2="13" y2="13" />
    <line x1="30" y1="6" x2="23" y2="13" />
    <line x1="6" y1="30" x2="13" y2="23" />
    <line x1="30" y1="30" x2="23" y2="23" />
  </svg>
`;

const RELOAD_SVG = `
  <svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <polyline points="21 3 21 9 15 9" />
  </svg>
`;

const MEDKIT_SVG = `
  <svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </svg>
`;

const GRENADE_SVG = `
  <svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <ellipse cx="12" cy="14" rx="5.5" ry="6.5" />
    <path d="M10 7.5V5h4v2.5" />
    <path d="M14 5l3 1.5v3" />
    <circle cx="8" cy="6" r="1.4" />
  </svg>
`;

const FLASH_SVG = `
  <svg class="action-icon flash-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M13.5 2L4 14h6.5l-1 8L20 10h-6.5l0-8z" />
  </svg>
`;

const SCOPE_SVG = `
  <svg class="action-icon scope-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="7.5" />
    <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <line x1="12" y1="2" x2="12" y2="6.5" />
    <line x1="12" y1="17.5" x2="12" y2="22" />
    <line x1="2" y1="12" x2="6.5" y2="12" />
    <line x1="17.5" y1="12" x2="22" y2="12" />
  </svg>
`;

const SCOPE_OVERLAY_HTML = `
  <div class="scope-vignette" aria-hidden="true"></div>
  <svg class="scope-reticle-svg" viewBox="0 0 200 200" aria-hidden="true">
    <circle class="scope-outer-ring" cx="100" cy="100" r="88" />
    <circle class="scope-inner-ring" cx="100" cy="100" r="46" />
    <line class="scope-line" x1="12" y1="100" x2="72" y2="100" />
    <line class="scope-line" x1="128" y1="100" x2="188" y2="100" />
    <line class="scope-line" x1="100" y1="12" x2="100" y2="72" />
    <line class="scope-line" x1="100" y1="128" x2="100" y2="188" />
    <line class="scope-hair" x1="72" y1="100" x2="93" y2="100" />
    <line class="scope-hair" x1="107" y1="100" x2="128" y2="100" />
    <line class="scope-hair" x1="100" y1="72" x2="100" y2="93" />
    <line class="scope-hair" x1="100" y1="107" x2="100" y2="128" />
    <line class="scope-tick scope-tick-4x" x1="95" y1="114" x2="105" y2="114" />
    <line class="scope-tick scope-tick-4x" x1="94" y1="126" x2="106" y2="126" />
    <line class="scope-tick scope-tick-4x" x1="95" y1="138" x2="105" y2="138" />
    <line class="scope-tick scope-tick-4x" x1="86" y1="96" x2="86" y2="104" />
    <line class="scope-tick scope-tick-4x" x1="114" y1="96" x2="114" y2="104" />
    <circle class="scope-dot" cx="100" cy="100" r="2.2" />
  </svg>
  <div class="scope-hud-badge" aria-hidden="true">2X OPTIC</div>
`;

const MEDKIT_RING_CIRCUMFERENCE = 2 * Math.PI * 20;
const KILL_FEED_MAX = 3;
const KILL_FEED_TTL_MS = 4800;

function getFullscreenElement() {
  const doc = /** @type {Document & { webkitFullscreenElement?: Element | null }} */ (document);
  return doc.fullscreenElement || doc.webkitFullscreenElement || null;
}

async function tryLockLandscape() {
  try {
    if (typeof screen !== 'undefined' && screen.orientation?.lock) {
      await screen.orientation.lock('landscape');
    }
  } catch {
    // Expected on desktop browsers or unsupported environments; ignore safely.
  }
}

function formatTimer(seconds) {
  const totalSec = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * @param {HTMLElement} container
 * @param {HTMLElement} [fullscreenTarget=document.documentElement]
 * @param {object} [callbacks]
 * @param {(firing: boolean) => void} [callbacks.onFireChange]
 * @param {() => void} [callbacks.onReload]
 * @param {() => void} [callbacks.onMedkit]
 * @param {() => void} [callbacks.onFlashSpeed]
 * @param {() => void} [callbacks.onToggleScope]
 * @param {() => void} [callbacks.onCycleScope]
 * @param {(active: boolean, dx?: number, dz?: number) => void} [callbacks.onGrenadeAim]
 * @param {() => void} [callbacks.onGrenadeRelease]
 * @param {(slotIndex: number) => void} [callbacks.onSelectSlot]
 * @param {() => void} [callbacks.onPickup]
 * @param {() => void} [callbacks.onJump]
 * @param {() => void} [callbacks.onDeploy]
 * @param {() => void} [callbacks.onToggleAutoAim]
 * @param {() => void} [callbacks.onToggleAutoFire]
 * @param {(key: string, value: boolean | string | number) => void} [callbacks.onSettingChange]
 * @param {(paused: boolean) => void} [callbacks.onPauseChange]
 * @param {(dx: number, dy: number) => void} [callbacks.onLookDelta]
 * @param {(active: boolean) => void} [callbacks.onFireLookState]
 * @param {() => void} [callbacks.onRespawnBots]
 * @param {() => void} [callbacks.onPlayAgain]
 * @param {() => void} [callbacks.onBackToMenu]
 * @param {() => void} [callbacks.onLeaveMatch]
 */
export function createHud(
  container,
  fullscreenTarget = document.documentElement,
  {
    onFireChange,
    onReload,
    onMedkit,
    onFlashSpeed,
    onToggleScope,
    onCycleScope,
    onGrenadeAim,
    onGrenadeRelease,
    onSelectSlot,
    onPickup,
    onJump,
    onDeploy,
    onToggleAutoAim,
    onToggleAutoFire,
    onSettingChange,
    onPauseChange,
    onLookDelta,
    onFireLookState,
    onRespawnBots,
    onPlayAgain,
    onBackToMenu,
    onLeaveMatch,
  } = {}
) {
  // 6 fixed layout zones
  const topLeft = document.createElement('div');
  topLeft.className = 'hud-zone hud-top-left';

  const topCenter = document.createElement('div');
  topCenter.className = 'hud-zone hud-top-center';

  const topRight = document.createElement('div');
  topRight.className = 'hud-zone hud-top-right';

  const bottomLeft = document.createElement('div');
  bottomLeft.className = 'hud-zone hud-bottom-left';

  const leftFireBtn = document.createElement('button');
  leftFireBtn.type = 'button';
  leftFireBtn.className = 'left-fire-btn';
  leftFireBtn.setAttribute('aria-label', 'Left fire button');
  leftFireBtn.title = 'Fire (Scoped)';
  leftFireBtn.textContent = 'FIRE';
  bottomLeft.appendChild(leftFireBtn);

  const bottomCenter = document.createElement('div');
  bottomCenter.className = 'hud-zone hud-bottom-center';

  const bottomRight = document.createElement('div');
  bottomRight.className = 'hud-zone hud-bottom-right';

  // Top-left: FPS counter + Zone status + Match timer
  const fpsEl = document.createElement('div');
  fpsEl.className = 'fps-badge';
  fpsEl.textContent = 'FPS --';

  const zoneHudEl = document.createElement('div');
  zoneHudEl.className = 'zone-hud-badge';
  zoneHudEl.textContent = 'Zone 1 \u00B7 120s';

  const matchTimeEl = document.createElement('div');
  matchTimeEl.className = 'match-time-badge';
  matchTimeEl.textContent = 'Match 00:00';

  topLeft.append(fpsEl, zoneHudEl, matchTimeEl);

  // Top-center: Alive counter + Kills counter + Flight Banner + Zone Warning
  const matchInfoBar = document.createElement('div');
  matchInfoBar.className = 'match-info-bar';
  matchInfoBar.innerHTML = `
    <span class="match-alive">Alive: 20</span>
    <span class="match-sep" aria-hidden="true"></span>
    <span class="match-kills">Kills: 0</span>
  `;
  const aliveEl = /** @type {HTMLElement} */ (matchInfoBar.querySelector('.match-alive'));
  const killsEl = /** @type {HTMLElement} */ (matchInfoBar.querySelector('.match-kills'));

  const flightBannerEl = document.createElement('div');
  flightBannerEl.className = 'flight-banner is-visible';
  flightBannerEl.textContent = 'Drop Zone Flight \u00B7 Choose Your Landing Point';

  const zoneWarningEl = document.createElement('div');
  zoneWarningEl.className = 'zone-warning-banner';
  zoneWarningEl.textContent = 'Outside the zone';

  const speedBoostBadgeEl = document.createElement('div');
  speedBoostBadgeEl.className = 'speed-boost-badge';
  speedBoostBadgeEl.textContent = 'FLASH SPEED +40%';

  const zoneVignetteEl = document.createElement('div');
  zoneVignetteEl.className = 'zone-vignette';

  const speedBoostVignetteEl = document.createElement('div');
  speedBoostVignetteEl.className = 'speed-boost-vignette';

  const scopeOverlayEl = document.createElement('div');
  scopeOverlayEl.className = 'scope-overlay';
  scopeOverlayEl.setAttribute('aria-hidden', 'true');
  scopeOverlayEl.innerHTML = SCOPE_OVERLAY_HTML;
  const scopeOverlayBadgeEl = /** @type {HTMLElement} */ (
    scopeOverlayEl.querySelector('.scope-hud-badge')
  );

  const hitFlashEl = document.createElement('div');
  hitFlashEl.className = 'hit-flash-overlay';

  const hitMarkerEl = document.createElement('div');
  hitMarkerEl.className = 'hit-marker';
  hitMarkerEl.innerHTML = HIT_MARKER_SVG;

  const toastEl = document.createElement('div');
  toastEl.className = 'hud-toast';
  toastEl.setAttribute('aria-live', 'polite');

  topCenter.append(matchInfoBar, flightBannerEl, zoneWarningEl, speedBoostBadgeEl, toastEl);

  // Top-right: Minimap + vertical stack [Fullscreen -> Pause -> Gear -> Kill feed]
  const minimapSlot = document.createElement('div');
  minimapSlot.className = 'minimap-slot';

  const topRightStack = document.createElement('div');
  topRightStack.className = 'top-right-stack';

  const fsBtn = document.createElement('button');
  fsBtn.type = 'button';
  fsBtn.className = 'top-right-icon-btn fullscreen-btn';
  fsBtn.setAttribute('aria-label', 'Enter fullscreen');
  fsBtn.setAttribute('title', 'Toggle fullscreen');
  fsBtn.innerHTML = ENTER_FULLSCREEN_SVG;

  const pauseBtn = document.createElement('button');
  pauseBtn.type = 'button';
  pauseBtn.className = 'top-right-icon-btn pause-btn';
  pauseBtn.setAttribute('aria-label', 'Pause game');
  pauseBtn.setAttribute('title', 'Pause (Esc)');
  pauseBtn.innerHTML = PAUSE_SVG;

  const gearBtn = document.createElement('button');
  gearBtn.type = 'button';
  gearBtn.className = 'top-right-icon-btn settings-btn';
  gearBtn.setAttribute('aria-label', 'Open settings');
  gearBtn.setAttribute('title', 'Settings');
  gearBtn.innerHTML = GEAR_SVG;

  const killFeedEl = document.createElement('div');
  killFeedEl.className = 'kill-feed';
  killFeedEl.setAttribute('aria-live', 'polite');

  topRightStack.append(fsBtn, pauseBtn, gearBtn, killFeedEl);
  topRight.append(minimapSlot, topRightStack);

  // Bottom-center: Temporary controls hint + Airborne telemetry bar + Context Pickup + Grounded HP/Weapon bar
  const hintEl = document.createElement('div');
  hintEl.className = 'controls-hint';
  hintEl.textContent = 'Joystick / WASD to Steer \u00B7 Space to Jump / Deploy';

  const dropTelemetryBar = document.createElement('div');
  dropTelemetryBar.className = 'drop-telemetry-bar is-visible';
  dropTelemetryBar.innerHTML = `
    <div class="telemetry-stat">
      <span class="telemetry-label">ALT</span>
      <span class="telemetry-value telemetry-alt">120 m</span>
    </div>
    <div class="telemetry-stat">
      <span class="telemetry-label">SPD</span>
      <span class="telemetry-value telemetry-spd">26 m/s</span>
    </div>
    <div class="telemetry-poi">
      <span class="telemetry-poi-dot"></span>
      <span class="telemetry-poi-name">Island Wilds</span>
    </div>
  `;
  const altValueEl = /** @type {HTMLElement} */ (dropTelemetryBar.querySelector('.telemetry-alt'));
  const spdValueEl = /** @type {HTMLElement} */ (dropTelemetryBar.querySelector('.telemetry-spd'));
  const poiDotEl = /** @type {HTMLElement} */ (dropTelemetryBar.querySelector('.telemetry-poi-dot'));
  const poiNameEl = /** @type {HTMLElement} */ (dropTelemetryBar.querySelector('.telemetry-poi-name'));

  const pickupBtn = document.createElement('button');
  pickupBtn.type = 'button';
  pickupBtn.className = 'pickup-btn';
  pickupBtn.innerHTML = `<span class="pickup-dot"></span><span class="pickup-text">Pick up</span>`;
  const pickupDotEl = /** @type {HTMLElement} */ (pickupBtn.querySelector('.pickup-dot'));
  const pickupTextEl = /** @type {HTMLElement} */ (pickupBtn.querySelector('.pickup-text'));

  const makeSlotBtn = (num) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'weapon-slot-btn';
    btn.innerHTML = `
      <div class="slot-head">
        <span class="slot-rarity-bar"></span>
        <span class="slot-name">Empty</span>
        <span class="slot-key">${num}</span>
      </div>
      <div class="slot-ammo">--</div>
    `;
    return {
      btn,
      rarityEl: /** @type {HTMLElement} */ (btn.querySelector('.slot-rarity-bar')),
      nameEl: /** @type {HTMLElement} */ (btn.querySelector('.slot-name')),
      ammoEl: /** @type {HTMLElement} */ (btn.querySelector('.slot-ammo')),
    };
  };

  const slot0UI = makeSlotBtn(1);
  const slot1UI = makeSlotBtn(2);

  const statusBar = document.createElement('div');
  statusBar.className = 'player-status-bar';
  statusBar.innerHTML = `
    <div class="armor-meter-wrap is-empty">
      <div class="armor-meter-label">
        <span>ARM</span>
        <span class="armor-value">0 / 100</span>
      </div>
      <div class="armor-meter-track">
        <div class="armor-meter-trail"></div>
        <div class="armor-meter-fill"></div>
      </div>
    </div>
    <div class="hp-meter-wrap">
      <div class="hp-meter-label">
        <span>HP</span>
        <span class="hp-value">100 / 100</span>
      </div>
      <div class="hp-meter-track">
        <div class="hp-meter-trail"></div>
        <div class="hp-meter-fill"></div>
      </div>
    </div>
  `;
  const slotsRow = document.createElement('div');
  slotsRow.className = 'weapon-slots-row';
  slotsRow.append(slot0UI.btn, slot1UI.btn);
  statusBar.appendChild(slotsRow);

  const armorWrapEl = /** @type {HTMLElement} */ (statusBar.querySelector('.armor-meter-wrap'));
  const armorValueEl = /** @type {HTMLElement} */ (statusBar.querySelector('.armor-value'));
  const armorTrailEl = /** @type {HTMLElement} */ (statusBar.querySelector('.armor-meter-trail'));
  const armorFillEl = /** @type {HTMLElement} */ (statusBar.querySelector('.armor-meter-fill'));

  const hpValueEl = /** @type {HTMLElement} */ (statusBar.querySelector('.hp-value'));
  const hpTrailEl = /** @type {HTMLElement} */ (statusBar.querySelector('.hp-meter-trail'));
  const hpFillEl = /** @type {HTMLElement} */ (statusBar.querySelector('.hp-meter-fill'));

  bottomCenter.append(hintEl, dropTelemetryBar, pickupBtn, statusBar);

  // Bottom-right: Glossy JUMP / DEPLOY buttons (airborne) & 3x2 action cluster (grounded)
  const dropActionWrap = document.createElement('div');
  dropActionWrap.className = 'drop-action-wrap';

  const jumpBtn = document.createElement('button');
  jumpBtn.type = 'button';
  jumpBtn.className = 'jump-btn is-visible is-disabled';
  jumpBtn.setAttribute('aria-label', 'Jump from cargo plane');
  jumpBtn.textContent = 'JUMP';

  const deployBtn = document.createElement('button');
  deployBtn.type = 'button';
  deployBtn.className = 'deploy-btn';
  deployBtn.setAttribute('aria-label', 'Deploy parachute early');
  deployBtn.textContent = 'DEPLOY';

  dropActionWrap.append(jumpBtn, deployBtn);

  const actionCluster = document.createElement('div');
  actionCluster.className = 'action-cluster';

  const aimToggleBtn = document.createElement('button');
  aimToggleBtn.type = 'button';
  aimToggleBtn.className = 'action-sub-btn aim-toggle-btn is-on';
  aimToggleBtn.setAttribute('aria-label', 'Toggle Auto Aim');
  aimToggleBtn.title = 'Toggle Auto Aim';
  aimToggleBtn.textContent = 'AIM';

  const autoToggleBtn = document.createElement('button');
  autoToggleBtn.type = 'button';
  autoToggleBtn.className = 'action-sub-btn auto-toggle-btn';
  autoToggleBtn.setAttribute('aria-label', 'Toggle Auto Fire');
  autoToggleBtn.title = 'Toggle Auto Fire (requires Auto Aim)';
  autoToggleBtn.textContent = 'AUTO';

  const grenadeBtn = document.createElement('button');
  grenadeBtn.type = 'button';
  grenadeBtn.className = 'action-sub-btn grenade-btn';
  grenadeBtn.setAttribute('aria-label', 'Hold and drag to throw grenade');
  grenadeBtn.title = 'Hold to aim Grenade (G)';
  grenadeBtn.innerHTML = `${GRENADE_SVG}<span class="action-count-badge">2</span>`;
  const grenadeCountEl = /** @type {HTMLElement} */ (
    grenadeBtn.querySelector('.action-count-badge')
  );

  const reloadBtn = document.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.className = 'action-sub-btn reload-btn';
  reloadBtn.setAttribute('aria-label', 'Reload weapon');
  reloadBtn.title = 'Reload (R)';
  reloadBtn.innerHTML = `${RELOAD_SVG}`;

  const medkitBtn = document.createElement('button');
  medkitBtn.type = 'button';
  medkitBtn.className = 'action-sub-btn medkit-btn';
  medkitBtn.setAttribute('aria-label', 'Use medkit');
  medkitBtn.title = 'Medkit (+50 HP, 3s) [Q]';
  medkitBtn.innerHTML = `
    <svg class="medkit-progress-svg" viewBox="0 0 48 48" aria-hidden="true">
      <circle class="medkit-progress-ring" cx="24" cy="24" r="20" />
    </svg>
    ${MEDKIT_SVG}
    <span class="action-count-badge">1</span>
  `;
  const medkitRingEl = /** @type {SVGCircleElement} */ (
    medkitBtn.querySelector('.medkit-progress-ring')
  );
  const medkitCountEl = /** @type {HTMLElement} */ (
    medkitBtn.querySelector('.action-count-badge')
  );

  const flashBtn = document.createElement('button');
  flashBtn.type = 'button';
  flashBtn.className = 'action-sub-btn flash-btn';
  flashBtn.setAttribute('aria-label', 'Activate Flash Speed boost (+40% speed for 5s)');
  flashBtn.title = 'Flash Speed (+40% for 5s, 30s CD) [Shift]';
  flashBtn.innerHTML = `
    <svg class="flash-progress-svg" viewBox="0 0 48 48" aria-hidden="true">
      <circle class="flash-progress-ring" cx="24" cy="24" r="20" />
    </svg>
    ${FLASH_SVG}
    <span class="flash-label">FLASH</span>
  `;
  const flashRingEl = /** @type {SVGCircleElement} */ (
    flashBtn.querySelector('.flash-progress-ring')
  );
  const flashLabelEl = /** @type {HTMLElement} */ (
    flashBtn.querySelector('.flash-label')
  );

  const scopeControlWrap = document.createElement('div');
  scopeControlWrap.className = 'scope-control-wrap';

  const scopeSwitchBtn = document.createElement('button');
  scopeSwitchBtn.type = 'button';
  scopeSwitchBtn.className = 'scope-switch-btn';
  scopeSwitchBtn.setAttribute('aria-label', 'Switch scope magnification');
  scopeSwitchBtn.title = 'Switch Scope (2x / 4x) [B]';
  scopeSwitchBtn.textContent = '⇄ 4X';

  const scopeBtn = document.createElement('button');
  scopeBtn.type = 'button';
  scopeBtn.className = 'action-sub-btn scope-btn is-disabled';
  scopeBtn.disabled = true;
  scopeBtn.setAttribute('aria-label', 'Toggle gun scope');
  scopeBtn.title = 'Toggle Scope [V]';
  scopeBtn.innerHTML = `
    ${SCOPE_SVG}
    <span class="scope-label">SCOPE</span>
  `;
  const scopeLabelEl = /** @type {HTMLElement} */ (scopeBtn.querySelector('.scope-label'));
  scopeControlWrap.append(scopeSwitchBtn, scopeBtn);

  const fireBtn = document.createElement('button');
  fireBtn.type = 'button';
  fireBtn.className = 'fire-btn';
  fireBtn.setAttribute('aria-label', 'Hold to fire');
  fireBtn.textContent = 'FIRE';

  actionCluster.append(
    scopeControlWrap,
    flashBtn,
    aimToggleBtn,
    autoToggleBtn,
    grenadeBtn,
    reloadBtn,
    medkitBtn,
    fireBtn
  );
  bottomRight.append(dropActionWrap, actionCluster);

  // Settings modal overlay (pauses gameplay when open)
  const settingsOverlay = document.createElement('div');
  settingsOverlay.className = 'hud-modal-overlay';
  settingsOverlay.setAttribute('role', 'dialog');
  settingsOverlay.setAttribute('aria-modal', 'true');
  settingsOverlay.setAttribute('aria-label', 'Game settings');
  settingsOverlay.innerHTML = `
    <div class="hud-modal-card">
      <div class="modal-header">
        <h2 class="modal-title">Settings</h2>
        <button type="button" class="modal-close-btn" aria-label="Close settings">\u00D7</button>
      </div>

      <div class="setting-row">
        <div class="setting-label-group">
          <span class="setting-label">Auto Aim</span>
          <span class="setting-sub">Lock onto visible targets within 10m</span>
        </div>
        <button type="button" class="toggle-pill js-toggle-autoaim is-on" role="switch" aria-checked="true"></button>
      </div>

      <div class="setting-row js-autofire-row">
        <div class="setting-label-group">
          <span class="setting-label">Auto Fire</span>
          <span class="setting-sub">Automatically fire while target is locked</span>
        </div>
        <button type="button" class="toggle-pill js-toggle-autofire" role="switch" aria-checked="false"></button>
      </div>

      <div class="setting-row setting-slider-row">
        <div class="setting-slider-head">
          <div class="setting-label-group">
            <span class="setting-label">Look Sensitivity</span>
            <span class="setting-sub">Touch free-look drag speed</span>
          </div>
          <span class="setting-value-badge js-sens-value">1.0x</span>
        </div>
        <input
          type="range"
          class="setting-range js-range-sens"
          min="0.3"
          max="2.5"
          step="0.05"
          value="1.0"
          aria-label="Look Sensitivity"
        />
      </div>

      <div class="setting-row">
        <div class="setting-label-group">
          <span class="setting-label">Invert Y</span>
          <span class="setting-sub">Reverse vertical camera drag</span>
        </div>
        <button type="button" class="toggle-pill js-toggle-inverty" role="switch" aria-checked="false"></button>
      </div>

      <div class="setting-row">
        <div class="setting-label-group">
          <span class="setting-label">Auto Re-center</span>
          <span class="setting-sub">Return camera behind player after 3s while moving</span>
        </div>
        <button type="button" class="toggle-pill js-toggle-recenter" role="switch" aria-checked="false"></button>
      </div>

      <div class="setting-row" style="flex-direction: column; align-items: stretch;">
        <div class="setting-label-group">
          <span class="setting-label">Bot Difficulty</span>
        </div>
        <div class="difficulty-group">
          <button type="button" class="diff-btn" data-diff="easy">Easy</button>
          <button type="button" class="diff-btn is-active" data-diff="normal">Normal</button>
          <button type="button" class="diff-btn" data-diff="hard">Hard</button>
        </div>
      </div>

      <div class="setting-row" style="flex-direction: column; align-items: stretch;">
        <div class="setting-label-group">
          <span class="setting-label">Graphics</span>
          <span class="setting-sub">Visual detail, outlines, shadows &amp; glow</span>
        </div>
        <div class="difficulty-group">
          <button type="button" class="diff-btn graphics-btn" data-graphics="low">Low</button>
          <button type="button" class="diff-btn graphics-btn is-active" data-graphics="medium">Medium</button>
          <button type="button" class="diff-btn graphics-btn" data-graphics="high">High</button>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-label-group">
          <span class="setting-label">Mute Audio</span>
          <span class="setting-sub">Silence all sound effects &amp; UI feedback</span>
        </div>
        <button type="button" class="toggle-pill js-toggle-mute" role="switch" aria-checked="false"></button>
      </div>

      <div class="setting-row setting-slider-row">
        <div class="setting-slider-head">
          <div class="setting-label-group">
            <span class="setting-label">Master Volume</span>
            <span class="setting-sub">Overall audio output level</span>
          </div>
          <span class="setting-value-badge js-master-value">85%</span>
        </div>
        <input
          type="range"
          class="setting-range js-range-master"
          min="0"
          max="1"
          step="0.05"
          value="0.85"
          aria-label="Master Volume"
        />
      </div>

      <div class="setting-row setting-slider-row">
        <div class="setting-slider-head">
          <div class="setting-label-group">
            <span class="setting-label">SFX Volume</span>
            <span class="setting-sub">Weapons, explosions, footsteps &amp; zone</span>
          </div>
          <span class="setting-value-badge js-sfx-value">90%</span>
        </div>
        <input
          type="range"
          class="setting-range js-range-sfx"
          min="0"
          max="1"
          step="0.05"
          value="0.90"
          aria-label="SFX Volume"
        />
      </div>

      <div class="setting-row setting-slider-row">
        <div class="setting-slider-head">
          <div class="setting-label-group">
            <span class="setting-label">UI Volume</span>
            <span class="setting-sub">Buttons, menus, pickups &amp; stingers</span>
          </div>
          <span class="setting-value-badge js-ui-value">85%</span>
        </div>
        <input
          type="range"
          class="setting-range js-range-ui"
          min="0"
          max="1"
          step="0.05"
          value="0.85"
          aria-label="UI Volume"
        />
      </div>

      <div class="setting-row">
        <div class="setting-label-group">
          <span class="setting-label">Mute Music</span>
          <span class="setting-sub">Silence procedural music tracks</span>
        </div>
        <button type="button" class="toggle-pill js-toggle-music-mute" role="switch" aria-checked="false"></button>
      </div>

      <div class="setting-row setting-slider-row">
        <div class="setting-slider-head">
          <div class="setting-label-group">
            <span class="setting-label">Music Volume</span>
            <span class="setting-sub">Menu, drop, combat, zone &amp; match music</span>
          </div>
          <span class="setting-value-badge js-music-value">65%</span>
        </div>
        <input
          type="range"
          class="setting-range js-range-music"
          min="0"
          max="1"
          step="0.05"
          value="0.65"
          aria-label="Music Volume"
        />
      </div>

      <div class="setting-row">
        <div class="setting-label-group">
          <span class="setting-label">Mute Ambience</span>
          <span class="setting-sub">Silence wind, ocean waves, birds &amp; crickets</span>
        </div>
        <button type="button" class="toggle-pill js-toggle-ambience-mute" role="switch" aria-checked="false"></button>
      </div>

      <div class="setting-row setting-slider-row">
        <div class="setting-slider-head">
          <div class="setting-label-group">
            <span class="setting-label">Ambience Volume</span>
            <span class="setting-sub">Island wind, waves, nature &amp; shelter</span>
          </div>
          <span class="setting-value-badge js-ambience-value">70%</span>
        </div>
        <input
          type="range"
          class="setting-range js-range-ambience"
          min="0"
          max="1"
          step="0.05"
          value="0.70"
          aria-label="Ambience Volume"
        />
      </div>

      <div class="setting-row" style="flex-direction: column; align-items: stretch;">
        <div class="setting-label-group">
          <span class="setting-label">Sound Quality</span>
          <span class="setting-sub">3D spatial voices, reverb &amp; HRTF binaural mode</span>
        </div>
        <div class="difficulty-group">
          <button type="button" class="diff-btn soundq-btn" data-soundq="low">Low</button>
          <button type="button" class="diff-btn soundq-btn is-active" data-soundq="medium">Medium</button>
          <button type="button" class="diff-btn soundq-btn" data-soundq="high">High</button>
        </div>
      </div>

      <div class="modal-actions-row">
        <button type="button" class="modal-btn modal-btn-secondary js-respawn-bots">Respawn Bots</button>
        <button type="button" class="modal-btn modal-btn-primary js-resume-game">Resume</button>
      </div>
    </div>
  `;

  const settingsCloseBtn = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.modal-close-btn')
  );
  const autoAimSwitch = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.js-toggle-autoaim')
  );
  const autoFireRow = /** @type {HTMLElement} */ (
    settingsOverlay.querySelector('.js-autofire-row')
  );
  const autoFireSwitch = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.js-toggle-autofire')
  );
  const sensSlider = /** @type {HTMLInputElement} */ (
    settingsOverlay.querySelector('.js-range-sens')
  );
  const sensValueEl = /** @type {HTMLElement} */ (
    settingsOverlay.querySelector('.js-sens-value')
  );
  const invertYSwitch = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.js-toggle-inverty')
  );
  const autoReCenterSwitch = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.js-toggle-recenter')
  );
  const muteSwitch = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.js-toggle-mute')
  );
  const masterSlider = /** @type {HTMLInputElement} */ (
    settingsOverlay.querySelector('.js-range-master')
  );
  const masterValueEl = /** @type {HTMLElement} */ (
    settingsOverlay.querySelector('.js-master-value')
  );
  const sfxSlider = /** @type {HTMLInputElement} */ (
    settingsOverlay.querySelector('.js-range-sfx')
  );
  const sfxValueEl = /** @type {HTMLElement} */ (
    settingsOverlay.querySelector('.js-sfx-value')
  );
  const uiSlider = /** @type {HTMLInputElement} */ (
    settingsOverlay.querySelector('.js-range-ui')
  );
  const uiValueEl = /** @type {HTMLElement} */ (
    settingsOverlay.querySelector('.js-ui-value')
  );
  const musicMuteSwitch = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.js-toggle-music-mute')
  );
  const musicSlider = /** @type {HTMLInputElement} */ (
    settingsOverlay.querySelector('.js-range-music')
  );
  const musicValueEl = /** @type {HTMLElement} */ (
    settingsOverlay.querySelector('.js-music-value')
  );
  const ambienceMuteSwitch = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.js-toggle-ambience-mute')
  );
  const ambienceSlider = /** @type {HTMLInputElement} */ (
    settingsOverlay.querySelector('.js-range-ambience')
  );
  const ambienceValueEl = /** @type {HTMLElement} */ (
    settingsOverlay.querySelector('.js-ambience-value')
  );
  const soundQButtons = Array.from(settingsOverlay.querySelectorAll('.soundq-btn'));
  const diffButtons = Array.from(settingsOverlay.querySelectorAll('.diff-btn[data-diff]'));
  const graphicsButtons = Array.from(settingsOverlay.querySelectorAll('.graphics-btn'));
  const respawnBotsBtn = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.js-respawn-bots')
  );
  const resumeBtn = /** @type {HTMLButtonElement} */ (
    settingsOverlay.querySelector('.js-resume-game')
  );

  // Pause modal overlay
  const pauseOverlay = document.createElement('div');
  pauseOverlay.className = 'hud-modal-overlay';
  pauseOverlay.setAttribute('role', 'dialog');
  pauseOverlay.setAttribute('aria-modal', 'true');
  pauseOverlay.setAttribute('aria-label', 'Game paused');
  pauseOverlay.innerHTML = `
    <div class="hud-modal-card pause-card">
      <div class="modal-header">
        <h2 class="modal-title">Paused</h2>
        <button type="button" class="modal-close-btn js-pause-close" aria-label="Resume game">\u00D7</button>
      </div>
      <div class="pause-actions-stack">
        <button type="button" class="modal-btn modal-btn-primary js-pause-resume">Resume</button>
        <button type="button" class="modal-btn modal-btn-secondary js-pause-settings">Settings</button>
        <button type="button" class="modal-btn modal-btn-danger js-pause-leave">Leave Match</button>
      </div>
    </div>
  `;
  const pauseCloseBtn = /** @type {HTMLButtonElement} */ (
    pauseOverlay.querySelector('.js-pause-close')
  );
  const pauseResumeBtn = /** @type {HTMLButtonElement} */ (
    pauseOverlay.querySelector('.js-pause-resume')
  );
  const pauseSettingsBtn = /** @type {HTMLButtonElement} */ (
    pauseOverlay.querySelector('.js-pause-settings')
  );
  const pauseLeaveBtn = /** @type {HTMLButtonElement} */ (
    pauseOverlay.querySelector('.js-pause-leave')
  );

  const VICTORY_VIDEO_URL = 'video/victory.mp4';

  // Elimination modal overlay
  const elimOverlay = document.createElement('div');
  elimOverlay.className = 'hud-modal-overlay';
  elimOverlay.setAttribute('role', 'dialog');
  elimOverlay.setAttribute('aria-modal', 'true');
  elimOverlay.setAttribute('aria-label', 'Match summary');
  elimOverlay.innerHTML = `
    <div class="victory-video-wrap js-victory-video-wrap" hidden>
      <video
        class="victory-video js-victory-video"
        playsinline
        webkit-playsinline
        preload="none"
        loop
      ></video>
    </div>
    <div class="hud-modal-card elim-card">
      <div class="victory-head">
        <h2 class="elim-title">You were eliminated</h2>
        <p class="elim-subtitle js-elim-reason">Eliminated in the Last Zone</p>
      </div>
      <div class="elim-stats-grid">
        <div class="elim-stat-box">
          <span class="elim-stat-label">Placement</span>
          <span class="elim-stat-value is-rank js-elim-rank">#20 of 20</span>
        </div>
        <div class="elim-stat-box">
          <span class="elim-stat-label">Kills</span>
          <span class="elim-stat-value js-elim-kills">0</span>
        </div>
        <div class="elim-stat-box">
          <span class="elim-stat-label">Time</span>
          <span class="elim-stat-value js-elim-time">00:00</span>
        </div>
      </div>
      <div class="modal-actions-row">
        <button type="button" class="modal-btn modal-btn-secondary js-back-menu">Back to Menu</button>
        <button type="button" class="modal-btn modal-btn-primary js-play-again">Play Again</button>
      </div>
    </div>
  `;
  const elimCardEl = /** @type {HTMLElement} */ (elimOverlay.querySelector('.elim-card'));
  const elimTitleEl = /** @type {HTMLElement} */ (elimOverlay.querySelector('.elim-title'));
  const elimReasonEl = /** @type {HTMLElement} */ (elimOverlay.querySelector('.js-elim-reason'));
  const victoryVideoWrapEl = /** @type {HTMLElement} */ (
    elimOverlay.querySelector('.js-victory-video-wrap')
  );
  const victoryVideoEl = /** @type {HTMLVideoElement} */ (
    elimOverlay.querySelector('.js-victory-video')
  );
  const elimRankEl = /** @type {HTMLElement} */ (elimOverlay.querySelector('.js-elim-rank'));
  const elimKillsEl = /** @type {HTMLElement} */ (elimOverlay.querySelector('.js-elim-kills'));
  const elimTimeEl = /** @type {HTMLElement} */ (elimOverlay.querySelector('.js-elim-time'));
  const backMenuBtn = /** @type {HTMLButtonElement} */ (
    elimOverlay.querySelector('.js-back-menu')
  );
  const playAgainBtn = /** @type {HTMLButtonElement} */ (
    elimOverlay.querySelector('.js-play-again')
  );

  const resetVictoryVideo = () => {
    victoryVideoWrapEl.hidden = true;
    victoryVideoWrapEl.classList.remove('is-ready');
    victoryVideoEl.pause();
    if (victoryVideoEl.hasAttribute('src')) {
      victoryVideoEl.removeAttribute('src');
      victoryVideoEl.load();
    }
  };

  const startVictoryVideo = () => {
    victoryVideoWrapEl.hidden = true;
    victoryVideoWrapEl.classList.remove('is-ready');
    victoryVideoEl.muted = Boolean(currentSettings.muted);
    victoryVideoEl.src = VICTORY_VIDEO_URL;
    victoryVideoEl.load();
  };

  const onVictoryVideoLoaded = () => {
    if (
      !elimOverlay.classList.contains('is-open') ||
      !elimCardEl.classList.contains('is-victory')
    ) {
      resetVictoryVideo();
      return;
    }
    victoryVideoWrapEl.hidden = false;
    victoryVideoWrapEl.classList.add('is-ready');
    const playPromise = victoryVideoEl.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        victoryVideoEl.muted = true;
        victoryVideoEl.play().catch(() => {});
      });
    }
  };

  const onVictoryVideoError = () => {
    resetVictoryVideo();
  };

  victoryVideoEl.addEventListener('loadeddata', onVictoryVideoLoaded);
  victoryVideoEl.addEventListener('error', onVictoryVideoError);

  container.append(
    zoneVignetteEl,
    speedBoostVignetteEl,
    scopeOverlayEl,
    hitFlashEl,
    hitMarkerEl,
    topLeft,
    topCenter,
    topRight,
    bottomLeft,
    bottomCenter,
    bottomRight,
    pauseOverlay,
    settingsOverlay,
    elimOverlay
  );

  let currentSettings = {
    autoAim: true,
    autoFire: false,
    botStateDebug: false,
    debugTestHit: false,
    difficulty: 'normal',
    graphics: 'medium',
    lookSensitivity: 1.0,
    invertY: false,
    autoReCenter: false,
    masterVolume: 0.85,
    sfxVolume: 0.9,
    uiVolume: 0.85,
    musicVolume: 0.65,
    ambienceVolume: 0.7,
    muted: false,
    musicMuted: false,
    ambienceMuted: false,
    soundQuality: 'medium',
  };
  let settingsOpen = false;
  let pauseOpen = false;
  let inMenuMode = false;
  let toastTimer = 0;
  let hitFlashTimer = 0;
  let hitMarkerTimer = 0;

  const notifyPauseState = () => {
    onPauseChange?.(settingsOpen || pauseOpen);
  };

  const setPauseOpen = (open, silent = false) => {
    if (pauseOpen === open) return;
    pauseOpen = open;
    if (open) {
      clearAllFire();
      settingsOpen = false;
      settingsOverlay.classList.remove('is-open');
    }
    pauseOverlay.classList.toggle('is-open', open);
    notifyPauseState();
    if (!silent) {
      gameEvents.emit(open ? GAME_EVENTS.UI_MENU_OPEN : GAME_EVENTS.UI_MENU_CLOSE);
    }
  };

  const setSettingsOpen = (open, silent = false) => {
    if (settingsOpen === open) return;
    settingsOpen = open;
    if (open) {
      clearAllFire();
      pauseOpen = false;
      pauseOverlay.classList.remove('is-open');
    }
    settingsOverlay.classList.toggle('is-open', open);
    respawnBotsBtn.style.display = inMenuMode ? 'none' : '';
    resumeBtn.textContent = inMenuMode ? 'Done' : 'Resume';
    notifyPauseState();
    if (!silent) {
      gameEvents.emit(open ? GAME_EVENTS.UI_MENU_OPEN : GAME_EVENTS.UI_MENU_CLOSE);
    }
  };

  // Fullscreen handler
  const updateFullscreenIcon = () => {
    const active = Boolean(getFullscreenElement());
    fsBtn.innerHTML = active ? EXIT_FULLSCREEN_SVG : ENTER_FULLSCREEN_SVG;
    fsBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
  };

  const toggleFullscreen = async () => {
    const doc = /** @type {Document & { webkitExitFullscreen?: () => Promise<void> | void }} */ (
      document
    );
    const target =
      /** @type {HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }} */ (
        fullscreenTarget
      );

    try {
      if (!getFullscreenElement()) {
        if (target.requestFullscreen) {
          await target.requestFullscreen({ navigationUI: 'hide' });
        } else if (target.webkitRequestFullscreen) {
          await target.webkitRequestFullscreen();
        }
        await tryLockLandscape();
      } else {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      }
    } catch {
      // Fullscreen may be blocked by iframe permissions or browser policy
    } finally {
      updateFullscreenIcon();
    }
  };

  const onFsPointerDown = (e) => e.stopPropagation();
  const onFsClick = (e) => {
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    toggleFullscreen();
  };
  fsBtn.addEventListener('pointerdown', onFsPointerDown);
  fsBtn.addEventListener('click', onFsClick);

  const onPausePointerDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setPauseOpen(!pauseOpen);
  };
  pauseBtn.addEventListener('pointerdown', onPausePointerDown);

  const onGearPointerDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setSettingsOpen(!settingsOpen);
  };
  gearBtn.addEventListener('pointerdown', onGearPointerDown);

  document.addEventListener('fullscreenchange', updateFullscreenIcon);
  document.addEventListener('webkitfullscreenchange', updateFullscreenIcon);

  // Pause panel interactions
  const onPauseOverlayClick = (e) => {
    if (e.target === pauseOverlay) {
      setPauseOpen(false);
    }
  };
  const onPauseResume = (e) => {
    e.stopPropagation();
    setPauseOpen(false);
  };
  const onPauseSettings = (e) => {
    e.stopPropagation();
    setSettingsOpen(true);
  };
  const onPauseLeave = (e) => {
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    setPauseOpen(false, true);
    onLeaveMatch?.();
  };
  pauseOverlay.addEventListener('click', onPauseOverlayClick);
  pauseCloseBtn.addEventListener('click', onPauseResume);
  pauseResumeBtn.addEventListener('click', onPauseResume);
  pauseSettingsBtn.addEventListener('click', onPauseSettings);
  pauseLeaveBtn.addEventListener('click', onPauseLeave);

  // Settings panel interactions
  const onSettingsOverlayClick = (e) => {
    if (e.target === settingsOverlay) {
      setSettingsOpen(false);
    }
  };
  const onSettingsClose = (e) => {
    e.stopPropagation();
    setSettingsOpen(false);
  };
  const onAutoAimSwitch = (e) => {
    e.stopPropagation();
    const next = !currentSettings.autoAim;
    gameEvents.emit(GAME_EVENTS.UI_TOGGLE, { enabled: next });
    onSettingChange?.('autoAim', next);
  };
  const onAutoFireSwitch = (e) => {
    e.stopPropagation();
    if (!currentSettings.autoAim) return;
    const next = !currentSettings.autoFire;
    gameEvents.emit(GAME_EVENTS.UI_TOGGLE, { enabled: next });
    onSettingChange?.('autoFire', next);
  };
  const onSensInput = (e) => {
    e.stopPropagation();
    const numeric = Number(sensSlider.value);
    if (Number.isFinite(numeric)) {
      sensValueEl.textContent = `${numeric.toFixed(2).replace(/\.00$/, '.0')}x`;
      onSettingChange?.('lookSensitivity', numeric);
    }
  };
  const onInvertYSwitch = (e) => {
    e.stopPropagation();
    const next = !currentSettings.invertY;
    gameEvents.emit(GAME_EVENTS.UI_TOGGLE, { enabled: next });
    onSettingChange?.('invertY', next);
  };
  const onAutoReCenterSwitch = (e) => {
    e.stopPropagation();
    const next = !currentSettings.autoReCenter;
    gameEvents.emit(GAME_EVENTS.UI_TOGGLE, { enabled: next });
    onSettingChange?.('autoReCenter', next);
  };
  const onMuteSwitch = (e) => {
    e.stopPropagation();
    const next = !currentSettings.muted;
    onSettingChange?.('muted', next);
    if (!next) {
      gameEvents.emit(GAME_EVENTS.UI_TOGGLE, { enabled: true });
    }
  };
  const onMasterInput = (e) => {
    e.stopPropagation();
    const numeric = Number(masterSlider.value);
    if (Number.isFinite(numeric)) {
      masterValueEl.textContent = `${Math.round(numeric * 100)}%`;
      onSettingChange?.('masterVolume', numeric);
    }
  };
  const onSfxInput = (e) => {
    e.stopPropagation();
    const numeric = Number(sfxSlider.value);
    if (Number.isFinite(numeric)) {
      sfxValueEl.textContent = `${Math.round(numeric * 100)}%`;
      onSettingChange?.('sfxVolume', numeric);
    }
  };
  const onUiInput = (e) => {
    e.stopPropagation();
    const numeric = Number(uiSlider.value);
    if (Number.isFinite(numeric)) {
      uiValueEl.textContent = `${Math.round(numeric * 100)}%`;
      onSettingChange?.('uiVolume', numeric);
    }
  };
  const onMusicMuteSwitch = (e) => {
    e.stopPropagation();
    const next = !currentSettings.musicMuted;
    gameEvents.emit(GAME_EVENTS.UI_TOGGLE, { enabled: !next });
    onSettingChange?.('musicMuted', next);
  };
  const onMusicInput = (e) => {
    e.stopPropagation();
    const numeric = Number(musicSlider.value);
    if (Number.isFinite(numeric)) {
      musicValueEl.textContent = `${Math.round(numeric * 100)}%`;
      onSettingChange?.('musicVolume', numeric);
    }
  };
  const onAmbienceMuteSwitch = (e) => {
    e.stopPropagation();
    const next = !currentSettings.ambienceMuted;
    gameEvents.emit(GAME_EVENTS.UI_TOGGLE, { enabled: !next });
    onSettingChange?.('ambienceMuted', next);
  };
  const onAmbienceInput = (e) => {
    e.stopPropagation();
    const numeric = Number(ambienceSlider.value);
    if (Number.isFinite(numeric)) {
      ambienceValueEl.textContent = `${Math.round(numeric * 100)}%`;
      onSettingChange?.('ambienceVolume', numeric);
    }
  };
  const onSoundQClick = (e) => {
    e.stopPropagation();
    const btn = /** @type {HTMLElement} */ (e.currentTarget);
    const level = btn.dataset.soundq;
    if (level) {
      gameEvents.emit(GAME_EVENTS.UI_TAP);
      onSettingChange?.('soundQuality', level);
    }
  };
  const onRespawnClick = (e) => {
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    onRespawnBots?.();
    setSettingsOpen(false, true);
  };
  const onDiffClick = (e) => {
    e.stopPropagation();
    const btn = /** @type {HTMLElement} */ (e.currentTarget);
    const diff = btn.dataset.diff;
    if (diff) {
      gameEvents.emit(GAME_EVENTS.UI_TAP);
      onSettingChange?.('difficulty', diff);
    }
  };
  const onGraphicsClick = (e) => {
    e.stopPropagation();
    const btn = /** @type {HTMLElement} */ (e.currentTarget);
    const level = btn.dataset.graphics;
    if (level) {
      gameEvents.emit(GAME_EVENTS.UI_TAP);
      onSettingChange?.('graphics', level);
    }
  };
  const onBackMenuClick = (e) => {
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    resetVictoryVideo();
    elimOverlay.classList.remove('is-open', 'is-victory-screen');
    onBackToMenu?.();
  };
  const onPlayAgainClick = (e) => {
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    resetVictoryVideo();
    elimOverlay.classList.remove('is-victory-screen');
    onPlayAgain?.();
  };

  settingsOverlay.addEventListener('click', onSettingsOverlayClick);
  settingsCloseBtn.addEventListener('click', onSettingsClose);
  resumeBtn.addEventListener('click', onSettingsClose);
  autoAimSwitch.addEventListener('click', onAutoAimSwitch);
  autoFireSwitch.addEventListener('click', onAutoFireSwitch);
  sensSlider.addEventListener('input', onSensInput);
  invertYSwitch.addEventListener('click', onInvertYSwitch);
  autoReCenterSwitch.addEventListener('click', onAutoReCenterSwitch);
  muteSwitch.addEventListener('click', onMuteSwitch);
  masterSlider.addEventListener('input', onMasterInput);
  sfxSlider.addEventListener('input', onSfxInput);
  uiSlider.addEventListener('input', onUiInput);
  musicMuteSwitch.addEventListener('click', onMusicMuteSwitch);
  musicSlider.addEventListener('input', onMusicInput);
  ambienceMuteSwitch.addEventListener('click', onAmbienceMuteSwitch);
  ambienceSlider.addEventListener('input', onAmbienceInput);
  for (const btn of soundQButtons) {
    btn.addEventListener('click', onSoundQClick);
  }
  respawnBotsBtn.addEventListener('click', onRespawnClick);
  for (const btn of diffButtons) {
    btn.addEventListener('click', onDiffClick);
  }
  for (const btn of graphicsButtons) {
    btn.addEventListener('click', onGraphicsClick);
  }
  backMenuBtn.addEventListener('click', onBackMenuClick);
  playAgainBtn.addEventListener('click', onPlayAgainClick);

  // Multi-touch Fire buttons: right-side FIRE (+ drag to aim) and scoped-only left-side FIRE
  let firePointerId = null;
  let lastFireX = 0;
  let lastFireY = 0;
  let rightFireActive = false;

  let leftFirePointerId = null;
  let leftFireActive = false;

  const syncCombinedFire = () => {
    onFireChange?.(rightFireActive || leftFireActive);
  };

  const clearLeftFire = () => {
    if (leftFirePointerId !== null) {
      try {
        if (leftFireBtn.hasPointerCapture(leftFirePointerId)) {
          leftFireBtn.releasePointerCapture(leftFirePointerId);
        }
      } catch {
        // Ignore if pointer already detached
      }
      leftFirePointerId = null;
    }
    leftFireBtn.classList.remove('is-active');
    if (leftFireActive) {
      leftFireActive = false;
      syncCombinedFire();
    }
  };

  const clearAllFire = () => {
    if (firePointerId !== null) {
      try {
        if (fireBtn.hasPointerCapture(firePointerId)) {
          fireBtn.releasePointerCapture(firePointerId);
        }
      } catch {
        // Ignore if pointer already detached
      }
      firePointerId = null;
    }
    fireBtn.classList.remove('is-active');
    const hadRight = rightFireActive;
    rightFireActive = false;

    if (leftFirePointerId !== null) {
      try {
        if (leftFireBtn.hasPointerCapture(leftFirePointerId)) {
          leftFireBtn.releasePointerCapture(leftFirePointerId);
        }
      } catch {
        // Ignore if pointer already detached
      }
      leftFirePointerId = null;
    }
    leftFireBtn.classList.remove('is-active');
    const hadLeft = leftFireActive;
    leftFireActive = false;

    if (hadRight || hadLeft) {
      syncCombinedFire();
      onFireLookState?.(false);
    }
  };

  const onFireDown = (e) => {
    if (firePointerId !== null) return;
    e.preventDefault();
    e.stopPropagation();
    firePointerId = e.pointerId;
    lastFireX = Number.isFinite(e.clientX) ? e.clientX : 0;
    lastFireY = Number.isFinite(e.clientY) ? e.clientY : 0;
    try {
      fireBtn.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer
    }
    fireBtn.classList.add('is-active');
    rightFireActive = true;
    syncCombinedFire();
    onFireLookState?.(true);
  };
  const onFireMove = (e) => {
    if (e.pointerId !== firePointerId) return;
    if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
    e.preventDefault();
    const dx = e.clientX - lastFireX;
    const dy = e.clientY - lastFireY;
    lastFireX = e.clientX;
    lastFireY = e.clientY;
    if (Number.isFinite(dx) && Number.isFinite(dy) && (dx !== 0 || dy !== 0)) {
      onLookDelta?.(dx, dy);
    }
  };
  const onFireUp = (e) => {
    if (e.pointerId !== firePointerId) return;
    try {
      if (fireBtn.hasPointerCapture(e.pointerId)) {
        fireBtn.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if pointer already detached
    }
    firePointerId = null;
    fireBtn.classList.remove('is-active');
    rightFireActive = false;
    syncCombinedFire();
    onFireLookState?.(false);
  };

  fireBtn.addEventListener('pointerdown', onFireDown);
  fireBtn.addEventListener('pointermove', onFireMove);
  fireBtn.addEventListener('pointerup', onFireUp);
  fireBtn.addEventListener('pointercancel', onFireUp);
  fireBtn.addEventListener('lostpointercapture', onFireUp);

  const onLeftFireDown = (e) => {
    if (leftFirePointerId !== null) return;
    if (!leftFireBtn.classList.contains('is-visible')) return;
    e.preventDefault();
    e.stopPropagation();
    leftFirePointerId = e.pointerId;
    try {
      leftFireBtn.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer
    }
    leftFireBtn.classList.add('is-active');
    leftFireActive = true;
    syncCombinedFire();
  };
  const onLeftFireMove = (e) => {
    if (e.pointerId !== leftFirePointerId) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onLeftFireUp = (e) => {
    if (e.pointerId !== leftFirePointerId) return;
    e.preventDefault();
    e.stopPropagation();
    clearLeftFire();
  };

  leftFireBtn.addEventListener('pointerdown', onLeftFireDown);
  leftFireBtn.addEventListener('pointermove', onLeftFireMove);
  leftFireBtn.addEventListener('pointerup', onLeftFireUp);
  leftFireBtn.addEventListener('pointercancel', onLeftFireUp);
  leftFireBtn.addEventListener('lostpointercapture', onLeftFireUp);

  // Multi-touch Grenade button (hold + optional drag to aim, release to throw)
  let grenadePointerId = null;
  let grenadeStartX = 0;
  let grenadeStartY = 0;
  const onGrenadeDown = (e) => {
    if (grenadePointerId !== null) return;
    e.preventDefault();
    e.stopPropagation();
    grenadePointerId = e.pointerId;
    grenadeStartX = e.clientX;
    grenadeStartY = e.clientY;
    grenadeBtn.setPointerCapture(e.pointerId);
    grenadeBtn.classList.add('is-active');
    onGrenadeAim?.(true, 0, 0);
  };
  const onGrenadeMove = (e) => {
    if (e.pointerId !== grenadePointerId) return;
    const rawDx = (e.clientX - grenadeStartX) / 48;
    const rawDz = (e.clientY - grenadeStartY) / 48;
    const len = Math.hypot(rawDx, rawDz);
    const scale = len > 1 ? 1 / len : 1;
    onGrenadeAim?.(true, rawDx * scale, rawDz * scale);
  };
  const onGrenadeUp = (e) => {
    if (e.pointerId !== grenadePointerId) return;
    if (grenadeBtn.hasPointerCapture(e.pointerId)) {
      grenadeBtn.releasePointerCapture(e.pointerId);
    }
    grenadePointerId = null;
    grenadeBtn.classList.remove('is-active');
    onGrenadeRelease?.();
  };

  grenadeBtn.addEventListener('pointerdown', onGrenadeDown);
  grenadeBtn.addEventListener('pointermove', onGrenadeMove);
  grenadeBtn.addEventListener('pointerup', onGrenadeUp);
  grenadeBtn.addEventListener('pointercancel', onGrenadeUp);

  // Quick AIM / AUTO toggles, Reload, Medkit, Pickup, Weapon Slots, Debug Hit, Jump, Deploy
  const onAimToggleDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TOGGLE, { enabled: !currentSettings.autoAim });
    onToggleAutoAim?.();
  };
  const onAutoToggleDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!currentSettings.autoAim) return;
    gameEvents.emit(GAME_EVENTS.UI_TOGGLE, { enabled: !currentSettings.autoFire });
    onToggleAutoFire?.();
  };
  const onReloadDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    onReload?.();
  };
  const onMedkitDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    gameEvents.emit(GAME_EVENTS.UI_TAP);
    onMedkit?.();
  };
  const onFlashDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (flashBtn.disabled) return;
    onFlashSpeed?.();
  };
  const onScopeDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (scopeBtn.disabled) return;
    onToggleScope?.();
  };
  const onScopeSwitchDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!scopeSwitchBtn.classList.contains('is-visible')) return;
    onCycleScope?.();
  };
  const onPickupDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onPickup?.();
  };
  const onSlot0Down = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onSelectSlot?.(0);
  };
  const onSlot1Down = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onSelectSlot?.(1);
  };
  const onJumpDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onJump?.();
  };
  const onDeployDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onDeploy?.();
  };

  aimToggleBtn.addEventListener('pointerdown', onAimToggleDown);
  autoToggleBtn.addEventListener('pointerdown', onAutoToggleDown);
  reloadBtn.addEventListener('pointerdown', onReloadDown);
  medkitBtn.addEventListener('pointerdown', onMedkitDown);
  flashBtn.addEventListener('pointerdown', onFlashDown);
  scopeBtn.addEventListener('pointerdown', onScopeDown);
  scopeSwitchBtn.addEventListener('pointerdown', onScopeSwitchDown);
  pickupBtn.addEventListener('pointerdown', onPickupDown);
  slot0UI.btn.addEventListener('pointerdown', onSlot0Down);
  slot1UI.btn.addEventListener('pointerdown', onSlot1Down);
  jumpBtn.addEventListener('pointerdown', onJumpDown);
  deployBtn.addEventListener('pointerdown', onDeployDown);

  // Prevent mobile long-press context menu
  const preventContextMenu = (e) => e.preventDefault();
  window.addEventListener('contextmenu', preventContextMenu);

  // Fade out temporary movement hint after 3s
  const hintFadeTimer = window.setTimeout(() => {
    hintEl.classList.add('is-hidden');
  }, 3000);
  const hintRemoveTimer = window.setTimeout(() => {
    hintEl.remove();
  }, 3500);

  /** @type {Set<number>} */
  const killFeedTimers = new Set();

  let lastFps = -1;
  let lastAlive = -1;
  let lastKills = -1;
  let lastTimerSec = -1;
  let lastZoneHudText = '';
  let lastCountdownSec = -1;
  let lastZoneShrinking = false;
  let lastOutsideZone = false;
  let lastOutsideDps = -1;
  let vignettePhase = 0;
  let lastDropState = '';
  let lastCanJump = null;
  let lastAlt = -1;
  let lastSpd = -1;
  let lastPoi = '';
  let lastHp = -1;
  let lastArmor = -1;
  let lastSlot0Key = '';
  let lastSlot1Key = '';
  let lastPickupKey = '';
  let lastMedkitKey = '';
  let lastFlashKey = '';
  let lastScopeKey = '';
  let lastGrenadeCount = -1;
  let lastReloading = false;
  let armorHitTimer = 0;
  let defaultPoiName = 'Island Wilds';
  let currentTotalPlayers = 20;
  /** @type {HTMLDivElement | null} */
  let noticeEl = null;

  const resetFlashButtonVisual = () => {
    lastFlashKey = '';
    flashBtn.disabled = false;
    flashBtn.classList.remove('is-active', 'is-cooldown', 'is-disabled');
    flashBtn.setAttribute('aria-disabled', 'false');
    flashLabelEl.textContent = 'FLASH';
    flashRingEl.style.strokeDashoffset = MEDKIT_RING_CIRCUMFERENCE.toFixed(2);
    speedBoostVignetteEl.classList.remove('is-active');
    speedBoostBadgeEl.classList.remove('is-visible');
  };

  const resetScopeVisual = () => {
    lastScopeKey = '';
    clearLeftFire();
    leftFireBtn.classList.remove('is-visible');
    scopeBtn.disabled = true;
    scopeBtn.classList.remove('is-active', 'is-2x', 'is-4x');
    scopeBtn.classList.add('is-disabled');
    scopeBtn.setAttribute('aria-pressed', 'false');
    scopeBtn.setAttribute('aria-disabled', 'true');
    scopeLabelEl.textContent = 'SCOPE';
    scopeSwitchBtn.classList.remove('is-visible');
    scopeOverlayEl.classList.remove('is-active', 'is-2x', 'is-4x');
  };

  const updateSlotElement = (slotUI, weaponId, ammo, reserve, isActive, isReloading) => {
    if (!weaponId) {
      slotUI.btn.classList.add('is-empty');
      slotUI.btn.classList.toggle('is-active', false);
      slotUI.rarityEl.style.backgroundColor = 'transparent';
      slotUI.nameEl.textContent = 'Empty';
      slotUI.ammoEl.textContent = '--';
      return;
    }

    const def = WEAPONS[weaponId];
    const ammoLabel = AMMO_TYPES[def.ammoType].shortName;
    slotUI.btn.classList.remove('is-empty');
    slotUI.btn.classList.toggle('is-active', isActive);
    slotUI.btn.style.borderColor = isActive ? def.rarityCss : '';
    slotUI.rarityEl.style.backgroundColor = def.rarityCss;
    slotUI.nameEl.textContent = def.name;
    slotUI.ammoEl.textContent =
      isActive && isReloading ? 'RELOAD...' : `${ammo}/${reserve} ${ammoLabel}`;
  };

  return {
    zones: {
      topLeft,
      topCenter,
      topRight,
      minimapSlot,
      bottomLeft,
      bottomCenter,
      bottomRight,
    },

    isFullscreen() {
      return Boolean(getFullscreenElement());
    },

    toggleFullscreen,

    setMenuMode(active) {
      inMenuMode = Boolean(active);
      container.classList.toggle('is-menu-mode', inMenuMode);
      if (inMenuMode) {
        clearAllFire();
        setPauseOpen(false, true);
        elimOverlay.classList.remove('is-open');
        zoneVignetteEl.style.opacity = '0';
        hitFlashEl.classList.remove('is-active', 'is-armor', 'is-armor-break');
        hitMarkerEl.classList.remove('is-active', 'is-crit');
        armorWrapEl.classList.remove('is-hit');
        resetFlashButtonVisual();
        resetScopeVisual();
      }
    },

    /** True while the full-screen victory video covers the 3D view (so the world render can be paused). */
    isVictoryVideoActive() {
      return (
        elimOverlay.classList.contains('is-open') &&
        elimOverlay.classList.contains('is-victory-screen') &&
        !victoryVideoWrapEl.hidden &&
        victoryVideoWrapEl.classList.contains('is-ready')
      );
    },

    isSettingsOpen() {
      return settingsOpen;
    },

    isPauseOpen() {
      return pauseOpen;
    },

    openSettings() {
      setSettingsOpen(true);
    },

    toggleSettings() {
      setSettingsOpen(!settingsOpen);
    },

    closeSettings() {
      setSettingsOpen(false);
    },

    togglePause() {
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      setPauseOpen(!pauseOpen);
    },

    closeAllModals() {
      setPauseOpen(false, true);
      setSettingsOpen(false, true);
    },

    triggerDamageFlash(hitInfo = null) {
      const armorAbsorbed =
        hitInfo && typeof hitInfo === 'object' ? Number(hitInfo.armorAbsorbed) || 0 : 0;
      const healthDamage =
        hitInfo && typeof hitInfo === 'object' ? Number(hitInfo.healthDamage) || 0 : 1;
      const isArmorOnly = armorAbsorbed > 0 && healthDamage <= 0;
      const isArmorBreak = armorAbsorbed > 0 && healthDamage > 0;

      hitFlashEl.classList.remove('is-active', 'is-armor', 'is-armor-break');
      void hitFlashEl.offsetWidth;
      if (isArmorOnly) {
        hitFlashEl.classList.add('is-armor');
      } else if (isArmorBreak) {
        hitFlashEl.classList.add('is-armor-break');
      }
      hitFlashEl.classList.add('is-active');
      window.clearTimeout(hitFlashTimer);
      hitFlashTimer = window.setTimeout(() => {
        hitFlashEl.classList.remove('is-active', 'is-armor', 'is-armor-break');
      }, 240);

      if (armorAbsorbed > 0) {
        armorWrapEl.classList.remove('is-hit');
        void armorWrapEl.offsetWidth;
        armorWrapEl.classList.add('is-hit');
        window.clearTimeout(armorHitTimer);
        armorHitTimer = window.setTimeout(() => {
          armorWrapEl.classList.remove('is-hit');
        }, 280);
      }
    },

    triggerHitMarker(isHighDamage = false) {
      hitMarkerEl.classList.remove('is-active', 'is-crit');
      void hitMarkerEl.offsetWidth;
      hitMarkerEl.classList.add('is-active');
      if (isHighDamage) {
        hitMarkerEl.classList.add('is-crit');
      }
      window.clearTimeout(hitMarkerTimer);
      hitMarkerTimer = window.setTimeout(() => {
        hitMarkerEl.classList.remove('is-active', 'is-crit');
      }, 150);
    },

    /**
     * Synchronizes quick action buttons (AIM / AUTO), Settings modal UI, and Test Hit debug toggle.
     * @param {object} settings
     */
    syncSettings(settings) {
      currentSettings = { ...settings };
      const aimOn = Boolean(settings.autoAim);
      const autoOn = Boolean(aimOn && settings.autoFire);

      aimToggleBtn.classList.toggle('is-on', aimOn);
      aimToggleBtn.setAttribute('aria-pressed', String(aimOn));

      autoToggleBtn.classList.toggle('is-on', autoOn);
      autoToggleBtn.classList.toggle('is-disabled', !aimOn);
      autoToggleBtn.disabled = !aimOn;
      autoToggleBtn.setAttribute('aria-pressed', String(autoOn));

      autoAimSwitch.classList.toggle('is-on', aimOn);
      autoAimSwitch.setAttribute('aria-checked', String(aimOn));

      autoFireSwitch.classList.toggle('is-on', autoOn);
      autoFireSwitch.disabled = !aimOn;
      autoFireSwitch.setAttribute('aria-checked', String(autoOn));
      autoFireRow.classList.toggle('is-disabled', !aimOn);

      const sens =
        typeof settings.lookSensitivity === 'number' && Number.isFinite(settings.lookSensitivity)
          ? settings.lookSensitivity
          : 1.0;
      sensSlider.value = String(sens);
      sensValueEl.textContent = `${sens.toFixed(2).replace(/\.00$/, '.0')}x`;

      invertYSwitch.classList.toggle('is-on', Boolean(settings.invertY));
      invertYSwitch.setAttribute('aria-checked', String(Boolean(settings.invertY)));

      autoReCenterSwitch.classList.toggle('is-on', Boolean(settings.autoReCenter));
      autoReCenterSwitch.setAttribute('aria-checked', String(Boolean(settings.autoReCenter)));

      const muted = Boolean(settings.muted);
      muteSwitch.classList.toggle('is-on', muted);
      muteSwitch.setAttribute('aria-checked', String(muted));

      const mVol =
        typeof settings.masterVolume === 'number' && Number.isFinite(settings.masterVolume)
          ? settings.masterVolume
          : 0.85;
      masterSlider.value = String(mVol);
      masterValueEl.textContent = `${Math.round(mVol * 100)}%`;

      const sVol =
        typeof settings.sfxVolume === 'number' && Number.isFinite(settings.sfxVolume)
          ? settings.sfxVolume
          : 0.9;
      sfxSlider.value = String(sVol);
      sfxValueEl.textContent = `${Math.round(sVol * 100)}%`;

      const uVol =
        typeof settings.uiVolume === 'number' && Number.isFinite(settings.uiVolume)
          ? settings.uiVolume
          : 0.85;
      uiSlider.value = String(uVol);
      uiValueEl.textContent = `${Math.round(uVol * 100)}%`;

      const musicMuted = Boolean(settings.musicMuted);
      musicMuteSwitch.classList.toggle('is-on', musicMuted);
      musicMuteSwitch.setAttribute('aria-checked', String(musicMuted));

      const musVol =
        typeof settings.musicVolume === 'number' && Number.isFinite(settings.musicVolume)
          ? settings.musicVolume
          : 0.65;
      musicSlider.value = String(musVol);
      musicValueEl.textContent = `${Math.round(musVol * 100)}%`;

      const ambMuted = Boolean(settings.ambienceMuted);
      ambienceMuteSwitch.classList.toggle('is-on', ambMuted);
      ambienceMuteSwitch.setAttribute('aria-checked', String(ambMuted));

      const ambVol =
        typeof settings.ambienceVolume === 'number' && Number.isFinite(settings.ambienceVolume)
          ? settings.ambienceVolume
          : 0.7;
      ambienceSlider.value = String(ambVol);
      ambienceValueEl.textContent = `${Math.round(ambVol * 100)}%`;

      for (const btn of soundQButtons) {
        const el = /** @type {HTMLElement} */ (btn);
        el.classList.toggle('is-active', el.dataset.soundq === settings.soundQuality);
      }

      for (const btn of diffButtons) {
        const el = /** @type {HTMLElement} */ (btn);
        el.classList.toggle('is-active', el.dataset.diff === settings.difficulty);
      }

      for (const btn of graphicsButtons) {
        const el = /** @type {HTMLElement} */ (btn);
        el.classList.toggle('is-active', el.dataset.graphics === settings.graphics);
      }
    },

    /**
     * Adds an elimination line below the Settings gear button.
     */
    pushKillFeed({ killerName, killerColor, victimName, victimColor, weaponName, isZone, isPlayerInvolved }) {
      const row = document.createElement('div');
      row.className = isPlayerInvolved ? 'kill-feed-item is-player' : 'kill-feed-item';

      const vSpan = document.createElement('span');
      vSpan.style.color = victimColor || '#f8fafc';
      vSpan.textContent = victimName;

      if (isZone) {
        const msgText = document.createTextNode(' was eliminated by ');
        const zSpan = document.createElement('span');
        zSpan.style.color = '#60a5fa';
        zSpan.textContent = 'the zone';
        row.append(vSpan, msgText, zSpan);
      } else {
        const kSpan = document.createElement('span');
        kSpan.style.color = killerColor || '#f8fafc';
        kSpan.textContent = killerName;
        const midText = document.createTextNode(' eliminated ');
        row.append(kSpan, midText, vSpan);
        if (weaponName) {
          const wSpan = document.createElement('span');
          wSpan.style.color = '#94a3b8';
          wSpan.textContent = ` (${weaponName})`;
          row.appendChild(wSpan);
        }
      }

      killFeedEl.appendChild(row);
      while (killFeedEl.children.length > KILL_FEED_MAX) {
        killFeedEl.firstElementChild?.remove();
      }

      const fadeTimer = window.setTimeout(() => {
        killFeedTimers.delete(fadeTimer);
        row.classList.add('is-fading');
        const removeTimer = window.setTimeout(() => {
          killFeedTimers.delete(removeTimer);
          row.remove();
        }, 300);
        killFeedTimers.add(removeTimer);
      }, KILL_FEED_TTL_MS);
      killFeedTimers.add(fadeTimer);
    },

    showEliminatedScreen({ placement, total, kills, killedBy, killedWith, matchTime }) {
      setPauseOpen(false, true);
      setSettingsOpen(false, true);
      resetVictoryVideo();
      elimOverlay.classList.remove('is-victory-screen');
      elimCardEl.classList.remove('is-victory', 'is-match-over');
      elimTitleEl.textContent = 'You were eliminated';
      elimReasonEl.textContent = killedWith
        ? `Eliminated by ${killedBy} (${killedWith})`
        : `Eliminated by ${killedBy}`;
      elimRankEl.textContent = `#${placement} of ${total}`;
      elimKillsEl.textContent = String(kills);
      elimTimeEl.textContent = formatTimer(matchTime);
      elimOverlay.classList.add('is-open');
    },

    showWinnerScreen({ isPlayerWinner, winnerName, placement, total, kills, matchTime }) {
      setPauseOpen(false, true);
      setSettingsOpen(false, true);
      elimOverlay.classList.toggle('is-victory-screen', isPlayerWinner);
      elimCardEl.classList.toggle('is-victory', isPlayerWinner);
      elimCardEl.classList.toggle('is-match-over', !isPlayerWinner);
      if (isPlayerWinner) {
        elimTitleEl.textContent = 'VICTORY';
        elimReasonEl.textContent = 'Last survivor in the Zone!';
      } else {
        resetVictoryVideo();
        elimTitleEl.textContent = `Match Over, Winner: ${winnerName}`;
        elimReasonEl.textContent = 'The final safe zone has a champion.';
      }
      elimRankEl.textContent = `#${placement} of ${total}`;
      elimKillsEl.textContent = String(kills);
      elimTimeEl.textContent = formatTimer(matchTime);
      elimOverlay.classList.add('is-open');
      if (isPlayerWinner) {
        startVictoryVideo();
      }
    },

    resetForNewMatch(totalPlayers = 20, mapConfig = null) {
      currentTotalPlayers =
        typeof totalPlayers === 'number' && Number.isFinite(totalPlayers) && totalPlayers > 0
          ? totalPlayers
          : 20;
      defaultPoiName = mapConfig?.name || 'Island Wilds';
      aliveEl.textContent = `Alive: ${currentTotalPlayers}`;
      elimRankEl.textContent = `#${currentTotalPlayers} of ${currentTotalPlayers}`;
      poiNameEl.textContent = defaultPoiName;

      resetVictoryVideo();
      elimOverlay.classList.remove('is-open', 'is-victory-screen');
      elimCardEl.classList.remove('is-victory', 'is-match-over');
      setPauseOpen(false, true);
      setSettingsOpen(false, true);
      for (const id of killFeedTimers) {
        window.clearTimeout(id);
      }
      killFeedTimers.clear();
      killFeedEl.textContent = '';
      zoneVignetteEl.style.opacity = '0';
      zoneWarningEl.classList.remove('is-visible');
      hitFlashEl.classList.remove('is-active', 'is-armor', 'is-armor-break');
      hitMarkerEl.classList.remove('is-active', 'is-crit');
      armorWrapEl.classList.remove('is-hit');
      armorWrapEl.classList.add('is-empty');
      armorValueEl.textContent = '0 / 100';
      armorTrailEl.style.transform = 'scaleX(0)';
      armorFillEl.style.transform = 'scaleX(0)';
      hpTrailEl.style.transform = 'scaleX(1)';
      hpFillEl.style.transform = 'scaleX(1)';
      window.clearTimeout(toastTimer);
      window.clearTimeout(hitFlashTimer);
      window.clearTimeout(armorHitTimer);
      window.clearTimeout(hitMarkerTimer);
      toastEl.classList.remove('is-visible');

      lastAlive = -1;
      lastKills = -1;
      lastTimerSec = -1;
      lastZoneHudText = '';
      lastCountdownSec = -1;
      lastZoneShrinking = false;
      lastOutsideZone = false;
      lastOutsideDps = -1;
      vignettePhase = 0;
      lastDropState = '';
      lastCanJump = null;
      lastAlt = -1;
      lastSpd = -1;
      lastPoi = '';
      lastHp = -1;
      lastArmor = -1;
      lastSlot0Key = '';
      lastSlot1Key = '';
      lastPickupKey = '';
      lastMedkitKey = '';
      resetFlashButtonVisual();
      resetScopeVisual();
      clearAllFire();
      lastGrenadeCount = -1;
      lastReloading = false;
      actionCluster.classList.remove('is-visible');
      slotsRow.style.display = '';
    },

    setFps(fps) {
      const rounded = Math.round(fps);
      if (rounded !== lastFps) {
        lastFps = rounded;
        fpsEl.textContent = `FPS ${rounded}`;
      }
    },

    /**
     * Updates Alive count, player kills, and top-left Match timer only when values change.
     * @param {number} aliveCount
     * @param {number} killsCount
     * @param {number} matchTimeSeconds
     */
    updateMatchHud(aliveCount, killsCount, matchTimeSeconds) {
      if (aliveCount !== lastAlive) {
        lastAlive = aliveCount;
        aliveEl.textContent = `Alive: ${aliveCount}`;
      }
      if (killsCount !== lastKills) {
        lastKills = killsCount;
        killsEl.textContent = `Kills: ${killsCount}`;
      }
      const totalSec = Math.max(0, Math.floor(matchTimeSeconds));
      if (totalSec !== lastTimerSec) {
        lastTimerSec = totalSec;
        matchTimeEl.textContent = `Match ${formatTimer(totalSec)}`;
      }
    },

    /**
     * Updates top-left Zone HUD countdown ("Zone 1 · 124s" / "Shrinking") and
     * outside-the-zone warning + red screen-edge pulse.
     * @param {ReturnType<import('../systems/ZoneSystem.js').createZoneSystem>} zone
     * @param {boolean} isPlayerDead
     * @param {number} dt
     */
    updateZoneHud(zone, isPlayerDead, dt) {
      let text = '';
      if (zone.isFinal) {
        text = `Zone ${zone.stageNumber} \u00B7 Final`;
        lastCountdownSec = -1;
      } else if (zone.isShrinking) {
        text = `Zone ${zone.stageNumber} \u00B7 Shrinking`;
        lastCountdownSec = -1;
      } else {
        const secs = Math.max(0, Math.ceil(zone.timeRemaining));
        text = `Zone ${zone.stageNumber} \u00B7 ${secs}s`;
        if (zone.isActive && secs >= 1 && secs <= 5) {
          if (secs !== lastCountdownSec) {
            lastCountdownSec = secs;
            gameEvents.emit(GAME_EVENTS.UI_COUNTDOWN_TICK, { seconds: secs });
          }
        } else {
          lastCountdownSec = -1;
        }
      }

      if (text !== lastZoneHudText) {
        lastZoneHudText = text;
        zoneHudEl.textContent = text;
      }

      const shrinking = zone.isShrinking;
      if (shrinking !== lastZoneShrinking) {
        lastZoneShrinking = shrinking;
        zoneHudEl.classList.toggle('is-shrinking', shrinking);
      }

      const outside = !isPlayerDead && zone.isPlayerOutside;
      if (outside !== lastOutsideZone) {
        lastOutsideZone = outside;
        zoneWarningEl.classList.toggle('is-visible', outside);
        if (!outside) {
          zoneVignetteEl.style.opacity = '0';
          vignettePhase = 0;
        }
      }

      if (outside) {
        const dps = Math.round(zone.currentDps);
        if (dps !== lastOutsideDps) {
          lastOutsideDps = dps;
          zoneWarningEl.textContent = `Outside the zone \u00B7 -${dps} HP/s`;
        }
        vignettePhase += dt * 4.5;
        const pulse = 0.55 + 0.35 * Math.sin(vignettePhase);
        zoneVignetteEl.style.opacity = pulse.toFixed(2);
      }
    },

    /**
     * Updates HUD elements only when values change (zero GC, minimal DOM work).
     * @param {object} state
     * @param {object | null} nearestLoot
     * @param {boolean} [canJump=false]
     */
    updatePlayerHud(state, nearestLoot = null, canJump = false) {
      const dropState = state.dropState || 'grounded';
      const isGrounded = dropState === 'grounded';

      if (dropState !== lastDropState) {
        lastDropState = dropState;
        flightBannerEl.classList.toggle('is-visible', dropState === 'in_plane');
        dropTelemetryBar.classList.toggle('is-visible', !isGrounded);
        statusBar.classList.toggle('is-visible', isGrounded);
        actionCluster.classList.toggle('is-visible', isGrounded);

        jumpBtn.classList.toggle('is-visible', dropState === 'in_plane');
        deployBtn.classList.toggle('is-visible', dropState === 'freefall');
        dropActionWrap.style.display =
          dropState === 'in_plane' || dropState === 'freefall' ? 'flex' : 'none';

        if (!isGrounded) {
          pickupBtn.classList.remove('is-visible');
          lastPickupKey = '';
          resetFlashButtonVisual();
          resetScopeVisual();
        }
      }

      if (dropState === 'in_plane' && canJump !== lastCanJump) {
        lastCanJump = canJump;
        jumpBtn.classList.toggle('is-disabled', !canJump);
      }

      if (!isGrounded) {
        const altInt = Math.round(state.altitude || 0);
        if (altInt !== lastAlt) {
          lastAlt = altInt;
          altValueEl.textContent = `${altInt} m`;
        }
        const spdInt = Math.round(state.airSpeed || 0);
        if (spdInt !== lastSpd) {
          lastSpd = spdInt;
          spdValueEl.textContent = `${spdInt} m/s`;
        }
        const poiKey = `${state.landingPoiName}:${state.landingPoiColor}`;
        if (poiKey !== lastPoi) {
          lastPoi = poiKey;
          poiNameEl.textContent = state.landingPoiName || defaultPoiName;
          poiNameEl.style.color = state.landingPoiColor || '#fde047';
          poiDotEl.style.backgroundColor = state.landingPoiColor || '#fde047';
        }
        return;
      }

      const maxArmor = Math.max(1, state.maxArmor || 100);
      const armorInt = Math.max(0, Math.min(maxArmor, Math.ceil(state.armor || 0)));
      if (armorInt !== lastArmor) {
        lastArmor = armorInt;
        const armorRatio = Math.max(0, Math.min(1, (state.armor || 0) / maxArmor));
        armorValueEl.textContent = `${armorInt} / ${maxArmor}`;
        armorFillEl.style.transform = `scaleX(${armorRatio})`;
        armorTrailEl.style.transform = `scaleX(${armorRatio})`;
        armorWrapEl.classList.toggle('is-empty', armorInt <= 0);
      }

      const hpInt = Math.ceil(state.health);
      if (hpInt !== lastHp) {
        lastHp = hpInt;
        const ratio = Math.max(0, Math.min(1, state.health / state.maxHealth));
        hpValueEl.textContent = state.isDead ? 'DOWN' : `${hpInt} / ${state.maxHealth}`;
        hpFillEl.style.transform = `scaleX(${ratio})`;
        hpTrailEl.style.transform = `scaleX(${ratio})`;
        hpFillEl.style.backgroundColor =
          ratio > 0.55 ? '#22c55e' : ratio > 0.25 ? '#f59e0b' : '#ef4444';
      }

      const slot0Key = `${state.slot0Id}:${state.slot0Ammo}:${state.slot0Reserve}:${state.activeSlot === 0}:${state.isReloading}`;
      if (slot0Key !== lastSlot0Key) {
        lastSlot0Key = slot0Key;
        updateSlotElement(
          slot0UI,
          state.slot0Id,
          state.slot0Ammo,
          state.slot0Reserve,
          state.activeSlot === 0,
          state.isReloading
        );
      }

      const slot1Key = `${state.slot1Id}:${state.slot1Ammo}:${state.slot1Reserve}:${state.activeSlot === 1}:${state.isReloading}`;
      if (slot1Key !== lastSlot1Key) {
        lastSlot1Key = slot1Key;
        updateSlotElement(
          slot1UI,
          state.slot1Id,
          state.slot1Ammo,
          state.slot1Reserve,
          state.activeSlot === 1,
          state.isReloading
        );
      }

      if (state.isReloading !== lastReloading) {
        lastReloading = state.isReloading;
        reloadBtn.classList.toggle('is-reloading', state.isReloading);
      }

      const medProgressQ = Math.round(state.medkitProgress * 100);
      const medKey = `${state.medkitCount}:${medProgressQ}`;
      if (medKey !== lastMedkitKey) {
        lastMedkitKey = medKey;
        medkitCountEl.textContent = String(state.medkitCount);
        medkitBtn.classList.toggle('is-empty', state.medkitCount <= 0);
        medkitBtn.classList.toggle('is-channeling', state.medkitProgress > 0);
        const offset = MEDKIT_RING_CIRCUMFERENCE * (1 - state.medkitProgress);
        medkitRingEl.style.strokeDashoffset = offset.toFixed(2);
      }

      const isDead = Boolean(state.isDead);
      const flashActive = !isDead && Boolean(state.flashSpeedActive);
      const flashRem = flashActive ? Math.max(0, state.flashSpeedRemaining || 0) : 0;
      const flashCd = !isDead && !flashActive ? Math.max(0, state.flashSpeedCooldown || 0) : 0;
      const flashDur = Math.max(0.1, state.flashSpeedDuration || 5);
      const flashCdDur = Math.max(0.1, state.flashSpeedCooldownDuration || 30);
      const flashRatio = flashActive
        ? Math.max(0, Math.min(1, flashRem / flashDur))
        : flashCd > 0
          ? Math.max(0, Math.min(1, flashCd / flashCdDur))
          : 0;
      const flashSecs = flashActive
        ? Math.max(1, Math.ceil(flashRem))
        : flashCd > 0
          ? Math.max(1, Math.ceil(flashCd))
          : 0;
      const flashKey = `${isDead ? 1 : 0}:${flashActive ? 1 : 0}:${flashSecs}:${Math.round(flashRatio * 60)}`;
      if (flashKey !== lastFlashKey) {
        lastFlashKey = flashKey;
        const isDisabled = isDead || flashActive || flashCd > 0;
        flashBtn.disabled = isDisabled;
        flashBtn.classList.toggle('is-active', flashActive);
        flashBtn.classList.toggle('is-cooldown', !flashActive && flashCd > 0);
        flashBtn.classList.toggle('is-disabled', isDisabled);
        flashBtn.setAttribute('aria-disabled', String(isDisabled));

        if (flashActive) {
          flashLabelEl.textContent = `${flashSecs}s`;
          speedBoostBadgeEl.textContent = `FLASH SPEED +40% \u00B7 ${flashSecs}s`;
        } else if (flashCd > 0) {
          flashLabelEl.textContent = `${flashSecs}s`;
        } else {
          flashLabelEl.textContent = 'FLASH';
        }

        const ringOffset = MEDKIT_RING_CIRCUMFERENCE * (1 - flashRatio);
        flashRingEl.style.strokeDashoffset = ringOffset.toFixed(2);
        speedBoostVignetteEl.classList.toggle('is-active', flashActive);
        speedBoostBadgeEl.classList.toggle('is-visible', flashActive);
      }

      const canUseScope = !isDead && Boolean(state.canUseScope);
      const canSwitchScope = canUseScope && Boolean(state.canSwitchScope);
      const equippedScope = canUseScope ? state.equippedScope || null : null;
      const isScoped = canUseScope && Boolean(state.isScoped && state.activeScopeId);
      const activeScopeId = isScoped ? state.activeScopeId : null;
      const scopeKey = `${canUseScope ? 1 : 0}:${canSwitchScope ? 1 : 0}:${equippedScope || ''}:${activeScopeId || ''}`;
      if (scopeKey !== lastScopeKey) {
        lastScopeKey = scopeKey;
        scopeBtn.disabled = !canUseScope;
        scopeBtn.classList.toggle('is-disabled', !canUseScope);
        scopeBtn.classList.toggle('is-active', isScoped);
        scopeBtn.classList.toggle('is-2x', equippedScope === '2x');
        scopeBtn.classList.toggle('is-4x', equippedScope === '4x');
        scopeBtn.setAttribute('aria-pressed', String(isScoped));
        scopeBtn.setAttribute('aria-disabled', String(!canUseScope));
        scopeLabelEl.textContent = equippedScope ? equippedScope.toUpperCase() : 'SCOPE';

        scopeSwitchBtn.classList.toggle('is-visible', canSwitchScope);
        if (canSwitchScope) {
          scopeSwitchBtn.textContent = equippedScope === '4x' ? '⇄ 2X' : '⇄ 4X';
        }

        scopeOverlayEl.classList.toggle('is-active', isScoped);
        scopeOverlayEl.classList.toggle('is-2x', activeScopeId === '2x');
        scopeOverlayEl.classList.toggle('is-4x', activeScopeId === '4x');
        if (activeScopeId) {
          scopeOverlayBadgeEl.textContent = `${activeScopeId.toUpperCase()} OPTIC`;
        }

        if (!isScoped) {
          clearLeftFire();
        }
        leftFireBtn.classList.toggle('is-visible', isScoped);
      }

      if (state.grenadeCount !== lastGrenadeCount) {
        lastGrenadeCount = state.grenadeCount;
        grenadeCountEl.textContent = String(state.grenadeCount);
        grenadeBtn.classList.toggle('is-empty', state.grenadeCount <= 0);
      }

      const pickupKey = nearestLoot
        ? `${nearestLoot.label}:${nearestLoot.rarityCss}`
        : '';
      if (pickupKey !== lastPickupKey) {
        lastPickupKey = pickupKey;
        if (nearestLoot) {
          pickupDotEl.style.backgroundColor = nearestLoot.rarityCss;
          pickupBtn.style.borderColor = nearestLoot.rarityCss;
          pickupTextEl.textContent = `Pick up ${nearestLoot.label}`;
          pickupBtn.classList.add('is-visible');
        } else {
          pickupBtn.classList.remove('is-visible');
        }
      }
    },

    showToast(message) {
      window.clearTimeout(toastTimer);
      toastEl.textContent = message;
      toastEl.classList.add('is-visible');
      toastTimer = window.setTimeout(() => {
        toastEl.classList.remove('is-visible');
      }, 3200);
    },

    showNotice(message) {
      if (!noticeEl) {
        noticeEl = document.createElement('div');
        noticeEl.className = 'context-notice';
        container.appendChild(noticeEl);
      }
      noticeEl.textContent = message;
      noticeEl.style.display = 'flex';
    },

    hideNotice() {
      if (noticeEl) {
        noticeEl.style.display = 'none';
      }
    },

    dispose() {
      window.clearTimeout(hintFadeTimer);
      window.clearTimeout(hintRemoveTimer);
      window.clearTimeout(toastTimer);
      window.clearTimeout(hitFlashTimer);
      window.clearTimeout(armorHitTimer);
      window.clearTimeout(hitMarkerTimer);
      for (const id of killFeedTimers) {
        window.clearTimeout(id);
      }
      killFeedTimers.clear();

      window.removeEventListener('contextmenu', preventContextMenu);
      document.removeEventListener('fullscreenchange', updateFullscreenIcon);
      document.removeEventListener('webkitfullscreenchange', updateFullscreenIcon);

      fsBtn.removeEventListener('pointerdown', onFsPointerDown);
      fsBtn.removeEventListener('click', onFsClick);
      pauseBtn.removeEventListener('pointerdown', onPausePointerDown);
      gearBtn.removeEventListener('pointerdown', onGearPointerDown);

      pauseOverlay.removeEventListener('click', onPauseOverlayClick);
      pauseCloseBtn.removeEventListener('click', onPauseResume);
      pauseResumeBtn.removeEventListener('click', onPauseResume);
      pauseSettingsBtn.removeEventListener('click', onPauseSettings);
      pauseLeaveBtn.removeEventListener('click', onPauseLeave);

      settingsOverlay.removeEventListener('click', onSettingsOverlayClick);
      settingsCloseBtn.removeEventListener('click', onSettingsClose);
      resumeBtn.removeEventListener('click', onSettingsClose);
      autoAimSwitch.removeEventListener('click', onAutoAimSwitch);
      autoFireSwitch.removeEventListener('click', onAutoFireSwitch);
      sensSlider.removeEventListener('input', onSensInput);
      invertYSwitch.removeEventListener('click', onInvertYSwitch);
      autoReCenterSwitch.removeEventListener('click', onAutoReCenterSwitch);
      muteSwitch.removeEventListener('click', onMuteSwitch);
      masterSlider.removeEventListener('input', onMasterInput);
      sfxSlider.removeEventListener('input', onSfxInput);
      uiSlider.removeEventListener('input', onUiInput);
      musicMuteSwitch.removeEventListener('click', onMusicMuteSwitch);
      musicSlider.removeEventListener('input', onMusicInput);
      ambienceMuteSwitch.removeEventListener('click', onAmbienceMuteSwitch);
      ambienceSlider.removeEventListener('input', onAmbienceInput);
      for (const btn of soundQButtons) {
        btn.removeEventListener('click', onSoundQClick);
      }
      respawnBotsBtn.removeEventListener('click', onRespawnClick);
      for (const btn of diffButtons) {
        btn.removeEventListener('click', onDiffClick);
      }
      for (const btn of graphicsButtons) {
        btn.removeEventListener('click', onGraphicsClick);
      }
      backMenuBtn.removeEventListener('click', onBackMenuClick);
      playAgainBtn.removeEventListener('click', onPlayAgainClick);
      victoryVideoEl.removeEventListener('loadeddata', onVictoryVideoLoaded);
      victoryVideoEl.removeEventListener('error', onVictoryVideoError);
      resetVictoryVideo();

      aimToggleBtn.removeEventListener('pointerdown', onAimToggleDown);
      autoToggleBtn.removeEventListener('pointerdown', onAutoToggleDown);
      fireBtn.removeEventListener('pointerdown', onFireDown);
      fireBtn.removeEventListener('pointermove', onFireMove);
      fireBtn.removeEventListener('pointerup', onFireUp);
      fireBtn.removeEventListener('pointercancel', onFireUp);
      fireBtn.removeEventListener('lostpointercapture', onFireUp);
      leftFireBtn.removeEventListener('pointerdown', onLeftFireDown);
      leftFireBtn.removeEventListener('pointermove', onLeftFireMove);
      leftFireBtn.removeEventListener('pointerup', onLeftFireUp);
      leftFireBtn.removeEventListener('pointercancel', onLeftFireUp);
      leftFireBtn.removeEventListener('lostpointercapture', onLeftFireUp);
      grenadeBtn.removeEventListener('pointerdown', onGrenadeDown);
      grenadeBtn.removeEventListener('pointermove', onGrenadeMove);
      grenadeBtn.removeEventListener('pointerup', onGrenadeUp);
      grenadeBtn.removeEventListener('pointercancel', onGrenadeUp);
      reloadBtn.removeEventListener('pointerdown', onReloadDown);
      medkitBtn.removeEventListener('pointerdown', onMedkitDown);
      flashBtn.removeEventListener('pointerdown', onFlashDown);
      scopeBtn.removeEventListener('pointerdown', onScopeDown);
      scopeSwitchBtn.removeEventListener('pointerdown', onScopeSwitchDown);
      pickupBtn.removeEventListener('pointerdown', onPickupDown);
      slot0UI.btn.removeEventListener('pointerdown', onSlot0Down);
      slot1UI.btn.removeEventListener('pointerdown', onSlot1Down);
      jumpBtn.removeEventListener('pointerdown', onJumpDown);
      deployBtn.removeEventListener('pointerdown', onDeployDown);

      zoneVignetteEl.remove();
      speedBoostVignetteEl.remove();
      scopeOverlayEl.remove();
      hitFlashEl.remove();
      hitMarkerEl.remove();
      topLeft.remove();
      topCenter.remove();
      topRight.remove();
      bottomLeft.remove();
      bottomCenter.remove();
      bottomRight.remove();
      pauseOverlay.remove();
      settingsOverlay.remove();
      elimOverlay.remove();
      if (noticeEl) noticeEl.remove();
    },
  };
}
