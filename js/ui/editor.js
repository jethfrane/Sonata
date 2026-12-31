// @ts-check
import { $, $$, esc, icon, toast, copyText, paintIcons, setIcon, fitChart, safeHref } from "./dom.js";
import { t } from "./i18n.js";
import { store, app, writtenKey, soundingKey, shapeKey, renderOptions, chartForMode, nudgeTranspose, effectiveCapo, effectiveTranspose, signed, tick, findCopy, adoptShared } from "./ctx.js";
import { buildLines, linesToHtml, linesToText, uniqueChords, friendlyLinkName } from "../core/chart.js";
import { keyShort, pretty, isChordLine, CHORD_TYPES, chordsForKey, mapChords, transposeChord, prefersFlats } from "../core/music.js";
import { openKeySheet, openDetails, openShare, openChordSheet, openLinksImport, openSongSwitcher, openConflictsSheet, chordHearModule } from "./sheets-lazy.js";
import { normalizeSongTitle } from "../core/title-norm.js";

export const DEMO_SONG = {
  title: "Auld Lang Syne",
  artist: "Traditional (Robert Burns, 1788)",
  creator: "",
  manualKey: "G:major",
  bpm: 84,
  description: "Demo song. Change the key, open Present, then make it yours or delete it.",
  links: [],
  body: `## Verse 1
G                 D
Should old acquaintance be forgot
    G              C
And never brought to mind
G                 D
Should old acquaintance be forgot
    Em    C     G
And auld lang syne

## Chorus
> Everyone in, full band
For [G]auld lang [D]syne, my dear
For [G]auld lang [C]syne
We'll [G]take a cup of [D]kindness yet
For [Em]auld [C]lang [G]syne

## Outro
G///  D///  Em///  C///
G  D  G
`
};

const MAX_HIST_SONGS = 20;
const MAX_HIST_STEPS = 60;
/** @type {Map<string, { undo: string[], redo: string[], last: string }>} */
const history = new Map();
/** @type {ReturnType<typeof setTimeout>|undefined} */
let historyTimer;
let renderQueued = false;
let layoutQueued = false;
let statsSig = "";

/** @param {string} id */
function hist(id) {
  let h = history.get(id);
  if (h) { history.delete(id); history.set(id, h); return h; }
  h = { undo: [], redo: [], last: store.song(id)?.body ?? "" };
  history.set(id, h);
  if (history.size > MAX_HIST_SONGS) {
    const oldest = history.keys().next().value;
    if (oldest !== undefined) history.delete(oldest);
  }
  return h;
}

const body = () => /** @type {HTMLTextAreaElement} */ ($("songBody"));
const title = () => /** @type {HTMLInputElement} */ ($("songTitle"));

let barType = "triad";

/** The YouTube video id in a link, or "". @param {string} url */
export function youtubeId(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www\.|m\.|music\.)/, "");
    let id = "";
    if (host === "youtu.be") id = u.pathname.slice(1);
    else if (host === "youtube.com" || host === "youtube-nocookie.com") id = u.searchParams.get("v") || (u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/) || [])[1] || "";
    return /^[\w-]{11}$/.test(id) ? id : "";
  } catch { return ""; }
}

/** The floating player loads the first time a video is opened, and outlives the song that started it. */
const player = () => import("./player.js");

