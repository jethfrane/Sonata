// @ts-check
// Standalone lazy Trash recovery UI: owns its own search, pagination, rendering, and restore/purge actions.
import { esc, icon, toast, relativeTime, confirmSheet, paintIcons } from "./dom.js";
import { t, getLang } from "./i18n.js";
import { TRASH_TTL_MS } from "../core/store.js";
import { keyShort, pretty } from "../core/music.js";
import { store, soundingKey } from "./ctx.js";

const PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 50;

/** @param {string} s */
const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** @param {string} title @param {string} text @param {string} actions */
const emptyHtml = (title, text, actions) =>
  `<div class="empty"><div class="empty-art">${icon("trash")}</div><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="empty-actions">${actions}</div></div>`;

/**
 * @template T
 * @param {T[]} items
 * @param {number} page
 * @param {boolean} showAll
 */
function paginate(items, page, showAll) {
  const total = items.length;
  const per = showAll ? MAX_PAGE_SIZE : PAGE_SIZE;
  if (total <= per) return { slice: items, total, page: 1, totalPages: 1, start: total ? 1 : 0, end: total, per };
  const totalPages = Math.max(1, Math.ceil(total / per));
  const clamped = Math.max(1, Math.min(totalPages, page));
  const offset = (clamped - 1) * per;
  return { slice: items.slice(offset, offset + per), total, page: clamped, totalPages, start: offset + 1, end: Math.min(total, offset + per), per };
}

