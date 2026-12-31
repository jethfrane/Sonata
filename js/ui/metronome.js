// @ts-check
// Metronome + Musician Click Track Builder (spoken MD voice cues, IEM L/R split, presets, /c/ share)
// + Simple Studio Drum Beat Loops (3/4, 4/4, 6/8) & Drum Pads (Play → Metronome).
import { $, esc, toast, paintIcons } from "./dom.js";
import { t } from "./i18n.js";
import { store, app } from "./ctx.js";
import { metronome, drumLooper } from "./sound.js";
import { TIME_SIGNATURES, DRUM_PADS, DRUM_PRESETS, playDrum } from "../audio.js";
import {
  CLICK_SIGS,
  CLICK_SUBS,
  CLICK_FEELS,
  ClickTrackEngine,
  buildClickTrackFromChart,
  makeClickId,
  normalizeClickSection,
  normalizeClickTrack,
  cuePhrase
} from "../core/clicktrack.js";

/** @typedef {import("../core/clicktrack.js").ClickTrack} ClickTrack */
/** @typedef {import("../core/clicktrack.js").ClickSection} ClickSection */
/** @typedef {import("../core/clicktrack.js").ClickEvent} ClickEvent */

/** Shared click track engine so Stage view and Metronome stay in sync. */
export const clickEngine = new ClickTrackEngine();

/** Laptop key for each pad. @type {Record<string, string>} */
const padKeys = Object.fromEntries(DRUM_PADS.map((p) => [p.id, p.defaultKey]));

/** @type {"click"|"track"} */
let metroMode = "click";
/** @type {any} */
let clickWakeLock = null;
/** @type {ClickEvent|null} */
let lastClickEv = null;
let ctReady = false;
let ready = false;

/** Request/release Wake Lock specifically while Click Track runs outside Stage. @param {boolean} on */
async function setClickWakeLock(on) {
  if (on) {
    try {
      if ("wakeLock" in navigator && !clickWakeLock) {
        clickWakeLock = await /** @type {any} */ (navigator).wakeLock.request("screen");
        clickWakeLock.addEventListener?.("release", () => { clickWakeLock = null; });
      }
    } catch { clickWakeLock = null; }
  } else if (clickWakeLock) {
    try { await clickWakeLock.release(); } catch { /* ignore */ }
    clickWakeLock = null;
  }
}

/** Safe helper to access `store.clickPresets` even while store.js finishes updating. @returns {ClickTrack[]} */
function getClickPresets() {
  const s = /** @type {any} */ (store);
  return Array.isArray(s.clickPresets) ? s.clickPresets : [];
}

/** Save a preset into `store.clickPresets` (with localStorage fallback if store field is missing). @param {ClickTrack} track */
function saveClickPreset(track) {
  const s = /** @type {any} */ (store);
  const copy = normalizeClickTrack({ ...track, id: makeClickId("preset") });
  if (Array.isArray(s.clickPresets)) {
    const existing = s.clickPresets.findIndex((p) => p.name.toLowerCase() === copy.name.toLowerCase());
    if (existing >= 0) s.clickPresets[existing] = { ...copy, id: s.clickPresets[existing].id };
    else s.clickPresets.push(copy);
    if (typeof s.persist === "function") s.persist();
    store.changed("settings");
  } else {
    try {
      const list = JSON.parse(localStorage.getItem("sonata:v12:clickpresets") || "[]");
      list.push(copy);
      localStorage.setItem("sonata:v12:clickpresets", JSON.stringify(list));
    } catch { /* ignore */ }
  }
}

