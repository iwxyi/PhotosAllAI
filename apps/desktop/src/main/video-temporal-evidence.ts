import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { bundledVideoBinary } from './video-binaries';

const width = 160;
const height = 96;
const frameBytes = width * height;
const tileSize = 16;
const tileCols = width / tileSize;
const tileRows = height / tileSize;

type FrameChange = { global: number; local: number; changedTiles: number };
type Peak = { time: number; score: number; kind: 'transient' | 'activity' | 'cut' };
type Frame = { time: number; pixels: Buffer };
type Interval = { start: number; end: number };

function compareFrames(previous: Buffer, current: Buffer): FrameChange {
  const squares = new Float64Array(tileCols * tileRows);
  let sum = 0;
  for (let y = 0; y < height; y++) {
    const tileRow = (y >> 4) * tileCols;
    const pixelRow = y * width;
    for (let x = 0; x < width; x++) {
      const delta = Math.abs(previous[pixelRow + x]! - current[pixelRow + x]!);
      if (delta < 7) continue;
      sum += delta;
      squares[tileRow + (x >> 4)]! += delta * delta;
    }
  }
  let local = 0;
  let changedTiles = 0;
  for (const tile of squares) {
    const magnitude = Math.sqrt(tile / (tileSize * tileSize));
    local = Math.max(local, magnitude);
    if (magnitude > 22) changedTiles++;
  }
  return { global: sum / frameBytes, local, changedTiles: changedTiles / squares.length };
}

function nearBlack(frame: Buffer): boolean {
  let bright = 0;
  for (let i = 0; i < frame.length; i += 3) {
    if (frame[i]! > 22 && ++bright > frame.length / 600) return false;
  }
  return true;
}

function bestSeparated(peaks: Peak[], count: number, minimumSpacing: number): Peak[] {
  const selected: Peak[] = [];
  for (const peak of peaks.sort((a, b) => b.score - a.score)) {
    if (selected.some((previous) => Math.abs(previous.time - peak.time) < minimumSpacing)) continue;
    selected.push(peak);
    if (selected.length === count) break;
  }
  return selected.sort((a, b) => a.time - b.time);
}

export async function scanVideoFrames(path: string, duration: number, signal: AbortSignal) {
  const child = spawn(bundledVideoBinary('ffmpeg'), ['-nostdin', '-v', 'info', '-i', path, '-map', '0:v:0', '-an', '-sn',
    '-vf', `setpts=PTS-STARTPTS,scale=${width}:${height},format=gray,showinfo`, '-vsync', '0', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'],
  { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, signal });
  const lines = createInterface({ input: child.stderr });
  const pixels: Buffer[] = [];
  const times: number[] = [];
  const cutPeaks = new Map<number, Peak>();
  const transientPeaks = new Map<number, Peak>();
  const activityPeaks = new Map<number, Peak>();
  let previous: Frame | undefined;
  let middle: Frame | undefined;
  let before: FrameChange | undefined;
  let background = 0;
  let frames = 0;
  let firstLight: number | undefined;
  let lastLight = 0;
  let tailDark: number | undefined;
  let lastTime = 0;
  let incomplete: Buffer = Buffer.alloc(0);
  let scanError: Error | undefined;
  const completion = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve(undefined) : reject(new Error('VIDEO_NATIVE_TIMESTAMP_SCAN_FAILED')));
  });
  void completion.catch(() => undefined);

  const remember = (pool: Map<number, Peak>, peak: Peak) => {
    const bucket = Math.floor(peak.time / Math.max(1, duration / 400));
    if (peak.score > (pool.get(bucket)?.score ?? 0)) pool.set(bucket, peak);
  };
  const observe = (frame: Frame) => {
    frames++;
    lastTime = frame.time;
    if (!nearBlack(frame.pixels)) {
      firstLight ??= frame.time;
      lastLight = frame.time;
      tailDark = undefined;
    } else if (firstLight !== undefined) tailDark ??= frame.time;
    if (middle) {
      const after = compareFrames(middle.pixels, frame.pixels);
      if (previous && before) {
        const threeFrameImpulse = Math.min(before.local, after.local);
        if (threeFrameImpulse > 12 && threeFrameImpulse > Math.max(before.global, after.global) * 1.8) {
          const outer = compareFrames(previous.pixels, frame.pixels);
          if (outer.local < threeFrameImpulse * .55) remember(transientPeaks, {
            time: middle.time, score: threeFrameImpulse - outer.local, kind: 'transient'
          });
        }
        if (before.global >= 13 && before.changedTiles >= .45 && before.global > Math.max(7, background) * 2.2 &&
            after.global < before.global * .62) {
          remember(cutPeaks, { time: middle.time, score: before.global / Math.max(5, background), kind: 'cut' });
        } else if (before.local >= 17) {
          remember(activityPeaks, {
            time: middle.time, score: Math.max(0, before.local - before.global * 1.4), kind: 'activity'
          });
        }
        background = background * .94 + Math.min(before.global, Math.max(8, background * 2)) * .06;
      }
      before = after;
    }
    previous = middle;
    middle = frame;
  };
  const consume = () => {
    while (pixels.length && times.length) observe({ time: times.shift()!, pixels: pixels.shift()! });
    // A corrupt or unsupported log must not let a native-frame queue hold the whole video.
    if (pixels.length > 240 || times.length > 240) {
      scanError = new Error('VIDEO_FRAME_TIMESTAMPS_OUT_OF_SYNC');
      child.kill();
    }
  };
  lines.on('line', (line) => {
    const match = /\bn:\s*\d+\s+pts:\s*-?\d+\s+pts_time:(-?[\deE.+-]+)/u.exec(line);
    if (!match) return;
    times.push(Math.max(0, Number(match[1])));
    consume();
  });
  try {
    for await (const chunk of child.stdout) {
      signal.throwIfAborted();
      if (scanError) throw scanError;
      const data = incomplete.length ? Buffer.concat([incomplete, chunk as Buffer]) : chunk as Buffer;
      let offset = 0;
      for (; offset + frameBytes <= data.length; offset += frameBytes) {
        pixels.push(data.subarray(offset, offset + frameBytes));
        consume();
      }
      incomplete = data.subarray(offset);
    }
    await completion;
    if (pixels.length || times.length || incomplete.length || !frames) throw new Error('VIDEO_FRAME_TIMESTAMPS_OUT_OF_SYNC');
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }

  const blackEdges: Interval[] = [];
  if (firstLight !== undefined && lastLight - firstLight >= .7) {
    if (firstLight >= .42) blackEdges.push({ start: 0, end: firstLight });
    if (tailDark !== undefined && lastTime - tailDark >= .4) blackEdges.push({ start: tailDark, end: duration });
  }
  return {
    frames, lastTime, blackEdges,
    cuts: bestSeparated([...cutPeaks.values()], 24, .35).map(({ time }) => time),
    transients: bestSeparated([...transientPeaks.values()], 12, .45).map(({ time }) => time),
    activity: bestSeparated([...activityPeaks.values()], 6, 1.1).map(({ time }) => time)
  };
}
