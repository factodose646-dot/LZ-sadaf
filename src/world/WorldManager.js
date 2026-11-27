import * as THREE from 'three';
import { getGraphicsConfig } from '../data/graphicsConfig.js';
import { AUTO_AIM_RANGE } from '../data/weapons.js';
import { gameEvents, GAME_EVENTS } from '../core/EventBus.js';
import { clamp } from '../utils/math.js';
import { setActiveToonSteps } from '../utils/TextureFactory.js';
import { MatchStateMachine } from '../core/MatchState.js';
import { DEFAULT_MAP_ID, getMapById } from '../data/maps.js';
import { MAP_CONFIG } from './mapData.js';
import { createIslandTerrain } from './terrain.js';
import { createWaterPlane } from './water.js';
import { CollisionSystem } from './collision.js';
import { createBuildings } from './buildings.js';
import { createNature } from './nature.js';
import { createTallGrass } from './grass.js';
import { createProps } from './props.js';
import { createLootManager } from './Loot.js';
import { createZoneSystem } from '../systems/ZoneSystem.js';
import { createParticleSystem } from '../systems/ParticleSystem.js';
import { Player } from '../entities/Player.js';
import { createCargoPlane } from '../entities/Plane.js';
import { createSharedParachuteAssets } from '../entities/Parachute.js';
import { createBotDropManager } from '../entities/BotDropManager.js';

/**
 * Phase 8 Island World Manager:
 * Combines the 400x400 procedural island, ocean water, 6 POIs with buildings,
 * instanced nature/props, collision & LOS checks, ground loot, WWII cargo plane,
 * 19 combat-capable AI bots, Player with Auto Aim/Auto Fire + customizable profile,
 * pooled ParticleSystem, MatchStateMachine, and 6-stage Battle Royale Safe Zone.
 *
 * @param {THREE.Scene} scene
 * @param {THREE.Camera} camera
 * @param {object} [options]
 * @param {(trauma: number) => void} [options.onExplosion]
 * @param {(amount: number, isZoneDamage: boolean, sourceX?: number | null, sourceZ?: number | null) => void} [options.onDamageTaken]
 * @param {(x: number, y: number, z: number, amount: number, isHighDamage: boolean) => void} [options.onDamageDealt]
 * @param {(event: { killerName: string, killerColor: string, victimName: string, victimColor: string, weaponName: string, isZone: boolean, isPlayerInvolved: boolean }) => void} [options.onKillEvent]
 * @param {(summary: { placement: number, total: number, kills: number, killedBy: string, killedWith: string, matchTime: number }) => void} [options.onPlayerEliminated]
 * @param {(summary: { isPlayerWinner: boolean, winnerName: string, winnerColor: string, placement: number, total: number, kills: number, matchTime: number }) => void} [options.onMatchWon]
 * @param {{ autoAim: boolean, autoFire: boolean, botStateDebug: boolean, difficulty: string, graphics?: string }} [options.initialSettings]
 * @param {{ name: string, palette: { teamColor: number, accentColor: number, css: string } }} [options.playerProfile]
 * @param {object | null} [options.mapConfig]
 */
