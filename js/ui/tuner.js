// @ts-check
import { $, esc, toast, paintIcons } from "./dom.js";
import { t } from "./i18n.js";
import { store } from "./ctx.js";
import { audio, pluck } from "../audio.js";
import { detectPitch, TunerTracker, tunerLeds, LED_COUNT } from "../core/pitch.js";
import { TUNINGS, TUNER_PRESET_IDS, normalizeTuningId } from "../core/tunings.js";
import { pretty, SHARP_NOTES } from "../core/music.js";

/** @typedef {import("../core/tunings.js").TuningId} TuningId */
/** @typedef {import("../core/tunings.js").TuningDef} TuningDef */

const tracker = new TunerTracker("guitar");
/** @type {((id: TuningId) => void)|null} */
let tuningChangeCb = null;

/** @type {MediaStream|null} */
let stream = null;
/** @type {MediaStreamAudioSourceNode|null} */
let sourceNode = null;
/** @type {AnalyserNode|null} */
let analyser = null;
/** @type {ReturnType<typeof setInterval>|undefined} */
let timer;
/** Cached needle element so the 45ms loop never rebuilds the static gauge SVG. @type {SVGGElement|null} */
let needleEl = null;
/** Cached LED segments inside the ±50 ct strobe/cent meter bar. @type {HTMLElement[]} */
let ledEls = [];
let lastHeard = 0;
let enhanced = false;

/** Dynamically inject tuning preset pills, ±50 ct LED cent bar, and Lock string toggle without breaking index.html IDs. */
function enhanceTunerUI() {
  if (enhanced) return;
  const host = document.getElementById("tuner");
  if (!host) return;
  enhanced = true;

  // 1. On-card tuning preset pills above the gauge
  const presetRow = document.createElement("div");
  presetRow.className = "tuner-presets";
  presetRow.setAttribute("role", "group");
  presetRow.setAttribute("aria-label", t("tuningPresets", "Tuning presets"));
  presetRow.innerHTML = TUNER_PRESET_IDS.map((id) => {
    const p = TUNINGS[id];
    return `<button type="button" class="chip tuner-preset" data-tuner-preset="${p.id}" aria-pressed="${p.id === tracker.tuningId}">${esc(p.label)}</button>`;
  }).join("");
  presetRow.addEventListener("click", (e) => {
    const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-tuner-preset]"));
    if (!btn || !btn.dataset.tunerPreset) return;
    const nextId = normalizeTuningId(btn.dataset.tunerPreset);
    tracker.setTuning(nextId);
    syncPresetPills();
    renderTunerStrings();
    syncLockBtn();
    tuningChangeCb?.(tracker.tuningId);
  });
  host.insertBefore(presetRow, host.firstChild);

  // 2. ±50 ct LED cent meter bar inside the readout panel
  const readout = host.querySelector(".tuner-readout");
  if (readout) {
    const bar = document.createElement("div");
    bar.className = "tuner-led-bar";
    bar.id = "tunerLedBar";
    bar.setAttribute("aria-hidden", "true");
    bar.innerHTML = `<span class="tuner-led-end">−50</span><div class="tuner-leds">${
      Array.from({ length: LED_COUNT }, (_, i) => {
        const ct = (i - 10) * 5;
        return `<span class="tuner-led${ct === 0 ? " zero" : ""}" data-ct="${ct}"></span>`;
      }).join("")
    }</div><span class="tuner-led-end">+50</span>`;
    readout.appendChild(bar);
    ledEls = /** @type {HTMLElement[]} */ ([...bar.querySelectorAll(".tuner-led")]);
  }

  // 3. Lock string toggle next to Start/Stop button
  const actions = host.querySelector(".tuner-actions");
  if (actions) {
    const lockBtn = document.createElement("button");
    lockBtn.type = "button";
    lockBtn.id = "tunerLockBtn";
    lockBtn.className = "btn tuner-lock-btn";
    lockBtn.setAttribute("aria-pressed", "false");
    lockBtn.textContent = t("lockString", "Lock string");
    lockBtn.addEventListener("click", () => {
      tracker.setLock(!tracker.lockString);
      syncLockBtn();
      renderTunerStrings();
    });
    actions.appendChild(lockBtn);
  }
}

function syncPresetPills() {
  document.querySelectorAll("#tuner .tuner-preset").forEach((el) => {
    const btn = /** @type {HTMLButtonElement} */ (el);
    const on = btn.dataset.tunerPreset === tracker.tuningId;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });
}

function syncLockBtn() {
  const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById("tunerLockBtn"));
  if (!btn) return;
  btn.classList.toggle("on", tracker.lockString);
  btn.setAttribute("aria-pressed", String(tracker.lockString));
  if (tracker.lockString && tracker.lockedMidi >= 0) {
    const lbl = `${pretty(SHARP_NOTES[tracker.lockedMidi % 12])}${Math.floor(tracker.lockedMidi / 12) - 1}`;
    btn.textContent = `${t("lockedTo", "Locked")}: ${lbl}`;
  } else {
    btn.textContent = t("lockString", "Lock string");
  }
}

