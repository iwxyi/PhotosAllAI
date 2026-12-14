import type { ConditionExpr, FactRecord, PromptTemplate, RuleAspectRatio, TemplateRule, TemplateRuleAction } from '@photoallisai/contracts';
import { splitTemplateBody } from './template-body';

type Match = boolean | undefined;

function readField(facts: FactRecord, field: string): unknown {
  let value: unknown = facts;
  for (const key of field.replace(/\[([0-9]+)\]/gu, '.$1').split('.')) {
    value = value && typeof value === 'object' && Object.hasOwn(value, key)
      ? (value as Record<string, unknown>)[key]
      : undefined;
  }
  return value;
}

export function evaluateTemplateCondition(expr: ConditionExpr, facts: FactRecord): Match {
  switch (expr.op) {
    case 'and': {
      const results = expr.args.map((arg) => evaluateTemplateCondition(arg, facts));
      return results.includes(false) ? false : results.includes(undefined) ? undefined : true;
    }
    case 'or': {
      const results = expr.args.map((arg) => evaluateTemplateCondition(arg, facts));
      return results.includes(true) ? true : results.includes(undefined) ? undefined : false;
    }
    case 'not': {
      const result = evaluateTemplateCondition(expr.arg, facts);
      return result === undefined ? undefined : !result;
    }
    case 'region_match': {
      const subjects = facts.subjects.filter((subject) => subject.type === expr.subject_type);
      const minimum = expr.min_area_ratio;
      if (minimum === undefined) return subjects.length > 0;
      if (subjects.some((subject) => subject.area_ratio !== null && subject.area_ratio >= minimum)) return true;
      return subjects.some((subject) => subject.area_ratio === null) ? undefined : false;
    }
    case 'exists':
      return readField(facts, expr.field) != null;
    case 'cmp': {
      const value = readField(facts, expr.field);
      if (value == null || typeof value !== typeof expr.value) return undefined;
      if (expr.cmp === '==') return value === expr.value;
      if (expr.cmp === '!=') return value !== expr.value;
      if (typeof value !== 'number' || typeof expr.value !== 'number') return undefined;
      if (expr.cmp === '>') return value > expr.value;
      if (expr.cmp === '>=') return value >= expr.value;
      if (expr.cmp === '<') return value < expr.value;
      return value <= expr.value;
    }
  }
}

export type TemplateRuleDecision = {
  status: 'ready' | 'needs_review' | 'skip';
  instructions: string[];
  reasons: string[];
  filled_slots: Record<string, { value: string; source: 'auto'; rule: string }>;
  final_params: { aspect_ratio?: RuleAspectRatio };
  variant?: string;
  matched: number;
};

export function planTemplateRules(rules: readonly TemplateRule[], facts: FactRecord | undefined): TemplateRuleDecision {
  const output: TemplateRuleDecision = {
    status: 'ready', instructions: [], reasons: [], matched: 0, filled_slots: Object.create(null), final_params: {}
  };
  const ordered = [...rules].sort((left, right) => (left.priority ?? 0) - (right.priority ?? 0));
  for (const rule of ordered) {
    if (rule.compile_status !== 'compiled' || !rule.compiled_json) {
      output.status = 'needs_review';
      output.reasons.push(`规则待编译：${rule.natural_language}`);
      continue;
    }
    const match = facts && evaluateTemplateCondition(rule.compiled_json.condition, facts);
    if (match === false) continue;
    if (match === undefined) {
      output.status = 'needs_review';
      output.reasons.push(`缺少用于判断的分析事实：${rule.natural_language}`);
      continue;
    }
    output.matched += 1;
    output.reasons.push(rule.natural_language);
    const compiled = rule.compiled_json;
    const actions: TemplateRuleAction[] = 'actions' in compiled
      ? compiled.actions
      : compiled.action === 'append_instruction' ? [{ type: compiled.action, instruction: compiled.instruction }] : [{ type: compiled.action }];
    for (const action of actions) {
      switch (action.type) {
        case 'append_instruction': output.instructions.push(action.instruction); break;
        case 'set_slot': {
          const value = action.source && facts ? readField(facts, action.source) : action.value;
          if (value == null) {
            output.status = 'needs_review';
            output.reasons.push(`缺少用于判断的分析事实：${rule.natural_language}（${action.slot}）`);
          } else {
            output.filled_slots[action.slot] = { value: String(value), source: 'auto', rule: rule.natural_language };
          }
          break;
        }
        case 'set_param': output.final_params[action.target] = action.value; break;
        case 'select_variant': output.variant = action.variant; break;
        case 'skip':
          if (output.status === 'ready') output.status = 'skip';
          break;
        case 'exclude_region':
          output.reasons.push('区域排除需要蒙版支持，请复核后选择是否生成。');
          output.status = 'needs_review';
          break;
        case 'needs_review': output.status = 'needs_review'; break;
      }
    }
  }
  return output;
}

// Custom slots use an explicit default when supplied, so they also work on the direct path.
const customSlot = /\{\{\s*([^{}|]+?)(?:\s*\|\s*([^{}]*?))?\s*\}\}/gu;
const legacySlots = new Set(['analysis.summary', 'analysis.generative_actions', 'catalog.subjects', 'user_instruction', 'preservation_rules']);

export function listTemplateSlots(body: string): string[] {
  return [...new Set([...body.matchAll(customSlot)].map((match) => match[1]!.trim()).filter((name) => !legacySlots.has(name)))];
}

export function assembleTemplateSlots(body: string, decision?: TemplateRuleDecision) {
  const unresolved = new Set<string>();
  const rendered = body.replace(customSlot, (raw, key: string, fallback: string | undefined) => {
    const name = key.trim();
    if (legacySlots.has(name)) return raw;
    const value = decision?.filled_slots[name]?.value ?? fallback;
    if (value === undefined) { unresolved.add(name); return raw; }
    return value;
  });
  return { body: rendered, unresolved: [...unresolved] };
}

export function prepareTemplateRuleBody(body: string, variants: readonly { name: string; body: string }[] | undefined, decision?: TemplateRuleDecision) {
  const selected = decision?.variant ? variants?.find(({ name }) => name === decision.variant) : undefined;
  const assembled = assembleTemplateSlots(selected?.body ?? body, decision);
  const error = decision?.variant && !selected ? `找不到模板变体「${decision.variant}」`
    : assembled.unresolved.length ? `缺少槽位值：${assembled.unresolved.join('、')}` : undefined;
  return { body: assembled.body, error };
}

export function planTemplateForPhoto(template: PromptTemplate | null | undefined, facts: FactRecord | undefined): TemplateRuleDecision {
  const decision = planTemplateRules(template?.plan?.rules ?? [], facts);
  if (template?.compilationStatus === 'pending' || template?.compilationStatus === 'failed') {
    return { ...decision, status: 'needs_review', reasons: [template.compilationStatus === 'pending'
      ? '模板正在分析规则，请等待编译完成。'
      : template.compilationError || '模板规则分析失败，请重试。'] };
  }
  if (template?.plan?.ruleBody && !splitTemplateBody(template.body, template.plan.rules?.map((rule) => rule.natural_language)).base && decision.status === 'ready' && decision.matched === 0) {
    return { ...decision, status: 'skip', reasons: ['未命中规则，保留原图。'] };
  }
  return decision;
}
