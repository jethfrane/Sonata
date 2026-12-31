// @ts-check
// Pure musician Click Track schema, chart parser, MD cue formatter, and look-ahead audio engine.
// Zero DOM imports at module level so Node unit tests import it cleanly.
import { audio, addPanSupport, setBusPan, scheduleWoodblock, scheduleCueChime } from "../audio.js";

/** @typedef {"4/4"|"3/4"|"6/8"|"2/4"} ClickSig */
/** @typedef {"quarter"|"eighth"|"triplet"} ClickSub */
/** @typedef {"normal"|"half-time"|"double-time"|"build"|"breakdown"} ClickFeel */
/** @typedef {"1234"|"123go"|"none"} ClickCountIn */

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
 *   type: "start"|"stop"|"countin"|"beat"|"section"|"cue"|"done",
 *   sectionIndex: number,
 *   section: ClickSection|null,
 *   bar: number,
 *   totalBars: number,
 *   beat: number,
 *   beatsInBar: number,
 *   accent: "strong"|"medium"|"weak"|"sub",
 *   cueText?: string,
 *   isCountIn?: boolean
 * }} ClickEvent
 */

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

    // Markdown section header (`## Verse 1`), bracketed `[Chorus]`, or plain `Intro:`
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

    // Directive line (`> Half-time`, `> Drums in`, `> 8 bars`, `> 3/4`, `> 128 bpm`)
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
      // Keep only musical call-out words in the spoken cue (strip pure meta tokens like "8 bars", "3/4", "120 bpm")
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

/**
 * Look-ahead audio-clock Click Track engine with subdivisions, count-in,
 * 1-bar-ahead spoken MD voice cues (plus Web Audio chime fallback), and optional IEM L/R split.
 */
