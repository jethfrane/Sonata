// @ts-check
// Backup & restore: one place for everything that keeps a library safe. Google Drive (automatic),
// a backup file (one tap), and restore points kept on this device. Loaded when first opened.
import "../../css/backup.css";
import { esc, icon, toast, openSheet, download, relativeTime, confirmSheet, copyText } from "./dom.js";
import { t, getLang } from "./i18n.js";
import { TRASH_TTL_MS } from "../core/store.js";
import { keyShort, pretty } from "../core/music.js";
import { store, app, soundingKey } from "./ctx.js";
import { listSnapshots, getSnapshot, saveSnapshot, fingerprint } from "../core/snapshots.js";
import { buildBackupFile, readBackupFile } from "../core/backupfile.js";

const AT_KEY = "sonata_backup_at";
const FP_KEY = "sonata_backup_fp";
const MCP_ENDPOINT = "https://sonata.jethrofrane.xyz/api/mcp";
const get = (/** @type {string} */ k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const set = (/** @type {string} */ k, /** @type {string} */ v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

/** @param {string} iso */
const when = (iso) => {
  try { return new Date(iso).toLocaleString(getLang() === "fil" ? "fil-PH" : undefined, { dateStyle: "medium", timeStyle: "short" }); } catch { return iso; }
};

/**
 * Save every song and setlist as one file. On a phone or tablet this opens the share sheet, so the
 * file can go straight to Files, Drive, email or a chat; elsewhere it downloads.
 * @returns {Promise<boolean>}
 */
export async function saveBackupFile() {
  const snap = store.snapshot();
  const text = await buildBackupFile(snap);
  const name = `sonata-backup-${new Date().toISOString().slice(0, 10)}.json`;
  let saved = false;
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare) {
    try {
      const file = new File([text], name, { type: "application/json" });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        saved = true;
      }
    } catch (e) {
      if (/** @type {any} */ (e)?.name === "AbortError") return false; // the person closed the share sheet
    }
  }
  if (!saved) download(name, new Blob([text], { type: "application/json" }));
  set(AT_KEY, new Date().toISOString());
  set(FP_KEY, fingerprint(snap));
  document.getElementById("accountBtn")?.removeAttribute("data-unprotected");
  return true;
}

/**
 * Restore from the text of a backup file. Keeps a restore point first, so it can be undone.
 * @param {string} text @returns {Promise<boolean>}
 */
export async function restoreFromText(text) {
  const r = await readBackupFile(text);
  if (!r.ok) { toast(t("badBackup", r.error), "error", { ms: 5000 }); return false; }
  if (r.damaged) {
    const go = await confirmSheet({
      title: t("backupDamagedTitle", "This file may be damaged"),
      message: t("backupDamagedText", "The backup doesn't match its own checksum, so it may be cut off or was changed after it was saved. You can still restore what it holds."),
      confirm: t("restoreAnyway", "Restore anyway"), cancel: t("cancel", "Cancel"), danger: true
    });
    if (!go) return false;
  }
  await saveSnapshot(store.snapshot(), "before-restore");
  const before = store.songs.length;
  store.importBackup(r.data);
  app.refresh();
  const added = Math.max(0, store.songs.length - before);
  toast(added ? t("backupRestored", "Restored {n} songs", { n: added }) : t("backupNothingNew", "Backup merged. Nothing new to add."), "success");
  return true;
}

/** Go back to a restore point kept on this device. @param {string} id @returns {Promise<boolean>} */
async function restoreSnapshot(id) {
  const data = await getSnapshot(id);
  if (!data) { toast(t("snapMissing", "That earlier version is no longer on this device."), "error"); return false; }
  const go = await confirmSheet({
    title: t("snapRestoreTitle", "Go back to this version?"),
    message: t("snapRestoreText", "Songs and setlists return to how they were then. Songs you added since are kept, and today's version is saved first so you can undo this."),
    confirm: t("restore", "Restore"), cancel: t("cancel", "Cancel")
  });
  if (!go) return false;
  await saveSnapshot(store.snapshot(), "before-restore");
  store.importBackup(data, { prefer: true });
  app.refresh();
  toast(t("snapRestored", "Restored. Your songs are back to that version."), "success", { ms: 4000 });
  return true;
}

