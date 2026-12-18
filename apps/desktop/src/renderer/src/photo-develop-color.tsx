import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { photoDevelopMaxCurvePoints, type PhotoDevelopAdjustments } from '@photoallisai/contracts';
import { curveSamples, identityCurve, type CurveChannel, type DevelopCurves } from '../../shared/photo-develop-curve';
import { DevelopSlider } from './photo-develop-slider';

const CHANNELS = [
  ['rgb', 'RGB', 'var(--text)'], ['red', '红', '#e87a75'], ['green', '绿', '#79c390'], ['blue', '蓝', '#87aafb']
] as const;
const COLORS = [
  ['red', '红', '#e7726b'], ['orange', '橙', '#e9a46e'], ['yellow', '黄', '#d7c367'], ['green', '绿', '#85b779'],
  ['aqua', '青', '#70c4be'], ['blue', '蓝', '#7d9ee9'], ['purple', '紫', '#aa8bd2'], ['magenta', '洋红', '#d77daa']
] as const;
const COMPONENTS = [['hue', '色相'], ['saturation', '饱和度'], ['lightness', '明度']] as const;
const neutralHsl = { hue: 0, saturation: 0, lightness: 0 };
const bounded = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
type DevelopHsl = PhotoDevelopAdjustments['hsl'];

