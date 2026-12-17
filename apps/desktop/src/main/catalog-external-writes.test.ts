import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

import { CatalogExternalWrites } from './catalog-external-writes';
import { CatalogImportLocks } from './catalog-import-locks';

it('holds the RAW across a late JPEG, continued writes and final catalog reconciliation', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-external-write-'));
  const raw = path.join(root, 'capture.CR3');
  const jpeg = path.join(root, 'capture.jpg');
  const locks = new CatalogImportLocks(() => undefined);
  let finish!: () => void;
  const reconciled = new Promise<void>((resolve) => { finish = resolve; });
  const reconcile = vi.fn(() => reconciled);
  const incoming = new CatalogExternalWrites((file) => locks.beginIncomingWrite(file), reconcile, { quietMs: 100, sampleMs: 50, rawGraceMs: 900 });
  vi.useFakeTimers();
  try {
    await writeFile(raw, 'raw');
    incoming.observe(root, 'capture.CR3');
    expect(locks.blocks([raw])).toBe(true);
    await vi.advanceTimersByTimeAsync(400);
    expect(reconcile).not.toHaveBeenCalled();
    expect(locks.blocks([raw])).toBe(true);
    await writeFile(jpeg, 'first chunk');
    incoming.observe(root, 'capture.jpg');
    await vi.advanceTimersByTimeAsync(95);
    expect(locks.blocks([raw])).toBe(true);
    await appendFile(jpeg, 'second chunk');
    incoming.observe(root, 'capture.jpg');
    await vi.waitFor(() => expect(reconcile).toHaveBeenCalledWith(root, ['capture.CR3', 'capture.jpg']), { timeout: 1000 });
    expect(locks.blocks([raw, jpeg])).toBe(true);
    finish();
    await vi.waitFor(() => expect(locks.blocks([raw, jpeg])).toBe(false), { timeout: 200 });
  } finally {
    incoming.stop();
    vi.useRealTimers();
    await rm(root, { recursive: true, force: true });
  }
});

it('releases a standalone RAW after the finite companion grace period', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-external-single-'));
  const file = path.join(root, 'alone.NEF');
  const locks = new CatalogImportLocks(() => undefined);
  const incoming = new CatalogExternalWrites((file) => locks.beginIncomingWrite(file), async () => undefined, { quietMs: 100, sampleMs: 50, rawGraceMs: 600 });
  vi.useFakeTimers();
  try {
    await writeFile(file, 'raw');
    incoming.observe(root, 'alone.NEF');
    await vi.advanceTimersByTimeAsync(300);
    expect(locks.blocks([file])).toBe(true);
    await vi.waitFor(() => expect(locks.blocks([file])).toBe(false));
  } finally {
    incoming.stop();
    vi.useRealTimers();
    await rm(root, { recursive: true, force: true });
  }
});

it('uses the normal stability check when a RAW already has an indexed preview', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'photoallisai-external-existing-pair-'));
  const raw = path.join(root, 'existing.ARW');
  const jpeg = path.join(root, 'existing.JPG');
  const locks = new CatalogImportLocks(() => undefined);
  const incoming = new CatalogExternalWrites((file) => locks.beginIncomingWrite(file), async () => undefined, {
    quietMs: 100, sampleMs: 50, rawGraceMs: 1_000, findIndexedPreviews: () => [jpeg]
  });
  vi.useFakeTimers();
  try {
    await writeFile(raw, 'raw');
    await writeFile(jpeg, 'preview');
    incoming.observe(root, 'existing.ARW');
    await vi.waitFor(() => expect(locks.blocks([raw])).toBe(false), { timeout: 600 });
  } finally {
    incoming.stop();
    vi.useRealTimers();
    await rm(root, { recursive: true, force: true });
  }
});
