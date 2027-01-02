// @ts-check
// Unified zero-DOM Rhythm & Transport module: time signatures, Click Track schema,
// chart parser, MD cue formatter, tap tempo, ref-counted wake-lock coordination,
// and look-ahead audio-clock scheduler behind an injectable adapter seam.

/** @typedef {"4/4"|"3/4"|"6/8"|"2/4"} ClickSig */
/** @typedef {"quarter"|"eighth"|"triplet"} ClickSub */
/** @typedef {"normal"|"half-time"|"double-time"|"build"|"breakdown"} ClickFeel */
/** @typedef {"1234"|"123go"|"none"} ClickCountIn */
/** @typedef {"idle"|"click"|"track"} TransportMode */
/** @typedef {"strong"|"medium"|"weak"|"sub"} BeatAccent */

/**
 * @typedef {{
 *   id: string,
 *   beats: number,
 *   accents: number[]
 * }} TimeSignatureDef
 */

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   cue?: string,
 *   bars: number,
 *   sig: ClickSig,
 *   bpm?: number,
 *   sub: ClickSub,
 *   feel?: ClickFeel
 * }} ClickSection
 */

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   bpm: number,
 *   sig: ClickSig,
 *   countIn: ClickCountIn,
 *   voiceCues: boolean,
 *   chimeCue: boolean,
 *   panSplit: boolean,
 *   sections: ClickSection[]
 * }} ClickTrack
 */

/**
 * @typedef {{
 *   type: "start"|"stop"|"countin"|"beat"|"section"|"cue"|"done"|"state",
 *   mode?: TransportMode,
 *   bpm?: number,
 *   sig?: TimeSignatureDef,
 *   sectionIndex: number,
 *   section: ClickSection|null,
 *   bar: number,
 *   totalBars: number,
 *   beat: number,
 *   beatsInBar: number,
 *   accent: BeatAccent,
 *   cueText?: string,
 *   isCountIn?: boolean
 * }} ClickEvent
 */

/**
 * @typedef {{
 *   now?: () => number,
 *   perfNow?: () => number,
 *   setInterval?: (fn: () => void, ms: number) => any,
 *   clearInterval?: (id: any) => void,
 *   setTimeout?: (fn: () => void, ms: number) => any,
 *   clearTimeout?: (id: any) => void
 * }} ClockPort
 */

/**
 * @typedef {{
 *   ensure?: () => boolean,
 *   currentTime?: () => number,
 *   click?: (time: number, accent: BeatAccent, volume: number) => void,
 *   chime?: (time: number, freq: number, volume: number) => void,
 *   setPan?: (clickPan: number, cuePan: number) => void
 * }} AudioPort
 */

/**
 * @typedef {{
 *   supported?: () => boolean,
 *   speak?: (text: string, opts?: { rate?: number, pitch?: number, volume?: number }) => boolean,
 *   cancel?: () => void
 * }} SpeechPort
 */

/**
 * @typedef {{
 *   acquire?: () => any,
 *   release?: () => any,
 *   request?: (type?: string) => Promise<{ release?: () => any, addEventListener?: (ev: string, fn: () => void) => void }|null>
 * }} WakeLockPort
 */

/**
 * @typedef {{
 *   clock?: ClockPort,
 *   audio?: AudioPort,
 *   speech?: SpeechPort,
 *   wakeLock?: WakeLockPort
 * }} RhythmAdapter
 */

/** @type {TimeSignatureDef[]} */
export const TIME_SIGNATURES = [
  { id: "2/4", beats: 2, accents: [0] },
  { id: "3/4", beats: 3, accents: [0] },
  { id: "4/4", beats: 4, accents: [0] },
  { id: "5/4", beats: 5, accents: [0, 3] },
  { id: "6/8", beats: 6, accents: [0, 3] },
  { id: "12/8", beats: 12, accents: [0, 3, 6, 9] }
];

/** @type {ClickSig[]} */
export const CLICK_SIGS = ["4/4", "3/4", "6/8", "2/4"];
/** @type {ClickSub[]} */
export const CLICK_SUBS = ["quarter", "eighth", "triplet"];
/** @type {ClickFeel[]} */
export const CLICK_FEELS = ["normal", "half-time", "double-time", "build", "breakdown"];
/** @type {ClickCountIn[]} */
export const CLICK_COUNT_INS = ["1234", "123go", "none"];

/** @type {Record<ClickSig, { beats: number, accents: number[], compound: boolean }>} */
export const CLICK_SIG_META = {
  "2/4": { beats: 2, accents: [0], compound: false },
  "3/4": { beats: 3, accents: [0], compound: false },
  "4/4": { beats: 4, accents: [0], compound: false },
  "6/8": { beats: 6, accents: [0, 3], compound: true }
};

