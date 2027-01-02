// @ts-check
import { $, $$, esc, icon, toast, relativeTime, paintIcons } from "./dom.js";
import { t, getLang } from "./i18n.js";
import { store, app, soundingKey, tick, renderOptions, profileName } from "./ctx.js";
import { keyShort, pretty } from "../core/music.js";
import { buildLines, linesToHtml } from "../core/chart.js";
import { openShare, openSetlistEditor, printSetlist, openBankManager, openLinksImport, startTour, openConflictsSheet, openChordSheet, bindChordTaps } from "./sheets-lazy.js";
import { normalizeSongTitle } from "../core/title-norm.js";
import { addDemoSong } from "./editor.js";

/** @type {"all"|"favorites"|"shared"|"setlists"|"bank"|"trash"} */
let filter = "all";
let setTagFilter = "";
let statusFilter = "";
let keyFilter = "";
let bpmFilter = "";
let query = "";
/** Wide screens show the tapped song's chart beside the list (phones open it). */
const wide = matchMedia("(min-width: 900px)");
/** Song shown beside the list ("" = the open song). */
let peekId = "";
/** Items shown per page across all tabs; keeps pages short & fast. */
const PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 50;
let page = 1;
let showAllRows = false;
/** @type {ReturnType<typeof setTimeout>|undefined} */
let searchTimer;

/** Accent- and case-insensitive text for search. @param {string} s */
const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Cache folded search strings per song so typing never re-normalizes unchanged charts. @type {Map<string, { sig: string, text: string }>} */
const songFoldCache = new Map();
/** @param {import("../core/store.js").Song} s */
function songSearchText(s) {
  const sig = `${s.updatedAt}|${s.status || ""}|${s.title.length}|${s.body.length}`;
  const hit = songFoldCache.get(s.id);
  if (hit && hit.sig === sig) return hit.text;
  const st = s.status === "draft" ? "in progress draft" : s.status === "final" ? "final ready" : "";
  const text = fold(`${s.title} ${s.artist} ${s.creator} ${s.genre} ${s.mood || ""} ${st} ${s.body}`);
  if (songFoldCache.size > 500) songFoldCache.clear();
  songFoldCache.set(s.id, { sig, text });
  return text;
}
const ctxMenu = () => import("./contextmenu.js");
const detailMod = () => import("./setlist-detail.js");
const menuDeps = () => ({
  openShare,
  openSetlistEditor,
  openSetlistDetail: (/** @type {string} */ id) => detailMod().then((m) => m.openSetlistDetail(id)),
  printSetlist,
  openSetlistsFilter
});

/** Sync URL and nav highlight when switching library filters. @param {string} f @param {boolean} [push] */
function syncFilterUrl(f, push = false) {
  const path = f === "setlists" ? "/setlists" : f === "favorites" ? "/favorites" : f === "shared" ? "/shared" : f === "trash" ? "/trash" : "/songs";
  if (push && app.view === "songs" && location.pathname !== path) history.pushState(null, "", path);
  if (app.view === "songs") {
    const navView = f === "setlists" ? "setlists" : "songs";
    document.querySelectorAll("button[data-view]").forEach((b) => {
      const el = /** @type {HTMLElement} */ (b);
      const on = el.dataset.view === navView;
      el.classList.toggle("active", on);
      if (on) el.setAttribute("aria-current", "page"); else el.removeAttribute("aria-current");
    });
  }
}

