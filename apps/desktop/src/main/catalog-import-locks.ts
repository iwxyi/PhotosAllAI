import { dirname, isAbsolute, relative, sep } from 'node:path';
import { cameraCaptureKey } from './catalog-external-writes';

export const CATALOG_IMPORT_LOCKED = '正在导入此位置的照片，请等导入完成后再编辑。';
const CATALOG_EDIT_BUSY = '此位置有照片编辑尚未完成，请稍后再导入。';

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep));
}

function overlaps(paths: readonly string[], other: readonly string[]): boolean {
  return paths.some((path) => other.some((candidate) => contains(path, candidate) || contains(candidate, path)));
}

export class CatalogImportLocks {
  readonly #scans = new Set<readonly string[]>();
  readonly #incoming = new Set<string>();
  readonly #incomingAncestorCounts = new Map<string, number>();
  readonly #edits = new Set<readonly string[]>();
  readonly #recentEdits = new Map<string, number>();

  constructor(private readonly changed: () => void) {}

  get active(): boolean { return this.#scans.size > 0 || this.#incoming.size > 0; }

  blocks(paths: readonly string[]): boolean {
    if ([...this.#scans].some((scan) => overlaps(paths, scan))) return true;
    return paths.some((path) => {
      const key = cameraCaptureKey(path);
      return (key !== null && this.#incoming.has(key)) || this.#incomingAncestorCounts.has(path);
    });
  }

  assertEditable(paths: readonly string[]): void {
    if (this.blocks(paths)) throw new Error(CATALOG_IMPORT_LOCKED);
  }

  beginScan(paths: readonly string[]): () => void {
    if ([...this.#edits].some((edit) => overlaps(paths, edit))) throw new Error(CATALOG_EDIT_BUSY);
    const lease = [...paths];
    this.#scans.add(lease);
    this.changed();
    return () => { if (this.#scans.delete(lease)) this.changed(); };
  }

  beginIncomingWrite(file: string, isCurrent?: () => boolean): (() => void) | undefined {
    const key = cameraCaptureKey(file);
    if (!key || this.#incoming.has(key) || [...this.#edits].some((edit) => overlaps(edit, [file]))) return undefined;
    const recent = this.#recentEdits.get(file);
    if (recent !== undefined && recent > Date.now() && isCurrent?.()) return undefined;
    this.#incoming.add(key);
    const ancestors: string[] = [];
    for (let directory = dirname(file); ; directory = dirname(directory)) {
      ancestors.push(directory);
      this.#incomingAncestorCounts.set(directory, (this.#incomingAncestorCounts.get(directory) ?? 0) + 1);
      if (dirname(directory) === directory) break;
    }
    this.changed();
    return () => {
      if (!this.#incoming.delete(key)) return;
      for (const directory of ancestors) {
        const count = this.#incomingAncestorCounts.get(directory) ?? 0;
        if (count > 1) this.#incomingAncestorCounts.set(directory, count - 1);
        else this.#incomingAncestorCounts.delete(directory);
      }
      this.changed();
    };
  }

  beginEdit(paths: readonly string[]): () => void {
    this.assertEditable(paths);
    const lease = [...paths];
    this.#edits.add(lease);
    return () => {
      if (!this.#edits.delete(lease)) return;
      // macOS can deliver the watcher events after the app commits the edit.
      const now = Date.now();
      for (const path of lease) {
        this.#recentEdits.delete(path);
        this.#recentEdits.set(path, now + 2_000);
      }
      for (const [path, expires] of this.#recentEdits) {
        if (expires > now && this.#recentEdits.size <= 25_000) break;
        this.#recentEdits.delete(path);
      }
    };
  }
}
