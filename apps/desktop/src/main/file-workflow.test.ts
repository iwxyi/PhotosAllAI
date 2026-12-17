import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FILE_WORKFLOW, fileWorkflowConfigSchema, type FileWorkflowConfig } from '@photoallisai/contracts';
import { CatalogService } from './catalog-service';
import { FileWorkflowService, resolveFileWorkflow } from './file-workflow-service';
import { matchWorkflowFilesIsolated, type WorkflowMatchFile } from './file-workflow-matcher';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
const config = (): FileWorkflowConfig => fileWorkflowConfigSchema.parse({ defaultPresetId: DEFAULT_FILE_WORKFLOW.id, presets: [DEFAULT_FILE_WORKFLOW] });
const file = (relativePath: string, namespace = 'root'): WorkflowMatchFile => ({ id: relativePath, relativePath, fileName: path.basename(relativePath), namespace, preset: DEFAULT_FILE_WORKFLOW });

describe('folder workflow matching', () => {
  it('drains a page waiting on settings and refuses new catalog reads after shutdown starts', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'photo-workflow-shutdown-'));
    roots.push(root);
    const catalog = new CatalogService(path.join(root, 'catalog.sqlite'));
    const service = new FileWorkflowService(path.join(root, 'config.json'), catalog);
    let resolveSettings!: (value: FileWorkflowConfig) => void;
    const settings = new Promise<FileWorkflowConfig>((resolve) => { resolveSettings = resolve; });
    vi.spyOn(service, 'get').mockReturnValue(settings);
    const read = vi.spyOn(catalog, 'listAssetPage');
    const pending = service.page({ sortBy: 'fileName' });
    let stopped = false;
    const stop = service.stop().then(() => { stopped = true; });
    const empty = { items: [], totalCount: 0, nextCursor: null };
    try {
      await expect(service.page({})).resolves.toEqual(empty);
      expect(stopped).toBe(false);
      resolveSettings(config());
      await expect(pending).resolves.toEqual(empty);
      await stop;
      expect(read).not.toHaveBeenCalled();
    } finally {
      resolveSettings(config());
      await stop;
      catalog.close();
    }
    await expect(service.page({})).resolves.toEqual(empty);
  });

  it('associates stages and candidates, keeping roots and projects separate', async () => {
    const files = [file('原图/DSC1.CR3'), file('后期/DSC1-曝光.tiff'), file('美颜/DSC1-美颜.jpg'), file('AI/DSC1-AI-2.png'), file('原图/DSC1.CR3', 'other'), file('other.jpg')];
    const result = await matchWorkflowFilesIsolated(files);
    expect(new Set(result.slice(0, 4).map((item) => item.group)).size).toBe(1);
    expect(result[3]?.variant).toBe('2');
    expect(result[4]?.group).not.toBe(result[0]?.group);
    expect(result[5]?.group).toBeNull();
    const preset = { ...DEFAULT_FILE_WORKFLOW, steps: [{ ...DEFAULT_FILE_WORKFLOW.steps[0]!, pattern: '^(?<project>[^/]+)/(?<key>[^.]+)\\.jpg$' }] };
    const projects = await matchWorkflowFilesIsolated(['A/same.jpg', 'B/same.jpg'].map((name) => ({ ...file(name), preset })));
    expect(projects[0]?.group).not.toBe(projects[1]?.group);
  });

  it('keeps ambiguous files independent and aborts pathological regular expressions', async () => {
    const first = DEFAULT_FILE_WORKFLOW.steps[0]!;
    const conflict = await matchWorkflowFilesIsolated([{ ...file('原图/one.jpg'), preset: { ...DEFAULT_FILE_WORKFLOW, steps: [first, { ...first, id: 'duplicate' }] } }]);
    expect(conflict[0]).toMatchObject({ group: null, conflict: true });
    await expect(matchWorkflowFilesIsolated([{ ...file('a'.repeat(40) + '!'), preset: { ...DEFAULT_FILE_WORKFLOW, steps: [{ ...first, pattern: '^(?<key>a+)+$' }] } }], 100)).rejects.toThrow('超时');
    expect(fileWorkflowConfigSchema.safeParse({ presets: [{ ...DEFAULT_FILE_WORKFLOW, steps: [{ ...first, pattern: '(' }] }] }).success).toBe(false);
  });

  it('matches large scopes in bounded isolated batches', async () => {
    const files = Array.from({ length: 4_050 }, (_, index) => file(`原图/${index}.jpg`));
    const matches = await matchWorkflowFilesIsolated(files);
    expect(matches).toHaveLength(files.length);
    expect(matches[0]?.group).not.toBeNull();
    expect(matches.at(-1)?.id).toBe(files.at(-1)?.id);
  });

  it('groups the complete scope before pagination and keeps full membership under filters', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'photo-workflow-')); roots.push(root);
    const source = path.join(root, 'photos');
    await Promise.all(['原图', '调色'].map((directory) => mkdir(path.join(source, directory), { recursive: true })));
    await Promise.all(Array.from({ length: 260 }, (_, index) => ['原图', '调色'].map((directory) => writeFile(path.join(source, directory, `${String(index).padStart(3, '0')}${directory === '调色' ? '-调色' : ''}.jpg`), 'fixture'))).flat());
    const catalog = new CatalogService(path.join(root, 'catalog.sqlite'));
    try {
      await catalog.importFolders([source]);
      const service = new FileWorkflowService(path.join(root, 'config.json'), catalog);
      const saved = await service.save(config());
      expect(saved.revision).toBe(1);
      await expect(service.save(config())).rejects.toThrow('其他位置更新');
      const memberReads = vi.spyOn(catalog, 'listWorkflowMemberPage');
      const preview = await service.page({ limit: 200, sortBy: 'fileName' }, undefined, true);
      expect(preview.workflowPending).toBe(true);
      expect(preview.items).toHaveLength(200);
      expect(preview.items.every((asset) => !asset.workflow)).toBe(true);
      expect(memberReads).not.toHaveBeenCalled();
      const ungroupedNext = await service.page({ limit: 200, sortBy: 'fileName', cursor: preview.nextCursor, workflow: false });
      expect(ungroupedNext.items).toHaveLength(200);
      expect(ungroupedNext.totalCount).toBe(520);
      const first = await service.page({ limit: 200, sortBy: 'fileName' });
      expect(first.totalCount).toBe(260);
      expect(first.items).toHaveLength(200);
      expect(first.items.every((asset) => asset.workflow?.members.length === 2)).toBe(true);
      const warm = await service.page({ limit: 200, sortBy: 'fileName' }, undefined, true);
      expect(warm.workflowPending).toBeUndefined();
      expect(warm.items).toEqual(first.items);
      const second = await service.page({ limit: 200, sortBy: 'fileName', cursor: first.nextCursor });
      expect(second.items).toHaveLength(60);
      expect(new Set([...first.items, ...second.items].map((asset) => asset.workflow!.id)).size).toBe(260);
      const filtered = await service.page({ query: '001-调色', limit: 20 });
      expect(filtered.items[0]?.workflow?.members).toHaveLength(2);
      const original = filtered.items[0]!.workflow!.members[0]!.asset;
      expect((await service.page({ assetIds: [original.id] })).items[0]?.workflow).toBeUndefined();
      expect((await new FileWorkflowService(path.join(root, 'config.json'), catalog).get()).defaultPresetId).toBe(DEFAULT_FILE_WORKFLOW.id);
      await mkdir(path.join(source, 'AI'));
      await writeFile(path.join(source, 'AI', '001-AI-1.png'), 'new');
      await catalog.reconcileImportedFolders();
      const changed = await service.page({ query: '001', limit: 20 });
      expect(changed.items[0]?.workflow?.members).toHaveLength(3);
      expect(changed.items[0]?.fileName).toBe('001-AI-1.png');
      const folders = catalog.listFolders();
      const parent = folders.find((folder) => folder.isRoot)!;
      const child = folders.find((folder) => folder.name === '原图')!;
      const local = { ...saved, folders: { [parent.id]: { mode: 'off' as const } } };
      expect(resolveFileWorkflow(local, folders, child.id, null).preset).toBeNull();
      local.folders = { ...local.folders, [child.id]: { mode: 'off' } };
      const album = catalog.saveAlbum({ name: 'test' });
      const withAlbum = { ...local, albums: { [album.id]: { mode: 'preset' as const, presetId: DEFAULT_FILE_WORKFLOW.id } } };
      expect(resolveFileWorkflow(withAlbum, folders, child.id, album.id).preset?.id).toBe(DEFAULT_FILE_WORKFLOW.id);
      expect((await service.page({}, local)).totalCount).toBe(521);
    } finally { catalog.close(); }
  });

  it('keeps indexed pagination when the configured workflow matches no photos', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'photo-workflow-unmatched-')); roots.push(root);
    const source = path.join(root, 'photos');
    await mkdir(source);
    await Promise.all(['one.jpg', 'two.jpg'].map((name) => writeFile(path.join(source, name), 'fixture')));
    const catalog = new CatalogService(path.join(root, 'catalog.sqlite'));
    const service = new FileWorkflowService(path.join(root, 'config.json'), catalog);
    try {
      await catalog.importFolders([source]);
      const projected = vi.spyOn(catalog, 'listWorkflowSourcePage');
      const first = await service.page({ sortBy: 'fileName', limit: 1 }, config());
      expect(first.workflowStatus).toEqual({ enabled: true, matched: 0, unmatched: 2, conflicts: 0 });
      expect(first.items.map(({ fileName }) => fileName)).toEqual(['one.jpg']);
      const next = await service.page({ sortBy: 'fileName', limit: 1, cursor: first.nextCursor }, config());
      expect(next.items.map(({ fileName }) => fileName)).toEqual(['two.jpg']);
      expect(next.totalCount).toBe(2);
      expect(projected).not.toHaveBeenCalled();
    } finally {
      await service.stop();
      catalog.close();
    }
  });

  it('shares one expensive workflow projection between concurrent directional page requests', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'photo-workflow-concurrent-')); roots.push(root);
    const source = path.join(root, 'photos');
    await Promise.all(['原图', '调色'].map((directory) => mkdir(path.join(source, directory), { recursive: true })));
    await Promise.all(Array.from({ length: 80 }, (_, index) => ['原图', '调色'].map((directory) => writeFile(path.join(source, directory, `${String(index).padStart(3, '0')}${directory === '调色' ? '-调色' : ''}.jpg`), 'fixture'))).flat());
    const catalog = new CatalogService(path.join(root, 'catalog.sqlite'));
    try {
      await catalog.importFolders([source]);
      const service = new FileWorkflowService(path.join(root, 'config.json'), catalog);
      await service.save(config());
      const anchor = catalog.listAssetPage({ sortBy: 'fileName', offset: 70, limit: 1 }).items[0]!;
      const members = vi.spyOn(catalog, 'listWorkflowMemberPage');
      const projected = vi.spyOn(catalog, 'listWorkflowSourcePage');
      const cursor = { id: anchor.id, modifiedAt: anchor.modifiedAt, sortValue: anchor.fileName };
      const [before, after] = await Promise.all([
        service.page({ sortBy: 'fileName', limit: 20, cursor, cursorDirection: 'before' }),
        service.page({ sortBy: 'fileName', limit: 20, cursor, cursorDirection: 'after' })
      ]);
      expect(before.items).toHaveLength(20);
      expect(after.items).toHaveLength(20);
      expect(before.totalCount).toBe(80);
      expect(after.totalCount).toBe(80);
      expect(members).toHaveBeenCalledTimes(1);
      expect(projected).toHaveBeenCalledTimes(1);
      const additional = await service.page({ sortBy: 'fileName', limit: 20, cursor: after.nextCursor });
      expect(additional.items).toHaveLength(20);
      expect(projected).toHaveBeenCalledTimes(1);
      catalog.updateMetadata({ assetIds: [after.items[0]!.id], rating: 5 });
      const changedRating = await service.page({ sortBy: 'fileName', limit: 20 });
      expect(changedRating.totalCount).toBe(80);
      expect(projected).toHaveBeenCalledTimes(2);
      const reordered = await service.page({ sortBy: 'fileName', sortDirection: 'desc', limit: 20 });
      expect(reordered.totalCount).toBe(80);
      expect(projected).toHaveBeenCalledTimes(3);
      const first = await service.page({ sortBy: 'fileName', limit: 5 });
      const nearStart = first.items[1]!;
      const beforeNearStart = { sortBy: 'fileName', limit: 20, cursor: { id: nearStart.id, modifiedAt: nearStart.modifiedAt }, cursorDirection: 'before' } as const;
      const cachedBefore = await service.page(beforeNearStart);
      expect(cachedBefore.items.map((item) => item.id)).toEqual([first.items[0]!.id]);
      expect(cachedBefore.nextCursor).toBeNull();
      const projectionCache = vi.spyOn(catalog, 'readWorkflowProjectionPage').mockReturnValue(null);
      try {
        expect(await service.page(beforeNearStart)).toEqual(cachedBefore);
      } finally {
        projectionCache.mockRestore();
      }
    } finally { catalog.close(); }
  });

  it('isolates imported roots and applies album and nearest-folder overrides independently', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'photo-workflow-scopes-')); roots.push(root);
    const catalog = new CatalogService(path.join(root, 'catalog.sqlite'));
    try {
      for (const project of ['A', 'B']) {
        for (const stage of ['原图', '调色']) {
          await mkdir(path.join(root, project, stage), { recursive: true });
          await writeFile(path.join(root, project, stage, 'same.jpg'), 'fixture');
        }
      }
      await catalog.importFolders([path.join(root, 'A'), path.join(root, 'B')]);
      const service = new FileWorkflowService(path.join(root, 'config.json'), catalog);
      const global = config();
      const roots = catalog.listFolders().filter((folder) => folder.isRoot);
      const firstRoot = roots.find((folder) => folder.name === 'A')!;
      expect((await service.page({}, global)).items.map((asset) => asset.workflow?.members.length)).toEqual([2, 2]);
      const local = { ...global, folders: { [firstRoot.id]: { mode: 'off' as const } } };
      expect((await service.page({}, local)).totalCount).toBe(3);
      const colorFolder = catalog.listFolders().find((folder) => folder.name === '调色' && folder.rootId === firstRoot.id)!;
      const custom = { ...DEFAULT_FILE_WORKFLOW, id: 'local', name: 'Local', steps: [{ ...DEFAULT_FILE_WORKFLOW.steps[0]!, field: 'fileName' as const, pattern: '^(?<key>[^.]+)\\.jpg$' }] };
      const overridden = { ...local, folders: { ...local.folders, [colorFolder.id]: { mode: 'custom' as const, preset: custom } } };
      expect((await service.page({ folderId: colorFolder.id }, overridden)).items[0]?.workflow?.name).toBe('Local');
      const album = catalog.saveAlbum({ name: 'both' });
      catalog.updateAlbumAssets({ albumId: album.id, assetIds: catalog.listAssets().map((asset) => asset.id), mode: 'add' });
      const albumConfig = { ...local, albums: { [album.id]: { mode: 'preset' as const, presetId: DEFAULT_FILE_WORKFLOW.id } } };
      expect((await service.page({ albumId: album.id }, albumConfig)).totalCount).toBe(2);
      expect((await service.page({ folderId: firstRoot.id }, albumConfig)).totalCount).toBe(2);
    } finally { catalog.close(); }
  });

  it('uses indexed paging for a disabled folder even when other folders have workflows', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'photo-workflow-disabled-')); roots.push(root);
    const source = path.join(root, 'photos');
    await mkdir(path.join(source, 'plain'), { recursive: true });
    await writeFile(path.join(source, 'plain', 'one.jpg'), 'fixture');
    const catalog = new CatalogService(path.join(root, 'catalog.sqlite'));
    try {
      await catalog.importFolders([source]);
      const plain = catalog.listFolders().find((folder) => folder.name === 'plain')!;
      const configured = { ...config(), folders: { [plain.id]: { mode: 'off' as const } } };
      const service = new FileWorkflowService(path.join(root, 'config.json'), catalog);
      const page = await service.page({ folderId: plain.id }, configured);
      expect(page.items.map((asset) => asset.fileName)).toEqual(['one.jpg']);
      expect(page.workflowStatus).toBeUndefined();
    } finally { catalog.close(); }
  });
});
