// @ts-check
// Share links carry the song itself, compressed into the URL (/c/... or legacy ?s=...).
// Older v1/v3/v4 links and /q/ QR codes remain supported.
import { normalizeClickTrack } from "./rhythm.js";

/**
 * @typedef {import("./store.js").Song} Song
 * @typedef {{ t: string, b: string, k?: string, c?: number, tr?: number, a?: string,
 *   cr?: string, d?: string, l?: { name: string, url: string }[], bpm?: number, g?: string, i?: string, m?: string, ln?: string }} SharedSong
 * @typedef {{ type: "set", t: string, d?: string, l?: { name: string, url: string }[], tg?: string[], ed?: string,
 *   s: SharedSong[] }} SharedSet
 * @typedef {{ type: "clicktrack", id?: string, name: string, bpm: number, sig: string,
 *   countIn: string, voiceCues: boolean, chimeCue: boolean, panSplit: boolean, sections: any[] }} SharedClickTrack
 */

/** Only plain web links are ever shown as links (never javascript:, data: or file: URLs). @param {string} url */
export function safeHref(url) {
  try {
    const u = new URL(String(url).trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch { return ""; }
}

/** @param {any} l */
const cleanLinks = (l) => (Array.isArray(l) ? l : [])
  .filter((x) => x && (String(x.name || "").trim() || String(x.url || "").trim()))
  .map((x) => ({ name: String(x.name || "").trim(), url: String(x.url || "").trim() }));

/**
 * Compact form of a song (also accepts an already compact one).
 * @param {any} song
 * @returns {SharedSong}
 */
export function packSong(song) {
  const body = String(song.body ?? song.b ?? "")
    .replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, "")).join("\n")
    .replace(/\n{3,}/g, "\n\n").trim();
  /** @type {SharedSong} */
  const d = { t: String(song.title ?? song.t ?? "").trim() || "Untitled Song", b: body };
  const k = song.manualKey ?? song.k;
  if (k && k !== "auto") d.k = String(k).trim();
  const capo = Number(song.capo ?? song.c);
  if (capo > 0) d.c = Math.round(capo);
  const tr = Number(song.transpose ?? song.tr);
  if (tr) d.tr = Math.round(tr);
  const a = String(song.artist ?? song.a ?? "").trim(); if (a) d.a = a;
  const cr = String(song.creator ?? song.cr ?? "").trim(); if (cr) d.cr = cr;
  const desc = String(song.description ?? song.d ?? "").trim(); if (desc) d.d = desc;
  const links = cleanLinks(song.links ?? song.l); if (links.length) d.l = links;
  const bpm = Number(song.bpm); if (bpm >= 30 && bpm <= 300) d.bpm = Math.round(bpm);
  const g = String(song.genre ?? song.g ?? "").trim(); if (g) d.g = g;
  const i = shareId(song); if (i) d.i = i;
  const mood = String(song.mood ?? song.m ?? "").trim(); if (mood) d.m = mood;
  return d;
}

/**
 * The id that travels with a shared song, so a copy saved from a link can be brought up to date
 * later instead of saved twice. A copy keeps the id of the song it came from.
 * @param {any} song
 */
export function shareId(song) {
  const kept = String(song?.origin ?? song?.i ?? "");
  if (kept) return kept.replace(/[^a-z0-9]/gi, "").slice(-12);
  return song?.id && song.id !== "shared" ? String(song.id).replace(/[^a-z0-9]/gi, "").slice(-10) : "";
}

/**
 * @param {{ title?: string, description?: string, links?: any[], tags?: string[] }} set
 * @param {any[]} songs
 * @returns {SharedSet}
 */
export function packSet(set, songs) {
  /** @type {SharedSet} */
  const d = { type: "set", t: String(set.title || "").trim() || "Untitled Setlist", s: songs.map(packSong) };
  const desc = String(set.description || "").trim(); if (desc) d.d = desc;
  const links = cleanLinks(set.links); if (links.length) d.l = links;
  const tags = Array.isArray(set.tags) ? set.tags.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 6) : [];
  if (tags.length) d.tg = tags;
  return d;
}

