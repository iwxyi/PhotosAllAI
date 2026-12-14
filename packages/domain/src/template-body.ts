import type { TemplateRule } from '@photoallisai/contracts';

const conditionStart = /^(?:如果|若|当|只要|仅当|仅在|遇到|一旦|if\b|when\b)/iu;
const conditionalConnector = /(?:就|则|时|才)(?:先|把|将|用|请|需要|要|直接|只|优先|不|跳过|压|保留|移除|降低|调整|提亮|转|换|改|增加|减|采用|输出)/u;

export function templateBodySentences(body: string): string[] {
  return [...body.matchAll(/[^。！？；;\r\n]+[。！？；;]*/gu)].map(([sentence]) => sentence.trim()).filter(Boolean);
}

export function splitTemplateBody(body: string, additionalRules: readonly string[] = []): { base: string; rules: string[] } {
  const base: string[] = [];
  const rules: string[] = [];
  const recognized = new Set(additionalRules);
  for (const line of body.split(/\r?\n/u)) {
    for (const sentence of line.match(/[^。！？；;]+[。！？；;]*|[。！？；;]+/gu) ?? ['']) {
      const text = sentence.trim();
      if (recognized.has(text) || conditionStart.test(text) || conditionalConnector.test(text)) rules.push(text);
      else base.push(sentence);
    }
    base.push('\n');
  }
  return { base: base.join('').trim(), rules };
}


export function compileKnownTemplateRule(naturalLanguage: string): TemplateRule | undefined {
  const sentence = naturalLanguage.replace(/[\s，,。.!！]+/gu, '');
  if (!/^(?:如果|若|当)?天空(?:区域)?过曝(?:时)?(?:就|则)?(?:压(?:低)?|降低|压暗)(?:天空)?高光$/u.test(sentence)) return undefined;
  return {
    natural_language: naturalLanguage,
    compile_status: 'compiled',
    compile_source: 'builtin',
    compiled_json: {
      condition: { op: 'and', args: [
        { op: 'cmp', field: 'regions.sky.present', cmp: '==', value: true },
        { op: 'cmp', field: 'regions.sky.overexposed_ratio', cmp: '>', value: 0 }
      ] },
      actions: [{ type: 'append_instruction', instruction: '仅压低天空过曝区域的高光，其余画面保持原样。' }]
    }
  };
}
