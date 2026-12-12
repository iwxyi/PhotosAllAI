import { randomUUID } from 'node:crypto';
import { performanceSampleSchema, type PerformanceSample } from '@photoallisai/contracts';

const recentSamples: PerformanceSample[] = [];

export function addPerformanceSample(raw: unknown): void {
  const sample = performanceSampleSchema.safeParse(raw);
  if (!sample.success) return;
  if (recentSamples.length === 64) recentSamples.shift();
  recentSamples.push(sample.data);
}

export function recordPerformanceElapsed(phase: PerformanceSample['phase'], started: number, id: string = randomUUID()): void {
  addPerformanceSample({ id, phase, elapsedMs: performance.now() - started, at: Date.now() });
}

export function recentPerformance(): readonly PerformanceSample[] {
  return recentSamples.slice();
}