/** The headline: is this library safe right now? */
async function status() {
  const d = app.drive;
  const n = store.songs.length;
  const fileAt = get(AT_KEY);
  const lang = getLang();
  if (!store.songs.length) return { kind: "idle", title: t("bkNothing", "Nothing to back up yet"), sub: t("bkNothingSub", "Add a song and it is saved on this device right away.") };
  if (d?.token && ["synced", "syncing", "connecting"].includes(d.status)) {
    return { kind: "ok", title: t("bkDriveOk", "Backed up to Google Drive"), sub: d.lastSynced ? t("lastSynced", "Last synced {when}", { when: relativeTime(d.lastSynced, lang) }) : t("syncing", "Syncing…") };
  }
  if (d?.signedIn) return { kind: "warn", title: t("bkDriveExpired", "Google Drive needs you to reconnect"), sub: d.error || t("reconnectText", "Your Google session expired. Reconnect to keep syncing.") };
  if (fileAt && get(FP_KEY) === fingerprint(store.snapshot())) return { kind: "ok", title: t("bkFileOk", "Your backup file is up to date"), sub: t("bkFileSaved", "Saved {when}", { when: relativeTime(fileAt, lang) }) };
  if (fileAt) return { kind: "warn", title: t("bkFileStale", "Changes since your last backup file"), sub: t("bkFileSaved", "Saved {when}", { when: relativeTime(fileAt, lang) }) };
  const kept = await navigator.storage?.persisted?.().catch(() => false);
  return {
    kind: "warn",
    title: n === 1 ? t("bkLocal1", "1 song is on this device only") : t("bkLocal", "{n} songs are on this device only", { n }),
    sub: kept ? t("bkLocalKept", "The browser won't clear them on its own, but a lost or reset device still loses them.") : t("bkLocalRisk", "A browser can clear saved songs when space runs low, and a lost device loses them. Back up to keep them safe.")
  };
}

function driveCard() {
  const d = app.drive;
  const head = `<h3>${icon("gdrive")}<span>Google Drive</span><em class="bk-tag">${esc(t("bkAuto", "Automatic"))}</em></h3>`;
  if (!d || d.status === "signed-out" || (!d.token && !d.profile.email)) {
    return `<section class="bk-card">${head}
      <p>${esc(t("accountIntro", "Keep your songs safe and the same on all your devices. Sonata only sees the one file it creates in your Drive (sonata_library.json)."))}</p>
      ${d?.error ? `<p class="error-text">${esc(d.error)}</p>` : ""}
      <button class="btn primary wide google" type="button" id="gSignIn"><svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-8z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z"/></svg>${esc(t("signInGoogle", "Continue with Google"))}</button>
    </section>`;
  }
  const p = d.profile;
  const dev = d.lastDevice?.label ? ` · ${d.lastDevice.label}` : "";
  const synced = d.lastSynced ? `${t("lastSynced", "Last synced {when}", { when: relativeTime(d.lastSynced, getLang()) })}${dev}` : t("neverSynced", "Not synced yet");
  const text = d.status === "syncing" ? t("syncing", "Syncing…") : d.status === "expired" ? t("reconnectText", "Your Google session expired. Reconnect to keep syncing.") : d.status === "offline" ? t("offline", "Offline") : d.error || synced;
  const arranger = get("sonata_arranger_name") || store.settings.arrangerName || "";
  const initials = (p.givenName || p.name || p.email || "G").charAt(0).toUpperCase();
  const statusLbl = d.status === "synced" ? t("synced", "Synced") : d.status === "syncing" || d.status === "connecting" ? t("syncing", "Syncing…") : d.status === "offline" ? t("offline", "Offline") : d.status === "expired" ? t("reconnect", "Reconnect") : t("syncIssue", "Sync issue");
  return `<section class="bk-card">${head}
    <div class="profile">${p.picture ? `<img class="bk-avatar-img" data-initials="${esc(initials)}" src="${esc(p.picture)}" alt="" width="48" height="48" referrerpolicy="no-referrer">` : `<span class="avatar-fallback">${esc(initials)}</span>`}
      <div class="profile-info"><strong>${esc(p.name || p.givenName || "Google")}</strong><span class="muted">${esc(p.email || "")}</span></div>
      <span class="bk-sync-pill ${esc(d.status)}"><span class="bk-sync-dot"></span>${esc(statusLbl)}</span>
    </div>
    <label class="field bk-arranger"><span>${esc(t("displayArranger", "Display / Default arranger name"))}</span>
      <input class="input" id="arrangerNameInput" type="text" maxlength="80" value="${esc(arranger)}" placeholder="${esc(t("displayArrangerPh", "e.g. Jethro Frane (used on new charts)"))}">
    </label>
    <p class="status-line ${esc(d.status)}">${esc(text)}</p>
    <div class="btn-row">
      ${d.status === "expired" ? `<button class="btn primary" type="button" id="gSignIn">${icon("refresh")}${esc(t("reconnect", "Reconnect"))}</button>` : `<button class="btn primary" type="button" id="gSync"${d.status === "syncing" ? " disabled" : ""}>${icon("refresh")}${esc(t("syncNow", "Sync now"))}</button>`}
      <button class="btn ghost" type="button" id="gOut">${icon("logout")}${esc(t("signOut", "Sign out"))}</button>
    </div>
    <p class="card-hint">${esc(t("autoSyncNote", "Songs, setlists, and preferences sync automatically while you're signed in."))}</p>
  </section>`;
}

