import { isAbsolute, relative, resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import vm from 'node:vm';
import { z } from 'zod';
import {
  appSettingsSchema, copyCatalogAssetsInputSchema, createCatalogFolderInputSchema,
  listTaskPageInputSchema, moveCatalogFolderInputSchema, moveQueuedTaskInputSchema, renameCatalogAssetsInputSchema,
  renameCatalogFolderInputSchema,
  saveCatalogAlbumInputSchema, saveSmartCollectionInputSchema, saveExportPresetInputSchema, savePromptTemplateInputSchema,
  updateQueuedGenerationTaskInputSchema
} from '@photoallisai/contracts';
import type { AgentTool, AgentToolContext } from './agent-tools';
import type { CatalogService } from './catalog-service';
import type { FileOperationService } from './file-operation-service';
import type { GenerationService } from './generation-service';
import type { ImageCacheService } from './image-cache-service';
import type { TaskService } from './task-service';
import type { TemplateService } from './template-service';
import type { ExportPresetService } from './export-preset-service';
import type { AppSettingsService } from './app-settings-service';
import type { ProviderService } from './provider-service';
import { planTextShots, saveCompiledTemplate } from './template-rule-compiler';
import { toRendererTask } from './task-sanitizer';

export function createAgentProgramTools(d: {
  catalog: CatalogService; files: FileOperationService; generation: GenerationService; tasks: TaskService;
  templates: TemplateService; providers: Pick<ProviderService, 'list' | 'resolve'>; imageCache: ImageCacheService; exportPresets: ExportPresetService; settings: AppSettingsService;
  wake(): void; cancelTask(id: string): void; changed(): void; watchFolders(): void;
  relocate(assetId: string, previous: { path: string; fileName: string } | null): Promise<void>;
  settingsChanged(): Promise<void>; diagnostics(): Promise<unknown>;
}): AgentTool[] {
  const define = <T extends z.ZodType>(name: string, description: string, schema: T, approval: boolean, replayable: boolean,
    run: (a: z.output<T>, c: AgentToolContext) => unknown | Promise<unknown>): AgentTool => ({ name, description, schema, approval, replayable,
      execute: async (raw, c) => ({ result: await run(schema.parse(raw), c) }) });
  const ids = z.array(z.string().min(1)).min(1).max(500);
  const selectFolderBatch = (folderId: string, c: AgentToolContext, next = false, batchSize = 100) => {
    const folderName = d.catalog.resolveFolderName(folderId);
    if (!folderName) throw new Error('FOLDER_NOT_FOUND');
    if (next && c.session.folderScope?.folderId !== folderId) throw new Error('没有可继续的文件夹范围，请先选择该文件夹');
    if (next) {
      const current = new Set(c.session.assetIds);
      const generated = c.session.calls.filter((call) => call.status === 'done' && call.resultIds.length &&
        (call.arguments.assetIds as string[] | undefined)?.some((id) => current.has(id)));
      const inspected = new Set(c.session.calls.filter((call) => call.name === 'vision.inspect' && call.status === 'done')
        .flatMap((call) => call.arguments.resultIds as string[] | undefined ?? []));
      if (generated.some((call) => call.resultIds.some((id) => !inspected.has(id)))) throw new Error('请先检查当前批次所有生成结果，再进入下一批');
    }
    const snapshot = next ? c.session.folderScope!.assetIds : d.catalog.listAssetIdsInFolder(folderId).sort();
    const start = next ? c.session.folderScope!.nextIndex : 0;
    const batch = next ? (c.session.folderScope!.batch ?? 1) + 1 : 1;
    const assetIds = snapshot.slice(start, start + batchSize);
    if (next && !assetIds.length) return { folderId, folderName, assetIds: [], added: 0, batch: batch - 1, total: snapshot.length, selectedBefore: start, remaining: 0, hasNext: false };
    if (snapshot.length <= batchSize && !next) {
      const merged = [...new Set([...c.session.assetIds, ...assetIds])];
      if (merged.length > 500) throw new Error('合并后的会话范围超过 500 张，请先在新会话中选择该文件夹');
      c.session.assetIds = merged;
      c.session.folderScope = undefined;
    } else {
      c.session.assetIds = assetIds;
      c.session.folderScope = { folderId, assetIds: snapshot, nextIndex: start + assetIds.length, batch };
      if (next) { c.session.turns = 0; c.session.outputs = 0; }
    }
    c.save();
    return { folderId, folderName, assetIds, added: assetIds.length, batch, total: snapshot.length,
      selectedBefore: start, remaining: snapshot.length - start - assetIds.length, hasNext: start + assetIds.length < snapshot.length };
  };
  const scope = (assetIds: string[], c: AgentToolContext) => {
    if (assetIds.some((id) => !c.session.assetIds.includes(id))) throw new Error('超出会话图片范围，请先 scope.request。');
  };
  const resultScope = (id: string, c: AgentToolContext, trash = false) => {
    if (!c.session.assetIds.some((assetId) => (trash ? d.generation.listTrashed(assetId) : d.generation.list(assetId)).some((r) => r.id === id))) throw new Error('版本超出会话范围');
  };
  const taskSchema = z.object({ taskId: z.string().uuid(), action: z.enum(['pause', 'resume', 'cancel', 'retry']) }).strict();
  const taskManySchema = z.object({
    action: z.enum(['pause', 'resume', 'cancel', 'retry']),
    scope: z.enum(['session', 'batch', 'ids', 'all']),
    taskId: z.string().uuid().optional(),
    taskIds: z.array(z.string().uuid()).max(10_000).optional()
  }).strict().superRefine((value, ctx) => {
    if (value.scope === 'batch' && !value.taskId) ctx.addIssue({ code: 'custom', path: ['taskId'], message: '批次需要一个任务 ID' });
    if (value.scope === 'ids' && !value.taskIds?.length) ctx.addIssue({ code: 'custom', path: ['taskIds'], message: '请指定任务 ID' });
  });
  const controlTask = (a: z.infer<typeof taskSchema>) => {
    if (a.action === 'retry' && d.tasks.find(a.taskId)?.errorCode === 'GENERATION_RESULT_UNCERTAIN') throw new Error('生成结果状态不确定，请先人工核对文件后再重试');
    const result = d.tasks[a.action](a.taskId);
    if (a.action === 'pause' || a.action === 'cancel') d.cancelTask(a.taskId); else d.wake();
    return toRendererTask(result);
  };
  const taskScope = (id: string, c: AgentToolContext) => {
    if (!c.session.calls.some((call) => call.taskIds.includes(id))) throw new Error('不是本会话作业，请先用 tasks.search 查找，再使用 tasks.control-global。');
  };
  const idSchema = z.object({ id: z.string().uuid() }).strict();
  const templateBatchSchema = z.object({ templates: z.array(savePromptTemplateInputSchema).min(1).max(50) }).strict();
  const templateIdsSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).strict();
  const templateExamplesSchema = z.object({ assignments: z.array(z.object({ templateId: z.string().uuid(), assetId: z.string().min(1) }).strict()).min(1).max(50) }).strict();
  const renamePatternSchema = z.object({
    scope: z.enum(['folder', 'all-associated']),
    folderId: z.string().min(1).optional(),
    fromExtension: z.string().regex(/^\.[a-z0-9]{1,8}$/iu),
    toExtension: z.string().regex(/^\.[a-z0-9]{1,8}$/iu)
  }).strict().superRefine((value, ctx) => {
    if (value.scope === 'folder' && !value.folderId) ctx.addIssue({ code: 'custom', path: ['folderId'], message: '指定文件夹范围需要 folderId' });
    if (value.fromExtension.toLowerCase() === value.toExtension.toLowerCase()) ctx.addIssue({ code: 'custom', path: ['toExtension'], message: '目标扩展名必须不同' });
  });
  const collectPatternItems = (raw: z.input<typeof renamePatternSchema>) => {
    const parsed = renamePatternSchema.parse(raw);
    const pattern = { ...parsed, fromExtension: parsed.fromExtension.toLowerCase(), toExtension: parsed.toExtension.toLowerCase() };
    const folderIds = pattern.scope === 'folder' ? [pattern.folderId!] : d.catalog.listFolders().filter((folder) => folder.isRoot).map((folder) => folder.id);
    const seen = new Set<string>();
    const items: Array<{ assetId: string; previousFileName: string; fileName: string }> = [];
    for (const folderId of folderIds) {
      let page = d.catalog.listAssetPage({ folderId, workflow: false, limit: 500 });
      for (;;) {
        for (const asset of page.items) {
          if (seen.has(asset.id) || !asset.fileName.toLowerCase().endsWith(pattern.fromExtension)) continue;
          seen.add(asset.id);
          items.push({ assetId: asset.id, previousFileName: asset.fileName, fileName: `${asset.fileName.slice(0, -pattern.fromExtension.length)}${pattern.toExtension}` });
        }
        if (!page.nextCursor) break;
        page = d.catalog.listAssetPage({ folderId, workflow: false, limit: 500, cursor: page.nextCursor });
      }
    }
    return { pattern, items };
  };
  const programSchema = z.object({
    code: z.string().min(1).max(40_000),
    inputs: z.array(z.object({ path: z.string().min(1), maxBytes: z.number().int().min(1).max(2_000_000).default(500_000) }).strict()).max(20).default([]),
    timeoutMs: z.number().int().min(50).max(10_000).default(2_000)
  }).strict();
  const safeProgramPath = (filePath: string) => {
    if (!isAbsolute(filePath)) throw new Error('程序化处理的文件路径必须是绝对路径');
    const canonical = (item: string) => process.platform === 'darwin' && item.startsWith('/var/') ? `/private${item}` : item;
    const roots = d.catalog.listFolderPaths().map((item) => canonical(resolve(item)));
    const target = canonical(resolve(filePath));
    if (!roots.some((root) => { const rel = relative(root, target); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); })) throw new Error('程序化处理只能访问已关联文件夹内的文件');
    return target;
  };
  return [
    define('files.rename-pattern.preview', '预览指定文件夹或全部已关联文件夹中的扩展名批量重命名。只读，不执行写入；先展示匹配数量、示例和目标范围。', renamePatternSchema, false, true, (a) => {
      const { pattern, items } = collectPatternItems(a);
      return { scope: pattern.scope, folderId: pattern.folderId ?? null, fromExtension: pattern.fromExtension, toExtension: pattern.toExtension, count: items.length, examples: items.slice(0, 30), truncated: items.length > 30 };
    }),
    define('files.rename-pattern', '执行已预览的扩展名批量重命名。scope=folder 只处理指定文件夹及其子文件夹；scope=all-associated 会处理所有已关联文件夹，属于全库高影响操作，必须确认。执行前应先调用 files.rename-pattern.preview。', renamePatternSchema, true, false, async (a) => {
      const { pattern, items } = collectPatternItems(a);
      if (!items.length) return { scope: pattern.scope, count: 0, message: '没有匹配文件' };
      if (items.length > 10_000) throw new Error('匹配文件超过 10000 个，请缩小范围');
      const before = new Map(items.map((item) => [item.assetId, d.catalog.resolveAssetFile(item.assetId)]));
      const result = await d.files.renameMany({ items: items.map((item) => ({ assetId: item.assetId, fileName: item.fileName })) });
      for (const item of items) await d.relocate(item.assetId, before.get(item.assetId) ?? null);
      d.changed();
      return { scope: pattern.scope, folderId: pattern.folderId ?? null, fromExtension: pattern.fromExtension, toExtension: pattern.toExtension, matched: items.length, result };
    }),
    define('program.run', '在受限 JavaScript 沙箱中处理明确列出的文本/CSV/TSV/JSON 文件。脚本只能读取 inputs，并通过返回 writes 计划写回已关联文件夹；不能访问网络、密钥、Shell 或未声明路径。写入需要确认，单次最多 20 个输入、2 MB/文件、10 秒。XLSX 等二进制格式需先确认当前环境是否有解析工具，不能伪造支持。', programSchema, true, false, async (a) => {
      const files: Record<string, string> = {};
      for (const input of a.inputs) {
        const path = safeProgramPath(input.path);
        const bytes = await readFile(path);
        if (bytes.byteLength > input.maxBytes) throw new Error(`输入文件过大：${input.path}`);
        files[input.path] = bytes.toString('utf8');
      }
      const writes: Record<string, string> = {};
      const context = vm.createContext({ files: Object.freeze(files), JSON, TextEncoder, TextDecoder,
        write: (path: string, content: unknown) => { if (typeof path !== 'string' || typeof content !== 'string') throw new Error('write(path, content) 需要字符串'); writes[path] = content; }
      }, { codeGeneration: { strings: false, wasm: false } });
      new vm.Script(`'use strict';\n${a.code}`, { filename: 'photoallisai-agent-program.js' }).runInContext(context, { timeout: a.timeoutMs, displayErrors: false });
      const entries = Object.entries(writes);
      if (entries.length > 20) throw new Error('单次最多写入 20 个文件');
      let total = 0;
      for (const [path, content] of entries) {
        const target = safeProgramPath(path);
        total += Buffer.byteLength(content, 'utf8');
        if (total > 10_000_000) throw new Error('单次写入总量不能超过 10 MB');
        await writeFile(target, content, { encoding: 'utf8' });
      }
      d.changed();
      return { read: Object.keys(files), written: entries.map(([path, content]) => ({ path, bytes: Buffer.byteLength(content, 'utf8') })) };
    }),
    define('scope.request', '将已查询到的明确图片加入当前会话范围，最多 500 张；这是应用内范围选择，不改动图片。根据用户目标直接执行，含糊时先询问。', z.object({ assetIds: ids, reason: z.string().min(1).max(2000) }).strict(), false, true, (a, c) => {
      const all = [...new Set([...c.session.assetIds, ...a.assetIds])];
      if (all.length > 500) throw new Error('单会话最多 500 张');
      if (d.catalog.listAssetPage({ assetIds: all, workflow: false, limit: 500 }).items.length !== all.length) throw new Error('图片不存在');
      c.session.assetIds = all; c.save(); return { assetIds: all };
    }),
    define('scope.page', '按页读取当前会话的完整图片范围。用于多选超过 500 张的图片；offset 从 0 开始，limit 最大 100。逐页处理并保留跨页比较所需的候选，不要把不同页的局部排名当作全局结果。', z.object({ offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(100).default(100) }).strict(), false, true, (a, c) => {
      const assetIds = c.session.assetIds.slice(a.offset, a.offset + a.limit);
      const items = assetIds.length ? d.catalog.listAssetPage({ assetIds, workflow: false, limit: a.limit }).items : [];
      return { offset: a.offset, total: c.session.assetIds.length, assetIds: items.map((item) => item.id),
        items: items.map((item) => ({ assetId: item.id, fileName: item.fileName })),
        nextOffset: a.offset + assetIds.length < c.session.assetIds.length ? a.offset + assetIds.length : null };
    }),
    define('scope.replace', '用 catalog.search 查询到的下一段图片替换当前工作范围，适合相册、筛选结果等超过 500 张的列表。仅改变本次会话的工作图片；须先处理完当前范围的待检生成结果。', z.object({ assetIds: ids, reason: z.string().min(1).max(2000) }).strict(), false, true, (a, c) => {
      const generated = c.session.calls.filter((call) => call.status === 'done' && call.resultIds.length &&
        (call.arguments.assetIds as string[] | undefined)?.some((id) => c.session.assetIds.includes(id)));
      const inspected = new Set(c.session.calls.filter((call) => call.name === 'vision.inspect' && call.status === 'done')
        .flatMap((call) => call.arguments.resultIds as string[] | undefined ?? []));
      if (generated.some((call) => call.resultIds.some((id) => !inspected.has(id)))) throw new Error('请先检查当前范围所有生成结果');
      if (d.catalog.listAssetPage({ assetIds: a.assetIds, workflow: false, limit: 500 }).items.length !== a.assetIds.length) throw new Error('图片不存在');
      c.session.assetIds = a.assetIds;
      c.session.folderScope = undefined;
      c.save();
      return { assetIds: a.assetIds, selected: a.assetIds.length };
    }),
    define('scope.folder', '按需读取已关联文件夹及子文件夹中的下一段图片。batchSize 可按任务选择 1–200，默认 100；返回已选数量、剩余数量及 hasNext。处理当前范围后用相同 folderId、next=true 继续，直到 hasNext=false；每次可调整 batchSize。', z.object({ folderId: z.string().min(1), next: z.boolean().optional(), batchSize: z.number().int().min(1).max(200).optional() }).strict(), false, true, (a, c) => selectFolderBatch(a.folderId, c, a.next, a.batchSize)),
    define('catalog.stats', '图库图片总数和离线数量。', z.object({}).strict(), false, true, () => d.catalog.getStats()),
    define('tags.list', '读取图库标签。', z.object({}).strict(), false, true, () => d.catalog.listTags()),
    define('collections.list', '读取智能集合及其筛选规则。', z.object({}).strict(), false, true, () => d.catalog.listSmartCollectionsInBackground()),
    define('collections.save', '创建或更新智能集合规则。先读取 collections.list，更新时传原 id；只改变应用内动态筛选定义，不移动照片。', saveSmartCollectionInputSchema, false, false, async (a) => { const result = await d.catalog.saveSmartCollectionInBackground(a); d.changed(); return result; }),
    define('collections.delete', '删除指定智能集合定义，不删除原图；默认集合不可删除。', idSchema, true, false, (a) => { if (!d.catalog.isCustomSmartCollection(a.id)) throw new Error('SMART_COLLECTION_NOT_DELETABLE'); d.catalog.deleteSmartCollection(a.id); d.changed(); return { deleted: a.id }; }),
    define('albums.save', '创建或重命名相册，不移动原文件。', saveCatalogAlbumInputSchema, false, false, (a) => { const r = d.catalog.saveAlbum(a); d.changed(); return r; }),
    define('albums.delete', '删除相册定义，照片保留。', idSchema, true, false, (a) => { d.catalog.deleteAlbum(a.id); d.changed(); return { deleted: a.id }; }),
    define('folders.import', '关联用户明确指定的绝对目录并导入照片，不移动原文件。自动选择首个新关联文件夹，每批最多 100 张；完成当前批后用 scope.folder(next=true) 继续，多个文件夹依次选择。', z.object({ paths: z.array(z.string().min(1)).min(1).max(20) }).strict(), false, false, async (a, c) => {
      if (a.paths.some((p) => !isAbsolute(p))) throw new Error('需要绝对目录');
      const before = new Set(d.catalog.listFolders().filter((item) => item.isRoot).map((item) => item.id));
      const imported = await d.catalog.importFolders(a.paths);
      const folders = d.catalog.listFolders();
      const addedFolders = folders.filter((item) => item.isRoot && !before.has(item.id));
      const selected = addedFolders[0] ? selectFolderBatch(addedFolders[0].id, c) : null;
      d.watchFolders(); d.changed();
      return { imported, folders, addedFolders: addedFolders.map((item) => ({ id: item.id, name: item.name, assetCount: item.assetCount })), scoped: selected?.added ?? 0, scope: selected };
    }),
    define('folders.synchronize', '重新扫描已关联文件夹的新增和离线图片。', z.object({ folderId: z.string().min(1) }).strict(), false, true, async (a) => { const r = await d.catalog.synchronizeFolder(a.folderId); d.changed(); return r; }),
    define('folders.create', '在已关联父目录创建新文件夹，返回名称与 ID。', createCatalogFolderInputSchema, false, false, async (a) => { const r = await d.catalog.createFolder(a); d.watchFolders(); d.changed(); return r; }),
    define('folders.rename', '重命名已关联文件夹并同步目录内 AI 版本位置。', renameCatalogFolderInputSchema, true, false, async (a) => {
      const r = await d.catalog.renameFolder(a);
      for (const item of r.relocations) await d.relocate(item.assetId, { path: item.previousPath, fileName: item.previousFileName });
      d.watchFolders(); d.changed(); return r;
    }),
    define('folders.move', '移动已关联文件夹并同步目录内 AI 版本位置。', moveCatalogFolderInputSchema, true, false, async (a) => {
      const r = await d.catalog.moveFolder(a);
      for (const item of r.relocations) await d.relocate(item.assetId, { path: item.previousPath, fileName: item.previousFileName });
      d.watchFolders(); d.changed(); return r;
    }),
    define('folders.unregister', '取消关联文件夹，保留磁盘文件。', z.object({ folderId: z.string().min(1) }).strict(), true, false, (a) => { const r = d.catalog.unregisterFolder(a.folderId); d.watchFolders(); d.changed(); return r; }),
    define('files.copy', '复制会话照片到已关联目录，保留操作记录。', copyCatalogAssetsInputSchema, false, false, async (a, c) => { scope(a.assetIds, c); const r = await d.files.copy(a); d.changed(); return r; }),
    define('files.rename-many', '批量重命名会话照片，先列出具体新名称供确认。', renameCatalogAssetsInputSchema, true, false, async (a, c) => { scope(a.items.map((item) => item.assetId), c); const r = await d.files.renameMany(a); d.changed(); return r; }),
    define('files.history', '读取文件操作及可撤销状态。', z.object({}).strict(), false, true, () => d.files.listHistory()),
    define('files.undo', '撤销指定文件操作，确认具体记录。', z.object({ operationId: z.string().uuid() }).strict(), true, false, async (a, c) => { scope(d.files.getUndoAssetIds(a.operationId), c); const r = await d.files.undo(a); d.changed(); return r; }),
    define('generation.trash-list', '读取会话照片已移入回收站的 AI 版本。', z.object({ assetIds: ids }).strict(), false, true, (a, c) => { scope(a.assetIds, c); return a.assetIds.map((id) => ({ assetId: id, results: d.generation.listTrashed(id) })); }),
    define('generation.trash', '将指定 AI 结果移入可恢复回收站。', idSchema, true, false, async (a, c) => { resultScope(a.id, c); const r = await d.generation.trash(a.id); d.changed(); return r; }),
    define('generation.restore', '恢复会话照片在回收站中的指定 AI 版本。', idSchema, false, false, async (a, c) => { resultScope(a.id, c, true); const r = await d.generation.restore(a.id); d.changed(); return r; }),
    define('tasks.search', '分页查询应用作业，保留真实状态；不自动授权控制其他会话作业。', listTaskPageInputSchema, false, true, (a) => { const r = d.tasks.listPage(a); return { ...r, items: r.items.map(toRendererTask) }; }),
    define('tasks.control', '暂停、恢复、取消或重试本会话的作业。', taskSchema, false, false, (a, c) => { taskScope(a.taskId, c); return controlTask(a); }),
    define('tasks.control-global', '暂停、恢复、取消或重试 tasks.search 找到的明确任务。操作任务状态，不删除原图或结果；目标不明确时先询问。', taskSchema, false, false, controlTask),
    define('tasks.control-many', '批量控制任务：scope=session 当前会话，batch 指定任务所属批次，ids 明确任务 ID，all 全部任务。先用 tasks.search 查看状态；仅当用户明确说全部/所有时使用 all。pause/resume/cancel/retry 只作用于符合状态的任务，返回处理与跳过数量，不删除结果。', taskManySchema, false, false, (a, c) => {
      const tasks = a.scope === 'session' ? c.session.calls.flatMap((call) => call.taskIds).flatMap((id) => d.tasks.find(id) ?? [])
        : a.scope === 'batch' ? d.tasks.batchForTask(a.taskId!)
          : a.scope === 'ids' ? a.taskIds!.flatMap((id) => d.tasks.find(id) ?? []) : d.tasks.list();
      const eligible = {
        pause: ['queued', 'preparing', 'uploading', 'processing', 'downloading'],
        resume: ['paused'], cancel: ['draft', 'queued', 'paused', 'preparing', 'uploading', 'processing', 'downloading'],
        retry: ['failed', 'canceled']
      }[a.action];
      const unique = [...new Map(tasks.map((task) => [task.id, task])).values()];
      const selected = unique.filter((task) => eligible.includes(task.status) && !(a.action === 'retry' && task.errorCode === 'GENERATION_RESULT_UNCERTAIN'));
      const failed: Array<{ id: string; error: string }> = [];
      let changed = 0;
      for (const task of selected) {
        try { controlTask({ taskId: task.id, action: a.action }); changed += 1; }
        catch (error) { failed.push({ id: task.id, error: error instanceof Error ? error.message : String(error) }); }
      }
      return { scope: a.scope, action: a.action, matched: unique.length, changed, skipped: unique.length - selected.length, failed };
    }),
    define('tasks.reorder', '调整本会话排队任务顺序。', moveQueuedTaskInputSchema, false, false, (a, c) => { taskScope(a.taskId, c); return toRendererTask(d.tasks.moveQueued(a)); }),
    define('tasks.update-generation', '修改本会话尚未执行的生成任务提示词。', updateQueuedGenerationTaskInputSchema, false, true, (a, c) => { taskScope(a.taskId, c); return toRendererTask(d.tasks.updateQueuedGeneration(a)); }),
    define('templates.list', '读取提示词模板候选目录，返回名称和说明；没有说明时提供正文短摘。用户要求 Agent 自行选择模板时，先根据描述筛选候选列表；再按需调用 templates.get 读取候选模板正文后判断是否使用。', z.object({}).strict(), false, true, () => d.templates.listSummaries()),
    define('templates.get', '按模板 ID 读取单个模板的正文和选择信息，不返回示例图片数据。选择模板前，先从 templates.list 候选目录筛选，再读取少数候选的详细正文进行判断。', z.object({ id: z.string().uuid() }).strict(), false, true, (a) => { const { exampleImage: _exampleImage, ...template } = d.templates.get(a.id); return template; }),
    define('templates.save', '创建模板或保存新版本。普通指令可直接使用，正文中的自然语言条件会由程序编译为规则。保留用户的条件和要求；保存后检查返回的 compile_status，invalid 时报告错误或调整原文。', savePromptTemplateInputSchema, false, false, async (a, c) => {
      const result = await saveCompiledTemplate(d.templates, d.providers, a, c?.signal);
      d.changed();
      return result;
    }),
    define('templates.save-batch', '批量保存最多 50 项模板；每项和 templates.save 使用同一编译流程。返回成功和失败的详情。', templateBatchSchema, false, false, async (a, c) => {
      const templates: unknown[] = [];
      const failed: Array<{ name: string; error: string }> = [];
      try {
        for (const item of a.templates) {
          c?.signal?.throwIfAborted();
          try { templates.push(await saveCompiledTemplate(d.templates, d.providers, item, c?.signal)); }
          catch (error) {
            c?.signal?.throwIfAborted();
            failed.push({ name: item.name, error: error instanceof Error ? error.message : String(error) });
          }
        }
      } finally {
        if (templates.length) d.changed();
      }
      return { saved: templates.length, templates, failed };
    }),
    define('generation.plan-shots', '根据文生图提示词规划 2 至 8 张独立作品的动作、角度或构图变化，返回每张的建议，不创建任务。与批量工作区的动作规划共用同一模型调用。', z.object({
      prompt: z.string().trim().min(1).max(50_000), count: z.number().int().min(2).max(8)
    }).strict(), false, false, async (a, c) => ({ poses: await planTextShots(a.prompt, a.count, d.providers, c.signal) })),
    define('templates.set-examples', '把当前会话中选中的图片分别设为现有模板的示例图。先用 templates.list 查模板 ID，再将每个 templateId 与 assetId 明确配对；一个模板只能有一张示例图，多个模板可以批量分配。', templateExamplesSchema, false, false, async (a, c) => {
      scope(a.assignments.map((item) => item.assetId), c);
      const saved: Array<{ templateId: string; assetId: string; version: number }> = [];
      const failed: Array<{ templateId: string; assetId: string; error: string }> = [];
      for (const { templateId, assetId } of a.assignments) {
        try {
          const template = d.templates.get(templateId);
          const path = await d.imageCache.getOrCreate(assetId, 'thumbnail', undefined, 'visible');
          if (!path) throw new Error('图片不可用或缩略图生成失败');
          const exampleImage = `data:image/jpeg;base64,${(await readFile(path)).toString('base64')}`;
          const updated = d.templates.save({ id: templateId, name: template.name, description: template.description, body: template.body, plan: template.plan, exampleImage }, template.compilationStatus === 'compiled' ? 'compiled' : template.compilationStatus ? 'pending' : undefined);
          saved.push({ templateId, assetId, version: updated.version });
        } catch (error) {
          failed.push({ templateId, assetId, error: error instanceof Error ? error.message : String(error) });
        }
      }
      if (saved.length) d.changed();
      return { saved, failed };
    }),
    define('templates.archive', '归档指定提示词模板，使其不再用于新任务，历史任务和版本保留。', idSchema, true, false, (a) => { d.templates.archive(a.id); d.changed(); return { archived: a.id }; }),
    define('templates.archive-batch', '批量归档指定提示词模板，最多 100 个；只接受 templates.list 返回的现有模板 ID；回执会分别列出成功与失败。', templateIdsSchema, true, false, (a) => { const archived: string[] = []; const failed: Array<{ id: string; error: string }> = []; for (const id of a.ids) { try { d.templates.archive(id); archived.push(id); } catch (error) { failed.push({ id, error: error instanceof Error ? error.message : String(error) }); } } if (archived.length) d.changed(); return { archived, count: archived.length, failed }; }),
    define('export.presets', '读取导出预设。', z.object({}).strict(), false, true, () => d.exportPresets.list()),
    define('export.preset-save', '保存导出预设，包含尺寸、格式和文件命名。', saveExportPresetInputSchema, false, false, (a) => d.exportPresets.save(a)),
    define('export.preset-delete', '删除指定导出预设，已导出文件不变。', idSchema, true, false, (a) => { d.exportPresets.delete(a.id); return { deleted: a.id }; }),
    define('settings.read', '读取程序通用设置，不含模型密钥。', z.object({}).strict(), false, true, () => d.settings.get()),
    define('settings.update', '修改主题、语言或缓存上限等通用设置，其余设置保留。生成文件存储方式请使用 settings.storage-mode 并确认。', appSettingsSchema.omit({ generationStorageMode: true }).partial().strict(), false, true, async (a) => { const r = await d.settings.save(appSettingsSchema.parse({ ...await d.settings.get(), ...a })); await d.settingsChanged(); d.changed(); return r; }),
    define('settings.storage-mode', '修改后续 AI 生成文件的存储方式，可能影响生成版本的位置，需要确认。', z.object({ generationStorageMode: appSettingsSchema.shape.generationStorageMode }).strict(), true, true, async (a) => { const r = await d.settings.save(appSettingsSchema.parse({ ...await d.settings.get(), ...a })); await d.settingsChanged(); d.changed(); return r; }),
    define('app.diagnostics', '读取应用运行诊断和完整性状态，不包含密钥。', z.object({}).strict(), false, true, () => d.diagnostics())
  ];
}
