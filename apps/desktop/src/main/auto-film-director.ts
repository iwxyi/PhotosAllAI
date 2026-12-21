import { videoColorSchema, videoLookSchema, videoTransitionSchema } from '@photoallisai/contracts';
import { z } from 'zod';
import type { AgentVisualContent, AgentVision } from './agent-vision';
import { sampleVideoReview } from './video-visual-sampling';

export const reviewWindowSchema = z.object({
  id: z.string(),
  start: z.number().nonnegative(),
  end: z.number().positive(),
  question: z.string().trim().min(1).max(300)
});

const filmClipSchema = z.object({
  id: z.string(), start: z.number().nonnegative(), end: z.number().positive(),
  highlightId: z.string().uuid().optional(),
  role: z.string().trim().min(1).max(400), look: videoLookSchema,
  color: videoColorSchema.optional(), transition: videoTransitionSchema
});

export const filmSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().max(700),
  story: z.string().min(1).max(1800),
  emotion: z.string().min(1).max(500),
  meaning: z.string().max(650),
  ratio: z.enum(['original', '16:9', '9:16', '1:1', '4:3']),
  clips: z.array(filmClipSchema).min(1).max(40)
});

const filmDecisionSchema = z.object({
  films: z.array(filmSchema).max(8),
  review: z.array(reviewWindowSchema).max(4).optional(),
  reviewSummary: z.string().max(700).optional(),
  note: z.string().max(600)
});

export type ReviewWindow = z.infer<typeof reviewWindowSchema>;
export type Film = z.infer<typeof filmSchema>;
export type ReviewRecord = { assetId: string; start: number; end: number; question: string };

export type ReviewSource = {
  path: string;
  kind: 'image' | 'video';
  duration: number;
  highlights: Array<{ id: string; time: number }>;
  moments?: Array<{ start: number; kind: string }>;
};

export const standingDirection = `你是这批实拍素材的编剧、导演兼剪辑师。根据用户要求和素材自行决定有没有故事、出几条、从何入手、情绪如何变化、何时停留、选择哪些镜头及其真实切点。可以倒叙、用同期声开场、让一段空镜承担叙事，或完整保留一个动作。不要套固定故事顺序、时长或风格。不同成片要有实质不同的主线。没有足够证据时可交付更短的片或返回空 films 并说明。
用简洁的结构化输出提交剪辑决定。故事说清实际的情绪变化，情绪和解读各用一句话，每个镜头用一句短语写出它在片中的作用。同一故事尽量只交一条成片，避免细微的选段变化产生重复作品。每个片段填写原片的秒级入出点。照片从 0 开始，end 代表展示秒数且不超过 8。素材只能引用提供的 ID。可用转场是直切、经黑场淡入淡出、经白场淡入淡出。优先审视用户标记的高光，采用标记时传 highlightId，确保区间覆盖该点和本次故事所需的动作上下文。文件修改时间仅作弱线索；未见画面、未听到的对白与声音或未经证实的因果不要描述。meaning 是可选的观众解读。
素材摘要中的时刻来自初步观察，可能把动作认早或认晚。它们是查找原片的线索，不能直接当作剪辑列表。先从整批素材寻找能推动故事的动作、反应和结果，再决定用哪个连续区间交代清楚。一个完整动作附近有多条观察时，可以使用一个连续长镜头；用户要求少切时尤其如此。
如果素材含 editedReport，它的摘要、片段描述和报告来自用户校订后的当前分析。根据本次剪辑要求匹配这些描述和关联的原片时间，关系或时刻不清楚时回看。不从分析文字自行推定用户要求的剪辑顺序。
对看不准的表情、动作完成时刻、叙事转折或入出点，把待复核的原视频窗口和具体问题填入 review。优先回看决定观众能否看懂的动作起点和结果。窗口至多 4 秒，照片只能按 ID 请求。系统会提供同一素材依时间排列的预览帧。用画面核对摘要中的时间，必要时更换镜头、调整切点、重新组织叙事或撤回之前不成立的结论。reviewSummary 只记录已看片段中的具体观察和剪辑改动。可直接出片时返回空 review。`;

export function normalizeAutoFilmTiming(film: Film, sources: ReadonlyMap<string, ReviewSource>): Film {
  return { ...film, clips: film.clips.map((clip) => {
    const source = sources.get(clip.id);
    const length = clip.end - clip.start;
    // Models sometimes emit a still's position on the timeline. A still only needs its display length.
    if (source?.kind === 'image' && clip.start > 0 && length > 0 && length <= source.duration + .001) {
      return { ...clip, start: 0, end: Math.min(source.duration, length) };
    }
    if (source?.kind === 'video' && clip.start < source.duration && clip.end > source.duration) {
      return { ...clip, end: source.duration };
    }
    return clip;
  }) };
}

