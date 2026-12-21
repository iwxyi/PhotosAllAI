import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('creates multiple films from the AI panel and persists edits when a project is reopened', async () => {
  test.setTimeout(70_000);
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-auto-films-'));
  const userData = path.join(root, 'user-data');
  const library = path.join(userData, 'library');
  const media = path.join(root, 'Short Walk');
  await mkdir(library, { recursive: true });
  await mkdir(media);
  const ffmpeg = (createRequire(path.resolve('apps/desktop/package.json'))('@ffmpeg-installer/ffmpeg') as { path: string }).path;
  await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
    'testsrc2=size=320x180:rate=30:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(media, 'walk.mp4')]);
  await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
    'color=c=blue:s=320x180', '-frames:v', '1', path.join(media, 'quiet.jpg')]);
  const catalog = new CatalogService(path.join(library, 'catalog.sqlite'));
  await catalog.importFolders([media]);
  const { id } = catalog.listAssetPage({ mediaType: 'video' }).items[0]!;
  const stillId = catalog.listAssetPage({ mediaType: 'image' }).items[0]!.id;
  catalog.close();

  const visualRequests: Array<{ images: number; description: string }> = [];
  let highlightId: string | undefined;
  let requestText = '';
  let requestedReview: unknown;
  const recutEvidence: number[] = [];
  const renderedOpenings: string[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: [{ content: string }, { content: Array<{ type: string; text?: string; image_url?: { url: string } }> }] };
    const content = body.messages[1]!.content;
    const count = content.filter(({ type }) => type === 'image_url').length;
    const direction = body.messages[0].content.includes('编剧、导演兼剪辑师');
    const audit = body.messages[0].content.includes('独立审片人');
    const recut = body.messages[0].content.includes('粗剪审片发现实际画面');
    const analysis = !direction && !audit && count > 0;
    if (analysis) visualRequests.push({ images: count, description: content[0]?.text ?? '' });
    if (direction && !recut) requestText = content[0]?.text ?? '';
    if (direction && !recut && count > 0) requestedReview = content.flatMap((item) =>
      item.text?.includes('reviewedVideo') ? [JSON.parse(item.text)] : []);
    if (recut) recutEvidence.push(count);
    const firstFilm = { title: '风从街口过', description: '从街口走到转角', story: '先出发再停下', emotion: '轻快转为安静', meaning: '把匆忙留在街口', ratio: '16:9',
      clips: [{ id, start: recut ? .45 : .3, end: count ? 1.55 : 1.4, highlightId, role: '引出出发动作', look: 'soft', transition: 'fade-black' },
        { id: stillId, start: 1.5, end: 2.5, role: '安静收尾', look: 'soft', transition: 'cut' }] };
    const secondFilm = { title: '转角的光', description: '光线的变化', story: '从暗处看到光', emotion: '好奇', meaning: '', ratio: '1:1',
      clips: [{ id, start: 2.8, end: 3, role: '捕捉一闪而过的光线', look: 'vivid', transition: 'cut' }] };
    const auditFacts = audit ? JSON.parse(content.at(-1)?.text ?? '{}') : undefined;
    const unchangedCut = auditFacts?.intendedStory === secondFilm.story;
    const needsRecut = auditFacts?.intendedStory === firstFilm.story && auditFacts.sourceClips[0].start === .3;
    if (auditFacts?.intendedStory === firstFilm.story) renderedOpenings.push(content[1]?.image_url?.url ?? '');
    const auditReport = { opening: needsRecut ? '开场仍在等待出发' : '开场立即进入动作', summary: '对照实际粗剪画面',
      needsRecut,
      issues: unchangedCut ? [{ at: 0, observed: '画面切走太早', expected: '看清光线变化' }] : [],
      review: needsRecut ? [{ id, start: .4, end: .95, question: '检查出发时刻' }]
        : unchangedCut ? [{ id, start: 2.5, end: 3.2, question: '检查光线变化' }] : [] };
    const recutTitle = recut ? JSON.parse(content[0]?.text ?? '{}').draft?.title : undefined;
    const recutReport = recutTitle === secondFilm.title ? { ...secondFilm, description: '只改了故事文字' } : firstFilm;
    const report = audit ? auditReport : recut ? recutReport : analysis
      ? { schemaVersion: '1.0', summary: '两段光线变化明显的画面', report: '从明处走到安静的转角',
        catalog: { shortDescription: '转角', longDescription: '街道画面', scenes: ['街道'], subjects: [], objects: [],
          mood: ['安静'], colors: [], keywords: ['街景'], ocrText: '' },
        quality: { overallScore: 85, issues: [] }, adjustments: { global: [], local: [] }, generativeActions: [],
        generationRecommendation: { recommended: false, templateId: null, reason: '' },
        moments: [{ start: .4, end: 1.5, kind: 'gesture', description: '从明到暗', confidence: 'high' }],
        advice: { trim: { start: .3, end: 3.7, reason: '开头和结尾是持机过渡' },
          rotation: { clockwiseDegrees: 2, evidenceTimes: [.2, 1.1], reason: '两次观察到相同的水平线倾斜' },
          other: [{ kind: 'stabilization', time: .55, reason: '该处有短促的画面抖动' }] } }
      : { films: [firstFilm, secondFilm], note: '', review: count ? [] : [{ id, start: .75, end: 1.65, question: '动作是否需要多留半拍' }],
        reviewSummary: count ? '调整第一段出点，完整保留动作。' : '' };
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(report) } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || !address) throw new Error('Test server failed to bind');
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')],
    env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
  try {
    const page = await app.firstWindow();
    await page.evaluate((port) => window.desktopApi.saveProviderProfile({
      name: 'Film fixture', kind: 'openai-compatible', purpose: 'vision', baseUrl: `http://127.0.0.1:${port}/v1`,
      modelId: 'film-fixture', apiKey: 'fixture', enabled: true, isDefault: true, requestTimeoutMs: 15_000, retryCount: 0, customHeaders: {}
    }), address.port);
    await page.getByRole('treeitem', { name: /Short Walk/ }).click();
    const composer = page.locator('.video-ai-dock');
    if (!await composer.isVisible()) await page.locator('.dock-tabbar').getByRole('button', { name: 'AI', exact: true }).click();
    await expect(composer.getByText('素材来自「Short Walk」')).toBeVisible();
    await page.locator('.catalog-card').filter({ hasText: 'walk.mp4' }).dblclick();
    const viewer = page.locator('.video-viewer');
    const player = viewer.locator('video');
    await expect(player).toHaveJSProperty('readyState', 4);
    await player.evaluate((element) => {
      const media = element as HTMLVideoElement;
      media.pause();
      return new Promise<void>((resolve) => {
        media.addEventListener('seeked', () => resolve(), { once: true });
        media.currentTime = .8;
      });
    });
    await viewer.getByRole('button', { name: '标记高光' }).click();
    await expect(viewer.getByRole('button', { name: '定位高光 0:00.8' })).toBeVisible();
    const initialMarker = (await page.evaluate((assetId) => window.desktopApi.listVideoHighlights(assetId), id))[0]!;
    await viewer.getByRole('button', { name: '高光后移 0.1 秒' }).click();
    await expect(viewer.getByRole('button', { name: '定位高光 0:00.9' })).toBeVisible();
    const savedMarkers = await page.evaluate((assetId) => window.desktopApi.listVideoHighlights(assetId), id);
    highlightId = savedMarkers[0]?.id;
    expect(savedMarkers[0]?.time).toBeCloseTo(initialMarker.time + .1, 3);
    await expect(player).toHaveJSProperty('paused', true);
    await viewer.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByRole('button', { name: '分析视频', exact: true }).click();
    await expect.poll(() => page.evaluate(async (assetId) => (await window.desktopApi.listAnalysisRevisions(assetId))[0]?.result.video?.moments[0]?.kind, id)).toBe('gesture');
    expect(visualRequests).toHaveLength(1);
    expect(JSON.parse(visualRequests[0]!.description).userMarkedSeconds).toEqual([savedMarkers[0]!.time]);
    expect(visualRequests[0]!.images).toBeGreaterThan(1);
    expect(JSON.parse(visualRequests[0]!.description).evidence.nativeFrames).toBe(120);
    await expect(viewer.locator('.video-analysis-range')).toHaveCount(1);
    await expect(viewer.locator('.video-highlight-tick')).toHaveCSS('background-color', 'rgb(255, 186, 86)');
    await expect(viewer.locator('.video-analysis-range')).toHaveCSS('background-color', 'rgb(103, 219, 239)');
    await viewer.getByRole('button', { name: '高光列表' }).click();
    await expect(viewer.getByRole('button', { name: '预览 AI 高光 从明到暗' })).toBeVisible();
    await expect(viewer.getByRole('button', { name: '预览保留区间' })).toBeVisible();
    await expect(viewer.getByText('旋转 · 顺时针 2°')).toBeVisible();
    await viewer.getByRole('button', { name: '关闭看图' }).click();
    const analysisPanel = page.getByRole('region', { name: '视觉分析' });
    await analysisPanel.getByRole('button', { name: '编辑分析' }).click();
    await analysisPanel.getByRole('textbox', { name: '分析摘要' }).fill('黑手套靠近镜头');
    await analysisPanel.getByRole('textbox', { name: '分析报告' }).fill('可以听出两次连续敲击，第二声后手离开镜头。');
    await analysisPanel.getByRole('textbox', { name: '片段 1 描述' }).fill('戴黑手套敲两下屏幕');
    await analysisPanel.getByRole('button', { name: '保存分析' }).click();
    await expect(analysisPanel.getByText('戴黑手套敲两下屏幕', { exact: true })).toBeVisible();
    await expect(page.getByText('指定为一键成片开场')).toHaveCount(0);
    await page.locator('.catalog-card').filter({ hasText: 'walk.mp4' }).click();
    await expect(composer.getByText('使用已选的 1 个素材')).toBeVisible();
    await page.locator('.catalog-card').filter({ hasText: 'quiet.jpg' }).click({ modifiers: ['ControlOrMeta'] });
    await expect(composer.getByText('使用已选的 2 个素材')).toBeVisible();
    await composer.getByRole('textbox', { name: '剪辑要求' }).fill('敲屏幕开场，再转场');
    await composer.getByRole('button', { name: '一键成片' }).click();
    const auto = page.getByRole('main', { name: '自动成片' });
    await expect(auto.getByRole('button', { name: '播放 风从街口过' })).toBeVisible({ timeout: 30_000 });
    await expect(auto.getByRole('button', { name: '播放 转角的光' })).toBeVisible({ timeout: 30_000 });
    expect(visualRequests).toHaveLength(2);
    expect(visualRequests[1]?.images).toBe(1);
    expect(requestText).toContain('敲屏幕开场，再转场');
    expect(requestText).toContain(highlightId!);
    expect(requestText).toContain('戴黑手套敲两下屏幕');
    expect(requestText).toContain('可以听出两次连续敲击，第二声后手离开镜头。');
    const marked = await page.evaluate(async () => (await window.desktopApi.listVideoProjects()).find((item) => item.title === '风从街口过')?.timeline.clips);
    expect(marked?.[0]).toMatchObject({ assetId: id, start: .45, end: 1.55 });
    expect(marked?.[1]).toMatchObject({ assetId: stillId, start: 0, end: 1 });
    expect(requestedReview).toEqual([expect.objectContaining({ reviewedVideo: id, start: .75, end: 1.65, requestedTimesInReadingOrder: expect.any(Array) })]);
    expect(recutEvidence).toEqual([1, 1]);
    expect(renderedOpenings).toHaveLength(2);
    expect(renderedOpenings.every((value) => value.startsWith('data:image/jpeg;base64,'))).toBe(true);
    expect(renderedOpenings[0]).not.toBe(renderedOpenings[1]);
    await expect(auto.getByText('粗剪审片 · 已复剪复验')).toBeVisible();
    const filmOptions = auto.getByRole('button', { name: '成片 Agent 选项' });
    await filmOptions.click();
    await expect(auto.getByRole('menuitem', { name: '使用内置 Agent' })).toBeVisible();
    await auto.getByRole('menuitem', { name: '交给外部 Agent' }).click();
    await expect(auto.getByRole('status').filter({ hasText: '已复制剪辑指令' })).toBeVisible();
    const clipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
    const taskAddress = clipboard.match(/本机任务地址 (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    const taskToken = clipboard.match(/任务令牌 ([a-f0-9]{64})/)?.[1];
    expect(taskAddress && taskToken).toBeTruthy();
    const auth = { Authorization: `Bearer ${taskToken}` };
    const post = (route: string, body: unknown) => fetch(taskAddress + route, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    expect((await fetch(taskAddress + '/evidence')).status).toBe(401);
    expect((await fetch(taskAddress + '/evidence', { headers: { ...auth, Origin: 'http://localhost' } })).status).toBe(403);
    await expect.poll(async () => (await fetch(taskAddress + '/evidence', { headers: auth })).status).toBe(200);
    const evidence = await (await fetch(taskAddress + '/evidence', { headers: auth })).json();
    expect(evidence).toMatchObject({ requirement: '敲屏幕开场，再转场', planSchema: expect.any(Object) });
    expect(evidence.evidence.map(({ id }: { id: string }) => id).sort()).toEqual([id, stillId].sort());
    expect(evidence.evidence.find((asset: { id: string }) => asset.id === id)).toMatchObject({
      summary: '黑手套靠近镜头', editedReport: '可以听出两次连续敲击，第二声后手离开镜头。',
      userHighlights: [expect.objectContaining({ id: highlightId })]
    });
    expect(JSON.stringify(evidence)).not.toContain(media);
    expect(visualRequests).toHaveLength(2);
    expect((await post('/review', { id: 'outside-selection', start: .4, end: 1.1, question: '看片' })).status).toBe(422);
    const frames = await post('/review', { id, start: .4, end: 1.1, question: '核对第二次敲击' });
    expect(frames.headers.get('Content-Type')).toBe('image/jpeg');
    expect(JSON.parse(decodeURIComponent(frames.headers.get('X-Film-Review')!))).toMatchObject({ reviewedVideo: id });
    expect((await frames.arrayBuffer()).byteLength).toBeGreaterThan(100);
    const externalPlan = { films: [{ title: '外部剪辑测试', description: '看完变化再切', story: '观察光线变化', emotion: '好奇',
      meaning: '', ratio: '16:9', clips: [{ id, start: .4, end: 1.5, role: '动作', look: 'original', transition: 'cut' },
        { id: stillId, start: 0, end: 1, role: '收尾', look: 'original', transition: 'cut' }] }], note: '' };
    const badPlan = structuredClone(externalPlan);
    badPlan.films[0]!.clips[0]!.id = 'outside-selection';
    expect((await post('/submit', badPlan)).status).toBe(422);
    expect((await post('/submit', externalPlan)).status).toBe(202);
    await expect.poll(async () => (await (await fetch(taskAddress + '/status', { headers: auth })).json()).stage, { timeout: 15_000 }).toBe('done');
    expect((await post('/submit', externalPlan)).status).toBe(200);
    await expect(auto.getByRole('button', { name: '播放 外部剪辑测试' })).toBeVisible();
    const externalProject = (await page.evaluate(() => window.desktopApi.listVideoProjects())).filter((item) => item.title === '外部剪辑测试');
    expect(externalProject).toHaveLength(1);
    expect(externalProject[0]).toMatchObject({ kind: 'automatic', story: { direction: { agent: 'external', roughCut: { status: 'approved' },
      reviewed: [expect.objectContaining({ question: '核对第二次敲击' })] } }, output: { duration: expect.any(Number) } });
    const second = auto.locator('article').filter({ hasText: '转角的光' });
    await expect(second.getByText('粗剪审片 · 待人工核对')).toBeVisible();
    await expect(second.getByText('光线的变化', { exact: true })).toBeVisible();
    const first = auto.locator('article').filter({ hasText: '风从街口过' });
    await expect(first.getByText('原片回看 · 2 处')).toBeVisible();
    await first.getByText('原片回看 · 2 处').click();
    await expect(first.getByText('动作是否需要多留半拍')).toBeVisible();
    await expect(first.getByText('轻快转为安静')).toBeVisible();
    await first.getByRole('button', { name: '播放 风从街口过' }).click();
    await expect(first.locator('video')).toHaveJSProperty('readyState', 4);
    await first.getByRole('button', { name: '打开工程' }).click();
    const editor = page.getByRole('main', { name: '视频编辑' });
    await expect(editor.locator('.video-editor-clip')).toHaveCount(2);
    const editDock = page.getByRole('complementary', { name: '剪辑' });
    await expect(editDock.getByRole('button', { name: '素材', exact: true })).toHaveCount(0);
    await expect(editDock.getByRole('textbox', { name: '搜索图库素材' })).toHaveCount(0);
    await editor.getByRole('textbox', { name: '工程名称' }).fill('测试更新后的故事');
    await editDock.getByRole('combobox', { name: '滤镜' }).selectOption('mono');
    const speed = editDock.getByRole('spinbutton', { name: '片段倍速' });
    await speed.fill('1.37');
    await speed.press('Tab');
    await expect(editor.locator('.video-editor-content video')).toHaveJSProperty('playbackRate', 1.37);
    await expect(editor.getByText('已保存')).toBeVisible();
    await editor.getByRole('button', { name: '返回项目' }).click();
    const projects = page.getByRole('main', { name: '项目' });
    await projects.getByRole('tab', { name: '自动剪辑' }).click();
    const updated = projects.locator('article').filter({ hasText: '测试更新后的故事' });
    await updated.getByRole('button', { name: '更新成片' }).click();
    await expect.poll(() => page.evaluate(async () => {
      const project = (await window.desktopApi.listVideoProjects()).find((item) => item.title === '测试更新后的故事');
      return Boolean(project?.output && project.output.revision === project.revision);
    })).toBe(true);
    await updated.getByRole('button', { name: '打开工程' }).click();
    await editDock.getByRole('button', { name: '调整', exact: true }).click();
    await expect(editDock.getByRole('combobox', { name: '滤镜' })).toHaveValue('mono');
    await expect(editDock.getByRole('spinbutton', { name: '片段倍速' })).toHaveValue('1.37');
    const project = await page.evaluate(async () => (await window.desktopApi.listVideoProjects()).find((item) => item.title === '测试更新后的故事'));
    expect(project?.output?.revision).toBe(project?.revision);
    expect(JSON.parse(await readFile(path.join(library, 'video-projects', 'projects', project!.id + '.json'), 'utf8')).timeline.clips[0].look).toBe('mono');
    await expect.poll(() => page.evaluate(async () => (await window.desktopApi.getWorkspaceSession()).activeTab)).toBe('video-editor');
    await page.reload();
    await expect(editor.getByRole('textbox', { name: '工程名称' })).toHaveValue('测试更新后的故事');
    await expect(editor.locator('.video-editor-clip')).toHaveCount(2);
    await editor.getByRole('button', { name: '返回项目' }).click();
    await projects.getByRole('button', { name: '新建视频工程' }).click();
    await projects.getByRole('textbox', { name: '工程名称' }).fill('我的工程');
    await projects.getByRole('button', { name: '创建', exact: true }).click();
    await expect(editor.getByRole('textbox', { name: '工程名称' })).toHaveValue('我的工程');
    await editor.locator('.video-editor-timeline').evaluate((timeline, assetId) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('application/x-photoallisai-assets', JSON.stringify([assetId]));
      timeline.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    }, id);
    await expect(editor.locator('.video-editor-clip')).toHaveCount(1);
    await expect.poll(() => page.evaluate(async () => (await window.desktopApi.listVideoProjects()).find((item) => item.title === '我的工程')?.timeline.clips.length)).toBe(1);
    const destination = path.join(root, 'moved projects');
    await mkdir(destination);
    const oldRoot = path.join(library, 'video-projects');
    const oldFiles = await readdir(path.join(oldRoot, 'projects'));
    const oldExports = await readdir(path.join(oldRoot, 'media'));
    expect(oldExports).toContain(project!.output!.version + '.mp4');
    await page.getByRole('button', { name: '打开工作区' }).click();
    await page.getByRole('menuitem', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '图库与存储' }).click();
    const storage = page.getByRole('region', { name: '视频工程目录' });
    await expect(storage.getByText(oldRoot, { exact: true })).toBeVisible();
    await app.evaluate(({ dialog }, target) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [target] }; };
    }, destination);
    await storage.getByRole('button', { name: '更换工程目录' }).click();
    await expect(storage.getByText('视频工程已迁移')).toBeVisible();
    expect(await readdir(path.join(destination, 'projects'))).toEqual(oldFiles);
    expect(await readdir(path.join(destination, 'media'))).toEqual(oldExports);
    expect(await readdir(oldRoot)).toEqual([]);
    expect(await readFile(path.join(userData, 'settings', 'video-project-directory'), 'utf8')).toBe(await realpath(destination));
    expect(await page.evaluate(() => window.desktopApi.getVideoProjectDirectory())).toBe(await realpath(destination));
    await page.getByRole('tab', { name: '视频编辑', exact: true }).click();
    await expect(editor.getByRole('textbox', { name: '工程名称' })).toHaveValue('我的工程');
    await editor.getByRole('textbox', { name: '工程名称' }).fill('迁移后的工程');
    await expect(editor.getByRole('status').filter({ hasText: '已保存' })).toBeVisible();
    const migrated = (await page.evaluate(() => window.desktopApi.listVideoProjects())).find((item) => item.title === '迁移后的工程');
    expect(migrated?.timeline.clips).toHaveLength(1);
    expect(JSON.parse(await readFile(path.join(destination, 'projects', migrated!.id + '.json'), 'utf8')).title).toBe('迁移后的工程');

    await page.evaluate((assetId) => window.desktopApi.copyAutoFilmHandoff({ assetIds: [assetId], requirement: '只剪选中视频' }), id);
    const narrow = await app.evaluate(({ clipboard }) => clipboard.readText());
    const narrowAddress = narrow.match(/本机任务地址 (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    const narrowToken = narrow.match(/任务令牌 ([a-f0-9]{64})/)?.[1];
    const narrowAuth = { Authorization: `Bearer ${narrowToken}` };
    expect(narrowAddress && narrowToken).toBeTruthy();
    expect((await fetch(narrowAddress + '/evidence', { headers: auth })).status).toBe(401);
    await expect.poll(async () => (await fetch(narrowAddress + '/evidence', { headers: narrowAuth })).status).toBe(200);
    const narrowEvidence = await (await fetch(narrowAddress + '/evidence', { headers: narrowAuth })).json();
    expect(narrowEvidence.evidence.map((asset: { id: string }) => asset.id)).toEqual([id]);
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
    }).catch(() => undefined);
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