/** Wire the metronome once. Play and Stage both need it, whichever opens first. */
export function initMetronome() {
  if (ready) return;
  ready = true;
  const sig = /** @type {HTMLSelectElement} */ ($("sigSelect"));
  sig.innerHTML = TIME_SIGNATURES.map((x) => `<option value="${x.id}">${x.id}</option>`).join("");
  const savedSig = TIME_SIGNATURES.find((x) => x.beats === store.settings.metronomeBeats) || TIME_SIGNATURES[2];
  sig.value = savedSig.id;
  metronome.setSignature(savedSig.id);
  drumLooper.syncSignature(savedSig.id);
  metronome.setBpm(store.settings.metronomeBpm);
  drumLooper.setBpm(store.settings.metronomeBpm);
  metronome.volume = store.settings.metronomeVolume;
  clickEngine.volume = Math.max(0.25, store.settings.metronomeVolume);
  clickEngine.track.bpm = metronome.bpm;
  clickEngine.track.sig = /** @type {any} */ (CLICK_SIGS.includes(/** @type {any} */ (savedSig.id)) ? savedSig.id : "4/4");

  sig.addEventListener("change", () => {
    metronome.setSignature(sig.value);
    store.settings.metronomeBeats = metronome.sig.beats;
    store.changed("settings");
    drumLooper.syncSignature(sig.value);
    if (CLICK_SIGS.includes(/** @type {any} */ (sig.value))) {
      clickEngine.track.sig = /** @type {any} */ (sig.value);
    }
    const presetSel = /** @type {HTMLSelectElement|null} */ (document.getElementById("drumPreset"));
    if (presetSel) presetSel.value = drumLooper.preset;
    renderDots();
  });
  const setBpm = (/** @type {number} */ v) => {
    metronome.setBpm(v);
    drumLooper.setBpm(metronome.bpm);
    clickEngine.track.bpm = metronome.bpm;
    store.settings.metronomeBpm = metronome.bpm;
    store.changed("settings");
    syncBpm();
  };
  $("bpmDown").addEventListener("click", () => setBpm(metronome.bpm - 1));
  $("bpmUp").addEventListener("click", () => setBpm(metronome.bpm + 1));
  $("drumBpmDown")?.addEventListener("click", () => setBpm(metronome.bpm - 1));
  $("drumBpmUp")?.addEventListener("click", () => setBpm(metronome.bpm + 1));
  $("drumBpm")?.addEventListener("change", (e) => setBpm(Number(/** @type {HTMLInputElement} */ (e.target).value)));
  $("bpmRange").addEventListener("input", (e) => setBpm(Number(/** @type {HTMLInputElement} */ (e.target).value)));
  $("bpmInput").addEventListener("change", (e) => setBpm(Number(/** @type {HTMLInputElement} */ (e.target).value)));
  $("tapBtn").addEventListener("click", () => { const b = metronome.tap(); if (b) setBpm(b); flash(0, "strong"); });
  $("metroBtn").addEventListener("click", () => {
    if (clickEngine.running) clickEngine.stop();
    metronome.toggle();
    syncMetroButton();
  });
  $("songTempoBtn").addEventListener("click", () => {
    const s = store.active();
    if (!s || s.readonly) return;
    store.update(s, { bpm: metronome.bpm });
    toast(t("tempoSaved", "Saved {bpm} BPM to the song", { bpm: metronome.bpm }), "success");
  });
  metronome.onBeat((b, accent) => { flash(b, accent); app.beatListeners.forEach((fn) => fn(b, accent)); });
  clickEngine.onEvent((ev) => {
    lastClickEv = ev;
    if (ev.type === "start") {
      if (metronome.running) { metronome.stop(); syncMetroButton(); }
      setClickWakeLock(true);
      syncClickStatus();
    } else if (ev.type === "stop" || ev.type === "done") {
      setClickWakeLock(false);
      syncClickStatus();
      for (const d of $("beatDots").children) d.classList.remove("on");
    } else if (ev.type === "beat" || ev.type === "section" || ev.type === "countin") {
      flash(ev.beat, ev.accent);
      app.beatListeners.forEach((fn) => fn(ev.beat, ev.accent));
      syncClickStatus();
    } else if (ev.type === "cue") {
      syncClickStatus(ev.cueText);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && clickEngine.running) setClickWakeLock(true);
  });

  const followSong = (/** @type {any} */ s) => {
    if (s?.bpm && !metronome.running && !drumLooper.running && !clickEngine.running) {
      metronome.setBpm(s.bpm);
      drumLooper.setBpm(s.bpm);
      clickEngine.track.bpm = s.bpm;
      syncBpm();
    }
    if (s?.clickTrack && !clickEngine.running) {
      clickEngine.load(s.clickTrack);
      renderClickTrackBuilder();
    }
    renderMetronome();
  };
  store.on("song-open", followSong);
  store.on("change", (/** @type {string} */ kind) => {
    if (kind === "settings") {
      metronome.volume = store.settings.metronomeVolume;
      clickEngine.volume = Math.max(0.25, store.settings.metronomeVolume);
    }
  });

  initClickTrackUI();
  initDrumsAndLooper();
  renderDots();
  // This screen now loads after the app has opened a song, so pick up that song's tempo here.
  followSong(store.active());
}

