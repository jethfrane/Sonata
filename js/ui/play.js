// @ts-check
import { $, $$, esc } from "./dom.js";
import { t } from "./i18n.js";
import { store, app, shapeKey, renderOptions, tick } from "./ctx.js";
import { uniqueChords } from "../core/chart.js";
import { mod12, noteName, prefersFlats, keyFromTonic, keyShort, pretty, diatonicChords, CHORD_TYPES, chordsForKey, chordInfo, identifyChord, DEGREE_FROM_SEMITONES, INTERVAL_LABELS } from "../core/music.js";
import { SCALES_DEF, DEFAULT_FRETS, getScaleDef, degreeLabel, formula, relativeOf } from "../core/scales.js";
import { TUNINGS, TUNING_IDS, getTuning, displayOrder } from "../core/tunings.js";
import { PlaySession, PIANO_LOW, PIANO_HIGH } from "../core/play-model.js";
import { piano, pluck, playChord, preloadSamples } from "../audio.js";
import { initTuner, setTuning, renderTunerStrings, stopTuner } from "./tuner.js";
import { openChordSheet } from "./sheets-lazy.js";

export { TUNINGS };

const FRETS = DEFAULT_FRETS;

/**
 * Computer keyboard → MIDI note map for playing the virtual piano directly from a laptop/desktop keyboard.
 * Middle row (A..') plays white keys C4..F5; top row (W E T Y U O P) plays black keys; bottom row (Z..M) plays C3..B3.
 * @type {Record<string, number>}
 */
export const KEY_TO_MIDI = {
  a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71,
  k: 72, o: 73, l: 74, p: 75, ";": 76, "'": 77,
  z: 48, x: 50, c: 52, v: 53, b: 55, n: 57, m: 59
};

/** Short computer key hint shown on C4–E5 keys when note labels are enabled. @type {Record<number, string>} */
const MIDI_TO_KBD = {
  60: "A", 61: "W", 62: "S", 63: "E", 64: "D", 65: "F", 66: "T", 67: "G", 68: "Y", 69: "H", 70: "U", 71: "J",
  72: "K", 73: "O", 74: "L", 75: "P", 76: ";"
};

const session = new PlaySession();
let pianoCentered = false;
/** @type {ReturnType<typeof setTimeout>|null} */
let fbScaleTimer = null;

export const currentInstrument = () => session.inst;

export function playKey() {
  return session.effectiveKey(shapeKey(store.active()));
}

function activeBoxMeta() {
  return session.patternInfo(shapeKey(store.active()), FRETS);
}

function scrollToActivePattern() {
  requestAnimationFrame(() => {
    const zoneEl = /** @type {HTMLElement|null} */ (document.querySelector("#fretboard .fb-zone") || document.querySelector("#fretboard .fc.on:not(.dim)"));
    const scroller = zoneEl?.closest(".fretboard-scroll");
    if (zoneEl && scroller && scroller.scrollWidth > scroller.clientWidth + 8) {
      const target = zoneEl.offsetLeft - Math.max(24, (scroller.clientWidth - zoneEl.offsetWidth) / 2);
      scroller.scrollTo?.({ left: Math.max(0, target), behavior: "smooth" }) ?? (scroller.scrollLeft = Math.max(0, target));
    }
  });
}

function playFbScale() {
  if (fbScaleTimer) { clearTimeout(fbScaleTimer); fbScaleTimer = null; }
  const tun = getTuning(session.tuningId);
  const rows = displayOrder(session.tuningId);
  const root = playKey().tonic;
  const def = getScaleDef(session.fbScale.id);
  const box = activeBoxMeta().cells;
  /** @type {number[]} */
  let midis = [];
  if (box) {
    const set = new Set();
    for (const k of box) {
      const [si, f] = k.split(":").map(Number);
      set.add(rows[si] + f);
    }
    midis = [...set].sort((a, b) => a - b);
  } else {
    const low = tun.strings[0];
    const base = low + mod12(root - low);
    midis = def.iv.map((i) => base + i).concat([base + 12]);
  }
  if (!midis.length) return;
  const seq = midis.concat(midis.slice(0, -1).reverse());
  let i = 0;
  const tickNote = () => {
    if (i >= seq.length) return;
    pluck(seq[i++], tun.kind, 0.8);
    fbScaleTimer = setTimeout(tickNote, 210);
  };
  tickNote();
}

function saveFbScale() {
  try { localStorage.setItem("sonata_fb_scale", JSON.stringify({ id: session.fbScale.id, labels: session.fbScale.labels, mode: session.fbScale.mode })); } catch { /* ignore */ }
}

function savePlayer() {
  try { localStorage.setItem("sonata_players", JSON.stringify(session.players)); } catch { /* ignore */ }
}

/** Switch the visible instrument. @param {string} name */
export function setInstrument(name) {
  if (!session.setInstrument(name)) return;
  try { localStorage.setItem("sonata_play_inst", session.inst); } catch { /* ignore */ }
  if (session.inst !== "tuner") stopTuner();
  if (session.inst === "guitar") session.applyScaleQuery(location.search);
  paintInstrument();
  warmInstrument();
}

/** Starter sounds for the tab that is showing only. Tuner and metronome need none. */
function warmInstrument() {
  if (session.inst === "piano") preloadSamples("piano");
  else if (session.inst === "guitar") preloadSamples(getTuning(session.tuningId).kind);
}

function paintInstrument() {
  $("view-play").dataset.inst = session.inst;
  $$("#view-play button[data-inst]").forEach((b) => { const on = b.dataset.inst === session.inst; b.classList.toggle("active", on); b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; });
  $$("#view-play [data-inst-panel]").forEach((el) => { el.hidden = el.dataset.instPanel !== session.inst; });
}

