import {
  DIFFICULTY_PROFILES,
  computeBotReactionDelay,
  getWeaponDesirability,
} from '../data/difficulty.js';
import { WEAPONS } from '../data/weapons.js';
import { ZONE_INITIAL_RADIUS } from '../data/zoneConfig.js';
import { clamp, damp, dampAngle } from '../utils/math.js';
import { MAP_ZONES } from '../world/mapData.js';
import { getTerrainHeight, isWalkablePoint } from '../world/terrain.js';

const MEDKIT_CHANNEL_TIME = 3.0;
const MEDKIT_HEAL_AMOUNT = 50;

// Pre-allocated scratch buffers (zero GC in AI update)
const _resolvedPos = { x: 0, z: 0 };
const _coverPos = { x: 0, z: 0 };
const _steerOut = { x: 0, z: 0 };
const AVOID_ANGLES = [0, 0.65, -0.65, 1.3, -1.3, 2.0, -2.0];

function isPointBlockedForNav(x, z, collision, pad = 0.72) {
  if (
    x < collision.minX + 2 ||
    x > collision.maxX - 2 ||
    z < collision.minZ + 2 ||
    z > collision.maxZ - 2
  ) {
    return true;
  }
  if (collision.hasWater) {
    if (getTerrainHeight(x, z) < collision.minWalkableHeight + 0.35) {
      return true;
    }
  } else if (!isWalkablePoint(x, z)) {
    return true;
  }
  for (let i = 0; i < collision.circles.length; i += 1) {
    const c = collision.circles[i];
    const r = c.radius + pad;
    const dx = x - c.x;
    const dz = z - c.z;
    if (dx * dx + dz * dz < r * r) return true;
  }
  for (let i = 0; i < collision.boxes.length; i += 1) {
    const b = collision.boxes[i];
    const relX = x - b.x;
    const relZ = z - b.z;
    const lx = relX * b.cos - relZ * b.sin;
    const lz = relX * b.sin + relZ * b.cos;
    if (Math.abs(lx) < b.halfW + pad && Math.abs(lz) < b.halfD + pad) {
      return true;
    }
  }
  return false;
}

/**
 * Probes look-ahead angles to steer smoothly around buildings, trees, rocks, and water.
 */
function computeAvoidanceSteer(bot, dirX, dirZ, collision, out) {
  const baseAngle = Math.atan2(dirX, dirZ);

  for (let i = 0; i < AVOID_ANGLES.length; i += 1) {
    const ang = baseAngle + AVOID_ANGLES[i];
    const sx = Math.sin(ang);
    const sz = Math.cos(ang);
    if (
      !isPointBlockedForNav(bot.x + sx * 2.2, bot.z + sz * 2.2, collision) &&
      !isPointBlockedForNav(bot.x + sx * 4.0, bot.z + sz * 4.0, collision)
    ) {
      out.x = sx;
      out.z = sz;
      return;
    }
  }

  // Fallback: steer gently inland toward island center (0, 0)
  const centerLen = Math.hypot(bot.x, bot.z) || 1;
  out.x = -bot.x / centerLen;
  out.z = -bot.z / centerLen;
}

function pickRoamWaypoint(bot, collision, mapConfig = null) {
  const pois = mapConfig?.pois && mapConfig.pois.length > 0 ? mapConfig.pois : MAP_ZONES;
  const isCompact = mapConfig && mapConfig.id !== 'island';
  // Stay near landing POI most of the time, or drift to another POI occasionally
  const roamWide = ((bot.id + Math.floor(bot.roamWaitTimer * 10)) % 4) === 0;
  const anchor = roamWide
    ? pois[(bot.id + Math.floor(Math.abs(bot.x + bot.z))) % pois.length]
    : bot.poiCenter;

  const minX = collision.minX + 4;
  const maxX = collision.maxX - 4;
  const minZ = collision.minZ + 4;
  const maxZ = collision.maxZ - 4;
  const maxSpread = isCompact ? 14 : 24;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const ang = ((bot.id * 1.7 + attempt * 1.05 + bot.x * 0.07) % (Math.PI * 2));
    const dist = (isCompact ? 4 : 6) + ((attempt * 7 + bot.id * 3) % maxSpread);
    const wx = clamp(anchor.x + Math.cos(ang) * dist, minX, maxX);
    const wz = clamp(anchor.z + Math.sin(ang) * dist, minZ, maxZ);
    if (!isPointBlockedForNav(wx, wz, collision)) {
      bot.roamPoint.x = wx;
      bot.roamPoint.z = wz;
      return;
    }
  }

  bot.roamPoint.x = clamp(anchor.x * 0.85, minX, maxX);
  bot.roamPoint.z = clamp(anchor.z * 0.85, minZ, maxZ);
}

