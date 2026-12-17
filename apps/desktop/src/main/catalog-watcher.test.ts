import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { CatalogWatcher } from './catalog-watcher';

class FakeWatcher extends EventEmitter {
  close = vi.fn();
}
const synchronizeImportedFile = vi.fn().mockResolvedValue(undefined);
const synchronizeImportedDirectory = vi.fn().mockResolvedValue(true);

afterEach(() => {
  vi.useRealTimers();
});

describe('catalog watcher', () => {
  it('coalesces watcher events for an indexed export and preserves later edits and deletes', async () => {
    vi.useFakeTimers();
    const root = mkdtempSync(path.join(tmpdir(), 'photoallisai-watch-export-'));
    const name = 'output.jpg';
    const file = path.join(root, name);
    let emit: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const changes = vi.fn().mockResolvedValue(true);
    const renames = vi.fn().mockResolvedValue(true);
    const watcher = new CatalogWatcher({
      synchronizeImportedRoot: vi.fn(), synchronizeImportedFile, synchronizeImportedDirectory,
      synchronizeImportedFiles: changes, synchronizeImportedRenameBatch: renames
    }, { debounceMs: 10, watchFactory: (_root, onChange) => { emit = onChange; return new FakeWatcher(); } });
    try {
      watcher.watchFolders([root]);
      writeFileSync(file, 'exported');
      emit('rename', name);
      watcher.noteIndexedExport(file, statSync(file));
      emit('change', name);
      await vi.advanceTimersByTimeAsync(20);
      expect(changes).not.toHaveBeenCalled();
      expect(renames).not.toHaveBeenCalled();

      writeFileSync(file, 'changed externally');
      emit('change', name);
      await vi.advanceTimersByTimeAsync(20);
      expect(changes).toHaveBeenCalledExactlyOnceWith(root, [name]);

      watcher.noteIndexedExport(file, statSync(file));
      rmSync(file);
      emit('rename', name);
      await vi.advanceTimersByTimeAsync(20);
      expect(renames).toHaveBeenCalledExactlyOnceWith(root, [name]);
    } finally {
      watcher.stop();
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('checks the restored active folder after the initial display delay', async () => {
    vi.useFakeTimers();
    const synchronizeFolder = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeFolder, synchronizeImportedRoot: vi.fn(), synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: () => new FakeWatcher() }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([{ id: 'child', path: '/photos/child', rootPath: '/photos' }]);
    watcher.verifyActiveFolders(1_500);
    await vi.advanceTimersByTimeAsync(1_499);
    expect(synchronizeFolder).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(11);
    expect(synchronizeFolder).toHaveBeenCalledExactlyOnceWith('child');
    watcher.verifyActiveFolders(1_500);
    await vi.advanceTimersByTimeAsync(1_510);
    expect(synchronizeFolder).toHaveBeenCalledTimes(1);
    watcher.stop();
  });

  it('defers an active-folder scan while browsing is busy', async () => {
    vi.useFakeTimers();
    let idle = false;
    const synchronizeFolder = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeFolder, synchronizeImportedRoot: vi.fn(), synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, canRunBackgroundScan: () => idle, watchFactory: () => new FakeWatcher() }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([{ id: 'child', path: '/photos/child', rootPath: '/photos' }]);
    watcher.verifyActiveFolders(10);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(synchronizeFolder).not.toHaveBeenCalled();
    idle = true;
    await vi.advanceTimersByTimeAsync(5_010);
    expect(synchronizeFolder).toHaveBeenCalledExactlyOnceWith('child');
    watcher.stop();
  });

  it('prioritizes the active child but also recovers the full root after watcher errors', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const handle = new FakeWatcher();
    const synchronizeFolder = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const synchronizeImportedRoot = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeFolder, synchronizeImportedRoot, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, retryMs: 20, watchFactory: (_folder, onChange) => { notify = onChange; return handle; } }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([{ id: 'child', path: '/photos/child', rootPath: '/photos' }]);
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeFolder).not.toHaveBeenCalled();
    notify('rename', 'unrelated/new.jpg');
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeFolder).not.toHaveBeenCalled();
    handle.emit('error', new Error('offline'));
    await vi.advanceTimersByTimeAsync(30);
    expect(synchronizeFolder).toHaveBeenCalledExactlyOnceWith('child');
    expect(synchronizeImportedRoot).toHaveBeenCalledExactlyOnceWith('/photos');
    watcher.stop();
  });

  it('defers precise updates for a folder switch and still drains them during repeated switches', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const write = vi.fn().mockResolvedValue(undefined);
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: vi.fn(), synchronizeImportedFile: write, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    notify('change', 'export/new.jpg');
    watcher.prioritizeBrowsing(650);
    await vi.advanceTimersByTimeAsync(200);
    expect(write).not.toHaveBeenCalled();
    for (let index = 0; index < 5; index++) {
      watcher.prioritizeBrowsing(650);
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(write).toHaveBeenCalledExactlyOnceWith('/photos', 'export/new.jpg');
    watcher.stop();
  });

  it('processes precise changes ahead of a running background scan and retries that scan', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const synchronizeImportedRootInBackground = vi.fn()
      .mockImplementationOnce(async (_root: string, { signal }: { signal: AbortSignal }) => {
        await new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      })
      .mockResolvedValue(false);
    const synchronizeImportedRenameBatch = vi.fn().mockResolvedValue(true);
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: vi.fn(), synchronizeImportedRootInBackground, synchronizeImportedFile,
        synchronizeImportedDirectory, synchronizeImportedRenameBatch },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([]);
    watcher.verifyNextRoot();
    await vi.advanceTimersByTimeAsync(2010);
    expect(synchronizeImportedRootInBackground).toHaveBeenCalledTimes(1);
    notify('rename', 'album');
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeImportedRenameBatch).toHaveBeenCalledExactlyOnceWith('/photos', ['album']);
    await vi.advanceTimersByTimeAsync(1500);
    expect(synchronizeImportedRootInBackground).toHaveBeenCalledTimes(2);
    expect(synchronizeImportedRootInBackground.mock.calls[1]?.[1].reconcileSince).toBe(
      synchronizeImportedRootInBackground.mock.calls[0]?.[1].reconcileSince
    );
    watcher.stop();
  });

  it('does not scan on selection, repeated selection, or refresh', async () => {
    vi.useFakeTimers();
    const synchronizeFolder = vi.fn();
    const watcher = new CatalogWatcher(
      { synchronizeFolder, synchronizeImportedRoot: vi.fn(), synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: () => new FakeWatcher() }
    );
    watcher.watchFolders(['/photos']);
    const selected = [{ id: 'child', path: '/photos/child', rootPath: '/photos' }];
    watcher.setActiveFolders(selected);
    watcher.setActiveFolders([]);
    watcher.setActiveFolders(selected);
    watcher.refresh();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(synchronizeFolder).not.toHaveBeenCalled();
    watcher.stop();
  });

  it('indexes a changed file outside the selected folder immediately', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const changedFile = vi.fn().mockResolvedValue(undefined);
    const synchronizeFolder = vi.fn();
    const watcher = new CatalogWatcher(
      { synchronizeFolder, synchronizeImportedRoot: vi.fn(), synchronizeImportedFile: changedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([{ id: 'other', path: '/photos/other', rootPath: '/photos' }]);
    notify('change', 'child/new.jpg');
    await vi.advanceTimersByTimeAsync(10);
    expect(changedFile).toHaveBeenCalledExactlyOnceWith('/photos', 'child/new.jpg');
    expect(synchronizeFolder).not.toHaveBeenCalled();
    watcher.stop();
  });

  it('imports changed XMP sidecars without starting a folder scan or media index refresh', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const onChanged = vi.fn();
    const onXmpChanged = vi.fn().mockResolvedValue(true);
    const synchronizeImportedRoot = vi.fn();
    const changedFile = vi.fn();
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot, synchronizeImportedFile: changedFile, synchronizeImportedDirectory },
      { debounceMs: 10, onChanged, onXmpChanged, watchFactory: (_folder, callback) => { notify = callback; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    notify('change', 'capture.xmp');
    await vi.advanceTimersByTimeAsync(10);
    expect(onXmpChanged).toHaveBeenCalledExactlyOnceWith('/photos/capture.xmp');
    expect(changedFile).not.toHaveBeenCalled();
    expect(synchronizeImportedRoot).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledTimes(1);
    watcher.stop();
  });

  it('keeps a pending file event when the selected folder changes', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const changedFile = vi.fn().mockResolvedValue(undefined);
    const watcher = new CatalogWatcher(
      { synchronizeFolder: vi.fn(), synchronizeImportedRoot: vi.fn(), synchronizeImportedFile: changedFile,
        synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([{ id: 'first', path: '/photos/first', rootPath: '/photos' }]);
    notify('change', 'first/new.jpg');
    watcher.setActiveFolders([{ id: 'second', path: '/photos/second', rootPath: '/photos' }]);
    await vi.advanceTimersByTimeAsync(10);
    expect(changedFile).toHaveBeenCalledExactlyOnceWith('/photos', 'first/new.jpg');
    watcher.stop();
  });

  it('rechecks the root when a selected child directory was moved', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const synchronizeFolder = vi.fn();
    const synchronizeImportedRoot = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeFolder, synchronizeImportedRoot, synchronizeImportedFile,
        synchronizeImportedDirectory: vi.fn().mockResolvedValue(false) },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([{ id: 'child', path: '/photos/child', rootPath: '/photos' }]);
    notify('rename', 'child');
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeImportedRoot).toHaveBeenCalledExactlyOnceWith('/photos');
    expect(synchronizeFolder).not.toHaveBeenCalled();
    watcher.stop();
  });

  it('runs event-triggered selected folder scans serially', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    let finishFirst: () => void = () => undefined;
    const firstPass = new Promise<void>((resolve) => { finishFirst = resolve; });
    const synchronizeFolder = vi.fn().mockImplementationOnce(() => firstPass)
      .mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeFolder, synchronizeImportedRoot: vi.fn(), synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([
      { id: 'first', path: '/photos/first', rootPath: '/photos' },
      { id: 'second', path: '/photos/second', rootPath: '/photos' }
    ]);
    notify();
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeFolder.mock.calls.map(([id]) => id)).toEqual(['first']);
    finishFirst();
    await vi.runAllTimersAsync();
    expect(synchronizeFolder.mock.calls.map(([id]) => id)).toEqual(['first', 'second']);
    watcher.stop();
  });

  it('coalesces repeated ambiguous watcher events into one delayed scan', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const synchronizeFolder = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeFolder, synchronizeImportedRoot: vi.fn(), synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([{ id: 'child', path: '/photos/child', rootPath: '/photos' }]);
    notify();
    notify();
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeFolder).toHaveBeenCalledTimes(1);
    notify();
    await vi.advanceTimersByTimeAsync(29_989);
    expect(synchronizeFolder).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20);
    expect(synchronizeFolder).toHaveBeenCalledTimes(2);
    watcher.stop();
  });
  it('recovers nameless events outside the selected root without losing them on selection change', async () => {
    vi.useFakeTimers();
    const notify = new Map<string, (eventType?: string, file?: string) => void>();
    const reconcile = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: reconcile, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (root, onChange) => { notify.set(root, onChange); return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/one', '/two']);
    watcher.setActiveFolders([{ id: 'folder-one', path: '/one/visible', rootPath: '/one' }]);
    notify.get('/two')!();
    watcher.setActiveFolders([]);
    await vi.advanceTimersByTimeAsync(20);
    expect(reconcile).toHaveBeenCalledExactlyOnceWith('/two');
    watcher.stop();
  });

  it('rotates one idle recovery scan across all roots with an active selection', async () => {
    vi.useFakeTimers();
    const reconcile = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: reconcile, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: () => new FakeWatcher() }
    );
    watcher.watchFolders(['/one', '/two']);
    watcher.setActiveFolders([{ id: 'folder-one', path: '/one/visible', rootPath: '/one' }]);
    watcher.verifyNextRoot();
    watcher.verifyNextRoot();
    await vi.advanceTimersByTimeAsync(2000);
    expect(reconcile.mock.calls).toEqual([['/one']]);
    watcher.verifyNextRoot();
    await vi.advanceTimersByTimeAsync(2000);
    expect(reconcile.mock.calls).toEqual([['/one'], ['/two']]);
    watcher.stop();
  });

  it('checks a renamed ancestor even when a child is selected', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, file?: string) => void = () => undefined;
    const scan = vi.fn().mockResolvedValue(true);
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: vi.fn(), synchronizeImportedFile, synchronizeImportedDirectory: scan },
      { debounceMs: 10, watchFactory: (_, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    watcher.setActiveFolders([{ id: 'child', path: '/photos/parent/child', rootPath: '/photos' }]);
    notify('rename', 'parent');
    await vi.advanceTimersByTimeAsync(10);
    expect(scan).toHaveBeenCalledExactlyOnceWith('/photos', 'parent');
    watcher.stop();
  });

  it('does not start automatic reconciliation when disabled', () => {
    const synchronizeImportedRoot = vi.fn();
    const watchFactory = vi.fn(() => new FakeWatcher());
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot, synchronizeImportedFile, synchronizeImportedDirectory },
      { enabled: false, watchFactory }
    );
    watcher.watchFolders(['/photos']);
    watcher.refresh();
    expect(watchFactory).not.toHaveBeenCalled();
    expect(synchronizeImportedRoot).not.toHaveBeenCalled();
    expect(watcher.getStats().watchedFolders).toBe(0);
    watcher.stop();
  });

  it('updates changed files without scanning roots and escalates rename events', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const synchronizeImportedRoot = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const synchronizeImportedFile = vi.fn().mockResolvedValue(undefined);
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    notify('change', 'events/one.jpg');
    notify('change', 'events/one.jpg');
    notify('change', 'events/two.jpg');
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeImportedFile.mock.calls).toEqual([['/photos', 'events/one.jpg'], ['/photos', 'events/two.jpg']]);
    expect(synchronizeImportedRoot).not.toHaveBeenCalled();
    notify('rename', 'events/one.jpg');
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeImportedDirectory).toHaveBeenCalledWith('/photos', 'events/one.jpg');
    expect(synchronizeImportedRoot).not.toHaveBeenCalled();
    watcher.stop();
  });

  it('falls back to the root after a directory rename cannot be reconciled locally', async () => {
    vi.useFakeTimers();
    let notify: (eventType?: string, filename?: string | Buffer | null) => void = () => undefined;
    const synchronizeImportedRoot = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const localDirectory = vi.fn().mockResolvedValue(false);
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot, synchronizeImportedFile, synchronizeImportedDirectory: localDirectory },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    notify('rename', 'moved');
    await vi.advanceTimersByTimeAsync(10);
    expect(localDirectory).toHaveBeenCalledWith('/photos', 'moved');
    expect(synchronizeImportedRoot).toHaveBeenCalledExactlyOnceWith('/photos');
    watcher.stop();
  });

  it('reconciles only changed roots and merges repeated events per root', async () => {
    vi.useFakeTimers();
    const notify = new Map<string, () => void>();
    const synchronizeImportedRoot = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (folder, onChange) => { notify.set(folder, onChange); return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/one', '/two']);
    notify.get('/two')!();
    notify.get('/two')!();
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeImportedRoot).toHaveBeenCalledOnce();
    expect(synchronizeImportedRoot).toHaveBeenCalledWith('/two');
    watcher.refresh(2);
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeImportedRoot.mock.calls.slice(1).map(([folder]) => folder)).toEqual(['/one', '/two']);
    watcher.stop();
  });

  it('rotates bounded refresh work across many roots without enqueuing the whole library', async () => {
    vi.useFakeTimers();
    const reconcile = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: reconcile, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: () => new FakeWatcher() }
    );
    watcher.watchFolders(['/one', '/two', '/three', '/four', '/five']);
    watcher.refresh();
    await vi.advanceTimersByTimeAsync(10);
    expect(reconcile.mock.calls.map(([folder]) => folder)).toEqual(['/one', '/two']);
    watcher.refresh();
    await vi.advanceTimersByTimeAsync(10);
    expect(reconcile.mock.calls.map(([folder]) => folder)).toEqual(['/one', '/two', '/three', '/four']);
    watcher.refresh();
    await vi.advanceTimersByTimeAsync(10);
    expect(reconcile.mock.calls.map(([folder]) => folder)).toEqual(['/one', '/two', '/three', '/four', '/five', '/one']);
    watcher.stop();
  });

  it('does not accumulate whole-root scans while a slow root is still running', async () => {
    vi.useFakeTimers();
    let finish: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => { finish = resolve; });
    const reconcile = vi.fn().mockImplementationOnce(() => slow).mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: reconcile, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: () => new FakeWatcher() }
    );
    watcher.watchFolders(['/one', '/two', '/three', '/four', '/five']);
    watcher.refresh();
    await vi.advanceTimersByTimeAsync(10);
    for (let index = 0; index < 20; index += 1) watcher.refresh();
    finish();
    await vi.runAllTimersAsync();
    expect(reconcile.mock.calls.map(([folder]) => folder)).toEqual(['/one', '/two', '/three']);
    watcher.stop();
  });

  it('drops pending work for a root removed before reconciliation', async () => {
    vi.useFakeTimers();
    const notify = new Map<string, () => void>();
    const synchronizeImportedRoot = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (folder, onChange) => { notify.set(folder, onChange); return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/one', '/two']);
    notify.get('/one')!();
    watcher.watchFolders(['/two']);
    await vi.advanceTimersByTimeAsync(10);
    expect(synchronizeImportedRoot).not.toHaveBeenCalled();
    watcher.stop();
  });

  it('coalesces bursts but reconciles an event received while a pass is running', async () => {
    vi.useFakeTimers();
    let notify: () => void = () => undefined;
    let finishFirst: () => void = () => undefined;
    const firstPass = new Promise<void>((resolve) => { finishFirst = resolve; });
    const reconcile = vi.fn()
      .mockImplementationOnce(() => firstPass)
      .mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: reconcile, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 10, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);

    notify();
    notify();
    await vi.advanceTimersByTimeAsync(10);
    expect(reconcile).toHaveBeenCalledTimes(1);
    notify();
    finishFirst();
    await vi.runAllTimersAsync();

    expect(reconcile).toHaveBeenCalledTimes(2);
    watcher.stop();
  });

  it('keeps unchanged watchers and closes only removed folders', () => {
    const handles = new Map<string, FakeWatcher>();
    const factory = vi.fn((folder: string) => {
      const handle = new FakeWatcher();
      handles.set(folder, handle);
      return handle;
    });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: vi.fn().mockResolvedValue({ discovered: 0, offline: 0 }), synchronizeImportedFile, synchronizeImportedDirectory },
      { watchFactory: factory }
    );
    watcher.watchFolders(['/one', '/two']);
    watcher.watchFolders(['/two', '/three']);

    expect(factory).toHaveBeenCalledTimes(3);
    expect(handles.get('/one')?.close).toHaveBeenCalledOnce();
    expect(handles.get('/two')?.close).not.toHaveBeenCalled();
    watcher.stop();
    expect(handles.get('/two')?.close).toHaveBeenCalledOnce();
    expect(handles.get('/three')?.close).toHaveBeenCalledOnce();
  });

  it('handles watcher errors and reconnects an unavailable folder', async () => {
    vi.useFakeTimers();
    const handles: FakeWatcher[] = [];
    let attempts = 0;
    const factory = vi.fn((_folder: string, _onChange: () => void) => {
      attempts += 1;
      if (attempts === 1) throw new Error('offline');
      const handle = new FakeWatcher();
      handles.push(handle);
      return handle;
    });
    const reconcile = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: reconcile, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 5, retryMs: 20, watchFactory: factory }
    );
    watcher.watchFolders(['/removable']);

    await vi.advanceTimersByTimeAsync(25);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(reconcile).toHaveBeenCalledOnce();

    handles[0]!.emit('error', new Error('disconnected'));
    await vi.advanceTimersByTimeAsync(25);
    expect(handles[0]!.close).toHaveBeenCalledOnce();
    expect(factory).toHaveBeenCalledTimes(3);
    expect(reconcile).toHaveBeenCalledTimes(3);
    expect(watcher.getStats()).toMatchObject({ watchedFolders: 1, activeWatchers: 1, watchFailures: 2, reconciliationFailures: 0, reconciling: false });
    watcher.stop();
  });

  it('counts reconciliation failures without stopping future passes', async () => {
    vi.useFakeTimers();
    let notify: () => void = () => undefined;
    const reconcile = vi.fn()
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValue({ discovered: 0, offline: 0 });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: reconcile, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 5, watchFactory: (_folder, onChange) => { notify = onChange; return new FakeWatcher(); } }
    );
    watcher.watchFolders(['/photos']);
    notify();
    await vi.advanceTimersByTimeAsync(5);
    notify();
    await vi.advanceTimersByTimeAsync(5);

    expect(reconcile).toHaveBeenCalledTimes(2);
    expect(watcher.getStats().reconciliationFailures).toBe(1);
    watcher.stop();
  });

  it('stops pending retries and reconciliations', async () => {
    vi.useFakeTimers();
    const reconcile = vi.fn().mockResolvedValue({ discovered: 0, offline: 0 });
    const factory = vi.fn(() => { throw new Error('offline'); });
    const watcher = new CatalogWatcher(
      { synchronizeImportedRoot: reconcile, synchronizeImportedFile, synchronizeImportedDirectory },
      { debounceMs: 5, retryMs: 20, watchFactory: factory }
    );
    watcher.watchFolders(['/offline']);
    watcher.stop();
    await vi.runAllTimersAsync();

    expect(factory).toHaveBeenCalledOnce();
    expect(reconcile).not.toHaveBeenCalled();
  });
});
