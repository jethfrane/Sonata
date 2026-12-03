// @ts-check
// Pure-JS Chordino-grade NNLS Chroma Music Information Retrieval (MIR) engine:
// 1. 4096-pt Radix-2 STFT (hop 512 = 46.4ms @ 11025Hz) -> 180-bin Log-Frequency Spectrum (3 bins/semitone, A1..G#6)
// 2. Global tuning estimation -> 60 tuned semitone bins (MIDI 33..92)
// 3. 7-frame temporal median filter (strips drums/snare/hi-hat & vocal consonants) + ±9-semitone wideband whitening
// 4. 60-note Harmonic NNLS deconvolution (absorbs 2nd..6th overtones back into fundamentals)
// 5. Register-windowed [BassChroma (A1..G3) | HarmChroma (G2..D5)] + Ellis DP beat tracker + 4/4 bar phase
// 6. Zero-mean Pearson Key detection + Joint [Bass|Harmony] Viterbi with strict 7th/slash gates + clean Sonata sections

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const MAJOR_KEY_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MINOR_KEY_ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
const FLAT_MAJOR_PCS = new Set([5, 10, 3, 8, 1, 6]);
const FLAT_MINOR_PCS = new Set([2, 7, 0, 5, 10, 3]);

/** @param {number[]} raw */
function normProfile(raw) {
  const mean = raw.reduce((s, v) => s + v, 0) / raw.length;
  const centered = raw.map((v) => v - mean);
  const norm = Math.hypot(...centered) || 1;
  return new Float32Array(centered.map((v) => v / norm));
}
const MAJOR_PROFILE = normProfile([6.48, 2.15, 3.52, 2.20, 4.55, 4.18, 2.40, 5.35, 2.28, 3.72, 2.25, 3.05]);
const MINOR_PROFILE = normProfile([6.42, 2.55, 3.55, 5.48, 2.50, 3.60, 2.48, 4.90, 4.05, 2.65, 3.45, 3.10]);

const FFT_SIZE = 4096;
const HOP_SIZE = 512;
const NUM_SEMI = 60; // MIDI 33 (A1) .. 92 (G#6)
const MIDI_MIN = 33;
const SUB_BINS = 3; // 3 bins/semitone = 180 log-freq bins

// Precompute FFT bit-reversal, twiddles, and Hann window
const BIT_REV = new Uint16Array(FFT_SIZE);
{
  const bits = 12;
  for (let i = 0; i < FFT_SIZE; i++) {
    let x = i, r = 0;
    for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; }
    BIT_REV[i] = r;
  }
}
const HANN = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));

const COS_TABLE = new Float32Array(FFT_SIZE / 2);
const SIN_TABLE = new Float32Array(FFT_SIZE / 2);
for (let i = 0; i < FFT_SIZE / 2; i++) {
  const ang = (-2 * Math.PI * i) / FFT_SIZE;
  COS_TABLE[i] = Math.cos(ang);
  SIN_TABLE[i] = Math.sin(ang);
}

// Precompute 60x60 Harmonic Dictionary D (notes MIDI 33..92) for NNLS deconvolution
const HARM_OFFSETS = [0, 12, 19, 24, 28, 31];
const HARM_WEIGHTS = [1.0, 0.72, 0.50, 0.35, 0.22, 0.14];
/** @type {Float32Array[]} */
const DICT_COLS = [];
const DICT_NORM2 = new Float32Array(NUM_SEMI);
for (let m = 0; m < NUM_SEMI; m++) {
  const col = new Float32Array(NUM_SEMI);
  let n2 = 0;
  for (let h = 0; h < HARM_OFFSETS.length; h++) {
    const idx = m + HARM_OFFSETS[h];
    if (idx < NUM_SEMI) {
      col[idx] = HARM_WEIGHTS[h];
      n2 += HARM_WEIGHTS[h] * HARM_WEIGHTS[h];
    }
  }
  DICT_COLS.push(col);
  DICT_NORM2[m] = n2 || 1;
}

/**
 * In-place radix-2 Cooley-Tukey FFT (N = 4096).
 * @param {Float32Array} re
 * @param {Float32Array} im
 */
function fft4096(re, im) {
  for (let i = 0; i < FFT_SIZE; i++) {
    const j = BIT_REV[i];
    if (j > i) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const step = FFT_SIZE / size;
    for (let i = 0; i < FFT_SIZE; i += size) {
      for (let j = 0, t = 0; j < half; j++, t += step) {
        const k = i + j + half;
        const wr = COS_TABLE[t], wi = SIN_TABLE[t];
        const tr = wr * re[k] - wi * im[k];
        const ti = wr * im[k] + wi * re[k];
        re[k] = re[i + j] - tr;
        im[k] = im[i + j] - ti;
        re[i + j] += tr;
        im[i + j] += ti;
      }
    }
  }
}

/**
 * Build sparse Constant-Q raised-cosine mapping from FFT bins to 180 log-frequency bins.
 * @param {number} sr
 */
