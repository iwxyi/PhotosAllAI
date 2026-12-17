import { describe, expect, it, vi } from 'vitest';
import type { CatalogAsset, CatalogAssetPage, ListCatalogAssetsInput } from '@photoallisai/contracts';
import { groupFeatures, groupOnWorker } from './catalog-group-worker';
import { CatalogGroupingService } from './catalog-grouping-service';

describe('catalog grouping', () => {
  it('joins adjacent captures from one device and leaves the other device separate', () => {
    expect(groupFeatures([
      { device: 'body-a', time: 1_800 },
      { device: 'body-b', time: 900 },
      { device: 'body-a', time: 900 },
      null,
      { device: 'body-a', time: 0 },
      { device: 'body-a', time: 2_801 }
    ], 1_000)).toEqual([[4, 2, 0]]);
  });

  it('joins the entire similarity chain in the worker, with exact-distance checks', async () => {
    const values = ['0000000000000000', '000000000000000f', '00000000000000ff', 'ffffffffffffffff', '0000000000000000'];
    await expect(groupOnWorker(values, 0, new AbortController().signal)).resolves.toEqual([[0, 1, 2, 4]]);
  });

  it('groups across catalog pages and reuses source features on later scans', async () => {
    const assets = Array.from({ length: 251 }, (_, index) => ({
      id: String(index), modifiedAt: 50, sizeBytes: 20, format: 'JPG', offline: false
    } as CatalogAsset));
    const read = async (input: ListCatalogAssetsInput): Promise<CatalogAssetPage> => {
      if (input.assetIds) return { items: assets.filter((asset) => input.assetIds!.includes(asset.id)), totalCount: input.assetIds.length, nextCursor: null };
      return input.cursor
        ? { items: assets.slice(250), totalCount: assets.length, nextCursor: null }
        : { items: assets.slice(0, 250), totalCount: assets.length, nextCursor: { id: '249', modifiedAt: 50 } };
    };
    const raw = { id: 'raw-0', modifiedAt: 12, sizeBytes: 40 };
    const capture = vi.fn(async (id: string) => id === raw.id || id === '250' ? { device: 'body', time: id === raw.id ? 100 : 850 } : null);
    const service = new CatalogGroupingService(':memory:', read, capture, (ids) => ids.map((id) => id === '0' ? raw : null), async () => undefined);
    try {
      const first = await service.start(1, 'first', {}, 'burst', 1000);
      expect(first?.entries.slice(0, 2).map(({ asset, group, count }) => [asset.id, group, count])).toEqual([['0', 0, 2], ['250', 0, 2]]);
      expect(first?.entries[2]).toMatchObject({ group: -1, count: 249 });
      expect(first?.nextOffset).toBe(250);
      expect((await service.page(1, 'first', 250))?.entries).toMatchObject([{ asset: { id: '249' }, group: -1, count: 249 }]);
      expect(capture).not.toHaveBeenCalledWith('0');
      expect(capture).toHaveBeenCalledTimes(251);
      await service.start(1, 'second', {}, 'burst', 1000);
      expect(capture).toHaveBeenCalledTimes(251);
      expect(await service.page(1, 'first', 0)).toBeNull();
      service.invalidate([raw.id]);
      await service.start(1, 'refreshed', {}, 'burst', 1000);
      expect(capture).toHaveBeenCalledTimes(252);
      expect(capture).toHaveBeenLastCalledWith(raw.id);
    } finally {
      service.close();
    }
  });

  it('cancels a running grouping and does not publish its page', async () => {
    const read = vi.fn(async (): Promise<CatalogAssetPage> => ({ items: [], totalCount: 0, nextCursor: null }));
    const service = new CatalogGroupingService(':memory:', read, async () => null, () => [], async () => undefined);
    try {
      const pending = service.start(1, 'pending', {}, 'similar', 1000);
      service.cancel(1, 'pending');
      await expect(pending).resolves.toBeNull();
      await expect(service.page(1, 'pending', 0)).resolves.toBeNull();
    } finally {
      service.close();
    }
  });
});
