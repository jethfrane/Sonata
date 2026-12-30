// @ts-check
// Pure duplicate, multi-version, and arrangement conflict detection for Sonata.
// Zero DOM, zero storage — 100% unit-testable and safe to run in browser, API, or MCP.
import { detectKey, keyFromTonic, keyShort, parseKey, pretty } from "./music.js";
import { uniqueChords } from "./chart.js";
import { normalizeSongTitle, normalizeChartBody, quickHash, contentHash } from "./title-norm.js";

export { normalizeSongTitle, normalizeChartBody, quickHash, contentHash };

/**
 * Extract compact arrangement fingerprint for side-by-side comparison.
 * @param {{ title?: string, artist?: string, body?: string, manualKey?: string, transpose?: number, capo?: number, bpm?: number|null, status?: string }} s
 */
export function describeArrangement(s) {
  const body = String(s?.body || "");
  const bodyNorm = normalizeChartBody(body);
  const baseKey = parseKey(s?.manualKey || "") || (body.trim() ? detectKey(body) : null) || keyFromTonic(0, "major");
  const tr = Number(s?.transpose) || 0;
  const sounding = keyFromTonic(baseKey.tonic + tr, baseKey.mode);
  const key = body.trim() || (s?.manualKey && s.manualKey !== "auto") ? pretty(keyShort(sounding)) : "–";
  const sections = (body.match(/^##\s+\S/gm) || []).length;
  const chords = body.trim() ? uniqueChords(body, { key: baseKey, transpose: tr }).length : 0;
  return {
    key,
    bpm: Number(s?.bpm) || null,
    capo: Number(s?.capo) || 0,
    artist: String(s?.artist || "").trim(),
    status: s?.status === "final" || s?.status === "draft" ? s.status : "",
    sections,
    chords,
    bodyNorm
  };
}

/**
 * Compare two songs to classify as an exact duplicate vs. an arrangement/version conflict.
 * @param {any} existing
 * @param {any} incoming
 * @returns {{ kind: "exact"|"conflict", diffs: string[], a: ReturnType<typeof describeArrangement>, b: ReturnType<typeof describeArrangement> }}
 */
export function compareSongs(existing, incoming) {
  const a = describeArrangement(existing);
  const b = describeArrangement(incoming);
  /** @type {string[]} */
  const diffs = [];
  if (a.bodyNorm !== b.bodyNorm) diffs.push("Different chords or lyrics");
  if (a.key !== b.key && a.key !== "–" && b.key !== "–") diffs.push(`Key: ${a.key} vs ${b.key}`);
  if (a.bpm && b.bpm && a.bpm !== b.bpm) diffs.push(`BPM: ${a.bpm} vs ${b.bpm}`);
  if (a.capo !== b.capo) diffs.push(`Capo: ${a.capo} vs ${b.capo}`);
  if (a.artist && b.artist && a.artist.toLowerCase() !== b.artist.toLowerCase()) diffs.push(`Artist: ${a.artist} vs ${b.artist}`);
  const kind = diffs.length === 0 ? "exact" : "conflict";
  return { kind, diffs, a, b };
}

/**
 * Find any existing songs in `songs` that match `candidate` by normalized title or identical chart body.
 * @template {{ id: string, title: string, body: string }} T
 * @param {{ title?: string, artist?: string, body?: string, manualKey?: string, transpose?: number, capo?: number, bpm?: number|null, status?: string }} candidate
 * @param {T[]} songs
 * @param {string} [excludeId]
 * @returns {{ song: T, kind: "exact"|"conflict", diffs: string[], a: ReturnType<typeof describeArrangement>, b: ReturnType<typeof describeArrangement> }[]}
 */
export function findSongConflicts(candidate, songs, excludeId = "") {
  const normTitle = normalizeSongTitle(candidate?.title || "");
  const normBody = normalizeChartBody(candidate?.body || "");
  const checkTitle = Boolean(normTitle && normTitle !== "untitled");
  const checkBody = normBody.length >= 30;
  if (!checkTitle && !checkBody) return [];

  /** @type {{ song: T, kind: "exact"|"conflict", diffs: string[], a: ReturnType<typeof describeArrangement>, b: ReturnType<typeof describeArrangement> }[]} */
  const hits = [];
  for (const s of songs) {
    if (!s || s.id === excludeId) continue;
    const sameTitle = checkTitle && normalizeSongTitle(s.title) === normTitle;
    const sameBody = checkBody && normalizeChartBody(s.body) === normBody;
    if (!sameTitle && !sameBody) continue;
    const cmp = compareSongs(s, candidate);
    hits.push({ song: s, ...cmp });
  }
  hits.sort((x, y) => (x.kind === "exact" ? 0 : 1) - (y.kind === "exact" ? 0 : 1));
  return hits;
}

/**
 * Scan an entire library for exact duplicate songs and multi-version / arrangement conflicts.
 * @template {{ id: string, title: string, body: string, updatedAt?: string, status?: string, inBank?: boolean }} T
 * @param {T[]} songs
 */
export function scanLibraryConflicts(songs) {
  /** @type {Map<string, T[]>} */
  const byTitle = new Map();
  for (const s of songs) {
    if (!s) continue;
    const key = normalizeSongTitle(s.title);
    if (!key || key === "untitled") continue;
    let arr = byTitle.get(key);
    if (!arr) byTitle.set(key, (arr = []));
    arr.push(s);
  }

  /** Also catch identical chart bodies saved under different titles. @type {Map<string, T[]>} */
  const byBody = new Map();
  for (const s of songs) {
    if (!s) continue;
    const b = normalizeChartBody(s.body);
    if (b.length < 30) continue;
    let arr = byBody.get(b);
    if (!arr) byBody.set(b, (arr = []));
    arr.push(s);
  }

  const seenIds = new Set();
  /** @type {{ key: string, label: string, kind: "exact"|"conflict", diffs: string[], songs: T[] }[]} */
  const groups = [];

  const pushGroup = (/** @type {string} */ key, /** @type {T[]} */ list) => {
    const uniq = list.filter((x) => !seenIds.has(x.id));
    if (uniq.length < 2) return;
    uniq.forEach((x) => seenIds.add(x.id));
    // Sort: Final first, then inBank, then newest updatedAt
    uniq.sort((a, b) => {
      const sf = (b.status === "final" ? 1 : 0) - (a.status === "final" ? 1 : 0);
      if (sf) return sf;
      const sb = (b.inBank ? 1 : 0) - (a.inBank ? 1 : 0);
      if (sb) return sb;
      return (Date.parse(b.updatedAt || "") || 0) - (Date.parse(a.updatedAt || "") || 0);
    });
    /** @type {Set<string>} */
    const diffSet = new Set();
    let hasConflict = false;
    for (let i = 1; i < uniq.length; i++) {
      const cmp = compareSongs(uniq[0], uniq[i]);
      if (cmp.kind === "conflict") hasConflict = true;
      cmp.diffs.forEach((d) => diffSet.add(d));
    }
    groups.push({
      key,
      label: uniq[0].title || key,
      kind: hasConflict ? "conflict" : "exact",
      diffs: [...diffSet].slice(0, 4),
      songs: uniq
    });
  };

  for (const [k, list] of byTitle) {
    if (list.length >= 2) pushGroup(k, list);
  }
  for (const [b, list] of byBody) {
    if (list.length >= 2) pushGroup(`body:${quickHash(b)}`, list);
  }

  groups.sort((a, b) => (a.kind === "exact" ? 0 : 1) - (b.kind === "exact" ? 0 : 1) || b.songs.length - a.songs.length);
  const exactCount = groups.filter((g) => g.kind === "exact").length;
  const conflictCount = groups.filter((g) => g.kind === "conflict").length;
  const totalExtra = groups.reduce((n, g) => n + (g.songs.length - 1), 0);
  return { groups, exactCount, conflictCount, totalExtra };
}