export class ClickTrackEngine {
  /** @param {Partial<ClickTrack>} [initial] */
  constructor(initial) {
    /** @type {ClickTrack} */
    this.track = normalizeClickTrack(initial || {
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
    this.volume = 0.7;
    this.running = false;
    this.inCountIn = false;
    this.sectionIndex = 0;
    this.barInSection = 0; // 0-indexed
    this.beatInBar = 0;
    this.nextTime = 0;
    /** @type {ReturnType<typeof setInterval>|undefined} */
    this.timer = undefined;
    /** @type {Set<ReturnType<typeof setTimeout>>} */
    this.pendingTimers = new Set();
    /** @type {Set<(ev: ClickEvent) => void>} */
    this.listeners = new Set();
    /** @type {GainNode|null} */
    this.clickBus = null;
    /** @type {StereoPannerNode|null} */
    this.clickPan = null;
    /** @type {GainNode|null} */
    this.cueBus = null;
    /** @type {StereoPannerNode|null} */
    this.cuePan = null;
    this.cuedKey = "";
  }

  /** @param {Partial<ClickTrack>} raw */
  load(raw) {
    this.track = normalizeClickTrack(raw);
    this.syncPan();
    return this.track;
  }

  /** @param {(ev: ClickEvent) => void} fn */
  onEvent(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** @param {ClickEvent} ev */
  emit(ev) {
    this.listeners.forEach((fn) => fn(ev));
  }

  ensureBuses() {
    const ac = audio();
    if (!ac) return null;
    if (!this.clickBus) {
      this.clickBus = ac.createGain();
      this.clickBus.gain.value = 1;
      this.clickPan = addPanSupport(this.clickBus, this.track.panSplit ? -1 : 0);
    }
    if (!this.cueBus) {
      this.cueBus = ac.createGain();
      this.cueBus.gain.value = 1;
      this.cuePan = addPanSupport(this.cueBus, this.track.panSplit ? 1 : 0);
    }
    this.syncPan();
    return ac;
  }

  syncPan() {
    setBusPan(this.clickPan, this.track.panSplit ? -1 : 0);
    setBusPan(this.cuePan, this.track.panSplit ? 1 : 0);
  }

  /** @param {string} phrase @param {number} whenSec */
  scheduleCueCall(phrase, whenSec) {
    if (!phrase) return;
    const ac = audio();
    const offsetMs = Math.max(0, whenSec * 1000);
    // Optional pitched chime routed to cue bus (+1 right in IEM split mode)
    if (ac && this.cueBus && (this.track.chimeCue || !this.speechSupported())) {
      const t = ac.currentTime + Math.max(0, whenSec);
      scheduleCueChime(ac, this.cueBus, t, 880, Math.min(0.32, this.volume * 0.36));
    }
    const id = setTimeout(() => {
      this.pendingTimers.delete(id);
      if (!this.running) return;
      if (this.track.voiceCues) this.speak(phrase);
      this.emit({
        type: "cue",
        sectionIndex: this.sectionIndex,
        section: this.track.sections[this.sectionIndex] || null,
        bar: this.barInSection + 1,
        totalBars: this.track.sections[this.sectionIndex]?.bars || 0,
        beat: this.beatInBar,
        beatsInBar: 4,
        accent: "strong",
        cueText: phrase
      });
    }, offsetMs);
    this.pendingTimers.add(id);
  }

  speechSupported() {
    return typeof window !== "undefined" && typeof window.speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";
  }

  /** @param {string} text */
  speak(text) {
    if (!text || !this.speechSupported()) return false;
    try {
      const ss = window.speechSynthesis;
      ss.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.08;
      u.pitch = 1.0;
      u.volume = Math.min(1, Math.max(0.2, this.volume));
      ss.speak(u);
      return true;
    } catch {
      return false;
    }
  }

  /** @param {number} [fromSectionIndex] */
  start(fromSectionIndex = 0) {
    if (!this.track.sections.length) return false;
    const ac = this.ensureBuses();
    if (!ac || this.running) return false;
    this.running = true;
    this.sectionIndex = Math.max(0, Math.min(this.track.sections.length - 1, fromSectionIndex));
    this.barInSection = 0;
    this.beatInBar = 0;
    this.inCountIn = this.track.countIn !== "none";
    this.cuedKey = "";
    this.nextTime = ac.currentTime + 0.06;
    this.emit({
      type: "start",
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
      this.scheduleCueCall(phrase, 0.02);
    } else if (this.track.sections[this.sectionIndex]) {
      this.scheduleCueCall(cuePhrase(this.track.sections[this.sectionIndex]), 0.02);
    }
    this.timer = setInterval(() => this.schedule(), 25);
    this.schedule();
    return true;
  }

  stop() {
    this.running = false;
    this.inCountIn = false;
    this.cuedKey = "";
    clearInterval(this.timer);
    this.timer = undefined;
    this.pendingTimers.forEach((id) => clearTimeout(id));
    this.pendingTimers.clear();
    if (this.speechSupported()) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    this.emit({
      type: "stop",
      sectionIndex: this.sectionIndex,
      section: this.track.sections[this.sectionIndex] || null,
      bar: this.barInSection + 1,
      totalBars: this.track.sections[this.sectionIndex]?.bars || 0,
      beat: 0,
      beatsInBar: CLICK_SIG_META[this.track.sig].beats,
      accent: "weak"
    });
  }

  /** @param {number} [fromSectionIndex] */
  toggle(fromSectionIndex = 0) {
    if (this.running) {
      this.stop();
      return false;
    }
    return this.start(fromSectionIndex);
  }

  /** Jump immediately to the start of a section while playing. @param {number} idx */
  jumpToSection(idx) {
    const clamped = Math.max(0, Math.min(this.track.sections.length - 1, idx));
    this.sectionIndex = clamped;
    this.barInSection = 0;
    this.beatInBar = 0;
    this.inCountIn = false;
    this.cuedKey = "";
    if (this.running) {
      const sec = this.track.sections[clamped];
      if (sec) this.scheduleCueCall(cuePhrase(sec), 0.01);
    }
  }

  schedule() {
    const ac = audio();
    if (!ac || !this.clickBus || !this.running) return;
    while (this.nextTime < ac.currentTime + 0.12) {
      const sec = this.track.sections[this.sectionIndex];
      if (!sec) {
        this.stop();
        this.emit({ type: "done", sectionIndex: 0, section: null, bar: 0, totalBars: 0, beat: 0, beatsInBar: 4, accent: "weak" });
        return;
      }

      const sigMeta = CLICK_SIG_META[this.inCountIn ? this.track.sig : sec.sig] || CLICK_SIG_META["4/4"];
      const bpm = this.inCountIn ? this.track.bpm : (sec.bpm || this.track.bpm);
      const beatDur = sigMeta.compound ? 60 / bpm / 3 : 60 / bpm;
      const b = this.beatInBar;
      const feel = sec.feel || "normal";

      // Accent shaping per section feel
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

      scheduleWoodblock(ac, this.clickBus, this.nextTime, accent, beatVol);

      // Subdivision clicks (`eighth` or `triplet`, plus gentle 8ths during `double-time` feel)
      if (!this.inCountIn) {
        const subMode = sec.sub === "quarter" && feel === "double-time" ? "eighth" : sec.sub;
        const subDiv = subMode === "triplet" ? 3 : subMode === "eighth" ? 2 : 1;
        if (subDiv > 1 && !(feel === "breakdown" && b > 0)) {
          const subVol = beatVol * (feel === "build" ? 0.85 : 0.68);
          for (let k = 1; k < subDiv; k++) {
            scheduleWoodblock(ac, this.clickBus, this.nextTime + (beatDur * k) / subDiv, "sub", subVol);
          }
        }
      }

      // 1-bar-ahead MD call when entering the last bar of the current section (or last beat of count-in!)
      if (!this.inCountIn && b === 0 && this.barInSection === sec.bars - 1) {
        const nextSec = this.track.sections[this.sectionIndex + 1];
        const key = `${this.sectionIndex}:${this.barInSection}`;
        if (nextSec && this.cuedKey !== key) {
          this.cuedKey = key;
          const whenSec = Math.max(0, this.nextTime - ac.currentTime);
          this.scheduleCueCall(cuePhrase(nextSec), whenSec);
        }
      }

      // Visual event dispatch synced to the audio clock
      const evSec = sec;
      const evIdx = this.sectionIndex;
      const evBar = this.barInSection + 1;
      const evCountIn = this.inCountIn;
      const evBeats = sigMeta.beats;
      const delay = Math.max(0, (this.nextTime - ac.currentTime) * 1000);
      const tid = setTimeout(() => {
        this.pendingTimers.delete(tid);
        if (!this.running) return;
        this.emit({
          type: evCountIn ? "countin" : b === 0 && evBar === 1 ? "section" : "beat",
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
      this.pendingTimers.add(tid);

      // Advance counters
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
              // Stop scheduling new bars, let final beat flash, then emit stop + done.
              clearInterval(this.timer);
              this.timer = undefined;
              const endDelay = Math.max(0, (this.nextTime - ac.currentTime) * 1000);
              const doneId = setTimeout(() => {
                this.pendingTimers.delete(doneId);
                if (!this.running) return;
                this.stop();
                this.emit({ type: "done", sectionIndex: 0, section: null, bar: 0, totalBars: 0, beat: 0, beatsInBar: 4, accent: "weak" });
              }, endDelay);
              this.pendingTimers.add(doneId);
              return;
            }
          }
        }
      }
    }
  }
}
