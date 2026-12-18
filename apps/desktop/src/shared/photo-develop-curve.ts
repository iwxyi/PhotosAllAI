import type { PhotoDevelopAdjustments } from '@photoallisai/contracts';

export type DevelopCurves = PhotoDevelopAdjustments['curves'];
export type CurveChannel = keyof DevelopCurves;
export type CurvePoints = NonNullable<DevelopCurves[CurveChannel]>;
export const identityCurve: CurvePoints = [{ x: 0, y: 0 }, { x: 255, y: 255 }];

export function curveSamples(points: CurvePoints): number[] {
  const intervals = points.slice(1).map((right, index) => {
    const left = points[index]!;
    const width = right.x - left.x;
    return { width, slope: (right.y - left.y) / width };
  });
  // Harmonic tangents keep each interval within its two points, including flat regions.
  const tangents = points.map((_, index) => {
    const left = intervals[index - 1];
    const right = intervals[index];
    if (!left) return right!.slope;
    if (!right) return left.slope;
    if (left.slope * right.slope <= 0) return 0;
    const w1 = 2 * right.width + left.width;
    const w2 = right.width + 2 * left.width;
    return (w1 + w2) / (w1 / left.slope + w2 / right.slope);
  });

  const samples = [points[0]!.y];
  for (const [index, { width, slope }] of intervals.entries()) {
    const left = points[index]!;
    const right = points[index + 1]!;
    const start = tangents[index]!;
    const end = tangents[index + 1]!;
    for (let offset = 1; offset <= width; offset++) {
      const t = offset / width;
      const y = left.y + offset * (start + t * (3 * slope - 2 * start - end + t * (start + end - 2 * slope)));
      samples.push(Math.min(Math.max(y, Math.min(left.y, right.y)), Math.max(left.y, right.y)));
    }
  }
  return samples;
}

export function compileCurveLuts(curves: DevelopCurves): number[][] | undefined {
  const active = (points: CurvePoints | undefined) => points?.some(({ x, y }) => x !== y);
  const master = active(curves.rgb) ? curveSamples(curves.rgb!) : undefined;
  const channels = [curves.red, curves.green, curves.blue];
  if (!master && !channels.some(active)) return undefined;
  return channels.map((points) => {
    const channel = active(points) ? curveSamples(points!) : undefined;
    return Array.from({ length: 256 }, (_, x) => {
      const input = master?.[x] ?? x;
      if (!channel) return input / 255;
      const lo = Math.floor(input);
      const hi = Math.min(lo + 1, 255);
      return (channel[lo]! + (input - lo) * (channel[hi]! - channel[lo]!)) / 255;
    });
  });
}
