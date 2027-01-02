// @ts-check
import "../../css/stage.css";
import "../../css/lazy-stage-extra.css";
import { $, esc, icon, setIcon, paintIcons, fitChart } from "./dom.js";
import { t } from "./i18n.js";
import { store, app, soundingKey, shapeKey, renderOptions, nudgeTranspose, tick, effectiveCapo } from "./ctx.js";
import { rhythmTransport } from "../audio.js";
import { TIME_SIGNATURES } from "../core/rhythm.js";
import { buildLines, linesToHtml } from "../core/chart.js";
import { keyShort, pretty } from "../core/music.js";
import { stepSetlist } from "./editor.js";
import { openSongSwitcher, openKeySheet, openChordSheet, chordHearModule } from "./sheets-lazy.js";

const THEMES = ["stage", "dark", "amber", "light"];
const THEME_LBL = /** @type {Record<string, [string, string]>} */ ({
  stage: ["stageOled", "OLED"],
  dark: ["stageDim", "Dim"],
  amber: ["stageAmber", "Amber"],
  light: ["stageLight", "Light"]
});
let open = false;
let scrolling = false;
let raf = 0;
let last = 0;
let pausedUntil = 0;
/** @type {ReturnType<typeof setTimeout>|undefined} */
let hideTimer;
/** @type {string} */
let mode = "chords";
/** @type {"nashville"|"roman"} */
let lastNumMode = "nashville";
let queueOpen = false;
/** @type {{ source: string, notes: Record<string, string> }} */
let leaderNotesCache = { source: "", notes: {} };
/** @type {typeof import("./midi-pedal.js")|null} */
let midiMod = null;

const stage = () => $("stage");
const scroller = () => $("stageScroll");

