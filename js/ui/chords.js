// @ts-check
// Chords: look up any chord (or tap one in a chart) and see it on guitar, ukulele,
// bass and piano, with every shape Sonata can find. Tap to hear it.
import "../../css/music.css";
import { $, esc, icon, openSheet, closeSheet, paintIcons, toast, copyText, download, slug } from "./dom.js";
import { t } from "./i18n.js";
import { store, app, tick, renderOptions } from "./ctx.js";
import { pretty, noteName, NOTE_TO_PC } from "../core/music.js";
import { uniqueChords } from "../core/chart.js";
import { QUALITIES, QUALITY_GROUPS, describeChord, voicings, bassMap, pianoVoicing, inversions, TUNINGS, ROOTS } from "../core/chords.js";
import { buildZip } from "../lib/zip.js";
import { chordBox, neckMap, pianoKeys } from "./diagrams.js";
import { playChord, pluck, piano, preloadSamples } from "../audio.js";

const KEY = "sonata_chord";
let current = "C";
/** Which shape is shown per instrument (reset when the chord changes). */
const shape = { guitar: 0, ukulele: 0 };

/** @param {string} name */
const flatsFor = (name) => /^[A-G]b|\/[A-G]b/.test(name) || /^(F|Bb|Eb|Ab|Db|Gb)(?![#])/.test(name) || /^(D|G|C|F)m/.test(name);

/** @type {import("../audio.js").Voice[]} */
let activeVoices = [];
function stopActiveVoices() {
  for (const v of activeVoices) v.stop(0.12);
  activeVoices = [];
}

/** Hear a chord with balanced voicing and clean voice choking. @param {string} name @param {"piano"|"guitar"|"ukulele"|"bass"|"arpeggio"} [voice] */
export function hear(name, voice = "piano") {
  const d = describeChord(name);
  if (!d) return;
  tick();
  stopActiveVoices();
  if (voice === "piano") {
    const v = pianoVoicing(name);
    if (v) {
      activeVoices.push(piano(v.bass, 0.64, 0));
      v.notes.forEach((m, i) => activeVoices.push(piano(m, i === v.notes.length - 1 ? 0.60 : 0.52, (i + 1) * 0.016)));
    }
    return;
  }
  if (voice === "bass") { const v = pianoVoicing(name); if (v) activeVoices.push(pluck(v.bass - 12, "bass", 0.78)); return; }
  const tun = voice === "ukulele" ? TUNINGS.ukulele.strings : TUNINGS.guitar.strings;
  const vs = voicings(name, tun);
  const v = vs[Math.min(shape[voice], vs.length - 1)];
  if (!v) { activeVoices.push(playChord(d.pcs, "guitar", d.bassPc)); return; }
  // Natural acoustic strum low to high (ukulele: string order, its high G rings first).
  let n = 0;
  const step = voice === "arpeggio" ? 0.14 : 0.022;
  const delay0 = voice === "arpeggio" ? 0 : 0;
  v.frets.forEach((f, i) => {
    if (f < 0) return;
    const vel = Math.max(0.56, 0.74 - n * 0.025);
    activeVoices.push(pluck(tun[i] + f, voice === "ukulele" ? "uke" : "guitar", vel, delay0 + n * step));
    n++;
  });
}

/** Chord diagrams for one chord, as HTML. @param {string} name @param {{ compact?: boolean }} [o] */
function diagramsHtml(name, o = {}) {
  const d = describeChord(name);
  if (!d) return "";
  const flats = flatsFor(d.name);
  const card = (/** @type {string} */ inst, /** @type {string} */ title, /** @type {string} */ inner, /** @type {string} */ foot = "") =>
    `<article class="card dg-card" data-inst="${inst}"><header class="dg-head"><h3>${esc(title)}</h3><button type="button" class="icon-btn small" data-hear="${inst}" aria-label="${esc(t("hearOn", "Play on {i}", { i: title }))}">${icon("play")}</button></header>${inner}${foot}</article>`;
  const fretted = (/** @type {"guitar"|"ukulele"} */ inst) => {
    const tun = TUNINGS[inst];
    const vs = voicings(name, tun.strings);
    if (!vs.length) return card(inst, tun.label, `<p class="muted dg-none">${esc(t("noShape", "No easy shape for this chord on {i}.", { i: tun.label }))}</p>`);
    const i = Math.min(shape[inst], vs.length - 1);
    const v = vs[i];
    const where = v.base > 1 ? t("atFret", "at fret {n}", { n: v.base }) : t("openPos", "open position");
    const nav = vs.length > 1 ? `<div class="dg-nav"><button type="button" class="icon-btn small" data-shape="${inst}:-1" aria-label="${esc(t("prevShape", "Previous shape"))}" ${i === 0 ? "disabled" : ""}>${icon("chevron-left")}</button><span>${i + 1} / ${vs.length} · ${esc(where)}${v.barre ? " · " + esc(t("barre", "barre")) : ""}</span><button type="button" class="icon-btn small" data-shape="${inst}:1" aria-label="${esc(t("nextShape", "Next shape"))}" ${i === vs.length - 1 ? "disabled" : ""}>${icon("chevron-right")}</button></div>` : `<div class="dg-nav"><span>${esc(where)}</span></div>`;
    return card(inst, tun.label, chordBox(v, { names: tun.names, tuning: tun.strings, rootPc: d.rootPc, bassPc: d.bassPc, flats, label: `${pretty(d.name)} ${tun.label}: ${v.frets.map((f) => (f < 0 ? "x" : f)).join(" ")}` }), nav);
  };
  const pv = pianoVoicing(name);
  const pianoCard = pv ? card("piano", t("piano", "Piano"), pianoKeys(pv, { flats, label: `${pretty(d.name)} on piano: ${[pv.bass, ...pv.notes].map((m) => noteName(m, flats)).join(" ")}` }), `<p class="dg-cap">${esc(t("leftHand", "Left hand"))}: ${esc(pretty(noteName(pv.bass, flats)))} · ${esc(t("rightHand", "right hand"))}: ${esc(pv.notes.map((m) => pretty(noteName(m, flats))).join(" "))}</p>`) : "";
  const bassCard = card("bass", t("bass", "Bass"), neckMap(bassMap(name), { names: TUNINGS.bass.names, flats, label: `${pretty(d.name)} notes on bass` }), `<p class="dg-cap">${esc(t("bassHint", "Play the bass note ({n}); the other dots are chord tones for fills.", { n: pretty(d.bassNote || d.root) }))}</p>`);
  return `<div class="dg-grid${o.compact ? " compact" : ""}">${fretted("guitar")}${pianoCard}${fretted("ukulele")}${bassCard}</div>`;
}

/** Name, notes and formula. @param {string} name */
function headHtml(name) {
  const d = describeChord(name);
  if (!d) return "";
  const notes = d.notes.map((n, i) => `<span class="cr-note${i === 0 ? " root" : ""}"><b>${esc(pretty(n))}</b><small>${esc(d.formula[i])}</small></span>`).join("");
  const full = `${pretty(d.root)} ${d.label === "Major" ? t("major", "major") : d.label === "Minor" ? t("minor", "minor") : pretty(d.label)}${d.bass ? ` ${t("over", "over")} ${pretty(d.bassNote)}` : ""}`;
  return `<div class="cr-head"><div><h2 class="cr-name">${esc(pretty(d.name))}</h2><p class="cr-full">${esc(full)}</p></div>
    <div class="cr-notes">${d.bass ? `<span class="cr-note bass"><b>${esc(pretty(d.bassNote))}</b><small>${esc(t("bassNote", "bass"))}</small></span>` : ""}${notes}</div></div>`;
}

/** Slash versions and the same chord's relatives. @param {string} name */
function relatedHtml(name) {
  const d = describeChord(name);
  if (!d) return "";
  const base = d.root + d.quality;
  const inv = inversions(base);
  const near = ["", "m", "7", "maj7", "m7", "sus2", "sus4", "add9", "6"].map((q) => d.root + q).filter((x) => x !== base);
  const chip = (/** @type {string} */ c) => `<button type="button" class="chip chord-chip${c === d.name ? " on" : ""}" data-pick="${esc(c)}">${esc(pretty(c))}</button>`;
  return `<div class="cr-rel"><p class="mini-label">${esc(t("slashChords", "Slash chords"))}</p><div class="chip-row">${[base, ...inv].map(chip).join("")}</div>
    <p class="mini-label">${esc(t("sameRoot", "Same root"))}</p><div class="chip-row">${near.map(chip).join("")}</div></div>`;
}

/** Chords used in the open song (for one-tap lookup). */
function songChords() {
  const s = store.active();
  if (!s || !s.body.trim()) return [];
  return uniqueChords(s.body, renderOptions(s, "chords"));
}

export function initChords() {
  // Starter sounds for the two most-heard instruments; ukulele and bass load when first played.
  preloadSamples("piano");
  preloadSamples("guitar");
  try { const c = localStorage.getItem(KEY); if (c && describeChord(c)) current = c; } catch { /* ignore */ }
  const view = $("view-chords");
  $("chordRoots").innerHTML = ROOTS.map((r) => `<button type="button" class="key-btn" data-root="${r}">${esc(pretty(r))}</button>`).join("");
  const BASIC_QUALS = new Set(["", "m", "7", "maj7", "m7", "sus2", "sus4", "add9", "6", "m6", "9", "maj9", "m9", "7sus4", "dim", "aug", "5"]);
  const chipBtn = (/** @type {{ id: string, label: string }} */ q) => `<button type="button" class="chip" data-qual="${esc(q.id)}">${esc(pretty(q.label))}</button>`;
  const basicRow = `<div class="chip-row">${QUALITIES.filter((q) => BASIC_QUALS.has(q.id)).map(chipBtn).join("")}</div>`;
  const moreGroups = QUALITY_GROUPS.map((g) => {
    const qs = QUALITIES.filter((q) => q.group === g && !BASIC_QUALS.has(q.id));
    return qs.length ? `<div class="cq-group"><span class="cq-label">${esc(g)}</span><div class="chip-row">${qs.map(chipBtn).join("")}</div></div>` : "";
  }).join("");
  $("chordQuals").innerHTML = `${basicRow}<details class="cq-more"><summary class="chip cq-summary">${esc(t("moreChords", "More chord types (11ths, 13ths, altered, jazz)"))}</summary><div class="cq-more-body">${moreGroups}</div></details>`;
  const bassSel = /** @type {HTMLSelectElement} */ ($("chordBass"));
  bassSel.innerHTML = `<option value="">${esc(t("noSlash", "Root (no slash)"))}</option>` + ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"].map((n) => `<option value="${n}">/ ${esc(pretty(n))}</option>`).join("");
  view.addEventListener("click", (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    const b = /** @type {HTMLElement|null} */ (el.closest("button"));
    if (!b) return;
    const d = describeChord(current);
    if (b.dataset.root && d) select(b.dataset.root + d.quality + (d.bass ? "/" + d.bass : ""));
    else if (b.dataset.qual !== undefined && d) select(d.root + b.dataset.qual + (d.bass ? "/" + d.bass : ""));
    else if (b.dataset.pick) select(b.dataset.pick);
    else if (b.dataset.hear) hear(current, /** @type {any} */ (b.dataset.hear));
    else if (b.dataset.shape) step(b.dataset.shape);
    else if (b.id === "chordCopy") copyText(current).then((ok) => ok && toast(t("copied", "Copied"), "success"));
    else if (b.hasAttribute("data-copy-img")) copyChordImage(current, $("chordResult"));
    else if (b.dataset.openBuilder) app.show("play", { sub: b.dataset.openBuilder });
  });
  bassSel.addEventListener("change", () => { const d = describeChord(current); if (d) select(d.root + d.quality + (bassSel.value && NOTE_TO_PC[bassSel.value] !== d.rootPc ? "/" + bassSel.value : "")); });
  const search = /** @type {HTMLInputElement} */ ($("chordSearch"));
  const tryName = () => {
    const v = search.value.trim().replace(/♯/g, "#").replace(/♭/g, "b").replace(/\s+/g, "");
    const fixed = v.charAt(0).toUpperCase() + v.slice(1);
    const d = describeChord(fixed);
    search.setAttribute("aria-invalid", String(Boolean(v) && !d));
    $("chordSearchHint").textContent = v && !d ? t("notAChord", "Not a chord Sonata knows. Try Am7, D/F#, Csus4, Bbmaj9.") : "";
    if (d) select(d.name, { keepSearch: true });
  };
  search.addEventListener("input", tryName);
  search.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); search.blur(); } });
}

