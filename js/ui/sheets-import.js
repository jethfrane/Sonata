// @ts-check
// Song/setlist import sheet: Sonata share links, chord URL scraping, blocked-site Paste & Auto-Format fallback, and file import.
import { esc, icon, toast, openSheet } from "./dom.js";
import { t } from "./i18n.js";
import { store, app, adoptShared } from "./ctx.js";
import { resolveSaveConflict } from "./sheets-lazy.js";
import { parseKey, pretty, detectKey } from "../core/music.js";
import { stripLyricsToChordsOnly, friendlyLinkName } from "../core/chart.js";
import { analyzeRawChart, autoFormatChart } from "../core/chart-format.js";
import { loneLink } from "../core/import.js";
import { unpackSong, parseLinks, safeHref } from "../core/share.js";
import { keyOptions, capoOptions } from "./sheets-details.js";

/**
 * Add songs from pasted Sonata links, YouTube/chord-site URLs, raw chord text, ChordPro/TXT files, or local audio files.
 * @param {string} [text]
 * @param {"link"|"audio"} [initialTab]
 */
export function openLinksImport(text = "", initialTab = "link") {
  /** @type {Awaited<ReturnType<typeof parseLinks>>} */
  let found = { title: "", songs: [], sets: [] };
  /** @type {ReturnType<typeof analyzeRawChart>} */
  let analyzed = null;
  /** What happened to a pasted web link: "" (none), "reading", or why it could not be read. */
  let web = "";
  let activeTab = /** @type {"link"|"image"|"audio"} */ (initialTab === "audio" ? "audio" : "link");
  let ytNote = "";
  let audioBusy = false;
  let audioPct = 0;
  let audioLabel = "";
  let audioError = "";
  /** @type {Array<{ name: string, text: string }>} */
  let imageCharts = [];
  let imageMode = /** @type {"setlist"|"combine"} */ ("setlist");
  let imageBusy = false;
  let imagePct = 0;
  let imageLabel = "";
  let imageError = "";
  let blockedUrl = "";
  let pendingSourceUrl = "";
  let pendingAutoFormat = false;
  let chordsOnlyImport = false;
  const WEB_NOTE = /** @type {Record<string, [string, string]>} */ ({
    reading: ["webReading", "Reading the page…"],
    offline: ["webOffline", "You are offline. Open the page, copy the chords and paste them here."],
    "no-chords": ["webNoChords", "No chords were found on that page. Copy the chords from it and paste them here."],
    "not-found": ["webNotFound", "That page could not be found. Check the link."],
    "bad-url": ["webBadUrl", "That link can't be read. Copy the chords from the page and paste them here."],
    "slow-down": ["webSlowDown", "That was a lot of links in a short time. Wait a minute and try again, or paste the chords here."],
    blocked: ["webBlocked", "That site does not let Sonata read its pages. Open it, copy the chords and paste them here."]
  });
  const analyzedBody = () => {
    if (!analyzed) return "";
    if (!chordsOnlyImport) return analyzed.body;
    const stripped = stripLyricsToChordsOnly(analyzed.body, { key: parseKey(analyzed.manualKey) || undefined });
    return stripped || analyzed.body;
  };
  const summary = () => {
    if (web && !analyzed) {
      const [key, en] = WEB_NOTE[web] || WEB_NOTE.blocked;
      const canFallback = web === "blocked" || web === "no-chords" || web === "offline";
      const safe = blockedUrl ? safeHref(blockedUrl) : "";
      return `<p class="status-line${web === "reading" ? "" : " error"}" role="status">${esc(t(key, en))}</p>` + (canFallback
        ? `<div class="import-fallback">
            <button class="btn primary small" type="button" id="lkPasteFormatBtn">${icon("sparkles")}${esc(t("pasteAutoFormat", "Paste chart text → Auto-Format"))}</button>
            ${safe ? `<a class="btn small ghost" href="${esc(safe)}" target="_blank" rel="noopener noreferrer" id="lkOpenSourceLink">${esc(t("openSourcePage", "Open page ↗"))}</a>` : ""}
          </div>
          <p class="card-hint">${esc(t("blockedFallbackHint", "Copy the chords & lyrics from that page, then tap Paste chart text → Auto-Format to clean sections and align chords automatically."))}</p>`
        : "");
    }
    const n = found.songs.length + found.sets.reduce((a, s) => a + s.s.length, 0);
    if (n) {
      return `<p class="status-line synced">${esc(t("linksFound", "Found {n} songs", { n }))}${found.sets.length ? ` · ${esc(t("linksSets", "{n} setlists", { n: found.sets.length }))}` : ""}</p>
        <ol class="import-list">${found.songs.map((s) => `<li>${esc(s.t || "Untitled")}${s.a ? ` <span class="muted">· ${esc(s.a)}</span>` : ""}</li>`).join("")}${found.sets.map((s) => `<li><b>${esc(s.t)}</b> <span class="muted">· ${esc(t("songsInSet", "{n} songs", { n: s.s.length }))}</span></li>`).join("")}</ol>
        ${found.songs.length > 1 ? `<label class="switch-row"><span>${esc(t("linksMakeSet", "Also make a setlist"))}</span><input type="checkbox" class="toggle" id="lkMakeSet" checked></label>
          <label class="field"><span>${esc(t("setTitle", "Title"))}</span><input class="input" id="lkSetTitle" value="${esc(found.title || t("importedSetlist", "Imported setlist"))}" maxlength="80"></label>` : ""}`;
    }
    if (imageCharts.length > 1) {
      return `<div class="analyzed-chart">
        <p class="status-line synced">${esc(t("imagesScanned", "Scanned {n} chord chart images", { n: imageCharts.length }))}</p>
        <div class="field-row">
          <label class="field"><span>${esc(t("multiPhotoMode", "Import as"))}</span>
            <select class="select" id="lkImageMode">
              <option value="setlist"${imageMode === "setlist" ? " selected" : ""}>${esc(t("importAsSetlist", "Setlist (1 song per photo)"))}</option>
              <option value="combine"${imageMode === "combine" ? " selected" : ""}>${esc(t("combineOneSong", "Combine into 1 song"))}</option>
            </select>
          </label>
          ${imageMode === "setlist" ? `<label class="field"><span>${esc(t("setTitle", "Title"))}</span><input class="input" id="lkImageSetTitle" value="${esc(t("importedSetlist", "Imported setlist"))}" maxlength="80"></label>` : ""}
        </div>
        <ol class="import-list">${imageCharts.map((c, i) => `<li><strong>${esc(analyzeRawChart(c.text)?.title || c.name || `Song ${i + 1}`)}</strong></li>`).join("")}</ol>
      </div>`;
    }
    if (analyzed) {
      const previewBody = analyzedBody();
      const detKey = detectKey(analyzed.body);
      const effKey = parseKey(analyzed.manualKey) || detKey || parseKey(analyzed.keyName);
      const statusKey = effKey ? effKey.name : analyzed.keyName;
      const ytBanner = ytNote === "yt-chords"
        ? `<p class="card-hint">${esc(t("ytChordsNote", "YouTube video attached · Chords, sections & lyrics auto-formatted."))}</p>`
        : ytNote === "yt-lyrics"
          ? `<div class="import-fallback"><p class="card-hint" style="margin:0;flex:1">${esc(t("ytLyricsNote", "YouTube attached & sections organized. Add chords above lyrics, or detect chords from an audio file."))}</p><button class="btn small ghost" type="button" id="lkSwitchAudioBtn">${esc(t("tryFromAudio", "Try From Audio"))}</button></div>`
          : ytNote === "yt-shell"
            ? `<div class="import-fallback"><p class="card-hint" style="margin:0;flex:1">${esc(t("ytShellNote", "No online chart found. Add chords manually or detect them from an audio file."))}</p><button class="btn small ghost" type="button" id="lkSwitchAudioBtn">${esc(t("tryFromAudio", "Try From Audio"))}</button></div>`
            : "";
      const hasChords = analyzed.chords && analyzed.chords.length > 0;
      const keyBadge = hasChords || analyzed.manualKey !== "auto" ? ` · <strong>${esc(pretty(statusKey))}</strong>` : "";
      return `<div class="analyzed-chart">
        <p class="status-line synced">${esc(t("chartReady", "Chart ready"))}${keyBadge}${analyzed.capo ? ` · Capo ${analyzed.capo}` : ""}${analyzed.bpm ? ` · ${analyzed.bpm} BPM` : ""}</p>
        ${ytBanner}
        <div class="import-fallback">
          <p class="import-title" style="flex:1;min-width:0;margin:0"><strong>${esc(analyzed.title)}</strong>${analyzed.artist ? ` <span class="muted">· ${esc(analyzed.artist)}</span>` : ""}</p>
          <button class="btn small ghost" type="button" id="lkFormatBtn">${icon("sparkles")}${esc(t("autoFormat", "Auto-Format"))}</button>
        </div>
        <div class="field-row import-overrides">
          <label class="field"><span>${esc(t("songKey", "Song key"))}</span><select class="select" id="lkKey">${keyOptions(analyzed.manualKey || "auto", detKey)}</select></label>
          <label class="field"><span>${esc(t("capo", "Capo"))}</span><select class="select" id="lkCapo">${capoOptions(analyzed.capo || 0)}</select></label>
        </div>
        <label class="switch-row import-chords-only"><span>${esc(t("importChordsOnly", "Chords only (without lyrics)"))}</span><input type="checkbox" class="toggle" id="lkChordsOnly"${chordsOnlyImport ? " checked" : ""}></label>
        <pre class="import-preview" tabindex="0" aria-label="${esc(t("preview", "Preview"))}">${esc(pretty(previewBody.split("\n").slice(0, 12).join("\n")))}</pre>
      </div>`;
    }
    return `<p class="muted">${esc(activeTab === "image" ? t("importImageEmpty", "Paste or choose an image to scan it.") : t("importNone", "Paste a link or chords to see what will be added."))}</p>`;
  };
  const body = openSheet({
    title: t("importSongs", "Import"), wide: true, focus: !text && activeTab === "link",
    body: `<div class="form">
      <div class="import-tabs" role="tablist" aria-label="${esc(t("importMethod", "Import method"))}">
        <button type="button" role="tab" id="lkTab-link" aria-controls="lkLinkPane" tabindex="${activeTab === "link" ? 0 : -1}" class="import-tab${activeTab === "link" ? " active" : ""}" aria-selected="${activeTab === "link"}" data-import-tab="link">${esc(t("importTabLink", "Link / Text"))}</button>
        <button type="button" role="tab" id="lkTab-image" aria-controls="lkImagePane" tabindex="${activeTab === "image" ? 0 : -1}" class="import-tab${activeTab === "image" ? " active" : ""}" aria-selected="${activeTab === "image"}" data-import-tab="image">${esc(t("importTabImage", "From Image / QR"))}</button>
        <button type="button" role="tab" id="lkTab-audio" aria-controls="lkAudioPane" tabindex="${activeTab === "audio" ? 0 : -1}" class="import-tab${activeTab === "audio" ? " active" : ""}" aria-selected="${activeTab === "audio"}" data-import-tab="audio">${esc(t("importTabAudio", "From Audio"))}</button>
      </div>
      <div id="lkLinkPane" role="tabpanel" aria-labelledby="lkTab-link"${activeTab === "link" ? "" : " hidden"}>
        <label class="field"><span>${esc(t("importPaste", "Paste a YouTube link, chord page URL, chords, or Sonata links"))}</span><textarea class="input" id="lkText" rows="5" placeholder="${esc(t("importPh", "https://youtube.com/watch?v=…  or  G   D/F#   Em   C"))}">${esc(text)}</textarea></label>
        <p class="card-hint">${esc(t("importLinkTip", "Tip: Paste a YouTube link or chord page URL to auto-generate a formatted Sonata chart."))}</p>
        <label class="btn small ghost import-file"><span data-icon="file"></span><span>${esc(t("importFile", "Choose a file (.txt, ChordPro)"))}</span><input type="file" id="lkFile" accept=".txt,.cho,.chopro,.chordpro,.pro,.crd,text/plain" hidden></label>
      </div>
      <div id="lkImagePane" role="tabpanel" aria-labelledby="lkTab-image"${activeTab === "image" ? "" : " hidden"}>
        <p class="card-hint">${esc(t("importImageTip", "Paste (Ctrl/Cmd+V) or choose up to 10 screenshots/photos of chord charts or Sonata QR codes. Processed on your device (downloads the OCR model on first use)."))}</p>
        <label class="btn primary import-audio-btn"><span data-icon="image"></span><span>${esc(t("chooseImages", "Choose images (max 10)"))}</span><input type="file" id="lkImageFiles" accept="image/*" multiple hidden></label>
        <div id="lkImageStatus" aria-live="polite"></div>
      </div>
      <div id="lkAudioPane" role="tabpanel" aria-labelledby="lkTab-audio"${activeTab === "audio" ? "" : " hidden"}>
        <p class="card-hint">${esc(t("importAudioTip", "100% on-device · Your audio never leaves this device. Max 25 MB / 10 min (MP3, WAV, M4A, OGG, FLAC)."))}</p>
        <label class="btn primary import-audio-btn"><span data-icon="music"></span><span>${esc(t("chooseAudioFile", "Choose audio file"))}</span><input type="file" id="lkAudioFile" accept=".mp3,.wav,.m4a,.ogg,.flac,.aac,audio/*" hidden></label>
        <div id="lkAudioStatus" aria-live="polite"></div>
      </div>
      <div id="lkFound" aria-live="polite">${summary()}</div></div>`,
    actions: [
      { label: t("cancel", "Cancel"), kind: "ghost" },
      { label: t("add", "Add"), kind: "primary", onClick: (b) => {
        const n = found.songs.length + found.sets.length;
        if (!n && imageCharts.length > 1) {
          if (imageMode === "combine") {
            const combined = analyzeRawChart(imageCharts.map((c) => c.text).join("\n\n"));
            if (combined) {
              const song = store.createSong({ title: combined.title, artist: combined.artist, manualKey: combined.manualKey, capo: combined.capo, bpm: combined.bpm, body: combined.body, links: combined.links });
              store.open(song.id);
              toast(t("chartImported", "Added in {key}. Check it, then edit anything that is off.", { key: pretty(combined.keyName) }), "success", { ms: 4500 });
              app.show("editor");
              app.refresh();
              return;
            }
          } else {
            const ids = [];
            for (let i = 0; i < imageCharts.length; i++) {
              const ch = analyzeRawChart(imageCharts[i].text);
              if (!ch) continue;
              const song = store.createSong({ title: ch.title || `Song ${i + 1}`, artist: ch.artist, manualKey: ch.manualKey, capo: ch.capo, bpm: ch.bpm, body: ch.body, links: ch.links });
              ids.push(song.id);
            }
            if (ids.length) {
              const title = /** @type {HTMLInputElement|null} */ (b.querySelector("#lkImageSetTitle"))?.value.trim() || t("importedSetlist", "Imported setlist");
              store.saveSetlist({ title, description: "", items: ids.map((songId) => ({ songId })) });
              toast(t("linksAddedSet", "Added {n} songs and the setlist", { n: ids.length }), "success");
              app.show("songs");
              app.refresh();
              return;
            }
          }
        }
        if (!n && analyzed) {
          if (chordsOnlyImport && store.settings.viewMode === "lyrics") {
            store.settings.viewMode = "chords";
            store.changed("settings");
          }
          const candidate = {
            title: analyzed.title,
            artist: analyzed.artist,
            manualKey: analyzed.manualKey,
            capo: analyzed.capo,
            bpm: analyzed.bpm,
            body: analyzedBody(),
            links: analyzed.links
          };
          const keyLabel = pretty(analyzed.keyName);
          resolveSaveConflict(candidate, () => {
            const song = store.createSong(candidate);
            store.open(song.id);
            toast(t("chartImported", "Added in {key}. Check it, then edit anything that is off.", { key: keyLabel }), "success", { ms: 4500 });
            app.show("editor");
            app.refresh();
          });
          return;
        }
        if (!n) { toast(t("importNone", "Paste a link or chords to see what will be added."), "error"); return false; }
        /** Reuse a song that is already saved, bringing an older copy up to date. @param {any} d */
        const add = (d) => adoptShared(unpackSong(d)).song.id;
        const ids = found.songs.map(add);
        for (const set of found.sets) store.saveSetlist({ title: set.t || "Setlist", description: set.d || "", items: set.s.map((d) => ({ songId: add(d) })) });
        const make = /** @type {HTMLInputElement|null} */ (b.querySelector("#lkMakeSet"));
        let made = null;
        if (make?.checked && ids.length > 1) made = store.saveSetlist({ title: /** @type {HTMLInputElement} */ (b.querySelector("#lkSetTitle")).value.trim() || "Setlist", description: "", items: ids.map((songId) => ({ songId })) });
        toast(made ? t("linksAddedSet", "Added {n} songs and the setlist", { n: ids.length }) : t("linksAdded", "Added {n} songs", { n: ids.length + found.sets.reduce((a, s) => a + s.s.length, 0) }), "success");
        app.show("songs");
        app.refresh();
      } }
    ]
  });
  const area = /** @type {HTMLTextAreaElement} */ (body.querySelector("#lkText"));
  const foundEl = /** @type {HTMLElement} */ (body.querySelector("#lkFound"));
  const paint = () => { foundEl.innerHTML = summary(); };
  let timer = /** @type {any} */ (0);
  let turn = 0;
  const formatArea = () => {
    const raw = area.value.trim();
    if (!raw || loneLink(raw)) return false;
    const fmt = autoFormatChart(raw);
    if (!fmt.body.trim()) return false;
    const meta = [
      fmt.title && fmt.title !== "Untitled" ? `Title: ${fmt.title}` : "",
      fmt.artist ? `Artist: ${fmt.artist}` : "",
      fmt.manualKey && fmt.manualKey !== "auto" ? `Key: ${pretty(keyFromFmt(fmt.manualKey))}` : ""
    ].filter(Boolean);
    area.value = meta.length ? `${meta.join("\n")}\n\n${fmt.body}` : fmt.body;
    return true;
  };
  /** @param {string} manualKey */
  const keyFromFmt = (manualKey) => {
    const [r, m] = manualKey.split(":");
    return r ? `${r}${m === "minor" ? "m" : ""}` : manualKey;
  };
  const read = async () => {
    const mine = ++turn;
    let value = area.value;
    found = await parseLinks(value);
    if (mine !== turn) return;
    const n = found.songs.length + found.sets.reduce((a, s) => a + s.s.length, 0);
    const link = n ? "" : loneLink(value);
    if (pendingAutoFormat && !n && !link && value.includes("\n")) {
      pendingAutoFormat = false;
      formatArea();
      value = area.value;
    }
    web = "";
    ytNote = "";
    analyzed = n || link ? null : analyzeRawChart(value);
    if (analyzed && pendingSourceUrl && !analyzed.links.some((l) => l.url === pendingSourceUrl)) {
      analyzed.links.unshift({ name: friendlyLinkName(pendingSourceUrl), url: pendingSourceUrl });
    }
    if (!link) { paint(); return; }
    // One web link on its own: read the page and build the chart from it.
    if (!navigator.onLine) { blockedUrl = link; web = "offline"; paint(); return; }
    blockedUrl = link;
    web = "reading"; paint();
    /** @type {any} */
    let page = null;
    try {
      const r = await fetch(`/api/import?url=${encodeURIComponent(link)}`, { cache: "no-store", signal: AbortSignal.timeout(12000) });
      page = await r.json();
    } catch { page = { error: "blocked" }; }
    if (mine !== turn) return;
    const srcUrl = page?.source || link;
    if (page?.kind === "youtube" && typeof page.text === "string") {
      analyzed = {
        title: page.title || "Untitled",
        artist: page.artist || "",
        manualKey: "auto",
        keyName: "C",
        capo: 0,
        bpm: null,
        body: page.text,
        links: [{ name: "YouTube", url: page.youtubeUrl || srcUrl }],
        chords: [],
        romanSummary: ""
      };
      ytNote = page.hasLyrics ? "yt-lyrics" : "yt-shell";
    } else if (page && typeof page.text === "string") {
      const fmt = autoFormatChart(page.text);
      const formattedBody = fmt.body.trim() || page.text;
      const metaHeader = [
        srcUrl,
        page.chordSourceUrl || "",
        `Title: ${page.title || fmt.title || ""}`,
        page.artist || fmt.artist ? `Artist: ${page.artist || fmt.artist}` : "",
        fmt.manualKey && fmt.manualKey !== "auto" ? `Key: ${keyFromFmt(fmt.manualKey)}` : "",
        fmt.capo ? `Capo ${fmt.capo}` : "",
        fmt.bpm ? `BPM: ${fmt.bpm}` : ""
      ].filter(Boolean).join("\n");
      analyzed = analyzeRawChart(`${metaHeader}\n\n${formattedBody}`);
      if (analyzed && page.kind === "youtube-chords") {
        ytNote = "yt-chords";
      }
    } else {
      analyzed = null;
    }
    if (analyzed) blockedUrl = "";
    web = analyzed ? "" : String(page?.error || "no-chords");
    paint();
  };
  const linkPane = /** @type {HTMLElement} */ (body.querySelector("#lkLinkPane"));
  const imagePane = /** @type {HTMLElement} */ (body.querySelector("#lkImagePane"));
  const imageStatusEl = /** @type {HTMLElement} */ (body.querySelector("#lkImageStatus"));
  const audioPane = /** @type {HTMLElement} */ (body.querySelector("#lkAudioPane"));
  const paintImageStatus = () => {
    if (imageBusy) {
      imageStatusEl.innerHTML = `<div class="audio-progress"><div class="audio-progress-bar" style="width:${imagePct}%"></div></div><p class="status-line" role="status">${esc(imageLabel)} (${imagePct}%)</p>`;
    } else if (imageError) {
      imageStatusEl.innerHTML = `<p class="status-line error" role="alert">${esc(imageError)}</p>`;
    } else {
      imageStatusEl.innerHTML = "";
    }
  };
  const audioStatusEl = /** @type {HTMLElement} */ (body.querySelector("#lkAudioStatus"));
  const paintAudioStatus = () => {
    if (audioBusy) {
      audioStatusEl.innerHTML = `<div class="audio-progress"><div class="audio-progress-bar" style="width:${audioPct}%"></div></div><p class="status-line" role="status">${esc(audioLabel)} (${audioPct}%)</p>`;
    } else if (audioError) {
      audioStatusEl.innerHTML = `<p class="status-line error" role="alert">${esc(audioError)}</p>`;
    } else {
      audioStatusEl.innerHTML = "";
    }
  };
  const switchTab = (/** @type {"link"|"image"|"audio"} */ next, focusTab = false) => {
    activeTab = next;
    linkPane.hidden = next !== "link";
    imagePane.hidden = next !== "image";
    audioPane.hidden = next !== "audio";
    body.querySelectorAll("[data-import-tab]").forEach((btn) => {
      const el = /** @type {HTMLButtonElement} */ (btn);
      const on = el.getAttribute("data-import-tab") === next;
      el.classList.toggle("active", on);
      el.setAttribute("aria-selected", String(on));
      el.tabIndex = on ? 0 : -1;
      if (on && focusTab) el.focus();
    });
    paint();
  };
  body.querySelector(".import-tabs")?.addEventListener("keydown", (e) => {
    const ke = /** @type {KeyboardEvent} */ (e);
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(ke.key)) return;
    const order = /** @type {const} */ (["link", "image", "audio"]);
    const cur = order.indexOf(activeTab);
    const idx = ke.key === "Home" ? 0 : ke.key === "End" ? order.length - 1 : (cur + (ke.key === "ArrowRight" ? 1 : -1) + order.length) % order.length;
    ke.preventDefault();
    switchTab(order[idx], true);
  });
  body.addEventListener("click", (e) => {
    const tabBtn = /** @type {HTMLElement|null} */ (e.target)?.closest("[data-import-tab]");
    if (tabBtn) {
      const v = tabBtn.getAttribute("data-import-tab");
      switchTab(v === "audio" ? "audio" : v === "image" ? "image" : "link");
    }
  });
  const imageInput = /** @type {HTMLInputElement} */ (body.querySelector("#lkImageFiles"));
  const takeImageFiles = async (/** @type {FileList|File[]} */ fileList) => {
    const files = [...fileList].filter((f) => f && f.type.startsWith("image/"));
    if (!files.length || imageBusy) return;
    if (files.length > 10) toast(t("imageLimitNote", "Using the first 10 images (max 10 per import)."), "info");
    imageBusy = true; imagePct = 0; imageError = ""; imageCharts = []; analyzed = null; found = { title: "", songs: [], sets: [] };
    imageLabel = t("scanningImages", "Scanning images…");
    paintImageStatus();
    paint();
    try {
      const { processImportImages } = await import("../core/image-import.js");
      const results = await processImportImages(files, ({ index, total, pct }) => {
        imageLabel = t("scanningImageN", "Scanning image {i} of {n}…", { i: index, n: total });
        imagePct = pct;
        paintImageStatus();
      });
      imageBusy = false;
      const qrs = results.filter((r) => r.kind === "qr").map((r) => r.text);
      const charts = results.filter((r) => r.kind === "chart");
      if (qrs.length) {
        found = await parseLinks(qrs.join("\n"));
      }
      if (charts.length === 1 && !qrs.length) {
        analyzed = analyzeRawChart(charts[0].text);
      } else if (charts.length > 1) {
        imageCharts = charts;
      }
      if (!qrs.length && !charts.length) {
        imageError = t("imageNoText", "Could not detect any QR code or chord text in those images.");
      }
      paintImageStatus();
      paint();
    } catch (err) {
      imageBusy = false;
      imageError = /** @type {any} */ (err)?.message === "image-too-large"
        ? t("imageTooLarge", "Image is larger than 15 MB. Please use a smaller image.")
        : t("imageFailed", "Could not scan those images.");
      paintImageStatus();
    }
  };
  imageInput.addEventListener("change", () => { if (imageInput.files?.length) takeImageFiles(imageInput.files); imageInput.value = ""; });
  body.addEventListener("paste", (e) => {
    const items = [...(e.clipboardData?.items || [])];
    const imgs = items.filter((it) => it.type.startsWith("image/")).map((it) => it.getAsFile()).filter(/** @type {(f: File|null) => f is File} */ ((f) => Boolean(f)));
    if (imgs.length) {
      e.preventDefault();
      switchTab("image");
      takeImageFiles(imgs);
    }
  });
  const audioInput = /** @type {HTMLInputElement} */ (body.querySelector("#lkAudioFile"));
  const AUDIO_ERR = /** @type {Record<string, string>} */ ({
    "audio-too-large": t("audioTooLarge", "Audio file is over 25 MB. Trim or compress it first."),
    "audio-too-long": t("audioTooLong", "Audio is over 10 minutes. Trim it to 10 minutes or less."),
    "unsupported-format": t("audioUnsupported", "Unsupported file. Use MP3, WAV, M4A, OGG, or FLAC."),
    "invalid-audio": t("audioInvalid", "That file does not appear to be a valid audio file.")
  });
  const takeAudioFile = async (/** @type {File|undefined} */ f) => {
    if (!f || audioBusy) return;
    const prevMeta = analyzed && ytNote ? { title: analyzed.title, artist: analyzed.artist, links: analyzed.links } : null;
    audioBusy = true; audioPct = 5; audioLabel = t("audioStarting", "Starting…"); audioError = "";
    ytNote = ""; web = "";
    paintAudioStatus();
    try {
      const { analyzeAudioFile } = await import("../core/audio-chords.js");
      const res = await analyzeAudioFile(f, {
        onProgress: (pct, label) => { audioPct = pct; audioLabel = label; paintAudioStatus(); }
      });
      analyzed = {
        title: (prevMeta?.title && prevMeta.title !== "Untitled") ? prevMeta.title : res.title,
        artist: prevMeta?.artist || "",
        manualKey: res.manualKey,
        keyName: res.keyName,
        capo: 0,
        bpm: res.bpm,
        body: res.body,
        links: prevMeta?.links ? [...prevMeta.links] : [],
        chords: res.chords || [],
        romanSummary: ""
      };
      audioBusy = false;
      paintAudioStatus();
      paint();
    } catch (err) {
      const code = err instanceof Error ? err.message : "analysis-failed";
      audioBusy = false;
      audioError = AUDIO_ERR[code] || t("audioFailed", "Could not analyze that audio file.");
      paintAudioStatus();
    }
  };
  audioInput.addEventListener("change", () => { takeAudioFile(audioInput.files?.[0]); audioInput.value = ""; });
  const file = /** @type {HTMLInputElement} */ (body.querySelector("#lkFile"));
  const takeFile = async (/** @type {File|undefined} */ f) => {
    if (!f) return;
    if (f.size > 512 * 1024) { toast(t("importTooBig", "That file is too large to be a chord chart."), "error"); return; }
    area.value = await f.text();
    read();
  };
  file.addEventListener("change", () => { takeFile(file.files?.[0]); file.value = ""; });
  foundEl.addEventListener("click", async (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    if (el.closest("#lkPasteFormatBtn")) {
      if (blockedUrl) pendingSourceUrl = blockedUrl;
      let clip = "";
      try { clip = (await navigator.clipboard?.readText?.()) || ""; } catch { /* clipboard permission unavailable */ }
      if (clip.trim() && !loneLink(clip.trim())) {
        area.value = clip;
        pendingAutoFormat = false;
        formatArea();
        await read();
        toast(t("pastedAutoFormatted", "Pasted & auto-formatted. Review the preview, then tap Add."), "success");
      } else {
        if (loneLink(area.value)) area.value = "";
        pendingAutoFormat = true;
        area.placeholder = t("pasteFallbackPh", "Paste the copied chords & lyrics here…");
        area.focus();
        toast(t("pasteHereNow", "Now paste the copied chords here — Sonata will auto-format them."), "info");
      }
    } else if (el.closest("#lkFormatBtn")) {
      if (formatArea()) {
        pendingAutoFormat = false;
        await read();
        toast(t("autoFormatted", "Chart cleaned and aligned."), "success");
      }
    } else if (el.closest("#lkSwitchAudioBtn")) {
      switchTab("audio");
    }
  });
  body.addEventListener("change", (e) => {
    const el = /** @type {HTMLInputElement|HTMLSelectElement} */ (e.target);
    if (el.id === "lkImageMode") {
      imageMode = el.value === "combine" ? "combine" : "setlist";
      paint();
      return;
    }
    if (el.id === "lkChordsOnly") {
      chordsOnlyImport = /** @type {HTMLInputElement} */ (el).checked;
      const pre = /** @type {HTMLElement|null} */ (body.querySelector(".import-preview"));
      if (pre && analyzed) pre.textContent = pretty(analyzedBody().split("\n").slice(0, 12).join("\n"));
    } else if (analyzed && (el.id === "lkKey" || el.id === "lkCapo")) {
      if (el.id === "lkKey") {
        analyzed.manualKey = el.value;
        const k = parseKey(el.value) || detectKey(analyzed.body);
        if (k) analyzed.keyName = k.name;
      } else {
        analyzed.capo = Math.max(0, Math.min(11, Number(el.value) || 0));
      }
      const st = /** @type {HTMLElement|null} */ (body.querySelector(".analyzed-chart .status-line"));
      if (st) st.innerHTML = `${esc(t("chartReady", "Chart ready"))} · <strong>${esc(pretty(analyzed.keyName))}</strong>${analyzed.capo ? ` · Capo ${analyzed.capo}` : ""}${analyzed.bpm ? ` · ${analyzed.bpm} BPM` : ""}`;
    }
  });
  body.addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
  body.addEventListener("drop", (e) => { const fl = e.dataTransfer?.files; const f = fl?.[0]; if (f) { e.preventDefault(); if (activeTab === "image" || /^image\//i.test(f.type)) { switchTab("image"); takeImageFiles(fl); } else if (activeTab === "audio" || /^audio\//i.test(f.type) || /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(f.name)) { switchTab("audio"); takeAudioFile(f); } else takeFile(f); } });
  area.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(read, 200); });
  if (text) read();
}
