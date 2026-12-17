import { access, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ExifTool, type WriteTags } from 'exiftool-vendored';
import type { CatalogService } from './catalog-service';

type Color = 'red' | 'yellow' | 'green' | 'blue' | 'purple' | null;
type MetadataAsset = { id: string; path: string; rating: number; labelColor: Color };
type XmpTags = { Rating?: number | string; Label?: string; errors?: unknown[] };
type Report = { processed: number; updated: number; skipped: number; failed: number };

const LABELS: Record<Exclude<Color, null>, string> = {
  red: 'Red', yellow: 'Yellow', green: 'Green', blue: 'Blue', purple: 'Purple'
};
const COLORS = new Map(Object.entries(LABELS).map(([color, label]) => [label.toLowerCase(), color as Exclude<Color, null>]));
const SIDECAR_RAW_EXTENSIONS = new Set(['.cr2', '.cr3', '.nef', '.nrw', '.arw', '.raf', '.rw2', '.orf', '.pef']);
const EMPTY_XMP = `<?xml version="1.0" encoding="UTF-8"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="PhotoAllIsAI"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"/></rdf:RDF></x:xmpmeta>\n`;

function sidecarPath(assetPath: string): string {
  return path.join(path.dirname(assetPath), `${path.basename(assetPath, path.extname(assetPath))}.xmp`);
}

function colorForLabel(label: string | undefined): Color | undefined {
  if (label === undefined) return undefined;
  return COLORS.get(label.trim().toLowerCase()) ?? (label.trim() ? undefined : null);
}

export class XmpMetadataService {
  readonly #catalog: CatalogService;
  readonly #exiftool = new ExifTool({ maxProcs: 2 });
  readonly #selfWrites = new Map<string, number>();
  #pending: Promise<void> = Promise.resolve();