/** @param {string} spec "guitar:1" */
function step(spec) {
  const [inst, d] = spec.split(":");
  if (inst !== "guitar" && inst !== "ukulele") return;
  shape[inst] = Math.max(0, shape[inst] + Number(d));
  renderChords();
  hear(current, inst);
}

/** Show a chord (from a tap, a search or a link). @param {string} name @param {{ keepSearch?: boolean, silent?: boolean }} [o] */
export function select(name, o = {}) {
  const d = describeChord(name);
  if (!d) return;
  const changed = d.name !== current;
  current = d.name;
  if (changed) { shape.guitar = 0; shape.ukulele = 0; }
  try { localStorage.setItem(KEY, current); } catch { /* ignore */ }
  if (!o.keepSearch) /** @type {HTMLInputElement} */ ($("chordSearch")).value = "";
  renderChords();
  if (!o.silent) hear(current, "piano");
  app.onChordChange?.(current);
}

export const currentChord = () => current;

export function renderChords() {
  const d = describeChord(current);
  if (!d) return;
  document.querySelectorAll("#chordRoots [data-root]").forEach((b) => { const on = NOTE_TO_PC[/** @type {HTMLElement} */ (b).dataset.root || ""] === d.rootPc; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  document.querySelectorAll("#chordQuals [data-qual]").forEach((b) => { const on = /** @type {HTMLElement} */ (b).dataset.qual === d.quality; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  const moreDet = /** @type {HTMLDetailsElement|null} */ (document.querySelector("#chordQuals .cq-more"));
  if (moreDet && moreDet.querySelector(`[data-qual="${CSS.escape(d.quality)}"]`)) moreDet.open = true;
  /** @type {HTMLSelectElement} */ ($("chordBass")).value = d.bass ? (["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"].find((n) => NOTE_TO_PC[n] === d.bassPc) || "") : "";
  const sc = songChords();
  $("songChordsRow").hidden = !sc.length;
  $("songChordsList").innerHTML = sc.map((c) => `<button type="button" class="chip chord-chip${c === d.name ? " on" : ""}" data-pick="${esc(c)}">${esc(pretty(c))}</button>`).join("");
  $("chordResult").innerHTML = `<section class="card cr-card">${headHtml(current)}
      <div class="cr-actions"><button type="button" class="btn primary" data-hear="piano">${icon("play")}${esc(t("playIt", "Play"))}</button><button type="button" class="btn" data-hear="guitar">${icon("guitar")}${esc(t("strum", "Strum"))}</button><button type="button" class="btn" data-hear="arpeggio">${icon("music")}${esc(t("arpeggio", "Arpeggio"))}</button><button type="button" class="btn" data-copy-img>${icon("image")}${esc(t("copyImage", "Copy image"))}</button><button type="button" class="btn ghost" id="chordCopy">${icon("copy")}${esc(t("copyName", "Copy"))}</button><a class="btn ghost" href="/tools/scales?root=${encodeURIComponent(d.root)}&scale=${d.quality.startsWith("m") && !d.quality.startsWith("maj") ? "minor-pentatonic" : "major-pentatonic"}">${icon("sliders")}${esc(t("scalesThatFit", "Scales that fit"))}</a><button type="button" class="btn ghost" data-open-builder="piano">${icon("piano")}${esc(t("openChordBuilder", "Custom chord? Chord Builder"))}</button></div>
      ${relatedHtml(current)}</section>${diagramsHtml(current)}`;
  paintIcons($("view-chords"));
}

/**
 * A chord in a sheet, from a chart, Theory or Play: shapes and sound without leaving the page.
 * @param {string} name
 */
export function openChordSheet(name) {
  const d = describeChord(name);
  if (!d) return;
  shape.guitar = 0; shape.ukulele = 0;
  const draw = () => `${headHtml(d.name)}<div class="cr-actions"><button type="button" class="btn primary" data-hear="piano">${icon("play")}${esc(t("playIt", "Play"))}</button><button type="button" class="btn" data-hear="guitar">${icon("guitar")}${esc(t("strum", "Strum"))}</button><button type="button" class="btn" data-copy-img>${icon("image")}${esc(t("copyImage", "Copy image"))}</button></div>${diagramsHtml(d.name, { compact: true })}`;
  const body = openSheet({
    title: pretty(d.name), wide: true, className: "chord-sheet", focus: false, body: draw(),
    actions: [{ label: t("openInChords", "Open in Chords"), kind: "ghost", onClick: () => { app.show("chords", { sub: d.name }); } }, { label: t("done", "Done"), kind: "primary" }]
  });
  paintIcons(body);
  body.addEventListener("click", (e) => {
    const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("button"));
    if (!b) return;
    if (b.dataset.hear) hear(d.name, /** @type {any} */ (b.dataset.hear));
    if (b.hasAttribute("data-copy-img")) copyChordImage(d.name, body);
    if (b.dataset.shape) {
      const [inst, n] = b.dataset.shape.split(":");
      if (inst === "guitar" || inst === "ukulele") { shape[inst] = Math.max(0, shape[inst] + Number(n)); body.innerHTML = draw(); paintIcons(body); hear(d.name, inst); }
    }
  });
  hear(d.name, "piano");
}

/** For tests and the router: make sure the root of a chord exists. @param {string} name */
export const isChord = (name) => Boolean(describeChord(name));

/**
 * Render the chord header + all visible instrument diagrams onto a crisp PNG and copy to clipboard.
 * @param {string} name
 * @param {HTMLElement} rootEl
 */
/**
 * Render a chord diagram PNG Blob for a specific instrument (or "all") and background ("light"|"dark"|"transparent").
 * @param {string} name
 * @param {"all"|"guitar"|"piano"|"ukulele"|"bass"} inst
 * @param {"light"|"dark"|"transparent"} bgStyle
 * @param {HTMLElement} [sourceRoot]
 * @returns {Promise<Blob|null>}
 */
async function renderChordPng(name, inst = "all", bgStyle = "light", sourceRoot) {
  const d = describeChord(name);
  if (!d) return null;
  let tempRoot = null;
  let rootEl = sourceRoot;
  if (!rootEl || inst !== "all") {
    tempRoot = document.createElement("div");
    tempRoot.innerHTML = diagramsHtml(d.name, { compact: false });
    rootEl = tempRoot;
  }
  const allCards = [...rootEl.querySelectorAll(".dg-card")];
  const cards = inst === "all"
    ? allCards
    : allCards.filter((c) => {
        const h = (c.querySelector(".dg-head h3")?.textContent || "").toLowerCase();
        return h.includes(inst);
      }).slice(0, 1);
  if (!cards.length) return null;

  const single = cards.length === 1;
  const W = single ? 680 : 1200;
  const pad = single ? 40 : 48;
  const colW = single ? (W - pad * 2) : (W - pad * 2 - 24) / 2;
  const cardH = single ? 400 : 340;
  const headH = 148;
  const footH = 44;
  const rows = single ? 1 : Math.max(1, Math.ceil(cards.length / 2));
  const H = headH + rows * cardH + Math.max(0, rows - 1) * 20 + footH;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  ctx.scale(scale, scale);

  const isDark = bgStyle === "dark";
  const isTrans = bgStyle === "transparent";
  if (!isTrans) {
    ctx.fillStyle = isDark ? "#12151c" : "#f4f5f7";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = isDark ? "#7c9bff" : "#2f49b3";
    ctx.fillRect(0, 0, W, 8);
  }

  const ui = "'Inter Variable', Inter, system-ui, sans-serif";
  const mono = "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, Menlo, monospace";
  ctx.fillStyle = isDark || isTrans ? "#7c9bff" : "#2f49b3";
  ctx.font = `800 ${single ? 48 : 54}px ${ui}`;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(pretty(d.name), pad, 72);

  const full = `${pretty(d.root)} ${d.label === "Major" ? t("major", "major") : d.label === "Minor" ? t("minor", "minor") : pretty(d.label)}${d.bass ? ` ${t("over", "over")} ${pretty(d.bassNote)}` : ""}`;
  ctx.fillStyle = isDark ? "#9aa3b2" : "#5a6170";
  ctx.font = `600 20px ${ui}`;
  ctx.fillText(full, pad, 106);

  const notesText = d.notes.map((n, i) => `${pretty(n)} (${d.formula[i]})`).join("  ·  ");
  ctx.textAlign = "right";
  ctx.fillStyle = isDark ? "#e5e9f0" : "#1c2027";
  ctx.font = `700 ${single ? 18 : 22}px ${mono}`;
  ctx.fillText(notesText, W - pad, 72);
  ctx.textAlign = "left";

  const svgStyle = `<style>
    .cb-nut{fill:${isDark ? "#e5e9f0" : "#1c2027"}}.cb-nut-line{stroke:${isDark ? "#e5e9f0" : "#1c2027"};stroke-width:4}.cb-fret{stroke:${isDark ? "#2d3340" : "#cdd2db"};stroke-width:1.5}
    .cb-string{stroke:${isDark ? "#7d8799" : "#5a6170"};stroke-width:1.3}.cb-fr{font:700 12px sans-serif;fill:${isDark ? "#9aa3b2" : "#5a6170"}}
    .cb-mute{font:700 15px sans-serif;fill:${isDark ? "#9aa3b2" : "#5a6170"}}.cb-open{fill:none;stroke:${isDark ? "#cdd2db" : "#3a404c"};stroke-width:2}
    .cb-open.root{stroke:${isDark ? "#7c9bff" : "#3b5bdb"};stroke-width:2.6}.cb-dot{fill:${isDark ? "#cdd2db" : "#3a404c"}}.cb-dot.root{fill:${isDark ? "#7c9bff" : "#3b5bdb"}}
    .cb-dot.bass{fill:#e08e36}.cb-dot.tone{fill:${isDark ? "#232834" : "#e6e9ee"};stroke:${isDark ? "#3c4456" : "#cdd2db"}}.cb-barre{fill:${isDark ? "#cdd2db" : "#3a404c"}}
    .cb-note{font:700 11.5px monospace;fill:${isDark ? "#cdd2db" : "#3a404c"}}.cb-tune{font:600 10.5px sans-serif;fill:${isDark ? "#9aa3b2" : "#5a6170"}}
    .cb-in{font:700 8.5px sans-serif;fill:${isDark ? "#12151c" : "#fff"}}.cb-dot.tone+.cb-in{fill:${isDark ? "#e5e9f0" : "#1c2027"}}
    .pk-w{fill:#fff;stroke:#cdd2db}.pk-b{fill:#222228}.pk-w.on{fill:#9bb0f0}.pk-b.on{fill:#3b5bdb}
    .pk-w.bass,.pk-b.bass{fill:#9e5105}.pk-l{font:700 10px sans-serif;fill:#1b1b1f}.pk-l.bass,.pk-l.on-b{fill:#fff}
  </style>`;

  for (let idx = 0; idx < cards.length; idx++) {
    const card = cards[idx];
    const col = single ? 0 : idx % 2;
    const row = single ? 0 : Math.floor(idx / 2);
    const x = pad + col * (colW + 24);
    const y = headH + row * (cardH + 20);

    if (!isTrans) {
      ctx.fillStyle = isDark ? "#1b202b" : "#ffffff";
      ctx.beginPath();
      ctx.roundRect(x, y, colW, cardH, 16);
      ctx.fill();
      ctx.strokeStyle = isDark ? "#2d3340" : "#e1e4ea";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    const title = card.querySelector(".dg-head h3")?.textContent?.trim() || "";
    ctx.fillStyle = isDark ? "#e5e9f0" : "#1c2027";
    ctx.font = `700 20px ${ui}`;
    ctx.fillText(title, x + 22, y + 36);

    const svgEl = card.querySelector("svg.chord-box, svg.piano-keys, svg.neck-map");
    if (svgEl) {
      const vb = (svgEl.getAttribute("viewBox") || "0 0 200 200").split(/\s+/).map(Number);
      const sw = vb[2] || 200;
      const sh = vb[3] || 200;
      const maxW = colW - 44;
      const maxH = cardH - 86;
      const ratio = Math.min(maxW / sw, maxH / sh);
      const dw = sw * ratio;
      const dh = sh * ratio;
      const dx = x + (colW - dw) / 2;
      const dy = y + 52 + (maxH - dh) / 2;
      const clone = /** @type {SVGSVGElement} */ (svgEl.cloneNode(true));
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.insertAdjacentHTML("afterbegin", svgStyle);
      const svgStr = new XMLSerializer().serializeToString(clone);
      const img = new Image();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgStr);
      await new Promise((res) => { img.onload = res; img.onerror = res; });
      ctx.drawImage(img, dx, dy, dw, dh);
    }

    const cap = card.querySelector(".dg-cap, .dg-nav span")?.textContent?.trim() || "";
    if (cap) {
      ctx.fillStyle = isDark ? "#9aa3b2" : "#5a6170";
      ctx.font = `550 14px ${ui}`;
      ctx.textAlign = "center";
      ctx.fillText(cap, x + colW / 2, y + cardH - 16, colW - 32);
      ctx.textAlign = "left";
    }
  }

  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("png"))), "image/png"));
}

