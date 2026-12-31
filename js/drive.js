// @ts-check
// Lazy browser/GIS adapter implementing DriveTransport over core/drive-sync.js.
// One private library file (sonata_library.json) under drive.file scope.

import { DriveSync, BANK_NAME } from "./core/drive-sync.js";
import { parseBankFile, normalizeProfile } from "./core/bank.js";

/** Compact human-readable device label for cross-device sync info (no private IDs). */
function currentDevice() {
  const ua = navigator.userAgent || "";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Win/.test(ua) ? "Windows" : "Device";
  const br = /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  return { label: br ? `${os} · ${br}` : os, at: new Date().toISOString() };
}

const CLIENT_ID = "158653989463-6dicjrekd70pp2mh39scp05skr6ilcl6.apps.googleusercontent.com";
const SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
const TOKEN_KEY = "sonata_google_token";
const EXPIRY_KEY = "sonata_google_token_expiry";
const PROFILE_KEY = "sonata_user_profile";
const FILE_KEY = "sonata_drive_file_id";

/**
 * @typedef {import("./core/drive-sync.js").DriveStatus} DriveStatus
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
    /** @type {string|null} */ this.token = null;
    /** @type {Profile} */ this.profile = {};
    /** @type {ReturnType<typeof setTimeout>|undefined} */ this.timer = undefined;
    /** @type {Promise<boolean>|null} */ this.refreshPromise = null;
    this.lastSilentFailAt = 0;

    /** @type {import("./core/drive-sync.js").DriveTransport} */
    const transport = {
      findFiles: async (name) => {
        const q = encodeURIComponent(`name='${name}' and trashed=false`);
        const r = await this.rawApi(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime&fields=files(id,md5Checksum,modifiedTime)&spaces=drive`);
        const d = await r.json();
        return Array.isArray(d.files) ? d.files : [];
      },
      getFileMeta: async (id) => {
        const r = await this.rawApi(`https://www.googleapis.com/drive/v3/files/${id}?fields=id,trashed`);
        return r.json();
      },
      getFileVersion: async (id) => {
        const r = await this.rawApi(`https://www.googleapis.com/drive/v3/files/${id}?fields=md5Checksum,modifiedTime`);
        return r.json();
      },
      readFile: async (id) => {
        const r = await this.rawApi(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`);
        return r.json();
      },
      uploadMultipart: async (id, body, filename) => {
        const boundary = "sonata" + Math.random().toString(36).slice(2);
        const meta = JSON.stringify(id ? {} : { name: filename, mimeType: "application/json" });
        const multipart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
        const url = id
          ? `https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=multipart&fields=id`
          : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id";
        const up = await this.rawApi(url, {
          method: id ? "PATCH" : "POST",
          headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
          body: multipart
        });
        return (await up.json()).id || id || "";
      },
      deleteFile: async (id) => {
        await this.rawApi(`https://www.googleapis.com/drive/v3/files/${id}`, { method: "DELETE" });
      },
      setPublicRead: async (id) => {
        await this.rawApi(`https://www.googleapis.com/drive/v3/files/${id}/permissions?fields=id`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "reader", type: "anyone", allowFileDiscovery: false })
        });
      },
      revokePublicRead: async (id) => {
        await this.rawApi(`https://www.googleapis.com/drive/v3/files/${id}/permissions/anyoneWithLink`, { method: "DELETE" });
      },
      getAuth: () => ({ token: this.token, email: this.profile?.email || null, valid: this.tokenValid() }),
      refreshAuth: () => this.silentRefresh(),
      clearAuth: () => this.clearToken(),
      storage: window.localStorage,
      isOnline: () => navigator.onLine,
      now: () => Date.now(),
      deviceInfo: currentDevice,
      onStatus: (s) => this.onStatus(s),
      parseBankFile,
      normalizeBankProfile: normalizeProfile
    };

    this.engine = new DriveSync(store, transport);
  }

  get status() { return this.engine.status; }
  set status(v) { this.engine.status = v; }
  get fileId() { return this.engine.fileId; }
  set fileId(v) { this.engine.fileId = v; }
  get error() { return this.engine.error; }
  set error(v) { this.engine.error = v; }
  get busy() { return this.engine.busy; }
  get lastSync() { return this.engine.lastSync; }
  get failures() { return this.engine.failures; }
  get retryTimer() { return this.engine.retryHandle; }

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

  /** @param {number} [bufferMs] */
  tokenValid(bufferMs = 15_000) {
    try {
      const exp = Number(sessionStorage.getItem(EXPIRY_KEY) || localStorage.getItem(EXPIRY_KEY) || 0);
      return Boolean(this.token) && (!exp || exp > Date.now() + bufferMs);
    } catch { return Boolean(this.token); }
  }

  /** Raw authenticated Drive fetch; throws `{ status: 401 }` on unauthorized so DriveSync handles refresh-retry. @param {string} url @param {RequestInit} [init] */
  async rawApi(url, init = {}) {
    const r = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${this.token}` } });
    if (r.status === 401) throw Object.assign(new Error("Unauthorized"), { status: 401, expired: true });
    if (!r.ok) throw new Error(`Drive ${r.status}`);
    return r;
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
      if (kind !== "settings") return;
      if (this.engine.noteLocalSettingsChange()) this.schedule();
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
    setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine && this.token && !this.busy && Date.now() - this.lastSync > 180_000) this.sync();
    }, 60_000);
  }

  get signedIn() { return Boolean(this.token || this.profile.email); }
  get lastSynced() { return this.engine.lastSynced; }
  get lastDevice() { return this.engine.lastDevice; }

  /** @param {DriveStatus} s @param {string|null} [error] */
  set(s, error = null) { this.engine.set(s, error); }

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
    this.lastSilentFailAt = 0;
    for (const k of [PROFILE_KEY, FILE_KEY, "sonata_reconnect_toast_at"]) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
    this.engine.reset();
  }

  /** Debounced auto-sync after edits or settings changes. */
  schedule() {
    if (!this.token && !this.profile.email) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 2500);
  }

  retryLater() { return this.engine.retryLater(); }

  async sync() {
    const ok = await this.engine.sync();
    if (this.engine.queued) { this.engine.queued = false; this.schedule(); }
    return ok;
  }

  /** @param {object} file @param {string} [fileId] @param {string} [name] */
  publishPublic(file, fileId = "", name = BANK_NAME) { return this.engine.publishPublic(file, fileId, name); }
  /** @param {string} fileId */
  unpublishPublic(fileId) { return this.engine.unpublishPublic(fileId); }
  /** @param {object} file @param {string} [fileId] @param {string} [name] */
  publishBank(file, fileId = "", name = BANK_NAME) { return this.publishPublic(file, fileId, name); }
  /** @param {string} fileId */
  unpublishBank(fileId) { return this.unpublishPublic(fileId); }
  findBank() { return this.engine.findBank(); }
  restoreBankIfMissing() { return this.engine.restoreBankIfMissing(); }
}
