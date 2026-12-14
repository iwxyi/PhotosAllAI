import path from 'node:path';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('creates custom templates and composes selected prompt fragments', async () => {
  test.setTimeout(60_000);
  const userData = await mkdtemp(path.join(tmpdir(), 'photoallisai-template-compose-'));
  const photos = path.join(userData, 'photos');
  await mkdir(path.join(userData, 'library'), { recursive: true });
  await mkdir(photos);
  await copyFile(path.resolve('apps/desktop/src/renderer/public/demo/coast.jpg'), path.join(photos, 'coast.jpg'));
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([photos]);
  catalog.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    const templates = await page.evaluate(async () => Promise.all([
      window.desktopApi.savePromptTemplate({ name: '清理背景', description: '移除背景中不需要的杂物', body: '只清理背景杂物，保持主体不变。' }),
      window.desktopApi.savePromptTemplate({ name: '增加阳光', description: '为逆光照片添加自然暖阳', body: '在画面左上方加入柔和自然的阳光。' })
    ]));
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '图片生成', exact: true }).click();
    const addButton = page.getByRole('button', { name: '插入提示词模板', exact: true });
    await addButton.click();
    const picker = page.getByRole('dialog', { name: '选择提示词模板' });
    const prompt = page.getByRole('textbox', { name: '批次整体提示词' });
    const [buttonBox, promptBox, pickerBox] = await Promise.all([addButton.boundingBox(), prompt.boundingBox(), picker.boundingBox()]);
    expect(buttonBox && promptBox && buttonBox.y > promptBox.y + promptBox.height - 34).toBeTruthy();
    expect(pickerBox && promptBox && pickerBox.y >= promptBox.y + promptBox.height).toBeTruthy();
    const first = picker.getByRole('checkbox', { name: /清理背景/ });
    const second = picker.getByRole('checkbox', { name: /增加阳光/ });
    await first.check();
    await second.check();
    const selectedChips = page.getByLabel('已选模板');
    await expect(selectedChips.getByText('清理背景', { exact: true })).toBeVisible();
    await expect(selectedChips.getByText('增加阳光', { exact: true })).toBeVisible();
    await expect(prompt).not.toContainText(templates[0]!.body);
    await expect(prompt).not.toContainText(templates[1]!.body);
    await expect(picker).toBeVisible();
    await first.uncheck();
    await expect(selectedChips.getByText('清理背景', { exact: true })).toHaveCount(0);
    await expect.poll(() => prompt.inputValue()).not.toContain(templates[0]!.body);
    await expect(selectedChips.getByText('增加阳光', { exact: true })).toBeVisible();
    await prompt.fill('自定义改写：在画面右边缘加入柔和阳光。');
    await expect(picker).toBeHidden();
    await addButton.click();
    await second.uncheck();
    await expect(prompt).toHaveValue('自定义改写：在画面右边缘加入柔和阳光。');
    await expect(picker.getByRole('checkbox', { name: /增加阳光/ })).not.toBeChecked();
    await first.check();
    await selectedChips.getByRole('button', { name: '移除模板 清理背景' }).click();
    await expect(selectedChips.getByText('清理背景', { exact: true })).toHaveCount(0);
    await expect(picker).toBeHidden();
    await addButton.click();
    await expect(picker.getByRole('checkbox', { name: /清理背景/ })).not.toBeChecked();
    await prompt.click();
    await expect(picker).toBeHidden();
    await addButton.click();
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await addButton.click();
    await expect(picker).toBeVisible();
    await page.locator('body').click({ position: { x: 8, y: 180 } });
    await expect(picker).toBeHidden();

    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '提示词模板', exact: true }).click();
    await page.getByRole('button', { name: '新建模板' }).click();
    await page.getByRole('textbox', { name: '标题', exact: true }).fill('主体保护');
    await page.getByRole('textbox', { name: '规则', exact: true }).fill('保留主体。');
    await page.getByRole('button', { name: '创建模板', exact: true }).click();
    await expect.poll(() => page.evaluate(async () => (await window.desktopApi.listPromptTemplates()).find((item) => item.name === '主体保护')?.body)).toBe('保留主体。');
  } finally {
    await app.close();
    await rm(userData, { recursive: true, force: true });
  }
});
