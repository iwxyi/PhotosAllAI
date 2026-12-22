import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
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
    await expect(newTag).toHaveValue('');
    await newTag.fill('常用');
    const choices = tags.getByRole('group', { name: '已有标签' });
    await choices.getByRole('button', { name: '常用标签', exact: true }).click();
    await expect(tags.getByRole('button', { name: '移除标签 常用标签' })).toBeVisible();
    await expect(page.getByRole('button', { name: /常用标签.*2/ })).toBeVisible();
    await tags.getByRole('button', { name: '移除标签 常用标签' }).click();
    await expect(tags.getByRole('button', { name: '移除标签 常用标签' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /常用标签.*1/ })).toBeVisible();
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
