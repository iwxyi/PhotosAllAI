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
  for (const [name, seconds, size] of [['first.mp4', 2, '320x180'], ['second.mp4', 3, '180x320']] as const) {
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=15`, '-t', String(seconds), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(media, name)]);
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
    await expect(page.getByRole('combobox', { name: '画布比例' })).toHaveValue('original');
    await expect.poll(() => page.locator('.video-editor-frame video').evaluate((video) => {
      const frame = video.closest('.video-editor-frame')!.getBoundingClientRect();
      return Math.abs(frame.width / frame.height - (video as HTMLVideoElement).videoWidth / (video as HTMLVideoElement).videoHeight);
    })).toBeLessThan(.01);
    await expect.poll(() => page.locator('.video-editor-thumb').count()).toBeGreaterThan(1);
    await expect.poll(() => page.locator('.video-editor-thumb').first().evaluate((image) => {
      const thumb = image as HTMLImageElement;
      const bounds = thumb.getBoundingClientRect();
      return Math.abs(bounds.width / bounds.height - thumb.naturalWidth / thumb.naturalHeight);
    })).toBeLessThan(.01);
    await expect(page.locator('.video-editor-crop-shade')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '时间轴' })).toHaveCount(0);
    await page.evaluate(() => localStorage.setItem('photoallisai.shortcuts.v1', JSON.stringify({ videoPlayPause: 'K' })));
    await page.locator('.video-editor-time-scale').click({ position: { x: 10, y: 8 } });
    await page.keyboard.press('K');
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('paused', false);
    await page.keyboard.press('K');
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('paused', true);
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
    await expect(page.locator('.video-editor-time-tick')).toHaveCount(3);
    await expect(page.locator('.video-editor-time-tick').nth(1)).toHaveText('00:01');
    const tickText = await page.locator('.video-editor-time-tick').allTextContents();
    expect(tickText).toEqual(['00:00', '00:01', '00:02']);
    const snapBounds = await page.getByRole('button', { name: '时间线吸附' }).boundingBox();
    const zoomBounds = await page.getByRole('button', { name: '时间线放大' }).boundingBox();
    expect(snapBounds!.x).toBeGreaterThan(zoomBounds!.x);
    const cropTool = page.locator('.video-editor-timeline-toolbar').getByRole('button', { name: '裁剪模式' });
    await expect(cropTool).toBeVisible();
    expect((await cropTool.boundingBox())!.y).toBeLessThan(initialAlignment.scaleBottom);
    const initialClipWidth = (await page.locator('.video-editor-clip').first().boundingBox())!.width;
    await page.getByRole('button', { name: '时间线放大' }).click();
    await expect.poll(() => page.locator('.video-editor-clip').first().evaluate((item) => item.getBoundingClientRect().width)).toBeGreaterThan(initialClipWidth);
    await page.getByRole('button', { name: '适配整段时间线' }).click();
    await expect(page.getByRole('button', { name: '时间线吸附' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '时间线吸附' }).click();
    await expect(page.getByRole('button', { name: '时间线吸附' })).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: '时间线吸附' }).click();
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
    await expect(page.getByRole('button', { name: '重做' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '拖动片段左边界' })).toHaveCount(2);
    await expect(page.getByRole('button', { name: '拖动片段右边界' })).toHaveCount(2);
    await page.getByRole('combobox', { name: '画布比例' }).selectOption('9:16');
    await expect.poll(() => page.locator('.video-editor-frame').evaluate((frame) => {
      const bounds = frame.getBoundingClientRect();
      return bounds.width / bounds.height;
    })).toBeCloseTo(9 / 16, 1);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.getByRole('combobox', { name: '画布比例' })).toHaveValue('original');
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect(page.getByRole('combobox', { name: '画布比例' })).toHaveValue('9:16');
    const canvasSize = await page.locator('.video-editor-frame').evaluate((frame) => { const bounds = frame.getBoundingClientRect(); return { width: bounds.width, height: bounds.height }; });
    await page.getByRole('combobox', { name: '预览缩放' }).selectOption('0.5');
    await expect.poll(() => page.locator('.video-editor-frame').evaluate((frame) => frame.getBoundingClientRect().width)).toBeCloseTo(canvasSize.width / 2, 0);
    await expect.poll(() => page.locator('.video-editor-frame').evaluate((frame) => { const bounds = frame.getBoundingClientRect(); return bounds.width / bounds.height; })).toBeCloseTo(9 / 16, 1);
    await page.getByRole('combobox', { name: '预览缩放' }).selectOption('fit');
    await page.locator('.video-editor-timeline-toolbar').getByRole('button', { name: '裁剪模式' }).click();
    await expect(page.locator('.video-editor-crop-shade')).toBeVisible();
    await page.locator('.video-editor-timeline-toolbar').getByRole('button', { name: '裁剪模式' }).click();
    await expect(page.locator('.video-editor-crop-shade')).toHaveCount(0);
    await page.getByRole('button', { name: '图库视频' }).click();
    await expect(page.getByRole('complementary', { name: '图库视频' })).toBeVisible();
    await page.locator('.video-editor-media-item').filter({ hasText: 'second.mp4' }).dragTo(page.locator('.video-editor-timeline'));
    await expect(page.locator('.video-editor-clip')).toHaveCount(3);
    await page.getByRole('button', { name: '适配整段时间线' }).click();
    const widths = await page.locator('.video-editor-clip').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().width));
    expect(widths.at(-1)!).toBeGreaterThan(widths[0]!);
    await expect.poll(() => page.locator('.video-editor-clip').last().locator('.video-editor-thumb').first().getAttribute('src')).toContain('data:image/jpeg');
    await expect.poll(() => page.locator('.video-editor-clip').last().locator('.video-editor-thumb').first().evaluate((image) => {
      const thumb = image as HTMLImageElement;
      const bounds = thumb.getBoundingClientRect();
      return Math.abs(bounds.width / bounds.height - thumb.naturalWidth / thumb.naturalHeight);
    })).toBeLessThan(.01);
    const trimClip = page.locator('.video-editor-clip').nth(1);
    const beforeTrim = await trimClip.locator('.video-editor-thumb').first().getAttribute('src');
    const beforeTrimBounds = (await trimClip.boundingBox())!;
    const nextClipBounds = (await page.locator('.video-editor-clip').nth(2).boundingBox())!;
    const trimHandle = (await trimClip.getByRole('button', { name: '拖动片段左边界' }).boundingBox())!;
    await page.mouse.move(trimHandle.x + trimHandle.width / 2, trimHandle.y + trimHandle.height / 2);
    await page.mouse.down();
    await page.mouse.move(trimHandle.x + trimHandle.width / 2 + 24, trimHandle.y + trimHandle.height / 2, { steps: 6 });
    const duringTrimBounds = (await trimClip.boundingBox())!;
    expect(Math.abs(duringTrimBounds.x - beforeTrimBounds.x)).toBeLessThan(2);
    expect(duringTrimBounds.width).toBeLessThan(beforeTrimBounds.width - 15);
    const trimmedSourceStart = await trimClip.locator('.video-editor-filmstrip').getAttribute('title');
    await expect(page.locator('.video-editor-playback-time')).toContainText(trimmedSourceStart!.split(' – ')[0]!);
    expect(await trimClip.locator('.video-editor-thumb').count()).toBeGreaterThan(1);
    const movingStrip = await trimClip.locator('.video-editor-thumb-strip').evaluate((strip) => ({
      transform: getComputedStyle(strip).transform,
      background: getComputedStyle(strip).backgroundImage,
      filmstripBackground: getComputedStyle(strip.parentElement!).backgroundImage
    }));
    expect(movingStrip.transform).not.toBe('none');
    expect(movingStrip.background).toContain('data:image/jpeg');
    expect(movingStrip.filmstripBackground).toBe('none');
    const nextClipDuringTrim = (await page.locator('.video-editor-clip').nth(2).boundingBox())!;
    expect(nextClipDuringTrim.x).toBeLessThan(nextClipBounds.x - 15);
    expect(Math.abs(nextClipDuringTrim.x - duringTrimBounds.x - duringTrimBounds.width - 3)).toBeLessThan(2);
    await page.mouse.up();
    await expect.poll(() => trimClip.evaluate((item) => item.getBoundingClientRect().width)).toBeLessThan(beforeTrimBounds.width);
    await expect.poll(() => trimClip.locator('.video-editor-thumb').first().getAttribute('src')).not.toBe(beforeTrim);
    await expect.poll(() => page.locator('.video-editor-frame').evaluate((frame) => {
      const bounds = frame.getBoundingClientRect();
      return bounds.width / bounds.height;
    })).toBeCloseTo(9 / 16, 1);
    await expect(page.locator('.video-editor-clip')).toHaveCount(3);
    const trimmedWidth = (await trimClip.boundingBox())!.width;
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect.poll(() => trimClip.evaluate((item) => item.getBoundingClientRect().width)).toBeGreaterThan(trimmedWidth);
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect.poll(() => trimClip.evaluate((item) => item.getBoundingClientRect().width)).toBeLessThan(trimmedWidth + 1);
    const firstClip = (await page.locator('.video-editor-clip').first().boundingBox())!;
    const lastClip = (await page.locator('.video-editor-clip').last().boundingBox())!;
    await page.mouse.move(lastClip.x + lastClip.width / 2, lastClip.y + lastClip.height / 2);
    await page.mouse.down();
    await page.mouse.move(firstClip.x + firstClip.width / 2, firstClip.y + firstClip.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('.video-editor-clip').first().locator('.video-editor-clip-name')).toHaveText('second.mp4');
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.locator('.video-editor-clip').first().locator('.video-editor-clip-name')).toHaveText('first.mp4');
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect(page.locator('.video-editor-clip').first().locator('.video-editor-clip-name')).toHaveText('second.mp4');
    await page.locator('.video-editor-time-scale').click({ position: { x: 38, y: 8 } });
    await page.getByRole('button', { name: '保留播放头左侧' }).click();
    await expect(page.locator('.video-editor-clip')).toHaveCount(1);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.locator('.video-editor-clip')).toHaveCount(3);
    await page.locator('.video-editor-time-scale').click({ position: { x: 38, y: 8 } });
    await page.getByRole('button', { name: '保留播放头右侧' }).click();
    await expect(page.locator('.video-editor-clip')).toHaveCount(3);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.locator('.video-editor-ruler-playhead')).toBeVisible();
    for (let index = 0; index < 10; index += 1) await page.getByRole('button', { name: '时间线缩小' }).click();
    await expect.poll(() => page.locator('.video-editor-clip').first().evaluate((item) => item.getBoundingClientRect().width)).toBeLessThanOrEqual(45);
    await expect(page.locator('.video-editor-clip-delete')).toHaveCount(0);
    await page.locator('.video-editor-clip').first().click({ button: 'right', position: { x: 14, y: 40 } });
    await expect(page.getByRole('menu', { name: '片段操作' })).toBeVisible();
    await page.getByRole('menuitem', { name: '向右移动' }).click();
    await expect(page.locator('.video-editor-clip').first().locator('.video-editor-clip-name')).toHaveText('first.mp4');
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.locator('.video-editor-clip').first().locator('.video-editor-clip-name')).toHaveText('second.mp4');
    await page.locator('.video-editor-clip').first().click({ button: 'right', position: { x: 14, y: 40 } });
    await page.getByRole('menuitem', { name: /删除片段/ }).click();
    await expect(page.locator('.video-editor-clip')).toHaveCount(2);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.locator('.video-editor-clip')).toHaveCount(3);
    await page.getByRole('button', { name: '导出选项' }).click();
    await expect(page.getByRole('menuitemradio', { name: '新增视频' })).toBeVisible();
    await expect(page.locator('.video-editor-export')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('keeps ruler ticks visible after scrolling through a long video', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-long-video-editor-'));
  const userData = path.join(directory, 'user-data');
  const media = path.join(directory, 'media');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(media);
  const ffmpeg = (createRequire(path.resolve('apps/desktop/package.json'))('@ffmpeg-installer/ffmpeg') as { path: string }).path;
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=32x18:r=1/60:d=3600', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(media, 'long.mp4')]);
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([media]);
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('radio', { name: '视频', exact: true }).click();
    await page.locator('.catalog-card').filter({ hasText: 'long.mp4' }).dblclick();
    await page.keyboard.press('D');
    await expect(page.getByRole('main', { name: '视频编辑' })).toBeVisible();
    await expect.poll(() => page.locator('.video-editor-clip').evaluate((clip) => clip.getBoundingClientRect().width)).toBeGreaterThan(200_000);
    await page.locator('.video-editor-ruler').evaluate((ruler) => { ruler.scrollLeft = 72 * 3000; });
    await expect.poll(() => page.locator('.video-editor-time-tick').evaluateAll((ticks) => ticks.filter((tick) => {
      const bounds = tick.getBoundingClientRect();
      const viewport = tick.closest('.video-editor-ruler')!.getBoundingClientRect();
      return bounds.right > viewport.left && bounds.left < viewport.right;
    }).length)).toBeGreaterThan(2);
    await expect.poll(() => page.locator('.video-editor-time-tick').evaluateAll((ticks) => ticks.filter((tick) => {
      const bounds = tick.getBoundingClientRect();
      const viewport = tick.closest('.video-editor-ruler')!.getBoundingClientRect();
      return bounds.right > viewport.left && bounds.left < viewport.right;
    }).map((tick) => tick.textContent))).toContain('50:00');
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
