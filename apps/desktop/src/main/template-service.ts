import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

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
  category: string;
  body: string;
  plan_json: string | null;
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
    const templateColumns = this.#database.prepare('PRAGMA table_info(prompt_templates)').all() as { name: string }[];
    if (!templateColumns.some((column) => column.name === 'archived_at')) {
      this.#database.exec('ALTER TABLE prompt_templates ADD COLUMN archived_at INTEGER');
    }
  }

  list(): PromptTemplate[] {
    const rows = this.#database.prepare(`
        SELECT t.id, v.name, v.description, v.category, v.body, v.plan_json, v.example_image, v.version,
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

  listSummaries(): Array<Pick<PromptTemplate, 'id' | 'name' | 'category' | 'description' | 'version' | 'updatedAt'>> {
    return this.#database.prepare(`
      SELECT t.id, v.name, v.category, v.description, v.version, v.created_at AS updatedAt
      FROM prompt_templates t JOIN prompt_template_versions v ON v.template_id = t.id
      WHERE t.archived_at IS NULL AND v.version = (
        SELECT MAX(latest.version) FROM prompt_template_versions latest WHERE latest.template_id = t.id
      ) ORDER BY v.created_at DESC, t.id ASC
    `).all() as Array<Pick<PromptTemplate, 'id' | 'name' | 'category' | 'description' | 'version' | 'updatedAt'>>;
  }

  get(templateId: string): PromptTemplate {
    const row = this.#database.prepare(`
      SELECT t.id, v.name, v.description, v.category, v.body, v.plan_json, v.example_image, v.version,
        t.created_at, v.created_at AS updated_at
      FROM prompt_templates t JOIN prompt_template_versions v ON v.template_id = t.id
      WHERE t.id = ? AND t.archived_at IS NULL AND v.version = (
        SELECT MAX(latest.version) FROM prompt_template_versions latest WHERE latest.template_id = t.id
      )
    `).get(templateId) as TemplateRow | undefined;
    if (!row) throw new Error('TEMPLATE_NOT_FOUND');
    return this.#toTemplate(row);
  }

  save(rawInput: SavePromptTemplateInput): PromptTemplate {
    const input = savePromptTemplateInputSchema.parse(rawInput);
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const existing = this.#database
      .prepare('SELECT created_at, archived_at FROM prompt_templates WHERE id = ?')
      .get(id) as { created_at: number; archived_at: number | null } | undefined;
    if (input.id && !existing) throw new Error('TEMPLATE_NOT_FOUND');
    if (existing?.archived_at) throw new Error('TEMPLATE_ARCHIVED');
    const exampleImage = input.exampleImage ?? (existing ? this.get(id).exampleImage : '');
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
          template_id, version, name, description, category, body, plan_json, example_image, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, version, input.name.trim(), input.description.trim(), input.category.trim(), input.body.trim(), input.plan ? JSON.stringify(input.plan) : null, exampleImage, now);
      this.#database.exec('COMMIT');
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }

    return promptTemplateSchema.parse({
      id,
      name: input.name.trim(),
      description: input.description.trim(),
      category: input.category.trim(),
      body: input.body.trim(),
      ...(input.plan ? { plan: input.plan } : {}),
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

  recategorize(from: string, to: string): number {
    const source = from.trim();
    const target = to.trim();
    if (!source || !target || source === target || source.length > 100 || target.length > 100) throw new Error('INVALID_TEMPLATE_CATEGORY');
    const now = Date.now();
    this.#database.exec('BEGIN IMMEDIATE');
    try {
      const result = this.#database.prepare(`
        INSERT INTO prompt_template_versions (template_id, version, name, description, category, body, example_id, example_image, plan_json, created_at)
        SELECT v.template_id, v.version + 1, v.name, v.description, ?, v.body, v.example_id, v.example_image, v.plan_json, ?
        FROM prompt_templates t JOIN prompt_template_versions v ON v.template_id = t.id
        WHERE t.archived_at IS NULL AND v.category = ? AND v.version = (
          SELECT MAX(latest.version) FROM prompt_template_versions latest WHERE latest.template_id = t.id
        )
      `).run(target, now, source);
      this.#database.exec('COMMIT');
      return Number(result.changes);
    } catch (error) {
      this.#database.exec('ROLLBACK');
      throw error;
    }
  }

  #toTemplate(row: TemplateRow): PromptTemplate {
    return promptTemplateSchema.parse({
      id: row.id,
      name: row.name,
      description: row.description,
      category: row.category,
      body: row.body,
      ...(row.plan_json ? { plan: retouchPlanSchema.parse(JSON.parse(row.plan_json)) } : {}),
      exampleImage: row.example_image,
      version: row.version,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    });
  }
}
