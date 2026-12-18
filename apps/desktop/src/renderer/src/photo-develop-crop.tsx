import { useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw } from 'lucide-react';
import type { PhotoDevelopCropRect, PhotoDevelopGeometry } from '@photoallisai/contracts';
import { DEFAULT_GEOMETRY, FULL_CROP } from '../../shared/photo-develop-settings';
import { DevelopSlider } from './photo-develop-slider';

const MIN = .015;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const RATIOS = [['1:1', 1], ['3:2', 3 / 2], ['4:3', 4 / 3], ['4:5', 4 / 5], ['16:9', 16 / 9]] as const;
type Point = { x: number; y: number };
type Corner = 'nw' | 'ne' | 'sw' | 'se';
type Handle = Corner | 'move' | 'new' | 'straighten';
export type CropCanvas = {
  rect: PhotoDevelopCropRect; ratio: number | undefined; grid: boolean; straighten: boolean;
  onChange: (rect: PhotoDevelopCropRect) => void; onStraighten: (delta: number) => void;
};

export function fitCropRatio(rect: PhotoDevelopCropRect, ratio: number): PhotoDevelopCropRect {
  const width = Math.min(rect.width, rect.height * ratio);
  const height = width / ratio;
  return { x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2, width, height };
}

export function swapCropRatio(rect: PhotoDevelopCropRect, aspect: number): PhotoDevelopCropRect {
  const ratio = rect.height / rect.width / (aspect * aspect);
  const max = { width: Math.min(1, rect.height / aspect), height: Math.min(1, rect.width * aspect) };
  const fitted = fitCropRatio({ x: 0, y: 0, ...max }, ratio);
  return { ...fitted, x: clamp(rect.x + (rect.width - fitted.width) / 2, 0, 1 - fitted.width),
    y: clamp(rect.y + (rect.height - fitted.height) / 2, 0, 1 - fitted.height) };
}

export function CropPanel({ geometry, aspect, locked, straighten, onLocked, onStraighten, onChange, onDone }: {
  geometry: PhotoDevelopGeometry; aspect: number; locked: boolean; straighten: boolean;
  onLocked: (locked: boolean) => void; onStraighten: () => void;
  onChange: (geometry: PhotoDevelopGeometry) => void; onDone: () => void;
}) {
  const ratio = aspect * geometry.crop.width / geometry.crop.height;
  const ratioPreset = !locked ? 'free' : Math.abs(ratio / aspect - 1) < .01 ? 'original'
    : RATIOS.find(([, value]) => Math.abs(ratio / value - 1) < .01)?.[0] ?? 'custom';
  return <fieldset className="develop-crop-panel">
    <legend>裁剪与拉直</legend>
    <label>宽高比
      <select aria-label="裁剪宽高比" value={ratioPreset} onChange={(event) => {
        const preset = event.currentTarget.value;
        onLocked(preset !== 'free');
        const value = preset === 'original' ? aspect : RATIOS.find(([key]) => key === preset)?.[1];
        if (value) onChange({ ...geometry, crop: fitCropRatio(FULL_CROP, value / aspect) });
      }}>
        <option value="free">自由</option>
        <option value="original">原始比例</option>
        <option value="custom" disabled>当前比例</option>
        {RATIOS.map(([item]) => <option key={item} value={item}>{item}</option>)}
      </select>
    </label>
    <div className="develop-tools">
      <button type="button" title="锁定比例 (A)" aria-pressed={locked} onClick={() => onLocked(!locked)}>锁定比例</button>
      <button type="button" title="横竖互换 (X)" onClick={() => onChange({ ...geometry, crop: swapCropRatio(geometry.crop, aspect) })}>横竖互换</button>
    </div>
    <DevelopSlider label="角度" name="拉直角度" min={-45} max={45} step={.1} value={geometry.angle}
      neutral={0} suffix="°" onChange={(angle) => onChange({ ...geometry, angle })} />
    <div className="develop-tools">
      <button type="button" aria-pressed={straighten} onClick={onStraighten}>画线拉直</button>
      <button type="button" title="逆时针旋转 90°" aria-label="逆时针旋转 90°" onClick={() => onChange(rotateCrop(geometry, -1))}><RotateCcw size={15} /></button>
      <button type="button" title="顺时针旋转 90°" aria-label="顺时针旋转 90°" onClick={() => onChange(rotateCrop(geometry, 1))}><RotateCw size={15} /></button>
      <button type="button" title="水平翻转" aria-label="水平翻转" aria-pressed={geometry.flipX} onClick={() => onChange({
        ...geometry, flipX: !geometry.flipX, angle: -geometry.angle,
        crop: { ...geometry.crop, x: 1 - geometry.crop.x - geometry.crop.width }
      })}><FlipHorizontal2 size={15} /></button>
      <button type="button" title="垂直翻转" aria-label="垂直翻转" aria-pressed={geometry.flipY} onClick={() => onChange({
        ...geometry, flipY: !geometry.flipY, angle: -geometry.angle,
        crop: { ...geometry.crop, y: 1 - geometry.crop.y - geometry.crop.height }
      })}><FlipVertical2 size={15} /></button>
    </div>
    <div className="develop-tools">
      <button type="button" onClick={() => onChange(DEFAULT_GEOMETRY)}>重置裁剪</button>
      <button type="button" onClick={onDone}>完成裁剪</button>
    </div>
  </fieldset>;
}

export function rotateCrop(geometry: PhotoDevelopGeometry, direction: 1 | -1): PhotoDevelopGeometry {
  const { x, y, width, height } = geometry.crop;
  return { ...geometry, turns: (geometry.turns + direction + 4) % 4, flipX: geometry.flipY, flipY: geometry.flipX, crop: {
    x: direction > 0 ? 1 - y - height : y, y: direction > 0 ? x : 1 - x - width, width: height, height: width
  } };
}

