import * as THREE from 'three';
import { getGraphicsConfig } from '../data/graphicsConfig.js';
import {
  applyHeightAO,
  applyWorldBoxUVs,
  buildColoredPart,
  mergeAndClean,
  mergeSmoothParts,
  prepareSmoothPart,
} from './geometryUtils.js';
import { getTerrainHeight } from './terrain.js';
import {
  getProceduralTexture,
  getRectAoTexture,
} from '../utils/TextureFactory.js';

/**
 * Building placement descriptors across the 6 POIs.
 * Each building registers an oriented-box collider and sits flush on the terrain.
 * Footprints (x, z, w, d, rotY) remain unchanged to preserve loot & collision parity.
 */
export const BUILDING_LAYOUT = [
  // Village (weathered stucco & concrete houses + 2-storey corner residence)
  { type: 'house', x: -12, z: 2, rotY: 0.25, w: 6.4, d: 5.4, h: 3.4, wallColor: 0xc8bfa8, roofColor: 0x8b5240, trimColor: 0x6b5640 },
  { type: 'house', x: 18, z: 2, rotY: -0.2, w: 6.0, d: 5.2, h: 3.2, wallColor: 0xb7b9b2, roofColor: 0x545f68, trimColor: 0x5d4c3e },
  { type: 'two_storey', x: 20, z: 26, rotY: -0.5, w: 6.8, d: 5.6, h: 5.8, wallColor: 0xc2b298, roofColor: 0x7c4a3a, trimColor: 0x624d39 },
  { type: 'house', x: -10, z: 26, rotY: 0.4, w: 5.8, d: 5.0, h: 3.1, wallColor: 0xaba796, roofColor: 0x586352, trimColor: 0x5f4e3d },

  // Cargo Bay (weathered galvanized steel & brick warehouses + harbor lookout tower)
  { type: 'warehouse', x: -100, z: 72, rotY: 0.15, w: 12.5, d: 8.2, h: 5.2, wallColor: 0x6e7880, roofColor: 0x565f66, trimColor: 0x4d545c },
  { type: 'warehouse', x: -75, z: 95, rotY: -0.15, w: 10.8, d: 7.4, h: 4.8, wallColor: 0x7d6b5d, roofColor: 0x5a6168, trimColor: 0x544b44 },
  { type: 'tower', x: -104, z: 96, rotY: 0.1, w: 4.0, d: 4.0, h: 8.6, wallColor: 0x767f86, roofColor: 0x535c63, trimColor: 0x4e555c },

  // Office (2-story concrete office & security post)
  { type: 'office', x: -85, z: -48, rotY: 0.2, w: 11.4, d: 7.6, h: 6.8, wallColor: 0xb0b6ba, roofColor: 0x56606a, trimColor: 0x4e5760 },
  { type: 'house', x: -64, z: -69, rotY: -0.25, w: 6.2, d: 5.2, h: 3.5, wallColor: 0xa8aeb3, roofColor: 0x5a636c, trimColor: 0x525a62 },

  // Rocky Hills (field watchtower & stone outpost cabin)
  { type: 'tower', x: 10, z: -120, rotY: 0, w: 4.2, d: 4.2, h: 9.2, wallColor: 0x8c8578, roofColor: 0x595e63, trimColor: 0x5c4d3e },
  { type: 'house', x: -6, z: -102, rotY: 0.4, w: 6.2, d: 5.0, h: 3.3, wallColor: 0xb6aa98, roofColor: 0x61676d, trimColor: 0x5f4e3c },

  // Farm (weathered red timber barn, 2-storey farmhouse & cottage)
  { type: 'warehouse', x: 92, z: -74, rotY: -0.3, w: 10.6, d: 7.6, h: 4.8, wallColor: 0x8d4c3e, roofColor: 0x5c554e, trimColor: 0x624b37 },
  { type: 'two_storey', x: 70, z: -52, rotY: 0.35, w: 6.4, d: 5.4, h: 5.6, wallColor: 0xc5b8a0, roofColor: 0x576355, trimColor: 0x644d38 },
  { type: 'house', x: 96, z: -52, rotY: -0.1, w: 5.2, d: 4.6, h: 3.0, wallColor: 0xb9ac95, roofColor: 0x7b4c3d, trimColor: 0x604c38 },

  // Forest (timber ranger cabin & forest watchtower)
  { type: 'house', x: 86, z: 30, rotY: 0.4, w: 6.0, d: 5.0, h: 3.2, wallColor: 0x876f57, roofColor: 0x525e4f, trimColor: 0x5c4735 },
  { type: 'tower', x: 106, z: 54, rotY: -0.2, w: 3.8, d: 3.8, h: 8.2, wallColor: 0x7c6650, roofColor: 0x4f5b4c, trimColor: 0x584432 },
];

/**
 * Selects appropriate procedural wall & roof texture kinds per building architecture & material style.
 */
function resolveBuildingTextures(spec) {
  let wallTexKind = 'wallPlaster';
  if (spec.wallColor === 0x876f57 || spec.wallColor === 0x7c6650 || spec.wallColor === 0x8d4c3e) {
    wallTexKind = 'woodPlanks';
  } else if (spec.wallColor === 0x6e7880 || spec.wallColor === 0x767f86) {
    wallTexKind = 'corrugatedMetal';
  } else if (
    spec.wallColor === 0xb7b9b2 ||
    spec.wallColor === 0xaba796 ||
    spec.wallColor === 0x7d6b5d ||
    spec.wallColor === 0xa8aeb3 ||
    spec.wallColor === 0x8c8578 ||
    spec.wallColor === 0xb9ac95
  ) {
    wallTexKind = 'wallBrick';
  }

  const isIndustrialRoof =
    spec.type === 'office' ||
    (spec.type === 'warehouse' && spec.wallColor !== 0x8d4c3e) ||
    spec.x === -104 ||
    spec.x === 10 ||
    spec.x === -64 ||
    spec.x === -6;

  const roofTexKind = isIndustrialRoof ? 'corrugatedMetal' : 'roofTiles';

  return { wallTexKind, roofTexKind };
}

/**
 * Builds an exact-dimension bevelled box centered at origin and merges into `parts`.
 * Uses a 4-corner rectangle with bevelSegments=1 and welded smooth normals so all
 * 12 edges and 8 corners shade smoothly at ~24 vertices per box (fast on mobile GPUs).
 */
function addBevelBoxPart(parts, sx, sy, sz, colorHex, xform = {}, bevel = 0.018, bevelSegs = 1) {
  const effBevel = Math.min(bevel, sx * 0.24, sy * 0.24, sz * 0.24);
  if (effBevel < 0.006) {
    const fallback = new THREE.BoxGeometry(sx, sy, sz);
    parts.push(prepareSmoothPart(fallback, xform, { weld: false, colorHex }));
    fallback.dispose();
    return;
  }

  const hw = Math.max(0.005, sx * 0.5 - effBevel);
  const hh = Math.max(0.005, sy * 0.5 - effBevel);
  const depth = Math.max(0.008, sz - effBevel * 2);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: effBevel,
    bevelSize: effBevel,
    bevelSegments: bevelSegs,
    curveSegments: 1,
    steps: 1,
  });
  geo.translate(0, 0, -depth * 0.5);

  parts.push(prepareSmoothPart(geo, xform, { weld: true, weldTolerance: 1e-4, colorHex }));
  geo.dispose();
}

/**
 * Builds a triangular gable wall infill prism spanning width `spanX`, height `gableH`, thickness `thickZ`.
 */
function addGableTrianglePart(parts, spanX, gableH, thickZ, colorHex, xform = {}) {
  const hw = spanX * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(0, gableH);
  shape.closePath();

  const bevel = Math.min(0.018, thickZ * 0.16);
  const depth = Math.max(0.02, thickZ - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0.005,
    bevelThickness: bevel,
    bevelSize: bevel * 0.4,
    bevelSegments: 1,
    steps: 1,
  });
  geo.translate(0, 0, -depth * 0.5);
  parts.push(prepareSmoothPart(geo, xform, { weld: true, weldTolerance: 1e-4, colorHex }));
  geo.dispose();
}

/**
 * Applies smooth wall base grime, corner edge darkening, and under-eave AO in local building coords.
 */
function applyWallGrimeAndEdgeAO(geometry, w, d, h) {
  const pos = geometry.attributes.position;
  const col = geometry.attributes.color;
  if (!pos || !col) return geometry;

  const invHalfW = 2 / Math.max(1, w);
  const invHalfD = 2 / Math.max(1, d);

  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    // Base soil/grime dampening near ground (-0.45 .. +1.05m) without crushing into black
    const baseT = Math.max(0, Math.min(1, (y + 0.45) / 1.5));
    const baseShade = 0.80 + 0.21 * (baseT * baseT * (3 - 2 * baseT));

    // Subtle under-eave overhang shadow near top
    const eaveDist = Math.max(0, h - y);
    const eaveT = Math.min(1, eaveDist / 0.65);
    const eaveShade = 0.90 + 0.10 * eaveT;

    // Corner edge darkening where X and Z both approach perimeter
    const nx = Math.min(1, Math.abs(x) * invHalfW);
    const nz = Math.min(1, Math.abs(z) * invHalfD);
    const cornerMask = Math.max(0, (nx - 0.76) / 0.24) * Math.max(0, (nz - 0.76) / 0.24);
    const cornerShade = 1.0 - cornerMask * 0.10;

    // Subtle organic plaster/brick weathering ripple
    const ripple = 1.0 + Math.sin(x * 1.9 + z * 1.7 + y * 1.3) * 0.02;

    const shade = Math.max(0.76, baseShade * eaveShade * cornerShade * ripple);
    col.setXYZ(
      i,
      Math.min(1, col.getX(i) * shade),
      Math.min(1, col.getY(i) * shade),
      Math.min(1, col.getZ(i) * shade)
    );
  }
  col.needsUpdate = true;
  return geometry;
}

/**
 * Adds a realistic dark architectural glass pane with subtle slate sky reflection gradient.
 */
