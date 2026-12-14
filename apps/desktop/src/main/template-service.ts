import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { compileKnownTemplateRule } from '@photoallisai/domain';

import {
  promptTemplateSchema,
  retouchPlanSchema,
  savePromptTemplateInputSchema,
  type PromptTemplate,
  type SavePromptTemplateInput
} from '@photoallisai/contracts';

type TemplateRow = {
  id: string;
  name: string;
  description: string;
  body: string;
  plan_json: string | null;
  compilation_status: PromptTemplate['compilationStatus'] | null;
  compilation_error: string | null;
  example_image: string;
  version: number;
  created_at: number;
  updated_at: number;
};

export class TemplateService {
  readonly #database: DatabaseSync;

  constructor(databasePath: string) {
    this.#database = new DatabaseSync(databasePath);
    this.#database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.#migrate();
  }

  close(): void {
    this.#database.close();
  }

  #migrate(): void {
    this.#database.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS prompt_templates (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS prompt_template_versions (
        template_id TEXT NOT NULL REFERENCES prompt_templates(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        category TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (template_id, version)
      );
      CREATE INDEX IF NOT EXISTS template_versions_latest_idx
        ON prompt_template_versions(template_id, version DESC);
      COMMIT;
    `);
    const columns = this.#database.prepare('PRAGMA table_info(prompt_template_versions)').all() as { name: string }[];
    if (!columns.some((column) => column.name === 'example_id')) {
      this.#database.exec("ALTER TABLE prompt_template_versions ADD COLUMN example_id TEXT NOT NULL DEFAULT 'none'");
    }
    if (!columns.some((column) => column.name === 'example_image')) {
      this.#database.exec("ALTER TABLE prompt_template_versions ADD COLUMN example_image TEXT NOT NULL DEFAULT ''");
    }
    if (!columns.some((column) => column.name === 'plan_json')) {
      this.#database.exec('ALTER TABLE prompt_template_versions ADD COLUMN plan_json TEXT');
    }
    if (!columns.some((column) => column.name === 'compilation_status')) {
      this.#database.exec('ALTER TABLE prompt_template_versions ADD COLUMN compilation_status TEXT');
    }
    if (!columns.some((column) => column.name === 'compilation_error')) {
      this.#database.exec('ALTER TABLE prompt_template_versions ADD COLUMN compilation_error TEXT');
    }
    const templateColumns = this.#database.prepare('PRAGMA table_info(prompt_templates)').all() as { name: string }[];
    if (!templateColumns.some((column) => column.name === 'archived_at')) {
      this.#database.exec('ALTER TABLE prompt_templates ADD COLUMN archived_at INTEGER');
    }
  }

  list(): PromptTemplate[] {
    const rows = this.#database.prepare(`
        SELECT t.id, v.name, v.description, v.body, v.plan_json, v.compilation_status, v.compilation_error, v.example_image, v.version,
        t.created_at, v.created_at AS updated_at
      FROM prompt_templates t
      JOIN prompt_template_versions v ON v.template_id = t.id
      WHERE t.archived_at IS NULL AND v.version = (
        SELECT MAX(latest.version) FROM prompt_template_versions latest
        WHERE latest.template_id = t.id
      )
      ORDER BY v.created_at DESC, t.id ASC
    `).all() as TemplateRow[];
    return rows.map((row) => this.#toTemplate(row));
  }

  listSummaries(): Array<Pick<PromptTemplate, 'id' | 'name' | 'description' | 'version' | 'updatedAt' | 'compilationStatus'>> {
    const rows = this.#database.prepare(`
      SELECT t.id, v.name, COALESCE(NULLIF(TRIM(v.description), ''), SUBSTR(v.body, 1, 240)) AS description, v.version, v.created_at AS updatedAt, v.compilation_status AS compilationStatus
      FROM prompt_templates t JOIN prompt_template_versions v ON v.template_id = t.id
      WHERE t.archived_at IS NULL AND v.version = (
        SELECT MAX(latest.version) FROM prompt_template_versions latest WHERE latest.template_id = t.id
      ) ORDER BY v.created_at DESC, t.id ASC
    `).all() as Array<Pick<PromptTemplate, 'id' | 'name' | 'description' | 'version' | 'updatedAt'> & { compilationStatus: PromptTemplate['compilationStatus'] | null }>;
    return rows.map(({ compilationStatus, ...summary }) => ({ ...summary, ...(compilationStatus ? { compilationStatus } : {}) }));
  }

  get(templateId: string): PromptTemplate {
    const row = this.#database.prepare(`
      SELECT t.id, v.name, v.description, v.body, v.plan_json, v.compilation_status, v.compilation_error, v.example_image, v.version,
        t.created_at, v.created_at AS updated_at
      FROM prompt_templates t JOIN prompt_template_versions v ON v.template_id = t.id
      WHERE t.id = ? AND t.archived_at IS NULL AND v.version = (
        SELECT MAX(latest.version) FROM prompt_template_versions latest WHERE latest.template_id = t.id
      )
    `).get(templateId) as TemplateRow | undefined;
    if (!row) throw new Error('TEMPLATE_NOT_FOUND');
    return this.#toTemplate(row);
  }

  save(rawInput: SavePromptTemplateInput, compilationStatus?: PromptTemplate['compilationStatus']): PromptTemplate {
    const input = savePromptTemplateInputSchema.parse(rawInput);
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const existing = this.#database
      .prepare('SELECT created_at, archived_at FROM prompt_templates WHERE id = ?')
      .get(id) as { created_at: number; archived_at: number | null } | undefined;
    if (input.id && !existing) throw new Error('TEMPLATE_NOT_FOUND');
    if (existing?.archived_at) throw new Error('TEMPLATE_ARCHIVED');
    const previous = existing ? this.get(id) : undefined;
    const exampleImage = input.exampleImage ?? previous?.exampleImage ?? '';
    const maximum = this.#database
      .prepare('SELECT COALESCE(MAX(version), 0) AS value FROM prompt_template_versions WHERE template_id = ?')
      .get(id) as { value: number };
    const version = maximum.value + 1;

    this.#database.exec('BEGIN IMMEDIATE');
    try {
      if (!existing) {
        this.#database.prepare('INSERT INTO prompt_templates (id, created_at) VALUES (?, ?)').run(id, now);
      }
      this.#database.prepare(`
        INSERT INTO prompt_template_versions (
          template_id, version, name, description, category, body, plan_json, example_image, created_at, compilation_status
        ) VALUES (?, ?, ?, ?, '未分类', ?, ?, ?, ?, ?)
      `).run(id, version, input.name.trim(), input.description.trim(), input.body.trim(), input.plan ? JSON.stringify(input.plan) : null, exampleImage, now, compilationStatus ?? null);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }

    return promptTemplateSchema.parse({
      id,
      name: input.name.trim(),
      description: input.description.trim(),
      body: input.body.trim(),
      ...(input.plan ? { plan: input.plan } : {}),
      ...(compilationStatus ? { compilationStatus } : {}),
      exampleImage,
      version,
      createdAt: existing?.created_at ?? now,
      updatedAt: now
    });
  }

  archive(templateId: string): void {
    const result = this.#database.prepare(`
      UPDATE prompt_templates SET archived_at = ? WHERE id = ? AND archived_at IS NULL
    `).run(Date.now(), templateId);
    if (result.changes !== 1) throw new Error('TEMPLATE_NOT_FOUND');
  }

  nextPendingCompilation(): PromptTemplate | undefined {
    const row = this.#database.prepare(`
      SELECT t.id, v.name, v.description, v.body, v.plan_json, v.compilation_status, v.compilation_error,
        v.example_image, v.version, t.created_at, v.created_at AS updated_at
      FROM prompt_templates t JOIN prompt_template_versions v ON v.template_id = t.id
      WHERE t.archived_at IS NULL AND v.compilation_status = 'pending'
      ORDER BY v.rowid ASC LIMIT 1
    `).get() as TemplateRow | undefined;
    return row ? this.#toTemplate(row) : undefined;
  }

  finishCompilation(id: string, version: number, plan: PromptTemplate['plan'], error?: string): void {
    this.#database.prepare(`
      UPDATE prompt_template_versions SET plan_json = ?, compilation_status = ?, compilation_error = ?
      WHERE template_id = ? AND version = ? AND compilation_status = 'pending'
    `).run(plan ? JSON.stringify(plan) : null, error ? 'failed' : 'compiled', error ?? null, id, version);
  }

  retryCompilation(id: string): void {
    const latest = this.get(id);
    if (latest.compilationStatus !== 'failed') return;
    this.#database.prepare(`
      UPDATE prompt_template_versions SET compilation_status = 'pending', compilation_error = NULL
      WHERE template_id = ? AND version = ? AND compilation_status = 'failed'
    `).run(id, latest.version);
  }

  #toTemplate(row: TemplateRow): PromptTemplate {
    const plan = row.plan_json ? retouchPlanSchema.parse(JSON.parse(row.plan_json)) : undefined;
    const rules = plan?.rules?.map((rule) => {
      const repaired = rule.compile_status === 'invalid' ? compileKnownTemplateRule(rule.natural_language) : undefined;
      return repaired ? { ...repaired, priority: rule.priority } : rule;
    });
    return promptTemplateSchema.parse({
      id: row.id,
      name: row.name,
      description: row.description,
      body: row.body,
      ...(plan ? { plan: { ...plan, ...(rules ? { rules } : {}) } } : {}),
      ...(row.compilation_status ? { compilationStatus: row.compilation_status } : {}),
      ...(row.compilation_error ? { compilationError: row.compilation_error } : {}),
      exampleImage: row.example_image,
      version: row.version,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    });
  }
}
