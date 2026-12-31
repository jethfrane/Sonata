// @ts-check
// Pure scale & fretboard engine: pentatonics, blues, modes, minor scales,
// formulas, degree labels, and N-notes-per-string / window positions. No DOM.
import { mod12, noteName } from "./music.js";

/** @typedef {{ id: string, label: string, group: "Pentatonic"|"Modes"|"Minor", iv: number[], mood: string, use: string }} ScaleDef */

/** @type {ScaleDef[]} */
export const SCALES_DEF = [
  { id: "major-pentatonic", label: "Major Pentatonic", group: "Pentatonic", iv: [0, 2, 4, 7, 9], mood: "Bright, open, and singable.", use: "Major chords, pop, country, and worship." },
  { id: "minor-pentatonic", label: "Minor Pentatonic", group: "Pentatonic", iv: [0, 3, 5, 7, 10], mood: "Soulful, grounded, and expressive.", use: "Minor chords, rock, blues, and R&B." },
  { id: "blues", label: "Blues (Minor)", group: "Pentatonic", iv: [0, 3, 5, 6, 7, 10], mood: "Gritty with the classic flat-five tension.", use: "Dominant 7th and minor progressions." },
  { id: "major-blues", label: "Major Blues", group: "Pentatonic", iv: [0, 2, 3, 4, 7, 9], mood: "Upbeat with a sweet bluesy slide.", use: "Major 7th, 6th, and country-rock grooves." },
  { id: "ionian", label: "Ionian (Major)", group: "Modes", iv: [0, 2, 4, 5, 7, 9, 11], mood: "Happy, resolved, and familiar.", use: "I, IV, V major progressions." },
  { id: "dorian", label: "Dorian", group: "Modes", iv: [0, 2, 3, 5, 7, 9, 10], mood: "Minor, but with a hopeful lift.", use: "Minor 7th vamps and soulful grooves." },
  { id: "phrygian", label: "Phrygian", group: "Modes", iv: [0, 1, 3, 5, 7, 8, 10], mood: "Dark, exotic, and Spanish-tinged.", use: "Minor chords with a flat-two pull." },
  { id: "lydian", label: "Lydian", group: "Modes", iv: [0, 2, 4, 6, 7, 9, 11], mood: "Dreamy, floating, and cinematic.", use: "Major 7th and maj7#11 chords." },
  { id: "mixolydian", label: "Mixolydian", group: "Modes", iv: [0, 2, 4, 5, 7, 9, 10], mood: "Driving, bluesy major.", use: "Dominant 7th chords and classic rock." },
  { id: "aeolian", label: "Aeolian (Natural Minor)", group: "Modes", iv: [0, 2, 3, 5, 7, 8, 10], mood: "Emotional, reflective, and dramatic.", use: "Minor ballads and anthems." },
  { id: "locrian", label: "Locrian", group: "Modes", iv: [0, 1, 3, 5, 6, 8, 10], mood: "Unstable, tense, and diminished.", use: "Half-diminished (m7b5) chords." },
  { id: "harmonic-minor", label: "Harmonic Minor", group: "Minor", iv: [0, 2, 3, 5, 7, 8, 11], mood: "Classical, dramatic, with a strong pull home.", use: "Minor keys with a major V7 chord." },
  { id: "melodic-minor", label: "Melodic Minor", group: "Minor", iv: [0, 2, 3, 5, 7, 9, 11], mood: "Smooth, jazz-inflected minor.", use: "m(maj7) and altered jazz voicings." }
];

const DEGREES = ["1", "♭2", "2", "♭3", "3", "4", "♯4/♭5", "5", "♭6", "6", "♭7", "7"];

/** @param {string} id */
export const getScaleDef = (id) => SCALES_DEF.find((s) => s.id === id) || SCALES_DEF[0];

/** @param {number} rootPc @param {string} id @param {boolean} [flats] */
export function scaleNotes(rootPc, id, flats = false) {
  return getScaleDef(id).iv.map((iv) => noteName(mod12(rootPc + iv), flats));
}

/** @param {string} id */
export function formula(id) {
  const iv = getScaleDef(id).iv;
  const steps = [];
  for (let i = 0; i < iv.length; i++) {
    const d = ((i + 1 < iv.length ? iv[i + 1] : 12) - iv[i]);
    steps.push(d === 1 ? "H" : d === 2 ? "W" : d === 3 ? "W+H" : `${d}st`);
  }
  return steps.join(" ");
}

/** @param {number} interval */
export const degreeLabel = (interval) => DEGREES[mod12(interval)];

