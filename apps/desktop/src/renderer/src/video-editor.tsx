import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Crop, Film, Pause, Play, Scissors, Trash2, Undo2 } from 'lucide-react';
import type { CatalogAssetCursor, VideoEditInput } from '@photoallisai/contracts';
import { videoEditInputSchema } from '@photoallisai/contracts';
import { activeAssetDragIds, setActiveAssetDragIds } from './asset-drag-session';

type VideoAsset = { id: string; fileName: string; format: string; modifiedAt?: number; sizeBytes?: number; thumbnailUrl?: string };
type CropArea = VideoEditInput['segments'][number]['crop'];
type Clip = { key: string; assetId: string; start: number; end: number; crop: CropArea };
type MediaInfo = { duration: number; width: number; height: number };
const fullCrop: CropArea = { x: 0, y: 0, width: 1, height: 1 };
const ratios = [{ label: '原始比例', value: 'original' }, { label: '16:9', value: '16:9' }, { label: '9:16', value: '9:16' }, { label: '1:1', value: '1:1' }, { label: '4:3', value: '4:3' }] as const;
const time = (value: number): string => `${Math.floor(value / 60).toString().padStart(2, '0')}:${Math.floor(value % 60).toString().padStart(2, '0')}`;
const preciseTime = (value: number): string => `${time(value)}.${Math.floor(value % 1 * 10)}`;
const clamp = (value: number, minimum: number, maximum: number): number => Math.min(maximum, Math.max(minimum, value));
const clipWidth = (clip: Clip): number => Math.max(180, (clip.end - clip.start) * 72);
const clipGap = 3;
const sourceUrl = (asset: VideoAsset): string => `photovideo://asset/${asset.id}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0}`;
const draftKey = (id: string): string => `photoallisai.video-edit.draft.${id}`;

function readDraft(id: string): { clips: Clip[]; ratio: string } | null {
  try {
    const stored = JSON.parse(localStorage.getItem(draftKey(id)) ?? 'null') as { clips?: Clip[]; ratio?: string } | null;
    const parsed = videoEditInputSchema.safeParse({ mode: 'new', segments: stored?.clips });
    if (!parsed.success || !stored?.clips?.every((clip) => typeof clip.key === 'string' && clip.key.length > 0)) return null;
    return { clips: stored.clips, ratio: ratios.some((item) => item.value === stored.ratio) ? stored.ratio! : 'original' };
  } catch { return null; }
}

