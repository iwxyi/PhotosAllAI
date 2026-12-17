import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, mkdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { VideoEditInput } from '@photoallisai/contracts';
import { bundledVideoBinary } from './video-binaries';

type Source = {
  path: string; width: number; height: number; duration: number; hasAudio: boolean;
  pixelFormat: string | null; isImage: boolean; compatibleCopy: boolean; reorderedFrames: boolean; copySignature: string | null;
};
const ffmpeg = bundledVideoBinary('ffmpeg');
const ffprobe = bundledVideoBinary('ffprobe');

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
  const output = await run(ffprobe, ['-v', 'error', '-show_data_hash', 'sha256', '-show_entries',
    'format=duration:stream=codec_type,codec_name,width,height,pix_fmt,color_transfer,has_b_frames,time_base,extradata_hash',
    '-of', 'json', filePath]);
  const data = JSON.parse(output) as { format?: { duration?: string }; streams?: Array<{
    codec_type?: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string; color_transfer?: string; has_b_frames?: number;
    time_base?: string; extradata_hash?: string;
  }> };
  const video = data.streams?.find((stream) => stream.codec_type === 'video');
  const audio = data.streams?.find((stream) => stream.codec_type === 'audio');
  const duration = Number(data.format?.duration);
  if (!video?.width || !video.height || !Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频尺寸或时长');
  if (video.color_transfer === 'smpte2084' || video.color_transfer === 'arib-std-b67') throw new Error('当前导出尚不支持 HDR 视频，已保留原文件');
  return {
    path: filePath, width: video.width, height: video.height, duration, hasAudio: Boolean(audio), pixelFormat: video.pix_fmt ?? null,
    isImage: false, compatibleCopy: video.codec_name === 'h264' && video.pix_fmt === 'yuv420p' && (!audio || audio.codec_name === 'aac'),
    reorderedFrames: video.has_b_frames !== 0,
    copySignature: video.extradata_hash && (!audio || audio.extradata_hash)
      ? JSON.stringify([video.codec_name, video.time_base, video.extradata_hash, audio?.codec_name, audio?.time_base, audio?.extradata_hash]) : null,
  };
}

function even(value: number): number { return Math.max(2, Math.floor(value / 2) * 2); }
function evenUp(value: number): number { return Math.max(2, Math.ceil(value / 2) * 2); }

function isUnmodifiedFrame(segment: VideoEditInput['segments'][number]): boolean {
  const { crop, transform } = segment;
  return crop.x === 0 && crop.y === 0 && crop.width === 1 && crop.height === 1
    && (!transform || transform.scale === 1 && transform.x === 0 && transform.y === 0);
}

async function startsOnKeyframe(sourcePath: string, start: number): Promise<boolean> {
  if (start === 0) return true;
  const output = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', `${start}%+#1`,
    '-show_entries', 'packet=pts_time,flags', '-of', 'json', sourcePath]);
  const packet = (JSON.parse(output) as { packets?: Array<{ pts_time?: string; flags?: string }> }).packets?.[0];
  return Boolean(packet?.flags?.includes('K') && Math.abs(Number(packet.pts_time) - start) < .001);
}

