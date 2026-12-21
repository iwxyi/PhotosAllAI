import sharp from 'sharp';
import type { VideoHighlight, VideoVisualAnalysis } from '@photoallisai/contracts';
import { readFilmSilence, readFilmVideo, runFilmMedia } from './auto-film-media';
import { scanVideoFrames } from './video-temporal-evidence';

export const VIDEO_ANALYSIS_VERSION = 2;

function spread<T>(items: T[], limit: number): T[] {
  if (items.length <= limit) return items;
  return Array.from({ length: limit }, (_, i) => items[Math.round(i * (items.length - 1) / (limit - 1))]!);
}

function validTimes(times: number[], duration: number): number[] {
  return [...new Set(times.map((value) => Number(Math.min(duration, Math.max(0, value)).toFixed(4))))].sort((a, b) => a - b);
}

async function sheet(path: string, frames: number[], signal: AbortSignal, detail: boolean): Promise<Buffer> {
  const preferred = detail ? 2 : 3;
  const choices = Array.from({ length: Math.min(4, frames.length) }, (_, index) => index + 1);
  const columns = choices.filter((width) => Math.abs(width - Math.ceil(frames.length / width)) <= 2)
    .sort((left, right) => left * Math.ceil(frames.length / left) - right * Math.ceil(frames.length / right)
      || Math.abs(left - preferred) - Math.abs(right - preferred))[0] ?? frames.length;
  const rows = Math.ceil(frames.length / columns);
  const frameWidth = detail ? 480 : 320;
  const frameHeight = detail ? 270 : 180;
  const images = [];
  for (const [index, seconds] of frames.entries()) {
    const frame = await runFilmMedia('ffmpeg', ['-nostdin', '-v', 'error', '-ss', String(Math.max(0, seconds - .001)), '-i', path,
      '-frames:v', '1', '-vf', `scale=${frameWidth}:${frameHeight}:force_original_aspect_ratio=decrease,pad=${frameWidth}:${frameHeight}:(ow-iw)/2:(oh-ih)/2:black`,
      '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'], signal);
    if (!frame.length) continue;
    const row = Math.floor(index / columns);
    const occupied = Math.min(columns, frames.length - row * columns);
    const inset = (columns - occupied) * frameWidth / 2;
    images.push({ input: frame, left: inset + (index % columns) * frameWidth, top: row * frameHeight });
  }
  if (!images.length) throw new Error('VIDEO_FRAME_SAMPLE_FAILED');
  return sharp({ create: { width: columns * frameWidth, height: rows * frameHeight, channels: 3, background: '#52555b' } })
    .composite(images).jpeg({ quality: 83 }).toBuffer();
}

export async function sampleVideoReview(path: string, start: number, end: number, duration: number, signal: AbortSignal) {
  const last = Math.max(start, Math.min(end, duration - .05));
  const frames = validTimes(Array.from({ length: 9 }, (_, index) => start + (last - start) * index / 8), last);
  const jpeg = await sheet(path, frames, signal, true);
  return { frames, jpeg };
}

export async function sampleRoughCut(path: string, cuts: number[], checkTimes: number[], signal: AbortSignal) {
  const { duration } = await readFilmVideo(path, signal);
  const last = Math.max(0, duration - .05);
  const scan = await scanVideoFrames(path, duration, signal).catch(() => { signal.throwIfAborted(); return undefined; });
  const boundaries = (scan?.cuts.length ? scan.cuts : cuts).filter((time) => time > .1 && time < last);
  const groups = [
    { purpose: 'opening', frames: validTimes([0, .18, .4, .75, 1.25, 2.1].map((time) => Math.min(time, last)), last) },
    { purpose: 'story progression and ending', frames: validTimes([.15, .3, .45, .6, .78, 1].map((fraction) => fraction * last), last) },
    { purpose: 'around edit boundaries', frames: validTimes(spread(boundaries, 3)
      .flatMap((time) => [time - .16, time + .16]), last) },
    { purpose: 'around previously flagged moments', frames: validTimes(spread(checkTimes.filter((time) => time > .1 && time < last), 3)
      .flatMap((time) => [time - .23, time + .23]), last) }
  ];
  const sheets = [];
  for (const group of groups) {
    if (group.frames.length) sheets.push({ ...group, jpeg: await sheet(path, group.frames, signal, group.purpose === 'opening') });
  }
  return { duration, sheets };
}