export function initLibrary() {
  const search = /** @type {HTMLInputElement} */ ($("librarySearch"));
  search.addEventListener("input", () => {
    query = search.value;
    page = 1;
    showAllRows = false;
    clearTimeout(searchTimer);
    if (store.songs.length > 300) searchTimer = setTimeout(renderLibrary, 120); else renderLibrary();
  });
  $$("button[data-filter]").forEach((b) => b.addEventListener("click", () => {
    page = 1;
    showAllRows = false;
    peekId = "";
    setTagFilter = "";
    statusFilter = "";
    keyFilter = "";
    bpmFilter = "";
    filter = /** @type {any} */ (b.dataset.filter);
    syncFilterUrl(filter, true);
    renderLibrary();
  }));
  $("librarySort").addEventListener("change", () => {
    page = 1;
    try { localStorage.setItem("sonata_library_sort", /** @type {HTMLSelectElement} */ ($("librarySort")).value); } catch { /* ignore */ }
    renderLibrary();
  });
  try {
    const s = localStorage.getItem("sonata_library_sort");
    if (s && [.../** @type {HTMLSelectElement} */ ($("librarySort")).options].some((o) => o.value === s)) {
      /** @type {HTMLSelectElement} */ ($("librarySort")).value = s;
    }
  } catch { /* ignore */ }
  $("newSongBtn").addEventListener("click", () => { newSong(); });
  $("newSetlistBtn").addEventListener("click", () => openSetlistEditor());
  const fab = document.createElement("button");
  fab.type = "button";
  fab.id = "mobFab";
  fab.className = "mob-fab";
  fab.addEventListener("click", () => (filter === "setlists" ? openSetlistEditor() : newSong()));
  $("view-songs")?.appendChild(fab);
  const popMenu = async (/** @type {string} */ id, /** @type {any[]} */ items) => {
    const r = $(id).getBoundingClientRect();
    (await ctxMenu()).openContextMenu({ x: r.right, y: r.bottom + 4, items });
  };
  $("newMobileBtn")?.addEventListener("click", () => popMenu("newMobileBtn", [
    { label: t("newSong", "New song"), icon: "plus", onSelect: () => newSong() },
    { label: t("importSongs", "Import"), icon: "download", onSelect: () => openLinksImport() },
    { label: t("newSetlist", "New setlist"), icon: "list", onSelect: () => openSetlistEditor() }
  ]));
  $("songsMoreBtn")?.addEventListener("click", () => popMenu("songsMoreBtn", [
    { label: t("filterBank", "Song Bank"), icon: "bank", onSelect: () => { setLibraryFilter("bank"); syncFilterUrl("bank", true); } },
    { label: store.trash.length ? `${t("filterTrash", "Trash")} (${store.trash.length})` : t("filterTrash", "Trash"), icon: "trash", onSelect: () => { setLibraryFilter("trash"); syncFilterUrl("trash", true); } }
  ]));
  $("libraryList").addEventListener("click", onListClick);
  $("libraryList").addEventListener("contextmenu", onListContextMenu);
  $("libraryList").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const row = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest(".row[data-id]:not(.set-row):not(.trash-row)"));
    if (!row || !/** @type {HTMLElement} */ (e.target).closest('[data-act="open"]')) return;
    e.preventDefault();
    peekId = "";
    store.exitSetlist();
    store.open(row.getAttribute("data-id") || "");
    app.show("editor");
  });
  $("libraryList").addEventListener("dblclick", (e) => {
    const row = /** @type {HTMLElement} */ (e.target).closest("[data-id]");
    if (!row || !wide.matches || !/** @type {HTMLElement} */ (e.target).closest('[data-act="open"]')) return;
    peekId = "";
    store.exitSetlist(); store.open(row.getAttribute("data-id") || ""); app.show("editor");
  });
  bindChordTaps($("songPeek"), { canPlay: () => store.settings.viewMode !== "lyrics", onDiagram: openChordSheet });
  $("songPeek").addEventListener("click", (e) => {
    const b = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("button"));
    const id = $("songPeek").dataset.id || "";
    if (!b || !store.song(id)) return;
    peekId = "";
    store.exitSetlist();
    if (b.id === "peekEdit") { store.open(id); app.show("editor"); }
    if (b.id === "peekPresent") { store.open(id); app.openStage(); }
    if (b.id === "peekShare") { store.open(id); openShare(); }
  });
  wide.addEventListener("change", () => { if (app.view === "songs") renderLibrary(); });
  store.on("change", (/** @type {string} */ kind) => {
    if (kind === "library") { recentSoon(); if (app.view === "songs") renderSoon(); }
    else if (kind === "settings" && app.view === "songs") renderSoon();
  });
  store.on("song-open", () => { recentSoon(); if (app.view === "songs") renderSoon(); });
  $("recentList").addEventListener("click", (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const pinBtn = /** @type {HTMLElement|null} */ (target.closest("[data-pin-recent]"));
    if (pinBtn) {
      e.stopPropagation();
      togglePin(pinBtn.dataset.pinRecent || "");
      return;
    }
    const b = /** @type {HTMLElement|null} */ (target.closest("[data-recent]"));
    if (!b) return;
    store.exitSetlist();
    store.open(b.dataset.recent || "");
    app.show("editor");
  });
  $("recentList").addEventListener("contextmenu", async (e) => {
    const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-recent]"));
    const id = btn?.dataset.recent || "";
    if (!id || !store.song(id)) return;
    e.preventDefault();
    (await ctxMenu()).openSongContextMenu(id, e.clientX, e.clientY, menuDeps());
  });
  renderLibrary();
}

let soon = 0;
function renderSoon() { cancelAnimationFrame(soon); soon = requestAnimationFrame(renderLibrary); }
let recentTimer = /** @type {any} */ (0);
function recentSoon() { clearTimeout(recentTimer); recentTimer = setTimeout(renderRecent, 250); }

/** @param {"all"|"favorites"|"shared"|"setlists"|"bank"|"trash"} f */
export function setLibraryFilter(f) {
  if (filter === f) return;
  filter = f;
  page = 1;
  showAllRows = false;
  peekId = "";
  setTagFilter = "";
  statusFilter = "";
  keyFilter = "";
  bpmFilter = "";
  if (app.view === "songs") renderLibrary();
}

export const currentLibraryFilter = () => filter;

export function openSetlistsFilter() {
  filter = "setlists";
  page = 1;
  showAllRows = false;
  syncFilterUrl("setlists", true);
  renderLibrary();
}

/** @param {string} id */
export function togglePin(id) {
  const s = store.song(id);
  if (!s) return;
  tick();
  store.update(s, { pinned: !s.pinned });
  renderRecent();
  if (app.view === "songs") renderLibrary();
}

/** @param {string} id */
export function toggleFavorite(id) {
  const s = store.song(id);
  if (!s) return;
  tick();
  store.update(s, { isFavorite: !s.isFavorite });
  renderLibrary();
}

/** @param {string} id */
export function toggleSetlistFavorite(id) {
  const set = store.setlists.find((x) => x.id === id);
  if (!set) return;
  tick();
  store.saveSetlist({ id: set.id, isFavorite: !set.isFavorite });
  renderLibrary();
}

