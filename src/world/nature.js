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
  sanitizeNormals,
} from './geometryUtils.js';
import { createSeededRng, getMinRoadDistance, getTerrainHeight } from './terrain.js';
import { getProceduralTexture } from '../utils/TextureFactory.js';

const CHUNK_COUNT = 5;
const CHUNK_SIZE = MAP_CONFIG.islandSize / CHUNK_COUNT;

function getChunkIndex(x, z) {
  const cx = Math.max(
    0,
    Math.min(CHUNK_COUNT - 1, Math.floor((x + MAP_CONFIG.islandHalfSize) / CHUNK_SIZE))
  );
  const cz = Math.max(
    0,
    Math.min(CHUNK_COUNT - 1, Math.floor((z + MAP_CONFIG.islandHalfSize) / CHUNK_SIZE))
  );
  return cz * CHUNK_COUNT + cx;
}

function getChunkCenter(idx) {
  const cx = idx % CHUNK_COUNT;
  const cz = Math.floor(idx / CHUNK_COUNT);
  return {
    x: -MAP_CONFIG.islandHalfSize + (cx + 0.5) * CHUNK_SIZE,
    z: -MAP_CONFIG.islandHalfSize + (cz + 0.5) * CHUNK_SIZE,
  };
}

/**
 * Builds an arched 2x2 quad bough card (8 triangles) with clean planar UVs [0..1]
 * so alpha-tested foliage textures have natural 3D curvature from both ground and air.
 */
function createArchedBoughCard(width, length, archDrop = 0.22, colorHex = 0xffffff, xform = {}) {
  const segsX = 2;
  const segsZ = 2;
  const geo = new THREE.PlaneGeometry(width, length, segsX, segsZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i += 1) {
    const px = pos.getX(i);
    const pz = pos.getZ(i);
    // Shift pivot to base edge (z = 0 -> length) so boughs radiate outward from branches
    const localZ = pz + length * 0.5;
    const tZ = localZ / Math.max(1e-4, length);
    const tX = Math.abs(px) / Math.max(1e-4, width * 0.5);
    const py = Math.sin(tZ * Math.PI) * 0.14 - tZ * tZ * archDrop - tX * tX * 0.08;
    pos.setXYZ(i, px, py, localZ);
    uv.setXY(i, px / Math.max(1e-4, width) + 0.5, tZ);
  }
  geo.computeVertexNormals();
  sanitizeNormals(geo);

  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(xform.rx || 0, xform.ry || 0, xform.rz || 0)
  );
  mat.compose(
    new THREE.Vector3(xform.x || 0, xform.y || 0, xform.z || 0),
    q,
    new THREE.Vector3(xform.sx ?? 1, xform.sy ?? 1, xform.sz ?? 1)
  );
  geo.applyMatrix4(mat);
  sanitizeNormals(geo);

  const c = new THREE.Color(colorHex);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Adds a foliage cluster at a branch tip: 1 arched horizontal bough pad + 1 tilted cross-card
 * so foliage remains full and natural from both third-person ground view and parachute view.
 */
function addBoughCluster(parts, { x, y, z, ry, width, length, droop, pitch = -0.18, colorHex }) {
  parts.push(
    createArchedBoughCard(width, length, droop, colorHex, {
      x,
      y,
      z,
      ry,
      rx: pitch,
    }),
    createArchedBoughCard(width * 0.88, length * 0.92, droop * 0.65, colorHex, {
      x,
      y: y + 0.08,
      z,
      ry: ry + 0.35,
      rx: pitch + 0.15,
      rz: 0.72,
    })
  );
}

/**
 * Builds a tapered curved TubeGeometry trunk with flared roots + structural angled limbs/branches.
 */
function buildBranchedTrunkGeometry(points, rBase, rTop, rootAngles, branches, trunkColorHex) {
  const curve = new THREE.CatmullRomCurve3(points);
  const tubularSegs = 6;
  const radialSegs = 6;
  const tube = new THREE.TubeGeometry(curve, tubularSegs, 1.0, radialSegs, false);

  const pos = tube.attributes.position;
  const uv = tube.attributes.uv;
  const ringVerts = radialSegs + 1;

  for (let i = 0; i <= tubularSegs; i += 1) {
    const t = i / tubularSegs;
    const center = curve.getPointAt(t);
    const rootFlare = Math.exp(-t * 7.5) * 0.22;
    const rad = rBase + (rTop - rBase) * Math.pow(t, 0.72) + rootFlare * rBase;
    for (let j = 0; j < ringVerts; j += 1) {
      const idx = i * ringVerts + j;
      const dx = pos.getX(idx) - center.x;
      const dy = pos.getY(idx) - center.y;
      const dz = pos.getZ(idx) - center.z;
      pos.setXYZ(idx, center.x + dx * rad, center.y + dy * rad, center.z + dz * rad);
      if (uv) uv.setXY(idx, (j / radialSegs) * 1.4, t * 3.0);
    }
  }

  const parts = [
    prepareSmoothPart(tube, {}, { weld: false, colorHex: trunkColorHex, uvScale: 0, recomputeNormals: true }),
  ];
  tube.dispose();

  // Exposed surface roots
  for (let r = 0; r < rootAngles.length; r += 1) {
    const ang = rootAngles[r];
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const rCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(cos * rBase * 0.38, 0.36, sin * rBase * 0.38),
      new THREE.Vector3(cos * rBase * 1.25, 0.12, sin * rBase * 1.25),
      new THREE.Vector3(cos * rBase * 1.9, -0.08, sin * rBase * 1.9),
    ]);
    const rTube = new THREE.TubeGeometry(rCurve, 3, 1.0, 5, false);
    const rPos = rTube.attributes.position;
    const rUv = rTube.attributes.uv;
    for (let i = 0; i <= 3; i += 1) {
      const t = i / 3;
      const c = rCurve.getPointAt(t);
      const rad = rBase * (0.44 - t * 0.30);
      for (let j = 0; j <= 5; j += 1) {
        const idx = i * 6 + j;
        rPos.setXYZ(
          idx,
          c.x + (rPos.getX(idx) - c.x) * rad,
          c.y + (rPos.getY(idx) - c.y) * rad,
          c.z + (rPos.getZ(idx) - c.z) * rad
        );
        if (rUv) rUv.setXY(idx, (j / 5) * 0.8, t * 1.2);
      }
    }
    parts.push(
      prepareSmoothPart(rTube, {}, { weld: false, colorHex: trunkColorHex, uvScale: 0, recomputeNormals: true })
    );
    rTube.dispose();
  }

  // Structural wooden branches visible beneath and inside the canopy
  for (let b = 0; b < branches.length; b += 1) {
    const br = branches[b];
    const bCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(br.sx, br.sy, br.sz),
      new THREE.Vector3((br.sx + br.ex) * 0.52, (br.sy + br.ey) * 0.5 + (br.arch ?? 0.12), (br.sz + br.ez) * 0.52),
      new THREE.Vector3(br.ex, br.ey, br.ez),
    ]);
    const bTube = new THREE.TubeGeometry(bCurve, 3, 1.0, 5, false);
    const bPos = bTube.attributes.position;
    const bUv = bTube.attributes.uv;
    for (let i = 0; i <= 3; i += 1) {
      const t = i / 3;
      const c = bCurve.getPointAt(t);
      const rad = br.r0 * (1 - t * 0.62);
      for (let j = 0; j <= 5; j += 1) {
        const idx = i * 6 + j;
        bPos.setXYZ(
          idx,
          c.x + (bPos.getX(idx) - c.x) * rad,
          c.y + (bPos.getY(idx) - c.y) * rad,
          c.z + (bPos.getZ(idx) - c.z) * rad
        );
        if (bUv) bUv.setXY(idx, (j / 5) * 0.8, t * 1.6);
      }
    }
    parts.push(
      prepareSmoothPart(bTube, {}, { weld: false, colorHex: trunkColorHex, uvScale: 0, recomputeNormals: true })
    );
    bTube.dispose();
  }

  return applyHeightAO(mergeSmoothParts(parts), 0, 1.4, 0.78, 1.02);
}

