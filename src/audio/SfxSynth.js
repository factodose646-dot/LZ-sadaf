/**
 * Procedural WebAudio SFX Synthesizer & Reverb Impulse Generator.
 * Pre-renders every sound effect (with 3-4 variants for high-frequency SFX)
 * into AudioBuffers once at startup for zero per-shot synthesis cost.
 */

export const SOUND_TEST_GROUPS = Object.freeze([
  {
    label: 'Weapons',
    ids: [
      'pistol_shot',
      'smg_shot',
      'shotgun_shot',
      'rifle_shot',
      'sniper_shot',
      'reload_mag_out',
      'reload_mag_in',
      'reload_bolt',
      'empty_click',
      'weapon_switch',
    ],
  },
  {
    label: 'Combat',
    ids: [
      'bullet_impact_dirt',
      'bullet_impact_wood',
      'bullet_impact_metal',
      'bullet_impact_body',
      'bullet_whizz',
      'hit_marker',
      'hit_marker_crit',
      'grenade_pin',
      'grenade_throw',
      'grenade_bounce',
      'explosion',
      'explosion_distant',
      'ear_ring',
      'player_hurt',
      'enemy_hit',
      'actor_death',
    ],
  },
  {
    label: 'Movement & Drop',
    ids: [
      'footstep_grass',
      'footstep_sand',
      'footstep_dirt',
      'footstep_wood',
      'footstep_water',
      'land_thud',
      'parachute_open',
      'freefall_wind_loop',
      'plane_engine_loop',
    ],
  },
  {
    label: 'Loot, UI & Zone',
    ids: [
      'pickup_common',
      'pickup_uncommon',
      'pickup_rare',
      'pickup_epic',
      'pickup_ammo',
      'medkit_loop',
      'medkit_finish',
      'ui_tap',
      'ui_toggle_on',
      'ui_toggle_off',
      'ui_menu_open',
      'ui_menu_close',
      'kill_confirm',
      'countdown_tick',
      'zone_warning',
      'zone_rumble_loop',
      'zone_damage_tick',
      'heartbeat',
      'match_victory',
      'match_eliminated',
    ],
  },
]);

/**
 * Deterministic PRNG for clean repeatable procedural variants.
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
 * Applies a 2nd-order RBJ biquad filter in-place on a mono sample buffer.
 * @param {Float32Array} data
 * @param {number} sr
 * @param {'lowpass' | 'highpass' | 'bandpass'} type
 * @param {number} freq
 * @param {number} [q=0.707]
 */
function applyBiquad(data, sr, type, freq, q = 0.707) {
  const clampedFreq = Math.max(20, Math.min(sr * 0.45, freq));
  const w0 = (2 * Math.PI * clampedFreq) / sr;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * Math.max(0.1, q));

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  if (type === 'lowpass') {
    b0 = (1 - cosW0) * 0.5;
    b1 = 1 - cosW0;
    b2 = (1 - cosW0) * 0.5;
  } else if (type === 'highpass') {
    b0 = (1 + cosW0) * 0.5;
    b1 = -(1 + cosW0);
    b2 = (1 + cosW0) * 0.5;
  } else {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
  }

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < data.length; i += 1) {
    const x0 = data[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    data[i] = y0;
  }
}

/**
 * Normalizes and soft-limits buffer samples to safe [-0.95, 0.95] headroom.
 * @param {Float32Array} data
 * @param {number} [targetPeak=0.88]
 */
function normalizeBuffer(data, targetPeak = 0.88) {
  let peak = 0;
  for (let i = 0; i < data.length; i += 1) {
    const abs = Math.abs(data[i]);
    if (abs > peak) peak = abs;
  }
  if (peak < 1e-6) return;
  const gain = peak > targetPeak || peak < targetPeak * 0.5 ? targetPeak / peak : 1;
  if (gain !== 1) {
    for (let i = 0; i < data.length; i += 1) {
      data[i] *= gain;
    }
  }
  // Fade first/last 2ms to prevent clicks
  const fadeSamples = Math.min(48, Math.floor(data.length * 0.08));
  for (let i = 0; i < fadeSamples; i += 1) {
    const env = i / Math.max(1, fadeSamples);
    data[i] *= env;
    data[data.length - 1 - i] *= env;
  }
}

/**
 * Smooths loop start/end crossfade so looping noises play click-free.
 * @param {Float32Array} data
 * @param {number} crossfadeSamples
 */
function makeSeamlessLoop(data, crossfadeSamples = 2048) {
  const n = data.length;
  const cf = Math.min(crossfadeSamples, Math.floor(n * 0.25));
  for (let i = 0; i < cf; i += 1) {
    const t = i / cf;
    const head = data[i];
    const tail = data[n - cf + i];
    data[i] = head * t + tail * (1 - t);
    data[n - cf + i] = tail * t + head * (1 - t);
  }
}

/**
 * Wraps raw mono samples into an AudioBuffer (or buffer-like object in tests).
 * @template T
 * @param {(channels: number, length: number, sampleRate: number) => T} createBuffer
 * @param {number} sr
 * @param {Float32Array} mono
 * @returns {T}
 */
function toMonoAudioBuffer(createBuffer, sr, mono) {
  const buf = createBuffer(1, mono.length, sr);
  /** @type {any} */ (buf).getChannelData(0).set(mono);
  return buf;
}

/**
 * Generates a short procedural stereo convolution reverb impulse response (~0.62s).
 * @template T
 * @param {(channels: number, length: number, sampleRate: number) => T} createBuffer
 * @param {number} [sr=44100]
 * @returns {T}
 */
