// Reads one chord page a person pasted into Sonata and passes on only the chart text.
// Nothing is stored. It fetches public https pages only: no private or local addresses,
// no cookies, a size cap and a time limit, and it follows at most three redirects, checking
// each one. Only this site may call it.
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import {
  extractChart, chartWindow, publicUrl, privateAddress,
  parseYoutubeUrl, cleanYoutubeMeta, extractUgSearchChordUrls, classifyLyricSections
} from "../js/core/import.js";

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

const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9,fil;q=0.8"
};

/**
 * Try finding a full verified chord + lyric chart for a song title & artist.
 * @param {string} title
 * @param {string} artist
 * @param {typeof fetch} get
 * @returns {Promise<{ title: string, artist: string, text: string, chordSourceUrl: string } | null>}
 */
async function lookupYoutubeChordChart(title, artist, get) {
  const queries = artist ? [`${title} ${artist}`, title] : [title];
  /** @type {string[]} */
  let candidateUrls = [];
  for (const q of queries) {
    const searchUrl = `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}`;
    const sr = await get(searchUrl, {
      signal: AbortSignal.timeout(4500),
      credentials: "omit",
      headers: BROWSER_HEADERS
    }).catch(() => null);
    if (!sr || !sr.ok) continue;
    try {
      const html = new TextDecoder().decode(await capped(sr));
      candidateUrls = extractUgSearchChordUrls(html, title, artist);
      if (candidateUrls.length) break;
    } catch { /* ignore search parse error */ }
  }

  for (const tabUrl of candidateUrls) {
    const cr = await get(tabUrl, {
      signal: AbortSignal.timeout(4500),
      credentials: "omit",
      headers: BROWSER_HEADERS
    }).catch(() => null);
    if (!cr || !cr.ok) continue;
    try {
      const html = new TextDecoder().decode(await capped(cr));
      const chart = extractChart(html, "text/html");
      if (chart && chart.text) {
        return {
          title: chart.title || title,
          artist: chart.artist || artist,
          text: chart.text,
          chordSourceUrl: tabUrl
        };
      }
    } catch { /* try next candidate */ }
  }
  return null;
}

/**
 * Extract chords embedded directly inside a YouTube video's description (common on guitar tutorials & worship covers).
 * @param {string} canonicalUrl
 * @param {typeof fetch} get
 * @returns {Promise<string | null>}
 */
async function extractYoutubeDescriptionChords(canonicalUrl, get) {
  const wr = await get(canonicalUrl, {
    signal: AbortSignal.timeout(4500),
    credentials: "omit",
    headers: BROWSER_HEADERS
  }).catch(() => null);
  if (!wr || !wr.ok) return null;
  try {
    const html = new TextDecoder().decode(await capped(wr));
    const m = html.match(/"shortDescription":"((?:\\.|[^"\\])*)"/);
    if (!m) return null;
    const desc = JSON.parse(`"${m[1]}"`);
    return chartWindow(desc);
  } catch {
    return null;
  }
}

/**
 * Fetch YouTube metadata, discover full chord charts first, then fall back to structured lyrics or a clean shell.
 * @param {{ videoId: string, canonicalUrl: string }} yt
 * @param {typeof fetch} get
 * @returns {Promise<{ status: number, error?: string, kind?: string, title?: string, artist?: string, text?: string, source?: string, youtubeUrl?: string, chordSourceUrl?: string, hasChords?: boolean, hasLyrics?: boolean }>}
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

  // Tier 1: Look up a verified, community-voted chord + lyric chart matching the song
  const foundChart = await lookupYoutubeChordChart(title, artist, get);
  if (foundChart) {
    return {
      status: 200,
      kind: "youtube-chords",
      title: foundChart.title,
      artist: foundChart.artist,
      text: foundChart.text,
      source: yt.canonicalUrl,
      youtubeUrl: yt.canonicalUrl,
      chordSourceUrl: foundChart.chordSourceUrl,
      hasChords: true,
      hasLyrics: true
    };
  }

  // Tier 2: Check if the YouTube video's own description contains a chord chart
  const descChords = await extractYoutubeDescriptionChords(yt.canonicalUrl, get);
  if (descChords) {
    return {
      status: 200,
      kind: "youtube-chords",
      title,
      artist,
      text: descChords,
      source: yt.canonicalUrl,
      youtubeUrl: yt.canonicalUrl,
      hasChords: true,
      hasLyrics: true
    };
  }

  // Tier 3: Try LRCLIB for clean, musically sectioned lyrics (Verse / Pre-Chorus / Chorus / Bridge / Outro)
  let lyrics = "";
  const lrcQueries = artist
    ? [
        `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`,
        `https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${artist}`)}`
      ]
    : [`https://lrclib.net/api/search?q=${encodeURIComponent(title)}`];

  for (const lrcQuery of lrcQueries) {
    const lr = await get(lrcQuery, {
      signal: AbortSignal.timeout(4500),
      credentials: "omit",
      headers: { Accept: "application/json" }
    }).catch(() => null);
    if (!lr || !lr.ok) continue;
    try {
      const list = JSON.parse(new TextDecoder().decode(await capped(lr)));
      if (Array.isArray(list) && list.length) {
        const hit = list.find((item) => item?.plainLyrics || item?.syncedLyrics);
        if (hit) {
          lyrics = classifyLyricSections(hit.plainLyrics || hit.syncedLyrics || "", title);
          if (lyrics) break;
        }
      }
    } catch { /* ignore malformed lyrics payload */ }
  }

  const hasLyrics = Boolean(lyrics);
  const text = hasLyrics
    ? lyrics
    : `## Intro\n\n## Verse 1\n\n## Chorus`;
  return {
    status: 200,
    kind: "youtube",
    title,
    artist,
    text,
    source: yt.canonicalUrl,
    youtubeUrl: yt.canonicalUrl,
    hasChords: false,
    hasLyrics
  };
}

