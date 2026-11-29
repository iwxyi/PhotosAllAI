let activeAssetIds: string[] | null = null;

export function setActiveAssetDragIds(ids: string[] | null): void {
  activeAssetIds = ids?.length ? [...ids] : null;
}

export function activeAssetDragIds(): string[] | null {
  return activeAssetIds ? [...activeAssetIds] : null;
}