type Gesture = { id: number; handle: Handle; start: Point; rect: PhotoDevelopCropRect; center: boolean };
function draggedRect(gesture: Gesture, point: Point, ratio: number | undefined): PhotoDevelopCropRect {
  const { handle, start, rect } = gesture;
  if (handle === 'move') return { ...rect,
    x: clamp(rect.x + point.x - start.x, 0, 1 - rect.width), y: clamp(rect.y + point.y - start.y, 0, 1 - rect.height) };
  const fixed = handle === 'new' ? start : gesture.center ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    : { x: handle.endsWith('w') ? rect.x + rect.width : rect.x, y: handle.startsWith('n') ? rect.y + rect.height : rect.y };
  const sx = handle === 'new' ? Math.sign(point.x - fixed.x) || 1 : handle.endsWith('w') ? -1 : 1;
  const sy = handle === 'new' ? Math.sign(point.y - fixed.y) || 1 : handle.startsWith('n') ? -1 : 1;
  const centered = gesture.center;
  const maxWidth = centered ? Math.min(fixed.x, 1 - fixed.x) : sx > 0 ? 1 - fixed.x : fixed.x;
  const maxHeight = centered ? Math.min(fixed.y, 1 - fixed.y) : sy > 0 ? 1 - fixed.y : fixed.y;
  if (maxWidth < MIN || maxHeight < MIN) return rect;
  let w = clamp((point.x - fixed.x) * sx, MIN, maxWidth);
  let h = clamp((point.y - fixed.y) * sy, MIN, maxHeight);
  if (ratio) {
    const fit = fitCropRatio({ x: 0, y: 0, width: w, height: h }, ratio);
    w = fit.width;
    h = fit.height;
    if (w < MIN || h < MIN) return rect;
  }
  return { x: fixed.x - (centered || sx < 0 ? w : 0), y: fixed.y - (centered || sy < 0 ? h : 0),
    width: w * (centered ? 2 : 1), height: h * (centered ? 2 : 1) };
}

export function DevelopCropOverlay({ canvas, width, height }: { canvas: CropCanvas; width: number; height: number }) {
  const gesture = useRef<Gesture | undefined>(undefined);
  const [draft, setDraft] = useState<PhotoDevelopCropRect>();
  const [line, setLine] = useState<{ start: Point; end: Point }>();
  const rect = draft ?? canvas.rect;
  const pointAt = (event: PointerEvent<SVGSVGElement>): Point => {
    const matrix = event.currentTarget.getScreenCTM();
    const point = new DOMPoint(event.clientX, event.clientY);
    const image = matrix ? point.matrixTransform(matrix.inverse()) : point;
    return { x: clamp(image.x / width, 0, 1), y: clamp(image.y / height, 0, 1) };
  };
  const left = rect.x * width, top = rect.y * height, w = rect.width * width, h = rect.height * height;
  return <svg className="develop-crop-overlay" role="img" aria-label="裁剪画布" viewBox={`0 0 ${width} ${height}`}
    onTouchStart={(event) => event.stopPropagation()}
    onPointerDown={(event) => {
      if (event.button !== 0 || gesture.current) return;
      event.preventDefault(); event.stopPropagation();
      const handle = canvas.straighten ? 'straighten' : (event.target as SVGElement).dataset.handle as Handle | undefined;
      const start = pointAt(event);
      gesture.current = { id: event.pointerId, handle: handle ?? 'new', start, rect: canvas.rect, center: event.altKey };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      if (gesture.current?.id !== event.pointerId) return;
      const end = pointAt(event);
      if (gesture.current.handle === 'straighten') setLine({ start: gesture.current.start, end });
      else setDraft(draggedRect(gesture.current, end, canvas.ratio));
    }}
    onPointerUp={(event) => {
      const active = gesture.current;
      if (active?.id !== event.pointerId) return;
      gesture.current = undefined; setDraft(undefined); setLine(undefined);
      const end = pointAt(event);
      if (active.handle === 'straighten') {
        const dx = (end.x - active.start.x) * width, dy = (end.y - active.start.y) * height;
        if (Math.hypot(dx, dy) > 5) {
          const angle = Math.atan2(dy, dx) * 180 / Math.PI;
          canvas.onStraighten(-((angle + 225) % 90 - 45));
        }
      } else if (Math.hypot(end.x - active.start.x, end.y - active.start.y) > .003) {
        canvas.onChange(draggedRect(active, end, canvas.ratio));
      }
    }}
    onLostPointerCapture={() => { gesture.current = undefined; setDraft(undefined); setLine(undefined); }}>
    <path d={`M0 0H${width}V${height}H0Z M${left} ${top}h${w}v${h}h${-w}Z`} fillRule="evenodd" fill="#0009" />
    <rect x={left} y={top} width={w} height={h} data-handle="move" className="develop-crop-frame" />
    {canvas.grid && [1 / 3, 2 / 3].map((fraction) => <path key={fraction} className="develop-crop-grid"
      d={`M${left + w * fraction} ${top}v${h} M${left} ${top + h * fraction}h${w}`} />)}
    {([['nw', left, top], ['ne', left + w, top], ['sw', left, top + h], ['se', left + w, top + h]] as const).map(([corner, x, y]) =>
      <circle key={corner} data-handle={corner} className="develop-crop-handle" cx={x} cy={y} r={Math.min(width, height) * .009} />)}
    {line && <line x1={line.start.x * width} y1={line.start.y * height} x2={line.end.x * width} y2={line.end.y * height} className="develop-crop-grid" />}
  </svg>;
}
