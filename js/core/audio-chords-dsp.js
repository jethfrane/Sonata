// @ts-check
// Pure-JS Music Information Retrieval (MIR) engine for client-side Audio-to-Chords:
// 1. 4096-pt Radix-2 STFT + spectral peak picking + local median noise floor rejection + auto-tuning
// 2. Separate Bass Chroma (A1..G#3) & Harmonic Chroma (E2..C6) with 3rd-harmonic overtone suppression
// 3. Spectral-flux onset envelope + perceptual-prior BPM estimation + Ellis DP beat tracker + 4/4 bar phase
// 4. Key detection with tonic cadence weighting + key-aware enharmonic spelling + diatonic-guided Viterbi
// 5. Structural phrase clustering & energy contour -> clean Sonata sections (Intro, Verse, Chorus, Bridge, Outro)

const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const MAJOR_KEY_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MINOR_KEY_ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
const FLAT_MAJOR_PCS = new Set([5, 10, 3, 8, 1, 6]);
const FLAT_MINOR_PCS = new Set([2, 7, 0, 5, 10, 3]);

// Combined Temperley / Krumhansl-Schmuckler tonal hierarchy profiles (zero-mean, L2-normalized for unbiased Pearson correlation)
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
const HOP_SIZE = 1024;

// Precompute FFT bit-reversal, twiddles, and Hann window once
const BIT_REV = new Uint16Array(FFT_SIZE);
{
  const bits = 12; // 2^12 = 4096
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
        const wr = COS_TABLE[t];
        const wi = SIN_TABLE[t];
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
 * Extract frame-level peaks, tuning offset, Bass Chroma, Harmonic Chroma, Spectral Flux & RMS.
 * @param {Float32Array} pcm
 * @param {number} sr
 * @param {(pct: number, label: string) => void} [onProgress]
 */
function extractFeatures(pcm, sr, onProgress) {
  const hopSec = HOP_SIZE / sr;
  const minBin = Math.max(2, Math.floor((48 * FFT_SIZE) / sr));
  const maxBin = Math.min(FFT_SIZE / 2 - 3, Math.ceil((1150 * FFT_SIZE) / sr));
  const totalFrames = pcm.length <= FFT_SIZE ? 1 : 1 + Math.floor((pcm.length - FFT_SIZE) / HOP_SIZE);

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const mag = new Float32Array(maxBin + 3);
  const cleanMag = new Float32Array(maxBin + 3);
  const prevLogMag = new Float32Array(maxBin + 3);

  /** @type {Array<Array<{ midi: number, amp: number }>>} */
  const framePeaks = [];
  const flux = new Float32Array(totalFrames);
  const rms = new Float32Array(totalFrames);

  let tuneCos = 0;
  let tuneSin = 0;

  for (let f = 0; f < totalFrames; f++) {
    if (onProgress && f % 48 === 0) {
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
    for (let k = minBin - 1; k <= maxBin + 1; k++) {
      const m = Math.hypot(re[k], im[k]);
      mag[k] = m;
      const lm = Math.log1p(10 * m);
      if (f > 0 && lm > prevLogMag[k]) frameFlux += lm - prevLogMag[k];
      prevLogMag[k] = lm;
    }
    flux[f] = frameFlux;

    // Subtract local broadband floor (suppresses drums, hi-hats & breath transients)
    for (let k = minBin; k <= maxBin; k++) {
      let sum = 0, cnt = 0;
      const lo = Math.max(minBin - 1, k - 7);
      const hi = Math.min(maxBin + 1, k + 7);
      for (let j = lo; j <= hi; j++) { sum += mag[j]; cnt++; }
      const floor = (sum / cnt) * 1.15;
      cleanMag[k] = mag[k] > floor ? mag[k] - floor : 0;
    }

    /** @type {Array<{ midi: number, amp: number }>} */
    const peaks = [];
    for (let k = minBin; k <= maxBin; k++) {
      const cur = cleanMag[k];
      if (cur <= 0 || cur <= cleanMag[k - 1] || cur < cleanMag[k + 1]) continue;
      const prev = mag[k - 1], mid = mag[k], next = mag[k + 1];
      const denom = prev - 2 * mid + next;
      const delta = Math.abs(denom) > 1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (prev - next)) / denom)) : 0;
      const freq = ((k + delta) * sr) / FFT_SIZE;
      if (freq < 50 || freq > 1100) continue;
      const midi = 69 + 12 * Math.log2(freq / 440);
      peaks.push({ midi, amp: cur });
      const dev = midi - Math.round(midi);
      const ang = 2 * Math.PI * dev;
      tuneCos += cur * Math.cos(ang);
      tuneSin += cur * Math.sin(ang);
    }
    framePeaks.push(peaks);
  }

  const tuningShift = (tuneCos !== 0 || tuneSin !== 0)
    ? Math.max(-0.45, Math.min(0.45, Math.atan2(tuneSin, tuneCos) / (2 * Math.PI)))
    : 0;

  /** @type {Float32Array[]} */
  const harmFrames = [];
  /** @type {Float32Array[]} */
  const bassFrames = [];

  for (let f = 0; f < totalFrames; f++) {
    const rawHarm = new Float32Array(12);
    const rawBass = new Float32Array(12);
    for (const p of framePeaks[f]) {
      const m = p.midi - tuningShift;
      const nearest = Math.round(m);
      const dist = Math.abs(m - nearest);
      if (dist > 0.48) continue;
      const w = Math.exp(-(dist * dist) / (2 * 0.26 * 0.26));
      const pc = ((nearest % 12) + 12) % 12;
      if (nearest >= 31 && nearest <= 56) {
        rawBass[pc] += p.amp * w;
      }
      if (nearest >= 40 && nearest <= 84) {
        // Weight mid-register fundamentals higher than high overtones
        const regW = nearest <= 67 ? 1.0 : 0.65;
        rawHarm[pc] += p.amp * w * regW;
      }
    }

    // Suppress 3rd-harmonic (perfect 5th, +7 semitones) overtone bleed before log compression
    const cleanHarm = new Float32Array(12);
    for (let pc = 0; pc < 12; pc++) {
      const bleed = rawHarm[(pc + 5) % 12] * 0.20; // pc is +7 above (pc + 5) % 12
      cleanHarm[pc] = Math.log1p(16 * Math.max(0, rawHarm[pc] - bleed));
      rawBass[pc] = Math.log1p(16 * rawBass[pc]);
    }

    const hNorm = Math.hypot(...cleanHarm) || 1;
    const bNorm = Math.hypot(...rawBass) || 1;
    for (let pc = 0; pc < 12; pc++) {
      cleanHarm[pc] /= hNorm;
      rawBass[pc] /= bNorm;
    }
    harmFrames.push(cleanHarm);
    bassFrames.push(rawBass);
  }

  return { harmFrames, bassFrames, flux, rms, hopSec };
}