/** Dynamically inject the `Click | Click Track` toggle and Click Track Builder inside `#instPanel-metronome`. */
function initClickTrackUI() {
  if (ctReady) return;
  const card = document.getElementById("instPanel-metronome");
  if (!card) return;
  ctReady = true;

  const head = card.querySelector(".card-head");
  const modeBar = document.createElement("div");
  modeBar.className = "segmented full metro-mode-tabs";
  modeBar.setAttribute("role", "tablist");
  modeBar.setAttribute("aria-label", t("clickMode", "Click mode"));
  modeBar.innerHTML = `<button type="button" role="tab" data-metro-mode="click" class="active" aria-selected="true">${esc(t("simpleClick", "Click"))}</button>` +
    `<button type="button" role="tab" data-metro-mode="track" aria-selected="false">${esc(t("clickTrack", "Click Track"))}</button>`;
  if (head && head.nextSibling) card.insertBefore(modeBar, head.nextSibling);
  else card.appendChild(modeBar);

  // Wrap existing simple metronome controls without altering any element IDs.
  const simpleWrap = document.createElement("div");
  simpleWrap.className = "metro-simple";
  simpleWrap.id = "metroSimplePane";
  const toMove = [];
  for (let el = modeBar.nextSibling; el; el = el.nextSibling) toMove.push(el);
  for (const node of toMove) simpleWrap.appendChild(node);
  card.appendChild(simpleWrap);

  const builder = document.createElement("div");
  builder.className = "ct-builder";
  builder.id = "clickTrackPane";
  builder.hidden = true;
  card.appendChild(builder);

  modeBar.addEventListener("click", (e) => {
    const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-metro-mode]"));
    if (!btn) return;
    const next = btn.dataset.metroMode === "track" ? "track" : "click";
    metroMode = next;
    modeBar.querySelectorAll("[data-metro-mode]").forEach((el) => {
      const b = /** @type {HTMLButtonElement} */ (el);
      const on = b.dataset.metroMode === next;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
    simpleWrap.hidden = next !== "click";
    builder.hidden = next !== "track";
    if (next === "track") renderClickTrackBuilder();
  });

  builder.addEventListener("click", onClickTrackAction);
  builder.addEventListener("change", onClickTrackChange);
  builder.addEventListener("input", onClickTrackInput);
  renderClickTrackBuilder();
}

/** @param {string} [cueText] */
function syncClickStatus(cueText) {
  const pill = document.getElementById("ctLiveStatus");
  const playBtn = document.getElementById("ctPlayBtn");
  const on = clickEngine.running;
  if (playBtn) {
    playBtn.innerHTML = `<span data-icon="${on ? "stop" : "play"}"></span><span>${esc(on ? t("stop", "Stop") : t("playTrack", "Play track"))}</span>`;
    playBtn.classList.toggle("danger", on);
    playBtn.classList.toggle("primary", !on);
    playBtn.setAttribute("aria-pressed", String(on));
    paintIcons(playBtn);
  }
  if (pill) {
    if (!on || !lastClickEv || lastClickEv.type === "stop" || lastClickEv.type === "done") {
      pill.textContent = t("ctReady", "Ready · {n} sections", { n: clickEngine.track.sections.length });
      pill.classList.remove("live");
    } else if (lastClickEv.isCountIn) {
      pill.textContent = `${t("countIn", "Count-in")} · ${cuePhrase(null, clickEngine.track.countIn) || "1, 2, 3, 4"}`;
      pill.classList.add("live");
    } else {
      const secName = lastClickEv.section?.name || "Section";
      const cue = cueText ? ` · Cue: ${cueText}` : "";
      pill.textContent = `${secName} · Bar ${lastClickEv.bar}/${lastClickEv.totalBars}${cue}`;
      pill.classList.add("live");
    }
  }
  // Highlight active section row while playing
  document.querySelectorAll("#clickTrackPane .ct-sec").forEach((el) => {
    const idx = Number(/** @type {HTMLElement} */ (el).dataset.idx);
    el.classList.toggle("active", on && !lastClickEv?.isCountIn && idx === lastClickEv?.sectionIndex);
  });
}

/** @param {Event} e */
async function onClickTrackAction(e) {
  const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("button[data-ct-act]"));
  if (!btn) return;
  const act = btn.dataset.ctAct;
  const idx = Number(btn.dataset.idx);
  const tr = clickEngine.track;

  if (act === "play") {
    if (metronome.running) { metronome.stop(); syncMetroButton(); }
    clickEngine.toggle();
    syncClickStatus();
    return;
  }
  if (act === "jump" && Number.isFinite(idx)) {
    if (clickEngine.running) clickEngine.jumpToSection(idx);
    else clickEngine.start(idx);
    syncClickStatus();
    return;
  }
  if (act === "build-song") {
    const s = store.active();
    if (!s || !s.body.trim()) {
      toast(t("noSongChart", "Open a song with a chart first."), "info");
      return;
    }
    const sigEl = /** @type {HTMLSelectElement|null} */ (document.getElementById("sigSelect"));
    const built = buildClickTrackFromChart(s.body, s.bpm || tr.bpm || metronome.bpm, sigEl?.value || tr.sig, s.title || "Song Click Track");
    clickEngine.load({ ...built, countIn: tr.countIn, voiceCues: tr.voiceCues, chimeCue: tr.chimeCue, panSplit: tr.panSplit });
    metronome.setBpm(clickEngine.track.bpm);
    syncBpm();
    renderClickTrackBuilder();
    toast(t("builtClick", "Built {n} sections from chart", { n: clickEngine.track.sections.length }), "success");
    return;
  }
  if (act === "add-sec") {
    tr.sections.push(normalizeClickSection({
      id: makeClickId("sec"),
      name: `Section ${tr.sections.length + 1}`,
      bars: 4,
      sig: tr.sig,
      sub: "quarter",
      feel: "normal"
    }, tr.sig, tr.sections.length));
    renderClickTrackBuilder();
    return;
  }
  if (act === "remove-sec" && tr.sections[idx]) {
    tr.sections.splice(idx, 1);
    renderClickTrackBuilder();
    return;
  }
  if (act === "move-up" && idx > 0) {
    const [it] = tr.sections.splice(idx, 1);
    tr.sections.splice(idx - 1, 0, it);
    renderClickTrackBuilder();
    return;
  }
  if (act === "move-down" && idx < tr.sections.length - 1) {
    const [it] = tr.sections.splice(idx, 1);
    tr.sections.splice(idx + 1, 0, it);
    renderClickTrackBuilder();
    return;
  }
  if (act === "feel" && tr.sections[idx]) {
    tr.sections[idx].feel = /** @type {any} */ (btn.dataset.feel || "normal");
    renderClickTrackBuilder();
    return;
  }
  if (act === "save-song") {
    const s = store.active();
    if (!s || s.readonly) {
      toast(t("noEditableSong", "Open an editable song to save this click track."), "info");
      return;
    }
    store.update(s, /** @type {any} */ ({ clickTrack: normalizeClickTrack(tr), bpm: tr.bpm }));
    toast(t("clickSavedSong", "Saved click track to song"), "success");
    return;
  }
  if (act === "save-preset") {
    saveClickPreset(tr);
    renderClickTrackBuilder();
    toast(t("clickSavedPreset", "Saved click preset"), "success");
    return;
  }
  if (act === "share") {
    await shareClickTrack(tr);
  }
}

