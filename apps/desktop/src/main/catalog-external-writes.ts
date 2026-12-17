import { lstat } from 'node:fs/promises';
import path from 'node:path';

import { identifyMediaFormat } from './media-format-registry';

export function cameraCaptureKey(file: string): string | null {
  const format = identifyMediaFormat(file)?.id;
  if (format !== 'raw' && format !== 'jpeg' && format !== 'heif' && format !== 'tiff') return null;
  return path.join(path.dirname(file), path.basename(file, path.extname(file)).toLowerCase());
}

type IncomingCapture = {
  root: string;
  files: Map<string, string | undefined>;
  due: number;
  revision: number;
  rawWaitUntil: number;
  release: () => void;
};

export class CatalogExternalWrites {
  readonly #pending = new Map<string, IncomingCapture>();
  #timer: NodeJS.Timeout | undefined;
  #timerDue = Infinity;
  #settling = false;
  readonly #quietMs: number;
  readonly #sampleMs: number;
  readonly #rawGraceMs: number;
  readonly #findIndexedPreviews: (file: string) => string[];

  constructor(
    private readonly lock: (file: string) => (() => void) | undefined,
    private readonly reconcile: (root: string, files: string[]) => Promise<void>,
    options: { quietMs?: number; sampleMs?: number; rawGraceMs?: number; findIndexedPreviews?: (file: string) => string[] } = {}
  ) {
    this.#quietMs = options.quietMs ?? 4_000;
    this.#sampleMs = options.sampleMs ?? 1_000;
    this.#rawGraceMs = options.rawGraceMs ?? 30_000;
    this.#findIndexedPreviews = options.findIndexedPreviews ?? (() => []);
  }

  observe(root: string, relative: string): void {
    const file = path.join(root, relative);
    const key = cameraCaptureKey(file);
    if (!key) return;
    let capture = this.#pending.get(key);
    if (!capture) {
      const release = this.lock(file);
      if (!release) return;
      capture = { root, files: new Map(), due: 0, revision: 0, rawWaitUntil: 0, release };
      this.#pending.set(key, capture);
    }
    capture.files.set(relative, undefined);
    capture.revision += 1;
    const now = Date.now();
    if (identifyMediaFormat(relative)?.id === 'raw') capture.rawWaitUntil = now + this.#rawGraceMs;
    capture.due = now + this.#quietMs;
    this.#schedule(capture.due);
  }

  forgetRoot(root: string): void {
    for (const [key, capture] of this.#pending) {
      if (capture.root !== root) continue;
      this.#pending.delete(key);
      capture.release();
    }
    if (!this.#pending.size) this.stop();
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#timerDue = Infinity;
    for (const capture of this.#pending.values()) capture.release();
    this.#pending.clear();
  }

  #schedule(earlierDue?: number): void {
    if (this.#settling || !this.#pending.size) return;
    if (this.#timer && (earlierDue ?? Infinity) >= this.#timerDue) return;
    clearTimeout(this.#timer);
    let due = earlierDue ?? Infinity;
    if (earlierDue === undefined) {
      for (const capture of this.#pending.values()) due = Math.min(due, capture.due);
    }
    this.#timerDue = due;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#timerDue = Infinity;
      void this.#settle();
    }, Math.max(0, due - Date.now()));
    this.#timer.unref();
  }

  async #settle(): Promise<void> {
    this.#settling = true;
    try {
      const now = Date.now();
      const due = [...this.#pending].filter(([, capture]) => capture.due <= now);
      const settleCapture = async ([key, capture]: [string, IncomingCapture]) => {
        if (this.#pending.get(key) !== capture || capture.due > now) return;
        const revision = capture.revision;
        const current = () => this.#pending.get(key) === capture && capture.revision === revision;
        const rawFile = [...capture.files.keys()].find((file) => identifyMediaFormat(file)?.id === 'raw');
        if (rawFile && ![...capture.files].some(([file, sample]) => identifyMediaFormat(file)?.id !== 'raw' && sample !== 'missing')) {
          for (const preview of this.#findIndexedPreviews(path.join(capture.root, rawFile))) {
            const relative = path.relative(capture.root, preview);
            if (!capture.files.has(relative)) capture.files.set(relative, undefined);
          }
        }
        const samples = await Promise.all([...capture.files].map(async ([file, last]) => {
          const info = await lstat(path.join(capture.root, file)).catch(() => null);
          const signature = info?.isFile() ? `${info.size}:${info.mtimeMs}:${info.ctimeMs}` : 'missing';
          return { file, last, signature, raw: identifyMediaFormat(file)?.id === 'raw' };
        }));
        if (!current()) return;
        for (const { file, signature } of samples) capture.files.set(file, signature);
        const observedAt = Date.now();
        if (samples.some(({ last, signature }) => last !== signature)) {
          if (samples.some(({ last, signature, raw }) => raw && last !== undefined && last !== signature && signature !== 'missing')) {
            capture.rawWaitUntil = observedAt + this.#rawGraceMs;
          }
          capture.due = observedAt + this.#sampleMs;
          return;
        }
        const hasRaw = samples.some(({ raw, signature }) => raw && signature !== 'missing');
        const hasPreview = samples.some(({ raw, signature }) => !raw && signature !== 'missing');
        if (hasRaw && !hasPreview && observedAt < capture.rawWaitUntil) {
          // Filesystem notifications do not tell us whether Finder has queued another file.
          capture.due = capture.rawWaitUntil;
          return;
        }
        try {
          await this.reconcile(capture.root, samples.map(({ file }) => file));
        } catch {
          if (current()) capture.due = Date.now() + this.#quietMs;
          return;
        }
        if (!current()) return;
        this.#pending.delete(key);
        capture.release();
      };
      for (let offset = 0; offset < due.length; offset += 24) {
        await Promise.all(due.slice(offset, offset + 24).map(settleCapture));
      }
    } finally {
      this.#settling = false;
      this.#schedule();
    }
  }
}
