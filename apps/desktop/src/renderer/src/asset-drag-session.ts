import type { CopyDisplayedFilesInput } from '@photoallisai/contracts';

export const ASSET_DRAG_TYPE = 'application/x-photoallisai-assets';

const IMAGE_REFERENCE_DRAG_TYPE = 'application/x-photoallisai-image-references';
const RESULT_REFERENCE_PREFIX = 'photoresult://result/';

let nativeDrag: { ids: string[]; paths: Set<string>; references: string[] } | null = null;

export function imageReferenceIds(items: CopyDisplayedFilesInput['items']): string[] {
  return items.map((item) => item.kind === 'result' ? `${RESULT_REFERENCE_PREFIX}${item.resultId}`
    : item.kind === 'generation-target' ? item.fallbackAssetId : item.assetId);
}

export function referenceResultId(reference: string): string | undefined {
  if (!reference.startsWith(RESULT_REFERENCE_PREFIX)) return undefined;
  const resultId = reference.slice(RESULT_REFERENCE_PREFIX.length);
  return /^[0-9a-f-]{36}$/iu.test(resultId) ? resultId : undefined;
}

export function setDraggedImageReferences(transfer: DataTransfer, items: CopyDisplayedFilesInput['items']): void {
  transfer.setData(IMAGE_REFERENCE_DRAG_TYPE, JSON.stringify(imageReferenceIds(items)));
}

export function setNativeAssetDrag(ids: string[], paths: string[], references = ids): void {
  nativeDrag = { ids, paths: new Set(paths), references };
}

export function clearNativeAssetDrag(): void {
  nativeDrag = null;
}

export function hasAssetDrag(transfer: DataTransfer): boolean {
  return transfer.types.includes(ASSET_DRAG_TYPE) || (nativeDrag !== null && transfer.types.includes('Files'));
}

export function droppedAssetIds(transfer: DataTransfer): string[] | null {
  return readIds(transfer, ASSET_DRAG_TYPE) ?? matchingNativeDrag(transfer)?.ids ?? null;
}

export function droppedImageReferences(transfer: DataTransfer): string[] | null {
  return readIds(transfer, IMAGE_REFERENCE_DRAG_TYPE) ?? matchingNativeDrag(transfer)?.references ?? null;
}

function readIds(transfer: DataTransfer, format: string): string[] | null {
  const raw = transfer.getData(format);
  if (!raw) return null;
  try {
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) && ids.length && ids.every((id): id is string => typeof id === 'string') ? ids : null;
  } catch { return null; }
}

function matchingNativeDrag(transfer: DataTransfer) {
  // The OS only carries file paths. Match them before treating a drop as a
  // catalog move or reference, so unrelated incoming files still import.
  const session = nativeDrag;
  if (!session || transfer.files.length !== session.paths.size) return null;
  const paths = window.desktopApi.getDroppedFilePaths([...transfer.files]);
  return paths.length === session.paths.size && paths.every((path) => session.paths.has(path)) ? session : null;
}
