// Reads a live setlist from the leader's Google Drive and passes it to the band's link.
// Nothing is stored. Only files that are Sonata setlists are passed on, so this can't be
// used to read other Drive files.
import { loadPublic, tooMany } from "./bank.js";
import { parseSetFile } from "../js/core/share.js";

/** @param {string} id */
export const loadSet = (id) => loadPublic(id, parseSetFile, "not a setlist");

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
  const out = await loadSet(String(url.searchParams.get("id") || ""));
  // Short shared cache: a whole band opening the link at once makes one Drive request.
  // Passing ?fresh=1 bypasses edge cache when a member explicitly taps Refresh for real-time updates.
  res.setHeader("Cache-Control", out.status === 200 && !fresh ? "public, max-age=15, s-maxage=30, stale-while-revalidate=120" : "no-store");
  res.status(out.status).send(JSON.stringify(out.status === 200 ? { ...out.file, type: "sonata-set", v: 1 } : { error: out.error }));
}