/** Shared data back into song fields. @param {any} d */
export function unpackSong(d) {
  return {
    title: typeof d?.t === "string" && d.t.trim() ? d.t.trim() : "Shared Song",
    body: typeof d?.b === "string" ? d.b : "",
    manualKey: typeof d?.k === "string" ? d.k : "auto",
    capo: Number(d?.c) || 0,
    transpose: Number(d?.tr) || 0,
    artist: typeof d?.a === "string" ? d.a : "",
    creator: typeof d?.cr === "string" ? d.cr : "",
    description: typeof d?.d === "string" ? d.d : "",
    links: cleanLinks(d?.l),
    bpm: Number(d?.bpm) || null,
    genre: typeof d?.g === "string" ? d.g : "",
    mood: typeof d?.m === "string" ? d.m : "",
    origin: typeof d?.i === "string" ? d.i.replace(/[^a-z0-9]/gi, "").slice(-12) : ""
  };
}

/**
 * Compact shareable form of a click track for `/c/` shortlinks (tag 8).
 * @param {any} track
 * @returns {SharedClickTrack}
 */
export function packClickTrack(track) {
  const n = normalizeClickTrack(track);
  return {
    type: "clicktrack",
    ...(n.id ? { id: n.id.slice(0, 40) } : {}),
    name: n.name.slice(0, 60),
    bpm: n.bpm,
    sig: n.sig,
    countIn: n.countIn,
    voiceCues: n.voiceCues,
    chimeCue: n.chimeCue,
    panSplit: n.panSplit,
    sections: n.sections.map((s) => ({
      id: s.id.slice(0, 32),
      name: s.name.slice(0, 40),
      ...(s.cue ? { cue: s.cue.slice(0, 60) } : {}),
      bars: s.bars,
      sig: s.sig,
      ...(s.bpm ? { bpm: s.bpm } : {}),
      sub: s.sub,
      feel: s.feel || "normal"
    }))
  };
}

/**
 * Restore a click track object from a decoded `/c/` payload or raw `[8, ...]` array.
 * @param {any} payload
 */
export function unpackClickTrack(payload) {
  const raw = Array.isArray(payload) ? fromCompact(payload) : payload;
  if (!raw || typeof raw !== "object") return null;
  return normalizeClickTrack(raw);
}

