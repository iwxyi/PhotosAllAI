import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { agentSessionSchema, type AgentSession, type AgentSessionSummary } from '@photoallisai/contracts';

export class AgentStore {
  private readonly db: DatabaseSync;
  constructor(private readonly path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS agent_sessions (id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, data TEXT NOT NULL)');
  }
  save(session: AgentSession): void {
    session.updatedAt = Math.max(Date.now(), session.updatedAt + 1);
    this.db.prepare('INSERT INTO agent_sessions (id, updated_at, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at, data=excluded.data').run(session.id, session.updatedAt, JSON.stringify(agentSessionSchema.parse(session)));
  }
  get(id: string): AgentSession {
    const row = this.db.prepare('SELECT data FROM agent_sessions WHERE id=?').get(id) as { data: string } | undefined;
    if (!row) throw new Error('AGENT_SESSION_NOT_FOUND');
    return agentSessionSchema.parse(JSON.parse(row.data));
  }
  delete(id: string): Promise<void> {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const { DatabaseSync } = require('node:sqlite');
      let db;
      try {
        db = new DatabaseSync(workerData.path);
        db.exec('PRAGMA busy_timeout=5000');
        db.exec('BEGIN IMMEDIATE');
        const state = db.prepare("SELECT EXISTS(SELECT 1 FROM json_each(data, '$.calls') WHERE json_extract(value, '$.status') IN ('approval', 'executing', 'waiting', 'uncertain')) AS unfinished FROM agent_sessions WHERE id=?").get(workerData.id);
        if (!state) throw new Error('AGENT_SESSION_NOT_FOUND');
        if (state.unfinished) throw new Error('AGENT_UNFINISHED');
        db.prepare('DELETE FROM agent_sessions WHERE id=?').run(workerData.id);
        db.exec('COMMIT');
        parentPort.postMessage({ ok: true });
      } catch (error) {
        try { db?.exec('ROLLBACK'); } catch {}
        parentPort.postMessage({ error: String(error) });
      } finally { db?.close(); }
    `, { eval: true, workerData: { path: this.path, id } });
    return new Promise((resolve, reject) => {
      let finished = false;
      const finish = (error?: Error) => {
        if (finished) return;
        finished = true;
        void worker.terminate();
        if (error) reject(error); else resolve();
      };
      worker.once('message', (result: { error?: string }) => finish(result.error ? new Error(result.error) : undefined));
      worker.once('error', finish);
      worker.once('exit', (code) => { if (!finished) finish(new Error(`AGENT_DELETE_WORKER_EXIT_${code}`)); });
    });
  }
  listSummaries(): AgentSessionSummary[] {
    return this.db.prepare(`SELECT id, updated_at AS updatedAt,
      json_extract(data, '$.title') AS title,
      json_extract(data, '$.status') AS status,
      COALESCE(json_extract(data, '$.source'), 'internal') AS source
      FROM agent_sessions ORDER BY updated_at DESC LIMIT 100`).all() as AgentSessionSummary[];
  }
  list(): AgentSession[] {
    return (this.db.prepare('SELECT data FROM agent_sessions ORDER BY updated_at DESC LIMIT 100').all() as { data: string }[]).map((r) => agentSessionSchema.parse(JSON.parse(r.data)));
  }
  recoverable(): AgentSession[] {
    return (this.db.prepare("SELECT data FROM agent_sessions WHERE json_extract(data, '$.status') IN ('running', 'waiting')").all() as { data: string }[]).map((r) => agentSessionSchema.parse(JSON.parse(r.data)));
  }
  close(): void { this.db.close(); }
}
