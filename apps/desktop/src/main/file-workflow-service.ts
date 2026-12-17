import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileWorkflowConfigSchema, listCatalogAssetsInputSchema, type CatalogAsset, type CatalogAssetPage, type CatalogFolder, type FileWorkflowBinding, type FileWorkflowConfig, type FileWorkflowPreset, type FileWorkflowScope, type ListCatalogAssetsInput } from '@photoallisai/contracts';
import type { CatalogService } from './catalog-service';
import { matchWorkflowFilesIsolated, type WorkflowMatch, type WorkflowMatchFile } from './file-workflow-matcher';
import { identifyMediaFormat } from './media-format-registry';
import { quarantineInvalidRegularFile, replaceRegularFileSafely } from './safe-file-write';

const emptyPage = (): CatalogAssetPage => ({ items: [], totalCount: 0, nextCursor: null });

export function resolveFileWorkflow(config: FileWorkflowConfig, folders: CatalogFolder[], folderId: string | null, albumId: string | null, folderIndex?: ReadonlyMap<string, CatalogFolder>): { preset: FileWorkflowPreset | null; owner: string | null } {
  const presetFor = (binding: FileWorkflowBinding): FileWorkflowPreset | null => binding.mode === 'off' ? null : binding.mode === 'custom' ? binding.preset : config.presets.find((preset) => preset.id === binding.presetId) ?? null;
  if (albumId && config.albums[albumId]) return { preset: presetFor(config.albums[albumId]!), owner: null };
  let current = folderId;
  const visited = new Set<string>();
  while (current && !visited.has(current)) {
    visited.add(current);
    const binding = config.folders[current];
    if (binding) return { preset: presetFor(binding), owner: current };
    current = (folderIndex?.get(current) ?? folders.find((folder) => folder.id === current))?.parentId ?? null;
  }
  return { preset: config.presets.find((preset) => preset.id === config.defaultPresetId) ?? null, owner: null };
}

type WorkflowMembership = {
  count: number;
  enabled: boolean;
  entries: Map<string, WorkflowMatch>;
  groups: Map<string, WorkflowMatch[]>;
  presets: Map<string, FileWorkflowPreset>;
};