export function initStage() {
  if (!rhythmTransport.running) {
    const savedSig = TIME_SIGNATURES.find((x) => x.beats === store.settings.metronomeBeats) || TIME_SIGNATURES[2];
    rhythmTransport.setSignature(savedSig.id);
    rhythmTransport.setBpm(store.settings.metronomeBpm);
  }
  rhythmTransport.setVolume(Math.max(0.25, store.settings.metronomeVolume));
  $("stageExit").addEventListener("click", closeStage);
  $("stageSwitchBtn")?.addEventListener("click", () => openSongSwitcher());
  $("stagePrev").addEventListener("click", () => stepSetlist(-1));
  $("stageNext").addEventListener("click", () => stepSetlist(1));
  $("stageKeyDown").addEventListener("click", () => { tick(); nudgeTranspose(store.active(), -1); });
  $("stageKey").addEventListener("click", () => openKeySheet());
  $("stageKeyUp").addEventListener("click", () => { tick(); nudgeTranspose(store.active(), 1); });
  $("stageFontDown").addEventListener("click", () => font(-4));
  $("stageFontUp").addEventListener("click", () => font(4));
  $("stageMode").addEventListener("change", (e) => { mode = /** @type {HTMLSelectElement} */ (e.target).value; syncNumToggle(); renderStage(); });
  document.getElementById("stageNumToggleBtn")?.addEventListener("click", () => toggleNumbers());
  document.getElementById("stageQueueBtn")?.addEventListener("click", () => toggleQueue());
  document.getElementById("stageCuesBtn")?.addEventListener("click", () => {
    const s = store.active();
    if (s?.clickTrack?.sections?.length && rhythmTransport.mode !== "track" && rhythmTransport.track.id !== s.clickTrack.id) {
      rhythmTransport.loadTrack(s.clickTrack);
    }
    const next = !rhythmTransport.track.voiceCues;
    rhythmTransport.setVoiceCuesEnabled(next);
    if (s?.clickTrack && !s.readonly) {
      store.update(s, /** @type {any} */ ({ clickTrack: { ...s.clickTrack, voiceCues: next } }));
    }
    syncStageCuesBtn();
  });
  ensureQueueDrawer();
  $("stageScrollBtn").addEventListener("click", () => toggleScroll());
  $("stageSpeed").addEventListener("input", (e) => { store.settings.autoScrollSpeed = Number(/** @type {HTMLInputElement} */ (e.target).value); store.changed("settings"); });
  $("stageMetroBtn").addEventListener("click", () => {
    if (rhythmTransport.mode === "track") { rhythmTransport.stop(); return; }
    rhythmTransport.toggle("click");
  });
  $("stageThemeBtn").addEventListener("click", () => {
    const i = (THEMES.indexOf(store.settings.presTheme) + 1) % THEMES.length;
    store.settings.presTheme = THEMES[i];
    stage().dataset.theme = THEMES[i];
    const lbl = THEME_LBL[THEMES[i]] || THEME_LBL.stage;
    const name = t(lbl[0], lbl[1]);
    const el = document.getElementById("stageThemeLbl");
    if (el) el.textContent = name;
    const btn = document.getElementById("stageThemeBtn");
    if (btn) { const a = `${t("stageColors", "Stage colors")}: ${name}`; btn.setAttribute("aria-label", a); btn.title = a; }
    store.changed("settings");
  });
  chordHearModule().then((m) => m?.bindChordTaps($("stageChart"), {
    canPlay: () => mode === "chords" || mode === "chords-only",
    onDiagram: (name) => openChordSheet(name)
  }));
  // Tap the chart to show or hide the controls; scrolling by hand pauses auto-scroll.
  let downY = 0, moved = false;
  scroller().addEventListener("pointerdown", (e) => { downY = e.clientY; moved = false; pausedUntil = performance.now() + 1500; });
  scroller().addEventListener("pointermove", (e) => { if (Math.abs(e.clientY - downY) > 8) moved = true; });
  scroller().addEventListener("pointerup", (e) => {
    if (moved || /** @type {HTMLElement} */ (e.target).closest("button,select,input,a,.ch")) return;
    stage().classList.toggle("chrome-hidden");
  });
  scroller().addEventListener("wheel", () => { pausedUntil = performance.now() + 1500; }, { passive: true });
  stage().addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") wake(); });
  document.addEventListener("keydown", onKey);
  // Turning the phone changes the width, so the fitted size is worked out again.
  let resizeRaf = 0;
  window.addEventListener("resize", () => {
    if (!open || resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; if (open) { measureChrome(); fitWidth(); } });
  }, { passive: true });
  // Full screen is a choice: a button (and the F key), never forced when the stage opens.
  $("stageFsBtn").addEventListener("click", toggleFullscreen);
  document.addEventListener("fullscreenchange", syncFullscreen);
  document.addEventListener("webkitfullscreenchange", syncFullscreen);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") rhythmTransport.reacquireWakeLock(); });
  // Live Click Track section & bar pill inside #stageDock
  const dock = $("stageDock");
  if (dock && !document.getElementById("stageClickPill")) {
    const pill = document.createElement("span");
    pill.id = "stageClickPill";
    pill.className = "stage-click-pill";
    pill.hidden = true;
    pill.setAttribute("aria-live", "polite");
    const beatEl = document.getElementById("stageBeat");
    if (beatEl && beatEl.nextSibling) dock.insertBefore(pill, beatEl.nextSibling);
    else dock.appendChild(pill);
  }
  rhythmTransport.onEvent((ev) => {
    if (ev.type === "state") {
      const bpmEl = document.getElementById("stageBpm");
      if (bpmEl) bpmEl.textContent = String(rhythmTransport.bpm);
      syncStageCuesBtn();
      return;
    }
    if (ev.type === "start") {
      $("stageMetroBtn").classList.toggle("on", rhythmTransport.running);
      syncStageClickPill(ev.mode === "track" ? ev : null);
      syncStageCuesBtn();
    } else if (ev.type === "stop" || ev.type === "done") {
      $("stageMetroBtn").classList.toggle("on", rhythmTransport.running);
      syncStageClickPill(null);
      syncStageCuesBtn();
    } else if (ev.type === "beat" || ev.type === "section" || ev.type === "countin") {
      pulseStageBeat(ev.beat);
      if (ev.mode === "track") syncStageClickPill(ev);
    } else if (ev.type === "cue" && ev.mode === "track") {
      syncStageClickPill(ev);
    }
  });
  store.on("change", (/** @type {string} */ kind) => {
    if (kind === "settings") rhythmTransport.setVolume(Math.max(0.25, store.settings.metronomeVolume));
    if (open && kind !== "settings") renderStage();
  });
  store.on("song-open", () => { if (open) { scroller().scrollTop = 0; renderStage(); } });
  store.on("setlist", () => { if (open) renderStage(); });
  if ("ResizeObserver" in window) {
    const ro = new ResizeObserver(() => { if (open) measureChrome(); });
    ro.observe($("stageTop"));
    ro.observe($("stageDock"));
  }
}