/** @param {import("../core/snapshots.js").SnapshotInfo[]} snaps @param {boolean} all */
function versionsCard(snaps, all) {
  const label = { auto: t("snapAuto", "Automatic"), "before-restore": t("snapBefore", "Before a restore"), manual: t("snapManual", "Saved by you") };
  const shown = all ? snaps : snaps.slice(0, 4);
  return `<section class="bk-card">
    <h3>${icon("undo")}<span>${esc(t("bkVersions", "Earlier versions"))}</span><em class="bk-tag">${esc(t("bkOnDevice", "On this device"))}</em></h3>
    <p>${esc(t("bkVersionsText", "Sonata keeps a copy of your library when you open it after changes (the last 15). Go back if something goes wrong."))}</p>
    ${snaps.length ? `<ul class="bk-list">${shown.map((s) => `<li><span><b>${esc(when(s.at))}</b><small>${esc(t(s.songs === 1 ? "songCount1" : "songsCount", s.songs === 1 ? "1 song" : "{n} songs", { n: s.songs }))} · ${esc(t(s.setlists === 1 ? "setlistCount1" : "setlistsCount", s.setlists === 1 ? "1 setlist" : "{n} setlists", { n: s.setlists }))} · ${esc(label[s.reason] || label.auto)}</small></span><button class="btn small" type="button" data-snap="${esc(s.id)}">${esc(t("restore", "Restore"))}</button></li>`).join("")}</ul>
      ${snaps.length > shown.length ? `<button class="btn ghost small wide" type="button" id="bkMore">${esc(t("bkShowAll", "Show all {n}", { n: snaps.length }))}</button>` : ""}`
    : `<p class="card-hint">${esc(t("bkNoVersions", "No earlier versions yet. The first one is kept the next time you open Sonata with songs in it."))}</p>`}
  </section>`;
}

function aiMcpCard() {
  const p1 = "Extract chords from this link and save it to Sonata in key of G";
  const p2 = "Transpose my active chart up 2 semitones and list my setlists";
  return `<details class="bk-card dev-mcp" id="aiMcpCard">
    <summary><span>${esc(t("devMcpSummary", "Developer & MCP integration"))}</span></summary>
    <p>${esc(t("aiMcpIntro", "Connect an MCP client to extract chords from links, transpose charts, and manage setlists."))}</p>
    <label class="field ai-field"><span>${esc(t("aiEndpoint", "MCP server URL"))}</span>
      <div class="ai-url-row">
        <input class="input ai-url" id="aiMcpUrl" type="text" readonly value="${MCP_ENDPOINT}" aria-label="${esc(t("aiEndpoint", "MCP server URL"))}">
        <button class="btn small" type="button" id="copyMcpUrl">${icon("copy")}${esc(t("aiCopyUrl", "Copy"))}</button>
      </div>
    </label>
    <div class="ai-prompts">
      <button type="button" class="chip ai-prompt-chip" data-ai-prompt="${esc(p1)}">${icon("copy")}<span>“${esc(p1)}”</span></button>
      <button type="button" class="chip ai-prompt-chip" data-ai-prompt="${esc(p2)}">${icon("copy")}<span>“${esc(p2)}”</span></button>
    </div>
  </details>`;
}

