import { detectDefaultGraphicsPreset } from '../data/graphicsConfig.js';
import { clamp } from '../utils/math.js';

const STORAGE_KEY = 'last_zone_settings_v1';
const MIN_LOOK_SENSITIVITY = 0.3;
const MAX_LOOK_SENSITIVITY = 2.5;

function createDefaultSettings() {
  const autoPreset = detectDefaultGraphicsPreset();
  return {
    autoAim: true,
    autoFire: false,
    botStateDebug: false,
    debugTestHit: false,
    difficulty: 'normal',
    graphics: autoPreset,
    lookSensitivity: 1.0,
    invertY: false,
    autoReCenter: false,
    masterVolume: 0.85,
    sfxVolume: 0.9,
    uiVolume: 0.85,
    musicVolume: 0.65,
    ambienceVolume: 0.7,
    muted: false,
    musicMuted: false,
    ambienceMuted: false,
    soundQuality: autoPreset,
  };
}

/**
 * Persistent offline game settings manager backed by localStorage (safe try/catch).
 */
export class SettingsManager {
  constructor() {
    this.state = createDefaultSettings();
    /** @type {Set<(state: ReturnType<typeof createDefaultSettings>) => void>} */
    this.listeners = new Set();
    this._hasStoredGraphics = false;
    this._hasStoredSoundQuality = false;
    this._load();
  }

