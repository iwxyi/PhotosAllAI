import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, link, mkdir, mkdtemp, open, readdir, realpath, rename, rm, stat, writeFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { _electron as electron, expect, test, type Locator, type Page } from '@playwright/test';
import { CatalogService } from '../../apps/desktop/src/main/catalog-service';
import { defaultWorkspaceSession, WorkspaceService } from '../../apps/desktop/src/main/workspace-service';
import { naturalSortKey } from '../../packages/domain/src/natural-sort';

const run = promisify(execFile);
const enabled = process.env.PHOTOALLISAI_WATCH_BENCH === '1';
const compareWatchers = process.env.PHOTOALLISAI_WATCH_COMPARE === '1';
const internalExport = process.env.PHOTOALLISAI_WATCH_INTERNAL_EXPORT === '1';
const coldMixed = process.env.PHOTOALLISAI_SIDEBAR_COLD_MIXED === '1';
const coldSidebar = process.env.PHOTOALLISAI_WATCH_COLD_SIDEBAR === '1';
const sustainedExport = process.env.PHOTOALLISAI_WATCH_EXPORT === '1';
const useFinder = process.env.PHOTOALLISAI_WATCH_FINDER === '1';
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function finder(action: 'copy' | 'rename' | 'move' | 'move contents', source: string, target: string): Promise<void> {
  const commands = {
    copy: 'duplicate src to dst',
    rename: 'set name of src to dst',
    move: 'move src to dst',
    'move contents': 'move every file of folder src to folder dst'
  };
  const lines = [
    'on run argv', 'set src to POSIX file (item 1 of argv) as alias',
    action === 'rename' ? 'set dst to item 2 of argv' : 'set dst to POSIX file (item 2 of argv) as alias',
    'with timeout of 25 seconds', `tell application "Finder" to ${commands[action]}`, 'end timeout', 'end run'
  ];
  await run('osascript', [...lines.flatMap((line) => ['-e', line]), source, target], { timeout: 30_000 });
}

