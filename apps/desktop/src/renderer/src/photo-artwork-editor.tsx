import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ArtworkLayer } from '@photoallisai/contracts';
import { ArtworkCanvas, ArtworkPanel, type ArtworkTool } from './artwork-editor';

export function PhotoArtworkEditor({ assetId, dock, width, height, visible }: {
  assetId: string;
  dock?: HTMLElement | null | undefined;
  width: number;
  height: number;
  visible: boolean;
}) {
  const [layers, setLayers] = useState<ArtworkLayer[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<ArtworkTool>('text');
  const [error, setError] = useState('');
  const [needsSave, setNeedsSave] = useState(false);
  const revision = useRef(0);

  useEffect(() => {
    let active = true;
    void window.desktopApi.getPhotoArtwork(assetId).then((loaded) => {
      if (active) setLayers(loaded);
    }, () => { if (active) setError('无法读取画面对象'); });
    return () => { active = false; };
  }, [assetId]);

  const save = (updated: ArtworkLayer[]) => {
    setLayers(updated);
    setError('');
    setNeedsSave(false);
    const request = ++revision.current;
    void window.desktopApi.savePhotoArtwork({ assetId, layers: updated }).catch(() => {
      if (request === revision.current) { setNeedsSave(true); setError('画面对象保存失败'); }
    });
  };
  const onSelect = (layer: ArtworkLayer) => { setSelectedId(layer.id); setTool(layer.kind); };
  const artworkActions = { layers: layers ?? [], selectedId, onSelect,
    onChange: (layer: ArtworkLayer) => { if (layers) save(layers.map((item) => item.id === layer.id ? layer : item)); } };
  return <>
    {visible && <ArtworkCanvas {...artworkActions} onDeselect={() => setSelectedId(null)} width={width} height={height} interactive={Boolean(dock)} />}
    {dock && createPortal(<ArtworkPanel {...artworkActions} tool={tool} onToolChange={setTool} disabled={!layers}
      {...(!visible ? { unavailable: '切回原图后可编辑画面对象' } : {})}
      onAdd={(layer) => { if (layers) { save([...layers, layer]); onSelect(layer); } }}
      onRemove={(id) => { if (layers) save(layers.filter((item) => item.id !== id)); setSelectedId(null); }}>
      {error && <p className="film-error" role="alert">{error}</p>}
      {needsSave && layers && <button type="button" className="quiet-button compact" onClick={() => save(layers)}>重试保存</button>}
    </ArtworkPanel>, dock)}
  </>;
}
