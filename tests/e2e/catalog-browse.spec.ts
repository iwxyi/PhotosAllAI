import path from 'node:path';
import { copyFile, mkdir, mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';
import { galleryInspectionScript } from '../../apps/desktop/src/main/gallery-inspection';

test('gallery dimensions group the complete folder with independent masonry sections', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photo-browse-'));
  const dragGroup = async (page: Page) => {
    const source = (await page.getByRole('button', { name: '拖动排序分组层级月份', exact: true }).boundingBox())!;
    const target = (await page.getByRole('button', { name: '拖动排序分组层级文件夹', exact: true }).boundingBox())!;
    await page.mouse.move(source.x + 8, source.y + 12);
    await page.mouse.down();
    await page.mouse.move(source.x + 8, source.y + 4, { steps: 3 });
    await expect(page.locator('.toolbar-customize-row.is-dragging')).toHaveCount(1);
    await page.mouse.move(target.x + 8, target.y + 12, { steps: 12 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await page.waitForTimeout(100);
  };
  const userData = path.join(directory, 'user-data');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  const source = path.resolve('apps/desktop/src/renderer/public/demo');
  const fixtures = [
    ['A/one.jpg', 'portrait.jpg', 0], ['A/two.png', 'street.jpg', 0],
    ['B/three.jpg', 'mountain.jpg', 1], ['B/four.jpg', 'coast.jpg', 0],
    ['B/sub/five.jpg', 'city.jpg', 0], ['B/sub/six.jpg', 'forest.jpg', 1]
  ] as const;
  for (const [relative, image, month] of fixtures) {
    const file = path.join(directory, 'photos', relative);
    await mkdir(path.dirname(file), { recursive: true });
    await copyFile(path.join(source, image), file);
    const date = new Date(2026, month, 15, 12);
    await utimes(file, date, date);
  }
  await catalog.importFolders([path.join(directory, 'photos')]);
  const dimensions = new Map<string, [number, number]>([
    ['one.jpg', [1800, 2251]], ['two.png', [1800, 2297]],
    ['three.jpg', [1800, 2700]], ['four.jpg', [1800, 1197]],
    ['five.jpg', [1800, 1107]], ['six.jpg', [1800, 1200]]
  ]);
  for (const asset of catalog.listAssetPage({ limit: 20 }).items) {
    const size = dimensions.get(asset.fileName)!;
    catalog.saveDimensions(asset.id, size[0], size[1]);
  }
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await expect(page.locator('.catalog-card')).toHaveCount(6);
    await expect(page.locator('[data-catalog-tool="title"]')).toContainText('所有照片');
    await expect(page.locator('[data-catalog-tool="count"]')).toContainText('6 张');
    await expect(page.locator('.catalog-photo-group')).toHaveCount(0);
    await expect(page.locator('[data-catalog-tool="view"]')).toHaveCount(0);
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await page.getByRole('checkbox', { name: '分组:文件夹', exact: true }).check();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '按文件夹分组', exact: true }).click();
    await page.getByRole('button', { name: '展开 photos', exact: true }).click();
    await page.getByRole('treeitem', { name: /^A 2/ }).click();
    await expect(page.locator('.catalog-photo-group strong')).toHaveText(['当前文件夹']);
    await page.evaluate(() => {
      const states: Array<{ titles: string[]; cards: number }> = [];
      const record = () => states.push({
        titles: [...document.querySelectorAll('.catalog-photo-group strong')].map((heading) => heading.textContent ?? ''),
        cards: document.querySelectorAll('.catalog-grid .catalog-card').length
      });
      const observer = new MutationObserver(record);
      observer.observe(document.querySelector('.catalog-grid')!, { childList: true, characterData: true, subtree: true });
      (window as typeof window & { groupTitleTrace: { states: typeof states; observer: MutationObserver } }).groupTitleTrace = { states, observer };
      record();
    });
    await page.getByRole('treeitem', { name: /^B 4/ }).click();
    await expect(page.locator('.catalog-photo-group strong')).toHaveText(['当前文件夹', 'sub']);
    const titleTrace = await page.evaluate(() => {
      const trace = (window as typeof window & { groupTitleTrace: { states: Array<{ titles: string[]; cards: number }>; observer: MutationObserver } }).groupTitleTrace;
      trace.observer.disconnect();
      return trace.states;
    });
    expect(titleTrace.flatMap((state) => state.titles)).not.toContain('A');
    expect(titleTrace.flatMap((state) => state.titles).every((title) => !title.includes('未知'))).toBe(true);
    expect(titleTrace.every((state) => state.cards > 0)).toBe(true);
    await page.getByRole('button', { name: /所有照片 6/ }).click();
    await page.getByRole('button', { name: '按文件夹分组', exact: true }).click();
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await page.getByRole('checkbox', { name: '视图', exact: true }).check();
    await page.getByRole('checkbox', { name: '分组:比例', exact: true }).check();
    await page.getByRole('checkbox', { name: '分组:横竖', exact: true }).check();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '等高瀑布流', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '按比例分组', exact: true }).click();
    await expect(page.getByRole('button', { name: '比例：逆序，点击切换', exact: true })).toBeVisible();
    await expect(page.locator('.catalog-group-heading').filter({ hasText: /^\d+:\d+/ }).first()).toBeAttached();
    await page.getByRole('button', { name: '比例：逆序，点击切换', exact: true }).click();
    await expect(page.getByRole('button', { name: '比例：正序，点击切换', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '按比例分组', exact: true }).click();
    await page.getByRole('button', { name: '按横竖分组', exact: true }).click();
    await expect(page.getByRole('button', { name: '横竖：逆序，点击切换', exact: true })).toBeVisible();
    await expect(page.locator('.catalog-group-heading').filter({ hasText: '竖图' }).first()).toBeAttached();
    await page.getByRole('button', { name: '横竖：逆序，点击切换', exact: true }).click();
    await expect(page.getByRole('button', { name: '横竖：正序，点击切换', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '按横竖分组', exact: true }).click();
    await expect(page.locator('.catalog-grid')).toHaveClass(/catalog-justified/);
    await expect.poll(() => page.locator('.catalog-card img.is-ready').count()).toBe(6);
    await expect.poll(() => page.locator('.catalog-card').evaluateAll((cards) => {
      const frames = cards.map((card) => card.querySelector('.catalog-card-image')!.getBoundingClientRect());
      const rows = new Map<number, DOMRect[]>();
      for (const frame of frames) rows.set(Math.round(frame.top), [...(rows.get(Math.round(frame.top)) ?? []), frame]);
      return rows.size >= 2 && [...rows.values()].every((row) => row.every((frame) => Math.abs(frame.height - row[0]!.height) < 2));
    })).toBe(true);
    await page.getByRole('button', { name: '瀑布流视图', exact: true }).click();
    await expect(page.locator('[data-catalog-tool="sort"]')).toHaveCount(0);
    await expect(page.locator('[data-catalog-tool="search"]')).toHaveCount(0);
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    for (const name of ['排序', '分组:日期', '分组:文件夹']) await page.getByRole('checkbox', { name, exact: true }).check();
    await page.keyboard.press('Escape');
    await page.getByLabel('图库排序', { exact: true }).selectOption('fileName');
    await expect(page.locator('.catalog-card-meta strong').first()).toHaveText('five.jpg');
    await page.getByRole('button', { name: '图库排序：正序，点击切换', exact: true }).click();
    await expect(page.locator('.catalog-card-meta strong').first()).toHaveText('two.png');
    await page.getByRole('button', { name: '图库排序：逆序，点击切换', exact: true }).click();
    await expect(page.getByRole('button', { name: '图库过滤器', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '按日期分组', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '按文件夹分组', exact: true })).toBeVisible();
    await page.getByRole('group', { name: '图库工具栏', exact: true }).click({ button: 'right' });
    await page.getByRole('checkbox', { name: '分组:月份', exact: true }).click();
    await page.getByRole('checkbox', { name: '分组:格式', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.catalog-card')).toHaveCount(6);
    await page.getByRole('button', { name: '瀑布流视图', exact: true }).click();
    await expect.poll(() => page.locator('.catalog-card img.is-ready').count()).toBe(6);
    await page.evaluate(() => {
      (window as unknown as { browseImages: Map<string, Element> }).browseImages = new Map([...document.querySelectorAll<HTMLElement>('.catalog-card')].map((card) => [card.dataset.assetId!, card.querySelector('img')!]));
    });
    const groupButtons = page.locator('.catalog-facet > button:first-child');
    const initialButtonOrder = await groupButtons.allTextContents();
    const folderButton = page.getByRole('button', { name: '按文件夹分组', exact: true });
    const folderPosition = await folderButton.boundingBox();
    await page.getByRole('button', { name: '按文件夹分组', exact: true }).click();
    expect(await groupButtons.allTextContents()).toEqual(initialButtonOrder);
    expect((await folderButton.boundingBox())?.x).toBe(folderPosition?.x);
    const arrow = page.getByRole('button', { name: '文件夹：正序，点击切换' });
    const labelBounds = await folderButton.locator('span').boundingBox();
    expect((await arrow.boundingBox())!.x - (labelBounds!.x + labelBounds!.width)).toBeLessThanOrEqual(8);
    await expect(page.locator('.catalog-card')).toHaveCount(6);
    expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.catalog-card')].every((card) => (window as unknown as { browseImages: Map<string, Element> }).browseImages.get(card.dataset.assetId!) === card.querySelector('img')))).toBe(true);
    await page.getByRole('button', { name: '按文件夹分组', exact: true }).click();
    expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.catalog-card')].every((card) => (window as unknown as { browseImages: Map<string, Element> }).browseImages.get(card.dataset.assetId!) === card.querySelector('img')))).toBe(true);
    await page.getByRole('button', { name: '按文件夹分组', exact: true }).click();
    await expect(page.locator('.catalog-photo-group')).toHaveCount(3);
    await expect(page.locator('.catalog-group-heading').first()).toContainText('A');
    await page.screenshot({ path: 'test-results/catalog-multi-group-before.png', animations: 'disabled' });
    const inspection = await page.evaluate(galleryInspectionScript) as {
      groups: Array<{ bounds: { x: number } }>;
      images: Array<{ card: { x: number }; frame: { width: number; height: number }; indexed: { width: number; height: number } }>;
    };
    expect(inspection.groups).toHaveLength(3);
    expect(inspection.groups[0]!.bounds.x).toBe(inspection.images[0]!.card.x);
    expect(inspection.images.every((item) => item.indexed.width > 0 && item.indexed.height > 0
      && Math.abs(item.frame.width / item.frame.height - item.indexed.width / item.indexed.height) < .05)).toBe(true);
    await page.getByRole('button', { name: '文件夹：正序，点击切换' }).click();
    await expect(page.locator('.catalog-group-heading').first()).toContainText('B / sub');
    await folderButton.click();
    await folderButton.click();
    await expect(page.getByRole('button', { name: '文件夹：逆序，点击切换' })).toBeVisible();
    await expect(page.locator('.catalog-group-heading').first()).toContainText('B / sub');
    await page.getByRole('button', { name: '文件夹：逆序，点击切换' }).click();
    await page.getByRole('button', { name: '按月份分组', exact: true }).click();
    await expect(page.locator('.catalog-card')).toHaveCount(6);
    await expect(page.locator('.catalog-photo-group')).toHaveCount(5);
    await page.getByRole('button', { name: '等高瀑布流', exact: true }).click();
    await expect.poll(() => page.locator('.catalog-grid').evaluate((grid) => grid.scrollWidth <= grid.clientWidth)).toBe(true);
    await expect(page.locator('.catalog-photo-group')).toHaveCount(5);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1000, 640));
    await expect.poll(() => page.locator('.catalog-grid').evaluate((grid) => grid.scrollWidth <= grid.clientWidth)).toBe(true);
    await page.getByRole('button', { name: '瀑布流视图', exact: true }).click();
    const galleryOrder = await page.locator('.catalog-card').evaluateAll((cards) => cards.map((card) => card.getAttribute('data-asset-id')));
    await page.locator('.catalog-card').first().dblclick();
    const viewer = page.getByRole('region', { name: '看图', exact: true });
    await expect(viewer).toBeVisible();
    await expect.poll(() => viewer.locator('.filmstrip .thumb').evaluateAll((thumbs) => thumbs.map((thumb) => thumb.getAttribute('data-asset-id')))).toEqual(galleryOrder);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await dragGroup(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('.catalog-group-heading').first()).toContainText('2026-02 · B');
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await dragGroup(page);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '列表视图', exact: true }).click();
    await expect(page.locator('.catalog-list-row')).toHaveCount(6);
    await expect(page.locator('.catalog-group-heading')).toHaveCount(5);
    await page.getByRole('button', { name: '瀑布流视图', exact: true }).click();
    await expect(page.locator('.catalog-group-heading').first()).toContainText('A');
    await expect(page.locator('.catalog-group-heading').first()).toContainText('2026-01');
    await page.getByRole('button', { name: '月份：逆序，点击切换' }).click();
    await expect(page.locator('.catalog-group-heading').nth(1)).toContainText('2026-01');
    await page.getByRole('button', { name: '月份：正序，点击切换' }).click();
    if (await page.getByRole('button', { name: '展开 photos', exact: true }).count()) await page.getByRole('button', { name: '展开 photos', exact: true }).click();
    await page.getByRole('treeitem', { name: /^B 4/ }).click();
    await expect(page.locator('.catalog-card')).toHaveCount(4);
    await expect(page.locator('.catalog-photo-group')).toHaveCount(4);
    await page.getByRole('button', { name: /所有照片 6/ }).click();
    await expect(page.locator('.catalog-photo-group')).toHaveCount(5);
    for (const [width, height] of [[1440, 900], [1000, 640]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size[0]!, size[1]!), [width!, height!]);
      // Visit each section: distant groups intentionally defer image loading.
      for (const card of await page.locator('.catalog-card').all()) {
        await card.scrollIntoViewIfNeeded();
        await expect(card.locator('img')).toHaveClass('is-ready');
      }
      await page.locator('.catalog-grid').evaluate((element) => { element.scrollTop = 0; });
      await expect.poll(() => page.locator('.catalog-grid').evaluate((element) => {
        const cards = [...element.querySelectorAll<HTMLElement>('.catalog-card')];
        const groups = [...element.querySelectorAll<HTMLElement>('.catalog-photo-group')];
        return element.clientWidth >= element.scrollWidth && cards.every((card) => {
          const image = card.querySelector('img')!;
          const frame = card.querySelector('.catalog-card-image')!.getBoundingClientRect();
          return image.naturalHeight > 0 && Math.abs(frame.height - frame.width * image.naturalHeight / image.naturalWidth) < 2;
        }) && groups.every((group, index) => index === 0 || group.getBoundingClientRect().top >= groups[index - 1]!.getBoundingClientRect().bottom);
      })).toBe(true);
      await page.screenshot({ path: `test-results/catalog-browse-${width}.png`, animations: 'disabled' });
    }
    await page.locator('.catalog-grid').focus();
    await page.keyboard.press('ControlOrMeta+a');
    await expect(page.locator('.catalog-card[aria-selected="true"]')).toHaveCount(6);
    await page.locator('.catalog-card').first().dblclick();
    await expect(page.getByRole('region', { name: '看图', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.catalog-photo-group')).toHaveCount(5);
    await page.getByRole('button', { name: '按格式分组', exact: true }).click();
    await expect(page.locator('.catalog-card')).toHaveCount(6);
    await expect(page.locator('.catalog-photo-group')).toHaveCount(6);
    await page.getByRole('button', { name: '按日期分组', exact: true }).click();
    await expect(page.locator('.catalog-card')).toHaveCount(6);
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    await page.getByRole('checkbox', { name: '分组:城市', exact: true }).click();
    await page.getByRole('button', { name: 'EXIF', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: '分组:相机型号', exact: true })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: '分组:颜色标签', exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: '更多', exact: true })).toHaveCount(0);
    await expect.poll(() => page.getByRole('dialog', { name: '配置图库工具栏' }).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.left >= 8 && rect.top >= 8 && rect.right <= innerWidth - 8 && rect.bottom <= innerHeight - 8;
    })).toBe(true);
    await page.screenshot({ path: 'test-results/catalog-group-menu.png', animations: 'disabled' });
    await page.getByRole('checkbox', { name: '分组:ISO 感光度', exact: true }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '按城市分组', exact: true }).click();
    await page.getByRole('button', { name: '按ISO 感光度分组', exact: true }).click();
    await expect(page.locator('.catalog-card')).toHaveCount(6);
    await expect(page.locator('.catalog-group-loading')).toHaveCount(0);
    const orderBeforeDrag = await groupButtons.allTextContents();
    await folderButton.scrollIntoViewIfNeeded();
    const dragSource = (await folderButton.boundingBox())!;
    const dragDestination = (await page.getByRole('button', { name: '按日期分组', exact: true }).boundingBox())!;
    await page.mouse.move(dragSource.x + dragSource.width / 2, dragSource.y + dragSource.height / 2);
    await page.mouse.down();
    await page.mouse.move(dragSource.x + dragSource.width / 2 - 8, dragSource.y + dragSource.height / 2, { steps: 3 });
    await expect(page.locator('.catalog-facet.is-dragging')).toHaveCount(1);
    await page.mouse.move(dragDestination.x + dragDestination.width / 2, dragDestination.y + dragDestination.height / 2, { steps: 12 });
    await expect.poll(() => page.locator('.catalog-facet:not(.is-dragging)').evaluateAll((elements) => elements.some((element) => (element as HTMLElement).style.transform.includes('translate')))).toBe(true);
    expect(await page.locator('.catalog-facet').evaluateAll((elements) => elements.every((element) => Math.abs(element.getBoundingClientRect().width - (element as HTMLElement).offsetWidth) < 1))).toBe(true);
    await page.mouse.up();
    await expect(page.locator('.catalog-facet.is-dragging')).toHaveCount(0);
    // Let the sensor's post-drag click suppression expire before unrelated clicks.
    await page.waitForTimeout(100);
    const orderAfterDrag = await groupButtons.allTextContents();
    expect(orderAfterDrag).not.toEqual(orderBeforeDrag);
    expect(orderAfterDrag.indexOf('文件夹')).toBeLessThan(orderAfterDrag.indexOf('日期'));
    await expect(folderButton).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '配置图库工具栏', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '配置图库工具栏' });
    await settings.getByRole('button', { name: '分割线', exact: true }).click();
    await settings.getByRole('button', { name: '分割线', exact: true }).click();
    await settings.getByRole('button', { name: '弹性空白', exact: true }).click();
    await expect(page.locator('.catalog-toolbar-scroll > .viewer-toolbar-separator')).toHaveCount(2);
    await expect(page.locator('.catalog-toolbar-scroll > .toolbar-layout-spacer')).toHaveCount(2);
    await settings.getByRole('button', { name: '移除分割线', exact: true }).first().click();
    await settings.getByRole('button', { name: '移除弹性空白', exact: true }).last().click();
    await expect(page.locator('.catalog-toolbar-scroll > .viewer-toolbar-separator')).toHaveCount(1);
    await expect(page.locator('.catalog-toolbar-scroll > .toolbar-layout-spacer')).toHaveCount(1);
    await page.keyboard.press('Escape');
    expect(await groupButtons.allTextContents()).toEqual(orderAfterDrag);
    const groupsBeforeReset = await page.locator('.catalog-photo-group').count();
    await page.getByRole('button', { name: '至少 1 星', exact: true }).click();
    await page.getByRole('button', { name: '重置图库过滤器', exact: true }).click();
    await expect(page.locator('.catalog-card')).toHaveCount(6);
    await expect(page.locator('.catalog-photo-group')).toHaveCount(groupsBeforeReset);
    await folderButton.scrollIntoViewIfNeeded();
    const cancelSource = (await folderButton.boundingBox())!;
    const cancelDestination = (await page.getByRole('button', { name: '按日期分组', exact: true }).boundingBox())!;
    await page.mouse.move(cancelSource.x + 15, cancelSource.y + 10);
    await page.mouse.down();
    await page.mouse.move(cancelSource.x + 23, cancelSource.y + 10, { steps: 3 });
    await expect(page.locator('.catalog-facet.is-dragging')).toHaveCount(1);
    await page.mouse.move(cancelDestination.x + 15, cancelDestination.y + 10, { steps: 10 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.catalog-facet.is-dragging')).toHaveCount(0);
    expect(await groupButtons.allTextContents()).toEqual(orderAfterDrag);
    expect(errors).toEqual([]);
  } finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
});
