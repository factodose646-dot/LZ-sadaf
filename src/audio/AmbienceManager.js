import { clamp } from '../utils/math.js';

/**
 * Deterministic PRNG for clean offline ambience texture synthesis.
 * @param {number} seed
 * @returns {() => number}
 */
function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Renders seamless pink/brown wind noise loop for the AmbienceManager.
 */
function buildWindBuffer(createBuffer, sampleRate) {
  const dur = 4.5;
  const len = Math.floor(dur * sampleRate);
  const buf = createBuffer(2, len, sampleRate);
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);
  const rng = createRng(1001);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let bR = 0;

  for (let i = 0; i < len; i += 1) {
    const w = rng() * 2 - 1;
    b0 = 0.996 * b0 + w * 0.04;
    b1 = 0.975 * b1 + w * 0.12;
    b2 = 0.92 * b2 + w * 0.22;
    const pink = (b0 + b1 * 0.6 + b2 * 0.25) * 0.42;

    const w2 = rng() * 2 - 1;
    bR = 0.992 * bR + w2 * 0.06;
    const gust = 0.72 + 0.28 * Math.sin((2 * Math.PI * i) / len);

    L[i] = clamp((pink + bR * 0.3) * gust, -0.85, 0.85);
    R[i] = clamp((pink * 0.85 + bR * 0.45) * gust, -0.85, 0.85);
  }

  // Smooth loop wrap crossfade (30ms)
  const fade = Math.min(Math.floor(0.04 * sampleRate), len >> 3);
  for (let i = 0; i < fade; i += 1) {
    const u = i / fade;
    const srcIdx = len - fade + i;
    L[i] = L[i] * u + L[srcIdx] * (1 - u);
    R[i] = R[i] * u + R[srcIdx] * (1 - u);
  }
  return buf;
}

/**
 * Renders seamless surging ocean surf noise loop (low-frequency swell + soft foam wash).
 */
function buildOceanBuffer(createBuffer, sampleRate) {
  const dur = 6.0;
  const len = Math.floor(dur * sampleRate);
  const buf = createBuffer(2, len, sampleRate);
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);
  const rng = createRng(2002);

  let brown = 0;
  let lpL = 0;
  let lpR = 0;

  for (let i = 0; i < len; i += 1) {
    const phase = (2 * Math.PI * i) / len;
    // Two surging waves per 6-second seamless loop
    const swell = Math.pow(0.5 + 0.5 * Math.sin(phase * 2 - 0.5), 1.7);
    const white = rng() * 2 - 1;
    brown = 0.994 * brown + white * 0.07;

    const rawL = brown * (0.45 + 0.55 * swell) + white * 0.14 * swell;
    const rawR = brown * (0.42 + 0.58 * swell) + (rng() * 2 - 1) * 0.14 * swell;
    const alpha = 0.04 + swell * 0.16;
    lpL += (rawL - lpL) * alpha;
    lpR += (rawR - lpR) * alpha;

    L[i] = clamp(lpL * 1.15, -0.85, 0.85);
    R[i] = clamp(lpR * 1.15, -0.85, 0.85);
  }

  const fade = Math.min(Math.floor(0.05 * sampleRate), len >> 3);
  for (let i = 0; i < fade; i += 1) {
    const u = i / fade;
    const srcIdx = len - fade + i;
    L[i] = L[i] * u + L[srcIdx] * (1 - u);
    R[i] = R[i] * u + R[srcIdx] * (1 - u);
  }
  return buf;
}

/**
 * Renders light night crickets stridulation loop (gentle rhythmic high-frequency chirps).
 */
