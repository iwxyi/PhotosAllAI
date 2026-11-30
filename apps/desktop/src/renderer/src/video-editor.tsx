import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowLeftToLine, ArrowRightToLine, ChevronDown, Copy, Crop, Film, Magnet, Minus, Pause, Play, Plus, Redo2, Scan, Scissors, Trash2, Undo2, ZoomIn } from 'lucide-react';
import type { CatalogAssetCursor, VideoEditInput } from '@photoallisai/contracts';
import { videoEditInputSchema } from '@photoallisai/contracts';
import { activeAssetDragIds, setActiveAssetDragIds } from './asset-drag-session';

type VideoAsset = { id: string; fileName: string; format: string; modifiedAt?: number; sizeBytes?: number; thumbnailUrl?: string };
type CropArea = VideoEditInput['segments'][number]['crop'];
type Clip = { key: string; assetId: string; start: number; end: number; crop: CropArea };
type EditSnapshot = { clips: Clip[]; ratio: string };
type MediaInfo = { duration: number; width: number; height: number };
const fullCrop: CropArea = { x: 0, y: 0, width: 1, height: 1 };
const canvasRatios = [{ label: '跟随首段', value: 'original' }, { label: '16:9', value: '16:9' }, { label: '9:16', value: '9:16' }, { label: '1:1', value: '1:1' }, { label: '4:3', value: '4:3' }] as const;
const previewScales = [{ label: '适合窗口', value: 'fit' }, { label: '50%', value: '0.5' }, { label: '75%', value: '0.75' }, { label: '100%', value: '1' }, { label: '150%', value: '1.5' }, { label: '200%', value: '2' }] as const;
const time = (value: number): string => `${Math.floor(value / 60).toString().padStart(2, '0')}:${Math.floor(value % 60).toString().padStart(2, '0')}`;
const preciseTime = (value: number): string => `${time(value)}.${Math.floor(value % 1 * 10)}`;
const clamp = (value: number, minimum: number, maximum: number): number => Math.min(maximum, Math.max(minimum, value));
const clipGap = 3;
const sourceUrl = (asset: VideoAsset): string => `photovideo://asset/${asset.id}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0}`;
const draftKey = (id: string): string => `photoallisai.video-edit.draft.${id}`;

function readDraft(id: string): { clips: Clip[]; ratio: string } | null {
  try {
    const stored = JSON.parse(localStorage.getItem(draftKey(id)) ?? 'null') as { clips?: Clip[]; ratio?: string } | null;
    const parsed = videoEditInputSchema.safeParse({ mode: 'new', segments: stored?.clips });
    if (!parsed.success || !stored?.clips?.every((clip) => typeof clip.key === 'string' && clip.key.length > 0)) return null;
    return { clips: stored.clips, ratio: canvasRatios.some((item) => item.value === stored.ratio) ? stored.ratio! : 'original' };
  } catch { return null; }
}

