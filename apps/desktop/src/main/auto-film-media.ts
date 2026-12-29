import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { bundledVideoBinary } from './video-binaries';

const exec = promisify(execFile);

export async function runFilmMedia(binary: 'ffmpeg' | 'ffprobe', args: string[], signal?: AbortSignal): Promise<Buffer> {
  const { stdout } = await exec(bundledVideoBinary(binary), args, {
    signal, encoding: 'buffer', maxBuffer: 4 * 1024 * 1024, timeout: 45_000, windowsHide: true
  });
  return stdout;
}

export async function readFilmVideo(path: string, signal?: AbortSignal): Promise<{ duration: number; timelineEnd: number; hasAudio: boolean; audioOffset: number; displayRotation: number | null }> {
  const data = await runFilmMedia('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], signal);
  const parsed = z.object({
    streams: z.array(z.object({ codec_type: z.string(), duration: z.string().optional(), start_time: z.string().optional(),
      tags: z.object({ rotate: z.coerce.number().optional() }).optional(),
      side_data_list: z.array(z.object({ rotation: z.number().optional() })).optional() })),
    format: z.object({ duration: z.string().optional(), start_time: z.string().optional() })
  }).parse(JSON.parse(data.toString()));
  const video = parsed.streams.find((stream) => stream.codec_type === 'video');
  if (!video) throw new Error('素材没有视频流');
  const audio = parsed.streams.find((stream) => stream.codec_type === 'audio');
  const offset = Number(audio?.start_time ?? 0) - Number(video.start_time ?? 0);
  const rotation = video.side_data_list?.find((entry) => entry.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? null;
  const duration = z.number().positive().parse(Number(video.duration ?? parsed.format.duration));
  const leadIn = Number(video.start_time) - Number(parsed.format.start_time);
  // The editor uses container-relative seek times. A delayed video track's
  // duration excludes the lead-in, while its final frame still follows it.
  const timelineEnd = video.duration && Number.isFinite(leadIn) ? duration + Math.max(0, leadIn) : duration;
  return {
    duration, timelineEnd,
    hasAudio: Boolean(audio), audioOffset: Number.isFinite(offset) ? offset : 0, displayRotation: rotation
  };
}

export async function readFilmSilence(path: string, duration: number, offset: number, signal: AbortSignal): Promise<Array<{ start: number; end: number }>> {
  const { stderr } = await exec(bundledVideoBinary('ffmpeg'), ['-nostdin', '-hide_banner', '-v', 'info', '-i', path,
    '-map', '0:a:0', '-af', 'asetpts=PTS-STARTPTS,silencedetect=noise=-48dB:d=0.45', '-f', 'null', '-'],
  { signal, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, timeout: Math.max(45_000, Math.min(240_000, duration * 300)), windowsHide: true });
  const intervals = [];
  let start: number | undefined;
  for (const match of stderr.matchAll(/silence_(start|end):\s*([\d.eE+-]+)/gu)) {
    const time = Math.max(0, Math.min(duration, Number(match[2]) + offset));
    if (match[1] === 'start') start = time;
    else if (start !== undefined) {
      if (time > start) intervals.push({ start, end: time });
      start = undefined;
    }
  }
  return intervals;
}