/**
 * Fetch a URL pinned to a pre-resolved, validated IP address to prevent DNS-rebinding TOCTOU.
 * @param {URL} url
 * @param {string} addr
 * @param {Record<string, string>} headers
 * @returns {Promise<{ status: number, ok: boolean, headers: { get: (k: string) => string | null }, arrayBuffer: () => Promise<ArrayBuffer> }>}
 */
function pinnedFetch(url, addr, headers) {
  const mod = url.protocol === "https:" ? https : http;
  const family = addr.includes(":") ? 6 : 4;
  return new Promise((resolve, reject) => {
    const req = mod.request(url, {
      method: "GET",
      headers,
      timeout: 6000,
      lookup: (_host, opts, cb) => {
        if (opts && opts.all) cb(null, [{ address: addr, family }]);
        else cb(null, addr, family);
      }
    }, (res) => {
      const status = res.statusCode || 502;
      const chunks = [];
      let total = 0;
      let settled = false;
      res.on("data", (c) => {
        total += c.length;
        if (total > MAX_PAGE) {
          settled = true;
          res.destroy();
          reject(new Error("too-large"));
          return;
        }
        chunks.push(c);
      });
      res.on("end", () => {
        if (settled) return;
        const buf = Buffer.concat(chunks);
        resolve({
          status,
          ok: status >= 200 && status < 300,
          headers: {
            get(k) {
              const v = res.headers[k.toLowerCase()];
              return Array.isArray(v) ? v[0] ?? null : (v ?? null);
            }
          },
          arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
        });
      });
      res.on("error", (err) => { if (!settled) reject(err); });
    });
    req.on("timeout", () => { req.destroy(new Error("timeout")); });
    req.on("error", reject);
    req.end();
  });
}

/**
 * @param {string} raw the pasted link
 * @param {{ fetch?: typeof fetch, resolve?: (host: string) => Promise<string[]> }} [io] replaced in tests
 * @returns {Promise<{ status: number, error?: string, kind?: string, title?: string, artist?: string, text?: string, source?: string, youtubeUrl?: string, chordSourceUrl?: string, hasChords?: boolean, hasLyrics?: boolean }>}
 */
export async function importPage(raw, io = {}) {
  const get = io.fetch || fetch;
  const resolve = io.resolve || (async (host) => (await lookup(host, { all: true })).map((a) => a.address));
  let url = publicUrl(raw);
  if (!url) return { status: 400, error: "bad-url" };
  const yt = parseYoutubeUrl(url.href);
  if (yt) return importYoutube(yt, get);
  const reqHeaders = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9,fil;q=0.8"
  };
  try {
    for (let hop = 0; hop < 4; hop++) {
      const addresses = await resolve(url.hostname).catch(() => []);
      if (!addresses.length) return { status: 404, error: "not-found" };
      if (addresses.some(privateAddress)) return { status: 400, error: "bad-url" };
      const r = io.fetch
        ? await io.fetch(url.href, {
          redirect: "manual", signal: AbortSignal.timeout(6000), credentials: "omit",
          headers: reqHeaders
        })
        : await pinnedFetch(url, addresses[0], reqHeaders);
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
  if (req.method && req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).send(JSON.stringify({ error: "method-not-allowed" }));
    return;
  }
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
