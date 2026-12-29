import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Plus, X } from 'lucide-react';
import { socialLinkSchema, type SocialLink } from '@photoallisai/contracts';

type LinkRow = { id: string; assetIds: string[]; link?: SocialLink };
type LinkState = { rows: LinkRow[]; platforms: string[] };

function sameLink(left: SocialLink | undefined, right: SocialLink): boolean {
  return left?.platform === right.platform && left.url === right.url;
}

function SocialLinkRow({ row, platforms, onChange }: {
  row: LinkRow;
  platforms: string[];
  onChange: (row: LinkRow, next?: SocialLink) => Promise<void>;
}): React.JSX.Element {
  const optionsId = useId();
  const removeButton = useRef<HTMLButtonElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const [platformDraft, setPlatformDraft] = useState<string>();
  const [urlDraft, setUrlDraft] = useState<string>();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const platform = platformDraft ?? row.link?.platform ?? '';
  const url = urlDraft ?? row.link?.url ?? '';

  const change = async (next?: SocialLink) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await onChange(row, next);
      setPlatformDraft((current) => current === platformDraft ? undefined : current);
      setUrlDraft((current) => current === urlDraft ? undefined : current);
    } catch {
      setError(next ? '保存失败，离开输入框时可重试' : '删除失败，请重试');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const save = () => {
    const name = platform;
    if (!row.link && !url.trim()) return;
    const parsed = socialLinkSchema.safeParse({ platform: name, url });
    if (!parsed.success) {
      setError(name.trim() ? '请输入完整的 http 或 https 链接' : '请输入平台名称');
      return;
    }
    if (sameLink(row.link, parsed.data)) {
      setError('');
      return;
    }
    void change(parsed.data);
  };

  return <div className="social-link-entry" aria-busy={busy}>
    <div className="social-link-row">
      <div className="social-link-platform" onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setOptionsOpen(false);
        if (event.relatedTarget !== removeButton.current && event.relatedTarget !== urlInput.current) save();
      }} onKeyDown={(event) => {
        if (event.key === 'Escape' && optionsOpen) {
          event.preventDefault();
          event.stopPropagation();
          setOptionsOpen(false);
          event.currentTarget.querySelector('input')?.focus();
        }
      }}>
        <input aria-label="平台名称" placeholder="平台" value={platform} maxLength={100} readOnly={busy} autoFocus={!row.link}
          onChange={(event) => { setPlatformDraft(event.target.value); setError(''); }}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) urlInput.current?.focus(); }} />
        <button className="icon-button" type="button" aria-label="选择已有平台" title="选择已有平台" aria-expanded={optionsOpen}
          aria-controls={optionsOpen ? optionsId : undefined} disabled={busy || !platforms.length} onClick={() => setOptionsOpen((open) => !open)}>
          <ChevronDown size={13} />
        </button>
        {optionsOpen && <div className="social-link-options" id={optionsId} role="group" aria-label="已有平台">
          {platforms.map((name) => <button type="button" key={name} onClick={() => {
            setPlatformDraft(name);
            setOptionsOpen(false);
            setError('');
            urlInput.current?.focus();
          }}>{name}</button>)}
        </div>}
      </div>
      <input ref={urlInput} className="social-link-url" aria-label="发布链接" placeholder="https://…" type="url"
        value={url} title={url} maxLength={8192} readOnly={busy} spellCheck={false} onChange={(event) => { setUrlDraft(event.target.value); setError(''); }}
        onBlur={(event) => { if (event.relatedTarget !== removeButton.current) save(); }}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} />
      <button ref={removeButton} className="icon-button social-link-remove" type="button"
        aria-label="删除社媒链接" title="删除社媒链接" disabled={busy} onClick={() => void change()}>
        <X size={14} />
      </button>
    </div>
    {error && <small className="inline-error" role="alert">{error}</small>}
  </div>;
}

export function InspectorSocialLinks({ assetIds }: { assetIds: string[] }): React.JSX.Element {
  const scope = JSON.stringify(assetIds);
  const [state, setState] = useState<LinkState>();
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void window.desktopApi.listCatalogSocialLinks(JSON.parse(scope) as string[]).then(({ platforms, links }) => {
      if (!active) return;
      setState({ platforms, rows: links.map(({ platform, url, assetIds }) => ({ id: crypto.randomUUID(), assetIds, link: { platform, url } })) });
    }).catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [scope, loadAttempt]);

  const changeRow = async (row: LinkRow, next?: SocialLink) => {
    const saved = row.link || next
      ? await window.desktopApi.updateCatalogSocialLink({ assetIds: row.assetIds, previous: row.link, next })
      : null;
    setState((current) => {
      if (!current) return current;
      if (!saved) return { ...current, rows: current.rows.filter(({ id }) => id !== row.id) };
      const duplicate = current.rows.find((item) => item.id !== row.id && sameLink(item.link, saved));
      const rows = duplicate
        ? current.rows.filter(({ id }) => id !== row.id).map((item) => item.id === duplicate.id
          ? { ...item, assetIds: [...new Set([...item.assetIds, ...row.assetIds])] } : item)
        : current.rows.map((item) => item.id === row.id ? { ...item, link: saved } : item);
      const platforms = current.platforms.includes(saved.platform) ? current.platforms
        : [...current.platforms, saved.platform].sort((left, right) => left.localeCompare(right, 'zh-CN'));
      return { rows, platforms };
    });
  };

  const total = assetIds.length;
  const common = state?.rows.filter((row) => row.assetIds.length === total) ?? [];
  const partial = state?.rows.filter((row) => row.assetIds.length < total) ?? [];
  const renderRow = (row: LinkRow) => <SocialLinkRow key={row.id} row={row} platforms={state?.platforms ?? []} onChange={changeRow} />;
  return <section className="inspector-section inspector-social-links" aria-label="社媒链接" aria-busy={!state && !loadError}>
    <div className="inspector-heading">
      <span>社媒链接</span>
      <button className="icon-button inspector-tag-toggle" type="button" aria-label="添加社媒链接"
        title={total > 1 ? `添加到所选 ${total} 个文件` : '添加社媒链接'} disabled={!state} onClick={() => {
          const row = { id: crypto.randomUUID(), assetIds };
          setState((current) => current && { ...current, rows: [...current.rows, row] });
        }}>
        <Plus size={14} />
      </button>
    </div>
    {loadError && <div className="social-link-load-error" role="alert">
      <span>无法读取社媒链接</span>
      <button type="button" className="quiet-button" onClick={() => { setLoadError(false); setLoadAttempt((attempt) => attempt + 1); }}>重试</button>
    </div>}
    {common.length > 0 && <div className="social-link-list">{common.map(renderRow)}</div>}
    {partial.length > 0 && <div className="social-link-list" role="group" aria-label="部分文件的链接">
      {partial.map(renderRow)}
    </div>}
  </section>;
}
