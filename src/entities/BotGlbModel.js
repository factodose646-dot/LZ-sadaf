import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { WEAPON_IDS } from '../data/weapons.js';
import { clamp, damp } from '../utils/math.js';
import { registerExternalTexture } from '../utils/TextureFactory.js';
import { buildColoredPart, mergeAndClean } from '../world/geometryUtils.js';

export const BOT_GLB_URL = encodeURI('models/Military_Male_01.glb');
const MEASURED_MODEL_HEIGHT = 1.8441;
const MEASURED_MIN_Y = -0.0034;
const TARGET_MODEL_HEIGHT = 1.95;

/**
 * Per-weapon grip offsets in 1.95-unit character space inside `weaponGrip`
 * (matching `CharacterModel.js` proportions).
 */
const WEAPON_GRIP_CONFIG = {
  pistol: { x: 0.0, y: 0.01, z: 0.0, rx: 0, ry: 0, scale: 0.9, twoHanded: false },
  smg: { x: 0.0, y: 0.015, z: 0.03, rx: 0, ry: -0.02, scale: 0.9, twoHanded: true },
  shotgun: { x: 0.01, y: 0.02, z: 0.07, rx: 0, ry: -0.04, scale: 0.9, twoHanded: true },
  rifle: { x: 0.01, y: 0.02, z: 0.06, rx: 0, ry: -0.04, scale: 0.9, twoHanded: true },
  sniper: { x: 0.015, y: 0.02, z: 0.09, rx: 0, ry: -0.04, scale: 0.88, twoHanded: true },
};

const CORE_BONE_NAMES = [
  'Bip01_Pelvis',
  'Bip01_Spine',
  'Bip01_Spine1',
  'Bip01_Spine2',
  'Bip01_Neck',
  'Bip01_Head',
  'Bip01_L_Clavicle',
  'Bip01_L_UpperArm',
  'Bip01_L_Forearm',
  'Bip01_L_Hand',
  'Bip01_R_Clavicle',
  'Bip01_R_UpperArm',
  'Bip01_R_Forearm',
  'Bip01_R_Hand',
  'Bip01_L_Thigh',
  'Bip01_L_Calf',
  'Bip01_L_Foot',
  'Bip01_R_Thigh',
  'Bip01_R_Calf',
  'Bip01_R_Foot',
];

const _qTmpA = new THREE.Quaternion();
const _qTmpB = new THREE.Quaternion();
const _eTmp = new THREE.Euler(0, 0, 0, 'YXZ');
const _vTmpA = new THREE.Vector3();
const _vTmpB = new THREE.Vector3();
const _mTmp = new THREE.Matrix4();
const _fpPos = new THREE.Vector3();
const _fpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _fpQuatCam = new THREE.Quaternion();
const _fpQuatRoot = new THREE.Quaternion();
const _fpQuatRel = new THREE.Quaternion();
const _fpRotYPi = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** @type {Promise<BotGlbCache | null> | null} */
let preloadPromise = null;
/** @type {BotGlbCache | null} */
let botGlbCache = null;

/** @type {{ farSharedMat: THREE.MeshLambertMaterial, bodyGeo: THREE.BufferGeometry, leftArmGeo: THREE.BufferGeometry, rightArmGeo: THREE.BufferGeometry, legGeo: THREE.BufferGeometry } | null} */
let sharedFarAssets = null;

function getSharedFarAssets(sharedAssets) {
  if (sharedFarAssets) return sharedFarAssets;

  const farSharedMat = new THREE.MeshLambertMaterial({ vertexColors: true });

  const bodyGeo = mergeAndClean([
    buildColoredPart(sharedAssets.pelvisGeos.far, 0x626b55, { y: 0 }),
    buildColoredPart(sharedAssets.torsoGeos.far, 0x626b55, { y: 0.07 }),
    buildColoredPart(sharedAssets.backpackGeos.far, 0x454a3c, { y: 0.36, z: -0.17 }),
    buildColoredPart(sharedAssets.headGeos.far, 0xc59a78, { y: 0.815 }),
    buildColoredPart(sharedAssets.helmetGeos.far, 0x4d5442, { y: 0.815 }),
  ]);

  const leftArmGeo = mergeAndClean([
    buildColoredPart(sharedAssets.upperArmGeos.far, 0x626b55, { y: 0 }),
    buildColoredPart(sharedAssets.forearmGeos.far, 0x626b55, { y: -0.25, rx: -0.25 }),
  ]);

  const rightArmGeo = mergeAndClean([
    buildColoredPart(sharedAssets.upperArmGeos.far, 0x626b55, { y: 0 }),
    buildColoredPart(sharedAssets.forearmGeos.far, 0x626b55, { y: -0.25, rx: -0.78 }),
  ]);

  const legGeo = mergeAndClean([
    buildColoredPart(sharedAssets.thighGeos.far, 0x626b55, { y: 0 }),
    buildColoredPart(sharedAssets.shinBootGeos.far, 0x454a3c, { y: -0.44, rx: 0.08 }),
  ]);

  sharedFarAssets = {
    farSharedMat,
    bodyGeo,
    leftArmGeo,
    rightArmGeo,
    legGeo,
  };
  return sharedFarAssets;
}

/**
 * @typedef {object} BotGlbCache
 * @property {THREE.Object3D} templateScene
 * @property {number} rawMinY
 * @property {number} rawHeight
 * @property {number} modelScale
 * @property {Record<string, THREE.Quaternion>} restLocal
 * @property {Record<string, THREE.Quaternion>} restWorld
 * @property {Record<string, THREE.Quaternion>} restWorldInv
 * @property {THREE.Quaternion} mountQuat
 * @property {THREE.Vector3} slingLocalPos
 * @property {THREE.Quaternion} slingLocalQuat
 * @property {Record<string, THREE.Quaternion>} poseIdle
 * @property {Record<string, THREE.Quaternion>} poses
 * @property {number} triangleCount
 */

/**
 * Converts a character-space rotation (`+X` left, `+Y` up, `+Z` forward, YXZ Euler)
 * into a `Bip01_*` bone's local quaternion relative to its captured bind rest pose.
 *
 * @param {string} boneName
 * @param {number} rx
 * @param {number} ry
 * @param {number} rz
 * @param {Record<string, THREE.Quaternion>} restLocal
 * @param {Record<string, THREE.Quaternion>} restWorld
 * @param {Record<string, THREE.Quaternion>} restWorldInv
 * @returns {THREE.Quaternion}
 */
function bakeCharDelta(boneName, rx, ry, rz, restLocal, restWorld, restWorldInv) {
  const rLocal = restLocal[boneName];
  const rWorld = restWorld[boneName];
  const rWorldInv = restWorldInv[boneName];
  if (!rLocal || !rWorld || !rWorldInv) return new THREE.Quaternion();
  _eTmp.set(rx, ry, rz, 'YXZ');
  _qTmpA.setFromEuler(_eTmp);
  return rLocal.clone().multiply(rWorldInv).multiply(_qTmpA).multiply(rWorld);
}

/**
 * Computes skinned vertex bounds (Y min/max) in bind pose for exact grounding/height normalization.
 * @param {THREE.Object3D} root
 * @returns {{ minY: number, maxY: number }}
 */