function addGlassPanePart(parts, baseUnit, { x, y, z, sx, sy, sz }) {
  const geo = prepareSmoothPart(
    baseUnit,
    { x, y, z, sx, sy, sz },
    { weld: false, colorHex: 0x4b5c68 }
  );
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  const minY = y - sy * 0.5;
  const invH = sy > 1e-4 ? 1 / sy : 1;
  const topCol = new THREE.Color(0x637582);
  const botCol = new THREE.Color(0x414e58);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i += 1) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - minY) * invH));
    tmp.copy(botCol).lerp(topCol, t);
    col.setXYZ(i, tmp.r, tmp.g, tmp.b);
  }
  col.needsUpdate = true;
  parts.push(geo);
}

/**
 * High-detail bevelled framed window with recessed gradient glass, mullions, and protruding sill.
 */
function addHighFramedWindow(trimParts, baseUnit, { x, y, z, w, h, axis = 'z', frameColor, sillColor }) {
  const isZ = axis === 'z';
  const frameDepth = 0.15;
  const paneDepth = 0.17;

  // Thick bevelled outer window casing
  addBevelBoxPart(
    trimParts,
    isZ ? w + 0.22 : frameDepth,
    h + 0.22,
    isZ ? frameDepth : w + 0.22,
    frameColor,
    { x, y, z },
    0.025,
    1
  );

  // Glossy sky-gradient glass pane
  addGlassPanePart(trimParts, baseUnit, {
    x,
    y,
    z,
    sx: isZ ? w : paneDepth,
    sy: h,
    sz: isZ ? paneDepth : w,
  });

  // Vertical & horizontal mullions
  trimParts.push(
    prepareSmoothPart(
      baseUnit,
      {
        x,
        y,
        z,
        sx: isZ ? 0.07 : paneDepth + 0.02,
        sy: h,
        sz: isZ ? paneDepth + 0.02 : 0.07,
      },
      { weld: false, colorHex: frameColor }
    ),
    prepareSmoothPart(
      baseUnit,
      {
        x,
        y: y + h * 0.12,
        z,
        sx: isZ ? w : paneDepth + 0.02,
        sy: 0.06,
        sz: isZ ? paneDepth + 0.02 : w,
      },
      { weld: false, colorHex: frameColor }
    )
  );

  // Projecting bevelled stone/wood sill
  addBevelBoxPart(
    trimParts,
    isZ ? w + 0.30 : 0.28,
    0.11,
    isZ ? 0.28 : w + 0.30,
    sillColor,
    { x, y: y - h * 0.5 - 0.07, z },
    0.022,
    1
  );
}

/**
 * High-detail framed door with bevelled casing, raised door panels, metallic handle & threshold step.
 */
function addHighFramedDoor(
  trimParts,
  cyl8,
  sphere8,
  baseUnit,
  { x, z, doorW, doorH, doorColor, frameColor, stepColor, doubleGlass = false }
) {
  const dir = z >= 0 ? 1 : -1;
  const trimW = 0.12;

  // Bevelled side jambs + lintel header
  for (const side of [-1, 1]) {
    addBevelBoxPart(
      trimParts,
      trimW,
      doorH + trimW,
      0.18,
      frameColor,
      { x: x + side * (doorW * 0.5 + trimW * 0.45), y: (doorH + trimW) * 0.5, z },
      0.022,
      2
    );
  }
  addBevelBoxPart(
    trimParts,
    doorW + trimW * 2.1,
    trimW * 1.15,
    0.20,
    frameColor,
    { x, y: doorH + trimW * 0.52, z },
    0.025,
    2
  );

  if (doubleGlass) {
    // Office double glass doors with metallic stiles & vertical push-bars
    for (const side of [-1, 1]) {
      const leafX = x + side * (doorW * 0.25);
      const leafW = doorW * 0.47;
      addBevelBoxPart(
        trimParts,
        leafW,
        doorH - 0.04,
        0.10,
        doorColor,
        { x: leafX, y: doorH * 0.5, z: z + dir * 0.02 },
        0.018,
        2
      );
      addGlassPanePart(trimParts, baseUnit, {
        x: leafX,
        y: doorH * 0.55,
        z: z + dir * 0.04,
        sx: leafW * 0.68,
        sy: doorH * 0.68,
        sz: 0.09,
      });
      // Chrome vertical pull bar
      trimParts.push(
        prepareSmoothPart(
          cyl8,
          { x: x + side * 0.14, y: doorH * 0.48, z: z + dir * 0.12, sx: 0.025, sy: 0.52, sz: 0.025 },
          { colorHex: 0xe2e8f0 }
        )
      );
    }
  } else {
    // Panelled wood door leaf
    addBevelBoxPart(
      trimParts,
      doorW,
      doorH,
      0.12,
      doorColor,
      { x, y: doorH * 0.5, z: z + dir * 0.02 },
      0.02,
      2
    );

    // Upper & lower raised bevelled panel mouldings
    const panelColor = new THREE.Color(doorColor).multiplyScalar(0.82).getHex();
    addBevelBoxPart(
      trimParts,
      doorW * 0.64,
      doorH * 0.28,
      0.045,
      panelColor,
      { x, y: doorH * 0.72, z: z + dir * 0.075 },
      0.012,
      1
    );
    addBevelBoxPart(
      trimParts,
      doorW * 0.64,
      doorH * 0.30,
      0.045,
      panelColor,
      { x, y: doorH * 0.28, z: z + dir * 0.075 },
      0.012,
      1
    );

    // Weathered brass backplate + lever handle
    const handleX = x + doorW * 0.34;
    const handleY = doorH * 0.48;
    const handleZ = z + dir * 0.095;
    addBevelBoxPart(
      trimParts,
      0.06,
      0.19,
      0.025,
      0x9a753c,
      { x: handleX, y: handleY, z: handleZ },
      0.008,
      1
    );
    trimParts.push(
      prepareSmoothPart(
        sphere8,
        { x: handleX, y: handleY + 0.02, z: handleZ + dir * 0.04, sx: 0.042, sy: 0.042, sz: 0.042 },
        { colorHex: 0xb68d4c }
      ),
      prepareSmoothPart(
        cyl8,
        {
          x: handleX - 0.045,
          y: handleY + 0.02,
          z: handleZ + dir * 0.055,
          rz: Math.PI / 2,
          sx: 0.016,
          sy: 0.09,
          sz: 0.016,
        },
        { colorHex: 0xb68d4c }
      )
    );
  }

  // Ground threshold step (only on non-porch builds or as base riser)
  if (stepColor !== null) {
    addBevelBoxPart(
      trimParts,
      doorW + 0.56,
      0.16,
      0.54,
      stepColor,
      { x, y: 0.08, z: z + dir * 0.27 },
      0.025,
      2
    );
  }
}

/**
 * Adds a rounded cylindrical rooftop water tank with domed caps, reinforcing hoops, support legs, and pipe.
 */
function addRoofWaterTank(trimParts, cyl12, sphere10, cyl8, { x, y, z, scale = 1 }) {
  const tankCol = 0x6b7b86;
  const hoopCol = 0x4e5862;
  const frameCol = 0x49535c;
  const r = 0.46 * scale;
  const h = 0.92 * scale;
  const baseTankY = y + 0.42 * scale;

  // 4 steel support legs + base cross-collar
  for (const lx of [-r * 0.62, r * 0.62]) {
    for (const lz of [-r * 0.62, r * 0.62]) {
      trimParts.push(
        prepareSmoothPart(
          cyl8,
          { x: x + lx, y: y + 0.24 * scale, z: z + lz, sx: 0.045 * scale, sy: 0.48 * scale, sz: 0.045 * scale },
          { colorHex: frameCol }
        )
      );
    }
  }
  addBevelBoxPart(
    trimParts,
    r * 1.55,
    0.07 * scale,
    r * 1.55,
    frameCol,
    { x, y: y + 0.41 * scale, z },
    0.018 * scale,
    1
  );

  // Main rounded cylindrical tank + domed top & bottom caps
  const bodyCenterY = baseTankY + h * 0.5;
  trimParts.push(
    prepareSmoothPart(
      cyl12,
      { x, y: bodyCenterY, z, sx: r, sy: h, sz: r },
      { colorHex: tankCol }
    ),
    prepareSmoothPart(
      sphere10,
      { x, y: bodyCenterY + h * 0.48, z, sx: r * 0.99, sy: r * 0.48, sz: r * 0.99 },
      { colorHex: tankCol }
    ),
    prepareSmoothPart(
      sphere10,
      { x, y: bodyCenterY - h * 0.48, z, sx: r * 0.99, sy: r * 0.36, sz: r * 0.99 },
      { colorHex: hoopCol }
    ),
    // Top inspection hatch lid
    prepareSmoothPart(
      cyl8,
      { x: x + r * 0.28, y: bodyCenterY + h * 0.62, z, sx: r * 0.28, sy: 0.09 * scale, sz: r * 0.28 },
      { colorHex: hoopCol }
    ),
    // Twin reinforcing hoops
    prepareSmoothPart(
      cyl12,
      { x, y: bodyCenterY + h * 0.22, z, sx: r * 1.03, sy: 0.055 * scale, sz: r * 1.03 },
      { colorHex: hoopCol }
    ),
    prepareSmoothPart(
      cyl12,
      { x, y: bodyCenterY - h * 0.22, z, sx: r * 1.03, sy: 0.055 * scale, sz: r * 1.03 },
      { colorHex: hoopCol }
    ),
    // Vertical outlet riser pipe entering roof
    prepareSmoothPart(
      cyl8,
      { x: x - r * 0.42, y: y + 0.24 * scale, z: z + r * 0.22, sx: 0.04 * scale, sy: 0.56 * scale, sz: 0.04 * scale },
      { colorHex: 0x94a3b8 }
    )
  );
}

/**
 * Adds a curved/ribbed window or side awning with support brackets.
 */