/** Bidirectional tuning sync across Fretboard `#tuningSelect`, `localStorage.sonata_tuning`, and Tuner presets. @param {string} rawId @param {{ fromTuner?: boolean }} [opts] */
function applyTuning(rawId, opts = {}) {
  const id = session.setTuning(rawId);
  try { localStorage.setItem("sonata_tuning", id); } catch { /* ignore */ }
  const tsel = /** @type {HTMLSelectElement|null} */ (document.getElementById("tuningSelect"));
  if (tsel && tsel.value !== id) tsel.value = id;
  preloadSamples(getTuning(id).kind);
  if (!opts.fromTuner) setTuning(id);
  renderFretboard();
  renderReadout("guitar");
}

export function initPlay() {
  try {
    session.hydrate({
      tuning: localStorage.getItem("sonata_tuning"),
      fbScale: JSON.parse(localStorage.getItem("sonata_fb_scale") || "{}"),
      inst: localStorage.getItem("sonata_play_inst"),
      sustain: localStorage.getItem("sonata_sustain"),
      players: JSON.parse(localStorage.getItem("sonata_players") || "null")
    });
  } catch { /* ignore */ }
  const susEl = /** @type {HTMLInputElement|null} */ (document.getElementById("pianoSustain"));
  if (susEl) {
    susEl.checked = session.sustain;
    susEl.addEventListener("change", () => {
      session.sustain = susEl.checked;
      try { localStorage.setItem("sonata_sustain", session.sustain ? "1" : "0"); } catch { /* ignore */ }
    });
  }
  const tsel = /** @type {HTMLSelectElement} */ ($("tuningSelect"));
  tsel.innerHTML = TUNING_IDS.map((id) => `<option value="${id}">${esc(TUNINGS[id].fullLabel)}</option>`).join("");
  tsel.value = session.tuningId;
  tsel.addEventListener("change", () => applyTuning(tsel.value));

  $$("#view-play button[data-inst]").forEach((b) => b.addEventListener("click", () => { tick(); app.show("play", { sub: b.dataset.inst }); }));
  $("view-play").querySelector(".inst-tabs")?.addEventListener("keydown", (ev) => {
    const e = /** @type {KeyboardEvent} */ (ev);
    const tabs = /** @type {HTMLButtonElement[]} */ ($$("#view-play button[data-inst]"));
    const i = tabs.findIndex((b) => b.dataset.inst === session.inst);
    const n = tabs.length;
    const to = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % n : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    tick(); app.show("play", { sub: tabs[to].dataset.inst });
    requestAnimationFrame(() => tabs[to].focus());
  });
  $("playKeySelect").addEventListener("change", (e) => {
    const v = /** @type {HTMLSelectElement} */ (e.target).value;
    session.pickedKey = v === "song" ? null : v;
    session.players.piano.chord = null;
    session.players.guitar.chord = null;
    renderPlay();
  });
  for (const name of /** @type {const} */ (["piano", "guitar"])) {
    const host = $(name + "Player");
    host.addEventListener("click", (e) => onPlayer(name, /** @type {HTMLElement} */ (e.target)));
    host.addEventListener("change", (e) => {
      const el = /** @type {HTMLSelectElement|HTMLInputElement} */ (e.target);
      if (el.dataset.role === "type") {
        session.players[name].type = el.value;
        session.players[name].chord = null;
        session.players[name].build = false;
        savePlayer();
        renderPlay();
      } else if (el.dataset.role === "fb-scale") {
        session.fbScale.id = el.value;
        session.fbScale.pos = -1;
        session.players.guitar.chord = null;
        session.players.guitar.build = false;
        saveFbScale();
        renderPlay();
      } else if (el.dataset.role === "add-chord") {
        addTypedChord(name, /** @type {HTMLInputElement} */ (el));
      }
    });
    host.addEventListener("keydown", (e) => {
      const el = /** @type {HTMLElement} */ (e.target);
      if (el.dataset.role === "add-chord" && e.key === "Enter") {
        e.preventDefault();
        addTypedChord(name, /** @type {HTMLInputElement} */ (el));
      }
    });
  }
  $("pianoLabels").addEventListener("change", renderPiano);
  bindPress("piano", $("piano"), ".pk", (el) => piano(Number(el.dataset.midi), 0.78), (m) => { held.piano = m; renderReadout("piano"); });
  bindPress("guitar", $("fretboard"), ".fc", (el) => pluck(Number(el.dataset.midi), getTuning(session.tuningId).kind, 0.85), (m) => { held.guitar = m; renderReadout("guitar"); });
  bindKeyboardPiano();
  initTuner(session.tuningId, { onTuningChange: (id) => applyTuning(id, { fromTuner: true }) });
  paintInstrument();
  store.on("change", () => { if (app.view === "play") renderPlay(); });
  store.on("song-open", () => { session.players.piano.chord = null; session.players.guitar.chord = null; session.pickedKey = null; if (app.view === "play") renderPlay(); });
}

/** Parse and add one or more typed chords into the active player. @param {"piano"|"guitar"} name @param {HTMLInputElement} input */
function addTypedChord(name, input) {
  const { lastValid } = session.addTypedChords(name, input.value);
  if (!lastValid) {
    if (input.value.trim()) input.setAttribute("aria-invalid", "true");
    return;
  }
  input.removeAttribute("aria-invalid");
  input.value = "";
  savePlayer();
  playFor(name, lastValid);
  renderInstrument(name);
  renderPlayer(name);
  renderReadout(name);
}

