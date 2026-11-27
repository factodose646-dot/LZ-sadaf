import * as THREE from 'three';
import { getGraphicsConfig } from '../data/graphicsConfig.js';
import { MAP_CONFIG, MAP_ZONES } from './mapData.js';
import { createSeededRng, getMinRoadDistance, getTerrainHeight } from './terrain.js';

const GRASS_GRID = 8;
const CHUNK_SIZE = MAP_CONFIG.islandSize / GRASS_GRID;

function getGrassChunkIdx(x, z) {
  const cx = Math.max(
    0,
    Math.min(GRASS_GRID - 1, Math.floor((x + MAP_CONFIG.islandHalfSize) / CHUNK_SIZE))
  );
  const cz = Math.max(
    0,
    Math.min(GRASS_GRID - 1, Math.floor((z + MAP_CONFIG.islandHalfSize) / CHUNK_SIZE))
  );
  return cz * GRASS_GRID + cx;
}

function getGrassChunkCenter(idx) {
  const cx = idx % GRASS_GRID;
  const cz = Math.floor(idx / GRASS_GRID);
  return {
    x: -MAP_CONFIG.islandHalfSize + (cx + 0.5) * CHUNK_SIZE,
    z: -MAP_CONFIG.islandHalfSize + (cz + 0.5) * CHUNK_SIZE,
  };
}

/**
 * Builds the ultra-lightweight 3-blade crossed tuft geometry used on Low graphics preset (6 tris).
 */
