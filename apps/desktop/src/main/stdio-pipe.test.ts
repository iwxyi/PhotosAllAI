import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { ignoreClosedStdioPipe } from './stdio-pipe';

describe('stdio pipe handling', () => {
  it('keeps a disconnected log pipe from crashing the main process', () => {
    const pipe = new PassThrough();
    ignoreClosedStdioPipe(pipe);
    expect(() => pipe.emit('error', Object.assign(new Error('broken pipe'), { code: 'EPIPE' }))).not.toThrow();
    expect(pipe.destroyed).toBe(true);
  });

  it('does not hide unrelated stream errors', () => {
    const pipe = new PassThrough();
    ignoreClosedStdioPipe(pipe);
    const failure = Object.assign(new Error('disk failure'), { code: 'EIO' });
    expect(() => pipe.emit('error', failure)).toThrow(failure);
  });
});
