// @ts-check
// Pitch detection (YIN) and pure stateful TunerTracker (median smoothing, EMA damping,
// string locking, and 21-LED strobe/cent meter computation). Zero DOM so it runs in tests.
import { SHARP_NOTES, FLAT_NOTES, midiToFreq } from "./music.js";
import { getTuning, normalizeTuningId, detectTuningId } from "./tunings.js";

/** @typedef {import("./tunings.js").TuningDef} TuningDef */
/** @typedef {import("./tunings.js").TuningId} TuningId */

/** 21 LED segments covering -50 ct .. 0 ct .. +50 ct (5 ct per step). */
export const LED_COUNT = 21;

/**
 * Estimate the fundamental frequency of a mono buffer.
 * The buffer is halved first (2:1 decimation) to keep this cheap on phones.
 * @param {Float32Array} input
 * @param {number} sampleRate
 * @param {{ minFreq?: number, maxFreq?: number, threshold?: number, minRms?: number }} [o]
 * @returns {{ freq: number, clarity: number, rms: number } | null}
 */
export function detectPitch(input, sampleRate, o = {}) {
  const minFreq = o.minFreq ?? 28;
  const maxFreq = o.maxFreq ?? 1500;
  const threshold = o.threshold ?? 0.14;
  let rms = 0;
  for (let i = 0; i < input.length; i++) rms += input[i] * input[i];
  rms = Math.sqrt(rms / input.length);
  if (rms < (o.minRms ?? 0.008)) return null;

  const n = Math.floor(input.length / 2);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.5 * (input[2 * i] + input[2 * i + 1]);
  const sr = sampleRate / 2;
  const tauMin = Math.max(2, Math.floor(sr / maxFreq));
  const tauMax = Math.min(Math.floor(sr / minFreq), Math.floor(n / 2));
  const W = n - tauMax;
  if (W < tauMax / 2) return null;

  const diff = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i < W; i++) { const d = x[i] - x[i + tau]; sum += d * d; }
    diff[tau] = sum;
  }
  // Cumulative mean normalized difference.
  const cmnd = new Float32Array(tauMax + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += diff[tau];
    cmnd[tau] = running ? (diff[tau] * tau) / running : 1;
  }
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 <= tauMax && cmnd[t + 1] < cmnd[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {
    // No confident dip: take the global minimum only if it is reasonably clear.
    let best = tauMin;
    for (let t = tauMin; t <= tauMax; t++) if (cmnd[t] < cmnd[best]) best = t;
    if (cmnd[best] > 0.35) return null;
    tau = best;
  }
  let better = tau;
  if (tau > 1 && tau < tauMax) {
    const a = cmnd[tau - 1], b = cmnd[tau], c = cmnd[tau + 1];
    const den = a + c - 2 * b;
    if (den) better = tau + (a - c) / (2 * den);
  }
  return { freq: sr / better, clarity: Math.max(0, Math.min(1, 1 - cmnd[tau])), rms };
}

/**
 * Nearest note and how far off it is.
 * @param {number} freq @param {number} [a4] @param {boolean} [flats]
 */
export function noteFromFreq(freq, a4 = 440, flats = false) {
  const midiFloat = 69 + 12 * Math.log2(freq / a4);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 1000) / 10;
  const pc = ((midi % 12) + 12) % 12;
  return { midi, name: (flats ? FLAT_NOTES : SHARP_NOTES)[pc], octave: Math.floor(midi / 12) - 1, cents };
}

/**
 * Compute the 21-segment ±50 ct LED strobe bar state for a cent offset (or null when idle).
 * @param {number|null} cents
 * @returns {Array<{ ct: number, isZero: boolean, on: boolean, zone: "ok"|"near"|"far" }>}
 */
export function tunerLeds(cents) {
  if (cents === null || !Number.isFinite(cents)) {
    return Array.from({ length: LED_COUNT }, (_, i) => {
      const ct = (i - 10) * 5;
      return { ct, isZero: ct === 0, on: false, zone: ct === 0 ? "ok" : "far" };
    });
  }
  const clamped = Math.max(-50, Math.min(50, cents));
  const locked = Math.abs(clamped) <= 3;
  const activeIdx = Math.round((clamped + 50) / 5);
  return Array.from({ length: LED_COUNT }, (_, i) => {
    const ct = (i - 10) * 5;
    const isZero = ct === 0;
    const on = locked
      ? i === 10
      : (i === activeIdx || (i > Math.min(10, activeIdx) && i < Math.max(10, activeIdx)));
    /** @type {"ok"|"near"|"far"} */
    const zone = locked || isZero ? "ok" : Math.abs(ct) <= 15 ? "near" : "far";
    return { ct, isZero, on, zone };
  });
}

/**
 * @typedef {{
 *   freq: number,
 *   midi: number,
 *   targetMidi: number,
 *   locked: boolean,
 *   lockedMidi: number,
 *   name: string,
 *   octave: number,
 *   rawCents: number,
 *   smoothCents: number,
 *   cents: number,
 *   good: boolean,
 *   direction: "in-tune"|"low"|"high",
 *   leds: Array<{ ct: number, isZero: boolean, on: boolean, zone: "ok"|"near"|"far" }>
 * }} TunerReading
 */

/**
 * Pure tuner state tracker: 5-sample median filter, EMA cent damping, open-string snapping,
 * noisy-room string lock, and 21-LED meter output.
 */
