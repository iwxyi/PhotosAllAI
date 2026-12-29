import { copyFile, mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('gallery groups the paired capture once and switches between bursts and similar photos', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-relation-groups-'));
  const directory = path.join(root, 'photos');
  const userData = path.join(root, 'user-data');
  const library = path.join(userData, 'library');
  await mkdir(library, { recursive: true });
  await mkdir(directory);
  const demo = path.resolve('apps/desktop/src/renderer/public/demo');
  const files = [
    { name: 'A.JPG', image: 'mountain.jpg', time: 1_000 },
    { name: 'A.CR3', image: 'mountain.jpg', time: 1_000 },
    { name: 'B.JPG', image: 'mountain.jpg', time: 1_750 },
    { name: 'C.JPG', image: 'city.jpg', time: 6_000 },
    { name: 'D.JPG', image: 'city.jpg', time: 6_750 },
    { name: 'E.JPG', image: 'forest.jpg', time: 9_000 }
  ];
  const catalog = new CatalogService(path.join(library, 'catalog.sqlite'));
  let jpegId = '';
  const cache = new DatabaseSync(path.join(library, 'grouping-cache.sqlite'));
  try {
    for (const { name, image, time } of files) {
      const file = path.join(directory, name);
      await copyFile(path.join(demo, image), file);
      const timestamp = new Date(Date.UTC(2026, 0, 1) + time);
      await utimes(file, timestamp, timestamp);
    }
    await writeFile(path.join(directory, 'A.xmp'), '<x:xmpmeta xmlns:x="adobe:ns:meta/"/>');
    await catalog.importFolders([directory]);
    cache.exec('CREATE TABLE group_features (id TEXT, mode TEXT, size INTEGER, modified INTEGER, value TEXT, PRIMARY KEY (id, mode)) WITHOUT ROWID');
    const insert = cache.prepare('INSERT INTO group_features VALUES (?, ?, ?, ?, ?)');
    for (const asset of catalog.listAssets()) {
      if (asset.fileName === 'A.JPG') jpegId = asset.id;
      const info = await stat(path.join(directory, asset.fileName));
      const time = files.find(({ name }) => name === asset.fileName)!.time;
      catalog.saveExifDetails(asset.id, { path: path.join(directory, asset.fileName), sizeBytes: info.size, modifiedAt: info.mtimeMs, width: 1000, height: 667 });
      insert.run(asset.id, 'capture-v1', asset.sizeBytes, asset.modifiedAt, JSON.stringify({ device: 'camera-1', time }));
    }
  } finally {
    cache.close();
    catalog.close();
  }

  const app = await electron.launch({
    args: [path.resolve('apps/desktop/out/main/index.js')],
    env: { ...process.env, PHOTOALLISAI_USER_DATA: userData }
  });
  try {
    const page = await app.firstWindow();
    const gallery = page.locator('.catalog-grid');
    const headings = gallery.locator('.catalog-group-heading');
    const openOptions = () => page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await expect(gallery.locator('.catalog-card')).toHaveCount(5);
    const toolbar = page.getByRole('group', { name: '图库工具栏', exact: true });
    const button = (label: string) => toolbar.getByRole('button', { name: `按${label}分组`, exact: true });
    await openOptions();
    await page.getByRole('button', { name: '菜单中按连拍分组', exact: true }).click();
    await expect(headings).toHaveText([/连拍 1.*2 张/, /连拍 2.*2 张/, /非连拍.*1 张/]);
    await openOptions();
    for (const label of ['连拍', '相似图', '文件夹', '媒体类型']) {
      await page.getByRole('checkbox', { name: `分组:${label === '媒体类型' ? '媒体' : label}`, exact: true }).check();
    }
    await page.getByRole('checkbox', { name: '排序', exact: true }).check();
    await page.getByRole('checkbox', { name: '视图', exact: true }).check();
    await expect(page.getByRole('button', { name: '拖动排序分组:相似图', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await button('相似图').click();
    await expect(button('连拍')).toHaveAttribute('aria-pressed', 'false');
    await expect(headings).toHaveText([/相似图 1.*2 张/, /相似图 2.*2 张/, /其他.*1 张/]);
    await page.getByRole('combobox', { name: '图库排序' }).selectOption('modifiedAt');
    const photos = gallery.locator('.catalog-card strong');
    await expect(photos).toHaveText(['A.JPG', 'B.JPG', 'C.JPG', 'D.JPG', 'E.JPG']);
    await page.getByRole('button', { name: '图库排序：正序，点击切换' }).click();
    await expect(photos).toHaveText(['D.JPG', 'C.JPG', 'B.JPG', 'A.JPG', 'E.JPG']);
    await button('文件夹').click();
    await button('媒体类型').click();
    await expect(button('文件夹')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('媒体类型')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('相似图')).toHaveAttribute('aria-pressed', 'false');
    await button('连拍').click();
    await expect(button('文件夹')).toHaveAttribute('aria-pressed', 'false');
    await expect(button('媒体类型')).toHaveAttribute('aria-pressed', 'false');
    await expect(headings).toHaveText([/连拍 1.*2 张/, /连拍 2.*2 张/, /非连拍.*1 张/]);
    for (const view of ['瀑布流视图', '网格视图', '列表视图', '等高瀑布流']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      const galleryView = page.locator('.catalog-grid, .catalog-list-view');
      const toggles = galleryView.locator('.catalog-group-heading button');
      const cards = galleryView.locator('[data-asset-id]');
      await expect(cards).toHaveCount(5);
      for (const toggle of await toggles.all()) await toggle.click();
      await expect(cards).toHaveCount(0);
      await expect(toggles).toHaveCount(3);
      await expect(toggles.first()).toHaveAttribute('aria-expanded', 'false');
      await expect(toggles.first()).toHaveText(/连拍 1.*2 张/);
      for (const toggle of await toggles.all()) await toggle.click();
      await expect(cards).toHaveCount(5);
    }
    await headings.first().getByRole('button').click();
    await expect(gallery.locator('.catalog-card')).toHaveCount(3);
    await gallery.locator('.catalog-card').first().dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    await expect(viewer).toBeVisible();
    const strip = viewer.locator('.filmstrip');
    await expect(strip.getByRole('option')).toHaveCount(5);
    await expect(strip.locator('.filmstrip-group-divider')).toHaveCount(2);
    await expect(page.getByText(/已复制.*当前显示的文件/)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(headings.first().getByRole('button')).toHaveAttribute('aria-expanded', 'false');
    await button('连拍').click();
    await expect(headings).toHaveCount(0);
    await expect(gallery.locator('.catalog-card')).toHaveCount(5);
    await page.evaluate(() => localStorage.setItem('photoallisai.viewer-version-target', 'raw'));
    await gallery.locator(`.catalog-card[data-asset-id="${jpegId}"]`).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /加入 AI 批量修图/ }).click();
    const queue = page.locator('.batch-queue-item[data-workflow-asset-id]');
    await expect(queue).toHaveCount(1);
    await expect(queue.locator('.batch-queue-file strong')).toHaveText('A.CR3');
    const renamed = await page.evaluate((assetId) => window.desktopApi.renameCatalogAsset({ assetId, fileName: 'Renamed.JPG' }), jpegId);
    expect(renamed.status).toBe('completed');
    expect((await readdir(directory)).sort()).toEqual(['B.JPG', 'C.JPG', 'D.JPG', 'E.JPG', 'Renamed.CR3', 'Renamed.JPG', 'Renamed.xmp']);
    const undone = await page.evaluate((operationId) => window.desktopApi.undoFileOperation({ operationId }), renamed.operationId);
    expect(undone.status).toBe('completed');
    expect((await readdir(directory)).sort()).toEqual(['A.CR3', 'A.JPG', 'A.xmp', 'B.JPG', 'C.JPG', 'D.JPG', 'E.JPG']);

  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