export function initEditor() {
  // Show a fade on the right edge while a long line has more to scroll to.
  // Layout reads are batched to one per frame, so typing and scrolling don't force a layout each time.
  let edgeQueued = false;
  const edgeNow = () => { edgeQueued = false; const ta = body(); ta.closest(".pane-edit")?.classList.toggle("more-right", ta.scrollWidth - ta.clientWidth - ta.scrollLeft > 4); };
  const edge = () => { if (!edgeQueued) { edgeQueued = true; requestAnimationFrame(edgeNow); } };
  for (const ev of ["input", "scroll"]) body().addEventListener(ev, edge, { passive: true });
  window.addEventListener("resize", edge, { passive: true });
  store.on("song-open", edge);
  // Also when the box appears or changes size (on a phone it is hidden until you tap Edit).
  if ("ResizeObserver" in window) new ResizeObserver(edge).observe(body());
  requestAnimationFrame(edge);
  // Start fetching the player (and its video host connection) as soon as a finger or pointer reaches a video chip.
  let warmed = false;
  $("songLinks").addEventListener("pointerover", (e) => {
    if (warmed || !/** @type {HTMLElement} */ (e.target).closest("[data-yt]")) return;
    warmed = true;
    player().catch(() => { warmed = false; });
    const l = document.createElement("link"); l.rel = "preconnect"; l.href = "https://www.youtube-nocookie.com"; document.head.append(l);
  }, { passive: true });
  $("songLinks").addEventListener("click", async (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const cp = /** @type {HTMLElement|null} */ (target.closest("[data-copy-url]"));
    if (cp) {
      if (await copyText(cp.dataset.copyUrl || "")) {
        toast(t("linkCopied", "Link copied"), "success");
        cp.innerHTML = icon("check");
        cp.classList.add("copied");
        setTimeout(() => { if (cp.isConnected) { cp.innerHTML = icon("copy"); cp.classList.remove("copied"); } }, 1500);
      }
      return;
    }
    const b = /** @type {HTMLElement|null} */ (target.closest("[data-yt]"));
    if (!b) return;
    try { (await player()).playVideo(b.dataset.yt || "", b.dataset.name || ""); }
    catch { toast(t("loadFailed", "Couldn't load this screen. Check your connection, or reload to get the latest version."), "error", { ms: 6000 }); }
  });
  $("metaChips").addEventListener("click", (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const st = /** @type {HTMLElement|null} */ (target.closest("[data-cycle-status]"));
    if (st) {
      const s = store.active();
      if (!s || s.readonly) return;
      tick();
      const next = s.status === "draft" ? "final" : s.status === "final" ? undefined : "draft";
      store.update(s, { status: next });
      updateMeta();
      toast(next === "final" ? t("markedFinal", "Marked as Final") : next === "draft" ? t("markedDraft", "Marked as In progress") : t("statusCleared", "Status cleared"), "success");
      return;
    }
    const b = /** @type {HTMLElement|null} */ (target.closest("[data-open-key]"));
    if (b) openKeySheet(b.dataset.openKey === "capo" ? "capo" : "key");
  });
  // The player says when its video starts, pauses or closes; the link chip follows.
  document.addEventListener("sonata:media", () => paintLinkChips());
  // Single tap on a chord plays Acoustic Guitar (or Piano/Uke) immediately without opening a popup.
  // Long-press (450ms) or right-click opens the chord diagram sheet.
  const pvEl = $("preview");
  let chPress = /** @type {ReturnType<typeof setTimeout>|null} */ (null);
  let chLong = false;
  const chCancel = () => { if (chPress) { clearTimeout(chPress); chPress = null; } };
  const canHearChart = () => store.settings.viewMode === "chords" || store.settings.viewMode === "chords-only";
  const chordHit = (/** @type {EventTarget|null} */ tg) => {
    if (!canHearChart() || !(tg instanceof Element)) return null;
    const c = /** @type {HTMLElement|null} */ (tg.closest(".ch"));
    const name = c?.textContent?.trim() || "";
    return c && name ? { c, name } : null;
  };
  pvEl.addEventListener("pointerdown", (e) => {
    chLong = false;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const hit = chordHit(e.target);
    if (!hit) return;
    chCancel();
    chPress = setTimeout(() => { chLong = true; openChordSheet(hit.name); }, 450);
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) pvEl.addEventListener(ev, chCancel, { passive: true });
  pvEl.addEventListener("click", (e) => {
    if (chLong) { chLong = false; e.preventDefault(); return; }
    const hit = chordHit(e.target);
    if (!hit) return;
    hit.c.classList.remove("ringing");
    void hit.c.offsetWidth;
    hit.c.classList.add("ringing");
    setTimeout(() => hit.c.classList.remove("ringing"), 380);
    chordHearModule().then((m) => m?.hearChord(hit.name));
  });
  pvEl.addEventListener("contextmenu", (e) => {
    const hit = chordHit(e.target);
    if (!hit) return;
    e.preventDefault();
    chCancel();
    openChordSheet(hit.name);
  });
  const voiceBtn = document.getElementById("chartVoiceBtn");
  if (voiceBtn) {
    const VOICES = /** @type {const} */ ([["guitar", "Guitar"], ["piano", "Piano"], ["ukulele", "Uke"]]);
    const readV = () => { try { return localStorage.getItem("sonata_chart_voice") || "guitar"; } catch { return "guitar"; } };
    const syncVoiceBtn = () => {
      const cur = readV();
      const label = VOICES.find(([id]) => id === cur)?.[1] || "Guitar";
      voiceBtn.textContent = label;
      voiceBtn.setAttribute("aria-label", `${t("chordSound", "Chord sound")}: ${label}`);
    };
    syncVoiceBtn();
    voiceBtn.addEventListener("click", () => {
      const idx = VOICES.findIndex(([id]) => id === readV());
      const next = VOICES[(idx + 1) % VOICES.length][0];
      try { localStorage.setItem("sonata_chart_voice", next); } catch { /* ignore */ }
      syncVoiceBtn();
      chordHearModule().then((m) => m?.setChartVoice(next));
      toast(`${t("chordSound", "Chord sound")}: ${VOICES[(idx + 1) % VOICES.length][1]}`, "info", { ms: 1600 });
    });
  }
  title().addEventListener("input", () => {
    const s = store.active();
    if (!s || s.readonly) return;
    store.update(s, { title: title().value });
    updateMeta();
  });
  title().addEventListener("focus", syncTitleFull);
  title().addEventListener("blur", () => {
    const s = store.active();
    if (s && !s.readonly && !s.title.trim()) { store.update(s, { title: "Untitled" }); title().value = "Untitled"; }
    syncTitleFull();
    if (s && !s.readonly) {
      const norm = normalizeSongTitle(s.title);
      if (norm && norm !== "untitled" && store.songs.some((x) => x.id !== s.id && normalizeSongTitle(x.title) === norm)) {
        toast(t("similarSongExists", "Another version of “{t}” is in your library.", { t: s.title }), "info", {
          ms: 6000,
          action: t("compareVersions", "Compare"),
          onAction: () => openConflictsSheet(s.title)
        });
      }
    }
  });
  body().addEventListener("input", () => {
    const s = store.active();
    if (!s || s.readonly) return;
    const h = hist(s.id);
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => pushHistory(s.id, body().value), 500);
    h.redo = [];
    saveBodyText(s, body().value);
    if (!layoutQueued) {
      layoutQueued = true;
      requestAnimationFrame(() => { layoutQueued = false; autosize(); followCaret(); });
    }
    updateHistoryButtons();
    queueRender(true);
  });
  let sizeQueued = false;
  window.addEventListener("resize", () => { if (!sizeQueued) { sizeQueued = true; requestAnimationFrame(() => { sizeQueued = false; autosize(); syncTitleFull(); if (!previewHidden()) fitPreview(); }); } }, { passive: true });
  body().addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
  });
  body().addEventListener("paste", (e) => {
    const s = store.active();
    if (!s || s.readonly || body().value.trim()) return;
    const pasted = e.clipboardData?.getData("text/plain")?.trim() || "";
    if (!/https?:\/\//i.test(pasted) || /(\?s=|\/q\/|\/share\/)/i.test(pasted)) return;
    if (!/^https?:\/\/\S+$/i.test(pasted) && pasted.split(/\r?\n/).filter((l) => l.trim()).length > 4) return;
    e.preventDefault();
    import("../core/import.js").then(({ loneLink }) => {
      const url = loneLink(pasted);
      if (url) openLinksImport(url);
      else insertAtCursor(pasted);
    }).catch(() => insertAtCursor(pasted));
  });
  $("undoBtn").addEventListener("click", undo);
  $("redoBtn").addEventListener("click", redo);
  $("autoFormatBtn")?.addEventListener("click", runAutoFormat);
  $("keyDownBtn").addEventListener("click", () => { tick(); nudgeTranspose(store.active(), -1); });
  $("keyUpBtn").addEventListener("click", () => { tick(); nudgeTranspose(store.active(), 1); });
  $("keyPill").addEventListener("click", () => openKeySheet());
  $("detailsBtn").addEventListener("click", () => openDetails());
  $("switchSongBtn")?.addEventListener("click", () => openSongSwitcher());
  $("shareSongBtn").addEventListener("click", () => openShare());
  $("editorMoreBtn")?.addEventListener("click", async () => {
    const { openContextMenu } = await import("./contextmenu.js");
    const r = $("editorMoreBtn").getBoundingClientRect();
    openContextMenu({
      x: r.right,
      y: r.bottom + 4,
      items: [
        { label: t("switchSongShort", "Switch"), icon: "list", onSelect: () => openSongSwitcher() },
        { label: t("shareExportShort", "Share"), icon: "share", onSelect: () => openShare() },
        { label: t("details", "Details"), icon: "info", onSelect: () => openDetails() },
        { label: t("autoFormat", "Format"), icon: "sliders", onSelect: () => runAutoFormat() },
        { label: t("copyChart", "Copy chart"), icon: "copy", onSelect: () => $("copyChartBtn")?.click() }
      ]
    });
  });
  $$("button[data-mode]").forEach((b) => b.addEventListener("click", () => {
    store.settings.viewMode = /** @type {any} */ (b.dataset.mode);
    store.changed("settings");
    refreshEditor();
  }));
  $$("button[data-pane]").forEach((b) => b.addEventListener("click", () => setPane(/** @type {string} */ (b.dataset.pane))));
  $$("#quickstart [data-insert]").forEach((b) => b.addEventListener("click", () => insertAtCursor(b.dataset.insert || "", true)));
  $("quickImportBtn")?.addEventListener("click", () => openLinksImport());
  $("demoBtn").addEventListener("click", addDemo);
  $("copyChartBtn").addEventListener("click", async () => {
    const s = store.active();
    if (!s) return;
    const src = chartForMode(s);
    const text = `${s.title}\n\n${linesToText(buildLines(src.text, src.opts))}`;
    if (await copyText(text)) {
      toast(t("copied", "Copied"), "success");
      const btn = $("copyChartBtn");
      const ic = /** @type {HTMLElement|null} */ (btn.querySelector("[data-icon]"));
      if (ic) {
        setIcon(ic, "check");
        btn.classList.add("copied");
        setTimeout(() => { if (ic.isConnected) setIcon(ic, "copy"); btn.classList.remove("copied"); }, 1500);
      }
    }
  });
  $("editModeBar")?.addEventListener("click", (e) => {
    const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-mode-act]"));
    const s = store.active();
    if (!btn || !s || s.readonly) return;
    const mode = /** @type {"chords-only"|"nashville"|"roman"|"lyrics"} */ (store.settings.viewMode);
    if (btn.dataset.modeAct === "fork") {
      const rendered = linesToText(buildLines(s.body, renderOptions(s, mode)));
      store.update(s, { modes: { ...(s.modes || {}), [mode]: rendered } });
      syncBodyInput(true);
      body().focus();
      toast(t("modeCustomReady", "Editing this view separately"), "info");
    } else if (btn.dataset.modeAct === "reset") {
      const next = { ...(s.modes || {}) };
      delete next[mode];
      store.update(s, { modes: Object.keys(next).length ? next : undefined });
      syncBodyInput(true);
      toast(t("modeCustomReset", "Synced back to Chords"), "info");
    }
  });
  $("saveSharedBtn").addEventListener("click", () => {
    const shared = store.shared;
    if (!shared) return;
    // A copy saved from this song before is brought up to date; the reader's key and capo stay.
    if (findCopy(shared)) {
      const { song } = adoptShared(/** @type {any} */ (shared));
      store.closeShared(); store.open(song.id);
      toast(t("copyUpdated", "Your copy is up to date. Your key and capo were kept."), "success", { ms: 4500 });
      return;
    }
    if (store.saveShared()) toast(t("savedNow", "Saved"), "success");
  });
  // The button says what it will do: save a new song, or update the copy already here.
  store.on("song-open", (/** @type {any} */ s) => {
    if (s?.readonly) $("saveSharedBtn").textContent = findCopy(s) ? t("updateCopy", "Update my copy") : t("saveToSongs", "Save to my songs");
  });
  $("closeSharedBtn").addEventListener("click", () => store.closeShared());
  $("setPrevBtn").addEventListener("click", () => stepSetlist(-1));
  $("setNextBtn").addEventListener("click", () => stepSetlist(1));
  $("setExitBtn").addEventListener("click", () => store.exitSetlist());
  $("setlistBarTitleBtn")?.addEventListener("click", () => openSongSwitcher());
  $("setSyncBtn")?.addEventListener("click", async () => {
    const cur = store.currentSetlist();
    if (!cur) return;
    (await import("./liveset.js")).syncLiveSetNow(cur.set.id);
  });
  $("setlistStrip")?.addEventListener("click", (e) => {
    const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-set-idx]"));
    if (!b) return;
    const cur = store.currentSetlist();
    if (cur) store.playSetlist(cur.set.id, Number(b.dataset.setIdx));
  });
  try { barType = localStorage.getItem("sonata_bar_type") || "triad"; } catch { /* ignore */ }
  $("chordBar").addEventListener("pointerdown", (e) => { if (/** @type {HTMLElement} */ (e.target).closest("button")) e.preventDefault(); });
  $("chordBar").addEventListener("mousedown", (e) => { if (/** @type {HTMLElement} */ (e.target).closest("button")) e.preventDefault(); });
  const kb = $("kbAccessory");
  if (kb) {
    kb.addEventListener("pointerdown", (e) => { if (/** @type {HTMLElement} */ (e.target).closest("button")) e.preventDefault(); });
    kb.addEventListener("mousedown", (e) => { if (/** @type {HTMLElement} */ (e.target).closest("button")) e.preventDefault(); });
    kb.addEventListener("click", (e) => {
      const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("button"));
      if (!b) return;
      if (b.dataset.kbAct === "undo") undo();
      else if (b.dataset.kbAct === "redo") redo();
      else if (b.dataset.kbAct === "inline") insertAtCursor("[]");
      else if (b.dataset.kbAct === "sec") insertAtCursor("## ", true);
      else if (b.dataset.chord) insertChord(b.dataset.chord);
    });
    const syncKb = () => {
      const vv = window.visualViewport;
      const offset = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      document.documentElement.style.setProperty("--kb", `${offset}px`);
      const show = matchMedia("(pointer: coarse)").matches && document.activeElement === body() && !store.active()?.readonly;
      kb.hidden = !show;
    };
    body().addEventListener("focus", syncKb);
    body().addEventListener("blur", () => setTimeout(syncKb, 60));
    window.visualViewport?.addEventListener("resize", syncKb);
    window.visualViewport?.addEventListener("scroll", syncKb);
  }
  $("quickstart").addEventListener("pointerdown", (e) => { if (/** @type {HTMLElement} */ (e.target).closest("button")) e.preventDefault(); });
  $("quickstart").addEventListener("mousedown", (e) => { if (/** @type {HTMLElement} */ (e.target).closest("button")) e.preventDefault(); });
  $("chordBar").addEventListener("click", (e) => {
    const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-chord]"));
    if (b) insertChord(b.dataset.chord || "");
  });
  $("chordBar").addEventListener("change", (e) => {
    const el = /** @type {HTMLSelectElement} */ (e.target);
    if (el.id !== "barType") return;
    barType = el.value;
    try { localStorage.setItem("sonata_bar_type", barType); } catch { /* ignore */ }
    renderChordBar();
  });

  store.on("song-open", () => loadSong());
  store.on("setlist", () => updateSetlistBar());
  store.on("change", (/** @type {string} */ kind) => {
    if (kind === "library") { if (!store.active()?.readonly) setSaveState("saving"); queueRender(); }
    else refreshEditor();
  });
  store.on("saved", () => setSaveState("saved"));
  store.on("save-error", () => { setSaveState("error"); toast(t("saveFailed", "Couldn't save. This browser's storage is full."), "error", { ms: 6000 }); });
  loadSong();
}

