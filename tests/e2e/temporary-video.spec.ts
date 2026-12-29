import { execFile as execFileCallback } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { _electron as electron, expect, test } from '@playwright/test';

const execFile = promisify(execFileCallback);
const requireDesktop = createRequire(path.resolve('apps/desktop/package.json'));

test('navigates through videos and shows filmstrip duration in temporary and catalog viewers', async () => {
  test.setTimeout(90_000);
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-temporary-video-'));
  const sourceFolder = path.join(directory, 'source');
  await mkdir(sourceFolder);
  const source = path.join(sourceFolder, 'clip.mp4');
  const ffmpeg = (requireDesktop('@ffmpeg-installer/ffmpeg') as { path: string }).path;
  await execFile(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=15', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source], { timeout: 15_000 });
  const image = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
  await Promise.all(['a.jpg', 'z.jpg'].map((name) => copyFile(image, path.join(sourceFolder, name))));
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js'), source], env: { ...process.env, PHOTOALLISAI_USER_DATA: path.join(directory, 'user-data') } });
  try {
    const page = await app.firstWindow();
    const viewer = page.getByRole('region', { name: '临时看图', exact: true });
    await expect(viewer).toBeVisible({ timeout: 25_000 });
    const video = viewer.locator('video');
    await expect(video).toBeVisible();
    const protocol = await page.evaluate(async (id) => { const response = await fetch(`photovideo://temporary/${id}`, { headers: { Range: 'bytes=0-1023' } }); return { status: response.status, type: response.headers.get('content-type'), length: (await response.arrayBuffer()).byteLength }; }, await video.evaluate((element) => element.getAttribute('src')!.split('/').at(-1)!));
    expect(protocol).toEqual({ status: 206, type: 'video/mp4', length: 1_024 });
    await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
    await video.evaluate(async (element) => { await (element as HTMLVideoElement).play(); });
    await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.desktopApi.listCatalogFolders())).toEqual([]);
    const temporaryBadge = viewer.getByRole('option', { name: 'clip.mp4', exact: true }).getByLabel('视频时长 0:01', { exact: true });
    await expect(temporaryBadge).toBeVisible({ timeout: 15_000 });
    expect(await temporaryBadge.evaluate((badge) => {
      const card = badge.parentElement!.getBoundingClientRect();
      const position = badge.getBoundingClientRect();
      return card.right - position.right < 20 && card.bottom - position.bottom < 45;
    })).toBe(true);
    await viewer.getByRole('slider', { name: '播放进度' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(viewer.locator('.viewer-title')).toContainText('z.jpg');
    await page.keyboard.press('ArrowLeft');
    await expect(viewer.locator('.viewer-title')).toContainText('clip.mp4');
    await page.keyboard.press('ArrowLeft');
    await expect(viewer.locator('.viewer-title')).toContainText('a.jpg');

    await viewer.getByRole('button', { name: '关闭看图' }).click();
    await expect(viewer).toBeHidden();
    await page.evaluate(() => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!;
      Object.defineProperty(HTMLMediaElement.prototype, 'src', {
        ...descriptor,
        set(value: string) {
          if (!this.isConnected && value.startsWith('photovideo://asset/')) throw new Error('A gallery badge created a video player');
          descriptor.set!.call(this, value);
        }
      });
    });
    await app.evaluate(({ dialog }, { folder, emptyPath }) => {
      // A packaged app may start without external CLI tools on its PATH.
      for (const key of Object.keys(process.env)) if (key.toUpperCase() === 'PATH') delete process.env[key];
      process.env.PATH = emptyPath;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder], bookmarks: [] });
    }, { folder: sourceFolder, emptyPath: directory });
    await page.getByRole('button', { name: '添加关联文件夹' }).click();
    await expect(page.getByLabel('视频时长 0:01', { exact: true })).toBeVisible({ timeout: 15_000 });
    const card = page.getByRole('option', { name: /clip\.mp4/ });
    const thumbnail = card.locator('img.is-ready').first();
    await expect(thumbnail).toBeVisible();
    expect(await thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await page.getByRole('option', { name: 'a.jpg', exact: true }).dblclick();
    const linkedViewer = page.getByRole('region', { name: '看图', exact: true });
    const linkedBadge = linkedViewer.getByRole('option', { name: 'clip.mp4', exact: true }).getByLabel('视频时长 0:01', { exact: true });
    await expect(linkedBadge).toBeVisible();
    await linkedViewer.locator('.canvas-wrap').focus();
    await page.keyboard.press('ArrowRight');
    const linkedVideo = linkedViewer.locator('video');
    await expect.poll(() => linkedVideo.evaluate((element) => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
    await expect(linkedViewer.locator('.canvas-wrap')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(linkedViewer.locator('.viewer-title')).toContainText('z.jpg');
    await page.keyboard.press('ArrowLeft');
    await expect(linkedViewer.locator('.viewer-title')).toContainText('clip.mp4');
    await linkedViewer.getByRole('slider', { name: '音量' }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(linkedViewer.locator('.viewer-title')).toContainText('a.jpg');
    await page.keyboard.press('ArrowRight');
    await expect(linkedVideo).toBeVisible();
    const details = page.locator('.dock-tabbar').getByRole('button', { name: '详情', exact: true });
    if (await details.getAttribute('aria-pressed') !== 'true') await details.click();
    const social = page.getByRole('region', { name: '社媒链接' });
    await social.getByRole('button', { name: '添加社媒链接' }).click();
    await social.getByRole('textbox', { name: '平台名称' }).fill('抖音');
    const url = social.getByRole('textbox', { name: '发布链接' });
    await url.fill('https://example.com/video');
    await url.blur();
    const videoId = await linkedViewer.getByRole('option', { name: 'clip.mp4', exact: true }).getAttribute('data-asset-id');
    await expect.poll(() => page.evaluate((id) => window.desktopApi.listCatalogSocialLinks([id!]), videoId))
      .toMatchObject({ links: [{ platform: '抖音', url: 'https://example.com/video' }] });
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
