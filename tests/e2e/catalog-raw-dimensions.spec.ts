import path from 'node:path';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

const source = process.env.PHOTOALLISAI_RAW_PORTRAIT_TEST_FILE;

test.skip(!source, 'Set PHOTOALLISAI_RAW_PORTRAIT_TEST_FILE to a portrait RAW file');

test('RAW gallery uses portrait geometry after its dimensions are indexed', async () => {
  test.setTimeout(120_000);
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-raw-layout-'));
  const userData = path.join(root, 'user-data');
  const photos = path.join(root, 'photos');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await mkdir(path.join(userData, 'library'), { recursive: true });
    await mkdir(photos);
    await copyFile(source!, path.join(photos, path.basename(source!)));
    const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
    try { await catalog.importFolders([photos]); }
    finally { catalog.close(); }
    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    const page = await app.firstWindow();
    const card = page.locator('.catalog-grid .catalog-card').first();
    await expect(card).toBeVisible();
    await expect.poll(() => page.evaluate(async () => {
      const asset = (await window.desktopApi.listCatalogAssetPage({ limit: 10 })).items[0];
      return (asset?.width ?? 0) > 0 && (asset?.height ?? 0) > asset!.width!;
    })).toBe(true);
    await expect.poll(() => card.locator('.catalog-card-image').evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width / rect.height;
    })).toBeLessThan(1);
    const image = card.locator('img:not(.catalog-image-previous)');
    await expect(image).toHaveClass(/is-ready/);
    expect(await image.evaluate((element: HTMLImageElement) => element.naturalHeight)).toBeGreaterThan(await image.evaluate((element: HTMLImageElement) => element.naturalWidth));
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
});