/** @param {{ total: number, page: number, totalPages: number, start: number, end: number, per: number }} pg @param {boolean} showAll */
function pagerHtml(pg, showAll) {
  if (pg.total <= PAGE_SIZE) return "";
  if (showAll && pg.totalPages === 1) {
    return `<div class="pager-bar"><span class="pager-info">${esc(t("showingAll", "Showing all {n}", { n: pg.total }))}</span><button type="button" class="btn small ghost" data-act="paged-rows">${esc(t("paginateRows", "Paginate ({n}/page)", { n: PAGE_SIZE }))}</button></div>`;
  }
  const nums = [];
  for (let i = 1; i <= pg.totalPages; i++) {
    if (i === 1 || i === pg.totalPages || Math.abs(i - pg.page) <= 1) nums.push(i);
    else if (nums[nums.length - 1] !== "…") nums.push("…");
  }
  const toggleBtn = showAll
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

/**
 * Render the Trash recovery view inside #libraryList.
 * @param {HTMLElement} list
 * @param {{ query?: string, page?: number, showAll?: boolean }} [opts]
 */
export function renderTrashList(list, { query = "", page = 1, showAll = false } = {}) {
  const nt = store.trash.length;
  const lang = getLang();
  const trashNote = t("trashNotice", "Deleted songs and setlists stay in Trash for 30 days before permanent removal.");
  if (!nt) {
    list.innerHTML = emptyHtml(
      t("trashEmptyTitle", "Trash is empty"),
      t("trashEmptyText", trashNote),
      !store.songs.length && !store.setlists.length ? `<button class="btn" type="button" data-act="all">${esc(t("showAllSongs", "Show all songs"))}</button>` : ""
    );
    paintIcons(list);
    return;
  }
  const trashCard = `<div class="trash-card">
    <div class="trash-card-copy">
      <div class="trash-card-head">${icon("trash")}<b>${esc(t("filterTrash", "Trash"))}</b><span class="filter-badge">${nt}</span></div>
      <p class="muted">${esc(trashNote)}</p>
    </div>
    <button class="btn danger-outline small" type="button" data-act="trash-empty">${icon("trash")}${esc(t("emptyTrash", "Empty trash"))}</button>
  </div>`;
  const q = fold(query.trim());
  const entries = store.trash
    .slice()
    .sort((a, b) => (Date.parse(b.trashedAt) || 0) - (Date.parse(a.trashedAt) || 0))
    .filter((e) => !q || fold(e.kind === "song" ? `${e.item.title} ${e.item.artist} ${e.item.creator} ${e.item.body}` : `${e.item.title} ${e.item.description} ${(e.item.tags || []).join(" ")}`).includes(q));
  if (!entries.length) {
    list.innerHTML = trashCard + emptyHtml(t("noMatches", "No matches for \"{q}\"", { q: query }), "", `<button class="btn" type="button" data-act="clear">${esc(t("clearSearch", "Clear search"))}</button>`);
    paintIcons(list);
    return;
  }
  const pg = paginate(entries, page, showAll);
  const nowMs = Date.now();
  list.innerHTML = trashCard + pg.slice.map((e) => {
    const trashedMs = Date.parse(e.trashedAt) || nowMs;
    const left = Math.max(0, Math.ceil((TRASH_TTL_MS - (nowMs - trashedMs)) / 86400000));
    const badge = e.kind === "song"
      ? `<span class="key-badge" title="${esc(t("key", "Key"))}">${esc(!e.item.body.trim() && e.item.manualKey === "auto" ? "–" : pretty(keyShort(soundingKey(e.item))))}</span>`
      : `<span class="row-icon">${icon("list")}</span>`;
    const meta = e.kind === "setlist"
      ? t(e.item.items.length === 1 ? "songCount1" : "songsInSet", e.item.items.length === 1 ? "1 song" : "{n} songs", { n: e.item.items.length })
      : e.item.artist;
    const sub = [meta, relativeTime(e.trashedAt, lang), t("daysLeft", "{n}d left", { n: left })].filter(Boolean).map(esc).join(" · ");
    return `<div class="row trash-row" data-id="${esc(e.id)}">
      <div class="row-main">
        ${badge}
        <span class="row-text"><span class="row-title">${esc(e.item.title || t("untitled", "Untitled"))}</span><span class="row-sub">${sub}</span></span>
      </div>
      <div class="trash-acts">
        <button type="button" class="btn small trash-restore-btn" data-act="trash-restore">${icon("undo")}${esc(t("restore", "Restore"))}</button>
        <button type="button" class="btn small ghost danger-text" data-act="trash-purge" aria-label="${esc(t("deleteForever", "Delete forever"))}">${icon("trash")}<span>${esc(t("deleteForever", "Delete forever"))}</span></button>
      </div>
    </div>`;
  }).join("") + pagerHtml(pg, showAll);
  paintIcons(list);
}

/** @param {string} act @param {string} id @param {() => void} redraw */
export async function handleTrashAction(act, id, redraw) {
  if (act === "trash-restore") {
    const res = store.restoreFromTrash([id]);
    redraw();
    if (res.songs.length || res.setlists.length) toast(t("restoredFromTrash", "Restored from Trash"), "success");
  } else if (act === "trash-purge") {
    const entry = store.trash.find((x) => x.id === id);
    if (!entry) return;
    const ok = await confirmSheet({
      title: t("deleteForeverTitle", "Delete forever?"),
      message: t("deleteForeverText", "\"{title}\" will be permanently deleted and cannot be recovered.", { title: entry.item.title || t("untitled", "Untitled") }),
      confirm: t("deleteForever", "Delete forever"),
      cancel: t("cancel", "Cancel"),
      danger: true
    });
    if (ok) { store.purgeFromTrash([id]); redraw(); }
  } else if (act === "trash-empty") {
    if (!store.trash.length) return;
    const ok = await confirmSheet({
      title: t("emptyTrashTitle", "Empty trash?"),
      message: t("emptyTrashText", "All {n} items in Trash will be permanently deleted. This cannot be undone.", { n: store.trash.length }),
      confirm: t("emptyTrash", "Empty trash"),
      cancel: t("cancel", "Cancel"),
      danger: true
    });
    if (ok) { store.emptyTrash(); redraw(); toast(t("trashEmptied", "Trash emptied"), "info"); }
  }
}
