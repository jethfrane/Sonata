// @ts-check
// Pure Drive sync engine behind an injectable DriveTransport seam (zero DOM, zero fetch).
// Handles 3-round optimistic merge, duplicate-file dedup, normalized settings sync,
// 401 silent-refresh retry, exponential backoff, public file publishing, and bank profile recovery.

import { libraryFingerprint, normalizeSettings } from "./store.js";

export const FILE_NAME = "sonata_library.json";
export const BANK_NAME = "sonata_songbank.json";

export const DRIVE_KEYS = {
  fileId: "sonata_drive_file_id",
  lastSynced: "sonata:v12:last_synced",
  settingsAt: "sonata_settings_updated_at",
  device: "sonata_last_device"
};

/**
 * @typedef {"signed-out"|"connecting"|"syncing"|"synced"|"expired"|"error"|"offline"} DriveStatus
 * @typedef {{ token: string|null, email?: string|null, valid?: boolean }} DriveAuth
 * @typedef {{ id: string, trashed?: boolean, md5Checksum?: string, modifiedTime?: string, version?: string }} DriveFileMeta
 * @typedef {{
 *   findFiles: (name: string) => Promise<DriveFileMeta[]>,
 *   getFileMeta?: (id: string) => Promise<DriveFileMeta|null>,
 *   getFileVersion?: (id: string) => Promise<DriveFileMeta|null>,
 *   readFile: (id: string) => Promise<any>,
 *   uploadMultipart: (id: string|null, body: string, filename: string) => Promise<string>,
 *   deleteFile: (id: string) => Promise<void>,
 *   setPublicRead: (id: string) => Promise<void>,
 *   revokePublicRead: (id: string) => Promise<void>,
 *   getAuth: () => DriveAuth,
 *   refreshAuth: () => Promise<boolean>,
 *   clearAuth?: () => void,
 *   storage: Pick<Storage, "getItem"|"setItem"|"removeItem">,
 *   isOnline: () => boolean,
 *   now?: () => number,
 *   deviceInfo?: () => { label: string, at: string },
 *   scheduleRetry?: (fn: () => void, delayMs: number) => any,
 *   cancelRetry?: (handle: any) => void,
 *   onStatus?: (status: DriveStatus, error: string|null) => void,
 *   parseBankFile?: (body: any) => any,
 *   normalizeBankProfile?: (profile: any) => any
 * }} DriveTransport
 */

/** @param {any} e */
const isAuthError = (e) => Boolean(e && (e.status === 401 || e.expired === true));
const expiredErr = () => Object.assign(new Error("expired"), { expired: true, status: 401 });

/** @param {DriveFileMeta|null|undefined} m */
const versionTag = (m) => (m ? `${m.version ?? ""}|${m.md5Checksum || ""}|${m.modifiedTime || ""}` : "");

export class DriveSync {
  /**
   * @param {import("./store.js").Store} store
   * @param {DriveTransport} transport
   */
  constructor(store, transport) {
    this.store = store;
    this.transport = transport;
    /** @type {DriveStatus} */ this.status = "signed-out";
    /** @type {string|null} */ this.fileId = null;
    /** @type {string|null} */ this.error = null;
    this.busy = false;
    this.queued = false;
    this.lastSync = 0;
    this.failures = 0;
    /** @type {any} */ this.retryHandle = undefined;
    this.applyingRemoteSettings = false;
    this.bankChecked = false;
    try {
      this.fileId = transport.storage.getItem(DRIVE_KEYS.fileId);
    } catch { /* storage blocked */ }
  }

  now() {
    return typeof this.transport.now === "function" ? this.transport.now() : Date.now();
  }

  /** @param {string} key */
  getStored(key) {
    try { return this.transport.storage.getItem(key) || ""; } catch { return ""; }
  }

  /** @param {string} key @param {string} val */
  setStored(key, val) {
    try { this.transport.storage.setItem(key, val); } catch { /* storage blocked or full */ }
  }

  get lastSynced() {
    try { return this.transport.storage.getItem(DRIVE_KEYS.lastSynced); } catch { return null; }
  }

