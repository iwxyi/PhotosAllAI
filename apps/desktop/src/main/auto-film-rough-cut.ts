import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { roughCutIssueSchema, type RoughCutAudit } from '@photoallisai/contracts';
import { z } from 'zod';
import type { AgentVisualContent, AgentVision } from './agent-vision';
import { filmSchema, normalizeAutoFilmTiming, readFilmWindows, reviewWindowSchema, standingDirection, validateFilms, type Film, type ReviewRecord,
  type ReviewSource, type ReviewWindow } from './auto-film-director';
import { sampleRoughCut } from './video-visual-sampling';

const critiqueSchema = z.object({
  opening: z.string().trim().min(1).max(350),
  summary: z.string().max(550),
  needsRecut: z.boolean(),
  issues: z.array(roughCutIssueSchema).max(4),
  review: z.array(reviewWindowSchema).max(4).optional()
});
const openingChoiceSchema = z.object({
  opening: z.object({ id: z.string(), start: z.number().nonnegative(), end: z.number().positive(),
    visibleAction: z.string().trim().min(1).max(250) }).nullable()
});

const auditPrompt = `你是独立审片人，正在看一份无声粗剪。图片是已经实际渲染的成片，按标注秒数从左到右、从上到下查看。先看开场的所有帧，用一句具体可见的事实填写 opening，写明第一个主体和实际动作。单帧黑色不能代表整段开场。再比对用户原话和计划里的故事，判断指定位置的动作、铺垫、结果与切点是否成立。区分尚未发生、已经发生、看不清。空位没有画面证据，无法听到声音。summary 写出画面与要求是否相符。只要有需要改镜头、顺序或切点的问题，needsRecut 必须为 true，并在 issues 中以成片秒数记录可见事实与预期。观察和镜头文案冲突时以实际画面为准。发现问题时，在 review 中用原素材的 ID 和原片秒数请求回看，包括可能更合适的替代素材片段。优先从全部候选素材查找确实发生目标动作的原片，秒数不可沿用成片时间。每轮可请求 4 处，每处最多 4 秒。`;

function describeCut(film: Film) {
  let offset = 0;
  return film.clips.map((clip) => {
    const at = offset;
    offset += clip.end - clip.start;
    return { ...clip, estimatedOutputStart: at };
  });
}

function renderedChoices(film: Film) {
  return JSON.stringify([film.ratio, film.clips.map(({ id, start, end, look, color, transition }) => [id, start, end, look, color, transition])]);
}

function openingAlternatives(film: Film, audit: RoughCutAudit, requested: ReviewWindow[], sources: ReadonlyMap<string, ReviewSource>) {
  const first = film.clips[0]!;
  const used = new Set(film.clips.map(({ id }) => id));
  if (!audit.issues.some(({ at }) => at <= Math.min(2.1, first.end - first.start + .12))
    || requested.some(({ id }) => sources.has(id) && !used.has(id))) return requested;
  const eligible = [...sources].filter(([id, source]) => !used.has(id) && source.kind === 'video');
  // Keep both ends of the pool if the audit did not suggest an unused source.
  const alternatives = eligible.length <= 3 ? eligible : [eligible[0]!, eligible[Math.floor(eligible.length / 2)]!, eligible.at(-1)!];
  return [...alternatives.map(([id, source]) => {
    const moment = source.moments?.find(({ kind }) => kind !== 'atmosphere');
    const start = Math.max(0, (moment?.start ?? 0) - .6);
    return { id, start, end: Math.min(source.duration, start + 4), question: '这是粗剪未使用的原片。核对这段画面能否实现用户指定的开场或关键动作。' };
  }), ...requested].slice(0, 4);
}

