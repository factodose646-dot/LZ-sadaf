import * as THREE from 'three';
import { getGraphicsConfig } from '../data/graphicsConfig.js';
import { DEFAULT_MAP_ID, getMapById } from '../data/maps.js';
import { gameEvents, GAME_EVENTS } from '../core/EventBus.js';
import { clamp, dampAngle } from '../utils/math.js';
import { createToonMaterial, disposeToonMaterial } from '../utils/TextureFactory.js';
import { MAP_ZONES } from '../world/mapData.js';
import { createSeededRng, findNearestBeach, getTerrainHeight, isWalkablePoint } from '../world/terrain.js';
import { Bot } from './Bot.js';
import { updateBotBrain } from '../ai/BotBrain.js';
import { computeBotDamageFalloff } from '../data/difficulty.js';
import { buildLootPropGeometries } from './WeaponModels.js';

const DEFAULT_BOT_COUNT = 19;
const GRAVITY = 22.0;
const GRENADE_BLAST_RADIUS = 7.5;
const GRENADE_MAX_DAMAGE = 85;
const GRENADE_FUSE_TIME = 1.85;

const BOT_TEAM_PALETTES = [
  { teamColor: 0x2563eb, accentColor: 0x38bdf8, css: '#38bdf8' },
  { teamColor: 0xdc2626, accentColor: 0xf87171, css: '#ef4444' },
  { teamColor: 0x16a34a, accentColor: 0x4ade80, css: '#4ade80' },
  { teamColor: 0xea580c, accentColor: 0xfb923c, css: '#fb923c' },
  { teamColor: 0x9333ea, accentColor: 0xc084fc, css: '#c084fc' },
  { teamColor: 0x0d9488, accentColor: 0x2dd4bf, css: '#2dd4bf' },
];

const BOT_NAMES = [
  'Viper',
  'Kestrel',
  'Rook',
  'Lynx',
  'Talon',
  'Nomad',
  'Orion',
  'Boreal',
  'Falcon',
  'Cinder',
  'Sable',
  'Delta',
  'Zephyr',
  'Flint',
  'Jett',
  'Echo',
  'Maverick',
  'Hawk',
  'Rift',
];

/**
 * Manages all 19 bots across Phase 5A plane/parachute drop and Phase 5B combat AI:
 * - Phase 5A drop: staggered plane jumps, freefall, shared parachute glide, beach safety
 * - Phase 5B AI: LOOT -> ROAM / CHASE / ATTACK / COVER / HEAL / FLEE / DEAD via BotBrain
 * - Pooled bot bullets (72), sniper tracers (6), grenades (6), shockwaves (6) — zero runtime GC
 * - Distance-tiered AI/animation/shadow LOD for 30+ FPS on mobile
 *
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {import('../world/collision.js').CollisionSystem} options.collision
 * @param {ReturnType<import('../world/Loot.js').createLootManager>} options.loot
 * @param {ReturnType<import('./Parachute.js').createSharedParachuteAssets>} options.parachuteAssets
 * @param {number} options.matchSeed
 * @param {(victim: any, attacker: any, weaponName: string) => void} [options.onActorDeath]
 * @param {(trauma: number) => void} [options.onExplosion]
 * @param {ReturnType<import('../systems/ParticleSystem.js').createParticleSystem> | null} [options.particles]
 */
