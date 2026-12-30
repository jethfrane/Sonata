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

/**
 * @param {number} rootPc
 * @param {string} id
 * @param {number[]} tuning
 * @param {number} [frets]
 */
export function boardCells(rootPc, id, tuning, frets = 15) {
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
 * Compute playable scale positions (boxes / 3NPS) on a fretted instrument.
 * @param {number} rootPc
 * @param {string} id
 * @param {number[]} tuning
 * @param {number} [frets]
 * @returns {Set<string>[]}
 */
export function positions(rootPc, id, tuning, frets = 15) {
  const def = getScaleDef(id);
  const isBlues = id === "blues";
  const baseIv = isBlues ? getScaleDef("minor-pentatonic").iv : def.iv;
  const nps = baseIv.length <= 6 ? 2 : 3;
  const reentrant = tuning.length === 4 && tuning[0] > tuning[1];

  if (reentrant) {
    // Ukulele: 5-fret windows starting from each scale degree on the C string (index 1)
    const cOpen = tuning[1];
    const ivSet = new Set(def.iv);
    return baseIv.map((iv) => {
      let start = mod12(rootPc + iv - cOpen);
      if (start >= 12) start -= 12;
      const end = Math.min(frets, start + 4);
      const set = new Set();
      for (let s = 0; s < tuning.length; s++) {
        for (let f = start; f <= end; f++) {
          if (ivSet.has(mod12(tuning[s] + f - rootPc))) set.add(`${s}:${f}`);
        }
      }
      return set;
    });
  }

  const lowOpen = tuning[0];
  const ivSet = new Set(baseIv);
  // Build sorted list of all scale MIDI pitches from lowOpen up to highOpen + frets + 12
  const maxMidi = tuning[tuning.length - 1] + frets + 12;
  const allMidis = [];
  for (let m = lowOpen; m <= maxMidi; m++) {
    if (ivSet.has(mod12(m - rootPc))) allMidis.push(m);
  }

  return baseIv.map((iv) => {
    let startFret = mod12(rootPc + iv - lowOpen);
    if (startFret >= 12) startFret -= 12;
    const startMidi = lowOpen + startFret;
    let idx = allMidis.indexOf(startMidi);
    if (idx < 0) idx = 0;

    const set = new Set();
    let minF = frets;
    let maxF = 0;
    for (let s = 0; s < tuning.length; s++) {
      for (let k = 0; k < nps; k++) {
        const m = allMidis[idx++];
        if (m === undefined) break;
        const f = m - tuning[s];
        if (f >= 0 && f <= frets) {
          set.add(`${s}:${f}`);
          if (f < minF) minF = f;
          if (f > maxF) maxF = f;
        }
      }
    }
    if (isBlues) {
      const bluePc = mod12(rootPc + 6);
      for (let s = 0; s < tuning.length; s++) {
        for (let f = Math.max(0, minF); f <= Math.min(frets, maxF); f++) {
          if (mod12(tuning[s] + f) === bluePc) set.add(`${s}:${f}`);
        }
      }
    }
    return set;
  });
}
