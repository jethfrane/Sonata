// @ts-check
// Lazy-loaded Web MIDI 4-button foot-controller Learn UI and Stage listener.
import "../../css/lazy-stage-extra.css";
import { esc, icon, openSheet, paintIcons, toast } from "./dom.js";
import { t } from "./i18n.js";
import { store } from "./ctx.js";

/**
 * @typedef {"nextSong"|"prevSong"|"toggleScroll"|"toggleMetro"|"pageDown"|"pageUp"|"toggleNumbers"} MidiAction
 * @typedef {{ status: number, data1: number }} MidiBinding
 * @typedef {Partial<Record<MidiAction, MidiBinding>>} MidiMap
 * @typedef {Partial<Record<MidiAction, () => void>> & { onAction?: (action: MidiAction) => void }} MidiActionHandlers
 */

/** All mappable Stage foot-pedal actions. @type {readonly { id: MidiAction, key: string, fallback: string }[]} */
export const MIDI_ACTIONS = [
  { id: "prevSong", key: "midiActPrevSong", fallback: "Previous song" },
  { id: "nextSong", key: "midiActNextSong", fallback: "Next song" },
  { id: "toggleScroll", key: "midiActToggleScroll", fallback: "Toggle auto-scroll" },
  { id: "toggleMetro", key: "midiActToggleMetro", fallback: "Toggle metronome" },
  { id: "pageDown", key: "midiActPageDown", fallback: "Page down" },
  { id: "pageUp", key: "midiActPageUp", fallback: "Page up" },
  { id: "toggleNumbers", key: "midiActToggleNumbers", fallback: "Chords / Numbers" }
];

const VALID_ACTIONS = new Set(MIDI_ACTIONS.map((a) => a.id));
/** @type {readonly MidiAction[]} */
const DEFAULT_SLOTS = ["prevSong", "nextSong", "toggleScroll", "toggleMetro"];
const DEBOUNCE_MS = 160;

/** @type {any} */
let midiAccess = null;
/** @type {MidiActionHandlers|null} */
let activeHandlers = null;
/** @type {((binding: MidiBinding) => void)|null} */
let learnCallback = null;
/** @type {((inputs: string[]) => void)|null} */
let devicesCallback = null;
/** @type {Map<string, number>} */
const lastTrigger = new Map();

/** True when the browser exposes the Web MIDI API. */
export function isMidiSupported() {
  return typeof navigator !== "undefined" && typeof (/** @type {any} */ (navigator).requestMIDIAccess) === "function";
}

/**
 * Validate and return a clean copy of the persisted MIDI map from `store.settings.midiMap`.
 * @returns {MidiMap}
 */
export function getMidiMap() {
  const raw = /** @type {any} */ (store.settings).midiMap;
  /** @type {MidiMap} */
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!VALID_ACTIONS.has(/** @type {MidiAction} */ (k))) continue;
    if (!v || typeof v !== "object") continue;
    const status = Number(v.status);
    const data1 = Number(v.data1);
    if (Number.isInteger(status) && status >= 0x80 && status <= 0xEF && Number.isInteger(data1) && data1 >= 0 && data1 <= 127) {
      out[/** @type {MidiAction} */ (k)] = { status, data1 };
    }
  }
  return out;
}

/**
 * Persist MIDI mappings on `store.settings.midiMap` (omitted when empty so legacy settings stay clean).
 * @param {MidiMap} map
 */
export function saveMidiMap(map) {
  /** @type {MidiMap} */
  const clean = {};
  for (const [k, v] of Object.entries(map || {})) {
    if (!VALID_ACTIONS.has(/** @type {MidiAction} */ (k)) || !v) continue;
    clean[/** @type {MidiAction} */ (k)] = { status: Number(v.status) & 0xFF, data1: Number(v.data1) & 0x7F };
  }
  if (Object.keys(clean).length) /** @type {any} */ (store.settings).midiMap = clean;
  else delete /** @type {any} */ (store.settings).midiMap;
  store.changed("settings");
}