/** Last song loaded into the editor, so the phone pane is chosen only when a different song opens. */
/** @type {string|null} */
let loadedId = null;

const compact = matchMedia("(max-width: 960px)");

/** @type {HTMLTextAreaElement|null} */
let mirrorTa = null;
/** @type {{ edit: number, preview: number }} */
const paneScroll = { edit: 0, preview: 0 };

/** On phones and tablets the chart box grows with the text, so only the page scrolls. */
function autosize() {
  const ta = body();
  if (!compact.matches) { ta.style.height = ""; return; }
  if (!mirrorTa) {
    mirrorTa = document.createElement("textarea");
    mirrorTa.className = "chart-input";
    mirrorTa.setAttribute("aria-hidden", "true");
    mirrorTa.tabIndex = -1;
    mirrorTa.readOnly = true;
    mirrorTa.style.cssText = "position:absolute;top:-10000px;left:0;visibility:hidden;height:0;min-height:0;overflow:hidden;pointer-events:none;resize:none;";
    document.body.appendChild(mirrorTa);
  }
  mirrorTa.style.width = `${ta.clientWidth}px`;
  mirrorTa.value = ta.value;
  const nextH = Math.max(mirrorTa.scrollHeight + 2, 320);
  const curH = parseFloat(ta.style.height) || 0;
  if (Math.abs(nextH - curH) > 1) ta.style.height = `${nextH}px`;
}