test('measures an unselected large associated directory during browsing', async () => {
  test.skip(!enabled || process.platform !== 'darwin', 'Opt-in macOS watcher benchmark');
  test.setTimeout(compareWatchers || coldSidebar ? 900_000 : 420_000);
  const reuse = compareWatchers && process.env.PHOTOALLISAI_WATCH_FIXTURE;
  const temporary = await realpath(reuse || await mkdtemp(path.join(tmpdir(), 'photoallisai-large-watch-')));
  const keepFixture = compareWatchers && process.env.PHOTOALLISAI_WATCH_KEEP_FIXTURE === '1';
  const roots = ['Archive', 'Browsing', 'Other'].map((name) => path.join(temporary, name));
  const [archive, browsing] = roots as [string, string, string];
  const library = path.join(temporary, 'user-data', 'library');
  const dbPath = path.join(library, 'catalog.sqlite');
  const source = path.resolve('apps/desktop/src/renderer/public/demo/portrait.jpg');
  const stage = path.join(temporary, 'Finder Stage');
  const exportPath = path.join(archive, 'Largest shoot');
  const deleted = path.join(archive, 'Deleted branch');
  const input = path.join(browsing, 'Current shoot');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  let probe: DatabaseSync | undefined;
  let appError = '';
  const leaves: string[] = [];
  try {
    if (reuse) {
      const savedLeaves = JSON.parse(await readFile(path.join(temporary, 'benchmark-leaves.json'), 'utf8')) as string[];
      await benchmarkWatcherLayouts(temporary, dbPath, roots, savedLeaves, [exportPath, input, path.join(roots[2]!, 'First')]);
      return;
    }
    if (keepFixture) console.log(JSON.stringify({ fixture: temporary }));
    await Promise.all([mkdir(library, { recursive: true }), mkdir(stage), ...roots.map((root) => mkdir(root))]);
    new CatalogService(dbPath).close();
    const db = new DatabaseSync(dbPath);
    const rawSample = process.env.PHOTOALLISAI_WATCH_RAW;
    const jpeg = await Promise.all(Array.from({ length: 12 }, async (_, index) => {
      const file = path.join(stage, `jpeg-${index}.jpg`);
      await copyFile(source, file);
      return { file, metadata: await stat(file) };
    }));
    const raw = rawSample ? await Promise.all(Array.from({ length: 8 }, async (_, index) => {
      const file = path.join(stage, `raw-${index}.CR3`);
      await copyFile(rawSample, file);
      return { file, metadata: await stat(file) };
    })) : [];
    const insertRoot = db.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, 1)');
    const insert = db.prepare(`INSERT INTO assets (id, folder_id, path, file_name, name_sort_key, extension, size_bytes, modified_at, imported_at, content_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`);
    const dimensions = db.prepare('INSERT INTO asset_exif (asset_id, source_size, source_modified_at, width, height, dimension_version) VALUES (?, ?, ?, 1200, 800, 1)');
    const quick = process.env.PHOTOALLISAI_WATCH_QUICK === '1';
    const plans = [
      { total: quick ? 16_615 : 250_485, count: quick ? 85 : 1204, first: 9451, firstPath: exportPath, deletionLeaves: 72, deletionSize: 65 },
      { total: quick ? 3100 : 31_059, count: quick ? 8 : 68, first: 2758, firstPath: input, deletionLeaves: 0, deletionSize: 0 },
      { total: quick ? 512 : 5122, count: quick ? 12 : 445, first: 79, firstPath: path.join(roots[2]!, 'First'), deletionLeaves: 0, deletionSize: 0 }
    ];
    let next = 0;
    db.exec('PRAGMA synchronous = OFF; BEGIN');
    try {
      for (const [index, plan] of plans.entries()) {
        const root = roots[index]!;
        const rootId = String(index + 1).padStart(32, '0');
        insertRoot.run(rootId, root, path.basename(root));
        const remaining = plan.total - plan.first - plan.deletionLeaves * plan.deletionSize;
        const regularLeaves = plan.count - 1 - plan.deletionLeaves;
        for (let leaf = 0; leaf < plan.count; leaf++) {
          const directory = leaf === 0 ? plan.firstPath : leaf <= plan.deletionLeaves
            ? path.join(deleted, `Album ${String(leaf).padStart(3, '0')}`)
            : path.join(root, `Year ${Math.floor(leaf / 60)}`, `Group ${String(leaf).padStart(4, '0')}`);
          leaves.push(directory);
          const count = leaf === 0 ? plan.first : leaf <= plan.deletionLeaves ? plan.deletionSize
            : Math.floor(remaining / regularLeaves) + Number(leaf - 1 - plan.deletionLeaves < remaining % regularLeaves);
          await mkdir(directory, { recursive: true });
          for (let offset = 0; offset < count; offset += 96) {
            await Promise.all(Array.from({ length: Math.min(96, count - offset) }, async (_, i) => {
              const ordinal = offset + i;
              const id = (++next).toString(16).padStart(32, '0');
              const useRaw = raw.length > 0 && index !== 1 && ordinal % 7 < 3;
              const sample = useRaw ? raw[ordinal % raw.length]! : jpeg[ordinal % jpeg.length]!;
              const ext = useRaw ? '.cr3' : '.jpg';
              const name = `IMG_${String(ordinal).padStart(6, '0')}${ext}`;
              const target = path.join(directory, name);
              await link(sample.file, target);
              const { size } = sample.metadata;
              const modified = Math.trunc(sample.metadata.mtimeMs);
              insert.run(id, rootId, target, name, naturalSortKey(name), ext, size, modified, id.padStart(64, '0'));
              dimensions.run(id, size, modified);
            }));
          }
        }
      }
      db.exec('COMMIT');
    } finally { db.close(); }
    console.log(JSON.stringify({ seeded: next, directories: plans.reduce((sum, plan) => sum + plan.count, 0), mixedRaw: raw.length > 0 }));

    if (compareWatchers || coldSidebar) {
      if (keepFixture) await writeFile(path.join(temporary, 'benchmark-leaves.json'), JSON.stringify(leaves));
      await benchmarkWatcherLayouts(temporary, dbPath, roots, leaves, [exportPath, input, path.join(roots[2]!, 'First')]);
      return;
    }

    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: path.dirname(library) } });
    app.process().stderr?.on('data', (chunk) => { appError = (appError + String(chunk)).slice(-4000); });
    probe = new DatabaseSync(dbPath, { readOnly: true });
    const page = await app.firstWindow();
    const sidebar = page.getByRole('tree', { name: '关联文件夹' });
    const row = (name: string) => sidebar.getByRole('treeitem', { name: new RegExp(`^${name}(?:\\s|$)`) });
    const value = (name: string) => row(name).locator('.row-count').evaluateAll(([count]) =>
      count ? Number(count.textContent?.replace(/,/gu, '')) : Number.NaN);
    await sidebar.getByRole('button', { name: '展开 Browsing' }).click();
    await row('Current shoot').click();
    await expect(page.locator('.catalog-card').first()).toBeVisible();
    await sidebar.getByRole('button', { name: '展开 Archive' }).click();
    await expect.poll(() => value('Largest shoot')).toBe(9451);
    await expect.poll(() => value('Deleted branch')).toBe(4680);
    const diagnostics = await page.evaluate(() => window.desktopApi.getDiagnosticSnapshot());
    console.log(JSON.stringify({ rootsWatched: diagnostics.catalogWatcher.activeWatchers, initialPhotoCount: diagnostics.catalog.assets, useFinder }));

    const processSample = () => app!.evaluate(() => ({ cpu: process.cpuUsage(), rss: process.memoryUsage().rss, at: Date.now() }));
    let previous = await processSample();
    for (let period = 0; period < 4; period++) {
      await delay(4_000);
      const current = await processSample();
      const mainCpu = (current.cpu.user + current.cpu.system - previous.cpu.user - previous.cpu.system) / ((current.at - previous.at) * 10);
      console.log(JSON.stringify({ quiescentWindow: period + 1, mainCpuPercent: +mainCpu.toFixed(2), rssMiB: Math.round(current.rss / 1048576) }));
      previous = current;
    }

    if (sustainedExport) {
      await sidebar.getByRole('button', { name: '展开 Other' }).click();
      const exportScopes = [
        { name: 'Largest shoot', directory: exportPath },
        { name: 'Current shoot', directory: input },
        { name: 'First', directory: path.join(roots[2]!, 'First') }
      ];
      if (process.env.PHOTOALLISAI_WATCH_SAME_ROOT === '1') {
        await sidebar.getByRole('button', { name: '展开 Deleted branch' }).click();
        exportScopes.push({ name: 'Album 001', directory: path.join(deleted, 'Album 001') });
      }
      await benchmarkContinuousExport(page, probe, exportPath, exportScopes, row, value);
      return;
    }

    const samples: Array<{ operation: string; fromStartMs: number; fromEndMs: number }> = [];
    const sample = async (operation: string, mutate: () => Promise<unknown>, verify: () => Promise<void>) => {
      const started = performance.now();
      await mutate();
      const ended = performance.now();
      await verify();
      const found = performance.now();
      const outcome = { operation, fromStartMs: Math.round(found - started), fromEndMs: Math.round(found - ended) };
      samples.push(outcome);
      console.log(JSON.stringify(outcome));
    };
    const staging = path.join(stage, 'Move here');
    await mkdir(staging);
    const one = path.join(exportPath, 'finder-added.jpg');
    const renamed = path.join(exportPath, 'finder-renamed.jpg');
    const state = (file: string) => probe!.prepare('SELECT offline_at FROM assets WHERE path = ? AND removed_at IS NULL').get(file) as { offline_at: number | null } | undefined;
    const stagedFile = path.join(stage, 'finder-added.jpg');
    await copyFile(source, stagedFile);
    await sample('copy one', () => useFinder ? finder('copy', stagedFile, exportPath) : copyFile(stagedFile, one), async () => {
      await expect.poll(() => value('Largest shoot'), { intervals: [100, 200] }).toBe(9452);
      expect(state(one)?.offline_at).toBeNull();
    });
    await sample('rename one', () => useFinder ? finder('rename', one, path.basename(renamed)) : rename(one, renamed), async () => {
      await expect.poll(() => state(renamed)?.offline_at).toBeNull();
      expect(state(one) === undefined || state(one)?.offline_at !== null).toBe(true);
      expect(await value('Largest shoot')).toBe(9452);
    });
    await sample('move one out', () => useFinder ? finder('move', renamed, staging) : rename(renamed, path.join(staging, path.basename(renamed))), async () => {
      await expect.poll(() => value('Largest shoot'), { intervals: [100, 200] }).toBe(9451);
    });

    const exportStarted = performance.now();
    let exportEnded = 0;
    const exporting = (async () => {
      for (let index = 1; index <= 24; index++) {
        const prefix = `export-${String(index).padStart(2, '0')}`;
        const output = path.join(exportPath, `${prefix}.jpg`);
        if (index % 2 === 0) await copyFile(source, output);
        else {
          const temporaryFile = path.join(exportPath, `${prefix}.tmp`);
          await copyFile(source, temporaryFile);
          await rename(temporaryFile, output);
        }
        if (index < 24) await delay(350);
      }
      exportEnded = performance.now();
    })();
    await expect.poll(() => value('Largest shoot'), { intervals: [150, 250], timeout: 7000 }).toBeGreaterThan(9451);
    const exportVisibleAt = Math.round(performance.now() - exportStarted);
    await exporting;
    await expect.poll(() => value('Largest shoot'), { intervals: [150, 250], timeout: 15000 }).toBe(9475);
    console.log(JSON.stringify({ operation: '24 sustained writes', firstVisibleMs: exportVisibleAt, finalAfterLastWritesMs: Math.round(performance.now() - exportEnded) }));

    const batchSource = path.join(stage, 'Batch source');
    await mkdir(batchSource);
    await Promise.all(Array.from({ length: 256 }, (_, n) => link(jpeg[n % jpeg.length]!.file, path.join(batchSource, `batch-${n}.jpg`))));
    const batchOnline = () => Array.from({ length: 256 }, (_, n) => state(path.join(exportPath, `batch-${n}.jpg`)))
      .filter((file) => file?.offline_at === null).length;
    const batchStarted = performance.now();
    const batchIndexed = (async () => {
      while (batchOnline() < 256 && performance.now() - batchStarted < 60_000) await delay(200);
      return { batchOnline: batchOnline(), indexedMs: Math.round(performance.now() - batchStarted) };
    })();
    await sample('move 256 in', () => useFinder ? finder('move contents', batchSource, exportPath) : Promise.all(Array.from({ length: 256 }, (_, n) => rename(path.join(batchSource, `batch-${n}.jpg`), path.join(exportPath, `batch-${n}.jpg`)))), async () => {
      try {
        await expect.poll(() => value('Largest shoot'), { intervals: [100, 250], timeout: 60_000 }).toBe(9731);
      } catch (error) {
        console.log(JSON.stringify({ sidebar: (await sidebar.innerText().catch(() => '')).slice(0, 1800), batchOnline: batchOnline() }));
        throw error;
      }
      for (let number = 0; number < 256; number++) expect(state(path.join(exportPath, `batch-${number}.jpg`))?.offline_at).toBeNull();
    });
    console.log(JSON.stringify(await batchIndexed));
    await sample('move large tree out of library', () => useFinder ? finder('move', deleted, staging) : rename(deleted, path.join(staging, path.basename(deleted))), async () => {
      await expect(row('Deleted branch')).toHaveClass(/is-missing/, { timeout: 30_000 });
      await expect.poll(() => value('Deleted branch'), { intervals: [200, 500], timeout: 90_000 }).toBe(0);
    });
    await row('Deleted branch').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '重新关联文件夹…' })).toBeVisible();
    await page.keyboard.press('Escape');
    const expected = (await readdir(exportPath)).filter((name) => /\.(jpg|cr3)$/iu.test(name)).sort();
    const actual = (probe.prepare('SELECT file_name FROM assets WHERE path >= ? AND path < ? AND removed_at IS NULL AND offline_at IS NULL')
      .all(exportPath + path.sep, exportPath + String.fromCharCode(path.sep.charCodeAt(0) + 1)) as { file_name: string }[]).map(({ file_name }) => file_name).sort();
    expect(actual).toEqual(expected);
    const offline = probe.prepare('SELECT COUNT(*) AS count FROM assets WHERE path >= ? AND path < ? AND offline_at IS NOT NULL')
      .get(deleted + path.sep, deleted + String.fromCharCode(path.sep.charCodeAt(0) + 1)) as { count: number };
    expect(offline.count).toBe(4680);
    const movedBranch = path.join(staging, path.basename(deleted));
    await sample('restore branch', () => rename(movedBranch, deleted), async () => {
      await expect.poll(() => value('Deleted branch'), { intervals: [200, 500], timeout: 60_000 }).toBe(4680);
      await expect(row('Deleted branch')).not.toHaveClass(/is-missing/);
    });
    const children = await readdir(deleted);
    await sample('delete 72 subdirectories in place', async () => {
      for (const child of children) await rm(path.join(deleted, child), { recursive: true });
      await rm(deleted, { recursive: true });
    }, async () => {
      await expect(row('Deleted branch')).toHaveClass(/is-missing/, { timeout: 30_000 });
      await expect.poll(() => value('Deleted branch'), { intervals: [200, 500], timeout: 60_000 }).toBe(0);
    });
    const offlineAfterRecursiveDelete = probe.prepare('SELECT COUNT(*) AS count FROM assets WHERE path >= ? AND path < ? AND offline_at IS NOT NULL')
      .get(deleted + path.sep, deleted + String.fromCharCode(path.sep.charCodeAt(0) + 1)) as { count: number };
    expect(offlineAfterRecursiveDelete.count).toBe(4680);
    await expect(row('Current shoot')).toHaveAttribute('aria-selected', 'true');
    const final = await page.evaluate(() => window.desktopApi.getDiagnosticSnapshot());
    console.log(JSON.stringify({ finalDisk: expected.length, finalIndexed: actual.length, offline: offline.count, watcher: final.catalogWatcher, samples }));
  } catch (error) {
    console.log(JSON.stringify({ electronExit: app?.process().exitCode, electronSignal: app?.process().signalCode, appError }));
    throw error;
  } finally {
    probe?.close();
    await app?.close();
    if (!keepFixture && !reuse) await rm(temporary, { recursive: true, force: true });
  }
});

