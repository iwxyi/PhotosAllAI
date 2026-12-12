import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import {
  enqueueTaskInputSchema,
  taskIdSchema,
  deleteTasksInputSchema,
  type DeleteTasksInput,
  generationTaskPayloadSchema,
  generationResultSchema,
  listTaskPageInputSchema,
  taskGroupPageInputSchema, taskGroupMembersInputSchema, taskGroupPageSchema, taskGroupMembersPageSchema,
  moveQueuedTaskInputSchema,
  persistedTaskSchema,
  resizeQueuedGenerationBatchInputSchema,
  retryFailedGenerationTasksInputSchema,
  retryFailedGenerationTasksReportSchema,
  taskPageSchema,
  updateQueuedGenerationTaskInputSchema,
  updateQueuedGenerationTasksInputSchema,
  type EnqueueTaskInput,
  type GenerationResult,
  type ListTaskPageInput,
  type MoveQueuedTaskInput,
  type ExportProgress,
  type PersistedTask,
  type ResizeQueuedGenerationBatchInput,
  type RetryFailedGenerationTasksInput,
  type RetryFailedGenerationTasksReport,
  type TaskPage,
  type TaskGroupPageInput, type TaskGroupMembersInput, type TaskGroupPage, type TaskGroupMembersPage,
  type UpdateQueuedGenerationTaskInput,
  type UpdateQueuedGenerationTasksInput
} from '@photoallisai/contracts';
import { assertTaskTransition, type TaskStatus } from '@photoallisai/domain';

type TaskRow = {
  id: string;
  kind: PersistedTask['kind'];
  asset_id: string | null;
  status: TaskStatus;
  position: number;
  progress: number;
  attempt: number;
  payload_json: string;
  result_json: string | null;
  error_code: string | null;
  created_at: number;
  updated_at: number;
};

type TaskPageRow = TaskRow & { sort_group: number; sort_position: number };

const INTERRUPTED_STATUSES: TaskStatus[] = [
  'preparing', 'uploading', 'processing', 'downloading', 'saving'
];
const TASK_BATCH_ID_SQL = "COALESCE(json_extract(payload_json, '$.submissionId'), json_extract(payload_json, '$.batchId'), id)";
const terminalTaskStatusSql = "('completed', 'failed', 'canceled')";

function clearableTaskWhere(category: 'all' | 'generation' | 'file', view: 'all' | 'running' | 'failed' | 'history'): string {
  if (view === 'running') return '0';
  const kind = category === 'generation' ? "AND tasks.kind = 'generation'" : category === 'file' ? "AND tasks.kind = 'export'" : '';
  const batchId = (alias: string) => `COALESCE(json_extract(${alias}.payload_json, '$.submissionId'), json_extract(${alias}.payload_json, '$.batchId'), ${alias}.id)`;
  const viewCondition = view === 'failed'
    ? `AND EXISTS (SELECT 1 FROM tasks failed WHERE failed.kind = tasks.kind AND ${batchId('failed')} = ${batchId('tasks')} AND failed.status = 'failed')`
    : view === 'history'
      ? `AND NOT EXISTS (SELECT 1 FROM tasks unfinished WHERE unfinished.kind = tasks.kind AND ${batchId('unfinished')} = ${batchId('tasks')} AND unfinished.status NOT IN ${terminalTaskStatusSql})`
      : '';
  return `tasks.status IN ${terminalTaskStatusSql} ${kind} ${viewCondition}`;
}

export class TaskService {
  readonly #database: DatabaseSync;

  constructor(databasePath: string) {
    this.#database = new DatabaseSync(databasePath);
    this.#database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.#migrate();
    this.#recoverInterrupted();
  }

  close(): void {
    this.#database.close();
  }

