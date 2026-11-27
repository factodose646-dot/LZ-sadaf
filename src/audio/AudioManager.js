import * as THREE from 'three';
import { GAME_EVENTS } from '../core/EventBus.js';
import { clamp } from '../utils/math.js';
import {
  buildProceduralSfxBank,
  createProceduralReverbImpulse,
  SOUND_TEST_GROUPS,
} from './SfxSynth.js';
import { MusicManager } from './MusicManager.js';
import { AmbienceManager } from './AmbienceManager.js';

const MAX_3D_POOL = 12;
const MAX_2D_POOL = 16;
const MAX_UI_POOL = 6;
const MAX_DISTANCE_3D = 148;
const FOOTSTEP_MAX_DISTANCE = 30;
const SPEED_OF_SOUND = 340;

const WEAPON_SOUND_MAP = {
  pistol: 'pistol_shot',
  smg: 'smg_shot',
  shotgun: 'shotgun_shot',
  rifle: 'rifle_shot',
  sniper: 'sniper_shot',
};

const RARITY_PICKUP_MAP = {
  common: 'pickup_common',
  uncommon: 'pickup_uncommon',
  rare: 'pickup_rare',
  epic: 'pickup_epic',
};

/**
 * WebAudio SFX Engine for Last Zone:
 * - Master, SFX, Music, Ambience, UI gain buses + DynamicsCompressorNode limiter
 * - Pre-rendered procedural AudioBuffers + optional silent public/audio/<id>.ogg|.mp3 overrides
 * - Pooled 3D PannerNode voices (max 12, quietest-voice stealing, equalpower or HRTF on High)
 * - Distant gunfire low-pass muffling & speed-of-sound delay
 * - Continuous plane Doppler pass, freefall wind, zone rumble, medkit channel, and low-HP heartbeat
 */
export class AudioManager {
  /**
   * @param {import('../core/EventBus.js').EventBus} eventBus
   * @param {object} [options]
   * @param {any} [options.AudioContextClass]
   * @param {typeof fetch | null} [options.fetchFn]
   * @param {boolean} [options.enableHybridProbe=true]
   */
  constructor(eventBus, { AudioContextClass = null, fetchFn = null, enableHybridProbe = true } = {}) {
    this.eventBus = eventBus;
    this._AudioContextClass =
      AudioContextClass ||
      (typeof window !== 'undefined'
        ? window.AudioContext || /** @type {any} */ (window).webkitAudioContext
        : null);
    this._fetchFn = fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this._enableHybridProbe = enableHybridProbe;

    /** @type {AudioContext | null} */
    this.ctx = null;
    this.initialized = false;
    this.disposed = false;
    this.isTabHidden = false;
    this.isMatchPaused = false;
    this.inMenuMode = true;
    this.introActive = false;

    // Settings state
    this.masterVolume = 0.85;
    this.sfxVolume = 0.9;
    this.uiVolume = 0.85;
    this.musicVolume = 0.65;
    this.ambienceVolume = 0.7;
    this.muted = false;
    this.musicMuted = false;
    this.ambienceMuted = false;
    /** @type {'low' | 'medium' | 'high'} */
    this.soundQuality = 'medium';

    // Bus nodes
    /** @type {GainNode | null} */
    this.masterGain = null;
    /** @type {DynamicsCompressorNode | null} */
    this.compressor = null;
    /** @type {BiquadFilterNode | null} */
    this.sfxFilter = null;
    /** @type {GainNode | null} */
    this.sfxGain = null;
    /** @type {GainNode | null} */
    this.musicGain = null;
    /** @type {GainNode | null} */
    this.ambienceGain = null;
    /** @type {GainNode | null} */
    this.uiGain = null;
    /** @type {ConvolverNode | null} */
    this.reverbNode = null;
    /** @type {GainNode | null} */
    this.reverbGain = null;

    /** @type {Map<string, AudioBuffer[]>} */
    this.buffers = new Map();
    /** @type {Array<any>} */
    this.voicePool3D = [];
    /** @type {Array<{ gain: GainNode, reverbSend: GainNode | null, active: boolean, source: AudioBufferSourceNode | null, startTime: number, endTime: number }>} */
    this.voicePool2D = [];
    /** @type {Array<{ gain: GainNode, active: boolean, source: AudioBufferSourceNode | null, startTime: number, endTime: number }>} */
    this.voicePoolUI = [];
    /** @type {GainNode | null} */
    this._testGain = null;
    /** @type {AudioBufferSourceNode | null} */
    this._testSource = null;

    this._max3DVoices = 9;
    this._max2DVoices = 10;
    this._distScale3D = 0.9;
    /** @type {Map<string, number>} */
    this._lastPlayTimeSec = new Map();

    // Continuous loop handles
    /** @type {any} */
    this.planeLoop = null;
    /** @type {any} */
    this.windLoop = null;
    /** @type {any} */
    this.zoneLoop = null;
    /** @type {any} */
    this.medkitLoop = null;

    this._heartbeatTimer = 0;
    this._currentLowPassFreq = 22000;
    this._hybridLoaded = false;

    // Pre-allocated scratch vectors for zero-GC AudioListener sync
    this._listenerPos = new THREE.Vector3();
    this._listenerForward = new THREE.Vector3();
    this._listenerUp = new THREE.Vector3();
    this._lastListenerX = 0;
    this._lastListenerY = 10;
    this._lastListenerZ = 0;

    this.musicManager = new MusicManager(eventBus);
    this.ambienceManager = new AmbienceManager();

    /** @type {Array<() => void>} */
    this._unsubs = [];
    this._bindEvents();
  }