export class TunerTracker {
  /** @param {TuningId|TuningDef|string} [tuning] */
  constructor(tuning = "guitar") {
    /** @type {TuningId} */
    this.tuningId = "guitar";
    /** @type {TuningDef} */
    this.tuning = getTuning("guitar");
    /** @type {number[]} */
    this.recent = [];
    this.smoothCents = 0;
    this.lockString = false;
    this.lockedMidi = -1;
    this.targetMidi = -1;
    this.setTuning(tuning);
  }

  /**
   * Switch active tuning by canonical id, alias (`"uke"` -> `"ukulele"`), or tuning object.
   * @param {TuningId|TuningDef|string|{ id?: string, label?: string, kind?: string, strings: number[] }} tuning
   */
  setTuning(tuning) {
    if (typeof tuning === "string") {
      this.tuningId = normalizeTuningId(tuning);
      this.tuning = getTuning(this.tuningId);
    } else if (tuning && typeof tuning === "object") {
      const detected = tuning.id ? normalizeTuningId(tuning.id) : detectTuningId(tuning.strings);
      if (detected) {
        this.tuningId = detected;
        this.tuning = getTuning(detected);
      } else if (Array.isArray(tuning.strings) && tuning.strings.length) {
        this.tuningId = "guitar";
        this.tuning = {
          id: "guitar",
          label: tuning.label || "Custom",
          fullLabel: tuning.label || "Custom",
          kind: /** @type {any} */ (tuning.kind === "uke" || tuning.kind === "bass" ? tuning.kind : "guitar"),
          strings: [...tuning.strings],
          names: tuning.strings.map((m) => SHARP_NOTES[((m % 12) + 12) % 12])
        };
      }
    }
    if (this.lockString) {
      if (!this.tuning.strings.includes(this.lockedMidi)) {
        this.lockedMidi = this.tuning.strings[0];
      }
      this.targetMidi = this.lockedMidi;
    } else {
      this.lockedMidi = -1;
      this.targetMidi = -1;
    }
    return this.tuning;
  }

  /**
   * Enable or disable noisy-room string locking (optionally pinning a specific string MIDI note).
   * @param {boolean} on
   * @param {number} [midi]
   */
  setLock(on, midi) {
    this.lockString = Boolean(on);
    if (this.lockString) {
      if (typeof midi === "number" && Number.isFinite(midi) && midi >= 0) {
        this.lockedMidi = midi;
      } else if (this.targetMidi >= 0) {
        this.lockedMidi = this.targetMidi;
      } else if (this.lockedMidi < 0) {
        this.lockedMidi = this.tuning.strings[0];
      }
      this.targetMidi = this.lockedMidi;
    } else {
      this.lockedMidi = -1;
    }
    return { locked: this.lockString, lockedMidi: this.lockedMidi };
  }

  /** Reset median window, EMA damping, and unlocked target highlight (e.g. on silence/stop). */
  reset() {
    this.recent = [];
    this.smoothCents = 0;
    this.targetMidi = this.lockString ? this.lockedMidi : -1;
  }

  /**
   * Feed a raw detected pitch frequency (Hz) and concert pitch reference (`a4`, default 440 Hz).
   * @param {number} freq
   * @param {number} [a4]
   * @returns {TunerReading|null}
   */
  feed(freq, a4 = 440) {
    if (!Number.isFinite(freq) || freq <= 0) return null;
    this.recent.push(freq);
    if (this.recent.length > 5) this.recent.shift();
    const sorted = [...this.recent].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];

    let chosen = -1;
    let nearCents = 999;
    if (this.lockString && this.lockedMidi >= 0) {
      chosen = this.lockedMidi;
      nearCents = 1200 * Math.log2(med / midiToFreq(chosen, a4));
    } else if (this.tuning.strings.length) {
      const nearest = this.tuning.strings.reduce(
        (best, m) => (Math.abs(Math.log2(med / midiToFreq(m, a4))) < Math.abs(Math.log2(med / midiToFreq(best, a4))) ? m : best),
        this.tuning.strings[0]
      );
      const diff = 1200 * Math.log2(med / midiToFreq(nearest, a4));
      if (Math.abs(diff) < 120) {
        chosen = nearest;
        nearCents = diff;
      }
    }

    const n = noteFromFreq(med, a4);
    const useTarget = chosen >= 0;
    const rawCents = useTarget ? nearCents : n.cents;
    this.smoothCents = this.recent.length < 2 ? rawCents : this.smoothCents * 0.72 + rawCents * 0.28;
    const cents = Math.round(this.smoothCents);
    const good = Math.abs(cents) <= 3;
    const name = useTarget ? SHARP_NOTES[((chosen % 12) + 12) % 12] : n.name;
    const octave = useTarget ? Math.floor(chosen / 12) - 1 : n.octave;
    this.targetMidi = useTarget ? chosen : -1;

    return {
      freq: med,
      midi: useTarget ? chosen : n.midi,
      targetMidi: this.targetMidi,
      locked: this.lockString,
      lockedMidi: this.lockedMidi,
      name,
      octave,
      rawCents,
      smoothCents: this.smoothCents,
      cents,
      good,
      direction: good ? "in-tune" : cents < 0 ? "low" : "high",
      leds: tunerLeds(this.smoothCents)
    };
  }
}
