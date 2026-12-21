import { useEffect, useRef, useState } from 'react';
import { artworkLayerLimit, artworkPresets, type ArtworkLayer } from '@photoallisai/contracts';
import { artworkSvg } from '../../shared/artwork-svg';
import './artwork-editor.css';

export type ArtworkTool = ArtworkLayer['kind'];
const artworkTools = [
  { id: 'text', label: '文字' }, { id: 'sticker', label: '贴纸' }, { id: 'effect', label: '特效' }
] as const;

export function artworkName(layer: ArtworkLayer): string {
  if (layer.kind === 'text') return layer.text.trim() || '文字';
  return artworkPresets[layer.kind].find(({ id }) => id === layer.preset)?.label ?? '';
}

function makeArtwork(kind: ArtworkTool, preset?: string): ArtworkLayer {
  const id = crypto.randomUUID();
  const position = { x: .5, y: .5, size: .16, opacity: 1 };
  if (kind === 'text') return { id, ...position, y: .76, size: .085, kind, text: '在此输入文字', color: '#ffffff' };
  if (kind === 'sticker') {
    const selected = artworkPresets.sticker.find((item) => item.id === preset) ?? artworkPresets.sticker[0];
    return { id, ...position, kind, preset: selected.id };
  }
  const selected = artworkPresets.effect.find((item) => item.id === preset) ?? artworkPresets.effect[0];
  return { id, kind, preset: selected.id, opacity: .75 };
}

