import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Clapperboard, Copy, FolderOpen, LoaderCircle, Plus, Trash2, WandSparkles } from 'lucide-react';
import type { AutoFilmProgress, VideoProject, VideoProjectTimeline } from '@photoallisai/contracts';
import { videoClipDuration } from '@photoallisai/contracts';
import './film-workspace.css';

const saves = new Map<string, Promise<VideoProject>>();

export function persistVideoProject(project: VideoProject, title: string, timeline: VideoProjectTimeline): Promise<VideoProject> {
  const previous = saves.get(project.id) ?? Promise.resolve(project);
  const save = previous.then((current) => window.desktopApi.saveVideoProject({
    id: current.id, revision: current.revision, title, timeline
  }));
  saves.set(project.id, save);
  const forget = () => { if (saves.get(project.id) === save) saves.delete(project.id); };
  void save.then(forget, forget);
  return save;
}

export async function latestVideoProject(project: VideoProject): Promise<VideoProject> {
  await saves.get(project.id);
  const latest = (await window.desktopApi.listVideoProjects()).find((item) => item.id === project.id);
  if (!latest) throw new Error('找不到视频工程');
  return latest;
}

type ComposerProps = {
  folder: string | undefined;
  selectionCount: number;
  requirement: string;
  setRequirement: (value: string) => void;
  progress: AutoFilmProgress;
  start: () => void;
  handoff: () => void;
  open?: () => void;
};

export function FilmComposer({ folder, selectionCount, requirement, setRequirement, progress, start, handoff, open }: ComposerProps): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const disabled = (!folder && !selectionCount) || progress.active;
  useEffect(() => {
    if (!menuOpen) return;
    actions.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!actions.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menuOpen]);
  return <section className="film-composer">
    <header><WandSparkles size={16} /><strong>自动成片</strong>{open && <button type="button" className="quiet-button compact" onClick={open}>查看成片</button>}</header>
    <p>{selectionCount ? `使用已选的 ${selectionCount} 个素材` : folder ? `素材来自「${folder}」` : '在图库中选择素材或文件夹'}</p>
    <label>剪辑要求 <span>可选</span>
      <textarea aria-label="剪辑要求" maxLength={1000} rows={2} value={requirement} onChange={(event) => setRequirement(event.target.value)} placeholder="例如：日系一点、选显腿长的角度、风景艳丽些" />
    </label>
    <div className="film-agent-actions" role="group" aria-label="一键成片" ref={actions} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
    }} onKeyDown={(event) => {
      if (!menuOpen) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        setMenuOpen(false);
        trigger.current?.focus();
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const items = actions.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]');
        if (!items?.length) return;
        event.preventDefault();
        items[document.activeElement === items[0] ? 1 : 0]?.focus();
      }
    }}>
      <button className="primary-action compact film-agent-main" type="button" disabled={disabled} onClick={() => { setMenuOpen(false); start(); }}>
        {progress.active ? <LoaderCircle size={14} className="loading-spinner" /> : <Clapperboard size={14} />} 一键成片
      </button>
      <button className="primary-action compact video-editor-export-menu-trigger film-agent-trigger" type="button" ref={trigger}
        aria-label="成片 Agent 选项" aria-haspopup="menu" aria-expanded={menuOpen && !disabled}
        title="成片 Agent 选项" disabled={disabled} onClick={() => setMenuOpen((value) => !value)}><ChevronDown size={15} /></button>
      {menuOpen && !disabled && <div className="video-editor-export-menu film-agent-menu" role="menu" aria-label="成片 Agent 选项">
        <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); start(); }}><Clapperboard size={14} />使用内置 Agent</button>
        <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); handoff(); }}><Copy size={14} />交给外部 Agent</button>
      </div>}
    </div>
    {progress.text && <p role="status">{progress.text}</p>}
    {progress.error && <p className="film-error" role="alert">{progress.error}</p>}
  </section>;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const projectDuration = (project: VideoProject) => project.timeline.clips.reduce((sum, clip, index, clips) => sum + videoClipDuration(clip, clips[index - 1]), 0);