export function createProceduralReverbImpulse(createBuffer, sr = 44100) {
  const duration = 0.62;
  const length = Math.floor(sr * duration);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const rng = createRng(0x52455642);

  for (let i = 0; i < length; i += 1) {
    const t = i / sr;
    const decay = Math.exp(-t * 6.8);
    // Early cluster reflections + diffused exponential tail
    const early = i < sr * 0.045 && i % 430 < 6 ? 1.8 : 1.0;
    left[i] = (rng() * 2 - 1) * decay * early * 0.45;
    right[i] = (rng() * 2 - 1) * decay * early * 0.45;
  }
  applyBiquad(left, sr, 'lowpass', 4200, 0.7);
  applyBiquad(right, sr, 'lowpass', 4200, 0.7);

  const buf = createBuffer(2, length, sr);
  /** @type {any} */ (buf).getChannelData(0).set(left);
  /** @type {any} */ (buf).getChannelData(1).set(right);
  return buf;
}

// ============================================================================
// Procedural Sound Builders
// ============================================================================

function synthGunshot(sr, rng, cfg) {
  const len = Math.floor(sr * cfg.dur);
  const out = new Float32Array(len);
  const crack = new Float32Array(len);
  const tail = new Float32Array(len);

  const pitchScale = 0.94 + rng() * 0.12;
  let phase = 0;

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    // Pitch-swept body thump
    const freq =
      (cfg.fEnd + (cfg.fStart - cfg.fEnd) * Math.exp(-t * cfg.pitchDecay)) * pitchScale;
    phase += (2 * Math.PI * freq) / sr;
    const bodyEnv = Math.exp(-t * cfg.bodyDecay);
    const body = Math.sin(phase) * bodyEnv * cfg.bodyMix;

    // Sharp transient crack
    const white = rng() * 2 - 1;
    crack[i] = white * Math.exp(-t * cfg.crackDecay);

    // Filtered powder/reverb tail
    tail[i] = white * Math.exp(-t * cfg.tailDecay);

    out[i] = body;
  }

  applyBiquad(crack, sr, 'bandpass', cfg.crackFreq * pitchScale, 0.85);
  applyBiquad(tail, sr, 'lowpass', cfg.tailLpf * pitchScale, 0.75);

  for (let i = 0; i < len; i += 1) {
    const raw = out[i] + crack[i] * cfg.crackMix + tail[i] * cfg.tailMix;
    out[i] = Math.tanh(raw * cfg.drive);
  }
  normalizeBuffer(out, cfg.peak || 0.9);
  return out;
}

function synthImpact(sr, rng, type) {
  const pitch = 0.92 + rng() * 0.16;
  if (type === 'dirt') {
    const len = Math.floor(sr * 0.17);
    const out = new Float32Array(len);
    const grit = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      out[i] = Math.sin(2 * Math.PI * (110 * Math.exp(-t * 28) * pitch) * t) * Math.exp(-t * 32) * 0.7;
      grit[i] = (rng() * 2 - 1) * Math.exp(-t * 20);
    }
    applyBiquad(grit, sr, 'bandpass', 950 * pitch, 0.8);
    for (let i = 0; i < len; i += 1) out[i] += grit[i] * 0.85;
    normalizeBuffer(out, 0.82);
    return out;
  }

  if (type === 'wood') {
    const len = Math.floor(sr * 0.16);
    const out = new Float32Array(len);
    const snap = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const knock =
        (Math.sin(2 * Math.PI * 340 * pitch * t) * 0.7 +
          Math.sin(2 * Math.PI * 590 * pitch * t) * 0.35) *
        Math.exp(-t * 34);
      out[i] = knock;
      snap[i] = (rng() * 2 - 1) * Math.exp(-t * 55);
    }
    applyBiquad(snap, sr, 'bandpass', 1900 * pitch, 1.1);
    for (let i = 0; i < len; i += 1) out[i] += snap[i] * 0.55;
    normalizeBuffer(out, 0.82);
    return out;
  }

  if (type === 'metal') {
    const len = Math.floor(sr * 0.24);
    const out = new Float32Array(len);
    const f1 = (1780 + rng() * 340) * pitch;
    const f2 = f1 * 1.49;
    const f3 = f1 * 2.13;
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const ping =
        (Math.sin(2 * Math.PI * f1 * t) * 0.55 +
          Math.sin(2 * Math.PI * f2 * t) * 0.35 +
          Math.sin(2 * Math.PI * f3 * t) * 0.2) *
        Math.exp(-t * 16);
      const clink = (rng() * 2 - 1) * Math.exp(-t * 85) * 0.45;
      out[i] = Math.tanh((ping + clink) * 1.4);
    }
    normalizeBuffer(out, 0.84);
    return out;
  }

  // body impact
  const len = Math.floor(sr * 0.14);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const thud = Math.sin(2 * Math.PI * (125 * Math.exp(-t * 18) * pitch) * t) * Math.exp(-t * 28);
    const slap = (rng() * 2 - 1) * Math.exp(-t * 48) * 0.45;
    out[i] = thud * 0.8 + slap;
  }
  applyBiquad(out, sr, 'lowpass', 1650, 0.8);
  normalizeBuffer(out, 0.82);
  return out;
}