function cropToAspect(info: MediaInfo, desiredAspect: number): CropArea {
  const sourceAspect = info.width / info.height;
  const width = Math.min(1, desiredAspect / sourceAspect);
  const height = Math.min(1, sourceAspect / desiredAspect);
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

function timelineClipWidth(clip: Clip, pixelsPerSecond: number): number {
  return Math.max(28, (clip.end - clip.start) * pixelsPerSecond);
}

function nearestSnap(value: number, candidates: number[], threshold: number): number {
  const closest = candidates.reduce<{ value: number; distance: number } | null>((best, candidate) => {
    const distance = Math.abs(candidate - value);
    return distance <= threshold && (!best || distance < best.distance) ? { value: candidate, distance } : best;
  }, null);
  return closest?.value ?? value;
}

export function VideoEditor({ initialAsset, onClose }: { initialAsset: VideoAsset | null; onClose: () => void }): React.JSX.Element {
  const [assets, setAssets] = useState<VideoAsset[]>(() => initialAsset ? [initialAsset] : []);
  const [showMediaBin, setShowMediaBin] = useState(false);
  const [mediaQuery, setMediaQuery] = useState('');
  const [mediaAssets, setMediaAssets] = useState<VideoAsset[]>([]);
  const [mediaCursor, setMediaCursor] = useState<CatalogAssetCursor | null>(null);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const mediaRequest = useRef(0);
  const [dragOver, setDragOver] = useState(false);
  const [thumbnails, setThumbnails] = useState<Record<string, { signature: string; frames: string[] }>>({});
  const [trimVisual, setTrimVisual] = useState<{ key: string; start: number; end: number; sourceStart: number; sourceEnd: number } | null>(null);
  const [thumbnailRefresh, setThumbnailRefresh] = useState(0);
  const [clips, setClips] = useState<Clip[]>(() => initialAsset ? readDraft(initialAsset.id)?.clips ?? [{ key: crypto.randomUUID(), assetId: initialAsset.id, start: 0, end: 0, crop: fullCrop }] : []);
  const [selectedKey, setSelectedKey] = useState<string | null>(() => clips[0]?.key ?? null);
  const [info, setInfo] = useState<Record<string, MediaInfo>>({});
  const [ratio, setRatio] = useState(() => initialAsset ? readDraft(initialAsset.id)?.ratio ?? 'original' : 'original');
  const [previewZoom, setPreviewZoom] = useState('fit');
  const [pixelsPerSecond, setPixelsPerSecond] = useState(72);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [cropMode, setCropMode] = useState(false);
  const [mode, setMode] = useState<'new' | 'replace'>('new');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [clipMenu, setClipMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [history, setHistory] = useState<EditSnapshot[]>([]);
  const [redoHistory, setRedoHistory] = useState<EditSnapshot[]>([]);
  const [backupToken, setBackupToken] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const exportActionsRef = useRef<HTMLDivElement>(null);
  const clipElements = useRef(new Map<string, HTMLDivElement>());
  const previousClipRects = useRef(new Map<string, DOMRect>());
  const reorderPointer = useRef<{ key: string; pointerId: number; startX: number; startY: number; active: boolean; before: Clip[] } | null>(null);
  const activeTrimClip = useRef<string | null>(null);
  const previewSelectionRef = useRef<string | null>(null);
  const pendingSeekRef = useRef<{ clipKey: string; time: number } | null>(null);
  const previewStageRef = useRef<HTMLDivElement>(null);
  const timelineViewportRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [previewBounds, setPreviewBounds] = useState({ width: 0, height: 0 });
  const [timelineViewportWidth, setTimelineViewportWidth] = useState(0);
  const [timelineScrollLeft, setTimelineScrollLeft] = useState(0);
  const selected = clips.find((clip) => clip.key === selectedKey) ?? clips[0];
  const selectedAsset = assets.find((asset) => asset.id === selected?.assetId) ?? initialAsset;
  const selectedInfo = info[selected?.assetId ?? initialAsset?.id ?? ''];
  const selectedAssetId = selected?.assetId;
  const selectedClipKey = selected?.key;
  const selectedStart = selected?.start;
  const previewSelection = selectedAssetId && selectedClipKey ? `${selectedAssetId}:${selectedClipKey}` : null;
  const sourceDuration = selectedInfo?.duration ?? selected?.end ?? 0;
  const sourceRatio = selectedInfo ? selectedInfo.width / selectedInfo.height : 16 / 9;
  const projectSourceInfo = initialAsset ? info[initialAsset.id] : undefined;
  const projectAspect = ratio === 'original'
    ? (projectSourceInfo ? projectSourceInfo.width / projectSourceInfo.height : sourceRatio)
    : Number(ratio.split(':')[0]) / Number(ratio.split(':')[1]);
  const crop = selected?.crop ?? fullCrop;
  const previewRatio = cropMode ? sourceRatio : sourceRatio * crop.width / crop.height;
  const basePreviewWidth = Math.min(previewBounds.width, previewBounds.height * previewRatio);
  const previewScale = previewZoom === 'fit' ? 1 : Number(previewZoom);
  const previewWidth = basePreviewWidth * previewScale;
  const previewHeight = previewWidth / previewRatio;
  const clipIds = [...new Set(clips.map((clip) => clip.assetId))].join(',');
  const canReplace = clips.length > 0 && clips.every((clip) => clip.assetId === clips[0]!.assetId)
    && ['MP4', 'MOV', 'M4V'].includes((assets.find((asset) => asset.id === clips[0]!.assetId)?.format ?? '').toUpperCase());

  useEffect(() => {
    if (!initialAsset || clips.some((clip) => clip.end <= 0)) return;
    try { localStorage.setItem(draftKey(initialAsset.id), JSON.stringify({ clips, ratio })); } catch { /* Keep the current editor state. */ }
  }, [initialAsset, clips, ratio]);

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

  const loadMedia = useCallback(async (next: CatalogAssetCursor | null = null) => {
    const request = ++mediaRequest.current;
    setLoadingMedia(true);
    try {
      const page = await window.desktopApi.listCatalogAssetPage({ mediaType: 'video', query: mediaQuery, limit: 100, ...(next ? { cursor: next } : {}) });
      if (request !== mediaRequest.current) return;
      const found = page.items.map((asset): VideoAsset => ({ id: asset.id, fileName: asset.fileName, format: asset.format, modifiedAt: asset.modifiedAt, sizeBytes: asset.sizeBytes, thumbnailUrl: asset.thumbnailUrl }));
      setMediaAssets((current) => next ? [...current, ...found] : found);
      setAssets((current) => [...new Map([...current, ...found].map((asset) => [asset.id, asset])).values()]);
      setMediaCursor(page.nextCursor);
    } catch { setMessage('无法读取图库视频'); }
    finally { if (request === mediaRequest.current) setLoadingMedia(false); }
  }, [mediaQuery]);
  useEffect(() => { if (showMediaBin) void loadMedia(); }, [showMediaBin, loadMedia]);
  useEffect(() => {
    if (!exportMenuOpen) return;
    const closeOutside = (event: PointerEvent) => { if (event.target instanceof Node && !exportActionsRef.current?.contains(event.target)) setExportMenuOpen(false); };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setExportMenuOpen(false); };
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeEscape);
    return () => { window.removeEventListener('pointerdown', closeOutside); window.removeEventListener('keydown', closeEscape); };
  }, [exportMenuOpen]);
  useEffect(() => {
    if (!clipMenu) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.video-editor-clip-menu')) setClipMenu(null);
    };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setClipMenu(null); };
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeEscape);
    return () => { window.removeEventListener('pointerdown', closeOutside); window.removeEventListener('keydown', closeEscape); };
  }, [clipMenu]);

  useEffect(() => {
    const stage = previewStageRef.current;
    if (!stage) return;
    const resize = () => setPreviewBounds({ width: stage.clientWidth, height: stage.clientHeight });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    return () => observer.disconnect();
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
    const ids = clipIds.split(',').filter(Boolean);
    if (!ids.length) return;
    let canceled = false;
    void window.desktopApi.listCatalogAssetPage({ assetIds: ids, limit: Math.min(500, ids.length) }).then((page) => {
      if (canceled) return;
      const found = page.items.map((asset): VideoAsset => ({ id: asset.id, fileName: asset.fileName, format: asset.format, modifiedAt: asset.modifiedAt, sizeBytes: asset.sizeBytes, thumbnailUrl: asset.thumbnailUrl }));
      setAssets((current) => [...new Map([...current, ...found].map((asset) => [asset.id, asset])).values()]);
    }).catch(() => { if (!canceled) setMessage('无法读取视频资料'); });
    return () => { canceled = true; };
  }, [clipIds]);

  useEffect(() => {
    for (const assetId of clipIds.split(',').filter(Boolean)) {
      if (info[assetId]) continue;
      const asset = assets.find((item) => item.id === assetId);
      if (!asset) continue;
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
      return clip.end === 0 && source ? { ...clip, end: source.duration, crop: cropToAspect(source, projectAspect) } : clip;
    }));
  }, [clips, info, projectAspect, projectSourceInfo, ratio]);

  useEffect(() => {
    let canceled = false;
    const probes: HTMLVideoElement[] = [];
    const controller = new AbortController();
    for (const clip of clips) {
      const asset = assets.find((item) => item.id === clip.assetId);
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
        const frameCount = Math.min(24, Math.max(2, Math.ceil(timelineClipWidth(clip, pixelsPerSecond) / canvas.width)));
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
  }, [previewSelection, selectedStart, selectedClipKey]);

  const seek = (value: number) => { if (videoRef.current) videoRef.current.currentTime = value; setPlayhead(value); };
  const chooseRatio = (value: string) => {
    setRatio(value);
    setCropMode(false);
    const aspect = value === 'original'
      ? (projectSourceInfo ? projectSourceInfo.width / projectSourceInfo.height : projectAspect)
      : Number(value.split(':')[0]) / Number(value.split(':')[1]);
    updateClips((current) => current.map((clip) => info[clip.assetId] ? { ...clip, crop: cropToAspect(info[clip.assetId]!, aspect) } : clip));
  };
  const appendAssets = async (ids: string[]) => {
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return;
    try {
      const page = await window.desktopApi.listCatalogAssetPage({ assetIds: uniqueIds, limit: 500 });
      const assetsById = new Map(page.items.map((asset) => [asset.id, asset]));
      const incoming = uniqueIds.map((id) => assetsById.get(id)).filter((asset): asset is NonNullable<typeof asset> => Boolean(asset) && ['MOV', 'MP4', 'M4V', 'WEBM'].includes(asset!.format.toUpperCase()));
      const nextAssets = incoming.map((asset) => ({ id: asset.id, fileName: asset.fileName, format: asset.format, modifiedAt: asset.modifiedAt, sizeBytes: asset.sizeBytes, thumbnailUrl: asset.thumbnailUrl }));
      setAssets((current) => [...new Map([...current, ...nextAssets].map((asset) => [asset.id, asset])).values()]);
      const added = nextAssets.map((asset): Clip => ({ key: crypto.randomUUID(), assetId: asset.id, start: 0, end: 0, crop: fullCrop }));
      if (!added.length) { setMessage('拖入的项目中没有可用视频'); return; }
      updateClips((current) => [...current, ...added]);
      setSelectedKey(added.at(-1)!.key);
    } catch { setMessage('无法添加图库视频'); }
  };
  const dropGalleryAssets = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes('application/x-photoallisai-assets') && !activeAssetDragIds()) return;
    event.preventDefault();
    setDragOver(false);
    const raw = event.dataTransfer.getData('application/x-photoallisai-assets');
    try {
      const ids: unknown = raw ? JSON.parse(raw) : activeAssetDragIds();
      if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) void appendAssets(ids);
    } catch { setMessage('无法读取拖入的图库视频'); }
    setActiveAssetDragIds(null);
  };
  const splitClip = () => {
    if (!selected || !selectedGeometry || playhead <= selected.start + .05 || playhead >= selected.end - .05) return;
    const boundary = snapSourceTime(playhead, selected);
    if (boundary <= selected.start + .05 || boundary >= selected.end - .05) return;
    const next = { ...selected, key: crypto.randomUUID(), start: boundary };
    updateClips((current) => current.flatMap((clip) => clip.key === selected.key ? [{ ...clip, end: boundary }, next] : [clip]));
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
    const duplicate = { ...selected, key: crypto.randomUUID() };
    updateClips((current) => [...current.slice(0, selectedGeometry.index + 1), duplicate, ...current.slice(selectedGeometry.index + 1)]);
    setSelectedKey(duplicate.key);
  };
  const removeClip = (key: string) => {
    const index = clips.findIndex((clip) => clip.key === key);
    if (index < 0) return;
    updateClips((current) => current.filter((clip) => clip.key !== key));
    if (selectedKey === key) setSelectedKey(clips[index + 1]?.key ?? clips[index - 1]?.key ?? null);
    setClipMenu(null);
  };
  const moveClip = (key: string, direction: -1 | 1) => {
    const index = clips.findIndex((clip) => clip.key === key);
    const destination = index + direction;
    if (index < 0 || destination < 0 || destination >= clips.length) return;
    updateClips((current) => {
      const next = [...current];
      [next[index], next[destination]] = [next[destination]!, next[index]!];
      return next;
    });
    setClipMenu(null);
  };
  const resetClipCrop = (clip: Clip) => {
    const source = info[clip.assetId];
    if (!source) return;
    updateClips((current) => current.map((item) => item.key === clip.key ? { ...item, crop: cropToAspect(source, projectAspect) } : item));
    setClipMenu(null);
  };
  const dragCrop = (event: React.PointerEvent<HTMLElement>, kind: 'move' | 'resize') => {
    if (!selected || !selectedInfo || !frameRef.current) return;
    event.preventDefault(); event.stopPropagation();
    const target = event.currentTarget;
    const bounds = frameRef.current.getBoundingClientRect();
    const origin = { x: event.clientX, y: event.clientY, crop: selected.crop };
    setHistory((past) => [...past.slice(-29), { clips, ratio }]);
    setRedoHistory([]);
    const originalRatio = selectedInfo.width / selectedInfo.height;
    const desiredRatio = projectAspect;
    target.setPointerCapture(event.pointerId);
    target.onpointermove = (move) => {
      const dx = (move.clientX - origin.x) / bounds.width;
      const dy = (move.clientY - origin.y) / bounds.height;
      let crop: CropArea;
      if (kind === 'move') crop = { ...origin.crop, x: clamp(origin.crop.x + dx, 0, 1 - origin.crop.width), y: clamp(origin.crop.y + dy, 0, 1 - origin.crop.height) };
      else {
        const width = clamp(origin.crop.width + dx, .08, Math.min(1 - origin.crop.x, (1 - origin.crop.y) * desiredRatio / originalRatio));
        crop = { ...origin.crop, width, height: width * originalRatio / desiredRatio };
      }
      setClips((current) => current.map((clip) => clip.key === selected.key ? { ...clip, crop } : clip));
    };
    target.onpointerup = () => { target.onpointermove = null; target.onpointerup = null; };
  };
  const dragEdge = (event: React.PointerEvent<HTMLButtonElement>, clip: Clip, edge: 'start' | 'end') => {
    const track = event.currentTarget.closest<HTMLElement>('.video-editor-clip');
    const duration = info[clip.assetId]?.duration;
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
    const outputPosition = currentSegment.timeStart + clamp((x - currentSegment.left) / currentSegment.width, 0, 1) * (currentSegment.clip.end - currentSegment.clip.start);
    const snapPoints = [...timelineGeometry.flatMap((item) => [item.timeStart, item.timeStart + item.clip.end - item.clip.start]), ...Array.from({ length: Math.floor(totalDuration) + 1 }, (_, index) => index)];
    const snappedPosition = snapEnabled ? nearestSnap(outputPosition, snapPoints, 8 / pixelsPerSecond) : outputPosition;
    const segment = timelineGeometry.find((item) => snappedPosition < item.timeStart + item.clip.end - item.clip.start) ?? timelineGeometry.at(-1)!;
    const localTime = clamp(snappedPosition - segment.timeStart, 0, segment.clip.end - segment.clip.start);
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
      if (event.defaultPrevented || event.repeat || event.target instanceof Element && (event.target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]') || event.key === ' ' && event.target.closest('button, [role="button"]'))) return;
      let shortcuts: Record<string, string> = {};
      try { shortcuts = JSON.parse(localStorage.getItem('photoallisai.shortcuts.v1') ?? '{}') as Record<string, string>; } catch { /* Use defaults. */ }
      const defaults: Record<string, string> = { videoPlayPause: 'Space', videoSplit: 'S', videoKeepLeft: 'Q', videoKeepRight: 'W', videoDeleteClip: 'Delete', videoUndo: 'Mod+Z', videoRedo: 'Mod+Shift+Z', videoCrop: 'C', videoFrameBack: 'ArrowLeft', videoFrameForward: 'ArrowRight', videoZoomIn: 'Shift++', videoZoomOut: '-', videoFitTimeline: 'Shift+Z', videoToggleSnap: 'N' };
      const key = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
      const parts = [event.metaKey || event.ctrlKey ? 'Mod' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', key].filter(Boolean);
      const pressed = parts.join('+');
      const matches = (action: string) => (shortcuts[action] ?? defaults[action]) === pressed;
      if (matches('videoUndo')) { event.preventDefault(); undo(); }
      else if (matches('videoRedo')) { event.preventDefault(); redo(); }
      else if (matches('videoPlayPause')) { event.preventDefault(); const video = videoRef.current; if (video?.paused) void video.play(); else video?.pause(); }
      else if (matches('videoSplit')) { event.preventDefault(); splitClip(); }
      else if (matches('videoKeepLeft')) { event.preventDefault(); keepLeftOfPlayhead(); }
      else if (matches('videoKeepRight')) { event.preventDefault(); keepRightOfPlayhead(); }
      else if (matches('videoToggleSnap')) { event.preventDefault(); setSnapEnabled((enabled) => !enabled); }
      else if (matches('videoZoomIn')) { event.preventDefault(); setPixelsPerSecond((value) => Math.min(320, value * 1.25)); }
      else if (matches('videoZoomOut')) { event.preventDefault(); setPixelsPerSecond((value) => Math.max(12, value / 1.25)); }
      else if (matches('videoFitTimeline')) { event.preventDefault(); fitTimeline(); }
      else if (matches('videoDeleteClip') && selected) { event.preventDefault(); removeClip(selected.key); }
      else if (matches('videoCrop')) { event.preventDefault(); setCropMode((current) => !current); }
      else if (matches('videoFrameBack') || matches('videoFrameForward')) {
        event.preventDefault();
        if (selected) seek(clamp(playhead + (matches('videoFrameForward') ? 1 : -1) / 30, selected.start, selected.end));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
  const exportVideo = async () => {
    if (busy) return;
    const parsed = videoEditInputSchema.safeParse({ mode, segments: clips.map(({ assetId, start, end, crop }) => ({ assetId, start, end, crop })) });
    if (!parsed.success) { setMessage('请检查每段视频的起止时间和裁剪区域'); return; }
    setBusy(true); setMessage('正在导出视频…');
    videoRef.current?.pause();
    if (mode === 'replace') { videoRef.current?.removeAttribute('src'); videoRef.current?.load(); }
    try {
      const result = await window.desktopApi.exportVideoEdit(parsed.data);
      setMessage(result ? `导出完成：${result.path}` : '已取消导出');
      if (result?.backupToken) setBackupToken(result.backupToken);
      if (result?.assetId) {
        const page = await window.desktopApi.listCatalogAssetPage({ assetIds: [result.assetId], limit: 1 });
        const asset = page.items[0];
        if (asset) setAssets((current) => current.map((item) => item.id === asset.id ? { ...item, modifiedAt: asset.modifiedAt, sizeBytes: asset.sizeBytes } : item));
        setInfo((current) => { const next = { ...current }; delete next[result.assetId!]; return next; });
        const next: Clip = { key: crypto.randomUUID(), assetId: result.assetId, start: 0, end: 0, crop: fullCrop };
        setClips([next]); setSelectedKey(next.key); setRatio('original'); setHistory([]); setRedoHistory([]);
        if (initialAsset) try { localStorage.removeItem(draftKey(initialAsset.id)); } catch { /* Keep current editor state. */ }
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : '导出失败'); }
    finally { setBusy(false); if (mode === 'replace' && videoRef.current && selectedAsset) videoRef.current.src = sourceUrl(selectedAsset) + `&reload=${Date.now()}`; }
  };
  const totalDuration = useMemo(() => clips.reduce((sum, clip) => sum + Math.max(0, clip.end - clip.start), 0), [clips]);
  const timelineGeometry = useMemo(() => {
    let left = 0;
    let timeStart = 0;
    return clips.map((clip, index) => {
      const width = timelineClipWidth(clip, pixelsPerSecond);
      const item = { clip, index, left, width, timeStart };
      left += width + clipGap;
      timeStart += Math.max(0, clip.end - clip.start);
      return item;
    });
  }, [clips, pixelsPerSecond]);
  const timelineWidth = timelineGeometry.length ? timelineGeometry.at(-1)!.left + timelineGeometry.at(-1)!.width : 0;
  const rulerDuration = totalDuration || sourceDuration;
  const timelineContentWidth = Math.max(timelineViewportWidth - 28, totalDuration > 0 ? timelineWidth + 52 : Math.max(600, sourceDuration * pixelsPerSecond));
  const selectedGeometry = timelineGeometry.find((item) => item.clip.key === selected?.key);
  const timelinePlayhead = selectedGeometry
    ? selectedGeometry.left + selectedGeometry.width * clamp((playhead - selectedGeometry.clip.start) / Math.max(.05, selectedGeometry.clip.end - selectedGeometry.clip.start), 0, 1)
    : 0;
  const tickStep = [.25, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((step) => step * (totalDuration > 0 ? timelineWidth / totalDuration : pixelsPerSecond) >= 70) ?? 600;
  const timeAtTimelineX = (x: number): number => {
    if (!totalDuration || !timelineGeometry.length) return clamp(x / pixelsPerSecond, 0, rulerDuration);
    const segment = timelineGeometry.find((item) => x <= item.left + item.width + clipGap / 2) ?? timelineGeometry.at(-1)!;
    return segment.timeStart + clamp((x - segment.left) / segment.width, 0, 1) * (segment.clip.end - segment.clip.start);
  };
  const firstVisibleTick = Math.max(0, Math.floor(timeAtTimelineX(Math.max(0, timelineScrollLeft - 80)) / tickStep));
  const lastVisibleTick = Math.min(Math.floor(rulerDuration / tickStep), Math.ceil(timeAtTimelineX(timelineScrollLeft + timelineViewportWidth + 80) / tickStep));
  const timelineTicks = Array.from({ length: Math.max(0, lastVisibleTick - firstVisibleTick + 1) }, (_, index) => {
    const outputTime = (firstVisibleTick + index) * tickStep;
    const segment = timelineGeometry.find((item) => outputTime < item.timeStart + item.clip.end - item.clip.start) ?? timelineGeometry.at(-1);
    return { time: outputTime, left: totalDuration > 0 && segment ? segment.left + segment.width * clamp((outputTime - segment.timeStart) / Math.max(.05, segment.clip.end - segment.clip.start), 0, 1) : outputTime / Math.max(1, rulerDuration) * timelineContentWidth };
  });
  const zoomTimeline = (factor: number) => setPixelsPerSecond((current) => clamp(current * factor, 12, 320));
  const fitTimeline = () => {
    if (!totalDuration || timelineViewportWidth <= 0) return;
    setPixelsPerSecond(clamp((timelineViewportWidth - clipGap * Math.max(0, clips.length - 1) - 28) / totalDuration, 12, 320));
  };
  const canCopyOriginal = clips.length === 1 && clips[0]!.start === 0 && selectedInfo
    && clips[0]!.end >= selectedInfo.duration - .05 && clips[0]!.crop.x === 0 && clips[0]!.crop.y === 0
    && clips[0]!.crop.width === 1 && clips[0]!.crop.height === 1 && selectedAsset?.format.toUpperCase() === 'MP4' && mode === 'new';
  const restoreSource = async () => {
    if (!backupToken || !clips[0]) return;
    setBusy(true);
    try {
      await window.desktopApi.restoreVideoEdit({ assetId: clips[0].assetId, backupToken });
      setBackupToken(null);
      setInfo((current) => { const next = { ...current }; delete next[clips[0]!.assetId]; return next; });
      setClips([{ ...clips[0]!, key: crypto.randomUUID(), start: 0, end: 0, crop: fullCrop }]);
      setMessage('已恢复原视频');
    } catch (error) { setMessage(error instanceof Error ? error.message : '恢复原视频失败'); }
    finally { setBusy(false); }
  };

  if (!initialAsset) return <main className="video-editor-empty"><Film size={26} /><h2>没有正在编辑的视频</h2><button className="secondary-action" type="button" onClick={onClose}>返回图库</button></main>;
  return <main className={`video-editor${showMediaBin ? ' has-media-bin' : ''}`} aria-label="视频编辑">
    <header className="video-editor-header">
      <button className="video-editor-icon" type="button" title="返回图库" aria-label="返回图库" onClick={onClose}><ArrowLeft size={17} /></button>
      <div className="video-editor-title"><span>{clips.length} 段 · {time(totalDuration)}</span></div>
      <div className="video-editor-toolbar">
        <button className="video-editor-icon" type="button" aria-label="图库视频" title="图库视频" aria-pressed={showMediaBin} onClick={() => setShowMediaBin((value) => !value)}><Film size={15} /></button>
        <button className="video-editor-icon" type="button" title="撤销" aria-label="撤销" disabled={!history.length} onClick={undo}><Undo2 size={15} /></button>
        <button className="video-editor-icon" type="button" title="重做" aria-label="重做" disabled={!redoHistory.length} onClick={redo}><Redo2 size={15} /></button>
        {backupToken && <button className="quiet-button compact" type="button" disabled={busy} onClick={() => void restoreSource()}>撤销替换</button>}
      </div>
      <div className="video-editor-export-actions" ref={exportActionsRef} role="group" aria-label="导出视频">
        <button className="primary-action compact video-editor-export-main" type="button" disabled={busy || !clips.length} onClick={() => void exportVideo()}>导出</button>
        <button className="primary-action compact video-editor-export-menu-trigger" type="button" aria-label="导出选项" aria-expanded={exportMenuOpen} title="导出选项" onClick={() => setExportMenuOpen((open) => !open)}><ChevronDown size={15} /></button>
        {exportMenuOpen && <div className="video-editor-export-menu" role="menu" aria-label="导出选项">
          <button type="button" role="menuitemradio" aria-checked={mode === 'new'} onClick={() => { setMode('new'); setExportMenuOpen(false); }}>新增视频</button>
          <button type="button" role="menuitemradio" aria-checked={mode === 'replace'} disabled={!canReplace} title={!canReplace ? '仅单一 MP4、MOV 或 M4V 来源可替换' : undefined} onClick={() => { setMode('replace'); setExportMenuOpen(false); }}>替换原视频</button>
          <span>{mode === 'replace' ? '替换时保留原文件备份' : canCopyOriginal ? '原编码直拷' : '需要重编码'}</span>
        </div>}
      </div>
    </header>
    {showMediaBin && <aside className="video-editor-media-bin" aria-label="图库视频"><div className="video-editor-media-search"><input aria-label="搜索图库视频" value={mediaQuery} onChange={(event) => setMediaQuery(event.target.value)} placeholder="搜索视频" /></div><div className="video-editor-media-list">{mediaAssets.map((asset) => <button key={asset.id} type="button" className="video-editor-media-item" draggable onDragStart={(event) => { setActiveAssetDragIds([asset.id]); event.dataTransfer.effectAllowed = 'copy'; event.dataTransfer.setData('application/x-photoallisai-assets', JSON.stringify([asset.id])); }} onDragEnd={() => setActiveAssetDragIds(null)} onDoubleClick={() => void appendAssets([asset.id])} title={`拖入时间轴或双击添加 ${asset.fileName}`}><span className="video-editor-media-image">{asset.thumbnailUrl && <img src={`${asset.thumbnailUrl}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0}`} alt="" />}</span><span>{asset.fileName}</span></button>)}{!loadingMedia && mediaAssets.length === 0 && <span className="video-editor-media-empty">没有视频</span>}</div>{mediaCursor && <button type="button" className="quiet-button compact" disabled={loadingMedia} onClick={() => void loadMedia(mediaCursor)}>更多</button>}</aside>}
    <section className="video-editor-preview"><div className="video-editor-preview-stage" ref={previewStageRef}><div className="video-editor-frame" ref={frameRef} style={{ width: previewWidth, height: previewHeight, aspectRatio: previewRatio }}>
      {selectedAsset && <video ref={videoRef} key={selectedAsset.id} data-asset-id={selectedAsset.id} src={sourceUrl(selectedAsset)} style={{ visibility: selectedInfo ? 'visible' : 'hidden', ...(cropMode ? {} : { width: `${100 / crop.width}%`, height: `${100 / crop.height}%`, left: `${-100 * crop.x / crop.width}%`, top: `${-100 * crop.y / crop.height}%` }) }} playsInline preload="auto" onTimeUpdate={(event) => { if (event.currentTarget.dataset.assetId !== selected?.assetId || activeTrimClip.current === selected?.key) return; const value = event.currentTarget.currentTime; setPlayhead(value); if (selected?.end && value >= selected.end - .02) { const next = clips[clips.findIndex((clip) => clip.key === selected.key) + 1]; if (next && !event.currentTarget.paused) { setSelectedKey(next.key); window.requestAnimationFrame(() => { if (videoRef.current) { videoRef.current.currentTime = next.start; void videoRef.current.play().catch(() => setPlaying(false)); } }); } else { event.currentTarget.pause(); setPlaying(false); } } }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />}
      {selected && cropMode && <div className="video-editor-crop-shade" style={{ left: `${selected.crop.x * 100}%`, top: `${selected.crop.y * 100}%`, width: `${selected.crop.width * 100}%`, height: `${selected.crop.height * 100}%` }} onPointerDown={(event) => dragCrop(event, 'move')}><span className="video-editor-crop-grid" /><span className="video-editor-crop-handle" onPointerDown={(event) => dragCrop(event, 'resize')} /></div>}
    </div></div><div className="video-editor-preview-controls">
      <button className="video-editor-icon" type="button" aria-label={playing ? '暂停' : '播放'} title={playing ? '暂停' : '播放'} onClick={() => { const video = videoRef.current; if (!video) return; if (video.paused) { if (selected && video.currentTime >= selected.end - .05) seek(selected.start); void video.play(); } else video.pause(); }}>{playing ? <Pause size={17} /> : <Play size={17} />}</button>
      <span className="video-editor-playback-time">{preciseTime(playhead)} / {preciseTime(sourceDuration)}</span>
      <span className="video-editor-status" role="status">{message}</span>
      <span className="video-editor-control-spacer" />
      <select aria-label="画布比例" title="画布比例" value={ratio} onChange={(event) => chooseRatio(event.target.value)}>{canvasRatios.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <button className={`video-editor-tool-button${cropMode ? ' is-active' : ''}`} type="button" aria-pressed={cropMode} aria-label="裁剪模式" title="裁剪模式" onClick={() => setCropMode((value) => !value)}><Crop size={15} /></button>
      <ZoomIn size={14} aria-hidden="true" />
      <select aria-label="预览缩放" title="预览缩放" value={previewZoom} onChange={(event) => setPreviewZoom(event.target.value)}>{previewScales.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
    </div></section>
    <section className={`video-editor-timeline${dragOver ? ' is-drop-target' : ''}`} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-photoallisai-assets') || activeAssetDragIds()) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragOver(true); } }} onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragOver(false); }} onDrop={dropGalleryAssets}>
      <div className="video-editor-timeline-toolbar">
        <div className="video-editor-timeline-edit-tools">
          <button className="video-editor-tool-button" type="button" title="移除播放头右侧 (Q)" aria-label="保留播放头左侧" disabled={!selected || !selectedGeometry || playhead <= selected.start + .05 || playhead >= selected.end - .05} onClick={keepLeftOfPlayhead}><ArrowLeftToLine size={15} /></button>
          <button className="video-editor-tool-button" type="button" title="分割片段 (S)" aria-label="分割片段" disabled={!selected} onClick={splitClip}><Scissors size={15} /></button>
          <button className="video-editor-tool-button" type="button" title="移除播放头左侧 (W)" aria-label="保留播放头右侧" disabled={!selected || !selectedGeometry || playhead <= selected.start + .05 || playhead >= selected.end - .05} onClick={keepRightOfPlayhead}><ArrowRightToLine size={15} /></button>
          <button className="video-editor-tool-button" type="button" title="复制选中片段" aria-label="复制片段" disabled={!selected} onClick={duplicateSelected}><Copy size={15} /></button>
          <button className={`video-editor-tool-button${cropMode ? ' is-active' : ''}`} type="button" aria-pressed={cropMode} aria-label="裁剪模式" title="裁剪模式 (C)" onClick={() => setCropMode((value) => !value)}><Crop size={15} /></button>
        </div>
        <div className="video-editor-timeline-view-tools">
          <button className="video-editor-icon" type="button" aria-label="时间线缩小" title="时间线缩小 (-)" onClick={() => zoomTimeline(1 / 1.25)}><Minus size={15} /></button>
          <button className="video-editor-icon" type="button" aria-label="适配整段时间线" title="适配整段时间线 (⇧Z)" onClick={fitTimeline}><Scan size={14} /></button>
          <button className="video-editor-icon" type="button" aria-label="时间线放大" title="时间线放大 (+)" onClick={() => zoomTimeline(1.25)}><Plus size={15} /></button>
          <button className={`video-editor-icon${snapEnabled ? ' is-active' : ''}`} type="button" aria-label="时间线吸附" title="吸附开关 (N)" aria-pressed={snapEnabled} onClick={() => setSnapEnabled((enabled) => !enabled)}><Magnet size={15} /></button>
        </div>
      </div>
      <div className="video-editor-ruler" ref={timelineViewportRef} onScroll={(event) => setTimelineScrollLeft(event.currentTarget.scrollLeft)}>
        <div className="video-editor-timeline-content" style={{ width: `${timelineContentWidth}px` }}>
        <div className="video-editor-time-scale" aria-label="时间刻度" onPointerDown={startScrub}>
          {timelineTicks.map((tick) => <span key={tick.time} className="video-editor-time-tick" style={{ left: `${tick.left}px` }}>{tickStep < 1 ? preciseTime(tick.time) : time(tick.time)}</span>)}
          <button type="button" className="video-editor-ruler-playhead" aria-label="拖动播放指针" title={`播放位置 ${preciseTime(playhead)}`} style={{ left: `${timelinePlayhead}px` }} onKeyDown={(event) => { if (!selected) return; const step = event.shiftKey ? 5 : .1; if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const offset = selectedGeometry?.timeStart ?? 0; const current = offset + playhead - selected.start; const next = clamp(current + (event.key === 'ArrowRight' ? step : -step), 0, totalDuration); const segment = timelineGeometry.find((item) => next < item.timeStart + item.clip.end - item.clip.start) ?? timelineGeometry.at(-1); if (segment) { const time = segment.clip.start + next - segment.timeStart; pendingSeekRef.current = { clipKey: segment.clip.key, time }; setSelectedKey(segment.clip.key); seek(time); } } }} />
        </div>
        <div className="video-editor-sequence">
        {clips.map((clip) => {
          const clipDuration = Math.max(.05, clip.end - clip.start);
          const asset = assets.find((item) => item.id === clip.assetId);
          const signature = `${clip.assetId}:${clip.start}:${clip.end}:${asset?.modifiedAt ?? 0}:${asset?.sizeBytes ?? 0}`;
          const frames = thumbnails[clip.key]?.frames ?? [];
          const activeVisual = trimVisual?.key === clip.key ? trimVisual : null;
          const frameOffset = activeVisual && frames.length ? (activeVisual.start - activeVisual.sourceStart) * pixelsPerSecond : 0;
          const isSelected = selected?.key === clip.key;
          const width = timelineClipWidth(clip, pixelsPerSecond);
          return <div key={clip.key} ref={(element) => { if (element) clipElements.current.set(clip.key, element); else clipElements.current.delete(clip.key); }} data-clip-key={clip.key} data-dragging={reorderPointer.current?.key === clip.key && reorderPointer.current.active ? 'true' : undefined} className={`video-editor-clip${isSelected ? ' is-selected' : ''}${reorderPointer.current?.key === clip.key && reorderPointer.current.active ? ' is-dragging' : ''}`} style={{ flex: `0 0 ${width}px` }} onContextMenu={(event) => { event.preventDefault(); setSelectedKey(clip.key); setClipMenu({ key: clip.key, x: Math.min(event.clientX, window.innerWidth - 180), y: Math.min(event.clientY, window.innerHeight - 220) }); }} onPointerDown={(event) => {
            if (event.target instanceof Element && event.target.closest('button, input')) return;
            if (event.target instanceof Element && event.target.closest('.video-editor-clip-tools')) return;
            setSelectedKey(clip.key);
            startClipReorder(event, clip);
          }} onPointerMove={moveClipReorder} onPointerUp={finishClipReorder} onPointerCancel={finishClipReorder}>
            <div className="video-editor-filmstrip" title={`${preciseTime(clip.start)} – ${preciseTime(clip.end)} · ${preciseTime(clipDuration)}`}><div className="video-editor-thumb-strip" style={{ minWidth: `calc(100% + ${Math.max(0, frameOffset)}px)`, transform: `translateX(${-Math.max(0, frameOffset)}px)`, backgroundImage: frames.length ? `url(${frames.at(-1)})` : asset?.thumbnailUrl ? `url(${asset.thumbnailUrl}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0})` : undefined }}>{frameOffset < 0 && frames.length > 0 && <span className="video-editor-thumb-leading" style={{ width: `${-frameOffset}px`, backgroundImage: `url(${frames[0]})` }} />}{frames.length ? frames.map((src, frameIndex) => <img draggable={false} key={`${clip.key}-${frameIndex}`} className="video-editor-thumb" src={src} alt="" />) : asset?.thumbnailUrl && <img draggable={false} className="video-editor-thumb" src={`${asset.thumbnailUrl}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0}`} alt="" />}</div><span className="video-editor-clip-name" title={asset?.fileName}>{asset?.fileName ?? '视频'}</span><span className="video-editor-clip-duration">{preciseTime(clipDuration)}</span><button type="button" className="video-editor-edge is-start" aria-label="拖动片段左边界" title="拖动入点" onPointerDown={(event) => dragEdge(event, clip, 'start')} /><button type="button" className="video-editor-edge is-end" aria-label="拖动片段右边界" title="拖动出点" onPointerDown={(event) => dragEdge(event, clip, 'end')} /></div>
          </div>;
        })}
        </div>
        <div className="video-editor-playhead-line" style={{ left: `${timelinePlayhead}px` }} />
        </div>
      </div>
    </section>
    {clipMenu && (() => {
      const clip = clips.find((item) => item.key === clipMenu.key);
      if (!clip) return null;
      const index = clips.findIndex((item) => item.key === clip.key);
      const canSplit = selected?.key === clip.key && playhead > clip.start + .05 && playhead < clip.end - .05;
      return <div className="video-editor-clip-menu" role="menu" aria-label="片段操作" style={{ left: clipMenu.x, top: clipMenu.y }}>
        <button type="button" role="menuitem" disabled={!canSplit} onClick={() => { splitClip(); setClipMenu(null); }}><Scissors size={14} />在播放头处分割<span>S</span></button>
        <button type="button" role="menuitem" onClick={() => { duplicateSelected(); setClipMenu(null); }}><Copy size={14} />复制片段</button>
        <button type="button" role="menuitem" disabled={!info[clip.assetId]} onClick={() => resetClipCrop(clip)}><Crop size={14} />重置裁剪</button>
        <button type="button" role="menuitem" disabled={index === 0} onClick={() => moveClip(clip.key, -1)}><ArrowLeft size={14} />向左移动</button>
        <button type="button" role="menuitem" disabled={index === clips.length - 1} onClick={() => moveClip(clip.key, 1)}><ArrowRightToLine size={14} />向右移动</button>
        <button type="button" role="menuitem" onClick={() => removeClip(clip.key)}><Trash2 size={14} />删除片段<span>Delete</span></button>
      </div>;
    })()}
  </main>;
}