function computeSkinnedYBounds(root) {
  let minY = Infinity;
  let maxY = -Infinity;
  const boneMat = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const skinned = new THREE.Vector3();

  root.traverse((obj) => {
    if (!obj.isSkinnedMesh) return;
    const sm = /** @type {THREE.SkinnedMesh} */ (obj);
    if (!sm.geometry?.attributes?.position || !sm.skeleton) return;
    sm.skeleton.update();
    const posAttr = sm.geometry.attributes.position;
    const skinIdx = sm.geometry.attributes.skinIndex;
    const skinWgt = sm.geometry.attributes.skinWeight;
    if (!skinIdx || !skinWgt) return;

    const bones = sm.skeleton.bones;
    const inverses = sm.skeleton.boneInverses;
    for (let i = 0; i < posAttr.count; i += 1) {
      v.fromBufferAttribute(posAttr, i);
      skinned.set(0, 0, 0);
      const i0 = skinIdx.getX(i);
      const i1 = skinIdx.getY(i);
      const i2 = skinIdx.getZ(i);
      const i3 = skinIdx.getW(i);
      const w0 = skinWgt.getX(i);
      const w1 = skinWgt.getY(i);
      const w2 = skinWgt.getZ(i);
      const w3 = skinWgt.getW(i);

      if (w0 > 0 && bones[i0]) {
        boneMat.multiplyMatrices(bones[i0].matrixWorld, inverses[i0]);
        skinned.add(tmp.copy(v).applyMatrix4(boneMat).multiplyScalar(w0));
      }
      if (w1 > 0 && bones[i1]) {
        boneMat.multiplyMatrices(bones[i1].matrixWorld, inverses[i1]);
        skinned.add(tmp.copy(v).applyMatrix4(boneMat).multiplyScalar(w1));
      }
      if (w2 > 0 && bones[i2]) {
        boneMat.multiplyMatrices(bones[i2].matrixWorld, inverses[i2]);
        skinned.add(tmp.copy(v).applyMatrix4(boneMat).multiplyScalar(w2));
      }
      if (w3 > 0 && bones[i3]) {
        boneMat.multiplyMatrices(bones[i3].matrixWorld, inverses[i3]);
        skinned.add(tmp.copy(v).applyMatrix4(boneMat).multiplyScalar(w3));
      }
      if (skinned.y < minY) minY = skinned.y;
      if (skinned.y > maxY) maxY = skinned.y;
    }
  });

  if (!Number.isFinite(minY) || !Number.isFinite(maxY) || maxY - minY < 0.2) {
    return { minY: MEASURED_MIN_Y, maxY: MEASURED_MIN_Y + MEASURED_MODEL_HEIGHT };
  }
  return { minY, maxY };
}

/**
 * Preloads `public/models/Military_Male_01.glb` once using `MeshoptDecoder`,
 * configures shared WebP textures & materials, captures `Bip01` rest quaternions,
 * and precomputes all calibrated procedural poses.
 * Resolves to `null` (never throws) if loading fails so bots fall back to `CharacterModel.js`.
 *
 * @param {(ratio: number) => void} [onProgress]
 * @returns {Promise<BotGlbCache | null>}
 */
