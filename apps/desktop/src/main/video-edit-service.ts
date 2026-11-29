import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { createRequire } from 'node:module';
import { copyFile, mkdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { VideoEditInput } from '@photoallisai/contracts';

type Source = { path: string; width: number; height: number; duration: number; hasAudio: boolean };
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
  const output = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height,color_transfer', '-of', 'json', filePath]);
  const data = JSON.parse(output) as { format?: { duration?: string }; streams?: Array<{ codec_type?: string; width?: number; height?: number; color_transfer?: string }> };
  const video = data.streams?.find((stream) => stream.codec_type === 'video');
  const duration = Number(data.format?.duration);
  if (!video?.width || !video.height || !Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频尺寸或时长');
  if (video.color_transfer === 'smpte2084' || video.color_transfer === 'arib-std-b67') throw new Error('当前导出尚不支持 HDR 视频，已保留原文件');
  return { path: filePath, width: video.width, height: video.height, duration, hasAudio: Boolean(data.streams?.some((stream) => stream.codec_type === 'audio')) };
}

function even(value: number): number { return Math.max(2, Math.floor(value / 2) * 2); }

export async function exportVideoEdit(input: VideoEditInput, resolve: (assetId: string) => string | null, destination: string): Promise<{ backupPath: string | null }> {
  if (input.mode === 'new' && await stat(destination).then(() => true, () => false)) throw new Error('目标文件已存在，请选择其他文件名');
  const sources = new Map<string, Source>();
  for (const segment of input.segments) {
    if (sources.has(segment.assetId)) continue;
    const sourcePath = resolve(segment.assetId);
    if (!sourcePath) throw new Error('视频文件已不可用');
    sources.set(segment.assetId, await probe(sourcePath));
  }
  for (const [index, segment] of input.segments.entries()) {
    const source = sources.get(segment.assetId)!;
    if (segment.start >= source.duration || segment.end > source.duration + .1) throw new Error(`片段 ${index + 1} 超出视频时长`);
  }
  if (input.mode === 'replace' && (sources.size !== 1 || input.segments[0]?.assetId !== input.segments.at(-1)?.assetId)) throw new Error('仅单一来源视频可替换原文件');
  const first = sources.get(input.segments[0]!.assetId)!;
  const firstCrop = input.segments[0]!.crop;
  const targetWidth = even(first.width * firstCrop.width);
  const targetHeight = even(first.height * firstCrop.height);
  const directory = path.dirname(destination);
  const temporaryDirectory = path.join(directory, `.photoallisai-video-${randomUUID()}`);
  await mkdir(temporaryDirectory);
  const parts: string[] = [];
  try {
    const only = input.segments.length === 1 ? input.segments[0]! : null;
    const untouchedMp4 = input.mode === 'new' && only && path.extname(first.path).toLowerCase() === '.mp4'
      && only.start === 0 && only.end >= first.duration - .05
      && only.crop.x === 0 && only.crop.y === 0 && only.crop.width === 1 && only.crop.height === 1;
    if (untouchedMp4) {
      await copyFile(first.path, path.join(temporaryDirectory, 'result.mp4'));
      await copyFile(path.join(temporaryDirectory, 'result.mp4'), destination, constants.COPYFILE_EXCL);
      return { backupPath: null };
    }
    for (const [index, segment] of input.segments.entries()) {
      const source = sources.get(segment.assetId)!;
      const crop = segment.crop;
      const width = even(source.width * crop.width);
      const height = even(source.height * crop.height);
      const x = Math.max(0, Math.min(source.width - width, Math.round(source.width * crop.x / 2) * 2));
      const y = Math.max(0, Math.min(source.height - height, Math.round(source.height * crop.y / 2) * 2));
      const part = path.join(temporaryDirectory, `part-${index}.mp4`);
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', String(segment.start), '-i', source.path];
      if (!source.hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
      args.push('-t', String(segment.end - segment.start), '-map', '0:v:0', '-map', source.hasAudio ? '0:a:0' : '1:a:0',
        '-vf', `crop=${width}:${height}:${x}:${y},scale=${targetWidth}:${targetHeight}:flags=lanczos,setsar=1`,
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-map_metadata', '0', '-movflags', '+faststart', '-y', part);
      await run(ffmpeg, args);
      parts.push(part);
    }
    const extension = input.mode === 'replace' ? path.extname(destination).toLowerCase() : '.mp4';
    const staged = path.join(temporaryDirectory, `result${extension}`);
    if (parts.length === 1 && extension === '.mp4') await rename(parts[0]!, staged);
    else {
      const list = path.join(temporaryDirectory, 'parts.txt');
      await writeFile(list, parts.map((_, index) => `file 'part-${index}.mp4'\n`).join(''));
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
