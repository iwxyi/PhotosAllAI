import { createHash, randomUUID } from 'node:crypto';
import { measureCatalogSync, recordCatalogSync } from './catalog-sync-measurement';
import { createReadStream, type Stats } from 'node:fs';
import { lstat, mkdir, opendir, realpath, rename, rmdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { naturalSortKey } from '@photoallisai/domain';

import {
  catalogAlbumSchema,
  photoDevelopAdjustmentsSchema,
  type PhotoDevelopAdjustments,
  catalogAssetSchema,
  catalogAssetPageSchema,
  catalogFolderSchema,
  relinkCatalogFolderResultSchema,
  catalogSmartCollectionSchema,
  saveSmartCollectionInputSchema,
  smartCollectionRuleSchema,
  catalogTagSchema,
  deleteCatalogTagInputSchema,
  listCatalogAssetsInputSchema,
  videoMediaFormats,
  saveCatalogAlbumInputSchema,
  updateCatalogAlbumAssetsInputSchema,
  type CatalogAlbum,
  type CatalogAsset,
  type CatalogAssetPage,
  type CatalogFolder,
  type CatalogFolderNavigation,
  type WorkspaceFolderLocation,
  type WorkspaceSession,
  type MoveCatalogFolderInput,
  type MoveCatalogFolderResult,
  type RelinkCatalogFolderResult,
  type RenameCatalogFolderInput,
  type RenameCatalogFolderResult,
  type CreateCatalogFolderInput,
  type UnregisterCatalogFolderReport,
  unregisterCatalogFolderReportSchema,
  type CatalogSmartCollection,
  type FileDetails,
  type SmartCollectionRule,
  type SaveSmartCollectionInput,
  type CatalogTag,
  type ListCatalogAssetsInput,
  type SaveCatalogAlbumInput,
  type UpdateCatalogAlbumAssetsInput,
  type UpdateCatalogMetadataInput,
  type UpdateCatalogTagsInput,
  updateCatalogTagsInputSchema,
  socialLinkAssetIdsSchema,
  updateSocialLinkInputSchema,
  type CatalogSocialLinks,
  type SocialLink,
  type UpdateSocialLinkInput,
  updateCatalogMetadataInputSchema
} from '@photoallisai/contracts';

import { normalizeSearchText, tokenizeSearchText } from './search-index';
import { isSupportedBrowseMedia } from './media-format-registry';
export { isSupportedImage } from './media-format-registry';

const IGNORED_DIRECTORIES = new Set(['_PhotoAllIsAI', '.git', 'node_modules']);
const IMPORT_BATCH_SIZE = 64;
const IMPORT_BACKGROUND_BATCH_SIZE = 2048;
const IMPORT_STAT_CONCURRENCY = 16;
const RECONCILE_BATCH_SIZE = 256;
const OFFLINE_RECONCILE_BATCH_SIZE = 128;
const COUNT_CACHE_LIMIT = 64;
const EXIF_FIELDS = new Set(['width', 'height', 'cameraMake', 'cameraModel', 'lensMake', 'lensModel', 'city', 'country', 'takenAt', 'exposureSeconds', 'aperture', 'focalLength', 'iso']);
const RAW_EXTENSIONS_SQL = "'.dng', '.cr2', '.cr3', '.nef', '.nrw', '.arw', '.raf', '.rw2', '.orf', '.pef'";
const CAMERA_PREVIEW_EXTENSIONS_SQL = "'.jpg', '.jpeg', '.heic', '.heif', '.tif', '.tiff'";
function sameCameraStem(first: string, second: string): string {
  return `${first}.folder_id = ${second}.folder_id
    AND lower(substr(${first}.path, 1, length(${first}.path) - length(${first}.extension))) =
        lower(substr(${second}.path, 1, length(${second}.path) - length(${second}.extension)))`;
}

function uniqueCameraPair(raw: string, preview: string): string {
  return `NOT EXISTS (
    SELECT 1 FROM assets AS alternate WHERE alternate.removed_at IS NULL AND alternate.offline_at IS NULL
      AND ${sameCameraStem('alternate', raw)}
      AND ((alternate.extension COLLATE NOCASE IN (${RAW_EXTENSIONS_SQL}) AND alternate.id <> ${raw}.id)
        OR (alternate.extension COLLATE NOCASE IN (${CAMERA_PREVIEW_EXTENSIONS_SQL}) AND alternate.id <> ${preview}.id))
  )`;
}

export function cameraPairCondition(source: string, companion: string): string {
  return `${sameCameraStem(companion, source)}
    AND ${source}.removed_at IS NULL AND ${companion}.removed_at IS NULL AND ${companion}.offline_at IS NULL
    AND ((${source}.extension COLLATE NOCASE IN (${CAMERA_PREVIEW_EXTENSIONS_SQL}) AND ${companion}.extension COLLATE NOCASE IN (${RAW_EXTENSIONS_SQL})
          AND ${uniqueCameraPair(companion, source)})
      OR (${source}.extension COLLATE NOCASE IN (${RAW_EXTENSIONS_SQL}) AND ${companion}.extension COLLATE NOCASE IN (${CAMERA_PREVIEW_EXTENSIONS_SQL})
          AND ${uniqueCameraPair(source, companion)}))`;
}

function pairedRawCondition(previewCondition = '1'): string {
  return `assets.extension COLLATE NOCASE IN (${RAW_EXTENSIONS_SQL}) AND EXISTS (
    SELECT 1 FROM assets AS companion
    WHERE companion.removed_at IS NULL AND companion.offline_at IS NULL
      AND companion.extension COLLATE NOCASE IN (${CAMERA_PREVIEW_EXTENSIONS_SQL})
      AND ${sameCameraStem('companion', 'assets')}
      AND ${uniqueCameraPair('assets', 'companion')}
      AND (${previewCondition})
  )`;
}
const pairedRawSql = pairedRawCondition();

function directoryAssetRange(directoryPath: string): [string, string] {
  const prefix = directoryPath.endsWith(path.sep) ? directoryPath : directoryPath + path.sep;
  return [prefix, prefix.slice(0, -1) + String.fromCharCode(path.sep.charCodeAt(0) + 1)];
}

type AssetRow = {
  id: string;
  folder_id: string;
  path: string;
  file_name: string;
  extension: string;
  size_bytes: number;
  modified_at: number;
  rating: number;
  label_color: 'red' | 'yellow' | 'green' | 'blue' | 'purple' | null;
  favorite: number;
  flag: 'picked' | 'rejected' | 'unflagged';
  offline_at: number | null;
  content_hash: string | null;
  width?: number | null;
  height?: number | null;
};

export type RelinkCatalogFolderOperationResult = RelinkCatalogFolderResult & {
  relocations: Array<{
    assetId: string;
    previousPath: string;
    nextPath: string;
    previousFileName: string;
    nextFileName: string;
  }>;
};

export type MoveCatalogFolderOperationResult = MoveCatalogFolderResult & {
  relocations: Array<{ assetId: string; previousPath: string; nextPath: string; previousFileName: string; nextFileName: string }>;
};

function stableFolderId(folderPath: string): string {
  return createHash('sha256').update(folderPath).digest('hex').slice(0, 32);
}

function normalizePathKey(value: string, separator: string): string {
  return value.split(separator).map((part) => part.normalize('NFC').toLocaleLowerCase('en-US')).join('/');
}

function hashDirectoryId(hash: typeof createHash, separator: string, rootId: string, relativePath: string): string {
  return hash('sha256').update(`${rootId}\0${normalizePathKey(relativePath, separator)}`).digest('hex').slice(0, 32);
}

function stableDirectoryId(rootId: string, relativePath: string): string {
  return hashDirectoryId(createHash, path.sep, rootId, relativePath);
}

async function* walkImages(root: string, strict = false, onDirectory?: (path: string, empty: boolean) => void): AsyncGenerator<string> {
  const directories = [root];

  while (directories.length > 0) {
    const current = directories.pop();
    if (!current) continue;

    let directory;
    try {
      directory = await opendir(current);
    } catch (error) {
      // A directory can disappear after its parent was already enumerated.
      const code = (error as NodeJS.ErrnoException).code;
      if (strict && (current === root || (code !== 'ENOENT' && code !== 'ENOTDIR'))) throw error;
      continue;
    }

    let empty = true;
    for await (const entry of directory) {
      if (entry.name.startsWith('.')) continue;
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name)) {
        empty = false;
        directories.push(entryPath);
      } else if (entry.isFile() && isSupportedBrowseMedia(entry.name)) {
        empty = false;
        yield entryPath;
      }
    }
    onDirectory?.(current, empty);
  }
}

type FolderScanControl = { signal: AbortSignal; reconcileSince?: number; checkpoint: () => Promise<void> };
type FolderSyncResult = { discovered: number; offline: number };

type WorkflowCatalogMember = Pick<CatalogAsset, 'id' | 'folderId' | 'fileName' | 'relativePath'>;
type WorkflowSourcePage<T> = { items: T[]; nextCursor: CatalogAssetPage['nextCursor'] };

type AssetCountQuery = {
  key: string;
  version: string;
  membershipOnly: boolean;
  sql: string;
  values: Array<string | number>;
};


type FolderDirectory = { rootId: string; rootPath: string; relativePath: string };
type FolderTreeSnapshot = { folders: CatalogFolder[]; lookup: Map<string, FolderDirectory> };

type DimensionVisibility = boolean | 'pending';

function dimensionSnapshotMode(visibility: DimensionVisibility): number {
  return visibility === 'pending' ? 4 : Number(visibility) * 2;
}

function rejectedDimensionsCondition(): string {
  return `assets.extension COLLATE NOCASE NOT IN ('.mp4', '.m4v', '.mov', '.webm') AND EXISTS (
    SELECT 1 FROM asset_exif WHERE asset_exif.asset_id = assets.id
      AND asset_exif.source_size = assets.size_bytes AND asset_exif.source_modified_at = assets.modified_at
      AND (asset_exif.dimension_version <> 1 OR COALESCE(asset_exif.width, 0) <= 0 OR COALESCE(asset_exif.height, 0) <= 0)
  )`;
}

function folderDimensionCondition(visibility: DimensionVisibility): string {
  if (visibility === 'pending') return `AND NOT (${rejectedDimensionsCondition()})`;
  if (!visibility) return '';
  return `AND EXISTS (SELECT 1 FROM asset_exif WHERE asset_exif.asset_id = assets.id
    AND asset_exif.source_size = assets.size_bytes AND asset_exif.source_modified_at = assets.modified_at
    AND asset_exif.width > 0 AND asset_exif.height > 0)`;
}


function buildFolderTree(database: DatabaseSync, path: typeof import('node:path'), stableDirectoryId: (rootId: string, relativePath: string) => string, visibility: DimensionVisibility): FolderTreeSnapshot {
  const roots = database.prepare(`
    SELECT id, path, name FROM folders WHERE removed_at IS NULL
    ORDER BY name COLLATE NOCASE ASC, id ASC
  `).all() as { id: string; path: string; name: string }[];
  // The active-assets index only constrains removed_at. On a cold database
  // SQLite can otherwise walk every active asset once per associated root.
  const paths = database.prepare(`SELECT assets.path, assets.offline_at FROM assets INDEXED BY assets_count_path_idx
    WHERE assets.path >= ? AND assets.path < ? AND assets.removed_at IS NULL ${folderDimensionCondition(visibility)}`);
  const createdDirectories = database.prepare('SELECT path FROM created_directories WHERE root_id = ?');
  const result: CatalogFolder[] = [];
  const lookup = new Map<string, { rootId: string; rootPath: string; relativePath: string }>();
  for (const root of roots) {
    lookup.set(root.id, { rootId: root.id, rootPath: root.path, relativePath: '' });
    const rootFolder: CatalogFolder = { id: root.id, name: root.name, assetCount: 0, offlineCount: 0, parentId: null, rootId: root.id, depth: 0, isRoot: true };
    result.push(rootFolder);
    const directories = new Map<string, { assetCount: number; offlineCount: number }>();
    for (const item of createdDirectories.all(root.id) as { path: string }[]) {
      let relative = path.relative(root.path, item.path);
      while (relative && relative !== '.' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
        directories.set(relative, { assetCount: 0, offlineCount: 0 });
        relative = path.dirname(relative);
      }
    }
    const directCounts = new Map<string, { assetCount: number; offlineCount: number }>();
    const prefix = root.path.endsWith(path.sep) ? root.path : root.path + path.sep;
    for (const asset of paths.iterate(prefix, prefix.slice(0, -1) + String.fromCharCode(path.sep.charCodeAt(0) + 1)) as Iterable<{ path: string; offline_at: number | null }>) {
      rootFolder.assetCount += 1;
      if (asset.offline_at !== null) rootFolder.offlineCount += 1;
      const parent = path.dirname(asset.path);
      const counts = directCounts.get(parent) ?? { assetCount: 0, offlineCount: 0 };
      counts.assetCount += 1;
      if (asset.offline_at !== null) counts.offlineCount += 1;
      directCounts.set(parent, counts);
    }
    for (const [parent, direct] of directCounts) {
      for (let relative = path.relative(root.path, parent); relative && relative !== '.' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); relative = path.dirname(relative)) {
        const counts = directories.get(relative) ?? { assetCount: 0, offlineCount: 0 };
        counts.assetCount += direct.assetCount;
        counts.offlineCount += direct.offlineCount;
        directories.set(relative, counts);
      }
    }
    for (const [relativePath, counts] of [...directories].sort(([left], [right]) => left.localeCompare(right))) {
      const parentPath = path.dirname(relativePath);
      const directoryId = stableDirectoryId(root.id, relativePath);
      lookup.set(directoryId, { rootId: root.id, rootPath: root.path, relativePath });
      result.push({
        id: directoryId,
        name: path.basename(relativePath),
        assetCount: counts.assetCount,
        offlineCount: counts.offlineCount,
        parentId: parentPath === '.' ? root.id : stableDirectoryId(root.id, parentPath),
        rootId: root.id,
        depth: relativePath.split(path.sep).length,
        isRoot: false
      });
    }
  }
  return { folders: result, lookup };
}

function mergeFolderTree(database: DatabaseSync, path: typeof import('node:path'), visibility: DimensionVisibility, pairedRawSql: string, folders: CatalogFolder[], lookup: Map<string, FolderDirectory>): CatalogFolder[] {
  const reductions = new Map<string, { total: number; offline: number }>();
  const idsByPath = new Map<string, string[]>();
  for (const folder of folders) {
    const directory = lookup.get(folder.id)!;
    const folderPath = path.join(directory.rootPath, directory.relativePath);
    const ids = idsByPath.get(folderPath) ?? [];
    ids.push(folder.id);
    idsByPath.set(folderPath, ids);
  }
  const pairedByDirectory = new Map<string, { total: number; offline: number }>();
  const paired = database.prepare(`SELECT assets.path, assets.offline_at FROM assets
    WHERE assets.removed_at IS NULL AND ${pairedRawSql} ${folderDimensionCondition(visibility)}`);
  for (const asset of paired.iterate() as Iterable<{ path: string; offline_at: number | null }>) {
    const parent = path.dirname(asset.path);
    const count = pairedByDirectory.get(parent) ?? { total: 0, offline: 0 };
    count.total += 1;
    if (asset.offline_at !== null) count.offline += 1;
    pairedByDirectory.set(parent, count);
  }
  for (const [directory, pairedCount] of pairedByDirectory) {
    let currentPath = directory;
    while (true) {
      for (const id of idsByPath.get(currentPath) ?? []) {
        const count = reductions.get(id) ?? { total: 0, offline: 0 };
        count.total += pairedCount.total;
        count.offline += pairedCount.offline;
        reductions.set(id, count);
      }
      const parentPath = path.dirname(currentPath);
      if (parentPath === currentPath) break;
      currentPath = parentPath;
    }
  }
  return folders.map((folder) => ({ ...folder, assetCount: folder.assetCount - (reductions.get(folder.id)?.total ?? 0), offlineCount: folder.offlineCount - (reductions.get(folder.id)?.offline ?? 0) }));
}

export class CatalogService {
  readonly #database: DatabaseSync;
  readonly #databasePath: string;
  readonly #pendingExternalDirectoryMoves = new Set<string>();
  readonly #externalFolderRelocations = new Map<string, string>();
  readonly #visibility: DimensionVisibility;
  readonly #countCache = new Map<string, number>();
  readonly #deferredAssetCounts = new Map<string, AssetCountQuery>();
  readonly #assetCountsInFlight = new Map<string, Promise<number | null>>();
  #countPending = 0;
  #countTail: Promise<unknown> = Promise.resolve();
  #smartCollectionCounts: { key: string; pending: Promise<CatalogSmartCollection[]> } | null = null;
  #countWorker: Worker | null = null;
  #folderSnapshotWorker: Worker | null = null;
  #folderSnapshotPending: Promise<void> | null = null;
  readonly #renamedFolderIds = new Set<string>();
  #closed = false;
  #folderCache: CatalogFolder[] | null = null;
  #folderCacheVersion = 0;
  #mergedFolderCache: CatalogFolder[] | null = null;
  #mergedFolderCacheVersion = 0;
  #folderNavigationPrepared = false;
  readonly #startupFolderLocations = new Map<string, WorkspaceFolderLocation>();
  #directoryLookup = new Map<string, { rootId: string; rootPath: string; relativePath: string }>();
  #externalRelocations: RelinkCatalogFolderOperationResult['relocations'] = [];
  #deferredNameSortBackfill: (() => void) | null = null;
  #nameSortBackfillWorker: Worker | null = null;
  #workflowCacheChanges = 0;
  #developEditChanges = 0;