function addCurvedAwning(roofParts, trimParts, cyl8, { x, y, z, width, depth, axis = 'z', dir = 1, awningColor, trimColor }) {
  const isZ = axis === 'z';
  const tilt = 0.28 * dir;
  const off = depth * 0.48 * dir;
  const cx = isZ ? x : x + off;
  const cz = isZ ? z + off : z;

  // Main sloped bevelled canopy slab
  addBevelBoxPart(
    roofParts,
    isZ ? width : depth,
    0.09,
    isZ ? depth : width,
    awningColor,
    {
      x: cx,
      y,
      z: cz,
      rx: isZ ? tilt : 0,
      rz: isZ ? 0 : -tilt,
    },
    0.025,
    2
  );

  // Decorative curved front valence roll & side scroll struts
  trimParts.push(
    prepareSmoothPart(
      cyl8,
      {
        x: isZ ? x : x + depth * 0.92 * dir,
        y: y - Math.sin(0.28) * depth * 0.46,
        z: isZ ? z + depth * 0.92 * dir : z,
        rx: isZ ? 0 : Math.PI / 2,
        rz: isZ ? Math.PI / 2 : 0,
        sx: 0.045,
        sy: width * 0.98,
        sz: 0.045,
      },
      { colorHex: trimColor }
    )
  );

  for (const s of [-1, 1]) {
    const sx = isZ ? x + s * (width * 0.42) : x + depth * 0.44 * dir;
    const sz = isZ ? z + depth * 0.44 * dir : z + s * (width * 0.42);
    trimParts.push(
      prepareSmoothPart(
        cyl8,
        {
          x: sx,
          y: y - 0.16,
          z: sz,
          rx: isZ ? -0.68 * dir : 0,
          rz: isZ ? 0 : 0.68 * dir,
          sx: 0.028,
          sy: depth * 0.85,
          sz: 0.028,
        },
        { colorHex: 0x4e5862 }
      )
    );
  }
}

/**
 * Adds a cantilevered bevelled balcony with under-brackets, rounded handrails, and balusters.
 */
function addBalcony(trimParts, cyl8, sphere8, { x, y, z, width, depth, slabColor, railColor }) {
  const balZ = z + depth * 0.5;
  // Bevelled slab
  addBevelBoxPart(
    trimParts,
    width,
    0.15,
    depth,
    slabColor,
    { x, y, z: balZ },
    0.03,
    2
  );

  // Under-deck angled brackets
  for (const bx of [-width * 0.36, width * 0.36]) {
    addBevelBoxPart(
      trimParts,
      0.12,
      0.24,
      depth * 0.72,
      slabColor,
      { x: x + bx, y: y - 0.16, z: z + depth * 0.36, rx: 0.22 },
      0.02,
      1
    );
  }

  const railTopY = y + 0.76;
  const frontZ = z + depth - 0.06;

  // Rounded tubular top & mid handrails
  trimParts.push(
    prepareSmoothPart(
      cyl8,
      { x, y: railTopY, z: frontZ, rz: Math.PI / 2, sx: 0.038, sy: width - 0.08, sz: 0.038 },
      { colorHex: railColor }
    ),
    prepareSmoothPart(
      cyl8,
      { x, y: y + 0.40, z: frontZ, rz: Math.PI / 2, sx: 0.022, sy: width - 0.1, sz: 0.022 },
      { colorHex: railColor }
    )
  );

  // Side handrails + corner posts with finials
  for (const side of [-1, 1]) {
    const px = x + side * (width * 0.46);
    trimParts.push(
      prepareSmoothPart(
        cyl8,
        { x: px, y: railTopY, z: balZ, rx: Math.PI / 2, sx: 0.036, sy: depth - 0.06, sz: 0.036 },
        { colorHex: railColor }
      ),
      prepareSmoothPart(
        cyl8,
        { x: px, y: y + 0.40, z: balZ, rx: Math.PI / 2, sx: 0.022, sy: depth - 0.08, sz: 0.022 },
        { colorHex: railColor }
      ),
      prepareSmoothPart(
        cyl8,
        { x: px, y: y + 0.40, z: frontZ, sx: 0.042, sy: 0.76, sz: 0.042 },
        { colorHex: railColor }
      ),
      prepareSmoothPart(
        sphere8,
        { x: px, y: railTopY + 0.04, z: frontZ, sx: 0.055, sy: 0.055, sz: 0.055 },
        { colorHex: railColor }
      )
    );
  }

  // Evenly spaced front vertical balusters
  const count = Math.max(4, Math.round(width / 0.42));
  for (let i = 1; i < count; i += 1) {
    const bx = x - width * 0.44 + (i / count) * (width * 0.88);
    trimParts.push(
      prepareSmoothPart(
        cyl8,
        { x: bx, y: y + 0.40, z: frontZ, sx: 0.022, sy: 0.70, sz: 0.022 },
        { colorHex: railColor }
      )
    );
  }
}

/**
 * Adds an overhanging pitched gable roof with ridge cap, fascia trim, rafter tails, and gable wall triangles.
 */
function addOverhangingGableRoof(
  roofParts,
  wallParts,
  trimParts,
  cyl10,
  { w, d, h, roofH, wallColor, roofColor, fasciaColor, trimColor }
) {
  const over = 0.42;
  const roofW = w + over * 2;
  const roofD = d + over * 2;
  const alongX = w >= d;
  const span = alongX ? roofD : roofW;
  const run = span * 0.5;
  const len = alongX ? roofW : roofD;
  const slopeAng = Math.atan2(roofH, run);
  const slopeLen = Math.hypot(run, roofH) + 0.12;
  const slopeThick = 0.16;

  // Crisp eaves fascia collar at wall top
  addBevelBoxPart(
    roofParts,
    w + 0.48,
    0.16,
    d + 0.48,
    fasciaColor,
    { y: h - 0.04 },
    0.018,
    1
  );

  // Two opposing sloped roof slabs
  for (const side of [-1, 1]) {
    const cx = alongX ? 0 : side * (run * 0.5);
    const cz = alongX ? side * (run * 0.5) : 0;
    addBevelBoxPart(
      roofParts,
      alongX ? len : slopeLen,
      slopeThick,
      alongX ? slopeLen : len,
      roofColor,
      {
        x: cx,
        y: h + roofH * 0.5 + 0.02,
        z: cz,
        rx: alongX ? side * slopeAng : 0,
        rz: alongX ? 0 : -side * slopeAng,
      },
      0.018,
      1
    );
  }

  // Rounded ridge cap pipe along apex
  const ridgeColor = new THREE.Color(roofColor).multiplyScalar(0.84).getHex();
  roofParts.push(
    prepareSmoothPart(
      cyl10,
      {
        x: 0,
        y: h + roofH + 0.05,
        z: 0,
        rx: alongX ? 0 : Math.PI / 2,
        rz: alongX ? Math.PI / 2 : 0,
        sx: 0.12,
        sy: len + 0.06,
        sz: 0.12,
      },
      { colorHex: ridgeColor }
    )
  );

  // Gable wall infill triangles (flush with main wall bounds)
  const gableBaseH = roofH * ((alongX ? d : w) / span);
  for (const endSide of [-1, 1]) {
    addGableTrianglePart(
      wallParts,
      alongX ? d - 0.08 : w - 0.08,
      gableBaseH,
      0.16,
      wallColor,
      {
        x: alongX ? endSide * (w * 0.5 - 0.08) : 0,
        y: h - 0.02,
        z: alongX ? 0 : endSide * (d * 0.5 - 0.08),
        ry: alongX ? Math.PI / 2 : 0,
      }
    );
  }

  // Exposed wooden rafter tails along eaves
  const tailCount = Math.max(4, Math.floor(len / 1.15));
  for (let i = 0; i <= tailCount; i += 1) {
    const t = -0.45 + (i / tailCount) * 0.90;
    const coord = t * len;
    for (const side of [-1, 1]) {
      addBevelBoxPart(
        trimParts,
        alongX ? 0.11 : 0.34,
        0.10,
        alongX ? 0.34 : 0.11,
        trimColor,
        {
          x: alongX ? coord : side * (w * 0.5 + 0.16),
          y: h - 0.09,
          z: alongX ? side * (d * 0.5 + 0.16) : coord,
        },
        0.015,
        1
      );
    }
  }
}

/**
 * Adds a stepped brick chimney with crown & terracotta pots.
 */
function addChimney(roofParts, cyl8, { x, y, z, height, brickColor, capColor }) {
  addBevelBoxPart(
    roofParts,
    0.66,
    height * 0.42,
    0.66,
    brickColor,
    { x, y: y + height * 0.21, z },
    0.03,
    2
  );
  addBevelBoxPart(
    roofParts,
    0.56,
    height * 0.58,
    0.56,
    brickColor,
    { x, y: y + height * 0.70, z },
    0.03,
    2
  );
  addBevelBoxPart(
    roofParts,
    0.72,
    0.13,
    0.72,
    capColor,
    { x, y: y + height + 0.04, z },
    0.025,
    2
  );
  for (const off of [-0.14, 0.14]) {
    roofParts.push(
      prepareSmoothPart(
        cyl8,
        { x: x + off, y: y + height + 0.20, z, sx: 0.095, sy: 0.22, sz: 0.095 },
        { colorHex: 0xa44a38 }
      )
    );
  }
}

/**
 * Adds a front wooden porch deck, low steps (clear of d*0.5 + 1.5 loot), posts, and pitched porch canopy.
 */
