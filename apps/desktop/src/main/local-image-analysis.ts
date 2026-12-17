import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import type { ImageCacheService } from './image-cache-service';

export type LocalImageFeatures = {
  assetId: string;
  hash: string;
  brightness: number;
  darkFraction: number;
  brightFraction: number;
  edgeEnergy: number;
  sharpness: number;
  colorfulness: number;
  technicalScore: number;
};

function features(assetId: string, pixels: Buffer): LocalImageFeatures {
  let sum = 0;
  let dark = 0;
  let bright = 0;
  let edges = 0;
  let laplacian = 0;
  let laplacianSquared = 0;
  let colorful = 0;
  const gray = new Uint8Array(72 * 64);
  const cells = new Uint32Array(9 * 8);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 72; x++) {
      const index = (y * 72 + x) * 3;
      const red = pixels[index]!;
      const green = pixels[index + 1]!;
      const blue = pixels[index + 2]!;
      const value = Math.round(red * .2126 + green * .7152 + blue * .0722);
      gray[y * 72 + x] = value;
      cells[Math.floor(y / 8) * 9 + Math.floor(x / 8)]! += value;
      sum += value;
      if (value < 20) dark++;
      if (value > 235) bright++;
      colorful += Math.max(red, green, blue) - Math.min(red, green, blue);
      if (x && y) edges += Math.abs(value - gray[y * 72 + x - 1]!) + Math.abs(value - gray[(y - 1) * 72 + x]!);
    }
  }
  let hash = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    hash = (hash << 1n) | BigInt(cells[y * 9 + x]! > cells[y * 9 + x + 1]! ? 1 : 0);
  }
  const count = 72 * 64;
  let laplacianCount = 0;
  for (let y = 1; y < 63; y++) for (let x = 1; x < 71; x++) {
    const index = y * 72 + x;
    const value = 4 * gray[index]! - gray[index - 1]! - gray[index + 1]! - gray[index - 72]! - gray[index + 72]!;
    laplacian += value;
    laplacianSquared += value * value;
    laplacianCount++;
  }
  const sharpness = Math.round(Math.max(0, laplacianSquared / laplacianCount - (laplacian / laplacianCount) ** 2));
  const brightness = Math.round(sum / count);
  const clipping = dark / count + bright / count;
  const exposureScore = Math.max(0, 100 - Math.abs(brightness - 128) * .42 - clipping * 180);
  const detailScore = Math.min(100, 25 + Math.log1p(sharpness) * 8);
  return { assetId, hash: hash.toString(16).padStart(16, '0'), brightness: Math.round(sum / count),
    darkFraction: +(dark / count).toFixed(3), brightFraction: +(bright / count).toFixed(3),
    edgeEnergy: Math.round(edges / ((72 - 1) * (64 - 1) * 2)), sharpness,
    colorfulness: Math.round(colorful / count), technicalScore: Math.round(exposureScore * .55 + detailScore * .45) };
}

export function hashDistance(first: string, second: string): number {
  let value = BigInt(`0x${first}`) ^ BigInt(`0x${second}`);
  let count = 0;
  while (value) { count++; value &= value - 1n; }
  return count;
}

export class LocalImageAnalysis {
  private readonly cache = new Map<string, LocalImageFeatures>();
  private cacheVersion = 0;
  private readonly scans = new Map<string, { groups: string[][]; unavailable: string[]; processed: number }>();
  constructor(private readonly images: Pick<ImageCacheService, 'getOrCreate'>) {}

  clearFeatureCache(): void {
    this.cacheVersion += 1;
    this.cache.clear();
  }