export function validateFilms(films: Film[], sources: ReadonlyMap<string, ReviewSource>): string[] {
  return films.flatMap((film, filmIndex) => film.clips.flatMap((clip, clipIndex) => {
    const source = sources.get(clip.id);
    const label = `成片 ${filmIndex + 1} 第 ${clipIndex + 1} 段`;
    if (!source) return [`${label}的素材不在本次范围内`];
    if (clip.end <= clip.start || clip.end > source.duration + .001 || (source.kind === 'image' && clip.start !== 0)) {
      return [`${label}使用原片区间 ${clip.start}–${clip.end} 秒，素材 ${clip.id} 的可用区间是 0–${source.duration} 秒${source.kind === 'image' ? '，照片必须从 0 开始' : ''}`];
    }
    const highlight = clip.highlightId && source.highlights.find(({ id }) => id === clip.highlightId);
    if (clip.highlightId && (!highlight || highlight.time < clip.start || highlight.time > clip.end)) {
      return [`${label}未覆盖所引用的手动高光`];
    }
    return [];
  }));
}

function fallbackWindows(films: Film[], sources: ReadonlyMap<string, ReviewSource>): ReviewWindow[] {
  const windows = films.flatMap((film) => {
    const videos = film.clips.filter((clip) => sources.get(clip.id)?.kind === 'video');
    const first = videos[0];
    if (!first) return [];
    const sustained = videos.reduce((longest, clip) => clip.end - clip.start > longest.end - longest.start ? clip : longest, first);
    const source = sources.get(sustained.id)!;
    const center = source.highlights.find(({ id }) => id === sustained.highlightId)?.time ?? sustained.start;
    const actionStart = { id: sustained.id, start: Math.max(0, center - .75), end: Math.min(source.duration, center + 3),
      question: `核对「${sustained.role}」开始的时刻，判断入点后是否看得见动作及其必要的前因`.slice(0, 300) };
    const bookends = videos.length === 1 ? [first] : [first, videos.at(-1)!];
    return [actionStart, ...bookends.map((clip) => ({
      id: clip.id, start: Math.max(0, clip.end - .85), end: Math.min(sources.get(clip.id)!.duration, clip.end + .45),
      question: `核对「${clip.role}」收尾的画面，判断该出点是否保留了动作或氛围`.slice(0, 300)
    }))];
  });
  return windows.slice(0, 4);
}