export function preloadBotModel(onProgress) {
  if (botGlbCache) {
    onProgress?.(1);
    return Promise.resolve(botGlbCache);
  }
  if (preloadPromise) {
    return preloadPromise;
  }

  preloadPromise = (async () => {
    try {
      await MeshoptDecoder.ready;
    } catch (err) {
      console.warn('[BotGlbModel] MeshoptDecoder failed to initialize; using procedural fallback.', err);
      return null;
    }

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);

    return new Promise((resolve) => {
      loader.load(
        BOT_GLB_URL,
        (gltf) => {
          try {
            const templateScene = gltf.scene;
            templateScene.updateMatrixWorld(true);

            let triangleCount = 0;
            templateScene.traverse((obj) => {
              if (obj.isMesh) {
                const mesh = /** @type {THREE.Mesh} */ (obj);
                mesh.frustumCulled = true;
                const geo = mesh.geometry;
                if (geo) {
                  geo.computeBoundingBox();
                  geo.computeBoundingSphere();
                  if (geo.boundingSphere) {
                    geo.boundingSphere.radius = Math.max(geo.boundingSphere.radius, 2.2);
                  }
                  if (geo.index) {
                    triangleCount += Math.floor(geo.index.count / 3);
                  } else if (geo.attributes?.position) {
                    triangleCount += Math.floor(geo.attributes.position.count / 3);
                  }
                }
                const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (let i = 0; i < mats.length; i += 1) {
                  const mat = /** @type {THREE.MeshStandardMaterial} */ (mats[i]);
                  if (!mat) continue;
                  if (mat.map) {
                    mat.map.colorSpace = THREE.SRGBColorSpace;
                    registerExternalTexture(mat.map);
                  }
                  if (mat.normalMap) {
                    registerExternalTexture(mat.normalMap);
                  }
                  if (mat.roughnessMap) {
                    registerExternalTexture(mat.roughnessMap);
                  }
                  if (mat.metalnessMap) {
                    registerExternalTexture(mat.metalnessMap);
                  }
                }
              }
            });

            const { minY, maxY } = computeSkinnedYBounds(templateScene);
            const rawMinY = Number.isFinite(minY) ? minY : MEASURED_MIN_Y;
            const rawHeight = Math.max(0.2, (Number.isFinite(maxY) ? maxY : rawMinY + MEASURED_MODEL_HEIGHT) - rawMinY);
            const modelScale = TARGET_MODEL_HEIGHT / rawHeight;

            /** @type {Record<string, THREE.Quaternion>} */
            const restLocal = {};
            /** @type {Record<string, THREE.Quaternion>} */
            const restWorld = {};
            /** @type {Record<string, THREE.Quaternion>} */
            const restWorldInv = {};

            for (let i = 0; i < CORE_BONE_NAMES.length; i += 1) {
              const name = CORE_BONE_NAMES[i];
              const bone = templateScene.getObjectByName(name);
              if (!bone) continue;
              restLocal[name] = bone.quaternion.clone();
              const wq = new THREE.Quaternion();
              bone.getWorldQuaternion(wq);
              restWorld[name] = wq;
              restWorldInv[name] = wq.clone().invert();
            }

            // Compute Right-Hand weapon mount quaternion from actual knuckle & wrist bind positions
            const rForearm = templateScene.getObjectByName('Bip01_R_Forearm');
            const rHand = templateScene.getObjectByName('Bip01_R_Hand');
            const rF1 = templateScene.getObjectByName('Bip01_R_Finger1');
            const rF2 = templateScene.getObjectByName('Bip01_R_Finger2');
            const rF4 = templateScene.getObjectByName('Bip01_R_Finger4');

            let mountQuat = new THREE.Quaternion();
            if (rHand && restWorld.Bip01_R_Hand) {
              const pHand = new THREE.Vector3();
              const pKnuckle = new THREE.Vector3();
              const pIndex = new THREE.Vector3();
              const pPinky = new THREE.Vector3();
              rHand.getWorldPosition(pHand);
              if (rF2) {
                rF2.getWorldPosition(pKnuckle);
              } else if (rForearm) {
                rForearm.getWorldPosition(pKnuckle);
                pKnuckle.subVectors(pHand, pKnuckle).add(pHand);
              } else {
                pKnuckle.set(-0.615, -0.722, 0.317).add(pHand);
              }
              if (rF1 && rF4) {
                rF1.getWorldPosition(pIndex);
                rF4.getWorldPosition(pPinky);
                _vTmpB.subVectors(pIndex, pPinky).normalize();
              } else {
                _vTmpB.set(0.022, 0.131, 0.991).normalize();
              }
              const wz = _vTmpA.subVectors(pKnuckle, pHand).normalize();
              const wx = new THREE.Vector3().crossVectors(_vTmpB, wz).normalize();
              const wy = new THREE.Vector3().crossVectors(wz, wx).normalize();
              const qWeaponBindWorld = new THREE.Quaternion().setFromRotationMatrix(
                _mTmp.makeBasis(wx, wy, wz)
              );
              mountQuat = restWorldInv.Bip01_R_Hand.clone().multiply(qWeaponBindWorld);
            }

            // Compute Back Weapon Sling transform inside Bip01_Spine2 local space
            const slingLocalPos = new THREE.Vector3(0.0489, -0.2182, 0.015);
            const slingLocalQuat = new THREE.Quaternion(-0.638, -0.3049, -0.2786, 0.6499);
            if (restWorldInv.Bip01_Spine2) {
              slingLocalPos.set(0.015, 0.04, -0.22).applyQuaternion(restWorldInv.Bip01_Spine2);
              const slingWorldQ = new THREE.Quaternion().setFromEuler(
                new THREE.Euler(0, 0, 0.72, 'YXZ')
              );
              slingLocalQuat.copy(restWorldInv.Bip01_Spine2).multiply(slingWorldQ);
            }

            // Pre-bake idle and weapon carry / aim / throw quaternions in Bip01 local space
            const bake = (b, rx, ry, rz) =>
              bakeCharDelta(b, rx, ry, rz, restLocal, restWorld, restWorldInv);

            const poseIdle = {
              Bip01_Pelvis: restLocal.Bip01_Pelvis?.clone() || new THREE.Quaternion(),
              Bip01_Spine: bake('Bip01_Spine', 0.02, 0, 0),
              Bip01_Spine1: bake('Bip01_Spine1', 0.02, 0, 0),
              Bip01_Spine2: bake('Bip01_Spine2', -0.02, 0, 0),
              Bip01_Neck: restLocal.Bip01_Neck?.clone() || new THREE.Quaternion(),
              Bip01_Head: restLocal.Bip01_Head?.clone() || new THREE.Quaternion(),
              Bip01_L_Clavicle: restLocal.Bip01_L_Clavicle?.clone() || new THREE.Quaternion(),
              Bip01_L_UpperArm: bake('Bip01_L_UpperArm', 0.06, -0.15, -0.66),
              Bip01_L_Forearm: bake('Bip01_L_Forearm', -0.1, -0.12, 0.08),
              Bip01_L_Hand: restLocal.Bip01_L_Hand?.clone() || new THREE.Quaternion(),
              Bip01_R_Clavicle: restLocal.Bip01_R_Clavicle?.clone() || new THREE.Quaternion(),
              Bip01_R_UpperArm: bake('Bip01_R_UpperArm', 0.06, 0.15, 0.66),
              Bip01_R_Forearm: bake('Bip01_R_Forearm', -0.1, 0.12, -0.08),
              Bip01_R_Hand: restLocal.Bip01_R_Hand?.clone() || new THREE.Quaternion(),
              Bip01_L_Thigh: bake('Bip01_L_Thigh', -0.03, 0, 0.03),
              Bip01_L_Calf: bake('Bip01_L_Calf', 0.06, 0, 0),
              Bip01_L_Foot: bake('Bip01_L_Foot', -0.03, 0, 0),
              Bip01_R_Thigh: bake('Bip01_R_Thigh', -0.03, 0, -0.03),
              Bip01_R_Calf: bake('Bip01_R_Calf', 0.06, 0, 0),
              Bip01_R_Foot: bake('Bip01_R_Foot', -0.03, 0, 0),
            };

            const aimRArm = bake('Bip01_R_UpperArm', -0.65, 0.35, 0.55);
            const aimRFore = bake('Bip01_R_Forearm', -0.35, 0.45, 0.12);

            // Compute exact Bip01_R_Hand local quat so weapon barrel points +Z and sights point +Y in Aim pose
            const aimRHand = restLocal.Bip01_R_Hand?.clone() || new THREE.Quaternion();
            if (restWorld.Bip01_R_Clavicle && restWorldInv.Bip01_R_Clavicle && restWorld.Bip01_R_UpperArm) {
              const armWorld = restWorld.Bip01_R_Clavicle.clone().multiply(aimRArm);
              const foreWorld = armWorld.multiply(aimRFore);
              const handAimWorld = mountQuat.clone().invert();
              aimRHand.copy(foreWorld.invert().multiply(handAimWorld));
            }

            const poses = {
              carry1hRArm: bake('Bip01_R_UpperArm', -0.22, 0.2, 0.54),
              carry1hRFore: bake('Bip01_R_Forearm', -0.45, 0.35, 0.12),
              carry1hRHand: bake('Bip01_R_Hand', 0.08, 0.25, -0.25),

              carry2hRArm: bake('Bip01_R_UpperArm', -0.35, 0.25, 0.52),
              carry2hRFore: bake('Bip01_R_Forearm', -0.55, 0.45, 0.15),
              carry2hRHand: restLocal.Bip01_R_Hand?.clone() || new THREE.Quaternion(),
              carry2hLArm: bake('Bip01_L_UpperArm', -0.45, -0.65, -0.48),
              carry2hLFore: bake('Bip01_L_Forearm', -0.45, -0.55, -0.1),

              aimRArm,
              aimRFore,
              aimRHand,
              aim2hLArm: bake('Bip01_L_UpperArm', -0.82, -0.75, -0.52),
              aim2hLFore: bake('Bip01_L_Forearm', -0.18, -0.45, -0.05),

              throwRArm: bake('Bip01_R_UpperArm', -0.85, 0.25, -0.45),
              throwRFore: bake('Bip01_R_Forearm', -0.35, 0.3, 0.2),
              throwRHand: restLocal.Bip01_R_Hand?.clone() || new THREE.Quaternion(),
            };

            botGlbCache = {
              templateScene,
              rawMinY,
              rawHeight,
              modelScale,
              restLocal,
              restWorld,
              restWorldInv,
              mountQuat,
              slingLocalPos,
              slingLocalQuat,
              poseIdle,
              poses,
              triangleCount,
            };

            onProgress?.(1);
            resolve(botGlbCache);
          } catch (err) {
            console.warn('[BotGlbModel] Failed to initialize bot GLB cache:', err);
            resolve(null);
          }
        },
        (evt) => {
          if (evt && evt.lengthComputable && evt.total > 0) {
            onProgress?.(clamp(evt.loaded / evt.total, 0, 1));
          }
        },
        (err) => {
          console.warn('[BotGlbModel] Failed to load Military_Male_01.glb; falling back to procedural bots.', err);
          resolve(null);
        }
      );
    });
  })();

  return preloadPromise;
}

/** @returns {boolean} */
export function isBotModelReady() {
  return botGlbCache !== null;
}

/**
 * Instantiates an independent cloned `Military_Male_01.glb` bot model preserving the exact
 * `createCharacterModel(options)` contract used by `Bot.js` and `BotDropManager.js`.
 * Shares original geometry, 5 PBR materials, and 10 WebP textures across all 19 bots.
 *
 * @param {object} options
 * @param {object} sharedAssets
 */