export async function auditRoughCut(input: {
  film: Film;
  requirement: string;
  evidence: unknown;
  sources: ReadonlyMap<string, ReviewSource>;
  profileId: string;
  signal: AbortSignal;
  vision: Pick<AgentVision, 'structured' | 'previewImage'>;
  render: (film: Film, destination: string) => Promise<void>;
  onStage: (stage: 'render' | 'audit' | 'recut' | 'recheck') => void;
}): Promise<{ film: Film; audit: RoughCutAudit; reviewed: ReviewRecord[]; warnings: string[] }> {
  const { film, requirement, evidence, sources, profileId, signal, vision, render, onStage } = input;
  const reviewed: ReviewRecord[] = [];
  const warnings: string[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'photoallisai-rough-cut-'));
  const facts = { requirement, evidence };

  async function inspect(draft: Film, name: string, checkTimes: number[]) {
    const output = join(dir, `${name}.mp4`);
    await render(draft, output);
    const clips = describeCut(draft);
    const { duration, sheets } = await sampleRoughCut(output, clips.slice(1).map((clip) => clip.estimatedOutputStart), checkTimes, signal);
    const frames = sheets.flatMap<AgentVisualContent>(({ purpose, frames: times, jpeg }) => [
      { type: 'text', text: JSON.stringify({ renderedRoughCut: purpose, outputSecondsInReadingOrder: times, duration }) },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` } }
    ]);
    onStage(name === 'initial' ? 'audit' : 'recheck');
    const critique = await vision.structured(auditPrompt, [
      ...frames, { type: 'text', text: JSON.stringify({ ...facts, intendedStory: draft.story, intendedEmotion: draft.emotion, sourceClips: clips }) }
    ], critiqueSchema, signal, profileId);
    const issues = critique.issues.map((issue) => ({ ...issue, at: Math.min(duration, issue.at) }));
    if (critique.needsRecut && !issues.length) {
      issues.push({ at: 0, observed: critique.opening.slice(0, 250), expected: (critique.summary.trim() || '根据用户要求和故事核对选镜').slice(0, 250) });
    }
    return { ...critique, issues };
  }

  try {
    onStage('render');
    let first: Awaited<ReturnType<typeof inspect>>;
    try {
      first = await inspect(film, 'initial', []);
    } catch (error) {
      signal.throwIfAborted();
      console.warn('[auto film] Rough cut review failed', error);
      return { film, reviewed, warnings, audit: { status: 'unavailable', revised: false, opening: '', issues: [], summary: '粗剪审片未完成，请核对导出画面。' } };
    }
    const audit: RoughCutAudit = { status: first.issues.length ? 'needs-review' : 'approved', revised: false,
      opening: first.opening, summary: first.summary, issues: first.issues };
    if (!first.issues.length) return { film, audit, reviewed, warnings };

    onStage('recut');
    try {
      const clips = describeCut(film).reverse();
      const fallback = first.issues.map(({ at, expected }) => {
        const clip = clips.find((item) => item.estimatedOutputStart <= at)!;
        const sourceTime = Math.min(clip.end, clip.start + at - clip.estimatedOutputStart);
        return { id: clip.id, start: Math.max(clip.start, sourceTime - .75), end: Math.min(clip.end, sourceTime + 2), question: expected };
      });
      const requested = openingAlternatives(film, audit, first.review?.length ? first.review : fallback, sources);
      const used = new Set(film.clips.map(({ id }) => id));
      const alternativeWindows = requested.filter(({ id }) => !used.has(id));
      const alternatives = await readFilmWindows({ windows: alternativeWindows, sources, vision, signal, reviewed, warnings });
      const observations = [...alternatives, ...await readFilmWindows({ windows: requested.filter(({ id }) => used.has(id)), sources, vision, signal, reviewed, warnings })];
      if (!reviewed.length && requested !== fallback) {
        observations.push(...await readFilmWindows({ windows: fallback, sources, vision, signal, reviewed, warnings }));
      }
      if (!reviewed.length) throw new Error('没有可用于复剪的原片画面');
      let confirmedOpening: z.infer<typeof openingChoiceSchema>['opening'] = null;
      const opensWithAnIssue = first.issues.some(({ at }) => at <= Math.min(2.1, film.clips[0]!.end - film.clips[0]!.start + .12));
      if (requirement && opensWithAnIssue && alternatives.some(({ type }) => type === 'image_url')) {
        try {
          const choice = await vision.structured(`根据用户原话核实一个开场动作。你只看到备选原视频的顺序帧。从原话分清开场要求和结尾结果，只查找开场指定的阶段和动作。选择画面中确实可见的区间，包含动作发生前一拍和发生瞬间。start 和 end 取给出的原片时间范围。visibleAction 用一句话描述这些帧中看到的变化。只有结束动作、静态相似物或看不清时返回 opening: null。`, [
            { type: 'text', text: JSON.stringify({ requirement }) }, ...alternatives
          ], openingChoiceSchema, signal, profileId);
          const opening = choice.opening;
          if (opening && opening.end > opening.start && reviewed.some((window) => !used.has(window.assetId)
            && window.assetId === opening.id && opening.start >= window.start - .001 && opening.end <= window.end + .001)) {
            confirmedOpening = opening;
          }
        } catch (error) {
          signal.throwIfAborted();
          console.warn('[auto film] Alternative opening check failed', error);
        }
      }
      const revision = await vision.structured(`${standingDirection}\n粗剪审片发现实际画面和创作要求不一致。根据审片事实和本次回看的原片，提交一条修订后的时间线。重新阅读用户原话，分清同一物体的不同动作和同一过程的不同阶段。用户要求的开场动作与后面的结果可能是两个不同镜头，分别用画面证据核实。优先修正错误段落，若本次备选原片显示了用户指定的动作，把它用在对应位置。如果独立核实提供了备选开场，把它作为证据与用户要求比较，再决定是否采用。只改故事文案无法修复画面问题。故事和描述只写修订后的画面能支持的内容。`, [
        { type: 'text', text: JSON.stringify({ ...facts, draft: film, critique: first, confirmedOpening }) }, ...observations
      ], filmSchema, signal, profileId);
      const revised = normalizeAutoFilmTiming(revision, sources);
      const invalid = validateFilms([revised], sources);
      if (invalid.length) throw new Error(invalid.join('、'));
      if (renderedChoices(revised) === renderedChoices(film)) {
        return { film, audit: { ...audit, summary: '回看原片后，未找到能解决审片问题的调整。' }, reviewed, warnings };
      }
      const checked = await inspect(revised, 'revised', first.issues.map(({ at }) => at));
      return { film: revised, reviewed, warnings, audit: { status: checked.issues.length ? 'needs-review' : 'approved', revised: true,
        initialOpening: first.opening, opening: checked.opening, summary: checked.summary, issues: checked.issues } };
    } catch (error) {
      signal.throwIfAborted();
      console.warn('[auto film] Rough cut correction failed', error);
      return { film, audit: { ...audit, summary: '复剪或复验未完成，请核对粗剪审片指出的问题。' }, reviewed, warnings };
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch((error: unknown) => console.warn('[auto film] Rough cut cleanup failed', error));
  }
}