/**
 * Noise-displaced boulder helper with weathered mineral & subtle moss tint.
 */
function createDisplacedBoulder(seedOffset, radius = 1.0, baseColorHex = 0x777b7e, mossColorHex = 0x4c5d3c) {
  const ico = new THREE.IcosahedronGeometry(radius, 1);
  const geo = prepareSmoothPart(ico, {}, { weld: true, weldTolerance: 1e-4, colorHex: baseColorHex, uvScale: 0.48 });
  ico.dispose();

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;
    const n1 = Math.sin(nx * 3.1 + seedOffset) * Math.cos(nz * 2.9 - seedOffset * 0.7) * 0.16;
    const n2 = Math.sin(ny * 4.7 + nx * 3.8 + seedOffset * 1.3) * 0.09;
    const disp = 1 + n1 + n2;
    pos.setXYZ(i, x * disp, y * disp, z * disp);
  }
  geo.computeVertexNormals();
  sanitizeNormals(geo);

  const norm = geo.attributes.normal;
  const col = geo.attributes.color;
  const moss = new THREE.Color(mossColorHex);
  for (let i = 0; i < pos.count; i += 1) {
    const ny = norm.getY(i);
    const px = pos.getX(i);
    const pz = pos.getZ(i);
    const patch = 0.5 + 0.5 * Math.sin(px * 2.8 + seedOffset) * Math.cos(pz * 2.6 - seedOffset);
    const mossMix = Math.max(0, (ny - 0.36) * 1.1) * patch * 0.52;
    if (mossMix > 0.02) {
      col.setXYZ(
        i,
        col.getX(i) * (1 - mossMix) + moss.r * mossMix,
        col.getY(i) * (1 - mossMix) + moss.g * mossMix,
        col.getZ(i) * (1 - mossMix) + moss.b * mossMix
      );
    }
  }
  col.needsUpdate = true;
  return geo;
}

// --- High / Detailed Realistic Trees (Branched Trunks + Organic Alpha-Cutout Bough Clusters) ---

function buildPineTrunkSmoothGeometry() {
  const branches = [];
  const tiers = [
    { y: 2.0, count: 4, len: 1.05, r: 0.085, angOff: 0.2 },
    { y: 2.95, count: 4, len: 0.88, r: 0.072, angOff: 0.85 },
    { y: 3.85, count: 3, len: 0.68, r: 0.058, angOff: 1.5 },
  ];
  for (const tier of tiers) {
    for (let i = 0; i < tier.count; i += 1) {
      const a = (i / tier.count) * Math.PI * 2 + tier.angOff;
      branches.push({
        sx: 0,
        sy: tier.y,
        sz: 0,
        ex: Math.cos(a) * tier.len,
        ey: tier.y - 0.14,
        ez: Math.sin(a) * tier.len,
        r0: tier.r,
        arch: 0.04,
      });
    }
  }
  return buildBranchedTrunkGeometry(
    [
      new THREE.Vector3(0, -0.1, 0),
      new THREE.Vector3(0.05, 1.3, 0.03),
      new THREE.Vector3(-0.04, 2.8, -0.02),
      new THREE.Vector3(0.01, 4.65, 0.01),
    ],
    0.31,
    0.07,
    [0.3, 1.85, 3.4, 4.95],
    branches,
    0x665240
  );
}

function buildPineCanopySmoothGeometry() {
  const parts = [];
  const tiers = [
    { y: 1.98, count: 5, width: 1.48, len: 1.85, droop: 0.28, pitch: 0.16, col: 0x394b31, angOff: 0.15 },
    { y: 2.92, count: 5, width: 1.24, len: 1.55, droop: 0.24, pitch: 0.12, col: 0x425638, angOff: 0.72 },
    { y: 3.78, count: 4, width: 0.98, len: 1.25, droop: 0.18, pitch: 0.08, col: 0x4c6140, angOff: 1.35 },
    { y: 4.55, count: 3, width: 0.72, len: 0.95, droop: 0.12, pitch: -0.05, col: 0x556c47, angOff: 0.45 },
  ];

  for (const t of tiers) {
    for (let i = 0; i < t.count; i += 1) {
      const a = (i / t.count) * Math.PI * 2 + t.angOff + (i % 2) * 0.12;
      addBoughCluster(parts, {
        x: Math.cos(a) * 0.12,
        y: t.y + (i % 2) * 0.11,
        z: Math.sin(a) * 0.12,
        ry: -a + Math.PI * 0.5,
        width: t.width,
        length: t.len,
        droop: t.droop,
        pitch: t.pitch,
        colorHex: t.col,
      });
    }
  }

  // Crown spire spray
  parts.push(
    createArchedBoughCard(0.68, 0.92, 0.08, 0x556c47, { y: 4.88, rx: -1.18, ry: 0.3 }),
    createArchedBoughCard(0.66, 0.90, 0.08, 0x4b603f, { y: 4.88, rx: -1.18, ry: 2.3 })
  );

  return applyHeightAO(mergeSmoothParts(parts), 1.6, 3.0, 0.78, 1.05);
}

