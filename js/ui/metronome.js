// @ts-check
// Metronome + Musician Click Track Builder (spoken MD voice cues, IEM L/R split, presets, /c/ share).
import { $, esc, toast, paintIcons } from "./dom.js";
import { t } from "./i18n.js";
import { store, app } from "./ctx.js";
import { rhythmTransport } from "../audio.js";
import {
  TIME_SIGNATURES,
  CLICK_SIGS,
  CLICK_SUBS,
  CLICK_FEELS,
  buildClickTrackFromChart,
  makeClickId,
  normalizeClickSection,
  normalizeClickTrack,
  cuePhrase
} from "../core/rhythm.js";

/** @typedef {import("../core/rhythm.js").ClickTrack} ClickTrack */
/** @typedef {import("../core/rhythm.js").ClickSection} ClickSection */
/** @typedef {import("../core/rhythm.js").ClickEvent} ClickEvent */

/** @type {"click"|"track"} */
let metroMode = "click";
/** @type {ClickEvent|null} */
let lastClickEv = null;
let ctReady = false;
let ready = false;

/** Safe helper to read `store.clickPresets`. @returns {ClickTrack[]} */
function getClickPresets() {
  const s = /** @type {any} */ (store);
  return Array.isArray(s.clickPresets) ? s.clickPresets : [];
}

/** Persist a preset via canonical `store.saveClickPreset` (with safe fallback). @param {ClickTrack} track */
function savePresetToStore(track) {
  const s = /** @type {any} */ (store);
  if (typeof s.saveClickPreset === "function") {
    s.saveClickPreset(track);
    return;
  }
  const copy = normalizeClickTrack({ ...track, id: makeClickId("preset") });
  if (Array.isArray(s.clickPresets)) {
    const existing = s.clickPresets.findIndex((p) => p.name.toLowerCase() === copy.name.toLowerCase());
    if (existing >= 0) s.clickPresets[existing] = { ...copy, id: s.clickPresets[existing].id };
    else s.clickPresets.push(copy);
    if (typeof s.persist === "function") s.persist();
    store.changed("library");
  }
}