function buildCricketsBuffer(createBuffer, sampleRate) {
  const dur = 3.2;
  const len = Math.floor(dur * sampleRate);
  const buf = createBuffer(2, len, sampleRate);
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);

  const pulseRate = 24; // 24 Hz pulse modulation within each chirp
  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    const cyclePos = t % 0.8;
    // Two subtle bursts per 0.8s cycle (0.04-0.22s and 0.34-0.50s)
    const burstA =
      cyclePos >= 0.04 && cyclePos <= 0.22
        ? Math.sin((Math.PI * (cyclePos - 0.04)) / 0.18)
        : 0;
    const burstB =
      cyclePos >= 0.34 && cyclePos <= 0.5
        ? Math.sin((Math.PI * (cyclePos - 0.34)) / 0.16) * 0.85
        : 0;
    const env = Math.max(burstA, burstB);
    const pulse = Math.max(0, Math.sin(2 * Math.PI * pulseRate * t));

    const toneA = Math.sin(2 * Math.PI * 4150 * t) * 0.65 + Math.sin(2 * Math.PI * 8300 * t) * 0.2;
    const toneB = Math.sin(2 * Math.PI * 4420 * t) * 0.65;

    const valL = (toneA * env * pulse + toneB * burstB * pulse * 0.35) * 0.14;
    const valR = (toneB * env * pulse + toneA * burstA * pulse * 0.35) * 0.14;
    L[i] = clamp(valL, -0.6, 0.6);
    R[i] = clamp(valR, -0.6, 0.6);
  }

  return buf;
}

/**
 * Renders 4 distinct short daytime bird chirp syllables (FM whistle motifs).
 */
function buildBirdChirpVariants(createBuffer, sampleRate) {
  const specs = [
    { dur: 0.42, syllables: [[0.0, 0.12, 2350, 3150], [0.18, 0.15, 2500, 3450]] },
    { dur: 0.5, syllables: [[0.0, 0.1, 2900, 2250], [0.14, 0.11, 2400, 3200], [0.29, 0.12, 2700, 3550]] },
    { dur: 0.36, syllables: [[0.02, 0.14, 1950, 2900], [0.2, 0.1, 3100, 2650]] },
    { dur: 0.46, syllables: [[0.0, 0.09, 2600, 3300], [0.12, 0.09, 2650, 3400], [0.25, 0.14, 2800, 2200]] },
  ];

  const variants = [];
  for (let v = 0; v < specs.length; v += 1) {
    const spec = specs[v];
    const len = Math.floor(spec.dur * sampleRate);
    const buf = createBuffer(1, len, sampleRate);
    const data = buf.getChannelData(0);

    for (let s = 0; s < spec.syllables.length; s += 1) {
      const [startT, sylDur, f0, f1] = spec.syllables[s];
      const startIdx = Math.floor(startT * sampleRate);
      const count = Math.floor(sylDur * sampleRate);
      let phase = 0;
      for (let i = 0; i < count; i += 1) {
        const idx = startIdx + i;
        if (idx >= len) break;
        const u = i / count;
        const env = Math.sin(Math.PI * u) * Math.sin(Math.PI * Math.min(1, u * 4));
        const vib = Math.sin(2 * Math.PI * 26 * (i / sampleRate)) * 45;
        const freq = f0 + (f1 - f0) * Math.sin(u * Math.PI * 0.65) + vib;
        phase += (2 * Math.PI * freq) / sampleRate;
        const sig = (Math.sin(phase) * 0.8 + Math.sin(phase * 2) * 0.16) * env * 0.28;
        data[idx] = clamp(data[idx] + sig, -0.8, 0.8);
      }
    }
    variants.push(buf);
  }
  return variants;
}

/**
 * Procedural Island Ambience Engine:
 * - Continuous wind loop (filtered noise, scales with openness & altitude)
 * - Continuous ocean waves loop (scales smoothly near coastline/water)
 * - Random daytime bird chirps (panned cleanly, muted indoors/at night)
 * - Light night crickets loop (scales with night factor when enabled)
 * - Indoor/shelter muffling via single reusable lowpass filter
 * - Zero per-frame node allocations
 */
