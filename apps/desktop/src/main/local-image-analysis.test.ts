import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { hashDistance, LocalImageAnalysis } from './local-image-analysis';

describe('local image analysis', () => {
  it('computes reusable image metrics without reading source originals', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'local-image-analysis-'));
    try {
      const dark = join(directory, 'dark.jpg');
      const bright = join(directory, 'bright.jpg');
      await sharp({ create: { width: 120, height: 120, channels: 3, background: '#090909' } }).jpeg().toFile(dark);
      await sharp({ create: { width: 120, height: 120, channels: 3, background: '#fafafa' } }).jpeg().toFile(bright);
      const getOrCreate = vi.fn(async (id: string) => ({ dark, duplicate: dark, bright }[id] ?? null));
      const analyzer = new LocalImageAnalysis({ getOrCreate } as never);
      const result = await analyzer.inspect(['dark', 'duplicate', 'bright', 'missing']);
      expect(result.unavailable).toEqual(['missing']);
      expect(result.items).toHaveLength(3);
      expect(result.items[0]?.darkFraction).toBeGreaterThan(.9);
      expect(result.items[2]?.brightFraction).toBeGreaterThan(.9);
      expect(hashDistance(result.items[0]!.hash, result.items[1]!.hash)).toBe(0);
      await analyzer.inspect(['dark']);
      expect(getOrCreate).toHaveBeenCalledTimes(5);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('counts changed bits in perceptual hashes', () => {
    expect(hashDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hashDistance('abcdef0123456789', 'abcdef0123456789')).toBe(0);
  });

  it('finds one repeated-image cluster across a thousand records', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'local-image-analysis-large-'));
    try {
      const image = join(directory, 'repeat.jpg');
      await sharp({ create: { width: 180, height: 120, channels: 3, background: '#62849a' } }).jpeg().toFile(image);
      const analyzer = new LocalImageAnalysis({ getOrCreate: async () => image } as never);
      const ids = Array.from({ length: 1000 }, (_, index) => `asset-${index}`);
      const scan = await analyzer.scanSimilar(ids);
      expect(scan).toMatchObject({ processed: 1000, unavailable: 0, groupCount: 1, nextOffset: null });
      expect(scan.groups[0]).toHaveLength(20);
      expect(scan.groupSizes).toEqual([1000]);
      const members: string[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const page = analyzer.scanMembers(scan.scanId, 0, offset);
        members.push(...page.assetIds);
        offset = page.nextOffset;
      }
      expect(members).toEqual(ids);
      const candidates = await analyzer.rankCandidates(ids, 10);
      expect(candidates).toMatchObject({ requested: 1000, processed: 1000, candidates: expect.any(Array) });
      expect(candidates.candidates).toHaveLength(1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
