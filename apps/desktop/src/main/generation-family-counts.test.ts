import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';

import { countGenerationFamilies } from './generation-family-counts';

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
  )`);
  const insert = database.prepare('INSERT INTO generation_results VALUES (?, ?, ?, ?, ?)');
  insert.run('first', 'original', null, null, null);
  insert.run('second', 'original', JSON.stringify([{ kind: 'result', resultId: 'first' }]), null, null);
  insert.run('third', 'derived-asset', JSON.stringify([{ kind: 'result', resultId: 'second' }]), 'folder', null);
  insert.run('fourth', 'derived-asset', JSON.stringify([{ kind: 'asset', assetId: 'derived-asset' }]), null, null);
  insert.run('trashed', 'original', null, null, Date.now());
  database.close();

  await expect(countGenerationFamilies(databasePath, ['original', 'derived-asset', 'empty']))
    .resolves.toEqual({ original: 4, 'derived-asset': 1 });
});
