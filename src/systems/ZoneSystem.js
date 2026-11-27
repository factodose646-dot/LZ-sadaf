import * as THREE from 'three';
import { DEFAULT_MAP_ID, getMapById } from '../data/maps.js';
import {
  ZONE_CHECK_INTERVAL,
  ZONE_INITIAL_RADIUS,
  ZONE_POST_PLANE_DELAY,
  ZONE_STAGES,
} from '../data/zoneConfig.js';
import { clamp } from '../utils/math.js';
import { gameEvents, GAME_EVENTS } from '../core/EventBus.js';
import { MAP_ZONES } from '../world/mapData.js';
import { createSeededRng, getTerrainHeight, isWalkablePoint } from '../world/terrain.js';

const NEXT_RING_SEGMENTS = 64;
const WALL_HEIGHT = 72;

/**
 * Checks whether a candidate safe circle center is safely on playable ground.
 * For Island Wilds, verifies dry terrain & shoreline; for compact maps, checks map bounds & walkability.
 */
function isCircleCenterValid(cx, cz, radius, cfg) {
  if (cfg.hasWater) {
    if (getTerrainHeight(cx, cz) < 1.1) {
      return false;
    }

    const checkR = radius <= 52 ? radius : Math.min(radius * 0.35, 22);
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const px = cx + Math.cos(a) * checkR;
      const pz = cz + Math.sin(a) * checkR;
      if (getTerrainHeight(px, pz) < 0.45) {
        return false;
      }
    }
    return true;
  }

  const bounds = cfg.bounds;
  const edgePad = Math.min(radius * 0.4, 8);
  if (
    cx < bounds.minX + edgePad ||
    cx > bounds.maxX - edgePad ||
    cz < bounds.minZ + edgePad ||
    cz > bounds.maxZ - edgePad
  ) {
    return false;
  }
  return isWalkablePoint(cx, cz);
}

/**
 * Picks the next safe circle strictly inside the current circle on playable ground.
 */
function pickNextCircle(currX, currZ, currR, nextR, rng, cfg, out) {
  const maxOffset = Math.max(0, (currR - nextR) * 0.72);
  const pois = cfg.pois && cfg.pois.length > 0 ? cfg.pois : MAP_ZONES;

  for (let attempt = 0; attempt < 28; attempt += 1) {
    const ang = rng() * Math.PI * 2;
    const dist = Math.sqrt(rng()) * maxOffset;
    const cx = currX + Math.cos(ang) * dist;
    const cz = currZ + Math.sin(ang) * dist;
    if (isCircleCenterValid(cx, cz, nextR, cfg)) {
      out.x = cx;
      out.z = cz;
      return;
    }
  }

  // Fallback: choose a playable POI or pull toward map center inside maxOffset
  let fallbackX = cfg.hasWater ? 4 : 0;
  let fallbackZ = cfg.hasWater ? 14 : 0;
  for (let i = 0; i < pois.length; i += 1) {
    const z = pois[i];
    const d = Math.hypot(z.x - currX, z.z - currZ);
    if (d <= maxOffset && isCircleCenterValid(z.x, z.z, nextR, cfg)) {
      fallbackX = z.x;
      fallbackZ = z.z;
      break;
    }
  }

  const dx = fallbackX - currX;
  const dz = fallbackZ - currZ;
  const d = Math.hypot(dx, dz);
  if (d > maxOffset && d > 0.001) {
    out.x = currX + (dx / d) * maxOffset;
    out.z = currZ + (dz / d) * maxOffset;
  } else {
    out.x = fallbackX;
    out.z = fallbackZ;
  }
}

/**
 * Phase 6 Battle Royale Safe Zone System:
 * - 6 progressive shrinking stages starting after cargo plane exits
 * - Single animated glowing blue ShaderMaterial cylinder wall + terrain-conforming white next-circle line
 * - Zero per-frame allocations, max 5 Hz zone damage & status checks
 *
 * @param {THREE.Scene} scene
 * @param {number} matchSeed
 * @param {object | null} [mapConfig=null]
 */
