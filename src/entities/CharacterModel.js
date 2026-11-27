import * as THREE from 'three';
import { WEAPON_IDS } from '../data/weapons.js';
import { clamp, damp } from '../utils/math.js';
import {
  createOutlineMaterial,
  createToonMaterial,
  disposeToonMaterial,
  getBlobShadowTexture,
  getGlowSpriteTexture,
  getProceduralTexture,
  getSmoothOutlineGeometry,
} from '../utils/TextureFactory.js';
import {
  applyWorldBoxUVs,
  buildColoredPart,
  mergeAndClean,
  mergeSmoothParts,
  prepareSmoothPart,
} from '../world/geometryUtils.js';
import { buildWeaponGeometry } from './WeaponModels.js';
import { createBotGlbModel, isBotModelReady } from './BotGlbModel.js';

/**
 * Shared procedural stylized semi-realistic (~6.5 heads tall) character geometry,
 * 3-tier LOD cache (~3,000 near / ~1,200 mid / ~400 far+low), cloth textures,
 * smooth normals, inverted-hull outlines, and weapon asset cache.
 */
let sharedAssets = null;
let sharedHitFlashMat = null;

// Proportions: total standing height ~ 1.95 model units, head height ~ 0.30 => 6.5 heads tall
const BASE_PELVIS_Y = 0.94;
const WHITE_COLOR = new THREE.Color(0xffffff);
const BLACK_COLOR = new THREE.Color(0x000000);
const _fpPos = new THREE.Vector3();
const _fpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _fpQuatCam = new THREE.Quaternion();
const _fpQuatRoot = new THREE.Quaternion();
const _fpQuatRel = new THREE.Quaternion();
const _fpRotYPi = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/**
 * Per-weapon grip offsets inside `weaponGrip` (on right wrist)
 * and slung orientation on the backpack/torso.
 */
const WEAPON_GRIP_CONFIG = {
  pistol: { x: 0.0, y: 0.01, z: 0.0, rx: 0, ry: 0, scale: 0.9, twoHanded: false },
  smg: { x: 0.0, y: 0.015, z: 0.03, rx: 0, ry: -0.02, scale: 0.9, twoHanded: true },
  shotgun: { x: 0.01, y: 0.02, z: 0.07, rx: 0, ry: -0.04, scale: 0.9, twoHanded: true },
  rifle: { x: 0.01, y: 0.02, z: 0.06, rx: 0, ry: -0.04, scale: 0.9, twoHanded: true },
  sniper: { x: 0.015, y: 0.02, z: 0.09, rx: 0, ry: -0.04, scale: 0.88, twoHanded: true },
};

function getSharedHitFlashMat() {
  if (!sharedHitFlashMat) {
    sharedHitFlashMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  }
  return sharedHitFlashMat;
}

/**
 * Creates a bevelled box geometry centered at origin with welded smooth bevel normals.
 */
function createBevelBox(w, h, d, bevel = 0.016, bevelSegs = 1) {
  const shape = new THREE.Shape();
  const hw = Math.max(0.005, w * 0.5 - bevel);
  const hh = Math.max(0.005, h * 0.5 - bevel);
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();

  const depth = Math.max(0.006, d - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0.001,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevelSegs,
    curveSegments: 1,
    steps: 1,
  });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

/**
 * Transforms a primitive geometry for Low/Far non-indexed faceted merging.
 */
function prepareFacetedPart(sourceGeo, xform = {}) {
  const geo = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  if (geo.attributes.color) geo.deleteAttribute('color');

  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(xform.rx || 0, xform.ry || 0, xform.rz || 0)
  );
  const p = new THREE.Vector3(xform.x || 0, xform.y || 0, xform.z || 0);
  const s = new THREE.Vector3(
    xform.sx !== undefined ? xform.sx : 1,
    xform.sy !== undefined ? xform.sy : 1,
    xform.sz !== undefined ? xform.sz : 1
  );
  mat.compose(p, q, s);
  geo.applyMatrix4(mat);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds sculpted semi-realistic stylized head geometry.
 * Smooth cranial dome, narrowed jaw & chin taper, cheekbone contour, and sculpted ears (on near/mid).
 */
function createSmoothHeadGeometry(wSegs, hSegs, withEars = true, faceted = false) {
  const base = new THREE.SphereGeometry(0.148, wSegs, hSegs);
  const pos = base.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= 0.86;
    y *= 1.03;
    z *= 0.94;

    // Taper lower jaw & chin cleanly
    if (y < -0.02) {
      const jawFactor = clamp((-0.02 - y) / 0.13, 0, 1);
      x *= 1 - jawFactor * 0.28;
      z *= 1 - jawFactor * 0.14;
      if (z > 0.045 && y < -0.075) {
        z += 0.014 * jawFactor;
      }
    }
    // Back of skull slightly rounded
    if (z < -0.04 && y > -0.02) {
      z -= 0.015;
    }
    // Gentle brow / eye socket plane
    if (z > 0.075 && y > -0.055 && y < 0.088) {
      z = 0.075 + (z - 0.075) * 0.84;
    }
    pos.setXYZ(i, x, y, z);
  }
  base.computeVertexNormals();

  if (faceted) {
    const out = prepareFacetedPart(base, {});
    base.dispose();
    return out;
  }

  if (!withEars) {
    const headOnly = prepareSmoothPart(base, {}, { uvScale: 3.0 });
    base.dispose();
    return headOnly;
  }

  const earGeo = new THREE.SphereGeometry(0.032, 5, 4);
  const headParts = [
    prepareSmoothPart(base, {}, { uvScale: 3.0 }),
    prepareSmoothPart(earGeo, { x: -0.126, y: -0.008, z: -0.004, ry: -0.25, sx: 0.45, sy: 1.08, sz: 0.72 }, { uvScale: 3.0 }),
    prepareSmoothPart(earGeo, { x: 0.126, y: -0.008, z: -0.004, ry: 0.25, sx: 0.45, sy: 1.08, sz: 0.72 }, { uvScale: 3.0 }),
  ];
  base.dispose();
  earGeo.dispose();
  return mergeSmoothParts(headParts);
}

/**
 * Builds sculpted tapered athletic torso with chest breadth, waist taper, and rounded shoulders.
 */
function createSmoothTorsoGeometry(radialSegs, rings) {
  const pts = [
    new THREE.Vector2(0.01, 0.0),
    new THREE.Vector2(0.132, 0.01),
    new THREE.Vector2(0.124, 0.12),
    new THREE.Vector2(0.156, 0.28),
    new THREE.Vector2(0.172, 0.42),
    new THREE.Vector2(0.125, 0.49),
    new THREE.Vector2(0.068, 0.51),
    new THREE.Vector2(0.01, 0.515),
  ];
  // Subdivide if fewer rings requested
  const usePts =
    rings <= 4
      ? [pts[0], pts[1], pts[2], pts[4], pts[6], pts[7]]
      : pts;

  const torsoLathe = new THREE.LatheGeometry(usePts, radialSegs);
  const pos = torsoLathe.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Widen shoulders across X, compress front-back Z slightly, subtle chest fullness
    x *= 1.12;
    z *= 0.72;
    if (y > 0.24 && y < 0.46 && z > 0) {
      z *= 1.12;
    }
    pos.setXYZ(i, x, y, z);
  }
  torsoLathe.computeVertexNormals();
  applyWorldBoxUVs(torsoLathe, 3.0);

  const collarGeo = new THREE.TorusGeometry(0.088, 0.024, 5, radialSegs);
  collarGeo.rotateX(Math.PI / 2);
  const merged = mergeSmoothParts([
    prepareSmoothPart(torsoLathe, {}, { uvScale: 3.0 }),
    prepareSmoothPart(collarGeo, { x: 0, y: 0.495, z: 0, sx: 1.05, sz: 0.92 }, { uvScale: 3.0 }),
  ]);
  torsoLathe.dispose();
  collarGeo.dispose();
  return merged;
}

/**
 * Builds sculpted rounded pelvis + bevelled belt + hip pouches.
 */
function createSmoothPelvisGeometry(radialSegs, bevelSegs, withPouches = true) {
  const hipGeo = new THREE.CylinderGeometry(0.138, 0.142, 0.15, radialSegs, 1);
  const beltGeo = createBevelBox(0.32, 0.056, 0.22, 0.014, bevelSegs);
  const parts = [
    prepareSmoothPart(hipGeo, { x: 0, y: 0.008, z: 0, sx: 1.08, sz: 0.74 }, { uvScale: 3.2 }),
    prepareSmoothPart(beltGeo, { x: 0, y: 0.056, z: 0 }, { weld: true, uvScale: 3.2 }),
  ];

  if (withPouches) {
    const pouchGeo = createBevelBox(0.05, 0.095, 0.11, 0.012, 1);
    parts.push(
      prepareSmoothPart(pouchGeo, { x: -0.17, y: 0.012, z: 0.01 }, { weld: true, uvScale: 3.5 }),
      prepareSmoothPart(pouchGeo, { x: 0.168, y: 0.015, z: -0.01 }, { weld: true, uvScale: 3.5 })
    );
    pouchGeo.dispose();
  }

  hipGeo.dispose();
  beltGeo.dispose();
  return mergeSmoothParts(parts);
}

/**
 * Builds sculpted rounded combat boot + smooth shin.
 */