export function FilmWorkspace({ page, projects, kind, setKind, composer, openProject, createProject, deleteProject, renderProject, rendering }: {
  page: 'auto-films' | 'video-projects';
  projects: VideoProject[];
  kind: VideoProject['kind'];
  setKind: (kind: VideoProject['kind']) => void;
  composer: ComposerProps;
  openProject: (project: VideoProject) => void;
  createProject: (title: string) => Promise<void>;
  deleteProject: (project: VideoProject) => Promise<void>;
  renderProject: (project: VideoProject) => Promise<void>;
  rendering: ReadonlySet<string>;
}): React.JSX.Element {
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const [error, setError] = useState('');
  const isFilms = page === 'auto-films';
  const visible = projects.filter((item) => item.kind === (isFilms ? 'automatic' : kind));
  useEffect(() => { if (page !== 'auto-films') setPlaying(null); }, [page]);

  const act = async (action: () => Promise<void>) => {
    setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };

  return <main className="film-workspace" aria-label={isFilms ? '自动成片' : '项目'}>
    <div className="film-workspace-inner">
      <header className="film-workspace-header">
        <h1>{isFilms ? '自动成片' : '项目'}</h1>
        {!isFilms && <button type="button" className="primary-action compact" onClick={() => { setKind('manual'); setAdding(true); }}>
          <Plus size={15} /> 新建视频工程
        </button>}
      </header>
      {isFilms ? <FilmComposer {...composer} /> : <div className="film-project-tabs" role="tablist" aria-label="工程类型">
        <button type="button" role="tab" aria-selected={kind === 'manual'} onClick={() => setKind('manual')}>我的项目</button>
        <button type="button" role="tab" aria-selected={kind === 'automatic'} onClick={() => setKind('automatic')}>自动剪辑</button>
      </div>}
      {!isFilms && adding && kind === 'manual' && <form className="film-project-create" onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        void act(async () => { await createProject(name.trim()); setAdding(false); setName(''); }).finally(() => setBusy(false));
      }}>
        <input aria-label="工程名称" placeholder="工程名称" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} autoFocus />
        <button className="primary-action compact" type="submit" disabled={!name.trim() || busy}>创建</button>
        <button className="quiet-button compact" type="button" onClick={() => setAdding(false)}>取消</button>
      </form>}
      {error && <p role="alert" className="film-error">{error}</p>}
      {!visible.length && <div className="film-empty"><Clapperboard size={25} /><p>{isFilms ? '这里会显示自动剪辑的成片' : kind === 'manual' ? '还没有视频工程' : '还没有自动剪辑工程'}</p></div>}
      {visible.map((project) => {
        const output = project.output;
        const stale = output && output.revision !== project.revision;
        const isRendering = rendering.has(project.id);
        const needsRender = !output || stale || project.renderError;
        const poster = output && `photovideo://poster/${output.version}`;
        return <article key={project.id} className={isFilms ? 'film-result' : 'film-project-row'}>
          {isFilms && <div className="film-preview">
            {output ? playing === project.id
              ? <video controls autoPlay playsInline poster={poster} src={`photovideo://project/${output.version}`} key={output.version} />
              : <button type="button" className="film-play" aria-label={`播放 ${project.title}`} onClick={() => setPlaying(project.id)}>
                <img alt="" src={poster} loading="lazy" /><span className="film-play-icon">▶</span>
              </button>
              : <div className="film-preview-placeholder"><Clapperboard size={25} /><span>{isRendering ? '正在渲染' : '等待成片'}</span></div>}
            {output && playing !== project.id && <span className="film-duration">{clock(output.duration)}</span>}
          </div>}
          {!isFilms && <div className="film-project-icon">{poster ? <img alt="" src={poster} /> : <Clapperboard size={22} />}</div>}
          <div className="film-text">
            <header><h2>{project.title}</h2>{!isFilms && <span>{project.timeline.clips.length} 段 · {clock(projectDuration(project))} · {new Date(project.updatedAt).toLocaleDateString()}</span>}</header>
            {isFilms && project.story && <>
              <p>{project.story.description}</p>
              {project.story.direction?.agent === 'external' && <p>外部 Agent 剪辑</p>}
              <dl>
                <dt>故事</dt><dd>{project.story.story}</dd>
                <dt>情绪</dt><dd>{project.story.emotion}</dd>
                {project.story.meaning && <><dt>解读</dt><dd>{project.story.meaning}</dd></>}
              </dl>
              {project.story.direction && (project.story.direction.reviewed.length > 0 || project.story.direction.warnings.length > 0) && <details className="film-review">
                <summary>原片回看 · {project.story.direction.reviewed.length} 处</summary>
                {project.story.direction.summary && <p>{project.story.direction.summary}</p>}
                <ul>{project.story.direction.reviewed.map((review, index) => <li key={index}>
                  <span>{review.fileName ?? review.assetId} · {review.end > review.start ? `${review.start.toFixed(2)} – ${review.end.toFixed(2)} 秒` : '照片'}</span>
                  <p>{review.question}</p>
                </li>)}</ul>
                {project.story.direction.warnings.map((warning) => <p key={warning} role="status">{warning}</p>)}
              </details>}
              {project.story.direction?.roughCut && <details className="film-review">
                <summary>{project.revision > 0 ? '初版粗剪审片' : '粗剪审片'} · {project.story.direction.roughCut.status === 'approved'
                  ? project.story.direction.roughCut.revised ? '已复剪复验' : '已核对画面'
                  : project.story.direction.roughCut.status === 'needs-review' ? '待人工核对' : '未完成'}</summary>
                {project.story.direction.roughCut.initialOpening && <p>粗剪开场 · {project.story.direction.roughCut.initialOpening}</p>}
                {project.story.direction.roughCut.opening && <p>实际开场 · {project.story.direction.roughCut.opening}</p>}
                <p>{project.story.direction.roughCut.summary}</p>
                {project.story.direction.roughCut.issues.length > 0 && <ul>{project.story.direction.roughCut.issues.map((issue, index) => <li key={index}>
                  <span>{issue.at.toFixed(2)} 秒 · {issue.observed}</span><p>预期画面 · {issue.expected}</p>
                </li>)}</ul>}
              </details>}
            </>}
            {isFilms && stale && <p role="status">工程有新的修改，已发布的视频可重新渲染</p>}
            {isFilms && project.renderError && <p role="alert" className="film-error">{project.renderError}</p>}
            <div className="film-project-actions">
              <button type="button" className="secondary-action compact" onClick={() => openProject(project)}><FolderOpen size={14} /> 打开工程</button>
              {project.kind === 'automatic' && (needsRender || isRendering) &&
                <button type="button" className="quiet-button compact" disabled={isRendering} onClick={() => void act(() => renderProject(project))}>
                  {isRendering ? '正在渲染' : output ? '更新成片' : '渲染成片'}
                </button>}
              {!isFilms && <button type="button" className="quiet-button compact" title="删除工程" aria-label={`删除工程 ${project.title}`} disabled={isRendering}
                onClick={() => void act(() => deleteProject(project))}><Trash2 size={14} /></button>}
            </div>
          </div>
        </article>;
      })}
    </div>
  </main>;
}
