// @ts-check
// PDF, PNG, TXT and print. The PDF/PNG and QR code libraries load only when used.
import "../../css/lazy-print-export.css";
import { $, esc, icon, download, slug, openSheet, toast, copyText } from "./dom.js";
import { t } from "./i18n.js";
import { openShare } from "./sheets-lazy.js";
import { store, soundingKey, shapeKey, renderOptions, effectiveCapo } from "./ctx.js";
import { keyShort, pretty, parseKey } from "../core/music.js";
import { buildLines, linesToHtml } from "../core/chart.js";
import { buildCheatSheet, cheatSheetToText } from "../core/cheatsheet.js";
import { packSong, packSet, qrUrl } from "../core/share.js";
import { liveSetUrl } from "./liveset.js";

/** @typedef {{ columns: number, landscape: boolean }} ExportOptions */

/** Songs to export: the given setlist, the playing setlist, or the open song. @param {string} [setId] */
export function exportDocs(setId) {
  const set = setId ? store.setlists.find((x) => x.id === setId) : null;
  const cur = set ? { set, songs: store.setlistSongs(set) } : store.currentSetlist();
  /** @type {{ song: import("../core/store.js").Song, item: import("../core/store.js").SetlistItem | null }[]} */
  const entries = cur
    ? store.setlistSlots(cur.set).map(({ song, item }) => ({ song, item }))
    : [store.active()].filter(Boolean).map((song) => ({ song: /** @type {import("../core/store.js").Song} */ (song), item: null }));
  const mode = /** @type {any} */ (store.settings.viewMode);
  return entries.map(({ song, item }) => {
    const k = soundingKey(song, item);
    const key = pretty(keyShort(k));
    const capo = effectiveCapo(song, item);
    const meta = [`Key ${key}`];
    if (capo) meta.push(`Capo ${capo} (${pretty(keyShort(shapeKey(song, item)))} shapes)`);
    if (song.bpm) meta.push(`${song.bpm} BPM`);
    meta.push({ chords: "Chords", "chords-only": "Chords only", nashville: "Nashville numbers", roman: "Roman numerals", lyrics: "Lyrics" }[/** @type {"chords"} */ (mode)] || "Chords");
    return { title: song.title, artist: song.artist, creator: song.creator, key, capo, bpm: song.bpm, meta: meta.join("  ·  "), lines: buildLines(song.body, renderOptions(song, mode, item)) };
  });
}

const accent = () => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();

/** @param {string} name @param {ExportOptions} o @param {string} [setId] */
export async function exportPdf(name, o, setId) {
  const docs = exportDocs(setId);
  if (!docs.length) return;
  const { buildPdfSmall } = await import("../lib/export.js");
  download(`${slug(name || docs[0].title)}.pdf`, await buildPdfSmall(docs, { ...o, accent: accent() }));
}

/** @param {ExportOptions} o @param {string} [setId] */
export async function exportPng(o, setId) {
  const docs = exportDocs(setId);
  if (!docs.length) return;
  const { renderPngPages } = await import("../lib/export.js");
  const { qrModules } = await import("../lib/qr.js");
  await document.fonts?.ready;
  const set = setId ? store.setlists.find((x) => x.id === setId) : store.currentSetlist()?.set || null;
  const isSet = Boolean(set && docs.length > 1);
  const song = !isSet ? (set ? store.setlistSongs(set)[0] : store.active()) : null;
  let qr = null;
  let qrNote = "";
  if (set && isSet) {
    const target = set.liveId ? liveSetUrl(set.liveId, set.title) : await qrUrl(location.origin, packSet(set, store.setlistSongs(set)));
    qr = qrModules(target);
    if (qr) qrNote = "Scan with your phone camera";
  } else if (song && !song.readonly) {
    // Upper-case QR link: alphanumeric mode, a smaller code that scans more easily from paper.
    qr = qrModules(await qrUrl(location.origin, packSong(song)));
    if (qr) qrNote = "Scan with your phone camera";
  }
  if (!qr) { qr = qrModules(`${location.origin}/`); qrNote = "Scan with your phone camera"; }
  const pageGroups = await Promise.all(docs.map((doc, idx) => renderPngPages(doc, {
    ...o,
    accent: accent(),
    logo: null,
    qr: idx === 0 ? qr : null,
    qrNote: idx === 0 ? qrNote : "",
    qrTitle: isSet ? "Open setlist" : "Open chart",
    setLabel: isSet && set ? `${set.title} · Song ${idx + 1} of ${docs.length}` : ""
  })));
  const pages = pageGroups.flat();
  openPngPreview(set && isSet ? set.title : docs[0].title, pages, setId);
}

