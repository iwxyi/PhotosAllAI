import { Eye, EyeOff, RotateCcw } from 'lucide-react';

export function DevelopGroupControls({ label, alternate, bypassed, disabled, onPreview, onBypass, onReset }: {
  label: string;
  alternate: boolean;
  bypassed: boolean;
  disabled: boolean;
  onPreview: (active: boolean) => void;
  onBypass: () => void;
  onReset: () => void;
}) {
  if (alternate) return <span className="develop-group-controls">
    <button type="button" role="switch" aria-label={`启用${label}`} aria-checked={!bypassed} disabled={disabled} onClick={onBypass}>
      {bypassed ? '关' : '开'}
    </button>
    <button type="button" title={`重置${label}`} aria-label={`重置${label}`} disabled={disabled} onClick={onReset}><RotateCcw size={13} /></button>
  </span>;
  return <span className="develop-group-controls">
    <button type="button" title={`按住眼睛预览关闭${label}的效果，按 Alt / Option 显示组开关`}
      aria-label={`按住预览关闭${label}`} disabled={disabled || bypassed}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        onPreview(true);
      }}
      onPointerUp={() => onPreview(false)}
      onLostPointerCapture={() => onPreview(false)}
      onBlur={() => onPreview(false)}
      onKeyDown={(event) => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        onPreview(true);
      }}
      onKeyUp={(event) => {
        if (event.key === ' ' || event.key === 'Enter') onPreview(false);
      }}>
      {bypassed ? <EyeOff size={14} /> : <Eye size={14} />}
    </button>
  </span>;
}