/**
 * Finds best nearby ground loot item for this bot (prefers landing POI vicinity).
 */
function findBestLootForBot(bot, lootManager, maxDist) {
  const items = lootManager.items;
  const hasWeapon = bot.hasAnyWeapon();
  const maxDistSq = maxDist * maxDist;

  let bestItem = null;
  let bestScore = -Infinity;

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item.active) continue;
    if (!bot.wantsLootItem(item)) continue;

    const dx = item.x - bot.x;
    const dz = item.z - bot.z;
    const dSq = dx * dx + dz * dz;
    if (dSq > maxDistSq) continue;

    const dist = Math.sqrt(dSq);
    let score = 40 - dist * 1.15;

    if (item.kind === 'weapon') {
      score += (hasWeapon ? 18 : 65) + getWeaponDesirability(item.subType) * 0.45;
    } else if (item.kind === 'medkit') {
      score += bot.health < 75 ? 36 : 16;
    } else if (item.kind === 'ammo') {
      score += 24;
    } else if (item.kind === 'grenade') {
      score += 12;
    }

    // Slight preference for loot near the bot's landing POI
    const pdx = item.x - bot.poiCenter.x;
    const pdz = item.z - bot.poiCenter.z;
    if (pdx * pdx + pdz * pdz < 42 * 42) {
      score += 10;
    }

    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestItem;
}

const WEAPON_ERR_SCALE = {
  pistol: 1.05,
  smg: 1.18,
  shotgun: 1.28,
  rifle: 1.0,
  sniper: 0.84,
};

function computeDynamicAimSpread(bot, profile, weaponDef, targetDist, targetActor) {
  const range = Math.max(8, weaponDef?.range || 24);
  const distNorm = targetDist / range;
  const distMult =
    0.45 + distNorm * 1.15 + (distNorm > 0.55 ? (distNorm - 0.55) * 1.1 : 0);

  let tvx = 0;
  let tvz = 0;
  if (targetActor) {
    if (targetActor.isPlayer) {
      tvx = targetActor.velX || 0;
      tvz = targetActor.velZ || 0;
    } else {
      tvx = targetActor.vx || 0;
      tvz = targetActor.vz || 0;
    }
  }
  const targetSpeed = Math.hypot(tvx, tvz);
  const moveMult = 1 + Math.min(0.45, targetSpeed * 0.025);
  const weaponMult = WEAPON_ERR_SCALE[weaponDef?.id] ?? 1.0;

  const focusRate = bot.skillProfile?.focusRate || 1.0;
  const focusMult = clamp(1.25 - bot.aimFocusTime * 0.11 * focusRate, 0.52, 1.25);
  const errMult = bot.skillProfile?.aimErrorMult || 1.0 / bot.skillFactor;

  return profile.aimSpread * errMult * distMult * moveMult * weaponMult * focusMult;
}

function getBurstConfig(weaponId) {
  if (weaponId === 'smg') return { minShots: 4, maxShots: 7, pauseBase: 0.72 };
  if (weaponId === 'rifle') return { minShots: 3, maxShots: 5, pauseBase: 0.84 };
  if (weaponId === 'pistol') return { minShots: 2, maxShots: 4, pauseBase: 0.78 };
  if (weaponId === 'shotgun') return { minShots: 1, maxShots: 2, pauseBase: 0.95 };
  return { minShots: 1, maxShots: 1, pauseBase: 1.05 };
}

/**
 * Staggered line-of-sight + ~110-deg vision cone + hearing perception check.
 */
