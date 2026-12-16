import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

import {
  workspaceSessionV1Schema,
  workspaceSessionSchema,
  type WorkspaceSession
} from '@photoallisai/contracts';

export const defaultWorkspaceSession: WorkspaceSession = {
  version: 2,
  openTabs: ['library'],
  activeTab: 'library',
  library: {
    selectedFolderId: null,
    selectedFolderIds: [],
    selectedAlbumId: null,
    selectedSmartCollection: null,
    selectedTagId: null,
    selectedAssetId: null,
    favoriteOnly: false,
    sortBy: 'fileName',
    sortDirection: 'asc',
    searchQuery: ''
  }
};

function migrateWorkspaceTabs(session: WorkspaceSession): WorkspaceSession {
  const openTabs = [...new Set(session.openTabs.filter((tab) => tab !== 'viewer').map((tab) => tab === 'workflow' ? 'batch' : tab.startsWith('task:') ? 'tasks' : tab))];
  return {
    ...session,
    openTabs,
    activeTab: session.activeTab === 'viewer' ? 'library' : session.activeTab === 'workflow' ? 'batch' : session.activeTab.startsWith('task:') ? 'tasks' : session.activeTab
  };
}

export class WorkspaceService {
  readonly #database: DatabaseSync;
  #saveTail: Promise<unknown> = Promise.resolve();
  #pendingSession: WorkspaceSession | null = null;

  constructor(databasePath: string) {
    this.#database = new DatabaseSync(databasePath);
    this.#database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS application_state (
        key TEXT PRIMARY KEY,
        schema_version INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  close(): void {
    this.#database.close();
  }

  get(): WorkspaceSession {
    if (this.#pendingSession) return structuredClone(this.#pendingSession);
    const row = this.#database.prepare(`
      SELECT schema_version, payload_json FROM application_state WHERE key = 'workspace_session'
    `).get() as { schema_version: number; payload_json: string } | undefined;
    if (!row) return structuredClone(defaultWorkspaceSession);
    try {
      if (row.schema_version === 1) {
        const legacy = workspaceSessionV1Schema.parse(JSON.parse(row.payload_json));
        return migrateWorkspaceTabs(workspaceSessionSchema.parse({
          ...defaultWorkspaceSession,
          openTabs: legacy.openTabs,
          activeTab: legacy.activeTab,
          library: { ...defaultWorkspaceSession.library, ...legacy.library, selectedFolderIds: legacy.library.selectedFolderId ? [legacy.library.selectedFolderId] : [] }
        }));
      }
      if (row.schema_version !== 2) return structuredClone(defaultWorkspaceSession);
      return migrateWorkspaceTabs(workspaceSessionSchema.parse(JSON.parse(row.payload_json)));
    } catch {
      return structuredClone(defaultWorkspaceSession);
    }
  }

  save(rawSession: WorkspaceSession): WorkspaceSession {
    const session = migrateWorkspaceTabs(workspaceSessionSchema.parse(rawSession));
    this.#write(session);
    return session;
  }

  saveInBackground(rawSession: WorkspaceSession, importInProgress: boolean): Promise<WorkspaceSession> {
    const session = migrateWorkspaceTabs(workspaceSessionSchema.parse(rawSession));
    this.#pendingSession = session;
    const pending = this.#saveTail.then(async () => {
      const deadline = performance.now() + 5_000;
      for (;;) {
        try {
          // Retry writer contention asynchronously so the main thread can keep serving the UI.
          this.#database.exec('PRAGMA busy_timeout = 0');
          if (importInProgress) this.#database.exec('PRAGMA wal_autocheckpoint = 0');
          this.#write(session);
          return session;
        } catch (error) {
          const code = (error as { errcode?: number }).errcode;
          if (code === undefined || ((code & 0xff) !== 5 && (code & 0xff) !== 6) || performance.now() >= deadline) throw error;
        } finally {
          this.#database.exec('PRAGMA busy_timeout = 5000');
          if (importInProgress) this.#database.exec('PRAGMA wal_autocheckpoint = 1000');
        }
        await delay(40);
      }
    }).finally(() => { if (this.#pendingSession === session) this.#pendingSession = null; });
    this.#saveTail = pending.catch(() => undefined);
    return pending;
  }

  async flush(): Promise<void> { await this.#saveTail; }

  #write(session: WorkspaceSession): void {
    this.#database.prepare(`
      INSERT INTO application_state (key, schema_version, payload_json, updated_at)
      VALUES ('workspace_session', ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        schema_version = excluded.schema_version,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `).run(session.version, JSON.stringify(session), Date.now());
  }
}
