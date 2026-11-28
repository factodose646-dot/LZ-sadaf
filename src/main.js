import * as THREE from 'three';
import './index.css';
import { getGraphicsConfig } from './data/graphicsConfig.js';
import { createRenderer } from './core/Renderer.js';
import { CameraController } from './core/CameraController.js';
import { VirtualJoystick } from './core/VirtualJoystick.js';
import { InputManager } from './core/InputManager.js';
import { GameLoop } from './core/GameLoop.js';
import { SettingsManager } from './core/Settings.js';
import { DEFAULT_MAP_ID, getMapById } from './data/maps.js';
import { PlayerProfileManager } from './core/PlayerProfile.js';
import { createSceneManager } from './world/SceneManager.js';
import { createWorldManager } from './world/WorldManager.js';
import { createMainMenu } from './ui/MainMenu.js';
import { createIntroVideoOverlay } from './ui/IntroVideo.js';
import { createLoadingScreen } from './ui/LoadingScreen.js';
import { preloadBotModel } from './entities/BotGlbModel.js';
import { disposePlaneModelCache, preloadPlaneModel } from './entities/Plane.js';
import { createFloatingDamageSystem, createHitDirectionIndicator } from './systems/HitFeedback.js';
import { createHud } from './utils/hud.js';
import { createMinimap } from './utils/minimap.js';
import { gameEvents, GAME_EVENTS } from './core/EventBus.js';
import { AudioManager } from './audio/AudioManager.js';

/**
 * Last Zone — Phase 8 Entry Point
 * Main Menu Lobby + Camera Styles + Combat Effects + HUD & Controls Polish
 */