/**
 * Adds a pitched "body" thump (boot / ground impact) with a fast downward pitch sweep.
 * @param {Float32Array} out
 * @param {number} sr
 * @param {number} t0 start time (s)
 * @param {number} f0 base frequency (Hz)
 * @param {number} amp
 * @param {number} decay exp decay rate (1/s)
 */
function addThump(out, sr, t0, f0, amp, decay) {
  const start = Math.floor(t0 * sr);
  let phase = 0;
  for (let i = start; i < out.length; i += 1) {
    const t = (i - start) / sr;
    const env = Math.min(1, t / 0.003) * Math.exp(-t * decay);
    if (env < 0.002) break;
    const freq = f0 * (1 + 0.7 * Math.exp(-t * 38));
    phase += (2 * Math.PI * freq) / sr;
    out[i] += Math.sin(phase) * env * amp;
  }
}

/**
 * Adds a short decaying noise burst (impact "click" / texture) at time t0.
 * @param {Float32Array} out
 * @param {number} sr
 * @param {() => number} rng
 * @param {number} t0
 * @param {number} dur
 * @param {number} amp
 * @param {number} decay
 * @param {number} [attack=0.002]
 */
function addNoiseBurst(out, sr, rng, t0, dur, amp, decay, attack = 0.002) {
  const start = Math.floor(t0 * sr);
  const n = Math.floor(dur * sr);
  for (let k = 0; k < n && start + k < out.length; k += 1) {
    const t = k / sr;
    const env = Math.min(1, t / attack) * Math.exp(-t * decay);
    out[start + k] += (rng() * 2 - 1) * env * amp;
  }
}

/**
 * Scatters tiny noise grains (gravel / sand / dry-grass crackle) over a time window.
 * @param {Float32Array} out
 * @param {number} sr
 * @param {() => number} rng
 * @param {number} t0
 * @param {number} t1
 * @param {number} count
 * @param {number} amp
 */
function addGrains(out, sr, rng, t0, t1, count, amp) {
  for (let g = 0; g < count; g += 1) {
    // Bias grains toward the start of the window so the crunch fades naturally.
    const u = Math.pow(rng(), 1.5);
    const t = t0 + (t1 - t0) * u;
    const a = amp * (0.35 + rng() * 0.65) * (1 - u * 0.55);
    addNoiseBurst(out, sr, rng, t, 0.003 + rng() * 0.004, a, 700 + rng() * 500, 0.0004);
  }
}

/**
 * Soft boot footstep: heel strike followed by toe/sole contact, with a
 * surface-specific texture layer. Output is band-limited so it stays
 * audible on phone speakers without muddy sub-bass.
 * @param {number} sr
 * @param {() => number} rng
 * @param {'grass'|'sand'|'dirt'|'wood'|'water'} surface
 * @returns {Float32Array}
 */
