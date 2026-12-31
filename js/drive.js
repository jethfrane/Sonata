// @ts-check
// Google Drive backup. One file (sonata_library.json) that only Sonata can
// see (drive.file scope). Every sync downloads, merges, then uploads, so two
// devices never overwrite each other's edits.

import { libraryFingerprint, normalizeSettings } from "./core/store.js";

const SETTINGS_AT_KEY = "sonata_settings_updated_at";
const DEVICE_KEY = "sonata_last_device";

/** Compact human-readable device label for cross-device sync info (no private IDs). */
function currentDevice() {
  const ua = navigator.userAgent || "";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Win/.test(ua) ? "Windows" : "Device";
  const br = /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  return { label: br ? `${os} · ${br}` : os, at: new Date().toISOString() };
}

const CLIENT_ID = "158653989463-6dicjrekd70pp2mh39scp05skr6ilcl6.apps.googleusercontent.com";
const SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
const FILE_NAME = "sonata_library.json";
/** The public song bank (shared "anyone with the link can view"). */
const BANK_NAME = "sonata_songbank.json";
const TOKEN_KEY = "sonata_google_token";
const EXPIRY_KEY = "sonata_google_token_expiry";
const PROFILE_KEY = "sonata_user_profile";
const FILE_KEY = "sonata_drive_file_id";

/**
 * @typedef {"signed-out"|"connecting"|"syncing"|"synced"|"expired"|"error"|"offline"} DriveStatus
 * @typedef {{ email?: string|null, name?: string|null, givenName?: string|null, picture?: string|null }} Profile
 */

/** @type {Promise<void>|null} */
let gisLoading = null;
function loadGis() {
  if (/** @type {any} */ (window).google?.accounts?.oauth2) return Promise.resolve();
  if (!gisLoading) {
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisLoading = null; reject(new Error("Google sign-in could not load.")); };
      document.head.appendChild(s);
    });
  }
  return gisLoading;
}

export class Drive {
  /**
   * @param {import("./core/store.js").Store} store
   * @param {(status: DriveStatus) => void} onStatus
   */
  constructor(store, onStatus) {
    this.store = store;
    this.onStatus = onStatus;
    /** @type {DriveStatus} */ this.status = "signed-out";
    /** @type {string|null} */ this.token = null;
    /** @type {Profile} */ this.profile = {};
    /** @type {string|null} */ this.fileId = null;
    /** @type {string|null} */ this.error = null;
    this.busy = false;
    this.queued = false;
    /** @type {ReturnType<typeof setTimeout>|undefined} */ this.timer = undefined;
    this.lastSync = 0;
    /** Failed syncs in a row; sets the wait before the next try. */
    this.failures = 0;
    /** @type {ReturnType<typeof setTimeout>|undefined} */ this.retryTimer = undefined;
    /** @type {Promise<boolean>|null} */ this.refreshPromise = null;
    this.lastSilentFailAt = 0;
  }

  /** Read token & expiry from sessionStorage or localStorage so reloads/updates don't drop sessions. */
  readToken() {
    try {
      const sTok = sessionStorage.getItem(TOKEN_KEY);
      const sExp = Number(sessionStorage.getItem(EXPIRY_KEY) || 0);
      if (sTok) {
        if (sExp > 0 && Date.now() >= sExp) { this.clearToken(); return { token: null, exp: 0 }; }
        return { token: sTok, exp: sExp };
      }
      const lTok = localStorage.getItem(TOKEN_KEY);
      const lExp = Number(localStorage.getItem(EXPIRY_KEY) || 0);
      if (lTok) {
        if (lExp > 0 && Date.now() >= lExp) { this.clearToken(); return { token: null, exp: 0 }; }
        sessionStorage.setItem(TOKEN_KEY, lTok);
        if (lExp) sessionStorage.setItem(EXPIRY_KEY, String(lExp));
        return { token: lTok, exp: lExp };
      }
    } catch { /* storage blocked */ }
    return { token: null, exp: 0 };
  }

