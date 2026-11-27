/**
 * Phase 6 Battle Royale Safe Zone Configuration.
 *
 * 6 progressive shrinking stages across the 400x400 island.
 * Initial circle covers the entire island (radius 215).
 * Zone begins after the cargo plane finishes and ~30s landing buffer elapses.
 */

export const ZONE_INITIAL_RADIUS = 215;
export const ZONE_POST_PLANE_DELAY = 30; // Seconds after plane exits / players land
export const ZONE_CHECK_INTERVAL = 0.2; // 5 checks per second max (200 ms)

/**
 * 6-stage safe zone progression:
 * - waitTime: seconds before this stage starts shrinking (>= 20s for Stages 1-5)
 * - shrinkTime: seconds to smoothly shrink to endRadius
 * - endRadius: target safe circle radius at the end of this stage
 * - dps: damage per second outside the safe circle during this stage
 */
export const ZONE_STAGES = [
  { stage: 1, waitTime: 90, shrinkTime: 50, endRadius: 132, dps: 2 },
  { stage: 2, waitTime: 55, shrinkTime: 40, endRadius: 84, dps: 4 },
  { stage: 3, waitTime: 40, shrinkTime: 30, endRadius: 48, dps: 7 },
  { stage: 4, waitTime: 30, shrinkTime: 22, endRadius: 24, dps: 12 },
  { stage: 5, waitTime: 22, shrinkTime: 16, endRadius: 11, dps: 18 },
  { stage: 6, waitTime: 16, shrinkTime: 12, endRadius: 3.5, dps: 28 },
];