  constructor(catalog: CatalogService) { this.#catalog = catalog; }

  async close(): Promise<void> { await this.#exiftool.end(); }

  isOwnWrite(filePath: string): boolean {
    const key = path.resolve(filePath);
    const until = this.#selfWrites.get(key) ?? 0;
    this.#selfWrites.delete(key);
    return until > Date.now();
  }

  async importChangedFile(filePath: string): Promise<number> {
    if (path.extname(filePath).toLowerCase() !== '.xmp' || this.isOwnWrite(filePath)) return 0;
    const ids = this.#catalog.findAssetsForXmpPath(filePath);
    if (!ids.length) return 0;
    const tags = await this.#readStable(filePath);
    if (!tags) return 0;
    const rating = this.#number(tags.Rating);
    const labelColor = colorForLabel(tags.Label);
    const input = {
      assetIds: ids,
      ...(rating === undefined ? {} : { rating }),
      ...(labelColor === undefined ? {} : { labelColor })
    };
    if (input.rating === undefined && input.labelColor === undefined) return 0;
    const current = this.#catalog.listXmpMetadataAssets(ids);
    const changedIds = current.filter((asset) => (input.rating !== undefined && asset.rating !== input.rating)
      || (input.labelColor !== undefined && asset.labelColor !== input.labelColor)).map((asset) => asset.id);
    if (!changedIds.length) return 0;
    return this.#catalog.updateMetadata({ ...input, assetIds: changedIds }).length;
  }

  sync(input: { direction: 'read' | 'write'; assetIds?: string[]; folderIds?: string[] }, onProgress?: (processed: number) => void): Promise<Report> {
    const previous = this.#pending;
    let release!: () => void;
    this.#pending = new Promise<void>((resolve) => { release = resolve; });
    return previous.then(async () => {
      try { return await this.#sync(input, onProgress); }
      finally { release(); }
    });
  }

  async #sync(input: { direction: 'read' | 'write'; assetIds?: string[]; folderIds?: string[] }, onProgress?: (processed: number) => void): Promise<Report> {
    const report: Report = { processed: 0, updated: 0, skipped: 0, failed: 0 };
    const visited = new Set<string>();
    const processBatch = async (assets: MetadataAsset[]) => {
      const updates: Array<{ id: string; rating?: number; labelColor?: Color }> = [];
      for (const asset of assets) {
        const xmp = sidecarPath(asset.path);
        if (input.direction === 'write' && !SIDECAR_RAW_EXTENSIONS.has(path.extname(asset.path).toLowerCase())) {
          report.processed += 1;
          report.skipped += 1;
          continue;
        }
        if (visited.has(xmp)) { report.skipped += 1; continue; }
        visited.add(xmp);
        report.processed += 1;
        try {
          if (input.direction === 'read') {
            const tags = await this.#readStable(xmp);
            if (!tags) { report.skipped += 1; continue; }
            const rating = this.#number(tags.Rating);
            const labelColor = colorForLabel(tags.Label);
            const metadata = { ...(rating === undefined ? {} : { rating }), ...(labelColor === undefined ? {} : { labelColor }) };
            if (metadata.rating === undefined && metadata.labelColor === undefined) report.skipped += 1;
            else for (const id of this.#catalog.findAssetsForXmpPath(xmp)) updates.push({ id, ...metadata });
          } else {
            await access(asset.path);
            await this.#writeSidecar(xmp, asset.rating, asset.labelColor);
            report.updated += 1;
          }
        } catch { report.failed += 1; }
      }
      for (let offset = 0; offset < updates.length; offset += 500) {
        const batch = updates.slice(offset, offset + 500);
        const current = new Map(this.#catalog.listXmpMetadataAssets(batch.map((item) => item.id)).map((asset) => [asset.id, asset]));
        for (const item of batch) {
          const existing = current.get(item.id);
          if (!existing || (item.rating === undefined || existing.rating === item.rating)
            && (item.labelColor === undefined || existing.labelColor === item.labelColor)) continue;
          const { id, ...metadata } = item;
          if (metadata.rating !== undefined || metadata.labelColor !== undefined) this.#catalog.updateMetadata({ assetIds: [id], ...metadata });
          report.updated += 1;
        }
      }
      onProgress?.(report.processed);
    };

    if (input.assetIds?.length) {
      const ids = [...new Set(input.assetIds)];
      for (let offset = 0; offset < ids.length; offset += 200) {
        await processBatch(this.#catalog.listXmpMetadataAssets(ids.slice(offset, offset + 200)));
      }
    } else if (input.folderIds) {
      for (const folderId of input.folderIds) {
        let cursorPath: string | null = null;
        do {
          const page = this.#catalog.listXmpMetadataPage({ folderId, cursorPath, limit: 200 });
          await processBatch(page.items);
          cursorPath = page.nextCursor;
        } while (cursorPath);
      }
    }
    return report;
  }

  async #readStable(filePath: string): Promise<XmpTags | null> {
    let previousSize = -1;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const metadata = await stat(filePath).catch(() => null);
      if (!metadata?.isFile()) return null;
      if (metadata.size === previousSize) {
        const tags = await this.#exiftool.read(filePath, { readArgs: ['-fast2'] }) as XmpTags;
        return tags.errors?.length ? null : tags;
      }
      previousSize = metadata.size;
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
    return null;
  }

  async #writeSidecar(filePath: string, rating: number, color: Color): Promise<void> {
    this.#selfWrites.set(path.resolve(filePath), Date.now() + 10_000);
    try {
      await access(filePath).catch(async () => writeFile(filePath, EMPTY_XMP, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      }));
      await this.#exiftool.write(filePath, {
        'XMP:Rating': rating,
        'XMP:Label': color ? LABELS[color] : null
      } as WriteTags, ['-overwrite_original']);
    } catch (error) {
      this.#selfWrites.delete(path.resolve(filePath));
      throw error;
    }
  }

  #number(value: number | string | undefined): number | undefined {
    if (value === undefined) return undefined;
    const rating = Number(value);
    return Number.isInteger(rating) && rating >= 0 && rating <= 5 ? rating : undefined;
  }
}