function buildLogFreqMap(sr) {
  const numLog = NUM_SEMI * SUB_BINS;
  const maxFftBin = FFT_SIZE / 2 - 1;
  /** @type {Array<{ kStart: number, kEnd: number, weights: Float32Array }>} */
  const map = [];
  for (let b = 0; b < numLog; b++) {
    const midi = MIDI_MIN + (b - 1) / SUB_BINS;
    const fCenter = 440 * Math.pow(2, (midi - 69) / 12);
    const fLo = 440 * Math.pow(2, (midi - 0.65 - 69) / 12);
    const fHi = 440 * Math.pow(2, (midi + 0.65 - 69) / 12);
    const kStart = Math.max(1, Math.floor((fLo * FFT_SIZE) / sr));
    const kEnd = Math.min(maxFftBin, Math.ceil((fHi * FFT_SIZE) / sr));
    const weights = new Float32Array(Math.max(1, kEnd - kStart + 1));
    let wSum = 0;
    for (let k = kStart; k <= kEnd; k++) {
      const f = (k * sr) / FFT_SIZE;
      const dist = Math.abs(12 * Math.log2(f / fCenter));
      const w = dist < 0.65 ? 0.5 * (1 + Math.cos((Math.PI * dist) / 0.65)) : 0;
      weights[k - kStart] = w;
      wSum += w;
    }
    if (wSum > 0) for (let i = 0; i < weights.length; i++) weights[i] /= wSum;
    map.push({ kStart, kEnd, weights });
  }
  return map;
}

/**
 * Fast 25-iteration Non-Negative Least Squares (NNLS) coordinate descent:
 * solves min_{x >= 0} ||D*x - y||_2^2 + lambda * ||x||_1
 * @param {Float32Array} y 60-bin whitened semitone spectrum
 */
function solveNoteActivations(y) {
  const x = new Float32Array(NUM_SEMI);
  const r = new Float32Array(y); // residual r = y - D*x
  const lambda = 0.04;
  for (let iter = 0; iter < 25; iter++) {
    for (let m = 0; m < NUM_SEMI; m++) {
      const col = DICT_COLS[m];
      let dot = 0;
      for (let h = 0; h < HARM_OFFSETS.length; h++) {
        const idx = m + HARM_OFFSETS[h];
        if (idx < NUM_SEMI) dot += col[idx] * r[idx];
      }
      const oldX = x[m];
      const newX = Math.max(0, oldX + (dot - lambda) / DICT_NORM2[m]);
      const diff = newX - oldX;
      if (diff !== 0) {
        x[m] = newX;
        for (let h = 0; h < HARM_OFFSETS.length; h++) {
          const idx = m + HARM_OFFSETS[h];
          if (idx < NUM_SEMI) r[idx] -= col[idx] * diff;
        }
      }
    }
  }
  return x;
}

/**
 * Extract 60-semitone NNLS note activations, spectral flux, and RMS per frame.
 * @param {Float32Array} pcm
 * @param {number} sr
 * @param {(pct: number, label: string) => void} [onProgress]
 */