function addFrontPorch(roofParts, trimParts, cyl10, { w, d, doorW, trimColor, roofColor, stepColor }) {
  const porchW = Math.min(w * 0.65, Math.max(2.55, doorW + 1.45));
  const porchZ = d * 0.5;

  // Low landing & front step (ends at d*0.5 + 0.88, cleanly clear of loot at d*0.5 + 1.5)
  addBevelBoxPart(
    trimParts,
    porchW,
    0.18,
    0.56,
    trimColor,
    { x: 0, y: 0.09, z: porchZ + 0.28 },
    0.025,
    2
  );
  addBevelBoxPart(
    trimParts,
    porchW * 0.82,
    0.09,
    0.34,
    stepColor,
    { x: 0, y: 0.045, z: porchZ + 0.71 },
    0.02,
    2
  );

  // Flanked cylindrical wooden porch posts + stone plinth collars
  const postX = porchW * 0.43;
  const postZ = porchZ + 0.72;
  for (const side of [-1, 1]) {
    addBevelBoxPart(
      trimParts,
      0.22,
      0.26,
      0.22,
      stepColor,
      { x: side * postX, y: 0.22, z: postZ },
      0.02,
      1
    );
    trimParts.push(
      prepareSmoothPart(
        cyl10,
        { x: side * postX, y: 1.38, z: postZ, sx: 0.068, sy: 2.15, sz: 0.068 },
        { colorHex: trimColor }
      )
    );
  }

  // Porch header beam & sloped shingled overhang
  addBevelBoxPart(
    trimParts,
    porchW + 0.14,
    0.12,
    0.14,
    trimColor,
    { x: 0, y: 2.42, z: postZ },
    0.02,
    1
  );
  addBevelBoxPart(
    roofParts,
    porchW + 0.34,
    0.12,
    0.98,
    roofColor,
    { x: 0, y: 2.54, z: porchZ + 0.44, rx: 0.22 },
    0.03,
    2
  );
}

/**
 * Generates High-quality smooth bevelled & detailed architecture geometries for a single building.
 */
