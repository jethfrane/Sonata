// @ts-check
// Lazy-loaded Setlist Detail view (/setlists/<id>), pointer-event drag-reorder,
// upcoming eventDate strip, and client-side Key/BPM filter chips.
import "../../css/lazy-setlist.css";
import { $, esc, icon, toast, relativeTime, paintIcons } from "./dom.js";
import { t, getLang } from "./i18n.js";
import { store, app, soundingKey, effectiveCapo } from "./ctx.js";
import { keyShort, pretty } from "../core/music.js";
import { estimateSetlistMinutes, formatEventDate, isUpcomingEvent } from "../core/setlist-meta.js";
import { keyOptions, capoOptions } from "./sheets-details.js";
import { openShare, openSetlistEditor } from "./sheets-lazy.js";
import { getLeaderNotes, loadLeaderNotes } from "./liveset.js";

const KEY_FILTER_LABELS = [
  ["0", "C"], ["1", "C♯ / D♭"], ["2", "D"], ["3", "E♭"],
  ["4", "E"], ["5", "F"], ["6", "F♯ / G♭"], ["7", "G"],
  ["8", "A♭"], ["9", "A"], ["10", "B♭"], ["11", "B"]
];

/**
 * Pointer-event drag-and-drop reorder + keyboard Arrow/Alt+Arrow reorder on a list container.
 * Works across mouse, touch, and keyboard without HTML5 drag-drop quirks.
 * @param {HTMLElement} listEl
 * @param {{ itemSelector: string, handleSelector?: string, onReorder: (fromIdx: number, toIdx: number) => void }} opts
 */
export function bindPointerReorder(listEl, { itemSelector, handleSelector = ".sl-drag-handle", onReorder }) {
  if (!listEl || listEl.dataset.dndBound === "1") return;
  listEl.dataset.dndBound = "1";

  listEl.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = /** @type {HTMLElement|null} */ (e.target);
    const handle = /** @type {HTMLElement|null} */ (target?.closest(handleSelector));
    if (!handle || !listEl.contains(handle)) return;
    const item = /** @type {HTMLElement|null} */ (handle.closest(itemSelector));
    if (!item) return;

    const allItems = () => /** @type {HTMLElement[]} */ ([...listEl.querySelectorAll(itemSelector)]);
    const items = allItems();
    const fromIdx = items.indexOf(item);
    if (fromIdx < 0 || items.length < 2) return;

    e.preventDefault();
    try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }

    const rect = item.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;

    const placeholder = document.createElement("li");
    placeholder.className = "sl-drop-placeholder";
    placeholder.style.height = `${Math.max(48, Math.round(rect.height))}px`;
    item.parentNode?.insertBefore(placeholder, item);

    item.classList.add("is-dragging");
    item.style.position = "fixed";
    item.style.left = `${rect.left}px`;
    item.style.top = `${rect.top}px`;
    item.style.width = `${rect.width}px`;
    item.style.pointerEvents = "none";

    const move = (/** @type {PointerEvent} */ ev) => {
      item.style.top = `${ev.clientY - offsetY}px`;
      const siblings = allItems().filter((el) => el !== item);
      let inserted = false;
      for (const sib of siblings) {
        const sr = sib.getBoundingClientRect();
        if (ev.clientY < sr.top + sr.height / 2) {
          listEl.insertBefore(placeholder, sib);
          inserted = true;
          break;
        }
      }
      if (!inserted) listEl.appendChild(placeholder);
    };

    const finish = (/** @type {PointerEvent} */ ev) => {
      try { handle.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("pointercancel", finish);

      const children = [...listEl.children].filter((el) => el !== item);
      const toIdx = children.indexOf(placeholder);
      placeholder.remove();

      item.classList.remove("is-dragging");
      item.style.position = "";
      item.style.left = "";
      item.style.top = "";
      item.style.width = "";
      item.style.pointerEvents = "";

      if (toIdx >= 0 && toIdx !== fromIdx) onReorder(fromIdx, toIdx);
    };

    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
  });

  listEl.addEventListener("keydown", (e) => {
    const target = /** @type {HTMLElement|null} */ (e.target);
    const onHandle = Boolean(target?.closest(handleSelector));
    const isMoveKey = (e.key === "ArrowUp" || e.key === "ArrowDown") && (onHandle || e.altKey);
    if (!isMoveKey) return;
    const item = /** @type {HTMLElement|null} */ (target?.closest(itemSelector));
    if (!item) return;
    const items = /** @type {HTMLElement[]} */ ([...listEl.querySelectorAll(itemSelector)]);
    const fromIdx = items.indexOf(item);
    const toIdx = fromIdx + (e.key === "ArrowUp" ? -1 : 1);
    if (fromIdx < 0 || toIdx < 0 || toIdx >= items.length) return;
    e.preventDefault();
    onReorder(fromIdx, toIdx);
    requestAnimationFrame(() => {
      const moved = /** @type {HTMLElement|null} */ (listEl.querySelectorAll(itemSelector)[toIdx]);
      /** @type {HTMLElement|null} */ (moved?.querySelector(handleSelector))?.focus();
    });
  });
}