function extractFeatures(pcm, sr, onProgress) {
  const hopSec = HOP_SIZE / sr;
  const totalFrames = pcm.length <= FFT_SIZE ? 1 : 1 + Math.floor((pcm.length - FFT_SIZE) / HOP_SIZE);
  const logMap = buildLogFreqMap(sr);
  const numLog = logMap.length;

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const mag = new Float32Array(FFT_SIZE / 2);
  const prevLogMag = new Float32Array(FFT_SIZE / 2);
  const flux = new Float32Array(totalFrames);
  const rms = new Float32Array(totalFrames);

  /** @type {Float32Array[]} */
  const rawLogFrames = new Array(totalFrames);
  let sub0 = 0, sub1 = 0, sub2 = 0;

  for (let f = 0; f < totalFrames; f++) {
    if (onProgress && f % 64 === 0) {
      onProgress(35 + Math.round((f / totalFrames) * 35), "Analyzing harmony & bass…");
    }
    const start = f * HOP_SIZE;
    let energySum = 0;
    const avail = Math.min(FFT_SIZE, pcm.length - start);
    for (let i = 0; i < avail; i++) {
      const s = pcm[start + i];
      energySum += s * s;
      re[i] = s * HANN[i];
      im[i] = 0;
    }
    for (let i = avail; i < FFT_SIZE; i++) { re[i] = 0; im[i] = 0; }
    rms[f] = Math.sqrt(energySum / Math.max(1, avail));

    fft4096(re, im);

    let frameFlux = 0;
    const fluxHi = Math.min(FFT_SIZE / 2 - 1, Math.ceil((2400 * FFT_SIZE) / sr));
    for (let k = 2; k <= fluxHi; k++) {
      const m = Math.hypot(re[k], im[k]);
      mag[k] = m;
      const lm = Math.log1p(10 * m);
      if (f > 0 && lm > prevLogMag[k]) frameFlux += lm - prevLogMag[k];
      prevLogMag[k] = lm;
    }
    flux[f] = frameFlux;

    const logSpec = new Float32Array(numLog);
    for (let b = 0; b < numLog; b++) {
      const { kStart, kEnd, weights } = logMap[b];
      let v = 0;
      for (let k = kStart; k <= kEnd; k++) v += mag[k] * weights[k - kStart];
      logSpec[b] = v;
      const sub = b % SUB_BINS;
      if (sub === 0) sub0 += v;
      else if (sub === 1) sub1 += v;
      else sub2 += v;
    }
    rawLogFrames[f] = logSpec;
  }

  // Global tuning estimation from 3 sub-bins per semitone
  const tuneCos = sub1 - 0.5 * (sub0 + sub2);
  const tuneSin = 0.8660254 * (sub2 - sub0);
  const tuningShift = (tuneCos !== 0 || tuneSin !== 0)
    ? Math.max(-0.45, Math.min(0.45, Math.atan2(tuneSin, tuneCos) / (2 * Math.PI)))
    : 0;
  const centerSub = 1 + tuningShift * SUB_BINS;

  // Map 180 log bins -> 60 tuned semitones
  /** @type {Float32Array[]} */
  const semiFrames = new Array(totalFrames);
  for (let f = 0; f < totalFrames; f++) {
    const ls = rawLogFrames[f];
    const semi = new Float32Array(NUM_SEMI);
    for (let m = 0; m < NUM_SEMI; m++) {
      const pos = Math.max(0, Math.min(numLog - 1.001, m * SUB_BINS + centerSub));
      const lo = Math.floor(pos);
      const frac = pos - lo;
      semi[m] = ls[lo] * (1 - frac) + ls[lo + 1] * frac;
    }
    semiFrames[f] = semi;
  }

  // 7-frame (~325ms) temporal median filter per semitone bin to strip drum/snare/hi-hat transients
  /** @type {Float32Array[]} */
  const harmSemi = new Array(totalFrames);
  const winBuf = new Float32Array(7);
  for (let f = 0; f < totalFrames; f++) {
    const out = new Float32Array(NUM_SEMI);
    const fLo = Math.max(0, f - 3);
    const fHi = Math.min(totalFrames - 1, f + 3);
    const len = fHi - fLo + 1;
    for (let m = 0; m < NUM_SEMI; m++) {
      for (let i = 0; i < len; i++) winBuf[i] = semiFrames[fLo + i][m];
      const sub = winBuf.subarray(0, len).sort();
      out[m] = sub[len >> 1];
    }
    harmSemi[f] = out;
  }

  // Wideband spectral whitening (±9 semitones = 1.5 octaves) + NNLS deconvolution
  /** @type {Float32Array[]} */
  const harmFrames = new Array(totalFrames);
  /** @type {Float32Array[]} */
  const bassFrames = new Array(totalFrames);
  const whitened = new Float32Array(NUM_SEMI);

  for (let f = 0; f < totalFrames; f++) {
    const s = harmSemi[f];
    for (let m = 0; m < NUM_SEMI; m++) {
      let sum = 0, cnt = 0;
      const lo = Math.max(0, m - 9);
      const hi = Math.min(NUM_SEMI - 1, m + 9);
      for (let j = lo; j <= hi; j++) { sum += s[j]; cnt++; }
      const floor = (sum / cnt) * 0.92;
      whitened[m] = s[m] > floor ? s[m] - floor : 0;
    }
    const maxW = Math.max(1e-9, ...whitened);
    for (let m = 0; m < NUM_SEMI; m++) whitened[m] /= maxW;

    const act = solveNoteActivations(whitened);

    const bass = new Float32Array(12);
    const harm = new Float32Array(12);
    for (let m = 0; m < NUM_SEMI; m++) {
      const midi = MIDI_MIN + m;
      const pc = ((midi % 12) + 12) % 12;
      const v = act[m];
      if (v <= 0) continue;
      // Bass register: A1 (33) .. G3 (55)
      if (midi <= 55) {
        const bw = midi <= 48 ? 1.0 : Math.cos(((midi - 48) / 8) * (Math.PI / 2));
        bass[pc] += v * Math.max(0, bw);
      }
      // Chord/harmony register: G2 (43) .. D5 (74) — suppresses high lead vocal melody (> 392 Hz)
      if (midi >= 43 && midi <= 74) {
        const hw = midi <= 64 ? 1.0 : 0.25 + 0.75 * Math.cos(((midi - 64) / 11) * (Math.PI / 2));
        harm[pc] += v * Math.max(0, hw);
      }
    }

    const hNorm = Math.hypot(...harm) || 1;
    const bNorm = Math.hypot(...bass) || 1;
    for (let pc = 0; pc < 12; pc++) {
      harm[pc] /= hNorm;
      bass[pc] /= bNorm;
    }
    harmFrames[f] = harm;
    bassFrames[f] = bass;
  }

  return { harmFrames, bassFrames, flux, rms, hopSec };
}

