import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { _electron as electron, expect, test } from '@playwright/test';

test('keeps the image generation queue near the deleted image', async () => {
  const userData = await mkdtemp(path.join(tmpdir(), 'photoallisai-queue-scroll-'));
  const app = await electron.launch({
    args: [path.resolve('apps/desktop/out/main/index.js')],
    env: { ...process.env, PHOTOALLISAI_USER_DATA: userData, PHOTOALLISAI_E2E_DEMO: '1' }
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 900, height: 500 });
    await expect(page.locator('.catalog-card')).toHaveCount(6);
    await page.evaluate(() => {
      const cards = [...document.querySelectorAll<HTMLElement>('.catalog-card')];
      const ids = cards.map((card) => card.dataset.assetId!);
      const workflowAssetMeta = Object.fromEntries(cards.map((card) => {
        const id = card.dataset.assetId!;
        return [id, { id, fileName: card.querySelector('.catalog-card-name')?.textContent ?? id, src: card.querySelector('img')?.src ?? '', format: 'JPG' }];
      }));
      const promptItems = Array.from({ length: 16 }, (_, index) => ({ id: `prompt-${index}`, outputFolderId: 'fixture', outputFolderName: 'Fixture', prompt: '', referenceAssetIds: [] }));
      localStorage.setItem('photoallisai.ai-workflow.v1', JSON.stringify({ workflowAssetIds: ids, workflowAssetMeta, promptItems }));
    });
    await page.reload();
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '图片生成', exact: true }).click();
    const queue = page.locator('.batch-queue-item[data-workflow-asset-id]');
    await expect(queue).toHaveCount(6);
    const viewport = page.locator('.batch-workspace .workflow-body');
    const target = queue.nth(4);
    await target.scrollIntoViewIfNeeded();
    await target.click();
    const before = await viewport.evaluate((element) => (element as HTMLElement).scrollTop);
    expect(before).toBeGreaterThan(0);
    const followingId = await queue.nth(5).getAttribute('data-workflow-asset-id');
    await target.getByRole('button', { name: /^移除 / }).click();
    await expect(queue).toHaveCount(5);
    await expect(queue.last()).toHaveAttribute('data-workflow-asset-id', followingId!);
    const after = await viewport.evaluate((element) => (element as HTMLElement).scrollTop);
    expect(after).toBeGreaterThan(0);
    expect(Math.abs(after - before)).toBeLessThan(250);
  } finally {
    await app.close();
    await rm(userData, { recursive: true, force: true });
  }
});
