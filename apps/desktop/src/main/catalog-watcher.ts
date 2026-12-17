import { lstatSync, watch, type Stats } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { isSupportedBrowseMedia } from './media-format-registry';
import type { CatalogService } from './catalog-service';
import { CatalogExternalWrites } from './catalog-external-writes';

type CatalogReconciler = Pick<CatalogService, 'synchronizeImportedRoot' | 'synchronizeImportedFile' | 'synchronizeImportedDirectory'> & Partial<Pick<CatalogService, 'synchronizeFolder' | 'synchronizeFolderInBackground' | 'synchronizeImportedRootInBackground' | 'findIndexedCameraPreviews' | 'prioritizeExternalFolderRenames' | 'synchronizeImportedRenameBatch'>> & { synchronizeImportedFiles?: (root: string, paths: string[]) => Promise<boolean | void> };
type WatchHandle = {
  close(): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
};
type WatchFactory = (folder: string, onChange: (eventType?: string, filename?: string | Buffer | null) => void) => WatchHandle;

const defaultWatchFactory: WatchFactory = (folder, onChange) =>
  watch(folder, { recursive: true }, onChange);
const SCAN_COOLDOWN_MS = 30_000;
const MAX_PRECISE_EVENTS = 2048;
const EXPORT_RECEIPT_MS = 30_000;
const fileVersion = (info: Stats) => `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;

export class CatalogWatcher {
  readonly #catalog: CatalogReconciler;
  readonly #externalWrites: CatalogExternalWrites | undefined;
  readonly #watchFactory: WatchFactory;
  readonly #debounceMs: number;
  readonly #retryMs: number;
  readonly #onChanged: (root: string) => void | Promise<void>;
  readonly #onXmpChanged: ((filePath: string) => boolean | void | Promise<boolean | void>) | undefined;
  readonly #enabled: boolean;
  readonly #onFullScanStart: ((folder: string) => void) | undefined;
  readonly #onFullScanEnd: ((folder: string, error?: unknown) => void) | undefined;
  readonly #canRunBackgroundScan: () => boolean;
  readonly #watchers = new Map<string, WatchHandle>();
  readonly #folders = new Set<string>();
  #debounceTimer: NodeJS.Timeout | null = null;
  #reconciliationDueAt = Infinity;
  #retryTimer: NodeJS.Timeout | null = null;
  #running = false;
  #foregroundUntil = 0;
  #preciseDeadline = Infinity;
  #refreshCursor = 0;
  readonly #exportReceipts = new Map<string, { version: string; expiresAt: number }>();
  readonly #dirtyFolders = new Set<string>();
  readonly #dirtyFiles = new Map<string, Set<string>>();
  readonly #dirtyRenames = new Map<string, Set<string>>();
  readonly #pendingScopes = new Map<string, { root: string; dueAt: number; wholeRoot?: true; startedAt?: number }>();
  readonly #lastScopeScans = new Map<string, number>();
  #activeScopes: Map<string, Array<{ id: string; path: string }>> | null = null;
  #active = false;
  #backgroundScan: AbortController | null = null;
  #watchFailures = 0;
  #reconciliationFailures = 0;
  #fullScans = 0;
  #fullScanMsTotal = 0;

  constructor(
    catalog: CatalogReconciler,
    options: { enabled?: boolean; watchFactory?: WatchFactory; debounceMs?: number; retryMs?: number; canRunBackgroundScan?: () => boolean; lockIncomingWrite?: (file: string) => (() => void) | undefined; onChanged?: (root: string) => void | Promise<void>; onXmpChanged?: (filePath: string) => boolean | void | Promise<boolean | void>; onFullScanStart?: (folder: string) => void; onFullScanEnd?: (folder: string, error?: unknown) => void } = {}
  ) {
    this.#catalog = catalog;
    this.#enabled = options.enabled ?? true;
    this.#watchFactory = options.watchFactory ?? defaultWatchFactory;
    this.#debounceMs = options.debounceMs ?? 750;
    this.#retryMs = options.retryMs ?? 30_000;
    this.#onChanged = options.onChanged ?? (() => undefined);
    this.#onXmpChanged = options.onXmpChanged;
    this.#onFullScanStart = options.onFullScanStart;
    this.#onFullScanEnd = options.onFullScanEnd;
    this.#canRunBackgroundScan = options.canRunBackgroundScan ?? (() => true);
    if (options.lockIncomingWrite) {
      this.#externalWrites = new CatalogExternalWrites(options.lockIncomingWrite, async (root, files) => {
        for (const file of files) {
          if (!this.#matchesIndexedExport(root, file)) await this.#catalog.synchronizeImportedFile(root, file);
        }
      }, { findIndexedPreviews: (file) => this.#catalog.findIndexedCameraPreviews?.(file) ?? [] });
    }
  }

  watchFolders(folders: readonly string[]): void {
    if (!this.#enabled) return;
    this.#active = true;
    const nextFolders = new Set(folders);
    for (const [folder, watcher] of this.#watchers) {
      if (nextFolders.has(folder)) continue;
      watcher.close();
      this.#externalWrites?.forgetRoot(folder);
      this.#watchers.delete(folder);
      this.#dirtyFolders.delete(folder);
      this.#dirtyFiles.delete(folder);
      this.#dirtyRenames.delete(folder);
      for (const [id, pending] of this.#pendingScopes) if (pending.root === folder) this.#pendingScopes.delete(id);
    }
    this.#folders.clear();
    this.#refreshCursor = 0;
    for (const folder of nextFolders) {
      this.#folders.add(folder);
      this.#attach(folder);
    }
    this.#scheduleRetry();
  }

  setActiveFolders(folders: readonly { id: string; path: string; rootPath: string }[]): void {
    const next = new Map<string, Array<{ id: string; path: string }>>();
    for (const item of folders) next.set(item.rootPath, [...(next.get(item.rootPath) ?? []), { id: item.id, path: item.path }]);
    this.#activeScopes = next;
    for (const [id, pending] of this.#pendingScopes) {
      if (!pending.wholeRoot && !next.get(pending.root)?.some((scope) => scope.id === id)) this.#pendingScopes.delete(id);
    }
    if (this.#dirtyFolders.size || this.#dirtyFiles.size || this.#dirtyRenames.size || this.#pendingScopes.size) this.#scheduleReconciliation();
  }

  prioritizeBrowsing(durationMs: number): void {
    this.#foregroundUntil = Date.now() + durationMs;
    this.#backgroundScan?.abort();
    if (this.#debounceTimer && this.#reconciliationDueAt < this.#foregroundUntil) {
      clearTimeout(this.#debounceTimer);
      this.#debounceTimer = null;
      this.#reconciliationDueAt = Infinity;
    }
    this.#scheduleReconciliation();
  }

  verifyActiveFolders(delayMs = 1_500): void {
    if (!this.#active || !this.#activeScopes) return;
    for (const [root, scopes] of this.#activeScopes) {
      for (const scope of scopes) this.#queueScope(root, scope.id, false, delayMs);
    }
    this.#scheduleReconciliation();
  }

  stop(): void {
    this.#active = false;
    this.#externalWrites?.stop();
    this.#backgroundScan?.abort();
    for (const watcher of this.#watchers.values()) watcher.close();
    this.#watchers.clear();
    this.#folders.clear();
    this.#refreshCursor = 0;
    if (this.#debounceTimer) clearTimeout(this.#debounceTimer);
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#debounceTimer = null;
    this.#reconciliationDueAt = Infinity;
    this.#foregroundUntil = 0;
    this.#preciseDeadline = Infinity;
    this.#retryTimer = null;
    this.#exportReceipts.clear();
    this.#dirtyFolders.clear();
    this.#dirtyFiles.clear();
    this.#dirtyRenames.clear();
    this.#pendingScopes.clear();
    this.#lastScopeScans.clear();
  }

  refresh(maxRoots = 2): void {
    if (this.#activeScopes) {
      return;
    }
    if (!this.#active || this.#folders.size === 0 || maxRoots <= 0) return;
    const folders = [...this.#folders];
    const budget = Math.min(Math.floor(maxRoots), folders.length);
    if (this.#dirtyFolders.size >= budget) return;
    for (let checked = 0, added = 0; checked < folders.length && added < budget; checked += 1) {
      const folder = folders[this.#refreshCursor % folders.length]!;
      this.#refreshCursor = (this.#refreshCursor + 1) % folders.length;
      if (this.#dirtyFolders.has(folder)) continue;
      if (this.#dirtyFolders.size >= budget) break;
      this.#dirtyFolders.add(folder);
      added += 1;
    }
    this.#scheduleReconciliation();
  }

  verifyNextRoot(): void {
    if (!this.#activeScopes || !this.#active || !this.#folders.size) return;
    if ([...this.#pendingScopes.values()].some((scan) => scan.wholeRoot)) return;
    const roots = [...this.#folders];
    const root = roots[this.#refreshCursor % roots.length]!;
    this.#refreshCursor = (this.#refreshCursor + 1) % roots.length;
    const last = this.#lastScopeScans.get(root);
    if (last !== undefined && Date.now() - last < SCAN_COOLDOWN_MS) return;
    this.#pendingScopes.set(root, { root, dueAt: Date.now() + 2_000, wholeRoot: true });
    this.#scheduleReconciliation();
  }

  getStats(): { watchedFolders: number; activeWatchers: number; watchFailures: number; reconciliationFailures: number; reconciling: boolean; fullScans: number; fullScanMsTotal: number } {
    return {
      watchedFolders: this.#folders.size,
      activeWatchers: this.#watchers.size,
      watchFailures: this.#watchFailures,
      reconciliationFailures: this.#reconciliationFailures,
      reconciling: this.#running,
      fullScans: this.#fullScans,
      fullScanMsTotal: Math.round(this.#fullScanMsTotal)
    };
  }

  #attach(folder: string): boolean {
    if (this.#watchers.has(folder) || !this.#folders.has(folder)) return false;
    try {
      const watcher = this.#watchFactory(folder, (eventType, filename) => this.#scheduleWatchEvent(folder, eventType, filename));
      this.#watchers.set(folder, watcher);
      watcher.on('error', () => {
        if (this.#watchers.get(folder) !== watcher) return;
        this.#watchFailures += 1;
        watcher.close();
        this.#watchers.delete(folder);
        this.#scheduleReconciliation(folder);
        this.#scheduleRetry();
      });
      return true;
    } catch {
      this.#watchFailures += 1;
      return false;
    }
  }

  #scheduleReconciliation(folder?: string, discardPrecise = true): void {
    if (!this.#active) return;
    if (folder && this.#folders.has(folder)) {
      if (this.#activeScopes) {
        for (const scope of this.#activeScopes.get(folder) ?? []) this.#queueScope(folder, scope.id, true);
        const last = this.#lastScopeScans.get(folder);
        const dueAt = Math.max(Date.now() + this.#debounceMs, (last ?? -Infinity) + SCAN_COOLDOWN_MS);
        if (!this.#pendingScopes.has(folder)) this.#pendingScopes.set(folder, { root: folder, dueAt, wholeRoot: true });
      } else this.#dirtyFolders.add(folder);
      if (discardPrecise) {
        this.#dirtyFiles.delete(folder);
        this.#dirtyRenames.delete(folder);
      }
    }
    const hasPreciseEvents = this.#hasPreciseEvents();
    if (!hasPreciseEvents) this.#preciseDeadline = Infinity;
    if (!hasPreciseEvents && this.#pendingScopes.size === 0) return;
    const now = Date.now();
    if (hasPreciseEvents) this.#preciseDeadline = Math.min(this.#preciseDeadline, now + this.#debounceMs + 1_000);
    if (this.#running) return;
    let nextDue = Infinity;
    for (const pending of this.#pendingScopes.values()) nextDue = Math.min(nextDue, pending.dueAt);
    const dueAt = hasPreciseEvents
      ? Math.min(this.#preciseDeadline, Math.max(now + this.#debounceMs, this.#foregroundUntil))
      : Math.max(now + this.#debounceMs, this.#foregroundUntil, nextDue);
    if (this.#debounceTimer && this.#reconciliationDueAt <= dueAt) return;
    if (this.#debounceTimer) clearTimeout(this.#debounceTimer);
    this.#reconciliationDueAt = dueAt;
    this.#debounceTimer = setTimeout(() => {
      this.#debounceTimer = null;
      this.#reconciliationDueAt = Infinity;
      void this.#reconcileUntilCurrent();
    }, dueAt - now);
  }

  #queueScope(root: string, id: string, changed: boolean, delayMs = 0): void {
    const last = this.#lastScopeScans.get(id);
    if (!changed && last !== undefined && Date.now() - last < SCAN_COOLDOWN_MS) return;
    const dueAt = Math.max(Date.now() + delayMs, (last ?? -Infinity) + SCAN_COOLDOWN_MS);
    const pending = this.#pendingScopes.get(id);
    if (!pending || dueAt < pending.dueAt) this.#pendingScopes.set(id, { root, dueAt });
  }

  noteIndexedExport(file: string, info: Stats): void {
    if (!this.#active) return;
    const expiresAt = Date.now() + EXPORT_RECEIPT_MS;
    this.#exportReceipts.delete(file);
    this.#exportReceipts.set(file, { version: fileVersion(info), expiresAt });
    for (const [key, receipt] of this.#exportReceipts) {
      if (this.#exportReceipts.size <= MAX_PRECISE_EVENTS && receipt.expiresAt >= expiresAt - EXPORT_RECEIPT_MS) break;
      this.#exportReceipts.delete(key);
    }
  }

  #matchesIndexedExport(folder: string, relative: string): boolean {
    if (!this.#exportReceipts.size) return false;
    const file = path.join(folder, relative);
    const receipt = this.#exportReceipts.get(file);
    if (!receipt) return false;
    if (receipt.expiresAt >= Date.now()) {
      try {
        const info = lstatSync(file, { throwIfNoEntry: false });
        if (info?.isFile() && fileVersion(info) === receipt.version) return true;
      } catch {
        // The usual watcher reconciliation handles unreadable or vanished paths.
      }
    }
    this.#exportReceipts.delete(file);
    return false;
  }

  #scheduleWatchEvent(folder: string, eventType?: string, filename?: string | Buffer | null): void {
    if (!this.#active || !this.#folders.has(folder)) return;
    const relative = typeof filename === 'string' ? filename : Buffer.isBuffer(filename) ? filename.toString('utf8') : '';
    if (relative && !relative.includes('\0') && !path.isAbsolute(relative)
      && !relative.split(/[\\/]/u).some((part) => part.startsWith('.') || part === '_PhotoAllIsAI')
      && (eventType === 'rename' || eventType === 'change')) {
      if (this.#matchesIndexedExport(folder, relative)) return;
      this.#externalWrites?.observe(folder, relative);
    }
    if (!relative || relative.includes('\0') || path.isAbsolute(relative) || relative.split(/[\\/]/u).some((part) => part === '..' || part === '.')) {
      this.#scheduleReconciliation(folder, this.#activeScopes === null);
      return;
    }
    if (this.#dirtyFolders.has(folder) || relative.split(/[\\/]/u).some((part) => part.startsWith('.') || part === '_PhotoAllIsAI')) return;
    if (eventType === 'rename') {
      const renamed = this.#dirtyRenames.get(folder) ?? new Set<string>();
      renamed.add(relative);
      if (renamed.size > MAX_PRECISE_EVENTS) {
        this.#scheduleReconciliation(folder, false);
        if (isSupportedBrowseMedia(relative)) { renamed.delete(relative); return; }
        for (const queued of renamed) if (isSupportedBrowseMedia(queued)) { renamed.delete(queued); break; }
        if (renamed.size > MAX_PRECISE_EVENTS) { renamed.delete(relative); return; }
      }
      this.#dirtyRenames.set(folder, renamed);
      this.#backgroundScan?.abort();
      this.#scheduleReconciliation();
      return;
    }
    if (eventType !== 'change') { this.#scheduleReconciliation(folder); return; }
    if (!isSupportedBrowseMedia(relative) && path.extname(relative).toLowerCase() !== '.xmp') return;
    const files = this.#dirtyFiles.get(folder) ?? new Set<string>();
    files.add(relative);
    if (files.size > MAX_PRECISE_EVENTS) { files.delete(relative); this.#scheduleReconciliation(folder, false); return; }
    this.#dirtyFiles.set(folder, files);
    this.#backgroundScan?.abort();
    this.#scheduleReconciliation();
  }

  #matchesActiveScope(root: string, relative: string): boolean {
    const changedPath = path.resolve(root, relative);
    return this.#activeScopes?.get(root)?.some((item) => changedPath === item.path
      || changedPath.startsWith(item.path + path.sep) || item.path.startsWith(changedPath + path.sep)) ?? false;
  }

  #hasPreciseEvents(): boolean {
    return this.#dirtyFolders.size > 0 || this.#dirtyRenames.size > 0 || this.#dirtyFiles.size > 0;
  }

  async #reconcileUntilCurrent(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      while (this.#active && Date.now() >= Math.min(this.#foregroundUntil, this.#preciseDeadline)
        && (this.#hasPreciseEvents() || [...this.#pendingScopes.values()].some((pending) => pending.dueAt <= Date.now()))) {
        if (this.#activeScopes && this.#pendingScopes.size > 0 && this.#dirtyFolders.size === 0 && this.#dirtyRenames.size === 0 && this.#dirtyFiles.size === 0) {
          const ready = [...this.#pendingScopes].find(([, pending]) => pending.dueAt <= Date.now());
          if (!ready) break;
          const [id, pending] = ready;
          if (!this.#canRunBackgroundScan()) {
            this.#pendingScopes.set(id, { ...pending, dueAt: Date.now() + 5_000 });
            break;
          }
          this.#pendingScopes.delete(id);
          if (!this.#folders.has(pending.root) || (!pending.wholeRoot && !this.#activeScopes.get(pending.root)?.some((scope) => scope.id === id))) continue;
          const startedAt = performance.now();
          const reconcileSince = pending.startedAt ?? Date.now();
          this.#lastScopeScans.set(id, Date.now());
          this.#onFullScanStart?.(pending.root);
          const scan = new AbortController();
          this.#backgroundScan = scan;
          try {
            const control = {
              signal: scan.signal,
              reconcileSince,
              checkpoint: async () => {
                while (!this.#canRunBackgroundScan() && !this.#dirtyFolders.size && !this.#dirtyRenames.size && !this.#dirtyFiles.size) {
                  await delay(250, undefined, { signal: scan.signal });
                }
                scan.signal.throwIfAborted();
              }
            };
            const changed = pending.wholeRoot
              ? this.#catalog.synchronizeImportedRootInBackground
                ? await this.#catalog.synchronizeImportedRootInBackground(pending.root, control)
                : await Promise.resolve(this.#catalog.synchronizeImportedRoot(pending.root)).then(() => true)
              : this.#catalog.synchronizeFolderInBackground
                ? await this.#catalog.synchronizeFolderInBackground(id, control)
                : await this.#catalog.synchronizeFolder?.(id).then(() => true);
            if (changed && !scan.signal.aborted) await this.#onChanged(pending.root);
            this.#onFullScanEnd?.(pending.root);
          } catch (error) {
            if (scan.signal.aborted) {
              this.#onFullScanEnd?.(pending.root);
              if (this.#active && this.#folders.has(pending.root)) {
                // Precise events take priority. Keep the original rename window for work already committed.
                this.#pendingScopes.set(id, { ...pending, startedAt: reconcileSince, dueAt: Date.now() + 1500 });
              }
            } else {
              this.#reconciliationFailures += 1;
              this.#onFullScanEnd?.(pending.root, error);
            }
          } finally {
            this.#backgroundScan = null;
            this.#fullScans += 1;
            this.#fullScanMsTotal += performance.now() - startedAt;
          }
          continue;
        }
        const folder = this.#dirtyFolders.size > 0 ? this.#dirtyFolders.values().next().value! : this.#dirtyRenames.size > 0 ? this.#dirtyRenames.keys().next().value! : this.#dirtyFiles.keys().next().value!;
        const fullScan = this.#dirtyFolders.delete(folder);
        const files = this.#dirtyFiles.get(folder);
        const renames = this.#dirtyRenames.get(folder);
        this.#dirtyFiles.delete(folder);
        this.#dirtyRenames.delete(folder);
        if (!this.#hasPreciseEvents()) this.#preciseDeadline = Infinity;
        if (!this.#folders.has(folder)) continue;
        const scanStartedAt = fullScan ? performance.now() : 0;
        if (fullScan) this.#onFullScanStart?.(folder);
        const scope = this.#activeScopes?.get(folder);
        const scan = async () => {
          if (scope && this.#catalog.synchronizeFolder && !(renames && [...renames].some((relative) => !this.#matchesActiveScope(folder, relative)))) {
            for (const item of scope) this.#queueScope(folder, item.id, true);
          } else await this.#catalog.synchronizeImportedRoot(folder);
        };
        const work: Promise<boolean> = fullScan ? scan().then(() => true) : renames?.size
          ? (async () => {
            let mediaChanged = false;
            const paths = [...renames].filter((file) => path.extname(file).toLowerCase() !== '.xmp' && !this.#matchesIndexedExport(folder, file));
            const handled = !paths.length || (this.#catalog.synchronizeImportedRenameBatch
              ? await this.#catalog.synchronizeImportedRenameBatch(folder, paths)
              : await (async () => {
                for (const relative of paths) if (!await this.#catalog.synchronizeImportedDirectory(folder, relative)) return false;
                return true;
              })());
            if (!handled) {
              if (this.#catalog.synchronizeImportedRootInBackground && this.#activeScopes) this.#scheduleReconciliation(folder, false);
              else await this.#catalog.synchronizeImportedRoot(folder);
              mediaChanged = true;
            } else mediaChanged = paths.length > 0;
            const xmpChanges = await Promise.all([...renames].filter((relative) => path.extname(relative).toLowerCase() === '.xmp')
              .map((file) => this.#processChangedFile(folder, file)));
            const fileChanges = await this.#processChangedFiles(folder, [...(files ?? [])].filter((file) => !renames.has(file)));
            return mediaChanged || xmpChanges.some(Boolean) || fileChanges;
          })()
          : this.#processChangedFiles(folder, [...(files ?? [])]);
        await work.then(async (changed) => { if (fullScan) this.#onFullScanEnd?.(folder); if (changed) await this.#onChanged(folder); }).catch((error: unknown) => {
          if (fullScan) this.#onFullScanEnd?.(folder, error);
          this.#reconciliationFailures += 1;
        }).finally(() => {
          if (fullScan) {
            this.#fullScans += 1;
            this.#fullScanMsTotal += performance.now() - scanStartedAt;
          }
        });
      }
    } finally {
      this.#running = false;
      if (this.#active) this.#scheduleReconciliation();
    }
  }

  async #processChangedFiles(folder: string, files: string[]): Promise<boolean> {
    if (!this.#catalog.synchronizeImportedFiles) return (await Promise.all(files.map((file) => this.#processChangedFile(folder, file)))).some(Boolean);
    const media = files.filter((file) => path.extname(file).toLowerCase() !== '.xmp');
    const pending = media.filter((file) => !this.#matchesIndexedExport(folder, file));
    const changed = pending.length > 0 && (await this.#catalog.synchronizeImportedFiles(folder, pending) ?? true);
    const metadata = await Promise.all(files.filter((file) => path.extname(file).toLowerCase() === '.xmp').map((file) => this.#processChangedFile(folder, file)));
    return changed || metadata.some(Boolean);
  }

  async #processChangedFile(folder: string, relative: string): Promise<boolean> {
    if (path.extname(relative).toLowerCase() === '.xmp') {
      return Boolean(await this.#onXmpChanged?.(path.resolve(folder, relative)));
    }
    await this.#catalog.synchronizeImportedFile(folder, relative);
    return true;
  }

  #scheduleRetry(): void {
    const retryNeeded = this.#active && [...this.#folders].some((folder) => !this.#watchers.has(folder));
    if (!retryNeeded) {
      if (this.#retryTimer) clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
      return;
    }
    if (this.#retryTimer) return;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      for (const folder of this.#folders) if (this.#attach(folder)) this.#scheduleReconciliation(folder);
      this.#scheduleRetry();
    }, this.#retryMs);
    this.#retryTimer.unref();
  }
}