function createHighBuildingGeometries(spec) {
  const wallParts = [];
  const roofParts = [];
  const trimParts = [];

  const baseUnit = new THREE.BoxGeometry(1, 1, 1);
  const cyl8 = new THREE.CylinderGeometry(1, 1, 1, 8);
  const cyl10 = new THREE.CylinderGeometry(1, 1, 1, 10);
  const cyl12 = new THREE.CylinderGeometry(1, 1, 1, 12);
  const sphere8 = new THREE.SphereGeometry(1, 8, 6);
  const sphere10 = new THREE.SphereGeometry(1, 10, 8);

  const { type, w, d, h, wallColor, roofColor, trimColor } = spec;
  const foundationDrop = 0.45;
  const plinthH = 0.38 + foundationDrop;
  const wallH = h + foundationDrop;
  const wallCenterY = (h - foundationDrop) * 0.5;

  const plinthColor = type === 'warehouse' || type === 'office' ? 0x787f86 : 0x8b8378;
  const doorColor = trimColor || 0x624d39;
  const frameColor = 0x4d565e;
  const sillColor = 0x9aa0a6;
  const fasciaColor = 0xc4c6c0;
  const brickColor = 0x8c4e41;

  // Stone/concrete base foundation plinth + crisp architectural main body
  addBevelBoxPart(
    wallParts,
    w + 0.20,
    plinthH,
    d + 0.20,
    plinthColor,
    { y: (0.38 - foundationDrop) * 0.5 },
    0.022,
    1
  );
  addBevelBoxPart(
    wallParts,
    w,
    wallH,
    d,
    wallColor,
    { y: wallCenterY },
    0.024,
    1
  );

  if (type === 'house' || type === 'two_storey') {
    const isTwoStorey = type === 'two_storey';
    const roofH = isTwoStorey ? 1.92 : 1.72;

    addOverhangingGableRoof(roofParts, wallParts, trimParts, cyl10, {
      w,
      d,
      h,
      roofH,
      wallColor,
      roofColor,
      fasciaColor,
      trimColor: doorColor,
    });

    addChimney(roofParts, cyl8, {
      x: -w * 0.26,
      y: h + roofH * 0.36,
      z: -d * 0.18,
      height: roofH * 0.92,
      brickColor,
      capColor: frameColor,
    });

    addHighFramedDoor(trimParts, cyl8, sphere8, baseUnit, {
      x: 0,
      z: d * 0.5 + 0.04,
      doorW: 1.12,
      doorH: 2.12,
      doorColor,
      frameColor,
      stepColor: null,
    });

    addFrontPorch(roofParts, trimParts, cyl10, {
      w,
      d,
      doorW: 1.12,
      trimColor: doorColor,
      roofColor,
      stepColor: plinthColor,
    });

    // Ground floor front, side, and rear framed windows
    for (const side of [-1, 1]) {
      addHighFramedWindow(trimParts, baseUnit, {
        x: side * (w * 0.31),
        y: 1.75,
        z: d * 0.5 + 0.04,
        w: 0.96,
        h: 0.86,
        axis: 'z',
        frameColor: doorColor,
        sillColor,
      });
      addHighFramedWindow(trimParts, baseUnit, {
        x: side * (w * 0.5 + 0.04),
        y: 1.75,
        z: 0,
        w: 1.15,
        h: 0.86,
        axis: 'x',
        frameColor: doorColor,
        sillColor,
      });
    }

    addHighFramedWindow(trimParts, baseUnit, {
      x: 0,
      y: 1.75,
      z: -(d * 0.5 + 0.04),
      w: 1.35,
      h: 0.86,
      axis: 'z',
      frameColor: doorColor,
      sillColor,
    });

    // Curved window awning on back window for house; side awnings on two_storey
    addCurvedAwning(roofParts, trimParts, cyl8, {
      x: 0,
      y: 2.34,
      z: -(d * 0.5),
      width: 1.72,
      depth: 0.56,
      axis: 'z',
      dir: -1,
      awningColor: roofColor,
      trimColor: fasciaColor,
    });

    if (isTwoStorey) {
      // Bevelled mid-storey horizontal cornice band
      addBevelBoxPart(
        wallParts,
        w + 0.24,
        0.18,
        d + 0.24,
        fasciaColor,
        { y: 2.95 },
        0.04,
        2
      );

      for (const side of [-1, 1]) {
        addHighFramedWindow(trimParts, baseUnit, {
          x: side * (w * 0.28),
          y: 4.35,
          z: d * 0.5 + 0.04,
          w: 1.05,
          h: 0.95,
          axis: 'z',
          frameColor: doorColor,
          sillColor,
        });
        addHighFramedWindow(trimParts, baseUnit, {
          x: side * (w * 0.28),
          y: 4.35,
          z: -(d * 0.5 + 0.04),
          w: 1.05,
          h: 0.95,
          axis: 'z',
          frameColor: doorColor,
          sillColor,
        });
        addHighFramedWindow(trimParts, baseUnit, {
          x: side * (w * 0.5 + 0.04),
          y: 4.35,
          z: 0,
          w: 1.25,
          h: 0.95,
          axis: 'x',
          frameColor: doorColor,
          sillColor,
        });
        addCurvedAwning(roofParts, trimParts, cyl8, {
          x: side * (w * 0.5),
          y: 2.34,
          z: 0,
          width: 1.56,
          depth: 0.54,
          axis: 'x',
          dir: side,
          awningColor: roofColor,
          trimColor: fasciaColor,
        });
      }

      addBalcony(trimParts, cyl8, sphere8, {
        x: 0,
        y: 3.02,
        z: d * 0.5,
        width: 2.8,
        depth: 0.92,
        slabColor: doorColor,
        railColor: frameColor,
      });

      // Side-roof platform + rounded water tank
      addBevelBoxPart(
        roofParts,
        1.35,
        0.14,
        1.35,
        frameColor,
        { x: w * 0.28, y: h + 0.62, z: d * 0.24 },
        0.025,
        1
      );
      addRoofWaterTank(trimParts, cyl12, sphere10, cyl8, {
        x: w * 0.28,
        y: h + 0.69,
        z: d * 0.24,
        scale: 0.85,
      });
    }
  } else if (type === 'warehouse') {
    const roofH = 1.68;

    addOverhangingGableRoof(roofParts, wallParts, trimParts, cyl10, {
      w,
      d,
      h,
      roofH,
      wallColor,
      roofColor,
      fasciaColor: frameColor,
      trimColor: frameColor,
    });

    // Cylindrical rooftop turbine ventilator + rounded water tank on roof platform
    roofParts.push(
      prepareSmoothPart(
        cyl10,
        { x: w * 0.18, y: h + roofH * 0.72, z: 0, sx: 0.45, sy: 0.36, sz: 0.45 },
        { colorHex: 0x94a3b8 }
      ),
      prepareSmoothPart(
        sphere10,
        { x: w * 0.18, y: h + roofH * 0.92, z: 0, sx: 0.48, sy: 0.28, sz: 0.48 },
        { colorHex: 0xcbd5e1 }
      )
    );
    addBevelBoxPart(
      roofParts,
      1.5,
      0.16,
      1.5,
      frameColor,
      { x: -w * 0.24, y: h + roofH * 0.38, z: d * 0.22 },
      0.03,
      1
    );
    addRoofWaterTank(trimParts, cyl12, sphere10, cyl8, {
      x: -w * 0.24,
      y: h + roofH * 0.46,
      z: d * 0.22,
      scale: 0.96,
    });

    // Front & rear roll-up cargo doors with bevelled frames + corrugated ribs
    for (const zDir of [-1, 1]) {
      const dz = zDir * (d * 0.5 + 0.05);
      addBevelBoxPart(
        trimParts,
        3.78,
        3.32,
        0.18,
        frameColor,
        { x: 0, y: 1.66, z: dz },
        0.03,
        2
      );
      addBevelBoxPart(
        trimParts,
        3.32,
        3.04,
        0.14,
        0x636e78,
        { x: 0, y: 1.54, z: dz + zDir * 0.03 },
        0.016,
        1
      );
      for (const ribY of [0.75, 1.25, 1.75, 2.25, 2.75]) {
        trimParts.push(
          prepareSmoothPart(
            cyl8,
            { x: 0, y: ribY, z: dz + zDir * 0.08, rz: Math.PI / 2, sx: 0.036, sy: 3.24, sz: 0.036 },
            { colorHex: 0x4f5862 }
          )
        );
      }
    }

    // Framed clerestory windows + side loading awnings
    for (const xSide of [-1, 1]) {
      for (const zOff of [-d * 0.28, 0, d * 0.28]) {
        addHighFramedWindow(trimParts, baseUnit, {
          x: xSide * (w * 0.5 + 0.04),
          y: h - 0.95,
          z: zOff,
          w: 1.3,
          h: 0.68,
          axis: 'x',
          frameColor,
          sillColor,
        });
      }
      addCurvedAwning(roofParts, trimParts, cyl8, {
        x: xSide * (w * 0.5),
        y: h - 1.55,
        z: 0,
        width: d * 0.42,
        depth: 0.72,
        axis: 'x',
        dir: xSide,
        awningColor: roofColor,
        trimColor: frameColor,
      });
    }
  } else if (type === 'office') {
    // Bevelled parapet cornice, roof cap, HVAC louver housing & rooftop water tank
    addBevelBoxPart(
      roofParts,
      w + 0.48,
      0.20,
      d + 0.48,
      fasciaColor,
      { y: h - 0.04 },
      0.04,
      2
    );
    addBevelBoxPart(
      roofParts,
      w + 0.36,
      0.44,
      d + 0.36,
      roofColor,
      { y: h + 0.24 },
      0.06,
      2
    );
    addBevelBoxPart(
      roofParts,
      2.3,
      0.72,
      1.9,
      0x94a3b8,
      { x: w * 0.22, y: h + 0.80, z: -d * 0.15 },
      0.05,
      2
    );
    roofParts.push(
      prepareSmoothPart(
        cyl10,
        { x: w * 0.22, y: h + 1.20, z: -d * 0.15, sx: 0.48, sy: 0.12, sz: 0.48 },
        { colorHex: 0x475569 }
      )
    );
    addRoofWaterTank(trimParts, cyl12, sphere10, cyl8, {
      x: -w * 0.26,
      y: h + 0.44,
      z: -d * 0.16,
      scale: 1.05,
    });

    // Mid-floor bevelled architectural band
    addBevelBoxPart(
      wallParts,
      w + 0.24,
      0.20,
      d + 0.24,
      0x94a3b8,
      { y: 3.4 },
      0.04,
      2
    );

    // Wide stone entrance steps + modern portico columns + canopy
    addBevelBoxPart(
      trimParts,
      3.3,
      0.18,
      0.56,
      plinthColor,
      { x: 0, y: 0.09, z: d * 0.5 + 0.28 },
      0.025,
      2
    );
    addBevelBoxPart(
      trimParts,
      2.9,
      0.09,
      0.32,
      plinthColor,
      { x: 0, y: 0.045, z: d * 0.5 + 0.72 },
      0.02,
      2
    );
    for (const side of [-1, 1]) {
      trimParts.push(
        prepareSmoothPart(
          cyl10,
          { x: side * 1.42, y: 1.48, z: d * 0.5 + 0.82, sx: 0.11, sy: 2.55, sz: 0.11 },
          { colorHex: fasciaColor }
        )
      );
    }
    addBevelBoxPart(
      roofParts,
      3.5,
      0.24,
      1.18,
      roofColor,
      { x: 0, y: 2.78, z: d * 0.5 + 0.56 },
      0.045,
      2
    );

    addHighFramedDoor(trimParts, cyl8, sphere8, baseUnit, {
      x: 0,
      z: d * 0.5 + 0.05,
      doorW: 2.15,
      doorH: 2.5,
      doorColor: 0x515d68,
      frameColor: 0x4a545e,
      stepColor: null,
      doubleGlass: true,
    });

    // Upper floor cantilevered balcony above portico
    addBalcony(trimParts, cyl8, sphere8, {
      x: 0,
      y: 3.50,
      z: d * 0.5,
      width: 3.4,
      depth: 0.96,
      slabColor: 0x8e959c,
      railColor: 0x4c5660,
    });

    for (const floorY of [2.05, 4.85]) {
      for (const xOff of [-w * 0.34, -w * 0.14, w * 0.14, w * 0.34]) {
        if (floorY < 3 && Math.abs(xOff) < w * 0.22) continue;
        addHighFramedWindow(trimParts, baseUnit, {
          x: xOff,
          y: floorY,
          z: d * 0.5 + 0.04,
          w: 1.28,
          h: 1.12,
          axis: 'z',
          frameColor,
          sillColor,
        });
        addHighFramedWindow(trimParts, baseUnit, {
          x: xOff,
          y: floorY,
          z: -(d * 0.5 + 0.04),
          w: 1.28,
          h: 1.12,
          axis: 'z',
          frameColor,
          sillColor,
        });
      }
      for (const xSide of [-1, 1]) {
        for (const zOff of [-d * 0.25, d * 0.25]) {
          addHighFramedWindow(trimParts, baseUnit, {
            x: xSide * (w * 0.5 + 0.04),
            y: floorY,
            z: zOff,
            w: 1.5,
            h: 1.12,
            axis: 'x',
            frameColor,
            sillColor,
          });
        }
      }
    }
  } else if (type === 'tower') {
    // Upper lookout deck slab + diagonal timber/steel support braces
    addBevelBoxPart(
      roofParts,
      w + 1.05,
      0.34,
      d + 1.05,
      roofColor,
      { y: h - 1.15 },
      0.045,
      2
    );
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        trimParts.push(
          prepareSmoothPart(
            cyl8,
            {
              x: sx * (w * 0.48),
              y: h - 1.55,
              z: sz * (d * 0.48),
              rx: sz * 0.55,
              rz: -sx * 0.55,
              sx: 0.07,
              sy: 0.88,
              sz: 0.07,
            },
            { colorHex: frameColor }
          )
        );
      }
    }

    // Overhanging 4-slope pyramidal hip roof (built from 4 pitched bevelled roof panels + spire finial)
    const roofH = 1.92;
    const spanW = w + 1.18;
    const spanD = d + 1.18;
    addBevelBoxPart(
      roofParts,
      w + 0.96,
      0.16,
      d + 0.96,
      fasciaColor,
      { y: h + 0.04 },
      0.035,
      2
    );
    // Smooth stepped pyramidal hip layers for crisp clean silhouette without blocky 4-sided cone seam
    const tiers = 4;
    for (let t = 0; t < tiers; t += 1) {
      const f = t / tiers;
      const tierScale = 1 - f * 0.82;
      const tierH = roofH / tiers + 0.08;
      addBevelBoxPart(
        roofParts,
        spanW * tierScale,
        tierH,
        spanD * tierScale,
        roofColor,
        { y: h + 0.14 + (t + 0.5) * (roofH / tiers) },
        0.06,
        2
      );
    }
    // Spire cap & finial orb
    roofParts.push(
      prepareSmoothPart(
        cyl10,
        { x: 0, y: h + roofH + 0.22, z: 0, sx: 0.09, sy: 0.42, sz: 0.09 },
        { colorHex: frameColor }
      ),
      prepareSmoothPart(
        sphere8,
        { x: 0, y: h + roofH + 0.46, z: 0, sx: 0.12, sy: 0.12, sz: 0.12 },
        { colorHex: 0x94a3b8 }
      )
    );

    // Lookout deck rounded safety railings + corner posts
    const railY = h - 0.55;
    const rOffX = w * 0.5 + 0.44;
    const rOffZ = d * 0.5 + 0.44;
    for (const dir of [-1, 1]) {
      trimParts.push(
        prepareSmoothPart(
          cyl8,
          { x: 0, y: railY, z: dir * rOffZ, rz: Math.PI / 2, sx: 0.04, sy: w + 0.88, sz: 0.04 },
          { colorHex: frameColor }
        ),
        prepareSmoothPart(
          cyl8,
          { x: dir * rOffX, y: railY, z: 0, rx: Math.PI / 2, sx: 0.04, sy: d + 0.88, sz: 0.04 },
          { colorHex: frameColor }
        )
      );
      for (const s2 of [-1, 1]) {
        trimParts.push(
          prepareSmoothPart(
            cyl8,
            { x: dir * rOffX, y: h - 0.78, z: s2 * rOffZ, sx: 0.048, sy: 0.56, sz: 0.048 },
            { colorHex: frameColor }
          )
        );
      }
    }

    // Elevated bracketed side water tank on watchtower
    addBevelBoxPart(
      trimParts,
      1.15,
      0.12,
      1.15,
      frameColor,
      { x: -(w * 0.5 + 0.56), y: h * 0.58, z: 0 },
      0.025,
      1
    );
    addRoofWaterTank(trimParts, cyl12, sphere10, cyl8, {
      x: -(w * 0.5 + 0.56),
      y: h * 0.58 + 0.06,
      z: 0,
      scale: 0.72,
    });

    addHighFramedDoor(trimParts, cyl8, sphere8, baseUnit, {
      x: 0,
      z: d * 0.5 + 0.04,
      doorW: 1.1,
      doorH: 2.08,
      doorColor,
      frameColor,
      stepColor: plinthColor,
    });

    const winY = h - 0.42;
    for (const dir of [-1, 1]) {
      addHighFramedWindow(trimParts, baseUnit, {
        x: 0,
        y: winY,
        z: dir * (d * 0.5 + 0.04),
        w: w * 0.58,
        h: 0.74,
        axis: 'z',
        frameColor,
        sillColor,
      });
      addHighFramedWindow(trimParts, baseUnit, {
        x: dir * (w * 0.5 + 0.04),
        y: winY,
        z: 0,
        w: d * 0.58,
        h: 0.74,
        axis: 'x',
        frameColor,
        sillColor,
      });
    }
  }

  baseUnit.dispose();
  cyl8.dispose();
  cyl10.dispose();
  cyl12.dispose();
  sphere8.dispose();
  sphere10.dispose();

  const walls = mergeSmoothParts(wallParts);
  const roofs = mergeSmoothParts(roofParts);
  const trim = mergeSmoothParts(trimParts);

  applyWallGrimeAndEdgeAO(walls, w, d, h);
  applyHeightAO(trim, 0, 1.4, 0.82, 1.02);

  return { walls, roofs, trim };
}

/**
 * Low-quality helper: framed window from simple boxes.
 */
