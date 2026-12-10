import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';

import { countGenerationFamilies, recountGenerationFamilies, refreshGenerationFamilyCounts } from './generation-family-counts';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

it('counts existing and descendant results without counting trashed versions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'generation-counts-'));
  directories.push(directory);
  const databasePath = join(directory, 'catalog.sqlite');
  const database = new DatabaseSync(databasePath);
  database.exec(`CREATE TABLE generation_results (
    id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, input_sources TEXT,
    output_folder_id TEXT, trashed_at INTEGER
  ); CREATE TABLE assets (
    id TEXT PRIMARY KEY, content_hash TEXT, removed_at INTEGER, trashed_at INTEGER
  ); CREATE INDEX assets_content_hash_idx ON assets(content_hash);
  CREATE TABLE generation_family_counts (
    asset_id TEXT PRIMARY KEY, count INTEGER NOT NULL, revision INTEGER NOT NULL
  ); INSERT INTO generation_family_counts VALUES ('copy', 0, 0)`);
  const insertAsset = database.prepare('INSERT INTO assets VALUES (?, ?, NULL, NULL)');
  insertAsset.run('original', 'same-content');
  insertAsset.run('copy', 'same-content');
  insertAsset.run('different', 'other-content');
  const insert = database.prepare('INSERT INTO generation_results VALUES (?, ?, ?, ?, ?)');
  insert.run('first', 'original', null, null, null);
  insert.run('second', 'original', JSON.stringify([{ kind: 'result', resultId: 'first' }]), null, null);
  insert.run('third', 'derived-asset', JSON.stringify([{ kind: 'result', resultId: 'second' }]), 'folder', null);
  insert.run('fourth', 'derived-asset', JSON.stringify([{ kind: 'asset', assetId: 'derived-asset' }]), null, null);
  insert.run('trashed', 'original', null, null, Date.now());
  database.close();

  await expect(countGenerationFamilies(databasePath, ['original', 'copy', 'different', 'derived-asset', 'empty']))
    .resolves.toEqual({ original: 4, copy: 4, 'derived-asset': 1 });

  const cleared = new DatabaseSync(databasePath);
  cleared.exec('DELETE FROM generation_family_counts');
  cleared.close();
  await expect(countGenerationFamilies(databasePath, ['original', 'copy']))
    .resolves.toEqual({ original: 4, copy: 4 });

  const changed = new DatabaseSync(databasePath);
  changed.prepare('UPDATE generation_results SET trashed_at = ? WHERE id = ?').run(Date.now(), 'second');
  changed.close();
  await refreshGenerationFamilyCounts(databasePath, 'second');
  await expect(countGenerationFamilies(databasePath, ['original', 'copy', 'derived-asset']))
    .resolves.toEqual({ original: 1, copy: 1, 'derived-asset': 1 });

  const restored = new DatabaseSync(databasePath);
  restored.prepare('UPDATE generation_results SET trashed_at = NULL WHERE id = ?').run('second');
  restored.close();
  await refreshGenerationFamilyCounts(databasePath, 'second');
  await expect(countGenerationFamilies(databasePath, ['original', 'copy']))
    .resolves.toEqual({ original: 4, copy: 4 });

  const extended = new DatabaseSync(databasePath);
  extended.prepare('INSERT INTO generation_results VALUES (?, ?, ?, ?, ?)')
    .run('fifth', 'derived-asset', JSON.stringify([{ kind: 'result', resultId: 'third' }]), null, null);
  extended.close();
  await expect(countGenerationFamilies(databasePath, ['original', 'copy', 'derived-asset']))
    .resolves.toEqual({ original: 5, copy: 5, 'derived-asset': 2 });
  await refreshGenerationFamilyCounts(databasePath, 'fifth');
  await expect(countGenerationFamilies(databasePath, ['original', 'copy', 'derived-asset']))
    .resolves.toEqual({ original: 5, copy: 5, 'derived-asset': 2 });

  const stale = new DatabaseSync(databasePath);
  stale.prepare('UPDATE generation_family_counts SET count = 0 WHERE asset_id = ?').run('copy');
  stale.close();
  await expect(recountGenerationFamilies(databasePath, ['copy']))
    .resolves.toEqual({ copy: 5 });
  await expect(recountGenerationFamilies(databasePath, [
    'original', 'copy', ...Array.from({ length: 500 }, (_, index) => `missing-${index}`)
  ])).resolves.toEqual({ original: 5, copy: 5 });

  const replaced = new DatabaseSync(databasePath);
  replaced.prepare('UPDATE assets SET content_hash = ? WHERE id = ?').run('different-content', 'copy');
  replaced.close();
  await expect(countGenerationFamilies(databasePath, ['original', 'copy']))
    .resolves.toEqual({ original: 5 });
});
