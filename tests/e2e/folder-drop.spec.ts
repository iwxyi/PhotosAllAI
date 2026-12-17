import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';

import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

let app: ElectronApplication;
let page: Page;
let testRoot: string;
let sourceDirectory: string;
let targetDirectory: string;

test.beforeAll(async () => {
  testRoot = await mkdtemp(path.join(tmpdir(), 'photoallisai-folder-drop-'));
  const sourceLink = path.join(testRoot, 'source');
  const targetLink = path.join(testRoot, 'target');
  const libraryDirectory = path.join(testRoot, 'user-data', 'library');
  await Promise.all([mkdir(sourceLink), mkdir(targetLink), mkdir(libraryDirectory, { recursive: true })]);
  [sourceDirectory, targetDirectory] = await Promise.all([realpath(sourceLink), realpath(targetLink)]);
  const fixture = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
  await Promise.all([
    copyFile(fixture, path.join(sourceDirectory, 'MOVE.jpg')),
    writeFile(path.join(sourceDirectory, 'MOVE.NEF'), 'RAW drag fixture'),
    copyFile(fixture, path.join(sourceDirectory, 'COPY.jpg'))
  ]);
  const catalog = new CatalogService(path.join(libraryDirectory, 'catalog.sqlite'));
  await catalog.importFolders([sourceDirectory, targetDirectory]);
  catalog.close();
  app = await electron.launch({
    args: [path.resolve('apps/desktop/out/main/index.js')],
    env: { ...process.env, PHOTOALLISAI_USER_DATA: path.join(testRoot, 'user-data') }
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
});

test.afterAll(async () => {
  if (app) await app.close();
  if (testRoot) await rm(testRoot, { recursive: true, force: true });
});

// CDP drives Chromium's mouse, while the OS needs a native mouse-up to
// complete a system drag. Capture startDrag after main resolves the real paths.
test.beforeEach(async () => {
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents;
    const state = process as typeof process & { draggedFiles?: string[] };
    delete state.draggedFiles;
    contents.startDrag = ({ files }) => { state.draggedFiles = files; };
  });
});

const draggedFiles = () => app.evaluate(() => (process as typeof process & { draggedFiles?: string[] }).draggedFiles);

async function dropNativeFiles(card: Locator, target: Locator, files: string[], copy = false) {
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.id = 'test-drag-files';
    input.hidden = true;
    document.body.append(input);
  });
  await page.locator('#test-drag-files').setInputFiles(files);
  await card.evaluate((element) => {
    element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
  });
  await expect.poll(draggedFiles).toEqual(files);
  await target.evaluate((element, ctrlKey) => {
    const input = document.querySelector<HTMLInputElement>('#test-drag-files')!;
    const transfer = new DataTransfer();
    for (const file of input.files!) transfer.items.add(file);
    input.remove();
    element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, ctrlKey, dataTransfer: transfer }));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, ctrlKey, dataTransfer: transfer }));
  }, copy);
}

test('starts a native drag with the selected files and leaves paired RAWs out of the payload', async () => {
  await page.getByRole('treeitem', { name: /source/ }).click();
  const card = page.getByRole('option', { name: /MOVE.jpg/ });
  await card.click();
  await page.getByRole('option', { name: /COPY.jpg/ }).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.catalog-card[aria-selected="true"]')).toHaveCount(2);
  const bounds = (await card.boundingBox())!;
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 25, y + 25, { steps: 5 });
  await expect.poll(async () => (await draggedFiles())?.sort()).toEqual(['COPY.jpg', 'MOVE.jpg'].map((name) => path.join(sourceDirectory, name)));
  await page.mouse.up();
  const target = page.getByRole('treeitem', { name: /target/ });
  await target.click({ timeout: 3_000 });
  await expect(target).toHaveAttribute('aria-selected', 'true');
});

