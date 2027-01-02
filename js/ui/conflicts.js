// @ts-check
// Lazy-loaded Duplicates, Multi-Version & Arrangement Conflict UI.
import "../../css/conflicts.css";
import { esc, icon, openSheet, closeSheet, paintIcons, toast, relativeTime } from "./dom.js";
import { t, getLang } from "./i18n.js";
import { store, app, soundingKey, tick } from "./ctx.js";
import { mod12 } from "../core/music.js";
import { contentHash, describeArrangement, findSongConflicts, normalizeSongTitle, scanLibraryConflicts } from "../core/conflicts.js";

/** @param {ReturnType<typeof describeArrangement>} d */
function arrangementMeta(d) {
  return [
    d.artist,
    d.key !== "–" ? `${t("key", "Key")} ${d.key}` : "",
    d.bpm ? `${d.bpm} BPM` : "",
    d.capo ? t("capoN", "Capo {n}", { n: d.capo }) : "",
    d.sections ? t(d.sections === 1 ? "sectionCount1" : "sectionsCount", d.sections === 1 ? "1 section" : "{n} sections", { n: d.sections }) : "",
    d.chords ? t(d.chords === 1 ? "chordCount1" : "chordsCount", d.chords === 1 ? "1 chord" : "{n} chords", { n: d.chords }) : ""
  ].filter(Boolean).join(" · ");
}

/**
 * Check a candidate song before saving. If an exact duplicate or different arrangement
 * exists in the library, show a side-by-side comparison sheet so the user can Open existing,
 * Replace existing, or Keep both versions.
 * @param {any} candidate
 * @param {() => void} onCreate
 * @param {(existing: import("../core/store.js").Song) => void} [onOpenExisting]
 */
export function resolveSaveConflict(candidate, onCreate, onOpenExisting) {
  const hits = findSongConflicts(candidate, store.songs);
  if (!hits.length) { onCreate(); return; }
  const hit = hits[0];
  const existing = hit.song;
  const isExact = hit.kind === "exact";
  const openEx = () => {
    if (onOpenExisting) { onOpenExisting(existing); return; }
    store.exitSetlist();
    store.open(existing.id);
    app.show("editor");
  };
  const replaceEx = () => {
    const before = soundingKey(existing).tonic;
    store.update(existing, {
      title: candidate.title || existing.title,
      artist: candidate.artist || existing.artist,
      body: candidate.body ?? existing.body,
      manualKey: candidate.manualKey || existing.manualKey,
      bpm: candidate.bpm ?? existing.bpm,
      genre: candidate.genre || existing.genre,
      mood: candidate.mood || existing.mood,
      ...(Array.isArray(candidate.links) && candidate.links.length ? { links: candidate.links } : {})
    });
    const shift = mod12(before - soundingKey(existing).tonic);
    if (shift) store.update(existing, { transpose: mod12(existing.transpose + shift + 5) - 5 });
    openEx();
    toast(t("conflictReplaced", "Updated existing chart and kept your key."), "success");
  };
  const statusPill = (/** @type {string} */ st) => st === "final"
    ? `<span class="meta-pill pill-final">${esc(t("statusFinal", "Final"))}</span>`
    : st === "draft" ? `<span class="meta-pill pill-draft">${esc(t("statusDraft", "In progress"))}</span>` : "";

  const body = openSheet({
    title: isExact ? t("exactDupTitle", "Duplicate song detected") : t("conflictTitle", "Different version or arrangement found"),
    wide: true,
    body: `<p class="sheet-text">${esc(isExact
      ? t("exactDupText", "This exact chart is already in your library.")
      : t("conflictText", "A song with this title is already in your library with a different arrangement or details."))}</p>
      ${hit.diffs.length ? `<div class="cf-diffs">${hit.diffs.map((d) => `<span class="meta-pill pill-draft">${esc(d)}</span>`).join("")}</div>` : ""}
      <div class="cf-compare">
        <div class="cf-card">
          <span class="cf-card-kicker">${esc(t("existingInLibrary", "Existing in library"))}</span>
          <div class="cf-item-top"><strong>${esc(existing.title)}</strong>${statusPill(existing.status || "")}</div>
          <small>${esc(arrangementMeta(hit.a) || t("noDetails", "No details yet"))}</small>
        </div>
        <div class="cf-card">
          <span class="cf-card-kicker">${esc(t("incomingVersion", "Incoming version"))}</span>
          <div class="cf-item-top"><strong>${esc(candidate.title || "Untitled")}</strong>${statusPill(candidate.status || "")}</div>
          <small>${esc(arrangementMeta(hit.b) || t("noDetails", "No details yet"))}</small>
        </div>
      </div>`,
    actions: [
      { label: t("openExisting", "Open existing"), kind: "ghost", onClick: () => openEx() },
      ...(isExact ? [] : [{ label: t("replaceExisting", "Replace existing"), onClick: () => replaceEx() }]),
      { label: t("keepBothVersions", "Keep both versions"), kind: "primary", onClick: () => onCreate() }
    ]
  });
  paintIcons(body);
}