async function benchmarkContinuousExport(
  page: Page,
  db: DatabaseSync,
  target: string,
  folders: Array<{ name: string; directory: string }>,
  row: (name: string) => Locator,
  value: (name: string) => Promise<number>
): Promise<void> {
  const sharp = createRequire(path.resolve('apps/desktop/package.json'))('sharp') as typeof import('../../apps/desktop/node_modules/sharp');
  const exportImages = await Promise.all(['mountain', 'forest', 'city', 'street'].map((name) =>
    sharp(path.resolve(`apps/desktop/src/renderer/public/demo/${name}.jpg`))
      .resize({ width: 4500 }).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()));
  const total = 480;
  const stem = '000-export-';
  const startCount = await value(folders[0]!.name);
  const writtenSizes = new Map<string, number>();
  const switchSamples: Array<{ phase: string; name: string; clickMs: number; cardsMs: number; inputToCardMs: number | null; thumbnailMs: number | null; written: number }> = [];
  const assetRange = db.prepare('SELECT min(id) AS first, max(id) AS last FROM assets WHERE path >= ? AND path < ?');
  const initialIds = folders.map(({ directory }) => assetRange.get(directory + path.sep, directory + '0') as { first: string; last: string });
  await page.evaluate(() => {
    document.addEventListener('click', (event) => {
      if (!(event.target instanceof Element) || !event.target.closest('.folder-row[data-folder-id]')) return;
      (window as Window & { exportBenchClickAt?: number }).exportBenchClickAt = performance.timeOrigin + event.timeStamp;
    }, true);
  });
  const openFolder = async (index: number, phase: string) => {
    const { name } = folders[index]!;
    const written = writtenSizes.size;
    const match = { ...initialIds[index]!, showExports: index === 0 };
    const started = performance.now();
    await row(name).click({ timeout: 7000 });
    const clickMs = Math.round(performance.now() - started);
    await page.waitForFunction(({ first, last, showExports }) => [...document.querySelectorAll<HTMLElement>('.catalog-card')].some((card) =>
      !!card.getClientRects().length && ((card.dataset.assetId! >= first && card.dataset.assetId! <= last)
        || (showExports && card.querySelector('strong')?.textContent?.startsWith('000-export-')))), match, { timeout: 7000 });
    const cardObservedAt = performance.now();
    const cardsMs = Math.round(cardObservedAt - started);
    const clickAt = await page.evaluate(() => (window as Window & { exportBenchClickAt?: number }).exportBenchClickAt);
    const inputToCardMs = clickAt && clickAt >= performance.timeOrigin + started
      ? Math.max(0, Math.round(performance.timeOrigin + cardObservedAt - clickAt)) : null;
    const hasThumbnail = await page.waitForFunction(({ first, last, showExports }) => [...document.querySelectorAll<HTMLElement>('.catalog-card')].some((card) =>
      ((card.dataset.assetId! >= first && card.dataset.assetId! <= last)
        || (showExports && card.querySelector('strong')?.textContent?.startsWith('000-export-')))
      && !!card.getClientRects().length && [...card.querySelectorAll('img')].some((img) => img.complete && img.naturalWidth > 0)), match, { timeout: 3000 })
      .then(() => true, () => false);
    const result = { phase, name, clickMs, cardsMs, inputToCardMs, thumbnailMs: hasThumbnail ? Math.round(performance.now() - started) : null, written };
    switchSamples.push(result);
    console.log(JSON.stringify(result));
  };

  const baselineOrder = folders.length === 3 ? [2, 0, 1] : [...folders.keys()];
  for (const index of [...baselineOrder, ...baselineOrder]) await openFolder(index, 'before export');
  await page.evaluate(() => {
    const durations: Array<{ start: number; duration: number }> = [];
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) durations.push({ start: entry.startTime, duration: entry.duration });
      }).observe({ entryTypes: ['longtask'] });
    }
    (window as Window & { exportLongTasks?: typeof durations }).exportLongTasks = durations;
  });
  const started = performance.now();
  let ended = 0;
  const progress: Array<{ atMs: number; disk: number; sidebar: number }> = [];
  const galleryProgress: Array<{ atMs: number; disk: number; cards: number; total: string | null }> = [];
  const sampleProgress = async () => {
    while (!ended) {
      const observation = await row(folders[0]!.name).evaluateAll(([button]) => {
        if (!button) return null;
        const sidebar = Number(button.querySelector('.row-count')?.textContent?.replace(/,/gu, ''));
        const selected = button.getAttribute('aria-selected') === 'true';
        const cards = selected ? document.querySelectorAll('.catalog-card strong[title^="000-export-"]').length : 0;
        const total = selected ? document.querySelector('.catalog-toolbar-count')?.textContent ?? null : null;
        return { sidebar, selected, cards, total };
      });
      if (observation) {
        const { sidebar, selected, cards, total } = observation;
        const atMs = Math.round(performance.now() - started);
        const disk = writtenSizes.size;
        const added = sidebar - startCount;
        if (Number.isFinite(added) && progress.at(-1)?.sidebar !== added) progress.push({ atMs, disk, sidebar: added });
        const lastGallery = galleryProgress.at(-1);
        if (selected && cards > 0 && (lastGallery?.cards !== cards || lastGallery?.total !== total)) {
          galleryProgress.push({ atMs, disk, cards, total });
        }
      }
      await delay(180);
    }
  };
  const exporting = async () => {
    try {
      for (let index = 1; index <= total; index++) {
        const writeStarted = performance.now();
        const name = `${stem}${String(index).padStart(4, '0')}.jpg`;
        const output = path.join(target, name);
        const jpeg = exportImages[index % exportImages.length]!;
        if (index % 2 === 0) {
          const handle = await open(output, 'wx');
          try {
            const split = Math.floor(jpeg.byteLength / 2);
            await handle.writeFile(jpeg.subarray(0, split));
            await delay(15);
            await handle.writeFile(jpeg.subarray(split));
          } finally { await handle.close(); }
        } else {
          const temporary = output.replace(/\.jpg$/u, '.tmp');
          await writeFile(temporary, jpeg, { flag: 'wx' });
          await rename(temporary, output);
        }
        writtenSizes.set(name, jpeg.byteLength);
        const cadence = index <= total / 2 ? 160 : 50;
        if (index < total) await delay(Math.max(0, cadence - (performance.now() - writeStarted)));
      }
    } finally { ended = performance.now(); }
  };
  const browse = async () => {
    for (let step = 0; !ended; step++) {
      await delay(2600);
      if (!ended) await openFolder(step % folders.length, 'during export');
    }
  };
  const outcomes = await Promise.allSettled([exporting(), sampleProgress(), browse()]);
  const lastWrites = ended - started;
  const recovered = expect.poll(() => value(folders[0]!.name), { intervals: [100, 200], timeout: 20_000 }).toBe(startCount + total)
    .then(() => Math.round(performance.now() - ended), (error: unknown) => { console.log(String(error)); return null; });
  const finalLagMs = await recovered;

  const online = db.prepare(`SELECT file_name, size_bytes FROM assets
    WHERE path >= ? AND path < ? AND offline_at IS NULL AND removed_at IS NULL`)
    .all(path.join(target, stem), path.join(target, '000-export.')) as Array<{ file_name: string; size_bytes: number }>;
  const indexed = new Map(online.map(({ file_name, size_bytes }) => [file_name, size_bytes]));
  const disk = (await readdir(target)).filter((file) => file.startsWith(stem) && file.endsWith('.jpg'));
  const missing = disk.filter((file) => !indexed.has(file));
  const extra = [...indexed.keys()].filter((file) => !writtenSizes.has(file));
  const staleSizes = disk.filter((file) => indexed.has(file) && indexed.get(file) !== writtenSizes.get(file));
  const longTasks = await page.evaluate(() => (window as Window & { exportLongTasks?: Array<{ duration: number }> }).exportLongTasks ?? []);
  console.log(JSON.stringify({
    exportFiles: writtenSizes.size, sizeBytesPerSample: exportImages.map((image) => image.byteLength), writeDurationMs: Math.round(lastWrites),
    firstVisibleMs: progress.find(({ sidebar }) => sidebar > 0)?.atMs,
    finalLagMs, progress, galleryProgress, disk: disk.length, indexed: indexed.size, missing, extra, staleSizes,
    longestRendererTaskMs: Math.round(Math.max(0, ...longTasks.map(({ duration }) => duration))),
    longTasks: longTasks.length, switchSamples
  }));
  for (const outcome of outcomes) if (outcome.status === 'rejected') throw outcome.reason;
  expect(switchSamples.filter(({ phase }) => phase === 'during export').length).toBeGreaterThanOrEqual(8);
  expect(progress.filter(({ sidebar }) => sidebar > 0 && sidebar < total).length).toBeGreaterThan(4);
  expect(galleryProgress.filter(({ disk }) => disk < total).length).toBeGreaterThan(1);
  expect(finalLagMs).not.toBeNull();
  expect(disk.sort()).toEqual([...writtenSizes.keys()].sort());
  expect({ missing, extra, staleSizes }).toEqual({ missing: [], extra: [], staleSizes: [] });
}