export class AmbienceManager {
  constructor() {
    /** @type {AudioContext | null} */
    this.ctx = null;
    /** @type {GainNode | null} */
    this.outputBus = null;

    this.initialized = false;
    this.disposed = false;

    /** @type {BiquadFilterNode | null} */
    this.masterFilter = null;
    /** @type {BiquadFilterNode | null} */
    this.windFilter = null;
    /** @type {GainNode | null} */
    this.windGain = null;
    /** @type {AudioBufferSourceNode | null} */
    this.windSrc = null;

    /** @type {BiquadFilterNode | null} */
    this.oceanFilter = null;
    /** @type {GainNode | null} */
    this.oceanGain = null;
    /** @type {AudioBufferSourceNode | null} */
    this.oceanSrc = null;

    /** @type {BiquadFilterNode | null} */
    this.cricketsFilter = null;
    /** @type {GainNode | null} */
    this.cricketsGain = null;
    /** @type {AudioBufferSourceNode | null} */
    this.cricketsSrc = null;

    /** @type {GainNode | null} */
    this.birdGain = null;
    /** @type {StereoPannerNode | null} */
    this.birdPanner = null;

    /** @type {AudioBuffer | null} */
    this.windBuffer = null;
    /** @type {AudioBuffer | null} */
    this.oceanBuffer = null;
    /** @type {AudioBuffer | null} */
    this.cricketsBuffer = null;
    /** @type {AudioBuffer[]} */
    this.birdBuffers = [];

    /** @type {Map<string, AudioBuffer>} */
    this.overrideBuffers = new Map();

    this._birdTimer = 2.4;
    this._envTimer = 0;
    this._waterProx = 0;
    this._shelter = 0;
    this._lastMasterCutoff = 18000;
  }

  /**
   * Initializes procedural ambience buffers and reusable continuous loop chains.
   * @param {AudioContext} ctx
   * @param {GainNode} ambienceBus
   */
  init(ctx, ambienceBus) {
    if (this.disposed || this.initialized) return;
    this.ctx = ctx;
    this.outputBus = ambienceBus;
    const now = ctx.currentTime;

    this.windBuffer = this.overrideBuffers.get('amb_wind') || buildWindBuffer((c, l, sr) => ctx.createBuffer(c, l, sr), ctx.sampleRate);
    this.oceanBuffer = this.overrideBuffers.get('amb_ocean') || buildOceanBuffer((c, l, sr) => ctx.createBuffer(c, l, sr), ctx.sampleRate);
    this.cricketsBuffer = this.overrideBuffers.get('amb_crickets') || buildCricketsBuffer((c, l, sr) => ctx.createBuffer(c, l, sr), ctx.sampleRate);
    this.birdBuffers = buildBirdChirpVariants((c, l, sr) => ctx.createBuffer(c, l, sr), ctx.sampleRate);
    const birdOverride = this.overrideBuffers.get('amb_bird');
    if (birdOverride) {
      this.birdBuffers = [birdOverride];
    }

    // Shared indoor-muffling filter -> ambienceGain
    this.masterFilter = ctx.createBiquadFilter();
    this.masterFilter.type = 'lowpass';
    this.masterFilter.frequency.setValueAtTime(18000, now);
    this.masterFilter.Q.setValueAtTime(0.65, now);
    this.masterFilter.connect(ambienceBus);

    // 1. Wind loop
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.setValueAtTime(520, now);
    this.windFilter.Q.setValueAtTime(0.6, now);
    this.windGain = ctx.createGain();
    this.windGain.gain.setValueAtTime(0, now);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterFilter);

    this.windSrc = ctx.createBufferSource();
    this.windSrc.buffer = this.windBuffer;
    this.windSrc.loop = true;
    this.windSrc.connect(this.windFilter);
    this.windSrc.start(now);

    // 2. Ocean loop
    this.oceanFilter = ctx.createBiquadFilter();
    this.oceanFilter.type = 'lowpass';
    this.oceanFilter.frequency.setValueAtTime(1250, now);
    this.oceanFilter.Q.setValueAtTime(0.6, now);
    this.oceanGain = ctx.createGain();
    this.oceanGain.gain.setValueAtTime(0, now);
    this.oceanFilter.connect(this.oceanGain);
    this.oceanGain.connect(this.masterFilter);

    this.oceanSrc = ctx.createBufferSource();
    this.oceanSrc.buffer = this.oceanBuffer;
    this.oceanSrc.loop = true;
    this.oceanSrc.connect(this.oceanFilter);
    this.oceanSrc.start(now);