/**
 * Render the dedicated Setlist Detail view into `container`.
 * @param {HTMLElement} container
 * @param {string} setId
 * @param {{ onBack?: () => void }} [opts]
 */
export function renderSetlistDetail(container, setId, opts = {}) {
  const set = store.setlists.find((s) => s.id === setId);
  if (!set) {
    container.innerHTML = `<div class="sl-detail">
      <div class="sl-detail-head">
        <div class="sl-detail-top">
          <button type="button" class="btn ghost sl-detail-back" data-sl-back>${icon("chevronLeft")}<span>${esc(t("navSetlists", "Setlists"))}</span></button>
        </div>
        <h2 class="sl-detail-title">${esc(t("setlistNotFound", "Setlist not found"))}</h2>
        <p class="muted">${esc(t("setlistNotFoundHint", "This setlist isn't saved on this device."))}</p>
      </div>
    </div>`;
    paintIcons(container);
    container.querySelector("[data-sl-back]")?.addEventListener("click", () => {
      if (opts.onBack) opts.onBack();
      else { history.pushState(null, "", "/setlists"); app.show("songs", { sub: "setlists", replace: true }); }
    });
    return;
  }

  let q = "";
  /** @type {Record<string, string>} */
  let leaderNotes = set.source ? getLeaderNotes(set.source) : {};
  let noteTimer = /** @type {ReturnType<typeof setTimeout>|undefined} */ (undefined);

  const curSet = () => store.setlists.find((s) => s.id === setId) || null;

  const renderPool = (/** @type {import("../core/store.js").Setlist} */ sl) => {
    const fold = (/** @type {string} */ x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const f = fold(q.trim());
    const inSet = new Set(sl.items.map((it) => it.songId));
    return store.songs
      .filter((s) => !inSet.has(s.id) && (!f || fold(`${s.title} ${s.artist}`).includes(f)))
      .slice()
      .sort((a, b) => (Date.parse(b.updatedAt || b.createdAt) || 0) - (Date.parse(a.updatedAt || a.createdAt) || 0))
      .slice(0, 20)
      .map((s) => `<button type="button" class="pick" data-sl-add="${esc(s.id)}">${icon("plus")}<span class="pick-text"><span class="pick-title">${esc(s.title)}</span>${s.artist ? `<span class="muted">${esc(s.artist)}</span>` : ""}</span><span class="key-badge small">${esc(pretty(keyShort(soundingKey(s, null))))}</span></button>`)
      .join("")
      || `<p class="muted set-empty">${esc(q.trim() ? t("noMatches", "No matches for \"{q}\"", { q }) : t("allSongsAdded", "Every song is in this setlist."))}</p>`;
  };

  const draw = () => {
    const sl = curSet();
    if (!sl) {
      if (opts.onBack) opts.onBack();
      return;
    }
    const slots = store.setlistSlots(sl);
    const mins = estimateSetlistMinutes(sl, store.songs);
    const dateLabel = formatEventDate(sl.eventDate);
    const countText = t(slots.length === 1 ? "songCount1" : "songsInSet", slots.length === 1 ? "1 song" : "{n} songs", { n: slots.length });
    const durText = mins > 0 ? `${countText} · ~${mins} min` : countText;
    const badges = [
      sl.liveId ? `<span class="meta-pill pill-live">${esc(t("liveOnDrive", "Live on Drive"))}</span>` : "",
      sl.source ? `<span class="meta-pill pill-shared">${esc(t("statusShared", "Shared"))}</span>` : ""
    ].filter(Boolean).join("");

    const slotRows = slots.length
      ? slots.map(({ item, song }, idx) => {
        const baseKey = soundingKey(song, null);
        const effKey = soundingKey(song, item);
        const effCapo = effectiveCapo(song, item);
        const defKeyLbl = t("slotKeyDefault", "Song: {key}", { key: pretty(keyShort(baseKey)) });
        const defCapoLbl = song.capo ? t("slotCapoDefaultN", "Song: Capo {n}", { n: song.capo }) : t("slotCapoDefault", "Song capo");
        const sub = [song.artist, song.bpm ? `${song.bpm} BPM` : "", pretty(keyShort(effKey)), effCapo ? t("capoN", "Capo {n}", { n: effCapo }) : ""].filter(Boolean).join(" · ");
        const ln = sl.source ? (leaderNotes[song.id] || "") : "";
        return `<li class="sl-slot" data-slot-idx="${idx}" data-sid="${esc(song.id)}">
          <div class="sl-slot-main">
            <button type="button" class="sl-drag-handle" aria-label="${esc(t("dragReorder", "Drag to reorder"))}" title="${esc(t("dragReorder", "Drag to reorder"))}">${icon("drag")}</button>
            <span class="sl-slot-num">${idx + 1}</span>
            <div class="sl-slot-info">
              <button type="button" class="sl-slot-title" data-slot-open="${idx}">${esc(song.title || t("untitled", "Untitled"))}</button>
              ${sub ? `<span class="sl-slot-sub">${esc(sub)}</span>` : ""}
            </div>
            <div class="sl-slot-controls">
              <select class="select set-slot-select${item.key ? " overridden" : ""}" data-slot-key="${idx}" aria-label="${esc(t("slotKeyLabel", "Key for {title}", { title: song.title }))}">${keyOptions(item.key || "auto", baseKey, defKeyLbl)}</select>
              <select class="select set-slot-select${item.capo !== undefined ? " overridden" : ""}" data-slot-capo="${idx}" aria-label="${esc(t("slotCapoLabel", "Capo for {title}", { title: song.title }))}">${capoOptions(item.capo ?? null, defCapoLbl)}</select>
              <div class="sl-slot-actions">
                <button type="button" class="icon-btn small" data-move="-1" ${idx === 0 ? "disabled" : ""} aria-label="${esc(t("moveUp", "Move up"))}">${icon("arrow-up")}</button>
                <button type="button" class="icon-btn small" data-move="1" ${idx === slots.length - 1 ? "disabled" : ""} aria-label="${esc(t("moveDown", "Move down"))}">${icon("arrow-down")}</button>
                <button type="button" class="icon-btn small" data-drop aria-label="${esc(t("remove", "Remove"))}">${icon("x")}</button>
              </div>
            </div>
          </div>
          <div class="sl-slot-note-wrap">
            ${ln ? `<div class="sl-leader-note" role="note"><span class="sl-leader-note-label">${esc(t("leaderNote", "Leader"))}</span><span>${esc(ln)}</span></div>` : ""}
            <input type="text" class="sl-slot-note" data-slot-note="${idx}" maxlength="200" value="${esc(item.note || "")}" placeholder="${esc(t("slotNotePh", "Personal note (cue, intro, transition)…"))}" aria-label="${esc(t("slotNoteLabel", "Note for {title}", { title: song.title }))}">
          </div>
        </li>`;
      }).join("")
      : `<li class="muted set-empty">${esc(t("noSongsInSet", "No songs yet. Pick some below."))}</li>`;

    container.innerHTML = `<div class="sl-detail" data-set-detail="${esc(sl.id)}">
      <header class="sl-detail-head">
        <div class="sl-detail-top">
          <button type="button" class="btn ghost sl-detail-back" data-sl-back>${icon("chevronLeft")}<span>${esc(t("navSetlists", "Setlists"))}</span></button>
          <button type="button" class="btn small" data-sl-edit-meta>${icon("edit")}<span>${esc(t("edit", "Edit"))}</span></button>
        </div>
        <h2 class="sl-detail-title">${esc(sl.title)}</h2>
        <div class="sl-detail-meta">
          ${dateLabel ? `<span class="sl-detail-date">${esc(dateLabel)}</span>` : ""}
          <span>${esc(durText)}</span>
          ${badges}
        </div>
        ${sl.tags?.length ? `<div class="sl-detail-tags">${sl.tags.map((tg) => `<span class="meta-pill pill-tag">${esc(tg)}</span>`).join("")}</div>` : ""}
        ${sl.description?.trim() ? `<p class="card-hint">${esc(sl.description.trim())}</p>` : ""}
        <div class="sl-detail-actions">
          <button type="button" class="btn primary" data-sl-present>${icon("present")}<span>${esc(t("presentOnStage", "Present on Stage"))}</span></button>
          <button type="button" class="btn" data-sl-share>${icon("share")}<span>${esc(t("shareLiveSync", "Share / Live Sync"))}</span></button>
          <button type="button" class="btn" data-sl-cheat>${icon("print")}<span>${esc(t("cheatSheet", "Cheat Sheet"))}</span></button>
        </div>
      </header>
      <ol class="sl-detail-list" id="slDetailList">${slotRows}</ol>
      <div class="card" style="padding:14px 16px;display:grid;gap:8px;">
        <span class="mini-label">${esc(t("addSongs", "Add songs"))}</span>
        <input class="input" id="slDetailSearch" type="search" value="${esc(q)}" placeholder="${esc(t("search", "Search"))}" autocomplete="off">
        <div class="pick-list" id="slDetailPool">${renderPool(sl)}</div>
      </div>
    </div>`;

    paintIcons(container);

    const listEl = /** @type {HTMLElement|null} */ (container.querySelector("#slDetailList"));
    if (listEl) {
      bindPointerReorder(listEl, {
        itemSelector: ".sl-slot",
        handleSelector: ".sl-drag-handle",
        onReorder: (fromIdx, toIdx) => {
          const latest = curSet();
          if (!latest) return;
          const next = latest.items.slice();
          const [moved] = next.splice(fromIdx, 1);
          if (!moved) return;
          next.splice(toIdx, 0, moved);
          store.saveSetlist({ id: latest.id, items: next });
          draw();
        }
      });
    }

    container.querySelector("#slDetailSearch")?.addEventListener("input", (e) => {
      q = /** @type {HTMLInputElement} */ (e.target).value;
      const latest = curSet();
      const poolEl = container.querySelector("#slDetailPool");
      if (latest && poolEl) { poolEl.innerHTML = renderPool(latest); paintIcons(poolEl); }
    });
  };

  draw();

  if (set.source && !Object.keys(leaderNotes).length) {
    loadLeaderNotes(set.source).then((loaded) => {
      if (Object.keys(loaded).length && container.querySelector(`[data-set-detail="${setId}"]`)) {
        leaderNotes = loaded;
        draw();
      }
    }).catch(() => {});
  }

  // Bind delegated events once per container render root (using a fresh AbortController).
  const ac = new AbortController();
  const prevAc = /** @type {any} */ (container).__slDetailAc;
  if (prevAc) prevAc.abort();
  /** @type {any} */ (container).__slDetailAc = ac;

  container.addEventListener("change", (e) => {
    const el = /** @type {HTMLSelectElement|HTMLInputElement} */ (e.target);
    const latest = curSet();
    if (!latest) return;
    if (el.dataset.slotKey !== undefined) {
      const idx = Number(el.dataset.slotKey);
      store.updateSetlistItem(latest.id, idx, { key: el.value === "auto" ? null : el.value });
      draw();
    } else if (el.dataset.slotCapo !== undefined) {
      const idx = Number(el.dataset.slotCapo);
      store.updateSetlistItem(latest.id, idx, { capo: el.value === "" ? null : (Number(el.value) || 0) });
      draw();
    } else if (el.dataset.slotNote !== undefined) {
      const idx = Number(el.dataset.slotNote);
      store.updateSetlistItem(latest.id, idx, { note: el.value });
    }
  }, { signal: ac.signal });

  container.addEventListener("input", (e) => {
    const el = /** @type {HTMLInputElement} */ (e.target);
    if (el.dataset.slotNote === undefined) return;
    const latest = curSet();
    if (!latest) return;
    const idx = Number(el.dataset.slotNote);
    const val = el.value;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { store.updateSetlistItem(latest.id, idx, { note: val }); }, 300);
  }, { signal: ac.signal });

  container.addEventListener("click", async (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const latest = curSet();
    if (target.closest("[data-sl-back]")) {
      if (opts.onBack) opts.onBack();
      else { history.pushState(null, "", "/setlists"); app.show("songs", { sub: "setlists", replace: true }); }
      return;
    }
    if (!latest) return;
    if (target.closest("[data-sl-edit-meta]")) { openSetlistEditor(latest.id); return; }
    if (target.closest("[data-sl-present]")) {
      if (store.playSetlist(latest.id)) app.openStage();
      else toast(t("setNeedsSongs", "Add at least one song."), "error");
      return;
    }
    if (target.closest("[data-sl-share]")) { openShare(latest.id); return; }
    if (target.closest("[data-sl-cheat]")) {
      const m = await import("./exporter.js").catch(() => null);
      m?.openCheatSheet(latest.id);
      return;
    }
    const openBtn = /** @type {HTMLElement|null} */ (target.closest("[data-slot-open]"));
    if (openBtn) {
      const idx = Number(openBtn.dataset.slotOpen || 0);
      if (store.playSetlist(latest.id, idx)) app.show("editor");
      return;
    }
    const addBtn = /** @type {HTMLElement|null} */ (target.closest("[data-sl-add]"));
    if (addBtn) {
      const sid = addBtn.dataset.slAdd || "";
      if (sid && store.song(sid)) {
        store.saveSetlist({ id: latest.id, items: [...latest.items, { songId: sid }] });
        draw();
      }
      return;
    }
    const slotRow = target.closest("[data-slot-idx]");
    if (!slotRow) return;
    const idx = Number(slotRow.getAttribute("data-slot-idx"));
    const mv = /** @type {HTMLElement|null} */ (target.closest("[data-move]"));
    if (mv) {
      const j = idx + Number(mv.dataset.move);
      if (j >= 0 && j < latest.items.length) {
        const next = latest.items.slice();
        [next[idx], next[j]] = [next[j], next[idx]];
        store.saveSetlist({ id: latest.id, items: next });
        draw();
      }
      return;
    }
    if (target.closest("[data-drop]")) {
      const next = latest.items.slice();
      next.splice(idx, 1);
      store.saveSetlist({ id: latest.id, items: next });
      draw();
    }
  }, { signal: ac.signal });
}