/**
 * Show the finished image first. From here it can be copied (to paste into a chat), shared or
 * downloaded; nothing is saved to the device unless the person asks for it.
 * @param {string} title @param {Blob[]} pages @param {string} [setId]
 */
function openPngPreview(title, pages, setId) {
  const name = (/** @type {number} */ i) => `${slug(title)}${pages.length > 1 ? `-page-${i + 1}` : ""}.png`;
  const urls = pages.map((b) => URL.createObjectURL(b));
  const canCopy = Boolean(navigator.clipboard?.write) && typeof ClipboardItem !== "undefined";
  const files = () => pages.map((b, i) => new File([b], name(i), { type: "image/png" }));
  let canShare = false;
  try { canShare = Boolean(navigator.canShare?.({ files: files() })); } catch { /* no file sharing */ }
  const many = pages.length > 1;
  const body = openSheet({
    title: t("pngTitle", "Image preview"),
    wide: true,
    focus: false,
    className: "png-sheet",
    onClose: () => urls.forEach((u) => URL.revokeObjectURL(u)),
    body: `<div class="png-preview">
      <p class="card-hint">${esc(canCopy ? t("pngHint", "Copy the image to paste it into a chat, or share or download it.") : t("pngHintHold", "Press and hold the image to copy or save it, or use the buttons below."))}</p>
      <div class="png-pages${many ? " many" : ""}">${urls.map((u, i) => `<figure class="png-page">
        <img src="${esc(u)}" alt="${esc(many ? t("pngPageAlt", "{title}, page {n}", { title, n: i + 1 }) : title)}" loading="lazy" decoding="async">
        ${many ? `<figcaption><span>${esc(t("pageOf", "Page {n} of {m}", { n: i + 1, m: pages.length }))}</span>${canCopy ? `<button class="btn small" type="button" data-copy="${i}">${icon("copy")}${esc(t("copyImage", "Copy image"))}</button>` : ""}</figcaption>` : ""}
      </figure>`).join("")}</div>
    </div>`,
    actions: [
      { label: t("back", "Back"), kind: "ghost", onClick: () => { openShare(setId); return false; } },
      ...(canShare ? [{ label: t("share", "Share"), onClick: async () => { try { await navigator.share({ files: files(), title }); } catch { /* closed */ } return false; } }] : []),
      { label: many ? t("downloadAll", "Download all") : t("download", "Download"), onClick: async () => {
        for (let i = 0; i < pages.length; i++) {
          download(name(i), pages[i]);
          if (i < pages.length - 1) await new Promise((r) => setTimeout(r, 350));
        }
        toast(t("downloaded", "Downloaded"), "success");
        return false;
      } },
      ...(canCopy && !many ? [{ label: t("copyImage", "Copy image"), kind: /** @type {"primary"} */ ("primary"), onClick: () => { copyPage(0); return false; } }] : [])
    ]
  });
  /** @param {number} i */
  async function copyPage(i) {
    try {
      // The blob is handed over inside the tap; Safari refuses a clipboard write that starts later.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pages[i] })]);
      toast(t("imageCopied", "Image copied. Paste it anywhere."), "success", { ms: 3000 });
    } catch {
      toast(t("imageCopyFailed", "This browser can't copy images. Press and hold the image, or download it."), "error", { ms: 5000 });
    }
  }
  body.addEventListener("click", (e) => {
    const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-copy]"));
    if (b) copyPage(Number(b.dataset.copy));
  });
}

/** @param {string} [setId] */
export async function exportTxt(setId) {
  const docs = exportDocs(setId);
  if (!docs.length) return;
  const { docText } = await import("../lib/export.js");
  download(`${slug(docs[0].title)}.txt`, new Blob([docs.map(docText).join("\n\n")], { type: "text/plain;charset=utf-8" }));
}

export async function exportCho(setId) {
  const docs = exportDocs(setId);
  if (!docs.length) return;
  const { docChordPro } = await import("../lib/export.js");
  const base = setId ? (store.setlists.find((x) => x.id === setId)?.title || docs[0].title) : docs[0].title;
  download(`${slug(base)}.cho`, new Blob([docs.map(docChordPro).join("\n\n")], { type: "text/plain;charset=utf-8" }));
}

