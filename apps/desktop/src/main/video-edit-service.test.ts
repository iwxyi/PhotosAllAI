import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { videoClipTiming, videoOutputToSource, videoSourceToOutput } from '@photoallisai/contracts';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportVideoEdit, restoreVideoBackup } from './video-edit-service';
import { readFilmVideo } from './auto-film-media';
import { VideoProjects } from './video-projects';
import { renderPhotoArtwork } from './artwork-render';
import type { ArtworkLayer } from '@photoallisai/contracts';

const require = createRequire(import.meta.url);
const ffmpeg = (require('@ffmpeg-installer/ffmpeg') as { path: string }).path;
const ffprobe = (require('ffprobe-static') as { path: string }).path;
const run = promisify(execFile);
const fullCrop = { x: 0, y: 0, width: 1, height: 1 };
let directory: string;
let first: string;
let second: string;
let portrait: string;
let still: string;

async function digest(filePath: string): Promise<string> {
  return createHash('sha256').update(await readFile(filePath)).digest('hex');
}

async function videoPacketHashes(filePath: string): Promise<string[]> {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_packets', '-show_data_hash', 'sha256', '-show_entries', 'packet=data_hash', '-of', 'json', filePath]);
  return (JSON.parse(stdout) as { packets: Array<{ data_hash: string }> }).packets.map((packet) => packet.data_hash);
}