/** @param {number} rootPc @param {string} id @returns {{ rootPc: number, id: string }|null} */
export function relativeOf(rootPc, id) {
  if (id === "major-pentatonic") return { rootPc: mod12(rootPc - 3), id: "minor-pentatonic" };
  if (id === "minor-pentatonic") return { rootPc: mod12(rootPc + 3), id: "major-pentatonic" };
  if (id === "ionian") return { rootPc: mod12(rootPc - 3), id: "aeolian" };
  if (id === "aeolian") return { rootPc: mod12(rootPc + 3), id: "ionian" };
  return null;
}

/** Default neck span: 17 frets fits all 5 CAGED 2NPS boxes uncut and shows Pattern 5 wrapping into Pattern 1 (+12fr). */
export const DEFAULT_FRETS = 17;

/**
 * @param {number} rootPc
 * @param {string} id
 * @param {number[]} tuning
 * @param {number} [frets]
 */
export function boardCells(rootPc, id, tuning, frets = DEFAULT_FRETS) {
  const ivSet = new Set(getScaleDef(id).iv);
  const out = [];
  for (let s = 0; s < tuning.length; s++) {
    for (let f = 0; f <= frets; f++) {
      const midi = tuning[s] + f;
      const pc = mod12(midi);
      const interval = mod12(pc - rootPc);
      if (ivSet.has(interval)) {
        out.push({ string: s, fret: f, midi, pc, interval, isRoot: interval === 0 });
      }
    }
  }
  return out;
}

/**
 * Build one N-notes-per-string position starting from a specific pitch on the lowest string.
 * @param {number[]} allMidis
 * @param {number} startMidi
 * @param {number[]} tuning
 * @param {number} nps
 * @param {number} frets
 * @param {boolean} isBlues
 * @param {number} rootPc
 */
function buildNpsBox(allMidis, startMidi, tuning, nps, frets, isBlues, rootPc) {
  let idx = allMidis.indexOf(startMidi);
  if (idx < 0) idx = 0;
  /** @type {Set<string>} */
  const set = new Set();
  let minF = frets;
  let maxF = 0;
  let count = 0;
  for (let s = 0; s < tuning.length; s++) {
    for (let k = 0; k < nps; k++) {
      const m = allMidis[idx++];
      if (m === undefined) break;
      const f = m - tuning[s];
      if (f >= 0 && f <= frets) {
        set.add(`${s}:${f}`);
        if (f < minF) minF = f;
        if (f > maxF) maxF = f;
        count++;
      }
    }
  }
  if (isBlues && set.size) {
    const bluePc = mod12(rootPc + 6);
    for (let s = 0; s < tuning.length; s++) {
      for (let f = Math.max(0, minF); f <= Math.min(frets, maxF); f++) {
        if (mod12(tuning[s] + f) === bluePc) set.add(`${s}:${f}`);
      }
    }
  }
  return { set, minF: set.size ? minF : 0, maxF: set.size ? maxF : 0, count };
}

/**
 * Compute full position metadata (fret spans, looping links, and Pattern 5 -> Pattern 1 +12fr octave wrap).
 * @param {number} rootPc
 * @param {string} id
 * @param {number[]} tuning
 * @param {number} [frets]
 * @returns {Array<{
 *   name: string,
 *   fretSpan: [number, number],
 *   cells: Set<string>,
 *   octaveRepeatSet: Set<string>,
 *   octaveFretSpan: [number, number] | null,
 *   wrapsToOctave: boolean,
 *   nextIdx: number,
 *   prevIdx: number
 * }>}
 */
