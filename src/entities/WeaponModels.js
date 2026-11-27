import * as THREE from 'three';
import { WEAPONS } from '../data/weapons.js';
import { prepareSmoothPart, mergeSmoothParts } from '../world/geometryUtils.js';

/**
 * Extrudes a 2D YZ profile shape along X (symmetric around x=0), smoothed and welded.
 */
function createProfileExtrude(points, width, bevelSize = 0.008, bevelSegments = 1, curveSegments = 2) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const innerDepth = Math.max(0.006, width - bevelSize * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerDepth,
    bevelEnabled: bevelSize > 0.0005,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments,
    curveSegments,
    steps: 1,
  });
  // ExtrudeGeometry extrudes along +Z from (x_shape=z_world, y_shape=y_world).
  // Center Z depth then rotateY(-PI/2) so shape X -> +Z forward, shape Y -> +Y up, depth -> X width.
  geo.translate(0, 0, -innerDepth * 0.5);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

/**
 * Extrudes a bevelled bar along Z (center at 0,0,0) using ExtrudeGeometry bevels for smooth edges at low tri count.
 */
function createBevelBarZ(width, height, length, bevel = 0.008, bevelSegments = 1) {
  const hw = Math.max(0.004, width * 0.5 - bevel);
  const hh = Math.max(0.004, height * 0.5 - bevel);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();
  const innerLen = Math.max(0.006, length - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerLen,
    bevelEnabled: bevel > 0.0005,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments: 1,
    steps: 1,
  });
  geo.translate(0, 0, -innerLen * 0.5);
  return geo;
}

/**
 * Builds smooth procedural weapon geometry oriented with barrel pointing along +Z
 * and pistol grip near origin (0, 0, 0).
 *
 * @param {'pistol' | 'shotgun' | 'rifle' | 'smg' | 'sniper'} weaponId
 * @param {'high' | 'medium' | 'low'} [detail='high']
 * @returns {{ geometry: THREE.BufferGeometry, muzzleOffset: [number, number, number] }}
 */
