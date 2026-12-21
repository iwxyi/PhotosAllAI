export const videoSpeedMinimum = .125;
export const videoSpeedMaximum = 8;

type TimedClip = {
  assetId: string;
  kind?: 'image' | 'video' | undefined;
  start: number;
  end: number;
  speed?: number | undefined;
  speedChange?: 'auto' | 'smooth' | 'instant' | undefined;
  transition?: 'cut' | 'fade-black' | 'fade-white' | undefined;
};

export function videoClipTiming(clip: TimedClip, previous?: TimedClip) {
  const speed = clip.speed ?? 1;
  const sourceDuration = Math.max(0, clip.end - clip.start);
  const sourceSecondsPerSecond = 1 / speed;
  const previousSecondsPerSecond = 1 / (previous?.speed ?? 1);
  const canJoin = previous && previous.kind !== 'image' && clip.kind !== 'image';
  const continuousSource = canJoin && previous.assetId === clip.assetId && Math.abs(previous.end - clip.start) < .001
    && (!previous.transition || previous.transition === 'cut');
  const hasRamp = canJoin && Math.abs(previousSecondsPerSecond - sourceSecondsPerSecond) > .0001
    && (clip.speedChange === 'smooth' || (clip.speedChange === 'auto' && continuousSource));
  const average = (previousSecondsPerSecond + sourceSecondsPerSecond) / 2;
  const length = Math.min(sourceDuration / 2, .32 / average);
  const ramp = hasRamp && length > 0 ? {
    sourceDuration: length, duration: length * average, start: previousSecondsPerSecond,
    slope: (sourceSecondsPerSecond - previousSecondsPerSecond) / length
  } : undefined;
  const duration = (ramp?.duration ?? 0) + (sourceDuration - (ramp?.sourceDuration ?? 0)) * sourceSecondsPerSecond;
  return { speed, sourceDuration, duration, ramp };
}

type ClipTiming = ReturnType<typeof videoClipTiming>;

export function videoSourceToOutput(timing: ClipTiming, sourceTime: number): number {
  const { speed, sourceDuration, ramp } = timing;
  const time = Math.min(sourceDuration, Math.max(0, sourceTime));
  if (!ramp) return time / speed;
  if (time >= ramp.sourceDuration) return ramp.duration + (time - ramp.sourceDuration) / speed;
  return time * (ramp.start + time * ramp.slope / 2);
}

export function videoOutputToSource(timing: ClipTiming, outputTime: number): number {
  const { speed, duration, ramp } = timing;
  const time = Math.min(duration, Math.max(0, outputTime));
  if (!ramp) return time * speed;
  if (time >= ramp.duration) return ramp.sourceDuration + (time - ramp.duration) * speed;
  const inverseSpeed = Math.sqrt(ramp.start ** 2 + 2 * ramp.slope * time);
  return 2 * time / (ramp.start + inverseSpeed);
}

export function videoPlaybackRateAt(timing: ClipTiming, sourceTime: number): number {
  const { speed, ramp } = timing;
  if (!ramp || sourceTime >= ramp.sourceDuration) return speed;
  return 1 / (ramp.start + Math.max(0, sourceTime) * ramp.slope);
}
