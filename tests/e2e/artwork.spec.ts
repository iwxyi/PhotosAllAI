import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('places the same artwork on photos and clips and preserves it through export and reopen', async () => {
  test.setTimeout(75_000);
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-artwork-'));
  const userData = path.join(root, 'user');
  const media = path.join(root, 'media');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(media);
  const require = createRequire(path.resolve('apps/desktop/package.json'));
  const ffmpeg = (require('@ffmpeg-installer/ffmpeg') as { path: string }).path;
  const run = promisify(execFile);
  const source = path.join(media, 'photo.jpg');
  await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x180', '-frames:v', '1', source]);
  await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=15:d=2', '-c:v', 'libx264', path.join(media, 'clip.mp4')]);
  const original = await readFile(source);
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([media]);
  const photoId = catalog.listAssetPage({ mediaType: 'image' }).items[0]!.id;
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await page.evaluate(() => localStorage.setItem('photoallisai.dock-groups.v1', JSON.stringify({
      left: ['navigation'], right: ['details', 'develop', 'edit', 'ai', 'agent'],
      activeLeft: 'navigation', activeRight: 'details'
    })));
    await page.reload();
    const dockTab = page.locator('.dock-tabbar').getByRole('button', { name: '素材', exact: true });
    const dock = page.getByRole('complementary', { name: '素材' });
    await expect(dockTab).toBeVisible();
    await expect(dockTab.locator('..').locator('xpath=preceding-sibling::*[1]')).toContainText('剪辑');
    await page.locator('.catalog-card').filter({ hasText: 'photo.jpg' }).dblclick();
    await dockTab.click();
    await expect(dock.getByRole('group', { name: '对象设置' })).toHaveCount(0);
    await dock.getByRole('button', { name: '贴纸', exact: true }).click();
    await dock.getByRole('button', { name: '爱心', exact: true }).click();
    await expect(page.getByRole('button', { name: '选中爱心' })).toBeVisible();
    await expect(dock.getByRole('group', { name: '对象设置' })).toBeVisible();
    await expect.poll(async () => (await page.evaluate((id) => window.desktopApi.getPhotoArtwork(id), photoId)).map(({ kind }) => kind)).toEqual(['sticker']);
    await page.getByRole('button', { name: '关闭看图' }).click();
    await page.locator('.catalog-card').filter({ hasText: 'photo.jpg' }).dblclick();
    await expect(page.getByRole('button', { name: '选中爱心' })).toBeVisible();
    const photoOutput = path.join(root, 'decorated.jpg');
    await app.evaluate(({ dialog }, target) => {
      const previous = dialog.showSaveDialog;
      dialog.showSaveDialog = async () => { dialog.showSaveDialog = previous; return { canceled: false, filePath: target }; };
    }, photoOutput);
    await page.evaluate((id) => window.desktopApi.exportPhotoDevelop({ assetIds: [id] }), photoId);
    const sampled = await run(ffmpeg, ['-v', 'error', '-i', photoOutput, '-vf', 'format=rgb24,crop=1:1:160:90',
      '-frames:v', '1', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
    expect(sampled.stdout[0]).toBeGreaterThan(160);
    expect(await readFile(source)).toEqual(original);

    await page.getByRole('button', { name: '关闭看图' }).click();
    await page.locator('.catalog-card').filter({ hasText: 'clip.mp4' }).dblclick();
    await page.getByRole('button', { name: '编辑视频', exact: true }).click();
    const editDock = page.getByRole('complementary', { name: '剪辑' });
    await expect(editDock.getByRole('button', { name: '转场', exact: true })).toBeVisible();
    await expect(editDock.getByRole('button', { name: '文字', exact: true })).toHaveCount(0);
    await dockTab.click();
    await expect(dock.getByRole('button', { name: '转场', exact: true })).toHaveCount(0);
    await dock.getByRole('button', { name: '文字', exact: true }).click();
    await dock.getByRole('button', { name: '添加文字' }).click();
    await dock.getByRole('textbox', { name: '文字内容' }).fill('进站 & 回家');
    await expect(page.getByRole('button', { name: '选中进站 & 回家' })).toBeVisible();
    await dock.getByRole('button', { name: '特效', exact: true }).click();
    await dock.getByRole('button', { name: '暖光', exact: true }).click();
    const editor = page.getByRole('main', { name: '视频编辑' });
    await expect(editor.locator('.artwork-canvas img')).toBeVisible();
    await expect(dock.getByRole('slider', { name: '强度' })).toBeVisible();
    await expect.poll(async () => (await page.evaluate(() => window.desktopApi.listVideoProjects()))[0]?.timeline.clips[0]?.artwork?.map(({ kind }) => kind))
      .toEqual(['text', 'effect']);
    const videoOutput = path.join(root, 'decorated.mkv');
    await app.evaluate(({ dialog }, target) => {
      const previous = dialog.showSaveDialog;
      dialog.showSaveDialog = async () => { dialog.showSaveDialog = previous; return { canceled: false, filePath: target }; };
    }, videoOutput);
    await editor.getByRole('button', { name: '导出', exact: true }).click();
    await expect(editor.getByText(/导出完成/)).toBeVisible({ timeout: 15_000 });
    const frame = await run(ffmpeg, ['-v', 'error', '-i', videoOutput, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
    let whitePixels = 0;
    for (let i = 0; i < frame.stdout.length; i += 3) {
      if (frame.stdout[i]! > 210 && frame.stdout[i + 1]! > 210 && frame.stdout[i + 2]! > 210) whitePixels++;
    }
    expect(whitePixels).toBeGreaterThan(15);
    await editor.getByRole('button', { name: '返回项目' }).click();
    await page.getByRole('button', { name: '打开工程' }).click();
    await expect(dock).toHaveCount(0);
    await expect(editor.locator('.artwork-canvas img')).toBeVisible();
    await dockTab.click();
    await expect(page.getByRole('button', { name: '选中进站 & 回家' })).toBeVisible();
    await page.getByRole('button', { name: '选中进站 & 回家' }).click();
    await expect(dock.getByRole('textbox', { name: '文字内容' })).toHaveValue('进站 & 回家');
    await dock.getByRole('button', { name: '删除对象' }).click();
    await expect(page.getByRole('button', { name: '选中进站 & 回家' })).toHaveCount(0);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
