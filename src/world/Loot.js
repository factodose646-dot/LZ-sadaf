import * as THREE from 'three';
import { getGraphicsConfig } from '../data/graphicsConfig.js';
import { DEFAULT_MAP_ID, getMapById } from '../data/maps.js';
import { AMMO_TYPES, ARMOR_CONFIG, RARITY_COLORS, SCOPES, WEAPONS, WEAPON_IDS } from '../data/weapons.js';
import { buildLootPropGeometries, buildWeaponGeometry } from '../entities/WeaponModels.js';
import {
  createToonMaterial,
  disposeToonMaterial,
  getGlowSpriteTexture,
} from '../utils/TextureFactory.js';
import { BUILDING_LAYOUT } from './buildings.js';
import { MAP_ZONES } from './mapData.js';
import { createSeededRng, getTerrainHeight } from './terrain.js';

const MAX_ITEMS = 216;

/**
 * Ground Loot System (Phase 4):
 * - Deterministic seeded loot distribution across buildings, POIs, and spawn area
 * - Floating & rotating animation + colored rarity glow ring
 * - InstancedMesh batching + pooled slots for weapon swaps/drops (zero runtime allocations)
 *
 * @param {THREE.Scene} scene
 * @param {import('./collision.js').CollisionSystem} collision
 * @param {object | null} [mapConfig=null]
 */