/**
 * On phones and tablets the chart box does not scroll, the page does. So after typing, keep the
 * line being typed on screen: above the bottom tabs or the on-screen keyboard, below the toolbar.
 */
function followCaret() {
  const ta = body();
  if (!compact.matches || document.activeElement !== ta) return;
  const cs = getComputedStyle(ta);
  const lineH = parseFloat(cs.lineHeight) || 24;
  let line = 0;
  for (let i = ta.value.indexOf("\n"); i !== -1 && i < ta.selectionStart; i = ta.value.indexOf("\n", i + 1)) line++;
  const top = ta.getBoundingClientRect().top + (parseFloat(cs.paddingTop) || 0) + line * lineH;
  const vv = window.visualViewport;
  const viewTop = vv ? vv.offsetTop : 0;
  const viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const nav = /** @type {HTMLElement|null} */ (document.querySelector(".bottom-nav"))?.getBoundingClientRect();
  const kbEl = /** @type {HTMLElement|null} */ (document.getElementById("kbAccessory"));
  const kbRect = kbEl && !kbEl.hidden ? kbEl.getBoundingClientRect() : null;
  const floor = Math.min(viewBottom, nav && nav.height ? nav.top : viewBottom, kbRect && kbRect.height ? kbRect.top : viewBottom) - 12;
  const bar = /** @type {HTMLElement|null} */ (document.querySelector(".editor-toolbar"))?.getBoundingClientRect();
  const ceiling = Math.max(viewTop, bar ? bar.bottom : 0) + 8;
  if (top + lineH > floor) window.scrollBy({ top: top + lineH - floor, behavior: "instant" });
  else if (top < ceiling) window.scrollBy({ top: top - ceiling, behavior: "instant" });
}

/** @param {string} pane */
function setPane(pane) {
  const prev = $("editorPanes").dataset.pane;
  if (prev === pane && $("view-editor").dataset.pane === pane) return;
  if (prev === "edit" || prev === "preview") paneScroll[prev] = window.scrollY;
  $("editorPanes").dataset.pane = pane;
  $("view-editor").dataset.pane = pane;
  // Only the Edit/View buttons; the section and pane box also carry data-pane for CSS.
  $$("button[data-pane]").forEach((b) => { const on = b.dataset.pane === pane; b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on)); });
  if (pane === "preview") renderPreview(); else requestAnimationFrame(autosize);
  if (pane === "edit" || pane === "preview") {
    const targetY = paneScroll[pane] || 0;
    requestAnimationFrame(() => { if (Math.abs(window.scrollY - targetY) > 2) window.scrollTo({ top: targetY, behavior: "instant" }); });
  }
}

