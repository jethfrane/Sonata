// @ts-check
// Web Worker for client-side chord, key, and BPM detection from mono PCM audio.

const NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

// Krumhansl-Schmuckler key profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

// Chord templates (12-bin pitch class weights)
const QUALITIES = [
  { suffix: "", intervals: [0, 4, 7] },
  { suffix: "m", intervals: [0, 3, 7] },
  { suffix: "7", intervals: [0, 4, 7, 10] },
  { suffix: "maj7", intervals: [0, 4, 7, 11] },
  { suffix: "m7", intervals: [0, 3, 7, 10] },
  { suffix: "sus4", intervals: [0, 5, 7] },
  { suffix: "dim", intervals: [0, 3, 6] }
];

const TEMPLATES = [];
for (let root = 0; root < 12; root++) {
  for (const q of QUALITIES) {
    const vec = new Float32Array(12);
    for (const iv of q.intervals) vec[(root + iv) % 12] = 1;
    const norm = Math.hypot(...vec) || 1;
    for (let i = 0; i < 12; i++) vec[i] /= norm;
    TEMPLATES.push({ name: `${NOTES[root]}${q.suffix}`, root, vec });
  }
}

/**
 * Goertzel magnitude squared at frequency f over windowed frame.
 * @param {Float32Array} pcm
 * @param {number} start
 * @param {number} len
 * @param {number} freq
 * @param {number} sr
 */
function goertzel(pcm, start, len, freq, sr) {
  const omega = (2 * Math.PI * freq) / sr;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0, s1 = 0, s2 = 0;
  for (let i = 0; i < len; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (len - 1)));
    s0 = pcm[start + i] * w + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
}

/**
 * Compute 12-bin chromagrams per hopSec.
 * @param {Float32Array} pcm
 * @param {number} sr
 * @param {number} hopSec
 */
function computeChroma(pcm, sr, hopSec = 0.25) {
  const hop = Math.floor(sr * hopSec);
  const win = Math.min(pcm.length, Math.floor(sr * 0.5));
  const frames = [];
  const energies = [];
  // Precompute MIDI 36 (C2) to 83 (B5) frequencies
  const bins = [];
  for (let midi = 36; midi <= 83; midi++) {
    bins.push({ pc: midi % 12, freq: 440 * Math.pow(2, (midi - 69) / 12) });
  }
  const total = Math.max(1, Math.floor((pcm.length - win) / hop));
  for (let f = 0; f < total; f++) {
    if (f % 40 === 0) {
      self.postMessage({ type: "progress", pct: 35 + Math.round((f / total) * 45), label: "Analyzing harmony…" });
    }
    const start = f * hop;
    const chroma = new Float32Array(12);
    let e = 0;
    for (let i = 0; i < win; i++) e += pcm[start + i] * pcm[start + i];
    energies.push(Math.sqrt(e / win));
    for (const b of bins) chroma[b.pc] += Math.sqrt(goertzel(pcm, start, win, b.freq, sr));
    const norm = Math.hypot(...chroma) || 1;
    for (let i = 0; i < 12; i++) chroma[i] /= norm;
    frames.push(chroma);
  }
  return { frames, energies, hopSec };
}

/** @param {Float32Array[]} frames */
function detectKeyFromChroma(frames) {
  const avg = new Float32Array(12);
  for (const c of frames) for (let i = 0; i < 12; i++) avg[i] += c[i];
  let bestKey = "C:major";
  let bestScore = -Infinity;
  for (let root = 0; root < 12; root++) {
    let maj = 0, min = 0;
    for (let i = 0; i < 12; i++) {
      const v = avg[(root + i) % 12];
      maj += v * MAJOR_PROFILE[i];
      min += v * MINOR_PROFILE[i];
    }
    if (maj > bestScore) { bestScore = maj; bestKey = `${NOTES[root]}:major`; }
    if (min > bestScore) { bestScore = min; bestKey = `${NOTES[root]}:minor`; }
  }
  return bestKey;
}

/**
 * Estimate BPM from frame RMS energy onset autocorrelation.
 * @param {number[]} energies
 * @param {number} hopSec
 */
function estimateBpm(energies, hopSec) {
  if (energies.length < 16) return 120;
  const diff = energies.map((e, i) => (i === 0 ? 0 : Math.max(0, e - energies[i - 1])));
  let bestBpm = 120;
  let bestCorr = -Infinity;
  for (let bpm = 65; bpm <= 175; bpm += 2) {
    const lag = Math.max(1, Math.round((60 / bpm) / hopSec));
    let corr = 0;
    for (let i = 0; i < diff.length - lag; i++) corr += diff[i] * diff[i + lag];
    if (corr > bestCorr) { bestCorr = corr; bestBpm = bpm; }
  }
  return bestBpm;
}

/**
 * Viterbi-smoothed chord sequence over frames.
 * @param {Float32Array[]} frames
 * @param {number} hopSec
 * @param {number} bpm
 */
function decodeChords(frames, hopSec, bpm) {
  if (!frames.length) return [];
  const N = TEMPLATES.length;
  const stayPenalty = 0.0;
  const switchPenalty = 0.22;
  let prev = new Float32Array(N);
  const back = [];

  for (let t = 0; t < frames.length; t++) {
    const c = frames[t];
    const curr = new Float32Array(N);
    const bp = new Int16Array(N);
    for (let j = 0; j < N; j++) {
      let emit = 0;
      const tv = TEMPLATES[j].vec;
      for (let k = 0; k < 12; k++) emit += c[k] * tv[k];
      if (t === 0) {
        curr[j] = emit;
        bp[j] = j;
      } else {
        let bestP = -Infinity;
        let bestI = 0;
        for (let i = 0; i < N; i++) {
          const score = prev[i] - (i === j ? stayPenalty : switchPenalty);
          if (score > bestP) { bestP = score; bestI = i; }
        }
        curr[j] = bestP + emit;
        bp[j] = bestI;
      }
    }
    prev = curr;
    back.push(bp);
  }

  let bestLast = 0;
  for (let j = 1; j < N; j++) if (prev[j] > prev[bestLast]) bestLast = j;
  const path = new Array(frames.length);
  path[frames.length - 1] = bestLast;
  for (let t = frames.length - 1; t > 0; t--) path[t - 1] = back[t][path[t]];

  const beatsPerSec = bpm / 60;
  const events = [];
  let curIdx = path[0];
  let startFrame = 0;
  for (let t = 1; t <= path.length; t++) {
    if (t === path.length || path[t] !== curIdx) {
      const durSec = (t - startFrame) * hopSec;
      if (durSec >= 0.5) {
        events.push({
          chord: TEMPLATES[curIdx].name,
          time: startFrame * hopSec,
          beats: Math.max(1, Math.min(4, Math.round(durSec * beatsPerSec)))
        });
      }
      if (t < path.length) { curIdx = path[t]; startFrame = t; }
    }
  }
  return events;
}

self.onmessage = (e) => {
  try {
    const { pcm, sampleRate } = e.data;
    const { frames, energies, hopSec } = computeChroma(pcm, sampleRate, 0.25);
    self.postMessage({ type: "progress", pct: 85, label: "Formatting Sonata chart…" });
    const keyName = detectKeyFromChroma(frames);
    const bpm = estimateBpm(energies, hopSec);
    const events = decodeChords(frames, hopSec, bpm);
    self.postMessage({ type: "done", events, keyName, bpm });
  } catch (err) {
    self.postMessage({ type: "error", error: err instanceof Error ? err.message : "analysis-failed" });
  }
};