/**
 * Open the dedicated Setlist Detail view for `/setlists/<id>` inside `#view-songs` (or a custom container).
 * @param {string} setId
 * @param {{ container?: HTMLElement, replace?: boolean, skipHistory?: boolean, onBack?: () => void }} [opts]
 */
export function openSetlistDetail(setId, opts = {}) {
  const detailHost = document.getElementById("setlistDetailHost");
  const songsPage = /** @type {HTMLElement|null} */ (document.querySelector("#view-songs > .page"));
  const host = opts.container || detailHost || $("libraryList");
  if (!host) return;
  if (host === detailHost && detailHost && songsPage) {
    detailHost.hidden = false;
    songsPage.hidden = true;
  }
  const set = store.setlists.find((s) => s.id === setId);
  if (!opts.skipHistory) {
    const path = `/setlists/${encodeURIComponent(setId)}`;
    if (location.pathname !== path) {
      history[opts.replace ? "replaceState" : "pushState"](null, "", path);
    }
  }
  const heading = $("songsHeading");
  if (heading && set) heading.textContent = set.title;
  const tb = /** @type {HTMLElement|null} */ (document.querySelector(".library-toolbar"));
  if (tb && host !== detailHost) tb.hidden = true;
  const peek = $("songPeek");
  if (peek) peek.hidden = true;
  const fab = document.getElementById("mobFab");
  if (fab) fab.hidden = true;
  document.getElementById("slUpcomingHost")?.remove();
  host.closest(".songs-split")?.classList.remove("with-peek");

  const onBack = opts.onBack || (() => {
    if (detailHost && songsPage) {
      detailHost.hidden = true;
      songsPage.hidden = false;
    }
    if (tb) tb.hidden = false;
    history.pushState(null, "", "/setlists");
    app.show("songs", { sub: "setlists", replace: true });
  });
  renderSetlistDetail(host, setId, { onBack });
}