    // 3. Crickets loop
    this.cricketsFilter = ctx.createBiquadFilter();
    this.cricketsFilter.type = 'bandpass';
    this.cricketsFilter.frequency.setValueAtTime(4200, now);
    this.cricketsFilter.Q.setValueAtTime(1.1, now);
    this.cricketsGain = ctx.createGain();
    this.cricketsGain.gain.setValueAtTime(0, now);
    this.cricketsFilter.connect(this.cricketsGain);
    this.cricketsGain.connect(this.masterFilter);

    this.cricketsSrc = ctx.createBufferSource();
    this.cricketsSrc.buffer = this.cricketsBuffer;
    this.cricketsSrc.loop = true;
    this.cricketsSrc.connect(this.cricketsFilter);
    this.cricketsSrc.start(now);

    // 4. Reusable bird chirp bus
    this.birdGain = ctx.createGain();
    this.birdGain.gain.setValueAtTime(0, now);
    if (typeof ctx.createStereoPanner === 'function') {
      this.birdPanner = ctx.createStereoPanner();
      this.birdPanner.pan.setValueAtTime(0, now);
      this.birdGain.connect(this.birdPanner);
      this.birdPanner.connect(this.masterFilter);
    } else {
      this.birdPanner = null;
      this.birdGain.connect(this.masterFilter);
    }