function updateVision(bot, actors, collision, profile, soundEvents = null) {
  const range = profile.visionRange;
  const fwdX = Math.sin(bot.yaw);
  const fwdZ = Math.cos(bot.yaw);
  const cosHalfFov = Math.cos(profile.fovHalfAngle);

  let bestTarget = null;
  let bestScore = Infinity;

  for (let i = 0; i < actors.length; i += 1) {
    const other = actors[i];
    if (other === bot || other.isDead || other.dropState !== 'grounded') continue;

    const ox = other.isPlayer ? other.position.x : other.x;
    const oz = other.isPlayer ? other.position.z : other.z;
    const dx = ox - bot.x;
    const dz = oz - bot.z;
    const dSq = dx * dx + dz * dz;
    if (dSq > range * range || dSq < 0.01) continue;

    const dist = Math.sqrt(dSq);
    const dirX = dx / dist;
    const dirZ = dz / dist;
    const dot = dirX * fwdX + dirZ * fwdZ;

    // ~110-degree vision cone; 360 awareness only at close proximity (< 6.5m) or when recently hit
    if (dist > 6.5 && dot < cosHalfFov && bot.recentDamageTimer <= 0) {
      continue;
    }

    // Full LOS check (buildings, rocks, trees) — no wallhack
    if (collision.isLineBlocked(bot.x, bot.z, ox, oz, true)) {
      continue;
    }

    // Prevent all bots from piling onto the same target: penalize heavily contested targets
    let attackersOnTarget = 0;
    for (let k = 0; k < actors.length; k += 1) {
      const peer = actors[k];
      if (peer !== bot && !peer.isDead && peer.targetActor === other) {
        attackersOnTarget += 1;
      }
    }
    const dogpilePenalty = attackersOnTarget >= 2 ? (attackersOnTarget - 1) * 18 : 0;

    const score = dist + other.health * 0.06 + dogpilePenalty;
    if (score < bestScore) {
      bestScore = score;
      bestTarget = other;
    }
  }

  if (bestTarget) {
    if (bestTarget !== bot.targetActor || bot.timeSinceSawTarget > 2.2) {
      bot.reactionTimer = computeBotReactionDelay(profile, bot.skillTier);
      bot.aimFocusTime = 0;
      bot.burstShotsRemaining = 0;
      bot.burstPauseTimer = 0;
    }
    bot.targetActor = bestTarget;
    bot.lastKnownTargetX = bestTarget.isPlayer ? bestTarget.position.x : bestTarget.x;
    bot.lastKnownTargetZ = bestTarget.isPlayer ? bestTarget.position.z : bestTarget.z;
    bot.timeSinceSawTarget = 0;
  } else if (soundEvents && soundEvents.length > 0 && bot.postLandPeaceTimer <= 0) {
    // Hearing scan for gunshots, explosions & nearby footsteps
    let bestSoundDistSq = Infinity;
    let heardEvent = null;
    for (let i = 0; i < soundEvents.length; i += 1) {
      const ev = soundEvents[i];
      if (!ev.active || ev.sourceActor === bot) continue;
      const dx = ev.x - bot.x;
      const dz = ev.z - bot.z;
      const dSq = dx * dx + dz * dz;
      const hearRad = ev.radius;
      if (dSq <= hearRad * hearRad) {
        const weightedSq = ev.isGunshot ? dSq * 0.65 : dSq;
        if (weightedSq < bestSoundDistSq) {
          bestSoundDistSq = weightedSq;
          heardEvent = ev;
        }
      }
    }
    if (heardEvent) {
      bot.heardThreatTimer = heardEvent.isGunshot ? 3.2 : 1.8;
      bot.heardThreatX = heardEvent.x;
      bot.heardThreatZ = heardEvent.z;
      bot.heardThreatIsGunshot = heardEvent.isGunshot;
    }
  }
}

function getActorCoords(actor, out) {
  if (actor.isPlayer) {
    out.x = actor.position.x;
    out.z = actor.position.z;
  } else {
    out.x = actor.x;
    out.z = actor.z;
  }
}

const _targetCoords = { x: 0, z: 0 };

/**
 * Updates one grounded bot's AI state machine, movement, collision, and combat actions.
 *
 * @param {import('../entities/Bot.js').Bot} bot
 * @param {number} dt - Effective accumulated dt for this bot
 * @param {object} ctx
 * @param {Array<object>} ctx.actors - [playerController, ...bots]
 * @param {import('../world/collision.js').CollisionSystem} ctx.collision
 * @param {ReturnType<import('../world/Loot.js').createLootManager>} ctx.loot
 * @param {ReturnType<import('../systems/ZoneSystem.js').createZoneSystem> | null} [ctx.zone]
 * @param {string} ctx.difficultyId
 * @param {(bot: any, shotYaw: number, weaponDef: any) => void} ctx.fireWeapon
 * @param {(bot: any, tx: number, tz: number) => void} ctx.throwGrenade
 */