/** @param {string} id @param {string} value */
function pushHistory(id, value) {
  const h = hist(id);
  if (value === h.last) return;
  h.undo.push(h.last);
  if (h.undo.length > MAX_HIST_STEPS) h.undo.shift();
  h.last = value;
  updateHistoryButtons();
}

/** @param {"undo"|"redo"} dir */
function step(dir) {
  const s = store.active();
  if (!s || s.readonly) return;
  clearTimeout(historyTimer);
  pushHistory(s.id, body().value);
  const h = hist(s.id);
  const from = dir === "undo" ? h.undo : h.redo;
  const to = dir === "undo" ? h.redo : h.undo;
  const value = from.pop();
  if (value === undefined) return;
  to.push(h.last);
  h.last = value;
  const ta = body();
  const sel = ta.selectionStart ?? value.length;
  ta.value = value;
  if (document.activeElement === ta) ta.setSelectionRange(Math.min(sel, value.length), Math.min(sel, value.length));
  saveBodyText(s, value);
  autosize();
  followCaret();
  updateHistoryButtons();
  queueRender();
}
const undo = () => step("undo");
const redo = () => step("redo");

function updateHistoryButtons() {
  const s = store.active();
  const h = s ? history.get(s.id) : null;
  /** @type {HTMLButtonElement} */ ($("undoBtn")).disabled = !h || !h.undo.length || Boolean(s?.readonly);
  /** @type {HTMLButtonElement} */ ($("redoBtn")).disabled = !h || !h.redo.length || Boolean(s?.readonly);
  const af = /** @type {HTMLButtonElement|null} */ (document.getElementById("autoFormatBtn"));
  if (af) {
    af.hidden = Boolean(s?.readonly);
    af.disabled = !s || Boolean(s.readonly) || !s.body.trim();
  }
}

/** Auto-format raw pasted text in the editor: clean sections, chords, metadata & long-line wrapping (with 1-click Undo). */
async function runAutoFormat() {
  const s = store.active();
  const ta = body();
  if (!s || s.readonly || !ta.value.trim()) return;
  clearTimeout(historyTimer);
  const h = hist(s.id);
  pushHistory(s.id, ta.value);
  const { autoFormatChart } = await import("../core/chart-format.js");
  const res = autoFormatChart(ta.value);
  /** @type {Partial<import("../core/store.js").Song>} */
  const patch = {};
  let appliedMeta = false;
  if ((!s.title || s.title === "Untitled") && res.title) { patch.title = res.title; title().value = res.title; appliedMeta = true; }
  if (!s.artist && res.artist) { patch.artist = res.artist; appliedMeta = true; }
  if (s.manualKey === "auto" && res.manualKey && res.manualKey !== "auto") { patch.manualKey = res.manualKey; appliedMeta = true; }
  if (!s.capo && res.capo) { patch.capo = res.capo; appliedMeta = true; }
  if (!s.bpm && res.bpm) { patch.bpm = res.bpm; appliedMeta = true; }
  if (res.links.length && !s.links.length) { patch.links = res.links; appliedMeta = true; }
  if (!res.changed && !appliedMeta) {
    updateHistoryButtons();
    toast(t("alreadyFormatted", "Already cleanly formatted"), "info");
    return;
  }
  patch.body = res.body;
  ta.value = res.body;
  h.redo = [];
  pushHistory(s.id, res.body);
  store.update(s, patch);
  autosize();
  updateHistoryButtons();
  refreshEditor();
  const note = res.changes.length ? ` (${res.changes.join(", ")})` : "";
  toast(t("chartFormatted", "Chart formatted{n}", { n: note }), "success", { ms: 3200 });
}

/** @param {"saving"|"saved"|"error"|"readonly"} state */
function setSaveState(state) {
  const el = $("saveState");
  el.dataset.state = state;
  el.textContent = state === "saving" ? t("saving", "Saving…") : state === "error" ? "!" : state === "readonly" ? t("readOnly", "Read only") : t("savedNow", "Saved");
}

/** Insert text at the cursor (or the end). @param {string} text @param {boolean} [onNewLine] */
export function insertAtCursor(text, onNewLine = false) {
  const ta = body();
  const s = store.active();
  if (!s || s.readonly) return;
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? start;
  let before = ta.value.slice(0, start);
  if (onNewLine && before && !before.endsWith("\n")) before += "\n";
  ta.value = before + text + ta.value.slice(end);
  const pos = before.length + text.length;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(pos, pos);
  ta.dispatchEvent(new Event("input"));
}

/** On a lyric line insert [G]; on a chord line or blank line insert "G ". @param {string} chord */
function insertChord(chord) {
  const ta = body();
  const pos = ta.selectionStart ?? ta.value.length;
  const lineStart = ta.value.lastIndexOf("\n", pos - 1) + 1;
  const lineEnd = ta.value.indexOf("\n", pos);
  const line = ta.value.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  tick();
  if (!line.trim() || isChordLine(line)) {
    const prev = ta.value.slice(lineStart, pos);
    insertAtCursor((prev && !/\s$/.test(prev) ? " " : "") + chord + " ");
  } else {
    insertAtCursor(`[${chord}]`);
  }
}

/** Add the demo, replacing a blank starter song so the library stays clean. */
export function addDemoSong() {
  // createSong drops any blank starter song (and remembers it as deleted).
  return store.createSong({ ...DEMO_SONG });
}

function addDemo() {
  const existing = store.songs.find((s) => s.title === DEMO_SONG.title && s.body === DEMO_SONG.body);
  if (existing) { store.open(existing.id); app.show("editor"); return; }
  addDemoSong();
  toast(t("demoAdded", "Demo song added"), "success");
  app.show("editor");
}

/** On a phone the chart and the box are separate panes; the hidden one is not drawn until it is shown. */
const previewHidden = () => compact.matches && $("editorPanes").dataset.pane === "edit";
/** What each box last showed, kept here (not in an attribute) so a long chart isn't copied into the page twice. */
const shown = new WeakMap();
/** Replace a box's markup only when it changed. @param {HTMLElement} el @param {string} html */
function setHtml(el, html) { if (shown.get(el) !== html) { el.innerHTML = html; shown.set(el, html); } }

