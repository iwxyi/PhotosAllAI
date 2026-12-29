import { ArtworkCanvas, ArtworkPanel, type ArtworkTool } from './artwork-editor';
import type { ArtworkLayer } from '@photoallisai/contracts';
import { createPortal } from 'react-dom';
import { persistVideoProject } from './film-workspace';
import { videoClipTiming, videoOutputToSource, videoPlaybackRateAt, videoProjectTimelineSchema, videoSourceToOutput, videoSpeedMaximum, videoSpeedMinimum } from '@photoallisai/contracts';
import type { VideoProject, VideoProjectTimeline } from '@photoallisai/contracts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, ArrowLeftToLine, ArrowRight, ArrowRightToLine, ArrowUpToLine, Check, ChevronDown, Copy, Crop, LoaderCircle, Magnet, Move, Pause, Pencil, Play, Redo2, Scan, Scissors, Trash2, Undo2, Volume2, VolumeX } from 'lucide-react';
import type { VideoEditInput, VideoFilmLut } from '@photoallisai/contracts';
import { mediaTypeForFormat, videoEditInputSchema } from '@photoallisai/contracts';
import { droppedAssetIds, hasAssetDrag } from './asset-drag-session';
import { VideoFilmPreview } from './video-film-preview';

type VideoAsset = { id: string; fileName: string; format: string; modifiedAt?: number; sizeBytes?: number; thumbnailUrl?: string; previewUrl?: string };
type CropArea = VideoEditInput['segments'][number]['crop'];
type Transform = { scale: number; x: number; y: number };
type Clip = VideoProjectTimeline['clips'][number] & { transform: Transform };
type Music = VideoProjectTimeline['music'];
type EditSnapshot = { clips: Clip[]; ratio: string };
type MediaInfo = { duration: number; width: number; height: number };
const fullCrop: CropArea = { x: 0, y: 0, width: 1, height: 1 };
const defaultTransform: Transform = { scale: 1, x: 0, y: 0 };
const imageClipDuration = 3;
const canvasRatios = [{ label: '原视频', value: 'original' }, { label: '16:9', value: '16:9' }, { label: '9:16', value: '9:16' }, { label: '1:1', value: '1:1' }, { label: '4:3', value: '4:3' }] as const;
const previewScales = [{ label: '适合窗口', value: 'fit' }, { label: '50%', value: '0.5' }, { label: '75%', value: '0.75' }, { label: '100%', value: '1' }, { label: '150%', value: '1.5' }, { label: '200%', value: '2' }] as const;
const time = (value: number): string => `${Math.floor(value / 60).toString().padStart(2, '0')}:${Math.floor(value % 60).toString().padStart(2, '0')}`;
const preciseTime = (value: number): string => `${time(value)}.${Math.floor(value % 1 * 10)}`;
const clamp = (value: number, minimum: number, maximum: number): number => Math.min(maximum, Math.max(minimum, value));
const clipGap = 3;
const timelineZoomKey = 'photoallisai.video-edit.timeline-zoom';
const timelineHeightKey = 'photoallisai.video-edit.timeline-height';
const videoVolumeKey = 'photoallisai.video-edit.volume';
const videoMutedKey = 'photoallisai.video-edit.muted';
const sourceUrl = (asset: VideoAsset): string => `photovideo://asset/${asset.id}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0}`;
const draftKey = (id: string): string => `photoallisai.video-edit.draft.${id}`;

function readTimelineZoom(): number {
  try {
    const value = Number(localStorage.getItem(timelineZoomKey));
    return Number.isFinite(value) && value > 0 ? clamp(value, 12, 320) : 72;
  } catch { return 72; }
}

function readTimelineHeight(): number {
  try {
    const value = Number(localStorage.getItem(timelineHeightKey));
    return Number.isFinite(value) && value > 0 ? clamp(value, .2, .62) : .34;
  } catch { return .34; }
}

function readVideoVolume(): number {
  try {
    const value = Number(localStorage.getItem(videoVolumeKey));
    return Number.isFinite(value) && value >= 0 ? clamp(value, 0, 1) : .8;
  } catch { return .8; }
}

function readVideoMuted(): boolean {
  try { return localStorage.getItem(videoMutedKey) === 'true'; } catch { return false; }
}

export async function openSourceVideoProject(assetId: string): Promise<VideoProject> {
  let draft: VideoProjectTimeline | undefined;
  try {
    draft = videoProjectTimelineSchema.safeParse(JSON.parse(localStorage.getItem(draftKey(assetId)) ?? 'null')).data;
  } catch { /* The source can still start a new project. */ }
  const project = await window.desktopApi.openSourceVideoProject({ assetId, ...(draft ? { draft } : {}) });
  try { localStorage.removeItem(draftKey(assetId)); } catch { /* The project is already saved. */ }
  return project;
}