function synthFootstep(sr, rng, surface) {
  const pitch = 0.9 + rng() * 0.2;
  const toeGap = 0.052 + rng() * 0.02;
  const lenSec = surface === 'water' ? 0.36 : surface === 'sand' ? 0.24 : 0.2;
  const out = new Float32Array(Math.floor(sr * lenSec));

  if (surface === 'grass') {
    // Soft boot thump + brush of blades
    addThump(out, sr, 0, 125 * pitch, 0.72, 38);
    addThump(out, sr, toeGap, 150 * pitch, 0.34, 46);
    const swish = new Float32Array(out.length);
    addNoiseBurst(swish, sr, rng, 0.004, 0.16, 0.7, 17, 0.012);
    addNoiseBurst(swish, sr, rng, toeGap, 0.1, 0.4, 24, 0.01);
    applyBiquad(swish, sr, 'bandpass', 1500 * pitch, 0.6);
    applyBiquad(swish, sr, 'highpass', 450, 0.7);
    const crackle = new Float32Array(out.length);
    addGrains(crackle, sr, rng, 0.005, 0.15, 16, 0.5);
    applyBiquad(crackle, sr, 'highpass', 3200, 0.7);
    for (let i = 0; i < out.length; i += 1) out[i] += swish[i] * 0.6 + crackle[i] * 0.16;
  } else if (surface === 'sand') {
    // Muffled thump + granular crunch
    addThump(out, sr, 0, 105 * pitch, 0.42, 42);
    addThump(out, sr, toeGap, 120 * pitch, 0.2, 48);
    const grit = new Float32Array(out.length);
    addGrains(grit, sr, rng, 0.004, 0.17, 46, 0.7);
    addGrains(grit, sr, rng, toeGap, toeGap + 0.1, 24, 0.5);
    applyBiquad(grit, sr, 'bandpass', 2300 * pitch, 0.6);
    applyBiquad(grit, sr, 'highpass', 1000, 0.7);
    const hiss = new Float32Array(out.length);
    addNoiseBurst(hiss, sr, rng, 0.005, 0.18, 0.5, 15, 0.015);
    applyBiquad(hiss, sr, 'bandpass', 1800, 0.5);
    for (let i = 0; i < out.length; i += 1) out[i] += grit[i] * 0.85 + hiss[i] * 0.3;
  } else if (surface === 'dirt') {
    // Solid thump + gravelly grit
    addThump(out, sr, 0, 138 * pitch, 0.7, 34);
    addThump(out, sr, toeGap, 165 * pitch, 0.3, 44);
    const tap = new Float32Array(out.length);
    addNoiseBurst(tap, sr, rng, 0, 0.05, 0.9, 60, 0.0006);
    addNoiseBurst(tap, sr, rng, toeGap, 0.04, 0.45, 70, 0.0006);
    applyBiquad(tap, sr, 'lowpass', 1900, 0.7);
    const grit = new Float32Array(out.length);
    addGrains(grit, sr, rng, 0.004, 0.12, 20, 0.7);
    applyBiquad(grit, sr, 'bandpass', 1700 * pitch, 0.7);
    applyBiquad(grit, sr, 'highpass', 800, 0.7);
    for (let i = 0; i < out.length; i += 1) out[i] += tap[i] * 0.5 + grit[i] * 0.55;
  } else if (surface === 'wood') {
    // Hollow knock with resonant modes + heel click
    const modes = [
      { f: 165, a: 0.62, d: 26 },
      { f: 292, a: 0.38, d: 38 },
      { f: 468, a: 0.2, d: 56 },
    ];
    for (let m = 0; m < modes.length; m += 1) {
      const mode = modes[m];
      addThump(out, sr, 0, mode.f * pitch * 0.9, mode.a, mode.d);
      addThump(out, sr, toeGap, mode.f * pitch * 0.96, mode.a * 0.55, mode.d + 6);
    }
    const click = new Float32Array(out.length);
    addNoiseBurst(click, sr, rng, 0, 0.02, 0.9, 150, 0.0004);
    addNoiseBurst(click, sr, rng, toeGap, 0.015, 0.45, 170, 0.0004);
    applyBiquad(click, sr, 'bandpass', 2100, 0.8);
    for (let i = 0; i < out.length; i += 1) out[i] = out[i] * 0.8 + click[i] * 0.5;
  } else {
    // Water: wet slap + rising bubble plinks
    addThump(out, sr, 0, 150 * pitch, 0.32, 30);
    const splash = new Float32Array(out.length);
    addNoiseBurst(splash, sr, rng, 0.002, 0.3, 0.9, 11, 0.006);
    applyBiquad(splash, sr, 'bandpass', 1900 * pitch, 0.5);
    applyBiquad(splash, sr, 'highpass', 600, 0.7);
    for (let i = 0; i < out.length; i += 1) out[i] += splash[i] * 0.7;
    const bubbles = 6 + Math.floor(rng() * 4);
    for (let b = 0; b < bubbles; b += 1) {
      const t0 = 0.02 + Math.pow(rng(), 1.3) * 0.24;
      const f0 = 420 + rng() * 800;
      const dur = 0.02 + rng() * 0.03;
      const start = Math.floor(t0 * sr);
      const n = Math.floor(dur * sr);
      const amp = 0.16 + rng() * 0.16;
      let phase = 0;
      for (let k = 0; k < n && start + k < out.length; k += 1) {
        const t = k / sr;
        phase += (2 * Math.PI * f0 * (1 + 2.2 * t)) / sr;
        out[start + k] += Math.sin(phase) * Math.exp(-t * 70) * amp;
      }
    }
  }

  // Remove sub-bass mud (phone speakers can't reproduce it anyway) and tame harsh top end.
  applyBiquad(out, sr, 'highpass', 75, 0.7);
  applyBiquad(out, sr, 'lowpass', surface === 'wood' ? 5200 : 7500, 0.7);
  normalizeBuffer(out, surface === 'sand' || surface === 'grass' ? 0.66 : 0.72);
  return out;
}

function synthWhizz(sr, rng) {
  const len = Math.floor(sr * 0.22);
  const out = new Float32Array(len);
  const startF = 2400 + rng() * 500;
  const endF = 580 + rng() * 140;
  let phase = 0;
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const u = i / len;
    const env = Math.sin(u * Math.PI);
    const freq = startF + (endF - startF) * Math.pow(u, 0.65);
    phase += (2 * Math.PI * freq) / sr;
    const air = (rng() * 2 - 1) * 0.45;
    out[i] = (Math.sin(phase) * 0.55 + air) * env * env;
  }
  applyBiquad(out, sr, 'bandpass', 1400, 0.75);
  normalizeBuffer(out, 0.78);
  return out;
}

function synthExplosion(sr, rng, distant) {
  const dur = distant ? 1.15 : 0.98;
  const len = Math.floor(sr * dur);
  const boom = new Float32Array(len);
  const debris = new Float32Array(len);
  const pitch = 0.94 + rng() * 0.12;
  let phase = 0;

  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const f = (28 + 82 * Math.exp(-t * 14)) * pitch;
    phase += (2 * Math.PI * f) / sr;
    boom[i] = Math.sin(phase) * Math.exp(-t * (distant ? 3.2 : 4.2));

    const noise = rng() * 2 - 1;
    const crackle = !distant && t > 0.12 && rng() > 0.975 ? 1.85 : 1.0;
    debris[i] = noise * Math.exp(-t * (distant ? 2.8 : 3.6)) * crackle;
  }

  applyBiquad(debris, sr, 'lowpass', distant ? 580 : 2800, 0.7);
  for (let i = 0; i < len; i += 1) {
    boom[i] = Math.tanh((boom[i] * 0.85 + debris[i] * 0.95) * (distant ? 1.4 : 2.1));
  }
  normalizeBuffer(boom, distant ? 0.8 : 0.94);
  return boom;
}

function synthEarRing(sr) {
  const dur = 2.4;
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const fadeIn = Math.min(1, t / 0.045);
    const fadeOut = Math.exp(-t * 1.45);
    out[i] =
      (Math.sin(2 * Math.PI * 3620 * t) * 0.65 + Math.sin(2 * Math.PI * 3790 * t) * 0.35) *
      fadeIn *
      fadeOut;
  }
  normalizeBuffer(out, 0.36);
  return out;
}