/** Backup & restore sheet. @param {string} [section] */
export async function openBackup(section = "") {
  let showAll = false;
  let snaps = await listSnapshots();
  const draw = async () => {
    const st = await status();
    const fileAt = get(AT_KEY);
    return `<div class="backup">
      <div class="bk-status ${st.kind}" role="status">${icon(st.kind === "ok" && app.drive?.token ? "gdrive" : st.kind === "ok" ? "check" : st.kind === "warn" ? "info" : "gdrive")}<div><b>${esc(st.title)}</b><span>${esc(st.sub)}</span></div></div>
      ${driveCard()}
      <section class="bk-card">
        <h3>${icon("download")}<span>${esc(t("bkFile", "Backup file"))}</span><em class="bk-tag">${esc(t("bkOneTap", "One tap"))}</em></h3>
        <p>${esc(t("bkFileText", "One file with every song and setlist. Keep it anywhere you like: Files, email, a chat with yourself."))}</p>
        ${fileAt ? `<p class="card-hint">${esc(t("bkFileLast", "Last saved {when}", { when: when(fileAt) }))}</p>` : ""}
        <div class="btn-row">
          <button class="btn primary" type="button" id="exportBackup"${store.songs.length ? "" : " disabled"}>${icon("download")}${esc(t("bkSaveFile", "Save backup file"))}</button>
          <label class="btn">${icon("upload")}${esc(t("bkRestoreFile", "Restore from a file"))}<input type="file" id="importBackup" accept="application/json,.json" hidden></label>
        </div>
      </section>
      ${versionsCard(snaps, showAll)}
      ${aiMcpCard()}
    </div>`;
  };
  /** Stop redrawing once this sheet is gone (the dialog is shared with every other sheet). */
  let unsub = () => {};
  let closed = false;
  const bindAvatarFallback = () => {
    body.querySelectorAll("img.bk-avatar-img").forEach((el) => {
      const img = /** @type {HTMLImageElement} */ (el);
      img.addEventListener("error", () => {
        const span = document.createElement("span");
        span.className = "avatar-fallback";
        span.textContent = img.dataset.initials || "G";
        img.replaceWith(span);
      }, { once: true });
    });
  };
  const body = openSheet({ title: t("backupTitle", "Backup & restore"), body: await draw(), onClose: () => { closed = true; unsub(); }, focus: false });
  bindAvatarFallback();
  const scrollToAi = () => {
    if (section !== "ai" || closed) return;
    requestAnimationFrame(() => body.querySelector("#aiMcpCard")?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  scrollToAi();
  const redraw = async () => {
    if (closed) return;
    const html = await draw();
    if (closed) return;
    body.innerHTML = html;
    bindAvatarFallback();
  };
  unsub = store.on("drive-status", () => { redraw(); });
  // Drive is loaded here, so the sign-in popup can open straight from the tap.
  if (!app.drive) app.loadDrive().then(async () => { await redraw(); scrollToAi(); });

  body.addEventListener("click", async (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    const btn = /** @type {HTMLElement|null} */ (el.closest("button"));
    if (!btn) return;
    if (btn.id === "copyMcpUrl") {
      if (await copyText(MCP_ENDPOINT)) toast(t("aiCopied", "MCP URL copied"), "success", { ms: 2000 });
      return;
    }
    if (btn.dataset.aiPrompt) {
      if (await copyText(btn.dataset.aiPrompt)) toast(t("aiPromptCopied", "Prompt copied"), "success", { ms: 2000 });
      return;
    }
    const d = app.drive || (["gSignIn", "gSync", "gOut"].includes(btn.id) ? await app.loadDrive() : null);
    if (btn.id === "gSignIn" && d) { if (await d.signIn()) toast(t("syncDone", "Synced with Google Drive"), "success"); }
    if (btn.id === "gSync" && d) { if (await d.sync()) toast(t("syncDone", "Synced with Google Drive"), "success"); }
    if (btn.id === "gOut" && d) { d.signOut(); toast(t("signedOut", "Signed out of Google Drive"), "info"); }
    if (btn.id === "exportBackup") { if (await saveBackupFile()) { toast(t("bkSaved", "Backup file saved"), "success"); redraw(); } }
    if (btn.id === "bkMore") { showAll = true; redraw(); }
    if (btn.dataset.snap) {
      // The confirmation uses the same dialog, so this sheet is reopened afterwards.
      await restoreSnapshot(btn.dataset.snap);
      openBackup();
    }
  });
  body.addEventListener("change", async (e) => {
    const input = /** @type {HTMLInputElement} */ (e.target);
    if (input.id === "arrangerNameInput") {
      const v = input.value.trim().slice(0, 80);
      set("sonata_arranger_name", v);
      store.settings.arrangerName = v;
      store.changed("settings");
      toast(t("savedNow", "Saved"), "success", { ms: 1400 });
      return;
    }
    if (input.id !== "importBackup") return;
    const file = input.files?.[0];
    if (!file) return;
    let text = "";
    try { text = file.size <= 25 * 1024 * 1024 ? await file.text() : ""; } catch { /* unreadable */ }
    if (!text) { toast(t("badBackup", "That file isn't a Sonata backup."), "error"); return; }
    await restoreFromText(text);
    snaps = await listSnapshots();
    openBackup();
  });
}

/**
 * Render the Trash recovery view inside #libraryList (lazy-loaded so first-load stays lean).
 * @param {{ list: HTMLElement, q: string, query: string, ns: number, nl: number, lang: string,
 *   fold: (s: string) => string, paginate: <T>(items: T[]) => any, pagerHtml: (pg: any) => string,
 *   empty: (title: string, text: string, actions: string, ic?: string) => string }} ctx
 */
export function renderTrashList(ctx) {
  const { list, q, query, ns, nl, lang, fold, paginate, pagerHtml, empty } = ctx;
  const nt = store.trash.length;
  const trashNote = t("trashNotice", "Deleted songs and setlists stay in Trash for 30 days before permanent removal.");
  if (!nt) {
    list.innerHTML = empty(
      t("trashEmptyTitle", "Trash is empty"),
      t("trashEmptyText", trashNote),
      !ns && !nl ? `<button class="btn" type="button" data-act="all">${esc(t("showAllSongs", "Show all songs"))}</button>` : "",
      "trash"
    );
    return;
  }
  const trashCard = `<div class="trash-card">
    <div class="trash-card-copy">
      <div class="trash-card-head">${icon("trash")}<b>${esc(t("filterTrash", "Trash"))}</b><span class="filter-badge">${nt}</span></div>
      <p class="muted">${esc(trashNote)}</p>
    </div>
    <button class="btn danger-outline small" type="button" data-act="trash-empty">${icon("trash")}${esc(t("emptyTrash", "Empty trash"))}</button>
  </div>`;
  const entries = store.trash
    .slice()
    .sort((a, b) => (Date.parse(b.trashedAt) || 0) - (Date.parse(a.trashedAt) || 0))
    .filter((e) => !q || fold(e.kind === "song" ? `${e.item.title} ${e.item.artist} ${e.item.creator} ${e.item.body}` : `${e.item.title} ${e.item.description} ${(e.item.tags || []).join(" ")}`).includes(q));
  if (!entries.length) {
    list.innerHTML = trashCard + empty(t("noMatches", "No matches for \"{q}\"", { q: query }), "", `<button class="btn" type="button" data-act="clear">${esc(t("clearSearch", "Clear search"))}</button>`, "trash");
    return;
  }
  const pg = paginate(entries);
  const nowMs = Date.now();
  list.innerHTML = trashCard + pg.slice.map((/** @type {any} */ e) => {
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
  }).join("") + pagerHtml(pg);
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
