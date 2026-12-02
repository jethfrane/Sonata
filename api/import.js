// Reads one chord page a person pasted into Sonata and passes on only the chart text.
// Nothing is stored. It fetches public https pages only: no private or local addresses,
// no cookies, a size cap and a time limit, and it follows at most three redirects, checking
// each one. Only this site may call it.
import { lookup } from "node:dns/promises";
import { extractChart, publicUrl, privateAddress, parseYoutubeUrl, cleanYoutubeMeta } from "../js/core/import.js";

const MAX_PAGE = 1.5 * 1024 * 1024;
const SITE = "sonata.jethrofrane.xyz";

/**
 * A light brake so this can't be driven as a bulk page reader: each address gets a short burst,
 * then has to wait. Kept in memory per function instance (nothing is stored), so it slows abuse
 * down rather than stopping a determined one; the platform firewall is the place for hard limits.
 */
const RATE = { max: 20, windowMs: 60_000 };
/** @type {Map<string, number[]>} */
const hits = new Map();
/** True when this address has used up its requests for now. @param {string} who @param {number} [now] */
export function tooMany(who, now = Date.now()) {
  const recent = (hits.get(who) || []).filter((t) => now - t < RATE.windowMs);
  recent.push(now);
  hits.set(who, recent);
  // Don't let the table itself grow without bound.
  if (hits.size > 5000) for (const [k, v] of hits) { if (!v.some((t) => now - t < RATE.windowMs)) hits.delete(k); }
  return recent.length > RATE.max;
}