/**
 * Estimate tempo (BPM) with harmonic comb reinforcement & perceptual tempo prior,
 * then extract beat frame indices via Ellis dynamic programming + 4/4 bar downbeat phase.
 * @param {Float32Array} flux
 * @param {Float32Array} rms
 * @param {Float32Array[]} harmFrames
 * @param {Float32Array[]} bassFrames
 * @param {number} hopSec
 */
function trackBeatsAndBars(flux, rms, harmFrames, bassFrames, hopSec) {
  const n = flux.length;
  if (n < 12) {
    return { bpm: 120, beatFrames: [0], barPhase: 0 };
  }

  // Normalize onset envelope above local moving average
  const onset = new Float32Array(n);
  let maxOnset = 1e-9;
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let j = Math.max(0, i - 6); j <= Math.min(n - 1, i + 6); j++) { sum += flux[j]; cnt++; }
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

  // Trim leading and trailing silence using RMS threshold
  let maxRms = 1e-9;
  for (let i = 0; i < n; i++) if (rms[i] > maxRms) maxRms = rms[i];
  let firstActive = 0;
  while (firstActive < n - 1 && rms[firstActive] < maxRms * 0.06) firstActive++;
  let lastActive = n - 1;
  while (lastActive > firstActive && rms[lastActive] < maxRms * 0.05) lastActive--;

  // Ellis 2007 DP Beat Tracking over [firstActive .. lastActive]
  const period = 60 / bestBpm / hopSec;
  const minD = Math.max(2, Math.round(period * 0.65));
  const maxD = Math.max(minD + 1, Math.round(period * 1.45));
  const len = lastActive - firstActive + 1;

  if (len <= Math.ceil(period * 1.5)) {
    return { bpm: bestBpm, beatFrames: [firstActive], barPhase: 0 };
  }

  const dp = new Float32Array(len);
  const back = new Int32Array(len).fill(-1);
  const alpha = 1.6;

  for (let t = 0; t < len; t++) {
    // Also include harmonic change novelty in beat salience so chord strums/sustained pads lock cleanly
    const fIdx = firstActive + t;
    let hChange = 0;
    if (fIdx > 0) {
      let dot = 0;
      for (let k = 0; k < 12; k++) dot += harmFrames[fIdx][k] * harmFrames[fIdx - 1][k];
      hChange = Math.max(0, 1 - dot) * 0.35;
    }
    const local = onset[fIdx] + hChange;
    if (t < minD) {
      dp[t] = local;
      continue;
    }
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
  for (let t = searchFrom; t < len; t++) {
    if (dp[t] > dp[endIdx]) endIdx = t;
  }

  /** @type {number[]} */
  const rev = [];
  let cur = endIdx;
  while (cur >= 0) {
    rev.push(firstActive + cur);
    cur = back[cur];
  }
  rev.reverse();

  // Ensure first active downbeat isn't missed if gap at start >= 0.85 * period
  if (rev.length >= 2 && rev[0] - firstActive >= period * 0.85) {
    rev.unshift(Math.max(firstActive, Math.round(rev[0] - period)));
  }

  // Detect 4/4 bar downbeat phase (0..3) using harmonic novelty + bass strength
  let barPhase = 0;
  if (rev.length >= 8) {
    const phaseScore = [0, 0, 0, 0];
    const phaseCnt = [0, 0, 0, 0];
    for (let b = 1; b < rev.length; b++) {
      const f0 = rev[b - 1];
      const f1 = rev[b];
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
      : Math.min(harmFrames.length, from + (b > 0 ? beatFrames[b] - beatFrames[b - 1] : 4));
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
 * Detect song Key (tonic + mode + enharmonic spelling) from beat-aggregated harm & bass chromas.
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
      profile[k] += w * (0.62 * beatHarm[b][k] + 0.38 * beatBass[b][k]);
      if (b < 4 || b >= n - 4) edgeBass[k] += beatBass[b][k];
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
    // Disambiguate relative major/minor (e.g. G major vs E minor) using opening/closing bass root & 3rd
    maj += edgeBass[root] * 0.14 + 0.02;
    min += edgeBass[root] * 0.14;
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
    { suffix: "", intervals: [0, 4, 7], bassIv: 0, penalty: 0.0 },
    { suffix: "m", intervals: [0, 3, 7], bassIv: 0, penalty: 0.0 },
    { suffix: "7", intervals: [0, 4, 7, 10], bassIv: 0, penalty: 0.07 },
    { suffix: "maj7", intervals: [0, 4, 7, 11], bassIv: 0, penalty: 0.08 },
    { suffix: "m7", intervals: [0, 3, 7, 10], bassIv: 0, penalty: 0.065 },
    { suffix: "sus4", intervals: [0, 5, 7], bassIv: 0, penalty: 0.075 },
    { suffix: "dim", intervals: [0, 3, 6], bassIv: 0, penalty: 0.11 },
    // First-inversion slash major triad (e.g. D/F#, G/B, C/E)
    { suffix: "/3", intervals: [0, 4, 7], bassIv: 4, penalty: 0.075 }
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
        vec[pc] = iv === 0 ? 1.12 : iv === 7 ? 0.92 : 1.0;
        if (scaleSet.has(pc)) inScaleCount++;
      }
      const norm = Math.hypot(...vec) || 1;
      for (let k = 0; k < 12; k++) vec[k] /= norm;

      const bassPc = (root + sp.bassIv) % 12;
      const name = sp.suffix === "/3"
        ? `${noteNames[root]}/${noteNames[bassPc]}`
        : `${noteNames[root]}${sp.suffix}`;

      const allInKey = inScaleCount === sp.intervals.length;
      const prior = allInKey ? 0.085 : inScaleCount >= sp.intervals.length - 1 ? 0.025 : 0.0;

      dict.push({ name, root, bassPc, isSlash: sp.suffix === "/3", mask, vec, penalty: sp.penalty, prior });
    }
  }
  return dict;
}

