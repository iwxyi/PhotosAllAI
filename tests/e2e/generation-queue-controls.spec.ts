import { createServer } from 'node:http';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('pauses, resumes, and stops the current image generation queue', async () => {
  test.setTimeout(90_000);
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-generation-controls-'));
  const userData = path.join(root, 'user-data');
  const source = path.join(root, 'photos');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(source);
  const fixture = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
  await copyFile(fixture, path.join(source, 'portrait.jpg'));
  const jpeg = await readFile(fixture);
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([source]);
  catalog.close();
  const server = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      setTimeout(() => {
        if (response.destroyed) return;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ success: true, data: [{ b64_json: jpeg.toString('base64') }] }));
      }, 6_000);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Fixture server has no port');
    await page.evaluate(async (baseUrl) => {
      await window.desktopApi.saveProviderProfile({ name: 'Queue control fixture', kind: 'acedata-nano-banana', purpose: 'generation', baseUrl, modelId: 'nano-banana-pro', apiKey: 'fixture-key', enabled: true, isDefault: true, requestTimeoutMs: 300000, retryCount: 0, customHeaders: {} });
    }, `http://127.0.0.1:${address.port}`);
    await expect(page.locator('.catalog-card')).toHaveCount(1);
    await page.locator('.catalog-card').dblclick();
    await page.getByRole('button', { name: '添加到 AI 修图', exact: true }).click();
    await page.getByRole('button', { name: '打开批量修图' }).click();
    await page.getByLabel('批次整体提示词').fill('保持人物姿态');
    await page.getByLabel('默认生成数量').fill('3');
    await page.getByRole('button', { name: '全部运行', exact: true }).click();
    const progress = page.getByRole('region', { name: '本批生成进度' });
    await expect(progress).toContainText('处理队列 1 项');
    await expect(progress).toContainText('本轮任务：完成 0/3');
    const running = page.getByRole('button', { name: '暂停运行' });
    await expect(running).toBeEnabled();
    await running.hover();
    await expect(running).toContainText('暂停运行');
    await running.click();
    await expect(page.getByRole('button', { name: '继续运行' })).toBeEnabled();
    const statuses = () => page.evaluate(async () => (await window.desktopApi.listTaskPage({ limit: 20, cursor: null, includeBatchMembers: true })).items.filter((task) => task.kind === 'generation').map((task) => task.status).sort());
    await expect.poll(statuses).toEqual(['paused', 'paused', 'paused']);
    await page.getByRole('button', { name: '继续运行' }).click();
    await expect(running).toBeEnabled();
    await page.getByRole('button', { name: '停止全部生成' }).click();
    await expect.poll(async () => (await statuses()).every((status) => status === 'canceled' || status === 'completed')).toBe(true);
    await expect(page.getByRole('button', { name: '清空处理列表' })).toBeVisible();
  } finally {
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
