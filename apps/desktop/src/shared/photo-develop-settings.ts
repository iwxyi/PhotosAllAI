import type { PhotoDevelopAdjustments, PhotoDevelopDetail, PhotoDevelopGeometry, PhotoDevelopGroup } from '@photoallisai/contracts';

export const FULL_CROP = { x: 0, y: 0, width: 1, height: 1 };
export const DEFAULT_GEOMETRY: PhotoDevelopGeometry = { crop: FULL_CROP, turns: 0, angle: 0, flipX: false, flipY: false };
export const DEFAULT_COLOR = { vibrance: 0, saturation: 0 };
export const DEFAULT_FILM: NonNullable<PhotoDevelopAdjustments['film']> = {
  stock: 'kodak_portra_400', paper: 'kodak_portra_endura', grain: true, halation: true
};
export const DEFAULT_DETAIL: PhotoDevelopDetail = {
  sharpening: 0, radius: 1, sharpDetail: 25, masking: 0,
  luminance: 0, luminanceDetail: 50, luminanceContrast: 0,
  color: 0, colorDetail: 50, colorSmoothness: 50
};

export function hasGeometry(geometry: PhotoDevelopGeometry | undefined): boolean {
  return Boolean(geometry && (geometry.turns || geometry.angle || geometry.flipX || geometry.flipY
    || geometry.crop.width < 1 || geometry.crop.height < 1));
}

export const DEFAULT_PHOTO_DEVELOP: PhotoDevelopAdjustments = {
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  temperature: 0, tint: 0, preset: 'none', strength: 0.65, curves: {}, hsl: {}, masks: [], bypassed: {}
};

const neutralGroup: Record<PhotoDevelopGroup, Partial<PhotoDevelopAdjustments>> = {
  light: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 },
  whiteBalance: { temperature: 0, tint: 0 },
  film: { film: undefined },
  color: { color: DEFAULT_COLOR },
  curves: { curves: {} },
  hsl: { hsl: {} },
  detail: { detail: DEFAULT_DETAIL }
};

export function resetPhotoDevelopGroup(edit: PhotoDevelopAdjustments, group: PhotoDevelopGroup) {
  const bypassed = { ...edit.bypassed };
  delete bypassed[group];
  return { ...neutralGroup[group], bypassed };
}

export function withoutPhotoDevelopGroup(edit: PhotoDevelopAdjustments, group: PhotoDevelopGroup): PhotoDevelopAdjustments {
  return { ...edit, ...neutralGroup[group] };
}

export function effectivePhotoDevelop(edit: PhotoDevelopAdjustments): PhotoDevelopAdjustments {
  return (Object.keys(edit.bypassed) as PhotoDevelopGroup[]).reduce(withoutPhotoDevelopGroup, edit);
}

export function isPhotoDevelopEdited(edit: PhotoDevelopAdjustments | null): boolean {
  return Boolean(edit && (
    edit.artwork?.length || edit.exposure || edit.contrast || edit.highlights || edit.shadows || edit.whites || edit.blacks || edit.temperature || edit.tint
    || (edit.preset !== 'none' && edit.strength > 0)
    || Object.values(edit.curves).some((points) => points.some(({ x, y }) => x !== y))
    || Object.values(edit.hsl).some(({ hue, saturation, lightness }) => hue || saturation || lightness)
    || hasGeometry(edit.geometry) || edit.detail?.sharpening || edit.detail?.luminance || edit.detail?.color
    || edit.film || edit.color?.saturation || edit.color?.vibrance
    || edit.masks.some(({ enabled, exposure, local }) => enabled && (exposure !== 0 || Object.values(local ?? {}).some(Boolean)))
  ));
}