/** @param {ClickTrack} tr */
async function shareClickTrack(tr) {
  try {
    const shareMod = /** @type {any} */ (await import("../core/share.js"));
    let url = "";
    if (typeof shareMod.packClickTrack === "function" && typeof shareMod.shareUrl === "function") {
      url = await shareMod.shareUrl(location.origin, shareMod.packClickTrack(tr));
    } else if (typeof shareMod.encodeShare === "function") {
      const enc = await shareMod.encodeShare(tr);
      url = `${location.origin}/c/${enc}`;
    } else {
      url = `${location.origin}/c/${btoa(unescape(encodeURIComponent(JSON.stringify(tr))))}`;
    }
    await navigator.clipboard?.writeText(url);
    toast(t("clickLinkCopied", "Click track /c/ link copied"), "success");
  } catch {
    toast(t("copyFailed", "Couldn't copy share link"), "error");
  }
}

/** @param {Event} e */
function onClickTrackChange(e) {
  const el = /** @type {HTMLInputElement|HTMLSelectElement} */ (e.target);
  const tr = clickEngine.track;
  const field = el.dataset.ctField;
  if (!field) return;

  if (field === "preset") {
    const found = getClickPresets().find((p) => p.id === el.value);
    if (found) {
      clickEngine.load(found);
      metronome.setBpm(clickEngine.track.bpm);
      syncBpm();
      renderClickTrackBuilder();
    }
    return;
  }
  if (field === "name") { tr.name = el.value.trim() || "Click Track"; return; }
  if (field === "bpm") {
    const bpm = Math.min(300, Math.max(30, Math.round(Number(el.value) || 90)));
    tr.bpm = bpm;
    el.value = String(bpm);
    metronome.setBpm(bpm);
    drumLooper.setBpm(bpm);
    syncBpm();
    return;
  }
  if (field === "countIn") { tr.countIn = /** @type {any} */ (el.value); return; }
  if (field === "voiceCues") { tr.voiceCues = /** @type {HTMLInputElement} */ (el).checked; return; }
  if (field === "chimeCue") { tr.chimeCue = /** @type {HTMLInputElement} */ (el).checked; return; }
  if (field === "panSplit") {
    tr.panSplit = /** @type {HTMLInputElement} */ (el).checked;
    clickEngine.syncPan();
    return;
  }
  const idx = Number(el.dataset.idx);
  const sec = tr.sections[idx];
  if (!sec) return;
  if (field === "sec-name") sec.name = el.value.trim() || `Section ${idx + 1}`;
  else if (field === "sec-bars") {
    sec.bars = Math.min(64, Math.max(1, Math.round(Number(el.value) || 4)));
    el.value = String(sec.bars);
  } else if (field === "sec-sig") sec.sig = /** @type {any} */ (el.value);
  else if (field === "sec-sub") sec.sub = /** @type {any} */ (el.value);
  else if (field === "sec-cue") {
    const v = el.value.trim();
    if (v) sec.cue = v; else delete sec.cue;
  }
}

