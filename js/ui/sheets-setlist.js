// @ts-check
// Setlist management sheets: Setlist editor (with per-slot key/capo/note overrides & drag-reorder),
// Add-to-setlist sheet with inline create, shared setlist import, and Quick Switcher.
import "../../css/lazy-setlist.css";
import { esc, icon, toast, openSheet, closeSheet, paintIcons } from "./dom.js";
import { t } from "./i18n.js";
import { store, app, soundingKey, effectiveCapo, adoptShared } from "./ctx.js";
import { normalizeTags, normalizeEventDate } from "../core/store.js";
import { keyShort, parseKey, pretty, detectKey, keyFromTonic, mod12 } from "../core/music.js";
import { buildLines, linesToHtml } from "../core/chart.js";
import { unpackSong } from "../core/share.js";
import { estimateSetlistMinutes, formatEventDate } from "../core/setlist-meta.js";
import { keyOptions, capoOptions } from "./sheets-details.js";
import { resolveSaveConflict } from "./sheets-lazy.js";
import { bindPointerReorder } from "./setlist-detail.js";
import { getLeaderNotes } from "./liveset.js";

const PRESET_SET_TAGS = [
  ["Church", "tagChurch"],
  ["Worship", "tagWorship"],
  ["Gig", "tagGig"],
  ["Performance", "tagPerformance"],
  ["Rehearsal", "tagRehearsal"],
  ["Acoustic", "tagAcoustic"]
];