  /** @returns {{ label: string, at?: string }|null} */
  get lastDevice() {
    try { return JSON.parse(this.transport.storage.getItem(DRIVE_KEYS.device) || "null"); } catch { return null; }
  }

  /** @param {DriveStatus} s @param {string|null} [error] */
  set(s, error = null) {
    this.status = s;
    this.error = error;
    this.transport.onStatus?.(s, error);
  }

  /** Record local settings mutation timestamp (ignored while applying remote settings). */
  noteLocalSettingsChange() {
    if (this.applyingRemoteSettings) return false;
    this.setStored(DRIVE_KEYS.settingsAt, new Date(this.now()).toISOString());
    return true;
  }

  cancelBackoff() {
    if (this.retryHandle !== undefined) {
      (this.transport.cancelRetry || clearTimeout)(this.retryHandle);
      this.retryHandle = undefined;
    }
  }

  reset() {
    this.cancelBackoff();
    this.failures = 0;
    this.fileId = null;
    this.bankChecked = false;
    this.busy = false;
    this.queued = false;
    this.set("signed-out");
  }

  /** Exponential backoff: 20s, 40s, 80s… up to 10 min. */
  retryLater() {
    this.cancelBackoff();
    this.failures++;
    const wait = Math.min(10 * 60_000, 20_000 * 2 ** (this.failures - 1));
    const sched = this.transport.scheduleRetry || setTimeout;
    this.retryHandle = sched(() => {
      if (this.transport.getAuth()?.token && this.status === "error") this.sync();
    }, wait);
    return wait;
  }

  /**
   * Run a transport operation with single 401 silent-refresh retry.
   * @template T @param {() => Promise<T>} op @returns {Promise<T>}
   */
  async withAuthRetry(op) {
    try {
      return await op();
    } catch (e) {
      if (!isAuthError(e)) throw e;
      this.transport.clearAuth?.();
      if (await this.transport.refreshAuth()) {
        try {
          return await op();
        } catch (e2) {
          if (isAuthError(e2)) {
            this.transport.clearAuth?.();
            throw expiredErr();
          }
          throw e2;
        }
      }
      throw expiredErr();
    }
  }

  /** Ensure we have a valid access token, attempting silent refresh when missing/expired. */
  async ensureAuth() {
    const auth = this.transport.getAuth();
    if (auth?.token && auth.valid !== false) return true;
    if (await this.transport.refreshAuth()) {
      const refreshed = this.transport.getAuth();
      if (refreshed?.token && refreshed.valid !== false) return true;
    }
    return false;
  }

  /** List non-trashed files matching `name`, oldest first. @param {string} name */
  async listActiveFiles(name) {
    const raw = await this.withAuthRetry(() => this.transport.findFiles(name));
    return (Array.isArray(raw) ? raw : []).filter((f) => Boolean(f && f.id && !f.trashed));
  }

  /** Find the canonical (oldest) library file and fold/remove any pre-existing duplicates. */
  async findCanonicalFile() {
    if (this.fileId && this.transport.getFileMeta) {
      try {
        const meta = await this.withAuthRetry(() => /** @type {NonNullable<DriveTransport["getFileMeta"]>} */ (this.transport.getFileMeta)(/** @type {string} */ (this.fileId)));
        if (meta && meta.id && !meta.trashed) return meta.id;
      } catch (e) {
        if (isAuthError(e)) throw e;
      }
    }
    const files = await this.listActiveFiles(FILE_NAME);
    if (!files.length) return null;
    const canon = files[0].id;
    if (files.length > 1) {
      await this.dedupExtras(files.slice(1));
    }
    return canon;
  }

  /** Merge data from duplicate library files before deleting them so no edits are lost. @param {DriveFileMeta[]} extras */
  async dedupExtras(extras) {
    let merged = false;
    for (const dup of extras) {
      const body = await this.withAuthRetry(() => this.transport.readFile(dup.id)).catch((e) => {
        if (isAuthError(e)) throw e;
        return null;
      });
      if (body && typeof body === "object") {
        this.store.mergeIn(body);
        merged = true;
      }
      await this.withAuthRetry(() => this.transport.deleteFile(dup.id)).catch((e) => {
        if (isAuthError(e)) throw e;
      });
    }
    return merged;
  }

