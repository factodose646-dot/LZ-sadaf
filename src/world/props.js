import * as THREE from 'three';
import { getGraphicsConfig } from '../data/graphicsConfig.js';
import { MAP_CONFIG, MAP_ZONES } from './mapData.js';
import {
  applyHeightAO,
  applyWorldBoxUVs,
  buildColoredPart,
  mergeAndClean,
  mergeSmoothParts,
  prepareSmoothPart,
} from './geometryUtils.js';
import { createSeededRng, getTerrainHeight } from './terrain.js';
import { getProceduralTexture } from '../utils/TextureFactory.js';

// --- Low / Far LOD Tactical Cover Geometries ---

function buildCrateLowGeometry() {
  const box = new THREE.BoxGeometry(1.15, 1.15, 1.15);
  const trim = new THREE.BoxGeometry(1.21, 0.12, 1.21);
  const parts = [
    buildColoredPart(box, 0x8d7252, { y: 0.575 }),
    buildColoredPart(trim, 0x5c5348, { y: 1.07 }),
    buildColoredPart(trim, 0x5c5348, { y: 0.10 }),
  ];
  box.dispose();
  trim.dispose();
  const geo = applyWorldBoxUVs(mergeAndClean(parts), 0.72);
  return applyHeightAO(geo, 0, 1.15, 0.80, 1.02);
}

function buildSandbagLowGeometry() {
  const bag = new THREE.BoxGeometry(0.76, 0.28, 0.44);
  const parts = [
    buildColoredPart(bag, 0x94876c, { x: -0.78, y: 0.14, ry: 0.04 }),
    buildColoredPart(bag, 0x897c62, { x: 0, y: 0.14, ry: -0.03 }),
    buildColoredPart(bag, 0x998c71, { x: 0.78, y: 0.14, ry: 0.05 }),
    buildColoredPart(bag, 0x9f9277, { x: -0.39, y: 0.41, ry: -0.02 }),
    buildColoredPart(bag, 0x8e8167, { x: 0.39, y: 0.41, ry: 0.03 }),
    buildColoredPart(bag, 0xa3967a, { x: 0, y: 0.67, ry: 0.01, sx: 0.94 }),
  ];
  bag.dispose();
  const geo = applyWorldBoxUVs(mergeAndClean(parts), 0.78);
  return applyHeightAO(geo, 0, 0.8, 0.80, 1.03);
}

// --- High / Detailed Military Tactical Cover Geometries ---

function buildCrateSmoothGeometry() {
  const body = new THREE.BoxGeometry(1.14, 1.14, 1.14);
  const rim = new THREE.BoxGeometry(1.20, 0.12, 1.20);
  const brace = new THREE.BoxGeometry(1.16, 0.09, 0.07);
  const clasp = new THREE.BoxGeometry(0.16, 0.24, 0.06);

  const parts = [
    prepareSmoothPart(body, { y: 0.57 }, { colorHex: 0x8d7252, uvScale: 0.72 }),
    prepareSmoothPart(rim, { y: 1.07 }, { colorHex: 0x625544, uvScale: 0.72 }),
    prepareSmoothPart(rim, { y: 0.09 }, { colorHex: 0x5c5040, uvScale: 0.72 }),
    prepareSmoothPart(brace, { y: 0.57, z: 0.56, rz: 0.68 }, { colorHex: 0x735e45, uvScale: 0.72 }),
    prepareSmoothPart(brace, { y: 0.57, z: -0.56, rz: -0.68 }, { colorHex: 0x735e45, uvScale: 0.72 }),
    prepareSmoothPart(clasp, { y: 0.94, z: 0.59 }, { colorHex: 0x565e64, uvScale: 0.8 }),
    prepareSmoothPart(clasp, { y: 0.94, z: -0.59 }, { colorHex: 0x565e64, uvScale: 0.8 }),
  ];

  body.dispose();
  rim.dispose();
  brace.dispose();
  clasp.dispose();

  const geo = applyWorldBoxUVs(mergeSmoothParts(parts), 0.72);
  return applyHeightAO(geo, 0, 1.15, 0.80, 1.03);
}

function buildSandbagSmoothGeometry() {
  const pillow = new THREE.SphereGeometry(0.5, 8, 6);

  const makeBag = (x, y, z, ry, sx, colorHex) =>
    prepareSmoothPart(
      pillow,
      { x, y, z, ry, sx: 0.82 * sx, sy: 0.30, sz: 0.48 },
      { colorHex, uvScale: 0.82 }
    );

  const parts = [
    makeBag(-0.78, 0.14, 0, 0.05, 1.0, 0x94876c),
    makeBag(0, 0.14, 0, -0.04, 1.02, 0x897c62),
    makeBag(0.78, 0.14, 0, 0.06, 1.0, 0x998c71),
    makeBag(-0.39, 0.39, 0, -0.03, 0.98, 0x9f9277),
    makeBag(0.39, 0.39, 0, 0.04, 0.98, 0x8e8167),
    makeBag(0, 0.63, 0, 0.02, 0.94, 0xa3967a),
  ];

  pillow.dispose();

  const geo = applyWorldBoxUVs(mergeSmoothParts(parts), 0.78);
  return applyHeightAO(geo, 0, 0.8, 0.80, 1.03);
}