/** @param {Event} e */
function onClickTrackInput(e) {
  const el = /** @type {HTMLInputElement} */ (e.target);
  if (el.dataset.ctField === "name") clickEngine.track.name = el.value;
}

export function renderClickTrackBuilder() {
  const host = document.getElementById("clickTrackPane");
  if (!host) return;
  const tr = clickEngine.track;
  const s = store.active();
  const presets = getClickPresets();
  const canSaveSong = Boolean(s && !s.readonly);
  const feelLabels = /** @type {Record<string, string>} */ ({
    normal: "Normal",
    "half-time": "Half-time",
    "double-time": "Double-time",
    build: "Build",
    breakdown: "Breakdown"
  });

  const presetSel = presets.length
    ? `<select class="select ct-preset-sel" data-ct-field="preset" aria-label="${esc(t("loadPreset", "Load preset"))}"><option value="">${esc(t("presets", "Presets"))} (${presets.length})</option>${presets.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${p.bpm} BPM</option>`).join("")}</select>`
    : "";

  const rowsHtml = tr.sections.map((sec, idx) => `
    <div class="ct-sec${clickEngine.running && !lastClickEv?.isCountIn && lastClickEv?.sectionIndex === idx ? " active" : ""}" data-idx="${idx}">
      <div class="ct-sec-top">
        <button type="button" class="ct-sec-badge" data-ct-act="jump" data-idx="${idx}" title="${esc(t("jumpToSection", "Play from here"))}">${idx + 1}</button>
        <input class="input ct-sec-name" type="text" value="${esc(sec.name)}" data-ct-field="sec-name" data-idx="${idx}" aria-label="${esc(t("sectionName", "Section name"))}">
        <label class="ct-inline-lbl"><span>${esc(t("bars", "Bars"))}</span><input class="input tiny ct-bars" type="number" min="1" max="64" inputmode="numeric" value="${sec.bars}" data-ct-field="sec-bars" data-idx="${idx}"></label>
        <select class="select ct-sel" data-ct-field="sec-sig" data-idx="${idx}" aria-label="${esc(t("timeSignature", "Time signature"))}">${CLICK_SIGS.map((sg) => `<option value="${sg}"${sg === sec.sig ? " selected" : ""}>${sg}</option>`).join("")}</select>
        <select class="select ct-sel" data-ct-field="sec-sub" data-idx="${idx}" aria-label="${esc(t("subdivision", "Subdivision"))}">${CLICK_SUBS.map((sb) => `<option value="${sb}"${sb === sec.sub ? " selected" : ""}>${sb === "quarter" ? "¼" : sb === "eighth" ? "⅛" : "Triplet"}</option>`).join("")}</select>
        <div class="ct-sec-moves">
          <button type="button" class="icon-btn small" data-ct-act="move-up" data-idx="${idx}"${idx === 0 ? " disabled" : ""} aria-label="Move up">▲</button>
          <button type="button" class="icon-btn small" data-ct-act="move-down" data-idx="${idx}"${idx === tr.sections.length - 1 ? " disabled" : ""} aria-label="Move down">▼</button>
          <button type="button" class="icon-btn small" data-ct-act="remove-sec" data-idx="${idx}" aria-label="Remove section">×</button>
        </div>
      </div>
      <div class="ct-sec-bottom">
        <div class="ct-feels" role="group" aria-label="${esc(t("sectionFeel", "Section feel"))}">
          ${CLICK_FEELS.map((f) => `<button type="button" class="chip ct-feel${(sec.feel || "normal") === f ? " on" : ""}" data-ct-act="feel" data-idx="${idx}" data-feel="${f}" aria-pressed="${(sec.feel || "normal") === f}">${esc(feelLabels[f])}</button>`).join("")}
        </div>
        <input class="input ct-cue" type="text" value="${esc(sec.cue || "")}" data-ct-field="sec-cue" data-idx="${idx}" placeholder="${esc(t("mdCuePh", "MD cue (e.g. Drums in, soft keys)"))}" aria-label="${esc(t("mdCue", "MD voice cue"))}">
      </div>
    </div>
  `).join("");

  host.innerHTML = `
    <div class="ct-head">
      <input class="input ct-name" type="text" value="${esc(tr.name)}" data-ct-field="name" aria-label="${esc(t("trackName", "Click track name"))}">
      <label class="ct-inline-lbl"><span>BPM</span><input class="input tiny ct-bpm" type="number" min="30" max="300" inputmode="numeric" value="${tr.bpm}" data-ct-field="bpm" aria-label="Click track BPM"></label>
      <button type="button" class="btn small" data-ct-act="build-song">${esc(t("buildFromSong", "Build from song"))}</button>
      <button type="button" class="btn primary small" id="ctPlayBtn" data-ct-act="play"><span data-icon="${clickEngine.running ? "stop" : "play"}"></span><span>${esc(clickEngine.running ? t("stop", "Stop") : t("playTrack", "Play track"))}</span></button>
    </div>
    <div class="ct-live-pill" id="ctLiveStatus" aria-live="polite">${esc(t("ctReady", "Ready · {n} sections", { n: tr.sections.length }))}</div>
    <div class="ct-opts">
      <label class="field inline small"><span>${esc(t("countIn", "Count-in"))}</span>
        <select class="select ct-sel" data-ct-field="countIn" aria-label="${esc(t("countIn", "Count-in"))}">
          <option value="1234"${tr.countIn === "1234" ? " selected" : ""}>1-2-3-4</option>
          <option value="123go"${tr.countIn === "123go" ? " selected" : ""}>1-2-3-Go</option>
          <option value="none"${tr.countIn === "none" ? " selected" : ""}>None</option>
        </select>
      </label>
      <label class="switch"><input type="checkbox" data-ct-field="voiceCues"${tr.voiceCues ? " checked" : ""}><span>${esc(t("voiceCues", "Voice cues"))}</span></label>
      <label class="switch"><input type="checkbox" data-ct-field="chimeCue"${tr.chimeCue ? " checked" : ""}><span>${esc(t("chimeCue", "Cue chime"))}</span></label>
      <label class="switch" title="${esc(t("iemSplitHint", "Click panned hard Left, cue chime panned hard Right"))}"><input type="checkbox" data-ct-field="panSplit"${tr.panSplit ? " checked" : ""}><span>${esc(t("iemSplit", "IEM L/R split"))}</span></label>
    </div>
    <div class="ct-sections">${rowsHtml || `<p class="ct-empty">${esc(t("ctEmpty", "No sections yet. Tap Build from song or + Add section."))}</p>`}</div>
    <div class="ct-actions">
      <button type="button" class="btn small" data-ct-act="add-sec">+ ${esc(t("addSection", "Add section"))}</button>
      <button type="button" class="btn small" data-ct-act="save-song"${canSaveSong ? "" : " disabled"}>${esc(t("saveToSong", "Save to song"))}</button>
      <button type="button" class="btn small" data-ct-act="save-preset">${esc(t("savePreset", "Save preset"))}</button>
      ${presetSel}
      <button type="button" class="btn small" data-ct-act="share">${esc(t("shareClick", "Share /c/"))}</button>
    </div>
  `;
  paintIcons(host);
  syncClickStatus();
}

function initDrumsAndLooper() {
  const presetSel = /** @type {HTMLSelectElement|null} */ (document.getElementById("drumPreset"));
  if (!presetSel) return;
  presetSel.innerHTML = Object.entries(DRUM_PRESETS).map(([id, p]) => `<option value="${id}">${esc(p.label)}</option>`).join("");
  presetSel.value = drumLooper.preset;
  presetSel.addEventListener("change", () => {
    drumLooper.loadPreset(presetSel.value);
    const sig = /** @type {HTMLSelectElement|null} */ (document.getElementById("sigSelect"));
    if (sig && sig.value !== drumLooper.sig && TIME_SIGNATURES.some((x) => x.id === drumLooper.sig)) {
      sig.value = drumLooper.sig;
      metronome.setSignature(drumLooper.sig);
      store.settings.metronomeBeats = metronome.sig.beats;
      store.changed("settings");
      renderDots();
    }
  });

  const padsEl = document.getElementById("drumPads");
  padsEl?.addEventListener("pointerdown", (e) => {
    const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-pad]"));
    if (!btn || !btn.dataset.pad) return;
    e.preventDefault();
    triggerPad(btn.dataset.pad);
  });
  padsEl?.addEventListener("keydown", (e) => {
    const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-pad]"));
    if (!btn || !btn.dataset.pad) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      triggerPad(btn.dataset.pad);
    }
  });

  document.getElementById("loopPlayBtn")?.addEventListener("click", () => {
    drumLooper.toggle();
    syncLoopButtons();
  });

  drumLooper.onStep((beatIdx, pads) => {
    if (!metronome.running && !clickEngine.running) flash(beatIdx % metronome.sig.beats, beatIdx === 0 ? "strong" : "weak");
    for (const p of pads) flashPad(p);
  });

  window.addEventListener("keydown", (e) => {
    if (app.view !== "play") return;
    const playView = document.getElementById("view-play");
    if (playView?.dataset.inst !== "drums") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tgt = /** @type {HTMLElement|null} */ (e.target);
    if (tgt && (tgt.closest("input, textarea, select") || tgt.isContentEditable)) return;
    if (document.querySelector("dialog[open]")) return;
    const k = e.key.toLowerCase();
    if (e.repeat) return;
    const hit = DRUM_PADS.find((p) => padKeys[p.id] === k);
    if (hit) {
      e.preventDefault();
      triggerPad(hit.id);
    }
  });

  renderDrumPads();
  syncLoopButtons();
}

/** @param {string} padId */
function triggerPad(padId) {
  playDrum(padId, 0.88);
  flashPad(padId);
}

/** @param {string} padId */
function flashPad(padId) {
  const el = document.querySelector(`#drumPads [data-pad="${padId}"]`);
  if (!el) return;
  el.classList.add("hit");
  setTimeout(() => el.classList.remove("hit"), 150);
}