async function benchmarkWatcherLayouts(
  temporary: string, original: string, roots: string[], leaves: string[], selections: string[]
): Promise<void> {
  const threshold = process.env.PHOTOALLISAI_WATCH_QUICK === '1' ? 60 : 500;
  const coarseSet = new Set(roots);
  const groups = new Map<string, string[]>();
  for (const leaf of leaves) {
    const root = roots.find((candidate) => leaf.startsWith(candidate + path.sep))!;
    const group = path.join(root, path.relative(root, leaf).split(path.sep)[0]!);
    const groupLeaves = groups.get(group) ?? [];
    groupLeaves.push(leaf);
    groups.set(group, groupLeaves);
  }
  let splitCount = groups.size;
  const splitPaths = [...groups].flatMap(([group, groupLeaves]) => {
    if (splitCount >= threshold || groupLeaves.length === 1) return [group];
    splitCount += groupLeaves.length - 1;
    return groupLeaves;
  });
  const split = path.join(temporary, 'catalog-split.sqlite');
  if (!process.env.PHOTOALLISAI_WATCH_FIXTURE) {
    await copyFile(original, split);
    const splitDb = new DatabaseSync(split);
    try {
      const insert = splitDb.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, 1)');
      const move = splitDb.prepare('UPDATE assets SET folder_id = ? WHERE path >= ? AND path < ?');
      const remove = splitDb.prepare('DELETE FROM folders WHERE path = ?');
      splitDb.exec('PRAGMA synchronous = OFF; BEGIN IMMEDIATE');
      for (const [index, root] of splitPaths.entries()) {
        const id = (10_000 + index).toString(16).padStart(32, '0');
        insert.run(id, root, path.basename(root));
        move.run(id, root + path.sep, root + '0');
      }
      for (const root of coarseSet) remove.run(root);
      splitDb.exec('COMMIT');
    } finally { splitDb.close(); }
  }

  if (coldSidebar && process.env.PHOTOALLISAI_SIDEBAR_MATURE) {
    const mature = process.env.PHOTOALLISAI_SIDEBAR_MATURE;
    if (coldMixed) await benchmarkColdMixed(temporary, mature, splitPaths, leaves, selections);
    else await benchmarkColdInteractive(temporary, mature, splitPaths, leaves, selections[0]!);
    return;
  }
  if (coldSidebar) {
    const mature = await benchmarkColdSidebar(temporary, split, splitPaths.length, path.basename(selections[1]!), leaves.length);
    if (coldMixed) await benchmarkColdMixed(temporary, mature, splitPaths, leaves, selections);
    if (process.env.PHOTOALLISAI_SIDEBAR_INTERACTIVE === '1') {
      await benchmarkColdInteractive(temporary, mature, splitPaths, leaves, selections[0]!);
    }
    if (!internalExport) return;
  }

  // Keep both the operation mix and physical paths identical across launches.
  const destinations = [selections[0]!, ...splitPaths.filter((directory) => leaves.includes(directory)
    && !selections.includes(directory)).filter((_directory, index) => index % 23 === 0).slice(0, 11)];
  const sharp = createRequire(path.resolve('apps/desktop/package.json'))('sharp') as typeof import('../../apps/desktop/node_modules/sharp');
  const images = await Promise.all(['mountain', 'forest', 'city', 'street'].map((name) =>
    sharp(path.resolve(`apps/desktop/src/renderer/public/demo/${name}.jpg`))
      .resize({ width: 4500 }).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()));
  const total = 480;
  const outputs = Array.from({ length: total }, (_, index) => {
    const directory = destinations[index % 2 ? 0 : Math.floor(index / 2) % destinations.length]!;
    return { file: path.join(directory, `000-watch-compare-${String(index).padStart(4, '0')}.jpg`), image: images[index % images.length]! };
  });
  const configs = [
    { label: 'roots-off', seed: original, associated: roots.length, enabled: false },
    { label: 'roots-on', seed: original, associated: roots.length, enabled: true },
    { label: 'many-on', seed: split, associated: splitPaths.length, enabled: true },
    { label: 'many-off', seed: split, associated: splitPaths.length, enabled: false }
  ];
  const selectedConfigs = configs.filter((config) =>
    (process.env.PHOTOALLISAI_WATCH_COMPARE_MANY_ONLY !== '1' || config.associated === splitPaths.length)
    && (process.env.PHOTOALLISAI_WATCH_COMPARE_ENABLED_ONLY !== '1' || config.enabled));
  const warmedAt = performance.now();
  const savedSidebar = new CatalogService(split, 'pending');
  try {
    const folders = await savedSidebar.listFoldersInBackground(true);
    expect(folders.filter(({ isRoot }) => isRoot)).toHaveLength(splitPaths.length);
  } finally { savedSidebar.close(); }
  console.log(JSON.stringify({ preparedSplitSidebarMs: Math.round(performance.now() - warmedAt) }));
  console.log(JSON.stringify({ associationLayouts: [roots.length, splitPaths.length], batchDestinations: destinations.length, total }));
  for (const config of selectedConfigs) {
    const userData = await mkdtemp(path.join(temporary, `${config.label}-`));
    const library = path.join(userData, 'library');
    const dbPath = path.join(library, 'catalog.sqlite');
    await mkdir(library, { recursive: true });
    await copyFile(config.seed, dbPath);
    const electronApp = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: {
      ...process.env, PHOTOALLISAI_USER_DATA: userData, PHOTOALLISAI_WATCH_DISABLED: config.enabled ? '0' : '1'
    } });
    const probe = new DatabaseSync(dbPath, { readOnly: true });
    let stderr = '';
    electronApp.process().stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-3500); });
    try {
      const page = await electronApp.firstWindow();
      const sidebar = page.getByRole('tree', { name: '关联文件夹' });
      const card = page.locator('.catalog-card');
      const rows = selections.map((directory) => sidebar.getByRole('treeitem', { name: new RegExp(`^${path.basename(directory)}(?:\\s|$)`) }));
      if (config.associated === 3) {
        for (const root of roots) await sidebar.getByRole('button', { name: `展开 ${path.basename(root)}` }).click({ timeout: 30_000 });
      }
      const ids = selections.map((directory) =>
        probe.prepare('SELECT min(id) AS first, max(id) AS last FROM assets WHERE path >= ? AND path < ?')
          .get(directory + path.sep, directory + '0') as { first: string; last: string });
      await page.evaluate(() => {
        document.addEventListener('click', (event) => {
          if (!(event.target instanceof Element) || !event.target.closest('.folder-row[data-folder-id]')) return;
          (window as Window & { watchCompareClickAt?: number }).watchCompareClickAt = performance.timeOrigin + event.timeStamp;
        }, true);
      });
      const pick = async (index: number) => {
        const started = performance.now();
        await rows[index]!.click({ timeout: 15_000 });
        await page.waitForFunction(({ first, last, includesBatch }) =>
          [...document.querySelectorAll<HTMLElement>('.catalog-card')].some((card) => !!card.getClientRects().length
            && ((card.dataset.assetId! >= first && card.dataset.assetId! <= last)
              || (includesBatch && card.querySelector('strong')?.textContent?.startsWith('000-watch-compare-')))),
        { ...ids[index]!, includesBatch: index === 0 }, { timeout: 10_000 });
        const observed = performance.now();
        const input = await page.evaluate(() => (window as Window & { watchCompareClickAt?: number }).watchCompareClickAt);
        return {
          destination: path.basename(selections[index]!),
          cardsMs: Math.round(observed - started),
          inputToCardMs: input && input >= performance.timeOrigin + started ? Math.round(performance.timeOrigin + observed - input) : null
        };
      };
      await rows[1]!.waitFor({ state: 'attached', timeout: 150_000 });
      await pick(1);
      await expect(card.first()).toBeVisible();
      const processSample = () => electronApp.evaluate(() => ({
        cpu: process.cpuUsage(), rss: process.memoryUsage().rss, at: performance.now(),
        nativeWatchers: process.getActiveResourcesInfo().filter((name) => name === 'FSEventWrap').length
      }));
      const measure = async (count: number, interval: number) => {
        const samples = [];
        let start = await processSample();
        for (let n = 0; n < count; n++) {
          await delay(interval);
          const end = await processSample();
          const cpuPercent = (end.cpu.user + end.cpu.system - start.cpu.user - start.cpu.system) / ((end.at - start.at) * 10);
          samples.push({ cpuPercent: +cpuPercent.toFixed(2), rssMiB: +(end.rss / 1048576).toFixed(1), nativeWatchers: end.nativeWatchers });
          start = end;
        }
        return samples;
      };
      if (internalExport) {
        await benchmarkInternalExport(electronApp, page, probe, dbPath, destinations, outputs, pick, config.label);
        continue;
      }
      await delay(11_000);
      const idle = await measure(5, 2500);
      console.log(JSON.stringify({ mode: config.label, associated: config.associated, idle }));

      const profile = process.env.PHOTOALLISAI_WATCH_PROFILE === '1';
      const renderer = profile ? await page.context().newCDPSession(page).catch(() => null) : null;
      await renderer?.send('Performance.enable');
      const rendererBefore = await renderer?.send('Performance.getMetrics');
      const measureMain = async (stop: boolean) => electronApp.evaluate(async (_electron, stop) => {
        type Profile = { nodes: Array<{ id: number; children?: number[]; callFrame: { functionName: string; url: string } }>; samples?: number[]; timeDeltas?: number[] };
        type Probe = { post: (name: string, next: (error: Error | null, value: { profile: Profile }) => void) => void; disconnect: () => void };
        const state = globalThis as typeof globalThis & { syncProbe?: Probe; readCatalogSyncMeasurements?: (reset: boolean) => unknown };
        if (!stop) {
          const { Session } = process.getBuiltinModule('node:inspector') as { Session: new () => Probe & { connect: () => void } };
          const session = new Session();
          session.connect();
          await new Promise<void>((resolve, reject) => session.post('Profiler.enable', (error) => error ? reject(error) : resolve()));
          await new Promise<void>((resolve, reject) => session.post('Profiler.start', (error) => error ? reject(error) : resolve()));
          state.syncProbe = session;
          state.readCatalogSyncMeasurements?.(true);
          return null;
        }
        const session = state.syncProbe!;
        const result = await new Promise<{ profile: Profile }>((resolve, reject) =>
          session.post('Profiler.stop', (error, value) => error ? reject(error) : resolve(value)));
        session.disconnect();
        state.syncProbe = undefined;
        const { nodes, samples = [], timeDeltas = [] } = result.profile;
        const calls = new Map(nodes.map((node) => [node.id, node]));
        const parents = new Map(nodes.flatMap((node) => (node.children ?? []).map((child) => [child, node.id] as const)));
        const totals: Record<string, number> = {};
        const stacks: Record<string, number> = {};
        for (const [index, id] of samples.entries()) {
          const fn = calls.get(id)?.callFrame.functionName || '(anonymous)';
          const micros = timeDeltas[index] ?? 0;
          totals[fn] = (totals[fn] ?? 0) + micros;
          if (fn === '(idle)' || fn === '(program)') continue;
          let current: number | undefined = id;
          const frames = [];
          while (current !== undefined && frames.length < 12) {
            frames.push(calls.get(current)?.callFrame.functionName || '(anonymous)');
            current = parents.get(current);
          }
          const stack = frames.join(' ← ');
          stacks[stack] = (stacks[stack] ?? 0) + micros;
        }
        const top = (values: Record<string, number>) => Object.entries(values)
          .sort((left, right) => right[1] - left[1]).slice(0, 12).map(([key, us]) => [key, Math.round(us / 1000)]);
        return { phases: state.readCatalogSyncMeasurements?.(false), mainSamplesMs: top(totals), mainStacksMs: top(stacks) };
      }, stop);
      if (profile) await measureMain(false);
      let written = 0;
      const switches: Array<Awaited<ReturnType<typeof pick>> & { written: number }> = [];
      const writeStart = performance.now();
      let writeEnd = 0;
      const writing = (async () => {
        try {
          for (const { file, image } of outputs) {
            const start = performance.now();
            if (written % 2 === 0) await writeFile(file, image, { flag: 'wx' });
            else {
              await writeFile(file + '.tmp', image, { flag: 'wx' });
              await rename(file + '.tmp', file);
            }
            written++;
            if (written < total) await delay(Math.max(0, 60 - (performance.now() - start)));
          }
        } finally { writeEnd = performance.now(); }
      })();
      const during = measure(7, 4000);
      const browse = (async () => {
        for (const index of [2, 0, 1, 2, 0, 1, 2, 0, 1]) {
          await delay(2300);
          if (writeEnd) break;
          const writtenAtSwitch = written;
          switches.push({ ...await pick(index), written: writtenAtSwitch });
        }
      })();
      const outcomes = await Promise.allSettled([writing, during, browse]);
      if (profile) {
        const main = await measureMain(true);
        const rendererAfter = await renderer?.send('Performance.getMetrics');
        const rendererDeltas = Object.fromEntries((rendererAfter?.metrics ?? [])
          .filter(({ name }) => ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'ThreadTime'].includes(name))
          .map(({ name, value }) => [name, Math.round((value - (rendererBefore?.metrics.find((metric) => metric.name === name)?.value ?? 0)) * 1000)]));
        console.log(JSON.stringify({ profile: config.label, main, rendererMs: rendererDeltas }));
        await renderer?.detach();
      }
      const exists = probe.prepare('SELECT size_bytes FROM assets WHERE path = ? AND removed_at IS NULL AND offline_at IS NULL');
      const indexedCount = () => outputs.reduce((count, { file, image }) => {
        const entry = exists.get(file) as { size_bytes: number } | undefined;
        return count + Number(entry?.size_bytes === image.byteLength);
      }, 0);
      if (config.enabled) {
        const until = performance.now() + 25_000;
        while (indexedCount() < total && performance.now() < until) await delay(200);
      }
      const indexed = indexedCount();
      const caughtUpAfterMs = indexed === total ? Math.round(performance.now() - writeEnd) : null;
      const outputOnDisk = await Promise.all(outputs.map(async ({ file, image }) => (await stat(file)).size === image.byteLength));
      const diagnostics = await page.evaluate(() => window.desktopApi.getDiagnosticSnapshot());
      console.log(JSON.stringify({ mode: config.label, associated: config.associated, watcher: diagnostics.catalogWatcher,
        idle, during: outcomes[1]?.status === 'fulfilled' ? outcomes[1].value : [], writeMs: Math.round(writeEnd - writeStart),
        written, indexed, caughtUpAfterMs, switches }));
      for (const outcome of outcomes) if (outcome.status === 'rejected') throw outcome.reason;
      expect(outputOnDisk.every(Boolean)).toBe(true);
      expect.soft(diagnostics.catalogWatcher.activeWatchers).toBe(config.enabled ? config.associated : 0);
      expect.soft(indexed).toBe(config.enabled ? total : 0);
    } catch (error) {
      console.log(JSON.stringify({ mode: config.label, stderr, signal: electronApp.process().signalCode }));
      throw error;
    } finally {
      probe.close();
      await electronApp.close().catch(() => undefined);
      for (const { file } of outputs) {
        await rm(file, { force: true });
        await rm(file + '.tmp', { force: true });
      }
    }
  }
}

