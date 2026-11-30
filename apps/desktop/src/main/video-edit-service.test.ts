import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportVideoEdit, restoreVideoBackup } from './video-edit-service';

const require = createRequire(import.meta.url);
const ffmpeg = (require('@ffmpeg-installer/ffmpeg') as { path: string }).path;
const ffprobe = (require('ffprobe-static') as { path: string }).path;
const run = promisify(execFile);
const fullCrop = { x: 0, y: 0, width: 1, height: 1 };
let directory: string;
let first: string;
let second: string;
let portrait: string;

async function digest(filePath: string): Promise<string> {
  return createHash('sha256').update(await readFile(filePath)).digest('hex');
}

async function inspect(filePath: string): Promise<{ duration: number; width: number; height: number }> {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', filePath]);
  const data = JSON.parse(stdout) as { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
  const video = data.streams.find((stream) => stream.codec_type === 'video')!;
  return { duration: Number(data.format.duration), width: video.width!, height: video.height! };
}

describe('video edit export', () => {
  beforeAll(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'photoallisai-video-test-'));
    first = path.join(directory, 'first.mp4');
    second = path.join(directory, 'second.mp4');
    portrait = path.join(directory, 'portrait.mp4');
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', first]);
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15:duration=2', '-c:v', 'libx264', second]);
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=180x320:rate=15:duration=2', '-c:v', 'libx264', portrait]);
  }, 30_000);
  afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

  it('joins trimmed clips from audio and silent sources and applies the crop', async () => {
    const result = path.join(directory, 'joined.mp4');
    const before = await digest(first);
    await exportVideoEdit({ mode: 'new', segments: [
      { assetId: 'first', start: .25, end: 1.25, crop: { x: .2, y: 0, width: .56, height: 1 } },
      { assetId: 'second', start: .5, end: 1.5, crop: { x: .2, y: 0, width: .56, height: 1 } }
    ] }, (id) => id === 'first' ? first : second, result);
    const metadata = await inspect(result);
    expect(metadata.width).toBe(178);
    expect(metadata.height).toBe(180);
    expect(metadata.duration).toBeGreaterThan(1.8);
    expect(metadata.duration).toBeLessThan(2.3);
    expect(await digest(first)).toBe(before);
  }, 60_000);

  it('does not overwrite an existing new output or modify the source on failed export', async () => {
    const before = await digest(first);
    await expect(exportVideoEdit({ mode: 'new', segments: [{ assetId: 'first', start: 0, end: 1, crop: fullCrop }] }, () => first, first)).rejects.toThrow('目标文件已存在');
    await expect(exportVideoEdit({ mode: 'replace', segments: [{ assetId: 'first', start: 0, end: 5, crop: fullCrop }] }, () => first, first)).rejects.toThrow('超出视频时长');
    expect(await digest(first)).toBe(before);
  }, 60_000);

  it('normalizes mixed landscape and portrait clips to the first clip canvas', async () => {
    const result = path.join(directory, 'mixed-aspect.mp4');
    await exportVideoEdit({ mode: 'new', segments: [
      { assetId: 'landscape', start: 0, end: 1, crop: fullCrop },
      { assetId: 'portrait', start: 0, end: 1, crop: { x: 0, y: .34, width: 1, height: .32 } }
    ] }, (id) => id === 'landscape' ? first : portrait, result);
    const metadata = await inspect(result);
    expect(metadata.width).toBe(320);
    expect(metadata.height).toBe(180);
    expect(metadata.duration).toBeGreaterThan(1.8);
    expect(metadata.duration).toBeLessThan(2.3);
  }, 60_000);

  it('replaces the source after successful export', async () => {
    const before = await digest(first);
    const result = await exportVideoEdit({ mode: 'replace', segments: [{ assetId: 'first', start: .5, end: 1.5, crop: fullCrop }] }, () => first, first);
    expect(await digest(first)).not.toBe(before);
    expect((await inspect(first)).duration).toBeGreaterThan(.9);
    expect((await stat(first)).size).toBeGreaterThan(0);
    expect(result.backupPath).toContain('.photoallisai-backups');
    expect(await digest(result.backupPath!)).toBe(before);
    await restoreVideoBackup(first, result.backupPath!);
    expect(await digest(first)).toBe(before);
  }, 60_000);
});