/** Format a MIDI binding as a short human-readable label (e.g. "CC #64 · Ch 1"). @param {MidiBinding|null|undefined} b */
export function formatMidiBinding(b) {
  if (!b) return t("midiUnassigned", "Not assigned");
  const cmd = b.status & 0xF0;
  const ch = (b.status & 0x0F) + 1;
  if (cmd === 0xB0) return `CC #${b.data1} · Ch ${ch}`;
  if (cmd === 0xC0) return `PC #${b.data1} · Ch ${ch}`;
  if (cmd === 0x90) return `Note ${b.data1} · Ch ${ch}`;
  return `0x${b.status.toString(16).toUpperCase()} #${b.data1}`;
}

/**
 * Extract a triggerable binding from a raw MIDI message, ignoring Note Off, CC release (0), and realtime clock.
 * @param {Uint8Array|number[]|null|undefined} data
 * @returns {MidiBinding|null}
 */
function parseMidiTrigger(data) {
  if (!data || data.length < 2) return null;
  const status = data[0];
  if (status < 0x80 || status >= 0xF0) return null; // ignore system realtime / sysex
  const cmd = status & 0xF0;
  const data1 = data[1] & 0x7F;
  const data2 = data.length > 2 ? (data[2] & 0x7F) : 127;
  if (cmd === 0x80) return null; // Note Off
  if (cmd === 0x90 && data2 === 0) return null; // Note On velocity 0 == Note Off
  if (cmd === 0xB0 && data2 === 0) return null; // Momentary CC release
  if (cmd !== 0x90 && cmd !== 0xB0 && cmd !== 0xC0) return null;
  return { status, data1 };
}

/** @param {any} event */
function handleMidiMessage(event) {
  const binding = parseMidiTrigger(event?.data);
  if (!binding) return;
  const key = `${binding.status}:${binding.data1}`;
  const now = Date.now();
  if (now - (lastTrigger.get(key) || 0) < DEBOUNCE_MS) return;
  lastTrigger.set(key, now);

  if (learnCallback) {
    const cb = learnCallback;
    learnCallback = null;
    cb(binding);
    return;
  }
  if (!activeHandlers) return;
  const map = getMidiMap();
  for (const [act, b] of Object.entries(map)) {
    if (b && b.status === binding.status && b.data1 === binding.data1) {
      const action = /** @type {MidiAction} */ (act);
      activeHandlers[action]?.();
      activeHandlers.onAction?.(action);
      break;
    }
  }
}

/** @returns {string[]} */
function connectedInputNames() {
  if (!midiAccess) return [];
  /** @type {string[]} */
  const names = [];
  for (const input of midiAccess.inputs.values()) {
    if (input.state !== "disconnected") names.push(input.name || t("midiUnknownDevice", "MIDI Controller"));
  }
  return names;
}

function attachInputs() {
  if (!midiAccess) return;
  for (const input of midiAccess.inputs.values()) {
    input.onmidimessage = handleMidiMessage;
  }
  devicesCallback?.(connectedInputNames());
}

/** @returns {Promise<boolean>} */
async function ensureMidiAccess() {
  if (!isMidiSupported()) return false;
  if (midiAccess) { attachInputs(); return true; }
  try {
    midiAccess = await /** @type {any} */ (navigator).requestMIDIAccess({ sysex: false });
    midiAccess.onstatechange = () => attachInputs();
    attachInputs();
    return true;
  } catch {
    return false;
  }
}

/**
 * Start listening to connected Web MIDI foot pedals and invoke `handlers` when mapped messages arrive.
 * Safe to call repeatedly (replaces active handlers without duplicating listeners).
 * @param {MidiActionHandlers} handlers
 * @returns {Promise<boolean>}
 */
export async function initMidiListener(handlers) {
  activeHandlers = handlers;
  return ensureMidiAccess();
}

/**
 * Detach all MIDI input listeners and clear active Stage callbacks.
 */
