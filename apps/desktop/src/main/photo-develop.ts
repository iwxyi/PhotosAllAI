import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { constants, existsSync, mkdtempSync, statSync } from 'node:fs';
import { copyFile, link, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createHash, randomUUID } from 'node:crypto';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { artworkLayersSchema, photoDevelopAdjustmentsSchema, photoDevelopDiagnosticSchema, photoDevelopRequestSchema, photoDevelopSemanticRegions, type MaskedDevelopSnapshot, type PhotoDevelopAdjustments, type PhotoDevelopDiagnostic, type PhotoDevelopRequest, type PhotoDevelopSource } from '@photoallisai/contracts';
import { z } from 'zod';
import type { CatalogService } from './catalog-service';
import type { ImageFileService } from './image-file-service';
import { PreviewWorkQueue, type PreviewPriority } from './preview-work-queue';
import { identifyMediaFormat } from './media-format-registry';
import { DEFAULT_COLOR, DEFAULT_DETAIL, DEFAULT_PHOTO_DEVELOP, effectivePhotoDevelop, isPhotoDevelopEdited } from '../shared/photo-develop-settings';
import { renderPhotoArtwork } from './artwork-render';
import { compileCurveLuts } from '../shared/photo-develop-curve';

const workerResult = z.object({
  width: z.number().int().positive(), height: z.number().int().positive(), optics: z.boolean(),
  frame: z.object({ sourceWidth: z.number().positive(), sourceHeight: z.number().positive(),
    matrix: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]) }).optional(),
  hasMask: z.boolean().optional(), maskWarning: z.string().optional(), maskRegions: z.array(z.enum(photoDevelopSemanticRegions)).optional()
});
type RenderResult = z.infer<typeof workerResult>;
type RawMetadata = Awaited<ReturnType<ImageFileService['developMetadata']>>;

type Target = PhotoDevelopSource & { path: string; catalogId?: string };
const assetIdSchema = z.string().min(1).max(256);
const assetIdsSchema = z.array(assetIdSchema).min(1);
const selectionSchema = z.object({ assetIds: assetIdsSchema });
const saveSchema = photoDevelopRequestSchema.extend({
  targetIds: assetIdsSchema.optional(), changed: z.array(photoDevelopAdjustmentsSchema.keyof()).optional()
});
const previewSchema = photoDevelopRequestSchema.extend({
  diagnostic: photoDevelopDiagnosticSchema.optional(), overlayMaskId: z.uuid().optional(),
  detectRegions: z.boolean().optional(), editCrop: z.boolean().optional(), draft: z.boolean().optional()
});
const compositeSchema = photoDevelopRequestSchema.extend({ maskId: z.uuid(), protectMask: z.boolean() });
const backgroundSchema = photoDevelopRequestSchema.extend({
  maskId: z.uuid(), providerProfileId: z.uuid(), prompt: z.string().trim().min(1).max(20_000), protectMask: z.boolean()
});

type BackgroundSubmission = { assetId: string; providerProfileId: string; prompt: string; snapshot: MaskedDevelopSnapshot };
export type PreparedPhotoDevelopBackground = {
  input: Buffer; nativeMask: Buffer; guide: Buffer; width: number; height: number;
  finish(candidate: Buffer): Promise<Buffer>;
  dispose(): void;
};

function newDevelopWorker(owner = -1, sources: Target[] = []) {
  const binary = process.platform === 'win32' ? join('Scripts', 'python.exe') : join('bin', 'python');
  const interpreter = process.env.PHOTOALLISAI_RAW_PYTHON
    ?? [join(app.getPath('userData'), 'raw-develop', binary), resolve(__dirname, '../../../../.cache/raw-develop', binary)].find(existsSync);
  if (!interpreter) throw new Error('修图引擎尚未安装。请先配置 RAW 显影环境。');
  const script = app.isPackaged ? join(process.resourcesPath, 'raw-develop', 'render.py') : resolve(__dirname, '../../raw-develop/render.py');
  return new DevelopSession(owner, sources, interpreter, script);
}

