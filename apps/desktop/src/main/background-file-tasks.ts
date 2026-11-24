import { randomUUID } from 'node:crypto';

export type BackgroundFileTask = {
  id: string;
  label: string;
  status: 'running' | 'paused' | 'completed' | 'failed';
  processed: number;
  total: number | null;
  startedAt: number;
  updatedAt: number;
  error: string | null;
};

export class BackgroundFileTasks {
  readonly #items: BackgroundFileTask[] = [];

  start(label: string, total: number | null = null): string {
    const id = randomUUID();
    const now = Date.now();
    this.#items.unshift({ id, label, status: 'running', processed: 0, total, startedAt: now, updatedAt: now, error: null });
    this.#trim();
    return id;
  }

  update(id: string, processed: number, total: number | null = null): void {
    const task = this.#items.find((item) => item.id === id);
    if (!task || task.status !== 'running') return;
    task.processed = processed;
    task.total = total;
    task.updatedAt = Date.now();
  }

  pause(id: string): void {
    const task = this.#items.find((item) => item.id === id);
    if (!task || task.status !== 'running') return;
    task.status = 'paused';
    task.updatedAt = Date.now();
  }

  resume(id: string): void {
    const task = this.#items.find((item) => item.id === id);
    if (!task || task.status !== 'paused') return;
    task.status = 'running';
    task.updatedAt = Date.now();
  }

  finish(id: string, error?: unknown): void {
    const task = this.#items.find((item) => item.id === id);
    if (!task || task.status !== 'running') return;
    task.status = error === undefined ? 'completed' : 'failed';
    task.error = error === undefined ? null : error instanceof Error ? error.message : String(error);
    task.updatedAt = Date.now();
    this.#trim();
  }

  discard(id: string): void {
    const index = this.#items.findIndex((item) => item.id === id);
    if (index >= 0) this.#items.splice(index, 1);
  }

  countClearableHistory(view: 'all' | 'running' | 'failed' | 'history'): number {
    return this.#items.filter((task) => view !== 'running' && (view === 'failed' ? task.status === 'failed' : task.status === 'completed' || task.status === 'failed')).length;
  }

  clearHistory(view: 'all' | 'running' | 'failed' | 'history'): number {
    const before = this.#items.length;
    for (let index = this.#items.length - 1; index >= 0; index -= 1) {
      const status = this.#items[index]!.status;
      if (view !== 'running' && (view === 'failed' ? status === 'failed' : status === 'completed' || status === 'failed')) this.#items.splice(index, 1);
    }
    return before - this.#items.length;
  }

  list(): BackgroundFileTask[] {
    return this.#items.map((item) => ({ ...item }));
  }

  #trim(): void {
    for (let index = this.#items.length - 1; index >= 0 && this.#items.length > 30; index -= 1) {
      if (this.#items[index]!.status !== 'running') this.#items.splice(index, 1);
    }
  }
}