function synthReloadPart(sr, rng, part) {
  const p = 0.95 + rng() * 0.1;
  if (part === 'mag_out') {
    const len = Math.floor(sr * 0.22);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const latch = t < 0.04 ? Math.sin(2 * Math.PI * 1450 * p * t) * Math.exp(-t * 65) : 0;
      const slide = (rng() * 2 - 1) * Math.exp(-Math.max(0, t - 0.03) * 18) * (t > 0.025 ? 1 : 0);
      out[i] = latch * 0.7 + slide * 0.6;
    }
    applyBiquad(out, sr, 'bandpass', 1800, 0.85);
    normalizeBuffer(out, 0.75);
    return out;
  }
  if (part === 'mag_in') {
    const len = Math.floor(sr * 0.18);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const thud = Math.sin(2 * Math.PI * (240 * Math.exp(-t * 25) * p) * t) * Math.exp(-t * 36);
      const lock = t > 0.045 ? Math.sin(2 * Math.PI * 1920 * p * (t - 0.045)) * Math.exp(-(t - 0.045) * 60) : 0;
      out[i] = thud * 0.75 + lock * 0.65 + (rng() * 2 - 1) * Math.exp(-t * 45) * 0.3;
    }
    normalizeBuffer(out, 0.82);
    return out;
  }
  // bolt pull & forward snap
  const len = Math.floor(sr * 0.26);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const pull = t < 0.11 ? (rng() * 2 - 1) * Math.exp(-t * 28) * 0.45 : 0;
    const snapT = t - 0.11;
    const snap =
      snapT >= 0
        ? (Math.sin(2 * Math.PI * 2250 * p * snapT) * 0.6 + (rng() * 2 - 1) * 0.65) *
          Math.exp(-snapT * 52)
        : 0;
    out[i] = pull + snap;
  }
  applyBiquad(out, sr, 'highpass', 550, 0.7);
  normalizeBuffer(out, 0.82);
  return out;
}

function synthChime(sr, notes, noteGap = 0.065, dur = 0.42, wave = 'triangle') {
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  for (let n = 0; n < notes.length; n += 1) {
    const startT = n * noteGap;
    const startIdx = Math.floor(startT * sr);
    const freq = notes[n];
    for (let i = startIdx; i < len; i += 1) {
      const t = (i - startIdx) / sr;
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 10.5);
      let s = Math.sin(2 * Math.PI * freq * t);
      if (wave === 'triangle') {
        s = s * 0.78 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.18;
      } else if (wave === 'brass') {
        s = s * 0.6 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.32 + Math.sin(2 * Math.PI * freq * 3 * t) * 0.14;
      }
      out[i] += s * env;
    }
  }
  normalizeBuffer(out, 0.78);
  return out;
}

function synthPlaneLoop(sr) {
  const dur = 1.0;
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  const rng = createRng(0x504c414e);
  const f0 = 56; // integer Hz -> seamless 1.0s loop
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const rumble =
      Math.sin(2 * Math.PI * f0 * t) * 0.52 +
      Math.sin(2 * Math.PI * f0 * 2 * t) * 0.36 +
      Math.sin(2 * Math.PI * f0 * 3 * t) * 0.18 +
      Math.sin(2 * Math.PI * f0 * 4 * t) * 0.09;
    // Prop blade rhythmic chop at 28 Hz
    const chop = 0.72 + 0.28 * Math.sin(2 * Math.PI * 28 * t);
    const exhaust = (rng() * 2 - 1) * 0.22;
    out[i] = Math.tanh((rumble * chop + exhaust) * 1.25);
  }
  applyBiquad(out, sr, 'lowpass', 520, 0.75);
  makeSeamlessLoop(out, 2048);
  normalizeBuffer(out, 0.78);
  return out;
}

function synthWindLoop(sr) {
  const dur = 2.0;
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  const rng = createRng(0x57494e44);
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const flutter = 0.82 + 0.18 * Math.sin(2 * Math.PI * 3.5 * t);
    out[i] = (rng() * 2 - 1) * flutter;
  }
  applyBiquad(out, sr, 'bandpass', 620, 0.55);
  makeSeamlessLoop(out, 4096);
  normalizeBuffer(out, 0.72);
  return out;
}

function synthZoneRumbleLoop(sr) {
  const dur = 2.0;
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  const rng = createRng(0x5a4f4e45);
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const hum =
      Math.sin(2 * Math.PI * 52 * t) * 0.55 +
      Math.sin(2 * Math.PI * 104 * t) * 0.28 +
      Math.sin(2 * Math.PI * 156 * t) * 0.12;
    const shimmer = (rng() * 2 - 1) * 0.25 * (0.7 + 0.3 * Math.sin(2 * Math.PI * 2 * t));
    out[i] = hum + shimmer;
  }
  applyBiquad(out, sr, 'lowpass', 380, 0.8);
  makeSeamlessLoop(out, 4096);
  normalizeBuffer(out, 0.74);
  return out;
}

function synthMedkitLoop(sr) {
  const dur = 1.0;
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  const rng = createRng(0x4d45444b);
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    const rustle = (rng() * 2 - 1) * Math.abs(Math.sin(2 * Math.PI * 2 * t)) * 0.55;
    const hum = Math.sin(2 * Math.PI * 440 * t) * (0.25 + 0.2 * Math.sin(2 * Math.PI * 4 * t));
    out[i] = rustle + hum * 0.35;
  }
  applyBiquad(out, sr, 'bandpass', 920, 0.65);
  makeSeamlessLoop(out, 2048);
  normalizeBuffer(out, 0.62);
  return out;
}