/** @param {KeyboardEvent} e */
function onKey(e) {
  if (!open || /** @type {HTMLDialogElement} */ ($("sheet")).open) return;
  const tag = /** @type {HTMLElement} */ (e.target).tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
  // Space and Enter must still press a focused button or link.
  if ((tag === "BUTTON" || tag === "A") && (e.key === " " || e.key === "Enter")) return;
  if (e.key === "Escape") { e.preventDefault(); if (queueOpen) closeQueue(); else closeStage(); }
  else if (e.key === " ") { e.preventDefault(); toggleScroll(); }
  else if (e.key === "ArrowRight") { if (store.currentSetlist() || (!store.active()?.readonly && store.songs.length > 1)) { e.preventDefault(); stepSetlist(1); } }
  else if (e.key === "ArrowLeft") { if (store.currentSetlist() || (!store.active()?.readonly && store.songs.length > 1)) { e.preventDefault(); stepSetlist(-1); } }
  else if (e.key === "ArrowUp" && scrolling) { e.preventDefault(); speed(5); }
  else if (e.key === "ArrowDown" && scrolling) { e.preventDefault(); speed(-5); }
  // Page-turner pedals send Page Down/Up or the down/up arrows: one screen at a time, then the next song.
  else if (e.key === "PageDown" || e.key === "ArrowDown") { e.preventDefault(); page(1); }
  else if (e.key === "PageUp" || e.key === "ArrowUp") { e.preventDefault(); page(-1); }
  else if (e.key === "f" || e.key === "F") { if (!e.metaKey && !e.ctrlKey && !e.altKey) toggleFullscreen(); }
  else if (e.key === "]" || e.key === "=") font(4);
  else if (e.key === "[" || e.key === "-") font(-4);
}

/**
 * Move one screen of chart (a little overlap keeps your place). At the end of a song in a setlist the
 * next press opens the next song; at the top, the previous one.
 * @param {1|-1} dir
 */
function page(dir) {
  const el = scroller();
  const top = $("stageTop").offsetHeight, dock = $("stageDock").offsetHeight;
  const chart = $("stageChart").getBoundingClientRect();
  const view = el.getBoundingClientRect();
  const cur = store.currentSetlist();
  const atEnd = chart.bottom <= view.bottom - (stage().classList.contains("chrome-hidden") ? 0 : dock) + 2;
  const atTop = el.scrollTop <= 1;
  pausedUntil = performance.now() + 1500;
  if (dir > 0 && atEnd) { if (cur && cur.index < cur.songs.length - 1) stepSetlist(1); return; }
  if (dir < 0 && atTop) { if (cur && cur.index > 0) stepSetlist(-1); return; }
  const step = Math.max(120, (el.clientHeight - top - dock) * 0.85);
  const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollBy({ top: dir * step, behavior: smooth ? "smooth" : "auto" });
}

/** @param {number} d */
function speed(d) {
  store.settings.autoScrollSpeed = Math.max(5, Math.min(180, store.settings.autoScrollSpeed + d));
  /** @type {HTMLInputElement} */ ($("stageSpeed")).value = String(store.settings.autoScrollSpeed);
  store.changed("settings");
}

