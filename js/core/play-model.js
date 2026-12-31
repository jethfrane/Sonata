// @ts-check
// Pure zero-DOM PlaySession model: chord builder note pinning, semitone transpose clamping,
// vocal warm-up MIDI patterns, highlight resolution, and fretboard pattern stepping.
import {
  SCALES,
  mod12,
  noteName,
  prefersFlats,
  keyFromTonic,
  parseChord,
  diatonicChords,
  chordInfo,
  identifyChord,
  transposeChord
} from "./music.js";
import { SCALES_DEF, DEFAULT_FRETS, getScaleDef, patternMeta, relativeOf } from "./scales.js";
import { getTuning, normalizeTuningId, displayOrder } from "./tunings.js";

/** @typedef {import("./music.js").Key} Key */
/** @typedef {import("./tunings.js").TuningId} TuningId */
/** @typedef {"piano"|"guitar"} PlayerName */
/** @typedef {"piano"|"guitar"|"tuner"|"metronome"} PlayInstrument */

export const PIANO_LOW = 48;  // C3
export const PIANO_HIGH = 83; // B5
/** @type {PlayInstrument[]} */
export const PLAY_INSTS = ["piano", "guitar", "tuner", "metronome"];

/**
 * Pure stateful model for the Play screen (Piano, Fretboard, Tuner, Metronome).
 * Zero DOM dependencies so every interaction rule is unit-testable in Node.
 */
export class PlaySession {
  constructor() {
    /** @type {PlayInstrument} */
    this.inst = "piano";
    /** @type {TuningId} */
    this.tuningId = "guitar";
    /** @type {string|null} key value like "9:minor" or null to follow song key */
    this.pickedKey = null;
    this.sustain = true;
    this.players = {
      piano: { chord: /** @type {string|null} */ (null), type: "song", build: false, custom: /** @type {string[]} */ ([]) },
      guitar: { chord: /** @type {string|null} */ (null), type: "song", build: false, custom: /** @type {string[]} */ ([]) }
    };
    this.built = {
      piano: /** @type {number[]} */ ([]),
      guitar: /** @type {Map<number, number>} */ (new Map())
    };
    this.fbScale = {
      mode: /** @type {"scales"|"chords"} */ ("scales"),
      id: "minor-pentatonic",
      pos: -1,
      labels: /** @type {"notes"|"degrees"} */ ("notes")
    };
  }

  /** @param {string} name */
  setInstrument(name) {
    const want = name === "fretboard" ? "guitar" : name;
    if (!PLAY_INSTS.includes(/** @type {PlayInstrument} */ (want))) return false;
    this.inst = /** @type {PlayInstrument} */ (want);
    return true;
  }

  /** @param {any} id @returns {TuningId} */
  setTuning(id) {
    const next = normalizeTuningId(id, this.tuningId);
    if (next !== this.tuningId) {
      this.tuningId = next;
      this.built.guitar.clear();
    }
    return this.tuningId;
  }

  /** Resolve active key: explicit pickedKey override, else the active song's shapeKey. @param {Key} songKey */
  effectiveKey(songKey) {
    if (this.pickedKey) {
      const [r, m] = this.pickedKey.split(":");
      return keyFromTonic(Number(r), /** @type {"major"|"minor"} */ (m === "minor" ? "minor" : "major"));
    }
    return songKey;
  }

  /** Sorted pinned MIDI notes for Build chord mode. @param {PlayerName} name */
  builtMidis(name) {
    return name === "piano"
      ? [...this.built.piano].sort((a, b) => a - b)
      : [...this.built.guitar.values()].sort((a, b) => a - b);
  }

  /**
   * Toggle a pinned note in Build chord mode.
   * Piano pins/unpins MIDI notes; guitar pins at most one fret per display string index.
   * @param {PlayerName} name
   * @param {number} midi
   * @param {number} [stringIdx]
   */
  toggleBuiltNote(name, midi, stringIdx) {
    if (name === "piano") {
      const clamped = Math.max(PIANO_LOW, Math.min(PIANO_HIGH, Math.round(midi)));
      const idx = this.built.piano.indexOf(clamped);
      if (idx >= 0) this.built.piano.splice(idx, 1);
      else {
        this.built.piano.push(clamped);
        this.built.piano.sort((a, b) => a - b);
      }
      return this.builtMidis("piano");
    }
    const si = Number(stringIdx);
    if (Number.isFinite(si) && si >= 0) {
      if (this.built.guitar.get(si) === midi) this.built.guitar.delete(si);
      else this.built.guitar.set(si, midi);
    }
    return this.builtMidis("guitar");
  }

  /** @param {PlayerName} name */
  clearBuilt(name) {
    if (name === "piano") this.built.piano = [];
    else this.built.guitar.clear();
  }

