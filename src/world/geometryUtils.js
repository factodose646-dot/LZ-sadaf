import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Clones a primitive geometry, removes UVs, converts to non-indexed if needed,
 * bakes a uniform vertex color, and applies an optional local transform.
 * Ensures all parts share identical attributes for mergeGeometries().
 *
 * @param {THREE.BufferGeometry} sourceGeo
 * @param {number} colorHex
 * @param {{ x?: number, y?: number, z?: number, rx?: number, ry?: number, rz?: number, sx?: number, sy?: number, sz?: number }} [xform]
 * @returns {THREE.BufferGeometry}
 */
export function buildColoredPart(sourceGeo, colorHex, xform = {}) {
  const nonIndexed = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
  if (nonIndexed.attributes.uv) {
    nonIndexed.deleteAttribute('uv');
  }

  const pos = nonIndexed.attributes.position;
  if (!nonIndexed.attributes.normal) {
    nonIndexed.computeVertexNormals();
  }

  // Apply transform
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
  nonIndexed.applyMatrix4(mat);

  // Bake RGB vertex color
  const color = new THREE.Color(colorHex);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  return nonIndexed;
}

/**
 * Guarantees every vertex normal is finite and unit-length, replacing degenerate
 * zero-length or NaN normals produced by welded cones/extrusions with (0, 1, 0).
 * Prevents GLSL normalize(0.0) NaN black triangles on mobile GPUs.
 * @param {THREE.BufferGeometry} geometry
 * @returns {THREE.BufferGeometry}
 */
export function sanitizeNormals(geometry) {
  const norm = geometry.attributes.normal;
  if (!norm) {
    geometry.computeVertexNormals();
  }
  const attr = geometry.attributes.normal;
  if (!attr) return geometry;
  let dirty = false;
  for (let i = 0; i < attr.count; i += 1) {
    const nx = attr.getX(i);
    const ny = attr.getY(i);
    const nz = attr.getZ(i);
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 1e-4) {
      attr.setXYZ(i, 0, 1, 0);
      dirty = true;
    } else if (Math.abs(len - 1) > 1e-3) {
      const inv = 1 / len;
      attr.setXYZ(i, nx * inv, ny * inv, nz * inv);
      dirty = true;
    }
  }
  if (dirty) attr.needsUpdate = true;
  return geometry;
}

/**
 * Merges an array of prepared colored geometries and disposes the temporary parts.
 * @param {THREE.BufferGeometry[]} parts
 * @returns {THREE.BufferGeometry}
 */
export function mergeAndClean(parts) {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) {
    part.dispose();
  }
  sanitizeNormals(merged);
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Prepares an indexed smooth-shaded geometry part (preserving smooth normals and UVs).
 * Welds vertices when requested (e.g. ExtrudeGeometry) so curved bevels shade smoothly.
 *
 * @param {THREE.BufferGeometry} sourceGeo
 * @param {{ x?: number, y?: number, z?: number, rx?: number, ry?: number, rz?: number, sx?: number, sy?: number, sz?: number }} [xform]
 * @param {{ weld?: boolean, weldTolerance?: number, colorHex?: number | null, uvScale?: number, recomputeNormals?: boolean }} [options]
 * @returns {THREE.BufferGeometry}
 */
export function prepareSmoothPart(sourceGeo, xform = {}, options = {}) {
  const {
    weld = false,
    weldTolerance = 1e-4,
    colorHex = null,
    uvScale = 0,
    recomputeNormals = true,
  } = options;

  let geo = sourceGeo.clone();
  for (const attrName of Object.keys(geo.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv' && attrName !== 'color') {
      geo.deleteAttribute(attrName);
    }
  }

  if (weld || !geo.index) {
    const welded = mergeVertices(geo, weldTolerance);
    if (welded !== geo) {
      geo.dispose();
      geo = welded;
    }
  }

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

  if (recomputeNormals || !geo.attributes.normal) {
    geo.computeVertexNormals();
  }
  sanitizeNormals(geo);

  if (uvScale > 0 || !geo.attributes.uv) {
    applyWorldBoxUVs(geo, uvScale > 0 ? uvScale : 3.2);
  }

  if (typeof colorHex === 'number') {
    const pos = geo.attributes.position;
    const color = new THREE.Color(colorHex);
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i += 1) {
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  } else if (colorHex === false && geo.attributes.color) {
    geo.deleteAttribute('color');
  }

  return geo;
}

