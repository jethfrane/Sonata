// @ts-check
import "../../css/scales.css";
import { $, esc, paintIcons } from "./dom.js";
import { t } from "./i18n.js";
import { app } from "./ctx.js";
import { mod12, noteName, prefersFlats, keyFromTonic, pretty, diatonicChords } from "../core/music.js";
import { TUNINGS } from "../core/chords.js";
import { SCALES_DEF, getScaleDef, scaleNotes, formula, degreeLabel, relativeOf, boardCells, positions } from "../core/scales.js";
import { pluck, piano, preloadSamples } from "../audio.js";

const ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const PIANO_LOW = 60; // C4
const PIANO_HIGH = 83; // B5

const state = {
  rootPc: 9, // A
  scaleId: "minor-pentatonic",
  inst: /** @type {"guitar"|"bass"|"ukulele"|"piano"} */ ("guitar"),
  pos: -1, // -1 = All
  labels: /** @type {"notes"|"degrees"} */ ("notes")
};

let initialized = false;
let playTimer = /** @type {ReturnType<typeof setTimeout>|null} */ (null);

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem("sonata_scales") || "{}");
    if (typeof saved.rootPc === "number") state.rootPc = mod12(saved.rootPc);
    if (saved.scaleId && SCALES_DEF.some((s) => s.id === saved.scaleId)) state.scaleId = saved.scaleId;
    if (["guitar", "bass", "ukulele", "piano"].includes(saved.inst)) state.inst = saved.inst;
    if (saved.labels === "degrees" || saved.labels === "notes") state.labels = saved.labels;
  } catch { /* ignore */ }
  const q = new URLSearchParams(location.search);
  const qr = q.get("root");
  if (qr) {
    const idx = ROOTS.findIndex((r) => r.toLowerCase() === qr.toLowerCase());
    if (idx >= 0) state.rootPc = idx;
  }
  const qs = q.get("scale");
  if (qs && SCALES_DEF.some((s) => s.id === qs)) state.scaleId = qs;
  const qi = q.get("inst");
  if (qi && ["guitar", "bass", "ukulele", "piano"].includes(qi)) state.inst = /** @type {any} */ (qi);
}

function saveState() {
  try {
    localStorage.setItem("sonata_scales", JSON.stringify({
      rootPc: state.rootPc,
      scaleId: state.scaleId,
      inst: state.inst,
      labels: state.labels
    }));
  } catch { /* ignore */ }
}

function audioKind() {
  if (state.inst === "ukulele") return "uke";
  if (state.inst === "bass") return "bass";
  if (state.inst === "piano") return "piano";
  return "guitar";
}

function playMidi(midi) {
  const kind = audioKind();
  if (kind === "piano") piano(midi, 0.8, 0.55);
  else pluck(midi, kind, 0.85);
}

function playScaleSequence() {
  if (playTimer) { clearTimeout(playTimer); playTimer = null; }
  const def = getScaleDef(state.scaleId);
  let midis = [];
  if (state.inst === "piano" || state.pos < 0) {
    const base = state.inst === "bass" ? 36 + state.rootPc : 60 + state.rootPc;
    midis = def.iv.map((i) => base + i).concat([base + 12]);
  } else {
    const tun = TUNINGS[state.inst].strings;
    const posList = positions(state.rootPc, state.scaleId, tun, 15);
    const active = posList[state.pos];
    if (active) {
      for (const key of active) {
        const [s, f] = key.split(":").map(Number);
        midis.push(tun[s] + f);
      }
      midis.sort((a, b) => a - b);
    }
  }
  if (!midis.length) return;
  const upDown = midis.concat(midis.slice(0, -1).reverse());
  let idx = 0;
  const step = () => {
    if (idx >= upDown.length) return;
    playMidi(upDown[idx++]);
    playTimer = setTimeout(step, 220);
  };
  step();
}