/** @param {Uint8Array} bytes */
const toBase64Url = (bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

// ---- v4/v6: positional arrays (no field names) + token dictionary for /c/ shortlinks ----
// Song: [6, title, packedBody, key, capo, transpose, artist, arranger, notes, links, bpm, genre, id, mood]
// Set:  [5, title, notes, links, [song, song, …]]
const SONG_FIELDS = ["t", "b", "k", "c", "tr", "a", "cr", "d", "l", "bpm", "g", "i", "m"];

/** Reversible chart dictionary for shorter /c/ URLs (control chars never appear in normal charts). */
const DICT = [
  ["\x01", "## Pre-Chorus"],
  ["\x02", "## Instrumental"],
  ["\x03", "## Chorus"],
  ["\x04", "## Verse "],
  ["\x05", "## Bridge"],
  ["\x06", "## Intro"],
  ["\x07", "## Outro"],
  ["\x0b", "## Tag"],
  ["\x0c", "        "],
  ["\x0e", "    "],
  ["\x0f", "  "]
];

/** @param {string} text */
function packTokens(text) {
  let s = String(text || "").replace(/[\x01-\x08\x0b\x0c\x0e-\x1f]/g, "");
  for (const [tok, phrase] of DICT) s = s.split(phrase).join(tok);
  return s;
}

/** @param {string} text */
function unpackTokens(text) {
  let s = String(text || "");
  for (let i = DICT.length - 1; i >= 0; i--) s = s.split(DICT[i][0]).join(DICT[i][1]);
  return s;
}

/** @param {any} d @param {boolean} [tokenize] */
function songToArray(d, tokenize = false) {
  const a = SONG_FIELDS.map((f) => (tokenize && f === "b" && d[f] ? packTokens(d[f]) : (d[f] ?? "")));
  while (a.length && (a[a.length - 1] === "" || a[a.length - 1] === 0)) a.pop();
  return a.map((v) => (Array.isArray(v) ? v.map((l) => [l.name, l.url]) : v));
}

/** @param {any[]} a @param {boolean} [detokenize] */
function arrayToSong(a, detokenize = false) {
  /** @type {any} */
  const d = {};
  SONG_FIELDS.forEach((f, i) => {
    const v = a[i];
    if (v !== undefined && v !== "" && v !== 0) {
      d[f] = f === "l" && Array.isArray(v)
        ? v.map((x) => ({ name: String(x?.[0] ?? ""), url: String(x?.[1] ?? "") }))
        : (detokenize && f === "b" ? unpackTokens(v) : v);
    }
  });
  return d;
}

/** Compact array form of a shared song, setlist, or click track. @param {SharedSong|SharedSet|SharedClickTrack} data */
export function toCompact(data) {
  const d = /** @type {any} */ (data);
  if (d.type === "clicktrack") {
    const p = packClickTrack(d);
    return [8, p.name, p.bpm, p.sig, p.countIn, p.voiceCues ? 1 : 0, p.chimeCue ? 1 : 0, p.panSplit ? 1 : 0,
      p.sections.map((s) => [s.id, s.name, s.cue || "", s.bars, s.sig, s.bpm || 0, s.sub, s.feel]), p.id || ""];
  }
  if (d.type === "set") {
    /** @type {any[]} */
    const arr = [7, d.t, d.d || "", (d.l || []).map((/** @type {any} */ l) => [l.name, l.url]), d.s.map((s) => songToArray(s, true))];
    if (Array.isArray(d.tg) && d.tg.length) arr.push(d.tg);
    return arr;
  }
  return [6, ...songToArray(d, true)];
}

/** Back from the compact array (v4–v8, or pass legacy object through). @param {any} v */
export function fromCompact(v) {
  if (!Array.isArray(v)) return v;
  if (v[0] === 4) return arrayToSong(v.slice(1), false);
  if (v[0] === 6) return arrayToSong(v.slice(1), true);
  if (v[0] === 8) {
    const sig = String(v[3] || "4/4");
    const sections = Array.isArray(v[8]) ? v[8].filter(Array.isArray).map((s, idx) => ({
      id: String(s[0] || `sec-${idx + 1}`),
      name: String(s[1] || `Section ${idx + 1}`),
      ...(s[2] ? { cue: String(s[2]) } : {}),
      bars: Number(s[3]) || 4,
      sig: String(s[4] || sig),
      ...(Number(s[5]) >= 30 ? { bpm: Number(s[5]) } : {}),
      sub: String(s[6] || "quarter"),
      feel: String(s[7] || "normal")
    })) : [];
    return packClickTrack({
      id: v[9] ? String(v[9]) : undefined,
      name: String(v[1] ?? "Click Track"),
      bpm: Number(v[2]) || 120,
      sig,
      countIn: String(v[4] || "1234"),
      voiceCues: v[5] !== 0,
      chimeCue: v[6] !== 0,
      panSplit: Boolean(v[7]),
      sections
    });
  }
  if (v[0] === 5 || v[0] === 7) {
    const detok = v[0] === 7;
    /** @type {any} */
    const set = { type: "set", t: String(v[1] ?? ""), s: Array.isArray(v[4]) ? v[4].filter(Array.isArray).map((x) => arrayToSong(x, detok)) : [] };
    if (v[2]) set.d = String(v[2]);
    if (Array.isArray(v[3]) && v[3].length) set.l = v[3].map((x) => ({ name: String(x?.[0] ?? ""), url: String(x?.[1] ?? "") }));
    if (detok && Array.isArray(v[5]) && v[5].length) {
      const tg = v[5].map((/** @type {any} */ x) => String(x || "").trim().slice(0, 24)).filter(Boolean).slice(0, 6);
      if (tg.length) set.tg = tg;
    }
    return set;
  }
  return null;
}

/** Raw-deflate bytes (or the plain bytes where the browser can't compress). @param {string} text */
async function deflate(text) {
  const raw = new TextEncoder().encode(text);
  if (typeof CompressionStream === "undefined") return raw;
  try {
    const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return raw; }
}

/**
 * The ?s= value for a song, setlist, or click track.
 * @param {SharedSong|SharedSet|SharedClickTrack} data
 * @returns {Promise<string>}
 */
export async function encodeShare(data) {
  return toBase64Url(await deflate(JSON.stringify(toCompact(data))));
}

// ---- QR form: upper-case only, so the code uses the QR "alphanumeric" mode (about 30% fewer squares) ----
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** @param {Uint8Array} bytes */
export function toBase32(bytes) {
  let bits = 0, v = 0, out = "";
  for (const x of bytes) { v = ((v << 8) | x) & 0xffff; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(v << (5 - bits)) & 31];
  return out;
}

/** @param {string} text */
export function fromBase32(text) {
  const clean = String(text).toUpperCase().replace(/[^A-Z2-7]/g, "");
  const out = new Uint8Array(Math.floor(clean.length * 5 / 8));
  let bits = 0, v = 0, i = 0;
  for (const ch of clean) { v = ((v << 5) | B32.indexOf(ch)) & 0xffff; bits += 5; if (bits >= 8) { out[i++] = (v >>> (bits - 8)) & 255; bits -= 8; } }
  return out.subarray(0, i);
}

/**
 * Link for a QR code: HTTPS://SONATA.JETHROFRANE.XYZ/Q/<BASE32>. All characters are in the QR
 * alphanumeric set, which packs 5.5 bits per character instead of 8.
 * @param {string} origin e.g. https://sonata.jethrofrane.xyz
 * @param {SharedSong|SharedSet} data
 */
export async function qrUrl(origin, data) {
  return `${origin.replace(/\/$/, "").toUpperCase()}/Q/${toBase32(await deflate(JSON.stringify(toCompact(data))))}`;
}

/** Decode the part after /q/. @param {string} value */
export async function decodeQr(value) {
  if (!value || value.length > MAX_LINK) return null;
  try {
    const bytes = fromBase32(value);
    let text = "";
    if (typeof DecompressionStream !== "undefined") { try { text = await inflateCapped(bytes); } catch { text = ""; } }
    if (!text) text = new TextDecoder().decode(bytes);
    return fromCompact(JSON.parse(text));
  } catch { return null; }
}

/** @param {string} text */
const stripVersion = (text) => (/^v\d\./.test(text) ? text.slice(3) : text);

/** Longest ?s= value we accept (QR codes top out near 3 KB; links stay well under this). */
export const MAX_LINK = 64 * 1024;
/** Largest decompressed song or setlist (a whole setlist is a few hundred KB at most). */
export const MAX_JSON = 2 * 1024 * 1024;

/** Inflate with a size cap, so a crafted link can't expand into gigabytes and freeze the tab. @param {Uint8Array} bytes */
async function inflateCapped(bytes) {
  const reader = new Blob([/** @type {BlobPart} */ (bytes)]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_JSON) { reader.cancel().catch(() => {}); throw new Error("share too large"); }
    parts.push(value);
  }
  return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
}

