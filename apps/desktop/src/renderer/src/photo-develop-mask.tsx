import { Eye, EyeOff } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { photoDevelopLocalSliders, photoDevelopMaxBrushPoints, photoDevelopMaxMaskComponents, photoDevelopMaxMasks, photoDevelopPersonRegions, photoDevelopSceneRegions,
  type PhotoDevelopFrame, type PhotoDevelopMask, type PhotoDevelopMaskComponent, type PhotoDevelopMaskShape, type PhotoDevelopSemanticRegion } from '@photoallisai/contracts';

import { DevelopSlider } from './photo-develop-slider';

export type MaskTool = PhotoDevelopMaskShape['kind'];
export type MaskOperation = PhotoDevelopMaskComponent['operation'] | 'new';
type Gradient = Extract<PhotoDevelopMaskShape, { kind: 'linear' | 'radial' }>;
type Point = Gradient['start'];
export type BrushSettings = { radius: number; feather: number };
export const maskOverlayModes = ['color', 'black', 'white', 'matte'] as const;
export const DEFAULT_MASK_BRUSH: BrushSettings = { radius: 0.035, feather: 0.5 };
export type MaskCanvas = {
  draw?: MaskTool | undefined;
  selected?: PhotoDevelopMask | undefined;
  overlay: boolean;
  pins: boolean;
  color: string;
  mode: typeof maskOverlayModes[number];
  maskUrl?: string | undefined;
  brush: BrushSettings;
  erase: boolean;
  semanticRegion?: PhotoDevelopSemanticRegion | undefined;
  onDraw: (shape: PhotoDevelopMaskShape, erase?: boolean) => void;
};

const maskLabels: Record<PhotoDevelopMaskShape['kind'], string> = {
  linear: '线性渐变', radial: '径向渐变', brush: '画笔', color: '颜色范围', luminance: '亮度范围', semantic: '人物识别'
};
const semanticLabels: Record<PhotoDevelopSemanticRegion, string> = {
  person: '人物', background: '人物以外', face: '脸部皮肤', body: '身体皮肤', hair: '头发', clothes: '衣服',
  sky: '天空', grass: '草坪', ground: '地面', road: '道路', water: '水面', trees: '树木'
};
const operationLabels: Record<MaskOperation, string> = { new: '新建', add: '添加', subtract: '减去', intersect: '相交' };
const localLabels: Record<typeof photoDevelopLocalSliders[number], string> = {
  contrast: '对比度', highlights: '高光', shadows: '阴影', whites: '白色色阶', blacks: '黑色色阶',
  temperature: '色温', tint: '色调', saturation: '饱和度'
};
const toolShortcuts: Record<Exclude<MaskTool, 'semantic'>, string> = { brush: 'K', linear: 'M', radial: 'Shift+M', color: 'Shift+J', luminance: 'Shift+Q' };
export function needsRasterOverlay(mask: PhotoDevelopMask) {
  return mask.kind !== 'linear' && mask.kind !== 'radial' || Boolean(mask.components?.length);
}

export const maskOverlayColors = ['#ff4858', '#36e474', '#ffffff', '#000000'] as const;

