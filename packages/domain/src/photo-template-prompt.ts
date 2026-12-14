import type { AnalysisResult, PromptTemplate } from '@photoallisai/contracts';
import { applyRetouchPlanPolicy, composeGenerationPrompt } from './prompt-composer';
import { prepareTemplateRuleBody, type TemplateRuleDecision } from './template-rule-evaluator';

export function buildPhotoTemplatePrompt(
  template: PromptTemplate | null | undefined,
  analysis: AnalysisResult | undefined,
  instructions: readonly string[],
  decision?: TemplateRuleDecision
) {
  const policy = analysis ? applyRetouchPlanPolicy(analysis, template?.plan) : undefined;
  const userInstruction = [...instructions, ...(decision?.instructions ?? [])].filter(Boolean).join('\n');
  const prepared = prepareTemplateRuleBody(template?.body ?? '{{user_instruction}}', template?.plan?.variants, decision);
  const plan = template?.plan && decision?.variant ? { ...template.plan, useTemplateBody: true } : template?.plan;
  const rendered = composeGenerationPrompt({ templateBody: prepared.body, plan, analysis: policy?.analysis, userInstruction });
  const prompt = !plan && userInstruction && !/\{\{\s*user_instruction\s*\}\}/u.test(prepared.body)
    ? [rendered, userInstruction].filter(Boolean).join('\n\n')
    : rendered;
  return { prompt, userInstruction, error: prepared.error, disabledActionIds: policy?.skippedActionIds ?? [] };
}
