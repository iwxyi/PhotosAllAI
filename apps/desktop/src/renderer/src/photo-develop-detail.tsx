import type { PhotoDevelopDetail } from '@photoallisai/contracts';
import { DEFAULT_DETAIL } from '../../shared/photo-develop-settings';
import { DevelopSlider } from './photo-develop-slider';

type Control = readonly [keyof PhotoDevelopDetail, string, number, number, number];
const PRIMARY: Control[] = [
  ['sharpening', '锐化数量', 0, 150, 1],
  ['luminance', '亮度降噪', 0, 100, 1],
  ['color', '色彩降噪', 0, 100, 1]
];
const ADVANCED: Array<{ label: string; controls: Control[] }> = [
  { label: '锐化', controls: [
    ['radius', '锐化半径', .5, 3, .1], ['sharpDetail', '锐化细节', 0, 100, 1], ['masking', '锐化蒙版', 0, 100, 1]
  ] },
  { label: '亮度降噪', controls: [
    ['luminanceDetail', '亮度细节', 0, 100, 1], ['luminanceContrast', '亮度对比度', 0, 100, 1]
  ] },
  { label: '色彩降噪', controls: [
    ['colorDetail', '色彩细节', 0, 100, 1], ['colorSmoothness', '色彩平滑度', 0, 100, 1]
  ] }
];

export function DevelopDetail({ settings, onChange, onMaskPreview, disabled }: {
  settings: PhotoDevelopDetail; onChange: (settings: PhotoDevelopDetail) => void; onMaskPreview: (alternate: boolean) => void; disabled: boolean;
}) {
  const slider = ([key, label, min, max, step]: Control) =>
    <DevelopSlider key={key} label={label} min={min} max={max} step={step} value={settings[key]} neutral={DEFAULT_DETAIL[key]}
      title={key === 'masking' ? '按住 Alt / Option 拖动，预览参与锐化的边缘' : undefined}
      onPointerDown={(event) => { if (key === 'masking' && event.button === 0) onMaskPreview(event.altKey); }}
      onChange={(value) => onChange({ ...settings, [key]: value })} />;
  return <fieldset disabled={disabled} className="develop-color-tool">
    <div>{PRIMARY.map(slider)}</div>
    <details className="develop-tool develop-secondary">
      <summary>高级细节</summary>
      {ADVANCED.map(({ label, controls }) => <fieldset key={label}>
        <legend>{label}</legend>
        {controls.map(slider)}
      </fieldset>)}
    </details>
  </fieldset>;
}