/** Draw the preview, chips and chord bar once per frame. Short charts update fast; long ones wait a beat. @param {boolean} [typing] */
function queueRender(typing = false) {
  if (renderQueued) return;
  renderQueued = true;
  const go = () => requestAnimationFrame(() => { renderQueued = false; if (!typing) syncBodyInput(); if (!previewHidden()) renderPreview(); updateMeta(); updateQuickstart(); renderChordBar(); });
  if (typing) setTimeout(go, (body().value.length > 5000 ? 80 : 32)); else go();
}

/** Phones & split-pane tablets: work out the size at which the widest line fits, so chords stay over their words. */
function fitPreview() {
  const out = $("preview");
  const fit = matchMedia("(max-width: 640px), (min-width: 961px) and (max-width: 1279px)").matches;
  const px = fit && store.settings.viewMode !== "lyrics" ? fitChart(out, 12) : 0;
  if (!px) { out.style.removeProperty("--chart-fit"); return; }
  out.style.setProperty("--chart-fit", `${px}px`);
}

export function renderPreview() {
  const s = store.active();
  const out = $("preview");
  if (!s) { setHtml(out, ""); return; }
  const mode = /** @type {any} */ (store.settings.viewMode);
  const src = chartForMode(s, mode);
  const html = src.text.trim() ? linesToHtml(buildLines(src.text, src.opts)) : `<div class="chart-empty">${esc(t("preview", "Preview"))}</div>`;
  // Replacing identical markup would restart the page's layout and drop a tapped chord's highlight.
  setHtml(out, html);
  fitPreview();
}

function updateQuickstart() {
  const s = store.active();
  $("quickstart").hidden = Boolean(s && (s.body.trim() || s.readonly));
}

function syncTitleFull() {
  const el = document.getElementById("songTitleFull");
  if (!el) return;
  const inp = title();
  const v = inp.value.trim();
  el.textContent = v;
  el.classList.toggle("overflown", Boolean(v) && document.activeElement !== inp && inp.scrollWidth > inp.clientWidth + 4);
}

