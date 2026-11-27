import * as THREE from 'three';

const POOL_SIZE = 24;
const DURATION = 0.72;

/**
 * Pooled DOM floating damage numbers projected cleanly from 3D world space.
 * Zero per-hit DOM allocation; transforms are GPU-composited.
 *
 * @param {HTMLElement} container
 */
export function createFloatingDamageSystem(container) {
  const layer = document.createElement('div');
  layer.className = 'dmg-float-layer';
  layer.setAttribute('aria-hidden', 'true');

  const pool = new Array(POOL_SIZE);
  for (let i = 0; i < POOL_SIZE; i += 1) {
    const el = document.createElement('div');
    el.className = 'dmg-float';
    el.style.display = 'none';
    layer.appendChild(el);
    pool[i] = {
      el,
      active: false,
      wx: 0,
      wy: 0,
      wz: 0,
      driftX: 0,
      age: 0,
      isCrit: false,
    };
  }

  container.appendChild(layer);

  let cursor = 0;
  let activeCount = 0;
  const _proj = new THREE.Vector3();

  return {
    spawn(worldX, worldY, worldZ, amount, isHighDamage = false) {
      const dmg = Math.max(1, Math.round(amount));
      const item = pool[cursor];
      cursor = (cursor + 1) % POOL_SIZE;

      if (!item.active) {
        activeCount += 1;
      }

      item.active = true;
      item.wx = worldX + (Math.random() - 0.5) * 0.35;
      item.wy = worldY + 1.85;
      item.wz = worldZ + (Math.random() - 0.5) * 0.35;
      item.driftX = (Math.random() - 0.5) * 26;
      item.age = 0;
      item.isCrit = Boolean(isHighDamage || dmg >= 32);

      item.el.textContent = String(dmg);
      item.el.className = item.isCrit ? 'dmg-float is-crit' : 'dmg-float';
      item.el.style.display = 'block';
    },

    update(dt, camera, viewW, viewH) {
      if (activeCount <= 0) return;

      let remaining = 0;
      for (let i = 0; i < POOL_SIZE; i += 1) {
        const item = pool[i];
        if (!item.active) continue;

        item.age += dt;
        if (item.age >= DURATION) {
          item.active = false;
          item.el.style.display = 'none';
          continue;
        }

        remaining += 1;
        const p = item.age / DURATION;
        const riseWorld = item.wy + p * 1.45;

        _proj.set(item.wx, riseWorld, item.wz).project(camera);
        if (_proj.z > 1 || _proj.z < -1) {
          item.el.style.opacity = '0';
          continue;
        }

        const sx = (_proj.x * 0.5 + 0.5) * viewW + item.driftX * p;
        const sy = (-_proj.y * 0.5 + 0.5) * viewH - p * 22;
        const popScale = item.isCrit
          ? p < 0.18
            ? 0.9 + (p / 0.18) * 0.45
            : 1.35 - p * 0.25
          : p < 0.16
            ? 0.85 + (p / 0.16) * 0.25
            : 1.1 - p * 0.18;
        const alpha = p < 0.6 ? 1 : Math.max(0, 1 - (p - 0.6) / 0.4);

        item.el.style.opacity = alpha.toFixed(2);
        item.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${popScale.toFixed(2)})`;
      }
      activeCount = remaining;
    },

    clear() {
      activeCount = 0;
      for (let i = 0; i < POOL_SIZE; i += 1) {
        pool[i].active = false;
        pool[i].el.style.display = 'none';
      }
    },

    dispose() {
      layer.remove();
    },
  };
}

const HIT_DIR_SLOTS = 3;
const HIT_DIR_DURATION = 1.5;

/**
 * Pooled 3-slot directional hit ring centered around the player's head/character on screen.
 * Rotates dynamically with free-look camera yaw and fades over ~1.5s.
 *
 * @param {HTMLElement} container
 */
export function createHitDirectionIndicator(container) {
  const ringEl = document.createElement('div');
  ringEl.className = 'hit-dir-ring';
  ringEl.setAttribute('aria-hidden', 'true');
  ringEl.style.display = 'none';

  const slots = new Array(HIT_DIR_SLOTS);
  for (let i = 0; i < HIT_DIR_SLOTS; i += 1) {
    const wedge = document.createElement('div');
    wedge.className = 'hit-dir-wedge';
    wedge.style.display = 'none';
    wedge.innerHTML =
      '<svg viewBox="0 0 120 120" focusable="false">' +
      '<path d="M 35 12 A 55 55 0 0 1 85 12 L 77 24 A 40 40 0 0 0 43 24 Z" ' +
      'fill="rgba(239, 68, 68, 0.92)" stroke="rgba(127, 29, 29, 0.95)" stroke-width="1.6" stroke-linejoin="round"/>' +
      '</svg>';
    ringEl.appendChild(wedge);
    slots[i] = {
      el: wedge,
      active: false,
      srcX: 0,
      srcZ: 0,
      age: 0,
    };
  }

  container.appendChild(ringEl);

  const _proj = new THREE.Vector3();
  let activeCount = 0;

  return {
    /**
     * @param {number | null} sourceX
     * @param {number | null} sourceZ
     * @param {number} [playerX=0]
     * @param {number} [playerZ=0]
     */
    spawn(sourceX, sourceZ, playerX = 0, playerZ = 0) {
      if (!Number.isFinite(sourceX) || !Number.isFinite(sourceZ)) return;

      const newAng = Math.atan2(sourceX - playerX, sourceZ - playerZ);
      let chosen = null;
      let oldest = slots[0];

      // Refresh existing slot if hit comes from roughly the same direction (< ~22 deg)
      for (let i = 0; i < HIT_DIR_SLOTS; i += 1) {
        const s = slots[i];
        if (!s.active) {
          if (!chosen) chosen = s;
          continue;
        }
        const curAng = Math.atan2(s.srcX - playerX, s.srcZ - playerZ);
        let diff = (newAng - curAng + Math.PI) % (Math.PI * 2);
        if (diff < 0) diff += Math.PI * 2;
        diff -= Math.PI;
        if (Math.abs(diff) < 0.38) {
          s.srcX = sourceX;
          s.srcZ = sourceZ;
          s.age = 0;
          return;
        }
        if (s.age > oldest.age) {
          oldest = s;
        }
      }

      const target = chosen || oldest;
      if (!target.active) {
        activeCount += 1;
      }
      target.active = true;
      target.srcX = sourceX;
      target.srcZ = sourceZ;
      target.age = 0;
      target.el.style.display = 'block';
    },

    /**
     * @param {number} dt
     * @param {THREE.Camera} camera
     * @param {number} camYaw
     * @param {{ position: { x: number, y: number, z: number }, isDead?: boolean, dropState?: string } | null} player
     * @param {number} viewW
     * @param {number} viewH
     */
    update(dt, camera, camYaw, player, viewW, viewH) {
      if (activeCount <= 0) {
        if (ringEl.style.display !== 'none') ringEl.style.display = 'none';
        return;
      }
      if (!player || player.isDead || player.dropState !== 'grounded') {
        this.clear();
        return;
      }

      const px = player.position.x;
      const py = player.position.y;
      const pz = player.position.z;

      _proj.set(px, py + 1.38, pz).project(camera);
      let sx = viewW * 0.5;
      let sy = viewH * 0.5;
      if (_proj.z >= -1 && _proj.z <= 1) {
        sx = Math.max(54, Math.min(viewW - 54, (_proj.x * 0.5 + 0.5) * viewW));
        sy = Math.max(54, Math.min(viewH - 54, (-_proj.y * 0.5 + 0.5) * viewH));
      }

      ringEl.style.display = 'block';
      ringEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;

      const fwdX = Math.sin(camYaw);
      const fwdZ = Math.cos(camYaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;

      let remaining = 0;
      for (let i = 0; i < HIT_DIR_SLOTS; i += 1) {
        const s = slots[i];
        if (!s.active) continue;

        s.age += dt;
        if (s.age >= HIT_DIR_DURATION) {
          s.active = false;
          s.el.style.display = 'none';
          continue;
        }

        remaining += 1;
        const dx = s.srcX - px;
        const dz = s.srcZ - pz;
        const relFwd = dx * fwdX + dz * fwdZ;
        const relRight = dx * rightX + dz * rightZ;
        const angleRad = Math.atan2(relRight, relFwd);

        const fadeT = s.age < 0.22 ? 1 : Math.max(0, 1 - (s.age - 0.22) / (HIT_DIR_DURATION - 0.22));
        const pulseScale = s.age < 0.14 ? 1.12 - (s.age / 0.14) * 0.12 : 1.0;

        s.el.style.opacity = fadeT.toFixed(3);
        s.el.style.transform = `rotate(${angleRad.toFixed(4)}rad) scale(${pulseScale.toFixed(3)})`;
      }

      activeCount = remaining;
      if (remaining === 0) {
        ringEl.style.display = 'none';
      }
    },

    clear() {
      activeCount = 0;
      ringEl.style.display = 'none';
      for (let i = 0; i < HIT_DIR_SLOTS; i += 1) {
        slots[i].active = false;
        slots[i].el.style.display = 'none';
      }
    },

    dispose() {
      ringEl.remove();
    },
  };
}