/**
 * Estimate tempo (BPM) with harmonic comb reinforcement & perceptual tempo prior,
 * then extract beat frame indices via Ellis DP + 4/4 bar downbeat phase.
 * @param {Float32Array} flux
 * @param {Float32Array} rms
 * @param {Float32Array[]} harmFrames
 * @param {Float32Array[]} bassFrames
 * @param {number} hopSec
 */
function trackBeatsAndBars(flux, rms, harmFrames, bassFrames, hopSec) {
  const n = flux.length;
  if (n < 16) return { bpm: 120, beatFrames: [0], barPhase: 0 };

  const onset = new Float32Array(n);
  let maxOnset = 1e-9;
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let j = Math.max(0, i - 10); j <= Math.min(n - 1, i + 10); j++) { sum += flux[j]; cnt++; }
    const v = Math.max(0, flux[i] - sum / cnt);
    onset[i] = v;
    if (v > maxOnset) maxOnset = v;
  }
  for (let i = 0; i < n; i++) onset[i] /= maxOnset;

  const acAt = (/** @type {number} */ lag) => {
    const lo = Math.floor(lag);
    const frac = lag - lo;
    if (lo < 1 || lo + 1 >= n) return 0;
    let c0 = 0, c1 = 0;
    const lim = n - lo - 1;
    for (let i = 0; i < lim; i++) {
      c0 += onset[i] * onset[i + lo];
      c1 += onset[i] * onset[i + lo + 1];
    }
    return ((1 - frac) * c0 + frac * c1) / Math.max(1, lim);
  };

  let bestBpm = 120;
  let bestScore = -Infinity;
  for (let bpm = 64; bpm <= 168; bpm += 1) {
    const lag = 60 / bpm / hopSec;
    const comb = acAt(lag) + 0.45 * acAt(lag * 2) + 0.25 * acAt(lag * 0.5);
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 108) / 0.48, 2));
    const score = comb * prior;
    if (score > bestScore) { bestScore = score; bestBpm = bpm; }
  }

  let maxRms = 1e-9;
  for (let i = 0; i < n; i++) if (rms[i] > maxRms) maxRms = rms[i];
  let firstActive = 0;
  while (firstActive < n - 1 && rms[firstActive] < maxRms * 0.06) firstActive++;
  let lastActive = n - 1;
  while (lastActive > firstActive && rms[lastActive] < maxRms * 0.05) lastActive--;

  const period = 60 / bestBpm / hopSec;
  const minD = Math.max(3, Math.round(period * 0.65));
  const maxD = Math.max(minD + 1, Math.round(period * 1.45));
  const len = lastActive - firstActive + 1;

  if (len <= Math.ceil(period * 1.5)) {
    return { bpm: bestBpm, beatFrames: [firstActive], barPhase: 0 };
  }

  const dp = new Float32Array(len);
  const back = new Int32Array(len).fill(-1);
  const alpha = 1.6;

  for (let t = 0; t < len; t++) {
    const fIdx = firstActive + t;
    let hChange = 0;
    if (fIdx > 0) {
      let dot = 0;
      for (let k = 0; k < 12; k++) dot += harmFrames[fIdx][k] * harmFrames[fIdx - 1][k];
      hChange = Math.max(0, 1 - dot) * 0.35;
    }
    const local = onset[fIdx] + hChange;
    if (t < minD) { dp[t] = local; continue; }
    let bestPrev = -Infinity;
    let bestIdx = -1;
    const dHi = Math.min(t, maxD);
    for (let d = minD; d <= dHi; d++) {
      const pen = alpha * Math.pow(Math.log(d / period), 2);
      const cand = dp[t - d] - pen;
      if (cand > bestPrev) { bestPrev = cand; bestIdx = t - d; }
    }
    dp[t] = local + (bestIdx >= 0 ? bestPrev : 0);
    back[t] = bestIdx;
  }

  let endIdx = len - 1;
  const searchFrom = Math.max(0, len - Math.ceil(period * 1.5));
  for (let t = searchFrom; t < len; t++) if (dp[t] > dp[endIdx]) endIdx = t;

  /** @type {number[]} */
  const rev = [];
  let cur = endIdx;
  while (cur >= 0) { rev.push(firstActive + cur); cur = back[cur]; }
  rev.reverse();

  if (rev.length >= 2 && rev[0] - firstActive >= period * 0.85) {
    rev.unshift(Math.max(firstActive, Math.round(rev[0] - period)));
  }

  let barPhase = 0;
  if (rev.length >= 8) {
    const phaseScore = [0, 0, 0, 0];
    const phaseCnt = [0, 0, 0, 0];
    for (let b = 1; b < rev.length; b++) {
      const f0 = rev[b - 1], f1 = rev[b];
      let dot = 0, bassMax = 0;
      for (let k = 0; k < 12; k++) {
        dot += harmFrames[f1][k] * harmFrames[f0][k];
        if (bassFrames[f1][k] > bassMax) bassMax = bassFrames[f1][k];
      }
      const novelty = Math.max(0, 1 - dot) + bassMax * 0.25 + onset[f1] * 0.25;
      phaseScore[b % 4] += novelty;
      phaseCnt[b % 4]++;
    }
    let bestP = -Infinity;
    for (let p = 0; p < 4; p++) {
      const avg = phaseCnt[p] ? phaseScore[p] / phaseCnt[p] : 0;
      if (avg > bestP) { bestP = avg; barPhase = p; }
    }
  }

  return { bpm: bestBpm, beatFrames: rev, barPhase };
}