  /** @param {string} token @param {number|string} [expiresInSec] */
  writeToken(token, expiresInSec = 3599) {
    this.token = token;
    const exp = String(Date.now() + (Number(expiresInSec) || 3599) * 1000);
    for (const st of [sessionStorage, localStorage]) {
      try { st.setItem(TOKEN_KEY, token); st.setItem(EXPIRY_KEY, exp); } catch { /* ignore */ }
    }
  }

  clearToken() {
    this.token = null;
    for (const st of [sessionStorage, localStorage]) {
      try { st.removeItem(TOKEN_KEY); st.removeItem(EXPIRY_KEY); } catch { /* ignore */ }
    }
  }

  /** After a failed sync (Drive busy, rate limit, flaky network), try again: 20s, 40s, 80s… up to 10 min. */
  retryLater() {
    clearTimeout(this.retryTimer);
    this.failures++;
    const wait = Math.min(10 * 60_000, 20_000 * 2 ** (this.failures - 1));
    this.retryTimer = setTimeout(() => { if (this.token && this.status === "error") this.sync(); }, wait);
    return wait;
  }

  /** Silently renew the Google access token in the background (no popup) when signed in before. @returns {Promise<boolean>} */
  async silentRefresh() {
    if (!this.profile?.email || !navigator.onLine) return false;
    if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return false;
    if (Date.now() - this.lastSilentFailAt < 5 * 60_000) return false;
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = (async () => {
      try { await loadGis(); } catch { this.lastSilentFailAt = Date.now(); return false; }
      const g = /** @type {any} */ (window).google;
      if (!g?.accounts?.oauth2) { this.lastSilentFailAt = Date.now(); return false; }
      return await new Promise((resolve) => {
        let settled = false;
        const finish = (/** @type {boolean} */ ok) => {
          if (settled) return;
          settled = true;
          clearTimeout(guard);
          if (!ok) this.lastSilentFailAt = Date.now();
          else this.lastSilentFailAt = 0;
          resolve(ok);
        };
        const guard = setTimeout(() => finish(false), 6000);
        try {
          const client = g.accounts.oauth2.initTokenClient({
            client_id: CLIENT_ID,
            scope: SCOPES,
            prompt: "none",
            hint: this.profile.email || undefined,
            callback: (/** @type {any} */ resp) => {
              if (!resp || resp.error || !resp.access_token) { finish(false); return; }
              this.writeToken(resp.access_token, resp.expires_in);
              this.set("synced");
              finish(true);
            },
            error_callback: () => finish(false)
          });
          client.requestAccessToken({ prompt: "none" });
        } catch {
          finish(false);
        }
      });
    })().finally(() => { this.refreshPromise = null; });
    return this.refreshPromise;
  }

