import { WEAPONS } from './weapons.js';
import { clamp } from '../utils/math.js';

/**
 * Last Zone — Bot Difficulty Profiles, Skill Tiers & Fair Combat Math
 * Controls reaction time (0.4-0.9s), ~110° vision cone, aim accuracy, bursts, and aggression.
 */
export const BOT_SKILL_TIERS = {
  weak: {
    id: 'weak',
    skillFactor: 0.72,
    aimErrorMult: 1.42,
    reactionMult: 1.18,
    focusRate: 0.72,
    burstControl: 0.78,
  },
  average: {
    id: 'average',
    skillFactor: 1.0,
    aimErrorMult: 1.0,
    reactionMult: 1.0,
    focusRate: 1.0,
    burstControl: 1.0,
  },
  strong: {
    id: 'strong',
    skillFactor: 1.24,
    aimErrorMult: 0.74,
    reactionMult: 0.85,
    focusRate: 1.32,
    burstControl: 1.18,
  },
};

export const DIFFICULTY_PROFILES = {
  easy: {
    id: 'easy',
    label: 'Easy',
    reactionDelay: 0.8,
    reactionMin: 0.62,
    reactionMax: 0.9,
    aimSpread: 0.205,
    visionRange: 27,
    fovHalfAngle: 0.88, // ~101 deg total cone
    aggression: 0.36,
    fleeHpThreshold: 32,
    healHpThreshold: 58,
    strafeSpeedScale: 0.56,
    grenadeChance: 0.12,
    burstPauseScale: 1.28,
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    reactionDelay: 0.62,
    reactionMin: 0.46,
    reactionMax: 0.86,
    aimSpread: 0.138,
    visionRange: 33,
    fovHalfAngle: 0.96, // ~110 deg total cone
    aggression: 0.62,
    fleeHpThreshold: 24,
    healHpThreshold: 66,
    strafeSpeedScale: 0.78,
    grenadeChance: 0.26,
    burstPauseScale: 1.0,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    reactionDelay: 0.46,
    reactionMin: 0.4,
    reactionMax: 0.68,
    aimSpread: 0.088,
    visionRange: 39,
    fovHalfAngle: 1.04, // ~119 deg total cone
    aggression: 0.84,
    fleeHpThreshold: 18,
    healHpThreshold: 74,
    strafeSpeedScale: 0.96,
    grenadeChance: 0.44,
    burstPauseScale: 0.78,
  },
};

const RARITY_BONUS = {
  common: 10,
  uncommon: 24,
  rare: 42,
  epic: 64,
};

const WEAPON_FALLOFF_MIN_RATIO = {
  pistol: 0.45,
  smg: 0.44,
  shotgun: 0.36,
  rifle: 0.46,
  sniper: 0.68,
};

/**
 * Computes first-sighting reaction delay clamped within 0.4-0.9s based on difficulty and bot skill tier.
 * @param {typeof DIFFICULTY_PROFILES.normal} profile
 * @param {'weak' | 'average' | 'strong'} [skillTier='average']
 * @returns {number}
 */
export function computeBotReactionDelay(profile, skillTier = 'average') {
  const tier = BOT_SKILL_TIERS[skillTier] || BOT_SKILL_TIERS.average;
  const raw = profile.reactionDelay * tier.reactionMult;
  return clamp(raw, profile.reactionMin ?? 0.4, profile.reactionMax ?? 0.9);
}

/**
 * Applies smooth distance-based damage falloff to bot bullets.
 * Full damage inside 30% of weapon range, falling off linearly to weapon min ratio at max range.
 * @param {number} baseDamage
 * @param {number} distance
 * @param {{ id?: string, range?: number } | null} weaponDef
 * @returns {number}
 */
export function computeBotDamageFalloff(baseDamage, distance, weaponDef) {
  const maxRange = Math.max(8, weaponDef?.range || 24);
  const startRange = maxRange * 0.3;
  if (distance <= startRange) return baseDamage;
  const minRatio = WEAPON_FALLOFF_MIN_RATIO[weaponDef?.id] ?? 0.45;
  const t = clamp((distance - startRange) / Math.max(1, maxRange - startRange), 0, 1);
  const mult = 1 - t * (1 - minRatio);
  return Math.max(1, Math.round(baseDamage * mult));
}

/**
 * Scores a weapon by rarity and sustained damage so bots consistently equip
 * their best looted gun.
 * @param {string | null} weaponId
 * @returns {number}
 */
export function getWeaponDesirability(weaponId) {
  if (!weaponId || !WEAPONS[weaponId]) return 0;
  const w = WEAPONS[weaponId];
  const dpsApprox = w.damage * (w.pellets || 1) * Math.min(w.fireRate, 6) * 0.35;
  return (RARITY_BONUS[w.rarity] || 10) + dpsApprox;
}