/** Sound the notes pinned in Build chord mode. @param {"piano"|"guitar"} name */
function playBuilt(name) {
  const midis = session.builtMidis(name);
  if (!midis.length) return;
  if (name === "piano") {
    midis.forEach((m, i) => piano(m, i === 0 ? 0.8 : 0.68, i * 0.016));
  } else {
    const kind = getTuning(session.tuningId).kind;
    midis.forEach((m, i) => pluck(m, kind, i === 0 ? 0.86 : 0.76, i * 0.028));
  }
}

/** Play a 1–3–5–8–5–3–1 vocal warm-up pattern in the current chord or key. @param {"piano"|"guitar"} name */
function playWarmup(name) {
  const pattern = session.warmupMidis(name, shapeKey(store.active()));
  const stepSec = 0.24;
  const kind = name === "guitar" ? getTuning(session.tuningId).kind : "piano";
  pattern.forEach((m, i) => {
    const vel = i === 3 ? 0.84 : i === 0 || i === 6 ? 0.78 : 0.7;
    if (kind === "piano") piano(m, vel, i * stepSec);
    else pluck(m, kind, vel, i * stepSec);
  });
}

/** Transpose the active chord, built chord, or key by delta semitones (-1 or +1) and play it immediately. @param {"piano"|"guitar"} name @param {number} delta */
function stepSemitone(name, delta) {
  const res = session.stepSemitone(name, delta, shapeKey(store.active()), chordsFor(name), FRETS);
  if (res.kind === "built") {
    playBuilt(name);
    renderInstrument(name);
    renderPlayer(name);
    renderReadout(name);
    return;
  }
  if (res.kind === "chord") {
    savePlayer();
    playFor(name, res.chord);
    renderInstrument(name);
    renderPlayer(name);
    renderReadout(name);
    return;
  }
  renderPlay();
  if (res.tonicChord) playFor(name, res.tonicChord);
}

/** @param {"piano"|"guitar"} name @param {HTMLElement} target */
function onPlayer(name, target) {
  const btn = /** @type {HTMLElement|null} */ (target.closest("button"));
  if (!btn) return;
  const p = session.players[name];
  const role = btn.dataset.role;
  tick();
  if (role === "fb-mode") {
    const nextMode = btn.dataset.mode === "chords" ? "chords" : "scales";
    session.setFretboardMode(nextMode, chordsFor("guitar")[0] || null);
    saveFbScale();
    savePlayer();
    renderPlayer("guitar");
    renderFretboard();
    renderReadout("guitar");
    return;
  }
  if (role === "fb-prev" || role === "fb-next") {
    session.stepPattern(role === "fb-next" ? 1 : -1, shapeKey(store.active()), FRETS);
    renderPlayer("guitar");
    renderFretboard();
    renderReadout("guitar");
    scrollToActivePattern();
    return;
  }
  if (role === "fb-pos") {
    session.setPattern(Number(btn.dataset.pos));
    renderPlayer("guitar");
    renderFretboard();
    renderReadout("guitar");
    scrollToActivePattern();
    return;
  }
  if (role === "fb-lbl") {
    session.fbScale.labels = btn.dataset.lbl === "degrees" ? "degrees" : "notes";
    saveFbScale();
    renderPlayer("guitar");
    renderFretboard();
    return;
  }
  if (role === "fb-play") {
    playFbScale();
    return;
  }
  if (role === "fb-rel") {
    if (session.jumpRelativeScale(shapeKey(store.active()))) {
      saveFbScale();
      renderPlay();
    }
    return;
  }
  if (role === "scale") { p.chord = null; p.build = false; if (name === "guitar") { session.fbScale.mode = "scales"; saveFbScale(); } }
  else if (role === "build") {
    p.build = !p.build;
    if (name === "guitar" && p.build) { session.fbScale.mode = "chords"; saveFbScale(); }
    if (p.build && !session.builtMidis(name).length && p.chord) {
      session.seedBuiltFromChord(name, p.chord);
    }
  }
  else if (role === "clear-build") {
    session.clearBuilt(name);
  }
  else if (role === "save-built") {
    const id = session.identifyBuilt(name, shapeKey(store.active()));
    if (id && chordInfo(id)) {
      if (!p.custom.includes(id)) p.custom.push(id);
      p.chord = id;
      p.build = false;
      playFor(name, id);
    }
  }
  else if (role === "clear-custom") {
    p.custom = [];
  }
  else if (role === "warmup") { playWarmup(name); return; }
  else if (role === "again") {
    if (p.build) playBuilt(name);
    else if (p.chord) playFor(name, p.chord);
    return;
  }
  else if (role === "shapes") {
    const ch = p.build ? session.identifyBuilt(name, shapeKey(store.active())) : p.chord;
    if (ch) openChordSheet(ch);
    return;
  }
  else if (btn.dataset.chord) {
    p.build = false;
    p.chord = btn.dataset.chord;
    playFor(name, p.chord);
  }
  savePlayer();
  renderInstrument(name);
  renderPlayer(name);
  renderReadout(name);
}

/** Sound a chord with the instrument's own voice. @param {"piano"|"guitar"} name @param {string} chord */
function playFor(name, chord) {
  const info = chordInfo(chord);
  if (info && info.pcs.length) playChord(info.pcs, name === "guitar" ? "guitar" : "piano", info.bassPc);
}