function createSmoothShinBootGeometry(cylSegs, bevelSegs) {
  const shinGeo = new THREE.CapsuleGeometry(0.052, 0.21, 2, cylSegs);
  const cuffGeo = new THREE.CylinderGeometry(0.062, 0.058, 0.13, cylSegs, 1);
  const footGeo = createBevelBox(0.115, 0.092, 0.21, 0.028, bevelSegs);
  const soleGeo = createBevelBox(0.122, 0.032, 0.22, 0.01, 1);

  const merged = mergeSmoothParts([
    prepareSmoothPart(shinGeo, { x: 0, y: -0.15, z: 0 }, { uvScale: 3.4 }),
    prepareSmoothPart(cuffGeo, { x: 0, y: -0.33, z: 0 }, { uvScale: 3.4 }),
    prepareSmoothPart(footGeo, { x: 0, y: -0.41, z: 0.036 }, { weld: true, uvScale: 3.4 }),
    prepareSmoothPart(soleGeo, { x: 0, y: -0.455, z: 0.036 }, { weld: true, uvScale: 3.4 }),
  ]);

  shinGeo.dispose();
  cuffGeo.dispose();
  footGeo.dispose();
  soleGeo.dispose();
  return merged;
}

/**
 * Builds rounded skullcap base geometry (for hair / helmet / cap / hood).
 */
