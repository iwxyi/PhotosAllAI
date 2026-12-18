import { useEffect, useState } from 'react';
import { generationResultSchema, type GenerationResult, type PhotoDevelopRequest, type ProviderProfile } from '@photoallisai/contracts';

const taskErrors: Record<string, string> = {
  GENERATION_MASK_SOURCE_CHANGED: '来源照片发生变化，请重新打开并提交。',
  GENERATION_MASK_REQUIRES_FOREGROUND_AND_BACKGROUND: '请保留一部分可编辑范围和一部分保护范围。',
  GENERATION_MASK_ASPECT_MISMATCH: '生成图的宽高比与底图不符，本次结果未保存。',
  GENERATION_MASK_PROTECTION_FAILED: '保护区核对失败，本次结果未保存。'
};

export function DevelopBackground({ request, onShowResult }: {
  request: PhotoDevelopRequest & { maskId: string };
  onShowResult: (result: GenerationResult) => void;
}) {
  const [open, setOpen] = useState(false);
  const [profiles, setProfiles] = useState<ProviderProfile[]>();
  const [profileId, setProfileId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [protectMask, setProtectMask] = useState(true);
  const [taskId, setTaskId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<GenerationResult>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    void window.desktopApi.listProviderProfiles().then((items) => {
      if (active) setProfiles(items.filter((item) => item.enabled && item.purpose === 'generation'));
    }).catch(() => { if (active) setError('无法读取生成模型。'); });
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (!taskId) return;
    let active = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const task = await window.desktopApi.getTask(taskId);
        if (!active) return;
        if (task?.status === 'completed') {
          const decoded = generationResultSchema.safeParse(task.result?.generation);
          if (decoded.success) setResult(decoded.data);
          else setError('生成已结束，请在 AI 版本查看结果。');
          setTaskId('');
        } else if (!task || task.status === 'failed' || task.status === 'canceled') {
          setError(task?.errorCode ? taskErrors[task.errorCode] ?? 'AI 改背景未完成，请查看任务中心。' : 'AI 改背景已结束。');
          setTaskId('');
        } else timer = window.setTimeout(() => void poll(), 850);
      } catch {
        if (active) timer = window.setTimeout(() => void poll(), 1500);
      }
    };
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [taskId]);

  const provider = profiles?.find((item) => item.id === profileId)
    ?? profiles?.find((item) => item.isDefault) ?? profiles?.[0];
  const busy = submitting || Boolean(taskId);
  return <details className="develop-tool" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>蒙版 AI 修图</summary>
    <form className="develop-background-form" onSubmit={(event) => {
      event.preventDefault();
      if (!provider || !prompt.trim() || busy) return;
      setSubmitting(true);
      setError('');
      setResult(undefined);
      void window.desktopApi.generatePhotoDevelopBackground({
        ...request, providerProfileId: provider.id, prompt: prompt.trim(), protectMask
      }).then(setTaskId, (failure: unknown) => {
        setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '提交失败。');
      }).finally(() => setSubmitting(false));
    }}>
      <small>{provider ? `显影图和选区将发送给 ${provider.name}。` : profiles ? '请先配置生成模型。' : '正在读取模型…'}</small>
      <label>编辑范围
        <select aria-label="AI 编辑范围" value={protectMask ? 'protect' : 'edit'} disabled={busy}
          onChange={(event) => setProtectMask(event.currentTarget.value === 'protect')}>
          <option value="protect">锁住选区，只改背景</option>
          <option value="edit">只改选区，保留其余画面</option>
        </select>
      </label>
      {profiles && profiles.length > 1 && <label>生成模型
        <select aria-label="背景生成模型" value={provider?.id ?? ''} disabled={busy}
          onChange={(event) => setProfileId(event.currentTarget.value)}>
          {profiles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      <label>修图要求
        <textarea aria-label="蒙版修图要求" value={prompt} maxLength={20000} rows={3}
          placeholder={protectMask ? '例如：把身后的街景换成阴天的海边。' : '例如：移除选区内的电线杆，补好天空。'}
          onChange={(event) => setPrompt(event.currentTarget.value)} />
      </label>
      <button type="submit" disabled={busy || !provider || !prompt.trim()}>{protectMask ? '锁住选区，生成背景' : '生成选区修复'}</button>
      {busy && <small role="status">{submitting ? '正在提交…' : '正在生成并本地合成…'}</small>}
      {result && <button type="button" onClick={() => onShowResult(result)}>查看合成结果</button>}
      {error && <small role="alert">{error}</small>}
    </form>
  </details>;
}
