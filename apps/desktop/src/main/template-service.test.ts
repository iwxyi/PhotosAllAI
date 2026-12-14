import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { compileRetouchRules } from './template-rule-compiler';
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
  it('rescues the basic sky highlight rule without a model and when reading a previously failed version', async () => {
    const templates = await service();
    try {
      const plainRule = '天空过曝就压高光。';
      const saved = templates.save({ name: '天空高光', description: '', body: plainRule,
        plan: { goal: '按规则处理', allowedChanges: '', preserve: '', review: '', ruleBody: true,
          rules: [{ natural_language: plainRule, compile_status: 'invalid', compile_error: '模型未返回可用的计划' }] }
      });
      expect(saved.plan?.rules?.[0]?.compile_status).toBe('invalid');
      expect(templates.get(saved.id).plan?.rules?.[0]).toMatchObject({ compile_status: 'compiled', compile_source: 'builtin' });
      const compiled = await compileRetouchRules(saved.plan!, { list: async () => [], resolve: async () => { throw new Error('NO_MODEL'); } });
      expect(compiled.rules?.[0]).toMatchObject({
        compile_status: 'compiled', compile_source: 'builtin',
        compiled_json: {
          condition: { op: 'and', args: [
            { op: 'cmp', field: 'regions.sky.present', cmp: '==', value: true },
            { op: 'cmp', field: 'regions.sky.overexposed_ratio', cmp: '>', value: 0 }
          ] }
        }
      });
      expect((await compileRetouchRules({ ...saved.plan!, rules: [{ natural_language: '天空过曝超过三成就压高光。', compile_status: 'draft' }] },
        { list: async () => [], resolve: async () => { throw new Error('NO_MODEL'); } })).rules?.[0]?.compile_status).toBe('invalid');
    } finally {
      templates.close();
    }
  });
  it('creates immutable versions and lists only the latest snapshot', async () => {
    const templates = await service();
    const first = templates.save({ name: '清洁背景', description: '移除干扰物', body: '移除 {{analysis.generative_actions}}', exampleImage: 'data:image/png;base64,AA==' });
    const second = templates.save({ id: first.id, name: '清洁背景', description: '移除干扰物', body: '执行：\n{{analysis.generative_actions}}', exampleImage: 'data:image/png;base64,AA==' });
    expect(first.version).toBe(1);
    expect(second.version).toBe(2);
    expect(templates.list()).toEqual([second]);
    expect(templates.listSummaries()).toMatchObject([{ id: first.id, description: '移除干扰物' }]);
    expect(templates.get(first.id)).toEqual(second);
    const preserved = templates.save({ id: first.id, name: '清洁背景', description: '更新描述', body: '保留已有示例图' });
    expect(preserved.exampleImage).toBe(first.exampleImage);
    expect(templates.get(first.id).exampleImage).toBe(first.exampleImage);
    expect(templates.save({ id: first.id, name: '清洁背景', description: '移除示例', body: '清除', exampleImage: '' }).exampleImage).toBe('');
    templates.archive(first.id);
    expect(templates.list()).toEqual([]);
    expect(() => templates.save({ id: first.id, name: '恢复', description: '恢复模板', body: 'Body' })).toThrow('TEMPLATE_ARCHIVED');
    templates.close();
  });

  it('does not update an unknown template id', async () => {
    const templates = await service();
    expect(() => templates.save({ id: 'c01c942f-75e5-4fdd-884b-9f31d328ea6f', name: 'Unknown', description: '未知模板', body: 'Body' })).toThrow('TEMPLATE_NOT_FOUND');
    templates.close();
  });
  it('persists retouch plans through new versions', async () => {
    const templates = await service();
    const plan = { goal: '清理背景', allowedChanges: '只处理路人', preserve: '保留主体身份', review: '边缘自然' };
    const first = templates.save({ name: '背景清理', description: '处理背景路人', body: '修图目标：清理背景', plan });
    expect(templates.get(first.id).plan).toEqual(plan);
    templates.save({ id: first.id, name: '背景清理', description: '', body: '更新修图目标', plan });
    expect(templates.get(first.id)).toMatchObject({ version: 2, plan });
    templates.close();
  });
});
