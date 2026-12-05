import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { createRequire } from 'node:module';
import { copyFile, mkdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { VideoEditInput } from '@photoallisai/contracts';

type Source = { path: string; width: number; height: number; duration: number; hasAudio: boolean; pixelFormat: string | null; isImage: boolean };
const runtimeRequire = createRequire(import.meta.url);
const unpacked = (binary: string): string => binary.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
const ffmpeg = unpacked((runtimeRequire('@ffmpeg-installer/ffmpeg') as { path: string }).path);
const ffprobe = unpacked((runtimeRequire('ffprobe-static') as { path: string }).path);

function run(binary: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-6000); });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr || `${binary} exited with ${code}`)));
  });
}

async function probe(filePath: string): Promise<Source> {
  const output = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height,pix_fmt,color_transfer', '-of', 'json', filePath]);
  const data = JSON.parse(output) as { format?: { duration?: string }; streams?: Array<{ codec_type?: string; width?: number; height?: number; pix_fmt?: string; color_transfer?: string }> };
  const video = data.streams?.find((stream) => stream.codec_type === 'video');
  const duration = Number(data.format?.duration);
  if (!video?.width || !video.height || !Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频尺寸或时长');
  if (video.color_transfer === 'smpte2084' || video.color_transfer === 'arib-std-b67') throw new Error('当前导出尚不支持 HDR 视频，已保留原文件');
  return { path: filePath, width: video.width, height: video.height, duration, hasAudio: Boolean(data.streams?.some((stream) => stream.codec_type === 'audio')), pixelFormat: video.pix_fmt ?? null, isImage: false };
}

function even(value: number): number { return Math.max(2, Math.floor(value / 2) * 2); }
function evenUp(value: number): number { return Math.max(2, Math.ceil(value / 2) * 2); }

async function startsOnKeyframe(sourcePath: string, start: number): Promise<boolean> {
  if (start === 0) return true;
  const output = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', `${start}%+#1`,
    '-show_entries', 'packet=pts_time,flags', '-of', 'json', sourcePath]);
  const packet = (JSON.parse(output) as { packets?: Array<{ pts_time?: string; flags?: string }> }).packets?.[0];
  return Boolean(packet?.flags?.includes('K') && Math.abs(Number(packet.pts_time) - start) < .001);
}