/** Paint the 21-LED ±50 ct bar from pure TunerTracker LED descriptors. @param {ReturnType<typeof tunerLeds>|null} leds @param {boolean} [good] */
function paintLedBar(leds, good = false) {
  if (!ledEls.length) return;
  const bar = document.getElementById("tunerLedBar");
  if (!leds) {
    bar?.classList.remove("live", "good");
    for (const el of ledEls) el.className = `tuner-led${el.dataset.ct === "0" ? " zero" : ""}`;
    return;
  }
  bar?.classList.add("live");
  bar?.classList.toggle("good", good);
  for (let i = 0; i < ledEls.length && i < leds.length; i++) {
    const led = leds[i];
    ledEls[i].className = `tuner-led${led.isZero ? " zero" : ""}${led.on ? ` on ${led.zone}` : ""}`;
  }
}

/**
 * Initialize the Tuner panel and bind optional bidirectional tuning sync back to Fretboard.
 * @param {TuningId|TuningDef|string} tun
 * @param {{ onTuningChange?: (id: TuningId) => void }} [opts]
 */
export function initTuner(tun, opts = {}) {
  tracker.setTuning(tun);
  tuningChangeCb = opts.onTuningChange || null;
  enhanceTunerUI();
  const a4 = /** @type {HTMLInputElement} */ ($("a4Input"));
  a4.value = String(store.settings.a4);
  a4.addEventListener("change", () => {
    const v = Math.round(Number(a4.value));
    store.settings.a4 = v >= 415 && v <= 466 ? v : 440;
    a4.value = String(store.settings.a4);
    store.changed("settings");
  });
  $("tunerBtn").addEventListener("click", () => (stream ? stopTuner() : startTuner()));
  $("tunerStrings").addEventListener("click", (e) => {
    const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-midi]"));
    if (!b) return;
    const m = Number(b.dataset.midi);
    if (tracker.lockString) {
      tracker.setLock(true, m);
      syncLockBtn();
      renderTunerStrings();
    }
    pluck(m, tracker.tuning.kind, 0.9);
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopTuner(); });
  syncPresetPills();
  syncLockBtn();
  drawGauge(null);
  paintLedBar(null);
  renderTunerStrings();
}

/** Sync Tuner tuning from Fretboard `#tuningSelect`. @param {TuningId|TuningDef|string} tun */
export function setTuning(tun) {
  tracker.setTuning(tun);
  syncPresetPills();
  syncLockBtn();
  renderTunerStrings();
}

export function renderTunerStrings() {
  const host = $("tunerStrings");
  if (!host) return;
  const activeMidi = tracker.lockString && tracker.lockedMidi >= 0 ? tracker.lockedMidi : tracker.targetMidi;
  host.innerHTML = tracker.tuning.strings.map((m) => {
    const name = SHARP_NOTES[m % 12];
    const isLocked = tracker.lockString && m === tracker.lockedMidi;
    return `<button type="button" class="string-btn${m === activeMidi ? " target" : ""}${isLocked ? " locked" : ""}" data-midi="${m}" aria-pressed="${m === activeMidi}"><strong>${esc(pretty(name))}</strong><small>${Math.floor(m / 12) - 1}</small></button>`;
  }).join("");
}

/** True while the browser's microphone prompt is open. */
let starting = false;
/** Bumped by every stop, so a microphone that arrives after Stop is released at once. */
let session = 0;

async function startTuner() {
  if (starting || stream) return;
  const ac = audio();
  if (!ac) return;
  starting = true;
  const mine = session;
  /** @type {MediaStream} */
  let got;
  if (!navigator.mediaDevices?.getUserMedia) {
    starting = false;
    toast(t("micUnsupported", "This browser can't use the microphone here. Try Safari or Chrome."), "error", { ms: 5000 });
    return;
  }
  try {
    got = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) {
    starting = false;
    const name = /** @type {any} */ (e)?.name;
    toast(name === "NotFoundError" || name === "OverconstrainedError" ? t("micUnavailable", "No microphone found.")
      : name === "NotReadableError" || name === "AbortError" ? t("micBusy", "The microphone is busy in another app (a call or recorder). Close it and try again.")
      : t("micDenied", "The tuner needs the microphone. Allow it in your browser settings."), "error", { ms: 6000 });
    return;
  }
  starting = false;
  if (mine !== session) { got.getTracks().forEach((tr) => tr.stop()); return; }
  stream = got;
  got.getAudioTracks().forEach((tr) => tr.addEventListener("ended", () => { if (stream === got) { stopTuner(); toast(t("micLost", "The microphone stopped. Tap Start to tune again."), "info", { ms: 4000 }); } }));
  clearInterval(timer);
  sourceNode?.disconnect();
  analyser?.disconnect();
  sourceNode = ac.createMediaStreamSource(stream);
  analyser = ac.createAnalyser();
  analyser.fftSize = 4096;
  sourceNode.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  tracker.reset();
  $("tuner").classList.add("live");
  setButton(true);
  $("tunerDetail").textContent = t("listening", "Listening…");
  timer = setInterval(() => {
    if (!analyser) return;
    analyser.getFloatTimeDomainData(buf);
    const r = detectPitch(buf, ac.sampleRate, { minFreq: tracker.tuning.kind === "bass" ? 28 : 55, maxFreq: 1400 });
    if (r && r.clarity > 0.75) { lastHeard = performance.now(); idleShown = false; update(r.freq); }
    else if (!idleShown && performance.now() - lastHeard > 1200) idle();
  }, 45);
}

