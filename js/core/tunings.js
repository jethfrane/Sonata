// @ts-check
// Single canonical low-to-high tuning table for Chord Finder, Play Fretboard,
// Audio Chord Preview, and Chromatic Tuner. Pure zero-DOM module.

/**
 * @typedef {"guitar"|"dropd"|"bass"|"bass5"|"ukulele"} TuningId
 * @typedef {"guitar"|"bass"|"uke"} AudioInstrumentKind
 * @typedef {{
 *   id: TuningId,
 *   label: string,
 *   fullLabel: string,
 *   kind: AudioInstrumentKind,
 *   strings: number[],
 *   names: string[],
 *   reentrant?: boolean
 * }} TuningDef
 */

/** Canonical tunings ordered low string first (MIDI pitches). @type {Record<TuningId, TuningDef>} */
export const TUNINGS = {
  guitar: {
    id: "guitar",
    label: "Guitar",
    fullLabel: "Guitar · E A D G B E",
    kind: "guitar",
    strings: [40, 45, 50, 55, 59, 64],
    names: ["E", "A", "D", "G", "B", "E"]
  },
  dropd: {
    id: "dropd",
    label: "Drop D",
    fullLabel: "Guitar · Drop D",
    kind: "guitar",
    strings: [38, 45, 50, 55, 59, 64],
    names: ["D", "A", "D", "G", "B", "E"]
  },
  bass: {
    id: "bass",
    label: "Bass",
    fullLabel: "Bass · E A D G",
    kind: "bass",
    strings: [28, 33, 38, 43],
    names: ["E", "A", "D", "G"]
  },
  bass5: {
    id: "bass5",
    label: "Bass 5",
    fullLabel: "Bass 5 · B E A D G",
    kind: "bass",
    strings: [23, 28, 33, 38, 43],
    names: ["B", "E", "A", "D", "G"]
  },
  ukulele: {
    id: "ukulele",
    label: "Ukulele",
    fullLabel: "Ukulele · G C E A",
    kind: "uke",
    strings: [67, 60, 64, 69],
    names: ["G", "C", "E", "A"],
    reentrant: true
  }
};

/** @type {TuningId[]} */
export const TUNING_IDS = ["guitar", "dropd", "bass", "bass5", "ukulele"];

/** Quick-switch tuning presets shown on the Tuner card. @type {TuningId[]} */
export const TUNER_PRESET_IDS = ["guitar", "dropd", "bass", "ukulele"];

/** @type {Record<string, TuningId>} */
const TUNING_ALIASES = {
  guitar: "guitar",
  standard: "guitar",
  dropd: "dropd",
  "drop-d": "dropd",
  drop_d: "dropd",
  bass: "bass",
  bass4: "bass",
  bass5: "bass5",
  "bass-5": "bass5",
  bass_5: "bass5",
  ukulele: "ukulele",
  uke: "ukulele"
};

/**
 * Normalize legacy or user tuning identifiers (e.g. `"uke"` -> `"ukulele"`).
 * @param {any} id
 * @param {TuningId} [fallback]
 * @returns {TuningId}
 */
export function normalizeTuningId(id, fallback = "guitar") {
  const key = String(id || "").trim().toLowerCase();
  return TUNING_ALIASES[key] || fallback;
}

/**
 * Retrieve the canonical low-to-high TuningDef for any tuning identifier or alias.
 * @param {any} id
 * @returns {TuningDef}
 */
export function getTuning(id) {
  return TUNINGS[normalizeTuningId(id)];
}

/**
 * Return MIDI pitches in high-to-low display order (top-to-bottom on a horizontal fretboard).
 * @param {any} id
 * @returns {number[]}
 */
export function displayOrder(id) {
  return [...getTuning(id).strings].reverse();
}

/**
 * Identify a canonical TuningId from a MIDI string array in either low-to-high or high-to-low order.
 * @param {number[]|null|undefined} strings
 * @returns {TuningId|""}
 */
export function detectTuningId(strings) {
  if (!Array.isArray(strings) || !strings.length) return "";
  const fwd = strings.join(",");
  const rev = [...strings].reverse().join(",");
  for (const id of TUNING_IDS) {
    const sig = TUNINGS[id].strings.join(",");
    if (sig === fwd || sig === rev) return id;
  }
  return "";
}