export async function readFilmWindows(input: {
  windows: ReviewWindow[];
  sources: ReadonlyMap<string, ReviewSource>;
  vision: Pick<AgentVision, 'previewImage'>;
  signal: AbortSignal;
  reviewed: ReviewRecord[];
  warnings: string[];
  fetched?: Set<string>;
}): Promise<AgentVisualContent[]> {
  const { windows, sources, vision, signal, reviewed, warnings, fetched = new Set<string>() } = input;
  const observations: AgentVisualContent[] = [];
  for (const window of windows) {
    const source = sources.get(window.id);
    if (!source || (source.kind === 'video' && (window.end <= window.start || window.start >= source.duration))) {
      warnings.push('有回看请求超出了所选素材范围或视频时间');
      observations.push({ type: 'text', text: JSON.stringify({ reviewUnavailable: window, reason: '不在授权素材或原片时间内' }) });
      continue;
    }
    const start = source.kind === 'video' ? Math.min(window.start, Math.max(0, source.duration - .12)) : 0;
    const end = source.kind === 'video' ? Math.min(window.end, source.duration, start + 4) : 0;
    const key = JSON.stringify([window.id, Math.round(start * 10), Math.round(end * 10)]);
    if (fetched.has(key)) {
      observations.push({ type: 'text', text: JSON.stringify({ previouslyReviewed: { id: window.id, start, end }, question: window.question }) });
      continue;
    }
    try {
      if (source.kind === 'image') {
        const image = await vision.previewImage(window.id, 'original');
        observations.push(
          { type: 'text', text: JSON.stringify({ reviewedPhoto: window.id, question: window.question }) },
          { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } }
        );
      } else {
        const sample = await sampleVideoReview(source.path, start, end, source.duration, signal);
        observations.push(
          { type: 'text', text: JSON.stringify({ reviewedVideo: window.id, question: window.question, requestedTimesInReadingOrder: sample.frames, start, end }) },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${sample.jpeg.toString('base64')}` } }
        );
      }
      fetched.add(key);
      reviewed.push({ assetId: window.id, start, end, question: window.question });
    } catch {
      signal.throwIfAborted();
      warnings.push('有原片区间未能回看');
      observations.push({ type: 'text', text: JSON.stringify({ reviewUnavailable: window, reason: '原素材未能解码' }) });
    }
  }
  return observations;
}

export async function directAutoFilm(input: {
  requirement: string;
  evidence: unknown;
  sources: ReadonlyMap<string, ReviewSource>;
  profileId: string;
  signal: AbortSignal;
  vision: Pick<AgentVision, 'structured' | 'previewImage'>;
  onReview: (round: number) => void;
}): Promise<{ films: Film[]; note: string; reviewed: ReviewRecord[]; reviewSummary: string; warnings: string[] }> {
  const { requirement, evidence, sources, profileId, signal, vision, onReview } = input;
  const content: AgentVisualContent[] = [{ type: 'text', text: JSON.stringify({ requirement, evidence }) }];
  const reviewed: ReviewRecord[] = [];
  const warnings: string[] = [];
  const fetched = new Set<string>();
  let decision = await vision.structured(standingDirection, content, filmDecisionSchema, signal, profileId);
  decision.films = decision.films.map((film) => normalizeAutoFilmTiming(film, sources));
  let problems = validateFilms(decision.films, sources);
  let windows = decision.review?.length ? decision.review : fallbackWindows(decision.films, sources);

  for (let round = 1; round <= 2 && (windows.length || problems.length); round++) {
    onReview(round);
    const observations = await readFilmWindows({ windows, sources, vision, signal, reviewed, warnings, fetched });
    content.push({ type: 'text', text: JSON.stringify({ draft: decision.films, note: decision.note, previousReviewSummary: decision.reviewSummary, problems }) }, ...observations);
    const instruction = round === 2
      ? '这是最终定剪。用已经看到的证据解决问题，遇到仍待回看的镜头可舍弃或换方案，并在 note 里说明。返回空 review。'
      : '这是回看后的复剪。比照实际画面与上一版，调整故事、镜头或切点。如果还有一个具体疑点需要原片才能回答，可以再申请一次回看。';
    decision = await vision.structured(`${standingDirection}\n${instruction}`, content, filmDecisionSchema, signal, profileId);
    decision.films = decision.films.map((film) => normalizeAutoFilmTiming(film, sources));
    problems = validateFilms(decision.films, sources);
    windows = decision.review ?? [];
  }
  if (problems.length && decision.films.every((film) => validateFilms([film], sources).length)) {
    const sourceRanges = [...sources].map(([id, source]) => ({ id, kind: source.kind, duration: source.duration, moments: source.moments }));
    try {
      const repaired = await vision.structured(`${standingDirection}\n只修复列出的时间线问题。剪辑点是原片时间，每个镜头入点和出点都不得超过该素材秒数。保留成立的镜头。无法定位的镜头可以移除，并相应修正故事表述。如果无法保留用户明确要求的开场动作，返回空 films 并在 note 中说明。`,
        [{ type: 'text', text: JSON.stringify({ requirement, draft: decision.films, problems, sourceRanges, previousReviewSummary: decision.reviewSummary }) }],
        filmDecisionSchema, signal, profileId);
      repaired.films = repaired.films.map((film) => normalizeAutoFilmTiming(film, sources));
      if (repaired.films.every((film) => !validateFilms([film], sources).length)) {
        decision = repaired;
        problems = [];
        windows = repaired.review ?? [];
        if (repaired.films.length) warnings.push('已修正超出原片范围的片段');
      }
    } catch {
      signal.throwIfAborted();
    }
  }
  if (problems.length) {
    const valid = decision.films.filter((film) => !validateFilms([film], sources).length);
    const message = `剪辑计划仍含有无法执行的片段：${problems.slice(0, 3).join('、')}`;
    if (!valid.length) throw new Error(message);
    decision.films = valid;
    warnings.push(message);
  }
  if (windows.length) warnings.push('仍有镜头需要人工复核');
  return { films: decision.films, note: decision.note, reviewed, reviewSummary: decision.reviewSummary ?? '', warnings: [...new Set(warnings)] };
}