async function videoFrameHashes(filePath: string, start = 0): Promise<string[]> {
  const { stdout } = await run(ffmpeg, ['-v', 'error', '-ss', String(start), '-i', filePath, '-t', '1', '-map', '0:v:0', '-f', 'framemd5', '-']);
  return stdout.split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(',').at(-1)!.trim());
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
    still = path.join(directory, 'still.png');
    await sharp({ create: { width: 320, height: 180, channels: 3, background: '#e22948' } }).png().toFile(still);
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-g', '15', '-keyint_min', '15', '-sc_threshold', '0', '-c:a', 'aac', '-shortest', first]);
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15:duration=2', '-c:v', 'libx264', second]);
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=180x320:rate=15:duration=2', '-c:v', 'libx264', portrait]);
  }, 30_000);
  afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

  it('includes a delayed video stream’s last frame in the default source timeline', async () => {
    const delayed = path.join(directory, 'delayed-picture.mp4');
    await run(ffmpeg, ['-v', 'error', '-itsoffset', '0.033', '-i', first, '-i', first,
      '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', delayed]);
    const timing = await readFilmVideo(delayed);
    expect(timing.audioOffset).toBeLessThan(0);
    expect(timing.timelineEnd).toBeCloseTo(timing.duration - timing.audioOffset, 5);
  });

  it('renders the same sticker artwork on a standalone photo and on a video or still segment', async () => {
    const id = '3abad342-bfb0-4c15-af34-6211f1aaf730';
    const artwork: ArtworkLayer[] = [{ id, kind: 'sticker', preset: 'heart', x: .5, y: .5, opacity: 1, size: .45 }];
    const black = path.join(directory, 'artwork-black.png');
    const clip = path.join(directory, 'artwork-black.mp4');
    await sharp({ create: { width: 320, height: 180, channels: 3, background: '#000000' } }).png().toFile(black);
    await run(ffmpeg, ['-v', 'error', '-loop', '1', '-i', black, '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
    const before = await digest(black);
    const photo = await renderPhotoArtwork(black, artwork);
    const center = { left: 160, top: 90, width: 1, height: 1 };
    expect((await sharp(photo).extract(center).removeAlpha().raw().toBuffer())[0]).toBeGreaterThan(170);
    expect(await digest(black)).toBe(before);

    const single = path.join(directory, 'artwork-single.mp4');
    const joined = path.join(directory, 'artwork-joined.mp4');
    const segment = { assetId: 'clip', start: 0, end: .75, crop: fullCrop, artwork };
    await exportVideoEdit({ mode: 'new', encoding: 'h264', segments: [segment] }, () => clip, single);
    await exportVideoEdit({ mode: 'new', encoding: 'h264', canvasAspect: 16 / 9, segments: [
      { ...segment, assetId: 'photo', kind: 'image' }, { ...segment, artwork: [] }
    ] }, (asset) => asset === 'photo' ? black : clip, joined);
    const redAt = async (file: string, second: string) => {
      const frame = await run(ffmpeg, ['-v', 'error', '-ss', second, '-i', file, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { encoding: 'buffer' });
      return (await sharp(frame.stdout).extract(center).removeAlpha().raw().toBuffer())[0];
    };
    expect(await redAt(single, '0.6')).toBeGreaterThan(170);
    expect(await redAt(joined, '0.6')).toBeGreaterThan(170);
    expect(await redAt(joined, '1.1')).toBeLessThan(30);
  }, 30_000);

  it('joins trimmed clips from audio and silent sources and applies the crop', async () => {
    const result = path.join(directory, 'joined.mp4');
    const before = await digest(first);
    await exportVideoEdit({ mode: 'new', segments: [
      { assetId: 'first', start: .25, end: 1.25, crop: { x: .2, y: 0, width: .56, height: 1 } },
      { assetId: 'second', start: .5, end: 1.5, crop: { x: .2, y: 0, width: .56, height: 1 } }
    ] }, (id) => id === 'first' ? first : second, result);
    const metadata = await inspect(result);
    expect(metadata.width).toBe(320);
    expect(metadata.height).toBe(180);
    expect(metadata.duration).toBeGreaterThan(1.8);
    expect(metadata.duration).toBeLessThan(2.3);
    expect(await digest(first)).toBe(before);
    const firstFrame = await run(ffmpeg, ['-v', 'error', '-i', result, '-frames:v', '1', '-vf', 'scale=1:1,format=rgb24',
      '-f', 'rawvideo', '-'], { encoding: 'buffer' });
    expect(Math.max(...firstFrame.stdout)).toBeGreaterThan(50);
  }, 60_000);

  it('renders an editable project with LUT, grade, transition and local music', async () => {
    const root = path.join(directory, 'projects');
    const musicFile = path.join(directory, 'accompaniment.wav');
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.5', musicFile]);
    const lutFile = path.join(directory, 'red.cube');
    await writeFile(lutFile, 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 0 0\n1 0 0\n0 0 0\n1 0 0\n0 0 0\n1 0 0\n');
    const resolve = (id: string) => id === 'photo' ? still : first;
    const store = new VideoProjects(root, resolve);
    const lut = store.importResource('lut', lutFile, 'red.cube');
    const music = { ...store.importResource('music', musicFile, 'accompaniment.wav'), volume: .35, originalVolume: .8 };
    const project = store.create('Street film', { ratio: '16:9', music, clips: [
      { key: 'start', assetId: 'photo', kind: 'image', start: 0, end: 1, crop: fullCrop, lut,
        color: { brightness: 0, contrast: 1.1, saturation: 1 }, transition: 'fade-black' },
      { key: 'end', assetId: 'video', kind: 'video', start: .2, end: 1.2, crop: fullCrop, look: 'mono' }
    ] }, { folderId: 'folder', requirement: '', description: '', story: 'Walk home', emotion: 'calm', meaning: '' });
    const ready = await store.render(project.id);
    const output = store.outputFile(ready.output!.version);
    const metadata = await inspect(output);
    expect(metadata.duration).toBeCloseTo(2, 1);
    const streams = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', output]);
    expect(streams.stdout).toContain('audio');
    const sourceColor = async (timestamp: string) => {
      const { stdout } = await run(ffmpeg, ['-v', 'error', '-ss', timestamp, '-i', output, '-frames:v', '1',
        '-vf', 'scale=2:2,format=rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
      return [...stdout.subarray(0, 3)];
    };
    const [red, green, blue] = await sourceColor('0.35');
    expect(red).toBeGreaterThan(100);
    expect(Math.max(green!, blue!)).toBeLessThan(10);
    expect(Math.max(...await sourceColor('1.0'))).toBeLessThan(30);
    expect(await stat(store.outputFile(ready.output!.version, true))).toBeTruthy();
    const reopened = new VideoProjects(root, resolve).get(project.id);
    expect(reopened.timeline).toEqual(ready.timeline);
    const saved = store.save({ ...reopened, title: 'Renamed' });
    expect(saved.revision).toBe(1);
    expect(() => store.save({ ...reopened, title: 'Stale copy' })).toThrow('其他窗口');
    store.delete(project.id);
    expect(store.list()).toEqual([]);
    expect(await stat(output)).toBeTruthy();
  }, 30_000);

  it('renders different playback speeds and a white transition at the output boundary', async () => {
    const result = path.join(directory, 'variable-speed.mp4');
    await exportVideoEdit({ mode: 'new', encoding: 'h264', canvasAspect: 16 / 9, segments: [
      { assetId: 'first', start: 0, end: 2, speed: 2, crop: fullCrop, transition: 'fade-white' },
      { assetId: 'second', start: .4, end: 1, speed: .5, crop: fullCrop }
    ] }, (id) => id === 'first' ? first : second, result);
    expect((await inspect(result)).duration).toBeCloseTo(2.2, 1);
    const { stdout } = await run(ffmpeg, ['-v', 'error', '-ss', '1.06', '-i', result, '-frames:v', '1',
      '-vf', 'scale=1:1,format=rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
    expect(Math.min(...stdout)).toBeGreaterThan(150);
    const audio = await run(ffprobe, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration', '-of', 'json', result]);
    expect(Number(JSON.parse(audio.stdout).streams[0]?.duration)).toBeCloseTo(2.2, 1);
  }, 30_000);

  it('eases automatic speed changes within continuous footage and preserves abrupt cuts on request', async () => {
    const firstPart = { assetId: 'first', start: 0, end: 1, speed: 1, crop: fullCrop };
    const secondPart = { assetId: 'first', start: 1, end: 2, speed: 2.37, speedChange: 'auto' as const, crop: fullCrop };
    const smooth = videoClipTiming(secondPart, firstPart);
    expect(smooth.ramp).toBeDefined();
    expect(videoClipTiming({ ...secondPart, assetId: 'second' }, firstPart).ramp).toBeUndefined();
    expect(videoClipTiming({ ...secondPart, speedChange: 'instant' }, firstPart).ramp).toBeUndefined();
    expect(videoOutputToSource(smooth, videoSourceToOutput(smooth, .2))).toBeCloseTo(.2, 6);
    const output = path.join(directory, 'smooth-speed.mp4');
    await exportVideoEdit({ mode: 'new', encoding: 'h264', segments: [firstPart, secondPart] }, () => first, output);
    const expected = 1 + smooth.duration;
    expect(Math.abs((await inspect(output)).duration - expected)).toBeLessThan(.06);
    const stream = await run(ffprobe, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration', '-of', 'json', output]);
    expect(Math.abs(Number(JSON.parse(stream.stdout).streams[0]?.duration) - expected)).toBeLessThan(.06);
  }, 30_000);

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

  it('keeps a free crop inside the chosen black canvas', async () => {
    const result = path.join(directory, 'free-crop-canvas.mp4');
    await exportVideoEdit({ mode: 'new', canvasAspect: 9 / 16, segments: [
      { assetId: 'first', start: 0, end: 1, crop: { x: .25, y: .1, width: .25, height: .4 } }
    ] }, () => first, result);
    const metadata = await inspect(result);
    expect(metadata.width).toBe(320);
    expect(metadata.height).toBe(570);
    const { stdout } = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', '0.5', '-i', result, '-frames:v', '1', '-vf', 'crop=2:2:0:0,format=rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
    expect(Math.max(...Buffer.from(stdout).subarray(0, 12))).toBeLessThan(10);
  }, 60_000);

  it('exports a single crop at the cropped source dimensions without a canvas', async () => {
    const result = path.join(directory, 'native-crop.mkv');
    await exportVideoEdit({ mode: 'new', segments: [
      { assetId: 'first', start: 0, end: 1, crop: { x: .25, y: .25, width: .25, height: .5 } }
    ] }, () => first, result);
    expect(await inspect(result)).toMatchObject({ width: 80, height: 90 });
  }, 60_000);

  it('exports transformed frames with a lossless FFV1 video stream in Matroska', async () => {
    const result = path.join(directory, 'lossless.mkv');
    await exportVideoEdit({ mode: 'new', encoding: 'ffv1', canvasAspect: 16 / 9, segments: [
      { assetId: 'first', start: .25, end: 1.25, crop: { x: .2, y: 0, width: .56, height: 1 } }
    ] }, () => first, result);
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name,pix_fmt', '-of', 'json', result]);
    const streams = JSON.parse(stdout) as { streams: Array<{ codec_name: string; pix_fmt: string }> };
    expect(streams.streams[0]).toMatchObject({ codec_name: 'ffv1', pix_fmt: 'yuv444p' });
    expect((await inspect(result)).width).toBe(320);
  }, 60_000);

  it('copies the original streams when extracting an unchanged clip from the start', async () => {
    const result = path.join(directory, 'copied-clip.mkv');
    await exportVideoEdit({ mode: 'new', encoding: 'ffv1', segments: [
      { assetId: 'first', start: 0, end: 1, crop: fullCrop }
    ] }, () => first, result);
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', result]);
    const streams = JSON.parse(stdout) as { streams: Array<{ codec_name: string }> };
    expect(streams.streams.map((stream) => stream.codec_name)).toEqual(['h264', 'aac']);
    expect((await inspect(result)).duration).toBeGreaterThan(.9);
    const copiedPackets = await videoPacketHashes(result);
    const sourcePackets = await videoPacketHashes(first);
    expect(copiedPackets.filter((hash) => sourcePackets.includes(hash)).length).toBeGreaterThanOrEqual(copiedPackets.length - 2);
    expect(await videoFrameHashes(result)).toEqual(await videoFrameHashes(first));
  }, 60_000);

  it('concatenates multiple lossless Matroska segments', async () => {
    const result = path.join(directory, 'lossless-joined.mkv');
    await exportVideoEdit({ mode: 'new', encoding: 'ffv1', segments: [
      { assetId: 'first', start: 0, end: .5, crop: fullCrop },
      { assetId: 'second', start: .25, end: .75, crop: fullCrop }
    ] }, (id) => id === 'first' ? first : second, result);
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', result]);
    expect((JSON.parse(stdout) as { streams: Array<{ codec_name: string }> }).streams[0]?.codec_name).toBe('ffv1');
    expect((await inspect(result)).duration).toBeGreaterThan(.8);
  }, 60_000);

  it('joins keyframe-aligned clips from one source without reencoding', async () => {
    const result = path.join(directory, 'copied-joined.mkv');
    await exportVideoEdit({ mode: 'new', encoding: 'ffv1', segments: [
      { assetId: 'first', start: 0, end: .5, crop: fullCrop },
      { assetId: 'first', start: 1, end: 1.5, crop: fullCrop }
    ] }, () => first, result);
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', result]);
    expect((JSON.parse(stdout) as { streams: Array<{ codec_name: string }> }).streams.map((stream) => stream.codec_name)).toEqual(['h264', 'aac']);
    expect((await inspect(result)).duration).toBeGreaterThan(.8);
  }, 60_000);

  it('keeps the source frame rate and pixel format for a precise non-keyframe trim', async () => {
    const result = path.join(directory, 'precise-trim.mkv');
    await exportVideoEdit({ mode: 'new', encoding: 'ffv1', segments: [
      { assetId: 'first', start: .25, end: 1.25, crop: fullCrop }
    ] }, () => first, result);
    const { stdout } = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,pix_fmt,avg_frame_rate,width,height', '-of', 'json', result]);
    expect((JSON.parse(stdout) as { streams: Array<Record<string, unknown>> }).streams[0]).toMatchObject({ codec_name: 'ffv1', pix_fmt: 'yuv420p', avg_frame_rate: '15/1', width: 320, height: 180 });
  }, 60_000);

  it('replaces the source after successful export', async () => {
    const before = await digest(first);
    const result = await exportVideoEdit({ mode: 'replace', segments: [{ assetId: 'first', start: .5, end: 1.5, crop: fullCrop }] }, () => first, first);
    expect(await digest(first)).not.toBe(before);
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=format_name:stream=codec_name', '-of', 'json', first]);
    const metadata = JSON.parse(stdout) as { format: { format_name: string }; streams: Array<{ codec_name: string }> };
    expect(metadata.format.format_name.split(',')).toContain('mp4');
    expect(metadata.streams.map((stream) => stream.codec_name)).toEqual(['h264', 'aac']);
    expect((await inspect(first)).duration).toBeGreaterThan(.9);
    expect((await stat(first)).size).toBeGreaterThan(0);
    expect(result.backupPath).toContain('.photoallisai-backups');
    expect(await digest(result.backupPath!)).toBe(before);
    await restoreVideoBackup(first, result.backupPath!);
    expect(await digest(first)).toBe(before);
  }, 60_000);

  it.each(['mp4', 'mov', 'm4v'])('replaces a single cropped %s at the cropped dimensions', async (extension) => {
    const result = path.join(directory, `replace-crop.${extension}`);
    await copyFile(first, result);
    const exported = await exportVideoEdit({ mode: 'replace', encoding: 'h264', segments: [
      { assetId: 'result', start: 0, end: 1, crop: { x: .25, y: .25, width: .5, height: .5 } }
    ] }, () => result, result);
    expect(await inspect(result)).toMatchObject({ width: 160, height: 90 });
    expect(exported.backupPath).toBeTruthy();
  }, 60_000);

  it('copies a compatible time trim for both new output and replacement', async () => {
    const source = path.join(directory, 'no-reordered-frames.mp4');
    await run(ffmpeg, ['-v', 'error', '-i', first, '-c:v', 'libx264', '-bf', '0', '-c:a', 'copy', source]);
    const sourcePackets = await videoPacketHashes(source);
    const sourceHash = await digest(source);
    // The interior cut is not a keyframe, but the two ranges form one continuous trim.
    const segments = [
      { assetId: 'source', start: 0, end: .4, crop: fullCrop },
      { assetId: 'source', start: .4, end: 1, crop: fullCrop },
    ];
    const output = path.join(directory, 'direct-trim.mp4');
    await exportVideoEdit({ mode: 'new', encoding: 'h264', canvasAspect: 16 / 9, segments }, () => source, output);
    const replacement = await exportVideoEdit({ mode: 'replace', segments }, () => source, source);
    const expectedPackets = sourcePackets.slice(0, 15);
    expect(expectedPackets).toHaveLength(15);
    expect(await videoPacketHashes(output)).toEqual(expectedPackets);
    expect(await videoPacketHashes(source)).toEqual(expectedPackets);
    expect(await digest(replacement.backupPath!)).toBe(sourceHash);
  }, 60_000);

  it('copies compatible clips from different sources when joining them', async () => {
    const files = new Map<string, string>();
    for (const color of ['red', 'blue']) {
      const source = path.join(directory, `${color}.mp4`);
      await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=${color}:size=320x180:rate=15:duration=2`,
        '-c:v', 'libx264', '-bf', '0', '-g', '15', '-sc_threshold', '0', source]);
      files.set(color, source);
    }
    const result = path.join(directory, 'joined-compatible.mp4');
    await exportVideoEdit({ mode: 'new', encoding: 'h264', segments: [
      { assetId: 'red', start: 0, end: 1, crop: fullCrop },
      { assetId: 'blue', start: 1, end: 2, crop: fullCrop },
    ] }, (id) => files.get(id) ?? null, result);
    const red = await videoPacketHashes(files.get('red')!);
    const blue = await videoPacketHashes(files.get('blue')!);
    const packets = await videoPacketHashes(result);
    expect(packets).toHaveLength(30);
    // FFmpeg may add codec parameter sets to the first packet of each part during remuxing.
    expect(packets.slice(1, 15)).toEqual(red.slice(1, 15));
    expect(packets.slice(16)).toEqual(blue.slice(16, 30));
    expect(await videoFrameHashes(result)).toEqual(await videoFrameHashes(files.get('red')!));
    expect(await videoFrameHashes(result, 1)).toEqual(await videoFrameHashes(files.get('blue')!, 1));
  }, 60_000);

  it('exports a still image at its chosen duration', async () => {
    const result = path.join(directory, 'still.mkv');
    await exportVideoEdit({ mode: 'new', segments: [{ assetId: 'still', kind: 'image', start: 0, end: 2.4, crop: fullCrop }] }, () => still, result);
    const metadata = await inspect(result);
    expect(metadata).toMatchObject({ width: 320, height: 180 });
    expect(metadata.duration).toBeGreaterThan(2.3);
    expect(metadata.duration).toBeLessThan(2.6);
  }, 60_000);

  it('joins a video clip and an image clip with silence for the image', async () => {
    const result = path.join(directory, 'video-still.mkv');
    await exportVideoEdit({ mode: 'new', segments: [
      { assetId: 'first', start: 0, end: 1, crop: fullCrop },
      { assetId: 'still', kind: 'image', start: 0, end: 2, crop: fullCrop }
    ] }, (id) => id === 'still' ? still : first, result);
    const metadata = await inspect(result);
    expect(metadata.duration).toBeGreaterThan(2.8);
    expect(metadata.duration).toBeLessThan(3.2);
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', result]);
    expect((JSON.parse(stdout) as { streams: Array<{ codec_name: string }> }).streams.map((stream) => stream.codec_name)).toEqual(['ffv1', 'pcm_s24le']);
    const frame = await run(ffmpeg, ['-v', 'error', '-ss', '2', '-i', result, '-frames:v', '1', '-vf', 'crop=1:1:160:90,format=rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
    const [red, green, blue] = Buffer.from(frame.stdout);
    expect(red).toBeGreaterThan(170);
    expect(green).toBeLessThan(90);
    expect(blue).toBeLessThan(130);
  }, 60_000);

  it('joins an image first and a video second', async () => {
    const result = path.join(directory, 'still-video.mkv');
    await exportVideoEdit({ mode: 'new', segments: [
      { assetId: 'still', kind: 'image', start: 0, end: 1.5, crop: fullCrop },
      { assetId: 'first', start: 0, end: 1, crop: fullCrop }
    ] }, (id) => id === 'still' ? still : first, result);
    const metadata = await inspect(result);
    expect(metadata).toMatchObject({ width: 320, height: 180 });
    expect(metadata.duration).toBeGreaterThan(2.3);
    expect(metadata.duration).toBeLessThan(2.7);
  }, 60_000);
});
