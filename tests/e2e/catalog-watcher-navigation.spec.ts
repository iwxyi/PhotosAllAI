import { copyFile, mkdir, mkdtemp, rename, rm, rmdir, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('reconciles external changes in the selected subtree and in another linked root', async () => {
  test.setTimeout(70_000);
  const temporary = await mkdtemp(path.join(tmpdir(), 'photoallisai-watch-navigation-'));
  const first = path.join(temporary, 'First root');
  const parent = path.join(first, 'Active parent');
  const current = path.join(parent, 'Current');
  const second = path.join(temporary, 'Other root');
  const userData = path.join(temporary, 'user-data');
  const library = path.join(userData, 'library');
  await Promise.all([mkdir(current, { recursive: true }), mkdir(second), mkdir(library, { recursive: true })]);
  const image = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
  await copyFile(image, path.join(current, 'original.jpg'));
  const catalog = new CatalogService(path.join(library, 'catalog.sqlite'));
  await catalog.importFolders([first, second]);
  catalog.close();
  const app = await electron.launch({
    args: [path.resolve('apps/desktop/out/main/index.js')],
    env: { ...process.env, PHOTOALLISAI_USER_DATA: userData }
  });
  try {
    const page = await app.firstWindow();
    const sidebar = page.getByRole('tree', { name: '关联文件夹' });
    await sidebar.getByRole('button', { name: '展开 First root' }).click();
    await sidebar.getByRole('button', { name: '展开 Active parent' }).click();
    const selected = sidebar.getByRole('treeitem', { name: /^Current/ });
    await selected.click();
    await expect(page.getByRole('option', { name: /original\.jpg/ })).toBeVisible();

    const external = path.join(second, 'From Finder');
    await mkdir(external);
    await sidebar.getByRole('button', { name: '展开 Other root' }).click({ timeout: 12_000 });
    const inserted = sidebar.getByRole('treeitem', { name: /From Finder/ });
    await expect(inserted).toBeVisible();
    await copyFile(image, path.join(external, 'outside.jpg'));
    await expect(inserted.locator('.row-count')).toHaveText('1');
    await unlink(path.join(external, 'outside.jpg'));
    await expect(inserted.locator('.row-count')).toHaveText('0');
    const empty = path.join(second, 'Empty branch');
    await mkdir(empty);
    const emptyRow = sidebar.getByRole('treeitem', { name: /Empty branch/ });
    await expect(emptyRow).toBeVisible();
    await rmdir(empty);
    await expect(emptyRow).toHaveClass(/is-missing/, { timeout: 12_000 });
    await emptyRow.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '重新关联文件夹…' })).toBeVisible();
    await page.keyboard.press('Escape');
    await mkdir(empty);
    await expect(emptyRow).not.toHaveClass(/is-missing/, { timeout: 12_000 });

    await copyFile(image, path.join(external, 'other-selection.jpg'));
    await expect(inserted.locator('.row-count')).toHaveText('1');
    await inserted.click();
    const otherPhoto = page.getByRole('option', { name: /other-selection\.jpg/ });
    await expect(otherPhoto).toBeVisible();

    const original = path.join(current, 'original.jpg');
    const replacement = path.resolve('apps/desktop/src/renderer/public/demo/coast.jpg');
    const replacementSize = (await stat(replacement)).size;
    await Promise.all([
      selected.click(),
      copyFile(image, path.join(current, 'new-inside.jpg')),
      copyFile(replacement, original)
    ]);
    const addedPhoto = page.getByRole('option', { name: /new-inside\.jpg/ });
    await expect(addedPhoto).toBeVisible({ timeout: 12_000 });
    await expect(otherPhoto).toHaveCount(0);
    const originalId = await page.getByRole('option', { name: /original\.jpg/ }).getAttribute('data-asset-id');
    expect(originalId).toBeTruthy();
    await expect.poll(() => page.evaluate(async (id) => (await window.desktopApi.listCatalogAssetPage({ assetIds: [id], limit: 1 })).items[0]?.sizeBytes, originalId!),
      { timeout: 12_000 }).toBe(replacementSize);

    await inserted.click();
    await expect(otherPhoto).toBeVisible();
    const relocated = path.join(first, 'Moved parent');
    await Promise.all([selected.click(), rename(parent, relocated)]);
    await expect(sidebar.getByRole('treeitem', { name: /Moved parent/ })).toBeVisible({ timeout: 16_000 });
    await expect(sidebar.getByRole('treeitem', { name: /Active parent/ })).toHaveCount(0, { timeout: 16_000 });
    await expect(selected).toHaveAttribute('aria-selected', 'true');
    await expect(addedPhoto).toBeVisible();
    await unlink(path.join(relocated, 'Current', 'new-inside.jpg'));
    await expect(addedPhoto).toHaveCount(0, { timeout: 12_000 });

    await inserted.click();
    await expect(otherPhoto).toBeVisible();
    await Promise.all([selected.click(), rename(path.join(relocated, 'Current'), path.join(temporary, 'Removed current'))]);
    await expect(selected).toHaveClass(/is-missing/, { timeout: 16_000 });
    await expect(selected).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('option', { name: /original\.jpg/ })).toHaveCount(0, { timeout: 12_000 });
    await expect(otherPhoto).toHaveCount(0);
    await inserted.click();
    await expect(otherPhoto).toBeVisible();
    await expect(inserted).toHaveAttribute('aria-selected', 'true');

  } finally {
    await app.close();
    await rm(temporary, { recursive: true, force: true });
  }
});