export function updateBotBrain(bot, dt, ctx) {
  const {
    actors,
    collision,
    loot,
    zone = null,
    soundEvents = null,
    mapConfig = null,
    difficultyId,
    fireWeapon,
    throwGrenade,
  } = ctx;
  const profile = DIFFICULTY_PROFILES[difficultyId] || DIFFICULTY_PROFILES.normal;

  // 0. Handle DEAD fall animation & loot drop
  if (bot.isDead) {
    if (!bot.lootDropped) {
      bot.dropLootOnDeath(loot);
    }
    if (bot.deathAnimTimer > 0) {
      bot.deathAnimTimer = Math.max(0, bot.deathAnimTimer - dt);
      bot.model.updateAnimation(dt, { speedRatio: 0, isFiring: false, isDead: true });
      if (bot.deathAnimTimer <= 0) {
        bot.mesh.visible = false;
      }
    }
    return;
  }

  // Cooldowns & timers
  if (bot.fireCooldown > 0) bot.fireCooldown = Math.max(0, bot.fireCooldown - dt);
  if (bot.grenadeCooldown > 0) bot.grenadeCooldown = Math.max(0, bot.grenadeCooldown - dt);
  if (bot.recentDamageTimer > 0) bot.recentDamageTimer = Math.max(0, bot.recentDamageTimer - dt);
  if (bot.ignoreLootTimer > 0) bot.ignoreLootTimer = Math.max(0, bot.ignoreLootTimer - dt);
  if (bot.escapeTimer > 0) bot.escapeTimer = Math.max(0, bot.escapeTimer - dt);
  if (bot.postLandPeaceTimer > 0) bot.postLandPeaceTimer = Math.max(0, bot.postLandPeaceTimer - dt);
  if (bot.heardThreatTimer > 0) bot.heardThreatTimer = Math.max(0, bot.heardThreatTimer - dt);
  if (bot.burstPauseTimer > 0) bot.burstPauseTimer = Math.max(0, bot.burstPauseTimer - dt);

  bot.timeSinceSawTarget += dt;
  bot.strafeFlipTimer -= dt;
  if (bot.strafeFlipTimer <= 0) {
    bot.strafeSign *= -1;
    bot.strafeFlipTimer = 1.2 + ((bot.id * 17) % 10) * 0.14;
  }

  // Reload progression
  if (bot.isReloading) {
    bot.reloadTimer -= dt;
    if (bot.reloadTimer <= 0) {
      bot.isReloading = false;
      const slot = bot.getActiveSlot();
      if (slot) {
        const def = WEAPONS[slot.id];
        const avail = bot.ammoReserve[def.ammoType] || 0;
        const needed = def.magSize - slot.ammo;
        const loaded = Math.min(needed, avail);
        slot.ammo += loaded;
        bot.ammoReserve[def.ammoType] = avail - loaded;
      }
    }
  }

  // Validate current target
  if (
    bot.targetActor &&
    (bot.targetActor.isDead || bot.targetActor.dropState !== 'grounded')
  ) {
    bot.targetActor = null;
    bot.timeSinceSawTarget = 99;
  }

  // Staggered vision + hearing scan
  bot.visionTimer -= dt;
  if (bot.visionTimer <= 0) {
    bot.visionTimer = 0.22 + (bot.id % 4) * 0.03;
    updateVision(bot, actors, collision, profile, soundEvents);
  }

  // Staggered safe-zone check (5 Hz staggered across bots, zero allocations)
  bot.zoneTimer -= dt;
  if (bot.zoneTimer <= 0) {
    bot.zoneTimer = 0.2 + (bot.id % 5) * 0.03;
    if (zone && zone.isActive) {
      bot.isOutsideZone = zone.isPointOutside(bot.x, bot.z, 0);
      const nearStormRim = zone.isPointOutside(bot.x, bot.z, 3.5);
      const zoneComing = zone.isShrinking || zone.timeRemaining < 24;
      const outsideNext = zone.hasNextCircle && zone.isPointOutsideNext(bot.x, bot.z, 5.5);
      bot.needsZoneRun = nearStormRim || (zoneComing && outsideNext);
      if (bot.needsZoneRun) {
        const useNext = zone.hasNextCircle;
        bot.zoneTargetX = useNext ? zone.nextCenter.x : zone.currentCenter.x;
        bot.zoneTargetZ = useNext ? zone.nextCenter.z : zone.currentCenter.z;
        bot.targetLoot = null;
      }
    } else {
      bot.isOutsideZone = false;
      bot.needsZoneRun = false;
    }
  }

  // Aggression rises smoothly as the safe zone shrinks
  const zoneInitRadius = zone?.initialRadius || ZONE_INITIAL_RADIUS;
  const zoneShrink =
    zone && zone.isActive
      ? clamp(1 - zone.currentRadius / zoneInitRadius, 0, 1)
      : 0;
  const effAggression = clamp(profile.aggression + zoneShrink * 0.28, 0.25, 0.98);

  // Ensure best weapon with ammo is active
  const activeSlot = bot.getActiveSlot();
  if (!activeSlot || !bot.hasUsableAmmo(activeSlot)) {
    bot.equipBestWeapon();
  }
  const armedSlot = bot.getActiveSlot();
  const hasUsableGun = bot.hasUsableAmmo(armedSlot);
  const weaponDef = armedSlot ? WEAPONS[armedSlot.id] : null;
  const totalAmmo = armedSlot ? bot.getTotalWeaponAmmo(armedSlot) : 0;
  const lowAmmoCutoff = weaponDef && (weaponDef.id === 'shotgun' || weaponDef.id === 'sniper') ? 3 : 8;
  const isLowAmmo = !hasUsableGun || totalAmmo < lowAmmoCutoff;
  const peaceActive = bot.postLandPeaceTimer > 0;

  // Target info (true LOS across buildings, rocks, and trees)
  let hasTarget = false;
  let targetDist = Infinity;
  let targetBlocked = true;
  if (bot.targetActor) {
    getActorCoords(bot.targetActor, _targetCoords);
    targetDist = Math.hypot(_targetCoords.x - bot.x, _targetCoords.z - bot.z);
    targetBlocked = collision.isLineBlocked(bot.x, bot.z, _targetCoords.x, _targetCoords.z, true);
    if (!targetBlocked) {
      bot.lastKnownTargetX = _targetCoords.x;
      bot.lastKnownTargetZ = _targetCoords.z;
      bot.timeSinceSawTarget = 0;
    }
    hasTarget = bot.timeSinceSawTarget < 4.2;
  }

  // === STATE MACHINE TRANSITIONS ===
  const threatX = hasTarget
    ? bot.lastKnownTargetX
    : bot.heardThreatTimer > 0
      ? bot.heardThreatX
      : bot.lastThreatX;
  const threatZ = hasTarget
    ? bot.lastKnownTargetZ
    : bot.heardThreatTimer > 0
      ? bot.heardThreatZ
      : bot.lastThreatZ;

  // 1. Medkit heal check (inside cover/safe, or outside zone when low HP and survivable)
  const safeToHeal = !hasTarget || targetBlocked || targetDist > 16;
  const zoneDps = zone ? zone.currentDps : 0;
  const canHealOutsideZone =
    bot.isOutsideZone &&
    bot.health <= 58 &&
    (zoneDps <= 12 || bot.health > zoneDps * 3.1);

  if (
    bot.medkitCount > 0 &&
    (bot.health <= profile.healHpThreshold || canHealOutsideZone) &&
    (safeToHeal || bot.aiState === 'HEAL') &&
    (!hasTarget || targetDist > 9)
  ) {
    bot.aiState = 'HEAL';
  } else if (
    bot.medkitCount > 0 &&
    bot.health <= profile.healHpThreshold &&
    hasTarget &&
    !targetBlocked &&
    bot.coverTimer <= 0 &&
    !bot.needsZoneRun &&
    collision.findNearestCover(bot.x, bot.z, threatX, threatZ, 16, _coverPos)
  ) {
    // Retreat to nearest rock/wall/tree cover before healing
    bot.coverPoint.x = _coverPos.x;
    bot.coverPoint.z = _coverPos.z;
    bot.coverTimer = 2.6;
    bot.aiState = 'COVER';
  } else if (
    bot.health <= profile.fleeHpThreshold &&
    (hasTarget || bot.recentDamageTimer > 0) &&
    bot.medkitCount === 0 &&
    !bot.isOutsideZone
  ) {
    bot.aiState = 'FLEE';
  } else if (
    (!hasUsableGun || (isLowAmmo && targetDist > 8)) &&
    hasTarget &&
    targetDist < 17 &&
    !bot.isOutsideZone
  ) {
    bot.aiState = 'FLEE';
  } else if (
    bot.needsZoneRun &&
    (peaceActive ||
      bot.isOutsideZone ||
      !hasTarget ||
      targetBlocked ||
      isLowAmmo ||
      targetDist > (weaponDef?.range || 16) * 0.9)
  ) {
    // ZONE_RUN priority sits above LOOT and ROAM; still fight visible enemies inside the safe circle
    bot.aiState = 'ZONE_RUN';
  } else if (
    hasUsableGun &&
    (bot.recentDamageTimer > 0.7 || (bot.isReloading && hasTarget && !targetBlocked)) &&
    (bot.isReloading || bot.health < 62 || bot.burstPauseTimer > 0.45) &&
    bot.coverTimer <= 0 &&
    !bot.needsZoneRun &&
    collision.findNearestCover(bot.x, bot.z, threatX, threatZ, 16, _coverPos)
  ) {
    bot.coverPoint.x = _coverPos.x;
    bot.coverPoint.z = _coverPos.z;
    bot.coverTimer = 2.4;
    bot.aiState = 'COVER';
  } else if (bot.aiState === 'COVER' && bot.coverTimer > 0 && !bot.needsZoneRun) {
    bot.coverTimer -= dt;
    if (bot.coverTimer <= 0 && bot.medkitCount > 0 && bot.health <= profile.healHpThreshold) {
      bot.aiState = 'HEAL';
    }
  } else if (
    !bot.needsZoneRun &&
    (isLowAmmo ||
      (!hasTarget && (peaceActive || !bot.weaponSlots[1] || totalAmmo < 14)))
  ) {
    bot.aiState = 'LOOT';
  } else if (!peaceActive && hasTarget && weaponDef && !isLowAmmo) {
    if (!targetBlocked && targetDist <= weaponDef.range * 1.02) {
      bot.aiState = 'ATTACK';
    } else if (!bot.needsZoneRun && (effAggression > 0.34 || targetDist < 26)) {
      bot.aiState = 'CHASE';
    } else {
      bot.aiState = bot.needsZoneRun ? 'ZONE_RUN' : 'ROAM';
    }
  } else {
    bot.aiState = bot.needsZoneRun ? 'ZONE_RUN' : 'ROAM';
  }

  // Decay aim focus outside active unobstructed engagement
  if (bot.aiState !== 'ATTACK' || targetBlocked || bot.reactionTimer > 0) {
    bot.aimFocusTime = Math.max(0, bot.aimFocusTime - dt * 1.5);
  }

  // Clear firing unless in ATTACK
  bot.isFiring = false;

  // === STATE ACTIONS & DESIRED VELOCITY ===
  let wantMove = false;
  let desiredDirX = 0;
  let desiredDirZ = 0;
  let moveSpeedScale = 1.0;
  let lookAtTarget = false;

  if (bot.aiState === 'HEAL') {
    if (!bot.isChannelingMedkit) {
      bot.isChannelingMedkit = true;
      bot.medkitTimer = MEDKIT_CHANNEL_TIME;
    } else {
      bot.medkitTimer -= dt;
      if (bot.medkitTimer <= 0) {
        bot.isChannelingMedkit = false;
        if (bot.medkitCount > 0) {
          bot.medkitCount -= 1;
          bot.health = Math.min(bot.maxHealth, bot.health + MEDKIT_HEAL_AMOUNT);
          bot.syncHpBar();
        }
        bot.aiState = hasTarget && hasUsableGun ? 'CHASE' : 'ROAM';
      }
    }
  } else {
    bot.isChannelingMedkit = false;
  }

  if (bot.aiState === 'LOOT') {
    if (
      (!bot.targetLoot || !bot.targetLoot.active || !bot.wantsLootItem(bot.targetLoot)) &&
      bot.ignoreLootTimer <= 0
    ) {
      bot.targetLoot = findBestLootForBot(bot, loot, hasUsableGun ? 24 : 52);
    }

    if (bot.targetLoot && bot.targetLoot.active) {
      const dx = bot.targetLoot.x - bot.x;
      const dz = bot.targetLoot.z - bot.z;
      const d = Math.hypot(dx, dz);
      if (d <= 2.35) {
        bot.pickupItem(bot.targetLoot, loot);
        bot.targetLoot = null;
      } else {
        wantMove = true;
        desiredDirX = dx / d;
        desiredDirZ = dz / d;
      }
    } else {
      // No immediate loot found -> roam toward nearest POI to find loot
      bot.aiState = 'ROAM';
    }
  }

  if (bot.aiState === 'ZONE_RUN') {
    const dx = bot.zoneTargetX - bot.x;
    const dz = bot.zoneTargetZ - bot.z;
    const d = Math.hypot(dx, dz) || 1;
    wantMove = true;
    desiredDirX = dx / d;
    desiredDirZ = dz / d;
    moveSpeedScale = 1.05;

    // Update roaming anchor toward safe zone center so bot doesn't drift back out once safe
    bot.poiCenter.x = bot.zoneTargetX;
    bot.poiCenter.z = bot.zoneTargetZ;

    // Opportunistic suppressive shots while running into safe circle
    if (
      !peaceActive &&
      !isLowAmmo &&
      hasTarget &&
      !targetBlocked &&
      weaponDef &&
      armedSlot &&
      targetDist <= weaponDef.range * 0.85
    ) {
      lookAtTarget = true;
      if (armedSlot.ammo <= 0) {
        bot.startReload();
      } else if (bot.reactionTimer > 0) {
        bot.reactionTimer = Math.max(0, bot.reactionTimer - dt);
      } else if (!bot.isReloading && bot.fireCooldown <= 0 && bot.burstPauseTimer <= 0) {
        const baseYaw = Math.atan2(_targetCoords.x - bot.x, _targetCoords.z - bot.z);
        const spread = computeDynamicAimSpread(bot, profile, weaponDef, targetDist, bot.targetActor);
        const shotYaw = baseYaw + (Math.random() - 0.5) * 2 * spread;
        bot.aimYaw = shotYaw;
        bot.isFiring = true;
        fireWeapon(bot, shotYaw, weaponDef);
        bot.fireCooldown = (1 / weaponDef.fireRate) * 1.45;
        if (armedSlot.ammo <= 0) bot.startReload();
      }
    }
  } else if (bot.aiState === 'ROAM') {
    if (bot.heardThreatTimer > 0 && !peaceActive && hasUsableGun && !isLowAmmo && bot.heardThreatIsGunshot) {
      const hdx = bot.heardThreatX - bot.x;
      const hdz = bot.heardThreatZ - bot.z;
      const hd = Math.hypot(hdx, hdz);
      if (hd > 6 && effAggression > 0.45) {
        wantMove = true;
        desiredDirX = hdx / hd;
        desiredDirZ = hdz / hd;
        moveSpeedScale = 0.88;
      } else {
        bot.yaw = dampAngle(bot.yaw, Math.atan2(hdx, hdz), 7, dt);
      }
    } else {
      const dx = bot.roamPoint.x - bot.x;
      const dz = bot.roamPoint.z - bot.z;
      const d = Math.hypot(dx, dz);
      if (d < 3.0) {
        bot.roamWaitTimer -= dt;
        if (bot.roamWaitTimer <= 0) {
          pickRoamWaypoint(bot, collision, mapConfig);
          bot.roamWaitTimer = 0.8 + (bot.id % 3) * 0.4;
        }
      } else {
        wantMove = true;
        desiredDirX = dx / d;
        desiredDirZ = dz / d;
        moveSpeedScale = 0.78;
      }
    }
  } else if (bot.aiState === 'FLEE') {
    const awayX = bot.x - threatX;
    const awayZ = bot.z - threatZ;
    const d = Math.hypot(awayX, awayZ) || 1;
    wantMove = true;
    desiredDirX = awayX / d;
    desiredDirZ = awayZ / d;
    moveSpeedScale = 1.05;
  } else if (bot.aiState === 'COVER') {
    const dx = bot.coverPoint.x - bot.x;
    const dz = bot.coverPoint.z - bot.z;
    const d = Math.hypot(dx, dz);
    if (d > 1.3) {
      wantMove = true;
      desiredDirX = dx / d;
      desiredDirZ = dz / d;
    }
  } else if (bot.aiState === 'CHASE') {
    const dx = bot.lastKnownTargetX - bot.x;
    const dz = bot.lastKnownTargetZ - bot.z;
    const d = Math.hypot(dx, dz);
    if (d > 1.2) {
      wantMove = true;
      desiredDirX = dx / d;
      desiredDirZ = dz / d;
    } else {
      bot.timeSinceSawTarget = 99;
      bot.targetActor = null;
    }
  } else if (bot.aiState === 'ATTACK' && weaponDef && bot.targetActor) {
    lookAtTarget = true;
    const dx = _targetCoords.x - bot.x;
    const dz = _targetCoords.z - bot.z;
    const d = Math.max(0.01, targetDist);
    const toX = dx / d;
    const toZ = dz / d;

    // Strafe perpendicular to target while maintaining comfortable engagement distance
    const idealMin = weaponDef.id === 'shotgun' ? 5.5 : weaponDef.id === 'sniper' ? 18 : 10;
    const idealMax = weaponDef.range * 0.78;
    let radial = 0;
    if (d < idealMin) radial = -0.6;
    else if (d > idealMax) radial = 0.75;

    const perpX = -toZ * bot.strafeSign;
    const perpZ = toX * bot.strafeSign;
    const combX = perpX * profile.strafeSpeedScale + toX * radial;
    const combZ = perpZ * profile.strafeSpeedScale + toZ * radial;
    const combLen = Math.hypot(combX, combZ) || 1;

    wantMove = true;
    desiredDirX = combX / combLen;
    desiredDirZ = combZ / combLen;
    moveSpeedScale = 0.72;

    // First-sighting reaction delay (0.4-0.9s), then dynamic focus-shrinking burst combat
    if (bot.reactionTimer > 0) {
      bot.reactionTimer = Math.max(0, bot.reactionTimer - dt);
    } else {
      if (!targetBlocked) {
        bot.aimFocusTime += dt;
      }

      // Check grenade opportunity against covered or clustered enemies
      if (bot.grenadeCount > 0 && bot.grenadeCooldown <= 0 && d >= 7.5 && d <= 18.5) {
        let clustered = false;
        for (let i = 0; i < actors.length; i += 1) {
          const other = actors[i];
          if (other === bot || other === bot.targetActor || other.isDead || other.dropState !== 'grounded') {
            continue;
          }
          const ox = other.isPlayer ? other.position.x : other.x;
          const oz = other.isPlayer ? other.position.z : other.z;
          const cdx = ox - _targetCoords.x;
          const cdz = oz - _targetCoords.z;
          if (cdx * cdx + cdz * cdz < 6.5 * 6.5) {
            clustered = true;
            break;
          }
        }
        if ((targetBlocked || clustered) && Math.random() < profile.grenadeChance) {
          bot.grenadeCooldown = 8.5;
          throwGrenade(bot, _targetCoords.x, _targetCoords.z);
        }
      }

      // Reload when empty or during a burst pause if mag is low
      if (armedSlot && armedSlot.ammo <= 0) {
        bot.startReload();
      } else if (
        armedSlot &&
        !bot.isReloading &&
        !targetBlocked &&
        d <= weaponDef.range * 1.02
      ) {
        if (bot.burstPauseTimer > 0) {
          // Pause between bursts (reload early if magazine is running low)
          if (armedSlot.ammo <= Math.max(1, Math.floor(weaponDef.magSize * 0.25))) {
            bot.startReload();
          }
        } else {
          if (bot.burstShotsRemaining <= 0) {
            const cfg = getBurstConfig(weaponDef.id);
            const span = cfg.maxShots - cfg.minShots + 1;
            bot.burstShotsRemaining = cfg.minShots + Math.floor(Math.random() * span);
          }

          bot.isFiring = true;
          if (bot.fireCooldown <= 0) {
            const baseYaw = Math.atan2(dx, dz);
            const dynSpread = computeDynamicAimSpread(
              bot,
              profile,
              weaponDef,
              d,
              bot.targetActor
            );
            const shotYaw = baseYaw + (Math.random() - 0.5) * 2 * dynSpread;
            bot.aimErrorOffset = shotYaw - baseYaw;
            bot.aimYaw = shotYaw;
            fireWeapon(bot, shotYaw, weaponDef);

            const cadenceScale = 1.24 + (1 - effAggression) * 0.42;
            bot.fireCooldown = (1 / weaponDef.fireRate) * cadenceScale;
            bot.burstShotsRemaining -= 1;

            if (armedSlot.ammo <= 0) {
              bot.burstShotsRemaining = 0;
              bot.startReload();
            } else if (bot.burstShotsRemaining <= 0) {
              const cfg = getBurstConfig(weaponDef.id);
              const ctrl = bot.skillProfile?.burstControl || 1.0;
              bot.burstPauseTimer =
                (cfg.pauseBase * profile.burstPauseScale * (1.06 - zoneShrink * 0.22)) / ctrl +
                Math.random() * 0.28;
            }
          }
        }
      }
    }
  }

  // === MOVEMENT, OBSTACLE AVOIDANCE & STUCK DETECTOR ===
  if (wantMove) {
    // Stuck check
    bot.stuckTimer += dt;
    if (bot.stuckTimer >= 0.65) {
      const movedDist = Math.hypot(bot.x - bot.stuckCheckX, bot.z - bot.stuckCheckZ);
      bot.stuckCheckX = bot.x;
      bot.stuckCheckZ = bot.z;
      bot.stuckTimer = 0;
      if (movedDist < 0.4) {
        const escapeAngle = bot.yaw + (bot.id % 2 === 0 ? 1.85 : -1.85);
        bot.escapeDirX = Math.sin(escapeAngle);
        bot.escapeDirZ = Math.cos(escapeAngle);
        bot.escapeTimer = 0.85;
        bot.targetLoot = null;
        bot.ignoreLootTimer = 2.8;
        pickRoamWaypoint(bot, collision, mapConfig);
      }
    }

    if (bot.escapeTimer > 0) {
      desiredDirX = bot.escapeDirX;
      desiredDirZ = bot.escapeDirZ;
    }

    computeAvoidanceSteer(bot, desiredDirX, desiredDirZ, collision, _steerOut);
    const targetVx = _steerOut.x * bot.maxSpeed * moveSpeedScale;
    const targetVz = _steerOut.z * bot.maxSpeed * moveSpeedScale;
    bot.vx = damp(bot.vx, targetVx, 11, dt);
    bot.vz = damp(bot.vz, targetVz, 11, dt);
  } else {
    bot.stuckTimer = 0;
    bot.vx = damp(bot.vx, 0, 12, dt);
    bot.vz = damp(bot.vz, 0, 12, dt);
  }

  const speed = Math.hypot(bot.vx, bot.vz);
  if (speed > 0.04) {
    const nextX = bot.x + bot.vx * dt;
    const nextZ = bot.z + bot.vz * dt;
    collision.resolve(bot.x, bot.z, nextX, nextZ, bot.colRadius, _resolvedPos);
    bot.x = _resolvedPos.x;
    bot.z = _resolvedPos.z;
    bot.y = getTerrainHeight(bot.x, bot.z, bot.y);
  }

  // Facing rotation
  if (lookAtTarget && bot.targetActor) {
    const faceYaw = Math.atan2(_targetCoords.x - bot.x, _targetCoords.z - bot.z);
    bot.yaw = dampAngle(bot.yaw, faceYaw, 11, dt);
  } else if (speed > 0.35) {
    const moveYaw = Math.atan2(bot.vx, bot.vz);
    bot.yaw = dampAngle(bot.yaw, moveYaw, 9, dt);
  }

  bot.mesh.position.set(bot.x, bot.y, bot.z);
  bot.mesh.rotation.y = bot.yaw;
}