export function createBotDropManager({
  scene,
  camera,
  collision,
  loot,
  parachuteAssets,
  matchSeed,
  onActorDeath = null,
  onExplosion = null,
  particles = null,
  mapConfig = null,
}) {
  const cfg = mapConfig || getMapById(DEFAULT_MAP_ID);
  const botCount = Math.max(1, cfg.botCount ?? DEFAULT_BOT_COUNT);
  const pois = cfg.pois && cfg.pois.length > 0 ? cfg.pois : MAP_ZONES;
  const bounds = cfg.bounds;
  const isCompactMap = cfg.id !== 'island';
  const dropMargin = isCompactMap ? 6 : 18;
  const minSpawnDistSq = isCompactMap ? 16 * 16 : 38 * 38;
  const minBotGapCloseSq = isCompactMap ? 10 * 10 : 20 * 20;
  const minBotGapLooseSq = isCompactMap ? 6 * 6 : 12 * 12;

  const rng = createSeededRng(matchSeed + 515);
  const disposables = [];
  /** @type {Bot[]} */
  const bots = [];

  const resolvedPos = { x: 0, z: 0 };
  const beachPos = { x: 0, z: 0 };
  const playerSpawn = cfg.playerSpawn;

  // Balanced per-bot skill mix: ~30% weak, ~45% average, ~25% strong
  const weakCount = Math.max(1, Math.round(botCount * 0.3));
  const strongCount = Math.max(1, Math.round(botCount * 0.25));
  const avgCount = Math.max(0, botCount - weakCount - strongCount);
  const skillTierDeck = [];
  for (let i = 0; i < weakCount; i += 1) skillTierDeck.push('weak');
  for (let i = 0; i < avgCount; i += 1) skillTierDeck.push('average');
  for (let i = 0; i < strongCount; i += 1) skillTierDeck.push('strong');
  for (let i = skillTierDeck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = skillTierDeck[i];
    skillTierDeck[i] = skillTierDeck[j];
    skillTierDeck[j] = tmp;
  }

  for (let i = 0; i < botCount; i += 1) {
    const palette = BOT_TEAM_PALETTES[Math.floor(rng() * BOT_TEAM_PALETTES.length)];
    const name = BOT_NAMES[i % BOT_NAMES.length];

    let targetX = 0;
    let targetZ = 0;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const zoneIdx = (i + attempt * 2 + Math.floor(rng() * pois.length)) % pois.length;
      const targetZone = pois[zoneIdx];
      const offsetAngle = rng() * Math.PI * 2;
      const offsetDist = (isCompactMap ? 2 : 6) + rng() * Math.max(isCompactMap ? 6 : 12, targetZone.radius * 0.72);
      const cx = clamp(
        targetZone.x + Math.cos(offsetAngle) * offsetDist,
        bounds.minX + dropMargin,
        bounds.maxX - dropMargin
      );
      const cz = clamp(
        targetZone.z + Math.sin(offsetAngle) * offsetDist,
        bounds.minZ + dropMargin,
        bounds.maxZ - dropMargin
      );

      if (cfg.hasWater) {
        if (getTerrainHeight(cx, cz) < cfg.minWalkableHeight + 0.35) continue;
      } else if (!isWalkablePoint(cx, cz)) {
        continue;
      }

      const pdx = cx - playerSpawn.x;
      const pdz = cz - playerSpawn.z;
      if (pdx * pdx + pdz * pdz < minSpawnDistSq && attempt < 16) {
        continue;
      }

      let tooCloseToBot = false;
      const minBotGapSq = attempt < 12 ? minBotGapCloseSq : minBotGapLooseSq;
      for (let prevIdx = 0; prevIdx < bots.length; prevIdx += 1) {
        const prev = bots[prevIdx];
        const bdx = cx - prev.targetX;
        const bdz = cz - prev.targetZ;
        if (bdx * bdx + bdz * bdz < minBotGapSq) {
          tooCloseToBot = true;
          break;
        }
      }
      if (!tooCloseToBot || attempt === 19) {
        targetX = cx;
        targetZ = cz;
        break;
      }
    }

    if (!isWalkablePoint(targetX, targetZ)) {
      findNearestBeach(targetX, targetZ, beachPos);
      targetX = beachPos.x;
      targetZ = beachPos.z;
    }

    const jStart = cfg.plane.jumpWindowStart + 0.03;
    const jSpan = Math.max(0.2, cfg.plane.jumpWindowEnd - jStart - 0.04);
    const baseJumpT = jStart + (i / Math.max(1, botCount - 1)) * jSpan;
    const jumpT = clamp(baseJumpT + (rng() - 0.5) * 0.04, cfg.plane.jumpWindowStart, cfg.plane.autoEjectT - 0.02);
    const skillTier = skillTierDeck[i % skillTierDeck.length];

    const bot = new Bot({
      id: i,
      name,
      palette,
      scene,
      parachuteAssets,
      jumpT,
      deployAlt: cfg.botDrop.deployAltMin + rng() * cfg.botDrop.deployAltSpan,
      targetX,
      targetZ,
      yaw: rng() * Math.PI * 2,
      swayPhase: rng() * Math.PI * 2,
      skillTier,
      initialY: cfg.plane.altitude,
    });

    bots.push(bot);
  }

  // === Pooled Combat FX for all 19 bots (single InstancedMesh, zero GC) ===
  const bulletPoolSize = 72;
  const bulletGeo = new THREE.SphereGeometry(0.11, 5, 4);
  bulletGeo.scale(0.85, 0.85, 2.2);
  const bulletMat = new THREE.MeshBasicMaterial({ color: 0xfca5a5 });
  const bulletInstMesh = new THREE.InstancedMesh(bulletGeo, bulletMat, bulletPoolSize);
  bulletInstMesh.frustumCulled = false;
  bulletInstMesh.count = 0;
  bulletInstMesh.visible = false;
  scene.add(bulletInstMesh);
  disposables.push(bulletGeo, bulletMat);

  const _upAxis = new THREE.Vector3(0, 1, 0);
  const _unitScale = new THREE.Vector3(1, 1, 1);
  const _bulletPos = new THREE.Vector3();
  const _bulletQuat = new THREE.Quaternion();
  const _bulletMat4 = new THREE.Matrix4();

  const bullets = [];
  for (let i = 0; i < bulletPoolSize; i += 1) {
    bullets.push({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      vx: 0,
      vz: 0,
      life: 0,
      damage: 15,
      baseDamage: 15,
      weaponDef: null,
      owner: null,
      weaponName: 'Weapon',
      whizzPlayed: false,
      startX: 0,
      startZ: 0,
    });
  }

  // Sniper tracers (6)
  const tracers = [];
  for (let i = 0; i < 6; i += 1) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xe9d5ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    line.visible = false;
    scene.add(line);
    tracers.push({ line, geo, mat, timer: 0 });
    disposables.push(geo, mat);
  }

  // Thrown grenades (6) + shockwaves (6)
  const propGeos = buildLootPropGeometries();
  const grenadeMat = createToonMaterial({
    color: 0xffffff,
    vertexColors: true,
  });
  disposables.push(propGeos.ammoGeo, propGeos.medkitGeo, propGeos.grenadeGeo);

  const grenades = [];
  for (let i = 0; i < 6; i += 1) {
    const mesh = new THREE.Mesh(propGeos.grenadeGeo, grenadeMat);
    mesh.scale.setScalar(1.35);
    mesh.visible = false;
    scene.add(mesh);
    grenades.push({
      mesh,
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      fuse: 0,
      owner: null,
    });
  }

  const shockRingGeo = new THREE.RingGeometry(0.65, 1.0, 24);
  shockRingGeo.rotateX(-Math.PI / 2);
  const shockFireGeo = new THREE.SphereGeometry(1, 10, 8);
  disposables.push(shockRingGeo, shockFireGeo);

  const shockwaves = [];
  for (let i = 0; i < 6; i += 1) {
    const rMat = new THREE.MeshBasicMaterial({
      color: 0xfb923c,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(shockRingGeo, rMat);
    const fire = new THREE.Mesh(shockFireGeo, fMat);
    ring.visible = false;
    fire.visible = false;
    scene.add(ring, fire);
    shockwaves.push({ ring, fire, rMat, fMat, active: false, timer: 0, duration: 0.45 });
    disposables.push(rMat, fMat);
  }

  // Scratch vectors & reused SFX payloads
  const _muzzlePos = new THREE.Vector3();
  const _sfxPos = { x: 0, y: 0, z: 0, isPlayer: false, surface: 'dirt' };
  const _sfxFire = { weaponId: 'pistol', x: 0, y: 0, z: 0, isPlayer: false };
  let allActors = [];
  let elapsed = 0;
  let frameCount = 0;
  let graphicsCfg = getGraphicsConfig('medium');

  // Pooled hearing / sound event buffer (gunshots, explosions, nearby footsteps)
  const SOUND_POOL_SIZE = 24;
  const soundEvents = [];
  for (let i = 0; i < SOUND_POOL_SIZE; i += 1) {
    soundEvents.push({
      active: false,
      x: 0,
      z: 0,
      radius: 0,
      age: 0,
      maxAge: 1.5,
      isGunshot: false,
      sourceActor: null,
    });
  }
  let soundCursor = 0;

  const recordSoundEvent = (x, z, radius, isGunshot, sourceActor = null, maxAge = isGunshot ? 2.8 : 1.2) => {
    let slot = null;
    for (let i = 0; i < SOUND_POOL_SIZE; i += 1) {
      if (!soundEvents[i].active) {
        slot = soundEvents[i];
        break;
      }
    }
    if (!slot) {
      slot = soundEvents[soundCursor];
      soundCursor = (soundCursor + 1) % SOUND_POOL_SIZE;
    }
    slot.active = true;
    slot.x = x;
    slot.z = z;
    slot.radius = radius;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.isGunshot = isGunshot;
    slot.sourceActor = sourceActor;
  };

  const unsubPlayerFire = gameEvents.on(GAME_EVENTS.WEAPON_FIRE, (p) => {
    if (!p?.isPlayer) return;
    const rad = p.weaponId === 'sniper' ? 50 : p.weaponId === 'shotgun' ? 40 : 34;
    recordSoundEvent(p.x, p.z, rad, true, allActors[0] || null, 2.8);
  });
  const unsubPlayerGrenade = gameEvents.on(GAME_EVENTS.GRENADE_EXPLODE, (p) => {
    if (!p?.isPlayer) return;
    recordSoundEvent(p.x, p.z, 54, true, allActors[0] || null, 3.0);
  });
  const unsubPlayerStep = gameEvents.on(GAME_EVENTS.MOVE_FOOTSTEP, (p) => {
    if (!p?.isPlayer) return;
    recordSoundEvent(p.x, p.z, 11, false, allActors[0] || null, 0.9);
  });

  const checkWorldHit = (x, y, z) => {
    if (y <= getTerrainHeight(x, z) + 0.08) return true;
    return collision.isPointBlocked(x, z, 0.12);
  };

  const checkActorHit = (x, z, owner, damage, weaponName, sourceX, sourceZ) => {
    for (let i = 0; i < allActors.length; i += 1) {
      const actor = allActors[i];
      if (actor === owner || actor.isDead || actor.dropState !== 'grounded') continue;
      const ax = actor.isPlayer ? actor.position.x : actor.x;
      const az = actor.isPlayer ? actor.position.z : actor.z;
      const dx = x - ax;
      const dz = z - az;
      if (dx * dx + dz * dz <= 0.78 * 0.78) {
        const applied = actor.takeDamage(damage, owner, weaponName, onActorDeath, sourceX, sourceZ);
        if (applied && !actor.isPlayer) {
          _sfxPos.x = ax;
          _sfxPos.y = actor.y ?? 1.2;
          _sfxPos.z = az;
          _sfxPos.isPlayer = false;
          gameEvents.emit(GAME_EVENTS.COMBAT_ENEMY_HIT, _sfxPos);
          if (actor.isDead) {
            gameEvents.emit(GAME_EVENTS.COMBAT_DEATH, _sfxPos);
          }
        }
        return true;
      }
    }
    return false;
  };

  const spawnBotTracer = (sx, sy, sz, yaw, maxRange) => {
    let tracer = null;
    for (let i = 0; i < tracers.length; i += 1) {
      if (tracers[i].timer <= 0) {
        tracer = tracers[i];
        break;
      }
    }
    if (!tracer) tracer = tracers[0];

    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    let endX = sx + dirX * maxRange;
    let endZ = sz + dirZ * maxRange;

    const steps = 28;
    const stepLen = maxRange / steps;
    for (let s = 1; s <= steps; s += 1) {
      const px = sx + dirX * (s * stepLen);
      const pz = sz + dirZ * (s * stepLen);
      if (checkWorldHit(px, sy, pz)) {
        endX = px;
        endZ = pz;
        break;
      }
    }

    const pos = tracer.geo.attributes.position;
    pos.setXYZ(0, sx, sy, sz);
    pos.setXYZ(1, endX, sy, endZ);
    pos.needsUpdate = true;
    tracer.mat.opacity = 0.92;
    tracer.line.visible = true;
    tracer.timer = 0.18;
  };

  const fireBotWeapon = (bot, shotYaw, def) => {
    const slot = bot.getActiveSlot();
    if (!slot || slot.ammo <= 0) return;

    slot.ammo -= 1;
    bot.combatIndicatorTimer = 3.0;
    bot.combatIndicatorYaw = shotYaw;
    bot.model.triggerShootRecoil(def.recoil);

    // Avoid costly updateMatrixWorld on distant bots by approximating muzzle if far
    if (bot.mesh.visible) {
      bot.model.getMuzzleWorldPosition(_muzzlePos);
      particles?.emitMuzzleSparks(
        _muzzlePos.x,
        _muzzlePos.y,
        _muzzlePos.z,
        shotYaw,
        def.muzzleColor
      );
    } else {
      _muzzlePos.set(bot.x + Math.sin(shotYaw) * 0.7, bot.y + 1.45, bot.z + Math.cos(shotYaw) * 0.7);
    }

    _sfxFire.weaponId = slot.id;
    _sfxFire.x = _muzzlePos.x;
    _sfxFire.y = _muzzlePos.y;
    _sfxFire.z = _muzzlePos.z;
    _sfxFire.isPlayer = false;
    gameEvents.emit(GAME_EVENTS.WEAPON_FIRE, _sfxFire);

    const gunshotRadius = slot.id === 'sniper' ? 50 : slot.id === 'shotgun' ? 40 : 34;
    recordSoundEvent(bot.x, bot.z, gunshotRadius, true, bot, 2.8);

    const pellets = def.pellets || 1;
    for (let p = 0; p < pellets; p += 1) {
      let b = null;
      for (let i = 0; i < bulletPoolSize; i += 1) {
        if (!bullets[i].active) {
          b = bullets[i];
          break;
        }
      }
      if (!b) break;

      const spreadYaw = shotYaw + (Math.random() - 0.5) * def.spread;
      b.active = true;
      b.x = _muzzlePos.x;
      b.y = _muzzlePos.y;
      b.z = _muzzlePos.z;
      b.yaw = spreadYaw;
      b.startX = _muzzlePos.x;
      b.startZ = _muzzlePos.z;
      b.whizzPlayed = false;
      b.vx = Math.sin(spreadYaw) * def.bulletSpeed;
      b.vz = Math.cos(spreadYaw) * def.bulletSpeed;
      b.life = def.range / def.bulletSpeed;
      b.damage = def.damage;
      b.baseDamage = def.damage;
      b.weaponDef = def;
      b.owner = bot;
      b.weaponName = def.name;

      if (def.tracer && p === 0 && bot.mesh.visible) {
        spawnBotTracer(_muzzlePos.x, _muzzlePos.y, _muzzlePos.z, spreadYaw, def.range);
      }
    }
  };

  const throwBotGrenade = (bot, tx, tz) => {
    if (bot.grenadeCount <= 0) return;
    let slot = null;
    for (let i = 0; i < grenades.length; i += 1) {
      if (!grenades[i].active) {
        slot = grenades[i];
        break;
      }
    }
    if (!slot) return;

    bot.grenadeCount -= 1;
    const flightTime = 0.85;
    const startX = bot.x + Math.sin(bot.yaw) * 0.6;
    const startZ = bot.z + Math.cos(bot.yaw) * 0.6;
    const startY = bot.y + 1.75;
    const landY = getTerrainHeight(tx, tz) + 0.16;

    slot.active = true;
    slot.owner = bot;
    slot.x = startX;
    slot.y = startY;
    slot.z = startZ;
    slot.vx = (tx - startX) / flightTime;
    slot.vz = (tz - startZ) / flightTime;
    slot.vy = (landY - startY + 0.5 * GRAVITY * flightTime * flightTime) / flightTime;
    slot.fuse = GRENADE_FUSE_TIME;
    slot.mesh.position.set(startX, startY, startZ);
    slot.mesh.visible = true;

    _sfxPos.x = startX;
    _sfxPos.y = startY;
    _sfxPos.z = startZ;
    _sfxPos.isPlayer = false;
    gameEvents.emit(GAME_EVENTS.GRENADE_THROW, _sfxPos);
  };

  const explodeBotGrenade = (gx, gy, gz, owner) => {
    particles?.emitExplosion(gx, gy, gz);
    _sfxPos.x = gx;
    _sfxPos.y = gy;
    _sfxPos.z = gz;
    _sfxPos.isPlayer = false;
    gameEvents.emit(GAME_EVENTS.GRENADE_EXPLODE, _sfxPos);
    recordSoundEvent(gx, gz, 54, true, owner || null, 3.0);

    for (let i = 0; i < shockwaves.length; i += 1) {
      const sw = shockwaves[i];
      if (!sw.active) {
        sw.active = true;
        sw.timer = sw.duration;
        sw.ring.position.set(gx, gy + 0.08, gz);
        sw.ring.scale.setScalar(0.5);
        sw.ring.visible = true;
        sw.fire.position.set(gx, gy + 0.6, gz);
        sw.fire.scale.setScalar(0.8);
        sw.fire.visible = true;
        break;
      }
    }

    for (let i = 0; i < allActors.length; i += 1) {
      const actor = allActors[i];
      if (actor.isDead || actor.dropState !== 'grounded') continue;
      const ax = actor.isPlayer ? actor.position.x : actor.x;
      const az = actor.isPlayer ? actor.position.z : actor.z;
      const dist = Math.hypot(ax - gx, az - gz);

      if (actor.isPlayer) {
        const shakeFactor = clamp(1 - dist / 36, 0.15, 0.85);
        if (dist < 36) onExplosion?.(0.75 * shakeFactor);
      }

      if (dist <= GRENADE_BLAST_RADIUS) {
        const falloff = clamp(1 - dist / (GRENADE_BLAST_RADIUS + 0.6), 0.12, 1);
        const blocked = collision.isBlockedByBuilding(gx, gz, ax, az);
        const dmg = GRENADE_MAX_DAMAGE * falloff * (blocked ? 0.28 : 1);
        const wasDead = actor.isDead;
        actor.takeDamage(Math.round(dmg), owner, 'Frag Grenade', onActorDeath, gx, gz);
        if (!wasDead && actor.isDead && !actor.isPlayer) {
          _sfxPos.x = ax;
          _sfxPos.y = actor.y ?? 1.0;
          _sfxPos.z = az;
          _sfxPos.isPlayer = false;
          gameEvents.emit(GAME_EVENTS.COMBAT_DEATH, _sfxPos);
        }
      }
    }
  };

  const updateProjectiles = (dt, focusX, focusZ) => {
    for (let i = 0; i < bulletPoolSize; i += 1) {
      const b = bullets[i];
      if (!b.active) continue;

      b.life -= dt;
      if (b.life <= 0) {
        b.active = false;
        continue;
      }

      const stepDt = dt * 0.5;
      let hit = false;
      let hitActor = false;
      for (let s = 0; s < 2; s += 1) {
        b.x += b.vx * stepDt;
        b.z += b.vz * stepDt;
        if (!b.whizzPlayed) {
          const pdx = b.x - focusX;
          const pdz = b.z - focusZ;
          const pDistSq = pdx * pdx + pdz * pdz;
          if (pDistSq <= 3.6 * 3.6) {
            const sdx = b.x - b.startX;
            const sdz = b.z - b.startZ;
            if (sdx * sdx + sdz * sdz >= 3.2 * 3.2) {
              b.whizzPlayed = true;
              _sfxPos.x = b.x;
              _sfxPos.y = b.y;
              _sfxPos.z = b.z;
              _sfxPos.isPlayer = false;
              gameEvents.emit(GAME_EVENTS.COMBAT_WHIZZ, _sfxPos);
            }
          }
        }
        const traveled = Math.hypot(b.x - b.startX, b.z - b.startZ);
        const effDamage = b.weaponDef
          ? computeBotDamageFalloff(b.baseDamage, traveled, b.weaponDef)
          : b.damage;
        const srcX = b.owner && !b.owner.isDead ? b.owner.x : b.startX;
        const srcZ = b.owner && !b.owner.isDead ? b.owner.z : b.startZ;
        if (checkActorHit(b.x, b.z, b.owner, effDamage, b.weaponName, srcX, srcZ)) {
          hit = true;
          hitActor = true;
          break;
        }
        if (checkWorldHit(b.x, b.y, b.z)) {
          hit = true;
          break;
        }
      }

      if (hit) {
        b.active = false;
        if (b.owner?.mesh.visible) {
          particles?.emitImpactSparks(
            b.x,
            b.y,
            b.z,
            hitActor,
            0xfde047
          );
        }
        if (!hitActor) {
          const pdx = b.x - focusX;
          const pdz = b.z - focusZ;
          if (pdx * pdx + pdz * pdz < 60 * 60) {
            _sfxPos.x = b.x;
            _sfxPos.y = b.y;
            _sfxPos.z = b.z;
            _sfxPos.isPlayer = false;
            _sfxPos.surface = collision.getImpactSurface(b.x, b.z);
            gameEvents.emit(GAME_EVENTS.COMBAT_IMPACT, _sfxPos);
          }
        }
      }
    }

    for (let i = 0; i < tracers.length; i += 1) {
      const t = tracers[i];
      if (t.timer <= 0) continue;
      t.timer = Math.max(0, t.timer - dt);
      t.mat.opacity = (t.timer / 0.18) * 0.92;
      if (t.timer <= 0) t.line.visible = false;
    }

    for (let i = 0; i < grenades.length; i += 1) {
      const g = grenades[i];
      if (!g.active) continue;

      g.fuse -= dt;
      g.vy -= GRAVITY * dt;
      const nextX = g.x + g.vx * dt;
      const nextZ = g.z + g.vz * dt;
      g.y += g.vy * dt;

      if (collision.isBlockedByBuilding(g.x, g.z, nextX, nextZ)) {
        g.vx *= -0.35;
        g.vz *= -0.35;
        _sfxPos.x = g.x;
        _sfxPos.y = g.y;
        _sfxPos.z = g.z;
        _sfxPos.isPlayer = false;
        gameEvents.emit(GAME_EVENTS.GRENADE_BOUNCE, _sfxPos);
      } else {
        g.x = nextX;
        g.z = nextZ;
      }

      const groundY = getTerrainHeight(g.x, g.z) + 0.16;
      if (g.y <= groundY) {
        g.y = groundY;
        if (Math.abs(g.vy) > 1.8) {
          g.vy = -g.vy * 0.34;
          g.vx *= 0.55;
          g.vz *= 0.55;
          _sfxPos.x = g.x;
          _sfxPos.y = g.y;
          _sfxPos.z = g.z;
          _sfxPos.isPlayer = false;
          gameEvents.emit(GAME_EVENTS.GRENADE_BOUNCE, _sfxPos);
        } else {
          g.vy = 0;
          g.vx *= 0.82;
          g.vz *= 0.82;
        }
      }

      g.mesh.position.set(g.x, g.y, g.z);
      g.mesh.rotation.x += dt * 7.5;
      g.mesh.rotation.z += dt * 5.0;

      if (g.fuse <= 0) {
        g.active = false;
        g.mesh.visible = false;
        explodeBotGrenade(g.x, getTerrainHeight(g.x, g.z), g.z, g.owner);
      }
    }

    for (let i = 0; i < shockwaves.length; i += 1) {
      const sw = shockwaves[i];
      if (!sw.active) continue;
      sw.timer -= dt;
      if (sw.timer <= 0) {
        sw.active = false;
        sw.ring.visible = false;
        sw.fire.visible = false;
        continue;
      }
      const p = 1 - sw.timer / sw.duration;
      const eased = 1 - (1 - p) * (1 - p);
      sw.ring.scale.setScalar(0.8 + eased * (GRENADE_BLAST_RADIUS - 0.5));
      sw.rMat.opacity = (1 - p) * 0.88;
      sw.fire.scale.setScalar(0.9 + eased * 3.2);
      sw.fMat.opacity = Math.max(0, 1 - p * 1.4) * 0.9;
    }
  };

  const syncBulletInstances = () => {
    let activeCount = 0;
    for (let i = 0; i < bulletPoolSize; i += 1) {
      const b = bullets[i];
      if (!b.active) continue;
      _bulletPos.set(b.x, b.y, b.z);
      _bulletQuat.setFromAxisAngle(_upAxis, b.yaw);
      _bulletMat4.compose(_bulletPos, _bulletQuat, _unitScale);
      bulletInstMesh.setMatrixAt(activeCount, _bulletMat4);
      activeCount += 1;
    }
    bulletInstMesh.count = activeCount;
    bulletInstMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      bulletInstMesh.instanceMatrix.needsUpdate = true;
    }
  };

  const _camDir = new THREE.Vector3();
  const _shadowCandidateIdx = new Int8Array(botCount);
  const _shadowCandidateDistSq = new Float32Array(botCount);

  const aiContext = {
    actors: allActors,
    collision,
    loot,
    zone: null,
    soundEvents,
    mapConfig: cfg,
    difficultyId: 'normal',
    fireWeapon: fireBotWeapon,
    throwGrenade: throwBotGrenade,
  };

  return {
    bots,
    count: botCount,

    setGraphicsPreset(presetId) {
      graphicsCfg = getGraphicsConfig(presetId);
      for (let i = 0; i < botCount; i += 1) {
        bots[i].model.setQualityTier(graphicsCfg.modelDetail);
      }
    },

    /**
     * Respawns all bots onto grounded POIs for quick combat testing.
     */
    respawnBotsForDebug() {
      for (let i = 0; i < botCount; i += 1) {
        const b = bots[i];
        const poi = pois[i % pois.length];
        const ang = (i * 2.1) % (Math.PI * 2);
        const dist = (isCompactMap ? 4 : 10) + (i % 4) * (isCompactMap ? 3 : 7);
        let rx = clamp(poi.x + Math.cos(ang) * dist, bounds.minX + 3, bounds.maxX - 3);
        let rz = clamp(poi.z + Math.sin(ang) * dist, bounds.minZ + 3, bounds.maxZ - 3);
        if (!isWalkablePoint(rx, rz)) {
          findNearestBeach(rx, rz, beachPos);
          rx = beachPos.x;
          rz = beachPos.z;
        }
        collision.resolve(rx, rz, rx, rz, 0.68, resolvedPos);
        b.respawnGrounded(resolvedPos.x, resolvedPos.z);
        b.nameSprite.visible = false;
        b.hpBarGroup.visible = false;
      }
    },

    /**
     * Updates all 19 bots (Phase 5A drop + Phase 5B combat AI + pooled projectiles + LOD).
     *
     * @param {number} dt
     * @param {ReturnType<import('./Plane.js').createCargoPlane>} plane
     * @param {number} focusX
     * @param {number} focusZ
     * @param {Array<object>} actors - [playerController, ...bots]
     * @param {{ difficulty: string, botStateDebug: boolean }} settings
     * @param {ReturnType<import('../systems/ZoneSystem.js').createZoneSystem> | null} [zone=null]
     */
    update(dt, plane, focusX, focusZ, actors, settings, zone = null) {
      elapsed += dt;
      frameCount += 1;
      allActors = actors;
      aiContext.actors = actors;
      aiContext.zone = zone;
      aiContext.difficultyId = settings?.difficulty || 'normal';
      const botCullSq = graphicsCfg.botCullDist * graphicsCfg.botCullDist;
      const botAirCullSq = graphicsCfg.botAirCullDist * graphicsCfg.botAirCullDist;
      const nearLodDistSq = graphicsCfg.characterNearLodDist * graphicsCfg.characterNearLodDist;
      const midLodDistSq = graphicsCfg.characterMidLodDist * graphicsCfg.characterMidLodDist;
      const botShadowDist = graphicsCfg.botShadowDist ?? (graphicsCfg.id === 'medium' ? 13 : 20);
      const botShadowDistSq = botShadowDist * botShadowDist;
      const maxBotShadows = graphicsCfg.botShadows ? (graphicsCfg.maxBotShadows ?? 2) : 0;
      let shadowCandidateCount = 0;

      camera.getWorldDirection(_camDir);
      const camHorizLen = Math.hypot(_camDir.x, _camDir.z);
      const hasHorizCam = camHorizLen > 0.15;
      const camFwdX = hasHorizCam ? _camDir.x / camHorizLen : 0;
      const camFwdZ = hasHorizCam ? _camDir.z / camHorizLen : 1;
      const camPosX = camera.position.x;
      const camPosZ = camera.position.z;

      // Age active sound events
      for (let i = 0; i < SOUND_POOL_SIZE; i += 1) {
        const ev = soundEvents[i];
        if (!ev.active) continue;
        ev.age += dt;
        if (ev.age >= ev.maxAge) {
          ev.active = false;
          ev.sourceActor = null;
        }
      }

      updateProjectiles(dt, focusX, focusZ);

      for (let i = 0; i < botCount; i += 1) {
        const b = bots[i];

        // 1. Phase 5A Plane -> Freefall -> Parachute drop
        if (b.dropState === 'in_plane') {
          b.x = plane.position.x;
          b.y = plane.position.y;
          b.z = plane.position.z;

          if (plane.progress >= b.jumpT || plane.shouldAutoEject || !plane.isActive) {
            b.dropState = 'freefall';
            b.x = plane.position.x + (i % 2 === 0 ? -1.4 : 1.4);
            b.y = plane.position.y - 2.2;
            b.z = plane.position.z;
            b.vx = Math.sin(plane.heading) * 6;
            b.vz = Math.cos(plane.heading) * 6;
            b.vy = cfg.botDrop.freefallVy;
            b.yaw = Math.atan2(b.targetX - b.x, b.targetZ - b.z);
            b.mesh.position.set(b.x, b.y, b.z);
            b.mesh.rotation.y = b.yaw;
          }
          continue;
        }

        if (b.dropState === 'freefall' || b.dropState === 'parachute') {
          const groundH = Math.max(cfg.waterLevel, getTerrainHeight(b.x, b.z));
          const alt = b.y - groundH;

          if (b.dropState === 'freefall' && alt <= b.deployAlt) {
            b.dropState = 'parachute';
            b.parachute.setVisible(true);
            _sfxPos.x = b.x;
            _sfxPos.y = b.y;
            _sfxPos.z = b.z;
            _sfxPos.isPlayer = false;
            gameEvents.emit(GAME_EVENTS.DROP_PARACHUTE_OPEN, _sfxPos);
          }

          // Never land on top of the player: steer away if target overlaps player's drop/landing area
          const ptx = b.targetX - focusX;
          const ptz = b.targetZ - focusZ;
          const avoidPlayerSq = isCompactMap ? 14 * 14 : 26 * 26;
          if (ptx * ptx + ptz * ptz < avoidPlayerSq) {
            const awayAng =
              ptx * ptx + ptz * ptz > 1
                ? Math.atan2(ptz, ptx)
                : ((b.id * 2.39996) % (Math.PI * 2));
            const awayDist = isCompactMap ? 20 : 36;
            let nx = clamp(
              focusX + Math.cos(awayAng) * awayDist,
              bounds.minX + dropMargin,
              bounds.maxX - dropMargin
            );
            let nz = clamp(
              focusZ + Math.sin(awayAng) * awayDist,
              bounds.minZ + dropMargin,
              bounds.maxZ - dropMargin
            );
            if (!isWalkablePoint(nx, nz)) {
              findNearestBeach(nx, nz, beachPos);
              nx = beachPos.x;
              nz = beachPos.z;
            }
            b.targetX = nx;
            b.targetZ = nz;
            b.poiCenter.x = nx;
            b.poiCenter.z = nz;
          }

          const dx = b.targetX - b.x;
          const dz = b.targetZ - b.z;
          const distToTarget = Math.hypot(dx, dz);
          const desiredSpeed =
            b.dropState === 'freefall' ? cfg.botDrop.freefallSteerSpeed : cfg.botDrop.glideSteerSpeed;

          let steerX = 0;
          let steerZ = 0;
          if (distToTarget > 1.5) {
            steerX = (dx / distToTarget) * desiredSpeed;
            steerZ = (dz / distToTarget) * desiredSpeed;
            const targetYaw = Math.atan2(dx, dz);
            b.yaw = dampAngle(b.yaw, targetYaw, 5, dt);
          }

          const steerRate = 1 - Math.exp(-3.5 * dt);
          b.vx += (steerX - b.vx) * steerRate;
          b.vz += (steerZ - b.vz) * steerRate;

          const targetVy = b.dropState === 'freefall' ? cfg.botDrop.freefallVy : cfg.botDrop.glideVy;
          b.vy += (targetVy - b.vy) * (1 - Math.exp(-5 * dt));

          b.x = clamp(b.x + b.vx * dt, bounds.minX, bounds.maxX);
          b.z = clamp(b.z + b.vz * dt, bounds.minZ, bounds.maxZ);
          b.y += b.vy * dt;

          const nextGroundH = Math.max(cfg.waterLevel, getTerrainHeight(b.x, b.z));
          if (b.y <= nextGroundH) {
            if (!isWalkablePoint(b.x, b.z)) {
              findNearestBeach(b.x, b.z, beachPos);
              b.x = beachPos.x;
              b.z = beachPos.z;
            }
            collision.resolve(b.x, b.z, b.x, b.z, b.colRadius, resolvedPos);
            b.x = resolvedPos.x;
            b.z = resolvedPos.z;
            b.y = getTerrainHeight(b.x, b.z);
            b.vx = 0;
            b.vz = 0;
            b.vy = 0;
            b.dropState = 'grounded';
            b.aiState = 'LOOT';
            b.poiCenter.x = b.x;
            b.poiCenter.z = b.z;
            b.roamPoint.x = b.x;
            b.roamPoint.z = b.z;
            b.stuckCheckX = b.x;
            b.stuckCheckZ = b.z;
            b.landingTimer = 0.35;
            b.postLandPeaceTimer = 10.0;
            b.parachute.setVisible(false);
            if (
              (b.x - focusX) * (b.x - focusX) + (b.z - focusZ) * (b.z - focusZ) <
              64 * 64
            ) {
              particles?.emitLandingDust(b.x, b.y, b.z);
              _sfxPos.x = b.x;
              _sfxPos.y = b.y;
              _sfxPos.z = b.z;
              _sfxPos.isPlayer = false;
              gameEvents.emit(GAME_EVENTS.MOVE_LAND, _sfxPos);
            }
          }

          b.mesh.position.set(b.x, b.y, b.z);
          b.mesh.rotation.y = b.yaw;

          if (b.dropState === 'parachute') {
            b.parachute.updateSway(elapsed, b.swayPhase, b.vx / 12, b.vz / 12);
          }

          const distSqAir = (b.x - focusX) * (b.x - focusX) + (b.z - focusZ) * (b.z - focusZ);
          const airVisible = distSqAir < botAirCullSq;
          if (!airVisible) {
            b.mesh.visible = false;
            b.nameSprite.visible = false;
            b.hpBarGroup.visible = false;
            b.model.setShadowCasting(false);
            continue;
          }

          let airOffScreen = false;
          if (hasHorizCam) {
            const toX = b.x - camPosX;
            const toZ = b.z - camPosZ;
            const camDSq = toX * toX + toZ * toZ;
            if (camDSq > 12 * 12) {
              const invD = 1 / Math.sqrt(camDSq);
              airOffScreen = (toX * camFwdX + toZ * camFwdZ) * invD < 0.12;
            }
          }

          b.mesh.visible = true;
          b.nameSprite.visible = !airOffScreen && distSqAir < 44 * 44;
          b.hpBarGroup.visible = false;
          const airLod =
            distSqAir < nearLodDistSq ? 'near' : distSqAir < midLodDistSq ? 'mid' : 'far';
          b.model.setLod(airLod);
          b.model.setShadowCasting(false);
          b.model.setOutlineVisible(false, false);

          const airAnimStride = airOffScreen ? 8 : airLod === 'near' ? 2 : 4;
          b.animAccumDt += dt;
          if ((frameCount + b.id) % airAnimStride === 0) {
            const effAirDt = b.animAccumDt;
            b.animAccumDt = 0;
            b.model.updateAnimation(effAirDt, {
              speedRatio: 0,
              isFiring: false,
              isDead: false,
              dropState: b.dropState,
            });
          }
          continue;
        }

        // 2. Grounded Phase 5B Combat AI with distance-tiered frame throttling
        if (b.landingTimer > 0) {
          b.landingTimer = Math.max(0, b.landingTimer - dt);
        }
        if (b.combatIndicatorTimer > 0) {
          b.combatIndicatorTimer = Math.max(0, b.combatIndicatorTimer - dt);
        }

        const distSq = (b.x - focusX) * (b.x - focusX) + (b.z - focusZ) * (b.z - focusZ);
        const isDeadGone = b.isDead && b.deathAnimTimer <= 0;

        if (isDeadGone) {
          b.mesh.visible = false;
          b.nameSprite.visible = false;
          b.hpBarGroup.visible = false;
          continue;
        }

        // Far AI updates every 5th frame; mid every 3rd; near every frame
        let stride = 1;
        if (distSq > 95 * 95) stride = 5;
        else if (distSq > 45 * 45) stride = 3;

        b.accumulatedDt += dt;
        const shouldTickAi = stride === 1 || (frameCount + b.id) % stride === 0;
        if (shouldTickAi) {
          const effDt = b.accumulatedDt;
          b.accumulatedDt = 0;
          updateBotBrain(b, effDt, aiContext);
        }

        // Distance culling for mesh, LOD, animation, name tag, HP bar, shadows, and outlines
        const isVisible = distSq < botCullSq && !(b.isDead && b.deathAnimTimer <= 0);
        if (!isVisible) {
          b.mesh.visible = false;
          b.nameSprite.visible = false;
          b.hpBarGroup.visible = false;
          b.model.setShadowCasting(false);
          continue;
        }

        b.mesh.visible = true;
        const charLod = distSq < nearLodDistSq ? 'near' : distSq < midLodDistSq ? 'mid' : 'far';
        b.model.setLod(charLod);

        let isOffScreen = false;
        let isBehindCamera = false;
        if (hasHorizCam) {
          const toX = b.x - camPosX;
          const toZ = b.z - camPosZ;
          const camDSq = toX * toX + toZ * toZ;
          if (camDSq > 10 * 10) {
            const invD = 1 / Math.sqrt(camDSq);
            const fwdDot = (toX * camFwdX + toZ * camFwdZ) * invD;
            isOffScreen = fwdDot < 0.16;
            isBehindCamera = camDSq > 14 * 14 && fwdDot < -0.35;
          }
        }

        b.model.setShadowCasting(false);
        if (
          maxBotShadows > 0 &&
          !b.isDead &&
          charLod !== 'far' &&
          distSq < botShadowDistSq &&
          !isBehindCamera
        ) {
          _shadowCandidateIdx[shadowCandidateCount] = i;
          _shadowCandidateDistSq[shadowCandidateCount] = distSq;
          shadowCandidateCount += 1;
        }

        const nearOutline = !isOffScreen && !b.isDead && charLod !== 'far' && distSq < 46 * 46;
        b.model.setOutlineVisible(
          nearOutline && graphicsCfg.characterOutlines,
          nearOutline && graphicsCfg.propOutlines
        );

        const showUi = !isOffScreen && !b.isDead && distSq < 34 * 34;
        b.nameSprite.visible = showUi;
        b.hpBarGroup.visible = showUi && distSq < 26 * 26;

        if (showUi) {
          b.nameTag.setDebugState('');
          if (b.hpBarGroup.visible) {
            b.hpBarGroup.quaternion.copy(camera.quaternion);
          }
        }

        if (!b.isDead) {
          let animStride;
          if (isOffScreen) {
            animStride = 8;
          } else if (charLod === 'near') {
            animStride = 1;
          } else if (charLod === 'mid') {
            animStride = graphicsCfg.id === 'low' ? 3 : 2;
          } else {
            animStride = graphicsCfg.id === 'low' ? 6 : distSq > 64 * 64 ? 5 : 3;
          }

          b.animAccumDt += dt;
          if (animStride === 1 || (frameCount + b.id) % animStride === 0) {
            const effAnimDt = b.animAccumDt;
            b.animAccumDt = 0;

            const speed = Math.hypot(b.vx, b.vz);
            const animSpeedRatio = clamp(speed / b.maxSpeed, 0, 1);

            let lookYaw = (b.aimYaw - b.yaw + Math.PI) % (Math.PI * 2);
            if (lookYaw < 0) lookYaw += Math.PI * 2;
            lookYaw -= Math.PI;
            const activeDef = b.getActiveWeaponDef();
            const reloadProgress =
              b.isReloading && activeDef && activeDef.reloadTime > 0
                ? 1 - b.reloadTimer / activeDef.reloadTime
                : 0;
            const stepTriggered = b.model.updateAnimation(effAnimDt, {
              speedRatio: animSpeedRatio,
              isFiring: b.isFiring,
              isDead: false,
              isReloading: b.isReloading,
              reloadProgress,
              dropState: 'grounded',
              landingRatio: b.landingTimer > 0 ? b.landingTimer / 0.35 : 0,
              lookYaw,
            });
            if (stepTriggered && distSq < 26 * 26) {
              _sfxPos.x = b.x;
              _sfxPos.y = b.y;
              _sfxPos.z = b.z;
              _sfxPos.isPlayer = false;
              _sfxPos.surface = collision.getGroundSurface(b.x, b.z);
              gameEvents.emit(GAME_EVENTS.MOVE_FOOTSTEP, _sfxPos);
              recordSoundEvent(b.x, b.z, 10.5, false, b, 0.85);
            }
          }
        }
      }

      // Enable shadow casting only on the nearest `maxBotShadows` visible bots
      if (shadowCandidateCount > 0 && maxBotShadows > 0) {
        if (shadowCandidateCount <= maxBotShadows) {
          for (let k = 0; k < shadowCandidateCount; k += 1) {
            bots[_shadowCandidateIdx[k]].model.setShadowCasting(true);
          }
        } else {
          for (let pick = 0; pick < maxBotShadows; pick += 1) {
            let bestPos = pick;
            let bestDist = _shadowCandidateDistSq[pick];
            for (let k = pick + 1; k < shadowCandidateCount; k += 1) {
              if (_shadowCandidateDistSq[k] < bestDist) {
                bestDist = _shadowCandidateDistSq[k];
                bestPos = k;
              }
            }
            if (bestPos !== pick) {
              const tmpIdx = _shadowCandidateIdx[pick];
              const tmpD = _shadowCandidateDistSq[pick];
              _shadowCandidateIdx[pick] = _shadowCandidateIdx[bestPos];
              _shadowCandidateDistSq[pick] = _shadowCandidateDistSq[bestPos];
              _shadowCandidateIdx[bestPos] = tmpIdx;
              _shadowCandidateDistSq[bestPos] = tmpD;
            }
            bots[_shadowCandidateIdx[pick]].model.setShadowCasting(true);
          }
        }
      }

      syncBulletInstances();
    },

    dispose() {
      unsubPlayerFire();
      unsubPlayerGrenade();
      unsubPlayerStep();
      scene.remove(bulletInstMesh);
      bulletInstMesh.dispose();
      disposeToonMaterial(grenadeMat);
      for (let i = 0; i < bots.length; i += 1) {
        bots[i].dispose();
      }
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}