export function DevelopCurve({ curves, disabled, onChange }: {
  curves: DevelopCurves; disabled: boolean; onChange: (curves: DevelopCurves) => void;
}) {
  const [channel, setChannel] = useState<CurveChannel>('rgb');
  const [selected, setSelected] = useState<number | null>(null);
  const dragging = useRef<{ pointerId: number; index: number } | null>(null);
  const points = curves[channel] ?? identityCurve;
  const samples = curveSamples(points);
  const active = selected === null ? undefined : points[selected];
  const line = samples.map((y, x) => `${x},${(255 - y).toFixed(2)}`).join(' ');

  const move = (index: number, x: number, y: number) => {
    const point = points[index];
    if (!point) return;
    const before = points[index - 1];
    const after = points[index + 1];
    const next = { x: before && after ? bounded(x, before.x + 1, after.x - 1) : point.x, y: bounded(y, 0, 255) };
    if (next.x === point.x && next.y === point.y) return;
    onChange({ ...curves, [channel]: points.map((item, position) => position === index ? next : item) });
  };
  const add = (x: number, y: number) => {
    const existing = points.findIndex((point) => point.x === x);
    if (existing >= 0) { setSelected(existing); return existing; }
    if (points.length >= photoDevelopMaxCurvePoints) return null;
    const index = points.findIndex((point) => point.x > x);
    if (index < 0) return null;
    onChange({ ...curves, [channel]: [...points.slice(0, index), { x, y }, ...points.slice(index)] });
    setSelected(index);
    return index;
  };
  const addMidpoint = () => {
    let best = 1;
    for (let i = 2; i < points.length; i++) {
      if (points[i]!.x - points[i - 1]!.x > points[best]!.x - points[best - 1]!.x) best = i;
    }
    const x = Math.round((points[best]!.x + points[best - 1]!.x) / 2);
    add(x, Math.round(samples[x]!));
  };
  const remove = (index: number) => {
    if (index <= 0 || index >= points.length - 1) return;
    onChange({ ...curves, [channel]: points.filter((_, position) => position !== index) });
    setSelected(null);
  };
  const coordinates = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: bounded((event.clientX - rect.left) / rect.width * 255, 0, 255),
      y: bounded((rect.bottom - event.clientY) / rect.height * 255, 0, 255)
    };
  };
  const pointKey = (event: KeyboardEvent<SVGCircleElement>, index: number) => {
    const point = points[index]!;
    const delta = event.shiftKey ? 8 : 1;
    if (event.key === 'Delete' || event.key === 'Backspace') remove(index);
    else if (event.key === 'ArrowUp') move(index, point.x, point.y + delta);
    else if (event.key === 'ArrowDown') move(index, point.x, point.y - delta);
    else if (event.key === 'ArrowLeft') move(index, point.x - delta, point.y);
    else if (event.key === 'ArrowRight') move(index, point.x + delta, point.y);
    else return;
    event.preventDefault();
  };

  return <div className="develop-color-tool">
    <div className="develop-color-options" role="group" aria-label="曲线通道">
      {CHANNELS.map(([id, label]) => <button key={id} type="button" aria-pressed={channel === id} disabled={disabled}
        onClick={() => { dragging.current = null; setChannel(id); setSelected(null); }}>{label}</button>)}
    </div>
    <svg className="develop-curve-plot" viewBox="0 0 255 255" preserveAspectRatio="none" role="group"
      aria-label="曲线图" aria-disabled={disabled} onPointerDown={(event) => {
        if (disabled || event.button !== 0 || dragging.current) return;
        const point = event.target instanceof SVGCircleElement ? event.target : null;
        const { x, y } = coordinates(event);
        const index = point ? Number(point.dataset.index) : add(x, y);
        if (index === null) return;
        setSelected(index);
        point?.focus();
        dragging.current = { pointerId: event.pointerId, index };
        event.currentTarget.setPointerCapture(event.pointerId);
      }} onPointerMove={(event) => {
        if (disabled || dragging.current?.pointerId !== event.pointerId) return;
        const { x, y } = coordinates(event);
        move(dragging.current.index, x, y);
      }} onLostPointerCapture={() => { dragging.current = null; }}>
      <path d="M64 0v255m64-255v255m64-255v255M0 64h255M0 128h255M0 192h255" className="develop-curve-grid" />
      <path d="M0 255L255 0" className="develop-curve-identity" />
      <polyline points={line} stroke={CHANNELS.find(([id]) => id === channel)![2]} className="develop-curve-line" />
      {points.map(({ x, y }, index) => <circle key={index} cx={x} cy={255 - y} r={selected === index ? 6 : 5}
        data-index={index} tabIndex={disabled ? -1 : 0} role="button"
        aria-label={`控制点 ${index + 1}，输入 ${x}，输出 ${y}`}
        className={selected === index ? 'is-selected' : undefined}
        onFocus={() => setSelected(index)} onKeyDown={(event) => { if (!disabled) pointKey(event, index); }} />)}
    </svg>
    <div className="develop-curve-actions">
      {active && <output>输入 {active.x} · 输出 {active.y}</output>}
      <div className="develop-tools">
        <button type="button" disabled={disabled || points.length >= photoDevelopMaxCurvePoints} onClick={addMidpoint}>加点</button>
        <button type="button" disabled={disabled || selected === null || selected === 0 || selected === points.length - 1}
          onClick={() => { if (selected !== null) remove(selected); }}>删点</button>
        <button type="button" disabled={disabled || !curves[channel]} onClick={() => {
          const next = { ...curves };
          delete next[channel];
          onChange(next);
          setSelected(null);
        }}>重置通道</button>
      </div>
    </div>
  </div>;
}

export function DevelopHsl({ hsl, disabled, onChange }: {
  hsl: DevelopHsl; disabled: boolean; onChange: (hsl: DevelopHsl) => void;
}) {
  const [color, setColor] = useState<keyof DevelopHsl>('red');
  const edit = hsl[color] ?? neutralHsl;
  return <fieldset className="develop-color-tool" disabled={disabled}>
    <div className="develop-color-options develop-hsl-options" role="group" aria-label="HSL 颜色">
      {COLORS.map(([id, label, swatch]) => <button key={id} type="button" aria-pressed={color === id} onClick={() => setColor(id)}>
        <span className="develop-color-swatch" style={{ backgroundColor: swatch }} />{label}
      </button>)}
    </div>
    {COMPONENTS.map(([key, label]) => <DevelopSlider key={`${color}/${key}`} label={label}
      min={-100} max={100} step={1} value={edit[key]} neutral={0}
      onChange={(value) => onChange({ ...hsl, [color]: { ...edit, [key]: value } })} />)}
    <button type="button" disabled={!hsl[color]} onClick={() => {
      const next = { ...hsl };
      delete next[color];
      onChange(next);
    }}>重置当前颜色</button>
  </fieldset>;
}
