import { useEffect, useRef, useState, type RefObject } from 'react';
import { Bookmark, ChevronDown, Play, Trash2 } from 'lucide-react';
import { videoHighlightWindow, type VideoAdvice, type VideoHighlight, type VideoHighlightEdit, type VideoVisualAnalysis } from '@photoallisai/contracts';

export function formatVideoHighlightTime(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${Math.floor((seconds - whole + .00001) * 10)}`;
}

const adviceLabels = { stabilization: '防抖', exposure: '曝光', reframe: '构图裁切', audio: '声音', continuity: '镜头连续性' };

export function VideoAdviceList({ advice, onLocate, onPreview }: {
  advice: VideoAdvice;
  onLocate?: (time: number) => void;
  onPreview?: (start: number, end: number) => void;
}): React.JSX.Element | null {
  if (!advice.trim && !advice.rotation && !advice.other?.length) return null;
  const { trim, rotation } = advice;
  return <div className="video-advice" aria-label="智能剪辑建议">
    <strong>智能剪辑建议</strong>
    {trim && <div>
      <span>裁切 · 保留 {formatVideoHighlightTime(trim.start)} – {formatVideoHighlightTime(trim.end)}</span>
      <p>{trim.reason}</p>
      {onPreview && <button type="button" className="quiet-button compact" onClick={() => onPreview(trim.start, trim.end)}>预览保留区间</button>}
    </div>}
    {rotation && <div>
      <span>旋转 · {rotation.clockwiseDegrees > 0 ? '顺时针' : '逆时针'} {Math.abs(rotation.clockwiseDegrees)}°</span>
      <p>{rotation.reason}</p>
      <div className="video-highlight-evidence">{rotation.evidenceTimes.map((time) => onLocate
        ? <button key={time} type="button" className="quiet-button compact" aria-label={`查看旋转依据 ${formatVideoHighlightTime(time)}`} onClick={() => onLocate(time)}>
          {formatVideoHighlightTime(time)}
        </button>
        : <span key={time}>{formatVideoHighlightTime(time)}</span>)}</div>
    </div>}
    {advice.other?.map(({ kind, time, reason }) => <div key={`${kind}-${time}-${reason}`}>
      {onLocate ? <button type="button" className="quiet-button compact" onClick={() => onLocate(time)}>{adviceLabels[kind]} · {formatVideoHighlightTime(time)}</button>
        : <span>{adviceLabels[kind]} · {formatVideoHighlightTime(time)}</span>}
      <p>{reason}</p>
    </div>)}
  </div>;
}

export function VideoHighlights({ assetId, duration, video }: {
  assetId: string;
  duration: number;
  video: RefObject<HTMLVideoElement | null>;
}): React.JSX.Element {
  const [markers, setMarkers] = useState<VideoHighlight[]>([]);
  const [analysis, setAnalysis] = useState<VideoVisualAnalysis>();
  const automatic = analysis?.moments ?? [];
  const [selectedId, setSelectedId] = useState<string>();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const previewEnd = useRef<number | null>(null);
  const selected = markers.find((marker) => marker.id === selectedId);
  const selectedWindow = selected && duration > 0 ? videoHighlightWindow(Math.min(selected.time, duration), duration) : undefined;

  useEffect(() => {
    let active = true;
    void window.desktopApi.listVideoHighlights(assetId).then((result) => {
      if (active) { setMarkers(result); setReady(true); }
    }).catch((failure: unknown) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, [assetId]);

  useEffect(() => {
    let request = 0;
    let active = true;
    const refresh = () => {
      const id = ++request;
      void window.desktopApi.listAnalysisRevisions(assetId).then((items) => {
        if (active && id === request) setAnalysis(items[0]?.result.video);
      }).catch(() => undefined);
    };
    const off = window.desktopApi.onVideoAnalysisChanged((id) => { if (id === assetId) refresh(); });
    refresh();
    return () => { active = false; off(); };
  }, [assetId]);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    const update = () => {
      if (previewEnd.current !== null && player.currentTime >= previewEnd.current) {
        previewEnd.current = null;
        player.pause();
      }
    };
    player.addEventListener('timeupdate', update);
    return () => player.removeEventListener('timeupdate', update);
  }, [video]);

  const jump = (time: number) => {
    const player = video.current;
    if (!player) return;
    previewEnd.current = null;
    player.pause();
    player.currentTime = Math.min(duration, Math.max(0, time));
  };

  const preview = (start: number, end: number) => {
    const player = video.current;
    if (!player || duration <= 0) return;
    player.currentTime = Math.min(duration, start);
    previewEnd.current = Math.min(duration, end);
    void player.play().catch(() => { previewEnd.current = null; setError('无法播放片段'); });
  };

  const edit = async (input: VideoHighlightEdit) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.desktopApi.editVideoHighlight(input);
      setMarkers(result);
      if (input.action === 'add') {
        const closest = result.reduce<VideoHighlight | undefined>((best, marker) =>
          !best || Math.abs(marker.time - input.time) < Math.abs(best.time - input.time) ? marker : best, undefined);
        setSelectedId(closest?.id);
      } else if (input.action === 'remove') setSelectedId(result[0]?.id);
      else {
        const moved = result.find((marker) => marker.id === input.id);
        if (moved) jump(moved.time);
      }
      setOpen(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setOpen(true);
    } finally { setBusy(false); }
  };

  return <div className="video-highlights">
    <button type="button" className="video-control-button video-highlight-add" aria-label="标记高光" title="在当前播放位置标记高光"
      disabled={!ready || busy || duration <= 0} onClick={() => {
        const player = video.current;
        if (player) void edit({ action: 'add', assetId, time: player.currentTime });
      }}><Bookmark size={16} /> <span>高光</span></button>
    <button type="button" className="video-control-button video-highlight-menu-toggle" aria-label="高光列表" aria-expanded={open}
      onClick={() => { if (!selected && markers.length) setSelectedId(markers[0]!.id); setOpen((value) => !value); }}
      title={`${markers.length} 个手动点 · ${automatic.length} 段 AI 高光`}><ChevronDown size={13} /></button>
    {duration > 0 && (markers.length > 0 || automatic.length > 0) && <div className="video-highlight-track" aria-hidden="true">
      {selectedWindow && <i className="video-highlight-window" style={{ left: `${selectedWindow.start / duration * 100}%`, width: `${(selectedWindow.end - selectedWindow.start) / duration * 100}%` }} />}
      {automatic.map((moment, index) => <i className="video-analysis-range" key={index}
        style={{ left: `${Math.min(100, moment.start / duration * 100)}%`, width: `${Math.max(0, Math.min(duration, moment.end) - moment.start) / duration * 100}%` }} />)}
      {markers.map((marker) => <i className="video-highlight-tick" key={marker.id} style={{ left: `${Math.min(100, marker.time / duration * 100)}%` }} />)}
    </div>}
    {open && <div className="video-highlight-popover" role="group" aria-label="视频高光点" onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); }
    }}>
      <header><strong>高光点</strong><button type="button" className="quiet-button compact" onClick={() => setOpen(false)}>关闭</button></header>
      {error && <p role="alert">{error}</p>}
      <p className="video-highlight-legend"><span><i className="manual" /> 手动高光点</span><span><i className="automatic" /> AI 高光片段</span></p>
      {!markers.length && !automatic.length && <p>播放到想保留的那一刻，点击「高光」。</p>}
      <div className="video-highlight-chips">{markers.map((marker) => (
        <button type="button" key={marker.id} className="secondary-action compact" aria-pressed={marker.id === selectedId}
          aria-label={`定位高光 ${formatVideoHighlightTime(marker.time)}`} onClick={() => { setSelectedId(marker.id); jump(marker.time); }}>
          {formatVideoHighlightTime(marker.time)}
        </button>
      ))}</div>
      {selected && selectedWindow && <>
        <p>附近片段 · {formatVideoHighlightTime(selectedWindow.start)} – {formatVideoHighlightTime(selectedWindow.end)}</p>
        <div className="video-highlight-adjust">
          <button type="button" className="secondary-action compact" aria-label="高光前移 0.1 秒" disabled={busy || selected.time <= 0}
            onClick={() => void edit({ action: 'move', assetId, id: selected.id, time: Math.max(0, selected.time - .1) })}>−0.1 秒</button>
          <button type="button" className="secondary-action compact" aria-label="高光后移 0.1 秒" disabled={busy || selected.time >= duration}
            onClick={() => void edit({ action: 'move', assetId, id: selected.id, time: Math.min(duration, selected.time + .1) })}>+0.1 秒</button>
          <button type="button" className="secondary-action compact" disabled={busy} onClick={() => {
            const player = video.current;
            if (player) void edit({ action: 'move', assetId, id: selected.id, time: player.currentTime });
          }}>移到播放头</button>
        </div>
        <div className="video-highlight-adjust">
          <button type="button" className="secondary-action compact" onClick={() => preview(selectedWindow.start, selectedWindow.end)}><Play size={13} /> 预览片段</button>
          <button type="button" className="quiet-button compact" aria-label="移除高光" disabled={busy}
            onClick={() => void edit({ action: 'remove', assetId, id: selected.id })}><Trash2 size={14} /></button>
        </div>
      </>}
      {automatic.length > 0 && <div className="video-auto-highlights" aria-label="AI 高光">
        <strong>AI 高光</strong>
        {automatic.map((moment, index) => <button type="button" key={index} className="video-auto-highlight"
          aria-label={`预览 AI 高光 ${moment.description}`} onClick={() => preview(moment.start, moment.end)}>
          <span>{formatVideoHighlightTime(moment.start)} – {formatVideoHighlightTime(moment.end)}{moment.confidence === 'low' ? ' · 待复核' : ''}</span>
          <span>{moment.description}</span>
        </button>)}
      </div>}
      {analysis?.advice && <VideoAdviceList advice={analysis.advice} onLocate={jump} onPreview={preview} />}
    </div>}
  </div>;
}
