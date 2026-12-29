import { useEffect, useMemo, useRef, useState } from 'react';
import type { SocialLink } from '@photoallisai/contracts';
import type { Photo } from './mock-data';

type LinkCache = { revision: number; links: Map<string, SocialLink[]> };
const emptyLinks = new Map<string, SocialLink[]>();

export function useCatalogSocialGrouping(photos: Photo[], enabled: boolean) {
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState(false);
  const [links, setLinks] = useState(emptyLinks);
  const cache = useRef<LinkCache>({ revision: -1, links: emptyLinks });
  const assetIds = useMemo(() => enabled
    ? [...new Set(photos.flatMap((photo) => [photo.id, ...(photo.workflow?.members.map(({ asset }) => asset.id) ?? [])]))]
    : [], [enabled, photos]);
  useEffect(() => {
    if (!enabled) {
      cache.current = { revision: -1, links: emptyLinks };
      setLinks(emptyLinks);
      setError(false);
      return;
    }
    return window.desktopApi.onCatalogSocialLinksChanged(() => setRevision((value) => value + 1));
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !assetIds.length) return;
    const previous = cache.current;
    const requested = previous.revision === revision ? assetIds.filter((id) => !previous.links.has(id)) : assetIds;
    if (!requested.length && previous.links.size === assetIds.length) return;
    let active = true;
    const update = async () => {
      const loaded = requested.length ? (await window.desktopApi.listCatalogSocialLinks(requested)).links : [];
      if (!active) return;
      const next = new Map(assetIds.map((id) => [id, previous.revision === revision ? previous.links.get(id) ?? [] : []]));
      for (const { assetIds: ids, platform, url } of loaded) {
        for (const id of ids) next.get(id)?.push({ platform, url });
      }
      cache.current = { revision, links: next };
      setLinks(next);
      setError(false);
    };
    void update().catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [assetIds, enabled, revision]);

  const missing = useMemo(() => new Set(assetIds.filter((id) => !links.has(id))), [assetIds, links]);
  return {
    links,
    missing,
    error,
    retry: () => { setError(false); setRevision((value) => value + 1); }
  };
}
