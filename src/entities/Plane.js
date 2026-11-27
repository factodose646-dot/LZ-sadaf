import * as THREE from 'three';
import {
  MILITARY_TRANSPORT_GLB_URL,
  createConfiguredGltfLoader,
  disposeSharedKtx2Loader,
} from '../core/ModelLoader.js';
import { DEFAULT_MAP_ID, getMapById } from '../data/maps.js';
import { clamp } from '../utils/math.js';
import {
  createToonMaterial,
  disposeToonMaterial,
  registerExternalTexture,
  unregisterExternalTexture,
} from '../utils/TextureFactory.js';
import { buildColoredPart, mergeAndClean } from '../world/geometryUtils.js';
import { createSeededRng, getTerrainHeight } from '../world/terrain.js';

const AIRCRAFT_MODEL_SCALE = 0.56;
// Shift raw fuselage/wing spine to local origin so CameraController (lookHeight=0.6, minDist=14)
// frames the entire ~21.3-unit wingspan cleanly with zero clipping from any 360° angle.
const AIRCRAFT_RAW_CENTER_Y = 3.3;
const AIRCRAFT_RAW_CENTER_Z = -2.035;
const PROPELLER_PIVOT_NAMES = [
  'propeller_L_inner',
  'propeller_L_outer',
  'propeller_R_inner',
  'propeller_R_outer',
];
const PROPELLER_SPIN_SPEED = 34;

/**
 * @typedef {object} PlaneGlbCache
 * @property {THREE.Group} modelGroup
 * @property {THREE.Object3D[]} propellers
 * @property {boolean} consumed
 */

/** @type {Promise<PlaneGlbCache | null> | null} */
let preloadPromise = null;
/** @type {PlaneGlbCache | null} */
let planeGlbCache = null;
let cacheEpoch = 0;

/**
 * Disposes all geometries, materials, and textures attached to an Object3D subtree.
 * @param {THREE.Object3D | null | undefined} root
 */
function disposeObjectResources(root) {
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const mesh = /** @type {THREE.Mesh} */ (obj);
    if (mesh.geometry) {
      geometries.add(mesh.geometry);
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (let i = 0; i < mats.length; i += 1) {
      const mat = mats[i];
      if (!mat) continue;
      materials.add(mat);
      const texKeys = [
        'map',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'aoMap',
        'emissiveMap',
        'alphaMap',
      ];
      for (let k = 0; k < texKeys.length; k += 1) {
        const tex = mat[texKeys[k]];
        if (tex && typeof tex.dispose === 'function') {
          textures.add(tex);
        }
      }
    }
  });

  textures.forEach((tex) => {
    unregisterExternalTexture(tex);
    tex.dispose();
  });
  materials.forEach((mat) => mat.dispose());
  geometries.forEach((geo) => geo.dispose());
}

/**
 * Optimizes the loaded military transport scene for 4GB RAM mobile rendering
 * without altering the original GLB file:
 * - Removes hidden interior meshes (`interior`, ~12.2k unseen tris / 4 draw calls)
 * - Replaces `window_glass` physical transmission pass with opaque tinted glass
 * - Clamps metalness for Low-preset lighting without IBL and disables mesh shadows
 * - Collects the 4 independent propeller pivots (`propeller_L/R_inner/outer`)
 *
 * @param {THREE.Object3D} rawScene
 * @returns {{ modelGroup: THREE.Group, propellers: THREE.Object3D[] }}
 */