/** @param {number} d */
function font(d) {
  store.settings.presentationFontSize = Math.max(18, Math.min(120, store.settings.presentationFontSize + d));
  stage().style.setProperty("--stage-font", `${store.settings.presentationFontSize}px`);
  store.changed("settings");
}

function wake() {
  stage().classList.remove("chrome-hidden");
  clearTimeout(hideTimer);
  if (scrolling) hideTimer = setTimeout(() => stage().classList.add("chrome-hidden"), 3500);
}

/** @param {number} b */
function pulseStageBeat(b) {
  const el = $("stageBeat");
  el.classList.toggle("down", b === 0);
  if (typeof el.animate === "function") {
    el.classList.add("on");
    el.animate([{ opacity: 1, transform: "scale(1.28)" }, { opacity: 0.2, transform: "scale(0.9)" }], { duration: 220, easing: "ease-out" });
  } else {
    el.classList.remove("on");
    requestAnimationFrame(() => el.classList.add("on"));
  }
}

/** @param {import("../core/rhythm.js").ClickEvent|null} ev */
function syncStageClickPill(ev) {
  const pill = document.getElementById("stageClickPill");
  if (!pill) return;
  if (!ev || rhythmTransport.mode !== "track") {
    pill.hidden = true;
    pill.textContent = "";
    return;
  }
  pill.hidden = false;
  if (ev.isCountIn) {
    pill.textContent = t("countIn", "Count-in");
  } else {
    const name = ev.section?.name || "Section";
    pill.textContent = `${name} · ${ev.bar}/${ev.totalBars}`;
  }
  if (open) measureChrome();
}

const fsElement = () => document.fullscreenElement || /** @type {any} */ (document).webkitFullscreenElement || null;
/** Whether this device can put the stage in full screen (iPhone cannot). */
const fsRequest = () => { const el = /** @type {any} */ (stage()); return el.requestFullscreen || el.webkitRequestFullscreen || null; };

function toggleFullscreen() {
  try {
    if (fsElement()) { const exit = document.exitFullscreen || /** @type {any} */ (document).webkitExitFullscreen; exit?.call(document)?.catch?.(() => {}); }
    else fsRequest()?.call(stage())?.catch?.(() => {});
  } catch { /* not allowed */ }
}

/** Show the button only where full screen exists, and keep its icon and label in step. */
function syncFullscreen() {
  const b = $("stageFsBtn");
  const on = Boolean(fsElement());
  b.hidden = !fsRequest();
  b.setAttribute("aria-pressed", String(on));
  const label = on ? t("exitFullscreen", "Exit full screen") : t("fullscreen", "Full screen");
  b.setAttribute("aria-label", label);
  b.title = `${label} (F)`;
  setIcon(/** @type {HTMLElement} */ (b.firstElementChild), on ? "fullscreen-exit" : "fullscreen");
}

/** @type {((on: boolean) => void)|null} */
let stageListener = null;
export const isStageOpen = () => open;
/** @param {(on: boolean) => void} fn */
export function onStageChange(fn) { stageListener = fn; }

export function openStage() {
  const s = store.active();
  if (!s) return;
  open = true;
  mode = store.settings.viewMode;
  /** @type {HTMLSelectElement} */ ($("stageMode")).value = mode;
  syncNumToggle();
  /** @type {HTMLInputElement} */ ($("stageSpeed")).value = String(store.settings.autoScrollSpeed);
  stage().dataset.theme = store.settings.presTheme;
  stage().style.setProperty("--stage-font", `${store.settings.presentationFontSize}px`);
  stage().hidden = false;
  stage().classList.remove("chrome-hidden");
  document.body.classList.add("stage-open");
  scroller().scrollTop = 0;
  if (s.clickTrack?.sections?.length && !rhythmTransport.running) rhythmTransport.loadTrack(s.clickTrack);
  if (s.bpm && !rhythmTransport.running) rhythmTransport.setBpm(s.bpm);
  renderStage();
  paintIcons(stage());
  syncFullscreen();
  $("stageMetroBtn").classList.toggle("on", rhythmTransport.running);
  syncStageCuesBtn();
  rhythmTransport.acquireWakeLock("stage");
  scroller().focus({ preventScroll: true });
  if (store.currentSetlist()?.set?.source) import("./liveset.js").then((m) => m.checkActiveLiveSet({ prompt: true })).catch(() => {});
  const midiMap = store.settings.midiMap;
  if (midiMap && Object.keys(midiMap).length) {
    import("./midi-pedal.js").then((m) => {
      midiMod = m;
      if (!open) return;
      m.initMidiListener({
        nextSong: () => stepSetlist(1),
        prevSong: () => stepSetlist(-1),
        toggleScroll: () => toggleScroll(),
        toggleMetro: () => {
          if (rhythmTransport.mode === "track") rhythmTransport.stop();
          else rhythmTransport.toggle("click");
        },
        pageDown: () => page(1),
        pageUp: () => page(-1),
        toggleNumbers: () => toggleNumbers()
      });
    }).catch(() => {});
  }
  stageListener?.(true);
}