  /** Pre-populate Build chord notes from a named chord so the user can tweak notes immediately. @param {PlayerName} name @param {string} chord */
  seedBuiltFromChord(name, chord) {
    const info = chordInfo(chord);
    if (!info || !info.pcs.length) return;
    if (name === "piano") {
      /** @type {number[]} */
      const out = [];
      const bassPc = info.bassPc !== null ? info.bassPc : info.rootPc;
      let b = 48 + bassPc;
      if (b < PIANO_LOW) b += 12;
      out.push(b);
      let prev = 59;
      for (const pc of info.pcs) {
        let m = 60 + pc;
        while (m <= prev) m += 12;
        if (m <= PIANO_HIGH && !out.includes(m)) {
          out.push(m);
          prev = m;
        }
      }
      this.built.piano = out.sort((a, b) => a - b);
    } else {
      this.built.guitar.clear();
      const tun = displayOrder(this.tuningId);
      const pcs = new Set(info.pcs);
      tun.forEach((open, si) => {
        for (let f = 0; f <= 4; f++) {
          if (pcs.has(mod12(open + f))) {
            this.built.guitar.set(si, open + f);
            break;
          }
        }
      });
    }
  }

  /** @param {PlayerName} name @param {Key} songKey */
  identifyBuilt(name, songKey) {
    const midis = this.builtMidis(name);
    if (!midis.length) return null;
    return identifyChord(midis, prefersFlats(this.effectiveKey(songKey)));
  }

  /** Parse and append one or more typed chords (e.g. `"D/F#"` or `"G D Em C"`). @param {PlayerName} name @param {string} raw */
  addTypedChords(name, raw) {
    const tokens = String(raw || "").trim().split(/[\s,]+/).filter(Boolean);
    /** @type {string[]} */
    const added = [];
    /** @type {string|null} */
    let lastValid = null;
    const p = this.players[name];
    for (const tok of tokens) {
      const clean = tok.replace(/♯/g, "#").replace(/♭/g, "b");
      const fixed = clean.charAt(0).toUpperCase() + clean.slice(1);
      const info = chordInfo(fixed);
      if (info) {
        if (!p.custom.includes(info.name)) p.custom.push(info.name);
        added.push(info.name);
        lastValid = info.name;
      }
    }
    if (lastValid) {
      p.build = false;
      p.chord = lastValid;
    }
    return { added, lastValid };
  }

  /**
   * Transpose built notes, active chord, or picked key by `delta` semitones with range clamping.
   * @param {PlayerName} name
   * @param {number} delta
   * @param {Key} songKey
   * @param {string[]} [availableChords]
   * @param {number} [frets]
   */
  stepSemitone(name, delta, songKey, availableChords = [], frets = DEFAULT_FRETS) {
    const p = this.players[name];
    const k = this.effectiveKey(songKey);
    if (p.build && this.builtMidis(name).length) {
      if (name === "piano") {
        this.built.piano = [...new Set(this.built.piano.map((m) => Math.max(PIANO_LOW, Math.min(PIANO_HIGH, m + delta))))].sort((a, b) => a - b);
      } else {
        const tun = displayOrder(this.tuningId);
        const next = new Map();
        for (const [si, m] of this.built.guitar.entries()) {
          const f = (m + delta) - tun[si];
          next.set(si, f >= 0 && f <= frets ? m + delta : m);
        }
        this.built.guitar = next;
      }
      return { kind: /** @type {const} */ ("built"), midis: this.builtMidis(name) };
    }
    if (p.chord) {
      const parsed = parseChord(p.chord);
      const next = parsed ? transposeChord(parsed, delta, prefersFlats(k)) : "";
      if (next && chordInfo(next)) {
        if (!availableChords.includes(next) && !p.custom.includes(next)) p.custom.push(next);
        p.chord = next;
        return { kind: /** @type {const} */ ("chord"), chord: next };
      }
    }
    const nextTonic = mod12(k.tonic + delta);
    this.pickedKey = `${nextTonic}:${k.mode}`;
    const nk = this.effectiveKey(songKey);
    const tonicChord = diatonicChords(nk)[0]?.name || null;
    return { kind: /** @type {const} */ ("key"), key: nk, tonicChord };
  }