/**
 * Render the upcoming `eventDate` horizontal strip on `/setlists`.
 * @param {HTMLElement|null} host
 * @param {{ onOpen: (setId: string) => void }} opts
 */
export function renderUpcomingStrip(host, { onOpen }) {
  if (!host) return;
  const upcoming = store.setlists
    .filter((s) => isUpcomingEvent(s.eventDate))
    .slice()
    .sort((a, b) => String(a.eventDate || "").localeCompare(String(b.eventDate || "")));
  if (!upcoming.length) { host.innerHTML = ""; return; }
  const now = Date.now();
  host.innerHTML = `<div class="sl-upcoming-strip" role="region" aria-label="${esc(t("upcomingSetlists", "Upcoming setlists"))}">
    ${upcoming.map((s) => {
      const n = store.setlistSongs(s).length;
      const mins = estimateSetlistMinutes(s, store.songs);
      const count = t(n === 1 ? "songCount1" : "songsInSet", n === 1 ? "1 song" : "{n} songs", { n });
      const meta = mins > 0 ? `${count} · ~${mins} min` : count;
      return `<button type="button" class="sl-upcoming-card" data-upcoming-id="${esc(s.id)}">
        <span class="sl-upcoming-badge">${esc(formatEventDate(s.eventDate, now))}</span>
        <span class="sl-upcoming-title">${esc(s.title)}</span>
        <span class="sl-upcoming-meta">${esc(meta)}</span>
      </button>`;
    }).join("")}
  </div>`;
  host.onclick = (e) => {
    const card = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-upcoming-id]"));
    if (card?.dataset.upcomingId) onOpen(card.dataset.upcomingId);
  };
}

