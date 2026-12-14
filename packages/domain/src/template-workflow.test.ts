import { describe, expect, it } from 'vitest';
import { factRecordSchema, type FactRecord, type TemplateRule } from '@photoallisai/contracts';
import { composeShotPrompt, readGenerationIntent } from './generation-intent';
import { evaluateTemplateCondition, planTemplateRules, prepareTemplateRuleBody } from './template-rule-evaluator';
import { splitTemplateBody } from './template-body';

const facts: FactRecord = factRecordSchema.parse({
  schema_version: 1,
  subjects: [
    { type: 'person', bbox: null, area_ratio: 0.6, attrs: {} },
    { type: 'product', bbox: null, area_ratio: 0.15, attrs: {} }
  ],
  regions: {
    sky: { present: true, bbox: null, overexposed_ratio: 0.42, cloud_ratio: null },
    background: null, face: null
  },
  global: { underexposed: null, ev_estimate: null, color_cast: null },
  labels: ['背景杂乱'], description: '人像手持商品'
});

describe('batch template workflow', () => {
  it('keeps ordinary instructions while extracting conditional sentences from the same body', () => {
    expect(splitTemplateBody('保留人物身份。天空过曝就压高光。\n如果没有天空，就使用原背景。')).toEqual({
      base: '保留人物身份。',
      rules: ['天空过曝就压高光。', '如果没有天空，就使用原背景。']
    });
    expect(splitTemplateBody('生成 6 张同一人物不同动作，3:4。').rules).toEqual([]);
  });
  it('extracts editable output controls and requests one photograph per shot', () => {
    const prompt = '同一位模特坐在草地上，生成6张不同动作，3:4。';
    expect(readGenerationIntent(prompt)).toEqual({ count: 6, aspectRatio: '3:4', samePerson: true, varyPose: true });
    const shot = composeShotPrompt(prompt, '侧身回望', true);
    expect(shot).toContain('侧身回望');
    expect(shot).toContain('以人物参考图为准');
    expect(shot).not.toContain('生成6张');
    expect(readGenerationIntent('画面中的桌上有六张照片。').count).toBeUndefined();
  });

  it('matches person and product independently and yields a deterministic plan', () => {
    const rules: TemplateRule[] = [
      { natural_language: '保护人脸', compile_status: 'compiled', compiled_json: { condition: { op: 'region_match', subject_type: 'person', min_area_ratio: 0.3 }, action: 'append_instruction', instruction: '保留人物面容。' } },
      { natural_language: '保护商标', compile_status: 'compiled', compiled_json: { condition: { op: 'region_match', subject_type: 'product' }, action: 'append_instruction', instruction: '保留商品商标。' } }
    ];
    const first = planTemplateRules(rules, facts);
    expect(first).toMatchObject({ status: 'ready', instructions: ['保留人物面容。', '保留商品商标。'] });
    expect(JSON.stringify(planTemplateRules(rules, facts))).toBe(JSON.stringify(first));
  });

  it('applies named actions by priority, replaces slots once and identifies an unresolved prompt', () => {
    const rule = (priority: number, value: string): TemplateRule => ({
      priority, natural_language: value, compile_status: 'compiled',
      compiled_json: {
        condition: { op: 'region_match', subject_type: 'person' },
        actions: [
          { type: 'set_slot', slot: '背景', value },
          { type: 'select_variant', variant: '人像' },
          { type: 'set_param', target: 'aspect_ratio', value: '3:4' }
        ]
      }
    });
    const decision = planTemplateRules([rule(2, '浅灰背景'), rule(1, '白色背景')], facts);
    expect(decision.final_params).toEqual({ aspect_ratio: '3:4' });
    expect(decision.filled_slots['背景']).toEqual({ value: '浅灰背景', source: 'auto', rule: '浅灰背景' });
    const variants = [{ name: '人像', body: '场景：{{背景|自然背景}}' }];
    expect(prepareTemplateRuleBody('正文', variants, decision)).toEqual({ body: '场景：浅灰背景', error: undefined });
    expect(prepareTemplateRuleBody('场景：{{背景|自然背景}}', undefined).body).toBe('场景：自然背景');
    expect(prepareTemplateRuleBody('场景：{{背景}}', undefined).error).toContain('缺少槽位值');
  });

  it('fills a slot directly from cached facts and marks an unknown source for review', () => {
    const rule: TemplateRule = {
      natural_language: '使用第一主体的颜色', compile_status: 'compiled',
      compiled_json: {
        condition: { op: 'region_match', subject_type: 'person' },
        actions: [{ type: 'set_slot', slot: '颜色', source: 'subjects[0].attrs.color' }]
      }
    };
    expect(planTemplateRules([rule], facts).status).toBe('needs_review');
    const withColor = { ...facts, subjects: [{ ...facts.subjects[0]!, attrs: { color: '白色' } }, ...facts.subjects.slice(1)] };
    expect(planTemplateRules([rule], withColor).filled_slots.颜色?.value).toBe('白色');
  });

  it('marks unknown facts for review and distinguishes explicit absence', () => {
    const condition = { op: 'cmp', field: 'regions.sky.overexposed_ratio', cmp: '>', value: 0.3 } as const;
    expect(evaluateTemplateCondition(condition, facts)).toBe(true);
    const observedAbsent = { ...facts, regions: { ...facts.regions, sky: { present: false, bbox: null, overexposed_ratio: null, cloud_ratio: null } } };
    expect(evaluateTemplateCondition({
      op: 'and', args: [{ op: 'cmp', field: 'regions.sky.present', cmp: '==', value: true }, condition]
    }, observedAbsent)).toBe(false);
    expect(evaluateTemplateCondition({ op: 'not', arg: condition }, observedAbsent)).toBeUndefined();
    expect(planTemplateRules([{ natural_language: '天空过曝时压亮度', compile_status: 'compiled', compiled_json: { condition, action: 'append_instruction', instruction: '降低天空高光。' } }], undefined).status).toBe('needs_review');
  });
});
