import * as THREE from 'three';
import { BOT_SKILL_TIERS, getWeaponDesirability } from '../data/difficulty.js';
import { WEAPONS } from '../data/weapons.js';
import { clamp } from '../utils/math.js';
import { getTerrainHeight } from '../world/terrain.js';
import { createCharacterModel } from './CharacterModel.js';
import { createParachuteRig } from './Parachute.js';

let sharedBotUiAssets = null;

function getSharedBotUiAssets() {
  if (sharedBotUiAssets) return sharedBotUiAssets;
  const hpBgWidth = 1.16;
  const hpFillWidth = 1.08;
  sharedBotUiAssets = {
    hpBgWidth,
    hpFillWidth,
    hpBgGeo: new THREE.PlaneGeometry(hpBgWidth, 0.14),
    hpBgMat: new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.76,
      depthTest: false,
    }),
    hpFillGeo: new THREE.PlaneGeometry(hpFillWidth, 0.085),
    hpGreenMat: new THREE.MeshBasicMaterial({ color: 0x22c55e, depthTest: false }),
    hpAmberMat: new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false }),
    hpRedMat: new THREE.MeshBasicMaterial({ color: 0xef4444, depthTest: false }),
  };
  return sharedBotUiAssets;
}

function drawNameTagCanvas(canvas, name, accentCss, stateLabel = '') {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const text = stateLabel ? `${name} [${stateLabel}]` : name;

  ctx.fillStyle = 'rgba(12, 18, 26, 0.78)';
  ctx.beginPath();
  ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 10);
  ctx.fill();

  ctx.strokeStyle = accentCss;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = stateLabel
    ? '700 15px system-ui, -apple-system, sans-serif'
    : '700 18px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width * 0.5, canvas.height * 0.5 + 1);
}

function createBotNameTag(name, accentCss) {
  const canvas = document.createElement('canvas');
  canvas.width = 224;
  canvas.height = 48;
  drawNameTagCanvas(canvas, name, accentCss, '');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.05, 0.44, 1);
  sprite.position.set(0, 2.48, 0);

  let lastDrawnKey = '';
  return {
    sprite,
    tex,
    mat,
    setDebugState(stateLabel) {
      const key = stateLabel || '';
      if (key === lastDrawnKey) return;
      lastDrawnKey = key;
      drawNameTagCanvas(canvas, name, accentCss, key);
      tex.needsUpdate = true;
    },
  };
}

/**
 * Individual Bot Entity (Phase 5B):
 * Reuses CharacterModel + shared Parachute + shared HP bar materials.
 * Starts unarmed inside the cargo plane and loots/fights after landing.
 */
