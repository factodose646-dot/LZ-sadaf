import * as THREE from 'three';
import { getGraphicsConfig } from '../data/graphicsConfig.js';

const SPARK_POOL_SIZE = 180;
const DUST_POOL_SIZE = 120;

function createSoftParticleTexture(isSpark) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    if (isSpark) {
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(0.28, 'rgba(255, 240, 200, 0.92)');
      grad.addColorStop(0.65, 'rgba(255, 180, 90, 0.35)');
      grad.addColorStop(1, 'rgba(255, 140, 40, 0)');
    } else {
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
      grad.addColorStop(0.45, 'rgba(235, 235, 235, 0.45)');
      grad.addColorStop(1, 'rgba(220, 220, 220, 0)');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createParticleBatch(scene, capacity, initialMaxActive, texture, additive) {
  const positions = new Float32Array(capacity * 3);
  const colors = new Float32Array(capacity * 3);
  const sizes = new Float32Array(capacity);
  const alphas = new Float32Array(capacity);

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const colAttr = new THREE.BufferAttribute(colors, 3);
  const sizeAttr = new THREE.BufferAttribute(sizes, 1);
  const alphaAttr = new THREE.BufferAttribute(alphas, 1);

  posAttr.setUsage(THREE.DynamicDrawUsage);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  sizeAttr.setUsage(THREE.DynamicDrawUsage);
  alphaAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('position', posAttr);
  geo.setAttribute('aColor', colAttr);
  geo.setAttribute('aSize', sizeAttr);
  geo.setAttribute('aAlpha', alphaAttr);
  geo.setDrawRange(0, 0);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: texture },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aAlpha;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float dist = max(1.0, -mvPosition.z);
        gl_PointSize = aSize * (290.0 / dist);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        if (vAlpha <= 0.01) discard;
        vec4 texel = texture2D(uMap, gl_PointCoord);
        float a = texel.a * vAlpha;
        if (a <= 0.01) discard;
        gl_FragColor = vec4(texel.rgb * vColor, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.visible = false;
  points.renderOrder = additive ? 16 : 14;
  scene.add(points);

  const items = new Array(capacity);
  for (let i = 0; i < capacity; i += 1) {
    items[i] = {
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      gravity: 0,
      drag: 0,
      age: 0,
      life: 1,
      startSize: 0.4,
      endSize: 0.1,
      startAlpha: 1,
      r: 1,
      g: 1,
      b: 1,
    };
  }

  return {
    capacity,
    maxActive: Math.min(capacity, initialMaxActive),
    positions,
    colors,
    sizes,
    alphas,
    posAttr,
    colAttr,
    sizeAttr,
    alphaAttr,
    geo,
    mat,
    points,
    items,
    cursor: 0,
    activeCount: 0,
  };
}

/**
 * Zero-allocation pooled 3D particle system for muzzle sparks, bullet impacts,
 * grenade fire/smoke explosions, landing dust bursts, and loot sparkles.
 * Uses compact swap-remove storage + BufferGeometry.setDrawRange(0, activeCount)
 * and distance culling scaled by Graphics tier ('low' | 'medium' | 'high').
 *
 * @param {THREE.Scene} scene
 */
export function createParticleSystem(scene) {
  const sparkTex = createSoftParticleTexture(true);
  const dustTex = createSoftParticleTexture(false);

  const defaultCfg = getGraphicsConfig('medium');
  const sparks = createParticleBatch(
    scene,
    SPARK_POOL_SIZE,
    defaultCfg.maxParticlesSparks,
    sparkTex,
    true
  );
  const dust = createParticleBatch(
    scene,
    DUST_POOL_SIZE,
    defaultCfg.maxParticlesDust,
    dustTex,
    false
  );
  const _color = new THREE.Color();

  let densityScale = defaultCfg.particleScale;
  let focusX = 0;
  let focusZ = 0;
  let hasFocus = false;
  let cullDistSq = 64 * 64;
  let explosionCullDistSq = 92 * 92;

  const isInRange = (x, z, maxSq = cullDistSq) => {
    if (!hasFocus) return true;
    const dx = x - focusX;
    const dz = z - focusZ;
    return dx * dx + dz * dz <= maxSq;
  };

  const spawnInBatch = (
    batch,
    x,
    y,
    z,
    vx,
    vy,
    vz,
    life,
    startSize,
    endSize,
    startAlpha,
    colorHex,
    gravity = 0,
    drag = 2.0
  ) => {
    const limit = batch.maxActive;
    if (limit <= 0) return;

    let idx;
    if (batch.activeCount < limit) {
      idx = batch.activeCount;
      batch.activeCount += 1;
    } else {
      idx = batch.cursor % limit;
      batch.cursor = (batch.cursor + 1) % limit;
    }

    const p = batch.items[idx];
    _color.setHex(colorHex);

    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = life;
    p.age = 0;
    p.startSize = startSize;
    p.endSize = endSize;
    p.startAlpha = startAlpha;
    p.gravity = gravity;
    p.drag = drag;
    p.r = _color.r;
    p.g = _color.g;
    p.b = _color.b;

    const i3 = idx * 3;
    batch.positions[i3] = x;
    batch.positions[i3 + 1] = y;
    batch.positions[i3 + 2] = z;
    batch.colors[i3] = p.r;
    batch.colors[i3 + 1] = p.g;
    batch.colors[i3 + 2] = p.b;
    batch.sizes[idx] = startSize;
    batch.alphas[idx] = startAlpha;
  };

  const scaledCount = (base) => Math.max(1, Math.round(base * densityScale));

  const updateBatch = (batch, dt) => {
    if (batch.activeCount <= 0) {
      if (batch.points.visible) {
        batch.points.visible = false;
        batch.geo.setDrawRange(0, 0);
      }
      return;
    }

    let i = 0;
    while (i < batch.activeCount) {
      const p = batch.items[i];
      p.age += dt;
      if (p.age >= p.life) {
        const last = batch.activeCount - 1;
        batch.activeCount = last;
        if (i < last) {
          const lastItem = batch.items[last];
          batch.items[last] = p;
          batch.items[i] = lastItem;

          const i3 = i * 3;
          const l3 = last * 3;
          batch.colors[i3] = batch.colors[l3];
          batch.colors[i3 + 1] = batch.colors[l3 + 1];
          batch.colors[i3 + 2] = batch.colors[l3 + 2];
        }
        continue;
      }

      const dampFactor = Math.exp(-p.drag * dt);
      p.vx *= dampFactor;
      p.vy = (p.vy - p.gravity * dt) * dampFactor;
      p.vz *= dampFactor;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const t = p.age / p.life;
      const i3 = i * 3;
      batch.positions[i3] = p.x;
      batch.positions[i3 + 1] = p.y;
      batch.positions[i3 + 2] = p.z;
      batch.sizes[i] = p.startSize + (p.endSize - p.startSize) * t;
      batch.alphas[i] = p.startAlpha * (1 - t * t);
      i += 1;
    }

    batch.geo.setDrawRange(0, batch.activeCount);
    if (batch.activeCount <= 0) {
      batch.points.visible = false;
      return;
    }

    batch.points.visible = true;
    batch.posAttr.needsUpdate = true;
    batch.colAttr.needsUpdate = true;
    batch.sizeAttr.needsUpdate = true;
    batch.alphaAttr.needsUpdate = true;
  };

  return {
    setFocus(px, pz) {
      focusX = px;
      focusZ = pz;
      hasFocus = true;
    },

    setGraphicsPreset(presetId) {
      const cfg = getGraphicsConfig(presetId);
      densityScale = cfg.particleScale;
      sparks.maxActive = Math.min(sparks.capacity, cfg.maxParticlesSparks);
      dust.maxActive = Math.min(dust.capacity, cfg.maxParticlesDust);
      if (sparks.activeCount > sparks.maxActive) {
        sparks.activeCount = sparks.maxActive;
        sparks.geo.setDrawRange(0, sparks.activeCount);
      }
      if (dust.activeCount > dust.maxActive) {
        dust.activeCount = dust.maxActive;
        dust.geo.setDrawRange(0, dust.activeCount);
      }
      const dist = cfg.id === 'low' ? 46 : cfg.id === 'high' ? 84 : 64;
      cullDistSq = dist * dist;
      const expDist = dist * 1.4;
      explosionCullDistSq = expDist * expDist;
    },

    emitMuzzleSparks(x, y, z, yaw, colorHex = 0xfef08a) {
      if (!isInRange(x, z)) return;
      const count = scaledCount(5);
      const dirX = Math.sin(yaw);
      const dirZ = Math.cos(yaw);
      for (let i = 0; i < count; i += 1) {
        const spd = 6 + Math.random() * 7;
        const spread = (Math.random() - 0.5) * 0.8;
        const syaw = yaw + spread;
        spawnInBatch(
          sparks,
          x + dirX * 0.1,
          y,
          z + dirZ * 0.1,
          Math.sin(syaw) * spd,
          (Math.random() - 0.3) * 2.5,
          Math.cos(syaw) * spd,
          0.14 + Math.random() * 0.08,
          0.42,
          0.08,
          0.95,
          colorHex,
          4.0,
          7.0
        );
      }
    },

    emitImpactSparks(x, y, z, isActorHit = false, colorHex = 0xfde047) {
      if (!isInRange(x, z)) return;
      const count = scaledCount(isActorHit ? 8 : 6);
      for (let i = 0; i < count; i += 1) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 3.2 + Math.random() * 5.2;
        spawnInBatch(
          sparks,
          x,
          y,
          z,
          Math.cos(ang) * spd,
          2.2 + Math.random() * 4.0,
          Math.sin(ang) * spd,
          0.22 + Math.random() * 0.14,
          isActorHit ? 0.48 : 0.36,
          0.08,
          0.95,
          isActorHit ? 0xfca5a5 : colorHex,
          12.0,
          4.0
        );
      }
      if (!isActorHit) {
        const dustCount = scaledCount(3);
        for (let i = 0; i < dustCount; i += 1) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 1.2 + Math.random() * 2.4;
          spawnInBatch(
            dust,
            x,
            y,
            z,
            Math.cos(ang) * spd,
            1.4 + Math.random() * 1.8,
            Math.sin(ang) * spd,
            0.34 + Math.random() * 0.14,
            0.55,
            1.25,
            0.48,
            0xd6d3d1,
            2.0,
            4.5
          );
        }
      }
    },

    emitExplosion(x, y, z) {
      if (!isInRange(x, z, explosionCullDistSq)) return;
      const fireCount = scaledCount(26);
      for (let i = 0; i < fireCount; i += 1) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 5.0 + Math.random() * 11.0;
        const col = i % 3 === 0 ? 0xfef08a : i % 3 === 1 ? 0xfb923c : 0xef4444;
        spawnInBatch(
          sparks,
          x + (Math.random() - 0.5) * 0.8,
          y + 0.45,
          z + (Math.random() - 0.5) * 0.8,
          Math.cos(ang) * spd,
          4.5 + Math.random() * 7.5,
          Math.sin(ang) * spd,
          0.38 + Math.random() * 0.22,
          1.15,
          0.22,
          1.0,
          col,
          14.0,
          3.2
        );
      }

      const smokeCount = scaledCount(16);
      for (let i = 0; i < smokeCount; i += 1) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 2.0 + Math.random() * 5.0;
        const col = i % 2 === 0 ? 0x64748b : 0x94a3b8;
        spawnInBatch(
          dust,
          x + (Math.random() - 0.5) * 1.1,
          y + 0.5,
          z + (Math.random() - 0.5) * 1.1,
          Math.cos(ang) * spd,
          2.6 + Math.random() * 3.8,
          Math.sin(ang) * spd,
          0.7 + Math.random() * 0.35,
          1.2,
          2.9,
          0.62,
          col,
          -0.6,
          2.6
        );
      }
    },

    emitLandingDust(x, y, z) {
      if (!isInRange(x, z)) return;
      const count = scaledCount(12);
      for (let i = 0; i < count; i += 1) {
        const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
        const spd = 2.8 + Math.random() * 2.4;
        spawnInBatch(
          dust,
          x + Math.cos(ang) * 0.35,
          y + 0.25,
          z + Math.sin(ang) * 0.35,
          Math.cos(ang) * spd,
          0.9 + Math.random() * 1.1,
          Math.sin(ang) * spd,
          0.45 + Math.random() * 0.2,
          0.75,
          1.65,
          0.52,
          0xd6d3c4,
          1.2,
          4.2
        );
      }
    },

    emitLootSparkle(x, y, z, colorHex = 0x38bdf8) {
      if (!isInRange(x, z)) return;
      const count = scaledCount(10);
      for (let i = 0; i < count; i += 1) {
        const ang = (i / count) * Math.PI * 2;
        const spd = 1.6 + Math.random() * 2.0;
        spawnInBatch(
          sparks,
          x + Math.cos(ang) * 0.25,
          y + 0.45,
          z + Math.sin(ang) * 0.25,
          Math.cos(ang) * spd,
          2.4 + Math.random() * 2.2,
          Math.sin(ang) * spd,
          0.38 + Math.random() * 0.14,
          0.55,
          0.12,
          0.95,
          colorHex,
          2.5,
          3.4
        );
      }
    },

    update(dt) {
      updateBatch(sparks, dt);
      updateBatch(dust, dt);
    },

    dispose() {
      scene.remove(sparks.points);
      scene.remove(dust.points);
      sparks.geo.dispose();
      sparks.mat.dispose();
      dust.geo.dispose();
      dust.mat.dispose();
      sparkTex.dispose();
      dustTex.dispose();
    },
  };
}