function artworkImage(layers: readonly ArtworkLayer[], width: number, height: number): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(artworkSvg(layers, width, height))}`;
}

const presetImages = Object.fromEntries((['sticker', 'effect'] as const).flatMap((tool) =>
  artworkPresets[tool].map(({ id }) => {
    const layer = makeArtwork(tool, id);
    if (layer.kind === 'sticker') layer.size = .6;
    return [id, artworkImage([layer], 32, 24)];
  })));

type ArtworkActions = {
  layers: readonly ArtworkLayer[];
  selectedId: string | null;
  onSelect: (layer: ArtworkLayer) => void;
  onChange: (layer: ArtworkLayer) => void;
};

type ArtworkControlsProps = ArtworkActions & {
  tool: ArtworkTool;
  onAdd: (layer: ArtworkLayer) => void;
  onRemove: (id: string) => void;
  disabled?: boolean;
};

export function ArtworkPanel({ onToolChange, busy, unavailable, children, ...controls }: ArtworkControlsProps & {
  onToolChange: (tool: ArtworkTool) => void;
  busy?: boolean;
  unavailable?: string;
  children?: React.ReactNode;
}) {
  return <aside className="video-editor-dock" aria-label="素材" inert={busy}>
    <nav className="video-editor-panel-tabs" aria-label="素材类型">
      {artworkTools.map(({ id, label }) => <button key={id} type="button" aria-pressed={id === controls.tool}
        onClick={() => onToolChange(id)}>{label}</button>)}
    </nav>
    <div className="video-editor-panel-content">
      {unavailable ? <p className="dock-empty">{unavailable}</p> : <ArtworkControls {...controls} />}
      {children}
    </div>
  </aside>;
}

function ArtworkControls({ tool, layers, selectedId, onSelect, onChange, onAdd, onRemove, disabled }: ArtworkControlsProps) {
  const selected = layers.find(({ id }) => id === selectedId);
  const label = artworkTools.find(({ id }) => id === tool)!.label;
  return <section className="artwork-controls" aria-label={label}>
    <div className="artwork-add">
      {tool === 'text' ? <button type="button" className="secondary-action compact" disabled={disabled || layers.length >= artworkLayerLimit}
        onClick={() => onAdd(makeArtwork('text'))}>添加文字</button>
        : artworkPresets[tool].map((preset) => <button key={preset.id} type="button" className="secondary-action compact"
          disabled={disabled || layers.length >= artworkLayerLimit} onClick={() => onAdd(makeArtwork(tool, preset.id))}><img className="artwork-preset-image" src={presetImages[preset.id]} alt="" draggable={false} />{preset.label}</button>)}
    </div>
    {layers.length > 0 && <div className="artwork-objects" aria-label="画面对象">
      {layers.map((layer) => <button key={layer.id} type="button" className="quiet-button compact" aria-pressed={selectedId === layer.id}
        onClick={() => onSelect(layer)} title={artworkName(layer)}>{artworkName(layer)}</button>)}
    </div>}
    {selected && <div className="artwork-settings" role="group" aria-label="对象设置">
      {selected.kind === 'text' && <>
        <label>文字内容<textarea key={selected.id} autoFocus maxLength={180} rows={2} value={selected.text}
          onChange={(event) => onChange({ ...selected, text: event.currentTarget.value })} /></label>
        <label>颜色<input type="color" value={selected.color} onChange={(event) => onChange({ ...selected, color: event.currentTarget.value })} /></label>
      </>}
      {selected.kind !== 'effect' && <label>大小<input type="range" min={.03} max={.6} step={.005} value={selected.size}
        onChange={(event) => onChange({ ...selected, size: Number(event.currentTarget.value) })} /></label>}
      <label>{selected.kind === 'effect' ? '强度' : '不透明度'}<input type="range" min={.05} max={1} step={.01} value={selected.opacity}
        onChange={(event) => onChange({ ...selected, opacity: Number(event.currentTarget.value) })} /></label>
      <button type="button" className="quiet-button compact" onClick={() => onRemove(selected.id)}>删除对象</button>
    </div>}
  </section>;
}

type MovableLayer = Exclude<ArtworkLayer, { kind: 'effect' }>;
const unitClamp = (value: number) => Math.max(0, Math.min(1, value));

export function ArtworkCanvas({ layers, selectedId, onSelect, onChange, onDeselect, width, height, interactive }: ArtworkActions & {
  width: number;
  height: number;
  interactive: boolean;
  onDeselect: () => void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; pointer: number; x: number; y: number; clientX: number; clientY: number } | null>(null);
  const staged = useRef<MovableLayer | null>(null);
  const [moving, setMoving] = useState<MovableLayer | null>(null);
  useEffect(() => {
    const host = canvas.current?.parentElement;
    if (!host || !interactive || !selectedId) return;
    const deselect = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.artwork-hit')) onDeselect();
    };
    host.addEventListener('pointerdown', deselect);
    return () => host.removeEventListener('pointerdown', deselect);
  }, [interactive, onDeselect, selectedId]);
  if (!layers.length || width <= 0 || height <= 0) return null;
  const rendered = layers.map((layer) => layer.id === moving?.id ? moving : layer);
  const unit = Math.min(width, height);
  return <div ref={canvas} className="artwork-canvas">
    <img aria-hidden="true" draggable={false} alt="" src={artworkImage(rendered, width, height)} />
    {interactive && rendered.filter((layer): layer is MovableLayer => layer.kind !== 'effect').map((layer) => {
      const size = layer.size * unit;
      const lines = layer.kind === 'text' ? layer.text.split(/\r?\n/) : [];
      const measuredWidth = lines.length ? Math.max(...lines.map((line) => [...line].reduce((sum, char) => sum + (char.codePointAt(0)! <= 0x7f ? .57 : 1), 0))) * size : size;
      const boxWidth = Math.min(width, Math.max(22, measuredWidth + 8));
      const boxHeight = Math.max(22, size * (lines.length ? lines.length * 1.18 : 1) + 4);
      return <button key={layer.id} type="button" className="artwork-hit" aria-pressed={selectedId === layer.id} title="拖动位置"
        aria-label={`选中${artworkName(layer)}`}
        style={{ left: `${layer.x * 100}%`, top: `${layer.y * 100}%`, width: `${boxWidth / width * 100}%`, height: `${boxHeight / height * 100}%` }}
        onClick={(event) => { event.stopPropagation(); onSelect(layer); }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          onSelect(layer);
          drag.current = { id: layer.id, pointer: event.pointerId, x: layer.x, y: layer.y, clientX: event.clientX, clientY: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const origin = drag.current;
          const rect = canvas.current?.getBoundingClientRect();
          if (!origin || !rect?.width || !rect.height || origin.id !== layer.id || origin.pointer !== event.pointerId) return;
          event.stopPropagation();
          staged.current = { ...layer, x: unitClamp(origin.x + (event.clientX - origin.clientX) / rect.width),
            y: unitClamp(origin.y + (event.clientY - origin.clientY) / rect.height) };
          setMoving(staged.current);
        }}
        onPointerUp={(event) => {
          if (drag.current?.pointer !== event.pointerId) return;
          event.stopPropagation();
          if (staged.current) onChange(staged.current);
          drag.current = null; staged.current = null; setMoving(null);
        }}
        onLostPointerCapture={() => { drag.current = null; staged.current = null; setMoving(null); }} />;
    })}
  </div>;
}