export function createLootManager(scene, collision, mapConfig = null) {
  const cfg = mapConfig || getMapById(DEFAULT_MAP_ID);
  const rng = createSeededRng(991144);
  const disposables = [];

  // Shared toon materials & additive rarity glow
  const itemMat = createToonMaterial({
    color: 0xffffff,
    vertexColors: true,
  });
  const ammoMat = createToonMaterial({
    color: 0xffffff,
    vertexColors: true,
  });
  const scopeMat = createToonMaterial({
    color: 0xffffff,
    vertexColors: true,
  });
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const glowMat = new THREE.MeshBasicMaterial({
    map: getGlowSpriteTexture(),
    color: 0xffffff,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  disposables.push(ringMat, glowMat);

  // Procedural geometries
  const ringGeo = new THREE.RingGeometry(0.42, 0.64, 18);
  ringGeo.rotateX(-Math.PI / 2);
  const glowGeo = new THREE.PlaneGeometry(1.75, 1.75);
  glowGeo.rotateX(-Math.PI / 2);
  disposables.push(ringGeo, glowGeo);

  const propGeos = buildLootPropGeometries();
  disposables.push(
    propGeos.ammoGeo,
    propGeos.medkitGeo,
    propGeos.grenadeGeo,
    propGeos.armorGeo,
    propGeos.scopeGeo
  );

  // InstancedMesh pools per visual archetype
  const glowMesh = new THREE.InstancedMesh(glowGeo, glowMat, MAX_ITEMS);
  glowMesh.frustumCulled = false;
  glowMesh.renderOrder = 1;
  scene.add(glowMesh);

  const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, MAX_ITEMS);
  ringMesh.frustumCulled = false;
  ringMesh.renderOrder = 2;
  scene.add(ringMesh);

  const meshPools = {
    ammo: { mesh: new THREE.InstancedMesh(propGeos.ammoGeo, ammoMat, 60), used: 0, cap: 60 },
    medkit: { mesh: new THREE.InstancedMesh(propGeos.medkitGeo, itemMat, 36), used: 0, cap: 36 },
    grenade: { mesh: new THREE.InstancedMesh(propGeos.grenadeGeo, itemMat, 28), used: 0, cap: 28 },
    armor: { mesh: new THREE.InstancedMesh(propGeos.armorGeo, itemMat, 28), used: 0, cap: 28 },
    scope: { mesh: new THREE.InstancedMesh(propGeos.scopeGeo, scopeMat, 24), used: 0, cap: 24 },
  };

  for (const wId of WEAPON_IDS) {
    const built = buildWeaponGeometry(wId);
    // Center loot weapon geometry around origin so spinning looks balanced
    built.geometry.computeBoundingBox();
    const box = built.geometry.boundingBox;
    if (box) {
      const cx = (box.min.x + box.max.x) * 0.5;
      const cz = (box.min.z + box.max.z) * 0.5;
      built.geometry.translate(-cx, 0.16, -cz);
    }
    disposables.push(built.geometry);
    meshPools[wId] = {
      mesh: new THREE.InstancedMesh(built.geometry, itemMat, 28),
      used: 0,
      cap: 28,
    };
  }

  for (const key of Object.keys(meshPools)) {
    const m = meshPools[key].mesh;
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = false;
    scene.add(m);
  }

  // Zero-matrix template for hiding inactive or culled instances
  const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  // Initialize all instance matrices to hidden & pre-allocate instanceColor buffers
  for (let i = 0; i < MAX_ITEMS; i += 1) {
    ringMesh.setMatrixAt(i, zeroMatrix);
    ringMesh.setColorAt(i, tmpColor.setHex(0xffffff));
    glowMesh.setMatrixAt(i, zeroMatrix);
    glowMesh.setColorAt(i, tmpColor.setHex(0xffffff));
  }
  ringMesh.instanceMatrix.needsUpdate = true;
  if (ringMesh.instanceColor) ringMesh.instanceColor.needsUpdate = true;
  glowMesh.instanceMatrix.needsUpdate = true;
  if (glowMesh.instanceColor) glowMesh.instanceColor.needsUpdate = true;

  for (const key of Object.keys(meshPools)) {
    const pool = meshPools[key];
    for (let i = 0; i < pool.cap; i += 1) {
      pool.mesh.setMatrixAt(i, zeroMatrix);
      if (key === 'ammo' || key === 'scope') {
        pool.mesh.setColorAt(i, tmpColor.setHex(0xffffff));
      }
    }
    pool.mesh.instanceMatrix.needsUpdate = true;
    if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
  }

  /** @type {Array<{ active: boolean, kind: string, subType: string, x: number, y: number, z: number, ammo: number, amount: number, rarityHex: number, rarityCss: string, label: string, phase: number, meshKey: string, instIdx: number, ringIdx: number, visibleLastFrame: boolean }>} */
  const items = [];

  const allocateSlot = (kind, subType, x, z, extra = {}) => {
    const meshKey = kind === 'weapon' ? subType : kind;
    const pool = meshPools[meshKey];
    if (!pool) return null;

    // Reuse an inactive slot with matching meshKey if available (drop/swap pool)
    let slot = null;
    for (let i = 0; i < items.length; i += 1) {
      if (!items[i].active && items[i].meshKey === meshKey) {
        slot = items[i];
        break;
      }
    }

    if (!slot) {
      if (pool.used >= pool.cap || items.length >= MAX_ITEMS) return null;
      const ringIdx = items.length;
      const instIdx = pool.used;
      pool.used += 1;
      slot = {
        active: false,
        kind,
        subType,
        x: 0,
        y: 0,
        z: 0,
        ammo: 0,
        amount: 0,
        rarityHex: 0xf8fafc,
        rarityCss: '#f8fafc',
        label: '',
        phase: rng() * Math.PI * 2,
        meshKey,
        instIdx,
        ringIdx,
        visibleLastFrame: false,
      };
      items.push(slot);
    }

    let rarityHex = RARITY_COLORS.common.hex;
    let rarityCss = RARITY_COLORS.common.css;
    let rarityId = 'common';
    let label = 'Item';

    if (kind === 'weapon') {
      const w = WEAPONS[subType];
      rarityHex = w.rarityColor;
      rarityCss = w.rarityCss;
      rarityId = w.rarity || 'common';
      label = w.name;
    } else if (kind === 'ammo') {
      const a = AMMO_TYPES[subType];
      rarityHex = a.color;
      rarityCss = a.css;
      rarityId = 'common';
      label = `${a.name} (+${extra.amount ?? a.pickupAmount})`;
      pool.mesh.setColorAt(slot.instIdx, tmpColor.setHex(a.color));
      if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
    } else if (kind === 'medkit') {
      rarityHex = RARITY_COLORS.uncommon.hex;
      rarityCss = RARITY_COLORS.uncommon.css;
      rarityId = 'uncommon';
      label = 'Medkit (+50 HP)';
    } else if (kind === 'grenade') {
      rarityHex = RARITY_COLORS.rare.hex;
      rarityCss = RARITY_COLORS.rare.css;
      rarityId = 'rare';
      label = 'Frag Grenade';
    } else if (kind === 'armor') {
      const armorGain = extra.amount ?? ARMOR_CONFIG.vestAmount;
      rarityHex = RARITY_COLORS.rare.hex;
      rarityCss = RARITY_COLORS.rare.css;
      rarityId = 'rare';
      label = `Armor Vest (+${armorGain})`;
    } else if (kind === 'scope') {
      const scopeDef = SCOPES[subType] || SCOPES['2x'];
      rarityHex = scopeDef.rarityColor;
      rarityCss = scopeDef.rarityCss;
      rarityId = scopeDef.rarity;
      label = scopeDef.name;
      pool.mesh.setColorAt(slot.instIdx, tmpColor.setHex(scopeDef.rarityColor));
      if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
    }

    slot.active = true;
    slot.kind = kind;
    slot.subType = subType;
    slot.x = x;
    slot.z = z;
    slot.y = getTerrainHeight(x, z);
    slot.ammo = extra.ammo ?? (kind === 'weapon' ? WEAPONS[subType].magSize : 0);
    slot.amount =
      extra.amount ??
      (kind === 'ammo'
        ? AMMO_TYPES[subType].pickupAmount
        : kind === 'armor'
          ? ARMOR_CONFIG.vestAmount
          : 1);
    slot.rarityHex = rarityHex;
    slot.rarityColor = rarityHex;
    slot.rarityId = rarityId;
    slot.rarityCss = rarityCss;
    slot.label = label;
    slot.visibleLastFrame = false;

    ringMesh.setColorAt(slot.ringIdx, tmpColor.setHex(rarityHex));
    if (ringMesh.instanceColor) ringMesh.instanceColor.needsUpdate = true;
    glowMesh.setColorAt(slot.ringIdx, tmpColor.setHex(rarityHex));
    if (glowMesh.instanceColor) glowMesh.instanceColor.needsUpdate = true;

    return slot;
  };

  const tryPlaceItem = (kind, subType, x, z, extra) => {
    if (collision.hasClearance(x, z, 0.72)) {
      return allocateSlot(kind, subType, x, z, extra);
    }
    // Try progressive radial jitter if initial spot overlaps a wall, crate, or cover
    for (let ring = 0; ring < 2; ring += 1) {
      const dist = ring === 0 ? 1.4 : 2.6;
      for (let a = 0; a < 8; a += 1) {
        const ang = (a / 8) * Math.PI * 2 + rng() * 0.4;
        const rx = x + Math.cos(ang) * dist;
        const rz = z + Math.sin(ang) * dist;
        if (collision.hasClearance(rx, rz, 0.72)) {
          return allocateSlot(kind, subType, rx, rz, extra);
        }
      }
    }
    return null;
  };

  const pickWeightedWeapon = () => {
    const r = rng();
    if (r < 0.28) return 'smg';
    if (r < 0.54) return 'shotgun';
    if (r < 0.78) return 'rifle';
    if (r < 0.91) return 'sniper';
    return 'pistol';
  };

  const pickRandomAmmo = () => {
    const keys = Object.keys(AMMO_TYPES);
    return keys[Math.floor(rng() * keys.length)];
  };

  const pickRandomScope = () => (rng() < 0.62 ? '2x' : '4x');

  if (!cfg || cfg.type === 'procedural') {
    // 1. Starter test cluster near Village south entrance (within easy walk of playerSpawn 0, 42)
    tryPlaceItem('weapon', 'smg', -4.2, 37.5);
    tryPlaceItem('weapon', 'shotgun', 4.4, 37.2);
    tryPlaceItem('weapon', 'rifle', -6.0, 32.0);
    tryPlaceItem('weapon', 'sniper', 6.2, 31.5);
    tryPlaceItem('ammo', 'shells', 2.4, 39.2);
    tryPlaceItem('ammo', 'medium', -2.4, 39.2);
    tryPlaceItem('medkit', 'medkit', -5.4, 41.2);
    tryPlaceItem('grenade', 'grenade', 5.4, 41.2);
    tryPlaceItem('armor', 'armor', -1.4, 40.6);
    tryPlaceItem('scope', '2x', 1.6, 36.2);
    tryPlaceItem('scope', '4x', 4.8, 33.8);

    // 2. Concentrated loot around every building perimeter (porches, doorways, cargo bays)
    for (const b of BUILDING_LAYOUT) {
      const cos = Math.cos(b.rotY);
      const sin = Math.sin(b.rotY);
      const offsets = [
        { lx: 0, lz: b.d * 0.5 + 1.5 }, // front door
        { lx: b.w * 0.5 + 1.4, lz: 0 }, // side wall
        { lx: -b.w * 0.5 - 1.4, lz: -b.d * 0.2 }, // opposite side
      ];

      for (let idx = 0; idx < offsets.length; idx += 1) {
        const off = offsets[idx];
        const wx = b.x + off.lx * cos + off.lz * sin;
        const wz = b.z - off.lx * sin + off.lz * cos;

        if (idx === 0) {
          tryPlaceItem('weapon', pickWeightedWeapon(), wx, wz);
        } else if (idx === 1) {
          const roll = rng();
          if (roll < 0.44) {
            tryPlaceItem('ammo', pickRandomAmmo(), wx, wz);
          } else if (roll < 0.64) {
            tryPlaceItem('medkit', 'medkit', wx, wz);
          } else if (roll < 0.8) {
            tryPlaceItem('armor', 'armor', wx, wz);
          } else {
            tryPlaceItem('grenade', 'grenade', wx, wz);
          }
        } else if (rng() < 0.78) {
          const roll = rng();
          if (roll < 0.25) {
            tryPlaceItem('medkit', 'medkit', wx, wz);
          } else if (roll < 0.48) {
            tryPlaceItem('grenade', 'grenade', wx, wz);
          } else if (roll < 0.72) {
            tryPlaceItem('armor', 'armor', wx, wz);
          } else if (roll < 0.9) {
            tryPlaceItem('scope', pickRandomScope(), wx, wz);
          } else {
            tryPlaceItem('ammo', pickRandomAmmo(), wx, wz);
          }
        }
      }
    }

    // 3. Extra POI courtyard loot & scattered map supplies
    for (const zone of MAP_ZONES) {
      const count = zone.id === 'cargo_bay' || zone.id === 'rocky_hills' ? 5 : 4;
      for (let i = 0; i < count; i += 1) {
        const ang = (i / count) * Math.PI * 2 + rng() * 0.6;
        const dist = 6 + rng() * (zone.radius * 0.55);
        const lx = zone.x + Math.cos(ang) * dist;
        const lz = zone.z + Math.sin(ang) * dist;
        const roll = rng();
        if (roll < 0.3) {
          tryPlaceItem('weapon', pickWeightedWeapon(), lx, lz);
        } else if (roll < 0.56) {
          tryPlaceItem('ammo', pickRandomAmmo(), lx, lz);
        } else if (roll < 0.72) {
          tryPlaceItem('medkit', 'medkit', lx, lz);
        } else if (roll < 0.85) {
          tryPlaceItem('armor', 'armor', lx, lz);
        } else if (roll < 0.94) {
          tryPlaceItem('scope', pickRandomScope(), lx, lz);
        } else {
          tryPlaceItem('grenade', 'grenade', lx, lz);
        }
      }
    }
  } else {
    // GLB map distribution: starter cluster near spawn + balanced POI & arena clear-spot loot
    const sp = cfg.playerSpawn;
    const bounds = cfg.bounds;
    const pois = cfg.pois && cfg.pois.length > 0 ? cfg.pois : MAP_ZONES;
    const targetCount = Math.min(110, cfg.loot?.targetCount || 68);

    tryPlaceItem('weapon', 'smg', sp.x - 3.2, sp.z - 2.6);
    tryPlaceItem('weapon', 'shotgun', sp.x + 3.2, sp.z - 2.6);
    tryPlaceItem('weapon', 'rifle', sp.x - 4.0, sp.z - 6.0);
    tryPlaceItem('ammo', 'medium', sp.x - 1.8, sp.z - 1.8);
    tryPlaceItem('ammo', 'shells', sp.x + 1.8, sp.z - 1.8);
    tryPlaceItem('medkit', 'medkit', sp.x - 2.5, sp.z + 1.2);
    tryPlaceItem('grenade', 'grenade', sp.x + 2.5, sp.z + 1.2);
    tryPlaceItem('armor', 'armor', sp.x - 1.2, sp.z + 2.4);
    tryPlaceItem('scope', '2x', sp.x + 1.4, sp.z - 3.4);
    tryPlaceItem('scope', '4x', sp.x + 3.8, sp.z - 5.2);

    // POI clusters
    for (let p = 0; p < pois.length; p += 1) {
      const poi = pois[p];
      const perPoi = 7;
      for (let i = 0; i < perPoi; i += 1) {
        const ang = (i / perPoi) * Math.PI * 2 + rng() * 0.65;
        const dist = 1.5 + rng() * Math.max(4, poi.radius * 0.7);
        const lx = Math.max(bounds.minX + 2, Math.min(bounds.maxX - 2, poi.x + Math.cos(ang) * dist));
        const lz = Math.max(bounds.minZ + 2, Math.min(bounds.maxZ - 2, poi.z + Math.sin(ang) * dist));
        if (i < 2) {
          tryPlaceItem('weapon', pickWeightedWeapon(), lx, lz);
        } else if (i < 4) {
          tryPlaceItem('ammo', pickRandomAmmo(), lx, lz);
        } else if (i === 4) {
          tryPlaceItem('medkit', 'medkit', lx, lz);
        } else if (i === 5) {
          tryPlaceItem('armor', 'armor', lx, lz);
        } else if (rng() < 0.55) {
          tryPlaceItem('scope', pickRandomScope(), lx, lz);
        } else {
          tryPlaceItem('grenade', 'grenade', lx, lz);
        }
      }
    }

    // Fill remainder across clear arena coordinates so cover pockets & corridors stay supplied
    let attempts = 0;
    while (items.length < targetCount && attempts < targetCount * 6) {
      attempts += 1;
      const lx = bounds.minX + 3 + rng() * Math.max(4, bounds.maxX - bounds.minX - 6);
      const lz = bounds.minZ + 3 + rng() * Math.max(4, bounds.maxZ - bounds.minZ - 6);
      const roll = rng();
      if (roll < 0.3) {
        tryPlaceItem('weapon', pickWeightedWeapon(), lx, lz);
      } else if (roll < 0.58) {
        tryPlaceItem('ammo', pickRandomAmmo(), lx, lz);
      } else if (roll < 0.73) {
        tryPlaceItem('medkit', 'medkit', lx, lz);
      } else if (roll < 0.85) {
        tryPlaceItem('armor', 'armor', lx, lz);
      } else if (roll < 0.93) {
        tryPlaceItem('scope', pickRandomScope(), lx, lz);
      } else {
        tryPlaceItem('grenade', 'grenade', lx, lz);
      }
    }
  }

  // Reserve a few dynamic drop slots per weapon so swapping weapons never runs out of pool space
  for (const wId of WEAPON_IDS) {
    const pool = meshPools[wId];
    const reserveCount = Math.min(4, pool.cap - pool.used);
    for (let r = 0; r < reserveCount; r += 1) {
      if (items.length >= MAX_ITEMS) break;
      const ringIdx = items.length;
      const instIdx = pool.used;
      pool.used += 1;
      items.push({
        active: false,
        kind: 'weapon',
        subType: wId,
        x: 0,
        y: 0,
        z: 0,
        ammo: 0,
        amount: 0,
        rarityHex: WEAPONS[wId].rarityColor,
        rarityCss: WEAPONS[wId].rarityCss,
        label: WEAPONS[wId].name,
        phase: rng() * Math.PI * 2,
        meshKey: wId,
        instIdx,
        ringIdx,
        visibleLastFrame: false,
      });
    }
  }

  let cullDistSq = 56 * 56;
  let animInterval = 0;
  let lastAnimTime = -1;
  let lastAnimPx = Infinity;
  let lastAnimPz = Infinity;
  const dirtyPools = Object.create(null);

  return {
    items,

    setGraphicsPreset(presetId) {
      const cfg = getGraphicsConfig(presetId);
      cullDistSq = cfg.lootCullDist * cfg.lootCullDist;
      animInterval = cfg.id === 'low' ? 0.05 : cfg.id === 'medium' ? 0.032 : 0;
      lastAnimTime = -1;
    },

    /**
     * Animates floating/rotating loot within preset cull distance of player and hides distant/inactive instances.
     * Zero per-frame allocations.
     * @param {number} elapsedTime
     * @param {number} px
     * @param {number} pz
     */
    update(elapsedTime, px, pz) {
      const movedSq = (px - lastAnimPx) * (px - lastAnimPx) + (pz - lastAnimPz) * (pz - lastAnimPz);
      if (
        animInterval > 0 &&
        lastAnimTime >= 0 &&
        elapsedTime - lastAnimTime < animInterval &&
        movedSq < 2.25
      ) {
        return;
      }
      lastAnimTime = elapsedTime;
      lastAnimPx = px;
      lastAnimPz = pz;

      let ringsDirty = false;
      for (const k in dirtyPools) {
        dirtyPools[k] = false;
      }

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const dx = item.x - px;
        const dz = item.z - pz;
        const shouldShow = item.active && dx * dx + dz * dz <= cullDistSq;

        if (!shouldShow) {
          if (item.visibleLastFrame) {
            item.visibleLastFrame = false;
            ringMesh.setMatrixAt(item.ringIdx, zeroMatrix);
            glowMesh.setMatrixAt(item.ringIdx, zeroMatrix);
            meshPools[item.meshKey].mesh.setMatrixAt(item.instIdx, zeroMatrix);
            ringsDirty = true;
            dirtyPools[item.meshKey] = true;
          }
          continue;
        }

        item.visibleLastFrame = true;

        // Ground rarity ring + soft additive glow aura
        const pulse = animInterval >= 0.05 ? 1 : 1 + Math.sin(elapsedTime * 3.2 + item.phase) * 0.08;
        dummy.position.set(item.x, item.y + 0.04, item.z);
        dummy.rotation.set(0, elapsedTime * 0.6 + item.phase, 0);
        dummy.scale.set(pulse, 1, pulse);
        dummy.updateMatrix();
        ringMesh.setMatrixAt(item.ringIdx, dummy.matrix);
        glowMesh.setMatrixAt(item.ringIdx, dummy.matrix);
        ringsDirty = true;

        // Floating, rotating loot item
        const bob = Math.sin(elapsedTime * 2.8 + item.phase) * 0.1;
        dummy.position.set(item.x, item.y + 0.34 + bob, item.z);
        dummy.rotation.set(0, elapsedTime * 1.45 + item.phase, item.kind === 'weapon' ? 0.18 : 0);
        dummy.scale.setScalar(item.kind === 'weapon' ? 1.55 : 1.25);
        dummy.updateMatrix();
        meshPools[item.meshKey].mesh.setMatrixAt(item.instIdx, dummy.matrix);
        dirtyPools[item.meshKey] = true;
      }

      if (ringsDirty) {
        ringMesh.instanceMatrix.needsUpdate = true;
        glowMesh.instanceMatrix.needsUpdate = true;
      }
      for (const key in dirtyPools) {
        if (dirtyPools[key]) {
          meshPools[key].mesh.instanceMatrix.needsUpdate = true;
        }
      }
    },

    /**
     * Finds the nearest active ground loot item within pickup radius.
     * @param {number} px
     * @param {number} pz
     * @param {number} [maxRadius=2.5]
     */
    findNearestPickup(px, pz, maxRadius = 2.5) {
      let best = null;
      let bestDistSq = maxRadius * maxRadius;

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (!item.active) continue;
        const dx = item.x - px;
        const dz = item.z - pz;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = item;
        }
      }
      return best;
    },

    /**
     * Marks a loot item as picked up and hides its instances immediately.
     * @param {typeof items[number]} item
     */
    consumeItem(item) {
      if (!item || !item.active) return;
      item.active = false;
      item.visibleLastFrame = false;
      ringMesh.setMatrixAt(item.ringIdx, zeroMatrix);
      ringMesh.instanceMatrix.needsUpdate = true;
      glowMesh.setMatrixAt(item.ringIdx, zeroMatrix);
      glowMesh.instanceMatrix.needsUpdate = true;
      const pool = meshPools[item.meshKey];
      pool.mesh.setMatrixAt(item.instIdx, zeroMatrix);
      pool.mesh.instanceMatrix.needsUpdate = true;
    },

    /**
     * Drops a swapped-out weapon onto the ground at (x, z) using a pooled slot.
     * @param {number} x
     * @param {number} z
     * @param {string} weaponId
     * @param {number} ammoInMag
     */
    dropWeapon(x, z, weaponId, ammoInMag) {
      const offsetX = x + (rng() - 0.5) * 0.9;
      const offsetZ = z + (rng() - 0.5) * 0.9;
      const placed = tryPlaceItem('weapon', weaponId, offsetX, offsetZ, { ammo: ammoInMag });
      if (!placed) {
        allocateSlot('weapon', weaponId, x, z, { ammo: ammoInMag });
      }
    },

    /**
     * Drops a generic item (ammo/medkit/grenade) on bot death.
     * @param {'ammo'|'medkit'|'grenade'} kind
     * @param {string} subType
     * @param {number} x
     * @param {number} z
     * @param {object} [extra]
     */
    dropItem(kind, subType, x, z, extra = {}) {
      const offsetX = x + (rng() - 0.5) * 1.4;
      const offsetZ = z + (rng() - 0.5) * 1.4;
      const placed = tryPlaceItem(kind, subType, offsetX, offsetZ, extra);
      if (!placed) {
        allocateSlot(kind, subType, x, z, extra);
      }
    },

    dispose() {
      ringMesh.dispose();
      glowMesh.dispose();
      disposeToonMaterial(itemMat);
      disposeToonMaterial(ammoMat);
      disposeToonMaterial(scopeMat);
      for (const key of Object.keys(meshPools)) {
        meshPools[key].mesh.dispose();
      }
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}
