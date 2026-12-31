// Serves index.html for every app route (/song/…, /play/piano, /share/…, /q/…, /chords/…, /bank/…)
// with per-page link-preview tags and images. Shared links get the song's own title; a song bank
// link gets the Song Bank's name and size (read from their Drive at request time, not stored).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { loadBank } from "./bank.js";
import { loadSet } from "./set.js";
import { BRAND_CONFIG } from "../js/core/brand.js";

const ORIGIN = BRAND_CONFIG.origin;
/** One preview image per kind of page (public/og/*.png, made by tests/og.mjs). */
const og = (name) => `${ORIGIN}/og/${name}.png`;
const PAGES = {
  tools: ["Music tools", "Chord finder, circle of fifths, key finder, audio-to-chords, piano, fretboard, chromatic tuner, metronome and drum pads in one free offline app."],
  chords: ["Chord finder", "Look up any chord on guitar, ukulele, bass and piano with playable shapes, slash chords, note names, intervals and downloadable PNG diagrams."],
  songs: ["Songs", "Organize your chord charts, worship and gig setlists, transposed keys, capo settings and offline backups in Sonata — free, private and no account."],
  setlists: ["Setlists", "Organize your worship and gig setlists, reorder songs, set per-song keys, and share with your band."],
  scales: ["Scales & fretboard", "Explore major and minor pentatonic, blues, and modes across guitar, bass, ukulele and piano with playable positions."],
  editor: ["Chart editor", "Write chords above lyrics or inline, auto-format pasted charts, transpose to any key or capo, switch to Nashville numbers and present on stage."],
  metronome: ["Metronome", "Steady audio-clock metronome from 30 to 300 BPM with tap tempo, beat accents for 2/4 to 12/8 time signatures, and one-tap tempo save to any song."],
  theory: ["Circle of fifths", "Interactive major and minor circle of fifths with key signatures, relative keys, Roman and Nashville chord numerals, and live audio playback."],
  play: ["Play", "Interactive virtual piano, guitar/bass/ukulele fretboard, chromatic microphone tuner, metronome and drum beats & pads for practice and rehearsal."],
  piano: ["Piano", "Interactive 3-octave virtual piano with song key scales, diatonic chord player, custom chord builder, sustain control and laptop keyboard support."],
  guitar: ["Guitar fretboard", "Explore and hear scales, chord shapes and slash-chord bass notes across standard guitar, Drop D, 4- and 5-string bass, and ukulele fretboards."],
  tuner: ["Tuner", "Tune acoustic or electric guitar, bass and ukulele accurately with an on-device chromatic microphone pitch detector and playable reference tones."],
  drums: ["Drum beats & pads", "Practice songs and chord changes over steady 4/4, 3/4 and 6/8 drum grooves from 30 to 300 BPM, or play the 8 responsive drum pads live."]
};

let template = "";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

// Caps match js/core/share.js: a crafted ?s= value can't make the function inflate gigabytes.
const MAX_LINK = 64 * 1024;
const MAX_JSON = 2 * 1024 * 1024;

/** v4/v5/v6/v7 links are positional arrays. */
function fromCompact(v) {
  if (!Array.isArray(v)) return v;
  if (v[0] === 4 || v[0] === 6) return { t: v[1], b: v[2], k: v[3], a: v[6] };
  if (v[0] === 5 || v[0] === 7) return { type: "set", t: v[1], s: Array.isArray(v[4]) ? v[4] : [] };
  return null;
}

function inflate(bytes) {
  try { return zlib.inflateRawSync(bytes, { maxOutputLength: MAX_JSON }).toString("utf8"); } catch { return bytes.length <= MAX_JSON ? bytes.toString("utf8") : "{}"; }
}

function decodeShare(value) {
  try {
    if (String(value).length > MAX_LINK) return null;
    const bytes = Buffer.from(String(value).replace(/-/g, "+").replace(/_/g, "/"), "base64");
    return fromCompact(JSON.parse(inflate(bytes).replace(/^v\d\./, "")));
  } catch { return null; }
}

