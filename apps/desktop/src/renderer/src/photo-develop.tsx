import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Columns2 } from 'lucide-react';
import { photoDevelopMaxMaskComponents, photoDevelopMaxMasks, type DesktopApi, type GenerationResult, type PhotoDevelopAdjustments, type PhotoDevelopDiagnostic, type PhotoDevelopGeometry, type PhotoDevelopGroup, type PhotoDevelopMaskShape, type PhotoDevelopPreview, type PhotoDevelopPreviewRequest, type PhotoDevelopSave, type PhotoDevelopSemanticRegion } from '@photoallisai/contracts';
import { DevelopCurve, DevelopHsl } from './photo-develop-color';
import { DevelopPresetPage } from './photo-develop-presets';
import { DEFAULT_MASK_BRUSH, DevelopMasks, maskOverlayColors, maskOverlayModes, needsRasterOverlay, type BrushSettings, type MaskCanvas, type MaskOperation, type MaskTool } from './photo-develop-mask';
import { DevelopGroupControls } from './photo-develop-group';
import { CropPanel, rotateCrop, swapCropRatio, type CropCanvas } from './photo-develop-crop';
import { DevelopSlider } from './photo-develop-slider';
import { DevelopDetail } from './photo-develop-detail';
import { DevelopBackground } from './photo-develop-background';
import { developShortcut, type DevelopOpenShortcut } from './photo-develop-shortcuts';
import { DEFAULT_PHOTO_DEVELOP as DEFAULTS, DEFAULT_COLOR, DEFAULT_GEOMETRY, DEFAULT_DETAIL, DEFAULT_FILM, hasGeometry, resetPhotoDevelopGroup, withoutPhotoDevelopGroup } from '../../shared/photo-develop-settings';
import './photo-develop.css';

const LIGHT_SLIDERS = [
  ['contrast', '对比度'],
  ['highlights', '高光'],
  ['shadows', '阴影'],
  ['whites', '白色色阶'],
  ['blacks', '黑色色阶']
] as const;
type Session = Awaited<ReturnType<DesktopApi['openPhotoDevelop']>>;
type AdjustmentKey = 'exposure' | 'temperature' | 'tint' | typeof LIGHT_SLIDERS[number][0];

type PreviewLane = { running: boolean; next?: () => void };

function enqueueLatestPreview(lane: PreviewLane, work: () => Promise<void>): () => void {
  const launch = () => {
    delete lane.next;
    lane.running = true;
    void work().finally(() => {
      lane.running = false;
      lane.next?.();
    });
  };
  if (lane.running) lane.next = launch;
  else launch();
  return () => { if (lane.next === launch) delete lane.next; };
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : '修图操作失败。')
    .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

export type DevelopView = { preview: PhotoDevelopPreview | undefined; pending: boolean; compare: boolean; panelOpen?: boolean; normal?: boolean; format?: string; raw?: boolean; maskCanvas?: MaskCanvas; maskCanvasKey?: string; cropCanvas?: CropCanvas };

type DevelopSection = 'curve' | 'hsl' | 'detail';
type DevelopProps = {
  assetId: string; selectedIds: string[]; neighborId?: string | undefined; presetsOpen: boolean; onClosePresets: () => void;
  onClose: () => void; onViewChange: (assetId: string, view: DevelopView | null) => void;
  requestedTool?: DevelopOpenShortcut | undefined; onToolOpened: () => void;
  onShowBackgroundResult: (result: GenerationResult) => void;
};

export function PhotoDevelop(props: DevelopProps) {
  const [sections, setSections] = useState({ curve: false, hsl: false, detail: false });
  const [maskMode, setMaskMode] = useState(false);
  return <DevelopSourcePanel key={props.assetId} {...props} sections={sections} maskMode={maskMode} setMaskMode={setMaskMode}
    onToggleSection={(section, open) => setSections((current) => current[section] === open ? current : { ...current, [section]: open })} />;
}