function buildRoundTrunkSmoothGeometry() {
  const branches = [
    { sx: 0.03, sy: 1.95, sz: 0.0, ex: 1.15, ey: 2.95, ez: 0.55, r0: 0.14, arch: 0.16 },
    { sx: -0.02, sy: 2.05, sz: 0.02, ex: -1.08, ey: 2.88, ez: -0.62, r0: 0.135, arch: 0.14 },
    { sx: 0.0, sy: 2.25, sz: 0.04, ex: -0.45, ey: 3.35, ez: 1.05, r0: 0.12, arch: 0.18 },
    { sx: 0.02, sy: 2.35, sz: -0.03, ex: 0.55, ey: 3.48, ez: -0.95, r0: 0.115, arch: 0.16 },
    { sx: 0.01, sy: 2.55, sz: 0.01, ex: 0.08, ey: 3.85, ez: 0.12, r0: 0.105, arch: 0.08 },
  ];
  return buildBranchedTrunkGeometry(
    [
      new THREE.Vector3(0, -0.1, 0),
      new THREE.Vector3(-0.07, 0.85, 0.05),
      new THREE.Vector3(0.06, 1.75, -0.04),
      new THREE.Vector3(0.02, 2.75, 0.02),
    ],
    0.34,
    0.15,
    [0.4, 2.2, 4.3],
    branches,
    0x6a5543
  );
}

function buildRoundCanopySmoothGeometry() {
  const parts = [];
  const clusters = [
    { x: 1.05, y: 2.88, z: 0.50, ry: 0.9, w: 1.85, l: 1.95, col: 0x4c5f35 },
    { x: -1.00, y: 2.82, z: -0.58, ry: 4.1, w: 1.82, l: 1.90, col: 0x41532e },
    { x: -0.42, y: 3.25, z: 0.96, ry: 2.8, w: 1.72, l: 1.80, col: 0x566a3d },
    { x: 0.52, y: 3.38, z: -0.88, ry: 5.5, w: 1.72, l: 1.80, col: 0x475933 },
    { x: 0.05, y: 3.75, z: 0.10, ry: 0.3, w: 1.95, l: 2.05, col: 0x5c7142 },
    { x: 0.15, y: 3.65, z: 0.15, ry: 2.4, w: 1.80, l: 1.85, col: 0x4f6338 },
  ];

  for (const cl of clusters) {
    addBoughCluster(parts, {
      x: cl.x * 0.45,
      y: cl.y,
      z: cl.z * 0.45,
      ry: cl.ry,
      width: cl.w,
      length: cl.l,
      droop: 0.24,
      pitch: -0.08,
      colorHex: cl.col,
    });
    // Center volume fill pad so crown looks dense from overhead & side angles
    parts.push(
      createArchedBoughCard(cl.w * 0.85, cl.l * 0.85, 0.14, cl.col, {
        x: cl.x * 0.65,
        y: cl.y + 0.16,
        z: cl.z * 0.65,
        ry: cl.ry + 1.5,
        rx: 0.22,
      })
    );
  }

  return applyHeightAO(mergeSmoothParts(parts), 2.2, 2.0, 0.80, 1.05);
}

function buildDryTrunkSmoothGeometry() {
  const branches = [
    { sx: 0.02, sy: 1.85, sz: 0.0, ex: 1.18, ey: 2.75, ez: -0.45, r0: 0.125, arch: 0.18 },
    { sx: -0.04, sy: 2.0, sz: 0.04, ex: -1.05, ey: 2.95, ez: 0.52, r0: 0.12, arch: 0.14 },
    { sx: 0.0, sy: 2.25, sz: -0.02, ex: 0.25, ey: 3.45, ez: 0.85, r0: 0.10, arch: 0.15 },
    { sx: -0.02, sy: 2.45, sz: 0.0, ex: -0.35, ey: 3.65, ez: -0.65, r0: 0.095, arch: 0.12 },
  ];
  return buildBranchedTrunkGeometry(
    [
      new THREE.Vector3(0, -0.1, 0),
      new THREE.Vector3(0.11, 0.82, -0.06),
      new THREE.Vector3(-0.08, 1.72, 0.07),
      new THREE.Vector3(-0.02, 2.65, -0.02),
    ],
    0.30,
    0.13,
    [0.6, 2.6, 4.7],
    branches,
    0x7c6a56
  );
}

function buildDryCanopySmoothGeometry() {
  const parts = [];
  const clusters = [
    { x: 1.08, y: 2.68, z: -0.42, ry: 1.1, w: 1.55, l: 1.65, col: 0x7b6f40 },
    { x: -0.96, y: 2.88, z: 0.48, ry: 3.8, w: 1.50, l: 1.58, col: 0x8a7543 },
    { x: 0.22, y: 3.38, z: 0.78, ry: 2.2, w: 1.42, l: 1.48, col: 0x6e653c },
    { x: -0.30, y: 3.55, z: -0.58, ry: 5.0, w: 1.45, l: 1.52, col: 0x847242 },
  ];

  for (const cl of clusters) {
    addBoughCluster(parts, {
      x: cl.x * 0.5,
      y: cl.y,
      z: cl.z * 0.5,
      ry: cl.ry,
      width: cl.w,
      length: cl.l,
      droop: 0.20,
      pitch: -0.06,
      colorHex: cl.col,
    });
  }

  return applyHeightAO(mergeSmoothParts(parts), 2.1, 1.9, 0.80, 1.05);
}

// --- Smooth Rocks & Wild Scrub Bushes ---

function buildRockSingleSmoothGeometry() {
  const b1 = createDisplacedBoulder(1.2, 1.0, 0x787c7f, 0x4c5d3c);
  const b2 = createDisplacedBoulder(3.7, 1.0, 0x6a6e71, 0x475738);
  const parts = [
    prepareSmoothPart(b1, { y: 0.48, ry: 0.3, sx: 1.12, sy: 0.76, sz: 0.96 }, { uvScale: 0.48, recomputeNormals: false }),
    prepareSmoothPart(b2, { x: 0.56, y: 0.27, z: 0.32, ry: 1.1, sx: 0.52, sy: 0.42, sz: 0.48 }, { uvScale: 0.48, recomputeNormals: false }),
  ];
  b1.dispose();
  b2.dispose();
  return applyHeightAO(applyWorldBoxUVs(mergeSmoothParts(parts), 0.48), 0, 0.95, 0.76, 1.03);
}

function buildRockClusterSmoothGeometry() {
  const b1 = createDisplacedBoulder(2.4, 0.95, 0x73777a, 0x4d5e3d);
  const b2 = createDisplacedBoulder(5.1, 0.95, 0x828688, 0x556643);
  const b3 = createDisplacedBoulder(7.9, 0.95, 0x676b6e, 0x455336);
  const parts = [
    prepareSmoothPart(b1, { x: -0.22, y: 0.55, z: -0.1, rx: 0.12, ry: 0.6, sx: 0.98, sy: 0.86, sz: 0.92 }, { uvScale: 0.48, recomputeNormals: false }),
    prepareSmoothPart(b2, { x: 0.54, y: 0.36, z: 0.34, rx: -0.18, ry: 1.7, sx: 0.64, sy: 0.56, sz: 0.62 }, { uvScale: 0.48, recomputeNormals: false }),
    prepareSmoothPart(b3, { x: -0.56, y: 0.25, z: 0.44, ry: 2.4, sx: 0.48, sy: 0.38, sz: 0.5 }, { uvScale: 0.48, recomputeNormals: false }),
  ];
  b1.dispose();
  b2.dispose();
  b3.dispose();
  return applyHeightAO(applyWorldBoxUVs(mergeSmoothParts(parts), 0.48), 0, 1.05, 0.76, 1.03);
}