export function buildWeaponGeometry(weaponId, detail = 'high') {
  const isLow = detail === 'low';
  const isMid = detail === 'medium';
  const cylSegs = isLow ? 5 : isMid ? 7 : 9;
  const bevelSegs = 1;
  const parts = [];

  const DARK_METAL = 0x1e293b;
  const GUN_STEEL = 0x334155;
  const LIGHT_STEEL = 0x64748b;
  const BARREL_DARK = 0x0f172a;
  const WOOD_RICH = 0x854d27;
  const WOOD_DARK = 0x5c3419;
  const POLYMER = 0x27303f;
  const OPTIC_LENS = 0x38bdf8;
  const RED_DOT = 0xef4444;
  const BRASS_ACCENT = 0xd97706;

  // Shared cylindrical primitive along +Z (rotateX(PI/2))
  const makeCylZ = (rTop, rBot, len, segs = cylSegs) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, len, segs, 1);
    g.rotateX(Math.PI / 2);
    return g;
  };
  const makeCylY = (rTop, rBot, len, segs = cylSegs) =>
    new THREE.CylinderGeometry(rTop, rBot, len, segs, 1);

  if (weaponId === 'pistol') {
    const gripGeo = createBevelBarZ(0.036, 0.115, 0.056, 0.007, bevelSegs);
    const frameGeo = createBevelBarZ(0.044, 0.034, 0.19, 0.006, bevelSegs);
    const slideGeo = createBevelBarZ(0.046, 0.044, 0.22, 0.009, bevelSegs);
    const guardGeo = createBevelBarZ(0.018, 0.012, 0.06, 0.003, 1);
    const barrelGeo = makeCylZ(0.013, 0.013, 0.055);
    const sightGeo = createBevelBarZ(0.016, 0.015, 0.018, 0.003, 1);

    parts.push(
      prepareSmoothPart(gripGeo, { x: 0, y: -0.024, z: -0.018, rx: 0.24 }, { weld: true, colorHex: POLYMER }),
      prepareSmoothPart(frameGeo, { x: 0, y: 0.034, z: 0.07 }, { weld: true, colorHex: DARK_METAL }),
      prepareSmoothPart(slideGeo, { x: 0, y: 0.068, z: 0.075 }, { weld: true, colorHex: LIGHT_STEEL }),
      prepareSmoothPart(barrelGeo, { x: 0, y: 0.066, z: 0.205 }, { colorHex: BARREL_DARK })
    );
    if (!isLow) {
      parts.push(
        prepareSmoothPart(guardGeo, { x: 0, y: 0.005, z: 0.045 }, { weld: true, colorHex: DARK_METAL }),
        prepareSmoothPart(sightGeo, { x: 0, y: 0.095, z: 0.168 }, { weld: true, colorHex: RED_DOT }),
        prepareSmoothPart(sightGeo, { x: 0, y: 0.095, z: -0.02 }, { weld: true, colorHex: DARK_METAL })
      );
    }

    if (!isLow) {
      const magFloorGeo = createBevelBarZ(0.032, 0.016, 0.052, 0.004, 1);
      parts.push(
        prepareSmoothPart(magFloorGeo, { x: 0, y: -0.082, z: -0.032, rx: 0.24 }, { weld: true, colorHex: GUN_STEEL })
      );
      magFloorGeo.dispose();
    }

    gripGeo.dispose();
    frameGeo.dispose();
    slideGeo.dispose();
    guardGeo.dispose();
    barrelGeo.dispose();
    sightGeo.dispose();

    return {
      geometry: mergeSmoothParts(parts),
      muzzleOffset: [0, 0.066, 0.24],
    };
  }

  if (weaponId === 'smg') {
    const bodyGeo = createBevelBarZ(0.062, 0.084, 0.34, 0.011, bevelSegs);
    const gripGeo = createBevelBarZ(0.038, 0.125, 0.056, 0.008, bevelSegs);
    const shroudGeo = makeCylZ(0.028, 0.028, 0.15);
    const barrelGeo = makeCylZ(0.014, 0.015, 0.16);
    const magGeo = createProfileExtrude(
      [
        [-0.022, 0],
        [0.022, 0],
        [0.042, -0.09],
        [0.055, -0.175],
        [0.012, -0.18],
        [-0.002, -0.09],
      ],
      0.032,
      0.005,
      bevelSegs
    );
    const stockGeo = createProfileExtrude(
      [
        [0, 0.022],
        [0, -0.022],
        [-0.18, -0.045],
        [-0.19, 0.03],
      ],
      0.036,
      0.007,
      bevelSegs
    );
    const railGeo = createBevelBarZ(0.028, 0.018, 0.18, 0.004, 1);
    const opticBodyGeo = makeCylZ(0.018, 0.018, 0.065);
    const opticLensGeo = makeCylZ(0.014, 0.014, 0.072);

    parts.push(
      prepareSmoothPart(bodyGeo, { x: 0, y: 0.065, z: 0.1 }, { weld: true, colorHex: DARK_METAL }),
      prepareSmoothPart(gripGeo, { x: 0, y: -0.02, z: -0.01, rx: 0.22 }, { weld: true, colorHex: POLYMER }),
      prepareSmoothPart(shroudGeo, { x: 0, y: 0.072, z: 0.32 }, { colorHex: GUN_STEEL }),
      prepareSmoothPart(barrelGeo, { x: 0, y: 0.072, z: 0.44 }, { colorHex: BARREL_DARK }),
      prepareSmoothPart(magGeo, { x: 0, y: 0.025, z: 0.16 }, { weld: true, colorHex: GUN_STEEL }),
      prepareSmoothPart(stockGeo, { x: 0, y: 0.065, z: -0.07 }, { weld: true, colorHex: POLYMER })
    );
    if (!isLow) {
      parts.push(
        prepareSmoothPart(railGeo, { x: 0, y: 0.114, z: 0.09 }, { weld: true, colorHex: LIGHT_STEEL }),
        prepareSmoothPart(opticBodyGeo, { x: 0, y: 0.135, z: 0.09 }, { colorHex: DARK_METAL }),
        prepareSmoothPart(opticLensGeo, { x: 0, y: 0.135, z: 0.09 }, { colorHex: RED_DOT })
      );
    }

    if (!isLow) {
      const foregripGeo = makeCylY(0.016, 0.019, 0.085);
      const suppressorRingGeo = makeCylZ(0.02, 0.02, 0.05);
      parts.push(
        prepareSmoothPart(foregripGeo, { x: 0, y: -0.005, z: 0.31, rx: -0.08 }, { colorHex: POLYMER }),
        prepareSmoothPart(suppressorRingGeo, { x: 0, y: 0.072, z: 0.49 }, { colorHex: LIGHT_STEEL })
      );
      foregripGeo.dispose();
      suppressorRingGeo.dispose();
    }

    bodyGeo.dispose();
    gripGeo.dispose();
    shroudGeo.dispose();
    barrelGeo.dispose();
    magGeo.dispose();
    stockGeo.dispose();
    railGeo.dispose();
    opticBodyGeo.dispose();
    opticLensGeo.dispose();

    return {
      geometry: mergeSmoothParts(parts),
      muzzleOffset: [0, 0.072, 0.56],
    };
  }

  if (weaponId === 'shotgun') {
    const stockGeo = createProfileExtrude(
      [
        [0, 0.032],
        [0, -0.026],
        [-0.22, -0.085],
        [-0.25, -0.065],
        [-0.24, 0.032],
      ],
      0.048,
      0.009,
      bevelSegs
    );
    const receiverGeo = createBevelBarZ(0.064, 0.084, 0.27, 0.012, bevelSegs);
    const barrelGeo = makeCylZ(0.018, 0.019, 0.46);
    const underTubeGeo = makeCylZ(0.015, 0.015, 0.39);
    const pumpGeo = makeCylZ(0.028, 0.028, 0.17);
    const sightGeo = createBevelBarZ(0.016, 0.014, 0.02, 0.003, 1);

    parts.push(
      prepareSmoothPart(stockGeo, { x: 0, y: 0.045, z: -0.02 }, { weld: true, colorHex: WOOD_RICH }),
      prepareSmoothPart(receiverGeo, { x: 0, y: 0.062, z: 0.11 }, { weld: true, colorHex: DARK_METAL }),
      prepareSmoothPart(barrelGeo, { x: 0, y: 0.082, z: 0.46 }, { colorHex: GUN_STEEL }),
      prepareSmoothPart(underTubeGeo, { x: 0, y: 0.042, z: 0.41 }, { colorHex: DARK_METAL }),
      prepareSmoothPart(pumpGeo, { x: 0, y: 0.04, z: 0.38 }, { colorHex: WOOD_DARK })
    );
    if (!isLow) {
      parts.push(prepareSmoothPart(sightGeo, { x: 0, y: 0.108, z: 0.65 }, { weld: true, colorHex: BRASS_ACCENT }));
    }

    if (!isLow) {
      const clampRingGeo = createBevelBarZ(0.042, 0.066, 0.024, 0.005, 1);
      const buttPadGeo = createBevelBarZ(0.052, 0.1, 0.022, 0.005, 1);
      const shellHolderGeo = createBevelBarZ(0.016, 0.042, 0.11, 0.004, 1);
      parts.push(
        prepareSmoothPart(clampRingGeo, { x: 0, y: 0.062, z: 0.56 }, { weld: true, colorHex: LIGHT_STEEL }),
        prepareSmoothPart(buttPadGeo, { x: 0, y: 0.024, z: -0.265, rx: 0.12 }, { weld: true, colorHex: BARREL_DARK }),
        prepareSmoothPart(shellHolderGeo, { x: 0.036, y: 0.064, z: 0.1 }, { weld: true, colorHex: RED_DOT })
      );
      clampRingGeo.dispose();
      buttPadGeo.dispose();
      shellHolderGeo.dispose();
    }

    stockGeo.dispose();
    receiverGeo.dispose();
    barrelGeo.dispose();
    underTubeGeo.dispose();
    pumpGeo.dispose();
    sightGeo.dispose();

    return {
      geometry: mergeSmoothParts(parts),
      muzzleOffset: [0, 0.082, 0.72],
    };
  }

  if (weaponId === 'rifle') {
    const stockGeo = createProfileExtrude(
      [
        [0, 0.032],
        [0, -0.022],
        [-0.22, -0.055],
        [-0.24, -0.045],
        [-0.24, 0.035],
      ],
      0.044,
      0.008,
      bevelSegs
    );
    const receiverGeo = createBevelBarZ(0.062, 0.082, 0.3, 0.012, bevelSegs);
    const gripGeo = createBevelBarZ(0.036, 0.125, 0.052, 0.007, bevelSegs);
    const handguardGeo = createBevelBarZ(0.054, 0.066, 0.25, 0.011, bevelSegs);
    const gasTubeGeo = makeCylZ(0.013, 0.013, 0.22);
    const barrelGeo = makeCylZ(0.014, 0.016, 0.26);
    const muzzleBrakeGeo = makeCylZ(0.02, 0.018, 0.06);
    const magGeo = createProfileExtrude(
      [
        [-0.026, 0],
        [0.026, 0],
        [0.044, -0.1],
        [0.072, -0.185],
        [0.022, -0.195],
        [-0.004, -0.1],
      ],
      0.032,
      0.006,
      bevelSegs
    );
    const railGeo = createBevelBarZ(0.028, 0.016, 0.24, 0.004, 1);
    const frontPostGeo = createProfileExtrude(
      [
        [-0.014, 0],
        [0.014, 0],
        [0.008, 0.042],
        [-0.008, 0.042],
      ],
      0.018,
      0.003,
      1
    );
    const redDotHousingGeo = makeCylZ(0.021, 0.021, 0.068);
    const redDotLensGeo = makeCylZ(0.015, 0.015, 0.074);

    parts.push(
      prepareSmoothPart(stockGeo, { x: 0, y: 0.056, z: -0.05 }, { weld: true, colorHex: POLYMER }),
      prepareSmoothPart(receiverGeo, { x: 0, y: 0.064, z: 0.1 }, { weld: true, colorHex: GUN_STEEL }),
      prepareSmoothPart(gripGeo, { x: 0, y: -0.022, z: -0.005, rx: 0.26 }, { weld: true, colorHex: POLYMER }),
      prepareSmoothPart(handguardGeo, { x: 0, y: 0.066, z: 0.36 }, { weld: true, colorHex: DARK_METAL }),
      prepareSmoothPart(barrelGeo, { x: 0, y: 0.074, z: 0.59 }, { colorHex: BARREL_DARK }),
      prepareSmoothPart(magGeo, { x: 0, y: 0.02, z: 0.165 }, { weld: true, colorHex: BRASS_ACCENT })
    );
    if (!isLow) {
      parts.push(
        prepareSmoothPart(gasTubeGeo, { x: 0, y: 0.095, z: 0.35 }, { colorHex: LIGHT_STEEL }),
        prepareSmoothPart(muzzleBrakeGeo, { x: 0, y: 0.074, z: 0.72 }, { colorHex: LIGHT_STEEL }),
        prepareSmoothPart(railGeo, { x: 0, y: 0.112, z: 0.11 }, { weld: true, colorHex: LIGHT_STEEL }),
        prepareSmoothPart(frontPostGeo, { x: 0, y: 0.095, z: 0.49 }, { weld: true, colorHex: DARK_METAL }),
        prepareSmoothPart(redDotHousingGeo, { x: 0, y: 0.136, z: 0.11 }, { colorHex: DARK_METAL }),
        prepareSmoothPart(redDotLensGeo, { x: 0, y: 0.136, z: 0.11 }, { colorHex: OPTIC_LENS })
      );
    }

    stockGeo.dispose();
    receiverGeo.dispose();
    gripGeo.dispose();
    handguardGeo.dispose();
    gasTubeGeo.dispose();
    barrelGeo.dispose();
    muzzleBrakeGeo.dispose();
    magGeo.dispose();
    railGeo.dispose();
    frontPostGeo.dispose();
    redDotHousingGeo.dispose();
    redDotLensGeo.dispose();

    return {
      geometry: mergeSmoothParts(parts),
      muzzleOffset: [0, 0.074, 0.76],
    };
  }

  // Sniper Rifle
  const stockGeo = createProfileExtrude(
    [
      [0, 0.03],
      [0, -0.024],
      [-0.25, -0.068],
      [-0.28, -0.055],
      [-0.27, 0.036],
    ],
    0.048,
    0.009,
    bevelSegs
  );
  const receiverGeo = createBevelBarZ(0.064, 0.082, 0.36, 0.012, bevelSegs);
  const gripGeo = createBevelBarZ(0.036, 0.12, 0.052, 0.007, bevelSegs);
  const forendGeo = createBevelBarZ(0.054, 0.056, 0.28, 0.011, bevelSegs);
  const barrelGeo = makeCylZ(0.015, 0.02, 0.48);
  const brakeGeo = createBevelBarZ(0.044, 0.038, 0.068, 0.008, 1);
  const magGeo = createBevelBarZ(0.036, 0.092, 0.08, 0.007, 1);
  const scopeMountGeo = createBevelBarZ(0.026, 0.028, 0.18, 0.005, 1);
  const scopeTubeGeo = makeCylZ(0.022, 0.022, 0.28);
  const scopeBellGeo = makeCylZ(0.032, 0.022, 0.075);
  const scopeEyeGeo = makeCylZ(0.028, 0.022, 0.055);
  const lensFrontGeo = makeCylZ(0.026, 0.026, 0.012);

  parts.push(
    prepareSmoothPart(stockGeo, { x: 0, y: 0.05, z: -0.04 }, { weld: true, colorHex: WOOD_RICH }),
    prepareSmoothPart(receiverGeo, { x: 0, y: 0.064, z: 0.14 }, { weld: true, colorHex: DARK_METAL }),
    prepareSmoothPart(gripGeo, { x: 0, y: -0.02, z: -0.005, rx: 0.25 }, { weld: true, colorHex: WOOD_DARK }),
    prepareSmoothPart(forendGeo, { x: 0, y: 0.052, z: 0.38 }, { weld: true, colorHex: WOOD_RICH }),
    prepareSmoothPart(barrelGeo, { x: 0, y: 0.082, z: 0.66 }, { colorHex: GUN_STEEL }),
    prepareSmoothPart(scopeTubeGeo, { x: 0, y: 0.15, z: 0.15 }, { colorHex: DARK_METAL })
  );
  if (!isLow) {
    parts.push(
      prepareSmoothPart(brakeGeo, { x: 0, y: 0.082, z: 0.91 }, { weld: true, colorHex: BARREL_DARK }),
      prepareSmoothPart(magGeo, { x: 0, y: 0.006, z: 0.16 }, { weld: true, colorHex: POLYMER }),
      prepareSmoothPart(scopeMountGeo, { x: 0, y: 0.115, z: 0.14 }, { weld: true, colorHex: LIGHT_STEEL }),
      prepareSmoothPart(scopeBellGeo, { x: 0, y: 0.15, z: 0.31 }, { colorHex: DARK_METAL }),
      prepareSmoothPart(scopeEyeGeo, { x: 0, y: 0.15, z: -0.01 }, { colorHex: DARK_METAL }),
      prepareSmoothPart(lensFrontGeo, { x: 0, y: 0.15, z: 0.346 }, { colorHex: OPTIC_LENS })
    );
  }

  if (!isLow) {
    const bipodLegGeo = makeCylY(0.009, 0.008, 0.14);
    parts.push(
      prepareSmoothPart(bipodLegGeo, { x: -0.038, y: -0.005, z: 0.48, rx: 0.32, rz: 0.28 }, { colorHex: GUN_STEEL }),
      prepareSmoothPart(bipodLegGeo, { x: 0.038, y: -0.005, z: 0.48, rx: 0.32, rz: -0.28 }, { colorHex: GUN_STEEL })
    );
    bipodLegGeo.dispose();
  }

  stockGeo.dispose();
  receiverGeo.dispose();
  gripGeo.dispose();
  forendGeo.dispose();
  barrelGeo.dispose();
  brakeGeo.dispose();
  magGeo.dispose();
  scopeMountGeo.dispose();
  scopeTubeGeo.dispose();
  scopeBellGeo.dispose();
  scopeEyeGeo.dispose();
  lensFrontGeo.dispose();

  return {
    geometry: mergeSmoothParts(parts),
    muzzleOffset: [0, 0.082, 0.96],
  };
}