/**
 * Resolve 3-way sync conflicts when a Live Setlist owner edited a song that the user also edited locally.
 * @param {{ song: import("../core/store.js").Song, incoming: any }[]} conflicts
 * @param {number} [currentIndex]
 * @param {number} [total]
 */
export function openSyncConflictDialog(conflicts, currentIndex = 0, total = conflicts.length) {
  if (!conflicts.length || currentIndex >= conflicts.length) return;
  const c = conflicts[currentIndex];
  const a = describeArrangement(c.song);
  const b = describeArrangement(c.incoming);
  const bodyHtml = `<p class="sheet-text">${esc(t("syncConflictText", "Both you and the setlist owner edited “{t}”. Choose which version to keep.", { t: c.song.title }))}</p>
      <div class="cf-compare">
        <div class="cf-card">
          <span class="cf-card-kicker">${esc(t("myLocalEdits", "Your local edits"))}</span>
          <strong>${esc(c.song.title)}</strong>
          <small>${esc(arrangementMeta(a))}</small>
        </div>
        <div class="cf-card">
          <span class="cf-card-kicker">${esc(t("ownerUpdate", "Owner's latest update"))}</span>
          <strong>${esc(c.incoming.title)}</strong>
          <small>${esc(arrangementMeta(b))}</small>
        </div>
      </div>`;
  const nextOrClose = () => {
    const next = currentIndex + 1;
    if (next >= conflicts.length) { closeSheet(); app.refresh(); return false; }
    openSyncConflictDialog(conflicts, next, total);
    return false;
  };
  openSheet({
    title: t("syncConflictProgress", "Sync conflict ({i} of {n})", { i: currentIndex + 1, n: total }),
    wide: true,
    body: bodyHtml,
    actions: [
      { label: t("keepMyEdits", "Keep my edits"), kind: "ghost", onClick: () => {
        store.update(c.song, { originHash: contentHash(c.incoming) });
        toast(t("keptMyEdits", "Kept your local edits"), "info");
        return nextOrClose();
      } },
      { label: t("keepBothVersions", "Save both versions"), onClick: () => {
        store.createSong({ ...c.incoming, title: `${c.incoming.title} (Synced)`, origin: undefined, originHash: undefined });
        store.update(c.song, { originHash: contentHash(c.incoming) });
        toast(t("savedBothVersions", "Saved owner's update as a separate version"), "success");
        return nextOrClose();
      } },
      { label: t("useOwnerUpdate", "Use owner's update"), kind: "primary", onClick: () => {
        const before = soundingKey(c.song).tonic;
        store.update(c.song, {
          title: c.incoming.title, body: c.incoming.body, manualKey: c.incoming.manualKey,
          artist: c.incoming.artist, creator: c.incoming.creator, description: c.incoming.description,
          links: c.incoming.links, bpm: c.incoming.bpm, genre: c.incoming.genre || c.song.genre,
          mood: c.incoming.mood || c.song.mood, originHash: contentHash(c.incoming)
        });
        const shift = mod12(before - soundingKey(c.song).tonic);
        if (shift) store.update(c.song, { transpose: mod12(c.song.transpose + shift + 5) - 5 });
        toast(t("appliedOwnerUpdate", "Updated to owner's latest chords"), "success");
        return nextOrClose();
      } }
    ]
  });
}

/**
 * Open the library-wide Duplicates & Arrangement Conflicts audit sheet.
 * @param {string} [focusTitle] optional title to filter/highlight first
 */