export async function exportVideoEdit(input: VideoEditInput, resolve: (assetId: string) => string | null, destination: string): Promise<{ backupPath: string | null }> {
  const lossless = input.encoding !== 'h264';
  if (input.mode === 'new' && await stat(destination).then(() => true, () => false)) throw new Error('目标文件已存在，请选择其他文件名');
  const sources = new Map<string, Source>();
  for (const segment of input.segments) {
    if (sources.has(segment.assetId)) continue;
    const sourcePath = resolve(segment.assetId);
    if (!sourcePath) throw new Error('片段文件已不可用');
    if (segment.kind === 'image') {
      const metadata = await sharp(sourcePath).metadata();
      const rotated = metadata.orientation && metadata.orientation >= 5 && metadata.orientation <= 8;
      const width = rotated ? metadata.height : metadata.width;
      const height = rotated ? metadata.width : metadata.height;
      if (!width || !height) throw new Error('无法读取图片尺寸');
      sources.set(segment.assetId, { path: sourcePath, width, height, duration: Infinity, hasAudio: false, pixelFormat: null, isImage: true });
    } else sources.set(segment.assetId, await probe(sourcePath));
  }
  for (const [index, segment] of input.segments.entries()) {
    const source = sources.get(segment.assetId)!;
    if (!source.isImage && (segment.start >= source.duration || segment.end > source.duration + .1)) throw new Error(`片段 ${index + 1} 超出视频时长`);
  }
  if (input.mode === 'replace' && (sources.size !== 1 || input.segments[0]?.assetId !== input.segments.at(-1)?.assetId)) throw new Error('仅单一来源视频可替换原文件');
  const first = sources.get(input.segments[0]!.assetId)!;
  const canvasAspect = input.canvasAspect ?? first.width / first.height;
  const firstSegment = input.segments[0]!;
  const firstTransform = firstSegment.transform ?? { scale: 1, x: 0, y: 0 };
  const singleCrop = input.segments.length === 1 && input.canvasAspect === undefined
    && firstTransform.x === 0 && firstTransform.y === 0;
  const simpleJoin = input.segments.length > 1 && input.canvasAspect === undefined
    && input.segments.every((segment) => {
      const source = sources.get(segment.assetId)!;
      const transform = segment.transform ?? { scale: 1, x: 0, y: 0 };
      return source.width === first.width && source.height === first.height
        && segment.crop.x === 0 && segment.crop.y === 0 && segment.crop.width === 1 && segment.crop.height === 1
        && transform.scale === 1 && transform.x === 0 && transform.y === 0;
    });
  const firstCropWidth = even(first.width * firstSegment.crop.width);
  const firstCropHeight = even(first.height * firstSegment.crop.height);
  const targetWidth = singleCrop ? even(firstCropWidth * firstTransform.scale)
    : canvasAspect > first.width / first.height ? evenUp(first.height * canvasAspect) : even(first.width);
  const targetHeight = singleCrop ? even(firstCropHeight * firstTransform.scale)
    : canvasAspect > first.width / first.height ? even(first.height) : evenUp(first.width / canvasAspect);
  const directory = path.dirname(destination);
  const temporaryDirectory = path.join(directory, `.photoallisai-video-${randomUUID()}`);
  await mkdir(temporaryDirectory);
  const parts: string[] = [];
  try {
    const timeOnly = lossless && ![...sources.values()].some((source) => source.isImage) && (simpleJoin || singleCrop && firstSegment.crop.x === 0 && firstSegment.crop.y === 0 && firstSegment.crop.width === 1 && firstSegment.crop.height === 1 && firstTransform.scale === 1
      || input.segments.length > 1 && sources.size === 1 && input.canvasAspect === undefined
      && input.segments.every((segment) => segment.crop.x === 0 && segment.crop.y === 0 && segment.crop.width === 1 && segment.crop.height === 1
        && (!segment.transform || segment.transform.scale === 1 && segment.transform.x === 0 && segment.transform.y === 0)));
    const streamCopy = timeOnly && (await Promise.all(input.segments.map((segment) => startsOnKeyframe(first.path, segment.start)))).every(Boolean);
    const only = input.segments.length === 1 ? input.segments[0]! : null;
    const untouchedMp4 = !lossless && input.mode === 'new' && only && path.extname(first.path).toLowerCase() === '.mp4'
      && only.start === 0 && only.end >= first.duration - .05
      && Math.abs(canvasAspect - first.width / first.height) < .001
      && only.crop.x === 0 && only.crop.y === 0 && only.crop.width === 1 && only.crop.height === 1
      && (!only.transform || only.transform.scale === 1 && only.transform.x === 0 && only.transform.y === 0);
    if (untouchedMp4) {
      await copyFile(first.path, path.join(temporaryDirectory, 'result.mp4'));
      await copyFile(path.join(temporaryDirectory, 'result.mp4'), destination, constants.COPYFILE_EXCL);
      return { backupPath: null };
    }
    for (const [index, segment] of input.segments.entries()) {
      const source = sources.get(segment.assetId)!;
      const crop = segment.crop;
      const transform = segment.transform ?? { scale: 1, x: 0, y: 0 };
      const imagePath = source.isImage ? path.join(temporaryDirectory, `image-${index}.png`) : null;
      if (imagePath) await sharp(source.path).rotate().png().toFile(imagePath);
      const inputArgs = imagePath ? ['-loop', '1', '-framerate', '30', '-i', imagePath] : ['-ss', String(segment.start), '-i', source.path];
      if (streamCopy) {
        const part = path.join(temporaryDirectory, `part-${index}.mkv`);
        await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', String(segment.start), '-i', source.path,
          '-t', String(segment.end - segment.start), '-map', '0:v:0', '-map', '0:a:0?',
          '-c', 'copy', '-map_metadata', '0', '-y', part]);
        parts.push(part);
        continue;
      }
      if (timeOnly) {
        const part = path.join(temporaryDirectory, `part-${index}.mkv`);
        await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', String(segment.start), '-i', source.path,
          '-t', String(segment.end - segment.start), '-map', '0:v:0', '-map', '0:a:0?',
          '-c:v', 'ffv1', '-level', '3', ...(source.pixelFormat ? ['-pix_fmt', source.pixelFormat] : []),
          '-c:a', 'pcm_s24le', '-map_metadata', '0', '-y', part]);
        parts.push(part);
        continue;
      }
      const width = even(source.width * crop.width);
      const height = even(source.height * crop.height);
      const x = Math.max(0, Math.min(source.width - width, Math.round(source.width * crop.x / 2) * 2));
      const y = Math.max(0, Math.min(source.height - height, Math.round(source.height * crop.y / 2) * 2));
      if (singleCrop) {
        const outputWidth = even(width * transform.scale);
        const outputHeight = even(height * transform.scale);
        if (outputWidth > 16384 || outputHeight > 16384 || outputWidth * outputHeight > 150_000_000) throw new Error('画面缩放后的分辨率过大，请降低缩放比例');
        const part = path.join(temporaryDirectory, `part-${index}.${lossless ? 'mkv' : 'mp4'}`);
        const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...inputArgs];
        if (source.isImage) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
        args.push('-t', String(segment.end - segment.start), '-map', '0:v:0', '-map', source.isImage ? '1:a:0' : '0:a:0?',
          '-vf', `crop=${width}:${height}:${x}:${y}${transform.scale === 1 ? '' : `,scale=${outputWidth}:${outputHeight}:flags=lanczos`},setsar=1`);
        args.push('-c:v', lossless ? 'ffv1' : 'libx264', ...(lossless ? ['-level', '3', ...(source.pixelFormat ? ['-pix_fmt', source.pixelFormat] : [])] : ['-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p']),
          '-c:a', lossless ? 'pcm_s24le' : 'aac', ...(lossless ? [] : ['-b:a', '192k']), '-map_metadata', '0', '-y', part);
        await run(ffmpeg, args);
        parts.push(part);
        continue;
      }
      const fitScale = Math.min(targetWidth / source.width, targetHeight / source.height);
      const cropWidth = width * fitScale;
      const cropHeight = height * fitScale;
      const outputWidth = even(cropWidth * transform.scale);
      const outputHeight = even(cropHeight * transform.scale);
      if (outputWidth > 16384 || outputHeight > 16384 || outputWidth * outputHeight > 150_000_000) throw new Error('画面缩放后的分辨率过大，请降低缩放比例');
      const outputX = Math.round((targetWidth - source.width * fitScale) / 2 + x * fitScale + cropWidth * (1 - transform.scale) / 2 + transform.x * targetWidth);
      const outputY = Math.round((targetHeight - source.height * fitScale) / 2 + y * fitScale + cropHeight * (1 - transform.scale) / 2 + transform.y * targetHeight);
      const part = path.join(temporaryDirectory, `part-${index}.${lossless ? 'mkv' : 'mp4'}`);
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...inputArgs];
      if (!source.hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
      args.push('-t', String(segment.end - segment.start), '-map', '[vout]', '-map', source.hasAudio ? '0:a:0' : '1:a:0',
        '-filter_complex', `color=c=black:s=${targetWidth}x${targetHeight}:r=30:d=${segment.end - segment.start}[bg];[0:v:0]crop=${width}:${height}:${x}:${y},scale=${outputWidth}:${outputHeight}:flags=lanczos[fg];[bg][fg]overlay=${outputX}:${outputY}:shortest=1:format=auto,setsar=1,format=${lossless ? 'yuv444p' : 'yuv420p'}[vout]`,
        '-c:v', lossless ? 'ffv1' : 'libx264', ...(lossless ? ['-level', '3', '-pix_fmt', 'yuv444p'] : ['-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p']),
        '-c:a', lossless ? 'pcm_s24le' : 'aac', ...(lossless ? [] : ['-b:a', '192k', '-ar', '48000', '-ac', '2']),
        '-map_metadata', '0', ...(!lossless ? ['-movflags', '+faststart'] : []), '-y', part);
      await run(ffmpeg, args);
      parts.push(part);
    }
    const extension = input.mode === 'replace' ? path.extname(destination).toLowerCase() : lossless ? '.mkv' : '.mp4';
    const staged = path.join(temporaryDirectory, `result${extension}`);
    if (parts.length === 1 && extension === '.mp4') await rename(parts[0]!, staged);
    else {
      const list = path.join(temporaryDirectory, 'parts.txt');
      const partExtension = lossless ? 'mkv' : 'mp4';
      await writeFile(list, parts.map((_, index) => `file 'part-${index}.${partExtension}'\n`).join(''));
      await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'concat', '-safe', '0', '-i', list,
        '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-movflags', '+faststart', '-y', staged]);
    }
    const oldStat = input.mode === 'replace' ? await stat(destination) : null;
    if (oldStat) await utimes(staged, new Date(), new Date(Math.max(Date.now(), oldStat.mtimeMs + 1000)));
    let backupPath: string | null = null;
    if (input.mode === 'replace') {
      const backupDirectory = path.join(directory, '.photoallisai-backups');
      await mkdir(backupDirectory, { recursive: true });
      backupPath = path.join(backupDirectory, `${path.basename(destination)}.${Date.now()}-${randomUUID()}.bak`);
      await rename(destination, backupPath);
      try { await rename(staged, destination); }
      catch (error) { await rename(backupPath, destination); throw error; }
    } else await copyFile(staged, destination, constants.COPYFILE_EXCL);
    return { backupPath };
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

export async function restoreVideoBackup(destination: string, backupPath: string): Promise<void> {
  const backupRoot = path.join(path.dirname(destination), '.photoallisai-backups') + path.sep;
  if (!backupPath.startsWith(backupRoot) || path.dirname(backupPath) !== backupRoot.slice(0, -1)) throw new Error('INVALID_VIDEO_BACKUP');
  await stat(backupPath);
  const displaced = `${destination}.${randomUUID()}.replaced`;
  await rename(destination, displaced);
  try { await rename(backupPath, destination); }
  catch (error) { await rename(displaced, destination); throw error; }
  await rm(displaced, { force: true });
}
