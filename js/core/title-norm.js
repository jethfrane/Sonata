// @ts-check
// Tiny pure helpers for normalized song titles & content hashes (kept minimal for first-load budget).

/** Normalize a song title for duplicate / multi-version matching. @param {string} title */
export function normalizeSongTitle(title) {
  return String(title || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(?:live|acoustic|studio|reprise|chords?|chart|draft|final|ver(?:sion)?\.?\s*\d*|v\d+)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Normalize chart text for exact-content duplicate checks. @param {string} body */
export function normalizeChartBody(body) {
  return String(body || "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd()).join("\n").trim();
}

/** Fast deterministic 32-bit FNV-1a hex hash. @param {string} text */
export function quickHash(text) {
  let h = 0x811c9dc5;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Stable hash of a song's synced content (title + normalized body). @param {{ title?: string, body?: string }} s */
export function contentHash(s) {
  return quickHash(`${String(s?.title || "").trim()}\n${normalizeChartBody(s?.body || "")}`);
}
