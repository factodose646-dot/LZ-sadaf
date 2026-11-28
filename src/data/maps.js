import { ZONE_INITIAL_RADIUS, ZONE_POST_PLANE_DELAY, ZONE_STAGES } from './zoneConfig.js';
import { MAP_CONFIG, MAP_ZONES } from '../world/mapData.js';

export const DEFAULT_MAP_ID = 'island';

/**
 * Playable battleground registry for Last Zone (Island Wilds).
 */
export const MAPS = {
  island: {
    id: 'island',
    name: 'Island Wilds',
    subtitle: 'Tropical Island',
    badgeText: '20 Players',
    shortBadge: '20P',
    previewImage: 'ui/map-island.webp',
    type: 'procedural',
    dimensionsLabel: '400 x 400',
    totalPlayers: 20,
    humanCount: 1,
    botCount: 19,
    hasWater: true,
    waterLevel: MAP_CONFIG.waterLevel,
    minWalkableHeight: MAP_CONFIG.minWalkableHeight,
    defaultGroundY: 1.5,
    playerSpawn: { ...MAP_CONFIG.playerSpawn },
    bounds: {
      minX: -196,
      maxX: 196,
      minZ: -196,
      maxZ: 196,
    },
    sizeX: 400,
    sizeZ: 400,
    plane: {
      altitude: 120,
      speed: 26,
      halfSpan: 215,
      crossOffset: 32,
      jumpWindowStart: 0.1,
      jumpWindowEnd: 0.89,
      autoEjectT: 0.87,
    },
    parachute: {
      autoDeployAlt: 30,
      freefallHorizSpeed: 19.0,
      glideHorizSpeed: 12.8,
      freefallVy: -29.0,
      glideVy: -8.5,
    },
    botDrop: {
      deployAltMin: 28,
      deployAltSpan: 12,
      freefallSteerSpeed: 16.5,
      glideSteerSpeed: 11.5,
      freefallVy: -24.5,
      glideVy: -8.5,
    },
    zone: {
      initialRadius: ZONE_INITIAL_RADIUS,
      postPlaneDelay: ZONE_POST_PLANE_DELAY,
      baseY: 0,
      centerMargin: 0.25,
      stages: ZONE_STAGES,
    },
    loot: {
      targetCount: 120,
      weaponClusterSpacing: 32,
    },
    pois: MAP_ZONES,
    environment: {
      skyTop: 0x1d70db,
      skyHorizon: 0xa8dffa,
      skyBottom: 0x3b86b8,
      fogColor: 0x9cd8f5,
      fogNear: 95,
      fogFar: 320,
      sunColor: 0xfff3d6,
      sunIntensity: 2.35,
      sunPos: [95, 130, 68],
      hemiSky: 0x9bdcff,
      hemiGround: 0x3f6b3a,
      hemiIntensity: 1.05,
      ambColor: 0xdff2ff,
      ambIntensity: 0.3,
      cloudSpread: 220,
      cloudAlt: 92,
      cloudWrap: 245,
      cameraFar: 520,
    },
    minimap: {
      bgHex: '#184b6e',
      groundBaseHex: '#5a8f49',
      highlightHex: '#8d7548',
      accentHex: '#e2ca8a',
    },
  },
};

export const MAP_ORDER = ['island'];

export function getMapById(mapId) {
  return MAPS[mapId] || MAPS[DEFAULT_MAP_ID];
}
