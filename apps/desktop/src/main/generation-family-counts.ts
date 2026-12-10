import { Worker } from 'node:worker_threads';

function countInWorker(databasePath: string, assetIds: string[], changedResultId: string | null, force: boolean, DatabaseSync: typeof import('node:sqlite').DatabaseSync): Record<string, number> {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS generation_family_counts (
        asset_id TEXT PRIMARY KEY, count INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
        content_hash TEXT
      );
      CREATE TABLE IF NOT EXISTS generation_family_count_dirty (
        result_id TEXT NOT NULL, asset_id TEXT NOT NULL, input_sources TEXT
      );
    `);
    const columns = database.prepare('PRAGMA table_info(generation_family_counts)').all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'content_hash')) {
      database.exec('ALTER TABLE generation_family_counts ADD COLUMN content_hash TEXT');
      database.exec('DELETE FROM generation_family_counts');
    }
    if (database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'generation_count_insert'").get()) {
      database.exec(`
        DROP TRIGGER IF EXISTS generation_count_insert;
        DROP TRIGGER IF EXISTS generation_count_update;
        DROP TRIGGER IF EXISTS generation_count_delete;
      `);
    }
    database.exec(`
      CREATE INDEX IF NOT EXISTS generation_family_counts_hash_idx ON generation_family_counts(content_hash);
      CREATE TRIGGER IF NOT EXISTS generation_family_asset_insert AFTER INSERT ON assets
      WHEN NEW.content_hash IS NOT NULL BEGIN
        DELETE FROM generation_family_counts WHERE asset_id = NEW.id OR content_hash = NEW.content_hash;
      END;
      CREATE TRIGGER IF NOT EXISTS generation_family_asset_update
      AFTER UPDATE OF content_hash, removed_at, trashed_at ON assets
      WHEN OLD.content_hash IS NOT NEW.content_hash
        OR OLD.removed_at IS NOT NEW.removed_at OR OLD.trashed_at IS NOT NEW.trashed_at BEGIN
        DELETE FROM generation_family_counts WHERE asset_id = NEW.id
          OR content_hash = OLD.content_hash OR content_hash = NEW.content_hash;
      END;
      CREATE TRIGGER IF NOT EXISTS generation_family_asset_delete AFTER DELETE ON assets BEGIN
        DELETE FROM generation_family_counts WHERE asset_id = OLD.id OR content_hash = OLD.content_hash;
      END;
      CREATE TRIGGER IF NOT EXISTS generation_family_result_insert AFTER INSERT ON generation_results BEGIN
        INSERT INTO generation_family_count_dirty VALUES (NEW.id, NEW.asset_id, NEW.input_sources);
      END;
      CREATE TRIGGER IF NOT EXISTS generation_family_result_update
      AFTER UPDATE OF asset_id, input_sources, output_folder_id, trashed_at ON generation_results BEGIN
        INSERT INTO generation_family_count_dirty VALUES (OLD.id, OLD.asset_id, OLD.input_sources);
        INSERT INTO generation_family_count_dirty VALUES (NEW.id, NEW.asset_id, NEW.input_sources);
      END;
      CREATE TRIGGER IF NOT EXISTS generation_family_result_delete AFTER DELETE ON generation_results BEGIN
        INSERT INTO generation_family_count_dirty VALUES (OLD.id, OLD.asset_id, OLD.input_sources);
      END;
    `);
    const calculate = (ids: string[]): Record<string, number> => {
      const counts: Record<string, number> = {};
      for (let offset = 0; offset < ids.length; offset += 300) {
        const page = ids.slice(offset, offset + 300);
        const roots = page.map(() => '(?)').join(',');
        const rows = database.prepare(`
      WITH RECURSIVE roots(id) AS (VALUES ${roots}), family(root_id, kind, id) AS (
        SELECT roots.id, 'asset', roots.id FROM roots
        UNION
        SELECT roots.id, 'asset', duplicate.id
        FROM roots JOIN assets original ON original.id = roots.id
        JOIN assets duplicate ON duplicate.content_hash = original.content_hash
        WHERE original.content_hash IS NOT NULL
          AND duplicate.removed_at IS NULL AND duplicate.trashed_at IS NULL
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
        `).all(...page) as Array<{ root_id: string; count: number }>;
        for (const row of rows) counts[row.root_id] = row.count;
      }
      return counts;
    };
    const save = (ids: string[], counts: Record<string, number>): void => {
      const statement = database.prepare(`INSERT INTO generation_family_counts(asset_id, count, revision, content_hash)
        VALUES (?, ?, 0, (SELECT content_hash FROM assets WHERE id = ?))
        ON CONFLICT(asset_id) DO UPDATE SET count = excluded.count, content_hash = excluded.content_hash`);
      for (const id of ids) statement.run(id, counts[id] ?? 0, id);
    };
    const hasPendingChanges = database.prepare('SELECT 1 FROM generation_family_count_dirty LIMIT 1').get();
    if (changedResultId || hasPendingChanges) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const pending = database.prepare('SELECT result_id, asset_id, input_sources FROM generation_family_count_dirty').all() as
          Array<{ result_id: string; asset_id: string; input_sources: string | null }>;
        const resultIds = new Set<string>(changedResultId ? [changedResultId] : []);
        const roots = new Set<string>();
        for (const change of pending) {
          resultIds.add(change.result_id);
          roots.add(change.asset_id);
          try {
            const source = JSON.parse(change.input_sources ?? '[]')?.[0];
            if (source?.kind === 'asset' && typeof source.assetId === 'string') roots.add(source.assetId);
            if (source?.kind === 'result' && typeof source.resultId === 'string') resultIds.add(source.resultId);
          } catch { /* A malformed legacy source cannot prevent rebuilding other counts. */ }
        }
        const upstream = database.prepare(`
          WITH RECURSIVE upstream(kind, id) AS (
            SELECT 'result', ?
            UNION
            SELECT 'asset', generated.asset_id FROM upstream
            JOIN generation_results generated ON upstream.kind = 'result' AND generated.id = upstream.id
            UNION
            SELECT 'asset', json_extract(generated.input_sources, '$[0].assetId') FROM upstream
            JOIN generation_results generated ON upstream.kind = 'result' AND generated.id = upstream.id
            WHERE json_extract(generated.input_sources, '$[0].kind') = 'asset'
            UNION
            SELECT 'result', json_extract(generated.input_sources, '$[0].resultId') FROM upstream
            JOIN generation_results generated ON upstream.kind = 'result' AND generated.id = upstream.id
            WHERE json_extract(generated.input_sources, '$[0].kind') = 'result'
            UNION
            SELECT 'result', generated.id FROM upstream
            JOIN generation_results generated ON upstream.kind = 'asset' AND generated.asset_id = upstream.id
            WHERE generated.output_folder_id IS NOT NULL
          ) SELECT id FROM upstream WHERE kind = 'asset' AND id IS NOT NULL
        `);
        for (const id of resultIds) {
          for (const row of upstream.all(id) as Array<{ id: string }>) roots.add(row.id);
        }
        const ancestors = [...roots];
        for (let offset = 0; offset < ancestors.length; offset += 300) {
          const page = ancestors.slice(offset, offset + 300);
          const placeholders = page.map(() => '?').join(',');
          const copies = database.prepare(`SELECT duplicate.id FROM assets original
            JOIN assets duplicate ON duplicate.content_hash = original.content_hash
            WHERE original.id IN (${placeholders}) AND original.content_hash IS NOT NULL
              AND duplicate.removed_at IS NULL AND duplicate.trashed_at IS NULL`).all(...page) as Array<{ id: string }>;
          for (const copy of copies) roots.add(copy.id);
        }
        const ids = [...roots];
        save(ids, calculate(ids));
        database.exec('DELETE FROM generation_family_count_dirty');
        database.exec('COMMIT');
        if (changedResultId) return {};
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }
    const cached = force ? [] : database.prepare(`SELECT asset_id, count FROM generation_family_counts
      WHERE asset_id IN (${assetIds.map(() => '?').join(',')})`).all(...assetIds) as Array<{ asset_id: string; count: number }>;
    const counts = Object.fromEntries(cached.map((row) => [row.asset_id, row.count]));
    const missing = assetIds.filter((id) => counts[id] === undefined);
    if (!missing.length) return counts;
    database.exec('BEGIN IMMEDIATE');
    try {
      const fresh = calculate(missing);
      save(missing, fresh);
      Object.assign(counts, fresh);
      database.exec('COMMIT');
      return counts;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  } finally {
    database.close();
  }
}

function runCountWorker(databasePath: string, assetIds: string[], changedResultId: string | null, force = false): Promise<Record<string, number>> {
  const ids = [...new Set(assetIds)].slice(0, 500);
  if (!ids.length && !changedResultId) return Promise.resolve({});
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    try { parentPort.postMessage({ counts: (${countInWorker.toString()})(workerData.path, workerData.ids, workerData.resultId, workerData.force, DatabaseSync) }); }
    catch (error) { parentPort.postMessage({ error: String(error) }); }
  `, { eval: true, workerData: { path: databasePath, ids, resultId: changedResultId, force } });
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

export function countGenerationFamilies(databasePath: string, assetIds: string[]): Promise<Record<string, number>> {
  return runCountWorker(databasePath, assetIds, null);
}

export async function recountGenerationFamilies(databasePath: string, assetIds: string[]): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const uniqueIds = [...new Set(assetIds)];
  for (let offset = 0; offset < uniqueIds.length; offset += 500) {
    Object.assign(counts, await runCountWorker(databasePath, uniqueIds.slice(offset, offset + 500), null, true));
  }
  return counts;
}

export function refreshGenerationFamilyCounts(databasePath: string, resultId: string): Promise<void> {
  return runCountWorker(databasePath, [], resultId).then(() => undefined);
}
