import path from 'node:path';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

const photoFixture = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');

test('creates and edits a smart collection with a selected directory and condition', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photo-smart-editor-'));
  const userData = path.join(root, 'user-data');
  const source = path.join(root, 'photos');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(path.join(source, 'A'), { recursive: true });
  await mkdir(path.join(source, 'B'), { recursive: true });
  await copyFile(photoFixture, path.join(source, 'A', 'keep.jpg'));
  await copyFile(photoFixture, path.join(source, 'B', 'other.jpg'));
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([source]);
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    const allPhotos = page.locator('.smart-collection-row').first().getByRole('button', { name: /所有照片/ });
    await expect(allPhotos).toBeVisible();
    await expect(allPhotos).toHaveClass(/is-active/);
    await page.getByRole('button', { name: '创建智能集合' }).click();
    const dialog = page.getByRole('dialog', { name: '创建智能集合' });
    await dialog.getByRole('textbox', { name: '名称' }).fill('待交付');
    await dialog.getByRole('checkbox', { name: '所有照片' }).uncheck();
    await dialog.getByRole('checkbox', { name: 'A' }).check();
    await dialog.getByRole('button', { name: '添加条件' }).click();
    await dialog.getByRole('combobox', { name: '条件 1 字段' }).selectOption('fileName');
    await dialog.getByRole('combobox', { name: '条件 1 运算' }).selectOption('contains');
    await dialog.getByRole('textbox', { name: '条件 1 值' }).fill('keep');
    await page.screenshot({ path: 'test-results/smart-collection-editor.png', animations: 'disabled' });
    await dialog.getByRole('button', { name: '保存集合' }).click();
    await expect(page.getByRole('button', { name: /待交付 1/ })).toBeVisible();
    await expect(page.locator('.catalog-card')).toHaveCount(1);
    await expect(allPhotos).not.toHaveClass(/is-active/);
    await allPhotos.click();
    await expect(page.locator('.catalog-card')).toHaveCount(2);
    await expect(allPhotos).toHaveClass(/is-active/);
    await page.getByRole('button', { name: /待交付 1/ }).click();
    await page.getByRole('button', { name: /待交付 1/ }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: '编辑智能集合…' }).click();
    const editor = page.getByRole('dialog', { name: '编辑智能集合' });
    await expect(editor.getByRole('checkbox', { name: 'A' })).toBeChecked();
    await editor.getByRole('textbox', { name: '名称' }).fill('精选交付');
    await editor.getByRole('button', { name: '保存集合' }).click();
    await expect(page.getByRole('button', { name: /精选交付 1/ })).toBeVisible();
    await page.getByRole('button', { name: /精选交付 1/ }).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '删除智能集合…' })).toBeVisible();
    await page.keyboard.press('Escape');
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test('selects a whole scope and disables its children', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photo-smart-scope-'));
  const userData = path.join(root, 'user-data');
  const source = path.join(root, 'photos');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(path.join(source, 'child'), { recursive: true });
  await copyFile(photoFixture, path.join(source, 'child', 'one.jpg'));
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([source]);
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: '创建智能集合' }).click();
    const dialog = page.getByRole('dialog', { name: '创建智能集合' });
    await dialog.getByRole('checkbox', { name: '所有照片' }).uncheck();
    await dialog.getByRole('checkbox', { name: /关联文件夹/ }).check();
    await expect(dialog.getByRole('checkbox', { name: /photos/ })).toBeDisabled();
    await expect(dialog.getByRole('checkbox', { name: 'child' })).toBeDisabled();
    await dialog.getByRole('checkbox', { name: /关联文件夹/ }).uncheck();
    await dialog.getByRole('checkbox', { name: /photos/ }).check();
    await expect(dialog.getByRole('checkbox', { name: 'child' })).toBeDisabled();
    await dialog.getByRole('checkbox', { name: /photos/ }).uncheck();
    await dialog.getByRole('button', { name: '添加条件' }).click();
    await dialog.getByRole('combobox', { name: '条件 1 字段' }).selectOption('fileName');
    await dialog.getByRole('combobox', { name: '条件 1 运算' }).selectOption('regex');
    await expect(dialog.getByRole('textbox', { name: '条件 1 值' })).toBeVisible();
    await dialog.getByRole('combobox', { name: '条件 1 运算' }).selectOption('isSet');
    await expect(dialog.getByRole('button', { name: '删除条件 1' })).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: '条件 1 值' })).toHaveCount(0);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});
