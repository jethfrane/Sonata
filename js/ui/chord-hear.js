// @ts-check
// Unified chord playback for Chart View, Song Peek, Stage, Song Bank, and Chord Finder.
// Loaded lazily on first chord tap / Chord Finder open so the first-load bundle stays lean.
import { describeChord, voicings, pianoVoicing } from "../core/chords.js";
import { TUNINGS } from "../core/tunings.js";
import { piano, pluck, playChord, preloadSamples } from "../audio.js";

/** @typedef {"guitar"|"piano"|"ukulele"} ChartVoice */
/** @typedef {"guitar"|"piano"|"ukulele"|"bass"|"arpeggio"} HearVoice */
const VOICE_KEY = "sonata_chart_voice";
const VALID = new Set(["guitar", "piano", "ukulele"]);

/** @type {import("../audio.js").Voice[]} */
let active = [];

/** @returns {ChartVoice} */
export function getChartVoice() {
  try {
    const v = localStorage.getItem(VOICE_KEY) || "guitar";
    return /** @type {ChartVoice} */ (VALID.has(v) ? v : "guitar");
  } catch { return "guitar"; }
}

/** @param {ChartVoice} voice */
export function setChartVoice(voice) {
  if (!VALID.has(voice)) return;
  try { localStorage.setItem(VOICE_KEY, voice); } catch { /* ignore */ }
  preloadSamples(voice === "ukulele" ? "uke" : voice);
}

/** Stop any ringing chord notes so rapid tapping never muddies. */
export function stopChordAudio() {
  for (const v of active) v.stop(0.1);
  active = [];
}

/**
 * Play a chord directly using realistic multi-samples (no modal popup).
 * Supports chart voices ("guitar"|"piano"|"ukulele") plus Chord Finder voices ("bass"|"arpeggio").
 * @param {string} name
 * @param {HearVoice} [voice]
 * @param {{ shapeIndex?: number }} [opts]
 */
export function hearChord(name, voice = getChartVoice(), opts = {}) {
  const d = describeChord(name);
  if (!d) return false;
  stopChordAudio();
  if (voice === "piano") {
    const pv = pianoVoicing(d.name);
    if (pv) {
      active.push(piano(pv.bass, 0.64, 0));
      pv.notes.forEach((m, i) => active.push(piano(m, i === pv.notes.length - 1 ? 0.6 : 0.52, (i + 1) * 0.016)));
    } else {
      active.push(playChord(d.pcs, "piano", d.bassPc));
    }
    return true;
  }
  if (voice === "bass") {
    const pv = pianoVoicing(d.name);
    if (pv) active.push(pluck(pv.bass - 12, "bass", 0.78));
    return Boolean(pv);
  }
  const tun = voice === "ukulele" ? TUNINGS.ukulele.strings : TUNINGS.guitar.strings;
  const idx = Math.max(0, Math.floor(opts.shapeIndex || 0));
  const vs = voicings(d.name, tun, { max: Math.max(1, idx + 1) });
  const v = vs[Math.min(idx, vs.length - 1)];
  if (!v) {
    active.push(playChord(d.pcs, "guitar", d.bassPc));
    return true;
  }
  let n = 0;
  const step = voice === "arpeggio" ? 0.14 : 0.024;
  v.frets.forEach((f, i) => {
    if (f < 0) return;
    const vel = Math.max(0.54, 0.74 - n * 0.024);
    active.push(pluck(tun[i] + f, voice === "ukulele" ? "uke" : "guitar", vel, n * step));
    n++;
  });
  return true;
}

/**
 * Attach direct-play single-tap + long-press/right-click diagram fallback on `.ch` elements.
 * @param {HTMLElement|null} container
 * @param {{ canPlay?: () => boolean, onDiagram?: (chord: string) => void }} [o]
 */
export function bindChordTaps(container, o = {}) {
  if (!container || container.dataset.chordBound === "1") return;
  container.dataset.chordBound = "1";
  const canPlay = o.canPlay || (() => true);
  let pressTimer = /** @type {ReturnType<typeof setTimeout>|null} */ (null);
  let longFired = false;

  const cancelPress = () => { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } };
  const chordFrom = (/** @type {EventTarget|null} */ target) => {
    if (!canPlay()) return null;
    const el = /** @type {HTMLElement|null} */ (target instanceof Element ? target.closest(".ch") : null);
    if (!el) return null;
    const name = (el.textContent || "").trim();
    return name ? { el, name } : null;
  };
  const pulse = (/** @type {HTMLElement} */ el) => {
    el.classList.remove("ringing");
    void el.offsetWidth;
    el.classList.add("ringing");
    setTimeout(() => el.classList.remove("ringing"), 380);
  };

  container.addEventListener("pointerdown", (e) => {
    longFired = false;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const hit = chordFrom(e.target);
    if (!hit || !o.onDiagram) return;
    cancelPress();
    pressTimer = setTimeout(() => {
      longFired = true;
      o.onDiagram?.(hit.name);
    }, 450);
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) {
    container.addEventListener(ev, cancelPress, { passive: true });
  }
  container.addEventListener("click", (e) => {
    if (longFired) { longFired = false; e.preventDefault(); return; }
    const hit = chordFrom(e.target);
    if (!hit) return;
    e.stopPropagation();
    pulse(hit.el);
    hearChord(hit.name);
  });
  container.addEventListener("contextmenu", (e) => {
    const hit = chordFrom(e.target);
    if (!hit || !o.onDiagram) return;
    e.preventDefault();
    cancelPress();
    o.onDiagram(hit.name);
  });
}