  _bindEvents() {
    const on = (evt, fn) => {
      this._unsubs.push(this.eventBus.on(evt, fn));
    };

    on(GAME_EVENTS.WEAPON_FIRE, (p) => {
      if (!p) return;
      const id = WEAPON_SOUND_MAP[p.weaponId] || 'pistol_shot';
      if (p.isPlayer) {
        this.play2D(id, { gain: 0.72, pitchJitter: 0.045, gainJitter: 0.06, reverbSend: 0.22 });
      } else {
        this.play3D(id, p.x, p.y ?? 1.4, p.z, {
          gain: 0.76,
          pitchJitter: 0.055,
          gainJitter: 0.07,
          isLoudCombat: true,
          reverbSend: 0.28,
        });
      }
    });

    on(GAME_EVENTS.WEAPON_EMPTY, () => {
      this.play2D('empty_click', { gain: 0.65, pitchJitter: 0.04 });
    });

    on(GAME_EVENTS.WEAPON_RELOAD_STAGE, (p) => {
      const stage = p?.stage;
      const id =
        stage === 'mag_out'
          ? 'reload_mag_out'
          : stage === 'mag_in'
            ? 'reload_mag_in'
            : 'reload_bolt';
      this.play2D(id, { gain: 0.68, pitchJitter: 0.04 });
    });

    on(GAME_EVENTS.WEAPON_SWITCH, () => {
      this.play2D('weapon_switch', { gain: 0.56, pitchJitter: 0.05 });
    });

    on(GAME_EVENTS.COMBAT_IMPACT, (p) => {
      if (!p) return;
      const surface = p.surface;
      const id =
        surface === 'wood'
          ? 'bullet_impact_wood'
          : surface === 'metal'
            ? 'bullet_impact_metal'
            : surface === 'body'
              ? 'bullet_impact_body'
              : 'bullet_impact_dirt';
      this.play3D(id, p.x, p.y ?? 1.0, p.z, {
        gain: surface === 'metal' ? 0.54 : 0.48,
        pitchJitter: 0.07,
        gainJitter: 0.08,
        maxDist: 65,
        reverbSend: 0.14,
      });
    });

    on(GAME_EVENTS.COMBAT_WHIZZ, (p) => {
      if (!p) return;
      this.play3D('bullet_whizz', p.x, p.y ?? 1.4, p.z, {
        gain: 0.7,
        pitchJitter: 0.06,
        maxDist: 20,
      });
    });

    on(GAME_EVENTS.COMBAT_HIT_MARKER, (p) => {
      this.play2D(p?.isCrit ? 'hit_marker_crit' : 'hit_marker', {
        gain: p?.isCrit ? 0.72 : 0.58,
        pitchJitter: 0.03,
      });
    });

    on(GAME_EVENTS.COMBAT_HURT, () => {
      this.play2D('player_hurt', { gain: 0.78, pitchJitter: 0.05 });
    });

    on(GAME_EVENTS.COMBAT_ENEMY_HIT, (p) => {
      if (!p) return;
      this.play3D('enemy_hit', p.x, p.y ?? 1.2, p.z, {
        gain: 0.52,
        pitchJitter: 0.06,
        maxDist: 45,
      });
    });

    on(GAME_EVENTS.COMBAT_DEATH, (p) => {
      if (!p) return;
      if (p.isPlayer) {
        this.play2D('actor_death', { gain: 0.85 });
      } else {
        this.play3D('actor_death', p.x, p.y ?? 1.0, p.z, {
          gain: 0.65,
          pitchJitter: 0.05,
          maxDist: 52,
          reverbSend: 0.16,
        });
      }
    });

    on(GAME_EVENTS.GRENADE_PIN, () => {
      this.play2D('grenade_pin', { gain: 0.68 });
    });

    on(GAME_EVENTS.GRENADE_THROW, (p) => {
      if (!p || p.isPlayer) {
        this.play2D('grenade_throw', { gain: 0.68, pitchJitter: 0.05 });
      } else {
        this.play3D('grenade_throw', p.x, p.y ?? 1.5, p.z, {
          gain: 0.58,
          maxDist: 40,
        });
      }
    });

    on(GAME_EVENTS.GRENADE_BOUNCE, (p) => {
      if (!p) return;
      this.play3D('grenade_bounce', p.x, p.y ?? 0.3, p.z, {
        gain: 0.58,
        pitchJitter: 0.07,
        maxDist: 42,
      });
    });

    on(GAME_EVENTS.GRENADE_EXPLODE, (p) => {
      if (!p) return;
      const dx = (p.x ?? 0) - this._lastListenerX;
      const dz = (p.z ?? 0) - this._lastListenerZ;
      const dist = Math.hypot(dx, dz);
      const id = dist > 55 ? 'explosion_distant' : 'explosion';
      this.play3D(id, p.x, p.y ?? 0.5, p.z, {
        gain: 0.96,
        pitchJitter: 0.05,
        isLoudCombat: true,
        maxDist: 165,
        reverbSend: 0.36,
      });
      if (dist <= 10.5 && !p.suppressEarRing) {
        const ringGain = clamp(1 - dist / 10.5, 0.18, 0.72) * 0.42;
        this.play2D('ear_ring', { gain: ringGain });
      }
    });

    on(GAME_EVENTS.MOVE_FOOTSTEP, (p) => {
      if (!p) return;
      const surface = p.surface || 'grass';
      const id =
        surface === 'water'
          ? 'footstep_water'
          : surface === 'sand'
            ? 'footstep_sand'
            : surface === 'dirt'
              ? 'footstep_dirt'
              : surface === 'wood'
                ? 'footstep_wood'
                : 'footstep_grass';
      if (p.isPlayer) {
        this.play2D(id, { gain: 0.38, pitchJitter: 0.07, gainJitter: 0.08 });
      } else {
        this.play3D(id, p.x, p.y ?? 0.2, p.z, {
          gain: 0.34,
          pitchJitter: 0.08,
          gainJitter: 0.08,
          maxDist: FOOTSTEP_MAX_DISTANCE,
        });
      }
    });

    on(GAME_EVENTS.MOVE_LAND, (p) => {
      if (!p || p.isPlayer) {
        this.play2D('land_thud', { gain: 0.74, pitchJitter: 0.05 });
      } else {
        this.play3D('land_thud', p.x, p.y ?? 0.2, p.z, {
          gain: 0.56,
          maxDist: 45,
        });
      }
    });

    on(GAME_EVENTS.DROP_JUMP, () => {
      this.play2D('grenade_throw', { gain: 0.55, pitchScale: 0.78 });
    });

    on(GAME_EVENTS.DROP_PARACHUTE_OPEN, (p) => {
      if (!p || p.isPlayer) {
        this.play2D('parachute_open', { gain: 0.76, pitchJitter: 0.04 });
      } else {
        this.play3D('parachute_open', p.x, p.y ?? 15, p.z, {
          gain: 0.5,
          maxDist: 65,
        });
      }
    });

    on(GAME_EVENTS.LOOT_PICKUP, (p) => {
      if (!p) return;
      if (p.kind === 'ammo') {
        this.play2D('pickup_ammo', { gain: 0.62, pitchJitter: 0.05 });
        return;
      }
      const id = RARITY_PICKUP_MAP[p.rarityId] || 'pickup_common';
      this.play2D(id, { gain: 0.62 });
    });

    on(GAME_EVENTS.MEDKIT_START, () => {
      this.setMedkitLoopActive(true);
    });

    on(GAME_EVENTS.MEDKIT_STOP, () => {
      this.setMedkitLoopActive(false);
    });

    on(GAME_EVENTS.MEDKIT_FINISH, () => {
      this.setMedkitLoopActive(false);
      this.play2D('medkit_finish', { gain: 0.7 });
    });

    on(GAME_EVENTS.UI_TAP, () => {
      this.playUI('ui_tap', 0.55);
    });

    on(GAME_EVENTS.UI_TOGGLE, (p) => {
      this.playUI(p?.enabled ? 'ui_toggle_on' : 'ui_toggle_off', 0.58);
    });

    on(GAME_EVENTS.UI_MENU_OPEN, () => {
      this.playUI('ui_menu_open', 0.58);
    });

    on(GAME_EVENTS.UI_MENU_CLOSE, () => {
      this.playUI('ui_menu_close', 0.54);
    });

    on(GAME_EVENTS.UI_KILL_CONFIRM, () => {
      this.playUI('kill_confirm', 0.76);
    });

    on(GAME_EVENTS.UI_COUNTDOWN_TICK, () => {
      this.playUI('countdown_tick', 0.45);
    });

    on(GAME_EVENTS.ZONE_WARNING, () => {
      this.play2D('zone_warning', { gain: 0.62 });
    });

    on(GAME_EVENTS.ZONE_DAMAGE, () => {
      this.play2D('zone_damage_tick', { gain: 0.46, pitchJitter: 0.06 });
    });

    on(GAME_EVENTS.MATCH_VICTORY, () => {
      this.stopContinuousLoops();
      this.playUI('match_victory', 0.84);
    });

    on(GAME_EVENTS.MATCH_ELIMINATED, () => {
      this.stopContinuousLoops();
      this.playUI('match_eliminated', 0.8);
    });
  }