export function disposeMidiListener() {
  activeHandlers = null;
  learnCallback = null;
  devicesCallback = null;
  lastTrigger.clear();
  if (midiAccess) {
    midiAccess.onstatechange = null;
    for (const input of midiAccess.inputs.values()) input.onmidimessage = null;
    midiAccess = null;
  }
}

/**
 * Open the 4-button Web MIDI Foot Pedal Learn sheet.
 * Shows a clean fallback notice on browsers without Web MIDI (e.g. iOS Safari / Firefox).
 */
export function openMidiPedalSheet() {
  if (!isMidiSupported()) {
    openSheet({
      title: t("midiFootPedal", "MIDI Foot Pedal"),
      body: `<div class="form midi-panel">
        <div class="midi-status unsupported">${icon("midi")}<span>${esc(t("midiUnsupportedTitle", "Web MIDI is not available in this browser."))}</span></div>
        <p class="card-hint">${esc(t("midiUnsupportedHint", "To map a USB or Bluetooth MIDI foot controller, open Sonata in Chrome or Edge on desktop or Android. Bluetooth pedals in keyboard mode (Page Up / Page Down / Arrow keys / Space) already work in Stage mode on any browser, including iOS Safari."))}</p>
      </div>`,
      actions: [{ label: t("done", "Done"), kind: "primary" }]
    });
    return;
  }

  let map = getMidiMap();
  // Seed the 4 visible pedal slots with saved actions first, then defaults.
  const savedActions = /** @type {MidiAction[]} */ (Object.keys(map));
  /** @type {MidiAction[]} */
  const slots = [];
  for (const a of [...savedActions, ...DEFAULT_SLOTS, ...MIDI_ACTIONS.map((x) => x.id)]) {
    if (!slots.includes(a)) slots.push(a);
    if (slots.length === 4) break;
  }
  let learningSlot = -1;
  /** @type {string[]} */
  let devices = connectedInputNames();
  let accessState = /** @type {"loading"|"ready"|"denied"} */ (midiAccess ? "ready" : "loading");

  const actionOptions = (/** @type {MidiAction} */ selected) => MIDI_ACTIONS
    .map((a) => `<option value="${a.id}"${a.id === selected ? " selected" : ""}>${esc(t(a.key, a.fallback))}</option>`)
    .join("");

  const renderHtml = () => {
    const statusLine = accessState === "denied"
      ? `<p class="error-text">${esc(t("midiDenied", "MIDI permission was denied. Allow MIDI device access in your browser site settings and try again."))}</p>`
      : accessState === "loading"
        ? `<div class="midi-status">${icon("midi")}<span>${esc(t("midiConnecting", "Looking for MIDI foot controllers…"))}</span></div>`
        : devices.length
          ? `<div class="midi-status connected">${icon("midi")}<span>${esc(t("midiConnected", "Connected: {names}", { names: devices.join(", ") }))}</span></div>`
          : `<div class="midi-status">${icon("midi")}<span>${esc(t("midiNoneDetected", "No MIDI pedal detected yet. Connect a USB or Bluetooth MIDI foot controller, then tap Learn."))}</span></div>`;

    const rows = slots.map((act, idx) => {
      const binding = map[act] || null;
      const isLearning = learningSlot === idx;
      return `<div class="midi-slot" data-slot="${idx}">
        <div class="midi-slot-action">
          <strong>${esc(t("midiButtonN", "Pedal button {n}", { n: idx + 1 }))}</strong>
          <select class="select" data-midi-act="${idx}" aria-label="${esc(t("midiButtonN", "Pedal button {n}", { n: idx + 1 }))}">${actionOptions(act)}</select>
          <span class="midi-slot-binding">${esc(isLearning ? t("midiPressPedal", "Press pedal now…") : formatMidiBinding(binding))}</span>
        </div>
        <button type="button" class="btn small midi-learn-btn${isLearning ? " listening" : ""}" data-midi-learn="${idx}" aria-pressed="${isLearning}">${icon("midi")}${esc(isLearning ? t("cancel", "Cancel") : t("midiLearn", "Learn"))}</button>
        ${binding ? `<button type="button" class="btn small ghost midi-clear-btn" data-midi-clear="${idx}" aria-label="${esc(t("clear", "Clear"))}">${icon("x")}</button>` : ""}
      </div>`;
    }).join("");

    return `<div class="form midi-panel">
      ${statusLine}
      <p class="card-hint">${esc(t("midiIntro", "Assign up to 4 foot-pedal switches to control Stage mode hands-free. Tap Learn, then press the switch on your pedal."))}</p>
      <div class="midi-slots">${rows}</div>
      ${Object.keys(map).length ? `<div class="btn-row"><button type="button" class="btn small ghost danger-text" id="midiClearAll">${icon("trash")}${esc(t("midiClearAll", "Clear all mappings"))}</button></div>` : ""}
    </div>`;
  };

  const body = openSheet({
    title: t("midiFootPedal", "MIDI Foot Pedal"),
    body: renderHtml(),
    focus: false,
    actions: [{ label: t("done", "Done"), kind: "primary" }],
    onClose: () => {
      learningSlot = -1;
      learnCallback = null;
      devicesCallback = null;
      // If Stage isn't actively listening, release MIDI handles until needed.
      if (!activeHandlers) disposeMidiListener();
    }
  });

  const redraw = () => {
    body.innerHTML = renderHtml();
    paintIcons(body);
  };

  devicesCallback = (names) => {
    devices = names;
    if (accessState === "ready") redraw();
  };

  ensureMidiAccess().then((ok) => {
    accessState = ok ? "ready" : "denied";
    devices = connectedInputNames();
    if (body.isConnected) redraw();
  });

  body.addEventListener("change", (e) => {
    const sel = /** @type {HTMLSelectElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-midi-act]"));
    if (!sel) return;
    const idx = Number(sel.dataset.midiAct);
    const nextAct = /** @type {MidiAction} */ (sel.value);
    if (!VALID_ACTIONS.has(nextAct)) return;
    // If another slot already shows this action, swap them so all 4 slots remain distinct.
    const dup = slots.indexOf(nextAct);
    if (dup !== -1 && dup !== idx) slots[dup] = slots[idx];
    slots[idx] = nextAct;
    if (learningSlot === idx) { learningSlot = -1; learnCallback = null; }
    redraw();
  });

  body.addEventListener("click", (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const learnBtn = /** @type {HTMLElement|null} */ (target.closest("[data-midi-learn]"));
    if (learnBtn) {
      const idx = Number(learnBtn.dataset.midiLearn);
      if (learningSlot === idx) {
        learningSlot = -1;
        learnCallback = null;
        redraw();
        return;
      }
      learningSlot = idx;
      const act = slots[idx];
      learnCallback = (binding) => {
        // Remove any previous action bound to this exact MIDI message so one switch fires one action.
        for (const [k, b] of Object.entries(map)) {
          if (b && b.status === binding.status && b.data1 === binding.data1) delete map[/** @type {MidiAction} */ (k)];
        }
        map[act] = binding;
        saveMidiMap(map);
        learningSlot = -1;
        toast(t("midiLearned", "Mapped {msg}", { msg: formatMidiBinding(binding) }), "success");
        if (body.isConnected) redraw();
      };
      redraw();
      return;
    }

    const clearBtn = /** @type {HTMLElement|null} */ (target.closest("[data-midi-clear]"));
    if (clearBtn) {
      const idx = Number(clearBtn.dataset.midiClear);
      delete map[slots[idx]];
      saveMidiMap(map);
      redraw();
      return;
    }

    if (target.closest("#midiClearAll")) {
      map = {};
      saveMidiMap(map);
      learningSlot = -1;
      learnCallback = null;
      toast(t("midiCleared", "Cleared MIDI pedal mappings"), "info");
      redraw();
    }
  });
}