  /** Fingerprint of a remote file's revision to detect concurrent writes between read and upload. @param {string} id */
  async remoteVersion(id) {
    const fn = this.transport.getFileVersion || this.transport.getFileMeta;
    if (fn) {
      const meta = await this.withAuthRetry(() => fn(id));
      return versionTag(meta);
    }
    const files = await this.listActiveFiles(FILE_NAME);
    return versionTag(files.find((f) => f.id === id));
  }

  markSynced() {
    this.lastSync = this.now();
    if (this.fileId) this.setStored(DRIVE_KEYS.fileId, this.fileId);
    this.setStored(DRIVE_KEYS.lastSynced, new Date(this.lastSync).toISOString());
  }

  /**
   * Download, merge, and upload the private library file with up to 3 optimistic rounds
   * and automatic duplicate-file deduplication.
   * @returns {Promise<boolean>}
   */
  async sync() {
    if (!(await this.ensureAuth())) {
      const auth = this.transport.getAuth();
      if (auth?.token || auth?.email) {
        this.transport.clearAuth?.();
        this.set("expired");
      }
      return false;
    }
    if (!this.transport.isOnline()) {
      this.set("offline");
      return false;
    }
    if (this.busy) {
      this.queued = true;
      return false;
    }
    this.busy = true;
    this.set("syncing");
    try {
      let id = await this.findCanonicalFile();
      for (let round = 0; round < 3; round++) {
        /** @type {any} */
        let remote = null;
        let version = "";
        if (id) {
          version = await this.remoteVersion(id);
          remote = await this.withAuthRetry(() => this.transport.readFile(/** @type {string} */ (id))).catch((e) => {
            if (isAuthError(e)) throw e;
            return null;
          });
          if (remote && typeof remote === "object") {
            this.store.mergeIn(remote);
            if (remote.lastDevice?.label) {
              this.setStored(DRIVE_KEYS.device, JSON.stringify(remote.lastDevice));
            }
            const remAt = Date.parse(remote.settingsUpdatedAt || "") || 0;
            const locAt = Date.parse(this.getStored(DRIVE_KEYS.settingsAt)) || 0;
            if (remote.settings && typeof remote.settings === "object" && remAt > locAt) {
              this.applyingRemoteSettings = true;
              try {
                this.store.settings = normalizeSettings(remote.settings);
                this.store.persist();
                this.setStored(DRIVE_KEYS.settingsAt, remote.settingsUpdatedAt);
                this.store.emit("change", "settings");
              } finally {
                this.applyingRemoteSettings = false;
              }
            }
          } else {
            remote = null;
          }
        }

        const snap = this.store.snapshot();
        const locSettingsAt = this.getStored(DRIVE_KEYS.settingsAt);
        const sameLib = Boolean(id && remote && libraryFingerprint(remote) === libraryFingerprint(snap));
        const sameSettings = Boolean(
          remote && remote.settings &&
          JSON.stringify(normalizeSettings(remote.settings)) === JSON.stringify(normalizeSettings(this.store.settings))
        );
        if (sameLib && sameSettings) break;
        if (id && round < 2 && (await this.remoteVersion(id)) !== version) continue;

        const dev = this.transport.deviceInfo
          ? this.transport.deviceInfo()
          : { label: "Device", at: new Date(this.now()).toISOString() };
        this.setStored(DRIVE_KEYS.device, JSON.stringify(dev));
        const payload = {
          ...snap,
          settings: this.store.settings,
          settingsUpdatedAt: locSettingsAt || new Date(this.now()).toISOString(),
          lastDevice: dev
        };
        id = await this.withAuthRetry(() => this.transport.uploadMultipart(id, JSON.stringify(payload), FILE_NAME));

        // Duplicate-file dedup: if two devices created a file concurrently, keep the oldest and remove ours.
        const files = await this.listActiveFiles(FILE_NAME);
        const canon = files[0]?.id || null;
        if (canon && canon !== id) {
          const extra = id;
          id = canon;
          await this.withAuthRetry(() => this.transport.deleteFile(extra)).catch((e) => {
            if (isAuthError(e)) throw e;
          });
          continue;
        }
        if (files.length > 1) {
          const mergedExtras = await this.dedupExtras(files.slice(1));
          if (mergedExtras && round < 2) continue;
        }
        break;
      }

      this.fileId = id;
      this.markSynced();
      this.failures = 0;
      this.cancelBackoff();
      this.set("synced");
      return true;
    } catch (e) {
      if (isAuthError(e)) {
        this.set("expired");
      } else if (!this.transport.isOnline()) {
        this.set("offline");
      } else {
        this.set("error", "Sync didn't finish. Your songs are safe on this device; Sonata will try again.");
        this.retryLater();
      }
      return false;
    } finally {
      this.busy = false;
    }
  }