function init() {
  const viewportEl = document.getElementById('viewport');
  const hudEl = document.getElementById('hud-layer');

  if (!viewportEl || !hudEl) {
    throw new Error('Missing #viewport or #hud-layer root elements');
  }

  const appEl = document.getElementById('app') || document.documentElement;
  const introVideo = createIntroVideoOverlay(appEl);
  const loadingScreen = createLoadingScreen(appEl);
  loadingScreen.setProgress(0.12, 'Loading player profile');

  const settingsManager = new SettingsManager();
  const profileManager = new PlayerProfileManager();

  let viewW = Math.max(1, viewportEl.clientWidth || window.innerWidth);
  let viewH = Math.max(1, viewportEl.clientHeight || window.innerHeight);

  // 1. Behind-only 3D over-the-shoulder camera controller
  const cameraController = new CameraController({
    followSpeed: 11.5,
  });

  let mainMenu = null;

  // 2. WebGL renderer with resize & mobile rotation support (tile-friendly hardware MSAA on non-software GPUs)
  const rendererCtx = createRenderer(
    viewportEl,
    (w, h, aspect) => {
      viewW = w;
      viewH = h;
      cameraController.setAspect(aspect);
      mainMenu?.setAspect(aspect);
    },
    { antialias: true }
  );

  loadingScreen.setProgress(0.32, 'Initializing renderer');

  const audioManager = new AudioManager(gameEvents);
  audioManager.applySettings(settingsManager.get());
  audioManager.setMenuMode(true);
  loadingScreen.setProgress(0.56, 'Preparing audio engine');

  let sceneManager = null;
  let world = null;
  let loop = null;
  let isPaused = false;
  let resultRecorded = false;
  let matchElapsedTime = 0;
  let appliedSettingsGraphics = settingsManager.get().graphics;
  let minimapFrameCounter = 0;

  let prevDropState = 'in_plane';
  const moveInput = { x: 0, z: 0 };

  const audioContinuousState = {
    plane: null,
    zone: null,
    collision: null,
    dropState: 'in_plane',
    airSpeed: 26,
    altitude: 120,
    health: 100,
    isDead: false,
    playerX: 0,
    playerZ: 0,
    isFinalZone: false,
  };
  const minimapState = {
    plane: null,
    player: null,
    bots: [],
    zone: null,
  };
  const hudSnapshot = {
    dropState: 'in_plane',
    altitude: 120,
    airSpeed: 26,
    landingPoiName: 'Island Wilds',
    landingPoiColor: '#a3e635',
    health: 100,
    maxHealth: 100,
    armor: 0,
    maxArmor: 100,
    isDead: false,
    activeSlot: 0,
    isReloading: false,
    medkitCount: 1,
    medkitProgress: 0,
    grenadeCount: 2,
    isAimingGrenade: false,
    activeWeaponName: 'Pistol',
    activeAmmoTypeLabel: '9mm',
    isScoped: false,
    equippedScope: null,
    activeScopeId: null,
    hasScope2x: false,
    hasScope4x: false,
    canUseScope: false,
    canSwitchScope: false,
    weaponSupportsScope: false,
    slot0Id: 'pistol',
    slot0Ammo: 12,
    slot0Reserve: 36,
    slot1Id: null,
    slot1Ammo: 0,
    slot1Reserve: 0,
    flashSpeedActive: false,
    flashSpeedRemaining: 0,
    flashSpeedCooldown: 0,
    flashSpeedDuration: 5,
    flashSpeedCooldownDuration: 30,
  };

  // 3. HUD, Floating Damage Numbers, Main Menu, Minimap & Input
  const floatingDamage = createFloatingDamageSystem(hudEl);
  const hitDirectionIndicator = createHitDirectionIndicator(hudEl);

  function disposeMatch() {
    floatingDamage.clear();
    hitDirectionIndicator.clear();
    if (world) {
      world.dispose();
      world = null;
    }
    if (sceneManager) {
      sceneManager.dispose();
      sceneManager = null;
    }
    minimapState.plane = null;
    minimapState.player = null;
    minimapState.bots = [];
    minimapState.zone = null;
  }

  let lookPointerId = null;
  let lastLookX = 0;
  let lastLookY = 0;

  const canUseFreeLook = () =>
    !isPaused &&
    !introVideo.isActive() &&
    !mainMenu?.isVisible() &&
    Boolean(world);

  const resetViewportLook = () => {
    if (lookPointerId !== null) {
      try {
        if (viewportEl.hasPointerCapture(lookPointerId)) {
          viewportEl.releasePointerCapture(lookPointerId);
        }
      } catch {
        // Ignore if pointer already detached
      }
      lookPointerId = null;
    }
    cameraController.setLookDragging('viewport', false);
  };

  function returnToMenu() {
    matchLoadToken += 1;
    activeMatchReadyPromise = null;
    isStartingMatch = false;
    isWorldHeldForIntro = false;
    introVideo.cancel();
    hud.hideNotice();
    isPaused = false;
    prevDropState = 'in_plane';
    resetViewportLook();
    cameraController.setLookDragging('fire', false);
    cameraController.setMapConfig(getMapById(DEFAULT_MAP_ID));
    audioManager.setIntroActive(false);
    audioManager.setMenuMode(true);
    audioManager.setMatchPaused(false);
    disposeMatch();
    disposePlaneModelCache();
    const selectedMap = profileManager.getSelectedMap();
    hud.closeAllModals();
    hud.resetForNewMatch(selectedMap.totalPlayers, selectedMap);
    hud.setMenuMode(true);
    mainMenu?.show();
  }

  const hud = createHud(hudEl, appEl, {
    onJump() {
      if (!isPaused) world?.jumpPlayer();
    },
    onDeploy() {
      if (!isPaused) world?.deployParachute();
    },
    onFireChange(firing) {
      if (!isPaused) world?.playerController.setFiring(firing);
    },
    onReload() {
      if (!isPaused) world?.playerController.startReload();
    },
    onMedkit() {
      if (!isPaused) world?.playerController.startMedkit();
    },
    onFlashSpeed() {
      if (!isPaused && world?.playerController?.activateFlashSpeed()) {
        gameEvents.emit(GAME_EVENTS.UI_TAP);
      }
    },
    onToggleScope() {
      if (!isPaused && world?.playerController) {
        world.playerController.toggleScope();
        gameEvents.emit(GAME_EVENTS.UI_TAP);
      }
    },
    onCycleScope() {
      if (!isPaused && world?.playerController) {
        const nextScope = world.playerController.cycleScope();
        if (nextScope) {
          gameEvents.emit(GAME_EVENTS.UI_TAP);
        }
      }
    },
    onGrenadeAim(active, dx, dz) {
      if (!isPaused) world?.playerController.setGrenadeAim(active, dx, dz);
    },
    onGrenadeRelease() {
      if (!isPaused) world?.playerController.releaseGrenade();
    },
    onSelectSlot(slotIndex) {
      if (!isPaused) world?.playerController.switchWeapon(slotIndex);
    },
    onPickup() {
      if (isPaused || !world) return;
      const before = world.getNearestPickup();
      const picked = world.pickupNearest();
      if (!picked && before) {
        if (before.kind === 'armor') {
          hud.showToast('Armor already full (100/100)');
        } else if (before.kind === 'scope') {
          hud.showToast(`Already carrying ${before.label}`);
        }
      }
    },
    onToggleAutoAim() {
      const current = settingsManager.get();
      settingsManager.set('autoAim', !current.autoAim);
    },
    onToggleAutoFire() {
      const current = settingsManager.get();
      if (current.autoAim) {
        settingsManager.set('autoFire', !current.autoFire);
      }
    },
    onSettingChange(key, value) {
      settingsManager.set(/** @type {any} */ (key), value);
    },
    onPauseChange(paused) {
      isPaused = paused;
      audioManager.setMatchPaused(paused);
      if (paused) {
        resetViewportLook();
        cameraController.setLookDragging('fire', false);
        if (world) {
          world.playerController.setFiring(false);
          world.playerController.setGrenadeAim(false);
        }
      }
    },
    onLookDelta(dx, dy) {
      if (canUseFreeLook()) {
        cameraController.applyLookDelta(dx, dy);
      }
    },
    onFireLookState(active) {
      cameraController.setLookDragging('fire', Boolean(active && canUseFreeLook()));
    },
    onRespawnBots() {
      world?.respawnBotsDebug();
    },
    onPlayAgain() {
      const replayMapId = world?.mapConfig?.id || profileManager.getSelectedMap().id;
      startMatch({ holdBehindIntro: false, mapId: replayMapId });
    },
    onBackToMenu() {
      returnToMenu();
    },
    onLeaveMatch() {
      returnToMenu();
    },
  });

  let isDisposed = false;
  let menuBootFinished = false;
  let isStartingMatch = false;
  let isWorldHeldForIntro = false;
  let matchLoadToken = 0;
  /** @type {Promise<boolean> | null} */
  let activeMatchReadyPromise = null;

  const minimap = createMinimap(hud.zones.minimapSlot);
  const joystick = new VirtualJoystick(hud.zones.bottomLeft);
  const input = new InputManager(joystick);

  function mountMatchWorld({ holdBehindIntro = false, mapConfig }) {
    isWorldHeldForIntro = Boolean(holdBehindIntro);
    mainMenu?.hide();
    hud.setMenuMode(isWorldHeldForIntro);
    audioManager.setIntroActive(isWorldHeldForIntro);
    audioManager.setMenuMode(false);
    audioManager.setMatchPaused(isWorldHeldForIntro);
    disposeMatch();

    isPaused = false;
    prevDropState = 'in_plane';
    resultRecorded = false;
    matchElapsedTime = 0;

    hudSnapshot.altitude = mapConfig.plane.altitude;
    hudSnapshot.airSpeed = mapConfig.plane.speed;
    hudSnapshot.landingPoiName = mapConfig.name;
    hudSnapshot.landingPoiColor = mapConfig.pois?.[0]?.color || '#a3e635';

    if (!isWorldHeldForIntro) {
      hud.resetForNewMatch(mapConfig.totalPlayers, mapConfig);
    }

    const currentSettings = settingsManager.get();
    const prof = profileManager.get();
    const palette = {
      teamColor: 0x2563eb,
      accentColor: 0x38bdf8,
      css: '#38bdf8',
    };

    sceneManager = createSceneManager(
      rendererCtx.renderer,
      rendererCtx.isSoftwareGl,
      rendererCtx.isMobileDevice
    );
    sceneManager.applyMapEnvironment(mapConfig);
    rendererCtx.applyGraphicsPreset(currentSettings.graphics);
    sceneManager.applyGraphicsPreset(currentSettings.graphics);

    world = createWorldManager(sceneManager.scene, cameraController.camera, {
      initialSettings: currentSettings,
      playerProfile: {
        name: prof.name,
        palette,
      },
      mapConfig,
      onExplosion(trauma) {
        cameraController.addShake(trauma);
      },
      onDamageTaken(amount, isZoneDamage, sourceX, sourceZ, armorAbsorbed = 0, healthDamage = amount) {
        if (!isZoneDamage) {
          hud.triggerDamageFlash({ armorAbsorbed, healthDamage });
          cameraController.addShake(Math.min(0.42, 0.14 + amount * 0.006));
          const px = world?.playerController?.position?.x ?? 0;
          const pz = world?.playerController?.position?.z ?? 0;
          hitDirectionIndicator.spawn(sourceX, sourceZ, px, pz);
        }
      },
      onDamageDealt(x, y, z, amount, isHighDamage) {
        floatingDamage.spawn(x, y, z, amount, isHighDamage);
        hud.triggerHitMarker(isHighDamage);
      },
      onKillEvent(event) {
        hud.pushKillFeed(event);
      },
      onPlayerEliminated(summary) {
        if (!resultRecorded) {
          resultRecorded = true;
          profileManager.recordMatchResult({
            won: false,
            kills: summary.kills,
            placement: summary.placement,
          });
        }
        hud.showEliminatedScreen(summary);
      },
      onMatchWon(summary) {
        if (!resultRecorded) {
          resultRecorded = true;
          profileManager.recordMatchResult({
            won: summary.isPlayerWinner,
            kills: summary.kills,
            placement: summary.placement,
          });
        }
        hud.showWinnerScreen(summary);
      },
    });

    minimapState.plane = world.plane;
    minimapState.player = world.playerController;
    minimapState.bots = world.botManager.bots;
    minimapState.zone = world.zone;
    minimap.setMap(mapConfig);

    const gfxFar = getGraphicsConfig(currentSettings.graphics).cameraFar;
    const mapFar = mapConfig.environment?.cameraFar || 520;
    cameraController.setFar(Math.min(gfxFar, mapFar));
    cameraController.setMapConfig(mapConfig);
    cameraController.applyLookSettings(currentSettings);
    cameraController.setCollision(world.collision);
    cameraController.setBuildings(world.buildings);
    cameraController.setDropState('in_plane');
    cameraController.setFollowYaw(world.plane.heading, true);

    const initialTarget = world.getCameraTarget();
    cameraController.snapToTarget(initialTarget);
    world.updateCameraVisibility(cameraController.camera);
    sceneManager.updateTarget(initialTarget, 0, {
      isGrounded: false,
      yaw: cameraController.getCameraYaw(),
      cameraPosition: cameraController.camera.position,
    });
    world.syncSceneFog(
      sceneManager.scene.fog.near,
      sceneManager.scene.fog.far,
      sceneManager.horizonColor
    );

    if (!rendererCtx.isSoftwareGl) {
      rendererCtx.renderer.compile(sceneManager.scene, cameraController.camera);
    }
    rendererCtx.render(sceneManager.scene, cameraController.camera);

    hud.syncSettings(currentSettings);
  }

  async function startMatch({ holdBehindIntro = false, mapId = null } = {}) {
    const token = ++matchLoadToken;
    const resolvedMap = getMapById(mapId || profileManager.getSelectedMap().id || DEFAULT_MAP_ID);

    if (!holdBehindIntro) {
      mainMenu?.hide();
      hud.closeAllModals();
      hud.showNotice(`Loading ${resolvedMap.name}...`);
      await new Promise((r) => window.requestAnimationFrame(() => r()));
      if (isDisposed || token !== matchLoadToken) {
        hud.hideNotice();
        return false;
      }
    }

    try {
      // Load match-only bot & deployment aircraft GLB models inside match startup (never during lobby boot)
      await Promise.all([preloadBotModel(), preloadPlaneModel()]);
      if (isDisposed || token !== matchLoadToken) {
        hud.hideNotice();
        return false;
      }

      hud.hideNotice();
      mountMatchWorld({ holdBehindIntro, mapConfig: resolvedMap });
      return true;
    } catch (err) {
      hud.hideNotice();
      if (!isDisposed && token === matchLoadToken) {
        console.error('Failed to load match world:', err);
        hud.showToast(`Failed to load ${resolvedMap.name}. Returning to lobby.`);
        if (!holdBehindIntro) {
          returnToMenu();
        }
      }
      return false;
    }
  }

  function releaseIntroHold() {
    if (isDisposed) return;
    if (!world || !sceneManager) {
      console.error('[Match] Cannot enter gameplay: world failed to initialize.');
      hud.showToast('Failed to initialize match. Returning to lobby.');
      returnToMenu();
      return;
    }
    const activeMap = world.mapConfig || profileManager.getSelectedMap();
    isWorldHeldForIntro = false;
    hud.resetForNewMatch(activeMap.totalPlayers, activeMap);
    hud.setMenuMode(false);
    audioManager.setIntroActive(false);
    audioManager.setMatchPaused(false);
    rendererCtx.render(sceneManager.scene, cameraController.camera);
  }

  const unsubSettings = settingsManager.subscribe((next) => {
    if (next.graphics !== appliedSettingsGraphics) {
      appliedSettingsGraphics = next.graphics;
      rendererCtx.applyGraphicsPreset(next.graphics);
      sceneManager?.applyGraphicsPreset(next.graphics);
      mainMenu?.setGraphicsPreset(next.graphics);
      const gfxFar = getGraphicsConfig(next.graphics).cameraFar;
      const mapFar = world?.mapConfig?.environment?.cameraFar || 520;
      cameraController.setFar(Math.min(gfxFar, mapFar));
      loop?.resetFps();
    }
    cameraController.applyLookSettings(next);
    world?.setSettings(next);
    audioManager.applySettings(next);
    hud.syncSettings(next);
  });

  // Unlock WebAudio on first user gesture (mobile Safari/Chrome policy) & pause on hidden tab
  const onFirstGesture = () => {
    audioManager.unlockFromGesture();
  };
  const onVisibilityChange = () => {
    audioManager.setTabHidden(document.hidden);
  };
  const onPageHide = () => {
    audioManager.setTabHidden(true);
  };
  const onPageShow = () => {
    audioManager.setTabHidden(document.hidden);
  };
  window.addEventListener('pointerdown', onFirstGesture, { passive: true });
  window.addEventListener('touchstart', onFirstGesture, { passive: true });
  window.addEventListener('keydown', onFirstGesture, { passive: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);

  // Preload the lightweight Military Male GLB on the Loading Screen before Player construction
  const bootSettings = settingsManager.get();
  rendererCtx.applyGraphicsPreset(bootSettings.graphics);
  cameraController.setFar(getGraphicsConfig(bootSettings.graphics).cameraFar);
  cameraController.applyLookSettings(bootSettings);
  hud.setMenuMode(true);
  hud.syncSettings(bootSettings);

  const fontsReadyPromise =
    document.fonts && typeof document.fonts.ready?.then === 'function'
      ? document.fonts.ready.catch(() => {})
      : Promise.resolve();

  function startMatchFromPlay() {
    if (isDisposed || isStartingMatch || introVideo.isActive()) return;
    isStartingMatch = true;
    const selectedMap = profileManager.getSelectedMap();
    activeMatchReadyPromise = null;

    mainMenu?.hide();
    hud.setMenuMode(true);
    audioManager.setMenuMode(false);
    audioManager.setIntroActive(true);

    const currentSettings = settingsManager.get();
    const started = introVideo.play({
      muted: Boolean(currentSettings.muted),
      volume: currentSettings.masterVolume,
      // Build match inside visible loading screen before video starts
      prepare() {
        if (isDisposed) return Promise.resolve(false);
        if (!world && !activeMatchReadyPromise) {
          activeMatchReadyPromise = startMatch({
            holdBehindIntro: true,
            mapId: selectedMap.id,
          });
        }
        return activeMatchReadyPromise || Promise.resolve(true);
      },
      waitForReady() {
        return activeMatchReadyPromise || Promise.resolve(true);
      },
      onReadyForMatch() {
        if (!isDisposed) {
          releaseIntroHold();
        }
      },
      onFallback(reason) {
        if (!isDisposed) {
          console.error('[Match] Intro video fallback:', reason);
          hud.showToast('Intro video unavailable — entering match');
        }
      },
      onPrepareFailed(err) {
        if (!isDisposed) {
          console.error('[Match] Prepare failed:', err);
          hud.showToast(`Failed to prepare ${selectedMap.name}. Returning to lobby.`);
          returnToMenu();
        }
      },
      onComplete() {
        isStartingMatch = false;
        activeMatchReadyPromise = null;
      },
    });

    if (!started) {
      console.error('[Match] Failed to initiate intro video overlay');
      hud.showToast('Could not start match transition. Returning to lobby.');
      returnToMenu();
    }
  }

  // Boot lightweight lobby immediately without preloading match-only GLB assets
  loadingScreen.setProgress(0.76, 'Preparing lobby');
  mainMenu = createMainMenu(appEl, {
    profileManager,
    onPlay() {
      startMatchFromPlay();
    },
    onOpenSettings() {
      hud.openSettings();
    },
    onToggleFullscreen() {
      hud.toggleFullscreen();
    },
    isFullscreen() {
      return hud.isFullscreen();
    },
  });
  mainMenu.setGraphicsPreset(bootSettings.graphics);
  mainMenu.setAspect(viewW / viewH);
  mainMenu.show();

  Promise.all([mainMenu.whenReady(), fontsReadyPromise]).then(() => {
    if (isDisposed || !mainMenu) return;
    loadingScreen.setProgress(0.95, 'Entering lobby');
    requestAnimationFrame(() => {
      if (isDisposed || !mainMenu) return;
      mainMenu.render(rendererCtx);
      loadingScreen.complete(() => {
        menuBootFinished = true;
      });
    });
  });

  // Multi-touch empty-screen free-look drag (plane, freefall, parachute, ground)
  const onViewportPointerDown = (e) => {
    if (lookPointerId !== null) return;
    if (!canUseFreeLook()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
    e.preventDefault();
    lookPointerId = e.pointerId;
    lastLookX = e.clientX;
    lastLookY = e.clientY;
    try {
      viewportEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer
    }
    cameraController.setLookDragging('viewport', true);
  };

  const onViewportPointerMove = (e) => {
    if (e.pointerId !== lookPointerId) return;
    if (!canUseFreeLook()) {
      resetViewportLook();
      return;
    }
    if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
    e.preventDefault();
    const dx = e.clientX - lastLookX;
    const dy = e.clientY - lastLookY;
    lastLookX = e.clientX;
    lastLookY = e.clientY;
    cameraController.applyLookDelta(dx, dy);
  };

  const onViewportPointerUp = (e) => {
    if (e.pointerId !== lookPointerId) return;
    resetViewportLook();
  };

  viewportEl.addEventListener('pointerdown', onViewportPointerDown);
  viewportEl.addEventListener('pointermove', onViewportPointerMove);
  viewportEl.addEventListener('pointerup', onViewportPointerUp);
  viewportEl.addEventListener('pointercancel', onViewportPointerUp);

  // Desktop keyboard shortcuts:
  // Esc: Pause / Close Settings, Space: Jump / Deploy / Fire, R reload, 1/2 slots, E/F pickup, Q/H medkit, G grenade, K hit
  const onKeyDown = (event) => {
    if (event.repeat) return;
    if (loadingScreen.isVisible() || introVideo.isActive()) return;
    if (event.code === 'Escape') {
      if (mainMenu?.isVisible()) {
        if (hud.isSettingsOpen()) {
          hud.closeSettings();
        } else if (mainMenu.hasOpenSubModal()) {
          mainMenu.closeSubModals();
        }
      } else if (world && !world.playerController.isDead) {
        hud.togglePause();
      }
      return;
    }
    if (mainMenu?.isVisible() || isPaused || !world) return;

    if (event.code === 'Space') {
      const state = world.playerController.dropState;
      if (state === 'in_plane') {
        world.jumpPlayer();
      } else if (state === 'freefall') {
        world.deployParachute();
      } else {
        world.playerController.setFiring(true);
      }
    } else if (event.code === 'KeyR') {
      world.playerController.startReload();
    } else if (event.code === 'Digit1') {
      world.playerController.switchWeapon(0);
    } else if (event.code === 'Digit2') {
      world.playerController.switchWeapon(1);
    } else if (event.code === 'KeyE' || event.code === 'KeyF') {
      const before = world.getNearestPickup();
      const picked = world.pickupNearest();
      if (!picked && before) {
        if (before.kind === 'armor') {
          hud.showToast('Armor already full (100/100)');
        } else if (before.kind === 'scope') {
          hud.showToast(`Already carrying ${before.label}`);
        }
      }
    } else if (event.code === 'KeyQ' || event.code === 'KeyH') {
      world.playerController.startMedkit();
    } else if (event.code === 'KeyG') {
      world.playerController.setGrenadeAim(true, 0, 0);
    } else if (event.code === 'KeyV') {
      if (world.playerController.toggleScope() || world.playerController.getCompatibleOwnedScopes().length > 0) {
        gameEvents.emit(GAME_EVENTS.UI_TAP);
      }
    } else if (event.code === 'KeyB') {
      if (world.playerController.cycleScope()) {
        gameEvents.emit(GAME_EVENTS.UI_TAP);
      }
    } else if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      if (world.playerController.activateFlashSpeed()) {
        gameEvents.emit(GAME_EVENTS.UI_TAP);
      }
    }
  };
  const onKeyUp = (event) => {
    if (!world) return;
    if (event.code === 'Space') {
      world.playerController.setFiring(false);
    } else if (event.code === 'KeyG') {
      world.playerController.releaseGrenade();
    }
  };
  const onWindowBlur = () => {
    resetViewportLook();
    cameraController.setLookDragging('fire', false);
    if (!world) return;
    world.playerController.setFiring(false);
    world.playerController.setGrenadeAim(false);
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);

  // 4. Fixed-timestep simulation update(dt), once-per-frame UI/HUD sync, and render()
  loop = new GameLoop({
    renderer: rendererCtx.renderer,
    isSoftwareGl: rendererCtx.isSoftwareGl,
    onUpdate(dt) {
      if (loadingScreen.isVisible()) {
        loadingScreen.update(dt);
      }

      if (!mainMenu || mainMenu.isVisible()) {
        mainMenu?.update(dt);
        if (menuBootFinished) {
          audioManager.updateMenuAudio(dt);
        }
        return;
      }

      if (!world || !sceneManager || isWorldHeldForIntro) {
        return;
      }

      if (!isPaused) {
        matchElapsedTime += dt;
        const pc = world.playerController;
        const camYaw = cameraController.getCameraYaw();
        input.getMovement(moveInput, camYaw);

        pc.setCameraAim(true, camYaw);
        world.update(dt, moveInput);

        const dropState = pc.dropState;
        if (prevDropState !== 'grounded' && dropState === 'grounded') {
          resetViewportLook();
        }
        prevDropState = dropState;

        cameraController.setDropState(dropState);
        cameraController.setScopeZoom(pc.getActiveScopeId());
        cameraController.setFollowYaw(pc.yaw, true);

        const isMoving =
          moveInput.x * moveInput.x + moveInput.z * moveInput.z > 0.02 ||
          pc.velX * pc.velX + pc.velZ * pc.velZ > 0.12;

        const camTarget = world.getCameraTarget();
        cameraController.update(dt, camTarget, isMoving);
        world.syncPlayerCameraView(
          cameraController.camera,
          cameraController.shouldHidePlayerBody()
        );
        world.updateCameraVisibility(cameraController.camera);
        sceneManager.updateTarget(camTarget, matchElapsedTime, {
          isGrounded: dropState === 'grounded',
          yaw: cameraController.getCameraYaw(),
          cameraPosition: cameraController.camera.position,
        });
        world.syncSceneFog(
          sceneManager.scene.fog.near,
          sceneManager.scene.fog.far,
          sceneManager.horizonColor
        );
      } else {
        const camTarget = world.getCameraTarget();
        const pcPaused = world.playerController;
        cameraController.setDropState(pcPaused.dropState);
        cameraController.setScopeZoom(pcPaused.getActiveScopeId());
        cameraController.setFollowYaw(pcPaused.yaw, true);
        cameraController.update(dt, camTarget);
        world.syncPlayerCameraView(
          cameraController.camera,
          cameraController.shouldHidePlayerBody()
        );
        world.updateCameraVisibility(cameraController.camera);
        sceneManager.updateTarget(camTarget, matchElapsedTime, {
          isGrounded: pcPaused.dropState === 'grounded',
          yaw: cameraController.getCameraYaw(),
          cameraPosition: cameraController.camera.position,
        });
        world.syncSceneFog(
          sceneManager.scene.fog.near,
          sceneManager.scene.fog.far,
          sceneManager.horizonColor
        );
      }

      const pcAudio = world.playerController;
      audioContinuousState.plane = world.plane;
      audioContinuousState.zone = world.zone;
      audioContinuousState.collision = world.collision;
      audioContinuousState.dropState = pcAudio.dropState;
      audioContinuousState.airSpeed = pcAudio.airSpeed;
      audioContinuousState.altitude = Math.max(0, pcAudio.position.y);
      audioContinuousState.health = pcAudio.health;
      audioContinuousState.isDead = pcAudio.isDead;
      audioContinuousState.playerX = pcAudio.position.x;
      audioContinuousState.playerZ = pcAudio.position.z;
      audioContinuousState.isFinalZone = Boolean(
        world.zone?.isActive && (world.zone.isFinal || world.zone.stageNumber >= 5)
      );
      audioManager.updateContinuous(audioContinuousState, dt);
    },
    onPostUpdate(frameDt) {
      if (
        !mainMenu ||
        mainMenu.isVisible() ||
        !world ||
        !sceneManager ||
        isWorldHeldForIntro ||
        hud.isVictoryVideoActive()
      ) {
        return;
      }

      const activeGraphics = settingsManager.get().graphics;
      floatingDamage.update(isPaused ? 0 : frameDt, cameraController.camera, viewW, viewH);
      hitDirectionIndicator.update(
        isPaused ? 0 : frameDt,
        cameraController.camera,
        cameraController.getCameraYaw(),
        world.playerController,
        viewW,
        viewH
      );

      audioManager.syncListener(cameraController.camera);

      world.playerController.getHudSnapshot(hudSnapshot);
      hud.updateMatchHud(
        world.getAliveCount(),
        world.getPlayerKills(),
        world.getMatchTime()
      );
      hud.updateZoneHud(world.zone, world.playerController.isDead, isPaused ? 0 : frameDt);
      hud.updatePlayerHud(
        hudSnapshot,
        world.getNearestPickup(),
        world.canJump()
      );

      minimapFrameCounter += 1;
      if (activeGraphics !== 'low' || (minimapFrameCounter & 1) === 0) {
        minimap.update(minimapState);
      }
    },
    onRender() {
      if (mainMenu?.isVisible()) {
        mainMenu.render(rendererCtx);
      } else if (sceneManager && !isWorldHeldForIntro && !hud.isVictoryVideoActive()) {
        rendererCtx.render(sceneManager.scene, cameraController.camera);
      }
    },
    onFps(fps) {
      hud.setFps(fps);
      if (
        !mainMenu?.isVisible() &&
        sceneManager &&
        !isWorldHeldForIntro &&
        !hud.isVictoryVideoActive()
      ) {
        rendererCtx.adaptResolution(fps);
      }
    },
  });

  rendererCtx.onContextEvents(
    () => {
      loop.stop();
      hud.showNotice('Graphics context paused. Restoring...');
    },
    () => {
      hud.hideNotice();
      loop.start();
    }
  );

  loop.start();

  // Clean teardown on page unload
  window.addEventListener('beforeunload', () => {
    isDisposed = true;
    loop.stop();
    unsubSettings();
    window.removeEventListener('pointerdown', onFirstGesture);
    window.removeEventListener('touchstart', onFirstGesture);
    window.removeEventListener('keydown', onFirstGesture);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    viewportEl.removeEventListener('pointerdown', onViewportPointerDown);
    viewportEl.removeEventListener('pointermove', onViewportPointerMove);
    viewportEl.removeEventListener('pointerup', onViewportPointerUp);
    viewportEl.removeEventListener('pointercancel', onViewportPointerUp);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    input.dispose();
    joystick.dispose();
    minimap.dispose();
    loadingScreen.dispose();
    introVideo.dispose();
    mainMenu?.dispose();
    floatingDamage.dispose();
    hitDirectionIndicator.dispose();
    hud.dispose();
    disposeMatch();
    audioManager.dispose();
    rendererCtx.dispose();
  });
}

init();