function renderDrumPads() {
  const host = document.getElementById("drumPads");
  if (!host) return;
  host.innerHTML = DRUM_PADS.map((p) => {
    const k = (padKeys[p.id] || p.defaultKey).toUpperCase();
    return `<button type="button" class="drum-pad" data-pad="${p.id}" aria-label="${esc(p.label)} (${esc(k)})">
      <span class="dp-name">${esc(p.label)}</span>
      <kbd class="dp-key">${esc(k)}</kbd>
    </button>`;
  }).join("");
}

export function syncLoopButtons() {
  const playBtn = document.getElementById("loopPlayBtn");
  const on = drumLooper.running;
  if (playBtn) {
    playBtn.innerHTML = `<span data-icon="${on ? "stop" : "play"}"></span><span>${esc(on ? t("stopLoop", "Stop beat") : t("playLoop", "Play beat"))}</span>`;
    playBtn.classList.toggle("danger", on);
    playBtn.classList.toggle("primary", !on);
    playBtn.setAttribute("aria-pressed", String(on));
    paintIcons(playBtn);
  }
  document.querySelectorAll('[data-role="beat"]').forEach((b) => {
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  });
  if (!on && !metronome.running && !clickEngine.running) for (const d of $("beatDots").children) d.classList.remove("on");
}