export async function preparePhotoDevelopBackground(
  catalog: CatalogService, imageFiles: ImageFileService, assetId: string,
  snapshot: MaskedDevelopSnapshot, signal?: AbortSignal
): Promise<PreparedPhotoDevelopBackground> {
  signal?.throwIfAborted();
  if (!catalog.listRawPairIds([assetId]).includes(snapshot.sourceAssetId)) throw new Error('GENERATION_MASK_SOURCE_CHANGED');
  const source = catalog.resolveAssetFile(snapshot.sourceAssetId);
  if (!source) throw new Error('GENERATION_MASK_SOURCE_CHANGED');
  const checkVersion = async () => {
    const version = await stat(source.path).catch(() => null);
    if (!version?.isFile() || version.size !== snapshot.sizeBytes || version.mtimeMs !== snapshot.modifiedAt ||
        version.ctimeMs !== snapshot.changeTime) throw new Error('GENERATION_MASK_SOURCE_CHANGED');
    return version;
  };
  const version = await checkVersion();
  const worker = newDevelopWorker();
  const dispose = () => {
    signal?.removeEventListener('abort', dispose);
    worker.dispose();
  };
  signal?.addEventListener('abort', dispose, { once: true });
  const input = join(worker.directory, 'input.jpg');
  const guide = join(worker.directory, 'guide.png');
  const nativeMask = join(worker.directory, 'edit-mask.png');
  const exportPath = join(worker.directory, 'developed.png');
  const overlayPath = join(worker.directory, 'protection.png');
  try {
    signal?.throwIfAborted();
    const raw = identifyMediaFormat(source.path)?.id === 'raw';
    const info = raw ? await worker.metadata(source.path, version, imageFiles) : null;
    const files = { input, guide, nativeMask };
    const dimensions = await worker.enqueue(() => worker.render({
      path: source.path, raw, info, modifiedAt: version.mtimeMs, sizeBytes: version.size,
      adjustments: snapshot.adjustments, overlayMaskId: snapshot.maskId, overlayPath, exportPath, generationInputs: files, protectMask: snapshot.protectMask
    }));
    await checkVersion();
    signal?.throwIfAborted();
    const [inputBytes, maskBytes, guideBytes] = await Promise.all([readFile(input), readFile(nativeMask), readFile(guide)]);
    return {
      width: dimensions.width, height: dimensions.height, input: inputBytes, guide: guideBytes, nativeMask: maskBytes, dispose,
      finish: (candidate) => worker.enqueue(async () => {
        signal?.throwIfAborted();
        const candidatePath = join(worker.directory, 'candidate');
        const resultPath = join(worker.directory, 'composited.png');
        await writeFile(candidatePath, candidate);
        await worker.render({ path: exportPath, raw: false, info: null, sizeBytes: 0, modifiedAt: 0,
          adjustments: DEFAULT_PHOTO_DEVELOP, exportPath: resultPath, overlayPath, candidatePath, composeSnapshot: true, protectMask: snapshot.protectMask });
        signal?.throwIfAborted();
        return readFile(resultPath);
      })
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

function preserveArtwork(edit: PhotoDevelopAdjustments, previous: PhotoDevelopAdjustments | null): PhotoDevelopAdjustments {
  const { artwork: _artwork, ...adjustments } = edit;
  return previous?.artwork?.length ? { ...adjustments, artwork: previous.artwork } : adjustments;
}

function mergeAdjustments(base: PhotoDevelopAdjustments, before: PhotoDevelopAdjustments, after: PhotoDevelopAdjustments,
                          changed: ReadonlyArray<keyof PhotoDevelopAdjustments>): PhotoDevelopAdjustments {
  const result = { ...base, ...Object.fromEntries(changed.map((key) => [key, after[key]])) };
  const mergeEntries = <T extends object>(current: T, from: T, to: T): T => {
    const edits = { ...current };
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)] as Array<keyof T>)) {
      if (JSON.stringify(from[key]) === JSON.stringify(to[key])) continue;
      if (to[key] === undefined) delete edits[key];
      else edits[key] = to[key];
    }
    return edits;
  };
  if (changed.includes('curves')) result.curves = mergeEntries(base.curves, before.curves, after.curves);
  if (changed.includes('detail') && after.detail) result.detail = mergeEntries(base.detail ?? DEFAULT_DETAIL, before.detail ?? DEFAULT_DETAIL, after.detail);
  if (changed.includes('color') && after.color) result.color = mergeEntries(base.color ?? DEFAULT_COLOR, before.color ?? DEFAULT_COLOR, after.color);
  if (changed.includes('bypassed')) result.bypassed = mergeEntries(base.bypassed, before.bypassed, after.bypassed);
  if (changed.includes('hsl')) {
    result.hsl = mergeEntries(base.hsl, before.hsl, after.hsl);
    const neutral = { hue: 0, saturation: 0, lightness: 0 };
    const colors = new Set([...Object.keys(before.hsl), ...Object.keys(after.hsl)] as Array<keyof typeof after.hsl>);
    for (const color of colors) {
      const next = after.hsl[color];
      if (!next || JSON.stringify(before.hsl[color]) === JSON.stringify(next)) continue;
      result.hsl[color] = mergeEntries(base.hsl[color] ?? neutral, before.hsl[color] ?? neutral, next);
    }
  }
  return result;
}