/** Sidebar (desktop): pinned + recent songs with artist, live status, and relative touch time. */
export function renderRecent() {
  const host = document.getElementById("recentList");
  if (!host) return;
  const lang = getLang();
  const time = (/** @type {any} */ s) => Date.parse(s.lastOpenedAt || s.updatedAt || s.createdAt) || 0;
  const inActiveSet = new Set(store.currentSetlist()?.songs.map((x) => x.id) || []);
  const sorted = store.songs.slice().sort((a, b) => {
    const pd = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    return pd || (time(b) - time(a));
  }).slice(0, 8);

  if (!sorted.length) {
    const emptyHtml = `<p class="recent-empty">${esc(t("recentEmpty", "Songs you open show up here."))}</p>`;
    if (host.dataset.html !== emptyHtml) { host.innerHTML = emptyHtml; host.dataset.html = emptyHtml; }
    return;
  }

  const pinned = sorted.filter((s) => s.pinned);
  const recent = sorted.filter((s) => !s.pinned);

  const rowHtml = (/** @type {import("../core/store.js").Song} */ s) => {
    const isActive = s.id === store.activeId;
    const k = !s.body.trim() && s.manualKey === "auto" ? "–" : pretty(keyShort(soundingKey(s)));
    const status = isActive
      ? t("statusEditing", "Open")
      : inActiveSet.has(s.id)
        ? t("statusInSet", "In setlist")
        : s.inBank && store.bank.fileId
          ? t("statusLiveBank", "Live")
          : s.origin
            ? t("statusShared", "Shared")
            : "";
    const meta = [s.artist || s.genre, status, relativeTime(s.lastOpenedAt || s.updatedAt, lang)].filter(Boolean).map(esc).join(" · ");
    return `<div class="recent-row${isActive ? " active" : ""}${s.pinned ? " pinned" : ""}">
      <button type="button" class="recent-item${isActive ? " active" : ""}" data-recent="${esc(s.id)}">
        <span class="recent-key">${esc(k)}</span>
        <span class="recent-body">
          <span class="recent-top"><span class="recent-title">${esc(s.title || t("untitled", "Untitled"))}</span>${isActive ? '<span class="recent-live-dot" aria-hidden="true"></span>' : ""}</span>
          <span class="recent-meta">${meta}</span>
        </span>
      </button>
      <button type="button" class="icon-btn small recent-pin${s.pinned ? " on" : ""}" data-pin-recent="${esc(s.id)}" aria-label="${esc(s.pinned ? t("unpin", "Unpin") : t("pin", "Pin"))}" title="${esc(s.pinned ? t("unpin", "Unpin") : t("pin", "Pin"))}">${icon("pin")}</button>
    </div>`;
  };

  let html = "";
  if (pinned.length) {
    html += `<p class="recent-group-label">${esc(t("pinned", "Pinned"))}</p>` + pinned.map(rowHtml).join("");
    if (recent.length) html += `<p class="recent-group-label">${esc(t("recent", "Recent"))}</p>`;
  }
  html += recent.map(rowHtml).join("");
  if (host.dataset.html !== html) { host.innerHTML = html; host.dataset.html = html; }
}

export function newSong() {
  tick();
  store.createSong({}, profileName());
  app.show("editor");
  setTimeout(() => /** @type {HTMLInputElement} */ ($("songTitle")).focus(), 60);
}

/** @param {Event} e */
async function onListClick(e) {
  const target = /** @type {HTMLElement} */ (e.target);
  const tagFilterBtn = /** @type {HTMLElement|null} */ (target.closest("[data-set-tag-filter]"));
  if (tagFilterBtn) {
    setTagFilter = tagFilterBtn.dataset.setTagFilter || "";
    page = 1;
    showAllRows = false;
    renderLibrary();
    return;
  }
  const statusFilterBtn = /** @type {HTMLElement|null} */ (target.closest("[data-song-status-filter]"));
  if (statusFilterBtn) {
    statusFilter = statusFilterBtn.dataset.songStatusFilter || "";
    page = 1;
    showAllRows = false;
    renderLibrary();
    return;
  }
  const pageBtn = /** @type {HTMLElement|null} */ (target.closest("[data-page]"));
  if (pageBtn) {
    const next = Number(pageBtn.dataset.page);
    if (Number.isFinite(next) && next >= 1) {
      page = next;
      showAllRows = false;
      renderLibrary();
      $("libraryList").scrollIntoView({ block: "nearest" });
    }
    return;
  }
  const btn = /** @type {HTMLElement|null} */ (target.closest("[data-act]"));
  if (!btn) return;
  const id = btn.closest("[data-id]")?.getAttribute("data-id") || "";
  const act = btn.dataset.act;
  if (act === "open") {
    if (wide.matches && /** @type {MouseEvent} */ (e).detail < 2) {
      if (peekId === id) { peekId = ""; store.exitSetlist(); store.open(id); app.show("editor"); return; }
      peekId = id;
      renderLibrary();
      return;
    }
    peekId = "";
    store.exitSetlist(); store.open(id); app.show("editor");
  }
  else if (act === "fav") toggleFavorite(id);
  else if (act === "pin") togglePin(id);
  else if (act === "present") { store.exitSetlist(); store.open(id); app.openStage(); }
  else if (act === "share") { store.open(id); openShare(); }
  else if (act === "dup-shared") {
    const copy = store.duplicateSharedSong(id);
    if (copy) { toast(t("savedEditableCopy", "Saved your editable copy"), "success"); filter = "all"; renderLibrary(); app.show("editor"); }
  }
  else if (act === "refresh-shared") {
    btn.setAttribute("aria-busy", "true");
    try { await (await import("./liveset.js")).refreshSharedSong(id); } finally { btn.removeAttribute("aria-busy"); renderLibrary(); }
  }
  else if (act === "more") (await ctxMenu()).songMenu(id, menuDeps());
  else if (act === "set-open") { if (store.playSetlist(id)) app.show("editor"); else (await detailMod()).openSetlistDetail(id); }
  else if (act === "set-play") { if (store.playSetlist(id)) app.openStage(); else openSetlistEditor(id); }
  else if (act === "set-edit") (await detailMod()).openSetlistDetail(id);
  else if (act === "set-share") openShare(id);
  else if (act === "set-fav") toggleSetlistFavorite(id);
  else if (act === "set-more") (await ctxMenu()).setlistMenu(id, menuDeps());
  else if (act === "trash-restore" || act === "trash-purge" || act === "trash-empty") {
    (await import("./trash.js")).handleTrashAction(act, id, renderLibrary);
  }
  else if (act === "create") newSong();
  else if (act === "demo") { addDemoSong(); app.show("editor"); }
  else if (act === "import") openLinksImport();
  else if (act === "tour") startTour();
  else if (act === "tools") app.show("tools");
  else if (act === "create-set") openSetlistEditor();
  else if (act === "all") { filter = "all"; page = 1; showAllRows = false; syncFilterUrl("all", true); renderLibrary(); }
  else if (act === "bank") openBankManager();
  else if (act === "check-conflicts") openConflictsSheet();
  else if (act === "more-rows") { showAllRows = true; renderLibrary(); }
  else if (act === "paged-rows") { showAllRows = false; page = 1; renderLibrary(); }
  else if (act === "clear") { query = ""; setTagFilter = ""; statusFilter = ""; keyFilter = ""; bpmFilter = ""; page = 1; showAllRows = false; /** @type {HTMLInputElement} */ ($("librarySearch")).value = ""; renderLibrary(); }
  else if (act === "drive-signin") { const d = await app.loadDrive(); d?.signIn(); }
  else if (act === "dismiss-nudge") { try { sessionStorage.setItem("sonata_nudge", "1"); } catch {} renderLibrary(); }
}