export class Bot {
  /**
   * @param {object} options
   * @param {number} options.id
   * @param {string} options.name
   * @param {{ teamColor: number, accentColor: number, css: string }} [options.palette]
   * @param {THREE.Scene} options.scene
   * @param {ReturnType<import('./Parachute.js').createSharedParachuteAssets>} options.parachuteAssets
   * @param {number} options.jumpT
   * @param {number} options.deployAlt
   * @param {number} options.targetX
   * @param {number} options.targetZ
   * @param {number} options.yaw
   * @param {number} options.swayPhase
   * @param {'weak' | 'average' | 'strong'} [options.skillTier='average']
   * @param {number} [options.skillFactor]
   */
  constructor({
    id,
    name,
    palette = null,
    scene,
    parachuteAssets,
    jumpT,
    deployAlt,
    targetX,
    targetZ,
    yaw,
    swayPhase,
    skillTier = 'average',
    skillFactor = null,
    initialY = 120,
  }) {
    const appearance = palette || { teamColor: 0xdc2626, accentColor: 0xfca5a5, css: '#ef4444' };
    this.id = id;
    this.name = name;
    this.colorCss = appearance.css;
    this.isPlayer = false;

    // 1. Military Male GLB bot character model (falls back to procedural if preload failed)
    this.model = createCharacterModel({
      teamColor: appearance.teamColor,
      accentColor: appearance.accentColor,
      shareMaterials: true,
      withWeapons: true,
      useBotGlb: true,
    });
    this.model.setWeapon(null);
    this.model.setSecondaryWeapon(null);
    this.model.setShadowCasting(false);
    this.model.root.scale.setScalar(1.25);
    this.model.root.visible = false;
    this.mesh = this.model.root;

    // 2. Shared parachute rig
    this.parachute = createParachuteRig(parachuteAssets, appearance.teamColor);
    this.mesh.add(this.parachute.group);

    // 3. Floating name tag + compact overhead HP bar
    this.nameTag = createBotNameTag(name, appearance.css);
    this.nameSprite = this.nameTag.sprite;
    this.mesh.add(this.nameSprite);

    const uiAssets = getSharedBotUiAssets();
    this.hpBarWidth = uiAssets.hpFillWidth;
    this.hpBarGroup = new THREE.Group();
    this.hpBarGroup.position.set(0, 2.18, 0);
    this.hpBarGroup.visible = false;

    const hpBgMesh = new THREE.Mesh(uiAssets.hpBgGeo, uiAssets.hpBgMat);
    hpBgMesh.renderOrder = 18;
    this.hpFillMesh = new THREE.Mesh(uiAssets.hpFillGeo, uiAssets.hpGreenMat);
    this.hpFillMesh.position.z = 0.005;
    this.hpFillMesh.renderOrder = 19;
    this.hpBarGroup.add(hpBgMesh, this.hpFillMesh);
    this.mesh.add(this.hpBarGroup);

    scene.add(this.mesh);

    // 4. Phase 5A Drop parameters
    this.dropState = 'in_plane'; // 'in_plane' | 'freefall' | 'parachute' | 'grounded'
    this.jumpT = jumpT;
    this.deployAlt = deployAlt;
    this.targetX = targetX;
    this.targetZ = targetZ;
    this.poiCenter = { x: targetX, z: targetZ };
    this.swayPhase = swayPhase;
    this.landingTimer = 0;

    // 5. Spatial & physics state
    this.x = 0;
    this.y = initialY;
    this.z = 0;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = yaw;
    this.aimYaw = yaw;
    this.colRadius = 0.68;
    this.maxSpeed = 9.3;

    // 6. Health & inventory (identical rules to player; starts empty)
    this.health = 100;
    this.maxHealth = 100;
    this.isDead = false;
    this.deathAnimTimer = 0;
    this.lootDropped = false;
    this.kills = 0;

    /** @type {Array<{ id: string, ammo: number } | null>} */
    this.weaponSlots = [null, null];
    this.activeSlot = 0;
    this.ammoReserve = { light: 0, shells: 0, medium: 0, heavy: 0 };
    this.medkitCount = 0;
    this.grenadeCount = 0;

    // 7. Combat & AI state
    this.aiState = 'LOOT';
    this.skillTier = BOT_SKILL_TIERS[skillTier] ? skillTier : 'average';
    this.skillProfile = BOT_SKILL_TIERS[this.skillTier];
    this.skillFactor = typeof skillFactor === 'number' ? skillFactor : this.skillProfile.skillFactor;
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.isReloading = false;
    this.isFiring = false;
    this.isChannelingMedkit = false;
    this.medkitTimer = 0;

    this.targetActor = null;
    this.lastKnownTargetX = 0;
    this.lastKnownTargetZ = 0;
    this.timeSinceSawTarget = 99;
    this.visionTimer = (id % 5) * 0.04;
    this.reactionTimer = 0;
    this.aimErrorOffset = 0;
    this.aimWanderTimer = 0;
    this.aimFocusTime = 0;
    this.burstShotsRemaining = 0;
    this.burstPauseTimer = 0;
    this.postLandPeaceTimer = 0;
    this.heardThreatTimer = 0;
    this.heardThreatX = 0;
    this.heardThreatZ = 0;
    this.heardThreatIsGunshot = false;
    this.combatIndicatorTimer = 0;
    this.combatIndicatorYaw = yaw;

    this.targetLoot = null;
    this.ignoreLootTimer = 0;
    this.roamPoint = { x: targetX, z: targetZ };
    this.roamWaitTimer = 0;
    this.coverPoint = { x: targetX, z: targetZ };
    this.coverTimer = 0;
    this.recentDamageTimer = 0;
    this.lastThreatX = 0;
    this.lastThreatZ = 0;
    this.grenadeCooldown = 2.0;

    // Stuck detection
    this.stuckTimer = 0;
    this.stuckCheckX = 0;
    this.stuckCheckZ = 0;
    this.escapeTimer = 0;
    this.escapeDirX = 0;
    this.escapeDirZ = 0;
    this.strafeSign = id % 2 === 0 ? 1 : -1;
    this.strafeFlipTimer = 1.4 + (id % 4) * 0.4;
    this.zoneTimer = (id % 5) * 0.04;
    this.isOutsideZone = false;
    this.needsZoneRun = false;
    this.zoneTargetX = 0;
    this.zoneTargetZ = 0;
    this.accumulatedDt = 0;
    this.animAccumDt = 0;
  }