/** Chord names for one player: the song's own chords, a family built from the key, or all combined + custom chords. @param {"piano"|"guitar"} name */
function chordsFor(name) {
  const p = session.players[name];
  const type = p.type;
  /** @type {string[]} */
  let base = [];
  if (type === "song") {
    const names = songChordNames();
    base = (names.length ? names : diatonicChords(playKey()).map((d) => d.name)).slice(0, 80);
  } else if (type === "all") {
    const names = songChordNames();
    const dia = diatonicChords(playKey()).map((d) => d.name);
    const sev = chordsForKey(playKey(), "7th").map((c) => c.name);
    const sus = chordsForKey(playKey(), "sus").map((c) => c.name);
    base = [...new Set([...names, ...dia, ...sev, ...sus])].slice(0, 80);
  } else {
    base = chordsForKey(playKey(), type).map((c) => c.name);
  }
  if (!p.custom.length) return base;
  return [...base, ...p.custom.filter((c) => !base.includes(c))];
}

/** @param {"piano"|"guitar"} name */
function renderPlayer(name) {
  const p = session.players[name];
  const hasSong = songChordNames().length > 0;
  const type = p.type;
  const types = [
    { id: "song", label: hasSong ? t("songChords", "Song chords") : t("keyChords", "Chords in key") },
    { id: "all", label: t("allChords", "All (song + key)") },
    ...CHORD_TYPES
  ];
  const list = chordsFor(name);
  if (p.chord && !list.includes(p.chord)) p.chord = null;
  const sel = `<select class="select cp-type" data-role="type" aria-label="${esc(t("chordType", "Chord type"))}">${types.map((x) => `<option value="${x.id}"${/** @type {any} */ (x).more ? " data-more" : ""}${x.id === type ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select>`;
  const chips = list.map((c) => `<button type="button" class="chip chord-chip${!p.build && p.chord === c ? " on" : ""}" data-chord="${esc(c)}" aria-pressed="${!p.build && p.chord === c}">${esc(pretty(c))}</button>`).join("");
  const builtId = p.build ? session.identifyBuilt(name, shapeKey(store.active())) : null;
  const bmLen = session.builtMidis(name).length;
  const canPlayAgain = p.build ? bmLen > 0 : Boolean(p.chord);
  const canShapes = p.build ? Boolean(builtId && chordInfo(builtId)) : Boolean(p.chord);
  const buildActions = p.build && bmLen
    ? `${builtId ? `<button type="button" class="chip accent" data-role="save-built">+ ${esc(t("keepChord", "Keep {c}", { c: pretty(builtId) }))}</button>` : ""}<button type="button" class="chip" data-role="clear-build">${esc(t("clearNotes", "Clear"))}</button>`
    : "";
  const addInput = `<input type="text" class="input cp-add" data-role="add-chord" placeholder="${esc(t("addChordPh", "+ Type chord (e.g. D/F#)"))}" aria-label="${esc(t("addChordLabel", "Type a chord to add and play"))}">`;
  const host = $(name + "Player");
  if (name === "guitar") {
    const isScaleView = session.fbScale.mode === "scales" && !p.chord && !p.build;
    const modeSwitch = `<div class="segmented fb-mode-tabs" role="group" aria-label="${esc(t("fretboardMode", "Fretboard mode"))}">` +
      `<button type="button" data-role="fb-mode" data-mode="scales" class="${isScaleView ? "active" : ""}" aria-pressed="${isScaleView}">${esc(t("scalesTab", "Scales"))}</button>` +
      `<button type="button" data-role="fb-mode" data-mode="chords" class="${!isScaleView ? "active" : ""}" aria-pressed="${!isScaleView}">${esc(t("chordsTab", "Chords"))}</button>` +
      `</div>`;
    if (isScaleView) {
      const def = getScaleDef(session.fbScale.id);
      const groups = ["Pentatonic", "Modes", "Minor"];
      const scSel = `<select class="select cp-type" data-role="fb-scale" aria-label="${esc(t("scaleSelect", "Scale"))}">${groups.map((g) => `<optgroup label="${esc(g)}">${SCALES_DEF.filter((s) => s.group === g).map((s) => `<option value="${s.id}"${s.id === session.fbScale.id ? " selected" : ""}>${esc(s.label)}</option>`).join("")}</optgroup>`).join("")}</select>`;
      const meta = activeBoxMeta();
      const boxCount = meta.list.length;
      const isPenta = def.id === "blues" || def.iv.length === 5;
      const active = meta.active;
      const stepLabel = active
        ? `${esc(active.name)} of ${boxCount} · ${esc(t("fretsRange", "Frets {a}–{b}", { a: active.fretSpan[0], b: active.fretSpan[1] }))}${active.wrapsToOctave ? ` · <span class="fb-oct-hint">→ ${esc(t("pattern1Oct", "Pattern 1 (+12fr)"))}</span>` : ""}`
        : `${esc(t("fullNeck", "Full neck"))} · ${esc(t("fretsRange", "Frets 0–{b}", { b: FRETS }))}`;
      const stepper = `<div class="fb-stepper">` +
        `<button type="button" class="chip fb-step-btn" data-role="fb-prev" aria-label="${esc(t("prevPattern", "Previous pattern"))}">‹ ${esc(t("prev", "Prev"))}</button>` +
        `<span class="fb-step-label" aria-live="polite">${stepLabel}</span>` +
        `<button type="button" class="chip fb-step-btn" data-role="fb-next" aria-label="${esc(t("nextPattern", "Next pattern"))}">${esc(t("next", "Next"))} ›</button>` +
        `</div>`;
      const boxBtns = `<button type="button" class="chip${session.fbScale.pos === -1 ? " on" : ""}" data-role="fb-pos" data-pos="-1" aria-pressed="${session.fbScale.pos === -1}">${esc(t("fullNeck", "Full neck"))}</button>` +
        meta.list.map((_, i) => `<button type="button" class="chip${session.fbScale.pos === i ? " on" : ""}" data-role="fb-pos" data-pos="${i}" aria-pressed="${session.fbScale.pos === i}">${isPenta ? `${esc(t("patternLabel", "Pattern"))} ${i + 1}` : `${esc(t("posLabel", "Pos"))} ${i + 1}`}</button>`).join("");
      const rel = relativeOf(playKey().tonic, session.fbScale.id);
      const relBtn = rel ? `<button type="button" class="chip" data-role="fb-rel">${esc(t("relativeScale", "Relative"))}: ${esc(pretty(noteName(rel.rootPc, prefersFlats(playKey()))))} ${esc(getScaleDef(rel.id).label)}</button>` : "";
      const lblBtns = `<button type="button" class="chip${session.fbScale.labels === "notes" ? " on" : ""}" data-role="fb-lbl" data-lbl="notes" aria-pressed="${session.fbScale.labels === "notes"}">${esc(t("notesLabel", "Notes"))}</button><button type="button" class="chip${session.fbScale.labels === "degrees" ? " on" : ""}" data-role="fb-lbl" data-lbl="degrees" aria-pressed="${session.fbScale.labels === "degrees"}">${esc(t("degreesLabel", "Degrees"))}</button>`;
      host.innerHTML = `<div class="cp-bar fb-top-bar">${modeSwitch}${scSel}<button type="button" class="chip accent" data-role="fb-play">▶ ${esc(t("playScale", "Play scale"))}</button>${lblBtns}${relBtn}</div>${stepper}<div class="cp-chips fb-box-row">${boxBtns}</div>`;
      return;
    }
    host.innerHTML = `<div class="cp-bar fb-top-bar">${modeSwitch}${sel}<button type="button" class="chip${p.build ? " on" : ""}" data-role="build" aria-pressed="${p.build}">${esc(t("buildChord", "Build chord"))}</button>${canPlayAgain ? `<button type="button" class="chip" data-role="again" aria-label="${esc(t("playAgain", "Play again"))}">▶ ${esc(t("strum", "Strum"))}</button>` : ""}${canShapes ? `<button type="button" class="chip" data-role="shapes">${esc(t("chordShapes", "Shapes"))}</button>` : ""}${buildActions}${addInput}</div><div class="cp-chips">${chips}</div>`;
    return;
  }
  host.innerHTML = `<div class="cp-bar">${sel}<button type="button" class="chip${!p.chord && !p.build ? " on" : ""}" data-role="scale" aria-pressed="${!p.chord && !p.build}">${esc(t("scaleChip", "Scale"))}</button><button type="button" class="chip${p.build ? " on" : ""}" data-role="build" aria-pressed="${p.build}">${esc(t("buildChord", "Build chord"))}</button>${canPlayAgain ? `<button type="button" class="chip" data-role="again" aria-label="${esc(t("playAgain", "Play again"))}">▶ ${esc(t("playIt", "Play"))}</button>` : ""}${canShapes ? `<button type="button" class="chip" data-role="shapes">${esc(t("chordShapes", "Shapes"))}</button>` : ""}${buildActions}${addInput}</div><div class="cp-chips">${chips}</div>`;
}

/** Held notes per instrument, so the readout can name what you are playing. @type {Record<string, number[]>} */
const held = { piano: [], guitar: [] };

/** Format notes and interval degrees for built or held chords. @param {number[]} sorted @param {boolean} flats @param {string|null} id */
function formatNotesAndDegrees(sorted, flats, id) {
  const info = id ? chordInfo(id) : null;
  const rootPc = info ? info.rootPc : mod12(sorted[0]);
  const bassPc = info && info.bassPc !== null ? info.bassPc : mod12(sorted[0]);
  const noteParts = sorted.map((m, i) => {
    const pc = mod12(m);
    const n = pretty(noteName(pc, flats));
    const cls = i === 0 && sorted.length > 1 && pc === bassPc && pc !== rootPc ? "n-bass" : pc === rootPc ? "n-root" : "";
    return `<span class="${cls}">${esc(n)}</span>`;
  });
  const uniqueSemis = [...new Set(sorted.map((m) => mod12(m - rootPc)))].sort((a, b) => a - b);
  const degs = uniqueSemis.map((s) => DEGREE_FROM_SEMITONES[s] || INTERVAL_LABELS[s] || "").filter(Boolean).join("–");
  return `${noteParts.join(" · ")}${degs && sorted.length > 1 ? ` <em>(${esc(degs)})</em>` : ""}`;
}

/** Show the chord that is selected, built, or being held right now. @param {"piano"|"guitar"} name */
function renderReadout(name) {
  const host = $(name + "Readout");
  const p = session.players[name];
  const h = highlight(name);
  const midis = held[name];
  let title = "";
  let sub = "";
  if (p.build) {
    const bm = session.builtMidis(name);
    if (bm.length) {
      const id = identifyChord(bm, h.flats);
      const names = bm.map((m) => noteName(mod12(m), h.flats));
      title = id ? pretty(id) : bm.length === 1 ? pretty(names[0]) : t("customVoicing", "Custom voicing");
      sub = formatNotesAndDegrees(bm, h.flats, id);
      host.dataset.state = "playing";
    } else {
      title = t("buildChord", "Build chord");
      sub = `<em>${esc(name === "piano" ? t("buildPianoHint", "Tap keys to stack notes — Sonata names the chord automatically.") : t("buildGuitarHint", "Tap one fret per string to build a chord — Sonata names it automatically."))}</em>`;
      host.dataset.state = "chord";
    }
  } else if (midis.length) {
    const sorted = [...midis].sort((a, b) => a - b);
    const names = sorted.map((m) => noteName(mod12(m), h.flats));
    const id = identifyChord(sorted, h.flats);
    title = id ? pretty(id) : names.length === 1 ? pretty(names[0]) : "—";
    sub = formatNotesAndDegrees(sorted, h.flats, id);
    host.dataset.state = "playing";
  } else if (p.chord) {
    const info = chordInfo(p.chord);
    title = pretty(info ? info.name : p.chord);
    if (info) {
      const order = info.bassPc !== null ? [info.bassPc, ...info.pcs.filter((x) => x !== info.bassPc)] : info.pcs;
      sub = order.map((pc, i) => `<span class="${info.bassPc !== null && i === 0 ? "n-bass" : pc === info.rootPc ? "n-root" : ""}">${esc(pretty(noteName(pc, h.flats)))}</span>`).join(" · ");
      if (info.bassPc !== null) sub += ` <em>${esc(t("overBass", "bass {note}", { note: pretty(noteName(info.bassPc, h.flats)) }))}</em>`;
    }
    host.dataset.state = "chord";
  } else {
    if (name === "guitar") {
      const def = getScaleDef(session.fbScale.id);
      const rName = pretty(noteName(playKey().tonic, h.flats));
      title = `${rName} ${def.label}${session.fbScale.pos >= 0 ? ` · ${def.id === "blues" || def.iv.length === 5 ? t("boxLabel", "Box") : t("posLabel", "Pos")} ${session.fbScale.pos + 1}` : ""}`;
      sub = `${def.iv.map((iv) => pretty(noteName(mod12(playKey().tonic + iv), h.flats))).join(" · ")} <em>(${esc(formula(session.fbScale.id))})</em>`;
    } else {
      title = pretty(playKey().name) + " " + t("scaleWord", "scale");
      sub = [...h.pcs].sort((a, b) => mod12(a - playKey().tonic) - mod12(b - playKey().tonic)).map((pc) => pretty(noteName(pc, h.flats))).join(" · ");
    }
    host.dataset.state = "scale";
  }
  host.innerHTML = `<strong class="ro-name">${esc(title)}</strong><span class="ro-notes">${sub.includes("<") ? sub : esc(sub)}</span>`;
}

/** @param {"piano"|"guitar"} name */
function renderInstrument(name) {
  if (name === "piano") renderPiano(); else renderFretboard();
}

function songChordNames() {
  const s = store.active();
  if (!s || !s.body.trim()) return [];
  return uniqueChords(s.body, renderOptions(s, "chords"));
}

/** Resolve highlight & localized label for one instrument. @param {"piano"|"guitar"} name */
function highlight(name) {
  const key = playKey();
  const h = session.resolveHighlight(name, shapeKey(store.active()));
  let label = "";
  if (h.mode === "build") {
    label = h.chordName ? t("chordOf", "Chord: {chord}", { chord: pretty(h.chordName) }) : t("buildChord", "Build chord");
  } else if (h.mode === "chord" && h.chordName) {
    label = t("chordOf", "Chord: {chord}", { chord: pretty(h.chordName) });
  } else if (h.mode === "fb-scale" && h.scaleId) {
    label = `${pretty(noteName(key.tonic, h.flats))} ${getScaleDef(h.scaleId).label}`;
  } else {
    label = t("scaleOf", "{key} scale", { key: pretty(key.name) });
  }
  return { ...h, label };
}

/** Toggle a note in Build chord mode. @param {"piano"|"guitar"} name @param {HTMLElement} el */
function onBuildTap(name, el) {
  const midi = Number(el.dataset.midi);
  const si = name === "guitar" ? Number(el.dataset.string) : undefined;
  session.toggleBuiltNote(name, midi, si);
  renderInstrument(name);
  renderPlayer(name);
  renderReadout(name);
}

/**
 * Press-and-hold playing with glide across keys/frets, plus Build chord note toggling.
 * @param {"piano"|"guitar"} name
 * @param {HTMLElement} host @param {string} sel @param {(el: HTMLElement) => import("../audio.js").Voice} start
 * @param {(midis: number[]) => void} [onHeld] called with every note currently held
 */
function bindPress(name, host, sel, start, onHeld) {
  /** @type {Map<number, { el: HTMLElement, voice: import("../audio.js").Voice }>} */
  const active = new Map();
  const report = () => onHeld?.([...active.values()].map((a) => Number(a.el.dataset.midi)));
  const releaseTime = () => name === "piano" ? (session.sustain ? 3.8 : 0.32) : 2.6;
  /** @param {HTMLElement} el */
  const afterglow = (el) => {
    el.classList.remove("down");
    el.classList.add("lit");
    setTimeout(() => el.classList.remove("lit"), 650);
  };
  const end = (/** @type {number} */ id) => {
    const a = active.get(id);
    if (!a) return;
    a.voice.stop(releaseTime());
    afterglow(a.el);
    active.delete(id);
    report();
  };
  host.addEventListener("pointerdown", (e) => {
    const el = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest(sel));
    if (!el) return;
    e.preventDefault();
    end(e.pointerId);
    if (session.players[name].build) {
      const v = start(el);
      setTimeout(() => v.stop(releaseTime()), 180);
      onBuildTap(name, el);
      return;
    }
    el.classList.add("down");
    active.set(e.pointerId, { el, voice: start(el) });
    report();
  });
  host.addEventListener("pointermove", (e) => {
    if (session.players[name].build) return;
    const a = active.get(e.pointerId);
    if (!a || (e.pointerType === "mouse" && !e.buttons)) return;
    const under = /** @type {HTMLElement|null} */ (document.elementFromPoint(e.clientX, e.clientY)?.closest(sel) || null);
    if (under && under !== a.el && host.contains(under)) {
      a.voice.stop(releaseTime());
      afterglow(a.el);
      under.classList.add("down");
      active.set(e.pointerId, { el: under, voice: start(under) });
      report();
    }
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) host.addEventListener(ev, (e) => end(/** @type {PointerEvent} */ (e).pointerId));
  host.addEventListener("keydown", (e) => {
    const el = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest(sel));
    if (el && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      if (session.players[name].build) {
        const v = start(el);
        setTimeout(() => v.stop(releaseTime()), 180);
        onBuildTap(name, el);
        return;
      }
      const v = start(el);
      el.classList.add("down");
      onHeld?.([Number(el.dataset.midi)]);
      setTimeout(() => { v.stop(releaseTime()); afterglow(el); onHeld?.([]); }, 600);
    }
  });
}

/** Computer keyboard shortcuts for playing the virtual piano, triggering chords (1-9), and stepping semitones ([ / ]). */
function bindKeyboardPiano() {
  /** @type {Map<string, { midi: number, voice: import("../audio.js").Voice }>} */
  const kbdActive = new Map();
  const syncHeld = () => {
    held.piano = [...kbdActive.values()].map((x) => x.midi);
    renderReadout("piano");
  };
  window.addEventListener("keydown", (e) => {
    if (app.view !== "play" || (session.inst !== "piano" && session.inst !== "guitar")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tgt = /** @type {HTMLElement|null} */ (e.target);
    if (tgt && (tgt.closest("input, textarea, select") || tgt.isContentEditable)) return;
    if (document.querySelector("dialog[open]")) return;
    const k = e.key.toLowerCase();
    const curInst = /** @type {"piano"|"guitar"} */ (session.inst);
    if (/^[1-9]$/.test(k)) {
      const idx = Number(k) - 1;
      const chip = /** @type {HTMLButtonElement|null} */ (document.querySelectorAll(`#${curInst}Player .cp-chips .chord-chip`)[idx]);
      if (chip && chip.dataset.chord) {
        e.preventDefault();
        session.players[curInst].build = false;
        session.players[curInst].chord = chip.dataset.chord;
        savePlayer();
        playFor(curInst, chip.dataset.chord);
        renderInstrument(curInst);
        renderPlayer(curInst);
        renderReadout(curInst);
      }
      return;
    }
    if (e.key === "[" || e.key === "]") {
      e.preventDefault();
      stepSemitone(curInst, e.key === "[" ? -1 : 1);
      return;
    }
    if (curInst !== "piano") return;
    const midi = KEY_TO_MIDI[k];
    if (midi === undefined || e.repeat || kbdActive.has(k)) return;
    e.preventDefault();
    const keyEl = /** @type {HTMLElement|null} */ ($("piano").querySelector(`.pk[data-midi="${midi}"]`));
    if (session.players.piano.build && keyEl) {
      const v = piano(midi, 0.78);
      setTimeout(() => v.stop(session.sustain ? 3.8 : 0.32), 180);
      onBuildTap("piano", keyEl);
      return;
    }
    const voice = piano(midi, 0.78);
    if (keyEl) {
      keyEl.classList.remove("lit");
      keyEl.classList.add("down");
    }
    kbdActive.set(k, { midi, voice });
    syncHeld();
  });
  window.addEventListener("keyup", (e) => {
    const k = e.key.toLowerCase();
    const a = kbdActive.get(k);
    if (!a) return;
    a.voice.stop(session.sustain ? 3.8 : 0.32);
    kbdActive.delete(k);
    const keyEl = /** @type {HTMLElement|null} */ ($("piano").querySelector(`.pk[data-midi="${a.midi}"]`));
    if (keyEl) {
      keyEl.classList.remove("down");
      keyEl.classList.add("lit");
      setTimeout(() => keyEl.classList.remove("lit"), 650);
    }
    syncHeld();
  });
  window.addEventListener("blur", () => {
    if (!kbdActive.size) return;
    for (const a of kbdActive.values()) a.voice.stop(0.32);
    kbdActive.clear();
    held.piano = [];
  });
}

function renderPiano() {
  const h = highlight("piano");
  const labels = /** @type {HTMLInputElement} */ ($("pianoLabels")).checked;
  const whites = [];
  const blacks = [];
  let wi = 0;
  for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
    const pc = mod12(m);
    const black = [1, 3, 6, 8, 10].includes(pc);
    const on = h.midis ? h.midis.has(m) : h.pcs.has(pc);
    const root = on && pc === h.root;
    const name = noteName(pc, h.flats);
    const bass = on && pc === h.bass;
    const kbd = labels ? MIDI_TO_KBD[m] || "" : "";
    const cls = `pk ${black ? "black" : "white"}${on ? " on" : ""}${root ? " root" : ""}${bass ? " bass" : ""}`;
    const showName = labels && (on || !black);
    const kbdHtml = kbd ? `<kbd class="pk-kbd" aria-hidden="true">${esc(kbd)}</kbd>` : "";
    const html = `<button type="button" class="${cls}" data-midi="${m}" aria-label="${esc(name + (Math.floor(m / 12) - 1))}"${black ? ` style="--i:${wi}"` : ""}>${kbdHtml}${showName ? `<span>${esc(pretty(name))}${pc === 0 && !on ? `<sub>${Math.floor(m / 12) - 1}</sub>` : ""}</span>` : ""}</button>`;
    if (black) blacks.push(html); else { whites.push(html); wi++; }
  }
  const host = $("piano");
  host.style.setProperty("--whites", String(wi));
  host.innerHTML = `<div class="pk-whites">${whites.join("")}</div><div class="pk-blacks">${blacks.join("")}</div>`;
  if (!pianoCentered && app.view === "play" && session.inst === "piano") {
    requestAnimationFrame(() => {
      const scroller = host.closest(".piano-scroll");
      if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 8) return;
      const c4 = /** @type {HTMLElement|null} */ (host.querySelector('.pk[data-midi="60"]'));
      if (!c4) return;
      scroller.scrollLeft = Math.max(0, c4.offsetLeft - scroller.clientWidth / 2 + c4.offsetWidth * 2);
      pianoCentered = true;
    });
  }
}

