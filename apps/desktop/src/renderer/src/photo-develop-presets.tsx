import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, Contrast, Sun, X } from 'lucide-react';
import type { PhotoDevelopAdjustments, PhotoDevelopPreview } from '@photoallisai/contracts';

const presetGroups = [
  { name: '彩色', presets: [{ id: 'warm', label: '暖色', Icon: Sun }] },
  { name: '黑白', presets: [{ id: 'mono', label: '黑白', Icon: Contrast }] }
] as const;

export function DevelopPresetPage({ edit, preview, onClose, onChange }: {
  edit: PhotoDevelopAdjustments;
  preview: PhotoDevelopPreview | undefined;
  onClose: () => void;
  onChange: (update: Partial<PhotoDevelopAdjustments>) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);
  const search = query.trim();
  const groups = presetGroups.flatMap(({ name, presets }) => {
    const matches = presets.filter((preset) => !search || name.includes(search) || preset.label.includes(search));
    return matches.length ? [{ name, matches }] : [];
  });
  return <dialog ref={ref} className="develop-preset-page" aria-label="照片预设" onCancel={(event) => {
    event.preventDefault();
    onClose();
  }}>
    <header>
      <button type="button" onClick={onClose}><ChevronLeft size={17} />返回照片</button>
      <h2>预设</h2>
    </header>
    <div className="develop-preset-layout">
      <div className="develop-preset-preview">
        {preview && <img src={preview.url} alt="预设效果预览" />}
      </div>
      <div className="develop-preset-browser">
        <input type="search" aria-label="搜索预设" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="搜索预设" />
        <button type="button" aria-pressed={edit.preset === 'none'} onClick={() => onChange({ preset: 'none' })}><X size={15} />清除预设</button>
        {groups.map(({ name, matches }) => <section key={name} aria-label={name}>
          <h3>{name}</h3>
          <div className="develop-preset-grid">{matches.map(({ id, label, Icon }) => <button key={id} type="button"
            aria-pressed={edit.preset === id} onClick={() => onChange({ preset: id })}><Icon size={22} /><span>{label}</span></button>)}</div>
        </section>)}
        {!groups.length && <p>没有匹配的预设</p>}
        {edit.preset !== 'none' && <label className="develop-slider">
          <span>预设强度<output>{Math.round(edit.strength * 100)}%</output></span>
          <input aria-label="预设强度" type="range" min={0} max={1} step={0.05} value={edit.strength}
            onChange={(event) => onChange({ strength: event.currentTarget.valueAsNumber })} />
        </label>}
      </div>
    </div>
  </dialog>;
}