/**
 * Render compact client-side Key & BPM filter chips on Songs.
 * @param {HTMLElement|null} host
 * @param {{ keyFilter: string, bpmFilter: string, onChange: (next: { keyFilter: string, bpmFilter: string }) => void }} opts
 */
export function renderSongFilterChips(host, { keyFilter, bpmFilter, onChange }) {
  if (!host) return;
  const bpmOpts = [
    ["slow", t("bpmSlow", "Slow <80")],
    ["mid", t("bpmMid", "Mid 80–115")],
    ["fast", t("bpmFast", "Fast 116+")]
  ];
  host.innerHTML = `<div class="lib-filter-chips" role="group" aria-label="${esc(t("filterKeyBpm", "Filter by key or tempo"))}">
    <select class="select lib-key-filter" data-lib-key-filter aria-label="${esc(t("filterByKey", "Filter by key"))}">
      <option value="">${esc(t("allKeys", "All keys"))}</option>
      ${KEY_FILTER_LABELS.map(([val, lbl]) => `<option value="${val}"${keyFilter === val ? " selected" : ""}>${esc(lbl)}</option>`).join("")}
    </select>
    ${bpmOpts.map(([val, lbl]) => `<button type="button" class="chip small lib-bpm-chip${bpmFilter === val ? " on" : ""}" data-lib-bpm-filter="${val}" aria-pressed="${bpmFilter === val}">${esc(lbl)}</button>`).join("")}
  </div>`;
  host.onchange = (e) => {
    const sel = /** @type {HTMLSelectElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-lib-key-filter]"));
    if (sel) onChange({ keyFilter: sel.value, bpmFilter });
  };
  host.onclick = (e) => {
    const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-lib-bpm-filter]"));
    if (!btn) return;
    const val = btn.dataset.libBpmFilter || "";
    onChange({ keyFilter, bpmFilter: bpmFilter === val ? "" : val });
  };
}

/** @param {"title"|"recent"|"artist"|"key"|"oldest"} sort @param {import("../core/store.js").Setlist[]} sets */
export function sortSetlists(sort, sets) {
  const list = sets.slice();
  const ts = (/** @type {any} */ s) => Date.parse(s.updatedAt || s.date) || 0;
  if (sort === "title") list.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }));
  else if (sort === "artist") list.sort((a, b) => (a.tags?.[0] || "\uffff").localeCompare(b.tags?.[0] || "\uffff", undefined, { sensitivity: "base" }) || a.title.localeCompare(b.title));
  else if (sort === "key") list.sort((a, b) => b.items.length - a.items.length || a.title.localeCompare(b.title));
  else if (sort === "oldest") list.sort((a, b) => ts(a) - ts(b));
  else list.sort((a, b) => ts(b) - ts(a));
  return list;
}