export function createBotGlbModel(options = {}, sharedAssets) {
  if (!botGlbCache) {
    throw new Error('Bot GLB cache not initialized');
  }

  const {
    teamColor = 0x2563eb,
    accentColor = 0x38bdf8,
    withWeapons = true,
    qualityTier: initialQualityTier = 'high',
  } = options;

  const cache = botGlbCache;
  const modelScale = cache.modelScale;
  const groundedOffsetY = -cache.rawMinY * modelScale;

  // 1. Root wrapper (y = 0 at feet, ~1.95 units tall, +Z forward)
  const root = new THREE.Group();

  const blobShadow = new THREE.Mesh(sharedAssets.blobShadowGeo, sharedAssets.defaultBlobShadowMat);
  blobShadow.position.y = 0.015;
  blobShadow.renderOrder = 1;
  root.add(blobShadow);

  const ringMat = new THREE.MeshBasicMaterial({
    color: teamColor,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const contactRing = new THREE.Mesh(sharedAssets.contactRingGeo, ringMat);
  contactRing.position.y = 0.03;
  contactRing.renderOrder = 2;
  root.add(contactRing);

  // Normalized inner GLB scene wrapper
  const modelWrapper = new THREE.Group();
  modelWrapper.scale.setScalar(modelScale);
  modelWrapper.position.set(0, groundedOffsetY, 0);
  root.add(modelWrapper);

  // Clone skeleton independently while sharing Geometry, Materials & WebP Textures
  const clonedScene = SkeletonUtils.clone(cache.templateScene);
  modelWrapper.add(clonedScene);

  /** @type {Array<{ mesh: THREE.SkinnedMesh, baseMat: THREE.Material | THREE.Material[], isKnife: boolean }>} */
  const skinnedEntries = [];

  clonedScene.traverse((obj) => {
    if (obj.isMesh) {
      const mesh = /** @type {THREE.SkinnedMesh} */ (obj);
      mesh.frustumCulled = true;
      mesh.castShadow = false;
      mesh.receiveShadow = initialQualityTier !== 'low';
      const matName = !Array.isArray(mesh.material) ? mesh.material?.name : '';
      const isKnife = matName === 'sm002_combat_knife' || mesh.name.endsWith('_5');
      skinnedEntries.push({
        mesh,
        baseMat: mesh.material,
        isKnife,
      });
    }
  });

  // Lookup Bip01 bones on this bot's independent skeleton
  /** @type {Record<string, THREE.Object3D>} */
  const bones = {};
  for (let i = 0; i < CORE_BONE_NAMES.length; i += 1) {
    const bName = CORE_BONE_NAMES[i];
    const found = clonedScene.getObjectByName(bName);
    if (found) {
      bones[bName] = found;
    }
  }

  const pelvis = bones.Bip01_Pelvis || new THREE.Group();
  const torso = bones.Bip01_Spine2 || bones.Bip01_Spine || pelvis;
  const head = bones.Bip01_Head || torso;
  const leftArm = bones.Bip01_L_UpperArm || torso;
  const leftForearm = bones.Bip01_L_Forearm || leftArm;
  const rightArm = bones.Bip01_R_UpperArm || torso;
  const rightForearm = bones.Bip01_R_Forearm || rightArm;
  const rightHand = bones.Bip01_R_Hand || rightForearm;
  const leftLeg = bones.Bip01_L_Thigh || pelvis;
  const leftKnee = bones.Bip01_L_Calf || leftLeg;
  const rightLeg = bones.Bip01_R_Thigh || pelvis;
  const rightKnee = bones.Bip01_R_Calf || rightLeg;

  // 2. Primary Weapon Mount on Bip01_R_Hand (unscaled back into 1.95 character space)
  const invScale = 1 / modelScale;
  const weaponMount = new THREE.Group();
  weaponMount.position.set(-0.025, -0.022, 0.026);
  weaponMount.quaternion.copy(cache.mountQuat);
  weaponMount.scale.setScalar(invScale);
  rightHand.add(weaponMount);

  // First-person scope weapon mount attached directly to root (hides third-person body without hiding weapon)
  const fpWeaponPivot = new THREE.Group();
  fpWeaponPivot.visible = false;
  root.add(fpWeaponPivot);

  const weaponGrip = new THREE.Group();
  weaponMount.add(weaponGrip);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.07, 0.55);
  weaponGrip.add(muzzleAnchor);

  const weaponMeshes = {};
  if (withWeapons) {
    for (const wId of WEAPON_IDS) {
      const wMesh = new THREE.Mesh(sharedAssets.weaponGeos.medium[wId], sharedAssets.defaultWeaponMat);
      wMesh.castShadow = false;
      wMesh.receiveShadow = false;
      wMesh.visible = false;
      weaponGrip.add(wMesh);
      weaponMeshes[wId] = wMesh;
    }
  }

  // 3. Secondary Weapon Sling on Bip01_Spine2 back equipment surface
  const backWeaponSling = new THREE.Group();
  backWeaponSling.position.copy(cache.slingLocalPos);
  backWeaponSling.quaternion.copy(cache.slingLocalQuat);
  backWeaponSling.scale.setScalar(invScale);
  torso.add(backWeaponSling);

  const backWeaponAlign = new THREE.Group();
  backWeaponAlign.rotation.y = Math.PI * 0.5;
  backWeaponAlign.scale.setScalar(0.76);
  backWeaponSling.add(backWeaponAlign);

  const backWeaponMeshes = {};
  let activeBackWeaponId = null;
  if (withWeapons) {
    for (const wId of WEAPON_IDS) {
      const wMesh = new THREE.Mesh(sharedAssets.weaponGeos.low[wId], sharedAssets.defaultWeaponMat);
      wMesh.castShadow = false;
      wMesh.receiveShadow = false;
      wMesh.visible = false;
      backWeaponAlign.add(wMesh);
      backWeaponMeshes[wId] = wMesh;
    }
  }

  // 4. Lightweight shared far-distance procedural proxy (~360 tris, 5 merged meshes, 1 material, 0 skinning)
  // Activated strictly by distance (`requestedLod === 'far'`), never on close-up Low graphics.
  const farAssets = getSharedFarAssets(sharedAssets);
  const farProxy = new THREE.Group();
  farProxy.visible = false;
  root.add(farProxy);

  const farPelvis = new THREE.Group();
  farPelvis.position.set(0, 0.94, 0);
  farProxy.add(farPelvis);
  const farBodyMesh = new THREE.Mesh(farAssets.bodyGeo, farAssets.farSharedMat);
  farPelvis.add(farBodyMesh);

  const farLArm = new THREE.Group();
  farLArm.position.set(-0.25, 0.52, 0);
  farPelvis.add(farLArm);
  const farLArmMesh = new THREE.Mesh(farAssets.leftArmGeo, farAssets.farSharedMat);
  farLArm.add(farLArmMesh);

  const farRArm = new THREE.Group();
  farRArm.position.set(0.25, 0.52, 0);
  farPelvis.add(farRArm);
  const farRArmMesh = new THREE.Mesh(farAssets.rightArmGeo, farAssets.farSharedMat);
  farRArm.add(farRArmMesh);

  const farWeaponMount = new THREE.Group();
  farWeaponMount.position.set(0, -0.378, 0.197);
  farWeaponMount.rotation.x = Math.PI * 0.48 - 0.78;
  farRArm.add(farWeaponMount);
  const farMuzzleAnchor = new THREE.Object3D();
  farMuzzleAnchor.position.set(0, 0.07, 0.55);
  farWeaponMount.add(farMuzzleAnchor);
  const farWeaponMeshes = {};
  if (withWeapons) {
    for (const wId of WEAPON_IDS) {
      const wm = new THREE.Mesh(sharedAssets.weaponGeos.low[wId], sharedAssets.defaultWeaponMat);
      wm.visible = false;
      farWeaponMount.add(wm);
      farWeaponMeshes[wId] = wm;
    }
  }

  const farLLeg = new THREE.Group();
  farLLeg.position.set(-0.105, -0.02, 0);
  farPelvis.add(farLLeg);
  const farLLegMesh = new THREE.Mesh(farAssets.legGeo, farAssets.farSharedMat);
  farLLeg.add(farLLegMesh);

  const farRLeg = new THREE.Group();
  farRLeg.position.set(0.105, -0.02, 0);
  farPelvis.add(farRLeg);
  const farRLegMesh = new THREE.Mesh(farAssets.legGeo, farAssets.farSharedMat);
  farRLeg.add(farRLegMesh);

  const farMeshes = [farBodyMesh, farLArmMesh, farRArmMesh, farLLegMesh, farRLegMesh];

  // 5. Runtime state
  let activeWeaponId = null;
  let hasWeaponEquipped = false;
  let isTwoHandedWeapon = false;
  let wantBodyOutline = true;
  let wantPropOutline = true;
  let wantShadowCast = false;
  let wantContactRing = true;
  let wantWeaponVisible = true;
  let isFirstPerson = false;

  let qualityTier =
    initialQualityTier === 'low' || initialQualityTier === 'medium' ? initialQualityTier : 'high';
  let requestedLod = 'near';

  let runPhase = Math.random() * Math.PI * 2;
  let idleTime = Math.random() * 6.0;
  let lastStepIndex = Math.floor(runPhase / Math.PI);
  let runBlend = 0;
  let aimBlend = 0;
  let reloadBlend = 0;
  let skydiveBlend = 0;
  let chuteBlend = 0;
  let recoilAmount = 0;
  let deathProgress = 0;
  let hitFlashTimer = 0;
  let hitReactionTimer = 0;
  let hitFlashActive = false;

  const syncLodAndVisibility = () => {
    const isNear = requestedLod === 'near';
    const isFar = requestedLod === 'far';
    const allowReceiveShadow = !isFar && qualityTier !== 'low';

    if (isFirstPerson) {
      modelWrapper.visible = false;
      farProxy.visible = false;
      backWeaponSling.visible = false;
      blobShadow.visible = false;
      contactRing.visible = false;
      fpWeaponPivot.visible = true;
      return;
    }

    fpWeaponPivot.visible = false;
    modelWrapper.visible = !isFar;
    farProxy.visible = isFar;
    blobShadow.visible = true;

    for (let i = 0; i < skinnedEntries.length; i += 1) {
      const entry = skinnedEntries[i];
      entry.mesh.castShadow = !isFar && wantShadowCast;
      entry.mesh.receiveShadow = allowReceiveShadow;
      if (entry.isKnife) {
        entry.mesh.visible = isNear;
      }
      entry.mesh.material = hitFlashActive ? sharedAssets.hitFlashMat : entry.baseMat;
    }

    if (withWeapons) {
      const showBack = Boolean(activeBackWeaponId && backWeaponMeshes[activeBackWeaponId] && isNear);
      backWeaponSling.visible = showBack;
      if (showBack) {
        for (const wId of WEAPON_IDS) {
          if (backWeaponMeshes[wId]) {
            backWeaponMeshes[wId].visible = wId === activeBackWeaponId;
          }
        }
      }
    }

    contactRing.visible = wantContactRing && isNear;
  };

  const setHitFlashActive = (active) => {
    const next = Boolean(active);
    if (next === hitFlashActive) return;
    hitFlashActive = next;
    for (let i = 0; i < skinnedEntries.length; i += 1) {
      const entry = skinnedEntries[i];
      entry.mesh.material = hitFlashActive ? sharedAssets.hitFlashMat : entry.baseMat;
    }
    const farMat = hitFlashActive ? sharedAssets.hitFlashMat : farAssets.farSharedMat;
    for (let i = 0; i < farMeshes.length; i += 1) {
      farMeshes[i].material = farMat;
    }
  };

  const applyWeaponSlot = (weaponId) => {
    activeWeaponId = weaponId || null;
    hasWeaponEquipped = Boolean(activeWeaponId && weaponMeshes[activeWeaponId]);
    for (const wId of WEAPON_IDS) {
      if (weaponMeshes[wId]) {
        weaponMeshes[wId].visible = wId === activeWeaponId;
      }
      if (farWeaponMeshes[wId]) {
        farWeaponMeshes[wId].visible = wId === activeWeaponId;
      }
    }
    if (!hasWeaponEquipped) {
      isTwoHandedWeapon = false;
      weaponMount.visible = false;
      farWeaponMount.visible = false;
      muzzleAnchor.position.set(0, 0.05, 0.35);
      farMuzzleAnchor.position.set(0, 0.05, 0.35);
      return;
    }
    const g = WEAPON_GRIP_CONFIG[activeWeaponId] || WEAPON_GRIP_CONFIG.pistol;
    isTwoHandedWeapon = Boolean(g.twoHanded);
    weaponGrip.position.set(g.x, g.y, g.z);
    weaponGrip.rotation.set(g.rx, g.ry, 0);
    weaponGrip.scale.setScalar(g.scale);
    const offset = sharedAssets.weaponMuzzleOffsets[activeWeaponId] || [0, 0.07, 0.45];
    muzzleAnchor.position.set(offset[0], offset[1], offset[2]);
    farMuzzleAnchor.position.set(offset[0], offset[1], offset[2]);
    weaponMount.visible = wantWeaponVisible;
    farWeaponMount.visible = wantWeaponVisible;
  };

  const applySecondaryWeaponSlot = (weaponId) => {
    activeBackWeaponId = weaponId || null;
    const showBack = Boolean(
      !isFirstPerson && activeBackWeaponId && backWeaponMeshes[activeBackWeaponId] && requestedLod === 'near'
    );
    backWeaponSling.visible = showBack;
    for (const wId of WEAPON_IDS) {
      if (backWeaponMeshes[wId]) {
        backWeaponMeshes[wId].visible = showBack && wId === activeBackWeaponId;
      }
    }
  };

  const setPoseIdle = () => {
    for (let i = 0; i < CORE_BONE_NAMES.length; i += 1) {
      const bName = CORE_BONE_NAMES[i];
      const bone = bones[bName];
      const restQ = cache.poseIdle[bName];
      if (bone && restQ) {
        bone.quaternion.copy(restQ);
      }
    }
  };

  // Character-space helpers (zero allocations per frame)
  const applyCharSlerp = (boneName, rx, ry, rz, weight) => {
    const bone = bones[boneName];
    const rLocal = cache.restLocal[boneName];
    const rWorld = cache.restWorld[boneName];
    const rWorldInv = cache.restWorldInv[boneName];
    if (!bone || !rLocal || !rWorld || !rWorldInv || weight <= 0.0001) return;

    _eTmp.set(rx, ry, rz, 'YXZ');
    _qTmpA.setFromEuler(_eTmp);
    _qTmpB.copy(rLocal).multiply(rWorldInv).multiply(_qTmpA).multiply(rWorld);
    if (weight >= 0.999) {
      bone.quaternion.copy(_qTmpB);
    } else {
      bone.quaternion.slerp(_qTmpB, weight);
    }
  };

  const applyCharOffset = (boneName, rx, ry, rz) => {
    const bone = bones[boneName];
    const rWorld = cache.restWorld[boneName];
    const rWorldInv = cache.restWorldInv[boneName];
    if (!bone || !rWorld || !rWorldInv) return;

    _eTmp.set(rx, ry, rz, 'YXZ');
    _qTmpA.setFromEuler(_eTmp);
    _qTmpB.copy(rWorldInv).multiply(_qTmpA).multiply(rWorld);
    bone.quaternion.multiply(_qTmpB);
  };

  const applyQuatSlerp = (boneName, qTarget, weight) => {
    const bone = bones[boneName];
    if (!bone || !qTarget || weight <= 0.0001) return;
    if (weight >= 0.999) {
      bone.quaternion.copy(qTarget);
    } else {
      bone.quaternion.slerp(qTarget, weight);
    }
  };

  if (withWeapons) {
    applyWeaponSlot('pistol');
    applySecondaryWeaponSlot(null);
  } else {
    weaponMount.visible = false;
    farWeaponMount.visible = false;
    backWeaponSling.visible = false;
  }
  setPoseIdle();
  syncLodAndVisibility();

  return {
    root,
    pelvis,
    torso,
    head,
    leftArm,
    leftForearm,
    rightArm,
    rightForearm,
    leftLeg,
    leftKnee,
    rightLeg,
    rightKnee,
    weaponMount,
    backWeaponSling,
    muzzleAnchor,
    palette: { teamColor, accentColor },

    setQualityTier(tier) {
      const next = tier === 'low' || tier === 'medium' ? tier : 'high';
      if (next === qualityTier) return;
      qualityTier = next;
      const allowReceiveShadow = requestedLod !== 'far' && qualityTier !== 'low';
      for (let i = 0; i < skinnedEntries.length; i += 1) {
        skinnedEntries[i].mesh.receiveShadow = allowReceiveShadow;
      }
    },

    getQualityTier() {
      return qualityTier;
    },

    setLod(level) {
      const next = level === 'far' ? 'far' : level === 'mid' ? 'mid' : 'near';
      if (next === requestedLod) return;
      requestedLod = next;
      syncLodAndVisibility();
    },

    getLod() {
      return requestedLod;
    },

    getTriangleCount() {
      if (requestedLod === 'far') return 420;
      let tris = cache.triangleCount;
      if (requestedLod === 'mid') {
        tris = Math.max(0, tris - 664);
      }
      return tris;
    },

    setShadowCasting(cast) {
      const next = Boolean(cast);
      if (next === wantShadowCast) return;
      wantShadowCast = next;
      syncLodAndVisibility();
    },

    setOutlineVisible(bodyVisible, propVisible = bodyVisible) {
      wantBodyOutline = Boolean(bodyVisible);
      wantPropOutline = Boolean(propVisible);
      // Skinned body outlines intentionally omitted for performance & clean PBR textures.
      void wantBodyOutline;
      void wantPropOutline;
    },

    setContactRingVisible(visible) {
      wantContactRing = Boolean(visible);
      contactRing.visible = !isFirstPerson && wantContactRing && requestedLod === 'near';
    },

    setWeaponVisible(visible) {
      wantWeaponVisible = Boolean(visible);
      weaponMount.visible = wantWeaponVisible && hasWeaponEquipped;
      farWeaponMount.visible = wantWeaponVisible && hasWeaponEquipped;
    },

    setFirstPersonMode(enabled) {
      const next = Boolean(enabled);
      if (next === isFirstPerson) return;
      isFirstPerson = next;
      if (isFirstPerson) {
        fpWeaponPivot.add(weaponMount);
        weaponMount.position.set(0, 0, 0);
        weaponMount.quaternion.identity();
        weaponMount.scale.setScalar(1);
      } else {
        rightHand.add(weaponMount);
        weaponMount.position.set(-0.025, -0.022, 0.026);
        weaponMount.quaternion.copy(cache.mountQuat);
        weaponMount.scale.setScalar(invScale);
      }
      syncLodAndVisibility();
    },

    syncFirstPersonView(camera) {
      if (!isFirstPerson || !camera) return;
      camera.updateMatrixWorld();
      root.updateMatrixWorld();

      const tanHalf = Math.tan(THREE.MathUtils.degToRad((camera.fov || 30) * 0.5));
      const fovScale = clamp(tanHalf / 0.2586, 0.45, 1.6);
      const aspectScale = clamp((camera.aspect || 1.77) / 1.5, 0.68, 1.05);
      const recoilBack = recoilAmount * 0.045 * fovScale;
      const recoilPitch = recoilAmount * 0.065;
      const reloadDip =
        reloadBlend > 0.01 ? Math.sin(clamp(reloadBlend, 0, 1) * Math.PI * 0.5) * 0.14 * fovScale : 0;

      _fpPos.set(
        0.145 * fovScale * aspectScale,
        (-0.135 - reloadDip) * fovScale,
        -0.84 + recoilBack
      );
      _fpPos.applyMatrix4(camera.matrixWorld);
      root.worldToLocal(_fpPos);
      fpWeaponPivot.position.copy(_fpPos);

      camera.getWorldQuaternion(_fpQuatCam);
      root.getWorldQuaternion(_fpQuatRoot);
      _fpEuler.set(0.02 + recoilPitch - reloadBlend * 0.28, 0.045, -reloadBlend * 0.18, 'YXZ');
      _fpQuatRel.setFromEuler(_fpEuler);
      fpWeaponPivot.quaternion
        .copy(_fpQuatRoot)
        .invert()
        .multiply(_fpQuatCam)
        .multiply(_fpQuatRel)
        .multiply(_fpRotYPi);

      const rootScale = Math.abs(root.scale.x) > 0.001 ? root.scale.x : 1;
      fpWeaponPivot.scale.setScalar((0.86 * fovScale) / rootScale);
      fpWeaponPivot.updateMatrixWorld(true);
    },

    setWeapon(weaponId) {
      if (!withWeapons) return;
      applyWeaponSlot(weaponId);
    },

    setSecondaryWeapon(weaponId) {
      if (!withWeapons) return;
      applySecondaryWeaponSlot(weaponId);
    },

    triggerShootRecoil(strength = 1) {
      recoilAmount = Math.min(1.5, recoilAmount + strength * 0.72);
    },

    triggerHitFlash() {
      hitFlashTimer = 0.085;
      hitReactionTimer = 1.0;
      setHitFlashActive(true);
    },

    reset() {
      if (isFirstPerson) {
        this.setFirstPersonMode(false);
      }
      deathProgress = 0;
      hitFlashTimer = 0;
      hitReactionTimer = 0;
      recoilAmount = 0;
      runBlend = 0;
      aimBlend = 0;
      reloadBlend = 0;
      skydiveBlend = 0;
      chuteBlend = 0;
      setHitFlashActive(false);
      modelWrapper.position.set(0, groundedOffsetY, 0);
      setPoseIdle();
      farPelvis.position.set(0, 0.94, 0);
      farPelvis.rotation.set(0, 0, 0);
      farLArm.rotation.set(0, 0, 0);
      farRArm.rotation.set(0, 0, 0);
      farLLeg.rotation.set(0, 0, 0);
      farRLeg.rotation.set(0, 0, 0);
      blobShadow.visible = true;
      blobShadow.material.opacity = 0.72;
      contactRing.visible = wantContactRing && requestedLod === 'near';
    },

    updateAnimation(
      dt,
      {
        speedRatio = 0,
        isFiring = false,
        isDead = false,
        isAimingThrow = false,
        isReloading = false,
        reloadProgress = 0,
        dropState = 'grounded',
        landingRatio = 0,
        crouchRatio = 0,
        jumpRatio = 0,
        lookYaw = 0,
      } = {}
    ) {
      idleTime += dt;

      // 1. Hit flash & flinch decay
      if (hitFlashTimer > 0) {
        hitFlashTimer -= dt;
        if (hitFlashTimer <= 0) {
          hitFlashTimer = 0;
          setHitFlashActive(false);
        }
      }
      if (hitReactionTimer > 0) {
        hitReactionTimer = Math.max(0, hitReactionTimer - dt * 4.5);
      }
      const flinchImpulse = Math.sin(hitReactionTimer * Math.PI) * 0.24;

      // Lightweight Far-LOD proxy path (5 merged meshes, 1 material, 0 skinning)
      if (requestedLod === 'far') {
        if (isDead) {
          deathProgress = Math.min(1, deathProgress + dt * 4.2);
          const eased = 1 - Math.pow(1 - deathProgress, 3);
          farPelvis.position.y = 0.94 - eased * 0.78;
          farPelvis.rotation.set(eased * 1.48, 0, eased * 0.24);
          contactRing.visible = false;
          blobShadow.material.opacity = 0.72 * (1 - eased * 0.65);
          return false;
        }
        blobShadow.visible = true;
        blobShadow.material.opacity = 0.72;
        contactRing.visible = false;

        const targetRun = dropState === 'grounded' ? clamp(speedRatio, 0, 1) : 0;
        runBlend = damp(runBlend, targetRun, 14, dt);
        aimBlend = damp(aimBlend, isFiring || isAimingThrow ? 1 : 0, 18, dt);
        runPhase += dt * (4.6 + runBlend * 8.6);
        const stepIndex = Math.floor(runPhase / Math.PI);
        const stepTriggered =
          dropState === 'grounded' && runBlend > 0.24 && stepIndex !== lastStepIndex;
        lastStepIndex = stepIndex;

        const strideSin = Math.sin(runPhase);
        const strideSwing = strideSin * 0.74 * runBlend;
        farPelvis.position.y = 0.94 + Math.abs(strideSin) * 0.05 * runBlend;
        farPelvis.rotation.set(
          dropState === 'freefall'
            ? Math.PI * 0.44
            : dropState === 'parachute'
              ? 0.06
              : 0.08 * runBlend,
          0,
          0
        );
        farLLeg.rotation.set(strideSwing, 0, 0);
        farRLeg.rotation.set(-strideSwing, 0, 0);
        farLArm.rotation.set(-strideSwing * 0.78, 0, 0);
        farRArm.rotation.set(
          hasWeaponEquipped ? -0.45 * (1 - aimBlend) - 0.75 * aimBlend : strideSwing * 0.78,
          0,
          0
        );
        return stepTriggered;
      }

      // 2. Death collapse animation
      if (isDead) {
        deathProgress = Math.min(1, deathProgress + dt * 4.2);
        const eased = 1 - Math.pow(1 - deathProgress, 3);
        setPoseIdle();
        modelWrapper.position.y = groundedOffsetY + -0.82 * eased;
        applyCharSlerp('Bip01_Pelvis', eased * 1.48, 0, eased * 0.24, 1);
        applyCharOffset('Bip01_Spine2', eased * 0.14, eased * 0.18, 0);
        applyCharOffset('Bip01_Head', -eased * 0.35, 0, 0);
        applyCharSlerp('Bip01_L_UpperArm', -0.55 * eased, -0.35 * eased, -0.45 - eased * 0.25, 1);
        applyCharSlerp('Bip01_R_UpperArm', -0.45 * eased, 0.35 * eased, 0.45 + eased * 0.25, 1);
        applyCharSlerp('Bip01_L_Thigh', eased * 0.22, 0, 0.18 * eased, 1);
        applyCharSlerp('Bip01_L_Calf', eased * 0.48, 0, 0, 1);
        applyCharSlerp('Bip01_R_Thigh', -eased * 0.18, 0, -0.18 * eased, 1);
        applyCharSlerp('Bip01_R_Calf', eased * 0.32, 0, 0, 1);
        contactRing.visible = false;
        blobShadow.material.opacity = 0.72 * (1 - eased * 0.65);
        return false;
      }

      // Restore ground shadow & contact ring when third-person
      blobShadow.visible = !isFirstPerson;
      blobShadow.material.opacity = 0.72;

      const targetSky = dropState === 'freefall' ? 1 : 0;
      const targetChute = dropState === 'parachute' ? 1 : 0;
      skydiveBlend = damp(skydiveBlend, targetSky, 14, dt);
      chuteBlend = damp(chuteBlend, targetChute, 14, dt);
      const airBlend = clamp(skydiveBlend + chuteBlend, 0, 1);
      const gWeight = clamp(1 - airBlend, 0, 1);

      contactRing.visible = !isFirstPerson && wantContactRing && requestedLod === 'near' && airBlend < 0.25;

      const targetRun = dropState === 'grounded' ? clamp(speedRatio, 0, 1) : 0;
      runBlend = damp(runBlend, targetRun, 14, dt);
      aimBlend = damp(aimBlend, isFiring || isAimingThrow ? 1 : 0, 18, dt);
      reloadBlend = damp(reloadBlend, isReloading ? 1 : 0, 16, dt);
      recoilAmount = damp(recoilAmount, 0, 20, dt);

      runPhase += dt * (4.6 + runBlend * 8.6);
      const stepIndex = Math.floor(runPhase / Math.PI);
      const stepTriggered =
        dropState === 'grounded' && runBlend > 0.24 && stepIndex !== lastStepIndex;
      lastStepIndex = stepIndex;

      const crouchAmt = clamp(landingRatio * 0.7 + crouchRatio, 0, 1);
      const jumpLift = clamp(jumpRatio, 0, 1) * 0.16;
      const breathWave = Math.sin(idleTime * 2.4);
      const idleBob = breathWave * 0.014 * (1 - runBlend) * gWeight;
      const strideSin = Math.sin(runPhase);
      const strideSwing = strideSin * 0.76 * runBlend;
      const strideBob = Math.abs(strideSin) * 0.05 * runBlend * gWeight;

      modelWrapper.position.y = groundedOffsetY + idleBob + strideBob - crouchAmt * 0.16 + jumpLift;

      // Start each frame cleanly from calibrated Bip01 idle pose
      setPoseIdle();

      // 4. Grounded locomotion, weapon carry, aiming, reload, crouch & look tracking
      if (gWeight > 0.01) {
        if (runBlend > 0.005 || crouchAmt > 0.005 || jumpRatio > 0.005) {
          const leftKneeBend =
            Math.max(0, -strideSin) * 0.85 * runBlend + crouchAmt * 0.68 + jumpRatio * 0.45;
          const rightKneeBend =
            Math.max(0, strideSin) * 0.85 * runBlend + crouchAmt * 0.56 + jumpRatio * 0.45;

          applyCharOffset(
            'Bip01_Pelvis',
            crouchAmt * 0.18 * gWeight,
            0,
            0
          );
          applyCharOffset(
            'Bip01_L_Thigh',
            (strideSwing - crouchAmt * 0.42 - jumpRatio * 0.34) * gWeight,
            0,
            0
          );
          applyCharOffset('Bip01_L_Calf', leftKneeBend * gWeight, 0, 0);
          applyCharOffset(
            'Bip01_R_Thigh',
            (-strideSwing + crouchAmt * 0.18 + jumpRatio * 0.24) * gWeight,
            0,
            0
          );
          applyCharOffset('Bip01_R_Calf', rightKneeBend * gWeight, 0, 0);

          applyCharOffset(
            'Bip01_Spine2',
            (0.12 * runBlend + crouchAmt * 0.22) * gWeight,
            strideSin * 0.09 * runBlend * gWeight,
            0
          );
        }

        if (hasWeaponEquipped) {
          const carryInfluence = clamp(1 - runBlend * 0.35, 0.62, 1) * (1 - aimBlend) * gWeight;
          if (carryInfluence > 0.005) {
            const carryRArm = isTwoHandedWeapon ? cache.poses.carry2hRArm : cache.poses.carry1hRArm;
            const carryRFore = isTwoHandedWeapon
              ? cache.poses.carry2hRFore
              : cache.poses.carry1hRFore;
            const carryRHand = isTwoHandedWeapon
              ? cache.poses.carry2hRHand
              : cache.poses.carry1hRHand;
            applyQuatSlerp('Bip01_R_UpperArm', carryRArm, carryInfluence);
            applyQuatSlerp('Bip01_R_Forearm', carryRFore, carryInfluence);
            applyQuatSlerp('Bip01_R_Hand', carryRHand, carryInfluence);
            if (isTwoHandedWeapon) {
              applyQuatSlerp('Bip01_L_UpperArm', cache.poses.carry2hLArm, carryInfluence);
              applyQuatSlerp('Bip01_L_Forearm', cache.poses.carry2hLFore, carryInfluence);
            } else if (runBlend > 0.02) {
              applyCharOffset('Bip01_L_UpperArm', -strideSwing * 0.72 * carryInfluence, 0, 0);
            }
          }
        } else {
          const idleArmSway = Math.sin(idleTime * 2.4 + 0.5) * 0.035 * (1 - runBlend);
          const armSwingL = (-strideSwing * 0.8 + idleArmSway - jumpRatio * 0.3) * gWeight;
          const armSwingR = (strideSwing * 0.8 - idleArmSway - jumpRatio * 0.3) * gWeight;
          applyCharOffset('Bip01_L_UpperArm', armSwingL, 0, 0);
          applyCharOffset('Bip01_R_UpperArm', armSwingR, 0, 0);
          if (runBlend > 0.02) {
            applyCharOffset(
              'Bip01_L_Forearm',
              -Math.max(0, strideSin) * 0.4 * runBlend * gWeight,
              0,
              0
            );
            applyCharOffset(
              'Bip01_R_Forearm',
              -Math.max(0, -strideSin) * 0.4 * runBlend * gWeight,
              0,
              0
            );
          }
        }

        // Aim / Fire / Throw upper-body blend
        const aimInfluence = aimBlend * gWeight;
        if (aimInfluence > 0.005) {
          if (isAimingThrow) {
            applyQuatSlerp('Bip01_R_UpperArm', cache.poses.throwRArm, aimInfluence);
            applyQuatSlerp('Bip01_R_Forearm', cache.poses.throwRFore, aimInfluence);
            applyQuatSlerp('Bip01_R_Hand', cache.poses.throwRHand, aimInfluence);
          } else {
            applyQuatSlerp('Bip01_R_UpperArm', cache.poses.aimRArm, aimInfluence);
            applyQuatSlerp('Bip01_R_Forearm', cache.poses.aimRFore, aimInfluence);
            applyQuatSlerp('Bip01_R_Hand', cache.poses.aimRHand, aimInfluence);
            if (isTwoHandedWeapon && hasWeaponEquipped) {
              applyQuatSlerp('Bip01_L_UpperArm', cache.poses.aim2hLArm, aimInfluence);
              applyQuatSlerp('Bip01_L_Forearm', cache.poses.aim2hLFore, aimInfluence);
            }
            if (recoilAmount > 0.01) {
              applyCharOffset('Bip01_R_UpperArm', -recoilAmount * 0.22 * aimInfluence, 0, 0);
            }
          }
        }

        // Reload magazine / bolt procedural arm motion
        const reloadInfluence = reloadBlend * gWeight;
        if (reloadInfluence > 0.01 && hasWeaponEquipped) {
          const p = clamp(reloadProgress, 0, 1);
          const magDip = p < 0.38 ? p / 0.38 : p < 0.72 ? 1 - (p - 0.38) / 0.34 : 0;
          const boltPull = p >= 0.72 ? Math.sin(((p - 0.72) / 0.28) * Math.PI) : 0;
          applyCharOffset(
            'Bip01_L_UpperArm',
            (-0.22 + magDip * 0.32 - boltPull * 0.2) * reloadInfluence,
            0.28 * reloadInfluence,
            0
          );
          applyCharOffset(
            'Bip01_L_Forearm',
            (-0.25 + magDip * 0.38 - boltPull * 0.22) * reloadInfluence,
            0,
            0
          );
        }

        // Torso recoil, hit flinch & head lookYaw
        const torsoRx =
          breathWave * 0.018 * (1 - runBlend) * gWeight -
          recoilAmount * 0.08 * aimBlend * gWeight -
          flinchImpulse * gWeight;
        const torsoRy = -recoilAmount * 0.07 * aimBlend * gWeight;
        applyCharOffset('Bip01_Spine2', torsoRx, torsoRy, flinchImpulse * 0.22 * gWeight);

        const idleHeadTilt = Math.sin(idleTime * 1.45) * 0.04 * (1 - runBlend);
        const idleHeadGlance = Math.sin(idleTime * 0.85) * 0.065 * (1 - runBlend) * (1 - aimBlend);
        applyCharOffset(
          'Bip01_Head',
          (-torsoRx * 0.58 - flinchImpulse * 0.4) * gWeight,
          (idleHeadGlance + clamp(lookYaw, -0.38, 0.38) * 0.34) * gWeight,
          idleHeadTilt * gWeight
        );
      }

      // 5. Skydive freefall pose
      if (skydiveBlend > 0.005) {
        const flutter = Math.sin(idleTime * 15.0) * 0.08;
        applyCharSlerp('Bip01_Pelvis', Math.PI * 0.42, 0, 0, skydiveBlend);
        applyCharSlerp('Bip01_Spine2', -0.22, 0, 0, skydiveBlend);
        applyCharSlerp('Bip01_Head', -0.52, 0, 0, skydiveBlend);
        applyCharSlerp('Bip01_L_UpperArm', -0.25 + flutter, -0.2, 0.15, skydiveBlend);
        applyCharSlerp('Bip01_L_Forearm', -0.35, -0.25, 0, skydiveBlend);
        applyCharSlerp('Bip01_R_UpperArm', -0.25 - flutter, 0.2, -0.15, skydiveBlend);
        applyCharSlerp('Bip01_R_Forearm', -0.35, 0.25, 0, skydiveBlend);
        applyCharSlerp('Bip01_L_Thigh', 0.24 - flutter * 0.6, 0, 0.24, skydiveBlend);
        applyCharSlerp('Bip01_L_Calf', 0.42, 0, 0, skydiveBlend);
        applyCharSlerp('Bip01_R_Thigh', 0.24 + flutter * 0.6, 0, -0.24, skydiveBlend);
        applyCharSlerp('Bip01_R_Calf', 0.42, 0, 0, skydiveBlend);
      }

      // 6. Parachute harness hang pose (arms raised toward overhead risers)
      if (chuteBlend > 0.005) {
        const dangle = Math.sin(idleTime * 2.8) * 0.08;
        applyCharSlerp('Bip01_Pelvis', 0.06, 0, 0, chuteBlend);
        applyCharSlerp('Bip01_Spine2', -0.05, 0, 0, chuteBlend);
        applyCharSlerp('Bip01_Head', 0.1, clamp(lookYaw, -0.3, 0.3) * 0.3, 0, chuteBlend);
        applyCharSlerp('Bip01_L_UpperArm', -1.85, -0.15, 0.45, chuteBlend);
        applyCharSlerp('Bip01_L_Forearm', -0.35, -0.15, 0, chuteBlend);
        applyCharSlerp('Bip01_R_UpperArm', -1.85, 0.15, -0.45, chuteBlend);
        applyCharSlerp('Bip01_R_Forearm', -0.35, 0.15, 0, chuteBlend);
        applyCharSlerp('Bip01_L_Thigh', -0.18 + dangle, 0, 0.06, chuteBlend);
        applyCharSlerp('Bip01_L_Calf', 0.45, 0, 0, chuteBlend);
        applyCharSlerp('Bip01_R_Thigh', -0.32 - dangle, 0, -0.06, chuteBlend);
        applyCharSlerp('Bip01_R_Calf', 0.45, 0, 0, chuteBlend);
      }

      return stepTriggered;
    },

    getMuzzleWorldPosition(out) {
      root.updateMatrixWorld(true);
      if (requestedLod === 'far') {
        return farMuzzleAnchor.getWorldPosition(out);
      }
      return muzzleAnchor.getWorldPosition(out);
    },

    dispose() {
      ringMat.dispose();
      // Do NOT dispose shared GLB geometries, materials, WebP textures, or shared far-LOD assets.
    },
  };
}
