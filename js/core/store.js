// @ts-check
// Library state and persistence. Storage keys are unchanged from v1 so
// existing libraries load as-is.

/** Default Song Bank profile (full normalization runs lazily in core/bank.js). @param {any} [raw] */
function defaultBankProfile(raw) {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const th = o.theme && typeof o.theme === "object" && !Array.isArray(o.theme) ? o.theme : {};
  return {
    title: typeof o.title === "string" ? o.title : "",
    name: typeof o.name === "string" ? o.name : "",
    bio: typeof o.bio === "string" ? o.bio : "",
    charts: o.charts !== false,
    theme: {
      preset: typeof th.preset === "string" && th.preset ? th.preset : "auto",
      accent: typeof th.accent === "string" ? th.accent : "",
      font: typeof th.font === "string" && th.font ? th.font : "modern",
      cover: typeof th.cover === "string" ? th.cover : ""
    },
    gigs: Array.isArray(o.gigs) ? o.gigs : [],
    fileId: typeof o.fileId === "string" ? o.fileId : "",
    publishedAt: typeof o.publishedAt === "string" ? o.publishedAt : "",
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : ""
  };
}

export const KEYS = {
  songs: "sonata:v12:songs",
  setlists: "sonata:v12:setlists",
  settings: "sonata:v12:settings",
  active: "sonata:v12:active",
  deleted: "sonata:v12:deleted",
  trash: "sonata:v12:trash",
  lastSynced: "sonata:v12:last_synced",
  bank: "sonata:v12:bank",
  clickPresets: "sonata:v12:clickpresets"
};

/** How long soft-deleted items stay in Trash before permanent removal (30 days). */
export const TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * @typedef {{ type: "link"|"set"|"bank", id: string, owner?: string, syncedAt?: string }} SourceMeta
 * @typedef {{ name: string, url: string }} Link
 * @typedef {{ id: string, title: string, artist: string, creator: string, description: string,
 *   links: Link[], body: string, modes?: Partial<Record<"chords-only"|"nashville"|"roman"|"lyrics", string>>, manualKey: string, isFavorite: boolean, pinned?: boolean, transpose: number,
 *   capo: number, bpm: number|null, genre: string, mood?: string, inBank: boolean, createdAt: string, updatedAt: string,
 *   lastOpenedAt: string, status?: "draft"|"final", readonly?: boolean, origin?: string, originHash?: string,
 *   sharedWithMe?: boolean, sourceMeta?: SourceMeta, clickTrack?: any, setlistKey?: string, setlistCapo?: number }} Song
 *   `origin`: the share id of the song this copy was saved from (see shareId in share.js).
 * @typedef {{ songId: string, key?: string, capo?: number, note?: string }} SetlistItem
 * @typedef {{ id: string, title: string, description: string, links: Link[],
 *   items: SetlistItem[], date: string, updatedAt: string, isFavorite?: boolean, tags?: string[], liveId?: string, source?: string, eventDate?: string }} Setlist
 * @typedef {{ setlistId: string, index: number, key?: string, capo?: number, note?: string }} SetlistRef
 * @typedef {{ kind: "song", id: string, trashedAt: string, updatedAt: string, item: Song, setlistRefs?: SetlistRef[] }} SongTrashEntry
 * @typedef {{ kind: "setlist", id: string, trashedAt: string, updatedAt: string, item: Setlist }} SetlistTrashEntry
 * @typedef {SongTrashEntry | SetlistTrashEntry} TrashEntry
 * @typedef {{ status: number, data1: number }} MidiBinding
 * @typedef {typeof DEFAULT_SETTINGS & { midiMap?: Record<string, MidiBinding> }} Settings
 */

export const ACCENT_THEMES = ["blue", "indigo", "teal", "emerald", "violet", "rose", "coral", "amber"];

export const DEFAULT_SETTINGS = {
  theme: "system",
  accentTheme: "blue",
  language: "en",
  uiText: "m",
  chartFontFamily: "mono",
  editorFontSize: 15,
  previewFontSize: 16,
  editorLineHeight: 1.55,
  presentationFontSize: 40,
  presTheme: "stage",
  autoScrollSpeed: 30,
  metronomeBpm: 90,
  metronomeBeats: 4,
  metronomeVolume: 0.6,
  haptics: true,
  enharmonicPref: "auto",
  viewMode: "chords",
  a4: 440,
  autoFillArranger: true,
  arrangerName: ""
};

/** Monotonic ISO timestamp strictly greater than all supplied dates. @param {string[]} vals */
const nextIso = (...vals) => new Date(Math.max(Date.now(), ...vals.map((v) => (Date.parse(v) || 0) + 1))).toISOString();

export const now = () => new Date().toISOString();
export const uid = (prefix = "song") => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** @param {unknown} v */
const isObj = (v) => Boolean(v && typeof v === "object" && !Array.isArray(v));
/** @param {unknown} v */
const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
/** @param {unknown} v @param {string} fallback */
const time = (v, fallback) => (typeof v === "string" && v.trim()) || (typeof v === "number" && !isNaN(v)) ? String(v) : fallback;
/** @param {unknown} v @param {number} lo @param {number} hi @param {number} d */
const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** @param {unknown} links @returns {Link[]} */
export function normalizeLinks(links) {
  if (!Array.isArray(links)) return [];
  return links
    .filter((l) => isObj(l))
    .map((l) => ({ name: str(l.name).trim(), url: str(l.url).trim() }))
    .filter((l) => l.name || l.url);
}

/**
 * Clean one stored song. Returns null for anything that is not a song object,
 * so one bad record never breaks the whole library.
 * @param {any} s
 * @returns {Song|null}
 */
