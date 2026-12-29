import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';
import { TaskService } from '../../apps/desktop/src/main/task-service';

test('keeps Details in place while catalog selection loads new metadata', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photo-inspector-selection-'));
  const source = path.join(root, 'photos');
  const userData = path.join(root, 'data');
  const database = path.join(userData, 'library/catalog.sqlite');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await Promise.all([mkdir(source), mkdir(path.dirname(database), { recursive: true })]);
    const names = ['A.jpg', 'B.jpg'];
    const fixtures = ['portrait.jpg', 'coast.jpg'];
    await Promise.all(names.map((name, index) => copyFile(path.resolve('apps/desktop/src/renderer/public/demo', fixtures[index]!), path.join(source, name))));
    const catalog = new CatalogService(database);
    let assets: ReturnType<CatalogService['listAssets']>;
    try {
      await catalog.importFolders([source]);
      assets = catalog.listAssets();
    } finally { catalog.close(); }
    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    const page = await app.firstWindow();
    await page.getByRole('option', { name: 'A.jpg', exact: true }).waitFor();
    await app.evaluate(({ ipcMain }, files) => {
      const state = globalThis as typeof globalThis & { releaseFixtureDetails?: () => void };
      const pause = new Promise<void>((resolve) => { state.releaseFixtureDetails = resolve; });
      ipcMain.removeHandler('image.details.v1');
      ipcMain.handle('image.details.v1', async (_event, id: string) => {
        const file = files.find((item) => item.id === id);
        if (!file) throw new Error('Unknown fixture');
        if (file.name === 'B.jpg') await pause;
        return { path: file.path, sizeBytes: file.size, modifiedAt: file.modifiedAt, camera: file.name === 'A.jpg' ? '相机 A' : '相机 B' };
      });
    }, assets.map((asset) => ({ id: asset.id, name: asset.fileName, path: path.join(source, asset.fileName), size: asset.sizeBytes, modifiedAt: asset.modifiedAt })));
    const tabs = page.locator('.dock-tabbar');
    await tabs.getByRole('button', { name: 'AI', exact: true }).click();
    await tabs.getByRole('button', { name: '详情', exact: true }).click();
    const select = (name: string) => page.getByRole('option', { name, exact: true }).click();
    await select('A.jpg');
    const inspector = page.locator('.inspector-info');
    const field = (label: string) => inspector.locator('.metadata-list > div').filter({ has: page.getByText(label, { exact: true }) }).locator('strong');
    const shooting = inspector.locator('.metadata-shooting');
    if (await shooting.getAttribute('open') === null) await shooting.getByText('拍摄信息', { exact: true }).click();
    await expect(field('相机')).toHaveText('相机 A');
    const tags = inspector.getByRole('region', { name: '用户标签' });
    const originalTop = (await tags.boundingBox())!.y;

    await select('B.jpg');
    await expect(field('文件名')).toHaveText('B.jpg');
    await expect(field('文件大小')).toHaveText(/\d/);
    await expect(field('位置')).not.toHaveText(path.join(source, 'A.jpg'));
    await expect(field('相机')).toBeEmpty();
    await expect(field('镜头')).toBeEmpty();
    expect((await tags.boundingBox())!.y).toBe(originalTop);
    await app.evaluate(() => {
      const state = globalThis as typeof globalThis & { releaseFixtureDetails?: () => void };
      state.releaseFixtureDetails?.();
    });
    await expect(field('相机')).toHaveText('相机 B');
    await expect(field('镜头')).toHaveText('—');
    expect((await tags.boundingBox())!.y).toBe(originalTop);

    await select('A.jpg');
    await expect(field('相机')).toHaveText('相机 A', { timeout: 300 });
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('adds new and existing tags from Details and removes them from only the current photo', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photo-inspector-tags-'));
  const source = path.join(root, 'photos');
  const userData = path.join(root, 'data');
  const database = path.join(userData, 'library/catalog.sqlite');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await Promise.all([mkdir(source), mkdir(path.dirname(database), { recursive: true })]);
    const fixture = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
    await Promise.all(['A.jpg', 'B.jpg'].map((name) => copyFile(fixture, path.join(source, name))));
    const catalog = new CatalogService(database);
    try {
      await catalog.importFolders([source]);
      const b = catalog.listAssets().find(({ fileName }) => fileName === 'B.jpg')!;
      catalog.updateTags({ assetIds: [b.id], addTags: ['常用标签'] });
    } finally { catalog.close(); }
    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    const page = await app.firstWindow();
    await page.getByRole('option', { name: 'A.jpg', exact: true }).dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    await expect(viewer).toBeVisible();
    const details = page.locator('.dock-tabbar').getByRole('button', { name: '详情', exact: true });
    if (await details.getAttribute('aria-pressed') !== 'true') await details.click();
    const tags = page.getByRole('region', { name: '用户标签' });
    const addTag = tags.getByRole('button', { name: '添加标签', exact: true });
    await expect(addTag).toHaveText('');
    await addTag.click();
    const newTag = tags.getByRole('textbox', { name: '搜索或新建标签' });
    await expect(newTag).toBeFocused();
    await newTag.fill('人像，夜景');
    await expect(newTag).toHaveValue('人像，夜景');
    await newTag.press('Enter');
    await expect(tags.getByRole('button', { name: '移除标签 人像', exact: true })).toBeVisible();
    await expect(tags.getByRole('button', { name: '移除标签 夜景', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /人像.*1/ })).toBeVisible();
    const removePortrait = tags.getByRole('button', { name: '移除标签 人像', exact: true });
    await expect(removePortrait).toHaveCSS('opacity', '0');
    await tags.getByText('人像', { exact: true }).hover();
    await expect(removePortrait).toHaveCSS('opacity', '1');
    await viewer.locator('.canvas-wrap').click();
    await expect(newTag).toHaveCount(0);
    await expect(addTag).toHaveAttribute('aria-expanded', 'false');
    await addTag.click();
    await expect(newTag).toHaveValue('');
    await newTag.fill('常用');
    const choices = tags.getByRole('group', { name: '已有标签' });
    await choices.getByRole('button', { name: '常用标签', exact: true }).click();
    await expect(tags.getByRole('button', { name: '移除标签 常用标签' })).toBeVisible();
    await expect(page.getByRole('button', { name: /常用标签.*2/ })).toBeVisible();
    await tags.locator('.metadata-tags').getByText('常用标签', { exact: true }).hover();
    await tags.getByRole('button', { name: '移除标签 常用标签' }).click();
    await expect(tags.getByRole('button', { name: '移除标签 常用标签' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /常用标签.*1/ })).toBeVisible();
    await tags.locator('.metadata-tags').getByText('夜景', { exact: true }).hover();
    await tags.getByRole('button', { name: '移除标签 夜景' }).click();
    await expect(tags.getByRole('button', { name: '移除标签 夜景' })).toHaveCount(0);
    await choices.getByRole('button', { name: '夜景', exact: true }).click();
    await expect(tags.getByRole('button', { name: '移除标签 夜景' })).toBeVisible();
    await newTag.press('Escape');
    await expect(newTag).toHaveCount(0);
    await expect(addTag).toBeFocused();
    await expect(viewer).toBeVisible();
    await viewer.locator('.canvas-wrap').press('ArrowRight');
    await expect(tags.getByRole('button', { name: '移除标签 常用标签' })).toBeVisible();
    await expect(tags.getByRole('button', { name: '移除标签 人像' })).toHaveCount(0);
    await viewer.locator('.canvas-wrap').press('ArrowLeft');
    await expect(tags.getByText('人像', { exact: true })).toBeVisible();
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('viewer rating and color update immediately and persist after reopening', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photo-viewer-metadata-'));
  const userData = path.join(root, 'data');
  const source = path.join(root, 'photos');
  await mkdir(source);
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await copyFile(path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg'), path.join(source, 'PHOTO.jpg'));
  const catalog = new CatalogService(path.join(userData, 'library/catalog.sqlite'));
  await catalog.importFolders([source]);
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await page.locator('.catalog-card').first().dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    const openMenu = async () => {
      await viewer.locator('.canvas-wrap').click({ button: 'right' });
      return page.getByRole('menu', { name: /照片菜单/ });
    };
    let menu = await openMenu();
    await menu.getByRole('button', { name: '4 星', exact: true }).click();
    menu = await openMenu();
    await expect(menu.getByRole('button', { name: '4 星', exact: true }).locator('svg')).toHaveAttribute('fill', 'currentColor');
    await menu.getByRole('button', { name: '红色标签', exact: true }).click();
    await expect(viewer.locator('.thumb[data-label-color="red"]')).toBeVisible();
    menu = await openMenu();
    await expect(menu.getByRole('button', { name: '红色标签', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.locator('.catalog-card').first().dblclick();
    await expect(viewer.locator('.thumb[data-label-color="red"]')).toBeVisible();
    menu = await openMenu();
    await menu.getByRole('button', { name: '清除颜色标签', exact: true }).click();
    await expect(viewer.locator('.thumb[data-label-color]')).toHaveCount(0);
    menu = await openMenu();
    await menu.getByRole('button', { name: '清除评分', exact: true }).click();
    menu = await openMenu();
    await expect(menu.getByRole('button', { name: '1 星', exact: true }).locator('svg')).toHaveAttribute('fill', 'none');
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('color mats stay consistent across library views, batch queue and filtered task previews', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photo-color-mats-'));
  const source = path.join(root, 'photos');
  const userData = path.join(root, 'data');
  const database = path.join(userData, 'library/catalog.sqlite');
  await mkdir(source);
  await mkdir(path.dirname(database), { recursive: true });
  const colors = ['red', 'yellow', 'green', 'blue', 'purple'] as const;
  for (const color of colors) await copyFile(path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg'), path.join(source, `${color}.jpg`));
  const catalog = new CatalogService(database);
  await catalog.importFolders([source]);
  const assets = catalog.listAssets();
  for (const color of colors) catalog.updateMetadata({ assetIds: [assets.find((asset) => asset.fileName === `${color}.jpg`)!.id], labelColor: color });
  const redId = assets.find((asset) => asset.fileName === 'red.jpg')!.id;
  catalog.close();
  const tasks = new TaskService(database);
  const task = tasks.enqueue({ kind: 'analysis', assetId: redId, payload: {} });
  tasks.pause(task.id);
  tasks.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await expect(page.locator('.catalog-card[data-label-color]')).toHaveCount(5);
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await page.getByRole('checkbox', { name: '视图', exact: true }).check();
    await page.keyboard.press('Escape');
    await mkdir('test-results', { recursive: true });
    const themePalettes: Record<string, string[]> = {};
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => window.dispatchEvent(new CustomEvent('photoallisai-theme-change', { detail: value })), theme);
      for (const mode of ['网格视图', '瀑布流视图', '列表视图']) {
        await page.getByRole('button', { name: mode, exact: true }).click();
        const items = page.locator(mode === '列表视图' ? '.catalog-list-row' : '.catalog-card');
        await expect(items.locator('.photo-color-swatch')).toHaveCount(0);
        const backgrounds = await (mode === '列表视图' ? items : items.locator('.catalog-card-image')).evaluateAll((elements) => elements.map((element) => getComputedStyle(element).backgroundColor));
        expect(new Set(backgrounds).size).toBe(5);
        if (mode === '网格视图') themePalettes[theme] = backgrounds;
        else expect(backgrounds).toEqual(themePalettes[theme]);
        await expect(items.locator('img:not(.is-ready)')).toHaveCount(0);
        await page.screenshot({ path: `test-results/color-mats-${theme}-${mode}.png`, animations: 'disabled' });
      }
    }
    expect(themePalettes.light).not.toEqual(themePalettes.dark);
    await page.getByRole('button', { name: '网格视图', exact: true }).click();
    const red = page.locator(`.catalog-card[data-asset-id="${redId}"]`);
    await red.dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    await expect(viewer.locator('.thumb[data-label-color]')).toHaveCount(5);
    expect(await viewer.locator('.thumb[data-label-color] > img').evaluateAll((elements) => elements.map((element) => getComputedStyle(element).backgroundColor))).toEqual(themePalettes.dark);
    await page.screenshot({ path: 'test-results/color-mats-filmstrip.png' });
    await viewer.locator('.canvas-wrap').click({ button: 'right' });
    await page.getByRole('menu', { name: /照片菜单/ }).getByRole('menuitem', { name: /加入 AI 批量修图/ }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.batch-queue-original[data-label-color="red"]')).toBeVisible();
    await page.getByRole('textbox', { name: /搜索图库/ }).fill('green');
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '任务中心', exact: true }).click();
    await page.locator('.task-center-page .task-batch-summary').click();
    const preview = page.locator('.task-center-page .task-member-preview');
    await expect(preview).toHaveAttribute('data-label-color', 'red');
    await page.evaluate((id) => window.desktopApi.updateCatalogMetadata({ assetIds: [id], labelColor: 'blue' }), redId);
    await expect(preview).toHaveAttribute('data-label-color', 'blue');
    await page.getByRole('button', { name: '后台任务', exact: true }).click();
    await page.locator('.task-drawer .task-batch-summary').click();
    await expect(page.locator('.task-drawer .task-member-preview')).toHaveAttribute('data-label-color', 'blue');
    await page.screenshot({ path: 'test-results/color-mats-tasks.png' });
    expect(errors).toEqual([]);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('saves and edits photo social links from Details, including mixed selections', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photo-inspector-social-links-'));
  const source = path.join(root, 'photos');
  const userData = path.join(root, 'data');
  const database = path.join(userData, 'library/catalog.sqlite');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await Promise.all([mkdir(source), mkdir(path.dirname(database), { recursive: true })]);
    const fixture = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
    await Promise.all(['A.jpg', 'B.jpg'].map((name) => copyFile(fixture, path.join(source, name))));
    const catalog = new CatalogService(database);
    let assetIds: string[];
    try {
      await catalog.importFolders([source]);
      assetIds = catalog.listAssets().sort((left, right) => left.fileName.localeCompare(right.fileName)).map(({ id }) => id);
    } finally { catalog.close(); }

    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    const page = await app.firstWindow();
    const photo = (name: string) => page.getByRole('option', { name, exact: true });
    await photo('A.jpg').click();
    const tab = page.locator('.dock-tabbar').getByRole('button', { name: '详情', exact: true });
    if (await tab.getAttribute('aria-pressed') !== 'true') await tab.click();

    const section = page.getByRole('region', { name: '社媒链接' });
    const add = section.getByRole('button', { name: '添加社媒链接' });
    const platform = () => section.getByRole('textbox', { name: '平台名称' });
    const url = () => section.getByRole('textbox', { name: '发布链接' });
    const stored = () => page.evaluate((ids) => window.desktopApi.listCatalogSocialLinks(ids), assetIds);
    await expect(platform()).toHaveCount(0);
    await add.click();
    await platform().fill('小红书');
    await url().fill('https://example.com/a');
    await url().blur();
    await expect.poll(async () => (await stored()).links).toEqual([
      { platform: '小红书', url: 'https://example.com/a', assetIds: [assetIds[0]] }
    ]);

    await photo('B.jpg').click({ modifiers: ['Shift'] });
    const partial = section.getByRole('group', { name: '部分文件的链接' });
    await expect(partial.getByRole('textbox', { name: '发布链接' })).toHaveValue('https://example.com/a');
    await add.click();
    const platformChoices = section.getByRole('button', { name: '选择已有平台' }).first();
    await platformChoices.click();
    await section.getByRole('group', { name: '已有平台' }).getByRole('button', { name: '小红书' }).click();
    await url().first().fill('https://example.com/shared');
    await url().first().blur();
    await expect.poll(async () => (await stored()).links.find((link) => link.url.endsWith('/shared'))?.assetIds.length).toBe(2);
    await expect(url().first()).toHaveValue('https://example.com/shared');
    await url().first().fill('https://example.com/shared-edited');
    await url().first().blur();
    await expect.poll(async () => (await stored()).links.find((link) => link.url.endsWith('/shared-edited'))?.assetIds.length).toBe(2);
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await page.getByRole('button', { name: '菜单中按社媒分组', exact: true }).click();
    await page.keyboard.press('Escape');
    const groups = page.locator('.catalog-group-heading');
    await expect(groups).toHaveCount(2);
    await expect(groups.filter({ hasText: 'https://example.com/shared-edited' })).toContainText('2 张');

    const partialUrl = partial.getByRole('textbox', { name: '发布链接' });
    await partialUrl.fill('https://example.com/edited');
    await partialUrl.blur();
    await expect.poll(async () => (await stored()).links.find((link) => link.url.endsWith('/edited'))?.assetIds).toEqual([assetIds[0]]);
    await expect(groups.filter({ hasText: 'https://example.com/edited' })).toContainText('1 张');
    await partial.getByRole('button', { name: '删除社媒链接' }).click();
    await expect(partial).toHaveCount(0);
    await expect(groups.filter({ hasText: 'https://example.com/edited' })).toHaveCount(0);
    await section.getByRole('button', { name: '删除社媒链接' }).click();
    await expect(url()).toHaveCount(0);
    await expect.poll(stored).toEqual({ platforms: ['小红书'], links: [] });
    await expect(groups.first()).toContainText('无社媒链接');

    await page.evaluate(([first, second]) => Promise.all([
      window.desktopApi.updateCatalogSocialLink({
        assetIds: [first!, second!], next: { platform: '小红书', url: 'https://example.com/group-1' }
      }),
      window.desktopApi.updateCatalogSocialLink({
        assetIds: [first!], next: { platform: '小红书', url: 'https://example.com/group-2' }
      })
    ]), assetIds);
    await expect(groups).toHaveCount(2);
    const catalogView = page.locator('.catalog-grid, .catalog-list-view');
    const firstGroup = () => catalogView.locator('[data-card-key*="/group-1"]');
    const secondGroup = () => catalogView.locator('[data-card-key*="/group-2"]');
    const firstCopy = () => firstGroup().filter({ hasText: 'A.jpg' });
    const secondCopy = () => secondGroup().filter({ hasText: 'A.jpg' });
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await page.getByRole('checkbox', { name: '视图', exact: true }).check();
    await page.keyboard.press('Escape');
    for (const name of ['网格视图', '等高瀑布流', '瀑布流视图', '列表视图']) {
      await page.getByRole('button', { name, exact: true }).click();
      await expect(firstGroup()).toHaveCount(2);
      await expect(secondGroup()).toHaveCount(1);
      const firstBounds = await firstCopy().boundingBox();
      const secondBounds = await secondCopy().boundingBox();
      expect(secondBounds!.y).toBeGreaterThan(firstBounds!.y);
    }
    await firstGroup().first().click();
    await secondCopy().click({ modifiers: ['Shift'] });
    await expect(catalogView.locator('[role="option"][aria-selected="true"]')).toHaveCount(3);
    await expect(add).toHaveAttribute('title', '添加到所选 2 个文件');

    await secondCopy().press('Enter');
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    const strip = viewer.locator('.filmstrip');
    await expect(strip.getByRole('option')).toHaveCount(1);
    await expect(strip.getByRole('option', { name: 'A.jpg', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);

    await page.getByRole('button', { name: '瀑布流视图', exact: true }).click();
    await firstCopy().dblclick();
    await expect(strip.getByRole('option')).toHaveCount(2);
    await expect(strip.getByRole('option', { name: 'B.jpg', exact: true })).toBeVisible();
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('edits social links on explicitly opened files without previews and keeps them after reopening', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'file-inspector-social-links-'));
  const notes = path.join(root, 'notes.txt');
  const extensionless = path.join(root, 'README');
  const appPath = path.resolve('apps/desktop/out/main/index.js');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await Promise.all([writeFile(notes, 'notes'), writeFile(extensionless, 'document')]);
    app = await electron.launch({ args: [appPath], env: { ...process.env, PHOTOALLISAI_USER_DATA: path.join(root, 'data') } });
    const page = await app.firstWindow();
    const open = async (files: string[]) => {
      await app!.evaluate(({ dialog, Menu, BrowserWindow }, selected) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: selected, bookmarks: [] });
        const item = Menu.getApplicationMenu()?.items.flatMap((entry) => entry.submenu?.items ?? [])
          .find((entry) => /打开文件|Open Files/u.test(entry.label));
        if (!item) throw new Error('Missing Open Files command');
        item.click(item, BrowserWindow.getFocusedWindow() ?? undefined, {} as Parameters<typeof item.click>[2]);
      }, files);
    };
    await open([notes, extensionless]);
    const viewer = page.getByRole('region', { name: '临时看图', exact: true });
    await expect(viewer.getByText('此文件无法预览')).toBeVisible();
    await expect(viewer.locator('.viewer-title')).toContainText('notes.txt');
    const tab = page.locator('.dock-tabbar').getByRole('button', { name: '详情', exact: true });
    if (await tab.getAttribute('aria-pressed') !== 'true') await tab.click();
    const section = page.getByRole('region', { name: '社媒链接' });
    await viewer.getByRole('option', { name: 'README', exact: true }).click({ modifiers: ['Shift'] });
    const add = section.getByRole('button', { name: '添加社媒链接' });
    await expect(add).toHaveAttribute('title', '添加到所选 2 个文件');
    await add.click();
    await section.getByRole('textbox', { name: '平台名称' }).fill('微博');
    const url = section.getByRole('textbox', { name: '发布链接' });
    await url.fill('https://example.com/post');
    await url.blur();
    await expect(section.locator('.social-link-entry')).toHaveAttribute('aria-busy', 'false');

    const firstIds = await viewer.getByRole('option').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-asset-id')));
    await viewer.getByRole('button', { name: '关闭看图' }).click();
    await open([extensionless]);
    await expect(viewer.locator('.viewer-title')).toContainText('README');
    await expect(url).toHaveValue('https://example.com/post');
    const reopened = viewer.getByRole('option', { name: 'README', exact: true });
    expect(firstIds).not.toContain(await reopened.getAttribute('data-asset-id'));
    await viewer.getByRole('button', { name: '关闭看图' }).click();
    await open([notes]);
    await expect(viewer.locator('.viewer-title')).toContainText('notes.txt');
    await expect(url).toHaveValue('https://example.com/post');
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
});