function optimizeAircraftScene(rawScene) {

  // Remove enclosed cockpit/cargo interior safely (exterior hull + opaque glass hide it completely)
  const interiorNode = rawScene.getObjectByName('interior');
  if (interiorNode) {
    const interiorGeos = new Set();
    const interiorMats = new Set();
    interiorNode.traverse((obj) => {
      if (!obj.isMesh) return;
      const mesh = /** @type {THREE.Mesh} */ (obj);
      if (mesh.geometry) interiorGeos.add(mesh.geometry);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (let i = 0; i < mats.length; i += 1) {
        if (mats[i]) interiorMats.add(mats[i]);
      }
    });
    interiorNode.removeFromParent();

    const activeMats = new Set();
    rawScene.traverse((obj) => {
      if (!obj.isMesh) return;
      const mesh = /** @type {THREE.Mesh} */ (obj);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (let i = 0; i < mats.length; i += 1) {
        if (mats[i]) activeMats.add(mats[i]);
      }
    });

    interiorGeos.forEach((geo) => geo.dispose());
    interiorMats.forEach((mat) => {
      if (!activeMats.has(mat)) {
        mat.dispose();
      }
    });
  }

  /** @type {THREE.Material | null} */
  let mobileGlassMat = null;
  const replacedMaterials = new Set();
  const seenTextures = new Set();

  rawScene.traverse((obj) => {
    if (!obj.isMesh) return;
    const mesh = /** @type {THREE.Mesh} */ (obj);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = true;
    mesh.geometry?.computeBoundingSphere();

    const handleMaterial = (mat) => {
      if (!mat) return mat;

      // Eliminate KHR_materials_transmission render pass & heavy MeshPhysicalMaterial shader
      if (mat.name === 'window_glass' || (/** @type {any} */ (mat).transmission ?? 0) > 0) {
        if (!mobileGlassMat) {
          mobileGlassMat = new THREE.MeshStandardMaterial({
            name: 'window_glass_mobile',
            color: 0x182430,
            roughness: 0.16,
            metalness: 0.35,
            side: THREE.FrontSide,
          });
        }
        replacedMaterials.add(mat);
        return mobileGlassMat;
      }

      const stdMat = /** @type {THREE.MeshStandardMaterial} */ (mat);
      if (typeof stdMat.metalness === 'number' && stdMat.metalness > 0.45) {
        stdMat.metalness = 0.45;
      }
      if (typeof stdMat.envMapIntensity === 'number') {
        stdMat.envMapIntensity = 0.85;
      }

      const texKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap'];
      for (let k = 0; k < texKeys.length; k += 1) {
        const tex = stdMat[texKeys[k]];
        if (tex && !seenTextures.has(tex)) {
          seenTextures.add(tex);
          registerExternalTexture(tex);
        }
      }

      return mat;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(handleMaterial);
    } else if (mesh.material) {
      mesh.material = handleMaterial(mesh.material);
    }
  });

  replacedMaterials.forEach((mat) => mat.dispose());

  /** @type {THREE.Object3D[]} */
  const propellers = [];
  for (let i = 0; i < PROPELLER_PIVOT_NAMES.length; i += 1) {
    const pivot = rawScene.getObjectByName(PROPELLER_PIVOT_NAMES[i]);
    if (pivot) {
      pivot.rotation.z = i * 0.42;
      propellers.push(pivot);
    } else {
      console.warn(`[Plane] Expected propeller pivot "${PROPELLER_PIVOT_NAMES[i]}" not found.`);
    }
  }

  const modelGroup = new THREE.Group();
  modelGroup.name = 'military_transport_normalized';
  modelGroup.scale.setScalar(AIRCRAFT_MODEL_SCALE);
  modelGroup.position.set(
    0,
    -AIRCRAFT_RAW_CENTER_Y * AIRCRAFT_MODEL_SCALE,
    -AIRCRAFT_RAW_CENTER_Z * AIRCRAFT_MODEL_SCALE
  );
  modelGroup.add(rawScene);
  modelGroup.updateMatrixWorld(true);

  return { modelGroup, propellers };
}

/**
 * Preloads `public/models/military-transport-v1-lod0.glb` once using the shared
 * `ModelLoader` (`GLTFLoader` + `MeshoptDecoder` + local `KTX2Loader`).
 * Resolves to `null` (never throws) on error so gameplay still starts safely.
 *
 * @param {(ratio: number) => void} [onProgress]
 * @returns {Promise<PlaneGlbCache | null>}
 */