    this.initialized = true;
  }

  /**
   * Optional override buffer from public/audio/amb_<id>.ogg|.mp3.
   * @param {string} id
   * @param {AudioBuffer} buffer
   */
  setOverrideBuffer(id, buffer) {
    if (!id || !buffer) return;
    this.overrideBuffers.set(id, buffer);
    if (!this.initialized || !this.ctx) return;

    const now = this.ctx.currentTime;
    const swapLoop = (srcKey, bufKey, filterNode) => {
      this[bufKey] = buffer;
      if (this[srcKey]) {
        try {
          this[srcKey].stop();
          this[srcKey].disconnect();
        } catch {
          // Ignore already-stopped source
        }
      }
      if (filterNode) {
        const nextSrc = this.ctx.createBufferSource();
        nextSrc.buffer = buffer;
        nextSrc.loop = true;
        nextSrc.connect(filterNode);
        nextSrc.start(now);
        this[srcKey] = nextSrc;
      }
    };

    if (id === 'amb_wind') {
      swapLoop('windSrc', 'windBuffer', this.windFilter);
    } else if (id === 'amb_ocean') {
      swapLoop('oceanSrc', 'oceanBuffer', this.oceanFilter);
    } else if (id === 'amb_crickets') {
      swapLoop('cricketsSrc', 'cricketsBuffer', this.cricketsFilter);
    } else if (id === 'amb_bird') {
      this.birdBuffers = [buffer];
    }
  }

  _triggerBirdChirp(volume) {
    if (!this.initialized || !this.ctx || !this.birdGain || this.birdBuffers.length === 0) return;
    if (volume <= 0.02) return;

    const now = this.ctx.currentTime;
    const buf = this.birdBuffers[(Math.random() * this.birdBuffers.length) | 0];
    if (!buf) return;

    if (this.birdPanner) {
      this.birdPanner.pan.setTargetAtTime((Math.random() * 2 - 1) * 0.72, now, 0.02);
    }
    this.birdGain.gain.setTargetAtTime(volume, now, 0.025);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(0.92 + Math.random() * 0.16, now);
    src.connect(this.birdGain);
    src.start(now);
  }

  /**
   * Updates ambient layers smoothly by player position, indoor shelter, water proximity,
   * altitude, and day/night phase. Zero per-frame allocations.
   *
   * @param {{ inMenu?: boolean, isPaused?: boolean, muted?: boolean, dropState?: string, playerX?: number, playerZ?: number, altitude?: number, collision?: any, isNight?: boolean, timeOfDay?: number }} state
   * @param {number} dt
   */
  update(state, dt) {
    if (!this.initialized || !this.ctx || this.disposed) return;
    const now = this.ctx.currentTime;

    if (state?.muted || state?.inMenu) {
      // Gentle quiet breeze in Main Menu; silence if muted
      const menuWind = state?.inMenu && !state?.muted ? 0.08 : 0;
      this.windGain?.gain.setTargetAtTime(menuWind, now, 0.18);
      this.oceanGain?.gain.setTargetAtTime(state?.inMenu && !state?.muted ? 0.04 : 0, now, 0.18);
      this.cricketsGain?.gain.setTargetAtTime(0, now, 0.12);
      this.birdGain?.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    const px = state?.playerX ?? 0;
    const pz = state?.playerZ ?? 0;
    const alt = Math.max(0, state?.altitude ?? 0);
    const dropState = state?.dropState || 'grounded';
    const collision = state?.collision;

    // Probe environment at ~5 Hz to keep CPU negligible
    this._envTimer -= dt;
    if (this._envTimer <= 0) {
      this._envTimer = 0.2;
      if (dropState === 'grounded' && collision) {
        this._waterProx = collision.getWaterProximity(px, pz);
        this._shelter = collision.getBuildingShelterFactor(px, pz);
      } else {
        this._waterProx = 0;
        this._shelter = dropState === 'in_plane' ? 0.75 : 0;
      }
    }

    // Night factor: supports boolean isNight or normalized [0..1] timeOfDay (day = 0.2..0.75)
    let nightFactor = 0;
    if (state?.isNight) {
      nightFactor = 1;
    } else if (typeof state?.timeOfDay === 'number') {
      const tod = ((state.timeOfDay % 1) + 1) % 1;
      nightFactor = tod >= 0.75 || tod < 0.22 ? 1 : 0;
    }
    const dayFactor = 1 - nightFactor;

    const shelter = this._shelter;
    const openness = 1 - shelter * 0.78;
    const altFactor = clamp(alt / 60, 0, 1);

    // Master indoor muffling cutoff
    const targetCutoff = 18000 - shelter * 15800;
    if (Math.abs(targetCutoff - this._lastMasterCutoff) > 60) {
      this._lastMasterCutoff = targetCutoff;
      this.masterFilter?.frequency.setTargetAtTime(targetCutoff, now, 0.14);
    }

    // 1. Wind: stronger in open spaces / hills / sky, quieter inside buildings
    const windLevel =
      dropState === 'in_plane'
        ? 0.04
        : (0.14 + altFactor * 0.18) * openness * (1 - this._waterProx * 0.25);
    this.windGain?.gain.setTargetAtTime(clamp(windLevel, 0, 0.45), now, 0.14);
    this.windFilter?.frequency.setTargetAtTime(420 + openness * 380 + altFactor * 360, now, 0.14);

    // 2. Ocean waves: rises near water / shoreline, subdued inland & indoors
    const waveLevel =
      dropState === 'grounded'
        ? this._waterProx * (0.36 - shelter * 0.2)
        : clamp(1 - alt / 45, 0, 1) * this._waterProx * 0.2;
    this.oceanGain?.gain.setTargetAtTime(clamp(waveLevel, 0, 0.42), now, 0.16);
    this.oceanFilter?.frequency.setTargetAtTime(650 + this._waterProx * 1100 - shelter * 450, now, 0.16);

    // 3. Crickets (night only, outside/near island, silenced indoors or high altitude)
    const groundOutdoors =
      dropState === 'grounded' ? clamp(1 - this._waterProx * 0.65, 0.25, 1) * (1 - shelter * 0.75) : 0;
    this.cricketsGain?.gain.setTargetAtTime(nightFactor * groundOutdoors * 0.22, now, 0.2);

    // 4. Birds (daytime only, grounded outdoors away from heavy shoreline/buildings)
    if (dayFactor > 0.2 && groundOutdoors > 0.25 && !state?.isPaused) {
      this._birdTimer -= dt;
      if (this._birdTimer <= 0) {
        this._birdTimer = 3.8 + Math.random() * 5.2;
        const chirpVol = dayFactor * groundOutdoors * 0.34;
        this._triggerBirdChirp(chirpVol);
      }
    }
  }

  dispose() {
    this.disposed = true;
    for (const src of [this.windSrc, this.oceanSrc, this.cricketsSrc]) {
      if (src) {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // Ignore
        }
      }
    }
    this.windSrc = null;
    this.oceanSrc = null;
    this.cricketsSrc = null;
    this.birdBuffers = [];
    this.overrideBuffers.clear();
    this.ctx = null;
    this.outputBus = null;
  }
}
