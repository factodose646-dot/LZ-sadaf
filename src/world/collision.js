import { MAP_CONFIG } from './mapData.js';
import { getMinRoadDistance, getTerrainHeight, isWalkablePoint } from './terrain.js';

const GRID_DIM = 22;
const GRID_CELL_COUNT = GRID_DIM * GRID_DIM;

/**
 * Spatial-hashed 2D collision system supporting circles (trees, rocks, barrels)
 * and oriented boxes (buildings, fences, crates) with smooth wall sliding,
 * map-aware boundary enforcement, and zero per-frame allocations.
 */
export class CollisionSystem {
  constructor() {
    const defaultHalf = MAP_CONFIG.islandHalfSize - 4;
    this.minX = -defaultHalf;
    this.maxX = defaultHalf;
    this.minZ = -defaultHalf;
    this.maxZ = defaultHalf;
    this.minWalkableHeight = MAP_CONFIG.minWalkableHeight;
    this.hasWater = true;
    this.mapType = 'procedural';

    this.gridMinX = -220;
    this.gridMinZ = -220;
    this.gridCellSize = 20;

    /** @type {Array<{ x: number, z: number, radius: number, surface: string, _stamp: number }>} */
    this.circles = [];
    /** @type {Array<{ x: number, z: number, halfW: number, halfD: number, cos: number, sin: number, maxExtent: number, isBuilding: boolean, surface: string, hasPorch: boolean, _stamp: number }>} */
    this.boxes = [];
    /** @type {Array<{ x: number, z: number, halfW: number, halfD: number, cos: number, sin: number, maxExtent: number, isBuilding: boolean, surface: string, hasPorch: boolean, _stamp: number }>} */
    this.buildings = [];
    /** @type {Array<{ x: number, yBase: number, yTop: number, z: number, halfW: number, halfD: number, cos: number, sin: number }>} */
    this.cameraBlockerBoxes = [];
    /** @type {Array<{ x: number, yBase: number, yTop: number, z: number, radius: number }>} */
    this.cameraBlockerCylinders = [];

    /** @type {Array<Array<{ x: number, z: number, radius: number, surface: string, _stamp: number }>>} */
    this._circleGrid = Array.from({ length: GRID_CELL_COUNT }, () => []);
    /** @type {Array<Array<{ x: number, z: number, halfW: number, halfD: number, cos: number, sin: number, maxExtent: number, isBuilding: boolean, surface: string, hasPorch: boolean, _stamp: number }>>} */
    this._boxGrid = Array.from({ length: GRID_CELL_COUNT }, () => []);
    this._queryStamp = 0;
  }

  /**
   * Configures map bounds, spatial-grid scaling, water presence, and walkable thresholds.
   * Must be called before adding colliders.
   * @param {object} [opts]
   */
  configure({
    minX = -(MAP_CONFIG.islandHalfSize - 4),
    maxX = MAP_CONFIG.islandHalfSize - 4,
    minZ = -(MAP_CONFIG.islandHalfSize - 4),
    maxZ = MAP_CONFIG.islandHalfSize - 4,
    minWalkableHeight = MAP_CONFIG.minWalkableHeight,
    hasWater = true,
    mapType = 'procedural',
  } = {}) {
    this.minX = minX;
    this.maxX = maxX;
    this.minZ = minZ;
    this.maxZ = maxZ;
    this.minWalkableHeight = minWalkableHeight;
    this.hasWater = Boolean(hasWater);
    this.mapType = mapType;

    const span = Math.max(maxX - minX, maxZ - minZ) + 40;
    this.gridCellSize = Math.max(6, Math.ceil(span / GRID_DIM));
    this.gridMinX = (minX + maxX) * 0.5 - this.gridCellSize * (GRID_DIM * 0.5);
    this.gridMinZ = (minZ + maxZ) * 0.5 - this.gridCellSize * (GRID_DIM * 0.5);

    this.circles.length = 0;
    this.boxes.length = 0;
    this.buildings.length = 0;
    this.cameraBlockerBoxes.length = 0;
    this.cameraBlockerCylinders.length = 0;
    for (let i = 0; i < GRID_CELL_COUNT; i += 1) {
      this._circleGrid[i].length = 0;
      this._boxGrid[i].length = 0;
    }
  }