async function benchmarkColdSidebar(temporary: string, seed: string, roots: number, target: string, leaves: number): Promise<string> {
  const baseline = process.env.PHOTOALLISAI_SIDEBAR_BASELINE;
  const entry = path.resolve('apps/desktop/out/main/index.js');
  const cases = [
    ...(baseline ? [{ label: 'before', entry: baseline, watcher: false }] : []),
    { label: 'after', entry, watcher: false },
    { label: 'after-with-watcher', entry, watcher: true },
    { label: 'restart-with-snapshot', entry, watcher: true, reopen: true },
    { label: 'restart-rebuild-snapshot', entry, watcher: true, rebuild: true }
  ];
  let reference: unknown;
  const runDirectory = await mkdtemp(path.join(temporary, 'cold-sidebar-'));
  for (const config of cases) {
    const userData = path.join(runDirectory, config.reopen ? 'after-with-watcher' : config.label);
    const library = path.join(userData, 'library');
    const databasePath = path.join(library, 'catalog.sqlite');
    await mkdir(library, { recursive: true });
    if (config.rebuild) {
      const previous = path.join(runDirectory, 'after-with-watcher', 'library');
      await copyFile(path.join(previous, 'catalog.sqlite'), databasePath);
      await copyFile(path.join(previous, 'schema-state.json'), path.join(library, 'schema-state.json'));
    } else if (!config.reopen) await copyFile(seed, databasePath);
    if (!config.reopen) {
      const writer = new DatabaseSync(databasePath);
      try {
        writer.exec('DELETE FROM folder_tree_snapshot; DELETE FROM folder_tree_snapshot_state;');
      } finally { writer.close(); }
    }
    const probe = new DatabaseSync(databasePath, { readOnly: true });
    const snapshots = () => probe.prepare('SELECT count(*) AS value FROM folder_tree_snapshot').get() as { value: number };
    if (config.reopen) expect(snapshots().value).toBeGreaterThan(0);
    else expect(snapshots().value).toBe(0);
    const started = performance.now();
    const app = await electron.launch({ args: [config.entry], env: {
      ...process.env, PHOTOALLISAI_USER_DATA: userData, PHOTOALLISAI_WATCH_DISABLED: config.watcher ? '0' : '1', PHOTOALLISAI_STARTUP_TRACE: '1'
    } });
    try {
      const page = await app.firstWindow();
      const windowReady = performance.now();
      const sidebar = page.getByRole('tree', { name: '关联文件夹' });
      const row = sidebar.getByRole('treeitem', { name: new RegExp(`^${target}(?:\\s|$)`) });
      await expect(row).toBeVisible({ timeout: 120_000 });
      const ready = performance.now();
      await expect(sidebar.locator('[role="treeitem"][aria-level="1"]')).toHaveCount(roots);
      const snapshot = probe.prepare(`SELECT id, parent_id, root_id, name, asset_count, offline_count, is_root
        FROM folder_tree_snapshot WHERE mode = 5 ORDER BY id`);
      await expect.poll(() => snapshot.all().length, { timeout: 30_000 }).toBeGreaterThanOrEqual(leaves);
      const data = snapshot.all();
      expect(data.length).toBeGreaterThanOrEqual(leaves);
      if (reference) expect(data).toEqual(reference);
      else reference = data;
      const stages = await readFile(path.join(userData, 'logs', 'startup-timing.log'), 'utf8');
      console.log(JSON.stringify({ coldSidebar: config.label, roots, rows: data.length,
        fromLaunchMs: Math.round(ready - started), fromWindowMs: Math.round(ready - windowReady),
        migration: stages.split('\n').findLast((line) => line.includes('检查数据库与迁移')) }));
      await row.click();
      await expect(page.locator('.catalog-card').first()).toBeVisible();
    } finally {
      await app.close();
      probe.close();
    }
  }
  return path.join(runDirectory, 'after-with-watcher', 'library');
}