function updateMeta() {
  const s = store.active();
  const chips = $("metaChips");
  if (!s) { setHtml(chips, ""); return; }
  const k = soundingKey(s);
  const tr = effectiveTranspose(s);
  const capo = effectiveCapo(s);
  const by = [s.artist ? `<b>${esc(s.artist)}</b>` : "", s.bpm ? `${s.bpm} BPM` : ""].filter(Boolean).join(" · ");
  const ex = [s.creator ? `arr. ${esc(s.creator)}` : "", s.genre, s.mood].filter(Boolean).map(esc).join(" · ");
  const parts = [];
  if (by || ex) parts.push(`<span class="song-byline${by ? " has-main" : ""}">${by}${ex ? `<span class="meta-extra">${by ? " · " : ""}${ex}</span>` : ""}</span>`);
  if (s.description?.trim()) parts.push(`<span class="song-cue">${esc(s.description.trim())}</span>`);
  parts.push(`<button type="button" class="chip key" data-open-key="key" title="${esc(t("keyAndCapo", "Key & capo"))}">${esc(t("key", "Key"))} ${esc(pretty(keyShort(k)))}${tr ? ` <small>${esc(signed(tr))}</small>` : ""}</button>`);
  parts.push(`<button type="button" class="chip${capo ? "" : " muted"}" data-open-key="capo" title="${esc(t("capo", "Capo"))}">${capo ? `${esc(t("capoN", "Capo {n}", { n: capo }))} · ${esc(pretty(keyShort(shapeKey(s))))}` : `+ ${esc(t("capo", "Capo"))}`}</button>`);
  if (!s.readonly) {
    const stCls = s.status === "final" ? " status-final" : s.status === "draft" ? " status-draft" : " muted";
    const stLbl = s.status === "final" ? `${icon("check")}${esc(t("statusFinal", "Final"))}` : s.status === "draft" ? esc(t("statusDraft", "In progress")) : `+ ${esc(t("chartStatus", "Status"))}`;
    parts.push(`<button type="button" class="chip${stCls}" data-cycle-status title="${esc(t("chartStatusHint", "Tap to switch status: In progress or Final"))}">${stLbl}</button>`);
  }
  setHtml(chips, parts.join(""));
  const links = (s.links || []).map((l) => {
    const href = safeHref(l.url);
    const rawName = (l.name || "").trim();
    const name = !href ? "" : (!rawName || /^chord reference$/i.test(rawName) ? friendlyLinkName(href) : rawName);
    return { name, href };
  }).filter((l) => l.href);
  const box = $("songLinks");
  box.hidden = !links.length;
  const linksHtml = links.length ? `<span class="mini-label">${esc(t("links", "Links"))}</span>` + links.map((l) => {
    const yt = youtubeId(l.href);
    // YouTube plays in the floating player (loaded only when tapped); other links open in a new tab.
    const mainChip = yt ? `<button type="button" class="chip link-chip yt-chip" data-yt="${esc(yt)}" data-name="${esc(l.name)}">${icon("youtube")}${esc(l.name)}</button>`
      : `<a class="chip link-chip" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer nofollow">${esc(l.name)}<span aria-hidden="true">↗</span></a>`;
    return `<span class="link-pill">${mainChip}<button type="button" class="chip link-copy" data-copy-url="${esc(l.href)}" aria-label="${esc(t("copyLink", "Copy link"))}: ${esc(l.name)}" title="${esc(t("copyLink", "Copy link"))}">${icon("copy")}</button></span>`;
  }).join("") : "";
  // Rebuilding unchanged links on every key would drop focus from a video chip and reset its play state.
  setHtml(box, linksHtml);
  paintLinkChips();
  $("editorHeading").textContent = s.title || t("untitled", "Untitled");
  $("keyPillValue").textContent = pretty(keyShort(k));
  const kc = document.getElementById("keyPillCapo");
  if (kc) {
    const sub = [tr ? signed(tr) : "", capo ? `C${capo}` : ""].filter(Boolean).join("·");
    kc.hidden = !sub;
    kc.textContent = sub;
  }
  $("keyPill").title = `${t("keyAndCapo", "Key & capo")}: ${pretty(k.name)}`;
  requestAnimationFrame(syncTitleFull);
  const stats = $("editStats");
  if (stats) {
    const sig = `${s.id}\u0000${s.updatedAt}\u0000${s.manualKey}\u0000${s.transpose}\u0000${s.capo}\u0000${store.settings.enharmonicPref}\u0000${s.body.length}`;
    if (statsSig !== sig) {
      statsSig = sig;
      if (!s.body.trim()) { stats.textContent = ""; }
      else {
        const uc = uniqueChords(s.body, renderOptions(s)).length;
        const sec = (s.body.match(/^##\s+\S/gm) || []).length;
        stats.textContent = [
          sec ? t(sec === 1 ? "sectionCount1" : "sectionsCount", sec === 1 ? "1 section" : "{n} sections", { n: sec }) : "",
          uc ? t(uc === 1 ? "chordCount1" : "chordsCount", uc === 1 ? "1 chord" : "{n} chords", { n: uc }) : ""
        ].filter(Boolean).join(" · ");
      }
    }
  }
}

function renderChordBar() {
  const s = store.active();
  const bar = $("chordBar");
  if (!s || s.readonly) { bar.hidden = true; return; }
  bar.hidden = false;
  // Chips follow the key you see on the chart, so they change when you transpose or pick a key.
  const key = shapeKey(s);
  const used = uniqueChords(s.body, renderOptions(s, "chords")).slice(0, 8);
  const type = CHORD_TYPES.some((x) => x.id === barType) ? barType : "triad";
  const list = [...new Set([...chordsForKey(key, type).map((c) => c.name), ...used])];
  const select = `<select class="select cp-type" id="barType" aria-label="${esc(t("chordType", "Chord type"))}">${CHORD_TYPES.map((x) => `<option value="${x.id}"${/** @type {any} */ (x).more ? " data-more" : ""}${x.id === type ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select>`;
  const html = select + list.map((c) => `<button type="button" class="chip chord-chip" data-chord="${esc(c)}">${esc(pretty(c))}</button>`).join("");
  if (bar.dataset.html !== html) { bar.innerHTML = html; bar.dataset.html = html; }
  const kb = document.getElementById("kbAccessory");
  if (kb) {
    const kbHtml = `<button type="button" class="chip" data-kb-act="undo" aria-label="Undo">↶</button><button type="button" class="chip" data-kb-act="redo" aria-label="Redo">↷</button><button type="button" class="chip" data-kb-act="inline">[ ]</button><button type="button" class="chip" data-kb-act="sec">##</button>` +
      used.slice(0, 6).map((c) => `<button type="button" class="chip" data-chord="${esc(c)}">${esc(pretty(c))}</button>`).join("");
    if (kb.dataset.html !== kbHtml) { kb.innerHTML = kbHtml; kb.dataset.html = kbHtml; }
  }
}

/** Semitone shift between stored written key and displayed editing key (0 when editing a custom per-mode chart). @param {import("../core/store.js").Song} s */
function editSteps(s) {
  const mode = store.settings.viewMode;
  if (mode !== "chords" && s.modes && typeof s.modes[/** @type {"lyrics"} */ (mode)] === "string") return 0;
  return effectiveTranspose(s) - effectiveCapo(s);
}

/** Text shown in #songBody: custom per-mode text if customized, else main chart transposed into the exact active key. @param {import("../core/store.js").Song} s */
function displayBodyText(s) {
  const mode = store.settings.viewMode;
  if (mode !== "chords" && s.modes && typeof s.modes[/** @type {"lyrics"} */ (mode)] === "string") return s.modes[/** @type {"lyrics"} */ (mode)] || "";
  const steps = editSteps(s);
  if (!steps) return s.body || "";
  const flats = prefersFlats(shapeKey(s), /** @type {any} */ (store.settings.enharmonicPref));
  return mapChords(s.body || "", (c) => transposeChord(c, steps, flats));
}

/** Persist #songBody edits back to either the active custom mode or the stored written key. @param {import("../core/store.js").Song} s @param {string} val */
function saveBodyText(s, val) {
  const mode = store.settings.viewMode;
  if (mode !== "chords" && s.modes && typeof s.modes[/** @type {"lyrics"} */ (mode)] === "string") {
    store.update(s, { modes: { ...s.modes, [mode]: val } });
    return;
  }
  const steps = editSteps(s);
  if (!steps) { store.update(s, { body: val }); return; }
  const flats = prefersFlats(writtenKey(s), /** @type {any} */ (store.settings.enharmonicPref));
  store.update(s, { body: mapChords(val, (c) => transposeChord(c, -steps, flats)) });
}

let lastEditKey = "";
/** Keep #songBody synced when song, key, capo, or view mode changes. @param {boolean} [force] */
function syncBodyInput(force = false) {
  const s = store.active();
  if (!s) return;
  const mode = store.settings.viewMode;
  const isCustom = mode !== "chords" && Boolean(s.modes && typeof s.modes[/** @type {"lyrics"} */ (mode)] === "string");
  const sig = `${s.id}|${mode}|${isCustom ? 1 : 0}|${editSteps(s)}|${store.settings.enharmonicPref}`;
  const ta = body();
  if (force || sig !== lastEditKey || document.activeElement !== ta) {
    const next = displayBodyText(s);
    if (ta.value !== next) {
      const selStart = ta.selectionStart;
      const selEnd = ta.selectionEnd;
      const y = window.scrollY;
      const wasFocused = document.activeElement === ta;
      ta.value = next;
      if (wasFocused && selStart !== null && selEnd !== null) {
        ta.setSelectionRange(Math.min(selStart, next.length), Math.min(selEnd, next.length));
      }
      if (window.scrollY !== y) window.scrollTo({ top: y, behavior: "instant" });
    }
    lastEditKey = sig;
  }
  const bar = document.getElementById("editModeBar");
  if (!bar) return;
  if (s.readonly) { bar.hidden = true; return; }
  if (mode !== "chords") {
    bar.hidden = false;
    bar.innerHTML = isCustom
      ? `<span class="edit-pill">${esc(t("customView", "Custom"))}</span><button type="button" class="edit-pill-btn" data-mode-act="reset">${esc(t("resetView", "Reset"))}</button>`
      : `<button type="button" class="edit-pill-btn" data-mode-act="fork">${esc(t("editSeparately", "Edit separately"))}</button>`;
  } else if (editSteps(s) !== 0) {
    bar.hidden = false;
    bar.innerHTML = `<span class="edit-pill">${esc(t("editingInKey", "Key {key}", { key: pretty(keyShort(shapeKey(s))) }))}</span>`;
  } else {
    bar.hidden = true;
    bar.innerHTML = "";
  }
}

function updateSetlistBar() {
  const cur = store.currentSetlist();
  const bar = $("setlistBar");
  bar.hidden = !cur;
  if (!cur) return;
  $("setlistBarTitle").textContent = t("setlistOf", "{title} · {i} of {n}", { title: cur.set.title, i: cur.index + 1, n: cur.songs.length });
  /** @type {HTMLButtonElement} */ ($("setPrevBtn")).disabled = cur.index <= 0;
  /** @type {HTMLButtonElement} */ ($("setNextBtn")).disabled = cur.index >= cur.songs.length - 1;
  const badge = $("setlistSyncBadge");
  const syncBtn = $("setSyncBtn");
  const isLive = Boolean(cur.set.liveId);
  const isSource = Boolean(cur.set.source);
  if (badge) {
    badge.hidden = !isLive && !isSource;
    if (isLive) badge.textContent = t("driveLive", "Live");
    else if (isSource) badge.textContent = t("driveSynced", "Drive");
  }
  if (syncBtn) syncBtn.hidden = !isLive && !isSource;
  const strip = $("setlistStrip");
  if (strip) {
    const slots = cur.set.items.filter((it) => cur.songs.some((x) => x.id === it.songId));
    const html = cur.songs.length > 1 ? cur.songs.map((song, i) => {
      const on = i === cur.index;
      return `<button type="button" class="setlist-pill${on ? " active" : ""}" data-set-idx="${i}"${on ? ' aria-current="true"' : ""}><b>${i + 1}.</b><span>${esc(song.title)}</span><small>${esc(pretty(keyShort(soundingKey(song, slots[i] || null))))}</small></button>`;
    }).join("") : "";
    if (strip.dataset.html !== html) { strip.innerHTML = html; strip.dataset.html = html; }
    strip.hidden = cur.songs.length <= 1;
    if (strip.scrollWidth > strip.clientWidth) strip.querySelector(".setlist-pill.active")?.scrollIntoView({ block: "nearest", inline: "center" });
  }
}

/** Show which video link is loaded in the player, and whether tapping it will pause or play. */
function paintLinkChips() {
  const m = app.media;
  for (const b of $$("#songLinks [data-yt]")) {
    const on = b.dataset.yt === m.id;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on && m.playing));
    const want = on && m.playing ? "pause" : on ? "play" : "youtube";
    if (b.dataset.ic !== want) { b.dataset.ic = want; b.querySelector("svg")?.replaceWith(document.createRange().createContextualFragment(icon(want))); }
    b.title = on && m.playing ? t("pause", "Pause") : t("playHere", "Play here");
  }
}