/** @param {MouseEvent} e */
async function onListContextMenu(e) {
  const row = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest(".row[data-id]:not(.trash-row)"));
  if (!row) return;
  const id = row.getAttribute("data-id") || "";
  if (row.classList.contains("set-row")) {
    if (!store.setlists.some((x) => x.id === id)) return;
    e.preventDefault();
    (await ctxMenu()).openSetlistContextMenu(id, e.clientX, e.clientY, menuDeps());
    return;
  }
  if (!store.song(id)) return;
  e.preventDefault();
  (await ctxMenu()).openSongContextMenu(id, e.clientX, e.clientY, menuDeps());
}

/** @param {"title"|"recent"|"artist"|"key"|"oldest"} sort */
function sortSongs(sort) {
  const list = store.songs.slice();
  const by = (/** @type {(s: any) => string} */ f) => list.sort((a, b) => f(a).localeCompare(f(b), undefined, { sensitivity: "base", numeric: true }));
  const ts = (/** @type {any} */ s) => Date.parse(s.updatedAt || s.createdAt) || 0;
  if (sort === "title") by((s) => s.title);
  else if (sort === "artist") by((s) => s.artist || "\uffff");
  else if (sort === "key") list.sort((a, b) => soundingKey(a).tonic - soundingKey(b).tonic || a.title.localeCompare(b.title));
  else if (sort === "oldest") list.sort((a, b) => ts(a) - ts(b));
  else list.sort((a, b) => ts(b) - ts(a));
  return list;
}

/** @template T @param {T[]} items */
function paginate(items) {
  const total = items.length;
  const per = showAllRows ? MAX_PAGE_SIZE : PAGE_SIZE;
  if (total <= per) {
    return { slice: items, total, page: 1, totalPages: 1, start: total ? 1 : 0, end: total, per };
  }
  const totalPages = Math.max(1, Math.ceil(total / per));
  page = Math.max(1, Math.min(totalPages, page));
  const offset = (page - 1) * per;
  return { slice: items.slice(offset, offset + per), total, page, totalPages, start: offset + 1, end: Math.min(total, offset + per), per };
}

/** @param {{ total: number, page: number, totalPages: number, start: number, end: number, per: number }} pg */
function pagerHtml(pg) {
  if (pg.total <= PAGE_SIZE) return "";
  if (showAllRows && pg.totalPages === 1) {
    return `<div class="pager-bar"><span class="pager-info">${esc(t("showingAll", "Showing all {n}", { n: pg.total }))}</span><button type="button" class="btn small ghost" data-act="paged-rows">${esc(t("paginateRows", "Paginate ({n}/page)", { n: PAGE_SIZE }))}</button></div>`;
  }
  const nums = [];
  for (let i = 1; i <= pg.totalPages; i++) {
    if (i === 1 || i === pg.totalPages || Math.abs(i - pg.page) <= 1) nums.push(i);
    else if (nums[nums.length - 1] !== "…") nums.push("…");
  }
  const toggleBtn = showAllRows
    ? `<button type="button" class="btn small ghost pager-all" data-act="paged-rows">${esc(t("paginateRows", "Paginate ({n}/page)", { n: PAGE_SIZE }))}</button>`
    : `<button type="button" class="btn small ghost pager-all" data-act="more-rows">${esc(pg.total <= MAX_PAGE_SIZE ? t("showAllRows", "Show all ({n})", { n: pg.total }) : t("showPerPage", "{n} / page", { n: MAX_PAGE_SIZE }))}</button>`;
  return `<nav class="pager-bar" aria-label="${esc(t("pagination", "Pages"))}">
    <span class="pager-info">${esc(t("showingRange", "{a}–{b} of {n}", { a: pg.start, b: pg.end, n: pg.total }))}</span>
    <div class="pager-controls">
      <button type="button" class="btn small ghost pager-btn" data-page="${pg.page - 1}"${pg.page <= 1 ? " disabled" : ""} aria-label="${esc(t("prevPage", "Previous page"))}">${icon("chevron-left")}</button>
      ${nums.map((n) => n === "…"
        ? `<span class="pager-dots" aria-hidden="true">…</span>`
        : `<button type="button" class="btn small pager-btn${n === pg.page ? " active" : " ghost"}" data-page="${n}"${n === pg.page ? ' aria-current="page"' : ""}>${n}</button>`).join("")}
      <button type="button" class="btn small ghost pager-btn" data-page="${pg.page + 1}"${pg.page >= pg.totalPages ? " disabled" : ""} aria-label="${esc(t("nextPage", "Next page"))}">${icon("chevron-right")}</button>
      ${toggleBtn}
    </div>
  </nav>`;
}