/**
 * Merges indexed smooth-shaded parts (preserving smooth normals & UVs) and disposes temps.
 * @param {THREE.BufferGeometry[]} parts
 * @returns {THREE.BufferGeometry}
 */
export function mergeSmoothParts(parts) {
  if (parts.length === 1) {
    const single = parts[0];
    sanitizeNormals(single);
    single.computeBoundingBox();
    single.computeBoundingSphere();
    return single;
  }
  const hasColor = parts.some((p) => Boolean(p.attributes.color));
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i];
    if (!p.index) {
      const idxGeo = mergeVertices(p, 1e-4);
      p.dispose();
      parts[i] = idxGeo;
    }
    const cur = parts[i];
    if (!cur.attributes.normal) cur.computeVertexNormals();
    sanitizeNormals(cur);
    if (!cur.attributes.uv) applyWorldBoxUVs(cur, 3.2);
    if (hasColor && !cur.attributes.color) {
      const count = cur.attributes.position.count;
      const white = new Float32Array(count * 3);
      white.fill(1);
      cur.setAttribute('color', new THREE.BufferAttribute(white, 3));
    } else if (!hasColor && cur.attributes.color) {
      cur.deleteAttribute('color');
    }
  }
  const merged = mergeGeometries(parts, false);
  for (const part of parts) {
    part.dispose();
  }
  sanitizeNormals(merged);
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Generates seamless box-projected UV coordinates from vertex positions & normals
 * so procedural textures tile at uniform world scale without stretching on resized primitives.
 * @param {THREE.BufferGeometry} geometry
 * @param {number} [uvScale=0.35]
 */
export function applyWorldBoxUVs(geometry, uvScale = 0.35) {
  const pos = geometry.attributes.position;
  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.attributes.normal;
  const count = pos.count;
  const uvs = new Float32Array(count * 2);

  for (let i = 0; i < count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));

    let u;
    let v;
    if (ay >= ax && ay >= az) {
      u = x * uvScale;
      v = z * uvScale;
    } else if (ax >= az) {
      u = z * uvScale;
      v = y * uvScale;
    } else {
      u = x * uvScale;
      v = y * uvScale;
    }

    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }

  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geometry;
}

/**
 * Multiplies vertex RGB colors by a smooth vertical ambient-occlusion gradient
 * (slightly darker near base `minY`, brighter toward `minY + spanY`) so grounded
 * buildings, trees, rocks, and props feel anchored in sunlight.
 *
 * @param {THREE.BufferGeometry} geometry
 * @param {number} [minY=0]
 * @param {number} [spanY=1.8]
 * @param {number} [minShade=0.72]
 * @param {number} [maxShade=1.04]
 */
export function applyHeightAO(geometry, minY = 0, spanY = 1.8, minShade = 0.72, maxShade = 1.04) {
  const pos = geometry.attributes.position;
  const col = geometry.attributes.color;
  if (!pos || !col) return geometry;

  const invSpan = spanY > 1e-4 ? 1 / spanY : 1;
  for (let i = 0; i < pos.count; i += 1) {
    const tRaw = (pos.getY(i) - minY) * invSpan;
    const t = tRaw <= 0 ? 0 : tRaw >= 1 ? 1 : tRaw * tRaw * (3 - 2 * tRaw);
    const shade = minShade + (maxShade - minShade) * t;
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