let seq = 0;
/** @param {string} [prefix] */
export function makeClickId(prefix = "ct") {
  seq = (seq + 1) % 100000;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}

/** @param {any} v @param {ClickSig} [fallback] @returns {ClickSig} */
function validSig(v, fallback = "4/4") {
  const s = String(v || "").trim();
  return CLICK_SIGS.includes(/** @type {ClickSig} */ (s)) ? /** @type {ClickSig} */ (s) : fallback;
}

/** @param {any} v @returns {ClickSub} */
function validSub(v) {
  const s = String(v || "").trim().toLowerCase();
  return CLICK_SUBS.includes(/** @type {ClickSub} */ (s)) ? /** @type {ClickSub} */ (s) : "quarter";
}

/** @param {any} v @returns {ClickFeel} */
function validFeel(v) {
  const s = String(v || "").trim().toLowerCase().replace(/\s+/g, "-");
  return CLICK_FEELS.includes(/** @type {ClickFeel} */ (s)) ? /** @type {ClickFeel} */ (s) : "normal";
}

/** @param {any} v @returns {ClickCountIn} */
function validCountIn(v) {
  const s = String(v || "").trim().toLowerCase();
  return CLICK_COUNT_INS.includes(/** @type {ClickCountIn} */ (s)) ? /** @type {ClickCountIn} */ (s) : "1234";
}

/** @param {any} v @param {number} [fallback] */
function clampBpm(v, fallback = 90) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return Math.min(300, Math.max(30, Math.round(fallback) || 90));
  return Math.min(300, Math.max(30, n));
}

/** @param {any} v @param {number} [fallback] */
function clampBars(v, fallback = 4) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(64, n);
}

/**
 * Normalize a single section entry.
 * @param {any} raw
 * @param {ClickSig} [fallbackSig]
 * @param {number} [idx]
 * @returns {ClickSection}
 */
export function normalizeClickSection(raw, fallbackSig = "4/4", idx = 0) {
  const o = raw && typeof raw === "object" ? raw : {};
  const name = String(o.name || `Section ${idx + 1}`).trim().slice(0, 48) || `Section ${idx + 1}`;
  const cue = typeof o.cue === "string" ? o.cue.trim().slice(0, 80) : "";
  const bpmRaw = o.bpm !== undefined && o.bpm !== null && o.bpm !== "" ? clampBpm(o.bpm) : undefined;
  const feel = o.feel ? validFeel(o.feel) : "normal";
  /** @type {ClickSection} */
  const out = {
    id: typeof o.id === "string" && o.id.trim() ? o.id.trim().slice(0, 40) : makeClickId("sec"),
    name,
    bars: clampBars(o.bars, 4),
    sig: validSig(o.sig, fallbackSig),
    sub: validSub(o.sub),
    feel
  };
  if (cue) out.cue = cue;
  if (bpmRaw !== undefined) out.bpm = bpmRaw;
  return out;
}

/**
 * Normalize a full ClickTrack object safely (zero throws on missing/corrupt fields).
 * @param {any} raw
 * @returns {ClickTrack}
 */
export function normalizeClickTrack(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const bpm = clampBpm(o.bpm, 90);
  const sig = validSig(o.sig, "4/4");
  const sectionsRaw = Array.isArray(o.sections) ? o.sections.slice(0, 64) : [];
  return {
    id: typeof o.id === "string" && o.id.trim() ? o.id.trim().slice(0, 48) : makeClickId("ct"),
    name: String(o.name || "Click Track").trim().slice(0, 64) || "Click Track",
    bpm,
    sig,
    countIn: validCountIn(o.countIn),
    voiceCues: o.voiceCues !== false,
    chimeCue: o.chimeCue !== false,
    panSplit: Boolean(o.panSplit),
    sections: sectionsRaw.map((sec, idx) => normalizeClickSection(sec, sig, idx))
  };
}

/** Infer default bar count for a typical worship/pop song section name. @param {string} name */
function defaultBarsForSection(name) {
  const low = name.toLowerCase();
  if (/intro|outro|tag|turnaround|ending|pre[- ]?chorus/.test(low)) return 4;
  if (/verse|chorus|bridge|interlude|instrumental|solo|refrain|vamp/.test(low)) return 8;
  return 4;
}

/** Extract feel hint from a cue/directive string. @param {string} text @returns {ClickFeel|null} */
function detectFeel(text) {
  const low = text.toLowerCase();
  if (/half[- ]?time/.test(low)) return "half-time";
  if (/double[- ]?time/.test(low)) return "double-time";
  if (/break\s*down|strips?\s+back|soft|keys\s+only|pad\s+only|a\s*cappella/.test(low)) return "breakdown";
  if (/build|crescendo|swell|big|drums?\s+in|full\s+band/.test(low)) return "build";
  if (/\bnormal\b|straight|groove/.test(low)) return "normal";
  return null;
}