/** The "listening" state is already on screen, so the 45 ms loop doesn't redraw it. */
let idleShown = false;

export function stopTuner() {
  session++;
  clearInterval(timer);
  timer = undefined;
  sourceNode?.disconnect();
  sourceNode = null;
  analyser?.disconnect();
  analyser = null;
  stream?.getTracks().forEach((tr) => tr.stop());
  stream = null;
  tracker.reset();
  $("tuner")?.classList.remove("live", "good");
  setButton(false);
  idle(t("tunerIdle", "Tap Start and play one string."));
  renderTunerStrings();
}

/** @param {boolean} on */
function setButton(on) {
  const b = $("tunerBtn");
  b.innerHTML = `<span data-icon="${on ? "stop" : "mic"}"></span><span>${esc(on ? t("stopTuner", "Stop tuner") : t("startTuner", "Start tuner"))}</span>`;
  b.classList.toggle("danger", on);
  b.classList.toggle("primary", !on);
  paintIcons(b);
}

/** @param {string} [text] */
function idle(text) {
  idleShown = true;
  tracker.reset();
  $("tunerNote").textContent = "—";
  $("tunerNote").className = "tuner-note";
  $("tunerDetail").textContent = text || t("listening", "Listening…");
  $("tuner").classList.remove("good");
  drawGauge(null);
  paintLedBar(null);
}

/** @param {number} freq */
function update(freq) {
  const prevTarget = tracker.targetMidi;
  const reading = tracker.feed(freq, store.settings.a4);
  if (!reading) return;
  if (reading.targetMidi !== prevTarget) renderTunerStrings();
  $("tunerNote").innerHTML = `${esc(pretty(reading.name))}<sub>${reading.octave}</sub>`;
  $("tunerNote").className = `tuner-note${reading.good ? " good" : ""}`;
  $("tuner").classList.toggle("good", reading.good);
  const signed = `${reading.cents > 0 ? "+" : ""}${reading.cents} ct`;
  const hint = reading.good ? t("inTune", "In tune") : reading.direction === "low" ? t("tooLow", "Low · tighten") : t("tooHigh", "High · loosen");
  $("tunerDetail").textContent = `${signed} · ${reading.freq.toFixed(1)} Hz · ${hint}`;
  drawGauge(reading.cents);
  paintLedBar(reading.leds, reading.good);
}

/** @param {number|null} cents */
function drawGauge(cents) {
  const svg = document.getElementById("tunerSvg");
  if (!svg) return;
  if (!needleEl || !needleEl.isConnected) {
    const cx = 120, cy = 120, r = 100;
    let ticks = "";
    for (let c = -50; c <= 50; c += 10) {
      const a = ((c / 50) * 60 - 90) * Math.PI / 180;
      const r1 = c === 0 ? 78 : 86;
      ticks += `<line x1="${(cx + r1 * Math.cos(a)).toFixed(1)}" y1="${(cy + r1 * Math.sin(a)).toFixed(1)}" x2="${(cx + r * Math.cos(a)).toFixed(1)}" y2="${(cy + r * Math.sin(a)).toFixed(1)}" class="${c === 0 ? "tick zero" : "tick"}"/>`;
    }
    const arc = (/** @type {number} */ c1, /** @type {number} */ c2, /** @type {string} */ cls) => {
      const a1 = ((c1 / 50) * 60 - 90) * Math.PI / 180, a2 = ((c2 / 50) * 60 - 90) * Math.PI / 180;
      return `<path class="${cls}" d="M${(cx + r * Math.cos(a1)).toFixed(1)} ${(cy + r * Math.sin(a1)).toFixed(1)}A${r} ${r} 0 0 1 ${(cx + r * Math.cos(a2)).toFixed(1)} ${(cy + r * Math.sin(a2)).toFixed(1)}"/>`;
    };
    svg.innerHTML = `${arc(-50, 50, "track")}${arc(-5, 5, "zone")}${ticks}
      <text x="22" y="128" class="g-lbl">♭</text><text x="210" y="128" class="g-lbl">♯</text>
      <g class="needle idle"><line x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - 92}"/><circle cx="${cx}" cy="${cy}" r="6"/></g>`;
    needleEl = /** @type {SVGGElement|null} */ (svg.querySelector(".needle"));
  }
  if (!needleEl) return;
  const v = cents === null ? 0 : Math.max(-50, Math.min(50, cents));
  needleEl.classList.toggle("idle", cents === null);
  needleEl.style.transform = `rotate(${(v / 50) * 60}deg)`;
}
