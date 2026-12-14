import path from 'node:path';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { _electron as electron, expect, test } from '@playwright/test';
import { TemplateService } from '../../apps/desktop/src/main/template-service';

test('template browser scrolls, resizes, sorts uncategorized cards without example images', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photo-template-page-'));
  const userData = path.join(root, 'user-data');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  const service = new TemplateService(path.join(userData, 'library', 'catalog.sqlite'));
  for (let index = 0; index < 40; index++) service.save({
    name: `模板 ${String(index).padStart(2, '0')}`, description: `用途 ${index}`,
    body: `处理内容 ${index}`,
    ...(index === 0 ? { plan: { goal: '清理背景路人', allowedChanges: '只调整背景', preserve: '保留人物和肤色', review: '检查发丝边缘', actionTypes: ['remove_object'], minimumConfidence: 0.5, skipHighRisk: true } } : {})
  });
  service.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '提示词模板', exact: true }).click();
    const cards = page.locator('.template-card');
    await expect(cards).toHaveCount(40);
    await expect(cards.first().locator('img')).toHaveCount(0);
    await expect(page.locator('.template-grid')).toHaveJSProperty('scrollTop', 0);
    await page.locator('.template-grid').evaluate((element) => { element.scrollTop = element.scrollHeight; });
    expect(await page.locator('.template-grid').evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await page.getByLabel('模板排序').selectOption('name');
    await expect(cards.first()).toContainText('模板 00');
    await cards.first().click();
    await expect(cards.first()).toHaveAttribute('aria-pressed', 'true');
    const body = page.getByRole('textbox', { name: '规则', exact: true });
    await expect(body).toHaveValue(/保留人物和肤色[\s\S]*检查发丝边缘/);
    await body.fill('只清理画面背景，保留人物和肤色。');
    await page.getByRole('button', { name: '保存新版本', exact: true }).click();
    await expect(cards.first()).toContainText('版本 2');
    const migrated = await page.evaluate(async () => (await window.desktopApi.listPromptTemplates()).find((template) => template.name === '模板 00'));
    expect(migrated).toMatchObject({ body: '只清理画面背景，保留人物和肤色。', plan: { useTemplateBody: true, minimumConfidence: 0.5, skipHighRisk: true, actionTypes: ['remove_object'] } });
    const splitter = page.getByRole('separator', { name: '调整模板列表宽度' });
    const before = await page.locator('.template-browser').boundingBox();
    const box = await splitter.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + 30);
    await page.mouse.down();
    await page.mouse.move(box!.x + 80, box!.y + 30);
    await page.mouse.up();
    const after = await page.locator('.template-browser').boundingBox();
    expect(after!.width).toBeGreaterThan(before!.width + 30);
    await page.getByRole('button', { name: '收起编辑区' }).click();
    await expect(page.locator('.template-editor')).toHaveCount(0);
    await page.getByRole('button', { name: '新建模板' }).click();
    await expect(page.locator('.template-editor input, .template-editor textarea')).toHaveCount(3);
    await expect(page.getByRole('button', { name: /套用示例/ })).toHaveCount(0);
    await page.getByRole('textbox', { name: '标题', exact: true }).fill('清理背景路人');
    await page.getByRole('textbox', { name: '简单说明（选填）' }).fill('清理背景并保护人物');
    await body.fill('清理背景路人，让主体更突出，保留人物身份、服装和肤色。');
    await page.getByRole('button', { name: '创建模板', exact: true }).click();
    await expect(page.locator('.template-card').filter({ hasText: '清理背景路人' })).toBeVisible();
    const saved = await page.evaluate(async () => (await window.desktopApi.listPromptTemplates()).find((template) => template.name.startsWith('清理背景路人')));
    expect(saved?.plan).toBeUndefined();
    expect(saved?.description).toBe('清理背景并保护人物');
    await expect(cards.filter({ hasText: '清理背景路人' }).getByText('清理背景并保护人物', { exact: true })).toBeVisible();
    expect(saved?.body).toContain('清理背景路人');
    await page.getByRole('button', { name: '收起编辑区' }).click();
    await expect(page.getByLabel('模板分类', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /分类/ })).toHaveCount(0);
    await expect(cards).toHaveCount(41);
    const createdCard = cards.filter({ hasText: '清理背景路人' });
    await createdCard.click();
    const remove = page.getByRole('button', { name: '删除模板', exact: true });
    const save = page.getByRole('button', { name: '保存新版本', exact: true });
    const actionsBox = (await page.locator('.template-editor-actions').boundingBox())!;
    const removeBox = (await remove.boundingBox())!;
    const saveBox = (await save.boundingBox())!;
    expect(Math.abs(removeBox.x - actionsBox.x)).toBeLessThan(2);
    expect(Math.abs(saveBox.x + saveBox.width - actionsBox.x - actionsBox.width)).toBeLessThan(2);
    expect(Math.abs(removeBox.y + removeBox.height / 2 - saveBox.y - saveBox.height / 2)).toBeLessThan(2);
    await remove.click();
    await expect(createdCard).toBeVisible();
    await page.getByRole('button', { name: '确认删除', exact: true }).click();
    await expect(createdCard).toHaveCount(0);
    await expect(cards).toHaveCount(40);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});