function DevelopSourcePanel({ assetId, selectedIds, neighborId, presetsOpen, onClosePresets, onClose, onViewChange, sections, onToggleSection, maskMode, setMaskMode, requestedTool, onToolOpened, onShowBackgroundResult }: DevelopProps & {
  sections: Record<DevelopSection, boolean>;
  onToggleSection: (section: DevelopSection, open: boolean) => void;
  maskMode: boolean;
  setMaskMode: (enabled: boolean) => void;
}) {
  const [session, setSession] = useState<Session>();
  const [refresh, setRefresh] = useState(0);
  const drafts = useRef<Record<string, PhotoDevelopAdjustments>>({});
  const unsaved = useRef(new Map<string, { request: PhotoDevelopSave; pending?: Promise<boolean> }>());
  const closing = useRef(false);
  const previewSequence = useRef(0);
  const finishPreview = useRef<(() => void) | undefined>(undefined);
  const displayedSequence = useRef({ revision: 0, full: false });
  const previewContext = useRef('');
  const draftQueue = useRef<PreviewLane>({ running: false });
  const qualityQueue = useRef<PreviewLane>({ running: false });
  const rangeRelease = useRef<number | undefined>(undefined);
  const rangeDown = useRef(false);
  const rangeSettled = useRef(false);
  const [draggingRange, setDraggingRange] = useState(false);
  const warmedNeighbor = useRef<string | undefined>(undefined);
  const [finishing, setFinishing] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'saving' | 'saved' | 'failed'>();
  const [edits, setEdits] = useState<Record<string, PhotoDevelopAdjustments>>({});
  const [compare, setCompare] = useState(false);
  const [rendered, setRendered] = useState<{ sourceId: string; preview: PhotoDevelopPreview; maskId?: string | undefined; editCrop: boolean }>();
  const [pending, setPending] = useState(true);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [compositing, setCompositing] = useState(false);
  const [alternate, setAlternate] = useState(false);
  const [showClipping, setShowClipping] = useState(false);
  const [clippingSlider, setClippingSlider] = useState<Exclude<PhotoDevelopDiagnostic, 'clipping'>>();
  const [heldGroup, setHeldGroup] = useState<{ sourceId: string; group: PhotoDevelopGroup }>();
  const source = session?.sources[0];
  const sourceId = source?.id ?? '';
  const preview = rendered?.sourceId === sourceId ? rendered.preview : undefined;
  const edit = edits[sourceId] ?? DEFAULTS;
  const [cropMode, setCropMode] = useState(false);
  const [cropLocked, setCropLocked] = useState(false);
  const [cropGrid, setCropGrid] = useState(true);
  const [straighten, setStraighten] = useState(false);
  const geometry = edit.geometry ?? DEFAULT_GEOMETRY;
  const sourceRatio = preview?.frame ? preview.frame.sourceWidth / preview.frame.sourceHeight
    : preview ? preview.width / preview.height : 1;
  const cropAspect = geometry.turns % 2 ? 1 / sourceRatio : sourceRatio;
  const renderedEdit = useMemo(() => compare ? DEFAULTS : heldGroup?.sourceId === sourceId
    ? withoutPhotoDevelopGroup(edit, heldGroup.group) : edit, [compare, edit, heldGroup, sourceId]);
  const diagnostic = compare ? undefined : (alternate ? clippingSlider : undefined) ?? (showClipping ? 'clipping' : undefined);
  const [maskSelection, setMaskSelection] = useState<{ sourceId: string; id?: string | undefined; draw?: MaskTool | undefined; replace?: boolean; operation?: MaskOperation; semanticRegion?: PhotoDevelopSemanticRegion | undefined }>();
  const [overlay, setOverlay] = useState(true);
  const [brushSlot, setBrushSlot] = useState<'A' | 'B'>('A');
  const [brushes, setBrushes] = useState({ A: DEFAULT_MASK_BRUSH, B: { radius: 0.075, feather: 0.75 } });
  const brush = brushes[brushSlot];
  const updateBrush = useCallback((update: (settings: BrushSettings) => BrushSettings) => {
    setBrushes((current) => ({ ...current, [brushSlot]: update(current[brushSlot]) }));
  }, [brushSlot]);
  const [pins, setPins] = useState(true);
  const [colorIndex, setColorIndex] = useState(0);
  const [modeIndex, setModeIndex] = useState(0);
  const overlayMode = maskOverlayModes[modeIndex]!;
  const panelRef = useRef<HTMLElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (controlsRef.current) controlsRef.current.scrollTop = 0;
  }, [cropMode, maskMode, sourceId]);
  const selection = maskSelection?.sourceId === sourceId ? maskSelection : undefined;
  const selectedMask = edit.masks.find(({ id }) => id === selection?.id) ?? edit.masks[0];
  const draw = selection?.draw;
  const detectRegions = maskMode && Boolean(session?.semanticAvailable || session?.sceneAvailable);
  const operation = selectedMask ? selection?.operation ?? 'new' : 'new';
  const overlayMaskId = maskMode && overlay && !compare && selectedMask && (overlayMode !== 'color' || needsRasterOverlay(selectedMask) || hasGeometry(edit.geometry))
    ? selectedMask.id : undefined;
  const maskUrl = rendered?.maskId === overlayMaskId ? preview?.maskUrl : undefined;
  const canCreate = operation === 'new' ? edit.masks.length < photoDevelopMaxMasks
    : (selectedMask?.components?.length ?? 0) < photoDevelopMaxMaskComponents;
  const targetSelection = useRef(selectedIds);
  useEffect(() => { targetSelection.current = selectedIds; }, [selectedIds]);

  useEffect(() => window.desktopApi.onPhotoDevelopChanged((ids, reload) => {
    if (reload && (ids.includes(assetId) || ids.includes(sourceId))) setRefresh((value) => value + 1);
  }), [assetId, sourceId]);

  useEffect(() => {
    let active = true;
    const writes = unsaved.current;
    setSession(undefined);
    setRendered(undefined);
    setPending(true);
    setCompare(false);
    setFailure('');
    let opened: Session | undefined;
    void window.desktopApi.openPhotoDevelop(assetId).then((result) => {
      opened = result;
      if (!active) { void window.desktopApi.closePhotoDevelop(result.sessionId).catch(() => undefined); return; }
      drafts.current = Object.fromEntries(result.sources.flatMap((item) => item.adjustments ? [[item.id, item.adjustments]] : []));
      setEdits(drafts.current);
      setSession(result);
    }).catch((error: unknown) => {
      if (active) { setFailure(errorText(error)); setPending(false); }
    });
    return () => {
      active = false;
      if (opened) {
        const id = opened.sessionId;
        const lastWrites = [...writes.values()].flatMap((entry) => entry.pending ? [entry.pending] : []);
        void window.desktopApi.flushPhotoDevelop().catch(() => undefined);
        void Promise.all(lastWrites).then(() => window.desktopApi.closePhotoDevelop(id)).catch(() => undefined);
      }
    };
  }, [assetId, refresh]);

  useEffect(() => () => {
    previewContext.current = '';
    window.clearTimeout(rangeRelease.current);
  }, []);

  useEffect(() => () => onViewChange(assetId, null), [assetId, onViewChange]);

  useEffect(() => {
    if (!session || !sourceId) return;
    let active = true;
    const revision = ++previewSequence.current;
    const context = [session.sessionId, sourceId, compare, cropMode, maskMode, detectRegions, diagnostic, overlayMaskId, heldGroup?.group].join('/');
    previewContext.current = context;
    const request: PhotoDevelopPreviewRequest = { sessionId: session.sessionId, sourceId, adjustments: renderedEdit,
      detectRegions, editCrop: cropMode, ...(diagnostic ? { diagnostic } : {}), ...(overlayMaskId ? { overlayMaskId } : {}) };
    const canDraft = !compare && !diagnostic && !cropMode && !heldGroup && (!maskMode || draggingRange);
    const draftLane = detectRegions || overlayMaskId ? qualityQueue.current : draftQueue.current;
    setPending(true);
    setFailure('');
    const render = async (draft: boolean) => {
      try {
        const result = await window.desktopApi.previewPhotoDevelop(draft ? { ...request, draft } : request);
        const shown = displayedSequence.current;
        // Show intermediate results from the current photo and tool while the latest adjustment waits.
        if (result && previewContext.current === context
          && (revision > shown.revision || revision === shown.revision && !draft && !shown.full)) {
          displayedSequence.current = { revision, full: !draft };
          setRendered({ sourceId, preview: result, maskId: overlayMaskId, editCrop: cropMode });
        }
      } catch (error) {
        if (active && !draft) { setFailure(errorText(error)); setRendered(undefined); }
      } finally {
        if (active && !draft) setPending(false);
      }
    };
    const cancelDraft = canDraft ? enqueueLatestPreview(draftLane, () => render(true)) : undefined;
    let cancelQuality: (() => void) | undefined;
    const settlePreview = () => {
      window.clearTimeout(settle);
      if (finishPreview.current === settlePreview) finishPreview.current = undefined;
      cancelQuality = enqueueLatestPreview(qualityQueue.current, () => render(false));
    };
    // A gesture ending followed immediately by a second gesture need not render an intermediate quality frame.
    const waitForRelease = draggingRange && canDraft;
    const delay = canDraft && !rangeSettled.current ? 180 : 0;
    rangeSettled.current = false;
    const settle = waitForRelease ? undefined : window.setTimeout(settlePreview, delay);
    if (!waitForRelease) finishPreview.current = settlePreview;
    return () => {
      active = false;
      window.clearTimeout(settle);
      if (finishPreview.current === settlePreview) finishPreview.current = undefined;
      cancelDraft?.();
      cancelQuality?.();
    };
  }, [compare, cropMode, detectRegions, diagnostic, draggingRange, heldGroup, maskMode, overlayMaskId, session, sourceId, renderedEdit]);

  useEffect(() => {
    if (!session || !neighborId || !preview || warmedNeighbor.current === neighborId || compare || cropMode || maskMode) return;
    const timer = window.setTimeout(() => {
      warmedNeighbor.current = neighborId;
      void window.desktopApi.warmPhotoDevelop(session.sessionId, neighborId).catch(() => undefined);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [compare, cropMode, maskMode, neighborId, preview, session]);

  const save = useCallback((request: PhotoDevelopSave): Promise<boolean> => {
    const pending = window.desktopApi.savePhotoDevelop(request).then(() => true, () => false);
    const entry: { request: PhotoDevelopSave; pending?: Promise<boolean> } = { request, pending };
    unsaved.current.set(request.sourceId, entry);
    setSaveStatus('saving');
    void pending.then((saved) => {
      if (unsaved.current.get(request.sourceId) !== entry) return;
      if (saved) unsaved.current.delete(request.sourceId);
      else delete entry.pending;
      setSaveStatus(unsaved.current.size === 0 ? 'saved'
        : [...unsaved.current.values()].some((item) => item.pending === undefined) ? 'failed' : 'saving');
    });
    return pending;
  }, []);

  const update = useCallback((values: Partial<PhotoDevelopAdjustments>, batch = true) => {
    if (!session || !sourceId || closing.current) return;
    const adjustments = { ...(drafts.current[sourceId] ?? DEFAULTS), ...values };
    setNotice('');
    drafts.current = { ...drafts.current, [sourceId]: adjustments };
    setCompare(false);
    setEdits(drafts.current);
    const changed = Object.keys(values) as Array<keyof PhotoDevelopAdjustments>;
    const targetIds = batch && changed.some((key) => key !== 'masks') ? targetSelection.current.filter((id) => id !== assetId) : [];
    void save({ sessionId: session.sessionId, sourceId, adjustments, changed, ...(targetIds.length ? { targetIds } : {}) });
  }, [assetId, save, session, sourceId]);

  const changeGeometry = useCallback((value: PhotoDevelopGeometry) => {
    const width = Math.max(.01, Math.min(1, value.crop.width));
    const height = Math.max(.01, Math.min(1, value.crop.height));
    const crop = { width, height, x: Math.max(0, Math.min(1 - width, value.crop.x)),
      y: Math.max(0, Math.min(1 - height, value.crop.y)) };
    update({ geometry: { ...value, crop } }, false);
  }, [update]);

  const toggleCrop = useCallback((open: boolean) => {
    setCropMode(open);
    setStraighten(false);
    if (open) {
      setMaskMode(false);
      setCompare(false);
      setShowClipping(false);
    }
  }, [setMaskMode]);

  const chooseTool = useCallback((kind: MaskTool | undefined, replace = false) => {
    if (kind) setCompare(false);
    setMaskSelection({ sourceId, id: selectedMask?.id, draw: kind, replace, operation });
  }, [operation, selectedMask?.id, sourceId]);

  useEffect(() => {
    if (!sourceId || !requestedTool) return;
    if (requestedTool === 'crop') toggleCrop(true);
    else if (requestedTool === 'before') setCompare(true);
    else if (requestedTool === 'clipping') setShowClipping(true);
    else {
      setMaskMode(true);
      if (requestedTool !== 'mask' && canCreate) chooseTool(requestedTool);
    }
    onToolOpened();
  }, [canCreate, chooseTool, onToolOpened, requestedTool, setMaskMode, sourceId, toggleCrop]);

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Alt' || event.type === 'keyup' && !event.altKey) setAlternate(event.altKey);
      if (event.type !== 'keydown' || !source || finishing || presetsOpen) return;
      const target = event.target;
      const panel = panelRef.current;
      if (!(target instanceof Element) || !panel) return;
      if (!panel.contains(target) && !target.closest('.inline-photo-viewer, .viewer-workspace') && target !== document.body) return;
      if (target.closest('input:not([type="range"]):not([type="checkbox"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')
        || document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"], .tag-editor-popover')) return;
      const action = developShortcut(event);
      if (!action || action.startsWith('brush') && action !== 'brush' && draw !== 'brush' ||
          (['pins', 'overlayColor', 'overlayMode'].includes(action) && !maskMode) ||
          (['cropLock', 'cropSwap', 'cropDone'].includes(action) && !cropMode) ||
          (['overlay', 'escape'].includes(action) && !maskMode && !cropMode) ||
          (action === 'cropDone' && target.closest('button, input, select'))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (action === 'crop' || action === 'cropDone' || action === 'escape' && cropMode) toggleCrop(action === 'crop' && !cropMode);
      else if (action === 'cropLock') setCropLocked((value) => !value);
      else if (action === 'cropSwap') changeGeometry({ ...geometry, crop: swapCropRatio(geometry.crop, cropAspect) });
      else if (action === 'cropReset') changeGeometry(DEFAULT_GEOMETRY);
      else if (action === 'rotateLeft' || action === 'rotateRight') changeGeometry(rotateCrop(geometry, action === 'rotateLeft' ? -1 : 1));
      else if (action === 'overlay' && cropMode) setCropGrid((visible) => !visible);
      else if (action === 'before') { toggleCrop(false); setCompare((active) => !active); }
      else if (action === 'clipping') { setCompare(false); setShowClipping((show) => !show); }
      else if (action === 'mask' || action === 'escape') {
        toggleCrop(false);
        if (action === 'escape' && draw) chooseTool(undefined);
        else {
          setMaskMode(!maskMode);
          chooseTool(undefined);
        }
      } else if (action === 'brushAlternate') {
        setBrushSlot((slot) => slot === 'A' ? 'B' : 'A');
      } else if (action === 'brushSizeUp' || action === 'brushSizeDown' || action === 'brushFeatherUp' || action === 'brushFeatherDown') {
        updateBrush((current) => action.startsWith('brushSize')
          ? { ...current, radius: Math.min(0.2, Math.max(0.005, Math.round((current.radius * 1000 + (action.endsWith('Up') ? 5 : -5))) / 1000)) }
          : { ...current, feather: Math.min(1, Math.max(0.01, Math.round((current.feather * 100 + (action.endsWith('Up') ? 5 : -5))) / 100)) });
      } else if (action === 'linear' || action === 'radial' || action === 'brush' || action === 'color' || action === 'luminance') {
        toggleCrop(false);
        setMaskMode(true);
        if (draw === action || canCreate) chooseTool(draw === action ? undefined : action);
      } else if (action === 'overlay') setOverlay((show) => !show);
      else if (action === 'pins') setPins((show) => !show);
      else if (action === 'overlayColor') {
        setOverlay(true);
        setColorIndex((index) => (index + 1) % maskOverlayColors.length);
      } else if (action === 'overlayMode') {
        setOverlay(true);
        setModeIndex((index) => (index + 1) % maskOverlayModes.length);
      } else {
        const selection = { assetIds: [assetId, ...targetSelection.current.filter((id) => id !== assetId)] };
        setNotice(action === 'export' ? '正在准备导出…' : '');
        if (action === 'export') {
          void window.desktopApi.exportPhotoDevelop(selection).then((result) => {
            setNotice(result ? `已导出 ${result.paths.length} 张 JPEG${result.failed ? `，失败 ${result.failed} 张` : ''}` : '');
          }, (error: unknown) => setNotice(errorText(error)));
        } else {
          void window.desktopApi.editPhotoDevelopSelection({ ...selection, action }).then((count) => {
            setNotice(action === 'copy' ? '已复制调整项' : `${action === 'paste' ? '已粘贴' : '已重置'}调整项 · ${count} 张`);
          }, (error: unknown) => setNotice(errorText(error)));
        }
      }
    };
    const endSliderPreview = () => {
      setClippingSlider(undefined);
      if (unsaved.current.size) void window.desktopApi.flushPhotoDevelop().catch(() => undefined);
      if (rangeDown.current) {
        rangeDown.current = false;
        window.clearTimeout(rangeRelease.current);
        rangeRelease.current = window.setTimeout(() => {
          rangeSettled.current = true;
          setDraggingRange(false);
        }, targetSelection.current.length > 1 ? 85 : 32);
      } else if (finishPreview.current) window.requestAnimationFrame(() => finishPreview.current?.());
    };
    const clear = () => { setAlternate(false); setHeldGroup(undefined); endSliderPreview(); };
    window.addEventListener('keydown', keys, true);
    window.addEventListener('keyup', keys, true);
    window.addEventListener('blur', clear);
    window.addEventListener('pointerup', endSliderPreview, true);
    window.addEventListener('pointercancel', endSliderPreview, true);
    return () => {
      window.removeEventListener('keydown', keys, true);
      window.removeEventListener('keyup', keys, true);
      window.removeEventListener('blur', clear);
      window.removeEventListener('pointerup', endSliderPreview, true);
      window.removeEventListener('pointercancel', endSliderPreview, true);
    };
  }, [assetId, canCreate, changeGeometry, chooseTool, cropAspect, cropMode, draw, finishing, geometry, maskMode, presetsOpen, setMaskMode, source, toggleCrop, updateBrush]);

  const finishMask = useCallback((shape: PhotoDevelopMaskShape, erase = false) => {
    const masks = (drafts.current[sourceId] ?? DEFAULTS).masks;
    const target = masks.find(({ id }) => id === selectedMask?.id);
    const operationToApply = erase ? 'subtract' : operation;
    if (erase && operation === 'new') return;
    if (target?.kind === shape.kind && selection?.replace && !erase) {
      const mask = { ...target, ...shape };
      update({ masks: masks.map((item) => item.id === target.id ? mask : item) });
      setMaskSelection({ sourceId, id: target.id });
      return;
    }
    if (operationToApply !== 'new' && target) {
      if ((target.components?.length ?? 0) >= photoDevelopMaxMaskComponents) return;
      const mask = { ...target, components: [...(target.components ?? []), { operation: operationToApply, shape }] };
      update({ masks: masks.map((item) => item.id === target.id ? mask : item) });
      setMaskSelection({ sourceId, id: target.id, ...(shape.kind === 'brush' ? { draw: 'brush', operation } : {}) });
      return;
    }
    if (masks.length >= photoDevelopMaxMasks) return;
    const mask = { ...shape, id: crypto.randomUUID(), exposure: 0, enabled: true, inverted: false };
    update({ masks: [...masks, mask] });
    setMaskSelection({ sourceId, id: mask.id, ...(shape.kind === 'brush' ? { draw: 'brush', operation: 'add' } : {}) });
  }, [operation, selectedMask?.id, selection?.replace, sourceId, update]);

  useEffect(() => {
    onViewChange(assetId, {
      preview, pending, compare, panelOpen: true, normal: !compare && !cropMode && !diagnostic && !heldGroup,
      ...(source ? { format: source.format, raw: source.raw } : {}),
      ...(preview && rendered?.editCrop && cropMode && !presetsOpen && !finishing ? {
        cropCanvas: {
          rect: geometry.crop, ratio: cropLocked ? geometry.crop.width / geometry.crop.height : undefined,
          grid: cropGrid, straighten, onChange: (crop) => changeGeometry({ ...geometry, crop }),
          onStraighten: (delta) => {
            const angle = Math.max(-45, Math.min(45, Math.round((geometry.angle + delta) * 10) / 10));
            setStraighten(false);
            changeGeometry({ ...geometry, angle });
          }
        }
      } : {}),
      ...(preview && !rendered?.editCrop && maskMode && !compare && (!diagnostic || diagnostic === 'clipping') && !presetsOpen && !finishing && (draw || selectedMask) ? {
        maskCanvasKey: `${session?.sessionId}/${sourceId}/${draw ?? selectedMask?.id}/${preview.width}x${preview.height}`,
        maskCanvas: { draw, selected: selectedMask, overlay, pins, color: maskOverlayColors[colorIndex]!, mode: overlayMode, maskUrl, brush, semanticRegion: selection?.semanticRegion, erase: alternate || operation === 'subtract', onDraw: finishMask }
      } : {})
    });
  }, [alternate, assetId, brush, changeGeometry, colorIndex, compare, cropGrid, cropLocked, cropMode, diagnostic, geometry, draw, finishMask, finishing, heldGroup, maskMode, maskUrl, onViewChange, operation, overlay, overlayMode, pending, pins, presetsOpen, preview, rendered?.editCrop, selectedMask, selection?.semanticRegion, session, source, sourceId, straighten]);

  const close = async () => {
    if (closing.current) return;
    if (unsaved.current.size === 0) { onClose(); return; }
    closing.current = true;
    setFinishing(true);
    const saves = [...unsaved.current.values()].map(({ request, pending }) => pending ?? save(request));
    void window.desktopApi.flushPhotoDevelop().catch(() => undefined);
    await Promise.all(saves);
    if (unsaved.current.size === 0) onClose();
    else {
      closing.current = false;
      setFinishing(false);
    }
  };

  const slider = (key: AdjustmentKey, label: string, min: number, max: number, step: number, scale = 1, suffix?: string) =>
    <DevelopSlider key={key} label={label} min={min} max={max} step={step} value={edit[key]} neutral={0} scale={scale} suffix={suffix}
      title={key === 'whites' || key === 'blacks' ? '按住 Alt / Option 拖动，查看通道剪切' : undefined}
      onPointerDown={(event) => {
        if ((key !== 'whites' && key !== 'blacks') || event.button !== 0) return;
        setAlternate(event.altKey);
        setClippingSlider(key);
      }}
      onChange={(value) => update({ [key]: value })} />;

  const resetGroup = (group: PhotoDevelopGroup) => update(resetPhotoDevelopGroup(edit, group), false);
  const altReset = (event: React.MouseEvent, group: PhotoDevelopGroup) => {
    if (!event.altKey || finishing) return;
    event.preventDefault();
    resetGroup(group);
  };
  const groupControls = (group: PhotoDevelopGroup, label: string) =>
    <DevelopGroupControls label={label} alternate={alternate} bypassed={Boolean(edit.bypassed[group])} disabled={finishing}
      onPreview={(active) => setHeldGroup(active ? { sourceId, group } : undefined)}
      onReset={() => resetGroup(group)}
      onBypass={() => {
        const bypassed = { ...edit.bypassed };
        if (bypassed[group]) delete bypassed[group];
        else bypassed[group] = true;
        update({ bypassed }, false);
      }} />;

  return <section ref={panelRef} className="photo-develop" aria-label="照片修图" onPointerDownCapture={(event) => {
    if (event.button !== 0 || !(event.target instanceof HTMLInputElement) || event.target.type !== 'range') return;
    window.clearTimeout(rangeRelease.current);
    rangeDown.current = true;
    setDraggingRange(true);
  }} onKeyDown={(event) => {
    if (!presetsOpen && event.key === 'Escape') {
      event.preventDefault();
      if (maskMode && draw) setMaskSelection({ sourceId, id: selectedMask?.id });
      else void close();
    }
    event.stopPropagation();
  }}>
    {source && <header className="develop-toolbar">
        <div className="develop-modes" role="group" aria-label="修图工具">
          <button type="button" aria-label="全局调整" aria-pressed={!maskMode && !cropMode} onClick={() => { toggleCrop(false); setMaskMode(false); setMaskSelection({ sourceId, id: selectedMask?.id }); }}>调整</button>
          <button type="button" aria-keyshortcuts="Shift+W" title="蒙版 (Shift+W)" aria-pressed={maskMode} onClick={() => { toggleCrop(false); setMaskMode(true); }}>蒙版</button>
          <button type="button" aria-keyshortcuts="R" title="裁剪 (R)" aria-pressed={cropMode} onClick={() => toggleCrop(!cropMode)}>裁剪</button>
        </div>
        {!cropMode && <div className="develop-view-tools" role="group" aria-label="预览工具">
          <button type="button" disabled={!preview || finishing} title="对比原图 (反斜杠)" aria-label="对比原图"
            aria-pressed={compare} onClick={() => setCompare((value) => !value)}><Columns2 size={15} /></button>
          <button type="button" disabled={!preview || finishing} aria-keyshortcuts="J" title="剪切警告 (J)" aria-label="剪切警告"
            aria-pressed={showClipping} onClick={() => { setCompare(false); setShowClipping((show) => !show); }}><AlertTriangle size={15} /></button>
        </div>}
    </header>}
    <div ref={controlsRef} className="develop-controls">
        {source && cropMode && <CropPanel geometry={geometry} aspect={cropAspect} locked={cropLocked}
          straighten={straighten} onLocked={setCropLocked} onStraighten={() => setStraighten((value) => !value)}
          onChange={changeGeometry} onDone={() => toggleCrop(false)} />}
        {source && maskMode && <fieldset disabled={finishing}>
          <DevelopMasks masks={edit.masks} selected={selectedMask} draw={draw} overlay={overlay}
            brush={brush} brushSlot={brushSlot} onBrush={(settings) => updateBrush(() => settings)} operation={operation}
            autoAvailable={detectRegions} regions={preview?.maskRegions}
            compositing={compositing} onComposite={(protectMask) => {
              if (!session || !selectedMask) return;
              setCompositing(true);
              setNotice('');
              void window.desktopApi.compositePhotoDevelop({
                sessionId: session.sessionId, sourceId, adjustments: edit, maskId: selectedMask.id, protectMask
              }).then((path) => { if (path) setNotice('已导出蒙版合成 PNG'); },
                (error: unknown) => setNotice(errorText(error))).finally(() => setCompositing(false));
            }}
            onSemantic={(region, onePerson) => {
              if (onePerson) {
                setCompare(false);
                setMaskSelection({ sourceId, id: selectedMask?.id, draw: 'semantic', semanticRegion: region, operation });
              } else finishMask({ kind: 'semantic', region });
            }}
            onOperation={(next) => setMaskSelection({ sourceId, id: selectedMask?.id, operation: next, draw, semanticRegion: selection?.semanticRegion })}
            onSelect={(id) => setMaskSelection({ sourceId, id })} onOverlay={setOverlay}
            onDraw={chooseTool}
            onChange={(masks) => {
              if (!masks.some(({ id }) => id === selectedMask?.id)) setMaskSelection({ sourceId });
              update({ masks });
            }} />
          {session?.backgroundAvailable && selectedMask && <DevelopBackground key={`${sourceId}/${selectedMask.id}`}
            request={{ sessionId: session.sessionId, sourceId, adjustments: edit, maskId: selectedMask.id }}
            onShowResult={onShowBackgroundResult} />}
        </fieldset>}
        {!maskMode && !cropMode && <>
        {source && <fieldset className="develop-group" aria-label="光线" disabled={finishing}>
          <legend><span className="develop-group-heading">
            <span onClick={(event) => altReset(event, 'light')}>光线</span>
            {groupControls('light', '光线')}
          </span></legend>
          {slider('exposure', '曝光', -4, 4, 0.1, 1, 'EV')}
          {LIGHT_SLIDERS.map(([key, label]) => slider(key, label, -100, 100, 1))}
        </fieldset>}
        {source && <fieldset className="develop-group" aria-label="白平衡" disabled={finishing}>
          <legend><span className="develop-group-heading">
            <span onClick={(event) => altReset(event, 'whiteBalance')}>白平衡</span>
            {groupControls('whiteBalance', '白平衡')}
          </span></legend>
          {slider('temperature', '色温', -1, 1, 0.02, 100)}
          {slider('tint', '色调', -1, 1, 0.02, 100)}
        </fieldset>}
        {source && (session?.filmAvailable || edit.film) && <fieldset className="develop-group develop-film"
          aria-label="胶片模拟" disabled={finishing}>
          <legend><span className="develop-group-heading">
            <span onClick={(event) => altReset(event, 'film')}>胶片模拟</span>
            {edit.film && groupControls('film', '胶片模拟')}
          </span></legend>
          <label><span>胶卷</span><select value={edit.film?.stock ?? ''} disabled={!session?.filmAvailable && !edit.film}
            onChange={({ currentTarget: { value } }) => update({ film: value && session?.filmAvailable
              ? { ...(edit.film ?? DEFAULT_FILM), stock: value as typeof DEFAULT_FILM.stock } : undefined })}>
            <option value="">关闭</option>
            <option value="kodak_portra_400" disabled={!session?.filmAvailable}>Kodak Portra 400</option>
            <option value="kodak_ektar_100" disabled={!session?.filmAvailable}>Kodak Ektar 100</option>
          </select></label>
          {edit.film && <fieldset className="develop-film-options" disabled={!session?.filmAvailable}>
            <label><span>相纸</span><select value={edit.film.paper}
              onChange={({ currentTarget: { value } }) => {
                if (edit.film) update({ film: { ...edit.film, paper: value as typeof DEFAULT_FILM.paper } });
              }}>
              <option value="kodak_portra_endura">Kodak Portra Endura</option>
              <option value="kodak_ektacolor_edge">Kodak Ektacolor Edge</option>
            </select></label>
            <div>{(['grain', 'halation'] as const).map((key) => <label key={key}>
              <input type="checkbox" checked={edit.film?.[key]} onChange={({ currentTarget: { checked } }) => {
                if (edit.film) update({ film: { ...edit.film, [key]: checked } });
              }} />
              {key === 'grain' ? '颗粒' : '光晕'}
            </label>)}</div>
          </fieldset>}
        </fieldset>}
        {source && <fieldset className="develop-group" aria-label="基础色彩" disabled={finishing}>
          <legend><span className="develop-group-heading">
            <span onClick={(event) => altReset(event, 'color')}>基础色彩</span>
            {groupControls('color', '基础色彩')}
          </span></legend>
          {([['vibrance', '自然饱和度'], ['saturation', '饱和度']] as const).map(([key, label]) => <DevelopSlider key={key}
            label={label} name={key === 'saturation' ? '全局饱和度' : label} min={-100} max={100} step={1}
            neutral={0} value={edit.color?.[key] ?? 0}
            onChange={(value) => update({ color: { ...(edit.color ?? DEFAULT_COLOR), [key]: value } })} />)}
        </fieldset>}
        {source && <div className="develop-group">{groupControls('curves', '曲线')}<details className="develop-tool" open={sections.curve} onToggle={(event) => onToggleSection('curve', event.currentTarget.open)}>
          <summary onClick={(event) => altReset(event, 'curves')}>曲线</summary>
          <DevelopCurve curves={edit.curves} disabled={finishing} onChange={(curves) => update({ curves })} />
        </details></div>}
        {source && <div className="develop-group">{groupControls('hsl', 'HSL')}<details className="develop-tool" open={sections.hsl} onToggle={(event) => onToggleSection('hsl', event.currentTarget.open)}>
          <summary onClick={(event) => altReset(event, 'hsl')}>HSL</summary>
          <DevelopHsl hsl={edit.hsl} disabled={finishing} onChange={(hsl) => update({ hsl })} />
        </details></div>}
        {source && <div className="develop-group">{groupControls('detail', '细节')}<details className="develop-tool" open={sections.detail}
          onToggle={(event) => onToggleSection('detail', event.currentTarget.open)}>
          <summary onClick={(event) => altReset(event, 'detail')}>细节</summary>
          <DevelopDetail settings={edit.detail ?? DEFAULT_DETAIL} disabled={finishing} onChange={(detail) => update({ detail })}
            onMaskPreview={(active) => { setAlternate(active); setClippingSlider('sharpMask'); }} />
        </details></div>}
        </>}
    </div>
    <footer className="develop-footer">
      <div>
        {saveStatus === 'failed' && <div className="develop-save-error">
          <p role="alert">调整尚未保存。</p>
          <button type="button" className="develop-quiet-button" disabled={finishing} onClick={() => {
            for (const entry of unsaved.current.values()) if (!entry.pending) void save(entry.request);
          }}>重试保存</button>
        </div>}
        {pending ? <p role="status">正在显影…</p>
          : saveStatus === 'saving' ? <p role="status">正在保存调整…</p>
            : saveStatus === 'saved' && !notice ? <p role="status">调整已自动保存</p> : null}
        {failure && <p role="alert">{failure}</p>}
        {preview?.maskWarning && <p role="alert">{preview.maskWarning}</p>}
        {notice && <p role="status">{notice}</p>}
      </div>
    </footer>
    {presetsOpen && <DevelopPresetPage edit={edit} preview={preview} onClose={onClosePresets} onChange={update} />}
  </section>;
}
