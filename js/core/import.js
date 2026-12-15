// @ts-check
// Reading a chord chart out of a web page. Pure text work with no DOM, so the same code
// runs in the server function (api/import.js) and in tests.

/** Largest chart passed on, in characters. */
export const MAX_CHART = 20000;

const CHORD = /^[A-G][#b♯♭]?(?:maj|min|dim|aug|sus|add|m|M|MAJ|MIN|DIM|AUG|SUS|ADD)?\d*(?:(?:sus|add|maj|min|dim|aug|SUS|ADD|MAJ|MIN|DIM|AUG|[#b♯♭+-])\d*)*(?:\([^)\s]*\))*(?:\/[A-G][#b♯♭]?(?:m|min|maj|dim|aug|sus|\d)*)?\/*$/i;
const CHORD_TOKEN_CASE = /^[A-G][#b♯♭]?(?:[Mm]aj|M|[Mm]in|m|-|[Dd]im|°|o|[Aa]ug|\+|[Ss]us|[Aa]dd|[Dd]om|ø|Δ|MAJ|MIN|DIM|AUG|SUS|ADD)?\d*(?:(?:[Mm]aj|M|[Mm]in|m|[Ss]us|[Aa]dd|[Dd]im|[Aa]ug|[Nn]o|[Oo]mit|MAJ|MIN|SUS|ADD|DIM|AUG)\d*|(?<=6)\/9|[#b♯♭+-]\d*)*(?:\([^)\s]*\))*(?:\/[A-Ga-g](?:#|b|♯|♭)?(?:m|min|maj|dim|aug|sus|\d)*)?\/*$/;
const MARK = /^(?:[|/\\\-–—.%:]+|\(?\s*(?:hold|stop|pause|break|build|let\s+ring|ring\s+out|mute|fade(?:\s+out)?|rit|nc|n\.c\.|repeat|rpt|fine|x?\s?\d+x?)\s*\)?)$/i;
const SECTION = /^\[?\s*(?:intro|introd(?:u[cç][aã]o|ucción)?|verse|verso|estrofe|estrofa|stanza|pre[- ]?chorus|pr[eé][- ]?(?:refr[aã]o|coro)|chorus|refr[aã]o|coro|koro|bridge|ponte|puente|tulalay|interlude|interl[uú]dio|instrumental|solo|outro|final|tag|ending|refrain|hook|vamp|coda)\b[^\]]{0,24}\]?\s*:?$/i;

/** Strip ASCII tabs, beat-count grids (|1---2---3---4---|), chord-voicing legends (G: 320003), tunings, and tab-site UI noise. @param {string} text */
export function stripAsciiTabLines(text) {
  const isTab = (/** @type {string} */ l) => /^\s*[eBGDAEagACT]\d?\s*[|:][-0-9hpb/\\~xs^v()|]{4,}/i.test(l);
  const isBeatGrid = (/** @type {string} */ l) => /^\s*[|:\-0-9.&+\/\s]{6,}\s*$/.test(l) && /\d/.test(l) && !/[b-df-zA-Z]/.test(l) && (/[-]{2,}/.test(l) || /\|/.test(l));
  const isVoicing = (/** @type {string} */ l) => /^\s*(?:[A-G][#b]?(?:m|maj|min|dim|aug|sus|add|\d)*(?:\/[A-G][#b]?)?(?:\s*[:=\-(]\s*|\s+)[xX0-9]{4,6}\)?(?:[,;\s]+|$))+$/i.test(l) && /[xX0-9]{4,6}/.test(l);
  const isTuning = (/** @type {string} */ l) => /^\s*(?:standard\s+tuning|tuning\s*:|afina[cç][aã]o\s*:)\s*.*$/i.test(l) && l.length <= 60;
  const isUiNoise = (/** @type {string} */ l) => /^\s*(?:transpose|autoscroll|print(?:\s+page)?|simplify(?:\s+chords)?|report\s+bad\s+tab|font\s+size|strumming(?:\s+pattern)?|difficulty\s*:.*|capo\s+toggle|share\s+tab|add\s+to\s+favorites?|official\s+tab|chord\s+diagrams?)\s*$/i.test(l);
  const lines = String(text || "").split("\n");
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (isTab(l) || isBeatGrid(l) || isVoicing(l) || isTuning(l) || isUiNoise(l)) continue;
    // Drop a lone chord name (like "G7" above a G7 tab box) when the very next line is an ASCII tab string
    if (isTab(lines[i + 1] || "") && chordsIn(l).count === 1 && l.trim().split(/\s+/).length === 1) continue;
    out.push(l);
  }
  return out.join("\n");
}

/** Check whether a raw token (possibly with rhythm slashes or hyphenated chords like "Bm///-" or "G-D") is a valid chord. @param {string} raw */
function isChordTok(raw) {
  const clean = raw.replace(/^[|()[\]\-–—]+|[|()[\]\-–—]+$/g, "");
  if (CHORD_TOKEN_CASE.test(clean)) return true;
  if (/[-–—]/.test(raw)) {
    const parts = raw.split(/[-–—]+/).filter(Boolean);
    return parts.length >= 2 && parts.every((p) => MARK.test(p) || CHORD_TOKEN_CASE.test(p.replace(/^[|()[\]]+|[|()[\]]+$/g, "")));
  }
  return false;
}

/** How many chords a line holds, and whether it is a chord line (mostly chords) or has inline [G] chords. @param {string} line */
export function chordsIn(line) {
  const inline = (line.match(/\[[A-G][^\]\s]{0,14}\]/g) || []).filter((x) => CHORD.test(x.slice(1, -1)) && CHORD_TOKEN_CASE.test(x.slice(1, -1))).length;
  let t = line.trim().replace(/^\[?(?:intro|outro|interlude|instrumental|verse|chorus|pre-?chorus|bridge|tag|koro|coro)(?:\s+\d+)?\]?:\s+/i, "");
  const words = (t.match(/\S*\([^)]*\)\S*|\S+/g) || []).filter(Boolean);
  const real = words.filter((w) => !MARK.test(w));
  const chords = real.filter(isChordTok).length;
  const chordLine = chords > 0 && chords >= real.length * 0.6;
  return { count: chordLine ? chords : inline, chordLine, inline: inline > 0 };
}