/**
 * Decode beat-synchronous chords using bar-phase-aware Viterbi decoding.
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
    const switchPen = beatInBar === 0 ? 0.14 : beatInBar === 2 ? 0.28 : 0.52;

    for (let j = 0; j < N; j++) {
      const tpl = dict[j];
      let match = 0;
      let outside = 0;
      for (let k = 0; k < 12; k++) {
        match += h[k] * tpl.vec[k];
        if (!tpl.mask[k]) outside += h[k] * h[k];
      }
      const bassScore = tpl.isSlash
        ? bs[tpl.bassPc] * 0.28 - bs[tpl.root] * 0.10
        : bs[tpl.bassPc] * 0.20;
      const emit = match - Math.sqrt(outside) * 0.22 + bassScore + tpl.prior - tpl.penalty;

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

  // Handle a pickup / intro partial bar only if >= 2 beats and distinct
  if (start >= 2) {
    bars.push({ token: beatChords[0], primary: beatChords[0], rms: beatRms[0] });
  }

  for (let b = start; b < beatChords.length; b += 4) {
    const slice = beatChords.slice(b, b + 4);
    if (slice.length < 2 && bars.length > 0) break; // drop tiny 1-beat cutoff tail
    let rSum = 0;
    for (let i = b; i < Math.min(beatChords.length, b + 4); i++) rSum += beatRms[i];
    const barRms = rSum / slice.length;

    if (slice.length < 4) {
      bars.push({ token: slice[0], primary: slice[0], rms: barRms });
      continue;
    }

    const [c0, c1, c2, c3] = slice;
    // Full bar (all 4 or 3 of 4 beats agree)
    if (c0 === c1 && c1 === c2 && c2 === c3) {
      bars.push({ token: c0, primary: c0, rms: barRms });
    } else if (c0 === c1 && c0 === c2) {
      bars.push({ token: c0, primary: c0, rms: barRms });
    } else if (c1 === c2 && c2 === c3) {
      bars.push({ token: c1, primary: c1, rms: barRms });
    } else if (c0 === c1 && c2 === c3 && c0 !== c2) {
      // Crisp half-bar 2+2 split!
      bars.push({ token: `${c0} - ${c2}`, primary: c0, rms: barRms });
    } else {
      // Pick dominant chord of first half and second half
      const h1 = c0;
      const h2 = c2;
      bars.push({
        token: h1 === h2 ? h1 : `${h1} - ${h2}`,
        primary: h1,
        rms: barRms
      });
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

  if (lines.length === 1) {
    return [{ section: "Intro", lines: [lines[0].text] }];
  }
  if (lines.length === 2) {
    return [
      { section: "Verse 1", lines: [lines[0].text] },
      { section: "Chorus", lines: [lines[1].text] }
    ];
  }

  const lineSim = (/** @type {string[]} */ a, /** @type {string[]} */ b) => {
    const len = Math.min(a.length, b.length);
    if (!len) return 0;
    let same = 0;
    for (let i = 0; i < len; i++) if (a[i] === b[i]) same++;
    return same / Math.max(a.length, b.length);
  };

  // Cluster 4-bar lines by harmonic progression similarity (>= 0.75 match)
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

  // Merge consecutive lines into musical blocks (max 2 lines = 8 bars per block when pattern continues or pairs as 8-bar section)
  /** @type {Array<{ startLine: number, lineIdxs: number[], sig: string, rms: number }>} */
  const blocks = [];
  let idx = 0;

  // Detect 4-bar Intro at line 0 if quieter than main body or if line 1 starts a repeating pair
  if (lines.length >= 4 && (lines[0].rms < medianRms * 0.88 || clusterOf[0] === clusterOf[1])) {
    blocks.push({
      startLine: 0,
      lineIdxs: [0],
      sig: `intro:${clusterOf[0]}`,
      rms: lines[0].rms
    });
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
    blocks.push({
      startLine: idx,
      lineIdxs: [idx],
      sig: `${clusterOf[idx]}`,
      rms: lines[idx].rms
    });
    idx += 1;
  }

  if (endLimit < lines.length) {
    blocks.push({
      startLine: endLimit,
      lineIdxs: [endLimit],
      sig: `outro:${clusterOf[endLimit]}`,
      rms: lines[endLimit].rms
    });
  }

  // Group non-intro/outro blocks by progression signature or primary line cluster
  const bodyBlocks = blocks.filter((b) => !b.sig.startsWith("intro:") && !b.sig.startsWith("outro:"));
  /** @type {Map<number, typeof bodyBlocks>} */
  const byLeadCluster = new Map();
  for (const b of bodyBlocks) {
    const lead = clusterOf[b.lineIdxs[0]];
    const arr = byLeadCluster.get(lead) || [];
    arr.push(b);
    byLeadCluster.set(lead, arr);
  }

  // Pick Chorus lead cluster: prefers recurring high-energy cluster (or loudest second+ block if all share 4-chord pop loop!)
  let chorusLead = -1;
  if (byLeadCluster.size === 1 && bodyBlocks.length >= 3) {
    // Classic 4-chord worship/pop song (same progression in Verse & Chorus, distinguished by dynamics!)
    // Mark louder blocks (>= 1.04 * medianRms, after Verse 1) as Chorus!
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
    if (b.sig.startsWith("intro:")) {
      out.push({ section: "Intro", lines: blockLines });
      continue;
    }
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
  return {
    keyName: key.keyName,
    bpm,
    bars,
    sections,
    chords
  };
}
