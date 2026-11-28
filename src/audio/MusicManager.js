import { GAME_EVENTS } from '../core/EventBus.js';
import { clamp } from '../utils/math.js';

export const MUSIC_TRACK_IDS = Object.freeze([
  'menu',
  'plane',
  'calm',
  'combat',
  'final_zone',
  'victory',
  'defeat',
]);

export const MUSIC_CROSSFADE_SEC = 1.5;
export const COMBAT_DECAY_SEC = 8.0;

/**
 * Deterministic PRNG for procedural step-sequencer synthesis.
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
 * Converts a MIDI note number into Hz.
 * @param {number} midi
 * @returns {number}
 */
function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Step sequencer definitions for all 7 game states.
 * Each track specifies tempo (BPM), 16-step patterns per bar, bass notes, pad chords,
 * arpeggio notes, and light/combat percussion grids.
 */
export const SEQUENCER_TRACKS = Object.freeze({
  menu: {
    id: 'menu',
    bpm: 84,
    bars: 4,
    seed: 101,
    loop: true,
    padChords: [
      [57, 60, 64, 67], // Am7
      [53, 57, 60, 64], // Fmaj7
      [60, 64, 67, 71], // Cmaj7
      [55, 59, 62, 67], // G6
    ],
    bassSteps: [
      45, 0, 0, 0, 0, 0, 45, 0, 0, 0, 48, 0, 0, 0, 43, 0,
      41, 0, 0, 0, 0, 0, 41, 0, 0, 0, 45, 0, 0, 0, 43, 0,
      48, 0, 0, 0, 0, 0, 48, 0, 0, 0, 52, 0, 0, 0, 47, 0,
      43, 0, 0, 0, 0, 0, 43, 0, 0, 0, 47, 0, 43, 0, 45, 0,
    ],
    arpSteps: [
      69, 0, 72, 0, 76, 0, 72, 0, 69, 0, 72, 0, 79, 0, 76, 0,
      65, 0, 69, 0, 72, 0, 69, 0, 65, 0, 69, 0, 76, 0, 72, 0,
      72, 0, 76, 0, 79, 0, 76, 0, 72, 0, 76, 0, 83, 0, 79, 0,
      67, 0, 71, 0, 74, 0, 71, 0, 67, 0, 74, 0, 72, 0, 71, 0,
    ],
    kickSteps: [1, 0, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 0, 0, 0],
    snareSteps: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.35, 0, 0, 0],
    hatSteps: [0, 0, 0.35, 0, 0, 0, 0.3, 0, 0, 0, 0.35, 0, 0, 0, 0.28, 0],
    combatExtraPerc: false,
    brightness: 0.42,
    gainScale: 0.78,
  },

  plane: {
    id: 'plane',
    bpm: 108,
    bars: 4,
    seed: 202,
    loop: true,
    padChords: [
      [52, 59, 64, 67], // Em(add9)
      [52, 59, 64, 67],
      [50, 57, 62, 65], // Dm7
      [54, 59, 64, 69], // Bsus4 / tension
    ],
    bassSteps: [
      40, 0, 40, 0, 40, 0, 40, 0, 40, 0, 40, 0, 43, 0, 40, 0,
      40, 0, 40, 0, 40, 0, 40, 0, 40, 0, 40, 0, 45, 0, 43, 0,
      38, 0, 38, 0, 38, 0, 38, 0, 38, 0, 41, 0, 43, 0, 38, 0,
      42, 0, 42, 0, 45, 0, 42, 0, 47, 0, 47, 0, 50, 0, 47, 0,
    ],
    arpSteps: [
      64, 0, 67, 0, 71, 0, 67, 0, 64, 0, 71, 0, 76, 0, 71, 0,
      64, 0, 67, 0, 71, 0, 74, 0, 71, 0, 67, 0, 76, 0, 71, 0,
      62, 0, 65, 0, 69, 0, 65, 0, 62, 0, 69, 0, 74, 0, 69, 0,
      66, 0, 71, 0, 74, 0, 71, 0, 69, 0, 74, 0, 78, 0, 76, 0,
    ],
    kickSteps: [1, 0, 0, 0, 0.85, 0, 0, 0, 1, 0, 0, 0, 0.85, 0, 0.5, 0],
    snareSteps: [0, 0, 0, 0, 0.55, 0, 0, 0, 0, 0, 0, 0, 0.65, 0, 0, 0.3],
    hatSteps: [0.5, 0.25, 0.55, 0.25, 0.5, 0.25, 0.6, 0.3, 0.5, 0.25, 0.55, 0.25, 0.5, 0.35, 0.65, 0.35],
    combatExtraPerc: false,
    brightness: 0.58,
    gainScale: 0.82,
  },

  calm: {
    id: 'calm',
    bpm: 96,
    bars: 4,
    seed: 303,
    loop: true,
    padChords: [
      [50, 57, 62, 65], // Dm7
      [55, 58, 62, 67], // Gm7
      [53, 57, 60, 64], // Fmaj7
      [57, 60, 64, 69], // Am
    ],
    bassSteps: [
      38, 0, 0, 0, 0, 0, 38, 0, 0, 0, 45, 0, 0, 0, 41, 0,
      43, 0, 0, 0, 0, 0, 43, 0, 0, 0, 46, 0, 0, 0, 43, 0,
      41, 0, 0, 0, 0, 0, 41, 0, 0, 0, 45, 0, 0, 0, 48, 0,
      45, 0, 0, 0, 0, 0, 45, 0, 0, 0, 43, 0, 40, 0, 38, 0,
    ],
    arpSteps: [
      62, 0, 0, 69, 0, 0, 65, 0, 69, 0, 0, 65, 0, 0, 62, 0,
      67, 0, 0, 70, 0, 0, 67, 0, 74, 0, 0, 70, 0, 0, 67, 0,
      65, 0, 0, 69, 0, 0, 72, 0, 69, 0, 0, 65, 0, 0, 64, 0,
      69, 0, 0, 72, 0, 0, 69, 0, 64, 0, 0, 67, 0, 0, 65, 0,
    ],
    kickSteps: [0.8, 0, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 0, 0.45, 0],
    snareSteps: [0, 0, 0, 0, 0.45, 0, 0, 0, 0, 0, 0, 0, 0.48, 0, 0, 0],
    hatSteps: [0.35, 0, 0.25, 0, 0.38, 0, 0.25, 0, 0.35, 0, 0.25, 0, 0.38, 0, 0.3, 0.2],
    combatExtraPerc: true,
    brightness: 0.46,
    gainScale: 0.72,
  },

  combat: {
    id: 'combat',
    bpm: 126,
    bars: 4,
    seed: 404,
    loop: true,
    padChords: [
      [50, 57, 62, 65], // Dm
      [58, 62, 65, 69], // Bbmaj7
      [55, 58, 62, 67], // Gm7
      [57, 61, 64, 69], // A7
    ],
    bassSteps: [
      38, 38, 0, 38, 38, 0, 50, 0, 38, 38, 0, 38, 41, 0, 45, 0,
      46, 46, 0, 46, 46, 0, 58, 0, 46, 46, 0, 46, 45, 0, 43, 0,
      43, 43, 0, 43, 43, 0, 55, 0, 43, 43, 0, 43, 45, 0, 46, 0,
      45, 45, 0, 45, 45, 0, 57, 0, 45, 49, 0, 52, 57, 0, 52, 49,
    ],
    arpSteps: [
      62, 69, 65, 69, 74, 69, 65, 69, 62, 69, 65, 74, 72, 69, 65, 69,
      65, 70, 74, 70, 77, 70, 74, 70, 65, 70, 74, 77, 74, 70, 69, 65,
      67, 70, 74, 70, 79, 74, 70, 74, 67, 70, 74, 79, 77, 74, 70, 67,
      69, 73, 76, 73, 81, 76, 73, 76, 69, 73, 76, 81, 79, 76, 73, 69,
    ],
    kickSteps: [1, 0, 0, 0.55, 0.9, 0, 0.5, 0, 1, 0, 0.45, 0, 0.95, 0, 0.6, 0.4],
    snareSteps: [0, 0, 0, 0, 0.88, 0, 0, 0.25, 0, 0, 0, 0, 0.92, 0, 0.3, 0],
    hatSteps: [0.65, 0.35, 0.72, 0.35, 0.65, 0.38, 0.75, 0.42, 0.65, 0.35, 0.72, 0.35, 0.65, 0.45, 0.8, 0.5],
    combatExtraPerc: true,
    brightness: 0.74,
    gainScale: 0.84,
  },

  final_zone: {
    id: 'final_zone',
    bpm: 136,
    bars: 4,
    seed: 505,
    loop: true,
    padChords: [
      [52, 55, 59, 64], // Em
      [53, 57, 60, 64], // Fmaj7/E tension
      [54, 59, 62, 66], // Bm/F#
      [59, 63, 66, 71], // B7
    ],
    bassSteps: [
      40, 40, 52, 40, 40, 40, 52, 40, 40, 40, 52, 40, 43, 43, 47, 43,
      41, 41, 53, 41, 41, 41, 53, 41, 41, 41, 53, 41, 45, 45, 48, 45,
      42, 42, 54, 42, 42, 42, 54, 42, 42, 42, 54, 42, 47, 47, 50, 47,
      47, 47, 59, 47, 47, 47, 59, 47, 47, 51, 54, 59, 54, 51, 47, 45,
    ],
    arpSteps: [
      64, 71, 76, 71, 79, 76, 71, 64, 64, 71, 76, 79, 83, 79, 76, 71,
      65, 72, 77, 72, 81, 77, 72, 65, 65, 72, 77, 81, 84, 81, 77, 72,
      66, 71, 74, 78, 83, 78, 74, 71, 66, 71, 74, 78, 83, 78, 74, 71,
      71, 75, 78, 83, 87, 83, 78, 75, 71, 75, 78, 83, 86, 83, 78, 75,
    ],
    kickSteps: [1, 0, 0.5, 0, 1, 0, 0.55, 0, 1, 0, 0.55, 0, 1, 0.4, 0.65, 0.45],
    snareSteps: [0, 0, 0, 0, 0.95, 0, 0, 0.35, 0, 0, 0, 0.3, 0.95, 0, 0.4, 0.25],
    hatSteps: [0.7, 0.4, 0.8, 0.4, 0.7, 0.45, 0.85, 0.5, 0.7, 0.4, 0.8, 0.45, 0.75, 0.5, 0.9, 0.55],
    combatExtraPerc: true,
    brightness: 0.84,
    gainScale: 0.86,
  },

  victory: {
    id: 'victory',
    bpm: 112,
    bars: 4,
    seed: 606,
    loop: true,
    padChords: [
      [60, 64, 67, 71], // Cmaj7
      [55, 59, 62, 67], // G
      [57, 60, 64, 69], // Am7
      [53, 57, 60, 64], // Fmaj7
    ],
    bassSteps: [
      48, 0, 0, 48, 0, 0, 48, 0, 52, 0, 0, 55, 0, 0, 52, 0,
      43, 0, 0, 43, 0, 0, 43, 0, 47, 0, 0, 50, 0, 0, 47, 0,
      45, 0, 0, 45, 0, 0, 45, 0, 48, 0, 0, 52, 0, 0, 48, 0,
      41, 0, 0, 41, 0, 0, 43, 0, 45, 0, 0, 47, 0, 0, 43, 0,
    ],
    arpSteps: [
      72, 0, 76, 79, 84, 0, 79, 76, 72, 0, 79, 83, 84, 0, 83, 79,
      67, 0, 71, 74, 79, 0, 74, 71, 67, 0, 74, 79, 83, 0, 79, 74,
      69, 0, 72, 76, 81, 0, 76, 72, 69, 0, 76, 81, 84, 0, 81, 76,
      65, 0, 69, 72, 77, 0, 72, 69, 67, 0, 71, 74, 79, 0, 74, 71,
    ],
    kickSteps: [0.9, 0, 0, 0, 0.75, 0, 0, 0, 0.9, 0, 0.45, 0, 0.75, 0, 0.4, 0],
    snareSteps: [0, 0, 0, 0, 0.72, 0, 0, 0, 0, 0, 0, 0, 0.78, 0, 0.28, 0],
    hatSteps: [0.45, 0, 0.55, 0.25, 0.45, 0, 0.6, 0.25, 0.45, 0, 0.55, 0.25, 0.45, 0.3, 0.65, 0.35],
    combatExtraPerc: false,
    brightness: 0.72,
    gainScale: 0.84,
  },

  defeat: {
    id: 'defeat',
    bpm: 76,
    bars: 4,
    seed: 707,
    loop: true,
    padChords: [
      [50, 53, 57, 60], // Dm7
      [46, 50, 53, 57], // Bbmaj7
      [48, 51, 55, 58], // Cm7
      [45, 48, 52, 57], // Am7
    ],
    bassSteps: [
      38, 0, 0, 0, 0, 0, 0, 0, 38, 0, 0, 0, 0, 0, 41, 0,
      34, 0, 0, 0, 0, 0, 0, 0, 34, 0, 0, 0, 0, 0, 38, 0,
      36, 0, 0, 0, 0, 0, 0, 0, 36, 0, 0, 0, 0, 0, 39, 0,
      33, 0, 0, 0, 0, 0, 0, 0, 33, 0, 0, 0, 36, 0, 40, 0,
    ],
    arpSteps: [
      69, 0, 0, 0, 65, 0, 0, 0, 62, 0, 0, 0, 64, 0, 0, 0,
      65, 0, 0, 0, 62, 0, 0, 0, 58, 0, 0, 0, 62, 0, 0, 0,
      67, 0, 0, 0, 63, 0, 0, 0, 60, 0, 0, 0, 62, 0, 0, 0,
      64, 0, 0, 0, 60, 0, 0, 0, 57, 0, 0, 0, 0, 0, 0, 0,
    ],
    kickSteps: [0.65, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    snareSteps: [0, 0, 0, 0, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, 0, 0, 0],
    hatSteps: [0, 0, 0, 0, 0.2, 0, 0, 0, 0, 0, 0, 0, 0.2, 0, 0, 0],
    combatExtraPerc: false,
    brightness: 0.34,
    gainScale: 0.72,
  },
});