/**
 * Decode a ?s= value. Handles compressed and plain (older) links.
 * @param {string} value
 * @returns {Promise<any|null>}
 */
export async function decodeShare(value) {
  if (!value || String(value).length > MAX_LINK) return null;
  try {
    let b64 = String(value).trim().replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "+");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    let text = "";
    if (typeof DecompressionStream !== "undefined") {
      try {
        text = await inflateCapped(bytes);
      } catch { text = ""; }
    }
    if (!text) text = new TextDecoder().decode(bytes);
    return fromCompact(JSON.parse(stripVersion(text)));
  } catch {
    try {
      const legacy = decodeURIComponent(escape(atob(decodeURIComponent(String(value)))));
      return JSON.parse(stripVersion(legacy));
    } catch {
      return null;
    }
  }
}

/**
 * Short path-based share URL: https://sonata.jethrofrane.xyz/c/<payload>
 * Drops the 32-char slug & ?s= query wrapper; legacy ?s= and /q/ links remain supported.
 * @param {string} base e.g. https://sonata.jethrofrane.xyz/
 * @param {SharedSong|SharedSet|SharedClickTrack} data
 */
export async function shareUrl(base, data) {
  const origin = base.replace(/\/?$/, "/");
  return `${origin}c/${await encodeShare(data)}`;
}