  #migrate(): void {
    this.#database.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        asset_id TEXT,
        status TEXT NOT NULL,
        position INTEGER NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        attempt INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        result_json TEXT,
        error_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS tasks_queue_idx ON tasks(status, position, created_at);
      CREATE INDEX IF NOT EXISTS tasks_history_idx ON tasks(
        CASE
          WHEN status IN ('queued', 'preparing', 'uploading', 'processing', 'downloading', 'saving') THEN 0
          WHEN status = 'failed' THEN 1
          ELSE 2
        END,
        position,
        created_at DESC,
        id
      );
      CREATE INDEX IF NOT EXISTS tasks_history_paused_idx ON tasks(
        CASE
          WHEN status IN ('queued', 'paused', 'preparing', 'uploading', 'processing', 'downloading', 'saving') THEN 0
          WHEN status = 'failed' THEN 1
          ELSE 2
        END,
        position,
        created_at DESC,
        id
      );
      CREATE TABLE IF NOT EXISTS task_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        from_status TEXT,
        to_status TEXT NOT NULL,
        occurred_at INTEGER NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}'
      );
      COMMIT;
    `);
    const columns = this.#database.prepare('PRAGMA table_info(tasks)').all() as { name: string }[];
    if (!columns.some((column) => column.name === 'result_json')) {
      this.#database.exec('ALTER TABLE tasks ADD COLUMN result_json TEXT');
    }
    this.#database.exec(`CREATE INDEX IF NOT EXISTS tasks_group_members_idx ON tasks(kind, ${TASK_BATCH_ID_SQL}, created_at DESC, id DESC)`);
  }

  #recoverInterrupted(): void {
    const now = Date.now();
    const placeholders = INTERRUPTED_STATUSES.map(() => '?').join(', ');
    const interrupted = this.#database
      .prepare(`SELECT id, kind, status FROM tasks WHERE status IN (${placeholders})`)
      .all(...INTERRUPTED_STATUSES) as Pick<TaskRow, 'id' | 'kind' | 'status'>[];

    if (interrupted.length === 0) return;
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const update = this.#database.prepare(`
        UPDATE tasks SET status = 'queued', progress = 0, attempt = attempt + 1,
          error_code = 'APP_INTERRUPTED', updated_at = ? WHERE id = ?
      `);
      const markUncertainGeneration = this.#database.prepare(`
        UPDATE tasks SET status = 'failed', error_code = 'GENERATION_RESULT_UNCERTAIN', updated_at = ? WHERE id = ?
      `);
      const event = this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, ?, 'queued', ?, '{"reason":"app_interrupted"}')
      `);
      const uncertainEvent = this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, ?, 'failed', ?, '{"reason":"generation_result_uncertain"}')
      `);
      for (const task of interrupted) {
        if (task.kind === 'generation' && task.status !== 'preparing') {
          markUncertainGeneration.run(now, task.id);
          uncertainEvent.run(task.id, task.status, now);
        } else {
          update.run(now, task.id);
          event.run(task.id, task.status, now);
        }
      }
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  list(): PersistedTask[] {
    return (this.#database.prepare(`
      SELECT * FROM tasks
      ORDER BY CASE status WHEN 'queued' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END,
        position ASC, created_at DESC
    `).all() as TaskRow[]).map((row) => this.#toTask(row));
  }

  find(taskId: string): PersistedTask | null {
    const row = this.#database.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as TaskRow | undefined;
    return row ? this.#toTask(row) : null;
  }

  recoverCommittedGeneration(taskId: string, result: GenerationResult): PersistedTask {
    const task = this.#get(taskId);
    if (task.kind !== 'generation' || task.status !== 'failed' || task.errorCode !== 'GENERATION_RESULT_UNCERTAIN') return task;
    const payload = generationTaskPayloadSchema.safeParse(task.payload);
    const committed = generationResultSchema.safeParse(result);
    const expectedInputs = payload.success
      ? payload.data.inputSources ?? (payload.data.sourceResultId
        ? [{ kind: 'result' as const, resultId: payload.data.sourceResultId }]
        : payload.data.outputFolderId ? [] : [{ kind: 'asset' as const, assetId: task.assetId ?? '' }])
      : [];
    const targetMatches = payload.success && payload.data.outputFolderId
      ? result.outputFolderId === payload.data.outputFolderId
      : task.assetId === result.assetId;
    if (!payload.success || !committed.success || !targetMatches
      || payload.data.batchId !== result.batchId || payload.data.providerProfileId !== result.providerProfileId
      || payload.data.prompt !== result.prompt || payload.data.storageMode !== result.storageMode
      || payload.data.templateId !== result.templateId || payload.data.templateVersion !== result.templateVersion
      || JSON.stringify(expectedInputs) !== JSON.stringify(result.inputSources)) return task;
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      this.#database.prepare(`
        UPDATE tasks SET status = 'completed', progress = 1, result_json = ?, error_code = NULL, updated_at = ?
        WHERE id = ? AND status = 'failed' AND error_code = 'GENERATION_RESULT_UNCERTAIN'
      `).run(JSON.stringify({ generation: result }), now, taskId);
      this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, 'failed', 'completed', ?, '{"reason":"committed_generation_recovered"}')
      `).run(taskId, now);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#get(taskId);
  }

  uncertainGenerationTaskIds(): string[] {
    return (this.#database.prepare(`
      SELECT id FROM tasks WHERE kind = 'generation' AND status = 'failed'
        AND error_code = 'GENERATION_RESULT_UNCERTAIN'
    `).all() as Array<{ id: string }>).map((row) => row.id);
  }

  listBatch(kind: PersistedTask['kind'], batchId: string): PersistedTask[] {
    return (this.#database.prepare(`SELECT * FROM tasks WHERE kind = ? AND (json_extract(payload_json, '$.submissionId') = ? OR json_extract(payload_json, '$.batchId') = ? OR (json_extract(payload_json, '$.submissionId') IS NULL AND json_extract(payload_json, '$.batchId') IS NULL AND id = ?)) ORDER BY position, created_at, id`).all(kind, batchId, batchId, batchId) as TaskRow[]).map((row) => this.#toTask(row));
  }

  listGroupMembersPage(rawInput: TaskGroupMembersInput): TaskGroupMembersPage {
    const input = taskGroupMembersInputSchema.parse(rawInput);
    const cursor = input.cursor;
    const rows = this.#database.prepare(`SELECT * FROM tasks WHERE kind = ? AND ${TASK_BATCH_ID_SQL} = ?
      ${cursor ? 'AND (created_at < ? OR (created_at = ? AND id < ?))' : ''}
      ORDER BY created_at DESC, id DESC LIMIT ?`).all(input.kind, input.batchId,
      ...(cursor ? [cursor.createdAt, cursor.createdAt, cursor.id] : []), input.limit + 1) as TaskRow[];
    const items = rows.slice(0, input.limit).map((row) => this.#toTask(row));
    const last = rows.length > input.limit ? rows[input.limit - 1] : undefined;
    return taskGroupMembersPageSchema.parse({ items, nextCursor: last ? { createdAt: last.created_at, id: last.id } : null });
  }

  listGroupPage(rawInput: TaskGroupPageInput): TaskGroupPage {
    const input = taskGroupPageInputSchema.parse(rawInput);
    const category = input.category === 'generation' ? "kind = 'generation'" : input.category === 'file' ? "kind = 'export'" : '1 = 1';
    const grouped = `WITH grouped AS (
      SELECT kind || ':' || ${TASK_BATCH_ID_SQL} AS id, kind, ${TASK_BATCH_ID_SQL} AS batch_id,
        COUNT(*) AS member_count, COUNT(DISTINCT asset_id) AS asset_count,
        MAX(printf('%013d', created_at) || id) AS latest_key, MIN(created_at) AS created_at, MAX(updated_at) AS updated_at,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status IN ('preparing', 'uploading', 'processing', 'downloading', 'saving') THEN 1 ELSE 0 END) AS active,
        SUM(CASE WHEN status IN ('queued', 'draft') THEN 1 ELSE 0 END) AS queued,
        SUM(CASE WHEN status = 'paused' THEN 1 ELSE 0 END) AS paused,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN status = 'canceled' THEN 1 ELSE 0 END) AS canceled,
        SUM(CASE WHEN status IN ('queued', 'preparing', 'uploading', 'processing', 'downloading') THEN 1 ELSE 0 END) AS pausable,
        SUM(CASE WHEN status IN ('draft', 'queued', 'paused', 'preparing', 'uploading', 'processing', 'downloading') THEN 1 ELSE 0 END) AS cancelable,
        SUM(CASE WHEN status IN ('failed', 'canceled') AND error_code IS NOT 'GENERATION_RESULT_UNCERTAIN' THEN 1 ELSE 0 END) AS retryable
      FROM tasks WHERE ${category} GROUP BY kind, batch_id
    ), ranked AS (
      SELECT *, CAST(substr(latest_key, 1, 13) AS INTEGER) AS latest_created_at,
        substr(latest_key, 14) AS latest_task_id,
        CASE WHEN active > 0 THEN 0 WHEN queued > 0 THEN 1 WHEN paused > 0 THEN 2 ELSE 3 END AS priority
      FROM grouped
    )`;
    const view = input.view === 'running' ? '(active + queued) > 0' : input.view === 'failed' ? 'failed > 0'
      : input.view === 'history' ? '(completed + failed + canceled) = member_count' : '1 = 1';
    const cursor = input.cursor;
    const cursorWhere = cursor ? 'AND (priority > ? OR (priority = ? AND latest_created_at < ?) OR (priority = ? AND latest_created_at = ? AND id < ?))' : '';
    const rows = this.#database.prepare(`${grouped} SELECT * FROM ranked WHERE ${view} ${cursorWhere}
      ORDER BY priority ASC, latest_created_at DESC, id DESC LIMIT ?`).all(
      ...(cursor ? [cursor.priority, cursor.priority, cursor.createdAt, cursor.priority, cursor.createdAt, cursor.id] : []), input.limit + 1
    ) as Array<{ id: string; kind: PersistedTask['kind']; batch_id: string; member_count: number; asset_count: number;
      latest_task_id: string; latest_created_at: number; created_at: number; updated_at: number; priority: number;
      completed: number; active: number; queued: number; paused: number; failed: number; canceled: number; pausable: number; cancelable: number; retryable: number }>;
    const pageRows = rows.slice(0, input.limit);
    const firstRows = pageRows.length ? this.#database.prepare(`SELECT * FROM tasks WHERE id IN (${pageRows.map(() => '?').join(',')})`).all(...pageRows.map((row) => row.latest_task_id)) as TaskRow[] : [];
    const firstById = new Map(firstRows.map((row) => [row.id, this.#toTask(row)]));
    const counts = this.#database.prepare(`${grouped} SELECT COUNT(*) AS total,
      SUM(CASE WHEN active + queued > 0 THEN 1 ELSE 0 END) AS running,
      SUM(CASE WHEN failed > 0 THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN completed + failed + canceled = member_count THEN 1 ELSE 0 END) AS history,
      SUM(CASE WHEN ${input.view === 'running' ? '0' : view} THEN completed + failed + canceled ELSE 0 END) AS clearable
      FROM ranked`).get() as { total: number; running: number | null; failed: number | null; history: number | null; clearable: number | null };
    const last = rows.length > input.limit ? pageRows.at(-1) : undefined;
    return taskGroupPageSchema.parse({
      items: pageRows.map((row) => ({ id: row.id, kind: row.kind, batchId: row.batch_id, first: firstById.get(row.latest_task_id),
        memberCount: row.member_count, assetCount: row.asset_count, total: row.member_count,
        completed: row.completed, active: row.active, queued: row.queued, paused: row.paused, failed: row.failed, canceled: row.canceled,
        pausable: row.pausable, cancelable: row.cancelable, retryable: row.retryable,
        createdAt: row.created_at, updatedAt: row.updated_at, priority: row.priority })),
      totalCount: counts.total, runningCount: counts.running ?? 0, failedCount: counts.failed ?? 0,
      historyCount: counts.history ?? 0, clearableCount: counts.clearable ?? 0,
      nextCursor: last ? { priority: last.priority, createdAt: last.latest_created_at, id: last.id } : null
    });
  }

  hasQueued(kinds: readonly PersistedTask['kind'][]): boolean {
    if (kinds.length === 0) return false;
    const placeholders = kinds.map(() => '?').join(', ');
    return Boolean(this.#database.prepare(`
      SELECT 1 FROM tasks WHERE status = 'queued' AND kind IN (${placeholders}) LIMIT 1
    `).get(...kinds));
  }

  hasActiveTasks(): boolean {
    return Boolean(this.#database.prepare(`
      SELECT 1 FROM tasks
      WHERE status IN ('queued', 'preparing', 'uploading', 'processing', 'downloading', 'saving')
      LIMIT 1
    `).get());
  }

  hasActiveProvider(providerProfileId: string): boolean {
    const rows = this.#database.prepare(`
      SELECT payload_json FROM tasks
      WHERE status IN ('queued', 'paused', 'preparing', 'uploading', 'processing', 'downloading', 'saving')
    `).all() as { payload_json: string }[];
    return rows.some((row) => {
      try {
        const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
        return payload.providerProfileId === providerProfileId;
      } catch {
        return false;
      }
    });
  }

  getStatusCounts(): Record<string, number> {
    const rows = this.#database.prepare(`
      SELECT status, COUNT(*) AS value FROM tasks GROUP BY status
    `).all() as { status: string; value: number }[];
    return Object.fromEntries(rows.map((row) => [row.status, row.value]));
  }

  listPage(rawInput: ListTaskPageInput): TaskPage {
    const input = listTaskPageInputSchema.parse(rawInput);
    const conditions: string[] = [];
    const values: (string | number)[] = [];
    if (input.cursor) {
      conditions.push('(created_at < ? OR (created_at = ? AND id < ?))');
      values.push(input.cursor.createdAt, input.cursor.createdAt, input.cursor.id);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.#database.prepare(`
      SELECT * FROM (
        SELECT tasks.*, 0 AS sort_group, 0 AS sort_position FROM tasks
      ) ranked
      ${where}
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `).all(...values, input.limit + 1) as TaskPageRow[];
    const hasMore = rows.length > input.limit;
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows;
    const last = pageRows.at(-1);
    const items = pageRows.map((row) => this.#toTask(row));
    if (input.includeBatchMembers) {
      // Keep every running submission visible in the global task bar even when
      // one large batch occupies the entire first page.
      if (!input.cursor) {
        const activeRows = this.#database.prepare(`SELECT * FROM tasks WHERE status IN ('queued', 'paused', 'preparing', 'uploading', 'processing', 'downloading', 'saving') ORDER BY position, created_at, id`).all() as TaskRow[];
        const included = new Set(items.map((task) => task.id));
        for (const row of activeRows) if (!included.has(row.id)) items.push(this.#toTask(row));
      }
      const batchIds = [...new Set(items.map((task) => task.payload.submissionId ?? task.payload.batchId).filter((id): id is string => typeof id === 'string'))];
      if (batchIds.length) {
        const members = this.#database.prepare(`SELECT * FROM tasks WHERE COALESCE(json_extract(payload_json, '$.submissionId'), json_extract(payload_json, '$.batchId')) IN (${batchIds.map(() => '?').join(',')}) ORDER BY position, created_at, id`).all(...batchIds) as TaskRow[];
        const included = new Set(items.map((task) => task.id));
        for (const row of members) if (!included.has(row.id)) items.push(this.#toTask(row));
      }
    }
    const counts = this.#database.prepare(`
      SELECT
        COUNT(*) AS total_count,
        SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued_count,
        SUM(CASE WHEN status = 'paused' THEN 1 ELSE 0 END) AS paused_count,
        SUM(CASE WHEN status IN ('preparing', 'uploading', 'processing', 'downloading', 'saving') THEN 1 ELSE 0 END) AS active_count,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
        SUM(CASE WHEN status = 'failed' AND kind = 'generation' THEN 1 ELSE 0 END) AS failed_generation_count
      FROM tasks
    `).get() as {
      total_count: number;
      queued_count: number | null;
      paused_count: number | null;
      active_count: number | null;
      failed_count: number | null;
      failed_generation_count: number | null;
    };
    return taskPageSchema.parse({
      items,
      totalCount: counts.total_count,
      queuedCount: counts.queued_count ?? 0,
      pausedCount: counts.paused_count ?? 0,
      activeCount: counts.active_count ?? 0,
      failedCount: counts.failed_count ?? 0,
      failedGenerationCount: counts.failed_generation_count ?? 0,
      nextCursor: hasMore && last ? {
        sortGroup: last.sort_group,
        position: last.sort_position,
        createdAt: last.created_at,
        id: last.id
      } : null
    });
  }

  enqueue(rawInput: EnqueueTaskInput, reservedId?: string): PersistedTask {
    const input = enqueueTaskInputSchema.parse(rawInput);
    const now = Date.now();
    const id = reservedId ? taskIdSchema.parse(reservedId) : randomUUID();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      // Different entry points can submit the same photo before the UI refreshes.
      // Generation deliberately allows multiple candidates; analysis reuses work in flight.
      if (input.kind === 'analysis' && input.assetId) {
        const candidates = this.#database.prepare(`
          SELECT * FROM tasks WHERE kind = 'analysis' AND asset_id = ?
          AND status IN ('queued', 'paused', 'preparing', 'uploading', 'processing', 'downloading', 'saving')
          ORDER BY created_at DESC
        `).all(input.assetId) as TaskRow[];
        const existing = candidates.find((row) => {
          const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
          return payload.providerProfileId === input.payload.providerProfileId && payload.mode === input.payload.mode
            && payload.locale === input.payload.locale && payload.batchId === input.payload.batchId
            && (input.payload.submissionId === undefined || payload.submissionId === input.payload.submissionId);
        });
        if (existing) {
          this.#database.exec('COMMIT');
          return this.#toTask(existing);
        }
      }
      const maximum = this.#database.prepare(`
        SELECT COALESCE(MAX(position), -1) AS value FROM tasks WHERE status = 'queued'
      `).get() as { value: number };
      const position = maximum.value + 1;
      input.payload.submissionId ??= input.payload.batchId ?? randomUUID();
      this.#database.prepare(`
        INSERT INTO tasks (
          id, kind, asset_id, status, position, progress, attempt,
          payload_json, error_code, created_at, updated_at
        ) VALUES (?, ?, ?, 'queued', ?, 0, 0, ?, NULL, ?, ?)
      `).run(id, input.kind, input.assetId, position, JSON.stringify(input.payload), now, now);
      this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at)
        VALUES (?, 'draft', 'queued', ?)
      `).run(id, now);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#get(id);
  }

  claimNext(kinds: readonly PersistedTask['kind'][]): PersistedTask | null {
    if (kinds.length === 0) return null;
    const placeholders = kinds.map(() => '?').join(', ');
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const row = this.#database.prepare(`
        SELECT * FROM tasks WHERE status = 'queued' AND kind IN (${placeholders})
        ORDER BY position ASC, created_at ASC LIMIT 1
      `).get(...kinds) as TaskRow | undefined;
      if (!row) {
        this.#database.exec('COMMIT');
        return null;
      }
      const now = Date.now();
      this.#database.prepare(`
        UPDATE tasks SET status = 'preparing', progress = 0, updated_at = ?
        WHERE id = ? AND status = 'queued'
      `).run(now, row.id);
      this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at)
        VALUES (?, 'queued', 'preparing', ?)
      `).run(row.id, now);
      this.#database.exec('COMMIT');
      return this.#get(row.id);
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  advance(taskId: string, status: TaskStatus, progress: number, errorCode: string | null = null): PersistedTask {
    const task = this.#get(taskId);
    assertTaskTransition(task.status, status);
    const now = Date.now();
    const boundedProgress = Math.max(0, Math.min(progress, 1));
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      this.#database.prepare(`
        UPDATE tasks SET status = ?, progress = ?, error_code = ?, updated_at = ? WHERE id = ?
      `).run(status, boundedProgress, errorCode, now, taskId);
      this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(taskId, task.status, status, now, JSON.stringify(errorCode ? { errorCode } : {}));
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#get(taskId);
  }

  reportExportProgress(taskId: string, progress: ExportProgress): void {
    const completed = progress.succeeded + progress.failed;
    const fraction = progress.total ? Math.min(0.84, completed / progress.total) : 0;
    this.#database.prepare(`
      UPDATE tasks SET progress = MAX(progress, ?), result_json = ?, updated_at = ?
      WHERE id = ? AND kind = 'export' AND status = 'processing'
    `).run(fraction, JSON.stringify(progress), Date.now(), taskId);
  }

  reportProgress(taskId: string, progress: number, result?: Record<string, unknown>): PersistedTask {
    const task = this.#get(taskId);
    if (task.status !== 'processing') return task;
    this.#database.prepare(`UPDATE tasks SET progress = ?, result_json = ?, updated_at = ? WHERE id = ?`)
      .run(Math.max(task.progress, Math.min(0.84, Math.max(0, progress))),
        result === undefined ? (task.result === null ? null : JSON.stringify(task.result)) : JSON.stringify(result), Date.now(), taskId);
    return this.#get(taskId);
  }

  finish(taskId: string, status: 'completed' | 'failed', result: Record<string, unknown> | null, errorCode: string | null = null): PersistedTask {
    const task = this.#get(taskId);
    assertTaskTransition(task.status, status);
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      this.#database.prepare(`
        UPDATE tasks SET status = ?, progress = 1, result_json = ?, error_code = ?, updated_at = ? WHERE id = ?
      `).run(status, result === null ? null : JSON.stringify(result), errorCode, now, taskId);
      this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(taskId, task.status, status, now, JSON.stringify(errorCode ? { errorCode } : {}));
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#get(taskId);
  }

  cancel(taskId: string): PersistedTask {
    const task = this.#get(taskId);
    if (task.status === 'canceled') return task;
    if (task.status === 'completed') throw new Error('TASK_ALREADY_COMPLETED');
    return this.#transition(task, 'canceled');
  }

  deletionTargets(rawInput: DeleteTasksInput): PersistedTask[] {
    const input = deleteTasksInputSchema.parse(rawInput);
    if (input.scope === 'task') return [this.#get(input.taskId!)];
    if (input.scope === 'batch' || input.scope === 'batch-unfinished') {
      return this.batchForTask(input.taskId!).filter((task) => input.scope === 'batch' || task.status !== 'completed');
    }
    const all = (this.#database.prepare('SELECT * FROM tasks ORDER BY created_at DESC, id DESC').all() as TaskRow[]).map((row) => this.#toTask(row));
    if (input.scope === 'all') return all;
    if (input.scope === 'unfinished') return all.filter((task) => task.status !== 'completed');
    const byId = new Map(all.map((task) => [task.id, task]));
    const ordered = [...new Set([...input.orderedTaskIds, ...all.map((task) => task.id)])]
      .flatMap((id) => byId.has(id) ? [byId.get(id)!] : []);
    const groups = new Map<string, PersistedTask[]>();
    for (const task of ordered) {
      const key = `${task.kind}:${task.payload.submissionId ?? task.payload.batchId ?? task.id}`;
      const group = groups.get(key) ?? [];
      group.push(task);
      groups.set(key, group);
    }
    const flattened = [...groups.values()].flat();
    const index = flattened.findIndex((task) => task.id === input.taskId);
    if (index < 0) throw new Error('TASK_NOT_FOUND');
    const anchor = flattened[index]!;
    const keyFor = (task: PersistedTask) => `${task.kind}:${task.payload.submissionId ?? task.payload.batchId ?? task.id}`;
    if (input.scope === 'below') return flattened.slice(index + 1).filter((task) => keyFor(task) === keyFor(anchor));
    const keys = [...groups.keys()];
    return keys.slice(keys.indexOf(keyFor(anchor)) + 1).flatMap((key) => groups.get(key)!);
  }

  batchForTask(taskId: string): PersistedTask[] {
    const task = this.#get(taskId);
    const batchId = task.payload.submissionId ?? task.payload.batchId;
    return typeof batchId === 'string' ? this.listBatch(task.kind, batchId) : [task];
  }

  deleteTasks(taskIds: string[]): string[] {
    const deleted: string[] = [];
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const remove = this.#database.prepare('DELETE FROM tasks WHERE id = ?');
      for (const id of new Set(taskIds)) if (remove.run(id).changes) deleted.push(id);
      this.#database.exec('COMMIT');
      return deleted;
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  countClearableHistory(category: 'all' | 'generation' | 'file', view: 'all' | 'running' | 'failed' | 'history'): number {
    return (this.#database.prepare(`SELECT COUNT(*) AS value FROM tasks WHERE ${clearableTaskWhere(category, view)}`).get() as { value: number }).value;
  }

  clearHistory(category: 'all' | 'generation' | 'file', view: 'all' | 'running' | 'failed' | 'history'): number {
    return Number(this.#database.prepare(`DELETE FROM tasks WHERE ${clearableTaskWhere(category, view)}`).run().changes);
  }

  pause(taskId: string): PersistedTask {
    const task = this.#get(taskId);
    if (task.status === 'paused') return task;
    if (!['queued', 'preparing', 'uploading', 'processing', 'downloading'].includes(task.status)) {
      throw new Error('TASK_NOT_PAUSABLE');
    }
    return this.#transition(task, 'paused');
  }

  resume(taskId: string): PersistedTask {
    const task = this.#get(taskId);
    if (task.status !== 'paused') throw new Error('TASK_NOT_PAUSED');
    assertTaskTransition(task.status, 'queued');
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const maximum = this.#database.prepare(`
        SELECT COALESCE(MAX(position), -1) AS value FROM tasks WHERE status = 'queued'
      `).get() as { value: number };
      this.#database.prepare(`
        UPDATE tasks SET status = 'queued', position = ?, progress = 0,
          attempt = attempt + CASE WHEN progress > 0 THEN 1 ELSE 0 END,
          error_code = NULL, updated_at = ? WHERE id = ? AND status = 'paused'
      `).run(maximum.value + 1, now, task.id);
      this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, 'paused', 'queued', ?, '{"reason":"resume"}')
      `).run(task.id, now);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#get(task.id);
  }

  retry(taskId: string): PersistedTask {
    const task = this.#get(taskId);
    if (task.status !== 'failed' && task.status !== 'canceled') throw new Error('TASK_NOT_RETRYABLE');
    assertTaskTransition(task.status, 'queued');
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const maximum = this.#database.prepare(`
        SELECT COALESCE(MAX(position), -1) AS value FROM tasks WHERE status = 'queued'
      `).get() as { value: number };
      const position = maximum.value + 1;
      this.#database.prepare(`
        UPDATE tasks SET status = 'queued', position = ?, progress = 0,
          attempt = attempt + 1, result_json = NULL, error_code = NULL, updated_at = ? WHERE id = ?
      `).run(position, now, task.id);
      this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, ?, 'queued', ?, ?)
      `).run(task.id, task.status, now, JSON.stringify({ reason: 'retry' }));
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#get(task.id);
  }

  moveQueued(rawInput: MoveQueuedTaskInput): PersistedTask {
    const input = moveQueuedTaskInputSchema.parse(rawInput);
    const task = this.#get(input.taskId);
    if (task.status !== 'queued') throw new Error('TASK_NOT_QUEUED');
    const comparison = input.direction < 0 ? '<' : '>';
    const order = input.direction < 0 ? 'DESC' : 'ASC';
    const neighbor = this.#database.prepare(`
      SELECT id, position FROM tasks
      WHERE status = 'queued' AND position ${comparison} ?
      ORDER BY position ${order}, created_at ${order}, id ${order}
      LIMIT 1
    `).get(task.position) as { id: string; position: number } | undefined;
    if (!neighbor) return task;
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const moved = this.#database.prepare('UPDATE tasks SET position = ?, updated_at = ? WHERE id = ? AND status = \'queued\'')
        .run(neighbor.position, now, task.id);
      const displaced = this.#database.prepare('UPDATE tasks SET position = ?, updated_at = ? WHERE id = ? AND status = \'queued\'')
        .run(task.position, now, neighbor.id);
      if (moved.changes !== 1 || displaced.changes !== 1) throw new Error('TASK_QUEUE_CONCURRENT_CHANGE');
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#get(task.id);
  }

  retryFailedGenerations(rawInput: RetryFailedGenerationTasksInput = {}): RetryFailedGenerationTasksReport {
    const input = retryFailedGenerationTasksInputSchema.parse(rawInput);
    const failed = this.#database.prepare(`
      SELECT id FROM tasks
      WHERE kind = 'generation' AND status = 'failed' AND error_code != 'GENERATION_RESULT_UNCERTAIN'
      ORDER BY updated_at ASC, id ASC
      LIMIT ?
    `).all(input.limit) as { id: string }[];
    if (failed.length === 0) return retryFailedGenerationTasksReportSchema.parse({ retried: 0, remaining: 0 });
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const maximum = this.#database.prepare(`
        SELECT COALESCE(MAX(position), -1) AS value FROM tasks WHERE status = 'queued'
      `).get() as { value: number };
      const update = this.#database.prepare(`
        UPDATE tasks SET status = 'queued', position = ?, progress = 0,
          attempt = attempt + 1, result_json = NULL, error_code = NULL, updated_at = ?
        WHERE id = ? AND kind = 'generation' AND status = 'failed'
      `);
      const event = this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, 'failed', 'queued', ?, '{"reason":"batch_retry"}')
      `);
      failed.forEach((task, index) => {
        const result = update.run(maximum.value + index + 1, now, task.id);
        if (result.changes !== 1) throw new Error('TASK_BATCH_RETRY_CONCURRENT_CHANGE');
        event.run(task.id, now);
      });
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    const remaining = this.#database.prepare(`
      SELECT COUNT(*) AS value FROM tasks WHERE kind = 'generation' AND status = 'failed'
    `).get() as { value: number };
    return retryFailedGenerationTasksReportSchema.parse({ retried: failed.length, remaining: remaining.value });
  }

  updateQueuedGeneration(rawInput: UpdateQueuedGenerationTaskInput): PersistedTask {
    const input = updateQueuedGenerationTaskInputSchema.parse(rawInput);
    const task = this.#get(input.taskId);
    if (task.kind !== 'generation') throw new Error('TASK_KIND_NOT_EDITABLE');
    if (task.status !== 'queued') throw new Error('TASK_ALREADY_STARTED');
    const payload = generationTaskPayloadSchema.parse({ ...task.payload, prompt: input.prompt });
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const result = this.#database.prepare(`
        UPDATE tasks SET payload_json = ?, updated_at = ? WHERE id = ? AND status = 'queued'
      `).run(JSON.stringify(payload), now, task.id);
      if (result.changes !== 1) throw new Error('TASK_ALREADY_STARTED');
      this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, 'queued', 'queued', ?, '{"reason":"payload_updated"}')
      `).run(task.id, now);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#get(task.id);
  }

  updateQueuedGenerations(rawInput: UpdateQueuedGenerationTasksInput): PersistedTask[] {
    const input = updateQueuedGenerationTasksInputSchema.parse(rawInput);
    const ids = [...new Set(input.taskIds)];
    if (ids.length !== input.taskIds.length) throw new Error('DUPLICATE_TASK_ID');
    const tasks = ids.map((id) => this.#get(id));
    const payloads = tasks.map((task) => {
      if (task.kind !== 'generation') throw new Error('TASK_KIND_NOT_EDITABLE');
      if (task.status !== 'queued') throw new Error('TASK_ALREADY_STARTED');
      return generationTaskPayloadSchema.parse({
        ...task.payload,
        ...(input.providerProfileId === undefined ? {} : { providerProfileId: input.providerProfileId }),
        ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
        ...(input.templateId === undefined ? {} : { templateId: input.templateId, templateVersion: input.templateVersion })
      });
    });
    const resizeGroup = input.resize
      ? this.list().filter((task) => task.kind === 'generation' && task.assetId === input.resize!.assetId && task.payload.batchId === input.resize!.batchId)
      : [];
    if (input.resize && resizeGroup.length === 0) throw new Error('GENERATION_BATCH_NOT_FOUND');
    const immutable = resizeGroup.filter((task) => task.status !== 'queued' && task.status !== 'canceled');
    if (input.resize && input.resize.count < immutable.length) throw new Error('GENERATION_COUNT_BELOW_STARTED');
    const resizeQueued = resizeGroup.filter((task) => task.status === 'queued').sort((left, right) => Number(left.payload.resultIndex) - Number(right.payload.resultIndex));
    if (input.resize && resizeQueued.some((task) => !ids.includes(task.id))) throw new Error('GENERATION_BATCH_UPDATE_SET_MISMATCH');
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const update = this.#database.prepare(`UPDATE tasks SET payload_json = ?, updated_at = ? WHERE id = ? AND status = 'queued'`);
      const event = this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json)
        VALUES (?, 'queued', 'queued', ?, ?)
      `);
      ids.forEach((id, index) => {
        if (update.run(JSON.stringify(payloads[index]), now, id).changes !== 1) throw new Error('TASK_ALREADY_STARTED');
        event.run(id, now, JSON.stringify({
          reason: 'payload_updated',
          fields: [input.providerProfileId === undefined ? null : 'provider', input.prompt === undefined ? null : 'prompt', input.templateId === undefined ? null : 'template'].filter(Boolean)
        }));
      });
      if (input.resize) {
        const activeCount = immutable.length + resizeQueued.length;
        if (input.resize.count < activeCount) {
          const cancel = this.#database.prepare(`UPDATE tasks SET status = 'canceled', updated_at = ? WHERE id = ? AND status = 'queued'`);
          const cancelEvent = this.#database.prepare(`INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json) VALUES (?, 'queued', 'canceled', ?, '{"reason":"batch_resized"}')`);
          for (const task of resizeQueued.slice(input.resize.count - immutable.length).reverse()) {
            if (cancel.run(now, task.id).changes !== 1) throw new Error('TASK_ALREADY_STARTED');
            cancelEvent.run(task.id, now);
          }
        } else if (input.resize.count > activeCount) {
          const sourceIndex = resizeQueued.length > 0 ? ids.indexOf(resizeQueued.at(-1)!.id) : -1;
          const sourcePayload = sourceIndex >= 0 ? payloads[sourceIndex]! : generationTaskPayloadSchema.parse(immutable.at(-1)?.payload);
          let resultIndex = Math.max(...resizeGroup.map((task) => Number(task.payload.resultIndex) || 0));
          const maximum = this.#database.prepare(`SELECT COALESCE(MAX(position), -1) AS value FROM tasks WHERE status = 'queued'`).get() as { value: number };
          const insert = this.#database.prepare(`INSERT INTO tasks (id, kind, asset_id, status, position, progress, attempt, payload_json, error_code, created_at, updated_at) VALUES (?, 'generation', ?, 'queued', ?, 0, 0, ?, NULL, ?, ?)`);
          const enqueueEvent = this.#database.prepare(`INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json) VALUES (?, 'draft', 'queued', ?, '{"reason":"batch_resized"}')`);
          for (let offset = 1; offset <= input.resize.count - activeCount; offset += 1) {
            const id = randomUUID();
            resultIndex += 1;
            insert.run(id, input.resize.assetId, maximum.value + offset, JSON.stringify({ ...sourcePayload, resultIndex }), now, now);
            enqueueEvent.run(id, now);
          }
        }
      }
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return input.resize
      ? this.list().filter((task) => task.kind === 'generation' && task.assetId === input.resize!.assetId && task.payload.batchId === input.resize!.batchId)
      : ids.map((id) => this.#get(id));
  }

  resizeQueuedGenerationBatch(rawInput: ResizeQueuedGenerationBatchInput): PersistedTask[] {
    const input = resizeQueuedGenerationBatchInputSchema.parse(rawInput);
    const group = this.list().filter((task) => task.kind === 'generation' && task.assetId === input.assetId && task.payload.batchId === input.batchId);
    if (group.length === 0) throw new Error('GENERATION_BATCH_NOT_FOUND');
    const immutable = group.filter((task) => task.status !== 'queued' && task.status !== 'canceled');
    if (input.count < immutable.length) throw new Error('GENERATION_COUNT_BELOW_STARTED');
    const queued = group.filter((task) => task.status === 'queued').sort((left, right) => Number(left.payload.resultIndex) - Number(right.payload.resultIndex));
    const activeCount = immutable.length + queued.length;
    if (activeCount === input.count) return group;
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      if (input.count < activeCount) {
        const cancel = this.#database.prepare(`UPDATE tasks SET status = 'canceled', updated_at = ? WHERE id = ? AND status = 'queued'`);
        const event = this.#database.prepare(`INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json) VALUES (?, 'queued', 'canceled', ?, '{"reason":"batch_resized"}')`);
        for (const task of queued.slice(input.count - immutable.length).reverse()) {
          if (cancel.run(now, task.id).changes !== 1) throw new Error('TASK_ALREADY_STARTED');
          event.run(task.id, now);
        }
      } else {
        const source = queued.at(-1) ?? immutable.at(-1);
        if (!source) throw new Error('GENERATION_BATCH_NOT_FOUND');
        const payload = generationTaskPayloadSchema.parse(source.payload);
        let resultIndex = Math.max(...group.map((task) => Number(task.payload.resultIndex) || 0));
        const maximum = this.#database.prepare(`SELECT COALESCE(MAX(position), -1) AS value FROM tasks WHERE status = 'queued'`).get() as { value: number };
        const insert = this.#database.prepare(`INSERT INTO tasks (id, kind, asset_id, status, position, progress, attempt, payload_json, error_code, created_at, updated_at) VALUES (?, 'generation', ?, 'queued', ?, 0, 0, ?, NULL, ?, ?)`);
        const event = this.#database.prepare(`INSERT INTO task_events (task_id, from_status, to_status, occurred_at, details_json) VALUES (?, 'draft', 'queued', ?, '{"reason":"batch_resized"}')`);
        for (let offset = 1; offset <= input.count - activeCount; offset += 1) {
          const id = randomUUID();
          resultIndex += 1;
          insert.run(id, input.assetId, maximum.value + offset, JSON.stringify({ ...payload, resultIndex }), now, now);
          event.run(id, now);
        }
      }
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.list().filter((task) => task.kind === 'generation' && task.assetId === input.assetId && task.payload.batchId === input.batchId);
  }

  #transition(task: PersistedTask, status: TaskStatus, position = task.position): PersistedTask {
    assertTaskTransition(task.status, status);
    const now = Date.now();
    const incrementAttempt = status === 'queued' && (task.status === 'failed' || task.status === 'canceled') ? 1 : 0;
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      this.#database.prepare(`
        UPDATE tasks SET status = ?, position = ?, progress = CASE WHEN ? = 'paused' THEN progress ELSE 0 END,
          attempt = attempt + ?, result_json = CASE WHEN ? = 'queued' THEN NULL ELSE result_json END,
          error_code = NULL, updated_at = ? WHERE id = ?
      `).run(status, position, status, incrementAttempt, status, now, task.id);
      this.#database.prepare(`
        INSERT INTO task_events (task_id, from_status, to_status, occurred_at)
        VALUES (?, ?, ?, ?)
      `).run(task.id, task.status, status, now);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
    return this.#get(task.id);
  }

  #get(taskId: string): PersistedTask {
    const row = this.#database.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as TaskRow | undefined;
    if (!row) throw new Error('TASK_NOT_FOUND');
    return this.#toTask(row);
  }

  #toTask(row: TaskRow): PersistedTask {
    return persistedTaskSchema.parse({
      id: row.id,
      kind: row.kind,
      assetId: row.asset_id,
      status: row.status,
      position: row.position,
      progress: row.progress,
      attempt: row.attempt,
      payload: JSON.parse(row.payload_json) as unknown,
      result: row.result_json === null ? null : JSON.parse(row.result_json) as unknown,
      errorCode: row.error_code,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    });
  }
}