/**
 * Batch-export multiple chord PNGs for a chosen instrument & background as a ZIP pack.
 * @param {"all"|"guitar"|"piano"|"ukulele"|"bass"} initialInst
 * @param {"light"|"dark"|"transparent"} initialBg
 * @param {string} [initialChords]
 */
function openChordPackSheet(initialInst = "guitar", initialBg = "light", initialChords = "") {
  const s = store.active();
  const fromSong = s ? uniqueChords(s.body, renderOptions(s)).slice(0, 30).join(", ") : "";
  const seed = initialChords || fromSong || "G, C, D, Em";
  let inst = initialInst;
  let bg = initialBg;
  let busy = false;
  const sb = openSheet({
    title: t("chordPackTitle", "Download chord pack (ZIP)"),
    wide: true,
    body: `<div class="form">
      <p class="card-hint">${esc(t("chordPackHint", "Export multiple chord PNGs at once for lessons, slides, or video editing (max 30 chords)."))}</p>
      <div class="field-row">
        <label class="field"><span>${esc(t("instrument", "Instrument"))}</span>
          <select class="select" id="cpPackInst">
            <option value="guitar"${inst === "guitar" ? " selected" : ""}>${esc(t("guitar", "Guitar"))}</option>
            <option value="piano"${inst === "piano" ? " selected" : ""}>${esc(t("piano", "Piano"))}</option>
            <option value="ukulele"${inst === "ukulele" ? " selected" : ""}>${esc(t("ukulele", "Ukulele"))}</option>
            <option value="bass"${inst === "bass" ? " selected" : ""}>${esc(t("bass", "Bass"))}</option>
            <option value="all"${inst === "all" ? " selected" : ""}>${esc(t("allInstruments", "All"))}</option>
          </select>
        </label>
        <label class="field"><span>${esc(t("background", "Background"))}</span>
          <select class="select" id="cpPackBg">
            <option value="light"${bg === "light" ? " selected" : ""}>${esc(t("themeLight", "Light"))}</option>
            <option value="dark"${bg === "dark" ? " selected" : ""}>${esc(t("themeDark", "Dark"))}</option>
            <option value="transparent"${bg === "transparent" ? " selected" : ""}>${esc(t("bgTransparent", "Transparent"))}</option>
          </select>
        </label>
      </div>
      <label class="field"><span>${esc(t("chordsList", "Chords (comma or space separated)"))}</span>
        <textarea class="input" id="cpPackList" rows="3" placeholder="G, C, D, Em, Am7">${esc(seed)}</textarea>
      </label>
      <div id="cpPackStatus" aria-live="polite"></div>
    </div>`,
    actions: [
      { label: t("cancel", "Cancel"), kind: "ghost" },
      { label: t("downloadZip", "Download ZIP"), kind: "primary", onClick: async () => {
        if (busy) return false;
        const raw = /** @type {HTMLTextAreaElement} */ (sb.querySelector("#cpPackList")).value;
        const names = [...new Set(raw.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))].slice(0, 30);
        if (!names.length) { toast(t("enterChords", "Enter at least one chord."), "error"); return false; }
        inst = /** @type {any} */ (/** @type {HTMLSelectElement} */ (sb.querySelector("#cpPackInst")).value);
        bg = /** @type {any} */ (/** @type {HTMLSelectElement} */ (sb.querySelector("#cpPackBg")).value);
        const statusEl = /** @type {HTMLElement} */ (sb.querySelector("#cpPackStatus"));
        busy = true;
        try {
          /** @type {Array<{ name: string, data: Uint8Array }>} */
          const files = [];
          for (let i = 0; i < names.length; i++) {
            statusEl.innerHTML = `<p class="status-line">${esc(t("renderingChordN", "Rendering {i} of {n}…", { i: i + 1, n: names.length }))}</p>`;
            const blob = await renderChordPng(names[i], inst, bg);
            if (!blob) continue;
            const buf = new Uint8Array(await blob.arrayBuffer());
            files.push({ name: `${slug(names[i])}-${inst}.png`, data: buf });
          }
          if (!files.length) {
            toast(t("noValidChords", "No valid chords found."), "error");
            busy = false;
            return false;
          }
          const zipBlob = buildZip(files);
          download(`sonata-chords-${inst}.zip`, zipBlob);
          toast(t("packDownloaded", "Downloaded {n} chord images.", { n: files.length }), "success");
          busy = false;
        } catch {
          busy = false;
          toast(t("packFailed", "Could not build chord pack."), "error");
          return false;
        }
      } }
    ]
  });
}

