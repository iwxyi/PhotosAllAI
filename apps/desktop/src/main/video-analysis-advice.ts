import { videoAdviceSchema, type VideoAdvice, type VideoHighlight, type VideoVisualAnalysis } from '@photoallisai/contracts';

export function reviewVideoAdvice(input: unknown, context: {
  duration: number;
  sampleTimes: number[];
  markers: VideoHighlight[];
  moments: VideoVisualAnalysis['moments'];
  localTrim: { start: number; end: number } | undefined;
  locale: 'zh-CN' | 'en-US';
}): VideoAdvice {
  const { duration, sampleTimes, markers, moments, localTrim, locale } = context;
  const nearbySample = (time: number) => time <= duration && sampleTimes.some((sample) => Math.abs(sample - time) < .4);
  const respectsSubject = (interval: { start: number; end: number }) =>
    interval.end <= duration + .001 && interval.end - interval.start >= .65
    && markers.every((marker) => marker.time > duration || (marker.time >= interval.start && marker.time <= interval.end))
    && moments.every((moment) => moment.start >= interval.start - .04 && moment.end <= interval.end + .04);

  const value = input && typeof input === 'object' ? input : {};
  const proposedTrim = 'trim' in value ? videoAdviceSchema.shape.trim.safeParse(value.trim).data : undefined;
  const proposedRotation = 'rotation' in value ? videoAdviceSchema.shape.rotation.safeParse(value.rotation).data : undefined;
  const other = 'other' in value && Array.isArray(value.other) ? value.other.slice(0, 8).flatMap((item) => {
    const result = videoAdviceSchema.shape.other.unwrap().element.safeParse(item);
    return result.success && nearbySample(result.data.time) ? [result.data] : [];
  }) : [];
  const result: VideoAdvice = { other };
  if (proposedTrim && respectsSubject(proposedTrim)
      && (proposedTrim.start >= .25 || proposedTrim.end <= duration - .25)
      && (proposedTrim.start < .25 || nearbySample(proposedTrim.start))
      && (proposedTrim.end > duration - .25 || nearbySample(proposedTrim.end))) {
    result.trim = { ...proposedTrim, end: Math.min(duration, proposedTrim.end), source: 'model' };
  } else if (localTrim && respectsSubject(localTrim)) {
    result.trim = { ...localTrim, source: 'local', reason: locale === 'zh-CN'
      ? '片头或片尾连续接近全黑，边缘有声时也已核对静音。请预览保留区间，确认这些黑场没有叙事作用。'
      : 'The leading or trailing frames are consistently near-black, with silence verified where audio exists. Preview the retained range to check the intended pacing.' };
  }
  if (proposedRotation) {
    const times = [...new Set(proposedRotation.evidenceTimes.filter(nearbySample))].sort((a, b) => a - b);
    if (times.length >= 2 && times.at(-1)! - times[0]! >= Math.min(.28, duration / 3)) {
      result.rotation = { ...proposedRotation, evidenceTimes: times };
    }
  }
  return result;
}