/**
 * Aggregate frame chromas & RMS over each beat span.
 * @param {number[]} beatFrames
 * @param {Float32Array[]} harmFrames
 * @param {Float32Array[]} bassFrames
 * @param {Float32Array} rms
 */
function aggregateBeats(beatFrames, harmFrames, bassFrames, rms) {
  const numBeats = beatFrames.length;
  /** @type {Float32Array[]} */
  const beatHarm = [];
  /** @type {Float32Array[]} */
  const beatBass = [];
  const beatRms = new Float32Array(numBeats);

  for (let b = 0; b < numBeats; b++) {
    const from = beatFrames[b];
    const to = b + 1 < numBeats
      ? Math.max(from + 1, beatFrames[b + 1])
      : Math.min(harmFrames.length, from + (b > 0 ? beatFrames[b] - beatFrames[b - 1] : 8));
    const h = new Float32Array(12);
    const bs = new Float32Array(12);
    let r = 0;
    const cnt = Math.max(1, to - from);
    for (let f = from; f < to && f < harmFrames.length; f++) {
      for (let k = 0; k < 12; k++) {
        h[k] += harmFrames[f][k];
        bs[k] += bassFrames[f][k];
      }
      r += rms[f];
    }
    const hN = Math.hypot(...h) || 1;
    const bN = Math.hypot(...bs) || 1;
    for (let k = 0; k < 12; k++) { h[k] /= hN; bs[k] /= bN; }
    beatHarm.push(h);
    beatBass.push(bs);
    beatRms[b] = r / cnt;
  }
  return { beatHarm, beatBass, beatRms };
}

/**
 * Detect song Key (tonic + mode + enharmonic spelling) using zero-mean Pearson correlation + edge-bass cadence.
 * @param {Float32Array[]} beatHarm
 * @param {Float32Array[]} beatBass
 * @param {Float32Array} beatRms
 */
function detectKey(beatHarm, beatBass, beatRms) {
  const profile = new Float32Array(12);
  const edgeBass = new Float32Array(12);
  const n = beatHarm.length;
  for (let b = 0; b < n; b++) {
    const cadence = (b < 4 || b >= n - 8) ? 1.35 : 1.0;
    const w = (0.3 + beatRms[b]) * cadence;
    for (let k = 0; k < 12; k++) {
      profile[k] += w * (0.58 * beatHarm[b][k] + 0.42 * beatBass[b][k]);
      if (b < 4) edgeBass[k] += beatBass[b][k] * 1.5;
      else if (b >= n - 4) edgeBass[k] += beatBass[b][k];
    }
  }
  const pMean = profile.reduce((s, v) => s + v, 0) / 12;
  const centered = new Float32Array(12);
  for (let k = 0; k < 12; k++) centered[k] = profile[k] - pMean;
  const pNorm = Math.hypot(...centered) || 1;
  for (let k = 0; k < 12; k++) centered[k] /= pNorm;
  const eNorm = Math.hypot(...edgeBass) || 1;
  for (let k = 0; k < 12; k++) edgeBass[k] /= eNorm;

  let bestTonic = 0;
  /** @type {"major"|"minor"} */
  let bestMode = "major";
  let bestScore = -Infinity;

  for (let root = 0; root < 12; root++) {
    let maj = 0, min = 0;
    for (let i = 0; i < 12; i++) {
      const v = centered[(root + i) % 12];
      maj += v * MAJOR_PROFILE[i];
      min += v * MINOR_PROFILE[i];
    }
    maj += edgeBass[root] * 0.28 + 0.02;
    min += edgeBass[root] * 0.28;
    if (maj > bestScore) { bestScore = maj; bestTonic = root; bestMode = "major"; }
    if (min > bestScore) { bestScore = min; bestTonic = root; bestMode = "minor"; }
  }

  const rootName = bestMode === "major" ? MAJOR_KEY_ROOTS[bestTonic] : MINOR_KEY_ROOTS[bestTonic];
  const useFlats = bestMode === "major" ? FLAT_MAJOR_PCS.has(bestTonic) : FLAT_MINOR_PCS.has(bestTonic);
  return {
    tonic: bestTonic,
    mode: bestMode,
    keyName: `${rootName}:${bestMode}`,
    noteNames: useFlats ? FLAT_NAMES : SHARP_NAMES
  };
}

/**
 * Build key-spelled chord dictionary with diatonic priors and parsimony penalties.
 * @param {{ tonic: number, mode: "major"|"minor", noteNames: string[] }} key
 */
