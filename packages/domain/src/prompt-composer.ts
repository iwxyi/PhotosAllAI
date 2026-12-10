import type { AnalysisResult, RetouchPlan } from '@photoallisai/contracts';

export type ComposePromptInput = {
  templateBody: string;
  analysis?: AnalysisResult | undefined;
  userInstruction: string;
  additionalPreservationRules?: readonly string[];
  plan?: RetouchPlan | undefined;
};

export function formatRetouchPlan(plan: RetouchPlan): string {
  return [
    `修图目标：${plan.goal.trim()}`,
    plan.allowedChanges.trim() && `允许调整：${plan.allowedChanges.trim()}`,
    plan.preserve.trim() && `必须保留：${plan.preserve.trim()}`,
    plan.review.trim() && `验收要求：${plan.review.trim()}`
  ].filter(Boolean).join('\n');
}

export function applyRetouchPlanPolicy<T extends AnalysisResult>(analysis: T, plan?: RetouchPlan, disabledIds: ReadonlySet<string> = new Set()): { analysis: T; selectedActionIds: string[]; skippedActionIds: string[] } {
  const allowedTypes = new Set(plan?.actionTypes ?? []);
  const minimumConfidence = plan?.minimumConfidence ?? 0;
  const selectedActionIds: string[] = [];
  const skippedActionIds: string[] = [];
  const generativeActions = analysis.generativeActions.map((action) => {
    const eligible = action.enabled
      && !disabledIds.has(action.id)
      && (!allowedTypes.size || allowedTypes.has(action.type))
      && action.confidence >= minimumConfidence
      && !(plan?.skipHighRisk && action.risk === 'high');
    if (eligible) selectedActionIds.push(action.id);
    else if (action.enabled) skippedActionIds.push(action.id);
    return { ...action, enabled: eligible };
  });
  return { analysis: { ...analysis, generativeActions } as T, selectedActionIds, skippedActionIds };
}

const variables = new Set([
  'analysis.summary',
  'analysis.generative_actions',
  'catalog.subjects',
  'user_instruction',
  'preservation_rules'
]);

export function composeGenerationPrompt(input: ComposePromptInput): string {
  const enabledActions = input.analysis?.generativeActions.filter((action) => action.enabled) ?? [];
  const preservationRules = new Set([
    ...enabledActions.flatMap((action) => action.preserve),
    ...(input.additionalPreservationRules ?? [])
  ]);
  if (input.plan) {
    return [
      formatRetouchPlan(input.plan),
      input.analysis?.catalog.subjects.length ? `当前照片主体（供判断修改范围）：${input.analysis.catalog.subjects.join('、')}` : '',
      enabledActions.length ? `本图已选择的分析建议（仅在符合上述修改范围和保留要求时执行）：\n${enabledActions.map((action, index) => `${index + 1}. ${action.instruction}（目标：${action.target}）`).join('\n')}` : '',
      preservationRules.size ? `本图额外保护要求：\n${[...preservationRules].map((rule) => `- ${rule}`).join('\n')}` : '',
      input.userInstruction.trim() ? `本次补充要求：${input.userInstruction.trim()}` : ''
    ].filter(Boolean).join('\n\n').trim();
  }
  const values: Record<string, string> = {
    'analysis.summary': input.analysis?.summary ?? '',
    'analysis.generative_actions': enabledActions
      .map((action, index) => `${index + 1}. ${action.instruction}（目标：${action.target}）`)
      .join('\n'),
    'catalog.subjects': input.analysis?.catalog.subjects.join('、') ?? '',
    user_instruction: input.userInstruction.trim(),
    preservation_rules: [...preservationRules].map((rule) => `- ${rule}`).join('\n')
  };

  const rendered = input.templateBody.replace(/\{\{\s*([a-z_.]+)\s*\}\}/g, (match, name: string) => {
    if (!variables.has(name)) return match;
    return values[name] ?? '';
  });

  return rendered
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