/** Switch visible tab inside `#instPanel-metronome` between simple Click and Click Track. @param {"click"|"track"} next */
function setMetroMode(next) {
  metroMode = next === "track" ? "track" : "click";
  const card = document.getElementById("instPanel-metronome");
  if (!card) return;
  card.querySelectorAll("[data-metro-mode]").forEach((el) => {
    const b = /** @type {HTMLButtonElement} */ (el);
    const on = b.dataset.metroMode === metroMode;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  const simpleWrap = document.getElementById("metroSimplePane");
  const builder = document.getElementById("clickTrackPane");
  if (simpleWrap) simpleWrap.hidden = metroMode !== "click";
  if (builder) builder.hidden = metroMode !== "track";
  if (metroMode === "track") renderClickTrackBuilder();
}

/** Consume any incoming `/c/<clicktrack>` shared track waiting on `store` and open it in Click Track mode. */
function consumePendingTrack() {
  const s = /** @type {any} */ (store);
  if (typeof s.consumePendingClickTrack !== "function") return false;
  const pending = s.consumePendingClickTrack();
  if (!pending) return false;
  rhythmTransport.loadTrack(pending);
  setMetroMode("track");
  syncBpm();
  renderClickTrackBuilder();
  return true;
}

/** Wire the metronome once. Play initializes it when first opened. */
export function initMetronome() {
  if (ready) return;
  ready = true;
  const sig = /** @type {HTMLSelectElement} */ ($("sigSelect"));
  sig.innerHTML = TIME_SIGNATURES.map((x) => `<option value="${x.id}">${x.id}</option>`).join("");
  const savedSig = TIME_SIGNATURES.find((x) => x.beats === store.settings.metronomeBeats) || TIME_SIGNATURES[2];
  sig.value = savedSig.id;
  if (!rhythmTransport.running) {
    rhythmTransport.setSignature(savedSig.id);
    rhythmTransport.setBpm(store.settings.metronomeBpm);
  }
  rhythmTransport.setVolume(Math.max(0.25, store.settings.metronomeVolume));

  sig.addEventListener("change", () => {
    rhythmTransport.setSignature(sig.value);
    store.settings.metronomeBeats = rhythmTransport.sig.beats;
    store.changed("settings");
    renderDots();
  });
  const setBpm = (/** @type {number} */ v) => {
    const next = rhythmTransport.setBpm(v);
    store.settings.metronomeBpm = next;
    store.changed("settings");
    syncBpm();
  };
  $("bpmDown").addEventListener("click", () => setBpm(rhythmTransport.bpm - 1));
  $("bpmUp").addEventListener("click", () => setBpm(rhythmTransport.bpm + 1));
  $("bpmRange").addEventListener("input", (e) => setBpm(Number(/** @type {HTMLInputElement} */ (e.target).value)));
  $("bpmInput").addEventListener("change", (e) => setBpm(Number(/** @type {HTMLInputElement} */ (e.target).value)));
  $("tapBtn").addEventListener("click", () => {
    const b = rhythmTransport.tap();
    if (b) {
      store.settings.metronomeBpm = b;
      store.changed("settings");
      syncBpm();
    }
    flash(0, "strong");
  });
  $("metroBtn").addEventListener("click", () => {
    rhythmTransport.toggle("click");
    syncMetroButton();
  });
  $("songTempoBtn").addEventListener("click", () => {
    const s = store.active();
    if (!s || s.readonly) return;
    store.update(s, { bpm: rhythmTransport.bpm });
    toast(t("tempoSaved", "Saved {bpm} BPM to the song", { bpm: rhythmTransport.bpm }), "success");
  });

  rhythmTransport.onEvent((ev) => {
    if (ev.type === "state") {
      syncBpm();
      if (sig.value !== rhythmTransport.sig.id) {
        sig.value = rhythmTransport.sig.id;
        renderDots();
      }
      return;
    }
    if (ev.mode === "track" || ev.type === "done") {
      lastClickEv = ev;
    }
    if (ev.type === "start") {
      syncMetroButton();
      syncClickStatus();
    } else if (ev.type === "stop" || ev.type === "done") {
      syncMetroButton();
      syncClickStatus();
      for (const d of $("beatDots").children) d.classList.remove("on");
    } else if (ev.type === "beat" || ev.type === "section" || ev.type === "countin") {
      flash(ev.beat, ev.accent);
      app.beatListeners.forEach((fn) => fn(ev.beat, ev.accent));
      if (ev.mode === "track") syncClickStatus();
    } else if (ev.type === "cue") {
      syncClickStatus(ev.cueText);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") rhythmTransport.reacquireWakeLock();
  });

  const followSong = (/** @type {any} */ s) => {
    if (s?.bpm && !rhythmTransport.running) {
      rhythmTransport.setBpm(s.bpm);
      syncBpm();
    }
    if (s?.clickTrack && !rhythmTransport.running) {
      rhythmTransport.loadTrack(s.clickTrack);
      renderClickTrackBuilder();
    }
    renderMetronome();
  };
  store.on("song-open", followSong);
  store.on("change", (/** @type {string} */ kind) => {
    if (kind === "settings") {
      rhythmTransport.setVolume(Math.max(0.25, store.settings.metronomeVolume));
    }
  });

  initClickTrackUI();
  renderDots();
  followSong(store.active());
  consumePendingTrack();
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
    setMetroMode(btn.dataset.metroMode === "track" ? "track" : "click");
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
  const on = rhythmTransport.mode === "track";
  if (playBtn) {
    playBtn.innerHTML = `<span data-icon="${on ? "stop" : "play"}"></span><span>${esc(on ? t("stop", "Stop") : t("playTrack", "Play track"))}</span>`;
    playBtn.classList.toggle("danger", on);
    playBtn.classList.toggle("primary", !on);
    playBtn.setAttribute("aria-pressed", String(on));
    paintIcons(playBtn);
  }
  if (pill) {
    if (!on || !lastClickEv || lastClickEv.type === "stop" || lastClickEv.type === "done") {
      pill.textContent = t("ctReady", "Ready · {n} sections", { n: rhythmTransport.track.sections.length });
      pill.classList.remove("live");
    } else if (lastClickEv.isCountIn) {
      pill.textContent = `${t("countIn", "Count-in")} · ${cuePhrase(null, rhythmTransport.track.countIn) || "1, 2, 3, 4"}`;
      pill.classList.add("live");
    } else {
      const secName = lastClickEv.section?.name || "Section";
      const cue = cueText ? ` · Cue: ${cueText}` : "";
      pill.textContent = `${secName} · Bar ${lastClickEv.bar}/${lastClickEv.totalBars}${cue}`;
      pill.classList.add("live");
    }
  }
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
  const tr = rhythmTransport.track;

  if (act === "play") {
    rhythmTransport.toggle("track");
    syncMetroButton();
    syncClickStatus();
    return;
  }
  if (act === "jump" && Number.isFinite(idx)) {
    if (rhythmTransport.mode === "track") rhythmTransport.jumpToSection(idx);
    else rhythmTransport.start("track", idx);
    syncMetroButton();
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
    const built = buildClickTrackFromChart(s.body, s.bpm || tr.bpm || rhythmTransport.bpm, sigEl?.value || tr.sig, s.title || "Song Click Track");
    rhythmTransport.loadTrack({ ...built, countIn: tr.countIn, voiceCues: tr.voiceCues, chimeCue: tr.chimeCue, panSplit: tr.panSplit });
    syncBpm();
    renderClickTrackBuilder();
    toast(t("builtClick", "Built {n} sections from chart", { n: rhythmTransport.track.sections.length }), "success");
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
    savePresetToStore(tr);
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
    const shareMod = await import("../core/share.js");
    const url = await shareMod.shareUrl(location.origin, shareMod.packClickTrack(tr));
    await navigator.clipboard?.writeText(url);
    toast(t("clickLinkCopied", "Click track /c/ link copied"), "success");
  } catch {
    toast(t("copyFailed", "Couldn't copy share link"), "error");
  }
}

/** @param {Event} e */
function onClickTrackChange(e) {
  const el = /** @type {HTMLInputElement|HTMLSelectElement} */ (e.target);
  const tr = rhythmTransport.track;
  const field = el.dataset.ctField;
  if (!field) return;

  if (field === "preset") {
    const found = getClickPresets().find((p) => p.id === el.value);
    if (found) {
      rhythmTransport.loadTrack(found);
      syncBpm();
      renderClickTrackBuilder();
    }
    return;
  }
  if (field === "name") { tr.name = el.value.trim() || "Click Track"; return; }
  if (field === "bpm") {
    const bpm = rhythmTransport.setBpm(Number(el.value) || 90);
    el.value = String(bpm);
    syncBpm();
    return;
  }
  if (field === "countIn") { tr.countIn = /** @type {any} */ (el.value); return; }
  if (field === "voiceCues") { tr.voiceCues = /** @type {HTMLInputElement} */ (el).checked; return; }
  if (field === "chimeCue") { tr.chimeCue = /** @type {HTMLInputElement} */ (el).checked; return; }
  if (field === "panSplit") {
    tr.panSplit = /** @type {HTMLInputElement} */ (el).checked;
    rhythmTransport.syncPan();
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
  if (el.dataset.ctField === "name") rhythmTransport.track.name = el.value;
}

export function renderClickTrackBuilder() {
  const host = document.getElementById("clickTrackPane");
  if (!host) return;
  const tr = rhythmTransport.track;
  const s = store.active();
  const presets = getClickPresets();
  const canSaveSong = Boolean(s && !s.readonly);
  const runningTrack = rhythmTransport.mode === "track";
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
    <div class="ct-sec${runningTrack && !lastClickEv?.isCountIn && lastClickEv?.sectionIndex === idx ? " active" : ""}" data-idx="${idx}">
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
      <button type="button" class="btn primary small" id="ctPlayBtn" data-ct-act="play"><span data-icon="${runningTrack ? "stop" : "play"}"></span><span>${esc(runningTrack ? t("stop", "Stop") : t("playTrack", "Play track"))}</span></button>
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

function renderDots() {
  $("beatDots").innerHTML = Array.from({ length: rhythmTransport.sig.beats }, (_, i) => `<span class="${i === 0 ? "down" : rhythmTransport.sig.accents.includes(i) ? "mid" : ""}"></span>`).join("");
}

/** @param {number} b @param {string} accent */
function flash(b, accent) {
  const dots = $("beatDots").children;
  for (let i = 0; i < dots.length; i++) dots[i].classList.toggle("on", i === b);
  $("beatDots").dataset.accent = accent;
}

function syncBpm() {
  /** @type {HTMLInputElement} */ ($("bpmInput")).value = String(rhythmTransport.bpm);
  /** @type {HTMLInputElement} */ ($("bpmRange")).value = String(rhythmTransport.bpm);
  const ctBpm = /** @type {HTMLInputElement|null} */ (document.querySelector("#clickTrackPane [data-ct-field='bpm']"));
  if (ctBpm) ctBpm.value = String(rhythmTransport.bpm);
}

export function syncMetroButton() {
  const b = $("metroBtn");
  const on = rhythmTransport.mode === "click";
  b.innerHTML = `<span data-icon="${on ? "stop" : "play"}"></span><span>${esc(on ? t("stop", "Stop") : t("start", "Start"))}</span>`;
  b.classList.toggle("danger", on);
  b.classList.toggle("primary", !on);
  b.setAttribute("aria-pressed", String(on));
  paintIcons(b);
  if (!rhythmTransport.running) for (const d of $("beatDots").children) d.classList.remove("on");
}

export function renderMetronome() {
  consumePendingTrack();
  const s = store.active();
  /** @type {HTMLButtonElement} */ ($("songTempoBtn")).disabled = !s || Boolean(s.readonly);
  syncBpm();
  syncMetroButton();
  if (metroMode === "track") renderClickTrackBuilder();
}
