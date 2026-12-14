import { useEffect, useState } from 'react';
import type { AnalysisRevision, PersistedTask } from '@photoallisai/contracts';

export function useDeveloperMode(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    let receivedChange = false;
    const unsubscribe = window.desktopApi.onDeveloperModeChanged((value) => {
      receivedChange = true;
      setEnabled(value);
    });
    void window.desktopApi.getAppSettings().then((settings) => {
      if (active && !receivedChange) setEnabled(settings.developerMode);
    }).catch(() => undefined);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  return enabled;
}

export function photoFactsDebug(revision: AnalysisRevision | undefined) {
  return {
    analysisRevisionId: revision?.id ?? null,
    analyzedAt: revision?.createdAt ?? null,
    facts: revision?.result.facts ?? null
  };
}

export function generationTaskDebug(task: PersistedTask) {
  const { plan_id, task_type, templateId, templateVersion, analysisRevisionId, aspectRatio, prompt, resultIndex } = task.payload;
  return { taskId: task.id, assetId: task.assetId, status: task.status, errorCode: task.errorCode, plan_id, task_type, templateId, templateVersion, analysisRevisionId, aspectRatio, prompt, resultIndex };
}

export function TemplateDebug({ title, data }: { title: string; data: unknown }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const label = `${title} (Debug)`;
  const json = open ? JSON.stringify(data, null, 2) : '';
  return (
    <div className="workflow-debug">
      <button className="quiet-button compact" type="button" aria-expanded={open} onClick={() => { setOpen(!open); setMessage(''); }}>{label}</button>
      {open && <div className="workflow-debug-content">
        <pre aria-label={label}>{json}</pre>
        <div>
          <button className="quiet-button compact" type="button" onClick={() => {
            void navigator.clipboard.writeText(json).then(() => setMessage('已复制')).catch(() => setMessage('复制失败'));
          }}>复制 JSON</button>
          {message && <span role="status">{message}</span>}
        </div>
      </div>}
    </div>
  );
}
