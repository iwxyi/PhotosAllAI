import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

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

test('canceling a gallery drag leaves the window clickable', async () => {
  await page.getByRole('treeitem', { name: /source/ }).click();
  const card = page.getByRole('option', { name: /MOVE.jpg/ });
  const bounds = await card.boundingBox();
  expect(bounds).toBeTruthy();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + bounds!.width / 2 + 25, bounds!.y + bounds!.height / 2 + 25, { steps: 5 });
  await page.mouse.move(500, 24, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.photo-drag-preview')).toHaveCount(0);
  await page.getByRole('treeitem', { name: /target/ }).click({ timeout: 3_000 });
  await expect(page.getByRole('treeitem', { name: /target/ })).toHaveAttribute('aria-selected', 'true');
});

test('hands a gallery drag to native files only after leaving the window', async () => {
  await app.evaluate(({ ipcMain }) => {
    (process as typeof process & { photoDragTestListeners?: Parameters<typeof ipcMain.on>[1][] }).photoDragTestListeners = ipcMain.listeners('catalog.files.drag.v1') as Parameters<typeof ipcMain.on>[1][];
    ipcMain.removeAllListeners('catalog.files.drag.v1');
    ipcMain.on('catalog.files.drag.v1', (_event, input) => {
      (process as typeof process & { photoDragTestInput?: unknown }).photoDragTestInput = input;
    });
  });
  await page.getByRole('treeitem', { name: /source/ }).click();
  const card = page.getByRole('option', { name: /MOVE.jpg/ });
  const bounds = await card.boundingBox();
  expect(bounds).toBeTruthy();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + bounds!.width / 2 + 25, bounds!.y + bounds!.height / 2 + 25, { steps: 5 });
  expect(await app.evaluate(() => (process as typeof process & { photoDragTestInput?: unknown }).photoDragTestInput)).toBeUndefined();
  await page.mouse.move(-10, bounds!.y + bounds!.height / 2, { steps: 8 });
  await expect.poll(() => app.evaluate(() => (process as typeof process & { photoDragTestInput?: unknown }).photoDragTestInput)).toBeTruthy();
  await page.mouse.up();
  await expect(page.locator('.photo-drag-preview')).toHaveCount(0);
  await page.getByRole('treeitem', { name: /target/ }).click({ timeout: 3_000 });
  await expect(page.getByRole('treeitem', { name: /target/ })).toHaveAttribute('aria-selected', 'true');
  await app.evaluate(({ ipcMain }) => {
    const state = process as typeof process & { photoDragTestListeners?: Parameters<typeof ipcMain.on>[1][]; photoDragTestInput?: unknown };
    ipcMain.removeAllListeners('catalog.files.drag.v1');
    state.photoDragTestListeners?.forEach((listener) => ipcMain.on('catalog.files.drag.v1', listener));
    delete state.photoDragTestListeners;
    delete state.photoDragTestInput;
  });
});

test('returning from a native file drag keeps the gallery clickable', async () => {
  // Playwright sends the mouse-up to Chromium. AppKit requires a native mouse-up to end its drag.
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents;
    const state = process as typeof process & { originalStartDrag?: typeof contents.startDrag; nativeDrag?: string[] };
    state.originalStartDrag = contents.startDrag;
    contents.startDrag = ({ file, files }) => { state.nativeDrag = files ?? [file]; };
  });
  try {
    await page.getByRole('treeitem', { name: /source/ }).click();
    const card = page.getByRole('option', { name: /MOVE.jpg/ });
    const bounds = await card.boundingBox();
    expect(bounds).toBeTruthy();
    await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds!.x + bounds!.width / 2 + 25, bounds!.y + bounds!.height / 2 + 25, { steps: 5 });
    await page.mouse.move(-10, bounds!.y + bounds!.height / 2, { steps: 8 });
    await expect.poll(() => app.evaluate(() => (process as typeof process & { nativeDrag?: string[] }).nativeDrag))
      .toEqual([path.join(sourceDirectory, 'MOVE.jpg')]);
    await page.mouse.up();
    await expect(page.locator('.photo-drag-preview')).toHaveCount(0);
    await page.getByRole('treeitem', { name: /target/ }).click({ timeout: 3_000 });
    await expect(page.getByRole('treeitem', { name: /target/ })).toHaveAttribute('aria-selected', 'true');
  } finally {
    await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]!.webContents;
      const state = process as typeof process & { originalStartDrag?: typeof contents.startDrag; nativeDrag?: string[] };
      if (state.originalStartDrag) contents.startDrag = state.originalStartDrag;
      delete state.originalStartDrag;
      delete state.nativeDrag;
    });
  }
});

test('moves by default and copies with the platform copy modifier when dropped on a linked folder', async () => {
  await page.getByRole('treeitem', { name: /source/ }).click();
  const target = page.getByRole('treeitem', { name: /target/ });
  await page.getByRole('option', { name: /MOVE.jpg/ }).dragTo(target);
  await expect(page.locator('.global-navigation-notice')).toContainText('已移动 1 张照片');
  expect(await readFile(path.join(targetDirectory, 'MOVE.jpg'))).not.toHaveLength(0);
  await expect(stat(path.join(sourceDirectory, 'MOVE.jpg'))).rejects.toMatchObject({ code: 'ENOENT' });

  await page.getByRole('button', { name: /所有照片/ }).click();
  const copyCard = page.getByRole('option', { name: /COPY.jpg/ });
  const assetId = await copyCard.getAttribute('data-asset-id');
  expect(assetId).toBeTruthy();
  // Playwright's high-level dragTo does not preserve modifier flags on Chromium's
  // drop event, so dispatch a real DataTransfer event to verify Ctrl-copy semantics.
  await target.evaluate((element, id) => {
    const transfer = new DataTransfer();
    transfer.setData('application/x-photoallisai-assets', JSON.stringify([id]));
    element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, ctrlKey: true, dataTransfer: transfer }));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, ctrlKey: true, dataTransfer: transfer }));
  }, assetId!);
  await expect(page.locator('.global-navigation-notice')).toContainText('已复制 1 张照片');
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
  await page.getByRole('option', { name: /COPY.jpg/ }).dragTo(child);
  await expect(page.locator('.global-navigation-notice')).toContainText('已移动 1 张照片');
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