function renderFretboard() {
  const h = highlight("guitar");
  const p = session.players.guitar;
  const rowsMidi = displayOrder(session.tuningId);
  const host = $("fretboard");
  const scaleMode = !p.chord && !p.build;
  const boxInfo = scaleMode ? activeBoxMeta() : { list: [], active: null, cells: null, octCells: null };
  const box = boxInfo.cells;
  const octBox = boxInfo.octCells;
  const activeMeta = boxInfo.active;
  const def = getScaleDef(session.fbScale.id);
  const rootPc = playKey().tonic;
  host.style.setProperty("--strings", String(rowsMidi.length));
  host.style.setProperty("--frets", String(FRETS));
  const marks = [3, 5, 7, 9, 12, 15, 17];
  let head = `<div class="fb-row fb-nums"><span class="fb-open">0</span>`;
  for (let f = 1; f <= FRETS; f++) head += `<span class="fb-num${marks.includes(f) ? " mark" : ""}">${f}</span>`;
  head += "</div>";
  const rows = rowsMidi.map((open, si) => {
    let cells = "";
    for (let f = 0; f <= FRETS; f++) {
      const midi = open + f;
      const pc = mod12(midi);
      const iv = mod12(pc - rootPc);
      const on = h.stringMap ? h.stringMap.get(si) === midi : h.pcs.has(pc);
      const root = on && pc === h.root;
      const isBlue = scaleMode && on && def.id === "blues" && iv === 6;
      const is35 = scaleMode && on && (iv === 3 || iv === 4 || iv === 7);
      const inOct = Boolean(activeMeta?.wrapsToOctave && octBox?.has(`${si}:${f}`));
      const dim = Boolean(box && on && !box.has(`${si}:${f}`) && !inOct);
      const name = noteName(pc, h.flats);
      const label = scaleMode && session.fbScale.labels === "degrees" ? degreeLabel(iv) : pretty(name);
      cells += `<button type="button" class="fc${f === 0 ? " open" : ""}${on ? " on" : ""}${root ? " root" : ""}${isBlue ? " blue" : is35 ? " deg35" : ""}${on && pc === h.bass ? " bass" : ""}${inOct ? " oct" : ""}${dim ? " dim" : ""}" data-midi="${midi}" data-string="${si}" data-fret="${f}" aria-label="${esc(`${name} · fret ${f}${inOct ? " (Pattern 1 +12fr)" : ""}`)}">${on ? `<span>${esc(label)}</span>` : ""}</button>`;
    }
    return `<div class="fb-row fb-string" style="--g:${(1 + si * 0.5).toFixed(2)}px">${cells}</div>`;
  }).join("");
  let inlays = `<div class="fb-inlays" aria-hidden="true"><span class="fb-open"></span>`;
  for (let f = 1; f <= FRETS; f++) inlays += `<span class="${f === 12 ? "dbl" : marks.includes(f) ? "dot" : ""}"></span>`;
  inlays += "</div>";
  let zones = "";
  if (activeMeta) {
    const [zA, zB] = activeMeta.fretSpan;
    zones += `<div class="fb-zones" aria-hidden="true"><span class="fb-zone" style="grid-column:${zA + 1} / ${zB + 2}"></span>`;
    if (activeMeta.wrapsToOctave && activeMeta.octaveFretSpan) {
      const [oA, oB] = activeMeta.octaveFretSpan;
      zones += `<span class="fb-zone oct-zone" style="grid-column:${oA + 1} / ${oB + 2}" data-label="${esc(t("pattern1Oct", "Pattern 1 (+12fr)"))}"></span>`;
    }
    zones += `</div>`;
  }
  host.innerHTML = head + `<div class="fb-board">${inlays}${zones}${rows}</div>`;
}