test('saves immediately and resumes serial rule analysis when the page reopens', async () => {
  const userData = await mkdtemp(path.join(tmpdir(), 'photo-template-compilation-'));
  const requests: string[] = [];
  let releaseFirst!: () => void;
  const firstResponse = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString()).messages.at(-1).content as string;
    requests.push(body);
    const fails = requests.length === 2;
    if (requests.length === 1) await firstResponse;
    response.setHeader('Content-Type', 'application/json');
    const output = fails ? { error: '模拟规则分析失败' } : { rules: body.includes('对过曝天空压低高光') ? [{
      natural_language: '对过曝天空压低高光。',
      condition: { op: 'cmp', field: 'regions.sky.overexposed_ratio', cmp: '>', value: 0 },
      actions: [{ type: 'append_instruction', instruction: '压低天空高光' }]
    }] : [] };
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await page.evaluate((port) => window.desktopApi.saveProviderProfile({
      baseUrl: `http://127.0.0.1:${port}`, name: 'Queue fixture', kind: 'openai-compatible',
      purpose: 'vision', modelId: 'fixture', enabled: true, isDefault: true, apiKey: 'fixture',
      requestTimeoutMs: 15_000, retryCount: 0, customHeaders: {}
    }), port);
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '提示词模板', exact: true }).click();
    await page.getByRole('textbox', { name: '标题', exact: true }).fill('队列测试');
    const body = page.getByRole('textbox', { name: '规则', exact: true });
    await body.fill('保留构图。');
    await page.getByRole('button', { name: '创建模板', exact: true }).click();
    await expect(page.getByText('已保存，正在分析规则…', { exact: true })).toBeVisible();
    await expect.poll(() => requests).toEqual(['["保留构图。"]']);
    await body.fill('保留构图和色调。');
    await page.getByRole('button', { name: '保存新版本', exact: true }).click();
    const card = page.locator('.template-card').filter({ hasText: '队列测试' });
    await expect(card).toContainText('版本 2');
    const next = await page.evaluate(() => window.desktopApi.savePromptTemplate({ name: '第二个模板', description: '', body: '对过曝天空压低高光。' }));
    expect(next).toMatchObject({ version: 1, compilationStatus: 'pending' });
    releaseFirst();
    const statuses = () => page.evaluate(async () => Object.fromEntries((await window.desktopApi.listPromptTemplates()).map((item) => [item.name, item.compilationStatus])));
    await expect(page.getByRole('status').filter({ hasText: '模拟规则分析失败' })).toBeVisible();
    await expect.poll(statuses).toEqual({ 队列测试: 'failed', 第二个模板: 'pending' });
    expect(requests).toEqual(['["保留构图。"]', '["保留构图和色调。"]']);
    await page.getByRole('tab', { name: '图库', exact: true }).click();
    await page.getByRole('tab', { name: '提示词模板', exact: true }).click();
    await expect.poll(statuses).toEqual({ 队列测试: 'failed', 第二个模板: 'compiled' });
    expect(await page.evaluate((id) => window.desktopApi.getPromptTemplate(id), next.id)).toMatchObject({
      plan: { rules: [{ natural_language: '对过曝天空压低高光。', compile_source: 'model' }] }
    });
    await card.click();
    await page.getByRole('button', { name: '重试规则分析', exact: true }).click();
    await expect.poll(statuses).toEqual({ 队列测试: 'compiled', 第二个模板: 'compiled' });
    expect(requests).toEqual(['["保留构图。"]', '["保留构图和色调。"]', '["对过曝天空压低高光。"]', '["保留构图和色调。"]']);
  } finally {
    releaseFirst();
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(userData, { recursive: true, force: true });
  }
});
