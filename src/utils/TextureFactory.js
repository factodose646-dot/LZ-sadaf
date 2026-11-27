import * as THREE from 'three';

/**
 * Shared procedural CanvasTexture & Toon GradientMap factory (100% offline, zero external files).
 * Textures are compact (256-512px), seamlessly wrapped, mipmapped, with preset-driven anisotropy
 * (1x Low / 4x Medium / 8x High, clamped to GPU max) so surfaces remain crisp at grazing angles.
 */

const textureCache = new Map();
const externalTextures = new Set();
const toonMaterials = new Set();
const smoothOutlineGeoCache = new WeakMap();

let gradient2Step = null;
let gradient4Step = null;
let activeToonSteps = 4;
let hardwareMaxAnisotropy = 2;
let maxAnisotropyCap = 2;

let glowSpriteTex = null;
let blobShadowTex = null;
let rectAoTex = null;
let cloudShadowTex = null;
let cloudSpriteTex = null;

function createPrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Draws a callback at (x, y) plus toroidal wrap offsets so the texture tiles seamlessly.
 */
function drawWrapped(ctx, size, x, y, r, drawFn) {
  for (let ox = -1; ox <= 1; ox += 1) {
    const wx = x + ox * size;
    if (wx + r < 0 || wx - r > size) continue;
    for (let oy = -1; oy <= 1; oy += 1) {
      const wy = y + oy * size;
      if (wy + r < 0 || wy - r > size) continue;
      drawFn(wx, wy);
    }
  }
}

function finalizeTileTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropyCap;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function applyAnisotropyToAllTextures(nextCap) {
  maxAnisotropyCap = nextCap;
  for (const tex of textureCache.values()) {
    if (tex.anisotropy !== maxAnisotropyCap) {
      tex.anisotropy = maxAnisotropyCap;
      tex.needsUpdate = true;
    }
  }
  for (const tex of externalTextures) {
    if (tex.anisotropy !== maxAnisotropyCap) {
      tex.anisotropy = maxAnisotropyCap;
      tex.needsUpdate = true;
    }
  }
}

/**
 * Probing WebGL max anisotropy capability once when the renderer initializes.
 * @param {THREE.WebGLRenderer} renderer
 */
export function configureTextureFactory(renderer) {
  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? 2;
  hardwareMaxAnisotropy = Math.max(1, maxAniso);
  const clamped = Math.min(hardwareMaxAnisotropy, Math.max(1, maxAnisotropyCap));
  applyAnisotropyToAllTextures(clamped);
}

/**
 * Updates anisotropy across all cached procedural & registered GLB textures
 * based on active graphics preset (1x Low, 4x Medium, 8x High, clamped to GPU max).
 * @param {number} requestedAnisotropy
 */
export function setTextureAnisotropy(requestedAnisotropy) {
  const next = Math.max(1, Math.min(hardwareMaxAnisotropy, Math.round(requestedAnisotropy || 1)));
  if (next === maxAnisotropyCap) return;
  applyAnisotropyToAllTextures(next);
}

/**
 * Returns the active texture anisotropy target clamped to device capability.
 * @returns {number}
 */
export function getTargetTextureAnisotropy() {
  return maxAnisotropyCap;
}

/**
 * Registers an external GLB/KTX2 texture so its anisotropy stays synced with graphics presets.
 * @param {THREE.Texture | null | undefined} tex
 */
export function registerExternalTexture(tex) {
  if (!tex || typeof tex !== 'object') return;
  externalTextures.add(tex);
  if (tex.anisotropy !== maxAnisotropyCap) {
    tex.anisotropy = maxAnisotropyCap;
    tex.needsUpdate = true;
  }
}

/**
 * Removes a disposed external texture from the preset anisotropy registry.
 * @param {THREE.Texture | null | undefined} tex
 */
export function unregisterExternalTexture(tex) {
  if (tex) {
    externalTextures.delete(tex);
  }
}

function buildGrassTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(1011);

  if (ctx) {
    ctx.fillStyle = '#e7ecdf';
    ctx.fillRect(0, 0, size, size);

    // Broad soft low-frequency organic clover/moss patches
    for (let i = 0; i < 64; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 16 + rng() * 30;
      const mode = rng();
      drawWrapped(ctx, size, x, y, r, (wx, wy) => {
        const g = ctx.createRadialGradient(wx, wy, 2, wx, wy, r);
        g.addColorStop(
          0,
          mode > 0.62
            ? 'rgba(255,255,244,0.16)'
            : mode > 0.25
              ? 'rgba(176,196,162,0.18)'
              : 'rgba(205,212,168,0.14)'
        );
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Fine organic micro-speckle
    for (let i = 0; i < 220; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 1.0 + rng() * 2.0;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(170,186,154,0.22)' : 'rgba(250,255,242,0.22)';
      drawWrapped(ctx, size, x, y, r + 1, (wx, wy) => {
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Subtle soft grass blade clusters (low contrast so tiling stays natural)
    ctx.lineCap = 'round';
    for (let i = 0; i < 300; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const len = 4 + rng() * 6.5;
      const tilt = (rng() - 0.5) * 3.8;
      ctx.strokeStyle =
        rng() > 0.45 ? 'rgba(182,202,168,0.34)' : 'rgba(252,255,246,0.3)';
      ctx.lineWidth = 1.1 + rng() * 0.9;
      drawWrapped(ctx, size, x, y, len + 2, (wx, wy) => {
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + tilt, wy - len);
        ctx.stroke();
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildSandTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(2022);

  if (ctx) {
    ctx.fillStyle = '#f2ede1';
    ctx.fillRect(0, 0, size, size);

    // Gentle wind-blown dune ripples (seamless sinusoidal bands)
    for (let y = 0; y < size; y += 2) {
      const wave = Math.sin((y / size) * Math.PI * 4) * 0.5 + 0.5;
      ctx.fillStyle = `rgba(216, 200, 168, ${(0.04 + wave * 0.09).toFixed(3)})`;
      ctx.fillRect(0, y, size, 2);
    }

    // Soft warm & cool sand patches
    for (let i = 0; i < 38; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 14 + rng() * 20;
      drawWrapped(ctx, size, x, y, r, (wx, wy) => {
        const g = ctx.createRadialGradient(wx, wy, 2, wx, wy, r);
        g.addColorStop(0, rng() > 0.5 ? 'rgba(222,206,174,0.15)' : 'rgba(255,253,246,0.15)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Soft pebbles & grains
    for (let i = 0; i < 320; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 0.8 + rng() * 1.8;
      ctx.fillStyle = rng() > 0.45 ? 'rgba(198,182,152,0.32)' : 'rgba(255,252,244,0.36)';
      drawWrapped(ctx, size, x, y, r + 1, (wx, wy) => {
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildDirtPathTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(3033);

  if (ctx) {
    ctx.fillStyle = '#e6ddd0';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 65; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 12 + rng() * 22;
      drawWrapped(ctx, size, x, y, r, (wx, wy) => {
        const g = ctx.createRadialGradient(wx, wy, 1, wx, wy, r);
        g.addColorStop(0, rng() > 0.45 ? 'rgba(182,160,134,0.18)' : 'rgba(255,248,236,0.14)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Subtle wheel/foot trail streaks
    for (let i = 0; i < 24; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const len = 18 + rng() * 26;
      const ang = (rng() - 0.5) * 0.4;
      ctx.strokeStyle = 'rgba(166,144,118,0.15)';
      ctx.lineWidth = 2 + rng() * 2;
      drawWrapped(ctx, size, x, y, len, (wx, wy) => {
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + Math.cos(ang) * len, wy + Math.sin(ang) * len);
        ctx.stroke();
      });
    }

    // Small scattered pebbles & path-edge gravel
    for (let i = 0; i < 260; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 0.9 + rng() * 2.8;
      const tone = rng();
      ctx.fillStyle =
        tone < 0.35
          ? 'rgba(134,120,104,0.42)'
          : tone < 0.7
            ? 'rgba(176,162,144,0.36)'
            : 'rgba(232,222,208,0.38)';
      drawWrapped(ctx, size, x, y, r + 1, (wx, wy) => {
        ctx.beginPath();
        ctx.ellipse(wx, wy, r * 1.25, r * 0.82, rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildWoodPlanksTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(4044);

  if (ctx) {
    ctx.fillStyle = '#e8dfd4';
    ctx.fillRect(0, 0, size, size);

    const plankCount = 4;
    const plankH = size / plankCount;
    for (let p = 0; p < plankCount; p += 1) {
      const y0 = p * plankH;
      const shade = 224 + Math.floor((rng() - 0.5) * 20);
      ctx.fillStyle = `rgb(${shade}, ${shade - 8}, ${shade - 18})`;
      ctx.fillRect(0, y0, size, plankH);

      // Soft wood grain streaks
      for (let g = 0; g < 18; g += 1) {
        const gy = y0 + 4 + rng() * (plankH - 8);
        ctx.strokeStyle = rng() > 0.5 ? 'rgba(148,122,96,0.2)' : 'rgba(255,248,238,0.18)';
        ctx.lineWidth = 1.1 + rng() * 1.4;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.bezierCurveTo(size * 0.33, gy + (rng() - 0.5) * 6, size * 0.66, gy + (rng() - 0.5) * 6, size, gy);
        ctx.stroke();
      }

      // Subtle wood knot
      if (rng() > 0.35) {
        const kx = 24 + rng() * (size - 48);
        const ky = y0 + 14 + rng() * (plankH - 28);
        ctx.fillStyle = 'rgba(116, 90, 66, 0.22)';
        ctx.beginPath();
        ctx.ellipse(kx, ky, 7, 3.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Plank edge highlight + dark seam groove
      ctx.fillStyle = 'rgba(255, 250, 242, 0.2)';
      ctx.fillRect(0, y0 + 2, size, 2);
      ctx.fillStyle = 'rgba(92, 72, 52, 0.32)';
      ctx.fillRect(0, y0, size, 2);

      // Subtle staggered vertical board joint & nail dots
      const jointX = ((p * 97 + 42) % (size - 32)) + 16;
      ctx.fillStyle = 'rgba(92, 72, 52, 0.24)';
      ctx.fillRect(jointX, y0, 2, plankH);
      ctx.fillStyle = 'rgba(65, 58, 54, 0.35)';
      ctx.fillRect(jointX - 5, y0 + 9, 2, 2);
      ctx.fillRect(jointX - 5, y0 + plankH - 11, 2, 2);
    }

    // Subtle edge weathering & grime patches
    for (let i = 0; i < 18; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 12 + rng() * 18;
      drawWrapped(ctx, size, x, y, r, (wx, wy) => {
        const g = ctx.createRadialGradient(wx, wy, 1, wx, wy, r);
        g.addColorStop(0, 'rgba(98, 82, 64, 0.10)');
        g.addColorStop(1, 'rgba(98, 82, 64, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildRoofTilesTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(5055);

  if (ctx) {
    ctx.fillStyle = '#e6e4e2';
    ctx.fillRect(0, 0, size, size);

    const rows = 4;
    const cols = 4;
    const rowH = size / rows;
    const colW = size / cols;

    for (let r = 0; r < rows; r += 1) {
      const y = r * rowH;
      const offset = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c += 1) {
        const x = c * colW + offset;
        const v = 224 + Math.floor((rng() - 0.5) * 24);
        ctx.fillStyle = `rgb(${v}, ${v - 2}, ${v - 5})`;
        ctx.fillRect(x + 1, y + 1, colW - 2, rowH - 3);
        // Subtle vertical ridge & tile curvature
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(x + 3, y + 2, colW - 6, 4);
        ctx.fillStyle = 'rgba(84,78,76,0.14)';
        ctx.fillRect(x + colW - 4, y + 2, 3, rowH - 5);
      }
      ctx.fillStyle = 'rgba(64, 60, 62, 0.28)';
      ctx.fillRect(0, y + rowH - 3, size, 3);
    }

    // Subtle weathered lichen/grime flecks
    for (let i = 0; i < 28; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 6 + rng() * 14;
      drawWrapped(ctx, size, x, y, r, (wx, wy) => {
        const g = ctx.createRadialGradient(wx, wy, 1, wx, wy, r);
        g.addColorStop(0, 'rgba(92, 96, 82, 0.11)');
        g.addColorStop(1, 'rgba(92, 96, 82, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildWallPlasterTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(6066);

  if (ctx) {
    ctx.fillStyle = '#f1eee7';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 65; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 14 + rng() * 24;
      drawWrapped(ctx, size, x, y, r, (wx, wy) => {
        const g = ctx.createRadialGradient(wx, wy, 2, wx, wy, r);
        g.addColorStop(0, rng() > 0.45 ? 'rgba(202,195,184,0.16)' : 'rgba(255,255,255,0.14)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Vertical subtle rain-streak weathering & grime
    for (let i = 0; i < 20; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const len = 18 + rng() * 34;
      ctx.strokeStyle = 'rgba(138, 132, 122, 0.11)';
      ctx.lineWidth = 2 + rng() * 3;
      drawWrapped(ctx, size, x, y, len, (wx, wy) => {
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + (rng() - 0.5) * 2, wy + len);
        ctx.stroke();
      });
    }

    // Fine mineral flecks
    for (let i = 0; i < 200; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 0.8 + rng() * 1.4;
      ctx.fillStyle = 'rgba(160,154,145,0.2)';
      drawWrapped(ctx, size, x, y, r + 1, (wx, wy) => {
        ctx.fillRect(wx, wy, r, r);
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildWallBrickTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(6177);

  if (ctx) {
    // Soft pale mortar background (neutral so vertex color tint controls wall hue)
    ctx.fillStyle = '#c8c3bc';
    ctx.fillRect(0, 0, size, size);

    const rows = 8;
    const cols = 4;
    const rowH = size / rows;
    const colW = size / cols;

    for (let r = 0; r < rows; r += 1) {
      const y = r * rowH;
      const offset = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c += 1) {
        const x = c * colW + offset;
        const v = 224 + Math.floor((rng() - 0.5) * 28);
        const warm = Math.floor(rng() * 10);
        ctx.fillStyle = `rgb(${Math.min(255, v + warm)}, ${v - 2}, ${v - 8})`;
        ctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
        // Top highlight edge
        ctx.fillStyle = 'rgba(255, 252, 245, 0.2)';
        ctx.fillRect(x + 3, y + 2, colW - 6, 2);
        // Bottom brick shadow edge
        ctx.fillStyle = 'rgba(72, 64, 58, 0.22)';
        ctx.fillRect(x + 2, y + rowH - 4, colW - 4, 2);
      }
    }

    // Subtle weathered grime blotches
    for (let i = 0; i < 32; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const rad = 10 + rng() * 18;
      drawWrapped(ctx, size, x, y, rad, (wx, wy) => {
        const g = ctx.createRadialGradient(wx, wy, 1, wx, wy, rad);
        g.addColorStop(0, 'rgba(92, 86, 78, 0.14)');
        g.addColorStop(1, 'rgba(92, 86, 78, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(wx, wy, rad, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildBarkTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(6288);

  if (ctx) {
    ctx.fillStyle = '#ddd3c8';
    ctx.fillRect(0, 0, size, size);

    // Vertical fibrous bark ridges
    for (let i = 0; i < 42; i += 1) {
      const x = rng() * size;
      const w = 3 + rng() * 7;
      ctx.fillStyle = rng() > 0.45 ? 'rgba(138, 114, 92, 0.26)' : 'rgba(248, 240, 228, 0.22)';
      drawWrapped(ctx, size, x, 0, w + 2, (wx) => {
        ctx.fillRect(wx, 0, w, size);
      });
    }

    // Deep vertical bark fissures (wavy organic lines wrapping vertically)
    ctx.lineCap = 'round';
    for (let i = 0; i < 38; i += 1) {
      const x0 = rng() * size;
      const y0 = rng() * size;
      const len = 36 + rng() * 68;
      const sway = (rng() - 0.5) * 10;
      ctx.strokeStyle = 'rgba(72, 54, 40, 0.34)';
      ctx.lineWidth = 1.4 + rng() * 2.2;
      drawWrapped(ctx, size, x0, y0, len, (wx, wy) => {
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.quadraticCurveTo(wx + sway, wy + len * 0.5, wx + sway * 0.3, wy + len);
        ctx.stroke();
      });
    }

    // Subtle knots & lichen flecks
    for (let i = 0; i < 18; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const rx = 3 + rng() * 4;
      const ry = 6 + rng() * 8;
      ctx.fillStyle = rng() > 0.28 ? 'rgba(84, 62, 46, 0.28)' : 'rgba(116, 138, 92, 0.22)';
      drawWrapped(ctx, size, x, y, ry + 2, (wx, wy) => {
        ctx.beginPath();
        ctx.ellipse(wx, wy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildRockTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(7077);

  if (ctx) {
    ctx.fillStyle = '#e5e7ea';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 48; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const rx = 14 + rng() * 26;
      const ry = 10 + rng() * 18;
      const shade = rng() > 0.48 ? 'rgba(165,172,180,0.22)' : 'rgba(255,255,255,0.18)';
      ctx.fillStyle = shade;
      drawWrapped(ctx, size, x, y, Math.max(rx, ry), (wx, wy) => {
        ctx.beginPath();
        ctx.ellipse(wx, wy, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Fine mineral grit
    for (let i = 0; i < 180; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 1.0 + rng() * 2.2;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(128,136,144,0.22)' : 'rgba(250,252,255,0.2)';
      drawWrapped(ctx, size, x, y, r + 2, (wx, wy) => {
        ctx.fillRect(wx, wy, r, r);
      });
    }

    // Crisp hairline mineral facets
    ctx.strokeStyle = 'rgba(116, 124, 134, 0.26)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 22; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const dx = (rng() - 0.5) * 48;
      const dy = (rng() - 0.5) * 38;
      drawWrapped(ctx, size, x, y, 52, (wx, wy) => {
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + dx, wy + dy);
        ctx.stroke();
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildMetalTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(8088);

  if (ctx) {
    ctx.fillStyle = '#ebeff3';
    ctx.fillRect(0, 0, size, size);

    // Soft brushed sheen bands
    for (let i = 0; i < 44; i += 1) {
      const y = rng() * size;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(165,176,188,0.18)';
      ctx.fillRect(0, y, size, 1.5 + rng() * 4);
    }

    // Crisp panel seam, straps, rust flecks & corner rivets
    ctx.strokeStyle = 'rgba(112, 124, 138, 0.28)';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(4, 4, size - 8, size - 8);
    ctx.fillStyle = 'rgba(154, 102, 68, 0.16)';
    for (let i = 0; i < 22; i += 1) {
      const rx = rng() * size;
      const ry = rng() * size;
      const rad = 8 + rng() * 14;
      drawWrapped(ctx, size, rx, ry, rad, (wx, wy) => {
        const g = ctx.createRadialGradient(wx, wy, 2, wx, wy, rad);
        g.addColorStop(0, 'rgba(154, 102, 68, 0.18)');
        g.addColorStop(1, 'rgba(154, 102, 68, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(wx, wy, rad, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.fillStyle = 'rgba(116, 128, 142, 0.45)';
    for (const [rx, ry] of [[16, 16], [size - 16, 16], [16, size - 16], [size - 16, size - 16]]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 4.0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return finalizeTileTexture(canvas);
}

function buildClothWeaveTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(9101);

  if (ctx) {
    ctx.fillStyle = '#eceff3';
    ctx.fillRect(0, 0, size, size);

    // Crisp ripstop / twill cross-weave grid
    for (let i = 0; i < size; i += 6) {
      const strong = i % 24 === 0;
      ctx.fillStyle = strong ? 'rgba(130, 140, 156, 0.16)' : 'rgba(165, 175, 190, 0.09)';
      ctx.fillRect(i, 0, 1.5, size);
      ctx.fillRect(0, i, size, 1.5);
    }

    // Soft organic fiber tone variation
    for (let i = 0; i < 140; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 8 + rng() * 18;
      drawWrapped(ctx, size, x, y, r, (wx, wy) => {
        const g = ctx.createRadialGradient(wx, wy, 2, wx, wy, r);
        g.addColorStop(0, rng() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(120,130,148,0.07)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Double-needle tailoring seam & crisp stitches
    ctx.strokeStyle = 'rgba(95, 106, 122, 0.24)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(0, 124);
    ctx.lineTo(size, 124);
    ctx.moveTo(0, 134);
    ctx.lineTo(size, 134);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  return finalizeTileTexture(canvas);
}

function buildClothCamoTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(9202);

  if (ctx) {
    ctx.fillStyle = '#e5e8e2';
    ctx.fillRect(0, 0, size, size);

    // Organic camo blotches (seamless toroidal wrap)
    const shades = [
      'rgba(122, 132, 118, 0.34)',
      'rgba(164, 170, 156, 0.28)',
      'rgba(96, 106, 94, 0.32)',
      'rgba(255, 255, 248, 0.22)',
    ];
    for (let i = 0; i < 42; i += 1) {
      const x = rng() * size;
      const y = rng() * size;
      const rx = 20 + rng() * 34;
      const ry = 14 + rng() * 24;
      const rot = rng() * Math.PI;
      const col = shades[i % shades.length];
      drawWrapped(ctx, size, x, y, Math.max(rx, ry) + 4, (wx, wy) => {
        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(rot);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }

    // Ripstop fabric overlay
    for (let i = 0; i < size; i += 6) {
      const strong = i % 24 === 0;
      ctx.fillStyle = strong ? 'rgba(90, 98, 86, 0.16)' : 'rgba(130, 138, 126, 0.09)';
      ctx.fillRect(i, 0, 1.5, size);
      ctx.fillRect(0, i, size, 1.5);
    }

    // Subtle pocket seam stitch
    ctx.strokeStyle = 'rgba(72, 80, 72, 0.26)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(0, 128);
    ctx.lineTo(size, 128);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  return finalizeTileTexture(canvas);
}

function buildClothStitchTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#eff2f6';
    ctx.fillRect(0, 0, size, size);

    // Fine diagonal twill weave
    ctx.strokeStyle = 'rgba(145, 156, 174, 0.13)';
    ctx.lineWidth = 1.4;
    for (let i = -size; i < size * 2; i += 8) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.stroke();
    }

    // Vertical panel seam + double stitch
    ctx.fillStyle = 'rgba(110, 122, 140, 0.14)';
    ctx.fillRect(124, 0, 8, size);
    ctx.fillRect(0, 124, size, 6);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(120, 0);
    ctx.lineTo(120, size);
    ctx.moveTo(136, 0);
    ctx.lineTo(136, size);
    ctx.moveTo(0, 118);
    ctx.lineTo(size, 118);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(84, 96, 114, 0.28)';
    ctx.beginPath();
    ctx.moveTo(0, 134);
    ctx.lineTo(size, 134);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  return finalizeTileTexture(canvas);
}

function buildVestPouchTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#e4e7ec';
    ctx.fillRect(0, 0, size, size);

    // Heavy Cordura nylon weave
    for (let y = 0; y < size; y += 5) {
      ctx.fillStyle = y % 10 === 0 ? 'rgba(90, 98, 112, 0.14)' : 'rgba(255, 255, 255, 0.09)';
      ctx.fillRect(0, y, size, 1.5);
    }
    for (let x = 0; x < size; x += 5) {
      ctx.fillStyle = 'rgba(100, 108, 122, 0.09)';
      ctx.fillRect(x, 0, 1.5, size);
    }

    // Horizontal MOLLE webbing straps + bar-tack stitching + pouch flaps
    for (let row = 24; row < size; row += 64) {
      ctx.fillStyle = 'rgba(72, 80, 94, 0.24)';
      ctx.fillRect(0, row, size, 22);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.fillRect(0, row + 2, size, 3);

      ctx.fillStyle = 'rgba(54, 62, 74, 0.36)';
      for (let col = 16; col < size; col += 48) {
        ctx.fillRect(col, row - 2, 5, 26);
      }
    }

    // Pouch divider outline & velcro/stitch edge
    ctx.strokeStyle = 'rgba(60, 68, 82, 0.34)';
    ctx.lineWidth = 2.4;
    ctx.strokeRect(8, 8, 112, 112);
    ctx.strokeRect(136, 8, 112, 112);
    ctx.strokeRect(8, 136, 112, 112);
    ctx.strokeRect(136, 136, 112, 112);
  }
  return finalizeTileTexture(canvas);
}

function finalizeDataTexture(data, size, colorSpace) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropyCap;
  tex.colorSpace = colorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Samples seamless toroidal bilinear value noise on a power-of-two period grid.
 */
function buildPeriodicGrid(period, rng) {
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i += 1) {
    grid[i] = rng();
  }
  return grid;
}

function samplePeriodicGrid(grid, period, u, v) {
  const mask = period - 1;
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x) & mask;
  const y0 = Math.floor(y) & mask;
  const x1 = (x0 + 1) & mask;
  const y1 = (y0 + 1) & mask;
  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = grid[y0 * period + x0];
  const n10 = grid[y0 * period + x1];
  const n01 = grid[y1 * period + x0];
  const n11 = grid[y1 * period + x1];
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

let cachedPbrHeightFields = null;

/**
 * Lazily builds shared 512x512 toroidal heightfields so grass/soil/rock albedo, roughness,
 * and tangent-space normal maps share physically correlated micro-relief with zero tile seams.
 */
function getSharedTerrainHeightFields() {
  if (cachedPbrHeightFields) return cachedPbrHeightFields;

  const size = 512;
  const count = size * size;
  const rng = createPrng(99173);

  const g8 = buildPeriodicGrid(8, rng);
  const g16 = buildPeriodicGrid(16, rng);
  const g32 = buildPeriodicGrid(32, rng);
  const g64 = buildPeriodicGrid(64, rng);
  const g128 = buildPeriodicGrid(128, rng);
  const g256 = buildPeriodicGrid(256, rng);

  const grassH = new Float32Array(count);
  const dirtH = new Float32Array(count);
  const rockH = new Float32Array(count);
  const sandH = new Float32Array(count);
  const combinedH = new Float32Array(count);

  const invSize = 1 / size;
  for (let y = 0; y < size; y += 1) {
    const v = y * invSize;
    const row = y * size;
    for (let x = 0; x < size; x += 1) {
      const u = x * invSize;
      const idx = row + x;

      const n8 = samplePeriodicGrid(g8, 8, u, v);
      const n16 = samplePeriodicGrid(g16, 16, u, v);
      const n32 = samplePeriodicGrid(g32, 32, u, v);
      const n64 = samplePeriodicGrid(g64, 64, u, v);
      const n128 = samplePeriodicGrid(g128, 128, u, v);
      const n256 = samplePeriodicGrid(g256, 256, u, v);

      // Directional blade/turf micro-streaks (seamless integer period)
      const bladeWave =
        Math.sin((u * 28 + v * 12 + n16 * 1.8) * Math.PI * 2) * 0.5 +
        Math.cos((u * 14 - v * 34 + n32 * 2.1) * Math.PI * 2) * 0.5;

      const gh = n8 * 0.24 + n16 * 0.22 + n32 * 0.20 + n64 * 0.16 + n128 * 0.12 + bladeWave * 0.06;
      const dh = n8 * 0.28 + n16 * 0.22 + n32 * 0.18 + n64 * 0.15 + n128 * 0.11 + n256 * 0.06;
      // Fractured strata / ridged rock noise
      const ridge1 = 1 - Math.abs(n16 * 2 - 1);
      const ridge2 = 1 - Math.abs(n64 * 2 - 1);
      const rh = n8 * 0.18 + ridge1 * 0.34 + ridge2 * 0.28 + n128 * 0.14 + n256 * 0.06;
      // Gentle coastal sand wind ripples
      const ripple = Math.sin((v * 10 + u * 2 + n8 * 1.4) * Math.PI * 2) * 0.5 + 0.5;
      const sh = ripple * 0.36 + n16 * 0.28 + n64 * 0.22 + n256 * 0.14;

      grassH[idx] = Math.max(0, Math.min(1, gh));
      dirtH[idx] = Math.max(0, Math.min(1, dh));
      rockH[idx] = Math.max(0, Math.min(1, rh));
      sandH[idx] = Math.max(0, Math.min(1, sh));
      combinedH[idx] = Math.max(0, Math.min(1, gh * 0.48 + dh * 0.32 + rh * 0.20));
    }
  }

  // Stamp seamless scattered gravel/pebbles into dirt & rock heightfields
  for (let i = 0; i < 420; i += 1) {
    const px = Math.floor(rng() * size);
    const py = Math.floor(rng() * size);
    const rad = 1 + Math.floor(rng() * 3.2);
    const boost = (rng() > 0.35 ? 1 : -0.6) * (0.14 + rng() * 0.16);
    const radSq = rad * rad;
    for (let dy = -rad; dy <= rad; dy += 1) {
      const wy = (py + dy + size) & 511;
      const row = wy * size;
      for (let dx = -rad; dx <= rad; dx += 1) {
        const dSq = dx * dx + dy * dy;
        if (dSq > radSq) continue;
        const wx = (px + dx + size) & 511;
        const falloff = 1 - dSq / (radSq + 0.5);
        const idx = row + wx;
        dirtH[idx] = Math.max(0, Math.min(1, dirtH[idx] + boost * falloff));
        rockH[idx] = Math.max(0, Math.min(1, rockH[idx] + boost * 1.15 * falloff));
        combinedH[idx] = Math.max(0, Math.min(1, combinedH[idx] + boost * 0.7 * falloff));
      }
    }
  }

  cachedPbrHeightFields = { size, grassH, dirtH, rockH, sandH, combinedH };
  return cachedPbrHeightFields;
}

function buildTerrainGrassPbrTexture() {
  const { size, grassH } = getSharedTerrainHeightFields();
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < grassH.length; i += 1) {
    const h = grassH[i];
    // Natural low-saturation olive/earth variation (multiplies cleanly with biome vertex colors)
    const dryMix = Math.max(0, Math.min(1, (h - 0.56) * 2.1));
    const crevice = 0.74 + h * 0.32;
    const r = Math.min(255, Math.round((186 + dryMix * 26) * crevice));
    const g = Math.min(255, Math.round((198 + (0.5 - Math.abs(h - 0.5)) * 16) * crevice));
    const b = Math.min(255, Math.round((162 + dryMix * 10) * crevice));
    const o = i * 4;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = 255;
  }
  return finalizeDataTexture(data, size, THREE.SRGBColorSpace);
}

function buildTerrainDirtPbrTexture() {
  const { size, dirtH } = getSharedTerrainHeightFields();
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < dirtH.length; i += 1) {
    const h = dirtH[i];
    const shade = 0.72 + h * 0.36;
    const pebbleHighlight = h > 0.72 ? (h - 0.72) * 42 : 0;
    const o = i * 4;
    data[o] = Math.min(255, Math.round(208 * shade + pebbleHighlight));
    data[o + 1] = Math.min(255, Math.round(188 * shade + pebbleHighlight));
    data[o + 2] = Math.min(255, Math.round(162 * shade + pebbleHighlight));
    data[o + 3] = 255;
  }
  return finalizeDataTexture(data, size, THREE.SRGBColorSpace);
}

function buildTerrainRockPbrTexture() {
  const { size, rockH } = getSharedTerrainHeightFields();
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < rockH.length; i += 1) {
    const h = rockH[i];
    const shade = 0.62 + h * 0.5;
    const o = i * 4;
    data[o] = Math.min(255, Math.round(196 * shade));
    data[o + 1] = Math.min(255, Math.round(198 * shade));
    data[o + 2] = Math.min(255, Math.round(194 * shade));
    data[o + 3] = 255;
  }
  return finalizeDataTexture(data, size, THREE.SRGBColorSpace);
}

function buildTerrainSandPbrTexture() {
  const { size, sandH } = getSharedTerrainHeightFields();
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < sandH.length; i += 1) {
    const h = sandH[i];
    const shade = 0.82 + h * 0.22;
    const o = i * 4;
    data[o] = Math.min(255, Math.round(234 * shade));
    data[o + 1] = Math.min(255, Math.round(224 * shade));
    data[o + 2] = Math.min(255, Math.round(198 * shade));
    data[o + 3] = 255;
  }
  return finalizeDataTexture(data, size, THREE.SRGBColorSpace);
}

function buildTerrainRoughnessPbrTexture() {
  const { size, grassH, dirtH, rockH } = getSharedTerrainHeightFields();
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < grassH.length; i += 1) {
    const gh = grassH[i];
    const dh = dirtH[i];
    const rh = rockH[i];
    // R = micro-AO (crevices slightly darker), G = grass roughness (0.74..0.95), B = soil/rock roughness (0.68..0.97)
    const microAo = 0.78 + (gh * 0.55 + dh * 0.45) * 0.22;
    const grassRough = 0.94 - gh * 0.18;
    const soilRockRough = 0.96 - (dh * 0.45 + rh * 0.55) * 0.24;
    const o = i * 4;
    data[o] = Math.max(0, Math.min(255, Math.round(microAo * 255)));
    data[o + 1] = Math.max(0, Math.min(255, Math.round(grassRough * 255)));
    data[o + 2] = Math.max(0, Math.min(255, Math.round(soilRockRough * 255)));
    data[o + 3] = 255;
  }
  return finalizeDataTexture(data, size, THREE.NoColorSpace);
}

function buildTerrainNormalPbrTexture() {
  const { size, combinedH } = getSharedTerrainHeightFields();
  const data = new Uint8Array(size * size * 4);
  const mask = size - 1;
  const strength = 3.6;

  for (let y = 0; y < size; y += 1) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    for (let x = 0; x < size; x += 1) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      // 3x3 Sobel gradient with toroidal wrap
      const tl = combinedH[ym * size + xm];
      const tc = combinedH[ym * size + x];
      const tr = combinedH[ym * size + xp];
      const ml = combinedH[y * size + xm];
      const mr = combinedH[y * size + xp];
      const bl = combinedH[yp * size + xm];
      const bc = combinedH[yp * size + x];
      const br = combinedH[yp * size + xp];

      const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * 0.25 * strength;
      const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * 0.25 * strength;

      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const o = (y * size + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      data[o + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, THREE.NoColorSpace);
}

function buildCorrugatedMetalTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(8199);

  if (ctx) {
    ctx.fillStyle = '#d4d8dc';
    ctx.fillRect(0, 0, size, size);

    const ribs = 16;
    const ribW = size / ribs;
    for (let i = 0; i < ribs; i += 1) {
      const x = i * ribW;
      const g = ctx.createLinearGradient(x, 0, x + ribW, 0);
      g.addColorStop(0.0, 'rgba(135, 142, 150, 0.40)');
      g.addColorStop(0.35, 'rgba(248, 250, 252, 0.30)');
      g.addColorStop(0.7, 'rgba(195, 200, 206, 0.14)');
      g.addColorStop(1.0, 'rgba(128, 134, 142, 0.38)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, ribW, size);
    }

    // Horizontal sheet overlap seams + weathered rust flecks
    ctx.fillStyle = 'rgba(92, 86, 80, 0.32)';
    ctx.fillRect(0, 124, size, 4);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.20)';
    ctx.fillRect(0, 128, size, 2);

    for (let i = 0; i < 32; i += 1) {
      const rx = rng() * size;
      const ry = rng() * size;
      const rad = 8 + rng() * 16;
      drawWrapped(ctx, size, rx, ry, rad, (wx, wy) => {
        const rg = ctx.createRadialGradient(wx, wy, 2, wx, wy, rad);
        rg.addColorStop(0, rng() > 0.38 ? 'rgba(138, 92, 62, 0.24)' : 'rgba(104, 108, 100, 0.18)');
        rg.addColorStop(1, 'rgba(138, 92, 62, 0)');
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(wx, wy, rad, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
  return finalizeTileTexture(canvas);
}

function buildFoliageBoughTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(9411);

  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Interior twigs anchoring the leaf spray
    ctx.strokeStyle = 'rgba(94, 78, 58, 0.94)';
    ctx.lineCap = 'round';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(128, 236);
    ctx.quadraticCurveTo(120, 144, 128, 68);
    ctx.moveTo(124, 172);
    ctx.lineTo(60, 112);
    ctx.moveTo(130, 152);
    ctx.lineTo(196, 96);
    ctx.stroke();

    // Layered neutral-tinted organic leaves (multiplied by per-tree vertex/instance color)
    for (let i = 0; i < 105; i += 1) {
      const ang = rng() * Math.PI * 2;
      const dist = Math.pow(rng(), 0.65) * 88;
      const lx = 128 + Math.cos(ang) * dist;
      const ly = 120 + Math.sin(ang) * dist * 0.92;
      const rx = 14 + rng() * 14;
      const ry = 8.5 + rng() * 7.5;
      const rot = ang + (rng() - 0.5) * 0.9;
      const shade = 188 + Math.floor(rng() * 62);
      const warm = Math.floor(rng() * 14);
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.fillStyle = `rgb(${Math.min(255, shade + warm)}, ${Math.min(255, shade + 8)}, ${Math.max(120, shade - 18)})`;
      ctx.beginPath();
      ctx.moveTo(-rx, 0);
      ctx.quadraticCurveTo(0, -ry * 1.15, rx, 0);
      ctx.quadraticCurveTo(0, ry * 1.15, -rx, 0);
      ctx.fill();
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropyCap;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildPineBoughTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rng = createPrng(9522);

  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // Central woody branch spine + side twigs
    ctx.strokeStyle = 'rgba(92, 74, 56, 0.96)';
    ctx.lineCap = 'round';
    ctx.lineWidth = 5.2;
    ctx.beginPath();
    ctx.moveTo(128, 240);
    ctx.lineTo(128, 40);
    ctx.moveTo(128, 184);
    ctx.lineTo(48, 120);
    ctx.moveTo(128, 168);
    ctx.lineTo(208, 104);
    ctx.moveTo(128, 116);
    ctx.lineTo(64, 60);
    ctx.moveTo(128, 104);
    ctx.lineTo(192, 52);
    ctx.stroke();

    // Dense natural evergreen needle fans along twigs
    for (let i = 0; i < 240; i += 1) {
      const t = rng();
      const spineY = 220 - t * 180;
      const spread = (1 - t * 0.55) * 92;
      const cx = 128 + (rng() - 0.5) * spread * 1.7;
      const cy = spineY + (rng() - 0.5) * 26;
      const len = 18 + rng() * 20;
      const dir = (cx < 128 ? -1 : 1) * (0.45 + rng() * 0.75) - Math.PI * 0.5;
      const shade = 180 + Math.floor(rng() * 68);
      ctx.strokeStyle = `rgb(${Math.max(135, shade - 14)}, ${Math.min(255, shade + 10)}, ${Math.max(125, shade - 20)})`;
      ctx.lineWidth = 2.8 + rng() * 2.0;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(dir) * len, cy + Math.sin(dir) * len);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropyCap;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const TEXTURE_BUILDERS = {
  grass: buildGrassTexture,
  sand: buildSandTexture,
  dirtPath: buildDirtPathTexture,
  woodPlanks: buildWoodPlanksTexture,
  roofTiles: buildRoofTilesTexture,
  wallPlaster: buildWallPlasterTexture,
  wallBrick: buildWallBrickTexture,
  bark: buildBarkTexture,
  rock: buildRockTexture,
  metal: buildMetalTexture,
  corrugatedMetal: buildCorrugatedMetalTexture,
  foliageBough: buildFoliageBoughTexture,
  pineBough: buildPineBoughTexture,
  clothWeave: buildClothWeaveTexture,
  clothCamo: buildClothCamoTexture,
  clothStitch: buildClothStitchTexture,
  vestPouch: buildVestPouchTexture,
  terrainGrassPbr: buildTerrainGrassPbrTexture,
  terrainDirtPbr: buildTerrainDirtPbrTexture,
  terrainRockPbr: buildTerrainRockPbrTexture,
  terrainSandPbr: buildTerrainSandPbrTexture,
  terrainRoughnessPbr: buildTerrainRoughnessPbrTexture,
  terrainNormalPbr: buildTerrainNormalPbrTexture,
};

/**
 * Returns a cached procedural tileable texture.
 * @param {'grass'|'sand'|'dirtPath'|'woodPlanks'|'roofTiles'|'wallPlaster'|'wallBrick'|'bark'|'rock'|'metal'|'corrugatedMetal'|'foliageBough'|'pineBough'|'clothWeave'|'clothCamo'|'clothStitch'|'vestPouch'|'terrainGrassPbr'|'terrainDirtPbr'|'terrainRockPbr'|'terrainSandPbr'|'terrainRoughnessPbr'|'terrainNormalPbr'} kind
 * @returns {THREE.CanvasTexture | THREE.DataTexture}
 */
export function getProceduralTexture(kind) {
  let tex = textureCache.get(kind);
  if (!tex) {
    const builder = TEXTURE_BUILDERS[kind];
    tex = builder ? builder() : buildWallPlasterTexture();
    textureCache.set(kind, tex);
  }
  return tex;
}

/**
 * Returns shared stepped DataTexture gradientMap for MeshToonMaterial (2 steps for Low, 4 steps for Med/High).
 * @param {number} [steps=activeToonSteps]
 * @returns {THREE.DataTexture}
 */
export function getToonGradientMap(steps = activeToonSteps) {
  if (steps <= 2) {
    if (!gradient2Step) {
      const data = new Uint8Array([
        118, 118, 118, 255,
        255, 255, 255, 255,
      ]);
      gradient2Step = new THREE.DataTexture(data, 2, 1, THREE.RGBAFormat);
      gradient2Step.minFilter = THREE.NearestFilter;
      gradient2Step.magFilter = THREE.NearestFilter;
      gradient2Step.generateMipmaps = false;
      gradient2Step.colorSpace = THREE.NoColorSpace;
      gradient2Step.needsUpdate = true;
    }
    return gradient2Step;
  }

  if (!gradient4Step) {
    const data = new Uint8Array([
      104, 104, 104, 255,
      166, 166, 166, 255,
      218, 218, 218, 255,
      255, 255, 255, 255,
    ]);
    gradient4Step = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
    gradient4Step.minFilter = THREE.NearestFilter;
    gradient4Step.magFilter = THREE.NearestFilter;
    gradient4Step.generateMipmaps = false;
    gradient4Step.colorSpace = THREE.NoColorSpace;
    gradient4Step.needsUpdate = true;
  }
  return gradient4Step;
}

/**
 * Creates a registered MeshToonMaterial with the active gradientMap and optional cool shadow tint.
 * @param {THREE.MeshToonMaterialParameters} [params]
 * @returns {THREE.MeshToonMaterial}
 */
export function createToonMaterial(params = {}) {
  const mat = new THREE.MeshToonMaterial({
    gradientMap: getToonGradientMap(activeToonSteps),
    ...params,
  });
  toonMaterials.add(mat);
  return mat;
}

/**
 * Removes a MeshToonMaterial from the active registry and disposes it.
 * @param {THREE.MeshToonMaterial} mat
 */
export function disposeToonMaterial(mat) {
  toonMaterials.delete(mat);
  mat.dispose();
}

/**
 * Switches all active MeshToonMaterials between 2-step (Low) and 4-step (Medium/High) gradient maps.
 * @param {number} steps
 */
export function setActiveToonSteps(steps) {
  const normalized = steps <= 2 ? 2 : 4;
  activeToonSteps = normalized;
  const gMap = getToonGradientMap(normalized);
  for (const mat of toonMaterials) {
    if (mat.gradientMap !== gMap) {
      mat.gradientMap = gMap;
    }
  }
}

/**
 * Creates a watertight smooth-normal geometry clone for inverted-hull outlines so sharp-edged
 * boxes/cylinders extrude evenly at corners without gaps. Cached per source geometry.
 * @param {THREE.BufferGeometry} srcGeo
 * @returns {THREE.BufferGeometry}
 */
export function getSmoothOutlineGeometry(srcGeo) {
  let cached = smoothOutlineGeoCache.get(srcGeo);
  if (cached) return cached;

  const geo = srcGeo.clone();
  const posAttr = geo.attributes.position;
  if (!posAttr) {
    smoothOutlineGeoCache.set(srcGeo, geo);
    return geo;
  }

  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }
  const normAttr = geo.attributes.normal;
  const count = posAttr.count;
  const accum = new Map();

  for (let i = 0; i < count; i += 1) {
    const x = Math.round(posAttr.getX(i) * 1000);
    const y = Math.round(posAttr.getY(i) * 1000);
    const z = Math.round(posAttr.getZ(i) * 1000);
    const key = `${x},${y},${z}`;
    let entry = accum.get(key);
    if (!entry) {
      entry = [0, 0, 0];
      accum.set(key, entry);
    }
    entry[0] += normAttr.getX(i);
    entry[1] += normAttr.getY(i);
    entry[2] += normAttr.getZ(i);
  }

  const smoothNormals = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const x = Math.round(posAttr.getX(i) * 1000);
    const y = Math.round(posAttr.getY(i) * 1000);
    const z = Math.round(posAttr.getZ(i) * 1000);
    const entry = accum.get(`${x},${y},${z}`);
    const nx = entry[0];
    const ny = entry[1];
    const nz = entry[2];
    const len = Math.hypot(nx, ny, nz) || 1;
    smoothNormals[i * 3] = nx / len;
    smoothNormals[i * 3 + 1] = ny / len;
    smoothNormals[i * 3 + 2] = nz / len;
  }

  geo.setAttribute('normal', new THREE.BufferAttribute(smoothNormals, 3));
  // Remove unused vertex colors to save GPU memory on outline hull
  if (geo.attributes.color) geo.deleteAttribute('color');
  if (geo.attributes.uv) geo.deleteAttribute('uv');

  smoothOutlineGeoCache.set(srcGeo, geo);
  return geo;
}

/**
 * Creates a BackSide normal-extruded inverted-hull outline material.
 * @param {object} [options]
 * @param {number} [options.thickness=0.028]
 * @param {number} [options.color=0x0f172a]
 * @returns {THREE.MeshBasicMaterial}
 */
export function createOutlineMaterial({ thickness = 0.028, color = 0x0f172a } = {}) {
  const mat = new THREE.MeshBasicMaterial({
    color,
    side: THREE.BackSide,
  });
  mat.userData.uThickness = { value: thickness };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uThickness = mat.userData.uThickness;
    shader.vertexShader =
      `uniform float uThickness;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         transformed += normalize(normal) * uThickness;`
      );
  };
  return mat;
}

/**
 * Returns a soft additive radial glow sprite texture (shared).
 * @returns {THREE.CanvasTexture}
 */
export function getGlowSpriteTexture() {
  if (glowSpriteTex) return glowSpriteTex;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.28, 'rgba(255,255,255,0.68)');
    g.addColorStop(0.65, 'rgba(255,255,255,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  glowSpriteTex = new THREE.CanvasTexture(canvas);
  glowSpriteTex.colorSpace = THREE.SRGBColorSpace;
  return glowSpriteTex;
}

/**
 * Returns a soft dark circular blob contact-shadow texture (shared).
 * @returns {THREE.CanvasTexture}
 */
export function getBlobShadowTexture() {
  if (blobShadowTex) return blobShadowTex;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0, 'rgba(10, 18, 28, 0.55)');
    g.addColorStop(0.55, 'rgba(10, 18, 28, 0.28)');
    g.addColorStop(1, 'rgba(10, 18, 28, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  blobShadowTex = new THREE.CanvasTexture(canvas);
  blobShadowTex.colorSpace = THREE.SRGBColorSpace;
  return blobShadowTex;
}

/**
 * Returns a soft feathered dark rectangular AO contact-shadow texture for building footprints.
 * @returns {THREE.CanvasTexture}
 */
export function getRectAoTexture() {
  if (rectAoTex) return rectAoTex;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const pad = 12;
    ctx.shadowColor = 'rgba(26, 24, 20, 0.36)';
    ctx.shadowBlur = 10;
    ctx.fillStyle = 'rgba(26, 24, 20, 0.30)';
    ctx.fillRect(pad, pad, size - pad * 2, size - pad * 2);
    ctx.shadowBlur = 0;
    ctx.fillRect(pad + 3, pad + 3, size - (pad + 3) * 2, size - (pad + 3) * 2);
  }
  rectAoTex = new THREE.CanvasTexture(canvas);
  rectAoTex.colorSpace = THREE.SRGBColorSpace;
  return rectAoTex;
}

/**
 * Returns a soft drifting cloud shadow oval texture (shared).
 * @returns {THREE.CanvasTexture}
 */
export function getCloudShadowTexture() {
  if (cloudShadowTex) return cloudShadowTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const drawPuff = (cx, cy, r) => {
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
      g.addColorStop(0, 'rgba(18, 34, 54, 0.34)');
      g.addColorStop(0.6, 'rgba(18, 34, 54, 0.14)');
      g.addColorStop(1, 'rgba(18, 34, 54, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    };
    drawPuff(64, 64, 42);
    drawPuff(42, 68, 32);
    drawPuff(86, 66, 30);
  }
  cloudShadowTex = new THREE.CanvasTexture(canvas);
  cloudShadowTex.colorSpace = THREE.SRGBColorSpace;
  return cloudShadowTex;
}

/**
 * Returns a soft layered cumulus cloud sprite texture (100% procedural, zero polygon wedges).
 * @returns {THREE.CanvasTexture}
 */
export function getCloudSpriteTexture() {
  if (cloudSpriteTex) return cloudSpriteTex;
  const w = 128;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);

    const drawSoftPuff = (cx, cy, rx, ry, topAlpha, tintBottom) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, -rx * 0.14, rx * 0.08, 0, 0, rx);
      if (tintBottom) {
        g.addColorStop(0, `rgba(218, 236, 255, ${topAlpha})`);
        g.addColorStop(0.55, `rgba(202, 226, 252, ${topAlpha * 0.58})`);
        g.addColorStop(1, 'rgba(202, 226, 252, 0)');
      } else {
        g.addColorStop(0, `rgba(255, 254, 250, ${topAlpha})`);
        g.addColorStop(0.5, `rgba(246, 251, 255, ${topAlpha * 0.68})`);
        g.addColorStop(1, 'rgba(246, 251, 255, 0)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    // Subtle cool underside puffs
    drawSoftPuff(46, 40, 26, 14, 0.52, true);
    drawSoftPuff(82, 40, 25, 13, 0.5, true);
    drawSoftPuff(64, 42, 32, 15, 0.55, true);

    // Bright warm-white cumulus puffs
    drawSoftPuff(34, 34, 22, 15, 0.82, false);
    drawSoftPuff(92, 35, 21, 14, 0.8, false);
    drawSoftPuff(52, 28, 24, 18, 0.92, false);
    drawSoftPuff(76, 29, 23, 17, 0.9, false);
    drawSoftPuff(64, 24, 25, 18, 0.96, false);
  }
  cloudSpriteTex = new THREE.CanvasTexture(canvas);
  cloudSpriteTex.colorSpace = THREE.SRGBColorSpace;
  return cloudSpriteTex;
}