/**
 * Render a clean, shareable PNG card of the chord diagrams (with instrument & background picker) and preview it.
 * @param {string} name
 * @param {HTMLElement} rootEl
 */
async function copyChordImage(name, rootEl) {
  const d = describeChord(name);
  if (!d) return;
  let inst = /** @type {"all"|"guitar"|"piano"|"ukulele"|"bass"} */ ("all");
  let bg = /** @type {"light"|"dark"|"transparent"} */ ("light");
  let blob = await renderChordPng(d.name, inst, bg, rootEl);
  if (!blob) return;
  let url = URL.createObjectURL(blob);
  const fileName = () => `${slug(d.name)}-${inst}.png`;
  const canShare = Boolean(navigator.canShare && (() => { try { return navigator.canShare({ files: [new File([/** @type {Blob} */ (blob)], fileName(), { type: "image/png" })] }); } catch { return false; } })());
  const canCopy = typeof navigator.clipboard?.write === "function" && typeof ClipboardItem !== "undefined";
  const sb = openSheet({
    title: `${pretty(d.name)} · ${t("chordImagePreview", "Chord image")}`,
    body: `
    <div class="cp-bar" style="margin-bottom:8px" role="group" aria-label="${esc(t("instrument", "Instrument"))}">
      ${[["all", t("allInstruments", "All")], ["guitar", t("guitar", "Guitar")], ["piano", t("piano", "Piano")], ["ukulele", t("ukulele", "Ukulele")], ["bass", t("bass", "Bass")]].map(([v, l]) => `<button type="button" class="chip${inst === v ? " on" : ""}" aria-pressed="${inst === v}" data-ci-inst="${v}">${esc(l)}</button>`).join("")}
    </div>
    <div class="cp-bar" style="margin-bottom:10px" role="group" aria-label="${esc(t("background", "Background"))}">
      ${[["light", t("themeLight", "Light")], ["dark", t("themeDark", "Dark")], ["transparent", t("bgTransparent", "Transparent")]].map(([v, l]) => `<button type="button" class="chip${bg === v ? " on" : ""}" aria-pressed="${bg === v}" data-ci-bg="${v}">${esc(l)}</button>`).join("")}
    </div>
    <div class="png-page" style="margin-bottom:12px"><img id="cpChordImgEl" src="${url}" alt="${esc(pretty(d.name))}" style="max-height:52vh;object-fit:contain"></div>
    <div class="btn-row" style="padding-bottom:8px">
      ${canCopy ? `<button class="btn primary" type="button" id="cpChordImgCopy">${icon("copy")}${esc(t("copyImage", "Copy image"))}</button>` : ""}
      ${canShare ? `<button class="btn${canCopy ? "" : " primary"}" type="button" id="cpChordImgShare">${icon("share")}${esc(t("share", "Share"))}</button>` : ""}
      <button class="btn${canCopy || canShare ? "" : " primary"}" type="button" id="cpChordImgDl">${icon("download")}${esc(t("downloadPng", "Download PNG"))}</button>
      <button class="btn ghost" type="button" id="cpChordPackBtn">${icon("download")}${esc(t("chordPackBtn", "Chord pack (ZIP)"))}</button>
    </div>`,
    wide: true,
    onClose: () => URL.revokeObjectURL(url)
  });
  const refreshPreview = async () => {
    const next = await renderChordPng(d.name, inst, bg, inst === "all" ? rootEl : undefined);
    if (!next) return;
    blob = next;
    URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    const img = /** @type {HTMLImageElement|null} */ (sb.querySelector("#cpChordImgEl"));
    if (img) img.src = url;
  };
  sb.addEventListener("click", (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    const ib = el.closest("[data-ci-inst]");
    if (ib) {
      inst = /** @type {any} */ (ib.getAttribute("data-ci-inst"));
      sb.querySelectorAll("[data-ci-inst]").forEach((b) => { b.classList.toggle("on", b === ib); b.setAttribute("aria-pressed", String(b === ib)); });
      refreshPreview();
      return;
    }
    const bb = el.closest("[data-ci-bg]");
    if (bb) {
      bg = /** @type {any} */ (bb.getAttribute("data-ci-bg"));
      sb.querySelectorAll("[data-ci-bg]").forEach((b) => { b.classList.toggle("on", b === bb); b.setAttribute("aria-pressed", String(b === bb)); });
      refreshPreview();
    }
  });
  sb.querySelector("#cpChordImgCopy")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": /** @type {Blob} */ (blob) })]);
      toast(t("imageCopied", "Image copied. Paste it anywhere."), "success", { ms: 3000 });
      closeSheet();
    } catch {
      download(fileName(), /** @type {Blob} */ (blob));
      toast(t("downloaded", "Downloaded"), "success");
    }
  });
  sb.querySelector("#cpChordImgShare")?.addEventListener("click", async () => {
    try { await navigator.share({ title: `${pretty(d.name)} chord`, files: [new File([/** @type {Blob} */ (blob)], fileName(), { type: "image/png" })] }); } catch { /* cancelled */ }
  });
  sb.querySelector("#cpChordImgDl")?.addEventListener("click", () => {
    download(fileName(), /** @type {Blob} */ (blob));
    toast(t("downloaded", "Downloaded"), "success");
  });
  sb.querySelector("#cpChordPackBtn")?.addEventListener("click", () => {
    openChordPackSheet(inst === "all" ? "guitar" : inst, bg);
  });
}