function buildLowGrassTuftGeometry() {
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];

  const bladeCount = 3;
  const baseHalfW = 0.21;
  const topHalfW = 0.04;
  const height = 0.50;
  const flare = 0.14;

  for (let i = 0; i < bladeCount; i += 1) {
    const angle = (i / bladeCount) * Math.PI + 0.25;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const nx = -sin;
    const nz = cos;

    const leanSign = i % 2 === 0 ? 1 : -1;
    const offX = nx * flare * leanSign;
    const offZ = nz * flare * leanSign;

    const vBase = i * 4;
    positions.push(
      -cos * baseHalfW, 0, -sin * baseHalfW,
      cos * baseHalfW, 0, sin * baseHalfW,
      cos * topHalfW + offX, height, sin * topHalfW + offZ,
      -cos * topHalfW + offX, height, -sin * topHalfW + offZ
    );

    for (let k = 0; k < 4; k += 1) {
      normals.push(nx * 0.26, 0.93, nz * 0.26);
    }

    // Dark soil-anchored root -> sunlit natural tip
    colors.push(
      0.40, 0.42, 0.34,
      0.40, 0.42, 0.34,
      0.98, 1.00, 0.90,
      0.98, 1.00, 0.90
    );

    indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a realistic 5-blade curved 3D meadow grass clump (15 tris) with natural outward arch,
 * varied blade heights, smooth upward normals, and dark root-to-tip ambient occlusion gradient.
 */
function buildCurvedGrassTuftGeometry() {
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];

  const bladeSpecs = [
    { angle: 0.18, rad: 0.04, h: 0.58, arch: 0.21, w: 0.088, shade: 1.02 },
    { angle: 1.44, rad: 0.08, h: 0.49, arch: 0.23, w: 0.082, shade: 0.94 },
    { angle: 2.68, rad: 0.06, h: 0.55, arch: 0.22, w: 0.085, shade: 0.98 },
    { angle: 3.92, rad: 0.08, h: 0.44, arch: 0.24, w: 0.080, shade: 0.90 },
    { angle: 5.18, rad: 0.07, h: 0.52, arch: 0.20, w: 0.084, shade: 0.96 },
  ];

  const segs = 2;

  for (let b = 0; b < bladeSpecs.length; b += 1) {
    const spec = bladeSpecs[b];
    const dirX = Math.cos(spec.angle);
    const dirZ = Math.sin(spec.angle);
    const sideX = -dirZ;
    const sideZ = dirX;
    const startX = dirX * spec.rad;
    const startZ = dirZ * spec.rad;

    const baseVert = positions.length / 3;

    for (let s = 0; s <= segs; s += 1) {
      const t = s / segs;
      const archCurve = t * t;
      const y = spec.h * (t - 0.11 * archCurve * t);
      const out = spec.arch * archCurve;
      const cx = startX + dirX * out;
      const cz = startZ + dirZ * out;

      // Grounded dark soil-matched root -> sunlit olive/straw tip
      const cr = (0.36 + 0.64 * t) * spec.shade;
      const cg = (0.40 + 0.62 * t) * spec.shade;
      const cb = (0.28 + 0.58 * t) * spec.shade;

      const nx = dirX * (0.25 + 0.34 * t);
      const ny = 0.94 - 0.16 * t;
      const nz = dirZ * (0.25 + 0.34 * t);
      const nLen = Math.hypot(nx, ny, nz) || 1;

      if (s === segs) {
        positions.push(cx, y, cz);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        colors.push(cr, cg, cb);
      } else {
        const halfW = spec.w * (1 - t * 0.72);
        positions.push(
          cx - sideX * halfW, y, cz - sideZ * halfW,
          cx + sideX * halfW, y, cz + sideZ * halfW
        );
        normals.push(
          nx / nLen, ny / nLen, nz / nLen,
          nx / nLen, ny / nLen, nz / nLen
        );
        colors.push(cr, cg, cb, cr, cg, cb);
      }
    }

    for (let s = 0; s < segs - 1; s += 1) {
      const r0 = baseVert + s * 2;
      const r1 = r0 + 2;
      indices.push(r0, r0 + 1, r1 + 1, r0, r1 + 1, r1);
    }
    const lastPair = baseVert + (segs - 1) * 2;
    const tipIdx = lastPair + 2;
    indices.push(lastPair, lastPair + 1, tipIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Applies GPU wind sway and smooth distance-fade scale-down so distant grass chunks shrink cleanly
 * before exiting the cull radius.
 */
function attachGrassShader(mat, grassUniforms) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.uniforms.uWindStrength = grassUniforms.uWindStrength;
    shader.uniforms.uFocusPos = grassUniforms.uFocusPos;
    shader.uniforms.uFadeRangeSq = grassUniforms.uFadeRangeSq;
    shader.vertexShader =
      `uniform float uTime;\nuniform float uWindStrength;\nuniform vec2 uFocusPos;\nuniform vec2 uFadeRangeSq;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float grassSway = smoothstep(0.05, 0.56, position.y);
         #ifdef USE_INSTANCING
           vec3 gOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
           vec2 gDelta = gOrigin.xz - uFocusPos;
           float gDistSq = dot(gDelta, gDelta);
           float gFade = 1.0 - smoothstep(uFadeRangeSq.x, uFadeRangeSq.y, gDistSq);
           transformed *= gFade;
           float gPhase = gOrigin.x * 0.27 + gOrigin.z * 0.21;
         #else
           float gPhase = 0.0;
         #endif
         if (uWindStrength > 0.01) {
           float breeze = sin(uTime * 2.3 + gPhase) + sin(uTime * 3.9 + gPhase * 1.4) * 0.28;
           transformed.x += breeze * 0.085 * grassSway * uWindStrength;
           transformed.z += cos(uTime * 1.9 + gPhase * 0.9) * 0.055 * grassSway * uWindStrength;
         }`
      );
  };
}

/**
 * Generates instanced 3D military meadow grass clumps with realistic olive/moss/khaki shades,
 * 8x8 chunking, frustum + distance culling, smooth distance shrink, and quality-scaled geometry/density.
 *
 * @param {THREE.Scene} scene
 * @param {import('./collision.js').CollisionSystem} collision
 */