  getActiveSlot() {
    return this.weaponSlots[this.activeSlot];
  }

  getActiveWeaponDef() {
    const slot = this.weaponSlots[this.activeSlot];
    return slot ? WEAPONS[slot.id] : null;
  }

  hasAnyWeapon() {
    return this.weaponSlots[0] !== null || this.weaponSlots[1] !== null;
  }

  hasUsableAmmo(slot) {
    if (!slot) return false;
    const def = WEAPONS[slot.id];
    return slot.ammo > 0 || (this.ammoReserve[def.ammoType] || 0) > 0;
  }

  getTotalWeaponAmmo(slot) {
    if (!slot) return 0;
    const def = WEAPONS[slot.id];
    return slot.ammo + (this.ammoReserve[def.ammoType] || 0);
  }

  /**
   * Equips the highest-scoring weapon that still has ammo (or best weapon overall).
   */
  equipBestWeapon() {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < 2; i += 1) {
      const slot = this.weaponSlots[i];
      if (!slot) continue;
      let score = getWeaponDesirability(slot.id);
      if (this.hasUsableAmmo(slot)) {
        score += 1000;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx !== -1 && bestIdx !== this.activeSlot) {
      this.activeSlot = bestIdx;
      this.isReloading = false;
      this.reloadTimer = 0;
    }

    const active = this.getActiveSlot();
    const secondary = this.weaponSlots[1 - this.activeSlot];
    this.model.setWeapon(active ? active.id : null);
    this.model.setSecondaryWeapon(secondary ? secondary.id : null);
    this.model.setWeaponVisible(true);
  }

  /**
   * Checks if this bot would benefit from picking up a ground loot item.
   * @param {object} item
   */
  wantsLootItem(item) {
    if (!item || !item.active) return false;

    if (item.kind === 'weapon') {
      const newScore = getWeaponDesirability(item.subType);
      const s0 = this.weaponSlots[0];
      const s1 = this.weaponSlots[1];
      if (!s0 || !s1) return true;
      // Only swap if strictly better than the weaker slot
      const minScore = Math.min(getWeaponDesirability(s0.id), getWeaponDesirability(s1.id));
      return newScore > minScore + 4;
    }

    if (item.kind === 'ammo') {
      for (let i = 0; i < 2; i += 1) {
        const s = this.weaponSlots[i];
        if (s && WEAPONS[s.id].ammoType === item.subType) {
          return (this.ammoReserve[item.subType] || 0) < WEAPONS[s.id].magSize * 2.5;
        }
      }
      return false;
    }

    if (item.kind === 'medkit') {
      return this.medkitCount < 2;
    }

    if (item.kind === 'grenade') {
      return this.grenadeCount < 2;
    }

    return false;
  }