export function DevelopMasks({ masks, selected, draw, overlay, operation, brush, brushSlot, autoAvailable, regions, compositing, onComposite, onSemantic, onBrush, onOperation, onSelect, onDraw, onOverlay, onChange }: {
  masks: PhotoDevelopMask[];
  selected: PhotoDevelopMask | undefined;
  draw: MaskTool | undefined;
  overlay: boolean;
  operation: MaskOperation;
  brush: BrushSettings;
  brushSlot: 'A' | 'B';
  autoAvailable: boolean;
  regions: PhotoDevelopSemanticRegion[] | undefined;
  compositing: boolean;
  onComposite: (protect: boolean) => void;
  onSemantic: (region: PhotoDevelopSemanticRegion, onePerson: boolean) => void;
  onBrush: (settings: BrushSettings) => void;
  onOperation: (operation: MaskOperation) => void;
  onSelect: (id: string) => void;
  onDraw: (kind: MaskTool | undefined, replace?: boolean) => void;
  onOverlay: (show: boolean) => void;
  onChange: (masks: PhotoDevelopMask[]) => void;
}) {
  const [onePerson, setOnePerson] = useState(false);
  const selectedId = selected?.id;
  const replace = (update: (mask: PhotoDevelopMask) => PhotoDevelopMask) =>
    onChange(masks.map((mask) => mask.id === selectedId ? update(mask) : mask));
  const atLimit = operation === 'new' ? masks.length >= photoDevelopMaxMasks
    : (selected?.components?.length ?? 0) >= photoDevelopMaxMaskComponents;
  const people = photoDevelopPersonRegions.filter((region) => regions?.includes(region));
  const scene = photoDevelopSceneRegions.filter((region) => regions?.includes(region));
  const regionButtons = (options: readonly PhotoDevelopSemanticRegion[], focus: boolean) =>
    <div className="develop-tools">{options.map((region) => <button type="button" key={region}
      disabled={atLimit} onClick={() => onSemantic(region, focus && region !== 'background')}>{semanticLabels[region]}</button>)}</div>;
  const instruction = draw === 'brush' ? '拖动画笔涂抹，按住 Alt / Option 拖动可擦除。'
    : draw === 'linear' ? '从调整最强处向消失处拖动。'
    : draw === 'radial' ? '拖出椭圆的两个对角。' : draw === 'semantic' ? '点击人物。相互分开的轮廓可以单选。' : '点击照片取样。';
  const drawButton = (kind: keyof typeof toolShortcuts) => <button type="button" key={kind}
    aria-keyshortcuts={toolShortcuts[kind]} title={`${maskLabels[kind]} (${toolShortcuts[kind]})`}
    aria-pressed={draw === kind} disabled={atLimit && draw !== kind}
    onClick={() => onDraw(draw === kind ? undefined : kind)}>{maskLabels[kind]}</button>;
  return <div className="develop-mask-controls">
    {selected && <label className="develop-mask-operation">选区操作
      <select aria-label="选区操作" value={operation} onChange={(event) => onOperation(event.currentTarget.value as MaskOperation)}>
        {Object.entries(operationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>}
    <div className="develop-tools">{(['brush', 'linear', 'radial'] as const).map(drawButton)}</div>
    <details className="develop-tool develop-secondary">
      <summary>颜色与亮度范围</summary>
      <div className="develop-tools">{(['color', 'luminance'] as const).map(drawButton)}</div>
    </details>
    <details className="develop-tool">
      <summary>自动识别</summary>
      {!autoAvailable && <small>配置本地蒙版模型后可用。</small>}
      {autoAvailable && !regions && <small role="status">正在识别当前照片…</small>}
      {regions?.length === 0 && <small>当前照片未识别出可用区域。</small>}
      {scene.length > 0 && <div role="group" aria-label="场景区域">{regionButtons(scene, false)}</div>}
      {people.length > 0 && <div role="group" aria-label="人物与部位">
        <label><input type="checkbox" checked={onePerson} onChange={(event) => setOnePerson(event.currentTarget.checked)} /> 点击选择一位人物</label>
        {regionButtons(people, onePerson)}
      </div>}
    </details>
    {draw && <small role="status">{instruction} <button type="button" onClick={() => onDraw(undefined)}>结束绘制</button></small>}
    {draw === 'brush' && <div>
      <small title="按 / 切换画笔 A 和 B">画笔 {brushSlot}</small>
      <DevelopSlider label="画笔大小" min={.005} max={.2} step={.005} scale={100} suffix="%"
        neutral={brushSlot === 'A' ? DEFAULT_MASK_BRUSH.radius : .075} value={brush.radius} onChange={(radius) => onBrush({ ...brush, radius })} />
      <DevelopSlider label="画笔羽化" min={.01} max={1} step={.01} scale={100} suffix="%"
        neutral={brushSlot === 'A' ? DEFAULT_MASK_BRUSH.feather : .75} value={brush.feather} onChange={(feather) => onBrush({ ...brush, feather })} />
    </div>}
    {masks.length > 0 && <div className="develop-mask-list" role="group" aria-label="蒙版列表">
      {masks.map((mask, index) => <button type="button" key={mask.id} aria-pressed={mask.id === selected?.id}
        onClick={() => onSelect(mask.id)}>{mask.kind === 'semantic' ? semanticLabels[mask.region] : maskLabels[mask.kind]} {index + 1}{!mask.enabled && '（已停用）'}</button>)}
    </div>}
    {selected && <>
      <DevelopSlider key={selected.id} label="局部曝光" min={-4} max={4} step={.1} neutral={0} value={selected.exposure} suffix="EV"
        onChange={(exposure) => replace((mask) => ({ ...mask, exposure }))} />
      <details className="develop-tool develop-secondary">
        <summary>局部光线与颜色</summary>
        {photoDevelopLocalSliders.map((key) => <DevelopSlider key={`${selected.id}/${key}`} label={localLabels[key]} name={`局部${localLabels[key]}`}
          min={-100} max={100} step={1} neutral={0} value={selected.local?.[key] ?? 0}
          onChange={(value) => replace((mask) => ({ ...mask, local: { ...mask.local, [key]: value } }))} />)}
      </details>
      {selected.kind === 'radial' && <DevelopSlider key={`${selected.id}/feather`} label="羽化"
        min={.01} max={1} step={.01} scale={100} suffix="%" neutral={.5} value={selected.feather}
        onChange={(feather) => replace((mask) => mask.kind === 'radial' ? { ...mask, feather } : mask)} />}
      {(selected.kind === 'color' || selected.kind === 'luminance') && <DevelopSlider key={`${selected.id}/range`} label="范围容差"
        min={.01} max={1} step={.01} scale={100} suffix="%" neutral={selected.kind === 'color' ? .13 : .24} value={selected.tolerance}
        onChange={(tolerance) => replace((mask) => mask.kind === 'color' || mask.kind === 'luminance' ? { ...mask, tolerance } : mask)} />}
      {Boolean(selected.components?.length) && <ol className="develop-mask-components" aria-label="组合选区">
        {selected.components?.map(({ operation, shape }, index) => <li key={index}>
          {operationLabels[operation]} · {shape.kind === 'semantic' ? semanticLabels[shape.region] : maskLabels[shape.kind]}
          <button type="button" aria-label={`删除选区 ${index + 1}`}
            onClick={() => replace((mask) => ({ ...mask, components: mask.components?.filter((_, position) => position !== index) ?? [] }))}>删除</button>
        </li>)}
      </ol>}
      <div className="develop-mask-toggles">
        <button type="button" className="develop-quiet-button" title="蒙版叠加 (O)" aria-label="显示蒙版叠加" aria-keyshortcuts="O"
          aria-pressed={overlay} onClick={() => onOverlay(!overlay)}>{overlay ? <Eye size={15} /> : <EyeOff size={15} />} 叠加</button>
        <label><input type="checkbox" checked={selected.inverted} onChange={(event) => replace((mask) => ({ ...mask, inverted: event.currentTarget.checked }))} /> 反选</label>
      </div>
      <details className="develop-tool develop-secondary">
        <summary>蒙版选项</summary>
        <label><input type="checkbox" checked={selected.enabled} onChange={(event) => replace((mask) => ({ ...mask, enabled: event.currentTarget.checked }))} /> 启用蒙版</label>
        <div className="develop-tools">
          {(selected.kind === 'linear' || selected.kind === 'radial') && <button type="button"
            onClick={() => onDraw(selected.kind as 'linear' | 'radial', true)}>重画</button>}
          <button type="button" onClick={() => onChange(masks.filter(({ id }) => id !== selected.id))}>删除蒙版</button>
        </div>
        <details className="develop-tool develop-secondary">
          <summary>合成候选图</summary>
          <small>候选图需与当前显影同构图、同宽高比。</small>
          <div className="develop-tools">
            <button type="button" disabled={compositing} onClick={() => onComposite(true)}>保护蒙版内区域…</button>
            <button type="button" disabled={compositing} onClick={() => onComposite(false)}>只替换蒙版内区域…</button>
          </div>
        </details>
      </details>
    </>}
  </div>;
}

function imagePoint(event: PointerEvent<SVGSVGElement>, width: number, height: number, spatialLayer: SVGGElement | null): Point {
  const matrix = spatialLayer?.getScreenCTM() ?? event.currentTarget.getScreenCTM();
  const point = new DOMPoint(event.clientX, event.clientY);
  const mapped = matrix ? point.matrixTransform(matrix.inverse()) : point;
  return { x: Math.min(1, Math.max(0, mapped.x / width)), y: Math.min(1, Math.max(0, mapped.y / height)) };
}

export function DevelopMaskOverlay({ canvas, width: outputWidth, height: outputHeight, frame }: {
  canvas: MaskCanvas; width: number; height: number; frame?: PhotoDevelopFrame | undefined;
}) {
  const spatialLayer = useRef<SVGGElement>(null);
  const width = frame?.sourceWidth ?? outputWidth;
  const height = frame?.sourceHeight ?? outputHeight;
  const id = useId();
  const gesture = useRef<{ pointerId: number; points: Point[]; erase: boolean; straight: boolean } | null>(null);
  const [draft, setDraft] = useState<Gradient>();
  const [stroke, setStroke] = useState<Point[]>([]);
  const [cursor, setCursor] = useState<Point>();
  const shapeAt = (kind: Gradient['kind'], start: Point, end: Point): Gradient => ({ kind, start, end, feather: 0.5 });
  const showOverlay = Boolean(draft) || canvas.overlay;
  const showPins = Boolean(draft) || canvas.pins;
  const selectedGradient = canvas.selected?.kind === 'linear' || canvas.selected?.kind === 'radial' ? canvas.selected : undefined;
  const shape = draft ?? (!canvas.draw && (showOverlay || showPins) ? selectedGradient : undefined);
  const rasterVisible = showOverlay && canvas.maskUrl && !draft;
  const inverted = !draft && selectedGradient?.inverted;
  const brushSize = canvas.brush.radius * Math.min(width, height);
  const backdrop = canvas.mode === 'white' ? '#fff' : '#000';
  const constrain = (start: Point, end: Point): Point =>
    Math.abs((end.x - start.x) * width) >= Math.abs((end.y - start.y) * height)
      ? { x: end.x, y: start.y } : { x: start.x, y: end.y };
  const append = (points: Point[], point: Point) => {
    const last = points.at(-1)!;
    if (Math.hypot((point.x - last.x) * width, (point.y - last.y) * height) < 1.5) return;
    if (points.length === photoDevelopMaxBrushPoints) {
      // Retain the entire motion if a very long gesture reaches the storage budget.
      const reduced = points.filter((_, index) => index % 2 === 0);
      points.splice(0, points.length, ...reduced);
    }
    points.push(point);
  };
  const ax = (shape?.start.x ?? 0) * width;
  const bx = (shape?.end.x ?? 0) * width;
  const ay = (shape?.start.y ?? 0) * height;
  const by = (shape?.end.y ?? 0) * height;
  const rx = Math.abs(bx - ax) / 2;
  const ry = Math.abs(by - ay) / 2;
  const cx = (ax + bx) / 2;
  const cy = (ay + by) / 2;
  const inside = inverted ? 0 : 0.48;
  const outside = inverted ? 0.48 : 0;
  if (!canvas.draw && !shape && !rasterVisible) return null;

  return <svg className={`develop-mask-overlay${canvas.draw ? ' is-drawing' : ''}`}
    role="img" aria-label="蒙版画布" viewBox={`0 0 ${outputWidth} ${outputHeight}`}
    onPointerDown={(event) => {
      if (!canvas.draw || event.button !== 0 || gesture.current) return;
      event.preventDefault();
      event.stopPropagation();
      const start = imagePoint(event, width, height, spatialLayer.current);
      gesture.current = { pointerId: event.pointerId, points: [start], erase: event.altKey, straight: event.shiftKey };
      if (canvas.draw === 'brush') setStroke([start]);
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      const point = imagePoint(event, width, height, spatialLayer.current);
      const active = gesture.current;
      if (canvas.draw === 'brush') {
        setCursor(point);
        if (active?.pointerId === event.pointerId) {
          if (active.straight) active.points[1] = constrain(active.points[0]!, point);
          else append(active.points, point);
          setStroke([...active.points]);
        }
      } else if (active?.pointerId === event.pointerId && (canvas.draw === 'linear' || canvas.draw === 'radial')) {
        setDraft(shapeAt(canvas.draw, active.points[0]!, point));
      }
    }}
    onPointerUp={(event) => {
      const active = gesture.current;
      if (active?.pointerId !== event.pointerId) return;
      const point = imagePoint(event, width, height, spatialLayer.current);
      gesture.current = null;
      setDraft(undefined);
      setStroke([]);
      if (canvas.draw === 'brush') {
        if (active.straight) active.points[1] = constrain(active.points[0]!, point);
        else append(active.points, point);
        canvas.onDraw({ ...canvas.brush, kind: 'brush', points: active.points }, active.erase);
      } else if (canvas.draw === 'semantic' && canvas.semanticRegion) {
        canvas.onDraw({ kind: 'semantic', region: canvas.semanticRegion, anchor: point });
      } else if (canvas.draw === 'color' || canvas.draw === 'luminance') {
        canvas.onDraw({ kind: canvas.draw, sample: point, tolerance: canvas.draw === 'color' ? 0.13 : 0.24 });
      } else if (canvas.draw === 'linear' || canvas.draw === 'radial') {
        const shape = shapeAt(canvas.draw, active.points[0]!, point);
        const dx = Math.abs(shape.end.x - shape.start.x);
        const dy = Math.abs(shape.end.y - shape.start.y);
        if ((shape.kind === 'linear' ? Math.hypot(dx, dy) : Math.min(dx, dy)) >= 0.005) canvas.onDraw(shape);
      }
    }}
    onPointerLeave={() => setCursor(undefined)}
    onLostPointerCapture={() => { gesture.current = null; setDraft(undefined); setStroke([]); }}
    onTouchStart={(event) => { if (canvas.draw) event.stopPropagation(); }}>
    {rasterVisible && <>
      {canvas.mode !== 'color' && <rect width={outputWidth} height={outputHeight} fill={backdrop} />}
      <foreignObject width={outputWidth} height={outputHeight} pointerEvents="none">
        <div className="develop-raster-matte" style={{ backgroundColor: canvas.mode === 'matte' ? '#fff' : canvas.color,
          opacity: canvas.mode === 'color' ? .48 : 1, maskImage: `url(${canvas.maskUrl})` }} />
      </foreignObject>
    </>}
    <g ref={spatialLayer} transform={frame ? `matrix(${frame.matrix.join(' ')})` : undefined}>
    {canvas.draw === 'brush' && cursor && <circle className="develop-brush-pointer"
      cx={cursor.x * width} cy={cursor.y * height} r={brushSize} fill="none" strokeDasharray={canvas.erase ? '4 3' : undefined} />}
    {stroke.length === 1 && <circle cx={stroke[0]!.x * width} cy={stroke[0]!.y * height} r={brushSize}
      fill={gesture.current?.erase ? '#fff' : canvas.color} opacity=".35" />}
    {stroke.length > 1 && <polyline points={stroke.map(({ x, y }) => `${x * width},${y * height}`).join(' ')}
      fill="none" stroke={gesture.current?.erase ? '#fff' : canvas.color} opacity=".35"
      strokeWidth={brushSize * 2} strokeLinecap="round" strokeLinejoin="round" />}
    {shape && (shape.kind === 'linear' ? <>
      <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1={ax} y1={ay} x2={bx} y2={by}>
        <stop offset="0" stopColor={canvas.color} stopOpacity={inside} />
        <stop offset="1" stopColor={canvas.color} stopOpacity={outside} />
      </linearGradient></defs>
      {showOverlay && !rasterVisible && (!canvas.selected || !needsRasterOverlay(canvas.selected) || draft) && <rect width={width} height={height} fill={`url(#${id})`} />}
      {showPins && <line x1={ax} y1={ay} x2={bx} y2={by} />}
    </> : rx > 0 && ry > 0 && <>
      <defs><radialGradient id={id} gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1"
        gradientTransform={`translate(${cx} ${cy}) scale(${rx} ${ry})`}>
        <stop offset={1 - shape.feather} stopColor={canvas.color} stopOpacity={inside} />
        <stop offset="1" stopColor={canvas.color} stopOpacity={outside} />
      </radialGradient></defs>
      {showOverlay && !rasterVisible && (!canvas.selected || !needsRasterOverlay(canvas.selected) || draft) && <rect width={width} height={height} fill={`url(#${id})`} />}
      {showPins && <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="none" />}
    </>)}
    </g>
  </svg>;
}