/** Add one song to an existing setlist, or create a new setlist inline when 0 setlists exist. @param {string} songId */
export function openAddToSetlist(songId) {
  const s = store.song(songId);
  if (!s) return;
  const count = (/** @type {number} */ n) => t(n === 1 ? "songCount1" : "songsCount", n === 1 ? "1 song" : "{n} songs", { n });
  const rows = store.setlists.map((set) => {
    const has = set.items.some((i) => i.songId === songId);
    return `<button type="button" class="menu-item set-pick" data-set="${esc(set.id)}" ${has ? "disabled" : ""}>${icon(has ? "check" : "list")}<span class="set-pick-text"><span>${esc(set.title)}</span><span class="muted">${esc(has ? t("inSetAlready", "Already in this setlist") : count(store.setlistSongs(set).length))}</span></span></button>`;
  }).join("");
  const inlineCreate = `<div class="sl-inline-create">
    <p>${esc(store.setlists.length ? t("orCreateSetlist", "Or start a new setlist with this song:") : t("noSetlistsYetInline", "No setlists yet. Name one to add this song right away."))}</p>
    <input class="input" id="slQuickTitle" type="text" maxlength="120" autocomplete="off" placeholder="${esc(t("setTitlePh", "Friday gig, rehearsal, Sunday service…"))}" aria-label="${esc(t("setTitle", "Title"))}">
    <button type="button" class="btn primary" id="slQuickCreateBtn">${icon("plus")}<span>${esc(t("createSetlist", "Create setlist"))}</span></button>
  </div>`;
  const body = openSheet({
    title: t("addToSetlist", "Add to setlist"),
    className: "menu-sheet",
    body: `<p class="muted set-pick-song">${esc(s.title)}</p>${rows ? `<div class="menu-list">${rows}</div>` : ""}${inlineCreate}`
  });
  paintIcons(body);
  const createNow = () => {
    const title = /** @type {HTMLInputElement|null} */ (body.querySelector("#slQuickTitle"))?.value.trim() || "Setlist";
    const created = store.saveSetlist({ title, items: [{ songId }] });
    closeSheet();
    app.refresh();
    toast(t("addedToSet", "Added to {title}", { title: created.title }), "success");
  };
  body.querySelector("#slQuickCreateBtn")?.addEventListener("click", createNow);
  body.querySelector("#slQuickTitle")?.addEventListener("keydown", (e) => {
    if (/** @type {KeyboardEvent} */ (e).key === "Enter") { e.preventDefault(); createNow(); }
  });
  body.addEventListener("click", (e) => {
    const b = /** @type {HTMLButtonElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-set]"));
    if (!b || b.disabled) return;
    closeSheet();
    const set = store.setlists.find((x) => x.id === b.dataset.set);
    if (!set) return;
    store.saveSetlist({ id: set.id, items: [...set.items, { songId }] });
    app.refresh();
    toast(t("addedToSet", "Added to {title}", { title: set.title }), "success");
  });
}

/** Create or edit a setlist: title, optional eventDate, tags, notes, ordered songs with drag-reorder & per-slot key/capo/note overrides. @param {string} [id] @param {string[]} [songIds] songs a new setlist starts with */
export function openSetlistEditor(id, songIds = []) {
  const existing = id ? store.setlists.find((s) => s.id === id) : null;
  /** @type {import("../core/store.js").SetlistItem[]} */
  let items = existing
    ? existing.items.filter((i) => store.song(i.songId)).map((i) => ({ ...i }))
    : songIds.filter((x) => store.song(x)).map((songId) => ({ songId }));
  let tags = existing?.tags ? existing.tags.slice() : [];
  let q = "";
  const leaderNotes = existing?.source ? getLeaderNotes(existing.source) : {};

  const countLabel = () => {
    const mins = estimateSetlistMinutes({ items }, store.songs);
    const base = t("songsInSetN", "Songs in this setlist ({n})", { n: items.length });
    return mins > 0 ? `${base} · ~${mins} min` : base;
  };
  const chosen = () => items.length
    ? items.map((it, i) => {
      const s = store.song(it.songId);
      const baseKey = soundingKey(s || null, null);
      const keyLabel = s?.title || "";
      const defKeyLbl = t("slotKeyDefault", "Song: {key}", { key: pretty(keyShort(baseKey)) });
      const defCapoLbl = s?.capo ? t("slotCapoDefaultN", "Song: Capo {n}", { n: s.capo }) : t("slotCapoDefault", "Song capo");
      const ln = existing?.source ? (leaderNotes[it.songId] || "") : "";
      return `<li class="set-item" data-sid="${esc(it.songId)}" data-slot-idx="${i}">
        <button type="button" class="sl-drag-handle" aria-label="${esc(t("dragReorder", "Drag to reorder"))}" title="${esc(t("dragReorder", "Drag to reorder"))}">${icon("drag")}</button>
        <span class="set-num">${i + 1}</span><span class="set-name">${esc(keyLabel)}</span>
        <span class="set-item-keys">
          <select class="select set-slot-select${it.key ? " overridden" : ""}" data-slot-key="${i}" aria-label="${esc(t("slotKeyLabel", "Key for {title}", { title: keyLabel }))}">${keyOptions(it.key || "auto", baseKey, defKeyLbl)}</select>
          <select class="select set-slot-select${it.capo !== undefined ? " overridden" : ""}" data-slot-capo="${i}" aria-label="${esc(t("slotCapoLabel", "Capo for {title}", { title: keyLabel }))}">${capoOptions(it.capo ?? null, defCapoLbl)}</select>
        </span>
        <button class="icon-btn small" type="button" data-move="-1" ${i === 0 ? "disabled" : ""} aria-label="${esc(t("moveUp", "Move up"))}">${icon("arrow-up")}</button>
        <button class="icon-btn small" type="button" data-move="1" ${i === items.length - 1 ? "disabled" : ""} aria-label="${esc(t("moveDown", "Move down"))}">${icon("arrow-down")}</button>
        <button class="icon-btn small" type="button" data-drop aria-label="${esc(t("remove", "Remove"))}">${icon("x")}</button>
        <div class="sl-slot-note-wrap" style="width:100%">
          ${ln ? `<div class="sl-leader-note" role="note"><span class="sl-leader-note-label">${esc(t("leaderNote", "Leader"))}</span><span>${esc(ln)}</span></div>` : ""}
          <input type="text" class="sl-slot-note" data-slot-note="${i}" maxlength="200" value="${esc(it.note || "")}" placeholder="${esc(t("slotNotePh", "Personal note (cue, intro, transition)…"))}" aria-label="${esc(t("slotNoteLabel", "Note for {title}", { title: keyLabel }))}">
        </div>
      </li>`;
    }).join("")
    : `<li class="muted set-empty">${esc(t("noSongsInSet", "No songs yet. Pick some below."))}</li>`;
  const tagChips = () => {
    const active = new Set(tags.map((x) => x.toLowerCase()));
    const presets = PRESET_SET_TAGS.map(([name, key]) => {
      const on = active.has(name.toLowerCase());
      return `<button type="button" class="chip small${on ? " on" : ""}" data-set-tag="${esc(name)}" aria-pressed="${on}">${esc(t(key, name))}</button>`;
    });
    const custom = tags.filter((x) => !PRESET_SET_TAGS.some(([p]) => p.toLowerCase() === x.toLowerCase()))
      .map((x) => `<button type="button" class="chip small on" data-set-tag="${esc(x)}" aria-pressed="true">${esc(x)} ×</button>`);
    return [...presets, ...custom].join("");
  };
  const pool = () => {
    const fold = (/** @type {string} */ x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const f = fold(q.trim());
    return store.songs
      .filter((s) => !items.some((it) => it.songId === s.id) && (!f || fold(`${s.title} ${s.artist}`).includes(f)))
      .slice()
      .sort((a, b) => (Date.parse(b.updatedAt || b.createdAt) || 0) - (Date.parse(a.updatedAt || a.createdAt) || 0))
      .map((s) => `<button type="button" class="pick" data-add="${esc(s.id)}">${icon("plus")}<span class="pick-text"><span class="pick-title">${esc(s.title)}</span>${s.artist ? `<span class="muted">${esc(s.artist)}</span>` : ""}</span><span class="key-badge small">${esc(pretty(keyShort(soundingKey(s, null))))}</span></button>`).join("")
      || `<p class="muted set-empty">${esc(q.trim() ? t("noMatches", "No matches for \"{q}\"", { q }) : t("allSongsAdded", "Every song is in this setlist."))}</p>`;
  };
  const quickInline = !existing && !store.setlists.length && items.length
    ? `<div class="sl-inline-create">
        <p>${esc(t("noSetlistsYetInline", "No setlists yet. Name one to add this song right away."))}</p>
        <input class="input" id="slInlineTitle" type="text" maxlength="120" autocomplete="off" placeholder="${esc(t("setTitlePh", "Friday gig, rehearsal, Sunday service…"))}" aria-label="${esc(t("setTitle", "Title"))}">
        <button type="button" class="btn primary" id="slInlineCreateBtn">${icon("plus")}<span>${esc(t("createSetlist", "Create setlist"))}</span></button>
      </div>`
    : "";
  const dateVal = existing?.eventDate ? (existing.eventDate.length === 10 ? `${existing.eventDate}T09:00` : existing.eventDate) : "";
  const dateChip = existing?.eventDate ? `<span class="sl-detail-date">${esc(formatEventDate(existing.eventDate))}</span>` : "";
  const body = openSheet({
    title: existing ? t("editSetlistTitle", "Edit setlist") : t("newSetlistTitle", "New setlist"),
    wide: true,
    body: `<div class="form">
      ${quickInline}
      <label class="field"><span>${esc(t("setTitle", "Title"))}</span><input class="input" id="slTitle" value="${esc(existing?.title || "")}" placeholder="${esc(t("setTitlePh", "Friday gig, rehearsal, Sunday service…"))}" autocomplete="off"></label>
      <label class="field"><span>${esc(t("eventDate", "Event date (optional)"))} ${dateChip}</span><input class="input" id="slEventDate" type="datetime-local" value="${esc(dateVal)}"></label>
      <div class="field"><span>${esc(t("setTags", "Tags (optional)"))}</span>
        <div class="chip-row sl-tag-chips" id="slTagChips">${tagChips()}</div>
        <input class="input" id="slTagsInput" value="" placeholder="${esc(t("setTagsPh", "Add custom tag (press Enter)"))}" autocomplete="off" maxlength="24">
      </div>
      <label class="field"><span>${esc(t("setNotes", "Notes (order, cues, who sings)"))}</span><textarea class="input" id="slNotes" rows="2">${esc(existing?.description || "")}</textarea></label>
      <div class="field"><span id="slCount">${esc(countLabel())}</span><ol class="set-items" id="slItems">${chosen()}</ol></div>
      <div class="field"><span>${esc(t("addSongs", "Add songs"))}</span>
        <input class="input" id="slSearch" type="search" placeholder="${esc(t("search", "Search"))}" autocomplete="off">
        <div class="pick-list" id="slPool">${pool()}</div></div>
    </div>`,
    actions: [
      { label: t("cancel", "Cancel"), kind: "ghost" },
      { label: t("save", "Save"), kind: "primary", onClick: (b) => {
        if (!items.length) { toast(t("setNeedsSongs", "Add at least one song."), "error"); return false; }
        const title = /** @type {HTMLInputElement} */ (b.querySelector("#slTitle")).value.trim() || "Setlist";
        const description = /** @type {HTMLTextAreaElement} */ (b.querySelector("#slNotes")).value;
        const rawDate = /** @type {HTMLInputElement|null} */ (b.querySelector("#slEventDate"))?.value || "";
        const eventDate = normalizeEventDate(rawDate);
        const extra = /** @type {HTMLInputElement|null} */ (b.querySelector("#slTagsInput"))?.value || "";
        const finalTags = normalizeTags([...tags, ...extra.split(",")]);
        store.saveSetlist({
          id: existing?.id,
          title,
          description,
          eventDate,
          tags: finalTags,
          items: items.map((it) => {
            const cleanNote = typeof it.note === "string" ? it.note.trim().slice(0, 200) : "";
            return {
              songId: it.songId,
              ...(it.key ? { key: it.key } : {}),
              ...(it.capo !== undefined ? { capo: it.capo } : {}),
              ...(cleanNote ? { note: cleanNote } : {})
            };
          })
        });
        toast(t("setlistSaved", "Setlist saved"), "success");
        app.refresh();
      } }
    ]
  });
  paintIcons(body);
  const list = /** @type {HTMLElement} */ (body.querySelector("#slItems"));
  const poolEl = /** @type {HTMLElement} */ (body.querySelector("#slPool"));
  const tagChipsEl = /** @type {HTMLElement} */ (body.querySelector("#slTagChips"));
  const tagInput = /** @type {HTMLInputElement|null} */ (body.querySelector("#slTagsInput"));
  const toggleTag = (/** @type {string} */ raw) => {
    const clean = raw.trim();
    if (!clean) return;
    const idx = tags.findIndex((x) => x.toLowerCase() === clean.toLowerCase());
    if (idx >= 0) tags.splice(idx, 1);
    else tags = normalizeTags([...tags, clean]);
    if (tagChipsEl) tagChipsEl.innerHTML = tagChips();
  };
  const redraw = () => {
    list.innerHTML = chosen();
    poolEl.innerHTML = pool();
    /** @type {HTMLElement} */ (body.querySelector("#slCount")).textContent = countLabel();
    paintIcons(body);
  };
  bindPointerReorder(list, {
    itemSelector: ".set-item",
    handleSelector: ".sl-drag-handle",
    onReorder: (fromIdx, toIdx) => {
      const [moved] = items.splice(fromIdx, 1);
      if (!moved) return;
      items.splice(toIdx, 0, moved);
      redraw();
    }
  });
  const saveInlineQuick = () => {
    const title = /** @type {HTMLInputElement|null} */ (body.querySelector("#slInlineTitle"))?.value.trim() || "Setlist";
    store.saveSetlist({ title, items: items.map((it) => ({ songId: it.songId })) });
    closeSheet();
    toast(t("setlistSaved", "Setlist saved"), "success");
    app.refresh();
  };
  body.querySelector("#slInlineCreateBtn")?.addEventListener("click", saveInlineQuick);
  body.querySelector("#slInlineTitle")?.addEventListener("keydown", (e) => {
    if (/** @type {KeyboardEvent} */ (e).key === "Enter") { e.preventDefault(); saveInlineQuick(); }
  });
  tagInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      for (const part of tagInput.value.split(",")) {
        const clean = part.trim();
        if (clean && !tags.some((x) => x.toLowerCase() === clean.toLowerCase())) tags = normalizeTags([...tags, clean]);
      }
      tagInput.value = "";
      if (tagChipsEl) tagChipsEl.innerHTML = tagChips();
    }
  });
  list.addEventListener("input", (e) => {
    const el = /** @type {HTMLInputElement} */ (e.target);
    if (el.dataset.slotNote !== undefined) {
      const idx = Number(el.dataset.slotNote);
      if (!items[idx]) return;
      const clean = el.value.slice(0, 200);
      if (clean.trim()) items[idx].note = clean; else delete items[idx].note;
    }
  });
  list.addEventListener("change", (e) => {
    const el = /** @type {HTMLSelectElement} */ (e.target);
    if (el.dataset.slotKey !== undefined) {
      const idx = Number(el.dataset.slotKey);
      if (!items[idx]) return;
      if (el.value === "auto") delete items[idx].key; else items[idx].key = el.value;
      el.classList.toggle("overridden", Boolean(items[idx].key));
    } else if (el.dataset.slotCapo !== undefined) {
      const idx = Number(el.dataset.slotCapo);
      if (!items[idx]) return;
      if (el.value === "") delete items[idx].capo; else items[idx].capo = Number(el.value) || 0;
      el.classList.toggle("overridden", items[idx].capo !== undefined);
    }
  });
  body.addEventListener("click", (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    const tagBtn = /** @type {HTMLElement|null} */ (el.closest("[data-set-tag]"));
    if (tagBtn) { toggleTag(tagBtn.dataset.setTag || ""); return; }
    const add = /** @type {HTMLElement|null} */ (el.closest("[data-add]"));
    if (add) { items.push({ songId: add.dataset.add || "" }); redraw(); return; }
    const row = el.closest("[data-slot-idx]");
    if (!row) return;
    const i = Number(row.getAttribute("data-slot-idx"));
    const mv = /** @type {HTMLElement|null} */ (el.closest("[data-move]"));
    if (mv) { const j = i + Number(mv.dataset.move); if (j >= 0 && j < items.length) { [items[i], items[j]] = [items[j], items[i]]; redraw(); } }
    if (el.closest("[data-drop]")) { items.splice(i, 1); redraw(); }
  });
  body.querySelector("#slSearch")?.addEventListener("input", (e) => { q = /** @type {HTMLInputElement} */ (e.target).value; poolEl.innerHTML = pool(); paintIcons(poolEl); });
}

/**
 * Open a shared or live setlist in view-only mode (tap any song to read & transpose without saving),
 * with optional real-time Refresh and 1-tap Save synced copy.
 * @param {any} initData a shared setlist @param {string} [source] the live setlist file it came from;
 *   the saved setlist then follows that file and is brought up to date when it changes
 */
export function openImportSet(initData, source = "") {
  let data = initData;
  let viewIdx = -1;
  let steps = 0;
  const getSongs = () => (Array.isArray(data?.s) ? data.s : []);
  const songRow = (/** @type {any} */ s, /** @type {number} */ i) => {
    const k = parseKey(s?.k) || (s?.b ? detectKey(s.b) : null);
    const meta = [
      s?.a || "",
      s?.bpm ? `${s.bpm} BPM` : "",
      s?.c ? t("capoN", "Capo {n}", { n: s.c }) : ""
    ].filter(Boolean).join(" · ");
    return `<li><button type="button" class="import-set-btn" data-preview-idx="${i}"><span class="import-set-row"><span class="import-set-info"><strong>${esc(s?.t || "Untitled")}</strong>${meta ? `<small class="muted">${esc(meta)}</small>` : ""}</span>${k ? `<span class="key-badge small">${esc(pretty(keyShort(k)))}</span>` : ""}</span></button></li>`;
  };
  const save = (/** @type {boolean} */ present) => {
    const songs = getSongs();
    const ids = songs.map((/** @type {any} */ sd) => adoptShared(unpackSong(sd)).song.id);
    const set = store.saveSetlist({ title: data.t || "Setlist", description: data.d || "", links: Array.isArray(data.l) ? data.l : [], ...(data.ed ? { eventDate: data.ed } : {}), ...(Array.isArray(data.tg) ? { tags: data.tg } : {}), items: ids.map((/** @type {string} */ songId) => ({ songId })), ...(source ? { source } : {}) });
    store.playSetlist(set.id);
    app.drive?.schedule();
    if (present) app.openStage(); else app.show("editor");
    toast(source ? t("syncedSetSaved", "Saved synced setlist copy") : t("setlistSaved", "Setlist saved"), "success");
  };
  const renderBody = () => {
    const songs = getSongs();
    if (viewIdx >= 0 && songs[viewIdx]) {
      const s = songs[viewIdx];
      const written = parseKey(s?.k) || (s?.b ? detectKey(s.b) : null) || keyFromTonic(0, "major");
      const keyNow = pretty(keyShort(keyFromTonic(written.tonic + steps, written.mode)));
      return `<div class="import-set-bar">
          <button type="button" class="btn small ghost" data-set-back>${icon("chevronLeft")}${esc(t("backToSetlist", "Back to setlist"))}</button>
          <span class="muted">${viewIdx + 1}/${songs.length}</span>
          <button type="button" class="btn small" data-copy-one>${icon("edit")}${esc(t("saveAndEditCopy", "Save & edit my copy"))}</button>
        </div>
        <h3 class="sheet-sub">${esc(s.t || "Untitled")}</h3>
        <div class="stepper bank-key">
          <button class="icon-btn" type="button" data-set-nav="-1" ${viewIdx <= 0 ? "disabled" : ""} aria-label="${esc(t("prev", "Previous"))}">${icon("chevronLeft")}</button>
          <button class="icon-btn" type="button" data-step="-1" aria-label="${esc(t("transposeDown", "Transpose down"))}">${icon("minus")}</button>
          <output>${esc(keyNow)}</output>
          <button class="icon-btn" type="button" data-step="1" aria-label="${esc(t("transposeUp", "Transpose up"))}">${icon("plus")}</button>
          <button class="icon-btn" type="button" data-set-nav="1" ${viewIdx >= songs.length - 1 ? "disabled" : ""} aria-label="${esc(t("next", "Next"))}">${icon("chevronRight")}</button>
        </div>
        <div class="chart">${linesToHtml(buildLines(s.b || "", { key: written, transpose: steps, title: s.t }))}</div>`;
    }
    return `<div class="import-set-bar">
        <span class="meta-pill pill-shared">${esc(source ? t("viewOnlyLive", "View only · Live") : t("readOnly", "Read only"))}</span>
        ${source ? `<button type="button" class="btn small" data-set-refresh>${icon("refresh")}${esc(t("refreshUpdates", "Refresh"))}</button>` : ""}
      </div>
      <h3 class="sheet-sub">${esc(data.t || "Setlist")}</h3>${data.d ? `<p class="card-hint">${esc(data.d)}</p>` : ""}
      <p class="sheet-text">${esc(t("importSetViewHint", "{n} songs. Tap any song to view chords read-only, or save a copy to your library.", { n: songs.length }))}</p>
      ${source ? `<p class="card-hint">${esc(t("liveFollow", "This is a live setlist. When its owner changes it, your copy is brought up to date and your own keys are kept."))}</p>` : ""}
      <ol class="import-list import-set-list">${songs.map(songRow).join("")}</ol>`;
  };
  const body = openSheet({
    title: t("importSetTitle", "Open shared setlist"),
    wide: true,
    body: renderBody(),
    actions: [
      { label: t("done", "Close"), kind: "ghost" },
      { label: t("saveAndPresent", "Save & stage"), onClick: () => save(true) },
      { label: source ? t("saveSyncedSet", "Save synced copy") : t("importSet", "Save setlist"), kind: "primary", onClick: () => save(false) }
    ]
  });
  paintIcons(body);
  const redraw = () => { body.innerHTML = renderBody(); paintIcons(body); };
  body.addEventListener("click", async (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    const pick = /** @type {HTMLElement|null} */ (el.closest("[data-preview-idx]"));
    if (pick) { viewIdx = Number(pick.dataset.previewIdx); steps = 0; redraw(); return; }
    if (el.closest("[data-set-back]")) { viewIdx = -1; steps = 0; redraw(); return; }
    const stepBtn = /** @type {HTMLElement|null} */ (el.closest("[data-step]"));
    if (stepBtn) { steps = mod12(steps + Number(stepBtn.dataset.step) + 6) - 6; redraw(); return; }
    const navBtn = /** @type {HTMLElement|null} */ (el.closest("[data-set-nav]"));
    if (navBtn) { viewIdx = Math.max(0, Math.min(getSongs().length - 1, viewIdx + Number(navBtn.dataset.setNav))); steps = 0; redraw(); return; }
    if (el.closest("[data-copy-one]")) {
      const s = getSongs()[viewIdx];
      if (!s) return;
      const u = unpackSong(s);
      const candidate = { ...u, transpose: steps };
      closeSheet();
      resolveSaveConflict(candidate, () => {
        const copy = store.createSong(candidate);
        store.exitSetlist();
        store.open(copy.id);
        app.show("editor");
        toast(t("savedEditableCopy", "Saved your own editable copy"), "success");
      });
      return;
    }
    const refBtn = /** @type {HTMLElement|null} */ (el.closest("[data-set-refresh]"));
    if (refBtn && source) {
      refBtn.setAttribute("aria-busy", "true");
      const prev = JSON.stringify(data);
      const { fetchSet } = await import("./liveset.js");
      const res = await fetchSet(source, { fresh: true });
      refBtn.removeAttribute("aria-busy");
      if (!res.data) { toast(t("liveGone", "This setlist isn't shared any more. Ask its owner for a new link."), "error"); return; }
      data = res.data;
      redraw();
      toast(JSON.stringify(data) !== prev ? t("liveUpdated", "“{t}” is up to date. Your keys and capos were kept.", { t: data.t }) : t("liveSame", "“{t}” is already up to date.", { t: data.t }), "success");
    }
  });
}

/** Quick song switcher (⌘K / Ctrl+K, Chart header, Setlist title, Stage title). */
export function openSongSwitcher() {
  const cur = store.currentSetlist();
  const fold = (/** @type {string} */ s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  let q = "";
  let cursor = 0;

  const matchingEntries = () => {
    const f = fold(q.trim());
    const match = (/** @type {import("../core/store.js").Song} */ s) => !f || fold(`${s.title} ${s.artist} ${s.genre}`).includes(f);
    /** @type {{ kind: "set"|"song", id: string, idx?: number, song: import("../core/store.js").Song, item: import("../core/store.js").SetlistItem | null }[]} */
    const entries = [];
    const seenInSet = new Set();
    if (cur) {
      const slots = store.setlistSlots(cur.set);
      slots.forEach(({ song, item }, idx) => {
        if (!match(song)) return;
        entries.push({ kind: "set", id: song.id, idx, song, item });
        seenInSet.add(song.id);
      });
    }
    const sorted = store.songs.slice().sort((a, b) => (Date.parse(b.lastOpenedAt || b.updatedAt) || 0) - (Date.parse(a.lastOpenedAt || a.updatedAt) || 0));
    for (const song of sorted) {
      if (cur && seenInSet.has(song.id)) continue;
      if (match(song)) entries.push({ kind: "song", id: song.id, song, item: null });
    }
    return entries;
  };

  const renderList = () => {
    const entries = matchingEntries();
    if (!entries.length) return `<p class="muted set-empty">${esc(q.trim() ? t("noMatches", "No matches for \"{q}\"", { q }) : t("noSong", "No song open"))}</p>`;
    cursor = Math.max(0, Math.min(entries.length - 1, cursor));
    const setEntries = entries.filter((e) => e.kind === "set");
    const libEntries = entries.filter((e) => e.kind === "song");
    let flatIdx = 0;
    const renderRow = (/** @type {typeof entries[number]} */ e) => {
      const i = flatIdx++;
      const s = e.song;
      const item = e.kind === "set" ? e.item : null;
      const on = e.kind === "set" ? (cur && e.idx === cur.index) : (!cur && s.id === store.activeId);
      const sel = i === cursor;
      const k = !s.body.trim() && s.manualKey === "auto" && !item?.key ? "–" : pretty(keyShort(soundingKey(s, item)));
      const capo = effectiveCapo(s, item);
      const sub = [s.artist, s.bpm ? `${s.bpm} BPM` : "", capo ? t("capoN", "Capo {n}", { n: capo }) : ""].filter(Boolean).join(" · ");
      return `<button type="button" class="sw-opt${on ? " on" : ""}${sel ? " sel" : ""}" data-sw-kind="${e.kind}" data-sw-id="${esc(s.id)}"${e.idx !== undefined ? ` data-sw-idx="${e.idx}"` : ""}${on ? ' aria-current="true"' : ""}>
        ${e.idx !== undefined ? `<span class="sw-num">${e.idx + 1}</span>` : ""}
        <span class="key-badge small">${esc(k)}</span>
        <span class="sw-text"><strong>${esc(s.title || t("untitled", "Untitled"))}</strong>${sub ? `<small>${esc(sub)}</small>` : ""}</span>
        ${on ? icon("check") : ""}
      </button>`;
    };
    let html = "";
    if (setEntries.length && cur) {
      html += `<p class="mini-label sw-group">${esc(cur.set.title)} · ${esc(t("songsInSet", "{n} songs", { n: cur.songs.length }))}</p>`;
      html += setEntries.map(renderRow).join("");
    }
    if (libEntries.length) {
      html += `<p class="mini-label sw-group">${esc(cur ? t("allSongs", "All songs") : t("songsTitle", "Songs"))}</p>`;
      html += libEntries.map(renderRow).join("");
    }
    return html;
  };

  const body = openSheet({
    title: t("switchSong", "Switch song"),
    body: `<div class="switcher">
      <label class="search">
        <span data-icon="search"></span>
        <input id="swSearch" type="search" autocomplete="off" placeholder="${esc(t("switchSearchPh", "Type a song title, artist, or genre…"))}" aria-label="${esc(t("switchSong", "Switch song"))}">
      </label>
      <div class="sw-list" id="swList" aria-label="${esc(t("songsTitle", "Songs"))}">${renderList()}</div>
    </div>`,
    actions: [{ label: t("close", "Close"), kind: "ghost" }]
  });

  const listEl = /** @type {HTMLElement} */ (body.querySelector("#swList"));
  const searchEl = /** @type {HTMLInputElement} */ (body.querySelector("#swSearch"));
  const activate = (/** @type {HTMLElement|null} */ btn) => {
    if (!btn) return;
    const kind = btn.dataset.swKind;
    if (kind === "set" && cur) {
      store.playSetlist(cur.set.id, Number(btn.dataset.swIdx || 0));
    } else {
      const id = btn.dataset.swId || "";
      store.exitSetlist();
      store.open(id);
    }
    if (!document.body.classList.contains("stage-open") && app.view !== "editor") app.show("editor");
    closeSheet();
  };

  searchEl.addEventListener("input", () => {
    q = searchEl.value;
    cursor = 0;
    listEl.innerHTML = renderList();
    paintIcons(listEl);
  });
  searchEl.addEventListener("keydown", (e) => {
    const btns = /** @type {HTMLElement[]} */ ([...listEl.querySelectorAll(".sw-opt")]);
    if (!btns.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      cursor = (cursor + 1) % btns.length;
      listEl.innerHTML = renderList();
      paintIcons(listEl);
      listEl.querySelector(".sw-opt.sel")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      cursor = (cursor - 1 + btns.length) % btns.length;
      listEl.innerHTML = renderList();
      paintIcons(listEl);
      listEl.querySelector(".sw-opt.sel")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      activate(btns[cursor] || btns[0]);
    }
  });
  listEl.addEventListener("click", (e) => {
    activate(/** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest(".sw-opt")));
  });
}
