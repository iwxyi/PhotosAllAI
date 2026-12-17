import { useCallback, useEffect, useRef, useState } from 'react';
import type { CatalogGroupingMode, CatalogGroupingPage, ListCatalogAssetsInput } from '@photoallisai/contracts';

type Result = { id: string; key: string; page: CatalogGroupingPage };
type Status = { key: string; scanned: number; matching: boolean; error?: string };

export function useCatalogGrouping(input: ListCatalogAssetsInput, mode: CatalogGroupingMode | undefined, gap: number, affectsSelection: (rootId?: string) => boolean) {
  const key = mode ? JSON.stringify([mode, mode === 'burst' ? gap : 0, input]) : '';
  const details = useRef({ input, mode, gap });
  details.current = { input, mode, gap };
  const [result, setResult] = useState<Result>();
  const [status, setStatus] = useState<Status>();
  const [retry, setRetry] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const current = useRef<string | undefined>(undefined);
  const loadingId = useRef<string | undefined>(undefined);

  useEffect(() => {
    const { input, mode, gap } = details.current;
    if (!mode) {
      setResult(undefined);
      setStatus(undefined);
      return;
    }
    const id = crypto.randomUUID();
    current.current = id;
    setLoadingMore(false);
    let timer = 0;
    let finished = false;
    const clear = () => {
      finished = true;
      window.clearTimeout(timer);
    };
    const poll = async () => {
      const progress = await window.desktopApi.catalogGroupingProgress(id).catch(() => null);
      if (finished) return;
      if (progress) setStatus({ key, ...progress });
      timer = window.setTimeout(poll, 350);
    };
    setStatus({ key, scanned: 0, matching: false });
    void window.desktopApi.startCatalogGrouping(id, input, mode, gap).then((page) => {
      if (current.current !== id || !page) return;
      setResult({ id, key, page });
      setStatus(undefined);
    }).catch((error: unknown) => {
      if (current.current === id) setStatus({ key, scanned: 0, matching: false, error: error instanceof Error ? error.message : '无法完成分组' });
    }).finally(clear);
    timer = window.setTimeout(poll, 350);
    return () => {
      current.current = undefined;
      clear();
      void window.desktopApi.cancelCatalogGrouping(id).catch(() => undefined);
    };
  }, [key, retry]);

  useEffect(() => {
    if (!key) return;
    let timer = 0;
    const unsubscribe = window.desktopApi.onCatalogChanged((_updated, rootId) => {
      if (!affectsSelection(rootId)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setRetry((value) => value + 1), 1_000);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [key, affectsSelection]);

  const ready = result?.key === key && result.id === current.current ? result : undefined;
  const next = ready?.page.nextOffset;
  const loadMore = useCallback(() => {
    if (!ready || next == null || loadingId.current === ready.id) return;
    const { id } = ready;
    loadingId.current = id;
    setLoadingMore(true);
    void window.desktopApi.readCatalogGrouping(id, next).then((page) => {
      if (!page || current.current !== id) return;
      setResult((previous) => previous?.id === id ? { ...previous, page: { ...page, entries: [...previous.page.entries, ...page.entries] } } : previous);
    }).catch((error: unknown) => {
      if (current.current === id) setStatus({ key, scanned: 0, matching: false, error: error instanceof Error ? error.message : '无法继续加载分组' });
    }).finally(() => {
      if (loadingId.current === id) loadingId.current = undefined;
      if (current.current === id) setLoadingMore(false);
    });
  }, [ready, next, key]);

  return {
    page: result?.key === key ? result.page : undefined,
    hasMore: next != null,
    status: status?.key === key ? status : undefined,
    loadingMore,
    loadMore,
    retry: () => setRetry((value) => value + 1)
  };
}