function addLowFramedWindow(trimParts, baseUnit, { x, y, z, w, h, axis = 'z', frameColor, glassColor, sillColor }) {
  const isZ = axis === 'z';
  const frameDepth = 0.14;
  const paneDepth = 0.16;

  trimParts.push(
    buildColoredPart(baseUnit, frameColor, {
      x,
      y,
      z,
      sx: isZ ? w + 0.18 : frameDepth,
      sy: h + 0.18,
      sz: isZ ? frameDepth : w + 0.18,
    }),
    buildColoredPart(baseUnit, glassColor, {
      x,
      y,
      z,
      sx: isZ ? w : paneDepth,
      sy: h,
      sz: isZ ? paneDepth : w,
    }),
    buildColoredPart(baseUnit, frameColor, {
      x,
      y,
      z,
      sx: isZ ? 0.08 : paneDepth + 0.02,
      sy: h,
      sz: isZ ? paneDepth + 0.02 : 0.08,
    }),
    buildColoredPart(baseUnit, sillColor, {
      x,
      y: y - h * 0.5 - 0.09,
      z,
      sx: isZ ? w + 0.26 : 0.24,
      sy: 0.11,
      sz: isZ ? 0.24 : w + 0.26,
    })
  );
}

/**
 * Low-quality helper: framed door from simple boxes.
 */
function addLowFramedDoor(trimParts, baseUnit, { x, z, doorW, doorH, doorColor, frameColor, stepColor }) {
  trimParts.push(
    buildColoredPart(baseUnit, frameColor, {
      x,
      y: doorH * 0.5 + 0.04,
      z,
      sx: doorW + 0.24,
      sy: doorH + 0.12,
      sz: 0.14,
    }),
    buildColoredPart(baseUnit, doorColor, {
      x,
      y: doorH * 0.5,
      z: z + (z >= 0 ? 0.02 : -0.02),
      sx: doorW,
      sy: doorH,
      sz: 0.14,
    }),
    buildColoredPart(baseUnit, 0xb68d4c, {
      x: x + doorW * 0.34,
      y: doorH * 0.48,
      z: z + (z >= 0 ? 0.1 : -0.1),
      sx: 0.09,
      sy: 0.18,
      sz: 0.06,
    }),
    buildColoredPart(baseUnit, stepColor, {
      x,
      y: 0.08,
      z: z + (z >= 0 ? 0.24 : -0.24),
      sx: doorW + 0.45,
      sy: 0.16,
      sz: 0.48,
    })
  );
}

/**
 * Generates simpler Low-preset building geometries with realistic weathered palette.
 */
function createLowBuildingGeometries(spec) {
  const wallParts = [];
  const roofParts = [];
  const trimParts = [];

  const baseUnit = new THREE.BoxGeometry(1, 1, 1);
  const cone4 = new THREE.ConeGeometry(0.75, 1, 4);

  const { type, w, d, h, wallColor, roofColor, trimColor } = spec;
  const foundationDrop = 0.45;
  const plinthH = 0.34 + foundationDrop;
  const wallH = h + foundationDrop;
  const wallCenterY = (h - foundationDrop) * 0.5;

  const plinthColor = type === 'warehouse' || type === 'office' ? 0x787f86 : 0x8b8378;
  const doorColor = trimColor || 0x624d39;
  const frameColor = 0x4d565e;
  const sillColor = 0x9aa0a6;
  const windowColor = 0x4b5c68;
  const fasciaColor = 0xc4c6c0;
  const brickColor = 0x8c4e41;

  wallParts.push(
    buildColoredPart(baseUnit, plinthColor, {
      y: (0.34 - foundationDrop) * 0.5,
      sx: w + 0.18,
      sy: plinthH,
      sz: d + 0.18,
    }),
    buildColoredPart(baseUnit, wallColor, {
      y: wallCenterY,
      sx: w,
      sy: wallH,
      sz: d,
    })
  );

  if (type === 'house' || type === 'two_storey') {
    const isTwoStorey = type === 'two_storey';
    const roofH = isTwoStorey ? 1.95 : 1.75;

    roofParts.push(
      buildColoredPart(baseUnit, fasciaColor, {
        y: h - 0.08,
        sx: w + 0.42,
        sy: 0.16,
        sz: d + 0.42,
      }),
      buildColoredPart(cone4, roofColor, {
        y: h + roofH * 0.5 - 0.02,
        ry: Math.PI / 4,
        sx: (w + 0.72) * 0.96,
        sy: roofH,
        sz: (d + 0.72) * 0.96,
      }),
      buildColoredPart(baseUnit, brickColor, {
        x: -w * 0.26,
        y: h + roofH * 0.55,
        z: -d * 0.18,
        sx: 0.56,
        sy: roofH * 0.85,
        sz: 0.56,
      }),
      buildColoredPart(baseUnit, frameColor, {
        x: -w * 0.26,
        y: h + roofH * 0.98,
        z: -d * 0.18,
        sx: 0.68,
        sy: 0.14,
        sz: 0.68,
      })
    );

    addLowFramedDoor(trimParts, baseUnit, {
      x: 0,
      z: d * 0.5 + 0.04,
      doorW: 1.12,
      doorH: 2.12,
      doorColor,
      frameColor,
      stepColor: plinthColor,
    });

    roofParts.push(
      buildColoredPart(baseUnit, roofColor, {
        x: 0,
        y: 2.48,
        z: d * 0.5 + 0.42,
        rx: 0.18,
        sx: 2.1,
        sy: 0.12,
        sz: 0.88,
      })
    );

    for (const side of [-1, 1]) {
      addLowFramedWindow(trimParts, baseUnit, {
        x: side * (w * 0.31),
        y: 1.75,
        z: d * 0.5 + 0.04,
        w: 0.96,
        h: 0.86,
        axis: 'z',
        frameColor: doorColor,
        glassColor: windowColor,
        sillColor,
      });
      addLowFramedWindow(trimParts, baseUnit, {
        x: side * (w * 0.5 + 0.04),
        y: 1.75,
        z: 0,
        w: 1.15,
        h: 0.86,
        axis: 'x',
        frameColor: doorColor,
        glassColor: windowColor,
        sillColor,
      });
    }

    addLowFramedWindow(trimParts, baseUnit, {
      x: 0,
      y: 1.75,
      z: -(d * 0.5 + 0.04),
      w: 1.35,
      h: 0.86,
      axis: 'z',
      frameColor: doorColor,
      glassColor: windowColor,
      sillColor,
    });

    if (isTwoStorey) {
      wallParts.push(
        buildColoredPart(baseUnit, fasciaColor, {
          y: 2.95,
          sx: w + 0.22,
          sy: 0.16,
          sz: d + 0.22,
        })
      );

      for (const side of [-1, 1]) {
        addLowFramedWindow(trimParts, baseUnit, {
          x: side * (w * 0.28),
          y: 4.35,
          z: d * 0.5 + 0.04,
          w: 1.05,
          h: 0.95,
          axis: 'z',
          frameColor: doorColor,
          glassColor: windowColor,
          sillColor,
        });
        addLowFramedWindow(trimParts, baseUnit, {
          x: side * (w * 0.28),
          y: 4.35,
          z: -(d * 0.5 + 0.04),
          w: 1.05,
          h: 0.95,
          axis: 'z',
          frameColor: doorColor,
          glassColor: windowColor,
          sillColor,
        });
        addLowFramedWindow(trimParts, baseUnit, {
          x: side * (w * 0.5 + 0.04),
          y: 4.35,
          z: 0,
          w: 1.25,
          h: 0.95,
          axis: 'x',
          frameColor: doorColor,
          glassColor: windowColor,
          sillColor,
        });
      }

      const balW = 2.6;
      const balD = 0.85;
      const balZ = d * 0.5 + balD * 0.5;
      trimParts.push(
        buildColoredPart(baseUnit, doorColor, {
          x: 0,
          y: 3.02,
          z: balZ,
          sx: balW,
          sy: 0.14,
          sz: balD,
        }),
        buildColoredPart(baseUnit, frameColor, {
          x: 0,
          y: 3.72,
          z: d * 0.5 + balD - 0.06,
          sx: balW,
          sy: 0.09,
          sz: 0.09,
        })
      );
      for (const rx of [-balW * 0.46, 0, balW * 0.46]) {
        trimParts.push(
          buildColoredPart(baseUnit, frameColor, {
            x: rx,
            y: 3.38,
            z: d * 0.5 + balD - 0.06,
            sx: 0.09,
            sy: 0.68,
            sz: 0.09,
          })
        );
      }
      for (const rx of [-balW * 0.46, balW * 0.46]) {
        trimParts.push(
          buildColoredPart(baseUnit, frameColor, {
            x: rx,
            y: 3.72,
            z: balZ,
            sx: 0.09,
            sy: 0.09,
            sz: balD,
          })
        );
      }
    }
  } else if (type === 'warehouse') {
    const roofH = 1.65;
    roofParts.push(
      buildColoredPart(baseUnit, frameColor, {
        y: h - 0.06,
        sx: w + 0.48,
        sy: 0.18,
        sz: d + 0.48,
      }),
      buildColoredPart(cone4, roofColor, {
        y: h + roofH * 0.5 - 0.02,
        ry: Math.PI / 4,
        sx: w + 0.65,
        sy: roofH,
        sz: d + 0.65,
      }),
      buildColoredPart(baseUnit, 0x94a3b8, {
        x: w * 0.15,
        y: h + roofH * 0.68,
        z: 0,
        sx: 1.4,
        sy: 0.45,
        sz: 1.4,
      })
    );

    for (const zDir of [-1, 1]) {
      const dz = zDir * (d * 0.5 + 0.05);
      trimParts.push(
        buildColoredPart(baseUnit, frameColor, {
          x: 0,
          y: 1.65,
          z: dz,
          sx: 3.7,
          sy: 3.25,
          sz: 0.14,
        }),
        buildColoredPart(baseUnit, 0x636e78, {
          x: 0,
          y: 1.55,
          z: dz + zDir * 0.03,
          sx: 3.3,
          sy: 3.0,
          sz: 0.12,
        })
      );
      for (const ribY of [0.85, 1.6, 2.35]) {
        trimParts.push(
          buildColoredPart(baseUnit, 0x4f5862, {
            x: 0,
            y: ribY,
            z: dz + zDir * 0.07,
            sx: 3.25,
            sy: 0.08,
            sz: 0.08,
          })
        );
      }
    }

    for (const xSide of [-1, 1]) {
      for (const zOff of [-d * 0.28, 0, d * 0.28]) {
        addLowFramedWindow(trimParts, baseUnit, {
          x: xSide * (w * 0.5 + 0.04),
          y: h - 0.95,
          z: zOff,
          w: 1.3,
          h: 0.68,
          axis: 'x',
          frameColor,
          glassColor: windowColor,
          sillColor,
        });
      }
    }
  } else if (type === 'office') {
    roofParts.push(
      buildColoredPart(baseUnit, fasciaColor, {
        y: h - 0.06,
        sx: w + 0.42,
        sy: 0.18,
        sz: d + 0.42,
      }),
      buildColoredPart(baseUnit, roofColor, {
        y: h + 0.24,
        sx: w + 0.36,
        sy: 0.46,
        sz: d + 0.36,
      }),
      buildColoredPart(baseUnit, 0x94a3b8, {
        x: w * 0.2,
        y: h + 0.8,
        z: -d * 0.15,
        sx: 2.3,
        sy: 0.72,
        sz: 1.9,
      }),
      buildColoredPart(baseUnit, roofColor, {
        x: 0,
        y: 2.75,
        z: d * 0.5 + 0.62,
        sx: 3.2,
        sy: 0.24,
        sz: 1.25,
      })
    );

    wallParts.push(
      buildColoredPart(baseUnit, 0x94a3b8, {
        y: 3.4,
        sx: w + 0.2,
        sy: 0.18,
        sz: d + 0.2,
      })
    );

    addLowFramedDoor(trimParts, baseUnit, {
      x: 0,
      z: d * 0.5 + 0.05,
      doorW: 2.1,
      doorH: 2.5,
      doorColor: 0x515d68,
      frameColor: 0x4a545e,
      stepColor: plinthColor,
    });

    for (const floorY of [2.05, 4.85]) {
      for (const xOff of [-w * 0.34, -w * 0.14, w * 0.14, w * 0.34]) {
        if (floorY < 3 && Math.abs(xOff) < w * 0.22) continue;
        addLowFramedWindow(trimParts, baseUnit, {
          x: xOff,
          y: floorY,
          z: d * 0.5 + 0.04,
          w: 1.28,
          h: 1.12,
          axis: 'z',
          frameColor,
          glassColor: windowColor,
          sillColor,
        });
        addLowFramedWindow(trimParts, baseUnit, {
          x: xOff,
          y: floorY,
          z: -(d * 0.5 + 0.04),
          w: 1.28,
          h: 1.12,
          axis: 'z',
          frameColor,
          glassColor: windowColor,
          sillColor,
        });
      }
      for (const xSide of [-1, 1]) {
        for (const zOff of [-d * 0.25, d * 0.25]) {
          addLowFramedWindow(trimParts, baseUnit, {
            x: xSide * (w * 0.5 + 0.04),
            y: floorY,
            z: zOff,
            w: 1.5,
            h: 1.12,
            axis: 'x',
            frameColor,
            glassColor: windowColor,
            sillColor,
          });
        }
      }
    }
  } else if (type === 'tower') {
    roofParts.push(
      buildColoredPart(baseUnit, roofColor, {
        y: h - 1.15,
        sx: w + 0.95,
        sy: 0.36,
        sz: d + 0.95,
      }),
      buildColoredPart(cone4, roofColor, {
        y: h + 0.98,
        ry: Math.PI / 4,
        sx: w + 1.05,
        sy: 1.95,
        sz: d + 1.05,
      })
    );

    for (const dir of [-1, 1]) {
      trimParts.push(
        buildColoredPart(baseUnit, frameColor, {
          x: 0,
          y: h - 0.85,
          z: dir * (d * 0.5 + 0.42),
          sx: w + 0.85,
          sy: 0.1,
          sz: 0.09,
        }),
        buildColoredPart(baseUnit, frameColor, {
          x: dir * (w * 0.5 + 0.42),
          y: h - 0.85,
          z: 0,
          sx: 0.09,
          sy: 0.1,
          sz: d + 0.85,
        })
      );
    }

    addLowFramedDoor(trimParts, baseUnit, {
      x: 0,
      z: d * 0.5 + 0.04,
      doorW: 1.1,
      doorH: 2.08,
      doorColor,
      frameColor,
      stepColor: plinthColor,
    });

    const winY = h - 0.42;
    for (const dir of [-1, 1]) {
      addLowFramedWindow(trimParts, baseUnit, {
        x: 0,
        y: winY,
        z: dir * (d * 0.5 + 0.04),
        w: w * 0.58,
        h: 0.74,
        axis: 'z',
        frameColor,
        glassColor: windowColor,
        sillColor,
      });
      addLowFramedWindow(trimParts, baseUnit, {
        x: dir * (w * 0.5 + 0.04),
        y: winY,
        z: 0,
        w: d * 0.58,
        h: 0.74,
        axis: 'x',
        frameColor,
        glassColor: windowColor,
        sillColor,
      });
    }
  }

  baseUnit.dispose();
  cone4.dispose();

  const walls = mergeAndClean(wallParts);
  const roofs = mergeAndClean(roofParts);
  const trim = mergeAndClean(trimParts);

  applyHeightAO(walls, -0.45, 2.2, 0.78, 1.02);
  applyHeightAO(trim, 0, 1.4, 0.84, 1.02);

  return { walls, roofs, trim };
}

