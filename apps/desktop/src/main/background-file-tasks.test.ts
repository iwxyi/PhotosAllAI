import { describe, expect, it } from 'vitest';

import { BackgroundFileTasks } from './background-file-tasks';

describe('background file task controls', () => {
  it('clears failed or all finished records while keeping running and paused indexing', () => {
    const tasks = new BackgroundFileTasks();
    const running = tasks.start('running');
    const paused = tasks.start('paused');
    tasks.pause(paused);
    const completed = tasks.start('completed');
    tasks.finish(completed);
    const failed = tasks.start('failed');
    tasks.finish(failed, new Error('test'));
    expect(tasks.countClearableHistory('failed')).toBe(1);
    expect(tasks.clearHistory('running')).toBe(0);
    expect(tasks.clearHistory('failed')).toBe(1);
    expect(tasks.clearHistory('all')).toBe(1);
    expect(new Set(tasks.list().map((task) => task.id))).toEqual(new Set([running, paused]));
  });

  it('pauses and resumes an index task without resetting its progress', () => {
    const tasks = new BackgroundFileTasks();
    const id = tasks.start('图片尺寸索引', 100);
    tasks.update(id, 12, 100);
    tasks.pause(id);
    expect(tasks.list()[0]).toMatchObject({ status: 'paused', processed: 12, total: 100 });
    tasks.resume(id);
    expect(tasks.list()[0]).toMatchObject({ status: 'running', processed: 12, total: 100 });
  });

  it('removes a zero-work task without leaving it paused in history', () => {
    const tasks = new BackgroundFileTasks();
    const id = tasks.start('图片尺寸索引', 10);
    tasks.discard(id);
    expect(tasks.list()).toEqual([]);
  });
});
