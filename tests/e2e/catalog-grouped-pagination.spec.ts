import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron, expect, test } from '@playwright/test';
import { naturalSortKey } from '../../packages/domain/src/natural-sort';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('grouped gallery loads visible pages without collecting the entire folder', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-grouped-pages-'));
  const userData = path.join(root, 'user-data');
  const library = path.join(userData, 'library');
  await mkdir(library, { recursive: true });
  const databasePath = path.join(library, 'catalog.sqlite');
  new CatalogService(databasePath).close();
  const database = new DatabaseSync(databasePath);
  database.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, 1)')
    .run('grouped-root', '/fixture/grouped', 'Grouped');
  const insert = database.prepare(`INSERT INTO assets
    (id, folder_id, path, file_name, name_sort_key, extension, size_bytes, modified_at, imported_at)
    VALUES (?, 'grouped-root', ?, ?, ?, '.jpg', 1, ?, 1)`);
  const dimensions = database.prepare(`INSERT INTO asset_exif
    (asset_id, source_size, source_modified_at, width, height, dimension_version)
    VALUES (?, 1, ?, 1200, 800, 1)`);
  database.exec('BEGIN IMMEDIATE');
  for (let index = 0; index < 5_000; index += 1) {
    const id = `grouped-${index}`;
    const name = `PHOTO_${String(index).padStart(4, '0')}.jpg`;
    const modifiedAt = Date.UTC(2020, 0, 1);
    insert.run(id, `/fixture/grouped/${name}`, name, naturalSortKey(name), modifiedAt);
    dimensions.run(id, modifiedAt);
  }
  database.exec('COMMIT');
  database.close();

  const app = await electron.launch({
    args: [path.resolve('apps/desktop/out/main/index.js')],
    env: { ...process.env, PHOTOALLISAI_USER_DATA: userData }
  });
  try {
    const page = await app.firstWindow();
    const gallery = page.locator('.catalog-grid');
    await expect(gallery).toBeVisible();
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await page.getByRole('checkbox', { name: '分组:月份', exact: true }).check();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '按月份分组', exact: true }).click();
    const started = performance.now();
    await page.getByRole('treeitem', { name: /Grouped/ }).click();
    await expect(page.locator('.catalog-toolbar-count')).toContainText('5000 张');
    await expect.poll(() => page.evaluate(async () => {
      const { recentPerformance } = await window.desktopApi.getDiagnosticSnapshot();
      return recentPerformance?.some((sample) => sample.phase === 'catalog-count'
        && recentPerformance.some((entry) => entry.id === sample.id && entry.phase === 'catalog-first-card'));
    })).toBe(true);
    await expect(gallery.locator('.catalog-card').first()).toBeVisible();
    console.info(`5,000-photo grouped folder first cards: ${Math.round(performance.now() - started)} ms`);
    await expect.poll(async () => Number(await gallery.getAttribute('data-loaded-count'))).toBe(1_200);
    await page.waitForTimeout(1_000);
    expect(Number(await gallery.getAttribute('data-loaded-count'))).toBe(1_200);
    await gallery.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect.poll(async () => Number(await gallery.getAttribute('data-loaded-count'))).toBeGreaterThan(1_200);
    const loaded = Number(await gallery.getAttribute('data-loaded-count'));
    await page.getByRole('button', { name: '按月份分组', exact: true }).click();
    await expect(gallery).not.toHaveClass(/is-grouped/);
    expect(Number(await gallery.getAttribute('data-loaded-count'))).toBeGreaterThanOrEqual(loaded);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
