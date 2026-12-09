import type { DatabaseSync as SQLiteDatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';

function countInWorker(databasePath: string, assetIds: string[], DatabaseSync: typeof SQLiteDatabaseSync): Record<string, number> {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS generation_count_revision (id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO generation_count_revision VALUES (1, 0);
      CREATE TABLE IF NOT EXISTS generation_family_counts (
        asset_id TEXT PRIMARY KEY, count INTEGER NOT NULL, revision INTEGER NOT NULL
      );
      CREATE TRIGGER IF NOT EXISTS generation_count_insert AFTER INSERT ON generation_results BEGIN
        UPDATE generation_count_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS generation_count_update AFTER UPDATE ON generation_results BEGIN
        UPDATE generation_count_revision SET revision = revision + 1 WHERE id = 1;
      END;
      CREATE TRIGGER IF NOT EXISTS generation_count_delete AFTER DELETE ON generation_results BEGIN
        UPDATE generation_count_revision SET revision = revision + 1 WHERE id = 1;
      END;
    `);
    const revision = (database.prepare('SELECT revision FROM generation_count_revision WHERE id = 1').get() as { revision: number }).revision;
    const cached = database.prepare(`SELECT asset_id, count FROM generation_family_counts
      WHERE revision = ? AND asset_id IN (${assetIds.map(() => '?').join(',')})`).all(revision, ...assetIds) as Array<{ asset_id: string; count: number }>;
    const counts = Object.fromEntries(cached.map((row) => [row.asset_id, row.count]));
    const missing = assetIds.filter((id) => counts[id] === undefined);
    if (!missing.length) return counts;
    const roots = missing.map(() => '(?)').join(',');
    const rows = database.prepare(`
      WITH RECURSIVE roots(id) AS (VALUES ${roots}), family(root_id, kind, id) AS (
        SELECT roots.id, 'asset', roots.id FROM roots
        UNION
        SELECT family.root_id, 'result', generated.id
        FROM family JOIN generation_results generated ON generated.asset_id = family.id
        WHERE family.kind = 'asset' AND generated.trashed_at IS NULL
        UNION
        SELECT family.root_id, 'result', generated.id
        FROM family JOIN generation_results generated
          ON json_extract(generated.input_sources, '$[0].assetId') = family.id
        WHERE family.kind = 'asset' AND generated.trashed_at IS NULL
          AND json_extract(generated.input_sources, '$[0].kind') = 'asset'
        UNION
        SELECT family.root_id, 'result', generated.id
        FROM family JOIN generation_results generated
          ON json_extract(generated.input_sources, '$[0].resultId') = family.id
        WHERE family.kind = 'result' AND generated.trashed_at IS NULL
          AND json_extract(generated.input_sources, '$[0].kind') = 'result'
        UNION
        SELECT family.root_id, 'asset', generated.asset_id
        FROM family JOIN generation_results generated ON generated.id = family.id
        WHERE family.kind = 'result' AND generated.output_folder_id IS NOT NULL
      )
      SELECT family.root_id, COUNT(DISTINCT generated.id) AS count FROM family
      JOIN generation_results generated ON generated.id = family.id
      WHERE family.kind = 'result'
        AND NOT (family.root_id = generated.asset_id AND generated.output_folder_id IS NOT NULL)
      GROUP BY family.root_id
    `).all(...missing) as Array<{ root_id: string; count: number }>;
    for (const row of rows) counts[row.root_id] = row.count;
    const currentRevision = (database.prepare('SELECT revision FROM generation_count_revision WHERE id = 1').get() as { revision: number }).revision;
    if (currentRevision === revision) {
      const save = database.prepare(`INSERT INTO generation_family_counts (asset_id, count, revision) VALUES (?, ?, ?)
        ON CONFLICT(asset_id) DO UPDATE SET count = excluded.count, revision = excluded.revision`);
      database.exec('BEGIN');
      try {
        for (const id of missing) save.run(id, counts[id] ?? 0, revision);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }
    return counts;
  } finally {
    database.close();
  }
}

export function countGenerationFamilies(databasePath: string, assetIds: string[]): Promise<Record<string, number>> {
  const ids = [...new Set(assetIds)].slice(0, 500);
  if (!ids.length) return Promise.resolve({});
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    try { parentPort.postMessage({ counts: (${countInWorker.toString()})(workerData.path, workerData.ids, DatabaseSync) }); }
    catch (error) { parentPort.postMessage({ error: String(error) }); }
  `, { eval: true, workerData: { path: databasePath, ids } });
  return new Promise((resolve, reject) => {
    let finished = false;
    const finish = (error?: Error, counts?: Record<string, number>) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      void worker.terminate();
      if (error) reject(error); else resolve(counts ?? {});
    };
    const timer = setTimeout(() => finish(new Error('GENERATION_COUNT_TIMEOUT')), 15_000);
    worker.once('message', (result: { counts?: Record<string, number>; error?: string }) =>
      finish(result.error ? new Error(result.error) : undefined, result.counts));
    worker.once('error', (error) => finish(error));
    worker.once('exit', (code) => { if (!finished) finish(new Error(`GENERATION_COUNT_WORKER_EXIT_${code}`)); });
  });
}