  async inspect(assetIds: string[], signal?: AbortSignal): Promise<{ items: LocalImageFeatures[]; unavailable: string[] }> {
    const version = this.cacheVersion;
    const items: LocalImageFeatures[] = [];
    const unavailable: string[] = [];
    for (const assetId of [...new Set(assetIds)]) {
      signal?.throwIfAborted();
      try {
        const path = await this.images.getOrCreate(assetId, 'thumbnail', undefined, 'background', signal);
        if (!path) { unavailable.push(assetId); continue; }
        let item = this.cache.get(path);
        if (!item) {
          const { data } = await sharp(path).rotate().resize(72, 64, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
          item = features(assetId, data);
          if (version === this.cacheVersion) this.cache.set(path, item);
          if (this.cache.size > 10_000) this.cache.delete(this.cache.keys().next().value!);
        }
        items.push({ ...item, assetId });
      } catch (error) {
        if (signal?.aborted) throw error;
        unavailable.push(assetId);
      }
    }
    return { items, unavailable };
  }

  async scanSimilar(assetIds: string[], signal?: AbortSignal, maxDistance = 4): Promise<{ scanId: string; processed: number; unavailable: number; groupCount: number; groups: string[][]; groupSizes: number[]; offset: number; nextOffset: number | null }> {
    const unique = [...new Set(assetIds)];
    const items: LocalImageFeatures[] = [];
    const unavailable: string[] = [];
    for (let offset = 0; offset < unique.length; offset += 8) {
      signal?.throwIfAborted();
      const page = await Promise.all(unique.slice(offset, offset + 8).map((id) => this.inspect([id], signal)));
      for (const result of page) { items.push(...result.items); unavailable.push(...result.unavailable); }
    }
    const parent = items.map((_, index) => index);
    const find = (index: number): number => parent[index] === index ? index : (parent[index] = find(parent[index]!));
    const join = (left: number, right: number) => { parent[find(right)] = find(left); };
    const representatives = new Map<string, number>();
    const uniqueItems: Array<{ hash: string; index: number }> = [];
    items.forEach((item, index) => {
      const representative = representatives.get(item.hash);
      if (representative === undefined) {
        representatives.set(item.hash, index);
        uniqueItems.push({ hash: item.hash, index });
      } else join(representative, index);
    });
    // With k+1 disjoint bands, hashes within Hamming distance k share one exact band.
    const bandCount = maxDistance + 1;
    const buckets = Array.from({ length: bandCount }, () => new Map<number, number[]>());
    for (const [position, { hash, index }] of uniqueItems.entries()) {
      signal?.throwIfAborted();
      if (maxDistance === 0) break;
      const value = BigInt(`0x${hash}`);
      const candidates = new Set<number>();
      let shift = 0;
      for (let band = 0; band < bandCount; band++) {
        const bits = Math.floor(64 / bandCount) + (band < 64 % bandCount ? 1 : 0);
        const key = Number((value >> BigInt(shift)) & ((1n << BigInt(bits)) - 1n));
        const bucket = buckets[band]!.get(key) ?? [];
        bucket.forEach((candidate) => candidates.add(candidate));
        bucket.push(index);
        buckets[band]!.set(key, bucket);
        shift += bits;
      }
      for (const candidate of candidates) {
        if (hashDistance(hash, items[candidate]!.hash) <= maxDistance) join(index, candidate);
      }
      if (position % 64 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    }
    const grouped = new Map<number, string[]>();
    items.forEach((item, index) => {
      const key = find(index);
      const group = grouped.get(key);
      if (group) group.push(item.assetId);
      else grouped.set(key, [item.assetId]);
    });
    const groups = [...grouped.values()].filter((group) => group.length > 1).sort((a, b) => b.length - a.length);
    const scanId = randomUUID();
    this.scans.set(scanId, { groups, unavailable, processed: items.length });
    if (this.scans.size > 3) this.scans.delete(this.scans.keys().next().value!);
    return { scanId, processed: items.length, unavailable: unavailable.length, groupCount: groups.length,
      groups: groups.slice(0, 10).map((group) => group.slice(0, 20)), groupSizes: groups.slice(0, 10).map((group) => group.length),
      offset: 0, nextOffset: groups.length > 10 ? 10 : null };
  }

  scanPage(scanId: string, offset: number): { groups: string[][]; groupSizes: number[]; offset: number; nextOffset: number | null; groupCount: number; unavailable: number; processed: number } {
    const scan = this.scans.get(scanId);
    if (!scan) throw new Error('相似检索结果已过期，请重新扫描');
    const groups = scan.groups.slice(offset, offset + 10);
    return { groups: groups.map((group) => group.slice(0, 20)), groupSizes: groups.map((group) => group.length), offset,
      nextOffset: offset + groups.length < scan.groups.length ? offset + groups.length : null,
      groupCount: scan.groups.length, unavailable: scan.unavailable.length, processed: scan.processed };
  }

  scanUnavailable(scanId: string, offset: number): { assetIds: string[]; total: number; nextOffset: number | null } {
    const scan = this.scans.get(scanId);
    if (!scan) throw new Error('相似检索结果已过期，请重新扫描');
    const assetIds = scan.unavailable.slice(offset, offset + 100);
    return { assetIds, total: scan.unavailable.length,
      nextOffset: offset + assetIds.length < scan.unavailable.length ? offset + assetIds.length : null };
  }

  scanMembers(scanId: string, groupIndex: number, offset: number): { assetIds: string[]; groupIndex: number; total: number; nextOffset: number | null } {
    const group = this.scans.get(scanId)?.groups[groupIndex];
    if (!group) throw new Error('相似分组已过期或不存在，请重新扫描');
    const assetIds = group.slice(offset, offset + 100);
    return { assetIds, groupIndex, total: group.length, nextOffset: offset + assetIds.length < group.length ? offset + assetIds.length : null };
  }

  async rankCandidates(assetIds: string[], count: number, signal?: AbortSignal): Promise<{ requested: number; processed: number; unavailable: number; candidates: LocalImageFeatures[] }> {
    const unique = [...new Set(assetIds)];
    const items: LocalImageFeatures[] = [];
    const unavailable: string[] = [];
    for (let offset = 0; offset < unique.length; offset += 200) {
      signal?.throwIfAborted();
      const report = await this.inspect(unique.slice(offset, offset + 200), signal);
      items.push(...report.items);
      unavailable.push(...report.unavailable);
    }
    const chosen: LocalImageFeatures[] = [];
    const remaining = [...items].sort((a, b) => b.technicalScore - a.technicalScore || b.sharpness - a.sharpness);
    while (remaining.length && chosen.length < count) {
      signal?.throwIfAborted();
      let bestIndex = 0;
      let bestScore = -Infinity;
      for (let index = 0; index < remaining.length; index++) {
        const candidate = remaining[index]!;
        const isNearDuplicate = chosen.some((prior) => hashDistance(candidate.hash, prior.hash) <= 8);
        const score = isNearDuplicate ? -Infinity : candidate.technicalScore;
        if (score > bestScore) { bestScore = score; bestIndex = index; }
      }
      if (!Number.isFinite(bestScore)) break;
      chosen.push(remaining.splice(bestIndex, 1)[0]!);
    }
    return { requested: unique.length, processed: items.length, unavailable: unavailable.length, candidates: chosen };
  }
}