export function createWorldManager(
  scene,
  camera,
  {
    onExplosion = null,
    onDamageTaken = null,
    onDamageDealt = null,
    onKillEvent = null,
    onPlayerEliminated = null,
    onMatchWon = null,
    initialSettings = null,
    playerProfile = null,
    mapConfig = null,
  } = {}
) {
  const activeMap = mapConfig || getMapById(DEFAULT_MAP_ID);

  const settingsState = initialSettings
    ? { ...initialSettings }
    : {
        autoAim: true,
        autoFire: false,
        botStateDebug: false,
        difficulty: 'normal',
        graphics: 'medium',
      };

  // 1. Terrain, water, and collision system (Island Wilds)
  const collision = new CollisionSystem();
  collision.configure({
    minX: activeMap.bounds.minX,
    maxX: activeMap.bounds.maxX,
    minZ: activeMap.bounds.minZ,
    maxZ: activeMap.bounds.maxZ,
    minWalkableHeight: activeMap.minWalkableHeight,
    hasWater: activeMap.hasWater,
    mapType: activeMap.type,
  });

  const terrain = createIslandTerrain();
  scene.add(terrain.mesh);

  const water = createWaterPlane();
  scene.add(water.mesh);

  const buildings = createBuildings(scene, collision);
  const nature = createNature(scene, collision);
  terrain.applyTreeDarkening(nature.treePlacements);
  const props = createProps(scene, collision);
  const grass = createTallGrass(scene, collision);

  const loot = createLootManager(scene, collision, activeMap);
  const particles = createParticleSystem(scene);

  const resolvedPlayerName = playerProfile?.name || 'Player';
  const resolvedPalette = playerProfile?.palette || {
    teamColor: 0x2563eb,
    accentColor: 0x38bdf8,
    css: '#38bdf8',
  };

  // 2. Match state, seeded flight, Safe Zone, shared parachutes, configurable bots, and Player
  const matchSeed = (Date.now() ^ 0x9e3779b9) >>> 0;
  const matchState = new MatchStateMachine();
  const plane = createCargoPlane(scene, matchSeed, activeMap);
  const zone = createZoneSystem(scene, matchSeed, activeMap);
  const parachuteAssets = createSharedParachuteAssets();

  /** @type {Array<object>} */
  const actors = [];
  /** @type {Player | null} */
  let playerController = null;
  let aliveCount = activeMap.totalPlayers;
  let playerEliminatedReported = false;
  let matchWonReported = false;
  let elapsedTime = 0;

  const recomputeAliveCount = () => {
    let alive = 0;
    for (let i = 0; i < actors.length; i += 1) {
      if (!actors[i].isDead) alive += 1;
    }
    aliveCount = alive;
    return alive;
  };

  const handleActorDeath = (victim, attacker, weaponName = '') => {
    if (!victim) return;

    if (attacker && attacker !== victim && typeof attacker.kills === 'number') {
      attacker.kills += 1;
    }

    const remainingAlive = recomputeAliveCount();
    const placement = Math.max(1, Math.min(actors.length, remainingAlive + 1));
    victim.placement = placement;

    const isZone = weaponName === 'Zone';
    const killerName = isZone
      ? 'The Zone'
      : attacker && attacker !== victim
        ? attacker.name
        : 'Hazard';
    const killerColor = isZone
      ? '#60a5fa'
      : attacker && attacker !== victim
        ? attacker.colorCss || '#f8fafc'
        : '#94a3b8';
    const victimName = victim.name;
    const victimColor = victim.colorCss || '#f8fafc';
    const isPlayerInvolved = Boolean(victim.isPlayer || attacker?.isPlayer);

    if (attacker?.isPlayer && attacker !== victim) {
      gameEvents.emit(GAME_EVENTS.UI_KILL_CONFIRM);
    }

    onKillEvent?.({
      killerName,
      killerColor,
      victimName,
      victimColor,
      weaponName,
      isZone,
      isPlayerInvolved,
    });

    if (victim.isPlayer && !playerEliminatedReported) {
      playerEliminatedReported = true;
      victim.survivalTime = matchState.matchTime;
      if (remainingAlive > 1) {
        gameEvents.emit(GAME_EVENTS.MATCH_ELIMINATED);
        onPlayerEliminated?.({
          placement,
          total: actors.length,
          kills: victim.kills || 0,
          killedBy: killerName,
          killedWith: isZone ? '' : weaponName || '',
          matchTime: matchState.matchTime,
        });
      }
    }

    if (remainingAlive === 1 && !matchWonReported) {
      matchWonReported = true;
      let winner = null;
      for (let i = 0; i < actors.length; i += 1) {
        if (!actors[i].isDead) {
          winner = actors[i];
          break;
        }
      }
      if (winner) {
        winner.placement = 1;
      }
      matchState.endMatch();

      const isPlayerWinner = Boolean(winner?.isPlayer);
      gameEvents.emit(isPlayerWinner ? GAME_EVENTS.MATCH_VICTORY : GAME_EVENTS.MATCH_ELIMINATED);
      onMatchWon?.({
        isPlayerWinner,
        winnerName: winner?.name || 'Survivor',
        winnerColor: winner?.colorCss || '#fde047',
        placement: isPlayerWinner ? 1 : playerController?.placement || 2,
        total: actors.length,
        kills: playerController?.kills || 0,
        matchTime: isPlayerWinner
          ? matchState.matchTime
          : playerController?.survivalTime || matchState.matchTime,
      });
    }
  };

  const botManager = createBotDropManager({
    scene,
    camera,
    collision,
    loot,
    parachuteAssets,
    matchSeed,
    onActorDeath: handleActorDeath,
    onExplosion,
    particles,
    mapConfig: activeMap,
  });

  /**
   * Auto Aim target search:
   * Ignores dead/airborne bots, respects weapon range, enforces full LOS occlusion
   * (buildings, trees, rocks), and prefers closest target with a small HP tiebreaker.
   */
  const findAutoAimTarget = (px, pz, range) => {
    let bestBot = null;
    let bestScore = Infinity;
    const effRange = Math.min(range, AUTO_AIM_RANGE);
    const rangeSq = effRange * effRange;
    const bots = botManager.bots;

    for (let i = 0; i < bots.length; i += 1) {
      const b = bots[i];
      if (b.isDead || b.dropState !== 'grounded') continue;

      const dx = b.x - px;
      const dz = b.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq > rangeSq) continue;

      if (collision.isLineBlocked(px, pz, b.x, b.z, true)) continue;

      const dist = Math.sqrt(dSq);
      const score = dist + b.health * 0.025;
      if (score < bestScore) {
        bestScore = score;
        bestBot = b;
      }
    }

    return bestBot;
  };

  const handlePlayerBulletActorHit = (bx, bz, damage, weaponName) => {
    const bots = botManager.bots;
    const hitRadSq = 0.78 * 0.78;
    for (let i = 0; i < bots.length; i += 1) {
      const b = bots[i];
      if (b.isDead || b.dropState !== 'grounded') continue;
      const dx = bx - b.x;
      const dz = bz - b.z;
      if (dx * dx + dz * dz <= hitRadSq) {
        const hitApplied = b.takeDamage(damage, playerController, weaponName, handleActorDeath);
        if (hitApplied) {
          const isHigh = damage >= 35 || weaponName === 'Sniper Rifle' || weaponName === 'Shotgun';
          gameEvents.emit(GAME_EVENTS.COMBAT_HIT_MARKER, { isCrit: isHigh });
          gameEvents.emit(GAME_EVENTS.COMBAT_ENEMY_HIT, { x: b.x, y: b.y, z: b.z });
          if (b.isDead) {
            gameEvents.emit(GAME_EVENTS.COMBAT_DEATH, { x: b.x, y: b.y, z: b.z, isPlayer: false });
          }
          onDamageDealt?.(b.x, b.y, b.z, damage, isHigh);
        }
        return true;
      }
    }
    return false;
  };

  const handlePlayerGrenadeExplodeActors = (gx, gz, radius, maxDamage) => {
    let anyEnemyHit = false;
    let anyCrit = false;
    for (let i = 0; i < actors.length; i += 1) {
      const actor = actors[i];
      if (actor.isDead || actor.dropState !== 'grounded') continue;
      const ax = actor.isPlayer ? actor.position.x : actor.x;
      const ay = actor.isPlayer ? actor.position.y : actor.y;
      const az = actor.isPlayer ? actor.position.z : actor.z;
      const dist = Math.hypot(ax - gx, az - gz);
      if (dist <= radius) {
        const falloff = clamp(1 - dist / (radius + 0.6), 0.12, 1);
        const blocked = collision.isBlockedByBuilding(gx, gz, ax, az);
        const dmg = Math.round(maxDamage * falloff * (blocked ? 0.28 : 1));
        const applied = actor.takeDamage(dmg, playerController, 'Frag Grenade', handleActorDeath, gx, gz);
        if (applied && !actor.isPlayer) {
          anyEnemyHit = true;
          if (dmg >= 35) anyCrit = true;
          if (actor.isDead) {
            gameEvents.emit(GAME_EVENTS.COMBAT_DEATH, { x: ax, y: ay, z: az, isPlayer: false });
          }
          onDamageDealt?.(ax, ay, az, dmg, dmg >= 35);
        }
      }
    }
    if (anyEnemyHit) {
      gameEvents.emit(GAME_EVENTS.COMBAT_HIT_MARKER, { isCrit: anyCrit });
    }
  };

  playerController = new Player({
    scene,
    collision,
    camera,
    parachuteAssets,
    findNearestTarget: findAutoAimTarget,
    onBulletActorHit: handlePlayerBulletActorHit,
    onGrenadeExplodeActors: handlePlayerGrenadeExplodeActors,
    onActorDeath: handleActorDeath,
    onExplosion,
    particles,
    onDamageTaken,
    playerName: resolvedPlayerName,
    teamPalette: resolvedPalette,
    mapConfig: activeMap,
  });
  playerController.placement = 0;
  playerController.survivalTime = 0;
  playerController.applyAimSettings(settingsState);
  playerController.syncToPlane(plane);

  actors.push(playerController, ...botManager.bots);
  aliveCount = actors.length;

  let lastCullX = plane.position.x;
  let lastCullZ = plane.position.z;
  let lastCullAlt = plane.position.y;
  let nearestLoot = null;

  const _frustum = new THREE.Frustum();
  const _projScreenMatrix = new THREE.Matrix4();
  const _lastCamFwd = new THREE.Vector3(0, 0, -1);
  const _curCamFwd = new THREE.Vector3();
  const _camMovedThresholdSq = 9;
  const _camRotDotThreshold = 0.996; // ~5 degrees rotation triggers frustum refresh

  const refreshWorldVisibility = (px, pz, alt, activeCamera = camera) => {
    lastCullX = px;
    lastCullZ = pz;
    lastCullAlt = alt;

    let frustum = null;
    if (activeCamera) {
      activeCamera.updateMatrixWorld();
      _projScreenMatrix.multiplyMatrices(
        activeCamera.projectionMatrix,
        activeCamera.matrixWorldInverse
      );
      _frustum.setFromProjectionMatrix(_projScreenMatrix);
      activeCamera.getWorldDirection(_lastCamFwd);
      frustum = _frustum;
    }

    terrain?.updateVisibility(px, pz, alt, frustum);
    buildings?.updateVisibility(px, pz, alt, frustum);
    nature?.updateVisibility(px, pz, alt, frustum);
    grass?.updateVisibility(px, pz, alt, frustum);
    props?.updateVisibility(px, pz, alt, frustum);
  };

  let appliedGraphicsPreset = null;

  const applyGraphicsPreset = (presetId) => {
    const cfg = getGraphicsConfig(presetId);
    if (cfg.id === appliedGraphicsPreset) return;
    appliedGraphicsPreset = cfg.id;
    settingsState.graphics = cfg.id;
    setActiveToonSteps(cfg.toonSteps);
    terrain?.setGraphicsPreset(cfg.id);
    water?.setSimpleMode(cfg.simpleWater);
    buildings?.setGraphicsPreset(cfg.id);
    nature?.setGraphicsPreset(cfg.id);
    grass?.setGraphicsPreset(cfg.id);
    props?.setGraphicsPreset(cfg.id);
    loot.setGraphicsPreset(cfg.id);
    botManager.setGraphicsPreset(cfg.id);
    playerController.setGraphicsPreset(cfg.id);
    particles.setGraphicsPreset(cfg.id);
  };

  applyGraphicsPreset(settingsState.graphics);

  // Initial visibility pass from plane start
  refreshWorldVisibility(lastCullX, lastCullZ, lastCullAlt, camera);
  loot.update(0, lastCullX, lastCullZ);

  return {
    mapConfig: activeMap,
    player: playerController.mesh,
    playerController,
    collision,
    buildings,
    loot,
    plane,
    zone,
    botManager,
    particles,
    applyGraphicsPreset,

    syncSceneFog(near, far, color) {
      water?.syncFog(near, far, color);
    },

    setSettings(nextSettings) {
      if (!nextSettings) return;
      settingsState.autoAim = Boolean(nextSettings.autoAim);
      settingsState.autoFire = Boolean(nextSettings.autoAim && nextSettings.autoFire);
      settingsState.botStateDebug = Boolean(nextSettings.botStateDebug);
      settingsState.difficulty = nextSettings.difficulty || 'normal';
      playerController.applyAimSettings(settingsState);
      if (nextSettings.graphics && nextSettings.graphics !== appliedGraphicsPreset) {
        applyGraphicsPreset(nextSettings.graphics);
      }
    },

    respawnBotsDebug() {
      botManager.respawnBotsForDebug();
      matchWonReported = false;
      recomputeAliveCount();
    },

    getMatchState() {
      return matchState.state;
    },

    getMatchTime() {
      return matchState.matchTime;
    },

    getAliveCount() {
      return aliveCount;
    },

    getPlayerKills() {
      return playerController.kills;
    },

    canJump() {
      return playerController.dropState === 'in_plane' && plane.canJump;
    },

    jumpPlayer() {
      if (playerController.dropState !== 'in_plane' || !plane.canJump) {
        return false;
      }
      return playerController.jumpFromPlane(plane);
    },

    deployParachute() {
      return playerController.deployParachute();
    },

    getCameraTarget() {
      if (playerController.dropState === 'in_plane') {
        return plane.position;
      }
      return playerController.position;
    },

    getNearestPickup() {
      return nearestLoot;
    },

    pickupNearest() {
      if (
        playerController.dropState !== 'grounded' ||
        !nearestLoot
      ) {
        return false;
      }
      const picked = playerController.pickupItem(nearestLoot, loot);
      if (picked) {
        nearestLoot = loot.findNearestPickup(
          playerController.position.x,
          playerController.position.z
        );
      }
      return picked;
    },

    /**
     * Synchronizes first-person scope weapon viewmodel & hides/shows the third-person player body.
     * @param {THREE.Camera} [activeCamera]
     * @param {boolean} [hideBody=false]
     */
    syncPlayerCameraView(activeCamera = camera, hideBody = false) {
      playerController.syncFirstPersonView(activeCamera, hideBody);
    },

    /**
     * Refreshes frustum & distance visibility whenever the camera moves or rotates noticeably.
     * @param {THREE.Camera} [activeCamera]
     */
    updateCameraVisibility(activeCamera = camera) {
      const px = playerController.position.x;
      const pz = playerController.position.z;
      const alt = Math.max(0, playerController.position.y);
      const movedSq = (px - lastCullX) * (px - lastCullX) + (pz - lastCullZ) * (pz - lastCullZ);
      const altDiff = Math.abs(alt - lastCullAlt);
      let rotated = false;
      if (activeCamera) {
        activeCamera.getWorldDirection(_curCamFwd);
        rotated = _curCamFwd.dot(_lastCamFwd) < _camRotDotThreshold;
      }
      if (movedSq > _camMovedThresholdSq || altDiff > 6 || rotated) {
        refreshWorldVisibility(px, pz, alt, activeCamera);
      }
    },

    /**
     * Fixed-timestep update for match state, cargo plane, safe zone, bots, player, loot, water waves,
     * and particles.
     *
     * @param {number} dt
     * @param {{ x: number, z: number }} moveInput
     */
    update(dt, moveInput) {
      elapsedTime += dt;
      matchState.update(dt, playerController.dropState, aliveCount <= 1);
      water?.update(elapsedTime);
      nature?.update(elapsedTime);
      grass?.update(elapsedTime);

      plane.update(dt);

      if (playerController.dropState === 'in_plane') {
        if (plane.shouldAutoEject || !plane.isActive) {
          playerController.jumpFromPlane(plane);
        } else {
          playerController.syncToPlane(plane);
        }
      }

      const focusX = playerController.position.x;
      const focusZ = playerController.position.z;
      particles.setFocus(focusX, focusZ);

      playerController.update(dt, moveInput);

      const px = playerController.position.x;
      const pz = playerController.position.z;

      zone.update(dt, actors, plane, handleActorDeath);
      botManager.update(dt, plane, px, pz, actors, settingsState, zone);
      loot.update(elapsedTime, px, pz);
      particles.update(dt);

      nearestLoot =
        playerController.dropState === 'grounded' &&
        !playerController.isDead
          ? loot.findNearestPickup(px, pz)
          : null;
    },

    dispose() {
      particles.dispose();
      zone.dispose();
      playerController.dispose();
      botManager.dispose();
      plane.dispose();
      parachuteAssets.dispose();
      loot.dispose();
      terrain.dispose();
      water.dispose();
      buildings.dispose();
      nature.dispose();
      grass.dispose();
      props.dispose();
    },
  };
}