test('moves the catalog RAW pair with its JPEG and supports modifier copy', async () => {
  await page.getByRole('treeitem', { name: /source/ }).click();
  const target = page.getByRole('treeitem', { name: /target/ });
  await dropNativeFiles(page.getByRole('option', { name: /MOVE.jpg/ }), target, [path.join(sourceDirectory, 'MOVE.jpg')]);
  await expect(page.locator('.global-navigation-notice')).toContainText('已移动 2 个文件');
  expect(await readFile(path.join(targetDirectory, 'MOVE.jpg'))).not.toHaveLength(0);
  expect(await readFile(path.join(targetDirectory, 'MOVE.NEF'), 'utf8')).toBe('RAW drag fixture');
  await expect(stat(path.join(sourceDirectory, 'MOVE.jpg'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(stat(path.join(sourceDirectory, 'MOVE.NEF'))).rejects.toMatchObject({ code: 'ENOENT' });

  await page.getByRole('button', { name: /所有照片/ }).click();
  await dropNativeFiles(page.getByRole('option', { name: /COPY.jpg/ }), target, [path.join(sourceDirectory, 'COPY.jpg')], true);
  await expect(page.locator('.global-navigation-notice')).toContainText('已复制 1 个文件');
  expect(await readFile(path.join(sourceDirectory, 'COPY.jpg'))).not.toHaveLength(0);
  expect(await readFile(path.join(targetDirectory, 'COPY.jpg'))).not.toHaveLength(0);
  await expect(page.locator('.global-navigation-notice')).toBeHidden({ timeout: 7_000 });
});

test('restarts dismissal timing when an identical notice is shown again', async () => {
  await page.clock.install();
  const showNotice = () => page.evaluate(() => window.dispatchEvent(new CustomEvent('photoallisai-operation-notice', { detail: '已完成操作' })));
  await showNotice();
  const notice = page.locator('.operation-toast').filter({ hasText: '已完成操作' });
  await expect(notice).toBeVisible();
  await page.clock.fastForward(4_000);
  await showNotice();
  await page.clock.fastForward(4_000);
  await expect(notice).toBeVisible();
  await page.clock.fastForward(1_000);
  await expect(notice).toBeHidden();
  await page.clock.resume();
});

test('drops photos into a newly created child folder', async () => {
  await page.getByRole('treeitem', { name: /target/ }).click();
  await page.getByRole('button', { name: '创建子文件夹', exact: true }).click();
  const input = page.getByRole('textbox', { name: '文件夹名称', exact: true });
  await input.fill('精选');
  await input.press('Enter');
  const child = page.getByRole('treeitem', { name: /^精选 \d+/ });
  await expect(child).toBeVisible();
  await page.getByRole('treeitem', { name: /source/ }).click();
  await dropNativeFiles(page.getByRole('option', { name: /COPY.jpg/ }), child, [path.join(sourceDirectory, 'COPY.jpg')]);
  await expect(page.locator('.global-navigation-notice')).toContainText('已移动 1 个文件');
  expect((await stat(path.join(targetDirectory, '精选', 'COPY.jpg'))).isFile()).toBe(true);
  await child.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click();
  await expect(input).toBeFocused();
  await input.fill('精选照片');
  await input.press('Enter');
  await expect(page.getByRole('treeitem', { name: /^精选照片 1/ })).toBeVisible();
  expect((await stat(path.join(targetDirectory, '精选照片', 'COPY.jpg'))).isFile()).toBe(true);
  await page.reload();
  const renamedChild = page.getByRole('treeitem', { name: /^精选照片 1/ });
  await expect(renamedChild).toBeVisible();
  if (await renamedChild.getAttribute('aria-selected') !== 'true') await renamedChild.click();
  await expect(renamedChild).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.catalog-card')).toHaveCount(1);
  await expect(page.getByRole('option', { name: 'COPY.jpg', exact: true }).locator('img.is-ready')).toBeVisible();
});