export function closeStage() {
  if (!open) return;
  open = false;
  closeQueue();
  stopScroll();
  midiMod?.disposeMidiListener();
  stage().hidden = true;
  document.body.classList.remove("stage-open");
  if (fsElement()) toggleFullscreen();
  rhythmTransport.releaseWakeLock("stage");
  // A click started from the stage dock should not keep ticking after you leave.
  if (rhythmTransport.mode === "click" && app.view !== "play") rhythmTransport.stop();
  stageListener?.(false);
}

function renderStage() {
  const s = store.active();
  if (!s) return;
  $("stageTitle").textContent = s.title;
  const k = soundingKey(s);
  const capo = effectiveCapo(s);
  const meta = [s.artist, capo ? t("capoShapes", "Capo {n} · {key} shapes", { n: capo, key: pretty(keyShort(shapeKey(s))) }) : "", s.bpm ? `${s.bpm} BPM` : ""].filter(Boolean).join(" · ");
  $("stageMeta").textContent = meta;
  $("stageKey").textContent = pretty(keyShort(k));
  const lbl = THEME_LBL[store.settings.presTheme] || THEME_LBL.stage;
  const themeName = t(lbl[0], lbl[1]);
  const themeLbl = document.getElementById("stageThemeLbl");
  if (themeLbl) themeLbl.textContent = themeName;
  const themeBtn = document.getElementById("stageThemeBtn");
  if (themeBtn) { const a = `${t("stageColors", "Stage colors")}: ${themeName}`; themeBtn.setAttribute("aria-label", a); themeBtn.title = a; }
  $("stageBpm").textContent = String(rhythmTransport.bpm);
  const cur = store.currentSetlist();
  const canStep = Boolean(cur) || (!s.readonly && store.songs.length > 1);
  // Setlist / library steppers sit at the ends of the bottom dock, under the thumbs.
  $("stageCount").hidden = !canStep;
  $("stagePrev").hidden = !canStep;
  $("stageNext").hidden = !canStep;
  if (cur) {
    $("stageCount").textContent = `${cur.index + 1}/${cur.songs.length}`;
    /** @type {HTMLButtonElement} */ ($("stagePrev")).disabled = cur.index <= 0;
    /** @type {HTMLButtonElement} */ ($("stageNext")).disabled = cur.index >= cur.songs.length - 1;
  } else if (canStep) {
    const idx = Math.max(0, store.songs.findIndex((x) => x.id === s.id));
    $("stageCount").textContent = `${idx + 1}/${store.songs.length}`;
    /** @type {HTMLButtonElement} */ ($("stagePrev")).disabled = idx <= 0;
    /** @type {HTMLButtonElement} */ ($("stageNext")).disabled = idx >= store.songs.length - 1;
  }
  const qBtn = document.getElementById("stageQueueBtn");
  const qLbl = document.getElementById("stageQueueLabel");
  if (qBtn) {
    const showQ = Boolean(cur && cur.songs.length > 0);
    qBtn.hidden = !showQ;
    if (showQ && cur && qLbl) qLbl.textContent = t("stageQueueCount", "Setlist {i}/{n}", { i: cur.index + 1, n: cur.songs.length });
    if (!showQ && queueOpen) closeQueue();
    else if (queueOpen) renderQueueList();
  }
  syncNumToggle();
  syncStageCuesBtn();
  measureChrome();
  const lines = s.body.trim() ? buildLines(s.body, renderOptions(s, /** @type {any} */ (mode))) : [];
  $("stageChart").innerHTML = lines.length
    ? linesToHtml(lines)
    : `<p class="chart-empty">${esc(t("stageEmpty", "This song has no chart yet."))}</p>`;
  fitWidth();
}

