// Run with: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as M from "../js/core/music.js";
import { buildLines, linesToText, pairSegments, uniqueChords, stripLyricsToChordsOnly, inlineSectionLabel } from "../js/core/chart.js";
import { analyzeRawChart, autoFormatChart } from "../js/core/chart-format.js";
import { Store, normalizeSong, normalizeSetlist, mergeLibraries, validateBackup, KEYS, libraryFingerprint, memoryStorage } from "../js/core/store.js";
import { parsePath } from "../js/router.js";
import { packSong, packSet, encodeShare, decodeShare, unpackSong, safeHref, MAX_LINK, qrUrl, decodeQr, parseLinks, setlistMessage } from "../js/core/share.js";
import { detectPitch, noteFromFreq } from "../js/core/pitch.js";
import { buildPdf, pdfString, docChordPro } from "../js/lib/export.js";
import FIL from "../js/ui/i18n-fil.js";

test("chord parsing and families", () => {
  assert.equal(M.chordFamily(M.parseChord("CM7")), "major");
  assert.equal(M.chordFamily(M.parseChord("Cm7")), "minor");
  assert.equal(M.chordFamily(M.parseChord("F#m7b5")), "half-diminished");
  assert.deepEqual(M.chordTones("Cmaj7"), [0, 4, 7, 11]);
  assert.deepEqual(M.chordTones("D/F#"), [2, 6, 9]);
  assert.deepEqual(M.chordTones("C7"), [0, 4, 7, 10]);
  assert.deepEqual(M.chordTones("A7"), [9, 1, 4, 7]);
  assert.deepEqual(M.chordTones("D7"), [2, 6, 9, 0]);
  for (const sym of ["C7", "Cdom7", "C7alt", "C7b9", "C7#9", "C7#5", "C7b5", "Cmaj7#11", "Cm(maj7)", "Cmmaj7", "Cadd2", "Cadd4", "Cadd11", "Cmadd2", "C9sus4", "C6/9", "Cø7", "C°7", "C+7", "CΔ7"]) {
    assert.ok(M.parseChord(sym), `parses ${sym}`);
    assert.ok(CH.describeChord(sym), `describes ${sym}`);
  }
  assert.equal(M.identifyChord([60, 64, 67, 70]), "C7");
  assert.equal(M.identifyChord([60, 64, 70]), "C7");
  assert.equal(M.parseChord("Hello"), null);
  assert.equal(M.parseChord("G/B///").slashes, "///");
  assert.ok(M.isChordLine("G  -  C/G  -  G  -  D/F#"));
  assert.ok(!M.isChordLine("Amazing grace how sweet"));
});

test("transpose keeps columns and spells by key", () => {
  const g = M.parseKey("G");
  assert.equal(M.transposeText("G       C/G        G", 3, g), "Bb      Eb/Bb      Bb");
  assert.equal(M.transposeText("[G]once", 2, g), "[A]once");
  assert.equal(M.transposeText("F  Bb", 1, M.parseKey("F")), "F# B");
});

test("numbers and key facts", () => {
  const am = M.parseKey("Am");
  assert.equal(M.romanChord(M.parseChord("E7"), am), "V7");
  assert.equal(M.romanChord(M.parseChord("Bdim"), am), "ii°");
  assert.equal(M.nashvilleChord(M.parseChord("D/F#"), M.parseKey("G")), "5/7");
  assert.equal(M.keySignature(M.parseKey("Eb")), -3);
  assert.equal(M.keySignature(M.parseKey("F#m")), 3);
  assert.equal(M.relativeKey(M.parseKey("G")).name, "E minor");
  assert.equal(M.detectKey("G C G Em D G").name, "G major");
});

test("chart model: pairs, inline chords, lyrics view", () => {
  const key = M.parseKey("G");
  const lines = buildLines("## Verse\nG    C\nHello world\n[D]Hi [G]there", { key, mode: "chords" });
  assert.equal(lines[0].type, "section");
  assert.equal(lines[1].type, "pair");
  assert.equal(lines[2].type, "pair");
  assert.equal(linesToText(buildLines("[G]Amazing [C]grace", { key, mode: "lyrics" })), "Amazing grace");
  assert.ok(pairSegments("G       C", "Amazing grace").length >= 2);
  assert.deepEqual(uniqueChords("G C\nla [D]la", { key }), ["G", "C", "D"]);
  const capo = linesToText(buildLines("G C D", { key, capo: 2, transpose: 0 }));
  assert.equal(capo, "F Bb C");
});

test("store loads v1 data and skips bad records", () => {
  const mem = new Map();
  const ls = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  mem.set(KEYS.songs, JSON.stringify([{ id: "a", title: "A", body: "G", savedSnapshot: "G" }, null, 5]));
  const st = new Store(/** @type {any} */ (ls)).load();
  assert.equal(st.songs.length, 1);
  assert.equal(st.songs[0].transpose, 0);
  st.deleteSongs(["a"]);
  st.persist();
  assert.ok(JSON.parse(mem.get(KEYS.deleted)).includes("a"));
});

test("merge: newest wins, deletions win", () => {
  const a = normalizeSong({ id: "x", title: "old", updatedAt: "2026-01-01T00:00:00Z" });
  const b = normalizeSong({ id: "x", title: "new", updatedAt: "2026-02-01T00:00:00Z" });
  assert.equal(mergeLibraries({ songs: [a] }, { songs: [b] }).songs[0].title, "new");
  assert.equal(mergeLibraries({ songs: [a], deletedIds: ["x"] }, { songs: [b] }).songs.length, 0);
  assert.equal(validateBackup({ songs: "nope" }).ok, false);
});

test("share links round-trip", async () => {
  const enc = await encodeShare(packSong({ title: "T", body: "G C\nla", capo: 2, transpose: -1 }));
  const back = unpackSong(await decodeShare(enc));
  assert.equal(back.title, "T");
  assert.equal(back.capo, 2);
  assert.equal(back.transpose, -1);
  const set = await decodeShare(await encodeShare(packSet({ title: "S" }, [{ title: "a", body: "" }])));
  assert.equal(set.type, "set");
  assert.equal(await decodeShare("!!!"), null);
});

test("tuner pitch detection", () => {
  const sr = 48000, n = 4096, f = 110;
  const buf = new Float32Array(n);
  for (let i = 0; i < n; i++) buf[i] = 0.3 * Math.sin(2 * Math.PI * f * i / sr) + 0.15 * Math.sin(4 * Math.PI * f * i / sr);
  const r = detectPitch(buf, sr);
  assert.ok(r && Math.abs(r.freq - f) < 0.3);
  assert.equal(noteFromFreq(r.freq).name, "A");
  assert.equal(detectPitch(new Float32Array(n), sr), null);
});

test("pdf keeps accented letters and is valid", async () => {
  assert.equal(pdfString("Señor"), "Se\\361or");
  assert.equal(pdfString("(a)"), "\\(a\\)");
  const pdf = await buildPdf([{ title: "Song", meta: "Key G", lines: buildLines("G\nHello", { key: M.parseKey("G") }) }]).text();
  assert.ok(pdf.startsWith("%PDF-1.4") && pdf.endsWith("%%EOF"));
  assert.ok(/^[\x00-\x7f]*$/.test(pdf), "pure ASCII so xref offsets are exact");
});

test("slash chords keep their bass; held notes are named", () => {
  const g = M.chordInfo("G/B");
  assert.equal(g.bassPc, 11);
  assert.equal(g.rootPc, 7);
  assert.deepEqual([...g.pcs].sort((a, b) => a - b), [2, 7, 11]);
  assert.equal(M.chordInfo("D/F#").bassPc, 6);
  assert.deepEqual(M.chordInfo("D/F#").pcs.slice().sort((a, b) => a - b), [2, 6, 9]);
  assert.equal(M.chordInfo("C").bassPc, null);
  assert.equal(M.identifyChord([55, 59, 62]), "G");
  assert.equal(M.identifyChord([47, 55, 62]), "G/B");
  assert.equal(M.identifyChord([60, 63, 67, 70]), "Cm7");
  assert.equal(M.identifyChord([60]), null);
});

