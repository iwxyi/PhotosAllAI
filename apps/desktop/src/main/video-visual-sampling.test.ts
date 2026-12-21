import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { runFilmMedia } from './auto-film-media';
import { sampleRoughCut, sampleVideoForAnalysis } from './video-visual-sampling';

it('includes atmosphere, a single-frame local flash and a separate user-marked moment', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'photoallisai-temporal-scan-'));
  try {
    const video = join(folder, 'flash.mp4');
    await runFilmMedia('ffmpeg', ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=60:d=4',
      '-vf', "drawbox=x=160:y=80:w=12:h=12:color=white:t=fill:enable='eq(n,37)',setpts='if(gte(N,20),PTS+0.4/TB,PTS)'", '-vsync', 'vfr', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
    const sample = await sampleVideoForAnalysis(video, [{ id: '0c611cfb-a8bb-4cdd-89a0-d9368739636a', time: 3 }], new AbortController().signal);
    const flash = sample.sheets.find((sheet) => sheet.purpose.startsWith('transient candidate'));
    expect(flash?.frames.some((time) => Math.abs(time - (37 / 60 + .4)) < .012)).toBe(true);
    expect(sample.sheets[0]?.purpose).toBe('overview of shots and atmosphere');
    expect(sample.evidence.nativeFrames).toBe(240);
    expect(sample.evidence.cuts).toEqual([]);
    expect(sample.sheets.find((sheet) => sheet.purpose.startsWith('user marked'))?.frames).toContain(3);
    expect(sample.duration).toBeCloseTo(4.4, 1);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}, 20_000);

it('distinguishes a persistent cut from a flash and limits automatic edge advice to verified quiet black', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'photoallisai-cut-scan-'));
  try {
    const path = join(folder, 'cut.mp4');
    await runFilmMedia('ffmpeg', ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=24:d=3',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-vf', "drawbox=w=iw:h=ih:color=white:t=fill:enable='between(t,0.75,2.25)'",
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', path]);
    const sample = await sampleVideoForAnalysis(path, [], new AbortController().signal);
    expect(sample.evidence.transientCandidates).toEqual([]);
    expect(sample.evidence.cuts.some((time) => Math.abs(time - .75) < .06)).toBe(true);
    expect(sample.evidence.silence[0]).toMatchObject({ start: 0, end: 3 });
    expect(sample.localTrim?.start).toBeCloseTo(.75, 1);
    expect(sample.localTrim?.end).toBeCloseTo(2.3, 1);
    const rough = await sampleRoughCut(path, [], [], new AbortController().signal);
    const opening = rough.sheets.find(({ purpose }) => purpose === 'opening')!;
    const cuts = rough.sheets.find(({ purpose }) => purpose === 'around edit boundaries')!;
    expect(opening.frames).toEqual([0, .18, .4, .75, 1.25, 2.1]);
    expect(await sharp(opening.jpeg).metadata()).toMatchObject({ width: 960, height: 810 });
    expect(cuts.frames).toHaveLength(4);
    expect(await sharp(cuts.jpeg).metadata()).toMatchObject({ width: 640, height: 360 });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}, 20_000);