/**
 * With chords, the chart is as large as fits its widest line (never above the size picked with
 * A−/A+), so a chord never parts from its word. Lyrics alone may wrap, so they keep the full size.
 */
function fitWidth() {
  const px = mode === "lyrics" ? 0 : fitChart($("stageChart"), 14);
  if (px) stage().style.setProperty("--stage-fit", `${px}px`);
  else stage().style.removeProperty("--stage-fit");
}

/** The bars float over the chart; the chart is padded by their height so nothing starts under them. */
function measureChrome() {
  const top = $("stageTop").offsetHeight;
  const dock = $("stageDock").offsetHeight;
  stage().style.setProperty("--stage-top-h", `${top}px`);
  stage().style.setProperty("--stage-dock-h", `${dock}px`);
}

function toggleScroll() { scrolling ? stopScroll() : startScroll(); }

function startScroll() {
  scrolling = true;
  setIcon($("stageScrollBtn"), "pause");
  $("stageScrollBtn").classList.add("on");
  last = performance.now();
  let carry = 0;
  const step = (/** @type {number} */ now) => {
    if (!scrolling) return;
    const dt = Math.min(100, now - last) / 1000;
    last = now;
    const el = scroller();
    if (now > pausedUntil) {
      carry += store.settings.autoScrollSpeed * dt;
      const px = Math.floor(carry);
      if (px) { el.scrollTop += px; carry -= px; }
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) { stopScroll(); return; }
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  wake();
}

function stopScroll() {
  scrolling = false;
  cancelAnimationFrame(raf);
  setIcon($("stageScrollBtn"), "play");
  $("stageScrollBtn").classList.remove("on");
  wake();
}

function syncNumToggle() {
  if (mode === "nashville" || mode === "roman") lastNumMode = mode;
  const btn = document.getElementById("stageNumToggleBtn");
  if (!btn) return;
  const isNum = mode === "nashville" || mode === "roman";
  btn.classList.toggle("on", isNum);
  btn.setAttribute("aria-pressed", String(isNum));
}

function toggleNumbers() {
  mode = mode === "nashville" || mode === "roman" ? "chords" : lastNumMode;
  /** @type {HTMLSelectElement} */ ($("stageMode")).value = mode;
  syncNumToggle();
  renderStage();
}

function syncStageCuesBtn() {
  const btn = document.getElementById("stageCuesBtn");
  if (!btn) return;
  const s = store.active();
  const hasTrack = Boolean(s?.clickTrack?.sections?.length) || rhythmTransport.mode === "track";
  btn.hidden = !hasTrack;
  if (!hasTrack) return;
  const on = rhythmTransport.mode === "track"
    ? Boolean(rhythmTransport.track.voiceCues)
    : (s?.clickTrack ? s.clickTrack.voiceCues !== false : Boolean(rhythmTransport.track.voiceCues));
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", String(on));
}

function ensureQueueDrawer() {
  if (document.getElementById("stageQueueDrawer")) return;
  const backdrop = document.createElement("div");
  backdrop.id = "stageQueueBackdrop";
  backdrop.className = "stage-queue-backdrop";
  backdrop.hidden = true;
  backdrop.addEventListener("click", closeQueue);

  const drawer = document.createElement("aside");
  drawer.id = "stageQueueDrawer";
  drawer.className = "stage-queue-drawer";
  drawer.setAttribute("role", "dialog");
  drawer.setAttribute("aria-label", t("stageQueue", "Setlist queue"));
  drawer.hidden = true;
  drawer.innerHTML = `<div class="stage-queue-head"><h3 id="stageQueueTitle"></h3><button class="icon-btn" id="stageQueueClose" type="button" aria-label="${esc(t("close", "Close"))}">${icon("x")}</button></div><div class="stage-queue-list" id="stageQueueList"></div>`;
  drawer.querySelector("#stageQueueClose")?.addEventListener("click", closeQueue);
  drawer.querySelector("#stageQueueList")?.addEventListener("click", (e) => {
    const item = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-q-idx]"));
    if (!item) return;
    const cur = store.currentSetlist();
    if (!cur) return;
    store.playSetlist(cur.set.id, Number(item.dataset.qIdx));
    closeQueue();
  });
  stage().append(backdrop, drawer);
}

