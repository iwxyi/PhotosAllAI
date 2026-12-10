import path from 'node:path';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { _electron as electron, expect, test } from '@playwright/test';
import { TemplateService } from '../../apps/desktop/src/main/template-service';

test('template browser scrolls, resizes, sorts and manages categories without example images', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photo-template-page-'));
  const userData = path.join(root, 'user-data');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  const service = new TemplateService(path.join(userData, 'library', 'catalog.sqlite'));
  for (let index = 0; index < 40; index++) service.save({
    name: `模板 ${String(index).padStart(2, '0')}`, description: `用途 ${index}`,
    category: '人物', body: `处理内容 ${index}`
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
    await page.getByRole('button', { name: '人像清理' }).click();
    await page.getByText('可选：补充修改边界与检查要求').click();
    await expect(page.getByLabel('移除干扰物')).toBeChecked();
    await expect(page.getByLabel('跳过高风险建议')).toBeChecked();
    await expect(page.getByLabel('最低分析把握')).toHaveValue('0.5');
    await page.getByRole('textbox', { name: '模板名称' }).fill('结构化方案');
    await page.locator('.template-editor input[list="prompt-template-categories"]').fill('肖像');
    await page.getByRole('textbox', { name: '简短描述' }).fill('清理背景并保护主体');
    await page.getByRole('textbox', { name: '修图目标' }).fill('清理背景路人，让主体更突出');
    await page.getByRole('textbox', { name: '允许调整' }).fill('只调整背景和局部光线');
    await page.getByRole('textbox', { name: '必须保留' }).fill('人物身份、服装和肤色');
    await page.getByRole('textbox', { name: '验收要求' }).fill('检查边缘融合和皮肤纹理');
    await page.getByRole('button', { name: '创建模板', exact: true }).click();
    await expect(page.locator('.template-card').filter({ hasText: '结构化方案' })).toBeVisible();
    await page.getByRole('button', { name: '收起编辑区' }).click();
    await page.getByLabel('模板分类', { exact: true }).selectOption('人物');
    await page.getByRole('button', { name: '修改分类名称' }).click();
    await page.getByRole('textbox', { name: '新分类名称' }).fill('肖像');
    await page.getByRole('button', { name: '保存分类名称' }).click();
    await expect(page.getByLabel('模板分类', { exact: true })).toHaveValue('肖像');
    await page.getByRole('button', { name: '删除分类' }).click();
    await page.getByRole('button', { name: '确认', exact: true }).click();
    await expect(page.getByLabel('模板分类', { exact: true })).toHaveValue('未分类');
    await expect(cards).toHaveCount(41);
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});