export function preloadPlaneModel(onProgress) {
  if (planeGlbCache && !planeGlbCache.consumed) {
    onProgress?.(1);
    return Promise.resolve(planeGlbCache);
  }
  if (preloadPromise) {
    return preloadPromise;
  }

  const loadEpoch = cacheEpoch;
  preloadPromise = (async () => {
    try {
      const { loader } = await createConfiguredGltfLoader({
        enableMeshopt: true,
        enableKtx2: true,
      });

      return await new Promise((resolve) => {
        loader.load(
          MILITARY_TRANSPORT_GLB_URL,
          (gltf) => {
            if (loadEpoch !== cacheEpoch) {
              disposeObjectResources(gltf.scene);
              resolve(null);
              return;
            }
            try {
              const { modelGroup, propellers } = optimizeAircraftScene(gltf.scene);
              planeGlbCache = {
                modelGroup,
                propellers,
                consumed: false,
              };
              onProgress?.(1);
              resolve(planeGlbCache);
            } catch (err) {
              console.warn('[Plane] Failed to optimize aircraft GLB; using fallback.', err);
              disposeObjectResources(gltf.scene);
              resolve(null);
            }
          },
          (evt) => {
            if (evt && evt.lengthComputable && evt.total > 0) {
              onProgress?.(clamp(evt.loaded / evt.total, 0, 1));
            }
          },
          (err) => {
            console.warn('[Plane] Failed to load military-transport-v1-lod0.glb; using fallback.', err);
            resolve(null);
          }
        );
      });
    } catch (err) {
      console.warn('[Plane] Shared GLTF/KTX2 loader unavailable; using fallback.', err);
      return null;
    } finally {
      if (loadEpoch === cacheEpoch) {
        preloadPromise = null;
      }
    }
  })();

  return preloadPromise;
}

/**
 * Disposes any cached aircraft model that has not yet been claimed by a match.
 */
export function disposePlaneModelCache() {
  cacheEpoch += 1;
  preloadPromise = null;
  if (planeGlbCache) {
    disposeObjectResources(planeGlbCache.modelGroup);
    planeGlbCache = null;
  }
}

/**
 * Minimal emergency fallback silhouette used ONLY if the GLB fails to load,
 * ensuring match startup and player/bot drop flow never stall.
 *
 * @param {THREE.Group} root
 * @param {Array<{ dispose: () => void }>} disposables
 * @returns {THREE.Object3D[]}
 */
function buildEmergencyFallbackPlane(root, disposables) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const hullGeo = mergeAndClean([
    buildColoredPart(box, 0x4b5548, { y: 0.2, sx: 2.4, sy: 2.1, sz: 15.2 }),
    buildColoredPart(box, 0x3f493d, { y: 1.0, sx: 21.0, sy: 0.35, sz: 3.2 }),
    buildColoredPart(box, 0x3f493d, { y: 1.4, z: -6.8, sx: 7.2, sy: 0.25, sz: 1.6 }),
    buildColoredPart(box, 0x4b5548, { y: 2.8, z: -6.8, sx: 0.3, sy: 3.1, sz: 2.2 }),
  ]);
  box.dispose();
  const hullMat = createToonMaterial({ color: 0xffffff, vertexColors: true });
  const hullMesh = new THREE.Mesh(hullGeo, hullMat);
  root.add(hullMesh);
  disposables.push(hullGeo, { dispose: () => disposeToonMaterial(hullMat) });
  return [];
}

/**
 * Generates a soft blurred transport-plane shadow silhouette texture procedurally
 * so the plane casts a crisp, soft ground shadow on the island from 120 units up.
 * @returns {THREE.CanvasTexture}
 */
function createPlaneShadowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.filter = 'blur(5px)';
    ctx.fillStyle = 'rgba(8, 15, 24, 0.72)';

    // Fuselage (+Y in canvas corresponds to nose +Z when rotated flat)
    ctx.beginPath();
    ctx.ellipse(64, 64, 10, 46, 0, 0, Math.PI * 2);
    ctx.fill();

    // High-mounted swept wings
    ctx.beginPath();
    ctx.ellipse(64, 58, 54, 11, 0, 0, Math.PI * 2);
    ctx.fill();

    // Horizontal tail stabilizer
    ctx.beginPath();
    ctx.ellipse(64, 102, 22, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Match-start military transport deployment aircraft (`military-transport-v1-lod0.glb`),
 * with 4 animated propeller pivots, soft terrain shadow, seeded straight-line flight path,
 * and automatic post-deployment GPU resource cleanup.
 *
 * @param {THREE.Scene} scene
 * @param {number} matchSeed
 * @param {object | null} [mapConfig=null]
 */
export function createCargoPlane(scene, matchSeed, mapConfig = null) {
  const cfg = mapConfig || getMapById(DEFAULT_MAP_ID);
  const planeCfg = cfg.plane;
  const rng = createSeededRng(matchSeed);
  const disposables = [];

  const root = new THREE.Group();
  /** @type {THREE.Object3D[]} */
  let propellers = [];
  /** @type {THREE.Group | null} */
  let glbModelGroup = null;

  if (planeGlbCache && !planeGlbCache.consumed) {
    planeGlbCache.consumed = true;
    glbModelGroup = planeGlbCache.modelGroup;
    propellers = planeGlbCache.propellers;
    root.add(glbModelGroup);
  } else {
    propellers = buildEmergencyFallbackPlane(root, disposables);
  }

  scene.add(root);

  // Soft ground shadow projected onto the terrain below
  const shadowTex = createPlaneShadowTexture();
  const shadowSize = Math.max(14, Math.min(26, planeCfg.altitude * 0.24));
  const shadowGeo = new THREE.PlaneGeometry(shadowSize, shadowSize);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.renderOrder = 3;
  scene.add(shadowMesh);

  disposables.push(shadowTex, shadowGeo, shadowMat);

  // Seeded flight path across the active map
  const altitude = planeCfg.altitude;
  const heading = rng() * Math.PI * 2;
  const dirX = Math.sin(heading);
  const dirZ = Math.cos(heading);
  const perpX = dirZ;
  const perpZ = -dirX;
  const crossOffset = (rng() * 2 - 1) * planeCfg.crossOffset;

  const halfSpan = planeCfg.halfSpan;
  const startX = -halfSpan * dirX + crossOffset * perpX;
  const startZ = -halfSpan * dirZ + crossOffset * perpZ;
  const endX = halfSpan * dirX + crossOffset * perpX;
  const endZ = halfSpan * dirZ + crossOffset * perpZ;

  const speed = planeCfg.speed;
  const totalDistance = halfSpan * 2;
  let traveled = 0;
  let progress = 0;
  let active = true;
  let elapsed = 0;
  let visualsDisposed = false;
  const shadowFloor = cfg.hasWater ? 0.08 : cfg.waterLevel;

  const syncTransform = () => {
    const x = startX + (endX - startX) * progress;
    const z = startZ + (endZ - startZ) * progress;
    root.position.set(x, altitude, z);
    if (!visualsDisposed) {
      root.rotation.set(0, heading, Math.sin(elapsed * 1.5) * 0.035);

      // Project soft shadow slightly offset along sun angle so it's clearly visible over the map
      const sx = x - 6;
      const sz = z - 4;
      const terrainH = getTerrainHeight(sx, sz);
      shadowMesh.position.set(sx, Math.max(shadowFloor, terrainH) + 0.16, sz);
      shadowMesh.rotation.y = heading;
      shadowMat.opacity = terrainH > 0 ? 0.42 : 0.2;
    }
  };

  const releaseVisualResources = () => {
    if (visualsDisposed) return;
    visualsDisposed = true;

    root.visible = false;
    shadowMesh.visible = false;
    root.removeFromParent();
    shadowMesh.removeFromParent();

    if (glbModelGroup) {
      disposeObjectResources(glbModelGroup);
      glbModelGroup = null;
    }
    propellers.length = 0;

    for (let i = 0; i < disposables.length; i += 1) {
      disposables[i].dispose();
    }
    disposables.length = 0;

    // Clear claimed cache and release KTX2 Basis worker pool once deployment finishes
    planeGlbCache = null;
    preloadPromise = null;
    disposeSharedKtx2Loader({ clearRenderer: false });
  };

  syncTransform();

  return {
    root,
    position: root.position,
    heading,
    startPoint: { x: startX, z: startZ },
    endPoint: { x: endX, z: endZ },

    get progress() {
      return progress;
    },

    get isActive() {
      return active;
    },

    get canJump() {
      return active && progress >= planeCfg.jumpWindowStart && progress <= planeCfg.jumpWindowEnd;
    },

    get shouldAutoEject() {
      return active && progress >= planeCfg.autoEjectT;
    },

    update(dt) {
      if (!active) return;
      elapsed += dt;
      traveled += speed * dt;
      progress = Math.min(1, traveled / totalDistance);

      for (let i = 0; i < propellers.length; i += 1) {
        const pivot = propellers[i];
        const dir = i < 2 ? 1 : -1;
        pivot.rotation.z += dt * PROPELLER_SPIN_SPEED * dir;
      }

      syncTransform();

      if (progress >= 1) {
        active = false;
        releaseVisualResources();
      }
    },

    dispose() {
      active = false;
      cacheEpoch += 1;
      releaseVisualResources();
    },
  };
}
