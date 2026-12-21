import { useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';

type DevelopSliderProps = {
  label: string;
  name?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  neutral: number;
  scale?: number;
  suffix?: string | undefined;
  title?: string | undefined;
  onPointerDown?: (event: PointerEvent<HTMLInputElement>) => void;
  onChange: (value: number) => void;
};

export function DevelopSlider({ label, name = label, value, min, max, step, neutral, scale = 1, suffix, title, onPointerDown, onChange }: DevelopSliderProps) {
  const [draft, setDraft] = useState<string>();
  const escape = useRef(false);
  const range = useRef<HTMLInputElement>(null);
  const precision = (step * scale).toFixed(8).replace(/0+$/u, '').split('.')[1]?.length ?? 0;
  const formatted = (value * scale).toFixed(precision);
  const fill = ((value - min) / (max - min)) * 100;
  const commit = (text: string) => {
    setDraft(undefined);
    const normalized = text.trim().replace(',', '.');
    if (escape.current || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(normalized)) {
      escape.current = false;
      return;
    }
    const raw = Number(normalized) / scale;
    const snapped = min + Math.round((raw - min) / step) * step;
    const result = Math.min(max, Math.max(min, Number(snapped.toFixed(6))));
    if (result !== value) onChange(result);
  };
  return <div className="develop-slider">
    <div className="develop-slider-caption">
      <span title="双击恢复默认值" onDoubleClick={() => {
        if (range.current && !range.current.matches(':disabled') && value !== neutral) onChange(neutral);
      }}>{label}</span>
      <label className="develop-slider-value">
        <input type="text" inputMode="decimal" aria-label={`${name}数值`} value={draft ?? formatted}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={(event) => commit(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            escape.current = event.key === 'Escape';
            event.currentTarget.blur();
          }} />
        {suffix && <span aria-hidden="true">{suffix}</span>}
      </label>
    </div>
    <input ref={range} aria-label={name} type="range" min={min} max={max} step={step} value={value} title={title}
      style={{ '--develop-slider-fill': `${fill}%` } as CSSProperties} onPointerDown={onPointerDown}
      onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
  </div>;
}
