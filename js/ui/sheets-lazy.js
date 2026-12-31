// @ts-check
// Thin async entry points so the dialog code (js/ui/sheets.js) loads on first use.
import { toast } from "./dom.js";
import { t } from "./i18n.js";

/**
 * Load a lazy chunk. After a new release, a tab that was open before it can't find the old
 * file names any more; say so and offer a reload instead of doing nothing.
 * @template T @param {() => Promise<T>} load @returns {Promise<T|null>}
 */
async function chunk(load) {
  try { return await load(); } catch {
    toast(t("loadFailed", "Couldn't load this screen. Check your connection, or reload to get the latest version."), "error", { ms: 9000, action: t("reload", "Reload"), onAction: () => location.reload() });
    return null;
  }
}

/** @param {string} id @param {any[]} args */
const call = async (id, args) => {
  const m = /** @type {any} */ (await chunk(() => import("./sheets.js")));
  return m ? m[id](...args) : undefined;
};

/** @param {...any} a */ export const openKeySheet = (...a) => call("openKeySheet", a);
/** @param {...any} a */ export const openDetails = (...a) => call("openDetails", a);
/** @param {string} [setId] */ export const openShare = (setId) => call("openShare", [setId]);
/** @param {string} [id] @param {string[]} [songIds] songs a new setlist starts with */ export const openSetlistEditor = (id, songIds) => call("openSetlistEditor", [id, songIds]);
/** @param {any} data */ export const openImportSet = (data, /** @type {string} */ source = "") => call("openImportSet", [data, source]);
export const openSettings = () => call("openSettings", []);
export const openSongSwitcher = () => call("openSongSwitcher", []);
/** QR encoder (loaded on first use). */
export const loadQr = () => chunk(() => import("../lib/qr.js"));
/** Play: instruments, tuner, metronome, drums and the audio engine. */
export const playModule = () => chunk(() => import("./playview.js"));
/** Circle of fifths. */
export const theoryModule = () => chunk(() => import("./theory.js"));
/** Stage view. */
export const stageModule = () => chunk(() => import("./stage.js"));
/** Google Drive backup. */
export const driveModule = () => chunk(() => import("../drive.js"));
/** Backup and restore. @param {string} [section] */
export const openBackup = async (section) => (await chunk(() => import("./backup.js")))?.openBackup(section);
/** Help and the guided tour. */
export const helpModule = () => chunk(() => import("./help.js"));
export const openHelp = async () => (await helpModule())?.openHelp();
export const startTour = async () => (await helpModule())?.startTour();
/** Chords screen and chord pop-ups. */
export const chordsModule = () => chunk(() => import("./chords.js"));
/** Direct chord audio player for Chart View, Peek, Stage, and Song Bank. */
export const chordHearModule = () => chunk(() => import("./chord-hear.js"));
/**
 * Attach direct-play single-tap + long-press/right-click diagram seam on `.ch` elements
 * without eagerly fetching `chord-hear.js` until the first chord tap.
 * @param {HTMLElement|null} container
 * @param {{ canPlay?: () => boolean, onDiagram?: (name: string) => void }} [o]
 */
export function bindChordTaps(container, { canPlay = () => true, onDiagram } = {}) {
  if (!container || container.dataset.chordBound === "1") return;
  container.dataset.chordBound = "1";
  let press = /** @type {ReturnType<typeof setTimeout>|null} */ (null);
  let long = false;
  const cancel = () => { if (press) { clearTimeout(press); press = null; } };
  const hitOf = (/** @type {EventTarget|null} */ tg) => {
    if (!canPlay() || !(tg instanceof Element)) return null;
    const el = /** @type {HTMLElement|null} */ (tg.closest(".ch"));
    const name = el?.textContent?.trim() || "";
    return el && name ? { el, name } : null;
  };
  container.addEventListener("pointerdown", (e) => {
    long = false;
    if ((e.pointerType === "mouse" && e.button !== 0) || !onDiagram) return;
    const h = hitOf(e.target);
    if (!h) return;
    cancel();
    press = setTimeout(() => { long = true; onDiagram(h.name); }, 450);
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) container.addEventListener(ev, cancel, { passive: true });
  container.addEventListener("click", (e) => {
    if (long) { long = false; e.preventDefault(); return; }
    const h = hitOf(e.target);
    if (!h) return;
    h.el.classList.remove("ringing"); void h.el.offsetWidth; h.el.classList.add("ringing");
    setTimeout(() => h.el.classList.remove("ringing"), 380);
    chordHearModule().then((m) => m?.hearChord(h.name));
  });
  container.addEventListener("contextmenu", (e) => {
    const h = hitOf(e.target);
    if (!h || !onDiagram) return;
    e.preventDefault(); cancel(); onDiagram(h.name);
  });
}
/** Song Bank: manager and public page. */
export const bankModule = () => chunk(() => import("./bank.js"));
/** @param {string} name */ export const openChordSheet = async (name) => (await chordsModule())?.openChordSheet(name);
export const openBankManager = async () => (await bankModule())?.openBankManager();
export const openConflictsSheet = async (/** @type {string} */ focusTitle = "") => (await chunk(() => import("./conflicts.js")))?.openConflictsSheet(focusTitle);
export const resolveSaveConflict = async (/** @type {any} */ candidate, /** @type {() => void} */ onCreate, /** @type {((s: any) => void)|undefined} */ onOpenExisting) => {
  const m = await chunk(() => import("./conflicts.js"));
  if (m) m.resolveSaveConflict(candidate, onCreate, onOpenExisting); else onCreate();
};
export const openLinksImport = (/** @type {string} */ text = "", /** @type {"link"|"audio"} */ tab = "link") => call("openLinksImport", [text, tab]);

/** Print every song in a setlist using the saved print layout. @param {string} id */
export async function printSetlist(id) {
  const m = await chunk(() => import("./exporter.js"));
  if (!m) return;
  let o = { columns: 1, landscape: false };
  try {
    const s = JSON.parse(localStorage.getItem("sonata_export_opts") || "{}");
    o = { columns: [1, 2, 3].includes(s.columns) ? s.columns : 1, landscape: Boolean(s.landscape) };
  } catch { /* defaults */ }
  m.printChart(o, id);
}
