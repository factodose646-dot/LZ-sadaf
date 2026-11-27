/**
 * Last Zone — Map & Minimap Data Registry
 *
 * Single source of truth for island dimensions, deterministic seed,
 * named POI zones (for minimap & future zone system), road network, and spawn.
 */

export const MAP_CONFIG = {
  seed: 20261124,
  islandSize: 400,
  islandHalfSize: 200,
  waterLevel: 0,
  minWalkableHeight: 0.25, // Prevents player from walking into deep water
  playerSpawn: { x: 0, z: 42 },
};

/**
 * 6 named Points of Interest (POIs) distributed across the 400x400 island.
 * Coordinates use world space (X: west-east, Z: north-south).
 */
export const MAP_ZONES = [
  {
    id: 'village',
    name: 'Village',
    x: 4,
    z: 14,
    radius: 32,
    plateauHeight: 2.8,
    groundTint: 0x5c8e4d,
    color: '#e2a44c',
  },
  {
    id: 'cargo_bay',
    name: 'Cargo Bay',
    x: -88,
    z: 82,
    radius: 34,
    plateauHeight: 1.9,
    groundTint: 0x6f7a6e,
    color: '#60a5fa',
  },
  {
    id: 'office',
    name: 'Office',
    x: -74,
    z: -56,
    radius: 30,
    plateauHeight: 3.4,
    groundTint: 0x69786b,
    color: '#94a3b8',
  },
  {
    id: 'rocky_hills',
    name: 'Rocky Hills',
    x: 10,
    z: -108,
    radius: 36,
    plateauHeight: 6.4,
    groundTint: 0x6c7c57,
    color: '#a78bfa',
  },
  {
    id: 'farm',
    name: 'Farm',
    x: 82,
    z: -64,
    radius: 34,
    plateauHeight: 3.0,
    groundTint: 0x6b9444,
    color: '#f59e0b',
  },
  {
    id: 'forest',
    name: 'Forest',
    x: 94,
    z: 42,
    radius: 38,
    plateauHeight: 3.2,
    groundTint: 0x3f7540,
    color: '#34d399',
  },
];

/**
 * Dirt path segments connecting the 6 POIs.
 * Used both for terrain vertex coloring and keeping trees/rocks off paths.
 */
export const MAP_ROADS = [
  { from: { x: 4, z: 14 }, to: { x: -88, z: 82 }, width: 4.4 }, // Village -> Cargo Bay
  { from: { x: 4, z: 14 }, to: { x: -74, z: -56 }, width: 4.2 }, // Village -> Office
  { from: { x: 4, z: 14 }, to: { x: 82, z: -64 }, width: 4.2 }, // Village -> Farm
  { from: { x: 4, z: 14 }, to: { x: 94, z: 42 }, width: 4.0 }, // Village -> Forest
  { from: { x: -74, z: -56 }, to: { x: 10, z: -108 }, width: 3.8 }, // Office -> Rocky Hills
  { from: { x: 82, z: -64 }, to: { x: 10, z: -108 }, width: 3.8 }, // Farm -> Rocky Hills
  { from: { x: 82, z: -64 }, to: { x: 94, z: 42 }, width: 3.6 }, // Farm -> Forest
];

/**
 * Look up a zone descriptor by id.
 * @param {string} id
 */
export function getZoneById(id) {
  return MAP_ZONES.find((zone) => zone.id === id) || null;
}

/**
 * Returns the POI zone containing or nearest to (x, z) within threshold.
 * @param {number} x
 * @param {number} z
 * @returns {typeof MAP_ZONES[number] | null}
 */
export function getNearestZone(x, z) {
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < MAP_ZONES.length; i += 1) {
    const zone = MAP_ZONES[i];
    const d = Math.hypot(x - zone.x, z - zone.z);
    if (d <= zone.radius * 1.35 && d < bestDist) {
      bestDist = d;
      best = zone;
    }
  }
  return best;
}