  /**
   * Compute a 1–3–5–8–5–3–1 vocal warm-up MIDI sequence in a comfortable vocal register (F3–F#4 root).
   * @param {PlayerName} name
   * @param {Key} songKey
   * @returns {number[]}
   */
  warmupMidis(name, songKey) {
    const p = this.players[name];
    const k = this.effectiveKey(songKey);
    let rootPc = k.tonic;
    let minor = k.mode === "minor";
    const built = this.builtMidis(name);
    if (p.build && built.length) {
      const id = identifyChord(built, prefersFlats(k));
      const info = id ? chordInfo(id) : null;
      if (info) {
        rootPc = info.rootPc;
        minor = info.pcs.includes(mod12(rootPc + 3)) && !info.pcs.includes(mod12(rootPc + 4));
      } else {
        rootPc = mod12(built[0]);
      }
    } else if (p.chord) {
      const info = chordInfo(p.chord);
      if (info) {
        rootPc = info.rootPc;
        minor = info.pcs.includes(mod12(rootPc + 3)) && !info.pcs.includes(mod12(rootPc + 4));
      }
    }
    let base = 60 + mod12(rootPc);
    if (base > 66) base -= 12;
    const third = minor ? 3 : 4;
    return [0, third, 7, 12, 7, third, 0].map((semi) => base + semi);
  }

  /**
   * Resolve what pitch classes, MIDI notes, root/bass, and enharmonic spelling should be highlighted.
   * @param {PlayerName} name
   * @param {Key} songKey
   */
  resolveHighlight(name, songKey) {
    const key = this.effectiveKey(songKey);
    const p = this.players[name];
    if (p.build) {
      const bm = this.builtMidis(name);
      const flats = prefersFlats(key);
      const id = identifyChord(bm, flats);
      const info = id ? chordInfo(id) : null;
      const pcs = new Set(bm.map((m) => mod12(m)));
      const root = info ? info.rootPc : (bm.length ? mod12(bm[0]) : -1);
      const bass = info && info.bassPc !== null ? info.bassPc : (bm.length > 1 && mod12(bm[0]) !== root ? mod12(bm[0]) : -1);
      return {
        mode: /** @type {const} */ ("build"),
        pcs,
        midis: new Set(bm),
        stringMap: name === "guitar" ? this.built.guitar : null,
        root,
        bass,
        flats,
        chordName: id || null,
        scaleId: null
      };
    }
    if (p.chord) {
      const info = chordInfo(p.chord);
      const c = parseChord(p.chord);
      const flats = c ? c.root.includes("b") || c.bass.includes("b") || (!c.root.includes("#") && prefersFlats(key)) : false;
      return {
        mode: /** @type {const} */ ("chord"),
        pcs: new Set(info ? info.pcs : []),
        midis: null,
        stringMap: null,
        root: info ? info.rootPc : -1,
        bass: info && info.bassPc !== null ? info.bassPc : -1,
        flats,
        chordName: p.chord,
        scaleId: null
      };
    }
    if (name === "guitar") {
      const def = getScaleDef(this.fbScale.id);
      const isMinorScale = def.iv.includes(3) && !def.iv.includes(4);
      const scaleFlats = prefersFlats({
        root: noteName(key.tonic, prefersFlats(key)),
        tonic: key.tonic,
        mode: isMinorScale ? "minor" : "major",
        name: key.name
      });
      const pcs = def.iv.map((i) => mod12(key.tonic + i));
      return {
        mode: /** @type {const} */ ("fb-scale"),
        pcs: new Set(pcs),
        midis: null,
        stringMap: null,
        root: key.tonic,
        bass: -1,
        flats: scaleFlats,
        chordName: null,
        scaleId: def.id
      };
    }
    const pcs = SCALES[key.mode].map((i) => mod12(key.tonic + i));
    return {
      mode: /** @type {const} */ ("scale"),
      pcs: new Set(pcs),
      midis: null,
      stringMap: null,
      root: key.tonic,
      bass: -1,
      flats: prefersFlats(key),
      chordName: null,
      scaleId: null
    };
  }

  /**
   * Compute fretboard pattern metadata and display-order cell sets for the active scale & tuning.
   * @param {Key} songKey
   * @param {number} [frets]
   */
  patternInfo(songKey, frets = DEFAULT_FRETS) {
    const lowFirst = getTuning(this.tuningId).strings;
    const n = lowFirst.length;
    const list = patternMeta(this.effectiveKey(songKey).tonic, this.fbScale.id, lowFirst, frets);
    if (this.fbScale.pos < 0 || this.fbScale.pos >= list.length) {
      return { list, active: null, cells: null, octCells: null };
    }
    const m = list[this.fbScale.pos];
    /** @type {Set<string>} */
    const cells = new Set();
    for (const k of m.cells) {
      const [sLow, f] = k.split(":").map(Number);
      cells.add(`${n - 1 - sLow}:${f}`);
    }
    /** @type {Set<string>} */
    const octCells = new Set();
    for (const k of m.octaveRepeatSet) {
      const [sLow, f] = k.split(":").map(Number);
      octCells.add(`${n - 1 - sLow}:${f}`);
    }
    return { list, active: m, cells, octCells };
  }

