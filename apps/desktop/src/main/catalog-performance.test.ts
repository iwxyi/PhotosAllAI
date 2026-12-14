import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { CatalogService } from './catalog-service';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('large catalog pagination', () => {
  it('publishes an early page and resolves counts off-thread without caching stale counts', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-deferred-count-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const catalog = new CatalogService(databasePath);
    const writer = new DatabaseSync(databasePath);
    try {
      writer.exec("INSERT INTO folders (id, path, name, imported_at) VALUES ('root', '/fixture/deferred', 'Deferred', 1)");
      const insert = writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
        VALUES (?, 'root', ?, ?, '.jpg', 1, 1, 1)`);
      for (const name of ['a', 'b', 'c', 'd']) insert.run(name, `/fixture/deferred/${name}.jpg`, `${name}.jpg`);
      const input = { folderId: 'root', limit: 2, deferTotalCount: true };
      const first = catalog.listAssetPage(input);
      expect(first.items).toHaveLength(2);
      expect(first.totalCount).toBe(3);
      expect(first.countToken).toBeDefined();
      expect(await catalog.resolveDeferredAssetCount(first.countToken!)).toBe(4);
      writer.exec('CREATE TABLE unrelated (id INTEGER); INSERT INTO unrelated VALUES (1)');
      expect(catalog.listAssetPage(input)).toMatchObject({ totalCount: 4, countToken: undefined });
      writer.exec("UPDATE assets SET offline_at = 1 WHERE id = 'd'");
      const changed = catalog.listAssetPage(input);
      expect(changed.countToken).toBeDefined();
      writer.exec("UPDATE assets SET offline_at = 1 WHERE id = 'c'");
      expect(await catalog.resolveDeferredAssetCount(changed.countToken!)).toBeNull();
      expect(catalog.listAssetPage(input)).toMatchObject({ totalCount: 2, nextCursor: null, countToken: undefined });
    } finally {
      writer.close();
      catalog.close();
    }
  });

  it('shows legacy names immediately and restores natural order after background backfill', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-background-sort-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    new CatalogService(databasePath).close();
    const writer = new DatabaseSync(databasePath);
    writer.prepare("INSERT INTO folders (id, path, name, imported_at) VALUES ('legacy-root', '/fixture/legacy', 'Legacy', 1)").run();
    const insert = writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES (?, 'legacy-root', ?, ?, '.jpg', 1, 1, 1)`);
    insert.run('photo-2', '/fixture/legacy/photo2.jpg', 'photo2.jpg');
    insert.run('photo-10', '/fixture/legacy/photo10.jpg', 'photo10.jpg');
    writer.close();

    const catalog = new CatalogService(databasePath);
    let completed!: () => void;
    const done = new Promise<void>((resolve) => { completed = resolve; });
    catalog.deferNameSortBackfill(completed);
    expect(catalog.listAssetPage({ folderId: 'legacy-root', sortBy: 'fileName' }).items.map((asset) => asset.id))
      .toEqual(['photo-10', 'photo-2']);
    await Promise.race([done, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Name sort backfill did not complete')), 5_000))]);
    expect(catalog.listAssetPage({ folderId: 'legacy-root', sortBy: 'fileName' }).items.map((asset) => asset.id))
      .toEqual(['photo-2', 'photo-10']);
    catalog.close();
  });

  it('backfills name sort keys only inside the selected folder', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-scoped-sort-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    new CatalogService(databasePath).close();
    const writer = new DatabaseSync(databasePath);
    const insertFolder = writer.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, 1)');
    insertFolder.run('small-root', '/fixture/small', 'Small');
    insertFolder.run('large-root', '/fixture/large', 'Large');
    const insertAsset = writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES (?, ?, ?, ?, '.jpg', 1, 1, 1)`);
    writer.exec('BEGIN IMMEDIATE');
    insertAsset.run('small-photo', 'small-root', '/fixture/small/photo2.jpg', 'photo2.jpg');
    for (let index = 0; index < 5_000; index += 1) {
      const name = `photo${index}.jpg`;
      insertAsset.run(`large-${index}`, 'large-root', `/fixture/large/${name}`, name);
    }
    writer.exec('COMMIT');
    writer.close();

    const catalog = new CatalogService(databasePath);
    expect(catalog.listAssetPage({ folderId: 'small-root', sortBy: 'fileName' }).items.map((asset) => asset.id)).toEqual(['small-photo']);
    catalog.close();
    const verify = new DatabaseSync(databasePath);
    expect(verify.prepare('SELECT name_sort_key FROM assets WHERE id = ?').get('small-photo')).toMatchObject({ name_sort_key: expect.any(String) });
    expect((verify.prepare('SELECT COUNT(*) AS value FROM assets WHERE folder_id = ? AND name_sort_key IS NULL').get('large-root') as { value: number }).value).toBe(5_000);
    verify.close();
  });

  it('rebuilds a legacy folder snapshot without ordinal on startup', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-legacy-folder-snapshot-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    new CatalogService(databasePath).close();
    const writer = new DatabaseSync(databasePath);
    writer.exec(`
      DROP TABLE folder_tree_snapshot;
      DROP TABLE folder_tree_snapshot_state;
      CREATE TABLE folder_tree_snapshot_state (mode INTEGER PRIMARY KEY CHECK(mode IN (0, 1)), revision INTEGER NOT NULL);
      CREATE TABLE folder_tree_snapshot (
        mode INTEGER NOT NULL CHECK(mode IN (0, 1)), id TEXT NOT NULL,
        parent_id TEXT, root_id TEXT NOT NULL, root_path TEXT NOT NULL,
        relative_path TEXT NOT NULL, name TEXT NOT NULL, depth INTEGER NOT NULL,
        asset_count INTEGER NOT NULL, offline_count INTEGER NOT NULL,
        is_root INTEGER NOT NULL CHECK(is_root IN (0, 1)), PRIMARY KEY (mode, id)
      );
      INSERT INTO folders (id, path, name, imported_at) VALUES ('legacy-root', '/fixture/legacy', 'Legacy', 1);
      INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
        VALUES ('legacy-photo', 'legacy-root', '/fixture/legacy/photo.jpg', 'photo.jpg', '.jpg', 1, 1, 1);
      INSERT INTO asset_exif (asset_id, source_size, source_modified_at, width, height, dimension_version)
        VALUES ('legacy-photo', 1, 1, 100, 100, 1);
    `);
    writer.close();

    const reopened = new CatalogService(databasePath, true);
    expect(reopened.listFolders(true)).toEqual([expect.objectContaining({ id: 'legacy-root', assetCount: 1 })]);
    expect(reopened.listAssetPage({ folderId: 'legacy-root' }).items.map((item) => item.id)).toEqual(['legacy-photo']);
    reopened.close();
    const verify = new DatabaseSync(databasePath);
    expect((verify.prepare("SELECT COUNT(*) AS value FROM folder_tree_snapshot_state WHERE mode IN (2, 3)").get() as { value: number }).value).toBe(2);
    verify.close();
  });

  it('restores both folder-count views from a persistent snapshot', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-folder-snapshot-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const catalog = new CatalogService(databasePath);
    const writer = new DatabaseSync(databasePath);
    writer.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('snapshot-root', '/fixture/snapshot', 'Snapshot', 1);
    writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES ('snapshot-photo', 'snapshot-root', '/fixture/snapshot/child/photo.jpg', 'photo.jpg', '.jpg', 1, 1, 1)`).run();
    const plain = catalog.listFolders();
    const merged = catalog.listFolders(true);
    expect(merged).toEqual(plain);
    catalog.close();
    expect((writer.prepare('SELECT COUNT(*) AS value FROM folder_tree_snapshot_state').get() as { value: number }).value).toBe(2);
    writer.close();

    const reopened = new CatalogService(databasePath);
    expect(reopened.listFolders()).toEqual(plain);
    expect(reopened.listFolders(true)).toEqual(merged);
    expect(reopened.listAssetPage({ folderId: plain.find((folder) => folder.name === 'child')!.id }).items.map((item) => item.id))
      .toEqual(['snapshot-photo']);
    reopened.close();
  });

  it('reads only visible folder branches and keeps a stale snapshot available', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-folder-navigation-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const catalog = new CatalogService(databasePath);
    const writer = new DatabaseSync(databasePath);
    writer.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('navigation-root', '/fixture/navigation', 'Navigation', 1);
    const insert = writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES (?, 'navigation-root', ?, ?, '.jpg', 1, 1, 1)`);
    insert.run('one', '/fixture/navigation/parent/child/one.jpg', 'one.jpg');
    insert.run('two', '/fixture/navigation/hidden/two.jpg', 'two.jpg');
    const all = catalog.listFolders();
    const parent = all.find((folder) => folder.name === 'parent')!;
    const child = all.find((folder) => folder.name === 'child')!;
    const roots = catalog.listFolderNavigation([], []);
    expect(roots.stale).toBe(false);
    expect(roots.folders.map((folder) => folder.name)).toEqual(['Navigation']);
    expect(roots.folders[0]?.hasChildren).toBe(true);
    const restored = catalog.listFolderNavigation([], [child.id]);
    expect(restored.folders.map((folder) => folder.name)).toEqual(['Navigation', 'hidden', 'parent', 'child']);
    expect(catalog.listFolderNavigation(['navigation-root'], []).folders.map((folder) => folder.name))
      .toEqual(['Navigation', 'hidden', 'parent']);
    insert.run('three', '/fixture/navigation/parent/child/three.jpg', 'three.jpg');
    expect(catalog.listFolderNavigation([parent.id], []).stale).toBe(true);
    expect(catalog.listFolderNavigation([parent.id], []).folders.find((folder) => folder.id === child.id)?.assetCount).toBe(1);
    expect(catalog.listAssetPage({ folderId: child.id, limit: 10 }).items.map((item) => item.id).sort()).toEqual(['one', 'three']);
    await catalog.listFoldersInBackground(true);
    expect(catalog.listFolderNavigation([parent.id], []).folders.find((folder) => folder.id === child.id)?.assetCount).toBe(2);
    expect(catalog.listFolderNavigation([parent.id], [], true).stale).toBe(false);
    writer.close();
    catalog.close();
  });

  it('uses a sorted index for a large nested-root scope opened from a disk snapshot', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-snapshot-sort-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const catalog = new CatalogService(databasePath, true);
    const writer = new DatabaseSync(databasePath);
    writer.exec(`
      INSERT INTO folders (id, path, name, imported_at) VALUES
        ('camera', '/fixture/camera', 'Camera', 1),
        ('picks', '/fixture/camera/picks', 'Picks', 1);
      INSERT INTO assets (id, folder_id, path, file_name, name_sort_key, extension, size_bytes, modified_at, imported_at) VALUES
        ('photo-2', 'camera', '/fixture/camera/photo2.jpg', 'photo2.jpg', '2', '.jpg', 1, 1, 1),
        ('photo-10', 'picks', '/fixture/camera/picks/photo10.jpg', 'photo10.jpg', '3', '.jpg', 1, 1, 1);
      INSERT INTO asset_exif (asset_id, source_size, source_modified_at, width, height, dimension_version) VALUES
        ('photo-2', 1, 1, 1200, 800, 1), ('photo-10', 1, 1, 1200, 800, 1);
    `);
    catalog.listFolders(true);
    catalog.close();
    // Seed the planner's size estimate without inserting tens of thousands of fixtures.
    writer.exec("UPDATE folder_tree_snapshot SET asset_count = 60000 WHERE id = 'camera'");
    writer.close();

    const reopened = new CatalogService(databasePath, true);
    const prepare = vi.spyOn(DatabaseSync.prototype, 'prepare');
    try {
      expect(reopened.listFolderNavigation([], [], true).stale).toBe(false);
      const page = reopened.listAssetPage({ folderId: 'camera', sortBy: 'fileName', mergeRawPairs: true });
      expect(page.items.map(({ id }) => id)).toEqual(['photo-2', 'photo-10']);
      expect(prepare.mock.calls.some(([sql]) => sql.includes('FROM assets INDEXED BY assets_browse_all_natural_name_asc_idx'))).toBe(true);
    } finally {
      prepare.mockRestore();
      reopened.close();
    }
  });

  it('shows assets and folder counts only after dimensions are indexed', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-index-gated-browse-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const catalog = new CatalogService(databasePath, true);
    const writer = new DatabaseSync(databasePath);
    writer.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('indexed-root', '/fixture/indexed', 'Indexed', 1);
    writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES ('indexed-photo', 'indexed-root', '/fixture/indexed/child/photo.jpg', 'photo.jpg', '.jpg', 10, 1, 1)`).run();
    expect(catalog.listAssetPage({ folderId: 'indexed-root' }).items).toEqual([]);
    expect(catalog.listFolders().find((folder) => folder.id === 'indexed-root')?.assetCount).toBe(0);
    catalog.saveDimensions('indexed-photo', 3000, 2000);
    expect(catalog.listAssetPage({ folderId: 'indexed-root' })).toMatchObject({ totalCount: 1, items: [{ id: 'indexed-photo', width: 3000, height: 2000 }] });
    expect(catalog.listFolders().find((folder) => folder.id === 'indexed-root')?.assetCount).toBe(1);
    expect(catalog.listFolders().find((folder) => folder.name === 'child')?.assetCount).toBe(1);
    writer.close();
    catalog.close();
  });

  it('updates saved navigation counts without rebuilding a known folder branch', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-indexed-folder-count-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const catalog = new CatalogService(databasePath, true);
    const writer = new DatabaseSync(databasePath);
    writer.exec(`
      INSERT INTO folders (id, path, name, imported_at) VALUES ('root', '/fixture/library', 'Library', 1);
      INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at) VALUES
        ('known', 'root', '/fixture/library/child/known.jpg', 'known.jpg', '.jpg', 1, 1, 1),
        ('pending', 'root', '/fixture/library/child/pending.jpg', 'pending.jpg', '.jpg', 1, 1, 1);
    `);
    writer.close();
    catalog.saveDimensions('known', 1200, 800);
    expect(catalog.listFolders(true).find((folder) => folder.name === 'child')?.assetCount).toBe(1);
    catalog.close();

    const reopened = new CatalogService(databasePath, true);
    try {
      reopened.saveDimensions('pending', 1200, 800);
      const navigation = reopened.listFolderNavigation(['root'], [], true);
      expect(navigation.stale).toBe(false);
      expect(navigation.folders.map(({ assetCount }) => assetCount)).toEqual([2, 2]);
    } finally { reopened.close(); }
  });

  it('keeps the folder tree cached across EXIF and unrelated database writes', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-folder-revision-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const catalog = new CatalogService(databasePath);
    const writer = new DatabaseSync(databasePath);
    writer.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)').run('revision-root', '/fixture/revision', 'Revision', 1);
    writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES ('revision-one', 'revision-root', '/fixture/revision/one.jpg', 'one.jpg', '.jpg', 1, 1, 1)`).run();
    const folders = catalog.listFolders();
    writer.prepare('INSERT INTO asset_exif (asset_id, source_size, source_modified_at, width, height) VALUES (?, 1, 1, 100, 50)').run('revision-one');
    expect(catalog.listFolders()).toBe(folders);
    expect(catalog.listFolders(true)).toBe(catalog.listFolders(true));
    writer.prepare("UPDATE assets SET offline_at = 5 WHERE id = 'revision-one'").run();
    expect(catalog.listFolders()).not.toBe(folders);
    expect(catalog.listFolders()[0]?.offlineCount).toBe(1);
    writer.close();
    catalog.close();
  });

  it('rebuilds folder navigation after local and external path changes', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-folder-cache-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const catalog = new CatalogService(databasePath);
    const writer = new DatabaseSync(databasePath);
    writer.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('folder-tree', '/fixture/tree', 'Tree', 1);
    const insert = writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES (?, 'folder-tree', ?, ?, '.jpg', 1, 1, 1)`);
    insert.run('one', '/fixture/tree/first/one.jpg', 'one.jpg');
    const initial = catalog.listFolders();
    const first = initial.find((folder) => folder.name === 'first')!;
    expect(first.assetCount).toBe(1);
    expect(catalog.listFolders()).toBe(initial);
    expect(catalog.listAssetPage({ folderId: first.id }).items.map((asset) => asset.id)).toEqual(['one']);

    insert.run('two', '/fixture/tree/second/two.jpg', 'two.jpg');
    const external = catalog.listFolders();
    expect(external).not.toBe(initial);
    expect(external.find((folder) => folder.name === 'second')?.assetCount).toBe(1);
    expect(catalog.listAssetPage({ folderId: external.find((folder) => folder.name === 'second')!.id }).items.map((asset) => asset.id))
      .toEqual(['two']);
    writer.close();

    catalog.updateMetadata({ assetIds: ['one'], rating: 5 });
    const local = catalog.listFolders();
    expect(local).toBe(external);
    expect(local.find((folder) => folder.name === 'first')?.assetCount).toBe(1);
    const offlineWriter = new DatabaseSync(databasePath);
    offlineWriter.prepare('UPDATE assets SET offline_at = 5 WHERE id = ?').run('one');
    const offline = catalog.listFolders();
    expect(offline).not.toBe(local);
    expect(offline.find((folder) => folder.name === 'first')?.offlineCount).toBe(1);
    offlineWriter.close();
    catalog.close();
  });

  it('keeps a 100,000 asset folder tree cached after a rating change', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-folder-rating-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    new CatalogService(databasePath).close();
    const writer = new DatabaseSync(databasePath);
    writer.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('rating-root', '/fixture/rating', 'Rating', 1);
    const insert = writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES (?, 'rating-root', ?, ?, '.jpg', 1, 1, 1)`);
    writer.exec('BEGIN IMMEDIATE');
    for (let index = 0; index < 100_000; index += 1) {
      const id = `rating-${index}`;
      insert.run(id, `/fixture/rating/${id}.jpg`, `${id}.jpg`);
    }
    writer.exec('COMMIT');
    writer.close();

    const catalog = new CatalogService(databasePath);
    const folders = catalog.listFolders();
    catalog.updateMetadata({ assetIds: ['rating-0'], rating: 5 });
    const startedAt = performance.now();
    expect(catalog.listFolders()).toBe(folders);
    console.info('100k folder cache after rating', { milliseconds: Math.round(performance.now() - startedAt) });
    catalog.close();
  }, 20_000);

  it('yields during large-root offline reconciliation', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-offline-reconcile-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    new CatalogService(databasePath).close();
    const writer = new DatabaseSync(databasePath);
    writer.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('missing-root', path.join(directory, 'missing'), 'Missing', 1);
    const insert = writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES (?, 'missing-root', ?, ?, '.jpg', 1, 1, 1)`);
    writer.exec('BEGIN IMMEDIATE');
    for (let index = 0; index < 10_000; index += 1) {
      const id = `missing-${index}`;
      insert.run(id, path.join(directory, 'missing', `${id}.jpg`), `${id}.jpg`);
    }
    writer.exec('COMMIT');
    writer.close();

    const catalog = new CatalogService(databasePath);
    let eventLoopTurnObserved = false;
    const sync = catalog.synchronizeFolder('missing-root');
    setImmediate(() => { eventLoopTurnObserved = true; });
    const report = await sync;
    expect(eventLoopTurnObserved).toBe(true);
    expect(report).toEqual({ discovered: 0, offline: 10_000 });
    expect(catalog.listFolders()[0]?.offlineCount).toBe(10_000);
    catalog.close();
  }, 20_000);

  it('invalidates cached totals after local and external catalog writes', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-count-cache-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const catalog = new CatalogService(databasePath);
    const writer = new DatabaseSync(databasePath);
    writer.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('folder-count', '/fixture/count', 'Count', 1);
    const insert = writer.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES (?, 'folder-count', ?, ?, '.jpg', 1, 1, 1)`);
    insert.run('one', '/fixture/count/one.jpg', 'one.jpg');
    expect(catalog.listAssetPage({ folderId: 'folder-count' }).totalCount).toBe(1);
    expect(catalog.listAssetPage({ folderId: 'folder-count' }).totalCount).toBe(1);
    insert.run('two', '/fixture/count/two.jpg', 'two.jpg');
    expect(catalog.listAssetPage({ folderId: 'folder-count' }).totalCount).toBe(2);
    writer.close();
    catalog.updateMetadata({ assetIds: ['one'], rating: 5 });
    expect(catalog.listAssetPage({ folderId: 'folder-count', minimumRating: 5 }).totalCount).toBe(1);
    catalog.updateMetadata({ assetIds: ['two'], rating: 5 });
    expect(catalog.listAssetPage({ folderId: 'folder-count', minimumRating: 5 }).totalCount).toBe(2);
    catalog.close();
  });

  it('migrates existing catalogs to indexed browsing without losing assets', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-browse-migration-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    new CatalogService(databasePath).close();
    const database = new DatabaseSync(databasePath);
    database.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('folder-existing', '/fixture/existing', 'Existing', 1);
    database.prepare(`INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES ('existing', 'folder-existing', '/fixture/existing/existing.jpg', 'existing.jpg', '.jpg', 1, 1, 1)`).run();
    for (const row of database.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'assets_browse_%'").all() as { name: string }[]) {
      database.exec(`DROP INDEX ${row.name}`);
    }
    database.exec('PRAGMA user_version = 11');
    database.close();

    const migrated = new CatalogService(databasePath);
    expect(migrated.listAssetPage({ folderId: 'folder-existing', sortBy: 'fileName' }).items.map((asset) => asset.id))
      .toEqual(['existing']);
    migrated.close();
    const verified = new DatabaseSync(databasePath);
    expect(verified.prepare('PRAGMA user_version').get()).toEqual({ user_version: 18 });
    expect((verified.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'index' AND name LIKE 'assets_browse_%'").get() as { count: number }).count).toBe(16);
    verified.close();
  });

  it.skipIf(process.env.CATALOG_MILLION_BENCH !== '1')('benchmarks a 1,000,000 asset root on demand', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-million-catalog-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    new CatalogService(databasePath).close();
    const database = new DatabaseSync(databasePath);
    database.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('folder-million', '/fixture/million', 'Million', 1);
    const insert = database.prepare(`
      INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at)
      VALUES (?, 'folder-million', ?, ?, '.jpg', 1, ?, 1)
    `);
    database.exec('BEGIN IMMEDIATE');
    for (let index = 0; index < 1_000_000; index += 1) {
      const id = `asset-${String(index).padStart(7, '0')}`;
      insert.run(id, `/fixture/million/${id}.jpg`, `${id}.jpg`, Math.floor(index / 5));
    }
    database.exec('COMMIT');
    database.close();

    const catalog = new CatalogService(databasePath);
    const measurements = (['fileName', 'rating', 'modifiedAt'] as const).map((sortBy) => {
      const startedAt = performance.now();
      const page = catalog.listAssetPage({ folderId: 'folder-million', sortBy, limit: 200 });
      const firstPageMs = Math.round(performance.now() - startedAt);
      const nextStartedAt = performance.now();
      const nextPage = catalog.listAssetPage({ folderId: 'folder-million', sortBy, cursor: page.nextCursor, totalCountHint: page.totalCount, limit: 200 });
      return { sortBy, firstPageMs, nextPageMs: Math.round(performance.now() - nextStartedAt), count: page.items.length, nextCount: nextPage.items.length, total: page.totalCount };
    });
    const positioned = (['fileName', 'rating', 'modifiedAt'] as const).flatMap((sortBy) => [0, 500_000, 990_000].map((offset) => {
      const startedAt = performance.now();
      const page = catalog.listAssetPage({ folderId: 'folder-million', sortBy, offset, limit: 200 });
      return { sortBy, offset, milliseconds: Math.round(performance.now() - startedAt), count: page.items.length, total: page.totalCount };
    }));
    console.info('1m catalog page baseline', { measurements, positioned });
    expect(measurements.every((measurement) => measurement.count === 200 && measurement.nextCount === 200 && measurement.total === 1_000_000)).toBe(true);
    expect(positioned.every((measurement) => measurement.count === 200 && measurement.total === 1_000_000)).toBe(true);
    catalog.close();
  }, 180_000);

  it('summarizes a 100,000 asset root without retaining per-asset rows', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-large-folder-summary-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    new CatalogService(databasePath).close();
    const database = new DatabaseSync(databasePath);
    database.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('folder-summary', '/fixture/summary', 'Summary', 1);
    const insert = database.prepare(`
      INSERT INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at, offline_at)
      VALUES (?, 'folder-summary', ?, ?, '.jpg', 1, 1, 1, ?)
    `);
    database.exec('BEGIN IMMEDIATE');
    for (let index = 0; index < 100_000; index += 1) {
      const id = `summary-${index}`;
      insert.run(id, `/fixture/summary/${id}.jpg`, `${id}.jpg`, index % 10 === 0 ? 1 : null);
    }
    database.exec('COMMIT');
    database.close();

    const catalog = new CatalogService(databasePath);
    const startedAt = performance.now();
    const folders = catalog.listFolders();
    const durationMs = performance.now() - startedAt;
    const cachedStartedAt = performance.now();
    const cachedFolders = catalog.listFolders();
    const cachedDurationMs = performance.now() - cachedStartedAt;
    const pageTimings = (['fileName', 'rating', 'modifiedAt'] as const).map((sortBy) => {
      const start = performance.now();
      const first = catalog.listAssetPage({ folderId: 'folder-summary', sortBy, limit: 200 });
      return { sortBy, milliseconds: Math.round(performance.now() - start), count: first.items.length };
    });
    const firstPage = catalog.listAssetPage({ folderId: 'folder-summary', sortBy: 'modifiedAt', limit: 200 });
    const secondPage = catalog.listAssetPage({ folderId: 'folder-summary', sortBy: 'modifiedAt', cursor: firstPage.nextCursor,
      totalCountHint: firstPage.totalCount, limit: 200 });
    expect(secondPage.totalCount).toBe(firstPage.totalCount);
    expect(new Set([...firstPage.items, ...secondPage.items].map((asset) => asset.id)).size).toBe(400);
    const deepPageTimings = (['fileName', 'rating', 'modifiedAt'] as const).map((sortBy) => {
      const start = performance.now();
      const cursor = { id: 'summary-90000', modifiedAt: 1, sortValue: sortBy === 'fileName' ? 'summary-90000.jpg' : 0 };
      const page = catalog.listAssetPage({ folderId: 'folder-summary', sortBy, cursor, limit: 200 });
      return { sortBy, milliseconds: Math.round(performance.now() - start), count: page.items.length };
    });
    const positionTimings = (['fileName', 'rating', 'modifiedAt'] as const).flatMap((sortBy) => [0, 45_000, 89_000].map((offset) => {
      const start = performance.now();
      const page = catalog.listAssetPage({ folderId: 'folder-summary', sortBy, offset, limit: 200 });
      return { sortBy, offset, milliseconds: Math.round(performance.now() - start), count: page.items.length };
    }));
    console.info('100k catalog baseline', { folderSummaryMs: Math.round(durationMs), cachedFolderSummaryMs: Math.round(cachedDurationMs), pageTimings, deepPageTimings, positionTimings });
    expect(positionTimings.every((measurement) => measurement.count === 200)).toBe(true);
    const planDb = new DatabaseSync(databasePath);
    for (const field of ['name_sort_key', 'rating', 'modified_at'] as const) {
      for (const direction of ['ASC', 'DESC'] as const) {
        for (const folderId of [null, 'folder-summary']) {
          const scope = folderId ? 'AND folder_id = ?' : '';
          const indexField = field === 'name_sort_key' ? 'natural_name' : field === 'rating' ? 'rating' : 'modified';
          const indexName = `assets_browse_${folderId ? '' : 'all_'}${indexField}_${direction.toLowerCase()}_idx`;
          const plan = planDb.prepare(`EXPLAIN QUERY PLAN SELECT id FROM assets INDEXED BY ${indexName} WHERE removed_at IS NULL ${scope} ORDER BY ${field} ${direction}, id ASC LIMIT 201`)
            .all(...(folderId ? [folderId] : [])) as { detail: string }[];
          expect(plan.some((row) => row.detail.includes('USE TEMP B-TREE')), `${field} ${direction} ${folderId ?? 'all'}: ${JSON.stringify(plan)}`).toBe(false);
          expect(plan.some((row) => row.detail.includes('USING INDEX assets_browse_'))).toBe(true);
        }
      }
    }
    planDb.close();
    expect(folders).toEqual([expect.objectContaining({ id: 'folder-summary', assetCount: 100_000, offlineCount: 10_000 })]);
    expect(cachedFolders).toBe(folders);
    expect(durationMs).toBeLessThan(2_000);
    catalog.close();
  }, 30_000);

  it('walks 10,000 deterministic resources without duplicates or offset scans', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-large-catalog-'));
    temporaryDirectories.push(directory);
    const databasePath = path.join(directory, 'catalog.sqlite');
    const migration = new CatalogService(databasePath);
    migration.close();

    const database = new DatabaseSync(databasePath);
    database.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)')
      .run('folder-large', '/fixture/large', 'Large Catalog', 1);
    const insert = database.prepare(`
      INSERT INTO assets (
        id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at
      ) VALUES (?, 'folder-large', ?, ?, '.jpg', 1024, ?, 1)
    `);
    database.exec('BEGIN IMMEDIATE');
    for (let index = 0; index < 10_000; index += 1) {
      const id = `asset-${String(index).padStart(5, '0')}`;
      insert.run(id, `/fixture/large/${id}.jpg`, `${id}.jpg`, 1_000_000 - Math.floor(index / 3));
    }
    database.exec('COMMIT');
    database.close();

    const catalog = new CatalogService(databasePath);
    const startedAt = performance.now();
    const ids = new Set<string>();
    let cursor = null;
    let pageCount = 0;
    do {
      const page = catalog.listAssetPage({ folderId: 'folder-large', cursor, limit: 200 });
      expect(page.items.length).toBeLessThanOrEqual(200);
      page.items.forEach((asset) => ids.add(asset.id));
      cursor = page.nextCursor;
      pageCount += 1;
    } while (cursor);
    const durationMs = performance.now() - startedAt;

    expect(ids.size).toBe(10_000);
    expect(pageCount).toBe(50);
    expect(durationMs).toBeLessThan(2_000);
    catalog.close();
  });
});