function buildRockCragSmoothGeometry() {
  const b1 = createDisplacedBoulder(4.3, 0.92, 0x6f7376, 0x4a5a3b);
  const b2 = createDisplacedBoulder(8.6, 0.92, 0x7e8284, 0x536341);
  const parts = [
    prepareSmoothPart(b1, { y: 0.72, rx: 0.16, rz: -0.12, sx: 0.88, sy: 1.15, sz: 0.82 }, { uvScale: 0.48, recomputeNormals: false }),
    prepareSmoothPart(b2, { x: 0.48, y: 0.38, z: -0.26, rz: 0.26, sx: 0.62, sy: 0.62, sz: 0.58 }, { uvScale: 0.48, recomputeNormals: false }),
  ];
  b1.dispose();
  b2.dispose();
  return applyHeightAO(applyWorldBoxUVs(mergeSmoothParts(parts), 0.48), 0, 1.25, 0.76, 1.03);
}

function buildBushSmoothGeometry() {
  const parts = [];
  const angles = [0.2, 1.45, 2.7, 3.95, 5.2];
  const cols = [0x475835, 0x52643d, 0x3f4e2e, 0x4d5e39, 0x576841];
  for (let i = 0; i < angles.length; i += 1) {
    const a = angles[i];
    parts.push(
      createArchedBoughCard(0.86, 0.95, 0.22, cols[i], {
        x: Math.cos(a) * 0.12,
        y: 0.26 + (i % 2) * 0.08,
        z: Math.sin(a) * 0.12,
        ry: a,
        rx: -0.34,
      })
    );
  }
  return applyHeightAO(mergeSmoothParts(parts), 0, 0.75, 0.76, 1.04);
}

// --- Low / Far LOD Simple Realistic Silhouettes (No Cartoon Cones or Smooth Spheres) ---

function createIrregularFoliageLump(seed, radius, colorHex, xform) {
  const ico = new THREE.IcosahedronGeometry(radius, 0);
  const pos = ico.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const n = 1 + Math.sin(vx * 3.7 + seed) * Math.cos(vz * 3.1 - seed) * 0.22;
    pos.setXYZ(i, vx * n, vy * (0.85 + 0.15 * n), vz * n);
  }
  const part = buildColoredPart(ico, colorHex, xform);
  ico.dispose();
  return part;
}

function buildPineTreeLowGeometry() {
  const trunk = new THREE.CylinderGeometry(0.14, 0.30, 3.6, 5);
  const parts = [
    buildColoredPart(trunk, 0x655140, { y: 1.75 }),
    createIrregularFoliageLump(1.1, 1.15, 0x394b31, { x: 0.35, y: 2.35, z: 0.15, sx: 1.25, sy: 0.52, sz: 1.15 }),
    createIrregularFoliageLump(2.3, 1.05, 0x415437, { x: -0.35, y: 2.55, z: -0.2, sx: 1.18, sy: 0.48, sz: 1.12 }),
    createIrregularFoliageLump(3.5, 0.92, 0x485d3d, { x: 0.1, y: 3.45, z: 0.05, sx: 1.05, sy: 0.56, sz: 1.02 }),
    createIrregularFoliageLump(4.7, 0.65, 0x526745, { y: 4.35, sx: 0.85, sy: 0.72, sz: 0.85 }),
  ];
  trunk.dispose();
  return applyHeightAO(mergeAndClean(parts), 0, 2.5, 0.78, 1.03);
}

function buildRoundTreeLowGeometry() {
  const trunk = new THREE.CylinderGeometry(0.19, 0.34, 2.45, 5);
  const limb = new THREE.CylinderGeometry(0.08, 0.13, 1.35, 4);
  const parts = [
    buildColoredPart(trunk, 0x6a5543, { y: 1.15 }),
    buildColoredPart(limb, 0x6a5543, { x: 0.38, y: 2.35, z: 0.2, rz: -0.58, ry: 0.4 }),
    buildColoredPart(limb, 0x6a5543, { x: -0.36, y: 2.40, z: -0.22, rz: 0.55, ry: -0.3 }),
    createIrregularFoliageLump(1.7, 1.25, 0x4b5e35, { y: 3.35, sx: 1.28, sy: 0.76, sz: 1.22 }),
    createIrregularFoliageLump(3.2, 0.95, 0x566a3d, { x: 0.72, y: 2.95, z: 0.35, sx: 1.05, sy: 0.68, sz: 1.0 }),
    createIrregularFoliageLump(5.1, 0.92, 0x41532e, { x: -0.68, y: 3.00, z: -0.34, sx: 1.0, sy: 0.68, sz: 0.98 }),
  ];
  trunk.dispose();
  limb.dispose();
  return applyHeightAO(mergeAndClean(parts), 0, 2.4, 0.78, 1.03);
}

function buildDryTreeLowGeometry() {
  const trunk = new THREE.CylinderGeometry(0.16, 0.30, 2.4, 5);
  const limb = new THREE.CylinderGeometry(0.07, 0.11, 1.3, 4);
  const parts = [
    buildColoredPart(trunk, 0x7c6a56, { y: 1.12 }),
    buildColoredPart(limb, 0x7c6a56, { x: 0.40, y: 2.28, z: -0.18, rz: -0.62 }),
    buildColoredPart(limb, 0x7c6a56, { x: -0.38, y: 2.38, z: 0.22, rz: 0.58 }),
    createIrregularFoliageLump(2.1, 1.05, 0x7b6f40, { x: 0.62, y: 2.75, z: -0.25, sx: 1.05, sy: 0.60, sz: 0.98 }),
    createIrregularFoliageLump(4.4, 0.98, 0x897442, { x: -0.56, y: 2.95, z: 0.30, sx: 1.0, sy: 0.58, sz: 0.95 }),
    createIrregularFoliageLump(6.2, 0.88, 0x6e653c, { y: 3.45, sx: 1.08, sy: 0.62, sz: 1.02 }),
  ];
  trunk.dispose();
  limb.dispose();
  return applyHeightAO(mergeAndClean(parts), 0, 2.3, 0.78, 1.03);
}

