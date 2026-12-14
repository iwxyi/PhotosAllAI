import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { updateCatalogMetadataInputSchema, updateCatalogTagsInputSchema, agentTemplatePlanSchema, ruleAspectRatioSchema, type AgentCall, type AgentSession, type AgentTemplatePlan } from '@photoallisai/contracts';
import { buildPhotoTemplatePrompt, planTemplateForPhoto } from '@photoallisai/domain';
import type { TemplateService } from './template-service';
import type { CatalogService } from './catalog-service';
import type { ProviderService } from './provider-service';
import type { AnalysisService } from './analysis-service';
import type { GenerationService } from './generation-service';
import type { FileOperationService } from './file-operation-service';
import type { TaskService } from './task-service';
import type { LocalImageAnalysis } from './local-image-analysis';
import { hashDistance } from './local-image-analysis';

export type AgentToolContext = { session: AgentSession; call: AgentCall; signal: AbortSignal; save(): void };
export type AgentTool = {
  name: string; description: string; schema: z.ZodType; approval: boolean; replayable: boolean;
  execute(args: unknown, context: AgentToolContext): Promise<{ waiting?: boolean; result?: unknown }>;
};
export type AgentToolDependencies = {
  catalog: Pick<CatalogService, 'listAssetPage' | 'listFolders' | 'updateMetadata' | 'updateTags'>;
  providers: Pick<ProviderService, 'list'>;
  analysis: Pick<AnalysisService, 'list'>;
  templates: Pick<TemplateService, 'get'>;
  generation: Pick<GenerationService, 'list'>;
  files: Pick<FileOperationService, 'move' | 'removeFromCatalog'>;
  tasks: Pick<TaskService, 'enqueue' | 'find'>;
  localImages: Pick<LocalImageAnalysis, 'inspect' | 'scanSimilar' | 'scanPage' | 'scanMembers' | 'scanUnavailable' | 'rankCandidates'>;
  wake(): void;
  changed(): void;
  inspect(input: { assetIds: string[]; resultIds: string[]; goal: string }, signal: AbortSignal): Promise<unknown>;
};

const ids = z.array(z.string().min(1)).min(1).max(500).refine((v) => new Set(v).size === v.length, 'Duplicate asset IDs');
const scoped = z.object({ assetIds: ids }).strict();

