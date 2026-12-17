import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { CatalogImportLocks } from './catalog-import-locks';

it('protects the importing subtree and releases it only when every importer ends', () => {
  const changed = vi.fn();
  const locks = new CatalogImportLocks(changed);
  const parent = resolve('photos');
  const importing = resolve(parent, 'trip');
  const file = resolve(importing, 'camera/IMG_001.NEF');
  const sibling = resolve(parent, 'trip-old/file.jpg');
  const first = locks.beginScan([importing]);
  const second = locks.beginScan([resolve(importing, 'camera')]);
  expect(locks.blocks([file])).toBe(true);
  expect(locks.blocks([sibling])).toBe(false);
  expect(() => locks.beginEdit([parent])).toThrow('正在导入');
  expect(() => locks.beginEdit([sibling])()).not.toThrow();
  first();
  expect(locks.blocks([file])).toBe(true);
  second();
  expect(locks.blocks([file])).toBe(false);
  expect(changed).toHaveBeenCalledTimes(4);
});

it('does not start an importer over an in-flight file edit', () => {
  const locks = new CatalogImportLocks(() => undefined);
  const folder = resolve('photos');
  const finishEdit = locks.beginEdit([resolve(folder, 'IMG_001.NEF')]);
  expect(() => locks.beginScan([folder])).toThrow('编辑尚未完成');
  finishEdit();
  expect(() => locks.beginScan([folder])()).not.toThrow();
});

it('locks a camera capture and parent operations without locking a different photo', () => {
  const locks = new CatalogImportLocks(() => undefined);
  const folder = resolve('photos', 'trip');
  const raw = resolve(folder, 'IMG_001.NEF');
  const jpeg = resolve(folder, 'img_001.jpg');
  const other = resolve(folder, 'IMG_002.NEF');
  const release = locks.beginIncomingWrite(raw)!;
  expect(locks.blocks([raw, jpeg])).toBe(true);
  expect(locks.blocks([jpeg])).toBe(true);
  expect(locks.blocks([folder])).toBe(true);
  expect(locks.blocks([other])).toBe(false);
  release();
  expect(locks.blocks([raw, jpeg, folder])).toBe(false);
});

it('ignores delayed notifications for committed edits but locks a newer external version', () => {
  const locks = new CatalogImportLocks(() => undefined);
  const file = resolve('photos', 'renamed.jpg');
  locks.beginEdit([file])();
  expect(locks.beginIncomingWrite(file, () => true)).toBeUndefined();
  expect(locks.blocks([file])).toBe(false);
  const release = locks.beginIncomingWrite(file, () => false)!;
  expect(locks.blocks([file])).toBe(true);
  release();
});
