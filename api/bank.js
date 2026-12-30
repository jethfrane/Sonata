// Reads a musician's public song bank from their Google Drive and passes it to the page.
// Nothing is stored: each request fetches the file the musician shared ("anyone with the
// link can view") and returns it. Only files that are Sonata song banks are passed on, so
// this can't be used to read other Drive files.
import { parseBankFile, validBankId, MAX_BANK } from "../js/core/bank.js";

/** Google's addresses for downloading a publicly shared file (no sign-in, no API key). */
const SOURCES = (id) => [
  process.env.GOOGLE_API_KEY ? `https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${process.env.GOOGLE_API_KEY}` : "",
  `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`,
  `https://drive.google.com/uc?export=download&id=${id}`
].filter(Boolean);

/** Read at most MAX_BANK bytes. @param {Response} r */
async function capped(r) {
  const reader = r.body?.getReader();
  if (!reader) return "";
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BANK) { await reader.cancel().catch(() => {}); throw new Error("too large"); }
    parts.push(value);
  }
  return Buffer.concat(parts.map((p) => Buffer.from(p))).toString("utf8");
}

const RATE = { max: 30, windowMs: 60_000 };
/** @type {Map<string, number[]>} */
const hits = new Map();
export function tooMany(who, now = Date.now()) {
  const recent = (hits.get(who) || []).filter((t) => now - t < RATE.windowMs);
  recent.push(now);
  hits.set(who, recent);
  if (hits.size > 500) {
    for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] >= RATE.windowMs) hits.delete(k);
  }
  return recent.length > RATE.max;
}

export function isGoogleHost(hostname) {
  return /(^|\.)(google\.com|googleapis\.com|googleusercontent\.com)$/i.test(String(hostname || ""));
}

/**
 * Download a publicly shared Sonata file and check it. @template T
 * @param {string} id @param {(d: any) => T|null} parse @param {string} wrong error when it is another kind of file
 * @returns {Promise<{ status: number, error?: string, file?: T }>}
 */
export async function loadPublic(id, parse, wrong) {
  if (!validBankId(id)) return { status: 400, error: "bad id" };
  for (const startUrl of SOURCES(id)) {
    try {
      let current = new URL(startUrl);
      let r = null;
      for (let hop = 0; hop < 4; hop++) {
        if (current.protocol !== "https:" || !isGoogleHost(current.hostname)) { r = null; break; }
        r = await fetch(current.href, { redirect: "manual", signal: AbortSignal.timeout(6000), headers: { "User-Agent": "Sonata song bank reader" } });
        if (r.status >= 300 && r.status < 400) {
          const loc = r.headers.get("location") || "";
          if (!loc) { r = null; break; }
          current = new URL(loc, current);
          continue;
        }
        break;
      }
      if (!r || !r.ok) continue;
      if (/text\/html/i.test(r.headers.get("content-type") || "")) continue; // a sign-in or warning page, not the file
      const file = parse(JSON.parse(await capped(r)));
      if (file) return { status: 200, file };
      return { status: 404, error: wrong };
    } catch { /* try the next address */ }
  }
  return { status: 404, error: "not shared or not found" };
}

/** @param {string} id */
export async function loadBank(id) {
  const r = await loadPublic(id, parseBankFile, "not a song bank");
  return r.file ? { status: 200, bank: r.file } : { status: r.status, error: r.error };
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex");
  if (req.method && req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.setHeader("Cache-Control", "no-store");
    res.status(405).send(JSON.stringify({ error: "method-not-allowed" }));
    return;
  }
  const who = String(req.headers?.["x-real-ip"] || String(req.headers?.["x-forwarded-for"] || "").split(",")[0] || "unknown").trim();
  if (tooMany(who)) {
    res.setHeader("Retry-After", "60");
    res.setHeader("Cache-Control", "no-store");
    res.status(429).send(JSON.stringify({ error: "slow-down" }));
    return;
  }
  const url = new URL(req.url, "https://sonata.jethrofrane.xyz");
  const fresh = url.searchParams.get("fresh") === "1";
  const out = await loadBank(String(url.searchParams.get("id") || ""));
  // A short shared cache: many people scanning the same QR at once make one Drive request a minute.
  // Passing ?fresh=1 bypasses edge cache when a user explicitly taps Refresh for real-time updates.
  res.setHeader("Cache-Control", out.status === 200 && !fresh ? "public, max-age=30, s-maxage=60, stale-while-revalidate=300" : "no-store");
  res.status(out.status).send(JSON.stringify(out.status === 200 ? out.bank : { error: out.error }));
}
