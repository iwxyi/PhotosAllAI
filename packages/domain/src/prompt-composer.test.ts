import { describe, expect, it } from 'vitest';
import type { AnalysisResult } from '@photoallisai/contracts';

import { applyRetouchPlanPolicy, composeGenerationPrompt } from './prompt-composer';

const analysis: AnalysisResult = {
  schemaVersion: '1.0',
  summary: '城市夜景人像，背景存在路人',
  report: '主体清晰。',
  quality: { overallScore: 78, issues: [] },
  adjustments: { global: [], local: [] },
  generativeActions: [
    {
      id: 'remove-people', type: 'remove_object', target: '背景路人', region: null,
      instruction: '移除背景路人并自然补全街道', preserve: ['主体身份', '主体服装'],
      risk: 'medium', confidence: 0.92, enabled: true
    },
    {
      id: 'replace-sky', type: 'replace_background', target: '天空', region: null,
      instruction: '更换天空', preserve: ['建筑轮廓'], risk: 'high', confidence: 0.5, enabled: false
    }
  ],
  catalog: {
    shortDescription: '夜景人像', longDescription: '', scenes: ['城市夜景'],
    subjects: ['单人', '半身人像'], objects: ['人物', '路人'], mood: ['都市'],
    colors: ['蓝色'], keywords: ['街拍'], ocrText: ''
  },
  generationRecommendation: { recommended: true, templateId: null, reason: '背景干扰' }
};

describe('generation prompt composer', () => {
  it('renders a user prompt and template without requiring visual analysis', () => {
    const prompt = composeGenerationPrompt({
      templateBody: '{{user_instruction}}\n{{analysis.summary}}\n{{analysis.generative_actions}}\n{{catalog.subjects}}',
      userInstruction: '转换为水彩风，保留人物身份'
    });
    expect(prompt).toBe('转换为水彩风，保留人物身份');
  });
  it('includes enabled AI actions and deduplicated preservation rules', () => {
    const prompt = composeGenerationPrompt({
      templateBody: '{{analysis.summary}}\n{{analysis.generative_actions}}\n主体：{{catalog.subjects}}\n{{user_instruction}}\n必须保留：\n{{preservation_rules}}',
      analysis,
      userInstruction: '保持自然皮肤纹理',
      additionalPreservationRules: ['主体身份', '原始文字']
    });
    expect(prompt).toContain('移除背景路人');
    expect(prompt).not.toContain('更换天空');
    expect(prompt.match(/主体身份/g)).toHaveLength(1);
    expect(prompt).toContain('单人、半身人像');
  });

  it('preserves unknown variables for explicit user correction', () => {
    const prompt = composeGenerationPrompt({
      templateBody: 'Known: {{analysis.summary}}\nUnknown: {{future.variable}}',
      analysis,
      userInstruction: ''
    });
    expect(prompt).toContain('{{future.variable}}');
  });

  it('renders a retouch plan without requiring photo analysis or placeholders', () => {
    const plan = { goal: '清理背景路人', allowedChanges: '只修改背景', preserve: '保留人物身份', review: '检查边缘纹理' };
    const prompt = composeGenerationPrompt({ templateBody: 'legacy body', plan, userInstruction: '光线保持自然' });
    expect(prompt).toContain('修图目标：清理背景路人');
    expect(prompt).toContain('允许调整：只修改背景');
    expect(prompt).toContain('必须保留：保留人物身份');
    expect(prompt).toContain('验收要求：检查边缘纹理');
    expect(prompt).toContain('本次补充要求：光线保持自然');
    expect(prompt).not.toContain('legacy body');
    expect(prompt).not.toContain('当前照片主体');
  });

  it('adds only enabled analysis suggestions as subordinate photo context', () => {
    const prompt = composeGenerationPrompt({
      templateBody: 'legacy body',
      plan: { goal: '清理画面', allowedChanges: '背景', preserve: '人物', review: '' },
      analysis,
      userInstruction: ''
    });
    expect(prompt).toContain('当前照片主体（供判断修改范围）：单人、半身人像');
    expect(prompt).toContain('移除背景路人并自然补全街道');
    expect(prompt).not.toContain('更换天空');
    expect(prompt).not.toContain(analysis.summary);
  });

  it('uses the unified template body while still including per-photo context and rule instructions', () => {
    const prompt = composeGenerationPrompt({
      templateBody: '清理背景。\n本图要求：{{user_instruction}}',
      plan: { goal: '旧标题', allowedChanges: '', preserve: '', review: '', useTemplateBody: true },
      analysis,
      userInstruction: '降低天空高光'
    });
    expect(prompt).toContain('清理背景。\n本图要求：降低天空高光');
    expect(prompt).toContain('移除背景路人');
    expect(prompt).not.toContain('旧标题');
    expect(prompt.match(/降低天空高光/g)).toHaveLength(1);
  });

  it('filters per-photo analysis actions by plan type, confidence and risk before prompt composition', () => {
    const policy = applyRetouchPlanPolicy(analysis, {
      goal: '清理背景', allowedChanges: '', preserve: '', review: '',
      actionTypes: ['remove_object'], minimumConfidence: 0.8, skipHighRisk: true
    });
    expect(policy.selectedActionIds).toEqual(['remove-people']);
    expect(policy.skippedActionIds).toEqual([]);
    const strict = applyRetouchPlanPolicy(analysis, {
      goal: '修复背景', allowedChanges: '', preserve: '', review: '',
      actionTypes: ['replace_background'], minimumConfidence: 0.8, skipHighRisk: true
    });
    expect(strict.selectedActionIds).toEqual([]);
    expect(strict.skippedActionIds).toEqual(['remove-people']);
  });
});