/**
 * Decode any Sonata share URL or path (`/c/`, `/q/`, `/set/`, `?s=`, `?share=`) into a typed result.
 * @param {string} urlOrPath
 * @returns {Promise<{ kind: "song", data: SharedSong } | { kind: "set", data: SharedSet } | { kind: "clicktrack", data: ReturnType<typeof normalizeClickTrack> } | { kind: "live-set", data: { id: string } } | null>}
 */
export async function decodeShareLink(urlOrPath) {
  const raw = String(urlOrPath || "").trim();
  if (!raw) return null;
  let u;
  try { u = new URL(raw, "https://sonata.jethrofrane.xyz"); } catch { return null; }
  const live = u.pathname.match(/^\/set\/([\w-]{20,80})(?:\/|$)/i);
  if (live) return { kind: "live-set", data: { id: live[1] } };
  const q = u.pathname.match(/^\/q\/([A-Za-z2-7]+)/i);
  const c = u.pathname.match(/^\/c\/([A-Za-z0-9_-]+)/);
  const s = u.searchParams.get("s") || u.searchParams.get("share");
  if (!q && !c && !s) return null;
  const d = q ? await decodeQr(q[1]) : c ? await decodeShare(c[1]) : await decodeShare(s || "");
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  if (d.type === "clicktrack") {
    const ct = unpackClickTrack(d);
    return ct ? { kind: "clicktrack", data: ct } : null;
  }
  if (d.type === "set") return Array.isArray(d.s) ? { kind: "set", data: d } : null;
  if (typeof d.t === "string" || typeof d.b === "string") return { kind: "song", data: d };
  return null;
}