/**
 * Synthesizes all pre-rendered SFX variants into a Map<id, AudioBuffer[]>.
 *
 * @template T
 * @param {(channels: number, length: number, sampleRate: number) => T} createBuffer
 * @param {number} [sampleRate=44100]
 * @returns {Map<string, T[]>}
 */
export function buildProceduralSfxBank(createBuffer, sampleRate = 44100) {
  const sr = Math.max(22050, sampleRate || 44100);
  const rng = createRng(0x1a572026);
  /** @type {Map<string, T[]>} */
  const bank = new Map();

  const register = (id, count, builder) => {
    const variants = [];
    for (let i = 0; i < count; i += 1) {
      variants.push(toMonoAudioBuffer(createBuffer, sr, builder(i)));
    }
    bank.set(id, variants);
  };

  // 1. Weapons (4 variants per gun, 3 per handling SFX)
  register('pistol_shot', 4, () =>
    synthGunshot(sr, rng, {
      dur: 0.24,
      fStart: 220,
      fEnd: 62,
      pitchDecay: 42,
      bodyDecay: 28,
      bodyMix: 0.85,
      crackDecay: 58,
      crackFreq: 2100,
      crackMix: 0.9,
      tailDecay: 16,
      tailLpf: 2600,
      tailMix: 0.55,
      drive: 1.75,
    })
  );

  register('smg_shot', 4, () =>
    synthGunshot(sr, rng, {
      dur: 0.18,
      fStart: 240,
      fEnd: 78,
      pitchDecay: 55,
      bodyDecay: 36,
      bodyMix: 0.72,
      crackDecay: 65,
      crackFreq: 2450,
      crackMix: 0.95,
      tailDecay: 22,
      tailLpf: 3100,
      tailMix: 0.48,
      drive: 1.85,
    })
  );

  register('shotgun_shot', 4, () =>
    synthGunshot(sr, rng, {
      dur: 0.42,
      fStart: 165,
      fEnd: 38,
      pitchDecay: 28,
      bodyDecay: 16,
      bodyMix: 1.15,
      crackDecay: 32,
      crackFreq: 1450,
      crackMix: 1.05,
      tailDecay: 8.5,
      tailLpf: 1950,
      tailMix: 0.85,
      drive: 2.35,
      peak: 0.93,
    })
  );

  register('rifle_shot', 4, () =>
    synthGunshot(sr, rng, {
      dur: 0.3,
      fStart: 195,
      fEnd: 52,
      pitchDecay: 38,
      bodyDecay: 22,
      bodyMix: 0.92,
      crackDecay: 48,
      crackFreq: 1950,
      crackMix: 1.0,
      tailDecay: 12,
      tailLpf: 2400,
      tailMix: 0.7,
      drive: 2.0,
    })
  );

  register('sniper_shot', 4, () =>
    synthGunshot(sr, rng, {
      dur: 0.58,
      fStart: 260,
      fEnd: 34,
      pitchDecay: 34,
      bodyDecay: 14,
      bodyMix: 1.15,
      crackDecay: 38,
      crackFreq: 2650,
      crackMix: 1.15,
      tailDecay: 6.2,
      tailLpf: 2200,
      tailMix: 0.88,
      drive: 2.45,
      peak: 0.94,
    })
  );

  register('reload_mag_out', 3, () => synthReloadPart(sr, rng, 'mag_out'));
  register('reload_mag_in', 3, () => synthReloadPart(sr, rng, 'mag_in'));
  register('reload_bolt', 3, () => synthReloadPart(sr, rng, 'bolt'));

  register('empty_click', 3, () => {
    const len = Math.floor(sr * 0.06);
    const out = new Float32Array(len);
    const p = 0.94 + rng() * 0.12;
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      out[i] =
        (Math.sin(2 * Math.PI * 2400 * p * t) * 0.7 + (rng() * 2 - 1) * 0.45) *
        Math.exp(-t * 110);
    }
    normalizeBuffer(out, 0.72);
    return out;
  });

  register('weapon_switch', 3, () => {
    const len = Math.floor(sr * 0.15);
    const out = new Float32Array(len);
    const p = 0.94 + rng() * 0.12;
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const rustle = (rng() * 2 - 1) * Math.exp(-t * 24) * 0.55;
      const click = t > 0.04 ? Math.sin(2 * Math.PI * 1650 * p * (t - 0.04)) * Math.exp(-(t - 0.04) * 85) * 0.5 : 0;
      out[i] = rustle + click;
    }
    applyBiquad(out, sr, 'bandpass', 1500, 0.7);
    normalizeBuffer(out, 0.7);
    return out;
  });

  // 2. Combat
  register('bullet_impact_dirt', 4, () => synthImpact(sr, rng, 'dirt'));
  register('bullet_impact_wood', 4, () => synthImpact(sr, rng, 'wood'));
  register('bullet_impact_metal', 4, () => synthImpact(sr, rng, 'metal'));
  register('bullet_impact_body', 4, () => synthImpact(sr, rng, 'body'));
  register('bullet_whizz', 4, () => synthWhizz(sr, rng));

  register('hit_marker', 2, () => {
    const len = Math.floor(sr * 0.055);
    const out = new Float32Array(len);
    const p = 0.97 + rng() * 0.06;
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      out[i] =
        (Math.sin(2 * Math.PI * 1850 * p * t) * 0.65 +
          Math.sin(2 * Math.PI * 3100 * p * t) * 0.35) *
        Math.exp(-t * 95);
    }
    normalizeBuffer(out, 0.74);
    return out;
  });

  register('hit_marker_crit', 2, () => {
    const len = Math.floor(sr * 0.085);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const a = Math.sin(2 * Math.PI * 2200 * t) * Math.exp(-t * 65);
      const b = t > 0.018 ? Math.sin(2 * Math.PI * 3300 * (t - 0.018)) * Math.exp(-(t - 0.018) * 55) : 0;
      out[i] = a * 0.6 + b * 0.7;
    }
    normalizeBuffer(out, 0.8);
    return out;
  });

  register('grenade_pin', 2, () => {
    const len = Math.floor(sr * 0.14);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const ring = Math.sin(2 * Math.PI * 2900 * t) * Math.exp(-t * 48) * 0.6;
      const spoon = t > 0.055 ? Math.sin(2 * Math.PI * 4100 * (t - 0.055)) * Math.exp(-(t - 0.055) * 70) * 0.5 : 0;
      out[i] = ring + spoon;
    }
    normalizeBuffer(out, 0.72);
    return out;
  });

  register('grenade_throw', 3, () => {
    const len = Math.floor(sr * 0.18);
    const out = new Float32Array(len);
    const p = 0.92 + rng() * 0.16;
    for (let i = 0; i < len; i += 1) {
      const u = i / len;
      out[i] = (rng() * 2 - 1) * Math.sin(u * Math.PI);
    }
    applyBiquad(out, sr, 'bandpass', 780 * p, 0.65);
    normalizeBuffer(out, 0.72);
    return out;
  });

  register('grenade_bounce', 3, () => {
    const len = Math.floor(sr * 0.11);
    const out = new Float32Array(len);
    const p = 0.9 + rng() * 0.2;
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      out[i] =
        (Math.sin(2 * Math.PI * 620 * p * t) * 0.5 +
          Math.sin(2 * Math.PI * 1420 * p * t) * 0.4 +
          (rng() * 2 - 1) * 0.25) *
        Math.exp(-t * 45);
    }
    normalizeBuffer(out, 0.74);
    return out;
  });

  register('explosion', 3, () => synthExplosion(sr, rng, false));
  register('explosion_distant', 2, () => synthExplosion(sr, rng, true));
  register('ear_ring', 1, () => synthEarRing(sr));

  register('player_hurt', 3, () => {
    const len = Math.floor(sr * 0.22);
    const out = new Float32Array(len);
    const p = 0.92 + rng() * 0.14;
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const thud = Math.sin(2 * Math.PI * (115 * p * Math.exp(-t * 14)) * t) * Math.exp(-t * 18);
      const rasp = (rng() * 2 - 1) * Math.exp(-t * 22) * 0.42;
      out[i] = Math.tanh((thud * 0.9 + rasp) * 1.4);
    }
    applyBiquad(out, sr, 'lowpass', 1400, 0.8);
    normalizeBuffer(out, 0.84);
    return out;
  });

  register('enemy_hit', 3, () => synthImpact(sr, rng, 'body'));

  register('actor_death', 2, () => {
    const len = Math.floor(sr * 0.34);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const drop = Math.sin(2 * Math.PI * (92 * Math.exp(-t * 9)) * t) * Math.exp(-t * 11);
      const cloth = (rng() * 2 - 1) * Math.exp(-t * 12) * 0.38;
      out[i] = drop * 0.8 + cloth;
    }
    applyBiquad(out, sr, 'lowpass', 1200, 0.75);
    normalizeBuffer(out, 0.8);
    return out;
  });

  // 3. Footsteps & Movement
  register('footstep_grass', 6, () => synthFootstep(sr, rng, 'grass'));
  register('footstep_sand', 6, () => synthFootstep(sr, rng, 'sand'));
  register('footstep_dirt', 6, () => synthFootstep(sr, rng, 'dirt'));
  register('footstep_wood', 6, () => synthFootstep(sr, rng, 'wood'));
  register('footstep_water', 6, () => synthFootstep(sr, rng, 'water'));

  register('land_thud', 3, () => {
    const len = Math.floor(sr * 0.25);
    const out = new Float32Array(len);
    const p = 0.93 + rng() * 0.14;
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const boom = Math.sin(2 * Math.PI * (98 * p * Math.exp(-t * 18)) * t) * Math.exp(-t * 18);
      const gear = (rng() * 2 - 1) * Math.exp(-t * 20) * 0.5;
      out[i] = boom * 0.9 + gear;
    }
    applyBiquad(out, sr, 'lowpass', 1100, 0.75);
    normalizeBuffer(out, 0.85);
    return out;
  });

  register('parachute_open', 2, () => {
    const len = Math.floor(sr * 0.48);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const snap = t < 0.09 ? Math.sin(2 * Math.PI * 165 * Math.exp(-t * 25) * t) * Math.exp(-t * 28) * 0.65 : 0;
      const billow = (rng() * 2 - 1) * Math.sin(Math.min(1, t / 0.14) * Math.PI * 0.5) * Math.exp(-t * 5.2);
      out[i] = snap + billow;
    }
    applyBiquad(out, sr, 'lowpass', 1800, 0.65);
    normalizeBuffer(out, 0.82);
    return out;
  });

  register('freefall_wind_loop', 1, () => synthWindLoop(sr));
  register('plane_engine_loop', 1, () => synthPlaneLoop(sr));

  // 4. Loot & UI
  register('pickup_common', 1, () => synthChime(sr, [587.33], 0.05, 0.24));
  register('pickup_uncommon', 1, () => synthChime(sr, [523.25, 659.25], 0.055, 0.3));
  register('pickup_rare', 1, () => synthChime(sr, [523.25, 659.25, 783.99], 0.052, 0.36));
  register('pickup_epic', 1, () => synthChime(sr, [587.33, 739.99, 880, 1174.66], 0.048, 0.44));

  register('pickup_ammo', 2, () => {
    const len = Math.floor(sr * 0.14);
    const out = new Float32Array(len);
    const p = 0.96 + rng() * 0.08;
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const c1 = Math.sin(2 * Math.PI * 1580 * p * t) * Math.exp(-t * 52);
      const c2 = t > 0.032 ? Math.sin(2 * Math.PI * 2120 * p * (t - 0.032)) * Math.exp(-(t - 0.032) * 58) : 0;
      out[i] = c1 * 0.55 + c2 * 0.65;
    }
    normalizeBuffer(out, 0.72);
    return out;
  });

  register('medkit_loop', 1, () => synthMedkitLoop(sr));
  register('medkit_finish', 1, () => synthChime(sr, [523.25, 783.99, 1046.5], 0.06, 0.42));

  register('ui_tap', 1, () => {
    const len = Math.floor(sr * 0.045);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      out[i] = Math.sin(2 * Math.PI * (920 * Math.exp(-t * 45)) * t) * Math.exp(-t * 110);
    }
    normalizeBuffer(out, 0.62);
    return out;
  });

  register('ui_toggle_on', 1, () => synthChime(sr, [540, 810], 0.035, 0.14, 'sine'));
  register('ui_toggle_off', 1, () => synthChime(sr, [760, 480], 0.035, 0.14, 'sine'));
  register('ui_menu_open', 1, () => synthChime(sr, [440, 660], 0.045, 0.22, 'triangle'));
  register('ui_menu_close', 1, () => synthChime(sr, [600, 390], 0.04, 0.2, 'triangle'));

  register('kill_confirm', 1, () => {
    const len = Math.floor(sr * 0.26);
    const out = new Float32Array(len);
    const chime = synthChime(sr, [784, 1174.66], 0.055, 0.26, 'triangle');
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const punch = Math.sin(2 * Math.PI * 135 * Math.exp(-t * 22) * t) * Math.exp(-t * 28) * 0.55;
      out[i] = chime[i] * 0.75 + punch;
    }
    normalizeBuffer(out, 0.82);
    return out;
  });

  register('countdown_tick', 1, () => {
    const len = Math.floor(sr * 0.075);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      out[i] =
        (Math.sin(2 * Math.PI * 1320 * t) * 0.7 + Math.sin(2 * Math.PI * 2640 * t) * 0.25) *
        Math.exp(-t * 72);
    }
    normalizeBuffer(out, 0.68);
    return out;
  });

  // 5. Zone & Match
  register('zone_warning', 1, () => {
    const len = Math.floor(sr * 0.85);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const pulse = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.5 * t);
      const freq = 420 + 220 * pulse;
      const env = Math.min(1, t / 0.04) * Math.exp(-t * 1.4);
      out[i] =
        (Math.sin(2 * Math.PI * freq * t) * 0.6 + Math.sin(2 * Math.PI * freq * 1.5 * t) * 0.25) *
        env;
    }
    applyBiquad(out, sr, 'bandpass', 720, 0.8);
    normalizeBuffer(out, 0.76);
    return out;
  });

  register('zone_rumble_loop', 1, () => synthZoneRumbleLoop(sr));

  register('zone_damage_tick', 2, () => {
    const len = Math.floor(sr * 0.14);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      const buzz = Math.sin(2 * Math.PI * 185 * t) * 0.45 + (rng() * 2 - 1) * 0.55;
      out[i] = buzz * Math.exp(-t * 24);
    }
    applyBiquad(out, sr, 'bandpass', 950, 0.9);
    normalizeBuffer(out, 0.7);
    return out;
  });

  register('heartbeat', 1, () => {
    const len = Math.floor(sr * 0.42);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / sr;
      // lub
      const lub = Math.sin(2 * Math.PI * (58 * Math.exp(-t * 12)) * t) * Math.exp(-t * 22);
      // dub (~0.17s later)
      const t2 = t - 0.17;
      const dub =
        t2 >= 0
          ? Math.sin(2 * Math.PI * (48 * Math.exp(-t2 * 14)) * t2) * Math.exp(-t2 * 26) * 0.76
          : 0;
      out[i] = lub + dub;
    }
    applyBiquad(out, sr, 'lowpass', 180, 0.85);
    normalizeBuffer(out, 0.86);
    return out;
  });

  register('match_victory', 1, () =>
    synthChime(sr, [523.25, 659.25, 783.99, 1046.5], 0.11, 0.95, 'brass')
  );

  register('match_eliminated', 1, () =>
    synthChime(sr, [392.0, 311.13, 261.63], 0.16, 0.9, 'brass')
  );

  // Reserved stubs for future phases
  register('player_jump', 2, () => synthFootstep(sr, rng, 'dirt'));
  register('player_crouch', 2, () => synthFootstep(sr, rng, 'grass'));

  return bank;
}