function buildRockSingleLowGeometry() {
  const rock = new THREE.DodecahedronGeometry(1.0, 0);
  const parts = [
    buildColoredPart(rock, 0x767a7d, { y: 0.48, ry: 0.3, sx: 1.12, sy: 0.76, sz: 0.96 }),
    buildColoredPart(rock, 0x686c6f, { x: 0.55, y: 0.28, z: 0.32, ry: 1.1, sx: 0.52, sy: 0.42, sz: 0.48 }),
  ];
  rock.dispose();
  const geo = applyWorldBoxUVs(mergeAndClean(parts), 0.48);
  return applyHeightAO(geo, 0, 0.95, 0.76, 1.02);
}

function buildRockClusterLowGeometry() {
  const rock = new THREE.DodecahedronGeometry(0.95, 0);
  const parts = [
    buildColoredPart(rock, 0x727679, { x: -0.22, y: 0.56, z: -0.1, rx: 0.14, ry: 0.6, sx: 0.98, sy: 0.86, sz: 0.92 }),
    buildColoredPart(rock, 0x818588, { x: 0.54, y: 0.36, z: 0.34, rx: -0.2, ry: 1.7, sx: 0.64, sy: 0.56, sz: 0.62 }),
    buildColoredPart(rock, 0x666a6d, { x: -0.56, y: 0.25, z: 0.44, ry: 2.4, sx: 0.48, sy: 0.38, sz: 0.5 }),
  ];
  rock.dispose();
  const geo = applyWorldBoxUVs(mergeAndClean(parts), 0.48);
  return applyHeightAO(geo, 0, 1.05, 0.76, 1.02);
}

function buildRockCragLowGeometry() {
  const rock = new THREE.DodecahedronGeometry(0.92, 0);
  const parts = [
    buildColoredPart(rock, 0x6e7275, { y: 0.72, rx: 0.18, rz: -0.12, sx: 0.88, sy: 1.15, sz: 0.82 }),
    buildColoredPart(rock, 0x7c8083, { x: 0.48, y: 0.38, z: -0.26, rz: 0.28, sx: 0.62, sy: 0.62, sz: 0.58 }),
  ];
  rock.dispose();
  const geo = applyWorldBoxUVs(mergeAndClean(parts), 0.48);
  return applyHeightAO(geo, 0, 1.25, 0.76, 1.02);
}

function buildBushLowGeometry() {
  const parts = [
    createIrregularFoliageLump(0.9, 0.65, 0x475835, { y: 0.36, sx: 1.2, sy: 0.76, sz: 1.16 }),
    createIrregularFoliageLump(2.6, 0.46, 0x52643d, { x: 0.40, y: 0.30, z: 0.24, sx: 0.9, sy: 0.68, sz: 0.9 }),
  ];
  return applyHeightAO(mergeAndClean(parts), 0, 0.65, 0.76, 1.03);
}

function createLodTreeChunks(scene, trunkGeo, canopyGeo, lowGeo, trunkPbrMat, trunkLowMat, canopyPbrMat, canopyLowMat, farPbrMat, farLowMat, depthMat, placements) {
  const buckets = Array.from({ length: CHUNK_COUNT * CHUNK_COUNT }, () => []);
  for (const item of placements) {
    buckets[getChunkIndex(item.x, item.z)].push(item);
  }

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  /** @type {Array<{ nearTrunks: THREE.InstancedMesh, nearCanopies: THREE.InstancedMesh, farMesh: THREE.InstancedMesh, trunkPbrMat: THREE.Material, trunkLowMat: THREE.Material, canopyPbrMat: THREE.Material, canopyLowMat: THREE.Material, farPbrMat: THREE.Material, farLowMat: THREE.Material, cx: number, cz: number }>} */
  const lodChunks = [];

  for (let i = 0; i < buckets.length; i += 1) {
    const list = buckets[i];
    if (list.length === 0) continue;

    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkPbrMat, list.length);
    const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyPbrMat, list.length);
    const farInst = new THREE.InstancedMesh(lowGeo, farPbrMat, list.length);
    canopyInst.customDepthMaterial = depthMat;
    farInst.visible = false;

    for (const inst of [trunkInst, canopyInst, farInst]) {
      inst.castShadow = true;
      inst.receiveShadow = true;
    }

    for (let j = 0; j < list.length; j += 1) {
      const p = list[j];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.leanX || 0, p.rotY, p.leanZ || 0);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(j, dummy.matrix);
      canopyInst.setMatrixAt(j, dummy.matrix);
      farInst.setMatrixAt(j, dummy.matrix);

      if (p.tint !== undefined) {
        color.setHex(p.tint);
        canopyInst.setColorAt(j, color);
        farInst.setColorAt(j, color);
      }
    }

    trunkInst.instanceMatrix.needsUpdate = true;
    canopyInst.instanceMatrix.needsUpdate = true;
    farInst.instanceMatrix.needsUpdate = true;
    if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
    if (farInst.instanceColor) farInst.instanceColor.needsUpdate = true;

    trunkInst.computeBoundingSphere();
    canopyInst.computeBoundingSphere();
    farInst.computeBoundingSphere();

    scene.add(trunkInst);
    scene.add(canopyInst);
    scene.add(farInst);

    const center = getChunkCenter(i);
    lodChunks.push({
      nearTrunks: trunkInst,
      nearCanopies: canopyInst,
      farMesh: farInst,
      trunkPbrMat,
      trunkLowMat,
      canopyPbrMat,
      canopyLowMat,
      farPbrMat,
      farLowMat,
      cx: center.x,
      cz: center.z,
    });
  }

  return lodChunks;
}

function createLodPairChunks(scene, nearGeo, farGeo, nearPbrMat, nearLowMat, farPbrMat, farLowMat, placements, { castShadow, receiveShadow }) {
  const buckets = Array.from({ length: CHUNK_COUNT * CHUNK_COUNT }, () => []);
  for (const item of placements) {
    buckets[getChunkIndex(item.x, item.z)].push(item);
  }

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  /** @type {Array<{ nearMesh: THREE.InstancedMesh, farMesh: THREE.InstancedMesh, nearPbrMat: THREE.Material, nearLowMat: THREE.Material, farPbrMat: THREE.Material, farLowMat: THREE.Material, cx: number, cz: number }>} */
  const lodChunks = [];

  for (let i = 0; i < buckets.length; i += 1) {
    const list = buckets[i];
    if (list.length === 0) continue;

    const nearInst = new THREE.InstancedMesh(nearGeo, nearPbrMat, list.length);
    const farInst = new THREE.InstancedMesh(farGeo, farPbrMat, list.length);
    nearInst.castShadow = castShadow;
    nearInst.receiveShadow = receiveShadow;
    farInst.castShadow = castShadow;
    farInst.receiveShadow = receiveShadow;
    farInst.visible = false;

    for (let j = 0; j < list.length; j += 1) {
      const p = list[j];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.rotY, 0);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      nearInst.setMatrixAt(j, dummy.matrix);
      farInst.setMatrixAt(j, dummy.matrix);

      if (p.tint !== undefined) {
        color.setHex(p.tint);
        nearInst.setColorAt(j, color);
        farInst.setColorAt(j, color);
      }
    }

    nearInst.instanceMatrix.needsUpdate = true;
    farInst.instanceMatrix.needsUpdate = true;
    if (nearInst.instanceColor) nearInst.instanceColor.needsUpdate = true;
    if (farInst.instanceColor) farInst.instanceColor.needsUpdate = true;
    nearInst.computeBoundingSphere();
    farInst.computeBoundingSphere();

    scene.add(nearInst);
    scene.add(farInst);
    const center = getChunkCenter(i);
    lodChunks.push({
      nearMesh: nearInst,
      farMesh: farInst,
      nearPbrMat,
      nearLowMat,
      farPbrMat,
      farLowMat,
      cx: center.x,
      cz: center.z,
    });
  }

  return lodChunks;
}