  /**
   * Publish a public JSON file (Song Bank or live setlist) with anyone-with-link read access.
   * @param {object} payload
   * @param {string} [fileId]
   * @param {string} [filename]
   * @returns {Promise<{ ok: true, id: string } | { ok: false, reason: "signin"|"offline"|"error" }>}
   */
  async publishPublic(payload, fileId = "", filename = BANK_NAME) {
    if (!(await this.ensureAuth())) return { ok: false, reason: "signin" };
    if (!this.transport.isOnline()) return { ok: false, reason: "offline" };
    try {
      let id = fileId || "";
      if (id && this.transport.getFileMeta) {
        try {
          const meta = await this.withAuthRetry(() => /** @type {NonNullable<DriveTransport["getFileMeta"]>} */ (this.transport.getFileMeta)(id));
          if (!meta || !meta.id || meta.trashed) id = "";
        } catch (e) {
          if (isAuthError(e)) throw e;
          id = "";
        }
      }
      id = await this.withAuthRetry(() => this.transport.uploadMultipart(id || null, JSON.stringify(payload), filename));
      await this.withAuthRetry(() => this.transport.setPublicRead(id));
      return { ok: true, id };
    } catch (e) {
      if (isAuthError(e)) {
        this.set("expired");
        return { ok: false, reason: "signin" };
      }
      return { ok: false, reason: this.transport.isOnline() ? "error" : "offline" };
    }
  }

  /**
   * Revoke public read access on a shared Drive file (file stays private in Drive).
   * @param {string} fileId
   * @returns {Promise<boolean>}
   */
  async unpublishPublic(fileId) {
    if (!fileId || !this.transport.getAuth()?.token) return false;
    try {
      await this.withAuthRetry(() => this.transport.revokePublicRead(fileId));
      return true;
    } catch {
      return false;
    }
  }

  /** Locate an existing Song Bank file on Drive, if any. */
  async findBank() {
    if (!this.transport.getAuth()?.token) return null;
    try {
      const files = await this.listActiveFiles(BANK_NAME);
      const id = files[0]?.id;
      if (!id) return null;
      const body = await this.withAuthRetry(() => this.transport.readFile(id));
      return { id, body };
    } catch {
      return null;
    }
  }

  /**
   * Restore Song Bank profile from Drive on a fresh device when local `store.bank.fileId` is empty.
   * @returns {Promise<boolean>}
   */
  async restoreBankIfMissing() {
    if (this.bankChecked || this.store.bank?.fileId || !this.transport.getAuth()?.token) return false;
    this.bankChecked = true;
    const found = await this.findBank();
    if (!found) return false;
    const file = this.transport.parseBankFile
      ? this.transport.parseBankFile(found.body)
      : (found.body && found.body.type === "sonata-bank" && Array.isArray(found.body.songs) ? found.body : null);
    if (!file) return false;
    const next = {
      ...this.store.bank,
      title: file.title,
      name: file.name,
      bio: file.bio,
      theme: file.theme,
      gigs: file.gigs,
      charts: file.songs.some((/** @type {any} */ x) => Boolean(x.b)),
      fileId: found.id,
      publishedAt: file.updatedAt
    };
    this.store.bank = this.transport.normalizeBankProfile ? this.transport.normalizeBankProfile(next) : next;
    this.store.changed("settings");
    return true;
  }
}