  /**
   * Picks up a ground item using the exact same 2-slot + reserve rules as Player.
   * @param {object} item
   * @param {ReturnType<import('../world/Loot.js').createLootManager>} lootManager
   */
  pickupItem(item, lootManager) {
    if (this.dropState !== 'grounded' || !item || !item.active || this.isDead) return false;

    if (item.kind === 'weapon') {
      const emptyIdx = this.weaponSlots[0] === null ? 0 : this.weaponSlots[1] === null ? 1 : -1;
      if (emptyIdx !== -1) {
        this.weaponSlots[emptyIdx] = { id: item.subType, ammo: item.ammo };
        // Grant a small starter reserve clip when looting a fresh gun if reserve is empty
        const ammoType = WEAPONS[item.subType].ammoType;
        if ((this.ammoReserve[ammoType] || 0) === 0) {
          this.ammoReserve[ammoType] = WEAPONS[item.subType].magSize;
        }
      } else {
        // Swap out the weaker slot
        const score0 = getWeaponDesirability(this.weaponSlots[0]?.id || null);
        const score1 = getWeaponDesirability(this.weaponSlots[1]?.id || null);
        const replaceIdx = score0 <= score1 ? 0 : 1;
        const old = this.weaponSlots[replaceIdx];
        if (old) {
          lootManager.dropWeapon(this.x, this.z, old.id, old.ammo);
        }
        this.weaponSlots[replaceIdx] = { id: item.subType, ammo: item.ammo };
      }
      this.equipBestWeapon();
    } else if (item.kind === 'ammo') {
      if (this.ammoReserve[item.subType] !== undefined) {
        this.ammoReserve[item.subType] += item.amount;
      }
      this.equipBestWeapon();
    } else if (item.kind === 'medkit') {
      this.medkitCount += item.amount;
    } else if (item.kind === 'grenade') {
      this.grenadeCount += item.amount;
    }

    lootManager.consumeItem(item);
    return true;
  }

  startReload() {
    if (this.isDead || this.isReloading) return false;
    const slot = this.getActiveSlot();
    if (!slot) return false;
    const def = WEAPONS[slot.id];
    const reserve = this.ammoReserve[def.ammoType] || 0;
    if (slot.ammo >= def.magSize || reserve <= 0) return false;

    this.isChannelingMedkit = false;
    this.isReloading = true;
    this.reloadTimer = def.reloadTime;
    return true;
  }

  syncHpBar() {
    const assets = getSharedBotUiAssets();
    const ratio = clamp(this.health / this.maxHealth, 0, 1);
    this.hpFillMesh.scale.x = Math.max(0.001, ratio);
    this.hpFillMesh.position.x = -(this.hpBarWidth * (1 - ratio)) * 0.5;
    this.hpFillMesh.visible = ratio > 0;
    this.hpFillMesh.material =
      ratio > 0.55 ? assets.hpGreenMat : ratio > 0.25 ? assets.hpAmberMat : assets.hpRedMat;
  }

  /**
   * @param {number} amount
   * @param {object | null} [attacker]
   * @param {string} [weaponName]
   * @param {(victim: Bot, attacker: object | null, weaponName: string) => void} [onDeath]
   */
  takeDamage(amount, attacker = null, weaponName = 'Weapon', onDeath = null) {
    if (this.dropState !== 'grounded' || this.isDead || amount <= 0) return false;

    this.health = Math.max(0, this.health - amount);
    if (weaponName !== 'Zone') {
      this.isChannelingMedkit = false;
      this.model.triggerHitFlash();
      this.recentDamageTimer = 2.6;
      this.combatIndicatorTimer = 3.0;
      this.combatIndicatorYaw = this.yaw;
    }

    if (attacker && attacker !== this) {
      const ax = attacker.isPlayer ? attacker.position.x : attacker.x;
      const az = attacker.isPlayer ? attacker.position.z : attacker.z;
      this.lastThreatX = ax;
      this.lastThreatZ = az;
      if (this.postLandPeaceTimer <= 0 && (!this.targetActor || this.timeSinceSawTarget > 1.0)) {
        this.targetActor = attacker;
        this.lastKnownTargetX = ax;
        this.lastKnownTargetZ = az;
        this.timeSinceSawTarget = 0.2;
      }
    }

    this.syncHpBar();

    if (this.health <= 0) {
      this.isDead = true;
      this.aiState = 'DEAD';
      this.deathAnimTimer = 1.15;
      this.isFiring = false;
      this.isReloading = false;
      this.isChannelingMedkit = false;
      this.vx = 0;
      this.vz = 0;
      this.hpBarGroup.visible = false;
      this.nameSprite.visible = false;
      onDeath?.(this, attacker, weaponName);
    }

    return true;
  }