/**
 * Generates seeded realistic PBR trees (branched trunks with visible limbs + organic alpha-tested bough sprays
 * across conifer pine, broadleaf oak, and autumn/dry woodland species), weathered boulders, and natural
 * low-profile scrub bushes with 5x5 chunked LOD and GPU instancing. Unnecessary cartoon flowers, blue crystals,
 * and black ground decal quads are removed.
 *
 * @param {THREE.Scene} scene
 * @param {import('./collision.js').CollisionSystem} collision
 */
export function createNature(scene, collision) {
  const rng = createSeededRng(MAP_CONFIG.seed + 701);

  const forestZone = MAP_ZONES.find((z) => z.id === 'forest');
  const rockyZone = MAP_ZONES.find((z) => z.id === 'rocky_hills');
  const farmZone = MAP_ZONES.find((z) => z.id === 'farm');
  const spawn = MAP_CONFIG.playerSpawn;

  const isAreaClear = (x, z, extraMargin = 0) => {
    if (Math.hypot(x - spawn.x, z - spawn.z) < 7.5) return false;

    const road = getMinRoadDistance(x, z);
    if (road.distance < road.width * 1.15 + extraMargin) return false;

    for (const zone of MAP_ZONES) {
      const d = Math.hypot(x - zone.x, z - zone.z);
      if (zone.id === 'forest') {
        if (d < 13) return false;
      } else if (zone.id === 'rocky_hills') {
        if (d < 15) return false;
      } else if (d < zone.radius * 0.72) {
        return false;
      }
    }
    return true;
  };

  const placedSolids = [];
  const canPlaceSolid = (x, z, r) => {
    for (let i = 0; i < placedSolids.length; i += 1) {
      const s = placedSolids[i];
      const minD = r + s.r + 1.1;
      const dx = x - s.x;
      const dz = z - s.z;
      if (dx * dx + dz * dz < minD * minD) return false;
    }
    return true;
  };

  const pines = [];
  const roundTrees = [];
  const dryTrees = [];
  const treePlacements = [];
  const rocksSingle = [];
  const rocksCluster = [];
  const rocksCrag = [];
  const bushes = [];

  const treeTints = [0xffffff, 0xe8edd9, 0xdce4d2, 0xf2f0e0];
  const autumnTints = [0xffffff, 0xf3e5c2, 0xe8d5a8, 0xead0b0];

  // 1. Conifer Pine, Broadleaf Woodland, and Dry Trees (~78 total, controlled density & tactical trunk cover)
  for (
    let attempt = 0;
    attempt < 520 && pines.length + roundTrees.length + dryTrees.length < 78;
    attempt += 1
  ) {
    const x = (rng() * 2 - 1) * 168;
    const z = (rng() * 2 - 1) * 168;
    const h = getTerrainHeight(x, z);
    if (h < 1.65 || !isAreaClear(x, z, 1.5)) continue;

    const dForest = forestZone ? Math.hypot(x - forestZone.x, z - forestZone.z) : 999;
    const dRocky = rockyZone ? Math.hypot(x - rockyZone.x, z - rockyZone.z) : 999;
    const dFarm = farmZone ? Math.hypot(x - farmZone.x, z - farmZone.z) : 999;
    if (dForest > 55 && rng() < 0.35) continue;

    const scale = 0.85 + rng() * 0.50;
    const trunkRadius = 0.46 * scale;
    if (!canPlaceSolid(x, z, trunkRadius)) continue;

    const dryChance = dRocky < 54 || dFarm < 46 ? 0.30 : dForest < 50 ? 0.12 : 0.2;
    const roll = rng();

    const item = {
      x,
      y: h - 0.12,
      z,
      rotY: rng() * Math.PI * 2,
      leanX: (rng() - 0.5) * 0.075,
      leanZ: (rng() - 0.5) * 0.075,
      sx: scale,
      sy: scale * (0.94 + rng() * 0.22),
      sz: scale,
      tint: roll < dryChance
        ? autumnTints[Math.floor(rng() * autumnTints.length)]
        : treeTints[Math.floor(rng() * treeTints.length)],
    };

    if (roll < dryChance) {
      dryTrees.push(item);
    } else {
      const pineChance = dForest < 50 ? 0.62 : z < 0 ? 0.68 : 0.42;
      if (rng() < pineChance) pines.push(item);
      else roundTrees.push(item);
    }

    treePlacements.push({ x, z, sx: scale });
    placedSolids.push({ x, z, r: trunkRadius });
    collision.addCircle(x, z, trunkRadius, 'wood');
  }

  // 2. Tactical Rocks & Boulder Clusters (~46 total)
  for (
    let attempt = 0;
    attempt < 380 && rocksSingle.length + rocksCluster.length + rocksCrag.length < 46;
    attempt += 1
  ) {
    const x = (rng() * 2 - 1) * 174;
    const z = (rng() * 2 - 1) * 174;
    const h = getTerrainHeight(x, z);
    if (h < 0.8 || !isAreaClear(x, z, 0.8)) continue;

    const dRocky = rockyZone ? Math.hypot(x - rockyZone.x, z - rockyZone.z) : 999;
    if (dRocky > 45 && h > 1.8 && rng() < 0.5) continue;

    const sx = 0.8 + rng() * 1.25;
    const sy = 0.72 + rng() * 1.05;
    const sz = 0.8 + rng() * 1.25;
    const colRadius = Math.max(sx, sz) * 0.82;
    if (!canPlaceSolid(x, z, colRadius)) continue;

    const rockItem = {
      x,
      y: h - 0.14,
      z,
      rotY: rng() * Math.PI * 2,
      sx,
      sy,
      sz,
      tint: rng() > 0.45 ? 0xffffff : rng() > 0.5 ? 0xd8ddd8 : 0xe4dfd6,
    };

    const kindRoll = rng();
    if (kindRoll < 0.36) rocksSingle.push(rockItem);
    else if (kindRoll < 0.72) rocksCluster.push(rockItem);
    else rocksCrag.push(rockItem);

    placedSolids.push({ x, z, r: colRadius });
    collision.addCircle(x, z, colRadius);
    if (colRadius >= 0.95 || sy >= 1.15) {
      collision.addCameraBlockerCylinder(x, h - 0.3, h + sy * 1.35, z, colRadius);
    }
  }

  // 3. Natural Scrub Bushes (~68 total)
  for (let attempt = 0; attempt < 360 && bushes.length < 68; attempt += 1) {
    const x = (rng() * 2 - 1) * 166;
    const z = (rng() * 2 - 1) * 166;
    const h = getTerrainHeight(x, z);
    if (h < 1.65 || !isAreaClear(x, z, 0.4)) continue;

    const scale = 0.75 + rng() * 0.55;
    bushes.push({
      x,
      y: h - 0.08,
      z,
      rotY: rng() * Math.PI * 2,
      sx: scale,
      sy: scale * (0.85 + rng() * 0.28),
      sz: scale,
      tint: treeTints[Math.floor(rng() * treeTints.length)],
    });
  }

  // Build Near (Detailed) + Far (Lightweight) Geometries
  const pineTrunkGeo = buildPineTrunkSmoothGeometry();
  const pineCanopyGeo = buildPineCanopySmoothGeometry();
  const roundTrunkGeo = buildRoundTrunkSmoothGeometry();
  const roundCanopyGeo = buildRoundCanopySmoothGeometry();
  const dryTrunkGeo = buildDryTrunkSmoothGeometry();
  const dryCanopyGeo = buildDryCanopySmoothGeometry();

  const pineLowGeo = buildPineTreeLowGeometry();
  const roundLowGeo = buildRoundTreeLowGeometry();
  const dryLowGeo = buildDryTreeLowGeometry();

  const rockSingleSmoothGeo = buildRockSingleSmoothGeometry();
  const rockClusterSmoothGeo = buildRockClusterSmoothGeometry();
  const rockCragSmoothGeo = buildRockCragSmoothGeometry();
  const rockSingleLowGeo = buildRockSingleLowGeometry();
  const rockClusterLowGeo = buildRockClusterLowGeometry();
  const rockCragLowGeo = buildRockCragLowGeometry();

  const bushSmoothGeo = buildBushSmoothGeometry();
  const bushLowGeo = buildBushLowGeometry();

  const windUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 1 },
  };

  const applyWindShader = (mat) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = windUniforms.uTime;
      shader.uniforms.uWindStrength = windUniforms.uWindStrength;
      shader.vertexShader =
        `uniform float uTime;\nuniform float uWindStrength;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float swayMask = smoothstep(1.2, 4.6, position.y);
           #ifdef USE_INSTANCING
             vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
             float phase = instOrigin.x * 0.17 + instOrigin.z * 0.13;
           #else
             float phase = 0.0;
           #endif
           float gust = sin(uTime * 1.95 + phase) + sin(uTime * 3.1 + phase * 1.7) * 0.35;
           transformed.x += gust * 0.10 * swayMask * uWindStrength;
           transformed.z += cos(uTime * 1.6 + phase * 0.8) * 0.065 * swayMask * uWindStrength;`
        );
    };
  };

  const barkTex = getProceduralTexture('bark');
  const rockTex = getProceduralTexture('rock');
  const foliageTex = getProceduralTexture('foliageBough');
  const pineTex = getProceduralTexture('pineBough');

  // Shared PBR (Med/High) and Lambert (Low) materials
  const barkPbrMat = new THREE.MeshStandardMaterial({
    map: barkTex,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
  });
  applyWindShader(barkPbrMat);
  const barkLowMat = new THREE.MeshLambertMaterial({
    map: barkTex,
    vertexColors: true,
  });

  const makeFoliageMats = (tex) => {
    const pbr = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.38,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.0,
    });
    applyWindShader(pbr);
    const low = new THREE.MeshLambertMaterial({
      map: tex,
      alphaTest: 0.38,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    const depth = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: tex,
      alphaTest: 0.38,
    });
    return { pbr, low, depth };
  };

  const pineCanopyMats = makeFoliageMats(pineTex);
  const leafCanopyMats = makeFoliageMats(foliageTex);

  const farTreePbrMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.89,
    metalness: 0.0,
  });
  const farTreeLowMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
  });

  const bushPbrMat = new THREE.MeshStandardMaterial({
    map: foliageTex,
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
  });
  const bushLowMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
  });

  const rockPbrMat = new THREE.MeshStandardMaterial({
    map: rockTex,
    vertexColors: true,
    roughness: 0.91,
    metalness: 0.02,
  });
  const rockLowMat = new THREE.MeshLambertMaterial({
    map: rockTex,
    vertexColors: true,
  });

  const treeLodChunks = [
    ...createLodTreeChunks(
      scene,
      pineTrunkGeo,
      pineCanopyGeo,
      pineLowGeo,
      barkPbrMat,
      barkLowMat,
      pineCanopyMats.pbr,
      pineCanopyMats.low,
      farTreePbrMat,
      farTreeLowMat,
      pineCanopyMats.depth,
      pines
    ),
    ...createLodTreeChunks(
      scene,
      roundTrunkGeo,
      roundCanopyGeo,
      roundLowGeo,
      barkPbrMat,
      barkLowMat,
      leafCanopyMats.pbr,
      leafCanopyMats.low,
      farTreePbrMat,
      farTreeLowMat,
      leafCanopyMats.depth,
      roundTrees
    ),
    ...createLodTreeChunks(
      scene,
      dryTrunkGeo,
      dryCanopyGeo,
      dryLowGeo,
      barkPbrMat,
      barkLowMat,
      leafCanopyMats.pbr,
      leafCanopyMats.low,
      farTreePbrMat,
      farTreeLowMat,
      leafCanopyMats.depth,
      dryTrees
    ),
  ];

  const rockLodChunks = [
    ...createLodPairChunks(scene, rockSingleSmoothGeo, rockSingleLowGeo, rockPbrMat, rockLowMat, rockPbrMat, rockLowMat, rocksSingle, { castShadow: false, receiveShadow: true }),
    ...createLodPairChunks(scene, rockClusterSmoothGeo, rockClusterLowGeo, rockPbrMat, rockLowMat, rockPbrMat, rockLowMat, rocksCluster, { castShadow: false, receiveShadow: true }),
    ...createLodPairChunks(scene, rockCragSmoothGeo, rockCragLowGeo, rockPbrMat, rockLowMat, rockPbrMat, rockLowMat, rocksCrag, { castShadow: false, receiveShadow: true }),
  ];

  const bushLodChunks = createLodPairChunks(
    scene,
    bushSmoothGeo,
    bushLowGeo,
    bushPbrMat,
    bushLowMat,
    bushLowMat,
    bushLowMat,
    bushes,
    { castShadow: false, receiveShadow: false }
  );

  const chunkHalfDiag = CHUNK_SIZE * 0.72;
  const _cullSphere = new THREE.Sphere();
  const shadowChunkDist = 22 + chunkHalfDiag;
  let treeCullDist = 92 + chunkHalfDiag;
  let nearLodDist = 52 + chunkHalfDiag;
  let smallPropCullDist = 48 + chunkHalfDiag;
  let shadowsEnabled = true;
  let forceLow = false;
  let lastPx = 0;
  let lastPz = 0;
  let lastAlt = 0;
  /** @type {THREE.Frustum | null} */
  let lastFrustum = null;

  return {
    treePlacements,

    setWindEnabled(enabled) {
      windUniforms.uWindStrength.value = enabled ? 1.0 : 0.0;
    },

    setGraphicsPreset(presetId) {
      const cfg = getGraphicsConfig(presetId);
      shadowsEnabled = Boolean(cfg.shadows);
      forceLow = cfg.id === 'low';
      windUniforms.uWindStrength.value = cfg.treeSway ? 1.0 : 0.0;
      treeCullDist = cfg.natureCullDist + chunkHalfDiag;
      nearLodDist = (cfg.natureNearDist ?? 52) + chunkHalfDiag;
      smallPropCullDist = cfg.smallPropCullDist + chunkHalfDiag;

      for (let i = 0; i < treeLodChunks.length; i += 1) {
        const c = treeLodChunks[i];
        c.nearTrunks.material = forceLow ? c.trunkLowMat : c.trunkPbrMat;
        c.nearCanopies.material = forceLow ? c.canopyLowMat : c.canopyPbrMat;
        c.farMesh.material = forceLow ? c.farLowMat : c.farPbrMat;
      }
      for (let i = 0; i < rockLodChunks.length; i += 1) {
        const c = rockLodChunks[i];
        c.nearMesh.material = forceLow ? c.nearLowMat : c.nearPbrMat;
        c.farMesh.material = forceLow ? c.farLowMat : c.farPbrMat;
      }
      for (let i = 0; i < bushLodChunks.length; i += 1) {
        const c = bushLodChunks[i];
        c.nearMesh.material = forceLow ? c.nearLowMat : c.nearPbrMat;
        c.farMesh.material = forceLow ? c.farLowMat : c.farPbrMat;
      }

      this.updateVisibility(lastPx, lastPz, lastAlt, lastFrustum);
    },

    update(elapsedTime) {
      windUniforms.uTime.value = elapsedTime;
    },

    /**
     * Updates distance + camera frustum culling, near/far LOD switching, and nearby tree shadows.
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

      const airBoost = altitude > 15 ? altitude * 1.35 : 0;
      const treeDist = treeCullDist + airBoost;
      const smallDist = smallPropCullDist + (altitude > 15 ? 25 : 0);
      const allowShadows = shadowsEnabled && altitude < 18;
      const allowNearLod = !forceLow && altitude < 30;
      const cullRad = chunkHalfDiag + 8;

      for (let i = 0; i < treeLodChunks.length; i += 1) {
        const c = treeLodChunks[i];
        const d = Math.hypot(c.cx - px, c.cz - pz);
        const vis =
          d < treeDist &&
          (!frustum || frustum.intersectsSphere(_cullSphere.set(c.cx, 3, c.cz, cullRad)));
        const useNear = vis && allowNearLod && d < nearLodDist;
        const cast = vis && allowShadows && d < shadowChunkDist;

        c.nearTrunks.visible = useNear;
        c.nearTrunks.castShadow = cast;
        c.nearCanopies.visible = useNear;
        c.nearCanopies.castShadow = cast;
        c.farMesh.visible = vis && !useNear;
        c.farMesh.castShadow = cast;
      }

      for (let i = 0; i < rockLodChunks.length; i += 1) {
        const c = rockLodChunks[i];
        const d = Math.hypot(c.cx - px, c.cz - pz);
        const vis =
          d < treeDist &&
          (!frustum || frustum.intersectsSphere(_cullSphere.set(c.cx, 2, c.cz, cullRad)));
        const useNear = vis && allowNearLod && d < nearLodDist;
        c.nearMesh.visible = useNear;
        c.farMesh.visible = vis && !useNear;
      }

      for (let i = 0; i < bushLodChunks.length; i += 1) {
        const c = bushLodChunks[i];
        const d = Math.hypot(c.cx - px, c.cz - pz);
        const vis =
          d < smallDist &&
          (!frustum || frustum.intersectsSphere(_cullSphere.set(c.cx, 2, c.cz, cullRad)));
        const useNear = vis && allowNearLod && d < nearLodDist;
        c.nearMesh.visible = useNear;
        c.farMesh.visible = vis && !useNear;
      }
    },

    dispose() {
      pineTrunkGeo.dispose();
      pineCanopyGeo.dispose();
      roundTrunkGeo.dispose();
      roundCanopyGeo.dispose();
      dryTrunkGeo.dispose();
      dryCanopyGeo.dispose();
      pineLowGeo.dispose();
      roundLowGeo.dispose();
      dryLowGeo.dispose();
      rockSingleSmoothGeo.dispose();
      rockClusterSmoothGeo.dispose();
      rockCragSmoothGeo.dispose();
      rockSingleLowGeo.dispose();
      rockClusterLowGeo.dispose();
      rockCragLowGeo.dispose();
      bushSmoothGeo.dispose();
      bushLowGeo.dispose();

      barkPbrMat.dispose();
      barkLowMat.dispose();
      pineCanopyMats.pbr.dispose();
      pineCanopyMats.low.dispose();
      pineCanopyMats.depth.dispose();
      leafCanopyMats.pbr.dispose();
      leafCanopyMats.low.dispose();
      leafCanopyMats.depth.dispose();
      farTreePbrMat.dispose();
      farTreeLowMat.dispose();
      bushPbrMat.dispose();
      bushLowMat.dispose();
      rockPbrMat.dispose();
      rockLowMat.dispose();

      for (const item of treeLodChunks) {
        scene.remove(item.nearTrunks);
        scene.remove(item.nearCanopies);
        scene.remove(item.farMesh);
        item.nearTrunks.dispose();
        item.nearCanopies.dispose();
        item.farMesh.dispose();
      }
      for (const list of [rockLodChunks, bushLodChunks]) {
        for (const item of list) {
          scene.remove(item.nearMesh);
          scene.remove(item.farMesh);
          item.nearMesh.dispose();
          item.farMesh.dispose();
        }
      }
    },
  };
}