  /**
   * Initializes WebAudio context, buses, compressor limiter, reverb, pre-rendered buffers,
   * and 3D voice pool. Safe to call repeatedly (idempotent).
   * @returns {boolean}
   */
  ensureInitialized() {
    if (this.disposed) return false;
    if (this.initialized && this.ctx) {
      this._resumeIfAllowed();
      return true;
    }
    if (!this._AudioContextClass) return false;

    try {
      this.ctx = new this._AudioContextClass();
    } catch {
      return false;
    }
    if (!this.ctx) return false;

    const ctx = this.ctx;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.setValueAtTime(-6, ctx.currentTime);
    this.compressor.knee.setValueAtTime(6, ctx.currentTime);
    this.compressor.ratio.setValueAtTime(12, ctx.currentTime);
    this.compressor.attack.setValueAtTime(0.002, ctx.currentTime);
    this.compressor.release.setValueAtTime(0.12, ctx.currentTime);
    this.compressor.connect(ctx.destination);

    this.masterGain = ctx.createGain();
    this.masterGain.connect(this.compressor);

    this.sfxGain = ctx.createGain();
    this.sfxFilter = ctx.createBiquadFilter();
    this.sfxFilter.type = 'lowpass';
    this.sfxFilter.frequency.setValueAtTime(22000, ctx.currentTime);
    this.sfxFilter.Q.setValueAtTime(0.7, ctx.currentTime);
    this.sfxFilter.connect(this.sfxGain);
    this.sfxGain.connect(this.masterGain);

    this.musicGain = ctx.createGain();
    this.musicGain.connect(this.masterGain);

    this.ambienceGain = ctx.createGain();
    this.ambienceGain.connect(this.masterGain);

    this.uiGain = ctx.createGain();
    this.uiGain.connect(this.masterGain);

    // Procedural short convolution reverb bus
    this.reverbGain = ctx.createGain();
    this.reverbGain.connect(this.masterGain);
    if (typeof ctx.createConvolver === 'function') {
      try {
        this.reverbNode = ctx.createConvolver();
        this.reverbNode.buffer = createProceduralReverbImpulse(
          (ch, len, sr) => ctx.createBuffer(ch, len, sr),
          ctx.sampleRate
        );
        this.reverbNode.connect(this.reverbGain);
      } catch {
        this.reverbNode = null;
      }
    }

    // Pre-render all procedural SFX into AudioBuffers synchronously
    this.buffers = buildProceduralSfxBank(
      (ch, len, sr) => ctx.createBuffer(ch, len, sr),
      ctx.sampleRate
    );

    // Pre-allocate 12 reusable 3D spatial voice chains (no per-frame node allocations)
    this.voicePool3D = [];
    for (let i = 0; i < MAX_3D_POOL; i += 1) {
      const panner = ctx.createPanner();
      panner.distanceModel = 'inverse';
      panner.refDistance = 9;
      panner.maxDistance = MAX_DISTANCE_3D;
      panner.rolloffFactor = 1.15;
      panner.panningModel = this.soundQuality === 'high' ? 'HRTF' : 'equalpower';

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(22000, ctx.currentTime);
      filter.Q.setValueAtTime(0.7, ctx.currentTime);

      const dryGain = ctx.createGain();
      const reverbSend = ctx.createGain();
      reverbSend.gain.setValueAtTime(0, ctx.currentTime);

      panner.connect(filter);
      filter.connect(dryGain);
      dryGain.connect(this.sfxFilter);
      if (this.reverbNode) {
        filter.connect(reverbSend);
        reverbSend.connect(this.reverbNode);
      }

      this.voicePool3D.push({
        panner,
        filter,
        dryGain,
        reverbSend,
        active: false,
        source: null,
        endTime: 0,
        estimatedVolume: 0,
      });
    }

    // Pre-allocate 16 reusable 2D SFX voice chains (no per-call GainNode allocations)
    this.voicePool2D = [];
    for (let i = 0; i < MAX_2D_POOL; i += 1) {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(1, ctx.currentTime);
      gain.connect(this.sfxFilter);

      let reverbSend = null;
      if (this.reverbNode) {
        reverbSend = ctx.createGain();
        reverbSend.gain.setValueAtTime(0, ctx.currentTime);
        gain.connect(reverbSend);
        reverbSend.connect(this.reverbNode);
      }

      this.voicePool2D.push({
        gain,
        reverbSend,
        active: false,
        source: null,
        startTime: 0,
        endTime: 0,
      });
    }

    // Pre-allocate 6 reusable UI voice chains
    this.voicePoolUI = [];
    for (let i = 0; i < MAX_UI_POOL; i += 1) {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(1, ctx.currentTime);
      gain.connect(this.uiGain);
      this.voicePoolUI.push({
        gain,
        active: false,
        source: null,
        startTime: 0,
        endTime: 0,
      });
    }

    this._testGain = ctx.createGain();
    this._testGain.gain.setValueAtTime(0.68, ctx.currentTime);
    this._testGain.connect(this.masterGain);

    this.initialized = true;
    this.musicManager.init(ctx, this.musicGain);
    this.ambienceManager.init(ctx, this.ambienceGain);
    this._applyBusGains(true);
    this._applyQualitySettings();
    this._resumeIfAllowed();

    if (this._enableHybridProbe && !this._hybridLoaded) {
      this._hybridLoaded = true;
      this._loadHybridAudioOverrides();
    }
    return true;
  }