  _load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (typeof parsed.autoAim === 'boolean') {
        this.state.autoAim = parsed.autoAim;
      }
      if (typeof parsed.autoFire === 'boolean') {
        this.state.autoFire = parsed.autoFire;
      }
      this.state.botStateDebug = false;
      this.state.debugTestHit = false;
      if (
        parsed.difficulty === 'easy' ||
        parsed.difficulty === 'normal' ||
        parsed.difficulty === 'hard'
      ) {
        this.state.difficulty = parsed.difficulty;
      }
      if (
        parsed.graphics === 'low' ||
        parsed.graphics === 'medium' ||
        parsed.graphics === 'high'
      ) {
        this.state.graphics = parsed.graphics;
        this._hasStoredGraphics = true;
      }
      if (typeof parsed.lookSensitivity === 'number' && Number.isFinite(parsed.lookSensitivity)) {
        this.state.lookSensitivity = clamp(
          parsed.lookSensitivity,
          MIN_LOOK_SENSITIVITY,
          MAX_LOOK_SENSITIVITY
        );
      }
      if (typeof parsed.invertY === 'boolean') {
        this.state.invertY = parsed.invertY;
      }
      if (typeof parsed.autoReCenter === 'boolean') {
        this.state.autoReCenter = parsed.autoReCenter;
      }
      if (typeof parsed.masterVolume === 'number' && Number.isFinite(parsed.masterVolume)) {
        this.state.masterVolume = clamp(parsed.masterVolume, 0, 1);
      }
      if (typeof parsed.sfxVolume === 'number' && Number.isFinite(parsed.sfxVolume)) {
        this.state.sfxVolume = clamp(parsed.sfxVolume, 0, 1);
      }
      if (typeof parsed.uiVolume === 'number' && Number.isFinite(parsed.uiVolume)) {
        this.state.uiVolume = clamp(parsed.uiVolume, 0, 1);
      }
      if (typeof parsed.musicVolume === 'number' && Number.isFinite(parsed.musicVolume)) {
        this.state.musicVolume = clamp(parsed.musicVolume, 0, 1);
      }
      if (typeof parsed.ambienceVolume === 'number' && Number.isFinite(parsed.ambienceVolume)) {
        this.state.ambienceVolume = clamp(parsed.ambienceVolume, 0, 1);
      }
      if (typeof parsed.muted === 'boolean') {
        this.state.muted = parsed.muted;
      }
      if (typeof parsed.musicMuted === 'boolean') {
        this.state.musicMuted = parsed.musicMuted;
      }
      if (typeof parsed.ambienceMuted === 'boolean') {
        this.state.ambienceMuted = parsed.ambienceMuted;
      }
      if (
        parsed.soundQuality === 'low' ||
        parsed.soundQuality === 'medium' ||
        parsed.soundQuality === 'high'
      ) {
        this.state.soundQuality = parsed.soundQuality;
        this._hasStoredSoundQuality = true;
      }
      if (!this.state.autoAim) {
        this.state.autoFire = false;
      }
    } catch {
      // Ignore storage errors (private mode / disabled storage)
    }
  }

  /**
   * Refines auto-detected graphics and sound quality presets once WebGL capabilities are probed,
   * unless the player already chose/saved them.
   * @param {{ isSoftwareGl?: boolean, isMobileDevice?: boolean }} hints
   */
  applyAutoDetectedGraphics(hints) {
    const detected = detectDefaultGraphicsPreset(hints);
    let changed = false;
    if (!this._hasStoredGraphics && this.state.graphics !== detected) {
      this.state.graphics = detected;
      changed = true;
    }
    if (!this._hasStoredSoundQuality && this.state.soundQuality !== detected) {
      this.state.soundQuality = detected;
      changed = true;
    }
    if (changed) {
      for (const cb of this.listeners) {
        cb(this.state);
      }
    }
  }

  _save() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage errors cleanly
    }
  }

  hasStoredGraphics() {
    return this._hasStoredGraphics;
  }

  hasStoredSoundQuality() {
    return this._hasStoredSoundQuality;
  }

  get() {
    return this.state;
  }

  /**
   * @param {'autoAim' | 'autoFire' | 'botStateDebug' | 'debugTestHit' | 'difficulty' | 'graphics' | 'lookSensitivity' | 'invertY' | 'autoReCenter' | 'masterVolume' | 'sfxVolume' | 'uiVolume' | 'musicVolume' | 'ambienceVolume' | 'muted' | 'musicMuted' | 'ambienceMuted' | 'soundQuality'} key
   * @param {boolean | string | number} value
   */
  set(key, value) {
    if (key === 'autoAim') {
      this.state.autoAim = Boolean(value);
      if (!this.state.autoAim) {
        this.state.autoFire = false;
      }
    } else if (key === 'autoFire') {
      this.state.autoFire = this.state.autoAim ? Boolean(value) : false;
    } else if (key === 'botStateDebug') {
      this.state.botStateDebug = Boolean(value);
    } else if (key === 'debugTestHit') {
      this.state.debugTestHit = Boolean(value);
    } else if (key === 'difficulty') {
      if (value === 'easy' || value === 'normal' || value === 'hard') {
        this.state.difficulty = value;
      }
    } else if (key === 'graphics') {
      if (value === 'low' || value === 'medium' || value === 'high') {
        this.state.graphics = value;
        this._hasStoredGraphics = true;
      }
    } else if (key === 'lookSensitivity') {
      const numeric = typeof value === 'number' ? value : Number(value);
      if (Number.isFinite(numeric)) {
        this.state.lookSensitivity = clamp(
          Math.round(numeric * 100) / 100,
          MIN_LOOK_SENSITIVITY,
          MAX_LOOK_SENSITIVITY
        );
      }
    } else if (key === 'invertY') {
      this.state.invertY = Boolean(value);
    } else if (key === 'autoReCenter') {
      this.state.autoReCenter = Boolean(value);
    } else if (
      key === 'masterVolume' ||
      key === 'sfxVolume' ||
      key === 'uiVolume' ||
      key === 'musicVolume' ||
      key === 'ambienceVolume'
    ) {
      const numeric = typeof value === 'number' ? value : Number(value);
      if (Number.isFinite(numeric)) {
        this.state[key] = clamp(Math.round(numeric * 100) / 100, 0, 1);
      }
    } else if (key === 'muted' || key === 'musicMuted' || key === 'ambienceMuted') {
      this.state[key] = Boolean(value);
    } else if (key === 'soundQuality') {
      if (value === 'low' || value === 'medium' || value === 'high') {
        this.state.soundQuality = value;
        this._hasStoredSoundQuality = true;
      }
    }
    this._save();
    for (const cb of this.listeners) {
      cb(this.state);
    }
  }

  /** @param {(state: ReturnType<typeof createDefaultSettings>) => void} cb */
  subscribe(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}
