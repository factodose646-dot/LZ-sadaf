import { DEFAULT_MAP_ID, getMapById } from '../data/maps.js';

const PROFILE_STORAGE_KEY = 'last_zone_profile_v1';

export function sanitizePlayerName(raw) {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]/g, ' ')
    .trim()
    .slice(0, 12);
  return cleaned || 'Player';
}

function createDefaultProfile() {
  return {
    name: 'Player',
    selectedMapId: DEFAULT_MAP_ID,
    coins: 0,
    level: 1,
    diamonds: 0,
    stats: {
      matches: 0,
      wins: 0,
      totalKills: 0,
      bestPlacement: null,
    },
  };
}

/**
 * LocalStorage-backed player identity, progression counters, and lifetime match statistics.
 * All storage calls are wrapped in try/catch for offline / private browser safety.
 */
export class PlayerProfileManager {
  constructor() {
    this.state = createDefaultProfile();
    /** @type {Set<(state: ReturnType<typeof createDefaultProfile>) => void>} */
    this.listeners = new Set();
    this._load();
  }

  _load() {
    try {
      const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (typeof parsed.name === 'string') {
        this.state.name = sanitizePlayerName(parsed.name);
      }

      const resolvedMap = getMapById(
        typeof parsed.selectedMapId === 'string' ? parsed.selectedMapId : DEFAULT_MAP_ID
      );
      this.state.selectedMapId = resolvedMap.id;

      this.state.coins =
        Number.isFinite(parsed.coins) && parsed.coins >= 0 ? Math.floor(parsed.coins) : 0;
      this.state.level =
        Number.isFinite(parsed.level) && parsed.level >= 1 ? Math.floor(parsed.level) : 1;
      this.state.diamonds =
        Number.isFinite(parsed.diamonds) && parsed.diamonds >= 0
          ? Math.floor(parsed.diamonds)
          : 0;

      if (parsed.stats && typeof parsed.stats === 'object') {
        const s = parsed.stats;
        this.state.stats = {
          matches: Number.isFinite(s.matches) && s.matches >= 0 ? Math.floor(s.matches) : 0,
          wins: Number.isFinite(s.wins) && s.wins >= 0 ? Math.floor(s.wins) : 0,
          totalKills:
            Number.isFinite(s.totalKills) && s.totalKills >= 0 ? Math.floor(s.totalKills) : 0,
          bestPlacement:
            Number.isFinite(s.bestPlacement) && s.bestPlacement >= 1
              ? Math.floor(s.bestPlacement)
              : null,
        };
      }
    } catch {
      // Ignore storage errors safely
    }
  }

  _save() {
    try {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage errors safely
    }
  }

  _notify() {
    for (const cb of this.listeners) {
      cb(this.state);
    }
  }

  get() {
    return this.state;
  }

  getSelectedMapId() {
    return getMapById(this.state.selectedMapId).id;
  }

  getSelectedMap() {
    return getMapById(this.state.selectedMapId);
  }

  setSelectedMapId(mapId) {
    const map = getMapById(mapId);
    if (this.state.selectedMapId === map.id) return;
    this.state.selectedMapId = map.id;
    this._save();
    this._notify();
  }

  setName(rawName) {
    const next = sanitizePlayerName(rawName);
    if (this.state.name === next) return;
    this.state.name = next;
    this._save();
    this._notify();
  }

  /**
   * Persists completed match stats on Victory or Elimination.
   * @param {{ won: boolean, kills: number, placement: number }} result
   */
  recordMatchResult({ won, kills, placement }) {
    const s = this.state.stats;
    s.matches += 1;
    if (won) {
      s.wins += 1;
    }
    if (Number.isFinite(kills) && kills > 0) {
      s.totalKills += Math.floor(kills);
    }
    if (Number.isFinite(placement) && placement >= 1) {
      const p = Math.floor(placement);
      s.bestPlacement = s.bestPlacement === null ? p : Math.min(s.bestPlacement, p);
    }
    this._save();
    this._notify();
  }

  subscribe(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}
