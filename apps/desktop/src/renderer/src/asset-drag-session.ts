export const ASSET_DRAG_TYPE = 'application/x-photoallisai-assets';

let nativeDrag: { ids: string[]; paths: Set<string> } | null = null;

export function setNativeAssetDrag(ids: string[], paths: string[]): void {
  nativeDrag = { ids, paths: new Set(paths) };
}

export function clearNativeAssetDrag(): void {
  nativeDrag = null;
}

export function hasAssetDrag(transfer: DataTransfer): boolean {
  return transfer.types.includes(ASSET_DRAG_TYPE) || (nativeDrag !== null && transfer.types.includes('Files'));
}

export function droppedAssetIds(transfer: DataTransfer): string[] | null {
  const raw = transfer.getData(ASSET_DRAG_TYPE);
  if (raw) {
    try {
      const ids: unknown = JSON.parse(raw);
      if (Array.isArray(ids) && ids.length && ids.every((id): id is string => typeof id === 'string')) return ids;
    } catch { /* Ignore malformed gallery drops. */ }
  }
  // The OS only carries file paths. Match them before treating a drop as a
  // catalog move or reference, so unrelated incoming files still import.
  const session = nativeDrag;
  if (!session || transfer.files.length !== session.paths.size) return null;
  const paths = window.desktopApi.getDroppedFilePaths([...transfer.files]);
  return paths.length === session.paths.size && paths.every((path) => session.paths.has(path)) ? session.ids : null;
}