/** The /q/<BASE32> form used in QR codes. */
function decodeQr(value) {
  try {
    if (String(value).length > MAX_LINK) return null;
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const clean = String(value).toUpperCase().replace(/[^A-Z2-7]/g, "");
    const out = []; let bits = 0, v = 0;
    for (const ch of clean) { v = ((v << 5) | A.indexOf(ch)) & 0xffff; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
    return fromCompact(JSON.parse(inflate(Buffer.from(out))));
  } catch { return null; }
}

/** Title and description for a shared song or setlist. */
function sharedInfo(d) {
  if (!d || typeof d.t !== "string") return null;
  if (d.type === "set") return { title: `${clip(d.t, 60)} · Setlist`, desc: `A setlist of ${Array.isArray(d.s) ? d.s.length : 0} songs. Open it in Sonata to see the charts, transpose and present.`, robots: true, image: og("setlist") };
  const k = typeof d.k === "string" ? d.k : "";
  const bits = [d.a ? `by ${clip(String(d.a), 40)}` : "", k ? `in ${clip(k.split(":")[0], 8)}${k.endsWith("minor") ? "m" : ""}` : ""].filter(Boolean).join(" ");
  return { title: clip(d.t, 70), desc: `Chord chart${bits ? " " + bits : ""}. Open it in Sonata to transpose, play along and present. Free, no account.`, robots: true, image: og("song") };
}

/** A chord name from the address: /chords/Am7, /chords/D%2FF%23 or /chords/D-over-F%23. */
function chordFromPath(raw) {
  let name = "";
  try { name = decodeURIComponent(raw || ""); } catch { name = raw || ""; }
  name = name.replace(/-over-/i, "/").replace(/sharp/gi, "#").trim();
  return /^[A-G][#b]?[A-Za-z0-9#b+°ø()/-]{0,14}$/.test(name) ? name : "";
}

async function describe(route, query) {
  const rawSeg = route.split("/").filter(Boolean);
  const seg = rawSeg.map((x) => x.toLowerCase());
  if (query.s) { const info = sharedInfo(decodeShare(query.s)); if (info) return info; }
  if (seg[0] === "c" && rawSeg[1]) { const info = sharedInfo(decodeShare(rawSeg[1])); if (info) return info; }
  if (seg[0] === "q" && rawSeg[1]) { const info = sharedInfo(decodeQr(rawSeg[1])); if (info) return info; }
  if (seg[0] === "set" && rawSeg[1]) {
    // A live setlist stored on the leader's Google Drive: show title and song count in link previews.
    const r = await Promise.race([loadSet(rawSeg[1]), new Promise((ok) => setTimeout(() => ok({ status: 504 }), 2500))]);
    const shortPath = `/set/${rawSeg[1]}`;
    if (r.status === 200 && r.file) {
      const f = r.file;
      return {
        title: `${clip(f.t, 60)} · Setlist`,
        desc: `${Array.isArray(f.s) ? f.s.length : 0} songs · View-only live setlist or save a synced copy in Sonata. Chords stay updated automatically.`,
        robots: true,
        image: og("setlist"),
        canonicalPath: shortPath
      };
    }
    return {
      title: "Live setlist",
      desc: "View-only live setlist on Sonata — transpose charts or save a synced team copy.",
      robots: true,
      image: og("setlist"),
      canonicalPath: shortPath
    };
  }
  if (seg[0] === "bank" && rawSeg[1]) {
    // A public Song Bank: name and size, read from their Drive (not stored here).
    const r = await Promise.race([loadBank(rawSeg[1]), new Promise((ok) => setTimeout(() => ok({ status: 504 }), 2500))]);
    const shortPath = `/bank/${rawSeg[1]}`;
    if (r.status === 200) {
      const b = r.bank;
      const gs = [...new Set(b.songs.map((x) => x.g).filter(Boolean))].slice(0, 4).join(", ");
      return {
        title: clip(b.title, 70),
        desc: `${b.songs.length} songs${gs ? ` · ${gs}` : ""}${b.name ? ` · ${clip(b.name, 40)}` : ""}. Real-time view-only chord charts — refresh for updates or save your own copy in Sonata.`,
        robots: true,
        image: og("bank"),
        canonicalPath: shortPath
      };
    }
    return { title: "Song Bank", desc: "Real-time view-only Song Bank on Sonata — browse chords, refresh for updates, or save your own copy.", robots: true, image: og("bank"), canonicalPath: shortPath };
  }
  if (seg[0] === "chords") {
    const name = chordFromPath(rawSeg[1]);
    if (name) return { title: `${name} chord`, desc: `How to play ${name}: notes, guitar, ukulele and bass shapes, and piano keys. Tap to hear it.`, robots: false, image: og("chords") };
  }
  // Personal song pages hold nothing to index; keep search engines out of them.
  const personal = seg[0] === "song" || seg[0] === "s";
  let [a, b] = seg[0] === "song" ? [seg[2] || "editor", seg[3]] : [seg[0], seg[1]];
  if (a === "tools" && b === "key-finder") {
    return { title: "Key finder", desc: "Enter or tap chords from any song to detect its major or minor key, compare top candidates, and view Roman or Nashville chord numerals.", robots: personal, image: og("key-finder") };
  }
  if (a === "tools" && b === "scales") {
    return { title: PAGES.scales[0], desc: PAGES.scales[1], robots: personal, image: og("tools") };
  }
  if (a === "tools") {
    return { title: PAGES.tools[0], desc: PAGES.tools[1], robots: personal, image: og("tools") };
  }
  if (a === "play" && PAGES[b]) return { title: PAGES[b][0], desc: PAGES[b][1], robots: personal, image: og(b === "drums" ? "play" : b) };
  if (PAGES[a === "stage" ? "editor" : a]) {
    const p = PAGES[a === "stage" ? "editor" : a];
    return { title: a === "stage" ? "Stage view" : p[0], desc: a === "stage" ? "A big, clear chart for the stage with auto-scroll and a metronome." : p[1], robots: personal, image: og(a === "stage" ? "stage" : a) };
  }
  return null;
}

/** The built page (dist/index.html has the hashed asset links). If the file wasn't bundled with
 * the function, fetch the static copy from this same deployment instead. @param {any} req */
async function readTemplate(req) {
  try { return fs.readFileSync(path.join(process.cwd(), "dist/index.html"), "utf8"); } catch { /* not bundled */ }
  // Always the official address: a forged Host header or a deployment-specific URL must never choose the source.
  const r = await fetch(`${ORIGIN}/index.html`, { headers: { "x-sonata-template": "1" } });
  if (!r.ok) throw new Error(`index.html ${r.status}`);
  return r.text();
}

export default async function handler(req, res) {
  try {
    if (req.method && req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return res.status(405).send("Method Not Allowed");
    }
    const rawHost = String(req.headers?.["x-forwarded-host"] || req.headers?.host || "").split(",")[0].trim().split(":")[0].toLowerCase();
    const url = new URL(req.url, ORIGIN);
    const route = "/" + (url.searchParams.get("p") || "").replace(/[\u0000-\u001f\u007f\\]/g, "").replace(/^\/+/, "");
    const query = { s: url.searchParams.get("s") || "" };
    if (/(?:^|\.)(?:vercel\.app|github\.io)$/.test(rawHost)) {
      const dest = ORIGIN + route + (query.s ? `?s=${encodeURIComponent(query.s)}` : "");
      res.setHeader("Location", dest);
      res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
      return res.status(308).send("");
    }
    if (!template) template = await readTemplate(req);
    const info = await describe(route, query);
    let html = template;
    let statusCode = 200;
    if (!info) {
      if (route !== "/") {
        statusCode = 404;
        const notFoundHead = [
          `<title>Page not found · ${esc(BRAND_CONFIG.name)}</title>`,
          `<meta name="description" content="This Sonata page could not be found. Open Sonata to browse your chord charts, setlists, and music tools.">`,
          `<meta name="robots" content="noindex">`
        ].join("\n  ");
        html = html.replace(/<!--meta:start-->[\s\S]*?<!--meta:end-->/, () => `<!--meta:start-->\n  ${notFoundHead}\n  <!--meta:end-->`);
      }
    } else {
      const title = `${info.title} · ${BRAND_CONFIG.name}`;
      const canonical = ORIGIN + (info.canonicalPath || route.split("?")[0]);
      const head = [
        `<title>${esc(title)}</title>`,
        `<meta name="description" content="${esc(info.desc)}">`,
        info.robots ? `<meta name="robots" content="noindex">` : "",
        `<link rel="canonical" href="${esc(canonical)}">`,
        `<meta property="og:site_name" content="Sonata">`,
        `<meta property="og:title" content="${esc(title)}">`,
        `<meta property="og:description" content="${esc(info.desc)}">`,
        `<meta property="og:image" content="${esc(info.image || og("home"))}">`,
        `<meta property="og:image:alt" content="${esc(info.title)} in Sonata">`,
        `<meta property="og:image:width" content="1200">`,
        `<meta property="og:image:height" content="630">`,
        `<meta property="og:url" content="${esc(canonical)}">`,
        `<meta property="og:type" content="website">`,
        `<meta name="twitter:card" content="summary_large_image">`,
        `<meta name="twitter:title" content="${esc(title)}">`,
        `<meta name="twitter:description" content="${esc(info.desc)}">`,
        `<meta name="twitter:image" content="${esc(info.image || og("home"))}">`
      ].filter(Boolean).join("\n  ");
      // A function replacement: a title such as "Cost $& more" must not be read as a $ pattern.
      html = html.replace(/<!--meta:start-->[\s\S]*?<!--meta:end-->/, () => `<!--meta:start-->\n  ${head}\n  <!--meta:end-->`);
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.status(statusCode).send(html);
  } catch {
    res.status(500).send("Sonata is having trouble. Please reload.");
  }
}