export function registerPhotoDevelop(catalog: CatalogService, imageFiles: ImageFileService,
                                     enqueueBackground: (input: BackgroundSubmission) => Promise<string>) {
  const sessions = new Map<string, DevelopSession>();
  const previewWorkers = new Map<number, { draft?: DevelopSession; full?: DevelopSession }>();
  const idlePreviewWorkers = new Map<number, ReturnType<typeof setTimeout>>();
  const watched = new WeakSet<Electron.WebContents>();
  const exporting = new Set<number>();
  const writing = new Map<number, Promise<unknown>>();
  type SaveBatch = {
    source: Target; requests: Array<z.infer<typeof saveSchema>>; timer: ReturnType<typeof setTimeout>;
    completions: Array<{ resolve: () => void; reject: (error: unknown) => void }>;
  };
  const pendingSaves = new Map<number, SaveBatch>();
  const temporaryPairs = new Map<string, { version: string; pairs: Promise<Map<string, string>> }>();
  const visibleTemporarySources = new Map<string, string>();
  let copied: PhotoDevelopAdjustments | undefined;

  const publishedRoot = join(app.getPath('userData'), 'cache', 'developed-v1');
  const publishedQueues = { preview: new PreviewWorkQueue(1, 128, 256), full: new PreviewWorkQueue(1, 1_000, 256) };
  const publishedWorkers: Partial<Record<'preview' | 'full', DevelopSession>> = {};
  const publishing = new Map<string, Promise<string>>();
  const urgentPublications = new Set<string>();
  const scheduled = new Map<string, ReturnType<typeof setTimeout>>();
  const backgroundPublications = new Map<string, PhotoDevelopAdjustments>();
  const ready = new Map<string, { source: string; file: string; changeTime: number }>();
  let publishClosed = false;
  let activePublications = 0;
  const publicationIdleMs = 850;
  let lastAdjustmentAt = Number.NEGATIVE_INFINITY;
  const visualChanges = new Map<string, Target>();
  let visualUpdateTimer: ReturnType<typeof setTimeout> | undefined;

  let idlePublicationTimer: ReturnType<typeof setTimeout> | undefined;

  // Exported derivatives are recoverable from the stored recipe. Leave recent derivatives
  // in place so the OS can still finish copying a file from a native drag.
  const prunePublished = async () => {
    const entries = await readdir(publishedRoot, { withFileTypes: true }).catch(() => []);
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1_000;
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/u.test(entry.name)) continue;
      const directory = join(publishedRoot, entry.name);
      const time = await stat(directory).catch(() => null);
      if (time && time.mtimeMs < cutoff) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  };
  void prunePublished().catch(console.error);

  const getEdits = (target: Pick<Target, 'catalogId' | 'path'>) =>
    (target.catalogId ? catalog.getPhotoDevelopEdits(target.catalogId) : null) ?? catalog.getTemporaryPhotoDevelopEdits(target.path);

  function writeInOrder<T>(owner: number, work: () => Promise<T>): Promise<T> {
    const operation = (writing.get(owner) ?? Promise.resolve()).catch(() => undefined).then(work);
    writing.set(owner, operation);
    const done = () => { if (writing.get(owner) === operation) writing.delete(owner); };
    void operation.then(done, done);
    return operation;
  }

  function buildTarget(id: string, file: string, catalogId?: string): Target | null {
    const format = identifyMediaFormat(file);
    if (format?.kind !== 'image') return null;
    const target = { id, path: file, fileName: basename(file), format: format.id.toUpperCase(), raw: format.id === 'raw', ...(catalogId ? { catalogId } : {}) };
    return { ...target, adjustments: getEdits(target) };
  }

  async function findTemporaryRaw(file: string): Promise<string | undefined> {
    const directory = dirname(file);
    const version = await stat(directory).then((info) => `${info.mtimeMs}/${info.ctimeMs}`, () => undefined);
    if (!version) return undefined;
    let cached = temporaryPairs.get(directory);
    if (cached?.version !== version) {
      const pairs = readdir(directory, { withFileTypes: true }).then((entries) => {
        const stems = new Map<string, { raw: string[]; previews: number }>();
        for (const entry of entries) {
          if (!entry.isFile()) continue;
          const raw = identifyMediaFormat(entry.name)?.id === 'raw';
          if (!raw && !/\.(jpe?g|heic|heif|tiff?)$/iu.test(entry.name)) continue;
          const stem = basename(entry.name, extname(entry.name)).toLowerCase();
          const group = stems.get(stem) ?? { raw: [], previews: 0 };
          if (raw) group.raw.push(entry.name);
          else group.previews++;
          stems.set(stem, group);
        }
        const result = new Map<string, string>();
        for (const [stem, group] of stems) {
          if (group.raw.length === 1 && group.previews === 1) result.set(stem, join(directory, group.raw[0]!));
        }
        return result;
      }, () => new Map<string, string>());
      cached = { version, pairs };
      temporaryPairs.delete(directory);
      temporaryPairs.set(directory, cached);
      if (temporaryPairs.size > 4) temporaryPairs.delete(temporaryPairs.keys().next().value!);
    }
    return (await cached.pairs).get(basename(file, extname(file)).toLowerCase());
  }

  async function resolveTarget(assetId: string, preferredRawId?: string, exactSource = false): Promise<Target | null> {
    const temporary = imageFiles.resolveTemporary(assetId);
    if (temporary) {
      const canonical = await realpath(temporary).catch(() => null);
      if (!canonical || !(await stat(canonical).catch(() => null))?.isFile()) return null;
      const catalogId = catalog.findActiveAssetIdByPath(canonical);
      if (exactSource) return buildTarget(assetId, canonical, catalogId ?? undefined);
      if (catalogId) {
        const target = await resolveTarget(catalogId);
        if (target?.raw) return { ...target, id: assetId };
      }
      if (/\.jpe?g$/iu.test(canonical)) {
        const raw = await findTemporaryRaw(canonical);
        if (raw) return buildTarget(assetId, raw, catalog.findActiveAssetIdByPath(raw) ?? undefined);
      }
      return buildTarget(assetId, canonical, catalogId ?? undefined);
    }
    const source = catalog.resolveAssetFile(assetId);
    if (!source) return null;
    if (exactSource) return existsSync(source.path) ? buildTarget(assetId, source.path, assetId) : null;
    // A verified, available RAW companion is the edit source for the whole exposure.
    const rawId = preferredRawId ?? catalog.listRawSourceIds([assetId])[0] ?? assetId;
    const raw = rawId === assetId ? source : catalog.resolveAssetFile(rawId);
    if (raw && existsSync(raw.path)) return buildTarget(rawId, raw.path, rawId);
    return rawId !== assetId && existsSync(source.path) ? buildTarget(assetId, source.path, assetId) : null;
  }

  async function resolveSelection(ids: readonly string[]) {
    const selected = new Map<string, Target>();
    const unique = [...new Set(ids)];
    for (let i = 0; i < unique.length; i += 32) {
      const batch = unique.slice(i, i + 32);
      const rawIds = catalog.listRawSourceIds(batch);
      const targets = await Promise.all(batch.map((id, index) => resolveTarget(id, rawIds[index])));
      for (const target of targets) if (target && !selected.has(target.path)) selected.set(target.path, target);
    }
    return selected;
  }

  function publicationFile(target: Target, size: 'preview' | 'full', version: { size: number; mtimeMs: number; ctimeMs: number }) {
    const revision = createHash('sha256')
      .update(JSON.stringify([target.path, version.size, version.mtimeMs, version.ctimeMs, target.adjustments])).digest('hex');
    const directory = join(publishedRoot, revision);
    const name = basename(target.fileName, extname(target.fileName)).slice(0, 64);
    const file = join(directory, size === 'preview' ? 'preview.jpg' : `${name}-developed.jpg`);
    return { file, directory, key: `${revision}/${size}` };
  }

  async function publish(target: Target, size: 'preview' | 'full', priority: PreviewPriority): Promise<string> {
    if (!target.adjustments || publishClosed) throw new Error('修后图片暂不可用。');
    const version = await stat(target.path);
    const adjustments = target.adjustments;
    const { file, directory, key } = publicationFile(target, size, version);
    if (existsSync(file)) return file;
    const queue = publishedQueues[size];
    const pending = publishing.get(key);
    if (pending) {
      if (priority === 'visible') {
        urgentPublications.add(key);
        queue.promote(key);
      }
      return pending;
    }
    const operation = queue.enqueue(async () => {
      if (publishClosed || JSON.stringify(getEdits(target)) !== JSON.stringify(adjustments)) throw new Error('修后图片已更新。');
      if (size === 'full' && priority === 'background' && !urgentPublications.has(key) && Date.now() - lastAdjustmentAt < publicationIdleMs) {
        throw new Error('DEVELOP_PUBLICATION_WAITING_FOR_IDLE');
      }
      clearTimeout(idlePublicationTimer);
      activePublications++;
      try {
        const worker = publishedWorkers[size] ??= newDevelopWorker();
        const info = target.raw ? await worker.metadata(target.path, version, imageFiles) : null;
        const output = join(worker.directory, `publication-${size}.jpg`);
        await worker.render({ path: target.path, raw: target.raw, sizeBytes: version.size, modifiedAt: version.mtimeMs, changeTime: version.ctimeMs,
          info, adjustments, ...(size === 'full' ? { exportPath: output } : { previewPath: output }) });
        const checked = await stat(target.path);
        if (version.size !== checked.size || version.ctimeMs !== checked.ctimeMs || version.mtimeMs !== checked.mtimeMs) throw new Error('照片源文件已更新。');
        if (adjustments.artwork?.length) await writeFile(output, await renderPhotoArtwork(output, adjustments.artwork));
        await mkdir(directory, { recursive: true });
        await publishDevelopedImage(output, file).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST' || !existsSync(file)) throw error;
        });
        return file;
      } finally {
        if (--activePublications === 0 && !publishClosed) idlePublicationTimer = setTimeout(() => {
          for (const worker of Object.values(publishedWorkers)) worker.dispose();
          delete publishedWorkers.preview;
          delete publishedWorkers.full;
        }, 30_000);
      }
    }, priority, key);
    publishing.set(key, operation);
    try { return await operation; }
    finally { publishing.delete(key); urgentPublications.delete(key); }
  }

  function flushAllSaves(): Promise<unknown[]> {
    return Promise.all([...new Set([...pendingSaves.keys(), ...writing.keys()])].map(flushSaves));
  }

  async function getPublished(assetId: string, size: 'preview' | 'full', priority: PreviewPriority = 'visible', exactSource = false): Promise<string | null> {
    if (size === 'full') await flushAllSaves();
    const target = await resolveTarget(assetId, undefined, exactSource);
    if (!target || !isPhotoDevelopEdited(target.adjustments)) return null;
    const version = await stat(target.path);
    const fullFile = publicationFile(target, 'full', version).file;
    if (existsSync(fullFile)) {
      if (!exactSource) rememberPublished(assetId, target, fullFile, version.ctimeMs);
    } else if (!exactSource && size === 'preview' && !scheduled.has(target.path) && !backgroundPublications.has(target.path)) schedulePublication(target);
    const file = await publish(target, size, priority);
    if (!exactSource && size === 'full' && JSON.stringify(target.adjustments) === JSON.stringify(getEdits(target))) {
      rememberPublished(assetId, target, file, version.ctimeMs);
    }
    return file;
  }

  function rememberPublished(assetId: string, target: Target, file: string, changeTime: number): void {
    ready.delete(assetId);
    ready.set(assetId, { source: target.path, file, changeTime });
    if (ready.size > 2_048) ready.delete(ready.keys().next().value!);
  }

  function schedulePublication(target: Target): void {
    for (const [id, item] of ready) if (item.source === target.path) ready.delete(id);
    clearTimeout(scheduled.get(target.path));
    scheduled.delete(target.path);
    if (!isPhotoDevelopEdited(target.adjustments) || publishClosed) return;
    const timer = setTimeout(() => {
      scheduled.delete(target.path);
      const adjustments = target.adjustments!;
      backgroundPublications.set(target.path, adjustments);
      void stat(target.path).then(async (version) => {
        const file = await publish(target, 'full', 'background');
        if (JSON.stringify(adjustments) !== JSON.stringify(getEdits(target))) return;
        const ids = new Set([target.id, ...catalog.listRawPairIds(target.catalogId ? [target.catalogId] : [])]);
        for (const [id, source] of visibleTemporarySources) if (source === target.path) ids.add(id);
        for (const id of ids) rememberPublished(id, target, file, version.ctimeMs);
      }).catch((error: unknown) => {
        if (error instanceof Error && error.message === 'DEVELOP_PUBLICATION_WAITING_FOR_IDLE'
          && !scheduled.has(target.path) && JSON.stringify(adjustments) === JSON.stringify(getEdits(target))) schedulePublication(target);
      }).finally(() => {
        if (backgroundPublications.get(target.path) === adjustments) backgroundPublications.delete(target.path);
      });
    }, publicationIdleMs);
    timer.unref();
    scheduled.set(target.path, timer);
  }

  function storeEdits(target: Target, adjustments: PhotoDevelopAdjustments): void {
    if (target.catalogId) catalog.savePhotoDevelopEdits(target.catalogId, adjustments);
    else catalog.saveTemporaryPhotoDevelopEdits(target.path, adjustments);
  }

  function notify(targets: Target[], refresh: boolean): void {
    if (!targets.length) return;
    const ids = new Set(targets.map((target) => target.id));
    for (const id of catalog.listRawPairIds(targets.flatMap((target) => target.catalogId ? [target.catalogId] : []))) ids.add(id);
    const paths = new Set(targets.map((target) => target.path));
    for (const [id, file] of visibleTemporarySources) {
      if (paths.has(file) && imageFiles.resolveTemporary(id)) ids.add(id);
    }
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('photo-develop.changed.v1', [...ids], refresh);
  }

  function queuePreviewNotifications(changes: { target: Target; before: PhotoDevelopAdjustments; after: PhotoDevelopAdjustments }[]): void {
    if (!changes.length) return;
    const transitions: Target[] = [];
    for (const { target, before, after } of changes) {
      if (isPhotoDevelopEdited(before) !== isPhotoDevelopEdited(after)) {
        visualChanges.delete(target.path);
        transitions.push(target);
      } else visualChanges.set(target.path, target);
    }
    notify(transitions, false);
    clearTimeout(visualUpdateTimer);
    if (visualChanges.size) {
      visualUpdateTimer = setTimeout(() => {
        const changed = [...visualChanges.values()];
        visualChanges.clear();
        notify(changed, false);
      }, 250);
    }
  }

  function flushSaves(owner: number): Promise<unknown> {
    const batch = pendingSaves.get(owner);
    if (!batch) return writing.get(owner) ?? Promise.resolve();
    pendingSaves.delete(owner);
    clearTimeout(batch.timer);
    const { source, requests } = batch;
    const operation = writeInOrder(owner, async () => {
      const first = requests[0]!;
      const last = requests.at(-1)!;
      const selected = first.targetIds?.length && requests.some((request) => request.changed?.some((key) => key !== 'masks'))
        ? await resolveSelection(first.targetIds) : new Map<string, Target>();
      selected.delete(source.path);
      const before = getEdits(source) ?? DEFAULT_PHOTO_DEVELOP;
      const changes = [{ target: source, before, after: preserveArtwork(last.adjustments, before) }];
      for (const target of selected.values()) {
        const previous = target.adjustments ?? DEFAULT_PHOTO_DEVELOP;
        let current = previous;
        let sourceBefore = before;
        for (const { adjustments, changed } of requests) {
          const batchKeys = changed?.filter((key) => key !== 'masks');
          if (batchKeys?.length) current = mergeAdjustments(current, sourceBefore, adjustments, batchKeys);
          sourceBefore = adjustments;
        }
        changes.push({ target, before: previous, after: current });
      }
      catalog.writeDevelopEdits(() => {
        for (const change of changes) storeEdits(change.target, change.after);
      });
      const changed = changes.filter(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after));
      for (const { target, after } of changed) schedulePublication({ ...target, adjustments: after });
      queuePreviewNotifications(changed);
    });
    void operation.then(
      () => { for (const item of batch.completions) item.resolve(); },
      (error: unknown) => { for (const item of batch.completions) item.reject(error); }
    );
    return operation;
  }

  function disposePreviewWorkers(owner: number): void {
    const pair = previewWorkers.get(owner);
    pair?.draft?.dispose();
    pair?.full?.dispose();
    previewWorkers.delete(owner);
  }

  function previewWorker(owner: number, draft: boolean): DevelopSession {
    const pair = previewWorkers.get(owner) ?? {};
    previewWorkers.set(owner, pair);
    const kind = draft ? 'draft' : 'full';
    return pair[kind] ??= newDevelopWorker(owner);
  }

  ipcMain.handle('photo-develop.open.v1', async (event, input: unknown) => {
    const assetId = assetIdSchema.parse(input);
    const owner = event.sender.id;
    await flushSaves(owner).catch(() => undefined);
    const target = await resolveTarget(assetId);
    if (event.sender.isDestroyed()) throw new Error('修图会话已关闭。');
    if (!target) throw new Error('这张照片的源文件不可用。');
    clearTimeout(idlePreviewWorkers.get(owner));
    idlePreviewWorkers.delete(owner);
    const session = newDevelopWorker(owner, [target]);
    session.assetId = assetId;
    sessions.set(session.id, session);
    if (!watched.has(event.sender)) {
      watched.add(event.sender);
      event.sender.once('destroyed', () => {
        void flushSaves(owner).catch(console.error);
        clearTimeout(idlePreviewWorkers.get(owner));
        idlePreviewWorkers.delete(owner);
        disposePreviewWorkers(owner);
        for (const session of sessions.values()) {
          if (session.ownerId !== owner) continue;
          sessions.delete(session.id);
          session.dispose();
        }
      });
    }
    if (imageFiles.resolveTemporary(assetId)) visibleTemporarySources.set(assetId, target.path);
    if (isPhotoDevelopEdited(target.adjustments) && !ready.has(assetId)) {
      const version = await stat(target.path).catch(() => null);
      if (version) {
        const full = publicationFile(target, 'full', version).file;
        if (existsSync(full)) rememberPublished(assetId, target, full, version.ctimeMs);
        else if (!scheduled.has(target.path) && !backgroundPublications.has(target.path)) schedulePublication(target);
      }
    }
    const sources = session.sources.map(({ id, fileName, format, raw, adjustments }) => ({ id, fileName, format, raw, adjustments }));
    return { sessionId: session.id, sources, semanticAvailable: existsSync(session.semanticModel), sceneAvailable: existsSync(session.sceneModel),
      backgroundAvailable: Boolean(catalog.resolveAssetFile(assetId)) };
  });

  const editContext = (ownerId: number, request: PhotoDevelopRequest) => {
    const session = sessions.get(request.sessionId);
    if (!session || session.ownerId !== ownerId) throw new Error('修图会话已关闭。');
    const source = session.sources.find((item) => item.id === request.sourceId);
    if (!source) throw new Error('来源照片已不可用。');
    const path = source.catalogId ? catalog.resolveAssetFile(source.catalogId)?.path : source.path;
    if (!path) throw new Error('来源照片已不可用。');
    return { session, source: { ...source, path } };
  };

  ipcMain.handle('photo-develop.generate-background.v1', async (event, input: unknown) => {
    const request = backgroundSchema.parse(input);
    const { session, source } = editContext(event.sender.id, request);
    if (!session.assetId || !catalog.resolveAssetFile(session.assetId) || !source.catalogId) {
      throw new Error('请从图库打开照片后使用 AI 改背景。');
    }
    if (!request.adjustments.masks.some(({ id }) => id === request.maskId)) throw new Error('请先选择人物保护蒙版。');
    const version = await stat(source.path);
    return enqueueBackground({ assetId: session.assetId, providerProfileId: request.providerProfileId, prompt: request.prompt,
      snapshot: { sourceAssetId: source.catalogId, sizeBytes: version.size, modifiedAt: version.mtimeMs, changeTime: version.ctimeMs,
        adjustments: request.adjustments, maskId: request.maskId, protectMask: request.protectMask } });
  });

  ipcMain.handle('photo-develop.marks.v1', async (_event, input: unknown) => {
    const ids = assetIdsSchema.max(256).parse(input);
    const rawIds = catalog.listRawSourceIds(ids);
    const results = await Promise.all(ids.map(async (id, index) => {
      const target = await resolveTarget(id, rawIds[index]);
      if (target && imageFiles.resolveTemporary(id)) {
        visibleTemporarySources.delete(id);
        visibleTemporarySources.set(id, target.path);
        if (visibleTemporarySources.size > 512) visibleTemporarySources.delete(visibleTemporarySources.keys().next().value!);
      }
      if (isPhotoDevelopEdited(target?.adjustments ?? null)) return id;
      if ((rawIds[index] ?? id) === id && !imageFiles.resolveTemporary(id)) return null;
      const exact = await resolveTarget(id, undefined, true);
      return isPhotoDevelopEdited(exact?.adjustments ?? null) ? id : null;
    }));
    return results.filter((id) => id !== null);
  });

  ipcMain.handle('photo-develop.save.v1', (event, input: unknown) => {
    const request = saveSchema.parse(input);
    const owner = event.sender.id;
    const { source } = editContext(owner, request);
    lastAdjustmentAt = Date.now();
    let batch = pendingSaves.get(owner);
    const first = batch?.requests[0];
    if (first && (request.sessionId !== first.sessionId || request.sourceId !== first.sourceId
      || JSON.stringify(request.targetIds) !== JSON.stringify(first.targetIds))) {
      void flushSaves(owner).catch(() => undefined);
      batch = undefined;
    }
    if (!batch) {
      const timer = setTimeout(() => { void flushSaves(owner).catch(() => undefined); }, 140);
      batch = { source, timer, requests: [], completions: [] };
      pendingSaves.set(owner, batch);
    }
    const current = batch;
    current.requests.push(request);
    return new Promise<void>((resolve, reject) => current.completions.push({ resolve, reject }));
  });

  ipcMain.handle('photo-develop.artwork.get.v1', async (event, input: unknown) => {
    await writing.get(event.sender.id)?.catch(() => undefined);
    const target = await resolveTarget(assetIdSchema.parse(input));
    return target?.adjustments?.artwork ?? [];
  });

  ipcMain.handle('photo-develop.artwork.save.v1', async (event, input: unknown) => {
    const { assetId, layers } = z.object({ assetId: assetIdSchema, layers: artworkLayersSchema }).parse(input);
    const owner = event.sender.id;
    const pending = flushSaves(owner);
    await writeInOrder(owner, async () => {
      await pending;
      const target = await resolveTarget(assetId);
      if (!target) throw new Error('无法读取照片');
      const before = getEdits(target) ?? DEFAULT_PHOTO_DEVELOP;
      const after = preserveArtwork(before, { ...before, artwork: layers });
      lastAdjustmentAt = Date.now();
      storeEdits(target, after);
      schedulePublication({ ...target, adjustments: after });
      queuePreviewNotifications([{ target, before, after }]);
      if (Boolean(before.artwork?.length) !== Boolean(after.artwork?.length)) notify([target], true);
    });
  });

  ipcMain.handle('photo-develop.flush.v1', async (event) => { await flushSaves(event.sender.id); });

  ipcMain.handle('photo-develop.selection.v1', (event, input: unknown) => {
    const { action, assetIds } = selectionSchema.extend({ action: z.enum(['copy', 'paste', 'reset']) }).parse(input);
    const pending = flushSaves(event.sender.id);
    return writeInOrder(event.sender.id, async () => {
      await pending;
      const targets = [...(await resolveSelection(action === 'copy' ? assetIds.slice(0, 1) : assetIds)).values()];
      if (!targets.length) throw new Error('没有可修图的照片。');
      if (action === 'copy') { copied = targets[0]!.adjustments ?? DEFAULT_PHOTO_DEVELOP; return 1; }
      const adjustments = action === 'reset' ? DEFAULT_PHOTO_DEVELOP : copied;
      if (!adjustments) throw new Error('请先复制一张照片的调整项。');
      catalog.writeDevelopEdits(() => { for (const target of targets) storeEdits(target, adjustments); });
      for (const target of targets) schedulePublication({ ...target, adjustments: getEdits(target) });
      notify(targets, true);
      return targets.length;
    });
  });

  ipcMain.handle('photo-develop.preview.v1', async (event, input: unknown) => {
    const request = previewSchema.parse(input);
    const { session, source } = editContext(event.sender.id, request);
    const worker = previewWorker(event.sender.id, Boolean(request.draft && !request.detectRegions && !request.overlayMaskId));
    const revision = ++worker.previewRevision;
    const current = () => revision === worker.previewRevision && !session.closed;
    return worker.enqueue(async () => {
      if (!current()) return null;
      const mime = request.diagnostic ? 'png' : 'jpeg';
      const previewPath = join(worker.directory, `preview.${mime}`);
      const overlayPath = join(worker.directory, 'mask.png');
      const files = await stat(source.path);
      const info = source.raw ? await worker.metadata(source.path, files, imageFiles) : null;
      if (!current()) return null;
      const { hasMask, ...rendered } = await worker.render({
        path: source.path, raw: source.raw, sizeBytes: files.size, modifiedAt: files.mtimeMs, changeTime: files.ctimeMs, info,
        adjustments: request.adjustments, previewPath, diagnostic: request.diagnostic, overlayMaskId: request.overlayMaskId, overlayPath,
        detectRegions: request.detectRegions, editCrop: request.editCrop, draft: request.draft
      });
      if (!current()) return null;
      if (!request.draft && !request.editCrop && !request.diagnostic && !request.detectRegions && !hasMask
        && !request.adjustments.artwork?.length && isPhotoDevelopEdited(request.adjustments) && JSON.stringify(request.adjustments) === JSON.stringify(getEdits(source))) {
        const cached = publicationFile({ ...source, adjustments: request.adjustments }, 'preview', files);
        if (!existsSync(cached.file) && !publishing.has(cached.key)) {
          const saving = mkdir(cached.directory, { recursive: true })
            .then(() => publishDevelopedImage(previewPath, cached.file)).then(() => cached.file);
          publishing.set(cached.key, saving);
          try { await saving; } catch { /* The visible preview is still available. */ }
          finally { publishing.delete(cached.key); }
        }
      }
      const [bytes, mask] = await Promise.all([readFile(previewPath), hasMask ? readFile(overlayPath) : undefined]);
      return { ...rendered, url: `data:image/${mime};base64,${bytes.toString('base64')}`,
        ...(mask ? { maskUrl: `data:image/png;base64,${mask.toString('base64')}` } : {}) };
    });
  });

  ipcMain.handle('photo-develop.warm.v1', async (event, rawSessionId: unknown, rawAssetId: unknown) => {
    const session = sessions.get(z.uuid().parse(rawSessionId));
    const assetId = assetIdSchema.parse(rawAssetId);
    if (!session || session.ownerId !== event.sender.id || session.assetId === assetId) return;
    const worker = previewWorkers.get(event.sender.id)?.draft;
    if (!worker) return;
    const revision = worker.previewRevision;
    await worker.enqueue(async () => {
      if (worker.previewRevision !== revision || session.closed) return;
      const target = await resolveTarget(assetId);
      if (!target) return;
      const files = await stat(target.path);
      const info = target.raw ? await worker.metadata(target.path, files, imageFiles) : null;
      if (worker.previewRevision !== revision || session.closed) return;
      await worker.render({
        path: target.path, raw: target.raw, sizeBytes: files.size, modifiedAt: files.mtimeMs, changeTime: files.ctimeMs, info,
        adjustments: DEFAULT_PHOTO_DEVELOP, draft: true, warm: true
      });
    });
  });

  ipcMain.handle('photo-develop.export.v1', async (event, input: unknown) => {
    const { assetIds } = selectionSchema.parse(input);
    const owner = event.sender.id;
    if (exporting.has(owner)) throw new Error('已有照片正在导出。');
    exporting.add(owner);
    let worker: DevelopSession | undefined;
    try {
      await flushSaves(owner);
      const targets = [...(await resolveSelection(assetIds)).values()];
      if (!targets.length) throw new Error('没有可导出的照片。');
      const parent = BrowserWindow.fromWebContents(event.sender);
      const outputName = (target: Target) => `${basename(target.fileName, extname(target.fileName))}-developed`;
      let destination: string;
      if (targets.length === 1) {
        const options = { title: '导出修图 JPEG', defaultPath: join(app.getPath('pictures'), `${outputName(targets[0]!)}.jpg`), filters: [{ name: 'JPEG', extensions: ['jpg', 'jpeg'] }] };
        const choice = await (parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options));
        if (choice.canceled || !choice.filePath) return null;
        destination = /\.jpe?g$/i.test(choice.filePath) ? choice.filePath : `${choice.filePath}.jpg`;
        if (existsSync(destination)) throw new Error('目标文件已存在，请使用新的文件名。');
      } else {
        const raw = targets.filter((target) => target.raw).length;
        const formats = [raw ? `${raw} RAW` : '', targets.length > raw ? `${targets.length - raw} 普通图像` : ''].filter(Boolean).join(' + ');
        const options: Electron.OpenDialogOptions = { title: `导出 JPEG · ${formats}`, properties: ['openDirectory', 'createDirectory'] };
        const choice = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options));
        if (choice.canceled || !choice.filePaths[0]) return null;
        destination = choice.filePaths[0];
      }
      if (event.sender.isDestroyed()) return null;
      worker = newDevelopWorker(owner);
      const paths: string[] = [];
      let failed = 0;
      for (const target of targets) {
        if (event.sender.isDestroyed()) break;
        try {
          let file = destination;
          if (targets.length > 1) {
            const name = outputName(target);
            file = join(destination, `${name}.jpg`);
            for (let count = 2; existsSync(file); count++) file = join(destination, `${name}-${count}.jpg`);
          }
          let exportPath: string;
          if (isPhotoDevelopEdited(target.adjustments)) {
            exportPath = await publish(target, 'full', 'visible');
          } else {
            const files = await stat(target.path);
            const info = target.raw ? await worker.metadata(target.path, files, imageFiles) : null;
            exportPath = join(worker.directory, 'export.jpg');
            await worker.render({ path: target.path, raw: target.raw, sizeBytes: files.size, modifiedAt: files.mtimeMs,
              info, adjustments: target.adjustments ?? DEFAULT_PHOTO_DEVELOP, exportPath });
          }
          await publishDevelopedImage(exportPath, file);
          paths.push(file);
        } catch (error) {
          if (targets.length === 1) throw error;
          failed++;
        }
      }
      return { paths, failed };
    } finally {
      worker?.dispose();
      exporting.delete(owner);
    }
  });

  ipcMain.handle('photo-develop.composite.v1', async (event, input: unknown) => {
    const request = compositeSchema.parse(input);
    const owner = event.sender.id;
    const { source } = editContext(owner, request);
    if (!request.adjustments.masks.some(({ id }) => id === request.maskId)) throw new Error('请先选择一个蒙版。');
    if (exporting.has(owner)) throw new Error('已有照片正在导出。');
    exporting.add(owner);
    let worker: DevelopSession | undefined;
    try {
      const parent = BrowserWindow.fromWebContents(event.sender);
      const openOptions: Electron.OpenDialogOptions = {
        title: '选择与当前显影同宽高比、同构图的候选图片',
        filters: [{ name: '图像', extensions: ['png', 'jpg', 'jpeg', 'webp', 'tif', 'tiff'] }],
        properties: ['openFile']
      };
      const candidate = await (parent ? dialog.showOpenDialog(parent, openOptions) : dialog.showOpenDialog(openOptions));
      if (candidate.canceled || !candidate.filePaths[0] || event.sender.isDestroyed()) return null;
      const saveOptions: Electron.SaveDialogOptions = {
        title: '保存局部合成 PNG', filters: [{ name: 'PNG', extensions: ['png'] }],
        defaultPath: join(app.getPath('pictures'), `${basename(source.fileName, extname(source.fileName))}-composite.png`)
      };
      const choice = await (parent ? dialog.showSaveDialog(parent, saveOptions) : dialog.showSaveDialog(saveOptions));
      if (choice.canceled || !choice.filePath || event.sender.isDestroyed()) return null;
      const destination = /\.png$/i.test(choice.filePath) ? choice.filePath : `${choice.filePath}.png`;
      if (existsSync(destination)) throw new Error('目标文件已存在，请使用新的文件名。');
      worker = newDevelopWorker(owner);
      const version = await stat(source.path);
      const info = source.raw ? await worker.metadata(source.path, version, imageFiles) : null;
      const exportPath = join(worker.directory, 'composite.png');
      await worker.render({
        path: source.path, raw: source.raw, modifiedAt: version.mtimeMs, sizeBytes: version.size, info,
        adjustments: request.adjustments, exportPath, overlayMaskId: request.maskId,
        candidatePath: candidate.filePaths[0], protectMask: request.protectMask
      });
      if (event.sender.isDestroyed()) return null;
      await publishDevelopedImage(exportPath, destination);
      return destination;
    } finally {
      worker?.dispose();
      exporting.delete(owner);
    }
  });

  ipcMain.handle('photo-develop.close.v1', async (event, input: unknown) => {
    const id = z.uuid().parse(input);
    const session = sessions.get(id);
    if (!session || session.ownerId !== event.sender.id) return;
    const owner = session.ownerId;
    const pending = flushSaves(owner);
    sessions.delete(id);
    session.dispose();
    if (![...sessions.values()].some((item) => item.ownerId === owner) && previewWorkers.has(owner)) {
      clearTimeout(idlePreviewWorkers.get(owner));
      idlePreviewWorkers.set(owner, setTimeout(() => {
        idlePreviewWorkers.delete(owner);
        disposePreviewWorkers(owner);
      }, 30_000));
    }
    await pending;
  });

  return {
    getPublished,
    flushAllSaves,
    hasEdits(assetId: string): boolean {
      const temporary = imageFiles.resolveTemporary(assetId);
      if (temporary) {
        const file = visibleTemporarySources.get(assetId) ?? temporary;
        const catalogId = catalog.findActiveAssetIdByPath(file);
        return isPhotoDevelopEdited(getEdits({ path: file, ...(catalogId ? { catalogId } : {}) }));
      }
      const rawId = catalog.listRawSourceIds([assetId])[0] ?? assetId;
      const source = catalog.resolveAssetFile(rawId);
      if (!source) return false;
      const pending = [...pendingSaves.values()].find((batch) => batch.source.path === source.path);
      return isPhotoDevelopEdited(pending?.requests.at(-1)?.adjustments ?? getEdits({ path: source.path, catalogId: rawId }));
    },
    peekPublished(assetId: string): string | undefined {
      const item = ready.get(assetId);
      if (item && [...pendingSaves.values()].some((batch) => batch.source.path === item.source
        || batch.requests[0]?.targetIds?.includes(assetId))) return undefined;
      try { return item && statSync(item.source).ctimeMs === item.changeTime && existsSync(item.file) ? item.file : undefined; }
      catch { return undefined; }
    },
    async close(): Promise<void> {
      await flushAllSaves();
      publishClosed = true;
      for (const timer of scheduled.values()) clearTimeout(timer);
      scheduled.clear();
      clearTimeout(idlePublicationTimer);
      clearTimeout(visualUpdateTimer);
      visualChanges.clear();
      for (const worker of Object.values(publishedWorkers)) worker.dispose();
      await Promise.all(Object.values(publishedQueues).map((queue) => queue.close()));
    }
  };
}