/** @param {number} d */
export function stepSetlist(d) {
  const cur = store.currentSetlist();
  if (cur) { store.playSetlist(cur.set.id, cur.index + d); return; }
  if (store.active()?.readonly || store.songs.length <= 1) return;
  const idx = Math.max(0, store.songs.findIndex((s) => s.id === store.activeId));
  const next = Math.min(store.songs.length - 1, Math.max(0, idx + d));
  if (next !== idx) store.open(store.songs[next].id);
}

/** Load the active song into the editor. */
export function loadSong() {
  const s = store.active();
  const ro = Boolean(s?.readonly);
  // On a phone a song you open is usually read, not edited: a song with a chart opens on View,
  // an empty one on Edit. Switching songs is the only time the pane changes by itself.
  const id = s?.id || "";
  const sameSong = id === loadedId;
  if (!sameSong) { loadedId = id; paneScroll.edit = 0; paneScroll.preview = 0; setPane(!ro && !s?.body.trim() ? "edit" : "preview"); }
  const nextTitle = s ? (s.title === "Untitled" && !s.body ? "" : s.title) : "";
  if (title().value !== nextTitle) title().value = nextTitle;
  title().readOnly = ro;
  const ta = body();
  const nextBody = s ? displayBodyText(s) : "";
  if (!(sameSong && document.activeElement === ta && nextBody === ta.value)) {
    if (ta.value !== nextBody) {
      const selStart = ta.selectionStart;
      const selEnd = ta.selectionEnd;
      const y = window.scrollY;
      const wasFocused = sameSong && document.activeElement === ta;
      ta.value = nextBody;
      if (wasFocused && selStart !== null && selEnd !== null) {
        ta.setSelectionRange(Math.min(selStart, nextBody.length), Math.min(selEnd, nextBody.length));
      }
      if (sameSong && window.scrollY !== y) window.scrollTo({ top: y, behavior: "instant" });
    }
  }
  ta.readOnly = ro;
  lastEditKey = "";
  $("sharedBanner").hidden = !ro;
  if (s) hist(s.id);
  setSaveState(ro ? "readonly" : "saved");
  updateHistoryButtons();
  updateSetlistBar();
  refreshEditor();
  requestAnimationFrame(autosize);
}

/** Re-render everything that depends on settings or key. */
export function refreshEditor() {
  const mode = store.settings.viewMode;
  $$("button[data-mode]").forEach((b) => { const on = b.dataset.mode === mode; b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on)); });
  const hearOn = mode === "chords" || mode === "chords-only";
  const vb = document.getElementById("chartVoiceBtn"); if (vb) vb.hidden = !hearOn;
  const ph = document.getElementById("previewHint"); if (ph) ph.hidden = !hearOn;
  syncBodyInput();
  updateMeta();
  updateQuickstart();
  renderChordBar();
  renderPreview();
  paintIcons($("view-editor"));
  requestAnimationFrame(autosize);
}
