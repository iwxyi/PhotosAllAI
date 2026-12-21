import { mediaTypeForFormat, videoHighlightWindow, type AutoFilmInput, type AutoFilmProgress, type CatalogAsset, type VideoHighlight, type VideoAdvice, type VideoProjectTimeline } from '@photoallisai/contracts';
import { directAutoFilm, readFilmWindows, validateFilms, type Film, type ReviewRecord, type ReviewWindow } from './auto-film-director';
import { auditRoughCut } from './auto-film-rough-cut';
import type { AgentVision } from './agent-vision';
import type { AnalysisService } from './analysis-service';
import type { CatalogService } from './catalog-service';
import type { VideoProjects } from './video-projects';

type Candidate = {
  source: CatalogAsset; path: string; kind: 'image' | 'video'; duration: number; hasAudio: boolean;
  summary: string; scenes: string[]; subjects: string[]; mood: string[];
  moments: NonNullable<Awaited<ReturnType<AnalysisService['analyze']>>['result']['video']>['moments'];
  highlights: VideoHighlight[];
  editedReport?: string;
  suggestedTrim?: VideoAdvice['trim'];
};

const fullCrop = { x: 0, y: 0, width: 1, height: 1 };

export class AutoFilms {
  progress: AutoFilmProgress = { active: false, text: '' };

  constructor(private readonly catalog: Pick<CatalogService, 'listAssetPage' | 'resolveAssetFile'>, private readonly projects: VideoProjects,
    private readonly vision: Pick<AgentVision, 'profile' | 'structured' | 'previewImage'>,
    private readonly analysis: Pick<AnalysisService, 'analyze' | 'reusable' | 'listVideoHighlights'>) {}

  start(input: AutoFilmInput): void {
    if (this.progress.active) throw new Error('当前已有一批自动成片正在处理');
    this.progress = { active: true, text: '正在读取当前文件夹的素材' };
    void this.generate(input).then((text) => {
      this.progress = { active: false, text };
    }, (error: unknown) => {
      this.progress = { active: false, text: '', error: error instanceof Error ? error.message : String(error) };
    });
  }

  collectAssets(input: AutoFilmInput): CatalogAsset[] {
    const assets: CatalogAsset[] = [];
    if (input.assetIds?.length) {
      const ids = [...new Set(input.assetIds)];
      for (let offset = 0; offset < ids.length; offset += 200) {
        const batch = ids.slice(offset, offset + 200);
        const page = this.catalog.listAssetPage({ assetIds: batch, limit: batch.length, workflow: false });
        assets.push(...page.items.filter((asset) => !asset.offline));
      }
      if (!assets.length) throw new Error('选中的素材均不可用');
      return assets;
    }
    if (!input.folderId) throw new Error('请选择要剪辑的素材');
    let cursor = null;
    do {
      const page = this.catalog.listAssetPage({
        folderIds: [input.folderId], cursor, limit: 200, sortBy: 'modifiedAt', sortDirection: 'asc',
        mediaType: 'all', mergeRawPairs: true, workflow: false, flags: ['picked', 'unflagged']
      });
      assets.push(...page.items.filter((asset) => !asset.offline));
      cursor = page.nextCursor;
    } while (cursor);
    if (!assets.length) throw new Error('当前文件夹没有可用的照片或视频');
    return assets;
  }