async function benchmarkInternalExport(
  app: Awaited<ReturnType<typeof electron.launch>>,
  page: Page,
  probe: DatabaseSync,
  dbPath: string,
  destinations: string[],
  outputs: { file: string; image: Buffer }[],
  pick: (index: number) => Promise<{ destination: string; cardsMs: number; inputToCardMs: number | null }>,
  mode: string
): Promise<void> {
  const generated = path.join(path.dirname(dbPath), 'generated', 'benchmark');
  await mkdir(generated, { recursive: true });
  const batches = new Map(destinations.map((destination) => [destination, [] as string[]]));
  const writer = new DatabaseSync(dbPath);
  try {
    const seed = writer.prepare(`INSERT INTO generation_results
      (id, asset_id, batch_id, version, file_name, file_path, prompt, provider_profile_id, created_at)
      VALUES (?, ?, 'benchmark', 1, ?, ?, '', 'benchmark', 1)`);
    const staged = [];
    for (const [index, { file, image }] of outputs.entries()) {
      const id = randomUUID();
      const fileName = path.basename(file);
      const source = path.join(generated, fileName);
      if (index < 4) await writeFile(source, image);
      else await link(path.join(generated, path.basename(outputs[index % 4]!.file)), source);
      staged.push({ id, fileName, source });
      batches.get(path.dirname(file))!.push(id);
    }
    writer.exec('BEGIN');
    for (const { id, fileName, source } of staged) seed.run(id, id, fileName, source);
    writer.exec('COMMIT');
  } finally { writer.close(); }

  await app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = async () => {
      const directory = paths.shift();
      return directory ? { canceled: false, filePaths: [directory] } : { canceled: true, filePaths: [] };
    };
  }, destinations);
  const indexed = probe.prepare(`SELECT count(*) AS count, count(DISTINCT path) AS unique_paths
    FROM assets WHERE file_name LIKE '000-watch-compare-%' AND offline_at IS NULL AND removed_at IS NULL`);
  const runs = probe.prepare(`SELECT count(*) AS count, coalesce(sum(json_extract(report_json, '$.succeeded')), 0) AS succeeded,
    coalesce(sum(json_extract(report_json, '$.failed')), 0) AS failed
    FROM export_runs WHERE status IN ('completed', 'partial', 'canceled')`);
  const published = probe.prepare("SELECT count(*) AS count FROM export_run_items WHERE status = 'completed'");
  const switches: Array<Awaited<ReturnType<typeof pick>> & { published: number }> = [];
  const progress: Array<{ atMs: number; published: number; indexed: number }> = [];
  const started = performance.now();
  const writing = page.evaluate(async (groups) => {
    for (const resultIds of groups) {
      const task = await window.desktopApi.exportGenerationResults({ resultIds, presetId: null });
      if (!task) throw new Error('Export was not enqueued');
    }
  }, [...batches.values()]);
  const monitor = (async () => {
    const until = started + 90_000;
    while (performance.now() < until) {
      const written = Number(published.get()!.count);
      const registered = Number(indexed.get()!.count);
      const previous = progress.at(-1);
      if (!previous || previous.published !== written || previous.indexed !== registered) {
        progress.push({ atMs: Math.round(performance.now() - started), published: written, indexed: registered });
      }
      if (Number(runs.get()!.count) === batches.size && written === outputs.length && registered === outputs.length) return;
      await delay(40);
    }
    throw new Error('AI export did not complete');
  })();
  const browse = (async () => {
    let step = 0;
    while (Number(runs.get()!.count) < batches.size) {
      await delay(90);
      const count = Number(published.get()!.count);
      if (count >= outputs.length) return;
      switches.push({ ...await pick([2, 0, 1][step++ % 3]!), published: count });
    }
  })();
  await Promise.all([writing, monitor, browse]);
  const elapsed = Math.round(performance.now() - started);
  expect(runs.get()).toMatchObject({ count: batches.size, succeeded: outputs.length, failed: 0 });
  expect(indexed.get()).toMatchObject({ count: outputs.length, unique_paths: outputs.length });
  expect(progress.some((sample) => sample.indexed > 0 && sample.published < outputs.length)).toBe(true);
  expect(switches.some((sample) => sample.published > 0 && sample.published < outputs.length)).toBe(true);
  const ids = probe.prepare('SELECT id, size_bytes FROM assets WHERE path = ? AND removed_at IS NULL AND offline_at IS NULL');
  const before = outputs.map(({ file, image }) => {
    const entries = ids.all(file);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.size_bytes).toBe(image.byteLength);
    return entries[0]!.id;
  });
  await delay(6_500);
  expect(outputs.map(({ file }) => ids.get(file)?.id)).toEqual(before);
  expect(indexed.get()).toMatchObject({ count: outputs.length, unique_paths: outputs.length });
  console.log(JSON.stringify({ internalExport: mode, elapsed, destinations: destinations.length,
    exported: outputs.length, indexed: indexed.get(), switches, progress }));
}

async function benchmarkColdInteractive(temporary: string, matureLibrary: string, roots: string[], leaves: string[], destination: string): Promise<void> {
  const mature = path.join(matureLibrary, 'catalog.sqlite');
  const prepare = new DatabaseSync(mature, { readOnly: true });
  const readCase = (directory: string) => {
    const row = prepare.prepare(`SELECT id, root_id AS rootId, relative_path AS relativePath, name, asset_count AS count
      FROM folder_tree_snapshot WHERE mode = 5 AND root_path = ? AND relative_path = ?`);
    const root = roots.find((root) => directory === root || directory.startsWith(root + path.sep))!;
    const location = row.get(root, path.relative(root, directory)) as { id: string; rootId: string; relativePath: string; name: string; count: number };
    const ids = prepare.prepare('SELECT id FROM assets WHERE path >= ? AND path < ? AND removed_at IS NULL LIMIT 1').get(directory + path.sep, directory + '0') as { id: string };
    return { ...location, directory, sample: ids.id };
  };
  const rootSet = new Set(roots);
  const restore = readCase(leaves.find((leaf) => !rootSet.has(leaf))!);
  const switchTo = readCase(destination);
  const rootCounts = prepare.prepare(`SELECT folders.id, count(assets.id) AS count FROM folders
    LEFT JOIN assets INDEXED BY assets_count_folder_idx ON assets.folder_id = folders.id AND assets.removed_at IS NULL
    WHERE folders.removed_at IS NULL GROUP BY folders.id ORDER BY folders.id`).all() as Array<{ id: string; count: number }>;
  expect(rootCounts).toHaveLength(505);
  expect(rootCounts.reduce((sum, row) => sum + row.count, 0)).toBe(286_666);
  const snapshotSql = 'SELECT id, parent_id, asset_count, offline_count FROM folder_tree_snapshot WHERE mode = 5 ORDER BY id';
  const expectedNodes = prepare.prepare(snapshotSql).all();
  prepare.close();

  const baseline = process.env.PHOTOALLISAI_SIDEBAR_BASELINE;
  const cases = [
    ...(baseline ? [{ label: 'baseline', entry: baseline }] : []),
    { label: 'foreground-first', entry: path.resolve('apps/desktop/out/main/index.js') }
  ];
  for (const config of cases) {
    const userData = await mkdtemp(path.join(temporary, `click-${config.label}-`));
    const library = path.join(userData, 'library');
    await mkdir(library, { recursive: true });
    const databasePath = path.join(library, 'catalog.sqlite');
    await copyFile(mature, databasePath);
    await copyFile(path.join(matureLibrary, 'schema-state.json'), path.join(library, 'schema-state.json'));
    const db = new DatabaseSync(databasePath);
    db.exec('DELETE FROM folder_tree_snapshot; DELETE FROM folder_tree_snapshot_state;');
    db.close();
    const workspace = new WorkspaceService(databasePath);
    workspace.save({ ...defaultWorkspaceSession, library: { ...defaultWorkspaceSession.library,
      selectedFolderId: restore.id, selectedFolderIds: [restore.id],
      folderLocations: [{ id: restore.id, rootId: restore.rootId, relativePath: restore.relativePath }]
    } });
    workspace.close();
    const probe = new DatabaseSync(databasePath, { readOnly: true });
    const snapshots = () => Number(probe.prepare('SELECT count(*) AS count FROM folder_tree_snapshot WHERE mode = 5').get()!.count);
    expect(snapshots()).toBe(0);
    const launched = performance.now();
    const app = await electron.launch({ args: [config.entry], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData, PHOTOALLISAI_WATCH_DISABLED: '0' } });
    try {
      const page = await app.firstWindow();
      const windowReady = performance.now();
      const sidebar = page.getByRole('tree', { name: '关联文件夹' });
      const row = (id: string) => sidebar.locator(`[data-folder-id="${id}"]`);
      const primary = row(restore.id);
      const secondary = row(switchTo.id);
      await page.waitForFunction(({ restoreId, otherId, rootCount }) => {
        const restored = document.querySelector(`[data-folder-id="${restoreId}"][aria-selected="true"]`);
        const other = document.querySelector(`[data-folder-id="${otherId}"]:enabled`);
        const rootsPresent = document.querySelectorAll('[role="treeitem"][aria-level="1"]').length;
        return rootsPresent === rootCount && Boolean(restored?.getClientRects().length && other?.getClientRects().length);
      }, { restoreId: restore.id, otherId: switchTo.id, rootCount: rootCounts.length });
      const clickable = performance.now();
      const snapshotAtFirstClick = snapshots();
      const initialCount = await primary.locator('.row-count').textContent();
      const selectedCard = (id: string) => page.locator(`.catalog-card[data-asset-id="${id}"]`);
      const rootCountsReady = page.waitForFunction((counts) => counts.every(({ id, count }) =>
        document.querySelector(`[data-folder-id="${id}"] .row-count`)?.textContent === String(count)
      ), rootCounts, { timeout: 60_000 }).then(() => Math.round(performance.now() - windowReady));
      await selectedCard(restore.sample).waitFor({ state: 'visible' });
      const initialPhotoMs = Math.round(performance.now() - windowReady);
      const switchFolder = async (button: Locator, sample: string) => {
        const started = performance.now();
        await button.click();
        await selectedCard(sample).waitFor({ state: 'visible' });
        return Math.round(performance.now() - started);
      };
      const snapshotBeforeSwitch = snapshots();
      const switchAwayMs = await switchFolder(secondary, switchTo.sample);
      const switchBackMs = await switchFolder(primary, restore.sample);
      const countsReadyMs = await rootCountsReady;
      await expect(primary.locator('.row-count')).toHaveText(String(restore.count));
      expect(probe.prepare(snapshotSql).all()).toEqual(expectedNodes);
      if (config.label === 'foreground-first') {
        expect(snapshotAtFirstClick).toBe(0);
        expect(snapshotBeforeSwitch).toBe(0);
        expect(initialCount).toBe('…');
      }
      console.log(JSON.stringify({ coldInteractive: config.label, roots: rootCounts.length, assets: 286_666,
        verifiedRootCounts: rootCounts.length, verifiedSnapshotNodes: expectedNodes.length, snapshotAtFirstClick, snapshotBeforeSwitch,
        launchToClickableMs: Math.round(clickable - launched), windowToClickableMs: Math.round(clickable - windowReady),
        initialPhotoMs, switchAwayMs, switchBackMs, countsReadyMs }));
    } finally {
      await app.close();
      probe.close();
    }
  }
}

