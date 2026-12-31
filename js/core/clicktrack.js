// @ts-check
// Backward-compatible facade over js/core/rhythm.js + browser Web Audio adapter.
import { createRhythmAdapter } from "../audio.js";
import { RhythmTransport } from "./rhythm.js";

export {
  CLICK_SIGS,
  CLICK_SUBS,
  CLICK_FEELS,
  CLICK_COUNT_INS,
  CLICK_SIG_META,
  TIME_SIGNATURES,
  makeClickId,
  normalizeClickSection,
  normalizeClickTrack,
  buildClickTrackFromChart,
  cuePhrase,
  RhythmTransport
} from "./rhythm.js";

/** @typedef {import("./rhythm.js").ClickSig} ClickSig */
/** @typedef {import("./rhythm.js").ClickSub} ClickSub */
/** @typedef {import("./rhythm.js").ClickFeel} ClickFeel */
/** @typedef {import("./rhythm.js").ClickCountIn} ClickCountIn */
/** @typedef {import("./rhythm.js").ClickSection} ClickSection */
/** @typedef {import("./rhythm.js").ClickTrack} ClickTrack */
/** @typedef {import("./rhythm.js").ClickEvent} ClickEvent */

/**
 * Backward-compatible ClickTrackEngine delegating to RhythmTransport in "track" mode.
 */
export class ClickTrackEngine {
  /** @param {Partial<ClickTrack>} [initial] */
  constructor(initial) {
    this._transport = new RhythmTransport(createRhythmAdapter(), initial);
  }

  get track() { return this._transport.track; }
  set track(v) { this._transport.track = v; }

  get volume() { return this._transport.volume; }
  set volume(v) { this._transport.setVolume(v); }

  get running() { return this._transport.mode === "track"; }

  /** @param {Partial<ClickTrack>} raw */
  load(raw) { return this._transport.loadTrack(raw); }

  /** @param {(ev: ClickEvent) => void} fn */
  onEvent(fn) { return this._transport.onEvent(fn); }

  syncPan() { this._transport.syncPan(); }

  /** @param {number} [fromSectionIndex] */
  start(fromSectionIndex = 0) { return this._transport.start("track", fromSectionIndex); }

  stop() { this._transport.stop(); }

  /** @param {number} [fromSectionIndex] */
  toggle(fromSectionIndex = 0) { return this._transport.toggle("track", fromSectionIndex); }

  /** @param {number} idx */
  jumpToSection(idx) { this._transport.jumpToSection(idx); }
}