  /**
   * Unlocks / resumes AudioContext cleanly on the first user touch / click / key gesture.
   */
  unlockFromGesture() {
    if (!this.initialized) {
      this.ensureInitialized();
    }
    this._resumeIfAllowed();
  }

  _resumeIfAllowed() {
    if (!this.ctx || this.isTabHidden) return;
    if (this.ctx.state === 'suspended') {
      try {
        const res = this.ctx.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Ignore browser autoplay policy errors before gesture
      }
    }
  }

  /**
   * Silently checks /audio/manifest.json for optional local .ogg / .mp3 overrides under public/audio/.
   * Never makes external network requests and never logs errors if files are missing.
   */
  async _loadHybridAudioOverrides() {
    if (!this._fetchFn || !this.ctx) return;
    try {
      const res = await this._fetchFn('audio/manifest.json', { cache: 'no-cache' });
      if (!res || !res.ok) return;
      const ctype = res.headers?.get?.('content-type') || '';
      if (!ctype.includes('application/json')) return;
      const data = await res.json();
      const files = Array.isArray(data?.files) ? data.files : [];
      if (files.length === 0) return;

      for (let i = 0; i < files.length; i += 1) {
        const filename = files[i];
        if (typeof filename !== 'string' || !/\.(ogg|mp3)$/i.test(filename)) continue;
        // Support "<id>.ogg", "<id>_1.ogg", "music_<track>.ogg", and "amb_<layer>.ogg"
        const baseNoExt = filename.replace(/\.(ogg|mp3)$/i, '');
        const isMusicOverride = baseNoExt.startsWith('music_');
        const isAmbOverride = baseNoExt.startsWith('amb_');
        const soundId = this.buffers.has(baseNoExt)
          ? baseNoExt
          : baseNoExt.replace(/_[0-9]+$/, '');
        if (!isMusicOverride && !isAmbOverride && !this.buffers.has(soundId)) continue;

        try {
          const audioRes = await this._fetchFn(`audio/${filename}`);
          if (!audioRes || !audioRes.ok) continue;
          const actype = audioRes.headers?.get?.('content-type') || '';
          if (actype && !actype.startsWith('audio/') && !actype.includes('octet-stream')) continue;
          const arrBuf = await audioRes.arrayBuffer();
          const decoded = await this.ctx.decodeAudioData(arrBuf);
          if (decoded) {
            if (isMusicOverride) {
              this.musicManager.setOverrideBuffer(baseNoExt, decoded);
            } else if (isAmbOverride) {
              this.ambienceManager.setOverrideBuffer(baseNoExt, decoded);
            } else {
              const existing = this.buffers.get(soundId);
              // Replace procedural default or append if numbered variant
              if (baseNoExt === soundId) {
                this.buffers.set(soundId, [decoded]);
              } else if (existing) {
                existing.push(decoded);
              }
            }
          }
        } catch {
          // Silently retain procedural synth buffer
        }
      }
    } catch {
      // Silently retain procedural synth buffers
    }
  }

  /**
   * Updates volume & quality settings cleanly.
   * @param {{ masterVolume?: number, sfxVolume?: number, uiVolume?: number, musicVolume?: number, ambienceVolume?: number, muted?: boolean, musicMuted?: boolean, ambienceMuted?: boolean, soundQuality?: 'low' | 'medium' | 'high' }} settings
   */
  applySettings(settings) {
    if (!settings) return;
    if (typeof settings.masterVolume === 'number' && Number.isFinite(settings.masterVolume)) {
      this.masterVolume = clamp(settings.masterVolume, 0, 1);
    }
    if (typeof settings.sfxVolume === 'number' && Number.isFinite(settings.sfxVolume)) {
      this.sfxVolume = clamp(settings.sfxVolume, 0, 1);
    }
    if (typeof settings.uiVolume === 'number' && Number.isFinite(settings.uiVolume)) {
      this.uiVolume = clamp(settings.uiVolume, 0, 1);
    }
    if (typeof settings.musicVolume === 'number' && Number.isFinite(settings.musicVolume)) {
      this.musicVolume = clamp(settings.musicVolume, 0, 1);
    }
    if (typeof settings.ambienceVolume === 'number' && Number.isFinite(settings.ambienceVolume)) {
      this.ambienceVolume = clamp(settings.ambienceVolume, 0, 1);
    }
    if (typeof settings.muted === 'boolean') {
      this.muted = settings.muted;
    }
    if (typeof settings.musicMuted === 'boolean') {
      this.musicMuted = settings.musicMuted;
    }
    if (typeof settings.ambienceMuted === 'boolean') {
      this.ambienceMuted = settings.ambienceMuted;
    }
    if (
      settings.soundQuality === 'low' ||
      settings.soundQuality === 'medium' ||
      settings.soundQuality === 'high'
    ) {
      this.soundQuality = settings.soundQuality;
    }

    if (this.initialized) {
      this._applyBusGains(false);
      this._applyQualitySettings();
    }
  }