/**
 * Synthesizes one seamless looping track pair (base stem + beat-synced combat percussion layer)
 * directly from the step sequencer specification.
 *
 * @param {(ch: number, len: number, sr: number) => AudioBuffer} createBuffer
 * @param {number} sampleRate
 * @param {typeof SEQUENCER_TRACKS[keyof typeof SEQUENCER_TRACKS]} track
 * @returns {{ baseBuffer: AudioBuffer, combatBuffer: AudioBuffer | null }}
 */
export function renderSequencerTrack(createBuffer, sampleRate, track) {
  const rng = createRng(track.seed);
  const stepsPerBar = 16;
  const totalSteps = track.bars * stepsPerBar;
  const stepSec = 60 / track.bpm / 4;
  const totalSec = totalSteps * stepSec;
  const length = Math.max(1024, Math.floor(totalSec * sampleRate));

  const baseBuffer = createBuffer(2, length, sampleRate);
  const bL = baseBuffer.getChannelData(0);
  const bR = baseBuffer.getChannelData(1);

  let combatBuffer = null;
  let cL = null;
  let cR = null;
  if (track.combatExtraPerc) {
    combatBuffer = createBuffer(2, length, sampleRate);
    cL = combatBuffer.getChannelData(0);
    cR = combatBuffer.getChannelData(1);
  }

  // 1. Warm stereo detuned pad chords across the bar progression
  const barSec = stepsPerBar * stepSec;
  const barSamples = Math.floor(barSec * sampleRate);
  for (let bar = 0; bar < track.bars; bar += 1) {
    const chord = track.padChords[bar % track.padChords.length];
    const startIdx = bar * barSamples;
    const endIdx = bar === track.bars - 1 ? length : Math.min(length, (bar + 1) * barSamples);
    const segLen = endIdx - startIdx;
    let lpL = 0;
    let lpR = 0;
    const cutoffAlpha = 0.04 + track.brightness * 0.08;

    for (let i = 0; i < segLen; i += 1) {
      const u = i / segLen;
      const t = (startIdx + i) / sampleRate;
      const env = Math.sin(Math.PI * clamp(u, 0, 1)) * 0.65 + 0.35;
      let sumL = 0;
      let sumR = 0;
      for (let n = 0; n < chord.length; n += 1) {
        const f = midiToFreq(chord[n]);
        const p1 = 2 * Math.PI * f * t;
        const p2 = 2 * Math.PI * f * 1.0035 * t;
        // Soft saw/triangle hybrid pad
        const waveL = Math.sin(p1) * 0.6 + (2 / Math.PI) * Math.asin(Math.sin(p1)) * 0.4;
        const waveR = Math.sin(p2) * 0.6 + (2 / Math.PI) * Math.asin(Math.sin(p2)) * 0.4;
        sumL += waveL;
        sumR += waveR;
      }
      lpL += (sumL - lpL) * cutoffAlpha;
      lpR += (sumR - lpR) * cutoffAlpha;
      const idx = startIdx + i;
      bL[idx] += lpL * env * 0.085;
      bR[idx] += lpR * env * 0.085;
    }
  }

  // Helper to stamp a procedural drum or synth voice with loop wraparound (click-free seam)
  const addWrap = (bufL, bufR, startSample, durSamples, fn) => {
    for (let i = 0; i < durSamples; i += 1) {
      const idx = (startSample + i) % length;
      const t = i / sampleRate;
      const val = fn(t, i / durSamples);
      bufL[idx] += val[0];
      bufR[idx] += val[1];
    }
  };

  // 2. Step through 16th notes for bass, arpeggio, kick, snare, hats, and extra combat layer
  const bassDur = Math.floor(Math.min(0.32, stepSec * 1.8) * sampleRate);
  const arpDur = Math.floor(Math.min(0.26, stepSec * 1.65) * sampleRate);
  const kickDur = Math.floor(0.22 * sampleRate);
  const snareDur = Math.floor(0.16 * sampleRate);
  const hatDur = Math.floor(0.065 * sampleRate);

  for (let step = 0; step < totalSteps; step += 1) {
    const stepSample = Math.floor((step * length) / totalSteps);
    const patStep = step % 16;

    // Bass step
    const bassMidi = track.bassSteps[step % track.bassSteps.length];
    if (bassMidi > 0) {
      const freq = midiToFreq(bassMidi);
      const decay = 7.5 + track.brightness * 3.5;
      addWrap(bL, bR, stepSample, bassDur, (t) => {
        const attack = t < 0.008 ? t / 0.008 : 1;
        const env = attack * Math.exp(-t * decay);
        const sub = Math.sin(2 * Math.PI * freq * t);
        const harm = Math.sin(4 * Math.PI * freq * t) * 0.26 + Math.sin(6 * Math.PI * freq * t) * 0.1;
        const s = (sub + harm * (0.4 + track.brightness * 0.6)) * env * 0.34;
        return [s, s];
      });
    }

    // Melodic / arpeggio step
    const arpMidi = track.arpSteps[step % track.arpSteps.length];
    if (arpMidi > 0) {
      const freq = midiToFreq(arpMidi);
      const pan = step % 2 === 0 ? -0.24 : 0.24;
      const gainL = 0.5 - pan * 0.45;
      const gainR = 0.5 + pan * 0.45;
      addWrap(bL, bR, stepSample, arpDur, (t) => {
        const attack = t < 0.006 ? t / 0.006 : 1;
        const env = attack * Math.exp(-t * 11);
        const tri = (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * freq * t));
        const bell = Math.sin(2 * Math.PI * freq * t) * 0.65 + tri * 0.35;
        const s = bell * env * 0.18;
        return [s * gainL, s * gainR];
      });
    }

    // Light percussion: kick
    const kickVel = track.kickSteps[patStep] || 0;
    if (kickVel > 0) {
      addWrap(bL, bR, stepSample, kickDur, (t) => {
        const pitch = 46 + 96 * Math.exp(-t * 36);
        const env = (t < 0.003 ? t / 0.003 : 1) * Math.exp(-t * 16);
        const s = Math.sin(2 * Math.PI * pitch * t) * env * 0.34 * kickVel;
        return [s, s];
      });
    }

    // Light percussion: snare / rim
    const snareVel = track.snareSteps[patStep] || 0;
    if (snareVel > 0) {
      addWrap(bL, bR, stepSample, snareDur, (t) => {
        const env = (t < 0.002 ? t / 0.002 : 1) * Math.exp(-t * 22);
        const tone = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t * 32) * 0.45;
        const noise = (rng() * 2 - 1) * 0.55;
        const s = (tone + noise) * env * 0.24 * snareVel;
        return [s * 0.94, s * 1.04];
      });
    }

    // Light percussion: closed hi-hat
    const hatVel = track.hatSteps[patStep] || 0;
    if (hatVel > 0) {
      addWrap(bL, bR, stepSample, hatDur, (t) => {
        const env = (t < 0.0015 ? t / 0.0015 : 1) * Math.exp(-t * 58);
        const n = (rng() * 2 - 1) * Math.sin(2 * Math.PI * 6400 * t + rng() * 0.4);
        const s = n * env * 0.14 * hatVel;
        return [s * 1.08, s * 0.92];
      });
    }

    // Synchronized Combat Percussion & Pulse Layer (when combat is triggered!)
    if (cL && cR) {
      // Driving 8th-note kick punch + 16th hi-hats + offbeat snare/tom accents + synth pulse
      if (patStep % 4 === 0 || patStep === 6 || patStep === 14) {
        const vel = patStep % 4 === 0 ? 1.0 : 0.72;
        addWrap(cL, cR, stepSample, kickDur, (t) => {
          const pitch = 50 + 115 * Math.exp(-t * 42);
          const env = (t < 0.002 ? t / 0.002 : 1) * Math.exp(-t * 18);
          const s = Math.sin(2 * Math.PI * pitch * t) * env * 0.34 * vel;
          return [s, s];
        });
      }

      if (patStep === 4 || patStep === 12 || patStep === 15) {
        const vel = patStep === 15 ? 0.45 : 0.95;
        addWrap(cL, cR, stepSample, snareDur, (t) => {
          const env = (t < 0.002 ? t / 0.002 : 1) * Math.exp(-t * 20);
          const tone = Math.sin(2 * Math.PI * 210 * t) * Math.exp(-t * 28) * 0.5;
          const noise = (rng() * 2 - 1) * 0.65;
          const s = (tone + noise) * env * 0.25 * vel;
          return [s * 0.92, s * 1.08];
        });
      }

      const fastHatVel = patStep % 2 === 0 ? 0.72 : 0.45;
      addWrap(cL, cR, stepSample, hatDur, (t) => {
        const env = (t < 0.001 ? t / 0.001 : 1) * Math.exp(-t * 62);
        const n = (rng() * 2 - 1) * Math.sin(2 * Math.PI * 7200 * t + rng() * 0.5);
        const s = n * env * 0.13 * fastHatVel;
        return [s * 1.12, s * 0.88];
      });

      if (patStep % 2 === 1 && arpMidi > 0) {
        const freq = midiToFreq(arpMidi + 12);
        addWrap(cL, cR, stepSample, Math.floor(0.11 * sampleRate), (t) => {
          const env = (t < 0.003 ? t / 0.003 : 1) * Math.exp(-t * 22);
          const s = Math.sin(2 * Math.PI * freq * t) * env * 0.1;
          return [s * 0.7, s * 1.1];
        });
      }
    }
  }

  // Peak-limit safely into [-0.85, 0.85]
  const limitBuf = (L, R, scale) => {
    let peak = 0.001;
    for (let i = 0; i < L.length; i += 1) {
      const a = Math.abs(L[i]);
      const b = Math.abs(R[i]);
      if (a > peak) peak = a;
      if (b > peak) peak = b;
    }
    const mult = Math.min(scale, 0.85 / peak);
    for (let i = 0; i < L.length; i += 1) {
      L[i] *= mult;
      R[i] *= mult;
    }
  };

  limitBuf(bL, bR, track.gainScale);
  if (cL && cR) {
    limitBuf(cL, cR, 0.82);
  }

  return { baseBuffer, combatBuffer };
}