/**
 * Builds shared smooth procedural geometries for ground loot props (ammo crate, medkit, grenade).
 */
export function buildLootPropGeometries() {
  const ammoBox = createBevelBarZ(0.42, 0.28, 0.3, 0.025, 2);
  const ammoLid = createBevelBarZ(0.44, 0.06, 0.32, 0.015, 2);
  const ammoStrap = createBevelBarZ(0.11, 0.3, 0.325, 0.01, 1);

  const ammoGeo = mergeSmoothParts([
    prepareSmoothPart(ammoBox, { x: 0, y: 0.15, z: 0 }, { weld: true, colorHex: 0xffffff }),
    prepareSmoothPart(ammoLid, { x: 0, y: 0.29, z: 0 }, { weld: true, colorHex: 0xd1d5db }),
    prepareSmoothPart(ammoStrap, { x: 0, y: 0.16, z: 0 }, { weld: true, colorHex: 0xfef08a }),
  ]);

  const medBody = createBevelBarZ(0.44, 0.19, 0.34, 0.028, 2);
  const medCrossBar = createBevelBarZ(0.22, 0.04, 0.072, 0.008, 1);
  const medCrossVert = createBevelBarZ(0.072, 0.04, 0.22, 0.008, 1);
  const medHandle = createBevelBarZ(0.16, 0.045, 0.045, 0.01, 1);

  const medkitGeo = mergeSmoothParts([
    prepareSmoothPart(medBody, { x: 0, y: 0.12, z: 0 }, { weld: true, colorHex: 0xf8fafc }),
    prepareSmoothPart(medCrossBar, { x: 0, y: 0.215, z: 0 }, { weld: true, colorHex: 0xef4444 }),
    prepareSmoothPart(medCrossVert, { x: 0, y: 0.215, z: 0 }, { weld: true, colorHex: 0xef4444 }),
    prepareSmoothPart(medHandle, { x: 0, y: 0.14, z: 0.185 }, { weld: true, colorHex: 0x334155 }),
  ]);

  const grenBody = new THREE.SphereGeometry(0.145, 12, 10);
  const grenCap = new THREE.CylinderGeometry(0.052, 0.062, 0.065, 10);
  const grenLever = createBevelBarZ(0.032, 0.11, 0.035, 0.006, 1);

  const grenadeGeo = mergeSmoothParts([
    prepareSmoothPart(grenBody, { x: 0, y: 0.15, z: 0, sy: 1.2 }, { colorHex: 0x365314 }),
    prepareSmoothPart(grenCap, { x: 0, y: 0.32, z: 0 }, { colorHex: 0x94a3b8 }),
    prepareSmoothPart(grenLever, { x: 0.068, y: 0.27, z: 0, rz: -0.25 }, { weld: true, colorHex: 0xfacc15 }),
  ]);

  // Tactical Armor Vest prop (compact silhouette)
  const armorPlate = createBevelBarZ(0.38, 0.34, 0.22, 0.028, 2);
  const armorStrap = createBevelBarZ(0.08, 0.14, 0.18, 0.012, 1);
  const armorPouch = createBevelBarZ(0.24, 0.12, 0.055, 0.012, 1);
  const armorTrim = createBevelBarZ(0.28, 0.045, 0.24, 0.008, 1);

  const armorGeo = mergeSmoothParts([
    prepareSmoothPart(armorPlate, { x: 0, y: 0.21, z: 0 }, { weld: true, colorHex: 0x1e293b }),
    prepareSmoothPart(armorStrap, { x: -0.12, y: 0.42, z: 0 }, { weld: true, colorHex: 0x334155 }),
    prepareSmoothPart(armorStrap, { x: 0.12, y: 0.42, z: 0 }, { weld: true, colorHex: 0x334155 }),
    prepareSmoothPart(armorPouch, { x: 0, y: 0.15, z: 0.115 }, { weld: true, colorHex: 0x0f172a }),
    prepareSmoothPart(armorTrim, { x: 0, y: 0.28, z: 0 }, { weld: true, colorHex: 0x38bdf8 }),
  ]);

  // Gun Scope optic prop (white-tinted tube so InstancedMesh setColorAt differentiates 2x vs 4x)
  const makeLootCylZ = (rTop, rBot, len) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, len, 10, 1);
    g.rotateX(Math.PI / 2);
    return g;
  };
  const scopeBase = createBevelBarZ(0.09, 0.05, 0.22, 0.01, 1);
  const scopeTube = makeLootCylZ(0.062, 0.062, 0.34);
  const scopeBell = makeLootCylZ(0.088, 0.064, 0.1);
  const scopeEye = makeLootCylZ(0.075, 0.064, 0.08);
  const scopeLens = makeLootCylZ(0.074, 0.074, 0.018);

  const scopeGeo = mergeSmoothParts([
    prepareSmoothPart(scopeBase, { x: 0, y: 0.09, z: 0 }, { weld: true, colorHex: 0x64748b }),
    prepareSmoothPart(scopeTube, { x: 0, y: 0.18, z: 0 }, { colorHex: 0xf8fafc }),
    prepareSmoothPart(scopeBell, { x: 0, y: 0.18, z: 0.19 }, { colorHex: 0xe2e8f0 }),
    prepareSmoothPart(scopeEye, { x: 0, y: 0.18, z: -0.18 }, { colorHex: 0x94a3b8 }),
    prepareSmoothPart(scopeLens, { x: 0, y: 0.18, z: 0.24 }, { colorHex: 0xffffff }),
  ]);

  ammoBox.dispose();
  ammoLid.dispose();
  ammoStrap.dispose();
  medBody.dispose();
  medCrossBar.dispose();
  medCrossVert.dispose();
  medHandle.dispose();
  grenBody.dispose();
  grenCap.dispose();
  grenLever.dispose();
  armorPlate.dispose();
  armorStrap.dispose();
  armorPouch.dispose();
  armorTrim.dispose();
  scopeBase.dispose();
  scopeTube.dispose();
  scopeBell.dispose();
  scopeEye.dispose();
  scopeLens.dispose();

  return { ammoGeo, medkitGeo, grenadeGeo, armorGeo, scopeGeo };
}

/**
 * Returns weapon silhouette metadata for HUD or drop icons.
 */
export function getWeaponMeta(weaponId) {
  return WEAPONS[weaponId] || WEAPONS.pistol;
}