async function benchmarkColdMixed(temporary: string, matureLibrary: string, roots: string[], leaves: string[], selections: string[]): Promise<void> {
  const source = path.join(matureLibrary, 'catalog.sqlite');
  const userData = await mkdtemp(path.join(temporary, 'cold-mixed-'));
  const library = path.join(userData, 'library');
  const database = path.join(library, 'catalog.sqlite');
  await mkdir(library, { recursive: true });
  await copyFile(source, database);
  await copyFile(path.join(matureLibrary, 'schema-state.json'), path.join(library, 'schema-state.json'));
  const seed = new DatabaseSync(database);
  const nodesSql = `SELECT id, parent_id, root_path, relative_path, asset_count, offline_count, is_root
    FROM folder_tree_snapshot WHERE mode = 5 ORDER BY id`;
  type Node = { id: string; parent_id: string | null; root_path: string; relative_path: string; asset_count: number; offline_count: number; is_root: number };
  const nodes = seed.prepare(nodesSql).all() as Node[];
  const nodePath = (node: Node) => path.join(node.root_path, node.relative_path);
  const within = (file: string, directory: string) => file === directory || file.startsWith(directory + path.sep);
  const deleted = nodes.find((node) => node.is_root && !selections.some((directory) => within(directory, node.root_path))
    && nodes.filter((child) => child.parent_id === node.id).length >= 40)!;
  const deletedChildren = nodes.filter((node) => node.parent_id === deleted.id);
  expect(deletedChildren.length).toBeGreaterThanOrEqual(40);
  const restored = nodes.find((node) => node.parent_id && node.asset_count > 0 && !within(nodePath(node), deleted.root_path)
    && !selections.some((directory) => within(nodePath(node), directory)))!;
  const atPath = (directory: string) => nodes.find((node) => nodePath(node) === directory)!;
  const [exportRoot, other] = selections.slice(0, 2).map(atPath);
  const browse = [other!, exportRoot!, restored];
  const readSample = seed.prepare('SELECT id FROM assets WHERE path >= ? AND path < ? ORDER BY path LIMIT 1');
  const samples = browse.map((node) => String(readSample.get(nodePath(node) + path.sep, nodePath(node) + '0')?.id));
  const destinations = [selections[0]!, ...roots.filter((directory) => leaves.includes(directory)
    && !selections.includes(directory) && !within(directory, deleted.root_path))
    .filter((_directory, index) => index % 23 === 0).slice(0, 11)];
  expect(destinations).toHaveLength(12);
  const sharp = createRequire(path.resolve('apps/desktop/package.json'))('sharp') as typeof import('../../apps/desktop/node_modules/sharp');
  const images = await Promise.all(['mountain', 'forest', 'city', 'street'].map((name) =>
    sharp(path.resolve(`apps/desktop/src/renderer/public/demo/${name}.jpg`))
      .resize({ width: 4500 }).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()));
  const total = 480;
  const prefix = '000-cold-mixed-';
  const outputs = Array.from({ length: total }, (_, index) => {
    const directory = destinations[index % 2 ? 0 : Math.floor(index / 2) % destinations.length]!;
    return { file: path.join(directory, `${prefix}${String(index).padStart(4, '0')}.jpg`), image: images[index % images.length]! };
  });
  const rootCount = Number(seed.prepare('SELECT count(*) AS count FROM folders WHERE removed_at IS NULL').get()!.count);
  const originalCount = Number(seed.prepare('SELECT count(*) AS count FROM assets WHERE removed_at IS NULL AND offline_at IS NULL').get()!.count);
  expect(rootCount).toBe(505);
  expect(originalCount).toBe(286_666);
  seed.exec('DELETE FROM folder_tree_snapshot; DELETE FROM folder_tree_snapshot_state;');
  seed.close();
  const workspace = new WorkspaceService(database);
  workspace.save({ ...defaultWorkspaceSession, library: { ...defaultWorkspaceSession.library,
    selectedFolderId: restored.id, selectedFolderIds: [restored.id],
    folderLocations: [{ id: restored.id, rootId: atPath(restored.root_path).id, relativePath: restored.relative_path }]
  } });
  workspace.close();

  const probe = new DatabaseSync(database, { readOnly: true });
  const snapshotCount = probe.prepare('SELECT count(*) AS count FROM folder_tree_snapshot_state WHERE mode = 5');
  const noSnapshot = () => Number(snapshotCount.get()!.count) === 0;
  expect(noSnapshot()).toBe(true);
  const app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: {
    ...process.env, PHOTOALLISAI_USER_DATA: userData, PHOTOALLISAI_WATCH_DISABLED: '0'
  } });
  const useTrash = process.env.PHOTOALLISAI_WATCH_FINDER_TRASH === '1';
  const holding = await mkdtemp(path.join(temporary, 'cold-mixed-removed-'));
  const removedName = path.basename(deleted.root_path);
  const physicalFile = probe.prepare('SELECT id, size_bytes, offline_at, removed_at FROM assets WHERE path = ?');
  let trashedPath: string | undefined;
  let writing: Promise<void> | undefined;
  let removing: Promise<unknown> | undefined;
  try {
    const page = await app.firstWindow();
    const windowAt = performance.now();
    const sidebar = page.getByRole('tree', { name: '关联文件夹' });
    const row = (id: string) => sidebar.locator(`[data-folder-id="${id}"]`);
    const counts = (node: Node) => row(node.id).locator('.row-count');
    await expect(counts(deleted)).toHaveText('…');
    expect(noSnapshot()).toBe(true);
    const started = performance.now();
    let written = 0;
    let writeEnd = 0;
    let disappeared = 0;
    let firstWriteCold = false;
    let deletionCold = false;
    let snapshotReady = 0;
    let grayAt = 0;
    const trashMode = useTrash ? 'Finder Move to Trash' : 'Finder move out of linked folders';
    console.log(JSON.stringify({ mixedStarting: true, trashMode, rootCount, originalCount, deletedPath: deleted.root_path,
      deletedFolders: deletedChildren.length, deletedPhotos: deleted.asset_count, destinations: destinations.length }));
    writing = (async () => {
      try {
        for (const { file, image } of outputs) {
          const before = performance.now();
          if (written % 2 === 0) await writeFile(file, image, { flag: 'wx' });
          else {
            await writeFile(file + '.tmp', image, { flag: 'wx' });
            await rename(file + '.tmp', file);
          }
          if (written === 0) firstWriteCold = noSnapshot();
          written++;
          if (written < total) await delay(Math.max(0, 60 - (performance.now() - before)));
        }
      } finally { writeEnd = performance.now(); }
    })();
    removing = (async () => {
      if (useTrash) {
        const script = ['on run argv', 'set src to POSIX file (item 1 of argv) as alias',
          'with timeout of 10 seconds', 'tell application "Finder" to set trashedItem to delete src',
          'return POSIX path of (trashedItem as alias)', 'end timeout', 'end run'];
        const result = await run('osascript', [...script.flatMap((line) => ['-e', line]), deleted.root_path], { timeout: 15_000 });
        trashedPath = result.stdout.trim();
        console.log(JSON.stringify({ trashedPath }));
      } else await finder('move', deleted.root_path, holding);
    })();
    const observeRemoval = (async () => {
      await expect.poll(async () => stat(deleted.root_path).then(() => true).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      }), { intervals: [20, 25, 50], timeout: 15_000 }).toBe(false);
      disappeared = performance.now();
      deletionCold = noSnapshot();
    })();
    const gray = expect(row(deleted.id)).toHaveClass(/is-missing/, { timeout: 95_000 }).then(() => { grayAt = performance.now(); });
    void gray.catch(() => undefined);
    type Timing = { folder: string; atMs: number; scrollMs: number; inputDelayMs: number | null; inputToCardMs: number | null; elapsedMs: number; written: number; cold: boolean };
    const switches: Timing[] = [];
    const progress: { atMs: number; written: number; sidebar: number }[] = [];
    await page.evaluate(() => {
      type Probe = { input?: { id: string; time: number; handlerAt: number }; rendererStalls: { at: number; elapsed: number }[] };
      const clock = { rendererStalls: [] } as Probe;
      (window as Window & { mixedTiming?: Probe }).mixedTiming = clock;
      document.addEventListener('click', (event) => {
        const id = event.target instanceof Element && event.target.closest<HTMLElement>('.folder-row[data-folder-id]')?.dataset.folderId;
        if (id) clock.input = { id, time: performance.timeOrigin + event.timeStamp, handlerAt: performance.timeOrigin + performance.now() };
      }, true);
      const watch = new PerformanceObserver((entries) => {
        for (const entry of entries.getEntries()) clock.rendererStalls.push({ at: performance.timeOrigin + entry.startTime, elapsed: entry.duration });
      });
      if (PerformanceObserver.supportedEntryTypes.includes('longtask')) watch.observe({ type: 'longtask' });
    });
    const splitActions = process.env.PHOTOALLISAI_WATCH_SPLIT_CLICK !== '0';
    const pick = async (index: number) => {
      const node = browse[index]!;
      const sample = samples[index]!;
      const before = performance.now();
      const cold = noSnapshot();
      const diskCount = written;
      const target = row(node.id);
      if (splitActions) await target.scrollIntoViewIfNeeded();
      const scrolled = performance.now();
      await target.click();
      await page.waitForFunction(({ sample, prefix }) => [...document.querySelectorAll<HTMLElement>('.catalog-card')].some((card) =>
        card.getClientRects().length && (card.dataset.assetId === sample || prefix && card.querySelector('strong')?.textContent?.startsWith(prefix))),
      { sample, prefix: index === 1 ? prefix : '' }, { timeout: 15_000 });
      const after = performance.now();
      const input = await page.evaluate(() => (window as Window & { mixedTiming?: { input?: { id: string; time: number; handlerAt: number } } }).mixedTiming?.input);
      const delivered = input?.id === node.id && input.time >= performance.timeOrigin + before;
      switches.push({ folder: path.basename(nodePath(node)), written: diskCount, cold,
        atMs: Math.round(before - started), elapsedMs: Math.round(after - before), scrollMs: Math.round(scrolled - before),
        inputDelayMs: delivered ? Math.round(input.handlerAt - performance.timeOrigin - scrolled) : null,
        inputToCardMs: delivered ? Math.round(performance.timeOrigin + after - input.handlerAt) : null });
    };
    const browsing = (async () => {
      for (let step = 0; !writeEnd; step++) {
        if (step) await delay(1100);
        if (!writeEnd) await pick(step % browse.length);
      }
    })();
    const monitoring = (async () => {
      while (!writeEnd) {
        if (!snapshotReady && !noSnapshot()) snapshotReady = performance.now();
        const text = await counts(exportRoot!).textContent() ?? '';
        const indexed = Number(text);
        if (/^\d+$/u.test(text) && progress.at(-1)?.sidebar !== indexed) {
          progress.push({ atMs: Math.round(performance.now() - started), written, sidebar: indexed });
        }
        await delay(300);
      }
    })();
    const foreground = await Promise.allSettled([writing, removing, observeRemoval, browsing, monitoring]);
    for (const outcome of foreground) if (outcome.status === 'rejected') throw outcome.reason;
    expect(firstWriteCold).toBe(true);
    expect(deletionCold).toBe(true);
    expect(switches.some(({ cold }) => cold)).toBe(true);
    await gray;
    await expect(counts(deleted)).toHaveText('0', { timeout: 90_000 });
    await row(deleted.id).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '重新关联文件夹…' })).toBeVisible();
    await page.keyboard.press('Escape');
    const matches = () => outputs.filter(({ file, image }) => {
      const row = physicalFile.get(file);
      return row?.offline_at === null && row.removed_at === null && row.size_bytes === image.byteLength;
    }).length;
    await expect.poll(matches, { timeout: 90_000 }).toBe(total);
    const caughtUpAt = performance.now();
    const after = nodes.map((node) => {
      const location = nodePath(node);
      const added = outputs.filter(({ file }) => within(file, location)).length;
      return { ...node, asset_count: node.asset_count + added,
        offline_count: within(location, deleted.root_path) ? node.asset_count : node.offline_count };
    });
    const viewCounts = after.filter(({ is_root }) => is_root).map(({ id, asset_count, offline_count }) => ({ id, count: asset_count - offline_count }));
    await expect.poll(() => probe.prepare(nodesSql).all(), { timeout: 90_000 }).toEqual(after);
    await page.waitForFunction((expected) => expected.every(({ id, count }) =>
      document.querySelector(`[data-folder-id="${id}"] .row-count`)?.textContent === String(count)), viewCounts, { timeout: 90_000 });
    await sidebar.getByRole('button', { name: `展开 ${removedName}`, exact: true }).click();
    await page.waitForFunction((children) => children.every((id) => {
      const entry = document.querySelector(`[data-folder-id="${id}"].is-missing`);
      return entry?.querySelector('.row-count')?.textContent === '0';
    }), deletedChildren.map(({ id }) => id), { timeout: 30_000 });
    const online = probe.prepare('SELECT count(*) AS count FROM assets WHERE removed_at IS NULL AND offline_at IS NULL');
    const exportRows = probe.prepare("SELECT count(*) AS count, count(DISTINCT path) AS distinct_paths FROM assets WHERE file_name LIKE '000-cold-mixed-%'");
    expect(online.get()!.count).toBe(originalCount - deleted.asset_count + total);
    expect(exportRows.get()).toMatchObject({ count: total, distinct_paths: total });
    expect((await Promise.all(outputs.map(({ file, image }) => stat(file).then(({ size }) => size === image.byteLength)))).every(Boolean)).toBe(true);
    expect(progress.filter(({ written }) => written < total).length).toBeGreaterThan(2);
    const rendererStalls = await page.evaluate(() => (window as Window & { mixedTiming?: { rendererStalls: { at: number; elapsed: number }[] } }).mixedTiming?.rendererStalls ?? []);
    const measurements = await app.evaluate(() => (globalThis as { readCatalogSyncMeasurements?: () => unknown }).readCatalogSyncMeasurements?.());
    console.log(JSON.stringify({ mixedTiming: true, splitActions, measurements, rendererStalls: rendererStalls.map(({ at, elapsed }) => ({
      atMs: Math.round(at - performance.timeOrigin - started), elapsedMs: Math.round(elapsed)
    })) }));
    console.log(JSON.stringify({ coldMixed: true, trashMode, roots: rootCount, originalCount, destinations: destinations.length,
      deletedFolders: deletedChildren.length, deletedPhotos: deleted.asset_count, online: online.get()!.count,
      verifiedNodes: after.length, verifiedRootCounts: viewCounts.length, exported: total, indexed: matches(), firstWriteCold,
      deletionCold, windowToWorkMs: Math.round(started - windowAt), firstSnapshotMs: Math.round(snapshotReady - started),
      disappearanceMs: Math.round(disappeared - started), disappearanceToGrayMs: Math.round(grayAt - disappeared),
      exportMs: Math.round(writeEnd - started), exportToIndexMs: Math.round(caughtUpAt - writeEnd), switches, progress }));
  } finally {
    await app.close();
    await Promise.allSettled([writing, removing]);
    probe.close();
    for (const { file } of outputs) {
      await rm(file, { force: true });
      await rm(file + '.tmp', { force: true });
    }
    const moved = trashedPath || path.join(holding, removedName);
    if (await stat(moved).then(() => true).catch(() => false)) {
      if (trashedPath) await finder('move', trashedPath, path.dirname(deleted.root_path)).catch((error: unknown) => {
        console.log(JSON.stringify({ temporaryTrashEntry: trashedPath, cleanupError: String(error) }));
      });
      else await rename(moved, deleted.root_path);
    }
  }
}
