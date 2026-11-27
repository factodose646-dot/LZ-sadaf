/**
 * Math helpers used across engine systems.
 * Kept allocation-free for per-frame loop usage.
 */

export const DEG_TO_RAD = Math.PI / 180;

/**
 * Clamp a numeric value between min and max.
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Frame-rate independent exponential smoothing (lerp).
 * @param {number} current
 * @param {number} target
 * @param {number} lambda - Higher values converge faster.
 * @param {number} dt - Delta time in seconds.
 * @returns {number}
 */
export function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

/**
 * Shortest-path exponential angular smoothing in radians.
 * @param {number} current
 * @param {number} target
 * @param {number} lambda
 * @param {number} dt
 * @returns {number}
 */
export function dampAngle(current, target, lambda, dt) {
  let diff = (target - current + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  diff -= Math.PI;
  return current + diff * (1 - Math.exp(-lambda * dt));
}