  async prepare(assets: CatalogAsset[], signal: AbortSignal) {
    const profile = await this.vision.profile();
    const candidates: Candidate[] = [];
    let unavailable = 0;
    for (const [index, source] of assets.entries()) {
      this.progress = { active: true, text: `正在分析素材 ${index + 1}/${assets.length}` };
      const kind = mediaTypeForFormat(source.format);
      try {
        const revision = this.analysis.reusable(source.id, profile.id, profile.modelId)
          ?? await this.analysis.analyze(source.id, profile.id, signal);
        const { result } = revision;
        const current = this.catalog.resolveAssetFile(source.id);
        if (!current || current.modifiedAt !== source.modifiedAt || current.sizeBytes !== source.sizeBytes) {
          unavailable++;
          continue;
        }
        const video = result.video;
        if (kind === 'video' && !video) { unavailable++; continue; }
        const duration = video?.duration ?? 8;
        candidates.push({
          source, path: current.path, kind, duration, hasAudio: video?.hasAudio ?? false, summary: result.summary,
          scenes: result.catalog.scenes.slice(0, 8), subjects: result.catalog.subjects.slice(0, 8), mood: result.catalog.mood.slice(0, 6),
          moments: video?.moments ?? [],
          suggestedTrim: video?.advice?.trim,
          highlights: video ? this.analysis.listVideoHighlights(source.id).filter((marker) => marker.time <= duration) : [],
          ...(revision.textEditedAt === undefined ? {} : { editedReport: result.report })
        });
      } catch (error) {
        if (error instanceof Error && ['CREDENTIAL_STORAGE_UNAVAILABLE', 'PROVIDER_CREDENTIAL_MISSING', 'PROVIDER_HTTP_401', 'PROVIDER_HTTP_403'].includes(error.message)) {
          throw new Error('无法读取或验证视觉模型的凭据。请在设置中重新保存该模型配置。');
        }
        unavailable++;
        console.warn('[auto film] Unable to analyze asset', source.id, error instanceof Error ? error.message.slice(0, 250) : error);
      }
    }
    if (!candidates.length) throw new Error('未得到可用于剪辑的素材分析');
    candidates.sort((a, b) => a.source.modifiedAt - b.source.modifiedAt);
    const evidence = candidates.map(({ source, highlights, editedReport, kind, duration, hasAudio, summary, scenes, subjects, mood, moments, suggestedTrim }) => ({
      id: source.id, fileName: source.fileName, kind, duration, hasAudio, summary, scenes, subjects, mood, moments, suggestedTrim,
      timeFromFile: source.modifiedAt, favorite: source.favorite, rating: source.rating,
      userHighlights: highlights.map(({ id, time }) => ({ id, time, ...videoHighlightWindow(time, duration) })),
      editedReport
    }));
    const byId = new Map(candidates.map((item) => [item.source.id, item]));
    return { profile, evidence, byId, unavailable };
  }

  private async generate(input: AutoFilmInput): Promise<string> {
    const signal = new AbortController().signal;
    const prepared = await this.prepare(this.collectAssets(input), signal);
    const { evidence, byId, profile } = prepared;
    this.progress = { active: true, text: 'Agent 正在决定故事、情绪、镜头和切点' };
    const plan = await directAutoFilm({
      requirement: input.requirement, evidence, sources: byId,
      profileId: profile.id, signal, vision: this.vision,
      onReview: (round) => { this.progress = { active: true, text: `Agent 正在回看原片并复剪 · 第 ${round} 轮` }; }
    });

    return (await this.publish(input, prepared, plan, signal)).summary;
  }

  async reviewExternal(prepared: PreparedAutoFilm, window: ReviewWindow, signal: AbortSignal) {
    const candidate = prepared.byId.get(window.id);
    if (!candidate || !this.currentSource(candidate)) return null;
    if (candidate.kind === 'video' && (window.start >= candidate.duration || window.end <= window.start
      || window.end > candidate.duration + .001 || window.end - window.start > 4.001)) return null;
    const reviewed: ReviewRecord[] = [];
    const observations = await readFilmWindows({ windows: [window], sources: prepared.byId, vision: this.vision, signal, reviewed, warnings: [] });
    const image = observations.find((item) => item.type === 'image_url');
    const metadata = observations.find((item) => item.type === 'text');
    const encoded = image?.image_url.url.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (!encoded || !metadata || !reviewed[0]) return null;
    return { mime: encoded[1]!, image: Buffer.from(encoded[2]!, 'base64'), metadata: metadata.text, reviewed: reviewed[0] };
  }

  externalProblems(films: Film[], prepared: PreparedAutoFilm): string[] {
    const problems = validateFilms(films, prepared.byId);
    for (const id of new Set(films.flatMap((film) => film.clips.map((clip) => clip.id)))) {
      const item = prepared.byId.get(id);
      if (item && !this.currentSource(item)) problems.push(`素材 ${id} 已发生变化，请重新交接`);
    }
    return problems;
  }

