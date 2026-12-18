export type DevelopOpenShortcut = 'before' | 'mask' | 'linear' | 'radial' | 'clipping' | 'brush' | 'color' | 'luminance' | 'crop';
type DevelopShortcut = DevelopOpenShortcut | 'overlay' | 'pins' | 'overlayColor' | 'overlayMode' | 'copy' | 'paste' | 'reset' | 'export' | 'escape' | 'brushSizeUp' | 'brushSizeDown' | 'brushFeatherUp' | 'brushFeatherDown' | 'brushAlternate'
  | 'cropLock' | 'cropSwap' | 'cropReset' | 'cropDone' | 'rotateLeft' | 'rotateRight';

export function developShortcut(event: KeyboardEvent): DevelopShortcut | undefined {
  if (event.defaultPrevented || event.repeat || event.isComposing) return;
  const mod = navigator.platform.includes('Mac') ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (event.altKey) {
    if (mod && event.code === 'KeyR' && !event.shiftKey) return 'cropReset';
    return event.code === 'KeyO' && !event.ctrlKey && !event.metaKey && !event.shiftKey ? 'overlayMode' : undefined;
  }
  const key = event.key.toLowerCase();
  if (event.metaKey || event.ctrlKey) {
    if (!mod) return;
    if (!event.shiftKey) {
      if (event.code === 'BracketLeft') return 'rotateLeft';
      if (event.code === 'BracketRight') return 'rotateRight';
      return;
    }
    return ({ c: 'copy', v: 'paste', r: 'reset', e: 'export' } as const)[key as 'c' | 'v' | 'r' | 'e'];
  }
  if (event.code === 'BracketLeft') return event.shiftKey ? 'brushFeatherDown' : 'brushSizeDown';
  if (event.code === 'BracketRight') return event.shiftKey ? 'brushFeatherUp' : 'brushSizeUp';
  if (event.shiftKey) {
    if (key === 'j') return 'color';
    if (key === 'q') return 'luminance';
    if (key === 'w') return 'mask';
    if (key === 'm') return 'radial';
    if (key === 'o') return 'overlayColor';
    return;
  }
  if (key === 'm') return 'linear';
  if (key === 'r') return 'crop';
  if (key === 'x') return 'cropSwap';
  if (key === 'a') return 'cropLock';
  if (key === 'enter') return 'cropDone';
  if (key === 'k') return 'brush';
  if (key === 'o') return 'overlay';
  if (key === 'h') return 'pins';
  if (key === 'j') return 'clipping';
  if (key === '/') return 'brushAlternate';
  if (key === '\\') return 'before';
  if (key === 'escape') return 'escape';
}

export function developOpenShortcut(event: KeyboardEvent): DevelopOpenShortcut | undefined {
  const action = developShortcut(event);
  if (action === 'before' || action === 'mask' || action === 'linear' || action === 'radial' || action === 'clipping' || action === 'brush' || action === 'color' || action === 'luminance' || action === 'crop') return action;
}
