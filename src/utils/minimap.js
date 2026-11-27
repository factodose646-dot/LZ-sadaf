import { DEFAULT_MAP_ID, getMapById } from '../data/maps.js';
import { BUILDING_LAYOUT } from '../world/buildings.js';
import { MAP_CONFIG, MAP_ROADS, MAP_ZONES } from '../world/mapData.js';
import { getTerrainHeight } from '../world/terrain.js';

const MAP_RES = 200;

function buildStaticMapCanvas() {
  const half = MAP_CONFIG.islandHalfSize;
  const tf = {
    centerX: 0,
    centerZ: 0,
    sizeX: MAP_CONFIG.islandSize,
    sizeZ: MAP_CONFIG.islandSize,
    scale: MAP_RES / MAP_CONFIG.islandSize,
    toX: (wx) => ((wx + half) / MAP_CONFIG.islandSize) * MAP_RES,
    toY: (wz) => ((wz + half) / MAP_CONFIG.islandSize) * MAP_RES,
  };

  const offscreen = document.createElement('canvas');
  offscreen.width = MAP_RES;
  offscreen.height = MAP_RES;
  const ctx = offscreen.getContext('2d');
  if (!ctx) return { offscreen, tf };

  // 1. Ocean & terrain elevation raster (2x2px blocks = 10,000 samples, < 2ms once)
  const step = 2;
  for (let py = 0; py < MAP_RES; py += step) {
    const wz = (py / MAP_RES) * MAP_CONFIG.islandSize - MAP_CONFIG.islandHalfSize;
    for (let px = 0; px < MAP_RES; px += step) {
      const wx = (px / MAP_RES) * MAP_CONFIG.islandSize - MAP_CONFIG.islandHalfSize;
      const h = getTerrainHeight(wx, wz);

      if (h < 0) {
        ctx.fillStyle = h > -0.8 ? '#23668e' : '#184b6e';
      } else if (h < 1.35) {
        ctx.fillStyle = '#c8b67b';
      } else if (h < 5.3) {
        ctx.fillStyle = '#4d8a45';
      } else {
        ctx.fillStyle = '#687362';
      }
      ctx.fillRect(px, py, step, step);
    }
  }

  // 2. Dirt paths connecting POIs
  ctx.strokeStyle = 'rgba(138, 108, 70, 0.85)';
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.4;
  for (let i = 0; i < MAP_ROADS.length; i += 1) {
    const road = MAP_ROADS[i];
    const ax = tf.toX(road.from.x);
    const ay = tf.toY(road.from.z);
    const bx = tf.toX(road.to.x);
    const by = tf.toY(road.to.z);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }

  // 3. Building footprints
  ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
  for (let i = 0; i < BUILDING_LAYOUT.length; i += 1) {
    const b = BUILDING_LAYOUT[i];
    const cx = tf.toX(b.x);
    const cy = tf.toY(b.z);
    const bw = Math.max(2.5, b.w * tf.scale);
    const bd = Math.max(2.5, b.d * tf.scale);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-b.rotY);
    ctx.fillRect(-bw * 0.5, -bd * 0.5, bw, bd);
    ctx.restore();
  }

  // 4. Subtle POI names
  ctx.font = '700 8px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < MAP_ZONES.length; i += 1) {
    const z = MAP_ZONES[i];
    const px = tf.toX(z.x);
    const py = tf.toY(z.z);
    ctx.fillStyle = 'rgba(10, 15, 22, 0.72)';
    ctx.fillText(z.name, px + 0.8, py + 0.8);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
    ctx.fillText(z.name, px, py);
  }

  return { offscreen, tf };
}

/**
 * Lightweight 2D Canvas minimap showing the active arena, cargo plane flight path,
 * plane icon, bot dots, and player directional arrow.
 *
 * @param {HTMLElement} parentEl
 */