export class FileWorkflowService {
  readonly #path: string;
  readonly #catalog: CatalogService;
  #saving: Promise<unknown> = Promise.resolve();
  #publishing: Promise<void> = Promise.resolve();
  #shutdown = new AbortController();
  #activePages = new Set<Promise<CatalogAssetPage>>();
  #membership: { key: string; value: Promise<WorkflowMembership>; resolved?: WorkflowMembership } | undefined;
  #projectionInFlight = new Map<string, Promise<{ items: CatalogAsset[]; status: NonNullable<CatalogAssetPage['workflowStatus']> }>>();
  constructor(settingsPath: string, catalog: CatalogService) { this.#path = settingsPath; this.#catalog = catalog; }

  async get(): Promise<FileWorkflowConfig> {
    try {
      return fileWorkflowConfigSchema.parse(JSON.parse(await readFile(this.#path, 'utf8')));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return fileWorkflowConfigSchema.parse({});
      if (error instanceof SyntaxError || (error instanceof Error && error.name === 'ZodError')) {
        await quarantineInvalidRegularFile(this.#path);
        return fileWorkflowConfigSchema.parse({});
      }
      throw error;
    }
  }

  save(input: FileWorkflowConfig): Promise<FileWorkflowConfig> {
    const operation = this.#saving.then(async () => {
      const config = fileWorkflowConfigSchema.parse(input);
      const previous = await this.get();
      if (config.revision !== previous.revision) throw new Error('流程配置已在其他位置更新，请重新打开后修改。');
      config.revision += 1;
      await mkdir(path.dirname(this.#path), { recursive: true });
      await replaceRegularFileSafely(this.#path, Buffer.from(JSON.stringify(config, null, 2)));
      return config;
    });
    this.#saving = operation.catch(() => undefined);
    return operation;
  }

  async stop(): Promise<void> {
    this.#shutdown.abort();
    await Promise.allSettled(this.#activePages);
  }

  async page(rawInput: ListCatalogAssetsInput, override?: FileWorkflowConfig, preview = false): Promise<CatalogAssetPage> {
    if (this.#shutdown.signal.aborted) return emptyPage();
    const pending = this.#readPage(rawInput, override, preview);
    this.#activePages.add(pending);
    try {
      return await pending;
    } catch (error) {
      if (error === this.#shutdown.signal.reason) return emptyPage();
      throw error;
    } finally {
      this.#activePages.delete(pending);
    }
  }

  async #readPage(rawInput: ListCatalogAssetsInput, override: FileWorkflowConfig | undefined, preview: boolean): Promise<CatalogAssetPage> {
    const input = listCatalogAssetsInputSchema.parse(rawInput);
    const config = override ?? await this.get();
    this.#shutdown.signal.throwIfAborted();
    if (input.assetIds || !input.workflow || (!config.defaultPresetId && !Object.keys(config.folders).length && !Object.keys(config.albums).length)) return this.#catalog.listAssetPage(input);
    const scope: FileWorkflowScope = { folderId: input.folderId, albumId: input.albumId };
    const cacheInput = { ...input, cursor: null, cursorDirection: 'after' as const, offset: undefined, limit: undefined, totalCountHint: undefined, deferTotalCount: undefined };
    const getCacheKey = () => createHash('sha256').update(JSON.stringify([this.#catalog.catalogVersion(), config, cacheInput])).digest('hex');
    const cached = this.#catalog.readWorkflowProjectionPage(getCacheKey(), input);
    if (cached) return cached;
    const known = this.#membership?.key === this.#membershipKey(config, scope) ? this.#membership.resolved : undefined;
    if (known?.entries.size === 0) return this.#ordinaryPage(input, known);
    if (preview && !input.cursor && input.offset === undefined) {
      return { ...this.#catalog.listAssetPage(input), workflowPending: true };
    }

    const folders = input.folderId
      ? await this.#catalog.listFolderAncestors(input.folderId, input.mergeRawPairs)
      : await this.#catalog.listFoldersInBackground(input.mergeRawPairs);
    // Disabled folders only need a projection when an eligible child has a binding.
    if (input.folderId && !input.albumId && resolveFileWorkflow(config, folders, input.folderId, null).preset === null) {
      const hasEnabledDescendant = this.#catalog.hasFolderDescendant(input.folderId, Object.entries(config.folders)
        .filter(([, binding]) => binding.mode !== 'off').map(([id]) => id), input.mergeRawPairs);
      if (!hasEnabledDescendant) return this.#catalog.listAssetPage(input);
    }
    const cacheKey = getCacheKey();
    const membership = await this.#getMembership(config, folders, scope);
    this.#shutdown.signal.throwIfAborted();
    if (membership.entries.size === 0) return this.#ordinaryPage(input, membership);
    let projection = this.#projectionInFlight.get(cacheKey);
    if (!projection) {
      projection = this.#buildProjection(input, membership).then(async (built) => {
        const publish = this.#publishing.then(async () => {
          this.#shutdown.signal.throwIfAborted();
          if (getCacheKey() === cacheKey) await this.#catalog.saveWorkflowProjection(cacheKey, built.items, built.status, this.#shutdown.signal);
        });
        this.#publishing = publish.catch(() => undefined);
        await publish;
        return built;
      });
      this.#projectionInFlight.set(cacheKey, projection);
      const clear = () => { if (this.#projectionInFlight.get(cacheKey) === projection) this.#projectionInFlight.delete(cacheKey); };
      void projection.then(clear, clear);
    }
    const built = await projection;
    this.#shutdown.signal.throwIfAborted();
    // A revision change can prevent publication while this page is being built.
    return this.#catalog.readWorkflowProjectionPage(cacheKey, input) ?? this.#slicePage(built.items, built.status, input);
  }

  #ordinaryPage(input: ListCatalogAssetsInput, membership: WorkflowMembership): CatalogAssetPage {
    return { ...this.#catalog.listAssetPage(input),
      workflowStatus: { enabled: membership.enabled, matched: 0, unmatched: membership.count, conflicts: 0 } };
  }

  #membershipKey(config: FileWorkflowConfig, scope: FileWorkflowScope): string {
    return JSON.stringify([this.#catalog.workflowMembershipVersion(), config, scope]);
  }

  #getMembership(config: FileWorkflowConfig, folders: CatalogFolder[], scope: FileWorkflowScope): Promise<WorkflowMembership> {
    const key = this.#membershipKey(config, scope);
    if (this.#membership?.key === key) return this.#membership.value;
    const value = this.#collectMembership(config, folders, scope);
    this.#membership = { key, value };
    void value.then((result) => {
      if (this.#membership?.value !== value) return;
      if (result.entries.size > 20_000 || this.#membershipKey(config, scope) !== key) this.#membership = undefined;
      else this.#membership.resolved = result;
    }, () => { if (this.#membership?.value === value) this.#membership = undefined; });
    return value;
  }

  async #collectMembership(config: FileWorkflowConfig, folders: CatalogFolder[], scope: FileWorkflowScope): Promise<WorkflowMembership> {
    const matches: WorkflowMatchFile[] = [];
    const folderIndex = new Map(folders.map((folder) => [folder.id, folder]));
    const workflowByDirectory = new Map<string, { preset: FileWorkflowPreset | null; prefix: string | undefined; owner: string | null }>();
    let count = 0;
    let cursor: CatalogAssetPage['nextCursor'] = null;
    do {
      this.#shutdown.signal.throwIfAborted();
      const page = this.#catalog.listWorkflowMemberPage({ ...scope, cursor, limit: 500 });
      count += page.items.length;
      for (const asset of page.items) {
        if (!asset.relativePath) continue;
        const directoryKey = `${asset.folderId}\0${path.posix.dirname(asset.relativePath)}`;
        let effective = workflowByDirectory.get(directoryKey);
        if (!effective) {
          const location = this.#catalog.workflowFileLocation(asset)!;
          const directoryId = location.ancestors[1]?.id ?? asset.folderId;
          const binding = resolveFileWorkflow(config, folders, directoryId, scope.albumId ?? null, folderIndex);
          effective = { ...binding, prefix: location.ancestors.find((ancestor) => ancestor.id === binding.owner)?.relativePath };
          workflowByDirectory.set(directoryKey, effective);
        }
        if (!effective.preset) continue;
        const relativePath = effective.prefix ? asset.relativePath.slice(effective.prefix.length + 1) : asset.relativePath;
        matches.push({ id: asset.id, relativePath, fileName: asset.fileName, namespace: `${asset.folderId}:${effective.owner ?? 'root'}`, preset: effective.preset });
      }
      cursor = page.nextCursor;
      if (cursor) await setImmediate();
    } while (cursor);
    const results = await matchWorkflowFilesIsolated(matches);
    this.#shutdown.signal.throwIfAborted();
    const presets = new Map<string, FileWorkflowPreset>();
    const groups = new Map<string, WorkflowMatch[]>();
    const entries = new Map<string, WorkflowMatch>();
    for (const [index, result] of results.entries()) {
      if (result.group || result.conflict) entries.set(result.id, result);
      if (!result.group) continue;
      const group = groups.get(result.group) ?? [];
      if (!group.length) presets.set(result.group, matches[index]!.preset);
      group.push(result);
      groups.set(result.group, group);
    }
    return { enabled: matches.length > 0, count, entries, groups, presets };
  }

  async #buildProjection(input: ListCatalogAssetsInput, membership: WorkflowMembership): Promise<{ items: CatalogAsset[]; status: NonNullable<CatalogAssetPage['workflowStatus']> }> {
    const filtered: CatalogAsset[] = [];
    let cursor: CatalogAssetPage['nextCursor'] = null;
    do {
      this.#shutdown.signal.throwIfAborted();
      const page = this.#catalog.listWorkflowSourcePage({ ...input, cursor, cursorDirection: 'after', offset: undefined, limit: 500 });
      filtered.push(...page.items);
      cursor = page.nextCursor;
      if (cursor) await setImmediate();
    } while (cursor);
    const byId = new Map(filtered.map((asset) => [asset.id, asset]));
    const neededGroups = new Set(filtered.flatMap((asset) => {
      const group = membership.entries.get(asset.id)?.group;
      return group ? [group] : [];
    }));
    const missing = [...neededGroups].flatMap((key) => membership.groups.get(key)!.flatMap((member) => byId.has(member.id) ? [] : [member.id]));
    // A group can contain members filtered out of the view. Read these from
    // the catalog at projection time so metadata and availability stay fresh.
    for (let offset = 0; offset < missing.length; offset += 500) {
      this.#shutdown.signal.throwIfAborted();
      const page = this.#catalog.listAssetPage({ assetIds: missing.slice(offset, offset + 500), workflow: false, limit: 500 });
      for (const item of page.items) byId.set(item.id, item);
      if (offset + 500 < missing.length) await setImmediate();
    }
    const projected: CatalogAsset[] = [];
    const emitted = new Set<string>();
    for (const asset of filtered) {
      const match = membership.entries.get(asset.id);
      if (!match?.group) { projected.push({ ...asset, ...(match?.conflict ? { workflowConflict: true } : {}) }); continue; }
      if (emitted.has(match.group)) continue;
      emitted.add(match.group);
      const group = membership.groups.get(match.group)!.filter((member) => byId.has(member.id));
      group.sort((left, right) => left.stageIndex - right.stageIndex || left.variant.localeCompare(right.variant, undefined, { numeric: true }) || byId.get(left.id)!.fileName.localeCompare(byId.get(right.id)!.fileName) || left.id.localeCompare(right.id));
      const lastStage = group.reduce((latest, member) => byId.get(member.id)!.offline ? latest : Math.max(latest, member.stageIndex), -1);
      const representative = (input.mergeRawPairs ? group.find((member) => member.stageIndex === lastStage && !byId.get(member.id)!.offline && identifyMediaFormat(byId.get(member.id)!.fileName)?.id !== 'raw') : undefined)
        ?? group.find((member) => member.stageIndex === lastStage && !byId.get(member.id)!.offline) ?? group[0]!;
      const preset = membership.presets.get(match.group)!;
      projected.push({ ...byId.get(representative.id)!, workflow: {
        id: createHash('sha256').update(match.group).digest('hex'), key: match.key,
        name: preset.name,
        stages: preset.steps.map((step) => ({ id: step.id, name: step.name })),
        members: group.map((member) => ({ stageId: member.stageId, stageName: member.stageName, variant: member.variant, asset: byId.get(member.id)! }))
      } });
    }
    // Representatives may differ from the filtered file; group membership determines inclusion.
    let matched = 0;
    let conflicts = 0;
    for (const result of membership.entries.values()) {
      if (result.group) matched += 1;
      if (result.conflict) conflicts += 1;
    }
    const status = { enabled: true, matched, unmatched: membership.count - matched, conflicts };
    return { items: projected, status };
  }

  #slicePage(projected: CatalogAsset[], status: CatalogAssetPage['workflowStatus'], input: ListCatalogAssetsInput): CatalogAssetPage {
    if (input.cursorDirection === 'before' && !input.cursor) throw new RangeError('A cursor is required for backward catalog paging');
    const cursorIndex = input.cursor ? projected.findIndex((asset) => asset.id === input.cursor!.id) : -1;
    if (input.cursor && cursorIndex < 0) return { items: [], totalCount: projected.length, nextCursor: null, workflowStatus: status };
    const limit = input.limit ?? 200;
    const backward = input.cursorDirection === 'before';
    const start = backward ? Math.max(0, cursorIndex - limit) : input.cursor ? cursorIndex + 1 : input.offset ?? 0;
    const items = projected.slice(start, backward ? cursorIndex : start + limit);
    const edge = input.cursorDirection === 'before' ? items[0] : items.at(-1);
    const hasMore = input.cursorDirection === 'before' ? start > 0 : start + items.length < projected.length;
    return { items, totalCount: projected.length, nextCursor: hasMore && edge ? { id: edge.id, modifiedAt: edge.modifiedAt } : null, workflowStatus: status };
  }
}