function buildChordDictionary(key) {
  const { tonic, mode, noteNames } = key;
  const scaleSet = new Set((mode === "major" ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]).map((iv) => (tonic + iv) % 12));

  const specs = [
    { suffix: "", intervals: [0, 4, 7], bassIv: 0, extIv: -1, penalty: 0.0 },
    { suffix: "m", intervals: [0, 3, 7], bassIv: 0, extIv: -1, penalty: 0.0 },
    { suffix: "7", intervals: [0, 4, 7, 10], bassIv: 0, extIv: 10, penalty: 0.12 },
    { suffix: "maj7", intervals: [0, 4, 7, 11], bassIv: 0, extIv: 11, penalty: 0.13 },
    { suffix: "m7", intervals: [0, 3, 7, 10], bassIv: 0, extIv: 10, penalty: 0.11 },
    { suffix: "sus4", intervals: [0, 5, 7], bassIv: 0, extIv: 5, penalty: 0.12 },
    { suffix: "dim", intervals: [0, 3, 6], bassIv: 0, extIv: -1, penalty: 0.15 },
    { suffix: "/3", intervals: [0, 4, 7], bassIv: 4, extIv: -1, penalty: 0.10 }
  ];

  const dict = [];
  for (let root = 0; root < 12; root++) {
    for (const sp of specs) {
      const mask = new Uint8Array(12);
      const vec = new Float32Array(12);
      let inScaleCount = 0;
      for (const iv of sp.intervals) {
        const pc = (root + iv) % 12;
        mask[pc] = 1;
        vec[pc] = iv === 0 ? 1.15 : iv === 7 ? 0.90 : 1.0;
        if (scaleSet.has(pc)) inScaleCount++;
      }
      const norm = Math.hypot(...vec) || 1;
      for (let k = 0; k < 12; k++) vec[k] /= norm;

      const bassPc = (root + sp.bassIv) % 12;
      const extPc = sp.extIv >= 0 ? (root + sp.extIv) % 12 : -1;
      const name = sp.suffix === "/3"
        ? `${noteNames[root]}/${noteNames[bassPc]}`
        : `${noteNames[root]}${sp.suffix}`;

      const allInKey = inScaleCount === sp.intervals.length;
      const prior = allInKey ? 0.09 : inScaleCount >= sp.intervals.length - 1 ? 0.02 : 0.0;

      dict.push({ name, root, bassPc, extPc, isSlash: sp.suffix === "/3", mask, vec, penalty: sp.penalty, prior });
    }
  }
  return dict;
}

/**
 * Decode beat-synchronous chords using joint [Bass | Harmony] Viterbi with strict 7th/slash gates.
 * @param {Float32Array[]} beatHarm
 * @param {Float32Array[]} beatBass
 * @param {number} barPhase
 * @param {ReturnType<typeof buildChordDictionary>} dict
 */