export function createZoneSystem(scene, matchSeed, mapConfig = null) {
  const mapCfg = mapConfig || getMapById(DEFAULT_MAP_ID);
  const zoneCfg = mapCfg.zone || {
    initialRadius: ZONE_INITIAL_RADIUS,
    postPlaneDelay: ZONE_POST_PLANE_DELAY,
    baseY: 0,
    stages: ZONE_STAGES,
  };
  const stages = zoneCfg.stages || ZONE_STAGES;
  const initialRadius = zoneCfg.initialRadius || ZONE_INITIAL_RADIUS;
  const baseY = typeof zoneCfg.baseY === 'number' ? zoneCfg.baseY : 0;
  const ringFloorY = mapCfg.hasWater ? 0.12 : mapCfg.waterLevel;

  const rng = createSeededRng((matchSeed ^ 0x517cc1b7) >>> 0);
  const disposables = [];

  // 1. Glowing blue energy cylinder wall (1 mesh, scaled dynamically)
  const wallGeo = new THREE.CylinderGeometry(1, 1, WALL_HEIGHT, 48, 1, true);
  wallGeo.translate(0, WALL_HEIGHT * 0.5, 0);

  const wallMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color(0x1d4ed8) },
      uGlowColor: { value: new THREE.Color(0x60a5fa) },
      uRimColor: { value: new THREE.Color(0xbae6fd) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBaseColor;
      uniform vec3 uGlowColor;
      uniform vec3 uRimColor;
      varying vec2 vUv;

      void main() {
        // Soft vertical energy bands + shimmering horizontal border edge
        float heightFade = smoothstep(1.0, 0.14, vUv.y);
        float bottomEdge = 1.0 - smoothstep(0.0, 0.09, vUv.y);
        float waveA = 0.5 + 0.5 * sin(vUv.y * 28.0 - uTime * 2.6);
        float waveB = 0.5 + 0.5 * sin(vUv.x * 50.265 + uTime * 1.4);
        float pulse = waveA * 0.55 + waveB * 0.45;

        vec3 col = mix(uBaseColor, uGlowColor, pulse * 0.78);
        col = mix(col, uRimColor * 1.45, bottomEdge * 0.92);

        float alpha = (0.24 + pulse * 0.14) * heightFade + bottomEdge * 0.42;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.84));
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
  });

  const wallMesh = new THREE.Mesh(wallGeo, wallMat);
  wallMesh.frustumCulled = false;
  wallMesh.renderOrder = 6;
  wallMesh.visible = false;
  scene.add(wallMesh);
  disposables.push(wallGeo, wallMat);

  // 2. Thin white line on the ground marking the next safe circle
  const ringPositions = new Float32Array(NEXT_RING_SEGMENTS * 3);
  const ringGeo = new THREE.BufferGeometry();
  ringGeo.setAttribute('position', new THREE.BufferAttribute(ringPositions, 3));
  const ringMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  });
  const nextRingLine = new THREE.LineLoop(ringGeo, ringMat);
  nextRingLine.frustumCulled = false;
  nextRingLine.renderOrder = 7;
  nextRingLine.visible = false;
  scene.add(nextRingLine);
  disposables.push(ringGeo, ringMat);

  // State
  let phase = 'PRE_ZONE'; // 'PRE_ZONE' | 'WAIT' | 'SHRINK' | 'FINAL'
  let isActive = false;
  let hasNextCircle = false;
  let stageIndex = 0; // 0..5
  let preZoneDelay = zoneCfg.postPlaneDelay ?? ZONE_POST_PLANE_DELAY;
  let planeDoneSeen = false;
  let stageTimer = stages[0].waitTime;
  let checkAccum = 0;
  let visualTime = 0;

  let startX = 0;
  let startZ = 0;
  let startR = initialRadius;

  const currentCenter = { x: 0, z: 0 };
  let currentRadius = initialRadius;

  const nextCenter = { x: 0, z: 0 };
  let nextRadius = stages[0].endRadius;

  let currentDps = stages[0].dps;
  let playerOutside = false;

  const updateNextRingGeometry = () => {
    const pos = ringGeo.attributes.position;
    for (let i = 0; i < NEXT_RING_SEGMENTS; i += 1) {
      const ang = (i / NEXT_RING_SEGMENTS) * Math.PI * 2;
      const wx = nextCenter.x + Math.cos(ang) * nextRadius;
      const wz = nextCenter.z + Math.sin(ang) * nextRadius;
      const wy = Math.max(ringFloorY, getTerrainHeight(wx, wz)) + 0.24;
      pos.setXYZ(i, wx, wy, wz);
    }
    pos.needsUpdate = true;
    nextRingLine.visible = hasNextCircle;
  };

  const beginStage = (idx) => {
    stageIndex = idx;
    const cfg = stages[idx];
    startX = currentCenter.x;
    startZ = currentCenter.z;
    startR = currentRadius;

    nextRadius = cfg.endRadius;
    pickNextCircle(startX, startZ, startR, nextRadius, rng, mapCfg, nextCenter);

    currentDps = cfg.dps;
    stageTimer = cfg.waitTime;
    phase = 'WAIT';
    hasNextCircle = true;
    updateNextRingGeometry();
  };

  const syncWallTransform = () => {
    wallMesh.position.set(currentCenter.x, baseY - 2, currentCenter.z);
    wallMesh.scale.set(currentRadius, 1, currentRadius);
  };

  return {
    currentCenter,
    nextCenter,

    get initialRadius() {
      return initialRadius;
    },

    get isActive() {
      return isActive;
    },

    get hasNextCircle() {
      return hasNextCircle;
    },

    get currentRadius() {
      return currentRadius;
    },

    get nextRadius() {
      return nextRadius;
    },

    get stageNumber() {
      return Math.min(stages.length, stageIndex + 1);
    },

    get isShrinking() {
      return phase === 'SHRINK';
    },

    get isFinal() {
      return phase === 'FINAL';
    },

    get timeRemaining() {
      if (phase === 'PRE_ZONE') {
        return Math.max(0, preZoneDelay) + stages[0].waitTime;
      }
      return Math.max(0, stageTimer);
    },

    get currentDps() {
      return currentDps;
    },

    get isPlayerOutside() {
      return isActive && playerOutside;
    },

    /**
     * Checks if world coordinate (x, z) is outside the current safe circle.
     * @param {number} x
     * @param {number} z
     * @param {number} [margin=0]
     */
    isPointOutside(x, z, margin = 0) {
      if (!isActive) return false;
      const r = Math.max(0, currentRadius - margin);
      const dx = x - currentCenter.x;
      const dz = z - currentCenter.z;
      return dx * dx + dz * dz > r * r;
    },

    /**
     * Checks if world coordinate (x, z) is outside the next safe circle.
     * @param {number} x
     * @param {number} z
     * @param {number} [margin=0]
     */
    isPointOutsideNext(x, z, margin = 0) {
      if (!isActive || !hasNextCircle) return false;
      const r = Math.max(0, nextRadius - margin);
      const dx = x - nextCenter.x;
      const dz = z - nextCenter.z;
      return dx * dx + dz * dz > r * r;
    },

    /**
     * Advances zone countdown/shrinking and applies 5Hz storm DPS to grounded actors outside.
     *
     * @param {number} dt
     * @param {Array<object>} actors
     * @param {ReturnType<import('../entities/Plane.js').createCargoPlane>} plane
     * @param {(victim: any, attacker: any, weaponName: string) => void} onActorDeath
     */
    update(dt, actors, plane, onActorDeath) {
      visualTime += dt;
      wallMat.uniforms.uTime.value = visualTime;

      // 1. Wait until plane finishes & ~30s landing buffer elapses
      if (phase === 'PRE_ZONE') {
        if (!planeDoneSeen && !plane.isActive) {
          planeDoneSeen = true;
        }
        if (planeDoneSeen) {
          preZoneDelay -= dt;
        if (preZoneDelay <= 0) {
            isActive = true;
            wallMesh.visible = true;
            beginStage(0);
            syncWallTransform();
            gameEvents.emit(GAME_EVENTS.ZONE_WARNING);
          }
        }
        return;
      }

      // 2. Stage WAIT -> SHRINK -> next stage or FINAL
      const cfg = stages[stageIndex];
      if (phase === 'WAIT') {
        stageTimer -= dt;
        if (stageTimer <= 0) {
          phase = 'SHRINK';
          stageTimer = cfg.shrinkTime;
          gameEvents.emit(GAME_EVENTS.ZONE_WARNING);
        }
      } else if (phase === 'SHRINK') {
        stageTimer -= dt;
        const progress = clamp(1 - stageTimer / cfg.shrinkTime, 0, 1);
        currentCenter.x = startX + (nextCenter.x - startX) * progress;
        currentCenter.z = startZ + (nextCenter.z - startZ) * progress;
        currentRadius = startR + (nextRadius - startR) * progress;
        syncWallTransform();

        if (stageTimer <= 0) {
          currentCenter.x = nextCenter.x;
          currentCenter.z = nextCenter.z;
          currentRadius = nextRadius;
          syncWallTransform();

          if (stageIndex + 1 < stages.length) {
            beginStage(stageIndex + 1);
          } else {
            phase = 'FINAL';
            hasNextCircle = false;
            nextRingLine.visible = false;
            stageTimer = 0;
          }
        }
      }

      // 3. Zone boundary & DPS damage check capped at 5 Hz (every 200ms)
      checkAccum += dt;
      if (checkAccum < ZONE_CHECK_INTERVAL) return;

      const tickDt = checkAccum;
      checkAccum = 0;
      const dmgThisTick = currentDps * tickDt;
      const radSq = currentRadius * currentRadius;

      for (let i = 0; i < actors.length; i += 1) {
        const actor = actors[i];
        if (actor.isDead) {
          if (actor.isPlayer) playerOutside = false;
          continue;
        }

        // Nobody takes zone damage while in plane, freefall, or parachute
        if (actor.dropState !== 'grounded') {
          if (actor.isPlayer) playerOutside = false;
          continue;
        }

        const ax = actor.isPlayer ? actor.position.x : actor.x;
        const az = actor.isPlayer ? actor.position.z : actor.z;
        const dx = ax - currentCenter.x;
        const dz = az - currentCenter.z;
        const outside = dx * dx + dz * dz > radSq;

        if (actor.isPlayer) {
          playerOutside = outside;
        }

        if (outside && dmgThisTick > 0) {
          actor.takeDamage(dmgThisTick, null, 'Zone', onActorDeath);
          if (actor.isPlayer && !actor.isDead) {
            gameEvents.emit(GAME_EVENTS.ZONE_DAMAGE);
          }
        }
      }
    },

    dispose() {
      scene.remove(wallMesh);
      scene.remove(nextRingLine);
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}
