import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('opens the video editor from the viewer and lays out appended clips on the edit timeline', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-video-editor-'));
  const userData = path.join(directory, 'user-data');
  const media = path.join(directory, 'media');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(media);
  const ffmpeg = (createRequire(path.resolve('apps/desktop/package.json'))('@ffmpeg-installer/ffmpeg') as { path: string }).path;
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  for (const [name, seconds] of [['first.mp4', 2], ['second.mp4', 3]] as const) {
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15', '-t', String(seconds), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(media, name)]);
  }
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([media]);
  expect(catalog.listAssetPage({ mediaType: 'video', limit: 10 }).items).toHaveLength(2);
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    expect(await page.evaluate(() => window.desktopApi.listCatalogAssetPage({ mediaType: 'video', limit: 10 }))).toMatchObject({ totalCount: 2 });
    await page.getByRole('radio', { name: '视频', exact: true }).click();
    await expect(page.locator('.catalog-card')).toHaveCount(2);
    await page.locator('.catalog-card').filter({ hasText: 'first.mp4' }).dblclick();
    await expect(page.locator('.video-viewer')).toBeVisible();
    await page.keyboard.press('D');
    await expect(page.getByRole('main', { name: '视频编辑' })).toBeVisible();
    await expect(page.locator('.video-editor-clip')).toHaveCount(1);
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('readyState', 4);
    await expect(page.getByRole('combobox', { name: '画面比例' })).toHaveValue('original');
    await expect.poll(() => page.locator('.video-editor-frame video').evaluate((video) => {
      const frame = video.closest('.video-editor-frame')!.getBoundingClientRect();
      return Math.abs(frame.width / frame.height - (video as HTMLVideoElement).videoWidth / (video as HTMLVideoElement).videoHeight);
    })).toBeLessThan(.01);
    await expect.poll(() => page.locator('.video-editor-thumb').count()).toBe(4);
    await expect(page.locator('.video-editor-crop-shade')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '时间轴' })).toHaveCount(0);
    const clip = page.locator('.video-editor-clip').first();
    await expect(clip.locator('.video-editor-clip-name')).toHaveText('first.mp4');
    const initialAlignment = await page.evaluate(() => {
      const tick = document.querySelector('.video-editor-time-tick')!.getBoundingClientRect();
      const clip = document.querySelector('.video-editor-clip')!.getBoundingClientRect();
      const scale = document.querySelector('.video-editor-time-scale')!.getBoundingClientRect();
      return { tickX: tick.x, clipX: clip.x, scaleBottom: scale.bottom, clipTop: clip.top };
    });
    expect(Math.abs(initialAlignment.tickX - initialAlignment.clipX)).toBeLessThan(1);
    expect(initialAlignment.scaleBottom).toBeLessThan(initialAlignment.clipTop);
    const trackBounds = (await page.locator('.video-editor-ruler').boundingBox())!;
    const playhead = (await page.getByRole('button', { name: '拖动播放指针' }).boundingBox())!;
    expect(playhead.y + playhead.height).toBeLessThan(initialAlignment.clipTop);
    await page.mouse.move(playhead.x + playhead.width / 2, playhead.y + playhead.height / 2);
    await page.mouse.down();
    await page.mouse.move(trackBounds.x + 90, playhead.y + playhead.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => page.locator('.video-editor-ruler-playhead').evaluate((item) => parseFloat((item as HTMLElement).style.left))).toBeGreaterThan(0);
    await page.getByRole('button', { name: '分割片段' }).click();
    await expect(page.locator('.video-editor-clip')).toHaveCount(2);
    await expect(page.getByRole('button', { name: '拖动片段左边界' })).toHaveCount(2);
    await expect(page.getByRole('button', { name: '拖动片段右边界' })).toHaveCount(2);
    await page.getByRole('combobox', { name: '画面比例' }).selectOption('9:16');
    await expect.poll(() => page.locator('.video-editor-frame').evaluate((frame) => {
      const bounds = frame.getBoundingClientRect();
      return bounds.width / bounds.height;
    })).toBeCloseTo(9 / 16, 1);
    await page.getByRole('button', { name: '裁剪模式' }).click();
    await expect(page.locator('.video-editor-crop-shade')).toBeVisible();
    await page.getByRole('button', { name: '裁剪模式' }).click();
    await expect(page.locator('.video-editor-crop-shade')).toHaveCount(0);
    await page.getByRole('button', { name: '图库视频' }).click();
    await expect(page.getByRole('complementary', { name: '图库视频' })).toBeVisible();
    await page.locator('.video-editor-media-item').filter({ hasText: 'second.mp4' }).dragTo(page.locator('.video-editor-timeline'));
    await expect(page.locator('.video-editor-clip')).toHaveCount(3);
    const widths = await page.locator('.video-editor-clip').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().width));
    expect(widths.at(-1)!).toBeGreaterThan(widths[0]!);
    await expect.poll(() => page.locator('.video-editor-clip').last().locator('.video-editor-thumb').first().getAttribute('src')).toContain('data:image/jpeg');
    const beforeTrim = await page.locator('.video-editor-clip').last().locator('.video-editor-thumb').first().getAttribute('src');
    const trimHandle = (await page.locator('.video-editor-clip').last().getByRole('button', { name: '拖动片段左边界' }).boundingBox())!;
    await page.mouse.move(trimHandle.x + trimHandle.width / 2, trimHandle.y + trimHandle.height / 2);
    await page.mouse.down();
    await page.mouse.move(trimHandle.x + trimHandle.width / 2 + 24, trimHandle.y + trimHandle.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => page.locator('.video-editor-clip').last().evaluate((item) => item.getBoundingClientRect().width)).toBeLessThan(widths.at(-1)!);
    await expect.poll(() => page.locator('.video-editor-clip').last().locator('.video-editor-thumb').first().getAttribute('src')).not.toBe(beforeTrim);
    await expect(page.locator('.video-editor-clip')).toHaveCount(3);
    await page.locator('.video-editor-clip').last().dragTo(page.locator('.video-editor-clip').first());
    await expect(page.locator('.video-editor-clip').first().locator('.video-editor-clip-name')).toHaveText('second.mp4');
    await expect(page.locator('.video-editor-ruler-playhead')).toBeVisible();
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
