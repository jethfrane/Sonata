// @ts-check
// Compact 1-page Setlist Cheat Sheet builder.
// Turns a multi-song setlist into chords-only section rows with key badges,
// phrase breaks ("|"), and version grouping so bands can read the whole lineup
// on a single screen or printed sheet without flipping pages.

/** @typedef {{ label: string, chords: string }} CheatRow */
/**
 * @typedef {{
 *   title: string,
 *   baseTitle: string,
 *   artist: string,
 *   versionLabel: string,
 *   key: string,
 *   capo: number,
 *   bpm: number,
 *   group: "praise" | "worship" | "main",
 *   rows: CheatRow[],
 *   orderNote: string,
 *   isVariant: boolean
 * }} CheatSong
 */
/**
 * @typedef {{
 *   title: string,
 *   subtitle: string,
 *   songs: CheatSong[],
 *   variantGroups: { baseTitle: string, count: number }[],
 *   footerNote: string
 * }} CheatSheet
 */

const CHORD_TOKEN = /^[A-G](?:#|b)?(?:maj|min|m|M|dim|aug|sus|add|no)?\d*(?:(?:maj|min|m|dim|aug|sus|add|no)\d*)*(?:\/[A-G](?:#|b)?)?(?:\(x\d+\)|x\d+|\(hold\))?$/;

/** Strip trailing version tags like "(v1)", "– Hillsong", or "— Phil Wickham" to group alternates. @param {string} title */
export function normalizeBaseTitle(title) {
  return String(title || "")
    .replace(/\s*\([^)]*\)\s*$/g, "")
    .replace(/\s*[-–—]\s*(?:v\d+|tagalog|english|bethel|hillsong|jil|phil wickham|amanda cook|belonging co|gloryfall|traditional|modern|slow|fast).*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Extract compact chord tokens from a single rendered chart line. @param {any} line */
function extractLineChords(line) {
  if (!line) return "";
  const kind = line.type || line.kind;
  if (kind === "pair") {
    if (typeof line.chords === "string") return line.chords.replace(/\s+/g, " ").trim();
    if (Array.isArray(line.segs)) {
      return line.segs
        .map((/** @type {any} */ s) => String(s?.ch || "").trim())
        .filter(Boolean)
        .join(" ");
    }
    return "";
  }
  if (kind === "chords") {
    const raw = typeof line.chords === "string" ? line.chords : (typeof line.text === "string" ? line.text : "");
    return raw.replace(/\s+/g, " ").trim();
  }
  if (kind === "text" || kind === "lyric") {
    const raw = typeof line.text === "string" ? line.text : (typeof line.lyrics === "string" ? line.lyrics : "");
    const tokens = raw.trim().split(/\s+/).filter(Boolean);
    const chordCount = tokens.filter((/** @type {string} */ tk) => CHORD_TOKEN.test(tk)).length;
    if (tokens.length > 0 && chordCount / tokens.length >= 0.6) return tokens.join(" ");
  }
  return "";
}

/** Collapse exact consecutive duplicate chord phrases into "CHORDS (xN)". @param {string[]} phrases */
function collapseRepeats(phrases) {
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < phrases.length; ) {
    const cur = phrases[i];
    let n = 1;
    while (i + n < phrases.length && phrases[i + n] === cur) n++;
    out.push(n > 1 ? `${cur} (x${n})` : cur);
    i += n;
  }
  return out;
}

/**
 * Convert built chart lines (`buildLines(...)`) into compact section rows.
 * Skips lyrics, keeps section labels, and joins phrase lines with " | ".
 * @param {any[]} lines
 * @returns {{ rows: CheatRow[], orderNote: string }}
 */
export function compactSectionRows(lines) {
  /** @type {CheatRow[]} */
  const rows = [];
  let label = "Main";
  /** @type {string[]} */
  let phrases = [];
  let orderNote = "";

  const flush = () => {
    if (!phrases.length) return;
    rows.push({ label, chords: collapseRepeats(phrases).join("  |  ") });
    phrases = [];
  };

  for (const line of lines || []) {
    if (!line) continue;
    const kind = line.type || line.kind;
    if (kind === "section") {
      flush();
      label = String(line.text || "Main").replace(/^#+\s*/, "").trim() || "Main";
      continue;
    }
    if (kind === "note") {
      const txt = String(line.text || "").trim();
      if (/^order\s*:/i.test(txt)) orderNote = txt.replace(/^order\s*:\s*/i, "").trim();
      continue;
    }
    if (kind === "blank" || kind === "empty" || kind === "hr") continue;
    const ch = extractLineChords(line);
    if (ch) phrases.push(ch);
  }
  flush();
  return { rows, orderNote };
}

/** Classify a song into Praise/Fast vs Worship/Slow for 2-column grouping. @param {{ genre?: string, mood?: string, bpm?: number | null }} d @returns {"praise" | "worship" | "main"} */
export function classifyEnergyGroup(d) {
  const txt = `${d.genre || ""} ${d.mood || ""}`.toLowerCase();
  if (/\b(praise|fast|joyful|upbeat|celebration)\b/.test(txt)) return "praise";
  if (/\b(worship|slow|solemn|ballad|devotional|acoustic)\b/.test(txt)) return "worship";
  const bpm = Number(d.bpm) || 0;
  if (bpm >= 100) return "praise";
  if (bpm > 0 && bpm < 100) return "worship";
  return "main";
}

/**
 * Build a full compact setlist cheat sheet ready for HTML preview, print, or plain-text copy.
 * @param {string} title
 * @param {{ title: string, artist?: string, creator?: string, key?: string, capo?: number, bpm?: number | null, genre?: string, mood?: string, lines: any[] }[]} docs
 * @param {{ subtitle?: string, footerNote?: string }} [opts]
 * @returns {CheatSheet}
 */
export function buildCheatSheet(title, docs, opts = {}) {
  const counts = new Map();
  const baseTitles = docs.map((d) => normalizeBaseTitle(d.title));
  for (const bt of baseTitles) counts.set(bt, (counts.get(bt) || 0) + 1);

  const songs = docs.map((d, idx) => {
    const baseTitle = baseTitles[idx];
    const isVariant = (counts.get(baseTitle) || 0) > 1;
    const { rows, orderNote } = compactSectionRows(d.lines);
    const versionLabel = [d.artist, d.creator ? `arr. ${d.creator}` : ""].filter(Boolean).join(" · ");
    const cleanKey = String(d.key || "").replace(/:major$/i, "").replace(/:minor$/i, "m").trim();
    return {
      title: d.title,
      baseTitle,
      artist: d.artist || "",
      versionLabel,
      key: cleanKey,
      capo: Number(d.capo) || 0,
      bpm: Number(d.bpm) || 0,
      group: classifyEnergyGroup(d),
      rows,
      orderNote,
      isVariant
    };
  });

  const variantGroups = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([baseTitle, count]) => ({ baseTitle, count }));

  const uniqueKeys = [...new Set(songs.map((s) => s.key).filter(Boolean))];
  const keySummary = uniqueKeys.length === 1 ? `All songs in Key of ${uniqueKeys[0]}` : uniqueKeys.length > 1 ? `Keys: ${uniqueKeys.join(", ")}` : "";
  const subtitle = opts.subtitle || [keySummary, "| = phrase break", "(x2) = repeat"].filter(Boolean).join("  ·  ");
  const footerNote = opts.footerNote || (variantGroups.length
    ? "Multiple versions included. Confirm one arrangement per song against your chosen recording before rehearsal."
    : "Check all charts against your chosen recordings before rehearsal.");

  return { title: title || "Setlist Cheat Sheet", subtitle, songs, variantGroups, footerNote };
}

/** Render a CheatSheet as crisp plain text for Messenger / Viber / notes. @param {CheatSheet} sheet */
export function cheatSheetToText(sheet) {
  const out = [sheet.title.toUpperCase(), sheet.subtitle, ""];
  for (const s of sheet.songs) {
    const head = `${s.title}${s.key ? ` [KEY: ${s.key}]` : ""}${s.capo ? ` (Capo ${s.capo})` : ""}`;
    out.push(head);
    if (s.versionLabel) out.push(`  ${s.versionLabel}`);
    for (const r of s.rows) out.push(`  ${r.label}: ${r.chords}`);
    if (s.orderNote) out.push(`  Order: ${s.orderNote}`);
    out.push("");
  }
  if (sheet.footerNote) out.push(`* ${sheet.footerNote}`);
  return out.join("\n").trim();
}