export function createAgentTools(d: AgentToolDependencies): AgentTool[] {
  const define = <T extends z.ZodType>(name: string, description: string, schema: T, approval: boolean, replayable: boolean,
    run: (args: z.output<T>, ctx: AgentToolContext) => unknown | Promise<unknown>): AgentTool => ({
      name, description, schema, approval, replayable,
      execute: async (raw, ctx) => ({ result: await run(schema.parse(raw), ctx) })
    });
  const scope = (assetIds: string[], ctx: AgentToolContext) => {
    if (assetIds.some((id) => !ctx.session.assetIds.includes(id))) throw new Error('图片超出会话范围，请用 scope.request 申请扩展，或使用新的选择开启会话。');
    let found = 0;
    for (let offset = 0; offset < assetIds.length; offset += 500) {
      found += d.catalog.listAssetPage({ assetIds: assetIds.slice(offset, offset + 500), workflow: false, limit: 500 }).items.length;
    }
    if (found !== assetIds.length) throw new Error('部分图片已移出图库，请重新选择。');
  };
  const templatePlanInput = z.object({
    templateId: z.string().uuid(), assetIds: ids.max(100),
    instruction: z.string().max(8000).default(''),
    overrides: z.array(z.object({
      assetId: z.string().min(1), instruction: z.string().max(8000).optional(),
      aspectRatio: ruleAspectRatioSchema.optional(),
      analysisActionIds: z.array(z.string().min(1)).max(100).optional()
    }).strict()).max(100).default([])
  }).strict().refine((input) =>
    new Set(input.overrides.map((item) => item.assetId)).size === input.overrides.length
      && input.overrides.every((item) => input.assetIds.includes(item.assetId)),
  '每张照片最多一项覆盖，且必须属于本次计划');
  const findTemplatePlan = (id: string, c: AgentToolContext): AgentTemplatePlan => {
    const call = c.session.calls.find((item) => item.id === id && item.name === 'templates.plan' && item.status === 'done');
    if (!call?.templatePlan) throw new Error('未找到当前会话的模板处理计划。');
    return call.templatePlan;
  };
  const jobSchema = z.object({ assetIds: ids, providerProfileId: z.string().uuid(),
    kind: z.enum(['analysis', 'collection-analysis', 'generation']),
    templatePlanId: z.string().uuid().optional(),
    prompt: z.string().max(20000).default(''), count: z.number().int().min(1).max(8).default(1),
    sourceResultId: z.string().uuid().optional(),
    inputSources: z.array(z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('asset'), assetId: z.string().min(1) }),
      z.object({ kind: z.literal('result'), resultId: z.string().uuid() })
    ])).min(1).max(8).optional()
  }).strict().superRefine((v, ctx) => {
    if (v.kind === 'generation' && !v.templatePlanId && !v.prompt.trim()) ctx.addIssue({ code: 'custom', message: '生成需要明确提示词或模板计划' });
    if (v.templatePlanId && (v.kind !== 'generation' || v.prompt.trim())) {
      ctx.addIssue({ code: 'custom', message: '按模板计划生成时使用计划中的逐图提示词' });
    }
    if (v.kind !== 'collection-analysis' && v.assetIds.length > 100) ctx.addIssue({ code: 'custom', message: '单次图片分析或生成最多 100 张；大文件夹请使用 scope.folder 分批继续' });
    if (v.kind === 'collection-analysis' && v.assetIds.length > 200) ctx.addIssue({ code: 'custom', message: '单次联合分析最多 200 张；请选择有比较意义的候选组，并对其他图片继续调用' });
    if (v.kind !== 'generation' && v.count !== 1) ctx.addIssue({ code: 'custom', message: '分析数量必须为 1' });
    if (v.kind === 'collection-analysis' && v.assetIds.length < 2) ctx.addIssue({ code: 'custom', message: '集合分析至少需要两张图片的分析结果' });
    if (v.kind === 'generation' && v.assetIds.length * v.count > 100) ctx.addIssue({ code: 'custom', message: '一次最多生成 100 张' });
    if (v.sourceResultId && (v.kind !== 'generation' || v.assetIds.length !== 1)) ctx.addIssue({ code: 'custom', message: '迭代源版本必须对应单张图片生成' });
    if (v.inputSources && (v.kind !== 'generation' || v.assetIds.length !== 1)) ctx.addIssue({ code: 'custom', message: '组合输入每次对应一张输出图片' });
    if (v.inputSources && v.sourceResultId) ctx.addIssue({ code: 'custom', message: '请使用 inputSources 指定全部输入' });
  });
  const jobs: AgentTool = {
    name: 'jobs.submit', description: '对本次明确指定的图片提交分析、联合分析或 AI 生成并等待结果。每次调用只处理给定图片，工具不会自动按固定数量拆组；可依据目标和已有结果反复调用。联合分析适合有比较意义的候选组，单次最多 200 张且需要已有单图分析，不能据此声称分析了整个文件夹。生成可用 inputSources 按顺序指定 1–8 张原图或已有结果，首项是主图和输出归属；多图合成需在 prompt 写清各图角色。count 是本次候选数量。sourceResultId 是旧版单图迭代参数；优先使用 inputSources。必须先检查所有输入图片和引用的生成结果。使用模板时先 templates.plan，再传 templatePlanId 和计划中可生成的 assetIds，逐图提示词和参数直接使用已保存的计划。',
    schema: jobSchema, approval: false, replayable: true,
    execute: async (raw, ctx) => {
      const args = jobSchema.parse(raw);
      if (!ctx.call.taskIds.length) scope(args.assetIds, ctx);
      const templatePlan = args.templatePlanId ? findTemplatePlan(args.templatePlanId, ctx) : undefined;
      const plannedByAsset = new Map(templatePlan?.items.map((item) => [item.assetId, item]));
      if (templatePlan && args.assetIds.some((id) => plannedByAsset.get(id)?.status !== 'ready')) {
        throw new Error('只能提交计划中标记可生成的照片；跳过的照片和待复核照片请先处理。');
      }
      if (templatePlan && !ctx.call.taskIds.length) {
        if (d.templates.get(templatePlan.templateId).version !== templatePlan.templateVersion) throw new Error('模板已更新，请重新生成并核对计划。');
        for (const id of args.assetIds) {
          const planned = plannedByAsset.get(id)!;
          const latest = d.analysis.list(id)[0];
          if (latest?.id !== planned.analysisRevisionId || Boolean(latest?.result.facts) !== planned.factsAvailable) {
            throw new Error('照片分析已更新或失效，请重新生成并核对计划。');
          }
        }
        const reused = ctx.session.calls.some((call) => call.id !== ctx.call.id && call.name === 'jobs.submit'
          && call.arguments.templatePlanId === args.templatePlanId && call.taskIds.length
          && args.assetIds.some((id) => (call.arguments.assetIds as string[] | undefined)?.includes(id)));
        if (reused) throw new Error('这些照片已提交过此计划，请查看现有任务或单独重试失败项。');
      }
      if (args.kind === 'generation') {
        const currentCalls = ctx.session.calls.slice(ctx.session.requestCallStart ?? 0);
        if (!currentCalls.some((c) => c.name === 'runtime.plan' && c.status === 'done')) throw new Error('生成前请先记录当前要求的行动方案。');
        if (args.assetIds.some((id) => !currentCalls.some((c) => c.name === 'vision.inspect' && c.status === 'done' && (c.arguments.assetIds as string[]).includes(id)))) throw new Error('生成前必须按当前要求实际检查每张图片，再决定如何生成。');
        if (args.sourceResultId && !d.generation.list(args.assetIds[0]!).some((r) => r.id === args.sourceResultId)) throw new Error('迭代源不属于当前图片');
        if (args.sourceResultId && !currentCalls.some((c) => c.name === 'vision.inspect' && c.status === 'done' && (c.arguments.resultIds as string[] | undefined)?.includes(args.sourceResultId!))) throw new Error('必须先检查迭代源版本，再根据实际问题继续修图。');
        if (args.inputSources) {
          const primary = args.inputSources[0]!;
          const primaryResult = primary.kind === 'result' ? d.generation.list(args.assetIds[0]!).find((result) => result.id === primary.resultId) : null;
          if (primary.kind === 'asset' && primary.assetId !== args.assetIds[0] || primary.kind === 'result' && !primaryResult) throw new Error('首个输入必须属于输出主图');
          const sourceAssets = args.inputSources.filter((input): input is { kind: 'asset'; assetId: string } => input.kind === 'asset').map((input) => input.assetId);
          scope(sourceAssets, ctx);
          if (sourceAssets.some((id) => !currentCalls.some((call) => call.name === 'vision.inspect' && call.status === 'done' && (call.arguments.assetIds as string[] | undefined)?.includes(id)))) throw new Error('必须先检查所有输入原图');
          const sourceResults = args.inputSources.filter((input): input is { kind: 'result'; resultId: string } => input.kind === 'result').map((input) => input.resultId);
          if (sourceResults.some((id) => !ctx.session.assetIds.some((assetId) => d.generation.list(assetId).some((result) => result.id === id)))) throw new Error('生成结果超出会话图片范围');
          if (sourceResults.some((id) => !currentCalls.some((call) => call.name === 'vision.inspect' && call.status === 'done' && (call.arguments.resultIds as string[] | undefined)?.includes(id)))) throw new Error('必须先检查所有输入生成结果');
        }
      }
      if (!ctx.call.taskIds.length) {
        const profile = (await d.providers.list()).find((p) => p.id === args.providerProfileId && p.enabled);
        if (!profile || profile.purpose !== (args.kind === 'generation' ? 'generation' : 'vision')) throw new Error('模型不可用或类型不匹配');
      }
      const total = args.kind === 'collection-analysis' ? 1 : args.assetIds.length * args.count;
      if (!ctx.call.taskIds.length) {
        if (args.kind === 'generation') {
          if (ctx.session.outputs + total > 100) throw new Error('生成预算已达到 100 张，请在新的请求中继续。');
          ctx.session.outputs += total;
        }
        ctx.call.taskIds = Array.from({ length: total }, () => randomUUID());
        ctx.save();
      }
      for (const [index, id] of ctx.call.taskIds.entries()) {
        if (d.tasks.find(id)) continue;
        const assetId = args.kind === 'collection-analysis' ? null : args.assetIds[Math.floor(index / args.count)]!;
        const planned = assetId ? plannedByAsset.get(assetId) : undefined;
        d.tasks.enqueue({ kind: args.kind, assetId: args.kind === 'collection-analysis' ? null : assetId,
          payload: args.kind === 'generation' ? {
            providerProfileId: args.providerProfileId, batchId: ctx.call.id, submissionId: ctx.call.id,
            prompt: planned?.prompt ?? args.prompt, resultIndex: index % args.count + 1, storageMode: 'managed', agentSessionId: ctx.session.id,
            ...(templatePlan && planned ? {
              task_type: 'planned', plan_id: args.templatePlanId, templateId: templatePlan.templateId,
              templateVersion: templatePlan.templateVersion, userInstruction: planned.userInstruction,
              disabledActionIds: planned.disabledActionIds,
              ...(planned.analysisRevisionId ? { analysisRevisionId: planned.analysisRevisionId } : {}),
              ...(planned.aspectRatio ? { aspectRatio: planned.aspectRatio } : {})
            } : {}),
            ...(args.sourceResultId ? { sourceResultId: args.sourceResultId } : {}),
            ...(args.inputSources ? { inputSources: args.inputSources } : {})
          } : args.kind === 'collection-analysis' ? {
            providerProfileId: args.providerProfileId, assetIds: args.assetIds, agentSessionId: ctx.session.id
          } : { providerProfileId: args.providerProfileId, mode: 'full', batchId: ctx.call.id,
            submissionId: ctx.call.id, assetIds: [assetId!], agentSessionId: ctx.session.id }
        }, id);
      }
      d.wake();
      const tasks = ctx.call.taskIds.map((id) => d.tasks.find(id)!);
      if (tasks.some((t) => !['completed', 'failed', 'canceled'].includes(t.status))) return { waiting: true };
      ctx.call.resultIds = tasks.flatMap((t) => {
        const generated = t.result?.generation as { id?: string } | undefined;
        return typeof generated?.id === 'string' ? [generated.id] : [];
      });
      d.changed();
      return { result: tasks.map((t) => ({ id: t.id, assetId: t.assetId, status: t.status, result: t.result, error: t.errorCode })) };
    }
  };
  return [
    define('images.scan-similar', '对整个文件夹、相册、当前会话完整图片范围或指定图片集合进行本地相似检索；大范围相册/文件夹跨页读取，结果按组分页读取。指定 sessionScope=true 可直接扫描会话中的完整多选范围，不要逐页漏掉跨页重复。只提供候选分组，不自动加标签或打星，也不能识别姿态与语义。大范围扫描可能耗时，可暂停 Agent。', z.object({
      folderId: z.string().min(1).optional(), albumId: z.string().uuid().optional(), assetIds: ids.optional(), sessionScope: z.boolean().optional(),
      maxDistance: z.number().int().min(0).max(8).default(4)
    }).strict().refine((a) => Number(!!a.folderId) + Number(!!a.albumId) + Number(!!a.assetIds) + Number(!!a.sessionScope) === 1, '指定一个扫描范围'), false, true, async (a, c) => {
      const assetIds = a.sessionScope ? [...c.session.assetIds] : a.assetIds ? [...a.assetIds] : [];
      if (a.assetIds) scope(a.assetIds, c);
      else {
        let cursor = null;
        do {
          c.signal.throwIfAborted();
          const page = d.catalog.listAssetPage({ folderId: a.folderId ?? null, albumId: a.albumId ?? null,
            workflow: false, mediaType: 'image', mergeRawPairs: true, limit: 500, cursor });
          assetIds.push(...page.items.map((item) => item.id));
          cursor = page.nextCursor;
        } while (cursor);
      }
      return { requested: assetIds.length, ...await d.localImages.scanSimilar(assetIds, c.signal, a.maxDistance) };
    }),
    define('images.scan-page', '读取本地相似扫描的后续分组；scanId 来自 images.scan-similar，offset 使用上页返回的 nextOffset。每组先返回前 20 张和 groupSizes，需要完整成员时调用 images.scan-members。', z.object({ scanId: z.string().uuid(), offset: z.number().int().nonnegative() }).strict(), false, true, (a) => d.localImages.scanPage(a.scanId, a.offset)),
    define('images.scan-members', '按需读取某个相似分组的完整成员。groupIndex 从 0 开始，offset 从 0 开始或使用上页 nextOffset。一次最多 100 张，扫描结果失效时重新扫描。', z.object({ scanId: z.string().uuid(), groupIndex: z.number().int().nonnegative(), offset: z.number().int().nonnegative().default(0) }).strict(), false, true, (a) => d.localImages.scanMembers(a.scanId, a.groupIndex, a.offset)),
    define('images.scan-unavailable', '按页读取相似扫描中不可读的图片 ID；用于说明哪些图片未覆盖。', z.object({ scanId: z.string().uuid(), offset: z.number().int().nonnegative().default(0) }).strict(), false, true, (a) => d.localImages.scanUnavailable(a.scanId, a.offset)),
    define('images.rank-candidates', '在完整文件夹、相册、当前会话完整图片范围或已授权图片范围内，按本地曝光剪切、细节与感知相似度提取去重候选。多选范围请用 sessionScope=true，确保全局去重。返回的是技术候选，不是审美排名；选片还需 Agent 跨候选视觉复核，且应注明不可读数量。', z.object({
      folderId: z.string().min(1).optional(), albumId: z.string().uuid().optional(), assetIds: ids.optional(), sessionScope: z.boolean().optional(), count: z.number().int().min(1).max(100).default(20)
    }).strict().refine((a) => Number(!!a.folderId) + Number(!!a.albumId) + Number(!!a.assetIds) + Number(!!a.sessionScope) === 1, '指定一个筛选范围'), false, true, async (a, c) => {
      const assetIds = a.sessionScope ? [...c.session.assetIds] : a.assetIds ? [...a.assetIds] : [];
      if (a.assetIds) scope(a.assetIds, c);
      else {
        let cursor = null;
        do {
          c.signal.throwIfAborted();
          const page = d.catalog.listAssetPage({ folderId: a.folderId ?? null, albumId: a.albumId ?? null,
            workflow: false, mediaType: 'image', mergeRawPairs: true, limit: 500, cursor });
          assetIds.push(...page.items.map((item) => item.id));
          cursor = page.nextCursor;
        } while (cursor);
      }
      return d.localImages.rankCandidates(assetIds, a.count, c.signal);
    }),
    define('images.metrics', '本地计算指定图片的亮度、暗部/亮部比例、边缘能量、色彩丰富度和感知哈希，不调用 AI。指标只是筛选线索，不能单凭边缘能量认定失焦，也不能单凭亮度判定照片好坏。一次最多 200 张；可多次调用并跨范围比较。', z.object({ assetIds: ids.max(200) }).strict(), false, true, async (a, c) => {
      scope(a.assetIds, c);
      const report = await d.localImages.inspect(a.assetIds, c.signal);
      return { requested: a.assetIds.length, processed: report.items.length, ...report };
    }),
    define('images.similar', '本地比较本次指定图片的感知哈希，返回可能相似的图片对；不调用 AI，也不自动标记。可把不同页面的候选图片一起传入以跨页面比较；一次最多 200 张。感知哈希对裁剪、姿势变化和不同构图不可靠，需复核。', z.object({ assetIds: ids.max(200), maxDistance: z.number().int().min(0).max(16).default(8) }).strict(), false, true, async (a, c) => {
      scope(a.assetIds, c);
      const report = await d.localImages.inspect(a.assetIds, c.signal);
      const pairs: Array<{ firstId: string; secondId: string; distance: number }> = [];
      for (let first = 0; first < report.items.length; first++) for (let second = first + 1; second < report.items.length; second++) {
        const distance = hashDistance(report.items[first]!.hash, report.items[second]!.hash);
        if (distance <= a.maxDistance) pairs.push({ firstId: report.items[first]!.assetId, secondId: report.items[second]!.assetId, distance });
      }
      return { requested: a.assetIds.length, processed: report.items.length, unavailable: report.unavailable,
        pairs: pairs.sort((left, right) => left.distance - right.distance).slice(0, 500), pairCount: pairs.length,
        truncated: pairs.length > 500 };
    }),
    define('catalog.read', '读取明确指定的范围内照片（含评分、标签、文件名）；不推断图片内容。', scoped, false, true, (a, c) => scope(a.assetIds, c)),
    define('catalog.folders', '列出图库已注册的文件夹。', z.object({}).strict(), false, true, () => d.catalog.listFolders()),
    define('providers.list', '列出可用模型、用途和默认配置，不含密钥。', z.object({}).strict(), false, true, async () => (await d.providers.list()).map((p) => ({ id: p.id, name: p.name, purpose: p.purpose, enabled: p.enabled, isDefault: p.isDefault, modelId: p.modelId }))),
    define('runtime.plan', '记录当前目标的可交付结果、行动步骤、分支/等待条件和验收标准。适用于修图、文件管理、表格、配置和混合任务；这是对用户负责的简明执行计划，不是内部思维链。简单任务可直接调用工具，不必为了形式创建计划。', z.object({ goal: z.string().min(1).max(4000), steps: z.array(z.string().min(1).max(1000)).min(1).max(20), acceptance: z.array(z.string().min(1).max(1000)).min(1).max(20) }).strict(), false, true, (a) => a),
    define('vision.inspect', '实际查看原图和/或生成结果。原图用于专业逐图诊断；生成结果与对应原图一起检查是否达标、是否改变身份或出现伪影。最多一次 4 张原图和 4 个结果，分批检查。', z.object({ assetIds: ids.max(4), resultIds: z.array(z.string().uuid()).max(4).default([]), goal: z.string().min(1).max(8000) }).strict(), false, true, (a, c) => { scope(a.assetIds, c); if (a.resultIds.some((id) => !a.assetIds.some((assetId) => d.generation.list(assetId).some((r) => r.id === id)))) throw new Error('结果不属于指定图片'); return d.inspect(a, c.signal); }),
    define('analysis.read', '读取已有图片分析。修图前必须优先调用；返回空 revisions 的图片需要用 jobs.submit 的 kind=analysis 提交分析并等待真实结果后再次读取。分析是诊断依据，不能替代 vision.inspect 的真实像素检查。', scoped, false, true, (a, c) => { scope(a.assetIds, c); return a.assetIds.map((id) => ({ assetId: id, revisions: d.analysis.list(id).slice(0, 1) })); }),
    define('generation.read', '读取范围内照片的 AI 生成版本。', scoped, false, true, (a, c) => { scope(a.assetIds, c); return a.assetIds.map((id) => ({ assetId: id, results: d.generation.list(id) })); }),
    define('metadata.update', '批量修改图片评分（0 到 5）、收藏、颜色或旗标。调用前先向用户展示图片名称、数量、具体字段与依据；运行时会再次要求确认。', updateCatalogMetadataInputSchema, true, true, (a, c) => { scope(a.assetIds, c); const result = d.catalog.updateMetadata(a); d.changed(); return result; }),
    define('tags.update', '为明确图片批量添加或移除标签。调用前先向用户展示图片名称、数量、标签变更与依据；运行时会再次要求确认。', updateCatalogTagsInputSchema, true, true, (a, c) => { scope(a.assetIds, c); const result = d.catalog.updateTags(a); d.changed(); return result; }),
    define('templates.plan', '按模板为本会话照片生成确定性逐图计划并保存快照，不调用生图。普通模板可以直接规划，条件模板复用已有的原子事实；缺少事实的照片列为待复核，可只分析这些照片再重算。明确区分 ready、skip 和 needs_review。使用返回的 planId 提交，不能根据预览文字重新拼接。', templatePlanInput, false, true, (a, c) => {
      scope(a.assetIds, c);
      if (!c.call.templatePlan) {
        const template = d.templates.get(a.templateId);
        const photos = new Map(d.catalog.listAssetPage({ assetIds: a.assetIds, workflow: false, limit: 100 }).items.map((item) => [item.id, item]));
        const overrides = new Map(a.overrides.map((item) => [item.assetId, item]));
        const items = a.assetIds.map((assetId) => {
          c.signal.throwIfAborted();
          const revision = d.analysis.list(assetId)[0];
          const override = overrides.get(assetId);
          const result = revision?.result;
          const decision = planTemplateForPhoto(template, result?.facts);
          const selectedActions = new Set(override?.analysisActionIds ?? []);
          const analysis = result ? { ...result, generativeActions: result.generativeActions.map((action) => ({
            ...action, enabled: action.enabled && selectedActions.has(action.id)
          })) } : undefined;
          const prepared = buildPhotoTemplatePrompt(template, analysis, [a.instruction, override?.instruction ?? ''], decision);
          const error = prepared.error ?? (!prepared.prompt || prepared.prompt.length > 50_000 || prepared.userInstruction.length > 20_000 ? '生成指令为空或超过长度上限。' : undefined);
          return {
            assetId, fileName: photos.get(assetId)?.fileName ?? assetId,
            status: decision.status === 'ready' && error ? 'needs_review' : decision.status,
            reasons: [...decision.reasons, ...(decision.status === 'ready' && error ? [error] : [])],
            matched: decision.matched, variant: decision.variant, filledSlots: decision.filled_slots,
            prompt: prepared.prompt, userInstruction: prepared.userInstruction, analysisRevisionId: revision?.id,
            factsAvailable: Boolean(result?.facts), disabledActionIds: [
              ...(result?.generativeActions.filter((action) => action.enabled && !selectedActions.has(action.id)).map((action) => action.id) ?? []),
              ...prepared.disabledActionIds
            ],
            aspectRatio: override?.aspectRatio ?? decision.final_params.aspect_ratio
          };
        });
        c.call.templatePlan = agentTemplatePlanSchema.parse({ templateId: template.id, templateVersion: template.version, templateName: template.name, items });
        c.save();
      }
      const { items, ...template } = c.call.templatePlan;
      return {
        ...template, planId: c.call.id,
        ready: items.filter((item) => item.status === 'ready').length,
        skipped: items.filter((item) => item.status === 'skip').length,
        needsReview: items.filter((item) => item.status === 'needs_review').length,
        items: items.map(({ assetId, fileName, status, reasons, matched, variant, aspectRatio }) => ({
          assetId, fileName, status, reasons: reasons.map((reason) => reason.slice(0, 240)).slice(0, 4), matched, variant, aspectRatio
        }))
      };
    }),
    define('templates.plan-read', '读取会话内某张照片的完整模板编排输出，包括命中、填槽、最终提示词、比例及使用的分析版本。', z.object({ planId: z.string().uuid(), assetId: z.string().min(1) }).strict(), false, true, (a, c) => {
      scope([a.assetId], c);
      const row = findTemplatePlan(a.planId, c).items.find((item) => item.assetId === a.assetId);
      if (!row) throw new Error('指定照片不在此计划中。');
      return row;
    }),
    jobs,
    define('tasks.read', '读取此会话关联的作业状态。', z.object({}).strict(), false, true, (_a, c) => c.session.calls.flatMap((call) => call.taskIds).map((id) => { const t = d.tasks.find(id); return t ? { id, status: t.status, progress: t.progress, error: t.errorCode } : { id, status: 'missing' }; })),
    define('files.move', '移动范围内照片到已注册文件夹，保留文件操作记录。需要确认。', scoped.extend({ targetFolderId: z.string().min(1) }), true, false, async (a, c) => { scope(a.assetIds, c); const result = await d.files.move({ ...a, includeCompanions: false }); d.changed(); return result; }),
    define('files.remove', '仅移出图库，磁盘原文件保留。需要确认。不是永久删除。', scoped, true, false, async (a, c) => { scope(a.assetIds, c); const result = await d.files.removeFromCatalog(a); d.changed(); return result; }),
    { name: 'runtime.wait', description: '等待指定秒数（最多一天），随后继续观察；不阻塞任务执行器。', schema: z.object({ seconds: z.number().int().min(1).max(86400) }).strict(), approval: false, replayable: true,
      execute: async (raw, c) => {
        const a = z.object({ seconds: z.number().int().min(1).max(86400) }).parse(raw);
        if (c.call.wakeAt === null) { c.call.wakeAt = Date.now() + a.seconds * 1000; c.save(); }
        return c.call.wakeAt > Date.now() ? { waiting: true } : { result: { waitedSeconds: a.seconds } };
      } }
  ];
}