function createRoundedCapDome(rx, ry, rz, wSegs, hSegs, thetaLen = Math.PI * 0.58) {
  const geo = new THREE.SphereGeometry(1, wSegs, hSegs, 0, Math.PI * 2, 0, thetaLen);
  geo.scale(rx, ry, rz);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds shared 3-tier LOD geometries (`near` ~3,000 tris, `mid` ~1,200 tris, `far` ~400 tris),
 * outlines, weapons, cloth-textured materials, and skin material cache.
 */
function getSharedAssets() {
  if (sharedAssets) return sharedAssets;

  // Shared primitive templates for Far / Low fallback
  const box = new THREE.BoxGeometry(1, 1, 1);
  const hexCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1);
  const hexOpenCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1, true);
  const taperTorsoLow = new THREE.CylinderGeometry(0.195, 0.14, 0.48, 6, 1);
  const taperThighLow = new THREE.CylinderGeometry(0.084, 0.062, 0.45, 6, 1);
  const taperShinLow = new THREE.CylinderGeometry(0.062, 0.048, 0.34, 6, 1);
  const taperUpperArmLow = new THREE.CylinderGeometry(0.06, 0.05, 0.25, 6, 1);
  const taperForearmLow = new THREE.CylinderGeometry(0.048, 0.038, 0.22, 6, 1);

  // === 1. Pelvis ===
  const pelvisNearGeo = createSmoothPelvisGeometry(10, 1, true);
  const pelvisMidGeo = createSmoothPelvisGeometry(7, 1, false);
  const pelvisFarGeo = mergeAndClean([
    prepareFacetedPart(box, { x: 0, y: 0.01, z: 0, sx: 0.31, sy: 0.14, sz: 0.2 }),
    prepareFacetedPart(box, { x: 0, y: 0.055, z: 0, sx: 0.33, sy: 0.05, sz: 0.22 }),
  ]);

  // === 2. Torso ===
  const torsoNearGeo = createSmoothTorsoGeometry(10, 6);
  const torsoMidGeo = createSmoothTorsoGeometry(7, 4);
  const torsoFarGeo = mergeAndClean([
    prepareFacetedPart(taperTorsoLow, { x: 0, y: 0.25, z: 0, sx: 1.14, sy: 1, sz: 0.68 }),
    prepareFacetedPart(box, { x: 0, y: 0.485, z: 0, sx: 0.21, sy: 0.07, sz: 0.17 }),
  ]);

  // === 3. Tactical Vest / Plate Carrier (bevelled front/back plates + straps + mag pouches) ===
  const vestPlateFront = createBevelBox(0.28, 0.28, 0.068, 0.018, 1);
  const vestPlateBack = createBevelBox(0.27, 0.26, 0.062, 0.018, 1);
  const vestStrap = createBevelBox(0.058, 0.055, 0.22, 0.012, 1);
  const vestPouch = createBevelBox(0.068, 0.095, 0.042, 0.01, 1);
  const vestNearGeo = mergeSmoothParts([
    prepareSmoothPart(vestPlateFront, { x: 0, y: 0.3, z: 0.112 }, { weld: true, uvScale: 3.4 }),
    prepareSmoothPart(vestPlateBack, { x: 0, y: 0.31, z: -0.112 }, { weld: true, uvScale: 3.4 }),
    prepareSmoothPart(vestStrap, { x: -0.105, y: 0.47, z: 0 }, { weld: true, uvScale: 3.4 }),
    prepareSmoothPart(vestStrap, { x: 0.105, y: 0.47, z: 0 }, { weld: true, uvScale: 3.4 }),
    prepareSmoothPart(vestPouch, { x: -0.075, y: 0.22, z: 0.148 }, { weld: true, uvScale: 4.0 }),
    prepareSmoothPart(vestPouch, { x: 0.0, y: 0.22, z: 0.15 }, { weld: true, uvScale: 4.0 }),
    prepareSmoothPart(vestPouch, { x: 0.075, y: 0.22, z: 0.148 }, { weld: true, uvScale: 4.0 }),
  ]);
  const vestMidGeo = mergeSmoothParts([
    prepareSmoothPart(vestPlateFront, { x: 0, y: 0.3, z: 0.112 }, { weld: true, uvScale: 3.4 }),
    prepareSmoothPart(vestPlateBack, { x: 0, y: 0.31, z: -0.112 }, { weld: true, uvScale: 3.4 }),
  ]);
  const vestFarGeo = mergeAndClean([
    prepareFacetedPart(box, { x: 0, y: 0.3, z: 0.115, sx: 0.29, sy: 0.28, sz: 0.06 }),
    prepareFacetedPart(box, { x: 0, y: 0.31, z: -0.115, sx: 0.28, sy: 0.26, sz: 0.055 }),
  ]);
  vestPlateFront.dispose();
  vestPlateBack.dispose();
  vestStrap.dispose();
  vestPouch.dispose();

  const patchPad = createBevelBox(0.11, 0.08, 0.042, 0.012, 1);
  const chestPatchGeo = mergeSmoothParts([
    prepareSmoothPart(patchPad, { x: -0.09, y: 0.37, z: 0.108 }, { weld: true, uvScale: 3.4 }),
    prepareSmoothPart(patchPad, { x: 0.09, y: 0.22, z: 0.108 }, { weld: true, uvScale: 3.4 }),
    prepareSmoothPart(patchPad, { x: 0, y: 0.28, z: -0.108, sx: 1.55 }, { weld: true, uvScale: 3.4 }),
  ]);
  patchPad.dispose();

  // === 5. Top-Down Shoulder & Collar Accents ===
  const accentTab = createBevelBox(0.1, 0.045, 0.15, 0.012, 1);
  const torsoAccentGeo = mergeSmoothParts([
    prepareSmoothPart(accentTab, { x: -0.165, y: 0.49, z: 0 }, { weld: true, uvScale: 3.5 }),
    prepareSmoothPart(accentTab, { x: 0.165, y: 0.49, z: 0 }, { weld: true, uvScale: 3.5 }),
    prepareSmoothPart(accentTab, { x: 0, y: 0.505, z: -0.075, sx: 1.65, sy: 0.85, sz: 0.44 }, { weld: true, uvScale: 3.5 }),
  ]);
  accentTab.dispose();

  // === 6. Backpack (Bevelled pack + rounded lid + cylindrical bedroll) ===
  const packMain = createBevelBox(0.27, 0.34, 0.15, 0.028, 1);
  const packLid = createBevelBox(0.285, 0.078, 0.165, 0.02, 1);
  const packRoll = new THREE.CylinderGeometry(0.05, 0.05, 0.25, 8, 1);
  packRoll.rotateZ(Math.PI / 2);
  const packPocket = createBevelBox(0.19, 0.14, 0.045, 0.012, 1);

  const backpackNearGeo = mergeSmoothParts([
    prepareSmoothPart(packMain, { x: 0, y: 0, z: 0 }, { weld: true, uvScale: 3.5 }),
    prepareSmoothPart(packLid, { x: 0, y: 0.165, z: -0.008 }, { weld: true, uvScale: 3.5 }),
    prepareSmoothPart(packRoll, { x: 0, y: -0.195, z: -0.015 }, { uvScale: 3.5 }),
    prepareSmoothPart(packPocket, { x: 0, y: -0.04, z: -0.078 }, { weld: true, uvScale: 3.5 }),
  ]);
  const backpackMidGeo = mergeSmoothParts([
    prepareSmoothPart(packMain, { x: 0, y: 0, z: 0 }, { weld: true, uvScale: 3.5 }),
    prepareSmoothPart(packLid, { x: 0, y: 0.165, z: -0.008 }, { weld: true, uvScale: 3.5 }),
  ]);
  const backpackFarGeo = prepareFacetedPart(box, { x: 0, y: 0, z: 0, sx: 0.27, sy: 0.35, sz: 0.15 });
  const backpackAccentGeo = prepareSmoothPart(
    packPocket,
    { x: 0, y: 0.12, z: -0.082, sx: 1.15, sy: 0.38, sz: 0.6 },
    { weld: true, uvScale: 3.5 }
  );
  packMain.dispose();
  packLid.dispose();
  packRoll.dispose();
  packPocket.dispose();

  // === 7. Neck & Head (3 tiers) ===
  const neckNearGeo = new THREE.CylinderGeometry(0.052, 0.062, 0.11, 8, 1, true);
  neckNearGeo.translate(0, 0.05, 0);
  const neckMidGeo = new THREE.CylinderGeometry(0.052, 0.062, 0.11, 6, 1, true);
  neckMidGeo.translate(0, 0.05, 0);
  const neckFarGeo = prepareFacetedPart(hexOpenCyl, { x: 0, y: 0.05, z: 0, sx: 0.11, sy: 0.11, sz: 0.11 });

  const headNearGeo = createSmoothHeadGeometry(12, 8, true, false);
  const headMidGeo = createSmoothHeadGeometry(8, 5, false, false);
  const headFarGeo = createSmoothHeadGeometry(6, 4, false, true);

  // === 8. Smooth Toon Face (nearOnly) ===
  const eyeGeo = new THREE.SphereGeometry(0.022, 6, 4);
  eyeGeo.scale(1.12, 0.72, 0.52);
  const eyeWhiteGeo = new THREE.SphereGeometry(0.008, 5, 3);
  eyeWhiteGeo.scale(1.1, 0.85, 0.4);
  const browGeo = new THREE.CapsuleGeometry(0.007, 0.036, 1, 5);
  browGeo.rotateZ(Math.PI / 2);
  const noseGeo = new THREE.CapsuleGeometry(0.011, 0.02, 1, 5);
  const mouthGeo = new THREE.CapsuleGeometry(0.005, 0.034, 1, 5);
  mouthGeo.rotateZ(Math.PI / 2);

  // === 9. Articulated Arms + Spherical Elbow Joints + Rounded Gloves (3 tiers) ===
  const upperArmNearGeo = new THREE.CapsuleGeometry(0.054, 0.15, 2, 7);
  upperArmNearGeo.translate(0, -0.125, 0);
  const upperArmMidGeo = new THREE.CapsuleGeometry(0.054, 0.15, 1, 5);
  upperArmMidGeo.translate(0, -0.125, 0);
  const upperArmFarGeo = prepareFacetedPart(taperUpperArmLow, { x: 0, y: -0.125, z: 0 });

  const shoulderPadNearGeo = prepareSmoothPart(
    createBevelBox(0.145, 0.105, 0.145, 0.026, 1),
    { x: 0, y: -0.035, z: 0 },
    { weld: true, uvScale: 3.5 }
  );
  const shoulderPadMidGeo = new THREE.SphereGeometry(0.072, 6, 4);
  shoulderPadMidGeo.translate(0, -0.035, 0);

  const elbowJointNearGeo = new THREE.SphereGeometry(0.048, 6, 4);
  const elbowJointMidGeo = new THREE.SphereGeometry(0.048, 5, 3);

  const forearmNearGeo = new THREE.CapsuleGeometry(0.044, 0.14, 2, 7);
  forearmNearGeo.translate(0, -0.11, 0);
  const forearmMidGeo = new THREE.CapsuleGeometry(0.044, 0.14, 1, 5);
  forearmMidGeo.translate(0, -0.11, 0);
  const forearmFarGeo = prepareFacetedPart(taperForearmLow, { x: 0, y: -0.11, z: 0 });

  const gloveSphere = new THREE.SphereGeometry(0.048, 7, 5);
  const gloveThumb = new THREE.CapsuleGeometry(0.016, 0.026, 1, 5);
  const gloveNearGeo = mergeSmoothParts([
    prepareSmoothPart(gloveSphere, { x: 0, y: -0.24, z: 0.008, sx: 0.94, sy: 1.05, sz: 1.02 }, { uvScale: 4.0 }),
    prepareSmoothPart(gloveThumb, { x: -0.034, y: -0.23, z: 0.034, rx: 0.4, rz: 0.35 }, { uvScale: 4.0 }),
  ]);
  const gloveMidGeo = new THREE.SphereGeometry(0.048, 5, 4);
  gloveMidGeo.translate(0, -0.24, 0.008);
  const gloveFarGeo = prepareFacetedPart(box, { x: 0, y: -0.24, z: 0.008, sx: 0.088, sy: 0.095, sz: 0.095 });
  gloveSphere.dispose();
  gloveThumb.dispose();

  // === 10. Articulated Legs + Spherical Knee Joints + Rounded Boots & Knee Pads (3 tiers) ===
  const thighNearGeo = new THREE.CapsuleGeometry(0.072, 0.3, 2, 8);
  thighNearGeo.translate(0, -0.225, 0);
  const thighMidGeo = new THREE.CapsuleGeometry(0.072, 0.3, 1, 5);
  thighMidGeo.translate(0, -0.225, 0);
  const thighFarGeo = prepareFacetedPart(taperThighLow, { x: 0, y: -0.225, z: 0 });

  const kneeJointNearGeo = new THREE.SphereGeometry(0.056, 6, 4);
  const kneeJointMidGeo = new THREE.SphereGeometry(0.056, 5, 3);

  const shinBootNearGeo = createSmoothShinBootGeometry(8, 1);
  const shinBootMidGeo = createSmoothShinBootGeometry(5, 1);
  const shinBootFarGeo = mergeAndClean([
    prepareFacetedPart(taperShinLow, { x: 0, y: -0.17, z: 0 }),
    prepareFacetedPart(box, { x: 0, y: -0.415, z: 0.032, sx: 0.118, sy: 0.15, sz: 0.215 }),
  ]);

  const kneePadBevel = createBevelBox(0.105, 0.095, 0.048, 0.018, 1);
  const kneePadNearGeo = prepareSmoothPart(kneePadBevel, { x: 0, y: -0.02, z: 0.056 }, { weld: true, uvScale: 4.0 });
  const kneePadMidGeo = new THREE.SphereGeometry(0.052, 6, 4);
  kneePadMidGeo.scale(1.0, 0.95, 0.55);
  kneePadMidGeo.translate(0, -0.02, 0.054);
  kneePadBevel.dispose();

  // === 11. Default Soldier Hair & Helmet (Near / Mid / Far) ===
  const capDomeNear = createRoundedCapDome(0.14, 0.135, 0.145, 10, 5, Math.PI * 0.58);
  const capDomeMid = createRoundedCapDome(0.14, 0.135, 0.145, 7, 3, Math.PI * 0.58);
  const napeCurve = new THREE.CylinderGeometry(0.132, 0.128, 0.12, 8, 1, false, Math.PI * 0.68, Math.PI * 0.64);
  const bangBevel = createBevelBox(0.21, 0.055, 0.085, 0.016, 1);

  const hairGeos = {
    near: mergeSmoothParts([
      prepareSmoothPart(capDomeNear, { x: 0, y: 0.035, z: -0.008 }, { uvScale: 3.5 }),
      prepareSmoothPart(napeCurve, { x: 0, y: 0.015, z: -0.012 }, { uvScale: 3.5 }),
      prepareSmoothPart(bangBevel, { x: 0, y: 0.11, z: 0.085, rx: 0.22 }, { weld: true, uvScale: 3.5 }),
    ]),
    mid: prepareSmoothPart(capDomeMid, { x: 0, y: 0.035, z: -0.008 }, { uvScale: 3.5 }),
    far: prepareFacetedPart(box, { x: 0, y: 0.105, z: -0.01, sx: 0.255, sy: 0.11, sz: 0.265 }),
  };
  capDomeNear.dispose();
  capDomeMid.dispose();
  napeCurve.dispose();
  bangBevel.dispose();

  const helmDomeNear = createRoundedCapDome(0.158, 0.15, 0.165, 10, 5, Math.PI * 0.62);
  const helmDomeMid = createRoundedCapDome(0.158, 0.15, 0.165, 7, 4, Math.PI * 0.62);
  const helmRim = new THREE.TorusGeometry(0.148, 0.016, 4, 10);
  helmRim.rotateX(Math.PI / 2);
  const helmEar = createBevelBox(0.034, 0.074, 0.11, 0.01, 1);
  const helmMount = createBevelBox(0.12, 0.048, 0.042, 0.01, 1);

  const helmetGeos = {
    near: mergeSmoothParts([
      prepareSmoothPart(helmDomeNear, { x: 0, y: 0.032, z: -0.01 }, { uvScale: 3.4 }),
      prepareSmoothPart(helmRim, { x: 0, y: 0.008, z: -0.01, sx: 1.0, sz: 1.05 }, { uvScale: 3.4 }),
      prepareSmoothPart(helmMount, { x: 0, y: 0.115, z: 0.145 }, { weld: true, uvScale: 3.4 }),
      prepareSmoothPart(helmEar, { x: -0.152, y: 0.025, z: 0.005 }, { weld: true, uvScale: 3.4 }),
      prepareSmoothPart(helmEar, { x: 0.152, y: 0.025, z: 0.005 }, { weld: true, uvScale: 3.4 }),
    ]),
    mid: prepareSmoothPart(helmDomeMid, { x: 0, y: 0.032, z: -0.01 }, { uvScale: 3.4 }),
    far: prepareFacetedPart(box, { x: 0, y: 0.095, z: -0.01, sx: 0.295, sy: 0.155, sz: 0.305 }),
  };
  helmDomeNear.dispose();
  helmDomeMid.dispose();
  helmRim.dispose();
  helmEar.dispose();
  helmMount.dispose();

  // Ground indicator ring & blob contact shadow
  const contactRingGeo = new THREE.RingGeometry(0.46, 0.56, 24);
  contactRingGeo.rotateX(-Math.PI / 2);

  const blobShadowGeo = new THREE.PlaneGeometry(1.15, 1.15);
  blobShadowGeo.rotateX(-Math.PI / 2);

  // Shared weapons per detail tier (high, medium, low)
  const weaponGeos = { high: {}, medium: {}, low: {} };
  const weaponMuzzleOffsets = {};
  for (const wId of WEAPON_IDS) {
    const builtHigh = buildWeaponGeometry(wId, 'high');
    const builtMid = buildWeaponGeometry(wId, 'medium');
    const builtLow = buildWeaponGeometry(wId, 'low');
    weaponGeos.high[wId] = builtHigh.geometry;
    weaponGeos.medium[wId] = builtMid.geometry;
    weaponGeos.low[wId] = builtLow.geometry;
    weaponMuzzleOffsets[wId] = builtHigh.muzzleOffset;
  }

  // Watertight smooth inverted-hull outlines
  const charOutlineMat = createOutlineMaterial({ thickness: 0.032, color: 0x0f172a });
  const propOutlineMat = createOutlineMaterial({ thickness: 0.022, color: 0x0f172a });

  const defaultWeaponMat = createToonMaterial({ color: 0xffffff, vertexColors: true });
  const defaultEyeMat = new THREE.MeshBasicMaterial({ color: 0x111827 });
  const defaultEyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const defaultTeamRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  const defaultBlobShadowMat = new THREE.MeshBasicMaterial({
    map: getBlobShadowTexture(),
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const defaultGlowMat = new THREE.SpriteMaterial({
    map: getGlowSpriteTexture(),
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Dispose temporary primitives
  box.dispose();
  hexCyl.dispose();
  hexOpenCyl.dispose();
  taperTorsoLow.dispose();
  taperThighLow.dispose();
  taperShinLow.dispose();
  taperUpperArmLow.dispose();
  taperForearmLow.dispose();

  const texWeave = getProceduralTexture('clothWeave');
  const texCamo = getProceduralTexture('clothCamo');
  const texStitch = getProceduralTexture('clothStitch');
  const texVest = getProceduralTexture('vestPouch');

  let sharedDefaultMaterials = null;

  const createSoldierMaterials = (teamColor = 0x2563eb, accentColor = 0x38bdf8) => {
    const jacketMat = createToonMaterial({ color: 0x3f5e3b, map: texCamo });
    const jacketSecondaryMat = createToonMaterial({ color: 0x2f432c, map: texWeave });
    const pantsMat = createToonMaterial({ color: 0x364334, map: texCamo });
    const vestMat = createToonMaterial({ color: 0x252d26, map: texVest });
    const bootsMat = createToonMaterial({ color: 0x221d1a, map: texStitch });
    const glovesMat = createToonMaterial({ color: 0x24282b, map: texStitch });
    const kneePadMat = createToonMaterial({ color: 0x252d26, map: texVest });
    const packMat = createToonMaterial({ color: 0x454f3d, map: texVest });
    const skinMat = createToonMaterial({ color: 0xf1c29b });
    const hairMat = createToonMaterial({ color: 0x1e293b });
    const headwearMat = createToonMaterial({ color: 0x364a34, map: texStitch });
    const accentMat = createToonMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.25,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    const ringMat = new THREE.MeshBasicMaterial({
      color: teamColor,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });

    const flashableToon = [
      jacketMat,
      jacketSecondaryMat,
      pantsMat,
      vestMat,
      bootsMat,
      glovesMat,
      kneePadMat,
      packMat,
      skinMat,
      hairMat,
      headwearMat,
      accentMat,
    ];

    return {
      jacketMat,
      jacketSecondaryMat,
      pantsMat,
      vestMat,
      bootsMat,
      glovesMat,
      kneePadMat,
      packMat,
      skinMat,
      hairMat,
      headwearMat,
      accentMat,
      eyeMat,
      ringMat,
      flashableToon,
      dispose() {
        for (const m of flashableToon) {
          disposeToonMaterial(m);
        }
        eyeMat.dispose();
        ringMat.dispose();
      },
    };
  };

  const getSharedDefaultMaterials = () => {
    if (!sharedDefaultMaterials) {
      sharedDefaultMaterials = createSoldierMaterials(0xdc2626, 0xf87171);
    }
    return sharedDefaultMaterials;
  };

  sharedAssets = {
    pelvisGeos: { near: pelvisNearGeo, mid: pelvisMidGeo, far: pelvisFarGeo },
    torsoGeos: { near: torsoNearGeo, mid: torsoMidGeo, far: torsoFarGeo },
    vestGeos: { near: vestNearGeo, mid: vestMidGeo, far: vestFarGeo },
    chestPatchGeo,
    torsoAccentGeo,
    backpackGeos: { near: backpackNearGeo, mid: backpackMidGeo, far: backpackFarGeo },
    backpackAccentGeo,
    neckGeos: { near: neckNearGeo, mid: neckMidGeo, far: neckFarGeo },
    headGeos: { near: headNearGeo, mid: headMidGeo, far: headFarGeo },
    eyeGeo,
    eyeWhiteGeo,
    browGeo,
    noseGeo,
    mouthGeo,
    upperArmGeos: { near: upperArmNearGeo, mid: upperArmMidGeo, far: upperArmFarGeo },
    shoulderPadGeos: { near: shoulderPadNearGeo, mid: shoulderPadMidGeo, far: shoulderPadMidGeo },
    elbowJointGeos: { near: elbowJointNearGeo, mid: elbowJointMidGeo, far: elbowJointMidGeo },
    forearmGeos: { near: forearmNearGeo, mid: forearmMidGeo, far: forearmFarGeo },
    gloveGeos: { near: gloveNearGeo, mid: gloveMidGeo, far: gloveFarGeo },
    thighGeos: { near: thighNearGeo, mid: thighMidGeo, far: thighFarGeo },
    kneeJointGeos: { near: kneeJointNearGeo, mid: kneeJointMidGeo, far: kneeJointMidGeo },
    shinBootGeos: { near: shinBootNearGeo, mid: shinBootMidGeo, far: shinBootFarGeo },
    kneePadGeos: { near: kneePadNearGeo, mid: kneePadMidGeo, far: kneePadMidGeo },
    hairGeos,
    helmetGeos,
    contactRingGeo,
    blobShadowGeo,
    weaponGeos,
    weaponMuzzleOffsets,
    charOutlineMat,
    propOutlineMat,
    defaultWeaponMat,
    defaultEyeMat,
    defaultEyeWhiteMat,
    defaultTeamRingMat,
    defaultBlobShadowMat,
    defaultGlowMat,
    hitFlashMat: getSharedHitFlashMat(),
    createSoldierMaterials,
    getSharedDefaultMaterials,
  };

  return sharedAssets;
}

/**
 * Helper to create a toon mesh + optional watertight inverted-hull outline child.
 */
function createPartMesh(geo, mat, outlineMat, opts = {}) {
  const { outline = true, castShadow = true, receiveShadow = true } = opts;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  let outMesh = null;
  if (outline && outlineMat) {
    const outGeo = getSmoothOutlineGeometry(geo);
    outMesh = new THREE.Mesh(outGeo, outlineMat);
    outMesh.castShadow = false;
    outMesh.receiveShadow = false;
    outMesh.userData.isOutline = true;
    mesh.add(outMesh);
  }
  return { mesh, outMesh };
}

/**
 * Creates a stylized semi-realistic (~6.5 heads tall) animated character model
 * with 3-tier LOD (`near` ~3,000 tris, `mid` ~1,200 tris, `far` ~400 tris)
 * and quality preset support (`high` / `medium` / `low`).
 *
 * @param {object} [options]
 * @param {number} [options.teamColor=0x2563eb]
 * @param {number} [options.accentColor=0x38bdf8]
 * @param {boolean} [options.shareMaterials=false]
 * @param {boolean} [options.withWeapons=true]
 * @param {'low' | 'medium' | 'high'} [options.qualityTier='high']
 * @param {boolean} [options.useBotGlb=false]
 */
export function createCharacterModel(options = {}) {
  if (options.useBotGlb && isBotModelReady()) {
    try {
      return createBotGlbModel(options, getSharedAssets());
    } catch (err) {
      console.warn('[CharacterModel] Bot GLB instantiation failed, falling back to procedural model:', err);
    }
  }

  const {
    teamColor = 0x2563eb,
    accentColor = 0x38bdf8,
    shareMaterials = false,
    withWeapons = true,
    qualityTier: initialQualityTier = 'high',
  } = options;

  const assets = getSharedAssets();
  const mats = shareMaterials
    ? assets.getSharedDefaultMaterials()
    : assets.createSoldierMaterials(teamColor, accentColor);

  const root = new THREE.Group();
  const bodyOutlines = [];
  const propOutlines = [];
  const shadowCasters = [];
  const primaryMeshes = [];
  const lodBindings = [];
  const detailGroups = [];

  const registerPart = (
    partResult,
    {
      shadow = true,
      isPropOutline = false,
      visibleAt = 'all',
      geos = null,
    } = {}
  ) => {
    const { mesh, outMesh } = partResult;
    primaryMeshes.push({ mesh, baseMat: mesh.material });
    if (shadow) shadowCasters.push(mesh);
    if (outMesh) {
      if (isPropOutline) propOutlines.push(outMesh);
      else bodyOutlines.push(outMesh);
    }
    if (geos || visibleAt !== 'all') {
      lodBindings.push({ mesh, outMesh, geos, visibleAt });
    }
    return mesh;
  };

  // Ground contact blob shadow & crisp team ring
  const blobShadow = new THREE.Mesh(assets.blobShadowGeo, assets.defaultBlobShadowMat);
  blobShadow.position.y = 0.015;
  blobShadow.renderOrder = 1;
  root.add(blobShadow);

  const contactRing = new THREE.Mesh(assets.contactRingGeo, mats.ringMat);
  contactRing.position.y = 0.03;
  contactRing.renderOrder = 2;
  root.add(contactRing);

  // Pelvis pivot at y = BASE_PELVIS_Y (0.94)
  const pelvis = new THREE.Group();
  pelvis.position.set(0, BASE_PELVIS_Y, 0);
  root.add(pelvis);

  const pelvisMesh = registerPart(
    createPartMesh(assets.pelvisGeos.near, mats.pantsMat, null, { outline: false }),
    { geos: assets.pelvisGeos }
  );
  pelvis.add(pelvisMesh);

  // Torso pivot (child of pelvis)
  const torso = new THREE.Group();
  torso.position.set(0, 0.07, 0);
  pelvis.add(torso);

  const torsoMesh = registerPart(
    createPartMesh(assets.torsoGeos.near, mats.jacketMat, assets.charOutlineMat, { outline: true }),
    { geos: assets.torsoGeos }
  );
  torso.add(torsoMesh);

  // Default soldier chest patch layering (near only)
  const patchMesh = registerPart(
    createPartMesh(assets.chestPatchGeo, mats.jacketSecondaryMat, null, { outline: false }),
    { shadow: false, visibleAt: 'near' }
  );
  torso.add(patchMesh);

  // Tactical Vest / Chest Plate Rig (near & mid)
  const vestMesh = registerPart(
    createPartMesh(assets.vestGeos.near, mats.vestMat, null, { outline: false }),
    { geos: assets.vestGeos, visibleAt: 'mid_up' }
  );
  torso.add(vestMesh);

  // Bright Top-Down Shoulder & Collar Accents (near & mid)
  const torsoAccent = registerPart(
    createPartMesh(assets.torsoAccentGeo, mats.accentMat, null, { outline: false }),
    { shadow: false, visibleAt: 'mid_up' }
  );
  torso.add(torsoAccent);

  // Backpack
  const backpack = new THREE.Group();
  backpack.position.set(0, 0.29, -0.17);
  torso.add(backpack);

  const backpackMesh = registerPart(
    createPartMesh(assets.backpackGeos.near, mats.packMat, assets.charOutlineMat, { outline: true }),
    { geos: assets.backpackGeos }
  );
  const backpackAccent = registerPart(
    createPartMesh(assets.backpackAccentGeo, mats.accentMat, null, { outline: false }),
    { shadow: false, visibleAt: 'near' }
  );
  backpack.add(backpackMesh, backpackAccent);

  // Secondary Weapon Slung Diagonally Across Backpack (near only)
  const backWeaponSling = new THREE.Group();
  backWeaponSling.position.set(0.03, 0.34, -0.255);
  backWeaponSling.rotation.z = 0.72;
  torso.add(backWeaponSling);

  const backWeaponAlign = new THREE.Group();
  backWeaponAlign.rotation.y = Math.PI * 0.5;
  backWeaponAlign.scale.setScalar(0.76);
  backWeaponSling.add(backWeaponAlign);

  const backWeaponMeshes = {};
  let activeBackWeaponId = null;
  if (withWeapons) {
    for (const wId of WEAPON_IDS) {
      const wMesh = new THREE.Mesh(assets.weaponGeos.high[wId], assets.defaultWeaponMat);
      wMesh.castShadow = false;
      wMesh.receiveShadow = false;
      wMesh.visible = false;
      backWeaponAlign.add(wMesh);
      backWeaponMeshes[wId] = wMesh;
    }
  }

  // Neck + Smooth Semi-Realistic Head
  const head = new THREE.Group();
  head.position.set(0, 0.535, 0);
  torso.add(head);

  const neckMesh = registerPart(
    createPartMesh(assets.neckGeos.near, mats.skinMat, null, { outline: false }),
    { shadow: false, geos: assets.neckGeos }
  );
  head.add(neckMesh);

  const headAnchor = new THREE.Group();
  headAnchor.position.set(0, 0.21, 0);
  head.add(headAnchor);

  const headMesh = registerPart(
    createPartMesh(assets.headGeos.near, mats.skinMat, assets.charOutlineMat, { outline: true }),
    { geos: assets.headGeos }
  );
  headAnchor.add(headMesh);

  // Smooth Toon Face (nearOnly)
  const faceGroup = new THREE.Group();
  headAnchor.add(faceGroup);
  detailGroups.push({ group: faceGroup, visibleAt: 'near' });

  const createEye = (sideX) => {
    const eyeRoot = new THREE.Group();
    eyeRoot.position.set(sideX, 0.014, 0.122);
    const blinkGroup = new THREE.Group();
    const lookGroup = new THREE.Group();

    const irisMesh = new THREE.Mesh(assets.eyeGeo, mats.eyeMat);
    const glint = new THREE.Mesh(assets.eyeWhiteGeo, assets.defaultEyeWhiteMat);
    glint.position.set(0.009, 0.004, 0.012);
    lookGroup.add(irisMesh, glint);
    blinkGroup.add(lookGroup);
    eyeRoot.add(blinkGroup);
    faceGroup.add(eyeRoot);
    return { eyeRoot, blinkGroup, lookGroup };
  };

  const leftEye = createEye(-0.044);
  const rightEye = createEye(0.044);

  const leftBrow = new THREE.Mesh(assets.browGeo, mats.hairMat);
  leftBrow.position.set(-0.044, 0.05, 0.122);
  leftBrow.rotation.z = -0.1;
  const rightBrow = new THREE.Mesh(assets.browGeo, mats.hairMat);
  rightBrow.position.set(0.044, 0.05, 0.122);
  rightBrow.rotation.z = 0.1;
  faceGroup.add(leftBrow, rightBrow);

  const noseMesh = new THREE.Mesh(assets.noseGeo, mats.skinMat);
  noseMesh.position.set(0, -0.014, 0.132);
  noseMesh.rotation.x = -0.14;
  faceGroup.add(noseMesh);

  const mouthMesh = new THREE.Mesh(assets.mouthGeo, mats.eyeMat);
  mouthMesh.position.set(0, -0.068, 0.124);
  faceGroup.add(mouthMesh);

  // Default Hair & Tactical Helmet Layer
  const hairGroup = new THREE.Group();
  headAnchor.add(hairGroup);
  detailGroups.push({ group: hairGroup, visibleAt: 'mid_up' });

  const hairMesh = registerPart(
    createPartMesh(assets.hairGeos.near, mats.hairMat, assets.charOutlineMat, { outline: true }),
    { shadow: false, geos: assets.hairGeos }
  );
  hairGroup.add(hairMesh);

  const helmetMesh = registerPart(
    createPartMesh(assets.helmetGeos.near, mats.headwearMat, assets.charOutlineMat, { outline: true }),
    { geos: assets.helmetGeos }
  );
  headAnchor.add(helmetMesh);

  // Articulated Arms (Upper Arm + Spherical Elbow Joint + Forearm + Rounded Glove)
  const createArm = (sideSign) => {
    const armPivot = new THREE.Group();
    armPivot.position.set(sideSign * 0.25, 0.45, 0);
    torso.add(armPivot);

    const padMesh = registerPart(
      createPartMesh(assets.shoulderPadGeos.near, mats.accentMat, null, { outline: false }),
      { shadow: false, geos: assets.shoulderPadGeos, visibleAt: 'mid_up' }
    );
    const upperMesh = registerPart(
      createPartMesh(assets.upperArmGeos.near, mats.jacketMat, assets.charOutlineMat, { outline: true }),
      { geos: assets.upperArmGeos }
    );
    armPivot.add(padMesh, upperMesh);

    const forearmPivot = new THREE.Group();
    forearmPivot.position.set(0, -0.25, 0);
    armPivot.add(forearmPivot);

    const elbowMesh = registerPart(
      createPartMesh(assets.elbowJointGeos.near, mats.jacketSecondaryMat, null, { outline: false }),
      { shadow: false, geos: assets.elbowJointGeos, visibleAt: 'mid_up' }
    );
    const forearmMesh = registerPart(
      createPartMesh(assets.forearmGeos.near, mats.jacketSecondaryMat, assets.charOutlineMat, {
        outline: true,
      }),
      { geos: assets.forearmGeos }
    );
    const gloveMesh = registerPart(
      createPartMesh(assets.gloveGeos.near, mats.glovesMat, null, { outline: false }),
      { geos: assets.gloveGeos }
    );
    forearmPivot.add(elbowMesh, forearmMesh, gloveMesh);

    return { armPivot, forearmPivot };
  };

  const leftArmRig = createArm(-1);
  const rightArmRig = createArm(1);
  const leftArm = leftArmRig.armPivot;
  const leftForearm = leftArmRig.forearmPivot;
  const rightArm = rightArmRig.armPivot;
  const rightForearm = rightArmRig.forearmPivot;

  // Articulated Legs (Thigh + Spherical Knee Joint + Shin/Boot + Rounded Knee Pad)
  const createLeg = (sideSign) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(sideSign * 0.105, -0.02, 0);
    pelvis.add(legPivot);

    const thighMesh = registerPart(
      createPartMesh(assets.thighGeos.near, mats.pantsMat, assets.charOutlineMat, { outline: true }),
      { geos: assets.thighGeos }
    );
    legPivot.add(thighMesh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -0.44, 0);
    legPivot.add(kneePivot);

    const kneeMesh = registerPart(
      createPartMesh(assets.kneeJointGeos.near, mats.pantsMat, null, { outline: false }),
      { shadow: false, geos: assets.kneeJointGeos, visibleAt: 'mid_up' }
    );
    const shinBootMesh = registerPart(
      createPartMesh(assets.shinBootGeos.near, mats.bootsMat, assets.charOutlineMat, { outline: true }),
      { geos: assets.shinBootGeos }
    );
    const kneePadMesh = registerPart(
      createPartMesh(assets.kneePadGeos.near, mats.kneePadMat, null, { outline: false }),
      { shadow: false, geos: assets.kneePadGeos, visibleAt: 'mid_up' }
    );
    kneePivot.add(kneeMesh, shinBootMesh, kneePadMesh);

    return { legPivot, kneePivot };
  };

  const leftLegRig = createLeg(-1);
  const rightLegRig = createLeg(1);
  const leftLeg = leftLegRig.legPivot;
  const leftKnee = leftLegRig.kneePivot;
  const rightLeg = rightLegRig.legPivot;
  const rightKnee = rightLegRig.kneePivot;

  // Held Weapon Mount on Right Wrist
  const weaponMount = new THREE.Group();
  weaponMount.position.set(0, -0.23, 0.05);
  weaponMount.rotation.x = Math.PI * 0.48;
  rightForearm.add(weaponMount);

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
      const weaponGeoSet = {
        near: assets.weaponGeos.high[wId],
        mid: assets.weaponGeos.medium[wId],
        far: assets.weaponGeos.low[wId],
      };
      const partRes = createPartMesh(
        weaponGeoSet.near,
        assets.defaultWeaponMat,
        assets.propOutlineMat,
        { outline: true, castShadow: false, receiveShadow: false }
      );
      partRes.mesh.visible = false;
      registerPart(partRes, { shadow: false, isPropOutline: true, geos: weaponGeoSet });
      weaponGrip.add(partRes.mesh);
      weaponMeshes[wId] = partRes.mesh;
    }
  }

  let activeWeaponId = null;
  let hasWeaponEquipped = false;
  let isTwoHandedWeapon = false;
  let wantBodyOutline = true;
  let wantPropOutline = true;
  let wantShadowCast = true;
  let wantContactRing = true;
  let wantWeaponVisible = true;
  let isFirstPerson = false;

  let qualityTier =
    initialQualityTier === 'low' || initialQualityTier === 'medium' ? initialQualityTier : 'high';
  let requestedLod = 'near';
  let effectiveLod = 'near';

  const computeEffectiveLod = (qTier, distLod) => {
    if (qTier === 'low') return 'far';
    if (qTier === 'medium') return distLod === 'far' ? 'far' : 'mid';
    return distLod;
  };

  const applyWeaponSlot = (weaponId) => {
    activeWeaponId = weaponId || null;
    hasWeaponEquipped = Boolean(activeWeaponId && weaponMeshes[activeWeaponId]);
    for (const wId of WEAPON_IDS) {
      if (weaponMeshes[wId]) {
        weaponMeshes[wId].visible = wId === activeWeaponId;
      }
    }
    if (!hasWeaponEquipped) {
      isTwoHandedWeapon = false;
      weaponMount.visible = false;
      muzzleAnchor.position.set(0, 0.05, 0.35);
      return;
    }
    const g = WEAPON_GRIP_CONFIG[activeWeaponId] || WEAPON_GRIP_CONFIG.pistol;
    isTwoHandedWeapon = Boolean(g.twoHanded);
    weaponGrip.position.set(g.x, g.y, g.z);
    weaponGrip.rotation.set(g.rx, g.ry, 0);
    weaponGrip.scale.setScalar(g.scale);
    const offset = assets.weaponMuzzleOffsets[activeWeaponId] || [0, 0.07, 0.45];
    muzzleAnchor.position.set(offset[0], offset[1], offset[2]);
    weaponMount.visible = wantWeaponVisible;
  };

  const applySecondaryWeaponSlot = (weaponId) => {
    activeBackWeaponId = weaponId || null;
    const showBack = Boolean(
      activeBackWeaponId && backWeaponMeshes[activeBackWeaponId] && effectiveLod === 'near'
    );
    backWeaponSling.visible = showBack;
    for (const wId of WEAPON_IDS) {
      if (backWeaponMeshes[wId]) {
        backWeaponMeshes[wId].visible = showBack && wId === activeBackWeaponId;
      }
    }
  };

  if (withWeapons) {
    applyWeaponSlot('pistol');
    applySecondaryWeaponSlot(null);
  } else {
    weaponMount.visible = false;
    backWeaponSling.visible = false;
  }

  const syncEffectiveLod = () => {
    effectiveLod = computeEffectiveLod(qualityTier, requestedLod);
    const isNear = effectiveLod === 'near';
    const isMidUp = effectiveLod === 'near' || effectiveLod === 'mid';

    for (let i = 0; i < lodBindings.length; i += 1) {
      const b = lodBindings[i];
      if (b.visibleAt === 'near') {
        b.mesh.visible = isNear;
      } else if (b.visibleAt === 'mid_up') {
        b.mesh.visible = isMidUp;
      }
      if (b.geos) {
        const nextGeo = b.geos[effectiveLod] || b.geos.near;
        if (b.mesh.geometry !== nextGeo) {
          b.mesh.geometry = nextGeo;
          if (b.outMesh) {
            b.outMesh.geometry = getSmoothOutlineGeometry(nextGeo);
          }
        }
      }
    }

    for (let i = 0; i < detailGroups.length; i += 1) {
      const dg = detailGroups[i];
      dg.group.visible = dg.visibleAt === 'near' ? isNear : isMidUp;
    }

    for (let i = 0; i < bodyOutlines.length; i += 1) {
      bodyOutlines[i].visible = wantBodyOutline && isMidUp;
    }
    for (let i = 0; i < propOutlines.length; i += 1) {
      propOutlines[i].visible = wantPropOutline && isMidUp;
    }
    for (let i = 0; i < shadowCasters.length; i += 1) {
      shadowCasters[i].castShadow = wantShadowCast && isMidUp;
    }
    if (withWeapons) {
      const showBack = Boolean(
        !isFirstPerson && activeBackWeaponId && backWeaponMeshes[activeBackWeaponId] && isNear
      );
      backWeaponSling.visible = showBack;
      for (const wId of WEAPON_IDS) {
        if (backWeaponMeshes[wId]) {
          backWeaponMeshes[wId].visible = showBack && wId === activeBackWeaponId;
        }
      }
    }
    pelvis.visible = !isFirstPerson;
    blobShadow.visible = !isFirstPerson;
    contactRing.visible = !isFirstPerson && wantContactRing && isNear;
    fpWeaponPivot.visible = isFirstPerson;
  };

  // Apply initial quality tier immediately
  syncEffectiveLod();

  // Animation runtime state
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
  let blinkCountdown = 1.6 + Math.random() * 2.5;
  let blinkAnim = 0;
  let eyeLookX = 0;
  let eyeLookY = 0;

  const setHitFlashActive = (active) => {
    const flashMat = getSharedHitFlashMat();
    for (let i = 0; i < primaryMeshes.length; i += 1) {
      const entry = primaryMeshes[i];
      entry.mesh.material = active ? flashMat : entry.baseMat;
    }
  };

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

    /** @param {'low' | 'medium' | 'high'} tier */
    setQualityTier(tier) {
      const next = tier === 'low' || tier === 'medium' ? tier : 'high';
      if (next === qualityTier) return;
      qualityTier = next;
      syncEffectiveLod();
    },

    getQualityTier() {
      return qualityTier;
    },

    /** @param {'near' | 'mid' | 'far'} level */
    setLod(level) {
      const next = level === 'far' ? 'far' : level === 'mid' ? 'mid' : 'near';
      if (next === requestedLod) return;
      requestedLod = next;
      syncEffectiveLod();
    },

    getLod() {
      return effectiveLod;
    },

    /** Computes active triangle count for visible character + active weapon meshes (excluding outlines). */
    getTriangleCount() {
      let tris = 0;
      root.traverse((obj) => {
        if (!obj.visible || obj.userData?.isOutline) return;
        if (!obj.isMesh || !obj.geometry) return;
        let p = obj.parent;
        while (p) {
          if (!p.visible) return;
          p = p.parent;
        }
        const geo = obj.geometry;
        if (geo.index) {
          tris += Math.floor(geo.index.count / 3);
        } else if (geo.attributes?.position) {
          tris += Math.floor(geo.attributes.position.count / 3);
        }
      });
      return tris;
    },

    /** @param {boolean} cast */
    setShadowCasting(cast) {
      const next = Boolean(cast);
      if (next === wantShadowCast) return;
      wantShadowCast = next;
      syncEffectiveLod();
    },

    /**
     * @param {boolean} bodyVisible
     * @param {boolean} [propVisible]
     */
    setOutlineVisible(bodyVisible, propVisible = bodyVisible) {
      const nextBody = Boolean(bodyVisible);
      const nextProp = Boolean(propVisible);
      if (nextBody === wantBodyOutline && nextProp === wantPropOutline) return;
      wantBodyOutline = nextBody;
      wantPropOutline = nextProp;
      syncEffectiveLod();
    },

    /** @param {boolean} visible */
    setContactRingVisible(visible) {
      wantContactRing = Boolean(visible);
      contactRing.visible = !isFirstPerson && wantContactRing && effectiveLod === 'near';
    },

    /** @param {boolean} visible */
    setWeaponVisible(visible) {
      wantWeaponVisible = Boolean(visible);
      weaponMount.visible = wantWeaponVisible && hasWeaponEquipped;
    },

    setFirstPersonMode(enabled) {
      const next = Boolean(enabled);
      if (next === isFirstPerson) return;
      isFirstPerson = next;
      if (isFirstPerson) {
        fpWeaponPivot.add(weaponMount);
        weaponMount.position.set(0, 0, 0);
        weaponMount.rotation.set(0, 0, 0);
        weaponMount.scale.setScalar(1);
      } else {
        rightForearm.add(weaponMount);
        weaponMount.position.set(0, -0.23, 0.05);
        weaponMount.rotation.set(Math.PI * 0.48, 0, 0);
        weaponMount.scale.setScalar(1);
      }
      syncEffectiveLod();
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

    /** @param {'pistol' | 'shotgun' | 'rifle' | 'smg' | 'sniper' | null} weaponId */
    setWeapon(weaponId) {
      if (!withWeapons) return;
      applyWeaponSlot(weaponId);
    },

    /** @param {'pistol' | 'shotgun' | 'rifle' | 'smg' | 'sniper' | null} weaponId */
    setSecondaryWeapon(weaponId) {
      if (!withWeapons) return;
      applySecondaryWeaponSlot(weaponId);
    },

    /** @param {number} [strength=1] */
    triggerShootRecoil(strength = 1) {
      recoilAmount = Math.min(1.5, recoilAmount + strength * 0.72);
    },

    /** Triggers white hit flash + brief stagger flinch reaction. */
    triggerHitFlash() {
      hitFlashTimer = 0.085;
      hitReactionTimer = 1.0;
      if (shareMaterials) {
        setHitFlashActive(true);
      } else {
        for (let i = 0; i < mats.flashableToon.length; i += 1) {
          const m = mats.flashableToon[i];
          m.emissive.copy(WHITE_COLOR);
          m.emissiveIntensity = 1.65;
        }
      }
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
      if (shareMaterials) {
        setHitFlashActive(false);
      } else {
        for (let i = 0; i < mats.flashableToon.length; i += 1) {
          const m = mats.flashableToon[i];
          if (m === mats.accentMat) {
            m.emissive.setHex(accentColor);
            m.emissiveIntensity = 0.25;
          } else {
            m.emissive.copy(BLACK_COLOR);
            m.emissiveIntensity = 0;
          }
        }
      }
      pelvis.position.set(0, BASE_PELVIS_Y, 0);
      pelvis.rotation.set(0, 0, 0);
      torso.rotation.set(0, 0, 0);
      head.rotation.set(0, 0, 0);
      leftArm.rotation.set(0, 0, -0.08);
      leftForearm.rotation.set(-0.2, 0, 0);
      rightArm.rotation.set(0, 0, 0.08);
      rightForearm.rotation.set(-0.2, 0, 0);
      leftLeg.rotation.set(0, 0, 0);
      leftKnee.rotation.set(0, 0, 0);
      rightLeg.rotation.set(0, 0, 0);
      rightKnee.rotation.set(0, 0, 0);
      blobShadow.visible = true;
      contactRing.visible = wantContactRing && effectiveLod === 'near';
      blobShadow.material.opacity = 0.72;
    },

    /**
     * Updates procedural character animation for idle, walk/run, aim, shoot, reload,
     * hit reaction, death, and freefall/parachute poses.
     * @param {number} dt
     * @param {object} [state]
     * @returns {boolean} True when a grounded footstep plant occurs on this frame
     */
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
          if (shareMaterials) {
            setHitFlashActive(false);
          } else {
            for (let i = 0; i < mats.flashableToon.length; i += 1) {
              const m = mats.flashableToon[i];
              if (m === mats.accentMat) {
                m.emissive.setHex(accentColor);
                m.emissiveIntensity = 0.25;
              } else {
                m.emissive.copy(BLACK_COLOR);
                m.emissiveIntensity = 0;
              }
            }
          }
        }
      }

      if (hitReactionTimer > 0) {
        hitReactionTimer = Math.max(0, hitReactionTimer - dt * 4.5);
      }
      const flinchImpulse = Math.sin(hitReactionTimer * Math.PI) * 0.24;

      // 2. Death collapse animation
      if (isDead) {
        deathProgress = Math.min(1, deathProgress + dt * 4.2);
        const eased = 1 - Math.pow(1 - deathProgress, 3);
        pelvis.position.y = BASE_PELVIS_Y - eased * 0.78;
        pelvis.rotation.x = eased * 1.48;
        pelvis.rotation.z = eased * 0.24;
        torso.rotation.x = eased * 0.14;
        torso.rotation.y = eased * 0.18;
        head.rotation.x = -eased * 0.35;
        leftArm.rotation.x = -eased * 0.85;
        leftArm.rotation.z = -0.35 - eased * 0.55;
        leftForearm.rotation.x = -0.35 * (1 - eased);
        rightArm.rotation.x = -eased * 0.65;
        rightArm.rotation.z = 0.35 + eased * 0.52;
        rightForearm.rotation.x = -0.35 * (1 - eased);
        leftLeg.rotation.x = eased * 0.22;
        leftKnee.rotation.x = eased * 0.48;
        rightLeg.rotation.x = -eased * 0.18;
        rightKnee.rotation.x = eased * 0.32;
        contactRing.visible = false;
        blobShadow.material.opacity = 0.72 * (1 - eased * 0.65);
        return false;
      }

      // Restore grounded leg yaws & shadow when third-person
      blobShadow.visible = !isFirstPerson;
      leftLeg.rotation.y = 0;
      rightLeg.rotation.y = 0;

      const targetSky = dropState === 'freefall' ? 1 : 0;
      const targetChute = dropState === 'parachute' ? 1 : 0;
      skydiveBlend = damp(skydiveBlend, targetSky, 14, dt);
      chuteBlend = damp(chuteBlend, targetChute, 14, dt);

      const airBlend = clamp(skydiveBlend + chuteBlend, 0, 1);
      contactRing.visible = !isFirstPerson && wantContactRing && effectiveLod === 'near' && airBlend < 0.25;

      // Ground run / aim / reload / crouch / jump state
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

      const breathWave = Math.sin(idleTime * 2.4);
      const idleBob = breathWave * 0.014 * (1 - runBlend);
      const strideSin = Math.sin(runPhase);
      const strideSwing = strideSin * 0.78 * runBlend;
      const strideBob = Math.abs(strideSin) * 0.052 * runBlend;

      const crouchAmt = clamp(landingRatio * 0.7 + crouchRatio, 0, 1);
      const jumpLift = clamp(jumpRatio, 0, 1) * 0.16;
      pelvis.position.y = BASE_PELVIS_Y + idleBob + strideBob - crouchAmt * 0.18 + jumpLift;
      pelvis.rotation.z = 0;

      // Ground legs
      const gPelvisRx = crouchAmt * 0.18;
      const gLeftLegRx = strideSwing - crouchAmt * 0.42 - jumpRatio * 0.34;
      const gRightLegRx = -strideSwing + crouchAmt * 0.18 + jumpRatio * 0.24;
      const leftKneeBend = Math.max(0, -strideSin) * 0.88 * runBlend + crouchAmt * 0.68 + jumpRatio * 0.45 + 0.06;
      const rightKneeBend = Math.max(0, strideSin) * 0.88 * runBlend + crouchAmt * 0.56 + jumpRatio * 0.45 + 0.06;

      // Ground arms
      const idleArmSway = Math.sin(idleTime * 2.4 + 0.5) * 0.04 * (1 - runBlend);

      const carryRightArmRx = hasWeaponEquipped ? -0.34 + strideSwing * 0.16 : strideSwing * 0.85 - idleArmSway;
      const carryRightForeRx = hasWeaponEquipped ? -1.16 : -0.25 - Math.max(0, -strideSin) * 0.45 * runBlend;
      const aimRightArmRx = isAimingThrow ? -1.95 : -0.68 - recoilAmount * 0.26;
      const aimRightForeRx = isAimingThrow ? -0.45 : -0.84 + recoilAmount * 0.12;

      let gRightArmRx = carryRightArmRx * (1 - aimBlend) + aimRightArmRx * aimBlend;
      let gRightArmRy = -0.06 * aimBlend;
      let gRightArmRz = 0.08 * (1 - aimBlend);
      let gRightForeRx = carryRightForeRx * (1 - aimBlend) + aimRightForeRx * aimBlend;

      let gLeftArmRx = -strideSwing * 0.82 + idleArmSway - jumpRatio * 0.3;
      let gLeftArmRy = 0;
      let gLeftArmRz = -0.1 - jumpRatio * 0.2;
      let gLeftForeRx = -0.32 - Math.max(0, strideSin) * 0.45 * runBlend;

      if (hasWeaponEquipped && isTwoHandedWeapon && !isAimingThrow) {
        const supportArmRx = -0.42 * (1 - aimBlend) + -0.64 * aimBlend;
        const supportArmRy = 0.44;
        const supportArmRz = 0.08;
        const supportForeRx = -1.12 * (1 - aimBlend) + -0.82 * aimBlend;
        const supportWeight = clamp(1 - runBlend * 0.35 + aimBlend * 0.6, 0.6, 1);
        gLeftArmRx = gLeftArmRx * (1 - supportWeight) + supportArmRx * supportWeight;
        gLeftArmRy = supportArmRy * supportWeight;
        gLeftArmRz = gLeftArmRz * (1 - supportWeight) + supportArmRz * supportWeight;
        gLeftForeRx = gLeftForeRx * (1 - supportWeight) + supportForeRx * supportWeight;
      }

      if (reloadBlend > 0.01 && hasWeaponEquipped) {
        const p = clamp(reloadProgress, 0, 1);
        const magDip = p < 0.38 ? p / 0.38 : p < 0.72 ? 1 - (p - 0.38) / 0.34 : 0;
        const boltPull = p >= 0.72 ? Math.sin(((p - 0.72) / 0.28) * Math.PI) : 0;

        const rRightArmRx = -0.45;
        const rRightArmRy = 0.35;
        const rRightForeRx = -1.25;
        const rLeftArmRx = -0.38 + magDip * 0.42 - boltPull * 0.28;
        const rLeftArmRy = 0.48;
        const rLeftForeRx = -1.15 + magDip * 0.55 - boltPull * 0.35;

        gRightArmRx = gRightArmRx * (1 - reloadBlend) + rRightArmRx * reloadBlend;
        gRightArmRy = gRightArmRy * (1 - reloadBlend) + rRightArmRy * reloadBlend;
        gRightForeRx = gRightForeRx * (1 - reloadBlend) + rRightForeRx * reloadBlend;
        gLeftArmRx = gLeftArmRx * (1 - reloadBlend) + rLeftArmRx * reloadBlend;
        gLeftArmRy = gLeftArmRy * (1 - reloadBlend) + rLeftArmRy * reloadBlend;
        gLeftForeRx = gLeftForeRx * (1 - reloadBlend) + rLeftForeRx * reloadBlend;
      }

      const gTorsoRx =
        0.14 * runBlend +
        breathWave * 0.018 * (1 - runBlend) -
        recoilAmount * 0.08 * aimBlend +
        crouchAmt * 0.24 +
        reloadBlend * 0.09 -
        flinchImpulse;
      const gTorsoRy =
        Math.sin(runPhase) * 0.1 * runBlend -
        recoilAmount * 0.07 * aimBlend +
        reloadBlend * 0.08;

      // Skydive pose
      const flutter = Math.sin(idleTime * 15.0) * 0.08;
      const sPelvisRx = Math.PI * 0.44;
      const sLeftArmRx = -0.35 + flutter;
      const sLeftArmRz = -1.05;
      const sRightArmRx = -0.35 - flutter;
      const sRightArmRz = 1.05;
      const sLeftLegRx = 0.24 - flutter * 0.6;
      const sLeftLegRz = -0.24;
      const sRightLegRx = 0.24 + flutter * 0.6;
      const sRightLegRz = 0.24;
      const sKneeBend = 0.42;
      const sTorsoRx = -0.22;

      // Parachute pose
      const dangle = Math.sin(idleTime * 2.8) * 0.08;
      const pPelvisRx = 0.06;
      const pLeftArmRx = -2.28;
      const pLeftArmRz = -0.26;
      const pRightArmRx = -2.28;
      const pRightArmRz = 0.26;
      const pForeRx = -0.36;
      const pLeftLegRx = -0.18 + dangle;
      const pRightLegRx = -0.32 - dangle;
      const pKneeBend = 0.45;

      const gWeight = clamp(1 - skydiveBlend - chuteBlend, 0, 1);

      pelvis.rotation.x = gPelvisRx * gWeight + sPelvisRx * skydiveBlend + pPelvisRx * chuteBlend;

      leftLeg.rotation.x = gLeftLegRx * gWeight + sLeftLegRx * skydiveBlend + pLeftLegRx * chuteBlend;
      leftLeg.rotation.z = sLeftLegRz * skydiveBlend;
      leftKnee.rotation.x = leftKneeBend * gWeight + sKneeBend * skydiveBlend + pKneeBend * chuteBlend;

      rightLeg.rotation.x =
        gRightLegRx * gWeight + sRightLegRx * skydiveBlend + pRightLegRx * chuteBlend;
      rightLeg.rotation.z = sRightLegRz * skydiveBlend;
      rightKnee.rotation.x = rightKneeBend * gWeight + sKneeBend * skydiveBlend + pKneeBend * chuteBlend;

      leftArm.rotation.x = gLeftArmRx * gWeight + sLeftArmRx * skydiveBlend + pLeftArmRx * chuteBlend;
      leftArm.rotation.y = gLeftArmRy * gWeight;
      leftArm.rotation.z = gLeftArmRz * gWeight + sLeftArmRz * skydiveBlend + pLeftArmRz * chuteBlend;
      leftForearm.rotation.x =
        gLeftForeRx * gWeight + -0.52 * skydiveBlend + pForeRx * chuteBlend;

      rightArm.rotation.x =
        gRightArmRx * gWeight + sRightArmRx * skydiveBlend + pRightArmRx * chuteBlend;
      rightArm.rotation.y = gRightArmRy * gWeight;
      rightArm.rotation.z =
        gRightArmRz * gWeight + sRightArmRz * skydiveBlend + pRightArmRz * chuteBlend;
      rightForearm.rotation.x =
        gRightForeRx * gWeight + -0.52 * skydiveBlend + pForeRx * chuteBlend;

      torso.rotation.x = gTorsoRx * gWeight + sTorsoRx * skydiveBlend;
      torso.rotation.y = gTorsoRy * gWeight;
      torso.rotation.z = flinchImpulse * 0.25 * gWeight;

      // Head tilt & look tracking
      const idleHeadTilt = Math.sin(idleTime * 1.45) * 0.04 * (1 - runBlend);
      const idleHeadGlance = Math.sin(idleTime * 0.85) * 0.065 * (1 - runBlend) * (1 - aimBlend);
      head.rotation.x =
        -torso.rotation.x * 0.58 -
        skydiveBlend * 0.52 +
        breathWave * 0.02 * (1 - runBlend) +
        reloadBlend * 0.14 -
        flinchImpulse * 0.45;
      head.rotation.y =
        -torso.rotation.y * 0.48 + idleHeadGlance * gWeight + clamp(lookYaw, -0.35, 0.35) * 0.28;
      head.rotation.z = idleHeadTilt * gWeight;

      // Backpack & hair tail bounce
      const bounceWave = Math.sin(runPhase * 2 - 0.8);
      backpack.position.y = 0.29 + (bounceWave * 0.018 * runBlend + breathWave * 0.005) * gWeight;
      backpack.rotation.x =
        (-0.05 - bounceWave * 0.06) * runBlend * gWeight + flutter * 0.5 * skydiveBlend;

      if (effectiveLod === 'near') {
        hairGroup.position.y = Math.max(0, bounceWave) * 0.008 * runBlend * gWeight;

        if (blinkAnim > 0) {
          blinkAnim = Math.max(0, blinkAnim - dt * 7.2);
          const sy = 1 - Math.sin(blinkAnim * Math.PI) * 0.9;
          leftEye.blinkGroup.scale.y = sy;
          rightEye.blinkGroup.scale.y = sy;
        } else {
          blinkCountdown -= dt;
          if (blinkCountdown <= 0) {
            blinkAnim = 1;
            blinkCountdown = 2.8 + Math.random() * 2.0;
          }
          leftEye.blinkGroup.scale.y = 1;
          rightEye.blinkGroup.scale.y = 1;
        }

        const targetLookX = clamp(lookYaw * 0.02 + idleHeadGlance * 0.05, -0.01, 0.01);
        const targetLookY = clamp(
          skydiveBlend * -0.008 + recoilAmount * 0.006 + aimBlend * 0.003,
          -0.008,
          0.008
        );
        eyeLookX = damp(eyeLookX, targetLookX, 16, dt);
        eyeLookY = damp(eyeLookY, targetLookY, 16, dt);
        leftEye.lookGroup.position.set(eyeLookX, eyeLookY, 0);
        rightEye.lookGroup.position.set(eyeLookX, eyeLookY, 0);
      }

      return stepTriggered;
    },

    /**
     * Writes weapon muzzle world position into `out`.
     * @param {THREE.Vector3} out
     * @returns {THREE.Vector3}
     */
    getMuzzleWorldPosition(out) {
      root.updateMatrixWorld(true);
      return muzzleAnchor.getWorldPosition(out);
    },

    dispose() {
      if (!shareMaterials) {
        mats.dispose();
      }
    },
  };
}