/** @param {ExportOptions} o @param {string} [setId] */
export function printChart(o, setId) {
  const docs = exportDocs(setId);
  const area = $("printArea");
  area.style.setProperty("--print-cols", String(o.columns));
  area.innerHTML = docs.map((d) => `<article class="print-song"><h1>${esc(d.title)}</h1>
    <p class="print-meta">${esc([d.artist ? `by ${d.artist}` : "", d.creator ? `arr. ${d.creator}` : "", d.meta].filter(Boolean).join("  ·  "))}</p>
    <div class="chart print-chart">${linesToHtml(d.lines)}</div></article>`).join("");
  setTimeout(() => window.print(), 50);
}

const UNISON_KEYS = ["", "C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/** Build docs for the compact cheat sheet, optionally transposing every song to one unison concert key. @param {string} [setId] @param {string} [unisonKey] */
function cheatDocs(setId, unisonKey = "") {
  const set = setId ? store.setlists.find((x) => x.id === setId) : null;
  const cur = set ? { set, songs: store.setlistSongs(set) } : store.currentSetlist();
  const entries = cur
    ? store.setlistSlots(cur.set).map(({ song, item }) => ({ song, item }))
    : [store.active()].filter(Boolean).map((song) => ({ song: /** @type {import("../core/store.js").Song} */ (song), item: null }));
  const target = unisonKey ? parseKey(`${unisonKey}:major`) : null;
  return entries.map(({ song, item }) => {
    const baseOpts = renderOptions(song, "chords-only", item);
    const curSound = soundingKey(song, item);
    let opts = baseOpts;
    let displayKey = pretty(keyShort(curSound));
    let displayCapo = effectiveCapo(song, item);
    if (target) {
      let delta = ((target.tonic - curSound.tonic) % 12 + 12) % 12;
      if (delta > 6) delta -= 12;
      opts = { ...baseOpts, transpose: (baseOpts.transpose || 0) + delta, capo: 0 };
      displayKey = pretty(keyShort(target));
      displayCapo = 0;
    }
    return {
      title: song.title,
      artist: song.artist,
      creator: song.creator,
      key: displayKey,
      capo: displayCapo,
      bpm: song.bpm,
      genre: song.genre,
      mood: song.mood,
      lines: buildLines(song.body, opts)
    };
  });
}

/** Format compact chord text with clear phrase dividers and repeat pills for effortless live reading. @param {string} raw */
function formatCheatChords(raw) {
  return esc(raw)
    .replace(/\s*\|\s*/g, `<span class="cs-sep" aria-hidden="true">|</span>`)
    .replace(/(\(x\d+\))/g, `<span class="cs-rep">$1</span>`);
}

/** @param {import("../core/cheatsheet.js").CheatSong} s */
function cheatCardHtml(s) {
  return `<article class="cs-card${s.isVariant ? " cs-variant" : ""}">
    <header class="cs-card-head">
      <div class="cs-card-title">
        <strong>${esc(s.title)}</strong>
        ${s.versionLabel ? `<span class="cs-ver">${esc(s.versionLabel)}</span>` : ""}
      </div>
      ${s.key ? `<span class="cs-key">${esc(t("csKeyLabel", "KEY"))}: ${esc(s.key)}${s.capo ? ` · C${s.capo}` : ""}</span>` : ""}
    </header>
    <dl class="cs-rows">
      ${s.rows.map((r) => `<div class="cs-row"><dt>${esc(r.label)}</dt><dd>${formatCheatChords(r.chords)}</dd></div>`).join("")}
      ${s.orderNote ? `<div class="cs-row cs-order"><dt>${esc(t("csOrder", "Order"))}</dt><dd>${esc(s.orderNote)}</dd></div>` : ""}
    </dl>
  </article>`;
}

/** @param {import("../core/cheatsheet.js").CheatSheet} sheet */
function cheatSheetHtml(sheet) {
  const praise = sheet.songs.filter((s) => s.group === "praise");
  const worship = sheet.songs.filter((s) => s.group === "worship");
  const other = sheet.songs.filter((s) => s.group === "main");
  const grouped = praise.length > 0 && worship.length > 0;
  const gridHtml = grouped
    ? `<div class="cs-grid cs-grid-grouped">
        <div class="cs-col">
          <h3 class="cs-col-head">${esc(t("csPraiseFast", "PRAISE / FAST"))}</h3>
          ${praise.map(cheatCardHtml).join("")}
          ${other.map(cheatCardHtml).join("")}
        </div>
        <div class="cs-col">
          <h3 class="cs-col-head">${esc(t("csWorshipSlow", "WORSHIP / SLOW"))}</h3>
          ${worship.map(cheatCardHtml).join("")}
        </div>
      </div>`
    : `<div class="cs-grid">${sheet.songs.map(cheatCardHtml).join("")}</div>`;
  return `<section class="cs-sheet">
    <header class="cs-head">
      <h2>${esc(sheet.title)}</h2>
      <p class="cs-sub">${esc(sheet.subtitle)}</p>
    </header>
    ${gridHtml}
    ${sheet.footerNote ? `<p class="cs-foot">* ${esc(sheet.footerNote)}</p>` : ""}
  </section>`;
}

/** Build a localized CheatSheet object for preview, text copy, PNG, or print. @param {string} title @param {ReturnType<typeof cheatDocs>} docs */
function buildLocalizedCheatSheet(title, docs) {
  const raw = buildCheatSheet(title, docs);
  const uniqueKeys = [...new Set(raw.songs.map((s) => s.key).filter(Boolean))];
  const keySummary = uniqueKeys.length === 1
    ? t("csAllInKey", "All songs in Key of {k}", { k: uniqueKeys[0] })
    : uniqueKeys.length > 1
      ? t("csKeysList", "Keys: {k}", { k: uniqueKeys.join(", ") })
      : "";
  const subtitle = [
    keySummary,
    t("csPhraseBreak", "| = phrase break"),
    t("csRepeat", "(x2) = repeat")
  ].filter(Boolean).join("  ·  ");
  const footerNote = raw.variantGroups.length
    ? t("csFooterVariants", "Multiple versions included. Confirm one arrangement per song against your chosen recording before rehearsal.")
    : t("csFooterDefault", "Check all charts against your chosen recordings before rehearsal.");
  return { ...raw, subtitle, footerNote };
}

/** Open an on-screen 2-column compact setlist cheat sheet with Unison Key transpose, Copy & Print (1-page) actions. @param {string} [setId] */
export function openCheatSheet(setId) {
  const set = setId ? store.setlists.find((x) => x.id === setId) : store.currentSetlist()?.set || null;
  let unisonKey = "";
  const build = () => {
    const docs = cheatDocs(setId, unisonKey);
    return buildLocalizedCheatSheet(set?.title || docs[0]?.title || "Setlist", docs);
  };
  let sheet = build();
  if (!sheet.songs.length) return;
  const keySelect = `<label class="cs-toolbar">
    <span>${esc(t("unisonKey", "Unison key"))}</span>
    <select class="select" id="csUnisonKey">${UNISON_KEYS.map((k) => `<option value="${k}">${k ? esc(t("unisonKeyAll", "All in {k}", { k })) : esc(t("unisonKeyOriginal", "Original keys"))}</option>`).join("")}</select>
  </label>`;
  const body = openSheet({
    title: t("cheatSheetTitle", "Compact cheat sheet"),
    wide: true,
    focus: false,
    className: "cs-dialog",
    body: `${keySelect}<div class="cs-preview" id="csPreview">${cheatSheetHtml(sheet)}</div>`,
    actions: [
      { label: t("back", "Back"), kind: "ghost", onClick: () => { openShare(setId); return false; } },
      { label: t("copyText", "Copy text"), onClick: async () => {
        if (await copyText(cheatSheetToText(sheet))) toast(t("copied", "Copied"), "success");
        return false;
      } },
      { label: t("pngCheat", "9:16 PNG"), onClick: async () => {
        const { renderCheatSheetPngPages } = await import("../lib/export.js");
        const pages = await renderCheatSheetPngPages(sheet, { accent: accent() });
        openPngPreview(sheet.title, pages, setId);
        return false;
      } },
      { label: t("printCheat", "Print 1-page sheet"), kind: "primary", onClick: () => { printCheatSheet(setId, unisonKey); } }
    ]
  });
  body.querySelector("#csUnisonKey")?.addEventListener("change", (e) => {
    unisonKey = /** @type {HTMLSelectElement} */ (e.target).value;
    sheet = build();
    const preview = body.querySelector("#csPreview");
    if (preview) preview.innerHTML = cheatSheetHtml(sheet);
  });
}

/** Print the compact setlist cheat sheet on one clean page. @param {string} [setId] @param {string} [unisonKey] */
export function printCheatSheet(setId, unisonKey = "") {
  const set = setId ? store.setlists.find((x) => x.id === setId) : store.currentSetlist()?.set || null;
  const docs = cheatDocs(setId, unisonKey);
  if (!docs.length) return;
  const sheet = buildLocalizedCheatSheet(set?.title || docs[0].title, docs);
  const area = $("printArea");
  area.style.setProperty("--print-cols", "2");
  area.innerHTML = cheatSheetHtml(sheet);
  setTimeout(() => window.print(), 50);
}
