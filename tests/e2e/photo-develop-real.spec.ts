import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import type * as ImageSizeFromFile from '../../apps/desktop/node_modules/image-size/dist/fromFile';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

const realRaw = process.env.PHOTOALLISAI_DEVELOP_TEST_RAW;
const realJpeg = process.env.PHOTOALLISAI_DEVELOP_TEST_JPEG;
const lightSliders = [
  { name: '对比度', key: 'contrast', raw: 1 },
  { name: '高光', key: 'highlights', raw: -1 },
  { name: '阴影', key: 'shadows', raw: 1 },
  { name: '白色色阶', key: 'whites', raw: -1 },
  { name: '黑色色阶', key: 'blacks', raw: -1 }
] as const;

test('previews, saves and exports optional SpektraLab film on a real RAW', async () => {
  test.skip(process.platform !== 'darwin' || !realRaw || !process.env.PHOTOALLISAI_SPEKTRALAB,
    'Set a real RAW path and the local SpektraLab engine directory on macOS.');
  test.setTimeout(60_000);
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-develop-film-'));
  const userData = path.join(directory, 'user-data');
  const media = path.join(directory, 'media');
  const rawName = `sample${path.extname(realRaw!)}`;
  const raw = path.join(media, rawName);
  const output = process.env.PHOTOALLISAI_DEVELOP_TEST_OUTPUT ?? path.join(directory, 'film.jpg');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await Promise.all([mkdir(path.join(userData, 'library'), { recursive: true }), mkdir(media)]);
    await copyFile(realRaw!, raw);
    const original = createHash('sha256').update(await readFile(raw)).digest('hex');
    const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
    let assetId: string;
    try {
      await catalog.importFolders([media]);
      assetId = catalog.listAssetPage({ limit: 10 }).items[0]!.id;
    } finally { catalog.close(); }
    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    const page = await app.firstWindow();
    await page.getByRole('option', { name: new RegExp(rawName, 'i') }).dblclick();
    await page.locator('.dock-tabbar').getByRole('button', { name: '修图', exact: true }).click();
    const editor = page.getByRole('region', { name: '照片修图' });
    const preview = page.getByRole('region', { name: '看图', exact: true }).locator('.developed-preview-image').first();
    const film = editor.getByRole('group', { name: '胶片模拟', exact: true });
    const stock = film.getByRole('combobox', { name: '胶卷' });
    const previewHash = async () => createHash('sha256').update(await preview.getAttribute('src') ?? '').digest('hex');
    await expect(preview).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => preview.evaluate((image: HTMLImageElement) => Math.max(image.naturalWidth, image.naturalHeight)))
      .toBe(1500);
    const digital = await previewHash();
    await stock.selectOption('kodak_portra_400');
    await expect(film.getByRole('combobox', { name: '相纸' })).toHaveValue('kodak_portra_endura');
    await film.getByRole('checkbox', { name: '颗粒' }).uncheck();
    await expect(editor.getByText('调整已自动保存')).toBeVisible({ timeout: 15_000 });
    await expect.poll(previewHash).not.toBe(digital);
    const developed = await previewHash();
    await film.getByRole('combobox', { name: '相纸' }).selectOption('kodak_ektacolor_edge');
    await expect(editor.getByText('调整已自动保存')).toBeVisible({ timeout: 15_000 });
    await expect.poll(previewHash).not.toBe(developed);
    await film.getByRole('combobox', { name: '相纸' }).selectOption('kodak_portra_endura');
    await expect(editor.getByText('调整已自动保存')).toBeVisible({ timeout: 15_000 });
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath, bookmark: '' });
    }, output);
    const exported = await page.evaluate((id) => window.desktopApi.exportPhotoDevelop({ assetIds: [id] }), assetId);
    expect(exported).toEqual({ paths: [output], failed: 0 });
    const { imageSizeFromFile } = createRequire(path.resolve('apps/desktop/package.json'))('image-size/fromFile') as typeof ImageSizeFromFile;
    const { width, height } = await imageSizeFromFile(output);
    expect(Math.max(width!, height!)).toBeGreaterThan(1500);
    await page.locator('.dock-tabbar').getByRole('button', { name: '详情', exact: true }).click();
    await expect(editor).toBeHidden();
    await page.locator('.dock-tabbar').getByRole('button', { name: '修图', exact: true }).click();
    await expect(stock).toHaveValue('kodak_portra_400');
    await expect(film.getByRole('checkbox', { name: '颗粒' })).not.toBeChecked();
    await stock.selectOption('');
    await expect(editor.getByText('调整已自动保存')).toBeVisible({ timeout: 15_000 });
    await expect.poll(previewHash).toBe(digital);
    expect(createHash('sha256').update(await readFile(raw)).digest('hex')).toBe(original);
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('opens in browse mode and keeps RAW output only after editing', async () => {
  test.skip(!realRaw || !realJpeg, 'Set the real RAW and JPEG fixture paths.');
  test.setTimeout(45_000);
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-develop-source-'));
  const userData = path.join(directory, 'user-data');
  const media = path.join(directory, 'media');
  const rawName = `sample${path.extname(realRaw!)}`;
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await Promise.all([mkdir(path.join(userData, 'library'), { recursive: true }), mkdir(media)]);
    await Promise.all([copyFile(realRaw!, path.join(media, rawName)), copyFile(realJpeg!, path.join(media, 'sample.jpg')), copyFile(realJpeg!, path.join(media, 'second.jpg'))]);
    const databasePath = path.join(userData, 'library', 'catalog.sqlite');
    const catalog = new CatalogService(databasePath);
    let rawId: string;
    let jpegId: string;
    try {
      await catalog.importFolders([media]);
      const assets = catalog.listAssetPage({ mergeRawPairs: false, limit: 10 }).items;
      rawId = assets.find((asset) => asset.fileName === rawName)!.id;
      jpegId = assets.find((asset) => asset.fileName === 'sample.jpg')!.id;
    } finally { catalog.close(); }
    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    const page = await app.firstWindow();
    const card = page.getByRole('option', { name: /sample\.jpg/ });
    await card.dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    const versions = viewer.locator('.version-switcher');
    const source = viewer.locator('.base-image');
    await expect(source).toHaveAttribute('src', new RegExp(`://original/${jpegId}\\?`));
    const editor = page.getByRole('region', { name: '照片修图' });
    const developTab = page.locator('.dock-tabbar').getByRole('button', { name: '修图', exact: true });
    const detailsTab = page.locator('.dock-tabbar').getByRole('button', { name: '详情', exact: true });
    const exposure = editor.getByRole('slider', { name: '曝光', exact: true });
    await expect(editor).toBeHidden();
    await expect(page.getByRole('button', { name: '编辑 RAW', exact: true })).toHaveCount(0);
    await developTab.click();
    await expect(viewer.locator('.developed-preview-image')).toBeVisible({ timeout: 20_000 });
    await expect(versions).toHaveText('RAW');
    await detailsTab.click();
    await expect(source).toHaveAttribute('alt', 'sample.jpg');
    await expect(source).toHaveAttribute('src', new RegExp(`://original/${jpegId}\\?`));
    await expect(source).not.toHaveAttribute('src', /develop=/);

    await versions.getByRole('button', { name: 'RAW', exact: true }).click();
    await expect(source).toHaveAttribute('src', new RegExp(`://preview/${rawId}\\?`));
    await viewer.locator('.canvas-wrap').press('d');
    await expect(versions).toHaveText('RAW');
    await exposure.press('ArrowRight');
    await expect(editor.getByText('调整已自动保存')).toBeVisible();
    await detailsTab.click();
    await expect(versions.getByRole('button', { name: 'RAW', exact: true })).toBeVisible();
    await expect(source).toHaveAttribute('src', /develop=/);
    await expect(source).not.toHaveAttribute('src', /source=displayed/);
    await viewer.locator('.canvas-wrap').press('ArrowRight');
    await expect(source).toHaveAttribute('alt', 'second.jpg');
    await expect(viewer.locator('.developed-preview-image')).toHaveCount(0);
    await viewer.getByRole('button', { name: '关闭看图' }).click();

    await page.evaluate(async () => window.desktopApi.saveAppSettings({ ...(await window.desktopApi.getAppSettings()), mergeRawPairs: false }));
    await page.getByRole('option', { name: new RegExp(rawName, 'i') }).dblclick();
    await expect(editor).toBeHidden();
    await expect(versions.getByRole('button', { name: 'RAW', exact: true })).toBeVisible();
    await versions.getByRole('button', { name: /原图|当前文件/ }).click();
    await expect(source).toHaveAttribute('src', new RegExp(`://original/${jpegId}\\?`));
    await versions.getByRole('button', { name: 'RAW', exact: true }).click();
    await expect(source).toHaveAttribute('src', new RegExp(`://preview/${rawId}\\?`));
    await versions.getByRole('button', { name: /原图|当前文件/ }).click();
    await expect(source).toHaveAttribute('src', new RegExp(`://original/${jpegId}\\?`));
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('develops a real catalog RAW pair and exports a full-resolution edit', async () => {
  test.skip(!realRaw || !realJpeg, 'Set PHOTOALLISAI_DEVELOP_TEST_RAW and PHOTOALLISAI_DEVELOP_TEST_JPEG to a real camera pair.');
  test.setTimeout(120_000);
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-develop-test-'));
  const userData = path.join(directory, 'user-data');
  const media = path.join(directory, 'media');
  const raw = path.join(media, `sample${path.extname(realRaw!)}`);
  const jpeg = path.join(media, 'sample.jpg');
  const output = process.env.PHOTOALLISAI_DEVELOP_TEST_OUTPUT ?? path.join(directory, 'developed.jpg');
  const fingerprint = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(media);
  await Promise.all([copyFile(realRaw!, raw), copyFile(realJpeg!, jpeg), copyFile(realJpeg!, path.join(media, 'second.jpg'))]);
  const originals = await Promise.all([fingerprint(raw), fingerprint(jpeg)]);
  const databasePath = path.join(userData, 'library', 'catalog.sqlite');
  const legacy = { exposure: 0, temperature: 0.04, tint: 0, preset: 'none', strength: 0.65 };
  const catalog = new CatalogService(databasePath);
  try {
    await catalog.importFolders([media]);
    expect(catalog.listAssetPage({ mergeRawPairs: true, limit: 10 }).items).toHaveLength(2);
    const jpegAsset = catalog.listAssetPage({ limit: 10 }).items.find((item) => item.fileName === path.basename(jpeg))!;
    // Simulate a previously saved record that predates the light sliders.
    const database = new DatabaseSync(databasePath);
    try {
      database.prepare('INSERT INTO photo_develop_edits (asset_id, adjustments_json) VALUES (?, ?)')
        .run(jpegAsset.id, JSON.stringify(legacy));
    } finally { database.close(); }
  } finally { catalog.close(); }

  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  let appClosed = false;
  try {
    const page = await app.firstWindow();
    const card = page.locator('.catalog-card').filter({ hasText: 'sample.jpg' });
    await card.dblclick();
    const editor = page.getByRole('region', { name: '照片修图' });
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    const nextPhoto = viewer.locator('.filmstrip').getByRole('option', { name: 'second.jpg', exact: true });
    const firstPhoto = viewer.locator('.filmstrip').getByRole('option', { name: 'sample.jpg', exact: true });
    await expect(nextPhoto).toBeVisible();
    const sourceLabel = viewer.locator('.version-switcher');
    const preview = viewer.locator('.developed-preview-image');
    await page.locator('.dock-tabbar').getByRole('button', { name: '修图', exact: true }).click();
    const presetButton = viewer.getByRole('button', { name: '预设', exact: true });
    const presetPage = page.getByRole('dialog', { name: '照片预设' });
    const applyPreset = async (name: string) => {
      await presetButton.click();
      await presetPage.getByRole('button', { name, exact: true }).click();
      await presetPage.getByRole('button', { name: '返回照片' }).click();
    };
    const exportPhoto = async () => {
      await firstPhoto.click({ button: 'right' });
      await page.getByRole('menuitem', { name: '导出 JPEG…' }).click();
    };
    await expect(preview).toHaveAttribute('src', /^data:image\/jpeg;base64,/, { timeout: 30_000 });
    await expect(editor.getByText('来源', { exact: true })).toHaveCount(0);
    await expect(editor.getByRole('heading')).toHaveCount(0);
    await expect(editor.getByText('正在显影…')).toBeHidden();
    const rawDefault = await preview.getAttribute('src');
    await expect(sourceLabel).toHaveText('RAW');
    await expect(sourceLabel.getByRole('button')).toHaveCount(0);
    const light = editor.getByRole('group', { name: '光线', exact: true });
    const slider = (label: string) => light.getByRole('slider', { name: label, exact: true });
    await expect(light.getByRole('slider')).toHaveCount(6);
    const splitter = page.getByRole('separator', { name: '调整右侧 AI 面板宽度' });
    for (let count = 0; count < 5; count++) await splitter.press('ArrowRight');
    await expect(splitter).toHaveAttribute('aria-valuenow', '240');
    const panelScroll = editor.locator('.develop-controls');
    const toolbar = editor.getByRole('group', { name: '修图工具' });
    const toolbarBefore = (await toolbar.boundingBox())!;
    await editor.getByText('曲线', { exact: true }).click();
    await editor.getByText('细节', { exact: true }).click();
    await editor.getByText('高级细节', { exact: true }).click();
    await panelScroll.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    expect(await panelScroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await panelScroll.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    expect((await toolbar.boundingBox())?.y).toBe(toolbarBefore.y);
    await editor.getByText('高级细节', { exact: true }).click();
    await editor.getByText('细节', { exact: true }).click();
    await editor.getByText('曲线', { exact: true }).click();

    await expect(editor.getByRole('slider', { name: '色温' })).toHaveValue('0');
    for (const { name } of lightSliders) await expect(slider(name)).toHaveValue('0');

    const exposureValue = editor.getByRole('textbox', { name: '曝光数值' });
    await exposureValue.fill('0.13');
    await exposureValue.press('Enter');
    await expect(exposureValue).toHaveValue('0.1');
    await exposureValue.fill('4');
    await exposureValue.press('Escape');
    await expect(exposureValue).toHaveValue('0.1');
    await light.getByText('曝光', { exact: true }).dblclick();
    await expect(slider('曝光')).toHaveValue('0');
    await slider('曝光').press('ArrowRight');
    await editor.getByRole('slider', { name: '色温' }).press('ArrowRight');
    await editor.getByRole('slider', { name: '色调' }).press('ArrowLeft');
    await applyPreset('暖色');
    await expect(editor.getByRole('slider', { name: '曝光' })).toHaveValue('0.1');
    const publishedRoot = path.join(userData, 'cache', 'developed-v1');
    await expect.poll(async () => {
      const folders = await readdir(publishedRoot).catch(() => []);
      const files = await Promise.all(folders.map((folder) => readdir(path.join(publishedRoot, folder)).catch(() => [])));
      return files.flat().includes('sample-developed.jpg');
    }, { timeout: 25_000 }).toBe(true);
    const thumbnail = firstPhoto.locator('img[src*="develop="]');
    await expect(thumbnail).toBeVisible();
    await expect(editor.getByRole('slider', { name: '色温' })).toHaveValue('0.02');
    await expect(editor.getByRole('slider', { name: '色调' })).toHaveValue('-0.02');
    await expect(preview).not.toHaveAttribute('src', rawDefault!);
    await expect(editor.getByText('正在显影…')).toBeHidden();
    const rawWithoutLight = await preview.getAttribute('src');
    for (const { name, raw: adjustment } of lightSliders) {
      await slider(name).press(adjustment > 0 ? 'ArrowRight' : 'ArrowLeft');
      await expect(slider(name)).toHaveValue(String(adjustment));
    }
    await expect(preview).not.toHaveAttribute('src', rawWithoutLight!);
    await expect(editor.getByText('正在显影…')).toBeHidden();
    const rawWithLight = await preview.getAttribute('src');
    const eye = editor.getByRole('button', { name: '按住预览关闭光线' });
    await eye.focus();
    await page.keyboard.down('Space');
    try { await expect(preview).not.toHaveAttribute('src', rawWithLight!); }
    finally { await page.keyboard.up('Space'); }
    await expect(preview).toHaveAttribute('src', rawWithLight!);
    await page.keyboard.down('Alt');
    try {
      const switchLight = editor.getByRole('switch', { name: '启用光线' });
      await switchLight.click();
      await expect(switchLight).not.toBeChecked();
      await expect(slider('对比度')).toHaveValue('1');
      await expect(preview).not.toHaveAttribute('src', rawWithLight!);
      await switchLight.click();
      await expect(switchLight).toBeChecked();
    } finally { await page.keyboard.up('Alt'); }
    await expect(preview).toHaveAttribute('src', rawWithLight!);
    await expect(editor.getByRole('switch', { name: '启用光线' })).toHaveCount(0);
    const clipping = editor.getByRole('button', { name: '剪切警告' });
    await viewer.locator('.canvas-wrap').press('j');
    await expect(clipping).toHaveAttribute('aria-pressed', 'true');
    await expect(preview).toHaveAttribute('src', /^data:image\/png;base64,/);
    await viewer.locator('.canvas-wrap').press('j');
    await expect(clipping).toHaveAttribute('aria-pressed', 'false');
    await expect(preview).toHaveAttribute('src', rawWithLight!);

    await expect(editor.getByText('正在显影…')).toBeHidden();
    const rawWithoutColor = await preview.getAttribute('src');
    const curveLabel = editor.getByText('曲线', { exact: true });
    const hslLabel = editor.getByText('HSL', { exact: true });
    await curveLabel.click();
    const plot = editor.getByRole('group', { name: '曲线图' });
    const middle = plot.getByRole('button', { name: /^控制点 2，输入 128/ });
    await editor.getByRole('button', { name: '加点' }).click();
    await middle.press('Shift+ArrowUp');
    await expect(middle).toHaveAccessibleName('控制点 2，输入 128，输出 136');
    await editor.getByRole('group', { name: '曲线通道' }).getByRole('button', { name: '红', exact: true }).click();
    await editor.getByRole('button', { name: '加点' }).click();
    await middle.press('Shift+ArrowDown');
    await hslLabel.click();
    await editor.getByRole('slider', { name: '色相', exact: true }).press('End');
    await editor.getByRole('slider', { name: '饱和度', exact: true }).press('Home');
    await editor.getByRole('slider', { name: '明度', exact: true }).press('ArrowRight');
    await expect(preview).not.toHaveAttribute('src', rawWithoutColor!);

    await expect(editor.getByText('正在显影…')).toBeHidden();
    const rawWithoutMask = await preview.getAttribute('src');
    const maskTab = editor.getByRole('button', { name: '蒙版', exact: true });
    await viewer.locator('.canvas-wrap').press('Shift+W');
    await expect(maskTab).toHaveAttribute('aria-pressed', 'true');
    const drawGradient = async (keys: string, start: [number, number], end: [number, number]) => {
      await viewer.locator('.canvas-wrap').press(keys);
      const canvas = viewer.locator('.develop-mask-overlay.is-drawing');
      await expect(canvas).toBeVisible();
      const box = (await canvas.boundingBox())!;
      await page.mouse.move(box.x + box.width * start[0], box.y + box.height * start[1]);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * end[0], box.y + box.height * end[1], { steps: 5 });
      await page.mouse.up();
    };
    const localExposure = editor.getByRole('slider', { name: '局部曝光' });
    await drawGradient('m', [0.2, 0.4], [0.8, 0.4]);
    await expect(localExposure).toHaveValue('0');
    await localExposure.press('End');
    await expect(preview).not.toHaveAttribute('src', rawWithoutMask!);
    await drawGradient('Shift+M', [0.3, 0.25], [0.7, 0.75]);
    await localExposure.press('Home');
    await editor.getByRole('checkbox', { name: '反选' }).check();
    await editor.getByRole('slider', { name: '羽化' }).press('ArrowRight');
    await expect(editor.getByRole('button', { name: '径向渐变 2', exact: true })).toBeVisible();
    await expect(editor.getByText('调整已自动保存')).toBeVisible();
    const showOverlay = editor.getByRole('button', { name: '显示蒙版叠加' });
    await viewer.locator('.canvas-wrap').press('o');
    await expect(showOverlay).toHaveAttribute('aria-pressed', 'false');
    await expect(viewer.locator('.develop-mask-overlay ellipse')).toBeVisible();
    await viewer.locator('.canvas-wrap').press('h');
    await expect(viewer.locator('.develop-mask-overlay')).toHaveCount(0);
    await viewer.locator('.canvas-wrap').press('Shift+O');
    await expect(showOverlay).toHaveAttribute('aria-pressed', 'true');
    await expect(viewer.locator('.develop-mask-overlay stop').first()).toHaveAttribute('stop-color', '#36e474');
    await drawGradient('k', [0.2, 0.5], [0.8, 0.5]);
    await expect(editor.getByRole('button', { name: '画笔 3', exact: true })).toBeVisible();
    const size = editor.getByRole('slider', { name: '画笔大小' });
    await viewer.locator('.canvas-wrap').press('BracketRight');
    await expect(size).toHaveValue('0.04');
    await localExposure.press('End');
    const brushCanvas = viewer.locator('.develop-mask-overlay.is-drawing');
    const brushBox = (await brushCanvas.boundingBox())!;
    await page.keyboard.down('Alt');
    try {
      await page.mouse.move(brushBox.x + brushBox.width * 0.5, brushBox.y + brushBox.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(brushBox.x + brushBox.width * 0.54, brushBox.y + brushBox.height * 0.5);
      await page.mouse.up();
    } finally { await page.keyboard.up('Alt'); }
    const components = editor.getByRole('list', { name: '组合选区' });
    await expect(components).toContainText('减去 · 画笔');
    await editor.getByRole('combobox', { name: '选区操作' }).selectOption('intersect');
    await viewer.locator('.canvas-wrap').press('Shift+J');
    const colorCanvas = viewer.locator('.develop-mask-overlay.is-drawing');
    await colorCanvas.click();
    await expect(components).toContainText('相交 · 颜色范围');
    await expect(viewer.locator('.develop-raster-matte')).toBeVisible();
    await expect(editor.getByText('正在显影…')).toBeHidden();
    const beforeBrushDrag = await preview.getAttribute('src');
    const drag = await localExposure.evaluateHandle((input: HTMLInputElement) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      let step = 0;
      const timer = window.setInterval(() => {
        set.call(input, String(1 + step++ % 21 / 10));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, 16);
      return () => {
        window.clearInterval(timer);
        input.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
      };
    });
    try {
      await expect(preview).not.toHaveAttribute('src', beforeBrushDrag!);
    } finally {
      await drag.evaluate((release) => release());
      await drag.dispose();
    }
    await localExposure.press('End');
    const compare = editor.getByRole('button', { name: '对比原图' });
    await viewer.locator('.canvas-wrap').press('Backslash');
    await expect(compare).toHaveAttribute('aria-pressed', 'true');
    await expect(preview).toHaveAttribute('src', rawDefault!);
    await viewer.locator('.canvas-wrap').press('Backslash');
    await expect(preview).not.toHaveAttribute('src', rawDefault!);

    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath, bookmark: '' });
    }, output);
    await exportPhoto();
    await expect(page.locator('.operation-toast').getByText(/已导出/)).toBeVisible({ timeout: 45_000 });
    const { imageSizeFromFile } = createRequire(path.resolve('apps/desktop/package.json'))('image-size/fromFile') as typeof ImageSizeFromFile;
    const dimensions = await imageSizeFromFile(output);
    expect(Math.max(dimensions.width, dimensions.height)).toBeGreaterThan(4000);
    expect(dimensions.type).toBe('jpg');

    // A second export to the same path must retain the first render.
    const exported = await fingerprint(output);
    await exportPhoto();
    await expect(page.locator('.operation-toast')).toContainText('目标文件已存在');
    expect(await fingerprint(output)).toBe(exported);
    expect(await Promise.all([fingerprint(raw), fingerprint(jpeg)])).toEqual(originals);
    const compositePath = path.join(directory, 'composite.png');
    await app.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [files.candidate] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: files.destination, bookmark: '' });
    }, { candidate: output, destination: compositePath });
    await editor.getByRole('button', { name: '线性渐变 1', exact: true }).click();
    await editor.getByText('蒙版选项', { exact: true }).click();
    await editor.getByText('合成候选图', { exact: true }).click();
    await editor.getByRole('button', { name: '保护蒙版内区域…' }).click();
    await expect(editor.getByText('已导出蒙版合成 PNG')).toBeVisible({ timeout: 45_000 });
    const compositeDimensions = await imageSizeFromFile(compositePath);
    expect(compositeDimensions).toMatchObject({ type: 'png', width: dimensions.width, height: dimensions.height });
    expect(await Promise.all([fingerprint(raw), fingerprint(jpeg)])).toEqual(originals);
    await editor.getByText('自动识别', { exact: true }).click();
    const faceMask = editor.getByRole('button', { name: '脸部皮肤', exact: true });
    if (await faceMask.count()) {
      await faceMask.click();
      await expect(editor.getByRole('button', { name: '脸部皮肤 4', exact: true })).toBeVisible();
      await expect(viewer.locator('.develop-raster-matte')).toBeVisible({ timeout: 25_000 });
      const options = editor.getByText('蒙版选项', { exact: true });
      if (!await options.evaluate((element) => element.parentElement?.hasAttribute('open'))) await options.click();
      await editor.getByRole('button', { name: '删除蒙版', exact: true }).click();
    }
    await editor.getByRole('button', { name: '径向渐变 2', exact: true }).click();
    await expect(localExposure).toHaveValue('-4');
    await expect(editor.getByRole('checkbox', { name: '反选' })).toBeChecked();
    await editor.getByRole('button', { name: '全局调整' }).click();
    // Navigate with the filmstrip while the right panel remains active.
    await nextPhoto.click();
    await expect(viewer.locator('.viewer-title')).toContainText('second.jpg');
    await expect(editor.getByRole('slider', { name: '曝光' })).toHaveValue('0');
    await expect(editor.getByRole('slider', { name: '色相', exact: true })).toHaveValue('0');
    await expect(plot.getByRole('button')).toHaveCount(2);
    await firstPhoto.click();
    await expect(middle).toHaveAccessibleName('控制点 2，输入 128，输出 136');
    await expect(editor.getByText('正在显影…')).toBeHidden();
    await viewer.locator('.canvas-wrap').press('Backslash');
    await expect(preview).toHaveAttribute('src', rawDefault!);
    await page.locator('.dock-tabbar').getByRole('button', { name: '详情', exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(viewer).toBeVisible();
    await expect(sourceLabel.getByRole('button', { name: 'RAW', exact: true })).toBeVisible();
    await expect(sourceLabel.getByRole('button', { name: /原图|当前文件/ })).toBeVisible();
    await expect(viewer.locator('.base-image')).toHaveAttribute('src', /:\/\/original\//);
    await page.locator('.dock-tabbar').getByRole('button', { name: '修图', exact: true }).click();
    await curveLabel.click();
    await hslLabel.click();
    await expect(editor.getByRole('slider', { name: '曝光' })).toHaveValue('0.1');
    await expect(editor.getByRole('slider', { name: '色温' })).toHaveValue('0.02');
    await expect(editor.getByRole('slider', { name: '色调' })).toHaveValue('-0.02');
    await presetButton.click();
    await expect(presetPage.getByRole('button', { name: '暖色', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await presetPage.getByRole('button', { name: '返回照片' }).click();
    for (const { name, raw: adjustment } of lightSliders) await expect(slider(name)).toHaveValue(String(adjustment));
    await expect(middle).toHaveAccessibleName('控制点 2，输入 128，输出 136');
    await expect(editor.getByRole('slider', { name: '色相', exact: true })).toHaveValue('100');
    await expect(firstPhoto.getByRole('img', { name: '已修图' })).toBeVisible();
    await viewer.getByRole('button', { name: '关闭看图' }).click();
    await expect(card.getByRole('img', { name: '已修图' })).toBeVisible();
    await expect(card.locator('img[src*="develop="]')).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => {
      const webContents = BrowserWindow.getAllWindows()[0]!.webContents;
      const state = globalThis as typeof globalThis & { publishedDrag?: string[] };
      webContents.startDrag = ({ files }) => { state.publishedDrag = files ?? []; };
    });
    await card.dispatchEvent('dragstart', { dataTransfer: await page.evaluateHandle(() => new DataTransfer()) });
    await expect.poll(async () => app.evaluate(() => {
      const state = globalThis as typeof globalThis & { publishedDrag?: string[] };
      return state.publishedDrag?.map((file) => file.split(/[/\\]/u).at(-1));
    })).toEqual(['sample-developed.jpg']);
    const dragged = await app.evaluate(() => {
      const state = globalThis as typeof globalThis & { publishedDrag?: string[] };
      return state.publishedDrag?.[0];
    });
    expect(await fingerprint(dragged!)).toBe(exported);
    const secondCard = page.locator('.catalog-card').filter({ hasText: 'second.jpg' });
    await card.click();
    await secondCard.click({ modifiers: ['ControlOrMeta'] });
    await expect(card).toHaveAttribute('aria-selected', 'true');
    await expect(secondCard).toHaveAttribute('aria-selected', 'true');
    await secondCard.press('Space');
    await viewer.locator('.canvas-wrap').press('d');
    await expect(editor.getByRole('slider', { name: '色温' })).toHaveValue('0');
    await editor.getByRole('slider', { name: '色温' }).press('ArrowRight');
    await expect(nextPhoto.getByRole('img', { name: '已修图' })).toBeVisible();
    expect(await Promise.all([fingerprint(raw), fingerprint(jpeg)])).toEqual(originals);

    await app.close();
    appClosed = true;
    const reopened = new CatalogService(databasePath);
    try {
      const sources = reopened.listAssetPage({ mergeRawPairs: false, limit: 10 }).items;
      const rawAsset = sources.find((item) => item.fileName === path.basename(raw))!;
      const jpegAsset = sources.find((item) => item.fileName === path.basename(jpeg))!;
      expect(reopened.getPhotoDevelopEdits(rawAsset.id)).toEqual({
        exposure: 0.1, temperature: 0.02, tint: -0.02, preset: 'warm', strength: 0.65,
        curves: {
          rgb: [{ x: 0, y: 0 }, { x: 128, y: 136 }, { x: 255, y: 255 }],
          red: [{ x: 0, y: 0 }, { x: 128, y: 120 }, { x: 255, y: 255 }]
        },
        hsl: { red: { hue: 100, saturation: -100, lightness: 1 } },
        bypassed: {},
        masks: [
          expect.objectContaining({ kind: 'linear', exposure: 4, enabled: true, inverted: false }),
          expect.objectContaining({ kind: 'radial', exposure: -4, enabled: true, inverted: true, feather: 0.51 }),
          expect.objectContaining({ kind: 'brush', exposure: 4, radius: 0.035, components: [
            expect.objectContaining({ operation: 'subtract', shape: expect.objectContaining({ kind: 'brush', radius: 0.04 }) }),
            expect.objectContaining({ operation: 'intersect', shape: expect.objectContaining({ kind: 'color' }) })
          ] })
        ],
        ...Object.fromEntries(lightSliders.map(({ key, raw: value }) => [key, value]))
      });
      expect(reopened.getPhotoDevelopEdits(jpegAsset.id)).toMatchObject({ ...legacy, curves: {}, hsl: {}, masks: [] });
    } finally { reopened.close(); }
  } finally {
    if (!appClosed) await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('autosaves and batches temporary photos without linking them to the catalog', async () => {
  test.skip(!realRaw || !realJpeg, 'Set the real camera pair environment variables.');
  test.setTimeout(120_000);
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-temporary-edit-'));
  const media = path.join(root, 'originals');
  const output = path.join(root, 'exports');
  const userData = path.join(root, 'user-data');
  const files = [path.join(media, 'a.jpg'), path.join(media, 'b.jpg'), path.join(media, 'c.CR3'), path.join(media, 'c.jpg')];
  const launch = (file: string) => electron.launch({
    args: [path.resolve('apps/desktop/out/main/index.js'), file],
    env: { ...process.env, PHOTOALLISAI_USER_DATA: userData }
  });
  await mkdir(media);
  await mkdir(output);
  await Promise.all(files.map((file, index) => copyFile(index === 2 ? realRaw! : realJpeg!, file)));
  const fingerprint = (file: string) => readFile(file).then((bytes) => createHash('sha256').update(bytes).digest('hex'));
  const hashes = await Promise.all(files.map(fingerprint));
  let app = await launch(files[0]!);
  try {
    const page = await app.firstWindow();
    const viewer = page.getByRole('region', { name: '临时看图' });
    await expect(viewer).toBeVisible();
    await expect(page.getByRole('slider', { name: '曝光', exact: true })).toBeHidden();
    await viewer.locator('.canvas-wrap').press('Shift+W');
    const photos = (name: string) => viewer.getByRole('option', { name, exact: true });
    const editor = page.getByRole('region', { name: '照片修图' });
    const maskTab = editor.getByRole('button', { name: '蒙版', exact: true });
    await expect(maskTab).toHaveAttribute('aria-pressed', 'true');
    await viewer.locator('.canvas-wrap').press('Shift+W');
    await expect(maskTab).toHaveAttribute('aria-pressed', 'false');
    const exposure = editor.getByRole('slider', { name: '曝光', exact: true });
    const temperature = editor.getByRole('slider', { name: '色温', exact: true });
    await expect(viewer.getByRole('img', { name: '修图预览' })).toBeVisible({ timeout: 30_000 });
    await expect(exposure).toHaveValue('0');
    await photos('b.jpg').click();
    await temperature.press('ArrowRight');
    await photos('a.jpg').click({ modifiers: ['ControlOrMeta'] });
    await expect(photos('a.jpg')).toHaveAttribute('aria-selected', 'true');
    await expect(photos('b.jpg')).toHaveAttribute('aria-selected', 'true');
    await exposure.press('ArrowRight');
    await expect(photos('a.jpg').getByRole('img', { name: '已修图' })).toBeVisible();
    await expect(photos('b.jpg').getByRole('img', { name: '已修图' })).toBeVisible();
    await photos('b.jpg').click();
    await expect(exposure).toHaveValue('0.1');
    await expect(temperature).toHaveValue('0.02');

    const menuAction = async (file: string, label: string) => {
      await photos(file).click({ button: 'right' });
      await page.getByRole('menuitem', { name: label, exact: true }).click();
    };
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await viewer.locator('.canvas-wrap').press(`${mod}+Shift+c`);
    await expect(editor.getByText('已复制调整项')).toBeVisible();
    await photos('c.jpg').click();
    await expect(exposure).toHaveValue('0');
    await expect(viewer.locator('.version-switcher')).toHaveText('RAW');
    await viewer.locator('.canvas-wrap').press(`${mod}+Shift+v`);
    await expect(exposure).toHaveValue('0.1');
    await expect(temperature).toHaveValue('0.02');
    await expect(photos('c.jpg').getByRole('img', { name: '已修图' })).toBeVisible();
    await expect(photos('c.CR3').getByRole('img', { name: '已修图' })).toBeVisible();
    const preview = viewer.getByRole('img', { name: '修图预览' });
    const whites = editor.getByRole('slider', { name: '白色色阶' });
    await whites.scrollIntoViewIfNeeded();
    const whiteBox = (await whites.boundingBox())!;
    await page.keyboard.down('Alt');
    try {
      await page.mouse.move(whiteBox.x + whiteBox.width / 2, whiteBox.y + whiteBox.height / 2);
      await page.mouse.down();
      try {
        await page.mouse.move(whiteBox.x + whiteBox.width * 0.66, whiteBox.y + whiteBox.height / 2);
        await expect(preview).toHaveAttribute('src', /^data:image\/png;base64,/);
      } finally { await page.mouse.up(); }
      await expect(preview).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
    } finally { await page.keyboard.up('Alt'); }
    await viewer.locator('.canvas-wrap').press(`${mod}+Shift+r`);
    await expect(exposure).toHaveValue('0');
    await expect(photos('c.jpg').getByRole('img', { name: '已修图' })).toHaveCount(0);

    await photos('c.CR3').click();
    await expect(viewer.locator('.version-switcher')).toHaveText('RAW');
    await page.locator('.dock-tabbar').getByRole('button', { name: '详情', exact: true }).click();
    await expect(viewer.locator('.base-image')).toHaveAttribute('alt', 'c.jpg');
    await viewer.locator('.canvas-wrap').press('d');
    await expect(exposure).toHaveValue('0');

    await photos('a.jpg').click();
    await photos('b.jpg').click({ modifiers: ['Shift'] });
    await expect(photos('a.jpg')).toHaveAttribute('aria-selected', 'true');
    await expect(photos('b.jpg')).toHaveAttribute('aria-selected', 'true');
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, output);
    await menuAction('b.jpg', '导出 JPEG…');
    await expect(page.getByRole('status').filter({ hasText: '已导出 2 张 JPEG' })).toBeVisible({ timeout: 35_000 });
    expect((await readdir(output)).sort()).toEqual(['a-developed.jpg', 'b-developed.jpg']);
    expect(await page.evaluate(() => window.desktopApi.listCatalogFolders())).toEqual([]);
    await photos('b.jpg').click();
    const canvas = viewer.locator('.canvas-wrap');
    await canvas.press('r');
    const cropView = viewer.getByRole('img', { name: '裁剪画布' });
    await expect(cropView).toBeVisible();
    await editor.getByRole('combobox', { name: '裁剪宽高比' }).selectOption('4:5');
    await canvas.press('x');
    await editor.getByRole('button', { name: '完成裁剪' }).click();
    await expect(cropView).toHaveCount(0);
    await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth / image.naturalHeight)).toBeCloseTo(1.25, 1);
    await editor.getByRole('slider', { name: '自然饱和度', exact: true }).press('ArrowRight');
    await editor.getByRole('slider', { name: '全局饱和度', exact: true }).press('ArrowLeft');
    await editor.getByText('细节', { exact: true }).click();
    const sharp = editor.getByRole('slider', { name: '锐化数量' });
    await sharp.press('End');
    await editor.getByRole('slider', { name: '亮度降噪', exact: true }).press('End');
    const sharpeningMask = editor.getByRole('slider', { name: '锐化蒙版' });
    await expect(sharpeningMask).toBeHidden();
    await editor.getByText('高级细节', { exact: true }).click();
    await sharpeningMask.scrollIntoViewIfNeeded();
    const maskBox = (await sharpeningMask.boundingBox())!;
    await page.keyboard.down('Alt');
    try {
      await page.mouse.move(maskBox.x + maskBox.width * .5, maskBox.y + maskBox.height * .5);
      await page.mouse.down();
      try { await expect(preview).toHaveAttribute('src', /^data:image\/png;base64,/); }
      finally { await page.mouse.up(); }
    } finally { await page.keyboard.up('Alt'); }
    await expect(preview).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
    await expect(editor.getByText('调整已自动保存')).toBeVisible();
    await app.close();

    app = await launch(files[1]!);
    const reopened = await app.firstWindow();
    await reopened.getByRole('region', { name: '临时看图' }).locator('.canvas-wrap').press('d');
    const restored = reopened.getByRole('region', { name: '照片修图' });
    await expect(restored.getByRole('slider', { name: '曝光', exact: true })).toHaveValue('0.1');
    await expect(restored.getByRole('slider', { name: '色温', exact: true })).toHaveValue('0.02');
    await restored.getByText('细节', { exact: true }).click();
    await expect(restored.getByRole('slider', { name: '锐化数量' })).toHaveValue('150');
    await expect(restored.getByRole('slider', { name: '亮度降噪', exact: true })).toHaveValue('100');
    await expect(restored.getByRole('slider', { name: '自然饱和度', exact: true })).toHaveValue('1');
    await expect(restored.getByRole('slider', { name: '全局饱和度', exact: true })).toHaveValue('-1');
    const reopenedPreview = reopened.getByRole('img', { name: '修图预览' });
    await expect.poll(() => reopenedPreview.evaluate((image: HTMLImageElement) => image.naturalWidth / image.naturalHeight)).toBeCloseTo(1.25, 1);
    expect((await readdir(media)).sort()).toEqual(files.map((file) => path.basename(file)).sort());
    expect(await Promise.all(files.map(fingerprint))).toEqual(hashes);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