export function createMinimap(parentEl) {
  let { offscreen: staticCanvas, tf } = buildStaticMapCanvas();

  const canvas = document.createElement('canvas');
  canvas.className = 'minimap-canvas';
  canvas.width = MAP_RES;
  canvas.height = MAP_RES;
  canvas.setAttribute('aria-label', 'Island Wilds minimap');
  parentEl.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  let scale = tf.scale;
  let toX = tf.toX;
  let toY = tf.toY;

  const COMBAT_ARROW_RANGE_SQ = 120 * 120;
  const MAX_COMBAT_ARROWS = 8;
  const combatArrowPool = [];
  for (let i = 0; i < MAX_COMBAT_ARROWS; i += 1) {
    combatArrowPool.push({ bot: null, score: Infinity });
  }

  return {
    canvas,

    /**
     * Ensures static minimap labels match Island Wilds.
     * @param {object} mapConfig
     */
    setMap(mapConfig) {
      const activeMap = mapConfig || getMapById(DEFAULT_MAP_ID);
      canvas.setAttribute('aria-label', `${activeMap.name} minimap`);
    },

    /**
     * @param {object} data
     * @param {ReturnType<import('../entities/Plane.js').createCargoPlane>} data.plane
     * @param {import('../entities/Player.js').Player} data.player
     * @param {Array<{ x: number, z: number, yaw?: number, dropState: string, isDead?: boolean, colorCss: string, combatIndicatorTimer?: number, combatIndicatorYaw?: number }>} data.bots
     * @param {ReturnType<import('../systems/ZoneSystem.js').createZoneSystem> | null} [data.zone]
     */
    update({ plane, player, bots, zone = null }) {
      if (!ctx) return;

      // Base island bitmap
      ctx.drawImage(staticCanvas, 0, 0);

      // 0. Battle Royale safe zone circles (current = white, next = blue)
      if (zone && zone.isActive) {
        if (zone.hasNextCircle) {
          ctx.save();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(
            toX(zone.nextCenter.x),
            toY(zone.nextCenter.z),
            Math.max(1.5, zone.nextRadius * scale),
            0,
            Math.PI * 2
          );
          ctx.stroke();
          ctx.restore();
        }

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(
          toX(zone.currentCenter.x),
          toY(zone.currentCenter.z),
          Math.max(1.5, zone.currentRadius * scale),
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }

      // 1. Flight path dashed line (while plane is active)
      if (plane.isActive) {
        const sx = toX(plane.startPoint.x);
        const sy = toY(plane.startPoint.z);
        const ex = toX(plane.endPoint.x);
        const ey = toY(plane.endPoint.z);

        ctx.save();
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.restore();
      }

      // 2. Bots (drawn once they jump out of the plane and are alive)
      for (let i = 0; i < bots.length; i += 1) {
        const b = bots[i];
        if (b.dropState === 'in_plane' || b.isDead) continue;
        const bx = toX(b.x);
        const by = toY(b.z);
        ctx.fillStyle = b.colorCss;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(bx, by, b.dropState === 'grounded' ? 2.4 : 2.9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // 2b. Free Fire-like combat markers: small fading red directional arrows
      // for bots that fired or took damage in the last ~3s within 120m (max 8)
      if (player) {
        const px = player.position ? player.position.x : player.x || 0;
        const pz = player.position ? player.position.z : player.z || 0;
        let selectedCount = 0;

        for (let i = 0; i < bots.length; i += 1) {
          const b = bots[i];
          if (b.isDead || b.dropState !== 'grounded') continue;
          const timer = b.combatIndicatorTimer || 0;
          if (timer <= 0) continue;

          const dx = b.x - px;
          const dz = b.z - pz;
          const dSq = dx * dx + dz * dz;
          if (dSq > COMBAT_ARROW_RANGE_SQ) continue;

          // Higher priority for fresher shots/hits and closer bots
          const score = dSq - timer * 900;
          if (selectedCount < MAX_COMBAT_ARROWS) {
            combatArrowPool[selectedCount].bot = b;
            combatArrowPool[selectedCount].score = score;
            selectedCount += 1;
          } else {
            let worstIdx = 0;
            let worstScore = combatArrowPool[0].score;
            for (let k = 1; k < MAX_COMBAT_ARROWS; k += 1) {
              if (combatArrowPool[k].score > worstScore) {
                worstScore = combatArrowPool[k].score;
                worstIdx = k;
              }
            }
            if (score < worstScore) {
              combatArrowPool[worstIdx].bot = b;
              combatArrowPool[worstIdx].score = score;
            }
          }
        }

        if (selectedCount > 0) {
          for (let i = 0; i < selectedCount; i += 1) {
            const b = combatArrowPool[i].bot;
            const timer = b.combatIndicatorTimer || 0;
            const alpha = Math.min(1, timer / 1.15);
            const arrowYaw =
              typeof b.combatIndicatorYaw === 'number' ? b.combatIndicatorYaw : b.yaw || 0;
            const bx = toX(b.x);
            const by = toY(b.z);

            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.translate(bx, by);
            ctx.rotate(Math.PI - arrowYaw);
            ctx.fillStyle = '#ef4444';
            ctx.strokeStyle = '#450a0a';
            ctx.lineWidth = 1.05;
            ctx.beginPath();
            ctx.moveTo(0, -5.2);
            ctx.lineTo(3.6, 3.6);
            ctx.lineTo(0, 1.8);
            ctx.lineTo(-3.6, 3.6);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      // 3. Cargo plane icon
      if (plane.isActive) {
        const px = toX(plane.position.x);
        const py = toY(plane.position.z);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(Math.PI - plane.heading);
        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(1.8, -2);
        ctx.lineTo(7.5, 0.5);
        ctx.lineTo(7.5, 2.5);
        ctx.lineTo(1.6, 1.5);
        ctx.lineTo(1.2, 5.2);
        ctx.lineTo(3.4, 6.8);
        ctx.lineTo(-3.4, 6.8);
        ctx.lineTo(-1.2, 5.2);
        ctx.lineTo(-1.6, 1.5);
        ctx.lineTo(-7.5, 2.5);
        ctx.lineTo(-7.5, 0.5);
        ctx.lineTo(-1.8, -2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 4. Player directional arrow (when jumped / grounded)
      if (player.dropState !== 'in_plane') {
        const plx = toX(player.position.x);
        const ply = toY(player.position.z);
        ctx.save();
        ctx.translate(plx, ply);
        ctx.rotate(Math.PI - player.mesh.rotation.y);
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -6.5);
        ctx.lineTo(4.6, 4.8);
        ctx.lineTo(0, 2.4);
        ctx.lineTo(-4.6, 4.8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    },

    dispose() {
      canvas.remove();
    },
  };
}