function renderDots() {
  $("beatDots").innerHTML = Array.from({ length: metronome.sig.beats }, (_, i) => `<span class="${i === 0 ? "down" : metronome.sig.accents.includes(i) ? "mid" : ""}"></span>`).join("");
}

/** @param {number} b @param {string} accent */
function flash(b, accent) {
  const dots = $("beatDots").children;
  for (let i = 0; i < dots.length; i++) dots[i].classList.toggle("on", i === b);
  $("beatDots").dataset.accent = accent;
}

function syncBpm() {
  /** @type {HTMLInputElement} */ ($("bpmInput")).value = String(metronome.bpm);
  const dbpm = /** @type {HTMLInputElement|null} */ (document.getElementById("drumBpm"));
  if (dbpm) dbpm.value = String(metronome.bpm);
  /** @type {HTMLInputElement} */ ($("bpmRange")).value = String(metronome.bpm);
  const ctBpm = /** @type {HTMLInputElement|null} */ (document.querySelector("#clickTrackPane [data-ct-field='bpm']"));
  if (ctBpm) ctBpm.value = String(metronome.bpm);
  const st = document.getElementById("stageBpm");
  if (st) st.textContent = String(metronome.bpm);
}

export function syncMetroButton() {
  const b = $("metroBtn");
  const on = metronome.running;
  b.innerHTML = `<span data-icon="${on ? "stop" : "play"}"></span><span>${esc(on ? t("stop", "Stop") : t("start", "Start"))}</span>`;
  b.classList.toggle("danger", on);
  b.classList.toggle("primary", !on);
  b.setAttribute("aria-pressed", String(on));
  paintIcons(b);
  document.getElementById("stageMetroBtn")?.classList.toggle("on", on);
  if (!on && !clickEngine.running) for (const d of $("beatDots").children) d.classList.remove("on");
}

export function renderMetronome() {
  const s = store.active();
  /** @type {HTMLButtonElement} */ ($("songTempoBtn")).disabled = !s || Boolean(s.readonly);
  syncBpm();
  syncMetroButton();
  if (metroMode === "track") renderClickTrackBuilder();
}