export function renderPlay() {
  warmInstrument();
  const s = store.active();
  const sel = /** @type {HTMLSelectElement} */ ($("playKeySelect"));
  const songK = shapeKey(s);
  let opts = `<option value="song">${esc(t("songKey", "Song key"))} (${esc(pretty(keyShort(songK)))})</option>`;
  for (const mode of /** @type {const} */ (["major", "minor"])) for (let pc = 0; pc < 12; pc++) {
    const k = keyFromTonic(pc, mode);
    opts += `<option value="${pc}:${mode}">${esc(pretty(keyShort(k)))}</option>`;
  }
  sel.innerHTML = opts;
  sel.value = session.pickedKey || "song";
  const h = highlight(session.inst === "guitar" ? "guitar" : "piano");
  $("playSub").textContent = session.inst === "metronome" ? t("metroSub", "Steady time, tap tempo and accents. It keeps running on stage.")
    : session.inst === "tuner" ? t("tunerSub", "Play one string at a time near your phone or laptop.")
    : s && s.capo && !session.pickedKey ? `${h.label} · ${t("capoN", "Capo {n}", { n: s.capo })}` : h.label;
  paintInstrument();
  renderPlayer("piano");
  renderPlayer("guitar");
  renderPiano();
  renderFretboard();
  renderReadout("piano");
  renderReadout("guitar");
  renderTunerStrings();
}