const ENT = /** @type {Record<string, string>} */ ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", sharp: "♯", flat: "♭", copy: "©" });
/** @param {string} s */
export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ";
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}

/** HTML to text. Spaces inside a line are kept: they are what lines a chord up over its word. @param {string} html */
export function htmlToText(html) {
  return decodeEntities(String(html)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|template|iframe|head|nav|footer|form|button|select)\b[\s\S]*?<\/\1\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/span\s*>(?=\s*<span\b[^>]*?(?:\bjs-tab-row\b|display\s*:\s*block))/gi, "\n")
    .replace(/<\/(?:td|th)\s*>/gi, "  ")
    .replace(/<\/(p|div|li|tr|h[1-6]|pre|section|article|blockquote)\s*>/gi, "\n")
    // An opening block tag starts a new line only if one has not just been started (</div><div> is one break, not two).
    .replace(/<(p|div|li|tr|h[1-6]|pre|section|article|blockquote)\b[^>]*>/gi, "\u0001")
    .replace(/<([a-z]+)\b[^>]*data-(?:chord|name)=["']([A-G][^"']{0,10})["'][^>]*>\s*<\/\1>/gi, "$2")
    .replace(/<[^>]*>/g, ""))
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\r\n?/g, "\n").replace(/\n?[ \t]*\u0001/g, "\n").replace(/\t/g, "    ").replace(/[ ]+$/gm, "");
}

/** @param {string} html @param {string} name */
const metaContent = (html, name) => {
  const tag = (html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, "i")) || [""])[0];
  return decodeEntities((tag.match(/content=["']([^"']*)["']/i) || ["", ""])[1]).trim();
};

/**
 * Title and artist from a page's title. "Song – Artist chords | Site" becomes { title: "Song", artist: "Artist" }.
 * @param {string} raw
 */