function fittedCrop(info: MediaInfo, ratio: string): CropArea {
  if (ratio === 'original') return fullCrop;
  const [width, height] = ratio.split(':').map(Number);
  const target = width! / height!;
  const source = info.width / info.height;
  const w = Math.min(1, target / source);
  const h = Math.min(1, source / target);
  return { x: (1 - w) / 2, y: (1 - h) / 2, width: w, height: h };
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
  const [clips, setClips] = useState<Clip[]>(() => initialAsset ? readDraft(initialAsset.id)?.clips ?? [{ key: crypto.randomUUID(), assetId: initialAsset.id, start: 0, end: 0, crop: fullCrop }] : []);
  const [selectedKey, setSelectedKey] = useState<string | null>(() => clips[0]?.key ?? null);
  const [info, setInfo] = useState<Record<string, MediaInfo>>({});
  const [ratio, setRatio] = useState(() => initialAsset ? readDraft(initialAsset.id)?.ratio ?? 'original' : 'original');
  const [cropMode, setCropMode] = useState(false);
  const [mode, setMode] = useState<'new' | 'replace'>('new');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [history, setHistory] = useState<Clip[][]>([]);
  const [backupToken, setBackupToken] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewSelectionRef = useRef<string | null>(null);
  const pendingSeekRef = useRef<{ clipKey: string; time: number } | null>(null);
  const previewStageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [previewBounds, setPreviewBounds] = useState({ width: 0, height: 0 });
  const selected = clips.find((clip) => clip.key === selectedKey) ?? clips[0];
  const selectedAsset = assets.find((asset) => asset.id === selected?.assetId) ?? initialAsset;
  const selectedInfo = info[selected?.assetId ?? initialAsset?.id ?? ''];
  const selectedAssetId = selected?.assetId;
  const selectedClipKey = selected?.key;
  const selectedStart = selected?.start;
  const previewSelection = selectedAssetId && selectedClipKey ? `${selectedAssetId}:${selectedClipKey}` : null;
  const sourceDuration = selectedInfo?.duration ?? selected?.end ?? 0;
  const sourceRatio = selectedInfo ? selectedInfo.width / selectedInfo.height : 16 / 9;
  const crop = selected?.crop ?? fullCrop;
  const previewRatio = cropMode ? sourceRatio : sourceRatio * crop.width / crop.height;
  const previewWidth = Math.min(previewBounds.width, previewBounds.height * previewRatio);
  const previewHeight = previewWidth / previewRatio;
  const clipIds = [...new Set(clips.map((clip) => clip.assetId))].join(',');
  const canReplace = clips.length > 0 && clips.every((clip) => clip.assetId === clips[0]!.assetId)
    && ['MP4', 'MOV', 'M4V'].includes((assets.find((asset) => asset.id === clips[0]!.assetId)?.format ?? '').toUpperCase());

  useEffect(() => {
    if (!initialAsset || clips.some((clip) => clip.end <= 0)) return;
    try { localStorage.setItem(draftKey(initialAsset.id), JSON.stringify({ clips, ratio })); } catch { /* Keep the current editor state. */ }
  }, [initialAsset, clips, ratio]);

  const updateClips = (change: (current: Clip[]) => Clip[]) => {
    setHistory((past) => [...past.slice(-29), clips]);
    setClips(change);
    setMessage('');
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
    const stage = previewStageRef.current;
    if (!stage) return;
    const resize = () => setPreviewBounds({ width: stage.clientWidth, height: stage.clientHeight });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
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
          setClips((current) => current.map((clip) => clip.assetId === assetId && clip.end === 0 ? { ...clip, end: value.duration, crop: fittedCrop(value, ratio) } : clip));
        }
        probe.removeAttribute('src'); probe.load();
      };
      probe.onerror = () => { setMessage(`无法读取 ${asset.fileName}`); probe.removeAttribute('src'); probe.load(); };
    }
  }, [clipIds, assets, info, ratio]);

  useEffect(() => {
    let canceled = false;
    const probes: HTMLVideoElement[] = [];
    const controller = new AbortController();
    for (const clip of clips) {
      const asset = assets.find((item) => item.id === clip.assetId);
      const signature = `${clip.assetId}:${clip.start}:${clip.end}:${asset?.modifiedAt ?? 0}:${asset?.sizeBytes ?? 0}`;
      if (!asset || clip.end <= clip.start || thumbnails[clip.key]?.signature === signature) continue;
      const probe = document.createElement('video');
      probes.push(probe);
      probe.muted = true;
      probe.preload = 'auto';
      probe.src = sourceUrl(asset);
      const capture = async () => {
        if (!probe.duration || canceled) return;
        const frames: string[] = [];
        const canvas = document.createElement('canvas');
        canvas.width = 112;
        canvas.height = 63;
        const context = canvas.getContext('2d');
        if (!context) return;
        const frameCount = Math.min(12, Math.max(4, Math.ceil(clipWidth(clip) / 75)));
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
        if (!canceled && frames.length) setThumbnails((current) => ({ ...current, [clip.key]: { signature, frames } }));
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
  }, [clips, assets, thumbnails]);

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
    updateClips((current) => current.map((clip) => info[clip.assetId] ? { ...clip, crop: fittedCrop(info[clip.assetId]!, value) } : clip));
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
    if (!selected || playhead <= selected.start + .05 || playhead >= selected.end - .05) return;
    const next = { ...selected, key: crypto.randomUUID(), start: playhead };
    updateClips((current) => current.flatMap((clip) => clip.key === selected.key ? [{ ...clip, end: playhead }, next] : [clip]));
    setSelectedKey(next.key);
  };
  const dragCrop = (event: React.PointerEvent<HTMLElement>, kind: 'move' | 'resize') => {
    if (!selected || !selectedInfo || !frameRef.current) return;
    event.preventDefault(); event.stopPropagation();
    const target = event.currentTarget;
    const bounds = frameRef.current.getBoundingClientRect();
    const origin = { x: event.clientX, y: event.clientY, crop: selected.crop };
    setHistory((past) => [...past.slice(-29), clips]);
    const originalRatio = selectedInfo.width / selectedInfo.height;
    const desiredRatio = ratio === 'original' ? originalRatio : Number(ratio.split(':')[0]) / Number(ratio.split(':')[1]);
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
    const track = event.currentTarget.closest('.video-editor-clip');
    const duration = info[clip.assetId]?.duration;
    if (!track || !duration) return;
    event.preventDefault(); event.stopPropagation();
    videoRef.current?.pause();
    pendingSeekRef.current = { clipKey: clip.key, time: edge === 'start' ? clip.start : clip.end };
    setSelectedKey(clip.key);
    const target = event.currentTarget;
    const originX = event.clientX;
    const originValue = edge === 'start' ? clip.start : clip.end;
    const bounds = track.getBoundingClientRect();
    const pixelsPerSecond = Math.max(72, bounds.width / Math.max(.05, clip.end - clip.start));
    const before = clips;
    setHistory((past) => [...past.slice(-29), before]);
    target.setPointerCapture(event.pointerId);
    target.onpointermove = (move) => {
      const delta = (move.clientX - originX) / pixelsPerSecond;
      const boundary = edge === 'start'
        ? clamp(originValue + delta, 0, clip.end - .05)
        : clamp(originValue + delta, clip.start + .05, duration);
      setClips((current) => current.map((item) => item.key === clip.key ? {
        ...item,
        [edge]: boundary
      } : item));
      seek(boundary);
    };
    target.onpointerup = () => { target.onpointermove = null; target.onpointerup = null; target.releasePointerCapture(event.pointerId); };
  };
  const seekTimeline = (clientX: number, scale: HTMLElement) => {
    if (!timelineGeometry.length) return;
    const x = clamp(clientX - scale.getBoundingClientRect().left, 0, timelineWidth);
    const segment = timelineGeometry.find((item) => x <= item.left + item.width + clipGap / 2) ?? timelineGeometry.at(-1)!;
    const time = segment.clip.start + clamp((x - segment.left) / segment.width, 0, 1) * (segment.clip.end - segment.clip.start);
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
        setClips([next]); setSelectedKey(next.key); setRatio('original'); setHistory([]);
        if (initialAsset) try { localStorage.removeItem(draftKey(initialAsset.id)); } catch { /* Keep current editor state. */ }
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : '导出失败'); }
    finally { setBusy(false); if (mode === 'replace' && videoRef.current && selectedAsset) videoRef.current.src = sourceUrl(selectedAsset) + `&reload=${Date.now()}`; }
  };
  const totalDuration = useMemo(() => clips.reduce((sum, clip) => sum + Math.max(0, clip.end - clip.start), 0), [clips]);
  const timelineGeometry = useMemo(() => {
    let left = 0;
    let timeStart = 0;
    return clips.map((clip) => {
      const width = clipWidth(clip);
      const item = { clip, left, width, timeStart };
      left += width + clipGap;
      timeStart += Math.max(0, clip.end - clip.start);
      return item;
    });
  }, [clips]);
  const timelineWidth = timelineGeometry.length ? timelineGeometry.at(-1)!.left + timelineGeometry.at(-1)!.width : 0;
  const selectedGeometry = timelineGeometry.find((item) => item.clip.key === selected?.key);
  const timelinePlayhead = selectedGeometry
    ? selectedGeometry.left + selectedGeometry.width * clamp((playhead - selectedGeometry.clip.start) / Math.max(.05, selectedGeometry.clip.end - selectedGeometry.clip.start), 0, 1)
    : 0;
  const tickStep = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((step) => step * timelineWidth / Math.max(1, totalDuration) >= 70) ?? 600;
  const timelineTicks = Array.from({ length: Math.min(2000, Math.floor(totalDuration / tickStep) + 1) }, (_, index) => {
    const outputTime = index * tickStep;
    const segment = timelineGeometry.find((item) => outputTime < item.timeStart + item.clip.end - item.clip.start) ?? timelineGeometry.at(-1);
    return { time: outputTime, left: segment ? segment.left + segment.width * clamp((outputTime - segment.timeStart) / Math.max(.05, segment.clip.end - segment.clip.start), 0, 1) : 0 };
  });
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
    <header className="video-editor-header"><button className="video-editor-icon" type="button" title="返回图库" aria-label="返回图库" onClick={onClose}><ArrowLeft size={17} /></button><div className="video-editor-title"><span>{clips.length} 段 · {time(totalDuration)}</span></div><button className="video-editor-icon" type="button" title="撤销" aria-label="撤销" disabled={!history.length} onClick={() => { const previous = history.at(-1); if (previous) { setClips(previous); setHistory(history.slice(0, -1)); } }}><Undo2 size={17} /></button><button className="primary-action compact" type="button" disabled={busy || !clips.length} onClick={() => void exportVideo()}>导出</button></header>
    {showMediaBin && <aside className="video-editor-media-bin" aria-label="图库视频"><div className="video-editor-media-search"><input aria-label="搜索图库视频" value={mediaQuery} onChange={(event) => setMediaQuery(event.target.value)} placeholder="搜索视频" /></div><div className="video-editor-media-list">{mediaAssets.map((asset) => <button key={asset.id} type="button" className="video-editor-media-item" draggable onDragStart={(event) => { setActiveAssetDragIds([asset.id]); event.dataTransfer.effectAllowed = 'copy'; event.dataTransfer.setData('application/x-photoallisai-assets', JSON.stringify([asset.id])); }} onDragEnd={() => setActiveAssetDragIds(null)} onDoubleClick={() => void appendAssets([asset.id])} title={`拖入时间轴或双击添加 ${asset.fileName}`}><span className="video-editor-media-image">{asset.thumbnailUrl && <img src={`${asset.thumbnailUrl}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0}`} alt="" />}</span><span>{asset.fileName}</span></button>)}{!loadingMedia && mediaAssets.length === 0 && <span className="video-editor-media-empty">没有视频</span>}</div>{mediaCursor && <button type="button" className="quiet-button compact" disabled={loadingMedia} onClick={() => void loadMedia(mediaCursor)}>更多</button>}</aside>}
    <section className="video-editor-preview"><div className="video-editor-preview-stage" ref={previewStageRef}><div className="video-editor-frame" ref={frameRef} style={{ width: previewWidth, height: previewHeight, aspectRatio: previewRatio }}>
      {selectedAsset && <video ref={videoRef} key={selectedAsset.id} src={sourceUrl(selectedAsset)} style={cropMode ? undefined : { width: `${100 / crop.width}%`, height: `${100 / crop.height}%`, left: `${-100 * crop.x / crop.width}%`, top: `${-100 * crop.y / crop.height}%` }} playsInline preload="auto" onTimeUpdate={(event) => { const value = event.currentTarget.currentTime; setPlayhead(value); if (selected?.end && value >= selected.end - .02) { const next = clips[clips.findIndex((clip) => clip.key === selected.key) + 1]; if (next && !event.currentTarget.paused) { setSelectedKey(next.key); window.requestAnimationFrame(() => { if (videoRef.current) { videoRef.current.currentTime = next.start; void videoRef.current.play().catch(() => setPlaying(false)); } }); } else { event.currentTarget.pause(); setPlaying(false); } } }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />}
      {selected && cropMode && <div className="video-editor-crop-shade" style={{ left: `${selected.crop.x * 100}%`, top: `${selected.crop.y * 100}%`, width: `${selected.crop.width * 100}%`, height: `${selected.crop.height * 100}%` }} onPointerDown={(event) => dragCrop(event, 'move')}><span className="video-editor-crop-grid" /><span className="video-editor-crop-handle" onPointerDown={(event) => dragCrop(event, 'resize')} /></div>}
    </div></div><div className="video-editor-preview-controls"><button className="video-editor-icon" type="button" aria-label={playing ? '暂停' : '播放'} title={playing ? '暂停' : '播放'} onClick={() => { const video = videoRef.current; if (!video) return; if (video.paused) { if (selected && video.currentTime >= selected.end - .05) seek(selected.start); void video.play(); } else video.pause(); }}>{playing ? <Pause size={17} /> : <Play size={17} />}</button><span>{preciseTime(playhead)} / {preciseTime(sourceDuration)}</span><span className="video-editor-control-spacer" /><label className="video-editor-ratio-control">比例<select aria-label="画面比例" value={ratio} onChange={(event) => chooseRatio(event.target.value)}>{ratios.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><button className={`video-editor-tool-button${cropMode ? ' is-active' : ''}`} type="button" aria-pressed={cropMode} aria-label="裁剪模式" title="裁剪模式" onClick={() => setCropMode((value) => !value)}><Crop size={15} /></button></div></section>
    <section className={`video-editor-timeline${dragOver ? ' is-drop-target' : ''}`} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-photoallisai-assets') || activeAssetDragIds()) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragOver(true); } }} onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragOver(false); }} onDrop={dropGalleryAssets}>
      <div className="video-editor-track-toolbar"><button className={`video-editor-icon${showMediaBin ? ' is-active' : ''}`} type="button" aria-label="图库视频" title="图库视频" aria-pressed={showMediaBin} onClick={() => setShowMediaBin((value) => !value)}><Film size={16} /></button><button className="video-editor-icon" type="button" title="在播放位置分割片段" aria-label="分割片段" disabled={!selected} onClick={splitClip}><Scissors size={16} /></button></div>
      <div className="video-editor-ruler">
        <div className="video-editor-timeline-content" style={{ width: `${timelineWidth}px` }}>
        <div className="video-editor-time-scale" aria-label="时间刻度" onPointerDown={startScrub}>
          {timelineTicks.map((tick) => <span key={tick.time} className="video-editor-time-tick" style={{ left: `${tick.left}px` }}>{time(tick.time)}</span>)}
          <button type="button" className="video-editor-ruler-playhead" aria-label="拖动播放指针" title={`播放位置 ${preciseTime(playhead)}`} style={{ left: `${timelinePlayhead}px` }} onKeyDown={(event) => { if (!selected) return; const step = event.shiftKey ? 5 : .1; if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const offset = selectedGeometry?.timeStart ?? 0; const current = offset + playhead - selected.start; const next = clamp(current + (event.key === 'ArrowRight' ? step : -step), 0, totalDuration); const segment = timelineGeometry.find((item) => next < item.timeStart + item.clip.end - item.clip.start) ?? timelineGeometry.at(-1); if (segment) { const time = segment.clip.start + next - segment.timeStart; pendingSeekRef.current = { clipKey: segment.clip.key, time }; setSelectedKey(segment.clip.key); seek(time); } } }} />
        </div>
        <div className="video-editor-sequence">
        {clips.map((clip, index) => {
          const clipDuration = Math.max(.05, clip.end - clip.start);
          const asset = assets.find((item) => item.id === clip.assetId);
          const signature = `${clip.assetId}:${clip.start}:${clip.end}:${asset?.modifiedAt ?? 0}:${asset?.sizeBytes ?? 0}`;
          const frames = thumbnails[clip.key]?.signature === signature ? thumbnails[clip.key]!.frames : [];
          const isSelected = selected?.key === clip.key;
          const width = clipWidth(clip);
          return <div key={clip.key} className={`video-editor-clip${isSelected ? ' is-selected' : ''}`} draggable onDragStart={(event) => { if (event.target instanceof Element && event.target.closest('button')) { event.preventDefault(); return; } event.dataTransfer.setData('application/x-video-editor-clip', clip.key); event.dataTransfer.effectAllowed = 'move'; }} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-video-editor-clip')) event.preventDefault(); }} onDrop={(event) => { event.preventDefault(); const source = clips.findIndex((item) => item.key === event.dataTransfer.getData('application/x-video-editor-clip')); if (source >= 0 && source !== index) updateClips((current) => { const copy = [...current]; const [item] = copy.splice(source, 1); copy.splice(index, 0, item!); return copy; }); }} style={{ flex: `0 0 ${width}px` }} onPointerDown={(event) => {
            if (event.target instanceof Element && event.target.closest('button, input')) return;
            if (event.target instanceof Element && event.target.closest('.video-editor-clip-tools')) return;
            setSelectedKey(clip.key);
          }}>
            <div className="video-editor-filmstrip" title={`${preciseTime(clip.start)} – ${preciseTime(clip.end)} · ${preciseTime(clipDuration)}`}>{frames.length ? frames.map((src, frameIndex) => <img key={`${clip.key}-${frameIndex}`} className="video-editor-thumb" src={src} alt="" />) : asset?.thumbnailUrl && <img className="video-editor-thumb" src={`${asset.thumbnailUrl}?v=${asset.modifiedAt ?? 0}-${asset.sizeBytes ?? 0}`} alt="" />}<span className="video-editor-clip-name" title={asset?.fileName}>{asset?.fileName ?? '视频'}</span><span className="video-editor-clip-duration">{preciseTime(clipDuration)}</span><button type="button" className="video-editor-edge is-start" aria-label="拖动片段左边界" title="拖动入点" onPointerDown={(event) => dragEdge(event, clip, 'start')} /><button type="button" className="video-editor-edge is-end" aria-label="拖动片段右边界" title="拖动出点" onPointerDown={(event) => dragEdge(event, clip, 'end')} /><button className="video-editor-clip-delete" type="button" aria-label="删除片段" title="删除片段" onPointerDown={(event) => event.stopPropagation()} onClick={() => { updateClips((current) => current.filter((item) => item.key !== clip.key)); if (selectedKey === clip.key) setSelectedKey(clips.find((item) => item.key !== clip.key)?.key ?? null); }}><Trash2 size={13} /></button></div>
          </div>;
        })}
        </div>
        <div className="video-editor-playhead-line" style={{ left: `${timelinePlayhead}px` }} />
        </div>
      </div>
    </section><footer className="video-editor-export"><div role="group" aria-label="导出方式"><label><input type="radio" name="video-export-mode" checked={mode === 'new'} onChange={() => setMode('new')} />新增视频</label><label title={!canReplace ? '仅单一 MP4、MOV 或 M4V 来源可替换' : undefined}><input type="radio" name="video-export-mode" disabled={!canReplace} checked={mode === 'replace'} onChange={() => setMode('replace')} />替换原视频</label></div><span role="status">{message}{canCopyOriginal ? ' · 原编码直拷' : ' · 需要重编码'}</span>{backupToken && <button className="quiet-button compact" type="button" disabled={busy} onClick={() => void restoreSource()}>撤销替换</button>}</footer>
  </main>;
}
