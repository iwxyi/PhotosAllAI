import { createServer } from 'node:http';
import { mkdtemp, mkdir, copyFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('runs the same sky rule in the desktop workflow and the built-in Agent', async ({}, testInfo) => {
  test.setTimeout(60_000);
  const root = await mkdtemp(path.join(tmpdir(), 'single-rule-template-'));
  const userData = path.join(root, 'profile');
  const source = path.join(root, 'photos');
  const demo = path.resolve('apps/desktop/src/renderer/public/demo');
  await Promise.all([mkdir(source), mkdir(path.join(userData, 'library'), { recursive: true })]);
  const scenarios = [
    { name: 'coast.jpg', present: true, overexposed: 0.64 },
    { name: 'mountain.jpg', present: true, overexposed: 0 },
    { name: 'forest.jpg', present: false, overexposed: null },
    { name: 'street.jpg', present: true, overexposed: null }
  ];
  await Promise.all(scenarios.map(({ name }) => copyFile(path.join(demo, name), path.join(source, name))));
  const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
  await catalog.importFolders([source]);
  const assets = catalog.listAssets();
  catalog.close();
  const jpeg = await readFile(path.join(demo, 'coast.jpg'), 'base64');
  const generated: Array<Record<string, unknown>> = [];
  let analysisIndex = 0;
  let compileCalls = 0;
  let agentStep = 0;
  let agentTemplateId = '';
  let agentGenerationProfileId = '';
  const matchedAssetId = assets.find((asset) => asset.fileName === 'coast.jpg')!.id;
  const server = createServer(async (request, response) => {
    const buffers: Buffer[] = [];
    for await (const chunk of request) buffers.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(buffers).toString());
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/nano-banana/images') {
      generated.push(body);
      response.end(JSON.stringify({ data: [{ b64_json: jpeg }] }));
      return;
    }
    const messages = body.messages as Array<{ content: string | Array<{ text?: string }> }>;
    const systemPrompt = String(messages[0]?.content ?? '');
    const lastContent = messages.at(-1)?.content;
    if (systemPrompt.includes('PhotosAllAI 的通用执行助手')) {
      const history = messages.map(({ content }) => typeof content === 'string' ? content : '').join('\n');
      const tool = (name: string, args: Record<string, unknown>) => ({ type: 'tool', text: name, name, arguments: args });
      const planId = /"planId":"([0-9a-f-]{36})"/u.exec(history)?.[1];
      const resultId = /"generation":\{"id":"([0-9a-f-]{36})"/u.exec(history)?.[1];
      const steps = [
        () => tool('templates.plan', { templateId: agentTemplateId, assetIds: assets.map((asset) => asset.id), instruction: '保持原始构图。' }),
        () => tool('runtime.plan', { goal: '只处理天空过曝的照片', steps: ['检查命中图', '按模板生成'], acceptance: ['保留其余画面'] }),
        () => tool('vision.inspect', { assetIds: [matchedAssetId], goal: '查看命中图的天空' }),
        () => tool('jobs.submit', { kind: 'generation', assetIds: [matchedAssetId], providerProfileId: agentGenerationProfileId, templatePlanId: planId }),
        () => tool('vision.inspect', { assetIds: [matchedAssetId], resultIds: [resultId], goal: '查看生成效果' })
      ];
      const output = steps[agentStep++]?.() ?? { type: 'finish', text: '已按模板处理命中照片，另外两张已跳过，一张需复核。' };
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
      return;
    }
    if (Array.isArray(lastContent) && lastContent.some(({ text }) => /^(original|result): /u.test(text ?? ''))) {
      const ids = lastContent.flatMap(({ text }) => /^(?:original|result): (.+)$/u.exec(text ?? '')?.slice(1) ?? []);
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        summary: '检查了输入和输出', images: ids.map((id) => ({ id, observations: [], meetsGoal: true, issues: [], suggestedEdits: '' }))
      }) } }] }));
      return;
    }
    const analysisRequest = Array.isArray(body.messages?.at(-1)?.content);
    const scenario = analysisRequest ? scenarios[analysisIndex++] : undefined;
    if (!analysisRequest) compileCalls += 1;
    const content = scenario ? {
      schemaVersion: '1.0', summary: scenario.name, report: '测试分析',
      quality: { overallScore: 80, issues: [] }, adjustments: { global: [], local: [] }, generativeActions: [],
      catalog: { shortDescription: scenario.name, longDescription: '', scenes: [], subjects: [], objects: [], mood: [], colors: [], keywords: [] },
      generationRecommendation: { recommended: false, templateId: null, reason: '' },
      facts: {
        schema_version: 1, subjects: [],
        regions: { sky: { present: scenario.present, bbox: null, overexposed_ratio: scenario.overexposed, cloud_ratio: null }, background: null, face: null },
        global: { underexposed: false, ev_estimate: null, color_cast: null }, labels: [], description: scenario.name
      }
    } : { error: '模拟模型未能编译这条规则' };
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    const visionId = await page.evaluate(async (baseUrl) => {
      const configuration = { baseUrl, enabled: true, isDefault: true, apiKey: 'fixture', requestTimeoutMs: 30_000, retryCount: 0, customHeaders: {} } as const;
      await window.desktopApi.saveProviderProfile({ ...configuration, kind: 'acedata-nano-banana', purpose: 'generation', name: 'Fixture image generator', modelId: 'fixture-image' });
      const vision = await window.desktopApi.saveProviderProfile({ ...configuration, kind: 'openai-compatible', purpose: 'vision', name: 'Fixture analysis', modelId: 'fixture-vision' });
      return vision.id;
    }, `http://127.0.0.1:${port}`);
    for (const scenario of scenarios) {
      const assetId = assets.find((asset) => asset.fileName === scenario.name)!.id;
      await page.evaluate(({ assetId, visionId }) => window.desktopApi.enqueueTask({ kind: 'analysis', assetId, payload: { providerProfileId: visionId, mode: 'full' } }), { assetId, visionId });
      await expect.poll(() => page.evaluate(async (assetId) => (await window.desktopApi.listAnalysisRevisions(assetId))[0]?.result.facts?.regions.sky, assetId))
        .toMatchObject({ present: scenario.present, overexposed_ratio: scenario.overexposed });
    }
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '提示词模板', exact: true }).click();
    await page.getByRole('textbox', { name: '标题', exact: true }).fill('天空高光修复');
    await page.getByRole('textbox', { name: '规则', exact: true }).fill('天空过曝就压高光。');
    await expect(page.locator('.template-editor input, .template-editor textarea')).toHaveCount(3);
    await page.getByRole('button', { name: '创建模板', exact: true }).click();
    await expect.poll(() => page.evaluate(async () => (await window.desktopApi.listPromptTemplates())[0]?.plan?.rules?.[0]?.compile_status)).toBe('compiled');
    expect(await page.evaluate(async () => (await window.desktopApi.listPromptTemplates())[0]?.description)).toBe('');
    await expect(page.locator('.template-card small').first()).toHaveText('天空过曝就压高光。');
    const compiled = page.getByRole('button', { name: '已保存的规则编译结果 (Debug)', exact: true });
    await expect(compiled).toHaveCount(0);
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '高级', exact: true }).click();
    const toggle = page.getByRole('checkbox', { name: '开发者模式', exact: true });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect.poll(() => page.evaluate(async () => (await window.desktopApi.getAppSettings()).developerMode)).toBe(true);
    await expect(toggle).toBeChecked();
    await page.getByRole('tab', { name: '提示词模板', exact: true }).click();
    await page.locator('.template-card').filter({ hasText: '天空高光修复' }).click();
    await compiled.click();
    await expect(page.locator('pre[aria-label="已保存的规则编译结果 (Debug)"]')).toContainText('regions.sky.overexposed_ratio');
    await expect(page.locator('pre[aria-label="已保存的规则编译结果 (Debug)"]')).toContainText('"compile_source": "builtin"');
    await page.getByRole('tab', { name: '图库', exact: true }).click();
    for (const asset of assets) {
      await page.locator(`.catalog-card[data-asset-id="${asset.id}"]`).dblclick();
      if (asset.fileName === 'coast.jpg') {
        const analysisPanel = page.getByRole('region', { name: '视觉分析', exact: true });
        await analysisPanel.getByRole('button', { name: '原子事实 (Debug)', exact: true }).click();
        await expect(analysisPanel.locator('pre[aria-label="原子事实 (Debug)"]')).toContainText('"overexposed_ratio": 0.64');
        await analysisPanel.getByRole('button', { name: '保留原则与分析建议 (Debug)', exact: true }).click();
        await expect(analysisPanel.locator('pre[aria-label="保留原则与分析建议 (Debug)"]')).toContainText('preservationRules');
      }
      await page.getByRole('button', { name: '添加到 AI 修图', exact: true }).click();
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: '打开批量修图' }).click();
    await page.getByRole('button', { name: '插入提示词模板' }).click();
    await page.getByRole('checkbox', { name: /天空高光修复/ }).check();
    await page.keyboard.press('Escape');
    await page.getByLabel('批次整体提示词').fill('保持原始构图。');
    await page.getByRole('button', { name: '全部运行', exact: true }).click();
    const plan = page.getByRole('dialog', { name: '处理计划' });
    await expect(plan.getByText('1 张待生成', { exact: true })).toBeVisible();
    await expect(plan.getByText('1 张需复核', { exact: true })).toBeVisible();
    await expect(plan.getByText('2 张规则跳过', { exact: true })).toBeVisible();
    const originalViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    await page.setViewportSize({ width: 380, height: 630 });
    for (const label of ['补充分析', '返回修改', '确认入队']) {
      const button = plan.getByRole('button', { name: label, exact: true });
      await expect(button).toBeVisible();
      expect(await button.evaluate((element) => {
        const labelRange = document.createRange();
        labelRange.selectNodeContents(element);
        const { left, right } = element.getBoundingClientRect();
        const dialog = element.closest('dialog')!.getBoundingClientRect();
        return { fits: left >= dialog.left && right <= dialog.right, lines: labelRange.getClientRects().length };
      }), label).toEqual({ fits: true, lines: 1 });
    }
    await plan.screenshot({ path: testInfo.outputPath('处理计划-窄窗口.png'), animations: 'disabled' });
    await page.setViewportSize(originalViewport);
    await expect(plan.getByRole('combobox', { name: '计划输出比例' })).toHaveCount(0);
    for (const scenario of scenarios) {
      const row = plan.locator('fieldset').filter({ hasText: scenario.name });
      if (scenario.name === 'coast.jpg') {
        await expect(row.getByRole('checkbox', { name: '加入队列' })).toBeChecked();
        await row.getByRole('button', { name: '计划使用的原子事实 (Debug)', exact: true }).click();
        await expect(row.locator('pre[aria-label="计划使用的原子事实 (Debug)"]')).toContainText('"overexposed_ratio": 0.64');
        await row.getByRole('button', { name: '编排输出 (Debug)', exact: true }).click();
        await expect(row.locator('pre[aria-label="编排输出 (Debug)"]')).toContainText('"matched": 1');
        await row.getByText('最终提示词').click();
        const prompt = await row.getByRole('textbox').inputValue();
        expect(prompt).toContain('仅压低天空过曝区域的高光');
        expect(prompt).not.toContain('天空过曝就压高光');
      } else if (scenario.present && scenario.overexposed === null) {
        await expect(row.getByText('需复核', { exact: true })).toBeVisible();
        await expect(row).toContainText('缺少用于判断的分析事实');
      } else {
        await expect(row.getByRole('checkbox', { name: '加入队列' })).toHaveCount(0);
        await expect(row).toContainText('未命中规则，保留原图。');
      }
    }
    await plan.getByRole('button', { name: '确认入队' }).click();
    await expect.poll(() => generated.length).toBe(1);
    const generatedPhoto = page.locator(`[data-workflow-asset-id="${assets.find((asset) => asset.fileName === 'coast.jpg')!.id}"]`);
    await generatedPhoto.getByRole('button', { name: '生成任务参数 (Debug)', exact: true }).click();
    await expect(generatedPhoto.locator('pre[aria-label="生成任务参数 (Debug)"]')).toContainText('"task_type": "planned"');
    expect(compileCalls).toBe(1);
    expect(analysisIndex).toBe(scenarios.length);

    const agentSetup = await page.evaluate(async () => ({
      template: (await window.desktopApi.listPromptTemplates()).find((template) => template.name === '天空高光修复'),
      provider: (await window.desktopApi.listProviderProfiles()).find((provider) => provider.purpose === 'generation')
    }));
    agentTemplateId = agentSetup.template!.id;
    agentGenerationProfileId = agentSetup.provider!.id;
    const agent = await page.evaluate(async (assetIds) => {
      const session = await window.desktopApi.createAgentSession({ assetIds });
      await window.desktopApi.sendAgentMessage({ sessionId: session.id, text: '按天空高光修复模板处理这批照片，仅生成命中规则的图片。' });
      return session.id;
    }, assets.map((asset) => asset.id));
    await expect.poll(async () => {
      const current = await page.evaluate((id) => window.desktopApi.getAgentSession(id), agent);
      return { status: current.status, errors: current.calls.filter((call) => call.status === 'error').map((call) => call.result) };
    }, { timeout: 25_000 }).toEqual({ status: 'completed', errors: [] });
    const completed = await page.evaluate((id) => window.desktopApi.getAgentSession(id), agent);
    const agentPlan = completed.calls.find((call) => call.name === 'templates.plan')?.templatePlan;
    expect(agentPlan?.items.filter((item) => item.status === 'ready').map((item) => item.assetId)).toEqual([matchedAssetId]);
    expect(agentPlan?.items.filter((item) => item.status === 'skip')).toHaveLength(2);
    expect(agentPlan?.items.filter((item) => item.status === 'needs_review')).toHaveLength(1);
    expect(generated).toHaveLength(2);
    expect(generated[1]?.prompt).toBe(generated[0]?.prompt);
    expect(compileCalls).toBe(1);
    expect(analysisIndex).toBe(scenarios.length);
  } finally {
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