  constructor(databasePath: string, visibility: DimensionVisibility = false, private readonly backgroundImporter = false) {
    this.#databasePath = databasePath;
    this.#database = new DatabaseSync(databasePath);
    this.#visibility = visibility;
    this.#database.function('smart_regexp', (pattern: unknown, candidate: unknown) =>
      typeof pattern === 'string' && typeof candidate === 'string' && validateSmartRegex(pattern).test(candidate) ? 1 : 0);
    this.#database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    if (backgroundImporter) {
      // The foreground connection keeps its default cache and checkpoint policy.
      this.#database.exec('PRAGMA cache_size = -16384; PRAGMA wal_autocheckpoint = 8192');
    }
    this.#migrate();
    this.#database.exec(`CREATE INDEX IF NOT EXISTS assets_pair_lookup_idx ON assets(
      folder_id, lower(substr(path, 1, length(path) - length(extension)))
    ) WHERE removed_at IS NULL;
    CREATE INDEX IF NOT EXISTS assets_missing_name_sort_key_path_idx ON assets(path)
      WHERE removed_at IS NULL AND name_sort_key IS NULL;
    CREATE INDEX IF NOT EXISTS assets_count_folder_idx ON assets(folder_id, offline_at)
      WHERE removed_at IS NULL;
    CREATE INDEX IF NOT EXISTS assets_count_path_idx ON assets(path, offline_at)
      WHERE removed_at IS NULL`);
    this.#database.exec(`CREATE TABLE IF NOT EXISTS file_workflow_projection_cache (
      cache_key TEXT NOT NULL, ordinal INTEGER NOT NULL, asset_id TEXT NOT NULL,
      asset_json TEXT NOT NULL, status_json TEXT NOT NULL,
      PRIMARY KEY(cache_key, ordinal), UNIQUE(cache_key, asset_id)
    );
    CREATE INDEX IF NOT EXISTS file_workflow_projection_asset_idx ON file_workflow_projection_cache(cache_key, asset_id);`);
    this.#database.exec('CREATE TABLE IF NOT EXISTS file_workflow_projection_state (cache_key TEXT PRIMARY KEY, total_count INTEGER NOT NULL, status_json TEXT NOT NULL)');
  }

  #migrate(): void {
    const version = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version.user_version < 1) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS folders (
          id TEXT PRIMARY KEY,
          path TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          imported_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS assets (
          id TEXT PRIMARY KEY,
          folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
          path TEXT NOT NULL UNIQUE,
          file_name TEXT NOT NULL,
          extension TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          modified_at INTEGER NOT NULL,
          imported_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS assets_folder_id_idx ON assets(folder_id);
        CREATE INDEX IF NOT EXISTS assets_modified_at_idx ON assets(modified_at DESC);
        PRAGMA user_version = 1;
        COMMIT;
      `);
    }
    const current = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (current.user_version < 2) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE assets ADD COLUMN rating INTEGER NOT NULL DEFAULT 0 CHECK(rating BETWEEN 0 AND 5);
        ALTER TABLE assets ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0, 1));
        PRAGMA user_version = 2;
        COMMIT;
      `);
    }
    const metadataVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (metadataVersion.user_version < 3) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS asset_search (
          asset_id TEXT PRIMARY KEY,
          normalized_content TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS asset_search_tokens (
          asset_id TEXT NOT NULL,
          token TEXT NOT NULL,
          PRIMARY KEY (asset_id, token)
        );
        CREATE INDEX IF NOT EXISTS asset_search_token_idx ON asset_search_tokens(token, asset_id);
        PRAGMA user_version = 3;
        COMMIT;
      `);
    }
    const searchVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (searchVersion.user_version < 4) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS tags (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          normalized_name TEXT NOT NULL UNIQUE
        );
        CREATE TABLE IF NOT EXISTS asset_tags (
          asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
          tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (asset_id, tag_id)
        );
        CREATE INDEX IF NOT EXISTS asset_tags_tag_idx ON asset_tags(tag_id, asset_id);
        PRAGMA user_version = 4;
        COMMIT;
      `);
    }
    const removalVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (removalVersion.user_version < 5) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE assets ADD COLUMN removed_at INTEGER;
        ALTER TABLE assets ADD COLUMN trashed_at INTEGER;
        CREATE INDEX assets_active_folder_idx ON assets(removed_at, folder_id);
        PRAGMA user_version = 5;
        COMMIT;
      `);
    }
    const albumVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (albumVersion.user_version < 6) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE albums (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          normalized_name TEXT NOT NULL UNIQUE,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE album_assets (
          album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
          asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
          added_at INTEGER NOT NULL,
          PRIMARY KEY (album_id, asset_id)
        );
        CREATE INDEX album_assets_asset_idx ON album_assets(asset_id, album_id);
        PRAGMA user_version = 6;
        COMMIT;
      `);
    }
    const offlineVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (offlineVersion.user_version < 7) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE assets ADD COLUMN offline_at INTEGER;
        CREATE INDEX assets_offline_idx ON assets(offline_at, folder_id);
        PRAGMA user_version = 7;
        COMMIT;
      `);
    }
    const contentHashVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (contentHashVersion.user_version < 8) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE assets ADD COLUMN content_hash TEXT CHECK(content_hash IS NULL OR length(content_hash) = 64);
        CREATE INDEX assets_content_hash_idx ON assets(content_hash) WHERE content_hash IS NOT NULL;
        PRAGMA user_version = 8;
        COMMIT;
      `);
    }
    const folderRemovalVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (folderRemovalVersion.user_version < 9) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE folders ADD COLUMN removed_at INTEGER;
        CREATE INDEX folders_active_idx ON folders(removed_at, name);
        PRAGMA user_version = 9;
        COMMIT;
      `);
    }
    const labelColorVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (labelColorVersion.user_version < 10) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE assets ADD COLUMN label_color TEXT CHECK(label_color IS NULL OR label_color IN ('red', 'yellow', 'green', 'blue', 'purple'));
        PRAGMA user_version = 10;
        COMMIT;
      `);
    }
    const flagVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (flagVersion.user_version < 11) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE assets ADD COLUMN flag TEXT NOT NULL DEFAULT 'unflagged' CHECK(flag IN ('picked', 'rejected', 'unflagged'));
        PRAGMA user_version = 11;
        COMMIT;
      `);
    }
    const browseIndexVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (browseIndexVersion.user_version < 12) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        CREATE INDEX assets_browse_name_asc_idx ON assets(folder_id, file_name COLLATE NOCASE ASC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_name_desc_idx ON assets(folder_id, file_name COLLATE NOCASE DESC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_rating_asc_idx ON assets(folder_id, rating ASC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_rating_desc_idx ON assets(folder_id, rating DESC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_modified_asc_idx ON assets(folder_id, modified_at ASC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_modified_desc_idx ON assets(folder_id, modified_at DESC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_all_name_asc_idx ON assets(file_name COLLATE NOCASE ASC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_all_name_desc_idx ON assets(file_name COLLATE NOCASE DESC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_all_rating_asc_idx ON assets(rating ASC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_all_rating_desc_idx ON assets(rating DESC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_all_modified_asc_idx ON assets(modified_at ASC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX assets_browse_all_modified_desc_idx ON assets(modified_at DESC, id ASC) WHERE removed_at IS NULL;
        PRAGMA user_version = 12;
        COMMIT;
      `);
    }
    const smartVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    const hadSmartCollections = this.#tableExists('smart_collections');
    if (smartVersion.user_version < 13 || !hadSmartCollections) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS smart_collections (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, rule_json TEXT NOT NULL,
          is_default INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
        );
        ${smartVersion.user_version < 13 ? 'PRAGMA user_version = 13;' : ''}
        COMMIT;
      `);
      if (!hadSmartCollections) this.#seedDefaultSmartCollections();
    }
    const exifVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (exifVersion.user_version < 14 || !this.#tableExists('asset_exif')) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS asset_exif (
          asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
          source_size INTEGER NOT NULL, source_modified_at INTEGER NOT NULL,
          width REAL, height REAL, dimension_version INTEGER NOT NULL DEFAULT 0,
          camera_make TEXT, camera_model TEXT,
          lens_make TEXT, lens_model TEXT, city TEXT, country TEXT,
          taken_at INTEGER, exposure_seconds REAL, aperture REAL, focal_length REAL, iso REAL
        );
        CREATE INDEX IF NOT EXISTS asset_exif_camera_idx ON asset_exif(camera_make, camera_model);
        CREATE INDEX IF NOT EXISTS asset_exif_taken_idx ON asset_exif(taken_at);
        CREATE INDEX IF NOT EXISTS asset_exif_iso_idx ON asset_exif(iso);
        ${exifVersion.user_version < 14 ? 'PRAGMA user_version = 14;' : ''}
        COMMIT;
      `);
    }
    const naturalSortVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    if (naturalSortVersion.user_version < 15) {
      const hasSortKey = (this.#database.prepare('PRAGMA table_info(assets)').all() as Array<{ name: string }>).some((column) => column.name === 'name_sort_key');
      this.#database.exec(`
        BEGIN IMMEDIATE;
        ${hasSortKey ? '' : 'ALTER TABLE assets ADD COLUMN name_sort_key TEXT;'}
        CREATE INDEX IF NOT EXISTS assets_browse_natural_name_asc_idx ON assets(folder_id, name_sort_key ASC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX IF NOT EXISTS assets_browse_natural_name_desc_idx ON assets(folder_id, name_sort_key DESC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX IF NOT EXISTS assets_browse_all_natural_name_asc_idx ON assets(name_sort_key ASC, id ASC) WHERE removed_at IS NULL;
        CREATE INDEX IF NOT EXISTS assets_browse_all_natural_name_desc_idx ON assets(name_sort_key DESC, id ASC) WHERE removed_at IS NULL;
        PRAGMA user_version = 15;
        COMMIT;
      `);
    }
    const dimensionVersion = this.#database.prepare('PRAGMA user_version').get() as { user_version: number };
    const hasDimensionVersion = (this.#database.prepare('PRAGMA table_info(asset_exif)').all() as Array<{ name: string }>).some((column) => column.name === 'dimension_version');
    if (dimensionVersion.user_version < 16 || !hasDimensionVersion) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        ${hasDimensionVersion ? '' : 'ALTER TABLE asset_exif ADD COLUMN dimension_version INTEGER NOT NULL DEFAULT 0;'}
        ${dimensionVersion.user_version < 16 ? 'PRAGMA user_version = 16;' : ''}
        COMMIT;
      `);
    }
    if (dimensionVersion.user_version < 17) {
      this.#database.exec(`
        BEGIN IMMEDIATE;
        UPDATE asset_exif SET dimension_version = 0
        WHERE asset_id IN (SELECT id FROM assets WHERE lower(extension) IN ('mp4', 'm4v', 'mov', 'webm'));
        PRAGMA user_version = 17;
        COMMIT;
      `);
    }
    if (dimensionVersion.user_version < 18) {
      this.#database.exec('BEGIN IMMEDIATE; DROP TRIGGER IF EXISTS folder_tree_assets_update; PRAGMA user_version = 18; COMMIT');
    }
    this.#ensureCreatedDirectories();
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS catalog_social_platforms (
        platform_key TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS catalog_asset_social_links (
        asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        platform_key TEXT NOT NULL REFERENCES catalog_social_platforms(platform_key),
        url TEXT NOT NULL,
        PRIMARY KEY (asset_id, platform_key, url)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS temporary_social_links (
        source_path TEXT NOT NULL,
        platform_key TEXT NOT NULL REFERENCES catalog_social_platforms(platform_key),
        url TEXT NOT NULL,
        PRIMARY KEY (source_path, platform_key, url)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS photo_develop_edits (
        asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
        adjustments_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS temporary_photo_develop_edits (
        source_path TEXT PRIMARY KEY,
        adjustments_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflow_membership_revision (id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO workflow_membership_revision (id, revision) VALUES (1, 0);
      CREATE TRIGGER IF NOT EXISTS workflow_membership_asset_update AFTER UPDATE OF file_name, extension, size_bytes, modified_at ON assets
      WHEN OLD.file_name IS NOT NEW.file_name OR OLD.extension IS NOT NEW.extension OR OLD.size_bytes IS NOT NEW.size_bytes OR OLD.modified_at IS NOT NEW.modified_at BEGIN
        UPDATE workflow_membership_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS workflow_membership_exif_insert AFTER INSERT ON asset_exif BEGIN
        UPDATE workflow_membership_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS workflow_membership_exif_update AFTER UPDATE OF source_size, source_modified_at, width, height, dimension_version ON asset_exif
      WHEN OLD.source_size IS NOT NEW.source_size OR OLD.source_modified_at IS NOT NEW.source_modified_at
        OR (OLD.width > 0) IS NOT (NEW.width > 0) OR (OLD.height > 0) IS NOT (NEW.height > 0) OR OLD.dimension_version IS NOT NEW.dimension_version BEGIN
        UPDATE workflow_membership_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS workflow_membership_exif_delete AFTER DELETE ON asset_exif BEGIN
        UPDATE workflow_membership_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS workflow_membership_album_insert AFTER INSERT ON album_assets BEGIN
        UPDATE workflow_membership_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS workflow_membership_album_delete AFTER DELETE ON album_assets BEGIN
        UPDATE workflow_membership_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS workflow_membership_album_update AFTER UPDATE OF album_id, asset_id ON album_assets
      WHEN OLD.album_id IS NOT NEW.album_id OR OLD.asset_id IS NOT NEW.asset_id BEGIN
        UPDATE workflow_membership_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TABLE IF NOT EXISTS folder_tree_revision (id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO folder_tree_revision (id, revision) VALUES (1, 0);
      CREATE TRIGGER IF NOT EXISTS folder_tree_assets_insert AFTER INSERT ON assets BEGIN
        UPDATE folder_tree_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS folder_tree_assets_delete AFTER DELETE ON assets BEGIN
        UPDATE folder_tree_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS folder_tree_assets_update AFTER UPDATE OF folder_id, path, removed_at, offline_at, extension, size_bytes, modified_at ON assets
      WHEN OLD.folder_id IS NOT NEW.folder_id OR OLD.path IS NOT NEW.path OR OLD.removed_at IS NOT NEW.removed_at
        OR OLD.offline_at IS NOT NEW.offline_at OR OLD.extension IS NOT NEW.extension
        OR OLD.size_bytes IS NOT NEW.size_bytes OR OLD.modified_at IS NOT NEW.modified_at BEGIN
        UPDATE folder_tree_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS folder_tree_folders_insert AFTER INSERT ON folders BEGIN
        UPDATE folder_tree_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS folder_tree_folders_delete AFTER DELETE ON folders BEGIN
        UPDATE folder_tree_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS folder_tree_folders_update AFTER UPDATE OF path, name, removed_at ON folders
      WHEN OLD.path IS NOT NEW.path OR OLD.name IS NOT NEW.name OR OLD.removed_at IS NOT NEW.removed_at BEGIN
        UPDATE folder_tree_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS folder_tree_created_insert AFTER INSERT ON created_directories BEGIN
        UPDATE folder_tree_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS folder_tree_created_delete AFTER DELETE ON created_directories BEGIN
        UPDATE folder_tree_revision SET revision = revision + 1 WHERE id = 1;
      END;
    `);
    const snapshotSchema = this.#database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'folder_tree_snapshot'").get() as { sql: string } | undefined;
    const snapshotStateSchema = this.#database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'folder_tree_snapshot_state'").get() as { sql: string } | undefined;
    const snapshotTables = `
      CREATE TABLE IF NOT EXISTS folder_tree_snapshot_state (
        mode INTEGER PRIMARY KEY CHECK(mode BETWEEN 0 AND 5), revision INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS folder_tree_snapshot (
        mode INTEGER NOT NULL CHECK(mode BETWEEN 0 AND 5), id TEXT NOT NULL,
        parent_id TEXT, root_id TEXT NOT NULL, root_path TEXT NOT NULL,
        relative_path TEXT NOT NULL, name TEXT NOT NULL, depth INTEGER NOT NULL,
        asset_count INTEGER NOT NULL, offline_count INTEGER NOT NULL,
        is_root INTEGER NOT NULL CHECK(is_root IN (0, 1)), ordinal INTEGER NOT NULL,
        PRIMARY KEY (mode, id)
      );
      CREATE INDEX IF NOT EXISTS folder_tree_snapshot_children_idx
        ON folder_tree_snapshot(mode, parent_id, name);
    `;
    const hasLegacySnapshot = snapshotSchema?.sql.includes('ordinal INTEGER NOT NULL')
      && snapshotSchema.sql.includes('mode BETWEEN 0 AND 3') && snapshotStateSchema?.sql.includes('mode BETWEEN 0 AND 3');
    const incompatible = (snapshotSchema && (!snapshotSchema.sql.includes('ordinal INTEGER NOT NULL') || !snapshotSchema.sql.includes('mode BETWEEN 0 AND 5')))
      || (snapshotStateSchema && !snapshotStateSchema.sql.includes('mode BETWEEN 0 AND 5'));
    if (!incompatible) {
      this.#database.exec(snapshotTables);
      return;
    }
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      if (hasLegacySnapshot) {
        this.#database.exec(`
          DROP INDEX IF EXISTS folder_tree_snapshot_children_idx;
          ALTER TABLE folder_tree_snapshot RENAME TO previous_folder_tree;
          ALTER TABLE folder_tree_snapshot_state RENAME TO previous_folder_tree_state;
          ${snapshotTables}
          INSERT INTO folder_tree_snapshot SELECT * FROM previous_folder_tree;
          INSERT INTO folder_tree_snapshot_state SELECT * FROM previous_folder_tree_state;
          INSERT INTO folder_tree_snapshot
            SELECT mode + 2, id, parent_id, root_id, root_path, relative_path, name, depth, asset_count, offline_count, is_root, ordinal
            FROM previous_folder_tree WHERE mode IN (2, 3);
          DROP TABLE previous_folder_tree;
          DROP TABLE previous_folder_tree_state;
        `);
      } else {
        this.#database.exec(`DROP TABLE IF EXISTS folder_tree_snapshot; DROP TABLE IF EXISTS folder_tree_snapshot_state; ${snapshotTables}`);
      }
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  #seedDefaultSmartCollections(): void {
    const defaults: Array<[string, string, SmartCollectionRule['conditions']]> = [
      ['recent', '最近 30 天', [{ field: 'importedWithinDays', operator: 'lte', value: 30 }]],
      ['favorites', '收藏', [{ field: 'favorite', operator: 'eq', value: true }]],
      ['unrated', '未评分', [{ field: 'rating', operator: 'eq', value: 0 }]],
      ['unanalyzed', '等待 AI 分析', [{ field: 'analyzed', operator: 'eq', value: false }]],
      ['generated', '已生成', [{ field: 'generated', operator: 'eq', value: true }]],
      ['to-review', '待审阅', [{ field: 'reviewState', operator: 'eq', value: 'undecided' }]]
    ];
    const insert = this.#database.prepare('INSERT OR IGNORE INTO smart_collections (id, name, rule_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)');
    const now = Date.now();
    for (const [id, name, conditions] of defaults) {
      insert.run(id, name, JSON.stringify({ version: 1, scope: { all: true, favorites: false, folderIds: [], albumIds: [] }, match: 'all', conditions }), now, now);
    }
  }

  close(): void {
    this.#closed = true;
    void this.#countWorker?.terminate();
    void this.#folderSnapshotWorker?.terminate();
    this.#deferredAssetCounts.clear();
    void this.#nameSortBackfillWorker?.terminate();
    this.#nameSortBackfillWorker = null;
    this.#countCache.clear();
    this.#folderCache = null;
    this.#directoryLookup.clear();
    this.#externalRelocations = [];
    this.#database.close();
  }

  #databaseVersion(): string {
    const changes = this.#database.prepare('SELECT total_changes() AS value').get() as { value: number };
    const dataVersion = this.#database.prepare('PRAGMA data_version').get() as { data_version: number };
    return `${changes.value - this.#workflowCacheChanges - this.#developEditChanges}:${dataVersion.data_version}`;
  }

  getPhotoDevelopEdits(assetId: string): PhotoDevelopAdjustments | null {
    const row = this.#database.prepare('SELECT adjustments_json FROM photo_develop_edits WHERE asset_id = ?')
      .get(assetId) as { adjustments_json: string } | undefined;
    if (!row) return null;
    return photoDevelopAdjustmentsSchema.parse(JSON.parse(row.adjustments_json));
  }

  savePhotoDevelopEdits(assetId: string, adjustments: PhotoDevelopAdjustments): void {
    const result = this.#database.prepare(`
      INSERT INTO photo_develop_edits (asset_id, adjustments_json) VALUES (?, ?)
      ON CONFLICT(asset_id) DO UPDATE SET adjustments_json = excluded.adjustments_json
      WHERE photo_develop_edits.adjustments_json <> excluded.adjustments_json
    `).run(assetId, JSON.stringify(adjustments));
    this.#developEditChanges += Number(result.changes);
  }

  writeDevelopEdits(write: () => void): void {
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      write();
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  getTemporaryPhotoDevelopEdits(sourcePath: string): PhotoDevelopAdjustments | null {
    const row = this.#database.prepare('SELECT adjustments_json FROM temporary_photo_develop_edits WHERE source_path = ?')
      .get(sourcePath) as { adjustments_json: string } | undefined;
    return row ? photoDevelopAdjustmentsSchema.parse(JSON.parse(row.adjustments_json)) : null;
  }

  saveTemporaryPhotoDevelopEdits(sourcePath: string, adjustments: PhotoDevelopAdjustments): void {
    const result = this.#database.prepare(`
      INSERT INTO temporary_photo_develop_edits (source_path, adjustments_json) VALUES (?, ?)
      ON CONFLICT(source_path) DO UPDATE SET adjustments_json = excluded.adjustments_json
      WHERE temporary_photo_develop_edits.adjustments_json <> excluded.adjustments_json
    `).run(sourcePath, JSON.stringify(adjustments));
    this.#developEditChanges += Number(result.changes);
  }

  findActiveAssetIdByPath(sourcePath: string): string | null {
    const row = this.#database.prepare('SELECT id FROM assets WHERE path = ? AND removed_at IS NULL')
      .get(sourcePath) as { id: string } | undefined;
    return row?.id ?? null;
  }

  listRawPairIds(assetIds: readonly string[]): string[] {
    const ids = new Set(assetIds);
    const lookup = this.#rawPairLookup();
    for (const assetId of assetIds) {
      for (const row of lookup.all(assetId) as Array<{ id: string }>) ids.add(row.id);
    }
    return [...ids];
  }

  listAssetsWithRawPairs(assetIds: readonly string[]): string[] {
    const lookup = this.#rawPairLookup();
    return assetIds.filter((id) => Boolean(lookup.get(id)));
  }

  listRawSourceIds(assetIds: readonly string[]): string[] {
    const lookup = this.#rawPairLookup();
    const raw = this.#database.prepare(`SELECT id FROM assets WHERE id = ? AND extension COLLATE NOCASE IN (${RAW_EXTENSIONS_SQL})`);
    return assetIds.map((id) => {
      if (raw.get(id)) return id;
      return (lookup.get(id) as { id: string } | undefined)?.id ?? id;
    });
  }

  #rawPairLookup() {
    return this.#database.prepare(`
      SELECT companion.id FROM assets AS source
      JOIN assets AS companion INDEXED BY assets_pair_lookup_idx ON ${cameraPairCondition('source', 'companion')}
      WHERE source.id = ?
      ORDER BY companion.id
    `);
  }

  catalogVersion(): string { return this.#databaseVersion(); }

  workflowMembershipVersion(): string {
    const row = this.#database.prepare('SELECT revision FROM workflow_membership_revision WHERE id = 1').get() as { revision: number };
    return `${this.#folderTreeVersion()}:${row.revision}`;
  }

  readWorkflowProjectionPage(key: string, input: ListCatalogAssetsInput): CatalogAssetPage | null {
    const first = this.#database.prepare('SELECT total_count, status_json FROM file_workflow_projection_state WHERE cache_key = ?').get(key) as { total_count: number; status_json: string } | undefined;
    if (!first) return null;
    const totalCount = first.total_count;
    const limit = input.limit ?? 200;
    const backward = input.cursorDirection === 'before';
    if (backward && !input.cursor) throw new RangeError('A cursor is required for backward catalog paging');
    let start = input.offset ?? 0;
    let boundary = start;
    if (input.cursor) {
      const row = this.#database.prepare('SELECT ordinal FROM file_workflow_projection_cache WHERE cache_key = ? AND asset_id = ?').get(key, input.cursor.id) as { ordinal: number } | undefined;
      if (!row) return { items: [], totalCount, nextCursor: null, workflowStatus: JSON.parse(first.status_json) };
      start = backward ? Math.max(0, row.ordinal - limit) : row.ordinal + 1;
      boundary = backward ? row.ordinal : start;
    }
    const rows = this.#database.prepare(`SELECT asset_json FROM file_workflow_projection_cache WHERE cache_key = ? AND ordinal ${backward ? '<' : '>='} ? ORDER BY ordinal ${backward ? 'DESC' : 'ASC'} LIMIT ?`).all(key, boundary, limit) as Array<{ asset_json: string }>;
    const items = rows.map((row) => JSON.parse(row.asset_json) as CatalogAsset);
    if (backward) items.reverse();
    const edge = backward ? items[0] : items.at(-1);
    const hasMore = backward ? start > 0 : start + items.length < totalCount;
    return { items, totalCount, nextCursor: hasMore && edge ? { id: edge.id, modifiedAt: edge.modifiedAt } : null, workflowStatus: JSON.parse(first.status_json) };
  }

  async saveWorkflowProjection(key: string, items: CatalogAsset[], status: NonNullable<CatalogAssetPage['workflowStatus']>, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const insert = this.#database.prepare('INSERT INTO file_workflow_projection_cache(cache_key, ordinal, asset_id, asset_json, status_json) VALUES (?, ?, ?, ?, ?)');
    const temporaryKey = `${key}:building`;
    const beforeStart = (this.#database.prepare('SELECT total_changes() AS value').get() as { value: number }).value;
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      this.#database.prepare('DELETE FROM file_workflow_projection_cache WHERE cache_key = ?').run(temporaryKey);
      this.#database.exec('COMMIT');
    } catch (error) { this.#database.exec('ROLLBACK'); throw error; }
    const afterStart = (this.#database.prepare('SELECT total_changes() AS value').get() as { value: number }).value;
    this.#workflowCacheChanges += afterStart - beforeStart;
    for (let start = 0; start < items.length; start += 500) {
      const before = (this.#database.prepare('SELECT total_changes() AS value').get() as { value: number }).value;
      this.#database.exec('BEGIN IMMEDIATE');
      try {
        for (let index = start; index < Math.min(items.length, start + 500); index += 1) insert.run(temporaryKey, index, items[index]!.id, JSON.stringify(items[index]), '');
        this.#database.exec('COMMIT');
      } catch (error) { this.#database.exec('ROLLBACK'); throw error; }
      const after = (this.#database.prepare('SELECT total_changes() AS value').get() as { value: number }).value;
      this.#workflowCacheChanges += after - before;
      await yieldToEventLoop();
      signal?.throwIfAborted();
    }
    const beforePublish = (this.#database.prepare('SELECT total_changes() AS value').get() as { value: number }).value;
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      this.#database.prepare('DELETE FROM file_workflow_projection_state').run();
      this.#database.prepare('DELETE FROM file_workflow_projection_cache WHERE cache_key != ?').run(temporaryKey);
      this.#database.prepare('DELETE FROM file_workflow_projection_cache WHERE cache_key = ?').run(key);
      this.#database.prepare('UPDATE file_workflow_projection_cache SET cache_key = ? WHERE cache_key = ?').run(key, temporaryKey);
      this.#database.prepare('INSERT INTO file_workflow_projection_state(cache_key, total_count, status_json) VALUES (?, ?, ?)').run(key, items.length, JSON.stringify(status));
      this.#database.exec('COMMIT');
    } catch (error) { this.#database.exec('ROLLBACK'); throw error; }
    const afterPublish = (this.#database.prepare('SELECT total_changes() AS value').get() as { value: number }).value;
    this.#workflowCacheChanges += afterPublish - beforePublish;
  }

  #folderTreeVersion(): number {
    return (this.#database.prepare('SELECT revision FROM folder_tree_revision WHERE id = 1').get() as { revision: number }).revision;
  }

  #folderPlanningSize(folderId: string): number {
    const cached = this.#folderCache?.find((folder) => folder.id === folderId)?.assetCount;
    if (cached !== undefined) return cached;
    // The sidebar can read snapshot branches without warming the full tree.
    const mode = dimensionSnapshotMode(this.#visibility);
    const row = this.#database.prepare(`
      SELECT asset_count FROM folder_tree_snapshot WHERE mode IN (?, ?) AND id = ? ORDER BY mode LIMIT 1
    `).get(mode, mode + 1, folderId) as { asset_count: number } | undefined;
    return row?.asset_count ?? 0;
  }

  #readFolderSnapshot(version: number, merged = false, updateLookup = true, requireDimensions = this.#visibility): CatalogFolder[] | null {
    const mode = dimensionSnapshotMode(requireDimensions) + Number(merged);
    const state = this.#database.prepare('SELECT revision FROM folder_tree_snapshot_state WHERE mode = ?').get(mode) as { revision: number } | undefined;
    if (state?.revision !== version) return null;
    const rows = this.#database.prepare('SELECT * FROM folder_tree_snapshot WHERE mode = ? ORDER BY ordinal').all(mode) as Array<{
      id: string; parent_id: string | null; root_id: string; root_path: string;
      relative_path: string; name: string; depth: number; asset_count: number;
      offline_count: number; is_root: number;
    }>;
    const lookup = new Map<string, { rootId: string; rootPath: string; relativePath: string }>();
    const folders = rows.map((row) => {
      lookup.set(row.id, { rootId: row.root_id, rootPath: row.root_path, relativePath: row.relative_path });
      return catalogFolderSchema.parse({
        id: row.id, parentId: row.parent_id, rootId: row.root_id,
        name: row.name, depth: row.depth, assetCount: row.asset_count,
        offlineCount: row.offline_count, isRoot: Boolean(row.is_root)
      });
    });
    if (updateLookup) this.#directoryLookup = lookup;
    return folders;
  }

  #saveFolderSnapshot(folders: CatalogFolder[], lookup: Map<string, { rootId: string; rootPath: string; relativePath: string }>, version: number, merged = false, requireDimensions = this.#visibility): void {
    const mode = dimensionSnapshotMode(requireDimensions) + Number(merged);
    const insert = this.#database.prepare('INSERT INTO folder_tree_snapshot (mode, id, parent_id, root_id, root_path, relative_path, name, depth, asset_count, offline_count, is_root, ordinal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      this.#database.prepare('DELETE FROM folder_tree_snapshot WHERE mode = ?').run(mode);
      for (const [ordinal, folder] of folders.entries()) {
        const directory = lookup.get(folder.id)!;
        insert.run(mode, folder.id, folder.parentId, folder.rootId, directory.rootPath, directory.relativePath,
          folder.name, folder.depth, folder.assetCount, folder.offlineCount, Number(folder.isRoot), ordinal);
      }
      this.#database.prepare('INSERT INTO folder_tree_snapshot_state (mode, revision) VALUES (?, ?) ON CONFLICT(mode) DO UPDATE SET revision = excluded.revision').run(mode, version);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  // Called before editing catalog rows, with the file operation's write transaction open.
  // The returned callback publishes count changes in that same transaction.
  prepareFolderAssetChanges(database: DatabaseSync, locations: ReadonlyArray<{ folderId: string; filePath: string }>): () => void {
    const version = database.prepare('SELECT revision FROM folder_tree_revision WHERE id = 1');
    const previous = (version.get() as { revision: number }).revision;
    const modes = (database.prepare('SELECT mode FROM folder_tree_snapshot_state WHERE revision = ?').all(previous) as { mode: number }[]).map(({ mode }) => mode);
    if (modes.length === 0 || locations.length === 0) return () => {};
    const stems = new Map<string, { folderId: string; stem: string }>();
    for (const { folderId, filePath } of locations) {
      const stem = filePath.slice(0, filePath.length - path.extname(filePath).length);
      stems.set(`${folderId}\0${stem}`, { folderId, stem });
    }
    const assets = database.prepare(`
      SELECT assets.id, assets.path, assets.offline_at, (${pairedRawSql}) AS paired, EXISTS (
        SELECT 1 FROM asset_exif WHERE asset_id = assets.id AND source_size = assets.size_bytes
          AND source_modified_at = assets.modified_at AND width > 0 AND height > 0
      ) AS indexed, (${rejectedDimensionsCondition()}) AS rejected
      FROM assets INDEXED BY assets_pair_lookup_idx
      WHERE assets.folder_id = ? AND assets.removed_at IS NULL
        AND lower(substr(assets.path, 1, length(assets.path) - length(assets.extension))) = lower(?)
    `);
    type Contribution = { path: string; offline_at: number | null; paired: number; indexed: number; rejected: number };
    const read = () => {
      const result = new Map<string, Contribution>();
      for (const { folderId, stem } of stems.values()) {
        for (const row of assets.all(folderId, stem) as Array<Contribution & { id: string }>) result.set(row.id, row);
      }
      return result;
    };
    const before = read();
    return () => {
      const current = (version.get() as { revision: number }).revision;
      if (current === previous) return;
      const after = read();
      const roots = database.prepare('SELECT id, path FROM folders WHERE removed_at IS NULL').all() as { id: string; path: string }[];
      const rootIdsByPath = new Map(roots.map(({ id, path: rootPath }) => [rootPath, id]));
      const scopesByParent = new Map<string, Array<{ id: string; directory: FolderDirectory }>>();
      const scopesFor = (parent: string) => {
        const cached = scopesByParent.get(parent);
        if (cached) return cached;
        const scopes: Array<{ id: string; directory: FolderDirectory }> = [];
        // Multiple associated roots can contain the same asset. Resolve their
        // ancestors once per directory for both versions of every RAW/JPEG group.
        for (let rootPath = parent; ; rootPath = path.dirname(rootPath)) {
          const rootId = rootIdsByPath.get(rootPath);
          if (rootId) {
            for (let relativePath = path.relative(rootPath, parent); ; ) {
              const id = relativePath ? stableDirectoryId(rootId, relativePath) : rootId;
              scopes.push({ id, directory: { rootId, rootPath, relativePath } });
              if (!relativePath) break;
              const next = path.dirname(relativePath);
              relativePath = next === '.' ? '' : next;
            }
          }
          if (path.dirname(rootPath) === rootPath) break;
        }
        scopesByParent.set(parent, scopes);
        return scopes;
      };
      const find = database.prepare('SELECT relative_path, asset_count, offline_count FROM folder_tree_snapshot WHERE mode = ? AND id = ?');
      const update = database.prepare('UPDATE folder_tree_snapshot SET asset_count = ?, offline_count = ? WHERE mode = ? AND id = ?');
      const insert = database.prepare(`INSERT INTO folder_tree_snapshot
        (mode, id, parent_id, root_id, root_path, relative_path, name, depth, asset_count, offline_count, is_root, ordinal)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`);
      const remove = database.prepare('DELETE FROM folder_tree_snapshot WHERE mode = ? AND id = ?');
      const created = database.prepare('SELECT 1 FROM created_directories WHERE root_id = ? AND (path = ? OR (path >= ? AND path < ?)) LIMIT 1');
      const fresh = database.prepare('UPDATE folder_tree_snapshot_state SET revision = ? WHERE mode = ? AND revision = ?');
      type Delta = { directory: FolderDirectory; total: number; offline: number; visible: number };
      for (const mode of modes) {
        const deltas = new Map<string, Delta>();
        let ambiguous = false;
        const countRows = (rows: Map<string, Contribution>, direction: number) => {
          for (const row of rows.values()) {
            if ((mode >= 4 && row.rejected) || (mode >= 2 && mode < 4 && !row.indexed)) continue;
            const visible = mode % 2 === 0 || !row.paired ? direction : 0;
            for (const { id, directory } of scopesFor(path.dirname(row.path))) {
              const delta = deltas.get(id) ?? { directory, total: 0, visible: 0, offline: 0 };
              if (delta.directory.relativePath !== directory.relativePath) ambiguous = true;
              delta.total += direction;
              delta.visible += visible;
              if (row.offline_at !== null) delta.offline += visible;
              deltas.set(id, delta);
            }
          }
        };
        countRows(before, -1);
        countRows(after, 1);
        const changes = [...deltas].map(([id, delta]) => ({
          id, ...delta, existing: find.get(mode, id) as { relative_path: string; asset_count: number; offline_count: number } | undefined
        }));
        if (ambiguous || changes.some(({ existing, directory, total, visible, offline }) =>
          (existing ? existing.relative_path !== directory.relativePath : total < 0 || !directory.relativePath)
          || (existing?.asset_count ?? 0) + visible < 0 || (existing?.offline_count ?? 0) + offline < 0)) continue;
        for (const { id, directory, existing, total, visible, offline } of changes) {
          if (!total && !visible && !offline) continue;
          const { rootId, rootPath, relativePath } = directory;
          const assetsAfter = (existing?.asset_count ?? 0) + visible;
          const offlineAfter = (existing?.offline_count ?? 0) + offline;
          if (existing) {
            if (relativePath && total < 0 && assetsAfter === 0) {
              const directoryPath = path.join(rootPath, relativePath);
              // A merged branch can have zero visible photos and still contain indexed originals.
              const hasFiles = database.prepare(`SELECT 1 FROM assets INDEXED BY assets_count_path_idx
                WHERE assets.removed_at IS NULL AND assets.path >= ? AND assets.path < ?
                ${folderDimensionCondition(mode >= 4 ? 'pending' : mode >= 2)} LIMIT 1`).get(...directoryAssetRange(directoryPath));
              if (!hasFiles && !created.get(rootId, directoryPath, ...directoryAssetRange(directoryPath))) {
                remove.run(mode, id);
                continue;
              }
            }
            update.run(assetsAfter, offlineAfter, mode, id);
          } else if (total > 0) {
            const parent = path.dirname(relativePath);
            insert.run(mode, id, parent === '.' ? rootId : stableDirectoryId(rootId, parent), rootId, rootPath,
              relativePath, path.basename(relativePath), relativePath.split(path.sep).length, assetsAfter, offlineAfter);
          }
        }
        fresh.run(current, mode, previous);
      }
    };
  }

  #writeDimensions(assetId: string, hasDimensions: boolean, write: () => void): void {
    const hadDimensions = this.#hasStoredDimensions(assetId);
    const pendingVisibilityChanged = hadDimensions === hasDimensions && this.#visibility === 'pending'
      && Boolean(this.#database.prepare(`
        SELECT 1 FROM assets WHERE id = ? AND extension COLLATE NOCASE NOT IN ('.mp4', '.m4v', '.mov', '.webm')
          AND (${rejectedDimensionsCondition()}) = ?
      `).get(assetId, Number(hasDimensions)));
    if (hadDimensions === hasDimensions && !pendingVisibilityChanged) {
      write();
      return;
    }
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const asset = this.#database.prepare('SELECT folder_id, path FROM assets WHERE id = ? AND removed_at IS NULL').get(assetId) as { folder_id: string; path: string } | undefined;
      const update = asset && this.prepareFolderAssetChanges(this.#database, [{ folderId: asset.folder_id, filePath: asset.path }]);
      const previous = this.#folderTreeVersion();
      write();
      if (asset) {
        this.#database.prepare('UPDATE folder_tree_revision SET revision = revision + 1 WHERE id = 1').run();
        update?.();
        const version = this.#folderTreeVersion();
        if (!this.#visibility && this.#folderCacheVersion === previous) this.#folderCacheVersion = version;
        if (!this.#visibility && this.#mergedFolderCacheVersion === previous) this.#mergedFolderCacheVersion = version;
      }
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  #assetCountVersion(membershipOnly: boolean): string {
    return membershipOnly ? this.workflowMembershipVersion() : this.#databaseVersion();
  }

  #prepareAssetCount(where: string, values: Array<string | number>, indexName?: string, indexedFirst = false, membershipOnly = false): AssetCountQuery {
    const version = this.#assetCountVersion(membershipOnly);
    const from = indexedFirst
      ? `asset_exif indexed_dimensions CROSS JOIN assets INDEXED BY sqlite_autoindex_assets_1
          ON assets.id = indexed_dimensions.asset_id AND indexed_dimensions.source_size = assets.size_bytes
          AND indexed_dimensions.source_modified_at = assets.modified_at AND indexed_dimensions.width > 0
          AND indexed_dimensions.height > 0 AND indexed_dimensions.dimension_version = 1`
      : `assets ${indexName ? `INDEXED BY ${indexName}` : ''}`;
    const sql = `SELECT COUNT(*) AS value FROM ${from} ${where}`;
    return { key: JSON.stringify([membershipOnly, version, sql, values]), version, membershipOnly, sql, values };
  }

  #rememberCount(key: string, count: number): number {
    this.#countCache.delete(key);
    this.#countCache.set(key, count);
    if (this.#countCache.size > COUNT_CACHE_LIMIT) this.#countCache.delete(this.#countCache.keys().next().value!);
    return count;
  }

  #readAssetCount(query: AssetCountQuery): number {
    const cached = this.#countCache.get(query.key);
    return this.#rememberCount(query.key, cached ?? (this.#database.prepare(query.sql).get(...query.values) as { value: number }).value);
  }

  #deferAssetCount(query: AssetCountQuery): string {
    const token = randomUUID();
    this.#deferredAssetCounts.set(token, query);
    if (this.#deferredAssetCounts.size > 32) this.#deferredAssetCounts.delete(this.#deferredAssetCounts.keys().next().value!);
    return token;
  }

  resolveDeferredAssetCount(token: string): Promise<number | null> {
    const query = this.#deferredAssetCounts.get(token);
    this.#deferredAssetCounts.delete(token);
    if (!query || this.#closed) return Promise.resolve(null);
    const existing = this.#assetCountsInFlight.get(query.key);
    if (existing) return existing;
    if (this.#countPending >= 4) return Promise.resolve(null);
    ++this.#countPending;
    const count = this.#countTail.then(async () => {
      if (this.#closed) return null;
      // A changed scope cannot reuse a count from this plan. The caller can
      // repeat with a fresh plan while keeping the already published page.
      if (query.version !== this.#assetCountVersion(query.membershipOnly)) return null;
      const cached = this.#countCache.get(query.key);
      if (cached !== undefined) return cached;
      const value = this.#databasePath === ':memory:' ? (this.#database.prepare(query.sql).get(...query.values) as { value: number }).value
        : await this.#countOnWorker(query);
      if (this.#closed || query.version !== this.#assetCountVersion(query.membershipOnly)) return null;
      return this.#rememberCount(query.key, value);
    });
    this.#countTail = count.catch(() => undefined);
    const pending = count.finally(() => {
      this.#assetCountsInFlight.delete(query.key);
      this.#countPending -= 1;
    });
    this.#assetCountsInFlight.set(query.key, pending);
    return pending;
  }

  async #countOnWorker(query: Pick<AssetCountQuery, 'sql' | 'values'>): Promise<number> {
    const [count] = await this.#countsOnWorker([query]);
    return count!;
  }

  #countsOnWorker(queries: Array<Pick<AssetCountQuery, 'sql' | 'values'>>): Promise<number[]> {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const { DatabaseSync } = require('node:sqlite');
      const started = performance.now();
      const usage = process.threadCpuUsage?.();
      const db = new DatabaseSync(workerData.file, { readOnly: true });
      try {
        db.exec('PRAGMA busy_timeout=5000');
        const validateSmartRegex = (${validateSmartRegex.toString()});
        db.function('smart_regexp', (pattern, candidate) =>
          typeof pattern === 'string' && typeof candidate === 'string' && validateSmartRegex(pattern).test(candidate) ? 1 : 0);
        db.exec('BEGIN');
        const counts = workerData.queries.map(({ sql, values }) => db.prepare(sql).get(...values).value);
        const spent = usage && process.threadCpuUsage(usage);
        parentPort.postMessage({ counts, elapsedMs: performance.now() - started,
          cpuMs: spent ? (spent.user + spent.system) / 1000 : 0 });
      } finally { db.close(); }
    `, { eval: true, workerData: { file: this.#databasePath, queries } });
    this.#countWorker = worker;
    return new Promise<number[]>((resolve, reject) => {
      worker.once('message', (result: { counts: number[]; elapsedMs: number; cpuMs: number }) => {
        recordCatalogSync('asset-count-worker', result.elapsedMs, result.cpuMs);
        resolve(result.counts);
      });
      worker.once('error', reject);
      worker.once('exit', (code) => reject(new Error(`Catalog count worker exited without a result (${code})`)));
    }).finally(() => { if (this.#countWorker === worker) this.#countWorker = null; });
  }

  listAssets(limit = 500): CatalogAsset[] {
    const safeLimit = Math.max(1, Math.min(limit, 1_000));
    const rows = this.#database
      .prepare(`
        SELECT id, folder_id, path, file_name, extension, size_bytes, modified_at, rating, label_color, flag, favorite, offline_at
        FROM assets WHERE removed_at IS NULL
        ORDER BY modified_at DESC, id ASC
        LIMIT ?
      `)
      .all(safeLimit) as AssetRow[];

    return this.#toAssets(rows);
  }

  listLightroomImportAssets(): Array<{ id: string; path: string; fileName: string; rating: number; labelColor: AssetRow['label_color'] }> {
    return this.#database.prepare(`
      SELECT id, path, file_name AS fileName, rating, label_color AS labelColor
      FROM assets WHERE removed_at IS NULL
    `).all() as Array<{ id: string; path: string; fileName: string; rating: number; labelColor: AssetRow['label_color'] }>;
  }

  applyLightroomMetadata(changes: Array<{ id: string; previousRating: number; previousColor: AssetRow['label_color']; rating: number; labelColor: AssetRow['label_color'] }>): { updated: number; skipped: number } {
    const update = this.#database.prepare(`
      UPDATE assets SET rating = ?, label_color = ?
      WHERE id = ? AND removed_at IS NULL AND rating = ? AND label_color IS ?
    `);
    let updated = 0;
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      for (const item of changes) updated += Number(update.run(item.rating, item.labelColor, item.id, item.previousRating, item.previousColor).changes);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    this.#countCache.clear();
    return { updated, skipped: changes.length - updated };
  }

  getStats(): { assets: number; offline: number } {
    const row = this.#database.prepare(`
      SELECT COUNT(*) AS assets, SUM(CASE WHEN offline_at IS NOT NULL THEN 1 ELSE 0 END) AS offline
      FROM assets WHERE removed_at IS NULL
    `).get() as { assets: number; offline: number | null };
    return { assets: row.assets, offline: row.offline ?? 0 };
  }

  deferNameSortBackfill(onComplete: () => void): void {
    this.#deferredNameSortBackfill = onComplete;
  }

  #startNameSortBackfill(): void {
    if (this.#nameSortBackfillWorker) return;
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const { DatabaseSync } = require('node:sqlite');
      const naturalSortKey = (${naturalSortKey.toString()});
      const database = new DatabaseSync(workerData);
      database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000');
      const select = database.prepare('SELECT id, file_name FROM assets INDEXED BY assets_missing_name_sort_key_path_idx WHERE removed_at IS NULL AND name_sort_key IS NULL LIMIT 256');
      const update = database.prepare('UPDATE assets SET name_sort_key = ? WHERE id = ? AND name_sort_key IS NULL');
      function step() {
        try {
          const rows = select.all();
          if (!rows.length) { database.close(); parentPort.postMessage('done'); return; }
          database.exec('BEGIN IMMEDIATE');
          try {
            for (const row of rows) update.run(naturalSortKey(row.file_name), row.id);
            database.exec('COMMIT');
          } catch (error) { database.exec('ROLLBACK'); throw error; }
          setTimeout(step, 10);
        } catch (error) { database.close(); parentPort.postMessage({ error: String(error) }); }
      }
      step();
    `, { eval: true, workerData: this.#databasePath });
    this.#nameSortBackfillWorker = worker;
    worker.once('message', (result: 'done' | { error: string }) => {
      if (this.#nameSortBackfillWorker !== worker) return;
      this.#nameSortBackfillWorker = null;
      if (result === 'done') this.#deferredNameSortBackfill?.();
      else {
        console.error('Background name sort backfill failed:', result.error);
        this.#deferredNameSortBackfill = null;
      }
    });
    worker.once('error', (error) => {
      if (this.#nameSortBackfillWorker !== worker) return;
      console.error('Background name sort backfill failed:', error);
      this.#nameSortBackfillWorker = null;
      this.#deferredNameSortBackfill = null;
    });
  }

  #populateMissingNameSortKeys(folderId?: string | null): boolean {
    if (this.#nameSortBackfillWorker) return true;
    const directory = folderId ? this.#resolveDirectory(folderId) : null;
    const range = folderId ? directoryAssetRange(directory ? path.join(directory.rootPath, directory.relativePath) : folderId) : null;
    const missing = this.#database.prepare(`SELECT id, file_name FROM assets INDEXED BY assets_missing_name_sort_key_path_idx
      WHERE removed_at IS NULL AND name_sort_key IS NULL
      ${range ? 'AND path >= ? AND path < ?' : ''}
      ${this.#deferredNameSortBackfill ? 'LIMIT 1' : ''}`).all(...(range ?? [])) as Array<{ id: string; file_name: string }>;
    if (!missing.length) return false;
    if (this.#deferredNameSortBackfill) { this.#startNameSortBackfill(); return true; }
    const update = this.#database.prepare('UPDATE assets SET name_sort_key = ? WHERE id = ?');
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      for (const row of missing) update.run(naturalSortKey(row.file_name), row.id);
      this.#database.exec('COMMIT');
    } catch (error) { this.#database.exec('ROLLBACK'); throw error; }
    return false;
  }

  listAssetIdsInFolder(folderId: string): string[] {
    const directory = this.#resolveDirectory(folderId);
    if (!directory) throw new Error('FOLDER_NOT_FOUND');
    const absolute = path.join(directory.rootPath, directory.relativePath);
    const rows = this.#database.prepare('SELECT id FROM assets WHERE removed_at IS NULL AND path >= ? AND path < ? ORDER BY path')
      .all(...directoryAssetRange(absolute)) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  listXmpMetadataPage(input: { folderId: string; cursorPath?: string | null; limit?: number }): { items: Array<{ id: string; path: string; rating: number; labelColor: AssetRow['label_color'] }>; nextCursor: string | null } {
    const directory = this.#resolveDirectory(input.folderId);
    if (!directory) throw new Error('FOLDER_NOT_FOUND');
    const absolute = path.join(directory.rootPath, directory.relativePath);
    const conditions = ['removed_at IS NULL', 'path >= ? AND path < ?'];
    const values: (string | number)[] = directoryAssetRange(absolute);
    if (input.cursorPath) { conditions.push('path > ?'); values.push(input.cursorPath); }
    const limit = Math.max(1, Math.min(500, input.limit ?? 200));
    const rows = this.#database.prepare(`SELECT id, path, rating, label_color AS labelColor FROM assets WHERE ${conditions.join(' AND ')} ORDER BY path LIMIT ?`)
      .all(...values, limit + 1) as Array<{ id: string; path: string; rating: number; labelColor: AssetRow['label_color'] }>;
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    return { items, nextCursor: hasMore ? items.at(-1)?.path ?? null : null };
  }

  listXmpMetadataAssets(assetIds: string[]): Array<{ id: string; path: string; rating: number; labelColor: AssetRow['label_color'] }> {
    const ids = [...new Set(assetIds)];
    const result: Array<{ id: string; path: string; rating: number; labelColor: AssetRow['label_color'] }> = [];
    for (let offset = 0; offset < ids.length; offset += 500) {
      const batch = ids.slice(offset, offset + 500);
      const rows = this.#database.prepare(`SELECT id, path, rating, label_color AS labelColor FROM assets
        WHERE removed_at IS NULL AND id IN (${batch.map(() => '?').join(',')})`).all(...batch) as Array<{ id: string; path: string; rating: number; labelColor: AssetRow['label_color'] }>;
      result.push(...rows);
    }
    return result;
  }

  findAssetsForXmpPath(xmpPath: string): string[] {
    if (path.extname(xmpPath).toLowerCase() !== '.xmp') return [];
    const directory = path.dirname(xmpPath);
    const baseName = path.basename(xmpPath, path.extname(xmpPath)).toLocaleLowerCase();
    const extensions = ['.dng', '.cr2', '.cr3', '.nef', '.nrw', '.arw', '.raf', '.rw2', '.orf', '.pef', '.jpg', '.jpeg', '.heic', '.heif', '.tif', '.tiff'];
    const candidates = extensions.map((extension) => path.join(directory, `${path.basename(xmpPath, path.extname(xmpPath))}${extension}`).toLocaleLowerCase());
    const rows = this.#database.prepare(`SELECT id, path FROM assets INDEXED BY assets_count_path_idx
      WHERE removed_at IS NULL AND path >= ? AND path < ? AND lower(path) IN (${candidates.map(() => '?').join(',')})
    `).all(...directoryAssetRange(directory), ...candidates) as Array<{ id: string; path: string }>;
    return rows.filter((row) => path.dirname(row.path) === directory && path.basename(row.path, path.extname(row.path)).toLocaleLowerCase() === baseName).map((row) => row.id);
  }

  listAssetPage(rawInput: ListCatalogAssetsInput): CatalogAssetPage {
    return this.#listAssetPage(rawInput, 'catalog');
  }

  listWorkflowMemberPage(rawInput: ListCatalogAssetsInput): WorkflowSourcePage<WorkflowCatalogMember> {
    return this.#listAssetPage(rawInput, 'members');
  }

  listWorkflowSourcePage(rawInput: ListCatalogAssetsInput): WorkflowSourcePage<CatalogAsset> {
    return this.#listAssetPage(rawInput, 'projection');
  }

  #listAssetPage(rawInput: ListCatalogAssetsInput, purpose: 'catalog'): CatalogAssetPage;
  #listAssetPage(rawInput: ListCatalogAssetsInput, purpose: 'members'): WorkflowSourcePage<WorkflowCatalogMember>;
  #listAssetPage(rawInput: ListCatalogAssetsInput, purpose: 'projection'): WorkflowSourcePage<CatalogAsset>;
  #listAssetPage(rawInput: ListCatalogAssetsInput, purpose: 'catalog' | 'members' | 'projection'):
    CatalogAssetPage | WorkflowSourcePage<WorkflowCatalogMember> {
    const input = listCatalogAssetsInputSchema.parse(rawInput);
    const legacyNameOrder = input.sortBy === 'fileName' && this.#populateMissingNameSortKeys(input.folderId);
    if (input.cursor && input.offset !== undefined) throw new RangeError('Use either cursor or offset for catalog paging');
    if (input.cursorDirection === 'before' && !input.cursor) throw new RangeError('A cursor is required for backward catalog paging');
    const baseConditions: string[] = ['removed_at IS NULL'];
    const baseValues: (string | number)[] = [];
    let pathScopedFolder = false;
    let rootFolderScope = false;
    let largePathScopedFolder = false;
    const indexedDimensionsCondition = `EXISTS (
        SELECT 1 FROM asset_exif indexed_dimensions
        WHERE indexed_dimensions.asset_id = assets.id
          AND indexed_dimensions.source_size = assets.size_bytes
          AND indexed_dimensions.source_modified_at = assets.modified_at
          AND indexed_dimensions.width > 0 AND indexed_dimensions.height > 0
          AND indexed_dimensions.dimension_version = 1
      )`;
    if (!input.assetIds) {
      baseConditions.push('offline_at IS NULL');
      if (this.#visibility === 'pending') baseConditions.push(`NOT (${rejectedDimensionsCondition()})`);
      else if (this.#visibility) {
        if (input.mediaType === 'image') baseConditions.push(indexedDimensionsCondition);
        else if (input.mediaType === 'all') {
          baseConditions.push(`(UPPER(SUBSTR(extension, 2)) IN (${videoMediaFormats.map(() => '?').join(', ')}) OR ${indexedDimensionsCondition})`);
          baseValues.push(...videoMediaFormats);
        }
      }
    }
    if (input.assetIds) {
      baseConditions.push(`id IN (${input.assetIds.map(() => '?').join(',')})`);
      baseValues.push(...input.assetIds);
    }
    if (input.folderId) {
      const directory = this.#resolveDirectory(input.folderId);
      const rootRange = directory && directory.relativePath === '' ? directoryAssetRange(directory.rootPath) : null;
      const hasNestedRoot = rootRange && this.#database.prepare(`
        SELECT 1 FROM folders WHERE id != ? AND removed_at IS NULL AND path >= ? AND path < ? LIMIT 1
      `).get(directory!.rootId, ...rootRange);
      if (directory && directory.relativePath === '' && !hasNestedRoot) {
        rootFolderScope = true;
        baseConditions.push('folder_id = ?');
        baseValues.push(directory.rootId);
      } else {
        const absolute = directory ? path.join(directory.rootPath, directory.relativePath) : null;
        pathScopedFolder = true;
        largePathScopedFolder = this.#folderPlanningSize(input.folderId) >= 50_000;
        baseConditions.push('path >= ? AND path < ?');
        baseValues.push(...directoryAssetRange(absolute ?? input.folderId));
      }
    }
    if (input.tagId) {
      baseConditions.push('id IN (SELECT asset_id FROM asset_tags WHERE tag_id = ?)');
      baseValues.push(input.tagId);
    }
    if (input.albumId) {
      baseConditions.push('id IN (SELECT asset_id FROM album_assets WHERE album_id = ?)');
      baseValues.push(input.albumId);
    }
    if (input.smartCollection) {
      const rule = this.#findSmartCollectionRule(input.smartCollection);
      const compiled = rule ? this.#compileSmartCollection(rule) : { sql: '0', values: [] };
      baseConditions.push(compiled.sql);
      baseValues.push(...compiled.values);
    }
    if (input.favoriteOnly) baseConditions.push('favorite = 1');
    if (input.folderIds.length) {
      const directories: string[] = [];
      for (const id of input.folderIds) {
        const directory = this.#resolveDirectory(id);
        if (!directory) continue;
        directories.push('SELECT id FROM assets INDEXED BY assets_count_path_idx WHERE removed_at IS NULL AND path >= ? AND path < ?');
        baseValues.push(...directoryAssetRange(path.join(directory.rootPath, directory.relativePath)));
      }
      if (!directories.length) return { items: [], totalCount: 0, nextCursor: null };
      baseConditions.push(`id IN (${directories.join(' UNION ')})`);
    }
    if (input.dateFrom !== null) {
      baseConditions.push('modified_at >= ?');
      baseValues.push(input.dateFrom);
    }
    if (input.dateTo !== null) {
      baseConditions.push('modified_at < ?');
      baseValues.push(input.dateTo);
    }
    if (input.months.length) {
      baseConditions.push(`strftime('%Y-%m', modified_at / 1000, 'unixepoch', 'localtime') IN (${input.months.map(() => '?').join(', ')})`);
      baseValues.push(...input.months);
    }
    if (input.formats.length) {
      baseConditions.push(`UPPER(SUBSTR(extension, 2)) IN (${input.formats.map(() => '?').join(', ')})`);
      baseValues.push(...input.formats.map((format) => format.toUpperCase()));
    }
    if (input.mediaType !== 'all') {
      baseConditions.push(`UPPER(SUBSTR(extension, 2)) ${input.mediaType === 'video' ? '' : 'NOT '}IN (${videoMediaFormats.map(() => '?').join(', ')})`);
      baseValues.push(...videoMediaFormats);
    }
    if (input.minimumRating !== null) {
      const operator = input.ratingOperator === 'eq' ? '=' : input.ratingOperator === 'lte' ? '<=' : '>=';
      baseConditions.push(`rating ${operator} ?`);
      baseValues.push(input.minimumRating);
    }
    if (input.flags.length) {
      baseConditions.push(`flag IN (${input.flags.map(() => '?').join(', ')})`);
      baseValues.push(...input.flags);
    }
    if (input.colors.length) {
      baseConditions.push(`label_color IN (${input.colors.map(() => '?').join(', ')})`);
      baseValues.push(...input.colors);
    }

    const query = input.query.trim();
    if (query) {
      const tokens = tokenizeSearchText(query);
      if (tokens.length > 0) {
        const tokenPlaceholders = tokens.map(() => '?').join(', ');
        baseConditions.push(`(
          file_name LIKE ? ESCAPE '\\'
          OR id IN (
            SELECT asset_id FROM asset_search_tokens
            WHERE token IN (${tokenPlaceholders})
            GROUP BY asset_id
            HAVING COUNT(DISTINCT token) = ?
          )
        )`);
        baseValues.push(`%${escapeLike(query)}%`, ...tokens, tokens.length);
      } else {
        baseConditions.push(`file_name LIKE ? ESCAPE '\\'`);
        baseValues.push(`%${escapeLike(query)}%`);
      }
    }
    if (input.mergeRawPairs && !input.assetIds) {
      const filtered = Boolean(input.albumId || input.tagId || input.smartCollection || input.favoriteOnly || query
        || input.formats.length || input.flags.length || input.colors.length || input.minimumRating !== null
        || input.dateFrom !== null || input.dateTo !== null || input.months.length || this.#visibility);
      const condition = filtered ? pairedRawCondition(`EXISTS (
        SELECT 1 FROM assets WHERE assets.id = companion.id AND (${baseConditions.join(' AND ')})
      )`) : pairedRawSql;
      if (filtered) baseValues.push(...baseValues);
      baseConditions.push(`NOT (${condition})`);
    }
    const conditions = [...baseConditions];
    const values = [...baseValues];
    const direction = input.sortDirection ?? (input.sortBy === 'fileName' ? 'asc' : 'desc');
    const backward = input.cursorDirection === 'before';
    const comparison = (direction === 'asc') !== backward ? '>' : '<';
    const idComparison = backward ? '<' : '>';
    if (input.cursor) {
      if (input.sortBy === 'fileName') {
        const field = legacyNameOrder ? 'file_name COLLATE NOCASE' : 'name_sort_key';
        conditions.push(`(${field} ${comparison}= ? AND (${field} ${comparison} ? OR (${field} = ? AND id ${idComparison} ?)))`);
        const key = legacyNameOrder ? String(input.cursor.sortValue ?? '') : naturalSortKey(typeof input.cursor.sortValue === 'string' ? input.cursor.sortValue : '');
        values.push(key, key, key, input.cursor.id);
      } else if (input.sortBy === 'rating') {
        conditions.push(`(rating ${comparison}= ? AND (rating ${comparison} ? OR (rating = ? AND id ${idComparison} ?)))`);
        const rating = typeof input.cursor.sortValue === 'number' ? input.cursor.sortValue : 0;
        values.push(rating, rating, rating, input.cursor.id);
      } else {
        conditions.push(`(modified_at ${comparison}= ? AND (modified_at ${comparison} ? OR (modified_at = ? AND id ${idComparison} ?)))`);
        values.push(input.cursor.modifiedAt, input.cursor.modifiedAt, input.cursor.modifiedAt, input.cursor.id);
      }
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const queryDirection = backward ? direction === 'asc' ? 'desc' : 'asc' : direction;
    const orderBy = input.sortBy === 'fileName'
      ? `${legacyNameOrder ? 'file_name COLLATE NOCASE' : 'name_sort_key'} ${queryDirection}, id ${backward ? 'DESC' : 'ASC'}`
      : input.sortBy === 'rating'
        ? `rating ${queryDirection}, id ${backward ? 'DESC' : 'ASC'}`
        : `modified_at ${queryDirection}, id ${backward ? 'DESC' : 'ASC'}`;
    const plainFolder = baseConditions.length === 3 && baseConditions[1] === 'offline_at IS NULL' && baseConditions[2] === 'folder_id = ?';
    const plainCatalog = baseConditions.length === 2 && baseConditions[1] === 'offline_at IS NULL';
    const browseField = input.sortBy === 'fileName' ? 'name' : input.sortBy === 'rating' ? 'rating' : 'modified';
    const browseDirection = direction === 'asc' ? 'asc' : 'desc';
    const broadIndexedCatalog = this.#visibility && !input.assetIds && !input.folderId
      && input.folderIds.length === 0 && !input.tagId && !input.albumId
      && (!input.smartCollection || input.smartCollection === 'recent')
      && !input.favoriteOnly && !input.query.trim()
      && input.mediaType === 'all' && !input.formats.length && !input.months.length && !input.flags.length && !input.colors.length
      && input.minimumRating === null && input.dateFrom === null && input.dateTo === null;
    const browseIndex = plainFolder || rootFolderScope
      ? input.sortBy === 'fileName' ? `assets_browse_${legacyNameOrder ? 'name' : 'natural_name'}_${browseDirection}_idx` : `assets_browse_${browseField}_${browseDirection}_idx`
      : plainCatalog || broadIndexedCatalog
        ? input.sortBy === 'fileName' ? `assets_browse_all_${legacyNameOrder ? 'name' : 'natural_name'}_${browseDirection}_idx` : `assets_browse_all_${browseField}_${browseDirection}_idx`
        : null;
    const broadFolderBrowse = largePathScopedFolder && !input.query.trim() && !input.tagId && !input.albumId
      && !input.smartCollection && !input.favoriteOnly && !input.folderIds.length && !input.assetIds
      && !input.formats.length && !input.months.length && !input.flags.length && !input.colors.length
      && input.minimumRating === null && input.dateFrom === null && input.dateTo === null;
    const sortIndex = broadFolderBrowse
      ? input.sortBy === 'fileName' ? `assets_browse_all_${legacyNameOrder ? 'name' : 'natural_name'}_${browseDirection}_idx` : `assets_browse_all_${browseField}_${browseDirection}_idx`
      : browseIndex;
    const availableSortIndex = sortIndex && this.#database.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get('index', sortIndex)
      ? sortIndex : input.sortBy === 'modifiedAt' ? 'assets_modified_at_idx' : null;
    let indexedBy = availableSortIndex ? `INDEXED BY ${availableSortIndex}` : '';
    if (input.assetIds || input.folderIds.length) indexedBy = 'INDEXED BY sqlite_autoindex_assets_1';
    else if (pathScopedFolder && !broadFolderBrowse) indexedBy = 'INDEXED BY assets_count_path_idx';
    else if (input.albumId || input.tagId) indexedBy = '';
    const fields = purpose === 'members' ? 'id, folder_id, path, file_name, modified_at, rating' : `
      id, folder_id, path, file_name, extension, size_bytes, modified_at, rating, label_color, flag, favorite, offline_at,
      (SELECT width FROM asset_exif WHERE asset_id = assets.id AND source_size = assets.size_bytes AND source_modified_at = assets.modified_at AND dimension_version = 1) AS width,
        (SELECT height FROM asset_exif WHERE asset_id = assets.id AND source_size = assets.size_bytes AND source_modified_at = assets.modified_at AND dimension_version = 1) AS height`;
    const rows = this.#database.prepare(`
      SELECT ${fields} FROM assets ${indexedBy} ${where}
      ORDER BY ${orderBy}
      LIMIT ? ${input.offset === undefined ? '' : 'OFFSET ?'}
    `).all(...values, input.limit + 1, ...(input.offset === undefined ? [] : [input.offset])) as AssetRow[];
    const hasMore = rows.length > input.limit;
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows;
    if (backward) pageRows.reverse();
    const edge = backward ? pageRows[0] : pageRows.at(-1);
    const sortValue = edge
      ? input.sortBy === 'fileName'
        ? edge.file_name
        : input.sortBy === 'rating'
          ? edge.rating
          : undefined
      : undefined;
    const nextCursor = hasMore && edge ? { modifiedAt: edge.modified_at, id: edge.id, ...(sortValue === undefined ? {} : { sortValue }) } : null;
    if (purpose === 'members') {
      const roots = this.#assetRootPaths(pageRows);
      return { nextCursor, items: pageRows.map((row) => {
        const root = roots.get(row.folder_id);
        return { id: row.id, folderId: row.folder_id, fileName: row.file_name,
          ...(root ? { relativePath: path.relative(root, row.path).split(path.sep).join('/') } : {}) };
      }) };
    }
    const items = this.#toAssets(pageRows);
    if (purpose === 'projection') return { items, nextCursor };
    const indexedFirst = this.#visibility === true && input.mediaType === 'image' && !input.assetIds && !input.folderId && input.folderIds.length === 0 && !input.tagId && !input.albumId;
    const countConditions = indexedFirst ? baseConditions.filter((condition) => condition !== indexedDimensionsCondition) : baseConditions;
    const countWhere = countConditions.length > 0 ? `WHERE ${countConditions.join(' AND ')}` : '';
    const hint = input.cursor ? input.totalCountHint : undefined;
    let countToken: string | undefined;
    let totalCount: number;
    if (hint !== undefined) totalCount = hint;
    else {
      const membershipOnly = !input.assetIds && !input.tagId && !input.albumId && !input.smartCollection
        && !input.favoriteOnly && !query && input.minimumRating === null && !input.flags.length && !input.colors.length;
      const countIndex = input.assetIds || input.folderIds.length ? 'sqlite_autoindex_assets_1'
        : pathScopedFolder ? 'assets_count_path_idx'
          : rootFolderScope ? 'assets_count_folder_idx' : undefined;
      const count = this.#prepareAssetCount(countWhere, baseValues, countIndex, indexedFirst, membershipOnly);
      const cached = this.#countCache.get(count.key);
      if (input.deferTotalCount && !input.offset && !input.cursor && cached === undefined && hasMore) {
        totalCount = (input.offset ?? 0) + rows.length;
        countToken = this.#deferAssetCount(count);
      } else {
        const completeFirstPage = input.deferTotalCount && !input.offset && !input.cursor && !hasMore;
        totalCount = completeFirstPage ? this.#rememberCount(count.key, pageRows.length) : this.#readAssetCount(count);
      }
    }
    return catalogAssetPageSchema.parse({
      items,
      totalCount,
      countToken,
      nextCursor
    });
  }

  workflowFileLocation(asset: WorkflowCatalogMember): { rootId: string; relativePath: string; ancestors: { id: string; relativePath: string }[] } | null {
    if (!asset.relativePath) return null;
    const ancestors = [{ id: asset.folderId, relativePath: '' }];
    let directory = path.posix.dirname(asset.relativePath);
    while (directory !== '.' && directory && !directory.startsWith('../')) {
      ancestors.push({ id: stableDirectoryId(asset.folderId, directory.split('/').join(path.sep)), relativePath: directory });
      directory = path.posix.dirname(directory);
    }
    return { rootId: asset.folderId, relativePath: asset.relativePath, ancestors };
  }

  listFolders(mergeRawPairs = false): CatalogFolder[] {
    if (mergeRawPairs) {
      const version = this.#folderTreeVersion();
      if (this.#mergedFolderCache && this.#mergedFolderCacheVersion === version) return this.#mergedFolderCache;
      const snapshot = this.#readFolderSnapshot(version, true);
      if (snapshot) {
        this.#mergedFolderCache = snapshot;
        this.#mergedFolderCacheVersion = version;
        return snapshot;
      }
      const folders = this.listFolders();
      this.#mergedFolderCache = mergeFolderTree(this.#database, path, this.#visibility, pairedRawSql, folders, this.#directoryLookup);
      this.#mergedFolderCacheVersion = version;
      this.#saveFolderSnapshot(this.#mergedFolderCache, this.#directoryLookup, version, true);
      return this.#mergedFolderCache;
    }
    const version = this.#folderTreeVersion();
    if (this.#folderCache && this.#folderCacheVersion === version) return this.#folderCache;
    const snapshot = this.#readFolderSnapshot(version);
    if (snapshot) {
      this.#folderCache = snapshot;
      this.#folderCacheVersion = version;
      return snapshot;
    }
    const { folders: result, lookup } = buildFolderTree(this.#database, path, stableDirectoryId, this.#visibility);
    this.#folderCache = result;
    this.#folderCacheVersion = version;
    this.#directoryLookup = lookup;
    this.#saveFolderSnapshot(result, lookup, version);
    return result;
  }

  async listFoldersInBackground(mergeRawPairs = false, includeUnindexed = false): Promise<CatalogFolder[]> {
    if (this.#closed) return [];
    const requireDimensions = includeUnindexed ? false : this.#visibility;
    if (this.#databasePath === ':memory:') {
      if (requireDimensions === this.#visibility) return this.listFolders(mergeRawPairs);
      const { folders, lookup } = buildFolderTree(this.#database, path, stableDirectoryId, requireDimensions);
      return mergeRawPairs ? mergeFolderTree(this.#database, path, requireDimensions, pairedRawSql, folders, lookup) : folders;
    }
    for (let attempt = 0; attempt < 2 && !this.#closed; attempt += 1) {
      const version = this.#folderTreeVersion();
      const snapshot = this.#readFolderSnapshot(version, mergeRawPairs, false, requireDimensions);
      if (snapshot) return snapshot;
      this.#folderSnapshotPending ??= this.#rebuildFolderSnapshot(mergeRawPairs, requireDimensions).finally(() => { this.#folderSnapshotPending = null; });
      await this.#folderSnapshotPending;
    }
    // A writer can advance the revision while the worker reads. The latest
    // published tree remains available until the next background refresh.
    if (this.#closed) return [];
    const mode = dimensionSnapshotMode(requireDimensions) + Number(mergeRawPairs);
    const published = this.#database.prepare('SELECT revision FROM folder_tree_snapshot_state WHERE mode = ?').get(mode) as { revision: number } | undefined;
    return published ? this.#readFolderSnapshot(published.revision, mergeRawPairs, false, requireDimensions) ?? [] : [];
  }

  async #rebuildFolderSnapshot(mergeRawPairs: boolean, requireDimensions: DimensionVisibility): Promise<void> {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const { DatabaseSync } = require('node:sqlite');
      const { createHash } = require('node:crypto');
      const path = require('node:path');
      const normalizePathKey = (${normalizePathKey.toString()});
      const hashDirectoryId = (${hashDirectoryId.toString()});
      const stableDirectoryId = (rootId, relativePath) => hashDirectoryId(createHash, path.sep, rootId, relativePath);
      const rejectedDimensionsCondition = (${rejectedDimensionsCondition.toString()});
      const folderDimensionCondition = (${folderDimensionCondition.toString()});
      const buildFolderTree = (${buildFolderTree.toString()});
      const mergeFolderTree = (${mergeFolderTree.toString()});
      const database = new DatabaseSync(workerData.file, { readOnly: true });
      let snapshot;
      const started = performance.now();
      const usage = process.threadCpuUsage?.();
      try {
        database.exec('PRAGMA busy_timeout = 5000; BEGIN');
        const { revision } = database.prepare('SELECT revision FROM folder_tree_revision WHERE id = 1').get();
        const { folders, lookup } = buildFolderTree(database, path, stableDirectoryId, workerData.requireDimensions);
        const merged = workerData.merge ? mergeFolderTree(database, path, workerData.requireDimensions, workerData.pairedRawSql, folders, lookup) : null;
        const spent = usage && process.threadCpuUsage(usage);
        snapshot = { revision, folders, lookup, merged, elapsedMs: performance.now() - started,
          cpuMs: spent ? (spent.user + spent.system) / 1000 : 0 };
      } finally { database.close(); }
      parentPort.postMessage(snapshot);
    `, { eval: true, workerData: { file: this.#databasePath, requireDimensions, merge: mergeRawPairs, pairedRawSql } });
    this.#folderSnapshotWorker = worker;
    try {
      const snapshot = await new Promise<FolderTreeSnapshot & { revision: number; merged: CatalogFolder[] | null; elapsedMs: number; cpuMs: number }>((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', (code) => reject(new Error(`Folder tree worker exited without a result (${code})`)));
      });
      const obsolete = this.#closed || this.#folderTreeVersion() !== snapshot.revision;
      recordCatalogSync(obsolete ? 'sidebar-snapshot-discarded' : 'sidebar-snapshot', snapshot.elapsedMs, snapshot.cpuMs);
      if (obsolete) return;
      this.#saveFolderSnapshot(snapshot.folders, snapshot.lookup, snapshot.revision, false, requireDimensions);
      if (snapshot.merged) this.#saveFolderSnapshot(snapshot.merged, snapshot.lookup, snapshot.revision, true, requireDimensions);
      if (requireDimensions !== this.#visibility) return;
      this.#folderCache = snapshot.folders;
      this.#folderCacheVersion = snapshot.revision;
      this.#directoryLookup = snapshot.lookup;
      if (snapshot.merged) { this.#mergedFolderCache = snapshot.merged; this.#mergedFolderCacheVersion = snapshot.revision; }
    } catch (error) {
      if (!this.#closed) throw error;
    } finally { if (this.#folderSnapshotWorker === worker) this.#folderSnapshotWorker = null; }
  }

  prepareFolderNavigation(library: WorkspaceSession['library']): void {
    this.#folderNavigationPrepared = true;
    this.#startupFolderLocations.clear();
    const selected = new Set([library.selectedFolderId, ...library.selectedFolderIds]);
    for (const location of library.folderLocations ?? []) {
      const { id, rootId, relativePath } = location;
      if (selected.has(id) && !path.isAbsolute(relativePath) && path.normalize(relativePath) === relativePath
        && relativePath !== '.' && !relativePath.split(path.sep).some((part) => part === '..' || part === '.')
        && !relativePath.includes('\0') && stableDirectoryId(rootId, relativePath) === id) {
        this.#rememberStartupFolder(location);
      }
    }
    // Older sessions can recover the selected branch from the saved photo.
    if (!library.selectedAssetId) return;
    const asset = this.#database.prepare(`SELECT assets.path, folders.path AS rootPath, folders.id AS rootId
      FROM assets JOIN folders ON folders.id = assets.folder_id
      WHERE assets.id = ? AND assets.removed_at IS NULL AND folders.removed_at IS NULL`)
      .get(library.selectedAssetId) as { path: string; rootPath: string; rootId: string } | undefined;
    if (!asset) return;
    for (let relative = path.relative(asset.rootPath, path.dirname(asset.path)); relative && relative !== '.' &&
      !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative); relative = path.dirname(relative)) {
      const id = stableDirectoryId(asset.rootId, relative);
      if (selected.has(id) && !this.#startupFolderLocations.has(id)) {
        this.#rememberStartupFolder({ id, rootId: asset.rootId, relativePath: relative });
      }
    }
  }

  #rememberStartupFolder(location: WorkspaceFolderLocation): void {
    this.#startupFolderLocations.set(location.id, location);
    for (let relativePath = path.dirname(location.relativePath); relativePath !== '.'; relativePath = path.dirname(relativePath)) {
      const id = stableDirectoryId(location.rootId, relativePath);
      this.#startupFolderLocations.set(id, { id, rootId: location.rootId, relativePath });
    }
  }

  folderLocationsForWorkspace(ids: readonly string[]): WorkspaceFolderLocation[] {
    const find = this.#database.prepare(`SELECT root_id, relative_path FROM folder_tree_snapshot
      WHERE mode IN (0, 1, 2, 3, 4, 5) AND id = ? ORDER BY mode DESC LIMIT 1`);
    return [...new Set(ids)].slice(0, 256).flatMap((id) => {
      const row = find.get(id) as { root_id: string; relative_path: string } | undefined;
      if (row?.relative_path) return [{ id, rootId: row.root_id, relativePath: row.relative_path }];
      const location = this.#startupFolderLocations.get(id);
      return location ? [location] : [];
    });
  }

  needsFolderNavigationForSelection(ids: readonly string[]): boolean {
    if (!ids.length || this.#database.prepare('SELECT 1 FROM folder_tree_snapshot_state LIMIT 1').get()) return false;
    return ids.some((id) => !this.#resolveDirectory(id));
  }

  #provisionalFolderNavigation(selectedIds: readonly string[]): CatalogFolderNavigation {
    const roots = this.#database.prepare('SELECT id, path, name FROM folders WHERE removed_at IS NULL ORDER BY name COLLATE NOCASE, id')
      .all() as Array<{ id: string; path: string; name: string }>;
    const missing = new Set((this.#database.prepare('SELECT path FROM missing_catalog_directories').all() as Array<{ path: string }>).map((row) => row.path));
    const rows: CatalogFolderNavigation['folders'] = roots.map(({ id, path: rootPath, name }) => ({
      id, name, rootId: id, parentId: null, depth: 0, isRoot: true, hasChildren: true,
      assetCount: 0, offlineCount: 0, countsPending: true, ...(missing.has(rootPath) ? { missing: true } : {})
    }));
    const seen = new Set(rows.map(({ id }) => id));
    for (const id of new Set([...selectedIds, ...this.#startupFolderLocations.keys()])) {
      if (seen.has(id)) continue;
      const location = this.#resolveDirectory(id);
      if (!location?.relativePath || !seen.has(location.rootId)) continue;
      let relative = '';
      let parentId = location.rootId;
      let offline = missing.has(location.rootPath);
      for (const [index, name] of location.relativePath.split(path.sep).entries()) {
        relative = path.join(relative, name);
        const id = stableDirectoryId(location.rootId, relative);
        offline ||= missing.has(path.join(location.rootPath, relative));
        if (!seen.has(id)) {
          rows.push({ id, name, rootId: location.rootId, parentId, depth: index + 1, isRoot: false, hasChildren: true,
            assetCount: 0, offlineCount: 0, countsPending: true, ...(offline ? { missing: true } : {}) });
          seen.add(id);
        }
        parentId = id;
      }
    }
    return { folders: rows, stale: rows.length > 0 };
  }

  listFolderNavigation(expandedIds: readonly string[], selectedFolderIds: readonly string[], mergeRawPairs = false, buildIfMissing = true): CatalogFolderNavigation {
    const mode = dimensionSnapshotMode(this.#visibility) + Number(mergeRawPairs);
    let state = this.#database.prepare('SELECT revision FROM folder_tree_snapshot_state WHERE mode = ?').get(mode) as { revision: number } | undefined;
    if (buildIfMissing && !state && !this.#database.prepare('SELECT 1 FROM folder_tree_snapshot WHERE mode = ? LIMIT 1').get(mode)) {
      this.listFolders(mergeRawPairs);
      state = this.#database.prepare('SELECT revision FROM folder_tree_snapshot_state WHERE mode = ?').get(mode) as { revision: number } | undefined;
    }
    if (!state && !buildIfMissing) return this.#provisionalFolderNavigation(selectedFolderIds);
    const ancestors = new Set(expandedIds);
    const parent = this.#database.prepare('SELECT parent_id FROM folder_tree_snapshot WHERE mode = ? AND id = ?');
    for (const selectedId of selectedFolderIds) {
      let id: string | null = selectedId;
      for (let depth = 0; id && depth < 128; depth += 1) {
        const row = parent.get(mode, id) as { parent_id: string | null } | undefined;
        id = row?.parent_id ?? null;
        if (id) ancestors.add(id);
      }
    }
    const missingPaths = new Set((this.#database.prepare('SELECT path FROM missing_catalog_directories').all() as Array<{ path: string }>).map((row) => row.path));
    const isMissing = (root: string, relative: string) => {
      if (!missingPaths.size) return false;
      let current = path.join(root, relative);
      while (current !== root) {
        if (missingPaths.has(current)) return true;
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
      }
      return missingPaths.has(root);
    };
    const ids = [...ancestors];
    const rows = this.#database.prepare(`
      SELECT node.*, EXISTS (SELECT 1 FROM folder_tree_snapshot AS child
        WHERE child.mode = node.mode AND child.parent_id = node.id) AS has_children
      FROM folder_tree_snapshot AS node
      WHERE node.mode = ? AND (node.parent_id IS NULL ${ids.length ? `OR node.parent_id IN (${ids.map(() => '?').join(', ')})` : ''})
      ORDER BY node.ordinal
    `).all(mode, ...ids) as Array<{
      id: string; parent_id: string | null; root_id: string; name: string;
      depth: number; asset_count: number; offline_count: number;
      is_root: number; has_children: number; root_path: string; relative_path: string;
    }>;
    return {
      folders: rows.map((row) => ({ ...catalogFolderSchema.parse({
        id: row.id, parentId: row.parent_id, rootId: row.root_id,
        name: row.name, depth: row.depth, assetCount: row.asset_count,
        offlineCount: row.offline_count, isRoot: Boolean(row.is_root),
        ...(isMissing(row.root_path, row.relative_path) ? { missing: true } : {})
      }), hasChildren: Boolean(row.has_children) })),
      stale: state?.revision !== this.#folderTreeVersion()
    };
  }

  async listFolderAncestors(folderId: string, mergeRawPairs = false): Promise<CatalogFolder[]> {
    const mode = dimensionSnapshotMode(this.#visibility) + Number(mergeRawPairs);
    const state = this.#database.prepare('SELECT revision FROM folder_tree_snapshot_state WHERE mode = ?').get(mode) as { revision: number } | undefined;
    if (!state) await this.listFoldersInBackground(mergeRawPairs);
    if (this.#closed) return [];
    const rows = this.#database.prepare(`
      WITH RECURSIVE ancestors AS (
        SELECT * FROM folder_tree_snapshot WHERE mode = ? AND id = ?
        UNION ALL
        SELECT parent.* FROM folder_tree_snapshot parent JOIN ancestors child ON parent.id = child.parent_id AND parent.mode = child.mode
      ) SELECT * FROM ancestors
    `).all(mode, folderId) as Array<{
      id: string; parent_id: string | null; root_id: string; name: string;
      depth: number; asset_count: number; offline_count: number; is_root: number;
    }>;
    return rows.map((row) => catalogFolderSchema.parse({
      id: row.id, parentId: row.parent_id, rootId: row.root_id,
      name: row.name, depth: row.depth, assetCount: row.asset_count,
      offlineCount: row.offline_count, isRoot: Boolean(row.is_root)
    }));
  }

  hasFolderDescendant(folderId: string, candidateIds: readonly string[], mergeRawPairs = false): boolean {
    if (!candidateIds.length) return false;
    const mode = dimensionSnapshotMode(this.#visibility) + Number(mergeRawPairs);
    return Boolean(this.#database.prepare(`
      WITH RECURSIVE descendants(id) AS (
        SELECT id FROM folder_tree_snapshot WHERE mode = ? AND id = ?
        UNION ALL
        SELECT child.id FROM folder_tree_snapshot child JOIN descendants parent ON child.parent_id = parent.id WHERE child.mode = ?
      ) SELECT 1 FROM descendants WHERE id IN (${candidateIds.map(() => '?').join(',')}) LIMIT 1
    `).get(mode, folderId, mode, ...candidateIds));
  }

  #resolveDirectory(directoryId: string): { rootId: string; rootPath: string; relativePath: string } | null {
    const findRoot = this.#database.prepare('SELECT id, path FROM folders WHERE id = ? AND removed_at IS NULL');
    const root = findRoot.get(directoryId) as { id: string; path: string } | undefined;
    if (root) return { rootId: root.id, rootPath: root.path, relativePath: '' };
    const mode = dimensionSnapshotMode(this.#visibility);
    const saved = this.#database.prepare(`SELECT snapshot.root_id AS rootId, folders.path AS rootPath, snapshot.relative_path AS relativePath
      FROM folder_tree_snapshot snapshot JOIN folders ON folders.id = snapshot.root_id AND folders.removed_at IS NULL
      WHERE snapshot.mode IN (0, 1, 2, 3, 4, 5) AND snapshot.id = ?
      ORDER BY CASE snapshot.mode WHEN ? THEN 0 WHEN 0 THEN 1 ELSE 2 END, snapshot.mode DESC LIMIT 1`)
      .get(directoryId, mode) as { rootId: string; rootPath: string; relativePath: string } | undefined;
    const hint = saved ? undefined : this.#startupFolderLocations.get(directoryId);
    const hintedRoot = hint && !this.#renamedFolderIds.has(directoryId) ? findRoot.get(hint.rootId) as { path: string } | undefined : undefined;
    const location = saved ?? (hint && hintedRoot ? { rootId: hint.rootId, rootPath: hintedRoot.path, relativePath: hint.relativePath } : null);
    if (location) {
      const absolute = path.join(location.rootPath, location.relativePath);
      const [start, end] = directoryAssetRange(absolute);
      const exists = this.#database.prepare('SELECT 1 FROM assets INDEXED BY assets_count_path_idx WHERE path >= ? AND path < ? AND removed_at IS NULL LIMIT 1').get(start, end)
        || this.#database.prepare('SELECT 1 FROM created_directories WHERE root_id = ? AND (path = ? OR (path >= ? AND path < ?)) LIMIT 1').get(location.rootId, absolute, start, end);
      return exists ? location : null;
    }
    if (this.#renamedFolderIds.has(directoryId)) return null;
    const state = this.#database.prepare('SELECT revision FROM folder_tree_snapshot_state WHERE mode = ?').get(mode) as { revision: number } | undefined;
    if (state?.revision === this.#folderTreeVersion() || (!state && this.#folderNavigationPrepared)) return null;
    if (!this.#folderCache || this.#folderCacheVersion !== this.#folderTreeVersion()) this.listFolders();
    return this.#directoryLookup.get(directoryId) ?? null;
  }

  #hasIndexedFolderPath(rootId: string, directoryPath: string): boolean {
    const range = directoryAssetRange(directoryPath);
    return Boolean(this.#database.prepare('SELECT 1 FROM assets INDEXED BY assets_count_path_idx WHERE removed_at IS NULL AND path >= ? AND path < ? LIMIT 1').get(...range)
      || this.#database.prepare('SELECT 1 FROM created_directories WHERE root_id = ? AND (path = ? OR (path >= ? AND path < ?)) LIMIT 1').get(rootId, directoryPath, ...range));
  }

  #folderTreeHasOverlaps(excludedRootIds: readonly string[], ...paths: string[]): boolean {
    const roots = this.#database.prepare(`SELECT path FROM folders WHERE removed_at IS NULL
      AND id NOT IN (${excludedRootIds.map(() => '?').join(',')})`).all(...excludedRootIds) as { path: string }[];
    return roots.some((root) => paths.some((item) => item === root.path || item.startsWith(root.path + path.sep) || root.path.startsWith(item + path.sep)));
  }

  #updateFolderSnapshotAncestors(mode: number, directory: FolderDirectory, count: number, offline: number, add: boolean): void {
    const find = this.#database.prepare('SELECT asset_count, offline_count FROM folder_tree_snapshot WHERE mode = ? AND id = ?');
    const write = this.#database.prepare('UPDATE folder_tree_snapshot SET asset_count = ?, offline_count = ? WHERE mode = ? AND id = ?');
    const remove = this.#database.prepare('DELETE FROM folder_tree_snapshot WHERE mode = ? AND id = ?');
    const child = this.#database.prepare('SELECT 1 FROM folder_tree_snapshot WHERE mode = ? AND parent_id = ? LIMIT 1');
    const created = this.#database.prepare('SELECT 1 FROM created_directories WHERE root_id = ? AND path = ?');
    const hasAsset = this.#database.prepare(`SELECT 1 FROM assets INDEXED BY assets_count_path_idx
      ${mode >= 2 ? `JOIN asset_exif ON asset_exif.asset_id = assets.id AND source_size = assets.size_bytes
        AND source_modified_at = assets.modified_at AND width > 0 AND height > 0` : ''}
      WHERE assets.removed_at IS NULL AND assets.path >= ? AND assets.path < ? LIMIT 1`);
    let relative = directory.relativePath;
    while (relative) {
      const parent = path.dirname(relative);
      relative = parent === '.' ? '' : parent;
      const id = relative ? stableDirectoryId(directory.rootId, relative) : directory.rootId;
      const row = find.get(mode, id) as { asset_count: number; offline_count: number } | undefined;
      if (!row) continue;
      const total = row.asset_count + (add ? count : -count);
      const offlineTotal = row.offline_count + (add ? offline : -offline);
      if (total < 0 || offlineTotal < 0) throw new Error('INVALID_FOLDER_SNAPSHOT_COUNT');
      const absolute = path.join(directory.rootPath, relative);
      if (!add && relative && total === 0 && !child.get(mode, id) && !created.get(directory.rootId, absolute)
        && !hasAsset.get(...directoryAssetRange(absolute))) remove.run(mode, id);
      else write.run(total, offlineTotal, mode, id);
    }
  }

  #removeFolderFromSnapshot(directory: FolderDirectory, previous: number, canAdvance: boolean): void {
    const id = directory.relativePath ? stableDirectoryId(directory.rootId, directory.relativePath) : directory.rootId;
    const matching = this.#database.prepare(`SELECT state.mode, state.revision, node.asset_count, node.offline_count
      FROM folder_tree_snapshot_state state LEFT JOIN folder_tree_snapshot node ON node.mode = state.mode AND node.id = ?`)
      .all(id) as Array<{ mode: number; revision: number; asset_count: number | null; offline_count: number | null }>;
    const remove = this.#database.prepare(`WITH RECURSIVE branch(id) AS (
      VALUES (?) UNION ALL SELECT node.id FROM folder_tree_snapshot node JOIN branch ON node.parent_id = branch.id WHERE node.mode = ?
    ) DELETE FROM folder_tree_snapshot WHERE mode = ? AND id IN (SELECT id FROM branch)`);
    const advance = this.#database.prepare('UPDATE folder_tree_snapshot_state SET revision = ? WHERE mode = ?');
    for (const row of matching) {
      remove.run(id, row.mode, row.mode);
      if (!canAdvance || row.revision !== previous) continue;
      if (row.asset_count !== null && row.offline_count !== null) {
        this.#updateFolderSnapshotAncestors(row.mode, directory, row.asset_count, row.offline_count, false);
      }
      advance.run(this.#folderTreeVersion(), row.mode);
    }
  }

  unregisterFolder(folderId: string): UnregisterCatalogFolderReport {
    const folder = this.#database.prepare(`
      SELECT id, path FROM folders WHERE id = ? AND removed_at IS NULL
    `).get(folderId) as { id: string; path: string } | undefined;
    if (!folder) throw new Error('CATALOG_FOLDER_NOT_FOUND');
    const assetCount = (this.#database.prepare(`
      SELECT COUNT(*) AS value FROM assets WHERE folder_id = ? AND removed_at IS NULL
    `).get(folderId) as { value: number }).value;
    if (assetCount > 0 && this.#tableExists('tasks')) {
      const activeTask = this.#database.prepare(`
        SELECT 1 FROM tasks
        JOIN assets ON assets.id = tasks.asset_id
        WHERE assets.folder_id = ? AND assets.removed_at IS NULL
          AND tasks.status IN ('draft', 'queued', 'preparing', 'uploading', 'processing', 'downloading', 'saving')
        LIMIT 1
      `).get(folderId);
      if (activeTask) throw new Error('FOLDER_HAS_ACTIVE_TASKS');
    }
    if (this.#tableExists('file_operations') && this.#tableExists('file_operation_items')) {
      const activeOperation = this.#database.prepare(`
        SELECT 1 FROM file_operation_items items
        JOIN file_operations operations ON operations.id = items.operation_id
        WHERE (items.source_folder_id = ? OR items.destination_folder_id = ?)
          AND operations.status IN ('planned', 'executing', 'compensating', 'undoing')
        LIMIT 1
      `).get(folderId, folderId);
      if (activeOperation) throw new Error('FOLDER_HAS_ACTIVE_FILE_OPERATIONS');
    }
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const version = this.#folderTreeVersion();
      const directory = { rootId: folderId, rootPath: folder.path, relativePath: '' };
      const overlapping = this.#folderTreeHasOverlaps([directory.rootId], folder.path);
      this.#database.prepare(`
        UPDATE assets SET removed_at = ?, trashed_at = NULL WHERE folder_id = ? AND removed_at IS NULL
      `).run(now, folderId);
      const result = this.#database.prepare(`
        UPDATE folders SET removed_at = ? WHERE id = ? AND removed_at IS NULL
      `).run(now, folderId);
      if (result.changes !== 1) throw new Error('CATALOG_CONCURRENT_CHANGE');
      this.#removeFolderFromSnapshot(directory, version, !overlapping);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return unregisterCatalogFolderReportSchema.parse({ folderId, assetCount });
  }

  async trashFolder(folderId: string, trashItem: (folderPath: string) => Promise<void>): Promise<'trashed' | 'missing'> {
    const directory = this.#resolveDirectory(folderId);
    if (!directory) return 'missing';
    const folderPath = path.join(directory.rootPath, directory.relativePath);
    const range = directoryAssetRange(folderPath);
    if (this.#tableExists('tasks')) {
      const activeTask = this.#database.prepare(`
        SELECT 1 FROM tasks JOIN assets ON assets.id = tasks.asset_id
        WHERE assets.folder_id = ? AND assets.removed_at IS NULL
          AND assets.path >= ? AND assets.path < ?
          AND tasks.status IN ('draft', 'queued', 'preparing', 'uploading', 'processing', 'downloading', 'saving')
        LIMIT 1
      `).get(directory.rootId, ...range);
      if (activeTask) throw new Error('FOLDER_HAS_ACTIVE_TASKS');
    }
    if (this.#tableExists('file_operations') && this.#tableExists('file_operation_items')) {
      const activeOperation = this.#database.prepare(`
        SELECT 1 FROM file_operation_items items
        JOIN file_operations operations ON operations.id = items.operation_id
        WHERE (items.source_folder_id = ? OR items.destination_folder_id = ?)
          AND operations.status IN ('planned', 'executing', 'compensating', 'undoing')
        LIMIT 1
      `).get(directory.rootId, directory.rootId);
      if (activeOperation) throw new Error('FOLDER_HAS_ACTIVE_FILE_OPERATIONS');
    }
    const exists = () => lstat(folderPath).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
      throw error;
    });
    let trashedAt: number | null = null;
    if (await exists()) {
      try {
        await trashItem(folderPath);
        trashedAt = Date.now();
      } catch (error) {
        if (await exists()) throw error;
      }
    }
    const now = trashedAt ?? Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const version = this.#folderTreeVersion();
      const overlapping = this.#folderTreeHasOverlaps([directory.rootId], folderPath);
      if (directory.relativePath) {
        this.#database.prepare(`
          UPDATE assets INDEXED BY assets_count_path_idx SET removed_at = ?, trashed_at = ?
          WHERE folder_id = ? AND removed_at IS NULL AND path >= ? AND path < ?
        `).run(now, trashedAt, directory.rootId, ...range);
        this.#database.prepare(`
          DELETE FROM created_directories WHERE root_id = ? AND (path = ? OR (path >= ? AND path < ?))
        `).run(directory.rootId, folderPath, ...range);
      } else {
        this.#database.prepare('UPDATE assets SET removed_at = ?, trashed_at = ? WHERE folder_id = ? AND removed_at IS NULL')
          .run(now, trashedAt, directory.rootId);
        this.#database.prepare('UPDATE folders SET removed_at = ? WHERE id = ? AND removed_at IS NULL')
          .run(now, directory.rootId);
      }
      this.#removeFolderFromSnapshot(directory, version, !overlapping);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return trashedAt === null ? 'missing' : 'trashed';
  }

  async relinkFolder(folderId: string, requestedPath: string): Promise<RelinkCatalogFolderOperationResult> {
    const directory = this.#resolveDirectory(folderId);
    if (directory?.relativePath) return this.#relinkChildFolder(folderId, directory, requestedPath);
    const folder = this.#database.prepare('SELECT id, path FROM folders WHERE id = ? AND removed_at IS NULL')
      .get(folderId) as { id: string; path: string } | undefined;
    if (!folder) throw new Error('CATALOG_FOLDER_NOT_FOUND');
    const nextRoot = await realpath(requestedPath);
    if (!(await stat(nextRoot)).isDirectory()) throw new Error('TARGET_NOT_DIRECTORY');
    const collision = this.#database.prepare('SELECT id FROM folders WHERE path = ? AND id <> ?').get(nextRoot, folderId);
    if (collision) throw new Error('RELINK_TARGET_ALREADY_IMPORTED');

    const existing = this.#database.prepare(`
      SELECT id, path, file_name, size_bytes, modified_at, content_hash FROM assets WHERE folder_id = ? AND removed_at IS NULL
    `).all(folderId) as RelinkAsset[];
    const exact = new Map(existing.map((asset) => [path.relative(folder.path, asset.path), asset]));
    const normalized = new Map<string, RelinkAsset | null>();
    for (const [relative, asset] of exact) {
      const key = normalizeRelativePath(relative);
      normalized.set(key, normalized.has(key) ? null : asset);
    }
    const files: RelinkFile[] = [];
    for await (const filePath of walkImages(nextRoot)) {
      const metadata = await stat(filePath);
      files.push({ path: filePath, relative: path.relative(nextRoot, filePath), size: metadata.size, modifiedAt: Math.trunc(metadata.mtimeMs) });
    }
    const foreignPath = this.#database.prepare('SELECT folder_id FROM assets WHERE path = ? AND folder_id <> ? LIMIT 1');
    for (const file of files) {
      if (foreignPath.get(file.path, folderId)) throw new Error('RELINK_PATH_ALREADY_CATALOGED');
    }

    const matches = new Map<string, RelinkAsset>();
    const usedAssetIds = new Set<string>();
    for (const file of files) {
      const asset = exact.get(file.relative) ?? normalized.get(normalizeRelativePath(file.relative));
      if (!asset || usedAssetIds.has(asset.id)) continue;
      matches.set(file.path, asset);
      usedAssetIds.add(asset.id);
    }
    const remainingAssets = groupUnique(existing.filter((asset) => !usedAssetIds.has(asset.id)), relinkMetadataKey);
    const remainingFiles = groupUnique(files.filter((file) => !matches.has(file.path)), relinkMetadataKey);
    for (const [key, asset] of remainingAssets) {
      const file = remainingFiles.get(key);
      if (!asset || !file) continue;
      matches.set(file.path, asset);
      usedAssetIds.add(asset.id);
    }

    const hashAssets = groupUnique(
      existing.filter((asset) => !usedAssetIds.has(asset.id) && asset.content_hash),
      (asset) => asset.content_hash!
    );
    const relevantSizes = new Set(
      existing.filter((asset) => !usedAssetIds.has(asset.id) && asset.content_hash).map((asset) => asset.size_bytes)
    );
    const hashFiles: RelinkFile[] = [];
    for (const file of files) {
      if (matches.has(file.path) || !relevantSizes.has(file.size)) continue;
      try {
        file.contentHash = await hashFile(file.path);
        hashFiles.push(file);
      } catch {
        // Unreadable candidates remain unmatched and are handled as new files.
      }
    }
    const uniqueHashFiles = groupUnique(hashFiles, (file) => file.contentHash!);
    for (const [hash, asset] of hashAssets) {
      const file = uniqueHashFiles.get(hash);
      if (!asset || !file) continue;
      matches.set(file.path, asset);
      usedAssetIds.add(asset.id);
    }

    let matched = 0;
    let discovered = 0;
    const relocations: RelinkCatalogFolderOperationResult['relocations'] = [];
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      this.#database.prepare('UPDATE folders SET path = ?, name = ? WHERE id = ?')
        .run(nextRoot, path.basename(nextRoot), folderId);
      this.#relocateCreatedDirectories(folderId, folder.path, folderId, nextRoot);
      this.#setWatchedDirectoryMissing(nextRoot, false);
      this.#database.prepare('UPDATE assets SET offline_at = ? WHERE folder_id = ? AND removed_at IS NULL')
        .run(Date.now(), folderId);
      const update = this.#database.prepare(`
        UPDATE assets SET path = ?, file_name = ?, name_sort_key = ?, extension = ?,
          content_hash = CASE WHEN size_bytes = ? AND modified_at = ? THEN COALESCE(?, content_hash) ELSE ? END,
          size_bytes = ?, modified_at = ?, offline_at = NULL
        WHERE id = ?
      `);
      const insert = this.#database.prepare(`
        INSERT OR IGNORE INTO assets (
          id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at, offline_at, content_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
      `);
      for (const file of files) {
        const asset = matches.get(file.path);
        if (asset) {
          const nextFileName = path.basename(file.path);
          update.run(
            file.path, nextFileName, naturalSortKey(nextFileName), path.extname(file.path).toLowerCase(),
            file.size, file.modifiedAt, file.contentHash ?? null, file.contentHash ?? null,
            file.size, file.modifiedAt, asset.id
          );
          relocations.push({
            assetId: asset.id,
            previousPath: asset.path,
            nextPath: file.path,
            previousFileName: asset.file_name,
            nextFileName
          });
          matched += 1;
        } else if (insert.run(randomUUID(), folderId, file.path, path.basename(file.path), path.extname(file.path).toLowerCase(), file.size, file.modifiedAt, Date.now(), file.contentHash ?? null).changes === 1) {
          discovered += 1;
        }
      }
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    const relinked = this.#describeFolder({ rootId: folderId, rootPath: nextRoot, relativePath: '' });
    this.#publishChangedFolder(relinked, { rootId: folderId, rootPath: nextRoot, relativePath: '' },
      { rootId: folderId, rootPath: folder.path, relativePath: '' });
    const offline = (this.#database.prepare('SELECT COUNT(*) AS value FROM assets WHERE folder_id = ? AND removed_at IS NULL AND offline_at IS NOT NULL')
      .get(folderId) as { value: number }).value;
    return {
      ...relinkCatalogFolderResultSchema.parse({ folder: relinked, matched, discovered, offline }),
      relocations
    };
  }

  async #relinkChildFolder(
    folderId: string,
    directory: { rootId: string; rootPath: string; relativePath: string },
    requestedPath: string
  ): Promise<RelinkCatalogFolderOperationResult> {
    const oldPath = path.join(directory.rootPath, directory.relativePath);
    const nextPath = await realpath(requestedPath);
    if (!(await stat(nextPath)).isDirectory()) throw new Error('TARGET_NOT_DIRECTORY');
    if (!nextPath.startsWith(`${directory.rootPath}${path.sep}`) || nextPath === oldPath)
      throw new Error('RELINK_TARGET_OUTSIDE_ASSOCIATED_ROOT');
    if (await stat(oldPath).then(() => true).catch(() => false)) throw new Error('RELINK_SOURCE_STILL_PRESENT');
    const existing = this.#database.prepare(`
      SELECT id, path, file_name, size_bytes, modified_at, content_hash FROM assets INDEXED BY assets_count_path_idx
      WHERE folder_id = ? AND path >= ? AND path < ? AND removed_at IS NULL
    `).all(directory.rootId, ...directoryAssetRange(oldPath)) as RelinkAsset[];
    const files: RelinkFile[] = [];
    for await (const filePath of walkImages(nextPath)) {
      const metadata = await stat(filePath);
      files.push({ path: filePath, relative: path.relative(nextPath, filePath), size: metadata.size, modifiedAt: Math.trunc(metadata.mtimeMs) });
    }
    const exact = new Map(existing.map((asset) => [path.relative(oldPath, asset.path), asset]));
    const matches = new Map<string, RelinkAsset>();
    const usedAssetIds = new Set<string>();
    for (const file of files) {
      const asset = exact.get(file.relative);
      if (!asset) continue;
      matches.set(file.path, asset);
      usedAssetIds.add(asset.id);
    }
    const remainingAssets = groupUnique(existing.filter((asset) => !usedAssetIds.has(asset.id)), relinkMetadataKey);
    const remainingFiles = groupUnique(files.filter((file) => !matches.has(file.path)), relinkMetadataKey);
    for (const [key, asset] of remainingAssets) {
      const file = remainingFiles.get(key);
      if (!asset || !file) continue;
      matches.set(file.path, asset);
      usedAssetIds.add(asset.id);
    }
    const unmatched = existing.filter((asset) => !usedAssetIds.has(asset.id));
    const indexed = this.#database.prepare('SELECT id, rating, favorite, label_color, flag FROM assets WHERE path = ? AND removed_at IS NULL');
    for (const file of files) {
      const target = indexed.get(file.path) as { id: string; rating: number; favorite: number; label_color: string | null; flag: string } | undefined;
      if (!target || target.id === matches.get(file.path)?.id) continue;
      if (!matches.has(file.path)) continue;
      const hasLinks = ['asset_tags', 'album_assets', 'analysis_revisions', 'generation_results', 'generation_write_intents', 'tasks', 'file_operation_items'].some((table) =>
        this.#tableExists(table) && Boolean(this.#database.prepare(`SELECT 1 FROM ${table} WHERE asset_id = ? LIMIT 1`).get(target.id))
      ) || (this.#tableExists('file_operation_items') && Boolean(this.#database.prepare('SELECT 1 FROM file_operation_items WHERE result_asset_id = ? LIMIT 1').get(target.id)));
      if (target.rating || target.favorite || target.label_color || target.flag !== 'unflagged' || hasLinks)
        throw new Error('RELINK_TARGET_HAS_EDITED_ASSETS');
    }
    const occupied = this.#database.prepare('SELECT id FROM assets WHERE path = ?');
    for (const asset of unmatched) {
      const destination = path.join(nextPath, path.relative(oldPath, asset.path));
      if (occupied.get(destination)) throw new Error('RELINK_PATH_ALREADY_CATALOGED');
    }
    const scopeChanges = this.#scopeRelocations(oldPath, nextPath, directory.rootId, directory.rootPath);
    const relocations: RelinkCatalogFolderOperationResult['relocations'] = [];
    let discovered = 0;
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const removeDuplicate = this.#database.prepare('DELETE FROM assets WHERE path = ? AND id <> ?');
      const update = this.#database.prepare(`
        UPDATE assets SET path = ?, file_name = ?, name_sort_key = ?, extension = ?, size_bytes = ?, modified_at = ?, offline_at = NULL,
          content_hash = CASE WHEN size_bytes = ? AND modified_at = ? THEN content_hash ELSE NULL END WHERE id = ?
      `);
      const insert = this.#database.prepare(`
        INSERT OR IGNORE INTO assets (id, folder_id, path, file_name, extension, size_bytes, modified_at, imported_at, offline_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
      `);
      for (const file of files) {
        const asset = matches.get(file.path);
        if (asset) {
          const duplicate = indexed.get(file.path) as { id: string } | undefined;
          if (duplicate && duplicate.id !== asset.id) {
            this.#database.prepare('DELETE FROM asset_search WHERE asset_id = ?').run(duplicate.id);
            this.#database.prepare('DELETE FROM asset_search_tokens WHERE asset_id = ?').run(duplicate.id);
          }
          removeDuplicate.run(file.path, asset.id);
          const nextFileName = path.basename(file.path);
          update.run(file.path, nextFileName, naturalSortKey(nextFileName), path.extname(file.path).toLowerCase(), file.size, file.modifiedAt,
            file.size, file.modifiedAt, asset.id);
          relocations.push({ assetId: asset.id, previousPath: asset.path, nextPath: file.path,
            previousFileName: asset.file_name, nextFileName });
        } else if (insert.run(randomUUID(), directory.rootId, file.path, path.basename(file.path),
          path.extname(file.path).toLowerCase(), file.size, file.modifiedAt, Date.now()).changes === 1) discovered += 1;
      }
      const moveUnmatched = this.#database.prepare('UPDATE assets SET path = ?, offline_at = ? WHERE id = ?');
      const offlineAt = Date.now();
      for (const asset of unmatched) {
        const destination = path.join(nextPath, path.relative(oldPath, asset.path));
        moveUnmatched.run(destination, offlineAt, asset.id);
        relocations.push({ assetId: asset.id, previousPath: asset.path, nextPath: destination,
          previousFileName: asset.file_name, nextFileName: asset.file_name });
      }
      this.#relocateCreatedDirectories(directory.rootId, oldPath, directory.rootId, nextPath);
      this.#applyScopeRelocations(scopeChanges);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    const nextDirectory = { ...directory, relativePath: path.relative(directory.rootPath, nextPath) };
    const folder = this.#describeFolder(nextDirectory);
    this.#publishChangedFolder(folder, nextDirectory, directory);
    return { ...relinkCatalogFolderResultSchema.parse({ folder, matched: matches.size, discovered, offline: folder.offlineCount }), relocations };
  }

  #ensureCreatedDirectories(): void {
    this.#database.exec('CREATE TABLE IF NOT EXISTS created_directories (root_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE, path TEXT NOT NULL, PRIMARY KEY(root_id, path))');
    this.#database.exec('CREATE TABLE IF NOT EXISTS missing_catalog_directories (path TEXT PRIMARY KEY)');
  }

  #relocateCreatedDirectories(rootId: string, oldPath: string, nextRootId: string, nextPath: string): void {
    const rows = this.#database.prepare('SELECT path FROM created_directories WHERE root_id = ? AND (path = ? OR (path >= ? AND path < ?))').all(rootId, oldPath, ...directoryAssetRange(oldPath)) as { path: string }[];
    for (const row of rows) {
      if (row.path !== oldPath && !row.path.startsWith(`${oldPath}${path.sep}`)) continue;
      this.#database.prepare('DELETE FROM created_directories WHERE root_id = ? AND path = ?').run(rootId, row.path);
      this.#database.prepare('INSERT OR IGNORE INTO created_directories (root_id, path) VALUES (?, ?)').run(nextRootId, nextPath + row.path.slice(oldPath.length));
    }
  }

  #describeFolder(directory: FolderDirectory, name?: string): CatalogFolder {
    const parent = path.dirname(directory.relativePath);
    const isRoot = !directory.relativePath;
    const count = this.#database.prepare(`SELECT COUNT(*) AS total, COUNT(assets.offline_at) AS offline FROM assets INDEXED BY assets_count_path_idx
      WHERE assets.removed_at IS NULL AND assets.path >= ? AND assets.path < ? ${folderDimensionCondition(this.#visibility)}`)
      .get(...directoryAssetRange(path.join(directory.rootPath, directory.relativePath))) as { total: number; offline: number };
    return {
      id: isRoot ? directory.rootId : stableDirectoryId(directory.rootId, directory.relativePath),
      parentId: isRoot ? null : parent === '.' ? directory.rootId : stableDirectoryId(directory.rootId, parent),
      rootId: directory.rootId,
      name: name ?? (path.basename(directory.relativePath || directory.rootPath) || directory.rootPath),
      assetCount: count.total, offlineCount: count.offline, depth: isRoot ? 0 : directory.relativePath.split(path.sep).length, isRoot
    };
  }

  #publishChangedFolder(folder: CatalogFolder, directory: FolderDirectory, previous?: FolderDirectory, preservedRevision?: number, updateAncestors = false): void {
    const oldId = previous && (previous.relativePath ? stableDirectoryId(previous.rootId, previous.relativePath) : previous.rootId);
    const upsert = this.#database.prepare(`INSERT OR REPLACE INTO folder_tree_snapshot
      (mode, id, parent_id, root_id, root_path, relative_path, name, depth, asset_count, offline_count, is_root, ordinal)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const nodes = this.#database.prepare(`WITH RECURSIVE branch AS (
      SELECT * FROM folder_tree_snapshot WHERE mode = ? AND id = ?
      UNION ALL
      SELECT child.* FROM folder_tree_snapshot child JOIN branch parent ON parent.id = child.parent_id WHERE child.mode = ?
    ) SELECT id, relative_path, name, asset_count, offline_count, ordinal FROM branch`);
    const remove = this.#database.prepare('DELETE FROM folder_tree_snapshot WHERE mode = ? AND id = ?');
    const modes = this.#database.prepare('SELECT mode FROM folder_tree_snapshot_state').all() as { mode: number }[];
    const activeMode = dimensionSnapshotMode(this.#visibility);
    const findNode = this.#database.prepare('SELECT asset_count, offline_count, ordinal FROM folder_tree_snapshot WHERE mode = ? AND id = ?');
    const snapshotState = this.#database.prepare('SELECT revision FROM folder_tree_snapshot_state WHERE mode = ?');
    const advance = this.#database.prepare('UPDATE folder_tree_snapshot_state SET revision = ? WHERE mode = ? AND revision = ?');
    for (const mode of new Set([activeMode, activeMode + 1, ...modes.map(({ mode }) => mode)])) {
      const branch = oldId ? nodes.all(mode, oldId, mode) as Array<{
        id: string; relative_path: string; name: string; asset_count: number; offline_count: number; ordinal: number;
      }> : [];
      for (const row of branch) remove.run(mode, row.id);
      const original = previous ? branch.find((row) => row.id === oldId)
        : findNode.get(mode, folder.id) as { asset_count: number; offline_count: number; ordinal: number } | undefined;
      // Counts already in the merged snapshot use that mode's RAW/JPEG
      // semantics. The worker will reconcile any changes to those counts.
      upsert.run(mode, folder.id, folder.parentId, folder.rootId, directory.rootPath, directory.relativePath,
        folder.name, folder.depth, original?.asset_count ?? folder.assetCount, original?.offline_count ?? folder.offlineCount,
        Number(folder.isRoot), original?.ordinal ?? 0);
      const state = snapshotState.get(mode) as { revision: number } | undefined;
      if (preservedRevision !== undefined && state?.revision === preservedRevision
        && (previous ? original : folder.isRoot || folder.parentId && findNode.get(mode, folder.parentId))) {
        // Add first so shared ancestors retain the moved branch's contribution.
        if (updateAncestors && previous && original) {
          this.#updateFolderSnapshotAncestors(mode, directory, original.asset_count, original.offline_count, true);
          this.#updateFolderSnapshotAncestors(mode, previous, original.asset_count, original.offline_count, false);
        }
        advance.run(this.#folderTreeVersion(), mode, preservedRevision);
      }
      if (!previous) continue;
      for (const row of branch) {
        if (row.id === oldId) continue;
        const suffix = path.relative(previous.relativePath || '.', row.relative_path);
        const relative = path.join(directory.relativePath, suffix);
        const parent = path.dirname(relative);
        const parentId = parent === '.' ? directory.rootId : stableDirectoryId(directory.rootId, parent);
        upsert.run(mode, stableDirectoryId(directory.rootId, relative), parentId, directory.rootId, directory.rootPath,
          relative, row.name, relative.split(path.sep).length, row.asset_count, row.offline_count, 0, row.ordinal);
      }
    }
  }

  async createFolder(input: CreateCatalogFolderInput): Promise<RenameCatalogFolderResult> {
    const parent = this.#resolveDirectory(input.parentFolderId);
    if (!parent) throw new Error('CATALOG_FOLDER_NOT_FOUND');
    const parentPath = path.join(parent.rootPath, parent.relativePath);
    for (let suffix = 1; ; suffix += 1) {
      const name = suffix === 1 ? '新建文件夹' : `新建文件夹 ${suffix}`;
      const destination = path.join(parentPath, name);
      try { await mkdir(destination); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw error;
      }
      const directory = { ...parent, relativePath: path.relative(parent.rootPath, destination) };
      this.#database.exec('BEGIN IMMEDIATE');
      try {
        const version = this.#folderTreeVersion();
        this.#database.prepare('INSERT INTO created_directories (root_id, path) VALUES (?, ?)').run(parent.rootId, destination);
        const folder = this.#describeFolder(directory, name);
        this.#publishChangedFolder(folder, directory, undefined, folder.assetCount === 0 ? version : undefined);
        this.#database.exec('COMMIT');
        this.#renamedFolderIds.delete(folder.id);
        return { folder };
      } catch (error) {
        this.#database.exec('ROLLBACK');
        await rmdir(destination).catch(() => undefined);
        throw error;
      }
    }
  }

  async renameFolder(input: RenameCatalogFolderInput): Promise<RenameCatalogFolderResult & { relocations: MoveCatalogFolderOperationResult['relocations'] }> {
    if (!input.name.trim() || input.name === '.' || input.name === '..' || /[\\/]/u.test(input.name) || input.name.includes('\0')) throw new Error('INVALID_FOLDER_NAME');
    const directory = this.#resolveDirectory(input.folderId);
    if (!directory) throw new Error('CATALOG_FOLDER_NOT_FOUND');
    const oldPath = path.join(directory.rootPath, directory.relativePath);
    const nextPath = path.join(path.dirname(oldPath), input.name);
    const scopeChanges = this.#scopeRelocations(oldPath, nextPath, directory.rootId, directory.relativePath ? directory.rootPath : nextPath);
    if (oldPath === nextPath) return { folder: this.#describeFolder(directory, input.name), relocations: [] };
    const nextDirectory = directory.relativePath ? { ...directory, relativePath: path.relative(directory.rootPath, nextPath) }
      : { ...directory, rootPath: nextPath };
    try {
      await stat(nextPath);
      throw new Error('FOLDER_NAME_ALREADY_EXISTS');
    } catch (error) {
      if (error instanceof Error && error.message === 'FOLDER_NAME_ALREADY_EXISTS') throw error;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await rename(oldPath, nextPath);
    const prefix = `${oldPath}${path.sep}`;
    const nextPrefix = `${nextPath}${path.sep}`;
    const relocations: MoveCatalogFolderOperationResult['relocations'] = [];
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const version = this.#folderTreeVersion();
      const canPreserveCounts = !this.#folderTreeHasOverlaps([directory.rootId], oldPath, nextPath) && !this.#hasIndexedFolderPath(directory.rootId, nextPath);
      const assets = this.#database.prepare('SELECT id, path, offline_at FROM assets INDEXED BY assets_count_path_idx WHERE folder_id = ? AND removed_at IS NULL AND path >= ? AND path < ?').all(directory.rootId, ...directoryAssetRange(oldPath)) as Array<{ id: string; path: string; offline_at: number | null }>;
      const updateAsset = this.#database.prepare('UPDATE assets SET path = ?, offline_at = NULL WHERE id = ?');
      for (const asset of assets) {
        const relocated = asset.path === oldPath ? nextPath : asset.path.startsWith(prefix) ? `${nextPrefix}${asset.path.slice(prefix.length)}` : null;
        if (relocated) {
          updateAsset.run(relocated, asset.id);
          relocations.push({ assetId: asset.id, previousPath: asset.path, nextPath: relocated, previousFileName: path.basename(asset.path), nextFileName: path.basename(relocated) });
        }
      }
      if (directory.relativePath === '') this.#database.prepare('UPDATE folders SET path = ?, name = ? WHERE id = ?').run(nextPath, input.name, directory.rootId);
      this.#relocateCreatedDirectories(directory.rootId, oldPath, directory.rootId, nextPath);
      this.#applyScopeRelocations(scopeChanges);
      const folder = this.#describeFolder(nextDirectory, input.name);
      this.#publishChangedFolder(folder, nextDirectory, directory,
        canPreserveCounts && assets.every((asset) => asset.offline_at === null) ? version : undefined);
      this.#database.exec('COMMIT');
      this.#renamedFolderIds.delete(folder.id);
      if (folder.id !== input.folderId) {
        this.#renamedFolderIds.add(input.folderId);
        if (this.#renamedFolderIds.size > 2_048) this.#renamedFolderIds.delete(this.#renamedFolderIds.keys().next().value!);
      }
      return { folder, relocations };
    } catch (error) {
      this.#database.exec('ROLLBACK');
      try { await rename(nextPath, oldPath); } catch { /* preserve the database error */ }
      throw error;
    }
  }

  async moveFolder(input: MoveCatalogFolderInput): Promise<MoveCatalogFolderOperationResult> {
    if (input.sourceFolderId === input.targetFolderId) throw new Error('FOLDER_MOVE_INTO_SELF');
    const source = this.#resolveDirectory(input.sourceFolderId);
    const target = this.#resolveDirectory(input.targetFolderId);
    if (!source || !target) throw new Error('CATALOG_FOLDER_NOT_FOUND');
    const sourcePath = path.join(source.rootPath, source.relativePath);
    const targetPath = path.join(target.rootPath, target.relativePath);
    const nextPath = path.join(targetPath, path.basename(sourcePath));
    const scopeChanges = this.#scopeRelocations(sourcePath, nextPath, target.rootId, target.rootPath);
    const sourcePrefix = `${sourcePath}${path.sep}`;
    if (targetPath === sourcePath || targetPath.startsWith(sourcePrefix)) throw new Error('FOLDER_MOVE_INTO_DESCENDANT');
    if (path.dirname(sourcePath) === targetPath) throw new Error('FOLDER_ALREADY_IN_TARGET');
    try {
      await stat(nextPath);
      throw new Error('FOLDER_NAME_ALREADY_EXISTS');
    } catch (error) {
      if (error instanceof Error && error.message === 'FOLDER_NAME_ALREADY_EXISTS') throw error;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const affected = this.#database.prepare(`
      SELECT id, path, file_name, offline_at FROM assets INDEXED BY assets_count_path_idx
      WHERE folder_id = ? AND removed_at IS NULL AND path >= ? AND path < ?
    `).all(source.rootId, ...directoryAssetRange(sourcePath)) as Array<{ id: string; path: string; file_name: string; offline_at: number | null }>;
    await rename(sourcePath, nextPath);
    const nextPrefix = `${nextPath}${path.sep}`;
    const relocations = affected.map((asset) => {
      const nextAssetPath = asset.path === sourcePath ? nextPath : `${nextPrefix}${asset.path.slice(sourcePrefix.length)}`;
      return { assetId: asset.id, previousPath: asset.path, nextPath: nextAssetPath, previousFileName: asset.file_name, nextFileName: path.basename(nextAssetPath) };
    });
    this.#database.exec('BEGIN IMMEDIATE');
    const nextDirectory = { ...target, relativePath: path.relative(target.rootPath, nextPath) };
    try {
      const version = this.#folderTreeVersion();
      const separateRoots = !source.rootPath.startsWith(target.rootPath + path.sep) && !target.rootPath.startsWith(source.rootPath + path.sep);
      const canAdvance = (source.rootId === target.rootId || separateRoots)
        && !this.#folderTreeHasOverlaps([source.rootId, target.rootId], sourcePath, nextPath) && !this.#hasIndexedFolderPath(target.rootId, nextPath)
        && affected.every((asset) => asset.offline_at === null);
      const update = this.#database.prepare('UPDATE assets SET folder_id = ?, path = ?, offline_at = NULL WHERE id = ?');
      for (const item of relocations) update.run(target.rootId, item.nextPath, item.assetId);
      this.#relocateCreatedDirectories(source.rootId, sourcePath, target.rootId, nextPath);
      this.#applyScopeRelocations(scopeChanges);
      this.#database.prepare('INSERT OR IGNORE INTO created_directories (root_id, path) VALUES (?, ?)').run(target.rootId, nextPath);
      if (source.relativePath === '') this.#database.prepare('UPDATE folders SET removed_at = ? WHERE id = ? AND removed_at IS NULL').run(Date.now(), source.rootId);
      const folder = this.#describeFolder(nextDirectory);
      this.#publishChangedFolder(folder, nextDirectory, source, canAdvance ? version : undefined, true);
      this.#database.exec('COMMIT');
      return { folder, relocations };
    } catch (error) {
      this.#database.exec('ROLLBACK');
      try { await rename(nextPath, sourcePath); } catch { /* preserve the database error */ }
      throw error;
    }
  }

  listFolderPaths(): string[] {
    return (this.#database.prepare('SELECT path FROM folders WHERE removed_at IS NULL ORDER BY path').all() as { path: string }[]).map((row) => row.path);
  }

  listAlbums(mergeRawPairs = false): CatalogAlbum[] {
    const rows = this.#database.prepare(`
      SELECT albums.id, albums.name, albums.created_at, albums.updated_at,
        ${mergeRawPairs ? `COUNT(CASE WHEN NOT (${pairedRawCondition('EXISTS (SELECT 1 FROM album_assets WHERE album_id = albums.id AND asset_id = companion.id)')}) THEN assets.id END)` : 'COUNT(assets.id)'} AS asset_count
      FROM albums
      LEFT JOIN album_assets ON album_assets.album_id = albums.id
      LEFT JOIN assets ON assets.id = album_assets.asset_id AND assets.removed_at IS NULL AND assets.offline_at IS NULL
      GROUP BY albums.id
      ORDER BY albums.name COLLATE NOCASE ASC, albums.id ASC
    `).all() as Array<{
      id: string; name: string; created_at: number; updated_at: number; asset_count: number;
    }>;
    return rows.map((row) => catalogAlbumSchema.parse({
      id: row.id,
      name: row.name,
      assetCount: row.asset_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  #smartCollectionCountPlan(id?: string, mergeRawPairs = false) {
    const rows = this.#database.prepare(`SELECT id, name, rule_json, is_default FROM smart_collections
      ${id ? 'WHERE id = ?' : ''} ORDER BY is_default DESC, created_at, name COLLATE NOCASE`)
      .all(...(id ? [id] : [])) as Array<{ id: string; name: string; rule_json: string; is_default: number }>;
    const entries = rows.map((row) => {
      const rule = smartCollectionRuleSchema.parse(JSON.parse(row.rule_json));
      const { sql, values } = this.#compileSmartCollection(rule);
      const visible = 'assets.removed_at IS NULL AND assets.offline_at IS NULL';
      const onlyUnanalyzed = rule.scope.all && !rule.scope.favorites && !rule.scope.folders && !rule.scope.albums
        && rule.scope.folderIds.length === 0 && rule.scope.albumIds.length === 0 && rule.match === 'all'
        && rule.conditions.length === 1 && rule.conditions[0]?.field === 'analyzed'
        && rule.conditions[0].operator === 'eq' && rule.conditions[0].value === false;
      const sameRulePreview = pairedRawCondition(`EXISTS (
        SELECT 1 FROM assets WHERE assets.id = companion.id AND (${sql})
      )`);
      const count = mergeRawPairs ? {
        sql: `SELECT COUNT(*) AS value FROM assets WHERE ${visible} AND (${sql}) AND NOT (${sameRulePreview})`,
        values: [...values, ...values]
      } : onlyUnanalyzed ? {
        sql: `SELECT (SELECT COUNT(*) FROM assets WHERE ${visible}) - ${this.#tableExists('analysis_revisions')
          ? `(SELECT COUNT(DISTINCT assets.id) FROM analysis_revisions CROSS JOIN assets ON assets.id = analysis_revisions.asset_id WHERE ${visible})`
          : '0'} AS value`,
        values: []
      } : { sql: `SELECT COUNT(*) AS value FROM assets WHERE ${visible} AND (${sql})`, values };
      return { row, rule, count, needsExif: rule.conditions.some((condition) => EXIF_FIELDS.has(condition.field)) };
    });
    const queries = entries.map(({ count }) => count);
    if (entries.some(({ needsExif }) => needsExif)) queries.push({ sql: `
      SELECT EXISTS (
        SELECT 1 FROM assets LEFT JOIN asset_exif ON asset_exif.asset_id = assets.id
        WHERE assets.removed_at IS NULL AND assets.offline_at IS NULL
          AND (asset_exif.asset_id IS NULL OR asset_exif.source_size != assets.size_bytes OR asset_exif.source_modified_at != assets.modified_at)
      ) AS value`, values: [] });
    const result = (counts: number[]) => entries.map(({ row, rule, needsExif }, index) => catalogSmartCollectionSchema.parse({
      id: row.id, name: row.name, rule, assetCount: counts[index], isDefault: Boolean(row.is_default),
      indexing: needsExif && counts[entries.length] === 1
    }));
    return { queries, result };
  }

  listSmartCollections(id?: string, mergeRawPairs = false): CatalogSmartCollection[] {
    const plan = this.#smartCollectionCountPlan(id, mergeRawPairs);
    return plan.result(plan.queries.map(({ sql, values }) => (this.#database.prepare(sql).get(...values) as { value: number }).value));
  }

  listSmartCollectionsInBackground(id?: string, mergeRawPairs = false): Promise<CatalogSmartCollection[]> {
    if (this.#closed) return Promise.resolve([]);
    if (this.#databasePath === ':memory:') return Promise.resolve(this.listSmartCollections(id, mergeRawPairs));
    const key = `${this.#databaseVersion()}:${Number(mergeRawPairs)}`;
    if (!id && this.#smartCollectionCounts?.key === key) return this.#smartCollectionCounts.pending;
    const pending = this.#countTail.then(async () => {
      if (this.#closed) return [];
      const plan = this.#smartCollectionCountPlan(id, mergeRawPairs);
      return plan.result(await this.#countsOnWorker(plan.queries));
    });
    this.#countTail = pending.catch(() => undefined);
    if (!id) this.#smartCollectionCounts = { key, pending };
    void pending.catch(() => {
      if (this.#smartCollectionCounts?.pending === pending) this.#smartCollectionCounts = null;
    });
    return pending;
  }

  isCustomSmartCollection(id: string): boolean {
    return Boolean(this.#database.prepare('SELECT 1 FROM smart_collections WHERE id = ? AND is_default = 0').get(id));
  }

  hasExifSmartCollections(): boolean {
    const rows = this.#database.prepare('SELECT rule_json FROM smart_collections').all() as Array<{ rule_json: string }>;
    return rows.some((row) => smartCollectionRuleSchema.parse(JSON.parse(row.rule_json)).conditions.some((condition) => EXIF_FIELDS.has(condition.field)));
  }

  listExifIndexCandidates(limit = 16, afterId = ''): string[] {
    return (this.#database.prepare(`
      SELECT assets.id FROM assets LEFT JOIN asset_exif ON asset_exif.asset_id = assets.id
      WHERE assets.removed_at IS NULL AND assets.offline_at IS NULL
        AND assets.id > ? AND (asset_exif.asset_id IS NULL OR asset_exif.source_size != assets.size_bytes OR asset_exif.source_modified_at != assets.modified_at)
      ORDER BY assets.id LIMIT ?
    `).all(afterId, limit) as Array<{ id: string }>).map((row) => row.id);
  }

  listDimensionIndexCandidates(limit = 4, priorityFolderId?: string | null, afterId = '', recentFirst = false): string[] {
    const directory = priorityFolderId ? this.#resolveDirectory(priorityFolderId) : null;
    const pathRange = priorityFolderId ? (directory ? directoryAssetRange(path.join(directory.rootPath, directory.relativePath)) : ['', '']) : null;
    const usePathIndex = priorityFolderId && this.#folderPlanningSize(priorityFolderId) < 50_000;
    return (this.#database.prepare(`
      SELECT assets.id FROM assets ${usePathIndex ? 'INDEXED BY sqlite_autoindex_assets_2' : recentFirst ? 'INDEXED BY assets_modified_at_idx' : 'INDEXED BY sqlite_autoindex_assets_1'}
      LEFT JOIN asset_exif indexed_dimensions ON indexed_dimensions.asset_id = assets.id
        AND indexed_dimensions.source_size = assets.size_bytes
        AND indexed_dimensions.source_modified_at = assets.modified_at
        AND indexed_dimensions.dimension_version = 1
      WHERE assets.removed_at IS NULL AND assets.offline_at IS NULL AND indexed_dimensions.asset_id IS NULL
        AND ${recentFirst ? `(? = '' OR assets.modified_at < (SELECT modified_at FROM assets WHERE id = ?)
          OR (assets.modified_at = (SELECT modified_at FROM assets WHERE id = ?) AND assets.id < ?))` : 'assets.id > ?'}
        ${pathRange ? 'AND assets.path >= ? AND assets.path < ?' : ''}
      ORDER BY ${recentFirst ? 'assets.modified_at DESC, assets.id DESC' : 'assets.id'}
      LIMIT ?
    `).all(...(recentFirst ? [afterId, afterId, afterId, afterId] : [afterId]), ...(pathRange ?? []), Math.max(1, Math.min(32, Math.trunc(limit)))) as Array<{ id: string }>).map((row) => row.id);
  }

  #unindexedDimensionCountQuery(folderId?: string | null): Pick<AssetCountQuery, 'sql' | 'values'> {
    const directory = folderId ? this.#resolveDirectory(folderId) : null;
    const pathRange = folderId ? (directory ? directoryAssetRange(path.join(directory.rootPath, directory.relativePath)) : ['', '']) : null;
    const sql = `
      SELECT COUNT(*) AS value FROM assets ${pathRange ? 'INDEXED BY sqlite_autoindex_assets_2' : ''}
      LEFT JOIN asset_exif indexed_dimensions ON indexed_dimensions.asset_id = assets.id
        AND indexed_dimensions.source_size = assets.size_bytes
        AND indexed_dimensions.source_modified_at = assets.modified_at
        AND indexed_dimensions.dimension_version = 1
      WHERE assets.removed_at IS NULL AND assets.offline_at IS NULL AND indexed_dimensions.asset_id IS NULL
        ${pathRange ? 'AND assets.path >= ? AND assets.path < ?' : ''}
    `;
    return { sql, values: pathRange ?? [] };
  }

  countUnindexedDimensions(folderId?: string | null): number {
    const { sql, values } = this.#unindexedDimensionCountQuery(folderId);
    return (this.#database.prepare(sql).get(...values) as { value: number }).value;
  }

  countUnindexedDimensionsInBackground(folderId?: string | null): Promise<number> {
    const count = this.#countTail.then(() => {
      if (this.#closed) return 0;
      if (this.#databasePath === ':memory:') return this.countUnindexedDimensions(folderId);
      return this.#countOnWorker(this.#unindexedDimensionCountQuery(folderId));
    });
    this.#countTail = count.catch(() => undefined);
    return count;
  }

  saveExifDetails(assetId: string, details: FileDetails): void {
    const asset = this.resolveAssetFile(assetId);
    if (!asset || asset.sizeBytes !== details.sizeBytes || asset.modifiedAt !== Math.trunc(details.modifiedAt)) return;
    this.#writeDimensions(assetId, (details.width ?? 0) > 0 && (details.height ?? 0) > 0, () => this.#database.prepare(`
      INSERT INTO asset_exif (asset_id, source_size, source_modified_at, width, height, dimension_version, camera_make, camera_model, lens_make, lens_model, city, country, taken_at, exposure_seconds, aperture, focal_length, iso)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_id) DO UPDATE SET
        source_size = excluded.source_size, source_modified_at = excluded.source_modified_at,
        width = excluded.width, height = excluded.height, dimension_version = 1, camera_make = excluded.camera_make, camera_model = excluded.camera_model,
        lens_make = excluded.lens_make, lens_model = excluded.lens_model, city = excluded.city, country = excluded.country,
        taken_at = excluded.taken_at, exposure_seconds = excluded.exposure_seconds, aperture = excluded.aperture,
        focal_length = excluded.focal_length, iso = excluded.iso
    `).run(assetId, asset.sizeBytes, asset.modifiedAt, details.width ?? null, details.height ?? null,
      details.cameraMake ?? null, details.cameraModel ?? null, details.lensMake ?? null, details.lensModel ?? null,
      details.city ?? null, details.country ?? null, details.takenAt ? Date.parse(details.takenAt) : null,
      details.exposureSeconds ?? null, details.aperture ?? null, details.focalLength ?? null, details.iso ?? null));
    this.#countCache.clear();
  }

  getCachedFileDetails(assetIds: readonly string[]): Record<string, FileDetails | null> {
    const ids = [...new Set(assetIds)].slice(0, 256);
    if (!ids.length || !this.#tableExists('asset_exif')) return {};
    const rows = this.#database.prepare(`
      SELECT assets.id, assets.path, assets.size_bytes, assets.modified_at,
        asset_exif.width, asset_exif.height, asset_exif.camera_make, asset_exif.camera_model,
        asset_exif.lens_make, asset_exif.lens_model, asset_exif.city, asset_exif.country,
        asset_exif.taken_at, asset_exif.exposure_seconds, asset_exif.aperture, asset_exif.focal_length, asset_exif.iso
      FROM assets INDEXED BY sqlite_autoindex_assets_1 LEFT JOIN asset_exif ON asset_exif.asset_id = assets.id
        AND asset_exif.source_size = assets.size_bytes AND asset_exif.source_modified_at = assets.modified_at
      WHERE assets.id IN (${ids.map(() => '?').join(',')}) AND assets.removed_at IS NULL
    `).all(...ids) as Array<{
      id: string; path: string; size_bytes: number; modified_at: number;
      width: number | null; height: number | null; camera_make: string | null; camera_model: string | null;
      lens_make: string | null; lens_model: string | null; city: string | null; country: string | null;
      taken_at: number | null; exposure_seconds: number | null; aperture: number | null; focal_length: number | null; iso: number | null;
    }>;
    return Object.fromEntries(rows.map((row) => [row.id, row.width === null && row.height === null && row.camera_make === null
      && row.camera_model === null && row.lens_make === null && row.lens_model === null && row.city === null
      && row.country === null && row.taken_at === null && row.exposure_seconds === null && row.aperture === null
      && row.focal_length === null && row.iso === null ? null : {
        path: row.path, sizeBytes: row.size_bytes, modifiedAt: row.modified_at,
        ...(row.width ? { width: row.width } : {}), ...(row.height ? { height: row.height } : {}),
        ...(row.camera_make ? { cameraMake: row.camera_make, camera: [row.camera_make, row.camera_model].filter(Boolean).join(' ') } : {}),
        ...(row.camera_model ? { cameraModel: row.camera_model } : {}),
        ...(row.lens_make ? { lensMake: row.lens_make } : {}), ...(row.lens_model ? { lensModel: row.lens_model, lens: row.lens_model } : {}),
        ...(row.city ? { city: row.city } : {}), ...(row.country ? { country: row.country } : {}),
        ...(row.taken_at ? { takenAt: new Date(row.taken_at).toISOString() } : {}),
        ...(row.exposure_seconds ? { exposureSeconds: row.exposure_seconds, exposure: row.exposure_seconds < 1 ? `1/${Math.round(1 / row.exposure_seconds)} s` : `${row.exposure_seconds} s` } : {}),
        ...(row.aperture ? { aperture: row.aperture } : {}), ...(row.focal_length ? { focalLength: row.focal_length } : {}), ...(row.iso ? { iso: row.iso } : {})
      }]));
  }

  #hasStoredDimensions(assetId: string): boolean {
    return Boolean(this.#database.prepare(`
      SELECT 1 FROM assets JOIN asset_exif ON asset_exif.asset_id = assets.id
      WHERE assets.id = ? AND assets.removed_at IS NULL AND assets.size_bytes = asset_exif.source_size
        AND assets.modified_at = asset_exif.source_modified_at AND asset_exif.width > 0 AND asset_exif.height > 0
    `).get(assetId));
  }

  hasCurrentDimensions(assetId: string): boolean {
    return Boolean(this.#database.prepare(`
      SELECT 1 FROM assets JOIN asset_exif ON asset_exif.asset_id = assets.id
      WHERE assets.id = ? AND assets.removed_at IS NULL AND assets.size_bytes = asset_exif.source_size
        AND assets.modified_at = asset_exif.source_modified_at AND asset_exif.width > 0 AND asset_exif.height > 0
        AND asset_exif.dimension_version = 1
    `).get(assetId));
  }

  saveDimensions(assetId: string, width: number, height: number): void {
    if (!(width > 0 && height > 0)) return;
    this.#writeDimensions(assetId, true, () => this.#database.prepare(`
      INSERT INTO asset_exif (asset_id, source_size, source_modified_at, width, height, dimension_version)
      SELECT id, size_bytes, modified_at, ?, ?, 1 FROM assets WHERE id = ? AND removed_at IS NULL
      ON CONFLICT(asset_id) DO UPDATE SET
        source_size = excluded.source_size, source_modified_at = excluded.source_modified_at,
        width = excluded.width, height = excluded.height, dimension_version = 1
    `).run(width, height, assetId));
    this.#countCache.clear();
  }

  currentDimensions(assetIds: readonly string[]): Map<string, { width: number; height: number }> {
    const result = new Map<string, { width: number; height: number }>();
    for (let offset = 0; offset < assetIds.length; offset += 400) {
      const ids = assetIds.slice(offset, offset + 400);
      if (!ids.length) continue;
      const placeholders = ids.map(() => '?').join(',');
      const rows = this.#database.prepare(`
        SELECT assets.id, asset_exif.width, asset_exif.height FROM assets
        JOIN asset_exif ON asset_exif.asset_id = assets.id
        WHERE assets.id IN (${placeholders}) AND assets.size_bytes = asset_exif.source_size
          AND assets.modified_at = asset_exif.source_modified_at
          AND asset_exif.width > 0 AND asset_exif.height > 0 AND asset_exif.dimension_version = 1
      `).all(...ids) as Array<{ id: string; width: number; height: number }>;
      for (const row of rows) result.set(row.id, { width: row.width, height: row.height });
    }
    return result;
  }

  saveSmartCollection(rawInput: SaveSmartCollectionInput): CatalogSmartCollection {
    return this.listSmartCollections(this.#writeSmartCollection(rawInput))[0]!;
  }

  async saveSmartCollectionInBackground(rawInput: SaveSmartCollectionInput, mergeRawPairs = false): Promise<CatalogSmartCollection> {
    const [saved] = await this.listSmartCollectionsInBackground(this.#writeSmartCollection(rawInput), mergeRawPairs);
    if (!saved) throw new Error('SMART_COLLECTION_NOT_FOUND');
    return saved;
  }

  #writeSmartCollection(rawInput: SaveSmartCollectionInput): string {
    const input = saveSmartCollectionInputSchema.parse(rawInput);
    this.#compileSmartCollection(input.rule);
    const id = input.id ?? randomUUID();
    const now = Date.now();
    if (input.id) {
      if (!this.#database.prepare('SELECT 1 FROM smart_collections WHERE id = ?').get(id)) throw new Error('SMART_COLLECTION_NOT_FOUND');
      this.#database.prepare('UPDATE smart_collections SET name = ?, rule_json = ?, updated_at = ? WHERE id = ?').run(input.name, JSON.stringify(input.rule), now, id);
    } else {
      this.#database.prepare('INSERT INTO smart_collections (id, name, rule_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)').run(id, input.name, JSON.stringify(input.rule), now, now);
    }
    return id;
  }

  deleteSmartCollection(id: string): void {
    this.#database.prepare('DELETE FROM smart_collections WHERE id = ?').run(id);
  }

  #findSmartCollectionRule(id: string): SmartCollectionRule | null {
    const row = this.#database.prepare('SELECT rule_json FROM smart_collections WHERE id = ?').get(id) as { rule_json: string } | undefined;
    return row ? smartCollectionRuleSchema.parse(JSON.parse(row.rule_json)) : null;
  }

  #scopeRelocations(sourcePath: string, nextPath: string, targetRootId: string, targetRootPath: string): Map<string, string> {
    const changes = new Map<string, string>();
    const rules = this.#database.prepare('SELECT rule_json FROM smart_collections').all() as Array<{ rule_json: string }>;
    const ids = new Set(rules.flatMap((row) => smartCollectionRuleSchema.parse(JSON.parse(row.rule_json)).scope.folderIds));
    for (const id of ids) {
      const directory = this.#resolveDirectory(id);
      if (!directory) continue;
      const currentPath = path.join(directory.rootPath, directory.relativePath);
      if (currentPath !== sourcePath && !currentPath.startsWith(`${sourcePath}${path.sep}`)) continue;
      const relocated = currentPath === sourcePath ? nextPath : path.join(nextPath, path.relative(sourcePath, currentPath));
      const relative = path.relative(targetRootPath, relocated);
      changes.set(id, relative && relative !== '.' ? stableDirectoryId(targetRootId, relative) : targetRootId);
    }
    return changes;
  }

  #applyScopeRelocations(changes: Map<string, string>): void {
    if (!changes.size) return;
    const rows = this.#database.prepare('SELECT id, rule_json FROM smart_collections').all() as Array<{ id: string; rule_json: string }>;
    const update = this.#database.prepare('UPDATE smart_collections SET rule_json = ?, updated_at = ? WHERE id = ?');
    for (const row of rows) {
      const rule = smartCollectionRuleSchema.parse(JSON.parse(row.rule_json));
      const nextIds = [...new Set(rule.scope.folderIds.map((id) => changes.get(id) ?? id))];
      if (nextIds.every((id, index) => id === rule.scope.folderIds[index]) && nextIds.length === rule.scope.folderIds.length) continue;
      update.run(JSON.stringify({ ...rule, scope: { ...rule.scope, folderIds: nextIds } }), Date.now(), row.id);
    }
  }

  #compileSmartCollection(rule: SmartCollectionRule): { sql: string; values: Array<string | number> } {
    const values: Array<string | number> = [];
    const scopeParts: string[] = [];
    if (rule.scope.all) scopeParts.push('1');
    if (rule.scope.favorites) scopeParts.push('favorite = 1');
    if (rule.scope.folders) scopeParts.push('folder_id IN (SELECT id FROM folders WHERE removed_at IS NULL)');
    if (rule.scope.albums) scopeParts.push('id IN (SELECT asset_id FROM album_assets)');
    for (const id of rule.scope.folderIds) {
      const directory = this.#resolveDirectory(id);
      if (!directory) continue;
      scopeParts.push('(path >= ? AND path < ?)');
      values.push(...directoryAssetRange(path.join(directory.rootPath, directory.relativePath)));
    }
    if (rule.scope.albumIds.length) {
      scopeParts.push(`id IN (SELECT asset_id FROM album_assets WHERE album_id IN (${rule.scope.albumIds.map(() => '?').join(',')}))`);
      values.push(...rule.scope.albumIds);
    }
    const conditions: string[] = [];
    for (const condition of rule.conditions) {
      const { field, operator, value } = condition;
      const compare = (expression: string, kind: 'number' | 'string' | 'boolean'): string => {
        if (operator === 'isSet' || operator === 'isNotSet') return `${expression} IS ${operator === 'isSet' ? 'NOT ' : ''}NULL`;
        if (kind === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) throw new Error('SMART_COLLECTION_INVALID_VALUE');
        if (kind === 'string' && typeof value !== 'string') throw new Error('SMART_COLLECTION_INVALID_VALUE');
        if (kind === 'boolean' && typeof value !== 'boolean') throw new Error('SMART_COLLECTION_INVALID_VALUE');
        if (operator === 'regex') {
          if (kind !== 'string' || typeof value !== 'string') throw new Error('SMART_COLLECTION_INVALID_OPERATOR');
          validateSmartRegex(value);
          values.push(value);
          return `smart_regexp(?, ${expression}) = 1`;
        }
        if (operator === 'contains' || operator === 'notContains' || operator === 'startsWith' || operator === 'endsWith') {
          if (kind !== 'string') throw new Error('SMART_COLLECTION_INVALID_OPERATOR');
          const escaped = escapeLike(value as string);
          values.push(operator === 'startsWith' ? `${escaped}%` : operator === 'endsWith' ? `%${escaped}` : `%${escaped}%`);
          return `${expression} ${operator === 'notContains' ? 'NOT ' : ''}LIKE ? ESCAPE '\\'`;
        }
        const sqlOperator = { eq: '=', ne: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[operator];
        if (!sqlOperator || (kind === 'boolean' && !['eq', 'ne'].includes(operator))) throw new Error('SMART_COLLECTION_INVALID_OPERATOR');
        values.push(kind === 'boolean' ? Number(value) : value as string | number);
        return `${expression}${kind === 'string' ? ' COLLATE NOCASE' : ''} ${sqlOperator} ?`;
      };
      const columns: Partial<Record<typeof field, [string, 'number' | 'string' | 'boolean']>> = {
        rating: ['rating', 'number'], favorite: ['favorite', 'boolean'], flag: ['flag', 'string'], labelColor: ['label_color', 'string'],
        fileName: ['file_name', 'string'], format: ["SUBSTR(extension, 2)", 'string'], sizeBytes: ['size_bytes', 'number'],
        modifiedAt: ['modified_at', 'number'], importedAt: ['imported_at', 'number'], offline: ['(offline_at IS NOT NULL)', 'boolean']
      };
      if (columns[field]) {
        const [expression, kind] = columns[field]!;
        conditions.push(compare(expression, kind));
      } else if (EXIF_FIELDS.has(field)) {
        const exifColumns: Record<string, [string, 'number' | 'string']> = {
          width: ['width', 'number'], height: ['height', 'number'], cameraMake: ['camera_make', 'string'],
          cameraModel: ['camera_model', 'string'], lensMake: ['lens_make', 'string'], lensModel: ['lens_model', 'string'],
          city: ['city', 'string'], country: ['country', 'string'], takenAt: ['taken_at', 'number'],
          exposureSeconds: ['exposure_seconds', 'number'], aperture: ['aperture', 'number'], focalLength: ['focal_length', 'number'], iso: ['iso', 'number']
        };
        const [column, kind] = exifColumns[field]!;
        const comparison = compare(`asset_exif.${column}`, kind);
        conditions.push(`EXISTS (SELECT 1 FROM asset_exif WHERE asset_exif.asset_id = assets.id AND asset_exif.source_size = assets.size_bytes AND asset_exif.source_modified_at = assets.modified_at AND ${comparison})`);
      } else if (field === 'importedWithinDays') {
        if (typeof value !== 'number' || value < 0 || !Number.isFinite(value) || operator !== 'lte') throw new Error('SMART_COLLECTION_INVALID_VALUE');
        values.push(Date.now() - value * 86_400_000);
        conditions.push('imported_at >= ?');
      } else if (field === 'analyzed' || field === 'generated') {
        if (typeof value !== 'boolean' || !['eq', 'ne'].includes(operator)) throw new Error('SMART_COLLECTION_INVALID_VALUE');
        const table = field === 'analyzed' ? 'analysis_revisions' : 'generation_results';
        const exists = this.#tableExists(table);
        const active = field === 'generated' && exists && this.#columnExists(table, 'trashed_at') ? ' AND trashed_at IS NULL' : '';
        const expression = exists ? `EXISTS (SELECT 1 FROM ${table} WHERE asset_id = assets.id${active})` : '0';
        conditions.push((operator === 'eq') === value ? expression : `NOT (${expression})`);
      } else if (field === 'reviewState') {
        if (typeof value !== 'string' || !['undecided', 'accepted', 'preferred', 'rejected'].includes(value) || !['eq', 'ne'].includes(operator)) throw new Error('SMART_COLLECTION_INVALID_VALUE');
        if (!this.#tableExists('generation_results')) { conditions.push('0'); continue; }
        const active = this.#columnExists('generation_results', 'trashed_at') ? ' AND trashed_at IS NULL' : '';
        values.push(value);
        conditions.push(`${operator === 'ne' ? 'NOT ' : ''}EXISTS (SELECT 1 FROM generation_results WHERE asset_id = assets.id AND review_state = ?${active})`);
      } else if (field === 'tag' || field === 'albumName') {
        if (typeof value !== 'string' || !['eq', 'ne', 'contains', 'notContains', 'startsWith', 'endsWith', 'regex'].includes(operator)) throw new Error('SMART_COLLECTION_INVALID_VALUE');
        const table = field === 'tag' ? 'asset_tags JOIN tags ON tags.id = asset_tags.tag_id' : 'album_assets JOIN albums ON albums.id = album_assets.album_id';
        const assetColumn = field === 'tag' ? 'asset_tags.asset_id' : 'album_assets.asset_id';
        const nameColumn = field === 'tag' ? 'tags.name' : 'albums.name';
        const negative = operator === 'ne' || operator === 'notContains';
        const positiveOperator = operator === 'ne' ? 'eq' : operator === 'notContains' ? 'contains' : operator;
        if (operator === 'regex') validateSmartRegex(value);
        const pattern = positiveOperator === 'eq' || positiveOperator === 'regex' ? value : positiveOperator === 'startsWith' ? `${escapeLike(value)}%` : positiveOperator === 'endsWith' ? `%${escapeLike(value)}` : `%${escapeLike(value)}%`;
        values.push(pattern);
        conditions.push(`${negative ? 'NOT ' : ''}EXISTS (SELECT 1 FROM ${table} WHERE ${assetColumn} = assets.id AND ${positiveOperator === 'regex' ? `smart_regexp(?, ${nameColumn}) = 1` : `${nameColumn} ${positiveOperator === 'eq' ? 'COLLATE NOCASE = ?' : "LIKE ? ESCAPE '\\'"}`})`);
      } else if (field === 'folderName') {
        if (typeof value !== 'string' || !['eq', 'ne', 'contains', 'notContains', 'regex'].includes(operator)) throw new Error('SMART_COLLECTION_INVALID_VALUE');
        const regex = operator === 'regex' ? validateSmartRegex(value) : null;
        const folders = this.listFolders().filter((folder) => regex ? regex.test(folder.name) : operator === 'eq' || operator === 'ne' ? folder.name.toLocaleLowerCase() === value.toLocaleLowerCase() : folder.name.toLocaleLowerCase().includes(value.toLocaleLowerCase()));
        const ids = folders.map((folder) => folder.id);
        const clauses = ids.map((id) => {
          const directory = this.#resolveDirectory(id)!;
          values.push(...directoryAssetRange(path.join(directory.rootPath, directory.relativePath)));
          return '(path >= ? AND path < ?)';
        });
        conditions.push(`${operator === 'ne' || operator === 'notContains' ? 'NOT ' : ''}(${clauses.length ? clauses.join(' OR ') : '0'})`);
      }
    }
    return { sql: `(${scopeParts.length ? scopeParts.join(' OR ') : '0'}) AND (${conditions.length ? conditions.join(rule.match === 'all' ? ' AND ' : ' OR ') : '1'})`, values };
  }

  saveAlbum(rawInput: SaveCatalogAlbumInput, mergeRawPairs = false): CatalogAlbum {
    const input = saveCatalogAlbumInputSchema.parse(rawInput);
    const normalizedName = normalizeSearchText(input.name);
    const duplicate = this.#database.prepare(`
      SELECT id FROM albums WHERE normalized_name = ? AND id != ?
    `).get(normalizedName, input.id ?? '') as { id: string } | undefined;
    if (duplicate) throw new Error('ALBUM_NAME_EXISTS');
    const now = Date.now();
    const id = input.id ?? randomUUID();
    if (input.id) {
      const result = this.#database.prepare(`
        UPDATE albums SET name = ?, normalized_name = ?, updated_at = ? WHERE id = ?
      `).run(input.name, normalizedName, now, id);
      if (result.changes !== 1) throw new Error('ALBUM_NOT_FOUND');
    } else {
      this.#database.prepare(`
        INSERT INTO albums (id, name, normalized_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
      `).run(id, input.name, normalizedName, now, now);
    }
    return this.#findAlbum(id, mergeRawPairs);
  }

  deleteAlbum(albumId: string): void {
    if (this.#database.prepare('DELETE FROM albums WHERE id = ?').run(albumId).changes !== 1) {
      throw new Error('ALBUM_NOT_FOUND');
    }
  }

  updateAlbumAssets(rawInput: UpdateCatalogAlbumAssetsInput, mergeRawPairs = false): CatalogAlbum {
    const input = updateCatalogAlbumAssetsInputSchema.parse(rawInput);
    const album = this.#database.prepare('SELECT id FROM albums WHERE id = ?').get(input.albumId);
    if (!album) throw new Error('ALBUM_NOT_FOUND');
    if (new Set(input.assetIds).size !== input.assetIds.length) throw new Error('DUPLICATE_ASSET_ID');
    const assetIds = mergeRawPairs ? this.listRawPairIds(input.assetIds) : input.assetIds;
    const placeholders = assetIds.map(() => '?').join(', ');
    const active = this.#database.prepare(`
      SELECT COUNT(*) AS value FROM assets WHERE removed_at IS NULL AND id IN (${placeholders})
    `).get(...assetIds) as { value: number };
    if (active.value !== assetIds.length) throw new Error('CATALOG_ASSET_SET_MISMATCH');
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      if (input.mode === 'add') {
        const insert = this.#database.prepare(`
          INSERT OR IGNORE INTO album_assets (album_id, asset_id, added_at) VALUES (?, ?, ?)
        `);
        const now = Date.now();
        for (const assetId of assetIds) insert.run(input.albumId, assetId, now);
      } else {
        const remove = this.#database.prepare('DELETE FROM album_assets WHERE album_id = ? AND asset_id = ?');
        for (const assetId of assetIds) remove.run(input.albumId, assetId);
      }
      this.#database.prepare('UPDATE albums SET updated_at = ? WHERE id = ?').run(Date.now(), input.albumId);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#findAlbum(input.albumId, mergeRawPairs);
  }

  listTags(mergeRawPairs = false): CatalogTag[] {
    const rows = this.#database.prepare(`
      SELECT tags.id, tags.name, ${mergeRawPairs ? `COUNT(CASE WHEN NOT (${pairedRawCondition('EXISTS (SELECT 1 FROM asset_tags WHERE tag_id = tags.id AND asset_id = companion.id)')}) THEN assets.id END)` : 'COUNT(assets.id)'} AS asset_count
      FROM tags
      JOIN asset_tags ON asset_tags.tag_id = tags.id
      JOIN assets ON assets.id = asset_tags.asset_id
        AND assets.removed_at IS NULL AND assets.offline_at IS NULL
      GROUP BY tags.id, tags.name
      ORDER BY tags.name COLLATE NOCASE ASC, tags.id ASC
    `).all() as { id: string; name: string; asset_count: number }[];
    return rows.map((row) => catalogTagSchema.parse({ id: row.id, name: row.name, assetCount: row.asset_count }));
  }

  listTagChoices(): Pick<CatalogTag, 'id' | 'name'>[] {
    return this.#database.prepare('SELECT id, name FROM tags ORDER BY name COLLATE NOCASE, id').all() as Pick<CatalogTag, 'id' | 'name'>[];
  }

  deleteTag(rawTagId: string): void {
    const tagId = deleteCatalogTagInputSchema.parse(rawTagId);
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const result = this.#database.prepare('DELETE FROM tags WHERE id = ?').run(tagId);
      if (result.changes !== 1) throw new Error('TAG_NOT_FOUND');
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  updateMetadata(rawInput: UpdateCatalogMetadataInput, mergeRawPairs = false): CatalogAsset[] {
    const input = updateCatalogMetadataInputSchema.parse(rawInput);
    const previousFolderVersion = this.#folderCache ? this.#folderTreeVersion() : null;
    const uniqueIds = mergeRawPairs ? this.listRawPairIds(input.assetIds) : [...new Set(input.assetIds)];
    const assignments: string[] = [];
    const values: (number | string | null)[] = [];
    if (input.rating !== undefined) {
      assignments.push('rating = ?');
      values.push(input.rating);
    }
    if (input.labelColor !== undefined) {
      assignments.push('label_color = ?');
      values.push(input.labelColor);
    }
    if (input.favorite !== undefined) {
      assignments.push('favorite = ?');
      values.push(input.favorite ? 1 : 0);
    }
    if (input.flag !== undefined) {
      assignments.push('flag = ?');
      values.push(input.flag);
    }
    const placeholders = uniqueIds.map(() => '?').join(', ');
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const result = this.#database.prepare(`
        UPDATE assets SET ${assignments.join(', ')} WHERE removed_at IS NULL AND id IN (${placeholders})
      `).run(...values, ...uniqueIds);
      if (result.changes !== uniqueIds.length) throw new Error('CATALOG_ASSET_SET_MISMATCH');
      this.#database.exec('COMMIT');
      if (previousFolderVersion !== null && this.#folderCacheVersion === previousFolderVersion) this.#folderCacheVersion = this.#folderTreeVersion();
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    const rows = this.#database.prepare(`
      SELECT id, folder_id, path, file_name, extension, size_bytes, modified_at, rating, label_color, flag, favorite, offline_at
      FROM assets WHERE id IN (${placeholders}) ORDER BY modified_at DESC, id ASC
    `).all(...uniqueIds) as AssetRow[];
    return this.#toAssets(rows);
  }

  updateTags(rawInput: UpdateCatalogTagsInput, mergeRawPairs = false): CatalogTag[] {
    const input = updateCatalogTagsInputSchema.parse(rawInput);
    const assetIds = mergeRawPairs ? this.listRawPairIds(input.assetIds) : [...new Set(input.assetIds)];
    const assetPlaceholders = assetIds.map(() => '?').join(', ');
    const existing = this.#database.prepare(`
      SELECT COUNT(*) AS value FROM assets WHERE removed_at IS NULL AND id IN (${assetPlaceholders})
    `).get(...assetIds) as { value: number };
    if (existing.value !== assetIds.length) throw new Error('CATALOG_ASSET_SET_MISMATCH');

    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const insertTag = this.#database.prepare(`
        INSERT INTO tags (id, name, normalized_name) VALUES (?, ?, ?)
        ON CONFLICT(normalized_name) DO NOTHING
      `);
      const findTag = this.#database.prepare('SELECT id FROM tags WHERE normalized_name = ?');
      const linkTag = this.#database.prepare(`
        INSERT OR IGNORE INTO asset_tags (asset_id, tag_id, created_at) VALUES (?, ?, ?)
      `);
      for (const rawName of input.addTags) {
        const name = rawName.trim();
        const normalizedName = normalizeSearchText(name);
        if (!normalizedName) continue;
        insertTag.run(randomUUID(), name, normalizedName);
        const tag = findTag.get(normalizedName) as { id: string };
        for (const assetId of assetIds) linkTag.run(assetId, tag.id, Date.now());
      }
      if (input.removeTagIds.length > 0) {
        const tagPlaceholders = input.removeTagIds.map(() => '?').join(', ');
        this.#database.prepare(`
          DELETE FROM asset_tags
          WHERE asset_id IN (${assetPlaceholders}) AND tag_id IN (${tagPlaceholders})
        `).run(...assetIds, ...input.removeTagIds);
      }
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.listTags(mergeRawPairs);
  }

  #socialLinkTargets(assetIds: string[], resolveTemporary?: (id: string) => string | null): Array<{ id: string; assetId: string | null; sourcePath: string }> {
    const requested = [...new Set(assetIds)].map((id) => ({ id, sourcePath: resolveTemporary?.(id) ?? null }));
    const targets = this.#database.prepare(`
      WITH requested AS (
        SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.sourcePath') AS source_path
        FROM json_each(?)
      )
      SELECT requested.id, COALESCE(direct.id, linked.id) AS assetId,
        COALESCE(direct.path, requested.source_path) AS sourcePath
      FROM requested
      LEFT JOIN assets direct ON direct.id = requested.id AND direct.removed_at IS NULL
      LEFT JOIN assets linked ON linked.path = requested.source_path AND linked.removed_at IS NULL
      WHERE direct.id IS NOT NULL OR requested.source_path IS NOT NULL
    `).all(JSON.stringify(requested)) as Array<{ id: string; assetId: string | null; sourcePath: string }>;
    if (targets.length !== requested.length) throw new Error('CATALOG_ASSET_SET_MISMATCH');
    return targets;
  }

  listSocialLinks(input: string[], resolveTemporary?: (id: string) => string | null): CatalogSocialLinks {
    const targets = this.#socialLinkTargets(socialLinkAssetIdsSchema.parse(input), resolveTemporary);
    const platforms = this.#database.prepare('SELECT name FROM catalog_social_platforms ORDER BY name COLLATE NOCASE')
      .all() as Array<{ name: string }>;
    const rows = this.#database.prepare(`
      WITH targets AS (
        SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.assetId') AS asset_id,
          json_extract(value, '$.sourcePath') AS source_path FROM json_each(?)
      ),
      selected_links AS (
        SELECT targets.id, links.platform_key, links.url
        FROM targets JOIN catalog_asset_social_links links ON links.asset_id = targets.asset_id
        UNION
        SELECT targets.id, links.platform_key, links.url
        FROM targets JOIN temporary_social_links links ON links.source_path = targets.source_path
      )
      SELECT platforms.name AS platform, links.url, json_group_array(links.id) AS assetIds
      FROM selected_links links JOIN catalog_social_platforms platforms ON platforms.platform_key = links.platform_key
      GROUP BY links.platform_key, links.url
      ORDER BY platforms.name COLLATE NOCASE, links.url
    `).all(JSON.stringify(targets)) as Array<SocialLink & { assetIds: string }>;
    return { platforms: platforms.map(({ name }) => name), links: rows.map((row) => ({ ...row, assetIds: JSON.parse(row.assetIds) as string[] })) };
  }

  updateSocialLink(rawInput: UpdateSocialLinkInput, resolveTemporary?: (id: string) => string | null): SocialLink | null {
    const { assetIds, previous, next } = updateSocialLinkInputSchema.parse(rawInput);
    const platformKey = (platform: string) => platform.normalize('NFKC').trim().toLowerCase();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const targets = this.#socialLinkTargets(assetIds, resolveTemporary);
      if (previous) {
        const key = platformKey(previous.platform);
        const removeCatalog = this.#database.prepare('DELETE FROM catalog_asset_social_links WHERE asset_id = ? AND platform_key = ? AND url = ?');
        const removeTemporary = this.#database.prepare('DELETE FROM temporary_social_links WHERE source_path = ? AND platform_key = ? AND url = ?');
        const visited = new Set<string>();
        for (const { assetId, sourcePath } of targets) {
          const identity = assetId ?? sourcePath;
          if (visited.has(identity)) continue;
          visited.add(identity);
          const removedCatalog = removeCatalog.run(assetId, key, previous.url).changes;
          const removedTemporary = removeTemporary.run(sourcePath, key, previous.url).changes;
          if (next && !removedCatalog && !removedTemporary) throw new Error('CATALOG_SOCIAL_LINK_CHANGED');
        }
      }

      let saved: SocialLink | null = null;
      if (next) {
        const key = platformKey(next.platform);
        this.#database.prepare('INSERT OR IGNORE INTO catalog_social_platforms (platform_key, name) VALUES (?, ?)')
          .run(key, next.platform);
        const insertCatalog = this.#database.prepare('INSERT OR IGNORE INTO catalog_asset_social_links (asset_id, platform_key, url) VALUES (?, ?, ?)');
        const insertTemporary = this.#database.prepare('INSERT OR IGNORE INTO temporary_social_links (source_path, platform_key, url) VALUES (?, ?, ?)');
        for (const { assetId, sourcePath } of targets) {
          if (assetId) insertCatalog.run(assetId, key, next.url);
          else insertTemporary.run(sourcePath, key, next.url);
        }
        const platform = this.#database.prepare('SELECT name FROM catalog_social_platforms WHERE platform_key = ?').get(key) as { name: string };
        saved = { platform: platform.name, url: next.url };
      }
      this.#database.exec('COMMIT');
      return saved;
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  async importFolders(folderPaths: readonly string[], seenPaths?: Set<string>, onProgress?: (processed: number, imported: number, folderId: string, changed: boolean) => void, scope?: { rootId: string; control?: FolderScanControl; onChanged?: () => void; onDirectory?: (path: string, empty: boolean) => void }): Promise<number> {
    let importedCount = 0;
    let processedCount = 0;

    for (const requestedPath of folderPaths) {
      scope?.control?.signal.throwIfAborted();
      const folderPath = await realpath(requestedPath);
      const folderStats = await stat(folderPath);
      scope?.control?.signal.throwIfAborted();
      if (!folderStats.isDirectory()) continue;

      const folderId = scope?.rootId ?? stableFolderId(folderPath);
      const now = Date.now();
      const findExisting = this.#database.prepare('SELECT folder_id, size_bytes, modified_at, offline_at, removed_at, trashed_at FROM assets WHERE path = ? LIMIT 1');
      if (!scope) {
        this.#database.exec('BEGIN IMMEDIATE');
        try {
          const version = this.#folderTreeVersion();
          this.#database.prepare(`
            INSERT INTO folders (id, path, name, imported_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(path) DO UPDATE SET name = excluded.name, removed_at = NULL
          `).run(folderId, folderPath, path.basename(folderPath) || folderPath, now);
          if (version !== this.#folderTreeVersion()) {
            const directory = { rootId: folderId, rootPath: folderPath, relativePath: '' };
            const folder = this.#describeFolder(directory);
            const canAdvance = folder.assetCount === 0 && !this.#folderTreeHasOverlaps([folderId], folderPath)
              && !this.#database.prepare('SELECT 1 FROM created_directories WHERE root_id = ? LIMIT 1').get(folderId);
            this.#publishChangedFolder(folder, directory, undefined, canAdvance ? version : undefined);
          }
          this.#database.exec('COMMIT');
        } catch (error) {
          this.#database.exec('ROLLBACK');
          throw error;
        }
      }

      const registeredRoots = (this.#database.prepare('SELECT id, path FROM folders WHERE removed_at IS NULL ORDER BY LENGTH(path) DESC').all() as Array<{ id: string; path: string }>)
        .map((root) => ({ id: root.id, prefix: directoryAssetRange(root.path)[0] }));
      const rootForPath = (filePath: string) => registeredRoots.find((root) => filePath.startsWith(root.prefix));

      const upsert = this.#database.prepare(`
        INSERT INTO assets (
          id, folder_id, path, file_name, name_sort_key, extension, size_bytes, modified_at, imported_at, offline_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(path) DO UPDATE SET
          folder_id = excluded.folder_id,
          file_name = excluded.file_name,
          name_sort_key = excluded.name_sort_key,
          extension = excluded.extension,
          content_hash = CASE
            WHEN assets.size_bytes = excluded.size_bytes AND assets.modified_at = excluded.modified_at THEN assets.content_hash
            ELSE NULL
          END,
          size_bytes = excluded.size_bytes,
          modified_at = excluded.modified_at,
          removed_at = NULL,
          trashed_at = NULL,
          offline_at = NULL
      `);
      const findChanges = (batch: Array<{ path: string; size: number; modifiedAt: number }>) => batch.flatMap((file) => {
        const owner = rootForPath(file.path);
        if (owner && owner.id !== folderId) return [];
        const existing = findExisting.get(file.path) as { folder_id: string; size_bytes: number; modified_at: number; offline_at: number | null; removed_at: number | null; trashed_at: number | null } | undefined;
        if (scope && existing && existing.removed_at !== null) return [];
        const unchanged = existing?.folder_id === folderId && existing.size_bytes === file.size && existing.modified_at === file.modifiedAt
          && existing.offline_at === null && existing.removed_at === null && existing.trashed_at === null;
        return unchanged ? [] : [{ file, existing }];
      });
      const pendingPaths: string[] = [];
      let batchSize = IMPORT_BATCH_SIZE;
      const flush = async () => {
        if (pendingPaths.length === 0) return;
        await scope?.control?.checkpoint();
        const paths = pendingPaths.splice(0);
        const batch: Array<{ path: string; size: number; modifiedAt: number }> = [];
        for (let offset = 0; offset < paths.length; offset += IMPORT_STAT_CONCURRENCY) {
          const metadata = await Promise.all(paths.slice(offset, offset + IMPORT_STAT_CONCURRENCY).map(async (filePath) => {
            try {
              const fileStats = await stat(filePath);
              return fileStats.isFile() ? { path: filePath, size: fileStats.size, modifiedAt: Math.trunc(fileStats.mtimeMs) } : null;
            } catch (error) {
              if (seenPaths) throw error;
              // A disappeared or unreadable file must not abort a regular import.
              return null;
            }
          }));
          for (const item of metadata) if (item) batch.push(item);
        }
        scope?.control?.signal.throwIfAborted();
        if (batch.length === 0) return;
        if (scope && findChanges(batch).length === 0) {
          processedCount += batch.length;
          onProgress?.(processedCount, importedCount, folderId, false);
          for (const file of batch) seenPaths?.add(file.path);
          return;
        }
        let newlyImported = 0;
        let changedCount: number;
        this.#database.exec('BEGIN IMMEDIATE');
        try {
          const changed = findChanges(batch);
          changedCount = changed.length;
          const updateFolderCounts = this.prepareFolderAssetChanges(this.#database, changed.flatMap(({ file, existing }) =>
            existing && existing.folder_id !== folderId
              ? [{ folderId, filePath: file.path }, { folderId: existing.folder_id, filePath: file.path }]
              : [{ folderId, filePath: file.path }]));
          for (const { file, existing } of changed) {
            upsert.run(
              randomUUID(),
              folderId,
              file.path,
              path.basename(file.path),
              naturalSortKey(path.basename(file.path)),
              path.extname(file.path).toLowerCase(),
              file.size,
              file.modifiedAt,
              now
            );
            if (!existing || existing.removed_at !== null) newlyImported += 1;
          }
          updateFolderCounts();
          this.#database.exec('COMMIT');
        } catch (error) {
          this.#database.exec('ROLLBACK');
          throw error;
        }
        if (this.backgroundImporter && !scope) batchSize = IMPORT_BACKGROUND_BATCH_SIZE;
        if (changedCount) scope?.onChanged?.();
        importedCount += newlyImported;
        processedCount += batch.length;
        onProgress?.(processedCount, importedCount, folderId, changedCount > 0);
        for (const file of batch) seenPaths?.add(file.path);
      };

      for await (const filePath of walkImages(folderPath, Boolean(seenPaths), scope?.onDirectory)) {
        pendingPaths.push(filePath);
        if (pendingPaths.length >= batchSize) {
          await flush();
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }
      await flush();
    }

    return importedCount;
  }

  async indexPendingContentHashes(
    maxFiles = 1,
    maxBytes = 512 * 1024 * 1024,
    shouldContinue: () => boolean = () => true,
    maxFileBytes = maxBytes
  ): Promise<{ indexed: number; remaining: number }> {
    const safeFiles = Math.max(1, Math.min(Math.trunc(maxFiles), 64));
    const safeBytes = Math.max(1, Math.min(Math.trunc(maxBytes), 2 * 1024 * 1024 * 1024));
    const safeFileBytes = Math.max(1, Math.min(Math.trunc(maxFileBytes), safeBytes));
    const candidates = this.#database.prepare(`
      SELECT id, path, size_bytes, modified_at FROM assets
      WHERE removed_at IS NULL AND offline_at IS NULL AND content_hash IS NULL AND size_bytes <= ?
      ORDER BY imported_at ASC, id ASC LIMIT ?
    `).all(safeFileBytes, safeFiles * 4) as Array<Pick<AssetRow, 'id' | 'path' | 'size_bytes' | 'modified_at'>>;
    let indexed = 0;
    let scheduledBytes = 0;
    for (const candidate of candidates) {
      if (!shouldContinue()) break;
      if (indexed >= safeFiles || (indexed > 0 && scheduledBytes + candidate.size_bytes > safeBytes)) break;
      scheduledBytes += candidate.size_bytes;
      try {
        const hash = await hashFile(candidate.path);
        const after = await stat(candidate.path);
        if (after.size !== candidate.size_bytes || Math.trunc(after.mtimeMs) !== candidate.modified_at) continue;
        const result = this.#database.prepare(`
          UPDATE assets SET content_hash = ?
          WHERE id = ? AND path = ? AND size_bytes = ? AND modified_at = ?
            AND offline_at IS NULL AND removed_at IS NULL AND content_hash IS NULL
        `).run(hash, candidate.id, candidate.path, candidate.size_bytes, candidate.modified_at);
        if (result.changes === 1) indexed += 1;
      } catch {
        // External changes and transient read errors are retried by a later pass.
      }
    }
    const remaining = this.#database.prepare(`
      SELECT COUNT(*) AS value FROM assets
      WHERE removed_at IS NULL AND offline_at IS NULL AND content_hash IS NULL AND size_bytes <= ?
    `).get(safeFileBytes) as { value: number };
    return { indexed, remaining: remaining.value };
  }

  async reconcileImportedFolders(): Promise<{ discovered: number; offline: number }> {
    const folders = this.#database.prepare('SELECT id, path FROM folders WHERE removed_at IS NULL').all() as { id: string; path: string }[];
    let discovered = 0;
    for (const folder of folders) {
      discovered += (await this.synchronizeFolder(folder.id)).discovered;
    }
    const row = this.#database.prepare('SELECT COUNT(*) AS value FROM assets WHERE offline_at IS NOT NULL AND removed_at IS NULL').get() as { value: number };
    return { discovered, offline: row.value };
  }

  findNonOverlappingRootId(rootPath: string): string | undefined {
    const root = this.#database.prepare('SELECT id FROM folders WHERE path = ? AND removed_at IS NULL').get(rootPath) as { id: string } | undefined;
    if (root && !this.#folderTreeHasOverlaps([root.id], rootPath)) return root.id;
    return undefined;
  }

  async synchronizeImportedRoot(rootPath: string): Promise<{ discovered: number; offline: number }> {
    const canonicalPath = await realpath(rootPath).catch(() => rootPath);
    const root = this.#database.prepare('SELECT id FROM folders WHERE path = ? AND removed_at IS NULL').get(canonicalPath) as { id: string } | undefined;
    if (!root) return { discovered: 0, offline: 0 };
    return this.synchronizeFolder(root.id);
  }

  async synchronizeImportedRootInBackground(rootPath: string, control: FolderScanControl): Promise<boolean> {
    const root = this.#database.prepare('SELECT id FROM folders WHERE path = ? AND removed_at IS NULL').get(rootPath) as { id: string } | undefined;
    return root ? this.synchronizeFolderInBackground(root.id, control) : false;
  }

  findIndexedCameraPreviews(rawPath: string): string[] {
    const rows = this.#database.prepare(`
      SELECT companion.path FROM assets AS source
      JOIN assets AS companion INDEXED BY assets_pair_lookup_idx ON ${sameCameraStem('source', 'companion')}
        AND companion.removed_at IS NULL AND companion.offline_at IS NULL
        AND companion.extension COLLATE NOCASE IN (${CAMERA_PREVIEW_EXTENSIONS_SQL})
      WHERE source.path = ? AND source.removed_at IS NULL
    `).all(rawPath) as Array<{ path: string }>;
    return rows.map((row) => row.path);
  }

  isCatalogFileCurrent(filePath: string, size: number, modifiedAt: number): boolean {
    return Boolean(this.#database.prepare(`SELECT 1 FROM assets WHERE path = ?
      AND size_bytes = ? AND modified_at = ? AND offline_at IS NULL AND removed_at IS NULL`)
      .get(filePath, size, Math.trunc(modifiedAt)));
  }

  async synchronizeImportedFile(rootPath: string, relativePath: string): Promise<void> {
    if (!relativePath || path.isAbsolute(relativePath) || relativePath.split(/[\\/]/u).some((part) => part === '..' || part === '.')) throw new Error('INVALID_WATCH_PATH');
    await this.synchronizeImportedFiles(rootPath, [relativePath]);
  }

  async synchronizeImportedFiles(rootPath: string, relativePaths: readonly string[],
    onIndexed?: (filePath: string, metadata: Stats) => void): Promise<boolean> {
    const root = this.#database.prepare('SELECT id FROM folders WHERE path = ? AND removed_at IS NULL').get(rootPath) as { id: string } | undefined;
    if (!root) return false;
    const paths = relativePaths.filter((relative) => !relative.split(/[\\/]/u).some((part) => part.startsWith('.') || IGNORED_DIRECTORIES.has(part)))
      .map((relative) => path.resolve(rootPath, relative))
      .filter((file) => file.startsWith(rootPath + path.sep) && isSupportedBrowseMedia(file));
    const existing = this.#database.prepare('SELECT folder_id, size_bytes, modified_at, offline_at, removed_at, trashed_at FROM assets WHERE path = ?');
    const markOffline = this.#database.prepare('UPDATE assets SET offline_at = ? WHERE path = ? AND removed_at IS NULL AND offline_at IS NULL');
    const upsert = this.#database.prepare(`
      INSERT INTO assets (id, folder_id, path, file_name, name_sort_key, extension, size_bytes, modified_at, imported_at, offline_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(path) DO UPDATE SET
        folder_id = excluded.folder_id, file_name = excluded.file_name,
        name_sort_key = excluded.name_sort_key, extension = excluded.extension,
        content_hash = CASE WHEN assets.size_bytes = excluded.size_bytes AND assets.modified_at = excluded.modified_at THEN assets.content_hash ELSE NULL END,
        size_bytes = excluded.size_bytes, modified_at = excluded.modified_at,
        removed_at = NULL, trashed_at = NULL, offline_at = NULL
    `);
    let changed = false;
    for (let offset = 0; offset < paths.length; offset += RECONCILE_BATCH_SIZE) {
      const finishFileStats = measureCatalogSync('file-stat', false);
      const files = await Promise.all(paths.slice(offset, offset + RECONCILE_BATCH_SIZE).map(async (filePath) => ({
        filePath,
        metadata: await stat(filePath).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
          throw error;
        })
      })));
      finishFileStats();
      const finishIndexChecks = measureCatalogSync('asset-index-check');
      const changes: Array<{ filePath: string; ownerId: string; previousOwner: string | undefined; metadata: (typeof files)[number]['metadata'] }> = [];
      for (const { filePath, metadata } of files) {
        const previous = existing.get(filePath) as { folder_id: string; size_bytes: number; modified_at: number; offline_at: number | null; removed_at: number | null; trashed_at: number | null } | undefined;
        if (previous && previous.removed_at !== null) continue;
        const ownerId = this.#owningRoot(filePath)?.id ?? root.id;
        const previousOwner = previous?.folder_id;
        if (!metadata?.isFile()) {
          if (previous?.offline_at === null) changes.push({ filePath, ownerId, previousOwner, metadata: null });
          continue;
        }
        if (previous?.folder_id === ownerId && previous.size_bytes === metadata.size && previous.modified_at === Math.trunc(metadata.mtimeMs)
          && previous.offline_at === null && previous.trashed_at === null) {
          onIndexed?.(filePath, metadata);
          continue;
        }
        changes.push({ filePath, ownerId, previousOwner, metadata });
      }
      finishIndexChecks();
      if (!changes.length) continue;
      this.#database.exec('BEGIN IMMEDIATE');
      try {
        const locations = changes.flatMap(({ filePath, ownerId, previousOwner }) => previousOwner && previousOwner !== ownerId
          ? [{ folderId: ownerId, filePath }, { folderId: previousOwner, filePath }] : [{ folderId: ownerId, filePath }]);
        const finishBeforeCounts = measureCatalogSync('sidebar-delta');
        const updateFolderCounts = this.prepareFolderAssetChanges(this.#database, locations);
        finishBeforeCounts();
        const finishWrite = measureCatalogSync('asset-index-write');
        const now = Date.now();
        for (const { filePath, ownerId, metadata } of changes) {
          if (metadata) {
            const name = path.basename(filePath);
            upsert.run(randomUUID(), ownerId, filePath, name, naturalSortKey(name), path.extname(name).toLowerCase(),
              metadata.size, Math.trunc(metadata.mtimeMs), now);
          } else markOffline.run(now, filePath);
        }
        finishWrite();
        const finishAfterCounts = measureCatalogSync('sidebar-delta');
        updateFolderCounts();
        finishAfterCounts();
        this.#database.exec('COMMIT');
        changed = true;
      } catch (error) {
        this.#database.exec('ROLLBACK');
        throw error;
      }
      if (onIndexed) for (const { filePath, metadata } of changes) {
        if (metadata) onIndexed(filePath, metadata);
      }
    }
    return changed;
  }

  #owningRoot(filePath: string, isDirectory = false): { id: string; path: string } | undefined {
    const find = this.#database.prepare('SELECT id, path FROM folders WHERE path = ? AND removed_at IS NULL');
    for (let directory = isDirectory ? filePath : path.dirname(filePath); ; directory = path.dirname(directory)) {
      const root = find.get(directory) as { id: string; path: string } | undefined;
      if (root || path.dirname(directory) === directory) return root;
    }
  }

  async synchronizeExportedFiles(filePaths: readonly string[], onIndexed: (filePath: string, metadata: Stats) => void): Promise<string[]> {
    const pathsByRoot = new Map<string, string[]>();
    const rootsByDirectory = new Map<string, { id: string; path: string } | undefined>();
    for (const filePath of filePaths) {
      const directory = path.dirname(filePath);
      if (!rootsByDirectory.has(directory)) rootsByDirectory.set(directory, this.#owningRoot(filePath));
      const root = rootsByDirectory.get(directory);
      if (!root) continue;
      const files = pathsByRoot.get(root.path) ?? [];
      files.push(path.relative(root.path, filePath));
      pathsByRoot.set(root.path, files);
    }
    const changed: string[] = [];
    for (const [root, paths] of pathsByRoot) {
      if (await this.synchronizeImportedFiles(root, paths, onIndexed)) changed.push(root);
    }
    return changed;
  }

  async #markWatchedDirectoryMissing(absolute: string): Promise<void> {
    this.#setWatchedDirectoryMissing(absolute, true);
    await this.#markMissingAssetsOffline(absolute, new Set());
  }

  #setWatchedDirectoryMissing(absolute: string, missing: boolean): boolean {
    const sql = missing ? 'INSERT OR IGNORE INTO missing_catalog_directories(path) VALUES (?)'
      : 'DELETE FROM missing_catalog_directories WHERE path = ?';
    return this.#database.prepare(sql).run(absolute).changes > 0;
  }

  async synchronizeImportedRenameBatch(rootPath: string, relativePaths: string[]): Promise<boolean> {
    const groups = new Map<string, string[]>();
    const directories: string[] = [];
    for (const relative of relativePaths) {
      if (relative.split(/[\\/]/u).some((part) => part.startsWith('.') || IGNORED_DIRECTORIES.has(part))) continue;
      if (!isSupportedBrowseMedia(relative)) {
        directories.push(relative);
        continue;
      }
      const parent = path.dirname(relative);
      const paths = groups.get(parent) ?? [];
      paths.push(relative);
      groups.set(parent, paths);
    }
    let complete = true;
    const missing = new Set<string>();
    const isCovered = (relative: string): boolean => {
      for (let parent = path.dirname(relative); parent !== '.' && parent !== path.dirname(parent); parent = path.dirname(parent)) {
        if (missing.has(parent)) return true;
      }
      return false;
    };
    const missingMarker = this.#database.prepare('SELECT 1 FROM missing_catalog_directories WHERE path = ?');
    for (const relative of this.prioritizeExternalFolderRenames(rootPath, directories)) {
      if (isCovered(relative)) continue;
      if (await this.synchronizeImportedDirectory(rootPath, relative)) continue;
      complete = false;
      if (missingMarker.get(path.join(rootPath, relative))) missing.add(relative);
    }
    for (const paths of groups.values()) {
      const first = paths[0]!;
      if (!isCovered(first) && !await this.synchronizeImportedDirectory(rootPath, first, paths)) complete = false;
    }
    return complete;
  }

  prioritizeExternalFolderRenames(rootPath: string, relativePaths: string[]): string[] {
    const root = this.#database.prepare('SELECT id FROM folders WHERE path = ? AND removed_at IS NULL').get(rootPath) as { id: string } | undefined;
    if (!root || relativePaths.length < 2) return relativePaths;
    const tracked = this.#database.prepare('SELECT 1 FROM created_directories WHERE root_id = ? AND path = ?');
    // Most watcher paths are files or transient names. A missing path range
    // must finish without walking the full set of active assets.
    const indexed = this.#database.prepare('SELECT 1 FROM assets INDEXED BY assets_count_path_idx WHERE path >= ? AND path < ? AND removed_at IS NULL LIMIT 1');
    const known: string[] = [];
    const newPaths: string[] = [];
    for (const relative of relativePaths) {
      const absolute = path.join(rootPath, relative);
      const recorded = tracked.get(root.id, absolute) || indexed.get(...directoryAssetRange(absolute));
      (recorded ? known : newPaths).push(relative);
    }
    // A vanished indexed folder must be checked before importing the new name.
    return [...known.sort((left, right) => left.length - right.length), ...newPaths];
  }

  async synchronizeImportedDirectory(rootPath: string, relativeFilePath: string, changedFiles?: readonly string[]): Promise<boolean> {
    const root = this.#database.prepare('SELECT id FROM folders WHERE path = ? AND removed_at IS NULL').get(rootPath) as { id: string } | undefined;
    if (!root) return true;
    if (!relativeFilePath || path.isAbsolute(relativeFilePath) || relativeFilePath.includes('\0') || relativeFilePath.split(/[\\/]/u).some((part) => part === '..' || part === '.')) return false;
    const changedPath = path.resolve(rootPath, relativeFilePath);
    if (!changedPath.startsWith(rootPath + path.sep)) return false;
    const directory = path.dirname(changedPath);
    const statIfPresent = (file: string) => stat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw error;
    });
    const changedMetadata = await statIfPresent(changedPath);
    if (changedMetadata?.isDirectory()) {
      const parts = path.relative(rootPath, changedPath).split(path.sep);
      if (parts.some((part) => part.startsWith('.') || IGNORED_DIRECTORIES.has(part))) return true;
      const restoring = this.#database.prepare('SELECT 1 FROM missing_catalog_directories WHERE path = ?').get(changedPath);
      if (!restoring && this.#pendingExternalDirectoryMoves.has(root.id)) return false;
      if (restoring) {
        const relativePath = path.relative(rootPath, changedPath);
        await this.synchronizeFolder(stableDirectoryId(root.id, relativePath));
        return true;
      }
      await this.importFolders([changedPath], undefined, undefined, { rootId: root.id });
      this.#database.exec('BEGIN IMMEDIATE');
      try {
        const version = this.#folderTreeVersion();
        const inserted = this.#database.prepare('INSERT OR IGNORE INTO created_directories (root_id, path) VALUES (?, ?)').run(root.id, changedPath);
        if (inserted.changes) {
          const directory = { rootId: root.id, rootPath, relativePath: path.relative(rootPath, changedPath) };
          const folder = this.#describeFolder(directory);
          // A nonempty branch may hold different visible counts in the merged view.
          if (folder.assetCount === 0) this.#publishChangedFolder(folder, directory, undefined, version);
        }
        this.#database.exec('COMMIT');
      } catch (error) {
        this.#database.exec('ROLLBACK');
        throw error;
      }
      return true;
    }
    if (changedMetadata && !isSupportedBrowseMedia(changedPath)) return true;
    const directoryMetadata = await statIfPresent(directory);
    if (!directoryMetadata?.isDirectory()) {
      await this.#markWatchedDirectoryMissing(directory);
      return false;
    }
    const directoryRelative = path.relative(rootPath, directory);
    if (directoryRelative.split(path.sep).some((part) => part.startsWith('.') || IGNORED_DIRECTORIES.has(part))) return true;

    const indexedFile = this.#database.prepare('SELECT size_bytes, modified_at, offline_at, removed_at FROM assets WHERE path = ?')
      .get(changedPath) as { size_bytes: number; modified_at: number; offline_at: number | null; removed_at: number | null } | undefined;
    if ((!changedFiles || changedFiles.length === 1) && changedMetadata?.isFile() && indexedFile?.offline_at === null && indexedFile.removed_at === null
      && indexedFile.size_bytes === changedMetadata.size && indexedFile.modified_at === Math.trunc(changedMetadata.mtimeMs)) return true;
    const [nestedStart, nestedEnd] = directoryAssetRange(changedPath);
    const finishProbe = measureCatalogSync('directory-existence');
    const knownDirectory = this.#database.prepare('SELECT 1 FROM created_directories WHERE root_id = ? AND (path = ? OR (path >= ? AND path < ?)) LIMIT 1')
      .get(root.id, changedPath, nestedStart, nestedEnd)
      || this.#database.prepare('SELECT 1 FROM assets INDEXED BY assets_count_path_idx WHERE path >= ? AND path < ? AND removed_at IS NULL LIMIT 1').get(nestedStart, nestedEnd);
    finishProbe();
    if (knownDirectory) {
      this.#pendingExternalDirectoryMoves.add(root.id);
      await this.#markWatchedDirectoryMissing(changedPath);
      return false;
    }
    // A catalog-managed move has already relocated its old row. A missing,
    // untracked path gives us no old identity that requires sibling matching.
    if ((!changedFiles || changedFiles.length === 1) && !changedMetadata && (!indexedFile || indexedFile.removed_at !== null)) return true;
    const finishKnownPaths = measureCatalogSync('directory-index-lookup');
    const known = new Map<string, boolean>();
    const changedNames = changedFiles ? new Set(changedFiles.map((file) => path.basename(file))) : undefined;
    for (const row of this.#database.prepare(`
      SELECT file_name, offline_at FROM assets INDEXED BY assets_count_path_idx
      WHERE path >= ? AND path < ? AND removed_at IS NULL AND substr(path, ?) = file_name
    `).iterate(...directoryAssetRange(directory), [...directory].length + 2) as Iterable<{ file_name: string; offline_at: number | null }>) {
      known.set(row.file_name, row.offline_at === null);
    }

    finishKnownPaths();
    const finishDirectoryRead = measureCatalogSync('directory-enumeration', false);
    let handle;
    try { handle = await opendir(directory); } catch { return false; }
    const found = new Set<string>();
    for await (const entry of handle) {
      if (entry.name.startsWith('.') || IGNORED_DIRECTORIES.has(entry.name)) continue;
      if (entry.isDirectory() && (entry.name === path.basename(changedPath) || changedNames?.has(entry.name))) return false;
      if (entry.isFile() && isSupportedBrowseMedia(entry.name)) found.add(entry.name);
    }
    const paths = new Set<string>();
    for (const name of found) {
      if (!changedNames || known.get(name) !== true || changedNames.has(name)) paths.add(name);
    }
    for (const [name, online] of known) if (online && !found.has(name)) paths.add(name);
    finishDirectoryRead();
    await this.synchronizeImportedFiles(rootPath, [...paths].map((name) => path.join(directoryRelative, name)));
    return true;
  }

  resolveFolderLocation(folderId: string): { id: string; path: string } | null {
    const directory = this.#resolveDirectory(folderId);
    return directory ? { id: directory.rootId, path: path.join(directory.rootPath, directory.relativePath) } : null;
  }

  resolveFolderName(folderId: string): string | null {
    const directory = this.#resolveDirectory(folderId);
    if (!directory) return null;
    if (directory.relativePath) return path.basename(directory.relativePath);
    return (this.#database.prepare('SELECT name FROM folders WHERE id = ?').get(directory.rootId) as { name: string }).name;
  }

  resolveFolderPath(folderId: string): string | null {
    return this.resolveFolderLocation(folderId)?.path ?? null;
  }

  async registerGeneratedFile(folderId: string, filePath: string): Promise<string> {
    const directory = this.#resolveDirectory(folderId);
    if (!directory) throw new Error('CATALOG_FOLDER_NOT_FOUND');
    const selectedPath = path.resolve(directory.rootPath, directory.relativePath);
    const outputPath = path.resolve(filePath);
    if (path.dirname(outputPath) !== selectedPath || !isSupportedBrowseMedia(outputPath)) throw new Error('GENERATED_FILE_OUTSIDE_FOLDER');
    await this.synchronizeImportedFile(directory.rootPath, path.relative(directory.rootPath, outputPath));
    const asset = this.#database.prepare('SELECT id FROM assets WHERE path = ? AND removed_at IS NULL').get(outputPath) as { id: string } | undefined;
    if (!asset) throw new Error('GENERATED_FILE_INDEX_FAILED');
    return asset.id;
  }

  async synchronizeFolder(folderId: string): Promise<FolderSyncResult> {
    const { discovered, offline } = await this.#synchronizeFolder(folderId);
    return { discovered, offline };
  }

  async synchronizeFolderInBackground(folderId: string, control: FolderScanControl): Promise<boolean> {
    return (await this.#synchronizeFolder(folderId, control)).changed;
  }

  async #synchronizeFolder(folderId: string, control?: FolderScanControl): Promise<FolderSyncResult & { changed: boolean }> {
    control?.signal.throwIfAborted();
    const directory = this.#resolveDirectory(folderId);
    if (!directory) throw new Error('CATALOG_FOLDER_NOT_FOUND');
    const scanStartedAt = control?.reconcileSince ?? Date.now();
    const selectedPath = path.join(directory.rootPath, directory.relativePath);
    let discovered = 0;
    let changed = false;
    const seenPaths = new Set<string>();
    const directories = new Map<string, boolean>();
    try {
      discovered = await this.importFolders([selectedPath], seenPaths, undefined, {
        rootId: directory.rootId, ...(control ? { control } : {}),
        onDirectory: (path, empty) => { directories.set(path, empty); },
        onChanged: () => { changed = true; }
      });
      changed = await this.#markMissingAssetsOffline(selectedPath, seenPaths, control?.signal, directories) || changed;
      changed = this.#setWatchedDirectoryMissing(selectedPath, false) || changed;
      control?.signal.throwIfAborted();
      changed = this.#reconcileTrackedDirectories(directory.rootId, selectedPath, directories) || changed;
    } catch (error) {
      if (control?.signal.aborted || this.#closed) throw error;
      // A missing root is offline. A partially scanned root keeps its last
      // known state, since it is unsafe to infer which files disappeared.
      if (await stat(selectedPath).then((item) => !item.isDirectory()).catch((error: NodeJS.ErrnoException) => error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
        changed = this.#setWatchedDirectoryMissing(selectedPath, true) || changed;
        changed = await this.#markMissingAssetsOffline(selectedPath, seenPaths, control?.signal) || changed;
      }
    }
    control?.signal.throwIfAborted();
    if (!directory.relativePath && (discovered > 0 || this.#pendingExternalDirectoryMoves.has(directory.rootId))) {
      const relocated = await this.#reconcileExternalFolderRenames(directory.rootId, directory.rootPath, scanStartedAt, control?.signal);
      discovered = Math.max(0, discovered - relocated);
      changed = changed || relocated > 0;
    }
    control?.signal.throwIfAborted();
    const row = this.#database.prepare(`
      SELECT COUNT(*) AS value FROM assets
      WHERE path >= ? AND path < ? AND offline_at IS NOT NULL AND removed_at IS NULL
    `).get(...directoryAssetRange(selectedPath)) as { value: number };
    if (!directory.relativePath) this.#pendingExternalDirectoryMoves.delete(directory.rootId);
    return { discovered, offline: row.value, changed };
  }

  #reconcileTrackedDirectories(rootId: string, scanPath: string, observed: ReadonlyMap<string, boolean>): boolean {
    const tracked = this.#database.prepare(`
      SELECT path FROM created_directories WHERE root_id = ? AND (path = ? OR (path >= ? AND path < ?))
    `).all(rootId, scanPath, ...directoryAssetRange(scanPath)) as Array<{ path: string }>;
    const known = new Set(tracked.map(({ path }) => path));
    const absent = tracked.filter(({ path }) => !observed.has(path));
    const clearMissing = this.#database.prepare('DELETE FROM missing_catalog_directories WHERE path = ?');
    const missingInScope = this.#database.prepare('SELECT path FROM missing_catalog_directories WHERE path >= ? AND path < ?')
      .all(...directoryAssetRange(scanPath)) as { path: string }[];
    const restored = missingInScope.filter(({ path }) => observed.has(path));
    const rootPath = this.#database.prepare('SELECT path FROM folders WHERE id = ?').get(rootId) as { path: string } | undefined;
    const empty = [...observed].filter(([filePath, empty]) => empty && filePath !== rootPath?.path && !known.has(filePath)
      && this.#owningRoot(filePath, true)?.id === rootId);
    if (!absent.length && !empty.length && !restored.length) return false;
    const insert = this.#database.prepare('INSERT OR IGNORE INTO created_directories (root_id, path) VALUES (?, ?)');
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      let changed = false;
      for (const { path } of absent) changed = this.#setWatchedDirectoryMissing(path, true) || changed;
      for (const { path } of restored) clearMissing.run(path);
      for (const [path] of empty) insert.run(rootId, path);
      this.#database.exec('COMMIT');
      return changed || empty.length > 0 || restored.length > 0;
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  takeExternalFolderRelocations(): Array<[string, string]> {
    const relocations = [...this.#externalFolderRelocations];
    this.#externalFolderRelocations.clear();
    return relocations;
  }

  takeExternalRelocations(): RelinkCatalogFolderOperationResult['relocations'] {
    return this.#externalRelocations.splice(0);
  }

  async #reconcileExternalFolderRenames(rootId: string, rootPath: string, scanStartedAt: number, signal?: AbortSignal): Promise<number> {
    const oldAssets = this.#database.prepare(`
      SELECT id, path, file_name, size_bytes, modified_at, content_hash FROM assets
      WHERE folder_id = ? AND removed_at IS NULL AND offline_at IS NOT NULL
    `).all(rootId) as RelinkAsset[];
    const newAssets = this.#database.prepare(`
      SELECT id, path, file_name, size_bytes, modified_at, content_hash, rating, favorite, label_color, flag
      FROM assets WHERE folder_id = ? AND removed_at IS NULL AND offline_at IS NULL AND imported_at >= ?
    `).all(rootId, scanStartedAt) as Array<RelinkAsset & { rating: number; favorite: number; label_color: string | null; flag: string }>;
    if (!oldAssets.length || !newAssets.length) return 0;
    const key = (asset: RelinkAsset) => `${normalizeRelativePath(asset.file_name)}:${relinkMetadataKey(asset)}`;
    const uniqueOld = groupUnique(oldAssets, key);
    const uniqueNew = groupUnique(newAssets, key);
    const sourceExists = new Map<string, boolean>();
    const relocations: RelinkCatalogFolderOperationResult['relocations'] = [];
    const duplicates: string[] = [];
    const scopeCandidates = new Map<string, string | null>();
    for (const [fingerprint, oldAsset] of uniqueOld) {
      const newAsset = uniqueNew.get(fingerprint);
      if (!oldAsset || !newAsset || oldAsset.path === newAsset.path) continue;
      const oldDirectory = path.dirname(oldAsset.path);
      const nextDirectory = path.dirname(newAsset.path);
      if (oldDirectory === nextDirectory) continue;
      let exists = sourceExists.get(oldDirectory);
      if (exists === undefined) {
        exists = await stat(oldDirectory).then(() => true).catch(() => false);
        sourceExists.set(oldDirectory, exists);
      }
      if (exists || newAsset.rating || newAsset.favorite || newAsset.label_color || newAsset.flag !== 'unflagged') continue;
      if (oldAsset.content_hash && oldAsset.content_hash !== await hashFile(newAsset.path).catch(() => null)) continue;
      signal?.throwIfAborted();
      const linked = ['asset_tags', 'album_assets', 'analysis_revisions', 'generation_results', 'generation_write_intents', 'tasks', 'file_operation_items'].some((table) =>
        this.#tableExists(table) && Boolean(this.#database.prepare(`SELECT 1 FROM ${table} WHERE asset_id = ? LIMIT 1`).get(newAsset.id))
      ) || (this.#tableExists('file_operation_items') && Boolean(this.#database.prepare('SELECT 1 FROM file_operation_items WHERE result_asset_id = ? LIMIT 1').get(newAsset.id)));
      if (linked) continue;
      relocations.push({ assetId: oldAsset.id, previousPath: oldAsset.path, nextPath: newAsset.path,
        previousFileName: oldAsset.file_name, nextFileName: newAsset.file_name });
      duplicates.push(newAsset.id);
      let oldAncestor = oldDirectory;
      let nextAncestor = nextDirectory;
      while (oldAncestor !== rootPath && nextAncestor !== rootPath
        && oldAncestor.startsWith(`${rootPath}${path.sep}`) && nextAncestor.startsWith(`${rootPath}${path.sep}`)) {
        const oldId = stableDirectoryId(rootId, path.relative(rootPath, oldAncestor));
        const nextId = stableDirectoryId(rootId, path.relative(rootPath, nextAncestor));
        const prior = scopeCandidates.get(oldId);
        scopeCandidates.set(oldId, prior === undefined ? nextId : prior === nextId ? nextId : null);
        oldAncestor = path.dirname(oldAncestor);
        nextAncestor = path.dirname(nextAncestor);
      }
    }
    if (!relocations.length) return 0;
    const scopeChanges = new Map<string, string>();
    for (const [oldId, nextId] of scopeCandidates) {
      if (!nextId) continue;
      const oldDirectory = this.#resolveDirectory(oldId);
      if (!oldDirectory) continue;
      const oldPath = path.join(oldDirectory.rootPath, oldDirectory.relativePath);
      if (!await stat(oldPath).then(() => true).catch(() => false)) scopeChanges.set(oldId, nextId);
    }
    signal?.throwIfAborted();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const deleteAsset = this.#database.prepare('DELETE FROM assets WHERE id = ?');
      const updateAsset = this.#database.prepare('UPDATE assets SET path = ?, file_name = ?, name_sort_key = ?, extension = ?, offline_at = NULL WHERE id = ?');
      for (let index = 0; index < relocations.length; index += 1) {
        const duplicateId = duplicates[index]!;
        this.#database.prepare('DELETE FROM asset_search WHERE asset_id = ?').run(duplicateId);
        this.#database.prepare('DELETE FROM asset_search_tokens WHERE asset_id = ?').run(duplicateId);
        deleteAsset.run(duplicateId);
        const item = relocations[index]!;
        updateAsset.run(item.nextPath, item.nextFileName, naturalSortKey(item.nextFileName), path.extname(item.nextPath).toLowerCase(), item.assetId);
      }
      this.#applyScopeRelocations(scopeChanges);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    for (const [oldId, nextId] of scopeChanges) {
      for (const [sourceId, targetId] of this.#externalFolderRelocations) {
        if (targetId === oldId) this.#externalFolderRelocations.set(sourceId, nextId);
      }
      this.#externalFolderRelocations.set(oldId, nextId);
    }
    this.#externalRelocations.push(...relocations);
    return relocations.length;
  }

  async #markMissingAssetsOffline(directoryPath: string, seenPaths: ReadonlySet<string>, signal?: AbortSignal, observedDirectories?: ReadonlyMap<string, boolean>): Promise<boolean> {
    const [start, end] = directoryAssetRange(directoryPath);
    const select = this.#database.prepare('SELECT id, path, folder_id, offline_at FROM assets INDEXED BY sqlite_autoindex_assets_2 WHERE path >= ? AND path < ? AND removed_at IS NULL AND path > ? ORDER BY path LIMIT ?');
    const mark = this.#database.prepare('UPDATE assets SET offline_at = ? WHERE id = ? AND offline_at IS NULL');
    const now = Date.now();
    let cursor = '';
    let changed = false;
    const absentDirectories = new Set<string>();
    while (true) {
      signal?.throwIfAborted();
      const rows = select.all(start, end, cursor, OFFLINE_RECONCILE_BATCH_SIZE) as Array<{ id: string; path: string; folder_id: string; offline_at: number | null }>;
      if (!rows.length) break;
      const unseen = rows.filter((row) => !seenPaths.has(row.path));
      if (observedDirectories) {
        for (const row of unseen) {
          let absent = path.dirname(row.path);
          if (absent === directoryPath || observedDirectories.has(absent)) continue;
          while (path.dirname(absent) !== directoryPath && !observedDirectories.has(path.dirname(absent))) absent = path.dirname(absent);
          absentDirectories.add(absent);
        }
      }
      const missing = unseen.filter((row) => row.offline_at === null);
      if (missing.length) {
        const finishBatch = measureCatalogSync('offline-index-batch');
        this.#database.exec('BEGIN IMMEDIATE');
        try {
          const update = this.prepareFolderAssetChanges(this.#database, missing.map((row) => ({ folderId: row.folder_id, filePath: row.path })));
          for (const row of missing) mark.run(now, row.id);
          update();
          this.#database.exec('COMMIT');
          changed = true;
        } catch (error) {
          this.#database.exec('ROLLBACK');
          throw error;
        } finally { finishBatch(); }
      }
      cursor = rows[rows.length - 1]!.path;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    for (const directory of absentDirectories) {
      signal?.throwIfAborted();
      const absent = await stat(directory).then((item) => !item.isDirectory()).catch((error: NodeJS.ErrnoException) => error.code === 'ENOENT' || error.code === 'ENOTDIR');
      if (absent) changed = this.#setWatchedDirectoryMissing(directory, true) || changed;
    }
    return changed;
  }

  resolveAssetFile(assetId: string): { path: string; fileName: string; modifiedAt: number; sizeBytes: number } | null {
    const row = this.#database
      .prepare('SELECT path, file_name, modified_at, size_bytes FROM assets WHERE id = ? AND removed_at IS NULL')
      .get(assetId) as Pick<AssetRow, 'path' | 'file_name' | 'modified_at' | 'size_bytes'> | undefined;
    if (!row) return null;
    return { path: row.path, fileName: row.file_name, modifiedAt: row.modified_at, sizeBytes: row.size_bytes };
  }

  #tableExists(tableName: string): boolean {
    return Boolean(this.#database.prepare(`
      SELECT 1 AS value FROM sqlite_master WHERE type = 'table' AND name = ?
    `).get(tableName));
  }

  #columnExists(tableName: string, columnName: string): boolean {
    return (this.#database.prepare(`PRAGMA table_info(${tableName})`).all() as { name: string }[])
      .some((column) => column.name === columnName);
  }

  #findAlbum(albumId: string, mergeRawPairs = false): CatalogAlbum {
    const row = this.#database.prepare(`
      SELECT albums.id, albums.name, albums.created_at, albums.updated_at,
        ${mergeRawPairs ? `COUNT(CASE WHEN NOT (${pairedRawCondition('EXISTS (SELECT 1 FROM album_assets WHERE album_id = albums.id AND asset_id = companion.id)')}) THEN assets.id END)` : 'COUNT(assets.id)'} AS asset_count
      FROM albums
      LEFT JOIN album_assets ON album_assets.album_id = albums.id
      LEFT JOIN assets ON assets.id = album_assets.asset_id AND assets.removed_at IS NULL
      WHERE albums.id = ?
      GROUP BY albums.id
    `).get(albumId) as {
      id: string; name: string; created_at: number; updated_at: number; asset_count: number;
    } | undefined;
    if (!row) throw new Error('ALBUM_NOT_FOUND');
    return catalogAlbumSchema.parse({
      id: row.id,
      name: row.name,
      assetCount: row.asset_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    });
  }

  #assetRootPaths(rows: readonly Pick<AssetRow, 'folder_id'>[]): Map<string, string> {
    const ids = [...new Set(rows.map((row) => row.folder_id))];
    if (!ids.length) return new Map();
    const roots = this.#database.prepare(`SELECT id, path FROM folders WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids) as { id: string; path: string }[];
    return new Map(roots.map((root) => [root.id, root.path]));
  }

  #toAssets(rows: AssetRow[]): CatalogAsset[] {
    if (rows.length === 0) return [];
    const placeholders = rows.map(() => '?').join(', ');
    const tagRows = this.#database.prepare(`
      SELECT asset_tags.asset_id, tags.id, tags.name
      FROM asset_tags JOIN tags ON tags.id = asset_tags.tag_id
      WHERE asset_tags.asset_id IN (${placeholders})
      ORDER BY tags.name COLLATE NOCASE ASC
    `).all(...rows.map((row) => row.id)) as { asset_id: string; id: string; name: string }[];
    const tagsByAsset = new Map<string, { id: string; name: string }[]>();
    for (const tag of tagRows) {
      const tags = tagsByAsset.get(tag.asset_id) ?? [];
      tags.push({ id: tag.id, name: tag.name });
      tagsByAsset.set(tag.asset_id, tags);
    }
    const rootPaths = this.#assetRootPaths(rows);
    const motionRows = this.#database.prepare(`
      SELECT still.id AS still_id, motion.id AS motion_id
      FROM assets AS still INDEXED BY sqlite_autoindex_assets_1
      JOIN assets AS motion ON motion.folder_id = still.folder_id
        AND lower(substr(motion.path, 1, length(motion.path) - length(motion.extension))) =
            lower(substr(still.path, 1, length(still.path) - length(still.extension)))
        AND motion.extension COLLATE NOCASE = '.mov'
        AND motion.removed_at IS NULL AND motion.offline_at IS NULL
      WHERE still.id IN (${placeholders}) AND still.removed_at IS NULL AND still.offline_at IS NULL
        AND still.extension COLLATE NOCASE IN ('.jpg', '.jpeg', '.heic', '.heif')
    `).all(...rows.map((row) => row.id)) as { still_id: string; motion_id: string }[];
    const motionByStill = new Map(motionRows.map((row) => [row.still_id, row.motion_id]));
    return rows.map((row) => {
      const rootPath = rootPaths.get(row.folder_id);
      const relative = rootPath ? path.relative(rootPath, path.dirname(row.path)) : '';
      return this.#toAsset(row, tagsByAsset.get(row.id) ?? [], relative && relative !== '.' ? stableDirectoryId(row.folder_id, relative) : row.folder_id, rootPath, motionByStill.get(row.id));
    });
  }

  #toAsset(row: AssetRow, tags: { id: string; name: string }[], directoryId: string, rootPath?: string, liveMotionId?: string): CatalogAsset {
    return catalogAssetSchema.parse({
      id: row.id,
      folderId: row.folder_id,
      directoryId,
      ...(rootPath ? { relativePath: path.relative(rootPath, row.path).split(path.sep).join('/') } : {}),
      fileName: row.file_name,
      format: row.extension.slice(1).toUpperCase(),
      sizeBytes: row.size_bytes,
      modifiedAt: row.modified_at,
      ...(row.width && row.height ? { width: row.width, height: row.height } : {}),
      rating: row.rating,
      labelColor: row.label_color,
      flag: row.flag,
      favorite: row.favorite === 1,
      offline: row.offline_at !== null,
      tags,
      thumbnailUrl: `photoasset://thumbnail/${row.id}`,
      previewUrl: `photoasset://preview/${row.id}`,
      ...(liveMotionId ? { liveMotionUrl: `photovideo://asset/${liveMotionId}` } : {})
    });
  }
}

function normalizeRelativePath(value: string): string {
  return normalizePathKey(value, path.sep);
}

type RelinkAsset = {
  id: string;
  path: string;
  file_name: string;
  size_bytes: number;
  modified_at: number;
  content_hash: string | null;
};

type RelinkFile = { path: string; relative: string; size: number; modifiedAt: number; contentHash?: string };

function relinkMetadataKey(value: RelinkAsset | { size: number; modifiedAt: number }): string {
  return 'size' in value ? `${value.size}:${value.modifiedAt}` : `${value.size_bytes}:${value.modified_at}`;
}

function groupUnique<Value>(values: readonly Value[], keyOf: (value: Value) => string): Map<string, Value | null> {
  const result = new Map<string, Value | null>();
  for (const value of values) {
    const key = keyOf(value);
    result.set(key, result.has(key) ? null : value);
  }
  return result;
}

function escapeLike(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function validateSmartRegex(value: string): RegExp {
  if (value.length > 200) throw new Error('SMART_COLLECTION_INVALID_REGEX');
  if (/\((?:[^()]|\([^()]*\))*[+*{][^()]*\)[+*{]/u.test(value) || /\([^)]*\|[^)]*\)[+*{]/u.test(value))
    throw new Error('SMART_COLLECTION_INVALID_REGEX');
  try { return new RegExp(value, 'iu'); }
  catch { throw new Error('SMART_COLLECTION_INVALID_REGEX'); }
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