export function patternMeta(rootPc, id, tuning, frets = DEFAULT_FRETS) {
  const def = getScaleDef(id);
  const isBlues = id === "blues";
  const baseIv = isBlues ? getScaleDef("minor-pentatonic").iv : def.iv;
  const isPenta = baseIv.length === 5;
  const nps = baseIv.length <= 6 ? 2 : 3;
  const reentrant = tuning.length === 4 && tuning[0] > tuning[1];
  const total = baseIv.length;
  const labelPrefix = isPenta ? "Pattern" : "Pos";

  if (reentrant) {
    // Ukulele: 5-fret windows starting from each scale degree on the C string (index 1)
    const cOpen = tuning[1];
    const ivSet = new Set(def.iv);
    const raw = baseIv.map((iv, i) => {
      let start = mod12(rootPc + iv - cOpen);
      if (start >= 12) start -= 12;
      const end = Math.min(frets, start + 4);
      /** @type {Set<string>} */
      const set = new Set();
      let minF = frets;
      let maxF = 0;
      for (let s = 0; s < tuning.length; s++) {
        for (let f = start; f <= end; f++) {
          if (ivSet.has(mod12(tuning[s] + f - rootPc))) {
            set.add(`${s}:${f}`);
            if (f < minF) minF = f;
            if (f > maxF) maxF = f;
          }
        }
      }
      return { i, set, minF: set.size ? minF : start, maxF: set.size ? maxF : end };
    });
    return raw.map((r, i) => {
      /** @type {Set<string>} */
      const octaveRepeatSet = new Set();
      /** @type {[number, number] | null} */
      let octaveFretSpan = null;
      const wrapsToOctave = i === total - 1;
      if (wrapsToOctave && raw[0]) {
        let oMin = frets, oMax = 0;
        for (const k of raw[0].set) {
          const [s, f] = k.split(":").map(Number);
          const of = f + 12;
          if (of <= frets) {
            octaveRepeatSet.add(`${s}:${of}`);
            if (of < oMin) oMin = of;
            if (of > oMax) oMax = of;
          }
        }
        if (octaveRepeatSet.size) {
          octaveFretSpan = [oMin, oMax];
        } else if (raw[0].minF >= r.maxF) {
          for (const k of raw[0].set) octaveRepeatSet.add(k);
          if (octaveRepeatSet.size) octaveFretSpan = [raw[0].minF, raw[0].maxF];
        }
      }
      return {
        name: `${labelPrefix} ${i + 1}`,
        fretSpan: [r.minF, r.maxF],
        cells: r.set,
        octaveRepeatSet,
        octaveFretSpan,
        wrapsToOctave,
        nextIdx: (i + 1) % total,
        prevIdx: (i - 1 + total) % total
      };
    });
  }

  const lowOpen = tuning[0];
  const ivSet = new Set(baseIv);
  const maxMidi = tuning[tuning.length - 1] + frets + 12;
  /** @type {number[]} */
  const allMidis = [];
  for (let m = lowOpen; m <= maxMidi; m++) {
    if (ivSet.has(mod12(m - rootPc))) allMidis.push(m);
  }

  const expectedFull = tuning.length * nps;
  let p0Start = mod12(rootPc + baseIv[0] - lowOpen);
  if (p0Start >= 12) p0Start -= 12;

  const built = baseIv.map((iv, i) => {
    let startFret = mod12(rootPc + iv - lowOpen);
    if (startFret >= 12) startFret -= 12;
    const baseBox = buildNpsBox(allMidis, lowOpen + startFret, tuning, nps, frets, isBlues, rootPc);
    // Keep the 5 CAGED boxes flowing monotonically up the neck (Pattern 1 -> 2 -> 3 -> 4 -> 5 -> 1 +12fr)
    // whenever the upper octave fits completely inside the fretboard span.
    if (i > 0 && startFret < p0Start && startFret + 12 <= frets) {
      const octBox = buildNpsBox(allMidis, lowOpen + startFret + 12, tuning, nps, frets, isBlues, rootPc);
      if (octBox.count === expectedFull) {
        return { i, startFret: startFret + 12, ...octBox };
      }
    }
    return { i, startFret, ...baseBox };
  });

  const p0 = built[0];
  return built.map((r, i) => {
    /** @type {Set<string>} */
    const octaveRepeatSet = new Set();
    /** @type {[number, number] | null} */
    let octaveFretSpan = null;
    const wrapsToOctave = i === total - 1;
    if (wrapsToOctave && p0) {
      let oMin = frets, oMax = 0;
      for (const k of p0.set) {
        const [s, f] = k.split(":").map(Number);
        const of = f + 12;
        if (of <= frets) {
          octaveRepeatSet.add(`${s}:${of}`);
          if (of < oMin) oMin = of;
          if (of > oMax) oMax = of;
        }
      }
      if (octaveRepeatSet.size) {
        octaveFretSpan = [oMin, oMax];
      } else if (p0.minF >= r.maxF) {
        // When Pattern 1 already sits above Pattern 5 (e.g. Eb Minor Pentatonic: P5 8-11, P1 11-14),
        // Pattern 5 wraps directly into Pattern 1's frets without adding +12 past the 17th fret.
        for (const k of p0.set) octaveRepeatSet.add(k);
        if (octaveRepeatSet.size) octaveFretSpan = [p0.minF, p0.maxF];
      }
    }
    return {
      name: `${labelPrefix} ${i + 1}`,
      fretSpan: [r.minF, r.maxF],
      cells: r.set,
      octaveRepeatSet,
      octaveFretSpan,
      wrapsToOctave,
      nextIdx: (i + 1) % total,
      prevIdx: (i - 1 + total) % total
    };
  });
}

/**
 * Compute playable scale positions (boxes / 3NPS) on a fretted instrument.
 * @param {number} rootPc
 * @param {string} id
 * @param {number[]} tuning
 * @param {number} [frets]
 * @returns {Set<string>[]}
 */
export function positions(rootPc, id, tuning, frets = DEFAULT_FRETS) {
  return patternMeta(rootPc, id, tuning, frets).map((p) => p.cells);
}
