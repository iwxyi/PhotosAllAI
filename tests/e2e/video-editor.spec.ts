import { copyFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

async function videoTimestamps(file: string): Promise<number[]> {
  const ffprobe = (createRequire(path.resolve('apps/desktop/package.json'))('ffprobe-static') as { path: string }).path;
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { stdout } = await promisify(execFile)(ffprobe, ['-v', 'error', '-select_streams', 'v:0',
    '-show_packets', '-show_entries', 'packet=pts_time,flags:format=start_time', '-of', 'json', file]);
  const { packets, format } = JSON.parse(stdout) as {
    packets: Array<{ pts_time: string; flags: string }>; format: { start_time?: string };
  };
  const start = Number(format.start_time ?? '0');
  return packets
    .filter(({ flags }) => !flags.includes('D'))
    .map(({ pts_time }) => Number(pts_time) - start).sort((a, b) => a - b);
}

function expectVideoTimestamps(actual: number[], expected: number[]) {
  expect(actual).toHaveLength(expected.length);
  expect(Math.max(...actual.map((time, index) => Math.abs(time - expected[index]!)))).toBeLessThan(.001);
}

test('previews and exports SpektraLab color on a video with audio', async () => {
  const fixture = process.env.PHOTOALLISAI_VIDEO_FILM_TEST_MP4;
  test.skip(process.platform !== 'darwin' || !fixture || !process.env.PHOTOALLISAI_SPEKTRALAB,
    'Set the local SpektraLab engine directory and an SDR MP4 with audio.');
  test.setTimeout(90_000);
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-video-film-'));
  const userData = path.join(directory, 'user-data');
  const media = path.join(directory, 'media');
  const output = process.env.PHOTOALLISAI_VIDEO_FILM_TEST_OUTPUT ?? path.join(directory, 'film.mp4');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await Promise.all([mkdir(path.join(userData, 'library'), { recursive: true }), mkdir(media)]);
    await copyFile(fixture!, path.join(media, 'sample.mp4'));
    const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
    try { await catalog.importFolders([media]); }
    finally { catalog.close(); }
    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')],
      env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    const page = await app.firstWindow();
    await page.locator('.catalog-card').filter({ hasText: 'sample.mp4' }).dblclick();
    await page.keyboard.press('D');
    const editor = page.getByRole('main', { name: '视频编辑' });
    const video = editor.locator('.video-editor-frame video');
    await expect(video).toHaveJSProperty('readyState', 4, { timeout: 20_000 });
    await page.locator('.dock-tabbar').getByRole('button', { name: '剪辑', exact: true }).click();
    const filter = page.getByRole('complementary', { name: '剪辑' }).getByRole('combobox', { name: '滤镜' });
    const frame = editor.locator('.video-editor-frame');
    const original = await frame.screenshot();
    const startPreview = performance.now();
    await filter.selectOption('portra400');
    await expect(editor.locator('.video-editor-film-preview')).toBeVisible({ timeout: 10_000 });
    const firstPreviewMs = performance.now() - startPreview;
    expect((await frame.screenshot()).equals(original)).toBe(false);
    await expect.poll(async () => (await page.evaluate(() => window.desktopApi.listVideoProjects()))[0]?.timeline.clips[0]?.look)
      .toBe('portra400');
    await editor.getByRole('button', { name: '播放', exact: true }).click();
    const playback = await video.evaluate((element: HTMLVideoElement) => new Promise<{ elapsed: number; frames: number; draws: number }>((resolve) => {
      const canvas = element.parentElement!.querySelector('canvas')!;
      const gl = canvas.getContext('webgl2')!;
      const originalDraw = gl.drawArrays;
      let draws = 0;
      gl.drawArrays = (...args) => { originalDraw.call(gl, ...args); draws++; };
      const before = element.getVideoPlaybackQuality();
      const start = element.currentTime;
      window.setTimeout(() => {
        const after = element.getVideoPlaybackQuality();
        gl.drawArrays = originalDraw;
        resolve({ elapsed: element.currentTime - start, draws,
          frames: after.totalVideoFrames - before.totalVideoFrames - after.droppedVideoFrames + before.droppedVideoFrames });
      }, 1400);
    }));
    expect(playback.elapsed).toBeGreaterThan(.7);
    expect(playback.frames).toBeGreaterThan(12);
    expect(playback.draws).toBeGreaterThan(12);
    await video.evaluate((element: HTMLVideoElement) => element.pause());
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, output);
    await editor.getByRole('button', { name: '导出选项' }).click();
    await editor.getByRole('menuitemradio', { name: '兼容模式 · MP4' }).click();
    const startExport = performance.now();
    await editor.getByRole('button', { name: '导出', exact: true }).click();
    await expect(editor.locator('.video-editor-status')).toHaveText(`导出完成：${output}`, { timeout: 60_000 });
    const exportMs = performance.now() - startExport;
    const ffprobe = (createRequire(path.resolve('apps/desktop/package.json'))('ffprobe-static') as { path: string }).path;
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const readStreams = async (file: string) => {
      const info = await promisify(execFile)(ffprobe, ['-v', 'error', '-show_entries',
        'stream=codec_type,start_time,duration,width,height', '-of', 'json', file]);
      return JSON.parse(info.stdout).streams as Array<{ codec_type: string; start_time: string; duration: string }>;
    };
    const [streams, sourceStreams] = await Promise.all([readStreams(output), readStreams(fixture!)]);
    const picture = streams.find(({ codec_type }) => codec_type === 'video')!;
    const sound = streams.find(({ codec_type }) => codec_type === 'audio')!;
    expect(picture).toBeDefined();
    expect(sound).toBeDefined();
    const sourcePicture = sourceStreams.find(({ codec_type }) => codec_type === 'video')!;
    const originalOffset = Number(sourcePicture.start_time) - Number(sourceStreams.find(({ codec_type }) => codec_type === 'audio')?.start_time);
    expect(Math.abs(Number(picture.start_time) - Number(sound.start_time) - originalOffset)).toBeLessThan(.012);
    expectVideoTimestamps(await videoTimestamps(output), await videoTimestamps(fixture!));
    expect(Math.abs(Number(picture.duration) - Number(sourcePicture.duration))).toBeLessThan(.002);
    expect(Math.abs(Number(picture.duration) - Number(sound.duration))).toBeLessThan(.06);
    console.log(JSON.stringify({ firstPreviewMs, playback, exportMs, streams }));
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('retains the source frame clock in VFR film trims and joins', async () => {
  const vfr = process.env.PHOTOALLISAI_VIDEO_FILM_TEST_VFR;
  const second = process.env.PHOTOALLISAI_VIDEO_FILM_TEST_SECOND;
  test.skip(process.platform !== 'darwin' || !vfr || !second || !process.env.PHOTOALLISAI_SPEKTRALAB,
    'Set two real SDR MP4 fixtures with audio, the first with variable frame intervals.');
  test.setTimeout(90_000);
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-video-film-cuts-'));
  const userData = path.join(directory, 'user-data');
  const media = path.join(directory, 'media');
  const outputs = process.env.PHOTOALLISAI_VIDEO_FILM_TEST_CUTS ?? directory;
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await Promise.all([mkdir(path.join(userData, 'library'), { recursive: true }), mkdir(media)]);
    await Promise.all([copyFile(vfr!, path.join(media, 'vfr.mp4')), copyFile(second!, path.join(media, 'second.mp4'))]);
    const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
    let ids: Record<string, string>;
    try {
      await catalog.importFolders([media]);
      ids = Object.fromEntries(catalog.listAssetPage({ limit: 10 }).items.map(({ id, fileName }) => [fileName, id]));
    } finally { catalog.close(); }
    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')],
      env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    const page = await app.firstWindow();
    const [a, b] = await Promise.all([videoTimestamps(vfr!), videoTimestamps(second!)]);
    expect(new Set(a.slice(1).map((pts, i) => Math.round((pts - a[i]!) * 1000))).size).toBeGreaterThan(2);
    const crop = { x: 0, y: 0, width: 1, height: 1 };
    const firstCut = { assetId: ids['vfr.mp4']!, start: .713, end: 2.437, crop, look: 'portra400' as const };
    const secondCut = { assetId: ids['second.mp4']!, start: .487, end: 2.191, crop, look: 'portra400' as const };
    const exportClip = async (name: string, segments: typeof firstCut[]) => {
      const destination = path.join(outputs, name + '.mp4');
      await app!.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, destination);
      const result = await page.evaluate((segments) => window.desktopApi.exportVideoEdit({ mode: 'new', encoding: 'h264', segments }), segments);
      expect(result?.path).toBe(destination);
      return videoTimestamps(destination);
    };
    const expectedCut = (times: number[], clip: typeof firstCut, offset = 0) => times
      .filter((time) => time >= clip.start && time < clip.end).map((time) => time - clip.start + offset);
    const part = expectedCut(a, firstCut);
    expectVideoTimestamps(await exportClip('trim', [firstCut]), part);
    expectVideoTimestamps(await exportClip('joined', [firstCut, secondCut]),
      [...part, ...expectedCut(b, secondCut, firstCut.end - firstCut.start)]);
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('opens the video editor from the viewer and lays out appended clips on the edit timeline', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-video-editor-'));
  const userData = path.join(directory, 'user-data');
  const media = path.join(directory, 'media');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(media);
  const ffmpeg = (createRequire(path.resolve('apps/desktop/package.json'))('@ffmpeg-installer/ffmpeg') as { path: string }).path;
  const sharp = createRequire(path.resolve('apps/desktop/package.json'))('sharp') as typeof import('../../apps/desktop/node_modules/sharp');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  for (const [name, seconds, size] of [['first.mp4', 2, '320x180'], ['second.mp4', 3, '180x320']] as const) {
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=15`, '-t', String(seconds), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(media, name)]);
  }
  await sharp({ create: { width: 320, height: 180, channels: 3, background: '#e22948' } }).png().toFile(path.join(media, 'still.png'));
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
    const sourceProject = (await page.evaluate(() => window.desktopApi.listVideoProjects()))[0]!;
    expect(sourceProject).toMatchObject({ title: 'first.mp4', kind: 'manual', sourceAssetId: expect.any(String), id: expect.stringMatching(/^[a-f0-9-]{36}$/) });
    await expect(page.getByRole('button', { name: '保存为工程' })).toHaveCount(0);
    const name = page.getByRole('textbox', { name: '工程名称' });
    const nameEditIcon = page.locator('.film-editor-name svg');
    await expect(name).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(nameEditIcon).toHaveCSS('opacity', '0');
    await name.hover();
    await expect(nameEditIcon).toHaveCSS('opacity', '1');
    await name.fill('已重命名的剪辑');
    await name.press('Enter');
    await expect(page.locator('.video-editor-save-status')).toHaveText('已保存');
    await expect(page.locator('.video-editor-save-status')).toHaveText('');
    await page.getByRole('button', { name: '关闭视频编辑标签页' }).click();
    await page.locator('.catalog-card').filter({ hasText: 'first.mp4' }).dblclick();
    await page.getByRole('button', { name: '编辑视频', exact: true }).click();
    await expect(page.getByRole('textbox', { name: '工程名称' })).toHaveValue('已重命名的剪辑');
    expect((await page.evaluate(() => window.desktopApi.listVideoProjects())).map(({ id }) => id)).toEqual([sourceProject.id]);
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('readyState', 4);

    await test.step('keeps playback running during new export while protecting edits and closing', async () => {
      const releaseDialog = 'releaseVideoEditorTestDialog';
      const started = app.waitForEvent('console', { predicate: (message) => message.text() === 'video-editor test export is pending' });
      await app.evaluate(({ dialog }, releaseEvent) => {
        const original = dialog.showSaveDialog;
        dialog.showSaveDialog = () => new Promise<Electron.SaveDialogReturnValue>((resolve) => {
          process.once(releaseEvent, (filePath: string) => {
            dialog.showSaveDialog = original;
            resolve({ canceled: false, filePath });
          });
          console.log('video-editor test export is pending');
        });
      }, releaseDialog);
      const video = page.locator('.video-editor-frame video');
      await video.evaluate((element) => { (element as HTMLVideoElement).playbackRate = .25; });
      await page.getByRole('button', { name: '播放', exact: true }).click();
      await expect(video).toHaveJSProperty('paused', false);
      await page.getByRole('button', { name: '导出', exact: true }).click();
      await started;
      const closeTab = page.getByRole('button', { name: '关闭视频编辑标签页' });
      const destination = path.join(directory, 'editor-export.mkv');
      try {
        await expect(page.locator('.video-editor-export-status')).toHaveText('正在导出视频…');
        await expect(page.locator('.video-editor')).toHaveAttribute('inert', '');
        await expect(closeTab).toBeDisabled();
        const readTime = () => video.evaluate((element) => (element as HTMLVideoElement).currentTime);
        const currentTime = await readTime();
        await expect.poll(readTime).toBeGreaterThan(currentTime);
        await page.keyboard.press('Delete');
        await page.keyboard.press('ControlOrMeta+W');
        await expect(page.locator('.video-editor-clip')).toHaveCount(1);
        const closeNotices = await app.evaluate(({ app, BrowserWindow, dialog }) => {
          let shown = 0;
          const original = dialog.showMessageBox;
          dialog.showMessageBox = async () => { shown += 1; return { response: 0, checkboxChecked: false }; };
          try {
            BrowserWindow.getAllWindows()[0]!.close();
            app.quit();
            return shown;
          } finally {
            dialog.showMessageBox = original;
          }
        });
        expect(closeNotices).toBe(1);
      } finally {
        await app.evaluate((_electron, { event, file }) => { process.emit(event, file); }, { event: releaseDialog, file: destination });
        await video.evaluate((element) => {
          const player = element as HTMLVideoElement;
          player.pause();
          player.currentTime = 0;
          player.playbackRate = 1;
        });
      }
      await expect(page.locator('.video-editor-status')).toHaveText(`导出完成：${destination}`);
      await expect(closeTab).toBeEnabled();
      await expect(page.locator('.video-editor-export-status')).toHaveCount(0);
    });
    await page.getByRole('button', { name: '导出选项' }).click();
    await expect(page.getByRole('menuitemradio', { name: '新增视频' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemradio', { name: '替换原视频' })).toBeEnabled();
    await page.getByRole('menuitemradio', { name: '替换原视频' }).click();
    await page.getByRole('button', { name: '导出选项' }).click();
    await expect(page.getByRole('menuitemradio', { name: '替换原视频' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemradio', { name: '替换原视频' }).locator('svg')).toBeVisible();
    await page.getByRole('menuitemradio', { name: '新增视频' }).click();
    const previewLayout = await page.evaluate(() => {
      const preview = document.querySelector('.video-editor-preview')!.getBoundingClientRect();
      const header = document.querySelector('.video-editor-header')!.getBoundingClientRect();
      const controls = document.querySelector('.video-editor-preview-controls')!.getBoundingClientRect();
      const frame = document.querySelector('.video-editor-frame')!.getBoundingClientRect();
      return { preview, header, controls, frame };
    });
    expect(previewLayout.header.top).toBeCloseTo(previewLayout.preview.top, 0);
    expect(previewLayout.controls.bottom).toBeCloseTo(previewLayout.preview.bottom, 0);
    expect(previewLayout.frame.top).toBeGreaterThanOrEqual(previewLayout.preview.top);
    expect(previewLayout.frame.bottom).toBeLessThanOrEqual(previewLayout.preview.bottom + 1);
    await expect(page.locator('.video-editor-header')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.locator('.video-editor-preview-controls')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const exportControls = page.getByRole('group', { name: '导出视频' });
    const exportMain = exportControls.getByRole('button', { name: '导出', exact: true });
    const exportArrow = exportControls.getByRole('button', { name: '导出选项' });
    await expect(exportMain).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(exportArrow).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect.poll(() => exportControls.evaluate((group) => {
      const style = getComputedStyle(group);
      return style.borderTopColor === style.color && group instanceof HTMLElement && Boolean(group.style.getPropertyValue('--video-overlay-color'));
    })).toBe(true);
    expect((await exportArrow.boundingBox())!.width).toBeLessThan(18);
    await expect(exportArrow.locator('svg')).toHaveCSS('stroke-width', '2.6px');
    await expect.poll(() => page.locator('.video-editor-preview-controls').getByRole('button', { name: '播放', exact: true }).evaluate((button) => getComputedStyle(button).mixBlendMode)).toBe('normal');
    await expect(page.getByRole('combobox', { name: '画面比例' })).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
    await expect(page.getByRole('combobox', { name: '画面比例' })).toHaveCSS('opacity', '0.62');
    await page.getByRole('combobox', { name: '画面比例' }).hover();
    await expect.poll(() => page.getByRole('combobox', { name: '画面比例' }).evaluate((select) => getComputedStyle(select).borderTopColor)).not.toBe('rgba(0, 0, 0, 0)');
    await expect(page.getByRole('combobox', { name: '画面比例' })).toHaveCSS('opacity', '1');
    await expect(page.getByRole('combobox', { name: '画面比例' })).toHaveValue('original');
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
    await expect(page.locator('.video-editor-preview-controls').getByRole('button', { name: '裁剪模式' })).toHaveCount(0);
    await page.evaluate(() => localStorage.setItem('photoallisai.shortcuts.v1', JSON.stringify({ videoPlayPause: 'K' })));
    await page.locator('.video-editor-time-scale').click({ position: { x: 10, y: 8 } });
    await page.keyboard.press('K');
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('paused', false);
    await page.keyboard.press('K');
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('paused', true);
    await page.evaluate(() => localStorage.removeItem('photoallisai.shortcuts.v1'));
    const cropButton = page.locator('.video-editor-timeline-toolbar').getByRole('button', { name: '裁剪模式' });
    await cropButton.click();
    await expect(cropButton).not.toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('paused', false);
    await expect(page.locator('.video-editor-crop-shade')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('paused', true);
    await cropButton.click();
    await page.getByRole('button', { name: '音量', exact: true }).click();
    await expect(page.getByRole('group', { name: '音量控制' })).toBeVisible();
    await page.getByRole('slider', { name: '音量大小' }).fill('35');
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('volume', .35);
    await page.getByRole('button', { name: '静音' }).click();
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('muted', true);
    await page.getByRole('button', { name: '恢复声音' }).click();
    await expect(page.locator('.video-editor-frame video')).toHaveJSProperty('muted', false);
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
    const majorTicks = page.locator('.video-editor-time-tick.is-major');
    const endTick = page.locator('.video-editor-time-tick.is-end');
    await expect(majorTicks).toHaveCount(3);
    await expect(page.locator('.video-editor-time-tick.is-minor').first()).toBeVisible();
    await expect(majorTicks.first().locator('.video-editor-time-label')).toBeVisible();
    await expect(majorTicks.nth(1).locator('.video-editor-time-label')).toBeHidden();
    await expect(majorTicks).toHaveText(['00:00', '00:01', '00:02.0']);
    await expect(endTick).toBeVisible();
    const endTickPosition = await endTick.evaluate((tick) => (tick as HTMLElement).style.left);
    await expect(page.locator(`.video-editor-time-tick[style="left: ${endTickPosition};"]`)).toHaveCount(1);
    const snapBounds = await page.getByRole('button', { name: '时间线吸附' }).boundingBox();
    const fitBounds = await page.getByRole('button', { name: '适配整段时间线' }).boundingBox();
    expect(snapBounds!.x).toBeGreaterThan(fitBounds!.x);
    await expect(page.getByRole('button', { name: '时间线放大' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '时间线缩小' })).toHaveCount(0);
    const cropTool = page.locator('.video-editor-timeline-toolbar').getByRole('button', { name: '裁剪模式' });
    await expect(cropTool).toBeVisible();
    expect((await cropTool.boundingBox())!.y).toBeLessThan(initialAlignment.scaleBottom);
    const initialClipWidth = (await page.locator('.video-editor-clip').first().boundingBox())!.width;
    const initialMinorSpacing = await page.locator('.video-editor-time-tick').evaluateAll((ticks) => ticks[1]!.getBoundingClientRect().x - ticks[0]!.getBoundingClientRect().x);
    await page.keyboard.press('Shift+=');
    await expect.poll(() => page.locator('.video-editor-clip').first().evaluate((item) => item.getBoundingClientRect().width)).toBeGreaterThan(initialClipWidth);
    await expect.poll(() => page.locator('.video-editor-time-tick').evaluateAll((ticks) => ticks[1]!.getBoundingClientRect().x - ticks[0]!.getBoundingClientRect().x)).toBeGreaterThan(initialMinorSpacing);
    const keyboardZoomWidth = (await page.locator('.video-editor-clip').first().boundingBox())!.width;
    await page.locator('.video-editor-ruler').evaluate((ruler) => ruler.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -60, clientX: ruler.getBoundingClientRect().left + 100, clientY: ruler.getBoundingClientRect().top + 50 })));
    await expect.poll(() => page.locator('.video-editor-clip').first().evaluate((item) => item.getBoundingClientRect().width)).toBeGreaterThan(keyboardZoomWidth);
    await page.getByRole('button', { name: '适配整段时间线' }).click();
    await expect(page.locator('.video-editor-time-scale').getByText('00:01.0', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '时间线吸附' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.dock-tabbar').getByRole('button', { name: '剪辑', exact: true })).toBeVisible();
    await expect(page.getByRole('main', { name: '视频编辑' }).getByRole('complementary', { name: '剪辑' })).toHaveCount(0);
    await page.getByRole('button', { name: '时间线吸附' }).click();
    await expect(page.getByRole('button', { name: '时间线吸附' })).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: '时间线吸附' }).click();
    const trackBounds = (await page.locator('.video-editor-ruler').boundingBox())!;
    const playhead = (await page.getByRole('button', { name: '拖动播放指针' }).boundingBox())!;
    expect(await page.getByRole('button', { name: '拖动播放指针' }).evaluate((button) => {
      const bounds = button.getBoundingClientRect();
      return document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + 21) === button;
    })).toBe(true);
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
    await page.getByRole('combobox', { name: '画面比例' }).selectOption('9:16');
    await expect.poll(() => page.locator('.video-editor-frame').evaluate((frame) => {
      const bounds = frame.getBoundingClientRect();
      return bounds.width / bounds.height;
    })).toBeCloseTo(9 / 16, 1);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.getByRole('combobox', { name: '画面比例' })).toHaveValue('original');
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect(page.getByRole('combobox', { name: '画面比例' })).toHaveValue('9:16');
    const canvasSize = await page.locator('.video-editor-frame').evaluate((frame) => { const bounds = frame.getBoundingClientRect(); return { width: bounds.width, height: bounds.height }; });
    await page.getByRole('combobox', { name: '预览缩放' }).selectOption('0.5');
    await expect.poll(() => page.locator('.video-editor-frame').evaluate((frame) => frame.getBoundingClientRect().width)).toBeCloseTo(canvasSize.width / 2, 0);
    await expect.poll(() => page.locator('.video-editor-frame').evaluate((frame) => { const bounds = frame.getBoundingClientRect(); return bounds.width / bounds.height; })).toBeCloseTo(9 / 16, 1);
    await page.getByRole('combobox', { name: '预览缩放' }).selectOption('fit');
    const fittedPreviewWidth = (await page.locator('.video-editor-frame').boundingBox())!.width;
    await page.locator('.video-editor-preview-stage').evaluate((stage) => stage.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -60, clientX: stage.getBoundingClientRect().left + stage.clientWidth / 2, clientY: stage.getBoundingClientRect().top + stage.clientHeight / 2 })));
    await expect.poll(() => page.locator('.video-editor-frame').evaluate((frame) => frame.getBoundingClientRect().width)).toBeGreaterThan(fittedPreviewWidth);
    await expect(page.getByRole('combobox', { name: '预览缩放' })).toContainText('%');
    await page.getByRole('combobox', { name: '预览缩放' }).selectOption('fit');
    await page.locator('.video-editor-timeline-toolbar').getByRole('button', { name: '裁剪模式' }).click();
    await expect(page.locator('.video-editor-crop-shade')).toBeVisible();
    await expect.poll(() => page.locator('.video-editor-crop-shade').evaluate((shade) => Number(getComputedStyle(shade).zIndex))).toBeGreaterThan(1);
    const cropBefore = (await page.locator('.video-editor-crop-shade').boundingBox())!;
    const cropCorner = (await page.getByRole('button', { name: '调整裁剪左上角' }).boundingBox())!;
    await page.mouse.move(cropCorner.x + cropCorner.width / 2, cropCorner.y + cropCorner.height / 2);
    await page.mouse.down();
    await page.mouse.move(cropCorner.x + cropCorner.width / 2 + 45, cropCorner.y + cropCorner.height / 2 + 30, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => page.locator('.video-editor-crop-shade').evaluate((shade) => shade.getBoundingClientRect().width)).toBeLessThan(cropBefore.width - 20);
    await expect.poll(() => page.locator('.video-editor-crop-shade').evaluate((shade) => shade.getBoundingClientRect().height)).toBeLessThan(cropBefore.height - 15);
    const cropped = (await page.locator('.video-editor-crop-shade').boundingBox())!;
    const dragX = cropped.x + cropped.width / 2;
    const dragY = cropped.y + cropped.height / 2;
    await page.mouse.move(dragX, dragY);
    await page.mouse.down();
    await page.mouse.move(dragX - 16, dragY, { steps: 4 });
    await page.mouse.up();
    await expect.poll(() => page.locator('.video-editor-crop-shade').evaluate((shade) => shade.getBoundingClientRect().left)).toBeLessThan(cropped.x - 8);
    await page.locator('.video-editor-timeline-toolbar').getByRole('button', { name: '裁剪模式' }).click();
    await expect(page.locator('.video-editor-crop-shade')).toHaveCount(0);
    const canvasAndContent = await page.locator('.video-editor-frame').evaluate((frame) => ({ canvas: frame.getBoundingClientRect(), content: frame.querySelector('.video-editor-content')!.getBoundingClientRect() }));
    expect(canvasAndContent.canvas.width / canvasAndContent.canvas.height).toBeCloseTo(9 / 16, 2);
    expect(canvasAndContent.content.top).toBeGreaterThan(canvasAndContent.canvas.top);
    expect(canvasAndContent.content.bottom).toBeLessThanOrEqual(canvasAndContent.canvas.bottom);
    await page.locator('.video-editor-timeline-toolbar').getByRole('button', { name: '视频画面变换' }).click();
    const initialContentLeft = await page.locator('.video-editor-content').evaluate((content) => parseFloat((content as HTMLElement).style.left));
    const contentBeforeTransform = (await page.locator('.video-editor-content').boundingBox())!;
    await page.mouse.move(contentBeforeTransform.x + contentBeforeTransform.width / 2, contentBeforeTransform.y + contentBeforeTransform.height / 2);
    await page.mouse.down();
    await page.mouse.move(contentBeforeTransform.x + contentBeforeTransform.width / 2 + 36, contentBeforeTransform.y + contentBeforeTransform.height / 2 + 18, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => page.locator('.video-editor-content').evaluate((content) => parseFloat((content as HTMLElement).style.left))).toBeGreaterThan(initialContentLeft);
    const contentBeforeScale = (await page.locator('.video-editor-content').boundingBox())!;
    const scaleHandle = (await page.getByRole('button', { name: '调整视频缩放' }).boundingBox())!;
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 200), { x: scaleHandle.x + scaleHandle.width / 2, y: scaleHandle.y + scaleHandle.height / 2 })).toContain('aria-label="调整视频缩放"');
    await page.mouse.move(scaleHandle.x + scaleHandle.width / 2, scaleHandle.y + scaleHandle.height / 2);
    await page.mouse.down();
    await page.mouse.move(scaleHandle.x + scaleHandle.width / 2 + 30, scaleHandle.y + scaleHandle.height / 2 + 30, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => page.locator('.video-editor-content').evaluate((content) => content.getBoundingClientRect().width)).toBeGreaterThan(contentBeforeScale.width);
    await expect(page.getByRole('complementary', { name: '剪辑' })).toBeVisible();
    const files = await page.evaluate(async () => (await window.desktopApi.listCatalogAssetPage({ limit: 20 })).items);
    const dropAsset = async (fileName: string) => {
      const asset = files.find((item) => item.fileName === fileName);
      expect(asset).toBeDefined();
      await page.locator('.video-editor-timeline').evaluate((timeline, id) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData('application/x-photoallisai-assets', JSON.stringify([id]));
        timeline.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
      }, asset!.id);
    };
    await dropAsset('still.png');
    await expect(page.locator('.video-editor-clip[data-kind="image"]')).toHaveCount(1);
    await expect(page.locator('.video-editor-still')).toBeVisible();
    await expect(page.locator('.video-editor-clip[data-kind="image"] .video-editor-clip-duration')).toHaveText('00:03.0');
    await page.keyboard.press('Space');
    await expect.poll(() => page.locator('.video-editor-playback-time').textContent()).not.toContain('00:00.0 /');
    await page.keyboard.press('Space');
    const stillClip = page.locator('.video-editor-clip[data-kind="image"]');
    const stillEnd = (await stillClip.getByRole('button', { name: '拖动片段右边界' }).boundingBox())!;
    await page.mouse.move(stillEnd.x + stillEnd.width / 2, stillEnd.y + stillEnd.height / 2);
    await page.mouse.down();
    await page.mouse.move(stillEnd.x + stillEnd.width / 2 + 48, stillEnd.y + stillEnd.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => stillClip.evaluate((clip) => clip.getBoundingClientRect().width)).toBeGreaterThan(230);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.locator('.video-editor-clip[data-kind="image"]')).toHaveCount(0);
    await dropAsset('second.mp4');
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
    const beforeTrim = await trimClip.locator('.video-editor-filmstrip').getAttribute('data-thumbnail-signature');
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
    await expect.poll(() => trimClip.locator('.video-editor-filmstrip').getAttribute('data-thumbnail-signature')).not.toBe(beforeTrim);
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
    for (let index = 0; index < 16; index += 1) await page.keyboard.press('-');
    await expect.poll(() => page.locator('.video-editor-clip').first().evaluate((item) => item.getBoundingClientRect().width)).toBeLessThanOrEqual(45);
    await expect(page.locator('.video-editor-clip-delete')).toHaveCount(0);
    await page.locator('.video-editor-clip').first().click({ button: 'right', position: { x: 14, y: 40 } });
    await expect(page.getByRole('menu', { name: '片段操作' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '保留播放头左侧' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '移到最前' })).toBeVisible();
    await page.getByRole('menuitem', { name: '向右移动一位' }).click();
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
    await page.getByRole('menuitemradio', { name: '无损导出 · MKV' }).click();
    await expect(page.getByRole('button', { name: '导出选项' })).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('button', { name: '导出选项' }).click();
    await expect(page.getByRole('menuitemradio', { name: '无损导出 · MKV' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemradio', { name: '替换原视频' })).toBeDisabled();
    await page.getByRole('menuitemradio', { name: '兼容模式 · MP4' }).click();
    await page.getByRole('button', { name: '导出选项' }).click();
    await expect(page.locator('.video-editor-export')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
    const timeline = page.locator('.video-editor-timeline');
    const initialTimelineHeight = (await timeline.boundingBox())!.height;
    const resizeHandle = (await page.getByRole('separator', { name: '调整时间轴高度' }).boundingBox())!;
    await page.mouse.move(resizeHandle.x + resizeHandle.width / 2, resizeHandle.y + resizeHandle.height / 2);
    await page.mouse.down();
    await page.mouse.move(resizeHandle.x + resizeHandle.width / 2, resizeHandle.y - 50, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => timeline.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThan(initialTimelineHeight + 30);
    await expect.poll(() => page.evaluate(() => Number(localStorage.getItem('photoallisai.video-edit.timeline-height')))).toBeGreaterThan(.34);
    await page.locator('[data-workspace-tab="video-editor"]').evaluate((pane) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('application/x-photoallisai-workspace-tab', 'library');
      const bounds = pane.getBoundingClientRect();
      pane.dispatchEvent(new DragEvent('drop', { dataTransfer, clientX: bounds.left + 8, clientY: bounds.top + bounds.height / 2, bubbles: true, cancelable: true }));
    });
    const gallery = page.locator('[data-workspace-tab="library"]');
    await expect(gallery).toBeVisible();
    const secondVideo = gallery.locator('.catalog-card').filter({ hasText: 'second.mp4' });
    // Playwright cannot carry an AppKit drag. Exercise the gallery's native handoff
    // and deliver the same file payload to the visible timeline.
    await secondVideo.click();
    await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]!.webContents;
      const startDrag = contents.startDrag;
      contents.startDrag = () => { contents.startDrag = startDrag; };
    });
    const filesFromGallery = await secondVideo.evaluate((card) => new Promise<string[]>((resolve) => {
      const unsubscribe = window.desktopApi.onDisplayedFilesDrag((_id, paths) => { unsubscribe(); resolve(paths); });
      card.dispatchEvent(new DragEvent('dragstart', { dataTransfer: new DataTransfer(), bubbles: true, cancelable: true }));
    }));
    expect(filesFromGallery.map((file) => path.basename(file))).toEqual(['second.mp4']);
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.id = 'test-gallery-drop';
      input.type = 'file';
      input.hidden = true;
      document.body.append(input);
    });
    const fileInput = page.locator('#test-gallery-drop');
    await fileInput.setInputFiles(filesFromGallery);
    const transfer = await fileInput.evaluateHandle((input) => {
      const dataTransfer = new DataTransfer();
      for (const file of (input as HTMLInputElement).files ?? []) dataTransfer.items.add(file);
      return dataTransfer;
    });
    await timeline.dispatchEvent('dragover', { dataTransfer: transfer });
    await expect(timeline).toHaveClass(/is-drop-target/);
    await timeline.dispatchEvent('drop', { dataTransfer: transfer });
    await expect(page.locator('.video-editor-clip')).toHaveCount(4);
    await transfer.dispose();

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
    await page.getByRole('button', { name: '编辑视频', exact: true }).click();
    await expect(page.getByRole('main', { name: '视频编辑' })).toBeVisible();
    await expect.poll(() => page.locator('.video-editor-clip').evaluate((clip) => clip.getBoundingClientRect().width)).toBeGreaterThan(200_000);
    await page.locator('.video-editor-ruler').evaluate((ruler) => { ruler.scrollLeft = 72 * 3000; });
    await expect.poll(() => page.locator('.video-editor-ruler').evaluate((ruler) => [...ruler.querySelectorAll('.video-editor-time-tick')].filter((tick) => {
      const bounds = tick.getBoundingClientRect();
      const viewport = ruler.getBoundingClientRect();
      return bounds.right > viewport.left && bounds.left < viewport.right;
    }).length)).toBeGreaterThan(2);
    await expect.poll(() => page.locator('.video-editor-ruler').evaluate((ruler) => [...ruler.querySelectorAll('.video-editor-time-tick')].filter((tick) => {
      const bounds = tick.getBoundingClientRect();
      const viewport = ruler.getBoundingClientRect();
      return bounds.right > viewport.left && bounds.left < viewport.right;
    }).map((tick) => tick.textContent))).toContain('50:00');
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