  _applyBusGains(immediate = false) {
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.uiGain) return;
    const now = this.ctx.currentTime;
    const masterTarget = this.muted ? 0 : this.masterVolume;
    const sfxTarget =
      this.isMatchPaused || this.inMenuMode || this.introActive ? 0 : this.sfxVolume;
    const uiTarget = this.uiVolume;
    const musicTarget =
      this.muted || this.musicMuted || this.introActive ? 0 : this.musicVolume;
    const ambienceTarget =
      this.muted || this.ambienceMuted || this.introActive ? 0 : this.ambienceVolume;

    if (immediate) {
      this.masterGain.gain.setValueAtTime(masterTarget, now);
      this.sfxGain.gain.setValueAtTime(sfxTarget, now);
      this.uiGain.gain.setValueAtTime(uiTarget, now);
      this.musicGain?.gain.setValueAtTime(musicTarget, now);
      this.ambienceGain?.gain.setValueAtTime(ambienceTarget, now);
    } else {
      this.masterGain.gain.setTargetAtTime(masterTarget, now, 0.025);
      this.sfxGain.gain.setTargetAtTime(sfxTarget, now, 0.03);
      this.uiGain.gain.setTargetAtTime(uiTarget, now, 0.02);
      this.musicGain?.gain.setTargetAtTime(musicTarget, now, 0.06);
      this.ambienceGain?.gain.setTargetAtTime(ambienceTarget, now, 0.06);
    }
  }

  _applyQualitySettings() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const panningModel = this.soundQuality === 'high' ? 'HRTF' : 'equalpower';
    this._max3DVoices = this.soundQuality === 'low' ? 5 : this.soundQuality === 'high' ? MAX_3D_POOL : 9;
    this._max2DVoices = this.soundQuality === 'low' ? 6 : this.soundQuality === 'high' ? MAX_2D_POOL : 10;
    this._distScale3D = this.soundQuality === 'low' ? 0.72 : this.soundQuality === 'high' ? 1.0 : 0.9;

    for (let i = 0; i < this.voicePool3D.length; i += 1) {
      this.voicePool3D[i].panner.panningModel = panningModel;
    }
    if (this.reverbGain) {
      const revTarget =
        this.soundQuality === 'high' ? 0.34 : this.soundQuality === 'medium' ? 0.16 : 0;
      this.reverbGain.gain.setTargetAtTime(revTarget, now, 0.03);
    }
  }

  /**
   * @param {boolean} hidden
   */
  setTabHidden(hidden) {
    this.isTabHidden = Boolean(hidden);
    if (!this.ctx) return;
    if (this.isTabHidden) {
      if (this.ctx.state === 'running') {
        try {
          const p = this.ctx.suspend();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          // Ignore
        }
      }
    } else {
      this._resumeIfAllowed();
    }
  }

  /**
   * Pauses match world SFX & continuous loops cleanly while leaving UI / Sound Test usable.
   * @param {boolean} paused
   */
  setMatchPaused(paused) {
    this.isMatchPaused = Boolean(paused);
    if (this.isMatchPaused) {
      this.setMedkitLoopActive(false);
      this._silenceWorldLoops();
    }
    this._applyBusGains(false);
  }

  /**
   * Mutes world SFX, music, and ambience cleanly while full-screen intro video plays.
   * @param {boolean} active
   */
  setIntroActive(active) {
    this.introActive = Boolean(active);
    if (this.initialized) {
      this._applyBusGains(false);
    }
  }

  /**
   * Switches between Main Menu lobby and active match audio state.
   * @param {boolean} inMenu
   */
  setMenuMode(inMenu) {
    this.inMenuMode = Boolean(inMenu);
    if (this.inMenuMode) {
      this.stopContinuousLoops();
      this._setSfxLowPass(22000);
      this.musicManager.resetMatchState();
      this.musicManager.setTrack('menu');
    } else {
      this.musicManager.resetMatchState();
    }
    this._applyBusGains(false);
  }

  _pickVariant(id) {
    const list = this.buffers.get(id);
    if (!list || list.length === 0) return null;
    if (list.length === 1) return list[0];
    return list[(Math.random() * list.length) | 0];
  }

  _acquirePooledSlot(pool, limit, now) {
    let chosen = null;
    let oldest = null;
    const cap = Math.min(limit, pool.length);
    for (let i = 0; i < cap; i += 1) {
      const slot = pool[i];
      if (!slot.active || now >= slot.endTime) {
        slot.active = false;
        chosen = slot;
        break;
      }
      if (!oldest || slot.startTime < oldest.startTime) {
        oldest = slot;
      }
    }
    if (!chosen && oldest) {
      chosen = oldest;
      try {
        chosen.source?.stop();
        chosen.source?.disconnect();
      } catch {
        // Ignore already-stopped source
      }
    }
    return chosen;
  }

  _shouldDebounceSound(id, nowSec, minIntervalSec) {
    if (minIntervalSec <= 0) return false;
    const prev = this._lastPlayTimeSec.get(id);
    if (prev !== undefined && nowSec - prev < minIntervalSec) {
      return true;
    }
    this._lastPlayTimeSec.set(id, nowSec);
    return false;
  }

  /**
   * Plays a non-spatial UI sound onto the UI bus (audible in Menu & Pause).
   * Uses pre-allocated GainNode pool (zero runtime node creation).
   * @param {string} id
   * @param {number} [gain=0.6]
   */
  playUI(id, gain = 0.6) {
    if (this.muted || this.isTabHidden || !this.ensureInitialized()) return false;
    if (!this.ctx || !this.uiGain || this.voicePoolUI.length === 0) return false;
    const buffer = this._pickVariant(id);
    if (!buffer) return false;

    const now = this.ctx.currentTime;
    const slot = this._acquirePooledSlot(this.voicePoolUI, MAX_UI_POOL, now);
    if (!slot) return false;

    slot.gain.gain.setValueAtTime(clamp(gain, 0, 1.2), now);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(slot.gain);
    src.start(now);

    slot.source = src;
    slot.active = true;
    slot.startTime = now;
    slot.endTime = now + buffer.duration + 0.04;
    return true;
  }

  /**
   * Plays a direct 2D SFX on the SFX bus (player gunfire, hit markers, hurt, pickups).
   * Uses pre-allocated 2D voice pool & quality voice limit (zero GainNode allocations).
   * @param {string} id
   * @param {object} [opts]
   * @param {number} [opts.gain=0.7]
   * @param {number} [opts.pitchJitter=0]
   * @param {number} [opts.pitchScale=1]
   * @param {number} [opts.gainJitter=0]
   * @param {number} [opts.reverbSend=0]
   */
  play2D(id, { gain = 0.7, pitchJitter = 0, pitchScale = 1, gainJitter = 0, reverbSend = 0 } = {}) {
    if (this.muted || this.isTabHidden || this.isMatchPaused || this.inMenuMode) return false;
    if (!this.ensureInitialized() || !this.ctx || this.voicePool2D.length === 0) return false;
    const buffer = this._pickVariant(id);
    if (!buffer) return false;

    const now = this.ctx.currentTime;
    const slot = this._acquirePooledSlot(this.voicePool2D, this._max2DVoices, now);
    if (!slot) return false;

    const rate =
      pitchScale * (pitchJitter > 0 ? 1 + (Math.random() * 2 - 1) * pitchJitter : 1);
    const gVal =
      gain * (gainJitter > 0 ? 1 + (Math.random() * 2 - 1) * gainJitter : 1);

    slot.gain.gain.setValueAtTime(clamp(gVal, 0, 1.2), now);
    if (slot.reverbSend) {
      slot.reverbSend.gain.setValueAtTime(
        reverbSend > 0 && this.soundQuality !== 'low' ? reverbSend : 0,
        now
      );
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.setValueAtTime(clamp(rate, 0.5, 1.8), now);
    src.connect(slot.gain);
    src.start(now);

    slot.source = src;
    slot.active = true;
    slot.startTime = now;
    slot.endTime = now + buffer.duration / Math.max(0.5, rate) + 0.04;
    return true;
  }

  /**
   * Plays a spatial 3D sound using the pooled PannerNode chains (quality-capped, quietest stealing).
   * Applies distance attenuation, distant gunfire low-pass muffling, burst debouncing, and speed-of-sound delay.
   *
   * @param {string} id
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {object} [opts]
   */
  play3D(
    id,
    x,
    y,
    z,
    {
      gain = 0.75,
      pitchJitter = 0.04,
      gainJitter = 0.05,
      maxDist = MAX_DISTANCE_3D,
      isLoudCombat = false,
      reverbSend = 0.16,
    } = {}
  ) {
    if (this.muted || this.isTabHidden || this.isMatchPaused || this.inMenuMode) return false;
    if (!this.ensureInitialized() || !this.ctx || this.voicePool3D.length === 0) return false;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;

    const effMaxDist = maxDist * this._distScale3D;
    const dx = x - this._lastListenerX;
    const dy = y - this._lastListenerY;
    const dz = z - this._lastListenerZ;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > effMaxDist) return false;

    const now = this.ctx.currentTime;
    const minCooldown =
      id === 'bullet_whizz' || id.startsWith('bullet_impact_')
        ? 0.032
        : id.startsWith('footstep_')
          ? 0.045
          : 0;
    if (this._shouldDebounceSound(id, now, minCooldown)) return false;

    const buffer = this._pickVariant(id);
    if (!buffer) return false;

    const estVol = gain / (1 + dist * 0.085);
    const poolLimit = Math.min(this._max3DVoices, this.voicePool3D.length);

    let chosen = null;
    let quietest = null;

    for (let i = 0; i < poolLimit; i += 1) {
      const slot = this.voicePool3D[i];
      if (!slot.active || now >= slot.endTime) {
        slot.active = false;
        chosen = slot;
        break;
      }
      if (!quietest || slot.estimatedVolume < quietest.estimatedVolume) {
        quietest = slot;
      }
    }

    if (!chosen) {
      if (!quietest || estVol <= quietest.estimatedVolume * 0.9) {
        return false;
      }
      chosen = quietest;
      try {
        chosen.source?.stop();
        chosen.source?.disconnect();
      } catch {
        // Ignore already-stopped source
      }
    }

    const rate = pitchJitter > 0 ? 1 + (Math.random() * 2 - 1) * pitchJitter : 1;
    const gVal = gain * (gainJitter > 0 ? 1 + (Math.random() * 2 - 1) * gainJitter : 1);

    // Position panner
    const panner = chosen.panner;
    if (panner.positionX) {
      panner.positionX.setValueAtTime(x, now);
      panner.positionY.setValueAtTime(y, now);
      panner.positionZ.setValueAtTime(z, now);
    } else if (typeof panner.setPosition === 'function') {
      panner.setPosition(x, y, z);
    }

    // Distant gunfire / explosion muffling & speed-of-sound delay
    let lpfFreq = 22000;
    let delaySec = 0;
    if (isLoudCombat && dist > 16) {
      lpfFreq = clamp(22000 * Math.exp(-(dist - 16) * 0.028), 680, 22000);
      delaySec = Math.min(0.32, dist / SPEED_OF_SOUND);
    } else if (dist > 14) {
      lpfFreq = clamp(18000 * Math.exp(-(dist - 14) * 0.032), 1100, 18000);
    }

    chosen.filter.frequency.setValueAtTime(lpfFreq, now);
    chosen.dryGain.gain.setValueAtTime(clamp(gVal, 0, 1.2), now);
    chosen.reverbSend.gain.setValueAtTime(
      this.soundQuality === 'low' ? 0 : reverbSend,
      now
    );

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.setValueAtTime(clamp(rate, 0.5, 1.8), now);
    src.connect(panner);
    src.start(now + delaySec);

    chosen.source = src;
    chosen.active = true;
    chosen.estimatedVolume = estVol;
    chosen.endTime = now + delaySec + buffer.duration / Math.max(0.5, rate) + 0.04;
    return true;
  }

  /**
   * Returns all sound test groups for the hidden debug Sound Test panel.
   */
  getSoundTestGroups() {
    return SOUND_TEST_GROUPS;
  }

  /**
   * Triggers any sound ID directly on master output for Settings -> Debug Sound Test.
   * Works even while match is paused in Settings.
   * @param {string} id
   */
  playTestSound(id) {
    if (this.muted || this.isTabHidden || !this.ensureInitialized()) return false;
    if (!this.ctx || !this._testGain) return false;
    const buffer = this._pickVariant(id);
    if (!buffer) return false;

    const now = this.ctx.currentTime;
    if (this._testSource) {
      try {
        this._testSource.stop();
        this._testSource.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      this._testSource = null;
    }

    this._testGain.gain.cancelScheduledValues(now);
    this._testGain.gain.setValueAtTime(0.68, now);

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this._testGain);
    src.start(now);
    this._testSource = src;
    // Stop looping samples cleanly after 0.9s during Sound Test preview
    if (id.endsWith('_loop')) {
      this._testGain.gain.setTargetAtTime(0, now + 0.72, 0.06);
      src.stop(now + 0.95);
    }
    return true;
  }

  /**
   * Syncs the WebAudio AudioListener to the Three.js camera every frame (zero allocations).
   * @param {THREE.Camera} camera
   */
  syncListener(camera) {
    if (!camera) return;
    camera.getWorldPosition(this._listenerPos);
    camera.getWorldDirection(this._listenerForward);
    this._listenerUp.copy(camera.up).applyQuaternion(camera.quaternion);

    this._lastListenerX = this._listenerPos.x;
    this._lastListenerY = this._listenerPos.y;
    this._lastListenerZ = this._listenerPos.z;

    if (!this.initialized || !this.ctx || !this.ctx.listener) return;
    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;

    if (listener.positionX) {
      listener.positionX.setValueAtTime(this._listenerPos.x, now);
      listener.positionY.setValueAtTime(this._listenerPos.y, now);
      listener.positionZ.setValueAtTime(this._listenerPos.z, now);
      listener.forwardX.setValueAtTime(this._listenerForward.x, now);
      listener.forwardY.setValueAtTime(this._listenerForward.y, now);
      listener.forwardZ.setValueAtTime(this._listenerForward.z, now);
      listener.upX.setValueAtTime(this._listenerUp.x, now);
      listener.upY.setValueAtTime(this._listenerUp.y, now);
      listener.upZ.setValueAtTime(this._listenerUp.z, now);
    } else if (typeof /** @type {any} */ (listener).setPosition === 'function') {
      /** @type {any} */ (listener).setPosition(
        this._listenerPos.x,
        this._listenerPos.y,
        this._listenerPos.z
      );
      /** @type {any} */ (listener).setOrientation(
        this._listenerForward.x,
        this._listenerForward.y,
        this._listenerForward.z,
        this._listenerUp.x,
        this._listenerUp.y,
        this._listenerUp.z
      );
    }
  }

  _ensureLoopSlot(id, filterType = 'lowpass', initialFreq = 2000, dest = null) {
    if (!this.ctx || !this.sfxFilter) return null;
    const buf = this._pickVariant(id);
    if (!buf) return null;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(initialFreq, this.ctx.currentTime);
    filter.Q.setValueAtTime(0.75, this.ctx.currentTime);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, this.ctx.currentTime);

    const source = this.ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(dest || this.sfxFilter);
    source.start(this.ctx.currentTime);

    return { source, filter, gain };
  }

  /**
   * Starts or stops the continuous medkit channel loop cleanly.
   * @param {boolean} active
   */
  setMedkitLoopActive(active) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (active && !this.isMatchPaused && !this.muted && !this.inMenuMode) {
      if (!this.medkitLoop) {
        this.medkitLoop = this._ensureLoopSlot('medkit_loop', 'bandpass', 950);
      }
      if (this.medkitLoop) {
        this.medkitLoop.gain.gain.setTargetAtTime(0.32, now, 0.04);
      }
    } else if (this.medkitLoop) {
      this.medkitLoop.gain.gain.setTargetAtTime(0, now, 0.03);
    }
  }

  _setSfxLowPass(targetFreq) {
    if (!this.sfxFilter || !this.ctx) return;
    if (Math.abs(targetFreq - this._currentLowPassFreq) < 25) return;
    this._currentLowPassFreq = targetFreq;
    this.sfxFilter.frequency.setTargetAtTime(targetFreq, this.ctx.currentTime, 0.08);
  }

  /**
   * Updates Main Menu music and gentle lobby ambience. Zero per-frame allocations.
   * @param {number} dt
   */
  updateMenuAudio(dt) {
    if (!this.initialized || !this.ctx || this.isTabHidden) return;
    this.musicManager.update({ inMenu: true }, dt);
    this.ambienceManager.update(
      { inMenu: true, muted: this.muted || this.ambienceMuted },
      dt
    );
  }

  /**
   * Updates continuous match audio loops (plane Doppler drone, freefall wind, zone rumble,
   * low-HP heartbeat) as well as MusicManager and AmbienceManager.
   * Zero per-frame allocations.
   *
   * @param {object} state
   * @param {number} dt
   */
  updateContinuous(state, dt) {
    if (!this.initialized || !this.ctx || this.isTabHidden || this.inMenuMode) {
      return;
    }

    // Update music & environmental ambience cleanly (keeps cross-fades & Settings sliders responsive)
    this.musicManager.update(state, this.isMatchPaused ? 0 : dt);
    this.ambienceManager.update(
      {
        inMenu: false,
        isPaused: this.isMatchPaused,
        muted: this.muted || this.ambienceMuted,
        dropState: state?.dropState,
        playerX: state?.playerX,
        playerZ: state?.playerZ,
        altitude: state?.altitude,
        collision: state?.collision,
        isNight: state?.isNight,
        timeOfDay: state?.timeOfDay,
      },
      dt
    );

    if (this.isMatchPaused) {
      return;
    }

    const now = this.ctx.currentTime;

    // 1. Cargo plane engine drone with Doppler-like pass
    const plane = state?.plane;
    if (plane && plane.isActive && !this.muted) {
      if (!this.planeLoop) {
        this.planeLoop = this._ensureLoopSlot('plane_engine_loop', 'lowpass', 700);
      }
      if (this.planeLoop) {
        const px = plane.position.x;
        const py = plane.position.y;
        const pz = plane.position.z;
        const toCamX = this._lastListenerX - px;
        const toCamY = this._lastListenerY - py;
        const toCamZ = this._lastListenerZ - pz;
        const dist = Math.hypot(toCamX, toCamY, toCamZ);

        const planeSpeed = 26;
        const pvx = Math.sin(plane.heading) * planeSpeed;
        const pvz = Math.cos(plane.heading) * planeSpeed;
        const vRadial = dist > 0.1 ? (pvx * toCamX + pvz * toCamZ) / dist : 0;
        const doppler = clamp(150 / (150 - vRadial), 0.82, 1.24);

        const inPlane = state.dropState === 'in_plane';
        const gainTarget = inPlane
          ? 0.26
          : Math.pow(clamp(1 - dist / 245, 0, 1), 1.35) * 0.32;
        const cutoffTarget = inPlane ? 820 : clamp(2200 - dist * 6.5, 340, 2200);

        this.planeLoop.source.playbackRate.setTargetAtTime(doppler, now, 0.06);
        this.planeLoop.filter.frequency.setTargetAtTime(cutoffTarget, now, 0.06);
        this.planeLoop.gain.gain.setTargetAtTime(gainTarget, now, 0.06);
      }
    } else if (this.planeLoop) {
      this.planeLoop.gain.gain.setTargetAtTime(0, now, 0.08);
    }

    // 2. Freefall wind rising smoothly with airSpeed
    if (state?.dropState === 'freefall' && !this.muted) {
      if (!this.windLoop) {
        this.windLoop = this._ensureLoopSlot('freefall_wind_loop', 'bandpass', 580);
      }
      if (this.windLoop) {
        const spdRatio = clamp(((state.airSpeed || 24) - 18) / 16, 0, 1);
        this.windLoop.gain.gain.setTargetAtTime(0.16 + spdRatio * 0.28, now, 0.06);
        this.windLoop.filter.frequency.setTargetAtTime(460 + spdRatio * 840, now, 0.06);
        this.windLoop.source.playbackRate.setTargetAtTime(0.85 + spdRatio * 0.35, now, 0.06);
      }
    } else if (this.windLoop) {
      this.windLoop.gain.gain.setTargetAtTime(0, now, 0.06);
    }

    // 3. Safe zone shrinking rumble
    const zone = state?.zone;
    if (zone && zone.isShrinking && !state.isDead && !this.muted) {
      if (!this.zoneLoop) {
        this.zoneLoop = this._ensureLoopSlot('zone_rumble_loop', 'lowpass', 320);
      }
      if (this.zoneLoop) {
        const distFromCenter = Math.hypot(
          (state.playerX || 0) - zone.currentCenter.x,
          (state.playerZ || 0) - zone.currentCenter.z
        );
        const wallDist = Math.abs(distFromCenter - zone.currentRadius);
        const proximity = clamp(1 - wallDist / 48, 0, 1);
        this.zoneLoop.gain.gain.setTargetAtTime(0.05 + proximity * 0.22, now, 0.08);
        this.zoneLoop.filter.frequency.setTargetAtTime(240 + proximity * 420, now, 0.08);
      }
    } else if (this.zoneLoop) {
      this.zoneLoop.gain.gain.setTargetAtTime(0, now, 0.08);
    }

    // 4. Low-health heartbeat + muffled SFX filter
    const hp = state?.health ?? 100;
    const groundedAlive = state?.dropState === 'grounded' && !state?.isDead;
    if (groundedAlive && hp > 0 && hp <= 35 && !this.muted) {
      const severity = clamp((35 - hp) / 30, 0, 1);
      const interval = 1.05 - severity * 0.58;
      this._heartbeatTimer -= dt;
      if (this._heartbeatTimer <= 0) {
        this._heartbeatTimer = interval;
        this.play2D('heartbeat', { gain: 0.24 + severity * 0.36, pitchScale: 1 + severity * 0.14 });
      }
      const cutoff = hp <= 28 ? 22000 - clamp((28 - hp) / 23, 0, 1) * 19600 : 22000;
      this._setSfxLowPass(cutoff);
    } else {
      this._heartbeatTimer = 0;
      this._setSfxLowPass(22000);
    }
  }

  _silenceWorldLoops() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const loop of [
      this.planeLoop,
      this.windLoop,
      this.zoneLoop,
      this.medkitLoop,
    ]) {
      if (loop) {
        loop.gain.gain.setTargetAtTime(0, now, 0.025);
      }
    }
  }

  stopContinuousLoops() {
    this._silenceWorldLoops();
    this._heartbeatTimer = 0;
    this._setSfxLowPass(22000);
  }

  dispose() {
    this.disposed = true;
    for (let i = 0; i < this._unsubs.length; i += 1) {
      this._unsubs[i]();
    }
    this._unsubs = [];

    this.musicManager.dispose();
    this.ambienceManager.dispose();

    for (const loop of [
      this.planeLoop,
      this.windLoop,
      this.zoneLoop,
      this.medkitLoop,
    ]) {
      if (loop) {
        try {
          loop.source.stop();
        } catch {
          // Ignore
        }
      }
    }
    this.planeLoop = null;
    this.windLoop = null;
    this.zoneLoop = null;
    this.medkitLoop = null;

    if (this.ctx && typeof this.ctx.close === 'function') {
      try {
        const res = this.ctx.close();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Ignore
      }
    }
    this.ctx = null;
    this.buffers.clear();
    this.voicePool3D = [];
    this.voicePool2D = [];
    this.voicePoolUI = [];
    this._testGain = null;
    this._testSource = null;
    this._lastPlayTimeSec.clear();
  }
}
