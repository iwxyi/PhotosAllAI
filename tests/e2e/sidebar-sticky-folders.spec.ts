import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { _electron as electron, expect, test } from '@playwright/test';

import { CatalogService } from '../../apps/desktop/src/main/catalog-service';

test('expanded folders stay on top while collapsed siblings scroll away', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-sticky-folders-'));
  const photos = path.join(root, 'photos');
  const userData = path.join(root, 'user-data');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    await mkdir(path.join(userData, 'library'), { recursive: true });
    for (const group of ['A', 'C']) {
      for (let index = 0; index < (group === 'C' ? 48 : 24); index++) await mkdir(path.join(photos, group, `leaf-${String(index).padStart(2, '0')}`), { recursive: true });
    }
    await mkdir(path.join(photos, 'B', 'hidden'), { recursive: true });
    const databasePath = path.join(userData, 'library', 'catalog.sqlite');
    new CatalogService(databasePath).close();
    const database = new DatabaseSync(databasePath);
    const folderId = 'sticky-test-root';
    database.prepare('INSERT INTO folders (id, path, name, imported_at) VALUES (?, ?, ?, ?)').run(folderId, photos, 'photos', 1);
    const addDirectory = database.prepare('INSERT INTO created_directories (root_id, path) VALUES (?, ?)');
    database.exec('BEGIN IMMEDIATE');
    for (const group of ['A', 'C']) {
      for (let index = 0; index < (group === 'C' ? 48 : 24); index++) addDirectory.run(folderId, path.join(photos, group, `leaf-${String(index).padStart(2, '0')}`));
    }
    addDirectory.run(folderId, path.join(photos, 'B', 'hidden'));
    database.exec('COMMIT');
    database.close();
    app = await electron.launch({ args: [path.resolve('apps/desktop/out/main/index.js')], env: { ...process.env, PHOTOALLISAI_USER_DATA: userData } });
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1000, height: 400 });
    const row = (name: string) => page.locator('.folder-row[data-folder-id]').filter({ has: page.locator(`span:not(.row-count):text-is("${name}")`) });
    await expect(row('photos')).toBeVisible();
    for (const name of ['photos', 'A', 'C']) {
      await expect(row(name)).toBeVisible();
      if (await row(name).getAttribute('aria-expanded') === 'false') {
        await row(name).locator('..').getByRole('button', { name: `展开 ${name}` }).click();
      }
    }
    const sample = async (remaining: number, name = 'B') => page.evaluate(({ remaining, name }) => {
      const scroll = document.querySelector<HTMLElement>('.sidebar-scroll')!;
      const target = [...document.querySelectorAll<HTMLElement>('.folder-row[data-folder-id]')].find((element) => element.querySelector('span:not(.row-count)')?.textContent === name)!;
      const targetTop = scroll.getBoundingClientRect().top + 29 + remaining;
      scroll.scrollTop += target.getBoundingClientRect().top - targetTop;
      return new Promise<{ a: number; c: number; target: number; duplicates: number; topmostA: string | null; topmostC: string | null }>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
        const find = (label: string) => [...document.querySelectorAll<HTMLElement>('.folder-row[data-folder-id]')].find((element) => element.querySelector('span:not(.row-count)')?.textContent === label)!;
        const topmost = (label: string) => {
          const rect = find(label).getBoundingClientRect();
          return document.elementFromPoint(rect.left + 45, rect.top + rect.height / 2)?.closest<HTMLElement>('.folder-row[data-folder-id]')?.querySelector('span:not(.row-count)')?.textContent ?? null;
        };
        const top = scroll.getBoundingClientRect().top + 29;
        resolve({
          a: find('A').getBoundingClientRect().top - top,
          c: find('C').getBoundingClientRect().top - top,
          target: target.getBoundingClientRect().top - top,
          duplicates: document.querySelectorAll('.folder-row[data-folder-id]').length,
          topmostA: topmost('A'),
          topmostC: topmost('C')
        });
      })));
    }, { remaining, name });
    const before = await sample(30);
    const aBranch = row('A').locator('..').locator('..');
    await expect(aBranch).toHaveClass(/is-stuck/);
    await expect.poll(() => row('A').evaluate((element) => getComputedStyle(element.parentElement!, '::after').opacity)).toBe('1');
    expect(await row('B').evaluate((element) => getComputedStyle(element.parentElement!, '::after').content)).toBe('none');
    const middle = await sample(15);
    const end = await sample(1);
    const after = await sample(-1);
    expect(Math.abs(before.a)).toBeLessThan(2);
    expect(before.topmostA).toBe('A');
    expect(middle.a).toBeLessThan(before.a);
    expect(end.a).toBeLessThan(middle.a);
    expect(after.a).toBeLessThan(end.a);
    expect(Math.abs(before.target - 30)).toBeLessThan(2);
    expect(Math.abs(middle.target - 15)).toBeLessThan(2);
    expect(Math.abs(end.target - 1)).toBeLessThan(2);
    expect(Math.abs(after.target + 1)).toBeLessThan(2);
    expect(await row('B').evaluate((element) => getComputedStyle(element.parentElement!).position)).toBe('relative');
    expect(before.duplicates).toBe(after.duplicates);
    for (let index = 0; index < 5; index++) expect((await sample(-1)).a).toBeCloseTo(after.a, 0);
    const incoming = await sample(15, 'C');
    expect(Math.abs(incoming.c - 15)).toBeLessThan(2);
    expect(Math.abs((await sample(1, 'C')).c - 1)).toBeLessThan(2);
    const fixed = await sample(-1, 'C');
    expect(Math.abs(fixed.c)).toBeLessThan(2);
    expect(fixed.topmostC).toBe('C');
    expect(Math.abs((await sample(1, 'C')).c - 1)).toBeLessThan(2);
    await sample(15, 'C');
    const positions = await page.evaluate(() => {
      const scroll = document.querySelector<HTMLElement>('.sidebar-scroll')!;
      const c = [...document.querySelectorAll<HTMLElement>('.folder-row[data-folder-id]')].find((element) => element.querySelector('span:not(.row-count)')?.textContent === 'C')!;
      const positions: number[] = [];
      for (let index = 0; index < 18; index++) {
        scroll.scrollTop += 1;
        positions.push(c.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 29);
      }
      return positions;
    });
    for (let index = 1; index < positions.length; index++) {
      expect(positions[index]!).toBeLessThanOrEqual(positions[index - 1]! + 0.1);
      expect(positions[index - 1]! - positions[index]!).toBeLessThanOrEqual(1.1);
    }
    expect(Math.abs(positions.at(-1)!)).toBeLessThan(2);
    await page.locator('.sidebar-scroll').evaluate((element) => { element.scrollTop = 0; });
    await expect(aBranch).not.toHaveClass(/is-stuck/);
    await expect.poll(() => row('A').evaluate((element) => getComputedStyle(element.parentElement!, '::after').opacity)).toBe('0');
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