export function normalizeSong(s) {
  if (!isObj(s)) return null;
  const t = now();
  const updatedAt = time(s.updatedAt, t);
  const bpm = Number(s.bpm);
  /** @type {Song} */
  const song = {
    id: str(s.id).trim() || uid(),
    title: str(s.title).trim() || "Untitled",
    artist: str(s.artist),
    creator: str(s.creator),
    description: str(s.description),
    links: normalizeLinks(s.links),
    body: str(s.body),
    manualKey: str(s.manualKey).trim() || "auto",
    isFavorite: Boolean(s.isFavorite),
    transpose: int(s.transpose, -11, 11, 0),
    capo: int(s.capo, 0, 11, 0),
    bpm: Number.isFinite(bpm) && bpm >= 30 && bpm <= 300 ? Math.round(bpm) : null,
    genre: str(s.genre).trim().slice(0, 40),
    mood: str(s.mood).trim().slice(0, 30),
    inBank: Boolean(s.inBank),
    createdAt: time(s.createdAt, t),
    updatedAt,
    lastOpenedAt: time(s.lastOpenedAt, updatedAt)
  };
  if (s.pinned) song.pinned = true;
  if (s.status === "draft" || s.status === "final") song.status = s.status;
  if (s.readonly) song.readonly = true;
  if (isObj(s.modes)) {
    /** @type {Record<string, string>} */
    const m = {};
    for (const k of ["chords-only", "nashville", "roman", "lyrics"]) {
      if (typeof s.modes[k] === "string") m[k] = s.modes[k];
    }
    if (Object.keys(m).length) song.modes = /** @type {any} */ (m);
  }
  const origin = str(s.origin).replace(/[^a-z0-9]/gi, "").slice(-12);
  if (origin) song.origin = origin;
  const originHash = str(s.originHash).replace(/[^a-f0-9]/gi, "").slice(0, 8);
  if (originHash) song.originHash = originHash;
  if (s.sharedWithMe === true) song.sharedWithMe = true;
  const sm = s.sourceMeta;
  if (sm?.id && ["link", "set", "bank"].includes(sm.type)) song.sourceMeta = { type: sm.type, id: str(sm.id).slice(0, 80), ...(sm.owner ? { owner: str(sm.owner).slice(0, 60) } : {}), ...(sm.syncedAt ? { syncedAt: str(sm.syncedAt).slice(0, 40) } : {}) };
  if (isObj(s.clickTrack)) song.clickTrack = s.clickTrack;
  return song;
}

/** @param {any} raw */
export function normalizeClickPreset(raw) {
  if (!isObj(raw) || (!Array.isArray(raw.sections) && !raw.bpm && !raw.name)) return null;
  const sig = ["4/4", "3/4", "6/8", "2/4"].includes(raw.sig) ? raw.sig : "4/4";
  const countIn = ["1234", "123go", "none"].includes(raw.countIn) ? raw.countIn : "1234";
  const sections = (Array.isArray(raw.sections) ? raw.sections.slice(0, 64) : []).map((s, idx) => {
    const o = isObj(s) ? s : {};
    const sbpm = Number(o.bpm);
    const cue = str(o.cue).trim().slice(0, 80);
    return {
      id: str(o.id).trim().slice(0, 40) || uid("sec"),
      name: str(o.name).trim().slice(0, 48) || `Section ${idx + 1}`,
      bars: int(o.bars, 1, 64, 4),
      sig: ["4/4", "3/4", "6/8", "2/4"].includes(o.sig) ? o.sig : sig,
      sub: ["quarter", "eighth", "triplet"].includes(o.sub) ? o.sub : "quarter",
      feel: ["normal", "half-time", "double-time", "build", "breakdown"].includes(o.feel) ? o.feel : "normal",
      ...(cue ? { cue } : {}),
      ...(Number.isFinite(sbpm) && sbpm >= 30 && sbpm <= 300 ? { bpm: Math.round(sbpm) } : {})
    };
  });
  return {
    id: str(raw.id).trim().slice(0, 48) || uid("ct"),
    name: str(raw.name).trim().slice(0, 64) || "Click Track",
    bpm: int(raw.bpm, 30, 300, 90),
    sig,
    countIn,
    voiceCues: raw.voiceCues !== false,
    chimeCue: raw.chimeCue !== false,
    panSplit: Boolean(raw.panSplit),
    sections
  };
}

/** @param {unknown} raw @returns {string[]} */
export function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const clean = str(item).trim().replace(/\s+/g, " ").slice(0, 24);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 6) break;
  }
  return out;
}