async function publishDevelopedImage(exportPath: string, file: string): Promise<void> {
  const staging = await mkdtemp(join(dirname(file), '.photo-develop-'));
  try {
    const stagedFile = join(staging, basename(exportPath));
    await copyFile(exportPath, stagedFile, constants.COPYFILE_EXCL);
    try { await link(stagedFile, file); }
    catch (error) {
      // Some removable filesystems cannot hard-link, so preserve the exclusive destination check.
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOTSUP' && code !== 'EOPNOTSUPP' && code !== 'EPERM' && code !== 'ENOSYS') throw error;
      await copyFile(stagedFile, file, constants.COPYFILE_EXCL);
    }
  } finally { await rm(staging, { recursive: true, force: true }); }
}

type WorkerRequest = {
  path: string; raw: boolean; sizeBytes: number; modifiedAt: number; changeTime?: number;
  info: RawMetadata | null; adjustments: PhotoDevelopRequest['adjustments'];
  previewPath?: string; exportPath?: string;
  diagnostic?: PhotoDevelopDiagnostic | undefined;
  overlayMaskId?: string | undefined;
  overlayPath?: string;
  candidatePath?: string;
  protectMask?: boolean;
  generationInputs?: { input: string; guide: string; nativeMask: string };
  composeSnapshot?: boolean;
  detectRegions?: boolean | undefined;
  editCrop?: boolean | undefined;
  draft?: boolean | undefined;
  warm?: boolean;
};