  /**
   * Step forward (+1) or backward (-1) through the looping fretboard patterns (Pattern 5 -> Pattern 1).
   * @param {1|-1} dir
   * @param {Key} songKey
   * @param {number} [frets]
   */
  stepPattern(dir, songKey, frets = DEFAULT_FRETS) {
    const meta = this.patternInfo(songKey, frets);
    const total = meta.list.length;
    if (this.fbScale.pos < 0) {
      this.fbScale.pos = dir > 0 ? 0 : Math.max(0, total - 1);
    } else if (meta.active) {
      this.fbScale.pos = dir > 0 ? meta.active.nextIdx : meta.active.prevIdx;
    }
    this.fbScale.mode = "scales";
    this.players.guitar.chord = null;
    this.players.guitar.build = false;
    return this.fbScale.pos;
  }

  /** @param {number} pos */
  setPattern(pos) {
    this.fbScale.pos = pos;
    this.fbScale.mode = "scales";
    this.players.guitar.chord = null;
    this.players.guitar.build = false;
    return this.fbScale.pos;
  }

  /** @param {"scales"|"chords"} mode @param {string|null} [fallbackChord] */
  setFretboardMode(mode, fallbackChord = null) {
    const next = mode === "chords" ? "chords" : "scales";
    this.fbScale.mode = next;
    if (next === "scales") {
      this.players.guitar.chord = null;
      this.players.guitar.build = false;
    } else if (!this.players.guitar.chord && !this.players.guitar.build && fallbackChord) {
      this.players.guitar.chord = fallbackChord;
    }
    return this.fbScale.mode;
  }

  /** Jump to the relative major/minor scale (e.g. A Minor Pentatonic <-> C Major Pentatonic). @param {Key} songKey */
  jumpRelativeScale(songKey) {
    const rel = relativeOf(this.effectiveKey(songKey).tonic, this.fbScale.id);
    if (!rel) return null;
    this.fbScale.id = rel.id;
    this.fbScale.pos = -1;
    const def = getScaleDef(rel.id);
    this.pickedKey = `${rel.rootPc}:${def.iv.includes(3) && !def.iv.includes(4) ? "minor" : "major"}`;
    this.players.guitar.chord = null;
    this.players.guitar.build = false;
    return rel;
  }

  /**
   * Apply scale/root URL query params (e.g. `/play/guitar?root=A&scale=minor-pentatonic`).
   * @param {string} search
   */
  applyScaleQuery(search) {
    const q = new URLSearchParams(search || "");
    const qs = q.get("scale");
    if (qs && SCALES_DEF.some((s) => s.id === qs)) {
      this.fbScale.id = qs;
      this.fbScale.mode = "scales";
    }
    const qr = q.get("root");
    if (qr) {
      const map = /** @type {Record<string, number>} */ ({ c: 0, "c#": 1, db: 1, d: 2, "d#": 3, eb: 3, e: 4, f: 5, "f#": 6, gb: 6, g: 7, "g#": 8, ab: 8, a: 9, "a#": 10, bb: 10, b: 11 });
      const pc = map[qr.trim().toLowerCase()];
      if (pc !== undefined) {
        const def = getScaleDef(this.fbScale.id);
        this.pickedKey = `${pc}:${def.iv.includes(3) && !def.iv.includes(4) ? "minor" : "major"}`;
      }
    }
  }

  /**
   * Restore persisted state from saved raw values.
   * @param {{ tuning?: string|null, fbScale?: any, inst?: string|null, sustain?: string|boolean|null, players?: any }} saved
   */
  hydrate(saved = {}) {
    if (saved.tuning) this.tuningId = normalizeTuningId(saved.tuning, "guitar");
    if (saved.fbScale && typeof saved.fbScale === "object") {
      if (saved.fbScale.id && SCALES_DEF.some((s) => s.id === saved.fbScale.id)) this.fbScale.id = saved.fbScale.id;
      if (saved.fbScale.labels === "degrees" || saved.fbScale.labels === "notes") this.fbScale.labels = saved.fbScale.labels;
      if (saved.fbScale.mode === "scales" || saved.fbScale.mode === "chords") this.fbScale.mode = saved.fbScale.mode;
    }
    if (saved.inst) this.setInstrument(saved.inst);
    if (saved.sustain !== undefined && saved.sustain !== null) {
      this.sustain = typeof saved.sustain === "boolean" ? saved.sustain : saved.sustain !== "0";
    }
    if (saved.players && typeof saved.players === "object") {
      for (const k of /** @type {const} */ (["piano", "guitar"])) {
        const sp = saved.players[k];
        if (!sp) continue;
        this.players[k].type = String(sp.type || "song");
        this.players[k].chord = sp.chord || null;
        this.players[k].custom = Array.isArray(sp.custom) ? sp.custom.filter((x) => typeof x === "string" && chordInfo(x)) : [];
      }
    }
    if (this.players.guitar.chord) this.fbScale.mode = "chords";
  }
}