/** @param {import("../core/store.js").Setlist} s @param {string} [lang] */
export function setlistRowHtml(s, lang = getLang()) {
  const songs = store.setlistSongs(s);
  const preview = songs.slice(0, 4).map((x) => x.title).join(" · ");
  const badges = [
    s.liveId ? `<span class="meta-pill pill-live">${esc(t("liveOnDrive", "Live on Drive"))}</span>` : "",
    s.source ? `<span class="meta-pill pill-shared">${esc(t("statusShared", "Shared"))}</span>` : "",
    ...(s.tags || []).map((tg) => `<span class="meta-pill pill-tag">${esc(tg)}</span>`)
  ].filter(Boolean).join("");
  const updated = relativeTime(s.updatedAt || s.date, lang);
  const sub = [
    t(songs.length === 1 ? "songCount1" : "songsInSet", songs.length === 1 ? "1 song" : "{n} songs", { n: songs.length }),
    updated ? t("updatedWhen", "Updated {when}", { when: updated }) : "",
    preview
  ].filter(Boolean).map(esc).join(" · ");
  return `<div class="row set-row${store.setlist.id === s.id ? " active" : ""}" data-id="${esc(s.id)}">
    <button type="button" class="row-main" data-act="set-open">
      <span class="row-icon">${icon(s.liveId || s.source ? "gdrive" : "list")}</span>
      <span class="row-text">
        <span class="row-title-line"><span class="row-title">${esc(s.title)}</span>${badges ? `<span class="row-badges">${badges}</span>` : ""}</span>
        <span class="row-sub">${sub}</span>
      </span>
    </button>
    <div class="row-hover-acts">
      <button type="button" class="icon-btn small" data-act="set-edit" aria-label="${esc(t("edit", "Edit"))}" title="${esc(t("edit", "Edit"))}">${icon("edit")}</button>
      <button type="button" class="icon-btn small" data-act="set-share" aria-label="${esc(t("share", "Share"))}" title="${esc(t("share", "Share"))}">${icon("share")}</button>
    </div>
    <button type="button" class="icon-btn fav${s.isFavorite ? " on" : ""}" data-act="set-fav" aria-pressed="${Boolean(s.isFavorite)}" aria-label="${esc(t("favorite", "Favorite"))}">${icon(s.isFavorite ? "star-fill" : "star")}</button>
    <button type="button" class="icon-btn" data-act="set-play" aria-label="${esc(t("playSet", "Play"))}" title="${esc(t("playSet", "Play"))}">${icon("present")}</button>
    <button type="button" class="icon-btn" data-act="set-more" aria-label="${esc(t("moreActions", "More actions"))}">${icon("more")}</button>
  </div>`;
}