export function createTallGrass(scene, collision) {
  const rng = createSeededRng(MAP_CONFIG.seed + 919);
  const lowTuftGeo = buildLowGrassTuftGeometry();
  const smoothTuftGeo = buildCurvedGrassTuftGeometry();

  const grassUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 1 },
    uFocusPos: { value: new THREE.Vector2(0, 0) },
    uFadeRangeSq: { value: new THREE.Vector2(22 * 22, 34 * 34) },
  };

  const pbrGrassMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.87,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachGrassShader(pbrGrassMat, grassUniforms);

  const lowGrassMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  attachGrassShader(lowGrassMat, grassUniforms);

  const cargoZone = MAP_ZONES.find((z) => z.id === 'cargo_bay');
  const officeZone = MAP_ZONES.find((z) => z.id === 'office');
  const farmZone = MAP_ZONES.find((z) => z.id === 'farm');
  const rockyZone = MAP_ZONES.find((z) => z.id === 'rocky_hills');

  const isGrassAllowed = (x, z, h) => {
    if (h < 1.58 || h > 5.4) return false;

    // Keep grass off steep rocky slopes
    const slopeX = Math.abs(getTerrainHeight(x + 0.8, z) - getTerrainHeight(x - 0.8, z));
    const slopeZ = Math.abs(getTerrainHeight(x, z + 0.8) - getTerrainHeight(x, z - 0.8));
    if (slopeX > 0.42 || slopeZ > 0.42) return false;

    const road = getMinRoadDistance(x, z);
    if (road.distance < road.width * 0.78 + 0.75) return false;

    if (cargoZone && Math.hypot(x - cargoZone.x, z - cargoZone.z) < cargoZone.radius * 0.56) {
      return false;
    }
    if (officeZone && Math.hypot(x - officeZone.x, z - officeZone.z) < officeZone.radius * 0.54) {
      return false;
    }

    // Keep tufts outside buildings + immediate porch/loot skirt
    for (let i = 0; i < collision.buildings.length; i += 1) {
      const b = collision.buildings[i];
      const rx = x - b.x;
      const rz = z - b.z;
      const lx = rx * b.cos - rz * b.sin;
      const lz = rx * b.sin + rz * b.cos;
      if (Math.abs(lx) < b.halfW + 1.0 && Math.abs(lz) < b.halfD + 1.0) {
        return false;
      }
    }
    return true;
  };

  // Natural muted military grassland palette (zero neon lime)
  const oliveGreens = [0x5d723d, 0x677c45, 0x536837];
  const deepMossGreens = [0x41562e, 0x495f34, 0x394b28];
  const dryKhakiBrowns = [0x8d814f, 0x7c7245, 0x978955];

  const buckets = Array.from({ length: GRASS_GRID * GRASS_GRID }, () => []);
  const targetTufts = 2400;
  let totalPlaced = 0;

  // Scatter natural meadow patches + general clumps
  for (let attempt = 0; attempt < 8800 && totalPlaced < targetTufts; attempt += 1) {
    const x = (rng() * 2 - 1) * 168;
    const z = (rng() * 2 - 1) * 168;
    const h = getTerrainHeight(x, z);
    if (!isGrassAllowed(x, z, h)) continue;

    // Natural spatial clustering so meadows and soil clearings alternate organically
    const patchWave = Math.sin(x * 0.085) * Math.cos(z * 0.085) + Math.sin((x + z) * 0.048) * 0.5;
    if (patchWave < -0.32 && rng() < 0.76) continue;

    const dFarm = farmZone ? Math.hypot(x - farmZone.x, z - farmZone.z) : 999;
    const dRocky = rockyZone ? Math.hypot(x - rockyZone.x, z - rockyZone.z) : 999;
    const dryBias = dFarm < 44 || dRocky < 48 || h > 4.0 ? 0.34 : 0.18;

    const roll = rng();
    let tint;
    if (roll < dryBias) {
      tint = dryKhakiBrowns[Math.floor(rng() * dryKhakiBrowns.length)];
    } else if (roll < dryBias + 0.44) {
      tint = oliveGreens[Math.floor(rng() * oliveGreens.length)];
    } else {
      tint = deepMossGreens[Math.floor(rng() * deepMossGreens.length)];
    }

    const sx = 0.86 + rng() * 0.62;
    const sy = 0.72 + rng() * 0.68;
    const item = {
      x,
      y: h - 0.05,
      z,
      rotY: rng() * Math.PI * 2,
      sx,
      sy,
      sz: sx,
      tint,
    };
    buckets[getGrassChunkIdx(x, z)].push(item);
    totalPlaced += 1;
  }

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  /** @type {Array<{ mesh: THREE.InstancedMesh, cx: number, cz: number, total: number }>} */
  const chunks = [];

  for (let i = 0; i < buckets.length; i += 1) {
    const list = buckets[i];
    if (list.length === 0) continue;

    // Fisher-Yates shuffle deterministically so lowering `mesh.count` drops density uniformly
    for (let k = list.length - 1; k > 0; k -= 1) {
      const swapIdx = Math.floor(rng() * (k + 1));
      const tmp = list[k];
      list[k] = list[swapIdx];
      list[swapIdx] = tmp;
    }

    const inst = new THREE.InstancedMesh(smoothTuftGeo, pbrGrassMat, list.length);
    inst.castShadow = false;
    inst.receiveShadow = false;

    for (let j = 0; j < list.length; j += 1) {
      const item = list[j];
      dummy.position.set(item.x, item.y, item.z);
      dummy.rotation.set(0, item.rotY, 0);
      dummy.scale.set(item.sx, item.sy, item.sz);
      dummy.updateMatrix();
      inst.setMatrixAt(j, dummy.matrix);

      color.setHex(item.tint);
      inst.setColorAt(j, color);
    }

    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();

    scene.add(inst);
    const center = getGrassChunkCenter(i);
    chunks.push({ mesh: inst, cx: center.x, cz: center.z, total: list.length });
  }

  const chunkHalfDiag = CHUNK_SIZE * 0.72;
  const _grassSphere = new THREE.Sphere();
  let baseCullDist = 34;
  let grassCullDist = baseCullDist + chunkHalfDiag;
  let grassDensity = 0.56;
  let lastPx = 0;
  let lastPz = 0;
  let lastAlt = 0;
  /** @type {THREE.Frustum | null} */
  let lastFrustum = null;

  return {
    setGraphicsPreset(presetId) {
      const cfg = getGraphicsConfig(presetId);
      const isLow = cfg.id === 'low';
      grassUniforms.uWindStrength.value = cfg.treeSway ? 1.0 : 0.0;
      baseCullDist = cfg.grassCullDist ?? 34;
      grassCullDist = baseCullDist + chunkHalfDiag;
      grassDensity = cfg.grassDensity ?? 0.56;
      const targetGeo = cfg.grassTuftDetail === 'low' ? lowTuftGeo : smoothTuftGeo;
      const targetMat = isLow ? lowGrassMat : pbrGrassMat;

      for (let i = 0; i < chunks.length; i += 1) {
        const c = chunks[i];
        if (c.mesh.geometry !== targetGeo) {
          c.mesh.geometry = targetGeo;
        }
        if (c.mesh.material !== targetMat) {
          c.mesh.material = targetMat;
        }
        c.mesh.count = Math.max(1, Math.floor(c.total * grassDensity));
      }
      this.updateVisibility(lastPx, lastPz, lastAlt, lastFrustum);
    },

    update(elapsedTime) {
      grassUniforms.uTime.value = elapsedTime;
    },

    updateVisibility(px, pz, altitude = 0, frustum = null) {
      lastPx = px;
      lastPz = pz;
      lastAlt = altitude;
      lastFrustum = frustum;

      // Hide tall grass when flying high in cargo plane / skydiving to keep aerial FPS high
      if (altitude > 26) {
        for (let i = 0; i < chunks.length; i += 1) {
          chunks[i].mesh.visible = false;
        }
        return;
      }

      grassUniforms.uFocusPos.value.set(px, pz);
      const fadeEnd = baseCullDist + (altitude > 10 ? 12 : 0) + 4;
      const fadeStart = Math.max(8, fadeEnd - 12);
      grassUniforms.uFadeRangeSq.value.set(fadeStart * fadeStart, fadeEnd * fadeEnd);

      const maxDist = grassCullDist + (altitude > 10 ? 12 : 0);
      const maxDistSq = maxDist * maxDist;
      const cullRad = chunkHalfDiag + 3;

      for (let i = 0; i < chunks.length; i += 1) {
        const c = chunks[i];
        const dx = c.cx - px;
        const dz = c.cz - pz;
        let vis = dx * dx + dz * dz < maxDistSq;
        if (vis && frustum) {
          vis = frustum.intersectsSphere(_grassSphere.set(c.cx, 2.5, c.cz, cullRad));
        }
        c.mesh.visible = vis;
      }
    },

    dispose() {
      lowTuftGeo.dispose();
      smoothTuftGeo.dispose();
      pbrGrassMat.dispose();
      lowGrassMat.dispose();
      for (let i = 0; i < chunks.length; i += 1) {
        scene.remove(chunks[i].mesh);
        chunks[i].mesh.dispose();
      }
    },
  };
}
