import { appendFile, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

test('browses a new folder before the import result and continues using it after completion', async () => {
  test.setTimeout(45_000);
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-cold-import-'));
  const source = path.join(root, 'Fresh photos');
  await mkdir(source);
  const fixture = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
  await Promise.all(Array.from({ length: 130 }, (_, index) => copyFile(fixture, path.join(source, `photo-${index}.jpg`))));
  const app = await electron.launch({
    args: [path.resolve('apps/desktop/out/main/index.js')],
    env: { ...process.env, PHOTOALLISAI_USER_DATA: path.join(root, 'user-data') }
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, directory) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory], bookmarks: [] });
      const { Worker } = process.getBuiltinModule('node:worker_threads') as typeof import('node:worker_threads');
      const emit = Worker.prototype.emit;
      const state = process as typeof process & { finishImport?: () => void };
      let held: { worker: InstanceType<typeof Worker>; deliver: () => void } | undefined;
      Worker.prototype.emit = function (name: string | symbol, ...args: unknown[]) {
        const message = args[0] as { type?: string; importedCount?: number } | undefined;
        if (name === 'message' && message?.type === 'done' && message.importedCount !== undefined) {
          const listeners = this.listeners('message');
          held = { worker: this, deliver: () => { for (const listener of listeners) listener.apply(this, args); } };
          return true;
        }
        if (name === 'exit' && held?.worker === this) return true;
        return emit.call(this, name, ...args);
      };
      state.finishImport = () => {
        Worker.prototype.emit = emit;
        held?.deliver();
      };
    }, source);
    await page.getByRole('button', { name: '添加关联文件夹' }).click();
    await expect(page.getByText(/正在索引文件/)).toBeVisible();
    await expect(page.locator('.catalog-card').first()).toBeVisible();
    await expect(page.locator('.catalog-card img.is-ready').first()).toBeVisible();
    await expect(page.getByRole('treeitem', { name: /Fresh photos/ })).toBeVisible();
    const firstCard = page.locator('.catalog-card').first();
    const id = (await firstCard.getAttribute('data-asset-id'))!;
    await firstCard.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '重命名…' })).toBeDisabled();
    await expect(page.getByText('此照片正在导入，完成后可编辑。')).toBeVisible();
    const duringImport = await page.evaluate(async (assetId) => {
      try {
        await window.desktopApi.renameCatalogAsset({ assetId, fileName: 'blocked.jpg' });
        return '';
      } catch (error) { return String(error); }
    }, id);
    expect(duringImport).toContain('请等导入完成后再编辑');
    await page.keyboard.press('Escape');
    await page.locator('.catalog-card').first().dblclick();
    await expect(page.getByRole('region', { name: '看图', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await app.evaluate(() => (process as typeof process & { finishImport?: () => void }).finishImport?.());
    await expect(page.getByText(/正在索引文件/)).toHaveCount(0);
    await expect(page.locator('.catalog-main')).toHaveAttribute('data-loaded-count', '130');
    await firstCard.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '重命名…' })).toBeEnabled();
    const renamed = await page.evaluate((assetId) => window.desktopApi.renameCatalogAsset({ assetId, fileName: 'unlocked.jpg' }), id);
    expect(renamed.status).toBe('completed');

    const existingId = await page.evaluate(async () => (await window.desktopApi.listCatalogAssetPage({ query: 'photo-10.jpg' })).items[0]!.id);
    const incoming = 'External capture';
    const photo = await readFile(fixture);
    // Write directly to disk, outside the app's import path, as Finder would.
    await writeFile(path.join(source, `${incoming}.CR3`), photo);
    let rawId = '';
    await expect.poll(async () => {
      const results = await page.evaluate((query) => window.desktopApi.listCatalogAssetPage({ query }), incoming);
      rawId = results.items.find((asset) => asset.format.toUpperCase() === 'CR3')?.id ?? '';
      return rawId;
    }).not.toBe('');
    expect(await page.evaluate((ids) => window.desktopApi.isCatalogEditLocked(ids), [rawId])).toBe(true);
    expect(await page.evaluate((ids) => window.desktopApi.isCatalogEditLocked(ids), [existingId])).toBe(false);
    // Leave a deliberate gap longer than the ordinary five-second settle window.
    await new Promise((resolve) => setTimeout(resolve, 5_200));
    expect(await page.evaluate((ids) => window.desktopApi.isCatalogEditLocked(ids), [rawId])).toBe(true);
    const jpeg = path.join(source, `${incoming}.jpg`);
    await writeFile(jpeg, photo.subarray(0, 512));
    await appendFile(jpeg, photo.subarray(512));
    await expect.poll(() => page.evaluate((ids) => window.desktopApi.isCatalogEditLocked(ids), [rawId]), { timeout: 15000 }).toBe(false);
    const results = await page.evaluate((query) => window.desktopApi.listCatalogAssetPage({ query }), incoming);
    const preview = results.items.find((asset) => asset.fileName.endsWith('.jpg'));
    expect(preview).toBeDefined();
    const report = await page.evaluate((assetId) => window.desktopApi.renameCatalogAsset({ assetId, fileName: 'External renamed.jpg' }), preview!.id);
    expect(report.status).toBe('completed');
    expect(await readdir(source)).toEqual(expect.arrayContaining(['External renamed.CR3', 'External renamed.jpg']));


  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