export function initScales() {
  if (initialized) return;
  initialized = true;
  loadState();

  const host = $("scalesHost");
  host.addEventListener("click", (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    const rootBtn = el.closest("[data-sc-root]");
    if (rootBtn) {
      state.rootPc = Number(/** @type {HTMLElement} */ (rootBtn).dataset.scRoot);
      state.pos = -1;
      saveState();
      renderScales();
      return;
    }
    const instBtn = el.closest("[data-sc-inst]");
    if (instBtn) {
      state.inst = /** @type {any} */ (/** @type {HTMLElement} */ (instBtn).dataset.scInst);
      state.pos = -1;
      saveState();
      preloadSamples(audioKind());
      renderScales();
      return;
    }
    const posBtn = el.closest("[data-sc-pos]");
    if (posBtn) {
      state.pos = Number(/** @type {HTMLElement} */ (posBtn).dataset.scPos);
      renderScales();
      return;
    }
    const lblBtn = el.closest("[data-sc-lbl]");
    if (lblBtn) {
      state.labels = /** @type {any} */ (/** @type {HTMLElement} */ (lblBtn).dataset.scLbl);
      saveState();
      renderScales();
      return;
    }
    if (el.closest("#scPlayBtn")) {
      playScaleSequence();
      return;
    }
    const relBtn = el.closest("[data-sc-rel]");
    if (relBtn) {
      const [r, s] = (/** @type {HTMLElement} */ (relBtn).dataset.scRel || "").split(":");
      if (r !== undefined && s) {
        state.rootPc = Number(r);
        state.scaleId = s;
        state.pos = -1;
        saveState();
        renderScales();
      }
      return;
    }
    const chordBtn = el.closest("[data-sc-chord]");
    if (chordBtn) {
      app.show("chords", { sub: /** @type {HTMLElement} */ (chordBtn).dataset.scChord || "" });
      return;
    }
    const cell = el.closest("[data-sc-midi]");
    if (cell) {
      playMidi(Number(/** @type {HTMLElement} */ (cell).dataset.scMidi));
    }
  });

  host.addEventListener("change", (e) => {
    const sel = /** @type {HTMLSelectElement} */ (e.target);
    if (sel.id === "scSelect") {
      state.scaleId = sel.value;
      state.pos = -1;
      saveState();
      renderScales();
    }
  });
}