async function publishNewVideo(staged: string, destination: string): Promise<void> {
  try {
    // The completed file and destination share a directory tree. Linking publishes it without copying its contents.
    await link(staged, destination);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw new Error('目标文件已存在，请选择其他文件名');
    if (!['EPERM', 'EACCES', 'EXDEV', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK'].includes(code ?? '')) throw error;
    await copyFile(staged, destination, constants.COPYFILE_EXCL);
  }
}

export async function exportVideoEdit(input: VideoEditInput, resolve: (assetId: string) => string | null, destination: string): Promise<{ backupPath: string | null }> {
  const lossless = input.mode === 'new' && input.encoding !== 'h264';
  if (input.mode === 'new' && await stat(destination).then(() => true, () => false)) throw new Error('目标文件已存在，请选择其他文件名');
  const sources = new Map<string, Source>();
  const sourceSegments = new Map<string, VideoEditInput['segments'][number]>();
  for (const segment of input.segments) {
    if (!sourceSegments.has(segment.assetId)) sourceSegments.set(segment.assetId, segment);
  }
  const uniqueSegments = [...sourceSegments.values()];
  for (let offset = 0; offset < uniqueSegments.length; offset += 4) {
    await Promise.all(uniqueSegments.slice(offset, offset + 4).map(async (segment) => {
      const sourcePath = resolve(segment.assetId);
      if (!sourcePath) throw new Error('片段文件已不可用');
      if (segment.kind === 'image') {
        const metadata = await sharp(sourcePath).metadata();
        const rotated = metadata.orientation && metadata.orientation >= 5 && metadata.orientation <= 8;
        const width = rotated ? metadata.height : metadata.width;
        const height = rotated ? metadata.width : metadata.height;
        if (!width || !height) throw new Error('无法读取图片尺寸');
        sources.set(segment.assetId, {
          path: sourcePath, width, height, duration: Infinity, hasAudio: false,
          pixelFormat: null, isImage: true, compatibleCopy: false, reorderedFrames: false, copySignature: null,
        });
      } else sources.set(segment.assetId, await probe(sourcePath));
    }));
  }
  for (const [index, segment] of input.segments.entries()) {
    const source = sources.get(segment.assetId)!;
    if (!source.isImage && (segment.start >= source.duration || segment.end > source.duration + .1)) throw new Error(`片段 ${index + 1} 超出视频时长`);
  }
  if (input.mode === 'replace' && (sources.size !== 1 || input.segments[0]?.assetId !== input.segments.at(-1)?.assetId)) throw new Error('仅单一来源视频可替换原文件');
  const first = sources.get(input.segments[0]!.assetId)!;
  const canvasAspect = input.canvasAspect ?? first.width / first.height;
  const unchangedGeometry = Math.abs(canvasAspect - first.width / first.height) < .000001
    && input.segments.every((segment) => {
      const source = sources.get(segment.assetId)!;
      return source.width === first.width && source.height === first.height && isUnmodifiedFrame(segment);
    });
  const timeOnly = unchangedGeometry && [...sources.values()].every((source) => !source.isImage);
  const segments: VideoEditInput['segments'] = [];
  for (const segment of input.segments) {
    const previous = segments.at(-1);
    if (timeOnly && previous?.assetId === segment.assetId && Math.abs(previous.end - segment.start) < 1e-9) {
      segments[segments.length - 1] = { ...previous, end: segment.end };
    } else segments.push(segment);
  }
  const firstSegment = segments[0]!;
  const firstTransform = firstSegment.transform ?? { scale: 1, x: 0, y: 0 };
  const singleCrop = segments.length === 1 && input.canvasAspect === undefined
    && firstTransform.x === 0 && firstTransform.y === 0;
  const firstCropWidth = even(first.width * firstSegment.crop.width);
  const firstCropHeight = even(first.height * firstSegment.crop.height);
  const targetWidth = singleCrop ? even(firstCropWidth * firstTransform.scale)
    : canvasAspect > first.width / first.height ? evenUp(first.height * canvasAspect) : even(first.width);
  const targetHeight = singleCrop ? even(firstCropHeight * firstTransform.scale)
    : canvasAspect > first.width / first.height ? even(first.height) : evenUp(first.width / canvasAspect);
  // Use the same slice layout for all parts that will be concatenated.
  const losslessVideoArgs = ['-c:v', 'ffv1', '-level', '3',
    ...(targetWidth * targetHeight >= 1920 * 1080 ? ['-slices', '16'] : [])];
  const compatibleVideoArgs = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p'];
  const extension = lossless ? '.mkv' : input.mode === 'replace' && path.extname(destination).toLowerCase() === '.mov' ? '.mov' : '.mp4';
  const fastStart = lossless ? [] : ['-movflags', '+faststart'];
  const directory = path.dirname(destination);
  const only = segments.length === 1 ? firstSegment : undefined;
  const untouchedMp4 = !lossless && input.mode === 'new' && only && path.extname(first.path).toLowerCase() === '.mp4'
    && only.start === 0 && only.end >= first.duration - .05
    && Math.abs(canvasAspect - first.width / first.height) < .001
    && isUnmodifiedFrame(only);
  if (untouchedMp4) {
    // Make an independent file so editing the output in another app cannot change the source.
    await copyFile(first.path, destination, constants.COPYFILE_EXCL);
    return { backupPath: null };
  }
  const temporaryDirectory = path.join(directory, `.photoallisai-video-${randomUUID()}`);
  await mkdir(temporaryDirectory);
  const parts: string[] = [];
  try {
    // A stream-copy cut can keep extra frames when decode order differs from presentation order.
    const sameStreams = sources.size === 1 || (first.copySignature !== null
      && [...sources.values()].every((source) => source.copySignature === first.copySignature));
    const compatibleCopy = lossless || segments.every((segment) => {
      const source = sources.get(segment.assetId)!;
      return source.compatibleCopy && (!source.reorderedFrames || segment.end >= source.duration - .001);
    });
    let streamCopy = timeOnly && sameStreams && compatibleCopy;
    if (streamCopy) {
      const starts = new Map<string, Set<number>>();
      for (const segment of segments) {
        const sourcePath = sources.get(segment.assetId)!.path;
        const times = starts.get(sourcePath) ?? new Set<number>();
        times.add(segment.start);
        starts.set(sourcePath, times);
      }
      const cuts = [...starts].flatMap(([sourcePath, times]) => [...times].map((start) => ({ sourcePath, start })));
      for (let offset = 0; streamCopy && offset < cuts.length; offset += 4) {
        streamCopy = (await Promise.all(cuts.slice(offset, offset + 4).map(({ sourcePath, start }) => startsOnKeyframe(sourcePath, start)))).every(Boolean);
      }
    }
    const preparedImages = new Map<string, string>();
    const finalPartFlags = only ? fastStart : [];
    const encodeTimeOnly = timeOnly && (lossless || (first.width % 2 === 0 && first.height % 2 === 0
      && (only || sources.size === 1 && first.hasAudio)));
    for (const [index, segment] of segments.entries()) {
      const source = sources.get(segment.assetId)!;
      const crop = segment.crop;
      const transform = segment.transform ?? { scale: 1, x: 0, y: 0 };
      let imagePath = preparedImages.get(source.path);
      if (source.isImage && !imagePath) {
        imagePath = path.join(temporaryDirectory, `image-${index}.png`);
        await sharp(source.path).rotate().png({ compressionLevel: 1 }).toFile(imagePath);
        preparedImages.set(source.path, imagePath);
      }
      const inputArgs = imagePath ? ['-framerate', '30', '-i', imagePath] : ['-ss', String(segment.start), '-i', source.path];
      // Decode and transform a still once, then repeat the resulting frame at the project frame rate.
      const repeatFrame = imagePath ? ',loop=loop=-1:size=1:start=0,setpts=N/(30*TB)' : '';
      const part = path.join(temporaryDirectory, `part-${index}${extension}`);
      if (streamCopy) {
        await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...inputArgs,
          '-t', String(segment.end - segment.start), '-map', '0:v:0', '-map', '0:a:0?',
          '-c', 'copy', '-map_metadata', '0', ...finalPartFlags, '-y', part]);
        parts.push(part);
        continue;
      }
      if (encodeTimeOnly) {
        await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...inputArgs,
          '-t', String(segment.end - segment.start), '-map', '0:v:0', '-map', '0:a:0?',
          ...(lossless ? [...losslessVideoArgs, ...(source.pixelFormat ? ['-pix_fmt', source.pixelFormat] : [])]
            : compatibleVideoArgs),
          ...(lossless ? ['-c:a', 'pcm_s24le'] : ['-c:a', 'aac', '-b:a', '192k', ...(only ? [] : ['-ar', '48000', '-ac', '2'])]),
          '-map_metadata', '0', ...finalPartFlags, '-y', part]);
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
        const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...inputArgs];
        if (source.isImage) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
        args.push('-t', String(segment.end - segment.start), '-map', '0:v:0', '-map', source.isImage ? '1:a:0' : '0:a:0?',
          '-vf', `crop=${width}:${height}:${x}:${y}${transform.scale === 1 ? '' : `,scale=${outputWidth}:${outputHeight}:flags=lanczos`},setsar=1${repeatFrame}`);
        args.push(...(lossless ? [...losslessVideoArgs, ...(source.pixelFormat ? ['-pix_fmt', source.pixelFormat] : [])] : compatibleVideoArgs),
          '-c:a', lossless ? 'pcm_s24le' : 'aac', ...(lossless ? [] : ['-b:a', '192k']), '-map_metadata', '0', ...finalPartFlags, '-y', part);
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
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...inputArgs];
      if (!source.hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
      args.push('-t', String(segment.end - segment.start), '-map', '[vout]', '-map', source.hasAudio ? '0:a:0' : '1:a:0',
        '-filter_complex', `color=c=black:s=${targetWidth}x${targetHeight}:r=30:d=${imagePath ? 1 : segment.end - segment.start}[bg];[0:v:0]crop=${width}:${height}:${x}:${y},scale=${outputWidth}:${outputHeight}:flags=lanczos[fg];[bg][fg]overlay=${outputX}:${outputY}:shortest=1:format=auto,setsar=1,format=${lossless ? 'yuv444p' : 'yuv420p'}${repeatFrame}[vout]`,
        ...(lossless ? [...losslessVideoArgs, '-pix_fmt', 'yuv444p'] : compatibleVideoArgs),
        '-c:a', lossless ? 'pcm_s24le' : 'aac', ...(lossless ? [] : ['-b:a', '192k', '-ar', '48000', '-ac', '2']),
        '-map_metadata', '0', ...finalPartFlags, '-y', part);
      await run(ffmpeg, args);
      parts.push(part);
    }
    const singlePart = parts.length === 1 ? parts[0] : undefined;
    const staged = singlePart ?? path.join(temporaryDirectory, `result${extension}`);
    if (!singlePart) {
      const list = path.join(temporaryDirectory, 'parts.txt');
      await writeFile(list, parts.map((part) => `file '${path.basename(part)}'\n`).join(''));
      await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'concat', '-safe', '0', '-i', list,
        '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', ...fastStart, '-y', staged]);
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
    } else await publishNewVideo(staged, destination);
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
