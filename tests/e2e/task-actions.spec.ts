import path from 'node:path';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron, expect, test } from '@playwright/test';
import { TaskService } from '../../apps/desktop/src/main/task-service';

test('batch and image menus have separate scopes and running batch deletion requires confirmation', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-task-actions-'));
  const library = path.join(directory, 'library');
  await mkdir(library);
  const databasePath = path.join(library, 'catalog.sqlite');
  const service = new TaskService(databasePath);
  const makeTask = (assetId: string, batchId: string) => {
    const task = service.enqueue({ kind: 'analysis', assetId, payload: { providerProfileId: 'cf9c8a2a-e903-45c9-b531-129a0d4fbe5d', mode: 'full', submissionId: batchId } });
    service.pause(task.id);
    return task;
  };
  const a = makeTask('a', 'first');
  const b = makeTask('b', 'first');
  const c = makeTask('c', 'first');
  const d = makeTask('d', 'second');
  makeTask('e', 'second');
  const f = makeTask('f', 'third');
  for (let index = 0; index < 12; index += 1) makeTask(`history-${index}`, 'scroll-history');
  service.close();
  const database = new DatabaseSync(databasePath);
  database.prepare("UPDATE tasks SET status = 'completed' WHERE id IN (?, ?)").run(a.id, f.id);
  database.prepare("UPDATE tasks SET status = 'failed', error_code = 'PROVIDER_HTTP_400' WHERE id = ?").run(b.id);
  database.prepare('UPDATE tasks SET created_at = (SELECT MAX(created_at) + 1 FROM tasks) WHERE id = ?').run(a.id);
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: directory } });
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    await app.evaluate(({ dialog }) => {
      const state = { response: 0, messages: [] as string[] };
      (globalThis as unknown as { taskDialog: typeof state }).taskDialog = state;
      dialog.showMessageBox = (async (options: { message: string; detail?: string }) => {
        state.messages.push(`${options.message}\n${options.detail}`);
        return { response: state.response, checkboxChecked: false };
      }) as typeof dialog.showMessageBox;
    });
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '任务中心', exact: true }).click();
    const center = page.locator('.task-center-page');
    await expect(center.locator('h2').filter({ hasText: '任务中心' })).toHaveCount(0);
    await expect(center.getByRole('button', { name: '全部', exact: true })).toHaveText('全部4');
    await expect(center.getByRole('button', { name: '运行中', exact: true })).toHaveText('运行中0');
    await expect(center.getByRole('button', { name: '运行', exact: true })).toHaveCount(0);
    await expect(center.getByRole('button', { name: '暂停', exact: true })).toHaveCount(0);
    await center.getByRole('button', { name: '生成分类' }).click();
    await expect(center.locator('.task-batch-group')).toHaveCount(0);
    await center.getByRole('button', { name: '文件分类' }).click();
    await expect(center.locator('.task-batch-group')).toHaveCount(0);
    await expect(center.getByRole('button', { name: '重试', exact: true })).toBeDisabled();
    await center.getByRole('button', { name: '全部分类' }).click();
    await center.getByRole('button', { name: '运行中', exact: true }).click();
    await expect(center.getByRole('button', { name: '重试', exact: true })).toHaveCount(0);
    await center.getByRole('button', { name: '失败', exact: true }).click();
    await expect(center.getByRole('button', { name: '重试', exact: true })).toBeVisible();
    await center.getByRole('button', { name: '已结束', exact: true }).click();
    await expect(center.getByRole('button', { name: '重试', exact: true })).toHaveCount(0);
    await center.getByRole('button', { name: '全部', exact: true }).click();
    const firstBatch = center.locator('.task-batch-group[data-task-group-id="analysis:first"]');
    const firstSummary = firstBatch.locator(':scope > summary');
    await expect(firstSummary).toHaveAttribute('data-task-batch', a.id);
    await firstSummary.click({ button: 'right' });
    const batchMenu = page.getByRole('menu', { name: '批次操作' });
    await expect(batchMenu.getByRole('menuitem', { name: /重试|删除本批任务/ })).toHaveCount(0);
    await expect(batchMenu.getByRole('menuitem', { name: '恢复暂停项', exact: true })).toBeVisible();
    await expect(batchMenu.getByRole('menuitem', { name: '删除下面所有批次', exact: true })).toHaveCount(0);
    await batchMenu.getByRole('menuitem', { name: '批量删除', exact: true }).click();
    await expect(batchMenu.getByRole('menuitem', { name: '删除下面所有批次', exact: true })).toBeVisible();
    await batchMenu.getByRole('menuitem', { name: '展开批次', exact: true }).click();
    await expect(firstBatch).toHaveAttribute('open', '');
    const failedRow = firstBatch.locator(`[data-task-id="${b.id}"]`);
    await expect(failedRow.getByRole('button', { name: /删除|重试/ })).toHaveCount(0);
    await failedRow.click({ button: 'right' });
    const imageMenu = page.getByRole('menu', { name: '图片任务操作' });
    await expect(imageMenu.getByRole('menuitem', { name: '重试任务', exact: true })).toBeVisible();
    await expect(imageMenu.getByRole('menuitem', { name: '删除本批下面的项', exact: true })).toHaveCount(0);
    await imageMenu.getByRole('menuitem', { name: '批量删除', exact: true }).click();
    await expect(imageMenu.getByRole('menuitem', { name: '删除本批下面的项', exact: true })).toBeVisible();
    await expect(imageMenu.getByRole('menuitem', { name: '删除所有任务', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await firstSummary.getByRole('button', { name: '重试批次失败项', exact: true }).click();
    await expect.poll(() => page.evaluate((id) => window.desktopApi.getTask(id).then((task) => task?.attempt), b.id)).toBe(1);
    expect(await page.evaluate((id) => window.desktopApi.getTask(id).then((task) => task?.attempt), a.id)).toBe(0);
    await expect(firstBatch).toHaveAttribute('open', '');
    await expect.poll(() => page.evaluate((id) => window.desktopApi.getTask(id).then((task) => task?.status), b.id)).toBe('failed');
    database.prepare("UPDATE tasks SET status = 'processing' WHERE id = ?").run(c.id);
    await expect.poll(() => page.evaluate((id) => window.desktopApi.getTask(id).then((task) => task?.status), c.id)).toBe('processing');
    database.prepare("UPDATE tasks SET status = 'draft' WHERE id = ?").run(d.id);
    await page.evaluate(() => window.dispatchEvent(new Event('photoallisai:tasks-changed')));
    await expect(center.getByRole('button', { name: '运行中', exact: true })).toHaveText('运行中2');
    const orderedBatches = () => center.locator('.task-batch-group').evaluateAll((groups) => groups.map((group) => group.getAttribute('data-task-group-id')));
    await expect.poll(async () => (await orderedBatches()).slice(0, 2)).toEqual(['analysis:first', 'analysis:second']);
    await center.getByRole('button', { name: '运行中', exact: true }).click();
    await expect(center.locator('.task-batch-group')).toHaveCount(2);
    await expect.poll(orderedBatches).toEqual(['analysis:first', 'analysis:second']);
    await center.getByRole('button', { name: '全部', exact: true }).click();
    for (const width of [1440, 900]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setSize(width, 900), width);
      await expect.poll(() => center.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: `test-results/task-actions-${width}.png` });
    }
    await center.locator('.task-batch-group[data-task-group-id="analysis:scroll-history"]').locator(':scope > summary').click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 420));
    const taskScroll = page.locator('.task-center-scroll');
    const taskTabs = center.locator('.task-view-switch');
    await expect.poll(() => taskScroll.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    const tabsTop = await taskTabs.evaluate((element) => element.getBoundingClientRect().top);
    await taskScroll.hover();
    await page.mouse.wheel(0, 500);
    await expect.poll(() => taskScroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect.poll(() => taskTabs.evaluate((element) => element.getBoundingClientRect().top)).toBe(tabsTop);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 900));
    await firstSummary.getByRole('button', { name: '删除批次', exact: true }).click();
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { taskDialog: { messages: string[] } }).taskDialog.messages.length)).toBe(1);
    await expect(firstBatch).toBeVisible();
    expect(await app.evaluate(() => (globalThis as unknown as { taskDialog: { messages: string[] } }).taskDialog.messages[0])).toContain('1 条正在执行');
    await app.evaluate(() => { (globalThis as unknown as { taskDialog: { response: number } }).taskDialog.response = 1; });
    await firstSummary.getByRole('button', { name: '删除批次', exact: true }).click();
    await expect(firstBatch).toHaveCount(0);
    await expect(center.getByRole('button', { name: '全部', exact: true })).toHaveText('全部3');
    await page.getByRole('button', { name: '后台任务', exact: true }).click();
    const drawer = page.locator('.task-drawer');
    const secondBatch = drawer.locator(`.task-batch-group[data-task-ids~="${d.id}"]`);
    await secondBatch.locator(':scope > summary').click({ button: 'right' });
    await expect(page.getByRole('menu', { name: '批次操作' })).toBeVisible();
    await page.getByRole('menuitem', { name: '展开批次', exact: true }).click();
    await expect(secondBatch.locator('.task-activity-row')).toHaveCount(2);
    const orderedIds = await secondBatch.locator('[data-task-id]').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.taskId!));
    await drawer.locator(`[data-task-id="${orderedIds[0]}"]`).click({ button: 'right' });
    await expect(page.getByRole('menu', { name: '图片任务操作' })).toBeVisible();
    await page.getByRole('menuitem', { name: '批量删除', exact: true }).click();
    await page.screenshot({ path: 'test-results/task-delete-menu.png' });
    await page.getByRole('menuitem', { name: '删除本批下面的项', exact: true }).click();
    await expect.poll(() => page.evaluate((id) => window.desktopApi.getTask(id), orderedIds[1]!)).toBeNull();
    expect(await page.evaluate((id) => window.desktopApi.getTask(id).then((task) => task?.id), orderedIds[0]!)).toBe(orderedIds[0]);
    await page.getByRole('button', { name: '关闭任务抽屉', exact: true }).click();
    await center.getByRole('button', { name: '清空', exact: true }).click();
    await expect(center.getByRole('button', { name: '全部', exact: true })).toHaveText('全部2');
    await expect(center.getByRole('button', { name: '清空', exact: true })).toBeDisabled();
    expect(await page.evaluate((id) => window.desktopApi.getTask(id), f.id)).toBeNull();
    expect(await page.evaluate((id) => window.desktopApi.getTask(id).then((task) => task?.id), orderedIds[0]!)).toBe(orderedIds[0]);
    await expect(center.locator('[data-task-group-id="analysis:scroll-history"]')).toBeVisible();
  } finally {
    await app.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('uncertain generation stays out of batch retry and requires confirmation for individual retry', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'photoallisai-uncertain-task-'));
  const library = path.join(directory, 'library');
  await mkdir(library);
  const service = new TaskService(path.join(library, 'catalog.sqlite'));
  const batchId = '4fdbbb8a-8c33-484a-9719-2d36d61c4f66';
  const providerProfileId = 'cf9c8a2a-e903-45c9-b531-129a0d4fbe5d';
  const makeFailed = (assetId: string, errorCode: string, submissionId = batchId) => {
    const task = service.enqueue({ kind: 'generation', assetId, payload: {
      providerProfileId, batchId: submissionId, prompt: 'Generate', resultIndex: 1, submissionId
    } });
    service.claimNext(['generation']);
    service.advance(task.id, 'processing', 0.5);
    service.advance(task.id, 'failed', 0.5, errorCode);
    return task;
  };
  const uncertain = makeFailed('asset-uncertain', 'GENERATION_RESULT_UNCERTAIN');
  const ordinary = makeFailed('asset-ordinary', 'GENERATION_FAILED');
  const onlyUncertainBatch = 'f3265fd6-4c3c-4b1f-8d6b-082a56493f12';
  makeFailed('asset-only-uncertain', 'GENERATION_RESULT_UNCERTAIN', onlyUncertainBatch);
  service.close();
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: directory } });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: '打开工作区', exact: true }).click();
    await page.getByRole('menuitem', { name: '任务中心', exact: true }).click();
    const onlyUncertain = page.locator(`.task-center-page .task-batch-group[data-task-group-id="generation:${onlyUncertainBatch}"]`);
    await expect(onlyUncertain.getByRole('button', { name: '重试批次失败项' })).toBeDisabled();
    const batch = page.locator(`.task-center-page .task-batch-group[data-task-group-id="generation:${batchId}"]`);
    await batch.locator(':scope > summary').click();
    await expect(batch).toContainText('先到模型服务核对结果和费用');
    await batch.locator(':scope > summary').getByRole('button', { name: '重试批次失败项' }).click();
    await expect.poll(() => page.evaluate((id) => window.desktopApi.getTask(id).then((task) => task?.attempt), ordinary.id)).toBe(1);
    expect(await page.evaluate((id) => window.desktopApi.getTask(id).then((task) => task?.attempt), uncertain.id)).toBe(0);

    await batch.locator(`[data-task-id="${uncertain.id}"]`).click({ button: 'right' });
    let message = '';
    page.once('dialog', async (confirmation) => {
      message = confirmation.message();
      await confirmation.dismiss();
    });
    await page.getByRole('menuitem', { name: '重试任务' }).click();
    expect(message).toContain('再次计费');
    expect(await page.evaluate((id) => window.desktopApi.getTask(id).then((task) => task?.attempt), uncertain.id)).toBe(0);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