/** @param {string} title @param {string} text @param {string} actions @param {string} [ic] */
const empty = (title, text, actions, ic = "music") => {
  const art = ic.startsWith("spot:")
    ? `<div class="empty-art has-spot"><img src="/icons/spot/${ic.slice(5)}.svg" alt="" width="72" height="72" loading="lazy"></div>`
    : `<div class="empty-art">${icon(ic)}</div>`;
  return `<div class="empty">${art}<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="empty-actions">${actions}</div></div>`;
};

export function renderLibrary() {
  const list = $("libraryList");
  const lang = getLang();
  const nt = store.trash.length;
  $$("button[data-filter]").forEach((b) => {
    const on = b.dataset.filter === filter;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  const heading = $("songsHeading");
  if (heading) {
    heading.textContent = filter === "setlists" ? t("navSetlists", "Setlists")
      : filter === "favorites" ? t("filterFavorites", "Favorites")
      : filter === "shared" ? t("filterShared", "Shared")
      : filter === "bank" ? t("songBank", "Song Bank")
      : filter === "trash" ? t("filterTrash", "Trash")
      : t("songsTitle", "Songs");
  }
  const sortEl = /** @type {HTMLSelectElement} */ ($("librarySort"));
  const optA = sortEl.querySelector('option[value="artist"]');
  const optK = sortEl.querySelector('option[value="key"]');
  if (optA) optA.textContent = filter === "setlists" ? t("sortTag", "Tag") : t("sortArtist", "Artist");
  if (optK) optK.textContent = filter === "setlists" ? t("sortSongs", "Songs") : t("sortKey", "Key");
  const fab = document.getElementById("mobFab");
  if (fab) {
    const showFab = filter === "all" || filter === "setlists";
    fab.hidden = !showFab;
    const lbl = filter === "setlists" ? t("fabSetlist", "Setlist") : t("fabSong", "Song");
    fab.setAttribute("aria-label", filter === "setlists" ? t("newSetlist", "New setlist") : t("newSong", "New song"));
    fab.innerHTML = `${icon("plus")}<span>${esc(lbl)}</span>`;
  }
  const sharedCount = document.getElementById("sharedCount");
  const nShared = store.songs.filter((s) => s.sharedWithMe || s.origin).length;
  if (sharedCount) { sharedCount.textContent = nShared ? String(nShared) : ""; sharedCount.hidden = !nShared; }
  const trashCount = $("trashCount");
  trashCount.textContent = nt ? String(nt) : "";
  trashCount.hidden = !nt;
  const ns = store.songs.length, nl = store.setlists.length;
  $("libraryCount").textContent = `${t(ns === 1 ? "songCount1" : "songsCount", ns === 1 ? "1 song" : "{n} songs", { n: ns })} · ${t(nl === 1 ? "setlistCount1" : "setlistsCount", nl === 1 ? "1 setlist" : "{n} setlists", { n: nl })}`;
  /** @type {HTMLElement} */ (document.querySelector(".library-toolbar")).hidden = !ns && !nl && !nt && filter !== "trash";
  // Keep sort visible across All, Favorites, Setlists, and Song Bank (hide only on Trash).
  $("librarySort").hidden = filter === "trash";
  const q = fold(query.trim());
  const sort = /** @type {any} */ (/** @type {HTMLSelectElement} */ ($("librarySort")).value);

  $("songPeek").hidden = true;
  $("libraryList").closest(".songs-split")?.classList.remove("with-peek");
  if (filter !== "setlists") document.getElementById("slUpcomingHost")?.remove();

  if (filter === "trash") {
    import("./trash.js").then((m) => { if (filter === "trash") m.renderTrashList(list, { query, page, showAll: showAllRows }); });
    return;
  }

  if (filter === "setlists") {
    detailMod().then((m) => {
      if (filter === "setlists") m.renderSetlistsList(list, { query, setTagFilter, sort, paginate, pagerHtml, emptyHtml: empty });
    });
    return;
  }

  let songs = sortSongs(sort);
  /** @type {import("../core/store.js").Setlist[]} */
  let favSetlists = [];
  if (filter === "favorites") {
    songs = songs.filter((s) => s.isFavorite);
    favSetlists = store.setlists.filter((s) => s.isFavorite && (!q || fold(`${s.title} ${(s.tags || []).join(" ")}`).includes(q)));
  }
  if (filter === "shared") songs = songs.filter((s) => s.sharedWithMe || s.origin);
  if (filter === "bank") songs = songs.filter((s) => s.inBank);
  const hasFilterableSongs = songs.length > 0;
  const draftCount = songs.filter((s) => s.status === "draft").length;
  const finalCount = songs.filter((s) => s.status === "final").length;
  let dupGroups = 0;
  if (filter === "all" || filter === "bank") {
    /** @type {Map<string, number>} */
    const seen = new Map();
    for (const s of songs) {
      const k = normalizeSongTitle(s.title);
      if (!k || k === "untitled") continue;
      seen.set(k, (seen.get(k) || 0) + 1);
    }
    for (const c of seen.values()) if (c >= 2) dupGroups++;
  }
  const statusBar = (draftCount || finalCount || dupGroups)
    ? `<div class="set-filter-bar" role="group" aria-label="${esc(t("chartStatus", "Chart status"))}">
        ${(draftCount || finalCount) ? `<button type="button" class="chip small${!statusFilter ? " on" : ""}" data-song-status-filter="">${esc(t("filterAll", "All"))}</button>` : ""}
        ${draftCount ? `<button type="button" class="chip small${statusFilter === "draft" ? " on" : ""}" data-song-status-filter="draft">${esc(t("statusDraft", "In progress"))} (${draftCount})</button>` : ""}
        ${finalCount ? `<button type="button" class="chip small${statusFilter === "final" ? " on" : ""}" data-song-status-filter="final">${esc(t("statusFinal", "Final"))} (${finalCount})</button>` : ""}
        ${dupGroups ? `<button type="button" class="chip small status-draft" data-act="check-conflicts">${esc(t("duplicatesCount", "Duplicates / versions ({n})", { n: dupGroups }))}</button>` : ""}
      </div>`
    : "";
  if (statusFilter) songs = songs.filter((s) => s.status === statusFilter);
  if (keyFilter !== "") songs = songs.filter((s) => soundingKey(s).tonic === Number(keyFilter));
  if (bpmFilter === "slow") songs = songs.filter((s) => Boolean(s.bpm) && Number(s.bpm) < 80);
  else if (bpmFilter === "mid") songs = songs.filter((s) => Number(s.bpm) >= 80 && Number(s.bpm) <= 115);
  else if (bpmFilter === "fast") songs = songs.filter((s) => Number(s.bpm) >= 116);
  if (q) songs = songs.filter((s) => songSearchText(s).includes(q));

  if (filter === "all" && !store.songs.length) {
    const choice = (/** @type {string} */ act, /** @type {string} */ ic, /** @type {[string, string]} */ title, /** @type {[string, string]} */ sub) =>
      `<button type="button" class="welcome-choice" data-act="${act}">${icon(ic)}<span><b>${esc(t(title[0], title[1]))}</b><small>${esc(t(sub[0], sub[1]))}</small></span></button>`;
    list.innerHTML = `<div class="welcome">
      <h2>${esc(t("welcomeTitle", "Your chord charts, ready to play"))}</h2>
      <p>${esc(t("welcomeText2", "Saved on this device. Works offline. No account."))}</p>
      <div class="welcome-choices">
        ${choice("import", "download", ["welcomeImport", "Import a song"], ["welcomeImportSub", "Paste a link to a chord page, or the chords."])}
        ${choice("create", "edit", ["createSong", "Write a song"], ["welcomeWriteSub", "Start from a blank chart."])}
        ${choice("demo", "music", ["tryDemo", "Try the demo song"], ["welcomeDemoSub", "See a finished chart and the stage view."])}
      </div>
      <div class="welcome-foot">
        <button type="button" class="btn small ghost" data-act="tour">${icon("help")}${esc(t("welcomeTour", "Take the 1-minute tour"))}</button>
        <button type="button" class="btn small ghost" data-act="tools">${icon("sliders")}${esc(t("welcomeTools", "Explore music tools"))}</button>
      </div>
    </div>`;
    return;
  }

  const filterHostHtml = (hasFilterableSongs || keyFilter !== "" || bpmFilter !== "") ? '<div id="libFilterHost"></div>' : "";
  const mountFilterChips = () => {
    if (!filterHostHtml) return;
    detailMod().then((m) => {
      const host = document.getElementById("libFilterHost");
      if (!host) return;
      m.renderSongFilterChips(host, {
        keyFilter,
        bpmFilter,
        onChange: (next) => { keyFilter = next.keyFilter; bpmFilter = next.bpmFilter; page = 1; showAllRows = false; renderLibrary(); }
      });
    });
  };
  const sharedBanner = filter === "shared" ? `<div class="shared-banner">${icon("share")}<span>${esc(t("sharedHint", "Read-only upstream charts — your local key & capo stay yours."))}</span></div>` : "";
  const bankCard = filter === "bank" ? `<div class="bank-card"><div><b>${esc(store.bank.fileId ? t("bankIsLive", "Your Song Bank is live") : t("songBank", "Song Bank"))}</b><p class="muted">${esc(store.bank.fileId ? t("bankLiveSub", "{n} songs · people scan your QR to browse", { n: store.songs.filter((x) => x.inBank).length }) : t("bankPitch", "List the songs you know or offer. People scan your QR, browse your songs and read charts in their key."))}</p></div><button class="btn primary" type="button" data-act="bank">${icon(store.bank.fileId ? "share" : "bank")}${esc(store.bank.fileId ? t("manageShare", "Manage & share") : t("setUpBank", "Set up"))}</button></div>` : "";
  const hasActiveFilter = Boolean(q || statusFilter || keyFilter !== "" || bpmFilter !== "");
  if (!songs.length && !favSetlists.length) {
    if (filter === "bank" && !hasActiveFilter) { list.innerHTML = bankCard + empty(t("songBank", "Song Bank"), t("bankNoSongs", "No songs in your Song Bank yet. Open Set up, or use a song's ⋮ menu → Add to Song Bank."), "", "bank"); paintIcons(list); return; }
    if (filter === "shared" && !hasActiveFilter) { list.innerHTML = sharedBanner + empty(t("sharedEmptyTitle", "No shared songs yet"), t("sharedEmptyText", "Songs from share links or live setlists show up here."), `<button class="btn" type="button" data-act="all">${esc(t("showAllSongs", "Show all songs"))}</button>`, "spot:shared-with-me"); paintIcons(list); return; }
    list.innerHTML = sharedBanner + bankCard + statusBar + filterHostHtml + (hasActiveFilter
      ? empty(t("noMatches", "No matches for \"{q}\"", { q: query || (statusFilter === "draft" ? t("statusDraft", "In progress") : statusFilter === "final" ? t("statusFinal", "Final") : t("filterKeyBpm", "Key / BPM")) }), "", `<button class="btn" type="button" data-act="clear">${esc(t("clearSearch", "Clear search"))}</button>`, "search")
      : empty(t("filterFavorites", "Favorites"), t("noFavorites", "No favorites yet. Tap the star on a song."), `<button class="btn" type="button" data-act="all">${esc(t("showAllSongs", "Show all songs"))}</button>`, "star"));
    mountFilterChips();
    return;
  }

  /** Map songId -> setlist titles so rows can display live setlist membership badges. @type {Map<string, Set<string>>} */
  const setsBySong = new Map();
  for (const sl of store.setlists) {
    for (const it of sl.items) {
      let s = setsBySong.get(it.songId);
      if (!s) setsBySong.set(it.songId, (s = new Set()));
      s.add(sl.title);
    }
  }

  const activeId = store.activeId;
  const pg = paginate(songs);
  const shown = pg.slice;
  const favSetsHtml = favSetlists.length ? '<div id="favSetsHost"></div>' : "";
  const favSongsHead = (favSetlists.length && shown.length)
    ? `<div class="fav-sets-head"><span>${esc(t("navSongs", "Songs"))}</span></div>`
    : "";

  let syncNudge = "";
  if (filter === "all" && !q) {
    let signed = Boolean(app.drive?.signedIn), dismissed = false;
    try { signed = signed || !!localStorage.getItem("sonata_user_profile"); dismissed = !!sessionStorage.getItem("sonata_nudge"); } catch {}
    if (!signed && !dismissed) syncNudge = `<div class="sync-nudge">${icon("gdrive")}<span>${esc(t("syncNudgeText", "Sign in to sync across devices"))}</span><button type="button" class="btn small primary" data-act="drive-signin">${esc(t("signIn", "Sign in"))}</button><button type="button" class="icon-btn small" data-act="dismiss-nudge" aria-label="Close">${icon("x")}</button></div>`;
  }

  list.innerHTML = syncNudge + sharedBanner + bankCard + statusBar + filterHostHtml + favSetsHtml + favSongsHead + shown.map((s) => {
    const k = !s.body.trim() && s.manualKey === "auto" ? "–" : pretty(keyShort(soundingKey(s)));
    const sets = [...(setsBySong.get(s.id) || [])];
    const badges = [
      s.status === "final" ? `<span class="meta-pill pill-final">${esc(t("statusFinal", "Final"))}</span>` : s.status === "draft" ? `<span class="meta-pill pill-draft">${esc(t("statusDraft", "In progress"))}</span>` : "",
      s.pinned ? `<span class="meta-pill pill-pin">${icon("pin")}${esc(t("pinned", "Pinned"))}</span>` : "",
      s.inBank ? `<span class="meta-pill pill-live">${esc(store.bank.fileId ? t("statusLiveBank", "Live") : t("statusInBank", "Bank"))}</span>` : "",
      s.sharedWithMe || s.origin ? `<span class="meta-pill pill-shared">${esc(t("statusShared", "Shared"))}</span>` : ""
    ].filter(Boolean).join("");
    const sharedActs = filter === "shared" ? `<div class="shared-acts"><button type="button" class="btn small ghost" data-act="dup-shared" title="${esc(t("duplicateToMine", "Duplicate"))}">${icon("duplicate")}<span>${esc(t("duplicateToMine", "Duplicate"))}</span></button>${s.sourceMeta?.id ? `<button type="button" class="icon-btn small" data-act="refresh-shared" aria-label="${esc(t("refresh", "Refresh"))}">${icon("refresh")}</button>` : ""}</div>` : "";
    const mCore = [s.bpm ? `${s.bpm} BPM` : "", s.capo ? t("capoN", "Capo {n}", { n: s.capo }) : ""].filter(Boolean).map(esc).join(" · ");
    const mMore = [s.genre, s.mood].filter(Boolean).map(esc).join(" · ");
    const mSpecs = (mCore || mMore) ? `${mCore}${mMore ? `<span class="row-extra">${mCore ? " · " : ""}${mMore}</span>` : ""}` : "";
    const specs = [
      mSpecs ? `<span class="row-music-specs${mCore ? " has-core" : ""}">${mSpecs}</span>` : "",
      sets.length ? `<span class="meta-pill pill-set">${esc(sets.length <= 2 ? sets.join(", ") : t("inNSetlists", "{n} sets", { n: sets.length }))}</span>` : ""
    ].filter(Boolean).join("");
    const updated = s.updatedAt ? t("updatedWhen", "Updated {when}", { when: relativeTime(s.updatedAt, lang) }) : "";
    const sMain = esc(s.artist || "");
    const sMore = [s.creator ? `arr. ${s.creator}` : "", updated].filter(Boolean).map(esc).join(" · ");
    const sub = (sMain || sMore) ? `${sMain}${sMore ? `<span class="row-extra">${sMain ? " · " : ""}${sMore}</span>` : ""}` : "";
    return `<div class="row${s.id === activeId ? " active" : ""}" data-id="${esc(s.id)}">
      <button type="button" class="row-main" data-act="open">
        <span class="key-badge" title="${esc(t("key", "Key"))}">${esc(k)}</span>
        <span class="row-text">
          <span class="row-title-line"><span class="row-title">${esc(s.title)}</span>${badges ? `<span class="row-badges">${badges}</span>` : ""}</span>
          ${sub ? `<span class="row-sub${sMain ? " has-main" : ""}">${sub}</span>` : ""}
          ${specs ? `<span class="row-specs row-specs-mob">${specs}</span>` : ""}
        </span>
      </button>
      ${sharedActs || `<div class="row-hover-acts">
        <button type="button" class="icon-btn small" data-act="present" aria-label="${esc(t("present", "Present"))}" title="${esc(t("present", "Present"))}">${icon("present")}</button>
        <button type="button" class="icon-btn small${s.pinned ? " on" : ""}" data-act="pin" aria-label="${esc(s.pinned ? t("unpin", "Unpin") : t("pin", "Pin"))}" title="${esc(s.pinned ? t("unpin", "Unpin") : t("pin", "Pin"))}">${icon("pin")}</button>
        <button type="button" class="icon-btn small" data-act="share" aria-label="${esc(t("share", "Share"))}" title="${esc(t("share", "Share"))}">${icon("share")}</button>
      </div>`}
      <button type="button" class="icon-btn fav${s.isFavorite ? " on" : ""}" data-act="fav" aria-pressed="${s.isFavorite}" aria-label="${esc(t("favorite", "Favorite"))}">${icon(s.isFavorite ? "star-fill" : "star")}</button>
      <button type="button" class="icon-btn" data-act="more" aria-label="${esc(t("moreActions", "More actions"))}">${icon("more")}</button>
    </div>`;
  }).join("") + pagerHtml(pg);
  paintIcons(list);
  mountFilterChips();
  if (favSetlists.length) detailMod().then((m) => m.renderFavSetlists(document.getElementById("favSetsHost"), favSetlists, sort));
  renderPeek(shown);
}

/** The chart of the tapped (or open) song beside the list, on wide screens. @param {any[]} shown */
function renderPeek(shown) {
  const host = $("songPeek");
  const s = wide.matches && filter !== "setlists" ? (store.song(peekId) || shown.find((x) => x.id === store.activeId) || shown[0] || null) : null;
  host.hidden = !s;
  $("libraryList").closest(".songs-split")?.classList.toggle("with-peek", Boolean(s));
  if (!s) return;
  host.dataset.id = s.id;
  document.querySelectorAll("#libraryList .row[data-id]").forEach((r) => r.classList.toggle("peeked", r.getAttribute("data-id") === s.id));
  const k = pretty(keyShort(soundingKey(s)));
  const stPill = s.status === "final" ? `<span class="meta-pill pill-final">${esc(t("statusFinal", "Final"))}</span>` : s.status === "draft" ? `<span class="meta-pill pill-draft">${esc(t("statusDraft", "In progress"))}</span>` : "";
  const meta = [s.artist, s.creator ? `arr. ${s.creator}` : "", s.genre, s.mood, s.bpm ? `${s.bpm} BPM` : "", s.capo ? t("capoN", "Capo {n}", { n: s.capo }) : ""].filter(Boolean);
  host.innerHTML = `<header class="peek-head"><span class="key-badge">${esc(k)}</span><div class="peek-title"><h2>${esc(s.title)}</h2>${stPill || meta.length ? `<div class="peek-meta">${stPill}${meta.map((m) => `<span class="chip static muted">${esc(m)}</span>`).join("")}</div>` : ""}</div></header>
    ${s.description?.trim() ? `<p class="card-hint">${esc(s.description.trim())}</p>` : ""}
    <div class="peek-actions"><button class="btn primary" type="button" id="peekEdit">${icon("edit")}${esc(t("editChart", "Edit chart"))}</button><button class="btn" type="button" id="peekPresent">${icon("present")}${esc(t("present", "Present"))}</button><button class="btn" type="button" id="peekShare">${icon("share")}${esc(t("share", "Share"))}</button></div>
    <div class="chart peek-chart">${s.body.trim() ? linesToHtml(buildLines(s.body, renderOptions(s))) : `<div class="chart-empty"><img class="spot-art" src="/icons/spot/chart-view.svg" alt="" width="72" height="72" loading="lazy"><span>${esc(t("stageEmpty", "This song has no chart yet."))}</span></div>`}</div>`;
}