  _cellX(val) {
    const c = Math.floor((val - this.gridMinX) / this.gridCellSize);
    return c < 0 ? 0 : c >= GRID_DIM ? GRID_DIM - 1 : c;
  }

  _cellZ(val) {
    const c = Math.floor((val - this.gridMinZ) / this.gridCellSize);
    return c < 0 ? 0 : c >= GRID_DIM ? GRID_DIM - 1 : c;
  }

  /**
   * Registers a 3D height-aware oriented box for camera anti-clipping (buildings, towers).
   * @param {number} x
   * @param {number} yBase
   * @param {number} yTop
   * @param {number} z
   * @param {number} width
   * @param {number} depth
   * @param {number} [rotY=0]
   */
  addCameraBlockerBox(x, yBase, yTop, z, width, depth, rotY = 0) {
    this.cameraBlockerBoxes.push({
      x,
      yBase,
      yTop,
      z,
      halfW: width * 0.5,
      halfD: depth * 0.5,
      cos: Math.cos(-rotY),
      sin: Math.sin(-rotY),
    });
  }

  /**
   * Registers a 3D vertical cylinder blocker for camera anti-clipping (large boulders).
   * @param {number} x
   * @param {number} yBase
   * @param {number} yTop
   * @param {number} z
   * @param {number} radius
   */
  addCameraBlockerCylinder(x, yBase, yTop, z, radius) {
    this.cameraBlockerCylinders.push({ x, yBase, yTop, z, radius });
  }