  dropLootOnDeath(lootManager) {
    if (this.lootDropped) return;
    this.lootDropped = true;

    for (let i = 0; i < 2; i += 1) {
      const s = this.weaponSlots[i];
      if (s) {
        lootManager.dropWeapon(this.x, this.z, s.id, Math.max(2, s.ammo));
        const ammoType = WEAPONS[s.id].ammoType;
        if ((this.ammoReserve[ammoType] || 0) > 0) {
          lootManager.dropItem('ammo', ammoType, this.x, this.z, {
            amount: Math.min(24, this.ammoReserve[ammoType]),
          });
        }
      }
    }

    if (this.medkitCount > 0) {
      lootManager.dropItem('medkit', 'medkit', this.x, this.z, { amount: 1 });
    }
    if (this.grenadeCount > 0) {
      lootManager.dropItem('grenade', 'grenade', this.x, this.z, { amount: 1 });
    }
  }

  /**
   * Debug helper: revives and resets this bot at a grounded island position.
   * @param {number} x
   * @param {number} z
   */
  respawnGrounded(x, z) {
    this.dropState = 'grounded';
    this.aiState = 'LOOT';
    this.isDead = false;
    this.lootDropped = false;
    this.deathAnimTimer = 0;
    this.health = this.maxHealth;
    this.vx = 0;
    this.vz = 0;
    this.vy = 0;
    this.x = x;
    this.z = z;
    this.y = getTerrainHeight(x, z);
    this.poiCenter.x = x;
    this.poiCenter.z = z;
    this.targetX = x;
    this.targetZ = z;
    this.roamPoint.x = x;
    this.roamPoint.z = z;

    this.weaponSlots[0] = null;
    this.weaponSlots[1] = null;
    this.activeSlot = 0;
    this.ammoReserve.light = 0;
    this.ammoReserve.shells = 0;
    this.ammoReserve.medium = 0;
    this.ammoReserve.heavy = 0;
    this.medkitCount = 0;
    this.grenadeCount = 0;
    this.isFiring = false;
    this.isReloading = false;
    this.isChannelingMedkit = false;
    this.targetActor = null;
    this.targetLoot = null;
    this.recentDamageTimer = 0;
    this.timeSinceSawTarget = 99;
    this.aimFocusTime = 0;
    this.burstShotsRemaining = 0;
    this.burstPauseTimer = 0;
    this.postLandPeaceTimer = 0;
    this.heardThreatTimer = 0;
    this.combatIndicatorTimer = 0;
    this.combatIndicatorYaw = this.yaw;
    this.accumulatedDt = 0;
    this.animAccumDt = 0;

    this.model.reset();
    this.model.setWeapon(null);
    this.model.setSecondaryWeapon(null);
    this.model.setWeaponVisible(true);
    this.parachute.setVisible(false);
    this.mesh.position.set(this.x, this.y, this.z);
    this.mesh.rotation.set(0, this.yaw, 0);
    this.syncHpBar();
  }

  dispose() {
    this.model.dispose();
    this.nameTag.tex.dispose();
    this.nameTag.mat.dispose();
  }
}