export function splitTitle(raw) {
  let s = String(raw || "").replace(/\s+/g, " ").trim();
  s = s.split(/\s+[|•·»]\s+|\s+@\s+/)[0];
  s = s.replace(/\s+[–—-]\s+(?:cifra\s+club|ultimate[- ]guitar(?:\.com)?|chordie|e-?chords|azchords|guitaretab|lacuerda|worshiptogether|praisecharts|essential\s*worship|chordify|ukutabs|tabs4acoustic|worshipchords)\s*$/i, "");
  s = s.replace(/\s*:\s*(?:acordes|letras(?:\s+y\s+acordes)?|chords|tabs?)\s*$/i, "");
  s = s.replace(/\s*[([]?\b(?:ver(?:sion)?\.?\s*#?\d+)\b[)\]]?/gi, "");
  s = s.replace(/\s+(?:for\s+guitar(?:\s+and\s+ukulele)?|for\s+ukulele)\b/gi, "");
  s = s.replace(/\s*[([]?\b(?:guitar\s+)?(?:chords?(?:\s+(?:and|&|with)\s+lyrics)?|lyrics(?:\s+(?:and|&|with)\s+chords)?|tabs?|chord\s+chart|ukulele\s+chords)\b[)\]]?\s*(?:ver(?:sion)?\.?\s*#?\d+)?\s*$/i, "").replace(/[\s–—:-]+$/, "").trim();
  let title = s, artist = "";
  const by = s.match(/^(.+?)\s+by\s+(.+)$/i);
  const dash = s.match(/^(.+?)\s+[–—-]\s+(.+)$/);
  const comma = !by && !dash ? s.match(/^([A-Z0-9\s'’"“”!?.-]{3,}),\s+([A-Z][A-Za-z0-9\s.'’-]+)$/) : null;
  if (by) { title = by[1]; artist = by[2]; } else if (dash) { title = dash[1]; artist = dash[2]; } else if (comma) { title = comma[1]; artist = comma[2]; }
  const clean = (/** @type {string} */ x) => x
    .replace(/\s*[([]?\b(?:ver(?:sion)?\.?\s*#?\d+)\b[)\]]?/gi, "")
    .replace(/\s+(?:guitar\s+|ukulele\s+)?(?:chords?|lyrics|tabs?)(?:\s+(?:and|&|with)\s+(?:chords?|lyrics))?\s*$/i, "")
    .replace(/^["“'‘]+|["”'’]+$/g, "").trim().slice(0, 120);
  title = clean(title);
  artist = clean(artist);
  if (/^[A-Z0-9\s'’-]{4,}$/.test(title) && /[A-Z]/.test(title)) {
    title = title.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  return { title, artist };
}

/**
 * The part of some text that is the chart: from the first chord line or section name to the
 * last, dropping menus and footers around it. Null when there are too few chords to be a chart.
 * @param {string} text
 */
export function chartWindow(text) {
  text = stripAsciiTabLines(text);
  // A page that puts every line in its own paragraph comes out double-spaced; close it up so chords sit on their words.
  const filled = (text.match(/^.*\S.*$/gm) || []).length;
  const gaps = (text.match(/\S[^\n]*\n[ ]*\n(?=[ ]*\S)/g) || []).length;
  if (filled > 3 && gaps >= filled * 0.7) text = text.replace(/\n[ ]*\n/g, "\n");
  const lines = text.split("\n");
  const marks = lines.map((l) => { const c = chordsIn(l); return { chord: c.count > 0, n: c.count, section: SECTION.test(l.trim()) }; });
  // Find the densest stretch: lines far from any chord line (more than 12 lines away) end the chart.
  let best = { from: -1, to: -1, n: 0 };
  let cur = { from: -1, to: -1, n: 0 };
  for (let i = 0; i < lines.length; i++) {
    if (!marks[i].chord) continue;
    if (cur.from < 0 || i - cur.to > 12) { if (cur.n > best.n) best = cur; cur = { from: i, to: i, n: 0 }; }
    cur.to = i; cur.n += marks[i].n;
  }
  if (cur.n > best.n) best = cur;
  // A real chart has several chord lines; one stray "A" or a paid preview is not a chart.
  const chordLines = marks.slice(Math.max(0, best.from), best.to + 1).filter((m) => m.chord).length;
  if (best.n < 4 || chordLines < 2) return null;
  let from = best.from;
  // A section name or capo/key line just above the first chord line belongs to the chart.
  for (let i = best.from - 1; i >= Math.max(0, best.from - 8); i--) {
    const t = lines[i].trim();
    if (marks[i].section || /^(?:capo|capotraste|key|tom|tonalidad|tempo|bpm|tuning)\b/i.test(t)) from = i; else if (t) break;
  }
  let to = best.to;
  // The words under the last chord line.
  if (marks[best.to] && !/\[[A-G]/.test(lines[best.to]) && lines[best.to + 1]?.trim() && lines[best.to + 1].trim().length < 120) to = best.to + 1;
  // Collapse blank lines that separate a chord-only line from its lyric line immediately below.
  const sliced = lines.slice(from, to + 1);
  const joined = [];
  for (let i = 0; i < sliced.length; i++) {
    const curLine = sliced[i];
    if (!curLine.trim() && joined.length > 0 && i + 1 < sliced.length) {
      const prevC = chordsIn(joined[joined.length - 1]);
      const nextLine = sliced[i + 1];
      const nextC = chordsIn(nextLine);
      if (prevC.chordLine && !prevC.inline && nextLine.trim() && !nextC.chordLine && !SECTION.test(nextLine.trim())) {
        continue;
      }
    }
    joined.push(curLine);
  }
  const out = joined.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return out.slice(0, MAX_CHART);
}

/** Recursively extract embedded ChordPro / chart strings or chord timelines from __NEXT_DATA__ / JSON script blocks. @param {string} src */
function extractEmbeddedJsonChart(src) {
  const scripts = [...src.matchAll(/<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const sc of scripts) {
    try {
      const root = JSON.parse(sc[1]);
      /** @type {{ obj: any, d: number }[]} */
      const stack = [{ obj: root, d: 0 }];
      let title = "", artist = "", key = "", capo = 0, bpm = 0;
      let rawText = "";
      while (stack.length) {
        const cur = stack.pop();
        if (!cur || !cur.obj || typeof cur.obj !== "object" || cur.d > 10) continue;
        const o = cur.obj;
        if (!Array.isArray(o)) {
          if (!title && typeof o.title === "string" && o.title.length < 120) title = o.title.trim();
          if (!title && typeof o.songName === "string") title = o.songName.trim();
          if (!artist && typeof (o.artistName || o.artist) === "string") artist = String(o.artistName || o.artist).trim();
          if (!key && typeof (o.defaultKey || o.originalKey || o.key) === "string") key = String(o.defaultKey || o.originalKey || o.key).trim();
          if (!capo && Number(o.capo) > 0 && Number(o.capo) <= 11) capo = Math.round(Number(o.capo));
          if (!bpm && Number(o.tempo || o.bpm) >= 30 && Number(o.tempo || o.bpm) <= 300) bpm = Math.round(Number(o.tempo || o.bpm));
          for (const k of ["chordpro", "chordPro", "chordsContent", "chordChart", "chords_text", "chartText"]) {
            if (typeof o[k] === "string" && o[k].length > 30) { rawText = o[k]; break; }
          }
          if (rawText) break;
          if (Array.isArray(o.chords) && o.chords.length >= 6 && o.chords.every((x) => x && typeof x.chord === "string")) {
            const seq = o.chords.map((x) => String(x.chord).trim()).filter(isChordTok);
            if (seq.length >= 6) {
              const rows = [];
              for (let i = 0; i < seq.length; i += 4) rows.push(seq.slice(i, i + 4).join("   "));
              rawText = rows.join("\n");
              break;
            }
          }
          for (const v of Object.values(o)) if (v && typeof v === "object") stack.push({ obj: v, d: cur.d + 1 });
        } else {
          for (const v of o) if (v && typeof v === "object") stack.push({ obj: v, d: cur.d + 1 });
        }
      }
      if (rawText) {
        const meta = [];
        if (key && /^[A-G][#b]?(?:m|min|minor|maj|major)?$/i.test(key)) meta.push(`Key: ${key}`);
        if (capo) meta.push(`Capo ${capo}`);
        if (bpm) meta.push(`Tempo: ${bpm}`);
        const text = chartWindow([...meta, rawText].join("\n"));
        if (text) return { title, artist, text };
      }
    } catch { /* ignore malformed JSON */ }
  }
  return null;
}

/**
 * Read a chart out of a fetched page.
 * @param {string} body the page (HTML or plain text)
 * @param {string} [type] its content type
 * @returns {{ title: string, artist: string, text: string }|null}
 */
export function extractChart(body, type = "text/html") {
  const src = String(body || "");
  if (!/html/i.test(type) && !/<(?:html|body|pre|div|p)\b/i.test(src)) {
    const text = chartWindow(src.replace(/\r\n?/g, "\n"));
    return text ? { title: "", artist: "", text } : null;
  }
  const h1Match = (src.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || ["", ""])[1];
  const h1Text = decodeEntities(h1Match.replace(/<[^>]*>/g, " ")).replace(/\s{2,}/g, " – ").trim();
  let rawTitle = (metaContent(src, "og:title") || decodeEntities((src.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || ["", ""])[1]) || h1Text).trim();
  if (/^(?:tabs?\s+and\s+guitar\s+tablature|chordie\b|ultimate[- ]guitar\b)/i.test(rawTitle) && h1Text) rawTitle = h1Text;
  const head = splitTitle(rawTitle);
  if (!head.artist) {
    const metaArt = metaContent(src, "music:musician_description") || metaContent(src, "author") || decodeEntities((
      src.match(/["']artistName["']\s*:\s*["']([^"']+)["']/i)
      || src.match(/Writer\(s\)\s*:\s*<\/strong>\s*([\s\S]*?)<\/div>/i)
      || src.match(/<a[^>]+href=["'][^"']*\/(?:artist|band|songwriter|songartist|writer)s?\/[^"']*["'][^>]*>([\s\S]*?)<\/a>/i)
      || ["", ""]
    )[1].replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
    if (metaArt && metaArt.length < 80 && !/^(?:worshiptogether|ultimate|chordie|cifra|chordify|praisecharts)/i.test(metaArt)) head.artist = metaArt;
  }

  // 1. Ultimate-Guitar .js-store JSON payload ([tab] + [ch]Chord[/ch] markup)
  const ugMatch = src.match(/class=["']js-store["'][^>]+data-content=["']([^"']+)["']/i) || src.match(/data-content=["']([^"']+)["'][^>]+class=["']js-store["']/i);
  if (ugMatch) {
    try {
      const json = JSON.parse(decodeEntities(ugMatch[1]));
      const pageData = json?.store?.page?.data;
      const wikiContent = pageData?.tab_view?.wiki_tab?.content;
      if (typeof wikiContent === "string" && wikiContent.trim()) {
        const cleanedUg = wikiContent
          .replace(/\r\n?/g, "\n")
          .replace(/\[\/?tab\]/gi, "")
          .replace(/\[ch\]([\s\S]*?)\[\/ch\]/gi, "$1");
        const metaLines = [];
        if (pageData?.tab?.tonality_name) metaLines.push(`Key: ${pageData.tab.tonality_name}`);
        if (pageData?.tab_view?.meta?.capo) metaLines.push(`Capo ${pageData.tab_view.meta.capo}`);
        const text = chartWindow([...metaLines, cleanedUg].join("\n"));
        if (text) {
          return {
            title: String(pageData?.tab?.song_name || head.title || "").trim(),
            artist: String(pageData?.tab?.artist_name || head.artist || "").trim(),
            text
          };
        }
      }
    } catch { /* fall through to HTML extraction */ }
  }

  // 2. Segmented ChordPro HTML (WorshipTogether / SongSelect .chord-pro-line > .chord-pro-segment)
  if (/class=["'][^"']*chord-pro-line/i.test(src)) {
    const lineBlocks = src.split(/<div[^>]+class=["'][^"']*chord-pro-line[^"']*["'][^>]*>/i).slice(1);
    const wtLines = [];
    for (const rawBlock of lineBlocks) {
      const block = rawBlock.split(/<div[^>]+class=["'][^"']*(?:chord-pro-disp|song-taxonomy|ccm-custom)/i)[0];
      const segs = block.split(/<div[^>]+class=["'][^"']*chord-pro-segment[^"']*["'][^>]*>/i).slice(1);
      let chordRow = "";
      let lyricRow = "";
      for (const seg of segs) {
        const note = decodeEntities((seg.match(/class=["'][^"']*chord-pro-note[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || ["", ""])[1].replace(/<[^>]*>/g, "")).trim();
        const lyrRaw = decodeEntities((seg.match(/class=["'][^"']*chord-pro-lyric[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || ["", ""])[1].replace(/<[^>]*>/g, "")).replace(/[\r\n]+/g, "");
        const col = Math.max(chordRow.length + (chordRow && note ? 1 : 0), lyricRow.length);
        if (note) chordRow = chordRow.padEnd(col, " ") + note;
        if (lyrRaw) lyricRow = lyricRow.padEnd(col, " ") + lyrRaw;
      }
      if (chordRow.trim()) wtLines.push(chordRow.replace(/\s+$/, ""));
      if (lyricRow.trim()) wtLines.push(lyricRow.replace(/\s+$/, ""));
    }
    const wtText = chartWindow(wtLines.join("\n"));
    if (wtText) return { ...head, text: wtText };
  }

  // 2b. Next.js / ChordPro JSON embedded payloads (WorshipChords, MultiTracks, EssentialWorship, PraiseCharts, Chordify)
  const embedded = extractEmbeddedJsonChart(src);
  if (embedded) {
    return {
      title: embedded.title || head.title,
      artist: embedded.artist || head.artist,
      text: embedded.text
    };
  }

  // 3. A <pre> block (UG plain, CifraClub, LaCuerda, E-Chords, AZChords, Ukutabs). Take the one with the most chords.
  /** @type {{ text: string, n: number }|null} */
  let best = null;
  for (const m of src.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi)) {
    const text = htmlToText(m[1].replace(/<br\s*\/?>/gi, "\n"));
    const n = text.split("\n").reduce((sum, l) => sum + chordsIn(l).count, 0);
    if (!best || n > best.n) best = { text, n };
  }
  const fromPre = best && best.n >= 3 ? chartWindow(best.text) : null;
  const text = fromPre || chartWindow(htmlToText((src.match(/<body\b[^>]*>([\s\S]*)<\/body\s*>/i) || ["", src])[1]));
  return text ? { ...head, text } : null;
}

/**
 * A web address Sonata may fetch: https, a normal host name, no login, no odd port.
 * (The server function also checks the address the name resolves to.)
 * @param {string} raw @returns {URL|null}
 */
export function publicUrl(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { return null; }
  if (u.protocol === "http:") u.protocol = "https:";
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || host.length > 253 || /^[\d.]+$/.test(host) || host.startsWith("[") || /^0x/i.test(host)) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|corp|intranet|test|invalid|example|onion)$/.test(host)) return null;
  return u;
}

function privateV4(a, b, c) {
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113);
}

/** True for loopback, private, link-local and other addresses that are not the public internet. @param {string} ip */
export function privateAddress(ip) {
  let s = String(ip || "").trim().toLowerCase();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const zone = s.indexOf("%");
  if (zone !== -1) s = s.slice(0, zone);
  const v4 = s.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b, c, d] = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
    if (a > 255 || b > 255 || c > 255 || d > 255) return true;
    return privateV4(a, b, c);
  }
  if (!s.includes(":")) return true;
  // Normalize trailing dotted IPv4 in IPv6 (e.g. ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1)
  const lastColon = s.lastIndexOf(":");
  const tail = s.slice(lastColon + 1);
  if (tail.includes(".")) {
    const m = tail.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (!m) return true;
    const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (a > 255 || b > 255 || c > 255 || d > 255) return true;
    s = `${s.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return true;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return true;
  const parts = [...left, ...Array(missing).fill("0"), ...right];
  if (parts.length !== 8 || parts.some((p) => !/^[0-9a-f]{1,4}$/.test(p))) return true;
  const g = parts.map((p) => parseInt(p, 16));
  // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && (g[5] === 0xffff || (g[5] === 0 && (g[6] !== 0 || g[7] > 1)))) {
    return privateV4(g[6] >> 8, g[6] & 0xff, g[7] >> 8);
  }
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] <= 1) return true; // :: and ::1
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) return true; // 64:ff9b::/96
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64
  return false;
}

/** One web link alone (or a short mobile share snippet wrapping one public URL): the case where Sonata reads the page. @param {string} text */
export function loneLink(text) {
  const t = String(text || "").trim();
  if (!t || /(\?s=|\/q\/|\/share\/)/i.test(t)) return "";
  if (/^https?:\/\/\S+$/i.test(t)) return publicUrl(t) ? t : "";
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 4 || lines.some((l) => chordsIn(l).count > 0)) return "";
  const urls = t.match(/https?:\/\/[^\s<>"']+/gi) || [];
  if (urls.length !== 1) return "";
  const cleaned = urls[0].replace(/[.,;!?)\]]+$/, "");
  return publicUrl(cleaned) ? cleaned : "";
}

/**
 * Parse a YouTube URL (watch, shorts, live, youtu.be, music.youtube.com).
 * @param {string} raw
 * @returns {{ videoId: string, canonicalUrl: string } | null}
 */
export function parseYoutubeUrl(raw) {
  const u = publicUrl(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  let id = "";
  if (host === "youtu.be") {
    id = u.pathname.split("/").filter(Boolean)[0] || "";
  } else if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
    const segs = u.pathname.split("/").filter(Boolean);
    if (segs[0] === "watch" || u.searchParams.has("v")) {
      id = u.searchParams.get("v") || "";
    } else if (segs[0] === "shorts" || segs[0] === "live" || segs[0] === "embed") {
      id = segs[1] || "";
    }
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  return { videoId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}` };
}

/**
 * Clean a YouTube video title and channel name into a song title + artist.
 * @param {string} rawTitle
 * @param {string} [rawAuthor]
 * @returns {{ title: string, artist: string }}
 */
export function cleanYoutubeMeta(rawTitle, rawAuthor = "") {
  let artist = String(rawAuthor || "")
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/\s*(?:Official(?:\s+Channel|\s+Artist\s+Channel)?|VEVO|Music\s+Channel|Channel|TV)$/i, "")
    .trim();

  const NOISE_PAREN = /\s*[\(\[](?:[^)\]]*\b(?:official|lyric(?:s|\s+video)?|music\s+video|audio|visualizer|remaster(?:ed)?|4k|hd|hq|live(?:\s+at|\s+from|\s+worship|\s+performance|\s+session)?|acoustic(?:\s+version|\s+session)?|cover|chord(?:s|\s+chart)?|tutorial|playthrough|karaoke|instrumental|spontaneous|performance\s+video|with\s+lyrics|tagalog|english|feat\.?|ft\.?)\b[^)\]]*)[\)\]]/gi;

  let title = String(rawTitle || "")
    .replace(NOISE_PAREN, "")
    .replace(/\s*(?:\||•|\/\/)\s*[^|•]+$/, "")
    .replace(/\s+\b(?:ft\.?|feat\.?)\s+[^-–—(|[\]]+$/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  const dash = title.match(/^(.{2,70}?)\s+[-–—]\s+(.{2,100})$/);
  if (dash) {
    const left = dash[1].trim();
    const right = dash[2].trim();
    const norm = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const aNorm = norm(artist);
    const lNorm = norm(left);
    const rNorm = norm(right);
    const leftMatchesAuthor = Boolean(aNorm && lNorm && (aNorm.includes(lNorm) || lNorm.includes(aNorm)));
    const rightMatchesAuthor = Boolean(aNorm && rNorm && (aNorm.includes(rNorm) || rNorm.includes(aNorm)));
    if (rightMatchesAuthor && !leftMatchesAuthor) {
      title = left;
      artist = right;
    } else {
      artist = left;
      title = right;
    }
  }

  // Strip any leftover noise parens after dash-splitting and surrounding quotes
  title = title
    .replace(NOISE_PAREN, "")
    .replace(/^["“'‘]+|["”'’]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  artist = artist.replace(/^["“'‘]+|["”'’]+$/g, "").trim();

  return { title: title || "Untitled", artist };
}

/**
 * Score and pick the most accurate Ultimate-Guitar Chords URLs from a search `.js-store` HTML page.
 * @param {string} searchHtml
 * @param {string} targetTitle
 * @param {string} [targetArtist]
 * @returns {string[]}
 */
export function extractUgSearchChordUrls(searchHtml, targetTitle, targetArtist = "") {
  const m = String(searchHtml || "").match(/class=["']js-store["'][^>]+data-content=["']([^"']+)["']/i)
    || String(searchHtml || "").match(/data-content=["']([^"']+)["'][^>]+class=["']js-store["']/i);
  if (!m) return [];
  /** @type {any[]} */
  let results = [];
  try {
    const json = JSON.parse(decodeEntities(m[1]));
    results = json?.store?.page?.data?.results || [];
  } catch { return []; }
  if (!Array.isArray(results)) return [];

  const words = (/** @type {string} */ s) => String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const tWords = words(targetTitle);
  const aWords = words(targetArtist);
  if (!tWords.length) return [];

  const overlap = (/** @type {string[]} */ a, /** @type {string[]} */ b) => {
    if (!a.length || !b.length) return 0;
    const setB = new Set(b);
    const hits = a.filter((w) => setB.has(w)).length;
    return hits / Math.max(a.length, b.length);
  };

  const scored = [];
  for (const r of results) {
    if (!r || r.type !== "Chords" || r.marketing_type || typeof r.tab_url !== "string") continue;
    if (!/^https:\/\/tabs\.ultimate-guitar\.com\/tab\//i.test(r.tab_url)) continue;
    const sWords = words(r.song_name || "");
    const titleSim = overlap(tWords, sWords);
    const subMatch = sWords.join(" ").includes(tWords.join(" ")) || tWords.join(" ").includes(sWords.join(" "));
    if (titleSim < 0.5 && !subMatch) continue;
    const artSim = aWords.length ? overlap(aWords, words(r.artist_name || "")) : 0.5;
    if (aWords.length && artSim === 0 && titleSim < 0.85) continue;
    const votes = Math.max(0, Number(r.votes) || 0);
    const rating = Math.max(0, Math.min(5, Number(r.rating) || 3.8));
    const popScore = Math.log10(votes + 2) * (rating / 5) * 1.6;
    const score = titleSim * 4 + artSim * 3 + popScore;
    scored.push({ url: r.tab_url, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return [...new Set(scored.map((x) => x.url))].slice(0, 2);
}

/**
 * Classify and format raw or LRC lyrics into clean, timestamp-free Sonata sections
 * (`## Intro`, `## Verse 1`, `## Pre-Chorus`, `## Chorus`, `## Bridge`, `## Outro`).
 * @param {string} rawLyrics
 * @param {string} [songTitle]
 * @returns {string}
 */
export function classifyLyricSections(rawLyrics, songTitle = "") {
  const stripped = String(rawLyrics || "")
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\][ \t]*/gm, "")
    .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, "")
    .replace(/[ \t]+$/gm, "")
    .trim();
  if (!stripped) return "";

  const rawLines = stripped.split("\n");
  const SEC_RE = /^\s*(?:#+\s*|[\[(]\s*)?(intro|verse|verso|stanza|pre[- ]?chorus|post[- ]?chorus|chorus|koro|coro|refrain|bridge|tulalay|interlude|instrumental|solo|outro|tag|ending|coda|hook|vamp)(?:\s+(\d+|[ivx]+))?(?:\s*[\(\[]\d{1,2}:\d{2}[\)\]])?\s*[\])]?\s*:?\s*$/i;

  const titleCap = (/** @type {string} */ s) => s.replace(/\b(pre|post)\s+(chorus)\b/gi, "$1-$2")
    .split(" ").map((w) => w.split("-").map((p) => (p ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p)).join("-")).join(" ");

  // Case 1: Lyrics already include explicit section headers
  const explicitHits = rawLines.filter((l) => SEC_RE.test(l.trim())).length;
  if (explicitHits >= 2) {
    const out = [];
    for (const line of rawLines) {
      const m = line.trim().match(SEC_RE);
      if (m) {
        const lbl = titleCap(`${m[1]}${m[2] ? ` ${m[2]}` : ""}`);
        if (out.length && out[out.length - 1] !== "") out.push("");
        out.push(`## ${lbl}`);
      } else if (!line.trim()) {
        if (out.length && out[out.length - 1] !== "" && !out[out.length - 1].startsWith("## ")) out.push("");
      } else {
        out.push(line.trim());
      }
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  // Case 2: Unlabeled stanzas — infer musical form from repetition, hook/title density & position
  let stanzas = stripped.split(/\n{2,}/).map((s) => s.split("\n").map((l) => l.trim()).filter(Boolean)).filter((s) => s.length > 0);
  if (stanzas.length === 1 && stanzas[0].length >= 8) {
    const all = stanzas[0];
    stanzas = [];
    for (let i = 0; i < all.length; i += 4) stanzas.push(all.slice(i, i + 4));
  }

  const normLine = (/** @type {string} */ l) => l.toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
  const normTitle = normLine(songTitle);

  const stanzaSim = (/** @type {string[]} */ a, /** @type {string[]} */ b) => {
    const wa = new Set(a.map(normLine).join(" ").split(" ").filter((w) => w.length > 1));
    const wb = new Set(b.map(normLine).join(" ").split(" ").filter((w) => w.length > 1));
    if (!wa.size || !wb.size) return 0;
    let inter = 0;
    for (const w of wa) if (wb.has(w)) inter++;
    return inter / Math.min(wa.size, wb.size);
  };

  // Group similar stanzas into clusters
  /** @type {number[]} */
  const clusterOf = new Array(stanzas.length).fill(-1);
  /** @type {number[][]} */
  const clusters = [];
  for (let i = 0; i < stanzas.length; i++) {
    if (clusterOf[i] >= 0) continue;
    const cid = clusters.length;
    clusterOf[i] = cid;
    const members = [i];
    for (let j = i + 1; j < stanzas.length; j++) {
      if (clusterOf[j] < 0 && stanzaSim(stanzas[i], stanzas[j]) >= 0.68) {
        clusterOf[j] = cid;
        members.push(j);
      }
    }
    clusters.push(members);
  }

  // Pick the primary Chorus cluster (repeats >= 2 times, or strong title hook)
  let chorusCluster = -1;
  let bestChorusScore = 0;
  for (let cid = 0; cid < clusters.length; cid++) {
    const idxs = clusters[cid];
    const sample = stanzas[idxs[0]];
    const normLines = sample.map(normLine).filter(Boolean);
    const uniqueLines = new Set(normLines).size;
    const internalRep = normLines.length > uniqueLines ? (normLines.length - uniqueLines) * 0.8 : 0;
    const titleHits = normTitle && normTitle.length >= 4
      ? normLines.filter((l) => l.includes(normTitle)).length
      : 0;
    if (idxs.length >= 2 || titleHits >= 2) {
      const score = idxs.length * 3 + titleHits * 1.5 + internalRep + (sample.length >= 3 ? 1 : 0);
      if (score > bestChorusScore) {
        bestChorusScore = score;
        chorusCluster = cid;
      }
    }
  }

  // Detect Pre-Chorus cluster: short (2-3 line) stanza appearing right before Chorus
  const preChorusClusters = new Set();
  if (chorusCluster >= 0) {
    /** @type {Map<number, number>} */
    const beforeCounts = new Map();
    for (const cIdx of clusters[chorusCluster]) {
      if (cIdx > 0) {
        const prevCid = clusterOf[cIdx - 1];
        if (prevCid !== chorusCluster && stanzas[cIdx - 1].length <= 3) {
          beforeCounts.set(prevCid, (beforeCounts.get(prevCid) || 0) + 1);
        }
      }
    }
    for (const [cid, cnt] of beforeCounts) {
      if (cnt >= 2 || (clusters[cid].length === 1 && stanzas[clusters[cid][0]].length === 2 && clusters[cid][0] >= 1 && stanzas[clusters[cid][0] - 1]?.length >= 4)) {
        preChorusClusters.add(cid);
      }
    }
    // Also catch a 2-line setup stanza right before Chorus even if words differ slightly (e.g. Verse -> 2-line Pre-Chorus -> Chorus)
    for (const cIdx of clusters[chorusCluster]) {
      if (cIdx >= 2 && stanzas[cIdx - 1].length === 2 && stanzas[cIdx - 2].length >= 4 && clusterOf[cIdx - 2] !== chorusCluster) {
        preChorusClusters.add(clusterOf[cIdx - 1]);
      }
    }
  }

  const isVocalise = (/** @type {string[]} */ s) => s.length <= 4 && s.every((l) => /^[\(\[]?(?:ooh+|oh+|ah+|la+|na+|yeah+|mm+|whoa+|instrumental|music)\b/i.test(l) || /^\(.*\)$/.test(l));
  const firstChorusAt = chorusCluster >= 0 ? clusters[chorusCluster][0] : -1;
  const lastChorusAt = chorusCluster >= 0 ? clusters[chorusCluster][clusters[chorusCluster].length - 1] : -1;

  /** @type {Array<{ label: string, lines: string[], cid: number }>} */
  const labeled = [];
  let verseNum = 0;
  let seenChoruses = 0;
  let bridgeUsed = false;

  for (let i = 0; i < stanzas.length; i++) {
    const cid = clusterOf[i];
    const s = stanzas[i];
    let label = "";

    if (i === 0 && isVocalise(s)) {
      label = "Intro";
    } else if (cid === chorusCluster) {
      seenChoruses++;
      // Collapse consecutive identical Chorus stanzas so stage charts don't bloat
      if (labeled.length && labeled[labeled.length - 1].label === "Chorus") {
        continue;
      }
      label = "Chorus";
    } else if (preChorusClusters.has(cid) && i + 1 < stanzas.length && clusterOf[i + 1] === chorusCluster) {
      label = "Pre-Chorus";
    } else if (i === stanzas.length - 1 && seenChoruses >= 1 && (s.length <= 3 || isVocalise(s))) {
      label = "Outro";
    } else if (
      !bridgeUsed &&
      seenChoruses >= 2 &&
      i > firstChorusAt &&
      i < lastChorusAt &&
      clusters[cid].length === 1
    ) {
      bridgeUsed = true;
      label = "Bridge";
    } else {
      verseNum++;
      label = `Verse ${verseNum}`;
    }
    labeled.push({ label, lines: s, cid });
  }

  // If there's only 1 Verse total, still call it "Verse 1" (or "Verse" if no Chorus)
  return labeled.map((sec) => `## ${sec.label}\n${sec.lines.join("\n")}`).join("\n\n");
}