function decodeBeatChords(beatHarm, beatBass, barPhase, dict) {
  const T = beatHarm.length;
  const N = dict.length;
  if (!T) return [];

  let prev = new Float32Array(N);
  /** @type {Int16Array[]} */
  const back = [];

  for (let b = 0; b < T; b++) {
    const h = beatHarm[b];
    const bs = beatBass[b];
    const curr = new Float32Array(N);
    const bp = new Int16Array(N);
    const beatInBar = ((b - barPhase) % 4 + 4) % 4;
    const switchPen = beatInBar === 0 ? 0.16 : beatInBar === 2 ? 0.34 : 0.62;

    for (let j = 0; j < N; j++) {
      const tpl = dict[j];
      let match = 0;
      let outside = 0;
      for (let k = 0; k < 12; k++) {
        match += h[k] * tpl.vec[k];
        if (!tpl.mask[k]) outside += h[k] * h[k];
      }

      // Strong bass-root anchoring prevents subset hallucinations (e.g. G vs Em7, C vs Am7)
      let bassScore = bs[tpl.bassPc] * 0.50;
      if (tpl.isSlash) {
        const validSlash = bs[tpl.bassPc] > bs[tpl.root] * 1.35 && bs[tpl.bassPc] > 0.55;
        bassScore = validSlash ? bs[tpl.bassPc] * 0.45 - bs[tpl.root] * 0.15 : -0.60;
      }

      // Gate 7th / sus4 extensions unless extension tone & root bass are genuinely strong
      let extPenalty = 0;
      if (tpl.extPc >= 0) {
        const triadAvg = (h[tpl.root] + h[(tpl.root + 7) % 12]) * 0.5;
        if (h[tpl.extPc] < triadAvg * 0.45 || bs[tpl.root] < 0.30) extPenalty = 0.25;
      }

      const emit = match - Math.sqrt(outside) * 0.24 + bassScore + tpl.prior - tpl.penalty - extPenalty;

      if (b === 0) {
        curr[j] = emit;
        bp[j] = j;
      } else {
        let bestP = -Infinity;
        let bestI = 0;
        for (let i = 0; i < N; i++) {
          const cand = prev[i] - (i === j ? 0 : switchPen);
          if (cand > bestP) { bestP = cand; bestI = i; }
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
  const indices = new Int16Array(T);
  indices[T - 1] = bestLast;
  for (let b = T - 1; b > 0; b--) indices[b - 1] = back[b][indices[b]];
  return Array.from(indices, (idx) => dict[idx].name);
}

/**
 * Group beat chords into clean 4/4 musical bars (`G` for full bar, `G - D` for half-bar split).
 * @param {string[]} beatChords
 * @param {Float32Array} beatRms
 * @param {number} barPhase
 */
function buildMusicalBars(beatChords, beatRms, barPhase) {
  if (!beatChords.length) return [];
  /** @type {Array<{ token: string, primary: string, rms: number }>} */
  const bars = [];
  const start = barPhase > 0 && beatChords.length >= 6 ? barPhase : 0;

  if (start >= 2) {
    bars.push({ token: beatChords[0], primary: beatChords[0], rms: beatRms[0] });
  }

  for (let b = start; b < beatChords.length; b += 4) {
    const slice = beatChords.slice(b, b + 4);
    if (slice.length < 2 && bars.length > 0) break;
    let rSum = 0;
    for (let i = b; i < Math.min(beatChords.length, b + 4); i++) rSum += beatRms[i];
    const barRms = rSum / slice.length;

    if (slice.length < 4) {
      bars.push({ token: slice[0], primary: slice[0], rms: barRms });
      continue;
    }

    const [c0, c1, c2, c3] = slice;
    if ((c0 === c1 && c1 === c2 && c2 === c3) || (c0 === c1 && c0 === c2)) {
      bars.push({ token: c0, primary: c0, rms: barRms });
    } else if (c1 === c2 && c2 === c3) {
      bars.push({ token: c1, primary: c1, rms: barRms });
    } else if (c0 === c1 && c2 === c3 && c0 !== c2) {
      bars.push({ token: `${c0} - ${c2}`, primary: c0, rms: barRms });
    } else {
      bars.push({ token: c0 === c2 ? c0 : `${c0} - ${c2}`, primary: c0, rms: barRms });
    }
  }
  return bars;
}

/**
 * Group bars into 4-bar lines and infer clean, timestamp-free Sonata sections
 * (`## Intro`, `## Verse 1`, `## Chorus`, `## Bridge`, `## Outro`).
 * @param {Array<{ token: string, primary: string, rms: number }>} bars
 * @returns {Array<{ section: string, lines: string[] }>}
 */
export function segmentBarsIntoSections(bars) {
  if (!bars.length) return [];

  /** @type {Array<{ text: string, primaries: string[], rms: number }>} */
  const lines = [];
  for (let i = 0; i < bars.length; i += 4) {
    const chunk = bars.slice(i, i + 4);
    const avgRms = chunk.reduce((s, b) => s + b.rms, 0) / chunk.length;
    lines.push({
      text: chunk.map((b) => b.token).join("   "),
      primaries: chunk.map((b) => b.primary),
      rms: avgRms
    });
  }

  if (lines.length === 1) return [{ section: "Intro", lines: [lines[0].text] }];
  if (lines.length === 2) return [{ section: "Verse 1", lines: [lines[0].text] }, { section: "Chorus", lines: [lines[1].text] }];

  const lineSim = (/** @type {string[]} */ a, /** @type {string[]} */ b) => {
    const len = Math.min(a.length, b.length);
    if (!len) return 0;
    let same = 0;
    for (let i = 0; i < len; i++) if (a[i] === b[i]) same++;
    return same / Math.max(a.length, b.length);
  };

  const clusterOf = new Int16Array(lines.length).fill(-1);
  /** @type {number[][]} */
  const clusters = [];
  for (let i = 0; i < lines.length; i++) {
    if (clusterOf[i] >= 0) continue;
    const cid = clusters.length;
    clusterOf[i] = cid;
    const members = [i];
    for (let j = i + 1; j < lines.length; j++) {
      if (clusterOf[j] < 0 && lineSim(lines[i].primaries, lines[j].primaries) >= 0.75) {
        clusterOf[j] = cid;
        members.push(j);
      }
    }
    clusters.push(members);
  }

  const medianRms = [...lines.map((l) => l.rms)].sort((a, b) => a - b)[Math.floor(lines.length / 2)] || 1e-6;

  /** @type {Array<{ startLine: number, lineIdxs: number[], sig: string, rms: number }>} */
  const blocks = [];
  let idx = 0;

  if (lines.length >= 4 && (lines[0].rms < medianRms * 0.88 || clusterOf[0] === clusterOf[1])) {
    blocks.push({ startLine: 0, lineIdxs: [0], sig: `intro:${clusterOf[0]}`, rms: lines[0].rms });
    idx = 1;
  }

  const endLimit = lines.length >= 5 && lines[lines.length - 1].primaries.length <= 4 && lines[lines.length - 1].rms < medianRms * 0.92
    ? lines.length - 1
    : lines.length;

  while (idx < endLimit) {
    if (idx + 1 < endLimit) {
      const sameHarmony = clusterOf[idx] === clusterOf[idx + 1];
      const energyJump = Math.abs(lines[idx + 1].rms - lines[idx].rms) / Math.max(1e-6, medianRms) > 0.32;
      if (sameHarmony || !energyJump) {
        blocks.push({
          startLine: idx,
          lineIdxs: [idx, idx + 1],
          sig: `${clusterOf[idx]}-${clusterOf[idx + 1]}`,
          rms: (lines[idx].rms + lines[idx + 1].rms) * 0.5
        });
        idx += 2;
        continue;
      }
    }
    blocks.push({ startLine: idx, lineIdxs: [idx], sig: `${clusterOf[idx]}`, rms: lines[idx].rms });
    idx += 1;
  }

  if (endLimit < lines.length) {
    blocks.push({ startLine: endLimit, lineIdxs: [endLimit], sig: `outro:${clusterOf[endLimit]}`, rms: lines[endLimit].rms });
  }

  const bodyBlocks = blocks.filter((b) => !b.sig.startsWith("intro:") && !b.sig.startsWith("outro:"));
  /** @type {Map<number, typeof bodyBlocks>} */
  const byLeadCluster = new Map();
  for (const b of bodyBlocks) {
    const lead = clusterOf[b.lineIdxs[0]];
    const arr = byLeadCluster.get(lead) || [];
    arr.push(b);
    byLeadCluster.set(lead, arr);
  }

  let chorusLead = -1;
  if (byLeadCluster.size === 1 && bodyBlocks.length >= 3) {
    chorusLead = -2;
  } else {
    let bestCScore = -Infinity;
    for (const [lead, arr] of byLeadCluster) {
      const avgE = arr.reduce((s, b) => s + b.rms, 0) / arr.length;
      const firstIsNotZero = arr[0].startLine > 0 ? 0.15 : 0;
      const score = (arr.length >= 2 ? 1.0 : 0.2) + (avgE / Math.max(1e-6, medianRms)) + firstIsNotZero;
      if (score > bestCScore) { bestCScore = score; chorusLead = lead; }
    }
  }

  let verseCount = 0;
  let seenChorus = 0;
  let bridgeUsed = false;

  /** @type {Array<{ section: string, lines: string[] }>} */
  const out = [];
  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi];
    const blockLines = b.lineIdxs.map((li) => lines[li].text);
    if (b.sig.startsWith("intro:")) { out.push({ section: "Intro", lines: blockLines }); continue; }
    if (b.sig.startsWith("outro:") || (bi === blocks.length - 1 && seenChorus >= 1 && b.lineIdxs.length === 1 && b.rms < medianRms * 0.95)) {
      out.push({ section: "Outro", lines: blockLines });
      continue;
    }

    const lead = clusterOf[b.lineIdxs[0]];
    const isChorus = chorusLead === -2
      ? (verseCount >= 1 && (b.rms >= medianRms * 1.03 || bi === 1 || bi === blocks.length - 1))
      : (lead === chorusLead && (verseCount >= 1 || byLeadCluster.size === 1 || bi > 0));

    if (isChorus) {
      seenChorus++;
      out.push({ section: "Chorus", lines: blockLines });
    } else if (!bridgeUsed && seenChorus >= 1 && bi >= Math.floor(blocks.length * 0.55) && (byLeadCluster.get(lead)?.length || 0) === 1) {
      bridgeUsed = true;
      out.push({ section: "Bridge", lines: blockLines });
    } else {
      verseCount++;
      out.push({ section: `Verse ${verseCount}`, lines: blockLines });
    }
  }

  return out;
}

/**
 * Full MIR pipeline from mono PCM samples to structured Sonata chords, key & BPM.
 * @param {Float32Array} pcm
 * @param {number} sampleRate
 * @param {(pct: number, label: string) => void} [onProgress]
 */
export function analyzePcmToChords(pcm, sampleRate, onProgress) {
  const report = onProgress || (() => {});
  const { harmFrames, bassFrames, flux, rms, hopSec } = extractFeatures(pcm, sampleRate, report);
  report(75, "Tracking tempo & bar grid…");
  const { bpm, beatFrames, barPhase } = trackBeatsAndBars(flux, rms, harmFrames, bassFrames, hopSec);
  const { beatHarm, beatBass, beatRms } = aggregateBeats(beatFrames, harmFrames, bassFrames, rms);
  report(85, "Detecting key & chords…");
  const key = detectKey(beatHarm, beatBass, beatRms);
  const dict = buildChordDictionary(key);
  const beatChords = decodeBeatChords(beatHarm, beatBass, barPhase, dict);
  report(92, "Building song sections…");
  const bars = buildMusicalBars(beatChords, beatRms, barPhase);
  const sections = segmentBarsIntoSections(bars);
  const chords = [...new Set(bars.flatMap((b) => b.token.split(/\s+-\s+/)))];
  return { keyName: key.keyName, bpm, bars, sections, chords };
}