/**
 * Helper to create paired PBR (Medium/High) + Lambert (Low) opaque & fade materials.
 */
function createMaterialPair(texKind, fadeOpacity, { roughness = 0.86, metalness = 0.0 } = {}) {
  const tex = getProceduralTexture(texKind);
  return {
    pbrOpaque: new THREE.MeshStandardMaterial({
      map: tex,
      vertexColors: true,
      roughness,
      metalness,
    }),
    pbrFade: new THREE.MeshStandardMaterial({
      map: tex,
      vertexColors: true,
      roughness,
      metalness,
      transparent: true,
      opacity: fadeOpacity,
      depthWrite: false,
    }),
    lowOpaque: new THREE.MeshLambertMaterial({
      map: tex,
      vertexColors: true,
    }),
    lowFade: new THREE.MeshLambertMaterial({
      map: tex,
      vertexColors: true,
      transparent: true,
      opacity: fadeOpacity,
      depthWrite: false,
    }),
  };
}

/**
 * Creates all procedural buildings individually grouped so distance culling,
 * exact 3D camera raycasting, ground-contact fake AO skirts, obstructing wall
 * fade/hide, and Low/Medium/High geometry & material LOD work per building while sharing
 * cached procedural canvas textures & PBR/Lambert materials.
 *
 * @param {THREE.Scene} scene
 * @param {import('./collision.js').CollisionSystem} collision
 */