/**
 * Parse a Sonata chart body (`## Intro`, `## Verse 1`, `> Half-time`, etc.) into a ClickTrack.
 * @param {string} body
 * @param {number} [bpm]
 * @param {string} [sig]
 * @param {string} [name]
 * @returns {ClickTrack}
 */
export function buildClickTrackFromChart(body, bpm = 90, sig = "4/4", name = "Song Click Track") {
  const baseSig = validSig(sig, "4/4");
  const baseBpm = clampBpm(bpm, 90);
  const lines = String(body || "").split(/\r?\n/);
  /** @type {ClickSection[]} */
  const sections = [];
  /** @type {ClickSection|null} */
  let current = null;

  const pushCurrent = () => {
    if (current) {
      sections.push(current);
      current = null;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const mdMatch = line.match(/^#{1,4}\s+(.+)$/);
    const brMatch = line.match(/^\[([A-Za-z][A-Za-z0-9 \-/'()]{0,40})\]$/);
    const colMatch = line.match(/^(intro|verse|pre[- ]?chorus|chorus|bridge|tag|outro|interlude|instrumental|solo|vamp|ending|refrain)(?:\s*\d+[a-z]?)?\s*:$/i);

    const headerRaw = mdMatch ? mdMatch[1] : brMatch ? brMatch[1] : colMatch ? line.replace(/:$/, "") : "";
    if (headerRaw) {
      pushCurrent();
      const cleaned = headerRaw.replace(/\(\s*\d+:\d+\s*\)|\[\s*\d+:\d+\s*\]/g, "").trim();
      const barsMatch = cleaned.match(/\b(\d{1,2})\s*bars?\b/i);
      const sigMatch = cleaned.match(/\b(4\/4|3\/4|6\/8|2\/4)\b/);
      const title = cleaned.replace(/\s*\(\s*\d{1,2}\s*bars?\s*\)\s*/gi, "").trim() || "Section";
      const feel = detectFeel(title) || "normal";
      current = normalizeClickSection({
        id: makeClickId("sec"),
        name: title,
        bars: barsMatch ? clampBars(barsMatch[1], 4) : defaultBarsForSection(title),
        sig: sigMatch ? validSig(sigMatch[1], baseSig) : baseSig,
        sub: "quarter",
        feel
      }, baseSig, sections.length);
      continue;
    }

    if (line.startsWith(">")) {
      const note = line.replace(/^>+\s*/, "").trim();
      if (!note) continue;
      if (!current) {
        current = normalizeClickSection({
          id: makeClickId("sec"),
          name: "Intro",
          bars: 4,
          sig: baseSig,
          sub: "quarter",
          feel: "normal"
        }, baseSig, sections.length);
      }
      const barsMatch = note.match(/\b(\d{1,2})\s*bars?\b/i);
      if (barsMatch) current.bars = clampBars(barsMatch[1], current.bars);
      const sigMatch = note.match(/\b(4\/4|3\/4|6\/8|2\/4)\b/);
      if (sigMatch) current.sig = validSig(sigMatch[1], current.sig);
      const bpmMatch = note.match(/\b(\d{2,3})\s*bpm\b/i);
      if (bpmMatch) current.bpm = clampBpm(bpmMatch[1], baseBpm);
      const feel = detectFeel(note);
      if (feel) current.feel = feel;
      if (/\beighth|8th\b/i.test(note)) current.sub = "eighth";
      else if (/\btriplet\b/i.test(note)) current.sub = "triplet";
      const spoken = note
        .replace(/\b\d{1,2}\s*bars?\b/gi, "")
        .replace(/\b(4\/4|3\/4|6\/8|2\/4)\b/g, "")
        .replace(/\b\d{2,3}\s*bpm\b/gi, "")
        .replace(/[,;·|\s]{2,}/g, ", ")
        .replace(/^[,;·|\s-]+|[,;·|\s-]+$/g, "")
        .trim();
      if (spoken && (!feel || spoken.toLowerCase().replace(/\s+/g, "-") !== feel)) {
        current.cue = current.cue ? `${current.cue}, ${spoken}`.slice(0, 80) : spoken.slice(0, 80);
      }
    }
  }
  pushCurrent();

  if (!sections.length) {
    sections.push(
      normalizeClickSection({ name: "Intro", bars: 4, sig: baseSig, sub: "quarter", feel: "normal" }, baseSig, 0),
      normalizeClickSection({ name: "Verse 1", bars: 8, sig: baseSig, sub: "quarter", feel: "normal" }, baseSig, 1),
      normalizeClickSection({ name: "Chorus", bars: 8, sig: baseSig, sub: "quarter", feel: "build" }, baseSig, 2)
    );
  }

  return normalizeClickTrack({
    id: makeClickId("ct"),
    name,
    bpm: baseBpm,
    sig: baseSig,
    countIn: "1234",
    voiceCues: true,
    chimeCue: true,
    panSplit: false,
    sections
  });
}

/**
 * Create a spoken MD phrase for either the count-in or an upcoming section.
 * @param {ClickSection|null} section
 * @param {ClickCountIn} [countIn]
 * @returns {string}
 */
export function cuePhrase(section, countIn) {
  if (countIn) {
    if (countIn === "123go") return "1, 2, 3, go";
    if (countIn === "1234") return "1, 2, 3, 4";
    return "";
  }
  if (!section) return "";
  const parts = [section.name.trim()];
  const feel = section.feel && section.feel !== "normal" ? section.feel.replace("-", " ") : "";
  const cue = (section.cue || "").trim();
  if (cue) {
    if (feel && !cue.toLowerCase().includes(feel)) parts.push(feel);
    if (cue.toLowerCase() !== section.name.trim().toLowerCase()) parts.push(cue);
  } else if (feel) {
    parts.push(feel);
  }
  return parts.filter(Boolean).join(", ");
}

/** Default starter track when none is supplied. */
function defaultTrack() {
  return normalizeClickTrack({
    name: "New Click Track",
    bpm: 90,
    sig: "4/4",
    countIn: "1234",
    voiceCues: true,
    chimeCue: true,
    panSplit: false,
    sections: [
      { id: makeClickId("sec"), name: "Intro", bars: 4, sig: "4/4", sub: "quarter", feel: "normal" },
      { id: makeClickId("sec"), name: "Verse 1", bars: 8, sig: "4/4", sub: "quarter", feel: "normal" },
      { id: makeClickId("sec"), name: "Chorus", bars: 8, sig: "4/4", sub: "eighth", feel: "build" }
    ]
  });
}

/**
 * Unified zero-DOM Rhythm & Transport engine governing both simple Metronome ("click")
 * and structured Musician Click Tracks ("track") with mutual exclusion, tap tempo,
 * stereo IEM L/R split, MD voice cues + chime fallback, and ref-counted WakeLock.
 */
export class RhythmTransport {
  /**
   * @param {RhythmAdapter} [adapter]
   * @param {Partial<ClickTrack>} [initialTrack]
   */
  constructor(adapter = {}, initialTrack) {
    /** @type {Required<ClockPort>} */
    this._clock = {
      now: adapter.clock?.now || (() => (adapter.audio?.currentTime ? adapter.audio.currentTime() : 0)),
      perfNow: adapter.clock?.perfNow || (() => (typeof performance !== "undefined" ? performance.now() : Date.now())),
      setInterval: adapter.clock?.setInterval || ((fn, ms) => setInterval(fn, ms)),
      clearInterval: adapter.clock?.clearInterval || ((id) => clearInterval(id)),
      setTimeout: adapter.clock?.setTimeout || ((fn, ms) => setTimeout(fn, ms)),
      clearTimeout: adapter.clock?.clearTimeout || ((id) => clearTimeout(id))
    };
    /** @type {Required<AudioPort>} */
    this._audio = {
      ensure: adapter.audio?.ensure || (() => true),
      currentTime: adapter.audio?.currentTime || (() => this._clock.now()),
      click: adapter.audio?.click || (() => {}),
      chime: adapter.audio?.chime || (() => {}),
      setPan: adapter.audio?.setPan || (() => {})
    };
    /** @type {Required<SpeechPort>} */
    this._speech = {
      supported: adapter.speech?.supported || (() => false),
      speak: adapter.speech?.speak || (() => false),
      cancel: adapter.speech?.cancel || (() => {})
    };
    /** @type {WakeLockPort} */
    this._wakeLock = adapter.wakeLock || {};

    /** @type {TransportMode} */
    this.mode = "idle";
    this.bpm = 90;
    /** @type {TimeSignatureDef} */
    this.sig = TIME_SIGNATURES[2];
    this.volume = 0.7;
    /** @type {ClickTrack} */
    this.track = initialTrack ? normalizeClickTrack(initialTrack) : defaultTrack();
    this.bpm = this.track.bpm;

    this.inCountIn = false;
    this.sectionIndex = 0;
    this.barInSection = 0;
    this.beatInBar = 0;
    this.nextTime = 0;
    this.cuedKey = "";
    /** @type {any} */
    this._timer = undefined;
    /** @type {Set<any>} */
    this._pendingTimers = new Set();
    /** @type {Set<(ev: ClickEvent) => void>} */
    this._listeners = new Set();
    /** @type {number[]} */
    this._taps = [];
    /** @type {Set<string>} */
    this._wakeOwners = new Set();
    /** @type {boolean} */
    this._wakeHeld = false;
    /** @type {any} */
    this._wakeSentinel = null;
  }

  get running() {
    return this.mode !== "idle";
  }

  /** Snapshot of transport state for subscribers & tests. */
  get state() {
    return {
      mode: this.mode,
      running: this.running,
      bpm: this.bpm,
      sig: this.sig,
      volume: this.volume,
      track: this.track,
      sectionIndex: this.sectionIndex,
      bar: this.barInSection + 1,
      totalBars: this.mode === "track" ? (this.track.sections[this.sectionIndex]?.bars || 0) : 0,
      beat: this.beatInBar,
      inCountIn: this.inCountIn,
      wakeLockOwners: [...this._wakeOwners]
    };
  }

  /** @param {(ev: ClickEvent) => void} fn */
  onEvent(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  /** @param {ClickEvent} ev */
  _emit(ev) {
    this._listeners.forEach((fn) => fn(ev));
  }

  _emitState() {
    this._emit({
      type: "state",
      mode: this.mode,
      bpm: this.bpm,
      sig: this.sig,
      sectionIndex: this.sectionIndex,
      section: this.mode === "track" ? (this.track.sections[this.sectionIndex] || null) : null,
      bar: this.barInSection + 1,
      totalBars: this.mode === "track" ? (this.track.sections[this.sectionIndex]?.bars || 0) : 0,
      beat: this.beatInBar,
      beatsInBar: this.mode === "track" ? CLICK_SIG_META[this.track.sig].beats : this.sig.beats,
      accent: "weak",
      isCountIn: this.inCountIn
    });
  }

  /** @param {number} bpm */
  setBpm(bpm) {
    const next = clampBpm(bpm, this.bpm);
    this.bpm = next;
    this.track.bpm = next;
    this._emitState();
    return this.bpm;
  }

  /** @param {string|number} id */
  setSignature(id) {
    this.sig = TIME_SIGNATURES.find((s) => s.id === id || s.beats === Number(id)) || TIME_SIGNATURES[2];
    if (this.mode === "click") this.beatInBar = 0;
    if (CLICK_SIGS.includes(/** @type {ClickSig} */ (this.sig.id))) {
      this.track.sig = /** @type {ClickSig} */ (this.sig.id);
    }
    this._emitState();
    return this.sig;
  }

  /** @param {number} v */
  setVolume(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return this.volume;
    this.volume = Math.min(1, Math.max(0, n));
    return this.volume;
  }

  /** Enable or disable spoken MD voice cues live without stopping playback. @param {boolean} enabled */
  setVoiceCuesEnabled(enabled) {
    const next = Boolean(enabled);
    this.track.voiceCues = next;
    if (!next) { try { this._speech.cancel(); } catch { /* ignore */ } }
    this._emitState();
    return next;
  }

  /** Tap tempo; returns the updated BPM once at least two recent taps are recorded. */
  tap() {
    const t = this._clock.perfNow();
    this._taps = this._taps.filter((x) => t - x < 2500);
    this._taps.push(t);
    if (this._taps.length < 2) return null;
    const gaps = this._taps.slice(1).map((x, i) => x - this._taps[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    if (avg <= 0) return null;
    return this.setBpm(60000 / avg);
  }

  /** @param {Partial<ClickTrack>} raw */
  loadTrack(raw) {
    this.track = normalizeClickTrack(raw);
    if (this.mode !== "click") {
      this.bpm = this.track.bpm;
    }
    if (this.mode === "track") {
      this.syncPan();
    }
    this._emitState();
    return this.track;
  }

  syncPan() {
    if (this.mode === "click") {
      this._audio.setPan(0, 0);
      return;
    }
    const split = Boolean(this.track.panSplit);
    this._audio.setPan(split ? -1 : 0, split ? 1 : 0);
  }

  /**
   * Ref-counted wake lock acquisition: requests the underlying screen wake lock on 0 -> 1.
   * @param {string} [owner]
   */
  acquireWakeLock(owner = "default") {
    const key = String(owner || "default");
    const wasEmpty = this._wakeOwners.size === 0;
    this._wakeOwners.add(key);
    if (wasEmpty || !this._wakeHeld) {
      this._requestUnderlyingWakeLock();
    }
    return this._wakeOwners.size;
  }

  /**
   * Ref-counted wake lock release: releases the underlying screen wake lock only when count hits 0.
   * @param {string} [owner]
   */
  releaseWakeLock(owner = "default") {
    const key = String(owner || "default");
    this._wakeOwners.delete(key);
    if (this._wakeOwners.size === 0 && this._wakeHeld) {
      this._releaseUnderlyingWakeLock();
    }
    return this._wakeOwners.size;
  }

  /** Re-request the underlying wake lock (e.g. after returning to a visible tab) if any owners remain. */
  reacquireWakeLock() {
    if (this._wakeOwners.size > 0) {
      this._requestUnderlyingWakeLock();
    }
  }

  _requestUnderlyingWakeLock() {
    if (this._wakeHeld) return;
    this._wakeHeld = true;
    try {
      if (typeof this._wakeLock.acquire === "function") {
        const res = this._wakeLock.acquire();
        if (res && typeof res.catch === "function") {
          res.catch(() => { this._wakeHeld = false; });
        }
      } else if (typeof this._wakeLock.request === "function") {
        const p = this._wakeLock.request("screen");
        if (p && typeof p.then === "function") {
          p.then((sentinel) => {
            if (this._wakeOwners.size === 0) {
              try { sentinel?.release?.(); } catch { /* ignore */ }
              this._wakeHeld = false;
              this._wakeSentinel = null;
              return;
            }
            this._wakeSentinel = sentinel;
            sentinel?.addEventListener?.("release", () => {
              this._wakeSentinel = null;
              this._wakeHeld = false;
            });
          }).catch(() => {
            this._wakeHeld = false;
            this._wakeSentinel = null;
          });
        }
      }
    } catch {
      this._wakeHeld = false;
      this._wakeSentinel = null;
    }
  }

  _releaseUnderlyingWakeLock() {
    this._wakeHeld = false;
    try {
      if (typeof this._wakeLock.release === "function") {
        const res = this._wakeLock.release();
        if (res && typeof res.catch === "function") res.catch(() => {});
      }
      if (this._wakeSentinel) {
        const s = this._wakeSentinel;
        this._wakeSentinel = null;
        const res = s.release?.();
        if (res && typeof res.catch === "function") res.catch(() => {});
      }
    } catch {
      this._wakeSentinel = null;
    }
  }

  /** @param {string} phrase @param {number} whenSec */
  _scheduleCueCall(phrase, whenSec) {
    if (!phrase) return;
    const offset = Math.max(0, whenSec);
    if (this.track.chimeCue || !this._speech.supported()) {
      const t = this._clock.now() + offset;
      this._audio.chime(t, 880, Math.min(0.32, this.volume * 0.36));
    }
    const id = this._clock.setTimeout(() => {
      this._pendingTimers.delete(id);
      if (this.mode !== "track") return;
      if (this.track.voiceCues) {
        this._speech.speak(phrase, { rate: 1.08, pitch: 1.0, volume: Math.min(1, Math.max(0.2, this.volume)) });
      }
      this._emit({
        type: "cue",
        mode: "track",
        bpm: this.bpm,
        sig: this.sig,
        sectionIndex: this.sectionIndex,
        section: this.track.sections[this.sectionIndex] || null,
        bar: this.barInSection + 1,
        totalBars: this.track.sections[this.sectionIndex]?.bars || 0,
        beat: this.beatInBar,
        beatsInBar: CLICK_SIG_META[this.track.sections[this.sectionIndex]?.sig || this.track.sig].beats,
        accent: "strong",
        cueText: phrase
      });
    }, offset * 1000);
    this._pendingTimers.add(id);
  }

  /**
   * Start playback in either simple `"click"` mode or structured `"track"` mode.
   * Automatically enforces mutual exclusion between `"click"` and `"track"`.
   * @param {"click"|"track"} [mode]
   * @param {number} [fromSection]
   */
  start(mode = "click", fromSection = 0) {
    if (mode === "track" && !this.track.sections.length) return false;
    if (this.running) {
      if (this.mode === mode) return false;
      this.stop();
    }
    if (!this._audio.ensure()) return false;

    this.mode = mode;
    const now = this._clock.now();
    this.nextTime = now + 0.06;

    if (mode === "click") {
      this._audio.setPan(0, 0);
      this.beatInBar = 0;
      this.inCountIn = false;
      this._emit({
        type: "start",
        mode: "click",
        bpm: this.bpm,
        sig: this.sig,
        sectionIndex: 0,
        section: null,
        bar: 1,
        totalBars: 0,
        beat: 0,
        beatsInBar: this.sig.beats,
        accent: "strong"
      });
      this._timer = this._clock.setInterval(() => this.schedule(), 25);
      this.schedule();
      return true;
    }

    // Track mode
    this.syncPan();
    this.acquireWakeLock("clicktrack");
    this.sectionIndex = Math.max(0, Math.min(this.track.sections.length - 1, fromSection));
    this.barInSection = 0;
    this.beatInBar = 0;
    this.inCountIn = this.track.countIn !== "none";
    this.cuedKey = "";
    this._emit({
      type: "start",
      mode: "track",
      bpm: this.track.bpm,
      sig: this.sig,
      sectionIndex: this.sectionIndex,
      section: this.track.sections[this.sectionIndex] || null,
      bar: 1,
      totalBars: this.track.sections[this.sectionIndex]?.bars || 0,
      beat: 0,
      beatsInBar: CLICK_SIG_META[this.track.sig].beats,
      accent: "strong",
      isCountIn: this.inCountIn
    });
    if (this.inCountIn) {
      const phrase = cuePhrase(null, this.track.countIn);
      this._scheduleCueCall(phrase, 0.02);
    } else if (this.track.sections[this.sectionIndex]) {
      this._scheduleCueCall(cuePhrase(this.track.sections[this.sectionIndex]), 0.02);
    }
    this._timer = this._clock.setInterval(() => this.schedule(), 25);
    this.schedule();
    return true;
  }

  stop() {
    const prevMode = this.mode;
    this.mode = "idle";
    this.inCountIn = false;
    this.cuedKey = "";
    if (this._timer !== undefined) {
      this._clock.clearInterval(this._timer);
      this._timer = undefined;
    }
    this._pendingTimers.forEach((id) => this._clock.clearTimeout(id));
    this._pendingTimers.clear();
    this.beatInBar = 0;
    if (prevMode === "track") {
      try { this._speech.cancel(); } catch { /* ignore */ }
      this.releaseWakeLock("clicktrack");
    }
    this._emit({
      type: "stop",
      mode: prevMode,
      bpm: this.bpm,
      sig: this.sig,
      sectionIndex: this.sectionIndex,
      section: prevMode === "track" ? (this.track.sections[this.sectionIndex] || null) : null,
      bar: this.barInSection + 1,
      totalBars: prevMode === "track" ? (this.track.sections[this.sectionIndex]?.bars || 0) : 0,
      beat: 0,
      beatsInBar: prevMode === "track" ? CLICK_SIG_META[this.track.sig].beats : this.sig.beats,
      accent: "weak"
    });
  }

  /**
   * Toggle playback in `mode`. Switching modes automatically stops the other mode first.
   * @param {"click"|"track"} [mode]
   * @param {number} [fromSection]
   */
  toggle(mode = "click", fromSection = 0) {
    if (this.running && this.mode === mode) {
      this.stop();
      return false;
    }
    return this.start(mode, fromSection);
  }

  /** Jump immediately to the start of a section while in track mode (or cue it when idle). @param {number} idx */
  jumpToSection(idx) {
    if (!this.track.sections.length) return;
    const clamped = Math.max(0, Math.min(this.track.sections.length - 1, idx));
    this.sectionIndex = clamped;
    this.barInSection = 0;
    this.beatInBar = 0;
    this.inCountIn = false;
    this.cuedKey = "";
    if (this.mode === "track") {
      const sec = this.track.sections[clamped];
      if (sec) this._scheduleCueCall(cuePhrase(sec), 0.01);
    }
  }

  /** Look-ahead scheduler tick (120ms horizon on the audio clock). */
  schedule() {
    if (!this.running) return;
    const now = this._clock.now();
    if (this.mode === "click") {
      const per = this.sig.id.endsWith("/8") ? 60 / this.bpm / 3 : 60 / this.bpm;
      while (this.nextTime < now + 0.12) {
        const b = this.beatInBar % this.sig.beats;
        /** @type {"strong"|"medium"|"weak"} */
        const accent = b === 0 ? "strong" : this.sig.accents.includes(b) ? "medium" : "weak";
        this._audio.click(this.nextTime, accent, this.volume);
        const delay = Math.max(0, (this.nextTime - now) * 1000);
        const beatsInBar = this.sig.beats;
        const id = this._clock.setTimeout(() => {
          this._pendingTimers.delete(id);
          if (this.mode !== "click") return;
          this._emit({
            type: "beat",
            mode: "click",
            bpm: this.bpm,
            sig: this.sig,
            sectionIndex: 0,
            section: null,
            bar: 1,
            totalBars: 0,
            beat: b,
            beatsInBar,
            accent
          });
        }, delay);
        this._pendingTimers.add(id);
        this.nextTime += per;
        this.beatInBar = (this.beatInBar + 1) % this.sig.beats;
      }
      return;
    }

    // Track mode look-ahead scheduler
    while (this.nextTime < now + 0.12) {
      const sec = this.track.sections[this.sectionIndex];
      if (!sec) {
        this.stop();
        this._emit({ type: "done", mode: "idle", sectionIndex: 0, section: null, bar: 0, totalBars: 0, beat: 0, beatsInBar: 4, accent: "weak" });
        return;
      }

      const sigMeta = CLICK_SIG_META[this.inCountIn ? this.track.sig : sec.sig] || CLICK_SIG_META["4/4"];
      const bpm = this.inCountIn ? this.track.bpm : (sec.bpm || this.track.bpm);
      const beatDur = sigMeta.compound ? 60 / bpm / 3 : 60 / bpm;
      const b = this.beatInBar;
      const feel = sec.feel || "normal";

      /** @type {"strong"|"medium"|"weak"} */
      let accent = b === 0 ? "strong" : sigMeta.accents.includes(b) ? "medium" : "weak";
      let beatVol = this.volume;
      if (!this.inCountIn) {
        if (feel === "breakdown") {
          beatVol *= b === 0 ? 0.72 : 0.42;
          if (b > 0) accent = "weak";
        } else if (feel === "build") {
          const progress = sec.bars > 1 ? this.barInSection / (sec.bars - 1) : 1;
          beatVol *= 0.62 + 0.42 * progress;
        } else if (feel === "half-time" && !sigMeta.compound && sigMeta.beats === 4 && b === 2) {
          accent = "medium";
        }
      }

      this._audio.click(this.nextTime, accent, beatVol);

      if (!this.inCountIn) {
        const subMode = sec.sub === "quarter" && feel === "double-time" ? "eighth" : sec.sub;
        const subDiv = subMode === "triplet" ? 3 : subMode === "eighth" ? 2 : 1;
        if (subDiv > 1 && !(feel === "breakdown" && b > 0)) {
          const subVol = beatVol * (feel === "build" ? 0.85 : 0.68);
          for (let k = 1; k < subDiv; k++) {
            this._audio.click(this.nextTime + (beatDur * k) / subDiv, "sub", subVol);
          }
        }
      }

      // 1-bar-ahead MD call when entering the last bar of the current section
      if (!this.inCountIn && b === 0 && this.barInSection === sec.bars - 1) {
        const nextSec = this.track.sections[this.sectionIndex + 1];
        const key = `${this.sectionIndex}:${this.barInSection}`;
        if (nextSec && this.cuedKey !== key) {
          this.cuedKey = key;
          const whenSec = Math.max(0, this.nextTime - now);
          this._scheduleCueCall(cuePhrase(nextSec), whenSec);
        }
      }

      const evSec = sec;
      const evIdx = this.sectionIndex;
      const evBar = this.barInSection + 1;
      const evCountIn = this.inCountIn;
      const evBeats = sigMeta.beats;
      const delay = Math.max(0, (this.nextTime - now) * 1000);
      const tid = this._clock.setTimeout(() => {
        this._pendingTimers.delete(tid);
        if (this.mode !== "track") return;
        this._emit({
          type: evCountIn ? "countin" : b === 0 && evBar === 1 ? "section" : "beat",
          mode: "track",
          bpm,
          sig: this.sig,
          sectionIndex: evIdx,
          section: evSec,
          bar: evBar,
          totalBars: evSec.bars,
          beat: b,
          beatsInBar: evBeats,
          accent,
          isCountIn: evCountIn
        });
      }, delay);
      this._pendingTimers.add(tid);

      this.nextTime += beatDur;
      this.beatInBar++;
      if (this.beatInBar >= sigMeta.beats) {
        this.beatInBar = 0;
        if (this.inCountIn) {
          this.inCountIn = false;
        } else {
          this.barInSection++;
          if (this.barInSection >= sec.bars) {
            this.barInSection = 0;
            this.sectionIndex++;
            if (this.sectionIndex >= this.track.sections.length) {
              if (this._timer !== undefined) {
                this._clock.clearInterval(this._timer);
                this._timer = undefined;
              }
              const endDelay = Math.max(0, (this.nextTime - now) * 1000);
              const doneId = this._clock.setTimeout(() => {
                this._pendingTimers.delete(doneId);
                if (this.mode !== "track") return;
                this.stop();
                this._emit({ type: "done", mode: "idle", sectionIndex: 0, section: null, bar: 0, totalBars: 0, beat: 0, beatsInBar: 4, accent: "weak" });
              }, endDelay);
              this._pendingTimers.add(doneId);
              return;
            }
          }
        }
      }
    }
  }
}