/**
 * Procedural Music Manager with:
 * - Step-sequenced tracks for menu, plane, calm, combat, final_zone, victory, defeat
 * - Smooth 1.5s cross-fades between tracks using gain ramps (no clicks/pops)
 * - 8-second EventBus combat layer trigger & decay
 * - Optional public/audio/music_<id>.ogg|.mp3 file override support
 * - Reusable track bus GainNodes with clean node cleanup
 */
export class MusicManager {
  /**
   * @param {import('../core/EventBus.js').EventBus} eventBus
   */
  constructor(eventBus) {
    this.eventBus = eventBus;
    /** @type {AudioContext | null} */
    this.ctx = null;
    /** @type {GainNode | null} */
    this.outputBus = null;

    this.initialized = false;
    this.disposed = false;
    this.currentTrackId = /** @type {string | null} */ (null);
    this.combatTimer = 0;
    this.combatLayerActive = false;
    this.matchOutcome = /** @type {'victory' | 'defeat' | null} */ (null);
    this._playerX = 0;
    this._playerZ = 0;
    this._activeSlotIndex = 0;

    /** @type {Map<string, { baseBuffer: AudioBuffer, combatBuffer: AudioBuffer | null }>} */
    this.tracks = new Map();
    /** @type {Map<string, AudioBuffer>} */
    this.overrideBuffers = new Map();
    this._prewarmTimer = 0;

    /** @type {Array<{ slotGain: GainNode, combatGain: GainNode, baseSrc: AudioBufferSourceNode | null, combatSrc: AudioBufferSourceNode | null, fadeStopTime: number }>} */
    this.slots = [];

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
      if (p.isPlayer) {
        this.triggerCombat();
      } else {
        const dx = (p.x ?? 0) - this._playerX;
        const dz = (p.z ?? 0) - this._playerZ;
        if (dx * dx + dz * dz <= 34 * 34) {
          this.triggerCombat();
        }
      }
    });

    on(GAME_EVENTS.COMBAT_WHIZZ, () => {
      this.triggerCombat();
    });

    on(GAME_EVENTS.COMBAT_HURT, () => {
      this.triggerCombat();
    });

    on(GAME_EVENTS.COMBAT_HIT_MARKER, () => {
      this.triggerCombat();
    });

    on(GAME_EVENTS.GRENADE_THROW, (p) => {
      if (p?.isPlayer) {
        this.triggerCombat();
      }
    });

    on(GAME_EVENTS.GRENADE_EXPLODE, (p) => {
      if (!p) return;
      const dx = (p.x ?? 0) - this._playerX;
      const dz = (p.z ?? 0) - this._playerZ;
      if (dx * dx + dz * dz <= 38 * 38) {
        this.triggerCombat();
      }
    });

    on(GAME_EVENTS.MATCH_VICTORY, () => {
      this.matchOutcome = 'victory';
      this.combatTimer = 0;
      if (this.initialized) {
        this.setTrack('victory');
      }
    });

    on(GAME_EVENTS.MATCH_ELIMINATED, () => {
      this.matchOutcome = 'defeat';
      this.combatTimer = 0;
      if (this.initialized) {
        this.setTrack('defeat');
      }
    });
  }

  /**
   * Initializes track buffers & reusable dual cross-fade buses.
   * Must be called after AudioContext is created from user interaction.
   * @param {AudioContext} ctx
   * @param {GainNode} musicBus
   */
  init(ctx, musicBus) {
    if (this.disposed || this.initialized) return;
    this.ctx = ctx;
    this.outputBus = musicBus;

    // Render only the starting track now. Rendering all 7 procedural tracks here froze the
    // main thread for seconds on phones at the first tap; the rest are rendered lazily
    // (on demand in setTrack) and pre-warmed one at a time while the lobby is idle.
    this._ensureTrack(this.currentTrackId || 'menu');

    // Dual reusable cross-fade track buses (zero per-frame GainNode allocations)
    for (let i = 0; i < 2; i += 1) {
      const slotGain = ctx.createGain();
      slotGain.gain.setValueAtTime(0, ctx.currentTime);
      slotGain.connect(musicBus);

      const combatGain = ctx.createGain();
      combatGain.gain.setValueAtTime(0, ctx.currentTime);
      combatGain.connect(slotGain);

      this.slots.push({
        slotGain,
        combatGain,
        baseSrc: null,
        combatSrc: null,
        fadeStopTime: 0,
      });
    }

    this.initialized = true;
    const initialTrack = this.currentTrackId || 'menu';
    this.currentTrackId = null;
    this.setTrack(initialTrack, true);
    this._schedulePrewarm();
  }

  /**
   * Renders (once) and caches a procedural music track, applying any file overrides.
   * @param {string} id
   * @returns {{ baseBuffer: AudioBuffer, combatBuffer: AudioBuffer | null } | null}
   */
  _ensureTrack(id) {
    const cached = this.tracks.get(id);
    if (cached) return cached;
    const def = SEQUENCER_TRACKS[id];
    if (!def || !this.ctx || this.disposed) return null;
    const ctx = this.ctx;
    const rendered = renderSequencerTrack(
      (ch, len, sr) => ctx.createBuffer(ch, len, sr),
      ctx.sampleRate,
      def
    );
    const override = this.overrideBuffers.get(`music_${id}`);
    if (override) {
      rendered.baseBuffer = override;
    }
    const combatOverride = this.overrideBuffers.get('music_combat_layer');
    if (combatOverride && rendered.combatBuffer) {
      rendered.combatBuffer = combatOverride;
    }
    this.tracks.set(id, rendered);
    return rendered;
  }

  /**
   * Pre-renders the remaining tracks one at a time with gaps in between so no single
   * frame has to absorb the whole synthesis cost.
   */
  _schedulePrewarm() {
    const order = ['plane', 'calm', 'combat', 'final_zone', 'victory', 'defeat', 'menu'];
    const queue = order.filter((id) => !this.tracks.has(id));
    const step = () => {
      this._prewarmTimer = 0;
      if (this.disposed || !this.ctx) return;
      const id = queue.shift();
      if (!id) return;
      this._ensureTrack(id);
      if (queue.length > 0) {
        this._prewarmTimer = window.setTimeout(step, 1500);
      }
    };
    window.clearTimeout(this._prewarmTimer);
    this._prewarmTimer = window.setTimeout(step, 3000);
  }

  /**
   * Applies an optional decoded override buffer from public/audio/music_<id>.ogg|.mp3.
   * @param {string} overrideKey
   * @param {AudioBuffer} buffer
   */
  setOverrideBuffer(overrideKey, buffer) {
    if (!overrideKey || !buffer) return;
    this.overrideBuffers.set(overrideKey, buffer);
    if (!this.initialized) return;

    if (overrideKey === 'music_combat_layer') {
      for (const [, entry] of this.tracks) {
        if (entry.combatBuffer) {
          entry.combatBuffer = buffer;
        }
      }
      return;
    }

    const trackId = overrideKey.replace(/^music_/, '');
    const entry = this.tracks.get(trackId);
    if (entry) {
      entry.baseBuffer = buffer;
      if (this.currentTrackId === trackId) {
        const cur = this.currentTrackId;
        this.currentTrackId = null;
        this.setTrack(cur);
      }
    }
  }

  /**
   * Marks combat active for the next 8 seconds (triggered via EventBus).
   */
  triggerCombat() {
    this.combatTimer = COMBAT_DECAY_SEC;
  }

  /**
   * Resets match-specific combat/outcome state cleanly on return to menu or new match start.
   */
  resetMatchState() {
    this.combatTimer = 0;
    this.combatLayerActive = false;
    this.matchOutcome = null;
  }

  _stopSlotSources(slot) {
    slot.fadeStopTime = 0;
    if (slot.baseSrc) {
      try {
        slot.baseSrc.stop();
        slot.baseSrc.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      slot.baseSrc = null;
    }
    if (slot.combatSrc) {
      try {
        slot.combatSrc.stop();
        slot.combatSrc.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      slot.combatSrc = null;
    }
  }

  /**
   * Cross-fades smoothly to the requested track over 1.5s using linear gain ramps (no clicks).
   * @param {string} trackId
   * @param {boolean} [immediate=false]
   */
  setTrack(trackId, immediate = false) {
    if (this.disposed || !MUSIC_TRACK_IDS.includes(trackId)) return;
    if (this.currentTrackId === trackId && this.initialized) return;
    this.currentTrackId = trackId;

    if (!this.initialized || !this.ctx || this.slots.length < 2) return;

    const entry = this._ensureTrack(trackId);
    if (!entry) return;

    const now = this.ctx.currentTime;
    const prevIdx = this._activeSlotIndex;
    const nextIdx = prevIdx === 0 ? 1 : 0;
    this._activeSlotIndex = nextIdx;

    const prevSlot = this.slots[prevIdx];
    const nextSlot = this.slots[nextIdx];

    // Fade out previous slot cleanly without clicks
    if (prevSlot.baseSrc || prevSlot.combatSrc) {
      const prevParam = prevSlot.slotGain.gain;
      if (typeof prevParam.cancelScheduledValues === 'function') {
        prevParam.cancelScheduledValues(now);
      }
      prevParam.setValueAtTime(prevParam.value ?? 1, now);
      if (immediate) {
        prevParam.setValueAtTime(0, now);
        this._stopSlotSources(prevSlot);
      } else {
        prevParam.linearRampToValueAtTime(0, now + MUSIC_CROSSFADE_SEC);
        prevSlot.fadeStopTime = now + MUSIC_CROSSFADE_SEC + 0.08;
      }
    }

    // Prepare incoming slot
    this._stopSlotSources(nextSlot);

    const spec = SEQUENCER_TRACKS[trackId];
    const baseSrc = this.ctx.createBufferSource();
    baseSrc.buffer = entry.baseBuffer;
    baseSrc.loop = Boolean(spec.loop);
    baseSrc.connect(nextSlot.slotGain);
    nextSlot.baseSrc = baseSrc;

    let combatSrc = null;
    if (entry.combatBuffer) {
      combatSrc = this.ctx.createBufferSource();
      combatSrc.buffer = entry.combatBuffer;
      combatSrc.loop = true;
      combatSrc.connect(nextSlot.combatGain);
      nextSlot.combatSrc = combatSrc;
    }

    const combatTarget = this.combatLayerActive && entry.combatBuffer ? 1 : 0;
    const cParam = nextSlot.combatGain.gain;
    if (typeof cParam.cancelScheduledValues === 'function') {
      cParam.cancelScheduledValues(now);
    }
    cParam.setValueAtTime(combatTarget, now);

    const nextParam = nextSlot.slotGain.gain;
    if (typeof nextParam.cancelScheduledValues === 'function') {
      nextParam.cancelScheduledValues(now);
    }
    if (immediate) {
      nextParam.setValueAtTime(1, now);
    } else {
      nextParam.setValueAtTime(0, now);
      nextParam.linearRampToValueAtTime(1, now + MUSIC_CROSSFADE_SEC);
    }

    baseSrc.start(now);
    if (combatSrc) {
      combatSrc.start(now);
    }
  }

  /**
   * Smoothly fades the extra combat percussion layer in/out over 1.5s.
   * @param {boolean} active
   */
  _setCombatLayerActive(active) {
    if (this.combatLayerActive === active) return;
    this.combatLayerActive = active;
    if (!this.initialized || !this.ctx || this.slots.length === 0) return;

    const now = this.ctx.currentTime;
    const activeSlot = this.slots[this._activeSlotIndex];
    const param = activeSlot.combatGain.gain;
    if (typeof param.cancelScheduledValues === 'function') {
      param.cancelScheduledValues(now);
    }
    param.setValueAtTime(param.value ?? (active ? 0 : 1), now);
    param.linearRampToValueAtTime(active ? 1 : 0, now + MUSIC_CROSSFADE_SEC);
  }

  /**
   * Advances combat decay timer & selects appropriate procedural music track + layer.
   * Zero per-frame allocations.
   *
   * @param {{ inMenu?: boolean, dropState?: string, zone?: any, isFinalZone?: boolean, isDead?: boolean, playerX?: number, playerZ?: number }} state
   * @param {number} dt
   */
  update(state, dt) {
    if (this.disposed) return;

    // Cleanly stop any cross-faded outgoing track once its WebAudio ramp completes
    if (this.initialized && this.ctx) {
      const now = this.ctx.currentTime;
      for (let i = 0; i < this.slots.length; i += 1) {
        const s = this.slots[i];
        if (s.fadeStopTime > 0 && now >= s.fadeStopTime) {
          this._stopSlotSources(s);
        }
      }
    }

    if (typeof state?.playerX === 'number') this._playerX = state.playerX;
    if (typeof state?.playerZ === 'number') this._playerZ = state.playerZ;

    if (state?.inMenu) {
      this.resetMatchState();
      this._setCombatLayerActive(false);
      this.setTrack('menu');
      return;
    }

    if (this.matchOutcome === 'victory') {
      this._setCombatLayerActive(false);
      this.setTrack('victory');
      return;
    }

    if (this.matchOutcome === 'defeat' || state?.isDead) {
      this._setCombatLayerActive(false);
      this.setTrack('defeat');
      return;
    }

    if (this.combatTimer > 0 && dt > 0) {
      this.combatTimer = Math.max(0, this.combatTimer - dt);
    }
    const inCombat = this.combatTimer > 0;
    const dropState = state?.dropState || 'in_plane';

    if (dropState === 'in_plane' || dropState === 'freefall' || dropState === 'parachute') {
      this._setCombatLayerActive(false);
      this.setTrack('plane');
      return;
    }

    const zone = state?.zone;
    const isFinalZone = Boolean(
      state?.isFinalZone ||
        (zone && zone.isActive && (zone.isFinal || (zone.stageNumber || 0) >= 5))
    );

    if (isFinalZone) {
      this.setTrack('final_zone');
      this._setCombatLayerActive(inCombat);
      return;
    }

    this._setCombatLayerActive(inCombat);
    this.setTrack(inCombat ? 'combat' : 'calm');
  }

  dispose() {
    this.disposed = true;
    for (let i = 0; i < this._unsubs.length; i += 1) {
      this._unsubs[i]();
    }
    this._unsubs = [];

    for (let i = 0; i < this.slots.length; i += 1) {
      this._stopSlotSources(this.slots[i]);
      try {
        this.slots[i].combatGain.disconnect();
        this.slots[i].slotGain.disconnect();
      } catch {
        // Ignore
      }
    }
    this.slots = [];
    window.clearTimeout(this._prewarmTimer);
    this._prewarmTimer = 0;
    this.tracks.clear();
    this.overrideBuffers.clear();
    this.ctx = null;
    this.outputBus = null;
  }
}
