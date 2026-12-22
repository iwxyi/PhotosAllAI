import { useCallback, useSyncExternalStore } from 'react';
import { ClipboardPaste, Copy, Download, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { PhotoDevelopSelection } from '@photoallisai/contracts';

const marks = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
const queued = new Set<string>();
const revisions = new Map<string, number>();
let revision = 0;
let timer: number | undefined;
let listening = false;

function queueMark(id: string): void {
  queued.add(id);
  revisions.set(id, ++revision);
  if (timer !== undefined) return;
  timer = window.setTimeout(async () => {
    timer = undefined;
    const ids = [...queued];
    queued.clear();
    for (let i = 0; i < ids.length; i += 256) {
      const batch = ids.slice(i, i + 256).filter((id) => listeners.has(id));
      if (!batch.length) continue;
      const requested = new Map(batch.map((id) => [id, revisions.get(id)]));
      const result = await window.desktopApi.getPhotoDevelopMarks(batch).catch(() => null);
      if (!result) continue;
      const edited = new Set(result);
      for (const id of batch) {
        if (!listeners.has(id) || revisions.get(id) !== requested.get(id)) continue;
        const value = edited.has(id) ? requested.get(id)! : 0;
        if (marks.get(id) === value) continue;
        marks.set(id, value);
        for (const notify of listeners.get(id) ?? []) notify();
      }
    }
  }, 20);
}

export function PhotoDevelopBadge({ id }: { id: string }) {
  const subscribe = useMarkSubscription(id);
  const edited = useSyncExternalStore(subscribe, () => marks.get(id) ?? 0);
  return edited ? <span className="photo-develop-badge" title="已修图" role="img" aria-label="已修图"><SlidersHorizontal size={12} /></span> : null;
}

function useMarkSubscription(id: string) {
  // Keep data only for visible IDs and reload current values when they remount.
  return useCallback((notify: () => void) => {
    if (!listening) {
      listening = true;
      window.desktopApi.onPhotoDevelopChanged((ids) => {
        for (const changed of ids) if (listeners.has(changed)) queueMark(changed);
      });
    }
    const current = listeners.get(id) ?? new Set();
    current.add(notify);
    listeners.set(id, current);
    if (id && !marks.has(id)) queueMark(id);
    return () => {
      current.delete(notify);
      if (current.size) return;
      listeners.delete(id);
      marks.delete(id);
      queued.delete(id);
      revisions.delete(id);
    };
  }, [id]);
}

export function useDevelopedImage(src: string | undefined, related?: string | undefined, exactSource = false): [string | undefined, string | undefined] {
  const matchingId = (url: string | undefined) => /^photoasset:\/\/[^/]+\/([a-f0-9-]{20,40})(?:[?#]|$)/iu.exec(url ?? '')?.[1];
  const id = matchingId(src) ?? matchingId(related) ?? '';
  const subscribe = useMarkSubscription(id);
  const version = useSyncExternalStore(subscribe, () => marks.get(id) ?? 0);
  const apply = (url: string | undefined) => version && url && matchingId(url) === id
    ? `${url}${url.includes('?') ? '&' : '?'}develop=${version}${exactSource ? '&source=displayed' : ''}`
    : url;
  return [apply(src), apply(related)];
}

export function PhotoDevelopMenu({ selection, onClose, onNotice }: {
  selection: PhotoDevelopSelection; onClose: () => void; onNotice: (message: string) => void;
}) {
  const actions = [
    ['copy', '复制调整项', Copy, '已复制调整项'],
    ['paste', '粘贴调整项', ClipboardPaste, '已粘贴调整项'],
    ['reset', '重置调整项', RotateCcw, '已重置调整项']
  ] as const;
  function report(error: unknown) {
    onNotice(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '照片操作失败');
  }
  return <>
    {actions.map(([action, label, Icon, complete]) => <button key={action} type="button" role="menuitem" onClick={() => {
      onClose();
      void window.desktopApi.editPhotoDevelopSelection({ ...selection, action })
        .then((count) => onNotice(action === 'copy' ? complete : `${complete} · ${count} 张`), report);
    }}><Icon size={14} /><span>{label}</span></button>)}
    <button type="button" role="menuitem" onClick={() => {
      onClose();
      onNotice('正在准备导出…');
      void window.desktopApi.exportPhotoDevelop(selection).then((result) => {
        onNotice(result ? `已导出 ${result.paths.length} 张 JPEG${result.failed ? `，失败 ${result.failed} 张` : ''}` : '');
      }, report);
    }}><Download size={14} /><span>导出 JPEG…</span></button>
  </>;
}