/** Validate an optional ISO event date (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`). @param {unknown} v @returns {string} */
export function normalizeEventDate(v) {
  const s = str(v).trim();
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

/** Validate optional Web MIDI foot-controller mappings. @param {unknown} raw @returns {Record<string, MidiBinding>|undefined} */
export function normalizeMidiMap(raw) {
  if (!isObj(raw)) return undefined;
  /** @type {Record<string, MidiBinding>} */
  const out = {};
  for (const [k, v] of Object.entries(/** @type {Record<string, any>} */ (raw))) {
    const key = str(k).trim().slice(0, 40);
    if (!key || !isObj(v)) continue;
    const status = Math.round(Number(v.status));
    const data1 = Math.round(Number(v.data1));
    if (!Number.isFinite(status) || status < 0 || status > 255) continue;
    if (!Number.isFinite(data1) || data1 < 0 || data1 > 127) continue;
    out[key] = { status, data1 };
  }
  return Object.keys(out).length ? out : undefined;
}

/** @param {any} i @returns {SetlistItem|null} */
export function normalizeSetlistItem(i) {
  if (!isObj(i) || typeof i.songId !== "string" || !i.songId.trim()) return null;
  /** @type {SetlistItem} */
  const out = { songId: i.songId.trim() };
  const k = typeof i.key === "string" ? i.key.trim() : "";
  if (k && k !== "auto") out.key = k;
  if (i.capo !== undefined && i.capo !== null && i.capo !== "") {
    const c = int(i.capo, 0, 11, -1);
    if (c >= 0) out.capo = c;
  }
  const note = typeof i.note === "string" ? i.note.trim().slice(0, 200) : "";
  if (note) out.note = note;
  return out;
}

/** @param {any} s @returns {Setlist|null} */
export function normalizeSetlist(s) {
  if (!isObj(s) || !s.id) return null;
  const items = Array.isArray(s.items)
    ? s.items.map(normalizeSetlistItem).filter(/** @returns {x is SetlistItem} */ (x) => Boolean(x))
    : [];
  /** @type {Setlist} */
  const set = {
    id: str(s.id),
    title: str(s.title).trim() || "Untitled Setlist",
    description: str(s.description),
    links: normalizeLinks(s.links),
    items,
    date: time(s.date, now()),
    updatedAt: time(s.updatedAt, time(s.date, now()))
  };
  // Live setlists: `liveId` is the Drive file this setlist is published to (the leader's side);
  // `source` is the Drive file this setlist follows (a band member's side).
  for (const k of /** @type {const} */ (["liveId", "source"])) { const v = str(s[k]); if (/^[\w-]{20,80}$/.test(v)) set[k] = v; }
  if (s.isFavorite) set.isFavorite = true;
  const tags = normalizeTags(s.tags);
  if (tags.length) set.tags = tags;
  const eventDate = normalizeEventDate(s.eventDate);
  if (eventDate) set.eventDate = eventDate;
  return set;
}

/** @param {any} raw @returns {Settings} */
export function normalizeSettings(raw) {
  /** @type {Settings} */
  const s = { ...DEFAULT_SETTINGS, ...(isObj(raw) ? raw : {}) };
  if (!["light", "dark", "system"].includes(s.theme)) s.theme = "system";
  if (!ACCENT_THEMES.includes(s.accentTheme)) s.accentTheme = "blue";
  if (!["en", "fil"].includes(s.language)) s.language = "en";
  if (!["s", "m", "l"].includes(s.uiText)) s.uiText = "m";
  if (!["auto", "sharp", "flat"].includes(s.enharmonicPref)) s.enharmonicPref = "auto";
  if (!["chords", "chords-only", "nashville", "roman", "lyrics"].includes(s.viewMode)) s.viewMode = "chords";
  if (!["stage", "dark", "amber", "light"].includes(s.presTheme)) s.presTheme = "stage";
  s.metronomeBpm = int(s.metronomeBpm, 30, 300, 90);
  s.metronomeBeats = int(s.metronomeBeats, 1, 12, 4);
  s.metronomeVolume = Math.min(1, Math.max(0, Number(s.metronomeVolume) || 0));
  s.editorFontSize = int(s.editorFontSize, 11, 28, 15);
  s.previewFontSize = int(s.previewFontSize, 11, 32, 16);
  s.presentationFontSize = int(s.presentationFontSize, 18, 120, 40);
  s.autoScrollSpeed = int(s.autoScrollSpeed, 5, 180, 30);
  s.a4 = int(s.a4, 415, 466, 440);
  s.editorLineHeight = Math.min(2.4, Math.max(1.2, Number(s.editorLineHeight) || 1.55));
  s.haptics = s.haptics !== false;
  s.arrangerName = str(s.arrangerName).trim().slice(0, 80);
  const midiMap = normalizeMidiMap(s.midiMap);
  if (midiMap) s.midiMap = midiMap;
  else delete s.midiMap;
  return s;
}

/**
 * Check a backup file before touching storage.
 * @param {any} d
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function validateBackup(d) {
  if (!isObj(d)) return { ok: false, error: "This file is not a Sonata backup." };
  // A file that names another app is not ours, whatever else it holds.
  if (d.app !== undefined && d.app !== "sonata") return { ok: false, error: "This file is not a Sonata backup." };
  if (d.songs === undefined && d.setlists === undefined) return { ok: false, error: "No songs or setlists found in this file." };
  if (d.songs !== undefined && !Array.isArray(d.songs)) return { ok: false, error: "Songs in this backup are damaged." };
  if (d.setlists !== undefined && !Array.isArray(d.setlists)) return { ok: false, error: "Setlists in this backup are damaged." };
  // Far beyond any real library: refuse instead of filling the device's storage.
  if ((d.songs || []).length > BACKUP_LIMITS.songs || (d.setlists || []).length > BACKUP_LIMITS.setlists) return { ok: false, error: "This backup is too large to restore." };
  return { ok: true };
}

/** Upper bounds for a backup file. */
export const BACKUP_LIMITS = { bytes: 25 * 1024 * 1024, songs: 20000, setlists: 2000 };

/**
 * Clean one Trash entry. Returns null for invalid entries.
 * @param {any} x
 * @returns {TrashEntry|null}
 */
export function normalizeTrashEntry(x) {
  if (!isObj(x)) return null;
  if (x.kind !== "song" && x.kind !== "setlist") return null;
  const id = str(x.id).trim();
  if (!id) return null;
  const t = now();
  const iso = (/** @type {unknown} */ v, /** @type {string} */ fallback) => {
    if (typeof v === "number" && Number.isFinite(v)) return new Date(v).toISOString();
    if (typeof v === "string" && v.trim() && Number.isFinite(Date.parse(v))) return v.trim();
    return fallback;
  };
  const trashedAt = iso(x.trashedAt, iso(x.updatedAt, t));
  const updatedAt = iso(x.updatedAt, trashedAt);
  if (x.kind === "song") {
    const raw = isObj(x.item) ? { ...x.item, id: str(x.item.id).trim() || id } : null;
    const item = normalizeSong(raw);
    if (!item) return null;
    /** @type {SongTrashEntry} */
    const entry = { kind: "song", id, trashedAt, updatedAt, item };
    if (Array.isArray(x.setlistRefs)) {
      const refs = x.setlistRefs
        .filter((/** @type {any} */ r) => isObj(r) && typeof r.setlistId === "string" && r.setlistId.trim())
        .map((/** @type {any} */ r) => {
          /** @type {SetlistRef} */
          const ref = { setlistId: str(r.setlistId).trim(), index: Math.max(0, Math.round(Number(r.index) || 0)) };
          if (typeof r.key === "string" && r.key.trim() && r.key.trim() !== "auto") ref.key = r.key.trim();
          if (r.capo !== undefined && r.capo !== null && r.capo !== "") {
            const c = int(r.capo, 0, 11, -1);
            if (c >= 0) ref.capo = c;
          }
          const note = typeof r.note === "string" ? r.note.trim().slice(0, 200) : "";
          if (note) ref.note = note;
          return ref;
        });
      if (refs.length) entry.setlistRefs = refs;
    }
    return entry;
  }
  const raw = isObj(x.item) ? { ...x.item, id: str(x.item.id).trim() || id } : null;
  const item = normalizeSetlist(raw);
  if (!item) return null;
  return { kind: "setlist", id, trashedAt, updatedAt, item };
}

/**
 * Merge two libraries. Newest edit wins per item; deletions win over edits.
 * Used by Drive sync and by backup import (import merges instead of wiping).
 * @param {{ songs?: any[], setlists?: any[], trash?: any[], deletedIds?: string[], clickPresets?: any[] }} local
 * @param {{ songs?: any[], setlists?: any[], trash?: any[], deletedIds?: string[], clickPresets?: any[] }} remote
 * @param {number} [nowMs]
 */
export function mergeLibraries(local, remote, nowMs = Date.now()) {
  /** @type {string[]} */
  const expiredTrashIds = [];
  /** @type {TrashEntry[]} */
  const remoteTrash = [];
  /** @type {TrashEntry[]} */
  const localTrash = [];
  const partitionTrash = (/** @type {any[]} */ rawList, /** @type {TrashEntry[]} */ out) => {
    for (const raw of (rawList || [])) {
      const e = normalizeTrashEntry(raw);
      if (!e) continue;
      const trashedMs = Date.parse(e.trashedAt);
      if (Number.isFinite(trashedMs) && nowMs - trashedMs > TRASH_TTL_MS) expiredTrashIds.push(e.id);
      else out.push(e);
    }
  };
  partitionTrash(remote.trash || [], remoteTrash);
  partitionTrash(local.trash || [], localTrash);

  const deleted = [...new Set([
    ...(local.deletedIds || []),
    ...(remote.deletedIds || []),
    ...expiredTrashIds
  ].filter((x) => typeof x === "string"))];
  const gone = new Set(deleted);

  const tsOf = (/** @type {any} */ x) => {
    const parse = (/** @type {any} */ v) => (v ? Date.parse(v) || Number(v) || 0 : 0);
    return Math.max(parse(x.updatedAt), parse(x.trashedAt), parse(x.date));
  };

  /**
   * @template T
   * @param {any[]} localActive @param {any[]} remoteActive
   * @param {TrashEntry[]} localT @param {TrashEntry[]} remoteT
   * @param {"song"|"setlist"} kind @param {(x: any) => T|null} norm
   * @returns {{ active: T[], trash: TrashEntry[] }}
   */
  const mergeKind = (localActive, remoteActive, localT, remoteT, kind, norm) => {
    /** @type {Map<string, { state: "active"|"trash", ts: number, val: any }>} */
    const map = new Map();
    const put = (/** @type {"active"|"trash"} */ state, /** @type {any} */ item, /** @type {number} */ ts) => {
      if (!item || gone.has(item.id)) return;
      const prev = map.get(item.id);
      if (!prev || ts >= prev.ts) map.set(item.id, { state, ts, val: item });
    };
    for (const raw of (remoteActive || [])) { const item = norm(raw); if (item) put("active", item, tsOf(item)); }
    for (const e of remoteT) { if (e.kind === kind) put("trash", e, tsOf(e)); }
    for (const raw of (localActive || [])) { const item = norm(raw); if (item) put("active", item, tsOf(item)); }
    for (const e of localT) { if (e.kind === kind) put("trash", e, tsOf(e)); }
    /** @type {T[]} */
    const active = [];
    /** @type {TrashEntry[]} */
    const trash = [];
    for (const entry of map.values()) {
      if (entry.state === "active") active.push(entry.val);
      else trash.push(entry.val);
    }
    return { active, trash };
  };

  const songs = mergeKind(local.songs || [], remote.songs || [], localTrash, remoteTrash, "song", normalizeSong);
  const setlists = mergeKind(local.setlists || [], remote.setlists || [], localTrash, remoteTrash, "setlist", normalizeSetlist);
  const cpMap = new Map();
  for (const r of [...(remote.clickPresets || []), ...(local.clickPresets || [])]) {
    const p = normalizeClickPreset(r);
    if (p) cpMap.set(p.id || p.name.toLowerCase(), p);
  }
  return {
    songs: songs.active,
    setlists: setlists.active,
    trash: [...songs.trash, ...setlists.trash],
    deletedIds: deleted.slice(-5000),
    clickPresets: [...cpMap.values()]
  };
}

/** Same library content? Used to skip a Drive upload when nothing changed. @param {{ songs?: any[], setlists?: any[], trash?: any[], deletedIds?: string[], clickPresets?: any[] }} d */
export const libraryFingerprint = (d) => {
  /** @type {any[]} */
  const parts = [
    // "last opened" changes on every tap on a song; it alone is not worth an upload.
    // New fields (genre, mood, song bank, pinned, shared, clickTrack) left at their defaults compare equal to older files that lack them.
    (d.songs || []).map((/** @type {any} */ s) => ({ ...s, lastOpenedAt: undefined, genre: s.genre || undefined, mood: s.mood || undefined, inBank: s.inBank || undefined, pinned: s.pinned || undefined, sharedWithMe: s.sharedWithMe || undefined, sourceMeta: s.sourceMeta || undefined, clickTrack: s.clickTrack || undefined })),
    (d.setlists || []).map((/** @type {any} */ sl) => ({
      ...sl,
      isFavorite: sl.isFavorite || undefined,
      tags: sl.tags?.length ? sl.tags : undefined,
      eventDate: sl.eventDate || undefined,
      items: Array.isArray(sl.items)
        ? sl.items.map((/** @type {any} */ it) => (it && typeof it === "object" ? { ...it, note: it.note || undefined } : it))
        : sl.items
    })),
    [...(d.deletedIds || [])].sort()
  ];
  if (d.trash && d.trash.length) {
    const trash = d.trash
      .map(normalizeTrashEntry)
      .filter(/** @returns {e is TrashEntry} */ (e) => Boolean(e))
      .sort((a, b) => a.id.localeCompare(b.id));
    if (trash.length) parts.push(trash);
  }
  if (d.clickPresets && d.clickPresets.length) parts.push(d.clickPresets);
  return JSON.stringify(parts);
};

/** Storage that lives only as long as the page; used when the browser blocks localStorage. @returns {Storage} */
export function memoryStorage() {
  /** @type {Map<string, string>} */
  const m = new Map();
  return /** @type {Storage} */ ({
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? /** @type {string} */ (m.get(k)) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    clear: () => m.clear()
  });
}

/** @param {Storage} storage @param {string} key @param {any} fallback */
function readJson(storage, key, fallback) {
  try { const raw = storage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}

/**
 * The app's single source of truth. Mutate through the methods so every
 * change is saved and announced.
 */
export class Store {
  /** @param {Storage} storage */
  constructor(storage) {
    this.storage = storage;
    /** @type {Song[]} */ this.songs = [];
    /** @type {Setlist[]} */ this.setlists = [];
    /** @type {TrashEntry[]} */ this.trash = [];
    /** @type {string[]} */ this.deletedIds = [];
    /** @type {any[]} */ this.clickPresets = [];
    /** Pending Click Track queued by a `/c/` share link until Metronome opens. @type {any|null} */ this.pendingClickTrack = null;
    /** @type {Settings} */ this.settings = normalizeSettings({});
    /** Song bank profile (this device; the public copy lives in the musician's Drive). */
    this.bank = defaultBankProfile();
    /** The published song bank is behind the library (re-publish soon). */
    this.bankDirty = false;
    /** @type {string|null} */ this.activeId = null;
    /** @type {Song|null} */ this.shared = null;
    /** @type {{ id: string|null, index: number }} */ this.setlist = { id: null, index: 0 };
    /** @type {Map<string, Set<Function>>} */ this.listeners = new Map();
    /** @type {ReturnType<typeof setTimeout>|undefined} */ this.saveTimer = undefined;
    this.savedAt = 0;
    this.dirty = false;
    /** What this tab last read from or wrote to storage; a different value means another tab saved. */
    this.stamp = "";
  }

  load() {
    const st = this.storage;
    const songs = readJson(st, KEYS.songs, []);
    this.songs = Array.isArray(songs) ? songs.map(normalizeSong).filter(/** @returns {s is Song} */ (s) => Boolean(s)) : [];
    const sets = readJson(st, KEYS.setlists, []);
    this.setlists = Array.isArray(sets) ? sets.map(normalizeSetlist).filter(/** @returns {s is Setlist} */ (s) => Boolean(s)) : [];
    const del = readJson(st, KEYS.deleted, []);
    this.deletedIds = Array.isArray(del) ? del.filter((x) => typeof x === "string") : [];
    const trash = readJson(st, KEYS.trash, []);
    this.trash = Array.isArray(trash) ? trash.map(normalizeTrashEntry).filter(/** @returns {e is TrashEntry} */ (e) => Boolean(e)) : [];
    const cp = readJson(st, KEYS.clickPresets, []);
    this.clickPresets = Array.isArray(cp) ? cp.map(normalizeClickPreset).filter(Boolean) : [];
    this.pruneExpiredTrash();
    this.settings = normalizeSettings(readJson(st, KEYS.settings, {}));
    this.bank = defaultBankProfile(readJson(st, KEYS.bank, {}));
    let active = null;
    try { active = st.getItem(KEYS.active); } catch { /* private mode */ }
    this.activeId = this.songs.some((s) => s.id === active) ? active : this.songs[0]?.id || null;
    this.stamp = this.readStamp();
    return this;
  }

  /** The saved library as one string (cheap to compare). */
  readStamp() {
    try { return [KEYS.songs, KEYS.setlists, KEYS.deleted, KEYS.trash].map((k) => this.storage.getItem(k) || "").join("\u0001"); } catch { return ""; }
  }

  /**
   * Another tab saved since this one last did: merge its changes in before writing, so two open
   * tabs never overwrite each other. Songs keep their object identity (open dialogs hold them).
   */
  absorbOtherTabs() {
    const now = this.readStamp();
    if (!this.stamp || !now || now === this.stamp) return;
    const st = this.storage;
    const merged = mergeLibraries(this.snapshot(), {
      songs: readJson(st, KEYS.songs, []), setlists: readJson(st, KEYS.setlists, []), deletedIds: readJson(st, KEYS.deleted, []), trash: readJson(st, KEYS.trash, []), clickPresets: readJson(st, KEYS.clickPresets, [])
    });
    const activeBody = this.song(this.activeId || "")?.body;
    this.applyMerged(merged);
    this.stamp = now;
    this.emit("change", "library");
    if (this.song(this.activeId || "")?.body !== activeBody) this.emit("song-open", this.active());
  }

  /** Replace the library with a merged copy, reusing existing objects so references stay valid. @param {ReturnType<typeof mergeLibraries>} m */
  applyMerged(m) {
    /** @param {any[]} current @param {any[]} next */
    const reuse = (current, next) => {
      const byId = new Map(current.map((x) => [x.id, x]));
      return next.map((n) => { const e = byId.get(n.id); return e ? Object.assign(e, n) : n; });
    };
    this.songs = reuse(this.songs, m.songs);
    this.setlists = reuse(this.setlists, m.setlists);
    this.trash = reuse(this.trash, m.trash);
    this.deletedIds = m.deletedIds;
    this.clickPresets = m.clickPresets || [];
    if (!this.songs.some((x) => x.id === this.activeId) && this.activeId !== "shared") this.activeId = this.songs[0]?.id || null;
  }

  /** @param {string} evt @param {Function} fn */
  on(evt, fn) {
    if (!this.listeners.has(evt)) this.listeners.set(evt, new Set());
    this.listeners.get(evt)?.add(fn);
    return () => this.listeners.get(evt)?.delete(fn);
  }

  /** @param {string} evt @param {any} [data] */
  emit(evt, data) { this.listeners.get(evt)?.forEach((fn) => fn(data)); }

  /** Save only if something changed (used on page hide, so an idle tab never overwrites newer data). */
  flush() { return this.dirty ? this.persist() : true; }

  /** Write everything now. Returns false when the browser refused (storage full). */
  persist() {
    clearTimeout(this.saveTimer);
    try {
      this.absorbOtherTabs();
      const st = this.storage;
      st.setItem(KEYS.songs, JSON.stringify(this.songs));
      st.setItem(KEYS.setlists, JSON.stringify(this.setlists));
      st.setItem(KEYS.settings, JSON.stringify(this.settings));
      st.setItem(KEYS.bank, JSON.stringify(this.bank));
      st.setItem(KEYS.deleted, JSON.stringify(this.deletedIds));
      st.setItem(KEYS.trash, JSON.stringify(this.trash));
      st.setItem(KEYS.clickPresets, JSON.stringify(this.clickPresets));
      if (this.activeId && this.activeId !== "shared") st.setItem(KEYS.active, this.activeId);
      this.stamp = this.readStamp();
      this.savedAt = Date.now();
      this.dirty = false;
      this.emit("saved");
      return true;
    } catch (e) {
      this.emit("save-error", e);
      return false;
    }
  }

  /**
   * Note a change. `library` changes (songs, setlists) are also synced.
   * @param {"library"|"settings"|"view"} [kind]
   */
  changed(kind = "library") {
    this.dirty = true;
    this.emit("change", kind);
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.persist(), 400);
    if (kind === "library") this.emit("library-change");
  }

  /** @returns {Song|null} */
  active() {
    if (this.activeId === "shared" && this.shared) return this.shared;
    return this.songs.find((s) => s.id === this.activeId) || this.songs[0] || null;
  }

  /** @param {string} id */
  song(id) { return this.songs.find((s) => s.id === id) || null; }

  /** @param {string} id */
  open(id) {
    const s = this.song(id);
    if (!s) return null;
    this.activeId = id;
    this.shared = null;
    s.lastOpenedAt = now();
    this.changed("view");
    this.emit("song-open", s);
    return s;
  }

  /** @param {Partial<Song>} [data] @param {string} [arranger] */
  createSong(data = {}, arranger = "") {
    const t = now();
    const who = arranger || this.settings.arrangerName || "";
    const song = /** @type {Song} */ (normalizeSong({ creator: this.settings.autoFillArranger ? who : "", ...data, id: uid(), createdAt: t, updatedAt: t, lastOpenedAt: t }));
    if (!data.title) song.title = "Untitled";
    this.dropBlankSongs();
    this.songs.unshift(song);
    this.activeId = song.id;
    this.shared = null;
    this.changed();
    this.emit("song-open", song);
    return song;
  }

  /**
   * Normalize and save a Click Track preset under `sonata:v12:clickpresets`, triggering Drive sync.
   * When `activate` is true, also stages it for Metronome to consume on open.
   * @param {any} raw
   * @param {{ activate?: boolean }} [opts]
   */
  saveClickPreset(raw, { activate = false } = {}) {
    const preset = normalizeClickPreset(raw);
    if (!preset) return null;
    const lowName = preset.name.toLowerCase();
    this.clickPresets = [
      preset,
      ...this.clickPresets.filter((x) => x.id !== preset.id && String(x.name || "").toLowerCase() !== lowName)
    ].slice(0, 50);
    if (activate) this.pendingClickTrack = preset;
    this.changed("library");
    this.persist();
    return preset;
  }

  /** Return and clear any incoming Click Track staged for Metronome. */
  consumePendingClickTrack() {
    const ct = this.pendingClickTrack;
    this.pendingClickTrack = null;
    return ct;
  }

  /**
   * Blank starter songs carry nothing; drop them so the library stays tidy.
   * They are remembered as deleted, otherwise a synced copy would bring them back.
   */
  dropBlankSongs() {
    const keep = (/** @type {Song} */ s) => s.body.trim() || s.title !== "Untitled" || this.setlists.some((l) => l.items.some((i) => i.songId === s.id));
    const gone = this.songs.filter((s) => !keep(s)).map((s) => s.id);
    if (!gone.length) return;
    this.songs = this.songs.filter(keep);
    this.deletedIds = [...new Set([...this.deletedIds, ...gone])];
  }

  /**
   * Put deleted songs back (Undo). They get new ids: a synced copy of the old id carries a
   * deletion mark that would delete them again on the next sync.
   * @param {Song[]} songs @param {Setlist[]} [setlistsBefore] setlists as they were before the delete
   * @returns {Map<string, string>} old id -> new id
   */
  restoreSongs(songs, setlistsBefore = []) {
    const t = now();
    /** @type {Map<string, string>} */
    const map = new Map();
    for (const s of songs) {
      const copy = { ...s, id: uid(), updatedAt: t };
      map.set(s.id, copy.id);
      this.songs.unshift(copy);
    }
    for (const sl of this.setlists) {
      const before = setlistsBefore.find((x) => x.id === sl.id);
      if (!before) continue;
      const items = before.items.map((i) => {
        /** @type {SetlistItem} */
        const copy = { songId: map.get(i.songId) || i.songId };
        if (i.key) copy.key = i.key;
        if (i.capo !== undefined) copy.capo = i.capo;
        if (i.note) copy.note = i.note;
        return copy;
      }).filter((i) => this.song(i.songId));
      if (JSON.stringify(items) !== JSON.stringify(sl.items)) { sl.items = items; sl.updatedAt = t; }
    }
    this.changed();
    return map;
  }

  /** @param {Song} song @param {Partial<Song>} patch */
  update(song, patch) {
    if (!song || song.readonly) return;
    Object.assign(song, patch, { updatedAt: now() });
    if (patch.pinned === false) delete song.pinned;
    if ("status" in patch && patch.status !== "draft" && patch.status !== "final") delete song.status;
    this.changed();
  }

  /** @param {string[]} ids */
  deleteSongs(ids) {
    const set = new Set(ids);
    this.songs = this.songs.filter((s) => !set.has(s.id));
    this.deletedIds = [...new Set([...this.deletedIds, ...ids])];
    for (const sl of this.setlists) {
      const before = sl.items.length;
      sl.items = sl.items.filter((i) => !set.has(i.songId));
      if (sl.items.length !== before) sl.updatedAt = now();
    }
    if (this.activeId && set.has(this.activeId)) this.activeId = this.songs[0]?.id || null;
    this.changed();
    this.emit("song-open", this.active());
  }

  /**
   * Soft-delete matching active songs into Trash (kept 30 days).
   * @param {string[]} ids
   * @returns {TrashEntry[]}
   */
  trashSongs(ids) {
    const set = new Set(ids);
    const matched = this.songs.filter((s) => set.has(s.id));
    if (!matched.length) return [];
    /** @type {SongTrashEntry[]} */
    const entries = matched.map((song) => {
      const ts = nextIso(song.updatedAt, ...this.trash.filter((e) => e.id === song.id).map((e) => e.updatedAt || e.trashedAt));
      /** @type {SetlistRef[]} */
      const setlistRefs = [];
      for (const sl of this.setlists) {
        sl.items.forEach((item, index) => {
          if (item.songId === song.id) {
            /** @type {SetlistRef} */
            const ref = { setlistId: sl.id, index };
            if (item.key) ref.key = item.key;
            if (item.capo !== undefined) ref.capo = item.capo;
            if (item.note) ref.note = item.note;
            setlistRefs.push(ref);
          }
        });
      }
      return {
        kind: "song",
        id: song.id,
        trashedAt: ts,
        updatedAt: ts,
        item: { ...song },
        ...(setlistRefs.length ? { setlistRefs } : {})
      };
    });
    this.songs = this.songs.filter((s) => !set.has(s.id));
    this.trash = [...entries, ...this.trash.filter((e) => !set.has(e.id))];
    for (const sl of this.setlists) {
      const before = sl.items.length;
      sl.items = sl.items.filter((i) => !set.has(i.songId));
      if (sl.items.length !== before) sl.updatedAt = nextIso(sl.updatedAt || sl.date);
    }
    if (this.activeId && set.has(this.activeId)) this.activeId = this.songs[0]?.id || null;
    this.changed();
    this.emit("song-open", this.active());
    return entries;
  }

  /** @param {Song} song */
  duplicate(song) {
    return this.createSong({ ...song, title: `${song.title} (copy)`, isFavorite: false, pinned: false });
  }

  /** @param {string} id */
  duplicateSharedSong(id) {
    const s = this.song(id); if (!s) return null;
    const { sharedWithMe, sourceMeta, origin, originHash, readonly, ...rest } = s;
    return this.createSong(rest);
  }

  /** @param {Partial<Setlist>} data */
  saveSetlist(data) {
    const t = now();
    const existing = data.id ? this.setlists.find((s) => s.id === data.id) : null;
    if (existing) {
      Object.assign(existing, data, { updatedAt: t });
      if (data.tags !== undefined) {
        const clean = normalizeTags(data.tags);
        if (clean.length) existing.tags = clean;
        else delete existing.tags;
      }
      if (data.isFavorite !== undefined) {
        if (data.isFavorite) existing.isFavorite = true;
        else delete existing.isFavorite;
      }
      if (data.eventDate !== undefined) {
        const ed = normalizeEventDate(data.eventDate);
        if (ed) existing.eventDate = ed;
        else delete existing.eventDate;
      }
      if (Array.isArray(data.items)) {
        existing.items = data.items.map(normalizeSetlistItem).filter(/** @returns {x is SetlistItem} */ (x) => Boolean(x));
      }
      this.changed();
      return existing;
    }
    const set = /** @type {Setlist} */ (normalizeSetlist({ ...data, id: uid("set"), date: t, updatedAt: t }));
    this.setlists.unshift(set);
    this.changed();
    return set;
  }

  /** @param {string} id */
  deleteSetlist(id) {
    this.setlists = this.setlists.filter((s) => s.id !== id);
    this.deletedIds = [...new Set([...this.deletedIds, id])];
    if (this.setlist.id === id) this.setlist = { id: null, index: 0 };
    this.changed();
  }

  /**
   * Soft-delete a setlist into Trash (kept 30 days).
   * @param {string} id
   * @returns {TrashEntry|null}
   */
  trashSetlist(id) {
    const set = this.setlists.find((s) => s.id === id);
    if (!set) return null;
    const ts = nextIso(set.updatedAt || set.date, ...this.trash.filter((e) => e.id === id).map((e) => e.updatedAt || e.trashedAt));
    /** @type {SetlistTrashEntry} */
    const entry = {
      kind: "setlist",
      id: set.id,
      trashedAt: ts,
      updatedAt: ts,
      item: { ...set, items: set.items.map((i) => ({ ...i })) }
    };
    this.setlists = this.setlists.filter((s) => s.id !== id);
    this.trash = [entry, ...this.trash.filter((e) => e.id !== id)];
    if (this.setlist.id === id) this.setlist = { id: null, index: 0 };
    this.changed();
    return entry;
  }

  /**
   * Restore trashed songs and/or setlists keeping their original IDs.
   * @param {string[]} ids
   * @returns {{ songs: Song[], setlists: Setlist[] }}
   */
  restoreFromTrash(ids) {
    const set = new Set(ids);
    const matched = this.trash.filter((e) => set.has(e.id));
    if (!matched.length) return { songs: [], setlists: [] };
    this.trash = this.trash.filter((e) => !set.has(e.id));
    /** @type {Song[]} */
    const restoredSongs = [];
    /** @type {Setlist[]} */
    const restoredSetlists = [];
    /** @type {{ songId: string, ref: SetlistRef }[]} */
    const pendingRefs = [];
    const hadActive = Boolean(this.activeId && this.song(this.activeId));
    for (const entry of matched) {
      const ts = nextIso(entry.updatedAt || entry.trashedAt, entry.kind === "song" ? entry.item.updatedAt : (entry.item.updatedAt || entry.item.date));
      if (entry.kind === "song") {
        if (!this.songs.some((s) => s.id === entry.id)) {
          const song = { ...entry.item, id: entry.id, updatedAt: ts };
          this.songs.unshift(song);
          restoredSongs.push(song);
        }
        for (const ref of entry.setlistRefs || []) pendingRefs.push({ songId: entry.id, ref });
      } else {
        if (!this.setlists.some((s) => s.id === entry.id)) {
          const sl = { ...entry.item, id: entry.id, items: entry.item.items.map((i) => ({ ...i })), updatedAt: ts };
          this.setlists.unshift(sl);
          restoredSetlists.push(sl);
        }
      }
    }
    pendingRefs.sort((a, b) => a.ref.index - b.ref.index);
    for (const { songId, ref } of pendingRefs) {
      const sl = this.setlists.find((x) => x.id === ref.setlistId);
      if (!sl || sl.items.some((i) => i.songId === songId)) continue;
      const idx = Math.max(0, Math.min(sl.items.length, Math.round(Number(ref.index) || 0)));
      sl.items.splice(idx, 0, {
        songId,
        ...(ref.key ? { key: ref.key } : {}),
        ...(ref.capo !== undefined ? { capo: ref.capo } : {}),
        ...(ref.note ? { note: ref.note } : {})
      });
      sl.updatedAt = nextIso(sl.updatedAt || sl.date);
    }
    if (!hadActive && restoredSongs.length) {
      this.activeId = restoredSongs[0].id;
      this.emit("song-open", this.active());
    }
    this.changed();
    return { songs: restoredSongs, setlists: restoredSetlists };
  }

  /**
   * Permanently remove matching Trash entries and tombstone their IDs.
   * @param {string[]} ids
   * @returns {number}
   */
  purgeFromTrash(ids) {
    const set = new Set(ids);
    const matched = this.trash.filter((e) => set.has(e.id));
    if (!matched.length) return 0;
    this.trash = this.trash.filter((e) => !set.has(e.id));
    this.deletedIds = [...new Set([...this.deletedIds, ...matched.map((e) => e.id)])];
    this.changed();
    return matched.length;
  }

  /** Permanently purge every item in Trash. @returns {number} */
  emptyTrash() {
    return this.purgeFromTrash(this.trash.map((e) => e.id));
  }

  /**
   * Silently move Trash entries older than 30 days into deletedIds.
   * @param {number} [nowMs]
   * @returns {number}
   */
  pruneExpiredTrash(nowMs = Date.now()) {
    /** @type {string[]} */
    const expired = [];
    /** @type {TrashEntry[]} */
    const kept = [];
    for (const entry of this.trash) {
      const trashedMs = Date.parse(entry.trashedAt);
      if (Number.isFinite(trashedMs) && nowMs - trashedMs > TRASH_TTL_MS) expired.push(entry.id);
      else kept.push(entry);
    }
    if (!expired.length) return 0;
    this.trash = kept;
    this.deletedIds = [...new Set([...this.deletedIds, ...expired])];
    return expired.length;
  }

  /** Existing songs of a setlist paired with their slot overrides. @param {Setlist} set */
  setlistSlots(set) {
    /** @type {{ song: Song, item: SetlistItem, itemIndex: number }[]} */
    const slots = [];
    set.items.forEach((item, itemIndex) => {
      const song = this.song(item.songId);
      if (song) slots.push({ song, item, itemIndex });
    });
    return slots;
  }

  /** Songs of a setlist that still exist. @param {Setlist} set */
  setlistSongs(set) {
    return set.items.map((i) => this.song(i.songId)).filter(/** @returns {s is Song} */ (s) => Boolean(s));
  }

  /** Active setlist context + exact slot item for the open song, if playing a setlist. */
  activeSetlistEntry() {
    if (!this.setlist.id) return null;
    const set = this.setlists.find((s) => s.id === this.setlist.id);
    if (!set) return null;
    const slots = this.setlistSlots(set);
    const slot = slots[this.setlist.index];
    if (!slot || slot.song.id !== this.activeId) return null;
    return { set, item: slot.item, itemIndex: slot.itemIndex, song: slot.song, index: this.setlist.index, slots };
  }

  /** Update key/capo/note overrides for one slot inside a setlist without mutating the base song. @param {string} setId @param {number} itemIndex @param {{ key?: string|null, capo?: number|null, note?: string|null }} patch */
  updateSetlistItem(setId, itemIndex, patch) {
    const set = this.setlists.find((s) => s.id === setId);
    const item = set?.items[itemIndex];
    if (!set || !item) return;
    if (patch.key !== undefined) {
      const k = typeof patch.key === "string" ? patch.key.trim() : "";
      if (!k || k === "auto") delete item.key;
      else item.key = k;
    }
    if (patch.capo !== undefined) {
      if (patch.capo === null) delete item.capo;
      else item.capo = Math.max(0, Math.min(11, Math.round(Number(patch.capo) || 0)));
    }
    if (patch.note !== undefined) {
      const n = typeof patch.note === "string" ? patch.note.trim().slice(0, 200) : "";
      if (!n) delete item.note;
      else item.note = n;
    }
    set.updatedAt = now();
    this.changed("library");
  }

  /** @param {string} id @param {number} [index] */
  playSetlist(id, index = 0) {
    const set = this.setlists.find((s) => s.id === id);
    if (!set) return null;
    const songs = this.setlistSongs(set);
    if (!songs.length) return null;
    const i = Math.min(songs.length - 1, Math.max(0, index));
    this.setlist = { id, index: i };
    this.open(songs[i].id);
    this.emit("setlist", this.setlist);
    return songs[i];
  }

  exitSetlist() {
    this.setlist = { id: null, index: 0 };
    this.emit("setlist", this.setlist);
  }

  /** Current setlist and its playable songs, or null. */
  currentSetlist() {
    if (!this.setlist.id) return null;
    const set = this.setlists.find((s) => s.id === this.setlist.id);
    if (!set) return null;
    return { set, songs: this.setlistSongs(set), index: this.setlist.index };
  }

  /** @param {Song} song */
  showShared(song) {
    this.shared = { ...song, id: "shared", readonly: true };
    this.activeId = "shared";
    this.emit("song-open", this.shared);
  }

  saveShared() {
    if (!this.shared) return null;
    const { readonly, id, ...rest } = this.shared;
    const sid = rest.sourceMeta?.id || rest.origin || "";
    return this.createSong({
      ...rest,
      sharedWithMe: true,
      ...(sid ? { sourceMeta: { type: "link", id: sid, syncedAt: now() } } : {})
    });
  }

  closeShared() {
    this.shared = null;
    this.activeId = this.songs[0]?.id || null;
    this.emit("song-open", this.active());
  }

  /** Data written to Drive and to backup files. */
  snapshot() {
    return {
      app: "sonata", version: 2, songs: this.songs, setlists: this.setlists,
      trash: this.trash, deletedIds: this.deletedIds,
      ...(this.clickPresets.length ? { clickPresets: this.clickPresets } : {}),
      exportedAt: now()
    };
  }

  /**
   * Restore from a backup file: brings back songs even if they were deleted
   * here later, and keeps anything newer on this device.
   * @param {{ songs?: any[], setlists?: any[], trash?: any[], clickPresets?: any[] }} data
   * @param {{ prefer?: boolean }} [o] prefer: the backup's version of a song wins even over a newer
   *   edit here (going back to an earlier version). Songs added since are kept either way.
   */
  importBackup(data, o = {}) {
    // Anything deleted here since gets a new id, so a synced deletion mark can't remove it again.
    const gone = new Set(this.deletedIds);
    /** @type {Map<string, string>} */
    const remap = new Map();
    const t = now();
    /** A time just after the copy on this device was last changed, so the backup's version wins the merge. */
    const after = (/** @type {any} */ cur) => new Date(Math.max(Date.now(), (Date.parse(cur?.updatedAt || cur?.trashedAt || cur?.date || "") || 0) + 1)).toISOString();
    /** Same content as what is here now? Then there is nothing to bring back. */
    const same = (/** @type {any} */ a, /** @type {any} */ b) => Boolean(a && b) && JSON.stringify({ ...a, updatedAt: 0, lastOpenedAt: 0 }) === JSON.stringify({ ...b, updatedAt: 0, lastOpenedAt: 0 });
    const songs = (data.songs || []).map((raw) => {
      if (!raw || typeof raw !== "object") return raw;
      if (gone.has(raw.id)) {
        const id = uid();
        remap.set(raw.id, id);
        return { ...raw, id, updatedAt: t };
      }
      const cur = this.song(raw.id);
      const trashed = this.trash.find((e) => e.id === raw.id);
      if (trashed) return { ...raw, updatedAt: after(trashed) };
      return o.prefer && cur && !same(normalizeSong(raw), cur) ? { ...raw, updatedAt: after(cur) } : raw;
    });
    const setlists = (data.setlists || []).map((raw) => {
      if (!raw || typeof raw !== "object") return raw;
      const items = Array.isArray(raw.items) ? raw.items.map((/** @type {any} */ i) => (i && remap.has(i.songId) ? { ...i, songId: remap.get(i.songId) } : i)) : raw.items;
      if (gone.has(raw.id)) return { ...raw, id: uid("set"), items, updatedAt: t };
      const cur = this.setlists.find((x) => x.id === raw.id);
      const trashed = this.trash.find((e) => e.id === raw.id);
      if (trashed) return { ...raw, items, updatedAt: after(trashed) };
      return o.prefer && cur && !same(normalizeSetlist({ ...raw, items }), cur) ? { ...raw, items, updatedAt: after(cur) } : { ...raw, items };
    });
    return this.mergeIn({ songs, setlists, ...(Array.isArray(data.trash) ? { trash: data.trash } : {}), clickPresets: data.clickPresets });
  }

  /**
   * Merge another library into this one (backup import or Drive).
   * @param {{ songs?: any[], setlists?: any[], trash?: any[], deletedIds?: string[], clickPresets?: any[] }} data
   */
  mergeIn(data) {
    const before = this.songs.length;
    this.applyMerged(mergeLibraries(this.snapshot(), data));
    this.persist();
    this.emit("change", "library");
    this.emit("song-open", this.active());
    return { added: Math.max(0, this.songs.length - before) };
  }
}