function cropToAspect(info: MediaInfo, desiredAspect: number): CropArea {
  const sourceAspect = info.width / info.height;
  const width = Math.min(1, desiredAspect / sourceAspect);
  const height = Math.min(1, sourceAspect / desiredAspect);
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

function timelineClipWidth(duration: number, pixelsPerSecond: number): number {
  return Math.max(28, duration * pixelsPerSecond);
}

function nearestSnap(value: number, candidates: number[], threshold: number): number {
  const closest = candidates.reduce<{ value: number; distance: number } | null>((best, candidate) => {
    const distance = Math.abs(candidate - value);
    return distance <= threshold && (!best || distance < best.distance) ? { value: candidate, distance } : best;
  }, null);
  return closest?.value ?? value;
}

export function VideoEditor({ project, clipDock, artworkDock, onSaved, onClose, onExportStateChange }: {
  project: VideoProject; clipDock: HTMLElement | null; artworkDock: HTMLElement | null; onSaved: (project: VideoProject) => void;
  onClose: () => void; onExportStateChange: (busy: boolean) => void;
}): React.JSX.Element {
  const [assets, setAssets] = useState<VideoAsset[]>([]);
  const [editingSection, setEditingSection] = useState<'adjust' | 'transition' | 'audio'>('adjust');
  const [artworkTool, setArtworkTool] = useState<ArtworkTool>('text');
  const [selectedArtworkId, setSelectedArtworkId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [thumbnails, setThumbnails] = useState<Record<string, { signature: string; frames: string[] }>>({});
  const [trimVisual, setTrimVisual] = useState<{ key: string; start: number; end: number; sourceStart: number; sourceEnd: number } | null>(null);
  const [thumbnailRefresh, setThumbnailRefresh] = useState(0);
  const [title, setTitle] = useState(project.title);
  const [saveState, setSaveState] = useState('');
  const [saveAttempt, setSaveAttempt] = useState(0);
  const lastSave = useRef(project);
  const savedDraft = useRef('');
  const saveRequest = useRef(0);
  const [music, setMusic] = useState<Music>(() => project.timeline.music);
  const musicRef = useRef<HTMLAudioElement>(null);
  const [clips, setClips] = useState<Clip[]>(() => project.timeline.clips.map((clip) => ({ ...clip, transform: clip.transform ?? defaultTransform })));
  const [selectedKey, setSelectedKey] = useState<string | null>(() => clips[0]?.key ?? null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>(() => clips[0] ? [clips[0].key] : []);
  const selectionAnchor = useRef<string | null>(clips[0]?.key ?? null);
  const [marquee, setMarquee] = useState<{ startX: number; currentX: number; top: number; bottom: number } | null>(null);
  const [info, setInfo] = useState<Record<string, MediaInfo>>({});
  const [ratio, setRatio] = useState<string>(() => project.timeline.ratio);
  const [previewZoom, setPreviewZoom] = useState('fit');
  const [pixelsPerSecond, setPixelsPerSecond] = useState(readTimelineZoom);
  const [timelineHeight, setTimelineHeight] = useState(readTimelineHeight);
  const [volume, setVolume] = useState(readVideoVolume);
  const [muted, setMuted] = useState(readVideoMuted);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [cropMode, setCropMode] = useState(false);
  const [transformMode, setTransformMode] = useState(false);
  const [mode, setMode] = useState<'new' | 'replace'>('new');
  const [encoding, setEncoding] = useState<'h264' | 'ffv1'>('ffv1');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const exporting = useRef(false);
  const [message, setMessage] = useState('');
  const [filmAvailable, setFilmAvailable] = useState(false);
  const [filmLut, setFilmLut] = useState<VideoFilmLut>();
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [history, setHistory] = useState<EditSnapshot[]>([]);
  const [redoHistory, setRedoHistory] = useState<EditSnapshot[]>([]);
  const [backupToken, setBackupToken] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const exportActionsRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const clipElements = useRef(new Map<string, HTMLDivElement>());
  const previousClipRects = useRef(new Map<string, DOMRect>());
  const reorderPointer = useRef<{ key: string; pointerId: number; startX: number; startY: number; active: boolean; before: Clip[] } | null>(null);
  const activeTrimClip = useRef<string | null>(null);
  const previewSelectionRef = useRef<string | null>(null);
  const pendingSeekRef = useRef<{ clipKey: string; time: number } | null>(null);
  const previewStageRef = useRef<HTMLDivElement>(null);
  const timelineViewportRef = useRef<HTMLDivElement>(null);
  const timelineZoomAnchor = useRef<{ time: number; viewportX: number } | null>(null);
  const previewZoomAnchor = useRef<{ x: number; y: number; clientX: number; clientY: number } | null>(null);
  const timelineResizeOrigin = useRef<{ y: number; height: number; boundsHeight: number } | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [previewBounds, setPreviewBounds] = useState({ width: 0, height: 0 });
  const [timelineViewportWidth, setTimelineViewportWidth] = useState(0);
  const [timelineScrollLeft, setTimelineScrollLeft] = useState(0);
  const selected = clips.find((clip) => clip.key === selectedKey) ?? clips[0];
  const selectedAsset = assets.find((asset) => asset.id === selected?.assetId);
  const selectedIsImage = selected?.kind === 'image' || Boolean(selectedAsset && mediaTypeForFormat(selectedAsset.format) === 'image');
  const selectedInfo = info[selected?.assetId ?? ''];
  const selectedAssetId = selected?.assetId;
  const selectedClipKey = selected?.key;
  const selectedStart = selected?.start;
  const previewSelection = selectedAssetId && selectedClipKey ? `${selectedAssetId}:${selectedClipKey}` : null;
  const sourceDuration = selectedIsImage ? selected?.end ?? 0 : selectedInfo?.duration ?? selected?.end ?? 0;
  const sourceRatio = selectedInfo ? selectedInfo.width / selectedInfo.height : 16 / 9;
  const projectSourceInfo = clips[0] ? info[clips[0].assetId] : undefined;
  const selectedCropAspect = selectedInfo && selected ? selectedInfo.width * selected.crop.width / (selectedInfo.height * selected.crop.height) : sourceRatio;
  const defaultFraming = clips.every((clip) => clip.crop.x === 0 && clip.crop.y === 0 && clip.crop.width === 1 && clip.crop.height === 1
    && clip.transform.scale === 1 && clip.transform.x === 0 && clip.transform.y === 0);
  const sameSizedClips = clips.length > 1 && clips.every((clip) => info[clip.assetId]
    && info[clip.assetId]!.width === info[clips[0]!.assetId]?.width && info[clip.assetId]!.height === info[clips[0]!.assetId]?.height);
  const automaticNoCanvas = ratio === 'original' && (clips.length === 1 && selected?.transform.x === 0 && selected?.transform.y === 0
    || clips.length > 1 && defaultFraming && sameSizedClips);
  const projectAspect = ratio === 'original'
    ? (projectSourceInfo ? projectSourceInfo.width / projectSourceInfo.height : sourceRatio)
    : Number(ratio.split(':')[0]) / Number(ratio.split(':')[1]);
  const crop = selected?.crop ?? fullCrop;
  const previewRatio = cropMode ? sourceRatio : automaticNoCanvas && clips.length === 1 ? selectedCropAspect : projectAspect;
  const basePreviewWidth = Math.min(previewBounds.width, previewBounds.height * previewRatio);
  const previewScale = previewZoom === 'fit' ? 1 : Number(previewZoom);
  const previewWidth = basePreviewWidth * previewScale;
  const previewHeight = previewWidth / previewRatio;
  const sourceContentWidth = Math.min(1, projectAspect / sourceRatio);
  const sourceContentHeight = Math.min(1, sourceRatio / projectAspect);
  const transform = selected?.transform ?? defaultTransform;
  const cropBox = cropMode || automaticNoCanvas && clips.length === 1 ? { left: 0, top: 0, width: 1, height: 1 } : {
    left: (1 - sourceContentWidth) / 2 + sourceContentWidth * crop.x + sourceContentWidth * crop.width * (1 - transform.scale) / 2 + transform.x,
    top: (1 - sourceContentHeight) / 2 + sourceContentHeight * crop.y + sourceContentHeight * crop.height * (1 - transform.scale) / 2 + transform.y,
    width: sourceContentWidth * crop.width * transform.scale,
    height: sourceContentHeight * crop.height * transform.scale,
  };
  const previewVideoStyle = cropMode ? { width: '100%', height: '100%', left: '0%', top: '0%' } : {
    width: `${100 / crop.width}%`, height: `${100 / crop.height}%`,
    left: `${-100 * crop.x / crop.width}%`, top: `${-100 * crop.y / crop.height}%`,
  };
  const clipIds = [...new Set(clips.map((clip) => clip.assetId))].join(',');
  const canReplace = project.kind === 'manual' && clips.length > 0 && clips.every((clip) => clip.assetId === clips[0]!.assetId)
    && ['MP4', 'MOV', 'M4V'].includes((assets.find((asset) => asset.id === clips[0]!.assetId)?.format ?? '').toUpperCase());

  useEffect(() => {
    if (!canReplace && mode === 'replace') setMode('new');
  }, [canReplace, mode]);

  useEffect(() => {
    const projectTitle = title.trim() || lastSave.current.title;
    const parsed = videoProjectTimelineSchema.safeParse({ clips, ratio, music, mediaAssetIds: project.timeline.mediaAssetIds });
    if (!parsed.success) return;
    const timeline = parsed.data;
    const fingerprint = JSON.stringify([projectTitle, timeline]);
    if (!savedDraft.current && title === project.title && clips.length === project.timeline.clips.length) {
      const initial = videoProjectTimelineSchema.parse({
        ...project.timeline, clips: project.timeline.clips.map((clip) => ({ ...clip, transform: clip.transform ?? defaultTransform }))
      });
      savedDraft.current = JSON.stringify([project.title, initial]);
    }
    if (savedDraft.current === fingerprint) return;
    savedDraft.current = fingerprint;
    const request = ++saveRequest.current;
    setSaveState('正在保存');
    void persistVideoProject(lastSave.current, projectTitle, timeline).then((result) => {
      lastSave.current = result;
      onSaved(result);
      if (request === saveRequest.current) setSaveState('已保存');
    }).catch(() => {
      if (request !== saveRequest.current) return;
      savedDraft.current = '';
      setSaveState('保存失败');
    });
  }, [clips, music, project, ratio, title, saveAttempt, onSaved]);

  useEffect(() => {
    if (saveState !== '已保存') return;
    const timer = window.setTimeout(() => setSaveState(''), 2000);
    return () => window.clearTimeout(timer);
  }, [saveState]);

  useEffect(() => {
    try { localStorage.setItem(timelineZoomKey, String(pixelsPerSecond)); } catch { /* Keep the current editor state. */ }
  }, [pixelsPerSecond]);

  useEffect(() => {
    try { localStorage.setItem(timelineHeightKey, String(timelineHeight)); } catch { /* Keep the current editor state. */ }
  }, [timelineHeight]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) { video.volume = volume * (music?.originalVolume ?? 1); video.muted = muted || volume === 0; }
    try {
      localStorage.setItem(videoVolumeKey, String(volume));
      localStorage.setItem(videoMutedKey, String(muted));
    } catch { /* Keep the current editor state. */ }
  }, [volume, muted, selectedAssetId, music?.originalVolume]);

  const timings = useMemo(() => clips.map((clip, index) => videoClipTiming(clip, clips[index - 1])), [clips]);
  const selectedIndex = selected ? clips.findIndex((clip) => clip.key === selected.key) : -1;
  const selectedTiming = timings[selectedIndex];
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !selectedTiming || !selected) return;
    const start = selected.start;
    let frame = 0;
    const update = () => {
      if (videoRef.current !== video) return;
      const rate = videoPlaybackRateAt(selectedTiming, video.currentTime - start);
      if (Math.abs(video.playbackRate - rate) > .001) video.playbackRate = rate;
      if (playing && selectedTiming.ramp) frame = requestAnimationFrame(update);
    };
    update();
    video.addEventListener('seeked', updateWhenPaused);
    function updateWhenPaused() {
      if (!playing) update();
    }
    return () => { cancelAnimationFrame(frame); video.removeEventListener('seeked', updateWhenPaused); };
  }, [playing, selected, selectedAssetId, selectedTiming]);

  const clockInProject = timings.slice(0, Math.max(0, selectedIndex)).reduce((sum, timing) => sum + timing.duration, 0)
    + (selected && selectedTiming ? videoSourceToOutput(selectedTiming, playhead - selected.start) : 0);
  useEffect(() => {
    const audio = musicRef.current;
    if (!audio || !music) return;
    audio.volume = music.volume * volume;
    audio.muted = muted;
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      const seconds = clockInProject % audio.duration;
      if (Math.abs(audio.currentTime - seconds) > .25) audio.currentTime = seconds;
    }
    if (playing) void audio.play().catch(() => undefined);
    else audio.pause();
  }, [clockInProject, music, muted, playing, volume]);

  const updateClips = (change: (current: Clip[]) => Clip[]) => {
    setHistory((past) => [...past.slice(-29), { clips, ratio }]);
    setRedoHistory([]);
    setClips(change);
    setMessage('');
  };
  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setRedoHistory((past) => [...past.slice(-29), { clips, ratio }]);
    setClips(previous.clips);
    setRatio(previous.ratio);
    setHistory((past) => past.slice(0, -1));
  };
  const redo = () => {
    const next = redoHistory.at(-1);
    if (!next) return;
    setHistory((past) => [...past.slice(-29), { clips, ratio }]);
    setClips(next.clips);
    setRatio(next.ratio);
    setRedoHistory((past) => past.slice(0, -1));
  };

  useEffect(() => {
    if (!exportMenuOpen) return;
    const closeOutside = (event: PointerEvent) => { if (event.target instanceof Node && !exportActionsRef.current?.contains(event.target)) setExportMenuOpen(false); };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setExportMenuOpen(false); };
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeEscape);
    return () => { window.removeEventListener('pointerdown', closeOutside); window.removeEventListener('keydown', closeEscape); };
  }, [exportMenuOpen]);
  useEffect(() => {
    if (!contextMenu) return;
    contextMenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.video-editor-context-menu')) setContextMenu(null);
    };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setContextMenu(null); };
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeEscape);
    return () => { window.removeEventListener('pointerdown', closeOutside); window.removeEventListener('keydown', closeEscape); };
  }, [contextMenu]);

  const navigateContextMenu = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = current;
    if (event.key === 'ArrowDown') next = (current + 1 + items.length) % items.length;
    else if (event.key === 'ArrowUp') next = (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    items[next]?.focus();
  };

  useEffect(() => {
    const stage = previewStageRef.current;
    if (!stage) return;
    const resize = () => {
      const style = getComputedStyle(stage);
      setPreviewBounds({
        width: stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        height: stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      });
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [cropMode]);

  useEffect(() => {
    const editor = previewStageRef.current?.closest('.video-editor');
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!editor || !context) return;
    const updateContrast = () => {
      const video = videoRef.current;
      if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const frame = frameRef.current?.getBoundingClientRect();
      const image = video.getBoundingClientRect();
      if (!frame || !image.width || !image.height) return;
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        editor.querySelectorAll<HTMLElement>('.video-editor-header .video-editor-icon, .film-editor-name, .video-editor-save-status, .video-editor-export-actions, .video-editor-preview-controls .video-editor-icon, .video-editor-playback-time, .video-editor-status, .video-editor-preview-controls > select').forEach((control) => {
          const bounds = control.getBoundingClientRect();
          const x = bounds.left + bounds.width / 2;
          const y = bounds.top + bounds.height / 2;
          let lightBackground = false;
          if (x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom
            && x >= image.left && x <= image.right && y >= image.top && y <= image.bottom) {
            const sampleX = clamp(Math.floor((x - image.left) / image.width * canvas.width), 1, canvas.width - 2);
            const sampleY = clamp(Math.floor((y - image.top) / image.height * canvas.height), 1, canvas.height - 2);
            const pixels = context.getImageData(sampleX - 1, sampleY - 1, 3, 3).data;
            let brightness = 0;
            for (let index = 0; index < pixels.length; index += 4) brightness += .2126 * pixels[index]! + .7152 * pixels[index + 1]! + .0722 * pixels[index + 2]!;
            lightBackground = brightness / 9 > 150;
          }
          control.style.setProperty('--video-overlay-color', lightBackground ? '#181818' : '#fff');
          control.style.setProperty('--video-overlay-blend', 'normal');
        });
      } catch {
        // Some video protocols prohibit reading pixels; CSS blending remains the fallback.
      }
    };
    updateContrast();
    const interval = window.setInterval(updateContrast, 250);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const viewport = timelineViewportRef.current;
    if (!viewport) return;
    const resize = () => setTimelineViewportWidth(viewport.clientWidth);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const timeline = timelineViewportRef.current;
    const stage = previewStageRef.current;
    if (!timeline || !stage) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 80 : 1);
      const factor = Math.exp(-clamp(delta, -100, 100) * .003);
      if (event.currentTarget === timeline) {
        const bounds = timeline.getBoundingClientRect();
        const viewportX = clamp(event.clientX - bounds.left, 0, timeline.clientWidth);
        const contentX = timeline.scrollLeft + viewportX - 14;
        let left = 0;
        let elapsed = 0;
        let time = 0;
        for (const timing of timings) {
          const width = timelineClipWidth(timing.duration, pixelsPerSecond);
          if (contentX <= left + width) { time = elapsed + clamp((contentX - left) / width, 0, 1) * timing.duration; break; }
          left += width + clipGap;
          elapsed += timing.duration;
          time = elapsed;
        }
        timelineZoomAnchor.current = { time, viewportX };
        setPixelsPerSecond((value) => clamp(value * factor, 12, 320));
      } else {
        const frame = frameRef.current;
        if (!frame) return;
        const bounds = frame.getBoundingClientRect();
        previewZoomAnchor.current = { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height, clientX: event.clientX, clientY: event.clientY };
        setPreviewZoom((value) => String(clamp((value === 'fit' ? 1 : Number(value)) * factor, .25, 4)));
      }
    };
    timeline.addEventListener('wheel', wheel, { passive: false });
    stage.addEventListener('wheel', wheel, { passive: false });
    return () => { timeline.removeEventListener('wheel', wheel); stage.removeEventListener('wheel', wheel); };
  }, [timings, pixelsPerSecond]);

  useLayoutEffect(() => {
    const anchor = timelineZoomAnchor.current;
    const viewport = timelineViewportRef.current;
    if (!anchor || !viewport) return;
    timelineZoomAnchor.current = null;
    let left = 0;
    let elapsed = 0;
    for (const { duration } of timings) {
      const width = timelineClipWidth(duration, pixelsPerSecond);
      if (anchor.time <= elapsed + duration) {
        viewport.scrollLeft = Math.max(0, left + width * clamp((anchor.time - elapsed) / duration, 0, 1) + 14 - anchor.viewportX);
        return;
      }
      left += width + clipGap;
      elapsed += duration;
    }
  }, [timings, pixelsPerSecond]);

  useLayoutEffect(() => {
    const anchor = previewZoomAnchor.current;
    const stage = previewStageRef.current;
    const frame = frameRef.current;
    if (!anchor || !stage || !frame) return;
    previewZoomAnchor.current = null;
    const bounds = frame.getBoundingClientRect();
    stage.scrollLeft += bounds.left + anchor.x * bounds.width - anchor.clientX;
    stage.scrollTop += bounds.top + anchor.y * bounds.height - anchor.clientY;
  }, [previewZoom]);

  useEffect(() => {
    const ids = clipIds.split(',').filter(Boolean);
    if (!ids.length) return;
    let canceled = false;
    void window.desktopApi.listCatalogAssetPage({ assetIds: ids, limit: Math.min(500, ids.length) }).then((page) => {
      if (canceled) return;
      const found = page.items.filter((asset) => !asset.offline).map((asset): VideoAsset => ({
        id: asset.id, fileName: asset.fileName, format: asset.format, modifiedAt: asset.modifiedAt,
        sizeBytes: asset.sizeBytes, thumbnailUrl: asset.thumbnailUrl, previewUrl: asset.previewUrl
      }));
      if (found.length !== ids.length) setMessage(`${ids.length - found.length} 个工程素材离线或已从图库移除`);
      setAssets((current) => [...new Map([...current, ...found].map((asset) => [asset.id, asset])).values()]);
    }).catch(() => { if (!canceled) setMessage('无法读取视频资料'); });
    return () => { canceled = true; };
  }, [clipIds]);

  useEffect(() => {
    for (const assetId of clipIds.split(',').filter(Boolean)) {
      if (info[assetId]) continue;
      const asset = assets.find((item) => item.id === assetId);
      if (!asset) continue;
      if (mediaTypeForFormat(asset.format) === 'image') {
        const image = new Image();
        image.onload = () => setInfo((current) => ({ ...current, [assetId]: { duration: imageClipDuration, width: image.naturalWidth, height: image.naturalHeight } }));
        image.onerror = () => setMessage(`无法读取 ${asset.fileName}`);
        image.src = asset.previewUrl ?? `photoasset://preview/${asset.id}`;
        continue;
      }
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.src = sourceUrl(asset);
      probe.onloadedmetadata = () => {
        const value = { duration: probe.duration, width: probe.videoWidth, height: probe.videoHeight };
        if (Number.isFinite(value.duration) && value.duration > 0 && value.width > 0 && value.height > 0) {
          setInfo((current) => ({ ...current, [assetId]: value }));
        }
        probe.removeAttribute('src'); probe.load();
      };
      probe.onerror = () => { setMessage(`无法读取 ${asset.fileName}`); probe.removeAttribute('src'); probe.load(); };
    }
  }, [clipIds, assets, info, projectAspect, ratio]);

  useEffect(() => {
    if (ratio === 'original' && !projectSourceInfo) return;
    if (!clips.some((clip) => clip.end === 0 && info[clip.assetId])) return;
    setClips((current) => current.map((clip) => {
      const source = info[clip.assetId];
      return clip.end === 0 && source ? { ...clip, end: source.duration, crop: fullCrop, transform: clip.transform ?? defaultTransform } : clip;
    }));
  }, [clips, info, projectAspect, projectSourceInfo, ratio]);

  useEffect(() => {
    let canceled = false;
    const probes: HTMLVideoElement[] = [];
    const controller = new AbortController();
    for (const clip of clips) {
      const asset = assets.find((item) => item.id === clip.assetId);
      if (clip.kind === 'image') continue;
      const signature = `${clip.assetId}:${clip.start}:${clip.end}:${asset?.modifiedAt ?? 0}:${asset?.sizeBytes ?? 0}`;
      if (!asset || clip.end <= clip.start || activeTrimClip.current === clip.key || thumbnails[clip.key]?.signature === signature) continue;
      const probe = document.createElement('video');
      probes.push(probe);
      probe.muted = true;
      probe.preload = 'auto';
      probe.src = sourceUrl(asset);
      const capture = async () => {
        if (!probe.duration || canceled) return;
        const frames: string[] = [];
        const canvas = document.createElement('canvas');
        canvas.height = 68;
        canvas.width = Math.max(1, Math.round(canvas.height * probe.videoWidth / probe.videoHeight));
        const context = canvas.getContext('2d');
        if (!context) return;
        const frameCount = Math.min(24, Math.max(2, Math.ceil(timelineClipWidth(videoClipTiming(clip, clips[clips.indexOf(clip) - 1]).duration, pixelsPerSecond) / canvas.width)));
        for (let index = 0; index < frameCount; index += 1) {
          const at = Math.min(probe.duration - .04, clip.start + (clip.end - clip.start) * (index + .5) / frameCount);
          await new Promise<void>((resolve) => {
            const done = () => { probe.removeEventListener('seeked', done); controller.signal.removeEventListener('abort', done); resolve(); };
            probe.addEventListener('seeked', done, { once: true });
            controller.signal.addEventListener('abort', done, { once: true });
            probe.currentTime = Math.max(0, at);
            if (Math.abs(probe.currentTime - at) < .005 && probe.readyState >= 2) done();
          });
          if (canceled) break;
          context.drawImage(probe, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL('image/jpeg', .72));
        }
        if (!canceled && frames.length) {
          setThumbnails((current) => ({ ...current, [clip.key]: { signature, frames } }));
          setTrimVisual((current) => current?.key === clip.key ? null : current);
        }
        probe.removeAttribute('src');
        probe.load();
      };
      probe.addEventListener('loadeddata', () => { void capture(); }, { once: true });
      probe.addEventListener('error', () => { probe.removeAttribute('src'); probe.load(); }, { once: true });
    }
    return () => {
      canceled = true;
      controller.abort();
      for (const probe of probes) { probe.removeAttribute('src'); probe.load(); }
    };
  }, [clips, assets, thumbnails, pixelsPerSecond, thumbnailRefresh]);

  useEffect(() => {
    const video = videoRef.current;
    if (selectedIsImage) {
      if (previewSelectionRef.current !== previewSelection && selectedStart !== undefined) {
        previewSelectionRef.current = previewSelection;
        const pending = pendingSeekRef.current;
        setPlayhead(pending && pending.clipKey === selectedClipKey ? pending.time : selectedStart);
        pendingSeekRef.current = null;
      }
      return;
    }
    if (!video || selectedStart === undefined || !previewSelection || previewSelectionRef.current === previewSelection) return;
    previewSelectionRef.current = previewSelection;
    const seek = () => {
      const pending = pendingSeekRef.current;
      const time = pending && pending.clipKey === selectedClipKey ? pending.time : selectedStart;
      pendingSeekRef.current = null;
      video.currentTime = time;
      setPlayhead(time);
    };
    if (video.readyState >= 1) seek(); else video.addEventListener('loadedmetadata', seek, { once: true });
    return () => video.removeEventListener('loadedmetadata', seek);
  }, [previewSelection, selectedStart, selectedClipKey, selectedIsImage]);

  useEffect(() => {
    if (!selectedIsImage || !playing || !selected) return;
    const interval = window.setInterval(() => {
      setPlayhead((time) => {
        const nextTime = time + .05;
        if (nextTime < selected.end) return nextTime;
        const next = clips[clips.findIndex((clip) => clip.key === selected.key) + 1];
        if (next) {
          pendingSeekRef.current = { clipKey: next.key, time: next.start };
          setSelectedKey(next.key);
          if (next.kind !== 'image') window.setTimeout(() => void videoRef.current?.play().catch(() => setPlaying(false)), 100);
          return next.start;
        }
        setPlaying(false);
        return selected.end;
      });
    }, 50);
    return () => window.clearInterval(interval);
  }, [selectedIsImage, playing, selected, clips]);

  const seek = (value: number) => { if (videoRef.current) videoRef.current.currentTime = value; setPlayhead(value); };
  const chooseRatio = (value: string) => {
    if (value === ratio) return;
    setHistory((past) => [...past.slice(-29), { clips, ratio }]);
    setRedoHistory([]);
    setRatio(value);
    setCropMode(false);
    setMessage('');
  };
  const appendAssets = async (ids: string[]) => {
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return;
    try {
      const page = await window.desktopApi.listCatalogAssetPage({ assetIds: uniqueIds, limit: 500 });
      const assetsById = new Map(page.items.map((asset) => [asset.id, asset]));
      const incoming = uniqueIds.map((id) => assetsById.get(id)).filter((asset): asset is NonNullable<typeof asset> => Boolean(asset));
      const nextAssets = incoming.map((asset) => ({ id: asset.id, fileName: asset.fileName, format: asset.format, modifiedAt: asset.modifiedAt, sizeBytes: asset.sizeBytes, thumbnailUrl: asset.thumbnailUrl, previewUrl: asset.previewUrl }));
      setAssets((current) => [...new Map([...current, ...nextAssets].map((asset) => [asset.id, asset])).values()]);
      const added = await Promise.all(nextAssets.map(async (asset): Promise<Clip> => {
        const kind = mediaTypeForFormat(asset.format);
        let transform = defaultTransform;
        if (kind === 'image' && clips.length) {
          const image = new Image();
          image.src = asset.previewUrl ?? `photoasset://preview/${asset.id}`;
          try {
            await image.decode();
            const imageAspect = image.naturalWidth / image.naturalHeight;
            transform = { scale: Math.max(1, projectAspect / imageAspect, imageAspect / projectAspect), x: 0, y: 0 };
          } catch { /* Keep the original size when the image cannot be measured. */ }
        }
        return { key: crypto.randomUUID(), assetId: asset.id, kind, start: 0, end: kind === 'image' ? imageClipDuration : 0, crop: fullCrop, transform };
      }));
      if (!added.length) { setMessage('拖入的项目中没有可用媒体'); return; }
      updateClips((current) => [...current, ...added]);
      setSelectedKey(added.at(-1)!.key);
      setSelectedKeys([added.at(-1)!.key]);
      selectionAnchor.current = added.at(-1)!.key;
    } catch { setMessage('无法添加图库媒体'); }
  };
  const dropGalleryAssets = (event: React.DragEvent<HTMLDivElement>) => {
    const ids = droppedAssetIds(event.dataTransfer);
    setDragOver(false);
    if (!ids) return;
    event.preventDefault();
    event.stopPropagation();
    void appendAssets(ids);
  };
  const splitClip = () => {
    if (!selected || !selectedGeometry || playhead <= selected.start + .05 || playhead >= selected.end - .05) return;
    const boundary = snapSourceTime(playhead, selected);
    if (boundary <= selected.start + .05 || boundary >= selected.end - .05) return;
    const next = { ...selected, key: crypto.randomUUID(), start: boundary, speedChange: 'auto' as const };
    updateClips((current) => current.flatMap((clip) => clip.key === selected.key ? [{ ...clip, end: boundary, transition: 'cut' }, next] : [clip]));
    setSelectedKey(next.key);
  };
  const snapSourceTime = (value: number, clip: Clip) => snapEnabled
    ? nearestSnap(value, [0, info[clip.assetId]?.duration ?? clip.end], 6 / pixelsPerSecond)
    : value;
  const keepLeftOfPlayhead = () => {
    if (!selected || !selectedGeometry || playhead <= selected.start + .05 || playhead >= selected.end - .05) return;
    const boundary = snapSourceTime(playhead, selected);
    if (boundary <= selected.start + .05) return;
    updateClips((current) => [...current.slice(0, selectedGeometry.index), { ...selected, end: boundary }]);
    setSelectedKey(selected.key);
    seek(boundary);
  };
  const keepRightOfPlayhead = () => {
    if (!selected || !selectedGeometry || playhead <= selected.start + .05 || playhead >= selected.end - .05) return;
    const boundary = snapSourceTime(playhead, selected);
    if (boundary >= selected.end - .05) return;
    updateClips((current) => [{ ...selected, start: boundary }, ...current.slice(selectedGeometry.index + 1)]);
    setSelectedKey(selected.key);
    seek(boundary);
  };
  const duplicateSelected = () => {
    if (!selected || !selectedGeometry) return;
    duplicateClip(selected);
  };
  const duplicateClip = (clip: Clip) => {
    const index = clips.findIndex((item) => item.key === clip.key);
    if (index < 0) return;
    const duplicate = { ...clip, key: crypto.randomUUID() };
    updateClips((current) => [...current.slice(0, index + 1), duplicate, ...current.slice(index + 1)]);
    setSelectedKey(duplicate.key);
    setContextMenu(null);
  };
  const removeClip = (key: string) => {
    const index = clips.findIndex((clip) => clip.key === key);
    if (index < 0) return;
    updateClips((current) => current.filter((clip) => clip.key !== key));
    if (selectedKey === key) setSelectedKey(clips[index + 1]?.key ?? clips[index - 1]?.key ?? null);
    setContextMenu(null);
  };
  const moveClip = (key: string, direction: number) => {
    const index = clips.findIndex((clip) => clip.key === key);
    const destination = index + direction;
    if (index < 0 || destination < 0 || destination >= clips.length) return;
    updateClips((current) => {
      const next = [...current];
      [next[index], next[destination]] = [next[destination]!, next[index]!];
      return next;
    });
    setContextMenu(null);
  };
  const resetClipCrop = (clip: Clip) => {
    updateClips((current) => current.map((item) => item.key === clip.key ? { ...item, crop: fullCrop } : item));
    setContextMenu(null);
  };
  const resetClipTransform = (clip: Clip) => {
    updateClips((current) => current.map((item) => item.key === clip.key ? { ...item, transform: defaultTransform } : item));
    setContextMenu(null);
  };
  const dragTransform = (event: React.PointerEvent<HTMLElement>, kind: 'move' | 'scale') => {
    if (!selected || cropMode || !frameRef.current) return;
    event.preventDefault(); event.stopPropagation();
    const target = event.currentTarget;
    const bounds = frameRef.current.getBoundingClientRect();
    const origin = { x: event.clientX, y: event.clientY, transform: selected.transform ?? defaultTransform };
    setHistory((past) => [...past.slice(-29), { clips, ratio }]);
    setRedoHistory([]);
    target.setPointerCapture(event.pointerId);
    target.onpointermove = (move) => {
      const dx = (move.clientX - origin.x) / Math.max(1, bounds.width);
      const dy = (move.clientY - origin.y) / Math.max(1, bounds.height);
      const next = kind === 'move'
        ? { ...origin.transform, x: clamp(origin.transform.x + dx, -10, 10), y: clamp(origin.transform.y + dy, -10, 10) }
        : { ...origin.transform, scale: clamp(origin.transform.scale + (dx + dy) * .75, .05, 8) };
      setClips((current) => current.map((clip) => clip.key === selected.key ? { ...clip, transform: next } : clip));
    };
    const finish = () => { target.onpointermove = null; target.onpointerup = null; target.onpointercancel = null; if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId); };
    target.onpointerup = finish;
    target.onpointercancel = finish;
  };
  const dragCrop = (event: React.PointerEvent<HTMLElement>, kind: 'move' | 'nw' | 'ne' | 'sw' | 'se') => {
    if (!selected || !selectedInfo || !frameRef.current) return;
    event.preventDefault(); event.stopPropagation();
    const target = event.currentTarget;
    const bounds = frameRef.current.getBoundingClientRect();
    const origin = { x: event.clientX, y: event.clientY, crop: selected.crop };
    setHistory((past) => [...past.slice(-29), { clips, ratio }]);
    setRedoHistory([]);
    target.setPointerCapture(event.pointerId);
    target.onpointermove = (move) => {
      const dx = (move.clientX - origin.x) / bounds.width;
      const dy = (move.clientY - origin.y) / bounds.height;
      let crop: CropArea;
      if (kind === 'move') crop = { ...origin.crop, x: clamp(origin.crop.x + dx, 0, 1 - origin.crop.width), y: clamp(origin.crop.y + dy, 0, 1 - origin.crop.height) };
      else {
        const right = origin.crop.x + origin.crop.width;
        const bottom = origin.crop.y + origin.crop.height;
        const left = kind.includes('w') ? clamp(origin.crop.x + dx, 0, right - .04) : origin.crop.x;
        const top = kind.includes('n') ? clamp(origin.crop.y + dy, 0, bottom - .04) : origin.crop.y;
        const nextRight = kind.includes('e') ? clamp(right + dx, left + .04, 1) : right;
        const nextBottom = kind.includes('s') ? clamp(bottom + dy, top + .04, 1) : bottom;
        crop = { x: left, y: top, width: nextRight - left, height: nextBottom - top };
      }
      setClips((current) => current.map((clip) => clip.key === selected.key ? { ...clip, crop } : clip));
    };
    const finish = () => {
      target.onpointermove = null; target.onpointerup = null; target.onpointercancel = null;
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    };
    target.onpointerup = finish;
    target.onpointercancel = finish;
  };
  const dragEdge = (event: React.PointerEvent<HTMLButtonElement>, clip: Clip, edge: 'start' | 'end') => {
    const track = event.currentTarget.closest<HTMLElement>('.video-editor-clip');
    const duration = clip.kind === 'image' ? 3600 : info[clip.assetId]?.duration;
    if (!track || !duration) return;
    event.preventDefault(); event.stopPropagation();
    videoRef.current?.pause();
    activeTrimClip.current = clip.key;
    setTrimVisual({ key: clip.key, start: clip.start, end: clip.end, sourceStart: clip.start, sourceEnd: clip.end });
    pendingSeekRef.current = { clipKey: clip.key, time: edge === 'start' ? clip.start : clip.end };
    setSelectedKey(clip.key);
    const target = event.currentTarget;
    const originX = event.clientX;
    const originValue = edge === 'start' ? clip.start : clip.end;
    const bounds = track.getBoundingClientRect();
    const timelinePixelsPerSecond = bounds.width / Math.max(.05, clip.end - clip.start);
    const before = clips;
    setHistory((past) => [...past.slice(-29), { clips: before, ratio }]);
    setRedoHistory([]);
    target.setPointerCapture(event.pointerId);
    target.onpointermove = (move) => {
      const delta = (move.clientX - originX) / timelinePixelsPerSecond;
      const boundary = edge === 'start'
        ? clamp(originValue + delta, 0, clip.end - .05)
        : clamp(originValue + delta, clip.start + .05, duration);
      const snapped = snapEnabled ? nearestSnap(boundary, [0, duration], 6 / timelinePixelsPerSecond) : boundary;
      const snappedBoundary = edge === 'start' ? clamp(snapped, 0, clip.end - .05) : clamp(snapped, clip.start + .05, duration);
      pendingSeekRef.current = { clipKey: clip.key, time: snappedBoundary };
      setTrimVisual((current) => current?.key === clip.key ? { ...current, [edge]: snappedBoundary } : current);
      setClips((current) => current.map((item) => item.key === clip.key ? {
        ...item,
        [edge]: snappedBoundary
      } : item));
      setPlayhead(snappedBoundary);
      if (videoRef.current?.dataset.assetId === clip.assetId) videoRef.current.currentTime = snappedBoundary;
    };
    const finish = () => {
      activeTrimClip.current = null;
      setThumbnailRefresh((value) => value + 1);
      target.onpointermove = null;
      target.onpointerup = null;
      target.onpointercancel = null;
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    };
    target.onpointerup = finish;
    target.onpointercancel = finish;
  };
  const seekTimeline = (clientX: number, scale: HTMLElement) => {
    if (!timelineGeometry.length) return;
    const x = clamp(clientX - scale.getBoundingClientRect().left, 0, timelineWidth);
    const currentSegment = timelineGeometry.find((item) => x <= item.left + item.width + clipGap / 2) ?? timelineGeometry.at(-1)!;
    const outputPosition = currentSegment.timeStart + clamp((x - currentSegment.left) / currentSegment.width, 0, 1) * currentSegment.timing.duration;
    const snapPoints = [...timelineGeometry.flatMap((item) => [item.timeStart, item.timeStart + item.timing.duration]), ...Array.from({ length: Math.floor(totalDuration) + 1 }, (_, index) => index)];
    const snappedPosition = snapEnabled ? nearestSnap(outputPosition, snapPoints, 8 / pixelsPerSecond) : outputPosition;
    const segment = timelineGeometry.find((item) => snappedPosition < item.timeStart + item.timing.duration) ?? timelineGeometry.at(-1)!;
    const localTime = videoOutputToSource(segment.timing, snappedPosition - segment.timeStart);
    const time = segment.clip.start + localTime;
    pendingSeekRef.current = { clipKey: segment.clip.key, time };
    setSelectedKey(segment.clip.key);
    seek(time);
  };
  const startScrub = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!totalDuration) return;
    event.preventDefault();
    videoRef.current?.pause();
    const scale = event.currentTarget;
    seekTimeline(event.clientX, scale);
    scale.setPointerCapture(event.pointerId);
    scale.onpointermove = (move) => seekTimeline(move.clientX, scale);
    const finish = () => { scale.onpointermove = null; scale.onpointerup = null; scale.onpointercancel = null; if (scale.hasPointerCapture(event.pointerId)) scale.releasePointerCapture(event.pointerId); };
    scale.onpointerup = finish;
    scale.onpointercancel = finish;
  };
  const startClipReorder = (event: React.PointerEvent<HTMLDivElement>, clip: Clip) => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) return;
    event.preventDefault();
    reorderPointer.current = { key: clip.key, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, before: clips };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const selectClip = (clip: Clip, event: React.PointerEvent<HTMLDivElement>) => {
    if (event.shiftKey && selectionAnchor.current) {
      const from = clips.findIndex((item) => item.key === selectionAnchor.current);
      const to = clips.findIndex((item) => item.key === clip.key);
      setSelectedKeys(clips.slice(Math.min(from, to), Math.max(from, to) + 1).map((item) => item.key));
    } else if (event.ctrlKey || event.metaKey) {
      setSelectedKeys((current) => current.includes(clip.key) ? current.filter((key) => key !== clip.key) : [...current, clip.key]);
      selectionAnchor.current = clip.key;
    } else {
      setSelectedKeys([clip.key]);
      selectionAnchor.current = clip.key;
    }
    setSelectedKey(clip.key);
  };
  const startMarquee = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
    const startX = event.clientX - bounds.left;
    const bottom = event.clientY - bounds.top;
    setMarquee({ startX, currentX: startX, top: bottom, bottom });
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveMarquee = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!marquee) return;
    const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
    const currentX = event.clientX - bounds.left;
    const top = Math.min(event.clientY - bounds.top, marquee.bottom);
    setMarquee({ ...marquee, currentX, top });
    const keys = [...clipElements.current].filter(([, element]) => {
      const rect = element.getBoundingClientRect();
      return rect.left - bounds.left < Math.max(marquee.startX, currentX) && rect.right - bounds.left > Math.min(marquee.startX, currentX) && rect.bottom - bounds.top > top;
    }).map(([key]) => key);
    setSelectedKeys(keys);
    if (keys.length) setSelectedKey(keys.at(-1)!);
  };
  const moveClipReorder = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = reorderPointer.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
    if (!drag.active) {
      drag.active = true;
      videoRef.current?.pause();
      setHistory((past) => [...past.slice(-29), { clips: drag.before, ratio }]);
      setRedoHistory([]);
    }
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.video-editor-clip');
    const targetKey = target?.dataset.clipKey;
    if (!targetKey || targetKey === drag.key) return;
    setClips((current) => {
      const from = current.findIndex((item) => item.key === drag.key);
      const to = current.findIndex((item) => item.key === targetKey);
      if (from < 0 || to < 0 || from === to) return current;
      const next = [...current];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item!);
      return next;
    });
  };
  const finishClipReorder = (event: React.PointerEvent<HTMLDivElement>) => {
    if (reorderPointer.current?.pointerId === event.pointerId) reorderPointer.current = null;
  };
  useLayoutEffect(() => {
    const nextRects = new Map<string, DOMRect>();
    for (const [key, element] of clipElements.current) {
      const next = element.getBoundingClientRect();
      const previous = previousClipRects.current.get(key);
      if (previous && Math.abs(previous.left - next.left) > 1 && element.dataset.dragging !== 'true') {
        element.style.transition = 'none';
        element.style.transform = `translateX(${previous.left - next.left}px)`;
        requestAnimationFrame(() => {
          element.style.transition = '';
          element.style.transform = '';
        });
      }
      nextRects.set(key, next);
    }
    previousClipRects.current = nextRects;
  }, [clips.map((clip) => clip.key).join('|')]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (exporting.current || event.defaultPrevented || event.repeat || event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]')) return;
      let shortcuts: Record<string, string> = {};
      try { shortcuts = JSON.parse(localStorage.getItem('photoallisai.shortcuts.v1') ?? '{}') as Record<string, string>; } catch { /* Use defaults. */ }
      const defaults: Record<string, string> = { videoPlayPause: 'Space', videoSplit: 'S', videoKeepLeft: 'Q', videoKeepRight: 'W', videoDeleteClip: 'Delete', videoUndo: 'Mod+Z', videoRedo: 'Mod+Shift+Z', videoCrop: 'C', videoFrameBack: 'ArrowLeft', videoFrameForward: 'ArrowRight', videoZoomIn: 'Shift++', videoZoomOut: '-', videoFitTimeline: 'Shift+Z', videoToggleSnap: 'N' };
      const key = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
      const parts = [event.metaKey || event.ctrlKey ? 'Mod' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', key].filter(Boolean);
      const pressed = parts.join('+');
      const matches = (action: string) => (shortcuts[action] ?? defaults[action]) === pressed;
      if (matches('videoUndo')) { event.preventDefault(); undo(); }
      else if (matches('videoRedo')) { event.preventDefault(); redo(); }
      else if (matches('videoPlayPause')) { event.preventDefault(); if (selectedIsImage) { if (selected && playhead >= selected.end - .05) seek(selected.start); setPlaying((value) => !value); } else { const video = videoRef.current; if (video?.paused) void video.play(); else video?.pause(); } }
      else if (matches('videoSplit')) { event.preventDefault(); splitClip(); }
      else if (matches('videoKeepLeft')) { event.preventDefault(); keepLeftOfPlayhead(); }
      else if (matches('videoKeepRight')) { event.preventDefault(); keepRightOfPlayhead(); }
      else if (matches('videoToggleSnap')) { event.preventDefault(); setSnapEnabled((enabled) => !enabled); }
      else if (matches('videoZoomIn') || ((shortcuts.videoZoomIn ?? defaults.videoZoomIn) === 'Shift++' && event.shiftKey && event.code === 'Equal')) { event.preventDefault(); setPixelsPerSecond((value) => Math.min(320, value * 1.25)); }
      else if (matches('videoZoomOut')) { event.preventDefault(); setPixelsPerSecond((value) => Math.max(12, value / 1.25)); }
      else if (matches('videoFitTimeline')) { event.preventDefault(); fitTimeline(); }
      else if (matches('videoDeleteClip') && selectedKeys.length) { event.preventDefault(); updateClips((current) => current.filter((clip) => !selectedKeys.includes(clip.key))); const next = clips.find((clip) => !selectedKeys.includes(clip.key)); setSelectedKey(next?.key ?? null); setSelectedKeys(next ? [next.key] : []); }
      else if (event.key === 'Enter' && cropMode) { event.preventDefault(); setCropMode(false); }
      else if (matches('videoCrop')) { event.preventDefault(); setCropMode((current) => !current); }
      else if (matches('videoFrameBack') || matches('videoFrameForward')) {
        event.preventDefault();
        if (selected) seek(clamp(playhead + (matches('videoFrameForward') ? 1 : -1) / 30, selected.start, selected.end));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
  const neutral = { brightness: 0, contrast: 1, saturation: 1 };
  const color = selected?.color ?? neutral;
  const look = selected?.look ?? 'original';
  const showEncoding = !automaticNoCanvas || clips.some((clip) => clip.look === 'portra400');
  const filmLook = { original: '', soft: 'contrast(.91) brightness(1.025) saturate(.83)', vivid: 'contrast(1.08) saturate(1.30)',
    mono: 'grayscale(1)', warm: 'sepia(.16) saturate(1.08)', portra400: '' }[look];
  useEffect(() => {
    let active = true;
    void window.desktopApi.videoFilmAvailable().then((value) => {
      if (active) setFilmAvailable(value);
    }, () => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (look !== 'portra400' || filmLut) return;
    let active = true;
    void window.desktopApi.videoFilmLut().then((value) => {
      if (active) setFilmLut(value);
    }, (error: Error) => {
      if (active) setMessage(error.message);
    });
    return () => { active = false; };
  }, [look, filmLut]);
  const selectedSpeed = selected?.speed ?? 1;
  const fade = Math.min(.25, (selectedTiming?.duration ?? 0) / 3);
  const localPlayhead = selected && selectedTiming ? videoSourceToOutput(selectedTiming, playhead - selected.start) : 0;
  const incoming = clips[selectedIndex - 1]?.transition;
  const outgoing = clips[selectedIndex + 1] ? selected?.transition : undefined;
  const entering = selected && incoming && incoming !== 'cut' && fade > 0 ? 1 - clamp(localPlayhead / fade, 0, 1) : 0;
  const leaving = selected && outgoing && outgoing !== 'cut' && fade > 0 ? 1 - clamp(((selectedTiming?.duration ?? 0) - localPlayhead) / fade, 0, 1) : 0;
  const fadeOpacity = Math.max(entering, leaving);
  const fadeColor = (entering >= leaving ? incoming : outgoing) === 'fade-white' ? '#fff' : '#000';
  const previewFilter = `${filmLook} brightness(${1 + color.brightness}) contrast(${color.contrast}) saturate(${color.saturation})`;
  const editSelected = (change: (clip: Clip) => Clip) => {
    if (selected) updateClips((current) => current.map((clip) => clip.key === selected.key ? change(clip) : clip));
  };
  const editSpeed = (speed: number) => {
    if (!selected || speed === selectedSpeed || !Number.isFinite(speed) || speed < videoSpeedMinimum || speed > videoSpeedMaximum) return;
    updateClips((current) => current.map((clip, index) => {
      if (clip.key === selected.key) return { ...clip, speed, speedChange: clip.speedChange ?? 'auto' };
      return index === selectedIndex + 1 && clip.kind !== 'image' && !clip.speedChange ? { ...clip, speedChange: 'auto' } : clip;
    }));
  };
  const attachResource = async (kind: 'lut' | 'music') => {
    try {
      const resource = await window.desktopApi.importVideoProjectResource(kind);
      if (!resource) return;
      if (kind === 'music') setMusic({ ...resource, volume: .25, originalVolume: .8 });
      else editSelected((clip) => ({ ...clip, lut: resource }));
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const exportVideo = async () => {
    if (exporting.current) return;
    const parsed = videoEditInputSchema.safeParse({ mode, ...(ratio !== 'original' ? { canvasAspect: projectAspect } : {}), ...(automaticNoCanvas && mode === 'new' && !music && !clips.some((clip) => clip.artwork?.length || clip.color || clip.lut || clip.look || (clip.transition && clip.transition !== 'cut') || (clip.speed ?? 1) !== 1) ? {} : { encoding }), segments: clips, music });
    if (!parsed.success) { setMessage('请检查每段视频的起止时间和裁剪区域'); return; }
    exporting.current = true;
    onExportStateChange(true);
    setBusy(true); setMessage('');
    setExportMenuOpen(false);
    setContextMenu(null);
    if (mode === 'replace') {
      setPlaying(false);
      videoRef.current?.pause();
      videoRef.current?.removeAttribute('src');
      videoRef.current?.load();
    }
    try {
      const result = await window.desktopApi.exportVideoEdit(parsed.data);
      setMessage(result ? `导出完成：${result.path}` : '已取消导出');
      if (result?.backupToken) setBackupToken(result.backupToken);
      if (result?.assetId) {
        const page = await window.desktopApi.listCatalogAssetPage({ assetIds: [result.assetId], limit: 1 });
        const asset = page.items[0];
        if (asset) setAssets((current) => current.map((item) => item.id === asset.id ? { ...item, modifiedAt: asset.modifiedAt, sizeBytes: asset.sizeBytes } : item));
        setInfo((current) => { const next = { ...current }; delete next[result.assetId!]; return next; });
        const next: Clip = { key: crypto.randomUUID(), assetId: result.assetId, start: 0, end: 0, crop: fullCrop, transform: defaultTransform };
        setClips([next]); setSelectedKey(next.key); setRatio('original'); setHistory([]); setRedoHistory([]);
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : '导出失败'); }
    finally {
      exporting.current = false;
      onExportStateChange(false);
      setBusy(false);
      if (mode === 'replace' && videoRef.current && selectedAsset) videoRef.current.src = sourceUrl(selectedAsset) + `&reload=${Date.now()}`;
    }
  };
  const totalDuration = timings.reduce((sum, timing) => sum + timing.duration, 0);
  const timelineGeometry = useMemo(() => {
    let left = 0;
    let timeStart = 0;
    return clips.map((clip, index) => {
      const timing = timings[index]!;
      const width = timelineClipWidth(timing.duration, pixelsPerSecond);
      const item = { clip, index, left, width, timeStart, timing };
      left += width + clipGap;
      timeStart += timing.duration;
      return item;
    });
  }, [clips, timings, pixelsPerSecond]);
  const timelineWidth = timelineGeometry.length ? timelineGeometry.at(-1)!.left + timelineGeometry.at(-1)!.width : 0;
  const rulerDuration = totalDuration || sourceDuration;
  const timelineContentWidth = Math.max(timelineViewportWidth - 28, totalDuration > 0 ? timelineWidth + 52 : Math.max(600, sourceDuration * pixelsPerSecond));
  const selectedGeometry = timelineGeometry.find((item) => item.clip.key === selected?.key);
  const timelinePlayhead = selectedGeometry
    ? selectedGeometry.left + selectedGeometry.width * clamp(localPlayhead / Math.max(.001, selectedGeometry.timing.duration), 0, 1)
    : 0;
  const timelinePixelsPerSecond = totalDuration > 0 ? timelineWidth / totalDuration : pixelsPerSecond;
  const tickStep = [.1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 3600].find((step) => step * timelinePixelsPerSecond >= 70) ?? 3600;
  const minorTickDivisions = tickStep * timelinePixelsPerSecond / 5 >= 12 ? 5 : 2;
  const minorTickStep = tickStep / minorTickDivisions;
  const timeAtTimelineX = (x: number): number => {
    if (!totalDuration || !timelineGeometry.length) return clamp(x / pixelsPerSecond, 0, rulerDuration);
    const segment = timelineGeometry.find((item) => x <= item.left + item.width + clipGap / 2) ?? timelineGeometry.at(-1)!;
    return segment.timeStart + clamp((x - segment.left) / segment.width, 0, 1) * segment.timing.duration;
  };
  const firstVisibleTick = Math.max(0, Math.floor(timeAtTimelineX(Math.max(0, timelineScrollLeft - 80)) / minorTickStep));
  const lastVisibleTick = Math.min(Math.floor(rulerDuration / minorTickStep), Math.ceil(timeAtTimelineX(timelineScrollLeft + timelineViewportWidth + 80) / minorTickStep));
  const timelineTicks = Array.from({ length: Math.max(0, lastVisibleTick - firstVisibleTick + 1) }, (_, index) => {
    const tickIndex = firstVisibleTick + index;
    const outputTime = tickIndex * minorTickStep;
    const segment = timelineGeometry.find((item) => outputTime < item.timeStart + item.timing.duration) ?? timelineGeometry.at(-1);
    return { time: outputTime, major: tickIndex % minorTickDivisions === 0, left: totalDuration > 0 && segment ? segment.left + segment.width * clamp((outputTime - segment.timeStart) / Math.max(.001, segment.timing.duration), 0, 1) : outputTime / Math.max(1, rulerDuration) * timelineContentWidth };
  });
  const endLabel = preciseTime(totalDuration);
  useLayoutEffect(() => {
    const scale = timelineViewportRef.current?.querySelector('.video-editor-time-scale');
    const endTick = scale?.querySelector('.video-editor-time-tick.is-end');
    const endLeft = endTick?.getBoundingClientRect().left ?? Infinity;
    const labels = Array.from(scale?.querySelectorAll<HTMLElement>('.video-editor-time-label') ?? [], (label) => ({
      label,
      overlapsEnd: label.getBoundingClientRect().right + 4 > endLeft,
    }));
    for (const { label, overlapsEnd } of labels) {
      label.style.visibility = overlapsEnd ? 'hidden' : '';
    }
  }, [endLabel, firstVisibleTick, lastVisibleTick, minorTickDivisions, rulerDuration, tickStep, timelineContentWidth, timelineGeometry]);
  const fitTimeline = () => {
    if (!totalDuration || timelineViewportWidth <= 0) return;
    setPixelsPerSecond(clamp((timelineViewportWidth - clipGap * Math.max(0, clips.length - 1) - 28) / totalDuration, 12, 320));
  };
  const canCopyOriginal = !clips[0]?.artwork?.length && clips.length === 1 && clips[0]!.start === 0 && selectedInfo
    && clips[0]!.end >= selectedInfo.duration - .05 && clips[0]!.crop.x === 0 && clips[0]!.crop.y === 0
    && clips[0]!.crop.width === 1 && clips[0]!.crop.height === 1 && clips[0]!.transform.scale === 1 && clips[0]!.transform.x === 0 && clips[0]!.transform.y === 0 && Math.abs(projectAspect - sourceRatio) < .001 && selectedAsset?.format.toUpperCase() === 'MP4' && mode === 'new' && encoding === 'h264';
  const restoreSource = async () => {
    if (!backupToken || !clips[0]) return;
    setBusy(true);
    try {
      await window.desktopApi.restoreVideoEdit({ assetId: clips[0].assetId, backupToken });
      setBackupToken(null);
      setInfo((current) => { const next = { ...current }; delete next[clips[0]!.assetId]; return next; });
      setClips([{ ...clips[0]!, key: crypto.randomUUID(), start: 0, end: 0, crop: fullCrop, transform: defaultTransform }]);
      setMessage('已恢复原视频');
    } catch (error) { setMessage(error instanceof Error ? error.message : '恢复原视频失败'); }
    finally { setBusy(false); }
  };

  const layers = selected?.artwork ?? [];
  const selectArtwork = (layer: ArtworkLayer) => {
    setSelectedArtworkId(layer.id);
    setArtworkTool(layer.kind);
  };
  const editArtwork = (layer: ArtworkLayer) => editSelected((clip) => ({
    ...clip, artwork: clip.artwork?.map((item) => item.id === layer.id ? layer : item)
  }));
  const artworkActions = { layers, selectedId: selectedArtworkId, onSelect: selectArtwork, onChange: editArtwork };
  const addArtwork = (layer: ArtworkLayer) => {
    setCropMode(false);
    setTransformMode(false);
    editSelected((clip) => ({ ...clip, artwork: [...(clip.artwork ?? []), layer] }));
    selectArtwork(layer);
  };

  return <main className="video-editor-shell" aria-label="视频编辑"><div className="video-editor" inert={busy} style={{ '--video-editor-timeline-height': `${timelineHeight * 100}%` } as React.CSSProperties} onPointerUpCapture={(event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button') : null;
    if (button?.closest('.video-editor-timeline-toolbar, .video-editor-header, .video-editor-preview-controls')) button.blur();
  }}>
    <header className="video-editor-header">
      <button className="video-editor-icon" type="button" title="返回项目" aria-label="返回项目" onClick={onClose}><ArrowLeft size={17} /></button>
      <label className="film-editor-name" title="编辑工程名称">
        <input aria-label="工程名称" maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)}
          onBlur={() => { if (!title.trim()) setTitle(lastSave.current.title); }}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
        <Pencil size={13} aria-hidden="true" />
      </label>
      {saveState === '保存失败' ? <button type="button" className="secondary-action compact" onClick={() => setSaveAttempt((value) => value + 1)}>重试保存</button>
        : <small className="video-editor-save-status" role="status">{saveState}</small>}
      <div className="video-editor-toolbar">
        <button className="video-editor-icon" type="button" title="撤销" aria-label="撤销" disabled={!history.length} onClick={undo}><Undo2 size={15} /></button>
        <button className="video-editor-icon" type="button" title="重做" aria-label="重做" disabled={!redoHistory.length} onClick={redo}><Redo2 size={15} /></button>
        {backupToken && <button className="quiet-button compact" type="button" disabled={busy} onClick={() => void restoreSource()}>撤销替换</button>}
      </div>
      <div className="video-editor-export-actions" ref={exportActionsRef} role="group" aria-label="导出视频">
        <button className="primary-action compact video-editor-export-main" type="button" disabled={busy || !clips.length} onClick={() => void exportVideo()}>导出</button>
        <button className="primary-action compact video-editor-export-menu-trigger" type="button" aria-label="导出选项" aria-expanded={exportMenuOpen} title="导出选项" onClick={() => setExportMenuOpen((open) => !open)}><ChevronDown size={15} /></button>
        {exportMenuOpen && <div className="video-editor-export-menu" role="menu" aria-label="导出选项">
          <button type="button" role="menuitemradio" aria-checked={mode === 'new'} onClick={() => { setMode('new'); setExportMenuOpen(false); }}><Check size={14} aria-hidden="true" className={mode === 'new' ? '' : 'is-hidden'} />新增视频</button>
          <button type="button" role="menuitemradio" aria-checked={mode === 'replace'} disabled={!canReplace} title={!canReplace ? '仅单一 MP4、MOV 或 M4V 来源可替换' : '符合条件时直接复制码流，原文件会备份'} onClick={() => { setEncoding('h264'); setMode('replace'); setExportMenuOpen(false); }}><Check size={14} aria-hidden="true" className={mode === 'replace' ? '' : 'is-hidden'} />替换原视频</button>
          <div className="video-editor-export-menu-divider" />
          {showEncoding && <><button type="button" role="menuitemradio" aria-checked={encoding === 'h264'} onClick={() => { setEncoding('h264'); setExportMenuOpen(false); }}><Check size={14} aria-hidden="true" className={encoding === 'h264' ? '' : 'is-hidden'} />兼容模式 · MP4</button>
          <button type="button" role="menuitemradio" aria-checked={encoding === 'ffv1'} onClick={() => { setEncoding('ffv1'); setMode('new'); setExportMenuOpen(false); }}><Check size={14} aria-hidden="true" className={encoding === 'ffv1' ? '' : 'is-hidden'} />无损导出 · MKV</button></>}
          <span>{mode === 'replace' ? '替换会重新编码，原文件自动备份' : !showEncoding ? '按原尺寸无损导出' : encoding === 'ffv1' ? '可直接提取时保留原编码；其余画面使用无损编码' : canCopyOriginal ? '原编码直拷' : 'H.264 有损压缩'}</span>
        </div>}
      </div>
    </header>
    {clipDock && createPortal(<aside className="video-editor-dock" aria-label="剪辑" inert={busy}>
      <nav className="video-editor-panel-tabs" aria-label="剪辑工具">
        {([{ id: 'adjust', label: '调整' }, { id: 'transition', label: '转场' }, { id: 'audio', label: '音乐' }] as const)
          .map(({ id, label }) => <button key={id} type="button" aria-pressed={editingSection === id} onClick={() => setEditingSection(id)}>{label}</button>)}
      </nav>
      <div className="video-editor-panel-content">
      {editingSection === 'adjust' && <div className="video-effects-controls" role="group" aria-label="画面调整">
        {selected && <>
          {!selectedIsImage && <>
            <div className="video-editor-speed-control">
              <label>片段倍速 <input key={`${selected.key}:${selectedSpeed}`} type="number" aria-label="片段倍速" step="any"
                min={videoSpeedMinimum} max={videoSpeedMaximum} defaultValue={selectedSpeed}
                onBlur={(event) => {
                  const rate = event.target.valueAsNumber;
                  if (Number.isFinite(rate) && rate >= videoSpeedMinimum && rate <= videoSpeedMaximum) editSpeed(rate);
                  else event.target.value = String(selectedSpeed);
                }}
                onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />×</label>
              <input type="range" aria-label="拖动调整倍速" min="-3" max="3" step=".01" value={Math.log2(selectedSpeed)}
                onChange={(event) => editSpeed(Number((2 ** Number(event.target.value)).toFixed(3)))} />
            </div>
            {clips[selectedIndex - 1] && clips[selectedIndex - 1]!.kind !== 'image'
              && Math.abs((clips[selectedIndex - 1]!.speed ?? 1) - selectedSpeed) > .0001 && <label>速度切换
                <select aria-label="速度切换" value={selected.speedChange ?? 'instant'}
                  onChange={(event) => editSelected((clip) => ({ ...clip, speedChange: event.target.value as Clip['speedChange'] }))}>
                  <option value="auto">自动</option><option value="smooth">平滑</option><option value="instant">瞬间</option>
                </select>
              </label>}
          </>}
          <label>滤镜 <select aria-label="滤镜" value={look} onChange={(event) => editSelected((clip) => ({ ...clip, look: event.target.value as Clip['look'] }))}>
            <option value="original">原色</option><option value="soft">清淡</option><option value="vivid">鲜艳</option><option value="mono">黑白</option><option value="warm">暖调</option>
            {(filmAvailable && !selectedIsImage || look === 'portra400') && <option value="portra400" disabled={!filmAvailable}>Portra 400 · Endura</option>}
          </select></label>
          {([{ key: 'brightness', label: '亮度', min: -.35, max: .35 }, { key: 'contrast', label: '对比度', min: .5, max: 1.5 }, { key: 'saturation', label: '饱和度', min: 0, max: 2 }] as const).map((field) =>
            <label key={field.key}>{field.label}<input aria-label={field.label} type="range" min={field.min} max={field.max} step=".01" value={color[field.key]}
              onChange={(event) => editSelected((clip) => ({ ...clip, color: { ...color, [field.key]: Number(event.target.value) } }))} /></label>)}
          <button type="button" className="quiet-button compact" onClick={() => editSelected(({ color: _color, ...clip }) => clip)}>重置色彩</button>
          <button type="button" className="secondary-action compact" onClick={() => void attachResource('lut')}>{selected.lut ? selected.lut.name : '载入 LUT'}</button>
          {selected.lut && <button type="button" className="quiet-button compact" onClick={() => editSelected(({ lut: _lut, ...clip }) => clip)}>移除 LUT</button>}
        </>}
        {selected?.role && <p>镜头作用 · {selected.role}</p>}
        {selected?.lut && <p>自定义 LUT 在输出视频中生效。</p>}
      </div>}
      {editingSection === 'transition' && <div className="video-effects-controls" role="group" aria-label="转场">
        {selected ? <>
          <label>下一镜转场 <select aria-label="下一镜转场" value={selected.transition ?? 'cut'} disabled={!clips[selectedIndex + 1]}
            onChange={(event) => editSelected((clip) => ({ ...clip, transition: event.target.value as Clip['transition'] }))}>
            <option value="cut">直切</option><option value="fade-black">经黑场淡入淡出</option><option value="fade-white">经白场淡入淡出</option>
          </select></label>
        </> : <p>先选中时间轴上的片段。</p>}
      </div>}
      {editingSection === 'audio' && <div className="video-effects-controls" role="group" aria-label="音乐">
        <button type="button" className="secondary-action compact" onClick={() => void attachResource('music')}>{music ? music.name : '添加配乐'}</button>
        {music && <>
          <label>配乐音量<input aria-label="配乐音量" type="range" min="0" max="1" step=".01" value={music.volume} onChange={(event) => setMusic({ ...music, volume: Number(event.target.value) })} /></label>
          <label>原声音量<input aria-label="原声音量" type="range" min="0" max="1" step=".01" value={music.originalVolume} onChange={(event) => setMusic({ ...music, originalVolume: Number(event.target.value) })} /></label>
          <button type="button" className="quiet-button compact" onClick={() => setMusic(undefined)}>移除配乐</button>
        </>}
      </div>}
      </div>
    </aside>, clipDock)}
    {artworkDock && createPortal(<ArtworkPanel {...artworkActions} tool={artworkTool} onToolChange={setArtworkTool} busy={busy}
      {...(!selected ? { unavailable: '先选中时间轴上的片段' } : {})}
      onAdd={addArtwork} onRemove={(id) => {
        editSelected((clip) => ({ ...clip, artwork: clip.artwork?.filter((layer) => layer.id !== id) }));
        setSelectedArtworkId(null);
      }} />, artworkDock)}
    <section className={`video-editor-preview${cropMode || transformMode ? ' is-crop-mode' : ''}`}><div className="video-editor-preview-stage" ref={previewStageRef}><div className="video-editor-frame" ref={frameRef} style={{ width: previewWidth, height: previewHeight, aspectRatio: previewRatio }}>
      {selectedAsset && <div className={`video-editor-content${transformMode && !cropMode ? ' is-transforming' : ''}`} style={{ left: `${cropBox.left * 100}%`, top: `${cropBox.top * 100}%`, width: `${cropBox.width * 100}%`, height: `${cropBox.height * 100}%` }} onPointerDown={(event) => { if (transformMode && !cropMode && !(event.target instanceof Element && event.target.closest('button'))) dragTransform(event, 'move'); }}>
        {selectedIsImage ? <img className="video-editor-still" src={selectedAsset.previewUrl ?? `photoasset://preview/${selectedAsset.id}`} alt={selectedAsset.fileName} style={{ ...previewVideoStyle, filter: previewFilter }} draggable={false} /> : <video ref={videoRef} key={selectedAsset.id} data-asset-id={selectedAsset.id} crossOrigin="anonymous" src={sourceUrl(selectedAsset)} style={{ visibility: selectedInfo ? 'visible' : 'hidden', ...previewVideoStyle, filter: previewFilter }} playsInline preload="auto" onTimeUpdate={(event) => { if (event.currentTarget.dataset.assetId !== selected?.assetId || activeTrimClip.current === selected?.key) return; const value = event.currentTarget.currentTime; setPlayhead(value); if (selected?.end && value >= selected.end - .02) { const next = clips[clips.findIndex((clip) => clip.key === selected.key) + 1]; if (next && !event.currentTarget.paused) { pendingSeekRef.current = { clipKey: next.key, time: next.start }; setSelectedKey(next.key); if (next.kind === 'image') { setPlayhead(next.start); setPlaying(true); } else window.requestAnimationFrame(() => { if (videoRef.current) { videoRef.current.currentTime = next.start; void videoRef.current.play().catch(() => setPlaying(false)); } }); } else { event.currentTarget.pause(); setPlaying(false); } } }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />}
        {look === 'portra400' && filmLut && !selectedIsImage && selectedInfo && <VideoFilmPreview
          key={selectedAsset.id} videoRef={videoRef} lut={filmLut} style={{ ...previewVideoStyle, filter: previewFilter }}
          onError={setMessage} />}
      </div>}
      {fadeOpacity > 0 && <div className="video-editor-preview-fade" style={{ backgroundColor: fadeColor, opacity: fadeOpacity }} aria-hidden="true" />}
      {!cropMode && <ArtworkCanvas {...artworkActions} onDeselect={() => setSelectedArtworkId(null)} width={previewWidth} height={previewHeight}
        interactive={Boolean(artworkDock && !busy && !playing && !transformMode)} />}
      {selectedAsset && transformMode && !cropMode && <><div className="video-editor-transform-box" aria-label="视频画面变换" style={{ left: `${cropBox.left * 100}%`, top: `${cropBox.top * 100}%`, width: `${cropBox.width * 100}%`, height: `${cropBox.height * 100}%` }} /><button type="button" className="video-editor-transform-scale" aria-label="调整视频缩放" title={`缩放 ${Math.round(transform.scale * 100)}%`} style={{ left: `${clamp(cropBox.left + cropBox.width, .04, 1) * 100}%`, top: `${clamp(cropBox.top + cropBox.height, .04, 1) * 100}%` }} onPointerDown={(event) => dragTransform(event, 'scale')} /></>}
      {selected && cropMode && <div className="video-editor-crop-shade" style={{ left: `${selected.crop.x * 100}%`, top: `${selected.crop.y * 100}%`, width: `${selected.crop.width * 100}%`, height: `${selected.crop.height * 100}%` }} onPointerDown={(event) => dragCrop(event, 'move')}>
        <span className="video-editor-crop-grid" />
        {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => <button key={corner} type="button" className={`video-editor-crop-handle is-${corner}`} aria-label={`调整裁剪${({ nw: '左上', ne: '右上', sw: '左下', se: '右下' })[corner]}角`} onPointerDown={(event) => dragCrop(event, corner)} />)}
      </div>}
    </div></div><div className="video-editor-preview-controls">
      <button className="video-editor-icon" type="button" aria-label={playing ? '暂停' : '播放'} title={playing ? '暂停' : '播放'} onClick={() => { const video = videoRef.current; if (selectedIsImage) { if (selected && playhead >= selected.end - .05) seek(selected.start); setPlaying((value) => !value); return; } if (!video) return; if (video.paused) { if (selected && video.currentTime >= selected.end - .05) seek(selected.start); void video.play(); } else video.pause(); }}>{playing ? <Pause size={17} /> : <Play size={17} />}</button>
      <div className="video-editor-volume-control">
        <button className="video-editor-icon" type="button" aria-label="音量" title="音量" aria-expanded={volumeOpen} onClick={() => setVolumeOpen((open) => !open)}><Volume2 size={16} /></button>
        <button className="video-editor-icon" type="button" aria-label={muted || volume === 0 ? '恢复声音' : '静音'} title={muted || volume === 0 ? '恢复声音' : '静音'} aria-pressed={muted || volume === 0} onClick={() => {
          if (muted || volume === 0) { if (volume === 0) setVolume(.8); setMuted(false); }
          else setMuted(true);
        }}>{muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
        {volumeOpen && <div className="video-editor-volume-popover" role="group" aria-label="音量控制"><input aria-label="音量大小" type="range" min="0" max="100" value={Math.round(volume * 100)} style={{ '--volume-level': `${volume * 100}%` } as React.CSSProperties} onChange={(event) => { const next = Number(event.target.value) / 100; setVolume(next); setMuted(next === 0); }} /><span>{Math.round(volume * 100)}%</span></div>}
      </div>
      <span className="video-editor-playback-time">{preciseTime(playhead)} / {preciseTime(sourceDuration)}</span>
      <span className="video-editor-status" role="status">{message}</span>
      <span className="video-editor-control-spacer" />
      <select aria-label="画面比例" title="画面比例" value={ratio} onChange={(event) => chooseRatio(event.target.value)}>{canvasRatios.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <select aria-label="预览缩放" title="预览缩放" value={previewScales.some((item) => item.value === previewZoom) ? previewZoom : 'custom'} onChange={(event) => setPreviewZoom(event.target.value)}>{previewScales.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}{!previewScales.some((item) => item.value === previewZoom) && <option value="custom">{Math.round(Number(previewZoom) * 100)}%</option>}</select>
    </div></section>
    <div className="video-editor-resize-handle" role="separator" aria-label="调整时间轴高度" aria-orientation="horizontal" aria-valuenow={Math.round(timelineHeight * 100)} aria-valuemin={20} aria-valuemax={62} tabIndex={0} onPointerDown={(event) => {
      event.preventDefault();
      const editor = event.currentTarget.closest<HTMLElement>('.video-editor');
      if (!editor) return;
      timelineResizeOrigin.current = { y: event.clientY, height: timelineHeight, boundsHeight: editor.clientHeight };
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={(event) => {
      const origin = timelineResizeOrigin.current;
      if (!origin) return;
      const next = clamp(origin.height - (event.clientY - origin.y) / origin.boundsHeight, .2, .62);
      setTimelineHeight(next);
    }} onPointerUp={() => { timelineResizeOrigin.current = null; }} onPointerCancel={() => { timelineResizeOrigin.current = null; }} onKeyDown={(event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      setTimelineHeight((height) => clamp(height + (event.key === 'ArrowUp' ? .02 : -.02), .2, .62));
    }} />
    <section className={`video-editor-timeline${dragOver ? ' is-drop-target' : ''}`} onDragOver={(event) => { if (hasAssetDrag(event.dataTransfer)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragOver(true); } }} onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragOver(false); }} onDrop={dropGalleryAssets}>
      {music && <audio ref={musicRef} loop preload="metadata" src={`photovideo://music/${music.id}`} />}
      <div className="video-editor-timeline-toolbar">
        <div className="video-editor-timeline-edit-tools">
          <button className="video-editor-tool-button" type="button" title="移除播放头右侧 (Q)" aria-label="保留播放头左侧" disabled={!selected || !selectedGeometry || playhead <= selected.start + .05 || playhead >= selected.end - .05} onClick={keepLeftOfPlayhead}><ArrowLeftToLine size={15} /></button>
          <button className="video-editor-tool-button" type="button" title="分割片段 (S)" aria-label="分割片段" disabled={!selected} onClick={splitClip}><Scissors size={15} /></button>
          <button className="video-editor-tool-button" type="button" title="移除播放头左侧 (W)" aria-label="保留播放头右侧" disabled={!selected || !selectedGeometry || playhead <= selected.start + .05 || playhead >= selected.end - .05} onClick={keepRightOfPlayhead}><ArrowRightToLine size={15} /></button>
          <button className="video-editor-tool-button" type="button" title="复制选中片段" aria-label="复制片段" disabled={!selected} onClick={duplicateSelected}><Copy size={15} /></button>
          <button className={`video-editor-tool-button${cropMode ? ' is-active' : ''}`} type="button" aria-pressed={cropMode} aria-label="裁剪模式" title="裁剪模式 (C)" onClick={() => { setCropMode((value) => !value); setTransformMode(false); }}><Crop size={15} /></button>
          <button className={`video-editor-tool-button${transformMode ? ' is-active' : ''}`} type="button" aria-pressed={transformMode} aria-label="视频画面变换" title="拖动画面调整位置，拖右下角调整缩放" onClick={() => { setTransformMode((value) => !value); setCropMode(false); }}><Move size={15} /></button>
        </div>
        <div className="video-editor-timeline-view-tools">
          <button className="video-editor-icon" type="button" aria-label="适配整段时间线" title="适配整段时间线 (⇧Z)" onClick={fitTimeline}><Scan size={14} /></button>
          <button className={`video-editor-icon${snapEnabled ? ' is-active' : ''}`} type="button" aria-label="时间线吸附" title="吸附开关 (N)" aria-pressed={snapEnabled} onClick={() => setSnapEnabled((enabled) => !enabled)}><Magnet size={15} /></button>

        </div>
      </div>
      <div className="video-editor-ruler" ref={timelineViewportRef} onScroll={(event) => setTimelineScrollLeft(event.currentTarget.scrollLeft)}>
        <div className="video-editor-timeline-content" style={{ width: `${timelineContentWidth}px` }}>
        <div className="video-editor-time-scale" aria-label="时间刻度" onPointerDown={startScrub}>
          {timelineTicks.filter((tick) => !totalDuration || timelineWidth - tick.left > 1).map((tick) => (
            <span key={tick.time} className={`video-editor-time-tick${tick.major ? ' is-major' : ' is-minor'}`} style={{ left: `${tick.left}px` }} aria-hidden={!tick.major}>
              {tick.major && <span className="video-editor-time-label">{tickStep < 1 ? preciseTime(tick.time) : time(tick.time)}</span>}
            </span>
          ))}
          {totalDuration > 0 && <span className="video-editor-time-tick is-major is-end" style={{ left: `${timelineWidth}px` }}>{endLabel}</span>}
          <button type="button" className="video-editor-ruler-playhead" aria-label="拖动播放指针" title={`播放位置 ${preciseTime(playhead)}`} style={{ left: `${timelinePlayhead}px` }} onKeyDown={(event) => { if (!selected) return; const step = event.shiftKey ? 5 : .1; if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const offset = selectedGeometry?.timeStart ?? 0; const current = offset + localPlayhead; const next = clamp(current + (event.key === 'ArrowRight' ? step : -step), 0, totalDuration); const segment = timelineGeometry.find((item) => next < item.timeStart + item.timing.duration) ?? timelineGeometry.at(-1); if (segment) { const time = segment.clip.start + videoOutputToSource(segment.timing, next - segment.timeStart); pendingSeekRef.current = { clipKey: segment.clip.key, time }; setSelectedKey(segment.clip.key); seek(time); } } }} />
        </div>
        <div className="video-editor-sequence">
        {clips.map((clip, index) => {
          const timing = timings[index]!;
          const clipDuration = timing.duration;
          const asset = assets.find((item) => item.id === clip.assetId);
          const signature = `${clip.assetId}:${clip.start}:${clip.end}:${asset?.modifiedAt ?? 0}:${asset?.sizeBytes ?? 0}`;
          const frames = thumbnails[clip.key]?.frames ?? [];
          const activeVisual = trimVisual?.key === clip.key ? trimVisual : null;
          const frameOffset = activeVisual && frames.length ? (activeVisual.start - activeVisual.sourceStart) / (clip.speed ?? 1) * pixelsPerSecond : 0;
          const isSelected = selectedKeys.includes(clip.key);
          const width = timelineClipWidth(clipDuration, pixelsPerSecond);
          return <div key={clip.key} ref={(element) => { if (element) clipElements.current.set(clip.key, element); else clipElements.current.delete(clip.key); }} data-clip-key={clip.key} data-kind={clip.kind ?? 'video'} data-dragging={reorderPointer.current?.key === clip.key && reorderPointer.current.active ? 'true' : undefined} className={`video-editor-clip${isSelected ? ' is-selected' : ''}${reorderPointer.current?.key === clip.key && reorderPointer.current.active ? ' is-dragging' : ''}`} style={{ flex: `0 0 ${width}px` }} onContextMenu={(event) => { event.preventDefault(); setSelectedKey(clip.key); setContextMenu({ id: clip.key, x: Math.min(event.clientX, window.innerWidth - 220), y: Math.min(event.clientY, window.innerHeight - 360) }); }} onPointerDown={(event) => {
            if (event.target instanceof Element && event.target.closest('button, input')) return;
            if (event.target instanceof Element && event.target.closest('.video-editor-clip-tools')) return;
            selectClip(clip, event);
            if (!event.shiftKey && !event.ctrlKey && !event.metaKey) startClipReorder(event, clip);
          }} onPointerMove={moveClipReorder} onPointerUp={finishClipReorder} onPointerCancel={finishClipReorder}>
            <div className="video-editor-filmstrip" data-thumbnail-signature={thumbnails[clip.key]?.signature ?? ''} title={`${preciseTime(clip.start)} – ${preciseTime(clip.end)} · ${preciseTime(clipDuration)}`}><div className="video-editor-thumb-strip" style={{ minWidth: `calc(100% + ${Math.max(0, frameOffset)}px)`, transform: `translateX(${-Math.max(0, frameOffset)}px)`, backgroundImage: frames.length ? `url(${frames.at(-1)})` : asset?.thumbnailUrl ? `url(${asset.thumbnailUrl}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0})` : undefined }}>{frameOffset < 0 && frames.length > 0 && <span className="video-editor-thumb-leading" style={{ width: `${-frameOffset}px`, backgroundImage: `url(${frames[0]})` }} />}{frames.length ? frames.map((src, frameIndex) => <img draggable={false} key={`${clip.key}-${frameIndex}`} className="video-editor-thumb" src={src} alt="" />) : asset?.thumbnailUrl && <img draggable={false} className="video-editor-thumb" src={`${asset.thumbnailUrl}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0}`} alt="" />}</div><span className="video-editor-clip-name" title={asset?.fileName}>{asset?.fileName ?? '视频'}</span><span className="video-editor-clip-duration">{preciseTime(clipDuration)}</span>{clip.kind !== 'image' && <button type="button" className="video-editor-edge is-start" aria-label="拖动片段左边界" title="拖动入点" onPointerDown={(event) => dragEdge(event, clip, 'start')} />}<button type="button" className="video-editor-edge is-end" aria-label="拖动片段右边界" title={clip.kind === 'image' ? '拖动调整静态图片时长' : '拖动出点'} onPointerDown={(event) => dragEdge(event, clip, 'end')} /></div>
          </div>;
        })}
        <div className="video-editor-selection-gutter" aria-label="向上拖动框选片段" onPointerDown={startMarquee} onPointerMove={moveMarquee} onPointerUp={() => setMarquee(null)} onPointerCancel={() => setMarquee(null)} />
        {marquee && <div className="video-editor-selection-marquee" style={{ left: Math.min(marquee.startX, marquee.currentX), width: Math.abs(marquee.currentX - marquee.startX), top: marquee.top, height: marquee.bottom - marquee.top }} />}
        </div>
        <div className="video-editor-playhead-line" style={{ left: `${timelinePlayhead}px` }} />
        </div>
      </div>
    </section>
    {contextMenu && (() => {
      const clip = clips.find((item) => item.key === contextMenu.id);
      if (!clip) return null;
      const index = clips.findIndex((item) => item.key === clip.key);
      const canTrimAtPlayhead = selected?.key === clip.key && playhead > clip.start + .05 && playhead < clip.end - .05;
      const runClipAction = (action: () => void) => { action(); setContextMenu(null); };
      return <div ref={contextMenuRef} className="video-editor-context-menu" role="menu" aria-label="片段操作" style={{ left: contextMenu.x, top: contextMenu.y }} onKeyDown={navigateContextMenu} onContextMenu={(event) => event.preventDefault()}>
        <button type="button" role="menuitem" disabled={!canTrimAtPlayhead} onClick={() => runClipAction(splitClip)}><Scissors size={14} />在播放头处分割<span>S</span></button>
        <button type="button" role="menuitem" disabled={!canTrimAtPlayhead} onClick={() => runClipAction(keepLeftOfPlayhead)}><ArrowLeftToLine size={14} />保留播放头左侧<span>Q</span></button>
        <button type="button" role="menuitem" disabled={!canTrimAtPlayhead} onClick={() => runClipAction(keepRightOfPlayhead)}><ArrowRightToLine size={14} />保留播放头右侧<span>W</span></button>
        <div className="video-editor-context-divider" />
        <button type="button" role="menuitem" onClick={() => duplicateClip(clip)}><Copy size={14} />复制片段</button>
        <button type="button" role="menuitem" disabled={index === 0} onClick={() => moveClip(clip.key, -1)}><ArrowLeft size={14} />向左移动一位</button>
        <button type="button" role="menuitem" disabled={index === clips.length - 1} onClick={() => moveClip(clip.key, 1)}><ArrowRight size={14} />向右移动一位</button>
        <button type="button" role="menuitem" disabled={index === 0} onClick={() => moveClip(clip.key, -index)}><ArrowUpToLine size={14} />移到最前</button>
        <button type="button" role="menuitem" disabled={index === clips.length - 1} onClick={() => moveClip(clip.key, clips.length - index - 1)}><ArrowDownToLine size={14} />移到最后</button>
        <div className="video-editor-context-divider" />
        <button type="button" role="menuitem" disabled={clip.crop.x === 0 && clip.crop.y === 0 && clip.crop.width === 1 && clip.crop.height === 1} onClick={() => resetClipCrop(clip)}><Crop size={14} />重置裁切</button>
        <button type="button" role="menuitem" disabled={(clip.transform ?? defaultTransform).scale === 1 && (clip.transform ?? defaultTransform).x === 0 && (clip.transform ?? defaultTransform).y === 0} onClick={() => resetClipTransform(clip)}><Move size={14} />重置缩放与位置</button>
        <button type="button" role="menuitem" className="is-destructive" onClick={() => removeClip(clip.key)}><Trash2 size={14} />删除片段<span>Delete</span></button>
      </div>;
    })()}
  </div>{busy && <div className="video-editor-export-status" role="status"><LoaderCircle aria-hidden="true" size={15} className="loading-spinner" /><span>正在导出视频…</span></div>}</main>;
}