export async function sampleVideoForAnalysis(path: string, markers: VideoHighlight[], signal: AbortSignal) {
  const { duration, hasAudio, audioOffset, displayRotation } = await readFilmVideo(path, signal);
  const [scan, silence] = await Promise.all([
    scanVideoFrames(path, duration, signal).catch((error: unknown) => {
      signal.throwIfAborted();
      console.warn('[video analysis] Native frame scan unavailable', error instanceof Error ? error.message : error);
      return undefined;
    }),
    hasAudio ? readFilmSilence(path, duration, audioOffset, signal).catch((error: unknown) => {
      signal.throwIfAborted();
      console.warn('[video analysis] Silence analysis unavailable', error instanceof Error ? error.message : error);
      return [];
    }) : Promise.resolve([])
  ]);
  const last = scan?.lastTime ?? Math.max(0, duration - .08);
  const bounds = [0, ...(scan?.cuts ?? []).filter((time) => time > 0 && time < last), last];
  const sceneCenters = bounds.slice(0, -1).map((start, index) => (start + bounds[index + 1]!) / 2);
  const count = Math.min(8, Math.max(3, Math.ceil(duration / 3)));
  const overview = sceneCenters.length > 1 ? spread(sceneCenters, 8)
    : Array.from({ length: count }, (_, index) => ((index + .36) / count) * last);
  const included = markers.filter((marker) => marker.time <= duration);
  const isNearMarker = (time: number) => included.some((marker) => Math.abs(marker.time - time) < .25);
  const transients = (scan?.transients ?? []).filter((time) => !isNearMarker(time));
  const groups = [
    { purpose: 'overview of shots and atmosphere', frames: validTimes(overview, last) },
    { purpose: 'opening and closing evidence for edit points and orientation', frames: validTimes([
      0, .2, .55, 1.1, last - 1.1, last - .55, last - .2, last
    ], last) },
    ...spread(included, 3).map(({ time }) => ({
      purpose: `user marked moment at ${time} seconds`,
      frames: validTimes([time - .75, time - .18, time, time + .18, time + .75], last)
    })),
    ...spread(transients, 3).map((time) => ({
      purpose: `transient candidate at native presentation time ${time} seconds; distinguish a tiny flash, a reflection or a short gesture from noise`,
      frames: validTimes([time - .17, time - .043, time, time + .043, time + .17], last)
    })),
    ...spread((scan?.activity ?? []).filter((time) => !isNearMarker(time) && !transients.some((candidate) => Math.abs(time - candidate) < .4)), 2).map((time) => ({
      purpose: `localized activity at ${time} seconds; look for subtle movement and reaction`,
      frames: validTimes([time - .22, time - .07, time, time + .12, time + .38], last)
    }))
  ];
  const sheets = [];
  for (const [index, group] of groups.entries()) sheets.push({ ...group, jpeg: await sheet(path, group.frames, signal, index > 0) });
  const evidence: NonNullable<VideoVisualAnalysis['evidence']> = {
    nativeFrames: scan?.frames ?? 0,
    cuts: scan?.cuts ?? [],
    transientCandidates: scan?.transients ?? [],
    silence: silence.length <= 12 ? silence : [...silence.slice(0, 6), ...silence.slice(-6)],
    displayRotation
  };
  // A quiet black edge is stronger evidence than darkness or silence on its own.
  const provenEdges = (scan?.blackEdges ?? []).filter((edge) =>
    !hasAudio || silence.some((quiet) => quiet.start <= edge.start + .05 && quiet.end >= edge.end - .05));
  const start = provenEdges.find((edge) => edge.start === 0)?.end ?? 0;
  const end = provenEdges.find((edge) => edge.end === duration)?.start ?? duration;
  return {
    duration, hasAudio, evidence, sheets, sampleTimes: validTimes(groups.flatMap((group) => group.frames), last),
    localTrim: start > 0 || end < duration ? { start, end } : undefined
  };
}