class DevelopSession {
  readonly id = randomUUID();
  readonly directory = mkdtempSync(join(tmpdir(), 'photo-develop-'));
  previewRevision = 0;
  closed = false;
  assetId?: string;
  #tail: Promise<unknown> = Promise.resolve();
  #worker: ChildProcessWithoutNullStreams | undefined;
  #lines: AsyncIterator<string> | undefined;
  #workerError = '';
  #metadata = new Map<string, { mtimeMs: number; ctimeMs: number; size: number; info: RawMetadata }>();

  constructor(readonly ownerId: number, readonly sources: Target[],
              readonly interpreter: string, readonly script: string) {}

  get semanticModel(): string {
    return process.env.PHOTOALLISAI_MASK_MODEL ?? resolve(dirname(this.interpreter), '../models/selfie-multiclass-v1.tflite');
  }

  get sceneModel(): string {
    return process.env.PHOTOALLISAI_SCENE_MODEL ?? resolve(dirname(this.interpreter), '../models/segformer-b0-ade.onnx');
  }

  enqueue<T>(work: () => Promise<T>): Promise<T> {
    const pending = this.#tail.catch(() => undefined).then(() => {
      if (this.closed) throw new Error('修图会话已关闭。');
      return work();
    });
    this.#tail = pending;
    return pending;
  }

  async metadata(file: string, stat: { mtimeMs: number; ctimeMs: number; size: number }, imageFiles: ImageFileService): Promise<RawMetadata> {
    const cached = this.#metadata.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.ctimeMs === stat.ctimeMs && cached.size === stat.size) return cached.info;
    const info = await imageFiles.developMetadata(file).catch(() => null);
    if (info) {
      this.#metadata.delete(file);
      this.#metadata.set(file, { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, info });
      if (this.#metadata.size > 8) this.#metadata.delete(this.#metadata.keys().next().value!);
    }
    return info ?? {};
  }

  async render(input: WorkerRequest): Promise<RenderResult> {
    if (this.closed) throw new Error('修图会话已关闭。');
    if (!this.#worker) {
      const worker = spawn(this.interpreter, ['-I', this.script], {
        env: { ...process.env, OMP_NUM_THREADS: '4', OPENBLAS_NUM_THREADS: '1' },
        windowsHide: true
      });
      this.#worker = worker;
      this.#workerError = '';
      worker.on('error', (error) => { this.#workerError ||= error.message; });
      worker.stdin.on('error', (error) => { this.#workerError ||= error.message; });
      worker.stderr.on('data', (chunk: Buffer) => {
        this.#workerError = (this.#workerError + chunk.toString()).slice(-1200);
      });
      this.#lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]();
      worker.once('close', () => { if (this.#worker === worker) this.#worker = undefined; });
    }
    const worker = this.#worker;
    const timeout = setTimeout(() => worker.kill(), 90_000);
    try {
      const adjustments = effectivePhotoDevelop(input.adjustments);
      const curveLuts = compileCurveLuts(adjustments.curves);
      worker.stdin.write(`${JSON.stringify({ ...input, adjustments, curveLuts, semanticModel: this.semanticModel, sceneModel: this.sceneModel })}\n`);
      const response = await this.#lines!.next();
      if (response.done) throw new Error(`显影引擎不可用或超时。${this.#workerError ? ` ${this.#workerError}` : ''}`);
      const parsed: unknown = JSON.parse(response.value);
      const failure = z.object({ error: z.string() }).safeParse(parsed);
      if (failure.success) throw new Error(/^GENERATION_MASK_[A-Z_]+$/u.test(failure.data.error) ? failure.data.error : `显影失败：${failure.data.error}`);
      return workerResult.parse(parsed);
    } finally { clearTimeout(timeout); }
  }

  dispose(): void {
    this.closed = true;
    this.#worker?.kill();
    void this.#tail.catch(() => undefined).then(() => rm(this.directory, { recursive: true, force: true })).catch(() => undefined);
  }
}