export function openConflictsSheet(focusTitle = "") {
  const focusKey = focusTitle ? normalizeSongTitle(focusTitle) : "";
  const lang = getLang();

  const renderHtml = () => {
    const scan = scanLibraryConflicts(store.songs);
    if (!scan.groups.length) {
      return `<div class="empty"><div class="empty-art">${icon("check")}</div><h2>${esc(t("noConflictsTitle", "No duplicates or conflicts"))}</h2><p>${esc(t("noConflictsText", "Every song in your library has a unique title and chart."))}</p></div>`;
    }
    const ordered = focusKey
      ? [...scan.groups.filter((g) => g.key === focusKey), ...scan.groups.filter((g) => g.key !== focusKey)]
      : scan.groups;
    const summary = `<div class="cf-summary">
      <span><strong>${esc(t("conflictGroupsCount", "{n} song groups to review", { n: scan.groups.length }))}</strong> · ${esc(t("exactAndConflicts", "{e} exact duplicates · {c} version conflicts", { e: scan.exactCount, c: scan.conflictCount }))}</span>
      ${scan.exactCount ? `<button type="button" class="btn small primary" data-cf-clean-exact>${icon("trash")}${esc(t("cleanExactDups", "Clean exact duplicates"))}</button>` : ""}
    </div>`;
    const groupsHtml = ordered.map((g) => {
      const badge = g.kind === "exact"
        ? `<span class="meta-pill pill-draft">${esc(t("exactDupBadge", "Exact duplicate"))}</span>`
        : `<span class="meta-pill pill-shared">${esc(t("versionConflictBadge", "Version / arrangement conflict"))}</span>`;
      const diffs = g.diffs.length ? `<div class="cf-diffs">${g.diffs.map((d) => `<span>• ${esc(d)}</span>`).join("")}</div>` : "";
      const items = g.songs.map((s) => {
        const d = describeArrangement(s);
        const stPill = s.status === "final"
          ? `<span class="meta-pill pill-final">${esc(t("statusFinal", "Final"))}</span>`
          : s.status === "draft" ? `<span class="meta-pill pill-draft">${esc(t("statusDraft", "In progress"))}</span>` : "";
        const bankPill = s.inBank ? `<span class="meta-pill pill-live">${esc(t("statusInBank", "Bank"))}</span>` : "";
        const sub = [arrangementMeta(d), s.updatedAt ? relativeTime(s.updatedAt, lang) : ""].filter(Boolean).join(" · ");
        return `<div class="cf-item" data-cf-id="${esc(s.id)}">
          <span class="key-badge small">${esc(d.key)}</span>
          <div class="cf-item-info">
            <div class="cf-item-top"><strong>${esc(s.title)}</strong>${stPill}${bankPill}</div>
            <span class="cf-item-sub">${esc(sub)}</span>
          </div>
          <div class="cf-item-acts">
            <button type="button" class="btn small" data-cf-act="open">${icon("edit")}${esc(t("open", "Open"))}</button>
            ${s.status !== "final" ? `<button type="button" class="btn small" data-cf-act="final">${icon("check")}${esc(t("statusFinal", "Final"))}</button>` : ""}
            <button type="button" class="btn small ghost danger-text" data-cf-act="trash" aria-label="${esc(t("delete", "Delete"))}">${icon("trash")}</button>
          </div>
        </div>`;
      }).join("");
      return `<section class="cf-group"><header class="cf-group-head"><span class="cf-group-title">${esc(g.label)}</span>${badge}</header>${diffs}<div class="cf-items">${items}</div></section>`;
    }).join("");
    return summary + `<div class="cf-groups">${groupsHtml}</div>`;
  };

  const body = openSheet({
    title: t("duplicatesAndVersions", "Duplicates & versions"),
    wide: true,
    body: renderHtml(),
    actions: [{ label: t("done", "Done"), kind: "primary" }]
  });
  paintIcons(body);

  const redraw = () => { body.innerHTML = renderHtml(); paintIcons(body); app.refresh(); };

  body.addEventListener("click", (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    if (el.closest("[data-cf-clean-exact]")) {
      tick();
      const scan = scanLibraryConflicts(store.songs);
      const toTrash = scan.groups.filter((g) => g.kind === "exact").flatMap((g) => g.songs.slice(1).map((s) => s.id));
      if (!toTrash.length) return;
      store.trashSongs(toTrash);
      redraw();
      toast(t("cleanedExactDups", "Moved {n} exact duplicates to Trash", { n: toTrash.length }), "success", {
        ms: 7000,
        action: t("undoDelete", "Undo"),
        onAction: () => { store.restoreFromTrash(toTrash); redraw(); }
      });
      return;
    }
    const actBtn = /** @type {HTMLElement|null} */ (el.closest("[data-cf-act]"));
    if (!actBtn) return;
    const id = actBtn.closest("[data-cf-id]")?.getAttribute("data-cf-id") || "";
    const s = store.song(id);
    if (!s) return;
    const act = actBtn.dataset.cfAct;
    tick();
    if (act === "open") { closeSheet(); store.exitSetlist(); store.open(id); app.show("editor"); }
    else if (act === "final") { store.update(s, { status: "final" }); redraw(); toast(t("markedFinal", "Marked as Final"), "success"); }
    else if (act === "trash") {
      store.trashSongs([id]);
      redraw();
      toast(t("movedToTrash", "Moved to Trash"), "info", {
        ms: 7000,
        action: t("undoDelete", "Undo"),
        onAction: () => { store.restoreFromTrash([id]); redraw(); }
      });
    }
  });
}