export function renderScales() {
  initScales();
  preloadSamples(audioKind());
  const host = $("scalesHost");
  const def = getScaleDef(state.scaleId);
  const k = keyFromTonic(state.rootPc, def.iv.includes(3) && !def.iv.includes(4) ? "minor" : "major");
  const flats = prefersFlats(k);
  const notes = scaleNotes(state.rootPc, state.scaleId, flats);
  const rootName = pretty(noteName(state.rootPc, flats));
  $("scalesSub").textContent = `${rootName} ${def.label} · ${notes.map(pretty).join(" – ")}`;

  const groups = ["Pentatonic", "Modes", "Minor"];
  const selectHtml = `<select class="select" id="scSelect" aria-label="${esc(t("scaleSelect", "Scale"))}">${groups.map((g) => `<optgroup label="${esc(g)}">${SCALES_DEF.filter((s) => s.group === g).map((s) => `<option value="${s.id}"${s.id === state.scaleId ? " selected" : ""}>${esc(s.label)}</option>`).join("")}</optgroup>`).join("")}</select>`;

  const rootChips = ROOTS.map((r, i) => {
    const on = i === state.rootPc;
    return `<button type="button" class="chip${on ? " on" : ""}" data-sc-root="${i}" aria-pressed="${on}">${esc(pretty(r))}</button>`;
  }).join("");

  const insts = [["guitar", "Guitar"], ["bass", "Bass"], ["ukulele", "Ukulele"], ["piano", "Piano"]];
  const instSeg = `<div class="segmented" role="group" aria-label="${esc(t("instrument", "Instrument"))}">${insts.map(([id, lbl]) => `<button type="button" data-sc-inst="${id}" class="${state.inst === id ? "active" : ""}" aria-pressed="${state.inst === id}">${esc(lbl)}</button>`).join("")}</div>`;

  let posChips = "";
  let boardHtml = "";

  if (state.inst === "piano") {
    const ivSet = new Set(def.iv);
    const blackSet = new Set([1, 3, 6, 8, 10]);
    let keys = "";
    for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
      const pc = mod12(m);
      const iv = mod12(pc - state.rootPc);
      const on = ivSet.has(iv);
      const isRoot = iv === 0;
      const isBlack = blackSet.has(pc);
      const lbl = on ? (state.labels === "degrees" ? degreeLabel(iv) : pretty(noteName(pc, flats))) : "";
      keys += `<button type="button" class="sc-pk${isBlack ? " black" : ""}${on ? " on" : ""}${isRoot ? " root" : ""}" data-sc-midi="${m}" aria-label="${esc(pretty(noteName(pc, flats)))}">${esc(lbl)}</button>`;
    }
    boardHtml = `<div class="sc-piano">${keys}</div>`;
  } else {
    const tun = TUNINGS[state.inst].strings;
    const posList = positions(state.rootPc, state.scaleId, tun, 15);
    const activePos = state.pos >= 0 && state.pos < posList.length ? posList[state.pos] : null;
    posChips = `<div class="scales-row"><span class="scales-pill">${esc(t("positionsLabel", "Positions"))}</span><button type="button" class="chip${state.pos === -1 ? " on" : ""}" data-sc-pos="-1">${esc(t("filterAll", "All"))}</button>${posList.map((_, i) => `<button type="button" class="chip${state.pos === i ? " on" : ""}" data-sc-pos="${i}">${i + 1}</button>`).join("")}</div>`;

    const cells = boardCells(state.rootPc, state.scaleId, tun, 15);
    const cellMap = new Map(cells.map((c) => [`${c.string}:${c.fret}`, c]));
    const marks = [3, 5, 7, 9, 12, 15];
    let head = `<div class="sc-fb-head"><span></span>${Array.from({ length: 15 }, (_, f) => `<span class="sc-fb-num${marks.includes(f + 1) ? " mark" : ""}">${f + 1}</span>`).join("")}</div>`;
    let rows = "";
    for (let s = tun.length - 1; s >= 0; s--) {
      let rowCells = "";
      for (let f = 0; f <= 15; f++) {
        const c = cellMap.get(`${s}:${f}`);
        const inPos = !activePos || activePos.has(`${s}:${f}`);
        const isBlue = c && state.scaleId === "blues" && c.interval === 6;
        const is35 = c && (c.interval === 3 || c.interval === 4 || c.interval === 7);
        const cls = `sc-cell${f === 0 ? " open" : ""}${c ? " on" : ""}${c?.isRoot ? " root" : ""}${isBlue ? " blue" : is35 ? " deg-35" : ""}${c && !inPos ? " dim" : ""}`;
        const lbl = c ? (state.labels === "degrees" ? degreeLabel(c.interval) : pretty(noteName(c.pc, flats))) : "";
        const midi = tun[s] + f;
        rowCells += `<button type="button" class="${cls}" data-sc-midi="${midi}" aria-label="${esc(`${pretty(noteName(mod12(midi), flats))} · fret ${f}`)}">${esc(lbl)}</button>`;
      }
      rows += `<div class="sc-fb-row">${rowCells}</div>`;
    }
    boardHtml = `<div class="sc-fb">${head}${rows}</div>`;
  }

  const rel = relativeOf(state.rootPc, state.scaleId);
  const relHtml = rel ? `<button type="button" class="chip" data-sc-rel="${rel.rootPc}:${rel.id}">${esc(t("relativeScale", "Relative"))}: ${esc(pretty(noteName(rel.rootPc, flats)))} ${esc(getScaleDef(rel.id).label)}</button>` : "";
  const diatonic = diatonicChords(k, flats ? "flat" : "sharp").slice(0, 4);
  const chordChips = diatonic.map((c) => `<button type="button" class="chip" data-sc-chord="${esc(c.name)}">${esc(pretty(c.name))}</button>`).join("");

  host.innerHTML = `
    <div class="scales-controls">
      <div class="scales-roots" role="group" aria-label="${esc(t("rootNote", "Root note"))}">${rootChips}</div>
      <div class="scales-row">${selectHtml}${instSeg}</div>
      ${posChips}
      <div class="scales-row">
        <div class="segmented" role="group" aria-label="${esc(t("labelsMode", "Labels"))}">
          <button type="button" data-sc-lbl="notes" class="${state.labels === "notes" ? "active" : ""}">${esc(t("notesLabel", "Notes"))}</button>
          <button type="button" data-sc-lbl="degrees" class="${state.labels === "degrees" ? "active" : ""}">${esc(t("degreesLabel", "Degrees"))}</button>
        </div>
        <button type="button" class="btn primary" id="scPlayBtn">▶ ${esc(t("playScale", "Play scale"))}</button>
      </div>
    </div>
    <div class="scales-board-wrap">${boardHtml}</div>
    <div class="scales-info">
      <div class="scales-meta">
        <span class="scales-pill">${esc(t("formulaLabel", "Formula"))}: ${esc(formula(state.scaleId))}</span>
        <span class="scales-pill">${esc(notes.map(pretty).join(" · "))}</span>
      </div>
      <p class="card-hint">${esc(def.mood)} ${esc(def.use)}</p>
      <div class="scales-row"><span class="muted">${esc(t("tryItOver", "Try it over:"))}</span>${chordChips}${relHtml}</div>
    </div>
  `;
  paintIcons(host);
}