  /**
   * Register a circular obstacle (tree trunk, boulder, barrel).
   * @param {number} x
   * @param {number} z
   * @param {number} radius
   * @param {string} [surface='dirt']
   */
  addCircle(x, z, radius, surface = 'dirt') {
    const circle = { x, z, radius, surface, _stamp: 0 };
    this.circles.push(circle);

    const minCx = this._cellX(x - radius);
    const maxCx = this._cellX(x + radius);
    const minCz = this._cellZ(z - radius);
    const maxCz = this._cellZ(z + radius);
    for (let cz = minCz; cz <= maxCz; cz += 1) {
      const row = cz * GRID_DIM;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        this._circleGrid[row + cx].push(circle);
      }
    }
  }

  /**
   * Register an oriented rectangular obstacle (building, crate, fence).
   * @param {number} x
   * @param {number} z
   * @param {number} width
   * @param {number} depth
   * @param {number} [rotY=0]
   * @param {boolean} [isBuilding=false]
   * @param {string} [surface='dirt']
   * @param {boolean} [hasPorch=false]
   */
  addBox(x, z, width, depth, rotY = 0, isBuilding = false, surface = 'dirt', hasPorch = false) {
    const halfW = width * 0.5;
    const halfD = depth * 0.5;
    const maxExtent = Math.hypot(halfW, halfD);
    const box = {
      x,
      z,
      halfW,
      halfD,
      cos: Math.cos(-rotY),
      sin: Math.sin(-rotY),
      maxExtent,
      isBuilding,
      surface,
      hasPorch,
      _stamp: 0,
    };
    this.boxes.push(box);
    if (isBuilding) {
      this.buildings.push(box);
    }

    const minCx = this._cellX(x - maxExtent);
    const maxCx = this._cellX(x + maxExtent);
    const minCz = this._cellZ(z - maxExtent);
    const maxCz = this._cellZ(z + maxExtent);
    for (let cz = minCz; cz <= maxCz; cz += 1) {
      const row = cz * GRID_DIM;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        this._boxGrid[row + cx].push(box);
      }
    }
  }

  /**
   * Resolve circle-vs-world collisions iteratively for smooth wall sliding,
   * and prevent the entity from leaving playable bounds or stepping into deep water.
   *
   * @param {number} prevX
   * @param {number} prevZ
   * @param {number} nextX
   * @param {number} nextZ
   * @param {number} playerRadius
   * @param {{ x: number, z: number }} out
   */
  resolve(prevX, prevZ, nextX, nextZ, playerRadius, out) {
    let px = nextX;
    let pz = nextZ;

    px = Math.max(this.minX, Math.min(this.maxX, px));
    pz = Math.max(this.minZ, Math.min(this.maxZ, pz));

    const pad = playerRadius + 3.0;
    const minCx = this._cellX(px - pad);
    const maxCx = this._cellX(px + pad);
    const minCz = this._cellZ(pz - pad);
    const maxCz = this._cellZ(pz + pad);

    // 3 solver passes allow clean corner sliding between adjacent walls/trees
    for (let pass = 0; pass < 3; pass += 1) {
      const stamp = (this._queryStamp += 1);

      for (let cz = minCz; cz <= maxCz; cz += 1) {
        const row = cz * GRID_DIM;
        for (let cx = minCx; cx <= maxCx; cx += 1) {
          const cellIdx = row + cx;

          // 1. Circle colliders (trees, rocks, barrels)
          const cList = this._circleGrid[cellIdx];
          for (let i = 0; i < cList.length; i += 1) {
            const c = cList[i];
            if (c._stamp === stamp) continue;
            c._stamp = stamp;

            const minDist = playerRadius + c.radius;
            const dx = px - c.x;
            const dz = pz - c.z;
            const distSq = dx * dx + dz * dz;

            if (distSq < minDist * minDist) {
              if (distSq > 1e-6) {
                const dist = Math.sqrt(distSq);
                const push = minDist - dist;
                px += (dx / dist) * push;
                pz += (dz / dist) * push;
              } else {
                px += minDist;
              }
            }
          }

          // 2. Oriented Box colliders (buildings, fences, crates)
          const bList = this._boxGrid[cellIdx];
          for (let i = 0; i < bList.length; i += 1) {
            const b = bList[i];
            if (b._stamp === stamp) continue;
            b._stamp = stamp;

            const relX = px - b.x;
            const relZ = pz - b.z;

            // Transform player center into box local coordinates
            const localX = relX * b.cos - relZ * b.sin;
            const localZ = relX * b.sin + relZ * b.cos;

            const clampedX = Math.max(-b.halfW, Math.min(b.halfW, localX));
            const clampedZ = Math.max(-b.halfD, Math.min(b.halfD, localZ));

            const diffX = localX - clampedX;
            const diffZ = localZ - clampedZ;
            const distSq = diffX * diffX + diffZ * diffZ;

            if (distSq < playerRadius * playerRadius) {
              let pushLocalX = 0;
              let pushLocalZ = 0;

              if (distSq > 1e-6) {
                const dist = Math.sqrt(distSq);
                const push = playerRadius - dist;
                pushLocalX = (diffX / dist) * push;
                pushLocalZ = (diffZ / dist) * push;
              } else {
                // Center is inside box: push out along nearest edge
                const penX = b.halfW - Math.abs(localX);
                const penZ = b.halfD - Math.abs(localZ);
                if (penX < penZ) {
                  pushLocalX = (localX >= 0 ? 1 : -1) * (penX + playerRadius);
                } else {
                  pushLocalZ = (localZ >= 0 ? 1 : -1) * (penZ + playerRadius);
                }
              }

              // Rotate push back to world space
              px += pushLocalX * b.cos + pushLocalZ * b.sin;
              pz += -pushLocalX * b.sin + pushLocalZ * b.cos;
            }
          }
        }
      }
    }

    // 3. Shoreline / walkable boundary: allow sliding cleanly inside playable area
    if (this.hasWater) {
      const hNext = getTerrainHeight(px, pz);
      if (hNext < this.minWalkableHeight) {
        const hSlideX = getTerrainHeight(px, prevZ);
        const hSlideZ = getTerrainHeight(prevX, pz);

        if (hSlideX >= this.minWalkableHeight) {
          pz = prevZ;
        } else if (hSlideZ >= this.minWalkableHeight) {
          px = prevX;
        } else {
          // Push gently inland toward island center (0, 0)
          const len = Math.hypot(px, pz) || 1;
          px = prevX - (px / len) * 0.05;
          pz = prevZ - (pz / len) * 0.05;
        }
      }
    } else if (!isWalkablePoint(px, pz)) {
      if (isWalkablePoint(px, prevZ)) {
        pz = prevZ;
      } else if (isWalkablePoint(prevX, pz)) {
        px = prevX;
      } else {
        const len = Math.hypot(px, pz) || 1;
        px = prevX - (px / len) * 0.05;
        pz = prevZ - (pz / len) * 0.05;
      }
    }

    px = Math.max(this.minX, Math.min(this.maxX, px));
    pz = Math.max(this.minZ, Math.min(this.maxZ, pz));

    out.x = px;
    out.z = pz;
    return out;
  }

  /**
   * Returns true if circle (x, z, radius) is clear of all obstacles and inside walkable map ground.
   * @param {number} x
   * @param {number} z
   * @param {number} [radius=0.8]
   * @returns {boolean}
   */
  hasClearance(x, z, radius = 0.8) {
    if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) {
      return false;
    }
    if (this.hasWater) {
      if (getTerrainHeight(x, z) < this.minWalkableHeight + 0.15) {
        return false;
      }
    } else if (!isWalkablePoint(x, z)) {
      return false;
    }

    const pad = radius + 2.0;
    const minCx = this._cellX(x - pad);
    const maxCx = this._cellX(x + pad);
    const minCz = this._cellZ(z - pad);
    const maxCz = this._cellZ(z + pad);
    const stamp = (this._queryStamp += 1);

    for (let cz = minCz; cz <= maxCz; cz += 1) {
      const row = cz * GRID_DIM;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const cellIdx = row + cx;

        const cList = this._circleGrid[cellIdx];
        for (let i = 0; i < cList.length; i += 1) {
          const c = cList[i];
          if (c._stamp === stamp) continue;
          c._stamp = stamp;
          const minD = radius + c.radius;
          const dx = x - c.x;
          const dz = z - c.z;
          if (dx * dx + dz * dz < minD * minD) {
            return false;
          }
        }

        const bList = this._boxGrid[cellIdx];
        for (let i = 0; i < bList.length; i += 1) {
          const b = bList[i];
          if (b._stamp === stamp) continue;
          b._stamp = stamp;
          const relX = x - b.x;
          const relZ = z - b.z;
          const lx = relX * b.cos - relZ * b.sin;
          const lz = relX * b.sin + relZ * b.cos;
          if (Math.abs(lx) < b.halfW + radius && Math.abs(lz) < b.halfD + radius) {
            return false;
          }
        }
      }
    }

    return true;
  }

  /**
   * Fast point-vs-obstacle check for bullet hits using the 2D spatial hash grid.
   * @param {number} x
   * @param {number} z
   * @param {number} [padding=0.12]
   * @returns {boolean}
   */
  isPointBlocked(x, z, padding = 0.12) {
    const cx = this._cellX(x);
    const cz = this._cellZ(z);
    const cellIdx = cz * GRID_DIM + cx;

    const cList = this._circleGrid[cellIdx];
    for (let i = 0; i < cList.length; i += 1) {
      const c = cList[i];
      const dx = x - c.x;
      const dz = z - c.z;
      const r = c.radius + padding;
      if (dx * dx + dz * dz <= r * r) return true;
    }

    const bList = this._boxGrid[cellIdx];
    for (let i = 0; i < bList.length; i += 1) {
      const b = bList[i];
      const relX = x - b.x;
      const relZ = z - b.z;
      const lx = relX * b.cos - relZ * b.sin;
      const lz = relX * b.sin + relZ * b.cos;
      if (Math.abs(lx) <= b.halfW + padding && Math.abs(lz) <= b.halfD + padding) return true;
    }

    return false;
  }

  /**
   * Checks whether the 2D line segment (x1, z1) -> (x2, z2) intersects any building OBB.
   * Used for partial blast blocking by buildings on grenade explosions.
   * @param {number} x1
   * @param {number} z1
   * @param {number} x2
   * @param {number} z2
   * @returns {boolean}
   */
  isBlockedByBuilding(x1, z1, x2, z2) {
    for (let i = 0; i < this.buildings.length; i += 1) {
      const b = this.buildings[i];
      const r1x = x1 - b.x;
      const r1z = z1 - b.z;
      const r2x = x2 - b.x;
      const r2z = z2 - b.z;

      const lx1 = r1x * b.cos - r1z * b.sin;
      const lz1 = r1x * b.sin + r1z * b.cos;
      const lx2 = r2x * b.cos - r2z * b.sin;
      const lz2 = r2x * b.sin + r2z * b.cos;

      const dx = lx2 - lx1;
      const dz = lz2 - lz1;

      let tMin = 0;
      let tMax = 1;

      if (Math.abs(dx) < 1e-6) {
        if (lx1 < -b.halfW || lx1 > b.halfW) continue;
      } else {
        let t1 = (-b.halfW - lx1) / dx;
        let t2 = (b.halfW - lx1) / dx;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      if (Math.abs(dz) < 1e-6) {
        if (lz1 < -b.halfD || lz1 > b.halfD) continue;
      } else {
        let t1 = (-b.halfD - lz1) / dz;
        let t2 = (b.halfD - lz1) / dz;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      return true;
    }

    return false;
  }

  /**
   * Returns earliest parametric hit t in [0, 1] along 2D segment (x1, z1) -> (x2, z2)
   * against any building OBB (expanded slightly by padding). Returns 1 if unblocked.
   * @param {number} x1
   * @param {number} z1
   * @param {number} x2
   * @param {number} z2
   * @param {number} [padding=0.35]
   * @returns {number}
   */
  getSegmentBuildingHitT(x1, z1, x2, z2, padding = 0.35) {
    let bestT = 1;
    for (let i = 0; i < this.buildings.length; i += 1) {
      const b = this.buildings[i];
      const r1x = x1 - b.x;
      const r1z = z1 - b.z;
      const r2x = x2 - b.x;
      const r2z = z2 - b.z;

      const lx1 = r1x * b.cos - r1z * b.sin;
      const lz1 = r1x * b.sin + r1z * b.cos;
      const lx2 = r2x * b.cos - r2z * b.sin;
      const lz2 = r2x * b.sin + r2z * b.cos;

      const dx = lx2 - lx1;
      const dz = lz2 - lz1;
      const hw = b.halfW + padding;
      const hd = b.halfD + padding;

      if (Math.abs(lx1) < hw && Math.abs(lz1) < hd) {
        continue;
      }

      let tMin = 0;
      let tMax = bestT;

      if (Math.abs(dx) < 1e-6) {
        if (lx1 < -hw || lx1 > hw) continue;
      } else {
        let t1 = (-hw - lx1) / dx;
        let t2 = (hw - lx1) / dx;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      if (Math.abs(dz) < 1e-6) {
        if (lz1 < -hd || lz1 > hd) continue;
      } else {
        let t1 = (-hd - lz1) / dz;
        let t2 = (hd - lz1) / dz;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      if (tMin > 0.02 && tMin < bestT) {
        bestT = tMin;
      }
    }
    return bestT;
  }

  /**
   * 3D height-aware camera anti-clipping segment test against buildings, towers, and large rocks.
   * Returns earliest parametric hit t in [0.02, 1] along 3D segment (x1, y1, z1) -> (x2, y2, z2).
   *
   * @param {number} x1
   * @param {number} y1
   * @param {number} z1
   * @param {number} x2
   * @param {number} y2
   * @param {number} z2
   * @param {number} [padding=0.34]
   * @returns {number}
   */
  getCameraSegmentHitT(x1, y1, z1, x2, y2, z2, padding = 0.34) {
    let bestT = 1;
    const dy = y2 - y1;

    // 1. 3D Building / Tower OBBs
    for (let i = 0; i < this.cameraBlockerBoxes.length; i += 1) {
      const b = this.cameraBlockerBoxes[i];
      const r1x = x1 - b.x;
      const r1z = z1 - b.z;
      const r2x = x2 - b.x;
      const r2z = z2 - b.z;

      const lx1 = r1x * b.cos - r1z * b.sin;
      const lz1 = r1x * b.sin + r1z * b.cos;
      const lx2 = r2x * b.cos - r2z * b.sin;
      const lz2 = r2x * b.sin + r2z * b.cos;

      // Skip if pivot origin is strictly inside building body (handled by wall fade/hide)
      if (
        Math.abs(lx1) < b.halfW - 0.04 &&
        Math.abs(lz1) < b.halfD - 0.04 &&
        y1 >= b.yBase &&
        y1 <= b.yTop
      ) {
        continue;
      }

      const dx = lx2 - lx1;
      const dz = lz2 - lz1;
      const effPad = Math.abs(lx1) < b.halfW + padding && Math.abs(lz1) < b.halfD + padding ? 0.08 : padding;
      const hw = b.halfW + effPad;
      const hd = b.halfD + effPad;
      const minY = b.yBase - 0.2;
      const maxY = b.yTop + 0.3;

      let tMin = 0;
      let tMax = bestT;

      if (Math.abs(dx) < 1e-6) {
        if (lx1 < -hw || lx1 > hw) continue;
      } else {
        let t1 = (-hw - lx1) / dx;
        let t2 = (hw - lx1) / dx;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      if (Math.abs(dz) < 1e-6) {
        if (lz1 < -hd || lz1 > hd) continue;
      } else {
        let t1 = (-hd - lz1) / dz;
        let t2 = (hd - lz1) / dz;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      if (Math.abs(dy) < 1e-6) {
        if (y1 < minY || y1 > maxY) continue;
      } else {
        let t1 = (minY - y1) / dy;
        let t2 = (maxY - y1) / dy;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) continue;
      }

      if (tMax > 0.02 && tMin < bestT) {
        const hit = tMin > 0.02 ? tMin : 0.02;
        if (hit < bestT) bestT = hit;
      }
    }

    // 2. Large Rock / Boulder Vertical Cylinders
    const segDx = x2 - x1;
    const segDz = z2 - z1;
    const a = segDx * segDx + segDz * segDz;
    if (a > 1e-6) {
      for (let i = 0; i < this.cameraBlockerCylinders.length; i += 1) {
        const c = this.cameraBlockerCylinders[i];
        const r = c.radius + 0.28;
        const ox = x1 - c.x;
        const oz = z1 - c.z;
        const b = 2 * (ox * segDx + oz * segDz);
        const cc = ox * ox + oz * oz - r * r;
        const disc = b * b - 4 * a * cc;
        if (disc < 0) continue;

        const sqrtD = Math.sqrt(disc);
        const tHit = (-b - sqrtD) / (2 * a);
        if (tHit <= 0.02 || tHit >= bestT) continue;

        const hy = y1 + dy * tHit;
        if (hy >= c.yBase - 0.15 && hy <= c.yTop + 0.25) {
          bestT = tHit;
        }
      }
    }

    return bestT;
  }

  /**
   * Checks whether segment (x1, z1) -> (x2, z2) is blocked by buildings, and optionally
   * circular obstacles (trees, rocks, barrels). Zero allocations.
   *
   * @param {number} x1
   * @param {number} z1
   * @param {number} x2
   * @param {number} z2
   * @param {boolean} [includeCircles=true]
   * @returns {boolean}
   */
  isLineBlocked(x1, z1, x2, z2, includeCircles = true) {
    if (this.isBlockedByBuilding(x1, z1, x2, z2)) {
      return true;
    }
    if (!includeCircles) return false;

    const segDx = x2 - x1;
    const segDz = z2 - z1;
    const segLenSq = segDx * segDx + segDz * segDz;
    if (segLenSq < 1e-6) return false;

    const minX = (x1 < x2 ? x1 : x2) - 2.0;
    const maxX = (x1 > x2 ? x1 : x2) + 2.0;
    const minZ = (z1 < z2 ? z1 : z2) - 2.0;
    const maxZ = (z1 > z2 ? z1 : z2) + 2.0;

    const minCx = this._cellX(minX);
    const maxCx = this._cellX(maxX);
    const minCz = this._cellZ(minZ);
    const maxCz = this._cellZ(maxZ);
    const stamp = (this._queryStamp += 1);

    for (let cz = minCz; cz <= maxCz; cz += 1) {
      const row = cz * GRID_DIM;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const cList = this._circleGrid[row + cx];
        for (let i = 0; i < cList.length; i += 1) {
          const c = cList[i];
          if (c._stamp === stamp) continue;
          c._stamp = stamp;
          if (c.radius < 0.35) continue;
          if (c.x < minX || c.x > maxX || c.z < minZ || c.z > maxZ) continue;

          const t = Math.max(
            0.04,
            Math.min(0.96, ((c.x - x1) * segDx + (c.z - z1) * segDz) / segLenSq)
          );
          const projX = x1 + segDx * t;
          const projZ = z1 + segDz * t;
          const dx = c.x - projX;
          const dz = c.z - projZ;
          const hitR = c.radius * 0.92;
          if (dx * dx + dz * dz <= hitR * hitR) {
            return true;
          }
        }
      }
    }

    return false;
  }

  /**
   * Finds a cover position on the far side of a nearby building or rock relative to (threatX, threatZ).
   * @param {number} px
   * @param {number} pz
   * @param {number} threatX
   * @param {number} threatZ
   * @param {number} maxRadius
   * @param {{ x: number, z: number }} out
   * @returns {boolean}
   */
  findNearestCover(px, pz, threatX, threatZ, maxRadius, out) {
    let bestScore = Infinity;
    let found = false;
    const maxSq = maxRadius * maxRadius;

    for (let i = 0; i < this.buildings.length; i += 1) {
      const b = this.buildings[i];
      const dx = b.x - px;
      const dz = b.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq > maxSq) continue;

      const tdx = b.x - threatX;
      const tdz = b.z - threatZ;
      const tLen = Math.hypot(tdx, tdz) || 1;
      const offset = Math.max(b.halfW, b.halfD) + 1.6;
      const cx = b.x + (tdx / tLen) * offset;
      const cz = b.z + (tdz / tLen) * offset;
      if (cx < this.minX || cx > this.maxX || cz < this.minZ || cz > this.maxZ) continue;
      if (this.hasWater) {
        if (getTerrainHeight(cx, cz) < this.minWalkableHeight + 0.2) continue;
      } else if (!isWalkablePoint(cx, cz)) {
        continue;
      }

      const score = Math.hypot(cx - px, cz - pz);
      if (score < bestScore) {
        bestScore = score;
        out.x = cx;
        out.z = cz;
        found = true;
      }
    }

    const minCx = this._cellX(px - maxRadius);
    const maxCx = this._cellX(px + maxRadius);
    const minCz = this._cellZ(pz - maxRadius);
    const maxCz = this._cellZ(pz + maxRadius);
    const stamp = (this._queryStamp += 1);

    for (let czIdx = minCz; czIdx <= maxCz; czIdx += 1) {
      const row = czIdx * GRID_DIM;
      for (let cxIdx = minCx; cxIdx <= maxCx; cxIdx += 1) {
        const cList = this._circleGrid[row + cxIdx];
        for (let i = 0; i < cList.length; i += 1) {
          const c = cList[i];
          if (c._stamp === stamp) continue;
          c._stamp = stamp;
          if (c.radius < 0.72) continue;
          const dx = c.x - px;
          const dz = c.z - pz;
          const dSq = dx * dx + dz * dz;
          if (dSq > maxSq) continue;

          const tdx = c.x - threatX;
          const tdz = c.z - threatZ;
          const tLen = Math.hypot(tdx, tdz) || 1;
          const cx = c.x + (tdx / tLen) * (c.radius + 1.35);
          const cz = c.z + (tdz / tLen) * (c.radius + 1.35);
          if (cx < this.minX || cx > this.maxX || cz < this.minZ || cz > this.maxZ) continue;
          if (this.hasWater) {
            if (getTerrainHeight(cx, cz) < this.minWalkableHeight + 0.2) continue;
          } else if (!isWalkablePoint(cx, cz)) {
            continue;
          }

          const score = Math.hypot(cx - px, cz - pz) + 3.0;
          if (score < bestScore) {
            bestScore = score;
            out.x = cx;
            out.z = cz;
            found = true;
          }
        }
      }
    }

    return found;
  }

  /**
   * Classifies ground surface at (x, z) for footsteps:
   * 'water' | 'sand' | 'dirt' | 'wood' | 'grass'
   * @param {number} x
   * @param {number} z
   * @returns {'water' | 'sand' | 'dirt' | 'wood' | 'grass'}
   */
  getGroundSurface(x, z) {
    const h = getTerrainHeight(x, z);
    if (this.hasWater && h <= 0.44) return 'water';

    // Wooden porch steps in front of houses
    for (let i = 0; i < this.buildings.length; i += 1) {
      const b = this.buildings[i];
      if (!b.hasPorch) continue;
      const relX = x - b.x;
      const relZ = z - b.z;
      const lx = relX * b.cos - relZ * b.sin;
      const lz = relX * b.sin + relZ * b.cos;
      if (Math.abs(lx) <= 1.2 && lz >= b.halfD - 0.1 && lz <= b.halfD + 1.05) {
        return 'wood';
      }
    }

    if (h < 1.38) return 'sand';

    const road = getMinRoadDistance(x, z);
    if (road.distance <= road.width * 0.65) {
      return 'dirt';
    }
    return 'grass';
  }

  /**
   * Classifies hit surface at bullet impact point (x, z) for impact SFX:
   * 'wood' | 'metal' | 'dirt'
   * @param {number} x
   * @param {number} z
   * @returns {'wood' | 'metal' | 'dirt'}
   */
  getImpactSurface(x, z) {
    const minCx = this._cellX(x - 1.5);
    const maxCx = this._cellX(x + 1.5);
    const minCz = this._cellZ(z - 1.5);
    const maxCz = this._cellZ(z + 1.5);
    const stamp = (this._queryStamp += 1);

    for (let cz = minCz; cz <= maxCz; cz += 1) {
      const row = cz * GRID_DIM;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const cellIdx = row + cx;

        const cList = this._circleGrid[cellIdx];
        for (let i = 0; i < cList.length; i += 1) {
          const c = cList[i];
          if (c._stamp === stamp) continue;
          c._stamp = stamp;
          const dx = x - c.x;
          const dz = z - c.z;
          const r = c.radius + 0.16;
          if (dx * dx + dz * dz <= r * r) {
            return c.surface === 'wood' ? 'wood' : c.surface === 'metal' ? 'metal' : 'dirt';
          }
        }

        const bList = this._boxGrid[cellIdx];
        for (let i = 0; i < bList.length; i += 1) {
          const b = bList[i];
          if (b._stamp === stamp) continue;
          b._stamp = stamp;
          const relX = x - b.x;
          const relZ = z - b.z;
          const lx = relX * b.cos - relZ * b.sin;
          const lz = relX * b.sin + relZ * b.cos;
          if (Math.abs(lx) <= b.halfW + 0.16 && Math.abs(lz) <= b.halfD + 0.16) {
            return b.surface === 'wood' ? 'wood' : b.surface === 'metal' ? 'metal' : 'dirt';
          }
        }
      }
    }

    return 'dirt';
  }

  /**
   * Returns [0..1] shelter factor indicating whether the player is inside or
   * closely sheltered by a building (0 = open air, 1 = indoors / under overhang).
   * Zero allocations.
   *
   * @param {number} x
   * @param {number} z
   * @returns {number}
   */
  getBuildingShelterFactor(x, z) {
    let best = 0;
    for (let i = 0; i < this.buildings.length; i += 1) {
      const b = this.buildings[i];
      const relX = x - b.x;
      const relZ = z - b.z;
      const lx = relX * b.cos - relZ * b.sin;
      const lz = relX * b.sin + relZ * b.cos;
      const dx = Math.max(0, Math.abs(lx) - b.halfW);
      const dz = Math.max(0, Math.abs(lz) - b.halfD);
      if (dx <= 0.15 && dz <= 0.15) {
        return 1;
      }
      const distOut = Math.hypot(dx, dz);
      if (distOut < 3.2) {
        const overhangScale = b.hasPorch && lz > b.halfD && Math.abs(lx) <= 1.8 ? 0.8 : 0.55;
        const factor = (1 - distOut / 3.2) * overhangScale;
        if (factor > best) best = factor;
      }
    }
    return best;
  }

  /**
   * Returns [0..1] ocean shoreline proximity based on local & nearby terrain height.
   * Zero allocations.
   *
   * @param {number} x
   * @param {number} z
   * @returns {number}
   */
  getWaterProximity(x, z) {
    if (!this.hasWater) return 0;
    const h = getTerrainHeight(x, z);
    if (h <= 0.45) return 1;
    let minH = h;
    const probe = 24;
    const h1 = getTerrainHeight(x + probe, z);
    const h2 = getTerrainHeight(x - probe, z);
    const h3 = getTerrainHeight(x, z + probe);
    const h4 = getTerrainHeight(x, z - probe);
    if (h1 < minH) minH = h1;
    if (h2 < minH) minH = h2;
    if (h3 < minH) minH = h3;
    if (h4 < minH) minH = h4;
    const eff = h < minH + 0.55 ? h : minH + 0.55;
    const t = 1 - (eff - 0.45) / 2.9;
    return t <= 0 ? 0 : t >= 1 ? 1 : t;
  }
}