function buildInstancedCluster(scene, geo, mat, transforms, castShadow, receiveShadow) {
  if (transforms.length === 0) return null;
  const inst = new THREE.InstancedMesh(geo, mat, transforms.length);
  inst.castShadow = castShadow;
  inst.receiveShadow = receiveShadow;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < transforms.length; i += 1) {
    const t = transforms[i];
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  scene.add(inst);
  return inst;
}

/**
 * Populates POIs with clean, GPU-instanced realistic military tactical cover
 * (weathered wood supply crates and burlap sandbag barricades) using PBR materials
 * on Medium/High and lightweight Lambert on Low. Unnecessary decorative clutter
 * (wooden fences, barrels, lamp posts, road signs, and dark outline hulls) is removed.
 *
 * @param {THREE.Scene} scene
 * @param {import('./collision.js').CollisionSystem} collision
 */
export function createProps(scene, collision) {
  const rng = createSeededRng(MAP_CONFIG.seed + 303);

  const crateLowGeo = buildCrateLowGeometry();
  const sandbagLowGeo = buildSandbagLowGeometry();
  const crateHighGeo = buildCrateSmoothGeometry();
  const sandbagHighGeo = buildSandbagSmoothGeometry();

  const woodTex = getProceduralTexture('woodPlanks');
  const clothTex = getProceduralTexture('clothWeave');

  const woodPbrMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
  });
  const woodLowMat = new THREE.MeshLambertMaterial({
    map: woodTex,
    vertexColors: true,
  });

  const clothPbrMat = new THREE.MeshStandardMaterial({
    map: clothTex,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
  });
  const clothLowMat = new THREE.MeshLambertMaterial({
    map: clothTex,
    vertexColors: true,
  });

  /** @type {Array<{ highMeshes: Array<{ mesh: THREE.InstancedMesh, pbrMat: THREE.Material, lowMat: THREE.Material }>, lowMeshes: Array<{ mesh: THREE.InstancedMesh, pbrMat: THREE.Material, lowMat: THREE.Material }>, x: number, z: number, radius: number }>} */
  const clusters = [];

  const sandbagLayouts = {
    cargo_bay: [
      { dx: 6, dz: 12, rotY: 0.5 },
      { dx: -12, dz: -16, rotY: -0.4 },
    ],
    rocky_hills: [
      { dx: -10, dz: -8, rotY: 0.65 },
      { dx: 11, dz: 9, rotY: -0.35 },
    ],
    office: [{ dx: 12, dz: -14, rotY: 0.8 }],
    village: [{ dx: -4, dz: -14, rotY: 0.15 }],
  };

  const spawn = MAP_CONFIG.playerSpawn;

  for (const zone of MAP_ZONES) {
    const crates = [];
    const sandbags = [];

    const clusterCount = zone.id === 'cargo_bay' ? 4 : 2;
    for (let i = 0; i < clusterCount; i += 1) {
      const angle = (i / clusterCount) * Math.PI * 2 + rng() * 0.5;
      const dist = 6 + rng() * 9;
      const x = zone.x + Math.cos(angle) * dist;
      const z = zone.z + Math.sin(angle) * dist;
      if (Math.hypot(x - spawn.x, z - spawn.z) < 6) continue;
      if (!collision.hasClearance(x, z, 1.0)) continue;

      const h = getTerrainHeight(x, z);
      const rotY = rng() * Math.PI;
      crates.push({ x, y: h, z, rotY });
      collision.addBox(x, z, 1.15, 1.15, rotY, false, 'wood');
    }

    const bags = sandbagLayouts[zone.id] || [];
    for (const s of bags) {
      const sx = zone.x + s.dx;
      const sz = zone.z + s.dz;
      if (!collision.hasClearance(sx, sz, 1.2)) continue;
      const h = getTerrainHeight(sx, sz);
      sandbags.push({ x: sx, y: h, z: sz, rotY: s.rotY });
      collision.addBox(sx, sz, 2.3, 0.56, s.rotY, false, 'dirt');
    }

    const highMeshes = [];
    const lowMeshes = [];

    const addPair = (highGeo, lowGeo, pbrMat, lowMat, list, castShadow, receiveShadow) => {
      const hi = buildInstancedCluster(scene, highGeo, pbrMat, list, castShadow, receiveShadow);
      const lo = buildInstancedCluster(scene, lowGeo, lowMat, list, castShadow, receiveShadow);
      if (hi) highMeshes.push({ mesh: hi, pbrMat, lowMat });
      if (lo) {
        lo.visible = false;
        lowMeshes.push({ mesh: lo, pbrMat, lowMat });
      }
    };

    addPair(crateHighGeo, crateLowGeo, woodPbrMat, woodLowMat, crates, true, true);
    addPair(sandbagHighGeo, sandbagLowGeo, clothPbrMat, clothLowMat, sandbags, true, true);

    if (highMeshes.length > 0 || lowMeshes.length > 0) {
      clusters.push({
        highMeshes,
        lowMeshes,
        x: zone.x,
        z: zone.z,
        radius: 26,
      });
    }
  }

  const _propSphere = new THREE.Sphere();
  const shadowDistSq = 36 * 36;
  let propCullDist = 72;
  let propNearDistSq = 44 * 44;
  let forceLow = false;
  let shadowsEnabled = true;
  let lastPx = 0;
  let lastPz = 0;
  let lastAlt = 0;
  /** @type {THREE.Frustum | null} */
  let lastFrustum = null;

  return {
    setOutlinesEnabled() {
      // Tactical PBR props intentionally omit cartoon outlines.
    },

    setGraphicsPreset(presetId) {
      const cfg = getGraphicsConfig(presetId);
      propCullDist = cfg.propCullDist;
      const nearD = cfg.propNearDist ?? 44;
      propNearDistSq = nearD * nearD;
      forceLow = cfg.id === 'low';
      shadowsEnabled = Boolean(cfg.shadows);

      for (let i = 0; i < clusters.length; i += 1) {
        const c = clusters[i];
        for (let m = 0; m < c.highMeshes.length; m += 1) {
          const item = c.highMeshes[m];
          item.mesh.material = forceLow ? item.lowMat : item.pbrMat;
        }
        for (let m = 0; m < c.lowMeshes.length; m += 1) {
          const item = c.lowMeshes[m];
          item.mesh.material = forceLow ? item.lowMat : item.pbrMat;
        }
      }

      this.updateVisibility(lastPx, lastPz, lastAlt, lastFrustum);
    },

    /**
     * Distance + camera frustum culling + High/Low LOD switching + near-player shadow toggling per cluster.
     * @param {number} px
     * @param {number} pz
     * @param {number} [altitude=0]
     * @param {THREE.Frustum | null} [frustum=null]
     */
    updateVisibility(px, pz, altitude = 0, frustum = null) {
      lastPx = px;
      lastPz = pz;
      lastAlt = altitude;
      lastFrustum = frustum;

      const effectiveCull = altitude > 15 ? Math.max(115, propCullDist * 1.85) : propCullDist;
      const effectiveCullSq = effectiveCull * effectiveCull;
      const allowShadows = shadowsEnabled && altitude < 18;
      const allowHigh = !forceLow && altitude < 28;

      for (let i = 0; i < clusters.length; i += 1) {
        const p = clusters[i];
        const dx = p.x - px;
        const dz = p.z - pz;
        const dSq = dx * dx + dz * dz;
        let visible = dSq < effectiveCullSq;
        if (visible && frustum) {
          visible = frustum.intersectsSphere(_propSphere.set(p.x, 2, p.z, p.radius));
        }
        const useHigh = visible && allowHigh && dSq < propNearDistSq;
        const castShadow = visible && allowShadows && dSq < shadowDistSq;

        for (let m = 0; m < p.highMeshes.length; m += 1) {
          p.highMeshes[m].mesh.visible = visible && useHigh;
          p.highMeshes[m].mesh.castShadow = castShadow;
        }
        for (let m = 0; m < p.lowMeshes.length; m += 1) {
          p.lowMeshes[m].mesh.visible = visible && !useHigh;
          p.lowMeshes[m].mesh.castShadow = castShadow;
        }
      }
    },

    dispose() {
      crateLowGeo.dispose();
      sandbagLowGeo.dispose();
      crateHighGeo.dispose();
      sandbagHighGeo.dispose();
      woodPbrMat.dispose();
      woodLowMat.dispose();
      clothPbrMat.dispose();
      clothLowMat.dispose();
      for (const p of clusters) {
        for (const m of p.highMeshes) {
          scene.remove(m.mesh);
          m.mesh.dispose();
        }
        for (const m of p.lowMeshes) {
          scene.remove(m.mesh);
          m.mesh.dispose();
        }
      }
    },
  };
}
