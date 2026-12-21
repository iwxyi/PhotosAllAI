import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let electronApp: ElectronApplication;
let page: Page;
let userDataDirectory: string;

test.beforeAll(async () => {
  userDataDirectory = await mkdtemp(path.join(tmpdir(), 'photoallisai-empty-library-e2e-'));
  electronApp = await electron.launch({
    args: [path.resolve('apps/desktop/out/main/index.js')],
    env: { ...process.env, PHOTOALLISAI_USER_DATA: userDataDirectory }
  });
  page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
});

test.afterAll(async () => {
  if (electronApp) await electronApp.close();
  await rm(userDataDirectory, { recursive: true, force: true });
});

test('starts with an empty library workspace and no production demo records', async () => {
  await expect(page.getByRole('tab', { name: '图库' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: '添加照片文件夹' })).toBeVisible();
  await expect(page.getByRole('button', { name: '选择文件夹' })).toBeVisible();
  await expect(page.getByText('2026 人像作品', { exact: true })).toHaveCount(0);
  await expect(page.getByText('DSC_4821.NEF', { exact: true })).toHaveCount(0);
  await expect(page.getByText('12,408')).toHaveCount(0);
  await expect(page.getByText('0 个文件夹 · 0 张照片')).toBeVisible();
});

test('switches dock labels to icons according to each side’s own width', async () => {
  const left = page.locator('.dock-tabbar').first();
  const right = page.locator('.dock-tabbar').last();
  const leftSplitter = page.getByRole('separator', { name: '调整左侧目录栏宽度' });
  const rightSplitter = page.getByRole('separator', { name: '调整右侧 AI 面板宽度' });
  const narrow = /\bis-icon-only\b/;
  const expectLabels = async (dock: typeof left, visible: boolean) => {
    const shown = dock.locator('.dock-tab-main span:visible');
    if (visible) await expect(shown).toHaveCount(await dock.locator('.dock-tab-main').count());
    else await expect(shown).toHaveCount(0);
    if (visible) await expect(dock).not.toHaveClass(narrow);
    else await expect(dock).toHaveClass(narrow);
  };

  for (let step = 0; step < 6; step++) await rightSplitter.press('ArrowRight');
  await expect(rightSplitter).toHaveAttribute('aria-valuenow', '240');
  await expectLabels(right, false);
  await expectLabels(left, true);
  const material = right.getByRole('button', { name: '素材', exact: true });
  await expect(material).toHaveAttribute('title', '素材');
  await material.click();
  await expect(material).toHaveAttribute('aria-pressed', 'true');

  for (let step = 0; step < 10; step++) await rightSplitter.press('ArrowLeft');
  await expectLabels(right, true);
  await expectLabels(left, true);

  for (const id of ['develop', 'edit', 'artwork']) {
    const dataTransfer = await page.evaluateHandle((panelId) => {
      const transfer = new DataTransfer();
      transfer.setData('application/x-photoallisai-dock-panel', panelId);
      return transfer;
    }, id);
    await left.dispatchEvent('drop', { dataTransfer });
    await dataTransfer.dispose();
  }
  for (let step = 0; step < 6; step++) await leftSplitter.press('ArrowLeft');
  await expect(leftSplitter).toHaveAttribute('aria-valuenow', '160');
  await expectLabels(left, false);
  await expectLabels(right, true);

  for (let step = 0; step < 14; step++) await leftSplitter.press('ArrowRight');
  await expectLabels(left, true);
  await expectLabels(right, true);
});
