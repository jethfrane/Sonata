// @ts-check
// Pure URL helpers: every section, song, stage and instrument has its own path.
//   /songs  /setlists  /setlists/<id>  /favorites  /shared  /trash
//   /tools  /tools/key-finder  /chords  /chords/<chord>  /theory  /play  /play/piano|guitar|tuner|metronome
//   /bank/<drive file id>   a public Song Bank      /set/<drive file id>   a live setlist
//       /q/<CODE>   a song or setlist from a QR code
//   /song/<slug>  /song/<slug>/stage  /song/<slug>/play/piano
// A song's slug is its title plus the tail of its id. The tail is what we look
// up, so a link keeps working after the song is renamed.

export const SECTIONS = ["songs", "setlists", "editor", "tools", "chords", "theory", "play", "bank"];
export const INSTRUMENTS = ["piano", "guitar", "tuner", "metronome"];

/** True when text contains a Sonata share link (`/c/`, `/q/`, `/set/`, `?s=`, or `?share=`). @param {string} text */
export function isSonataShareUrl(text) {
  return /(?:^|\s)(?:https?:\/\/\S+?)?(?:\/(?:c|q|set)\/\S+|[?&](?:s|share)=\S+)/i.test(String(text || ""));
}

/** @param {string} s */
export function slugify(s) {
  return String(s || "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
}

/** @param {string} id */
const tail = (id) => String(id).replace(/[^a-z0-9]/gi, "").slice(-6).toLowerCase();

/** @param {{ id: string, title: string }} song */
export const songSlug = (song) => `${slugify(song.title) || "song"}-${tail(song.id)}`;

/** @template {{ id: string }} T @param {T[]} songs @param {string} slug @returns {T|undefined} */
export function findSong(songs, slug) {
  const want = String(slug).slice(-6).toLowerCase();
  return songs.find((s) => tail(s.id) === want);
}

/**
 * @param {string} pathname
 * @returns {{ view: string, slug: string, sub: string, stage: boolean, raw: string }}
 * `raw` keeps the case of the second part (chord names, Drive ids and QR codes need it).
 */
export function parsePath(pathname) {
  // A malformed escape such as %E0%A4 must not break the app: use the raw text instead.
  const decode = (/** @type {string} */ x) => { try { return decodeURIComponent(x); } catch { return x; } };
  const rawSeg = pathname.split("/").filter(Boolean).map(decode);
  const seg = rawSeg.map((x) => x.toLowerCase());
  if (seg[0] === "c" && rawSeg[1]) {
    return { view: "c", slug: "", sub: "", stage: false, raw: rawSeg[1] };
  }
  if (seg[0] === "q" || seg[0] === "bank" || seg[0] === "chords" || seg[0] === "set") {
    return { view: seg[0] === "q" ? "q" : seg[0], slug: "", sub: "", stage: false, raw: (rawSeg[1] || "").replace(/-over-/i, "/") };
  }
  let slug = "";
  if (seg[0] === "song" || seg[0] === "s") { slug = seg[1] || ""; seg.splice(0, 2); }
  let view = seg[0] || (slug ? "editor" : "");
  if (view === "library") view = "songs";
  if (view === "setlists") {
    return rawSeg[1]
      ? { view: "setlists", slug: rawSeg[1], sub: "", stage: false, raw: rawSeg[1] }
      : { view: "songs", slug, sub: "setlists", stage: false, raw: "" };
  }
  if (view === "favorites" || view === "shared" || view === "trash") {
    return { view: "songs", slug, sub: view, stage: false, raw: "" };
  }
  if (view === "instruments") view = "play";
  if (view === "chart") view = "editor";
  if (view === "tools" && seg[1] === "key-finder") {
    return { view: "theory", slug, sub: "key-finder", stage: false, raw: "" };
  }
  if (view === "tools" && seg[1] === "scales") {
    return { view: "play", slug, sub: "guitar", stage: false, raw: "" };
  }
  if (view === "play" && seg[1] === "fretboard") {
    return { view: "play", slug, sub: "guitar", stage: false, raw: "" };
  }
  if (view === "play" && seg[1] === "drums") {
    return { view: "play", slug, sub: "metronome", stage: false, raw: "" };
  }
  if (view === "metronome") { view = "play"; seg[1] = "metronome"; }
  const stage = view === "stage";
  if (stage) view = "editor";
  const sub = stage ? "" : seg[1] || "";
  return { view, slug, sub, stage, raw: "" };
}

/**
 * @param {{ view: string, song?: { id: string, title: string }|null, sub?: string, slug?: string, stage?: boolean }} r
 */
export function buildPath(r) {
  const song = r.song;
  if (r.stage) return song ? `/song/${songSlug(song)}/stage` : "/stage";
  if (r.view === "editor") return song ? `/song/${songSlug(song)}` : "/editor";
  if (r.view === "setlists") return r.slug || r.sub ? `/setlists/${encodeURIComponent(r.slug || r.sub || "")}` : "/setlists";
  if (r.view === "songs" && (r.sub === "setlists" || r.sub === "favorites" || r.sub === "shared" || r.sub === "trash")) return `/${r.sub}`;
  if (r.view === "tools") return "/tools";
  if (r.view === "theory") return r.sub === "key-finder" ? "/tools/key-finder" : "/theory";
  if (r.view === "play") return `/play${r.sub ? `/${r.sub}` : ""}`;
  // Chord names keep their case; "/" in a slash chord is written "-over-" so the path stays one segment.
  if (r.view === "chords") return r.sub ? `/chords/${encodeURIComponent(r.sub.replace("/", "-over-"))}` : "/chords";
  if (r.view === "bank") return r.sub ? `/bank/${r.sub}` : "/songs";
  return `/${r.view}`;
}

/** Page title and description per route (also mirrored by api/page.js). */
export const PAGE_META = {
  songs: ["Songs", "Organize your chord charts, worship and gig setlists, transposed keys, capo settings and offline backups in Sonata — free, private and no account."],
  setlists: ["Setlists", "Organize your worship and gig setlists, reorder songs, set per-song keys, and share with your band."],
  editor: ["Chart editor", "Write chords above lyrics or inline, auto-format pasted charts, transpose to any key or capo, switch to Nashville numbers and present on stage."],
  tools: ["Tools", "Chord finder, fretboard & pentatonic scales, circle of fifths, key finder, audio-to-chords, piano, tuner and metronome in one free offline app."],
  theory: ["Circle of fifths", "Interactive major and minor circle of fifths with key signatures, relative keys, Roman and Nashville chord numerals, and live audio playback."],
  chords: ["Chords", "Look up any chord on guitar, ukulele, bass and piano with playable shapes, slash chords, note names, intervals and downloadable PNG diagrams."],
  bank: ["Song Bank", "Browse a musician or band's public Song Bank, filter by genre, and read chord charts in your preferred key."],
  play: ["Play", "Interactive virtual piano, guitar/bass/ukulele fretboard, chromatic microphone tuner, metronome and click tracks for practice and rehearsal."]
};
