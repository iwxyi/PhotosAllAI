const outputCount = /(?:生成|输出|出图)\s*(\d{1,3}|[一二两三四五六七八九十])\s*张/u;
const outputRatio = /(?:宽高比|纵横比|比例)\s*[：:]?\s*(\d{1,2}\s*[:：]\s*\d{1,2})|[，,；;\s](\d{1,2}\s*[:：]\s*\d{1,2})\s*[。.!！]?\s*$/u;
const chineseCounts = '一二三四五六七八九十';

export function readGenerationIntent(prompt: string): { count?: number; aspectRatio?: string; varyPose: boolean; samePerson: boolean } {
  const countText = outputCount.exec(prompt)?.[1];
  const count = countText === '两' ? 2 : countText ? Number(countText) || chineseCounts.indexOf(countText) + 1 : 0;
  const ratio = outputRatio.exec(prompt);
  const aspectRatio = (ratio?.[1] ?? ratio?.[2])?.replace(/\s/gu, '').replace('：', ':');
  return {
    ...(count > 0 ? { count } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
    samePerson: /(?:同一(?:位|个)?(?:人|人物|模特)|同脸|保持(?:同一张)?(?:人脸|面容|人物身份)(?:一致|不变)?)/u.test(prompt),
    varyPose: /(?:不同|各异|多种|变化)(?:的)?(?:动作|姿势|姿态)|(?:动作|姿势|姿态)(?:各异|不同|变化)/u.test(prompt)
  };
}

export function composeShotPrompt(prompt: string, pose: string, hasCharacterReference: boolean): string {
  const description = prompt
    .split('\n')
    .map((line) => line.replace(new RegExp(outputCount.source, 'gu'), '').replace(outputRatio, ''))
    .join('\n')
    .trim();
  return [
    description,
    '本任务只输出一张独立照片。',
    pose.trim() && `这张照片的动作：${pose.trim()}`,
    hasCharacterReference && '以人物参考图为准，保持同一位人物的面容、发型和服装，按本张的动作要求重新构图。'
  ].filter(Boolean).join('\n\n');
}
