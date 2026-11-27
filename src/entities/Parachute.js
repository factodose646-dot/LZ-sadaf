import * as THREE from 'three';
import { createToonMaterial, disposeToonMaterial } from '../utils/TextureFactory.js';

/**
 * Shared procedural Parachute geometry & material factory.
 * Reused across the player and all 19 bots for minimal draw calls and zero runtime GC.
 */

const CANOPY_RADIUS = 1.65;
const CANOPY_LOCAL_Y = 2.8;

function buildStripedCanopyGeometry(stripeColorHex) {
  const sphere = new THREE.SphereGeometry(
    CANOPY_RADIUS,
    16,
    7,
    0,
    Math.PI * 2,
    0,
    Math.PI * 0.5
  );
  const nonIndexed = sphere.toNonIndexed();
  sphere.dispose();

  const pos = nonIndexed.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const colorMain = new THREE.Color(0xf8fafc);
  const colorStripe = new THREE.Color(stripeColorHex);
  const tmp = new THREE.Color();

  // Compute wedge index per triangle so alternating canopy gores have crisp color stripes
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const angle = Math.atan2(cz, cx) + Math.PI; // 0..2PI
    const slice = Math.floor((angle / (Math.PI * 2)) * 8);
    tmp.copy(slice % 2 === 0 ? colorStripe : colorMain);

    for (let v = 0; v < 3; v += 1) {
      const idx = (i + v) * 3;
      colors[idx] = tmp.r;
      colors[idx + 1] = tmp.g;
      colors[idx + 2] = tmp.b;
    }
  }

  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  nonIndexed.computeVertexNormals();
  return nonIndexed;
}

export function createSharedParachuteAssets() {
  const canopyMat = createToonMaterial({
    color: 0xffffff,
    vertexColors: true,
    side: THREE.DoubleSide,
  });

  const ropeMat = new THREE.LineBasicMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.85,
  });

  // 4 diagonal riser cords connecting canopy rim to character shoulders
  const r = CANOPY_RADIUS * 0.94;
  const topY = CANOPY_LOCAL_Y;
  const botY = 1.46;
  const ropePositions = new Float32Array([
    -r * 0.7, topY, -r * 0.7, -0.24, botY, -0.08,
    r * 0.7, topY, -r * 0.7, 0.24, botY, -0.08,
    -r * 0.7, topY, r * 0.7, -0.24, botY, 0.08,
    r * 0.7, topY, r * 0.7, 0.24, botY, 0.08,
  ]);
  const ropeGeo = new THREE.BufferGeometry();
  ropeGeo.setAttribute('position', new THREE.BufferAttribute(ropePositions, 3));

  /** @type {Map<number, THREE.BufferGeometry>} */
  const canopyGeoCache = new Map();

  const getCanopyGeo = (stripeColorHex) => {
    let geo = canopyGeoCache.get(stripeColorHex);
    if (!geo) {
      geo = buildStripedCanopyGeometry(stripeColorHex);
      canopyGeoCache.set(stripeColorHex, geo);
    }
    return geo;
  };

  return {
    canopyMat,
    ropeMat,
    ropeGeo,
    getCanopyGeo,
    dispose() {
      disposeToonMaterial(canopyMat);
      ropeMat.dispose();
      ropeGeo.dispose();
      for (const geo of canopyGeoCache.values()) {
        geo.dispose();
      }
      canopyGeoCache.clear();
    },
  };
}

/**
 * Attaches a shared-asset striped canopy + rope rig to a character root.
 * @param {ReturnType<typeof createSharedParachuteAssets>} assets
 * @param {number} stripeColorHex
 */
export function createParachuteRig(assets, stripeColorHex = 0x2563eb) {
  const group = new THREE.Group();
  group.visible = false;

  const canopy = new THREE.Mesh(assets.getCanopyGeo(stripeColorHex), assets.canopyMat);
  canopy.position.y = CANOPY_LOCAL_Y;
  canopy.castShadow = false;
  canopy.receiveShadow = false;

  const ropes = new THREE.LineSegments(assets.ropeGeo, assets.ropeMat);

  group.add(canopy, ropes);

  return {
    group,
    setVisible(visible) {
      group.visible = visible;
    },
    updateSway(time, phaseOffset = 0, steerX = 0, steerZ = 0) {
      group.rotation.z = Math.sin(time * 2.1 + phaseOffset) * 0.08 - steerX * 0.14;
      group.rotation.x = Math.cos(time * 1.6 + phaseOffset) * 0.05 + steerZ * 0.1;
    },
  };
}