/** Sonata links in any text: ?s= links (any path), /c/ links, /q/ QR links and old ?share= links. */
const LINK_RE = /https?:\/\/[^\s<>"')]+/gi;

/**
 * Read a pasted message: every Sonata song link in order, plus a setlist title when the
 * message was made by "Share as song links" (first line "Setlist: …") or holds one setlist link.
 * @param {string} text
 * @returns {Promise<{ title: string, songs: any[], sets: any[] }>}
 */
export async function parseLinks(text) {
  const src = String(text || "").slice(0, 600_000);
  /** @type {any[]} */ const songs = [];
  /** @type {any[]} */ const sets = [];
  for (const m of src.matchAll(LINK_RE)) {
    const res = await decodeShareLink(m[0].replace(/[.,;:!?]+$/, ""));
    if (!res) continue;
    if (res.kind === "set") sets.push(res.data);
    else if (res.kind === "song") songs.push(res.data);
  }
  const head = src.split("\n").map((l) => l.trim()).find((l) => /^(setlist|set list|lineup)\s*[:\-–]/i.test(l));
  const title = head ? head.replace(/^(setlist|set list|lineup)\s*[:\-–]\s*/i, "").replace(/\s*[·|].*$/, "").trim() : "";
  return { title, songs, sets };
}

/**
 * A setlist as a plain message: one link per song, so each link stays short and opens on its own.
 * Pasting the whole message into Sonata (Songs → Import) rebuilds the setlist.
 * @param {string} base @param {{ title: string }} set @param {any[]} songs
 */
export async function setlistMessage(base, set, songs) {
  const lines = [`Setlist: ${set.title}`];
  let i = 0;
  for (const s of songs) lines.push(`${++i}. ${s.title}${s.artist ? ` (${s.artist})` : ""}\n${await shareUrl(base, packSong(s))}`);
  lines.push("", "Open a link to see the chart, or paste this whole message into Sonata → Songs → Import to get the setlist.");
  return lines.join("\n");
}

// ---- Live setlist: one file in the leader's Drive that the band's link always reads ----
export const SET_TYPE = "sonata-set";

/** @param {unknown} v @returns {string} */
function cleanEventDate(v) {
  const s = typeof v === "string" ? v.trim() : "";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/);
  if (!m) return "";
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return "";
  if (m[4] !== undefined) {
    const hh = Number(m[4]), mm = Number(m[5]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return "";
  }
  return s;
}

/** The public file for a live setlist. @param {{ title?: string, description?: string, links?: any[], tags?: string[], eventDate?: string, ed?: string, items?: any[] }} set @param {any[]} songs */
export function buildSetFile(set, songs) {
  const d = packSet(set, songs);
  const ed = cleanEventDate(set.eventDate ?? set.ed);
  const items = Array.isArray(set.items) ? set.items : null;
  const s = d.s.map((packed, idx) => {
    const src = songs[idx] || {};
    const itemNote = items && items[idx] && (!src.id || items[idx].songId === src.id) ? items[idx].note : "";
    const rawNote = src.ln ?? src.leaderNote ?? src.setlistNote ?? src.note ?? itemNote;
    const ln = typeof rawNote === "string" ? rawNote.trim().slice(0, 200) : "";
    return ln ? { ...packed, ln } : packed;
  });
  return {
    type: SET_TYPE,
    v: 1,
    t: d.t,
    d: d.d || "",
    l: d.l || [],
    ...(d.tg ? { tg: d.tg } : {}),
    ...(ed ? { ed } : {}),
    s,
    updatedAt: new Date().toISOString()
  };
}

/**
 * Check a downloaded live setlist. Anything that is not one is refused, so the reader can't be
 * used to fetch other Drive files.
 * @param {any} d @returns {{ type: "set", t: string, d: string, l: { name: string, url: string }[], tg?: string[], ed?: string, s: SharedSong[], updatedAt: string }|null}
 */
export function parseSetFile(d) {
  if (!d || typeof d !== "object" || Array.isArray(d) || d.type !== SET_TYPE || !Array.isArray(d.s)) return null;
  const s = d.s.filter((/** @type {any} */ x) => x && typeof x === "object" && typeof x.t === "string" && typeof x.b === "string").slice(0, 200)
    .map((/** @type {any} */ x) => {
      const packed = packSong({ ...x, b: String(x.b).slice(0, 20000), t: String(x.t).slice(0, 160) });
      const ln = typeof x.ln === "string" ? x.ln.trim().slice(0, 200) : "";
      if (ln) packed.ln = ln;
      return packed;
    });
  if (!s.length) return null;
  const tg = Array.isArray(d.tg) ? d.tg.map((/** @type {any} */ x) => String(x || "").trim().slice(0, 24)).filter(Boolean).slice(0, 6) : [];
  const ed = cleanEventDate(d.ed);
  return {
    type: "set",
    t: String(d.t || "Setlist").slice(0, 120),
    d: String(d.d || "").slice(0, 2000),
    l: cleanLinks(d.l),
    ...(tg.length ? { tg } : {}),
    ...(ed ? { ed } : {}),
    s,
    updatedAt: String(d.updatedAt || "").slice(0, 40)
  };
}
