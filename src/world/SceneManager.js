import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getGraphicsConfig } from '../data/graphicsConfig.js';
import { getCloudShadowTexture, getCloudSpriteTexture } from '../utils/TextureFactory.js';
import { getTerrainHeight } from './terrain.js';

/**
 * Sets up the stylized Free Fire-inspired daytime Scene, procedural IBL environment,
 * deep-blue gradient sky dome with sun disc/glow (safe against frustum clipping and pow(0)),
 * soft drifting cumulus sprite clouds + optional cloud shadows (Med/High),
 * distance haze fog, cool HemisphereLight bounce, and warm directional sunlight.
 *
 * @param {THREE.WebGLRenderer} renderer
 * @param {boolean} isSoftwareGl
 * @param {boolean} [isMobileDevice=false]
 */
export function createSceneManager(renderer, isSoftwareGl, isMobileDevice = false) {
  const scene = new THREE.Scene();

  // Luminous tropical sky-blue horizon color shared across background, fog, water, and sky dome base
  const horizonColor = new THREE.Color(0xbce4fc);
  scene.background = horizonColor;
  scene.fog = new THREE.Fog(horizonColor, 56, 152);

  // Lazy-initialized procedural PBR environment reflections (built only on presets with IBL enabled)
  /** @type {THREE.WebGLRenderTarget | null} */
  let envTarget = null;
  scene.environment = null;
  scene.environmentIntensity = 0;

  const sunOffset = new THREE.Vector3(24, 34, 18);
  const sunDir = sunOffset.clone().normalize();

  // Sky dome radius 180 stays safely inside minimum cameraFar (240 on Low) and draws first with depth disabled
  const skyGeo = new THREE.SphereGeometry(180, 16, 12);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(0x1359c7) },
      uMidColor: { value: new THREE.Color(0x3ba2f5) },
      uHorizonColor: { value: horizonColor.clone() },
      uWarmHorizon: { value: new THREE.Color(0xffe7c2) },
      uSunDir: { value: sunDir.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uWarmHorizon;
      uniform vec3 uSunDir;
      varying vec3 vLocalDir;

      void main() {
        vec3 dir = normalize(vLocalDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Deep saturated cobalt zenith -> bright sky blue -> luminous horizon
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.24, h));
        col = mix(col, uTopColor, smoothstep(0.24, 0.82, h));

        // Clamp dot away from 0.0 so GLSL pow(0.0, y) never produces NaN/white wedges
        float sunDot = max(dot(dir, uSunDir), 0.0001);
        float horizonMask = (1.0 - smoothstep(0.0, 0.4, h)) * smoothstep(-0.18, 0.04, dir.y);
        float horizonGlow = horizonMask * (sunDot * sunDot);
        col = mix(col, uWarmHorizon, horizonGlow * 0.48);

        float upperMask = smoothstep(-0.04, 0.04, dir.y);
        float sunHalo = (pow(sunDot, 12.0) * 0.34 + pow(sunDot, 68.0) * 0.52) * upperMask;
        float sunDisc = smoothstep(0.9964, 0.9988, sunDot) * upperMask;
        col += vec3(1.0, 0.9, 0.68) * sunHalo + vec3(1.18, 1.08, 0.88) * sunDisc;

        // Below horizon seamlessly blends into fog/horizon color behind distant water
        col = mix(uHorizonColor, col, smoothstep(-0.12, 0.02, dir.y));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -100;
  scene.add(skyDome);

  // Cool sky/ground bounce + warm golden sunlight (single existing shadow map setup)
  const hemiLight = new THREE.HemisphereLight(0x7ac8ff, 0x2b6859, 0.98);
  hemiLight.position.set(0, 50, 0);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffe6b8, 2.45);
  sunLight.position.copy(sunOffset);
  sunLight.castShadow = true;

  let currentShadowMapSize = isSoftwareGl || isMobileDevice ? 512 : 1024;
  sunLight.shadow.mapSize.set(currentShadowMapSize, currentShadowMapSize);

  const shadowExtent = 16;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.camera.near = 6;
  sunLight.shadow.camera.far = 68;
  sunLight.shadow.bias = -0.0014;
  sunLight.shadow.normalBias = 0.075;

  scene.add(sunLight);
  scene.add(sunLight.target);

  let shadowTexelSize = (shadowExtent * 2) / currentShadowMapSize;

  // Soft procedural sprite clouds (immune to polygon triangle glitches, 2 tris each)
  const cloudSpriteTex = getCloudSpriteTexture();
  const cloudSpriteMat = new THREE.SpriteMaterial({
    map: cloudSpriteTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    fog: true,
  });

  const cloudShadowGeo = new THREE.PlaneGeometry(34, 24);
  cloudShadowGeo.rotateX(-Math.PI / 2);
  const cloudShadowMat = new THREE.MeshBasicMaterial({
    map: getCloudShadowTexture(),
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const cloudGroup = new THREE.Group();
  const cloudShadowGroup = new THREE.Group();
  scene.add(cloudGroup, cloudShadowGroup);

  const cloudSpecs = [
    { x: -135, y: 74, z: -105, sx: 46, sy: 22, speed: 1.6 },
    { x: -45, y: 80, z: -150, sx: 54, sy: 25, speed: 1.35 },
    { x: 60, y: 72, z: -85, sx: 44, sy: 21, speed: 1.85 },
    { x: 145, y: 82, z: -20, sx: 52, sy: 24, speed: 1.45 },
    { x: -105, y: 76, z: 40, sx: 48, sy: 22, speed: 1.75 },
    { x: 18, y: 84, z: 28, sx: 56, sy: 26, speed: 1.25 },
    { x: 118, y: 74, z: 105, sx: 46, sy: 21, speed: 1.65 },
    { x: -60, y: 79, z: 138, sx: 50, sy: 23, speed: 1.4 },
  ];

  const clouds = [];
  for (let i = 0; i < cloudSpecs.length; i += 1) {
    const spec = cloudSpecs[i];
    const sprite = new THREE.Sprite(cloudSpriteMat);
    sprite.scale.set(spec.sx, spec.sy, 1);
    sprite.position.set(spec.x, spec.y, spec.z);
    sprite.renderOrder = -50;
    cloudGroup.add(sprite);

    const sMesh = new THREE.Mesh(cloudShadowGeo, cloudShadowMat);
    sMesh.scale.set(spec.sx / 42, 1, spec.sy / 20);
    sMesh.renderOrder = 2;
    cloudShadowGroup.add(sMesh);

    clouds.push({
      sprite,
      shadowMesh: sMesh,
      baseX: spec.x,
      y: spec.y,
      z: spec.z,
      speed: spec.speed,
      lowKeep: i < 4,
    });
  }

  let cloudShadowsEnabled = true;
  let drawDistanceScale = 1.0;
  let appliedPresetId = null;

  let baseHemiIntensity = 0.98;
  let baseSunIntensity = 2.45;
  let fogBaseNear = 84;
  let fogBaseFar = 216;
  let cloudWrapSpan = 440;
  let cloudWrapHalf = 220;
  let cloudSpreadScale = 1.0;
  let cloudAltBase = 78;
  let hasWaterFloor = true;

  return {
    scene,
    sunLight,
    hemiLight,
    horizonColor,
    sunDir,

    /**
     * Applies sky gradient, fog colors/distances, lighting palette, and cloud spread for the active map.
     * @param {object} mapConfig
     */
    applyMapEnvironment(mapConfig) {
      const env = mapConfig?.environment;
      if (!env) return;

      hasWaterFloor = mapConfig.hasWater !== false;

      const isIsland = !mapConfig.id || mapConfig.id === 'island';
      horizonColor.setHex(isIsland ? 0xbce4fc : env.fogColor ?? env.skyHorizon ?? 0xbce4fc);
      scene.background = horizonColor;
      scene.fog.color.copy(horizonColor);

      skyMat.uniforms.uTopColor.value.setHex(isIsland ? 0x1359c7 : env.skyTop ?? 0x1359c7);
      skyMat.uniforms.uMidColor.value.setHex(isIsland ? 0x3ba2f5 : env.skyBottom ?? env.skyTop ?? 0x3ba2f5);
      skyMat.uniforms.uHorizonColor.value.copy(horizonColor);
      skyMat.uniforms.uWarmHorizon.value.setHex(0xffe7c2);

      if (Array.isArray(env.sunPos) && env.sunPos.length === 3) {
        const sLen = Math.hypot(env.sunPos[0], env.sunPos[1], env.sunPos[2]) || 1;
        const scale = 45 / sLen;
        sunOffset.set(env.sunPos[0] * scale, env.sunPos[1] * scale, env.sunPos[2] * scale);
        sunDir.copy(sunOffset).normalize();
        skyMat.uniforms.uSunDir.value.copy(sunDir);
      }

      hemiLight.color.setHex(isIsland ? 0x7ac8ff : env.hemiSky ?? 0x7ac8ff);
      hemiLight.groundColor.setHex(isIsland ? 0x2b6859 : env.hemiGround ?? 0x2b6859);
      baseHemiIntensity = isIsland ? 0.98 : env.hemiIntensity ?? 1.0;

      sunLight.color.setHex(isIsland ? 0xffe6b8 : env.sunColor ?? 0xffe6b8);
      baseSunIntensity = isIsland ? 2.45 : env.sunIntensity ?? 2.3;

      fogBaseNear = isIsland ? 84 : env.fogNear ?? 60;
      fogBaseFar = isIsland ? 216 : env.fogFar ?? 220;

      const targetSpread = isIsland ? 220 : env.cloudSpread ?? 130;
      cloudSpreadScale = targetSpread / 220;
      cloudAltBase = isIsland ? 78 : env.cloudAlt ?? 58;
      cloudWrapHalf = isIsland ? 220 : env.cloudWrap ?? 140;
      cloudWrapSpan = cloudWrapHalf * 2;

      for (let i = 0; i < clouds.length; i += 1) {
        const spec = cloudSpecs[i];
        clouds[i].baseX = spec.x * cloudSpreadScale;
        clouds[i].y = cloudAltBase + (spec.y - 78) * 0.6;
        clouds[i].z = spec.z * cloudSpreadScale;
        const sizeScale = isIsland ? 1.0 : Math.max(0.65, cloudSpreadScale * 1.15);
        clouds[i].sprite.scale.set(spec.sx * sizeScale, spec.sy * sizeScale, 1);
      }

      const isLow = appliedPresetId === 'low';
      hemiLight.intensity = isLow ? baseHemiIntensity * 1.2 : baseHemiIntensity;
      sunLight.intensity = isLow ? baseSunIntensity * 1.08 : baseSunIntensity;
    },

    /**
     * Applies Low / Medium / High shadow casting, shadow map resolution, IBL, draw distance, and cloud count/shadows.
     * @param {'low'|'medium'|'high'} presetId
     */
    applyGraphicsPreset(presetId) {
      const cfg = getGraphicsConfig(presetId);
      if (cfg.id === appliedPresetId) return;
      appliedPresetId = cfg.id;

      const isLow = cfg.id === 'low';
      const shadowsOn = Boolean(cfg.shadows && !isSoftwareGl);
      sunLight.castShadow = shadowsOn;
      drawDistanceScale = cfg.drawDistanceScale || 1.0;

      // Lazy-build PMREM RoomEnvironment only when IBL is enabled on non-software WebGL
      const useIbl = Boolean(cfg.iblEnabled !== false && !isSoftwareGl);
      if (useIbl && !envTarget) {
        const pmremGenerator = new THREE.PMREMGenerator(renderer);
        const roomEnv = new RoomEnvironment();
        envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
        roomEnv.dispose();
        pmremGenerator.dispose();
      }
      scene.environment = useIbl && envTarget ? envTarget.texture : null;
      scene.environmentIntensity = useIbl ? 0.4 : 0;
      hemiLight.intensity = isLow ? baseHemiIntensity * 1.2 : baseHemiIntensity;
      sunLight.intensity = isLow ? baseSunIntensity * 1.08 : baseSunIntensity;

      if (!shadowsOn) {
        if (sunLight.shadow.map) {
          sunLight.shadow.map.dispose();
          sunLight.shadow.map = null;
        }
      } else {
        const targetSize = Math.min(1024, cfg.shadowMapSize || 512);
        if (targetSize !== currentShadowMapSize || !sunLight.shadow.map) {
          currentShadowMapSize = targetSize;
          sunLight.shadow.mapSize.set(targetSize, targetSize);
          if (sunLight.shadow.map) {
            sunLight.shadow.map.dispose();
            sunLight.shadow.map = null;
          }
          sunLight.shadow.needsUpdate = true;
          shadowTexelSize = (shadowExtent * 2) / currentShadowMapSize;
        }
      }

      for (let i = 0; i < clouds.length; i += 1) {
        const vis = !isLow || clouds[i].lowKeep;
        clouds[i].sprite.visible = vis;
        clouds[i].shadowMesh.visible = vis && Boolean(cfg.cloudShadows);
      }

      cloudShadowsEnabled = Boolean(cfg.cloudShadows);
      cloudShadowGroup.visible = cloudShadowsEnabled;
    },

    /**
     * Keeps directional shadow frustum & sky dome centered cleanly on camera/target,
     * animates drifting soft sprite clouds and cloud shadows, and tunes horizon haze.
     * @param {THREE.Vector3} targetPosition
     * @param {number} [elapsedTime=0]
     * @param {{ isGrounded?: boolean, yaw?: number, cameraPosition?: THREE.Vector3 | null }} [cameraInfo]
     */
    updateTarget(targetPosition, elapsedTime = 0, cameraInfo = null) {
      const isGrounded = cameraInfo?.isGrounded ?? true;
      const camYaw = cameraInfo?.yaw ?? Math.PI;
      const camPos = cameraInfo?.cameraPosition || targetPosition;

      if (sunLight.castShadow) {
        const forwardLead = isGrounded ? 5.0 : 0;
        const focusX = targetPosition.x + Math.sin(camYaw) * forwardLead;
        const focusZ = targetPosition.z + Math.cos(camYaw) * forwardLead;

        const snappedX = Math.round(focusX / shadowTexelSize) * shadowTexelSize;
        const snappedZ = Math.round(focusZ / shadowTexelSize) * shadowTexelSize;

        sunLight.target.position.set(snappedX, 0, snappedZ);
        sunLight.position.set(
          snappedX + sunOffset.x,
          sunOffset.y,
          snappedZ + sunOffset.z
        );
        sunLight.target.updateMatrixWorld();
      }

      // Center sky dome directly on camera.position so horizon & zenith never clip or skew
      skyDome.position.copy(camPos);

      const alt = Math.max(0, targetPosition.y - 4);
      scene.fog.near = (fogBaseNear + alt * 1.45) * drawDistanceScale;
      scene.fog.far = (fogBaseFar + alt * 2.1) * drawDistanceScale;

      // Drift stylized sprite clouds gently eastward and wrap seamlessly across active wrap range
      for (let i = 0; i < clouds.length; i += 1) {
        const c = clouds[i];
        if (!c.sprite.visible) continue;
        const rawX = c.baseX + elapsedTime * c.speed * cloudSpreadScale;
        const wrappedX = ((((rawX + cloudWrapHalf) % cloudWrapSpan) + cloudWrapSpan) % cloudWrapSpan) - cloudWrapHalf;
        const cz = c.z + Math.sin(elapsedTime * 0.12 + i) * 3.5;
        c.sprite.position.set(wrappedX, c.y, cz);

        if (cloudShadowsEnabled) {
          const sx = wrappedX - 18 * cloudSpreadScale;
          const sz = cz - 14 * cloudSpreadScale;
          const rawH = getTerrainHeight(sx, sz);
          const groundH = hasWaterFloor ? Math.max(0.05, rawH) : rawH;
          c.shadowMesh.position.set(sx, groundH + 0.35, sz);
        }
      }
    },

    dispose() {
      scene.clear();
      skyGeo.dispose();
      skyMat.dispose();
      cloudSpriteMat.dispose();
      cloudShadowGeo.dispose();
      cloudShadowMat.dispose();
      if (envTarget) {
        envTarget.dispose();
        envTarget = null;
      }
    },
  };
}
