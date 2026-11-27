import * as THREE from 'three';
import { MAP_CONFIG } from './mapData.js';
import { getTerrainHeight } from './terrain.js';

// Single localized South coastal section (tucks cleanly beneath South beach slopes, zero gaps)
const WATER_MIN_X = -155;
const WATER_MAX_X = 135;
const WATER_MIN_Z = 138;
const WATER_MAX_Z = 286;
const WATER_WIDTH = WATER_MAX_X - WATER_MIN_X;
const WATER_DEPTH = WATER_MAX_Z - WATER_MIN_Z;
const WATER_CENTER_X = (WATER_MIN_X + WATER_MAX_X) * 0.5;
const WATER_CENTER_Z = (WATER_MIN_Z + WATER_MAX_Z) * 0.5;

/**
 * Generates a compact 128x64 heightmap lookup DataTexture covering ONLY the South coastal bay
 * so the lightweight water shader feathers cleanly into the shoreline without covering other sides.
 */
function buildShoreLookupTexture() {
  const resX = 128;
  const resZ = 64;
  const data = new Uint8Array(resX * resZ * 4);
  for (let iz = 0; iz < resZ; iz += 1) {
    const z = WATER_MIN_Z + (iz / (resZ - 1)) * WATER_DEPTH;
    for (let ix = 0; ix < resX; ix += 1) {
      const x = WATER_MIN_X + (ix / (resX - 1)) * WATER_WIDTH;
      const h = z > MAP_CONFIG.islandHalfSize ? -3.4 : getTerrainHeight(x, z);
      const norm = Math.max(0, Math.min(255, Math.round(((h + 4.0) / 8.0) * 255)));
      const idx = (iz * resX + ix) * 4;
      data[idx] = norm;
      data[idx + 1] = norm;
      data[idx + 2] = norm;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, resX, resZ, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Lightweight single-side coastal water plane (South bay only):
 * - Localized compact geometry (~2.8% of the old full-island ocean area)
 * - Frustum-culled so 0 water triangles render when facing North, East, or West
 * - Ultra-lightweight shader: zero reflections, zero heavy pow()/normal-derivative loops
 * - Realistic muted coastal military sea palette + feathered beach shoreline & fog blend
 *
 * @returns {{ mesh: THREE.Mesh, update: (elapsedTime: number) => void, setSimpleMode: (simple: boolean) => void, syncFog: (near: number, far: number, color: THREE.Color) => void, dispose: () => void }}
 */
export function createWaterPlane() {
  const highGeo = new THREE.PlaneGeometry(WATER_WIDTH, WATER_DEPTH, 20, 10);
  highGeo.rotateX(-Math.PI / 2);
  const lowGeo = new THREE.PlaneGeometry(WATER_WIDTH, WATER_DEPTH, 10, 6);
  lowGeo.rotateX(-Math.PI / 2);

  const heightTex = buildShoreLookupTexture();

  const uniforms = {
    uTime: { value: 0 },
    uSimpleMode: { value: 0 },
    uHeightTex: { value: heightTex },
    uWaterBounds: { value: new THREE.Vector4(WATER_MIN_X, WATER_MIN_Z, WATER_WIDTH, WATER_DEPTH) },
    uFogColor: { value: new THREE.Color(0xbce4fc) },
    uFogNear: { value: 56 },
    uFogFar: { value: 152 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSimpleMode;
      varying vec3 vWorldPos;
      varying float vWave;
      varying float vViewZ;

      void main() {
        vec3 pos = position;
        float w1 = sin((pos.x + pos.z * 0.7) * 0.09 + uTime * 1.15);
        float wave = w1 * (0.09 - uSimpleMode * 0.04);
        pos.y += wave;

        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vec4 mvPosition = viewMatrix * worldPos;
        vWorldPos = worldPos.xyz;
        vWave = wave;
        vViewZ = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSimpleMode;
      uniform sampler2D uHeightTex;
      uniform vec4 uWaterBounds;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;

      varying vec3 vWorldPos;
      varying float vWave;
      varying float vViewZ;

      void main() {
        vec2 hUv = clamp((vWorldPos.xz - uWaterBounds.xy) / uWaterBounds.zw, 0.0, 1.0);
        float terrainH = texture2D(uHeightTex, hUv).r * 8.0 - 4.0;
        float waterDepth = max(0.0, -terrainH);

        // Realistic coastal military sea colors: muted sandy-teal shallows -> slate-teal -> deep sea slate
        vec3 shallowCol = vec3(0.22, 0.37, 0.36);
        vec3 midCol = vec3(0.11, 0.25, 0.31);
        vec3 deepCol = vec3(0.06, 0.14, 0.21);
        vec3 baseCol = mix(shallowCol, midCol, smoothstep(0.08, 1.35, waterDepth));
        baseCol = mix(baseCol, deepCol, smoothstep(1.25, 3.25, waterDepth));

        // Lightweight single-pass surface shimmer (no per-pixel normal reconstruction or pow loops)
        float ripple = sin(vWorldPos.x * 0.22 + uTime * 1.15) * cos(vWorldPos.z * 0.20 - uTime * 0.95);
        baseCol += vec3(0.04, 0.06, 0.07) * smoothstep(0.2, 0.95, ripple) * (1.0 - uSimpleMode * 0.45);

        // Soft feathered shoreline foam line along wet sand
        float foamWave = sin(uTime * 1.5 + vWorldPos.x * 0.12) * 0.10;
        float innerFoam = 1.0 - smoothstep(0.02, 0.36, abs(terrainH + 0.08 - foamWave));
        float foam = clamp(innerFoam * (0.72 + 0.28 * ripple), 0.0, 1.0);
        baseCol = mix(baseCol, vec3(0.84, 0.89, 0.90), foam * 0.65);

        // Smooth edge feathering under terrain & along outer bay bounds
        float edgeFeather = 1.0 - smoothstep(0.04, 0.35, terrainH);
        float alpha = mix(0.48, 0.92, smoothstep(0.02, 1.5, waterDepth));
        alpha = max(alpha, foam * 0.78) * edgeFeather;

        float fogFactor = smoothstep(uFogNear, uFogFar, vViewZ);
        vec3 finalCol = mix(baseCol, uFogColor, fogFactor);

        gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 0.94));
      }
    `,
  });

  const mesh = new THREE.Mesh(highGeo, material);
  mesh.position.set(WATER_CENTER_X, MAP_CONFIG.waterLevel, WATER_CENTER_Z);
  mesh.frustumCulled = true;
  mesh.renderOrder = 1;

  return {
    mesh,
    update(elapsedTime) {
      uniforms.uTime.value = elapsedTime;
    },
    setSimpleMode(simple) {
      uniforms.uSimpleMode.value = simple ? 1.0 : 0.0;
      const targetGeo = simple ? lowGeo : highGeo;
      if (mesh.geometry !== targetGeo) {
        mesh.geometry = targetGeo;
      }
    },
    syncFog(near, far, color) {
      uniforms.uFogNear.value = near;
      uniforms.uFogFar.value = far;
      if (color) {
        uniforms.uFogColor.value.copy(color);
      }
    },
    dispose() {
      highGeo.dispose();
      lowGeo.dispose();
      material.dispose();
      heightTex.dispose();
    },
  };
}
