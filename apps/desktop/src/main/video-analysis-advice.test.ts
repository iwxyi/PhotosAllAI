import { expect, it } from 'vitest';
import { reviewVideoAdvice } from './video-analysis-advice';

it('keeps manual highlights and observed moments outside the scope of trim suggestions', () => {
  const context = {
    duration: 10, sampleTimes: [0, 1, 2, 7, 9],
    markers: [{ id: 'f740d368-1411-4c39-980a-f9229b61de6a', time: 1 }],
    moments: [{ start: 7, end: 9, kind: 'atmosphere' as const, description: '风吹动树叶' }],
    localTrim: { start: .6, end: 9.5 }, locale: 'zh-CN' as const
  };
  const advice = reviewVideoAdvice({
    trim: { start: 2, end: 7, reason: '收紧节奏' },
    rotation: { clockwiseDegrees: -3, evidenceTimes: [1, 1], reason: '地平线倾斜' },
    other: [{ kind: 'reframe', time: 2, reason: '给主体留空间' }, { kind: 'audio', time: 6, reason: '未观察到的区间' }]
  }, context);
  expect(advice.trim).toMatchObject({ ...context.localTrim, source: 'local' });
  expect(advice.rotation).toBeUndefined();
  expect(advice.other).toHaveLength(1);
});