/** @param {string} sourceId */
function loadLeaderNotes(sourceId) {
  if (!sourceId || leaderNotesCache.source === sourceId) return;
  import("./liveset.js").then((m) => {
    const fn = /** @type {any} */ (m).getLeaderNotes;
    const notes = typeof fn === "function" ? fn(sourceId) || {} : {};
    leaderNotesCache = { source: sourceId, notes };
    if (queueOpen) renderQueueList();
  }).catch(() => {});
}

function renderQueueList() {
  const cur = store.currentSetlist();
  const list = document.getElementById("stageQueueList");
  const titleEl = document.getElementById("stageQueueTitle");
  if (!cur || !list) { closeQueue(); return; }
  if (titleEl) titleEl.textContent = cur.set.title || t("stageQueue", "Setlist queue");
  const sourceId = cur.set.source || "";
  if (sourceId) loadLeaderNotes(sourceId);
  const leaderNotes = sourceId && leaderNotesCache.source === sourceId ? leaderNotesCache.notes : {};
  const slots = store.setlistSlots(cur.set);
  list.innerHTML = slots.map(({ song, item }, i) => {
    const active = i === cur.index;
    const leaderNote = leaderNotes[song.id] || "";
    const personalNote = item.note || "";
    const hasNote = Boolean(personalNote || leaderNote);
    const sub = personalNote || leaderNote || song.artist || "";
    const key = pretty(keyShort(soundingKey(song, item)));
    return `<button type="button" class="stage-queue-item${active ? " active" : ""}" data-q-idx="${i}"${active ? ' aria-current="true"' : ""}>` +
      `<span class="stage-queue-num">${i + 1}</span>` +
      `<span class="stage-queue-info"><strong>${esc(song.title)}</strong>${sub ? `<small>${esc(sub)}</small>` : ""}</span>` +
      `${hasNote ? `<span class="stage-queue-note-dot" title="${esc(t("stageQueueNote", "Has note"))}"></span>` : ""}` +
      `<span class="stage-queue-key">${esc(key)}</span>` +
      `</button>`;
  }).join("");
}

function openQueue() {
  if (!store.currentSetlist()) return;
  ensureQueueDrawer();
  renderQueueList();
  queueOpen = true;
  const backdrop = document.getElementById("stageQueueBackdrop");
  const drawer = document.getElementById("stageQueueDrawer");
  if (backdrop) backdrop.hidden = false;
  if (drawer) {
    drawer.hidden = false;
    requestAnimationFrame(() => drawer.classList.add("open"));
  }
  document.getElementById("stageQueueBtn")?.setAttribute("aria-expanded", "true");
}

function closeQueue() {
  if (!queueOpen) return;
  queueOpen = false;
  const backdrop = document.getElementById("stageQueueBackdrop");
  const drawer = document.getElementById("stageQueueDrawer");
  if (backdrop) backdrop.hidden = true;
  if (drawer) {
    drawer.classList.remove("open");
    drawer.hidden = true;
  }
  document.getElementById("stageQueueBtn")?.setAttribute("aria-expanded", "false");
}

function toggleQueue() { queueOpen ? closeQueue() : openQueue(); }