/** Read at most MAX_PAGE bytes. @param {Response} r */
async function capped(r) {
  const reader = r.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PAGE) { await reader.cancel().catch(() => {}); throw new Error("too-large"); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

/**
 * Format plain or synced lyrics into clean Sonata sections.
 * @param {string} rawLyrics
 */
function formatLyricsToSonata(rawLyrics) {
  const cleaned = String(rawLyrics || "")
    .replace(/^\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/gm, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!cleaned) return "";
  const stanzas = cleaned.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
  if (stanzas.length <= 1) {
    const lines = cleaned.split("\n").map((l) => l.trim()).filter(Boolean);
    const chunks = [];
    for (let i = 0; i < lines.length; i += 4) chunks.push(lines.slice(i, i + 4).join("\n"));
    return chunks.map((c, idx) => `## Section ${idx + 1}\n${c}`).join("\n\n");
  }
  return stanzas.map((s, idx) => (/^##\s/.test(s) ? s : `## Verse ${idx + 1}\n${s}`)).join("\n\n");
}

/**
 * Fetch YouTube oEmbed metadata and optional LRCLIB lyrics.
 * @param {{ videoId: string, canonicalUrl: string }} yt
 * @param {typeof fetch} get
 * @returns {Promise<{ status: number, error?: string, kind?: string, title?: string, artist?: string, text?: string, source?: string, youtubeUrl?: string, hasLyrics?: boolean }>}
 */
async function importYoutube(yt, get) {
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(yt.canonicalUrl)}&format=json`;
  const r = await get(oembedUrl, {
    signal: AbortSignal.timeout(5000),
    credentials: "omit",
    headers: { Accept: "application/json" }
  }).catch(() => null);
  if (!r || !r.ok) return { status: r?.status === 404 ? 404 : 502, error: r?.status === 404 ? "not-found" : "blocked" };
  let meta = {};
  try { meta = JSON.parse(new TextDecoder().decode(await capped(r))); } catch { return { status: 502, error: "blocked" }; }
  const { title, artist } = cleanYoutubeMeta(meta?.title || "", meta?.author_name || "");

  // Tier 2: Try LRCLIB for clean lyrics
  let lyrics = "";
  const lrcQuery = artist
    ? `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`
    : `https://lrclib.net/api/search?q=${encodeURIComponent(title)}`;
  const lr = await get(lrcQuery, {
    signal: AbortSignal.timeout(5000),
    credentials: "omit",
    headers: { Accept: "application/json" }
  }).catch(() => null);
  if (lr && lr.ok) {
    try {
      const list = JSON.parse(new TextDecoder().decode(await capped(lr)));
      if (Array.isArray(list) && list.length) {
        const hit = list.find((item) => item?.plainLyrics || item?.syncedLyrics);
        if (hit) lyrics = formatLyricsToSonata(hit.plainLyrics || hit.syncedLyrics || "");
      }
    } catch { /* ignore malformed lyrics payload */ }
  }

  const hasLyrics = Boolean(lyrics);
  const text = hasLyrics
    ? `> Imported from YouTube · Add chords above the lyrics\n\n${lyrics}`
    : `> Imported from YouTube · Tap "From Audio" if you have the audio file, or type chords below\n\n## Intro\n\n\n## Verse 1\n\n\n## Chorus\n`;
  return { status: 200, kind: "youtube", title, artist, text, source: yt.canonicalUrl, youtubeUrl: yt.canonicalUrl, hasLyrics };
}

/**
 * @param {string} raw the pasted link
 * @param {{ fetch?: typeof fetch, resolve?: (host: string) => Promise<string[]> }} [io] replaced in tests
 * @returns {Promise<{ status: number, error?: string, kind?: string, title?: string, artist?: string, text?: string, source?: string, youtubeUrl?: string, hasLyrics?: boolean }>}
 */
export async function importPage(raw, io = {}) {
  const get = io.fetch || fetch;
  const resolve = io.resolve || (async (host) => (await lookup(host, { all: true })).map((a) => a.address));
  let url = publicUrl(raw);
  if (!url) return { status: 400, error: "bad-url" };
  const yt = parseYoutubeUrl(url.href);
  if (yt) return importYoutube(yt, get);
  try {
    for (let hop = 0; hop < 4; hop++) {
      const addresses = await resolve(url.hostname).catch(() => []);
      if (!addresses.length) return { status: 404, error: "not-found" };
      if (addresses.some(privateAddress)) return { status: 400, error: "bad-url" };
      const r = await get(url.href, {
        redirect: "manual", signal: AbortSignal.timeout(6000), credentials: "omit",
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9,fil;q=0.8"
        }
      });
      if (r.status >= 300 && r.status < 400) {
        const next = publicUrl(new URL(r.headers.get("location") || "", url).href);
        if (!next) return { status: 400, error: "bad-url" };
        url = next;
        continue;
      }
      if (r.status === 404 || r.status === 410) return { status: 404, error: "not-found" };
      if (!r.ok) return { status: 502, error: "blocked" };
      const type = r.headers.get("content-type") || "text/html";
      if (!/^(text\/(html|plain)|application\/xhtml\+xml)/i.test(type)) return { status: 415, error: "not-a-page" };
      const bytes = await capped(r);
      const charset = (type.match(/charset=([\w-]+)/i) || ["", "utf-8"])[1];
      let body = "";
      try { body = new TextDecoder(charset).decode(bytes); } catch { body = new TextDecoder().decode(bytes); }
      const chart = extractChart(body, type);
      if (!chart) return { status: 422, error: "no-chords" };
      return { status: 200, ...chart, source: url.href };
    }
    return { status: 502, error: "blocked" };
  } catch (e) {
    return /** @type {any} */ (e)?.message === "too-large" ? { status: 413, error: "too-large" } : { status: 502, error: "blocked" };
  }
}

export default async function handler(req, res) {
  const url = new URL(req.url, `https://${SITE}`);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex");
  res.setHeader("Cache-Control", "no-store");
  // Only Sonata's own pages may use this; it is not a general page reader for other sites.
  const site = String(req.headers?.["sec-fetch-site"] || "");
  const origin = String(req.headers?.origin || "");
  const allowed = (!site || site === "same-origin") && (!origin || /^https:\/\/sonata\.jethrofrane\.xyz$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
  const who = String(req.headers?.["x-real-ip"] || String(req.headers?.["x-forwarded-for"] || "").split(",")[0] || "unknown").trim();
  const out = !allowed ? { status: 403, error: "forbidden" } : tooMany(who) ? { status: 429, error: "slow-down" } : await importPage(String(url.searchParams.get("url") || ""));
  if (out.status === 429) res.setHeader("Retry-After", "60");
  const { status, ...body } = out;
  res.status(status).send(JSON.stringify(body));
}
