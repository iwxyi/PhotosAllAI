import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('queues a masked background edit and saves only the locally protected PNG', async () => {
  test.setTimeout(60_000);
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-masked-background-'));
  const userData = path.join(root, 'user-data');
  const photos = path.join(root, 'photos');
  const source = path.join(photos, 'photo.png');
  const candidate = path.join(root, 'candidate.png');
  const mismatch = path.join(root, 'mismatch.png');
  await Promise.all([mkdir(photos), mkdir(path.join(userData, 'library'), { recursive: true })]);
  const interpreter = process.env.PHOTOALLISAI_RAW_PYTHON ?? path.resolve('.cache/raw-develop',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  execFileSync(interpreter, ['-c', `from PIL import Image
import sys
Image.new('RGB', (96, 64), (78, 121, 166)).save(sys.argv[1])
Image.new('RGB', (48, 32), (209, 59, 25)).save(sys.argv[2])
Image.new('RGB', (48, 48), (209, 59, 25)).save(sys.argv[3])`, source, candidate, mismatch]);

  const [base, edit, wrongSize] = await Promise.all([readFile(source), readFile(candidate), readFile(mismatch)]);
  const submissions: Array<{ prompt: string; image: Array<{ mime_type: string; data: string }> }> = [];
  const server = createServer(async (request, response) => {
    if (request.url !== '/v1/images/edits') { response.writeHead(404).end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    submissions.push({ ...input, image: Array.isArray(input.image) ? input.image : [input.image] });
    const bytes = submissions.length === 2 ? wrongSize : edit;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ data: [{ b64_json: bytes.toString('base64') }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const catalog = new CatalogService(path.join(userData, 'library', 'catalog.sqlite'));
    let assetId: string;
    try {
      await catalog.importFolders([photos]);
      assetId = catalog.listAssetPage({ limit: 10 }).items[0]!.id;
    } finally { catalog.close(); }
    const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    try {
      const page = await app.firstWindow();
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Mock unavailable');
      const provider = await page.evaluate((port) => window.desktopApi.saveProviderProfile({
        name: '背景 Mock', baseUrl: `http://127.0.0.1:${port}/v1`, modelId: 'test-image', purpose: 'generation',
        kind: 'nanobanana-compatible', enabled: true, apiKey: 'test-key'
      }), address.port);
      const card = page.locator('.catalog-card').filter({ hasText: 'photo.png' });
      await card.click();
      await card.press('d');
      const viewer = page.getByRole('region', { name: '看图', exact: true });
      const canvas = viewer.locator('.canvas-wrap');
      await expect(viewer.getByRole('img', { name: '修图预览' })).toBeVisible();
      await canvas.press('r');
      const crop = viewer.getByRole('img', { name: '裁剪画布' });
      await expect(crop).toBeVisible();
      const cropBox = (await crop.boundingBox())!;
      await page.mouse.move(cropBox.x + cropBox.width * .997, cropBox.y + cropBox.height * .997);
      await page.mouse.down();
      await page.mouse.move(cropBox.x + cropBox.width * .625, cropBox.y + cropBox.height * .625, { steps: 5 });
      await page.mouse.up();
      await canvas.press('r');
      await expect(crop).toHaveCount(0);
      await canvas.press('m');
      const overlay = viewer.locator('.develop-mask-overlay.is-drawing');
      await expect(overlay).toBeVisible();
      const { x, y, width, height } = (await overlay.boundingBox())!;
      await page.mouse.move(x + width * .35, y + height * .5);
      await page.mouse.down();
      await page.mouse.move(x + width * .6, y + height * .5);
      await page.mouse.up();
      const editor = page.getByRole('region', { name: '照片修图' });
      await editor.getByText('蒙版 AI 修图', { exact: true }).click();
      await editor.getByRole('textbox', { name: '蒙版修图要求' }).fill('把背景改成红色');
      const generate = editor.getByRole('button', { name: '锁住选区，生成背景' });
      await generate.click();
      const show = editor.getByRole('button', { name: '查看合成结果' });
      await expect(show).toBeVisible({ timeout: 20_000 });
      expect(submissions).toHaveLength(1);
      expect(submissions[0]!.prompt).toContain('把背景改成红色');
      expect(submissions[0]!.image.map((item) => item.mime_type)).toEqual(['image/jpeg', 'image/png']);
      const results = await page.evaluate((id) => window.desktopApi.listGenerationResults(id), assetId);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ width: 60, height: 40 });
      expect(results[0]!.fileName).toMatch(/\.png$/);
      const details = await page.evaluate((id) => window.desktopApi.getGenerationResultDetails(id), results[0]!.id);
      const checks = JSON.parse(execFileSync(interpreter, ['-c', `from PIL import Image
import base64, io, json, sys
result = Image.open(sys.argv[1])
source = Image.open(sys.argv[2])
guide = Image.open(io.BytesIO(base64.b64decode(sys.argv[3]))).convert('L')
assert guide.size == result.size == (60,40)
protected = [(x,y) for y in range(40) for x in range(60) if guide.getpixel((x,y)) == 0]
editable = [(x,y) for y in range(40) for x in range(60) if guide.getpixel((x,y)) == 255]
print(json.dumps([len(protected), len(editable), all(result.getpixel(p) == source.getpixel(p) for p in protected),
                  all(result.getpixel(p) == (209,59,25) for p in editable)]))`,
      details.path, source, submissions[0]!.image[1]!.data], { encoding: 'utf8' }));
      expect(checks[0]).toBeGreaterThan(0);
      expect(checks[1]).toBeGreaterThan(0);
      expect(checks.slice(2)).toEqual([true, true]);
      await generate.click();
      await expect(editor.getByRole('alert')).toContainText('宽高比与底图不符', { timeout: 20_000 });
      expect(await page.evaluate((id) => window.desktopApi.listGenerationResults(id), assetId)).toHaveLength(1);
      await editor.getByRole('combobox', { name: 'AI 编辑范围' }).selectOption('edit');
      await editor.getByRole('textbox', { name: '蒙版修图要求' }).fill('去掉圈中的电线杆');
      await editor.getByRole('button', { name: '生成选区修复' }).click();
      await expect(show).toBeVisible({ timeout: 20_000 });
      const repaired = await page.evaluate((id) => window.desktopApi.listGenerationResults(id), assetId);
      expect(repaired).toHaveLength(2);
      const repairDetails = await page.evaluate((id) => window.desktopApi.getGenerationResultDetails(id), repaired[0]!.id);
      execFileSync(interpreter, ['-c', `from PIL import Image
import sys
with Image.open(sys.argv[1]) as image:
    assert image.getpixel((2, 2)) == (209,59,25)
    assert image.getpixel((55, 2)) == (78,121,166)`, repairDetails.path]);
      await show.click();
      await expect(viewer.getByRole('img', { name: 'AI 生成版本' })).toBeVisible();
      await app.evaluate(({ BrowserWindow }) => {
        const webContents = BrowserWindow.getAllWindows()[0]!.webContents;
        const storage = globalThis as typeof globalThis & { generationDragFiles?: string[] };
        webContents.startDrag = ({ files }) => { storage.generationDragFiles = files ?? []; };
      });
      await viewer.locator('.photo-canvas').dispatchEvent('dragstart', {
        dataTransfer: await page.evaluateHandle(() => new DataTransfer())
      });
      await expect.poll(async () => app.evaluate(() => {
        const storage = globalThis as typeof globalThis & { generationDragFiles?: string[] };
        return storage.generationDragFiles;
      })).toEqual([repairDetails.path]);
      await page.evaluate(({ assetId, providerProfileId }) => window.desktopApi.enqueueTask({
        kind: 'generation', assetId,
        payload: { batchId: crypto.randomUUID(), resultIndex: 1, providerProfileId, prompt: '使用修好的当前素材',
          storageMode: 'managed', templateId: null, templateVersion: null, disabledActionIds: [], userInstruction: '' }
      }), { assetId, providerProfileId: provider.id });
      await expect.poll(() => submissions.length, { timeout: 20_000 }).toBe(4);
      expect(submissions[3]!.image.map((item) => item.mime_type)).toEqual(['image/jpeg']);
      execFileSync(interpreter, ['-c', `from PIL import Image
import base64, io, sys
assert Image.open(io.BytesIO(base64.b64decode(sys.argv[1]))).size == (60, 40)`, submissions[3]!.image[0]!.data]);
      expect(await readFile(source)).toEqual(base);
    } finally { await app.close(); }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
