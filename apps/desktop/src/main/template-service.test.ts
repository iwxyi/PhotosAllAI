import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { TemplateService } from './template-service';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function service(): Promise<TemplateService> {
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-templates-'));
  temporaryDirectories.push(directory);
  return new TemplateService(path.join(directory, 'catalog.sqlite'));
}

describe('prompt template versions', () => {
  it('creates immutable versions and lists only the latest snapshot', async () => {
    const templates = await service();
    const first = templates.save({ name: '清洁背景', description: '移除干扰物', category: '局部修饰', body: '移除 {{analysis.generative_actions}}', exampleImage: 'data:image/png;base64,AA==' });
    const second = templates.save({ id: first.id, name: '清洁背景', description: '移除干扰物', category: '局部修饰', body: '执行：\n{{analysis.generative_actions}}', exampleImage: 'data:image/png;base64,AA==' });
    expect(first.version).toBe(1);
    expect(second.version).toBe(2);
    expect(templates.list()).toEqual([second]);
    expect(templates.listSummaries()).toMatchObject([{ id: first.id, category: '局部修饰', description: '移除干扰物' }]);
    expect(templates.get(first.id)).toEqual(second);
    const preserved = templates.save({ id: first.id, name: '清洁背景', description: '更新描述', category: '局部修饰', body: '保留已有示例图' });
    expect(preserved.exampleImage).toBe(first.exampleImage);
    expect(templates.get(first.id).exampleImage).toBe(first.exampleImage);
    expect(templates.save({ id: first.id, name: '清洁背景', description: '移除示例', category: '局部修饰', body: '清除', exampleImage: '' }).exampleImage).toBe('');
    templates.archive(first.id);
    expect(templates.list()).toEqual([]);
    expect(() => templates.save({ id: first.id, name: '恢复', description: '恢复模板', category: '局部修饰', body: 'Body' })).toThrow('TEMPLATE_ARCHIVED');
    templates.close();
  });

  it('does not update an unknown template id', async () => {
    const templates = await service();
    expect(() => templates.save({ id: 'c01c942f-75e5-4fdd-884b-9f31d328ea6f', name: 'Unknown', description: '未知模板', category: '临时', body: 'Body' })).toThrow('TEMPLATE_NOT_FOUND');
    templates.close();
  });
  it('moves a category atomically while retaining templates and earlier versions', async () => {
    const templates = await service();
    const first = templates.save({ name: '甲', description: '说明', category: '旧分类', body: '正文' });
    templates.save({ name: '乙', description: '说明', category: '旧分类', body: '正文' });
    expect(templates.recategorize('旧分类', '新分类')).toBe(2);
    expect(templates.list().map((item) => item.category)).toEqual(['新分类', '新分类']);
    expect(templates.get(first.id).version).toBe(2);
    expect(templates.recategorize('新分类', '未分类')).toBe(2);
    expect(templates.list()).toHaveLength(2);
    templates.close();
  });

  it('persists retouch plans through new versions and category changes', async () => {
    const templates = await service();
    const plan = { goal: '清理背景', allowedChanges: '只处理路人', preserve: '保留主体身份', review: '边缘自然' };
    const first = templates.save({ name: '背景清理', description: '处理背景路人', category: '人像', body: '修图目标：清理背景', plan });
    expect(templates.get(first.id).plan).toEqual(plan);
    expect(templates.recategorize('人像', '肖像')).toBe(1);
    expect(templates.get(first.id)).toMatchObject({ version: 2, category: '肖像', plan });
    templates.close();
  });
});