  init() {
    try {
      this.profile = JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}") || {};
      this.fileId = localStorage.getItem(FILE_KEY);
      const { token, exp } = this.readToken();
      if (token && exp > Date.now() + 30_000) {
        this.token = token;
        this.set("synced");
        this.sync();
      } else if (token || this.profile.email) {
        this.clearToken();
        this.silentRefresh().then((ok) => {
          if (ok) this.sync();
          else this.set(navigator.onLine ? "expired" : "offline");
        });
      }
    } catch { /* storage blocked */ }
    this.store.on("library-change", () => this.schedule());
    this.store.on("change", (/** @type {string} */ kind) => {
      if (kind !== "settings" || this.applyingRemoteSettings) return;
      try { localStorage.setItem(SETTINGS_AT_KEY, new Date().toISOString()); } catch { /* ignore */ }
      this.schedule();
    });
    document.addEventListener("visibilitychange", async () => {
      if (document.visibilityState !== "visible") return;
      if (!this.token && this.profile.email && this.status === "expired") {
        if (await this.silentRefresh()) this.sync();
        return;
      }
      if (this.token) {
        if (!this.tokenValid(5 * 60_000) && this.profile.email) await this.silentRefresh();
        if (Date.now() - this.lastSync > 30_000) this.sync();
      }
    });
    window.addEventListener("online", async () => {
      if (!this.token && this.profile.email) await this.silentRefresh();
      if (this.token) this.sync();
    });
    window.addEventListener("offline", () => { if (this.token && this.status !== "expired") this.set("offline"); });
    // Gentle background sync while active so edits/settings from other devices stay fresh.
    setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine && this.token && !this.busy && Date.now() - this.lastSync > 180_000) this.sync();
    }, 60_000);
  }

  get signedIn() { return Boolean(this.token || this.profile.email); }

  get lastSynced() { try { return localStorage.getItem("sonata:v12:last_synced"); } catch { return null; } }

  /** @returns {{ label: string, at?: string }|null} */
  get lastDevice() { try { return JSON.parse(localStorage.getItem(DEVICE_KEY) || "null"); } catch { return null; } }

  /** @param {DriveStatus} s @param {string|null} [error] */
  set(s, error = null) {
    this.status = s;
    this.error = error;
    this.onStatus(s);
  }

  /** Sign in with a Google popup (must be called from a tap/click). */
  async signIn() {
    if (location.protocol !== "https:" && location.hostname !== "localhost") {
      this.set("error", "Drive backup works on the published site (https://sonata.jethrofrane.xyz).");
      return false;
    }
    this.set("connecting");
    try { await loadGis(); } catch (e) { this.set("error", /** @type {Error} */ (e).message); return false; }
    const g = /** @type {any} */ (window).google;
    return new Promise((resolve) => {
      const client = g.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPES,
        prompt: this.profile.email ? "" : "consent",
        hint: this.profile.email || undefined,
        callback: async (/** @type {any} */ resp) => {
          if (!resp || resp.error) {
            this.set(this.profile.email ? "expired" : "signed-out", resp?.error === "access_denied" ? null : "Google sign-in did not finish. Please try again.");
            resolve(false);
            return;
          }
          this.writeToken(resp.access_token, resp.expires_in);
          this.lastSilentFailAt = 0;
          await this.fetchProfile();
          resolve(await this.sync());
        },
        error_callback: (/** @type {any} */ err) => {
          // Popup closed or blocked.
          this.set(this.profile.email ? "expired" : "signed-out", err?.type === "popup_failed_to_open" ? "Your browser blocked the Google window. Allow pop-ups for this site and try again." : null);
          resolve(false);
        }
      });
      client.requestAccessToken();
    });
  }

  async fetchProfile() {
    if (!this.token) return;
    try {
      const r = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: `Bearer ${this.token}` } });
      if (!r.ok) return;
      const d = await r.json();
      this.profile = { email: d.email || null, name: d.name || null, givenName: d.given_name || null, picture: d.picture || null };
      localStorage.setItem(PROFILE_KEY, JSON.stringify(this.profile));
    } catch { /* profile is optional */ }
  }

  signOut() {
    const g = /** @type {any} */ (window).google;
    if (this.token && g?.accounts?.oauth2) { try { g.accounts.oauth2.revoke(this.token, () => {}); } catch { /* ignore */ } }
    this.clearToken();
    this.profile = {};
    this.fileId = null;
    this.lastSilentFailAt = 0;
    clearTimeout(this.retryTimer);
    this.failures = 0;
    for (const k of [PROFILE_KEY, FILE_KEY, "sonata_reconnect_toast_at"]) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
    this.set("signed-out");
  }

  /** Debounced auto-sync after edits or settings changes. */
  schedule() {
    if (!this.token && !this.profile.email) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 2500);
  }

  /** @param {number} [bufferMs] */
  tokenValid(bufferMs = 15_000) {
    try {
      const exp = Number(sessionStorage.getItem(EXPIRY_KEY) || localStorage.getItem(EXPIRY_KEY) || 0);
      return Boolean(this.token) && (!exp || exp > Date.now() + bufferMs);
    } catch { return Boolean(this.token); }
  }

  /** @param {string} url @param {RequestInit & { _retried?: boolean }} [init] */
  async api(url, init = {}) {
    const { _retried, ...reqInit } = init;
    const r = await fetch(url, { ...reqInit, headers: { ...(reqInit.headers || {}), Authorization: `Bearer ${this.token}` } });
    if (r.status === 401) {
      this.clearToken();
      if (!_retried && this.profile?.email && await this.silentRefresh()) {
        return this.api(url, { ...reqInit, _retried: true });
      }
      throw Object.assign(new Error("expired"), { expired: true });
    }
    if (!r.ok) throw new Error(`Drive ${r.status}`);
    return r;
  }

  /** The library file. With several (two devices created one at once) the oldest wins, so every device agrees. */
  async findFile() {
    if (this.fileId) {
      try {
        const r = await this.api(`https://www.googleapis.com/drive/v3/files/${this.fileId}?fields=id,trashed`);
        const d = await r.json();
        if (d.id && !d.trashed) return d.id;
      } catch (e) { if (/** @type {any} */ (e).expired) throw e; }
    }
    const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false`);
    const r = await this.api(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime&fields=files(id)&spaces=drive`);
    const d = await r.json();
    return d.files?.[0]?.id || null;
  }

  /** Fingerprint of the file's content on Drive, to notice a write by another device. @param {string} id */
  async remoteVersion(id) {
    const r = await this.api(`https://www.googleapis.com/drive/v3/files/${id}?fields=md5Checksum,modifiedTime`);
    const d = await r.json();
    return `${d.md5Checksum || ""}|${d.modifiedTime || ""}`;
  }

  /** @param {string|null} id @param {string} body @param {string} [name] @returns {Promise<string>} the file id */
  async upload(id, body, name = FILE_NAME) {
    const boundary = "sonata" + Math.random().toString(36).slice(2);
    const meta = JSON.stringify(id ? {} : { name, mimeType: "application/json" });
    const multipart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
    const url = id
      ? `https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=multipart&fields=id`
      : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id";
    const up = await this.api(url, { method: id ? "PATCH" : "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body: multipart });
    return (await up.json()).id || id || "";
  }

  /**
   * Publish the song bank: write sonata_songbank.json and let anyone with the link read it.
   * Only this one file is shared; the library file stays private.
   * @param {object} file the public JSON @param {string} [fileId] existing file to update
   * @param {string} [name] file name (live setlists use their own)
   * @returns {Promise<{ ok: true, id: string } | { ok: false, reason: "signin"|"offline"|"error" }>}
   */
  async publishBank(file, fileId = "", name = BANK_NAME) {
    if (!this.token || !this.tokenValid()) {
      if (!(await this.silentRefresh())) return { ok: false, reason: "signin" };
    }
    if (!navigator.onLine) return { ok: false, reason: "offline" };
    try {
      let id = fileId;
      if (id) {
        try { const r = await this.api(`https://www.googleapis.com/drive/v3/files/${id}?fields=id,trashed`); const d = await r.json(); if (!d.id || d.trashed) id = ""; } catch (e) { if (/** @type {any} */ (e).expired) throw e; id = ""; }
      }
      id = await this.upload(id || null, JSON.stringify(file), name);
      await this.api(`https://www.googleapis.com/drive/v3/files/${id}/permissions?fields=id`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "reader", type: "anyone", allowFileDiscovery: false })
      });
      return { ok: true, id };
    } catch (e) {
      if (/** @type {any} */ (e).expired) { this.set("expired"); return { ok: false, reason: "signin" }; }
      return { ok: false, reason: navigator.onLine ? "error" : "offline" };
    }
  }

  /** Stop sharing the song bank (the file stays in Drive, private again). @param {string} fileId */
  async unpublishBank(fileId) {
    if (!this.token || !fileId) return false;
    try { await this.api(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions/anyoneWithLink`, { method: "DELETE" }); return true; }
    catch { return false; }
  }

  /** The bank file made on another device, if any (to restore the profile here). */
  async findBank() {
    if (!this.token) return null;
    try {
      const q = encodeURIComponent(`name='${BANK_NAME}' and trashed=false`);
      const r = await this.api(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime&fields=files(id)&spaces=drive`);
      const id = (await r.json()).files?.[0]?.id;
      if (!id) return null;
      const body = await (await this.api(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`)).json();
      return { id, body };
    } catch { return null; }
  }

  /** Remember the sync; a full or blocked storage must not turn a good sync into an error. */
  markSynced() {
    this.lastSync = Date.now();
    try {
      if (this.fileId) localStorage.setItem(FILE_KEY, this.fileId);
      localStorage.setItem("sonata:v12:last_synced", new Date().toISOString());
    } catch { /* storage blocked or full */ }
  }

  /** Download, merge, upload. Returns true on success. */
  async sync() {
    if (!this.token || !this.tokenValid()) {
      if (!(await this.silentRefresh())) {
        if (this.token || this.profile?.email) {
          this.clearToken();
          this.set("expired");
        }
        return false;
      }
    }
    if (!navigator.onLine) { this.set("offline"); return false; }
    if (this.busy) { this.queued = true; return false; }
    this.busy = true;
    this.set("syncing");
    try {
      let id = await this.findFile();
      // Download, merge, upload. If another device wrote in between, merge again (up to 3 rounds).
      for (let round = 0; round < 3; round++) {
        /** @type {any} */
        let remote = null;
        let version = "";
        if (id) {
          version = await this.remoteVersion(id);
          const r = await this.api(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`);
          remote = await r.json().catch(() => null);
          if (remote && typeof remote === "object") {
            this.store.mergeIn(remote);
            if (remote.lastDevice?.label) {
              try { localStorage.setItem(DEVICE_KEY, JSON.stringify(remote.lastDevice)); } catch { /* ignore */ }
            }
            const remAt = Date.parse(remote.settingsUpdatedAt || "") || 0;
            const locAt = Date.parse((() => { try { return localStorage.getItem(SETTINGS_AT_KEY) || ""; } catch { return ""; } })()) || 0;
            if (remote.settings && typeof remote.settings === "object" && remAt > locAt) {
              this.applyingRemoteSettings = true;
              this.store.settings = normalizeSettings(remote.settings);
              if (this.store.settings.arrangerName) {
                try { localStorage.setItem("sonata_arranger_name", this.store.settings.arrangerName); } catch { /* ignore */ }
              }
              this.store.persist();
              try { localStorage.setItem(SETTINGS_AT_KEY, remote.settingsUpdatedAt); } catch { /* ignore */ }
              this.store.emit("change", "settings");
              this.applyingRemoteSettings = false;
            }
          } else remote = null;
        }
        const snap = this.store.snapshot();
        const locSettingsAt = (() => { try { return localStorage.getItem(SETTINGS_AT_KEY) || ""; } catch { return ""; } })();
        const sameLib = Boolean(id && remote && libraryFingerprint(remote) === libraryFingerprint(snap));
        const sameSettings = Boolean(remote && remote.settings && JSON.stringify(normalizeSettings(remote.settings)) === JSON.stringify(normalizeSettings(this.store.settings)));
        if (sameLib && sameSettings) break; // Drive already holds this library & settings
        if (id && round < 2 && await this.remoteVersion(id) !== version) continue; // changed while merging
        const dev = currentDevice();
        try { localStorage.setItem(DEVICE_KEY, JSON.stringify(dev)); } catch { /* ignore */ }
        const payload = { ...snap, settings: this.store.settings, settingsUpdatedAt: locSettingsAt || new Date().toISOString(), lastDevice: dev };
        id = await this.upload(id, JSON.stringify(payload));
        // A second device may have created its own file at the same moment: keep only the oldest.
        const canon = await this.findFile();
        if (canon && canon !== id) {
          // Fold our copy into the oldest file on the next round, then remove ours.
          const extra = id;
          id = canon;
          await this.api(`https://www.googleapis.com/drive/v3/files/${extra}`, { method: "DELETE" }).catch(() => {});
          continue;
        }
        break;
      }
      this.fileId = id;
      this.markSynced();
      this.failures = 0;
      clearTimeout(this.retryTimer);
      this.set("synced");
      return true;
    } catch (e) {
      if (/** @type {any} */ (e).expired) this.set("expired");
      else if (!navigator.onLine) this.set("offline");
      else {
        this.set("error", "Sync didn't finish. Your songs are safe on this device; Sonata will try again.");
        this.retryLater();
      }
      return false;
    } finally {
      this.busy = false;
      if (this.queued) { this.queued = false; this.schedule(); }
    }
  }
}