  private currentSource(item: Candidate): boolean {
    const current = this.catalog.resolveAssetFile(item.source.id);
    return !!current && current.path === item.path && current.modifiedAt === item.source.modifiedAt && current.sizeBytes === item.source.sizeBytes;
  }

  async publish(input: AutoFilmInput, prepared: PreparedAutoFilm,
    plan: Awaited<ReturnType<typeof directAutoFilm>>, signal: AbortSignal, external = false) {
    await this.projects.ready();
    const { byId, profile, evidence, unavailable } = prepared;
    const seen = new Set<string>();
    const projects = [];
    let invalid = 0;
    let needsReview = 0;
    const makeTimeline = (film: Film): VideoProjectTimeline | null => {
      const clips = film.clips.flatMap((clip) => {
        const item = byId.get(clip.id);
        if (!item) return [];
        if (!this.currentSource(item)) return [];
        const { start } = clip;
        const end = Math.min(item.duration, clip.end);
        return [{
          key: crypto.randomUUID(), assetId: clip.id, kind: item.kind, start, end, crop: fullCrop,
          look: clip.look, color: clip.color, transition: clip.transition, role: clip.role
        }];
      });
      return clips.length === film.clips.length ? { ratio: film.ratio, clips } : null;
    };
    const stageLabels = { render: '正在渲染粗剪', audit: 'Agent 正在审片', recut: 'Agent 正在回看原片并重新选镜', recheck: 'Agent 正在复验复剪画面' };
    for (const [index, draft] of plan.films.entries()) {
      if (!makeTimeline(draft)) { invalid++; continue; }
      const { film, audit, reviewed, warnings } = await auditRoughCut({
        film: draft, requirement: input.requirement, evidence, sources: byId, profileId: profile.id, signal, vision: this.vision,
        render: async (current, destination) => {
          const timeline = makeTimeline(current);
          if (!timeline) throw new Error('粗剪的素材发生变化');
          await this.projects.renderTimeline(timeline, destination);
        },
        onStage: (stage) => { this.progress = { active: true, text: `${stageLabels[stage]} ${index + 1}/${plan.films.length} · ${draft.title}` }; }
      });
      const timeline = makeTimeline(film);
      if (!timeline) { invalid++; continue; }
      const { clips } = timeline;
      const signature = JSON.stringify(clips.map(({ assetId, start, end }) => [assetId, Math.round(start * 2), Math.round(end * 2)]));
      if (seen.has(signature)) { invalid++; continue; }
      seen.add(signature);
      if (audit.status !== 'approved') needsReview++;
      projects.push(this.projects.create(film.title, timeline, {
        folderId: input.folderId ?? byId.get(clips[0]!.assetId)!.source.folderId, requirement: input.requirement, description: film.description, story: film.story,
        emotion: film.emotion, meaning: film.meaning,
        direction: {
          model: profile.modelId, ...(external ? { agent: 'external' as const } : {}),
          reviewed: [...plan.reviewed, ...reviewed].map((item) => ({ ...item, fileName: byId.get(item.assetId)?.source.fileName })),
          summary: plan.reviewSummary, warnings: [...new Set([...plan.warnings, ...warnings])], roughCut: audit
        }
      }));
    }

    let rendered = 0;
    for (const [index, project] of projects.entries()) {
      this.progress = { active: true, text: `正在渲染 ${index + 1}/${projects.length} · ${project.title}` };
      try { await this.projects.render(project.id); rendered++; }
      catch (error) { console.error('[auto film] Render failed', project.id, error); }
    }
    const summary = projects.length ? `已出片 ${rendered} 条${rendered < projects.length ? `，${projects.length - rendered} 条保留工程，可重新渲染` : ''}`
      : `未生成成片 · ${plan.note || 'Agent 未找到足够素材支撑一条成片'}`;
    return { projects: projects.map(({ id }) => this.projects.get(id)), summary: [summary, needsReview ? `${needsReview} 条需要人工查看审片结果` : '', unavailable ? `${unavailable} 个素材未能分析` : '',
      invalid ? `${invalid} 条时间线重复、素材发生变化或片段无效` : '', ...plan.warnings].filter(Boolean).join(' · ') };
  }
}

export type PreparedAutoFilm = Awaited<ReturnType<AutoFilms['prepare']>>;
