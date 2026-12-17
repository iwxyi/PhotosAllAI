import { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import { mediaTypeForFormat, type CatalogAsset, type CatalogAssetPage, type CatalogGroupingMode, type CatalogGroupingPage, type ListCatalogAssetsInput } from '@photoallisai/contracts';
import { groupOnWorker, type GroupFeature } from './catalog-group-worker';

type Session = {
  id: string;
  controller: AbortController;
  scanned: number;
  matching: boolean;
  orderedIds: string[];
  groupByPosition: Int32Array;
  counts: number[];
  workflow: Map<string, Pick<CatalogAsset, 'workflow' | 'workflowConflict'>>;
};

export class CatalogGroupingService {
  readonly #sessions = new Map<number, Session>();
  #cache: DatabaseSync | null = null;

  constructor(private readonly cachePath: string, private readonly readPage: (input: ListCatalogAssetsInput) => Promise<CatalogAssetPage>,
    private readonly capture: (id: string) => Promise<Exclude<GroupFeature, string>>,
    private readonly rawCaptureSources: (ids: string[]) => Array<{ id: string; sizeBytes: number; modifiedAt: number } | null>,
    private readonly hash: (id: string, signal: AbortSignal) => Promise<string | undefined>) {}

  #database(): DatabaseSync {
    if (!this.#cache) {
      this.#cache = new DatabaseSync(this.cachePath);
      this.#cache.exec(`PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS group_features (
          id TEXT NOT NULL, mode TEXT NOT NULL, size INTEGER NOT NULL, modified INTEGER NOT NULL, value TEXT NOT NULL,
          PRIMARY KEY (id, mode)
        ) WITHOUT ROWID;`);
    }
    return this.#cache;
  }

  cancel(owner: number, id?: string): void {
    const session = this.#sessions.get(owner);
    if (!session || (id && session.id !== id)) return;
    this.#sessions.delete(owner);
    session.controller.abort();
  }

  invalidate(assetIds: readonly string[]): void {
    if (!this.#cache || !assetIds.length) return;
    for (const owner of this.#sessions.keys()) this.cancel(owner);
    const placeholders = assetIds.map(() => '?').join(', ');
    this.#cache.prepare(`DELETE FROM group_features WHERE id IN (${placeholders})`).run(...assetIds);
  }

  close(): void {
    for (const owner of this.#sessions.keys()) this.cancel(owner);
    this.#cache?.close();
    this.#cache = null;
  }

  progress(owner: number, id: string): { scanned: number; matching: boolean } | null {
    const session = this.#sessions.get(owner);
    return session?.id === id ? { scanned: session.scanned, matching: session.matching } : null;
  }

  async start(owner: number, id: string, input: ListCatalogAssetsInput, mode: CatalogGroupingMode, gap: number): Promise<CatalogGroupingPage | null> {
    this.cancel(owner);
    const session: Session = {
      id, controller: new AbortController(), scanned: 0, matching: false, orderedIds: [],
      groupByPosition: new Int32Array(), counts: [], workflow: new Map()
    };
    this.#sessions.set(owner, session);
    const { signal } = session.controller;
    try {
      const database = this.#database();
      const algorithm = mode === 'burst' ? 'capture-v1' : 'hash-v1';
      const read = database.prepare('SELECT value FROM group_features WHERE id = ? AND mode = ? AND size = ? AND modified = ?');
      const write = database.prepare('INSERT OR REPLACE INTO group_features (id, mode, size, modified, value) VALUES (?, ?, ?, ?, ?)');
      const ids: string[] = [];
      const visited = new Set<string>();
      const features: GroupFeature[] = [];
      let cursor: CatalogAssetPage['nextCursor'] = null;
      do {
        signal.throwIfAborted();
        const page = await this.readPage({ ...input, cursor, cursorDirection: 'after', offset: undefined, limit: 250, deferTotalCount: true, totalCountHint: cursor ? 0 : undefined });
        signal.throwIfAborted();
        cursor = page.nextCursor;
        const items = page.items.filter((asset) => {
          if (visited.has(asset.id)) return false;
          visited.add(asset.id);
          return true;
        });
        for (const asset of items) {
          ids.push(asset.id);
          if (asset.workflow || asset.workflowConflict) session.workflow.set(asset.id, { workflow: asset.workflow, workflowConflict: asset.workflowConflict });
        }
        const captures = mode === 'burst' ? this.rawCaptureSources(items.map((asset) => asset.id)) : [];
        type Source = Pick<CatalogAsset, 'id' | 'sizeBytes' | 'modifiedAt'>;
        const cached = (asset: Source): GroupFeature | undefined => {
          const row = read.get(asset.id, algorithm, asset.sizeBytes, asset.modifiedAt);
          return row ? JSON.parse(row.value as string) as GroupFeature : undefined;
        };
        const missing: Array<{ asset: Source; fallback: Source | null; index: number }> = [];
        const values = items.map((asset, index): GroupFeature => {
          if (asset.offline || mediaTypeForFormat(asset.format) === 'video') return null;
          const source = captures[index] ?? asset;
          const value = cached(source);
          const fallback = source.id !== asset.id ? asset : null;
          if (value !== undefined && (value !== null || !fallback)) return value;
          if (value === null && fallback) {
            const fallbackValue = cached(fallback);
            if (fallbackValue !== undefined) return fallbackValue;
            missing.push({ asset: fallback, fallback: null, index });
          } else {
            missing.push({ asset: source, fallback, index });
          }
          return null;
        });
        const completed: Array<{ asset: Source; value: GroupFeature }> = [];
        const measure = async (asset: Source) => {
          const value = await (mode === 'burst' ? this.capture(asset.id) : this.hash(asset.id, signal)).catch(() => undefined);
          signal.throwIfAborted();
          if (value !== undefined) completed.push({ asset, value });
          return value;
        };
        for (let offset = 0; offset < missing.length; offset += 2) {
          signal.throwIfAborted();
          await Promise.all(missing.slice(offset, offset + 2).map(async ({ asset, fallback, index }) => {
            let value = await measure(asset);
            if (value == null && fallback) {
              const fallbackValue = cached(fallback);
              value = fallbackValue === undefined ? await measure(fallback) : fallbackValue;
            }
            values[index] = value ?? null;
          }));
        }
        signal.throwIfAborted();
        if (completed.length) {
          database.exec('BEGIN');
          try {
            for (const { asset, value } of completed) write.run(asset.id, algorithm, asset.sizeBytes, asset.modifiedAt, JSON.stringify(value));
            database.exec('COMMIT');
          } catch (error) {
            database.exec('ROLLBACK');
            throw error;
          }
        }
        features.push(...values);
        session.scanned += items.length;
        await setImmediate();
      } while (cursor);
      session.matching = true;
      const clusters = await groupOnWorker(features, mode === 'burst' ? gap : 0, signal);
      signal.throwIfAborted();

      // Keep catalog order inside each group. The first member also sets the group's position.
      // Put the remaining assets last.
      const memberships = new Int32Array(ids.length).fill(-1);
      clusters.forEach((cluster, group) => {
        for (const index of cluster) memberships[index] = group;
      });
      const groups = new Map<number, string[]>();
      const remaining: string[] = [];
      ids.forEach((assetId, index) => {
        const group = memberships[index]!;
        if (group < 0) { remaining.push(assetId); return; }
        const members = groups.get(group) ?? [];
        members.push(assetId);
        groups.set(group, members);
      });
      const orderedIds = new Array<string>(ids.length);
      const groupByPosition = new Int32Array(ids.length).fill(-1);
      const counts: number[] = [];
      let position = 0;
      for (const members of groups.values()) {
        const group = counts.length;
        counts.push(members.length);
        for (const assetId of members) {
          orderedIds[position] = assetId;
          groupByPosition[position++] = group;
        }
      }
      for (const assetId of remaining) orderedIds[position++] = assetId;
      counts.push(remaining.length);
      session.orderedIds = orderedIds;
      session.groupByPosition = groupByPosition;
      session.counts = counts;
      return await this.page(owner, id, 0);
    } catch (error) {
      if (signal.aborted) return null;
      this.cancel(owner, id);
      throw error;
    }
  }

  async page(owner: number, id: string, offset: number): Promise<CatalogGroupingPage | null> {
    const session = this.#sessions.get(owner);
    if (!session || session.id !== id) return null;
    const ids = session.orderedIds.slice(offset, offset + 250);
    if (!ids.length) return { entries: [], total: session.orderedIds.length, nextOffset: null };
    const { items } = await this.readPage({ assetIds: ids, workflow: false, limit: ids.length });
    if (session.controller.signal.aborted) return null;
    const byId = new Map(items.map((asset) => [asset.id, asset]));
    const entries: CatalogGroupingPage['entries'] = ids.flatMap((assetId, index) => {
      const asset = byId.get(assetId);
      if (!asset) return [];
      const group = session.groupByPosition[offset + index]!;
      return [{ asset: { ...asset, ...session.workflow.get(assetId) }, group, count: session.counts[group < 0 ? session.counts.length - 1 : group]! }];
    });
    const next = offset + ids.length;
    return { entries, total: session.orderedIds.length, nextOffset: next < session.orderedIds.length ? next : null };
  }
}