/**
 * Render the `/setlists` list view (with upcoming eventDate strip and tag filter bar) into `list`.
 * @param {HTMLElement} list
 * @param {{ query: string, setTagFilter: string, sort: "title"|"recent"|"artist"|"key"|"oldest", paginate: (items: any[]) => any, pagerHtml: (pg: any) => string, emptyHtml: (title: string, text: string, actions: string, ic?: string) => string }} opts
 */
export function renderSetlistsList(list, { query, setTagFilter, sort, paginate, pagerHtml, emptyHtml }) {
  if (!store.setlists.length) {
    list.innerHTML = emptyHtml(
      t("emptySetlistsTitle", "No setlists yet"),
      t("emptySetlistsText", "Group songs for a gig, a rehearsal or a service, then play them in order on stage."),
      `<button class="btn primary" type="button" data-act="create-set">${icon("plus")}${esc(t("createSetlist", "Create a setlist"))}</button>`,
      "spot:setlists"
    );
    return;
  }
  const fold = (/** @type {string} */ s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const q = fold(query.trim());
  const allTags = [...new Set(store.setlists.flatMap((s) => s.tags || []))];
  const hasFavSets = store.setlists.some((s) => s.isFavorite);
  const tagBar = (allTags.length || hasFavSets)
    ? `<div class="set-filter-bar" role="group" aria-label="${esc(t("filterByTag", "Filter setlists"))}">
        <button type="button" class="chip small${!setTagFilter ? " on" : ""}" data-set-tag-filter="">${esc(t("filterAll", "All"))}</button>
        ${hasFavSets ? `<button type="button" class="chip small${setTagFilter === "__fav" ? " on" : ""}" data-set-tag-filter="__fav">${esc(t("filterFavorites", "Favorites"))}</button>` : ""}
        ${allTags.map((tg) => `<button type="button" class="chip small${setTagFilter === tg ? " on" : ""}" data-set-tag-filter="${esc(tg)}">${esc(tg)}</button>`).join("")}
      </div>`
    : "";
  let sets = sortSetlists(sort, store.setlists);
  if (setTagFilter === "__fav") sets = sets.filter((s) => s.isFavorite);
  else if (setTagFilter) sets = sets.filter((s) => (s.tags || []).some((tg) => tg.toLowerCase() === setTagFilter.toLowerCase()));
  if (q) sets = sets.filter((s) => fold(`${s.title} ${s.description} ${(s.tags || []).join(" ")} ${store.setlistSongs(s).map((x) => x.title).join(" ")}`).includes(q));

  if (!sets.length) {
    list.innerHTML = tagBar + emptyHtml(t("noMatches", "No matches for \"{q}\"", { q: query || setTagFilter }), "", `<button class="btn" type="button" data-act="clear">${esc(t("clearSearch", "Clear search"))}</button>`, "search");
    return;
  }
  const pg = paginate(sets);
  const lang = getLang();
  list.innerHTML = tagBar + pg.slice.map((/** @type {any} */ s) => setlistRowHtml(s, lang)).join("") + pagerHtml(pg);
  paintIcons(list);
  const hasUpcoming = store.setlists.some((s) => isUpcomingEvent(s.eventDate));
  const split = list.closest(".songs-split");
  let upHost = document.getElementById("slUpcomingHost");
  if (hasUpcoming && split) {
    if (!upHost) {
      upHost = document.createElement("div");
      upHost.id = "slUpcomingHost";
      split.before(upHost);
    }
    renderUpcomingStrip(upHost, { onOpen: (sid) => openSetlistDetail(sid) });
  } else {
    upHost?.remove();
  }
}

/**
 * Render favorite setlists block inside `/favorites`.
 * @param {HTMLElement|null} host
 * @param {import("../core/store.js").Setlist[]} sets
 * @param {"title"|"recent"|"artist"|"key"|"oldest"} sort
 */
export function renderFavSetlists(host, sets, sort) {
  if (!host || !sets.length) return;
  const lang = getLang();
  host.innerHTML = `<div class="fav-sets-head"><span>${esc(t("favoriteSetlists", "Favorite setlists"))}</span></div>` + sortSetlists(sort, sets).map((sl) => setlistRowHtml(sl, lang)).join("");
  paintIcons(host);
}