export function createBuildings(scene, collision) {
  const wallMats = {
    wallPlaster: createMaterialPair('wallPlaster', 0.24, { roughness: 0.88, metalness: 0.02 }),
    wallBrick: createMaterialPair('wallBrick', 0.24, { roughness: 0.90, metalness: 0.02 }),
    woodPlanks: createMaterialPair('woodPlanks', 0.24, { roughness: 0.84, metalness: 0.02 }),
    corrugatedMetal: createMaterialPair('corrugatedMetal', 0.24, { roughness: 0.56, metalness: 0.24 }),
  };

  const roofMats = {
    roofTiles: createMaterialPair('roofTiles', 0.20, { roughness: 0.85, metalness: 0.03 }),
    corrugatedMetal: createMaterialPair('corrugatedMetal', 0.20, { roughness: 0.54, metalness: 0.26 }),
  };

  const trimMats = createMaterialPair('woodPlanks', 0.24, { roughness: 0.78, metalness: 0.06 });

  const aoPlaneGeo = new THREE.PlaneGeometry(1, 1);
  aoPlaneGeo.rotateX(-Math.PI / 2);
  const aoMat = new THREE.MeshBasicMaterial({
    map: getRectAoTexture(),
    transparent: true,
    opacity: 0.40,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });

  const group = new THREE.Group();
  const mat4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);

  const buildings = [];
  /** @type {Map<THREE.Object3D, number>} */
  const meshToBuildingIdx = new Map();
  /** @type {THREE.Object3D[]} */
  const nearbyRayMeshes = [];
  /** @type {THREE.Intersection[]} */
  const rayHitBuffer = [];
  const rayOrigin = new THREE.Vector3();
  const rayDir = new THREE.Vector3();

  for (const spec of BUILDING_LAYOUT) {
    const high = createHighBuildingGeometries(spec);
    const low = createLowBuildingGeometries(spec);
    const y = getTerrainHeight(spec.x, spec.z);

    euler.set(0, spec.rotY, 0);
    quat.setFromEuler(euler);
    pos.set(spec.x, y, spec.z);
    mat4.compose(pos, quat, scale);

    high.walls.applyMatrix4(mat4);
    high.roofs.applyMatrix4(mat4);
    high.trim.applyMatrix4(mat4);
    const wallsHigh = applyWorldBoxUVs(high.walls, 0.30);
    const roofsHigh = applyWorldBoxUVs(high.roofs, 0.36);
    const trimHigh = applyWorldBoxUVs(high.trim, 0.55);

    low.walls.applyMatrix4(mat4);
    low.roofs.applyMatrix4(mat4);
    low.trim.applyMatrix4(mat4);
    const wallsLow = applyWorldBoxUVs(low.walls, 0.28);
    const roofsLow = applyWorldBoxUVs(low.roofs, 0.34);
    const trimLow = applyWorldBoxUVs(low.trim, 0.55);

    const { wallTexKind, roofTexKind } = resolveBuildingTextures(spec);
    const wPair = wallMats[wallTexKind] || wallMats.wallPlaster;
    const rPair = roofMats[roofTexKind] || roofMats.roofTiles;

    const bGroup = new THREE.Group();
    const wallsMesh = new THREE.Mesh(wallsHigh, wPair.pbrOpaque);
    const roofsMesh = new THREE.Mesh(roofsHigh, rPair.pbrOpaque);
    const trimMesh = new THREE.Mesh(trimHigh, trimMats.pbrOpaque);

    for (const m of [wallsMesh, roofsMesh, trimMesh]) {
      m.receiveShadow = true;
      m.castShadow = true;
      bGroup.add(m);
    }

    // Subtle ground-contact shadow skirt
    const aoMesh = new THREE.Mesh(aoPlaneGeo, aoMat);
    aoMesh.position.set(spec.x, y + 0.045, spec.z);
    aoMesh.rotation.y = spec.rotY;
    aoMesh.scale.set(spec.w + 1.4, 1, spec.d + 1.4);
    aoMesh.castShadow = false;
    aoMesh.receiveShadow = false;
    bGroup.add(aoMesh);

    group.add(bGroup);

    const roofExtra = spec.type === 'office' ? 1.4 : spec.type === 'tower' ? 2.4 : 2.15;
    const yBase = y - 0.5;
    const yTop = y + spec.h + roofExtra;
    const halfW = spec.w * 0.5;
    const halfD = spec.d * 0.5;
    const idx = buildings.length;

    buildings.push({
      group: bGroup,
      wallsMesh,
      roofsMesh,
      trimMesh,
      aoMesh,
      wPair,
      rPair,
      highGeos: [wallsHigh, roofsHigh, trimHigh],
      lowGeos: [wallsLow, roofsLow, trimLow],
      x: spec.x,
      z: spec.z,
      yBase,
      yTop,
      halfW,
      halfD,
      cos: Math.cos(-spec.rotY),
      sin: Math.sin(-spec.rotY),
      cullRadius: Math.hypot(halfW, halfD) + 1.5,
      obstState: 'opaque',
      wantsState: 'opaque',
    });

    meshToBuildingIdx.set(wallsMesh, idx);
    meshToBuildingIdx.set(roofsMesh, idx);

    const bSurface =
      spec.x === -100 || spec.x === -104
        ? 'metal'
        : spec.wallColor === 0x876f57 || spec.wallColor === 0x7c6650 || spec.wallColor === 0x8d4c3e
          ? 'wood'
          : 'dirt';
    const hasPorch = spec.type === 'house' || spec.type === 'two_storey';
    collision.addBox(spec.x, spec.z, spec.w, spec.d, spec.rotY, true, bSurface, hasPorch);
    collision.addCameraBlockerBox(spec.x, yBase, yTop, spec.z, spec.w, spec.d, spec.rotY);
  }

  scene.add(group);

  let activeDetail = 'high';

  const syncBuildingMaterials = (b) => {
    const isLow = activeDetail === 'low';
    if (b.obstState === 'fade') {
      b.wallsMesh.material = isLow ? b.wPair.lowFade : b.wPair.pbrFade;
      b.roofsMesh.material = isLow ? b.rPair.lowFade : b.rPair.pbrFade;
      b.trimMesh.material = isLow ? trimMats.lowFade : trimMats.pbrFade;
    } else {
      b.wallsMesh.material = isLow ? b.wPair.lowOpaque : b.wPair.pbrOpaque;
      b.roofsMesh.material = isLow ? b.rPair.lowOpaque : b.rPair.pbrOpaque;
      b.trimMesh.material = isLow ? trimMats.lowOpaque : trimMats.pbrOpaque;
    }
  };

  const applyObstructionState = (b, nextState) => {
    if (b.obstState === nextState) return;
    b.obstState = nextState;

    if (nextState === 'hide') {
      b.wallsMesh.visible = false;
      b.roofsMesh.visible = false;
      b.trimMesh.visible = false;
      b.aoMesh.visible = false;
      return;
    }

    b.wallsMesh.visible = true;
    b.roofsMesh.visible = true;
    b.trimMesh.visible = true;
    b.aoMesh.visible = true;
    syncBuildingMaterials(b);
  };

  const _bSphere = new THREE.Sphere();
  let shadowsEnabled = true;
  let drawDistScale = 1.0;
  let lastPx = 0;
  let lastPz = 0;
  let lastAlt = 0;
  /** @type {THREE.Frustum | null} */
  let lastFrustum = null;

  return {
    group,

    setGraphicsPreset(presetId) {
      const cfg = getGraphicsConfig(presetId);
      shadowsEnabled = Boolean(cfg.shadows);
      drawDistScale = cfg.drawDistanceScale;
      const nextDetail = cfg.buildingDetail === 'low' ? 'low' : 'high';
      if (nextDetail !== activeDetail) {
        activeDetail = nextDetail;
        for (let i = 0; i < buildings.length; i += 1) {
          const b = buildings[i];
          const src = nextDetail === 'low' ? b.lowGeos : b.highGeos;
          b.wallsMesh.geometry = src[0];
          b.roofsMesh.geometry = src[1];
          b.trimMesh.geometry = src[2];
          syncBuildingMaterials(b);
        }
      }
      this.updateVisibility(lastPx, lastPz, lastAlt, lastFrustum);
    },

    updateVisibility(px = 0, pz = 0, altitude = 0, frustum = null) {
      lastPx = px;
      lastPz = pz;
      lastAlt = altitude;
      lastFrustum = frustum;

      const baseCull = 148 * drawDistScale + (altitude > 15 ? altitude * 1.35 : 0);
      const cullSq = baseCull * baseCull;
      const allowShadows = shadowsEnabled && altitude < 24;
      const shadowSq = 72 * 72;

      for (let i = 0; i < buildings.length; i += 1) {
        const b = buildings[i];
        const dx = b.x - px;
        const dz = b.z - pz;
        const dSq = dx * dx + dz * dz;
        let vis = dSq < cullSq;
        if (vis && frustum) {
          vis = frustum.intersectsSphere(
            _bSphere.set(b.x, (b.yBase + b.yTop) * 0.5, b.z, b.cullRadius + (b.yTop - b.yBase) * 0.5)
          );
        }
        b.group.visible = vis;
        const cast = vis && allowShadows && dSq < shadowSq;
        b.wallsMesh.castShadow = cast;
        b.roofsMesh.castShadow = cast;
        b.trimMesh.castShadow = cast;
      }
    },

    /**
     * Populates & returns visible building wall/roof meshes near (px, pz) for camera raycasting.
     * Zero per-frame allocations.
     * @param {number} px
     * @param {number} pz
     * @param {number} maxRange
     * @returns {THREE.Object3D[]}
     */
    getNearbyCameraMeshes(px, pz, maxRange) {
      nearbyRayMeshes.length = 0;
      for (let i = 0; i < buildings.length; i += 1) {
        const b = buildings[i];
        if (!b.group.visible) continue;
        const dx = b.x - px;
        const dz = b.z - pz;
        const r = maxRange + b.cullRadius;
        if (dx * dx + dz * dz <= r * r) {
          nearbyRayMeshes.push(b.wallsMesh, b.roofsMesh);
        }
      }
      return nearbyRayMeshes;
    },

    /**
     * Fades or hides any building wall/roof still obstructing the camera-to-player line of sight.
     * @param {number} camX
     * @param {number} camY
     * @param {number} camZ
     * @param {number} pivotX
     * @param {number} pivotY
     * @param {number} pivotZ
     * @param {THREE.Raycaster} raycaster
     * @param {boolean} active
     */
    updateCameraObstruction(camX, camY, camZ, pivotX, pivotY, pivotZ, raycaster, active) {
      for (let i = 0; i < buildings.length; i += 1) {
        buildings[i].wantsState = 'opaque';
      }

      if (active) {
        const dx = pivotX - camX;
        const dy = pivotY - camY;
        const dz = pivotZ - camZ;
        const dist = Math.hypot(dx, dy, dz);

        if (dist > 0.15) {
          nearbyRayMeshes.length = 0;
          for (let i = 0; i < buildings.length; i += 1) {
            const b = buildings[i];
            if (!b.group.visible) continue;

            const rx = camX - b.x;
            const rz = camZ - b.z;
            const distSq = rx * rx + rz * rz;
            const range = dist + b.cullRadius + 2.0;
            if (distSq > range * range) continue;

            // Check if camera itself sits inside or within 0.25m of building interior volume
            const lx = rx * b.cos - rz * b.sin;
            const lz = rx * b.sin + rz * b.cos;
            if (
              Math.abs(lx) <= b.halfW + 0.22 &&
              Math.abs(lz) <= b.halfD + 0.22 &&
              camY >= b.yBase &&
              camY <= b.yTop + 0.15
            ) {
              b.wantsState = 'hide';
              continue;
            }

            nearbyRayMeshes.push(b.wallsMesh, b.roofsMesh);
          }

          if (nearbyRayMeshes.length > 0) {
            rayOrigin.set(camX, camY, camZ);
            rayDir.set(dx / dist, dy / dist, dz / dist);
            raycaster.set(rayOrigin, rayDir);
            raycaster.near = 0.05;
            raycaster.far = Math.max(0.1, dist - 0.25);

            rayHitBuffer.length = 0;
            raycaster.intersectObjects(nearbyRayMeshes, false, rayHitBuffer);
            for (let h = 0; h < rayHitBuffer.length; h += 1) {
              const idx = meshToBuildingIdx.get(rayHitBuffer[h].object);
              if (idx !== undefined && buildings[idx].wantsState !== 'hide') {
                buildings[idx].wantsState = 'fade';
              }
            }
          }
        }
      }

      for (let i = 0; i < buildings.length; i += 1) {
        applyObstructionState(buildings[i], buildings[i].wantsState);
      }
    },

    dispose() {
      for (const b of buildings) {
        for (const g of b.highGeos) {
          g.dispose();
        }
        for (const g of b.lowGeos) {
          g.dispose();
        }
      }
      aoPlaneGeo.dispose();
      aoMat.dispose();
      for (const pair of Object.values(wallMats)) {
        pair.pbrOpaque.dispose();
        pair.pbrFade.dispose();
        pair.lowOpaque.dispose();
        pair.lowFade.dispose();
      }
      for (const pair of Object.values(roofMats)) {
        pair.pbrOpaque.dispose();
        pair.pbrFade.dispose();
        pair.lowOpaque.dispose();
        pair.lowFade.dispose();
      }
      trimMats.pbrOpaque.dispose();
      trimMats.pbrFade.dispose();
      trimMats.lowOpaque.dispose();
      trimMats.lowFade.dispose();
    },
  };
}