test("share links: safe hrefs and size caps", async () => {
  assert.equal(safeHref("https://youtu.be/x"), "https://youtu.be/x");
  assert.equal(safeHref("javascript:alert(1)"), "");
  assert.equal(safeHref("data:text/html,hi"), "");
  assert.equal(safeHref("not a url"), "");
  assert.equal(await decodeShare("A".repeat(MAX_LINK + 1)), null);
  // A tiny link that inflates to ~5 MB is refused instead of freezing the tab.
  const big = "v3." + JSON.stringify({ t: "x", b: "a".repeat(5 * 1024 * 1024) });
  const bytes = new Uint8Array(await new Response(new Blob([big]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  const bomb = Buffer.from(bytes).toString("base64url");
  assert.ok(bomb.length < MAX_LINK, "bomb fits in a link");
  assert.equal(await decodeShare(bomb), null);
  // Normal songs still round-trip.
  const d = await decodeShare(await encodeShare(packSong({ title: "Ok", body: "G C" })));
  assert.equal(d.t, "Ok");
});

const freshStore = () => new Store(memoryStorage()).load();

test("blank starter songs are remembered as deleted, so sync can't bring them back", () => {
  const st = freshStore();
  const blank = st.createSong({});
  st.createSong({ title: "Real", body: "G C" });
  assert.ok(!st.songs.some((s) => s.id === blank.id));
  assert.ok(st.deletedIds.includes(blank.id));
  st.mergeIn({ songs: [blank], setlists: [] });
  assert.ok(!st.songs.some((s) => s.id === blank.id), "remote copy of the blank song stays gone");
});

test("undo and backup restore survive a deletion mark that already synced", () => {
  const st = freshStore();
  const a = st.createSong({ title: "Keep", body: "C F" });
  const set = st.saveSetlist({ title: "Sun", items: [{ songId: a.id }] });
  const setsBefore = st.setlists.map((x) => ({ ...x, items: [...x.items] }));
  const removed = st.songs.map((x) => ({ ...x }));
  st.deleteSongs([a.id]);
  const remote = { songs: [], setlists: [], deletedIds: [a.id] }; // Drive already has the mark
  st.restoreSongs(removed, setsBefore);
  st.mergeIn(remote);
  assert.equal(st.songs.length, 1, "undo keeps the song after the next sync");
  assert.equal(st.songs[0].title, "Keep");
  assert.equal(st.setlists.find((x) => x.id === set.id).items[0].songId, st.songs[0].id, "setlist points at the restored song");
  // Backup restore of something deleted here
  const st2 = freshStore();
  const b = st2.createSong({ title: "Gone", body: "D A" });
  st2.deleteSongs([b.id]);
  st2.importBackup({ songs: [b], setlists: [] });
  st2.mergeIn({ songs: [], setlists: [], deletedIds: [b.id] });
  assert.equal(st2.songs.filter((x) => x.title === "Gone").length, 1);
});

test("library fingerprint ignores order of deletions and the export time", () => {
  const st = freshStore();
  st.createSong({ title: "A", body: "G" });
  const one = st.snapshot();
  const two = { ...st.snapshot(), exportedAt: "x", deletedIds: [...one.deletedIds].reverse() };
  const before = libraryFingerprint(one);
  assert.equal(before, libraryFingerprint(two));
  st.createSong({ title: "B", body: "C" });
  assert.notEqual(before, libraryFingerprint(st.snapshot()));
});

test("memory storage stands in when the browser blocks storage", () => {
  const m = memoryStorage();
  m.setItem("k", 5);
  assert.equal(m.getItem("k"), "5");
  assert.equal(m.getItem("nope"), null);
  m.removeItem("k");
  assert.equal(m.length, 0);
});

test("a malformed URL escape does not break routing", () => {
  assert.doesNotThrow(() => parsePath("/song/%E0%A4%A"));
  assert.equal(parsePath("/play/%zz").view, "play");
  assert.equal(parsePath("/song/hello-abc123/stage").stage, true);
});

test("two tabs saving at once keep each other's songs", () => {
  const shared = memoryStorage();
  const a = new Store(shared).load();
  const b = new Store(shared).load();
  a.createSong({ title: "From A", body: "G C" });
  a.persist();
  b.createSong({ title: "From B", body: "D A" });
  b.persist(); // b has not seen A's save; it must merge instead of overwriting
  const saved = JSON.parse(shared.getItem(KEYS.songs)).map((s) => s.title).sort();
  assert.deepEqual(saved, ["From A", "From B"]);
  assert.ok(b.songs.some((s) => s.title === "From A"), "b picked up A's song");
  // A deletion in one tab is not undone by the other
  const x = a.songs.find((s) => s.title === "From A");
  a.deleteSongs([x.id]); a.persist();
  b.persist();
  assert.ok(!JSON.parse(shared.getItem(KEYS.songs)).some((s) => s.title === "From A"));
});

test("a lone lowercase letter is a word, not a chord line", () => {
  assert.equal(M.lineKind("a"), "lyrics");
  assert.equal(M.lineKind("a b c"), "lyrics");
  assert.equal(M.lineKind("Am G"), "chords");
  assert.equal(M.lineKind("A"), "chords");
});

test("v3.2: 6/9 chords are chords, not a bass note", () => {
  const c = M.parseChord("C6/9");
  assert.equal(c.quality, "6/9");
  assert.equal(c.bassPc, null);
  assert.deepEqual(M.chordTones("C6/9"), [0, 4, 7, 9, 2]);
  assert.equal(M.parseChord("C6/9/E").bass, "E");
  assert.equal(M.parseChord("C6/9///").slashes, "///");
  assert.equal(M.parseChord("C7/9"), null, "only 6/9 is read as one chord");
  assert.equal(M.transposeText("G  C6/9  D", 2, M.parseKey("G")), "A  D6/9  E");
});

test("v3.2: labels and repeat marks keep a line a chord line", () => {
  assert.equal(M.lineKind("Intro: G  C  G"), "chords");
  assert.equal(M.lineKind("Tag:  Em  C"), "chords");
  assert.equal(M.lineKind("Em  C  G  D  (repeat)"), "chords");
  assert.equal(M.lineKind("G  C  (x2)"), "chords");
  assert.equal(M.lineKind("Intro:"), "lyrics", "a label alone is not a chord line");
  assert.equal(M.lineKind("Verse 2"), "lyrics");
  assert.equal(M.lineKind("Note: G is the key"), "lyrics", "only known labels, and only first");
  assert.equal(M.transposeText("Intro: G  C  G", 2, M.parseKey("G")), "Intro: A  D  A");
  const html = buildLines("Intro: G  C  (x2)", { key: M.parseKey("G") }).map((l) => l.chords).join("");
  assert.equal(html, "Intro: G  C  (x2)");
  assert.deepEqual(M.extractChords("Intro: G  C  (repeat)").map((c) => c.raw), ["G", "C"]);
});

// ---- v4 ----
import * as CH from "../js/core/chords.js";
import { QRCode } from "../js/lib/qr.js";
import { createRequire } from "node:module";
const jsQR = createRequire(import.meta.url)("jsqr");

/** Render a QR code to pixels and read it back with an independent decoder. */
function scan(text, ecc) {
  const qr = QRCode.generate(text, ecc);
  const n = qr.getModuleCount(), sc = 4, m = 4, W = (n + 2 * m) * sc;
  const px = new Uint8ClampedArray(W * W * 4).fill(255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c))
    for (let y = 0; y < sc; y++) for (let x = 0; x < sc; x++) { const i = (((r + m) * sc + y) * W + (c + m) * sc + x) * 4; px[i] = px[i + 1] = px[i + 2] = 0; }
  return { n, data: jsQR(px, W, W)?.data };
}

test("QR: the smallest code, with the strongest error correction that fits in it", async () => {
  const { qrModules, QRCode } = await import("../js/lib/qr.js");
  const rank = { L: 0, M: 1, Q: 2 };
  let boosted = 0;
  for (let len = 20; len <= 900; len += 37) {
    const text = "HTTPS://SONATA.JETHROFRANE.XYZ/Q/" + "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".repeat(40).slice(0, len);
    const q = qrModules(text);
    assert.ok(q, "fits " + len);
    assert.equal(q.n, QRCode.generate(text, "L").getModuleCount(), "never bigger than the lowest level, at " + len);
    if (rank[q.ecc] > 0) { boosted++; assert.equal(QRCode.generate(text, q.ecc).getModuleCount(), q.n); }
    // One level up must not fit in the same size, or the choice was not the strongest.
    const up = { L: "M", M: "Q" }[q.ecc];
    if (up) { let n = Infinity; try { n = QRCode.generate(text, up).getModuleCount(); } catch { /* too long */ } assert.ok(n > q.n, "strongest that fits, at " + len); }
  }
  // It only applies when a code has enough room left over, roughly one length in twelve.
  assert.ok(boosted >= 1, "spare room is spent on error correction (" + boosted + " of 24 lengths)");
  assert.equal(qrModules("x".repeat(5000)), null, "too long for a QR code");
});

test("v4: QR codes scan at every error-correction level, in byte and alphanumeric mode", async () => {
  for (const ecc of ["L", "M", "Q", "H"]) {
    assert.equal(scan("https://sonata.jethrofrane.xyz/share/x?s=abc_DEF-123", ecc).data, "https://sonata.jethrofrane.xyz/share/x?s=abc_DEF-123", "byte " + ecc);
    assert.equal(scan("HTTPS://SONATA.JETHROFRANE.XYZ/Q/ABCDEF234567", ecc).data, "HTTPS://SONATA.JETHROFRANE.XYZ/Q/ABCDEF234567", "alnum " + ecc);
  }
  const body = "## Verse\n" + "G        D/F#        Em      C\nHere I am to worship, here I am to bow down\n".repeat(10);
  const d = packSong({ title: "Here I Am", body });
  const q = await qrUrl("https://sonata.jethrofrane.xyz", d);
  const old = "https://sonata.jethrofrane.xyz/share/here-i-am?s=" + (await encodeShare(d));
  const a = scan(q, "L"), b = scan(old, "L");
  assert.equal(a.data, q);
  assert.ok(a.n < b.n, `QR link makes a smaller code (${a.n} < ${b.n})`);
  assert.equal((await decodeQr(q.split("/Q/")[1])).b, d.b);
});

test("v4: compact links round-trip songs and setlists; v3 links still open", async () => {
  const song = packSong({ title: "Way Maker", artist: "Sinach", body: "G C", manualKey: "G:major", capo: 2, bpm: 68, genre: "Worship", links: [{ name: "Ref", url: "https://youtu.be/x" }] });
  const back = await decodeShare(await encodeShare(song));
  assert.deepEqual(back, song);
  const set = packSet({ title: "Sunday", description: "Morning" }, [{ title: "A", body: "G" }, { title: "B", body: "D" }]);
  assert.deepEqual(await decodeShare(await encodeShare(set)), set);
  const zlib = await import("node:zlib");
  const v3 = zlib.deflateRawSync("v3." + JSON.stringify({ t: "Old link", b: "C G" })).toString("base64url");
  assert.equal((await decodeShare(v3)).t, "Old link");
});

test("v4: a pasted setlist message rebuilds the setlist", async () => {
  const msg = await setlistMessage("https://sonata.jethrofrane.xyz/", { title: "Sunday, Nov 9" }, [{ title: "One", body: "G C" }, { title: "Two", artist: "X", body: "D A" }]);
  const r = await parseLinks("Hi team!\n" + msg + "\nthanks");
  assert.equal(r.title, "Sunday, Nov 9");
  assert.deepEqual(r.songs.map((s) => s.t), ["One", "Two"]);
  const q = await qrUrl("https://sonata.jethrofrane.xyz", packSong({ title: "Three", body: "E" }));
  assert.equal((await parseLinks(`see ${q.toLowerCase().replace("https://sonata.jethrofrane.xyz", "https://sonata.jethrofrane.xyz")}`)).songs[0].t, "Three");
  assert.deepEqual((await parseLinks("no links here https://example.com/?s=garbage")).songs, []);
});

test("v4: chord dictionary names notes, formulas and slash chords", () => {
  const d = CH.describeChord("Am7/G");
  assert.deepEqual(d.notes, ["A", "C", "E", "G"]);
  assert.deepEqual(d.formula, ["1", "♭3", "5", "♭7"]);
  assert.equal(d.bassNote, "G");
  assert.equal(CH.describeChord("Bbmaj7").notes.join(" "), "Bb D F A");
  assert.equal(CH.describeChord("F#m7b5").notes.join(" "), "F# A C E");
  assert.equal(CH.describeChord("Cmin7").quality, "m7", "aliases map to the catalog");
  assert.deepEqual(CH.inversions("C"), ["C/E", "C/G", "C/Bb"]);
  for (const q of CH.QUALITIES) assert.ok(CH.describeChord("C" + q.id), "parses C" + q.id);
});

test("v4: guitar and ukulele shapes match the chord books and always sound the chord", () => {
  const first = (n, t) => CH.voicings(n, t)[0].frets.map((x) => (x < 0 ? "x" : x)).join("");
  const G = CH.TUNINGS.guitar.strings, U = CH.TUNINGS.ukulele.strings;
  for (const [n, want] of [["C", "x32010"], ["G", "320003"], ["D", "xx0232"], ["Am", "x02210"], ["E", "022100"], ["F", "133211"], ["D/F#", "200232"], ["G/B", "x20003"], ["Am/G", "3x2210"], ["Bm", "x24432"]]) assert.equal(first(n, G), want, n);
  for (const [n, want] of [["C", "0003"], ["G", "0232"], ["Am", "2000"], ["F", "2010"], ["D", "2220"]]) assert.equal(first(n, U), want, "uke " + n);
  // Every shape of many chords: lowest guitar note is the bass, and only chord tones sound.
  for (const n of ["Cmaj9", "Ebsus2", "F#m11", "Ab7#9", "B13", "Dm/C", "E/G#", "Gdim7", "Caug", "A6/9", "C#m7b5", "Bb/D"]) {
    const d = CH.describeChord(n);
    const ok = new Set(d.pcs.concat(d.bassPc ?? []));
    const vs = CH.voicings(n, G);
    assert.ok(vs.length >= 2, n + " has shapes");
    for (const v of vs) {
      assert.ok(v.notes.every((m) => ok.has(((m % 12) + 12) % 12)), n + " only chord tones");
      assert.equal(((v.notes[0] % 12) + 12) % 12, d.bassPc ?? d.rootPc, n + " bass");
      assert.ok(v.fingers <= 4, n + " playable");
    }
  }
  assert.ok(CH.bassMap("Am/G").some((p) => p.bass && p.fret === 3 && p.string === 0), "bass map marks the slash note");
  assert.deepEqual(CH.pianoVoicing("C/E"), { bass: 52, notes: [60, 64, 67] });
});

test("v4: chord families for a key include slash, walking bass and secondary dominants", () => {
  const g = M.parseKey("G:major");
  assert.deepEqual(M.chordsForKey(g, "slash").slice(0, 6).map((c) => c.name), ["G/B", "Am/C", "Bm/D", "C/E", "D/F#", "Em/G"]);
  assert.deepEqual(M.chordsForKey(g, "walk").map((c) => c.name), ["G", "D/F#", "Em", "Em/D", "C", "G/B", "Am", "D"]);
  assert.ok(M.chordsForKey(g, "secondary").map((c) => c.name).includes("B7"));
  for (const t of M.CHORD_TYPES) for (const c of M.chordsForKey(g, t.id)) assert.ok(M.parseChord(c.name), `${t.id}: ${c.name} parses`);
});

test("v4: compressed PDF is valid and much smaller", async () => {
  const { buildPdfSmall } = await import("../js/lib/export.js");
  const zlib = await import("node:zlib");
  const body = "## Verse\n" + "G        D/F#      Em        C\nHere I am to worship, here I am to bow down\n".repeat(30);
  const docs = [{ title: "Long song", meta: "Key G", lines: buildLines(body, { key: M.parseKey("G") }) }];
  const plain = Buffer.from(await (await buildPdf(docs)).arrayBuffer());
  const small = Buffer.from(await (await buildPdfSmall(docs)).arrayBuffer());
  assert.ok(small.length < plain.length * 0.6, `smaller: ${small.length} vs ${plain.length}`);
  const text = small.toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4") && text.trimEnd().endsWith("%%EOF"));
  // Every xref offset points at "n 0 obj".
  const xref = Number(text.match(/startxref\n(\d+)/)[1]);
  const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.equal(text.slice(o, o + String(i + 1).length + 6), `${i + 1} 0 obj`));
  // Page streams inflate back to the drawing commands.
  const m = text.match(/\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/);
  const start = m.index + m[0].length;
  const inflated = zlib.inflateSync(small.subarray(start, start + Number(m[1]))).toString("latin1");
  assert.ok(inflated.includes("Here I am to worship"));
});

test("v4: libraries saved before genre/song bank existed don't count as changed", () => {
  const old = { songs: [{ id: "a", title: "A", body: "G", updatedAt: "2026-01-01T00:00:00.000Z" }], setlists: [], deletedIds: [] };
  const now = { songs: old.songs.map((s) => ({ ...s, genre: "", inBank: false })), setlists: [], deletedIds: [] };
  assert.equal(libraryFingerprint(old), libraryFingerprint(now));
  assert.notEqual(libraryFingerprint(old), libraryFingerprint({ ...now, songs: [{ ...now.songs[0], inBank: true }] }));
});

test("Song Bank v4: a song list only; older files open with the removed fields ignored", async () => {
  const B = await import("../js/core/bank.js");
  const old = B.parseBankFile({ type: "sonata-bank", v: 3, title: "Old", name: "J", songs: [{ t: "A", k: "G" }], photo: "data:image/png;base64,iVBORw0KGgo=", socials: { instagram: "x" }, links: [{ label: "L", url: "https://x.co" }], payments: [{ label: "GCash", qr: "000201" }], contacts: { whatsapp: "+63917" } });
  assert.equal(old.title, "Old"); assert.equal(old.songs.length, 1);
  for (const k of ["photo", "socials", "links", "payments", "contacts"]) assert.ok(!(k in old), `${k} is not passed on`);
  for (const k of ["normalizeSocials", "normalizePayments", "socialLinks", "paymentPayee", "guessPaymentLabel", "requestTargets"]) assert.ok(!(k in B), `${k} is gone`);
  assert.equal(B.imageData("data:image/jpeg;base64," + "A".repeat(300 * 1024)), "", "big pictures refused");
  assert.equal(B.bankSlug("Jethro Frane & Friends!"), "jethro-frane-friends");
  const profile = B.normalizeProfile({ name: "Jethro", socials: { instagram: "x" }, payments: [{ label: "GCash", qr: "000201" }], photo: "data:image/png;base64,iVBORw0KGgo=" });
  for (const k of ["photo", "socials", "links", "payments"]) assert.ok(!(k in profile), `profile drops ${k}`);
  const file = B.buildBankFile(profile, [{ id: "s1", title: "A", inBank: true, body: "G" }], () => "G");
  assert.equal(file.v, 4);
  assert.equal(file.title, "Jethro's Song Bank");
  assert.ok(!("payments" in file) && !("socials" in file) && file.songs[0].b === "G");
});

test("Song Bank: theme, readable accent and gigs", async () => {
  const B = await import("../js/core/bank.js");
  // Theme: unknown values fall back, colors must be #rrggbb, pictures must be small images.
  assert.deepEqual(B.normalizeTheme(null), { preset: "auto", accent: "", font: "modern", cover: "" });
  const t = B.normalizeTheme({ preset: "stage", accent: "#E11D48", font: "classic", cover: "data:image/svg+xml;base64,AAAA" });
  assert.deepEqual(t, { preset: "stage", accent: "#e11d48", font: "classic", cover: "" });
  assert.equal(B.normalizeTheme({ preset: "<script>", accent: "red", font: "comic" }).preset, "auto");
  assert.equal(B.normalizeTheme({ accent: "url(javascript:1)" }).accent, "");
  // Accent is made readable on the page it sits on (4.5:1), darker on light pages and lighter on dark ones.
  for (const [accent, surface] of [["#ffee00", "#ffffff"], ["#111133", "#0d0d0f"], ["#3b5bdb", "#fffaf3"], ["#ff69b4", "#fff8fa"]]) {
    const r = B.readableAccent(accent, surface);
    assert.ok(B.contrast(r, surface) >= 4.5, `${accent} on ${surface} -> ${r}`);
  }
  assert.equal(B.readableAccent("#1d4ed8", "#ffffff"), "#1d4ed8", "already readable colors are kept");
  assert.equal(B.readableAccent("nope", "#ffffff"), "nope");
  assert.equal(B.inkOn("#ffee00"), "#111111");
  assert.equal(B.inkOn("#1d4ed8"), "#ffffff");
  // Every preset keeps text readable on its page and card.
  for (const [id, th] of Object.entries(B.THEMES)) if (th.bg) { assert.ok(B.contrast(th.text, th.bg) >= 7, id); assert.ok(B.contrast(th.text, th.surface) >= 7, id); }
  // Gigs: valid date and place needed, https links only, six at most, soonest first, past ones hidden by upcomingGigs.
  const g = B.normalizeGigs([
    { date: "2026-12-24", place: "Plaza", note: "Caroling", url: "http://example.com/x" },
    { date: "2026-11-20", time: "19:30", place: "Cafe Uno", url: "javascript:alert(1)" },
    { date: "2026-13-40", place: "Bad date" }, { date: "2026-11-01", place: "" }, { date: "2026-10-01", place: "Past" },
    ...Array.from({ length: 8 }, (_, i) => ({ date: `2027-01-0${i + 1}`, place: "P" + i }))
  ]);
  assert.equal(g.length, 6);
  assert.equal(g[0].place, "Past");
  assert.equal(g.find((x) => x.place === "Cafe Uno").url, "");
  assert.equal(g.find((x) => x.place === "Plaza").url, "https://example.com/x");
  assert.deepEqual(B.upcomingGigs(g, "2026-11-10").map((x) => x.place).slice(0, 2), ["Cafe Uno", "Plaza"]);
  assert.equal(B.normalizeGigs("x").length, 0);
  // Payee: the name written inside a QR Ph code, so a visitor can compare it with their own app.
  // Files: v3 round trip keeps theme and gigs; older files open with defaults.
  const prof = B.normalizeProfile({ name: "Ana", theme: { preset: "ocean", accent: "#0a7", font: "rounded" }, gigs: [{ date: "2027-02-14", place: "Hall" }] });
  assert.equal(prof.theme.preset, "ocean"); assert.equal(prof.theme.accent, "", "short hex is refused"); assert.equal(prof.gigs.length, 1);
  const file = B.buildBankFile(prof, [{ id: "x1", title: "A", inBank: true, body: "C" }], () => "C");
  assert.equal(file.v, 4);
  const back = B.parseBankFile(JSON.parse(JSON.stringify(file)));
  assert.equal(back.theme.preset, "ocean"); assert.equal(back.gigs[0].place, "Hall");
  const old = B.parseBankFile({ type: "sonata-bank", v: 2, title: "Old", songs: [] });
  assert.deepEqual(old.theme, { preset: "auto", accent: "", font: "modern", cover: "" }); assert.deepEqual(old.gigs, []);
});

test("Studio instrument samples: piano, guitar, ukulele and bass multi-samples exist and cover every register", async () => {
  const { statSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { SAMPLE_ANCHORS } = await import("../js/audio.js");
  for (const kind of /** @type {const} */ (["piano", "guitar", "uke", "bass"])) {
    const anchors = SAMPLE_ANCHORS[kind];
    assert.ok(anchors.length >= 9, `${kind} has multi-sample anchors`);
    for (let i = 0; i < anchors.length; i++) {
      const [midi, file] = anchors[i];
      if (i > 0) assert.equal(midi - anchors[i - 1][0], 3, `${kind} anchors spaced every minor 3rd`);
      const p = fileURLToPath(new URL(`../public/samples/${kind}/${file}`, import.meta.url));
      const st = statSync(p);
      assert.ok(st.size > 15000, `${kind}/${file} is a non-empty studio sample (${st.size} B)`);
    }
  }
});

test("Chord builder identification: names triads, 7ths, 9ths, 5th-omitted voicings and slash chords", () => {
  assert.equal(M.identifyChord([60, 64, 67, 71, 74], false), "Cmaj9");
  assert.equal(M.identifyChord([57, 60, 64, 67, 71], false), "Am9");
  assert.equal(M.identifyChord([55, 59, 65], false), "G7", "5th-omitted shell voicing G-B-F names G7");
  assert.equal(M.identifyChord([54, 57, 62], false), "D/F#", "1st-inversion D triad names D/F#");
  assert.equal(M.identifyChord([55, 60, 65, 69], false), "F/G", "upper triad F over G bass names F/G");
  assert.equal(M.DEGREE_FROM_SEMITONES[4], "3");
  assert.equal(M.DEGREE_FROM_SEMITONES[10], "♭7");
});

test("Key finder, smart raw chart analyzer, and DrumLooper presets", async () => {
  const kf = M.findKeysFromChords("G D/F# Em C");
  assert.ok(kf, "finds key from progression");
  assert.equal(kf.best.name, "G major");
  assert.equal(kf.relative.name, "E minor");
  assert.deepEqual(kf.progression.map((x) => x.roman), ["I", "V/7", "vi", "IV"]);

  const raw = "https://tabs.ultimate-guitar.com/tab/hillsong/oceans-chords-123\nTitle: Oceans\nArtist: Hillsong United\nCapo: 2\nBPM: 72\n[Intro]\nBm  A/C#  D  A  G\n[Verse 1]\nBm              A/C#            D\nYou call me out upon the waters";
  const parsed = analyzeRawChart(raw);
  assert.ok(parsed, "analyzes raw chord sheet + reference link");
  assert.equal(parsed.title, "Oceans");
  assert.equal(parsed.artist, "Hillsong United");
  assert.equal(parsed.capo, 2);
  assert.equal(parsed.bpm, 72);
  assert.equal(parsed.links.length, 1);
  assert.ok(parsed.body.includes("## Intro") && parsed.body.includes("## Verse 1"));
  assert.ok(parsed.chords.includes("Bm") && parsed.chords.includes("D"));

  const { DrumLooper, DRUM_PADS, DRUM_PRESETS } = await import("../js/audio.js");
  const dl = new DrumLooper();
  assert.equal(DRUM_PADS.length, 8);
  assert.equal(dl.sig, "4/4");
  assert.equal(dl.grid.kick.length, 16);
  assert.equal(dl.grid.kick[0], 1);
  dl.syncSignature("3/4");
  assert.equal(dl.sig, "3/4");
  assert.equal(dl.length, 12);
  dl.syncSignature("6/8");
  assert.equal(dl.sig, "6/8");
  assert.equal(dl.length, 12);
  assert.ok(Object.values(DRUM_PRESETS).some((p) => p.sig === "3/4"));
  assert.ok(Object.values(DRUM_PRESETS).some((p) => p.sig === "4/4"));
  assert.ok(Object.values(DRUM_PRESETS).some((p) => p.sig === "6/8"));
});

test("exports: accent is readable on white, timing marks are quiet, long charts flow onto pages", async () => {
  const { accentInk, chordRuns, flowRows, buildPdf: pdf } = await import("../js/lib/export.js");
  const lum = (rgb) => rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  for (const hex of ["#8ea2ff", "#3b5bdb", "#ffffff", "#facc15"]) assert.ok(1.05 / (lum(accentInk(hex)) + 0.05) >= 4.5, `${hex} reads on white`);
  assert.deepEqual(chordRuns("A / - E/G# x2").map((r) => [r.i, r.mark]), [[0, false], [2, true], [4, true], [6, false], [11, true]]);
  const rows = [];
  for (let i = 0; i < 40; i++) rows.push({ kind: "section", text: "VERSE" }, { kind: "chord", text: "G", keep: true }, { kind: "lyric", text: "words" }, { kind: "gap", text: "" });
  const flow = flowRows(rows, { size: 20, columns: 1, first: 1000, rest: 1200 });
  assert.ok(flow.pages.length > 1, "more than one page");
  for (const page of flow.pages) {
    const last = rows[page[page.length - 1].row];
    assert.ok(last.kind !== "section" && !last.keep, "no page ends on a section name or a chord line without its words");
    assert.ok(rows[page[0].row].kind !== "gap", "no page starts with a gap");
  }
  assert.equal(flow.pages.flat().filter((it) => rows[it.row].kind !== "gap").length, 120, "every line is placed once");
  const two = flowRows(rows.slice(0, 16), { size: 20, columns: 2, first: 1000, rest: 1200 });
  assert.ok(two.pages.length === 1 && two.pages[0].some((it) => it.col === 1), "a short chart balances across both columns");
  const text = await pdf([{ title: "Song", meta: "Key A", lines: buildLines("Verse:\nA / - E /\n\n" + "G  C\nline\n".repeat(80), { key: M.parseKey("A") }) }]).text();
  assert.ok(text.includes("(VERSE)") && !text.includes("(Verse:)"), "a plain 'Verse:' line prints as a section name");
  assert.ok((text.match(/\/Type \/Page /g) || []).length > 1 && text.includes("Page 2 of"), "a long chart continues on more pages");
});

test("import: reads a chart out of a chord page and refuses unsafe addresses", async () => {
  const I = await import("../js/core/import.js");
  const page = `<html><head><title>Way Maker - Sinach Chords | SomeSite</title><style>.x{}</style></head><body><nav>Home Artists G C D</nav>
    <h1>Way Maker</h1><p>Posted by admin in Worship</p>
    <pre>Capo 2\n[Verse 1]\n<span class="chord">E</span>                 <span>B</span>\nYou are here, moving in our midst\nC#m            A\nI worship You\n\n[Chorus]\nE      B\nWay maker, miracle worker</pre>
    <footer>Copyright 2026. A B C.</footer><script>var chords = "G C D Em";</script></body></html>`;
  const got = I.extractChart(page);
  assert.equal(got.title, "Way Maker"); assert.equal(got.artist, "Sinach");
  assert.ok(got.text.startsWith("Capo 2\n[Verse 1]\nE                 B\nYou are here"), got.text);
  assert.ok(got.text.includes("C#m            A\nI worship You") && got.text.endsWith("Way maker, miracle worker"), "spacing and last lyric kept");
  assert.ok(!/Home Artists|Copyright|var chords/.test(got.text), "menus, footer and scripts are left out");
  // No <pre>: chords in spans inside divs, with entities.
  const divs = `<body><div class="menu">Login &amp; Register</div><div class="song"><div>[Intro]</div><div><b>G</b>&nbsp;&nbsp;&nbsp;<b>D/F#</b>&nbsp;&nbsp;<b>Em7</b></div><div>Here I am to worship</div><div><b>C</b>   <b>G</b></div><div>Here I am to bow down</div></div><div>Related songs: 10,000 Reasons</div></body>`;
  const d = I.extractChart(divs);
  assert.ok(d.text.startsWith("[Intro]\nG   D/F#  Em7\nHere I am to worship") && !d.text.includes("Related") && !d.text.includes("Login"), d.text);
  assert.equal(I.extractChart("<html><body><p>Just a blog post about a concert in G minor.</p></body></html>"), null, "a page with no chart");
  assert.ok(I.extractChart("{title: X}\n[G]Amazing [C]grace how [G]sweet\n[Em]the [D]sound", "text/plain").text.includes("[G]Amazing"), "plain ChordPro text");
  assert.deepEqual(I.splitTitle("Amazing Grace by Chris Tomlin - Guitar Chords"), { title: "Amazing Grace", artist: "Chris Tomlin" });
  assert.deepEqual(I.splitTitle("Way Maker Chords by Sinach"), { title: "Way Maker", artist: "Sinach" });
  assert.equal(I.extractChart("<body><p>B</p><p>A preview of the first page. Buy the chart to see more.</p></body>"), null, "a paid preview with one chord is not a chart");
  assert.equal(I.extractChart("<body><p>B</p><p>Available Keys</p><p> A,  Ab,  B,  Bb,  C,  C#,  D,  Db,  E,  Eb,  F,  F#,  G</p></body>"), null, "a list of keys is not a chart");
  assert.equal(I.chordsIn("Am I the only one").chordLine, false, "a lyric that starts with a chord-like word is not a chord line");
  assert.equal(I.chordsIn("A / - E/G# / - F#m x2").count, 3);
  for (const bad of ["http://localhost/x", "https://127.0.0.1/x", "https://192.168.1.4/x", "https://[::1]/x", "ftp://site.com/x", "https://user:pw@site.com/x", "https://site.com:8443/x", "https://intranet/x", "https://printer.local/x", "file:///etc/passwd", "javascript:alert(1)"]) assert.equal(I.publicUrl(bad), null, bad);
  assert.equal(I.publicUrl("http://site.com/song").href, "https://site.com/song", "plain http is upgraded");
  for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.9", "192.168.0.1", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "0.0.0.0"]) assert.equal(I.privateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "76.76.21.21", "2606:4700::1111"]) assert.equal(I.privateAddress(ip), false, ip);
  assert.equal(I.loneLink("https://sonata.jethrofrane.xyz/?s=abc"), "", "a Sonata share link is not a web page to read");
  assert.equal(I.loneLink("https://site.com/song\nG C D"), "", "a link with chords under it is a reference, not a page to read");
});

test("sharing: a share id travels with a song; live setlist files are checked", async () => {
  const S = await import("../js/core/share.js");
  const { normalizeSong, normalizeSetlist } = await import("../js/core/store.js");
  const { parsePath } = await import("../js/router.js");
  const packed = S.packSong({ id: "song-abc123def456", title: "A", body: "G C" });
  assert.equal(packed.i, "abc123def4".length === 10 ? S.shareId({ id: "song-abc123def456" }) : "");
  assert.equal(S.shareId({ id: "song-abc123def456" }), "c123def456".padStart(10, "b").slice(-10));
  assert.equal(S.shareId({ id: "song-zzz", origin: "c123def456" }), "c123def456", "a saved copy keeps the id of the song it came from");
  assert.equal(S.shareId({ id: "shared" }), "", "an unsaved preview has no id of its own");
  const round = S.unpackSong(S.fromCompact(JSON.parse(JSON.stringify(S.toCompact(packed)))));
  assert.equal(round.origin, packed.i); assert.equal(round.title, "A");
  assert.equal(S.unpackSong({ t: "Old link", b: "G" }).origin, "", "older links without an id still open");
  assert.equal(normalizeSong({ id: "x1", title: "A", body: "G", origin: "c123def456" }).origin, "c123def456");
  assert.ok(!("origin" in normalizeSong({ id: "x1", title: "A", body: "G" })), "songs written here carry no origin");
  const file = S.buildSetFile({ title: "Sunday", description: "9am" }, [{ id: "song-abc123def456", title: "A", body: "G C" }, { id: "song-2", title: "B", body: "[D]hi" }]);
  assert.equal(file.type, "sonata-set"); assert.equal(file.s.length, 2); assert.equal(file.s[0].i, packed.i);
  const back = S.parseSetFile(JSON.parse(JSON.stringify(file)));
  assert.equal(back.type, "set"); assert.equal(back.t, "Sunday"); assert.equal(back.s[1].t, "B");
  for (const bad of [null, [], { type: "sonata-bank", songs: [] }, { type: "sonata-set", s: [] }, { type: "sonata-set", s: [{ t: 1 }] }, { s: [{ t: "A", b: "G" }] }]) assert.equal(S.parseSetFile(bad), null);
  const set = normalizeSetlist({ id: "set-1", title: "S", items: [], liveId: "1AbCdEfGhIjKlMnOpQrStUvWxYz012345", source: "<script>" });
  assert.equal(set.liveId, "1AbCdEfGhIjKlMnOpQrStUvWxYz012345"); assert.ok(!("source" in set), "only real Drive file ids are kept");
  const r = parsePath("/set/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/sunday");
  assert.equal(r.view, "set"); assert.equal(r.raw, "1AbCdEfGhIjKlMnOpQrStUvWxYz012345", "the file id keeps its case");
});

test("backup files: checksum, limits, and going back to an earlier version", async () => {
  const { buildBackupFile, readBackupFile } = await import("../js/core/backupfile.js");
  const { validateBackup, BACKUP_LIMITS } = await import("../js/core/store.js");
  const { fingerprint } = await import("../js/core/snapshots.js");
  const st = freshStore();
  const a = st.createSong({ title: "A", body: "G C D G and some words" });
  const text = await buildBackupFile(st.snapshot());
  let r = await readBackupFile(text);
  assert.ok(r.ok && !r.damaged && r.songs === 1, "a fresh backup file reads back clean");
  r = await readBackupFile(text.replace("G C D G", "G C D A"));
  assert.ok(r.ok && r.damaged, "a backup changed after saving is flagged, not silently restored");
  r = await readBackupFile(JSON.stringify({ songs: [a], setlists: [] }));
  assert.ok(r.ok && !r.damaged, "older backups without a checksum still open");
  assert.equal((await readBackupFile("not json")).ok, false);
  assert.equal((await readBackupFile(JSON.stringify({ app: "other", songs: [] }))).ok, false, "a file from another app is refused");
  assert.equal(validateBackup({ songs: new Array(BACKUP_LIMITS.songs + 1).fill({}) }).ok, false, "an absurdly large backup is refused");

  // Going back: the earlier version of a song wins over a later edit; songs added since stay.
  const earlier = JSON.parse(JSON.stringify(st.snapshot()));
  st.update(st.song(a.id), { body: "changed later, by mistake" });
  const b = st.createSong({ title: "B", body: "added after the restore point" });
  st.importBackup(earlier, { prefer: true });
  assert.equal(st.song(a.id).body, "G C D G and some words", "the song is back to the earlier version");
  assert.ok(st.song(b.id), "a song added since is kept");
  // A plain restore from a file never overwrites newer work.
  st.update(st.song(a.id), { body: "newer than the file" });
  st.importBackup(earlier);
  assert.equal(st.song(a.id).body, "newer than the file");

  const lib = st.snapshot();
  assert.equal(fingerprint(lib), fingerprint({ ...lib, songs: lib.songs.map((x) => ({ ...x, lastOpenedAt: "2030-01-01T00:00:00.000Z" })) }), "opening a song is not a change worth a restore point");
  assert.notEqual(fingerprint(lib), fingerprint({ ...lib, songs: lib.songs.slice(1) }));
});

// ---- Trash & MCP Tools ----

test("store trash API: trashSongs, setlistRefs restore, trashSetlist, purge, empty, and 30-day prune", async () => {
  const { TRASH_TTL_MS, normalizeTrashEntry } = await import("../js/core/store.js");
  const storage = memoryStorage();
  const st = new Store(storage).load();

  const s1 = st.createSong({ title: "Song One", body: "G C D" });
  const s2 = st.createSong({ title: "Song Two", body: "Am F C G" });
  const s3 = st.createSong({ title: "Song Three", body: "D A Bm G" });
  const sl = st.saveSetlist({ title: "Sunday Set", items: [{ songId: s1.id }, { songId: s2.id }, { songId: s3.id }] });

  let openedEvents = 0;
  st.on("song-open", () => { openedEvents++; });
  st.open(s2.id);
  const beforeOpen = openedEvents;

  // Trash s2 (active song, middle of setlist at index 1)
  const trashed = st.trashSongs([s2.id]);
  assert.equal(trashed.length, 1);
  assert.equal(trashed[0].kind, "song");
  assert.equal(trashed[0].id, s2.id);
  assert.deepEqual(trashed[0].setlistRefs, [{ setlistId: sl.id, index: 1 }]);
  assert.ok(!st.song(s2.id), "trashed song removed from active songs");
  assert.ok(!st.deletedIds.includes(s2.id), "soft-delete does NOT add to deletedIds");
  assert.deepEqual(st.setlists.find((x) => x.id === sl.id).items.map((i) => i.songId), [s1.id, s3.id], "removed from setlists");
  assert.notEqual(st.activeId, s2.id, "activeId moved away from trashed song");
  assert.ok(openedEvents > beforeOpen, "song-open emitted when active song trashed");

  // Persist + reload preserves trash
  st.persist();
  const reloaded = new Store(storage).load();
  assert.equal(reloaded.trash.length, 1);
  assert.equal(reloaded.trash[0].id, s2.id);

  // Restore preserves original id, monotonic timestamp, and setlist position
  const trashedAtMs = Date.parse(reloaded.trash[0].trashedAt);
  const restored = reloaded.restoreFromTrash([s2.id]);
  assert.equal(restored.songs.length, 1);
  assert.equal(restored.songs[0].id, s2.id, "original song ID preserved");
  assert.ok(Date.parse(restored.songs[0].updatedAt) > trashedAtMs, "monotonic updatedAt after restore");
  assert.equal(reloaded.trash.length, 0);
  assert.deepEqual(
    reloaded.setlists.find((x) => x.id === sl.id).items.map((i) => i.songId),
    [s1.id, s2.id, s3.id],
    "setlist membership and index restored"
  );

  // Trash setlist while playing it, then restore it
  reloaded.playSetlist(sl.id, 0);
  assert.equal(reloaded.setlist.id, sl.id);
  const slEntry = reloaded.trashSetlist(sl.id);
  assert.equal(slEntry.kind, "setlist");
  assert.equal(slEntry.id, sl.id);
  assert.equal(reloaded.setlists.length, 0);
  assert.equal(reloaded.setlist.id, null, "active playing setlist cleared on trash");
  const restoredSl = reloaded.restoreFromTrash([sl.id]);
  assert.equal(restoredSl.setlists.length, 1);
  assert.equal(restoredSl.setlists[0].id, sl.id);

  // purgeFromTrash & emptyTrash
  reloaded.trashSongs([s1.id, s3.id]);
  assert.equal(reloaded.trash.length, 2);
  assert.equal(reloaded.purgeFromTrash([s1.id]), 1);
  assert.ok(reloaded.deletedIds.includes(s1.id));
  assert.equal(reloaded.trash.length, 1);
  assert.equal(reloaded.emptyTrash(), 1);
  assert.equal(reloaded.trash.length, 0);
  assert.ok(reloaded.deletedIds.includes(s3.id));

  // 30-day pruneExpiredTrash + load() auto-prune
  const oldTime = new Date(Date.now() - TRASH_TTL_MS - 60_000).toISOString();
  const freshTime = new Date(Date.now() - 1000).toISOString();
  const expSong = normalizeSong({ id: "song-exp-1", title: "Expired", body: "C" });
  const keepSong = normalizeSong({ id: "song-keep-1", title: "Fresh", body: "G" });
  storage.setItem(KEYS.trash, JSON.stringify([
    { kind: "song", id: expSong.id, trashedAt: oldTime, updatedAt: oldTime, item: expSong },
    { kind: "song", id: keepSong.id, trashedAt: freshTime, updatedAt: freshTime, item: keepSong }
  ]));
  const stPruned = new Store(storage).load();
  assert.equal(stPruned.trash.length, 1);
  assert.equal(stPruned.trash[0].id, keepSong.id);
  assert.ok(stPruned.deletedIds.includes(expSong.id), "expired trash moved to deletedIds on load");
  assert.equal(normalizeTrashEntry({ kind: "bad", id: "x" }), null);
});

test("mergeLibraries with trash and backward-compatible libraryFingerprint", async () => {
  const { TRASH_TTL_MS, normalizeTrashEntry } = await import("../js/core/store.js");
  const nowMs = Date.parse("2026-11-20T12:00:00.000Z");
  const tOld = "2026-11-10T00:00:00.000Z";
  const tMid = "2026-11-15T00:00:00.000Z";
  const tNew = "2026-11-18T00:00:00.000Z";

  const sNewerTrash = normalizeSong({ id: "song-1", title: "One", body: "G", updatedAt: tOld });
  const sNewerActive = normalizeSong({ id: "song-2", title: "Two", body: "C", updatedAt: tNew });
  const sPermDeleted = normalizeSong({ id: "song-3", title: "Three", body: "D", updatedAt: tNew });
  const sExpired = normalizeSong({ id: "song-4", title: "Four", body: "E", updatedAt: tOld });
  const expiredAt = new Date(nowMs - TRASH_TTL_MS - 5000).toISOString();

  const merged = mergeLibraries(
    {
      songs: [sNewerActive, sPermDeleted],
      trash: [
        normalizeTrashEntry({ kind: "song", id: "song-1", trashedAt: tNew, updatedAt: tNew, item: sNewerTrash }),
        normalizeTrashEntry({ kind: "song", id: "song-3", trashedAt: tMid, updatedAt: tMid, item: sPermDeleted })
      ],
      deletedIds: []
    },
    {
      songs: [sNewerTrash],
      trash: [
        normalizeTrashEntry({ kind: "song", id: "song-2", trashedAt: tOld, updatedAt: tOld, item: sNewerActive }),
        normalizeTrashEntry({ kind: "song", id: "song-4", trashedAt: expiredAt, updatedAt: expiredAt, item: sExpired })
      ],
      deletedIds: ["song-3"]
    },
    nowMs
  );

  // song-1: trashed (tNew) beats active (tOld)
  assert.ok(!merged.songs.some((s) => s.id === "song-1"));
  assert.ok(merged.trash.some((e) => e.id === "song-1"));
  // song-2: active (tNew) beats trashed (tOld) (e.g. trashed -> restored -> sync)
  assert.ok(merged.songs.some((s) => s.id === "song-2"));
  assert.ok(!merged.trash.some((e) => e.id === "song-2"));
  // song-3: deletedIds beats both active and trashed
  assert.ok(!merged.songs.some((s) => s.id === "song-3"));
  assert.ok(!merged.trash.some((e) => e.id === "song-3"));
  assert.ok(merged.deletedIds.includes("song-3"));
  // song-4: expired trash auto-purged to deletedIds
  assert.ok(!merged.trash.some((e) => e.id === "song-4"));
  assert.ok(merged.deletedIds.includes("song-4"));

  // Trashed -> restored -> sync end-to-end with Store
  const st = freshStore();
  const s = st.createSong({ title: "Round", body: "G C" });
  st.trashSongs([s.id]);
  const remoteSnapshotWithTrash = JSON.parse(JSON.stringify(st.snapshot()));
  st.restoreFromTrash([s.id]);
  st.mergeIn(remoteSnapshotWithTrash);
  assert.equal(st.songs.length, 1, "restored song stays active when syncing against older remote trash");
  assert.equal(st.trash.length, 0);

  // libraryFingerprint backward compat: absent vs [] identical, non-empty differs
  const baseSnap = { songs: [{ id: "a", title: "A", body: "G", updatedAt: tOld }], setlists: [], deletedIds: [] };
  assert.equal(libraryFingerprint(baseSnap), libraryFingerprint({ ...baseSnap, trash: [] }));
  assert.notEqual(
    libraryFingerprint(baseSnap),
    libraryFingerprint({ ...baseSnap, trash: [{ kind: "song", id: "t1", trashedAt: tNew, updatedAt: tNew, item: sNewerTrash }] })
  );
});

test("mcp-tools.js: public music tools, share round-trip, and library CRUD + Trash safety", async () => {
  const MT = await import("../js/core/mcp-tools.js");
  assert.equal(MT.PUBLIC_TOOL_DEFS.length, 7);
  assert.equal(MT.ALL_TOOL_DEFS.length, 18);
  for (const def of MT.ALL_TOOL_DEFS) {
    assert.ok(def.annotations && typeof def.annotations.readOnlyHint === "boolean" && typeof def.annotations.destructiveHint === "boolean", `${def.name} has annotations`);
  }

  // format_chord_chart public tool
  const fmtTool = await MT.executePublicTool("format_chord_chart", {
    rawChart: "Verse 1:\nG  D/F#m\n\nAmazing grace"
  });
  assert.ok(fmtTool.body.includes("## Verse 1") && fmtTool.body.includes("D/F#") && !fmtTool.body.includes("D/F#m"));

  // lookup_chord
  const chord = await MT.executePublicTool("lookup_chord", { chord: "D/F#", instrument: "all" });
  assert.equal(chord.name, "D/F#");
  assert.equal(chord.bassNote, "F#");
  assert.deepEqual(chord.notes, ["D", "F#", "A"]);
  assert.ok(chord.guitar.length > 0 && chord.ukulele.length > 0 && chord.bass.length > 0 && chord.piano);

  // transpose_chart (steps, fromKey->toKey, chords-only, nashville, roman, lyrics)
  const trKeys = await MT.executePublicTool("transpose_chart", { body: "G  C  Em   D\nSing", fromKey: "G", toKey: "A" });
  assert.ok(trKeys.text.startsWith("A  D  F#m  E"));
  const trChordsOnly = await MT.executePublicTool("transpose_chart", { body: "## Verse\nG   D/F#\nAmazing grace", fromKey: "G", viewMode: "chords-only" });
  assert.ok(trChordsOnly.text.includes("D/F#") && !trChordsOnly.text.includes("Amazing grace"));
  const trNash = await MT.executePublicTool("transpose_chart", { body: "[G]Sing [C]praise [D]now", fromKey: "G", viewMode: "nashville" });
  assert.ok(trNash.text.includes("1") && trNash.text.includes("4") && trNash.text.includes("5"));
  const trRoman = await MT.executePublicTool("transpose_chart", { body: "G C Em D\nWords", fromKey: "G", viewMode: "roman" });
  assert.ok(trRoman.text.includes("I") && trRoman.text.includes("vi"));
  const trLyrics = await MT.executePublicTool("transpose_chart", { body: "[G]Amazing [C]grace", fromKey: "G", viewMode: "lyrics" });
  assert.equal(trLyrics.text, "Amazing grace");

  // get_key_info
  const ki = await MT.executePublicTool("get_key_info", { key: "G:major" });
  assert.equal(ki.signature, 1);
  assert.equal(ki.relative.short, "Em");
  assert.ok(Array.isArray(ki.diatonic) && ki.diatonic.length === 7);
  assert.ok(ki.families.slash.some((c) => c.name === "D/F#"));

  // analyze_chord_chart
  const analyzed = await MT.executePublicTool("analyze_chord_chart", {
    rawChart: "Title: Grace\n[Verse 1]\nG   C   D\nAmazing grace",
    sourceUrl: "https://example.com/grace"
  });
  assert.equal(analyzed.title, "Grace");
  assert.ok(analyzed.links.some((l) => l.url === "https://example.com/grace"));

  // build_sonata_link round-trip via decodeShare (song + setlist)
  const songLink = await MT.executePublicTool("build_sonata_link", {
    title: "Shared Link Song",
    body: "G C D",
    key: "G:major",
    capo: 2,
    bpm: 80
  });
  const decSong = await decodeShare(new URL(songLink.url).searchParams.get("s"));
  assert.equal(decSong.t, "Shared Link Song");
  assert.equal(decSong.c, 2);
  assert.equal(decSong.bpm, 80);

  const setLink = await MT.executePublicTool("build_sonata_link", {
    title: "Sunday Lineup",
    songs: [{ title: "One", body: "G C" }, { title: "Two", body: "D A" }]
  });
  const decSet = await decodeShare(new URL(setLink.url).searchParams.get("s"));
  assert.equal(decSet.type, "set");
  assert.equal(decSet.s.length, 2);

  // executeLibraryTool
  const st = freshStore();
  let mutatedCount = 0;
  const ctx = {
    store: st,
    origin: "https://sonata.jethrofrane.xyz",
    arranger: "Tester",
    onMutate: () => { mutatedCount++; },
    fetchUrl: async (u) => ({
      status: 200,
      source: u,
      title: "Fetched Song",
      artist: "Fetched Artist",
      text: "Capo 2\n[Verse 1]\nG  C  D\nLine one\nEm  C  G\nLine two"
    })
  };

  // create_song
  const c1 = await MT.executeLibraryTool("create_song", {
    rawChart: "Title: Created Song\nArtist: Author\n[Chorus]\nC  F  G\nPraise Him",
    genre: "Worship",
    isFavorite: true
  }, ctx);
  assert.equal(c1.song.title, "Created Song");
  assert.equal(c1.song.genre, "Worship");
  assert.ok(c1.shareUrl.includes("?s=") && c1.sonataUrl.includes("/song/"));

  // import_song_from_url + duplicate guard
  const imp1 = await MT.executeLibraryTool("import_song_from_url", { url: "https://site.com/fetched" }, ctx);
  assert.equal(imp1.song.title, "Fetched Song");
  assert.equal(imp1.song.capo, 2);
  const impDup = await MT.executeLibraryTool("import_song_from_url", { url: "https://site.com/fetched" }, ctx);
  assert.equal(impDup.duplicate, true);
  assert.equal(impDup.existingSong.id, imp1.song.id);
  const impForce = await MT.executeLibraryTool("import_song_from_url", { url: "https://site.com/fetched", allowDuplicate: true }, ctx);
  assert.notEqual(impForce.song.id, imp1.song.id);

  // update_song with transposeBy (transposes body & existing explicit manualKey; explicit key overrides)
  const cKeyed = await MT.executeLibraryTool("create_song", {
    title: "Keyed Song",
    body: "C  F  G\nPraise Him",
    key: "C:major"
  }, ctx);
  const upd = await MT.executeLibraryTool("update_song", {
    id: cKeyed.song.id,
    transposeBy: 2
  }, ctx);
  assert.equal(upd.song.manualKey, "D:major");
  assert.ok(upd.song.body.includes("D  G  A"), "chords permanently transposed");
  const updOverride = await MT.executeLibraryTool("update_song", {
    id: c1.song.id,
    key: "D:major",
    transposeBy: 2
  }, ctx);
  assert.equal(updOverride.song.manualKey, "D:major");
  assert.ok(updOverride.song.body.includes("D  G  A"), "explicit key override kept with transposeBy");

  // manage_setlists (create, update, add_songs dedupe, list, trash)
  const slCreate = await MT.executeLibraryTool("manage_setlists", {
    action: "create",
    title: "Youth Night",
    songIds: [c1.song.id, c1.song.id, imp1.song.id]
  }, ctx);
  assert.equal(slCreate.setlist.items.length, 2, "dedupes songIds on create");
  const slAdd = await MT.executeLibraryTool("manage_setlists", {
    action: "add_songs",
    id: slCreate.setlist.id,
    songIds: [imp1.song.id, impForce.song.id]
  }, ctx);
  assert.equal(slAdd.addedCount, 1);
  assert.equal(slAdd.setlist.items.length, 3);
  const slList = await MT.executeLibraryTool("manage_setlists", { action: "list" }, ctx);
  assert.equal(slList.total, 1);

  // trash_song, list_trash, restore_from_trash
  const tr = await MT.executeLibraryTool("trash_song", { ids: [c1.song.id] }, ctx);
  assert.equal(tr.trashedCount, 1);
  const lt = await MT.executeLibraryTool("list_trash", {}, ctx);
  assert.equal(lt.count, 1);
  assert.equal(lt.items[0].id, c1.song.id);
  assert.ok(Date.parse(lt.items[0].expiresAt) > Date.parse(lt.items[0].trashedAt));

  // empty_trash safe guard when confirm omitted
  const preview = await MT.executeLibraryTool("empty_trash", {}, ctx);
  assert.equal(preview.requiresConfirmation, true);
  assert.equal(preview.count, 1);
  assert.equal(st.trash.length, 1, "trash untouched without confirm: true");

  // restore_from_trash restores song & setlist position
  const rest = await MT.executeLibraryTool("restore_from_trash", { ids: [c1.song.id] }, ctx);
  assert.equal(rest.restoredSongs, 1);
  assert.ok(st.song(c1.song.id));

  // empty_trash with confirm: true purges permanently
  await MT.executeLibraryTool("trash_song", { ids: [c1.song.id] }, ctx);
  await MT.executeLibraryTool("manage_setlists", { action: "trash", id: slCreate.setlist.id }, ctx);
  assert.equal(st.trash.length, 2);
  const emptied = await MT.executeLibraryTool("empty_trash", { confirm: true }, ctx);
  assert.equal(emptied.confirmed, true);
  assert.equal(emptied.purgedCount, 2);
  assert.equal(st.trash.length, 0);
  assert.ok(mutatedCount >= 6);
});

test("v7: router parsePath/buildPath for /tools and /tools/key-finder, and enhanced findKeysFromChords candidates", async () => {
  const R = await import("../js/router.js");
  const { extractChart } = await import("../js/core/import.js");
  assert.deepEqual(R.parsePath("/tools"), { view: "tools", slug: "", sub: "", stage: false, raw: "" });
  assert.deepEqual(R.parsePath("/tools/key-finder"), { view: "theory", slug: "", sub: "key-finder", stage: false, raw: "" });
  assert.equal(R.buildPath({ view: "tools" }), "/tools");
  assert.equal(R.buildPath({ view: "theory", sub: "key-finder" }), "/tools/key-finder");
  assert.equal(R.buildPath({ view: "theory" }), "/theory");

  const kf = M.findKeysFromChords("Am F C G");
  assert.ok(kf);
  assert.deepEqual(kf.chords, ["Am", "F", "C", "G"]);
  assert.equal(kf.candidates.length, 4);
  const candNames = kf.candidates.map((c) => c.key.name);
  assert.ok(candNames.includes("C major") && candNames.includes("A minor"));
  for (const c of kf.candidates) {
    assert.equal(c.total, 4);
    assert.ok(c.matched >= 2 && c.matched <= 4);
    assert.equal(c.progression.length, 4);
  }

  // Multi-platform chord extraction: Ultimate-Guitar js-store, WorshipTogether chord-pro-line, Guitaretab js-tab-row, Chordie h1 fallback
  const ugHtml = `<html><head><title>AMAZING GRACE CHORDS by John Newton @ Ultimate-Guitar.Com</title></head><body><div class="js-store" data-content="{&quot;store&quot;:{&quot;page&quot;:{&quot;data&quot;:{&quot;tab&quot;:{&quot;song_name&quot;:&quot;Amazing Grace&quot;,&quot;artist_name&quot;:&quot;John Newton&quot;,&quot;tonality_name&quot;:&quot;G&quot;},&quot;tab_view&quot;:{&quot;meta&quot;:{&quot;capo&quot;:2},&quot;wiki_tab&quot;:{&quot;content&quot;:&quot;[Verse 1]\\n[tab][ch]G[/ch]       [ch]C[/ch]       [ch]G[/ch]\\nAmazing grace how sweet\\n[ch]Em[/ch]      [ch]D[/ch]       [ch]G[/ch]\\nThat saved a wretch[/tab]&quot;}}}}}}"></div></body></html>`;
  const ugChart = extractChart(ugHtml);
  assert.ok(ugChart);
  assert.equal(ugChart.title, "Amazing Grace");
  assert.equal(ugChart.artist, "John Newton");
  assert.ok(ugChart.text.includes("Capo 2") && ugChart.text.includes("Amazing grace"));

  const wtHtml = `<html><head><title>Way Maker - Sinach - Cifra Club</title></head><body><div class="chord-pro-line"><div class="chord-pro-segment"><div class="chord-pro-note">F</div><div class="chord-pro-lyric">You are here, </div></div><div class="chord-pro-segment"><div class="chord-pro-note">C</div><div class="chord-pro-lyric">moving in our midst</div></div></div><div class="chord-pro-line"><div class="chord-pro-segment"><div class="chord-pro-note">G</div><div class="chord-pro-lyric">I worship </div></div><div class="chord-pro-segment"><div class="chord-pro-note">Am</div><div class="chord-pro-lyric">You</div></div></div></body></html>`;
  const wtChart = extractChart(wtHtml);
  assert.ok(wtChart);
  assert.equal(wtChart.title, "Way Maker");
  assert.equal(wtChart.artist, "Sinach");
  assert.ok(wtChart.text.includes("F") && wtChart.text.includes("You are here"));
});

test("chords-only mode & stripLyricsToChordsOnly for chord-site imports and inline charts", () => {
  const key = M.parseKey("G");
  const mixed = "# Amazing Grace\n## Verse 1\nG                 D\nShould old acquaintance be forgot\n    G              C\nAnd never brought to mind\n\n[Chorus]\n> Full band\nFor [G]auld lang [D]syne, my dear\nFor [Em]auld [C]lang [G]syne\n\nOutro:\nG///  D///  G";
  const lines = buildLines(mixed, { key, mode: "chords-only", title: "Amazing Grace" });
  const text = linesToText(lines);
  assert.ok(text.includes("[Verse 1]") && text.includes("[Chorus]") && text.includes("[Outro]"), "keeps section headers from ##, [Chorus], and Outro:");
  assert.ok(text.includes("G  D") && text.includes("G  C") && text.includes("Em  C  G"), "keeps chords in compact spacing");
  assert.ok(text.includes("(Full band)"), "keeps performance notes");
  assert.ok(!/acquaintance|never brought|auld lang/i.test(text), "removes all lyrics");

  // Transposing in chords-only mode transforms chords properly
  const transposed = linesToText(buildLines(mixed, { key, mode: "chords-only", transpose: 2 }));
  assert.ok(transposed.includes("A  E") && transposed.includes("F#m  D  A"), "transposes chords-only chart +2");

  // stripLyricsToChordsOnly works on charts analyzed from chord-site links
  const analyzed = analyzeRawChart("https://chords.example.com/song\nTitle: Way Maker\n[Verse 1]\nF                 C\nYou are here, moving in our midst\nG                 Am\nI worship You, I worship You");
  assert.ok(analyzed);
  const stripped = stripLyricsToChordsOnly(analyzed.body, { key: M.parseKey(analyzed.keyName) || M.parseKey("C") });
  assert.equal(stripped, "## Verse 1\nF  C\nG  Am");

  // Lyric lines ending in ":" are stripped as lyrics while true musical headers stay preserved
  const colonEdge = "Verse 1 (Softly):\nG\nAnd He said:\nC\nBreak my heart again\n\n[Guitar Solo]\nAm  F  C  G\n\nBridge 2x:\nD  Em  C  G";
  const edgeOut = stripLyricsToChordsOnly(colonEdge, { key });
  assert.ok(edgeOut.includes("## Verse 1 (Softly)") && edgeOut.includes("## Guitar Solo") && edgeOut.includes("## Bridge 2x"), "keeps musical sections including (descriptor), [Guitar Solo], Bridge 2x");
  assert.ok(!/And He said|Break my heart/i.test(edgeOut), "strips lyric lines even when ending in colon or starting with a word like Break");
  assert.equal(inlineSectionLabel("And He said:"), "");
  assert.equal(inlineSectionLabel("[Guitar Solo]"), "Guitar Solo");
  assert.equal(inlineSectionLabel("Verse 1:"), "Verse 1");
});

test("v7.2: chord detection (Bm///-, D/F#m, G-D, cues), key detection, concert+capo import & mobile share link extraction", async () => {
  const { loneLink, stripAsciiTabLines } = await import("../js/core/import.js");

  // 1. Screenshot 1: Bm///- glued hyphen + Key of D starting on G (IV)
  const s1 = "INTRO\nG - D\nVERSE\nG/// - D/F#/// - G/// - D///\nPRE-CHORUS\nG/// //// - D/F#/// ////\nG/// //// - Bm///- A///\nCHORUS\nD/// - G/// - Bm///\nEm/// - A///\nBRIDGE\nG/// //// - D/F#/// ////\nG/// //// - Bm///- A///";
  assert.ok(M.isChordLine("G/// //// - Bm///- A///"), "detects Bm///- as a chord line");
  assert.equal(M.detectKey(s1).name, "D major", "Screenshot 1 progression detects D major (not G)");
  assert.ok(M.transposeText("G/// //// - Bm///- A///", 2, M.parseKey("D")).includes("C#m///- B///"), "transposes glued Bm///- preserving hyphen");

  // 2. Screenshots 2 & 3: Holy Spirit (D/F#m bass suffix + Key D even with wrong scraped Key: F#)
  const s2 = "Key: F#\n[Chorus]\n              D\nIt's Your presence that makes the\n     Bm\nDifference\n       G\nAs we sing for Your glory\n     Em       A\nHoly Spirit surround us\n         D\nWith Your presence that makes the\n     Bm\nDifference\n       G     F#m            Em\nHoly Spirit fill us with Your fire of\n E/G#\nrevival\n      G             D/F#m\nWe believe, we receive\nEm       A         G    A\nHoly Spirit dwell in us\n  Bm      D/F#m       G  A  D\nDwell in us, Dwell in us";
  assert.ok(M.parseChord("D/F#m"), "parses slash chord with quality on bass note");
  assert.equal(M.parseChord("D/F#m").bass, "F#");
  assert.ok(M.isChordLine("Bm      D/F#m       G  A  D"), "detects chord line containing D/F#m");
  const holyAnalyzed = analyzeRawChart(s2);
  assert.equal(holyAnalyzed.keyName, "D major", "discards wrong scraped Key: F# and detects D major");
  assert.equal(holyAnalyzed.manualKey, "auto");

  // 3. Screenshot 4: Here Again (Key: D + Capo 2 with C-shape written chords & |1---2---3---4---| beat grid)
  const s4 = stripAsciiTabLines("Key: D\nCapo 2\nG   Am   F\n|1---2---3---4---|\n[Verse 1]\nG         Am           F\nCan't go back, to the beginning\n[Chorus]\nC    G");
  assert.ok(!s4.includes("1---2---3---4"), "strips beat-count grid line |1---2---3---4---|");
  const hereAnalyzed = analyzeRawChart(s4);
  assert.equal(hereAnalyzed.keyName, "D major", "keeps concert key D major");
  assert.equal(hereAnalyzed.capo, 2);
  // Because Sonata subtracts capo from written body chords, body is lifted to concert D so Capo 2 renders C shapes (G Am F) cleanly
  const renderedCapo = linesToText(buildLines(hereAnalyzed.body, { key: M.parseKey("D"), capo: hereAnalyzed.capo }));
  assert.ok(renderedCapo.includes("G   Am   F") && renderedCapo.includes("C    G"), "Capo 2 renders original C-shape fingerings without double-transposing");

  // 4. Screenshots 5 & 6: Agnus Dei (wrong Key: Bm metadata vs G Gsus4 C D Em chart)
  const agnus = analyzeRawChart("Key: Bm\n[Verse]\nG Gsus4 G C G G Gsus4 G C D Em\nHallelujah\nD C G\nFor the Lord God Almighty reigns\n[Chorus]\nC D G D G C G Em D\nHoly Holy");
  assert.equal(agnus.keyName, "G major", "Agnus Dei detects G major and ignores wrong Key: Bm metadata");

  // 5. Hyphen-joined chords, inline cues, section prefixes, parentheses qualities
  assert.ok(M.isChordLine("Verse 1: G-D Bm///- A/// (hold)"));
  assert.ok(M.parseChord("G(add9)") && M.parseChord("Gsus") && M.parseChord("D2") && M.parseChord("D4"));

  // 6. Mobile Share snippets wrapping one chord-site URL
  assert.equal(loneLink("Here Again Chords by Elevation Worship\nhttps://tabs.ultimate-guitar.com/tab/elevation-worship/here-again-chords-2441717"), "https://tabs.ultimate-guitar.com/tab/elevation-worship/here-again-chords-2441717");
  assert.equal(loneLink("https://tabs.ultimate-guitar.com/tab/example\nTitle: Way Maker\nF  C  G  Am\nWay maker"), "");
});

test("v7.3: autoFormatChart, expanded import extraction, and mood compatibility", async () => {
  const { extractChart, stripAsciiTabLines } = await import("../js/core/import.js");

  // 1. autoFormatChart: extracts metadata, normalizes section headers, strips legends, repairs typos, collapses gaps, wraps cleanly, idempotent
  const messy = [
    "Title: Living Hope",
    "Artist: Phil Wickham",
    "Key: Eb",
    "Capo 1",
    "BPM: 72",
    "Standard tuning E A D G B E",
    "D: xx0232",
    "Verse 1:",
    "D                 D/F#m",
    "",
    "How great the chasm that lay between us and You are the one who stepped right down to save me now",
    "[Chorus]",
    "D        G          A       Bm",
    "Hallelujah praise the One who set me free",
    "(Bridge)",
    "G///  -  D///  -  A///  -  Bm///"
  ].join("\n");

  const fmt = autoFormatChart(messy, { maxCols: 54 });
  assert.equal(fmt.title, "Living Hope");
  assert.equal(fmt.artist, "Phil Wickham");
  assert.equal(fmt.capo, 1);
  assert.equal(fmt.bpm, 72);
  assert.ok(!fmt.body.includes("xx0232") && !fmt.body.includes("Standard tuning"), "strips voicing legend & tuning line");
  assert.ok(fmt.body.includes("## Verse 1") && fmt.body.includes("## Chorus") && fmt.body.includes("## Bridge"), "normalizes section markers to ## Section");
  assert.ok(!/D\/F#m/.test(fmt.body), "repairs slash-bass typo");
  assert.ok(!fmt.body.includes("D/F#\n\nHow great"), "collapses accidental blank gap between chord line and lyrics");
  const maxLineLen = Math.max(...fmt.body.split("\n").map((l) => l.length));
  assert.ok(maxLineLen <= 60, `wraps overly long chord/lyric lines cleanly (max len ${maxLineLen})`);

  // Idempotent on second run
  const fmt2 = autoFormatChart(fmt.body, { maxCols: 54 });
  assert.equal(fmt2.body, fmt.body, "autoFormatChart is idempotent on already-formatted charts");

  // 2. Expanded import.js: Next.js __NEXT_DATA__ ChordPro JSON + HTML table spacing + voicing stripping
  assert.ok(!stripAsciiTabLines("G: 320003\nD  G").includes("320003"), "stripAsciiTabLines strips chord voicing definitions");
  const nextHtml = `<html><head><title>Goodness of God | WorshipTogether</title></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { song: { title: "Goodness of God", artist: "Bethel Music", chordPro: "{title: Goodness of God}\n[Verse 1]\nG         C          G\nI love You Lord, oh Your mercy never fails me\nEm        D          C\nAll my days I've been held in Your hands" } } }
  })}</script></body></html>`;
  const nextChart = extractChart(nextHtml);
  assert.ok(nextChart && nextChart.title === "Goodness of God" && nextChart.artist === "Bethel Music" && nextChart.text.includes("I love You Lord"), "extracts chart & metadata from Next.js __NEXT_DATA__");

  const tableHtml = `<html><body><pre><table><tr><td>G</td><td>D/F#</td><td>Em7</td><td>C</td></tr><tr><td>Amazing</td><td>grace</td><td>how</td><td>sweet</td></tr><tr><td>G</td><td>D</td><td>G</td></tr><tr><td>that</td><td>saved</td><td>a wretch</td></tr></table></pre></body></html>`;
  const tableChart = extractChart(tableHtml);
  assert.ok(tableChart && /G\s+D\/F#\s+Em7\s+C/.test(tableChart.text), "preserves horizontal cell separation in HTML chord tables");

  // 3. mood backward compatibility in libraryFingerprint and packSong/unpackSong
  const baseLib = { songs: [{ id: "m1", title: "A", body: "G C", genre: "Worship", updatedAt: "2026-10-01T00:00:00.000Z" }], setlists: [], deletedIds: [], trash: [] };
  const emptyMoodLib = { ...baseLib, songs: [{ ...baseLib.songs[0], mood: "" }] };
  const setMoodLib = { ...baseLib, songs: [{ ...baseLib.songs[0], mood: "Joyful" }] };
  assert.equal(libraryFingerprint(baseLib), libraryFingerprint(emptyMoodLib), "omitted mood and empty mood share identical fingerprint");
  assert.notEqual(libraryFingerprint(baseLib), libraryFingerprint(setMoodLib), "non-empty mood participates in fingerprint");

  const packedMood = packSong({ title: "Shout", body: "G C D", genre: "Worship", mood: "Joyful" });
  assert.equal(packedMood.m, "Joyful");
  const unpackedMood = unpackSong(packedMood);
  assert.equal(unpackedMood.mood, "Joyful");
  const unpackedOld = unpackSong({ t: "Classic", b: "G C" });
  assert.equal(unpackedOld.mood, "");
});

test("v7.4.0 per-setlist key & capo overrides preserve base song and fingerprint compat", () => {
  const store = new Store(memoryStorage());
  const s1 = store.createSong({ title: "Grace", manualKey: "G:major", capo: 0, body: "G D Em C\nAmazing grace" });
  const s2 = store.createSong({ title: "Cornerstone", manualKey: "C:major", capo: 0, body: "C F G Am\nChrist alone" });

  // Backward-compatible legacy items vs slot overrides in normalizeSetlist
  const norm = normalizeSetlist({ id: "set_norm", title: "Sunday", items: [{ songId: s1.id }, { songId: s2.id, key: "D:major", capo: 2 }] });
  assert.equal(norm.items.length, 2);
  assert.equal("key" in norm.items[0], false);
  assert.equal(norm.items[1].key, "D:major");
  assert.equal(norm.items[1].capo, 2);

  const set = store.saveSetlist({ title: "Sunday Service", items: [{ songId: s1.id }, { songId: s2.id }] });
  const beforeFp = libraryFingerprint({ songs: store.songs, setlists: store.setlists, deletedIds: store.deletedIds, trash: store.trash });
  store.playSetlist(set.id, 0);
  const entry0 = store.activeSetlistEntry();
  assert.ok(entry0 && entry0.itemIndex === 0 && entry0.song.id === s1.id);

  // Override slot 0 without touching the base song
  store.updateSetlistItem(set.id, 0, { key: "A:major", capo: 2 });
  const freshBase = store.song(s1.id);
  assert.equal(freshBase.manualKey, "G:major");
  assert.equal(freshBase.transpose, 0);
  assert.equal(freshBase.capo, 0);
  const slotAfter = store.setlistSlots(set)[0];
  assert.equal(slotAfter.item.key, "A:major");
  assert.equal(slotAfter.item.capo, 2);

  const afterFp = libraryFingerprint({ songs: store.songs, setlists: store.setlists, deletedIds: store.deletedIds, trash: store.trash });
  assert.notEqual(afterFp, beforeFp, "slot key/capo override changes libraryFingerprint");

  // Trashing & restoring the song keeps setlist slot overrides via SetlistRef
  store.trashSongs([s1.id]);
  assert.equal(store.setlistSlots(set).length, 1);
  store.restoreFromTrash([s1.id]);
  const restoredSlot = store.setlistSlots(set)[0];
  assert.equal(restoredSlot.item.key, "A:major");
  assert.equal(restoredSlot.item.capo, 2);

  // Clearing override removes keys cleanly and restores fingerprint
  store.updateSetlistItem(set.id, 0, { key: null, capo: null });
  const clearedItem = store.setlists.find((x) => x.id === set.id).items[0];
  assert.equal("key" in clearedItem, false);
  assert.equal("capo" in clearedItem, false);
});

test("v7.4.0 ChordPro (.cho) export formatting and re-import round-trip", () => {
  const body = "## Verse 1\nG         D/F#\nAmazing grace how sweet\n\n## Chorus\nEm7   C   D///\n\nG          D\nAmen";
  const lines = buildLines(body, { mode: "chords", key: M.parseKey("G:major"), transpose: 0, capo: 0, spelling: "auto" });
  const cho = docChordPro({
    title: "Amazing Grace",
    artist: "John Newton",
    creator: "Jethro Frane",
    key: "G",
    capo: 2,
    bpm: 84,
    meta: "Key G · Capo 2",
    lines
  });
  assert.ok(cho.includes("{title: Amazing Grace}"));
  assert.ok(cho.includes("{artist: John Newton}"));
  assert.ok(cho.includes("{composer: Jethro Frane}"));
  assert.ok(cho.includes("{key: G}"));
  assert.ok(cho.includes("{capo: 2}"));
  assert.ok(cho.includes("{tempo: 84}"));
  assert.ok(cho.includes("{comment: Verse 1}"));
  assert.ok(cho.includes("[G]Amazing gr[D/F#]ace how sweet"));
  assert.ok(cho.includes("[Em7]  [C]  [D]///"), "preserves trailing rhythm slashes outside ChordPro brackets");
  assert.ok(cho.includes("[G]Amen [D]"), "appends trailing chords past end of lyric line");

  // Also verifies pretty Unicode accidentals (B♭, F♯m7) normalize cleanly to ASCII ChordPro [Bb] / [F#m7]
  const sharpFlatLines = buildLines("Bb   F#m7\nHallelujah", { mode: "chords", key: M.parseKey("Bb:major"), transpose: 0, capo: 0, spelling: "auto" });
  const sharpFlatCho = docChordPro({ title: "Grace", key: "B♭", meta: "Key B♭", lines: sharpFlatLines });
  assert.ok(sharpFlatCho.includes("{key: Bb}") && sharpFlatCho.includes("[Bb]") && sharpFlatCho.includes("[F#m7]"), "normalizes Unicode accidentals in ChordPro directives and chords");

  const reimported = analyzeRawChart(cho);
  assert.ok(reimported);
  assert.equal(reimported.title, "Amazing Grace");
  assert.equal(reimported.artist, "John Newton");
  assert.equal(reimported.manualKey, "G:major");
  assert.equal(reimported.capo, 2);
  assert.equal(reimported.bpm, 84);
  assert.deepEqual(reimported.chords.slice(0, 5), ["G", "D/F#", "Em7", "C", "D"]);
});

test("v7.4.0 Filipino i18n-fil.js covers all HTML and JS UI translation keys", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const files = [path.join(root, "index.html")];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith(".js") && !p.endsWith("i18n-fil.js") && !p.endsWith("i18n.js")) files.push(p);
    }
  };
  walk(path.join(root, "js"));

  /** @type {Map<string, string>} */
  const used = new Map();
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    const isHtml = file.endsWith(".html");
    if (isHtml || src.includes("i18n.js")) {
      for (const m of src.matchAll(/(?:^|[^.\w$])t\(\s*["']([a-zA-Z0-9_]+)["']\s*(?:,\s*(["'`])((?:\\.|(?!\2)[\s\S])*)\2|\))/g)) {
        if (!used.has(m[1])) used.set(m[1], m[3] || "");
      }
    }
    for (const m of src.matchAll(/data-i18n="([a-zA-Z0-9_]+)"/g)) {
      if (!used.has(m[1])) used.set(m[1], "");
    }
    for (const m of src.matchAll(/data-i18n-attr="([^"]+)"/g)) {
      for (const pair of m[1].split(",")) {
        const key = pair.split(":")[1]?.trim();
        if (key && !used.has(key)) used.set(key, "");
      }
    }
  }
  const missing = [...used.keys()].filter((k) => typeof FIL[k] !== "string" || !FIL[k].trim());
  assert.deepEqual(missing, [], `missing Filipino translations: ${missing.join(", ")}`);
  for (const [k, en] of used.entries()) {
    if (!en) continue;
    const vars = [...en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    for (const v of vars) {
      assert.ok(FIL[k].includes(`{${v}}`), `FIL.${k} must keep placeholder {${v}}`);
    }
  }
});

test("compact setlist cheat sheet groups multi-version songs and collapses repeats", async () => {
  const { buildCheatSheet, cheatSheetToText, normalizeBaseTitle } = await import("../js/core/cheatsheet.js");
  const { buildLines } = await import("../js/core/chart.js");
  const { parseKey } = await import("../js/core/music.js");
  const keyG = parseKey("G:major");
  assert.equal(normalizeBaseTitle("O Come Let Us Adore Him (Amanda Cook / Bethel)"), "o come let us adore him");
  assert.equal(normalizeBaseTitle("O Come Let Us Adore Him - Hillsong"), "o come let us adore him");
  const sheet = buildCheatSheet("Line Up Dec 27, 2026 JOYFUL - Imat", [
    {
      title: "Salamat sa Nagdaang Taon",
      artist: "Rommel & Susan Guevara",
      key: "G",
      lines: buildLines("## Intro\nG C\nG C\n\n## Verse\n[G]Lord I [C]thank you [G]for this [D]year", { mode: "chords", key: keyG, capo: 0, transpose: 0 })
    },
    {
      title: "O Come Let Us Adore Him (Amanda Cook / Bethel)",
      artist: "Amanda Cook / Bethel",
      key: "G",
      lines: buildLines("## Verse 1\nG\nG D", { mode: "chords-only", key: keyG, capo: 0, transpose: 0 })
    },
    {
      title: "O Come Let Us Adore Him (Hillsong)",
      artist: "Hillsong",
      key: "G",
      lines: buildLines("## Intro\nG C2/G G\nG C2/G G\n> Order: Refrain > Chorus (x2)", { mode: "chords-only", key: keyG, capo: 0, transpose: 0 })
    }
  ]);
  assert.equal(sheet.variantGroups.length, 1);
  assert.equal(sheet.variantGroups[0].baseTitle, "o come let us adore him");
  assert.equal(sheet.variantGroups[0].count, 2);
  assert.equal(sheet.songs[0].rows[0].chords, "G C (x2)");
  assert.equal(sheet.songs[0].rows[1].chords, "G C G D");
  assert.equal(sheet.songs[1].isVariant, true);
  assert.equal(sheet.songs[2].isVariant, true);
  assert.equal(sheet.songs[2].orderNote, "Refrain > Chorus (x2)");
  assert.ok(sheet.subtitle.includes("All songs in Key of G"));
  const txt = cheatSheetToText(sheet);
  assert.ok(txt.includes("LINE UP DEC 27, 2026 JOYFUL - IMAT"));
  assert.ok(txt.includes("G C (x2)"));
  assert.ok(txt.includes("Multiple versions included"));
});

test("v7.5.0 setlist tags, favorites, song pinning, and MCP round-trip", async () => {
  const { Store, normalizeSetlist, normalizeSong, normalizeTags, libraryFingerprint, memoryStorage } = await import("../js/core/store.js");
  const { buildSetFile, parseSetFile } = await import("../js/core/share.js");
  const { executeLibraryTool } = await import("../js/core/mcp-tools.js");

  assert.deepEqual(normalizeTags([" Church ", "church", "Gig", "", "Worship"]), ["Church", "Gig", "Worship"]);
  const slNorm = normalizeSetlist({ id: "sl-1", name: "Sunday Service", songIds: ["a"], tags: ["Church", "church", "Worship"], isFavorite: true });
  assert.deepEqual(slNorm.tags, ["Church", "Worship"]);
  assert.equal(slNorm.isFavorite, true);

  const storage = memoryStorage();
  const store = new Store(storage).load();
  const s1 = store.createSong({ title: "Oceans", artist: "Hillsong", key: "D", body: "D A Bm G" });
  const baseFp = libraryFingerprint({
    songs: [normalizeSong({ ...s1, pinned: false })],
    setlists: [normalizeSetlist({ id: "sl-fp", title: "Test", items: [{ songId: s1.id }] })],
    deleted: {},
  });
  const legacyFp = libraryFingerprint({
    songs: [{ id: s1.id, title: s1.title, artist: s1.artist, key: s1.key, body: s1.body, updatedAt: s1.updatedAt }],
    setlists: [{ id: "sl-fp", title: "Test", items: [{ songId: s1.id }], updatedAt: new Date(0).toISOString() }],
    deleted: {},
  });
  assert.equal(
    libraryFingerprint({ songs: [normalizeSong(s1)], setlists: [], deleted: {} }),
    libraryFingerprint({ songs: [s1], setlists: [], deleted: {} }),
    "unpinned default matches legacy fingerprint"
  );
  assert.notEqual(
    libraryFingerprint({ songs: [{ ...s1, pinned: true }], setlists: [], deleted: {} }),
    libraryFingerprint({ songs: [s1], setlists: [], deleted: {} }),
    "pinning a song changes libraryFingerprint so sync propagates"
  );
  assert.ok(baseFp && legacyFp);

  store.update(s1, { pinned: true });
  assert.equal(store.song(s1.id).pinned, true);
  const savedSet = store.saveSetlist({ title: "Youth Night", items: [{ songId: s1.id }], tags: ["Church", "Youth", "church"], isFavorite: true });
  assert.deepEqual(savedSet.tags, ["Church", "Youth"]);
  assert.equal(savedSet.isFavorite, true);
  store.persist();

  const reloaded = new Store(storage).load();
  assert.equal(reloaded.song(s1.id).pinned, true, "pinned persists across Store reload");
  const reloadedSet = reloaded.setlists.find((x) => x.id === savedSet.id);
  assert.deepEqual(reloadedSet.tags, ["Church", "Youth"], "setlist tags persist");
  assert.equal(reloadedSet.isFavorite, true, "setlist isFavorite persists");

  const setJson = buildSetFile(savedSet, [s1]);
  const parsedSet = parseSetFile(setJson);
  assert.deepEqual(parsedSet.tg, ["Church", "Youth"], "setlist share file preserves tags");

  const createdMcp = await executeLibraryTool("manage_setlists", {
    action: "create",
    title: "Cafe Acoustic",
    songIds: [s1.id],
    tags: ["Gig", "Acoustic"],
    isFavorite: true,
  }, { store });
  assert.equal(createdMcp.setlist.isFavorite, true);
  assert.deepEqual(createdMcp.setlist.tags, ["Gig", "Acoustic"]);
});

test("v7.9.0 YouTube metadata, lyric section classifier, and clean timestamp-free Sonata formatting", async () => {
  const { parseYoutubeUrl, cleanYoutubeMeta, classifyLyricSections } = await import("../js/core/import.js");
  const { validateAudioHeader, formatChordsAsSonata } = await import("../js/core/audio-chords.js");
  const { analyzePcmToChords } = await import("../js/core/audio-chords-dsp.js");

  assert.deepEqual(parseYoutubeUrl("https://youtu.be/dQw4w9WgXcQ"), {
    videoId: "dQw4w9WgXcQ",
    canonicalUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  });
  assert.deepEqual(parseYoutubeUrl("https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=abc"), {
    videoId: "dQw4w9WgXcQ",
    canonicalUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  });
  assert.equal(parseYoutubeUrl("https://example.com/watch?v=dQw4w9WgXcQ"), null);

  assert.deepEqual(cleanYoutubeMeta("Hillsong Worship - What A Beautiful Name (Official Lyric Video)", "Hillsong Worship - Topic"), {
    title: "What A Beautiful Name",
    artist: "Hillsong Worship"
  });
  assert.deepEqual(cleanYoutubeMeta("Wala Kang Katulad - Musikatha (4K Remaster)", "Musikatha Official"), {
    title: "Wala Kang Katulad",
    artist: "Musikatha"
  });

  // Unlabeled lyrics -> accurate Verse / Pre-Chorus / Chorus / Bridge / Outro without timestamps
  const rawLyrics = [
    "[00:10.00] We're no strangers to love\nYou know the rules and so do I\nA full commitment's what I'm thinking of\nYou wouldn't get this from any other guy",
    "I just wanna tell you how I'm feeling\nGotta make you understand",
    "Never gonna give you up\nNever gonna let you down\nNever gonna run around and desert you\nNever gonna make you cry",
    "We've known each other for so long\nYour heart's been aching, but you're too shy to say it\nInside, we both know what's been going on\nWe know the game and we're gonna play it",
    "And if you ask me how I'm feeling\nDon't tell me you're too blind to see",
    "Never gonna give you up\nNever gonna let you down\nNever gonna run around and desert you\nNever gonna make you cry",
    "Never gonna give you up\nNever gonna let you down\nNever gonna run around and desert you\nNever gonna make you cry",
    "Something brand new in the middle\nTurning the whole song around\nRising higher than before\nHolding onto every sound",
    "Never gonna give you up\nNever gonna let you down\nNever gonna run around and desert you\nNever gonna make you cry",
    "(Ooh, give you up)"
  ].join("\n\n");
  const sectioned = classifyLyricSections(rawLyrics, "Never Gonna Give You Up");
  assert.ok(sectioned.includes("## Verse 1"), "detects Verse 1");
  assert.ok(sectioned.includes("## Pre-Chorus"), "detects Pre-Chorus");
  assert.ok(sectioned.includes("## Chorus"), "detects Chorus");
  assert.ok(sectioned.includes("## Verse 2"), "detects Verse 2");
  assert.ok(sectioned.includes("## Bridge"), "detects Bridge");
  assert.ok(sectioned.includes("## Outro"), "detects Outro");
  assert.ok(!/\[\d+:\d+/.test(sectioned) && !/\(\d+:\d+\)/.test(sectioned), "strips all timestamps from lyrics");

  // Magic-byte validation: accept ID3/WAV, reject HTML/EXE disguised as .mp3
  assert.equal(validateAudioHeader(new Uint8Array([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]), "song.mp3", "audio/mpeg").ok, true);
  assert.equal(validateAudioHeader(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0, 0, 0, 0, 0, 0]), "evil.mp3", "audio/mpeg").ok, false);

  // Synthesize 16 bars of G - D - Em - C in G major at 120 BPM (2s per 4/4 bar = 32s @ 11025 Hz)
  const sr = 11025;
  const beatSec = 0.5; // 120 BPM
  const barProg = [
    // G (G2 bass + G3 B3 D4)
    { bass: 43, notes: [55, 59, 62] },
    // D (D2 bass + D3 F#3 A3)
    { bass: 38, notes: [50, 54, 57] },
    // Em (E2 bass + E3 G3 B3)
    { bass: 40, notes: [52, 55, 59] },
    // C (C2 bass + C3 E3 G3)
    { bass: 36, notes: [48, 52, 55] }
  ];
  // 4 phrases x 4 bars = 16 bars (Intro quiet, Verse mid, Chorus loud, Outro quiet)
  const phraseGains = [0.45, 0.72, 1.0, 0.50];
  const totalBars = 16;
  const totalSamples = Math.round(totalBars * 4 * beatSec * sr);
  const pcm = new Float32Array(totalSamples);
  const midiFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

  for (let bar = 0; bar < totalBars; bar++) {
    const ch = barProg[bar % 4];
    const gain = phraseGains[Math.floor(bar / 4)];
    for (let beat = 0; beat < 4; beat++) {
      const startSample = Math.round((bar * 4 + beat) * beatSec * sr);
      const lenSamples = Math.round(beatSec * sr);
      for (let n = 0; n < lenSamples && startSample + n < totalSamples; n++) {
        const t = n / sr;
        const env = Math.min(1, n / (0.015 * sr)) * Math.exp(-2.2 * (t / beatSec));
        let sample = 0.45 * Math.sin(2 * Math.PI * midiFreq(ch.bass) * t);
        for (const m of ch.notes) {
          const f = midiFreq(m);
          sample += 0.24 * Math.sin(2 * Math.PI * f * t) + 0.06 * Math.sin(2 * Math.PI * 2 * f * t);
        }
        pcm[startSample + n] = gain * env * sample;
      }
    }
  }

  const dsp = analyzePcmToChords(pcm, sr);
  assert.equal(dsp.keyName, "G:major", "accurately detects G:major key");
  assert.ok(Math.abs(dsp.bpm - 120) <= 4, `accurately detects 120 BPM (got ${dsp.bpm})`);
  const chart = formatChordsAsSonata(dsp);
  assert.ok(chart.includes("G   D   Em   C"), `produces clean G   D   Em   C progression:\n${chart}`);
  assert.ok(chart.includes("## Intro") || chart.includes("## Verse 1"), "includes clean musical sections");
  assert.ok(!chart.includes("|"), "must not contain vertical bar pipes");
  assert.ok(!/\(\d+:\d+\)/.test(chart), "must not contain section timestamps");
  assert.ok(!chart.startsWith(">"), "must not inject noisy top note banner");
});

test("v7.9.0 extractSectionMarkers parses section timestamps from charts", async () => {
  const { extractSectionMarkers } = await import("../js/core/audio-chords.js");
  const markers = extractSectionMarkers(`
## Intro (0:00)
G///   D///

## Verse 1 [0:16]
G   D

## Chorus 1:05
C   G
`);
  assert.deepEqual(markers, [
    { label: "Intro", time: 0, clock: "0:00" },
    { label: "Verse 1", time: 16, clock: "0:16" },
    { label: "Chorus", time: 65, clock: "1:05" }
  ]);
});

test("v7.9.1 NNLS Chroma DSP full-band stress test (rich overtones, loud lead vocal melody, drums, no 7th hallucinations)", async () => {
  const { analyzePcmToChords } = await import("../js/core/audio-chords-dsp.js");
  const { formatChordsAsSonata } = await import("../js/core/audio-chords.js");
  const sr = 11025;
  const beatSec = 0.5; // 120 BPM
  const midiFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // Full-band C - G - Am - F with strong 2nd/3rd/5th harmonics, loud 440-784Hz vocal melody & snare/hi-hat bursts
  const prog = [
    { bass: 36, notes: [48, 52, 55], vocal: [69, 72, 74, 72] }, // C (vocal sings A4, C5, D5, C5)
    { bass: 43, notes: [47, 50, 55], vocal: [71, 74, 76, 74] }, // G (vocal sings B4, D5, E5, D5 — would trigger Em7 on naive chroma!)
    { bass: 45, notes: [48, 52, 57], vocal: [72, 76, 79, 76] }, // Am (vocal sings C5, E5, G5, E5)
    { bass: 41, notes: [48, 53, 57], vocal: [69, 72, 76, 72] }  // F (vocal sings A4, C5, E5, C5 — would trigger Fmaj7 on naive chroma!)
  ];
  const totalBars = 8;
  const totalSamples = Math.round(totalBars * 4 * beatSec * sr);
  const pcm = new Float32Array(totalSamples);
  let seed = 1337;
  const rand = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };

  for (let bar = 0; bar < totalBars; bar++) {
    const ch = prog[bar % 4];
    for (let beat = 0; beat < 4; beat++) {
      const startSample = Math.round((bar * 4 + beat) * beatSec * sr);
      const lenSamples = Math.round(beatSec * sr);
      const vf = midiFreq(ch.vocal[beat]);
      for (let n = 0; n < lenSamples && startSample + n < totalSamples; n++) {
        const t = n / sr;
        const env = Math.min(1, n / (0.015 * sr)) * Math.exp(-1.8 * (t / beatSec));
        let s = 0.42 * Math.sin(2 * Math.PI * midiFreq(ch.bass) * t)
          + 0.20 * Math.sin(2 * Math.PI * 2 * midiFreq(ch.bass) * t);
        for (const m of ch.notes) {
          const f = midiFreq(m);
          s += 0.20 * Math.sin(2 * Math.PI * f * t)
            + 0.12 * Math.sin(2 * Math.PI * 2 * f * t)
            + 0.08 * Math.sin(2 * Math.PI * 3 * f * t);
        }
        // Loud moving vocal melody
        s += 0.35 * Math.sin(2 * Math.PI * vf * t);
        // Broadband snare/hi-hat transient burst at start of beats 2 & 4
        if ((beat === 1 || beat === 3) && t < 0.045) s += 0.30 * rand() * Math.exp(-t / 0.015);
        pcm[startSample + n] = env * s;
      }
    }
  }

  const dsp = analyzePcmToChords(pcm, sr);
  assert.equal(dsp.keyName, "C:major", `detects C:major (got ${dsp.keyName})`);
  const chart = formatChordsAsSonata(dsp);
  assert.ok(chart.includes("C   G   Am   F"), `accurately detects C   G   Am   F despite vocals, drums & overtones:\n${chart}`);
});

test("privateAddress catches IPv6 normalization, hex IPv4-mapped, reserved IPv6/IPv4, and allows public IPs", async () => {
  const { privateAddress } = await import("../js/core/import.js");
  // Private / reserved IPv6 & IPv4-mapped
  for (const ip of [
    "::", "::1", "0:0:0:0:0:0:0:1", "[::1]", "fe80::1%eth0",
    "::ffff:7f00:1", "0:0:0:0:0:ffff:127.0.0.1", "::ffff:127.0.0.1",
    "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "64:ff9b::1", "2001:db8::1", "100::1",
    "192.0.0.1", "192.0.2.1", "198.51.100.1", "203.0.113.1"
  ]) {
    assert.equal(privateAddress(ip), true, `expected private: ${ip}`);
  }
  // Public IPs (including 192.0.1.1 which was previously over-blocked)
  for (const ip of ["8.8.8.8", "192.0.1.1", "2606:4700:4700::1111", "2001:4860:4860::8888"]) {
    assert.equal(privateAddress(ip), false, `expected public: ${ip}`);
  }
});

test("v7.9.1 QA guards: all 8 ACCENT_THEMES normalize cleanly, pass WCAG 2.1 AA contrast, and sync BRAND_CONFIG version", async () => {
  const { readFileSync } = await import("node:fs");
  const { ACCENT_THEMES, normalizeSettings } = await import("../js/core/store.js");
  const { BRAND_CONFIG } = await import("../js/core/brand.js");

  assert.deepEqual(ACCENT_THEMES, ["blue", "indigo", "teal", "emerald", "violet", "rose", "coral", "amber"]);
  for (const acc of ACCENT_THEMES) {
    assert.equal(normalizeSettings({ accentTheme: acc }).accentTheme, acc, `accepts accent ${acc}`);
  }
  assert.equal(normalizeSettings({ accentTheme: "neon-invalid" }).accentTheme, "blue", "invalid accent falls back to blue");

  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const ver = JSON.parse(readFileSync(new URL("../public/version.json", import.meta.url), "utf8"));
  assert.equal(BRAND_CONFIG.version, pkg.version, "BRAND_CONFIG.version matches package.json");
  assert.equal(ver.version, pkg.version, "public/version.json matches package.json");

  // Verify Light-mode & Dark-mode v8 palette tokens in css/tokens.css achieve >= 4.5:1 AA contrast
  const tokensCss = readFileSync(new URL("../css/tokens.css", import.meta.url), "utf8");
  const hexToLum = (hex) => {
    const h = hex.replace("#", "");
    const [r, g, b] = [0, 2, 4].map((i) => {
      const v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (hex1, hex2) => {
    const l1 = hexToLum(hex1), l2 = hexToLum(hex2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const lightBlock = tokensCss.match(/:root\s*\{([\s\S]*?)\}/)?.[1] || "";
  const darkBlock = tokensCss.match(/html\[data-theme="dark"\]\s*\{([\s\S]*?)\}/)?.[1] || "";
  const tok = (block, name) => block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1];
  for (const [label, block, bg, surface] of [
    ["light", lightBlock, tok(lightBlock, "bg"), tok(lightBlock, "surface")],
    ["dark", darkBlock, tok(darkBlock, "bg"), tok(darkBlock, "surface")]
  ]) {
    assert.ok(bg && surface, `${label} bg & surface defined`);
    for (const name of ["text", "muted", "chord"]) {
      const c = tok(block, name);
      assert.ok(c, `${label} --${name} defined`);
      assert.ok(ratio(c, bg) >= 4.5, `${label} --${name} (${c}) vs bg (${bg}) >= 4.5:1`);
      assert.ok(ratio(c, surface) >= 4.5, `${label} --${name} (${c}) vs surface (${surface}) >= 4.5:1`);
    }
    const acc = tok(block, "accent");
    const ink = tok(block, "accent-ink");
    assert.ok(acc && ink, `${label} --accent & --accent-ink defined`);
    assert.ok(ratio(acc, ink) >= 4.5, `${label} --accent (${acc}) vs --accent-ink (${ink}) >= 4.5:1`);
  }
});

test("v7.10.0 song quality status (draft/final) normalizes, clears cleanly, and works in MCP tools", async () => {
  const { normalizeSong, Store } = await import("../js/core/store.js");
  const { executeLibraryTool } = await import("../js/core/mcp-tools.js");

  assert.equal(normalizeSong({ title: "A", status: "draft" })?.status, "draft");
  assert.equal(normalizeSong({ title: "B", status: "final" })?.status, "final");
  assert.equal("status" in (normalizeSong({ title: "C", status: "invalid" }) || {}), false);
  assert.equal("status" in (normalizeSong({ title: "D" }) || {}), false);

  const mem = new Map();
  const st = new Store({
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  });
  const s = st.createSong({ title: "Oceans", body: "G D Em C", status: "draft" });
  assert.equal(s.status, "draft");
  st.update(s, { status: "final" });
  assert.equal(s.status, "final");
  st.update(s, { status: undefined });
  assert.equal("status" in s, false);

  const created = await executeLibraryTool("create_song", { title: "Goodness of God", body: "G C D", status: "draft" }, { store: st });
  assert.equal(created.song.status, "draft");
  const listedDraft = await executeLibraryTool("list_songs", { status: "draft" }, { store: st });
  assert.equal(listedDraft.total, 1);
  assert.equal(listedDraft.songs[0].status, "draft");

  const updated = await executeLibraryTool("update_song", { id: created.song.id, status: "final" }, { store: st });
  assert.equal(updated.song.status, "final");
  const listedFinal = await executeLibraryTool("list_songs", { status: "final" }, { store: st });
  assert.equal(listedFinal.total, 1);
  assert.equal(listedFinal.songs[0].id, created.song.id);
});

test("v7.11.0 duplicate & arrangement conflict engine detects exact duplicates, edition tags, key/BPM diffs, and contentHash", async () => {
  const { normalizeSongTitle, compareSongs, findSongConflicts, scanLibraryConflicts, contentHash } = await import("../js/core/conflicts.js");
  assert.equal(normalizeSongTitle("Goodness of God (Bethel Live)"), "goodness of god");
  assert.equal(normalizeSongTitle("Goodness of God - Acoustic [v2]"), "goodness of god");

  const base = { id: "s1", title: "Goodness of God", artist: "Bethel Music", manualKey: "G:major", bpm: 63, capo: 0, status: "final", body: "## Chorus\n[G]All my life You have been [C]faithful\n[G]All my life You have been [D/F#]so good" };
  const exactCopy = { id: "s2", title: "Goodness of God (Live)", artist: "Bethel Music", manualKey: "G:major", bpm: 63, capo: 0, body: base.body + "   \r\n" };
  const diffArr = { id: "s3", title: "Goodness of God (Acoustic)", artist: "CeCe Winans", manualKey: "A:major", bpm: 70, capo: 2, status: "draft", body: "## Chorus\n[A]All my life You have been [D]faithful" };

  assert.equal(compareSongs(base, exactCopy).kind, "exact");
  const cmp = compareSongs(base, diffArr);
  assert.equal(cmp.kind, "conflict");
  assert.ok(cmp.diffs.some((d) => d.includes("Key:")), "detects key diff");
  assert.ok(cmp.diffs.some((d) => d.includes("BPM:")), "detects BPM diff");

  const hits = findSongConflicts(diffArr, [base], "s3");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].song.id, "s1");

  const scan = scanLibraryConflicts([base, exactCopy, diffArr]);
  assert.equal(scan.groups.length, 1);
  assert.equal(scan.groups[0].songs[0].id, "s1", "Final song sorted first");
  assert.equal(scan.groups[0].kind, "conflict");
  assert.equal(contentHash(base), contentHash({ title: base.title, body: base.body }));
  assert.notEqual(contentHash(base), contentHash(diffArr));
});

test("v8.0.0 scales engine: A minor pentatonic box 1, G ionian 3NPS, formulas, and fingersFor", async () => {
  const { SCALES_DEF, formula, degreeLabel, relativeOf, positions } = await import("../js/core/scales.js");
  const { fingersFor, TUNINGS } = await import("../js/core/chords.js");

  assert.ok(SCALES_DEF.length >= 13);
  assert.equal(formula("ionian"), "W W H W W W H");
  assert.equal(degreeLabel(3), "♭3");
  assert.deepEqual(relativeOf(0, "major-pentatonic"), { rootPc: 9, id: "minor-pentatonic" });
  assert.deepEqual(relativeOf(9, "aeolian"), { rootPc: 0, id: "ionian" });

  // A minor pentatonic box 1 on standard guitar: {0:[5,8], 1:[5,7], 2:[5,7], 3:[5,7], 4:[5,8], 5:[5,8]}
  const aMinPos = positions(9, "minor-pentatonic", TUNINGS.guitar.strings, 15);
  assert.equal(aMinPos.length, 5);
  const box1 = aMinPos[0];
  for (const [s, frets] of [[0, [5, 8]], [1, [5, 7]], [2, [5, 7]], [3, [5, 7]], [4, [5, 8]], [5, [5, 8]]]) {
    for (const f of frets) assert.ok(box1.has(`${s}:${f}`), `A minor pentatonic box 1 should include ${s}:${f}`);
  }
  assert.equal(box1.size, 12);

  // G ionian 3NPS position 1 has 3 notes on every string
  const gIonPos = positions(7, "ionian", TUNINGS.guitar.strings, 15);
  assert.equal(gIonPos.length, 7);
  assert.equal(gIonPos[0].size, 18);

  // fingersFor on C (x32010), F (133211, barre 1), Bm (x24432, barre 2)
  assert.deepEqual(fingersFor([-1, 3, 2, 0, 1, 0], 0), [0, 3, 2, 0, 1, 0]);
  assert.deepEqual(fingersFor([1, 3, 3, 2, 1, 1], 1), [1, 3, 4, 2, 1, 1]);
  assert.deepEqual(fingersFor([-1, 2, 4, 4, 3, 2], 2), [0, 1, 3, 4, 2, 1]);
});

test("v8.1.0 /c/ shortlink format round-trips, compresses cleanly, and stays shorter than /share/?s=", async () => {
  const { packSong, shareUrl, decodeShare, parseLinks } = await import("../js/core/share.js");
  const sample = packSong({
    id: "abc123",
    title: "Amazing Grace (My Chains Are Gone)",
    artist: "Chris Tomlin",
    manualKey: "G:major",
    body: "## Verse 1\nG        C        G\nAmazing grace how sweet the sound\n## Chorus\nC        G        D\nMy chains are gone I have been set free\n## Bridge\nG        C        G\nUnending love amazing grace"
  });
  const url = await shareUrl("https://sonata.jethrofrane.xyz/", sample);
  assert.ok(url.startsWith("https://sonata.jethrofrane.xyz/c/"), "uses clean /c/ short path");
  assert.ok(!url.includes("?s=") && !url.includes("/share/"), "drops ?s= and 32-char slug");
  const payload = url.split("/c/")[1];
  const decoded = await decodeShare(payload);
  assert.equal(decoded.t, sample.t);
  assert.equal(decoded.b, sample.b);
  assert.equal(decoded.k, sample.k);
  const parsed = await parseLinks(`Check this chart: ${url}`);
  assert.equal(parsed.songs.length, 1);
  assert.equal(parsed.songs[0].t, sample.t);
});

test("v8.2.0 17-fret pentatonic patternMeta loop and octave wrap", async () => {
  const { DEFAULT_FRETS, patternMeta } = await import("../js/core/scales.js");
  const { TUNINGS } = await import("../js/core/chords.js");
  assert.equal(DEFAULT_FRETS, 17);
  const meta = patternMeta(9, "minor-pentatonic", TUNINGS.guitar.strings, 17);
  assert.equal(meta.length, 5);
  assert.deepEqual(meta.map((m) => m.nextIdx), [1, 2, 3, 4, 0]);
  assert.deepEqual(meta.map((m) => m.prevIdx), [4, 0, 1, 2, 3]);
  assert.equal(meta[4].wrapsToOctave, true);
  assert.ok(meta[4].octaveRepeatSet.size > 0, "Pattern 5 marks octave repeat notes wrapping into Pattern 1 (+12fr)");
  assert.ok(meta[4].fretSpan[1] <= 17 && meta[0].fretSpan[0] >= 0);
});

test("v8.2.0 click track schema, chart parser, cuePhrase, and /c/ round-trip", async () => {
  const { buildClickTrackFromChart, normalizeClickTrack, cuePhrase } = await import("../js/core/clicktrack.js");
  const { packClickTrack, unpackClickTrack, shareUrl, decodeShare } = await import("../js/core/share.js");

  const body = "## Intro\nG C\n## Verse 1\n> Half-time\nG D\n## Chorus\nC G\n## Bridge\n> Build\nAm F\n## Outro\nG";
  const built = buildClickTrackFromChart(body, 118, "4/4", "Sunday Opener");
  assert.equal(built.bpm, 118);
  assert.equal(built.sig, "4/4");
  assert.equal(built.sections.length, 5);
  assert.equal(built.sections[1].feel, "half-time");
  assert.equal(built.sections[3].feel, "build");
  assert.equal(cuePhrase(built.sections[1], "123go"), "1, 2, 3, go");
  assert.ok(cuePhrase(built.sections[1]).toLowerCase().includes("verse"));

  const norm = normalizeClickTrack({ name: "Test", bpm: 999, sig: "invalid", sections: [{ name: "Tag", bars: 0, sig: "6/8", sub: "eighth", feel: "breakdown" }] });
  assert.equal(norm.bpm, 300);
  assert.equal(norm.sig, "4/4");
  assert.equal(norm.sections[0].bars, 4);
  assert.equal(norm.sections[0].sig, "6/8");
  assert.equal(norm.sections[0].feel, "breakdown");

  const packed = packClickTrack(built);
  assert.equal(packed.type, "clicktrack");
  const unpacked = unpackClickTrack(packed);
  assert.equal(unpacked.name, "Sunday Opener");
  assert.equal(unpacked.bpm, 118);
  assert.equal(unpacked.sections.length, 5);

  const url = await shareUrl("https://sonata.jethrofrane.xyz/", packed);
  assert.ok(url.startsWith("https://sonata.jethrofrane.xyz/c/"));
  const decoded = await decodeShare(url.split("/c/")[1]);
  assert.equal(decoded.type, "clicktrack");
  assert.equal(decoded.name, "Sunday Opener");
  assert.equal(decoded.sections.length, 5);
});

test("v8.2.0 shared container schema, duplicateSharedSong, clickPresets & fingerprint compat", () => {
  const mem = new Map();
  const ls = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const legacy = { id: "leg1", title: "Legacy", body: "G C D", updatedAt: "2026-09-01T00:00:00.000Z" };
  mem.set(KEYS.songs, JSON.stringify([legacy]));
  const st = new Store(/** @type {any} */ (ls)).load();

  const fpBefore = libraryFingerprint(st.songs, st.setlists);
  st.showShared(/** @type {any} */ ({ title: "Team Song", artist: "Leader", body: "C F G", manualKey: "C:major", origin: "https://sonata.jethrofrane.xyz/c/abc" }));
  const shared = st.saveShared();
  assert.equal(shared.sharedWithMe, true);
  assert.equal(shared.sourceMeta?.type, "link");
  st.update(shared, { transpose: 2, capo: 1 });
  assert.equal(shared.transpose, 2);
  assert.equal(shared.capo, 1);

  const dup = st.duplicateSharedSong(shared.id);
  assert.ok(dup && dup.id !== shared.id);
  assert.ok(!dup.sharedWithMe);
  assert.equal(dup.sourceMeta, undefined);
  assert.equal(dup.origin, undefined);
  assert.equal(dup.title, "Team Song");

  st.clickPresets = [{ id: "p1", name: "Warm 4/4", bpm: 76, sig: "4/4", countIn: "123go", voiceCues: true, chimeCue: true, panSplit: false, sections: [{ id: "s1", name: "Intro", bars: 4, sig: "4/4", sub: "quarter" }] }];
  st.persist();
  const st2 = new Store(/** @type {any} */ (ls)).load();
  assert.equal(st2.clickPresets.length, 1);
  assert.equal(st2.clickPresets[0].name, "Warm 4/4");
  assert.equal(typeof fpBefore, "string");
  assert.ok(fpBefore.length > 0);
});

test("v8.3.0 RhythmTransport: count-in, 1-bar-ahead MD cues + chime fallback, feel dynamics, IEM pan split, mutual exclusion, tap tempo & ref-counted wakeLock", async () => {
  const { RhythmTransport } = await import("../js/core/rhythm.js");

  let nowSec = 0;
  let perfMs = 1000;
  let nextTimerId = 1;
  /** @type {Map<number, { fn: () => void, ms: number, nextAt: number }>} */
  const intervals = new Map();
  /** @type {Map<number, { fn: () => void, at: number }>} */
  const timeouts = new Map();

  const advance = (ms) => {
    const target = nowSec * 1000 + ms;
    while (true) {
      let earliest = target + 1;
      /** @type {{ kind: "i"|"t", id: number, fn: () => void, ms?: number }|null} */
      let pick = null;
      for (const [id, iv] of intervals) {
        if (iv.nextAt <= target && iv.nextAt < earliest) {
          earliest = iv.nextAt;
          pick = { kind: "i", id, fn: iv.fn, ms: iv.ms };
        }
      }
      for (const [id, to] of timeouts) {
        if (to.at <= target && to.at < earliest) {
          earliest = to.at;
          pick = { kind: "t", id, fn: to.fn };
        }
      }
      if (!pick) break;
      nowSec = earliest / 1000;
      if (pick.kind === "i") {
        const cur = intervals.get(pick.id);
        if (cur) cur.nextAt += cur.ms;
        pick.fn();
      } else {
        timeouts.delete(pick.id);
        pick.fn();
      }
    }
    nowSec = target / 1000;
  };

  /** @type {Array<{ time: number, accent: string, volume: number }>} */
  const clicks = [];
  /** @type {Array<{ time: number, freq: number, volume: number }>} */
  const chimes = [];
  /** @type {Array<[number, number]>} */
  const pans = [];
  /** @type {string[]} */
  const spoken = [];
  let speechSupported = true;
  let speechCancels = 0;
  let wakeAcquires = 0;
  let wakeReleases = 0;

  const transport = new RhythmTransport({
    clock: {
      now: () => nowSec,
      perfNow: () => perfMs,
      setInterval: (fn, ms) => {
        const id = nextTimerId++;
        intervals.set(id, { fn, ms, nextAt: nowSec * 1000 + ms });
        return id;
      },
      clearInterval: (id) => { intervals.delete(id); },
      setTimeout: (fn, ms) => {
        const id = nextTimerId++;
        timeouts.set(id, { fn, at: nowSec * 1000 + Math.max(0, ms) });
        return id;
      },
      clearTimeout: (id) => { timeouts.delete(id); }
    },
    audio: {
      ensure: () => true,
      currentTime: () => nowSec,
      click: (time, accent, volume) => { clicks.push({ time, accent, volume }); },
      chime: (time, freq, volume) => { chimes.push({ time, freq, volume }); },
      setPan: (c, q) => { pans.push([c, q]); }
    },
    speech: {
      supported: () => speechSupported,
      speak: (text) => { spoken.push(text); return true; },
      cancel: () => { speechCancels++; }
    },
    wakeLock: {
      acquire: () => { wakeAcquires++; },
      release: () => { wakeReleases++; }
    }
  });

  /** @type {any[]} */
  const events = [];
  transport.onEvent((ev) => events.push(ev));

  // Ref-counted WakeLock across stage + clicktrack
  transport.acquireWakeLock("stage");
  assert.equal(wakeAcquires, 1);
  assert.equal(wakeReleases, 0);

  transport.loadTrack({
    name: "Sunday Opener",
    bpm: 120,
    sig: "4/4",
    countIn: "123go",
    voiceCues: true,
    chimeCue: true,
    panSplit: true,
    sections: [
      { id: "s1", name: "Intro", bars: 2, sig: "4/4", sub: "quarter", feel: "half-time" },
      { id: "s2", name: "Chorus", bars: 1, sig: "4/4", sub: "quarter", feel: "double-time" }
    ]
  });

  assert.equal(transport.start("track"), true);
  assert.equal(wakeAcquires, 1, "already held by stage; does not double-request");
  assert.deepEqual(transport.state.wakeLockOwners.sort(), ["clicktrack", "stage"]);
  assert.deepEqual(pans.at(-1), [-1, 1], "panSplit routes click -1 (L) and cues +1 (R)");

  // Count-in (2s) + Intro 2 bars (4s) + Chorus 1 bar (2s) + finish margin
  advance(8500);
  assert.ok(spoken.includes("1, 2, 3, go"), "speaks 1-2-3-go count-in");
  assert.ok(spoken.some((s) => /Chorus.*double time/i.test(s)), "speaks 1-bar-ahead MD cue for Chorus");
  assert.ok(chimes.length >= 2, "fires chimes alongside count-in and upcoming cue");

  const cueIdx = events.findIndex((e) => e.type === "cue" && /Chorus/i.test(e.cueText || ""));
  const chorusStartIdx = events.findIndex((e) => e.type === "section" && e.section?.name === "Chorus");
  assert.ok(cueIdx >= 0 && chorusStartIdx > cueIdx, "MD cue fires 1 bar before Chorus starts");

  const halfTimeBeat2 = events.find((e) => e.type === "beat" && e.section?.name === "Intro" && e.beat === 2);
  assert.equal(halfTimeBeat2?.accent, "medium", "half-time accents beat 3 (0-indexed 2) as medium in 4/4");
  assert.ok(clicks.some((c) => c.accent === "sub"), "double-time automatically subdivides quarter into eighth clicks");
  assert.ok(events.some((e) => e.type === "done"), "emits done at end of last section");
  assert.equal(transport.mode, "idle");
  assert.equal(wakeReleases, 0, "stage still holds wakeLock after clicktrack stops");
  transport.releaseWakeLock("stage");
  assert.equal(wakeReleases, 1, "releases underlying wakeLock once last owner releases");

  // 1-2-3-4 count-in + chime fallback when speech is unavailable even if chimeCue=false
  speechSupported = false;
  chimes.length = 0;
  events.length = 0;
  transport.loadTrack({
    name: "Fallback Test",
    bpm: 120,
    sig: "4/4",
    countIn: "1234",
    voiceCues: true,
    chimeCue: false,
    panSplit: false,
    sections: [{ id: "s1", name: "Verse", bars: 1, sig: "4/4", sub: "quarter", feel: "normal" }]
  });
  transport.start("track");
  assert.deepEqual(pans.at(-1), [0, 0], "panSplit=false keeps both buses centered");
  advance(100);
  assert.ok(chimes.length >= 1, "falls back to Web Audio chime when speechSynthesis is unsupported");
  assert.ok(events.some((e) => e.type === "cue" && e.cueText === "1, 2, 3, 4"), "emits 1-2-3-4 count-in cue");

  // Mutual exclusion between "click" and "track"
  assert.equal(transport.start("click"), true);
  assert.equal(transport.mode, "click");
  assert.ok(speechCancels >= 1, "switching from track to click cancels speech");
  assert.equal(wakeReleases, 2, "stopping track releases its wakeLock");
  assert.equal(transport.start("track"), true);
  assert.equal(transport.mode, "track");
  transport.stop();
  assert.equal(transport.mode, "idle");

  // Tap tempo
  perfMs = 1000;
  assert.equal(transport.tap(), null);
  perfMs = 1500;
  assert.equal(transport.tap(), 120);
  perfMs = 2000;
  assert.equal(transport.tap(), 120);
  perfMs = 6000; // >2500ms stale gap resets tap buffer
  assert.equal(transport.tap(), null);
  perfMs = 6600;
  assert.equal(transport.tap(), 100);
});

test("v8.3.0 DriveSync Ports & Adapters: 3-round merge race, duplicate-file dedup, 401 silent retry, publishPublic/unpublishPublic & store.createSong arrangerName", async () => {
  const { DriveSync, FILE_NAME } = await import("../js/core/drive-sync.js");

  const makeMemStorage = () => {
    const m = new Map();
    return {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k)
    };
  };

  const makeCloud = () => {
    let idSeq = 1;
    /** @type {Array<{ id: string, name: string, trashed: boolean, version: number, content: any, publicRead: boolean }>} */
    const files = [];
    /** @type {string[]} */
    const deleted = [];
    let uploads = 0;
    return { files, deleted, get uploads() { return uploads; }, incUploads: () => ++uploads, nextId: () => `drv-${idSeq++}` };
  };

  const makeTransport = (cloud, storage, hooks = {}) => {
    let token = "tok-1";
    let refreshCount = 0;
    /** @type {string[]} */
    const statuses = [];
    const transport = {
      findFiles: async (name) => {
        if (hooks.onFind) await hooks.onFind(name);
        return cloud.files.filter((f) => f.name === name && !f.trashed).map((f) => ({ id: f.id, trashed: f.trashed, version: String(f.version) }));
      },
      getFileMeta: async (id) => {
        const f = cloud.files.find((x) => x.id === id);
        return f ? { id: f.id, trashed: f.trashed, version: String(f.version) } : null;
      },
      readFile: async (id) => {
        const f = cloud.files.find((x) => x.id === id);
        const snap = f ? structuredClone(f.content) : null;
        if (hooks.onRead) await hooks.onRead(id, f);
        return snap;
      },
      uploadMultipart: async (id, body, filename) => {
        cloud.incUploads();
        const parsed = JSON.parse(body);
        if (id) {
          const f = cloud.files.find((x) => x.id === id);
          if (f) {
            f.content = parsed;
            f.version++;
            return f.id;
          }
        }
        const nid = cloud.nextId();
        cloud.files.push({ id: nid, name: filename, trashed: false, version: 1, content: parsed, publicRead: false });
        return nid;
      },
      deleteFile: async (id) => {
        deletedPush(cloud, id);
      },
      setPublicRead: async (id) => {
        const f = cloud.files.find((x) => x.id === id);
        if (f) f.publicRead = true;
      },
      revokePublicRead: async (id) => {
        const f = cloud.files.find((x) => x.id === id);
        if (f) f.publicRead = false;
      },
      getAuth: () => ({ token, valid: Boolean(token), email: "musician@example.com" }),
      refreshAuth: async () => {
        refreshCount++;
        token = `tok-refreshed-${refreshCount}`;
        return true;
      },
      clearAuth: () => { token = ""; },
      storage,
      isOnline: () => true,
      now: () => Date.parse("2026-12-31T12:00:00.000Z"),
      scheduleRetry: () => 0,
      cancelRetry: () => {},
      onStatus: (s) => statuses.push(s)
    };
    return { transport, get refreshCount() { return refreshCount; }, statuses };
  };
  const deletedPush = (cloud, id) => {
    cloud.deleted.push(id);
    const idx = cloud.files.findIndex((x) => x.id === id);
    if (idx >= 0) cloud.files.splice(idx, 1);
  };

  // 1. 3-round optimistic merge race
  {
    const cloud = makeCloud();
    const st = new Store(/** @type {any} */ (makeMemStorage())).load();
    st.songs = [];
    st.createSong({ id: "loc1", title: "Local Song", body: "G C D" });
    cloud.files.push({
      id: "f1",
      name: FILE_NAME,
      trashed: false,
      version: 1,
      publicRead: false,
      content: { version: 12, songs: [{ id: "rem1", title: "Remote 1", body: "C F G", updatedAt: "2026-12-31T10:00:00.000Z" }], setlists: [], trash: [], deleted: {}, clickPresets: [] }
    });
    let raceInjected = false;
    const { transport } = makeTransport(cloud, makeMemStorage(), {
      onRead: async (_id, file) => {
        if (!raceInjected && file) {
          raceInjected = true;
          file.version = 2;
          file.content.songs.push({ id: "rem2", title: "Remote Concurrent", body: "D A Bm G", updatedAt: "2026-12-31T11:00:00.000Z" });
        }
      }
    });
    const ds = new DriveSync(st, /** @type {any} */ (transport));
    assert.equal(await ds.sync(), true);
    assert.equal(ds.status, "synced");
    assert.equal(cloud.uploads, 1, "aborted stale round 0 upload and uploaded merged round 1 once");
    const titles = st.songs.map((s) => s.title).sort();
    assert.deepEqual(titles, ["Local Song", "Remote 1", "Remote Concurrent"]);
  }

  // 2. Duplicate-file dedup (merges data from extra files before deleting them)
  {
    const cloud = makeCloud();
    cloud.files.push(
      { id: "canon", name: FILE_NAME, trashed: false, version: 1, publicRead: false, content: { version: 12, songs: [{ id: "a1", title: "Canon Song", body: "G C", updatedAt: "2026-12-31T08:00:00.000Z" }], setlists: [], trash: [], deleted: {}, clickPresets: [] } },
      { id: "dup2", name: FILE_NAME, trashed: false, version: 1, publicRead: false, content: { version: 12, songs: [{ id: "b2", title: "Dup Song", body: "D G", updatedAt: "2026-12-31T09:00:00.000Z" }], setlists: [], trash: [], deleted: {}, clickPresets: [] } }
    );
    const st = new Store(/** @type {any} */ (makeMemStorage())).load();
    st.songs = [];
    const { transport } = makeTransport(cloud, makeMemStorage());
    const ds = new DriveSync(st, /** @type {any} */ (transport));
    assert.equal(await ds.sync(), true);
    assert.equal(ds.fileId, "canon");
    assert.ok(cloud.deleted.includes("dup2"), "duplicate library file deleted after merge");
    assert.deepEqual(st.songs.map((s) => s.title).sort(), ["Canon Song", "Dup Song"]);
  }

  // 3. 401 silent refresh retry + publishPublic / unpublishPublic
  {
    const cloud = makeCloud();
    const st = new Store(/** @type {any} */ (makeMemStorage())).load();
    st.songs = [];
    st.createSong({ id: "s401", title: "Retry Song", body: "A D E" });
    let failedOnce = false;
    const h = makeTransport(cloud, makeMemStorage(), {
      onFind: async () => {
        if (!failedOnce) {
          failedOnce = true;
          throw Object.assign(new Error("Unauthorized"), { status: 401 });
        }
      }
    });
    const ds = new DriveSync(st, /** @type {any} */ (h.transport));
    assert.equal(await ds.sync(), true);
    assert.equal(h.refreshCount, 1, "performed silent auth refresh on 401");
    assert.equal(ds.status, "synced");

    const pub = await ds.publishPublic({ type: "sonata-set", t: "Sunday Set", s: [] }, "", "sonata_set_test.json");
    assert.equal(pub.ok, true);
    if (pub.ok) {
      assert.equal(cloud.files.find((f) => f.id === pub.id)?.publicRead, true);
      assert.equal(await ds.unpublishPublic(pub.id), true);
      assert.equal(cloud.files.find((f) => f.id === pub.id)?.publicRead, false);
    }
  }

  // 4. store.createSong() applies store.settings.arrangerName + saveClickPreset / consumePendingClickTrack
  {
    const st = new Store(/** @type {any} */ (makeMemStorage())).load();
    st.settings.autoFillArranger = true;
    st.settings.arrangerName = "Jethro Arranger";
    const s1 = st.createSong({ title: "Grace" });
    assert.equal(s1.creator, "Jethro Arranger", "createSong defaults creator from store.settings.arrangerName");
    const s2 = st.createSong({ title: "Guest Chart" }, "Guest MD");
    assert.equal(s2.creator, "Guest MD", "explicit arranger overrides default arrangerName");

    const saved = st.saveClickPreset({ name: "Live Opener", bpm: 124, sections: [{ name: "Intro", bars: 4 }] }, { activate: true });
    assert.equal(saved?.name, "Live Opener");
    assert.equal(st.clickPresets[0].name, "Live Opener");
    assert.equal(st.consumePendingClickTrack()?.name, "Live Opener");
    assert.equal(st.consumePendingClickTrack(), null, "consumePendingClickTrack clears pending track on read");
  }
});

test("v8.3.0 TunerTracker, PlaySession, canonical tunings, Eb Minor Pentatonic Pattern 5, isSonataShareUrl & brand/tokens hex parity", async () => {
  const { readFileSync } = await import("node:fs");
  const { TUNINGS, normalizeTuningId, displayOrder } = await import("../js/core/tunings.js");
  const { TunerTracker, LED_COUNT } = await import("../js/core/pitch.js");
  const { PlaySession, PIANO_LOW, PIANO_HIGH } = await import("../js/core/play-model.js");
  const { patternMeta } = await import("../js/core/scales.js");
  const { keyFromTonic } = await import("../js/core/music.js");
  const { isSonataShareUrl } = await import("../js/router.js");
  const { packClickTrack, shareUrl, decodeShareLink } = await import("../js/core/share.js");
  const { BRAND_CONFIG } = await import("../js/core/brand.js");

  // Canonical tunings
  assert.equal(normalizeTuningId("uke"), "ukulele");
  assert.equal(normalizeTuningId("Drop-D"), "dropd");
  assert.equal(normalizeTuningId("unknown"), "guitar");
  assert.deepEqual(displayOrder("guitar"), [64, 59, 55, 50, 45, 40]);
  assert.deepEqual(displayOrder("ukulele"), [69, 64, 60, 67]);

  // TunerTracker: median smoothing, EMA damping, lock string, 21 LEDs
  const tracker = new TunerTracker("uke");
  assert.equal(tracker.tuningId, "ukulele");
  tracker.setTuning("guitar");
  let reading = null;
  for (const f of [440, 440, 999, 440, 440]) reading = tracker.feed(f, 440);
  assert.ok(reading);
  assert.equal(reading.freq, 440, "5-sample median rejects single 999 Hz spike");
  assert.equal(reading.name, "A");
  assert.equal(reading.cents, 0);
  assert.equal(reading.good, true);
  assert.equal(reading.leds.length, LED_COUNT);
  assert.equal(LED_COUNT, 21);
  assert.equal(reading.leds[10].isZero, true);
  assert.equal(reading.leds[10].on, true);
  assert.equal(reading.leds[10].zone, "ok");
  assert.equal(reading.leds.filter((l) => l.on).length, 1, "in-tune lights only center 0 ct LED");

  const damped = tracker.feed(445, 440); // median still 440 until 3 high samples
  tracker.feed(445, 440);
  const damped2 = tracker.feed(445, 440);
  assert.ok(damped && damped2 && damped2.smoothCents > 0 && damped2.smoothCents < damped2.rawCents, "EMA damps sudden cent jumps");

  tracker.reset();
  tracker.setLock(true, 40); // Lock low E2 (82.41 Hz)
  const locked = tracker.feed(110, 440); // Feed A2
  assert.ok(locked && locked.locked && locked.midi === 40 && locked.name === "E", "locked string keeps target E2 even when A2 is played");

  // PlaySession: note pinning, transpose clamping, vocal warm-up, highlight resolution, pattern stepping
  const session = new PlaySession();
  const cMaj = keyFromTonic(0, "major");
  assert.equal(session.setTuning("uke"), "ukulele");
  assert.equal(session.setTuning("guitar"), "guitar");

  session.players.piano.build = true;
  session.toggleBuiltNote("piano", 60);
  session.toggleBuiltNote("piano", 64);
  session.toggleBuiltNote("piano", 67);
  assert.equal(session.identifyBuilt("piano", cMaj), "C");
  const buildHi = session.resolveHighlight("piano", cMaj);
  assert.equal(buildHi.mode, "build");
  assert.equal(buildHi.chordName, "C");

  session.stepSemitone("piano", 100, cMaj);
  assert.ok(session.builtMidis("piano").every((m) => m <= PIANO_HIGH), "piano transpose clamps to PIANO_HIGH");
  session.stepSemitone("piano", -100, cMaj);
  assert.ok(session.builtMidis("piano").every((m) => m >= PIANO_LOW), "piano transpose clamps to PIANO_LOW");

  session.players.piano.build = false;
  session.players.piano.chord = "Am";
  assert.deepEqual(session.warmupMidis("piano", cMaj), [57, 60, 64, 69, 64, 60, 57], "Am warm-up uses minor 3rd in vocal register");
  session.players.piano.chord = null;
  assert.deepEqual(session.warmupMidis("piano", cMaj), [60, 64, 67, 72, 67, 64, 60], "C major warm-up uses major 3rd");

  session.fbScale.id = "minor-pentatonic";
  session.fbScale.pos = -1;
  const steps = Array.from({ length: 6 }, () => session.stepPattern(1, keyFromTonic(9, "minor"), 17));
  assert.deepEqual(steps, [0, 1, 2, 3, 4, 0], "stepPattern cycles 0->1->2->3->4->0");

  // QA P2 #1: Eb Minor Pentatonic Pattern 5 octave wrap
  const ebMeta = patternMeta(3, "minor-pentatonic", TUNINGS.guitar.strings, 17);
  assert.equal(ebMeta.length, 5);
  assert.equal(ebMeta[4].wrapsToOctave, true);
  assert.ok(ebMeta[4].octaveRepeatSet.size > 0, "Eb Minor Pentatonic Pattern 5 marks octave repeat notes");
  assert.deepEqual(ebMeta[4].octaveFretSpan, [11, 14], "Eb Minor Pentatonic Pattern 5 octaveFretSpan is [11, 14]");

  // isSonataShareUrl & decodeShareLink
  assert.equal(isSonataShareUrl("https://sonata.jethrofrane.xyz/c/abc123"), true);
  assert.equal(isSonataShareUrl("/c/abc123"), true);
  assert.equal(isSonataShareUrl("Setlist: https://sonata.jethrofrane.xyz/set/12345678901234567890"), true);
  assert.equal(isSonataShareUrl("https://sonata.jethrofrane.xyz/?s=xyz"), true);
  assert.equal(isSonataShareUrl("https://example.com/songs"), false);

  const ctUrl = await shareUrl("https://sonata.jethrofrane.xyz/", packClickTrack({
    name: "Click Codec Check",
    bpm: 110,
    sig: "4/4",
    sections: [{ name: "Intro", bars: 4, sig: "4/4", sub: "quarter" }]
  }));
  const decodedLink = await decodeShareLink(ctUrl);
  assert.equal(decodedLink?.kind, "clicktrack");
  if (decodedLink?.kind === "clicktrack") {
    assert.equal(decodedLink.data.name, "Click Codec Check");
    assert.equal(decodedLink.data.bpm, 110);
  }

  // brand.js <-> css/tokens.css hex parity guard
  const tokensCss = readFileSync(new URL("../css/tokens.css", import.meta.url), "utf8");
  const lightBlock = tokensCss.match(/:root\s*\{([\s\S]*?)\}/)?.[1] || "";
  const darkBlock = tokensCss.match(/html\[data-theme="dark"\]\s*\{([\s\S]*?)\}/)?.[1] || "";
  const cssVar = (block, prop) => block.match(new RegExp(`${prop}:\\s*(#[0-9a-fA-F]{6})\\b`))?.[1]?.toUpperCase() || "";
  assert.equal(BRAND_CONFIG.version, "8.3.0");
  assert.equal(BRAND_CONFIG.colors.backgroundLight.toUpperCase(), cssVar(lightBlock, "--bg"));
  assert.equal(BRAND_CONFIG.colors.surfaceLight.toUpperCase(), cssVar(lightBlock, "--surface"));
  assert.equal(BRAND_CONFIG.colors.accent.toUpperCase(), cssVar(lightBlock, "--accent"));
  assert.equal(BRAND_CONFIG.colors.chord.toUpperCase(), cssVar(lightBlock, "--chord"));
  assert.equal(BRAND_CONFIG.colors.backgroundDark.toUpperCase(), cssVar(darkBlock, "--bg"));
  assert.equal(BRAND_CONFIG.colors.surfaceDark.toUpperCase(), cssVar(darkBlock, "--surface"));
  assert.equal(BRAND_CONFIG.colors.accentDark.toUpperCase(), cssVar(darkBlock, "--accent"));
  assert.equal(BRAND_CONFIG.colors.chordDark.toUpperCase(), cssVar(darkBlock, "--chord"));
});

test("v8.3.0 core data: eventDate, item note, midiMap, and libraryFingerprint backward compatibility", async () => {
  const { normalizeSetlist: normSet, normalizeSetlistItem, normalizeSettings, normalizeEventDate, normalizeMidiMap } = await import("../js/core/store.js");

  // eventDate normalization
  assert.equal(normalizeEventDate("2027-01-10"), "2027-01-10");
  assert.equal(normalizeEventDate("2027-01-10T09:30"), "2027-01-10T09:30");
  assert.equal(normalizeEventDate("2027-02-30"), "", "rejects impossible calendar date");
  assert.equal(normalizeEventDate("2027-01-10T25:00"), "", "rejects invalid hour");
  assert.equal(normalizeEventDate("not-a-date"), "");

  // SetlistItem.note trimming, 200ch cap, omission when empty
  const longNote = "  " + "x".repeat(250) + "  ";
  const itemWithNote = normalizeSetlistItem({ songId: "s1", note: longNote });
  assert.equal(itemWithNote?.note?.length, 200);
  const itemEmptyNote = normalizeSetlistItem({ songId: "s1", note: "   " });
  assert.ok(itemEmptyNote && !("note" in itemEmptyNote), "empty note omitted");

  // Settings.midiMap normalization
  assert.equal(normalizeMidiMap(null), undefined);
  assert.equal(normalizeMidiMap({ bad: { status: 999, data1: 1 } }), undefined);
  const settings = normalizeSettings({ midiMap: { nextSong: { status: 176, data1: 64 }, bad: { status: 176, data1: 200 } } });
  assert.deepEqual(settings.midiMap, { nextSong: { status: 176, data1: 64 } });
  const defaultSettings = normalizeSettings({});
  assert.ok(!("midiMap" in defaultSettings), "absent midiMap stays omitted");

  // libraryFingerprint backward compatibility with legacy Drive backups
  const legacySnap = {
    songs: [{ id: "s1", title: "Grace", body: "G C D", updatedAt: "2026-01-01T00:00:00.000Z" }],
    setlists: [{ id: "sl-1", title: "Sunday", description: "", links: [], items: [{ songId: "s1" }], date: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }],
    deletedIds: []
  };
  const modernEmptySnap = {
    songs: legacySnap.songs,
    setlists: [{ ...legacySnap.setlists[0], eventDate: "", items: [{ songId: "s1", note: "" }] }],
    deletedIds: []
  };
  assert.equal(libraryFingerprint(legacySnap), libraryFingerprint(modernEmptySnap), "absent/empty eventDate & note keep identical fingerprint");

  const withEventDate = {
    ...legacySnap,
    setlists: [{ ...legacySnap.setlists[0], eventDate: "2027-01-10" }]
  };
  assert.notEqual(libraryFingerprint(legacySnap), libraryFingerprint(withEventDate), "non-empty eventDate changes fingerprint");

  const withNote = {
    ...legacySnap,
    setlists: [{ ...legacySnap.setlists[0], items: [{ songId: "s1", note: "Acoustic intro" }] }]
  };
  assert.notEqual(libraryFingerprint(legacySnap), libraryFingerprint(withNote), "non-empty item note changes fingerprint");

  // Store saveSetlist + updateSetlistItem note persistence
  const st = freshStore();
  const song = st.createSong({ title: "Oceans", body: "D A Bm G" });
  const sl = st.saveSetlist({ title: "Sunday", eventDate: "2027-01-10T09:00", items: [{ songId: song.id, note: "Soft pad" }] });
  assert.equal(sl.eventDate, "2027-01-10T09:00");
  assert.equal(sl.items[0].note, "Soft pad");
  st.updateSetlistItem(sl.id, 0, { note: "Full band" });
  assert.equal(sl.items[0].note, "Full band");
  st.updateSetlistItem(sl.id, 0, { note: "   " });
  assert.ok(!("note" in sl.items[0]), "clearing note removes key");
  const normalized = normSet({ id: "sl-2", title: "Test", items: [{ songId: song.id }], eventDate: "bad" });
  assert.ok(normalized && !("eventDate" in normalized));
});

test("v8.3.0 share codec: tag-7 tg round-trip, legacy tags 4-6 / ?s= / /Q/, and buildSetFile/parseSetFile ed & ln", async () => {
  const S = await import("../js/core/share.js");

  // Tag-7 with tg preserves trailing slot; without tg stays 5-element array
  const setWithTags = S.packSet({ title: "Easter", description: "9am", tags: ["Worship", "Easter"] }, [{ title: "Alive", body: "## Chorus\nG C D" }]);
  const compactTagged = S.toCompact(setWithTags);
  assert.equal(compactTagged[0], 7);
  assert.deepEqual(compactTagged[5], ["Worship", "Easter"]);
  const decodedTagged = await S.decodeShare(await S.encodeShare(setWithTags));
  assert.deepEqual(decodedTagged.tg, ["Worship", "Easter"]);
  assert.equal(decodedTagged.t, "Easter");

  const setNoTags = S.packSet({ title: "Plain" }, [{ title: "One", body: "C G" }]);
  const compactPlain = S.toCompact(setNoTags);
  assert.equal(compactPlain.length, 5, "tag-7 without tags omits trailing slot");
  const decodedPlain = S.fromCompact(compactPlain);
  assert.ok(!("tg" in decodedPlain));

  // Legacy tags 4, 5, 6 and ?s= / /Q/ decoding
  const tag4 = S.fromCompact([4, "Old Song", "G C", "G", 2]);
  assert.equal(tag4.t, "Old Song");
  assert.equal(tag4.k, "G");
  assert.equal(tag4.c, 2);
  const tag5 = S.fromCompact([5, "Old Set", "Notes", [], [["Song 1", "D A"]]]);
  assert.equal(tag5.type, "set");
  assert.equal(tag5.s[0].t, "Song 1");
  const tag6 = S.fromCompact([6, "Token Song", "\x03\nG C"]);
  assert.equal(tag6.b, "## Chorus\nG C");
  const legacyUrl = `https://sonata.jethrofrane.xyz/songs?s=${await S.encodeShare(S.packSong({ title: "Query Song", body: "E A B" }))}`;
  const decodedLegacy = await S.decodeShareLink(legacyUrl);
  assert.equal(decodedLegacy?.kind, "song");
  assert.equal(decodedLegacy?.kind === "song" && decodedLegacy.data.t, "Query Song");
  const qr = await S.qrUrl("https://sonata.jethrofrane.xyz", S.packSong({ title: "QR Song", body: "Am F C G" }));
  const decodedQr = await S.decodeShareLink(qr);
  assert.equal(decodedQr?.kind, "song");
  assert.equal(decodedQr?.kind === "song" && decodedQr.data.t, "QR Song");

  // buildSetFile / parseSetFile with ed (eventDate) and per-song ln (leader note)
  const file = S.buildSetFile(
    { title: "Sunday Live", eventDate: "2027-01-17T10:00", tags: ["Youth"], items: [{ songId: "song-1", note: "Pad intro" }, { songId: "song-2" }] },
    [
      { id: "song-1", title: "Song A", body: "G C" },
      { id: "song-2", title: "Song B", body: "D A", ln: "  " + "z".repeat(250) }
    ]
  );
  assert.equal(file.ed, "2027-01-17T10:00");
  assert.equal(file.s[0].ln, "Pad intro");
  assert.equal(file.s[1].ln?.length, 200);
  const parsed = S.parseSetFile(JSON.parse(JSON.stringify(file)));
  assert.ok(parsed);
  assert.equal(parsed.ed, "2027-01-17T10:00");
  assert.equal(parsed.s[0].ln, "Pad intro");
  assert.equal(parsed.s[1].ln?.length, 200);

  // Backward compatibility with legacy set files without ed or ln
  const oldSet = S.parseSetFile({ type: S.SET_TYPE, v: 1, t: "Legacy", d: "", l: [], s: [{ t: "Old", b: "C F" }], updatedAt: "2026-01-01T00:00:00Z" });
  assert.ok(oldSet && !("ed" in oldSet) && !("ln" in oldSet.s[0]));
});

test("v8.3.0 backupfile & snapshots: trash, clickPresets, deletedIds, and legacy compat", async () => {
  const { buildBackupFile, readBackupFile, sha256 } = await import("../js/core/backupfile.js");
  const { fingerprint } = await import("../js/core/snapshots.js");

  const st = freshStore();
  const s1 = st.createSong({ title: "Keep", body: "G C" });
  const s2 = st.createSong({ title: "Trashed", body: "D A" });
  st.trashSongs([s2.id]);
  st.saveClickPreset({ name: "Sunday Click", bpm: 120, sig: "4/4", sections: [{ name: "Intro", bars: 4 }] });

  const json = await buildBackupFile(st.snapshot());
  const read = await readBackupFile(json);
  assert.ok(read.ok && !read.damaged);
  assert.equal(read.data.trash.length, 1);
  assert.equal(read.data.trash[0].id, s2.id);
  assert.equal(read.data.clickPresets.length, 1);
  assert.equal(read.data.clickPresets[0].name, "Sunday Click");

  // Tampering with clickPresets flags damaged
  const tampered = await readBackupFile(json.replace("Sunday Click", "Tampered Click"));
  assert.ok(tampered.ok && tampered.damaged, "tampering clickPresets fails checksum");

  // Legacy v3 backup with checksum (no trash or clickPresets) verifies clean and defaults to []
  const legacyV3Body = { app: "sonata", version: 3, exportedAt: "2026-06-01T00:00:00Z", songs: [s1], setlists: [], deletedIds: [] };
  const legacySum = await sha256(JSON.stringify({ songs: legacyV3Body.songs, setlists: legacyV3Body.setlists, deletedIds: legacyV3Body.deletedIds }));
  const legacyRes = await readBackupFile(JSON.stringify({ ...legacyV3Body, checksum: legacySum }));
  assert.ok(legacyRes.ok && !legacyRes.damaged, "legacy v3 checksum stays valid");
  assert.deepEqual(legacyRes.data.trash, []);
  assert.deepEqual(legacyRes.data.clickPresets, []);

  // snapshots fingerprint includes clickPresets and deletedIds when present, stays identical when absent
  const baseSnap = { songs: [s1], setlists: [] };
  assert.equal(fingerprint(baseSnap), fingerprint({ ...baseSnap, deletedIds: [], clickPresets: [] }));
  assert.notEqual(fingerprint(baseSnap), fingerprint({ ...baseSnap, deletedIds: ["song-gone"] }));
  assert.notEqual(fingerprint(baseSnap), fingerprint({ ...baseSnap, clickPresets: st.clickPresets }));
});

test("v8.3.0 setlist-meta: estimateSetlistMinutes, formatEventDate, isUpcomingEvent", async () => {
  const { estimateSetlistMinutes, clickTrackDurationSeconds, formatEventDate, isUpcomingEvent } = await import("../js/core/setlist-meta.js");

  // 4/4 at 120 BPM: 1 bar = 2s; 60 bars = 120s = 2 min
  const ct44 = { bpm: 120, sig: "4/4", sections: [{ bars: 30 }, { bars: 30 }] };
  assert.equal(clickTrackDurationSeconds(ct44), 120);

  // 6/8 compound at 60 BPM (dotted-quarter): 1 bar = 2s; 90 bars = 180s = 3 min
  const ct68 = { bpm: 60, sig: "6/8", sections: [{ bars: 90, sig: "6/8" }] };
  assert.equal(clickTrackDurationSeconds(ct68), 180);

  const songs = [
    { id: "s1", clickTrack: ct44 }, // 2 min
    { id: "s2", clickTrack: ct68 }, // 3 min
    { id: "s3" }                    // fallback 4 min
  ];
  assert.equal(estimateSetlistMinutes({ items: [{ songId: "s1" }, { songId: "s2" }, { songId: "s3" }] }, songs), 9);
  assert.equal(estimateSetlistMinutes({ items: [{ songId: "missing" }] }, songs), 0);
  assert.equal(estimateSetlistMinutes({ items: [] }, songs), 0);

  const refNow = new Date(2027, 0, 10, 12, 0, 0).getTime(); // Sun, Jan 10, 2027 12:00 local
  assert.equal(formatEventDate("2027-01-10", refNow), "Sun, Jan 10");
  assert.equal(formatEventDate("2027-01-10T09:30", refNow), "Sun, Jan 10 · 9:30 AM");
  assert.equal(formatEventDate("2028-01-10", refNow), "Mon, Jan 10, 2028");
  assert.equal(formatEventDate("bad", refNow), "");

  assert.equal(isUpcomingEvent("2027-01-10", refNow), true, "today date-only is still upcoming");
  assert.equal(isUpcomingEvent("2027-01-11", refNow), true);
  assert.equal(isUpcomingEvent("2027-01-09", refNow), false);
  assert.equal(isUpcomingEvent("2027-01-10T14:00", refNow), true);
  assert.equal(isUpcomingEvent("2027-01-10T09:00", refNow), false);
  assert.equal(isUpcomingEvent("", refNow), false);
});

test("v8.3.0 router: /setlists/<id>, /favorites, /shared, /trash, /q/<code>, and PAGE_META.play copy", async () => {
  const R = await import("../js/router.js");

  assert.deepEqual(R.parsePath("/setlists"), { view: "songs", slug: "", sub: "setlists", stage: false, raw: "" });
  assert.deepEqual(R.parsePath("/setlists/set-abc123"), { view: "setlists", slug: "set-abc123", sub: "", stage: false, raw: "set-abc123" });
  assert.deepEqual(R.parsePath("/favorites"), { view: "songs", slug: "", sub: "favorites", stage: false, raw: "" });
  assert.deepEqual(R.parsePath("/shared"), { view: "songs", slug: "", sub: "shared", stage: false, raw: "" });
  assert.deepEqual(R.parsePath("/trash"), { view: "songs", slug: "", sub: "trash", stage: false, raw: "" });
  assert.deepEqual(R.parsePath("/q/ABCDEF23"), { view: "q", slug: "", sub: "", stage: false, raw: "ABCDEF23" });

  assert.equal(R.buildPath({ view: "setlists", slug: "set-abc123" }), "/setlists/set-abc123");
  assert.equal(R.buildPath({ view: "setlists" }), "/setlists");
  assert.equal(R.buildPath({ view: "songs", sub: "setlists" }), "/setlists");
  assert.equal(R.buildPath({ view: "songs", sub: "favorites" }), "/favorites");
  assert.equal(R.buildPath({ view: "songs", sub: "shared" }), "/shared");
  assert.equal(R.buildPath({ view: "songs", sub: "trash" }), "/trash");

  assert.ok(!/drum beats|pads/i.test(R.PAGE_META.play[1]), "PAGE_META.play removes drum beats & pads drift");
});
