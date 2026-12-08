import path from 'node:path';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('updates an open viewer from folder navigation and preserves filmstrip multiselection', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photo-viewer-folder-'));
  const userData = path.join(directory, 'user-data');
  const firstFolder = path.join(directory, 'first');
  const secondFolder = path.join(directory, 'second');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(firstFolder);
  await mkdir(secondFolder);
  const fixture = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
  for (const name of ['A.jpg', 'B.jpg', 'C.jpg']) await copyFile(fixture, path.join(firstFolder, name));
  await copyFile(fixture, path.join(secondFolder, 'Other.jpg'));
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([firstFolder, secondFolder]);
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('treeitem', { name: /^first / }).click();
    await expect(page.locator('.catalog-card')).toHaveCount(3);
    await page.locator('.catalog-card').first().dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    const thumbs = viewer.locator('.thumb');
    await expect(thumbs).toHaveCount(3);
    await expect(viewer.locator('.thumb-index, .selection-check')).toHaveCount(0);
    await thumbs.first().click();
    await thumbs.nth(1).click({ modifiers: ['Control'] });
    await expect(viewer.locator('.thumb[aria-selected="true"]')).toHaveCount(2);
    await expect(viewer.locator('.thumb.is-selected')).toHaveAttribute('data-asset-id', (await thumbs.nth(1).getAttribute('data-asset-id'))!);
    await thumbs.first().click();
    await thumbs.last().click({ modifiers: ['Shift'] });
    await expect(viewer.locator('.thumb[aria-selected="true"]')).toHaveCount(3);
    await page.getByRole('treeitem', { name: /^second / }).click();
    await expect(viewer.locator('.viewer-title')).toContainText('Other.jpg');
    await expect(thumbs).toHaveCount(1);
    await expect(viewer.locator('.base-image')).toHaveClass(/is-ready/);
    await page.getByRole('treeitem', { name: /^first / }).click();
    await expect(thumbs).toHaveCount(3);
    await expect(viewer.locator('.viewer-title')).toContainText('A.jpg');
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('switches portrait and landscape previews without painting the previous image at the next aspect ratio', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photo-viewer-switch-'));
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: directory, PHOTOALLISAI_E2E_DEMO: '1' } });
  try {
    const page = await app.firstWindow();
    await page.locator('.catalog-card').first().dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    await expect(viewer.locator('.base-image')).toHaveClass(/is-ready/);
    await page.evaluate(() => {
      const frames = { mismatches: [] as string[], blankFrames: 0, samples: 0, running: true };
      Object.assign(window, { previewFrames: frames });
      const sample = () => {
        const image = document.querySelector<HTMLImageElement>('.base-image');
        const canvas = document.querySelector('.photo-canvas');
        if (canvas && getComputedStyle(canvas).visibility !== 'hidden') {
          if (!image || getComputedStyle(image).opacity === '0' || !image.naturalHeight) frames.blankFrames++;
        }
        if (image?.complete && image.naturalHeight && canvas && getComputedStyle(canvas).visibility !== 'hidden') {
          const rect = canvas.getBoundingClientRect();
          frames.samples++;
          if (Math.abs(rect.width / rect.height - image.naturalWidth / image.naturalHeight) > .02) frames.mismatches.push(image.src);
        }
        if (frames.running) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    for (const id of ['photo-4', 'photo-1', 'photo-5', 'photo-3', 'photo-1']) {
      await viewer.locator(`.thumb[data-asset-id="${id}"]`).click();
      const expected = await viewer.locator(`.thumb[data-asset-id="${id}"] img`).getAttribute('src');
      await expect.poll(() => viewer.locator('.base-image').evaluate((image) => (image as HTMLImageElement).src)).toBe(expected!);
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    }
    await viewer.locator('.filmstrip').focus();
    for (let index = 0; index < 4; index++) await page.keyboard.press('ArrowRight');
    await expect(viewer.locator('.base-image')).toHaveAttribute('src', /city\.jpg$/);
    const frames = await page.evaluate(() => {
      const state = (window as unknown as { previewFrames: { mismatches: string[]; samples: number; running: boolean } }).previewFrames;
      state.running = false;
      return state;
    });
    expect(frames.samples).toBeGreaterThan(5);
    expect(frames.mismatches).toEqual([]);
    expect(frames.blankFrames).toBe(0);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('holding an arrow advances the focused viewer and gallery', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photo-viewer-arrows-'));
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: directory, PHOTOALLISAI_E2E_DEMO: '1' } });
  try {
    const page = await app.firstWindow();
    const grid = page.getByRole('listbox', { name: '图库照片' });
    await grid.focus();
    await page.keyboard.press('ArrowRight');
    await grid.evaluate((element) => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true, bubbles: true })));
    await expect(page.locator('.catalog-card.is-focused')).toHaveAttribute('data-asset-id', 'photo-3');
    await page.locator('.catalog-card.is-focused').dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    const canvas = viewer.locator('.canvas-wrap');
    await canvas.focus();
    await page.keyboard.press('ArrowRight');
    await canvas.evaluate((element) => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true, bubbles: true })));
    await expect(viewer.locator('.viewer-title')).toContainText('IMG_7240.HEIC');
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('arrow navigation paints the next decoded image promptly', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photo-viewer-latency-'));
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: directory, PHOTOALLISAI_E2E_DEMO: '1' } });
  try {
    const page = await app.firstWindow();
    await page.locator('.catalog-card').first().dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    await expect(viewer.locator('.base-image')).toHaveClass(/is-ready/);
    await viewer.locator('.canvas-wrap').focus();
    const durations: number[] = [];
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowRight']) {
      const duration = await page.evaluate(async (direction) => {
        const canvas = document.querySelector<HTMLElement>('.inline-photo-viewer .canvas-wrap')!;
        const previous = document.querySelector<HTMLImageElement>('.inline-photo-viewer .base-image')!.src;
        const start = performance.now();
        canvas.dispatchEvent(new KeyboardEvent('keydown', { key: direction, code: direction, bubbles: true }));
        return await new Promise<number>((resolve, reject) => {
          const deadline = window.setTimeout(() => reject(new Error('Next image did not become visible')), 2_000);
          const check = () => {
            const image = document.querySelector<HTMLImageElement>('.inline-photo-viewer .base-image');
            if (image && image.src !== previous && image.complete && image.naturalHeight > 0 && getComputedStyle(image).opacity !== '0') {
              window.clearTimeout(deadline);
              resolve(performance.now() - start);
            } else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
      }, key);
      durations.push(duration);
    }
    console.log(`Viewer arrow-to-visible-image: ${durations.map((value) => value.toFixed(1)).join(', ')} ms`);
    expect(Math.max(...durations)).toBeLessThan(500);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('rating and color saves do not stall immediate viewer navigation', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photo-viewer-metadata-latency-'));
  const userData = path.join(directory, 'user-data');
  const photos = path.join(directory, 'photos');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(photos);
  const fixture = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
  for (const name of ['A.jpg', 'B.jpg', 'C.jpg']) await copyFile(fixture, path.join(photos, name));
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([photos]);
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('treeitem', { name: /^photos / }).click();
    await expect(page.locator('.catalog-card')).toHaveCount(3);
    await page.locator('.catalog-card').first().dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    await expect(viewer.locator('.base-image')).toHaveClass(/is-ready/);
    const id = await viewer.locator('.thumb.is-selected').getAttribute('data-asset-id');
    expect(id).toBeTruthy();
    const measurements: Array<{ saved: number; title: number; image: number }> = [];
    for (const update of [{ rating: 5 }, { labelColor: 'red' as const }]) {
      const result = await page.evaluate(async ({ assetId, change }) => {
        const canvas = document.querySelector<HTMLElement>('.inline-photo-viewer .canvas-wrap')!;
        canvas.focus();
        const before = document.querySelector<HTMLImageElement>('.inline-photo-viewer .base-image')!.alt;
        const start = performance.now();
        let saved = -1;
        void window.desktopApi.updateCatalogMetadata({ assetIds: [assetId], ...change }).then(() => { saved = performance.now() - start; });
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        const pressed = performance.now();
        canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true }));
        return await new Promise<{ saved: number; title: number; image: number }>((resolve, reject) => {
          let title = -1;
          const deadline = window.setTimeout(() => reject(new Error('Viewer navigation stalled after metadata save')), 3_000);
          const check = () => {
            const image = document.querySelector<HTMLImageElement>('.inline-photo-viewer .base-image');
            const name = document.querySelector<HTMLElement>('.inline-photo-viewer .viewer-title span')?.textContent;
            if (title < 0 && name && name !== before) title = performance.now() - pressed;
            if (image?.alt !== before && image?.complete && image.naturalHeight > 0 && getComputedStyle(image).opacity !== '0') {
              window.clearTimeout(deadline);
              resolve({ saved, title, image: performance.now() - pressed });
            } else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
      }, { assetId: id!, change: update });
      measurements.push(result);
    }
    console.log('Viewer metadata-save navigation:', measurements);
    for (const result of measurements) {
      expect(result.title).toBeLessThan(500);
      expect(result.image).toBeLessThan(500);
    }
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('viewer pages forward and backward through a bounded filmstrip window', async () => {
  test.setTimeout(120_000);
  const directory = await mkdtemp(path.join(tmpdir(), 'photo-viewer-window-'));
  const userData = path.join(directory, 'user-data');
  const photos = path.join(directory, 'photos');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(photos);
  const fixture = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
  for (let index = 0; index < 425; index += 1) {
    await copyFile(fixture, path.join(photos, `P${String(index).padStart(4, '0')}.jpg`));
  }
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([photos]);
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await expect(page.locator('.catalog-main')).toHaveAttribute('data-loaded-count', '200', { timeout: 60_000 });
    await page.locator('.catalog-grid').evaluate((element) => { element.scrollTop = 0; });
    await page.locator('.catalog-card').first().dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    await expect.poll(() => viewer.getAttribute('data-window-count').then(Number)).toBeLessThanOrEqual(200);
    await expect.poll(() => viewer.getAttribute('data-window-count').then(Number)).toBeGreaterThan(0);
    await viewer.locator('.canvas-wrap').focus();
    await expect(viewer.locator('.thumb.is-selected')).toHaveCount(1);
    const visited = await page.evaluate(async () => {
      const selectedId = () => document.querySelector('.inline-photo-viewer .thumb.is-selected')?.getAttribute('data-asset-id');
      const ids = [selectedId()!];
      for (let step = 1; step <= 420; step += 1) {
        const forward = step <= 210;
        const key = forward ? 'ArrowRight' : 'ArrowLeft';
        const previous = selectedId();
        document.querySelector<HTMLElement>('.inline-photo-viewer .canvas-wrap')!
          .dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }));
        await new Promise<void>((resolve, reject) => {
          const deadline = window.setTimeout(() => reject(new Error(JSON.stringify({
            step, previous, title: document.querySelector('.inline-photo-viewer .viewer-title')?.textContent,
            selected: selectedId(),
            loaded: document.querySelector('.catalog-main')?.getAttribute('data-loaded-count')
          }))), 2_000);
          const check = () => {
            if (selectedId() && selectedId() !== previous) {
              window.clearTimeout(deadline);
              resolve();
            } else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
        if (Number(document.querySelector('.inline-photo-viewer')?.getAttribute('data-window-count')) > 200) throw new Error('Viewer window exceeded 200 photos');
        if (forward) ids.push(selectedId()!);
        else if (selectedId() !== ids[420 - step]) throw new Error(`Backward navigation skipped at step ${step}`);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      return ids;
    });
    expect(new Set(visited).size).toBe(211);
    await expect(viewer).toHaveAttribute('data-window-count', '200');
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
