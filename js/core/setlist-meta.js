// @ts-check
// Pure setlist metadata helpers: lazy duration estimation and eventDate formatting/filtering.
// Zero DOM, zero stored schema bloat.

/** Default fallback duration per song (in minutes) when no Click Track is attached. */
export const DEFAULT_SONG_MINUTES = 4;

/** @type {Record<string, { beats: number, compound: boolean }>} */
const SIG_META = {
  "2/4": { beats: 2, compound: false },
  "3/4": { beats: 3, compound: false },
  "4/4": { beats: 4, compound: false },
  "6/8": { beats: 6, compound: true }
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Compute exact duration in seconds of a song's Click Track, matching rhythm.js timing.
 * Returns 0 when no valid sections are present.
 * @param {any} clickTrack
 * @returns {number}
 */
export function clickTrackDurationSeconds(clickTrack) {
  if (!clickTrack || typeof clickTrack !== "object" || !Array.isArray(clickTrack.sections) || !clickTrack.sections.length) {
    return 0;
  }
  const baseBpm = Number(clickTrack.bpm);
  const defaultBpm = Number.isFinite(baseBpm) && baseBpm >= 30 && baseBpm <= 300 ? baseBpm : 90;
  const defaultSig = typeof clickTrack.sig === "string" && SIG_META[clickTrack.sig] ? clickTrack.sig : "4/4";
  let totalSec = 0;
  for (const sec of clickTrack.sections) {
    if (!sec || typeof sec !== "object") continue;
    const bars = Number(sec.bars);
    if (!Number.isFinite(bars) || bars <= 0) continue;
    const secBpm = Number(sec.bpm);
    const bpm = Number.isFinite(secBpm) && secBpm >= 30 && secBpm <= 300 ? secBpm : defaultBpm;
    const sig = typeof sec.sig === "string" && SIG_META[sec.sig] ? sec.sig : defaultSig;
    const meta = SIG_META[sig] || SIG_META["4/4"];
    const beatDur = meta.compound ? 60 / bpm / 3 : 60 / bpm;
    totalSec += bars * meta.beats * beatDur;
  }
  return totalSec;
}

/**
 * Estimate total setlist duration in minutes.
 * Uses exact `song.clickTrack` duration when present, otherwise falls back to 4 min/song.
 * @param {{ items?: { songId: string }[] } | null | undefined} setlist
 * @param {Array<{ id: string, clickTrack?: any }> | Map<string, { id: string, clickTrack?: any }>} songs
 * @returns {number}
 */
export function estimateSetlistMinutes(setlist, songs) {
  if (!setlist || !Array.isArray(setlist.items) || !setlist.items.length) return 0;
  /** @type {Map<string, { id: string, clickTrack?: any }>} */
  const byId = songs instanceof Map
    ? songs
    : new Map((Array.isArray(songs) ? songs : []).map((s) => [s.id, s]));
  let totalMin = 0;
  let matched = 0;
  for (const item of setlist.items) {
    if (!item || typeof item.songId !== "string") continue;
    const song = byId.get(item.songId);
    if (!song) continue;
    matched++;
    const sec = clickTrackDurationSeconds(song.clickTrack);
    totalMin += sec > 0 ? sec / 60 : DEFAULT_SONG_MINUTES;
  }
  if (!matched) return 0;
  return Math.max(1, Math.round(totalMin));
}

/**
 * Parse an ISO event date (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`) into local calendar parts.
 * @param {string | null | undefined} iso
 * @returns {{ dt: Date, y: number, mo: number, d: number, hasTime: boolean, hh: number, mm: number } | null}
 */
function parseEventIso(iso) {
  const s = typeof iso === "string" ? iso.trim() : "";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const hasTime = m[4] !== undefined;
  const hh = hasTime ? Number(m[4]) : 0;
  const mm = hasTime ? Number(m[5]) : 0;
  if (hasTime && (hh < 0 || hh > 23 || mm < 0 || mm > 59)) return null;
  const dt = new Date(y, mo - 1, d, hh, mm, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return { dt, y, mo, d, hasTime, hh, mm };
}

/**
 * Format an ISO event date (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`) for display.
 * Example: `"Sun, Jan 10"` or `"Sun, Jan 10 · 9:30 AM"` (adds year when different from `nowMs` year).
 * @param {string | null | undefined} iso
 * @param {number} [nowMs]
 * @returns {string}
 */
export function formatEventDate(iso, nowMs = Date.now()) {
  const p = parseEventIso(iso);
  if (!p) return "";
  const curYear = new Date(nowMs).getFullYear();
  const base = `${DAYS[p.dt.getDay()]}, ${MONTHS[p.mo - 1]} ${p.d}${p.y !== curYear ? `, ${p.y}` : ""}`;
  if (!p.hasTime) return base;
  const h12 = p.hh % 12 || 12;
  const ap = p.hh < 12 ? "AM" : "PM";
  const timeStr = p.mm ? `${h12}:${String(p.mm).padStart(2, "0")} ${ap}` : `${h12} ${ap}`;
  return `${base} · ${timeStr}`;
}

/**
 * True when an ISO event date is today or in the future relative to `nowMs`.
 * Date-only values remain upcoming through the end of that local calendar day.
 * @param {string | null | undefined} iso
 * @param {number} [nowMs]
 * @returns {boolean}
 */
export function isUpcomingEvent(iso, nowMs = Date.now()) {
  const p = parseEventIso(iso);
  if (!p) return false;
  if (!p.hasTime) {
    const endOfDay = new Date(p.y, p.mo - 1, p.d, 23, 59, 59, 999).getTime();
    return endOfDay >= nowMs;
  }
  return p.dt.getTime() >= nowMs;
}
