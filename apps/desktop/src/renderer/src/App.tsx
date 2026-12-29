import { InspectorSocialLinks } from './inspector-social-links';
import { PhotoArtworkEditor } from './photo-artwork-editor';
import { formatVideoHighlightTime, VideoAdviceList, VideoHighlights } from './video-highlights';
import { FilmComposer, FilmWorkspace, latestVideoProject } from './film-workspace';
import type { AutoFilmProgress, VideoProject } from '@photoallisai/contracts';
import { Fragment, memo, startTransition, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ViewerToolbar } from './viewer-toolbar';
import { openSourceVideoProject, VideoEditor } from './video-editor';
import { PhotoDevelop, type DevelopView } from './photo-develop';
import { DevelopMaskOverlay } from './photo-develop-mask';
import { DevelopCropOverlay } from './photo-develop-crop';
import { developOpenShortcut, type DevelopOpenShortcut } from './photo-develop-shortcuts';
import { PhotoDevelopBadge, PhotoDevelopMenu, useDevelopedImage } from './photo-develop-actions';
import { ASSET_DRAG_TYPE, clearNativeAssetDrag, droppedAssetIds, droppedImageReferences, hasAssetDrag, imageReferenceIds, referenceResultId, setDraggedImageReferences, setNativeAssetDrag } from './asset-drag-session';
import { SmartCollectionEditor } from './smart-collection-editor';
import { AgentPanel } from './agent-panel';
import { useTransientNotice } from './use-transient-notice';
import { CatalogBrowseControls } from './catalog-browse-controls';
import { useCatalogGrouping } from './use-catalog-grouping';
import { useCatalogSocialGrouping } from './use-catalog-social-grouping';
import { layoutJustified, layoutMasonry } from './gallery-layout';
import { browseDimensions, emptyBrowseFilters, groupCatalogPhotos, metadataDimensions, type BrowseFilters } from './catalog-browse';
import { ViewerZoomControl } from './viewer-zoom-control';
import { actualPixelZoom, boundPan, zoomAround } from './viewer-geometry';
import { FileWorkflowControl, FileWorkflowEditor } from './file-workflow-editor';
import { mediaTypeForFormat } from '@photoallisai/contracts';
import type {
  CatalogAsset,
  CatalogAssetPage,
  CatalogImportProgress,
  CopyDisplayedFilesInput,
  FileDetails,
  QuickViewSession,
  CatalogAlbum,
  CatalogSmartCollection,
  CatalogAssetCursor,
  ListCatalogAssetsInput,
  CatalogFolder,
  CatalogNavigationFolder,
  CatalogCompanionPreview,
  CatalogTag,
  AnalysisResult,
  AnalysisRevision,
  GenerationCardSummary,
  GenerationResult,
  TrashedGenerationResult,
  FileOperationHistoryItem,
  BackgroundFileTask,
  CacheActivity,
  PersistedTask,
  TaskPage,
  TaskGroupSummary,
  TaskGroupMembersPage,
  TaskGroupPage,
  PromptTemplate,
  ProviderProfile,
  ExportPreset,
  ExportReport,
  ExportProgress,
  PerformanceSample,
  ImageCacheStats,
  GenerationTrashSummary,
  DiagnosticSnapshot,
  McpStatus,
  SavePromptTemplateInput,
  SaveProviderProfileInput,
  WorkspaceSession,
  WorkspaceTab,
  AppSettings,
  LightroomImportPreview,
  LightroomMapping,
  MenuCommand
} from '@photoallisai/contracts';
import { analysisResultSchema, collectionAnalysisReportSchema, generationResultSchema, agentTaskResultSchema } from '@photoallisai/contracts';
import { groupTaskBatches, batchProgress } from './task-batches';
import { TaskActions, TaskClearButton, TaskBatchButtons, TASKS_CHANGED_EVENT } from './task-actions';
import { applyRetouchPlanPolicy, buildPhotoTemplatePrompt, compareNaturalNames, composeGenerationPrompt, composeShotPrompt, readGenerationIntent, planTemplateForPhoto, prepareTemplateRuleBody, type TemplateRuleDecision, formatRetouchPlan, pickExportResults, selectAll, updateSelection, type ExportSelectionMode, type SelectionIntent, type SelectionState } from '@photoallisai/domain';
import { getLocale, setLocale, t, useLocale, type Locale } from './i18n';
import {
  Aperture,
  Flag,
  ArrowUp,
  ArrowDown,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Clapperboard,
  Columns2,
  PanelsTopLeft,
  Command,
  Copy,
  ExternalLink,
  Download,
  File,
  FilePenLine,
  Folder,
  FolderHeart,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  GalleryHorizontalEnd,
  Grid2X2,
  Heart,
  Image,
  LoaderCircle,
  Info,
  KeyRound,
  Layers3,
  LibraryBig,
  ListFilter,
  Maximize2,
  Minimize2,
  Pause,
  Palette,
  Plus,
  Search,
  Server,
  Settings,
  Square,
  RotateCcw,
  Play,
  Volume2,
  VolumeX,
  Rows3,
  RefreshCw,
  Sparkles,
  Star,
  SunMoon,
  ShieldCheck,
  Tags,
  Trash2,
  WandSparkles,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';

import { photos, type Photo } from './mock-data';
import { analysisFailureMessage, generationFailureMessage, fileOperationFailureMessage } from './error-messages';
import { generationTaskDebug, photoFactsDebug, TemplateDebug, useDeveloperMode } from './template-debug';

const THEME_CHANGE_EVENT = 'photoallisai-theme-change';

function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}` : `${minutes}:${String(remainder).padStart(2, '0')}`;
}
const CATALOG_FILE_NAME_CENTERED_KEY = 'photoallisai.catalog-file-name-centered';
const VIEWER_VERSION_TARGET_KEY = 'photoallisai.viewer-version-target';
const GENERATED_IMAGE_COMPARE_KEY = 'photoallisai.generated-image-compare-parent';
const GENERATED_IMAGE_COMPARE_EVENT = 'photoallisai:generated-image-compare-changed';
const ANALYSIS_DETAILS_OPEN_KEY = 'photoallisai.analysis-details-open';
const SHOOTING_DETAILS_OPEN_KEY = 'photoallisai.shooting-details-open';
const SIDEBAR_SCROLL_KEY = 'photoallisai.sidebar-scroll.v1';
const CATALOG_SCROLL_KEY = 'photoallisai.catalog-scroll.v1';
const CATALOG_SELECTION_KEY = 'photoallisai.catalog-selection.v1';
type CatalogSelection = SelectionState & { automatic?: boolean };
const CATALOG_FILTERS_KEY = 'photoallisai.catalog-filters.v1';
const OPEN_TASK_DRAWER_EVENT = 'photoallisai-open-task-drawer';
const OPERATION_NOTICE_EVENT = 'photoallisai-operation-notice';
const OPEN_CATALOG_VIEWER_EVENT = 'photoallisai:open-catalog-viewer';
const COPY_DISPLAYED_EVENT = 'photoallisai:copy-displayed-files';
const COPY_IMAGE_EVENT = 'photoallisai:copy-displayed-image';
const E2E_DEMO_MODE = new URLSearchParams(window.location.search).get('e2e-demo') === '1';
const DECODED_IMAGE_SOURCES = new Set<string>();
const IMAGE_ASPECT_RATIOS = new Map<string, number>();
const READY_CATALOG_IMAGES = new Map<string, string>();
const CATALOG_RAW_COMPANIONS = new Map<string, Photo>();
const EMPTY_RAW_COMPANIONS: Record<string, Photo> = {};
const IMAGE_METADATA_CACHE_LIMIT = 4_096;
const CATALOG_VERSION_CACHE_LIMIT = 2_048;
function rememberCatalogVersion<T>(cache: Map<string, T>, id: string, value: T): void {
  cache.delete(id);
  cache.set(id, value);
  if (cache.size > CATALOG_VERSION_CACHE_LIMIT) cache.delete(cache.keys().next().value!);
}
function readCatalogScroll(key: string): number {
  try {
    const entries = JSON.parse(localStorage.getItem(CATALOG_SCROLL_KEY) ?? '{}') as Record<string, number>;
    return Math.max(0, Number(entries[key]) || 0);
  } catch { return 0; }
}
function saveCatalogScroll(key: string, top: number): void {
  try {
    const entries = JSON.parse(localStorage.getItem(CATALOG_SCROLL_KEY) ?? '{}') as Record<string, number>;
    delete entries[key];
    entries[key] = Math.max(0, Math.round(top));
    const keys = Object.keys(entries);
    for (const stale of keys.slice(0, -30)) delete entries[stale];
    localStorage.setItem(CATALOG_SCROLL_KEY, JSON.stringify(entries));
  } catch { /* Keep the current scroll position. */ }
}
function rememberDecodedImage(src: string): void {
  DECODED_IMAGE_SOURCES.delete(src);
  DECODED_IMAGE_SOURCES.add(src);
  if (DECODED_IMAGE_SOURCES.size > IMAGE_METADATA_CACHE_LIMIT) DECODED_IMAGE_SOURCES.delete(DECODED_IMAGE_SOURCES.values().next().value!);
}
function rememberImageAspectRatio(src: string, ratio: number): void {
  IMAGE_ASPECT_RATIOS.delete(src);
  IMAGE_ASPECT_RATIOS.set(src, ratio);
  if (IMAGE_ASPECT_RATIOS.size > IMAGE_METADATA_CACHE_LIMIT) IMAGE_ASPECT_RATIOS.delete(IMAGE_ASPECT_RATIOS.keys().next().value!);
}
function rememberCatalogImage(src: string, loadedUrl: string): void {
  READY_CATALOG_IMAGES.delete(src);
  // Request IDs are one-shot cancellation tokens, never reusable image URLs.
  const url = new URL(loadedUrl, window.location.href);
  url.searchParams.delete('requestId');
  url.searchParams.delete('retry');
  READY_CATALOG_IMAGES.set(src, url.toString());
  if (READY_CATALOG_IMAGES.size > IMAGE_METADATA_CACHE_LIMIT) READY_CATALOG_IMAGES.delete(READY_CATALOG_IMAGES.keys().next().value!);
}
const pendingViewerFamilies = new Map<string, Promise<GenerationResult[]>>();
function requestViewerFamily(assetId: string, refresh = false): Promise<GenerationResult[]> {
  const existing = pendingViewerFamilies.get(assetId);
  if (!refresh && existing) return existing;
  const request = window.desktopApi.listGenerationFamily(assetId).finally(() => {
    if (pendingViewerFamilies.get(assetId) === request) pendingViewerFamilies.delete(assetId);
  });
  pendingViewerFamilies.set(assetId, request);
  return request;
}
let activePhotoDragSources: HTMLElement[] = [];
let activePhotoDragPreview: HTMLElement | null = null;
let removePhotoDragEndListeners: (() => void) | null = null;

function finishPhotoDrag(): void {
  removePhotoDragEndListeners?.();
  removePhotoDragEndListeners = null;
  activePhotoDragSources.forEach((element) => element.classList.remove('is-dragging-source'));
  activePhotoDragSources = [];
  activePhotoDragPreview?.remove();
  activePhotoDragPreview = null;
  clearNativeAssetDrag();
}

const FILE_MANAGER_LABEL = navigator.userAgent.includes('Mac') ? '在访达中显示' : '在文件资源管理器中显示';
const DEFAULT_GENERATION_TEMPLATE_BODY = [
  '请基于原图进行专业且写实的修图。',
  '画面分析：{{analysis.summary}}',
  '编辑动作：\n{{analysis.generative_actions}}',
  '补充要求：{{user_instruction}}',
  '必须保留：\n{{preservation_rules}}'
].join('\n');

function preparePhotoDrag(event: React.DragEvent, photo: Pick<Photo, 'id' | 'fileName' | 'src' | 'thumbnailSrc'>, selection: SelectionState, resolveItems?: (ids: string[]) => CopyDisplayedFilesInput['items']): void {
  const assetIds = selection.selectedIds.has(photo.id) ? [...selection.selectedIds] : [photo.id];
  finishPhotoDrag();
  const items = resolveItems?.(assetIds);
  const nativeItems = items?.length === assetIds.length ? {
    items: event.shiftKey ? assetIds.map((assetId) => ({ kind: 'asset' as const, assetId })) : items,
    includeRawPairs: event.shiftKey
  } : undefined;
  const nativeReady = nativeItems && (!nativeItems.items.some((item) => item.kind === 'displayed-asset')
    || window.desktopApi.canStartDisplayedFilesDrag?.(nativeItems) !== false);
  if (nativeItems && nativeReady) {
    // Start with OS file URLs while the mouse button is still down. Chromium
    // cannot reliably hand off an existing HTML drag at the window boundary.
    event.preventDefault();
    const requestId = crypto.randomUUID();
    const unsubscribe = window.desktopApi.onDisplayedFilesDrag((id, paths, preparing) => {
      if (id !== requestId) return;
      if (paths.length) setNativeAssetDrag(assetIds, paths, imageReferenceIds(nativeItems.items));
      else {
        finishPhotoDrag();
        window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: preparing ? '正在准备修后原尺寸图片，完成后可拖出。' : '无法拖出所选文件，请确认文件仍可访问。' }));
      }
    });
    const afterDrop = () => window.setTimeout(() => {
      if (removePhotoDragEndListeners === cleanup) finishPhotoDrag();
    }, 0);
    const afterMouseMove = (mouseEvent: MouseEvent) => {
      if (!mouseEvent.buttons) finishPhotoDrag();
    };
    const cleanup = () => {
      unsubscribe();
      window.removeEventListener('pointerdown', finishPhotoDrag, true);
      window.removeEventListener('mousemove', afterMouseMove, true);
      window.removeEventListener('drop', afterDrop, true);
    };
    window.addEventListener('pointerdown', finishPhotoDrag, true);
    window.addEventListener('mousemove', afterMouseMove, true);
    window.addEventListener('drop', afterDrop, true);
    removePhotoDragEndListeners = cleanup;
    window.desktopApi.startDisplayedFilesDrag(nativeItems, requestId);
    return;
  }
  if (nativeItems && !nativeReady) {
    window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: '正在准备修后原尺寸图片，完成后可拖出。' }));
  }
  const cleanupOnDragEnd = () => finishPhotoDrag();
  window.addEventListener('dragend', cleanupOnDragEnd, true);
  window.addEventListener('blur', cleanupOnDragEnd, { once: true });
  window.addEventListener('mouseup', cleanupOnDragEnd, true);
  removePhotoDragEndListeners = () => {
    window.removeEventListener('dragend', cleanupOnDragEnd, true);
    window.removeEventListener('blur', cleanupOnDragEnd);
    window.removeEventListener('mouseup', cleanupOnDragEnd, true);
  };
  event.dataTransfer.effectAllowed = 'copyMove';
  event.dataTransfer.setData(ASSET_DRAG_TYPE, JSON.stringify(assetIds));
  if (nativeItems) setDraggedImageReferences(event.dataTransfer, nativeItems.items);
  const preview = document.createElement('div');
  preview.className = 'photo-drag-preview photo-drag-booklet';
  const sources = assetIds.slice(0, 4).map((id) => {
    const card = document.querySelector<HTMLElement>(`.catalog-card[data-asset-id="${CSS.escape(id)}"], .catalog-list-row[data-asset-id="${CSS.escape(id)}"]`);
    return card?.querySelector<HTMLImageElement>('img')?.currentSrc || card?.querySelector<HTMLImageElement>('img')?.src;
  }).filter((src): src is string => Boolean(src));
  if (!sources.length) sources.push(photo.thumbnailSrc ?? photo.src);
  sources.forEach((src, index) => {
    const page = document.createElement('span');
    page.className = 'photo-drag-page';
    page.style.setProperty('--page-index', String(index));
    const image = document.createElement('img');
    image.src = src;
    image.alt = '';
    page.append(image);
    preview.append(page);
  });
  const label = document.createElement('span');
  label.className = 'photo-drag-count';
  label.textContent = assetIds.length > 1 ? `${assetIds.length} 张` : photo.fileName;
  preview.append(label);
  document.body.append(preview);
  activePhotoDragPreview = preview;
  activePhotoDragSources = assetIds.flatMap((id) => Array.from(document.querySelectorAll<HTMLElement>(`.catalog-card[data-asset-id="${CSS.escape(id)}"], .catalog-list-row[data-asset-id="${CSS.escape(id)}"]`)));
  activePhotoDragSources.forEach((element) => element.classList.add('is-dragging-source'));
  event.dataTransfer.setDragImage(preview, 30, 24);
}

const FOLDER_APPEARANCE_KEY = 'photoallisai.folder-appearance.v1';
const FOLDER_COLORS = ['none', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'] as const;
type FolderColor = typeof FOLDER_COLORS[number];
type FolderAppearance = { sectionCollapsed: boolean; expandedIds: string[]; collapsedIds: string[]; colors: Record<string, FolderColor> };

function loadFolderAppearance(): FolderAppearance {
  try {
    const saved = JSON.parse(window.localStorage.getItem(FOLDER_APPEARANCE_KEY) ?? '') as Partial<FolderAppearance>;
    const legacy = saved as Partial<FolderAppearance> & { collapsed?: boolean };
    return { sectionCollapsed: Boolean(legacy.sectionCollapsed ?? legacy.collapsed), expandedIds: legacy.expandedIds ?? [], collapsedIds: legacy.collapsedIds ?? [], colors: legacy.colors ?? {} };
  } catch {
    return { sectionCollapsed: false, expandedIds: [], collapsedIds: [], colors: {} };
  }
}

const THEME_PRESETS = [
  { id: 'darkroom-charcoal', category: '专业暗房', name: '炭黑暗房', detail: '细描边 · 图像突出', mode: 'dark', family: 'darkroom', image: 'portrait' },
  { id: 'darkroom-graphite', category: '专业暗房', name: '石墨灰', detail: '压暗面板 · 紧凑', mode: 'dark', family: 'darkroom', image: 'street' },
  { id: 'darkroom-gold', category: '专业暗房', name: '黑金暗房', detail: '暗金点缀 · 细描边', mode: 'dark', family: 'darkroom', image: 'city' },
  { id: 'darkroom-cyan', category: '专业暗房', name: '冷青暗房', detail: '冷青点缀 · 深色 chrome', mode: 'dark', family: 'darkroom', image: 'coast' },
  { id: 'whitebox-paper', category: '极简白盒', name: '纸白', detail: '大留白 · 细线', mode: 'light', family: 'whitebox', image: 'street' },
  { id: 'whitebox-cool', category: '极简白盒', name: '冷灰', detail: '宽松 · 无阴影', mode: 'light', family: 'whitebox', image: 'city' },
  { id: 'whitebox-warm', category: '极简白盒', name: '暖米', detail: '纸感 · 柔和边界', mode: 'light', family: 'whitebox', image: 'portrait' },
  { id: 'whitebox-open', category: '极简白盒', name: '无边框', detail: '开放表面 · 宽松', mode: 'light', family: 'whitebox', image: 'coast' },
  { id: 'film-fuji', category: '胶片工作室', name: '富士青', detail: '暖灰表面 · 等宽数字', mode: 'dark', family: 'film', image: 'coast' },
  { id: 'film-kodak', category: '胶片工作室', name: '柯达暖', detail: '细边框 · 圆角 4', mode: 'light', family: 'film', image: 'mountain' },
  { id: 'film-silver', category: '胶片工作室', name: '银盐灰', detail: '银灰层级 · 等宽数字', mode: 'dark', family: 'film', image: 'portrait' },
  { id: 'film-faded', category: '胶片工作室', name: '过期褪色', detail: '褪色红 · 暖灰表面', mode: 'light', family: 'film', image: 'city' },
  { id: 'east-paper', category: '东方书房', name: '宣纸', detail: '纸感 · 朱砂侧边选中', mode: 'light', family: 'east', image: 'mountain' },
  { id: 'east-ink', category: '东方书房', name: '墨青', detail: '低对比 · 细边框', mode: 'dark', family: 'east', image: 'forest' },
  { id: 'east-vermilion', category: '东方书房', name: '朱砂', detail: '朱砂侧边选中 · 纸感', mode: 'light', family: 'east', image: 'city' },
  { id: 'east-bamboo', category: '东方书房', name: '竹影', detail: '竹绿点缀 · 细边框', mode: 'dark', family: 'east', image: 'forest' },
  { id: 'muted-morandi', category: '低饱和灰调', name: '莫兰迪', detail: '低对比 · 无阴影', mode: 'light', family: 'muted', image: 'portrait' },
  { id: 'muted-salt', category: '低饱和灰调', name: '盐系', detail: '冷灰层级 · 细图标', mode: 'light', family: 'muted', image: 'coast' },
  { id: 'muted-latte', category: '低饱和灰调', name: '奶咖', detail: '奶咖表面 · 宽圆角', mode: 'light', family: 'muted', image: 'mountain' },
  { id: 'muted-rose', category: '低饱和灰调', name: '雾粉', detail: '雾粉点缀 · 无阴影', mode: 'light', family: 'muted', image: 'city' },
  { id: 'neon-cyber', category: '夜行霓虹', name: '赛博蓝紫', detail: '深底 · 蓝紫微光', mode: 'dark', family: 'neon', image: 'street' },
  { id: 'neon-rain', category: '夜行霓虹', name: '霓虹雨', detail: '品红点缀 · 局部微光', mode: 'dark', family: 'neon', image: 'city' },
  { id: 'neon-lamp', category: '夜行霓虹', name: '暖路灯', detail: '暖黄选中 · 深色 chrome', mode: 'dark', family: 'neon', image: 'mountain' },
  { id: 'neon-dawn', category: '夜行霓虹', name: '冷凌晨', detail: '冷蓝点缀 · 高对比', mode: 'dark', family: 'neon', image: 'coast' },
  { id: 'editorial-news', category: '复古编辑部', name: '旧报纸', detail: '纸感 · 衬线标题', mode: 'light', family: 'editorial', image: 'city' },
  { id: 'editorial-hk', category: '复古编辑部', name: '港风红绿', detail: '硬边框 · 紧凑密度', mode: 'dark', family: 'editorial', image: 'street' },
  { id: 'editorial-polaroid', category: '复古编辑部', name: '宝丽来', detail: '奶白表面 · 硬阴影', mode: 'light', family: 'editorial', image: 'portrait' },
  { id: 'editorial-typewriter', category: '复古编辑部', name: '打字机', detail: '墨绿纸面 · 衬线标题', mode: 'dark', family: 'editorial', image: 'mountain' },
  { id: 'future-metal', category: '未来实验室', name: '冷白金属', detail: '硬边 · 金属层级', mode: 'light', family: 'future', image: 'street' },
  { id: 'future-glass', category: '未来实验室', name: '青紫玻璃', detail: '玻璃面板 · 柔和阴影', mode: 'dark', family: 'future', image: 'city' },
  { id: 'future-black', category: '未来实验室', name: '极黑荧光', detail: '极黑底 · 荧光微亮', mode: 'dark', family: 'future', image: 'forest' },
  { id: 'future-blue', category: '未来实验室', name: '单色蓝', detail: '硬边 · 高对比', mode: 'dark', family: 'future', image: 'coast' }
] as const satisfies readonly { id: AppSettings['theme']; category: string; name: string; detail: string; mode: 'dark' | 'light'; family: string; image: string }[];

const THEME_CATEGORIES = ['专业暗房', '极简白盒', '胶片工作室', '东方书房', '低饱和灰调', '夜行霓虹', '复古编辑部', '未来实验室'] as const;

const LEGACY_THEME_MAP: Partial<Record<AppSettings['theme'], AppSettings['theme']>> = {
  'studio-dark': 'darkroom-charcoal', dark: 'darkroom-charcoal',
  'studio-light': 'whitebox-paper', light: 'whitebox-paper',
  'ocean-dark': 'neon-dawn', 'carbon-dark': 'film-silver',
  'porcelain-light': 'east-paper', 'rose-light': 'muted-rose', 'forest-dark': 'east-bamboo'
};

function applyTheme(theme: AppSettings['theme']): void {
  const selectedTheme = LEGACY_THEME_MAP[theme] ?? theme;
  const preset = THEME_PRESETS.find((item) => item.id === selectedTheme);
  const resolved = preset?.mode ?? (theme === 'system'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    : theme);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.skin = preset?.family ?? 'darkroom';
  document.documentElement.dataset.themePreset = preset?.id ?? 'darkroom-charcoal';
}

function applyCatalogFileNameAlignment(centered: boolean): void {
  document.documentElement.dataset.catalogFileNameCentered = String(centered);
}

function catalogFileNameCentered(): boolean {
  try { return localStorage.getItem(CATALOG_FILE_NAME_CENTERED_KEY) !== 'false'; }
  catch { return true; }
}

function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

type ViewerLayout = { leftWidth: number; rightWidth: number; filmstripHeight: number };
const VIEWER_LAYOUT_KEY = 'photoallisai.viewer-layout.v1';
const VIEWER_LAYOUT_CHANGE_EVENT = 'photoallisai-viewer-layout-change';
const DEFAULT_VIEWER_LAYOUT: ViewerLayout = { leftWidth: 224, rightWidth: 300, filmstripHeight: 160 };
function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function loadViewerLayout(): ViewerLayout {
  try {
    const saved = JSON.parse(window.localStorage.getItem(VIEWER_LAYOUT_KEY) ?? '') as Partial<ViewerLayout>;
    return {
      leftWidth: clamp(Number(saved.leftWidth) || DEFAULT_VIEWER_LAYOUT.leftWidth, 160, 420),
      rightWidth: clamp(Number(saved.rightWidth) || DEFAULT_VIEWER_LAYOUT.rightWidth, 240, 520),
      filmstripHeight: clamp(Number(saved.filmstripHeight) || DEFAULT_VIEWER_LAYOUT.filmstripHeight, 72, 320)
    };
  } catch {
    return DEFAULT_VIEWER_LAYOUT;
  }
}

function useViewerLayout(): [ViewerLayout, (key: keyof ViewerLayout, value: number) => void] {
  const [layout, setLayout] = useState<ViewerLayout>(loadViewerLayout);
  const update = useCallback((key: keyof ViewerLayout, value: number) => {
    const limits = key === 'leftWidth' ? [160, 420] : key === 'rightWidth' ? [240, 520] : [72, 320];
    setLayout((current) => {
      const next = { ...current, [key]: clamp(Math.round(value), limits[0]!, limits[1]!) };
      window.localStorage.setItem(VIEWER_LAYOUT_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent<ViewerLayout>(VIEWER_LAYOUT_CHANGE_EVENT, { detail: next }));
      return next;
    });
  }, []);
  useEffect(() => {
    const synchronize = (event: Event) => setLayout((event as CustomEvent<ViewerLayout>).detail);
    window.addEventListener(VIEWER_LAYOUT_CHANGE_EVENT, synchronize);
    return () => window.removeEventListener(VIEWER_LAYOUT_CHANGE_EVENT, synchronize);
  }, []);
  return [layout, update];
}

function PaneSplitter({ orientation, value, minimum, maximum, label, onChange, invert = false }: {
  orientation: 'vertical' | 'horizontal';
  value: number;
  minimum: number;
  maximum: number;
  label: string;
  onChange: (value: number) => void;
  invert?: boolean;
}): React.JSX.Element {
  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const origin = orientation === 'vertical' ? event.clientX : event.clientY;
    const initial = value;
    document.documentElement.classList.add(orientation === 'vertical' ? 'is-resizing-columns' : 'is-resizing-rows');
    const move = (moveEvent: PointerEvent) => {
      const position = orientation === 'vertical' ? moveEvent.clientX : moveEvent.clientY;
      const delta = (position - origin) * (invert ? -1 : 1);
      onChange(initial + delta);
    };
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      document.documentElement.classList.remove('is-resizing-columns', 'is-resizing-rows');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish, { once: true });
    window.addEventListener('pointercancel', finish, { once: true });
  };
  return <div className={`pane-splitter is-${orientation}`} role="separator" tabIndex={0} aria-label={label} aria-orientation={orientation} aria-valuemin={minimum} aria-valuemax={maximum} aria-valuenow={value} onPointerDown={startDrag} onKeyDown={(event) => {
    const previous = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
    const next = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown';
    if (event.key !== previous && event.key !== next) return;
    event.preventDefault();
    const direction = event.key === next ? 1 : -1;
    onChange(value + direction * (invert ? -12 : 12));
  }}><span /></div>;
}

const VIEWER_NAVIGATION_INTERVAL_MS = 110;
const VIEWER_DECODE_SETTLE_MS = 65;

function useViewerNavigationKeys() {
  const navigationKey = useRef('');
  const lastNavigationAt = useRef(-Infinity);
  const [coalesceNavigation, setCoalesceNavigation] = useState(false);
  const noteNavigation = useCallback((event: KeyboardEvent) => {
    navigationKey.current = event.code || event.key;
    const now = performance.now();
    setCoalesceNavigation(event.repeat || now - lastNavigationAt.current < VIEWER_NAVIGATION_INTERVAL_MS);
    lastNavigationAt.current = now;
  }, []);
  useEffect(() => {
    const reset = () => {
      navigationKey.current = '';
      lastNavigationAt.current = -Infinity;
      setCoalesceNavigation(false);
    };
    const release = (event: KeyboardEvent) => {
      if ((event.code || event.key) === navigationKey.current) navigationKey.current = '';
    };
    window.addEventListener('keyup', release, true);
    window.addEventListener('blur', reset);
    window.addEventListener('pointerdown', reset, true);
    return () => {
      window.removeEventListener('keyup', release, true);
      window.removeEventListener('blur', reset);
      window.removeEventListener('pointerdown', reset, true);
    };
  }, []);
  return { navigationKey, noteNavigation, coalesceNavigation };
}

function decodeViewerImage(source: string, priority: 'high' | 'low') {
  const image = new window.Image();
  image.decoding = 'async';
  image.fetchPriority = priority;
  image.src = source;
  const decoded = image.decode().catch((error: unknown) => {
    if (!image.complete || !image.naturalWidth) throw error;
  }).then(() => image);
  return { source, decoded, cancel: () => image.removeAttribute('src') };
}

function BufferedPreviewImage({ src: originalSrc, previewSrc: originalPreviewSrc, nextSrc, exactSource = true, coalesceNavigation = false, alt, className, onReady, onUnavailable }: { src: string; previewSrc?: string | undefined; nextSrc?: string | undefined; exactSource?: boolean; coalesceNavigation?: boolean; alt: string; className: string; onReady?: (image: HTMLImageElement) => void; onUnavailable?: () => void }): React.JSX.Element {
  const [src, previewSrc] = useDevelopedImage(originalSrc, originalPreviewSrc, exactSource) as [string, string | undefined];
  const [displayed, setDisplayed] = useState({ src, alt });
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [showLoading, setShowLoading] = useState(false);
  const [ready, setReady] = useState(() => DECODED_IMAGE_SOURCES.has(src));
  const onReadyRef = useRef(onReady);
  const onUnavailableRef = useRef(onUnavailable);
  const preloaded = useRef<ReturnType<typeof decodeViewerImage> | null>(null);
  useLayoutEffect(() => {
    onReadyRef.current = onReady;
    onUnavailableRef.current = onUnavailable;
  }, [onReady, onUnavailable]);
  useEffect(() => () => preloaded.current?.cancel(), []);
  const visible = displayed;
  useEffect(() => {
    if (!src) return;
    let active = true;
    let loading = preloaded.current?.source === src ? preloaded.current : null;
    if (!loading) preloaded.current?.cancel();
    preloaded.current = null;
    setShowLoading(false);
    const indicatorTimer = window.setTimeout(() => { if (active) setShowLoading(true); }, 1_100);
    const reportUnavailable = () => {
      if (!active) return;
      setFailedSrc(src);
      window.clearTimeout(indicatorTimer);
      setShowLoading(false);
      onUnavailableRef.current?.();
    };
    const load = async () => {
      let image: HTMLImageElement;
      let source = src;
      try {
        loading ??= decodeViewerImage(src, 'high');
        image = await loading.decoded;
      } catch {
        if (!active) return;
        if (!previewSrc || previewSrc === src) {
          reportUnavailable();
          return;
        }
        source = previewSrc;
        loading = decodeViewerImage(source, 'high');
        try { image = await loading.decoded; } catch {
          reportUnavailable();
          return;
        }
      }
      if (!active) return;
      rememberDecodedImage(source);
      if (image.naturalHeight > 0) rememberImageAspectRatio(source, image.naturalWidth / image.naturalHeight);
      onReadyRef.current?.(image);
      setDisplayed({ src: source, alt });
      setFailedSrc(null);
      window.clearTimeout(indicatorTimer);
      setShowLoading(false);
      setReady(true);
    };
    // Selection advances on every keydown. Coalesce only uncached image work
    // so decoder and disk access follow the latest selection during a burst.
    const queued = !loading && coalesceNavigation && !DECODED_IMAGE_SOURCES.has(src)
      ? window.setTimeout(() => void load(), VIEWER_DECODE_SETTLE_MS) : undefined;
    if (queued === undefined) void load();
    return () => {
      active = false;
      window.clearTimeout(indicatorTimer);
      if (queued !== undefined) window.clearTimeout(queued);
      loading?.cancel();
    };
  }, [alt, coalesceNavigation, previewSrc, src]);
  useEffect(() => {
    if (!nextSrc || nextSrc === src || visible.src !== src || !ready) return;
    const queued = window.setTimeout(() => {
      if (document.visibilityState !== 'visible') return;
      preloaded.current?.cancel();
      const next = decodeViewerImage(nextSrc, 'low');
      preloaded.current = next;
      void next.decoded.catch(() => { if (preloaded.current === next) preloaded.current = null; });
    }, VIEWER_NAVIGATION_INTERVAL_MS);
    return () => window.clearTimeout(queued);
  }, [nextSrc, ready, src, visible.src]);
  return <>{visible.src ? <img className={`${className} buffered-image${ready || DECODED_IMAGE_SOURCES.has(visible.src) ? ' is-ready' : ''}`} src={visible.src} alt={visible.alt} draggable={false} onLoad={(event) => { rememberDecodedImage(visible.src); if (event.currentTarget.naturalHeight > 0) rememberImageAspectRatio(visible.src, event.currentTarget.naturalWidth / event.currentTarget.naturalHeight); setReady(true); onReadyRef.current?.(event.currentTarget); }} onError={() => setReady(false)} /> : null}{failedSrc === src && <div className="preview-unavailable"><Image size={36} /><strong>预览暂不可用</strong><span>图像服务将在后台生成屏幕预览</span></div>}{showLoading && <span className="preview-loading" aria-label="正在载入下一张照片"><span className="working-pulse" /></span>}</>;
}

const catalogImageVisibility = new Map<Element, (visible: boolean) => void>();
const catalogImageObservers = new Map<Element | null, { observer: IntersectionObserver; count: number }>();
const catalogImageUpgradeVisibility = new Map<Element, (visible: boolean) => void>();
const catalogImageUpgradeObservers = new Map<Element | null, { observer: IntersectionObserver; count: number }>();
const catalogScrollMotion = new WeakMap<Element, { at: number; top: number; fast: boolean }>();
const CATALOG_THUMBNAIL_SCROLL_IDLE_MS = 120;
const CATALOG_GROUP_PAGE_SETTLE_MS = 220;

function catalogScrollIdleDelay(grid: Element | null | undefined, visible = false): number {
  const motion = grid && catalogScrollMotion.get(grid);
  if (!motion || visible && !motion.fast) return 0;
  return Math.max(0, CATALOG_THUMBNAIL_SCROLL_IDLE_MS - (performance.now() - motion.at));
}

function VideoDurationBadge({ assetId, modifiedAt, sizeBytes }: { assetId: string; modifiedAt?: number | undefined; sizeBytes?: number | undefined }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  const [duration, setDuration] = useState<number | null>();
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let active = true;
    let requested = false;
    let thumbnail: HTMLImageElement | undefined;
    let timer: number | undefined;
    setDuration(undefined);
    const load = () => {
      if (requested) return;
      requested = true;
      window.clearTimeout(timer);
      void window.desktopApi.getCatalogVideoDuration(assetId).then((seconds) => {
        if (active) setDuration(seconds);
      }).catch(() => { if (active) setDuration(null); });
    };
    const loadAfterThumbnail = () => {
      thumbnail = element.parentElement?.querySelector('img') ?? undefined;
      if (!thumbnail || thumbnail.complete && thumbnail.naturalWidth > 0) { load(); return; }
      // A cold thumbnail usually probes the same file first. Let it keep priority.
      thumbnail.addEventListener('load', load, { once: true });
      thumbnail.addEventListener('error', load, { once: true });
      timer = window.setTimeout(load, 1_500);
    };
    const root = element.closest('.catalog-grid, .catalog-list-view, .filmstrip');
    const observer = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer?.disconnect();
      loadAfterThumbnail();
    }, { root, rootMargin: '150px' }) : undefined;
    if (observer) observer.observe(element);
    else loadAfterThumbnail();
    return () => {
      active = false;
      observer?.disconnect();
      window.clearTimeout(timer);
      thumbnail?.removeEventListener('load', load);
      thumbnail?.removeEventListener('error', load);
    };
  }, [assetId, modifiedAt, sizeBytes]);
  const label = duration === undefined ? '视频时长读取中' : duration === null ? '视频时长不可用' : `视频时长 ${formatMediaTime(duration)}`;
  return <span ref={ref} className="catalog-video-duration" aria-label={label}>{duration != null ? formatMediaTime(duration) : ''}</span>;
}

function VideoHoverPreview({ assetId }: { assetId: string }): React.JSX.Element {
  const [active, setActive] = useState(false);
  const [ready, setReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const startTimer = useRef<number | null>(null);
  const targetRatio = useRef(0.5);
  const targetTime = useRef<number | null>(null);
  const seek = useCallback(() => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const time = Math.min(video.duration * 0.98, Math.max(0, targetRatio.current * video.duration));
    targetTime.current = time;
    if (!video.seeking && Math.abs(video.currentTime - time) > 0.04) video.currentTime = time;
  }, []);
  const updatePosition = (event: React.PointerEvent<HTMLSpanElement>) => {
    if (event.pointerType !== 'mouse' || event.buttons !== 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width > 0) targetRatio.current = clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
    seek();
  };
  const begin = (event: React.PointerEvent<HTMLSpanElement>) => {
    if (event.pointerType !== 'mouse' || event.buttons !== 0) return;
    updatePosition(event);
    if (startTimer.current !== null) window.clearTimeout(startTimer.current);
    startTimer.current = window.setTimeout(() => {
      startTimer.current = null;
      setReady(false);
      setActive(true);
    }, 180);
  };
  const end = () => {
    if (startTimer.current !== null) window.clearTimeout(startTimer.current);
    startTimer.current = null;
    targetTime.current = null;
    setActive(false);
    setReady(false);
  };
  useEffect(() => () => { if (startTimer.current !== null) window.clearTimeout(startTimer.current); }, []);
  return <span className={`catalog-video-hover${ready ? ' is-ready' : ''}`} aria-label="悬浮预览视频" onPointerEnter={begin} onPointerMove={updatePosition} onPointerLeave={end}>
    {active && <video ref={videoRef} src={`photovideo://asset/${assetId}`} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true" onLoadedMetadata={seek} onLoadedData={() => {
      const video = videoRef.current;
      const target = targetTime.current;
      if (video && target !== null && !video.seeking && Math.abs(video.currentTime - target) <= 0.04) setReady(true);
    }} onSeeked={() => {
      const video = videoRef.current;
      const latest = targetTime.current;
      if (video && latest !== null && Math.abs(video.currentTime - latest) > 0.35) { seek(); return; }
      setReady(true);
    }} onError={end} />}
  </span>;
}

function CatalogImageImpl({ src: originalSrc, previewSrc: originalPreviewSrc, alt = '', onAspectRatio, eager = false }: { src: string; previewSrc?: string; alt?: string; onAspectRatio?: ((ratio: number) => void) | undefined; eager?: boolean }): React.JSX.Element {
  const [src, previewSrc] = useDevelopedImage(originalSrc, originalPreviewSrc) as [string, string | undefined];
  const ref = useRef<HTMLImageElement>(null);
  const lastLoadedSrc = useRef<string | null>(null);
  const [nearViewport, setNearViewport] = useState(false);
  const [inViewport, setInViewport] = useState(false);
  const [request, setRequest] = useState<{ src: string; id: string; attempt: number; visible: boolean }>();
  const [displayed, setDisplayed] = useState<{ base: string; src: string; ready: boolean } | undefined>(() => {
    const cached = READY_CATALOG_IMAGES.get(src);
    return cached ? { base: src, src: cached, ready: true } : undefined;
  });
  const [outgoingSrc, setOutgoingSrc] = useState<string | null>(null);
  const [upgradeSrc, setUpgradeSrc] = useState<string | null>(null);
  const [retry, setRetry] = useState<{ src: string; attempt: number }>({ src, attempt: 0 });
  const [retryReady, setRetryReady] = useState(false);
  const onAspectRatioRef = useRef(onAspectRatio);
  useLayoutEffect(() => { onAspectRatioRef.current = onAspectRatio; }, [onAspectRatio]);
  useEffect(() => {
    if (!outgoingSrc) return;
    const timer = window.setTimeout(() => setOutgoingSrc(null), 150);
    return () => window.clearTimeout(timer);
  }, [outgoingSrc]);
  useEffect(() => { setRetry({ src, attempt: 0 }); setRetryReady(false); }, [src]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = element.closest('.catalog-grid, .catalog-list-view, .filmstrip');
    let entry = catalogImageObservers.get(root);
    if (!entry) {
      const observer = new IntersectionObserver((entries) => {
        for (const item of entries) catalogImageVisibility.get(item.target)?.(item.isIntersecting);
      }, { root, rootMargin: root?.classList.contains('filmstrip') ? '0px 700px' : root ? '300px 0px 900px 0px' : '300px' });
      entry = { observer, count: 0 };
      catalogImageObservers.set(root, entry);
    }
    entry.count += 1;
    catalogImageVisibility.set(element, setNearViewport);
    entry.observer.observe(element);
    if (!previewSrc) return () => {
      entry.observer.unobserve(element);
      catalogImageVisibility.delete(element);
      entry.count -= 1;
      if (entry.count === 0) { entry.observer.disconnect(); catalogImageObservers.delete(root); }
    };
    let upgradeEntry = catalogImageUpgradeObservers.get(root);
    if (!upgradeEntry) {
      const observer = new IntersectionObserver((entries) => {
        for (const item of entries) catalogImageUpgradeVisibility.get(item.target)?.(item.isIntersecting);
      }, { root });
      upgradeEntry = { observer, count: 0 };
      catalogImageUpgradeObservers.set(root, upgradeEntry);
    }
    upgradeEntry.count += 1;
    catalogImageUpgradeVisibility.set(element, setInViewport);
    upgradeEntry.observer.observe(element);
    return () => {
      entry.observer.unobserve(element);
      catalogImageVisibility.delete(element);
      entry.count -= 1;
      if (entry.count === 0) { entry.observer.disconnect(); catalogImageObservers.delete(root); }
      upgradeEntry.observer.unobserve(element);
      catalogImageUpgradeVisibility.delete(element);
      upgradeEntry.count -= 1;
      if (upgradeEntry.count === 0) { upgradeEntry.observer.disconnect(); catalogImageUpgradeObservers.delete(root); }
    };
  }, [previewSrc]);
  const cachedSrc = READY_CATALOG_IMAGES.get(src);
  const current = displayed?.base === src ? displayed : cachedSrc ? { base: src, src: cachedSrc, ready: true } : undefined;
  const shouldRequest = nearViewport || eager;
  useEffect(() => {
    if (!shouldRequest || current?.ready) { setRequest(undefined); return; }
    const id = crypto.randomUUID();
    setRequest({ src, id, attempt: retry.attempt, visible: true });
    return () => window.desktopApi.cancelPreviewRequest(id);
  }, [shouldRequest, src, retry.attempt, current?.ready]);
  useEffect(() => {
    if (retry.src !== src || retry.attempt === 0 || !nearViewport) return;
    const timer = window.setTimeout(() => setRetryReady(true), Math.min(150 * 2 ** Math.min(retry.attempt - 1, 4), 2_000));
    return () => window.clearTimeout(timer);
  }, [nearViewport, retry, src]);
  useEffect(() => {
    const element = ref.current;
    if (!element || !previewSrc || !inViewport) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      const ratio = IMAGE_ASPECT_RATIOS.get(src);
      const longEdge = ratio ? Math.max(Math.min(width, height * ratio), Math.min(height, width / ratio)) : Math.max(width, height);
      const neededPixels = longEdge * window.devicePixelRatio;
      const next = neededPixels <= 384 ? null : neededPixels <= 1024 && previewSrc.startsWith('photoasset://preview/')
        ? previewSrc.replace('photoasset://preview/', 'photoasset://medium/') : previewSrc;
      setUpgradeSrc((current) => current === next ? current : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [inViewport, previewSrc, src, displayed?.ready]);
  useEffect(() => {
    if (!upgradeSrc || !inViewport || displayed?.base !== src || !displayed.ready || displayed.src === upgradeSrc) return;
    let active = true;
    const image = new window.Image();
    // Wait for zoom gestures to settle before requesting a larger disk preview.
    const timer = window.setTimeout(() => {
      image.onload = async () => {
        try { await image.decode(); } catch { /* A loaded image remains usable if decode rejects. */ }
        if (active) setDisplayed({ base: src, src: upgradeSrc, ready: true });
      };
      image.src = upgradeSrc;
    }, 180);
    return () => { active = false; window.clearTimeout(timer); image.onload = null; image.onerror = null; };
  }, [displayed, inViewport, upgradeSrc, src]);
  const prioritizedSrc = request?.visible && src.startsWith('photoasset://') ? `${src}${src.includes('?') ? '&' : '?'}priority=visible` : src;
  const retryUrl = retry.src === src && retry.attempt > 0 && retryReady ? `${prioritizedSrc}${prioritizedSrc.includes('?') ? '&' : '?'}retry=${retry.attempt}` : undefined;
  const requestedUrl = request?.src === src && request.attempt === retry.attempt
    ? retryUrl ?? (retry.attempt > 0 ? undefined : prioritizedSrc)
    : undefined;
  const trackedUrl = requestedUrl?.startsWith('photoasset://') ? `${requestedUrl}${requestedUrl.includes('?') ? '&' : '?'}requestId=${request!.id}` : requestedUrl;
  const previousSrc = current?.ready ? outgoingSrc : displayed?.ready ? displayed.src : null;
  return <>{previousSrc && <img className={`catalog-image-previous${current?.ready ? ' is-fading' : ''}`} src={previousSrc} alt="" aria-hidden="true" />}
  <img ref={ref} className={current?.ready ? 'is-ready' : ''} src={current?.ready ? current.src : nearViewport || eager ? trackedUrl : undefined} alt={alt} decoding="async" onError={(event) => {
    if (!event.currentTarget.getAttribute('src') || !src.startsWith('photoasset://') || retry.src !== src) return;
    if (lastLoadedSrc.current && lastLoadedSrc.current !== event.currentTarget.src) {
      setDisplayed({ base: src, src: lastLoadedSrc.current, ready: true });
      setUpgradeSrc(null);
      return;
    }
    READY_CATALOG_IMAGES.delete(src);
    setDisplayed({ base: src, src: '', ready: false });
    setRetryReady(false);
    setRetry({ src, attempt: retry.attempt + 1 });
  }} onLoad={(event) => {
    const image = event.currentTarget;
    if (!image.getAttribute('src')) return;
    lastLoadedSrc.current = image.src;
    rememberCatalogImage(src, image.src);
    rememberDecodedImage(src);
    if (displayed?.ready && displayed.base !== src) setOutgoingSrc(displayed.src);
    setDisplayed((previous) => previous?.base === src && previous.ready ? previous : { base: src, src: image.src, ready: true });
    if (image.naturalWidth > 0 && image.naturalHeight > 0 && onAspectRatioRef.current) {
      const ratio = image.naturalWidth / image.naturalHeight;
      rememberImageAspectRatio(src, ratio);
      onAspectRatioRef.current(ratio);
    }
  }} /></>;
}
const CatalogImage = memo(CatalogImageImpl, (previous, next) => previous.src === next.src && previous.previewSrc === next.previewSrc && previous.alt === next.alt && previous.eager === next.eager && Boolean(previous.onAspectRatio) === Boolean(next.onAspectRatio));

function GalleryThumbnail({ src: originalSrc, previewSrc: originalPreviewSrc, alt = '', eager = false }: { src: string; previewSrc?: string; alt?: string; eager?: boolean }): React.JSX.Element {
  const [src, previewSrc] = useDevelopedImage(originalSrc, originalPreviewSrc) as [string, string | undefined];
  const ref = useRef<HTMLImageElement>(null);
  const cached = READY_CATALOG_IMAGES.get(src);
  const [near, setNear] = useState(eager);
  const [visible, setVisible] = useState(eager);
  const visibleAtRequest = useRef(eager);
  const [displayed, setDisplayed] = useState(cached ?? '');
  const [request, setRequest] = useState('');
  const completedRequest = useRef('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = element.closest('.catalog-grid');
    let nearEntry = catalogImageObservers.get(root);
    if (!nearEntry) {
      nearEntry = { observer: new IntersectionObserver((entries) => {
        for (const entry of entries) catalogImageVisibility.get(entry.target)?.(entry.isIntersecting);
      }, { root, rootMargin: '200px 0px 450px 0px' }), count: 0 };
      catalogImageObservers.set(root, nearEntry);
    }
    let visibleEntry = catalogImageUpgradeObservers.get(root);
    if (!visibleEntry) {
      visibleEntry = { observer: new IntersectionObserver((entries) => {
        for (const entry of entries) catalogImageUpgradeVisibility.get(entry.target)?.(entry.isIntersecting);
      }, { root }), count: 0 };
      catalogImageUpgradeObservers.set(root, visibleEntry);
    }
    nearEntry.count += 1;
    visibleEntry.count += 1;
    catalogImageVisibility.set(element, setNear);
    catalogImageUpgradeVisibility.set(element, (inViewport) => {
      visibleAtRequest.current = inViewport;
      setVisible(inViewport);
    });
    nearEntry.observer.observe(element);
    visibleEntry.observer.observe(element);
    return () => {
      nearEntry.observer.unobserve(element);
      visibleEntry.observer.unobserve(element);
      catalogImageVisibility.delete(element);
      catalogImageUpgradeVisibility.delete(element);
      if (--nearEntry.count === 0) { nearEntry.observer.disconnect(); catalogImageObservers.delete(root); }
      if (--visibleEntry.count === 0) { visibleEntry.observer.disconnect(); catalogImageUpgradeObservers.delete(root); }
    };
  }, []);
  const shouldRequest = near || eager;
  useEffect(() => {
    if (displayed) return;
    if (!shouldRequest) { setRequest(''); return; }
    const id = src.startsWith('photoasset://') ? crypto.randomUUID() : undefined;
    const grid = ref.current?.closest('.catalog-grid');
    let url: string | undefined;
    let timer: number | undefined;
    const start = () => {
      const idleDelay = catalogScrollIdleDelay(grid, visibleAtRequest.current);
      if (idleDelay > 0) {
        timer = window.setTimeout(start, idleDelay);
        return;
      }
      const params = new URLSearchParams();
      if (retry) params.set('retry', String(retry));
      if (id) {
        params.set('requestId', id);
        if (visibleAtRequest.current) params.set('priority', 'visible');
      }
      url = params.size ? `${src}${src.includes('?') ? '&' : '?'}${params}` : src;
      setRequest(url);
    };
    if (retry) timer = window.setTimeout(start, Math.min(250 * 2 ** retry, 4000));
    else if (catalogScrollIdleDelay(grid) > 0) timer = window.setTimeout(start, 75);
    else if (eager || visibleAtRequest.current) start();
    else timer = window.setTimeout(start, 55);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (id && url && completedRequest.current !== url) window.desktopApi.cancelPreviewRequest(id);
    };
  }, [displayed, eager, retry, shouldRequest, src]);
  useEffect(() => {
    const element = ref.current;
    if (!element || !previewSrc || !visible || !displayed) return;
    let active = true;
    let timer = 0;
    let loading: HTMLImageElement | undefined;
    let requestId: string | undefined;
    const grid = element.closest('.catalog-grid');
    const upgrade = () => {
      const pixels = Math.max(element.clientWidth, element.clientHeight) * window.devicePixelRatio;
      const next = pixels <= 384 ? null : pixels <= 1024 && previewSrc.startsWith('photoasset://preview/')
        ? previewSrc.replace('photoasset://preview/', 'photoasset://medium/') : previewSrc;
      if (!next || next === displayed || displayed.startsWith(`${next}${next.includes('?') ? '&' : '?'}requestId=`) || loading) return;
      window.clearTimeout(timer);
      const startUpgrade = () => {
        const idleDelay = catalogScrollIdleDelay(grid);
        if (idleDelay > 0) { timer = window.setTimeout(startUpgrade, idleDelay); return; }
        const image = new window.Image();
        loading = image;
        requestId = next.startsWith('photoasset://') ? crypto.randomUUID() : undefined;
        image.onload = () => {
          requestId = undefined;
          void image.decode().catch(() => undefined).then(() => {
            if (active) { rememberCatalogImage(src, image.src); setDisplayed(image.src); }
          });
        };
        image.onerror = () => { loading = undefined; requestId = undefined; };
        image.src = requestId ? `${next}${next.includes('?') ? '&' : '?'}requestId=${requestId}` : next;
      };
      timer = window.setTimeout(startUpgrade, 240);
    };
    upgrade();
    const observer = new ResizeObserver(upgrade);
    observer.observe(element);
    return () => {
      active = false;
      window.clearTimeout(timer);
      observer.disconnect();
      if (requestId) window.desktopApi.cancelPreviewRequest(requestId);
      if (loading) { loading.onload = null; loading.onerror = null; }
    };
  }, [displayed, previewSrc, src, visible]);
  return <img ref={ref} src={displayed || (shouldRequest ? request : '') || undefined} alt={alt} decoding="async" draggable={false}
    className={displayed ? 'is-ready' : ''}
    onLoad={(event) => {
      const loaded = event.currentTarget.src;
      if (!displayed && request) {
        completedRequest.current = request;
        rememberCatalogImage(src, loaded);
        setDisplayed(loaded);
      }
    }}
    onError={() => {
      if (displayed || !shouldRequest || !request) return;
      completedRequest.current = request;
      setRequest('');
      setRetry((attempt) => attempt + 1);
    }} />;
}

type CompareMode = 'single' | 'split';
type CatalogSort = 'modifiedAt' | 'fileName' | 'rating';
type CatalogViewMode = 'list' | 'grid' | 'masonry' | 'justified';
const photoColorNames: Record<NonNullable<Photo['labelColor']>, string> = { red: '红色', yellow: '黄色', green: '绿色', blue: '蓝色', purple: '紫色' };
const photoColorName = (color: Photo['labelColor']): string => color ? photoColorNames[color] : '无';
function MenuShortcut({ keys }: { keys: string }): React.JSX.Element {
  return <kbd className="context-menu-shortcut" aria-hidden="true">{keys}</kbd>;
}
const copyShortcut = navigator.platform.includes('Mac') ? '⌘C' : 'Ctrl+C';
const aiShortcut = (key: string): string => navigator.platform.includes('Mac') ? `⌘⌥${key}` : `Ctrl+Alt+${key}`;
function isViewerVideoSlider(target: EventTarget | null): boolean {
  return target instanceof Element && target.matches('.video-controls .video-seek, .video-controls .video-volume');
}
function shortcutBlocked(event: KeyboardEvent, allowRepeat = false, allowVideoSlider = false): boolean {
  return event.defaultPrevented || (!allowRepeat && event.repeat) || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], .tag-editor-popover') !== null ||
    event.target instanceof Element && !(allowVideoSlider && isViewerVideoSlider(event.target)) &&
      Boolean(event.target.closest('input, textarea, select, .photo-develop, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'));
}

type ShortcutScope = 'global' | 'catalog' | 'viewer' | 'video-editor' | 'workflow';
type ShortcutAction =
  | 'selectAll' | 'clearSelection' | 'openViewer' | 'toggleFavorite' | 'rename'
  | 'gridView' | 'listView' | 'fitViewer' | 'actualViewer' | 'showOriginal' | 'editMedia'
  | 'videoPlayPause' | 'videoSplit' | 'videoKeepLeft' | 'videoKeepRight' | 'videoDeleteClip' | 'videoUndo' | 'videoRedo' | 'videoCrop' | 'videoFrameBack' | 'videoFrameForward' | 'videoZoomIn' | 'videoZoomOut' | 'videoFitTimeline' | 'videoToggleSnap'
  | 'nextPhoto' | 'previousPhoto' | 'setPicked' | 'setRejected' | 'clearFlag'
  | 'rate0' | 'rate1' | 'rate2' | 'rate3' | 'rate4' | 'rate5'
  | 'analyze' | 'generate' | 'addToWorkflow' | 'togglePanels' | 'toggleLeftPanel' | 'toggleRightPanel';
type ShortcutDefinition = { action: ShortcutAction; scope: ShortcutScope; label: string; description: string; defaultValue: string };
const SHORTCUTS_STORAGE_KEY = 'photoallisai.shortcuts.v1';
const SHORTCUTS_CHANGED_EVENT = 'photoallisai:shortcuts-changed';
const shortcutDefinitions: ShortcutDefinition[] = [
  { action: 'selectAll', scope: 'global', label: '选择全部', description: '选择当前列表中的全部项目', defaultValue: 'Mod+A' },
  { action: 'clearSelection', scope: 'global', label: '取消选择', description: '清除当前选择（Lightroom：Command/Control + D）', defaultValue: 'Mod+D' },
  { action: 'openViewer', scope: 'catalog', label: '打开看图', description: '打开当前焦点照片', defaultValue: 'Space' },
  { action: 'toggleFavorite', scope: 'catalog', label: '切换收藏', description: '切换选中照片的收藏状态', defaultValue: 'B' },
  { action: 'rename', scope: 'catalog', label: '重命名', description: '重命名选中照片或文件夹', defaultValue: 'F2' },
  { action: 'gridView', scope: 'catalog', label: '网格视图', description: '切换图库网格视图', defaultValue: 'G' },
  { action: 'listView', scope: 'catalog', label: '列表视图', description: '切换图库列表视图', defaultValue: 'E' },
  { action: 'previousPhoto', scope: 'viewer', label: '上一张', description: '切换到上一张照片或视频', defaultValue: 'ArrowLeft' },
  { action: 'nextPhoto', scope: 'viewer', label: '下一张', description: '切换到下一张照片或视频', defaultValue: 'ArrowRight' },
  { action: 'fitViewer', scope: 'viewer', label: '适应窗口', description: '将照片适应看图窗口', defaultValue: 'F' },
  { action: 'actualViewer', scope: 'viewer', label: '实际像素', description: '切换实际像素显示', defaultValue: 'Z' },
  { action: 'showOriginal', scope: 'viewer', label: '临时查看原图', description: '按住查看原图或前一版本', defaultValue: 'O' },
  { action: 'editMedia', scope: 'viewer', label: '编辑视频', description: '播放视频时打开剪辑工程', defaultValue: 'D' },
  { action: 'videoPlayPause', scope: 'video-editor', label: '播放/暂停', description: '控制预览播放', defaultValue: 'Space' },
  { action: 'videoSplit', scope: 'video-editor', label: '分割片段', description: '在播放指针位置分割选中片段', defaultValue: 'S' },
  { action: 'videoKeepLeft', scope: 'video-editor', label: '保留播放头左侧', description: '移除播放头右侧全部内容', defaultValue: 'Q' },
  { action: 'videoKeepRight', scope: 'video-editor', label: '保留播放头右侧', description: '移除播放头左侧全部内容', defaultValue: 'W' },
  { action: 'videoDeleteClip', scope: 'video-editor', label: '删除片段', description: '从时间轴移除选中片段', defaultValue: 'Delete' },
  { action: 'videoUndo', scope: 'video-editor', label: '撤销', description: '撤销上一步时间轴编辑', defaultValue: 'Mod+Z' },
  { action: 'videoRedo', scope: 'video-editor', label: '重做', description: '重做已撤销的编辑', defaultValue: 'Mod+Shift+Z' },
  { action: 'videoCrop', scope: 'video-editor', label: '裁剪模式', description: '切换画面裁剪工具', defaultValue: 'C' },
  { action: 'videoFrameBack', scope: 'video-editor', label: '前一帧', description: '播放头向前移动一帧', defaultValue: 'ArrowLeft' },
  { action: 'videoFrameForward', scope: 'video-editor', label: '后一帧', description: '播放头向后移动一帧', defaultValue: 'ArrowRight' },
  { action: 'videoZoomIn', scope: 'video-editor', label: '时间线放大', description: '放大时间线视图', defaultValue: 'Shift++' },
  { action: 'videoZoomOut', scope: 'video-editor', label: '时间线缩小', description: '缩小时间线视图', defaultValue: '-' },
  { action: 'videoFitTimeline', scope: 'video-editor', label: '适配整段时间线', description: '让全部片段适合可见时间线宽度', defaultValue: 'Shift+Z' },
  { action: 'videoToggleSnap', scope: 'video-editor', label: '切换吸附', description: '切换播放头和编辑边缘吸附', defaultValue: 'N' },
  { action: 'setPicked', scope: 'catalog', label: '标记留用', description: '将选中照片标记为留用', defaultValue: 'P' },
  { action: 'setRejected', scope: 'catalog', label: '标记排除', description: '将选中照片标记为排除', defaultValue: 'X' },
  { action: 'clearFlag', scope: 'catalog', label: '清除旗标', description: '清除选中照片的旗标', defaultValue: 'U' },
  ...([0, 1, 2, 3, 4, 5] as const).map((rating) => ({ action: `rate${rating}` as ShortcutAction, scope: 'catalog' as ShortcutScope, label: `${rating} 星`, description: `将选中照片设置为 ${rating} 星`, defaultValue: String(rating) })),
  { action: 'analyze', scope: 'workflow', label: 'AI 分析', description: '分析选中照片', defaultValue: 'Mod+Alt+A' },
  { action: 'generate', scope: 'workflow', label: '生成 AI 版本', description: '按默认方案生成 AI 版本', defaultValue: 'Mod+Alt+G' },
  { action: 'addToWorkflow', scope: 'workflow', label: '加入图片生成', description: '将选中照片加入图片生成队列', defaultValue: 'Mod+Alt+B' },
  { action: 'togglePanels', scope: 'global', label: '隐藏/恢复两侧栏', description: '同时隐藏或恢复左右侧栏', defaultValue: 'Tab' },
  { action: 'toggleLeftPanel', scope: 'global', label: '切换左侧栏', description: '单独切换左侧栏', defaultValue: 'Shift+L' },
  { action: 'toggleRightPanel', scope: 'global', label: '切换右侧栏', description: '单独切换右侧栏', defaultValue: 'Shift+R' }
];
const defaultShortcutMap = Object.fromEntries(shortcutDefinitions.map((item) => [item.action, item.defaultValue])) as Record<ShortcutAction, string>;
function loadShortcutMap(): Record<ShortcutAction, string> {
  try {
    const saved = JSON.parse(window.localStorage.getItem(SHORTCUTS_STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    const { editVideo, ...bindings } = saved;
    if (typeof bindings.editMedia !== 'string' && typeof editVideo === 'string') bindings.editMedia = editVideo;
    return Object.fromEntries(shortcutDefinitions.map((item) => [item.action, typeof bindings[item.action] === 'string' ? bindings[item.action] : item.defaultValue])) as Record<ShortcutAction, string>;
  } catch { return { ...defaultShortcutMap }; }
}
function normalizeShortcutEvent(event: KeyboardEvent): string | null {
  const key = event.key === ' ' ? 'Space' : event.key === 'Esc' ? 'Escape' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (['Control', 'Meta', 'Shift', 'Alt'].includes(key)) return null;
  const parts: string[] = [];
  if (event.metaKey || event.ctrlKey) parts.push('Mod');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}
function shortcutMatches(event: KeyboardEvent, value: string): boolean {
  return normalizeShortcutEvent(event) === value;
}
function shortcutDisplay(value: string): string {
  return value.replaceAll('Mod', navigator.platform.includes('Mac') ? '⌘' : 'Ctrl').replaceAll('Alt', navigator.platform.includes('Mac') ? '⌥' : 'Alt').replaceAll('Shift', '⇧').replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('Space', '空格');
}
function ContextMenuSurface({ children, style, ...props }: React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const position = () => {
      const bounds = element.getBoundingClientRect();
      element.style.left = `${Math.max(8, Math.min(Number(style?.left) || 8, window.innerWidth - bounds.width - 8))}px`;
      element.style.top = `${Math.max(8, Math.min(Number(style?.top) || 8, window.innerHeight - bounds.height - 8))}px`;
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(element);
    window.addEventListener('resize', position);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); };
  }, [style?.left, style?.top]);
  return createPortal(<div {...props} ref={ref} style={{ ...style, zIndex: 1100, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}>{children}</div>, document.body);
}

function PhotoFlag({ photo }: { photo: Photo }): React.JSX.Element | null {
  if (!photo.flag || photo.flag === 'unflagged') return null;
  return <span className={`photo-flag-badge is-${photo.flag}`} aria-label={photo.flag === 'picked' ? '留用' : '排除'}><Flag size={12} fill="currentColor" />{photo.flag === 'rejected' && <X size={9} />}</span>;
}
const catalogColumns = [
  { id: 'thumbnail', label: '缩略图', width: '58px' },
  { id: 'name', label: '文件', width: 'minmax(160px, 1fr)' },
  { id: 'format', label: '格式', width: '70px' },
  { id: 'rating', label: '评分', width: '70px' },
  { id: 'tags', label: '标签', width: '160px' },
  { id: 'analysis', label: '分析', width: '260px' },
  { id: 'suggestions', label: '建议', width: '260px' }
] as const;
type CatalogColumn = typeof catalogColumns[number]['id'];

const tabs: { id: Exclude<WorkspaceTab, `task:${string}`>; label: string; icon: typeof Image }[] = [
  { id: 'library', label: '图库', icon: LibraryBig },
  { id: 'video-editor', label: '视频编辑', icon: Clapperboard },
  { id: 'video-projects', label: '项目', icon: LibraryBig },
  { id: 'auto-films', label: '自动成片', icon: WandSparkles },
  { id: 'batch', label: '图片生成', icon: Sparkles },
  { id: 'templates', label: '提示词模板', icon: WandSparkles },
  { id: 'tasks', label: '任务中心', icon: Clock3 },
  { id: 'settings', label: '设置', icon: Settings }
];

const demoFolders = [
  { name: '2026 人像作品', count: 128, selected: true },
  { name: '城市漫步', count: 84 },
  { name: '海岸与山野', count: 216 },
  { name: '待交付', count: 37 }
];

function mapCatalogAssets(assets: CatalogAsset[]): Photo[] {
  return assets.map((asset) => ({
    id: asset.id,
    folderId: asset.directoryId ?? asset.folderId,
    ...(asset.relativePath ? { relativePath: asset.relativePath } : {}),
    modifiedAt: asset.modifiedAt,
    sizeBytes: asset.sizeBytes,
    ...(asset.width && asset.height ? { width: asset.width, height: asset.height } : {}),
    fileName: asset.fileName,
    src: asset.previewUrl ? `${asset.previewUrl}?v=${asset.modifiedAt}-${asset.sizeBytes}` : '',
    ...(asset.previewUrl && ['JPG', 'JPEG', 'PNG', 'WEBP', 'GIF', 'AVIF', 'BMP', 'ICO'].includes(asset.format.toUpperCase()) ? { originalSrc: `${asset.previewUrl.replace('://preview/', '://original/')}?v=${asset.modifiedAt}-${asset.sizeBytes}` } : {}),
    ...(asset.thumbnailUrl ? { thumbnailSrc: `${asset.thumbnailUrl}?v=${asset.modifiedAt}-${asset.sizeBytes}` } : {}),
    ...(asset.liveMotionUrl ? { liveMotionUrl: asset.liveMotionUrl } : {}),
    format: asset.format,
    dimensions: `${(asset.sizeBytes / 1_048_576).toFixed(1)} MB`,
    rating: asset.rating,
    labelColor: asset.labelColor,
    flag: asset.flag,
    favorite: asset.favorite,
    tags: asset.tags,
    offline: asset.offline,
    ...(asset.workflow ? { workflow: asset.workflow } : {}),
    ...(asset.workflowConflict ? { workflowConflict: true } : {})
  }));
}

function IconButton({
  label,
  children,
  active = false,
  pressed,
  onClick,
  disabled = false
}: {
  label: string;
  children: React.ReactNode;
  active?: boolean;
  pressed?: boolean;
  onClick?: () => void;
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <button
      className={`icon-button${active ? ' is-active' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      type="button"
    >
      {children}
    </button>
  );
}

function AppTabs({
  active,
  openTabs,
  locked,
  onChange,
  onClose,
  onOpen,
  onReorder
}: {
  active: WorkspaceTab;
  openTabs: WorkspaceTab[];
  locked: boolean;
  onChange: (id: WorkspaceTab) => void;
  onClose: (id: WorkspaceTab) => void;
  onOpen: (id: WorkspaceTab) => void;
  onReorder: (source: WorkspaceTab, index: number) => void;
}) {
  useLocale();
  const localizedTabs = tabs.map((tab) => ({ ...tab, label: t(tab.id) }));
  const [menuOpen, setMenuOpen] = useState(false);
  const [draggedTab, setDraggedTab] = useState<WorkspaceTab | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const closedTabs = localizedTabs.filter((tab) => !openTabs.includes(tab.id));
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    const closeOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.new-tab-control')) setMenuOpen(false);
    };
    window.addEventListener('keydown', close);
    window.addEventListener('pointerdown', closeOutside);
    return () => {
      window.removeEventListener('keydown', close);
      window.removeEventListener('pointerdown', closeOutside);
    };
  }, [menuOpen]);
  return (
    <div className="tab-strip" role="tablist" aria-label="工作区" onDragOver={(event) => {
      if (!draggedTab || !event.dataTransfer.types.includes('application/x-photoallisai-workspace-tab')) return;
      event.preventDefault();
      const tabElement = (event.target as Element).closest('.workspace-tab');
      if (tabElement) return;
      const first = event.currentTarget.querySelector('.workspace-tab');
      const index = first && event.clientX < first.getBoundingClientRect().left ? 0 : openTabs.length;
      setDropIndex(index);
      onReorder(draggedTab, index);
    }} onDrop={(event) => { if (draggedTab) event.preventDefault(); setDraggedTab(null); setDropIndex(null); }} onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropIndex(null); }}>
      {openTabs.map((tabId, index) => {
        const tab = tabId.startsWith('task:')
          ? { id: tabId, label: `${taskLabels[tabId.split(':')[1] as PersistedTask['kind']] ?? '任务'} · ${tabId.split(':').at(-1)?.slice(0, 6)}`, icon: Clock3 }
          : localizedTabs.find((item) => item.id === (tabId === 'workflow' ? 'batch' : tabId));
        if (!tab) return null;
        const Icon = tab.icon;
        return (
          <div
            key={tab.id}
            className={`workspace-tab${active === tab.id ? ' is-active' : ''}${tab.id !== 'library' ? ' has-close' : ''}${draggedTab === tab.id ? ' is-dragging' : ''}${dropIndex === index && draggedTab !== tab.id ? ' is-drop-before' : ''}`}
            draggable={!locked}
            onDragStart={(event) => {
              setDraggedTab(tab.id);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('application/x-photoallisai-workspace-tab', tab.id);
            }}
            onDragEnd={() => { setDraggedTab(null); setDropIndex(null); }}
            onDragOver={(event) => {
              if (!draggedTab || !event.dataTransfer.types.includes('application/x-photoallisai-workspace-tab')) return;
              event.preventDefault();
              event.stopPropagation();
              const bounds = event.currentTarget.getBoundingClientRect();
              const insertion = index + (event.clientX >= bounds.left + bounds.width / 2 ? 1 : 0);
              setDropIndex(insertion);
              onReorder(draggedTab, insertion);
            }}
            onDrop={(event) => {
              const source = event.dataTransfer.getData('application/x-photoallisai-workspace-tab') as WorkspaceTab;
              if (!source) return;
              event.preventDefault();
              event.stopPropagation();
              const bounds = event.currentTarget.getBoundingClientRect();
              onReorder(source, index + (event.clientX >= bounds.left + bounds.width / 2 ? 1 : 0));
              setDraggedTab(null);
              setDropIndex(null);
            }}
          >
            <button className="tab-main" role="tab" aria-selected={active === tab.id} type="button" disabled={locked && active !== tab.id} tabIndex={active === tab.id ? 0 : -1} onClick={() => onChange(tab.id)}><Icon size={14} /><span>{tab.label}</span></button>
            {tab.id !== 'library' && <button className="tab-close" type="button" aria-label={`关闭${tab.label}标签页`} disabled={locked} title={locked ? '视频导出完成后可关闭标签页' : undefined} onClick={(event) => { event.stopPropagation(); onClose(tab.id); }}><X size={12} /></button>}
          </div>
        );
      })}
      <div className={`new-tab-control${dropIndex === openTabs.length && draggedTab ? ' is-drop-after' : ''}`}>
        <IconButton label="打开工作区" disabled={locked || closedTabs.length === 0} onClick={() => setMenuOpen((value) => !value)}><Plus size={15} /></IconButton>
        {menuOpen && !locked && <div className="new-tab-menu" role="menu">{closedTabs.map((tab) => { const Icon = tab.icon; return <button key={tab.id} type="button" role="menuitem" onClick={() => { onOpen(tab.id); setMenuOpen(false); }}><Icon size={14} /><span>{tab.label}</span></button>; })}</div>}
      </div>
    </div>
  );
}

function AppHeader({ active, openTabs, tabsLocked, onChange, onClose, onOpen, onReorder, onImport, search, onSearchChange }: { active: WorkspaceTab; openTabs: WorkspaceTab[]; tabsLocked: boolean; onChange: (id: WorkspaceTab) => void; onClose: (id: WorkspaceTab) => void; onOpen: (id: WorkspaceTab) => void; onReorder: (source: WorkspaceTab, index: number) => void; onImport: () => void; search: string; onSearchChange: (value: string) => void }) {
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);
  return (
    <header className="app-header">
      <div className="titlebar-drag" />
      <div className="brand">
        <Aperture size={18} strokeWidth={1.7} />
        <span>PhotoAllIsAI</span>
      </div>
      <AppTabs active={active} openTabs={openTabs} locked={tabsLocked} onChange={onChange} onClose={onClose} onOpen={onOpen} onReorder={onReorder} />
      <div className="header-actions">
        <label className="search-trigger">
          <Search size={14} />
          <input ref={searchRef} aria-label="搜索图库" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="搜索图库" />
          <kbd>⌘ K</kbd>
        </label>
        <IconButton label="导入文件夹" onClick={onImport}>
          <FolderOpen size={16} />
        </IconButton>
        <div className="sync-indicator" title="所有更改已保存">
          <Check size={13} />
        </div>
      </div>
    </header>
  );
}

function Sidebar({
  folders,
  albums,
  totalCount,
  selectedFolderId,
  selectedFolderIds,
  selectedAlbumId,
  smartCollections,
  selectedSmartCollection,
  allPhotosSelected,
  tags,
  selectedTagId,
  navigationLoading,
  onSelectFolder,
  onSelectFolders,
  onSelectAlbum,
  onSelectSmartCollection,
  onSmartCollectionChanged,
  onSelectAllPhotos,
  onRefreshAlbums,
  onFolderChanged,
  onFolderNavigationRead,
  onImportFolders,
  onRelinkFolder,
  onSynchronizeFolder,
  onRevealFolder,
  onUnregisterFolder,
  onTrashFolders,
  onMoveFolder,
  onDropAssets,
  onImportExternalMedia,
  onSyncXmp,
  onStartSmartAnalysis,
  onSelectTag,
  isDemo
}: {
  folders: CatalogFolder[];
  albums: CatalogAlbum[];
  totalCount: number;
  selectedFolderId: string | null;
  selectedFolderIds: string[];
  selectedAlbumId: string | null;
  smartCollections: CatalogSmartCollection[];
  selectedSmartCollection: CatalogSmartCollection['id'] | null;
  allPhotosSelected: boolean;
  tags: CatalogTag[];
  selectedTagId: string | null;
  navigationLoading: boolean;
  onSelectFolder: (folderId: string | null) => void;
  onSelectFolders: (folderIds: string[]) => void;
  onSelectAlbum: (albumId: string | null) => void;
  onSelectSmartCollection: (id: CatalogSmartCollection['id'] | null) => void;
  onSmartCollectionChanged: (id: string, collection: CatalogSmartCollection | null) => void;
  onSelectAllPhotos: () => void;
  onRefreshAlbums: () => Promise<void>;
  onFolderChanged: (folder: CatalogFolder, previousId?: string) => void;
  onFolderNavigationRead: (folders: CatalogFolder[]) => void;
  onImportFolders: () => Promise<void>;
  onRelinkFolder: (folderId: string) => Promise<void>;
  onSynchronizeFolder: (folderId: string) => Promise<{ discovered: number; offline: number }>;
  onRevealFolder: (folderId: string) => Promise<boolean>;
  onUnregisterFolder: (folderId: string) => Promise<void>;
  onTrashFolders: (folderIds: string[]) => Promise<void>;
  onMoveFolder: (sourceFolderId: string, targetFolderId: string) => Promise<CatalogFolder>;
  onDropAssets?: (folderId: string, assetIds: string[], copy: boolean) => Promise<void>;
  onImportExternalMedia: (paths: string[], folderId: string) => Promise<void>;
  onSyncXmp: (input: { direction: 'read' | 'write'; folderIds: string[] }) => Promise<{ processed: number; updated: number; skipped: number; failed: number }>;
  onStartSmartAnalysis: (text: string) => void;
  onSelectTag: (tagId: string | null) => void;
  isDemo: boolean;
}): React.JSX.Element {
  const [albumManagerOpen, setAlbumManagerOpen] = useState(false);
  const [albumName, setAlbumName] = useState('');
  const [editingAlbumId, setEditingAlbumId] = useState<string | null>(null);
  const [albumBusy, setAlbumBusy] = useState(false);
  const [albumContextMenu, setAlbumContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [albumDeleteCandidate, setAlbumDeleteCandidate] = useState<CatalogAlbum | null>(null);
  const [smartEditor, setSmartEditor] = useState<{ collection: CatalogSmartCollection | null } | null>(null);
  const [smartEditorFolders, setSmartEditorFolders] = useState<CatalogFolder[] | null>(null);
  const [smartDeleteCandidate, setSmartDeleteCandidate] = useState<CatalogSmartCollection | null>(null);
  const [smartContextMenu, setSmartContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);
  const [tagDeleteCandidate, setTagDeleteCandidate] = useState<string | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [folderRemovalCandidate, setFolderRemovalCandidate] = useState<CatalogFolder | null>(null);
  const [folderDeleteCandidates, setFolderDeleteCandidates] = useState<CatalogFolder[]>([]);
  const [folderRemovalBusy, setFolderRemovalBusy] = useState(false);
  const [folderRemovalError, setFolderRemovalError] = useState('');
  const [folderRenameCandidate, setFolderRenameCandidate] = useState<CatalogFolder | null>(null);
  const [folderRenameDraft, setFolderRenameDraft] = useState('');
  const [folderRenameBusy, setFolderRenameBusy] = useState(false);
  const [inlineFolderRename, setInlineFolderRename] = useState(false);
  const folderRenameLock = useRef(false);
  const [folderAppearance, setFolderAppearance] = useState<FolderAppearance>(loadFolderAppearance);
  const setFolderExpanded = (id: string, expanded: boolean) => {
    setFolderAppearance((current) => ({
      ...current,
      expandedIds: expanded ? [...new Set([...current.expandedIds, id])] : current.expandedIds.filter((folderId) => folderId !== id),
      collapsedIds: expanded ? current.collapsedIds.filter((folderId) => folderId !== id) : [...new Set([...current.collapsedIds, id])]
    }));
  };
  const [navigationFolders, setNavigationFolders] = useState<CatalogNavigationFolder[]>([]);
  const [folderBranchLoading, setFolderBranchLoading] = useState(true);
  const folderBranchRequest = useRef(0);
  const [folderBranchRevision, setFolderBranchRevision] = useState(0);
  const [folderContextMenu, setFolderContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [folderActionBusy, setFolderActionBusy] = useState(false);
  const [folderActionNotice, setFolderActionNotice] = useTransientNotice();
  const [folderDropTargetId, setFolderDropTargetId] = useState<string | null>(null);
  const [draggedFolderId, setDraggedFolderId] = useState<string | null>(null);
  const folderDropCopies = useRef(false);
  const folderSelectionAnchor = useRef<string | null>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const folderTreeRef = useRef<HTMLDivElement>(null);
  const scheduleStickyShadowRef = useRef<(() => void) | null>(null);
  const sidebarScrollTimer = useRef<number | null>(null);
  const sidebarDesiredTop = useRef<number | null>(null);
  const expandedSidebarTop = useRef<number | null>(null);
  const lastSidebarScroll = useRef({ top: 0, beforeTop: 0, reachedTopAt: 0 });
  const sidebarRestorePending = useRef(true);
  const restoredFolderBranch = useRef(false);
  useEffect(() => {
    if (!smartEditor) return;
    let active = true;
    void window.desktopApi.listCatalogFolders({ includeUnindexed: true }).then((allFolders) => {
      if (active) setSmartEditorFolders(allFolders);
    });
    return () => { active = false; };
  }, [smartEditor]);
  useEffect(() => window.desktopApi.onCatalogFoldersRelocated((relocations) => {
    const map = new Map(relocations);
    const relocate = (ids: string[]) => [...new Set(ids.map((id) => map.get(id) ?? id))];
    setFolderAppearance((current) => ({
      ...current, expandedIds: relocate(current.expandedIds), collapsedIds: relocate(current.collapsedIds)
    }));
  }), []);
  useEffect(() => window.desktopApi.onCatalogFolderNavigationChanged(() => {
    startTransition(() => setFolderBranchRevision((current) => current + 1));
  }), []);
  useEffect(() => {
    if (isDemo) return;
    const request = ++folderBranchRequest.current;
    setFolderBranchLoading(true);
    void window.desktopApi.listCatalogFolderNavigation({
      expandedIds: folderAppearance.expandedIds,
      selectedFolderIds: selectedFolderIds.length ? selectedFolderIds : selectedFolderId ? [selectedFolderId] : []
    }).then((navigation) => {
      if (request !== folderBranchRequest.current) return;
      onFolderNavigationRead(navigation.folders);
      startTransition(() => setNavigationFolders(navigation.folders));
      const byId = new Map(navigation.folders.map((folder) => [folder.id, folder]));
      const ancestors: string[] = [];
      let parentId = selectedFolderId ? byId.get(selectedFolderId)?.parentId : null;
      while (parentId && !ancestors.includes(parentId)) {
        ancestors.push(parentId);
        parentId = byId.get(parentId)?.parentId ?? null;
      }
      const selectedFolder = selectedFolderId ? byId.get(selectedFolderId) : undefined;
      const revealProvisionalBranch = !restoredFolderBranch.current && selectedFolder?.countsPending === true;
      if (selectedFolder) restoredFolderBranch.current = true;
      if (ancestors.length) setFolderAppearance((current) => {
        const expanded = new Set(current.expandedIds);
        const collapsed = new Set(current.collapsedIds);
        const reveal = ancestors.filter((id) => !expanded.has(id) && (revealProvisionalBranch || !collapsed.has(id)));
        return reveal.length ? { ...current, expandedIds: [...current.expandedIds, ...reveal],
          collapsedIds: revealProvisionalBranch ? current.collapsedIds.filter((id) => !reveal.includes(id)) : current.collapsedIds } : current;
      });
    }).catch(() => {
      if (request === folderBranchRequest.current) setNavigationFolders((current) => current.length ? current : folders.map((folder) => ({ ...folder, hasChildren: true })));
    }).finally(() => {
      if (request === folderBranchRequest.current) setFolderBranchLoading(false);
    });
  }, [folderAppearance.expandedIds, folderBranchRevision, folders, isDemo, onFolderNavigationRead, selectedFolderId, selectedFolderIds]);
  useLayoutEffect(() => {
    const element = sidebarScrollRef.current;
    if (!element) return;
    try { sidebarDesiredTop.current = Math.max(0, Number(localStorage.getItem(SIDEBAR_SCROLL_KEY)) || 0); } catch { sidebarDesiredTop.current = 0; }
    sidebarRestorePending.current = (sidebarDesiredTop.current ?? 0) > 0;
    return () => {
      if (sidebarScrollTimer.current !== null) window.clearTimeout(sidebarScrollTimer.current);
      try { localStorage.setItem(SIDEBAR_SCROLL_KEY, String(sidebarDesiredTop.current ?? element.scrollTop)); } catch { /* restricted storage */ }
    };
  }, []);
  useLayoutEffect(() => {
    const element = sidebarScrollRef.current;
    const target = sidebarDesiredTop.current;
    if (!element || target === null || navigationLoading || !sidebarRestorePending.current) return;
    element.scrollTop = target;
    if (element.scrollTop >= target) sidebarRestorePending.current = false;
  }, [navigationFolders, folderAppearance, navigationLoading, folderBranchLoading]);
  const toggleFolderSection = () => {
    if (folderAppearance.sectionCollapsed) {
      if (expandedSidebarTop.current !== null) {
        sidebarDesiredTop.current = expandedSidebarTop.current;
        sidebarRestorePending.current = true;
        expandedSidebarTop.current = null;
      }
    } else {
      const currentTop = sidebarScrollRef.current?.scrollTop ?? 0;
      const { top, beforeTop, reachedTopAt } = lastSidebarScroll.current;
      // Focusing the disclosure can scroll the header into view before its click.
      expandedSidebarTop.current = currentTop || top || (performance.now() - reachedTopAt < 1000 ? beforeTop : 0);
    }
    setFolderAppearance((current) => ({ ...current, sectionCollapsed: !current.sectionCollapsed }));
  };
  const visibleFolders = isDemo
    ? demoFolders.map((folder, index) => ({ id: `demo-${index}`, name: folder.name, assetCount: folder.count, offlineCount: 0, parentId: null, rootId: `demo-${index}`, depth: 0, isRoot: true }))
    : navigationFolders;
  const selectedOfflineFolder = visibleFolders.find((folder) => folder.id === selectedFolderId && ('missing' in folder && folder.missing || folder.assetCount > 0 && folder.offlineCount === folder.assetCount));
  const libraryCountsPending = navigationFolders.some((folder) => folder.isRoot && folder.countsPending);
  const libraryAssetCount = isDemo ? 12_408 : navigationFolders.length > 0 ? navigationFolders.filter((folder) => folder.isRoot).reduce((sum, folder) => sum + folder.assetCount, 0) : totalCount;
  const knownChildFolders = new Map(navigationFolders.map((folder) => [folder.id, folder.hasChildren]));
  const folderChildren = useMemo(() => {
    const children = new Map<string | null, CatalogFolder[]>();
    for (const folder of visibleFolders) {
      const siblings = children.get(folder.parentId) ?? [];
      siblings.push(folder);
      children.set(folder.parentId, siblings);
    }
    for (const siblings of children.values()) siblings.sort((left, right) => compareNaturalNames(left.name, right.name));
    return children;
  }, [visibleFolders]);
  const expandedFolderIds = useMemo(() => new Set(folderAppearance.expandedIds), [folderAppearance.expandedIds]);
  const displayedFolders = useMemo(() => {
    const result: CatalogFolder[] = [];
    const append = (parentId: string | null) => {
      for (const folder of folderChildren.get(parentId) ?? []) {
        result.push(folder);
        if (expandedFolderIds.has(folder.id)) append(folder.id);
      }
    };
    append(null);
    return result;
  }, [expandedFolderIds, folderChildren]);
  const folderTabStopId = displayedFolders.some((folder) => folder.id === selectedFolderId)
    ? selectedFolderId : displayedFolders[0]?.id;
  const folderGeometry = useMemo(() => {
    const ends = new Array<number>(displayedFolders.length).fill(displayedFolders.length);
    const stack: number[] = [];
    displayedFolders.forEach((folder, index) => {
      while (stack.length && displayedFolders[stack.at(-1)!]!.depth >= folder.depth) ends[stack.pop()!] = index;
      stack.push(index);
    });
    return { ends };
  }, [displayedFolders]);
  useLayoutEffect(() => {
    const scroll = sidebarScrollRef.current;
    const tree = folderTreeRef.current;
    if (!scroll || !tree || folderAppearance.sectionCollapsed) return;
    const observers = new Map<number, IntersectionObserver>();
    const visibleHeads = new Set<HTMLElement>();
    let shadowedBranch: HTMLElement | null = null;
    let frame = 0;
    const updateShadow = () => {
      frame = 0;
      const scrollTop = scroll.getBoundingClientRect().top;
      let nextBranch: HTMLElement | null = null;
      let nextTrigger: HTMLElement | null = null;
      let deepest = -1;
      for (const head of visibleHeads) {
        const branch = head.parentElement;
        if (!branch?.classList.contains('is-stuck')) continue;
        const depth = Number(branch.dataset.depth);
        const bounds = head.getBoundingClientRect();
        const slotTop = scrollTop + depth * 29;
        if (bounds.top > slotTop + 8 || bounds.bottom <= slotTop + 8 || depth < deepest) continue;
        deepest = depth;
        nextBranch = branch;
        nextTrigger = head.nextElementSibling as HTMLElement;
      }
      if (nextBranch && nextTrigger) {
        const distance = Math.max(0, scrollTop + deepest * 29 - nextTrigger.getBoundingClientRect().top);
        const strength = Math.round((1 - Math.exp(-distance / 90)) * 100) / 100;
        const value = String(strength);
        if (nextBranch.style.getPropertyValue('--folder-shadow-strength') !== value) nextBranch.style.setProperty('--folder-shadow-strength', value);
      }
      if (shadowedBranch !== nextBranch) {
        shadowedBranch?.classList.remove('has-shadow');
        nextBranch?.classList.add('has-shadow');
        shadowedBranch = nextBranch;
      }
    };
    const scheduleShadow = () => { if (!frame) frame = window.requestAnimationFrame(updateShadow); };
    scheduleStickyShadowRef.current = scheduleShadow;
    for (const trigger of tree.querySelectorAll<HTMLElement>('.folder-stick-trigger')) {
      const depth = Number(trigger.dataset.depth);
      let observer = observers.get(depth);
      if (!observer) {
        observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (entry.target.classList.contains('folder-stick-trigger')) {
              entry.target.parentElement?.classList.toggle('is-stuck', !!entry.rootBounds && entry.boundingClientRect.top < entry.rootBounds.top);
            } else if (entry.isIntersecting) visibleHeads.add(entry.target as HTMLElement);
            else visibleHeads.delete(entry.target as HTMLElement);
          }
          scheduleShadow();
        }, { root: scroll, rootMargin: `-${depth * 29 + 8}px 0px 0px 0px` });
        observers.set(depth, observer);
      }
      observer.observe(trigger);
      observer.observe(trigger.previousElementSibling!);
    }
    scheduleShadow();
    return () => {
      scheduleStickyShadowRef.current = null;
      window.cancelAnimationFrame(frame);
      shadowedBranch?.classList.remove('has-shadow');
      for (const observer of observers.values()) observer.disconnect();
    };
  }, [displayedFolders, folderAppearance.sectionCollapsed]);
  const contextFolder = folderContextMenu ? visibleFolders.find((folder) => folder.id === folderContextMenu.id) : undefined;
  const contextFolderMissing = contextFolder && 'missing' in contextFolder && contextFolder.missing;
  const contextFolders = contextFolder && selectedFolderIds.includes(contextFolder.id) && selectedFolderIds.length > 1
    ? visibleFolders.filter((folder) => selectedFolderIds.includes(folder.id)) : contextFolder ? [contextFolder] : [];
  const topLevelFolders = (candidates: CatalogFolder[]) => {
    const ids = new Set(candidates.map((folder) => folder.id));
    const byId = new Map(visibleFolders.map((folder) => [folder.id, folder]));
    return candidates.filter((folder) => {
      let parentId = folder.parentId;
      while (parentId) {
        if (ids.has(parentId)) return false;
        parentId = byId.get(parentId)?.parentId ?? null;
      }
      return true;
    });
  };
  const syncFolderXmp = async (direction: 'read' | 'write') => {
    if (!contextFolder || folderActionBusy) return;
    setFolderActionBusy(true);
    setFolderContextMenu(null);
    try {
      const folderIds = topLevelFolders(contextFolders).map((folder) => folder.id);
      const report = await onSyncXmp({ direction, folderIds });
      setFolderActionNotice(direction === 'read'
        ? `读取完成：更新 ${report.updated} 项，跳过 ${report.skipped} 项，失败 ${report.failed} 项。`
        : `保存完成：写入 ${report.updated} 个 RAW XMP 旁车，跳过 ${report.skipped} 项，失败 ${report.failed} 项。`);
    } catch { setFolderActionNotice('XMP 元数据操作失败，请检查文件夹权限或磁盘连接。'); }
    finally { setFolderActionBusy(false); }
  };
  const refreshFolderCache = async () => {
    if (!contextFolder || folderActionBusy) return;
    setFolderActionBusy(true);
    setFolderContextMenu(null);
    try {
      const report = await window.desktopApi.refreshCatalogCache({ folderIds: topLevelFolders(contextFolders).map((folder) => folder.id) });
      setFolderActionNotice(`已处理 ${report.processed} 项，失败 ${report.failed} 项。缩略图与文件尺寸等信息已重新读取。`);
    } catch { setFolderActionNotice('更新缓存失败，请检查文件夹权限或磁盘连接。'); }
    finally { setFolderActionBusy(false); }
  };
  const selectFolderRow = (folder: CatalogFolder, event?: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => {
    const currentRoot = visibleFolders.find((item) => item.id === selectedFolderIds[0])?.rootId;
    if (event?.shiftKey && currentRoot === folder.rootId && folderSelectionAnchor.current) {
      const start = displayedFolders.findIndex((item) => item.id === folderSelectionAnchor.current);
      const end = displayedFolders.findIndex((item) => item.id === folder.id);
      if (start >= 0 && end >= 0) {
        onSelectFolders(displayedFolders.slice(Math.min(start, end), Math.max(start, end) + 1).filter((item) => item.rootId === folder.rootId).map((item) => item.id));
        return;
      }
    }
    if (event && (event.metaKey || event.ctrlKey) && currentRoot === folder.rootId) {
      onSelectFolders(selectedFolderIds.includes(folder.id) ? selectedFolderIds.filter((id) => id !== folder.id) : [...selectedFolderIds, folder.id]);
    } else onSelectFolder(folder.id);
    folderSelectionAnchor.current = folder.id;
  };
  const contextHasChildren = contextFolder ? knownChildFolders.get(contextFolder.id) ?? (folderChildren.get(contextFolder.id)?.length ?? 0) > 0 : false;
  const contextExpanded = contextFolder ? folderAppearance.expandedIds.includes(contextFolder.id) : false;
  const contextAlbum = albumContextMenu ? albums.find((album) => album.id === albumContextMenu.id) : undefined;
  useEffect(() => {
    window.localStorage.setItem(FOLDER_APPEARANCE_KEY, JSON.stringify(folderAppearance));
  }, [folderAppearance]);
  useEffect(() => {
    if (!folderContextMenu && !albumContextMenu && !smartContextMenu) return;
    const close = () => { setFolderContextMenu(null); setAlbumContextMenu(null); setSmartContextMenu(null); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', closeOnEscape);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('blur', close); window.removeEventListener('keydown', closeOnEscape); };
  }, [albumContextMenu, folderContextMenu, smartContextMenu]);
  useEffect(() => {
    if (!folderRemovalCandidate) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !folderRemovalBusy) setFolderRemovalCandidate(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [folderRemovalBusy, folderRemovalCandidate]);
  const showChangedFolder = (folder: CatalogFolder, previousId?: string) => {
    // Ignore an older branch request until the changed selection triggers a new one.
    folderBranchRequest.current += 1;
    setNavigationFolders((current) => {
      const prior = current?.find((item) => item.id === previousId);
      const changed = { ...folder, hasChildren: prior?.hasChildren ?? false };
      const children = (current ?? []).flatMap((item) => item.id === folder.id || item.id === previousId ? [] : [item]);
      return [...children, changed];
    });
    onFolderChanged(folder, previousId);
  };
  const renameFolder = async () => {
    if (!folderRenameCandidate || !folderRenameDraft.trim() || folderRenameLock.current) return;
    folderRenameLock.current = true;
    setFolderRenameBusy(true);
    try {
      const previousId = folderRenameCandidate.id;
      const { folder } = await window.desktopApi.renameCatalogFolder({ folderId: previousId, name: folderRenameDraft.trim() });
      setFolderRenameCandidate(null);
      setInlineFolderRename(false);
      showChangedFolder(folder, previousId);
      onSelectFolder(folder.id);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(folder.id)}"]`)?.focus());
    } catch (error) {
      setFolderActionNotice(error instanceof Error && error.message.includes('FOLDER_NAME_ALREADY_EXISTS') ? '重命名失败：同级目录中已存在同名文件夹。' : '重命名失败，请检查文件夹权限。');
    } finally { folderRenameLock.current = false; setFolderRenameBusy(false); }
  };
  const startFolderRename = (folder: CatalogFolder) => {
    if (folder.missing) return;
    setFolderContextMenu(null);
    setFolderActionNotice('');
    setFolderRenameCandidate(folder);
    setFolderRenameDraft(folder.name);
    setInlineFolderRename(true);
  };
  const relinkErrorMessage = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('RELINK_TARGET_OUTSIDE_ASSOCIATED_ROOT')) return '子文件夹的新位置必须仍在当前关联文件夹内。';
    if (message.includes('RELINK_SOURCE_STILL_PRESENT')) return '原文件夹仍存在，无法将两个文件夹合并。';
    if (message.includes('RELINK_TARGET_HAS_EDITED_ASSETS')) return '新位置已有经过编辑的照片，无法自动合并，请先检查重复照片。';
    if (message.includes('RELINK_TARGET_ALREADY_IMPORTED')) return '此位置已经关联到另一个文件夹。';
    return '重新关联失败，请检查文件夹位置和访问权限。';
  };
  const createFolder = async (parentId: string) => {
    if (folderActionBusy) return;
    setFolderActionBusy(true);
    setFolderContextMenu(null);
    setFolderActionNotice('');
    try {
      const { folder } = await window.desktopApi.createCatalogFolder({ parentFolderId: parentId });
      showChangedFolder(folder);
      setFolderAppearance((current) => ({ ...current, sectionCollapsed: false }));
      setFolderExpanded(parentId, true);
      onSelectFolder(folder.id);
      setInlineFolderRename(true);
      setFolderRenameCandidate(folder);
      setFolderRenameDraft(folder.name);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setFolderActionNotice(message.includes('EACCES') || message.includes('EPERM') ? '创建失败：没有该文件夹的写入权限。' : `创建文件夹失败：${message.replace(/^Error invoking remote method [^:]+: /u, '').slice(0, 120)}`);
    } finally { setFolderActionBusy(false); }
  };
  return (
    <aside className="sidebar">
      <div className="sidebar-scroll" ref={sidebarScrollRef} onWheel={(event) => {
        sidebarRestorePending.current = false;
        sidebarDesiredTop.current = event.currentTarget.scrollTop;
      }} onPointerDown={(event) => { sidebarRestorePending.current = false; sidebarDesiredTop.current = event.currentTarget.scrollTop; }} onKeyDown={(event) => { sidebarRestorePending.current = false; sidebarDesiredTop.current = event.currentTarget.scrollTop; }} onScroll={(event) => {
        scheduleStickyShadowRef.current?.();
        if (navigationLoading) return;
        const top = event.currentTarget.scrollTop;
        const last = lastSidebarScroll.current;
        if (top === 0 && last.top > 0) {
          last.beforeTop = last.top;
          last.reachedTopAt = performance.now();
        }
        last.top = top;
        if (sidebarRestorePending.current && top < (sidebarDesiredTop.current ?? 0)) return;
        sidebarRestorePending.current = false;
        sidebarDesiredTop.current = top;
        if (sidebarScrollTimer.current !== null) window.clearTimeout(sidebarScrollTimer.current);
        sidebarScrollTimer.current = window.setTimeout(() => {
          try { localStorage.setItem(SIDEBAR_SCROLL_KEY, String(top)); } catch { /* restricted storage */ }
          sidebarScrollTimer.current = null;
        }, 200);
      }}>
        <div className="sidebar-section">
          <div className="section-heading">
            <button className="section-disclosure" type="button" aria-label={folderAppearance.sectionCollapsed ? '展开关联文件夹区域' : '收起关联文件夹区域'} aria-expanded={!folderAppearance.sectionCollapsed} onClick={toggleFolderSection}><ChevronRight size={12} /><span>关联文件夹</span></button>
            <span><button type="button" aria-label="创建子文件夹" title="在选中的文件夹内创建子文件夹" disabled={isDemo || !selectedFolderId || folderActionBusy} onClick={() => { if (selectedFolderId) void createFolder(selectedFolderId); }}><FolderInput size={13} /></button>{selectedOfflineFolder && <button type="button" aria-label={`重新定位 ${selectedOfflineFolder.name}`} title="重新定位离线文件夹" onClick={() => void onRelinkFolder(selectedOfflineFolder.id).catch((error: unknown) => setFolderActionNotice(relinkErrorMessage(error)))}><RotateCcw size={13} /></button>}<button type="button" aria-label="添加关联文件夹" onClick={() => void onImportFolders()}><Plus size={13} /></button></span>
          </div>
          {!folderAppearance.sectionCollapsed && <div className="folder-tree" ref={folderTreeRef} role="tree" aria-label="关联文件夹" onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFolderDropTargetId(null); }}>
          {(navigationLoading || folderBranchLoading) && visibleFolders.length === 0 && <div className="sidebar-navigation-loading" role="status"><LoaderCircle size={14} className="loading-spinner" />正在读取文件夹</div>}
          {(() => { const entries = displayedFolders.map((folder, index) => {
            const color = folderAppearance.colors[folder.id] ?? 'none';
            const expanded = folderAppearance.expandedIds.includes(folder.id);
            const hasChildren = knownChildFolders.get(folder.id) ?? (folderChildren.get(folder.id)?.length ?? 0) > 0;
            return <div className={`folder-entry color-${color}`} key={folder.id} role="none">
              {hasChildren ? <button className="folder-disclosure" type="button" aria-label={`${expanded ? '收起' : '展开'} ${folder.name}`} aria-expanded={expanded} style={{ left: 3 + folder.depth * 13 }} onClick={() => setFolderExpanded(folder.id, !expanded)}><ChevronRight size={11} className={expanded ? 'is-expanded' : ''} /></button> : <span className="folder-disclosure-spacer" style={{ width: 18, marginLeft: 3 + folder.depth * 13 }} />}
              <button className={`nav-row folder-row${folder.missing ? ' is-missing' : ''}${selectedFolderIds.includes(folder.id) ? ' is-selected' : ''}${folderDropTargetId === folder.id ? ' is-drop-target' : ''}${draggedFolderId === folder.id ? ' is-dragging' : ''}`} style={{ paddingLeft: 25 + folder.depth * 13 }} type="button" role="treeitem" aria-level={folder.depth + 1} aria-description={folder.missing ? '目录不存在，可重新关联' : undefined} aria-selected={selectedFolderIds.includes(folder.id)} aria-expanded={hasChildren ? expanded : undefined} tabIndex={folderTabStopId === folder.id ? 0 : -1} draggable={!isDemo && !folder.missing} onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('application/x-photoallisai-folder', folder.id);
                event.dataTransfer.setData('text/plain', folder.name);
                setDraggedFolderId(folder.id);
              }} onDragEnd={() => { setDraggedFolderId(null); setFolderDropTargetId(null); }} onKeyDown={(event) => {
                if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
                  event.preventDefault();
                  const targetIndex = event.key === 'Home' ? 0 : event.key === 'End' ? displayedFolders.length - 1 : Math.max(0, Math.min(displayedFolders.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)));
                  const target = displayedFolders[targetIndex];
                  if (target) { onSelectFolder(target.id); requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(target.id)}"]`)?.focus()); }
                } else if (event.key === 'ArrowRight' && hasChildren && !expanded) {
                  event.preventDefault();
                  setFolderExpanded(folder.id, true);
                } else if (event.key === 'ArrowRight' && hasChildren && expanded) {
                  event.preventDefault();
                  const child = displayedFolders[index + 1];
                  if (child?.parentId === folder.id) { onSelectFolder(child.id); requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(child.id)}"]`)?.focus()); }
                } else if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  if (expanded) setFolderExpanded(folder.id, false);
                  else if (folder.parentId) { const parent = visibleFolders.find((item) => item.id === folder.parentId); if (parent) { onSelectFolder(parent.id); requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(parent.id)}"]`)?.focus()); } }
                } else if (event.key === 'F2' && !isDemo) { event.preventDefault(); startFolderRename(folder); }
                else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectFolderRow(folder, event); }
              }} data-folder-id={folder.id} onClick={(event) => selectFolderRow(folder, event)} onDragOver={(event) => {
                const types = Array.from(event.dataTransfer.types);
                if (isDemo || !types.some((type) => type === ASSET_DRAG_TYPE || type === 'application/x-photoallisai-folder' || type === 'Files')) return;
                event.preventDefault();
                event.stopPropagation();
                if (folder.missing) { event.dataTransfer.dropEffect = 'none'; return; }
                folderDropCopies.current = event.ctrlKey || event.metaKey || event.altKey;
                // Electron's native file source can be copy-only. Catalog
                // moves are performed by the app after accepting the OS drop.
                event.dataTransfer.dropEffect = types.includes('Files') || (types.includes(ASSET_DRAG_TYPE) && folderDropCopies.current) ? 'copy' : 'move';
                setFolderDropTargetId(folder.id);
              }} onDrop={(event) => {
                if (isDemo) return;
                if (folder.missing) {
                  event.preventDefault();
                  event.stopPropagation();
                  setFolderDropTargetId(null);
                  return;
                }
                const sourceFolderId = event.dataTransfer.getData('application/x-photoallisai-folder');
                if (sourceFolderId) {
                  event.preventDefault();
                  event.stopPropagation();
                  setFolderDropTargetId(null);
                  setDraggedFolderId(null);
                  if (sourceFolderId === folder.id) { setFolderActionNotice('不能把文件夹移动到自身。'); return; }
                  void onMoveFolder(sourceFolderId, folder.id).then((moved) => {
                    setFolderExpanded(folder.id, true);
                    onSelectFolder(moved.id);
                    setFolderActionNotice(`已将文件夹移入「${folder.name}」。`);
                  }).catch((error: unknown) => {
                    const message = error instanceof Error ? error.message : String(error);
                    setFolderActionNotice(message.includes('DESKTOP_API_OUTDATED') ? '当前应用窗口仍在使用旧版本，请完全退出并重新启动应用后再移动文件夹。' : message.includes('FOLDER_MOVE_INTO_SELF') ? '不能把文件夹移动到自身。' : message.includes('FOLDER_MOVE_INTO_DESCENDANT') ? '不能把文件夹移动到它自己的子目录。' : message.includes('FOLDER_ALREADY_IN_TARGET') ? '文件夹已经位于该目录中。' : message.includes('FOLDER_NAME_ALREADY_EXISTS') ? '目标位置已有同名文件夹。' : message.includes('CATALOG_FOLDER_NOT_FOUND') || message.includes('ENOENT') ? '目录状态已变化，请刷新图库后重试。' : message.includes('EACCES') || message.includes('EPERM') ? '移动文件夹被系统拒绝，请检查目标目录权限。' : message.includes('EXDEV') ? '源目录和目标目录不在同一磁盘，暂不支持直接移动。' : `移动文件夹失败：${message.replace(/^Error invoking remote method [^:]+: /u, '').slice(0, 120)}`);
                  });
                  return;
                }
                if (!onDropAssets) return;
                const assetIds = droppedAssetIds(event.dataTransfer);
                const copy = folderDropCopies.current || event.ctrlKey || event.metaKey || event.altKey;
                folderDropCopies.current = false;
                if (!assetIds && event.dataTransfer.files.length) {
                  event.preventDefault();
                  event.stopPropagation();
                  setFolderDropTargetId(null);
                  const paths = window.desktopApi.getDroppedFilePaths([...event.dataTransfer.files]);
                  if (paths.length) void onImportExternalMedia(paths, folder.id);
                  return;
                }
                if (!assetIds) return;
                event.preventDefault();
                event.stopPropagation();
                setFolderDropTargetId(null);
                void onDropAssets(folder.id, assetIds, copy).then(() => setFolderBranchRevision((current) => current + 1));
              }} onDragEnter={(event) => { if (!folder.missing && event.dataTransfer.types.some((type) => type === ASSET_DRAG_TYPE || type === 'application/x-photoallisai-folder' || type === 'Files')) setFolderDropTargetId(folder.id); }} onContextMenu={(event) => { event.preventDefault(); setFolderContextMenu({ id: folder.id, x: event.clientX, y: event.clientY }); }}>
                <Folder size={15} />
                {inlineFolderRename && folderRenameCandidate?.id === folder.id ? <input className="folder-inline-name" aria-label="文件夹名称" autoFocus value={folderRenameDraft} disabled={folderRenameBusy} onFocus={(event) => { event.currentTarget.select(); event.currentTarget.scrollIntoView({ block: 'nearest' }); }} onChange={(event) => setFolderRenameDraft(event.target.value)} onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} onBlur={() => { if (folderRenameDraft.trim()) void renameFolder(); else { setFolderRenameCandidate(null); setInlineFolderRename(false); } }} onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); void renameFolder(); } else if (event.key === 'Escape') { event.preventDefault(); setFolderRenameCandidate(null); setInlineFolderRename(false); } }} /> : <span>{folder.name}</span>}
                <span className="row-count" title={folder.countsPending ? '正在统计照片数量' : folder.offlineCount > 0 ? `另有 ${folder.offlineCount} 张离线照片未显示` : undefined}>{folder.countsPending ? '…' : folder.assetCount - folder.offlineCount}</span>
              </button>
            </div>;
          });
          const renderBranches = (start: number, end: number): React.ReactNode[] => {
            const result: React.ReactNode[] = [];
            for (let index = start; index < end;) {
              const folder = displayedFolders[index]!;
              const branchEnd = folderGeometry.ends[index]!;
              if (branchEnd > index + 1) {
                result.push(<div className="folder-branch" role="none" key={folder.id} data-depth={folder.depth} style={{ '--folder-depth': folder.depth } as React.CSSProperties}>
                  {entries[index]}<span className="folder-stick-trigger" data-depth={folder.depth} aria-hidden="true" /><span className="folder-sticky-shadow" aria-hidden="true" />{renderBranches(index + 1, branchEnd)}
                </div>);
              } else result.push(entries[index]);
              index = branchEnd;
            }
            return result;
          };
          return renderBranches(0, entries.length); })()}
          </div>}
          {folderContextMenu && contextFolder && <div className={`folder-context-menu${folderContextMenu.x > window.innerWidth / 2 ? ' is-left' : ''}`} role="menu" aria-label={`文件夹菜单 ${contextFolder.name}`} style={{ left: Math.min(folderContextMenu.x, Math.max(8, window.innerWidth - 224)), top: Math.min(folderContextMenu.y, Math.max(8, window.innerHeight - 420)) }} onPointerDown={(event) => event.stopPropagation()}>
            <div className="folder-menu-title"><Folder size={14} /><span>{contextFolders.length > 1 ? `${contextFolders.length} 个文件夹` : contextFolder.name}</span></div>
            <button type="button" role="menuitem" onClick={() => { onSelectFolder(contextFolder.id); setFolderContextMenu(null); }}><GalleryHorizontalEnd size={14} /><span>在图库中显示</span></button>
            <details className="metadata-context-submenu"><summary><Sparkles size={14} /><span>智能分析</span><ChevronRight size={13} /></summary><div className="filmstrip-submenu">
              <button type="button" role="menuitem" onClick={() => { onStartSmartAnalysis(`请在文件夹 ${contextFolder.name}（folderId: ${contextFolder.id}）中进行本地相似图片扫描。跨完整范围归并重复和近似图，报告覆盖量、不可读项和分组；提供可复核结果，不修改图库。`); setFolderContextMenu(null); }}><Copy size={14} /><span>查找重复与相似照片</span></button>
              <button type="button" role="menuitem" onClick={() => { onStartSmartAnalysis(`请在文件夹 ${contextFolder.name}（folderId: ${contextFolder.id}）中筛选技术候选。覆盖全文件夹，利用本地曝光剪切、细节和近重复指标缩小候选，再用视觉模型复核候选；不要把技术分数当审美排名。先展示可复核建议，不改元数据。`); setFolderContextMenu(null); }}><Star size={14} /><span>筛选优秀候选</span></button>
              <button type="button" role="menuitem" onClick={() => { onStartSmartAnalysis(`请在文件夹 ${contextFolder.name}（folderId: ${contextFolder.id}）中按语义目标做视觉分析。先询问我想查找的场景、人物动作或内容，再遍历整个范围，并给出带图片和理由的可复核结果；不自动修改元数据。`); setFolderContextMenu(null); }}><Bot size={14} /><span>查找场景、动作或人物</span></button>
            </div></details>
            <button type="button" role="menuitem" disabled={isDemo || folderActionBusy || contextFolderMissing} onClick={() => void createFolder(contextFolder.id)}><FolderPlus size={14} /><span>创建子文件夹</span></button>
            <button type="button" role="menuitem" disabled={isDemo || contextFolderMissing} onClick={() => startFolderRename(contextFolder)}><FilePenLine size={14} /><span>重命名</span><MenuShortcut keys="F2" /></button>
            <button type="button" role="menuitem" disabled={isDemo || folderActionBusy || contextFolderMissing} onClick={async () => { setFolderActionBusy(true); try { const revealed = await onRevealFolder(contextFolder.id); setFolderActionNotice(revealed ? '已在文件管理器中显示文件夹。' : '文件夹当前不可访问。'); } catch { setFolderActionNotice('无法打开文件管理器，请检查文件夹权限或磁盘连接。'); } finally { setFolderActionBusy(false); setFolderContextMenu(null); } }}><FolderOpen size={14} /><span>{FILE_MANAGER_LABEL}</span></button>
            <button type="button" role="menuitem" disabled={isDemo || folderActionBusy} onClick={async () => { setFolderActionBusy(true); setFolderContextMenu(null); try { const reports = []; for (const folder of topLevelFolders(contextFolders)) reports.push(await onSynchronizeFolder(folder.id)); await onRefreshAlbums(); setFolderActionNotice(`同步完成：新增 ${reports.reduce((sum, report) => sum + report.discovered, 0)} 张，离线 ${reports.reduce((sum, report) => sum + report.offline, 0)} 张。`); } catch { setFolderActionNotice('同步失败，请检查文件夹权限或磁盘连接。'); } finally { setFolderActionBusy(false); } }}><RefreshCw size={14} /><span>{contextFolders.length > 1 ? `同步所选 ${contextFolders.length} 个文件夹` : '同步文件夹'}</span></button>
            <button type="button" role="menuitem" disabled={isDemo || folderActionBusy} onClick={async () => { setFolderActionBusy(true); setFolderContextMenu(null); try { const reports = await Promise.all(topLevelFolders(contextFolders).map((folder) => window.desktopApi.clearFolderImageCache(folder.id))); setFolderActionNotice(`已清理 ${reports.reduce((sum, report) => sum + report.removedFiles, 0)} 个缩略图和预览缓存文件。重新打开图片可测试首次加载。`); } catch { setFolderActionNotice('图片缓存清理失败，请稍后重试。'); } finally { setFolderActionBusy(false); } }}><RotateCcw size={14} /><span>{contextFolders.length > 1 ? `清空所选 ${contextFolders.length} 个文件夹的图片缓存` : '清空图片缓存'}</span></button>
            <details className="metadata-context-submenu"><summary><Tags size={14} /><span>元数据与缓存</span><ChevronRight size={13} /></summary><div className="filmstrip-submenu"><button type="button" disabled={isDemo || folderActionBusy} onClick={() => void syncFolderXmp('read')}><FolderOpen size={14} /><span>{contextFolders.length > 1 ? `从所选 ${contextFolders.length} 个文件夹读取元数据` : '从文件中读取元数据'}</span></button><button type="button" title="只写 Lightroom 支持的 RAW XMP 旁车，不修改图片文件" disabled={isDemo || folderActionBusy} onClick={() => void syncFolderXmp('write')}><Copy size={14} /><span>{contextFolders.length > 1 ? `将元数据保存到所选 ${contextFolders.length} 个文件夹` : '将元数据保存到文件'}</span></button><button type="button" disabled={isDemo || folderActionBusy} onClick={() => void refreshFolderCache()}><RefreshCw size={14} /><span>更新缩略图与元数据缓存</span></button></div></details>
            {contextHasChildren && <button type="button" role="menuitem" onClick={() => { setFolderExpanded(contextFolder.id, !contextExpanded); setFolderContextMenu(null); }}><ChevronRight className={contextExpanded ? 'is-expanded' : ''} size={14} /><span>{contextExpanded ? '收起子文件夹' : '展开子文件夹'}</span></button>}
            <span className="folder-menu-separator" /><button type="button" role="menuitem" disabled={isDemo || folderActionBusy} onClick={() => { void onRelinkFolder(contextFolder.id).catch((error: unknown) => setFolderActionNotice(relinkErrorMessage(error))); setFolderContextMenu(null); }}><RotateCcw size={14} /><span>{contextFolderMissing ? '重新关联文件夹…' : contextFolder.isRoot ? '更新关联路径…' : '重新关联子文件夹…'}</span></button>
            {contextFolder.isRoot && <button className="is-danger" type="button" role="menuitem" disabled={isDemo || folderActionBusy} onClick={() => { setFolderRemovalError(''); setFolderRemovalCandidate(contextFolder); setFolderContextMenu(null); }}><FolderMinus size={14} /><span>取消关联…</span></button>}
            <button className="is-danger" type="button" role="menuitem" disabled={isDemo || folderActionBusy} onClick={() => { setFolderRemovalError(''); setFolderDeleteCandidates(topLevelFolders(contextFolders)); setFolderContextMenu(null); }}><Trash2 size={14} /><span>{contextFolders.length > 1 ? `删除所选 ${contextFolders.length} 个文件夹…` : '删除文件夹…'}</span></button>
            <span className="folder-menu-separator" />
            <strong>文件夹颜色</strong><div className="folder-color-dots">{FOLDER_COLORS.map((option) => <button className={`color-${option}${(folderAppearance.colors[folderContextMenu.id] ?? 'none') === option ? ' is-active' : ''}`} type="button" role="menuitem" aria-label={option === 'none' ? '无颜色' : `${option} 色`} key={option} onClick={() => { setFolderAppearance((current) => ({ ...current, colors: { ...current.colors, [folderContextMenu.id]: option } })); setFolderContextMenu(null); }}><span />{(folderAppearance.colors[folderContextMenu.id] ?? 'none') === option && <Check size={10} />}</button>)}</div>
          </div>}
        </div>

        {!isDemo && <div className="sidebar-section"><div className="section-heading"><span>相册</span><button type="button" aria-label="新建相册" onClick={() => { setAlbumManagerOpen(true); setEditingAlbumId(null); setAlbumName(''); }}><Plus size={13} /></button></div>{albums.length === 0 ? <small className="sidebar-empty">暂无相册</small> : albums.map((album) => <button className={`nav-row folder-row${selectedAlbumId === album.id ? ' is-selected' : ''}`} type="button" key={album.id} onClick={() => onSelectAlbum(selectedAlbumId === album.id ? null : album.id)} onContextMenu={(event) => { event.preventDefault(); setFolderContextMenu(null); setAlbumContextMenu({ id: album.id, x: event.clientX, y: event.clientY }); }}><FolderHeart size={15} /><span>{album.name}</span><span className="row-count">{album.assetCount}</span></button>)}</div>}
        {albumContextMenu && contextAlbum && <div className="folder-context-menu album-context-menu" role="menu" aria-label={`相册菜单 ${contextAlbum.name}`} style={{ left: Math.min(albumContextMenu.x, Math.max(8, window.innerWidth - 224)), top: Math.min(albumContextMenu.y, Math.max(8, window.innerHeight - 150)) }} onPointerDown={(event) => event.stopPropagation()}>
          <div className="folder-menu-title"><FolderHeart size={14} /><span>{contextAlbum.name}</span></div>
          <button type="button" role="menuitem" onClick={() => { onSelectAlbum(contextAlbum.id); setAlbumContextMenu(null); }}><GalleryHorizontalEnd size={14} /><span>在图库中显示</span></button>
          <details className="metadata-context-submenu"><summary><Sparkles size={14} /><span>智能分析</span><ChevronRight size={13} /></summary><div className="filmstrip-submenu">
            <button type="button" role="menuitem" onClick={() => { onStartSmartAnalysis(`请在相册 ${contextAlbum.name}（albumId: ${contextAlbum.id}）中进行本地相似图片扫描。跨完整范围归并重复和近似图，报告覆盖量、不可读项和分组；提供可复核结果，不修改图库。`); setAlbumContextMenu(null); }}><Copy size={14} /><span>查找重复与相似照片</span></button>
            <button type="button" role="menuitem" onClick={() => { onStartSmartAnalysis(`请在相册 ${contextAlbum.name}（albumId: ${contextAlbum.id}）中筛选技术候选。覆盖全相册，利用本地曝光剪切、细节和近重复指标缩小候选，再用视觉模型复核候选；不要把技术分数当审美排名。先展示可复核建议，不改元数据。`); setAlbumContextMenu(null); }}><Star size={14} /><span>筛选优秀候选</span></button>
            <button type="button" role="menuitem" onClick={() => { onStartSmartAnalysis(`请在相册 ${contextAlbum.name}（albumId: ${contextAlbum.id}）中按语义目标做视觉分析。先询问我想查找的场景、人物动作或内容，再遍历整个范围，并给出带图片和理由的可复核结果；不自动修改元数据。`); setAlbumContextMenu(null); }}><Bot size={14} /><span>查找场景、动作或人物</span></button>
          </div></details>
          <button type="button" role="menuitem" onClick={() => { setEditingAlbumId(contextAlbum.id); setAlbumName(contextAlbum.name); setAlbumManagerOpen(true); setAlbumContextMenu(null); }}><FilePenLine size={14} /><span>重命名相册…</span></button>
          <span className="folder-menu-separator" />
          <button className="is-danger" type="button" role="menuitem" onClick={() => { setAlbumDeleteCandidate(contextAlbum); setAlbumContextMenu(null); }}><Trash2 size={14} /><span>删除相册…</span></button>
        </div>}

        <div className="sidebar-section">
          <div className="section-heading"><span>智能集合</span><button type="button" aria-label="创建智能集合" disabled={isDemo} onClick={() => setSmartEditor({ collection: null })}><Plus size={13} /></button></div>
          <div className="smart-collection-row"><button className={`smart-collection-open${allPhotosSelected ? ' is-active' : ''}`} type="button" onClick={onSelectAllPhotos}><span>所有照片</span><span className="row-count" title={libraryCountsPending ? '正在统计照片数量' : undefined}>{libraryCountsPending ? '…' : libraryAssetCount.toLocaleString()}</span></button></div>
          {smartCollections.map((collection) => <div className="smart-collection-row" key={collection.id}><button className={`smart-collection-open${selectedSmartCollection === collection.id ? ' is-active' : ''}`} type="button" onClick={() => onSelectSmartCollection(selectedSmartCollection === collection.id ? null : collection.id)} onContextMenu={(event) => { event.preventDefault(); if (!isDemo) setSmartContextMenu({ id: collection.id, x: event.clientX, y: event.clientY }); }}><span>{collection.name}</span><span className="row-count" title={collection.indexing ? '正在建立 EXIF 索引，数量仍在更新' : undefined}>{collection.indexing ? `${collection.assetCount}…` : collection.assetCount}</span></button></div>)}
          {smartContextMenu && (() => { const collection = smartCollections.find((item) => item.id === smartContextMenu.id); return collection ? <div className="folder-context-menu smart-collection-context-menu" role="menu" aria-label={`智能集合菜单 ${collection.name}`} style={{ left: Math.min(smartContextMenu.x, Math.max(8, window.innerWidth - 224)), top: Math.min(smartContextMenu.y, Math.max(8, window.innerHeight - 150)) }} onPointerDown={(event) => event.stopPropagation()}><div className="folder-menu-title"><span>{collection.name}</span></div><button type="button" role="menuitem" onClick={() => { onSelectSmartCollection(collection.id); setSmartContextMenu(null); }}><GalleryHorizontalEnd size={14} /><span>在图库中显示</span></button><button type="button" role="menuitem" onClick={() => { setSmartEditor({ collection }); setSmartContextMenu(null); }}><FilePenLine size={14} /><span>编辑智能集合…</span></button><span className="folder-menu-separator" /><button className="is-danger" type="button" role="menuitem" onClick={() => { setSmartDeleteCandidate(collection); setSmartContextMenu(null); }}><Trash2 size={14} /><span>删除智能集合…</span></button></div> : null; })()}
        </div>

        <div className="sidebar-section">
          <div className="section-heading"><span>标签</span><button type="button" aria-label="管理标签" disabled={isDemo} onClick={() => { setTagDeleteCandidate(null); setTagManagerOpen(true); }}><Tags size={13} /></button></div>
          <div className="tag-cloud">
            {isDemo ? <><span>人像</span><span>夜景</span><span>街拍</span><span>自然光</span></> : tags.length === 0 ? <small className="sidebar-empty">暂无标签</small> : tags.map((tag) => <button className={selectedTagId === tag.id ? 'is-active' : ''} type="button" key={tag.id} onClick={() => onSelectTag(selectedTagId === tag.id ? null : tag.id)}>{tag.name}<em>{tag.assetCount}</em></button>)}
          </div>
        </div>
      </div>
      <div className="library-summary">
        <span>本地图库</span>
        <strong>{isDemo ? demoFolders.length : folders.filter((folder) => folder.isRoot).length} 个文件夹 · {libraryAssetCount.toLocaleString()} 张照片</strong>
      </div>
      {smartEditor && smartEditorFolders && <SmartCollectionEditor collection={smartEditor.collection} folders={smartEditorFolders} albums={albums} onClose={() => setSmartEditor(null)} onSave={async (name, rule) => { const saved = await window.desktopApi.saveCatalogSmartCollection({ id: smartEditor.collection?.id, name, rule }); onSmartCollectionChanged(saved.id, saved); onSelectSmartCollection(saved.id); }} />}
      {smartDeleteCandidate && <div className="modal-backdrop sidebar-modal" role="presentation"><section className="removal-dialog" role="alertdialog" aria-modal="true" aria-label="删除智能集合"><h2>删除「{smartDeleteCandidate.name}」？</h2><p>只删除集合规则，不会删除照片。</p><footer><button type="button" className="quiet-button" onClick={() => setSmartDeleteCandidate(null)}>取消</button><button type="button" className="danger-action" onClick={async () => { await window.desktopApi.deleteCatalogSmartCollection(smartDeleteCandidate.id); onSmartCollectionChanged(smartDeleteCandidate.id, null); if (selectedSmartCollection === smartDeleteCandidate.id) onSelectSmartCollection(null); setSmartDeleteCandidate(null); }}>删除集合</button></footer></section></div>}
      {albumManagerOpen && <div className="modal-backdrop sidebar-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !albumBusy) setAlbumManagerOpen(false); }}><form className="album-dialog" role="dialog" aria-modal="true" aria-labelledby="album-dialog-title" onSubmit={async (event) => { event.preventDefault(); if (!albumName.trim() || albumBusy) return; setAlbumBusy(true); try { await window.desktopApi.saveCatalogAlbum({ id: editingAlbumId ?? undefined, name: albumName }); await onRefreshAlbums(); setAlbumName(''); setEditingAlbumId(null); } finally { setAlbumBusy(false); } }}><header><div><span className="dialog-icon"><FolderHeart size={16} /></span><div><h2 id="album-dialog-title">管理相册</h2><p>相册只管理图库关系，不会移动原文件。</p></div></div><IconButton label="关闭相册管理" onClick={() => setAlbumManagerOpen(false)}><X size={15} /></IconButton></header><div className="album-list">{albums.map((album) => <div className={`album-row${editingAlbumId === album.id ? ' is-selected' : ''}`} key={album.id}><button type="button" onClick={() => { setEditingAlbumId(album.id); setAlbumName(album.name); }}><FolderHeart size={14} /><span>{album.name}</span><small>{album.assetCount} 张</small></button><button type="button" aria-label={`删除相册 ${album.name}`} onClick={async () => { if (albumBusy) return; setAlbumBusy(true); try { await window.desktopApi.deleteCatalogAlbum(album.id); if (selectedAlbumId === album.id) onSelectAlbum(null); await onRefreshAlbums(); } finally { setAlbumBusy(false); } }}><Trash2 size={13} /></button></div>)}</div><label className="album-field"><span>{editingAlbumId ? '重命名相册' : '新建相册'}</span><input autoFocus value={albumName} maxLength={120} placeholder="例如：客户交付" onChange={(event) => setAlbumName(event.target.value)} /></label><footer><button className="quiet-button" type="button" onClick={() => setAlbumManagerOpen(false)}>关闭</button><button className="primary-action compact" type="submit" disabled={!albumName.trim() || albumBusy}>{editingAlbumId ? '保存名称' : '创建相册'}</button></footer></form></div>}
      {tagManagerOpen && <div className="modal-backdrop sidebar-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !tagBusy) setTagManagerOpen(false); }}><section className="album-dialog tag-dialog" role="dialog" aria-modal="true" aria-labelledby="tag-dialog-title"><header><div><span className="dialog-icon"><Tags size={16} /></span><div><h2 id="tag-dialog-title">管理标签</h2><p>删除标签只会移除标签关系，不会删除照片或文件。</p></div></div><IconButton label="关闭标签管理" disabled={tagBusy} onClick={() => setTagManagerOpen(false)}><X size={15} /></IconButton></header><div className="tag-list">{tags.length === 0 ? <div className="operation-history-empty">暂无可管理标签</div> : tags.map((tag) => <div className={`tag-manager-row${tagDeleteCandidate === tag.id ? ' is-pending' : ''}`} key={tag.id}><span><strong>{tag.name}</strong><small>{tag.assetCount} 张照片</small></span>{tagDeleteCandidate === tag.id ? <div><button className="quiet-button" type="button" disabled={tagBusy} onClick={() => setTagDeleteCandidate(null)}>取消</button><button className="danger-action compact" type="button" disabled={tagBusy} onClick={async () => { setTagBusy(true); try { await window.desktopApi.deleteCatalogTag(tag.id); if (selectedTagId === tag.id) onSelectTag(null); await onRefreshAlbums(); setTagDeleteCandidate(null); } finally { setTagBusy(false); } }}>确认删除</button></div> : <button type="button" aria-label={`删除标签 ${tag.name}`} onClick={() => setTagDeleteCandidate(tag.id)}><Trash2 size={13} /></button>}</div>)}</div><footer><button className="quiet-button" type="button" disabled={tagBusy} onClick={() => setTagManagerOpen(false)}>关闭</button></footer></section></div>}
      {folderRemovalCandidate && <div className="modal-backdrop sidebar-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !folderRemovalBusy) setFolderRemovalCandidate(null); }}><section className="removal-dialog" role="alertdialog" aria-modal="true" aria-labelledby="folder-removal-title" aria-describedby="folder-removal-description"><header><span className="dialog-icon"><FolderMinus size={17} /></span><div><h2 id="folder-removal-title">取消关联「{folderRemovalCandidate.name}」？</h2><p id="folder-removal-description">只会从本图库移除该路径的关联，不会删除、移动或修改磁盘上的任何文件。</p></div></header><div className="removal-impact"><Info size={15} /><span>其中 {folderRemovalCandidate.assetCount} 张照片会从图库和搜索结果中隐藏。AI 分析、生成版本、评分、标签和相册关系都会保留，重新关联同一路径后自动恢复。</span></div>{folderRemovalError && <div className="folder-removal-error" role="alert"><CircleAlert size={14} /><span>{folderRemovalError}</span></div>}<footer><button autoFocus className="quiet-button" type="button" disabled={folderRemovalBusy} onClick={() => setFolderRemovalCandidate(null)}>取消</button><button className="primary-action compact" type="button" disabled={folderRemovalBusy} onClick={async () => { setFolderRemovalBusy(true); setFolderRemovalError(''); try { await onUnregisterFolder(folderRemovalCandidate.id); setFolderRemovalCandidate(null); } catch (error) { const message = error instanceof Error ? error.message : String(error); setFolderRemovalError(message.includes('FOLDER_HAS_ACTIVE_TASKS') ? '此文件夹仍有正在运行或等待中的 AI 任务，请先取消或完成任务。' : message.includes('FOLDER_HAS_ACTIVE_FILE_OPERATIONS') ? '此文件夹仍有未完成的文件操作，请等待操作完成或恢复后重试。' : '无法移除此关联文件夹。请刷新图库后重试。'); } finally { setFolderRemovalBusy(false); } }}>{folderRemovalBusy ? '正在取消关联…' : '取消关联'}</button></footer></section></div>}
      {folderDeleteCandidates.length > 0 && <div className="modal-backdrop sidebar-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !folderRemovalBusy) setFolderDeleteCandidates([]); }}><section className="removal-dialog" role="alertdialog" aria-modal="true" aria-labelledby="folder-delete-title"><header><span className="dialog-icon"><Trash2 size={17} /></span><div><h2 id="folder-delete-title">删除{folderDeleteCandidates.length === 1 ? `「${folderDeleteCandidates[0]!.name}」` : `所选 ${folderDeleteCandidates.length} 个文件夹`}？</h2><p>仍在磁盘上的文件夹及其内容会移到系统回收站。已不存在的文件夹会从图库移除。</p></div></header><div className="removal-impact"><Info size={15} /><span>包含 {folderDeleteCandidates.reduce((sum, folder) => sum + folder.assetCount, 0)} 张图库照片；同时会移走文件夹内的其他文件和子文件夹。</span></div>{folderRemovalError && <div className="folder-removal-error" role="alert"><CircleAlert size={14} /><span>{folderRemovalError}</span></div>}<footer><button autoFocus className="quiet-button" type="button" disabled={folderRemovalBusy} onClick={() => setFolderDeleteCandidates([])}>取消</button><button className="danger-action" type="button" disabled={folderRemovalBusy} onClick={async () => { setFolderRemovalBusy(true); setFolderRemovalError(''); try { await onTrashFolders(folderDeleteCandidates.map((folder) => folder.id)); setFolderDeleteCandidates([]); } catch (error) { const message = error instanceof Error ? error.message : String(error); setFolderRemovalError(message.includes('FOLDER_HAS_ACTIVE_TASKS') ? '有文件夹仍有正在运行或等待中的 AI 任务。' : message.includes('FOLDER_HAS_ACTIVE_FILE_OPERATIONS') ? '有文件夹仍有未完成的文件操作。' : `删除失败：${message.replace(/^Error invoking remote method [^:]+: /u, '').slice(0, 120)}`); } finally { setFolderRemovalBusy(false); } }}>{folderRemovalBusy ? '正在移到回收站…' : '移到回收站'}</button></footer></section></div>}
      {albumDeleteCandidate && <div className="modal-backdrop sidebar-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !albumBusy) setAlbumDeleteCandidate(null); }}><section className="removal-dialog" role="alertdialog" aria-modal="true" aria-labelledby="album-removal-title"><header><span className="dialog-icon"><Trash2 size={17} /></span><div><h2 id="album-removal-title">删除相册「{albumDeleteCandidate.name}」？</h2><p>只删除相册及其照片关系，不会删除或移动任何原图和 AI 生成版本。</p></div></header><div className="removal-impact"><Info size={15} /><span>相册内的 {albumDeleteCandidate.assetCount} 张照片仍会保留在图库和原文件夹中。</span></div><footer><button autoFocus className="quiet-button" type="button" disabled={albumBusy} onClick={() => setAlbumDeleteCandidate(null)}>取消</button><button className="danger-action" type="button" disabled={albumBusy} onClick={async () => { setAlbumBusy(true); try { await window.desktopApi.deleteCatalogAlbum(albumDeleteCandidate.id); if (selectedAlbumId === albumDeleteCandidate.id) onSelectAlbum(null); await onRefreshAlbums(); setAlbumDeleteCandidate(null); } finally { setAlbumBusy(false); } }}>{albumBusy ? '正在删除…' : '删除相册'}</button></footer></section></div>}
      {folderActionNotice && <div className="operation-toast" role="status">{folderActionNotice}<button type="button" aria-label="关闭文件夹提示" onClick={() => setFolderActionNotice('')}><X size={13} /></button></div>}
    </aside>
  );
}

type FilmstripMenuOptions = {
  display: { flags: boolean; ratings: boolean; names: boolean; bursts: boolean };
  onDisplayChange: (key: 'flags' | 'ratings' | 'names' | 'bursts') => void;
  viewMode: 'filmstrip' | 'grid';
  onViewModeChange: (mode: 'filmstrip' | 'grid') => void;
  sortBy: CatalogSort;
  onSortByChange: (value: CatalogSort) => void;
  temporary: boolean;
};

function FilmstripMenu({ options, onClose }: { options: FilmstripMenuOptions; onClose: () => void }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const submenuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const submenu = submenuRef.current;
    if (!expanded || !submenu) return;
    const menu = submenu.closest('.photo-context-menu');
    const trigger = submenu.parentElement;
    if (!menu || !trigger) return;
    const position = () => {
      const triggerBounds = trigger.getBoundingClientRect();
      const right = triggerBounds.right;
      const left = triggerBounds.left - submenu.offsetWidth;
      const x = right + submenu.offsetWidth <= window.innerWidth - 8 ? right : left;
      submenu.style.left = `${Math.max(8, x)}px`;
      submenu.style.top = `${Math.max(8, Math.min(triggerBounds.top, window.innerHeight - submenu.offsetHeight - 8))}px`;
    };
    position();
    menu.addEventListener('scroll', position);
    window.addEventListener('resize', position);
    return () => { menu.removeEventListener('scroll', position); window.removeEventListener('resize', position); };
  }, [expanded]);
  return <div className="filmstrip-menu-flyout" onMouseEnter={() => setExpanded(true)} onMouseLeave={() => setExpanded(false)}>
    <span className="folder-menu-separator" />
    <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={expanded} onClick={() => setExpanded(true)} onKeyDown={(event) => { if (event.key === 'ArrowRight') { event.preventDefault(); setExpanded(true); } }}><GalleryHorizontalEnd size={14} /><span>胶片带选项</span><ChevronRight className={expanded ? 'is-expanded' : ''} size={14} /></button>
    {expanded && <div ref={submenuRef} className="filmstrip-submenu" role="menu" aria-label="胶片带选项" onKeyDown={(event) => { if (event.key === 'Escape' || event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); setExpanded(false); } }}>
      <div className="filmstrip-submenu-label">显示</div>
      {(['flags', 'ratings', 'names', 'bursts'] as const).map((key) => <button type="button" role="menuitemcheckbox" aria-checked={options.display[key]} key={key} onClick={() => { options.onDisplayChange(key); onClose(); }}><span className="menu-check-slot">{options.display[key] && <Check size={13} />}</span><span>{key === 'flags' ? '显示旗标' : key === 'ratings' ? '显示星级' : key === 'names' ? '显示文件名' : '显示连拍图'}</span></button>)}
      <div className="filmstrip-submenu-label">布局</div>
      {(['filmstrip', 'grid'] as const).map((mode) => <button type="button" role="menuitemradio" aria-checked={options.viewMode === mode} key={mode} onClick={() => { options.onViewModeChange(mode); onClose(); }}>{mode === 'filmstrip' ? <GalleryHorizontalEnd size={14} /> : <Grid2X2 size={14} />}<span>{mode === 'filmstrip' ? '横向胶片' : '网格'}</span><MenuShortcut keys={mode === 'filmstrip' ? 'E' : 'G'} />{options.viewMode === mode && <Check size={13} />}</button>)}
      {!options.temporary && <label className="filmstrip-menu-sort">排序<select aria-label="胶片排序" value={options.sortBy} onChange={(event) => { options.onSortByChange(event.target.value as CatalogSort); onClose(); }}><option value="modifiedAt">修改时间</option><option value="fileName">文件名</option><option value="rating">评分</option></select></label>}
    </div>}
  </div>;
}

type PhotoFilters = BrowseFilters & {
  mediaType: 'all' | 'image' | 'video';
  minimumRating: number | null;
  ratingOperator: 'eq' | 'gte' | 'lte';
  flags: NonNullable<Photo['flag']>[];
  colors: NonNullable<Photo['labelColor']>[];
};
const emptyPhotoFilters: PhotoFilters = { ...emptyBrowseFilters, mediaType: 'all', minimumRating: null, ratingOperator: 'gte', flags: [], colors: [] };

function PhotoFilterBar({ leading, onReset, compact = false, scope, search, setSearch, mediaType, setMediaType, minimumRating, setMinimumRating, ratingOperator, setRatingOperator, flags, setFlags, colors, setColors, onlyFavorites, setOnlyFavorites, favoriteOnly, onFavoriteOnlyChange, temporary = false, renderTools }: {
  renderTools?: (tools: Record<string, React.ReactNode>) => React.ReactNode;
  leading?: React.ReactNode;
  onReset?: (() => void) | undefined;
  compact?: boolean;
  scope: string;
  search: string;
  setSearch: (value: string) => void;
  mediaType: PhotoFilters['mediaType'];
  setMediaType: (value: PhotoFilters['mediaType']) => void;
  minimumRating: number | null;
  setMinimumRating: React.Dispatch<React.SetStateAction<number | null>>;
  ratingOperator: PhotoFilters['ratingOperator'];
  setRatingOperator: (value: PhotoFilters['ratingOperator']) => void;
  flags: PhotoFilters['flags'];
  setFlags: React.Dispatch<React.SetStateAction<PhotoFilters['flags']>>;
  colors: PhotoFilters['colors'];
  setColors: React.Dispatch<React.SetStateAction<PhotoFilters['colors']>>;
  onlyFavorites: boolean;
  setOnlyFavorites: (value: boolean) => void;
  favoriteOnly: boolean;
  onFavoriteOnlyChange: (value: boolean) => void;
  temporary?: boolean;
}): React.JSX.Element {
  const [searchOpen, setSearchOpen] = useState(false);
  const filtered = Boolean(search.trim() || mediaType !== 'all' || minimumRating !== null || flags.length || colors.length || onlyFavorites || favoriteOnly);
  const tools: Record<string, React.ReactNode> = {
    search: !compact || searchOpen || search ? <input autoFocus={compact} aria-label={"筛选" + scope + "文件名"} placeholder="文件名" value={search} onChange={(event) => setSearch(event.target.value)} onBlur={() => { if (!search.trim()) setSearchOpen(false); }} /> : <button type="button" aria-label={"筛选" + scope + "文件名"} title="筛选文件名" onClick={() => setSearchOpen(true)}><Search size={13} /></button>,
    mediaTypeFilter: <div className="media-type-segmented" role="radiogroup" aria-label={scope + '媒体类型筛选'}>{([{ value: 'all', label: '全部' }, { value: 'image', label: '图片' }, { value: 'video', label: '视频' }] as const).map(({ value, label }) => <button type="button" role="radio" aria-checked={mediaType === value} className={mediaType === value ? 'is-active' : ''} key={value} onClick={() => setMediaType(value)}>{label}</button>)}</div>,
    stars: !temporary && <div className="filmstrip-filter-stars" role="group" aria-label={scope + "星级筛选"}><select aria-label="星级筛选条件" value={ratingOperator} onChange={(event) => setRatingOperator(event.target.value as typeof ratingOperator)}><option value="eq">＝</option><option value="gte">≥</option><option value="lte">≤</option></select>{[1, 2, 3, 4, 5].map((rating) => <button type="button" key={rating} aria-label={`${ratingOperator === 'eq' ? '等于' : ratingOperator === 'lte' ? '至多' : '至少'} ${rating} 星`} title={`${rating} 星，再次点击取消`} aria-pressed={minimumRating === rating} className={(minimumRating ?? 0) >= rating ? 'is-filled' : ''} onClick={() => setMinimumRating((current) => current === rating ? null : rating)}><Star size={13} fill={(minimumRating ?? 0) >= rating ? 'currentColor' : 'none'} /></button>)}</div>,
    flags: !temporary && <div className="filmstrip-filter-colors" role="group" aria-label="筛选旗标">{(['picked', 'rejected', 'unflagged'] as const).map((flag) => <button type="button" key={flag} aria-label={`筛选${flag === 'picked' ? '留用' : flag === 'rejected' ? '排除' : '无旗标'}`} title={flag === 'picked' ? '留用 (P)' : flag === 'rejected' ? '排除 (X)' : '无旗标 (U)'} aria-pressed={flags.includes(flag)} className={flags.includes(flag) ? 'is-active' : ''} onClick={() => setFlags((current) => current.includes(flag) ? current.filter((value) => value !== flag) : [...current, flag])}>{flag === 'rejected' ? <span className="photo-flag-cross"><Flag size={13} fill="currentColor" /><X size={9} /></span> : <Flag size={13} fill={flag === 'picked' ? 'currentColor' : 'none'} />}</button>)}</div>,
    colors: !temporary && <div className="filmstrip-filter-colors" role="group" aria-label="筛选颜色">{(['red', 'yellow', 'green', 'blue', 'purple'] as const).map((color) => <button type="button" key={color} aria-label={`筛选${photoColorName(color)}标签`} aria-pressed={colors.includes(color)} className={colors.includes(color) ? 'is-active' : ''} onClick={() => setColors((current) => current.includes(color) ? current.filter((value) => value !== color) : [...current, color])}><i className={`photo-color-swatch is-${color}`} /></button>)}</div>,
    favorites: !temporary && <button className={onlyFavorites || favoriteOnly ? 'is-active' : ''} type="button" aria-label="仅显示收藏照片" aria-pressed={onlyFavorites || favoriteOnly} title="仅显示收藏照片" onClick={() => { if (favoriteOnly) onFavoriteOnlyChange(false); setOnlyFavorites(!(onlyFavorites || favoriteOnly)); }}><Heart size={13} /></button>,
    reset: <IconButton label={"重置" + scope + "过滤器"} disabled={!filtered && (!onReset || Boolean(leading))} onClick={() => { setSearchOpen(false); setSearch(''); setMediaType('all'); setMinimumRating(null); setFlags([]); setColors([]); setOnlyFavorites(false); if (favoriteOnly) onFavoriteOnlyChange(false); if (!leading) onReset?.(); }}><RotateCcw size={13} /></IconButton>
  };
  if (renderTools) return <>{renderTools(tools)}</>;
  return <div className={`filmstrip-filter-bar${leading ? ' has-grouping' : ''}${compact ? ' is-inline' : ''}`} role="group" aria-label={scope + "过滤条件"}>{leading}<div className="photo-filter-controls">{Object.entries(tools).map(([id, tool]) => <Fragment key={id}>{tool}</Fragment>)}</div></div>;
}

function resolveViewerVersion(photo: Photo, results: GenerationResult[], target: string) {
  const members = photo.workflow?.members ?? [];
  const stages = photo.workflow?.stages ?? [...new Map(members.map((member) => [member.stageId, { id: member.stageId, name: member.stageName }])).values()];
  const rawMember = members.find((item) => isRawPhoto(item.asset) && !item.asset.offline);
  const latestBatchId = [...results].sort((a, b) => b.createdAt - a.createdAt || b.version - a.version)[0]?.batchId;
  const result = target === 'preferred-ai' ? results.find((item) => item.reviewState === 'preferred')
    : target === 'latest-ai' ? results.filter((item) => item.batchId === latestBatchId).sort((a, b) => a.version - b.version)[0] : undefined;
  const stageId = target.startsWith('stage:') ? target.slice(6) : null;
  const stageIndex = stages.findIndex((stage) => stage.id === stageId);
  const member = target === 'raw' ? rawMember ?? members.find((item) => !item.asset.offline) : stageId ? stages.slice(0, Math.max(0, stageIndex) + 1).reverse()
    .flatMap((stage) => members.filter((item) => item.stageId === stage.id && !item.asset.offline).sort((a, b) => Number(isRawPhoto(a.asset)) - Number(isRawPhoto(b.asset))))[0] ?? members[0]
    : !result ? [...members].reverse().find((item) => !item.asset.offline && !isRawPhoto(item.asset) && !/\bAI\b|人工智能|生成/u.test(item.stageName)) ?? members.at(-1) : undefined;
  return { stages, result, member, rawMember };
}

function displayedFileItem(photo: Photo, results: GenerationResult[], target: string, rawCompanion?: Photo): CopyDisplayedFilesInput['items'][number] {
  if (target === 'raw' && rawCompanion) return { kind: 'displayed-asset', assetId: rawCompanion.id };
  const { result, member } = resolveViewerVersion(photo, results, target);
  if (result) return { kind: 'result', resultId: result.id };
  return { kind: 'displayed-asset', assetId: member?.asset.id ?? photo.id };
}

const RAW_IMAGE_EXTENSIONS = /\.(?:dng|cr2|cr3|nef|nrw|arw|raf|rw2|orf|pef)$/iu;
function generationVersionNumbers(results: GenerationResult[]): Map<string, number> {
  const counts = new Map<string, number>();
  return new Map([...results]
    .sort((a, b) => a.createdAt - b.createdAt || a.version - b.version || a.id.localeCompare(b.id))
    .map((result) => {
      const group = result.outputFolderId ? `prompt:${result.batchId}` : `asset:${result.assetId}`;
      const version = (counts.get(group) ?? 0) + 1;
      counts.set(group, version);
      return [result.id, version];
    }));
}

function GenerationTree({ results, labelColor, onOpen, onDelete, deletingResultIds, onContextMenu }: {
  results: GenerationResult[];
  labelColor?: Photo['labelColor'];
  onOpen: (result: GenerationResult) => void;
  onDelete: (result: GenerationResult) => void;
  deletingResultIds: Set<string>;
  onContextMenu: (event: React.MouseEvent, result: GenerationResult) => void;
}): React.JSX.Element {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [links, setLinks] = useState<Array<{ parentId: string; childId: string; x1: number; y1: number; x2: number; y2: number }>>([]);
  const ordered = [...results].sort((a, b) => b.version - a.version);
  const versionNumbers = generationVersionNumbers(results);
  const byId = new Set(ordered.map((result) => result.id));
  const children = new Map<string, GenerationResult[]>();
  for (const result of ordered) {
    const source = result.inputSources?.[0];
    const parentId = source?.kind === 'result' && byId.has(source.resultId) ? source.resultId : 'original';
    children.set(parentId, [...(children.get(parentId) ?? []), result]);
  }
  const rows: Array<Array<{ result: GenerationResult; parentId?: string }>> = [];
  const seen = new Set<string>();
  let level = (children.get('original') ?? []).map((result) => ({ result }));
  while (level.length) {
    rows.push(level);
    for (const { result } of level) seen.add(result.id);
    level = level.flatMap(({ result }) => (children.get(result.id) ?? [])
      .filter((child) => !seen.has(child.id))
      .map((child) => ({ result: child, parentId: result.id })));
  }
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const measure = () => {
      const bounds = canvas.getBoundingClientRect();
      const next: typeof links = [];
      for (const child of canvas.querySelectorAll<HTMLElement>('.batch-tree-node[data-parent-result-id]')) {
        const parentId = child.dataset.parentResultId;
        const parent = [...canvas.querySelectorAll<HTMLElement>('.batch-tree-node')].find((node) => node.dataset.resultId === parentId);
        const parentButton = parent?.querySelector<HTMLElement>('.batch-candidate');
        const childButton = child.querySelector<HTMLElement>('.batch-candidate');
        if (!parentId || !parentButton || !childButton) continue;
        const from = parentButton.getBoundingClientRect();
        const to = childButton.getBoundingClientRect();
        next.push({ parentId, childId: child.dataset.resultId ?? '', x1: from.left + from.width / 2 - bounds.left, y1: from.bottom - bounds.top, x2: to.left + to.width / 2 - bounds.left, y2: to.top - bounds.top });
      }
      setLinks(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    canvas.querySelectorAll('.batch-tree-row, .batch-candidate').forEach((element) => observer.observe(element));
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [results]);
  const renderNode = ({ result, parentId }: { result: GenerationResult; parentId?: string }): React.JSX.Element => {
    const references = Math.max(0, (result.inputSources?.length ?? 1) - 1);
    const version = versionNumbers.get(result.id) ?? result.version;
    return <div className="batch-tree-node" data-result-id={result.id} data-parent-result-id={parentId} key={result.id}>
      <div className="batch-candidate-wrap"><button data-label-color={labelColor ?? undefined} className={`batch-candidate${result.reviewState === 'preferred' ? ' is-best' : ''}`} type="button" title="点击打开大图" onClick={(event) => { event.stopPropagation(); onOpen(result); }} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onContextMenu(event, result); }}><img src={result.resultUrl} alt={`生成候选 ${version}`} /><small>{result.reviewState === 'preferred' && <Star size={10} fill="currentColor" aria-label="首选" />}V{version}</small></button><button className="batch-candidate-delete" type="button" aria-label={`删除生成图片 V${version}`} title="删除生成图片" disabled={deletingResultIds.has(result.id)} onClick={(event) => { event.stopPropagation(); onDelete(result); }}><X size={13} /></button></div>
      {references > 0 && <span className="batch-tree-reference">＋{references} 张参考</span>}
    </div>;
  };
  return <div className="batch-queue-branches"><div className="batch-tree-canvas" ref={canvasRef}>
    <svg className="batch-tree-links" aria-hidden="true"><g>{links.map((link) => <path key={link.childId} data-parent-result-id={link.parentId} data-child-result-id={link.childId} d={`M ${link.x1} ${link.y1} V ${(link.y1 + link.y2) / 2} H ${link.x2} V ${link.y2}`} />)}</g></svg>
    {rows.map((row, index) => <div className="batch-tree-row" data-depth={index} key={index}>{row.map(renderNode)}</div>)}
  </div></div>;
}

function isRawPhoto(photo: Pick<Photo, 'fileName' | 'format'>): boolean {
  return RAW_IMAGE_EXTENSIONS.test(photo.fileName) || photo.format.toUpperCase() === 'RAW';
}

function canDevelopPhoto(photo: Photo): boolean {
  return Boolean(photo.src) && !photo.offline && mediaTypeForFormat(photo.format) === 'image';
}

const VERSION_TARGET_CHANGED_EVENT = 'photoallisai:version-target-changed';

function readVersionTarget(): string {
  try { return localStorage.getItem(VIEWER_VERSION_TARGET_KEY) ?? 'latest-ai'; }
  catch { return 'latest-ai'; }
}

async function resolvedRawCompanions(ids: string[]): Promise<Record<string, Photo>> {
  const sources = await window.desktopApi.resolveCatalogRawSources(ids);
  return Object.fromEntries(sources.flatMap((source, index) =>
    source && source.id !== ids[index] ? [[ids[index]!, mapCatalogAssets([source])[0]!]] : []));
}

async function originalAiAssetIds(assetIds: string[], useRaw: boolean): Promise<string[]> {
  if (!useRaw) return assetIds;
  const resolved = new Set<string>();
  for (let offset = 0; offset < assetIds.length; offset += 500) {
    const sources = await window.desktopApi.resolveCatalogRawSources(assetIds.slice(offset, offset + 500));
    for (const asset of sources) if (asset) resolved.add(asset.id);
  }
  return [...resolved];
}


function saveVersionTarget(target: string): void {
  try { localStorage.setItem(VIEWER_VERSION_TARGET_KEY, target); } catch { /* restricted storage */ }
  window.dispatchEvent(new CustomEvent(VERSION_TARGET_CHANGED_EVENT, { detail: target }));
}

function VersionTargetSelect({ stages, value, onChange, label, rawAvailable }: {
  stages: { id: string; name: string }[];
  value: string;
  onChange: (target: string) => void;
  label: string;
  rawAvailable?: boolean;
}): React.JSX.Element {
  return <label className="version-target-control"><select aria-label={label} title="流程版本" value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="raw" disabled={!rawAvailable}>RAW</option>
    {stages.length ? stages.map((stage) => <option key={stage.id} value={`stage:${stage.id}`}>{stage.name}</option>) : <option value="stage:original">原图</option>}
    {value.startsWith('stage:') && value !== 'stage:original' && !stages.some((stage) => `stage:${stage.id}` === value) && <option value={value}>已选流程（回退）</option>}
    <hr />
    <option value="no-ai">未 AI</option><option value="preferred-ai">首选 AI</option><option value="latest-ai">最新 AI</option>
  </select></label>;
}

const FILMSTRIP_ITEM_GAP = 7;
const FILMSTRIP_GROUP_GAP = 28;

function Filmstrip({
  groupKeys,
  items: sourceItems,
  selected,
  selection,
  onSelect,
  onSelectionChange,
  onFocusPhoto,
  collectionName,
  toolbarHost,
  totalCount,
  favoriteOnly,
  onFavoriteOnlyChange,
  sortBy,
  onSortByChange,
  hasMore,
  loading,
  onLoadMore,
  onVisibleIdsChange,
  versionTarget,
  rawCompanions,
  activeGenerationResults,
  onOpenContextMenu
}: {
  items: Photo[];
  selected: Photo;
  selection: SelectionState;
  onSelect: (photo: Photo, intent: SelectionIntent) => void;
  onSelectionChange: React.Dispatch<React.SetStateAction<SelectionState>>;
  onFocusPhoto: (photo: Photo) => void;
  collectionName: string;
  toolbarHost: HTMLDivElement | null;
  totalCount: number;
  favoriteOnly: boolean;
  onFavoriteOnlyChange: (value: boolean) => void;
  sortBy: CatalogSort;
  onSortByChange: (value: CatalogSort) => void;
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
  onVisibleIdsChange: React.Dispatch<React.SetStateAction<string[] | null>>;
  versionTarget?: string | undefined;
  rawCompanions?: Record<string, Photo> | undefined;
  activeGenerationResults?: GenerationResult[] | undefined;
  groupKeys?: ReadonlyMap<string, string> | undefined;
  onOpenContextMenu: (event: React.MouseEvent, photo: Photo, options?: FilmstripMenuOptions) => void;
}): React.JSX.Element {
  const viewportRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const lastAutoScrolledSelection = useRef('');
  const [viewport, setViewport] = useState({ width: 0, height: 100, scrollLeft: 0, scrollTop: 0 });
  const [initialRatios] = useState(() => new Map(IMAGE_ASPECT_RATIOS));
  const [previewSummaries, setPreviewSummaries] = useState<Record<string, GenerationCardSummary>>({});
  const previewSummaryCache = useRef<Record<string, GenerationCardSummary>>({});
  const livePreviewRevision = useRef(0);
  const [previewRevision, setPreviewRevision] = useState(0);
  const previewTarget = versionTarget === 'latest-ai' ? 'latest' : versionTarget === 'preferred-ai' ? 'preferred' : null;
  const previewPhoto = useCallback((photo: Photo): Photo => {
    if (!versionTarget) return photo;
    if (versionTarget === 'raw' && rawCompanions?.[photo.id]) return rawCompanions[photo.id]!;
    const { result: selectedResult, member } = resolveViewerVersion(photo, photo.id === selected.id ? activeGenerationResults ?? [] : [], versionTarget);
    const result = photo.id === selected.id && activeGenerationResults ? selectedResult : previewTarget ? previewSummaries[photo.id]?.[previewTarget] : null;
    if (result) {
      const preview = { ...photo, src: result.resultUrl, thumbnailSrc: result.resultUrl };
      if (result.width && result.height) { preview.width = result.width; preview.height = result.height; }
      else { delete preview.width; delete preview.height; }
      return preview;
    }
    if (!member) return photo;
    const displayed = mapCatalogAssets([member.asset])[0]!;
    return displayed;
  }, [versionTarget, rawCompanions, activeGenerationResults, selected.id, previewTarget, previewSummaries]);
  const dragDisplayed = (event: React.DragEvent, photo: Photo) => preparePhotoDrag(event, photo, selection, (ids) => {
    const target = versionTarget;
    const wanted = new Set(ids);
    const selectedPhotos = sourceItems.filter((item) => wanted.has(item.id));
    return selectedPhotos.map((item) => {
      if (!target) return { kind: 'displayed-asset', assetId: item.id };
      if (item.id === selected.id && activeGenerationResults) return displayedFileItem(item, activeGenerationResults, target, rawCompanions?.[item.id]);
      const fallback = displayedFileItem(item, [], target, rawCompanions?.[item.id]);
      if (!previewTarget || fallback.kind !== 'displayed-asset') return fallback;
      const summary = previewSummaryCache.current[item.id];
      if (!summary) return fallback;
      const result = summary[previewTarget];
      return result ? { kind: 'result', resultId: result.id } : fallback;
    });
  });

  const [viewMode, setViewMode] = useState<'filmstrip' | 'grid'>('filmstrip');
  const [display, setDisplay] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('photoallisai.filmstrip-display') ?? '{}');
      return { flags: saved.flags !== false, ratings: saved.ratings !== false, names: saved.names === true, bursts: saved.bursts === true };
    } catch { return { flags: true, ratings: true, names: false, bursts: false }; }
  });
  const changeDisplay = (key: 'flags' | 'ratings' | 'names' | 'bursts') => setDisplay((current) => {
    const next = { ...current, [key]: !current[key] };
    try { localStorage.setItem('photoallisai.filmstrip-display', JSON.stringify(next)); } catch { /* restricted storage */ }
    return next;
  });
  const [search, setSearch] = useState('');
  const [mediaType, setMediaType] = useState<PhotoFilters['mediaType']>('all');
  const [minimumRating, setMinimumRating] = useState<number | null>(null);
  const [ratingOperator, setRatingOperator] = useState<'eq' | 'gte' | 'lte'>('gte');
  const [flags, setFlags] = useState<NonNullable<Photo['flag']>[]>([]);
  const [colors, setColors] = useState<NonNullable<Photo['labelColor']>[]>([]);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const filtered = Boolean(search.trim() || mediaType !== 'all' || minimumRating !== null || flags.length || colors.length || onlyFavorites || favoriteOnly);
  const items = useMemo(() => sourceItems.filter((photo) => (!search.trim() || photo.fileName.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) && (mediaType === 'all' || mediaTypeForFormat(photo.format) === mediaType) && (minimumRating === null || (ratingOperator === 'eq' ? photo.rating === minimumRating : ratingOperator === 'lte' ? photo.rating <= minimumRating : photo.rating >= minimumRating)) && (!flags.length || flags.includes(photo.flag ?? 'unflagged')) && (!colors.length || (photo.labelColor && colors.includes(photo.labelColor))) && (!(onlyFavorites || favoriteOnly) || photo.favorite)), [sourceItems, search, mediaType, minimumRating, ratingOperator, flags, colors, onlyFavorites, favoriteOnly]);
  useEffect(() => {
    const ids = items.map((photo) => photo.id);
    onVisibleIdsChange((current) => current?.length === ids.length && current.every((id, index) => id === ids[index]) ? current : ids);
  }, [items, onVisibleIdsChange]);
  const menuOptions: FilmstripMenuOptions = { display, onDisplayChange: changeDisplay, viewMode, onViewModeChange: setViewMode, sortBy, onSortByChange, temporary: Boolean(selected.temporary) };
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (shortcutBlocked(event) || event.metaKey || event.ctrlKey || event.altKey || !(event.target instanceof Element) || !event.target.closest('.filmstrip:not(.result-filmstrip)')) return;
      if (event.shiftKey) return;
      const configured = loadShortcutMap();
      if (shortcutMatches(event, configured.gridView)) { event.preventDefault(); setViewMode('grid'); }
      else if (shortcutMatches(event, configured.listView)) { event.preventDefault(); setViewMode('filmstrip'); }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const metadataHeight = (display.names ? 20 : 0) + (display.ratings ? 16 : 0);
  const itemSize = 137;
  const groupStarts = useMemo(() => {
    const starts = new Set<string>();
    if (groupKeys) for (let index = 1; index < items.length; index += 1) {
      const previous = groupKeys.get(items[index - 1]!.id);
      const current = groupKeys.get(items[index]!.id);
      if (previous !== undefined && current !== undefined && previous !== current) starts.add(items[index]!.id);
    }
    return starts;
  }, [groupKeys, items]);
  const layout = useMemo(() => {
    if (viewMode === 'grid') return { positions: [] as { left: number; width: number }[], totalSize: 0 };
    let left = 0;
    const positions = items.map((photo) => {
      if (groupStarts.has(photo.id)) left += FILMSTRIP_GROUP_GAP - FILMSTRIP_ITEM_GAP;
      const preview = previewPhoto(photo);
      const src = preview.thumbnailSrc ?? preview.src;
      const ratio = preview.width && preview.height ? preview.width / preview.height : initialRatios.get(src) ?? 1.5;
      const width = Math.max(14, Math.max(1, viewport.height - 14 - metadataHeight) * ratio + 14);
      const position = { left, width };
      left += width + FILMSTRIP_ITEM_GAP;
      return position;
    });
    return { positions, totalSize: left };
  }, [items, initialRatios, viewport.height, metadataHeight, previewPhoto, viewMode, groupStarts]);
  const firstVisible = (() => {
    let lo = 0; let hi = layout.positions.length;
    const edge = viewport.scrollLeft - viewport.width;
    while (lo < hi) { const mid = (lo + hi) >>> 1; const position = layout.positions[mid]!; if (position.left + position.width < edge) lo = mid + 1; else hi = mid; }
    return lo;
  })();
  const lastVisible = (() => {
    let lo = firstVisible; let hi = layout.positions.length;
    const edge = viewport.scrollLeft + viewport.width * 2;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (layout.positions[mid]!.left <= edge) lo = mid + 1; else hi = mid; }
    return lo;
  })();
  const virtual = { start: firstVisible, end: lastVisible, totalSize: layout.totalSize };
  const visibleItems = items.slice(virtual.start, virtual.end);
  const selectedIndex = items.findIndex((photo) => photo.id === selected.id);
  const gridColumns = Math.max(1, Math.floor((Math.max(1, viewport.width - 20) + 8) / 120));
  const gridRowHeight = 96;
  const gridVirtual = viewMode === 'grid' && items.length > 500;
  const gridStartRow = gridVirtual ? Math.max(0, Math.floor(viewport.scrollTop / gridRowHeight) - 3) : 0;
  const gridEndRow = gridVirtual ? Math.min(Math.ceil(items.length / gridColumns), Math.ceil((viewport.scrollTop + viewport.height) / gridRowHeight) + 3) : Math.ceil(items.length / gridColumns);
  const gridStart = gridStartRow * gridColumns;
  const gridEnd = Math.min(items.length, gridEndRow * gridColumns);
  const gridItems = gridVirtual ? items.slice(gridStart, gridEnd) : items;
  const [burstDetails, setBurstDetails] = useState<Record<string, { modifiedAt: number | undefined; takenAt: number | null }>>({});
  const burstDetailsRef = useRef(burstDetails);
  const burstLoading = useRef(false);
  const burstStart = viewMode === 'grid' ? gridStart : virtual.start;
  const burstEnd = viewMode === 'grid' ? gridEnd : virtual.end;
  useEffect(() => {
    if (!display.bursts || selected.temporary || burstLoading.current) return;
    const timer = window.setTimeout(async () => {
      const candidates = items.slice(Math.max(0, burstStart - 1), Math.min(items.length, burstEnd + 1))
        .filter((photo) => !burstDetailsRef.current[photo.id] || burstDetailsRef.current[photo.id]?.modifiedAt !== photo.modifiedAt)
        .slice(0, 64);
      if (!candidates.length) return;
      burstLoading.current = true;
      try {
        const details = await window.desktopApi.getFileDetailsPage(candidates.map((photo) => photo.id));
        const updates = Object.fromEntries(candidates.map((photo) => {
          const value = details[photo.id]?.takenAt;
          const time = value ? Date.parse(value) : NaN;
          return [photo.id, { modifiedAt: photo.modifiedAt, takenAt: Number.isFinite(time) ? time : null }];
        }));
        burstDetailsRef.current = { ...burstDetailsRef.current, ...updates };
        setBurstDetails(burstDetailsRef.current);
      } catch { /* Retry when the visible range changes. */ }
      finally { burstLoading.current = false; }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [display.bursts, selected.temporary, items, burstStart, burstEnd, burstDetails]);
  const burstFrames: { left: number; top: number; width: number; height: number; key: string }[] = [];
  if (display.bursts && !selected.temporary) {
    const joins = (index: number) => {
      const left = items[index - 1];
      const right = items[index];
      if (!left || !right || left.folderId !== right.folderId) return false;
      const a = burstDetails[left.id];
      const b = burstDetails[right.id];
      if (!a || !b || a.modifiedAt !== left.modifiedAt || b.modifiedAt !== right.modifiedAt
        || a.takenAt === null || b.takenAt === null) return false;
      return Math.abs(a.takenAt - b.takenAt) <= 1_000;
    };
    const start = Math.max(0, burstStart - 1);
    const end = Math.min(items.length, burstEnd + 1);
    for (let index = start; index < end;) {
      let last = index;
      while (last + 1 < items.length && last + 1 < end && joins(last + 1)) last++;
      if (last > index) {
        const visibleStart = Math.max(index, burstStart);
        const visibleEnd = Math.min(last, burstEnd - 1);
        if (visibleStart <= visibleEnd) {
          if (viewMode === 'filmstrip') {
            const first = layout.positions[visibleStart]!;
            const final = layout.positions[visibleEnd]!;
            burstFrames.push({ left: first.left - 2, top: 0, width: final.left + final.width - first.left + 4, height: viewport.height, key: `${index}-${last}` });
          } else {
            for (let row = Math.floor(visibleStart / gridColumns); row <= Math.floor(visibleEnd / gridColumns); row++) {
              const first = Math.max(visibleStart, row * gridColumns);
              const final = Math.min(visibleEnd, (row + 1) * gridColumns - 1);
              const cellWidth = (Math.max(1, viewport.width - 20) - (gridColumns - 1) * 8) / gridColumns;
              burstFrames.push({ left: (first % gridColumns) * (cellWidth + 8) - 2, top: row * gridRowHeight - 2, width: (final - first + 1) * cellWidth + (final - first) * 8 + 4, height: 92, key: `${index}-${last}-${row}` });
            }
          }
        }
      }
      index = last + 1;
    }
  }
  const previewAssetKey = JSON.stringify((viewMode === 'grid' ? gridItems : visibleItems).map((photo) => photo.id));
  useEffect(() => window.desktopApi.onGenerationResultsChanged(() => {
    previewSummaryCache.current = {};
    setPreviewRevision(++livePreviewRevision.current);
  }), []);
  useEffect(() => {
    if (!previewTarget) return;
    let active = true;
    const visibleIds = JSON.parse(previewAssetKey) as string[];
    const missing = visibleIds.filter((id) => !previewSummaryCache.current[id]);
    if (!missing.length) return;
    void window.desktopApi.listGenerationCardSummaries(missing).then((summaries) => {
      if (!active || previewRevision !== livePreviewRevision.current) return;
      const next = { ...previewSummaryCache.current, ...summaries };
      const ids = Object.keys(next);
      for (const id of ids.slice(0, Math.max(0, ids.length - 512))) delete next[id];
      previewSummaryCache.current = next;
      setPreviewSummaries(next);
    }).catch(() => { /* Keep available previews until the next refresh. */ });
    return () => { active = false; };
  }, [previewAssetKey, previewTarget, previewRevision]);

  useEffect(() => {
    const selectPhotos = (event: Event) => {
      if (event.target === viewportRef.current) onSelectionChange(selectAll(items.map((photo) => photo.id)));
    };
    window.addEventListener('photoallisai:select-all-photos', selectPhotos);
    return () => window.removeEventListener('photoallisai:select-all-photos', selectPhotos);
  }, [items, onSelectionChange]);

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const updateWidth = () => {
      const style = getComputedStyle(element);
      const width = element.clientWidth;
      const height = Math.max(1, element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom));
      setViewport((current) => current.width === width && current.height === height ? current : { ...current, width, height });
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewMode]);
  useEffect(() => () => { if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current); }, []);

  useLayoutEffect(() => {
    const element = viewportRef.current;
    const index = selectedIndex;
    if (!element || index < 0 || viewport.width <= 0) return;
    const position = layout.positions[index];
    const selectionKey = `${viewMode}:${selected.id}:${index}:${viewport.width}:${viewport.height}:${position?.left ?? 0}:${position?.width ?? 0}`;
    if (lastAutoScrolledSelection.current === selectionKey) return;
    lastAutoScrolledSelection.current = selectionKey;
    if (viewMode === 'filmstrip') {
      const { left, width } = position!;
      if (left < element.scrollLeft || left + width > element.scrollLeft + element.clientWidth - 20) {
        element.scrollTo({ left: Math.max(0, left - (element.clientWidth - width) / 2), behavior: 'instant' });
      }
    } else {
      if (gridVirtual) {
        const top = Math.floor(index / gridColumns) * gridRowHeight;
        if (top < element.scrollTop || top + gridRowHeight > element.scrollTop + element.clientHeight) element.scrollTo({ top: Math.max(0, top - element.clientHeight / 2), behavior: 'instant' });
      } else window.setTimeout(() => element.querySelector<HTMLElement>(`[data-asset-id="${selected.id}"]`)?.scrollIntoView({ block: 'nearest' }), 0);
    }
  }, [items, selected.id, selectedIndex, viewMode, layout, viewport.width, viewport.height, gridVirtual, gridColumns]);

  return (
    <section className="filmstrip-region" onContextMenu={(event) => {
      if (event.target instanceof Element && event.target.closest('.viewer-footer')) return;
      event.preventDefault();
      onOpenContextMenu(event, selected, menuOptions);
    }}>
      {toolbarHost && createPortal(<div className="filmstrip-toolbar" onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        toolbarHost.closest('.viewer-footer')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: event.clientX, clientY: event.clientY }));
      }}>
        <span className="filmstrip-count" title={filtered ? `${collectionName} · 已加载 ${sourceItems.length} / ${totalCount} 张` : collectionName}>{filtered ? `${items.length} / ${sourceItems.length}` : totalCount} 张</span>
        <PhotoFilterBar compact scope="胶片" search={search} setSearch={setSearch} mediaType={mediaType} setMediaType={setMediaType} minimumRating={minimumRating} setMinimumRating={setMinimumRating} ratingOperator={ratingOperator} setRatingOperator={setRatingOperator} flags={flags} setFlags={setFlags} colors={colors} setColors={setColors} onlyFavorites={onlyFavorites} setOnlyFavorites={setOnlyFavorites} favoriteOnly={favoriteOnly} onFavoriteOnlyChange={onFavoriteOnlyChange} temporary={Boolean(selected.temporary)} />
      </div>, toolbarHost)}
      <div className={`filmstrip${viewMode === 'grid' ? ' is-grid' : ''}`} role="listbox" aria-label="照片" aria-multiselectable="true" tabIndex={0} ref={viewportRef} onKeyDown={(event) => {
        const focusIndex = items.findIndex((photo) => photo.id === (selection.focusId ?? selected.id));
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
          event.preventDefault();
          onSelectionChange(selectAll(items.map((photo) => photo.id)));
          return;
        }
        if ((event.metaKey || event.ctrlKey) && event.code === 'Space') {
          event.preventDefault();
          const photo = items[Math.max(0, focusIndex)];
          if (photo) onSelectionChange((current) => updateSelection(current, items.map((item) => item.id), photo.id, 'toggle'));
          return;
        }
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || items.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        const columns = viewMode === 'grid' ? Math.max(1, Math.floor((viewportRef.current?.clientWidth ?? itemSize) / itemSize)) : 1;
        const delta = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' ? -columns : columns;
        const nextPhoto = items[clamp(focusIndex < 0 ? (delta < 0 ? items.length - 1 : 0) : focusIndex + delta, 0, items.length - 1)]!;
        if (event.metaKey || event.ctrlKey) {
          onSelectionChange((current) => ({ ...current, focusId: nextPhoto.id }));
        } else {
          onSelect(nextPhoto, event.shiftKey ? 'range' : 'replace');
        }
        onFocusPhoto(nextPhoto);
        window.setTimeout(() => viewportRef.current?.querySelector<HTMLElement>(`[data-asset-id="${nextPhoto.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 0);
      }} onScroll={(event) => {
        const element = event.currentTarget;
        if (scrollFrame.current === null) scrollFrame.current = requestAnimationFrame(() => {
          scrollFrame.current = null;
          const scrollLeft = element.scrollLeft;
          const scrollTop = element.scrollTop;
          setViewport((current) => current.scrollLeft === scrollLeft && current.scrollTop === scrollTop ? current : { ...current, scrollLeft, scrollTop });
        });
        if (hasMore && !loading && (viewMode === 'grid' ? element.scrollTop + element.clientHeight >= element.scrollHeight - 220 : element.scrollLeft + element.clientWidth >= element.scrollWidth - itemSize * 3)) onLoadMore();
      }}>
        <div className={`filmstrip-track${items.length === 0 ? ' is-empty' : ''}`} style={viewMode === 'grid' ? undefined : { width: items.length === 0 ? '100%' : virtual.totalSize + (hasMore ? itemSize : 0) }}>
        {burstFrames.map(({ key, left, top, width, height }) => <span className="filmstrip-burst-frame" key={key} style={{ left, top, width, height }} aria-hidden="true" />)}
        {gridVirtual && <div className="filmstrip-grid-spacer" style={{ height: gridStartRow * gridRowHeight }} />}
        {(viewMode === 'grid' ? gridItems : visibleItems).map((photo, visibleIndex) => {
          const index = viewMode === 'grid' ? gridStart + visibleIndex : virtual.start + visibleIndex;
          const preview = previewPhoto(photo);
          const groupStart = groupStarts.has(photo.id);
          return (
          <Fragment key={photo.id}>
          {viewMode === 'filmstrip' && groupStart && <span className="filmstrip-group-divider" style={{ left: layout.positions[index]!.left - FILMSTRIP_GROUP_GAP / 2 }} aria-hidden="true" />}
          <button
            className={`thumb${selected.id === photo.id ? ' is-selected' : ''}${selection.selectedIds.has(photo.id) ? ' is-chosen' : ''}${photo.offline ? ' is-offline' : ''}${viewMode === 'grid' && groupStart ? ' is-group-start' : ''}`}
            data-asset-id={photo.id}
            title={photo.fileName}
            aria-label={photo.fileName}
            data-label-color={photo.labelColor ?? undefined}
            aria-description={photo.labelColor ? `${photoColorName(photo.labelColor)}标签` : undefined}
            style={{ ...(viewMode === 'grid' ? {} : layout.positions[index]), '--thumb-metadata-height': `${metadataHeight}px` } as React.CSSProperties}
            onClick={(event) => onSelect(
              photo,
              event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : 'replace'
            )}
            onContextMenu={(event) => {
              event.stopPropagation();
              if (event.ctrlKey) {
                event.preventDefault();
                onSelect(photo, event.shiftKey ? 'range' : 'toggle');
                return;
              }
              onOpenContextMenu(event, photo, menuOptions);
            }}
            draggable
            aria-grabbed={selection.selectedIds.has(photo.id)}
            onDragStart={(event) => dragDisplayed(event, photo)}
            role="option"
            aria-selected={selection.selectedIds.has(photo.id)}
            type="button"
          >
            <span className="raw-placeholder">{photo.src ? <Image size={22} /> : <File size={22} />}<small>{photo.format || '文件'}</small></span>
            {preview.thumbnailSrc || preview.src ? <CatalogImage src={preview.thumbnailSrc ?? preview.src} eager={Math.abs(index - selectedIndex) <= 8} /> : null}
            {mediaTypeForFormat(photo.format) === 'video' && <VideoDurationBadge assetId={photo.id} modifiedAt={photo.modifiedAt} sizeBytes={photo.sizeBytes} />}
            {photo.status && <i className={`status-dot status-${photo.status}`} />}
            {photo.offline && <i className="offline-badge">离线</i>}
            <span className="thumb-metadata">{display.names && <span className="thumb-name">{photo.fileName}</span>}{display.ratings && <span className="thumb-rating" aria-label={`${photo.rating} 星`}>{Array.from({ length: photo.rating }, (_, index) => <Star size={9} key={index} fill="currentColor" />)}</span>}</span>
            {photo.src && <PhotoDevelopBadge id={photo.id} />}{display.flags && <PhotoFlag photo={photo} />}
          </button>
          </Fragment>
          );
        })}
        {gridVirtual && <div className="filmstrip-grid-spacer" style={{ height: Math.max(0, Math.ceil(items.length / gridColumns) - gridEndRow) * gridRowHeight }} />}
        {items.length === 0 && <span className="filmstrip-empty">没有符合条件的照片</span>}
        {hasMore && <button className="filmstrip-more" type="button" style={viewMode === 'grid' ? undefined : { left: layout.totalSize }} onClick={onLoadMore} disabled={loading}>{loading ? '加载中' : '更多'}</button>}
        </div>
      </div>
    </section>
  );
}

function ResultFilmstrip({ results, selectedId, onSelect }: { results: GenerationResult[]; selectedId: string | null | undefined; onSelect: (result: GenerationResult) => void }): React.JSX.Element {
  const stripRef = useRef<HTMLDivElement>(null);
  const [stripHeight, setStripHeight] = useState(0);
  const [decodedRatios, setDecodedRatios] = useState<Record<string, number>>({});
  const versionNumbers = generationVersionNumbers(results);
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const observer = new ResizeObserver(() => setStripHeight(strip.clientHeight));
    observer.observe(strip);
    setStripHeight(strip.clientHeight);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { stripRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [selectedId]);
  return <div className="filmstrip result-filmstrip" role="listbox" aria-label="本批 AI 图片" ref={stripRef} tabIndex={0} onKeyDown={(event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    const index = results.findIndex((result) => result.id === selectedId);
    const next = results[clamp(index + (event.key === 'ArrowLeft' ? -1 : 1), 0, results.length - 1)];
    if (next) onSelect(next);
  }}>
    {results.map((result) => {
      const ratio = result.width && result.height ? result.width / result.height : decodedRatios[result.id] ?? 1.5;
      const width = Math.max(30, Math.round(Math.max(1, stripHeight - 44) * ratio + 14));
      return <button type="button" role="option" draggable onDragStart={(event) => {
        const resultPhoto = { id: result.assetId, fileName: result.fileName, src: result.resultUrl };
        preparePhotoDrag(event, resultPhoto, { selectedIds: new Set([result.assetId]), focusId: result.assetId, anchorId: result.assetId },
          () => [{ kind: 'result', resultId: result.id }]);
      }} aria-selected={result.id === selectedId} aria-label={`${result.fileName} · V${versionNumbers.get(result.id)}`} title={result.fileName} data-result-id={result.id} className={`thumb${result.id === selectedId ? ' is-selected is-chosen' : ''}`} style={{ width, flexBasis: width, '--thumb-metadata-height': '20px' } as React.CSSProperties} key={result.id} onClick={() => onSelect(result)}>
      <CatalogImage src={result.resultUrl} alt={result.fileName} onAspectRatio={result.width && result.height ? undefined : (value) => setDecodedRatios((current) => current[result.id] === value ? current : { ...current, [result.id]: value })} />
      <span className="thumb-index">V{versionNumbers.get(result.id)}{result.reviewState === 'preferred' && <Star size={10} fill="currentColor" aria-label="首选" />}</span>
      <span className="thumb-metadata"><span className="thumb-name">{result.fileName.replace(/__ai__v\d+_.+(?=\.[^.]+$)/i, '')}</span></span>
    </button>;
    })}
  </div>;
}

type ViewerOpenOptions = { groupKeys?: ReadonlyMap<string, string>; develop?: boolean; target?: 'latest-ai'; resultId?: string | undefined; results?: GenerationResult[] };
type ViewerDisplayedFile = { kind: 'asset'; photo: Photo } | { kind: 'result'; result: GenerationResult };
type OpenTaskViewer = (assetId: string, assetIds?: string[], options?: ViewerOpenOptions) => void;
const VIEWER_WINDOW_SIZE = 200;
const VIEWER_WINDOW_MARGIN = 40;

function viewerWindowStart(position: number, total: number): number {
  return Math.min(Math.max(0, position - Math.floor(VIEWER_WINDOW_SIZE / 2)), Math.max(0, total - VIEWER_WINDOW_SIZE));
}

function taskGenerationResults(tasks: PersistedTask[]): GenerationResult[] {
  return tasks.flatMap((task) => {
    const parsed = generationResultSchema.safeParse(task.result?.generation);
    return task.kind === 'generation' && parsed.success ? [parsed.data] : [];
  });
}

function Viewer({
  photo,
  results,
  isDemo,
  trackedExportNotice,
  onReview,
  onOpenContextMenu,
  onClose,
  initialResultId,
  initialVersionTarget,
  onVersionTargetChange,
  resultsLoading = false,
  coalesceNavigation = false,
  nextImageSource,
  resultSequence,
  rawCompanion,
  previewCompanion,
  onToolbarHostChange,
  onWorkflowStageChange,
  onDisplayedFileChange,
  onBrowseVersion,
  onOpenDevelop,
  onOpenDevelopPresets,
  developView, artworkDock
}: {
  photo: Photo;
  results: GenerationResult[];
  isDemo: boolean;
  trackedExportNotice: string;
  onReview: (resultId: string, reviewState: GenerationResult['reviewState']) => Promise<void>;
  onOpenContextMenu: (event: React.MouseEvent, resultId: string | null) => void;
  onClose?: (() => void) | undefined;
  initialResultId?: string | null | undefined;
  initialVersionTarget?: string | undefined;
  onVersionTargetChange?: ((target: string) => void) | undefined;
  resultsLoading?: boolean;
  coalesceNavigation?: boolean;
  nextImageSource?: string | undefined;
  resultSequence?: GenerationResult[] | undefined;
  rawCompanion?: Photo | null | undefined;
  previewCompanion?: Photo | undefined;
  onToolbarHostChange: (element: HTMLDivElement | null) => void;
  onWorkflowStageChange?: ((photo: Photo) => void) | undefined;
  onDisplayedFileChange?: ((file: ViewerDisplayedFile) => void) | undefined;
  onBrowseVersion?: (() => void) | undefined;
  onOpenDevelop?: ((tool?: DevelopOpenShortcut, assetId?: string) => void) | undefined;
  onOpenDevelopPresets?: (() => void) | undefined;
  developView?: DevelopView | undefined;
  artworkDock?: HTMLElement | null | undefined;
}): React.JSX.Element {
  const canDevelop = !isDemo && canDevelopPhoto(photo) && Boolean(onOpenDevelop);
  const [versionTarget, setVersionTarget] = useState<string>(() => {
    if (initialVersionTarget) return initialVersionTarget;
    return readVersionTarget();
  });
  const versionNumbers = resultSequence?.length ? generationVersionNumbers(resultSequence)
    : new Map([...results].sort((a, b) => a.createdAt - b.createdAt || a.version - b.version || a.id.localeCompare(b.id))
      .map((result, index) => [result.id, index + 1]));
  useEffect(() => { onVersionTargetChange?.(versionTarget); }, [versionTarget, onVersionTargetChange]);
  const manualStagePhotoId = useRef<string | null>(null);
  const [targetRevision, setTargetRevision] = useState(0);
  const changeVersionTarget = (target: string) => {
    manualStagePhotoId.current = null;
    setVersionTarget(target);
    saveVersionTarget(target);
    setTargetRevision((revision) => revision + 1);
  };
  const [compareMode, setCompareMode] = useState<CompareMode>('single');
  const [split, setSplit] = useState(52);
  const [showOriginal, setShowOriginal] = useState(false);
  const [holdingPreviousVersion, setHoldPreviousVersion] = useState(false);
  const [compareGeneratedParent, setCompareGeneratedParent] = useState(() => localStorage.getItem(GENERATED_IMAGE_COMPARE_KEY) === 'true');
  useEffect(() => {
    const onChange = (event: Event) => setCompareGeneratedParent(Boolean((event as CustomEvent<boolean>).detail));
    window.addEventListener(GENERATED_IMAGE_COMPARE_EVENT, onChange);
    return () => window.removeEventListener(GENERATED_IMAGE_COMPARE_EVENT, onChange);
  }, []);
  const [selectedResultId, setSelectedResultId] = useState<string | null>(initialResultId !== undefined ? initialResultId : results[0]?.id ?? null);
  const [zoom, setZoom] = useState(1);
  const rememberedZoomRef = useRef(Number(localStorage.getItem('photoallisai.viewer-double-click-percent')) || 100);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const touchGestureRef = useRef<{ distance: number; center: { x: number; y: number }; zoom: number; pan: { x: number; y: number } } | null>(null);
  const touchPanRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const videoSeekingRef = useRef(false);
  const wheelEndTimerRef = useRef<number | undefined>(undefined);
  const [imageAspectRatio, setImageAspectRatio] = useState(() => photo.src ? IMAGE_ASPECT_RATIOS.get(photo.src) ?? 3 / 2 : 3 / 2);
  const [fittedSize, setFittedSize] = useState({ width: 0, height: 0 });
  const [naturalWidth, setNaturalWidth] = useState(0);
  const [background, setBackground] = useState<'neutral' | 'checker' | 'light' | 'dark'>(() => {
    const saved = localStorage.getItem('photoallisai.viewer-background');
    return saved === 'checker' || saved === 'light' || saved === 'dark' ? saved : 'neutral';
  });
  const [fitMode, setFitMode] = useState<'fit' | 'actual' | 'width' | 'custom'>('fit');
  const [viewerNotice, setViewerNotice] = useTransientNotice();
  const [videoStatus, setVideoStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => { setVideoStatus('loading'); }, [photo.id]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoCanvasRef = useRef<HTMLDivElement>(null);
  const [videoTime, setVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoPaused, setVideoPaused] = useState(true);
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoVolume, setVideoVolume] = useState(.8);
  const [videoFullscreen, setVideoFullscreen] = useState(false);
  const developOpen = Boolean(developView?.panelOpen);
  const holdPreviousVersion = !developOpen && holdingPreviousVersion;
  useLayoutEffect(() => {
    if (!developOpen || !developView?.raw) return;
    setVersionTarget('stage:original');
    if (initialResultId !== undefined) setTargetRevision((revision) => revision || 1);
  }, [developOpen, developView?.raw, initialResultId]);
  useEffect(() => {
    const canEditVideo = mediaTypeForFormat(photo.format) === 'video' && !photo.temporary;
    if (!canDevelop && !canEditVideo) return;
    const openEditor = (event: KeyboardEvent) => {
      if (shortcutBlocked(event)) return;
      if (canEditVideo && shortcutMatches(event, loadShortcutMap().editMedia)) {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent('photoallisai:edit-video', { detail: photo.id }));
      } else if (canDevelop && !developOpen && event.target instanceof Element &&
        (event.target === document.body || event.target.closest('.inline-photo-viewer, .viewer-workspace'))) {
        const tool = developOpenShortcut(event);
        if (!tool && !shortcutMatches(event, loadShortcutMap().editMedia)) return;
        event.preventDefault();
        onOpenDevelop?.(tool, photo.id);
      }
    };
    window.addEventListener('keydown', openEditor);
    return () => window.removeEventListener('keydown', openEditor);
  }, [canDevelop, developOpen, onOpenDevelop, photo.id, photo.format, photo.temporary]);
  useEffect(() => {
    const updateFullscreen = () => setVideoFullscreen(document.fullscreenElement === videoCanvasRef.current);
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);
  const toggleVideoPlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => setViewerNotice('视频无法开始播放'));
    else video.pause();
  }, [setViewerNotice]);
  const toggleVideoFullscreen = () => {
    const container = videoCanvasRef.current;
    if (!container) return;
    const operation = document.fullscreenElement === container ? document.exitFullscreen() : container.requestFullscreen();
    void operation.catch(() => setViewerNotice('无法切换视频全屏'));
  };
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Photo and video use different canvases. Restore navigation focus if
    // replacing the focused canvas or its controls left it on the document.
    if (document.activeElement === document.body) {
      (canvasWrapRef.current ?? videoCanvasRef.current)?.focus({ preventScroll: true });
    }
  }, [photo.id, photo.format, photo.liveMotionUrl]);
  const { stages: workflowStages, result: targetResult, member: targetMember, rawMember } = resolveViewerVersion(photo, results, versionTarget);
  const availableRaw = rawMember ? mapCatalogAssets([rawMember.asset])[0] : isRawPhoto(photo) ? photo : rawCompanion;
  const [temporaryPreview, setTemporaryPreview] = useState<{ rawId: string; photo: Photo }>();
  const temporaryRawId = photo.temporary && isRawPhoto(photo) ? photo.id : undefined;
  useEffect(() => {
    if (!temporaryRawId) return;
    let active = true;
    void window.desktopApi.resolveCatalogPreviewCompanion(temporaryRawId).then((asset) => {
      if (active && asset) setTemporaryPreview({ rawId: temporaryRawId, photo: { ...mapCatalogAssets([asset])[0]!, temporary: true } });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [temporaryRawId]);
  const pairedJpeg = previewCompanion ?? (temporaryPreview?.rawId === photo.id ? temporaryPreview.photo : undefined);
  const explicitResult = initialResultId !== undefined && targetRevision === 0;
  const availableResult = (id: string | null | undefined) => results.find((result) => result.id === id)
    ?? resultSequence?.find((result) => result.id === id);
  const initialSelectionId = explicitResult ? availableResult(initialResultId)?.id ?? null : targetResult?.id ?? null;
  const targetPhotoId = explicitResult || resultsLoading ? null : versionTarget === 'raw' && !rawMember ? null : targetMember?.asset.id ?? null;
  const effectiveSelectionId = targetPhotoId && targetPhotoId !== photo.id ? null : initialSelectionId;
  useEffect(() => {
    if (developOpen || !targetPhotoId || targetPhotoId === photo.id || !photo.workflow || manualStagePhotoId.current === photo.id) return;
    const member = photo.workflow.members.find((item) => item.asset.id === targetPhotoId);
    if (member) onWorkflowStageChange?.({ ...mapCatalogAssets([member.asset])[0]!, workflow: photo.workflow });
  }, [developOpen, targetPhotoId, photo.id, photo.workflow, onWorkflowStageChange, targetRevision]);
  const selectedResult = developOpen ? undefined : availableResult(selectedResultId) ?? (explicitResult ? availableResult(initialResultId) : undefined);
  const resultIndex = resultSequence?.findIndex((result) => result.id === selectedResultId) ?? -1;
  const resultPosition = resultIndex >= 0 ? `${resultIndex + 1}/${resultSequence!.length}` : undefined;
  const generatedSource = isDemo ? photo.src : selectedResult?.resultUrl;
  const [bufferedGeneratedSource, setBufferedGeneratedSource] = useState(generatedSource);
  const [readyBaseSource, setReadyBaseSource] = useState<string>();
  const developed = developView?.preview;
  const originalStage = workflowStages[0];
  const originalMember = originalStage ? photo.workflow?.members.find((member) => member.stageId === originalStage.id && !member.asset.offline && !isRawPhoto(member.asset)) ?? photo.workflow?.members.find((member) => member.stageId === originalStage.id && !member.asset.offline) : undefined;
  const workflowOriginal = originalMember && mapCatalogAssets([originalMember.asset])[0];
  const originalPhoto = workflowOriginal && !isRawPhoto(workflowOriginal) ? workflowOriginal : pairedJpeg ?? workflowOriginal ?? photo;
  const rawBase = (developOpen ? developView?.raw : versionTarget === 'raw') && availableRaw ? availableRaw
    : !developOpen && pairedJpeg && (!photo.workflow || versionTarget === 'stage:original') ? pairedJpeg : photo;
  const showingOriginal = !generatedSource && versionTarget !== 'raw' && originalPhoto.id === rawBase.id;
  const comparisonPhoto = versionTarget === 'raw' || !showingOriginal ? originalPhoto : availableRaw;
  const parentSource = selectedResult?.inputSources?.[0];
  const parentResult = compareGeneratedParent && parentSource?.kind === 'result'
    ? results.find((result) => result.id === parentSource.resultId)
    : undefined;
  const baseSource = holdPreviousVersion && parentResult ? parentResult.resultUrl
    : holdPreviousVersion && comparisonPhoto ? comparisonPhoto.originalSrc ?? comparisonPhoto.src
      : rawBase.originalSrc ?? rawBase.src;
  const basePreviewSource = holdPreviousVersion && parentResult ? undefined : holdPreviousVersion && comparisonPhoto ? comparisonPhoto.src : rawBase.src;
  const waitingForBase = resultsLoading || Boolean(baseSource && readyBaseSource !== baseSource);
  const displayedGeneratedSource = developOpen ? undefined : generatedSource ?? (waitingForBase ? bufferedGeneratedSource : undefined);
  useEffect(() => {
    if (generatedSource || !waitingForBase) setBufferedGeneratedSource(generatedSource);
  }, [generatedSource, waitingForBase]);
  const activeSource = displayedGeneratedSource && !showOriginal && !holdPreviousVersion ? displayedGeneratedSource : baseSource;
  const dragViewedPhoto = (event: React.DragEvent) => {
    const result = !showOriginal && !holdPreviousVersion
      ? [selectedResult, ...results, ...(resultSequence ?? [])].find((item) => item?.resultUrl === displayedGeneratedSource)
      : undefined;
    const shown = developView ? photo : (holdPreviousVersion && comparisonPhoto ? comparisonPhoto : rawBase);
    preparePhotoDrag(event, photo, { selectedIds: new Set([photo.id]), focusId: photo.id, anchorId: photo.id }, () => [
      result ? { kind: 'result', resultId: result.id } : { kind: 'displayed-asset', assetId: shown.id }
    ]);
  };
  const lastDisplayedFileKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!onDisplayedFileChange) return;
    const displayedFile: ViewerDisplayedFile = selectedResult?.resultUrl === activeSource ? { kind: 'result', result: selectedResult }
      : parentResult?.resultUrl === activeSource ? { kind: 'result', result: parentResult }
        : { kind: 'asset', photo: holdPreviousVersion && comparisonPhoto ? comparisonPhoto : rawBase };
    const key = `${displayedFile.kind}:${displayedFile.kind === 'result' ? displayedFile.result.id : displayedFile.photo.id}`;
    if (lastDisplayedFileKey.current === key) return;
    lastDisplayedFileKey.current = key;
    onDisplayedFileChange(displayedFile);
  });
  const sourceSizes = useRef(new Map<string, { width: number; height: number }>());
  const canCompare = !developOpen && Boolean(generatedSource);
  const showingGenerated = Boolean(displayedGeneratedSource) && !showOriginal && !holdPreviousVersion && compareMode === 'single';
  const shownRatio = developed && !showingGenerated ? developed.width / developed.height : imageAspectRatio;
  const pixelZoom = actualPixelZoom(developed?.width ?? naturalWidth, fittedSize.width, window.devicePixelRatio);
  const maxZoom = Math.max(8, pixelZoom * 8);
  const minZoom = Math.min(.05, pixelZoom / 10);
  const zoomPercent = (developed?.width || naturalWidth) && fittedSize.width ? Math.round(zoom / pixelZoom * 100) : 100;
  useEffect(() => {
    if (fitMode === 'fit' || zoom <= 1.001 || !naturalWidth || !fittedSize.width) return;
    const percent = zoom / pixelZoom * 100;
    rememberedZoomRef.current = percent;
    localStorage.setItem('photoallisai.viewer-double-click-percent', String(percent));
  }, [zoom, pixelZoom, naturalWidth, fittedSize.width, fitMode]);
  const setViewMode = useCallback((mode: 'fit' | 'actual' | 'width') => {
    setFitMode(mode);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (fitMode === 'fit') setZoom(1);
    else if (fitMode === 'actual') setZoom(pixelZoom);
    else if (fitMode === 'width') setZoom(canvasWrapRef.current ? canvasWrapRef.current.clientWidth / Math.max(1, fittedSize.width) : 1);
  }, [fitMode, fittedSize.width, fittedSize.height, pixelZoom]);

  useLayoutEffect(() => {
    setSelectedResultId(developOpen && !initialResultId ? null : effectiveSelectionId);
    setZoom(1);
    setFitMode('fit');
    setPan({ x: 0, y: 0 });
    touchGestureRef.current = null;
    touchPanRef.current = null;
  }, [photo.id, photo.src, effectiveSelectionId]);
  useLayoutEffect(() => {
    if (developOpen && !initialResultId) setSelectedResultId(null);
  }, [developOpen, initialResultId]);

  useLayoutEffect(() => {
    const container = canvasWrapRef.current;
    if (!container) return;
    const fit = () => {
      const availableWidth = Math.max(1, container.clientWidth);
      const availableHeight = Math.max(1, container.clientHeight);
      const width = Math.min(availableWidth, availableHeight * shownRatio);
      setFittedSize({ width, height: width / shownRatio });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    return () => observer.disconnect();
  }, [shownRatio]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (mediaTypeForFormat(photo.format) === 'video' && event.code === 'Space' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (target instanceof Element && target.closest('button')) return;
        event.preventDefault();
        if (event.type === 'keydown' && !event.repeat) toggleVideoPlayback();
        return;
      }
      if (event.code === 'Space' && event.type === 'keyup') {
        setHoldPreviousVersion(false);
        return;
      }
      if (!(target instanceof Element) || shortcutBlocked(event) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (target.closest('video')) return;
      if (event.code === 'Space') {
        event.preventDefault();
        setHoldPreviousVersion(true);
      }
      const configured = loadShortcutMap();
      if (shortcutMatches(event, configured.showOriginal)) setShowOriginal(event.type === 'keydown');
      if (event.type === 'keydown' && target.closest('.canvas-wrap')) {
        if (shortcutMatches(event, configured.fitViewer)) { event.preventDefault(); setViewMode('fit'); }
        else if (shortcutMatches(event, configured.actualViewer)) { event.preventDefault(); setViewMode(fitMode === 'actual' ? 'fit' : 'actual'); }
      }
    };
    const restore = () => setHoldPreviousVersion(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', restore);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', restore);
    };
  }, [fitMode, setViewMode, photo.format, toggleVideoPlayback]);

  useEffect(() => {
    const onMenuCommand = (event: Event) => {
      const command = (event as CustomEvent<MenuCommand>).detail;
      if (command === 'fit-image') setViewMode('fit');
      else if (command === 'zoom-100') setViewMode('actual');
      else if (command === 'toggle-original') {
        setShowOriginal((current) => !current);
      }
    };
    window.addEventListener('photoallisai:menu-command', onMenuCommand);
    return () => window.removeEventListener('photoallisai:menu-command', onMenuCommand);
  }, [setViewMode]);

  useEffect(() => () => {
    if (wheelEndTimerRef.current !== undefined) window.clearTimeout(wheelEndTimerRef.current);
  }, []);

  const adjustZoom = (factor: number) => {
    setFitMode('custom');
    setZoom((current) => {
      const next = clamp(current * factor, minZoom, maxZoom);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };
  useEffect(() => {
    const zoomShortcut = (event: KeyboardEvent) => {
      if (shortcutBlocked(event) || event.metaKey || event.ctrlKey || event.altKey || !(event.target instanceof Element) || !event.target.closest('.canvas-wrap')) return;
      if (event.key === '+' || event.key === '=') { event.preventDefault(); adjustZoom(1.25); }
      else if (event.key === '-') { event.preventDefault(); adjustZoom(.8); }
    };
    window.addEventListener('keydown', zoomShortcut);
    return () => window.removeEventListener('keydown', zoomShortcut);
  });
  const constrainPan = useCallback((nextPan: { x: number; y: number }, nextZoom: number) => {
    const container = canvasWrapRef.current;
    if (!container || nextZoom <= 1) return { x: 0, y: 0 };
    return boundPan(nextPan, nextZoom, fittedSize, { width: container.clientWidth, height: container.clientHeight });
  }, [fittedSize]);
  const captureAspectRatio = (source: string, image: HTMLImageElement) => {
    const loadedUrl = new URL(image.src);
    loadedUrl.searchParams.delete('source');
    loadedUrl.searchParams.delete('develop');
    const decodedSource = loadedUrl.href === new URL(source, window.location.href).href ? source : source === baseSource
      ? (basePreviewSource && loadedUrl.href === new URL(basePreviewSource, window.location.href).href ? basePreviewSource : undefined)
      : undefined;
    if (!decodedSource) return;
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      if (source === baseSource) setReadyBaseSource(baseSource);
      sourceSizes.current.set(decodedSource, { width: image.naturalWidth, height: image.naturalHeight });
      if (source === activeSource) {
        const ratio = image.naturalWidth / image.naturalHeight;
        setImageAspectRatio(ratio);
        setNaturalWidth(image.naturalWidth);
        const container = canvasWrapRef.current;
        if (container) {
          const availableWidth = Math.max(1, container.clientWidth);
          const availableHeight = Math.max(1, container.clientHeight);
          const width = Math.min(availableWidth, availableHeight * ratio);
          setFittedSize({ width, height: width / ratio });
        }
      }
    }
  };

  if (photo.temporary && !photo.src) {
    return <section className="viewer"><div className="canvas-wrap background-neutral" tabIndex={0} ref={canvasWrapRef}
      onContextMenu={(event) => onOpenContextMenu(event, null)}>
      <div className="viewer-title">{onClose && <IconButton label="关闭看图" onClick={onClose}><ChevronLeft size={16} /></IconButton>}<span title={photo.fileName}>{photo.fileName}</span></div>
      <div className="preview-unavailable"><File size={36} /><strong>此文件无法预览</strong></div>
    </div></section>;
  }

  if (mediaTypeForFormat(photo.format) === 'video') {
    const videoSource = `photovideo://${photo.temporary ? 'temporary' : 'asset'}/${photo.id}?v=${photo.modifiedAt}-${photo.sizeBytes}`;
    return <section className="viewer video-viewer" data-label-color={photo.labelColor ?? undefined}><div className="canvas-wrap video-canvas-wrap background-neutral" tabIndex={0} ref={videoCanvasRef}>
      <div className="viewer-title">{onClose && <IconButton label="关闭看图" onClick={onClose}><ChevronLeft size={16} /></IconButton>}<span title={photo.fileName}>{photo.fileName}</span><i>视频</i></div>
      <video ref={videoRef} key={photo.id} className="viewer-video-player" src={videoSource} poster={photo.thumbnailSrc} playsInline autoPlay preload="auto" aria-label={`播放 ${photo.fileName}`} onLoadStart={() => setVideoStatus('loading')} onLoadedMetadata={(event) => { setVideoStatus('ready'); setVideoDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0); }} onDurationChange={(event) => setVideoDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)} onTimeUpdate={(event) => { if (!videoSeekingRef.current) setVideoTime(event.currentTarget.currentTime); }} onPlay={() => setVideoPaused(false)} onPause={() => setVideoPaused(true)} onCanPlay={() => setVideoStatus('ready')} onError={() => setVideoStatus('error')} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose?.(); } }} />
      <div className="video-controls" role="group" aria-label="视频播放控件" onPointerDown={(event) => event.stopPropagation()}>
        <input className="video-seek" type="range" min={0} max={Math.max(videoDuration, .01)} step={.01} value={Math.min(videoTime, videoDuration || 0)} style={{ '--video-progress': `${videoDuration ? videoTime / videoDuration * 100 : 0}%` } as React.CSSProperties} aria-label="播放进度" onPointerDown={() => { videoSeekingRef.current = true; }} onPointerUp={() => { videoSeekingRef.current = false; }} onPointerCancel={() => { videoSeekingRef.current = false; }} onBlur={() => { videoSeekingRef.current = false; }} onChange={(event) => { const nextTime = Number(event.target.value); const video = videoRef.current; if (video) video.currentTime = nextTime; setVideoTime(nextTime); }} />
        <div className="video-control-row">
          <button className="video-control-button" type="button" aria-label={videoPaused ? '播放' : '暂停'} title={videoPaused ? '播放' : '暂停'} onClick={toggleVideoPlayback}>{videoPaused ? <Play size={17} fill="currentColor" /> : <Pause size={17} fill="currentColor" />}</button>
          <span className="video-time" aria-live="off">{formatMediaTime(videoTime)} <i>/</i> {formatMediaTime(videoDuration)}</span>
          <span className="video-controls-spacer" />
          <button className="video-control-button" type="button" aria-label={videoMuted ? '取消静音' : '静音'} title={videoMuted ? '取消静音' : '静音'} onClick={() => { const next = !videoMuted; setVideoMuted(next); if (videoRef.current) videoRef.current.muted = next; }}>{videoMuted || videoVolume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
          <input className="video-volume" type="range" min={0} max={1} step={.01} value={videoMuted ? 0 : videoVolume} aria-label="音量" onChange={(event) => { const value = Number(event.target.value); setVideoVolume(value); setVideoMuted(value === 0); if (videoRef.current) { videoRef.current.volume = value; videoRef.current.muted = value === 0; } }} />
          <button className="video-control-button" type="button" aria-label={videoFullscreen ? '退出视频全屏' : '视频全屏'} title={videoFullscreen ? '退出全屏' : '全屏'} onClick={toggleVideoFullscreen}>{videoFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
          {!photo.temporary && <VideoHighlights key={photo.id} assetId={photo.id} duration={videoDuration} video={videoRef} />}
          {!photo.temporary && <button className="video-control-button" type="button" aria-label="编辑视频" title="编辑视频 (D)" onClick={() => window.dispatchEvent(new CustomEvent('photoallisai:edit-video', { detail: photo.id }))}><Clapperboard size={16} /></button>}
        </div>
      </div>
      {videoStatus === 'loading' && <div className="viewer-video-status" role="status"><LoaderCircle size={15} className="is-spinning" />读取视频中</div>}
      {videoStatus === 'error' && <div className="viewer-video-status is-error" role="alert"><CircleAlert size={16} />无法播放此视频，请检查文件是否可访问或编码是否受支持。</div>}
    </div></section>;
  }
  if (photo.liveMotionUrl) {
    return <section className="viewer video-viewer live-photo-viewer" data-label-color={photo.labelColor ?? undefined}><div className="canvas-wrap video-canvas-wrap background-neutral" tabIndex={0} ref={videoCanvasRef}>
      <div className="viewer-title">{onClose && <IconButton label="关闭看图" onClick={onClose}><ChevronLeft size={16} /></IconButton>}<span title={photo.fileName}>{photo.fileName}</span><i>实况</i></div>
      <video key={photo.id} className="live-photo-motion" src={photo.liveMotionUrl} poster={photo.thumbnailSrc ?? photo.src} autoPlay muted loop playsInline preload="auto" aria-label={`${photo.fileName}实况片段`} onCanPlay={() => setVideoStatus('ready')} onError={() => setVideoStatus('error')} />
      {videoStatus === 'error' && <div className="viewer-video-status is-error" role="status"><CircleAlert size={16} />实况片段暂不可用，仍可查看静态照片。</div>}
    </div></section>;
  }
  return (
    <section className="viewer" data-label-color={photo.labelColor ?? undefined}>

      <div className={`canvas-wrap background-${background}${zoom > 1 ? ' is-zoomed' : ''}`} tabIndex={0} ref={canvasWrapRef} onContextMenu={(event) => onOpenContextMenu(event, selectedResult?.id ?? null)} onWheel={(event) => {
        const container = event.currentTarget;
        container.classList.add('is-gesturing');
        if (wheelEndTimerRef.current !== undefined) window.clearTimeout(wheelEndTimerRef.current);
        wheelEndTimerRef.current = window.setTimeout(() => container.classList.remove('is-gesturing'), 90);
        if (event.ctrlKey || event.metaKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) {
          event.preventDefault();
          const rect = container.getBoundingClientRect();
          const pointer = { x: event.clientX - (rect.left + rect.width / 2), y: event.clientY - (rect.top + rect.height / 2) };
          const normalizedDelta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 80 : 1);
          setFitMode('custom');
          setZoom((current) => {
            const next = clamp(current * Math.exp(-normalizedDelta * 0.004), minZoom, maxZoom);
            setPan((currentPan) => constrainPan(zoomAround(currentPan, pointer, current, next), next));
            return next;
          });
        } else if (zoom > 1) {
          event.preventDefault();
          setPan((current) => constrainPan({ x: current.x - event.deltaX, y: current.y - event.deltaY }, zoom));
        }
      }} onDoubleClick={(event) => {
            if (event.target instanceof Element && event.target.closest('input, button')) return;
            if (zoom > 1.001) { setViewMode('fit'); return; }
            const rect = canvasWrapRef.current!.getBoundingClientRect();
            const pointer = { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
            const next = clamp(Math.max(1.5, rememberedZoomRef.current / 100 * pixelZoom), minZoom, maxZoom);
            setFitMode('custom');
            setPan(zoomAround(pan, pointer, zoom, next));
            setZoom(next);
          }} onTouchStart={(event) => {
            const touches = event.touches;
            if (touches.length >= 2) {
              const first = touches[0]!;
              const second = touches[1]!;
              touchGestureRef.current = {
                distance: Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)),
                center: { x: (first.clientX + second.clientX) / 2, y: (first.clientY + second.clientY) / 2 },
                zoom,
                pan,
              };
              touchPanRef.current = null;
            } else if (touches.length === 1 && zoom > 1) {
              touchPanRef.current = { x: touches[0]!.clientX, y: touches[0]!.clientY, panX: pan.x, panY: pan.y };
            }
          }} onTouchMove={(event) => {
            const touches = event.touches;
            const gesture = touchGestureRef.current;
            if (touches.length >= 2 && gesture) {
              const first = touches[0]!;
              const second = touches[1]!;
              const center = { x: (first.clientX + second.clientX) / 2, y: (first.clientY + second.clientY) / 2 };
              const distance = Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY));
              const next = clamp(gesture.zoom * Math.pow(distance / gesture.distance, 1.15), minZoom, maxZoom);
              const rect = event.currentTarget.getBoundingClientRect();
              const anchor = { x: gesture.center.x - rect.left - rect.width / 2, y: gesture.center.y - rect.top - rect.height / 2 };
              const nextPan = zoomAround(gesture.pan, anchor, gesture.zoom, next);
              setFitMode('custom');
              setPan(constrainPan({ x: nextPan.x + center.x - gesture.center.x, y: nextPan.y + center.y - gesture.center.y }, next));
              setZoom(next);
            } else if (touches.length === 1 && touchPanRef.current && zoom > 1) {
              const origin = touchPanRef.current;
              setPan(constrainPan({ x: origin.panX + touches[0]!.clientX - origin.x, y: origin.panY + touches[0]!.clientY - origin.y }, zoom));
            }
          }} onTouchEnd={(event) => {
            touchGestureRef.current = null;
            const touch = event.touches[0];
            touchPanRef.current = touch && zoom > 1 ? { x: touch.clientX, y: touch.clientY, panX: pan.x, panY: pan.y } : null;
          }} onTouchCancel={() => {
            touchGestureRef.current = null;
            touchPanRef.current = null;
          }} onPointerDown={(event) => {
        if (event.pointerType === 'touch') return;
        if (event.target instanceof Element && event.target.closest('button, input, select, [role="slider"]')) return;
        if (event.button === 0) event.currentTarget.focus({ preventScroll: true });
        if (zoom <= 1 || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        panOriginRef.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
        event.currentTarget.classList.add('is-panning');
      }} onPointerMove={(event) => {
        if (event.pointerType === 'touch') return;
        const origin = panOriginRef.current;
        if (!origin) return;
        setPan(constrainPan({ x: origin.panX + event.clientX - origin.x, y: origin.panY + event.clientY - origin.y }, zoom));
      }} onPointerUp={(event) => {
        if (event.pointerType === 'touch') return;
        panOriginRef.current = null;
        event.currentTarget.classList.remove('is-panning');
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      }} onPointerCancel={(event) => {
        if (event.pointerType === 'touch') return;
        panOriginRef.current = null;
        event.currentTarget.classList.remove('is-panning');
      }}>
        <div className="viewer-title">
          {onClose && <IconButton label="关闭看图" onClick={onClose}><ChevronLeft size={16} /></IconButton>}
          <span title={photo.fileName}>{photo.fileName}</span>
          <PhotoFlag photo={photo} />
        </div>
        {!isDemo && (!developOpen || results.length > 0 || photo.workflow) && <div className="viewer-target-version" title="目标版本：优先显示所选版本，不存在时逐级回退">
          <VersionTargetSelect stages={workflowStages} value={versionTarget} onChange={(target) => { if (developOpen) onBrowseVersion?.(); changeVersionTarget(target); }} label="切换目标版本" rawAvailable={Boolean(availableRaw)} />
        </div>}
        <div
          draggable={!artworkDock && !isDemo && zoom <= 1 && !developView?.compare && !developView?.cropCanvas && !developView?.maskCanvas}
          onDragStart={dragViewedPhoto}
          className={`photo-canvas${canCompare && compareMode === 'split' ? ' is-comparing' : ''}${displayedGeneratedSource && !showOriginal && !holdPreviousVersion && compareMode === 'single' ? ' is-showing-generated' : ''}`}
          style={{ width: fittedSize.width, height: fittedSize.height, visibility: fittedSize.height > 0 ? 'visible' : 'hidden', transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }}

        >
          {!developed && !baseSource && !displayedGeneratedSource && <div className="preview-unavailable"><Image size={36} /><strong>预览暂不可用</strong><span>图像服务将在后台生成屏幕预览</span></div>}
          {developed ? <img className="base-image developed-preview-image" src={developed.url} alt={developView?.compare ? '原图默认显影' : '修图预览'} draggable={false} />
            : baseSource ? <BufferedPreviewImage className="base-image" src={baseSource} previewSrc={basePreviewSource} exactSource={developOpen || holdPreviousVersion || versionTarget === 'raw'} nextSrc={holdPreviousVersion || developOpen ? undefined : nextImageSource} coalesceNavigation={coalesceNavigation} alt={(holdPreviousVersion && comparisonPhoto ? comparisonPhoto : rawBase).fileName} onReady={(image) => captureAspectRatio(baseSource, image)} onUnavailable={() => setReadyBaseSource(baseSource)} /> : null}
          {!isDemo && canDevelopPhoto(photo) && <PhotoArtworkEditor key={photo.id} assetId={photo.id} dock={artworkDock}
            width={fittedSize.width} height={fittedSize.height}
            visible={!developView?.compare && !developView?.cropCanvas && !developView?.maskCanvas && (!displayedGeneratedSource || showOriginal || holdPreviousVersion)} />}
          {developed && developView?.maskCanvas && <DevelopMaskOverlay key={developView.maskCanvasKey}
            canvas={developView.maskCanvas} width={developed.width} height={developed.height} frame={developed.frame} />}
          {developed && developView?.cropCanvas && <DevelopCropOverlay key={photo.id}
            canvas={developView.cropCanvas} width={developed.width} height={developed.height} />}
          {displayedGeneratedSource && !showOriginal && !holdPreviousVersion && (
            <div
              className="generated-layer"
              style={compareMode === 'split' ? { clipPath: `inset(0 ${100 - split}% 0 0)` } : undefined}
            >
              <BufferedPreviewImage className="generated-image" src={displayedGeneratedSource} coalesceNavigation={coalesceNavigation} alt="AI 生成版本" onReady={(image) => captureAspectRatio(displayedGeneratedSource, image)} />
            </div>
          )}
          {canCompare && compareMode === 'split' && !holdPreviousVersion && (
            <>
              <input
                className="compare-input"
                type="range"
                min="0"
                max="100"
                value={split}
                aria-label="调整原图和生成图分割线"
                onChange={(event) => setSplit(Number(event.target.value))}
              />
              <div className="compare-line" style={{ left: `${split}%` }}><span><Columns2 size={13} /></span></div>
              <span className="image-label original-label">生成版本</span>
              <span className="image-label result-label">原图</span>
            </>
          )}
        </div>
      {developView?.compare && developed && <span className="develop-view-status">原图 · {developView.raw ? 'RAW ' : ''}默认显影</span>}
      {selectedResult && !isDemo && !developView && <div className="viewer-review-overlay" role="group" aria-label="当前版本审阅" onPointerDown={(event) => event.stopPropagation()}>
        <button type="button" title="接受当前版本" aria-label="接受当前版本" aria-pressed={selectedResult.reviewState === 'accepted'} onClick={() => void onReview(selectedResult.id, 'accepted')}><Check size={15} /></button>
        <button type="button" title="标记为首选" aria-label="标记为首选" aria-pressed={selectedResult.reviewState === 'preferred'} onClick={() => void onReview(selectedResult.id, 'preferred')}><Star size={15} fill={selectedResult.reviewState === 'preferred' ? 'currentColor' : 'none'} /></button>
        <button type="button" title="拒绝当前版本" aria-label="拒绝当前版本" aria-pressed={selectedResult.reviewState === 'rejected'} onClick={() => void onReview(selectedResult.id, 'rejected')}><X size={15} /></button>
      </div>}
      {(trackedExportNotice || viewerNotice) && <span className="viewer-operation-notice" role="status">{trackedExportNotice || viewerNotice}</span>}
      </div>
      <ViewerToolbar>
        {(results.length > 0 || isDemo) && <div className="viewer-actions" data-tool-group="compare">
          <div className="segmented-control labeled">
            <button
              className={compareMode === 'single' ? 'is-active' : ''}
              onClick={() => setCompareMode('single')}
              type="button"
            >
              单图
            </button>
            <button
              className={compareMode === 'split' ? 'is-active' : ''}
              disabled={!canCompare}
              onClick={() => setCompareMode('split')}
              type="button"
            >
              <Columns2 size={13} /> 对比
            </button>
          </div>
        </div>}
        {canDevelop && <div className="viewer-actions" data-tool-group="photo-develop">
          {onOpenDevelopPresets && <button type="button" onClick={onOpenDevelopPresets}>预设</button>}
        </div>}
        <div className="viewer-actions" data-tool-group="zoom">
          <IconButton label="缩小" disabled={zoom <= minZoom} onClick={() => adjustZoom(0.8)}><ZoomOut size={15} /></IconButton>
          <ViewerZoomControl percent={zoomPercent} title={photo.originalSrc || selectedResult ? '缩放比例：100% 为实际像素' : '当前为解码预览，100% 按预览像素计算'} onZoom={(percent) => {
            setFitMode('custom');
            setZoom(Math.max(minZoom, Math.min(maxZoom, percent / 100 * pixelZoom)));
            setPan({ x: 0, y: 0 });
          }} onCommand={(value) => {
            if (value === 'fit') setViewMode('fit');
            else if (value === 'width') setViewMode('width');
            else if (value === 'fullscreen') {
              const operation = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
              void operation.catch(() => setViewerNotice('无法切换全屏，请使用系统窗口的全屏按钮'));
            } else if (value.startsWith('background:')) {
              const next = value.slice(11) as typeof background;
              setBackground(next);
              localStorage.setItem('photoallisai.viewer-background', next);
            }
          }} />
          <IconButton label="放大" disabled={zoom >= maxZoom} onClick={() => adjustZoom(1.25)}><ZoomIn size={15} /></IconButton>
          <IconButton label="适应窗口" active={fitMode === 'fit'} pressed={fitMode === 'fit'} onClick={() => setViewMode('fit')}><Maximize2 size={15} /></IconButton>
        </div>
        <div className="version-switcher" data-tool-group="versions">
          {!!resultSequence?.length && <span className="viewer-result-position" style={{ visibility: resultPosition ? 'visible' : 'hidden' }} aria-hidden={!resultPosition}>AI 结果 · {resultPosition ?? `1/${resultSequence.length}`}</span>}
          {developView ? developView.format && (developOpen || results.length === 0
            ? <span className="viewer-result-position">{developView.format}</span>
            : <button type="button" className={!selectedResult ? 'is-current' : ''} onClick={() => { changeVersionTarget('stage:original'); setSelectedResultId(null); }}>{developView.format}</button>) : <>
          {availableRaw && <button className={!selectedResult && versionTarget === 'raw' ? 'is-current' : ''} type="button" onClick={() => changeVersionTarget('raw')}>RAW</button>}
          {photo.workflow && <select aria-label="流程阶段" title="按规则关联" value={photo.id} onChange={(event) => {
            const member = photo.workflow!.members.find((item) => item.asset.id === event.target.value);
            if (member) { manualStagePhotoId.current = member.asset.id; onWorkflowStageChange?.({ ...mapCatalogAssets([member.asset])[0]!, workflow: photo.workflow! }); }
          }}>{photo.workflow.members.map((member, index) => <option key={member.asset.id} value={member.asset.id}>{member.stageName}{member.variant ? ` · ${member.variant}` : photo.workflow!.members.filter((item) => item.stageId === member.stageId).length > 1 ? ` · ${index + 1}` : ''} — {member.asset.fileName}{member.asset.offline ? '（离线）' : ''}</option>)}</select>}
          <button className={!selectedResult && versionTarget !== 'raw' && !isDemo ? 'is-current' : ''} type="button" title="按住 O 键可临时查看当前文件" onClick={() => { if (versionTarget === 'raw' || explicitResult) changeVersionTarget('stage:original'); setSelectedResultId(null); }}>{photo.workflow ? '当前文件' : '原图'}</button>
          </>}
          {isDemo ? <><button type="button">V1</button><button className="is-current" type="button">V2</button></> : [...results].reverse().map((result) => (
            <button className={`version-button${selectedResult?.id === result.id ? ' is-current' : ''}${result.reviewState === 'preferred' ? ' is-preferred' : result.reviewState === 'rejected' ? ' is-rejected' : ''}`} type="button" key={result.id} onClick={() => { if (developOpen) onBrowseVersion?.(); setSelectedResultId(result.id); }} title={result.reviewState === 'preferred' ? '首选' : result.reviewState === 'accepted' ? '已接受' : result.reviewState === 'rejected' ? '已拒绝' : '未审阅'}>V{versionNumbers.get(result.id)}</button>
          ))}
        </div>
        <div className="viewer-library-tools" data-tool-group="library" ref={onToolbarHostChange} />
      </ViewerToolbar>
    </section>
  );
}

function AiPanel({
  photo,
  revision,
  isDemo,
  notice,
  onAnalyze,
  onAnalysisEdited,
  analyzing,
  analysisTaskStatus,
  analysisErrorCode,
  onAddToWorkflow,
  onAddAsReferences,
  onOpenBatch,
  workflowQueueCount,
  workflowPosition,
  selectionCount,
  selectionIncludesVideo,
  hasCurrentWorkflowItem,
  referenceNotice
}: {
  photo: Photo;
  results: GenerationResult[];
  trashedResults: TrashedGenerationResult[];
  revision: AnalysisRevision | undefined;
  isDemo: boolean;
  notice: string;
  onAnalyze: () => void;
  onAnalysisEdited: (revision: AnalysisRevision) => void;
  analyzing: boolean;
  analysisTaskStatus: PersistedTask['status'] | undefined;
  analysisErrorCode: string | null;
  generationProfiles: ProviderProfile[];
  templates: PromptTemplate[];
  onOpenTemplates: () => void;
  onGenerate: (input: { providerProfileId: string; template: PromptTemplate | null; count: number; instruction: string; disabledActionIds: Set<string> }) => Promise<string>;
  onTrashResult: (resultId: string) => Promise<void>;
  onRestoreResult: (resultId: string) => Promise<void>;
  onAddToWorkflow: () => void;
  onAddAsReferences: () => void;
  onOpenBatch: () => void;
  workflowQueueCount: number;
  workflowPosition: number | null;
  selectionCount: number;
  selectionIncludesVideo: boolean;
  hasCurrentWorkflowItem: boolean;
  referenceNotice: string;
  workflowRules: WorkflowRule[];
  onWorkflowRulesChange: React.Dispatch<React.SetStateAction<WorkflowRule[]>>;
  workflowTemplateId: string;
  onWorkflowTemplateChange: (id: string) => void;
  onOpenAgent?: () => void;
}): React.JSX.Element {
  const result = revision?.result;
  const videoAsset = mediaTypeForFormat(photo.format) === 'video';
  const selectionUnit = selectionIncludesVideo ? '个素材' : '张';
  const developerMode = useDeveloperMode();
  const [analysisDetailsOpen, setAnalysisDetailsOpen] = useState(() => {
    try { return localStorage.getItem(ANALYSIS_DETAILS_OPEN_KEY) === 'true'; } catch { return false; }
  });
  const [analysisDraft, setAnalysisDraft] = useState<{ revisionId: string; textEditedAt: number | undefined;
    summary: string; report: string; momentDescriptions: string[] }>();
  const [savingAnalysis, setSavingAnalysis] = useState(false);
  const [analysisEditError, setAnalysisEditError] = useState('');
  const draft = revision?.id === analysisDraft?.revisionId && revision?.assetId === photo.id ? analysisDraft : undefined;
  const saveAnalysis = async () => {
    if (!draft || savingAnalysis) return;
    setSavingAnalysis(true);
    setAnalysisEditError('');
    try {
      const updated = await window.desktopApi.editAnalysisText({ assetId: photo.id, ...draft });
      onAnalysisEdited(updated);
      setAnalysisDraft(undefined);
    } catch (error) {
      setAnalysisEditError(error instanceof Error ? error.message : '无法保存分析');
    } finally { setSavingAnalysis(false); }
  };
  const analysisQueued = analysisTaskStatus === 'queued' || analysisTaskStatus === 'paused';
  const analysisRunning = analysisTaskStatus !== undefined && ['preparing', 'uploading', 'processing', 'downloading', 'saving'].includes(analysisTaskStatus);
  const analysisSyncing = analysisTaskStatus === 'completed' && !result;
  const analysisPending = analysisQueued || analysisRunning || analysisSyncing;
  const score = isDemo ? 86 : result ? Math.round(result.quality.overallScore) : '--';
  const scoreLevel = typeof score !== 'number' ? undefined : score >= 85 ? 'excellent' : score >= 70 ? 'good' : score >= 50 ? 'fair' : 'poor';
  const scoreHint = scoreLevel === 'excellent' ? '优秀 · 85–100 分' : scoreLevel === 'good' ? '良好 · 70–84 分' : scoreLevel === 'fair' ? '一般 · 50–69 分' : scoreLevel === 'poor' ? '需改善 · 0–49 分' : '尚无评分';
  const summary = isDemo ? '自然光人像' : result?.summary ?? (analysisRunning ? '正在视觉分析' : analysisQueued ? '已加入分析队列' : analysisSyncing ? '正在载入分析结果' : analysisTaskStatus === 'failed' ? '视觉分析失败' : '等待视觉分析');

  return (
    <div className="ai-panel-content">
        <header className="ai-selection-scope"><strong>{selectionCount > 1 ? `${selectionCount} ${selectionIncludesVideo ? '个素材' : '张图片'}` : photo.fileName}</strong></header>
        <section className="ai-purpose-card" aria-label="视觉分析">
        {selectionCount > 1 && <p className="ai-current-preview">当前查看：{photo.fileName}</p>}
        <div className="analysis-head">
          <div className="analysis-meta">
          <div className="analysis-score" data-level={scoreLevel}><span>AI 评分</span><strong title={scoreHint} aria-label={`AI 评分：${score}，${scoreHint}`}>{score}</strong></div>
          <IconButton label={analyzing ? '正在提交' : selectionCount > 1 ? `分析选中的 ${selectionCount} ${selectionUnit}` : analysisRunning ? '正在分析' : analysisQueued ? '等待分析' : analysisSyncing ? '正在同步' : isDemo || result ? (videoAsset ? '重新分析视频' : '重新分析本图') : (videoAsset ? '分析视频' : '分析本图')} onClick={onAnalyze} disabled={isDemo || analyzing || (selectionCount === 1 && analysisPending)}><RefreshCw size={14} className={analyzing || analysisRunning || analysisSyncing ? 'is-spinning' : undefined} /></IconButton>
          </div>
          <div className="analysis-head-content">{draft
            ? <textarea className="analysis-text-field" aria-label="分析摘要" rows={2} maxLength={1000} value={draft.summary} onChange={(event) => setAnalysisDraft({ ...draft, summary: event.target.value })} />
            : <strong>{summary}</strong>}</div>
          {!isDemo && revision?.assetId === photo.id && result && (draft
            ? <div className="analysis-text-actions">
              <button type="button" className="secondary-action compact" disabled={savingAnalysis || !draft.summary.trim() || !draft.report.trim()
                || draft.momentDescriptions.some((description) => !description.trim())} onClick={() => void saveAnalysis()}>{savingAnalysis ? '保存中' : '保存分析'}</button>
              <button type="button" className="quiet-button compact" disabled={savingAnalysis} onClick={() => setAnalysisDraft(undefined)}>取消</button>
            </div>
            : <button type="button" className="quiet-button compact" onClick={() => {
              setAnalysisEditError('');
              setAnalysisDetailsOpen(true);
              setAnalysisDraft({ revisionId: revision.id, textEditedAt: revision.textEditedAt, summary: result.summary, report: result.report,
                momentDescriptions: result.video?.moments.map(({ description }) => description) ?? [] });
            }}>编辑分析</button>)}
          {draft && analysisEditError && <p className="analysis-notice" role="alert">{analysisEditError}</p>}
          {!isDemo && notice && <p className="analysis-notice" aria-live="polite">{notice}</p>}
          {!isDemo && analysisTaskStatus === 'failed' && <AnalysisFailure code={analysisErrorCode} />}
        </div>
        {(isDemo || result) && <details className="analysis-details" open={Boolean(draft) || analysisDetailsOpen} onToggle={(event) => {
          if (draft) return;
          const open = event.currentTarget.open;
          setAnalysisDetailsOpen(open);
          try { localStorage.setItem(ANALYSIS_DETAILS_OPEN_KEY, String(open)); } catch { /* storage may be unavailable */ }
        }}>
          <summary onClick={(event) => { if (draft) event.preventDefault(); }}><ChevronRight size={14} /><span>详细分析</span></summary>
          <div className="analysis-details-content">
          {result?.video && <>
            {result.catalog.keywords.length > 0 && <p className="analysis-copy">{result.catalog.keywords.join(' · ')}</p>}
            {result.video.moments.map((moment, index) => <div className="analysis-video-moment" key={index}>
              <span>{formatVideoHighlightTime(moment.start)}–{formatVideoHighlightTime(moment.end)} · {({ atmosphere: '氛围', gesture: '表情与反应', event: '瞬间', action: '动作' } as const)[moment.kind]}{moment.confidence === 'low' ? ' · 待复核' : ''}</span>
              {draft ? <textarea className="analysis-text-field" aria-label={`片段 ${index + 1} 描述`} rows={2} maxLength={350} value={draft.momentDescriptions[index] ?? ''}
                onChange={(event) => setAnalysisDraft({ ...draft, momentDescriptions: draft.momentDescriptions.map((value, position) => position === index ? event.target.value : value) })} /> : <p>{moment.description}</p>}
            </div>)}
            {result.video.advice && <VideoAdviceList advice={result.video.advice} />}
          </>}
          {draft ? <textarea className="analysis-text-field" aria-label="分析报告" rows={5} maxLength={20_000} value={draft.report}
            onChange={(event) => setAnalysisDraft({ ...draft, report: event.target.value })} />
            : <p className="analysis-copy">{isDemo ? '柔和侧光塑造了自然肤色。建议保留浅景深和发丝细节，同时清理右后方路人并轻微提亮面部。' : result?.report}</p>}
          {isDemo ? <><div className="issue-row"><i className="severity high" /><span>背景路人分散注意力</span><em>严重</em></div><div className="issue-row"><i className="severity medium" /><span>面部中间调略暗</span><em>中等</em></div></> : result?.quality.issues.map((issue) => <div className="issue-row" key={`${issue.type}-${issue.description}`}><i className={`severity ${issue.severity >= 0.7 ? 'high' : 'medium'}`} /><span>{issue.description}</span><em title="识别置信度">{Math.round(issue.confidence * 100)}%</em></div>)}
          </div>
        </details>}
        {developerMode && !isDemo && <>
          <TemplateDebug title="原子事实" data={photoFactsDebug(revision)} />
          {result && <TemplateDebug title="保留原则与分析建议" data={{
            preservationRules: [...new Set(result.generativeActions.flatMap((action) => action.preserve))],
            adjustments: result.adjustments,
            generativeActions: result.generativeActions,
            generationRecommendation: result.generationRecommendation
          }} />}
        </>}
        </section>
        {!videoAsset && <section className="ai-purpose-card ai-batch-destination" aria-label="批量修图">
          <header className="ai-purpose-heading"><Image size={15} /><strong>批量修图</strong><span>{workflowQueueCount} 张图片</span><IconButton label="打开批量修图" onClick={onOpenBatch}><ChevronRight size={14} /></IconButton></header>
          <span className="ai-batch-selection-count">已选择 {selectionCount} 张</span>
          <div className="ai-batch-actions"><button className="secondary-action compact" type="button" onClick={workflowPosition !== null && selectionCount <= 1 ? onOpenBatch : onAddToWorkflow}>{workflowPosition !== null && selectionCount <= 1 ? <Check size={14} /> : <Plus size={14} />}添加到 AI 修图</button><button className="secondary-action compact" type="button" disabled={!hasCurrentWorkflowItem} onClick={onAddAsReferences}><Plus size={14} />添加为参考图</button></div>
          {referenceNotice && <p className="ai-reference-warning" role="status">{referenceNotice}</p>}
        </section>}
    </div>
  );
}

function GlobalAiPanel({
  photo,
  selectedIds,
  selectionIncludesVideo,
  isDemo,
  workspaceTab,
  onOpenTemplates,
  onAddAssetsToWorkflow,
  onAddAssetsAsReferences,
  currentWorkflowItemId,
  referenceNotice,
  onOpenBatch,
  workflowAssetIds,
  tasks,
  workflowRules,
  onWorkflowRulesChange,
  workflowTemplateId,
  onWorkflowTemplateChange
}: {
  photo: Photo | undefined;
  selectedIds: ReadonlySet<string>;
  selectionIncludesVideo: boolean;
  isDemo: boolean;
  workspaceTab: WorkspaceTab;
  onOpenTemplates: () => void;
  onAddAssetsToWorkflow: (ids: string[]) => void;
  onAddAssetsAsReferences: (ids: string[]) => void;
  currentWorkflowItemId: string | null;
  referenceNotice: string;
  onOpenBatch: () => void;
  workflowAssetIds: string[];
  tasks: PersistedTask[];
  workflowRules: WorkflowRule[];
  onWorkflowRulesChange: React.Dispatch<React.SetStateAction<WorkflowRule[]>>;
  workflowTemplateId: string;
  onWorkflowTemplateChange: (id: string) => void;
  onOpenAgent?: () => void;
}): React.JSX.Element {
  const [revision, setRevision] = useState<AnalysisRevision>();
  const [results, setResults] = useState<GenerationResult[]>([]);
  const [trashedResults, setTrashedResults] = useState<TrashedGenerationResult[]>([]);
  const [profiles, setProfiles] = useState<ProviderProfile[]>([]);
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [storageMode, setStorageMode] = useState<AppSettings['generationStorageMode']>('managed');
  const [notice, setNotice] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => { setNotice(''); }, [photo?.id]);

  useEffect(() => {
    if (isDemo) return;
    let active = true;
    void Promise.all([
      window.desktopApi.listProviderProfiles(),
      window.desktopApi.listPromptTemplates(),
      window.desktopApi.getAppSettings()
    ]).then(([nextProfiles, nextTemplates, settings]) => {
      if (!active) return;
      setProfiles(nextProfiles);
      setTemplates(nextTemplates);
      setStorageMode(settings.generationStorageMode);
    });
    return () => { active = false; };
  }, [isDemo, workspaceTab]);

  useEffect(() => {
    if (isDemo || !photo || photo.temporary) {
      setRevision(undefined);
      setResults([]);
      setTrashedResults([]);
      return;
    }
    let active = true;
    const refresh = () => {
      void Promise.all([
        window.desktopApi.listAnalysisRevisions(photo.id),
        window.desktopApi.listGenerationFamily(photo.id),
        window.desktopApi.listTrashedGenerationResults(photo.id)
      ]).then(([revisions, nextResults, nextTrashed]) => {
        if (!active) return;
        setRevision(revisions[0]);
        setResults(nextResults);
        setTrashedResults(nextTrashed);
      });
    };
    refresh();
    const interval = window.setInterval(refresh, 1_500);
    return () => { active = false; window.clearInterval(interval); };
  }, [isDemo, photo, refreshVersion]);

  if (!photo) {
    return <div className="ai-panel-content"><section className="ai-purpose-card"><p className="ai-empty-selection">未选择图片</p></section><section className="ai-purpose-card ai-batch-destination"><header className="ai-purpose-heading"><Image size={15} /><strong>批量修图</strong><span>{workflowAssetIds.length} 张图片</span><IconButton label="打开批量修图" onClick={onOpenBatch}><ChevronRight size={14} /></IconButton></header></section></div>;
  }

  if (photo.temporary) return <div className="ai-panel-content"><section className="ai-purpose-card"><button className="secondary-action" type="button" disabled={analyzing} onClick={() => {
    setAnalyzing(true);
    void window.desktopApi.linkImageDirectory(photo.id).then(() => setNotice('已关联所在文件夹，可在图库中选择图片进行分析与批量修图。')).catch((error: unknown) => setNotice(error instanceof Error ? error.message : '关联失败')).finally(() => setAnalyzing(false));
  }}><FolderInput size={14} />关联所在文件夹</button>{notice && <p role="status">{notice}</p>}</section></div>;

  const targetIds = selectedIds.size > 0 && (workspaceTab !== 'workflow' || selectedIds.has(photo.id)) ? [...selectedIds] : [photo.id];

  const getOriginalIds = () => originalAiAssetIds(targetIds, readVersionTarget() === 'raw' && workspaceTab === 'library').catch(() => []);

  const analyze = async () => {
    if (analyzing) return;
    const profile = profiles.find((item) => item.purpose === 'vision' && item.enabled);
    if (!profile) { setNotice('请先在设置中添加并启用视觉分析模型。'); return; }
    setAnalyzing(true);
    setNotice('');
    try {
      const batchId = crypto.randomUUID();
      const ids = await getOriginalIds();
      if (!ids.length) { setNotice('无法读取所选素材的原始输入。'); return; }
      const settled = await Promise.allSettled(ids.map((assetId) => window.desktopApi.enqueueTask({ kind: 'analysis', assetId, payload: { providerProfileId: profile.id, mode: 'full', batchId, locale: getLocale() } })));
      const succeeded = settled.filter((item) => item.status === 'fulfilled').length;
      setNotice(succeeded === ids.length ? `已将 ${succeeded} 个素材加入分析队列。` : succeeded ? `已加入 ${succeeded} 个素材；${ids.length - succeeded} 个加入失败，请重试。` : '加入分析队列失败，请检查模型配置或连接后重试。');
    } finally {
      setAnalyzing(false);
    }
  };
  const generate = async ({ providerProfileId, template, count, instruction, disabledActionIds }: { providerProfileId: string; template: PromptTemplate | null; count: number; instruction: string; disabledActionIds: Set<string> }) => {
    const batchId = crypto.randomUUID();
    let queued = 0;
    let skipped = 0;
    let filteredSuggestions = 0;
    const ids = await getOriginalIds();
    if (!ids.length) return '无法读取所选素材的原始输入。';
    for (const assetId of ids) {
      const revisions = assetId === photo.id && revision ? [revision] : await window.desktopApi.listAnalysisRevisions(assetId);
      const current = revisions[0];
      if (!current) { skipped += 1; continue; }
      const policy = applyRetouchPlanPolicy(current.result, template?.plan, assetId === photo.id ? disabledActionIds : undefined);
      filteredSuggestions += policy.skippedActionIds.length;
      const analysis = policy.analysis;
      const decision = planTemplateForPhoto(template, current.result.facts);
      const prepared = prepareTemplateRuleBody(template?.body ?? DEFAULT_GENERATION_TEMPLATE_BODY, template?.plan?.variants, decision);
      if (decision.status !== 'ready' || (template?.plan?.rules?.length && prepared.error)) { skipped += 1; continue; }
      const plan = template?.plan && decision.variant ? { ...template.plan, useTemplateBody: true } : template?.plan;
      const prompt = composeGenerationPrompt({ templateBody: prepared.body, plan, analysis, userInstruction: [...decision.instructions, instruction].filter(Boolean).join('\n') });
      for (let resultIndex = 1; resultIndex <= count; resultIndex += 1) {
        await window.desktopApi.enqueueTask({ kind: 'generation', assetId, payload: { providerProfileId, batchId, prompt, templateId: template?.id ?? null, templateVersion: template?.version ?? null, resultIndex, storageMode, ...(decision.final_params.aspect_ratio ? { aspectRatio: decision.final_params.aspect_ratio } : {}), analysisRevisionId: current.id, disabledActionIds: current.result.generativeActions.filter((action) => action.enabled && !analysis.generativeActions.find((item) => item.id === action.id)?.enabled).map((action) => action.id), userInstruction: instruction } });
        queued += 1;
      }
    }
    window.dispatchEvent(new Event(OPEN_TASK_DRAWER_EVENT));
    return `${skipped > 0 ? `已加入 ${queued} 个生成任务；${skipped} 张因缺少分析或方案需复核而跳过，可在批量工作区查看。` : `已加入 ${queued} 个生成任务。`}${filteredSuggestions ? `方案筛掉了 ${filteredSuggestions} 条不符合条件的分析建议。` : ''}`;
  };
  const trash = async (resultId: string) => { await window.desktopApi.trashGenerationResult({ resultId }); setRefreshVersion((value) => value + 1); window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: '生成版本已移到应用回收站，原图未受影响。' })); };
  const restore = async (resultId: string) => { await window.desktopApi.restoreGenerationResult({ resultId }); setRefreshVersion((value) => value + 1); window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: '生成版本已恢复。' })); };

  const workflowIndex = workflowAssetIds.indexOf(photo.id);
  const latestAnalysisTask = tasks
    .filter((task) => task.kind === 'analysis' && task.assetId === photo.id && task.status !== 'canceled')
    .sort((left, right) => right.createdAt - left.createdAt)[0];
  return <AiPanel photo={photo} onAnalysisEdited={(updated) => setRevision((current) => current?.assetId === updated.assetId ? updated : current)} results={results} trashedResults={trashedResults} revision={revision} isDemo={isDemo} notice={notice} onAnalyze={() => void analyze()} analyzing={analyzing} analysisTaskStatus={latestAnalysisTask?.status} analysisErrorCode={latestAnalysisTask?.errorCode ?? null} generationProfiles={profiles.filter((item) => item.purpose === 'generation' && item.enabled)} templates={templates} onOpenTemplates={onOpenTemplates} onGenerate={generate} onTrashResult={trash} onRestoreResult={restore} onOpenBatch={onOpenBatch} onAddToWorkflow={() => onAddAssetsToWorkflow(targetIds)} onAddAsReferences={() => onAddAssetsAsReferences(targetIds)} workflowQueueCount={workflowAssetIds.length} workflowPosition={workflowIndex >= 0 ? workflowIndex + 1 : null} selectionCount={targetIds.length} selectionIncludesVideo={selectionIncludesVideo} hasCurrentWorkflowItem={currentWorkflowItemId !== null} referenceNotice={referenceNotice} workflowRules={workflowRules} onWorkflowRulesChange={onWorkflowRulesChange} workflowTemplateId={workflowTemplateId} onWorkflowTemplateChange={onWorkflowTemplateChange} />;
}

function splitTagNames(text: string): string[] {
  return [...new Set(text.split(/[,，、]/u).map((name) => name.trim()).filter(Boolean))];
}

type InspectorTagUpdate = { addTags?: string[]; removeTagIds?: string[] };
type UpdateInspectorTags = (update: InspectorTagUpdate) => Promise<void>;

function InspectorUserTags({ photo, onUpdateTags }: { photo: Photo; onUpdateTags?: UpdateInspectorTags | undefined }): React.JSX.Element {
  const pickerId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [storedTags, setStoredTags] = useState<Photo['tags']>();
  const [choices, setChoices] = useState<Pick<CatalogTag, 'id' | 'name'>[]>([]);
  const [choiceRevision, setChoiceRevision] = useState(0);
  const [loadingChoices, setLoadingChoices] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editable = Boolean(onUpdateTags);
  useEffect(() => {
    if (!editable) return;
    let current = true;
    let revision = 0;
    const readTags = () => {
      const request = ++revision;
      void window.desktopApi.listCatalogAssetPage({ assetIds: [photo.id], workflow: false, mergeRawPairs: false, limit: 1 })
        .then(({ items }) => { if (current && request === revision && items[0]) setStoredTags(items[0].tags); })
        .catch(() => undefined);
    };
    const unsubscribe = window.desktopApi.onCatalogChanged((items) => {
      const item = items?.find(({ id }) => id === photo.id);
      if (item) { revision++; setStoredTags(item.tags); }
      else if (!items) readTags();
    });
    readTags();
    return () => { current = false; unsubscribe(); };
  }, [photo.id, editable]);
  useEffect(() => {
    if (!open || !editable) return;
    let active = true;
    setLoadingChoices(true);
    void window.desktopApi.listCatalogTagChoices().then((items) => {
      if (active) setChoices(items);
    }).catch(() => { if (active) setError('无法读取已有标签，请重试。'); })
      .finally(() => { if (active) setLoadingChoices(false); });
    return () => { active = false; };
  }, [choiceRevision, editable, open]);
  const tags = storedTags ?? photo.tags ?? [];
  const nameKey = (name: string) => name.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
  const attached = new Set(tags.map(({ name }) => nameKey(name)));
  const names = splitTagNames(draft).filter((name) => !attached.has(nameKey(name)));
  const query = nameKey(draft);
  const matchingChoices = open ? choices.filter((tag) => !attached.has(nameKey(tag.name)) && nameKey(tag.name).includes(query)) : [];
  const closePicker = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setDraft('');
    setError('');
    if (restoreFocus) toggleRef.current?.focus();
  }, []);
  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.button === 0 && event.target instanceof Node && !sectionRef.current?.contains(event.target)) closePicker(false);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [closePicker, open]);
  const changeTags = async (update: InspectorTagUpdate) => {
    if (busy || !onUpdateTags) return;
    setBusy(true);
    setError('');
    try {
      await onUpdateTags(update);
      if (update.addTags) {
        if (update.addTags.some((name) => !choices.some((tag) => nameKey(tag.name) === nameKey(name)))) {
          setChoiceRevision((current) => current + 1);
        }
        setDraft((current) => current === draft ? '' : current);
        inputRef.current?.focus();
      }
    } catch (cause) {
      setError(String(cause).includes('正在导入') ? '照片正在导入，完成后可编辑标签。' : '更新标签失败，请重试。');
    } finally { setBusy(false); }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!names.length) return;
    if (names.length > 50 || names.some((name) => name.length > 100)) {
      setError('一次最多添加 50 个标签，每个标签最多 100 个字符。');
      return;
    }
    void changeTags({ addTags: names });
  };
  return <section ref={sectionRef} className="inspector-section inspector-user-tags" aria-label="用户标签" onKeyDown={(event) => {
    if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      closePicker(true);
    }
  }}>
    <div className="inspector-heading"><span>用户标签</span>{editable && <button ref={toggleRef} className={`icon-button inspector-tag-toggle${open ? ' is-active' : ''}`} type="button"
      aria-label="添加标签" title={open ? '收起标签选择' : '添加标签'} aria-expanded={open} aria-controls={open ? pickerId : undefined}
      onClick={() => { if (open) closePicker(true); else setOpen(true); }}><Plus size={15} aria-hidden="true" /></button>}</div>
    {tags.length > 0 && <div className="metadata-tags">{tags.map((tag) => <span className="inspector-tag-chip" key={tag.id}>
      <strong title={tag.name}>{tag.name}</strong>
      {editable && <button type="button" aria-label={`移除标签 ${tag.name}`} title={`从此照片移除 ${tag.name}`} disabled={busy} onClick={() => void changeTags({ removeTagIds: [tag.id] })}><X size={11} aria-hidden="true" /></button>}
    </span>)}</div>}
    {open && <form id={pickerId} className="inspector-tag-form" onSubmit={submit}>
      <div className="inspector-tag-input">
        <Search size={13} aria-hidden="true" />
        <input ref={inputRef} autoFocus autoComplete="off" aria-label="搜索或新建标签" placeholder="搜索或新建标签" value={draft}
          onChange={(event) => { setDraft(event.target.value); setError(''); }} />
        <button type="submit" className="icon-button" aria-label="添加输入的标签" title="添加输入的标签（Enter）" disabled={busy || !names.length}><Check size={15} aria-hidden="true" /></button>
      </div>
      {matchingChoices.length > 0 ? <div className="inspector-tag-choices" role="group" aria-label="已有标签">
        {matchingChoices.map((tag) => <button type="button" key={tag.id} title={tag.name} disabled={busy}
          onClick={() => void changeTags({ addTags: [tag.name] })}><Plus size={11} aria-hidden="true" /><span>{tag.name}</span></button>)}
      </div> : query && !loadingChoices && <small className="inspector-tag-hint">{names.length ? '按 Enter 添加' : '已添加到此照片'}</small>}
    </form>}
    {error && <span role="alert" className="inline-error">{error}</span>}
  </section>;
}

function InspectorInfo({ photo, revision, displayedFile, onUpdateTags, socialLinkAssetIds }: { socialLinkAssetIds: string[]; photo: Photo; revision: AnalysisRevision | undefined; displayedFile?: ViewerDisplayedFile | undefined; onUpdateTags?: UpdateInspectorTags | undefined }): React.JSX.Element {
  const [fileDetails, setFileDetails] = useState(() => new Map<string, FileDetails>());
  const [failedSource, setFailedSource] = useState<string>();
  const [shootingDetailsOpen, setShootingDetailsOpen] = useState(() => {
    try { return localStorage.getItem(SHOOTING_DETAILS_OPEN_KEY) === 'true'; } catch { return false; }
  });
  const comparedPhoto = displayedFile?.kind === 'asset' ? displayedFile.photo : photo;
  const comparedResult = displayedFile?.kind === 'result' ? displayedFile.result : null;
  const resultId = comparedResult?.id;
  const assetId = comparedPhoto.id;
  const sourceKey = resultId ? JSON.stringify(['result', resultId, comparedResult?.fileName, comparedResult?.resultUrl])
    : JSON.stringify(['asset', assetId, comparedPhoto.folderId, comparedPhoto.fileName, comparedPhoto.relativePath, comparedPhoto.src, comparedPhoto.offline]);
  const data = fileDetails.get(sourceKey);
  useEffect(() => {
    if (data) return;
    let active = true;
    setFailedSource(undefined);
    const timer = window.setTimeout(() => {
      const request = resultId ? window.desktopApi.getGenerationResultDetails(resultId) : window.desktopApi.getFileDetails(assetId);
      void request.then((details) => {
        if (!active) return;
        setFileDetails((current) => {
          const next = new Map(current).set(sourceKey, details);
          if (next.size > 64) next.delete(next.keys().next().value!);
          return next;
        });
      }, () => { if (active) setFailedSource(sourceKey); });
    }, 80);
    return () => { active = false; window.clearTimeout(timer); };
  }, [assetId, data, resultId, sourceKey]);

  const detailsPending = !data && failedSource !== sourceKey;
  const missingValue = data ? '—' : '';
  const width = data?.width ?? (comparedResult ? undefined : comparedPhoto.width);
  const height = data?.height ?? (comparedResult ? undefined : comparedPhoto.height);
  const size = width && height ? `${width} × ${height}`
    : (!comparedResult && comparedPhoto.sizeBytes === undefined ? comparedPhoto.dimensions : '') || missingValue;
  const sizeBytes = data?.sizeBytes ?? (comparedResult ? undefined : comparedPhoto.sizeBytes);
  const modifiedAt = data?.modifiedAt ?? (comparedResult ? undefined : comparedPhoto.modifiedAt);
  const fields = [
    ['文件名', comparedResult?.fileName ?? comparedPhoto.fileName],
    ['格式', comparedResult ? comparedResult.fileName.split('.').at(-1)?.toUpperCase() ?? missingValue : comparedPhoto.format || missingValue],
    ...(comparedResult || comparedPhoto.src ? [[comparedResult || comparedPhoto.originalSrc ? '尺寸' : '预览尺寸', size]] : []),
    ['文件大小', sizeBytes === undefined ? missingValue : formatStorageBytes(sizeBytes)],
    ['修改时间', modifiedAt ? new Date(modifiedAt).toLocaleString() : missingValue],
    ['位置', data?.path ?? (comparedResult ? undefined : comparedPhoto.relativePath) ?? missingValue],
    ...(comparedResult || !comparedPhoto.src ? [] : [['评分', `${comparedPhoto.rating} / 5`]])
  ];
  const shooting = [
    ['相机', data?.camera], ['镜头', data?.lens],
    ['拍摄时间', data?.takenAt ? new Date(data.takenAt).toLocaleString() : undefined],
    ['快门', data?.exposure], ['光圈', data?.aperture ? `f/${data.aperture}` : undefined],
    ['ISO', data?.iso?.toString()], ['焦距', data?.focalLength ? `${data.focalLength} mm` : undefined]
  ];
  return <div className="inspector-info">
    <section className="inspector-section" aria-busy={detailsPending}>
      <div className="inspector-heading"><span>文件信息</span></div>
      <div className="metadata-list">{fields.map(([label, value]) => <div key={label}><span>{label}</span><strong title={value}>{value}</strong></div>)}</div>
      {failedSource === sourceKey && !E2E_DEMO_MODE && <p className="inline-error">{comparedResult ? '生成文件信息暂不可用' : '文件信息暂不可用'}</p>}
    </section>
    {!comparedResult && comparedPhoto.src && mediaTypeForFormat(comparedPhoto.format) === 'image' &&
      <details className="inspector-section metadata-shooting" aria-busy={detailsPending} open={shootingDetailsOpen} onToggle={(event) => {
        const open = event.currentTarget.open;
        setShootingDetailsOpen(open);
        try { localStorage.setItem(SHOOTING_DETAILS_OPEN_KEY, String(open)); } catch { /* storage may be unavailable */ }
      }}>
        <summary>拍摄信息</summary>
        <div className="metadata-list">{shooting.map(([label, value]) => <div key={label}><span>{label}</span><strong title={value}>{value ?? missingValue}</strong></div>)}</div>
      </details>}
    {photo.src && <InspectorUserTags key={photo.id} photo={photo} onUpdateTags={onUpdateTags} />}
    {socialLinkAssetIds.length > 0 && <InspectorSocialLinks key={JSON.stringify(socialLinkAssetIds)} assetIds={socialLinkAssetIds} />}
    {revision && <section className="inspector-section"><div className="inspector-heading"><span>AI 编目</span><span className="section-count">已分析</span></div><p className="analysis-copy">{revision.result.catalog.shortDescription}</p></section>}
  </div>;
}

function GlobalDetailsPanel({ photo, displayedFile, onUpdateTags, socialLinkAssetIds }: { socialLinkAssetIds: string[]; photo: Photo; displayedFile?: ViewerDisplayedFile | undefined; onUpdateTags?: UpdateInspectorTags | undefined }): React.JSX.Element {
  const [state, setState] = useState<{ id: string; revision?: AnalysisRevision | undefined; results: GenerationResult[]; trashed: TrashedGenerationResult[]; error?: string }>({ id: photo.id, results: [], trashed: [] });
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    if (photo.temporary) return;
    const load = () => {
      void Promise.all([window.desktopApi.listAnalysisRevisions(photo.id), requestViewerFamily(photo.id), window.desktopApi.listTrashedGenerationResults(photo.id)])
        .then(([revisions, results, trashed]) => { if (active) setState({ id: photo.id, revision: revisions[0], results, trashed }); })
        .catch((error: unknown) => { if (active) setState({ id: photo.id, results: [], trashed: [], error: error instanceof Error ? error.message : '无法读取版本' }); });
    };
    load();
    const timer = window.setInterval(load, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [photo.id, photo.temporary, refresh]);
  const current = state.id === photo.id && !photo.temporary ? state : undefined;
  return <div className="inspector-details">
    <InspectorInfo photo={photo} socialLinkAssetIds={socialLinkAssetIds} revision={current?.revision} displayedFile={displayedFile} onUpdateTags={onUpdateTags} />
    {current?.error && <p className="inline-error">版本信息暂不可用</p>}
    {current && (current.results.length > 0 || current.trashed.length > 0) &&
      <InspectorVersions key={photo.id} results={current.results} trashedResults={current.trashed}
        onTrashResult={async (id) => { await window.desktopApi.trashGenerationResult({ resultId: id }); setRefresh((value) => value + 1); }}
        onRestoreResult={async (id) => { await window.desktopApi.restoreGenerationResult({ resultId: id }); setRefresh((value) => value + 1); }} />}
  </div>;
}

function InspectorVersions({ results, trashedResults, onTrashResult, onRestoreResult }: { results: GenerationResult[]; trashedResults: TrashedGenerationResult[]; onTrashResult: (resultId: string) => Promise<void>; onRestoreResult: (resultId: string) => Promise<void> }): React.JSX.Element {
  const versionNumbers = generationVersionNumbers(results);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const run = async (resultId: string, operation: (id: string) => Promise<void>) => {
    setBusyId(resultId);
    try {
      await operation(resultId);
      setPendingId(null);
    } catch {
      // The workspace operation reports a specific failure through its status toast.
    } finally {
      setBusyId(null);
    }
  };
  return <div className="inspector-versions">
    <section className="inspector-section">
      <div className="inspector-heading"><span>生成版本</span><span className="section-count">{results.length} 个</span></div>
      {results.length === 0 ? <div className="inline-empty">尚无可用版本</div> : <div className="version-list">{[...results].sort((a, b) => b.version - a.version).map((result) => <div className={`version-list-row${pendingId === result.id ? ' is-pending' : ''}`} key={result.id}>
        <span><strong>V{versionNumbers.get(result.id)}</strong><small>{result.reviewState === 'preferred' ? '首选' : result.reviewState === 'accepted' ? '已接受' : result.reviewState === 'rejected' ? '已拒绝' : '未审阅'}</small></span>
        {pendingId === result.id ? <span className="version-confirm"><button type="button" disabled={busyId !== null} onClick={() => setPendingId(null)}>取消</button><button className="is-danger" type="button" disabled={busyId !== null} onClick={() => void run(result.id, onTrashResult)}>{busyId === result.id ? '回收中' : '确认'}</button></span> : <span className="version-row-actions"><em>{new Date(result.createdAt).toLocaleDateString()}</em><button type="button" aria-label={`回收版本 V${versionNumbers.get(result.id)}`} disabled={busyId !== null} onClick={() => setPendingId(result.id)}><Trash2 size={12} /></button></span>}
      </div>)}</div>}
    </section>
    {trashedResults.length > 0 && <section className="inspector-section recycle-section">
      <div className="inspector-heading"><span>版本回收站</span><span className="section-count">{trashedResults.length} 个</span></div>
      <div className="version-list">{trashedResults.map((result) => <div className="version-list-row is-trashed" key={result.id}>
        <span><strong>V{result.version}</strong><small>{new Date(result.trashedAt).toLocaleString()}</small></span>
        <button type="button" aria-label={`恢复版本 V${result.version}`} title="恢复版本" disabled={busyId !== null} onClick={() => void run(result.id, onRestoreResult)}><RotateCcw className={busyId === result.id ? 'is-spinning' : ''} size={12} /></button>
      </div>)}</div>
    </section>}
  </div>;
}

function TaskAnalysisResult({ task }: { task: PersistedTask }): React.JSX.Element | null {
  const [legacyResult, setLegacyResult] = useState<AnalysisResult | null>(null);
  const parsed = analysisResultSchema.safeParse(task.result?.analysis);
  useEffect(() => {
    if (task.kind !== 'analysis' || task.status !== 'completed' || task.result?.analysis || !task.assetId) return;
    let active = true;
    void window.desktopApi.listAnalysisRevisions(task.assetId).then((revisions) => {
      const revision = revisions.find((item) => item.providerProfileId === task.payload.providerProfileId && item.createdAt >= task.createdAt && item.createdAt <= task.updatedAt);
      if (active) setLegacyResult(revision?.result ?? null);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [task.id, task.kind, task.status, task.assetId, task.createdAt, task.updatedAt, task.payload.providerProfileId, task.result]);
  if (task.kind !== 'analysis' || task.status !== 'completed') return null;
  const result = parsed.success ? parsed.data : legacyResult;
  if (!result) return <div className="task-analysis-result">本次任务未保存可查看的分析结果</div>;
  return <details className="task-analysis-result"><summary><strong>{result.summary}</strong><span>{Math.round(result.quality.overallScore)} 分</span></summary><div className="task-analysis-report"><p>{result.report}</p><p>{result.catalog.longDescription}</p><div className="metadata-tags">{result.catalog.keywords.map((tag) => <span key={tag}>{tag}</span>)}</div>{result.quality.issues.map((issue, index) => <p key={index}>{issue.description}</p>)}{result.adjustments.global.map((item, index) => <p key={`adjust-${index}`}>{item.parameter} {item.value} {item.unit} · {item.reason}</p>)}{result.generativeActions.map((item) => <p key={item.id}>{item.target}：{item.instruction}</p>)}</div></details>;
}

function TaskOutput({ task, photos, batchTasks, onOpenViewer }: { task: PersistedTask; photos: Photo[]; batchTasks: PersistedTask[]; onOpenViewer?: OpenTaskViewer | undefined }): React.JSX.Element | null {
  if (task.kind === 'generation') {
    const generated = generationResultSchema.safeParse(task.result?.generation);
    const imageIds = [...new Set(batchTasks.flatMap((item) => {
      if (item.assetId) return [item.assetId];
      const result = generationResultSchema.safeParse(item.result?.generation);
      return result.success ? [result.data.assetId] : [];
    }))];
    return <details className="task-analysis-result"><summary>生成详情</summary><div className="task-analysis-report">{generated.success && <figure className="task-generated-result" data-label-color={photos.find((photo) => photo.id === task.assetId)?.labelColor ?? undefined}><button type="button" aria-label={`查看生成图片 ${generated.data.fileName}`} onClick={() => onOpenViewer?.(generated.data.assetId, imageIds, { resultId: generated.data.id, results: taskGenerationResults(batchTasks) })}><img src={generated.data.resultUrl} alt={generated.data.fileName} loading="lazy" /></button><figcaption>{generated.data.fileName}</figcaption></figure>}<p className="task-prompt-text">{typeof task.payload.prompt === 'string' ? task.payload.prompt : '未保存提示词'}</p></div></details>;
  }
  if (task.kind === 'collection-analysis') {
    const report = collectionAnalysisReportSchema.safeParse(task.result);
    if (!report.success) return null;
    const names = (ids: string[]) => ids.map((id) => photos.find((photo) => photo.id === id)?.fileName ?? id).join('、');
    return <details className="task-analysis-result"><summary>{report.data.summary}</summary><div className="task-analysis-report">{report.data.groups.map((group, index) => <p key={index}><strong>{group.title}</strong>：{names(group.assetIds)} · {group.reason}</p>)}<p>建议保留：{names(report.data.keepAssetIds) || '无'}</p><p>待复查：{names(report.data.reviewAssetIds) || '无'}</p>{report.data.recommendations.map((item, index) => <p key={index}>{item}</p>)}</div></details>;
  }
  if (task.kind === 'agent' && task.result) {
    const report = agentTaskResultSchema.safeParse(task.result);
    if (!report.success) return null;
    return <details className="task-analysis-result"><summary>执行结果 · {report.data.completedSteps.length} 步完成</summary><div className="task-analysis-report">{report.data.completedSteps.map((step, index) => <p key={index}>{step}</p>)}{report.data.skippedSteps.map((step, index) => <p key={`skip-${index}`}>跳过：{step}</p>)}{report.data.warnings.map((warning, index) => <p key={`warn-${index}`}>{warning}</p>)}</div></details>;
  }
  return null;
}

function useAssetPhotos(assetIds: string[], providedPhotos: Photo[]): Photo[] {
  const [resolved, setResolved] = useState<Photo[]>([]);
  const [revision, setRevision] = useState(0);
  useEffect(() => window.desktopApi.onCatalogChanged(() => setRevision((current) => current + 1)), []);
  const providedIds = new Set(providedPhotos.map((photo) => photo.id));
  const missingIds = [...new Set(assetIds)]
    .filter((id) => !providedIds.has(id)).sort();
  const missingKey = JSON.stringify(missingIds);
  useEffect(() => {
    let active = true;
    const ids = JSON.parse(missingKey) as string[];
    void (async () => {
      const loaded: Photo[] = [];
      for (let offset = 0; offset < ids.length; offset += 500) {
        const page = await window.desktopApi.listCatalogAssetPage({ assetIds: ids.slice(offset, offset + 500), limit: 500 });
        loaded.push(...mapCatalogAssets(page.items));
      }
      if (active) setResolved(loaded);
    })().catch(() => { if (active) setResolved([]); });
    return () => { active = false; };
  }, [missingKey, revision]);
  return [...providedPhotos, ...resolved.filter((photo) => !providedIds.has(photo.id))];
}

function useTaskPhotos(tasks: PersistedTask[], providedPhotos: Photo[]): Photo[] {
  return useAssetPhotos(tasks.flatMap((task) => task.assetId ? [task.assetId] : []), providedPhotos);
}

function TaskBatchGroup({ tasks, photos: providedPhotos, children, onOpenViewer: openViewer, expanded = false, expandRequest = 0, compact = false, summary: groupSummary, onOpenChange }: { tasks: PersistedTask[]; photos: Photo[]; children?: React.ReactNode | (() => React.ReactNode); onOpenViewer?: OpenTaskViewer; expanded?: boolean; expandRequest?: number; compact?: boolean; summary?: TaskGroupSummary; onOpenChange?: (open: boolean) => void }): React.JSX.Element {
  const photos = useTaskPhotos(tasks, providedPhotos);
  const onOpenViewer = useMemo(() => openViewer ? (assetId: string) => openViewer(assetId, tasks.flatMap((task) => task.assetId ? [task.assetId] : []), { target: 'latest-ai' }) : undefined, [openViewer, tasks]);
  const detailRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const element = detailRef.current;
    if (!element) return;
    const openRow = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('button, input, a, summary')) return;
      const row = target.closest('.task-table-row, .task-activity-row');
      if (!row) return;
      const rows = [...element.querySelectorAll('.task-table-row, .task-activity-row')];
      const task = tasks[rows.indexOf(row)];
      if (task?.assetId && photos.some((photo) => photo.id === task.assetId)) onOpenViewer?.(task.assetId);
    };
    element.addEventListener('dblclick', openRow);
    return () => element.removeEventListener('dblclick', openRow);
  }, [tasks, photos, onOpenViewer]);
  useEffect(() => { if (expanded && detailRef.current) { detailRef.current.open = true; setOpen(true); detailRef.current.scrollIntoView({ block: 'nearest' }); } }, [expanded, expandRequest]);
  const stats = groupSummary ? { ...groupSummary, settled: groupSummary.completed + groupSummary.failed + groupSummary.canceled } : batchProgress(tasks);
  const first = tasks[0]!;
  const assetCount = groupSummary?.assetCount ?? new Set(tasks.map((task) => task.assetId).filter((id): id is string => Boolean(id))).size;
  const firstPhoto = photos.find((photo) => photo.id === first.assetId);
  const title = first.kind === 'generation'
    ? `生成: ${firstPhoto?.relativePath ?? taskImageName(first, photos)}${assetCount > 1 ? ` 等 ${assetCount} 张图片` : ''}`
    : taskLabels[first.kind];
  const startedAt = groupSummary?.createdAt ?? Math.min(...tasks.map((task) => task.createdAt));
  const lastUpdatedAt = groupSummary?.updatedAt ?? Math.max(...tasks.map((task) => task.updatedAt));
  const batchPhoto = first.kind === 'generation' ? photos.find((photo) => photo.id === first.assetId) : undefined;
  const batchIcon = batchPhoto?.thumbnailSrc || batchPhoto?.src
    ? <span className="task-batch-image"><CatalogImage src={batchPhoto.thumbnailSrc || batchPhoto.src} />{assetCount > 1 && <b>{assetCount}</b>}</span>
    : <TaskKindIcon kind={first.kind} />;
  const summary = <><ChevronRight size={14} />{batchIcon}<span className="task-batch-heading"><span className="task-batch-title-row"><strong>{title}</strong><small className="task-batch-time">{formatTaskTime(startedAt)}（用时 {formatTaskDuration(startedAt, stats.active + stats.queued + stats.paused > 0 ? Date.now() : lastUpdatedAt)}）</small></span><small>{first.kind === 'generation' ? `${assetCount || 1} 张图片 · ${stats.total} 个版本` : `${taskImageName(first, photos)}${tasks.length > 1 ? ` 等 ${stats.total} 项` : ` · ${stats.total} 项`}`}</small></span><span className="task-batch-counts"><span>成功 {stats.completed}</span>{(!compact || stats.active > 0) && <span>处理中 {stats.active}</span>}{(!compact || stats.queued > 0) && <span>等待 {stats.queued}</span>}{stats.paused > 0 && <span>暂停 {stats.paused}</span>}{(!compact || stats.failed > 0) && <span className={stats.failed > 0 ? 'failed-count' : ''}>失败 {stats.failed}</span>}{stats.canceled > 0 && <span>取消 {stats.canceled}</span>}</span><progress aria-label="批次进度" max={Math.max(stats.total, 1)} value={stats.settled} /></>;
  const members = () => typeof children === 'function' ? children() : children ?? tasks.map((task) => {
    const photo = photos.find((item) => item.id === task.assetId);
    return <div className="task-batch-member" key={task.id}><div className="task-row task-activity-row" data-task-id={task.id}><button className="task-member-preview" data-label-color={photo?.labelColor ?? undefined} type="button" disabled={!photo || !onOpenViewer} onClick={() => { if (photo && onOpenViewer) onOpenViewer(photo.id); }} aria-label={photo ? `预览 ${photo.fileName}` : '任务图片预览'}>{(photo?.thumbnailSrc || photo?.src) ? <CatalogImage src={photo.thumbnailSrc || photo.src} alt={photo.fileName} /> : <TaskKindIcon kind={task.kind} />}</button><span className="task-title"><strong>{taskImageName(task, photos)}</strong><small>{taskScope(task)}</small></span><span className={`task-state state-${task.status}`}>{taskStage(task)}</span></div>{task.status === 'failed' && ((task.kind === 'analysis' || task.kind === 'collection-analysis') ? <AnalysisFailure code={task.errorCode} taskId={task.id} className="task-analysis-failure" /> : <div className="task-analysis-failure" role="alert">{task.kind === 'export' ? exportFailureMessage(task.errorCode ?? '') : task.kind === 'generation' ? generationFailureMessage(task.errorCode) : '任务执行失败'} <code>{task.errorCode}</code></div>)}<TaskAnalysisResult task={task} /><TaskOutput task={task} photos={photos} batchTasks={tasks} onOpenViewer={openViewer} />{task.kind === 'export' && <ExportActivityReport task={task} />}</div>;
  });
  return <details ref={detailRef} className={`task-batch-group${compact ? ' is-compact' : ''}`} data-task-group-id={groupSummary?.id} data-task-ids={tasks.map((task) => task.id).join(' ')} onToggle={(event) => { setOpen(event.currentTarget.open); onOpenChange?.(event.currentTarget.open); }}><summary className="task-batch-summary" data-task-batch={first.id}>{summary}<TaskBatchButtons tasks={tasks} retryable={groupSummary ? groupSummary.retryable > 0 : undefined} /></summary>{open && <div className="task-batch-members">{members()}</div>}</details>;
}

function TaskBar({ panelVisibility, onTogglePanel, suspended, open, onToggle, onOpenTaskCenter, onOpenViewer: openViewer, tasks, counts, photos }: { panelVisibility: { left: boolean; right: boolean }; onTogglePanel: (side: 'left' | 'right') => void; suspended: boolean; open: boolean; onToggle: () => void; onOpenTaskCenter: () => void; onOpenViewer: OpenTaskViewer; tasks: PersistedTask[] | null; counts?: Pick<TaskPage, 'activeCount' | 'queuedCount' | 'failedCount' | 'pausedCount'>; photos: Photo[] }): React.JSX.Element {
  const isDemo = tasks === null;
  const [expandedBatch, setExpandedBatch] = useState<{ id: string; request: number } | null>(null);
  const [cacheActivity, setCacheActivity] = useState<CacheActivity | null>(null);
  useEffect(() => {
    if (isDemo) return;
    let mounted = true;
    const poll = () => void window.desktopApi.getCacheActivity().then((activity) => {
      if (!mounted) return;
      setCacheActivity(activity);
    }).catch(() => undefined);
    poll();
    const timer = window.setInterval(poll, 1_000);
    return () => { mounted = false; window.clearInterval(timer); };
  }, [isDemo]);
  const expandBatch = (id: string) => {
    setExpandedBatch((previous) => ({ id, request: (previous?.request ?? 0) + 1 }));
    if (!open) onToggle();
  };
  const visibleTasks = (tasks ?? []).filter((task) => !['completed', 'failed', 'canceled'].includes(task.status))
    .sort((left, right) => Number(['queued', 'paused'].includes(left.status)) - Number(['queued', 'paused'].includes(right.status)) || left.position - right.position);
  const runningCount = isDemo ? 0 : counts?.activeCount ?? visibleTasks.filter((task) => ['preparing', 'uploading', 'processing', 'downloading', 'saving'].includes(task.status)).length;
  const failedCount = isDemo ? 0 : counts?.failedCount ?? 0;
  const batches = groupTaskBatches(tasks ?? []);
  const onOpenViewer: OpenTaskViewer = (assetId, assetIds, options) => openViewer(assetId, assetIds ?? batches.find((batch) => batch.tasks.some((task) => task.assetId === assetId))?.tasks.flatMap((task) => task.assetId ? [task.assetId] : []), options ?? { target: 'latest-ai' });
  const pendingBatches = batches.filter((batch) => batch.active + batch.queued + batch.paused > 0);

  return (
    <TaskActions tasks={groupTaskBatches(tasks ?? []).flatMap((batch) => batch.tasks)} onOpenViewer={onOpenViewer}>
      {open && (
        <div className="task-drawer" inert={suspended} aria-hidden={suspended ? true : undefined} style={suspended ? { visibility: 'hidden' } : undefined}>
          <div className="drawer-head"><div><strong>后台任务</strong><span>{pendingBatches.length} 批进行中</span></div><div><button className="quiet-button" type="button" onClick={onOpenTaskCenter}><ListFilter size={13} />全部任务与历史</button><IconButton label="关闭任务抽屉" onClick={onToggle}><X size={15} /></IconButton></div></div>
          {isDemo || batches.length === 0 ? <div className="drawer-empty">暂无后台任务</div> : batches.map((batch) => <TaskBatchGroup key={batch.id} tasks={batch.tasks} photos={photos} onOpenViewer={onOpenViewer} compact expanded={expandedBatch?.id === batch.id} expandRequest={expandedBatch?.request ?? 0} />)}
        </div>
      )}
      <div className="task-statusbar">
        <button className="panel-visibility-toggle" type="button" aria-label={panelVisibility.left ? '隐藏左侧栏' : '显示左侧栏'} aria-expanded={panelVisibility.left} title={panelVisibility.left ? '隐藏左侧栏（Shift+L）' : '显示左侧栏（Shift+L）'} onClick={() => onTogglePanel('left')}>{panelVisibility.left ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}</button>
        <button className="task-status-toggle" type="button" onClick={onToggle} aria-expanded={open} aria-label="后台任务" title="后台任务"><span className={`working-pulse${runningCount === 0 ? ' is-idle' : ''}`} /><span>{pendingBatches.length ? `${pendingBatches.length} 批任务` : '任务'}</span><ChevronDown size={12} className={open ? 'is-open' : ''} /></button>
        <div className="task-status-batches">{pendingBatches.slice(0, 2).map((batch) => <button type="button" className="task-status-batch" key={batch.id} onClick={() => expandBatch(batch.id)} title={`${taskLabels[batch.tasks[0]!.kind]} · ${batch.settled}/${batch.total}`}><TaskKindIcon kind={batch.tasks[0]!.kind} /><span>{taskLabels[batch.tasks[0]!.kind]} {batch.settled}/{batch.total}</span><progress aria-label="批次进度" max={Math.max(batch.total, 1)} value={batch.settled} /></button>)}</div>
        {cacheActivity && cacheActivity.thumbnailPending > 0 && <div className="cache-activity" role="status" title={`正在处理 ${cacheActivity.thumbnailPending} 张缩略图`}><LoaderCircle size={12} />正在生成缩略图</div>}
        {pendingBatches.length > 2 && <button className="task-status-toggle" type="button" onClick={onToggle} aria-label="查看其余后台任务">+{pendingBatches.length - 2}</button>}{failedCount > 0 && <button className="task-status-toggle failed-count" type="button" onClick={onToggle}>失败 {failedCount}</button>}<div className="status-spacer" />
        <button className="panel-visibility-toggle" type="button" aria-label={panelVisibility.right ? '隐藏右侧栏' : '显示右侧栏'} aria-expanded={panelVisibility.right} title={panelVisibility.right ? '隐藏右侧栏（Shift+R）' : '显示右侧栏（Shift+R）'} onClick={() => onTogglePanel('right')}>{panelVisibility.right ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}</button>
      </div>
    </TaskActions>
  );
}

function reportCatalogPhase(id: string, phase: PerformanceSample['phase'], elapsedMs: number): void {
  window.desktopApi.reportCatalogTiming({ id, phase, elapsedMs, at: Date.now() });
}

type LibraryWorkspaceProps = {
  active?: boolean;
  onCloseViewer?: () => void;
  onNavigateViewerBoundary?: (direction: -1 | 1) => void;
  onWorkflowStageChange?: (photo: Photo) => void;
  initialResultId?: string | null | undefined;
  initialVersionTarget?: string | undefined;
  resultSequence?: GenerationResult[] | undefined;
  onSelectViewerResult?: ((result: GenerationResult) => void) | undefined;
  onRemoveViewerResult?: ((resultId: string) => void) | undefined;
  view: 'library' | 'viewer';
  onOpenViewer: OpenTaskViewer;
  viewerGroupKeys?: ReadonlyMap<string, string> | undefined;
  onBrowseVersion?: (() => void) | undefined;
  onOpenDevelop?: ((tool?: DevelopOpenShortcut, assetId?: string) => void) | undefined;
  onOpenDevelopPresets?: (() => void) | undefined;
  developView?: DevelopView | undefined;
  artworkDock?: HTMLElement | null | undefined;
  availablePhotos: Photo[];
  relationGroups?: Map<string, { group: number; count: number }> | undefined;
  relationGroupingStatus?: ReturnType<typeof useCatalogGrouping>['status'];
  retryRelationGrouping?: () => void;
  catalogFolders: CatalogFolder[];
  catalogAlbums: CatalogAlbum[];
  catalogSmartCollections: CatalogSmartCollection[];
  catalogTags: CatalogTag[];
  exportPresets: ExportPreset[];
  isDemo: boolean;
  selectedFolderId: string | null;
  selectedFolderIds: string[];
  catalogPhotoFolderIds: string[];
  selectedAlbumId: string | null;
  selectedSmartCollection: CatalogSmartCollection['id'] | null;
  selectedTagId: string | null;
  totalCount: number;
  filterSearch: string;
  photoFilters: PhotoFilters;
  onPhotoFiltersChange: React.Dispatch<React.SetStateAction<PhotoFilters>>;
  sortDirection: 'asc' | 'desc' | undefined;
  onSortDirectionChange: (direction: 'asc' | 'desc') => void;
  onSearchChange: (value: string) => void;
  favoriteOnly: boolean;
  onFavoriteOnlyChange: (value: boolean) => void;
  sortBy: CatalogSort;
  onSortByChange: (value: CatalogSort) => void;
  hasMore: boolean;
  loadingMore: boolean;
  catalogDataScope: string;
  catalogCountPending: boolean;
  catalogWorkflowPending: boolean;
  catalogImportProcessed: number | null;
  catalogExternalRevision: number;
  catalogTiming: { id: string; started: number } | null;
  onSelectFolder: (folderId: string | null) => void;
  onSelectFolders: (folderIds: string[]) => void;
  onSelectAlbum: (albumId: string | null) => void;
  onSelectSmartCollection: (id: CatalogSmartCollection['id'] | null) => void;
  onRefreshAlbums: () => Promise<void>;
  onImportFolders: () => Promise<void>;
  onRelinkFolder: (folderId: string) => Promise<void>;
  onSynchronizeFolder: (folderId: string) => Promise<{ discovered: number; offline: number }>;
  onRevealFolder: (folderId: string) => Promise<boolean>;
  onUnregisterFolder: (folderId: string) => Promise<void>;
  onMoveFolder: (sourceFolderId: string, targetFolderId: string) => Promise<CatalogFolder>;
  onSelectTag: (tagId: string | null) => void;
  onLoadMore: () => void;
  searchQuery: string;
  selectedAssetId: string | null;
  onSelectedAssetChange: (assetId: string | null) => void;
  selection: CatalogSelection;
  onSelectionChange: React.Dispatch<React.SetStateAction<CatalogSelection>>;
  onRefreshCatalog: () => Promise<void>;
  onOpenTaskCenter: () => void;
  onDisplayedFileChange?: ((file: ViewerDisplayedFile) => void) | undefined;
  onOpenTemplates: () => void;
  onAddAssetsToWorkflow: (ids: string[]) => void;
  onAddAssetsToAgent?: (ids: string[]) => void;
  onAddAssetsToBatch?: (ids: string[]) => void;
  onStartSmartAnalysis?: (text: string, assetIds?: string[]) => void;
};

function LibraryWorkspace(props: LibraryWorkspaceProps): React.JSX.Element {
  if (props.availablePhotos.length > 0) {
    return <PopulatedLibraryWorkspace {...props} />;
  }
  return (
    <div className="workspace viewer-workspace">
      {props.view === 'library' ? <CatalogWorkspace {...props} /> :
      <main className="empty-library-main">
        {props.catalogFolders.length === 0 ? <FolderOpen size={30} /> : <Search size={30} />}
        <h2>{props.catalogFolders.length === 0 ? '添加照片文件夹' : props.searchQuery ? '没有匹配的照片' : '此集合为空'}</h2>
        <p>{props.catalogFolders.length === 0 ? '照片仍保留在原位置，PhotoAllIsAI 只建立本地图库索引。' : props.searchQuery ? '尝试其他文件名、场景、主体或 AI 关键词。' : '从其他目录选择照片，或导入新的照片文件夹。'}</p>
        {props.catalogFolders.length === 0 && <button className="primary-action compact" type="button" onClick={() => void props.onImportFolders()}><Plus size={14} />选择文件夹</button>}
      </main>}
    </div>
  );
}

function collectionTitle(props: Pick<LibraryWorkspaceProps, 'catalogFolders' | 'catalogAlbums' | 'catalogSmartCollections' | 'selectedFolderId' | 'selectedFolderIds' | 'selectedAlbumId' | 'selectedSmartCollection' | 'searchQuery'>): string {
  if (props.selectedFolderIds.length > 1) return `${props.selectedFolderIds.length} 个文件夹`;
  if (props.selectedFolderId) return props.catalogFolders.find((folder) => folder.id === props.selectedFolderId)?.name ?? '文件夹';
  if (props.selectedAlbumId) return props.catalogAlbums.find((album) => album.id === props.selectedAlbumId)?.name ?? '相册';
  if (props.selectedSmartCollection) return props.catalogSmartCollections.find((item) => item.id === props.selectedSmartCollection)?.name ?? '智能集合';
  return props.searchQuery ? `搜索：${props.searchQuery}` : '所有照片';
}

type CatalogCardPhoto = Photo & { appearance?: { key: string; groupKey: string; source: Photo } };

function catalogCardKey(photo: CatalogCardPhoto): string {
  return photo.appearance?.key ?? photo.id;
}

function uniqueCatalogPhotos(cards: CatalogCardPhoto[]): Photo[] {
  return [...new Set(cards.map((photo) => photo.appearance?.source ?? photo))];
}

function CatalogWorkspace(props: LibraryWorkspaceProps & { onOpenPhotoContextMenu?: (event: React.MouseEvent, photo: Photo) => void }): React.JSX.Element {
  const [dimensionIndexTask, setDimensionIndexTask] = useState<BackgroundFileTask | null>(null);
  const [versionTarget, setVersionTarget] = useState(readVersionTarget);
  const usesGenerationFamilies = versionTarget === 'latest-ai' || versionTarget === 'preferred-ai';
  const [failedFamilyScope, setFailedFamilyScope] = useState<string | null>(null);
  const familyScope = JSON.stringify([versionTarget, props.catalogDataScope]);
  const resolvedFamilyScope = useRef<string | null>(null);
  const [versionSummaries, setVersionSummaries] = useState<Record<string, GenerationCardSummary>>({});
  const [familyRevision, setFamilyRevision] = useState(0);
  const appliedFamilyRevision = useRef(0);
  const [generationCounts, setGenerationCounts] = useState<Record<string, number>>({});
  const [rawCompanions, setRawCompanions] = useState<Record<string, Photo>>(() => Object.fromEntries(CATALOG_RAW_COMPANIONS));
  const [resolvedRawCompanionIds, setResolvedRawCompanionIds] = useState<Set<string>>(() => new Set(CATALOG_RAW_COMPANIONS.keys()));
  const invalidateRawCompanions = useCallback(() => {
    CATALOG_RAW_COMPANIONS.clear();
    setRawCompanions({});
    setResolvedRawCompanionIds(new Set());
  }, []);
  useEffect(() => window.desktopApi.onCatalogChanged((patch, _rootId, source) => {
    if (source !== 'watcher' && !patch?.length) invalidateRawCompanions();
  }), [invalidateRawCompanions]);
  useEffect(() => {
    if (props.catalogExternalRevision) invalidateRawCompanions();
  }, [invalidateRawCompanions, props.catalogExternalRevision]);
  // Seed the first lookup from the first visible page. This keeps version-aware
  // layout data available before the first paint instead of showing source ratios.
  const [previewWindowPhotos, setPreviewWindowPhotos] = useState<Photo[]>(() => props.availablePhotos.slice(0, 64));
  useEffect(() => {
    if (props.isDemo || props.availablePhotos.length > 0) { setDimensionIndexTask(null); return; }
    let active = true;
    const refresh = () => window.desktopApi.listBackgroundFileTasks().then((tasks) => {
      if (active) setDimensionIndexTask(tasks.find((task) => ['running', 'paused'].includes(task.status) && task.label === '图片尺寸索引') ?? null);
    }).catch(() => { if (active) setDimensionIndexTask(null); });
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 500);
    return () => { active = false; window.clearInterval(timer); };
  }, [props.isDemo, props.availablePhotos.length]);
  useEffect(() => {
    const update = (event: Event) => setVersionTarget((event as CustomEvent<string>).detail);
    window.addEventListener(VERSION_TARGET_CHANGED_EVENT, update);
    return () => window.removeEventListener(VERSION_TARGET_CHANGED_EVENT, update);
  }, []);
  useEffect(() => {
    if (props.isDemo || usesGenerationFamilies || !previewWindowPhotos.length) return;
    let active = true;
    const ids = [...new Set(previewWindowPhotos.map((photo) => photo.id))]
      .filter((id) => generationCounts[id] === undefined);
    if (!ids.length) return;
    const timer = window.setTimeout(() => {
      void window.desktopApi.countGenerationFamilies(ids).then((counts) => {
        if (!active) return;
        setGenerationCounts((current) => {
          const next = { ...current };
          let changed = false;
          for (const id of ids) {
            const count = counts[id] ?? 0;
            if (next[id] !== count) { next[id] = count; changed = true; }
          }
          const keys = Object.keys(next);
          for (const id of keys.slice(0, Math.max(0, keys.length - 4096))) delete next[id];
          return changed ? next : current;
        });
      }).catch(() => undefined);
    }, 120);
    return () => { active = false; window.clearTimeout(timer); };
  }, [previewWindowPhotos, props.isDemo, generationCounts, usesGenerationFamilies]);
  useEffect(() => window.desktopApi.onGenerationResultsChanged(() => {
    if (usesGenerationFamilies) { setGenerationCounts({}); return; }
    const ids = [...new Set(previewWindowPhotos.map((photo) => photo.id))];
    const visible = new Set(ids);
    setGenerationCounts((current) => Object.fromEntries(Object.entries(current).filter(([id]) => visible.has(id))));
    if (!ids.length) return;
    void window.desktopApi.countGenerationFamilies(ids).then((counts) => {
      setGenerationCounts((current) => {
        const next = { ...current };
        for (const id of ids) next[id] = counts[id] ?? 0;
        return next;
      });
    }).catch(() => undefined);
  }), [previewWindowPhotos, usesGenerationFamilies]);
  useEffect(() => {
    if (props.isDemo) return;
    const candidates = versionTarget === 'raw' ? props.availablePhotos : previewWindowPhotos;
    const photos = candidates.filter((photo) => !resolvedRawCompanionIds.has(photo.id) && !isRawPhoto(photo) && !photo.workflow?.members.some((member) => isRawPhoto(member.asset) && !member.asset.offline));
    if (!photos.length) return;
    let active = true;
    const timer = window.setTimeout(() => { void (async () => {
      const next: Record<string, Photo> = {};
      for (let offset = 0; active && offset < photos.length; offset += 100) {
        const companions = await resolvedRawCompanions(photos.slice(offset, offset + 100).map((photo) => photo.id));
        if (!active) return;
        Object.assign(next, companions);
      }
      if (active && Object.keys(next).length) {
        for (const [id, photo] of Object.entries(next)) rememberCatalogVersion(CATALOG_RAW_COMPANIONS, id, photo);
        setRawCompanions((current) => {
          const changed = Object.entries(next).some(([id, photo]) => current[id]?.id !== photo.id);
          return changed ? { ...current, ...next } : current;
        });
      }
      if (active) setResolvedRawCompanionIds((current) => new Set([...current, ...photos.map((photo) => photo.id)]));
    })().catch(() => {
      if (active) setResolvedRawCompanionIds((current) => new Set([...current, ...photos.map((photo) => photo.id)]));
    }); }, 80);
    return () => { active = false; window.clearTimeout(timer); };
  }, [props.isDemo, props.availablePhotos, previewWindowPhotos, resolvedRawCompanionIds, versionTarget]);
  useEffect(() => window.desktopApi.onGenerationResultsChanged(() => {
    resolvedFamilyScope.current = null;
    setFamilyRevision((current) => current + 1);
  }), []);
  useEffect(() => {
    if (props.isDemo || !usesGenerationFamilies || !previewWindowPhotos.length
      || !props.availablePhotos.includes(previewWindowPhotos[0]!)) return;
    const queriedIds = previewWindowPhotos.map((photo) => photo.id);
    // A result can affect duplicates and derived assets in other folders.
    // Keep the currently painted cards until their new summaries arrive.
    const invalidated = familyRevision !== appliedFamilyRevision.current;
    const pendingIds = queriedIds.filter((id) => invalidated || !versionSummaries[id]);
    if (!pendingIds.length) {
      resolvedFamilyScope.current = familyScope;
      return;
    }
    let active = true;
    const refresh = async () => {
      try {
        const next: Record<string, GenerationCardSummary> = {};
        for (let offset = 0; offset < pendingIds.length; offset += 500) {
          Object.assign(next, await window.desktopApi.listGenerationCardSummaries(pendingIds.slice(offset, offset + 500)));
          if (!active) return;
        }
        resolvedFamilyScope.current = familyScope;
        appliedFamilyRevision.current = familyRevision;
        setVersionSummaries((current) => {
          const merged = invalidated ? next : { ...current, ...next };
          const keep = Math.max(CATALOG_VERSION_CACHE_LIMIT, queriedIds.length);
          const ids = Object.keys(merged);
          if (ids.length <= keep) return merged;
          const visible = new Set(queriedIds);
          let toRemove = ids.length - keep;
          for (const id of ids) {
            if (toRemove === 0) break;
            if (!visible.has(id)) { delete merged[id]; toRemove -= 1; }
          }
          return merged;
        });
      } catch { if (active) setFailedFamilyScope(familyScope); }
    };
    // Initial layout waits for the selected versions. Debounce later windows
    // during scrolling, but start the lookup immediately on folder changes.
    const timer = resolvedFamilyScope.current === familyScope ? window.setTimeout(() => { void refresh(); }, 110) : undefined;
    if (timer === undefined) void refresh();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [previewWindowPhotos, props.isDemo, props.availablePhotos, versionSummaries, usesGenerationFamilies, familyScope, familyRevision]);
  const versionStages = useMemo(() => [...new Map(props.availablePhotos.flatMap((photo) => resolveViewerVersion(photo, [], versionTarget).stages).map((stage) => [stage.id, stage])).values()], [props.availablePhotos, versionTarget]);
  const generatedCount = (id: string) => usesGenerationFamilies ? versionSummaries[id]?.count ?? 0 : generationCounts[id] ?? 0;
  const generationTarget = versionTarget === 'latest-ai' ? 'latest' : versionTarget === 'preferred-ai' ? 'preferred' : null;
  const rawAvailable = useMemo(() => props.availablePhotos.some((photo) => isRawPhoto(photo) || photo.workflow?.members.some((member) => isRawPhoto(member.asset) && !member.asset.offline) || Boolean(rawCompanions[photo.id])), [props.availablePhotos, rawCompanions]);
  const visibleRawCompanions = versionTarget === 'raw' ? rawCompanions : EMPTY_RAW_COMPANIONS;
  const previewPhoto = useCallback((photo: Photo): Photo => {
    if (props.isDemo) return photo;
    if (versionTarget === 'raw' && visibleRawCompanions[photo.id]) return visibleRawCompanions[photo.id]!;
    const result = generationTarget ? versionSummaries[photo.id]?.[generationTarget] : null;
    if (result) {
      const preview = { ...photo, src: result.resultUrl, thumbnailSrc: result.resultUrl };
      if (result.width && result.height) { preview.width = result.width; preview.height = result.height; }
      else { delete preview.width; delete preview.height; }
      return preview;
    }
    const { member } = resolveViewerVersion(photo, [], versionTarget);
    return member ? mapCatalogAssets([member.asset])[0]! : photo;
  }, [props.isDemo, versionTarget, visibleRawCompanions, versionSummaries, generationTarget]);
  const displayedItems = useCallback((ids: string[]): CopyDisplayedFilesInput['items'] => {
    const wanted = new Set(ids);
    return props.availablePhotos.filter((photo) => wanted.has(photo.id)).map((photo) => {
      const fallback = displayedFileItem(photo, [], versionTarget, rawCompanions[photo.id]);
      if (!generationTarget || fallback.kind !== 'displayed-asset') return fallback;
      const summary = familyRevision === appliedFamilyRevision.current ? versionSummaries[photo.id] : undefined;
      if (!summary) return fallback;
      const result = summary[generationTarget];
      return result ? { kind: 'result', resultId: result.id } : fallback;
    });
  }, [props.availablePhotos, rawCompanions, versionSummaries, versionTarget, generationTarget, familyRevision]);
  const copyDisplayed = useCallback(async () => {
    const ids = props.selection.selectedIds.size ? [...props.selection.selectedIds] : props.selection.focusId ? [props.selection.focusId] : [];
    try {
      const items = displayedItems(ids);
      if (!items.length) return;
      const count = await window.desktopApi.copyDisplayedFiles({ items });
      window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: `已复制 ${count} 个当前显示的文件` }));
    } catch {
      window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: '无法复制当前显示的文件，请确认文件仍可访问。' }));
    }
  }, [displayedItems, props.selection]);
  const copyImage = useCallback(async () => {
    const id = props.selection.selectedIds.size === 1 ? [...props.selection.selectedIds][0] : props.selection.focusId;
    if (!id || props.selection.selectedIds.size > 1) return;
    try {
      const items = displayedItems([id]);
      if (items.length !== 1) return;
      await window.desktopApi.copyDisplayedImage({ items });
      window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: '已复制图片' }));
    } catch {
      window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: '无法复制图片，请确认当前文件格式受支持且文件仍可访问。' }));
    }
  }, [displayedItems, props.selection]);
  useEffect(() => {
    const onCopy = () => { void copyDisplayed(); };
    const onCopyImage = () => { void copyImage(); };
    const onKeyDown = (event: KeyboardEvent) => {
      if (props.active === false || props.isDemo || event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'c') return;
      if (!(event.target instanceof Element) || !event.target.closest('.catalog-grid, .catalog-list-view') || event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCopy();
    };
    const onNativeCopy = (event: ClipboardEvent) => {
      if (props.active === false || props.isDemo || event.defaultPrevented) return;
      if (!(event.target instanceof Element) || !event.target.closest('.catalog-grid, .catalog-list-view') || event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      onCopy();
    };
    window.addEventListener(COPY_DISPLAYED_EVENT, onCopy);
    window.addEventListener(COPY_IMAGE_EVENT, onCopyImage);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('copy', onNativeCopy, true);
    return () => { window.removeEventListener(COPY_DISPLAYED_EVENT, onCopy); window.removeEventListener(COPY_IMAGE_EVENT, onCopyImage); window.removeEventListener('keydown', onKeyDown, true); window.removeEventListener('copy', onNativeCopy, true); };
  }, [copyDisplayed, copyImage, props.active, props.isDemo]);
  // A small movement during the second press should not start a native file drag.
  const repeatedPhotoClick = useRef(false);
  const rememberPhotoMouseDown = (event: React.MouseEvent) => {
    repeatedPhotoClick.current = event.button === 0 && event.detail > 1;
    if (repeatedPhotoClick.current) event.preventDefault();
  };
  const dragDisplayed = (event: React.DragEvent, photo: Photo) => {
    if (repeatedPhotoClick.current) {
      event.preventDefault();
      return;
    }
    preparePhotoDrag(event, photo, props.selection, props.isDemo || photo.offline ? undefined : displayedItems);
  };
  const { minimumRating, ratingOperator, flags, colors } = props.photoFilters;
  const filtered = Boolean(props.searchQuery.trim() || props.photoFilters.mediaType !== 'all' || minimumRating !== null || flags.length || colors.length || props.favoriteOnly);
  const [groupDetails, setGroupDetails] = useState<Record<string, { modifiedAt: number | undefined; data: FileDetails | null }>>({});
  const groupDetailsRef = useRef(groupDetails);
  const groupDetailRequests = useRef(new Map<string, Promise<FileDetails | null | undefined>>());
  const needsDetails = props.photoFilters.groupBy.some((dimension) => metadataDimensions.has(dimension));
  const [groupFolderDetails, setGroupFolderDetails] = useState<CatalogFolder[]>([]);
  const groupFolderIds = useMemo(() => props.photoFilters.groupBy.includes('folder')
    ? [...new Set(props.availablePhotos.map((photo) => photo.folderId).filter((id): id is string => Boolean(id)))]
    : [], [props.availablePhotos, props.photoFilters.groupBy]);
  useEffect(() => {
    if (!groupFolderIds.length || props.isDemo) return;
    const known = new Set([...props.catalogFolders, ...groupFolderDetails].map((folder) => folder.id));
    const missing = groupFolderIds.filter((id) => !known.has(id));
    if (!missing.length) return;
    let active = true;
    const load = async () => {
      const newFolders: CatalogFolder[] = [];
      for (let offset = 0; active && offset < missing.length; offset += 128) {
        try {
          const result = await window.desktopApi.listCatalogFolderNavigation({
            expandedIds: [], selectedFolderIds: missing.slice(offset, offset + 128)
          });
          newFolders.push(...result.folders);
        } catch { /* Keep known folder labels until the next catalog change. */ }
      }
      if (!active || !newFolders.some((folder) => !known.has(folder.id))) return;
      setGroupFolderDetails((current) => [...new Map([...current, ...newFolders].map((folder) => [folder.id, folder])).values()]);
    };
    void load();
    return () => { active = false; };
  }, [groupFolderIds, groupFolderDetails, props.catalogFolders, props.isDemo]);
  const foldersForGrouping = useMemo(() => {
    const visibleIds = new Set(props.catalogFolders.map((folder) => folder.id));
    return [...groupFolderDetails.filter((folder) => !visibleIds.has(folder.id)), ...props.catalogFolders];
  }, [groupFolderDetails, props.catalogFolders]);
  const missingDetails = useMemo(() => needsDetails && !props.isDemo ? props.availablePhotos.filter((photo) => !groupDetails[photo.id] || groupDetails[photo.id]?.modifiedAt !== photo.modifiedAt) : [], [needsDetails, props.isDemo, props.availablePhotos, groupDetails]);
  useEffect(() => {
    if (!needsDetails || props.isDemo || props.catalogImportProcessed !== null) return;
    const missing = props.availablePhotos.filter((photo) => !groupDetailsRef.current[photo.id] || groupDetailsRef.current[photo.id]?.modifiedAt !== photo.modifiedAt);
    if (!missing.length) return;
    let active = true;
    const load = async () => {
      for (let pageStart = 0; active && pageStart < missing.length; pageStart += 256) {
        const batch = missing.slice(pageStart, pageStart + 256);
        const requests = groupDetailRequests.current;
        const entries = batch.map((photo) => ({ photo, key: JSON.stringify([photo.id, photo.modifiedAt]) }));
        const uncached = entries.filter(({ key }) => !requests.has(key));
        if (uncached.length) {
          const details = window.desktopApi.getFileDetailsPage(uncached.map(({ photo }) => photo.id)).catch(() => null);
          for (const { key, photo } of uncached) {
            const pending = details.then((result) => result ? result[photo.id] ?? null : undefined);
            requests.set(key, pending);
          }
          void details.then(() => { for (const { key } of uncached) requests.delete(key); });
        }
        const details = await Promise.all(entries.map(({ key }) => requests.get(key)));
        if (!active) return;
        const updates = Object.fromEntries(batch.flatMap((photo, index) => details[index] === undefined
          ? [] : [[photo.id, { modifiedAt: photo.modifiedAt, data: details[index] ?? null }]]));
        if (!Object.keys(updates).length) return;
        groupDetailsRef.current = { ...groupDetailsRef.current, ...updates };
        setGroupDetails(groupDetailsRef.current);
      }
    };
    void load();
    return () => { active = false; };
  }, [needsDetails, props.isDemo, props.availablePhotos, props.catalogImportProcessed]);
  const metadata = useMemo(() => !needsDetails ? {} : Object.fromEntries(props.availablePhotos.flatMap((photo) => {
    const entry = groupDetails[photo.id];
    return entry && entry.modifiedAt === photo.modifiedAt ? [[photo.id, entry.data]] : [];
  })) as Record<string, FileDetails | null>, [groupDetails, needsDetails, props.availablePhotos]);
  const knownGroupingFolderIds = useMemo(() => new Set(foldersForGrouping.map((folder) => folder.id)), [foldersForGrouping]);
  const folderNamesPending = groupFolderIds.some((id) => !knownGroupingFolderIds.has(id));
  const groupBySocial = props.photoFilters.groupBy.includes('social');
  const social = useCatalogSocialGrouping(props.availablePhotos, groupBySocial && !props.isDemo);
  const groupingPending = (needsDetails && missingDetails.length > 0) || folderNamesPending || social.missing.size > 0;
  const groupingScope = JSON.stringify([props.selectedFolderId, props.selectedFolderIds, props.selectedAlbumId, props.selectedSmartCollection, props.selectedTagId, props.favoriteOnly, props.searchQuery, props.sortBy, props.sortDirection, props.photoFilters.mediaType, props.photoFilters.minimumRating, props.photoFilters.ratingOperator, props.photoFilters.flags, props.photoFilters.colors, props.photoFilters.groupBy]);
  const establishedGrouping = useRef<string | null>(null);
  if (!groupingPending && props.availablePhotos.length > 0 && props.photoFilters.groupBy.length > 0) establishedGrouping.current = groupingScope;
  const grouped = Boolean(props.relationGroups) || (props.photoFilters.groupBy.length > 0 && (!groupingPending || establishedGrouping.current === groupingScope));
  const groupablePhotos = useMemo(() => grouped && groupingPending
    ? props.availablePhotos.filter((photo) => (!needsDetails || Boolean(groupDetails[photo.id] && groupDetails[photo.id]?.modifiedAt === photo.modifiedAt))
      && (!props.photoFilters.groupBy.includes('folder') || !photo.folderId || knownGroupingFolderIds.has(photo.folderId))
      && !social.missing.has(photo.id) && !photo.workflow?.members.some(({ asset }) => social.missing.has(asset.id)))
    : props.availablePhotos, [grouped, groupingPending, props.availablePhotos, props.photoFilters.groupBy, needsDetails, groupDetails, knownGroupingFolderIds, social.missing]);
  const allPhotoGroups = useMemo(() => {
    if (!props.relationGroups) {
      const groups = groupCatalogPhotos(groupablePhotos, grouped ? props.photoFilters.groupBy : [],
        foldersForGrouping, props.photoFilters.groupOrder, metadata, props.catalogPhotoFolderIds, social.links);
      return grouped && groupBySocial ? groups.map((group) => ({
        ...group,
        items: group.items.map((photo): CatalogCardPhoto => ({
          ...photo, appearance: { key: JSON.stringify([group.key, photo.id]), groupKey: group.key, source: photo }
        }))
      })) : groups;
    }
    const burst = props.photoFilters.groupingMode === 'burst';
    const groups = new Map<number, { key: string; title: string; items: Photo[] }>();
    for (const photo of groupablePhotos) {
      const entry = props.relationGroups.get(photo.id);
      if (!entry) continue;
      const existing = groups.get(entry.group);
      if (existing) { existing.items.push(photo); continue; }
      const title = entry.group < 0 ? (burst ? '非连拍' : '其他') : `${burst ? '连拍' : '相似图'} ${entry.group + 1}`;
      groups.set(entry.group, { key: String(entry.group), title, items: [photo] });
    }
    return [...groups.values()];
  }, [groupablePhotos, grouped, props.photoFilters.groupBy, props.photoFilters.groupOrder, props.photoFilters.groupingMode,
    foldersForGrouping, props.catalogPhotoFolderIds, metadata, props.relationGroups, social.links, groupBySocial]);
  const relationGroupCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { group, count } of props.relationGroups?.values() ?? []) counts.set(String(group), count);
    return counts;
  }, [props.relationGroups]);
  const groupCounts = useMemo(() => new Map(allPhotoGroups.map((group) => [group.key, group.items.length])), [allPhotoGroups]);
  const collapseScope = JSON.stringify([groupingScope, props.photoFilters.groupingMode, props.photoFilters.burstGap]);
  const [collapsedGroups, setCollapsedGroups] = useState<{ scope: string; keys: Set<string> }>();
  const isGroupCollapsed = (key: string) => collapsedGroups?.scope === collapseScope && collapsedGroups.keys.has(key);
  const focusedCard = useRef<CatalogCardPhoto | null>(null);
  const rangeAnchor = useRef<CatalogCardPhoto | null>(null);
  const viewerGroups = useMemo(() => {
    if (!grouped || groupBySocial) return undefined;
    const keys = new Map<string, string>();
    const ids: string[] = [];
    for (const group of allPhotoGroups) for (const photo of group.items) {
      ids.push(photo.id);
      keys.set(photo.id, group.key);
      for (const member of photo.workflow?.members ?? []) keys.set(member.asset.id, group.key);
    }
    return { ids, keys };
  }, [grouped, groupBySocial, allPhotoGroups]);
  const openCatalogViewer = (id: string, from?: CatalogCardPhoto) => {
    if (grouped && groupBySocial) {
      const groupKey = from?.appearance?.groupKey ?? (focusedCard.current?.id === id ? focusedCard.current.appearance?.groupKey : undefined);
      const group = allPhotoGroups.find((candidate) => candidate.key === groupKey && candidate.items.some((photo) => photo.id === id))
        ?? allPhotoGroups.find((candidate) => candidate.items.some((photo) => photo.id === id));
      if (group) {
        props.onOpenViewer(id, group.items.map((photo) => photo.id));
        return;
      }
    }
    props.onOpenViewer(id, viewerGroups?.ids, viewerGroups ? { groupKeys: viewerGroups.keys } : undefined);
  };
  const defaultGroupTitle = collectionTitle(props);
  const setFilter = <K extends keyof PhotoFilters>(key: K, value: React.SetStateAction<PhotoFilters[K]>) => {
    props.onPhotoFiltersChange((current) => ({ ...current, [key]: typeof value === 'function' ? (value as (old: PhotoFilters[K]) => PhotoFilters[K])(current[key]) : value }));
  };
  const selection = props.selection;
  const setSelection = props.onSelectionChange;
  const gridRef = useRef<HTMLElement>(null);
  const paginationAnchorTop = useRef<number | null>(null);
  const paginationAnchoredAt = useRef(0);
  const scrollFrame = useRef<number | null>(null);
  const scrollSaveTimer = useRef<number | null>(null);
  const scrollRestore = useRef<{ key: string; top: number } | null>(null);
  const scrollRestoredKey = useRef<string | null>(null);
  const marqueeOriginRef = useRef<{ x: number; y: number; additive: boolean; initialIds: Set<string> } | null>(null);
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [viewMode, setViewMode] = useState<CatalogViewMode>(() => {
    try { const saved = window.localStorage.getItem('photoallisai.catalog-view-mode'); return saved === 'analysis' ? 'list' : saved === 'list' || saved === 'masonry' || saved === 'justified' ? saved : saved === 'grid' ? 'grid' : 'justified'; } catch { return 'justified'; }
  });
  const scrollKey = JSON.stringify([props.selectedFolderId, props.selectedFolderIds, props.selectedAlbumId, props.selectedSmartCollection, props.selectedTagId, props.favoriteOnly, props.searchQuery, props.sortBy, props.sortDirection, props.photoFilters.mediaType, props.photoFilters.minimumRating, props.photoFilters.ratingOperator, props.photoFilters.flags, props.photoFilters.colors, props.photoFilters.groupBy, props.photoFilters.groupingMode, props.photoFilters.burstGap, viewMode]);
  const dataScope = JSON.stringify([props.selectedFolderId, props.selectedFolderIds, props.selectedAlbumId, props.selectedSmartCollection, props.selectedTagId, props.favoriteOnly, props.searchQuery, props.sortBy, props.sortDirection, props.photoFilters.mediaType, props.photoFilters.minimumRating, props.photoFilters.ratingOperator, props.photoFilters.flags, props.photoFilters.colors]);
  const needsAspectLayout = viewMode === 'justified' || viewMode === 'masonry';
  const [measuredRatios, setMeasuredRatios] = useState<{ scope: string; values: Record<string, number | null> }>();
  const ratiosRef = useRef(measuredRatios);
  const aspectPreviews = useMemo(() => needsAspectLayout && !props.isDemo && props.catalogDataScope === dataScope
    ? props.availablePhotos.map(previewPhoto).filter((preview) => !preview.offline && (!preview.width || !preview.height))
    : [], [needsAspectLayout, props.isDemo, props.catalogDataScope, dataScope, props.availablePhotos, previewPhoto]);
  useEffect(() => {
    if (props.active === false) return;
    const known = ratiosRef.current?.scope === dataScope ? ratiosRef.current.values : {};
    const pending = [...new Map(aspectPreviews.map((preview) => [preview.src, preview])).values()]
      .filter((preview) => preview.src && !(preview.src in known));
    if (!pending.length) return;
    let active = true;
    const probes = new Set<ReturnType<typeof decodeViewerImage>>();
    const publishRatios = (values: Record<string, number | null>) => {
      if (!active || !Object.keys(values).length) return;
      const current = ratiosRef.current?.scope === dataScope ? ratiosRef.current.values : {};
      ratiosRef.current = { scope: dataScope, values: { ...current, ...values } };
      setMeasuredRatios(ratiosRef.current);
    };
    const load = async () => {
      for (let offset = 0; active && offset < pending.length; offset += 24) {
        const batch = pending.slice(offset, offset + 24);
        const ids = [...new Set(batch.filter((preview) => preview.src.startsWith('photoasset://preview/')).map((preview) => preview.id))];
        const details = ids.length ? await window.desktopApi.getFileDetailsPage(ids).catch(() => null) : null;
        if (!active) return;
        const indexed: Record<string, number> = {};
        for (const preview of batch) {
          const size = preview.src.startsWith('photoasset://preview/') ? details?.[preview.id] : undefined;
          if (size?.width && size.height && size.modifiedAt === preview.modifiedAt && size.sizeBytes === preview.sizeBytes) {
            indexed[preview.src] = size.width / size.height;
          }
        }
        publishRatios(indexed);
        // Some formats and older generated versions only expose geometry via the preview.
        const fallback = batch.filter((preview) => !indexed[preview.src]);
        const decoded = await Promise.all(fallback.map(async (preview) => {
          const probe = decodeViewerImage(preview.thumbnailSrc ?? preview.src, 'low');
          probes.add(probe);
          try {
            const image = await probe.decoded;
            return [preview.src, image.naturalHeight ? image.naturalWidth / image.naturalHeight : null] as const;
          } catch { return [preview.src, null] as const; }
          finally { probes.delete(probe); }
        }));
        publishRatios(Object.fromEntries(decoded));
      }
    };
    void load();
    return () => { active = false; for (const probe of probes) probe.cancel(); };
  }, [aspectPreviews, dataScope, props.active]);
  const layoutRatios = useMemo(() => {
    const ratios = new Map<string, number>();
    if (!needsAspectLayout) return ratios;
    const measured = measuredRatios?.scope === dataScope ? measuredRatios.values : {};
    const demoRatios: Record<string, number> = {
      'portrait.jpg': 1800 / 2251, 'street.jpg': 1800 / 2297, 'mountain.jpg': 1800 / 2700,
      'coast.jpg': 1800 / 1197, 'city.jpg': 1800 / 1107, 'forest.jpg': 1.5
    };
    for (const group of allPhotoGroups) for (const photo of group.items) {
      const preview = previewPhoto(photo);
      const ratio = preview.width && preview.height ? preview.width / preview.height
        : props.isDemo ? demoRatios[preview.src.split('/').at(-1) ?? ''] ?? 1.5 : measured[preview.src];
      if (ratio) ratios.set(photo.id, clamp(ratio, .25, 5));
    }
    return ratios;
  }, [allPhotoGroups, dataScope, measuredRatios, needsAspectLayout, previewPhoto, props.isDemo]);
  const photoGroups = useMemo(() => allPhotoGroups.flatMap((group) => {
    if (grouped && collapsedGroups?.scope === collapseScope && collapsedGroups.keys.has(group.key)) return [{ ...group, items: [] }];
    if (!needsAspectLayout) return [group];
    const items = group.items.filter((photo) => layoutRatios.has(photo.id));
    return items.length ? [{ ...group, items }] : [];
  }), [allPhotoGroups, layoutRatios, needsAspectLayout, grouped, collapseScope, collapsedGroups]);
  const galleryRatio = useCallback((photo: Photo) => layoutRatios.get(photo.id)!, [layoutRatios]);
  const [visibleColumns, setVisibleColumns] = useState<CatalogColumn[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('photoallisai.catalog-columns') ?? 'null');
      if (Array.isArray(saved)) return ['name', ...catalogColumns.filter((column) => column.id !== 'name' && saved.includes(column.id)).map((column) => column.id)];
      if (localStorage.getItem('photoallisai.catalog-view-mode') === 'analysis') return ['thumbnail', 'name', 'rating', 'analysis', 'suggestions'];
    } catch { /* restricted storage */ }
    return ['thumbnail', 'name', 'rating'];
  });
  const [columnMenu, setColumnMenu] = useState<{ x: number; y: number } | null>(null);
  const [gridWidth, setGridWidth] = useState(0);
  const [listViewport, setListViewport] = useState({ top: 0, height: 600 });
  const [thumbnailSize, setThumbnailSize] = useState(() => {
    try { const saved = Number(localStorage.getItem('photoallisai.thumbnail-size')); return saved > 0 ? clamp(saved, 100, 420) : 155; } catch { return 155; }
  });
  const zoomAnchor = useRef<{ id: string; top: number } | null>(null);
  const [listAnalyses, setListAnalyses] = useState<Record<string, AnalysisResult | null>>({});
  const listAnalysesRef = useRef<Record<string, AnalysisResult | null>>({});
  const analysisColumnsVisible = viewMode === 'list' && (visibleColumns.includes('analysis') || visibleColumns.includes('suggestions'));
  const listGroupLayout = useMemo(() => {
    let offset = 0;
    return photoGroups.map((group) => {
      const start = offset;
      offset += (grouped ? 49 : 0) + group.items.length * 57;
      return { group, start, end: offset };
    });
  }, [photoGroups, grouped]);
  const listWindow = useMemo(() => {
    if (viewMode !== 'list') return null;
    const headerHeight = grouped ? 49 : 0;
    const rowHeight = 57;
    const rangeStart = Math.max(0, listViewport.top - 35 - rowHeight * 15);
    const rangeEnd = listViewport.top + listViewport.height + rowHeight * 20;
    const groups: Array<{ key: string; title: string; count: number; items: Photo[]; showHeader: boolean }> = [];
    let before = 0;
    let renderedEnd = 0;
    let low = 0;
    let high = listGroupLayout.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (listGroupLayout[middle]!.end <= rangeStart) low = middle + 1;
      else high = middle;
    }
    for (let index = low; index < listGroupLayout.length; index += 1) {
      const { group, start: groupStart } = listGroupLayout[index]!;
      const rowsStart = groupStart + headerHeight;
      if (groupStart >= rangeEnd) break;
      const showHeader = grouped && groupStart + headerHeight > rangeStart;
      const start = clamp(Math.floor((rangeStart - rowsStart) / rowHeight), 0, group.items.length);
      const end = clamp(Math.ceil((rangeEnd - rowsStart) / rowHeight), 0, group.items.length);
      if (!showHeader && end <= start) continue;
      const visibleStart = showHeader ? groupStart : rowsStart + start * rowHeight;
      if (groups.length === 0) before = visibleStart;
      renderedEnd = end > start ? rowsStart + end * rowHeight : groupStart + headerHeight;
      groups.push({ key: group.key, title: group.title, count: group.items.length, items: group.items.slice(start, end), showHeader });
    }
    return { groups, before, after: Math.max(0, (listGroupLayout.at(-1)?.end ?? 0) - renderedEnd) };
  }, [viewMode, props.availablePhotos.length, grouped, listViewport.top, listViewport.height, listGroupLayout]);
  const visibleAnalysisPhotos = useMemo(() => analysisColumnsVisible
    ? listWindow ? uniqueCatalogPhotos(listWindow.groups.flatMap((group) => group.items)) : props.availablePhotos
    : [], [analysisColumnsVisible, props.availablePhotos, listWindow]);
  useEffect(() => {
    if (!analysisColumnsVisible || props.isDemo) return;
    let active = true;
    const load = async (force = false) => {
      const photos = force ? visibleAnalysisPhotos : visibleAnalysisPhotos.filter((photo) => !(photo.id in listAnalysesRef.current));
      for (let index = 0; active && index < photos.length; index += 4) {
        const results = await Promise.all(photos.slice(index, index + 4).map(async (photo) => {
          try { return [photo.id, (await window.desktopApi.listAnalysisRevisions(photo.id))[0]?.result ?? null] as const; }
          catch { return [photo.id, null] as const; }
        }));
        if (active) {
          const next = { ...listAnalysesRef.current };
          for (const [id, result] of results) {
            delete next[id];
            next[id] = result;
          }
          const keys = Object.keys(next);
          for (let expired = 0; expired < keys.length - 512; expired += 1) delete next[keys[expired]!];
          listAnalysesRef.current = next;
          setListAnalyses(next);
        }
      }
    };
    void load();
    const refresh = () => { void load(true); };
    window.addEventListener(TASKS_CHANGED_EVENT, refresh);
    return () => { active = false; window.removeEventListener(TASKS_CHANGED_EVENT, refresh); };
  }, [analysisColumnsVisible, visibleAnalysisPhotos, props.isDemo]);
  useEffect(() => {
    if (!columnMenu) return;
    const close = () => setColumnMenu(null);
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', keydown, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', keydown, true); window.removeEventListener('resize', close); };
  }, [columnMenu]);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || viewMode === 'list') return;
    const wheel = (event: WheelEvent) => {
      // Chromium exposes trackpad pinch gestures as Ctrl+wheel events.
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const card = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.catalog-card');
      if (card?.dataset.cardKey) zoomAnchor.current = { id: card.dataset.cardKey, top: card.getBoundingClientRect().top };
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? grid.clientHeight : 1);
      setThumbnailSize((current) => clamp(current * Math.exp(-clamp(delta, -200, 200) * .002), 100, 420));
    };
    grid.addEventListener('wheel', wheel, { passive: false });
    return () => grid.removeEventListener('wheel', wheel);
  }, [viewMode, props.availablePhotos.length]);
  useEffect(() => { try { localStorage.setItem('photoallisai.thumbnail-size', String(thumbnailSize)); } catch { /* restricted storage */ } }, [thumbnailSize]);
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || (viewMode !== 'justified' && viewMode !== 'grid' && viewMode !== 'masonry')) return;
    const measure = () => {
      const style = getComputedStyle(grid);
      setGridWidth(grid.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [viewMode, props.availablePhotos.length]);
  const metadataHeight = useCallback((photo: Photo) => 23 + 16 * (Number(photo.rating > 0) + Number(Boolean(photo.workflow)) + Number(Boolean(photo.workflowConflict))), []);
  const justifiedLayout = useMemo(() => viewMode === 'justified' && gridWidth > 0 ? layoutJustified({ groups: photoGroups, grouped, ratio: galleryRatio, id: catalogCardKey, metadataHeight, width: gridWidth, targetHeight: thumbnailSize, viewportHeight: listViewport.height }) : null, [viewMode, grouped, gridWidth, photoGroups, galleryRatio, metadataHeight, thumbnailSize, listViewport.height]);
  const justifiedSizes = justifiedLayout?.sizes ?? {};
  const masonryLayout = useMemo(() => viewMode === 'masonry' && gridWidth > 0 ? layoutMasonry({ groups: photoGroups, grouped, ratio: galleryRatio, id: catalogCardKey, metadataHeight, width: gridWidth, targetHeight: thumbnailSize, viewportHeight: listViewport.height }) : null, [viewMode, grouped, gridWidth, thumbnailSize, photoGroups, galleryRatio, metadataHeight, listViewport.height]);
  useLayoutEffect(() => {
    const grid = gridRef.current;
    const anchor = zoomAnchor.current;
    if (grid && anchor) {
      const position = masonryLayout?.positions.get(anchor.id);
      if (position) grid.scrollTop = position.top - (anchor.top - grid.getBoundingClientRect().top);
      else {
        const card = [...grid.querySelectorAll<HTMLElement>('.catalog-card')].find((item) => item.dataset.cardKey === anchor.id);
        if (card) grid.scrollTop += card.getBoundingClientRect().top - anchor.top;
      }
    }
    const frame = requestAnimationFrame(() => { zoomAnchor.current = null; });
    return () => cancelAnimationFrame(frame);
  }, [thumbnailSize, masonryLayout]);
  const selectablePhotos = useMemo<CatalogCardPhoto[]>(() => photoGroups.flatMap((group) => group.items), [photoGroups]);
  const { indexById, indexByCardKey, orderedIds } = useMemo(() => {
    const indexById = new Map<string, number>();
    const indexByCardKey = new Map<string, number>();
    for (const [index, photo] of selectablePhotos.entries()) {
      if (!indexById.has(photo.id)) indexById.set(photo.id, index);
      if (photo.appearance) indexByCardKey.set(photo.appearance.key, index);
    }
    return { indexById, indexByCardKey, orderedIds: [...indexById.keys()] };
  }, [selectablePhotos]);
  const eagerCatalogIds = useMemo(() => new Set(props.availablePhotos.slice(0, 32).map((photo) => photo.id)), [props.availablePhotos]);
  const indexForKey = (key: string | undefined) => key ? indexByCardKey.get(key) ?? indexById.get(key) ?? -1 : -1;
  const cardFromTarget = (target: EventTarget | null) => {
    const key = target instanceof Element ? target.closest<HTMLElement>('[data-card-key]')?.dataset.cardKey : undefined;
    return selectablePhotos[indexForKey(key)];
  };
  const cardIndex = (id: string | null | undefined, preferred: CatalogCardPhoto | null) => {
    const index = preferred && preferred.id === id ? indexForKey(catalogCardKey(preferred)) : -1;
    return index >= 0 ? index : indexById.get(id ?? '') ?? -1;
  };
  const selectedIndex = cardIndex(selection.focusId, focusedCard.current);
  const selectedPhoto = selectablePhotos[selectedIndex];
  const focusedKey = selectedPhoto ? catalogCardKey(selectedPhoto) : undefined;
  const selectionForCard = (current: SelectionState, photo: CatalogCardPhoto, intent: SelectionIntent): SelectionState => {
    if (intent !== 'range' || !groupBySocial) return updateSelection(current, orderedIds, photo.id, intent);
    const index = cardIndex(photo.id, photo);
    const anchor = cardIndex(current.anchorId, rangeAnchor.current);
    const start = anchor < 0 ? index : Math.min(index, anchor);
    const end = anchor < 0 ? index : Math.max(index, anchor);
    return {
      selectedIds: new Set(selectablePhotos.slice(start, end + 1).map((item) => item.id)),
      anchorId: anchor < 0 ? photo.id : current.anchorId,
      focusId: photo.id
    };
  };
  const { hasMore, loadingMore, onLoadMore } = props;
  const loadMoreWhenNearEnd = useCallback((element: HTMLElement) => {
    if (!hasMore || loadingMore || props.catalogDataScope !== dataScope) return;
    if (paginationAnchoredAt.current && performance.now() - paginationAnchoredAt.current < CATALOG_GROUP_PAGE_SETTLE_MS) return;
    // A correction after regrouping can move the scrollbar without any user
    // input. Only a subsequent scroll should request another page.
    if (paginationAnchorTop.current !== null) {
      if (Math.abs(element.scrollTop - paginationAnchorTop.current) < 1) return;
      paginationAnchorTop.current = null;
    }
    const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
    if (remaining <= Math.max(1_200, element.clientHeight * 6)) onLoadMore();
  }, [hasMore, loadingMore, onLoadMore, props.catalogDataScope, dataScope]);
  const handleCatalogScroll = useCallback((event: React.UIEvent<HTMLElement>) => {
    const grid = event.currentTarget;
    const at = performance.now();
    const top = grid.scrollTop;
    const previous = catalogScrollMotion.get(grid);
    const speed = previous ? Math.abs(top - previous.top) * 1_000 / Math.max(1, at - previous.at) : 0;
    catalogScrollMotion.set(grid, { at, top, fast: speed > Math.max(1_200, listViewport.height * 2.5) });
    setColumnMenu(null);
    if (!scrollRestore.current) {
      if (scrollSaveTimer.current !== null) window.clearTimeout(scrollSaveTimer.current);
      scrollSaveTimer.current = window.setTimeout(() => { saveCatalogScroll(scrollKey, top); scrollSaveTimer.current = null; }, 200);
    }
    if (scrollFrame.current !== null) return;
    const element = event.currentTarget;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null;
      loadMoreWhenNearEnd(element);
      const top = element.scrollTop;
      const height = element.clientHeight;
      const estimatedGridStride = Math.round(thumbnailSize * 112 / 155) + 24 + 48 + 10;
      const threshold = viewMode === 'list' ? 228 : viewMode === 'grid' ? Math.max(400, estimatedGridStride * 5) : 500;
      setListViewport((current) => current.height === height && Math.abs(current.top - top) < threshold ? current : { top, height });
    });
  }, [loadMoreWhenNearEnd, scrollKey, viewMode, thumbnailSize, listViewport.height]);
  const handleCatalogWheel = (event: React.WheelEvent<HTMLElement>) => {
    scrollRestore.current = null;
    scrollRestoredKey.current = scrollKey;
    if (event.deltaY <= 0 || event.ctrlKey || paginationAnchorTop.current === null || !event.nativeEvent.isTrusted) return;
    const grid = event.currentTarget;
    if (performance.now() - paginationAnchoredAt.current < CATALOG_GROUP_PAGE_SETTLE_MS) return;
    if (grid.scrollHeight - grid.scrollTop - grid.clientHeight > 1) return;
    // At the very bottom, a real wheel gesture may have no scroll event.
    paginationAnchorTop.current = null;
    loadMoreWhenNearEnd(grid);
  };
  useEffect(() => () => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    if (scrollSaveTimer.current !== null) window.clearTimeout(scrollSaveTimer.current);
  }, []);
  useEffect(() => {
    const flush = () => {
      if (scrollSaveTimer.current !== null) window.clearTimeout(scrollSaveTimer.current);
      if (gridRef.current && scrollRestore.current === null) saveCatalogScroll(scrollKey, gridRef.current.scrollTop);
    };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [scrollKey]);
  const { view: workspaceView, loadingMore: scrollLoadingMore, hasMore: scrollHasMore, onLoadMore: loadNextScrollPage } = props;
  const scrollPhotoCount = props.availablePhotos.length;
  useLayoutEffect(() => {
    if (scrollSaveTimer.current !== null) window.clearTimeout(scrollSaveTimer.current);
    scrollSaveTimer.current = null;
    paginationAnchorTop.current = null;
    paginationAnchoredAt.current = 0;
    scrollRestore.current = { key: scrollKey, top: readCatalogScroll(scrollKey) };
    scrollRestoredKey.current = null;
    if (gridRef.current && props.catalogDataScope === dataScope) gridRef.current.scrollTop = 0;
  }, [scrollKey]);
  useLayoutEffect(() => {
    if (workspaceView !== 'library' || (viewMode !== 'list' && gridWidth <= 0)) return;
    const element = gridRef.current;
    if (!element) return;
    if (scrollRestoredKey.current === scrollKey) return;
    if (scrollRestore.current?.key !== scrollKey) scrollRestore.current = { key: scrollKey, top: readCatalogScroll(scrollKey) };
    if (props.catalogDataScope !== dataScope) return;
    const target = scrollRestore.current.top;
    if (target <= 0) { element.scrollTop = 0; scrollRestore.current = null; scrollRestoredKey.current = scrollKey; return; }
    if (scrollLoadingMore) return;
    const available = Math.max(0, element.scrollHeight - element.clientHeight);
    element.scrollTop = Math.min(target, available);
    if (available >= target - 2 || !scrollHasMore) { scrollRestore.current = null; scrollRestoredKey.current = scrollKey; }
    else loadNextScrollPage();
  }, [scrollKey, workspaceView, scrollPhotoCount, scrollLoadingMore, scrollHasMore, loadNextScrollPage, viewMode, gridWidth, justifiedLayout, masonryLayout, props.catalogDataScope, dataScope]);
  useLayoutEffect(() => {
    if (viewMode !== 'list' && viewMode !== 'grid' && viewMode !== 'justified' && viewMode !== 'masonry') return;
    const element = gridRef.current;
    if (!element) return;
    const measure = () => setListViewport((current) => current.height === element.clientHeight ? current : { top: element.scrollTop, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewMode]);
  useEffect(() => {
    // A fast scrollbar jump can reach the end before the newly appended page
    // has been painted. Recheck after each page so loading continues without
    // requiring another user scroll event.
    const grid = gridRef.current;
    if (!hasMore || loadingMore || !grid || grid.classList.contains('is-initial-layout-pending')) return;
    if (grid.scrollTop === 0 && grid.scrollHeight > grid.clientHeight) return;
    loadMoreWhenNearEnd(grid);
  }, [props.availablePhotos.length, hasMore, loadingMore, loadMoreWhenNearEnd]);

  useEffect(() => {
    const selectPhotos = (event: Event) => {
      if (event.target === gridRef.current) setSelection(selectAll(orderedIds));
    };
    window.addEventListener('photoallisai:select-all-photos', selectPhotos);
    return () => window.removeEventListener('photoallisai:select-all-photos', selectPhotos);
  }, [orderedIds, setSelection]);

  const selectPhoto = (photo: CatalogCardPhoto, intent: SelectionIntent) => {
    focusedCard.current = photo;
    if (intent === 'replace' && selection.selectedIds.has(photo.id)) {
      setSelection({ ...selection, focusId: photo.id, automatic: false });
      props.onSelectedAssetChange(photo.id);
      return;
    }
    if (intent !== 'range') rangeAnchor.current = photo;
    const next = selectionForCard(selection, photo, intent);
    setSelection(next);
    props.onSelectedAssetChange(photo.id);
  };

  const moveGridFocus = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || orderedIds.length === 0 || event.target instanceof Element && Boolean(event.target.closest('input, textarea, select, [role="slider"]'))) return;
    event.preventDefault();
    const cards = [...event.currentTarget.querySelectorAll<HTMLElement>('.catalog-card')];
    const from = cardFromTarget(event.target) ?? selectedPhoto;
    const currentIndex = from ? cardIndex(from.id, from) : 0;
    const columns = (viewMode === 'grid' || masonryLayout) && gridWidth > 0
      ? Math.max(1, Math.floor((gridWidth + 10) / (thumbnailSize + 10)))
      : Math.max(1, cards.filter((card) => card.getBoundingClientRect().top === cards[0]?.getBoundingClientRect().top).length);
    const delta = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' ? -columns : columns;
    let targetIndex = clamp(currentIndex + delta, 0, selectablePhotos.length - 1);
    if (((viewMode === 'masonry' && !masonryLayout) || viewMode === 'justified' || (grouped && viewMode !== 'masonry')) && (viewMode === 'masonry' || event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const currentCard = cards.find((card) => card.dataset.cardKey === catalogCardKey(selectablePhotos[currentIndex]!));
      if (currentCard) {
      const current = currentCard.getBoundingClientRect();
      const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      let bestDistance = Infinity;
      targetIndex = currentIndex;
      cards.forEach((card) => {
        const rect = card.getBoundingClientRect();
        if (horizontal && (rect.bottom <= current.top + 1 || rect.top >= current.bottom - 1)) return;
        const dx = rect.left + rect.width / 2 - (current.left + current.width / 2);
        const dy = rect.top + rect.height / 2 - (current.top + current.height / 2);
        const primary = horizontal ? dx : dy;
        const cross = horizontal ? dy : dx;
        const distance = Math.abs(primary) + Math.abs(cross) * 2;
        if (primary * direction > 1 && distance < bestDistance) { bestDistance = distance; targetIndex = indexForKey(card.dataset.cardKey); }
      });
      }
    }
    const targetPhoto = selectablePhotos[targetIndex]!;
    const targetId = targetPhoto.id;
    const targetKey = catalogCardKey(targetPhoto);
    focusedCard.current = targetPhoto;
    let next: SelectionState;
    if (event.shiftKey) {
      const range = selectionForCard(selection, targetPhoto, 'range');
      next = event.metaKey || event.ctrlKey
        ? { ...range, selectedIds: new Set([...selection.selectedIds, ...range.selectedIds]) }
        : range;
    } else if (event.metaKey || event.ctrlKey) {
      next = { ...selection, focusId: targetId };
    } else {
      rangeAnchor.current = targetPhoto;
      next = selectionForCard(selection, targetPhoto, 'replace');
    }
    setSelection(next);
    props.onSelectedAssetChange(targetId);
    const targetCard = cards.find((card) => card.dataset.cardKey === targetKey);
    if ((viewMode === 'grid' || (viewMode === 'justified' && !grouped) || masonryLayout) && props.availablePhotos.length > 500) {
      // Keep keyboard focus on the stable viewport: cards outside the window
      // are unmounted, so focusing one would lose subsequent arrow events.
      event.currentTarget.focus({ preventScroll: true });
      if (targetCard) targetCard.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      else {
        const rowHeight = Math.round(thumbnailSize * 112 / 155) + 24 + 16 * 3 + 10;
        let top = Math.floor(targetIndex / columns) * rowHeight;
        if (groupedGridLayout) {
          let low = 0;
          let high = groupedGridLayout.length;
          while (low < high) {
            const middle = (low + high) >>> 1;
            if (groupedGridLayout[middle]!.endIndex <= targetIndex) low = middle + 1;
            else high = middle;
          }
          const group = groupedGridLayout[low];
          if (group) top = group.rowsStart + Math.floor((targetIndex - group.startIndex) / columns) * rowHeight;
        }
        if (viewMode === 'justified' && justifiedLayout) {
          let low = 0;
          let high = justifiedLayout.rows.length;
          while (low < high) {
            const middle = (low + high) >>> 1;
            if (justifiedLayout.rows[middle]!.end <= targetIndex) low = middle + 1;
            else high = middle;
          }
          top = (justifiedLayout.rows[low]?.top ?? 0) + 16;
        }
        if (masonryLayout) top = masonryLayout.positions.get(targetKey)?.top ?? top;
        event.currentTarget.scrollTop = top;
        setListViewport({ top, height: event.currentTarget.clientHeight });
      }
      return;
    }
    if (targetCard) {
      targetCard.focus({ preventScroll: true });
      targetCard.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };
  const handleListKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [role="slider"]')) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      setSelection(selectAll(orderedIds));
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || !selectablePhotos.length) return;
    event.preventDefault();
    const from = cardFromTarget(event.target) ?? selectedPhoto;
    const current = Math.max(0, from ? cardIndex(from.id, from) : cardIndex(props.selectedAssetId, null));
    const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const next = selectablePhotos[clamp(current + delta, 0, selectablePhotos.length - 1)]!;
    focusedCard.current = next;
    if (!event.shiftKey) rangeAnchor.current = next;
    setSelection((value) => selectionForCard(value, next, event.shiftKey ? 'range' : 'replace'));
    props.onSelectedAssetChange(next.id);
    const row = event.currentTarget.querySelector<HTMLElement>(`[data-card-key="${CSS.escape(catalogCardKey(next))}"]`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  };
  const changeViewMode = (mode: CatalogViewMode) => {
    setViewMode(mode);
    try { window.localStorage.setItem('photoallisai.catalog-view-mode', mode); } catch { /* restricted storage */ }
  };
  useEffect(() => {
    if (props.active === false) return;
    const shortcut = (event: KeyboardEvent) => {
      if (shortcutBlocked(event) || !(event.target instanceof Element) || !event.target.closest('.catalog-grid, .catalog-list-view')) return;
      const configured = loadShortcutMap();
      if (shortcutMatches(event, configured.gridView)) { event.preventDefault(); changeViewMode('grid'); }
      else if (shortcutMatches(event, configured.listView)) { event.preventDefault(); changeViewMode('list'); }
      else if (shortcutMatches(event, configured.openViewer)) {
        const photo = cardFromTarget(event.target) ?? selectedPhoto ?? selectablePhotos.find((item) => item.id === props.selectedAssetId) ?? selectablePhotos[0];
        if (photo) { event.preventDefault(); openCatalogViewer(photo.id, photo); }
      }
    };
    const openFromMenu = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (!viewerGroups?.keys.has(id) && !(grouped && groupBySocial && orderedIds.includes(id))) return;
      event.preventDefault();
      openCatalogViewer(id);
    };
    window.addEventListener('keydown', shortcut);
    window.addEventListener(OPEN_CATALOG_VIEWER_EVENT, openFromMenu);
    return () => {
      window.removeEventListener('keydown', shortcut);
      window.removeEventListener(OPEN_CATALOG_VIEWER_EVENT, openFromMenu);
    };
  });
  const [allVisibleSelected, someVisibleSelected] = useMemo(() => {
    if (orderedIds.length === 0 || selection.selectedIds.size === 0) return [false, false];
    let selectedCount = 0;
    for (const id of orderedIds) if (selection.selectedIds.has(id)) selectedCount += 1;
    return [selectedCount === orderedIds.length, selectedCount > 0];
  }, [orderedIds, selection.selectedIds]);
  const selectButton = (photo: CatalogCardPhoto) => <input className="catalog-list-select" type="checkbox" aria-label={`选择 ${photo.fileName}`} checked={selection.selectedIds.has(photo.id)} onClick={(event) => event.stopPropagation()} onChange={() => selectPhoto(photo, 'toggle')} />;
  const photoImage = (photo: Photo) => {
    const preview = previewPhoto(photo);
    return <span className="catalog-list-thumb">{preview.thumbnailSrc || preview.src ? <CatalogImage src={preview.thumbnailSrc ?? preview.src} alt="" eager={eagerCatalogIds.has(photo.id)} /> : <Image size={18} />}{!props.isDemo && <PhotoDevelopBadge id={photo.id} />}{mediaTypeForFormat(photo.format) === 'video' && <VideoHoverPreview assetId={photo.id} />}{photo.liveMotionUrl && <span className="catalog-media-badge is-live" title="实况照片" aria-label="实况照片"><Sparkles size={11} /></span>}{mediaTypeForFormat(photo.format) === 'video' && <VideoDurationBadge assetId={photo.id} modifiedAt={photo.modifiedAt} sizeBytes={photo.sizeBytes} />}{generatedCount(photo.id) > 0 && <span className="catalog-generation-count" title={`${generatedCount(photo.id)} 张 AI 生成图`} aria-label={`${generatedCount(photo.id)} 张 AI 生成图`}><Sparkles size={9} />{generatedCount(photo.id)}</span>}</span>;
  };
  const columns = catalogColumns.filter((column) => visibleColumns.includes(column.id));
  const listStyle = { gridTemplateColumns: `24px ${columns.map((column) => column.width).join(' ')}` };
  const field = (photo: Photo, id: CatalogColumn): React.ReactNode => {
    const analysis = listAnalyses[photo.id];
    switch (id) {
      case 'thumbnail': return photoImage(photo);
      case 'name': return <span className="catalog-list-name"><strong><PhotoFlag photo={photo} />{photo.fileName}</strong>{photo.workflow && <small>{photo.workflow.members.length} 版本</small>}{photo.workflowConflict && <small>规则冲突</small>}</span>;
      case 'format': return photo.format;
      case 'rating': return <span className="catalog-rating-cell">{photo.rating ? <>{Array.from({ length: photo.rating }, (_, index) => <Star key={index} size={11} fill="currentColor" />)}</> : '—'}</span>;
      case 'tags': return photo.tags?.map((tag) => tag.name).join('、') || '—';
      case 'analysis': return analysis?.summary ?? (photo.offline ? '文件离线' : '暂无分析');
      case 'suggestions': return analysis ? [...analysis.adjustments.global, ...analysis.adjustments.local].map((item) => item.reason).join('；') || analysis.generationRecommendation.reason || '—' : '—';
    }
  };
  const gridColumns = Math.max(1, Math.floor((Math.max(0, gridWidth) + 10) / (thumbnailSize + 10)));
  const gridRowHeight = Math.round(thumbnailSize * 112 / 155) + 24 + 16 * 3;
  const gridRowStride = gridRowHeight + 10;
  const preloadRows = Math.max(5, Math.ceil(900 / gridRowStride));
  const groupedGridLayout = useMemo(() => {
    if (viewMode !== 'grid' || !grouped || gridWidth <= 0) return null;
    let offset = 0;
    let itemIndex = 0;
    return photoGroups.map((group, groupIndex) => {
      const start = offset;
      const startIndex = itemIndex;
      const rowsStart = start + (groupIndex > 0 ? 20 : 0) + 42 + 10;
      itemIndex += group.items.length;
      offset = rowsStart + Math.ceil(group.items.length / gridColumns) * gridRowStride;
      return { group, start, rowsStart, end: offset, startIndex, endIndex: itemIndex };
    });
  }, [viewMode, grouped, gridWidth, photoGroups, gridColumns, gridRowStride]);
  const groupedGridWindow = useMemo(() => {
    if (!groupedGridLayout) return null;
    const totalHeight = groupedGridLayout.at(-1)?.end ?? 0;
    const top = Math.min(listViewport.top, Math.max(0, totalHeight - listViewport.height));
    const rangeStart = Math.max(0, top - gridRowStride * 5);
    const rangeEnd = top + listViewport.height + gridRowStride * preloadRows;
    const groups: Array<{ key: string; title: string; count: number; items: Photo[]; showHeader: boolean }> = [];
    let before = 0;
    let renderedEnd = 0;
    let low = 0;
    let high = groupedGridLayout.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (groupedGridLayout[middle]!.end <= rangeStart) low = middle + 1;
      else high = middle;
    }
    for (let index = low; index < groupedGridLayout.length; index += 1) {
      const { group, start, rowsStart } = groupedGridLayout[index]!;
      if (start >= rangeEnd) break;
      const rowCount = Math.ceil(group.items.length / gridColumns);
      const showHeader = rowsStart > rangeStart;
      const startRow = clamp(Math.floor((rangeStart - rowsStart) / gridRowStride), 0, rowCount);
      const endRow = clamp(Math.ceil((rangeEnd - rowsStart) / gridRowStride), 0, rowCount);
      if (!showHeader && endRow <= startRow) continue;
      if (groups.length === 0) before = showHeader ? start : rowsStart + startRow * gridRowStride;
      renderedEnd = endRow > startRow ? rowsStart + endRow * gridRowStride : rowsStart;
      groups.push({ key: group.key, title: group.title, count: group.items.length, items: group.items.slice(startRow * gridColumns, endRow * gridColumns), showHeader });
    }
    return { groups, before, after: Math.max(0, totalHeight - renderedEnd) };
  }, [groupedGridLayout, props.availablePhotos.length, listViewport.top, listViewport.height, gridColumns, gridRowStride, preloadRows]);
  const gridWindow = useMemo(() => {
    if (viewMode !== 'grid' || grouped || gridWidth <= 0) return null;
    const totalRows = Math.ceil(props.availablePhotos.length / gridColumns);
    const maximumTop = Math.max(0, totalRows * gridRowStride - listViewport.height);
    const top = Math.min(listViewport.top, maximumTop);
    return { startRow: Math.max(0, Math.floor(top / gridRowStride) - 5), endRow: Math.min(totalRows, Math.ceil((top + listViewport.height) / gridRowStride) + preloadRows) };
  }, [viewMode, grouped, props.availablePhotos.length, gridWidth, gridColumns, gridRowStride, preloadRows, listViewport.top, listViewport.height]);
  const justifiedWindow = useMemo(() => {
    if (viewMode !== 'justified' || !justifiedLayout) return null;
    const rows = justifiedLayout.rows;
    const total = justifiedLayout.height;
    const top = Math.min(listViewport.top, Math.max(0, total - listViewport.height));
    const startY = Math.max(0, top - 1_000);
    const endY = top + listViewport.height + 1_000;
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (rows[middle]!.top + rows[middle]!.height <= startY) low = middle + 1;
      else high = middle;
    }
    const start = low;
    while (low < rows.length && rows[low]!.top < endY) low += 1;
    const visible = rows.slice(start, low);
    const headings = justifiedLayout.headings.filter((heading) => heading.top + 42 > startY && heading.top < endY);
    return { rows: visible, headings, height: total };
  }, [viewMode, props.availablePhotos.length, justifiedLayout, listViewport.top, listViewport.height]);
  const masonryWindow = useMemo(() => {
    if (!masonryLayout) return null;
    const startY = Math.max(0, listViewport.top - 1_000);
    const endY = listViewport.top + listViewport.height + 1_000;
    const visible: Array<{ photo: Photo; index: number }> = [];
    for (const column of masonryLayout.columns) {
      let low = 0;
      let high = column.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (column[middle]!.top + column[middle]!.height <= startY) low = middle + 1;
        else high = middle;
      }
      while (low < column.length && column[low]!.top < endY) visible.push(column[low++]!);
    }
    let headingStart = 0;
    let headingEnd = masonryLayout.headings.length;
    while (headingStart < headingEnd) {
      const middle = (headingStart + headingEnd) >>> 1;
      if (masonryLayout.headings[middle]!.top + 42 <= startY) headingStart = middle + 1;
      else headingEnd = middle;
    }
    headingEnd = headingStart;
    while (headingEnd < masonryLayout.headings.length && masonryLayout.headings[headingEnd]!.top < endY) headingEnd += 1;
    visible.sort((left, right) => left.index - right.index);
    return { photos: visible.map((item) => item.photo), headings: masonryLayout.headings.slice(headingStart, headingEnd) };
  }, [masonryLayout, props.availablePhotos.length, photoGroups, listViewport.top, listViewport.height]);
  const rawLayoutReady = props.isDemo || versionTarget !== 'raw' || props.availablePhotos.every((photo) => isRawPhoto(photo)
    || photo.workflow?.members.some((member) => isRawPhoto(member.asset) && !member.asset.offline)
    || resolvedRawCompanionIds.has(photo.id));
  const versionLayoutReady = rawLayoutReady && (props.isDemo || !usesGenerationFamilies || failedFamilyScope === familyScope
    || (familyRevision === appliedFamilyRevision.current && previewWindowPhotos.length > 0 && props.availablePhotos.includes(previewWindowPhotos[0]!)
      && previewWindowPhotos.every((photo) => Boolean(versionSummaries[photo.id]))));
  const hasAspectLayout = viewMode === 'justified' ? Boolean(justifiedLayout) : Boolean(masonryLayout);
  const catalogLayoutReady = versionLayoutReady && (!needsAspectLayout || hasAspectLayout);
  // Only gate the initial paint for the selected version. New windows coming
  // into view during scrolling must not hide the existing gallery.
  const paintedAspectScope = useRef<string | null>(null);
  const aspectScope = JSON.stringify([props.catalogDataScope, viewMode, versionTarget]);
  const initialAspectPending = needsAspectLayout && !catalogLayoutReady && paintedAspectScope.current !== aspectScope;
  useLayoutEffect(() => {
    if (needsAspectLayout && catalogLayoutReady && props.availablePhotos.length) paintedAspectScope.current = aspectScope;
  }, [aspectScope, catalogLayoutReady, needsAspectLayout, props.availablePhotos.length]);
  const gridVisiblePhotos = useMemo(() => gridWindow ? props.availablePhotos.slice(gridWindow.startRow * gridColumns, gridWindow.endRow * gridColumns) : null, [props.availablePhotos, gridWindow, gridColumns]);
  const justifiedPhotos = useMemo(() => photoGroups.flatMap((group) => group.items), [photoGroups]);
  const previousGroupedLayout = useRef<{ key: string; count: number; width: number; size: number; positions: () => Map<string, { top: number; bottom: number }> } | null>(null);
  useLayoutEffect(() => {
    const previous = previousGroupedLayout.current;
    if (!grouped) { previousGroupedLayout.current = null; return; }
    // Calculate positions only when a page extends the current collection.
    const positions = () => {
      const result = new Map<string, { top: number; bottom: number }>();
      if (justifiedLayout) for (const row of justifiedLayout.rows) {
        for (let index = row.start; index < row.end; index += 1) {
          result.set(catalogCardKey(justifiedPhotos[index]!), { top: row.top + 8, bottom: row.top + 8 + row.height });
        }
      } else if (masonryLayout) for (const [id, card] of masonryLayout.positions) {
        result.set(id, { top: card.top, bottom: card.top + card.height });
      } else if (groupedGridLayout) for (const { group, rowsStart } of groupedGridLayout) {
        for (const [index, photo] of group.items.entries()) {
          const top = rowsStart + Math.floor(index / gridColumns) * gridRowStride;
          result.set(catalogCardKey(photo), { top, bottom: top + gridRowHeight });
        }
      } else if (viewMode === 'list') for (const { group, start } of listGroupLayout) {
        for (const [index, photo] of group.items.entries()) {
          const top = start + 49 + index * 57;
          result.set(catalogCardKey(photo), { top, bottom: top + 57 });
        }
      }
      return result;
    };
    const count = props.availablePhotos.length;
    previousGroupedLayout.current = { key: scrollKey, count, width: gridWidth, size: thumbnailSize, positions };
    const grid = gridRef.current;
    if (!grid || !grid.scrollTop || scrollRestore.current || !previous || previous.key !== scrollKey || previous.count >= count
      || previous.width !== gridWidth || previous.size !== thumbnailSize) return;
    const top = grid.scrollTop;
    const viewportBottom = top + grid.clientHeight;
    const next = positions();
    let anchor: { top: number; nextTop: number } | undefined;
    for (const [id, card] of previous.positions()) {
      const nextCard = next.get(id);
      if (nextCard && card.bottom > top && card.top < viewportBottom
        && (!anchor || Math.abs(card.top - top) < Math.abs(anchor.top - top))) anchor = { top: card.top, nextTop: nextCard.top };
    }
    if (!anchor || Math.abs(anchor.nextTop - anchor.top) < 1) return;
    grid.scrollTop = top + anchor.nextTop - anchor.top;
    paginationAnchorTop.current = grid.scrollTop;
    paginationAnchoredAt.current = performance.now();
    setListViewport({ top: grid.scrollTop, height: grid.clientHeight });
  }, [grouped, scrollKey, props.availablePhotos.length, gridWidth, thumbnailSize, justifiedLayout, justifiedPhotos, masonryLayout, groupedGridLayout, gridColumns, gridRowStride, gridRowHeight, viewMode, listGroupLayout]);
  const justifiedVisibleGroups = useMemo(() => justifiedWindow?.rows.map((row) => ({ key: `row:${row.start}`, title: '', count: row.end - row.start, items: justifiedPhotos.slice(row.start, row.end), showHeader: false })), [justifiedWindow, justifiedPhotos]);
  const gridVisibleGroups = useMemo(() => {
    if (justifiedVisibleGroups) return justifiedVisibleGroups;
    if (groupedGridWindow) return groupedGridWindow.groups;
    if (masonryWindow) return [{ key: 'visible', title: '', count: masonryWindow.photos.length, items: masonryWindow.photos, showHeader: false }];
    if (gridVisiblePhotos) return [{ key: 'visible', title: '', count: gridVisiblePhotos.length, items: gridVisiblePhotos, showHeader: false }];
    return photoGroups.map((group) => ({ ...group, count: group.items.length, showHeader: grouped }));
  }, [justifiedVisibleGroups, groupedGridWindow, masonryWindow, gridVisiblePhotos, photoGroups, grouped]);
  const listGroups = useMemo(() => viewMode === 'list' ? listWindow?.groups ?? photoGroups.map((group) => ({ ...group, count: group.items.length, showHeader: grouped })) : [], [viewMode, listWindow, photoGroups, grouped]);
  useLayoutEffect(() => {
    const mounted = (viewMode === 'list' ? listGroups : gridVisibleGroups).flatMap((group) => group.items);
    const visible = needsAspectLayout && !mounted.length ? props.availablePhotos.slice(0, 32)
      : groupBySocial ? uniqueCatalogPhotos(mounted) : mounted;
    setPreviewWindowPhotos((current) => current.length === visible.length && current.every((photo, index) => photo === visible[index]) ? current : visible);
  }, [viewMode, listGroups, gridVisibleGroups, needsAspectLayout, props.availablePhotos, groupBySocial]);
  useLayoutEffect(() => {
    if (!props.catalogTiming || props.catalogDataScope !== dataScope) return;
    const grid = gridRef.current;
    if (!grid) return;
    const { id, started } = props.catalogTiming;
    let cardSeen = false;
    const observer = new MutationObserver(update);
    const timer = window.setTimeout(() => observer.disconnect(), 15_000);
    function update() {
      if (!cardSeen && grid && getComputedStyle(grid).visibility !== 'hidden' && grid.querySelector('.catalog-card, .catalog-list-row')) {
        cardSeen = true;
        reportCatalogPhase(id, 'catalog-first-card', performance.now() - started);
      }
      if (cardSeen && grid?.querySelector('img.is-ready')) {
        reportCatalogPhase(id, 'catalog-first-thumbnail', performance.now() - started);
        observer.disconnect();
        window.clearTimeout(timer);
      }
    }
    observer.observe(grid, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    update();
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [props.catalogTiming, props.catalogDataScope, dataScope]);
  const groupHeadingContent = (title: string, key: string) => {
    const collapsed = isGroupCollapsed(key);
    return <button type="button" className="catalog-group-heading-content" aria-expanded={!collapsed} onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    }} onClick={() => {
      setCollapsedGroups((current) => {
        const keys = new Set(current?.scope === collapseScope ? current.keys : []);
        if (collapsed) keys.delete(key);
        else keys.add(key);
        return { scope: collapseScope, keys };
      });
      if (!collapsed) {
        const hiddenIds = new Set(allPhotoGroups.find((group) => group.key === key)?.items.map((photo) => photo.id));
        for (const group of photoGroups) {
          if (group.key !== key) for (const photo of group.items) hiddenIds.delete(photo.id);
        }
        setSelection((current) => ({
          selectedIds: new Set([...current.selectedIds].filter((id) => !hiddenIds.has(id))),
          anchorId: current.anchorId && hiddenIds.has(current.anchorId) ? null : current.anchorId,
          focusId: current.focusId && hiddenIds.has(current.focusId) ? null : current.focusId
        }));
      }
    }}><strong title={title}>{title}</strong><span title={props.relationGroups ? "本组照片总数" : "当前已加载的照片数量"}>{relationGroupCount.get(key) ?? groupCounts.get(key)} 张</span><ChevronRight size={15} className="catalog-group-chevron" /></button>;
  };
  const listRows = listGroups.flatMap((group) => [...(group.showHeader ? [<header className="catalog-group-heading" key={`group:${group.key}`}>{groupHeadingContent(group.title, group.key)}</header>] : []), ...group.items.map((photo) => <div className={`catalog-list-row${selection.selectedIds.has(photo.id) ? ' is-selected' : ''}${focusedKey === catalogCardKey(photo) ? ' is-focused' : ''}`} style={listStyle} role="option" aria-selected={selection.selectedIds.has(photo.id)} tabIndex={0} key={catalogCardKey(photo)} data-card-key={catalogCardKey(photo)} data-asset-id={photo.id} data-label-color={photo.labelColor ?? undefined} aria-description={photo.labelColor ? `${photoColorName(photo.labelColor)}标签` : undefined} draggable={!props.isDemo} onMouseDown={rememberPhotoMouseDown} onDragStart={(event) => dragDisplayed(event, photo)} onClick={(event) => selectPhoto(photo, event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : 'replace')} onKeyDown={(event) => { if (event.key === 'Enter') openCatalogViewer(photo.id, photo); }} onContextMenu={(event) => { focusedCard.current = photo; props.onOpenPhotoContextMenu?.(event, photo); }} onDoubleClick={() => { selectPhoto(photo, 'replace'); openCatalogViewer(photo.id, photo); }}>
    {selectButton(photo)}{columns.map((column) => <span className={`catalog-list-cell catalog-list-cell-${column.id}`} key={column.id}>{field(photo, column.id)}</span>)}
  </div>)]);
  return (
    <>
      <main className="catalog-main" data-loaded-count={props.availablePhotos.length}>
        <header className="catalog-toolbar">
          <PhotoFilterBar scope="图库" search={props.filterSearch} setSearch={props.onSearchChange} mediaType={props.photoFilters.mediaType} setMediaType={(value) => setFilter('mediaType', value)} minimumRating={minimumRating} setMinimumRating={(value) => setFilter('minimumRating', value)} ratingOperator={ratingOperator} setRatingOperator={(value) => setFilter('ratingOperator', value)} flags={flags} setFlags={(value) => setFilter('flags', value)} colors={colors} setColors={(value) => setFilter('colors', value)} onlyFavorites={false} setOnlyFavorites={props.onFavoriteOnlyChange} favoriteOnly={props.favoriteOnly} onFavoriteOnlyChange={props.onFavoriteOnlyChange} renderTools={(filterTools) => <CatalogBrowseControls value={props.photoFilters} onChange={(next) => props.onPhotoFiltersChange((current) => ({ ...current, ...next }))} pending={Math.max(missingDetails.length, social.error ? 0 : social.missing.size) + (needsDetails ? Math.max(0, props.totalCount - props.availablePhotos.length) : 0)} total={props.totalCount} grouping={props.relationGroupingStatus && props.retryRelationGrouping ? { ...props.relationGroupingStatus, retry: props.retryRelationGrouping } : groupBySocial && social.error ? { scanned: 0, matching: false, error: '无法读取社媒链接', retry: social.retry } : undefined} tools={{
            ...filterTools,
            title: <strong className="catalog-toolbar-title" title={defaultGroupTitle}>{defaultGroupTitle}</strong>,
            count: <span className="catalog-toolbar-count" title={props.catalogCountPending ? '正在计算当前集合的精确数量' : '当前集合的文件数量'}>{props.catalogCountPending ? `已加载 ${props.availablePhotos.length} 张` : `${props.totalCount} 张`}</span>,
            workflow: !props.isDemo && <FileWorkflowControl scope={{ folderId: props.selectedFolderId, albumId: props.selectedAlbumId }} folders={props.catalogFolders} scopeName={collectionTitle(props)} />,
            version: !props.isDemo && <VersionTargetSelect stages={versionStages} value={versionTarget} onChange={saveVersionTarget} label="图库流程版本" rawAvailable={rawAvailable} />,
            view: <div className="catalog-view-switcher" role="group" aria-label="图库视图">
              {([{ mode: 'list', label: '列表视图', icon: ListFilter }, { mode: 'grid', label: '网格视图', icon: Grid2X2 }, { mode: 'masonry', label: '瀑布流视图', icon: PanelsTopLeft }, { mode: 'justified', label: '等高瀑布流', icon: Rows3 }] as const).map(({ mode, label, icon: Icon }) => <button key={mode} className={viewMode === mode ? 'is-active' : ''} type="button" aria-label={label} title={label} aria-pressed={viewMode === mode} onClick={() => changeViewMode(mode)}><Icon size={14} /></button>)}
            </div>,
            sort: <div className="sort-control"><select aria-label="图库排序" value={props.sortBy} onChange={(event) => props.onSortByChange(event.target.value as CatalogSort)}><option value="modifiedAt">修改时间</option><option value="fileName">文件名</option><option value="rating">评分</option></select><button type="button" aria-label={`图库排序：${(props.sortDirection ?? (props.sortBy === 'fileName' ? 'asc' : 'desc')) === 'asc' ? '正序' : '逆序'}，点击切换`} title="切换排序方向" onClick={() => props.onSortDirectionChange((props.sortDirection ?? (props.sortBy === 'fileName' ? 'asc' : 'desc')) === 'asc' ? 'desc' : 'asc')}>{(props.sortDirection ?? (props.sortBy === 'fileName' ? 'asc' : 'desc')) === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}</button></div>
          }} />} />
          {props.catalogImportProcessed !== null
            ? <span className="catalog-group-loading" role="status"><LoaderCircle size={12} />正在索引文件 · {props.catalogImportProcessed.toLocaleString()} 个</span>
            : props.catalogWorkflowPending && <span className="catalog-group-loading" role="status"><LoaderCircle size={12} />正在匹配流程</span>}
        </header>
        {props.availablePhotos.length === 0 ? (
          <section className="catalog-empty">
            {dimensionIndexTask && !filtered ? dimensionIndexTask.status === 'paused' ? <Pause className="catalog-indexing-icon" size={30} /> : <LoaderCircle className="catalog-indexing-icon" size={30} /> : props.catalogFolders.length === 0 ? <FolderOpen size={34} /> : <Search size={34} />}
            <h2>{dimensionIndexTask && !filtered ? dimensionIndexTask.status === 'paused' ? '照片尺寸索引已暂停' : '正在索引照片尺寸' : filtered ? '没有匹配的照片' : props.catalogFolders.length === 0 ? '添加照片文件夹' : '此集合为空'}</h2>
            <p>{dimensionIndexTask && !filtered ? `${dimensionIndexTask.processed.toLocaleString()} / ${(dimensionIndexTask.total ?? 0).toLocaleString()} 张` : props.catalogFolders.length === 0 ? '不会复制或修改原图，只建立本地索引。' : '请选择其他目录或调整筛选条件。'}</p>
            {props.catalogFolders.length === 0 && <button className="primary-action compact" type="button" onClick={() => void props.onImportFolders()}><Plus size={14} />选择文件夹</button>}
          </section>
        ) : viewMode === 'list' ? (
          <section className={`catalog-list-view${listWindow ? ' is-windowed' : ''}`} role="listbox" aria-multiselectable="true" ref={gridRef} tabIndex={0} onWheel={handleCatalogWheel} onPointerDown={() => { scrollRestore.current = null; scrollRestoredKey.current = scrollKey; }} onScroll={handleCatalogScroll} onKeyDown={handleListKeyDown} aria-label="图库列表视图"><div className="catalog-list-header" style={listStyle} onContextMenu={(event) => { event.preventDefault(); setColumnMenu({ x: event.clientX, y: event.clientY }); }}><input className="catalog-list-select" type="checkbox" aria-label="全选当前列表" title="全选当前列表" checked={allVisibleSelected} ref={(element) => { if (element) element.indeterminate = someVisibleSelected && !allVisibleSelected; }} onChange={() => setSelection(allVisibleSelected ? { selectedIds: new Set(), anchorId: null, focusId: null } : selectAll(orderedIds))} />{columns.map((column) => <span key={column.id}>{column.label}</span>)}</div>{listWindow && <div aria-hidden="true" style={{ height: listWindow.before }} />}{listRows}{listWindow && <div aria-hidden="true" style={{ height: listWindow.after }} />}{props.hasMore && <button className="catalog-load-more" type="button" disabled={props.loadingMore} onClick={props.onLoadMore}>{props.loadingMore ? '加载中…' : '加载更多'}</button>}</section>
        ) : (
          <section className={`catalog-grid${viewMode === 'masonry' ? ' catalog-masonry' : ''}${viewMode === 'justified' ? ' catalog-justified' : ''}${grouped ? ' is-grouped' : ''}${gridWindow || groupedGridWindow || justifiedWindow || masonryWindow ? ' is-windowed' : ''}${catalogLayoutReady ? '' : ' is-layout-pending'}${initialAspectPending ? ' is-initial-layout-pending' : ''}`} style={{ '--thumbnail-size': `${thumbnailSize}px`, '--thumbnail-height': `${Math.round(thumbnailSize * 112 / 155)}px`, '--virtual-row-height': `${gridRowHeight}px` } as React.CSSProperties} role="listbox" aria-label="图库照片" aria-multiselectable="true" aria-busy={!catalogLayoutReady} data-loaded-count={props.availablePhotos.length} ref={gridRef} tabIndex={0} onWheel={handleCatalogWheel} onScroll={handleCatalogScroll} onPointerDown={(event) => {
            scrollRestore.current = null; scrollRestoredKey.current = scrollKey;
            if (event.button !== 0 || (event.target !== event.currentTarget && !(event.target instanceof Element && event.target.classList.contains('catalog-group-grid')))) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            marqueeOriginRef.current = { x: event.clientX, y: event.clientY, additive: event.metaKey || event.ctrlKey || event.shiftKey, initialIds: new Set(selection.selectedIds) };
            setMarquee({ left: event.clientX, top: event.clientY, width: 0, height: 0 });
            if (!(event.metaKey || event.ctrlKey || event.shiftKey)) setSelection({ selectedIds: new Set(), anchorId: null, focusId: null });
          }} onPointerMove={(event) => {
            const origin = marqueeOriginRef.current;
            if (!origin) return;
            const left = Math.min(origin.x, event.clientX);
            const top = Math.min(origin.y, event.clientY);
            const right = Math.max(origin.x, event.clientX);
            const bottom = Math.max(origin.y, event.clientY);
            const hits = [...event.currentTarget.querySelectorAll<HTMLElement>('.catalog-card')].filter((card) => {
              const rect = card.getBoundingClientRect();
              return rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top;
            });
            const hitIds = hits.flatMap((card) => card.dataset.assetId ? [card.dataset.assetId] : []);
            if (groupBySocial && hits.length) {
              rangeAnchor.current = cardFromTarget(hits[0]!) ?? null;
              focusedCard.current = cardFromTarget(hits.at(-1)!) ?? null;
            }
            const selectedIds = new Set(origin.additive ? origin.initialIds : []);
            hitIds.forEach((id) => selectedIds.add(id));
            const focusId = hitIds.at(-1) ?? (origin.additive ? selection.focusId : null);
            setSelection({ selectedIds, anchorId: hitIds[0] ?? (origin.additive ? selection.anchorId : null), focusId });
            if (focusId) props.onSelectedAssetChange(focusId);
            setMarquee({ left, top, width: right - left, height: bottom - top });
          }} onPointerUp={(event) => {
            marqueeOriginRef.current = null;
            setMarquee(null);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }} onPointerCancel={() => { marqueeOriginRef.current = null; setMarquee(null); }} onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
              event.preventDefault();
              setSelection(selectAll(orderedIds));
            }
            if (event.key === 'Enter') {
              const photo = cardFromTarget(event.target) ?? selectedPhoto;
              if (photo) { event.preventDefault(); openCatalogViewer(photo.id, photo); }
            }
            moveGridFocus(event);
          }}>
            {gridWindow && gridWindow.startRow > 0 && <div className="catalog-grid-spacer" aria-hidden="true" style={{ height: gridWindow.startRow * gridRowStride - 10 }} />}
            {groupedGridWindow && groupedGridWindow.before > 0 && <div className="catalog-grid-spacer" aria-hidden="true" style={{ height: groupedGridWindow.before - 10 }} />}
            {justifiedWindow && <div className="catalog-grid-spacer" aria-hidden="true" style={{ height: justifiedWindow.height }} />}
            {justifiedWindow?.headings.map((heading) => <header className={`catalog-photo-group catalog-group-heading${heading.key === photoGroups[0]?.key ? ' is-first-group' : ''}`} key={`group:${heading.key}`} style={{ top: heading.top, left: 16, right: 16 }}>{groupHeadingContent(heading.title, heading.key)}</header>)}
            {masonryWindow && <div className="catalog-grid-spacer" aria-hidden="true" style={{ height: masonryLayout!.height }} />}
            {masonryWindow?.headings.map((heading) => <header className={`catalog-photo-group catalog-group-heading${heading.key === photoGroups[0]?.key ? ' is-first-group' : ''}`} key={`group:${heading.key}`} style={{ top: heading.top, left: 16, right: 16 }}>{groupHeadingContent(heading.title, heading.key)}</header>)}
            {gridVisibleGroups.flatMap((group, groupIndex) => {
              const cards = group.items.map((photo) => {
                const preview = previewPhoto(photo);
                const cardKey = catalogCardKey(photo);
                const justifiedSize = justifiedSizes[cardKey];
                return <button className={`catalog-card${selection.selectedIds.has(photo.id) ? ' is-selected' : ''}${selection.selectedIds.size > 1 && selection.selectedIds.has(photo.id) ? ' is-multi-selected' : ''}${focusedKey === catalogCardKey(photo) ? ' is-focused' : ''}${photo.offline ? ' is-offline' : ''}`} style={masonryWindow ? masonryLayout!.positions.get(cardKey) : viewMode === 'justified' && justifiedSize ? { width: justifiedSize.width, '--thumbnail-height': `${justifiedSize.height}px` } as React.CSSProperties : undefined} type="button" role="option" aria-selected={selection.selectedIds.has(photo.id)} aria-grabbed={selection.selectedIds.has(photo.id)} data-asset-id={photo.id} data-index-width={preview.width ?? undefined} data-index-height={preview.height ?? undefined} data-label-color={photo.labelColor ?? undefined} aria-description={photo.labelColor ? `${photoColorName(photo.labelColor)}标签` : undefined} draggable key={cardKey} data-card-key={cardKey} onMouseDown={rememberPhotoMouseDown} onDragStart={(event) => dragDisplayed(event, photo)} onContextMenu={(event) => { focusedCard.current = photo; props.onOpenPhotoContextMenu?.(event, photo); }} onClick={(event) => selectPhoto(photo, event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : 'replace')} onDoubleClick={() => { if (!selection.selectedIds.has(photo.id)) selectPhoto(photo, 'replace'); openCatalogViewer(photo.id, photo); }}>
              <span className="catalog-card-image"><span className="raw-placeholder"><Image size={25} /><small>{photo.format}</small></span>{preview.thumbnailSrc || preview.src ? <GalleryThumbnail key={preview.thumbnailSrc ?? preview.src} src={preview.thumbnailSrc ?? preview.src} previewSrc={preview.src} eager={eagerCatalogIds.has(photo.id)} /> : null}{mediaTypeForFormat(photo.format) === 'video' && <VideoHoverPreview assetId={photo.id} />}{photo.liveMotionUrl && <span className="catalog-media-badge is-live" title="实况照片" aria-label="实况照片"><Sparkles size={12} /></span>}{mediaTypeForFormat(photo.format) === 'video' && <VideoDurationBadge assetId={photo.id} modifiedAt={photo.modifiedAt} sizeBytes={photo.sizeBytes} />}{generatedCount(photo.id) > 0 && <span className="catalog-generation-count" title={`${generatedCount(photo.id)} 张 AI 生成图`} aria-label={`${generatedCount(photo.id)} 张 AI 生成图`}><Sparkles size={11} />{generatedCount(photo.id)}</span>}{selection.selectedIds.size > 1 && selection.selectedIds.has(photo.id) && <span className="selection-check"><Check size={12} /></span>}{!props.isDemo && <PhotoDevelopBadge id={photo.id} />}{photo.offline && <i className="offline-badge">离线</i>}</span>
              <span className="catalog-photo-badges"><PhotoFlag photo={photo} /></span>
              <span className="catalog-card-meta"><strong title={photo.fileName}>{photo.fileName}</strong>{photo.rating > 0 && <span className="catalog-card-rating" aria-label={`${photo.rating} 星`}>{Array.from({ length: photo.rating }, (_, index) => <Star key={index} size={10} fill="currentColor" />)}</span>}{photo.workflow && <small title={`${photo.workflow.name} · 按规则关联`}>{photo.workflow.members.length} 版本</small>}{photo.workflowConflict && <small title="多条流程规则同时匹配，已保留独立显示">规则冲突</small>}</span>
            </button>;
              });
              // Keep cards under the same parent so grouping preserves decoded images and focus.
              return justifiedWindow ? [<div className="catalog-justified-row" key={group.key} style={{ top: justifiedWindow.rows[groupIndex]!.top + 8, left: 16, right: 16, height: justifiedWindow.rows[groupIndex]!.height }}>{cards}</div>]
                : group.showHeader ? [<header className={`catalog-photo-group catalog-group-heading${group.key === photoGroups[0]?.key ? ' is-first-group' : ''}`} key={`group:${group.key}`}>{groupHeadingContent(group.title, group.key)}</header>, ...cards] : cards;
            })}
            {gridWindow && gridWindow.endRow * gridColumns < props.availablePhotos.length && <div className="catalog-grid-spacer" aria-hidden="true" style={{ height: (Math.ceil(props.availablePhotos.length / gridColumns) - gridWindow.endRow) * gridRowStride - 10 }} />}
            {groupedGridWindow && groupedGridWindow.after > 10 && <div className="catalog-grid-spacer" aria-hidden="true" style={{ height: groupedGridWindow.after - 10 }} />}
            {props.hasMore && <button className="catalog-load-more" type="button" disabled={props.loadingMore} onClick={props.onLoadMore}>{props.loadingMore ? '加载中…' : '加载更多'}</button>}
            {marquee && <span className="selection-marquee" style={marquee} aria-hidden="true" />}
          </section>
        )}
      </main>
      {columnMenu && <div className="folder-context-menu catalog-column-menu" role="menu" aria-label="显示字段" style={{ left: Math.max(8, Math.min(columnMenu.x, window.innerWidth - 220)), top: Math.max(8, Math.min(columnMenu.y, window.innerHeight - 280)) }} onPointerDown={(event) => event.stopPropagation()}>
        {catalogColumns.map((column) => <button type="button" role="menuitemcheckbox" aria-checked={visibleColumns.includes(column.id)} disabled={column.id === 'name'} key={column.id} onClick={() => {
          const next = visibleColumns.includes(column.id) ? visibleColumns.filter((id) => id !== column.id) : [...visibleColumns, column.id];
          setVisibleColumns(next);
          try { localStorage.setItem('photoallisai.catalog-columns', JSON.stringify(next)); } catch { /* restricted storage */ }
        }}><span className="catalog-column-check">{visibleColumns.includes(column.id) && <Check size={14} />}</span>{column.label}</button>)}
      </div>}
    </>
  );
}

type PopulatedLibraryWorkspaceProps = LibraryWorkspaceProps;

function PopulatedLibraryWorkspace(props: PopulatedLibraryWorkspaceProps): React.JSX.Element {
  const {
    view,
    availablePhotos,
    catalogFolders,
    catalogAlbums,
    catalogSmartCollections,
    exportPresets,
    isDemo,
    selectedFolderId,
    selectedAlbumId,
    selectedSmartCollection,
    totalCount,
    favoriteOnly,
    onFavoriteOnlyChange,
    sortBy,
    onSortByChange,
    hasMore,
    loadingMore,
    onLoadMore,
    searchQuery,
    selectedAssetId,
    onSelectedAssetChange,
    selection,
    onSelectionChange,
    onRefreshCatalog,
    onAddAssetsToAgent,
    onStartSmartAnalysis,
    onAddAssetsToBatch
  } = props;
  const [viewerToolbarHost, setViewerToolbarHost] = useState<HTMLDivElement | null>(null);
  const [filmstripVersionTarget, setFilmstripVersionTarget] = useState<string | undefined>(props.initialVersionTarget);
  const [filmstripVisibleIds, setFilmstripVisibleIds] = useState<string[] | null>(null);
  const [operationNotice, setOperationNotice] = useTransientNotice();
  const [viewerLayout, setViewerLayout] = useViewerLayout();
  const initialSelectedId = availablePhotos.some((photo) => photo.id === selectedAssetId)
    ? selectedAssetId!
    : availablePhotos[0]!.id;
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const setSelection = onSelectionChange;
  const [visionProfiles, setVisionProfiles] = useState<ProviderProfile[]>([]);
  const [generationProfiles, setGenerationProfiles] = useState<ProviderProfile[]>([]);
  const [generationStorageMode, setGenerationStorageMode] = useState<AppSettings['generationStorageMode']>('managed');
  const [templateItems, setTemplateItems] = useState<PromptTemplate[]>([]);
  const [analysisRevision, setAnalysisRevision] = useState<AnalysisRevision>();
  const [analysisAssetId, setAnalysisAssetId] = useState<string | null>(null);
  const [generationResults, setGenerationResults] = useState<GenerationResult[]>([]);
  const [generationAssetId, setGenerationAssetId] = useState<string | null>(null);
  const [pairedRaw, setPairedRaw] = useState<{ previewId: string; photo: Photo } | null>(null);
  const [pairedPreview, setPairedPreview] = useState<{ rawId: string; photo: Photo } | null>(null);
  const [filmstripRawCompanions, setFilmstripRawCompanions] = useState<Record<string, Photo>>({});
  useEffect(() => {
    if (isDemo || filmstripVersionTarget !== 'raw') return;
    let active = true;
    void (async () => {
      const photos = availablePhotos.filter((photo) => !isRawPhoto(photo) && !photo.workflow?.members.some((member) => isRawPhoto(member.asset) && !member.asset.offline));
      const next: Record<string, Photo> = {};
      for (let offset = 0; offset < photos.length; offset += 100) {
        const companions = await resolvedRawCompanions(photos.slice(offset, offset + 100).map((photo) => photo.id));
        if (!active) return;
        Object.assign(next, companions);
      }
      if (active) setFilmstripRawCompanions(next);
    })().catch(() => undefined);
    return () => { active = false; };
  }, [isDemo, filmstripVersionTarget, availablePhotos]);
  const [taskItems, setTaskItems] = useState<PersistedTask[]>([]);
  const [tagEditorOpen, setTagEditorOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [moveDialogOpen, setMoveDialogOpen] = useState(false);
  const [folderAction, setFolderAction] = useState<'move' | 'copy'>('move');
  const [moveTargetFolderId, setMoveTargetFolderId] = useState('');
  const [moveBusy, setMoveBusy] = useState(false);
  const [companionPreview, setCompanionPreview] = useState<CatalogCompanionPreview>({ files: [], totalBytes: 0 });
  const [includeCompanions, setIncludeCompanions] = useState(false);
  const [folderOperationPairs, setFolderOperationPairs] = useState(false);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [batchRenameDialogOpen, setBatchRenameDialogOpen] = useState(false);
  const [batchRenamePrefix, setBatchRenamePrefix] = useState('照片');
  const [removalMode, setRemovalMode] = useState<'remove' | 'trash' | null>(null);
  const [removalBusy, setRemovalBusy] = useState(false);
  const [albumTargetId, setAlbumTargetId] = useState('');
  const [photoContextMenu, setPhotoContextMenu] = useState<{ x: number; y: number; filmstrip?: FilmstripMenuOptions | undefined; resultId?: string | null | undefined } | null>(null);
  const [selectedExportPresetId, setSelectedExportPresetId] = useState<string | null>(exportPresets[0]?.id ?? null);
  const [exportSelectionMode, setExportSelectionMode] = useState<ExportSelectionMode>('preferred-or-latest');
  const [trackedExport, setTrackedExport] = useState<{ taskId: string; notice: string; surface: 'viewer' | 'operation' } | null>(null);
  const trackedExportTaskId = trackedExport?.taskId ?? null;
  const trackedExportSurface = trackedExport?.surface ?? null;
  const selected = availablePhotos.find((photo) => photo.id === selectedAssetId) ?? availablePhotos.find((photo) => photo.id === selectedId) ?? availablePhotos[0]!;
  const navigationId = useRef(selected.id);
  const { navigationKey, noteNavigation, coalesceNavigation } = useViewerNavigationKeys();
  useLayoutEffect(() => { navigationId.current = selected.id; }, [selected.id]);
  const currentAnalysisRevision = analysisAssetId === selected.id ? analysisRevision : undefined;
  const currentGenerationResults = generationAssetId === selected.id ? generationResults
    : props.resultSequence?.filter((result) => result.assetId === selected.id) ?? [];
  const orderedIds = useMemo(() => {
    const ids = availablePhotos.map((photo) => photo.id);
    if (view !== 'viewer' || !filmstripVisibleIds) return ids;
    const visible = new Set(filmstripVisibleIds);
    return ids.filter((id) => visible.has(id));
  }, [availablePhotos, filmstripVisibleIds, view]);
  const viewerDirection = useRef<-1 | 1>(1);
  const nextImageSource = useMemo(() => {
    if (view !== 'viewer' || filmstripVersionTarget === 'raw') return undefined;
    const index = orderedIds.indexOf(selected.id);
    if (index < 0) return undefined;
    const nextId = orderedIds[index + viewerDirection.current] ?? orderedIds[index - viewerDirection.current];
    const next = availablePhotos.find((photo) => photo.id === nextId);
    // Keep just one speculative decode in memory, and skip very large images.
    if (!next || next.offline || !next.originalSrc || (next.sizeBytes ?? Infinity) > 12 * 1024 * 1024
      || (next.width ?? Infinity) * (next.height ?? Infinity) > 25_000_000) return undefined;
    return next.originalSrc;
  }, [availablePhotos, filmstripVersionTarget, orderedIds, selected.id, view]);
  const collectionName = selectedFolderId
    ? catalogFolders.find((folder) => folder.id === selectedFolderId)?.name ?? '文件夹'
    : selectedAlbumId
      ? catalogAlbums.find((album) => album.id === selectedAlbumId)?.name ?? '相册'
      : selectedSmartCollection
        ? catalogSmartCollections.find((item) => item.id === selectedSmartCollection)?.name ?? '智能集合'
        : isDemo ? '2026 人像作品' : searchQuery ? `搜索：${searchQuery}` : '所有照片';

  useEffect(() => {
    const showNotice = (event: Event) => setOperationNotice((event as CustomEvent<string>).detail);
    window.addEventListener(OPERATION_NOTICE_EVENT, showNotice);
    return () => window.removeEventListener(OPERATION_NOTICE_EVENT, showNotice);
  }, [setOperationNotice]);

  useEffect(() => {
    if (availablePhotos.some((photo) => photo.id === selectedAssetId)) return;
    if (availablePhotos.some((photo) => photo.id === selectedId)) { onSelectedAssetChange(selectedId); return; }
    const first = availablePhotos[0];
    if (!first) return;
    setSelectedId(first.id);
    onSelectedAssetChange(first.id);
    setSelection({ selectedIds: new Set([first.id]), anchorId: first.id, focusId: first.id, automatic: true });
  }, [availablePhotos, onSelectedAssetChange, selectedAssetId, selectedId, setSelection]);

  useEffect(() => {
    if (selectedExportPresetId && exportPresets.some((preset) => preset.id === selectedExportPresetId)) return;
    setSelectedExportPresetId(exportPresets[0]?.id ?? null);
  }, [exportPresets, selectedExportPresetId]);

  const editSelection = useMemo(() => selection.selectedIds.size ? [...selection.selectedIds] : [selected.id], [selection.selectedIds, selected.id]);
  const [importEditLocked, setImportEditLocked] = useState(false);
  useEffect(() => {
    if (isDemo || props.active === false) return;
    let request = 0;
    const refresh = () => {
      const token = ++request;
      void window.desktopApi.isCatalogEditLocked(editSelection).then((locked) => {
        if (token === request) setImportEditLocked(locked);
      }).catch(() => undefined);
    };
    const unsubscribe = window.desktopApi.onCatalogImportLockChanged(refresh);
    refresh();
    return () => { request++; unsubscribe(); };
  }, [editSelection, isDemo, props.active]);
  const importEditMessage = '此照片正在导入，完成后可编辑。';

  const { active: viewerActive, resultSequence, initialResultId, onSelectViewerResult } = props;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (viewerActive === false) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const viewerRoot = target.closest('.library-main, .inline-photo-viewer, .quick-photo-viewer');
      const inViewer = view === 'viewer' && Boolean(viewerRoot);
      if (inViewer && mediaTypeForFormat(selected.format) === 'video' && event.code === 'Space'
        && !event.metaKey && !event.ctrlKey && !event.altKey
        && target.closest('.filmstrip, .viewer-video-player')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) {
          const root = target.closest('.library-main, .inline-photo-viewer, .quick-photo-viewer') ?? document;
          const video = root.querySelector<HTMLVideoElement>('.viewer-video-player');
          if (video?.paused) void video.play().catch(() => undefined);
          else video?.pause();
        }
        return;
      }
      const configured = loadShortcutMap();
      const previousPressed = shortcutMatches(event, configured.previousPhoto);
      const nextPressed = shortcutMatches(event, configured.nextPhoto);
      const navigationShortcut = previousPressed || nextPressed;
      const videoSliderNavigation = inViewer && navigationShortcut && isViewerVideoSlider(target);
      if (shortcutBlocked(event, navigationShortcut, videoSliderNavigation)) return;
      const continuingNavigation = event.repeat && target === document.body && navigationKey.current === (event.code || event.key) && (previousPressed || nextPressed);
      const inKeyboardScope = view === 'viewer'
        ? inViewer || continuingNavigation
        : Boolean(target.closest('.filmstrip, .catalog-grid, .catalog-list-view'));
      if ((!videoSliderNavigation && target.closest('input, textarea, select, [contenteditable="true"]')) || (target.closest('video') && !inViewer) || !inKeyboardScope) return;
      if (shortcutMatches(event, configured.selectAll)) {
        if (!target.closest('.filmstrip, .catalog-grid, .catalog-list-view')) return;
        event.preventDefault();
        setSelection(selectAll(orderedIds));
      } else if (!isDemo && !importEditLocked && shortcutMatches(event, configured.setPicked)) {
        event.preventDefault();
        const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
        void window.desktopApi.updateCatalogMetadata({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), flag: 'picked' });
      } else if (!isDemo && !importEditLocked && shortcutMatches(event, configured.setRejected)) {
        event.preventDefault();
        const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
        void window.desktopApi.updateCatalogMetadata({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), flag: 'rejected' });
      } else if (!isDemo && !importEditLocked && shortcutMatches(event, configured.clearFlag)) {
        event.preventDefault();
        const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
        void window.desktopApi.updateCatalogMetadata({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), flag: 'unflagged' });
      } else if (!isDemo && !importEditLocked && !event.metaKey && !event.ctrlKey && !event.altKey && /^[6-9]$/.test(event.key)) {
        // Color labels retain Lightroom's conventional 6-9 shortcuts.
        const colors = ['red', 'yellow', 'green', 'blue'] as const;
        const color = colors[Number(event.key) - 6]!;
        event.preventDefault();
        const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
        void window.desktopApi.updateCatalogMetadata({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), labelColor: color });
      } else if (!isDemo && !importEditLocked) {
        const rating = ([0, 1, 2, 3, 4, 5] as const).find((value) => shortcutMatches(event, configured[`rate${value}`]));
        if (rating === undefined) {
          // Continue to viewer navigation handling below.
        } else {
          event.preventDefault();
          const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
          void window.desktopApi.updateCatalogMetadata({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), rating });
        }
      }
      if (!isDemo && !importEditLocked && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey && /^[0-5]$/.test(event.key)) {
        const target = event.target;
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
        event.preventDefault();
        const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
        void window.desktopApi.updateCatalogMetadata({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), rating: Number(event.key) });
      } else if (view === 'viewer' && (previousPressed || nextPressed)) {
        if (!videoSliderNavigation && target.closest('[role="slider"]')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        noteNavigation(event);
        // A virtualized thumbnail can unmount as the strip follows the selection.
        if (target.closest('.filmstrip')) viewerRoot?.querySelector<HTMLElement>('.canvas-wrap')?.focus({ preventScroll: true });
        if (resultSequence?.length) {
          const index = resultSequence.findIndex((result) => result.id === initialResultId);
          const next = resultSequence[clamp(index + (previousPressed ? -1 : 1), 0, resultSequence.length - 1)];
          if (next) onSelectViewerResult?.(next);
          return;
        }
        viewerDirection.current = previousPressed ? -1 : 1;
        const currentIndex = orderedIds.indexOf(navigationId.current);
        const nextId = orderedIds[clamp(currentIndex < 0 ? (previousPressed ? orderedIds.length - 1 : 0) : currentIndex + (previousPressed ? -1 : 1), 0, orderedIds.length - 1)];
        const nextPhoto = availablePhotos.find((photo) => photo.id === nextId);
        if (!nextPhoto || nextPhoto.id === navigationId.current) {
          if (view === 'viewer') props.onNavigateViewerBoundary?.(previousPressed ? -1 : 1);
          return;
        }
        navigationId.current = nextPhoto.id;
        setSelectedId(nextPhoto.id);
        onSelectedAssetChange(nextPhoto.id);
        setSelection((current) => updateSelection(current, orderedIds, nextPhoto.id, event.shiftKey ? 'range' : 'replace'));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [viewerActive, resultSequence, initialResultId, onSelectViewerResult, availablePhotos, isDemo, onRefreshCatalog, onSelectedAssetChange, orderedIds, selected.id, selected.format, selection.selectedIds, setSelection, view, importEditLocked, props.photoFilters.groupingMode, navigationKey, noteNavigation]);

  useEffect(() => {
    if (isDemo) return;
    void Promise.all([window.desktopApi.listProviderProfiles(), window.desktopApi.listPromptTemplates(), window.desktopApi.getAppSettings()]).then(([profiles, savedTemplates, settings]) => {
      setVisionProfiles(profiles.filter((profile) => profile.purpose === 'vision' && profile.enabled));
      setGenerationProfiles(profiles.filter((profile) => profile.purpose === 'generation' && profile.enabled));
      setTemplateItems(savedTemplates);
      setGenerationStorageMode(settings.generationStorageMode);
    });
  }, [isDemo]);

  useEffect(() => {
    if (isDemo || !trackedExportTaskId || !trackedExportSurface) return;
    let active = true;
    let timer: number | undefined;
    const refresh = async () => {
      try {
        const task = await window.desktopApi.getTask(trackedExportTaskId);
        if (!active) return;
        if (!task) {
          setTrackedExport((current) => current?.taskId === trackedExportTaskId
            ? { ...current, notice: '无法读取导出任务状态。' }
            : current);
          return;
        }
        let notice: string | null = null;
        const succeeded = typeof task.result?.succeeded === 'number' ? task.result.succeeded : 0;
        const failed = typeof task.result?.failed === 'number' ? task.result.failed : 0;
        if (task.status === 'completed') {
          notice = failed > 0 ? `已导出 ${succeeded} 个文件，${failed} 个失败` : `已导出 ${succeeded} 个文件`;
        } else if (task.status === 'failed') {
          notice = succeeded > 0
            ? `导出部分完成：成功 ${succeeded} 个，失败 ${failed} 个`
            : '导出失败，请检查目录权限和可用空间。';
        } else if (task.status === 'canceled') {
          notice = '导出已取消';
        }
        if (notice) {
          setTrackedExport((current) => current?.taskId === task.id ? { ...current, notice } : current);
          if (trackedExportSurface === 'operation') setOperationNotice(notice);
          return;
        }
        timer = window.setTimeout(refresh, 500);
      } catch {
        if (active) timer = window.setTimeout(refresh, 1_000);
      }
    };
    void refresh();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [isDemo, setOperationNotice, trackedExportSurface, trackedExportTaskId]);

  useEffect(() => {
    if (isDemo) return;
    let active = true;
    const refresh = () => {
      void window.desktopApi.listAnalysisRevisions(selected.id).then((items) => {
        if (active) {
          setAnalysisRevision(items[0]);
          setAnalysisAssetId(selected.id);
        }
      });
    };
    refresh();
    const interval = window.setInterval(refresh, 2_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [isDemo, selected.id]);

  useEffect(() => {
    if (isDemo) return;
    let active = true;
    let revision = 0;
    const refresh = (changed = false) => {
      const request = ++revision;
      void requestViewerFamily(selected.id, changed).then((items) => {
        if (active && request === revision) {
          setGenerationResults(items);
          setGenerationAssetId(selected.id);
        }
      }).catch(() => { /* Keep the current result until the next refresh. */ });
    };
    refresh();
    const unsubscribe = window.desktopApi.onGenerationResultsChanged(() => refresh(true));
    return () => { active = false; unsubscribe(); };
  }, [isDemo, selected.id]);

  useEffect(() => {
    if (isDemo || isRawPhoto(selected) || selected.workflow?.members.some((member) => isRawPhoto(member.asset) && !member.asset.offline)) {
      return;
    }
    let active = true;
    void resolvedRawCompanions([selected.id]).then((companions) => {
      const companion = companions[selected.id];
      if (active) setPairedRaw(companion ? { previewId: selected.id, photo: companion } : null);
    }).catch(() => { if (active) setPairedRaw(null); });
    return () => { active = false; };
  }, [isDemo, selected]);

  const selectedIsRaw = isRawPhoto(selected);
  useEffect(() => {
    if (isDemo || view !== 'viewer' || !selectedIsRaw) return;
    let active = true;
    void window.desktopApi.resolveCatalogPreviewCompanion(selected.id).then((asset) => {
      if (active) setPairedPreview(asset && !asset.offline && !isRawPhoto(asset) ? { rawId: selected.id, photo: mapCatalogAssets([asset])[0]! } : null);
    }).catch(() => { if (active) setPairedPreview(null); });
    return () => { active = false; };
  }, [isDemo, selected.id, selectedIsRaw, view]);

  useEffect(() => {
    if (isDemo) return;
    let active = true;
    const refresh = () => {
      void window.desktopApi.listTaskPage({ includeBatchMembers: true, limit: 20, cursor: null }).then((page) => {
        if (active) setTaskItems(page.items);
      });
    };
    refresh();
    window.addEventListener(TASKS_CHANGED_EVENT, refresh);
    const interval = window.setInterval(refresh, 1_000);
    return () => { active = false; window.clearInterval(interval); window.removeEventListener(TASKS_CHANGED_EVENT, refresh); };
  }, [isDemo]);

  const selectPhoto = (photo: Photo, intent: SelectionIntent) => {
    setSelectedId(photo.id);
    onSelectedAssetChange(photo.id);
    if (intent === 'replace' && selection.selectedIds.has(photo.id)) {
      setSelection({ ...selection, anchorId: photo.id, focusId: photo.id, automatic: false });
      return;
    }
    setSelection((current) => updateSelection(current, orderedIds, photo.id, intent));
  };

  const openPhotoContextMenu = (event: React.MouseEvent, photo: Photo, forceSingle = false, filmstrip?: FilmstripMenuOptions, resultId?: string | null) => {
    event.preventDefault();
    if (forceSingle || !selection.selectedIds.has(photo.id)) {
      setSelection({ selectedIds: new Set([photo.id]), anchorId: photo.id, focusId: photo.id });
    }
    setSelectedId(photo.id);
    onSelectedAssetChange(photo.id);
    setPhotoContextMenu({ x: event.clientX, y: event.clientY, filmstrip, resultId });
  };

  useEffect(() => {
    if (!photoContextMenu) return;
    const close = () => setPhotoContextMenu(null);
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', closeOnEscape);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('blur', close); window.removeEventListener('keydown', closeOnEscape); };
  }, [photoContextMenu]);

  const syncSelectionXmp = async (direction: 'read' | 'write') => {
    const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    try {
      const report = await window.desktopApi.syncCatalogXmp({ direction, assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode) });
      setOperationNotice(direction === 'read'
        ? `读取 XMP 完成：更新 ${report.updated} 项，跳过 ${report.skipped} 项，失败 ${report.failed} 项。`
        : `保存 XMP 完成：写入 ${report.updated} 个 RAW 旁车文件，跳过 ${report.skipped} 项，失败 ${report.failed} 项。`);
    } catch { setOperationNotice('XMP 元数据操作失败，请检查文件权限或磁盘连接。'); }
  };
  const refreshSelectionCache = async () => {
    const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    try {
      const report = await window.desktopApi.refreshCatalogCache({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode) });
      setOperationNotice(`已处理 ${report.processed} 项，失败 ${report.failed} 项。缩略图与文件尺寸等信息已重新读取。`);
    } catch { setOperationNotice('更新缓存失败，请检查文件权限或磁盘连接。'); }
  };

  const analyzeSelection = useCallback(async () => {
    if (importEditLocked) return;
    const profile = visionProfiles[0];
    if (!profile) {
      setOperationNotice('请先在设置中添加并启用视觉分析模型。');
      return;
    }
    const candidates = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    const targetIds = await originalAiAssetIds(candidates, readVersionTarget() === 'raw').catch(() => []);
    if (!targetIds.length) { setOperationNotice('无法读取所选素材的原始输入。'); return; }
    const batchId = crypto.randomUUID();
    await Promise.all(targetIds.map((assetId) => window.desktopApi.enqueueTask({
      kind: 'analysis',
      assetId,
      payload: { providerProfileId: profile.id, mode: 'full', batchId, locale: getLocale() }
    })));
    setOperationNotice(`已将 ${targetIds.length} 个素材加入分析队列。`);
  }, [selected.id, selection.selectedIds, setOperationNotice, visionProfiles, importEditLocked]);

  const rateSelection = async (rating: number) => {
    if (isDemo || importEditLocked) return;
    const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    await window.desktopApi.updateCatalogMetadata({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), rating });
  };

  const setLabelColor = async (labelColor: Photo['labelColor']) => {
    if (isDemo || importEditLocked) return;
    const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    await window.desktopApi.updateCatalogMetadata({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), labelColor });
  };

  const favoriteSelection = async (favorite: boolean) => {
    if (isDemo || importEditLocked) return;
    const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    await window.desktopApi.updateCatalogMetadata({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), favorite });
    setOperationNotice(favorite ? `已收藏 ${assetIds.length} 张照片。` : `已取消收藏 ${assetIds.length} 张照片。`);
  };

  const generateSelection = useCallback(async ({
    providerProfileId,
    template,
    count,
    instruction,
    disabledActionIds
  }: {
    providerProfileId: string;
    template: PromptTemplate | null;
    count: number;
    instruction: string;
    disabledActionIds: Set<string>;
  }): Promise<string> => {
    if (importEditLocked) return importEditMessage;
    const candidates = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    const targetIds = await originalAiAssetIds(candidates, readVersionTarget() === 'raw').catch(() => []);
    if (!targetIds.length) return '无法读取所选素材的原始输入。';
    const batchId = crypto.randomUUID();
    let queued = 0;
    let skipped = 0;
    let filteredSuggestions = 0;
    for (const assetId of targetIds) {
      const revisions = assetId === selected.id && currentAnalysisRevision
        ? [currentAnalysisRevision]
        : await window.desktopApi.listAnalysisRevisions(assetId);
      const revision = revisions[0];
      if (!revision) {
        skipped += 1;
        continue;
      }
      const analysis = {
        ...revision.result,
        generativeActions: revision.result.generativeActions
      };
      const policy = applyRetouchPlanPolicy(analysis, template?.plan, assetId === selected.id ? disabledActionIds : undefined);
      filteredSuggestions += policy.skippedActionIds.length;
      const decision = planTemplateForPhoto(template, revision.result.facts);
      const prepared = prepareTemplateRuleBody(template?.body ?? DEFAULT_GENERATION_TEMPLATE_BODY, template?.plan?.variants, decision);
      if (decision.status !== 'ready' || (template?.plan?.rules?.length && prepared.error)) { skipped += 1; continue; }
      const plan = template?.plan && decision.variant ? { ...template.plan, useTemplateBody: true } : template?.plan;
      const prompt = composeGenerationPrompt({
        templateBody: prepared.body,
        plan,
        analysis: policy.analysis,
        userInstruction: [...decision.instructions, instruction].filter(Boolean).join('\n')
      });
      for (let resultIndex = 1; resultIndex <= count; resultIndex += 1) {
        await window.desktopApi.enqueueTask({
          kind: 'generation',
          assetId,
          payload: {
            providerProfileId,
            batchId,
            prompt,
            templateId: template?.id ?? null,
            templateVersion: template?.version ?? null,
            resultIndex,
            ...(decision.final_params.aspect_ratio ? { aspectRatio: decision.final_params.aspect_ratio } : {}),
            storageMode: generationStorageMode,
            analysisRevisionId: revision.id,
            disabledActionIds: policy.skippedActionIds,
            userInstruction: instruction
          }
        });
        queued += 1;
      }
    }
    window.dispatchEvent(new Event(OPEN_TASK_DRAWER_EVENT));
    return `${skipped > 0
      ? `已加入 ${queued} 个生成任务；${skipped} 张因缺少分析或方案需复核而跳过，可在批量工作区查看。`
      : `已加入 ${queued} 个生成任务。`}${filteredSuggestions ? `方案筛掉了 ${filteredSuggestions} 条不符合条件的分析建议。` : ''}`;
  }, [currentAnalysisRevision, generationStorageMode, selected.id, selection.selectedIds]);

  useEffect(() => {
    const onMenuCommand = (event: Event) => {
      const command = (event as CustomEvent<MenuCommand>).detail;
      if (command === 'analyze-selection') {
        if (props.active === false) return;
        void analyzeSelection();
      } else if (command === 'generate-selection') {
        if (props.active === false) return;
        const profile = generationProfiles[0];
        if (profile) void generateSelection({
          providerProfileId: profile.id,
          template: templateItems[0] ?? null,
          count: 1,
          instruction: '',
          disabledActionIds: new Set()
        }).then(setOperationNotice);
      } else if (command === 'open-task-center') {
        if (props.active === false) return;
        window.dispatchEvent(new Event(OPEN_TASK_DRAWER_EVENT));
      }
    };
    window.addEventListener('photoallisai:menu-command', onMenuCommand);
    return () => window.removeEventListener('photoallisai:menu-command', onMenuCommand);
  }, [props.active, generationProfiles, templateItems, selection.selectedIds, selected.id, analyzeSelection, generateSelection, setOperationNotice]);

  useEffect(() => {
    if (props.active === false) return;
    const counts = taskItems.reduce((result, task) => {
      const terminal = task.status === 'completed' || task.status === 'failed' || task.status === 'canceled';
      result.total += terminal ? 0 : 1;
      result.running ||= task.status === 'preparing' || task.status === 'uploading' || task.status === 'processing' || task.status === 'downloading' || task.status === 'saving';
      return result;
    }, { total: 0, running: false });
    window.desktopApi.updateMenuState({
      activeTab: view === 'viewer' ? 'viewer' : 'library',
      hasSelection: selection.selectedIds.size > 0,
      selectionCount: selection.selectedIds.size,
      hasVisionProvider: visionProfiles.length > 0,
      hasGenerationProvider: generationProfiles.length > 0,
      taskCount: counts.total,
      hasRunningTask: counts.running
    });
  }, [props.active, generationProfiles.length, selection.selectedIds.size, taskItems, view, visionProfiles.length]);

  const exportResults = async (
    resultIds: string[],
    presetId = selectedExportPresetId,
    surface: 'viewer' | 'operation' = 'viewer'
  ): Promise<string> => {
    try {
      const task = await window.desktopApi.exportGenerationResults({ resultIds, presetId });
      if (!task) return '已取消导出';
      window.dispatchEvent(new Event(OPEN_TASK_DRAWER_EVENT));
      const notice = `已将 ${resultIds.length} 个文件加入导出队列`;
      setTrackedExport({ taskId: task.id, notice, surface });
      return notice;
    } catch {
      return '导出失败，请检查目录权限和可用空间。';
    }
  };

  const exportLatestSelection = async () => {
    const targetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    const lists = await Promise.all(targetIds.map((assetId) =>
      assetId === selected.id ? Promise.resolve(currentGenerationResults) : window.desktopApi.listGenerationFamily(assetId)
    ));
    const resultIds = [...new Set(lists.flatMap((items) => pickExportResults(items, exportSelectionMode).map((result) => result.id)))];
    if (resultIds.length === 0) {
      setOperationNotice('所选照片还没有可导出的生成版本。');
      return;
    }
    setOperationNotice(await exportResults(resultIds, selectedExportPresetId, 'operation'));
  };

  const regenerate = async (result: GenerationResult): Promise<string> => {
    await window.desktopApi.enqueueTask({
      kind: 'generation',
      assetId: result.assetId,
      payload: {
        providerProfileId: result.providerProfileId,
        batchId: crypto.randomUUID(),
        prompt: result.prompt,
        templateId: result.templateId,
        templateVersion: result.templateVersion,
        resultIndex: 1,
        storageMode: result.storageMode
      }
    });
    window.dispatchEvent(new Event(OPEN_TASK_DRAWER_EVENT));
    return '已按当前方案加入 1 个生成任务。';
  };

  const reviewResult = async (resultId: string, reviewState: GenerationResult['reviewState']): Promise<void> => {
    try {
      if (reviewState === 'rejected') {
        await window.desktopApi.trashGenerationResult({ resultId });
        setGenerationResults((current) => current.filter((result) => result.id !== resultId));
        props.onRemoveViewerResult?.(resultId);
        setOperationNotice('已拒绝并移入应用回收站。');
        return;
      }
      const updated = await window.desktopApi.updateGenerationResultReview({ resultId, reviewState });
      setGenerationResults((current) => current.map((result) => {
        if (result.id === updated.id) return updated;
        if (reviewState === 'preferred' && result.reviewState === 'preferred') return { ...result, reviewState: 'accepted' };
        return result;
      }));
      setOperationNotice(reviewState === 'preferred' ? '已标记为首选版本。' : reviewState === 'accepted' ? '已接受当前版本。' : '已拒绝当前版本。');
    } catch {
      setOperationNotice('版本状态更新失败，请稍后重试。');
    }
  };

  const addTags = async () => {
    const names = splitTagNames(tagDraft);
    if (names.length === 0) return;
    const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    await window.desktopApi.updateCatalogTags({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode), addTags: names, removeTagIds: [] });
    setTagDraft('');
    setTagEditorOpen(false);
    setOperationNotice(`已为 ${assetIds.length} 张照片添加标签。`);
    await onRefreshCatalog();
  };

  const openFolderDialog = async (action: 'move' | 'copy') => {
    const firstTarget = catalogFolders.find((folder) => folder.id !== selected.folderId);
    const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    setFolderAction(action);
    setMoveTargetFolderId(firstTarget?.id ?? catalogFolders[0]?.id ?? '');
    setIncludeCompanions(false);
    const [settings, preview] = await Promise.all([
      window.desktopApi.getAppSettings().catch(() => undefined),
      window.desktopApi.previewCatalogCompanions(assetIds).catch(() => ({ files: [], totalBytes: 0 }))
    ]);
    const pairs = Boolean(props.photoFilters.groupingMode || settings?.mergeRawPairs);
    setFolderOperationPairs(pairs);
    const files = pairs ? preview.files.filter((file) => file.kind === 'xmp') : preview.files;
    setCompanionPreview({ files, totalBytes: files.reduce((total, file) => total + file.bytes, 0) });
    setMoveDialogOpen(true);
  };

  const executeFolderOperation = async () => {
    if (!moveTargetFolderId || moveBusy || importEditLocked) return;
    const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    setMoveBusy(true);
    try {
      const report = folderAction === 'move'
        ? await window.desktopApi.moveCatalogAssets({ assetIds, targetFolderId: moveTargetFolderId, includeCompanions, mergeRawPairs: folderOperationPairs })
        : await window.desktopApi.copyCatalogAssets({ assetIds, targetFolderId: moveTargetFolderId, includeCompanions, mergeRawPairs: folderOperationPairs });
      if (report.status === 'completed') {
        if ('moved' in report) {
          const renamed = report.files.filter((item) => item.fileName !== item.previousFileName).length;
          setOperationNotice(`已移动 ${report.moved} 个文件${report.skipped ? `，跳过 ${report.skipped} 个` : ''}${renamed ? `，${renamed} 个已自动避让重名` : ''}。`);
        } else {
          setOperationNotice(`已复制 ${report.copied} 个文件。`);
        }
        setMoveDialogOpen(false);
        await onRefreshCatalog();
      } else {
        setOperationNotice(report.rolledBack
          ? `${folderAction === 'move' ? '移动' : '复制'}失败，文件系统已恢复（${report.errorCode ?? '未知错误'}）。`
          : `${folderAction === 'move' ? '移动' : '复制'}失败且未能完整恢复，请记录操作号 ${report.operationId}。`);
      }
    } catch {
      setOperationNotice(`无法开始${folderAction === 'move' ? '移动' : '复制'}，请确认目标文件夹仍然可用。`);
    } finally {
      setMoveBusy(false);
    }
  };

  const openRenameDialog = () => {
    setRenameDraft(selected.fileName);
    setRenameDialogOpen(true);
  };
  useEffect(() => {
    if (props.active === false) return;
    const shortcut = (event: KeyboardEvent) => {
      if (shortcutBlocked(event) || !(event.target instanceof Element)) return;
      const inPhotos = Boolean(event.target.closest('.catalog-grid, .catalog-list-view, .filmstrip, .canvas-wrap'));
      if (!inPhotos || importEditLocked) return;
      const configured = loadShortcutMap();
      const ids = selection.selectedIds.size ? [...selection.selectedIds] : [selected.id];
      if (!isDemo && shortcutMatches(event, configured.toggleFavorite)) {
        event.preventDefault();
        void favoriteSelection(!ids.every((id) => availablePhotos.find((photo) => photo.id === id)?.favorite));
      } else if (!isDemo && shortcutMatches(event, configured.rename)) {
        event.preventDefault();
        if (selection.selectedIds.size > 1) setBatchRenameDialogOpen(true); else openRenameDialog();
      } else if (!isDemo) {
        const ratingAction = ([0, 1, 2, 3, 4, 5] as const).find((rating) => shortcutMatches(event, configured[`rate${rating}`]));
        if (ratingAction !== undefined) {
          event.preventDefault(); void rateSelection(ratingAction);
        } else if (shortcutMatches(event, configured.analyze)) {
          event.preventDefault(); void analyzeSelection();
        } else if (shortcutMatches(event, configured.generate) && generationProfiles[0]) {
          event.preventDefault(); void generateSelection({ providerProfileId: generationProfiles[0].id, template: null, count: 1, instruction: '', disabledActionIds: new Set() });
        } else if (shortcutMatches(event, configured.addToWorkflow)) {
          event.preventDefault(); onAddAssetsToBatch?.(ids);
        }
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [props.active, isDemo, availablePhotos, selection.selectedIds, selected.id, analyzeSelection, generateSelection, generationProfiles, onAddAssetsToBatch, favoriteSelection, rateSelection, importEditLocked]);

  const renameSelected = async () => {
    if (!renameDraft || renameBusy || importEditLocked) return;
    setRenameBusy(true);
    try {
      const report = await window.desktopApi.renameCatalogAsset({ assetId: selected.id, fileName: renameDraft, mergeRawPairs: Boolean(props.photoFilters.groupingMode) });
      if (report.status === 'completed') {
        setOperationNotice(`已重命名为 ${report.fileName}。`);
        setRenameDialogOpen(false);
        await onRefreshCatalog();
      } else {
        setOperationNotice(report.rolledBack
          ? `重命名失败，文件已恢复原名（${report.errorCode ?? '未知错误'}）。`
          : `重命名失败且未能恢复，请记录操作号 ${report.operationId}。`);
      }
    } catch {
      setOperationNotice('无法重命名：请保留原扩展名，并避免重名或系统保留名称。');
    } finally {
      setRenameBusy(false);
    }
  };

  const renameBatch = async () => {
    if (!batchRenamePrefix.trim() || renameBusy || importEditLocked) return;
    const items = [...selection.selectedIds].map((assetId, index) => {
      const photo = availablePhotos.find((item) => item.id === assetId);
      const extension = photo?.fileName.match(/\.[^.]+$/)?.[0] ?? '';
      return { assetId, fileName: `${batchRenamePrefix.trim()}_${String(index + 1).padStart(3, '0')}${extension}`, mergeRawPairs: Boolean(props.photoFilters.groupingMode) };
    });
    if (items.length < 2) return;
    setRenameBusy(true);
    try {
      const report = await window.desktopApi.renameCatalogAssets({ items });
      setOperationNotice(`批量重命名完成 ${report.succeeded} 张，失败 ${report.failed} 张。`);
      setBatchRenameDialogOpen(false);
      await onRefreshCatalog();
    } catch {
      setOperationNotice('批量重命名失败，请检查文件名和权限。');
    } finally {
      setRenameBusy(false);
    }
  };

  const executeRemoval = async () => {
    if (!removalMode || removalBusy || importEditLocked) return;
    const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
    setRemovalBusy(true);
    try {
      const report = removalMode === 'remove'
        ? await window.desktopApi.removeCatalogAssets({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode) })
        : await window.desktopApi.trashCatalogAssets({ assetIds, mergeRawPairs: Boolean(props.photoFilters.groupingMode) });
      if (report.status === 'completed') {
        setOperationNotice(removalMode === 'remove'
          ? `已从图库移除 ${report.succeeded} 个文件，磁盘文件保持不变。`
          : `已将 ${report.succeeded} 个原文件移到系统回收站。`);
      } else {
        setOperationNotice(`${removalMode === 'remove' ? '移除' : '回收'}完成 ${report.succeeded} 个文件，失败 ${report.failed} 个。`);
      }
      setRemovalMode(null);
      await onRefreshCatalog();
    } catch {
      setOperationNotice('操作未执行：请先取消所选照片的活动任务，并确认文件仍可访问。');
    } finally {
      setRemovalBusy(false);
    }
  };

  const actOnCurrentFile = async (action: 'open' | 'reveal' | 'copy-path') => {
    try {
      const target = view === 'viewer' ? filmstripVersionTarget ?? readVersionTarget() : readVersionTarget();
      let item: CopyDisplayedFilesInput['items'][number];
      if (photoContextMenu?.resultId) item = { kind: 'result', resultId: photoContextMenu.resultId };
      else if (target === 'raw') {
        const [assetId] = await originalAiAssetIds([selected.id], true);
        item = { kind: 'displayed-asset', assetId: assetId ?? selected.id };
      } else if (target === 'preferred-ai' || target === 'latest-ai') {
        const fallback = displayedFileItem(selected, [], target);
        item = { kind: 'generation-target', assetId: selected.id,
          fallbackAssetId: fallback.kind === 'displayed-asset' ? fallback.assetId : selected.id,
          target: target === 'preferred-ai' ? 'preferred' : 'latest' };
      } else item = displayedFileItem(selected, currentGenerationResults, target);
      await window.desktopApi.actOnDisplayedFile(item, action);
    } catch {
      setOperationNotice('当前显示的文件无法访问。');
    }
  };

  const updateAlbumMembership = async (mode: 'add' | 'remove', targetAlbumId?: string) => {
    const albumId = mode === 'remove' ? selectedAlbumId : targetAlbumId ?? albumTargetId;
    if (!albumId) return;
    const assetIds = [...selection.selectedIds];
    try {
      const album = await window.desktopApi.updateCatalogAlbumAssets({ albumId, assetIds, mode, mergeRawPairs: Boolean(props.photoFilters.groupingMode) });
      setOperationNotice(mode === 'add' ? `已将 ${assetIds.length} 张照片加入「${album.name}」。` : `已从「${album.name}」移出 ${assetIds.length} 张照片。`);
      await onRefreshCatalog();
    } catch {
      setOperationNotice('相册更新失败，请确认照片仍在图库中。');
    }
  };

  useLayoutEffect(() => {
    if (!moveDialogOpen && !renameDialogOpen && !removalMode) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !moveBusy) setMoveDialogOpen(false);
      if (event.key === 'Escape' && !renameBusy) setRenameDialogOpen(false);
      if (event.key === 'Escape' && !removalBusy) setRemovalMode(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [moveBusy, moveDialogOpen, removalBusy, removalMode, renameBusy, renameDialogOpen]);

  return (
    <div className="workspace viewer-workspace">
      {view === 'library' ? <CatalogWorkspace {...props} onOpenPhotoContextMenu={(event, photo) => openPhotoContextMenu(event, photo)} /> :
      <main className="library-main" style={{ gridTemplateRows: `minmax(0, 1fr) 5px ${viewerLayout.filmstripHeight}px` }}>
        <Viewer resultSequence={props.resultSequence} photo={selected} results={currentGenerationResults} resultsLoading={generationAssetId !== selected.id && currentGenerationResults.length === 0} coalesceNavigation={coalesceNavigation} nextImageSource={nextImageSource} initialVersionTarget={props.initialVersionTarget} onVersionTargetChange={setFilmstripVersionTarget} rawCompanion={pairedRaw?.previewId === selected.id ? pairedRaw.photo : undefined} previewCompanion={pairedPreview?.rawId === selected.id ? pairedPreview.photo : undefined} isDemo={isDemo} trackedExportNotice={trackedExport?.surface === 'viewer' ? trackedExport.notice : ''} onReview={reviewResult} onOpenContextMenu={(event, resultId) => openPhotoContextMenu(event, selected, true, undefined, resultId)} onClose={props.onCloseViewer} initialResultId={props.initialResultId} onToolbarHostChange={setViewerToolbarHost} onWorkflowStageChange={props.onWorkflowStageChange} onDisplayedFileChange={props.onDisplayedFileChange} onBrowseVersion={props.onBrowseVersion} onOpenDevelop={props.onOpenDevelop} onOpenDevelopPresets={props.onOpenDevelopPresets} developView={props.developView} artworkDock={props.artworkDock} />
        <PaneSplitter orientation="horizontal" value={viewerLayout.filmstripHeight} minimum={72} maximum={320} label="调整大图和胶片带高度" invert onChange={(value) => setViewerLayout('filmstripHeight', value)} />
        {props.resultSequence && props.onSelectViewerResult ? <ResultFilmstrip results={props.resultSequence} selectedId={props.initialResultId} onSelect={props.onSelectViewerResult} /> : <Filmstrip groupKeys={props.viewerGroupKeys} versionTarget={isDemo ? undefined : filmstripVersionTarget} rawCompanions={filmstripRawCompanions} activeGenerationResults={generationAssetId === selected.id ? currentGenerationResults : undefined} toolbarHost={viewerToolbarHost} items={availablePhotos} selected={selected} selection={selection} onSelect={selectPhoto} onSelectionChange={setSelection} onFocusPhoto={(photo) => { setSelectedId(photo.id); onSelectedAssetChange(photo.id); }} collectionName={collectionName} totalCount={totalCount} favoriteOnly={favoriteOnly} onFavoriteOnlyChange={onFavoriteOnlyChange} sortBy={sortBy} onSortByChange={onSortByChange} hasMore={hasMore} loading={loadingMore} onLoadMore={onLoadMore} onVisibleIdsChange={setFilmstripVisibleIds} onOpenContextMenu={(event, photo, options) => openPhotoContextMenu(event, photo, false, options)} />}
      </main>}
      {photoContextMenu && <ContextMenuSurface className={`folder-context-menu photo-context-menu${photoContextMenu.x > window.innerWidth / 2 ? ' is-left' : ''}`} role="menu" aria-label={`照片菜单 ${selection.selectedIds.size} 张`} style={{ left: Math.min(photoContextMenu.x, Math.max(8, window.innerWidth - 244)), top: Math.min(photoContextMenu.y, Math.max(8, window.innerHeight - 530)) }} onPointerDown={(event) => event.stopPropagation()}>
        {importEditLocked && <div className="folder-menu-title" role="status">{importEditMessage}</div>}
        {selection.selectedIds.size > 1 && <div className="folder-menu-title"><Image size={14} /><span>{selection.selectedIds.size} 张照片</span></div>}
        {!isDemo && view === 'library' && <button type="button" role="menuitem" onClick={() => { window.dispatchEvent(new Event(COPY_DISPLAYED_EVENT)); setPhotoContextMenu(null); }}><Copy size={14} /><span>复制当前显示文件</span>{!photoContextMenu.filmstrip && <MenuShortcut keys={copyShortcut} />}</button>}
        {!isDemo && !photoContextMenu.resultId && <button type="button" role="menuitem" title="也可按住 Shift 将配对原文件拖到其他应用" onClick={() => {
          const assetIds = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id];
          void window.desktopApi.copyDisplayedFiles({ items: assetIds.map((assetId) => ({ kind: 'asset', assetId })), includeRawPairs: true })
            .then((count) => setOperationNotice(`已复制 ${count} 个原文件。`))
            .catch(() => setOperationNotice('无法复制原文件，请确认文件仍可访问。'));
          setPhotoContextMenu(null);
        }}><Copy size={14} /><span>复制原文件及配对文件</span></button>}
        {!isDemo && view === 'library' && selection.selectedIds.size === 1 && <button type="button" role="menuitem" onClick={() => { window.dispatchEvent(new Event(COPY_IMAGE_EVENT)); setPhotoContextMenu(null); }}><Image size={14} /><span>复制图片内容</span></button>}
        {!isDemo && selection.selectedIds.size === 1 && <><button type="button" role="menuitem" onClick={() => { void actOnCurrentFile('open'); setPhotoContextMenu(null); }}><Image size={14} /><span>用默认应用打开</span></button><button type="button" role="menuitem" onClick={() => { void actOnCurrentFile('copy-path'); setPhotoContextMenu(null); }}><Copy size={14} /><span>复制文件路径</span></button></>}
        <div className="photo-menu-rating" role="group" aria-label="设置评分"><span className="photo-menu-option-label">评分</span><div className="photo-menu-option-buttons"><button type="button" aria-label="清除评分" title="清除评分 (0)" disabled={importEditLocked} onClick={() => { void rateSelection(0); setPhotoContextMenu(null); }}>0</button>{[1, 2, 3, 4, 5].map((rating) => <button type="button" aria-label={`${rating} 星`} title={`${rating} 星 (${rating})`} key={rating} disabled={importEditLocked} onClick={() => { void rateSelection(rating); setPhotoContextMenu(null); }}><Star size={12} fill={rating <= selected.rating && selection.selectedIds.size === 1 ? 'currentColor' : 'none'} /></button>)}</div></div>
        {!isDemo && <div className="photo-menu-flags" role="group" aria-label="设置旗标"><span className="photo-menu-option-label">旗标</span><div className="photo-menu-option-buttons">{(['picked', 'rejected', 'unflagged'] as const).map((flag, index) => <button type="button" key={flag} title={`${['留用', '排除', '无旗标'][index]} (${['P', 'X', 'U'][index]})`} aria-label={['留用', '排除', '无旗标'][index]} aria-pressed={selection.selectedIds.size <= 1 && (selected.flag ?? 'unflagged') === flag} disabled={importEditLocked} onClick={() => { void window.desktopApi.updateCatalogMetadata({ mergeRawPairs: Boolean(props.photoFilters.groupingMode), assetIds: selection.selectedIds.size ? [...selection.selectedIds] : [selected.id], flag }); setPhotoContextMenu(null); }}><span className={`photo-flag-cross${flag === 'rejected' ? ' is-rejected' : ''}`}><Flag size={15} fill={flag === 'unflagged' ? 'none' : 'currentColor'} />{flag === 'rejected' && <X size={10} />}</span></button>)}</div></div>}
        <div className="photo-menu-labels" role="group" aria-label="颜色标签"><span className="photo-menu-option-label">颜色</span><div className="photo-menu-option-buttons">{(['red', 'yellow', 'green', 'blue', 'purple'] as const).map((id, index) => {
          const active = (selection.selectedIds.size ? [...selection.selectedIds] : [selected.id]).every((assetId) => availablePhotos.find((photo) => photo.id === assetId)?.labelColor === id);
          return <button className={active ? 'is-active' : ''} key={id} type="button" title={`${photoColorName(id)}标签${index < 4 ? ` (${index + 6})` : ''}`} aria-label={`${photoColorName(id)}标签`} aria-pressed={active} disabled={importEditLocked} onClick={() => { void setLabelColor(id); setPhotoContextMenu(null); }}><i className={`photo-color-swatch is-${id}`} /></button>;
        })}<button type="button" aria-label="清除颜色标签" title="清除颜色标签" disabled={importEditLocked} onClick={() => { void setLabelColor(null); setPhotoContextMenu(null); }}><X size={13} /></button></div></div>
        {!isDemo && !photoContextMenu.resultId && <details className="metadata-context-submenu"><summary><Tags size={14} /><span>元数据与缓存</span><ChevronRight size={13} /></summary><div className="filmstrip-submenu"><button type="button" disabled={importEditLocked} onClick={() => { void syncSelectionXmp('read'); setPhotoContextMenu(null); }}><FolderOpen size={14} /><span>从文件中读取元数据</span></button><button type="button" title="只写 Lightroom 支持的 RAW XMP 旁车，不修改图片文件" disabled={importEditLocked} onClick={() => { void syncSelectionXmp('write'); setPhotoContextMenu(null); }}><Copy size={14} /><span>将元数据保存到文件</span></button><button type="button" onClick={() => { void refreshSelectionCache(); setPhotoContextMenu(null); }}><RefreshCw size={14} /><span>更新缩略图与元数据缓存</span></button></div></details>}
        <button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { void favoriteSelection(![...selection.selectedIds].every((id) => availablePhotos.find((photo) => photo.id === id)?.favorite)); setPhotoContextMenu(null); }}><Heart size={14} /><span>{[...selection.selectedIds].every((id) => availablePhotos.find((photo) => photo.id === id)?.favorite) ? '取消收藏' : '添加到收藏'}</span><MenuShortcut keys="B" /></button>
        <button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { setTagEditorOpen(true); setPhotoContextMenu(null); }}><Tags size={14} /><span>添加标签…</span></button>
        <span className="folder-menu-separator" />
        <details className="metadata-context-submenu"><summary><Sparkles size={14} /><span>智能分析</span><ChevronRight size={13} /></summary><div className="filmstrip-submenu"><button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { void analyzeSelection(); setPhotoContextMenu(null); }}><Sparkles size={14} /><span>AI 视觉分析{selection.selectedIds.size > 1 ? ` ${selection.selectedIds.size} 张` : ''}</span><MenuShortcut keys={aiShortcut('A')} /></button><button type="button" role="menuitem" onClick={() => { const ids = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id]; onStartSmartAnalysis?.(`请对选中的 ${ids.length} 张照片进行本地相似图片扫描和技术候选筛查。需要语义判断时再使用视觉模型。先展示带图片和理由的可复核建议，不要立即修改星级、旗标或标签。`, ids); setPhotoContextMenu(null); }}><Bot size={14} /><span>本地筛查与 Agent 复核</span></button><button type="button" role="menuitem" onClick={() => { const ids = selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id]; onStartSmartAnalysis?.(`请分析选中的 ${ids.length} 张照片。先询问我希望识别的场景、动作或人物特征，再按目标调用视觉分析；给出带图片与理由的可复核结果，不修改元数据。`, ids); setPhotoContextMenu(null); }}><Search size={14} /><span>按场景、动作或人物查找</span></button></div></details>
        <button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { onAddAssetsToAgent?.(selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id]); setPhotoContextMenu(null); }}><Bot size={14} /><span>加入 Agent 批处理{selection.selectedIds.size > 1 ? `（${selection.selectedIds.size} 张）` : ''}</span></button>
        <button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { onAddAssetsToBatch?.(selection.selectedIds.size > 0 ? [...selection.selectedIds] : [selected.id]); setPhotoContextMenu(null); }}><Sparkles size={14} /><span>加入 AI 批量修图{selection.selectedIds.size > 1 ? `（${selection.selectedIds.size} 张）` : ''}</span><MenuShortcut keys={aiShortcut('B')} /></button>
        {!photoContextMenu.resultId && <button type="button" role="menuitem" disabled={importEditLocked || generationProfiles.length === 0} onClick={() => { void generateSelection({ providerProfileId: generationProfiles[0]!.id, template: null, count: 1, instruction: '', disabledActionIds: new Set() }); setPhotoContextMenu(null); }}><WandSparkles size={14} /><span>按默认方案生成</span><MenuShortcut keys={aiShortcut('G')} /></button>}
        {!isDemo && !photoContextMenu.resultId && <PhotoDevelopMenu
          selection={{ assetIds: [selected.id, ...editSelection.filter((id) => id !== selected.id)] }}
          onClose={() => setPhotoContextMenu(null)} onNotice={setOperationNotice} />}
        <div className="photo-menu-export-options">{!photoContextMenu.resultId && <select aria-label="导出版本范围" value={exportSelectionMode} onChange={(event) => setExportSelectionMode(event.target.value as ExportSelectionMode)}><option value="preferred-or-latest">每张首选 / 最新版本</option><option value="accepted">所有已接受版本</option><option value="all">所有生成版本</option></select>}<select aria-label="右键菜单导出预设" value={selectedExportPresetId ?? ''} onChange={(event) => setSelectedExportPresetId(event.target.value || null)}><option value="">保留文件名 · 原格式</option>{exportPresets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select></div>
        {photoContextMenu.resultId && <>
          <div className="folder-menu-title">生成版本 V{generationVersionNumbers(currentGenerationResults).get(photoContextMenu.resultId)}</div>
          <button type="button" role="menuitem" onClick={() => { void exportResults([photoContextMenu.resultId!]); setPhotoContextMenu(null); }}><Download size={14} /><span>导出当前版本…</span></button>
          <button type="button" role="menuitem" onClick={() => { const result = currentGenerationResults.find((item) => item.id === photoContextMenu.resultId); if (result) void regenerate(result).then(setOperationNotice).catch(() => setOperationNotice('无法再次生成，请检查模型配置。')); setPhotoContextMenu(null); }}><RotateCcw size={14} /><span>按当前方案再次生成</span></button>
          <button type="button" role="menuitem" onClick={() => { void window.desktopApi.revealGenerationResult(photoContextMenu.resultId!).catch(() => setOperationNotice('无法打开生成文件位置。')); setPhotoContextMenu(null); }}><FolderOpen size={14} /><span>在文件管理器中显示生成版本</span></button>
          <button type="button" role="menuitem" className="is-danger" onClick={() => {
            void reviewResult(photoContextMenu.resultId!, 'rejected');
            setPhotoContextMenu(null);
          }}><Trash2 size={14} /><span>将当前版本移到应用回收站</span></button>
        </>}
        {!photoContextMenu.resultId && <button type="button" role="menuitem" onClick={() => { void exportLatestSelection(); setPhotoContextMenu(null); }}><Download size={14} /><span>导出 AI 版本…</span></button>}
        {photoContextMenu.filmstrip && <FilmstripMenu options={photoContextMenu.filmstrip} onClose={() => setPhotoContextMenu(null)} />}
        {!isDemo && !photoContextMenu.resultId && <><span className="folder-menu-separator" />{selection.selectedIds.size === 1 && <button type="button" role="menuitem" onClick={() => { void actOnCurrentFile('reveal'); setPhotoContextMenu(null); }}><FolderOpen size={14} /><span>{FILE_MANAGER_LABEL}</span></button>}<button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { if (selection.selectedIds.size > 1) setBatchRenameDialogOpen(true); else openRenameDialog(); setPhotoContextMenu(null); }}><FilePenLine size={14} /><span>{selection.selectedIds.size > 1 ? '批量重命名…' : '重命名…'}</span><MenuShortcut keys="F2" /></button><button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { void openFolderDialog('copy'); setPhotoContextMenu(null); }}><Copy size={14} /><span>复制到文件夹…</span></button><button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { void openFolderDialog('move'); setPhotoContextMenu(null); }}><FolderInput size={14} /><span>移动到文件夹…</span></button></>}
        {!isDemo && catalogAlbums.length > 0 && <div className="photo-menu-album"><FolderHeart size={14} /><select aria-label="加入相册" value={albumTargetId} onChange={(event) => setAlbumTargetId(event.target.value)}><option value="">加入相册…</option>{catalogAlbums.map((album) => <option key={album.id} value={album.id}>{album.name}</option>)}</select><button type="button" disabled={importEditLocked || !albumTargetId} onClick={() => { void updateAlbumMembership('add', albumTargetId); setPhotoContextMenu(null); }}>加入</button></div>}
        {!isDemo && selectedAlbumId && <button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { void updateAlbumMembership('remove'); setPhotoContextMenu(null); }}><FolderHeart size={14} /><span>从当前相册移出</span></button>}
        {!isDemo && !photoContextMenu.resultId && <><span className="folder-menu-separator" /><button type="button" role="menuitem" disabled={importEditLocked} onClick={() => { setRemovalMode('remove'); setPhotoContextMenu(null); }}><LibraryBig size={14} /><span>从图库移除…</span></button><button className="is-danger" type="button" role="menuitem" disabled={importEditLocked} onClick={() => { setRemovalMode('trash'); setPhotoContextMenu(null); }}><Trash2 size={14} /><span>移到系统回收站…</span></button></>}
      </ContextMenuSurface>}
      {tagEditorOpen && <form className="tag-editor-popover" onSubmit={(event) => { event.preventDefault(); void addTags(); }}><label><span>添加标签</span><input autoFocus value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} placeholder="人像, 夜景" /></label><button className="primary-action compact" type="submit">应用</button><IconButton label="关闭标签编辑器" onClick={() => setTagEditorOpen(false)}><X size={13} /></IconButton></form>}
      {moveDialogOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !moveBusy) setMoveDialogOpen(false); }}>
          <section className="move-dialog" role="dialog" aria-modal="true" aria-labelledby="move-dialog-title">
            <header><div><span className="dialog-icon">{folderAction === 'move' ? <FolderInput size={16} /> : <Copy size={16} />}</span><div><h2 id="move-dialog-title">{folderAction === 'move' ? '移动' : '复制'} {selection.selectedIds.size || 1} 张照片</h2><p>{folderAction === 'move' ? '原图将移动到已导入的目标文件夹，AI 版本保持不变。' : '将创建独立原图副本，并继承评分、收藏和用户标签。'}</p></div></div><IconButton label={`关闭${folderAction === 'move' ? '移动' : '复制'}窗口`} disabled={moveBusy} onClick={() => setMoveDialogOpen(false)}><X size={15} /></IconButton></header>
            <div className="move-folder-list" role="radiogroup" aria-label="目标文件夹">
              {catalogFolders.map((folder) => (
                <label className={moveTargetFolderId === folder.id ? 'is-selected' : ''} key={folder.id}>
                  <input type="radio" name="move-target" value={folder.id} checked={moveTargetFolderId === folder.id} autoFocus={moveTargetFolderId === folder.id} onChange={() => setMoveTargetFolderId(folder.id)} />
                  <Folder size={16} /><span><strong>{folder.name}</strong><small>{folder.assetCount} 张照片</small></span><Check size={15} />
                </label>
              ))}
            </div>
            {folderOperationPairs && <p className="companion-choice">配对的 RAW 与预览图会一起{folderAction === 'move' ? '移动' : '复制'}。</p>}
            {companionPreview.files.length > 0 && <label className="companion-choice"><input type="checkbox" checked={includeCompanions} onChange={(event) => setIncludeCompanions(event.target.checked)} /><span><strong>同时处理 {companionPreview.files.length} 个{folderOperationPairs ? ' XMP 旁车' : '关联文件'}</strong><small>{companionPreview.files.map((file) => file.fileName).join('、')} · {(companionPreview.totalBytes / 1_048_576).toFixed(1)} MB</small></span></label>}
            <footer><span>重名文件会自动增加编号，不会覆盖已有文件。</span><div><button className="quiet-button" type="button" disabled={moveBusy} onClick={() => setMoveDialogOpen(false)}>取消</button><button className="primary-action compact" type="button" disabled={importEditLocked || !moveTargetFolderId || moveBusy} onClick={() => void executeFolderOperation()}>{moveBusy ? `正在${folderAction === 'move' ? '移动' : '复制'}…` : folderAction === 'move' ? '移动' : '复制'}</button></div></footer>
          </section>
        </div>
      )}
      {renameDialogOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !renameBusy) setRenameDialogOpen(false); }}>
          <form className="rename-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-dialog-title" onSubmit={(event) => { event.preventDefault(); void renameSelected(); }}>
            <header><div><span className="dialog-icon"><FilePenLine size={16} /></span><div><h2 id="rename-dialog-title">重命名照片</h2><p>合并显示时，配对原文件和同名 XMP 会沿用新名称。</p></div></div><IconButton label="关闭重命名窗口" disabled={renameBusy} onClick={() => setRenameDialogOpen(false)}><X size={15} /></IconButton></header>
            <label className="rename-field"><span>文件名</span><input autoFocus disabled={importEditLocked} value={renameDraft} onChange={(event) => setRenameDraft(event.target.value)} aria-label="新文件名" spellCheck={false} /></label>
            <footer><span>{importEditLocked ? importEditMessage : '必须保留原扩展名，且不会覆盖同名文件。'}</span><div><button className="quiet-button" type="button" disabled={renameBusy} onClick={() => setRenameDialogOpen(false)}>取消</button><button className="primary-action compact" type="submit" disabled={importEditLocked || !renameDraft || renameDraft === selected.fileName || renameBusy}>{renameBusy ? '正在重命名…' : '重命名'}</button></div></footer>
          </form>
        </div>
      )}
      {batchRenameDialogOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !renameBusy) setBatchRenameDialogOpen(false); }}><form className="rename-dialog" role="dialog" aria-modal="true" aria-labelledby="batch-rename-dialog-title" onSubmit={(event) => { event.preventDefault(); void renameBatch(); }}><header><div><span className="dialog-icon"><FilePenLine size={16} /></span><div><h2 id="batch-rename-dialog-title">批量重命名</h2><p>将按选择顺序生成序号，原扩展名保持不变。</p></div></div><IconButton label="关闭批量重命名窗口" disabled={renameBusy} onClick={() => setBatchRenameDialogOpen(false)}><X size={15} /></IconButton></header><label className="rename-field"><span>名称前缀</span><input autoFocus aria-label="批量重命名前缀" value={batchRenamePrefix} onChange={(event) => setBatchRenamePrefix(event.target.value)} /></label><footer><span>共 {selection.selectedIds.size} 张 · 示例：{batchRenamePrefix || '照片'}_001</span><div><button className="quiet-button" type="button" disabled={renameBusy} onClick={() => setBatchRenameDialogOpen(false)}>取消</button><button className="primary-action compact" type="submit" disabled={importEditLocked || selection.selectedIds.size < 2 || !batchRenamePrefix.trim() || renameBusy}>{renameBusy ? '正在重命名…' : '开始重命名'}</button></div></footer></form></div>}
      {removalMode && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !removalBusy) setRemovalMode(null); }}>
          <section className={`removal-dialog${removalMode === 'trash' ? ' is-destructive' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby="removal-dialog-title">
            <header><span className="dialog-icon">{removalMode === 'remove' ? <LibraryBig size={17} /> : <Trash2 size={17} />}</span><div><h2 id="removal-dialog-title">{removalMode === 'remove' ? '从图库移除' : '移到系统回收站'} {selection.selectedIds.size || 1} 张照片？</h2><p>{removalMode === 'remove' ? '磁盘原文件不会改变。重新扫描同一路径可恢复评分、标签、分析和 AI 版本。' : '原文件将进入操作系统回收站，应用会保留关联记录；恢复原文件后可重新导入。'}</p></div></header>
            <div className="removal-impact"><CircleAlert size={15} /><span>{removalMode === 'remove' ? '照片会从图库中隐藏。' : '原文件会按文件处理，失败时会报告结果。'} 合并显示的 RAW 和预览图会一起处理。</span></div>
            <footer><button className="quiet-button" type="button" disabled={removalBusy} onClick={() => setRemovalMode(null)}>取消</button><button className={removalMode === 'trash' ? 'danger-action' : 'primary-action compact'} type="button" disabled={importEditLocked || removalBusy} onClick={() => void executeRemoval()}>{removalBusy ? '正在处理…' : removalMode === 'remove' ? '仅从图库移除' : '移到回收站'}</button></footer>
          </section>
        </div>
      )}
      {operationNotice && <div className="operation-toast" role="status">{operationNotice}<button type="button" aria-label="关闭提示" onClick={() => setOperationNotice('')}><X size={13} /></button></div>}
    </div>
  );
}

const emptyProviderForm: SaveProviderProfileInput = {
  name: '',
  kind: 'openai-compatible',
  purpose: 'vision',
  baseUrl: '',
  modelId: '',
  requestTimeoutMs: 300_000,
  retryCount: 2,
  customHeaders: {},
  apiKey: '',
  enabled: true
};

type WorkflowStage = 'analysis' | 'collection' | 'optimization' | 'prompt' | 'generation' | 'review';
type WorkflowRule = { id: string; text: string; enabled: boolean };
type WorkflowAssetMeta = { id: string; fileName: string; src: string; thumbnailSrc?: string; format: string };
type PlannedWorkflowPhoto = {
  assetId: string;
  prompt: string;
  status: 'ready' | 'needs_review' | 'skip';
  reasons: string[];
  batchId: string;
  requestIds: string[];
  decision: TemplateRuleDecision;
  analysis: AnalysisRevision | undefined;
  template: { id: string; version: number } | null;
  automaticPrompt: string;
  automaticError: string | undefined;
  disabledActionIds: string[];
  userInstruction: string;
  simpleRule: boolean;
  aspectRatio?: string | undefined;
  unresolved?: boolean;
  approved: boolean;
  manual: boolean;
};

type PromptGenerationItem = {
  id: string;
  outputFolderId: string;
  outputFolderName: string;
  prompt: string;
  referenceAssetIds: string[];
  shotCount?: number;
  aspectRatio?: string;
  shotPoses?: string[];
  samePerson?: boolean;
  anchorResultId?: string | undefined;
};
type CollectionReport = { summary: string; groups: string[][]; keep: string[]; review: string[]; recommendations: string[] };
type WorkflowDraft = {
  workflowAssetIds: string[];
  workflowAssetMeta: Record<string, WorkflowAssetMeta>;
  stage: WorkflowStage;
  templateId: string;
  generationCount: number;
  globalRules: WorkflowRule[];
  selectedPromptTemplates: Array<{ id: string; body: string }>;
  itemRules: Record<string, WorkflowRule[]>;
  referenceAssetIds: Record<string, string[]>;
  promptItems: PromptGenerationItem[];
  collectionReport: CollectionReport | null;
  separateTemplateText?: boolean;
  manualPlanPrompts?: Record<string, string>;
  manualPlanRatios?: Record<string, string>;
};
const WORKFLOW_DRAFT_KEY = 'photoallisai.ai-workflow.v1';
const DEFAULT_WORKFLOW_RULES: WorkflowRule[] = [
  { id: 'identity', text: '保持人物身份、脸部特征和年龄不变', enabled: true },
  { id: 'composition', text: '保持原始构图、镜头视角和主体数量', enabled: true },
  { id: 'texture', text: '保留真实皮肤纹理，避免塑料感', enabled: true },
  { id: 'scene', text: '不改变主要场景和关键物体', enabled: true }
];

function loadWorkflowDraft(): WorkflowDraft {
  const fallback: WorkflowDraft = { workflowAssetIds: [], workflowAssetMeta: {}, stage: 'analysis', templateId: '', generationCount: 1, globalRules: DEFAULT_WORKFLOW_RULES, selectedPromptTemplates: [], itemRules: {}, referenceAssetIds: {}, promptItems: [], collectionReport: null, separateTemplateText: true };
  try {
    const value = JSON.parse(window.localStorage.getItem(WORKFLOW_DRAFT_KEY) ?? '') as Partial<WorkflowDraft>;
    const stages: WorkflowStage[] = ['analysis', 'collection', 'optimization', 'prompt', 'generation', 'review'];
    const validRules = (rules: unknown): rules is WorkflowRule[] => Array.isArray(rules) && rules.length <= 100 && rules.every((rule) => typeof rule === 'object' && rule !== null && typeof (rule as WorkflowRule).id === 'string' && typeof (rule as WorkflowRule).text === 'string' && typeof (rule as WorkflowRule).enabled === 'boolean');
    const selectedPromptTemplates = Array.isArray(value.selectedPromptTemplates) ? value.selectedPromptTemplates.filter((item): item is { id: string; body: string } => typeof item === 'object' && item !== null && typeof item.id === 'string' && typeof item.body === 'string').slice(0, 100) : [];
    let globalRules = validRules(value.globalRules) ? value.globalRules : fallback.globalRules;
    if (!value.separateTemplateText && selectedPromptTemplates.length) {
      let text = globalRules.filter((rule) => rule.enabled).map((rule) => rule.text).join('\n').trimEnd();
      for (const template of selectedPromptTemplates.slice().reverse()) {
        if (template.body && text.endsWith(template.body)) text = text.slice(0, -template.body.length).trimEnd();
      }
      globalRules = [{ id: 'batch-prompt', text, enabled: true }];
    }
    return {
      workflowAssetIds: Array.isArray(value.workflowAssetIds) ? value.workflowAssetIds.filter((id): id is string => typeof id === 'string').slice(0, 10_000) : fallback.workflowAssetIds,
      workflowAssetMeta: value.workflowAssetMeta && typeof value.workflowAssetMeta === 'object' ? Object.fromEntries(Object.entries(value.workflowAssetMeta).filter(([, item]) => typeof item === 'object' && item !== null && typeof (item as WorkflowAssetMeta).id === 'string' && typeof (item as WorkflowAssetMeta).fileName === 'string' && typeof (item as WorkflowAssetMeta).src === 'string' && typeof (item as WorkflowAssetMeta).format === 'string').slice(0, 10_000)) as Record<string, WorkflowAssetMeta> : fallback.workflowAssetMeta,
      stage: stages.includes(value.stage as WorkflowStage) ? value.stage as WorkflowStage : fallback.stage,
      templateId: typeof value.templateId === 'string' ? value.templateId : '',
      generationCount: clamp(Number(value.generationCount) || 1, 1, 8),
      globalRules, selectedPromptTemplates, separateTemplateText: true,
      manualPlanRatios: value.manualPlanRatios && typeof value.manualPlanRatios === 'object'
        ? Object.fromEntries(Object.entries(value.manualPlanRatios).filter(([, ratio]) => typeof ratio === 'string' && /^(?:[1-9]\d?:[1-9]\d?)?$/u.test(ratio)))
        : {},
      manualPlanPrompts: value.manualPlanPrompts && typeof value.manualPlanPrompts === 'object'
        ? Object.fromEntries(Object.entries(value.manualPlanPrompts).filter(([, prompt]) => typeof prompt === 'string' && prompt.length <= 50_000))
        : {},
      itemRules: value.itemRules && typeof value.itemRules === 'object' ? Object.fromEntries(Object.entries(value.itemRules).filter(([, rules]) => validRules(rules))) : {},
      referenceAssetIds: value.referenceAssetIds && typeof value.referenceAssetIds === 'object' ? Object.fromEntries(Object.entries(value.referenceAssetIds).filter(([, ids]) => Array.isArray(ids)).map(([id, ids]) => [id, (ids as unknown[]).filter((assetId): assetId is string => typeof assetId === 'string').slice(0, 7)])) : {},
      promptItems: Array.isArray(value.promptItems) ? value.promptItems.filter((item): item is PromptGenerationItem => typeof item === 'object' && item !== null && typeof item.id === 'string' && typeof item.outputFolderId === 'string' && typeof item.outputFolderName === 'string' && typeof item.prompt === 'string').slice(0, 500).map((item) => ({ ...item, referenceAssetIds: Array.isArray(item.referenceAssetIds) ? item.referenceAssetIds.filter((id): id is string => typeof id === 'string').slice(0, 8) : [] })) : [],
      collectionReport: value.collectionReport && typeof value.collectionReport.summary === 'string' && Array.isArray(value.collectionReport.groups) && Array.isArray(value.collectionReport.keep) && Array.isArray(value.collectionReport.review) && Array.isArray(value.collectionReport.recommendations) ? value.collectionReport : null
    };
  } catch {
    return fallback;
  }
}

function AgentDockPanel(props: React.ComponentProps<typeof AgentPanel>): React.JSX.Element {
  return <AgentPanel {...props} />;
}

function needsTemplatePlan(template: PromptTemplate | undefined): boolean {
  return Boolean(template?.plan?.rules?.length || template?.compilationStatus === 'pending' || template?.compilationStatus === 'failed');
}

function AiWorkflowPage({ photos: availablePhotos, focusId, workflowAssetIds, workflowAssetMeta, tasks, globalRules, onGlobalRulesChange, selectedPromptTemplates, onSelectedPromptTemplatesChange, templateId, outputFolderId, outputFolderName, enablePromptItems, referenceAssetIds, onReferenceAssetIdsChange, promptItems, onPromptItemsChange, currentWorkflowItemId, onCurrentWorkflowItemChange, onRemoveAsset, onMoveAsset: _onMoveAsset, onClearAssets, onOpenTasks: _onOpenTasks, onFocusAsset, onOpenViewer }: { photos: Photo[]; focusId: string | null; workflowAssetIds: string[]; workflowAssetMeta: Record<string, WorkflowAssetMeta>; tasks: PersistedTask[]; globalRules: WorkflowRule[]; onGlobalRulesChange: React.Dispatch<React.SetStateAction<WorkflowRule[]>>; selectedPromptTemplates: Array<{ id: string; body: string }>; onSelectedPromptTemplatesChange: React.Dispatch<React.SetStateAction<Array<{ id: string; body: string }>>>; templateId: string; outputFolderId: string | null; outputFolderName: string; enablePromptItems: boolean; referenceAssetIds: Record<string, string[]>; onReferenceAssetIdsChange: React.Dispatch<React.SetStateAction<Record<string, string[]>>>; promptItems: PromptGenerationItem[]; onPromptItemsChange: React.Dispatch<React.SetStateAction<PromptGenerationItem[]>>; currentWorkflowItemId: string | null; onCurrentWorkflowItemChange: (id: string | null) => void; onRemoveAsset: (id: string) => void; onMoveAsset: (id: string, direction: -1 | 1) => void; onClearAssets: () => void; onOpenTasks: () => void; onFocusAsset: (id: string) => void; onOpenViewer: OpenTaskViewer }): React.JSX.Element {
  const developerMode = useDeveloperMode();
  const initialDraft = useMemo(loadWorkflowDraft, []);
  const [stage, setStage] = useState<WorkflowStage>(initialDraft.stage);
  const [revisions, setRevisions] = useState<Record<string, AnalysisRevision | undefined>>({});
  const revisionPollOffset = useRef(0);
  const [profiles, setProfiles] = useState<ProviderProfile[]>([]);
  const [generationProfileId, setGenerationProfileId] = useState('');
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const promptEditorRef = useRef<HTMLDivElement>(null);
  const queueViewportRef = useRef<HTMLDivElement>(null);
  const pendingQueueAnchor = useRef<{ id: string; top: number } | null>(null);
  const skipSelectionScroll = useRef(false);
  useEffect(() => {
    if (!templatePickerOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      const editor = promptEditorRef.current;
      if (!editor?.querySelector('.template-prompt-picker')?.contains(event.target)
        && !editor?.querySelector('.template-prompt-add')?.contains(event.target)) setTemplatePickerOpen(false);
    };
    const closeOnOutsideFocus = (event: FocusEvent) => {
      if (!(event.target instanceof Node)) return;
      const editor = promptEditorRef.current;
      if (!editor?.querySelector('.template-prompt-picker')?.contains(event.target)
        && !editor?.querySelector('.template-prompt-add')?.contains(event.target)) setTemplatePickerOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTemplatePickerOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('focusin', closeOnOutsideFocus);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('focusin', closeOnOutsideFocus);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [templatePickerOpen]);
  const [templateOrder, setTemplateOrder] = useState<'recent' | 'created' | 'used' | 'name'>(() => {
    try { const value = localStorage.getItem('photoallisai.template-picker-order'); return value === 'created' || value === 'used' || value === 'name' ? value : 'recent'; } catch { return 'recent'; }
  });
  const [templateUsage, setTemplateUsage] = useState<Record<string, { count: number; lastUsedAt: number }>>(() => {
    try { const value = JSON.parse(localStorage.getItem('photoallisai.template-usage') ?? '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
  });
  const [storageMode, setStorageMode] = useState<AppSettings['generationStorageMode']>('managed');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [collectionReport] = useState<CollectionReport | null>(initialDraft.collectionReport);
  const [generationCount, setGenerationCount] = useState(initialDraft.generationCount);
  const [localFocusId, setLocalFocusId] = useState<string | null>(focusId);
  const [itemRules, setItemRules] = useState<Record<string, WorkflowRule[]>>(initialDraft.itemRules);
  const setReferenceAssetIds = onReferenceAssetIdsChange;
  const [referencePicker, setReferencePicker] = useState<{ itemId: string; query: string } | null>(null);
  const [pickerPhotos, setPickerPhotos] = useState<Photo[]>([]);
  const [draggedReference, setDraggedReference] = useState<{ itemId: string; assetId: string } | null>(null);
  const setPromptItems = onPromptItemsChange;
  const [promptItemTasks, setPromptItemTasks] = useState<Record<string, PersistedTask[]>>({});
  const ids = workflowAssetIds;
  const photoPlanScope = useRef<{ assetId?: string | undefined; sourceResultId?: string | undefined; planId?: string }>({});
  const [photoPlan, setPhotoPlan] = useState<PlannedWorkflowPhoto[] | null>(null);
  const photoPlanDialog = useRef<HTMLDialogElement>(null);
  const photoPlanOpen = photoPlan !== null;
  useEffect(() => {
    const dialog = photoPlanDialog.current;
    if (photoPlanOpen && dialog && !dialog.open) dialog.showModal();
  }, [photoPlanOpen]);
  const closePhotoPlan = () => {
    photoPlanDialog.current?.close();
    setPhotoPlan(null);
  };
  const photoPlanStatusOrder = { ready: 0, needs_review: 1, skip: 2 };
  const orderedPhotoPlan = photoPlan && [...photoPlan].sort((left, right) => photoPlanStatusOrder[left.status] - photoPlanStatusOrder[right.status]);
  const [manualPlanRatios, setManualPlanRatios] = useState<Record<string, string>>(initialDraft.manualPlanRatios ?? {});
  const [manualPlanPrompts, setManualPlanPrompts] = useState<Record<string, string>>(initialDraft.manualPlanPrompts ?? {});
  const removePromptTemplate = (item: { id: string; body: string }) => {
    onSelectedPromptTemplatesChange((items) => items.filter((selected) => selected.id !== item.id));
  };
  const togglePromptTemplate = (template: PromptTemplate) => {
    const selected = selectedPromptTemplates.find((item) => item.id === template.id);
    if (selected) removePromptTemplate(selected);
    else {
      const templateText = template.plan && !template.plan.useTemplateBody ? formatRetouchPlan(template.plan) : template.body;
      onSelectedPromptTemplatesChange((items) => [...(template.plan?.rules?.length ? items.filter((item) => !templates.find((candidate) => candidate.id === item.id)?.plan?.rules?.length) : items), { id: template.id, body: templateText }]);
      const nextUsage = { ...templateUsage, [template.id]: { count: (templateUsage[template.id]?.count ?? 0) + 1, lastUsedAt: Date.now() } };
      setTemplateUsage(nextUsage);
      try { localStorage.setItem('photoallisai.template-usage', JSON.stringify(nextUsage)); } catch { /* usage ordering remains in memory */ }
    }
  };
  const orderedPromptTemplates = useMemo(() => [...templates].sort((a, b) => templateOrder === 'created' ? a.createdAt - b.createdAt : templateOrder === 'used' ? (templateUsage[b.id]?.count ?? 0) - (templateUsage[a.id]?.count ?? 0) || b.updatedAt - a.updatedAt : templateOrder === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : (templateUsage[b.id]?.lastUsedAt ?? 0) - (templateUsage[a.id]?.lastUsedAt ?? 0) || b.updatedAt - a.updatedAt), [templateOrder, templateUsage, templates]);
  const idsKey = ids.join('|');
  const analysisTasks = useMemo(() => {
    const latest = new Map<string, PersistedTask>();
    for (const task of tasks) if (task.kind === 'analysis' && task.assetId && !latest.has(task.assetId)) latest.set(task.assetId, task);
    return latest;
  }, [tasks]);
  const completedKey = ids.map((id) => analysisTasks.get(id)?.status === 'completed' ? analysisTasks.get(id)?.id : '').join('|');
  const resolvedPhotos = useAssetPhotos(ids, availablePhotos);
  const workflowPhotos = ids.map((id) => {
    const visible = resolvedPhotos.find((photo) => photo.id === id);
    if (visible) return visible;
    const saved = workflowAssetMeta[id];
    return saved ? { ...saved, dimensions: '', rating: 0 } : null;
  }).filter((photo): photo is Photo => Boolean(photo));
  const referenceIds = [...new Set([...Object.values(referenceAssetIds).flat(), ...promptItems.flatMap((item) => item.referenceAssetIds)])];
  const referenceSource = (id: string) => {
    const resultId = referenceResultId(id);
    return resultId ? { kind: 'result' as const, resultId } : { kind: 'asset' as const, assetId: id };
  };
  const referenceResults = taskGenerationResults(tasks);
  const referenceLookupIds = useMemo(() => referenceIds.filter((id) => !referenceResultId(id)), [referenceIds]);
  const referencePhotos = useAssetPhotos(referenceLookupIds, availablePhotos);
  const pickerQuery = referencePicker?.query ?? '';
  const pickerOpen = referencePicker !== null;
  useEffect(() => {
    if (!pickerOpen) return;
    let active = true;
    const timer = window.setTimeout(() => { void window.desktopApi.listCatalogAssetPage({ query: pickerQuery, limit: 200 }).then((page) => { if (active) setPickerPhotos(mapCatalogAssets(page.items)); }).catch(() => { if (active) setPickerPhotos([]); }); }, 150);
    return () => { active = false; window.clearTimeout(timer); };
  }, [pickerQuery, pickerOpen]);
  const referencePhoto = (id: string) => referencePhotos.find((photo) => photo.id === id) ?? workflowPhotos.find((photo) => photo.id === id);
  const addReferences = (itemId: string, assetIds: string[], promptItem: boolean, resolved = false) => {
    const valid = [...new Set(assetIds)].filter((id) => resolved || referenceResultId(id) || referencePhoto(id) || pickerPhotos.some((photo) => photo.id === id));
    if (!valid.length) { setNotice('请从图库拖入照片，或通过加号选择已关联的照片。'); return; }
    if (promptItem) setPromptItems((items) => items.map((item) => item.id === itemId ? { ...item, referenceAssetIds: [...new Set([...item.referenceAssetIds, ...valid])].slice(0, 8) } : item));
    else setReferenceAssetIds((current) => ({ ...current, [itemId]: [...new Set([...(current[itemId] ?? []), ...valid.filter((id) => id !== itemId)])].slice(0, 7) }));
  };
  const addDraggedReferences = async (itemId: string, ids: string[], promptItem: boolean, fromDisplayedVersion = false) => {
    if (fromDisplayedVersion) { addReferences(itemId, ids, promptItem, true); return; }
    if (readVersionTarget() !== 'raw') { addReferences(itemId, ids, promptItem); return; }
    try {
      const sources = await window.desktopApi.resolveCatalogRawSources(ids.slice(0, 500));
      addReferences(itemId, sources.flatMap((asset) => asset ? [asset.id] : []), promptItem, true);
    } catch {
      setNotice('无法读取拖入照片的 RAW 文件。');
    }
  };
  const moveReference = (itemId: string, assetId: string, targetId: string, promptItem: boolean) => {
    if (assetId === targetId) return;
    const reorder = (ids: string[]) => { const next = ids.filter((id) => id !== assetId); const index = next.indexOf(targetId); if (index < 0) return ids; next.splice(index, 0, assetId); return next; };
    if (promptItem) setPromptItems((items) => items.map((item) => item.id === itemId ? { ...item, referenceAssetIds: reorder(item.referenceAssetIds) } : item));
    else setReferenceAssetIds((current) => ({ ...current, [itemId]: reorder(current[itemId] ?? []) }));
  };
  const referenceStrip = (itemId: string, ids: string[], promptItem: boolean) => <div className="batch-reference-strip" aria-label="输入图片列表" onDragOver={(event) => { if (hasAssetDrag(event.dataTransfer) || event.dataTransfer.types.includes('application/x-photoallisai-reference')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }} onDrop={(event) => {
    event.preventDefault(); event.stopPropagation();
    const moving = draggedReference;
    if (moving?.itemId === itemId && ids.includes(moving.assetId)) return;
    const rendered = droppedImageReferences(event.dataTransfer);
    const incoming = rendered ?? droppedAssetIds(event.dataTransfer);
    if (incoming) void addDraggedReferences(itemId, incoming, promptItem, Boolean(rendered));
    finishPhotoDrag();
  }}>
    {ids.map((id, index) => { const photo = referencePhoto(id); const resultId = referenceResultId(id); const result = resultId ? referenceResults.find((entry) => entry.id === resultId) : undefined; const primary = !promptItem && index === 0; return <div className="batch-reference" key={id} draggable={!primary} onDragStart={(event) => { if (primary) return; setDraggedReference({ itemId, assetId: id }); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-photoallisai-reference', id); }} onDragEnd={() => setDraggedReference(null)} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-photoallisai-reference')) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; } }} onDrop={(event) => { if (draggedReference?.itemId !== itemId || primary) return; event.preventDefault(); event.stopPropagation(); moveReference(itemId, draggedReference.assetId, id, promptItem); setDraggedReference(null); }}>
      <button type="button" className="batch-reference-preview" aria-label={`查看${photo?.fileName ?? result?.fileName ?? (resultId ? 'AI 结果' : id)}`} disabled={Boolean(resultId && !result)} onClick={() => {
        if (result) onOpenViewer(result.assetId, [result.assetId], { resultId: result.id });
        else onOpenViewer(id, ids.filter((entry) => !referenceResultId(entry)), primary ? { target: 'latest-ai' } : undefined);
      }}>{resultId ? <CatalogImage src={id} /> : photo?.thumbnailSrc || photo?.src ? <CatalogImage src={photo.thumbnailSrc ?? photo.src} /> : <Image size={18} />}</button><small title={photo?.fileName ?? result?.fileName ?? id}>{photo?.fileName ?? result?.fileName ?? (resultId ? 'AI 结果' : id)}</small>{!primary && <button type="button" className="batch-reference-remove" aria-label={`移除参考图 ${photo?.fileName ?? id}`} onClick={() => promptItem ? setPromptItems((items) => items.map((item) => item.id === itemId ? { ...item, referenceAssetIds: item.referenceAssetIds.filter((entry) => entry !== id) } : item)) : setReferenceAssetIds((current) => ({ ...current, [itemId]: (current[itemId] ?? []).filter((entry) => entry !== id) }))}><X size={12} /></button>}
    </div>; })}
    {ids.length < 8 && <button type="button" className="batch-reference-add" aria-label="添加参考图" title="添加参考图" onClick={() => setReferencePicker({ itemId, query: '' })}><Plus size={18} /><span>添加图片</span></button>}
  </div>;
  const currentId = focusId && ids.includes(focusId) ? focusId : workflowPhotos[0]?.id ?? null;
  const effectiveCurrentId = currentWorkflowItemId && ids.includes(currentWorkflowItemId) ? currentWorkflowItemId : localFocusId && ids.includes(localFocusId) ? localFocusId : currentId;
  const preserveQueuePosition = (id: string) => {
    const viewport = queueViewportRef.current;
    if (viewport) {
      const items = [...viewport.querySelectorAll<HTMLElement>('.batch-queue-item')];
      const removed = items.find((item) => item.dataset.workflowAssetId === id || item.dataset.promptGenerationItem === id);
      const firstVisible = items.find((item) => item !== removed && item.getBoundingClientRect().bottom > viewport.getBoundingClientRect().top);
      const anchor = firstVisible ?? [...items].reverse().find((item) => item !== removed);
      if (anchor) pendingQueueAnchor.current = {
        id: anchor.dataset.workflowAssetId ?? anchor.dataset.promptGenerationItem!,
        top: anchor.getBoundingClientRect().top
      };
    }
    if (effectiveCurrentId === id) skipSelectionScroll.current = true;
  };
  useLayoutEffect(() => {
    const anchor = pendingQueueAnchor.current;
    const viewport = queueViewportRef.current;
    if (!anchor || !viewport) return;
    const item = [...viewport.querySelectorAll<HTMLElement>('.batch-queue-item')]
      .find((entry) => entry.dataset.workflowAssetId === anchor.id || entry.dataset.promptGenerationItem === anchor.id);
    if (item) viewport.scrollTop += item.getBoundingClientRect().top - anchor.top;
    pendingQueueAnchor.current = null;
  }, [workflowAssetIds, promptItems]);
  useEffect(() => {
    if (!effectiveCurrentId) return;
    if (skipSelectionScroll.current) { skipSelectionScroll.current = false; return; }
    const frame = requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-workflow-asset-id="${effectiveCurrentId}"]`)?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [effectiveCurrentId]);
  const [generationResults, setGenerationResults] = useState<Record<string, GenerationResult[]>>({});
  const [deletedResultIds, setDeletedResultIds] = useState<Set<string>>(() => new Set());
  const [deletingResultIds, setDeletingResultIds] = useState<Set<string>>(() => new Set());
  const deletingResultIdsRef = useRef(new Set<string>());
  const deleteGeneratedResult = async (result: GenerationResult) => {
    if (deletingResultIdsRef.current.has(result.id)) return;
    deletingResultIdsRef.current.add(result.id);
    setDeletingResultIds(new Set(deletingResultIdsRef.current));
    try {
      await window.desktopApi.trashGenerationResult({ resultId: result.id });
      setDeletedResultIds((current) => new Set(current).add(result.id));
      setGenerationResults((current) => ({ ...current, [result.assetId]: (current[result.assetId] ?? []).filter((item) => item.id !== result.id) }));
    } catch {
      setNotice('删除生成图片失败，请重试。');
    } finally {
      deletingResultIdsRef.current.delete(result.id);
      setDeletingResultIds(new Set(deletingResultIdsRef.current));
    }
  };
  const [generationResultsReadyKey, setGenerationResultsReadyKey] = useState('');
  const generationResultsKeyRef = useRef('');
  const [batchContextMenu, setBatchContextMenu] = useState<{ x: number; y: number; assetId: string; resultId?: string } | null>(null);
  useEffect(() => {
    if (!batchContextMenu) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('.batch-context-menu'))) setBatchContextMenu(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setBatchContextMenu(null); };
    const onBlur = () => setBatchContextMenu(null);
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [batchContextMenu]);
  const submitting = useRef(false);
  const [submissionId, setSubmissionId] = useState(() => window.localStorage.getItem(`${WORKFLOW_DRAFT_KEY}.submission`) ?? '');
  const [submissionTasks, setSubmissionTasks] = useState<PersistedTask[]>([]);
  const [controlledTasks, setControlledTasks] = useState<Record<string, PersistedTask>>({});
  const generationTasks = useMemo(() => {
    const merged = new Map(tasks.filter((task) => task.kind === 'generation').map((task) => [task.id, task]));
    for (const task of [...submissionTasks, ...Object.values(controlledTasks)]) {
      if (!merged.has(task.id) || merged.get(task.id)!.updatedAt <= task.updatedAt) merged.set(task.id, task);
    }
    return [...merged.values()].sort((a, b) => b.createdAt - a.createdAt);
  }, [tasks, submissionTasks, controlledTasks]);
  const latestGenerationTasks = (assetId: string) => {
    const assetTasks = generationTasks.filter((task) => task.assetId === assetId);
    const latest = assetTasks[0];
    return latest ? assetTasks.filter((task) => (task.payload.submissionId ?? task.payload.batchId) === (latest.payload.submissionId ?? latest.payload.batchId)) : [];
  };
  const isUnfinished = (task: PersistedTask) => !['completed', 'failed', 'canceled'].includes(task.status);
  const [queueControlBusy, setQueueControlBusy] = useState(false);
  const queueAssetIds = new Set(ids);
  const queuePromptIds = new Set(promptItems.map((item) => item.id));
  const queueTasksById = new Map<string, PersistedTask>();
  for (const task of [...generationTasks, ...promptItems.flatMap((item) => promptItemTasks[item.id] ?? []), ...Object.values(controlledTasks)]) {
    if (!(task.assetId && queueAssetIds.has(task.assetId))
      && !(typeof task.payload.textItemId === 'string' && queuePromptIds.has(task.payload.textItemId))) continue;
    const previous = queueTasksById.get(task.id);
    if (!previous || previous.updatedAt < task.updatedAt) queueTasksById.set(task.id, task);
  }
  const queueTasks = [...queueTasksById.values()].filter(isUnfinished);
  const queueMode = queueTasks.length === 0 ? 'idle' : queueTasks.every((task) => task.status === 'paused') ? 'paused' : 'running';
  const batchCompleted = submissionTasks.filter((task) => task.status === 'completed').length;
  const batchFailed = submissionTasks.filter((task) => task.status === 'failed').length;
  const batchCanceled = submissionTasks.filter((task) => task.status === 'canceled').length;
  const batchQueued = submissionTasks.filter((task) => task.status === 'queued' || task.status === 'draft').length;
  const batchRunning = submissionTasks.filter((task) => isUnfinished(task) && !['queued', 'draft', 'paused'].includes(task.status)).length;
  const batchPaused = submissionTasks.filter((task) => task.status === 'paused').length;
  const batchPending = busy || batchRunning > 0 || batchQueued > 0 || batchPaused > 0;
  useEffect(() => {
    if (!/^已(?:加入|重新排队|将)/.test(notice)) return;
    const timer = window.setTimeout(() => setNotice(''), 4_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (submissionId) return;
    const latest = tasks.filter((task) => task.kind === 'generation' && ids.includes(task.assetId ?? '')).sort((a, b) => b.createdAt - a.createdAt)[0];
    const batch = latest?.payload.submissionId ?? latest?.payload.batchId;
    if (typeof batch === 'string') setSubmissionId(batch);
  }, [ids, submissionId, tasks]);

  useEffect(() => {
    if (!submissionId) return;
    window.localStorage.setItem(`${WORKFLOW_DRAFT_KEY}.submission`, submissionId);
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const groups = await Promise.all([
          window.desktopApi.listTaskBatch({ kind: 'generation', batchId: submissionId }),
          ...promptItems.map((item) => window.desktopApi.listTaskBatch({ kind: 'generation', batchId: item.id }))
        ]);
        if (active) setSubmissionTasks([...new Map(groups.flat().map((task) => [task.id, task])).values()]);
      } catch { if (active) setNotice('生成进度暂时无法更新，正在重试。可在任务中心查看。'); }
      finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [promptItems, submissionId]);
  useEffect(() => {
    if (!promptItems.length) { setPromptItemTasks({}); return; }
    let active = true;
    const refresh = async () => {
      const entries = await Promise.all(promptItems.map(async (item) => [item.id, await window.desktopApi.listTaskBatch({ kind: 'generation', batchId: item.id })] as const));
      if (active) setPromptItemTasks(Object.fromEntries(entries));
    };
    void refresh().catch(() => undefined);
    const timer = window.setInterval(() => { void refresh().catch(() => undefined); }, 1_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [promptItems]);

  useEffect(() => {
    const unsubscribe = window.desktopApi.onTemplateCompilationChanged(() => {
      void window.desktopApi.listPromptTemplates().then(setTemplates).catch(() => undefined);
    });
    void Promise.all([window.desktopApi.listProviderProfiles(), window.desktopApi.listPromptTemplates(), window.desktopApi.getAppSettings()]).then(([items, savedTemplates, settings]) => {
      setProfiles(items);
      setTemplates(savedTemplates);
      setStorageMode(settings.generationStorageMode);
    });
    return unsubscribe;
  }, []);
  useEffect(() => {
    let active = true;
    if (ids.length === 0) { setRevisions({}); return () => { active = false; }; }
    void Promise.all(ids.map(async (id) => [id, (await window.desktopApi.listAnalysisRevisions(id))[0]] as const)).then((items) => {
      if (active) setRevisions(Object.fromEntries(items));
    }).catch(() => { if (active) setNotice('读取视觉识别结果失败，请重试。'); });
    return () => { active = false; };
  }, [ids, idsKey, completedKey]);
  useEffect(() => {
    let active = true;
    if (generationResultsKeyRef.current !== idsKey) {
      generationResultsKeyRef.current = '';
      setGenerationResultsReadyKey('');
      setGenerationResults({});
    }
    if (ids.length === 0) { generationResultsKeyRef.current = idsKey; setGenerationResultsReadyKey(idsKey); return () => { active = false; }; }
    void Promise.all(ids.map(async (id) => [id, await window.desktopApi.listGenerationResults(id)] as const)).then((entries) => {
      if (active) {
        setGenerationResults(Object.fromEntries(entries));
        generationResultsKeyRef.current = idsKey;
        setGenerationResultsReadyKey(idsKey);
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [ids, idsKey, tasks, submissionTasks]);
  useEffect(() => {
    if (ids.length === 0) return;
    let active = true;
    const refreshPending = () => {
      const pending = ids.filter((id) => !revisions[id]);
      if (pending.length === 0) return;
      const batch = Array.from({ length: Math.min(20, pending.length) }, (_, index) => pending[(revisionPollOffset.current + index) % pending.length]!);
      revisionPollOffset.current = (revisionPollOffset.current + batch.length) % pending.length;
      void Promise.all(batch.map(async (id) => [id, (await window.desktopApi.listAnalysisRevisions(id))[0]] as const)).then((items) => {
        if (!active) return;
        const completed = items.filter((entry): entry is readonly [string, AnalysisRevision] => Boolean(entry[1]));
        if (completed.length) setRevisions((current) => ({ ...current, ...Object.fromEntries(completed) }));
      }).catch(() => undefined);
    };
    const interval = window.setInterval(refreshPending, 3_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [ids, idsKey, revisions]);
  useEffect(() => { if (focusId && ids.includes(focusId)) setLocalFocusId(focusId); }, [focusId, ids, idsKey]);
  useEffect(() => {
    const timeout = window.setTimeout(() => window.localStorage.setItem(WORKFLOW_DRAFT_KEY, JSON.stringify({ workflowAssetIds, workflowAssetMeta, stage, templateId, generationCount, globalRules, selectedPromptTemplates, separateTemplateText: true, manualPlanPrompts, manualPlanRatios, itemRules, referenceAssetIds, promptItems, collectionReport })), 300);
    return () => window.clearTimeout(timeout);
  }, [collectionReport, generationCount, globalRules, selectedPromptTemplates, manualPlanPrompts, manualPlanRatios, itemRules, referenceAssetIds, promptItems, stage, templateId, workflowAssetIds, workflowAssetMeta]);
  const openGeneratedViewer = async (candidate: GenerationResult) => {
    try {
      // Browse the same candidates shown in the queue, including earlier submissions.
      const results = workflowPhotos.flatMap((photo) => (generationResults[photo.id] ?? []).filter((result) => !deletedResultIds.has(result.id)));
      onOpenViewer(candidate.assetId, workflowAssetIds, { resultId: candidate.id, results });
    } catch { setNotice('无法读取该批生成图片，请稍后重试。'); }
  };

  const analyze = async (assetIds = ids) => {
    const profile = profiles.find((item) => item.purpose === 'vision' && item.enabled && item.isDefault) ?? profiles.find((item) => item.purpose === 'vision' && item.enabled);
    if (!profile) { setNotice('请先在设置中配置并启用视觉分析模型。'); return; }
    if (assetIds.length === 0) { setNotice('请先从图库或看图加入照片到处理队列。'); return; }
    setBusy(true); setNotice('正在加入视觉分析队列…');
    try {
      const batchId = crypto.randomUUID();
      for (const assetId of assetIds) {
        await window.desktopApi.enqueueTask({ kind: 'analysis', assetId, payload: { providerProfileId: profile.id, mode: 'full', batchId, locale: getLocale() } });
      }
      setNotice(`已加入 ${assetIds.length} 张照片的分析任务。`); setStage('optimization');
    } catch (error) { setNotice(`加入视觉分析队列失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { setBusy(false); }
  };
  const retryGeneration = async (failed: PersistedTask[]) => {
    if (submitting.current || failed.length === 0) return;
    if (failed.some((task) => task.errorCode === 'GENERATION_RESULT_UNCERTAIN') && !window.confirm('部分生成请求的远端结果未知。请先在模型服务核对结果和费用；继续重试可能再次计费。确认继续？')) return;
    submitting.current = true;
    setBusy(true);
    try {
      for (const task of failed) {
        const updated = await window.desktopApi.retryTask(task.id);
        setSubmissionTasks((current) => current.map((item) => item.id === task.id ? updated : item));
      }
      const batch = failed[0]!.payload.submissionId ?? failed[0]!.payload.batchId;
      if (typeof batch === 'string') setSubmissionId(batch);
      setNotice(`已重新排队 ${failed.length} 个失败版本，成功版本保留。`);
    } catch (error) { setNotice(`重试失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { submitting.current = false; setBusy(false); }
  };
  const promptForItem = (item: PromptGenerationItem): string => {
    const isDefaultEditPrompt = globalRules.length === DEFAULT_WORKFLOW_RULES.length
      && globalRules.every((rule, index) => rule.id === DEFAULT_WORKFLOW_RULES[index]?.id && rule.text === DEFAULT_WORKFLOW_RULES[index]?.text && rule.enabled === DEFAULT_WORKFLOW_RULES[index]?.enabled);
    return [...selectedPromptTemplates.filter((entry) => !needsTemplatePlan(templates.find((candidate) => candidate.id === entry.id))).map((entry) => composeGenerationPrompt({ templateBody: prepareTemplateRuleBody(entry.body, undefined).body, userInstruction: '' })), ...(isDefaultEditPrompt ? [] : globalRules.filter((rule) => rule.enabled).map((rule) => rule.text)), item.prompt.trim()].filter(Boolean).join('\n');
  };
  const shotDefaults = ['抬手轻遮阳光', '侧头看向远方', '低头拨弄身旁草叶', '微微转身回望', '双手自然置于膝上', '抬头望向天空', '一手轻理发丝', '侧身望向镜头'];
  const shotSettings = (item: PromptGenerationItem) => {
    const intents = [
      readGenerationIntent(item.prompt),
      ...globalRules.filter((rule) => rule.enabled).map((rule) => readGenerationIntent(rule.text)),
      ...selectedPromptTemplates
        .filter((entry) => !needsTemplatePlan(templates.find((candidate) => candidate.id === entry.id)))
        .map((entry) => readGenerationIntent(entry.body))
    ];
    const count = clamp(item.shotCount ?? intents.find((intent) => intent.count !== undefined)?.count ?? generationCount, 1, 8);
    return {
      count,
      samePerson: item.samePerson ?? (count > 1 && intents.some((intent) => intent.samePerson)),
      aspectRatio: item.aspectRatio ?? intents.find((intent) => intent.aspectRatio !== undefined)?.aspectRatio,
      poses: item.shotPoses ?? (intents.some((intent) => intent.varyPose) ? shotDefaults : [])
    };
  };
  const patchPromptItem = (id: string, patch: Partial<PromptGenerationItem>) => {
    setPromptItems((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  };
  const suggestShotPoses = async (item: PromptGenerationItem) => {
    const prompt = promptForItem(item);
    if (!prompt.trim()) { setNotice('请先填写提示词。'); return; }
    setBusy(true);
    try {
      const settings = shotSettings(item);
      const poses = await window.desktopApi.planGenerationShots({ prompt, count: settings.count });
      patchPromptItem(item.id, { shotPoses: poses });
      setNotice(`已规划 ${poses.length} 张的动作，可在提交前修改。`);
    } catch (error) { setNotice(`动作规划失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { setBusy(false); }
  };
  const unresolvedPromptTemplate = () => templates.find((template) =>
    selectedPromptTemplates.some((selected) => selected.id === template.id)
    && (template.compilationStatus === 'pending' || template.compilationStatus === 'failed'));
  const enqueuePromptItems = async (items: PromptGenerationItem[], submissionId: string, profile: ProviderProfile): Promise<number> => {
    const unresolved = items.length ? unresolvedPromptTemplate() : undefined;
    if (unresolved) throw new Error(`模板「${unresolved.name}」仍需完成规则分析，请从模板页查看进度。`);
    let submitted = 0;
    for (const item of items) {
      const prompt = promptForItem(item);
      if (!prompt) throw new Error('请填写批次提示词或这张生图的单独提示词。');
      const { count, aspectRatio, poses, samePerson } = shotSettings(item);
      if (aspectRatio && !/^[1-9]\d?:[1-9]\d?$/u.test(aspectRatio)) {
        throw new Error('请按 3:4 的格式填写宽高比。');
      }
      const hasExistingReference = samePerson && item.referenceAssetIds.length > 0;
      const referenceId = samePerson && !hasExistingReference ? item.anchorResultId : undefined;
      const requiresAnchor = samePerson && !hasExistingReference && count > 1;
      const firstIndex = requiresAnchor && referenceId ? 2 : 1;
      const lastIndex = requiresAnchor && !referenceId ? 1 : count;
      for (let resultIndex = firstIndex; resultIndex <= lastIndex; resultIndex += 1) {
        const composed = poses.length || samePerson || readGenerationIntent(prompt).count !== undefined
          ? composeShotPrompt(prompt, poses[resultIndex - 1] ?? '', Boolean(referenceId || hasExistingReference))
          : prompt;
        const inputSources = item.referenceAssetIds.map(referenceSource);
        const task = await window.desktopApi.enqueueTask({ kind: 'generation', assetId: null, payload: {
          providerProfileId: profile.id, batchId: item.id, submissionId, prompt: composed, templateId: null,
          templateVersion: null, resultIndex, storageMode: 'managed', outputFolderId: item.outputFolderId,
          textItemId: item.id, userInstruction: item.prompt.trim(), ...(aspectRatio ? { aspectRatio } : {}),
          inputSources: referenceId ? [{ kind: 'result' as const, resultId: referenceId }, ...inputSources] : inputSources
        } });
        submitted += 1;
        setSubmissionTasks((current) => [...current.filter((entry) => entry.id !== task.id), task]);
      }
    }
    return submitted;
  };
  const generatePromptItem = async (item: PromptGenerationItem) => {
    if (submitting.current) return;
    if ((promptItemTasks[item.id] ?? []).some((task) => isUnfinished(task))) { setNotice('这项生图任务仍在队列中。'); return; }
    const profile = profiles.find((candidate) => candidate.purpose === 'generation' && candidate.enabled && candidate.id === generationProfileId)
      ?? profiles.find((candidate) => candidate.purpose === 'generation' && candidate.enabled && candidate.isDefault)
      ?? profiles.find((candidate) => candidate.purpose === 'generation' && candidate.enabled);
    if (!profile) { setNotice('请先在设置中配置并启用图片生成模型。'); return; }
    if (!promptForItem(item)) { setNotice('请填写批次提示词或这张生图的单独提示词。'); return; }
    submitting.current = true; setBusy(true);
    const nextSubmissionId = crypto.randomUUID(); setSubmissionTasks([]); setSubmissionId(nextSubmissionId);
    try {
      const count = await enqueuePromptItems([item], nextSubmissionId, profile);
      const settings = shotSettings(item);
      setNotice(settings.samePerson && settings.count > 1 && !item.referenceAssetIds.length && !item.anchorResultId
        ? '首张已排队。完成后选定人物参考，再生成其余动作。'
        : `已将「${item.outputFolderName}」的生图任务加入队列，共 ${count} 个版本。`);
    } catch (error) { setNotice(`加入生图队列失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { submitting.current = false; setBusy(false); }
  };
  const batchPhotoTemplate = selectedPromptTemplates
    .map((entry) => templates.find((template) => template.id === entry.id))
    .find((template) => needsTemplatePlan(template))
    ?? templates.find((template) => template.id === templateId);
  const buildPhotoPrompt = (assetId: string, decision?: TemplateRuleDecision) => {
    const revision = revisions[assetId];
    const template = batchPhotoTemplate;
    const enabled = (itemRules[assetId] ?? []).filter((item) => item.enabled).map((item) => item.text);
    const selectedTargets = new Set(enabled.map((item) => item.split('：', 1)[0]));
    const result = revision?.result;
    const rawAnalysis = result ? { ...result, generativeActions: result.generativeActions.map((action) => ({ ...action, enabled: action.enabled && selectedTargets.has(action.target) })) } : undefined;
    const policy = rawAnalysis ? applyRetouchPlanPolicy(rawAnalysis, template?.plan) : undefined;
    const fragments = selectedPromptTemplates.filter((entry) => entry.id !== template?.id && !needsTemplatePlan(templates.find((candidate) => candidate.id === entry.id)))
      .map((entry) => composeGenerationPrompt({ templateBody: prepareTemplateRuleBody(entry.body, undefined).body, userInstruction: '', analysis: policy?.analysis }));
    const batchText = globalRules.filter((item) => item.enabled).map((item) => item.text);
    return { ...buildPhotoTemplatePrompt(template, rawAnalysis, [...fragments, ...batchText, ...enabled], decision), template, revision };
  };
  const generate = async (onlyAssetId?: string, _force = false, sourceResultId?: string, approvedPlan?: PlannedWorkflowPhoto[]) => {
    if (submitting.current) return;
    if (generationResultsReadyKey !== idsKey) { setNotice('正在读取已有生成版本，请稍后再试。'); return; }
    const profile = profiles.find((item) => item.purpose === 'generation' && item.enabled && item.id === generationProfileId) ?? profiles.find((item) => item.purpose === 'generation' && item.enabled && item.isDefault) ?? profiles.find((item) => item.purpose === 'generation' && item.enabled);
    if (!profile) { setNotice('请先在设置中配置并启用图片生成模型。'); return; }
    const scopedIds = ids.filter((id) => !onlyAssetId || id === onlyAssetId);
    const usable = scopedIds
      .filter((id) => !generationTasks.some((task) => task.assetId === id && isUnfinished(task)))
      .map((assetId) => ({ assetId, revision: revisions[assetId] }));
    const promptQueue = onlyAssetId ? [] : promptItems.filter((item) => !(promptItemTasks[item.id] ?? []).some((task) => isUnfinished(task)));
    const unresolved = promptQueue.length ? unresolvedPromptTemplate() : undefined;
    if (unresolved) { setNotice(`模板「${unresolved.name}」仍需完成规则分析，请从模板页查看进度。`); return; }
    if (usable.length === 0 && promptQueue.length === 0) {
      const activeCount = scopedIds.filter((id) => generationTasks.some((task) => task.assetId === id && isUnfinished(task))).length;
      if (activeCount > 0) setNotice('这些图片已有生成任务，请等待完成后再生成。');
      else setNotice('没有可生成的图片。');
      return;
    }
    if (!approvedPlan && usable.length > 0 && needsTemplatePlan(batchPhotoTemplate)) {
      photoPlanScope.current = { assetId: onlyAssetId, sourceResultId, planId: crypto.randomUUID() };
      setPhotoPlan(usable.map(({ assetId }) => {
        const ruleResult = planTemplateForPhoto(batchPhotoTemplate, revisions[assetId]?.result.facts);
        const manual = Object.hasOwn(manualPlanPrompts, assetId);
        const automatic = buildPhotoPrompt(assetId, ruleResult);
        return {
          assetId, decision: ruleResult, analysis: automatic.revision,
          template: automatic.template ? { id: automatic.template.id, version: automatic.template.version } : null, simpleRule: Boolean(automatic.template?.plan?.ruleBody), batchId: crypto.randomUUID(),
          requestIds: Array.from({ length: generationCount }, () => crypto.randomUUID()), manual,
          status: automatic.error ? 'needs_review' : ruleResult.status,
          reasons: [...ruleResult.reasons, ...(automatic.error ? [automatic.error] : [])],
          automaticPrompt: automatic.prompt, automaticError: automatic.error,
          disabledActionIds: automatic.disabledActionIds, userInstruction: automatic.userInstruction,
          unresolved: (Boolean(automatic.error) && !manual) || automatic.template?.compilationStatus === 'pending' || automatic.template?.compilationStatus === 'failed',
          approved: ruleResult.status === 'ready' && (!automatic.error || manual),
          prompt: manual ? manualPlanPrompts[assetId]! : automatic.prompt,
          aspectRatio: manualPlanRatios[assetId] ?? ruleResult.final_params.aspect_ratio
        };
      }));
      return;
    }
    const approvedPhotos = approvedPlan ? new Map(approvedPlan.filter((item) => item.approved && !item.unresolved && item.prompt.trim()).map((item) => [item.assetId, item])) : null;
    submitting.current = true;
    setBusy(true); setNotice('正在创建提示词并加入生图队列…');
    let submittedCount = 0;
    try {
      const submissionId = approvedPlan ? photoPlanScope.current.planId! : crypto.randomUUID();
      setSubmissionTasks([]);
      setSubmissionId(submissionId);
      const eligible = approvedPhotos ? usable.filter(({ assetId }) => approvedPhotos.has(assetId)) : usable;
      for (const { assetId } of eligible) {
        const composed = buildPhotoPrompt(assetId);
        const planned = approvedPhotos?.get(assetId);
        const template = planned ? planned.template : composed.template;
        const revision = planned ? planned.analysis : composed.revision;
        const { userInstruction, disabledActionIds } = planned ?? composed;
        const prompt = planned?.prompt ?? composed.prompt;
        if (!prompt.trim()) throw new Error('请填写批次提示词、本图提示词或选择模板。');
        const batchId = planned?.batchId ?? crypto.randomUUID();
        const count = planned?.requestIds.length ?? generationCount;
        for (let resultIndex = 1; resultIndex <= count; resultIndex += 1) {
          const inputSources = sourceResultId ? undefined : [{ kind: 'asset' as const, assetId }, ...(referenceAssetIds[assetId] ?? []).map(referenceSource)];
          const task = await window.desktopApi.enqueueTask({ kind: 'generation', assetId, ...(planned ? { requestId: planned.requestIds[resultIndex - 1] } : {}), payload: { providerProfileId: profile.id, batchId, submissionId, prompt, templateId: template?.id ?? null, templateVersion: template?.version ?? null, resultIndex, storageMode, ...(planned?.aspectRatio ? { aspectRatio: planned.aspectRatio } : {}), ...(sourceResultId ? { sourceResultId } : { inputSources }), ...(revision ? { analysisRevisionId: revision.id } : {}), disabledActionIds, userInstruction, ...(approvedPhotos ? { task_type: 'planned', plan_id: submissionId } : {}) } });
          submittedCount += 1;
          setSubmissionTasks((current) => [...current.filter((item) => item.id !== task.id), task]);
        }
      }
      const promptTaskCount = await enqueuePromptItems(promptQueue, submissionId, profile);
      const taskCount = eligible.length * generationCount + promptTaskCount;
      if (approvedPlan) closePhotoPlan();
      setNotice(`已将 ${eligible.length} 张照片和 ${promptQueue.length} 项文字生图加入队列，共 ${taskCount} 个版本。`); setStage('review');
    } catch (error) { setNotice(`已提交 ${submittedCount} 个生成任务；${error instanceof Error ? error.message : String(error)}`); }
    finally { submitting.current = false; setBusy(false); }
  };
  const controlQueue = async (action: 'pause' | 'resume' | 'cancel') => {
    if (queueControlBusy || submitting.current) return;
    const targets = queueTasks.filter((task) => action === 'resume' ? task.status === 'paused'
      : action === 'pause' ? ['queued', 'preparing', 'uploading', 'processing', 'downloading'].includes(task.status)
        : isUnfinished(task));
    if (!targets.length) return;
    setQueueControlBusy(true);
    const updated: PersistedTask[] = [];
    let failed = 0;
    try {
      for (let offset = 0; offset < targets.length; offset += 16) {
        const results = await Promise.allSettled(targets.slice(offset, offset + 16).map((task) => action === 'pause'
          ? window.desktopApi.pauseTask(task.id) : action === 'resume'
            ? window.desktopApi.resumeTask(task.id) : window.desktopApi.cancelTask(task.id)));
        for (const result of results) {
          if (result.status === 'fulfilled') updated.push(result.value);
          else failed += 1;
        }
        if (updated.length) {
          const changed = new Map(updated.map((task) => [task.id, task]));
          setControlledTasks((current) => ({ ...current, ...Object.fromEntries(changed) }));
          setSubmissionTasks((current) => current.map((task) => changed.get(task.id) ?? task));
          setPromptItemTasks((current) => Object.fromEntries(Object.entries(current).map(([id, items]) => [id, items.map((task) => changed.get(task.id) ?? task)])));
        }
      }
      const verb = action === 'pause' ? '暂停' : action === 'resume' ? '继续' : '停止';
      setNotice(failed ? `已${verb} ${updated.length} 项，${failed} 项未能处理；任务状态会继续更新。` : `已${verb} ${updated.length} 项生成任务。`);
    } finally {
      setQueueControlBusy(false);
    }
  };
  return <main className="ai-workflow-page batch-workspace" onDragOver={(event) => { if ((event.target as Element).closest('[data-workflow-asset-id], [data-prompt-generation-item]') && hasAssetDrag(event.dataTransfer)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }} onDrop={(event) => { const target = (event.target as Element).closest<HTMLElement>('[data-workflow-asset-id], [data-prompt-generation-item]'); const rendered = droppedImageReferences(event.dataTransfer); const ids = rendered ?? droppedAssetIds(event.dataTransfer); if (!target || !ids) return; event.preventDefault(); event.stopPropagation(); void addDraggedReferences(target.dataset.promptGenerationItem ?? target.dataset.workflowAssetId!, ids, Boolean(target.dataset.promptGenerationItem), Boolean(rendered)); finishPhotoDrag(); }} onFocusCapture={(event) => { const target = (event.target as HTMLElement).closest<HTMLElement>('[data-workflow-asset-id]'); const id = target?.dataset.workflowAssetId; if (id) { setLocalFocusId(id); onCurrentWorkflowItemChange(id); onFocusAsset(id); } }}>
    <div className="workflow-body" ref={queueViewportRef}>
      <section className="workflow-main">
        <section className="batch-prompt-card"><div><span>批次整体提示词</span><label className="batch-model-choice"><select aria-label="本批生成模型" value={generationProfileId || (profiles.find((item) => item.purpose === 'generation' && item.enabled && item.isDefault) ?? profiles.find((item) => item.purpose === 'generation' && item.enabled))?.id || ''} onChange={(event) => setGenerationProfileId(event.target.value)}>{!profiles.some((item) => item.purpose === 'generation' && item.enabled) && <option value="">尚未配置生成模型</option>}{profiles.filter((item) => item.purpose === 'generation' && item.enabled).map((item) => <option key={item.id} value={item.id}>{item.name}{item.isDefault ? ' · 默认' : ''}</option>)}</select></label></div><div className="batch-prompt-editor" ref={promptEditorRef}>{enablePromptItems && <><button type="button" className="template-prompt-add" aria-label="插入提示词模板" title="组合提示词模板" aria-expanded={templatePickerOpen} onClick={() => setTemplatePickerOpen((value) => !value)}><Plus size={14} /></button>{selectedPromptTemplates.length > 0 && <div className="template-prompt-chips" aria-label="已选模板">{selectedPromptTemplates.map((item) => { const name = templates.find((template) => template.id === item.id)?.name ?? item.id; return <span className="template-prompt-chip" key={item.id} title={name}><span>{name}</span><button type="button" aria-label={`移除模板 ${name}`} title={`移除模板 ${name}`} onClick={() => removePromptTemplate(item)}><X size={11} /></button></span>; })}</div>}</>}<textarea aria-label="批次整体提示词" value={globalRules.filter((item) => item.enabled).map((item) => item.text).join('\n')} onChange={(event) => onGlobalRulesChange([{ id: 'batch-prompt', text: event.target.value, enabled: true }])} placeholder="描述所有照片共有的修图要求" />{enablePromptItems && templatePickerOpen && <div className="template-prompt-picker" role="dialog" aria-label="选择提示词模板"><header><strong>组合模板</strong><select aria-label="模板排序" value={templateOrder} onChange={(event) => { const order = event.target.value as typeof templateOrder; setTemplateOrder(order); try { localStorage.setItem('photoallisai.template-picker-order', order); } catch { /* in-memory order remains */ } }}><option value="recent">最近使用</option><option value="created">创建时间</option><option value="used">使用次数</option><option value="name">名称</option></select><button type="button" aria-label="关闭模板列表" onClick={() => setTemplatePickerOpen(false)}><X size={13} /></button></header><div className="template-prompt-options">{orderedPromptTemplates.map((template) => <label key={template.id}><input type="checkbox" checked={selectedPromptTemplates.some((item) => item.id === template.id)} onChange={() => togglePromptTemplate(template)} /><span><strong>{template.name}</strong><small>{template.description || template.body}</small></span></label>)}{templates.length === 0 && <p>暂无模板</p>}</div></div>}</div></section>
        <div className="batch-queue-toolbar">
          <div className="batch-queue-heading" role="region" aria-label="本批生成进度" aria-live="polite">
            <strong>处理队列 <span>{workflowPhotos.length + promptItems.length} 项</span></strong>
            <span>{submissionTasks.length > 0 ? `本轮任务：完成 ${batchCompleted}/${submissionTasks.length}${batchFailed > 0 ? ` · 失败 ${batchFailed}` : ''}${batchCanceled > 0 ? ` · 已停止 ${batchCanceled}` : ''}${batchRunning > 0 ? ` · 生成中 ${batchRunning}` : ''}${batchQueued > 0 ? ` · 排队 ${batchQueued}` : ''}${batchPaused > 0 ? ` · 已暂停 ${batchPaused}` : ''}` : '尚无本轮任务'}</span>
            {batchPending && <progress aria-label="本批已结束版本" value={batchCompleted + batchFailed + batchCanceled} max={submissionTasks.length} />}
            {batchFailed > 0 && <button className="quiet-button compact" type="button" disabled={busy || batchRunning > 0 || batchQueued > 0 || batchPaused > 0} onClick={() => void retryGeneration(submissionTasks.filter((task) => task.status === 'failed'))}>重试失败</button>}
            {enablePromptItems && <button className="quiet-button compact batch-add-prompt" type="button" aria-label="添加生图队列项" title={outputFolderId ? `在「${outputFolderName}」添加生图项` : '先在图库选择一个关联文件夹'} disabled={busy || !outputFolderId} onClick={() => { const id = crypto.randomUUID(); setPromptItems((items) => [...items, { id, outputFolderId: outputFolderId!, outputFolderName, prompt: '', referenceAssetIds: [] }]); onCurrentWorkflowItemChange(id); setNotice('已添加生图项，可补充这张图的要求。'); }}><Plus size={13} />生图</button>}
          </div>
          <div className="batch-queue-toolbar-actions"><label><span>每项生成</span><input aria-label="默认生成数量" type="number" min="1" max="8" value={generationCount} onChange={(event) => setGenerationCount(clamp(Number(event.target.value) || 1, 1, 8))} /></label><button className="quiet-button compact" type="button" disabled={busy || workflowPhotos.length === 0} onClick={() => void analyze()}><Sparkles size={12} />视觉分析</button><button className={`primary-action compact batch-run-button${queueMode === 'running' ? ' is-running' : ''}`} type="button" aria-label={queueMode === 'running' ? '暂停运行' : queueMode === 'paused' ? '继续运行' : '全部运行'} disabled={busy || queueControlBusy || queueMode === 'idle' && (generationResultsReadyKey !== idsKey || workflowPhotos.length === 0 && promptItems.length === 0)} onClick={() => void (queueMode === 'idle' ? generate() : controlQueue(queueMode === 'running' ? 'pause' : 'resume'))}>{busy ? <><LoaderCircle size={12} className="batch-generation-spinner" />正在提交…</> : queueMode === 'running' ? <><span className="batch-run-status"><LoaderCircle size={12} className="batch-generation-spinner" />全部运行中</span><span className="batch-run-hover"><Pause size={12} />暂停运行</span></> : queueMode === 'paused' ? <><Play size={12} />继续运行</> : <><WandSparkles size={12} />{generationResultsReadyKey !== idsKey ? '读取版本…' : '全部运行'}</>}</button><button className="quiet-button compact" type="button" aria-label={queueMode === 'idle' ? '清空处理列表' : '停止全部生成'} title={queueMode === 'idle' ? '清空处理列表' : '停止当前处理队列的全部未完成生成任务'} disabled={busy || queueControlBusy || queueMode === 'idle' && workflowAssetIds.length === 0 && promptItems.length === 0} onClick={() => { if (queueMode !== 'idle') { void controlQueue('cancel'); return; } onClearAssets(); setPromptItems([]); onCurrentWorkflowItemChange(null); setNotice('已清空处理列表。'); }}>{queueMode === 'idle' ? <X size={12} /> : <Square size={12} fill="currentColor" />}</button></div>
        </div>
        {photoPlan && <dialog ref={photoPlanDialog} className="batch-plan-dialog" aria-labelledby="batch-plan-title" onCancel={(event) => {
          event.preventDefault();
          closePhotoPlan();
        }}>
          <header className="batch-plan-header">
            <div>
              <h2 id="batch-plan-title">处理计划</h2>
              <div className="batch-plan-summary">
                <span className="is-ready">{photoPlan.filter((row) => row.approved && !row.unresolved && row.prompt.trim()).length} 张待生成</span>
                <span className="is-review">{photoPlan.filter((row) => row.status === 'needs_review').length} 张需复核</span>
                <span>{photoPlan.filter((row) => row.status === 'skip').length} 张规则跳过</span>
              </div>
            </div>
            <IconButton label="关闭" onClick={closePhotoPlan}><X size={17} /></IconButton>
          </header>
          <div className="batch-plan-content">
            {orderedPhotoPlan?.map((row) => {
              const photo = workflowPhotos.find((item) => item.id === row.assetId);
              const name = photo?.fileName ?? row.assetId;
              const needsReview = row.status === 'needs_review';
              const skipped = row.status === 'skip';
              return <fieldset className="batch-plan-photo" key={row.assetId} aria-label={name}>
                <div className="batch-plan-photo-head">
                  <span className="batch-plan-thumb">{photo?.thumbnailSrc
                    ? <CatalogImage src={photo.thumbnailSrc} alt="" />
                    : <Image aria-hidden="true" size={19} />}</span>
                  <div className="batch-plan-photo-copy">
                    <strong title={name}>{name}</strong>
                    {row.reasons.length > 0 && <p>{row.reasons.join('；')}</p>}
                  </div>
                  <span className={`batch-plan-status${needsReview ? ' is-review' : skipped ? '' : ' is-ready'}`}>{needsReview ? '需复核' : skipped ? '规则跳过' : '可生成'}</span>
                </div>
                <div className="batch-plan-photo-options">
                  {(!skipped || row.manual || !row.simpleRule) && <label className="batch-plan-include"><input type="checkbox" checked={row.approved} disabled={row.unresolved} onChange={(event) => {
                    setPhotoPlan(photoPlan.map((entry) => entry.assetId === row.assetId ? { ...entry, approved: event.target.checked } : entry));
                  }} /> 加入队列</label>}
                  {!row.simpleRule && row.decision.variant && <p>使用变体 · {row.decision.variant}</p>}
                  {!row.simpleRule && Object.entries(row.decision.filled_slots).map(([name, slot]) => <p key={name}>{name} · {slot.value}（来自规则）</p>)}
                  {(!row.simpleRule || row.aspectRatio) && <label>输出比例 <select aria-label="计划输出比例" value={row.aspectRatio ?? ''} onChange={(event) => {
                    const aspectRatio = event.target.value;
                    setManualPlanRatios((current) => ({ ...current, [row.assetId]: aspectRatio }));
                    setPhotoPlan(photoPlan.map((entry) => entry.assetId === row.assetId ? { ...entry, aspectRatio } : entry));
                  }}><option value="">自动</option>{['1:1', '3:2', '2:3', '16:9', '9:16', '4:3', '3:4'].map((ratio) => <option key={ratio}>{ratio}</option>)}</select></label>}
                  {row.manual && <button className="quiet-button compact" type="button" onClick={() => {
                    setManualPlanPrompts((current) => {
                      const next = { ...current };
                      delete next[row.assetId];
                      return next;
                    });
                    setPhotoPlan(photoPlan.map((entry) => entry.assetId === row.assetId ? {
                      ...entry, prompt: entry.automaticPrompt, manual: false,
                      unresolved: Boolean(entry.automaticError), approved: entry.approved && !entry.automaticError
                    } : entry));
                  }}>恢复自动提示词</button>}
                </div>
                <details className="batch-plan-prompt"><summary>{row.manual ? '手动提示词' : '最终提示词'}</summary>
                  <textarea rows={5} maxLength={50_000} value={row.prompt} onChange={(event) => {
                    const prompt = event.target.value;
                    setManualPlanPrompts((current) => ({ ...current, [row.assetId]: prompt }));
                    setPhotoPlan(photoPlan.map((entry) => entry.assetId === row.assetId ? { ...entry, prompt, manual: true, unresolved: Boolean(prepareTemplateRuleBody(prompt, undefined).error) } : entry));
                  }} />
                </details>
                {developerMode && <div className="batch-plan-debug">
                  <TemplateDebug title="计划使用的原子事实" data={photoFactsDebug(row.analysis)} />
                  <TemplateDebug title="编排输出" data={{
                    planId: photoPlanScope.current.planId, assetId: row.assetId, template: row.template,
                    decision: row.decision, reasons: row.reasons, status: row.status, approved: row.approved,
                    manualPrompt: row.manual, automaticPrompt: row.automaticPrompt, finalPrompt: row.prompt,
                    disabledActionIds: row.disabledActionIds, userInstruction: row.userInstruction, finalParams: { aspectRatio: row.aspectRatio ?? null }
                  }} />
                </div>}
              </fieldset>;
            })}
          </div>
          <footer className="batch-plan-footer">
            {photoPlan.some((row) => row.reasons.some((reason) => reason.startsWith('缺少用于判断'))) &&
              <button className="quiet-button" type="button" onClick={() => {
                const missing = photoPlan.filter((row) => row.reasons.some((reason) => reason.startsWith('缺少用于判断'))).map((row) => row.assetId);
                closePhotoPlan();
                void analyze(missing);
              }}>补充分析</button>}
            <div className="batch-plan-actions">
              <button className="quiet-button" type="button" onClick={closePhotoPlan}>返回修改</button>
              <button className="primary-action" type="button" disabled={busy || !photoPlan.some((row) => row.approved && !row.unresolved && row.prompt.trim())} onClick={() => {
                void generate(photoPlanScope.current.assetId, false, photoPlanScope.current.sourceResultId, photoPlan);
              }}>确认入队</button>
            </div>
          </footer>
        </dialog>}
        {notice && <p className="workflow-notice" role="status">{notice}</p>}
        {workflowPhotos.length === 0 && promptItems.length === 0 ? <div className="workflow-empty">从图库添加照片，或从已选文件夹添加生图项</div> : <div className="batch-queue-list" onClickCapture={(event) => { const button = (event.target as Element).closest<HTMLButtonElement>('.batch-queue-meta > div > button'); if (!button) return; const item = button.closest<HTMLElement>('.batch-queue-item'); if ((button.getAttribute('aria-label')?.startsWith('移除 ') && item?.dataset.workflowAssetId) || (button.getAttribute('aria-label') === '移除生图项' && item?.dataset.promptGenerationItem)) preserveQueuePosition(item.dataset.workflowAssetId ?? item.dataset.promptGenerationItem!); }}>{workflowPhotos.map((photo) => {
            const result = revisions[photo.id]?.result;
            const task = analysisTasks.get(photo.id);
            const imageTasks = latestGenerationTasks(photo.id);
            const completed = imageTasks.filter((item) => item.status === 'completed').length;
            const failed = imageTasks.filter((item) => item.status === 'failed');
            const active = imageTasks.find((item) => isUnfinished(item) && !['queued', 'draft', 'paused'].includes(item.status));
            const pending = imageTasks.filter(isUnfinished);
            const candidates = (generationResults[photo.id] ?? []).filter((candidate) => !deletedResultIds.has(candidate.id));
            const state = imageTasks.length && (active || pending.length || failed.length || candidates.length === 0)
              ? `${active ? taskStage(active) : pending.length ? pending.every((item) => item.status === 'paused') ? '已暂停' : '等待生成' : failed.length ? '生成失败' : imageTasks.every((item) => item.status === 'canceled') ? '已取消' : '生成完成'} · ${completed}/${imageTasks.length}`
              : candidates.length > 0 ? `已生成 · ${candidates.length} 个版本` : task && isUnfinished(task) ? '视觉分析中' : '待生成';
            return <article className={`batch-queue-item${photo.id === effectiveCurrentId ? ' is-active' : ''}`} style={{ '--reference-strip-width': `${Math.min(8, (referenceAssetIds[photo.id]?.length ?? 0) + 2) * 77}px` } as React.CSSProperties} data-workflow-asset-id={photo.id} key={photo.id} onClick={() => { setLocalFocusId(photo.id); onCurrentWorkflowItemChange(photo.id); onFocusAsset(photo.id); }} onContextMenu={(event) => { event.preventDefault(); setLocalFocusId(photo.id); onCurrentWorkflowItemChange(photo.id); onFocusAsset(photo.id); setBatchContextMenu({ x: event.clientX, y: event.clientY, assetId: photo.id }); }}><div className="batch-queue-source">{referenceStrip(photo.id, [photo.id, ...(referenceAssetIds[photo.id] ?? [])], false)}<span className="batch-queue-file"><strong>{photo.fileName}</strong><em>{active && <LoaderCircle size={12} className="batch-generation-spinner" />}{state}</em>{pending.length > 0 && <progress aria-label={`${photo.fileName} 已结束版本`} value={imageTasks.filter((item) => !isUnfinished(item)).length} max={imageTasks.length} />}</span></div><div className="batch-item-settings"><label className="batch-item-instruction"><textarea aria-label={`${photo.fileName} 本图补充要求`} value={(itemRules[photo.id] ?? []).filter((rule) => rule.enabled).map((rule) => rule.text).join('\n')} onClick={(event) => event.stopPropagation()} onChange={(event) => setItemRules((current) => ({ ...current, [photo.id]: [{ id: `prompt-${photo.id}`, text: event.target.value, enabled: true }] }))} placeholder="补充这张图片的独立要求" /></label></div>
            {developerMode && <>
              <TemplateDebug title="原子事实" data={photoFactsDebug(revisions[photo.id])} />
              {imageTasks.length > 0 && <TemplateDebug title="生成任务参数" data={imageTasks.map(generationTaskDebug)} />}
            </>}
            <GenerationTree results={candidates} labelColor={photo.labelColor} onOpen={(candidate) => { void openGeneratedViewer(candidate); }} onDelete={(candidate) => { void deleteGeneratedResult(candidate); }} deletingResultIds={deletingResultIds} onContextMenu={(event, candidate) => setBatchContextMenu({ x: event.clientX, y: event.clientY, assetId: photo.id, resultId: candidate.id })} /><div className="batch-queue-meta"><span>{failed.length > 0 ? <span className="batch-generation-error" role="alert">{failed.length} 个版本失败 · {generationFailureMessage(failed[0]!.errorCode)} <code>{failed[0]!.errorCode}</code> <button type="button" aria-label="复制生成错误" title="复制生成错误" onClick={(event) => { event.stopPropagation(); void navigator.clipboard.writeText(failed.map((item) => `图片：${photo.fileName}\n错误码：${item.errorCode ?? '未知错误'}\n任务 ID：${item.id}`).join('\n\n')); }}><Copy size={13} /></button></span> : result?.catalog.shortDescription ?? ''}</span><div><button type="button" aria-label={`运行 ${photo.fileName}`} title="单独运行此项" disabled={busy || pending.length > 0 || generationResultsReadyKey !== idsKey} onClick={(event) => { event.stopPropagation(); void generate(photo.id); }}><Play size={12} /></button><button type="button" aria-label={`${failed.length ? '重试失败版本' : '再次生成'} ${photo.fileName}`} title={failed.length ? '仅重试失败版本' : '再次生成'} disabled={busy || pending.length > 0} onClick={(event) => { event.stopPropagation(); setLocalFocusId(photo.id); onFocusAsset(photo.id); void (failed.length ? retryGeneration(failed) : generate(photo.id, true)); }}><RotateCcw size={12} /></button><button type="button" aria-label={`移除 ${photo.fileName}`} onClick={(event) => { event.stopPropagation(); onRemoveAsset(photo.id); }}><X size={12} /></button></div></div></article>;

          })}{promptItems.map((item) => {
            const itemTasks = promptItemTasks[item.id] ?? [];
            const failed = itemTasks.filter((task) => task.status === 'failed');
            const pending = itemTasks.filter(isUnfinished);
            const active = pending.find((task) => !['queued', 'draft', 'paused'].includes(task.status));
            const candidates = itemTasks.flatMap((task) => {
              const parsed = generationResultSchema.safeParse(task.result?.generation);
            return parsed.success && !deletedResultIds.has(parsed.data.id) ? [parsed.data] : [];
            }).sort((a, b) => a.createdAt - b.createdAt);
            const done = itemTasks.filter((task) => !isUnfinished(task)).length;
            const state = active ? taskStage(active) : pending.length ? pending.every((task) => task.status === 'paused') ? '已暂停' : '等待生成' : failed.length ? '生成失败' : candidates.length ? `已生成 ${candidates.length} 张` : '待生成';
            return <article className={`batch-queue-item batch-prompt-item${currentWorkflowItemId === item.id ? ' is-active' : ''}`} key={item.id} data-prompt-generation-item={item.id} onClick={() => onCurrentWorkflowItemChange(item.id)}>
              <div className="batch-prompt-input-row" style={{ '--reference-strip-width': `${Math.min(8, item.referenceAssetIds.length + 1) * 77}px` } as React.CSSProperties}>{referenceStrip(item.id, item.referenceAssetIds, true)}<div className="batch-item-settings"><label className="batch-item-instruction"><textarea aria-label="生图提示词" value={item.prompt} onChange={(event) => setPromptItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, prompt: event.target.value } : entry))} placeholder="描述要生成的图片，以及各参考图的用途" /></label></div></div>
              <div className="batch-shot-settings">
                <label>张数 <input type="number" min={1} max={8} value={shotSettings(item).count} onChange={(event) => patchPromptItem(item.id, { shotCount: clamp(Number(event.target.value) || 1, 1, 8) })} /></label>
                <label>比例 <select value={shotSettings(item).aspectRatio ?? ''} onChange={(event) => patchPromptItem(item.id, { aspectRatio: event.target.value })}>
                  <option value="">自动</option>
                  {[...new Set(['1:1', '3:2', '2:3', '16:9', '9:16', '4:3', '3:4', ...(shotSettings(item).aspectRatio ? [shotSettings(item).aspectRatio!] : [])])].map((ratio) => <option key={ratio}>{ratio}</option>)}
                </select></label>
                <label><input type="checkbox" checked={shotSettings(item).samePerson} onChange={(event) => patchPromptItem(item.id, { samePerson: event.target.checked })} /> 同一人物</label>
                {shotSettings(item).samePerson && !item.referenceAssetIds.length && shotSettings(item).count > 1 && (
                  <label>人物参考 <select value={item.anchorResultId ?? ''} onChange={(event) => patchPromptItem(item.id, { anchorResultId: event.target.value || undefined })}>
                    <option value="">先生成第一张，再选定人物</option>
                    {candidates.map((candidate, index) => <option key={candidate.id} value={candidate.id}>结果 {index + 1}</option>)}
                  </select></label>
                )}
                {shotSettings(item).count > 1 && <details><summary>逐张动作</summary><button className="quiet-button" type="button" disabled={busy} onClick={() => void suggestShotPoses(item)}>按提示词规划动作</button><ol>
                  {Array.from({ length: shotSettings(item).count }, (_, index) => (
                    <li key={index}><input aria-label={`第 ${index + 1} 张动作`} value={shotSettings(item).poses[index] ?? ''} onChange={(event) => {
                      const poses = Array.from({ length: shotSettings(item).count }, (_, offset) => shotSettings(item).poses[offset] ?? '');
                      poses[index] = event.target.value;
                      patchPromptItem(item.id, { shotPoses: poses });
                    }} /></li>
                  ))}
                </ol></details>}
              </div>
              {developerMode && <TemplateDebug title="文生图编排输出" data={{
                settings: shotSettings(item), prompt: promptForItem(item),
                referenceAssetIds: item.referenceAssetIds, anchorResultId: item.anchorResultId ?? null,
                tasks: itemTasks.map(generationTaskDebug)
              }} />}
              <GenerationTree results={candidates} onOpen={(candidate) => onOpenViewer(candidate.assetId, [candidate.assetId], { resultId: candidate.id, results: candidates })} onDelete={(candidate) => { void deleteGeneratedResult(candidate); }} deletingResultIds={deletingResultIds} onContextMenu={(event) => event.preventDefault()} />
              <div className="batch-queue-meta"><span>{failed.length ? <span className="batch-generation-error" role="alert">{failed.length} 个版本失败 · {generationFailureMessage(failed[0]!.errorCode)} <code>{failed[0]!.errorCode}</code></span> : `${state}${itemTasks.length ? ` · ${done}/${itemTasks.length}` : ''}`}</span><div><button type="button" aria-label="运行生图项" title="单独运行此项" disabled={busy || pending.length > 0} onClick={(event) => { event.stopPropagation(); void generatePromptItem(item); }}><Play size={12} /></button><button type="button" aria-label="再次生成生图" title="重新生成此项" disabled={busy || pending.length > 0} onClick={() => void generatePromptItem(item)}><RotateCcw size={12} /></button><button type="button" aria-label="移除生图项" title="移除队列项" onClick={() => setPromptItems((current) => current.filter((entry) => entry.id !== item.id))}><X size={12} /></button></div></div>
            </article>;
          })}</div>}
        {referencePicker && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReferencePicker(null); }}><section className="batch-reference-dialog" role="dialog" aria-modal="true" aria-label="添加参考图"><header><strong>添加参考图</strong><button type="button" aria-label="关闭参考图选择" onClick={() => setReferencePicker(null)}><X size={15} /></button></header><input autoFocus aria-label="搜索参考图" value={referencePicker.query} onChange={(event) => setReferencePicker({ ...referencePicker, query: event.target.value })} placeholder="搜索已关联照片的文件名" /><div className="batch-reference-options">{pickerPhotos.filter((photo) => promptItems.some((item) => item.id === referencePicker.itemId) || photo.id !== referencePicker.itemId).map((photo) => <button type="button" key={photo.id} onClick={() => { addReferences(referencePicker.itemId, [photo.id], promptItems.some((item) => item.id === referencePicker.itemId)); setReferencePicker(null); }}><CatalogImage src={photo.thumbnailSrc ?? photo.src} /><span>{photo.fileName}</span></button>)}{pickerPhotos.length === 0 && <p>没有匹配的已关联照片。</p>}</div></section></div>}
        {batchContextMenu && <div className="batch-context-menu" role="menu" aria-label="批量修图操作" style={{ left: Math.min(batchContextMenu.x, window.innerWidth - 220), top: Math.min(batchContextMenu.y, window.innerHeight - 180) }} onPointerDown={(event) => event.stopPropagation()}><button type="button" role="menuitem" onClick={() => { void generate(batchContextMenu.assetId, true); setBatchContextMenu(null); }}><RotateCcw size={13} />从原图再次生成</button>{batchContextMenu.resultId && <button type="button" role="menuitem" onClick={() => { void generate(batchContextMenu.assetId, true, batchContextMenu.resultId); setBatchContextMenu(null); }}><WandSparkles size={13} />基于此版本继续修图</button>}<button type="button" role="menuitem" onClick={() => { void window.desktopApi.revealCatalogAsset(batchContextMenu.assetId); setBatchContextMenu(null); }}><FolderOpen size={13} />打开原图位置</button>{batchContextMenu.resultId && <button type="button" role="menuitem" onClick={() => { void window.desktopApi.revealGenerationResult(batchContextMenu.resultId!); setBatchContextMenu(null); }}><FolderOpen size={13} />打开生成图位置</button>}</div>}
      </section>
    </div>
  </main>;
}

function ShortcutSettingsPanel(): React.JSX.Element {
  const [scope, setScope] = useState<ShortcutScope>('global');
  const [shortcuts, setShortcuts] = useState<Record<ShortcutAction, string>>(() => loadShortcutMap());
  const [editing, setEditing] = useState<ShortcutAction | null>(null);
  const [notice, setNotice] = useState('');
  const save = (next: Record<ShortcutAction, string>) => {
    setShortcuts(next);
    try { window.localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(next)); } catch { /* Keep the in-memory map. */ }
    window.dispatchEvent(new CustomEvent(SHORTCUTS_CHANGED_EVENT, { detail: next }));
  };
  const update = (action: ShortcutAction, value: string) => {
    const definition = shortcutDefinitions.find((item) => item.action === action)!;
    const conflict = shortcutDefinitions.find((item) => item.action !== action && (item.scope === definition.scope || item.scope === 'global' || definition.scope === 'global') && shortcuts[item.action] && shortcuts[item.action] === value);
    if (conflict) { setNotice(`与“${conflict.label}”冲突，请选择其他组合键。`); return; }
    setNotice('');
    save({ ...shortcuts, [action]: value });
    setEditing(null);
  };
  const visible = shortcutDefinitions.filter((item) => item.scope === scope);
  return <section className="settings-section shortcut-settings-section">
    <div className="settings-heading"><div><h2>快捷键</h2><p>点击快捷键输入框后直接按组合键。Command 与 Control 会自动视为同一类修饰键。</p></div><button className="quiet-button compact" type="button" onClick={() => { save({ ...defaultShortcutMap }); setNotice('已恢复默认快捷键'); }}>恢复默认</button></div>
    <div className="shortcut-scope-tabs" role="tablist" aria-label="快捷键范围">{([['global', '全局'], ['catalog', '图库'], ['viewer', '看图'], ['video-editor', '视频编辑'], ['workflow', 'AI 与任务']] as const).map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={scope === value} className={scope === value ? 'is-active' : ''} onClick={() => { setScope(value); setEditing(null); setNotice(''); }}>{label}</button>)}</div>
    <div className="shortcut-editor-list">{visible.map((item) => <div className="shortcut-editor-row" key={item.action}><span><strong>{item.label}</strong><small>{item.description}</small></span><button type="button" className={`shortcut-capture${editing === item.action ? ' is-editing' : ''}`} aria-label={`设置快捷键：${item.label}`} onClick={() => { setEditing(item.action); setNotice('请按下快捷键；按 Backspace 清空，Esc 取消。'); }} onKeyDown={(event) => { if (editing !== item.action) return; event.preventDefault(); event.stopPropagation(); if (event.key === 'Escape') { setEditing(null); setNotice(''); return; } if (event.key === 'Backspace' || event.key === 'Delete') { update(item.action, ''); return; } const value = normalizeShortcutEvent(event.nativeEvent); if (value) update(item.action, value); }}>{editing === item.action ? '请按键…' : shortcuts[item.action] ? shortcutDisplay(shortcuts[item.action]!) : '未设置'}</button></div>)}</div>
    {notice && <p className="shortcut-settings-notice" role="status">{notice}</p>}
  </section>;
}

type SettingsSection = 'theme' | 'appearance' | 'models' | 'workflow' | 'transfer' | 'storage' | 'shortcuts' | 'advanced';
type DockPanelId = 'navigation' | 'ai' | 'agent' | 'details' | 'develop' | 'edit' | 'artwork';
type DockGroups = { left: DockPanelId[]; right: DockPanelId[]; activeLeft: DockPanelId; activeRight: DockPanelId };
type WorkspaceLayoutNode = { kind: 'leaf'; tab: WorkspaceTab } | { kind: 'split'; orientation: 'vertical' | 'horizontal'; ratio: number; first: WorkspaceLayoutNode; second: WorkspaceLayoutNode };
type WorkspaceSplit = { tab: WorkspaceTab; orientation: 'vertical' | 'horizontal'; side: 'before' | 'after'; ratio: number };
const dockPanelInfo: Record<DockPanelId, { label: string; icon: typeof Folder }> = {
  navigation: { label: '图库', icon: LibraryBig },
  ai: { label: 'AI', icon: Bot },
  agent: { label: 'Agent', icon: Sparkles },
  details: { label: '详情', icon: Info },
  develop: { label: '修图', icon: Aperture },
  edit: { label: '剪辑', icon: Clapperboard },
  artwork: { label: '素材', icon: Layers3 }
};
const dockPanelIds = Object.keys(dockPanelInfo) as DockPanelId[];
const defaultDockGroups: DockGroups = { left: ['navigation'], right: ['details', 'develop', 'edit', 'artwork', 'ai', 'agent'], activeLeft: 'navigation', activeRight: 'details' };

function readDockGroups(): DockGroups {
  try {
    const saved = JSON.parse(window.localStorage.getItem('photoallisai.dock-groups.v1') ?? 'null') as Partial<DockGroups> | null;
    if (!saved) return structuredClone(defaultDockGroups);
    const valid = (items: unknown): DockPanelId[] => Array.isArray(items) ? [...new Set(items.filter((item): item is DockPanelId => dockPanelIds.includes(item)))] : [];
    const left = valid(saved?.left);
    const right = valid(saved?.right);
    const assigned = new Set([...left, ...right]);
    for (const panel of dockPanelIds) {
      if (panel !== 'artwork' && !assigned.has(panel)) (panel === 'navigation' ? left : right).push(panel);
    }
    if (!assigned.has('artwork')) {
      const editSide = left.includes('edit') ? left : right;
      editSide.splice(editSide.indexOf('edit') + 1, 0, 'artwork');
    }
    return { left, right, activeLeft: left.includes(saved?.activeLeft as DockPanelId) ? saved!.activeLeft! : left[0]!, activeRight: right.includes(saved?.activeRight as DockPanelId) ? saved!.activeRight! : right[0]! };
  } catch { return structuredClone(defaultDockGroups); }
}

function DockTabs({ side, panels, active, onActivate, onDropPanel, onHidePanel, onAddPanel }: {
  side: 'left' | 'right'; panels: DockPanelId[]; active: DockPanelId;
  onActivate: (panel: DockPanelId) => void;
  onDropPanel: (panel: DockPanelId, side: 'left' | 'right', target: DockPanelId | null) => void;
  onHidePanel: (panel: DockPanelId) => void;
  onAddPanel: (panel: DockPanelId, side: 'left' | 'right') => void;
}): React.JSX.Element {
  const tabBar = useRef<HTMLDivElement>(null);
  const [iconOnly, setIconOnly] = useState(false);
  useLayoutEffect(() => {
    const bar = tabBar.current;
    if (!bar) return;
    const measure = () => {
      if (!bar.clientWidth) return;
      // Measure the full labels even when the visible row already uses icons.
      const wasCompact = bar.classList.contains('is-icon-only');
      bar.classList.remove('is-icon-only');
      const styles = getComputedStyle(bar);
      const available = bar.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
      const tabs = Array.from(bar.children).filter((child) => child.matches('.dock-tab, .dock-tab-add-wrap'));
      const gap = parseFloat(styles.columnGap) || 0;
      const required = tabs.reduce((width, child) => width + child.getBoundingClientRect().width, 0) + gap * Math.max(0, tabs.length - 1);
      bar.classList.toggle('is-icon-only', wasCompact);
      setIconOnly(required > available);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    document.fonts.addEventListener('loadingdone', measure);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', measure);
    };
  }, [panels]);
  const [addOpen, setAddOpen] = useState(false);
  const [draggedPanel, setDraggedPanel] = useState<DockPanelId | null>(null);
  const [dropTarget, setDropTarget] = useState<DockPanelId | 'empty' | null>(null);
  const [contextMenu, setContextMenu] = useState<{ panel: DockPanelId; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close); };
  }, [contextMenu]);
  const hidden = dockPanelIds.filter((panel) => !panels.includes(panel));
  return <div ref={tabBar} className={`dock-tabbar${iconOnly ? ' is-icon-only' : ''}${draggedPanel ? ' is-dragging' : ''}${dropTarget === 'empty' ? ' is-drop-target' : ''}`} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-photoallisai-dock-panel')) { event.preventDefault(); setDropTarget('empty'); } }} onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(null); }} onContextMenu={(event) => { if ((event.target as Element).closest('.dock-tab')) event.preventDefault(); }} onDrop={(event) => {
    const panel = event.dataTransfer.getData('application/x-photoallisai-dock-panel') as DockPanelId;
    if (panel) { event.preventDefault(); onDropPanel(panel, side, null); }
    setDraggedPanel(null); setDropTarget(null);
  }}>
    {panels.map((panel) => {
      const { label, icon: Icon } = dockPanelInfo[panel];
      return <div key={panel} className={`dock-tab${panel === active ? ' is-active' : ''}${draggedPanel === panel ? ' is-dragging' : ''}${dropTarget === panel ? ' is-drop-before' : ''}`} draggable onDragStart={(event) => { setDraggedPanel(panel); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-photoallisai-dock-panel', panel); }} onDragEnd={() => { setDraggedPanel(null); setDropTarget(null); }} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-photoallisai-dock-panel')) { event.preventDefault(); event.stopPropagation(); setDropTarget(panel); } }} onDrop={(event) => { const dragged = event.dataTransfer.getData('application/x-photoallisai-dock-panel') as DockPanelId; if (dragged) { event.preventDefault(); event.stopPropagation(); onDropPanel(dragged, side, panel); } setDraggedPanel(null); setDropTarget(null); }} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setContextMenu({ panel, x: event.clientX, y: event.clientY }); }}>
        <button type="button" className="dock-tab-main" title={label} aria-label={label} aria-pressed={panel === active} onClick={() => onActivate(panel)}><Icon size={13} /><span>{label}</span></button>
      </div>;
    })}
    <div className="dock-tab-add-wrap"><button className="dock-tab-add" type="button" title="添加面板" aria-label="添加面板" aria-expanded={addOpen} onClick={() => setAddOpen((value) => !value)}><Plus size={13} /></button>{addOpen && <div className="dock-tab-add-menu" role="menu">{hidden.map((panel) => { const { label, icon: Icon } = dockPanelInfo[panel]; return <button key={panel} role="menuitem" type="button" onClick={() => { onAddPanel(panel, side); setAddOpen(false); }}><Icon size={13} />{label}</button>; })}</div>}</div>
    {contextMenu && <div className="dock-context-menu" role="menu" style={{ left: Math.min(contextMenu.x, Math.max(8, window.innerWidth - 168)), top: Math.min(contextMenu.y, Math.max(8, window.innerHeight - 48)) }} onPointerDown={(event) => event.stopPropagation()}><button type="button" role="menuitem" onClick={() => { onHidePanel(contextMenu.panel); setContextMenu(null); }}>关闭“{dockPanelInfo[contextMenu.panel].label}”</button></div>}
  </div>;
}

function VideoProjectStorageSettings(): React.JSX.Element {
  const [directory, setDirectory] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    void window.desktopApi.getVideoProjectDirectory().then(setDirectory).catch((error: unknown) => setNotice(String(error)));
  }, []);
  const move = async () => {
    setBusy(true);
    setNotice('');
    try {
      const result = await window.desktopApi.chooseVideoProjectDirectory();
      if (!result) return;
      setDirectory(result.path);
      if (result.path !== directory) setNotice(result.cleanupPending ? '已切换目录，旧目录仍有副本。' : '视频工程已迁移');
    } catch (error) {
      setNotice(String(error).replace(/^Error invoking remote method .*?: (?:Error: )?/u, ''));
    } finally { setBusy(false); }
  };
  return <section className="settings-section" aria-label="视频工程目录">
    <div className="settings-heading"><div><h2>视频工程目录</h2><p>工程自动保存到这里。更换目录时，工程、配乐、LUT 和受管成片会一起迁移。</p></div></div>
    {directory && <code className="project-directory-path">{directory}</code>}
    <div className="cache-actions">
      <button className="secondary-action" type="button" disabled={busy || !directory} onClick={() => void move()}>更换工程目录</button>
      <span role="status">{busy ? '正在选择或迁移工程目录…' : notice}</span>
    </div>
  </section>;
}

function SettingsPage({ onExportPresetsChange, settingsSection, onSettingsSectionChange }: {
  onExportPresetsChange: (presets: ExportPreset[]) => void;
  settingsSection: SettingsSection;
  onSettingsSectionChange: (section: SettingsSection) => void;
}): React.JSX.Element {
  const setSettingsSection = onSettingsSectionChange;
  const developerMode = useDeveloperMode();
  const [developerModeSaving, setDeveloperModeSaving] = useState(false);
  const [developerModeError, setDeveloperModeError] = useState('');
  const [lightroomSource, setLightroomSource] = useState<{ token: string; catalogName: string; sourceRoots: string[] } | null>(null);
  const [lightroomMappings, setLightroomMappings] = useState<LightroomMapping[]>([]);
  const [lightroomPolicy, setLightroomPolicy] = useState<'fill-empty' | 'overwrite'>('fill-empty');
  const [lightroomPreview, setLightroomPreview] = useState<LightroomImportPreview | null>(null);
  const [lightroomBusy, setLightroomBusy] = useState(false);
  const [lightroomMessage, setLightroomMessage] = useState('');
  const settingsContentRef = useRef<HTMLElement>(null);
  const providerNameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { settingsContentRef.current?.scrollTo({ top: 0 }); }, [settingsSection]);
  const [profiles, setProfiles] = useState<ProviderProfile[]>([]);
  const [form, setForm] = useState<SaveProviderProfileInput>(emptyProviderForm);
  const [customHeadersText, setCustomHeadersText] = useState('{}');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [providerDeleteCandidate, setProviderDeleteCandidate] = useState<string | null>(null);
  const [presets, setPresets] = useState<ExportPreset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [presetFormat, setPresetFormat] = useState<ExportPreset['format']>('jpeg');
  const [presetQuality, setPresetQuality] = useState(90);
  const [presetMaxDimension, setPresetMaxDimension] = useState<number | null>(null);
  const [presetMessage, setPresetMessage] = useState('');
  const [cacheStats, setCacheStats] = useState<ImageCacheStats | null>(null);
  const [cacheMessage, setCacheMessage] = useState('');
  const [cacheBusy, setCacheBusy] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticSnapshot | null>(null);
  const [diagnosticMessage, setDiagnosticMessage] = useState('');
  const [diagnosticBusy, setDiagnosticBusy] = useState(false);
  const [integrityBusy, setIntegrityBusy] = useState(false);
  const [generationStorageMode, setGenerationStorageMode] = useState<AppSettings['generationStorageMode']>('managed');
  const [theme, setTheme] = useState<AppSettings['theme']>('system');
  const [centerFileNames, setCenterFileNames] = useState(catalogFileNameCentered);
  const [compareGeneratedParent, setCompareGeneratedParent] = useState(() => localStorage.getItem(GENERATED_IMAGE_COMPARE_KEY) === 'true');
  const [locale, setLocalePreference] = useState<AppSettings['locale']>('zh-CN');
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpMessage, setMcpMessage] = useState('');
  const [cacheMaxBytes, setCacheMaxBytes] = useState(5 * 1024 ** 3);
  const [mergeRawPairs, setMergeRawPairs] = useState(true);
  const [storageMessage, setStorageMessage] = useState('');
  const [storageBusy, setStorageBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState('');
  const [libraryBackupBusy, setLibraryBackupBusy] = useState(false);
  const [backupVerifyBusy, setBackupVerifyBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [trashSummary, setTrashSummary] = useState<GenerationTrashSummary | null>(null);
  const [trashMessage, setTrashMessage] = useState('');
  const [trashBusy, setTrashBusy] = useState(false);
  const [trashConfirmationOpen, setTrashConfirmationOpen] = useState(false);
  useEffect(() => { void window.desktopApi.getMcpStatus().then(setMcp).catch(() => setMcp(null)); }, []);

  useEffect(() => {
    void window.desktopApi.listProviderProfiles().then(setProfiles);
    void window.desktopApi.listExportPresets().then((items) => {
      setPresets(items);
      onExportPresetsChange(items);
    });
    void window.desktopApi.getImageCacheStats().then(setCacheStats);
    void window.desktopApi.getGenerationTrashSummary().then(setTrashSummary);
    void window.desktopApi.getDiagnosticSnapshot().then(setDiagnostics);
    void window.desktopApi.getAppSettings().then((settings) => {
      setGenerationStorageMode(settings.generationStorageMode);
      setTheme(LEGACY_THEME_MAP[settings.theme] ?? settings.theme);
      setLocalePreference(settings.locale);
      setCacheMaxBytes(settings.cacheMaxBytes);
      setMergeRawPairs(settings.mergeRawPairs);
    });
  }, [onExportPresetsChange]);

  useEffect(() => window.desktopApi.onCatalogChanged(() => {
    void window.desktopApi.getAppSettings().then((settings) => {
      setGenerationStorageMode(settings.generationStorageMode);
      setTheme(LEGACY_THEME_MAP[settings.theme] ?? settings.theme);
      setLocalePreference(settings.locale);
      setCacheMaxBytes(settings.cacheMaxBytes);
      setMergeRawPairs(settings.mergeRawPairs);
    });
  }), []);

  const saveStorageMode = async (value: AppSettings['generationStorageMode']) => {
    setGenerationStorageMode(value);
    setStorageBusy(true);
    setStorageMessage('');
    try {
      const saved = await window.desktopApi.saveAppSettings({ generationStorageMode: value, theme, locale, cacheMaxBytes, mergeRawPairs });
      setGenerationStorageMode(saved.generationStorageMode);
      setStorageMessage('存储策略已保存，新加入队列的任务将使用该策略。');
    } catch {
      setStorageMessage('存储策略保存失败，请检查应用权限。');
    } finally {
      setStorageBusy(false);
    }
  };

  const saveTheme = async (value: AppSettings['theme']) => {
    setTheme(value);
    try {
      const saved = await window.desktopApi.saveAppSettings({ generationStorageMode, theme: value, locale, cacheMaxBytes, mergeRawPairs });
      setTheme(saved.theme);
      applyTheme(saved.theme);
      window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: saved.theme }));
    } catch {
      setMessage('主题设置保存失败，请检查应用权限。');
    }
  };

  const saveFileNameAlignment = (centered: boolean) => {
    setCenterFileNames(centered);
    applyCatalogFileNameAlignment(centered);
    try { localStorage.setItem(CATALOG_FILE_NAME_CENTERED_KEY, String(centered)); } catch { /* Keep the current preference for this session. */ }
  };

  const saveMergeRawPairs = async (enabled: boolean) => {
    setMergeRawPairs(enabled);
    try {
      const saved = await window.desktopApi.saveAppSettings({ generationStorageMode, theme, locale, cacheMaxBytes, mergeRawPairs: enabled });
      setMergeRawPairs(saved.mergeRawPairs);
    } catch {
      setMergeRawPairs(!enabled);
      setMessage('RAW 与预览图设置保存失败。');
    }
  };

  const saveGeneratedImageCompare = (enabled: boolean) => {
    setCompareGeneratedParent(enabled);
    try { localStorage.setItem(GENERATED_IMAGE_COMPARE_KEY, String(enabled)); } catch { /* Keep the current preference for this session. */ }
    window.dispatchEvent(new CustomEvent(GENERATED_IMAGE_COMPARE_EVENT, { detail: enabled }));
  };

  const saveCacheMaxBytes = async (value: number) => {
    setCacheMaxBytes(value);
    setCacheBusy(true);
    setCacheMessage('');
    try {
      const saved = await window.desktopApi.saveAppSettings({ generationStorageMode, theme, locale, cacheMaxBytes: value, mergeRawPairs });
      setCacheMaxBytes(saved.cacheMaxBytes);
      setCacheStats(await window.desktopApi.getImageCacheStats());
      setCacheMessage('缓存上限已保存，超出部分已按最近使用时间清理。');
    } catch {
      setCacheMessage('缓存上限保存失败，请检查应用权限。');
    } finally {
      setCacheBusy(false);
    }
  };

  const saveLocale = async (value: Locale) => {
    setLocalePreference(value);
    setLocale(value);
    try {
      const saved = await window.desktopApi.saveAppSettings({ generationStorageMode, theme, locale: value, cacheMaxBytes, mergeRawPairs });
      setLocalePreference(saved.locale);
    } catch {
      setMessage('语言设置保存失败，请检查应用权限。');
    }
  };

  const patchForm = <Key extends keyof SaveProviderProfileInput>(key: Key, value: SaveProviderProfileInput[Key]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setMessage('');
    setProviderDeleteCandidate(null);
  };

  const deleteProvider = async () => {
    if (!form.id) return;
    if (providerDeleteCandidate !== form.id) {
      setProviderDeleteCandidate(form.id);
      setMessage('再次点击确认删除；有运行中任务时无法删除。');
      return;
    }
    setBusy('save');
    try {
      await window.desktopApi.deleteProviderProfile(form.id);
      setProfiles(await window.desktopApi.listProviderProfiles());
      setForm(emptyProviderForm);
      setCustomHeadersText('{}');
      setProviderDeleteCandidate(null);
      setMessage('模型配置及其本地凭据已删除。');
    } catch {
      setMessage('删除失败，请先取消使用此配置的运行中任务。');
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('save');
    try {
      const customHeaders = JSON.parse(customHeadersText) as SaveProviderProfileInput['customHeaders'];
      await window.desktopApi.saveProviderProfile({ ...form, customHeaders });
      setProfiles(await window.desktopApi.listProviderProfiles());
      setForm(emptyProviderForm);
      setCustomHeadersText('{}');
      setMessage('配置已安全保存');
    } catch (error) {
      setMessage(error instanceof SyntaxError ? '自定义请求头必须是有效的 JSON 对象' : '保存失败，请检查必填项、服务地址和自定义请求头');
    } finally {
      setBusy(null);
    }
  };

  const testConnection = async () => {
    setBusy('test');
    try {
      const customHeaders = JSON.parse(customHeadersText) as SaveProviderProfileInput['customHeaders'];
      const result = await window.desktopApi.testProviderConnection({ ...form, customHeaders });
      setMessage(`${result.message}${result.latencyMs > 0 ? ` · ${result.latencyMs} ms` : ''}`);
    } catch (error) {
      setMessage(error instanceof SyntaxError ? '自定义请求头必须是有效的 JSON 对象' : '连接测试失败，请检查配置和自定义请求头');
    } finally {
      setBusy(null);
    }
  };

  const copyDiagnostics = async () => {
    if (!diagnostics) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagnostics, null, 2));
      setDiagnosticMessage('诊断摘要已复制，可直接粘贴给支持团队。');
    } catch {
      setDiagnosticMessage('复制失败，请检查系统剪贴板权限。');
    }
  };
  const exportDiagnostics = async () => {
    setDiagnosticBusy(true);
    try {
      const result = await window.desktopApi.exportDiagnosticSnapshot();
      setDiagnosticMessage(result.canceled ? '已取消诊断文件导出。' : `诊断文件已保存（${result.bytes.toLocaleString()} 字节）。`);
    } catch {
      setDiagnosticMessage('诊断文件导出失败，请检查目标目录权限。');
    } finally {
      setDiagnosticBusy(false);
    }
  };
  const runIntegrityCheck = async () => {
    setIntegrityBusy(true);
    setDiagnosticMessage('');
    try {
      const integrity = await window.desktopApi.runLibraryIntegrityCheck();
      setDiagnostics((current) => current ? { ...current, integrity } : current);
      setDiagnosticMessage(integrity.status === 'healthy' ? '图库完整性检查通过。' : integrity.status === 'warning' ? '检查完成：发现可清理的孤立或回收内容。' : '检查完成：发现需要处理的存储错误。');
    } catch {
      setDiagnosticMessage('图库完整性检查失败，请确认图库磁盘仍可访问。');
    } finally {
      setIntegrityBusy(false);
    }
  };

  const backupDatabase = async () => {
    setBackupBusy(true);
    setBackupMessage('');
    try {
      const result = await window.desktopApi.backupDatabase();
      setBackupMessage(result.canceled ? '已取消数据库备份。' : `数据库快照已保存（${(result.bytes / 1_048_576).toFixed(1)} MB）。`);
    } catch {
      setBackupMessage('数据库备份失败，请确认目标目录可写且磁盘空间充足。');
    } finally {
      setBackupBusy(false);
    }
  };
  const backupCompleteLibrary = async () => {
    setLibraryBackupBusy(true);
    setBackupMessage('');
    try {
      const result = await window.desktopApi.backupLibrary();
      setBackupMessage(result.canceled
        ? '已取消完整图库备份。'
        : `完整图库已备份：数据库 ${(result.databaseBytes / 1_048_576).toFixed(1)} MB，受管结果 ${result.generatedFiles} 个（${(result.generatedBytes / 1_048_576).toFixed(1)} MB）。`);
    } catch {
      setBackupMessage('完整图库备份失败；请确认目标在图库外、空间充足，且受管结果文件完整。');
    } finally {
      setLibraryBackupBusy(false);
    }
  };
  const verifyCompleteLibraryBackup = async () => {
    setBackupVerifyBusy(true);
    setBackupMessage('');
    try {
      const result = await window.desktopApi.verifyLibraryBackup();
      setBackupMessage(result.canceled
        ? '已取消备份验证。'
        : `备份验证通过：数据库 ${(result.databaseBytes / 1_048_576).toFixed(1)} MB，受管结果 ${result.generatedFiles} 个（${(result.generatedBytes / 1_048_576).toFixed(1)} MB）。`);
    } catch {
      setBackupMessage('备份验证失败；清单、数据库或受管结果可能缺失、损坏或互不一致。');
    } finally {
      setBackupVerifyBusy(false);
    }
  };
  const restoreCompleteLibraryBackup = async () => {
    setRestoreBusy(true);
    setBackupMessage('');
    try {
      const result = await window.desktopApi.restoreLibraryBackup();
      setBackupMessage(result.canceled
        ? '已取消图库恢复。'
        : `备份验证并暂存完成：数据库 ${(result.databaseBytes / 1_048_576).toFixed(1)} MB，受管结果 ${result.generatedFiles} 个。应用即将重启。`);
    } catch {
      setBackupMessage('图库恢复未启动；备份包可能损坏、空间不足，或已有恢复正在等待重启。');
    } finally {
      setRestoreBusy(false);
    }
  };

  const emptyGenerationTrash = async () => {
    setTrashBusy(true);
    setTrashMessage('');
    try {
      const report = await window.desktopApi.emptyGenerationTrash();
      setTrashSummary(await window.desktopApi.getGenerationTrashSummary());
      setTrashConfirmationOpen(false);
      setTrashMessage(report.failed > 0
        ? `已永久清理 ${report.purged} 个版本，${report.failed} 个因路径或文件异常而保留。`
        : `已永久清理 ${report.purged} 个版本，释放 ${formatStorageBytes(report.freedBytes)}。`);
    } catch {
      setTrashMessage('回收站清理失败，未完成的版本仍保留，可稍后重试。');
    } finally {
      setTrashBusy(false);
    }
  };

  return (
    <div className="settings-page">
      <aside className="settings-nav">
        <button className={settingsSection === 'theme' ? 'is-active' : ''} type="button" onClick={() => setSettingsSection('theme')} aria-current={settingsSection === 'theme' ? 'page' : undefined}><Palette size={14} />主题</button>
        <button className={settingsSection === 'appearance' ? 'is-active' : ''} type="button" onClick={() => setSettingsSection('appearance')} aria-current={settingsSection === 'appearance' ? 'page' : undefined}><SunMoon size={14} />外观</button>
        <button className={settingsSection === 'models' ? 'is-active' : ''} type="button" onClick={() => setSettingsSection('models')} aria-current={settingsSection === 'models' ? 'page' : undefined}><Bot size={14} />AI 模型</button>
        <button className={settingsSection === 'workflow' ? 'is-active' : ''} type="button" onClick={() => setSettingsSection('workflow')} aria-current={settingsSection === 'workflow' ? 'page' : undefined}><Layers3 size={14} />文件流程</button>
        <button className={settingsSection === 'transfer' ? 'is-active' : ''} type="button" onClick={() => setSettingsSection('transfer')} aria-current={settingsSection === 'transfer' ? 'page' : undefined}><FolderInput size={14} />导入与导出</button>
        <button className={settingsSection === 'storage' ? 'is-active' : ''} type="button" onClick={() => setSettingsSection('storage')} aria-current={settingsSection === 'storage' ? 'page' : undefined}><Folder size={14} />图库与存储</button>
        <button className={settingsSection === 'shortcuts' ? 'is-active' : ''} type="button" onClick={() => setSettingsSection('shortcuts')} aria-current={settingsSection === 'shortcuts' ? 'page' : undefined}><Command size={14} />快捷键</button>
        <button className={settingsSection === 'advanced' ? 'is-active' : ''} type="button" onClick={() => setSettingsSection('advanced')} aria-current={settingsSection === 'advanced' ? 'page' : undefined}><Settings size={14} />高级</button>
      </aside>
      <main className="settings-content" ref={settingsContentRef}>
        {settingsSection === 'workflow' && <FileWorkflowEditor scope={{ folderId: null, albumId: null }} folders={[]} scopeName="全局默认流程" />}
        {settingsSection === 'theme' && <>
          <section className="theme-page-heading"><h1>主题</h1><button className="theme-system-option" type="button" aria-pressed={theme === 'system'} onClick={() => void saveTheme('system')}><SunMoon size={14} /><span>跟随系统外观</span>{theme === 'system' && <Check size={13} />}</button></section>
          <div className="theme-category-list" role="radiogroup" aria-label="应用主题">{THEME_CATEGORIES.map((category) => <section className="theme-category" key={category}><header><h2>{category}</h2><span /></header><div className="theme-gallery">{THEME_PRESETS.filter((preset) => preset.category === category).map((preset) => <button className={`theme-card family-${preset.family} preset-${preset.id}${preset.mode === 'light' ? ' mode-light' : ''}${theme === preset.id ? ' is-selected' : ''}`} type="button" role="radio" aria-checked={theme === preset.id} key={preset.id} onClick={() => void saveTheme(preset.id)}><span className={`theme-preview photo-${preset.image}`} aria-hidden="true"><i /><img src={`./demo/${preset.image}.jpg`} alt="" /><i /></span><span className="theme-card-copy"><strong>{preset.name}</strong><small>{preset.detail}</small></span><span className="theme-card-check"><Check size={13} /></span></button>)}</div></section>)}</div>
        </>}
        {settingsSection === 'appearance' && <>
          <section className="settings-section storage-section"><div className="settings-heading"><h2>界面语言</h2></div><div className="storage-options appearance-options" aria-label="界面语言">{([['zh-CN', '简体中文'], ['en-US', 'English']] as const).map(([value, label]) => <label className={locale === value ? 'is-selected' : ''} key={value}><input type="radio" name="locale" checked={locale === value} onChange={() => void saveLocale(value)} /><span><strong>{label}</strong></span></label>)}</div></section>
          <section className="settings-section storage-section"><div className="settings-heading"><h2>图库</h2></div><div className="storage-options appearance-options"><label className={centerFileNames ? 'is-selected' : ''}><input type="checkbox" checked={centerFileNames} onChange={(event) => saveFileNameAlignment(event.target.checked)} /><span><strong>文件名居中</strong></span></label><label className={mergeRawPairs ? 'is-selected' : ''}><input type="checkbox" checked={mergeRawPairs} onChange={(event) => void saveMergeRawPairs(event.target.checked)} /><span><strong>将 RAW 与预览图视为一张照片</strong><small>同一文件夹内同名的 JPG、HEIC 或 TIFF 与 RAW 合并显示；关闭后分别显示。</small></span></label></div></section>
          <section className="settings-section storage-section"><div className="settings-heading"><h2>看图</h2></div><div className="storage-options appearance-options"><label className={compareGeneratedParent ? 'is-selected' : ''}><input type="checkbox" aria-label="生成图对比" checked={compareGeneratedParent} onChange={(event) => saveGeneratedImageCompare(event.target.checked)} /><span><strong>生成图对比</strong><small>开启后，按住空格对比当前 AI 图所基于的生成图；关闭时对比原图。来源版本缺失时回退到原图。</small></span></label></div></section>
        </>}
        {settingsSection === 'models' && <>
        <section className="provider-layout">
          <div className="provider-list">
            <div className="provider-list-head"><div><strong>已配置服务</strong><span>{profiles.length}</span></div><div className="provider-add-actions"><button className="secondary-action compact" type="button" disabled={busy !== null} onClick={() => { setForm({ ...emptyProviderForm, name: 'ACE Nano Banana', kind: 'acedata-nano-banana', purpose: 'generation', baseUrl: 'https://api.acedata.cloud', modelId: 'nano-banana-pro' }); setCustomHeadersText('{}'); setProviderDeleteCandidate(null); setMessage(''); providerNameRef.current?.focus(); }}><Plus size={14} />ACE Nano Banana</button><button className="primary-action compact" type="button" disabled={busy !== null} onClick={() => { setForm({ ...emptyProviderForm }); setCustomHeadersText('{}'); setProviderDeleteCandidate(null); setMessage(''); providerNameRef.current?.focus(); }}><Plus size={14} />添加服务</button></div></div>
            {profiles.length === 0 ? (
              <div className="provider-empty"><Server size={25} /><strong>尚未配置模型</strong></div>
            ) : profiles.map((profile) => (
              <button className={`provider-item${form.id === profile.id ? ' is-selected' : ''}`} aria-pressed={form.id === profile.id} disabled={busy !== null} key={profile.id} type="button" onClick={() => { setMessage(''); setForm({
                id: profile.id,
                name: profile.name,
                kind: profile.kind,
                purpose: profile.purpose,
                baseUrl: profile.baseUrl,
                modelId: profile.modelId,
                requestTimeoutMs: profile.requestTimeoutMs,
                retryCount: profile.retryCount,
                customHeaders: profile.customHeaders,
                enabled: profile.enabled,
                isDefault: profile.isDefault
              }); setCustomHeadersText(JSON.stringify(profile.customHeaders, null, 2)); setProviderDeleteCandidate(null); }}>
                <span className="provider-icon">{profile.purpose === 'vision' ? <Bot size={16} /> : <WandSparkles size={16} />}</span>
                <span><strong>{profile.name}{profile.isDefault ? ' · 默认' : ''}</strong><small>{profile.purpose === 'vision' ? '聊天/视觉分析' : '图片生成'} · {profile.modelId}</small></span>
                <i className={profile.enabled ? 'is-online' : ''} />
              </button>
            ))}
          </div>

          <form className="provider-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <div className="form-title"><span className="provider-icon"><Plus size={16} /></span><div><strong>{form.id ? '编辑模型配置' : '添加模型配置'}</strong></div></div>
            <div className="form-grid two-columns">
              <label><span>用途</span><select value={form.purpose} onChange={(event) => patchForm('purpose', event.target.value as SaveProviderProfileInput['purpose'])}><option value="vision" disabled={form.kind === 'acedata-nano-banana'}>聊天/视觉分析</option><option value="generation">图片生成模型</option></select></label>
              <label><span>接口类型</span><select value={form.kind} onChange={(event) => { const kind = event.target.value as SaveProviderProfileInput['kind']; patchForm('kind', kind); if (kind === 'acedata-nano-banana') { setForm((current) => ({ ...current, kind, purpose: 'generation', baseUrl: current.baseUrl || 'https://api.acedata.cloud', modelId: current.modelId || 'nano-banana-pro' })); } }}><option value="openai-compatible">OpenAI Compatible</option><option value="nanobanana-compatible">NanoBanana Compatible</option><option value="acedata-nano-banana">ACE Data · Nano Banana</option></select></label>
            </div>
            <label><span>配置名称</span><input ref={providerNameRef} required maxLength={80} placeholder="例如：视觉分析 · 主服务" value={form.name} onChange={(event) => patchForm('name', event.target.value)} /></label>
            <label><span>Base URL</span><input required type="url" placeholder={form.kind === 'acedata-nano-banana' ? 'https://api.acedata.cloud' : 'https://api.example.com/v1'} value={form.baseUrl} onChange={(event) => patchForm('baseUrl', event.target.value)} /><small>{form.kind === 'acedata-nano-banana' ? 'ACE Data Nano Banana 专用接口；程序会调用 /nano-banana/images。' : '远程地址必须使用 HTTPS；本地开发服务可使用 localhost HTTP。'}</small></label>
            <label><span>Model ID</span><input required placeholder="模型标识" value={form.modelId} onChange={(event) => patchForm('modelId', event.target.value)} /></label>
            <div className="form-grid two-columns">
              <label><span>请求超时</span><select aria-label="模型请求超时" value={form.requestTimeoutMs} onChange={(event) => patchForm('requestTimeoutMs', Number(event.target.value))}><option value={30_000}>30 秒</option><option value={60_000}>60 秒</option><option value={120_000}>2 分钟</option><option value={300_000}>5 分钟</option><option value={600_000}>10 分钟</option></select></label>
              <label><span>自动重试</span><select aria-label="模型自动重试次数" value={form.retryCount} onChange={(event) => patchForm('retryCount', Number(event.target.value))}><option value={0}>不重试</option><option value={1}>1 次</option><option value={2}>2 次</option><option value={3}>3 次</option><option value={5}>5 次</option></select><small>适用于视觉分析等可安全重试的请求；付费生成不会自动重发。取消任务会中断等待。</small></label>
            </div>
            <label><span>自定义请求头</span><textarea aria-label="模型自定义请求头" rows={4} spellCheck={false} value={customHeadersText} onChange={(event) => { setCustomHeadersText(event.target.value); setMessage(''); }} /><small>使用 JSON 对象；认证、Cookie、Host、来源及传输层请求头不可覆盖。敏感凭据请只填写 API Key。</small></label>
            <label><span>API Key</span><div className="secret-input"><KeyRound size={14} /><input type="password" autoComplete="off" placeholder={form.id ? '留空以保留已保存凭据' : '输入服务密钥'} value={form.apiKey ?? ''} onChange={(event) => patchForm('apiKey', event.target.value)} /></div><small>密钥保存在应用配置中，不写入图库数据库、日志或导出清单；可随配置迁移到其他设备。</small></label>
            <label className="enabled-row"><input type="checkbox" checked={form.enabled} onChange={(event) => patchForm('enabled', event.target.checked)} /><span>启用此配置</span></label>
            <label className="enabled-row"><input type="checkbox" disabled={!form.enabled} checked={form.enabled && Boolean(form.isDefault)} onChange={(event) => patchForm('isDefault', event.target.checked)} /><span>设为{form.purpose === 'vision' ? '聊天/视觉分析' : '图片生成'}默认配置</span></label>
            <div className="form-feedback" role="status">{message}</div>
            <div className="form-actions">{form.id && <button className="danger-action compact" type="button" disabled={busy !== null} onClick={() => void deleteProvider()}>{providerDeleteCandidate === form.id ? '确认删除' : '删除配置'}</button>}<button className="secondary-action" type="button" disabled={busy !== null} onClick={() => void testConnection()}>{busy === 'test' ? '测试中…' : '测试连接'}</button><button className="primary-action compact" type="submit" disabled={busy !== null}>{busy === 'save' ? '保存中…' : '保存配置'}</button></div>
          </form>
        </section>
        </>}
        {settingsSection === 'transfer' && <>
        <section className="settings-section export-presets-section">
          <div className="settings-heading"><h2>图片导出预设</h2></div>
          <div className="preset-row"><label className="export-preset-name"><span>预设名称</span><input aria-label="导出预设名称" placeholder="例如：客户交付 JPEG" value={presetName} onChange={(event) => { setPresetName(event.target.value); setPresetMessage(''); }} /></label><select aria-label="导出格式" value={presetFormat} onChange={(event) => setPresetFormat(event.target.value as ExportPreset['format'])}><option value="jpeg">JPEG</option><option value="png">PNG</option><option value="original">原格式</option></select><input aria-label="JPEG 质量" type="number" min="1" max="100" disabled={presetFormat !== 'jpeg'} value={presetQuality} onChange={(event) => setPresetQuality(Number(event.target.value))} /><select aria-label="导出尺寸" value={presetMaxDimension ?? ''} onChange={(event) => setPresetMaxDimension(event.target.value ? Number(event.target.value) : null)}><option value="">原始尺寸</option><option value="2048">长边 2048px</option><option value="3840">长边 3840px</option><option value="6000">长边 6000px</option></select><button className="primary-action compact" type="button" disabled={!presetName.trim()} onClick={async () => { try { const saved = await window.desktopApi.saveExportPreset({ name: presetName.trim(), format: presetFormat, quality: presetQuality, maxDimension: presetMaxDimension, conflictPolicy: 'auto-rename', namingPattern: '{name}' }); setPresets((current) => { const next = [...current.filter((item) => item.id !== saved.id), saved]; onExportPresetsChange(next); return next; }); setPresetName(''); setPresetMessage('预设已保存'); } catch { setPresetMessage('名称已存在或保存失败'); } }}>保存预设</button></div>
          <div className="preset-list">{presets.length === 0 ? <small>暂无导出预设</small> : presets.map((preset) => <div className="preset-item" key={preset.id}><span><strong>{preset.name}</strong><small>{preset.format === 'original' ? '原格式' : preset.format.toUpperCase()}{preset.format === 'jpeg' ? ` · 质量 ${preset.quality}` : ''}{preset.maxDimension ? ` · 长边 ${preset.maxDimension}px` : ''} · {preset.conflictPolicy === 'skip' ? '跳过同名' : '自动编号'}</small></span><button type="button" aria-label={`删除导出预设 ${preset.name}`} onClick={async () => { await window.desktopApi.deleteExportPreset(preset.id); setPresets((current) => { const next = current.filter((item) => item.id !== preset.id); onExportPresetsChange(next); return next; }); }}>删除</button></div>)}</div>
          {presetMessage && <div className="form-feedback" role="status">{presetMessage}</div>}
        </section>
        <section className="settings-section lightroom-import-section">
          <div className="settings-heading"><div><h2>导入 Lightroom Classic 评分与颜色标签</h2><p>读取 .lrcat 目录，只更新当前已关联照片的图库记录。</p></div></div>
          <div className="cache-actions"><button className="secondary-action" type="button" disabled={lightroomBusy} onClick={async () => { setLightroomBusy(true); setLightroomMessage(''); try { const selected = await window.desktopApi.chooseLightroomCatalog(); if (selected) { setLightroomSource(selected); setLightroomMappings([]); setLightroomPreview(null); } } catch (error) { setLightroomMessage(error instanceof Error ? error.message : '无法读取目录'); } finally { setLightroomBusy(false); } }}><FolderOpen size={14} />选择 .lrcat 文件</button>{lightroomSource && <strong>{lightroomSource.catalogName}</strong>}</div>
          {lightroomSource && <>
            <div className="lightroom-mappings"><strong>目录位置</strong>{lightroomSource.sourceRoots.map((root) => { const mapping = lightroomMappings.find((item) => item.sourceRoot === root); return <div className="lightroom-mapping" key={root}><span title={root}>{root}</span><button type="button" className="secondary-action compact" disabled={lightroomBusy} onClick={async () => { const targetRoot = await window.desktopApi.chooseLightroomTarget(); if (!targetRoot) return; setLightroomMappings((current) => [...current.filter((item) => item.sourceRoot !== root), { sourceRoot: root, targetRoot }]); setLightroomPreview(null); }}>{mapping ? mapping.targetRoot : '选择当前目录'}</button>{mapping && <button type="button" className="quiet-button" onClick={() => { setLightroomMappings((current) => current.filter((item) => item.sourceRoot !== root)); setLightroomPreview(null); }}>清除映射</button>}</div>; })}</div>
            <div className="lightroom-import-options"><label>已有评分与颜色<select aria-label="Lightroom 导入冲突策略" value={lightroomPolicy} onChange={(event) => { setLightroomPolicy(event.target.value as 'fill-empty' | 'overwrite'); setLightroomPreview(null); }}><option value="fill-empty">仅填补空值</option><option value="overwrite">使用 Lightroom 值覆盖</option></select></label><button type="button" className="secondary-action" disabled={lightroomBusy} onClick={async () => { setLightroomBusy(true); setLightroomMessage(''); try { setLightroomPreview(await window.desktopApi.previewLightroomImport({ token: lightroomSource.token, mappings: lightroomMappings, policy: lightroomPolicy })); } catch (error) { setLightroomMessage(error instanceof Error ? error.message : '预览失败'); } finally { setLightroomBusy(false); } }}>{lightroomBusy ? '读取中…' : '预览匹配结果'}</button></div>
          </>}
          {lightroomPreview && <div className="lightroom-preview"><div className="lightroom-stats"><span>Lightroom 照片 <strong>{lightroomPreview.sourceCount.toLocaleString()}</strong></span><span>已关联照片 <strong>{lightroomPreview.linkedCount.toLocaleString()}</strong></span><span>匹配 <strong>{lightroomPreview.matchedCount.toLocaleString()}</strong></span><span>将更新 <strong>{lightroomPreview.changedCount.toLocaleString()}</strong></span><span>未匹配 <strong>{lightroomPreview.unmatchedCount.toLocaleString()}</strong></span><span>有歧义 <strong>{lightroomPreview.ambiguousCount.toLocaleString()}</strong></span></div>{lightroomPreview.unknownLabels.length > 0 && <p>未识别的颜色名称将跳过：{lightroomPreview.unknownLabels.map((item) => `${item.label}（${item.count}）`).join('、')}</p>}<div className="lightroom-examples">{lightroomPreview.examples.map((item, index) => <div key={index}><strong title={item.fileName}>{item.fileName}</strong><span>{item.ratingBefore} 星 → {item.ratingAfter} 星</span><span>{item.colorBefore ?? '无颜色'} → {item.colorAfter ?? '无颜色'}</span></div>)}</div><button type="button" className="primary-action compact" disabled={lightroomBusy || lightroomPreview.changedCount === 0} onClick={async () => { setLightroomBusy(true); setLightroomMessage(''); try { const result = await window.desktopApi.applyLightroomImport(lightroomPreview.token); setLightroomPreview(null); setLightroomMessage(`已更新 ${result.updated} 张；${result.skipped} 张因图库记录变化而跳过。`); } catch (error) { setLightroomMessage(error instanceof Error ? error.message : '导入失败'); } finally { setLightroomBusy(false); } }}>确认导入 {lightroomPreview.changedCount} 张</button></div>}
          <div className="form-feedback" role="status">{lightroomMessage}</div>
        </section>
        </>}
        {settingsSection === 'storage' && <>
        <VideoProjectStorageSettings />
        <section className="settings-section storage-section">
          <div className="settings-heading"><div><h2>生成结果存储</h2></div></div>
          <div className="storage-options" aria-label="生成结果存储策略">
            <label className={generationStorageMode === 'managed' ? 'is-selected' : ''}><input type="radio" name="generation-storage" checked={generationStorageMode === 'managed'} disabled={storageBusy} onChange={() => void saveStorageMode('managed')} /><span><strong>集中受管（默认）</strong><small>保存到应用图库的 generated 目录，适合统一管理和批量导出。</small></span><Check size={15} /></label>
            <label className={generationStorageMode === 'portable' ? 'is-selected' : ''}><input type="radio" name="generation-storage" checked={generationStorageMode === 'portable'} disabled={storageBusy} onChange={() => void saveStorageMode('portable')} /><span><strong>原图旁便携目录</strong><small>在原图目录创建 _PhotoAllIsAI，不扫描回图库，也不会自动回退。</small></span><Check size={15} /></label>
          </div>
          <div className="form-feedback" role="status">{storageMessage || '便携模式需要原图目录具有写入权限；失败时任务会明确报错。'}</div>
        </section>
        <section className="settings-section cache-section">
          <div className="settings-heading"><div><h2>预览缓存</h2></div><span>{cacheStats ? `${cacheStats.files} 个文件 · ${(cacheStats.bytes / 1_073_741_824).toFixed(2)} GiB` : <><LoaderCircle size={12} className="loading-spinner" />正在读取</>}</span></div>
          <label className="cache-limit"><span><strong>磁盘上限</strong><small>达到上限后优先清理最久未使用的缩略图和屏幕预览。</small></span><select aria-label="预览缓存磁盘上限" value={cacheMaxBytes} disabled={cacheBusy} onChange={(event) => void saveCacheMaxBytes(Number(event.target.value))}><option value={1024 ** 3}>1 GiB</option><option value={5 * 1024 ** 3}>5 GiB</option><option value={10 * 1024 ** 3}>10 GiB</option><option value={20 * 1024 ** 3}>20 GiB</option><option value={50 * 1024 ** 3}>50 GiB</option></select></label>
          <div className="cache-actions"><button className="secondary-action" type="button" disabled={cacheBusy || !cacheStats || cacheStats.bytes === 0} onClick={async () => { setCacheBusy(true); try { const result = await window.desktopApi.pruneImageCache({ maxBytes: 0 }); setCacheMessage(`已清理 ${result.removedFiles} 个缓存文件。`); setCacheStats(await window.desktopApi.getImageCacheStats()); } catch { setCacheMessage('缓存清理失败，请稍后重试。'); } finally { setCacheBusy(false); } }}>{cacheBusy ? '清理中…' : '清理全部可重建缓存'}</button><span role="status">{cacheMessage}</span></div>
        </section>
        <section className="settings-section generation-trash-section">
          <div className="settings-heading"><div><h2>生成版本回收站</h2><p>回收版本仍可在照片的版本页恢复；永久清理不会触碰原图、活动版本或导出文件。</p></div><span>{trashSummary ? <><Trash2 size={14} />{`${trashSummary.resultCount} 个版本 · ${formatStorageBytes(trashSummary.totalBytes)}`}</> : <><LoaderCircle size={12} className="loading-spinner" />正在读取</>}</span></div>
          <div className="generation-trash-row">
            <span><strong>{trashSummary?.resultCount ? '可恢复内容' : '回收站为空'}</strong><small>{trashSummary && (trashSummary.missingFiles > 0 || trashSummary.unsafePaths > 0) ? `${trashSummary.missingFiles} 个文件已缺失 · ${trashSummary.unsafePaths} 个异常路径将被保护性跳过` : '永久清理后无法恢复，版本序号仍不会复用。'}</small></span>
            <button className="danger-action" type="button" disabled={trashBusy || !trashSummary || trashSummary.resultCount === 0} onClick={() => setTrashConfirmationOpen(true)}>清空回收站</button>
          </div>
          <div className="form-feedback" role="status">{trashMessage}</div>
        </section>
        <section className="settings-section backup-section">
          <div className="settings-heading"><div><h2>图库备份</h2><p>完整备份包含数据库和受管生成结果，不包含 API Key。</p></div></div>
          <div className="cache-actions"><button className="secondary-action" type="button" disabled={backupBusy || libraryBackupBusy || backupVerifyBusy || restoreBusy} onClick={() => void backupDatabase()}>{backupBusy ? '备份中…' : '仅备份数据库'}</button><button className="secondary-action" type="button" disabled={backupBusy || libraryBackupBusy || backupVerifyBusy || restoreBusy} onClick={() => void backupCompleteLibrary()}>{libraryBackupBusy ? '备份中…' : '完整图库备份'}</button><button className="secondary-action" type="button" disabled={backupBusy || libraryBackupBusy || backupVerifyBusy || restoreBusy} onClick={() => void verifyCompleteLibraryBackup()}>{backupVerifyBusy ? '验证中…' : '验证备份包'}</button><button className="secondary-action" type="button" disabled={backupBusy || libraryBackupBusy || backupVerifyBusy || restoreBusy} onClick={() => void restoreCompleteLibraryBackup()}>{restoreBusy ? '准备恢复…' : '从完整备份恢复'}</button><span role="status">{backupMessage || '恢复会保留当前图库副本；原图与便携结果不在备份包内。'}</span></div>
        </section>
        </>}
        {settingsSection === 'shortcuts' && <ShortcutSettingsPanel />}
        {settingsSection === 'advanced' && <section className="settings-section settings-info-section">
          <div className="settings-heading"><h2>开发者模式</h2></div>
          <label className="enabled-row">
            <input type="checkbox" aria-label="开发者模式" checked={developerMode} disabled={developerModeSaving} onChange={(event) => {
              const enabled = event.target.checked;
              setDeveloperModeSaving(true);
              setDeveloperModeError('');
              void window.desktopApi.saveAppSettings({ developerMode: enabled })
                .catch(() => setDeveloperModeError('开发者模式设置保存失败。'))
                .finally(() => setDeveloperModeSaving(false));
            }} />
            <span><strong>显示生成调试信息</strong><small>查看规则编译结果、照片原子事实和逐图编排输出。</small></span>
          </label>
          {developerModeError && <p role="status">{developerModeError}</p>}
        </section>}
        {settingsSection === 'advanced' && <section className="settings-section settings-info-section">
          <div className="settings-heading"><h2>MCP</h2></div>
          <label className="enabled-row"><input type="checkbox" aria-label="开启 MCP 服务" checked={mcp?.enabled ?? false} disabled={mcpBusy || !mcp} onChange={(event) => {
            const enabled = event.target.checked; const previous = mcp; setMcpBusy(true); setMcpMessage('');
            void window.desktopApi.setMcpEnabled(enabled).then(setMcp).catch((error: unknown) => { setMcp(previous); setMcpMessage(error instanceof Error ? error.message : 'MCP 设置失败'); }).finally(() => setMcpBusy(false));
          }} /><span><strong>开启 MCP 服务</strong><small>仅监听本机地址，关闭后外部 Agent 无法连接。</small></span></label>
          {mcp?.enabled && <div className="mcp-connection-card"><span><strong>连接地址</strong><code>{mcp.url}</code></span><button className="secondary-action compact" type="button" onClick={() => { void navigator.clipboard.writeText(JSON.stringify({ mcpServers: { PhotoAllIsAI: { url: mcp.url, headers: { Authorization: `Bearer ${mcp.token}` } } } }, null, 2)).then(() => setMcpMessage('连接配置已复制')).catch(() => setMcpMessage('复制失败，请检查剪贴板权限')); }}><Copy size={13} />复制连接配置</button></div>}
          <div className="form-feedback" role="status">{mcpMessage || (mcp?.enabled ? `${mcp.tools} 个工具已开放` : 'MCP 当前关闭')}</div>
        </section>}
        {settingsSection === 'advanced' && <section className="settings-section diagnostics-section">
          <div className="settings-heading"><h2>诊断与维护</h2></div>
          {diagnostics && <div className="diagnostic-health-strip"><span>自动备份：{diagnostics.startupRecovery.automaticBackup.status === 'completed' ? '已完成' : diagnostics.startupRecovery.automaticBackup.status === 'skipped' ? '已跳过' : diagnostics.startupRecovery.automaticBackup.status === 'failed' ? '失败' : '进行中'}</span><span>目录监听：{diagnostics.catalogWatcher.activeWatchers}/{diagnostics.catalogWatcher.watchedFolders}</span><span>监听失败：{diagnostics.catalogWatcher.watchFailures}</span><span>协调失败：{diagnostics.catalogWatcher.reconciliationFailures}</span></div>}
          {diagnostics && <div className="cache-actions"><button className="secondary-action compact" type="button" disabled={integrityBusy} onClick={() => void runIntegrityCheck()}><ShieldCheck size={13} />{integrityBusy ? '检查中…' : '重新检查图库'}</button><button className="secondary-action compact" type="button" onClick={() => void copyDiagnostics()}><Copy size={13} />复制脱敏摘要</button><button className="secondary-action compact" type="button" disabled={diagnosticBusy} onClick={() => void exportDiagnostics()}><Download size={13} />{diagnosticBusy ? '导出中…' : '导出诊断文件'}</button><span role="status">{diagnosticMessage}</span></div>}
          {diagnostics ? <div className="diagnostic-grid"><span>版本<strong>{diagnostics.appVersion}</strong></span><span>图库<strong>{diagnostics.catalog.assets} 张 · 离线 {diagnostics.catalog.offline}</strong></span><span className={`integrity-result is-${diagnostics.integrity.status}`}>完整性<strong>{diagnostics.integrity.status === 'healthy' ? '正常' : diagnostics.integrity.status === 'warning' ? '需关注' : '发现错误'}</strong><small>数据库 {diagnostics.integrity.databaseStatus === 'ok' ? '正常' : diagnostics.integrity.databaseStatus === 'corrupt' ? '损坏' : '无法读取'} · 活动缺失 {diagnostics.integrity.missingActiveFiles} · 孤立 {diagnostics.integrity.unexpectedGeneratedFiles + diagnostics.integrity.unexpectedTrashFiles} · 待恢复 {diagnostics.integrity.pendingGenerationWrites}（异常 {diagnostics.integrity.unsafeGenerationWriteIntents}）</small></span><span>启动恢复<strong>{diagnostics.startupRecovery.trashPurges.recovered + diagnostics.startupRecovery.fileOperations.resolved + diagnostics.startupRecovery.generationWrites.recovered} 项</strong><small>冲突 {diagnostics.startupRecovery.trashPurges.conflicts} · 失败 {diagnostics.startupRecovery.fileOperations.failed + diagnostics.startupRecovery.generationWrites.failed + diagnostics.startupRecovery.trashPurges.failed}</small></span><span>模型<strong>{diagnostics.providers.enabled}/{diagnostics.providers.total} 已启用</strong></span><span>缓存<strong>{(diagnostics.cache.bytes / 1_073_741_824).toFixed(2)} GiB</strong><small>命中 {diagnostics.cache.performance.hits} · 未命中 {diagnostics.cache.performance.misses}</small></span><span>解码<strong>{diagnostics.cache.performance.decodes} 次</strong><small>运行 {diagnostics.cache.performance.activeDecodes} · 排队 {diagnostics.cache.performance.pendingDecodes} · 累计 {Math.round(diagnostics.cache.performance.decodeMsTotal)} ms</small></span><span>后台索引<strong>{diagnostics.backgroundFiles.running} 项</strong><small>目录复查 {diagnostics.catalogWatcher.reconciling ? '进行中' : '空闲'} · 主线程最大延迟 {diagnostics.cache.performance.eventLoopDelayMaxMs} ms</small></span><span>RAW 代理<strong>{diagnostics.cache.raw.imageMagick ? 'ImageMagick' : diagnostics.cache.raw.sips ? 'sips' : '未安装'}</strong><small>原生入口已启用；完整显影仍按发布计划推进</small></span></div> : <small className="inline-loading"><LoaderCircle size={12} className="loading-spinner" />正在读取诊断摘要…</small>}
        </section>}
      </main>
      {trashConfirmationOpen && trashSummary && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !trashBusy) setTrashConfirmationOpen(false); }}><section className="removal-dialog is-destructive" role="alertdialog" aria-modal="true" aria-labelledby="empty-trash-title" aria-describedby="empty-trash-description"><header><span className="dialog-icon"><Trash2 size={17} /></span><div><h2 id="empty-trash-title">永久清理 {trashSummary.resultCount} 个生成版本？</h2><p id="empty-trash-description">将释放约 {formatStorageBytes(trashSummary.totalBytes)}。这些版本及生成上下文会从当前图库永久移除，操作无法撤销。</p></div></header><div className="removal-impact"><CircleAlert size={15} /><span>只清理应用内部生成版本回收站。原图、活动生成版本、便携目录中的活动文件和已导出副本不会被删除。</span></div><footer><button autoFocus className="quiet-button" type="button" disabled={trashBusy} onClick={() => setTrashConfirmationOpen(false)}>取消</button><button className="danger-action" type="button" disabled={trashBusy} onClick={() => void emptyGenerationTrash()}>{trashBusy ? '正在清理…' : '永久清理'}</button></footer></section></div>}
    </div>
  );
}

const taskLabels: Record<PersistedTask['kind'], string> = {
  agent: 'Agent 批处理',
  analysis: '视觉分析',
  'collection-analysis': '相册分析',
  generation: '图片生成',
  export: '导出'
};

const statusLabels: Record<PersistedTask['status'], string> = {
  draft: '草稿', queued: '等待中', preparing: '准备输入', uploading: '上传中',
  processing: '处理中', downloading: '下载中', saving: '保存中', completed: '已完成',
  paused: '已暂停', failed: '失败', canceled: '已取消'
};

function AnalysisFailure({ code, taskId, className = '' }: { code: string | null; taskId?: string; className?: string }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const message = analysisFailureMessage(code);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`视觉分析失败\n原因：${message}\n错误码：${code ?? 'ANALYSIS_FAILED'}${taskId ? `\n任务 ID：${taskId}` : ''}`);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };
  useEffect(() => { setCopyState('idle'); }, [code, taskId]);
  return <span className={`analysis-failure ${className}`} role="alert"><span>{message} <code>{code ?? 'ANALYSIS_FAILED'}</code>{copyState === 'failed' && <small>复制失败，请检查剪贴板权限</small>}</span><button className="analysis-copy-error" type="button" aria-label="复制错误信息" title={copyState === 'copied' ? '已复制错误信息' : '复制错误信息'} onClick={(event) => { event.stopPropagation(); void copy(); }}>{copyState === 'copied' ? <Check size={14} /> : <Copy size={14} />}</button></span>;
}

function taskScope(task: PersistedTask): string {
  if (task.kind === 'analysis') return '单图分析';
  if (task.kind === 'generation') {
    if (typeof task.payload.outputFolderId === 'string') return `文字生图 · 候选 ${typeof task.payload.resultIndex === 'number' ? task.payload.resultIndex : 1}`;
    const count = Array.isArray(task.payload.inputSources) ? task.payload.inputSources.length : 1;
    return `${count > 1 ? `${count} 图合成` : '单图'} · 候选 ${typeof task.payload.resultIndex === 'number' ? task.payload.resultIndex : 1}`;
  }
  if (task.kind === 'collection-analysis') return `${Array.isArray(task.payload.assetIds) ? task.payload.assetIds.length : '多'} 张图片 · 联合分析`;
  if (task.kind === 'export') return `${Array.isArray(task.payload.resultIds) ? task.payload.resultIds.length : '多'} 个版本 · 批量导出`;
  return 'Agent 会话';
}

function taskImageName(task: PersistedTask, photos: Photo[]): string {
  const generated = generationResultSchema.safeParse(task.result?.generation);
  return task.assetFileName ?? photos.find((photo) => photo.id === task.assetId)?.fileName ?? (generated.success ? generated.data.fileName : task.assetId ? `图片 ${task.assetId.slice(0, 8)}` : taskLabels[task.kind]);
}

function taskStage(task: PersistedTask): string {
  if (task.status === 'processing') return task.kind === 'analysis' || task.kind === 'collection-analysis' ? '模型分析中' : task.kind === 'generation' ? '模型生成中' : '执行中';
  return statusLabels[task.status];
}

function exportFailureMessage(errorCode: string): string {
  switch (errorCode) {
    case 'EXPORT_RESULT_NOT_FOUND': return '生成版本不存在';
    case 'EXPORT_NAME_EXISTS': return '目标存在同名文件';
    case 'EXPORT_DECODE_FAILED': return '图片无法解码';
    case 'EXPORT_ENCODE_FAILED': return '图片编码失败';
    case 'EXPORT_SOURCE_CHANGED': return '源文件在导出时发生变化';
    case 'EXPORT_SOURCE_NOT_FILE': return '生成版本不是普通文件';
    default: return '文件写入失败';
  }
}

function exportTaskReport(task: PersistedTask): ExportReport | null {
  return task.kind === 'export' && Array.isArray(task.result?.files) && Array.isArray(task.result?.failures)
    ? task.result as ExportReport : null;
}

function useLiveExportReport(task: PersistedTask | undefined): ExportReport | null {
  const saved = task && exportTaskReport(task);
  const id = task?.kind === 'export' && task.result && !saved ? task.id : undefined;
  const updatedAt = task?.updatedAt;
  const [live, setLive] = useState<ExportReport | null>(null);
  useEffect(() => {
    if (!id) return;
    let active = true;
    void window.desktopApi.getExportTaskReport(id).then((report) => {
      if (active) setLive(report);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [id, updatedAt]);
  return saved ?? (live?.id === id ? live : null);
}

function ExportActivityReport({ task }: { task: PersistedTask }) {
  const report = useLiveExportReport(task);
  if (!task.result) return null;
  return <div className="task-analysis-result">
    成功 {Number(task.result.succeeded) || 0} · 失败 {Number(task.result.failed) || 0}
    {report?.files.map((file) => <p key={file.resultId}>{file.fileName}</p>)}
    {report?.failures.map((failure) => <p key={failure.resultId}>{exportFailureMessage(failure.errorCode)} · {failure.errorCode}</p>)}
  </div>;
}

const fileOperationLabels: Record<FileOperationHistoryItem['kind'], string> = {
  move: '移动原图', copy: '复制原图', rename: '重命名', remove: '从图库移除', trash: '移到系统回收站'
};

const fileOperationStatusLabels: Record<FileOperationHistoryItem['status'], string> = {
  planned: '已计划', executing: '执行中', compensating: '恢复中', undoing: '撤销中', completed: '已完成', undone: '已撤销',
  partial: '部分完成', failed: '失败', compensation_failed: '需处理'
};

function TaskCenterPage({ onCatalogChanged, onOpenViewer: openViewer, photos: providedPhotos }: { onCatalogChanged: () => Promise<void>; onOpenViewer: OpenTaskViewer; photos: Photo[] }): React.JSX.Element {
  const [groups, setGroups] = useState<TaskGroupSummary[]>([]);
  const [membersByGroup, setMembersByGroup] = useState<Record<string, TaskGroupMembersPage>>({});
  const [loadingGroup, setLoadingGroup] = useState<string | null>(null);
  const [groupCursor, setGroupCursor] = useState<TaskGroupPage['nextCursor']>(null);
  const [previousGroupCursors, setPreviousGroupCursors] = useState<Array<TaskGroupPage['nextCursor']>>([]);
  const [memberCursors, setMemberCursors] = useState<Record<string, Array<TaskGroupMembersPage['nextCursor']>>>({});
  const taskItems = [...groups.map((group) => group.first), ...Object.values(membersByGroup).flatMap((page) => page.items)];
  const photos = useTaskPhotos(taskItems, providedPhotos);
  const [nextTaskCursor, setNextTaskCursor] = useState<TaskGroupPage['nextCursor']>(null);
  const [loadingMoreTasks, setLoadingMoreTasks] = useState(false);
  const [groupCounts, setGroupCounts] = useState({ all: 0, running: 0, failed: 0, history: 0, clearable: 0 });
  const operationHistorySignature = useRef('');
  const [fileOperations, setFileOperations] = useState<FileOperationHistoryItem[]>([]);
  const [backgroundFileTasks, setBackgroundFileTasks] = useState<BackgroundFileTask[]>([]);
  const backgroundTaskSignature = useRef('');
  const [message, setMessage] = useState('');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [generationProfiles, setGenerationProfiles] = useState<ProviderProfile[]>([]);
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [providerDraft, setProviderDraft] = useState('');
  const [templateDraft, setTemplateDraft] = useState('');
  const [countDraft, setCountDraft] = useState(1);
  const [undoBusyId, setUndoBusyId] = useState<string | null>(null);
  const [expandedExportTaskId, setExpandedExportTaskId] = useState<string | null>(null);
  const expandedExportTask = expandedExportTaskId
    ? Object.values(membersByGroup).flatMap((page) => page.items).find((task) => task.id === expandedExportTaskId)
    : undefined;
  const expandedExportReport = useLiveExportReport(expandedExportTask);
  const [taskView, setTaskView] = useState<'all' | 'running' | 'failed' | 'history'>('all');
  const [taskCategory, setTaskCategory] = useState<'all' | 'generation' | 'file'>('all');
  const fetchPage = useCallback(() => window.desktopApi.listTaskGroupPage({ category: taskCategory, view: taskView, limit: 30, cursor: groupCursor }), [taskCategory, taskView, groupCursor]);
  const applyTaskPage = (page: TaskGroupPage) => {
    setGroups(page.items);
    setNextTaskCursor(page.nextCursor);
    setGroupCounts({ all: page.totalCount, running: page.runningCount, failed: page.failedCount, history: page.historyCount, clearable: page.clearableCount });
  };
  const refresh = async () => {
    const page = await fetchPage();
    applyTaskPage(page);
    const loaded = Object.keys(membersByGroup);
    const updated = await Promise.all(loaded.map(async (id) => {
      const group = page.items.find((item) => item.id === id);
      return group ? [id, await window.desktopApi.listTaskGroupMembers({ kind: group.kind, batchId: group.batchId, limit: 50, cursor: null })] as const : null;
    }));
    setMembersByGroup(Object.fromEntries(updated.filter((item) => item !== null)));
    setMemberCursors({});
  };
  useEffect(() => {
    let active = true;
    const poll = async () => {
      const [page, operations, background] = await Promise.all([
        fetchPage(),
        window.desktopApi.listFileOperationHistory(),
        window.desktopApi.listBackgroundFileTasks()
      ]);
      if (active) {
        applyTaskPage(page);
        const signature = operations.map((item) => `${item.id}:${item.status}:${item.succeeded}:${item.total}`).join('|');
        if (signature !== operationHistorySignature.current) {
          operationHistorySignature.current = signature;
          setFileOperations(operations);
        }
        const backgroundSignature = background.map((item) => `${item.id}:${item.status}:${item.processed}:${item.total}:${item.updatedAt}`).join('|');
        if (backgroundSignature !== backgroundTaskSignature.current) {
          backgroundTaskSignature.current = backgroundSignature;
          setBackgroundFileTasks(background);
        }
      }
    };
    const safePoll = () => poll().catch(() => { if (active) setMessage('任务加载失败，请稍后重试。'); });
    void safePoll();
    const changed = () => { void safePoll(); };
    window.addEventListener(TASKS_CHANGED_EVENT, changed);
    let timer = 0;
    const schedule = () => {
      const activeTasks = groupCounts.running + backgroundFileTasks.filter((task) => task.status === 'running').length;
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'visible') void safePoll();
        schedule();
      }, activeTasks > 0 ? 2_000 : 10_000);
    };
    schedule();
    return () => { active = false; window.clearTimeout(timer); window.removeEventListener(TASKS_CHANGED_EVENT, changed); };
  }, [fetchPage, backgroundFileTasks, groupCounts.running]);
  useEffect(() => { setGroupCursor(null); setPreviousGroupCursors([]); setGroups([]); setMembersByGroup({}); setNextTaskCursor(null); }, [taskCategory, taskView]);
  useEffect(() => {
    void Promise.all([window.desktopApi.listProviderProfiles(), window.desktopApi.listPromptTemplates()]).then(([profiles, items]) => {
      setGenerationProfiles(profiles.filter((profile) => profile.purpose === 'generation' && profile.enabled));
      setTemplates(items);
    });
  }, []);

  const retryFailedVisibleTasks = async () => {
    try {
      const count = taskCategory === 'generation'
        ? (await window.desktopApi.retryFailedGenerationTasks()).retried
        : await window.desktopApi.retryFailedTasks();
      setMessage(`已重新排队 ${count} 个任务。`);
      window.dispatchEvent(new CustomEvent(TASKS_CHANGED_EVENT));
      await refresh();
    } catch { setMessage('重试失败，请刷新任务后重试。'); }
  };
  const clearFinishedVisibleTasks = async () => {
    try {
      const result = await window.desktopApi.clearTaskHistory({ category: taskCategory, view: taskView });
      const count = result.deletedTasks + result.deletedFileOperations + result.deletedBackgroundTasks;
      if (!count) return;
      setMessage(`已清空 ${count} 条已结束记录。`);
      setGroupCursor(null);
      setPreviousGroupCursors([]);
      setMembersByGroup({});
      setMemberCursors({});
      const [page, operations, background] = await Promise.all([
        window.desktopApi.listTaskGroupPage({ category: taskCategory, view: taskView, limit: 30, cursor: null }),
        window.desktopApi.listFileOperationHistory(),
        window.desktopApi.listBackgroundFileTasks()
      ]);
      applyTaskPage(page);
      setFileOperations(operations);
      setBackgroundFileTasks(background);
      operationHistorySignature.current = operations.map((item) => `${item.id}:${item.status}:${item.succeeded}:${item.total}`).join('|');
      backgroundTaskSignature.current = background.map((item) => `${item.id}:${item.status}:${item.processed}:${item.total}:${item.updatedAt}`).join('|');
      window.dispatchEvent(new CustomEvent(TASKS_CHANGED_EVENT));
    } catch { setMessage('清空失败，请刷新任务后重试。'); }
  };
  const changeGroupPage = async (cursor: TaskGroupPage['nextCursor'], previous: Array<TaskGroupPage['nextCursor']>) => {
    if (loadingMoreTasks) return;
    setLoadingMoreTasks(true);
    try {
      const page = await window.desktopApi.listTaskGroupPage({ category: taskCategory, view: taskView, limit: 30, cursor });
      setGroupCursor(cursor);
      setPreviousGroupCursors(previous);
      applyTaskPage(page);
      setMembersByGroup({});
    } catch {
      setMessage('任务历史加载失败，请重试。');
    } finally {
      setLoadingMoreTasks(false);
    }
  };
  const loadMoreTasks = () => { if (nextTaskCursor) void changeGroupPage(nextTaskCursor, [...previousGroupCursors, groupCursor]); };
  const loadGroupMembers = async (group: TaskGroupSummary, append = false) => {
    const cursor = append ? membersByGroup[group.id]?.nextCursor : null;
    if (append && !cursor) return;
    setLoadingGroup(group.id);
    try {
      const page = await window.desktopApi.listTaskGroupMembers({ kind: group.kind, batchId: group.batchId, limit: 50, cursor });
      setMembersByGroup((current) => ({ ...current, [group.id]: {
        items: page.items,
        nextCursor: page.nextCursor
      } }));
      if (append) setMemberCursors((current) => ({ ...current, [group.id]: [...(current[group.id] ?? []), cursor ?? null] }));
    } catch { setMessage('批次内容加载失败，请重试。'); }
    finally { setLoadingGroup(null); }
  };
  const loadPreviousGroupMembers = async (group: TaskGroupSummary) => {
    const cursors = memberCursors[group.id] ?? [];
    if (!cursors.length) return;
    setLoadingGroup(group.id);
    try {
      const page = await window.desktopApi.listTaskGroupMembers({ kind: group.kind, batchId: group.batchId, limit: 50, cursor: cursors.at(-2) ?? null });
      setMembersByGroup((current) => ({ ...current, [group.id]: page }));
      setMemberCursors((current) => ({ ...current, [group.id]: cursors.slice(0, -1) }));
    } catch { setMessage('批次内容加载失败，请重试。'); }
    finally { setLoadingGroup(null); }
  };
  const undoFileOperation = async (operation: FileOperationHistoryItem) => {
    setUndoBusyId(operation.id);
    setMessage('');
    try {
      const report = await window.desktopApi.undoFileOperation({ operationId: operation.id });
      setMessage(report.status === 'completed'
        ? `已撤销${fileOperationLabels[operation.kind]}，恢复 ${report.undone} 张照片。`
        : `撤销失败：${fileOperationFailureMessage(report.errorCode)}，${report.rolledBack ? '文件已恢复到撤销前状态。' : '请检查操作历史。'}`);
      setFileOperations(await window.desktopApi.listFileOperationHistory());
      await onCatalogChanged();
    } catch (error) {
      const code = error instanceof Error ? error.message : null;
      setMessage(`无法撤销此操作：${fileOperationFailureMessage(code)}。`);
      setFileOperations(await window.desktopApi.listFileOperationHistory());
    } finally {
      setUndoBusyId(null);
    }
  };
  const openPromptEditor = (task: PersistedTask) => {
    const prompt = typeof task.payload.prompt === 'string' ? task.payload.prompt : '';
    setEditingTaskId(task.id);
    setPromptDraft(prompt);
    setProviderDraft(typeof task.payload.providerProfileId === 'string' ? task.payload.providerProfileId : '');
    setTemplateDraft(typeof task.payload.templateId === 'string' ? task.payload.templateId : '');
    const batchId = task.payload.batchId;
    setCountDraft(taskItems.filter((item) => item.kind === 'generation' && item.assetId === task.assetId && item.payload.batchId === batchId && item.status !== 'canceled').length || 1);
    setMessage('');
  };
  const previewTaskTemplate = async (templateId: string) => {
    setTemplateDraft(templateId);
    const task = taskItems.find((item) => item.id === editingTaskId);
    if (!task?.assetId || typeof task.payload.analysisRevisionId !== 'string') return;
    const template = templates.find((item) => item.id === templateId);
    if (templateId && !template) return;
    const revision = (await window.desktopApi.listAnalysisRevisions(task.assetId)).find((item) => item.id === task.payload.analysisRevisionId);
    if (!revision) return;
    const disabledActionIds = new Set(Array.isArray(task.payload.disabledActionIds) ? task.payload.disabledActionIds : []);
    setPromptDraft(composeGenerationPrompt({
      templateBody: template?.body ?? DEFAULT_GENERATION_TEMPLATE_BODY,
      plan: template?.plan,
      analysis: {
        ...revision.result,
        generativeActions: revision.result.generativeActions.map((action) => ({
          ...action, enabled: action.enabled && !disabledActionIds.has(action.id)
        }))
      },
      userInstruction: typeof task.payload.userInstruction === 'string' ? task.payload.userInstruction : ''
    }));
  };
  const savePrompt = async () => {
    if (!editingTaskId || !promptDraft.trim()) return;
    setEditBusy(true);
    try {
      const task = taskItems.find((item) => item.id === editingTaskId);
      if (!task || typeof task.payload.batchId !== 'string' || !task.assetId) throw new Error('TASK_NOT_FOUND');
      let prompt = promptDraft;
      let templateId: string | null = typeof task.payload.templateId === 'string' ? task.payload.templateId : null;
      let templateVersion: number | null = typeof task.payload.templateVersion === 'number' ? task.payload.templateVersion : null;
      if (templateDraft !== (templateId ?? '')) {
        const template = templates.find((item) => item.id === templateDraft);
        const revisionId = task.payload.analysisRevisionId;
        if ((!templateDraft ? false : !template) || typeof revisionId !== 'string') throw new Error('TASK_TEMPLATE_CONTEXT_MISSING');
        const revision = (await window.desktopApi.listAnalysisRevisions(task.assetId)).find((item) => item.id === revisionId);
        if (!revision) throw new Error('TASK_TEMPLATE_CONTEXT_MISSING');
        const disabledActionIds = new Set(Array.isArray(task.payload.disabledActionIds) ? task.payload.disabledActionIds : []);
        const analysis: AnalysisResult = {
          ...revision.result,
          generativeActions: revision.result.generativeActions.map((action) => ({
            ...action,
            enabled: action.enabled && !disabledActionIds.has(action.id)
          }))
        };
        prompt = composeGenerationPrompt({
          templateBody: template?.body ?? DEFAULT_GENERATION_TEMPLATE_BODY,
          plan: template?.plan,
          analysis,
          userInstruction: typeof task.payload.userInstruction === 'string' ? task.payload.userInstruction : ''
        });
        templateId = template?.id ?? null;
        templateVersion = template?.version ?? null;
      }
      const batchTaskIds = taskItems.filter((item) =>
        item.kind === 'generation' && item.status === 'queued' && item.assetId === task.assetId && item.payload.batchId === task.payload.batchId
      ).map((item) => item.id);
      await window.desktopApi.updateQueuedGenerationTasks({
        taskIds: batchTaskIds, providerProfileId: providerDraft, prompt, templateId, templateVersion,
        resize: { batchId: task.payload.batchId, assetId: task.assetId, count: countDraft }
      });
      setEditingTaskId(null);
      setMessage('等待任务的模型、模板、提示词和生成数量已更新。');
      await refresh();
    } catch {
      setMessage('任务已开始或内容无效，无法继续修改。');
    } finally {
      setEditBusy(false);
    }
  };

  const categoryOperations = taskCategory === 'generation' ? [] : fileOperations;
  const categoryBackground = taskCategory === 'generation' ? [] : backgroundFileTasks;
  const running = groupCounts.running
    + categoryOperations.filter((operation) => ['planned', 'executing', 'compensating', 'undoing'].includes(operation.status)).length
    + categoryBackground.filter((task) => task.status === 'running' || task.status === 'paused').length;
  const failed = groupCounts.failed + categoryOperations.filter((operation) => ['failed', 'partial', 'compensation_failed'].includes(operation.status)).length + categoryBackground.filter((task) => task.status === 'failed').length;
  const clearable = taskView !== 'running' && (groupCounts.clearable > 0
    || categoryOperations.some((operation) => ['failed', 'partial', 'compensation_failed'].includes(operation.status)
      || taskView !== 'failed' && ['completed', 'undone'].includes(operation.status))
    || categoryBackground.some((task) => task.status === 'failed' || taskView !== 'failed' && task.status === 'completed'));
  const onOpenViewer: OpenTaskViewer = (assetId, assetIds, options) => openViewer(assetId, assetIds, options ?? { target: 'latest-ai' });
  const filteredOperations = categoryOperations.filter((operation) => taskView === 'all' || (taskView === 'running' ? ['planned', 'executing', 'compensating', 'undoing'].includes(operation.status)
    : taskView === 'failed' ? ['failed', 'partial', 'compensation_failed'].includes(operation.status)
      : ['completed', 'undone', 'partial', 'failed', 'compensation_failed'].includes(operation.status)));
  const filteredBackground = categoryBackground.filter((task) => taskView === 'all' || (taskView === 'running' ? task.status === 'running' || task.status === 'paused' : taskView === 'failed' ? task.status === 'failed' : task.status === 'completed' || task.status === 'failed'));
  const timeline = [
    ...groups.map((batch) => ({ kind: 'task' as const, batch, createdAt: batch.createdAt, priority: batch.priority })),
    ...filteredOperations.map((operation) => ({ kind: 'file' as const, operation, createdAt: operation.createdAt, priority: operation.status === 'planned' ? 1 : ['executing', 'compensating', 'undoing'].includes(operation.status) ? 0 : 3 })),
    ...filteredBackground.map((task) => ({ kind: 'background' as const, task, createdAt: task.startedAt, priority: task.status === 'running' ? 0 : task.status === 'paused' ? 1 : 3 }))
  ].sort((a, b) => a.priority - b.priority || b.createdAt - a.createdAt);
  const visibleTotal = groupCounts.all + categoryOperations.length + categoryBackground.length;
  const ended = groupCounts.history
    + categoryOperations.filter((operation) => ['completed', 'undone', 'partial', 'failed', 'compensation_failed'].includes(operation.status)).length
    + categoryBackground.filter((task) => task.status === 'completed' || task.status === 'failed').length;

  return (
    <TaskActions tasks={taskItems} groups={groups} onOpenViewer={onOpenViewer} onEditTask={openPromptEditor}>
    <div className="task-center-page">
      <nav className="task-view-switch" aria-label="筛选任务">{([
        ['all', '全部', visibleTotal], ['running', '运行中', running], ['failed', '失败', failed], ['history', '已结束', ended]
      ] as const).map(([value, label, count]) => <button type="button" key={value} aria-label={label} aria-pressed={taskView === value} onClick={() => setTaskView(value)}>{label}<span className="task-tab-count">{count}</span></button>)}<div className="task-toolbar-actions"><div className="task-category-switch" role="group" aria-label="任务分类">{([['all', '全部'], ['generation', '生成'], ['file', '文件']] as const).map(([value, label]) => <button key={value} type="button" aria-label={`${label}分类`} aria-pressed={taskCategory === value} onClick={() => setTaskCategory(value)}>{label}</button>)}</div>{(taskView === 'all' || taskView === 'failed') && <button className="quiet-button" type="button" disabled={taskCategory === 'file' || groupCounts.failed === 0} onClick={() => void retryFailedVisibleTasks()}><RotateCcw size={13} />重试</button>}<TaskClearButton disabled={!clearable} onClear={() => void clearFinishedVisibleTasks()} /></div></nav>
      {message && <span className="task-feedback" role="status">{message}</span>}
      {editingTaskId && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !editBusy) setEditingTaskId(null); }}><form className="rename-dialog task-prompt-editor" role="dialog" aria-modal="true" aria-labelledby="task-prompt-title" onSubmit={(event) => { event.preventDefault(); void savePrompt(); }}><header><div><span className="dialog-icon"><FilePenLine size={16} /></span><div><h2 id="task-prompt-title">编辑等待任务</h2><p>修改只作用于尚未开始的任务；同批生成数量会安全增减队尾任务。</p></div></div><IconButton label="关闭提示词编辑器" disabled={editBusy} onClick={() => setEditingTaskId(null)}><X size={15} /></IconButton></header><div className="form-grid two-columns"><label className="rename-field"><span>生成模型</span><select aria-label="任务生成模型" value={providerDraft} onChange={(event) => setProviderDraft(event.target.value)}>{generationProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label><label className="rename-field"><span>生成数量</span><input aria-label="任务生成数量" type="number" min="1" max="20" value={countDraft} onChange={(event) => setCountDraft(Number(event.target.value))} /></label></div><label className="rename-field"><span>提示词模板</span><select aria-label="任务提示词模板" value={templateDraft} disabled={!taskItems.find((item) => item.id === editingTaskId)?.payload.analysisRevisionId} onChange={(event) => void previewTaskTemplate(event.target.value)}><option value="">保留当前通用方案</option>{templates.map((template) => <option key={template.id} value={template.id}>{template.name} · V{template.version}</option>)}</select></label><label className="rename-field"><span>最终生成提示词</span><textarea autoFocus value={promptDraft} maxLength={50_000} onChange={(event) => setPromptDraft(event.target.value)} /></label><footer><span>{promptDraft.length.toLocaleString()} / 50,000</span><div><button className="quiet-button" type="button" disabled={editBusy} onClick={() => setEditingTaskId(null)}>取消</button><button className="primary-action compact" type="submit" disabled={!providerDraft || !promptDraft.trim() || countDraft < 1 || countDraft > 20 || editBusy}>{editBusy ? '保存中…' : '保存修改'}</button></div></footer></form></div>}
      <div className="task-center-scroll">
      <div className="task-table">
        {timeline.length === 0 ? (
          <div className="task-empty"><Clock3 size={30} /><h2>{visibleTotal ? '当前筛选下暂无记录' : '暂无记录'}</h2><p>{nextTaskCursor ? '可继续加载任务记录。' : '开始生成或执行文件操作后，在这里查看记录。'}</p></div>
        ) : timeline.map((entry) => {
          if (entry.kind === 'background') {
            const task = entry.task;
            return <div className="operation-history-row" key={`background:${task.id}`}>
              <span><strong>{task.label}</strong><small>{task.error ?? (task.total === null ? `已处理 ${task.processed.toLocaleString()} 项` : `${task.processed.toLocaleString()} / ${task.total.toLocaleString()} 项`)}</small></span>
              <span className={`operation-state state-${task.status}`}>{task.status === 'running' ? '处理中' : task.status === 'paused' ? '已暂停' : task.status === 'completed' ? '已完成' : '失败'}</span>
              <span>{task.total === null ? task.processed.toLocaleString() : `${task.processed}/${task.total}`}</span>
              <time>{new Date(task.startedAt).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</time>
              <span className="operation-actions">{task.label === '图片尺寸索引' && (task.status === 'running' || task.status === 'paused') && <IconButton label={task.status === 'paused' ? '继续图片尺寸索引' : '暂停图片尺寸索引'} onClick={() => void window.desktopApi.setCatalogDimensionIndexPaused(task.status !== 'paused').catch(() => setMessage('无法更改图片尺寸索引状态。'))}>{task.status === 'paused' ? <Play size={13} /> : <Pause size={13} />}</IconButton>}</span>
            </div>;
          }
          if (entry.kind === 'file') {
            const operation = entry.operation;
            return <div className="operation-history-row" key={`file:${operation.id}`}>
              <span><strong>{fileOperationLabels[operation.kind]}</strong><small>{operation.fileNames.join('、')}{operation.total > operation.fileNames.length ? ` 等 ${operation.total} 项` : ''}</small></span>
              <span className={`operation-state state-${operation.status}`}>{fileOperationStatusLabels[operation.status]}</span>
              <span>{operation.succeeded}/{operation.total}</span>
              <time>{new Date(operation.createdAt).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</time>
              <span className="operation-actions">{operation.undoable && <IconButton label={`撤销${fileOperationLabels[operation.kind]}`} disabled={undoBusyId !== null} onClick={() => void undoFileOperation(operation)}><RotateCcw size={13} /></IconButton>}</span>
            </div>;
          }
          const batch = entry.batch;
          const page = membersByGroup[batch.id];
          const batchTasks = page?.items ?? [batch.first];
          return <TaskBatchGroup key={batch.id} tasks={batchTasks} summary={batch} photos={photos} onOpenViewer={onOpenViewer} onOpenChange={(open) => {
            if (open && !membersByGroup[batch.id]) void loadGroupMembers(batch);
          }}>{() => <>{!page && <div className="task-load-more">{loadingGroup === batch.id ? '正在加载批次…' : <button className="secondary-action compact" type="button" onClick={() => void loadGroupMembers(batch)}>重新加载</button>}</div>}{page?.items.map((task) => {
          const reportOpen = expandedExportTaskId === task.id;
          const report = reportOpen ? expandedExportReport ?? exportTaskReport(task) : exportTaskReport(task);
          const exportProgress = task.kind === 'export' && task.result ? task.result as ExportProgress : null;
          return <Fragment key={task.id}>
          <div className="task-table-row" data-task-id={task.id}>
            <span className="task-kind"><button className="task-member-preview task-table-preview" data-label-color={photos.find((photo) => photo.id === task.assetId)?.labelColor ?? undefined} type="button" disabled={!photos.find((photo) => photo.id === task.assetId)} onClick={() => { if (task.assetId) onOpenViewer(task.assetId, batchTasks.flatMap((item) => item.assetId ? [item.assetId] : [])); }} aria-label={`预览 ${taskImageName(task, photos)}`}>{(photos.find((photo) => photo.id === task.assetId)?.thumbnailSrc || photos.find((photo) => photo.id === task.assetId)?.src) ? <img className="task-item-thumbnail" src={photos.find((photo) => photo.id === task.assetId)!.thumbnailSrc || photos.find((photo) => photo.id === task.assetId)!.src} alt={taskImageName(task, photos)} /> : <TaskKindIcon kind={task.kind} />}</button><span><strong title={taskImageName(task, photos)}>{taskImageName(task, photos)}</strong><small>{taskLabels[task.kind]}</small></span></span>
            <span className="task-scope">{taskScope(task)}</span>
            <span className={`task-state state-${task.status}`}>{taskStage(task)}</span>
            <span>{task.attempt + 1}</span>
            <time dateTime={new Date(task.updatedAt).toISOString()}>{formatTaskTime(task.updatedAt)}</time>
            <span className="task-row-actions">
              {exportProgress && <IconButton label={reportOpen ? '收起导出报告' : '查看导出报告'} active={reportOpen} pressed={reportOpen} onClick={() => setExpandedExportTaskId(reportOpen ? null : task.id)}>{reportOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</IconButton>}
            </span>
          </div>
          {task.status === 'failed' && (task.kind === 'analysis' || task.kind === 'collection-analysis') && <AnalysisFailure code={task.errorCode} taskId={task.id} className="task-analysis-failure" />}
          <TaskAnalysisResult task={task} />
          <TaskOutput task={task} photos={photos} batchTasks={batchTasks} onOpenViewer={onOpenViewer} />
          {task.status === 'failed' && task.kind !== 'analysis' && task.kind !== 'collection-analysis' && <div className="task-analysis-failure" role="alert">{task.kind === 'export' ? exportFailureMessage(task.errorCode ?? '') : task.kind === 'generation' ? generationFailureMessage(task.errorCode) : '任务执行失败'} <code>{task.errorCode}</code></div>}
          {reportOpen && exportProgress && <section className="export-task-report" aria-label="导出报告">
            <header><span><strong>导出报告</strong><small>{exportProgress.canceled ? '已取消' : task.status === 'processing' ? '正在导出' : exportProgress.failed > 0 ? '部分项目未导出' : '所有文件均已导出'}</small></span><button className="secondary-action compact" type="button" onClick={async () => { if (!await window.desktopApi.revealExportDestination(task.id)) setMessage('导出目录已移动或暂时无法打开。'); }}><FolderOpen size={13} />打开导出目录</button></header>
            <div className="export-report-summary"><span>总计 <strong>{exportProgress.total}</strong></span><span>成功 <strong>{exportProgress.succeeded}</strong></span><span className={exportProgress.failed > 0 ? 'has-failures' : ''}>失败 <strong>{exportProgress.failed}</strong></span></div>
            <div className="export-report-files">
              {report?.files.slice(0, 100).map((file) => <div key={file.resultId}><Check size={12} /><span>{file.fileName}</span><em>已导出</em></div>)}
              {report?.failures.slice(0, 100).map((failure) => <div className="is-failed" key={failure.resultId}><CircleAlert size={12} /><span>{exportFailureMessage(failure.errorCode)}</span><em>{failure.errorCode}</em></div>)}
              {report && report.files.length + report.failures.length > 200 && <div className="is-empty">仅显示前 100 条成功与失败记录</div>}
              {report && report.files.length === 0 && report.failures.length === 0 && <div className="is-empty">任务取消前没有发布文件</div>}
            </div>
          </section>}
          </Fragment>;
        })}{page && (page.nextCursor || (memberCursors[batch.id]?.length ?? 0) > 0) && <div className="task-load-more">{(memberCursors[batch.id]?.length ?? 0) > 0 && <button className="secondary-action compact" type="button" disabled={loadingGroup === batch.id} onClick={() => void loadPreviousGroupMembers(batch)}>上一页</button>}{page.nextCursor && <button className="secondary-action compact" type="button" disabled={loadingGroup === batch.id} onClick={() => void loadGroupMembers(batch, true)}>{loadingGroup === batch.id ? '加载中…' : '下一页'}</button>}</div>}</>}</TaskBatchGroup>;
        })}
        {(nextTaskCursor || previousGroupCursors.length > 0) && <div className="task-load-more">{previousGroupCursors.length > 0 && <button className="secondary-action compact" type="button" disabled={loadingMoreTasks} onClick={() => void changeGroupPage(previousGroupCursors.at(-1) ?? null, previousGroupCursors.slice(0, -1))}>上一页</button>}{nextTaskCursor && <button className="secondary-action compact" type="button" disabled={loadingMoreTasks} onClick={loadMoreTasks}>{loadingMoreTasks ? '加载中…' : '下一页'}</button>}</div>}
      </div>
      </div>
    </div>
    </TaskActions>
  );
}

function TaskKindIcon({ kind }: { kind: PersistedTask['kind'] }): React.JSX.Element {
  if (kind === 'analysis') return <Bot size={15} />;
  if (kind === 'collection-analysis') return <Layers3 size={15} />;
  if (kind === 'generation') return <WandSparkles size={15} />;
  if (kind === 'agent') return <Bot size={15} />;
  return <Download size={15} />;
}

function formatTaskTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatTaskDuration(startedAt: number, endedAt: number): string {
  const seconds = Math.max(0, endedAt - startedAt) / 1_000;
  if (seconds < 1) return `${Math.round(seconds * 1_000)} 毫秒`;
  if (seconds < 60) return `${seconds.toFixed(1)} 秒`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  if (minutes < 60) return `${minutes} 分 ${remainingSeconds} 秒`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

const emptyTemplateForm: SavePromptTemplateInput = {
  name: '',
  description: '',
  exampleImage: '',
  body: ''
};

function TemplatePage(): React.JSX.Element {
  const developerMode = useDeveloperMode();
  const [templateItems, setTemplateItems] = useState<PromptTemplate[]>([]);
  const [form, setForm] = useState<SavePromptTemplateInput>(emptyTemplateForm);
  const [previewTemplate, setPreviewTemplate] = useState<PromptTemplate | null>(null);
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateSort, setTemplateSort] = useState<'newest' | 'oldest' | 'name'>('newest');
  const [editorOpen, setEditorOpen] = useState(true);
  const [browserWidth, setBrowserWidth] = useState(52);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const savingTemplate = useRef(false);
  const [templateSavePending, setTemplateSavePending] = useState(false);
  const [activeCompilation, setActiveCompilation] = useState<Pick<PromptTemplate, 'id' | 'version'> | null>(null);
  const [message, setMessage] = useState('');
  const [archiveCandidate, setArchiveCandidate] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = () => { void window.desktopApi.listPromptTemplates().then((items) => { if (active) setTemplateItems(items); }).catch(() => undefined); };
    refresh();
    const unsubscribe = window.desktopApi.onCatalogChanged(refresh);
    const unsubscribeCompilation = window.desktopApi.onTemplateCompilationChanged((target) => {
      if (active) setActiveCompilation(target);
      refresh();
    });
    void window.desktopApi.resumeTemplateCompilation().catch(() => undefined);
    return () => { active = false; unsubscribe(); unsubscribeCompilation(); };
  }, []);

  useEffect(() => {
    if (!previewTemplate) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreviewTemplate(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewTemplate]);

  const patchTemplate = <Key extends keyof SavePromptTemplateInput>(key: Key, value: SavePromptTemplateInput[Key]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setMessage('');
    setArchiveCandidate(null);
  };

  const archiveTemplate = async () => {
    if (!form.id) return;
    if (archiveCandidate !== form.id) {
      setArchiveCandidate(form.id);
      setMessage('再次点击「确认删除」即可从模板列表移除。历史任务保留使用过的版本。');
      return;
    }
    try {
      await window.desktopApi.archivePromptTemplate(form.id);
      setTemplateItems((current) => current.filter((template) => template.id !== form.id));
      setForm(emptyTemplateForm);
      setEditorOpen(false);
      setArchiveCandidate(null);
      setMessage('模板已删除。');
    } catch {
      setMessage('删除模板失败，请重试。');
    }
  };

  const save = async () => {
    if (savingTemplate.current) return;
    if (!form.name.trim()) { setMessage('请填写标题'); return; }
    if (!form.body.trim()) { setMessage('请填写规则'); return; }
    savingTemplate.current = true;
    setTemplateSavePending(true);
    try {
      const body = form.body.trim();
      const saved = await window.desktopApi.savePromptTemplate({
        ...form, body, compileBody: true,
        name: form.name.trim(),
        description: form.description.trim()
      });
      setTemplateItems((current) => {
        const latest = current.find((item) => item.id === saved.id);
        if (latest && latest.version >= saved.version) return current;
        return [saved, ...current.filter((template) => template.id !== saved.id)];
      });
      setForm({ ...saved });
      setMessage('');
    } catch {
      setMessage('保存失败，请检查标题和规则');
    } finally {
      savingTemplate.current = false;
      setTemplateSavePending(false);
    }
  };

  const resizeBrowser = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.buttons !== 1 || !workspaceRef.current) return;
    const rect = workspaceRef.current.getBoundingClientRect();
    const minWidth = Math.min(260, rect.width * 0.35);
    const width = Math.max(minWidth, Math.min(rect.width - minWidth, event.clientX - rect.left));
    setBrowserWidth(Math.round(width / rect.width * 100));
  };
  const selectTemplate = (template: PromptTemplate) => {
    const base = template.plan && !template.plan.useTemplateBody ? formatRetouchPlan(template.plan) : template.body;
    const body = [base, ...(template.plan?.rules ?? []).map((rule) => rule.natural_language).filter((rule) => !base.includes(rule))].join('\n');
    setForm({ ...template, body });
    setArchiveCandidate(null);
    setMessage('');
    setEditorOpen(true);
  };

  const editingSaved = templateItems.find((item) => item.id === form.id && item.body === form.body.trim());
  const compilationInProgress = (template: PromptTemplate) => activeCompilation?.id === template.id && activeCompilation.version === template.version;
  const retryCompilation = async (id: string) => {
    try { await window.desktopApi.retryTemplateCompilation(id); }
    catch { setMessage('无法重试规则分析。'); }
  };

  const visibleTemplates = useMemo(() => {
    const query = templateSearch.trim().toLocaleLowerCase();
    return templateItems.filter((template) => {
      const matchesQuery = !query || [template.name, template.description, template.body].some((value) => value.toLocaleLowerCase().includes(query));
      return matchesQuery;
    }).sort((a, b) => templateSort === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : templateSort === 'oldest' ? a.createdAt - b.createdAt : b.updatedAt - a.updatedAt);
  }, [templateItems, templateSearch, templateSort]);
  return (
    <div className="template-page">
      <div ref={workspaceRef} className={`template-workspace${editorOpen ? '' : ' is-browser-only'}`} style={{ gridTemplateColumns: editorOpen ? `${browserWidth}% 6px minmax(0, 1fr)` : 'minmax(0, 1fr)' }}>
        <section className="template-browser">
          <div className="template-browser-tools"><div className="inline-search"><Search size={14} /><input aria-label="搜索模板" value={templateSearch} placeholder="搜索模板" onChange={(event) => setTemplateSearch(event.target.value)} /></div><select className="template-sort" aria-label="模板排序" value={templateSort} onChange={(event) => setTemplateSort(event.target.value as typeof templateSort)}><option value="newest">最近更新</option><option value="oldest">最早创建</option><option value="name">名称</option></select><button className="primary-action compact" type="button" onClick={() => { setForm(emptyTemplateForm); setMessage(''); setEditorOpen(true); }}><Plus size={15} />新建模板</button></div>
          {!editorOpen && message && <div className="template-browser-status" role="status">{message}</div>}
          {templateItems.length === 0 ? (
            <div className="template-empty"><WandSparkles size={30} /><h2>尚未创建模板</h2><p>创建第一个模板，把常用修图要求和保护规则保存下来。</p></div>
          ) : visibleTemplates.length === 0 ? (
            <div className="template-empty"><Search size={30} /><h2>没有匹配模板</h2><p>尝试更换搜索词。</p></div>
          ) : (
            <div className="template-grid">
              {visibleTemplates.map((template) => (
                <button className={`template-card${form.id === template.id ? ' is-selected' : ''}`} aria-pressed={form.id === template.id} key={template.id} type="button" onClick={() => selectTemplate(template)}>
                  {template.exampleImage && <span className="template-card-image"><img src={template.exampleImage} alt={`${template.name} 示例`} /></span>}
                  <span className="template-card-copy"><strong>{template.name}</strong><small>{template.description || template.body}</small><em>{template.compilationStatus === 'pending' ? (compilationInProgress(template) ? '正在分析规则' : '等待分析规则') : template.compilationStatus === 'failed' ? '分析失败' : template.plan?.rules?.length ? '按照片判断' : '直接使用'} · 版本 {template.version}</em></span>
                </button>
              ))}
            </div>
          )}
        </section>
        {editorOpen && <><div className="template-splitter" role="separator" aria-label="调整模板列表宽度" aria-orientation="vertical" tabIndex={0} onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)} onPointerMove={resizeBrowser} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setBrowserWidth((width) => Math.max(20, Math.min(80, width + (event.key === 'ArrowLeft' ? -3 : 3)))); } }} /><form className="template-editor" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <div className="template-editor-head"><div><strong>{form.id ? '编辑模板' : '创建模板'}</strong></div><div className="template-editor-head-actions">{form.id && <button className="secondary-action compact" type="button" onClick={() => setPreviewTemplate(templateItems.find((template) => template.id === form.id) ?? null)}><Maximize2 size={13} />预览模板</button>}<button className="quiet-button compact" type="button" title="收起编辑区" aria-label="收起编辑区" onClick={() => setEditorOpen(false)}><X size={15} /></button></div></div>
          <label>
            <span>标题</span>
            <input required maxLength={120} value={form.name} onChange={(event) => patchTemplate('name', event.target.value)} />
          </label>
          <label>
            <span>简单说明（选填）</span>
            <input maxLength={2000} value={form.description} onChange={(event) => patchTemplate('description', event.target.value)} />
          </label>
          <label className="template-body-field">
            <span>规则</span>
            <textarea id="template-body" required rows={7} maxLength={20_000} value={form.body}
              placeholder="写下你希望怎么处理照片，例如：天空过曝就压高光。" onChange={(event) => patchTemplate('body', event.target.value)} />
          </label>
          {(editingSaved?.plan?.rules ?? []).filter((rule) => rule.compile_status === 'invalid').map((rule, index) => <p key={index}>{rule.natural_language}：{rule.compile_error}</p>)}
          {developerMode && form.id && (() => {
            const saved = templateItems.find((template) => template.id === form.id);
            return <TemplateDebug title="已保存的规则编译结果" data={saved ? {
              templateId: saved.id, version: saved.version, body: saved.body,
              status: saved.compilationStatus, error: saved.compilationError,
              rules: saved.plan?.rules ?? [], variants: saved.plan?.variants ?? []
            } : null} />;
          })()}
          <div className="template-editor-footer">
            <span role="status">{message || (editingSaved?.compilationStatus === 'pending' ? (compilationInProgress(editingSaved) ? '已保存，正在分析规则…' : '已保存，等待分析规则…')
              : editingSaved?.compilationStatus === 'failed' ? `已保存版本 ${editingSaved.version} · 规则分析失败${editingSaved.compilationError ? `，${editingSaved.compilationError}` : '。'}`
              : editingSaved?.compilationStatus === 'compiled' ? `已保存版本 ${editingSaved.version} · 规则分析完成` : '')}</span>
            {editingSaved?.compilationStatus === 'failed' && <button className="quiet-button compact" type="button" onClick={() => void retryCompilation(editingSaved.id)}>重试规则分析</button>}
            <div className="template-editor-actions">
              {form.id && <button className="danger-action compact" type="button" disabled={templateSavePending} onClick={() => void archiveTemplate()}>{archiveCandidate === form.id ? '确认删除' : '删除模板'}</button>}
              <button className="primary-action compact" type="submit" disabled={templateSavePending}>{templateSavePending ? '正在保存…' : form.id ? '保存新版本' : '创建模板'}</button>
            </div>
          </div>
        </form></>}
      </div>
      {previewTemplate && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewTemplate(null); }}><section className="template-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="template-preview-title"><header><div><span className="dialog-icon"><WandSparkles size={16} /></span><div><h2 id="template-preview-title">{previewTemplate.name}</h2><p>版本 {previewTemplate.version}</p></div></div><IconButton label="关闭模板预览" onClick={() => setPreviewTemplate(null)}><X size={15} /></IconButton></header><div className="template-preview-content">{previewTemplate.exampleImage && <img className="template-preview-hero" src={previewTemplate.exampleImage} alt={`${previewTemplate.name} 示例图片`} />}{previewTemplate.description && <p className="template-preview-description">{previewTemplate.description}</p>}<div className="template-preview-body"><strong>规则</strong><pre>{previewTemplate.plan && !previewTemplate.plan.useTemplateBody ? formatRetouchPlan(previewTemplate.plan) : previewTemplate.body}</pre></div></div><footer><button className="quiet-button" type="button" onClick={() => setPreviewTemplate(null)}>关闭</button><button className="primary-action compact" type="button" onClick={() => { selectTemplate(previewTemplate); setPreviewTemplate(null); }}>编辑模板</button></footer></section></div>}
    </div>
  );
}

function InlinePhotoViewer({ workspace, photo: viewedPhoto, items, totalCount, onPhotoChange, onClose, resultId, options, onSelectResult, onRemoveResult, onDisplayedFileChange }: { workspace: LibraryWorkspaceProps; photo: Photo; items: Photo[]; totalCount: number; onPhotoChange: (photo: Photo) => void; onClose: () => void; resultId: string | undefined; options: ViewerOpenOptions; onSelectResult: (result: GenerationResult) => void; onRemoveResult: (resultId: string) => void; onDisplayedFileChange?: ((file: ViewerDisplayedFile) => void) | undefined }): React.JSX.Element {
  const panelRef = useRef<HTMLElement>(null);
  const { availablePhotos: catalogPhotos, onSelectedAssetChange, onSelectionChange } = workspace;
  const workflows = useMemo(() => {
    const byId = new Map<string, NonNullable<Photo['workflow']>>();
    if (viewedPhoto.workflow || items.some((item) => item.workflow)) {
      for (const item of catalogPhotos) if (item.workflow) byId.set(item.workflow.id, item.workflow);
    }
    return byId;
  }, [catalogPhotos, items, viewedPhoto.workflow]);
  const refreshWorkflow = (item: Photo) => {
    const workflow = item.workflow && workflows.get(item.workflow.id);
    return workflow && workflow !== item.workflow ? { ...item, workflow } : item;
  };
  // The viewer keeps the user's stage selection while the catalog refreshes its members.
  const photo = refreshWorkflow(viewedPhoto);
  const displayItems = items.map((item) => photo.workflow && item.workflow?.id === photo.workflow.id ? photo : refreshWorkflow(item));
  const [selection, setSelection] = useState<SelectionState>(() => workspace.selection.selectedIds.size
    ? workspace.selection
    : { selectedIds: new Set([photo.id]), anchorId: photo.id, focusId: photo.id });
  const catalogIds = useMemo(() => new Set(catalogPhotos.map((item) => item.id)), [catalogPhotos]);
  const selectViewedPhoto = useCallback((next: Photo) => {
    onPhotoChange(next);
    if (!catalogIds.has(next.id)) return;
    onSelectedAssetChange(next.id);
  }, [onPhotoChange, catalogIds, onSelectedAssetChange]);
  useEffect(() => {
    const selectedIds = new Set([...selection.selectedIds].filter((id) => catalogIds.has(id)));
    if (selectedIds.size === 0) return;
    const anchorId = selection.anchorId && catalogIds.has(selection.anchorId) ? selection.anchorId : null;
    const focusId = selection.focusId && catalogIds.has(selection.focusId) ? selection.focusId : null;
    onSelectionChange((current) => current.anchorId === anchorId && current.focusId === focusId && current.selectedIds.size === selectedIds.size && [...selectedIds].every((id) => current.selectedIds.has(id)) ? current : { selectedIds, anchorId, focusId });
  }, [selection, catalogIds, onSelectionChange]);
  const itemIdsKey = JSON.stringify(items.map((item) => item.id));
  const selectionPhotoId = useRef(photo.id);
  selectionPhotoId.current = photo.id;
  useEffect(() => {
    const visible = new Set(items.map((item) => item.id));
    const id = selectionPhotoId.current;
    setSelection((current) => {
      const selectedIds = new Set([...current.selectedIds].filter((selected) => visible.has(selected)));
      if (selectedIds.size === 0) selectedIds.add(id);
      return { selectedIds, anchorId: current.anchorId && visible.has(current.anchorId) ? current.anchorId : id, focusId: id };
    });
  }, [itemIdsKey]);
  useEffect(() => { panelRef.current?.querySelector<HTMLElement>('.canvas-wrap')?.focus({ preventScroll: true }); }, [resultId]);
  useEffect(() => {
    if (!options.results?.length) return;
    const navigate = (event: KeyboardEvent) => {
      const shortcuts = loadShortcutMap();
      const previousPressed = shortcutMatches(event, shortcuts.previousPhoto);
      const nextPressed = shortcutMatches(event, shortcuts.nextPhoto);
      if ((!previousPressed && !nextPressed) || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [role="slider"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const index = options.results!.findIndex((result) => result.id === resultId);
      const next = options.results![clamp(index + (previousPressed ? -1 : 1), 0, options.results!.length - 1)];
      if (next) onSelectResult(next);
    };
    window.addEventListener('keydown', navigate, true);
    return () => window.removeEventListener('keydown', navigate, true);
  }, [options.results, resultId, onSelectResult]);
  return <section className="inline-photo-viewer" aria-label="看图" data-window-count={items.length} ref={panelRef} onKeyDown={(event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="menu"]') || panelRef.current?.querySelector('[role="dialog"], .tag-editor-popover')) return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }}><LibraryWorkspace {...workspace} active view="viewer" availablePhotos={displayItems} selectedAssetId={photo.id} selection={selection} onSelectionChange={setSelection} onSelectedAssetChange={(id) => { const next = displayItems.find((item) => item.id === id); if (next) selectViewedPhoto(next); }} onWorkflowStageChange={(next) => { setSelection((current) => ({ selectedIds: new Set([...current.selectedIds].map((id) => id === photo.id ? next.id : id)), anchorId: current.anchorId === photo.id ? next.id : current.anchorId, focusId: current.focusId === photo.id ? next.id : current.focusId })); selectViewedPhoto(next); }} totalCount={totalCount} hasMore={false} onCloseViewer={onClose} initialResultId={resultId} initialVersionTarget={options.target} viewerGroupKeys={options.groupKeys} resultSequence={options.results} onSelectViewerResult={onSelectResult} onRemoveViewerResult={onRemoveResult} onDisplayedFileChange={onDisplayedFileChange} /></section>;
}

type QuickPhotoViewerProps = {
  session: QuickViewSession;
  photo: Photo;
  onPhotoChange: (photo: Photo) => void;
  onClose: () => void;
  onOpenDevelop: (tool?: DevelopOpenShortcut, assetId?: string) => void;
  onOpenDevelopPresets: () => void;
  selection: SelectionState;
  setSelection: React.Dispatch<React.SetStateAction<SelectionState>>;
  developView: DevelopView | undefined;
};

function QuickPhotoViewer({ session, photo, onPhotoChange, onClose, onOpenDevelop, onOpenDevelopPresets, selection, setSelection, developView }: QuickPhotoViewerProps): React.JSX.Element {
  const mappedItems = useRef<{ source: QuickViewSession['items']; items: Photo[] }>({ source: [], items: [] });
  const items = useMemo(() => {
    const cache = mappedItems.current;
    // Progress appends to one session. Reuse mapped items; a final name sort
    // replaces the source array and deliberately rebuilds the cache once.
    if (cache.source !== session.items || cache.items.length > session.items.length) {
      cache.source = session.items;
      cache.items = [];
    }
    if (cache.items.length < session.items.length) {
      cache.items.push(...mapCatalogAssets(session.items.slice(cache.items.length)).map((item) => ({ ...item, temporary: true })));
    }
    return [...cache.items];
  }, [session]);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [visibleIds, setVisibleIds] = useState<string[] | null>(null);
  const panel = useRef<HTMLElement>(null);
  const { noteNavigation, coalesceNavigation } = useViewerNavigationKeys();
  const [notice, setNotice] = useTransientNotice();
  const [menu, setMenu] = useState<{ x: number; y: number; photo: Photo; filmstrip?: FilmstripMenuOptions | undefined } | null>(null);
  useEffect(() => { panel.current?.querySelector<HTMLElement>('.canvas-wrap')?.focus(); }, []);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', close); };
  }, [menu]);
  const openMenu = (event: React.MouseEvent, item: Photo, filmstrip?: FilmstripMenuOptions) => {
    event.preventDefault();
    if (!selection.selectedIds.has(item.id)) setSelection({ selectedIds: new Set([item.id]), focusId: item.id, anchorId: item.id });
    onPhotoChange(item);
    setMenu({ x: Math.max(4, Math.min(event.clientX, window.innerWidth - 220)), y: Math.max(4, Math.min(event.clientY, window.innerHeight - (filmstrip ? 260 : 150))), photo: item, filmstrip });
  };
  const run = (action: () => Promise<unknown>) => {
    setMenu(null);
    void action().catch((error: unknown) => setNotice(error instanceof Error ? error.message : '文件操作失败'));
  };
  if (session.indexed && session.sessionId) return <IndexedQuickPhotoViewer session={session} photo={photo} onPhotoChange={onPhotoChange} onClose={onClose} onOpenDevelop={onOpenDevelop} onOpenDevelopPresets={onOpenDevelopPresets} selection={selection} setSelection={setSelection} developView={developView} />;
  return <section className="inline-photo-viewer" aria-label="临时看图" ref={panel} onKeyDownCapture={(event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('[role="dialog"], [role="menu"]') || (event.target instanceof Element && !isViewerVideoSlider(event.target) && event.target.closest('input, textarea, select, [contenteditable="true"], [role="slider"]'))) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      noteNavigation(event.nativeEvent);
      if (event.target instanceof Element && event.target.closest('.filmstrip')) panel.current?.querySelector<HTMLElement>('.canvas-wrap')?.focus({ preventScroll: true });
      const visibleSet = visibleIds && visibleIds.length !== items.length ? new Set(visibleIds) : null;
      const visible = visibleSet ? items.filter((item) => visibleSet.has(item.id)) : items;
      const index = visible.findIndex((item) => item.id === photo.id);
      const next = visible[clamp(index < 0 ? (event.key === 'ArrowRight' ? 0 : visible.length - 1) : index + (event.key === 'ArrowRight' ? 1 : -1), 0, visible.length - 1)];
      if (next && next.id !== photo.id) {
        onPhotoChange(next);
        setSelection((current) => updateSelection(current, visible.map(({ id }) => id), next.id, event.shiftKey ? 'range' : 'replace'));
      }
    }
  }} onKeyDown={(event) => {
    if (event.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"]') || (event.target instanceof Element && event.target.closest('input, textarea, select'))) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
  }}>
    <div className="quick-view-workspace">
      <Viewer photo={photo} results={[]} isDemo={false} coalesceNavigation={coalesceNavigation} trackedExportNotice="" onReview={async () => undefined} onOpenContextMenu={(event) => openMenu(event, photo)} onClose={onClose} onToolbarHostChange={setToolbarHost} onOpenDevelop={onOpenDevelop} onOpenDevelopPresets={onOpenDevelopPresets} developView={developView} />
      <Filmstrip items={items} selected={photo} selection={selection} onSelect={(next, intent) => { setSelection((current) => updateSelection(current, visibleIds ?? items.map((item) => item.id), next.id, intent)); onPhotoChange(next); }} onSelectionChange={setSelection} onFocusPhoto={onPhotoChange} collectionName={session.directory.split(/[/\\\\]/u).at(-1) ?? ''} toolbarHost={toolbarHost} totalCount={items.length} favoriteOnly={false} onFavoriteOnlyChange={() => undefined} sortBy="fileName" onSortByChange={() => undefined} hasMore={false} loading={false} onLoadMore={() => undefined} onVisibleIdsChange={setVisibleIds} onOpenContextMenu={openMenu} />
      {menu && <ContextMenuSurface className="folder-context-menu" role="menu" aria-label="图片文件菜单" style={{ left: menu.x, top: menu.y }} onPointerDown={(event) => event.stopPropagation()}>
        <button role="menuitem" type="button" onClick={() => run(() => window.desktopApi.openAssetExternally(menu.photo.id))}><ExternalLink size={14} />用默认应用打开</button>
        <button role="menuitem" type="button" onClick={() => run(async () => { if (!await window.desktopApi.revealCatalogAsset(menu.photo.id)) throw new Error('图片文件不可访问'); })}><FolderOpen size={14} />{FILE_MANAGER_LABEL}</button>
        <button role="menuitem" type="button" onClick={() => run(async () => { const details = await window.desktopApi.getFileDetails(menu.photo.id); await navigator.clipboard.writeText(details.path); })}><Copy size={14} />复制文件路径</button>
        {canDevelopPhoto(menu.photo) && <PhotoDevelopMenu selection={{ assetIds: [menu.photo.id, ...[...selection.selectedIds].filter((id) => id !== menu.photo.id)] }} onClose={() => setMenu(null)} onNotice={setNotice} />}
        {menu.filmstrip && <FilmstripMenu options={menu.filmstrip} onClose={() => setMenu(null)} />}
      </ContextMenuSurface>}
      {notice && <div role="status" className="operation-toast">{notice}<button aria-label="关闭提示" type="button" onClick={() => setNotice('')}><X size={13} /></button></div>}
    </div>
  </section>;
}

function IndexedQuickPhotoViewer({ session, photo, onPhotoChange, onClose, onOpenDevelop, onOpenDevelopPresets, selection, setSelection, developView }: QuickPhotoViewerProps): React.JSX.Element {
  const { noteNavigation, coalesceNavigation } = useViewerNavigationKeys();
  const viewport = useRef<HTMLDivElement>(null);
  const pendingPosition = useRef<number | null>(null);
  const navigationRequest = useRef(0);
  const [view, setView] = useState({ top: 0, width: 800, height: 160 });
  const [page, setPage] = useState<{ offset: number; items: Photo[]; total: number; selectedPosition: number | null }>({ offset: 0, items: [photo], total: session.totalCount ?? 1, selectedPosition: null });
  const [selectedPosition, setSelectedPosition] = useState<number | null>(null);
  const resolvingPosition = useRef(false);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [notice, setNotice] = useTransientNotice();
  const openMenu = (event: React.MouseEvent, item: Photo) => {
    event.preventDefault();
    if (!selection.selectedIds.has(item.id)) setSelection({ selectedIds: new Set([item.id]), focusId: item.id, anchorId: item.id });
    onPhotoChange(item);
    setMenu({ x: event.clientX, y: event.clientY, photo: item });
  };

  const [menu, setMenu] = useState<{ x: number; y: number; photo: Photo } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', closeOnEscape, true);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('blur', close); window.removeEventListener('keydown', closeOnEscape, true); };
  }, [menu]);
  const columns = Math.max(1, Math.floor((view.width - 20) / 120));
  const start = Math.max(0, Math.floor(view.top / 96) - 3) * columns;
  const count = Math.min(500, Math.max(columns * (Math.ceil(view.height / 96) + 7), 100));
  useEffect(() => {
    const element = viewport.current;
    if (!element || selectedPosition === null) return;
    const top = Math.floor(selectedPosition / columns) * 96;
    if (top < element.scrollTop || top + 96 > element.scrollTop + element.clientHeight) element.scrollTop = Math.max(0, top - element.clientHeight / 2);
  }, [selectedPosition, columns]);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const resize = () => setView((current) => ({ ...current, width: element.clientWidth, height: element.clientHeight }));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let active = true;
    void window.desktopApi.listTemporaryMediaPage({ sessionId: session.sessionId!, offset: start, limit: count, selectedId: photo.id }).then((result) => {
      if (!active) return;
      const items = mapCatalogAssets(result.items).map((item) => ({ ...item, temporary: true }));
      setPage({ offset: start, items, total: result.totalCount, selectedPosition: result.selectedPosition ?? null });
      if (pendingPosition.current === null) setSelectedPosition(result.selectedPosition ?? null);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [session.sessionId, session.totalCount, start, count, photo.id]);
  const navigate = (delta: number) => {
    if (!session.sessionId) return;
    const position = pendingPosition.current ?? selectedPosition ?? page.selectedPosition;
    if (position === null) {
      if (resolvingPosition.current) return;
      resolvingPosition.current = true;
      const request = ++navigationRequest.current;
      void window.desktopApi.listTemporaryMediaPage({ sessionId: session.sessionId, offset: 0, limit: 1, selectedId: photo.id }).then((result) => {
        resolvingPosition.current = false;
        if (request !== navigationRequest.current) return;
        if (result.selectedPosition !== null && result.selectedPosition !== undefined) {
          const target = clamp(result.selectedPosition + delta, 0, Math.max(0, result.totalCount - 1));
          pendingPosition.current = target;
          setSelectedPosition(target);
          void window.desktopApi.listTemporaryMediaPage({ sessionId: session.sessionId!, offset: target, limit: 1 }).then((nextPage) => {
            if (request !== navigationRequest.current) return;
            const next = nextPage.items[0];
            if (next) {
              setSelection({ selectedIds: new Set([next.id]), focusId: next.id, anchorId: next.id });
              onPhotoChange({ ...mapCatalogAssets([next])[0]!, temporary: true });
            }
          });
        }
      }).catch(() => { resolvingPosition.current = false; });
      return;
    }
    const target = clamp(position + delta, 0, Math.max(0, page.total - 1));
    pendingPosition.current = target;
    setSelectedPosition(target);
    const request = ++navigationRequest.current;
    void window.desktopApi.listTemporaryMediaPage({ sessionId: session.sessionId, offset: target, limit: 1 }).then((result) => {
      if (request !== navigationRequest.current) return;
      const next = result.items[0];
      if (next) {
              setSelection({ selectedIds: new Set([next.id]), focusId: next.id, anchorId: next.id });
              onPhotoChange({ ...mapCatalogAssets([next])[0]!, temporary: true });
            }
    });
  };
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || menu || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      if (event.target instanceof Element && !isViewerVideoSlider(event.target) && event.target.closest('input, textarea, select, [contenteditable="true"], [role="slider"], .photo-develop, [role="menu"], [role="dialog"]')) return;
      event.preventDefault();
      noteNavigation(event);
      if (event.target instanceof Element && event.target.closest('.filmstrip')) viewport.current?.closest('.inline-photo-viewer')?.querySelector<HTMLElement>('.canvas-wrap')?.focus({ preventScroll: true });
      navigate(event.key === 'ArrowRight' ? 1 : -1);
    };
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  });
  const selectItem = async (item: Photo, position: number, event: React.MouseEvent) => {
    const request = ++navigationRequest.current;
    const sessionId = session.sessionId;
    const intent = event.shiftKey ? 'range' : event.metaKey || event.ctrlKey ? 'toggle' : 'replace';
    if (intent === 'range' && selection.anchorId && sessionId) {
      const anchor = await window.desktopApi.listTemporaryMediaPage({ sessionId, offset: 0, limit: 1, selectedId: selection.anchorId });
      if (request !== navigationRequest.current) return;
      if (anchor.selectedPosition != null) {
        const start = Math.min(anchor.selectedPosition, position);
        const end = Math.max(anchor.selectedPosition, position);
        const ids: string[] = [];
        for (let offset = start; offset <= end; offset += 500) {
          const result = await window.desktopApi.listTemporaryMediaPage({ sessionId, offset, limit: Math.min(500, end - offset + 1) });
          if (request !== navigationRequest.current) return;
          ids.push(...result.items.map(({ id }) => id));
        }
        setSelection({ selectedIds: new Set(ids), focusId: item.id, anchorId: selection.anchorId });
        onPhotoChange(item);
        return;
      }
    }
    setSelection((current) => updateSelection(current, page.items.map(({ id }) => id), item.id, intent === 'range' ? 'replace' : intent));
    onPhotoChange(item);
  };
  const selectedIndex = selectedPosition ?? page.selectedPosition;
  return <section className="inline-photo-viewer" aria-label="临时看图" data-session-id={session.sessionId} onKeyDown={(event) => {
    if (event.defaultPrevented || menu || document.querySelector('[role="menu"], [role="dialog"]') || (event.target instanceof Element && event.target.closest('input, textarea, select'))) return;
    if (event.key === 'Escape') { event.preventDefault(); onClose(); }
  }}>
    <div className="quick-view-workspace">
      <Viewer photo={photo} results={[]} isDemo={false} coalesceNavigation={coalesceNavigation} trackedExportNotice="" onReview={async () => undefined} onOpenContextMenu={(event) => openMenu(event, photo)} onClose={onClose} onToolbarHostChange={setToolbarHost} onOpenDevelop={onOpenDevelop} onOpenDevelopPresets={onOpenDevelopPresets} developView={developView} />
      {toolbarHost && createPortal(<span className="filmstrip-count">{page.total} 张</span>, toolbarHost)}
      <div className="filmstrip indexed-filmstrip" role="listbox" aria-label="照片" aria-multiselectable="true" ref={viewport} tabIndex={0} onScroll={(event) => { const top = event.currentTarget.scrollTop; setView((current) => current.top === top ? current : { ...current, top }); }}>
        <div className="indexed-filmstrip-track" style={{ height: Math.ceil(page.total / columns) * 96, position: 'relative' }}>
          {page.items.map((item, index) => {
            const position = page.offset + index;
            return <button key={item.id} className={`thumb${item.id === photo.id ? ' is-selected' : ''}${selection.selectedIds.has(item.id) ? ' is-chosen' : ''}`} role="option" aria-selected={selection.selectedIds.has(item.id)} aria-label={item.fileName} data-asset-id={item.id} type="button" style={{ position: 'absolute', top: Math.floor(position / columns) * 96, left: (position % columns) * (100 / columns) + '%', width: `calc(${100 / columns}% - 8px)`, height: 88 }} onClick={(event) => void selectItem(item, position, event).catch(() => setNotice('无法选择照片'))} onContextMenu={(event) => openMenu(event, item)}><span className="raw-placeholder">{item.src ? <Image size={22} /> : <File size={22} />}<small>{item.format || '文件'}</small></span>{(item.thumbnailSrc || item.src) && <CatalogImage src={item.thumbnailSrc ?? item.src} />}{mediaTypeForFormat(item.format) === 'video' && <VideoDurationBadge assetId={item.id} modifiedAt={item.modifiedAt} sizeBytes={item.sizeBytes} />}{item.src && <PhotoDevelopBadge id={item.id} />}</button>;
          })}
        </div>
      </div>
      {selectedIndex !== null && <span className="indexed-position">{selectedIndex + 1} / {page.total}</span>}
      {menu && <ContextMenuSurface className="folder-context-menu" role="menu" aria-label="图片文件菜单" style={{ left: menu.x, top: menu.y }} onPointerDown={(event) => event.stopPropagation()}><button role="menuitem" type="button" onClick={() => { void window.desktopApi.openAssetExternally(menu.photo.id); setMenu(null); }}><ExternalLink size={14} />用默认应用打开</button><button role="menuitem" type="button" onClick={() => { void window.desktopApi.revealCatalogAsset(menu.photo.id); setMenu(null); }}><FolderOpen size={14} />{FILE_MANAGER_LABEL}</button><button role="menuitem" type="button" onClick={() => { void window.desktopApi.getFileDetails(menu.photo.id).then((details) => navigator.clipboard.writeText(details.path)); setMenu(null); }}><Copy size={14} />复制文件路径</button>{canDevelopPhoto(menu.photo) && <PhotoDevelopMenu selection={{ assetIds: [menu.photo.id, ...[...selection.selectedIds].filter((id) => id !== menu.photo.id)] }} onClose={() => setMenu(null)} onNotice={setNotice} />}</ContextMenuSurface>}
      {notice && <div role="status" className="operation-toast">{notice}<button aria-label="关闭提示" type="button" onClick={() => setNotice('')}><X size={13} /></button></div>}
    </div>
  </section>;
}

export function App(): React.JSX.Element {
  const [globalLayout, setGlobalLayout] = useViewerLayout();
  const [panelVisibility, setPanelVisibility] = useState(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('photoallisai.panel-visibility.v1') ?? '{}');
      return { left: saved.left !== false, right: saved.right !== false };
    } catch { return { left: true, right: true }; }
  });
  const panelsBeforeHide = useRef<{ left: boolean; right: boolean } | null>(null);
  useEffect(() => {
    try { window.localStorage.setItem('photoallisai.panel-visibility.v1', JSON.stringify(panelVisibility)); } catch { /* Keep the in-memory layout. */ }
  }, [panelVisibility]);
  useEffect(() => {
    const togglePanels = (event: KeyboardEvent) => {
      const configured = loadShortcutMap();
      if (!shortcutMatches(event, configured.togglePanels) || event.repeat || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      event.preventDefault();
      setPanelVisibility((current) => {
        if (current.left || current.right) {
          panelsBeforeHide.current = current;
          return { left: false, right: false };
        }
        const restored = panelsBeforeHide.current ?? { left: true, right: true };
        panelsBeforeHide.current = null;
        return restored;
      });
      if (target instanceof HTMLElement && target.closest('.workspace-side-panel')) target.blur();
    };
    window.addEventListener('keydown', togglePanels);
    return () => window.removeEventListener('keydown', togglePanels);
  }, []);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      const configured = loadShortcutMap();
      if (shortcutBlocked(event) || (!shortcutMatches(event, configured.toggleLeftPanel) && !shortcutMatches(event, configured.toggleRightPanel))) return;
      event.preventDefault();
      const side = shortcutMatches(event, configured.toggleLeftPanel) ? 'left' : 'right';
      setPanelVisibility((current) => ({ ...current, [side]: !current[side] }));
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const [navigationNotice, setNavigationNotice] = useTransientNotice();
  const [globalTasks, setGlobalTasks] = useState<PersistedTask[]>([]);
  const [globalTaskCounts, setGlobalTaskCounts] = useState<Pick<TaskPage, 'activeCount' | 'queuedCount' | 'failedCount' | 'pausedCount'>>({ activeCount: 0, queuedCount: 0, failedCount: 0, pausedCount: 0 });
  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false);
  const [dockGroups, setDockGroups] = useState<DockGroups>(readDockGroups);
  const [agentLaunchRequest, setAgentLaunchRequest] = useState<{ id: string; text: string; assetIds: string[] } | null>(null);
  useEffect(() => {
    try { window.localStorage.setItem('photoallisai.dock-groups.v1', JSON.stringify(dockGroups)); } catch { /* Keep the in-memory dock layout. */ }
  }, [dockGroups]);
  const activateDockPanel = (side: 'left' | 'right', panel: DockPanelId) => setDockGroups((current) => ({ ...current, [side === 'left' ? 'activeLeft' : 'activeRight']: panel }));
  const leavePhotoDevelop = useCallback(() => {
    setDockGroups((current) => {
      const side = current.left.includes('develop') ? 'left' : 'right';
      const active = side === 'left' ? 'activeLeft' : 'activeRight';
      if (current[active] !== 'develop') return current;
      return { ...current, [active]: current[side].find((panel) => panel !== 'develop') ?? 'details' };
    });
  }, []);
  const [developToolRequest, setDevelopToolRequest] = useState<{ tool: DevelopOpenShortcut; assetId: string }>();
  const clearDevelopToolRequest = useCallback(() => setDevelopToolRequest(undefined), []);
  const openDevelopDock = useCallback((tool?: DevelopOpenShortcut, assetId?: string) => {
    setDevelopToolRequest(tool && assetId ? { tool, assetId } : undefined);
    setPanelVisibility((current) => current.right ? current : { ...current, right: true });
    setDockGroups((current) => {
      if (current.right.includes('develop')) return current.activeRight === 'develop' ? current : { ...current, activeRight: 'develop' };
      const left = current.left.filter((panel) => panel !== 'develop');
      const activeLeft = current.activeLeft === 'develop' ? left[0] ?? 'navigation' : current.activeLeft;
      return { left, activeLeft, right: [...current.right, 'develop'], activeRight: 'develop' };
    });
  }, []);
  const moveDockPanel = (panel: DockPanelId, side: 'left' | 'right', target: DockPanelId | null) => setDockGroups((current) => {
    const sourceSide = current.left.includes(panel) ? 'left' : 'right';
    if (sourceSide === side && target === panel) return current;
    const next = { ...current, left: [...current.left], right: [...current.right] };
    const source = next[sourceSide];
    const sourceIndex = source.indexOf(panel);
    if (sourceIndex >= 0) source.splice(sourceIndex, 1);
    const destination = next[side];
    const targetIndex = target ? destination.indexOf(target) : -1;
    destination.splice(targetIndex >= 0 ? targetIndex : destination.length, 0, panel);
    if (sourceSide === 'left' && next.activeLeft === panel) next.activeLeft = next.left[0] ?? 'navigation';
    if (sourceSide === 'right' && next.activeRight === panel) next.activeRight = next.right[0] ?? 'ai';
    if (side === 'left') next.activeLeft = panel;
    else next.activeRight = panel;
    return next;
  });
  const hideDockPanel = (panel: DockPanelId) => setDockGroups((current) => {
    const side = current.left.includes(panel) ? 'left' : 'right';
    const items = current[side];
    if (items.length <= 1) return current;
    const nextItems = items.filter((item) => item !== panel);
    return { ...current, [side]: nextItems, [side === 'left' ? 'activeLeft' : 'activeRight']: current[side === 'left' ? 'activeLeft' : 'activeRight'] === panel ? nextItems[0]! : current[side === 'left' ? 'activeLeft' : 'activeRight'] };
  });
  const addDockPanel = (panel: DockPanelId, side: 'left' | 'right') => setDockGroups((current) => {
    const other = side === 'left' ? 'right' : 'left';
    return { ...current, [other]: current[other].filter((item) => item !== panel), [side]: [...current[side].filter((item) => item !== panel), panel], [side === 'left' ? 'activeLeft' : 'activeRight']: panel };
  });
  const [activeTab, updateActiveTab] = useState<WorkspaceTab>('library');
  const [videoExportBusy, setVideoExportBusy] = useState(false);
  const videoExportBusyRef = useRef(false);
  const setVideoExportState = useCallback((busy: boolean) => {
    videoExportBusyRef.current = busy;
    setVideoExportBusy(busy);
  }, []);
  const setActiveTab = useCallback((tab: React.SetStateAction<WorkspaceTab>) => {
    if (!videoExportBusyRef.current) updateActiveTab(tab);
  }, []);
  const [openTabs, setOpenTabs] = useState<WorkspaceTab[]>(['library']);
  const [workspaceLayout, setWorkspaceLayout] = useState<WorkspaceLayoutNode>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('photoallisai.workspace-layout.v2') ?? 'null') as WorkspaceLayoutNode | null;
      const validate = (node: unknown): WorkspaceLayoutNode | null => {
        if (!node || typeof node !== 'object') return null;
        const value = node as Partial<WorkspaceLayoutNode>;
        if (value.kind === 'leaf' && typeof value.tab === 'string') return { kind: 'leaf', tab: value.tab as WorkspaceTab };
        if (value.kind === 'split' && (value.orientation === 'vertical' || value.orientation === 'horizontal')) {
          const first = validate(value.first); const second = validate(value.second);
          if (first && second) return { kind: 'split', orientation: value.orientation, ratio: clamp(Number(value.ratio) || 50, 25, 75), first, second };
        }
        return null;
      };
      const migrated = JSON.parse(window.localStorage.getItem('photoallisai.workspace-split.v1') ?? 'null') as WorkspaceSplit | null;
      if (migrated && typeof migrated.tab === 'string' && (migrated.orientation === 'vertical' || migrated.orientation === 'horizontal')) {
        const first: WorkspaceLayoutNode = { kind: 'leaf', tab: migrated.side === 'before' ? migrated.tab : 'library' };
        const second: WorkspaceLayoutNode = { kind: 'leaf', tab: migrated.side === 'before' ? 'library' : migrated.tab };
        return { kind: 'split', orientation: migrated.orientation, ratio: clamp(Number(migrated.ratio) || 50, 25, 75), first, second };
      }
      return validate(saved) ?? { kind: 'leaf', tab: 'library' };
    } catch { return { kind: 'leaf', tab: 'library' }; }
  });
  const [workspaceDropTarget, setWorkspaceDropTarget] = useState<{ tab: WorkspaceTab; edge: 'left' | 'right' | 'top' | 'bottom' | 'center' } | null>(null);
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      try {
        window.localStorage.setItem('photoallisai.workspace-layout.v2', JSON.stringify(workspaceLayout));
      } catch { /* Keep the in-memory split layout. */ }
    }, 180);
    return () => window.clearTimeout(timeout);
  }, [workspaceLayout]);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('models');
  const [sessionReady, setSessionReady] = useState(false);
  useEffect(() => {
    if (!sessionReady) return;
    const validTabs = new Set(openTabs);
    const prune = (node: WorkspaceLayoutNode): WorkspaceLayoutNode | null => node.kind === 'leaf' ? (validTabs.has(node.tab) ? node : null) : (() => { const first = prune(node.first); const second = prune(node.second); return first && second ? { ...node, first, second } : first ?? second; })();
    setWorkspaceLayout((current) => {
      const next = prune(current) ?? { kind: 'leaf', tab: activeTab };
      return next.kind === 'leaf' && openTabs.includes(activeTab) ? { kind: 'leaf', tab: activeTab } : next;
    });
  }, [openTabs, sessionReady, activeTab]);
  const [catalogPhotos, setCatalogPhotos] = useState<Photo[]>([]);
  const [catalogPhotoFolderIds, setCatalogPhotoFolderIds] = useState<string[]>([]);
  const [catalogDataScope, setCatalogDataScope] = useState('');
  const [catalogFolders, setCatalogFolders] = useState<CatalogFolder[]>([]);
  const [navigationLoading, setNavigationLoading] = useState(true);
  const catalogNavigationLoaded = useRef(false);
  const [catalogAlbums, setCatalogAlbums] = useState<CatalogAlbum[]>([]);
  const [catalogSmartCollections, setCatalogSmartCollections] = useState<CatalogSmartCollection[]>([]);
  const [catalogTags, setCatalogTags] = useState<CatalogTag[]>([]);
  const [exportPresets, setExportPresets] = useState<ExportPreset[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedFolderIds, setSelectedFolderIds] = useState<string[]>([]);
  const activeCatalogFolderIds = useRef<string[]>([]);
  useLayoutEffect(() => {
    activeCatalogFolderIds.current = selectedFolderIds.length ? selectedFolderIds : selectedFolderId ? [selectedFolderId] : [];
    if (sessionReady) window.desktopApi.setActiveCatalogFolders(activeCatalogFolderIds.current);
  }, [sessionReady, selectedFolderId, selectedFolderIds]);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [selectedSmartCollection, setSelectedSmartCollection] = useState<CatalogSmartCollection['id'] | null>(null);
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [shortcutMap, setShortcutMap] = useState<Record<ShortcutAction, string>>(() => loadShortcutMap());
  useEffect(() => {
    const updateShortcuts = (event: Event) => {
      const detail = (event as CustomEvent<Record<ShortcutAction, string>>).detail;
      if (detail && typeof detail === 'object') setShortcutMap({ ...defaultShortcutMap, ...detail });
    };
    window.addEventListener(SHORTCUTS_CHANGED_EVENT, updateShortcuts);
    return () => window.removeEventListener(SHORTCUTS_CHANGED_EVENT, updateShortcuts);
  }, []);
  useEffect(() => {
    const handleConfigurableShortcut = (event: KeyboardEvent) => {
      if (!shortcutMap.clearSelection || !shortcutMatches(event, shortcutMap.clearSelection) || shortcutBlocked(event, true)) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], [role="dialog"], [role="menu"]')) return;
      if (!document.querySelector('.catalog-grid, .catalog-list-view, .filmstrip, .inline-photo-viewer')) return;
      event.preventDefault();
      setSharedSelection((current) => ({ selectedIds: new Set(), anchorId: null, focusId: current.focusId }));
    };
    window.addEventListener('keydown', handleConfigurableShortcut, true);
    return () => window.removeEventListener('keydown', handleConfigurableShortcut, true);
  }, [shortcutMap.clearSelection]);
  const [viewerPhoto, setViewerPhoto] = useState<Photo | null>(null);
  const [clipDock, setClipDock] = useState<HTMLDivElement | null>(null);
  const [artworkDock, setArtworkDock] = useState<HTMLDivElement | null>(null);
  const sourceProjectRequest = useRef(0);
  const [editorProject, setEditorProject] = useState<VideoProject | null>(null);
  const noteEditorSaved = useCallback((project: VideoProject) => {
    setEditorProject((current) => current?.id === project.id && project.revision > current.revision ? project : current);
  }, []);
  const [videoProjects, setVideoProjects] = useState<VideoProject[]>([]);
  const [videoProjectKind, setVideoProjectKind] = useState<VideoProject['kind']>('manual');
  const [filmRequirement, setFilmRequirement] = useState('');
  const [filmProgress, setFilmProgress] = useState<AutoFilmProgress>({ active: false, text: '' });
  const [renderingFilms, setRenderingFilms] = useState<Set<string>>(() => new Set());
  const filmStarting = useRef(false);
  const refreshVideoProjects = useCallback(async () => {
    setVideoProjects(await window.desktopApi.listVideoProjects());
  }, []);
  useEffect(() => {
    if (activeTab !== 'auto-films' && activeTab !== 'video-projects') return;
    void refreshVideoProjects().catch((error: unknown) => setFilmProgress((current) => ({ ...current, error: String(error) })));
  }, [activeTab, refreshVideoProjects]);
  useEffect(() => {
    void window.desktopApi.getAutoFilmProgress().then(setFilmProgress).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!filmProgress.active && !filmProgress.externalPending) return;
    let current = true;
    let reading = false;
    const timer = window.setInterval(() => {
      if (reading) return;
      reading = true;
      void window.desktopApi.getAutoFilmProgress().then(async (progress) => {
        if (current) setFilmProgress(progress);
        if (current && ((filmProgress.active && !progress.active) || (filmProgress.externalPending && !progress.externalPending)
          || (progress.active && (activeTab === 'auto-films' || activeTab === 'video-projects')))) await refreshVideoProjects();
      }).catch((error: unknown) => {
        if (current) setFilmProgress({ active: false, text: '', error: String(error) });
      }).finally(() => { reading = false; });
    }, 1000);
    return () => { current = false; window.clearInterval(timer); };
  }, [filmProgress.active, filmProgress.externalPending, activeTab, refreshVideoProjects]);
  const viewerPhotoRef = useRef<Photo | null>(null);
  viewerPhotoRef.current = viewerPhoto;
  const [developedView, setDevelopedView] = useState<{ assetId: string; view: DevelopView } | null>(null);
  const onDevelopViewChange = useCallback((assetId: string, view: DevelopView | null) => {
    setDevelopedView((current) => view ? { assetId, view } : current?.assetId === assetId ? null : current);
  }, []);
  const [viewerDisplayedFile, setViewerDisplayedFile] = useState<ViewerDisplayedFile | null>(null);
  const [quickSession, setQuickSession] = useState<QuickViewSession | null>(null);
  const [quickPhoto, setQuickPhoto] = useState<Photo | null>(null);
  const [quickSelection, setQuickSelection] = useState<SelectionState>({ selectedIds: new Set(), focusId: null, anchorId: null });
  const [developPresetsOpen, setDevelopPresetsOpen] = useState(false);
  const openDevelopPresets = useCallback(() => { openDevelopDock(); setDevelopPresetsOpen(true); }, [openDevelopDock]);
  const quickSessionRef = useRef<QuickViewSession | null>(null);
  const pendingQuickProgress = useRef(new Map<string, QuickViewSession[]>());
  const quickProgressTimer = useRef<number | null>(null);
  const mergeQuickProgress = useCallback((current: QuickViewSession, progress: QuickViewSession): QuickViewSession => {
    if (current.indexed) return { ...current, complete: progress.complete, totalCount: progress.totalCount ?? current.totalCount };
    current.items.push(...progress.items);
    if (progress.complete) {
      return { ...current, items: [...current.items].sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true })), complete: true };
    }
    return { ...current, complete: false };
  }, []);
  const acceptQuickSession = useCallback((session: QuickViewSession) => {
    const selected = session.items.find((item) => item.id === session.selectedId);
    const photo = selected && mapCatalogAssets([selected])[0];
    if (!photo) return;
    let next = session;
    for (const progress of pendingQuickProgress.current.get(session.sessionId ?? '') ?? []) next = mergeQuickProgress(next, progress);
    pendingQuickProgress.current.clear();
    quickSessionRef.current = next;
    setQuickSession(next);
    setQuickPhoto({ ...photo, temporary: true });
    setQuickSelection({ selectedIds: new Set([photo.id]), focusId: photo.id, anchorId: photo.id });
    setViewerPhoto(null);
    setTaskDrawerOpen(false);
    leavePhotoDevelop();
  }, [mergeQuickProgress, leavePhotoDevelop]);
  useEffect(() => {
    const unsubscribe = window.desktopApi.onOpenImages(acceptQuickSession);
    const unsubscribeProgress = window.desktopApi.onOpenImagesProgress((progress) => {
      const current = quickSessionRef.current;
      if (!progress.sessionId) return;
      if (current?.sessionId === progress.sessionId) {
        const next = mergeQuickProgress(current, progress);
        quickSessionRef.current = next;
        if (progress.complete) {
          if (quickProgressTimer.current !== null) window.clearTimeout(quickProgressTimer.current);
          quickProgressTimer.current = null;
          setQuickSession(next);
        } else if (quickProgressTimer.current === null) {
          const refreshDelay = next.items.length >= 100_000 ? 1_000 : next.items.length >= 10_000 ? 500 : 100;
          quickProgressTimer.current = window.setTimeout(() => {
            quickProgressTimer.current = null;
            const latest = quickSessionRef.current;
            if (latest && latest.sessionId === progress.sessionId) setQuickSession({ ...latest });
          }, refreshDelay);
        }
      } else {
        const pending = pendingQuickProgress.current.get(progress.sessionId) ?? [];
        pending.push(progress);
        pendingQuickProgress.current.set(progress.sessionId, pending);
        if (pendingQuickProgress.current.size > 2) pendingQuickProgress.current.delete(pendingQuickProgress.current.keys().next().value!);
      }
    });
    void window.desktopApi.takePendingOpenImages().then((session) => { if (session) acceptQuickSession(session); }).catch(() => undefined);
    return () => {
      unsubscribe(); unsubscribeProgress();
      if (quickProgressTimer.current !== null) window.clearTimeout(quickProgressTimer.current);
      quickProgressTimer.current = null;
    };
  }, [acceptQuickSession, mergeQuickProgress]);
  const [viewerPhotos, setViewerPhotos] = useState<Photo[]>([]);
  const viewerSourcePhotos = useRef<Photo[]>([]);
  const viewerPaging = useRef<{ input: ListCatalogAssetsInput; totalCount: number; before: boolean; after: boolean; pending: Partial<Record<'before' | 'after', Promise<Photo[]>>> } | null>(null);
  const viewerWindowOffset = useRef(0);
  const viewerMetadataPatches = useRef(new Map<string, Photo>());
  const catalogDirtyWhileViewer = useRef(false);
  const [viewerResultId, setViewerResultId] = useState<string | undefined>(undefined);
  const [viewerOptions, setViewerOptions] = useState<ViewerOpenOptions>({});
  const viewerCatalogScope = useRef<string | null>(null);
  const showViewerWindow = (source: Photo[], position: number) => {
    const start = viewerWindowStart(position, source.length);
    viewerWindowOffset.current = start;
    setViewerPhotos(source.slice(start, start + VIEWER_WINDOW_SIZE).map((photo) => viewerMetadataPatches.current.get(photo.id) ?? photo));
  };
  const viewerRequest = useRef(0);
  const openViewerRef = useRef<(assetId: string, assetIds?: string[]) => void>(() => undefined);
  const viewerOrigin = useRef<{ focus: HTMLElement | null; drawerOpen: boolean; scroll: Array<{ element: HTMLElement; top: number; left: number }> } | null>(null);
  const closeViewer = useCallback(() => {
    const viewedId = viewerPhotoRef.current?.id;
    viewerRequest.current += 1;
    viewerCatalogScope.current = null;
    viewerSourcePhotos.current = [];
    viewerPaging.current = null;
    viewerMetadataPatches.current.clear();
    setViewerPhoto(null);
    setViewerDisplayedFile(null);
    setViewerPhotos([]);
    setViewerResultId(undefined);
    setViewerPreloading(false);
    const origin = viewerOrigin.current;
    viewerOrigin.current = null;
    if (origin) {
      setTaskDrawerOpen(origin.drawerOpen);
      window.requestAnimationFrame(() => {
        for (const { element, top, left } of origin.scroll) {
          if (element.isConnected) element.scrollTo(left, top);
        }
        const viewedCard = viewedId ? document.querySelector<HTMLElement>(`.workspace-source-page [data-asset-id="${CSS.escape(viewedId)}"]`) : null;
        if (origin.focus?.isConnected && !origin.focus.matches('.catalog-card, .catalog-list-row, body')) origin.focus.focus({ preventScroll: true });
        else if (viewedCard) viewedCard.focus({ preventScroll: true });
        else if (origin.focus?.isConnected) origin.focus.focus({ preventScroll: true });
      });
    }
  }, []);
  const [savedSelection] = useState(() => {
    try {
      const value = JSON.parse(localStorage.getItem(CATALOG_SELECTION_KEY) ?? '{}') as { scope?: string; ids?: unknown; anchorId?: unknown; focusId?: unknown; automatic?: unknown };
      return { scope: value.scope ?? '', ids: Array.isArray(value.ids) ? value.ids.filter((id): id is string => typeof id === 'string').slice(0, 5_000) : [],
        anchorId: typeof value.anchorId === 'string' ? value.anchorId : null, focusId: typeof value.focusId === 'string' ? value.focusId : null, automatic: value.automatic === true };
    } catch { return { scope: '', ids: [] as string[], anchorId: null, focusId: null, automatic: false }; }
  });
  const [sharedSelection, setSharedSelection] = useState<CatalogSelection>({ selectedIds: new Set(), anchorId: null, focusId: null });
  const selectionScopeRef = useRef<string | null>(null);
  const [workflowAssetIds, setWorkflowAssetIds] = useState<string[]>(() => loadWorkflowDraft().workflowAssetIds);
  const [workflowAssetMeta, setWorkflowAssetMeta] = useState<Record<string, WorkflowAssetMeta>>(() => loadWorkflowDraft().workflowAssetMeta);
  const [workflowReferenceAssetIds, setWorkflowReferenceAssetIds] = useState<Record<string, string[]>>(() => loadWorkflowDraft().referenceAssetIds);
  const [workflowPromptItems, setWorkflowPromptItems] = useState<PromptGenerationItem[]>(() => loadWorkflowDraft().promptItems);
  const [currentWorkflowItemId, setCurrentWorkflowItemId] = useState<string | null>(null);
  const [referenceNotice, setReferenceNotice] = useState('');
  const [workflowRules, setWorkflowRules] = useState<WorkflowRule[]>(() => loadWorkflowDraft().globalRules);
  const [selectedPromptTemplates, setSelectedPromptTemplates] = useState<Array<{ id: string; body: string }>>(() => loadWorkflowDraft().selectedPromptTemplates);
  const [workflowTemplateId, setWorkflowTemplateId] = useState(() => loadWorkflowDraft().templateId);
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      try {
        const draft = loadWorkflowDraft();
        window.localStorage.setItem(WORKFLOW_DRAFT_KEY, JSON.stringify({ ...draft, workflowAssetIds, workflowAssetMeta, referenceAssetIds: workflowReferenceAssetIds, promptItems: workflowPromptItems, globalRules: workflowRules, selectedPromptTemplates, templateId: workflowTemplateId } satisfies WorkflowDraft));
      } catch {
        // localStorage may be unavailable in restricted sessions; the in-memory queue remains usable.
      }
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [selectedPromptTemplates, workflowAssetIds, workflowAssetMeta, workflowReferenceAssetIds, workflowPromptItems, workflowRules, workflowTemplateId]);
  useEffect(() => {
    if (currentWorkflowItemId && !workflowAssetIds.includes(currentWorkflowItemId) && !workflowPromptItems.some((item) => item.id === currentWorkflowItemId)) setCurrentWorkflowItemId(null);
  }, [currentWorkflowItemId, workflowAssetIds, workflowPromptItems]);
  const [viewerPreloading, setViewerPreloading] = useState(false);
  useEffect(() => { closeViewer(); }, [activeTab, closeViewer]);
  useEffect(() => {
    if (!viewerPreloading && !viewerPhoto) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"], .tag-editor-popover')) return;
      event.preventDefault();
      closeViewer();
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [closeViewer, viewerPhoto, viewerPreloading]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogCountPending, setCatalogCountPending] = useState(false);
  const [catalogWorkflowPending, setCatalogWorkflowPending] = useState(false);
  const [catalogImportProgress, setCatalogImportProgress] = useState<CatalogImportProgress | null>(null);
  const importingCatalog = useRef<CatalogImportProgress | null>(null);
  const catalogFolderRoots = useRef(new Map<string, string>());
  const rememberCatalogFolderRoots = useCallback((folders: CatalogFolder[]) => {
    for (const folder of folders) catalogFolderRoots.current.set(folder.id, folder.rootId);
  }, []);
  useEffect(() => rememberCatalogFolderRoots(catalogFolders), [catalogFolders, rememberCatalogFolderRoots]);
  const readSidebarFolders = useCallback((folders: CatalogFolder[]) => {
    rememberCatalogFolderRoots(folders);
    if (!folders.some(({ countsPending }) => countsPending)) {
      setCatalogFolders((current) => current.some(({ countsPending }) => countsPending) ? folders : current);
    }
  }, [rememberCatalogFolderRoots]);
  const importAffectsFolders = useCallback((progress: CatalogImportProgress, ids: readonly string[]) =>
    !ids.length || ids.some((id) => progress.folderIds.includes(id)
      || !catalogFolderRoots.current.has(id) || progress.folderIds.includes(catalogFolderRoots.current.get(id)!)), []);
  const catalogUsesOrdinaryCursor = useRef(false);
  const publishedWorkflowScope = useRef<string | null>(null);
  const catalogCountRequest = useRef(0);
  const [catalogTiming, setCatalogTiming] = useState<LibraryWorkspaceProps['catalogTiming']>(null);
  const catalogSelectionStarted = useRef<number | null>(null);
  const catalogFolderSwitchAt = useRef(0);
  const watchedGalleryRoots = useRef(new Set<string | undefined>());
  const watchedGalleryRefreshAt = useRef(0);
  const watchedCatalogEventAt = useRef(0);
  const watchedNavigationPending = useRef(false);
  const [catalogExternalRevision, setCatalogExternalRevision] = useState(0);
  const beginCatalogFolderSwitch = useCallback(() => {
    catalogSelectionStarted.current = performance.now();
    catalogFolderSwitchAt.current = Date.now();
    catalogRequest.current += 1;
    catalogCountRequest.current += 1;
  }, []);
  const [nextCursor, setNextCursor] = useState<CatalogAssetCursor | null>(null);
  const [catalogReady, setCatalogReady] = useState(false);
  const [catalogLoadError, setCatalogLoadError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchDraft, setSearchDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [photoFilters, setPhotoFilters] = useState<PhotoFilters>(() => {
    try {
      const current: unknown = JSON.parse(localStorage.getItem(CATALOG_FILTERS_KEY) ?? 'null');
      if (current && typeof current === 'object' && !Array.isArray(current)) {
        const value = current as Partial<PhotoFilters>;
        const groupBy = Array.isArray(value.groupBy) ? value.groupBy.filter((dimension) => typeof dimension === 'string' && dimension in browseDimensions).slice(0, 10) : [];
        const groupOrder = Object.fromEntries(Object.entries(value.groupOrder ?? {}).filter(([dimension, order]) => dimension in browseDimensions && (order === 'asc' || order === 'desc'))) as PhotoFilters['groupOrder'];
        return { groupBy, groupOrder, burstGap: value.burstGap && [500, 1000, 2000, 3000, 5000].includes(value.burstGap) ? value.burstGap : undefined, mediaType: value.mediaType === 'image' || value.mediaType === 'video' ? value.mediaType : 'all', minimumRating: typeof value.minimumRating === 'number' && value.minimumRating >= 0 && value.minimumRating <= 5 ? value.minimumRating : null,
          ratingOperator: value.ratingOperator === 'eq' || value.ratingOperator === 'lte' ? value.ratingOperator : 'gte',
          flags: Array.isArray(value.flags) ? value.flags.filter((flag) => flag === 'picked' || flag === 'rejected' || flag === 'unflagged') : [],
          colors: Array.isArray(value.colors) ? value.colors.filter((color) => color === 'red' || color === 'yellow' || color === 'green' || color === 'blue' || color === 'purple') : [] };
      }
      const saved: unknown = JSON.parse(localStorage.getItem('photoallisai.catalog-group-order') ?? 'null');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        const groupOrder = Object.fromEntries(Object.entries(saved).filter(([, order]) => order === 'asc' || order === 'desc')) as PhotoFilters['groupOrder'];
        return { ...emptyPhotoFilters, groupOrder };
      }
    } catch { /* restricted storage */ }
    return emptyPhotoFilters;
  });
  useEffect(() => {
    try { localStorage.setItem('photoallisai.catalog-group-order', JSON.stringify(photoFilters.groupOrder)); } catch { /* restricted storage */ }
  }, [photoFilters.groupOrder]);
  useEffect(() => {
    try { localStorage.setItem(CATALOG_FILTERS_KEY, JSON.stringify(photoFilters)); } catch { /* restricted storage */ }
  }, [photoFilters]);
  const catalogFilterInput = useMemo(() => ({ mediaType: photoFilters.mediaType, minimumRating: photoFilters.minimumRating, ratingOperator: photoFilters.ratingOperator, flags: photoFilters.flags, colors: photoFilters.colors }), [photoFilters.mediaType, photoFilters.minimumRating, photoFilters.ratingOperator, photoFilters.flags, photoFilters.colors]);
  const catalogUserActivityAt = useRef(Date.now());
  useEffect(() => {
    let lastSent = 0;
    const report = () => {
      const now = Date.now();
      catalogUserActivityAt.current = now;
      if (now - lastSent < 1_000) return;
      lastSent = now;
      window.desktopApi.reportUserActivity();
    };
    const noteScroll = () => { catalogUserActivityAt.current = Date.now(); };
    report();
    window.addEventListener('wheel', report, { passive: true, capture: true });
    window.addEventListener('scroll', noteScroll, { passive: true, capture: true });
    window.addEventListener('pointerdown', report, true);
    window.addEventListener('keydown', report, true);
    return () => {
      window.removeEventListener('wheel', report, true);
      window.removeEventListener('scroll', noteScroll, true);
      window.removeEventListener('pointerdown', report, true);
      window.removeEventListener('keydown', report, true);
    };
  }, []);
  const [sortBy, setSortBy] = useState<CatalogSort>('fileName');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc' | undefined>('asc');
  const selectionScope = JSON.stringify([selectedFolderId, selectedFolderIds, selectedAlbumId, selectedSmartCollection, selectedTagId, favoriteOnly, searchQuery, sortBy, sortDirection, photoFilters.mediaType, photoFilters.minimumRating, photoFilters.ratingOperator, photoFilters.flags, photoFilters.colors]);
  const catalogRequest = useRef(0);
  const smartCollectionsRequest = useRef(0);
  const catalogPagePending = useRef(false);
  const loadedCatalogCount = useRef(0);
  const loadedCatalogIds = useRef(new Set<string>());
  const catalogRefreshInFlight = useRef(false);
  const groupedBrowse = useRef(false);
  useLayoutEffect(() => { groupedBrowse.current = photoFilters.groupBy.length > 0; }, [photoFilters.groupBy]);

  useEffect(() => {
    applyCatalogFileNameAlignment(catalogFileNameCentered());
    let preference: AppSettings['theme'] = 'system';
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const refresh = () => applyTheme(preference);
    const onThemeChange = (event: Event) => {
      preference = (event as CustomEvent<AppSettings['theme']>).detail;
      refresh();
    };
    void window.desktopApi.getAppSettings().then((settings) => {
      preference = settings.theme;
      setLocale(settings.locale);
      refresh();
    });
    const unsubscribeSettings = window.desktopApi.onCatalogChanged((_assets, _rootId, source) => {
      if (source === 'watcher') return;
      void window.desktopApi.getAppSettings().then((settings) => {
        preference = settings.theme;
        setLocale(settings.locale);
        refresh();
      });
    });
    media.addEventListener('change', refresh);
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    return () => {
      media.removeEventListener('change', refresh);
      window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
      unsubscribeSettings();
    };
  }, []);

  useEffect(() => {
    void window.desktopApi.listExportPresets().then(setExportPresets);
  }, []);

  useEffect(() => {
    let active = true;
    void window.desktopApi.getWorkspaceSession().then(async (session) => {
      if (!active) return;
      let project: VideoProject | null = null;
      if (session.openTabs.includes('video-editor')) {
        const projectId = window.localStorage.getItem('photoallisai.video-editor.active-project');
        if (projectId) {
          const projects = await window.desktopApi.listVideoProjects().catch(() => []);
          project = projects.find((item) => item.id === projectId) ?? null;
        }
        const assetId = window.localStorage.getItem('photoallisai.video-editor.active-asset');
        if (!project && !projectId && assetId) {
          project = await openSourceVideoProject(assetId).catch((error: unknown) => {
            if (active) setNavigationNotice(String(error));
            return null;
          });
          if (active && project) {
            window.localStorage.setItem('photoallisai.video-editor.active-project', project.id);
            window.localStorage.removeItem('photoallisai.video-editor.active-asset');
          }
        }
      }
      if (!active) return;
      setEditorProject(project);
      if (project) setVideoProjectKind(project.kind);
      setOpenTabs(project ? session.openTabs : session.openTabs.filter((tab) => tab !== 'video-editor'));
      setActiveTab(!project && session.activeTab === 'video-editor' ? 'library' : session.activeTab);
      setSelectedFolderId(session.library.selectedFolderId);
      setSelectedFolderIds(session.library.selectedFolderIds.length ? session.library.selectedFolderIds : session.library.selectedFolderId ? [session.library.selectedFolderId] : []);
      setSelectedAlbumId(session.library.selectedAlbumId);
      setSelectedSmartCollection(session.library.selectedSmartCollection);
      setSelectedTagId(session.library.selectedTagId);
      setSelectedAssetId(session.library.selectedAssetId);
      setFavoriteOnly(session.library.favoriteOnly);
      setSortBy(session.library.sortBy);
      setSortDirection(session.library.sortDirection);
      setSearchDraft(session.library.searchQuery);
      setSearchQuery(session.library.searchQuery);
      setSessionReady(true);
    }).catch(() => setSessionReady(true));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!sessionReady) return;
    const session: WorkspaceSession = {
      version: 2,
      openTabs,
      activeTab,
      library: { selectedFolderId, selectedFolderIds, selectedAlbumId, selectedSmartCollection, selectedTagId, selectedAssetId, favoriteOnly, sortBy, ...(sortDirection ? { sortDirection } : {}), searchQuery: searchDraft.trim() }
    };
    const saveSession = () => { void window.desktopApi.saveWorkspaceSession(session).catch(() => undefined); };
    if (activeTab === 'video-editor' && editorProject) {
      saveSession();
      return;
    }
    const timeout = window.setTimeout(saveSession, 400);
    return () => window.clearTimeout(timeout);
  }, [activeTab, editorProject, favoriteOnly, openTabs, searchDraft, selectedAlbumId, selectedAssetId, selectedFolderId, selectedFolderIds, selectedSmartCollection, selectedTagId, sessionReady, sortBy, sortDirection]);

  const refreshCatalog = useCallback(async function refresh(
    folderId: string | null = selectedFolderId, preserveLoaded = false, refreshNavigation = true, preparedPage?: CatalogAssetPage, external = false
  ): Promise<void> {
    const folderIds = folderId && folderId === selectedFolderId && selectedFolderIds.length > 1 ? selectedFolderIds : [];
    const request = ++catalogRequest.current;
    const countRequest = ++catalogCountRequest.current;
    const folderSwitch = catalogSelectionStarted.current !== null && !preserveLoaded;
    const timing = { id: crypto.randomUUID(), started: catalogSelectionStarted.current ?? performance.now() };
    catalogSelectionStarted.current = null;
    let longestTask = 0;
    const observer = PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longestTask = Math.max(longestTask, entry.duration);
    }) : undefined;
    observer?.observe({ type: 'longtask' });
    const input: ListCatalogAssetsInput = {
      ...catalogFilterInput, folderId: folderIds.length ? null : folderId, folderIds, tagId: selectedTagId,
      albumId: selectedAlbumId, smartCollection: selectedSmartCollection, favoriteOnly, sortBy,
      ...(sortDirection ? { sortDirection } : {}), query: searchQuery
    };
    const collectionsRequest = ++smartCollectionsRequest.current;
    catalogRefreshInFlight.current = true;
    setCatalogLoadError('');
    const loadedCount = preserveLoaded ? loadedCatalogCount.current : 200;
    catalogPagePending.current = false;
    setLoadingMore(true);
    const loadNavigation = refreshNavigation || !catalogNavigationLoaded.current;
    if (loadNavigation) {
      setNavigationLoading(true);
      void Promise.all([
        window.desktopApi.listCatalogFolderNavigation({
          expandedIds: loadFolderAppearance().expandedIds,
          selectedFolderIds: folderIds.length ? folderIds : folderId ? [folderId] : []
        }),
        window.desktopApi.listCatalogTags(),
        window.desktopApi.listCatalogAlbums()
      ]).then(([navigation, tags, albums]) => {
        if (request !== catalogRequest.current || collectionsRequest !== smartCollectionsRequest.current) return;
        catalogNavigationLoaded.current = true;
        setCatalogFolders(navigation.folders);
        setCatalogTags(tags);
        setCatalogAlbums(albums);
        if (selectedTagId && !tags.some((tag) => tag.id === selectedTagId)) setSelectedTagId(null);
        if (selectedAlbumId && !albums.some((album) => album.id === selectedAlbumId)) setSelectedAlbumId(null);
      }).catch(() => { /* The next refresh retries navigation. */ }).finally(() => {
        if (request === catalogRequest.current) setNavigationLoading(false);
      });
    }
    try {
      const importing = importingCatalog.current;
      const isImporting = Boolean(importing && importAffectsFolders(importing, folderIds.length ? folderIds : folderId ? [folderId] : []));
      const limit = folderSwitch ? 96 : external ? Math.max(96, Math.min(loadedCount, 200)) : 200;
      const firstInput = { ...input, ...(isImporting ? { workflow: false } : {}), deferTotalCount: true, limit };
      const preview = publishedWorkflowScope.current !== selectionScope || catalogUsesOrdinaryCursor.current;
      const page = preparedPage ?? await window.desktopApi.listCatalogAssetPage(firstInput, timing.id, preview);
      const ordinaryCursor = isImporting || page.workflowPending === true;
      const pagingInput = ordinaryCursor ? { ...input, workflow: false } : input;
      reportCatalogPhase(timing.id, 'catalog-ipc', performance.now() - timing.started);
      if (request !== catalogRequest.current) return;
      const accumulated = [...page.items];
      let cursor = page.nextCursor;
      while (preserveLoaded && cursor && accumulated.length < loadedCount) {
        const nextPage = await window.desktopApi.listCatalogAssetPage({ ...pagingInput, cursor, totalCountHint: page.totalCount, limit: 500 });
        if (request !== catalogRequest.current) return;
        accumulated.push(...nextPage.items);
        cursor = nextPage.nextCursor;
      }
      const nextPhotos = mapCatalogAssets(accumulated);
      if (preparedPage || !ordinaryCursor && catalogUsesOrdinaryCursor.current && publishedWorkflowScope.current === selectionScope) {
        const representatives = new Map<string, string>();
        for (const asset of accumulated) {
          for (const member of asset.workflow?.members ?? []) representatives.set(member.asset.id, asset.id);
        }
        if (representatives.size) {
          const resolveSelection = (id: string | null) => id === null ? null : representatives.get(id) ?? id;
          setSelectedAssetId(resolveSelection);
          setSharedSelection((current) => ({
            ...current, selectedIds: new Set([...current.selectedIds].map((id) => representatives.get(id) ?? id)),
            anchorId: resolveSelection(current.anchorId), focusId: resolveSelection(current.focusId)
          }));
        }
      }
      catalogUsesOrdinaryCursor.current = ordinaryCursor;
      publishedWorkflowScope.current = selectionScope;
      loadedCatalogCount.current = nextPhotos.length;
      loadedCatalogIds.current = new Set(nextPhotos.map((photo) => photo.id));
      const publishPage = () => {
        setCatalogWorkflowPending(page.workflowPending === true);
        setCatalogPhotos(nextPhotos);
        if (external) setCatalogExternalRevision((revision) => revision + 1);
        setCatalogPhotoFolderIds(folderIds.length ? folderIds : folderId ? [folderId] : []);
        setCatalogDataScope(selectionScope);
        setCatalogTotal(Math.max(page.totalCount, nextPhotos.length));
        setCatalogCountPending(isImporting || Boolean(page.countToken));
        setCatalogTiming(timing);
        setNextCursor(cursor);
        setCatalogReady(true);
      };
      if (external) startTransition(publishPage);
      else publishPage();
      const scope = JSON.stringify([folderId, folderIds, selectedAlbumId, selectedSmartCollection, selectedTagId]);
      if (viewerCatalogScope.current !== null && viewerCatalogScope.current !== scope) {
        viewerRequest.current += 1;
        viewerPaging.current = null;
        if (nextPhotos.length) {
          viewerCatalogScope.current = scope;
          viewerSourcePhotos.current = nextPhotos;
          viewerMetadataPatches.current.clear();
          showViewerWindow(nextPhotos, 0);
          setViewerPhoto((current) => current ? nextPhotos[0]! : null);
          setViewerResultId(undefined);
          setViewerOptions({});
          if (!groupedBrowse.current) viewerPaging.current = {
            input: { ...catalogFilterInput, folderId: folderIds.length ? null : folderId, folderIds,
              tagId: selectedTagId, albumId: selectedAlbumId, smartCollection: selectedSmartCollection,
              favoriteOnly, sortBy, ...(sortDirection ? { sortDirection } : {}), query: searchQuery, workflow: !ordinaryCursor },
            totalCount: page.totalCount, before: false, after: cursor !== null, pending: {}
          };
        }
      }
      if (page.countToken && !isImporting) {
        const readExactCount = async (token: string) => {
          let count = await window.desktopApi.resolveCatalogAssetCount(token, timing.id).catch(() => null);
          for (let attempt = 0; count === null && countRequest === catalogCountRequest.current && attempt < 3; attempt += 1) {
            if (attempt) await new Promise<void>((resolve) => window.setTimeout(resolve, 250 * attempt));
            if (countRequest !== catalogCountRequest.current) return;
            const fresh = await window.desktopApi.listCatalogAssetPage({ ...pagingInput, deferTotalCount: true, limit: 1 });
            if (countRequest !== catalogCountRequest.current) return;
            count = fresh.countToken ? await window.desktopApi.resolveCatalogAssetCount(fresh.countToken, timing.id) : fresh.totalCount;
          }
          if (countRequest !== catalogCountRequest.current) return;
          if (count === null) throw new Error('CATALOG_COUNT_CHANGED');
          setCatalogTotal(Math.max(count, loadedCatalogCount.current));
          setCatalogCountPending(false);
          const paging = viewerPaging.current;
          if (paging && paging.input.folderId === input.folderId) paging.totalCount = count;
        };
        const countToken = page.countToken;
        const resolveCount = () => {
          if (countRequest !== catalogCountRequest.current) return;
          void readExactCount(countToken).catch(() => {
            if (countRequest === catalogCountRequest.current) setNavigationNotice('暂时无法计算总数，当前仍可浏览照片。');
          });
        };
        if (folderSwitch) window.setTimeout(resolveCount, 200);
        else resolveCount();
      }
      if (page.workflowPending && !isImporting) {
        void window.desktopApi.listCatalogAssetPage(firstInput).then(async (ready) => {
          // Scrolling can advance catalogRequest while this scope is still current.
          if (countRequest !== catalogCountRequest.current) return;
          if (!ready.workflowStatus?.matched && !ready.workflowStatus?.conflicts
            && ready.items.length === page.items.length
            && ready.items.every((item, index) => item.id === page.items[index]?.id)) {
            // Keep paging the list we published until the next refresh.
            setCatalogWorkflowPending(false);
            return;
          }
          await refresh(folderId, true, false, ready);
        }).catch(() => {
          if (countRequest !== catalogCountRequest.current) return;
          setCatalogWorkflowPending(false);
          setNavigationNotice('流程匹配失败，照片仍可浏览。刷新图库可重试。');
        });
      }
    } catch (error) {
      if (request === catalogRequest.current) {
        if (preparedPage) {
          setCatalogWorkflowPending(false);
          setNavigationNotice('暂时无法更新流程匹配，照片仍可浏览。');
        } else {
          setCatalogLoadError(error instanceof Error ? error.message : '无法加载图库');
          setCatalogReady(true);
        }
      }
    } finally {
      for (const entry of observer?.takeRecords() ?? []) longestTask = Math.max(longestTask, entry.duration);
      observer?.disconnect();
      if (longestTask) reportCatalogPhase(timing.id, 'catalog-long-task', longestTask);
      if (loadNavigation) window.setTimeout(() => {
        if (collectionsRequest !== smartCollectionsRequest.current) return;
        void window.desktopApi.listCatalogSmartCollections().then((collections) => {
          if (collectionsRequest !== smartCollectionsRequest.current) return;
          setCatalogSmartCollections(collections);
          if (selectedSmartCollection && !collections.some((collection) => collection.id === selectedSmartCollection)) setSelectedSmartCollection(null);
        }).catch(() => undefined);
      }, 120);
      if (request === catalogRequest.current) catalogRefreshInFlight.current = false;
      if (request === catalogRequest.current && !catalogPagePending.current) setLoadingMore(false);
    }
  }, [favoriteOnly, catalogFilterInput, importAffectsFolders, searchQuery, selectedAlbumId, selectedFolderId, selectedFolderIds, selectedSmartCollection, selectedTagId, sortBy, sortDirection, selectionScope, setNavigationNotice]);

  useEffect(() => {
    if (!sessionReady) return;
    void refreshCatalog(undefined, false, false);
  }, [refreshCatalog, sessionReady]);

  useEffect(() => {
    let timer: number | undefined;
    const unsubscribe = window.desktopApi.onCatalogImportProgress((progress) => {
      const first = importingCatalog.current === null;
      importingCatalog.current = progress.complete ? null : progress;
      setCatalogImportProgress(importingCatalog.current);
      window.clearTimeout(timer);
      if (!importAffectsFolders(progress, selectedFolderIds.length ? selectedFolderIds : selectedFolderId ? [selectedFolderId] : [])) return;
      if (viewerPhotoRef.current) {
        if (progress.complete) catalogDirtyWhileViewer.current = true;
        return;
      }
      const refreshWhenIdle = () => {
        if (viewerPhotoRef.current) {
          catalogDirtyWhileViewer.current = true;
          return;
        }
        if (catalogRefreshInFlight.current || catalogPagePending.current || Date.now() - catalogUserActivityAt.current < 350) {
          timer = window.setTimeout(refreshWhenIdle, 350);
          return;
        }
        void refreshCatalog(selectedFolderId, true, false);
      };
      if (first && !progress.complete) void refreshCatalog(selectedFolderId, true, false);
      else refreshWhenIdle();
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [importAffectsFolders, refreshCatalog, selectedFolderId, selectedFolderIds]);

  useEffect(() => window.desktopApi.onCatalogFoldersRelocated((relocations) => {
    const map = new Map(relocations);
    if (activeCatalogFolderIds.current.some((id) => map.has(id))) {
      activeCatalogFolderIds.current = activeCatalogFolderIds.current.map((id) => map.get(id) ?? id);
      beginCatalogFolderSwitch();
    }
    setSelectedFolderId((current) => current ? map.get(current) ?? current : current);
    setSelectedFolderIds((current) => {
      if (!current.some((id) => map.has(id))) return current;
      return [...new Set(current.map((id) => map.get(id) ?? id))];
    });
  }), [beginCatalogFolderSwitch]);

  const catalogChangeAffectsSelection = useCallback((rootId?: string) => {
    if (!rootId || !selectedFolderId || selectedAlbumId || selectedSmartCollection || selectedTagId) return true;
    const scope = selectedFolderIds.length ? selectedFolderIds : [selectedFolderId];
    return scope.some((id) => !catalogFolderRoots.current.has(id) || catalogFolderRoots.current.get(id) === rootId);
  }, [selectedFolderId, selectedFolderIds, selectedAlbumId, selectedSmartCollection, selectedTagId]);
  useEffect(() => {
    let timer: number | undefined;
    let navigationTimer: number | undefined;
    let active = true;
    const refreshWhenReady = () => {
      timer = undefined;
      if (!watchedGalleryRoots.current.size) return;
      if (![...watchedGalleryRoots.current].some(catalogChangeAffectsSelection)) { watchedGalleryRoots.current.clear(); return; }
      const now = Date.now();
      const wait = Math.max(catalogFolderSwitchAt.current + 750, watchedGalleryRefreshAt.current + 2600) - now;
      if (wait > 0 || catalogRefreshInFlight.current || catalogPagePending.current) {
        timer = window.setTimeout(refreshWhenReady, Math.max(wait, 150));
        return;
      }
      watchedGalleryRoots.current.clear();
      watchedGalleryRefreshAt.current = now;
      void refreshCatalog(selectedFolderId, true, false, undefined, true);
    };
    const queueRefresh = () => {
      if (timer === undefined && watchedGalleryRoots.current.size) timer = window.setTimeout(refreshWhenReady, 200);
    };
    const refreshNavigationCounts = () => {
      navigationTimer = undefined;
      if (!watchedNavigationPending.current) return;
      const now = Date.now();
      const wait = Math.max(watchedCatalogEventAt.current + 3_500, catalogFolderSwitchAt.current + 1_200) - now;
      if (wait > 0 || catalogRefreshInFlight.current || catalogPagePending.current) {
        navigationTimer = window.setTimeout(refreshNavigationCounts, Math.max(wait, 200));
        return;
      }
      watchedNavigationPending.current = false;
      void Promise.all([window.desktopApi.listCatalogTags(), window.desktopApi.listCatalogAlbums(), window.desktopApi.listCatalogSmartCollections()])
        .then(([tags, albums, collections]) => {
          if (!active) return;
          setCatalogTags(tags);
          setCatalogAlbums(albums);
          setCatalogSmartCollections(collections);
        }).catch(() => undefined);
    };
    if (watchedNavigationPending.current) navigationTimer = window.setTimeout(refreshNavigationCounts, 200);
    queueRefresh();
    const unsubscribe = window.desktopApi.onCatalogChanged((updatedAssets, affectedRootId, source) => {
      if (source === 'watcher') {
        watchedCatalogEventAt.current = Date.now();
        if (catalogChangeAffectsSelection(affectedRootId)) {
          watchedGalleryRoots.current.add(affectedRootId);
          watchedNavigationPending.current = true;
          if (navigationTimer === undefined) navigationTimer = window.setTimeout(refreshNavigationCounts, 3_500);
          queueRefresh();
        }
        return;
      }
      if (!catalogChangeAffectsSelection(affectedRootId)) return;
      const patches = updatedAssets?.length ? new Map(mapCatalogAssets(updatedAssets).map((photo) => [photo.id, photo])) : null;
      if (patches) startTransition(() => {
        for (const [id, photo] of patches) viewerMetadataPatches.current.set(id, photo);
        setViewerPhoto((current) => current && patches.has(current.id) ? { ...current, ...patches.get(current.id)! } : current);
        setViewerPhotos((current) => current.some((photo) => patches.has(photo.id))
          ? current.map((photo) => patches.has(photo.id) ? { ...photo, ...patches.get(photo.id)! } : photo) : current);
      });
      if (updatedAssets && updatedAssets.length === 0) {
        void refreshCatalog(selectedFolderId, true, false);
        return;
      }
      if (patches && viewerPhotoRef.current) {
        catalogDirtyWhileViewer.current = true;
        return;
      }
      const canPatch = !!updatedAssets?.length
        && !catalogPagePending.current
        && !catalogRefreshInFlight.current
        && !loadingMore
        && sortBy !== 'rating'
        && photoFilters.mediaType === 'all'
        && photoFilters.minimumRating === null
        && photoFilters.flags.length === 0
        && photoFilters.colors.length === 0
        && !favoriteOnly
        && !selectedSmartCollection;
      if (!canPatch) {
        void refreshCatalog(selectedFolderId, true);
        return;
      }
      startTransition(() => setCatalogPhotos((current) => current.some((photo) => patches!.has(photo.id))
        ? current.map((photo) => patches!.has(photo.id) ? { ...photo, ...patches!.get(photo.id)! } : photo) : current));
      const collectionsRequest = ++smartCollectionsRequest.current;
      void window.desktopApi.listCatalogSmartCollections().then((collections) => {
        if (collectionsRequest === smartCollectionsRequest.current) setCatalogSmartCollections(collections);
      }).catch(() => {
        if (collectionsRequest === smartCollectionsRequest.current) void refreshCatalog(selectedFolderId, true);
      });
    });
    return () => {
      active = false;
      unsubscribe();
      window.clearTimeout(timer);
      window.clearTimeout(navigationTimer);
    };
  }, [catalogChangeAffectsSelection, selectedAlbumId, selectedFolderIds, selectedTagId, favoriteOnly, loadingMore, photoFilters.colors.length, photoFilters.flags.length, photoFilters.mediaType, photoFilters.minimumRating, refreshCatalog, selectedFolderId, selectedSmartCollection, sortBy]);

  useEffect(() => {
    if (viewerPhoto || !catalogDirtyWhileViewer.current) return;
    catalogDirtyWhileViewer.current = false;
    void refreshCatalog(selectedFolderId, true);
  }, [viewerPhoto, refreshCatalog, selectedFolderId]);

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearchQuery(searchDraft.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [searchDraft]);

  const importFolders = useCallback(async () => {
    await window.desktopApi.importFolders().catch((error: unknown) => {
      setNavigationNotice(error instanceof Error ? error.message : '无法关联文件夹');
    });
  }, [setNavigationNotice]);
  const importExternalMedia = useCallback(async (paths: string[], targetFolderId: string | null) => {
    try {
      const count = await window.desktopApi.importExternalMedia({ paths, targetFolderId });
      if (count) {
        await refreshCatalog();
        setNavigationNotice(`已导入 ${count} 个媒体文件`);
      } else setNavigationNotice('没有找到可导入的图片或视频文件。');
    } catch (error) {
      setNavigationNotice(error instanceof Error ? error.message : '导入媒体文件失败');
    }
  }, [refreshCatalog, setNavigationNotice]);
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (activeTab !== 'library' || E2E_DEMO_MODE || event.defaultPrevented || event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      void window.desktopApi.pasteExternalMedia({ targetFolderId: selectedFolderId }).then(async (count) => {
        if (!count) return;
        await refreshCatalog();
        setNavigationNotice(`已粘贴 ${count} 个媒体文件`);
      }).catch((error: unknown) => setNavigationNotice(error instanceof Error ? error.message : '粘贴媒体文件失败'));
    };
    window.addEventListener('paste', onPaste, true);
    return () => window.removeEventListener('paste', onPaste, true);
  }, [activeTab, refreshCatalog, selectedFolderId, setNavigationNotice]);

  const relinkFolder = async (folderId: string) => {
    const result = await window.desktopApi.relinkCatalogFolder(folderId);
    if (result) await refreshCatalog();
  };

  const synchronizeFolder = async (folderId: string) => {
    return window.desktopApi.synchronizeCatalogFolder(folderId);
  };

  const syncFolderXmp = (input: { direction: 'read' | 'write'; folderIds: string[] }) => window.desktopApi.syncCatalogXmp(input);

  const revealFolder = (folderId: string) => window.desktopApi.revealCatalogFolder(folderId);

  const unregisterFolder = async (folderId: string) => {
    await window.desktopApi.unregisterCatalogFolder({ folderId });
    setSelectedFolderId(null);
    setSelectedFolderIds([]);
    setSelectedAssetId(null);
    await refreshCatalog(null);
  };

  const moveFolder = async (sourceFolderId: string, targetFolderId: string) => {
    if (typeof window.desktopApi.moveCatalogFolder !== 'function') {
      throw new Error('DESKTOP_API_OUTDATED');
    }
    const result = await window.desktopApi.moveCatalogFolder({ sourceFolderId, targetFolderId });
    setSelectedFolderId(result.folder.id);
    setSelectedAlbumId(null);
    setSelectedSmartCollection(null);
    await refreshCatalog(result.folder.id);
    return result.folder;
  };

  const openWorkspaceTab = useCallback((tab: WorkspaceTab) => {
    if (tab === 'viewer' || videoExportBusyRef.current) return;
    setOpenTabs((current) => current.includes(tab) ? current : [...current, tab]);
    setActiveTab(tab);
  }, [setActiveTab]);

  const openVideoProject = useCallback((project: VideoProject, panel: 'edit' | 'artwork' = 'edit') => {
    if (videoExportBusyRef.current) return;
    setEditorProject(project);
    setVideoProjectKind(project.kind);
    setViewerPhoto(null);
    window.localStorage.removeItem('photoallisai.video-editor.active-asset');
    window.localStorage.setItem('photoallisai.video-editor.active-project', project.id);
    openWorkspaceTab('video-editor');
    const side = dockGroups.left.includes(panel) ? 'left' : 'right';
    setDockGroups((current) => ({
      ...current, [side]: current[side].includes(panel) ? current[side] : [...current[side], panel],
      [side === 'left' ? 'activeLeft' : 'activeRight']: panel
    }));
    setPanelVisibility((current) => ({ ...current, [side]: true }));
  }, [dockGroups.left, dockGroups.right, openWorkspaceTab]);

  const editSourceVideo = useCallback(async (photo: Photo, panel?: 'edit' | 'artwork') => {
    if (videoExportBusyRef.current || photo.temporary || mediaTypeForFormat(photo.format) !== 'video') return;
    const request = ++sourceProjectRequest.current;
    try {
      const project = await openSourceVideoProject(photo.id);
      if (request === sourceProjectRequest.current) await latestVideoProject(project).then((latest) => {
        if (request === sourceProjectRequest.current) openVideoProject(latest, panel);
      });
    } catch (error) {
      if (request === sourceProjectRequest.current) setNavigationNotice(String(error));
    }
  }, [openVideoProject, setNavigationNotice]);

  const editVideoProject = (project: VideoProject) => {
    void latestVideoProject(project).then(openVideoProject).catch((error: unknown) => {
      setFilmProgress((current) => ({ ...current, error: String(error) }));
    });
  };

  const createVideoProject = async (title: string) => {
    openVideoProject(await window.desktopApi.createVideoProject({ title }));
    await refreshVideoProjects();
  };

  const deleteVideoProject = async (project: VideoProject) => {
    await latestVideoProject(project);
    if (!await window.desktopApi.deleteVideoProject(project.id)) return;
    if (editorProject?.id === project.id) {
      setEditorProject(null);
      window.localStorage.removeItem('photoallisai.video-editor.active-project');
    }
    await refreshVideoProjects();
  };

  const renderVideoProject = async (project: VideoProject) => {
    setRenderingFilms((current) => new Set([...current, project.id]));
    try {
      await latestVideoProject(project);
      await window.desktopApi.renderAutoFilm(project.id);
    } finally {
      setRenderingFilms((current) => new Set([...current].filter((id) => id !== project.id)));
      await refreshVideoProjects();
    }
  };

  const filmSelection = catalogDataScope === selectionScope && !sharedSelection.automatic ? sharedSelection.selectedIds : new Set<string>();
  const startFolderFilm = (external = false) => {
    if ((!selectedFolderId && !filmSelection.size) || isDemo || filmStarting.current || filmProgress.active || videoExportBusyRef.current) return;
    filmStarting.current = true;
    setFilmProgress({ active: true, text: external ? '正在准备外部剪辑指令' : '正在准备自动成片' });
    if (!external) openWorkspaceTab('auto-films');
    const input = { ...(selectedFolderId ? { folderId: selectedFolderId } : {}),
      ...(filmSelection.size ? { assetIds: [...filmSelection] } : {}), requirement: filmRequirement };
    const start = external ? window.desktopApi.copyAutoFilmHandoff(input) : window.desktopApi.startAutoFilms(input);
    void start
      .then(() => window.desktopApi.getAutoFilmProgress()).then(setFilmProgress)
      .catch((error: unknown) => setFilmProgress({ active: false, text: '', error: String(error) }))
      .finally(() => { filmStarting.current = false; });
  };

  useEffect(() => {
    const openEditor = (event: Event) => {
      if (videoExportBusyRef.current) return;
      const photo = viewerPhotoRef.current;
      if (!photo || photo.id !== (event as CustomEvent<string>).detail || photo.temporary) return;
      void editSourceVideo(photo);
    };
    window.addEventListener('photoallisai:edit-video', openEditor);
    return () => window.removeEventListener('photoallisai:edit-video', openEditor);
  }, [editSourceVideo]);

  const reorderWorkspaceTabs = useCallback((source: WorkspaceTab, targetIndex: number) => {
    if (videoExportBusyRef.current) return;
    setOpenTabs((current) => {
      const from = current.indexOf(source);
      if (from < 0) return current;
      const next = [...current];
      next.splice(from, 1);
      const adjusted = Math.max(0, Math.min(targetIndex > from ? targetIndex - 1 : targetIndex, next.length));
      if (adjusted === from) return current;
      next.splice(adjusted, 0, source);
      return next;
    });
  }, []);

  const closeWorkspaceTab = useCallback((tab: WorkspaceTab) => {
    if (tab === 'library' || videoExportBusyRef.current) return;
    setOpenTabs((current) => current.filter((item) => item !== tab));
    setActiveTab((current) => current === tab ? 'library' : current);
    setWorkspaceLayout((current) => {
      const remove = (node: WorkspaceLayoutNode): WorkspaceLayoutNode | null => node.kind === 'leaf' ? (node.tab === tab ? null : node) : (() => { const first = remove(node.first); const second = remove(node.second); return first && second ? { ...node, first, second } : first ?? second; })();
      return remove(current) ?? { kind: 'leaf', tab: 'library' };
    });
    if (tab === 'settings') setSettingsSection('models');
    if (tab === 'video-editor') {
      sourceProjectRequest.current++;
      setEditorProject(null);
      window.localStorage.removeItem('photoallisai.video-editor.active-asset');
      window.localStorage.removeItem('photoallisai.video-editor.active-project');
    }
  }, [setActiveTab]);

  useEffect(() => {
    const unsubscribe = window.desktopApi.onMenuCommand((command) => {
      if (command === 'open-library') openWorkspaceTab('library');
      else if (command === 'open-viewer' && selectedAssetId) {
        const open = new CustomEvent(OPEN_CATALOG_VIEWER_EVENT, { cancelable: true, detail: selectedAssetId });
        if (activeTab !== 'library' || window.dispatchEvent(open)) openViewerRef.current(selectedAssetId);
      }
      else if (command === 'open-batch' || command === 'open-workflow') openWorkspaceTab('batch');
      else if (command === 'open-templates' || command === 'open-prompt-templates') openWorkspaceTab('templates');
      else if (command === 'open-tasks' || command === 'open-task-center') openWorkspaceTab('tasks');
      else if (command === 'open-settings') openWorkspaceTab('settings');
      else if (command === 'import-folders') void importFolders();
      else if (command === 'refresh-catalog') void refreshCatalog();
      else if (command === 'select-all') {
        const focused = document.activeElement;
        if (focused instanceof HTMLTextAreaElement || (focused instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email', 'password'].includes(focused.type))) {
          focused.select();
        } else if (focused instanceof HTMLElement && focused.isContentEditable) {
          const range = document.createRange();
          range.selectNodeContents(focused);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        } else if (focused instanceof Element && !focused.closest('input, textarea, select')) {
          const photoList = focused.closest('.filmstrip, .catalog-grid, .catalog-list-view');
          photoList?.dispatchEvent(new Event('photoallisai:select-all-photos', { bubbles: true }));
        }
      }
      else if (command === 'clear-selection') {
        const focused = document.activeElement;
        if (focused instanceof Element && !focused.closest('input, textarea, select, [contenteditable="true"]') && focused.closest('.filmstrip, .catalog-grid, .catalog-list-view')) setSharedSelection({ selectedIds: new Set(), anchorId: null, focusId: selectedAssetId });
      }
      else if (command === 'close-workspace') { if (quickPhoto) { setQuickSession(null); setQuickPhoto(null); } else if (viewerPhoto || viewerPreloading) closeViewer(); else closeWorkspaceTab(activeTab); }
      else window.dispatchEvent(new CustomEvent('photoallisai:menu-command', { detail: command }));
    });
    return unsubscribe;
  }, [activeTab, closeViewer, closeWorkspaceTab, importFolders, openWorkspaceTab, refreshCatalog, selectedAssetId, viewerPhoto, viewerPreloading, quickPhoto]);

  useEffect(() => {
    const handleWorkspaceShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() === 'a') {
        const target = event.target;
        if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email', 'password'].includes(target.type))) {
          event.preventDefault();
          target.select();
        }
        return;
      }
      if (event.key.toLowerCase() === 'w' && (quickPhoto || viewerPhoto || viewerPreloading || activeTab !== 'library')) {
        event.preventDefault();
        if (quickPhoto) { setQuickSession(null); setQuickPhoto(null); } else if (viewerPhoto || viewerPreloading) closeViewer(); else closeWorkspaceTab(activeTab);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        const currentIndex = openTabs.indexOf(activeTab);
        const direction = event.shiftKey ? -1 : 1;
        const nextIndex = (currentIndex + direction + openTabs.length) % openTabs.length;
        setActiveTab(openTabs[nextIndex]!);
      }
    };
    window.addEventListener('keydown', handleWorkspaceShortcut);
    return () => window.removeEventListener('keydown', handleWorkspaceShortcut);
  }, [activeTab, closeViewer, closeWorkspaceTab, openTabs, setActiveTab, viewerPhoto, viewerPreloading, quickPhoto]);

  const loadMoreCatalog = useCallback(async () => {
    if (!nextCursor || loadingMore || catalogRefreshInFlight.current || catalogPagePending.current) return;
    catalogPagePending.current = true;
    const request = ++catalogRequest.current;
    setLoadingMore(true);
    try {
      const page = await window.desktopApi.listCatalogAssetPage({
        folderId: selectedFolderIds.length > 1 ? null : selectedFolderId,
        folderIds: selectedFolderIds.length > 1 ? selectedFolderIds : [],
        tagId: selectedTagId,
        albumId: selectedAlbumId,
        smartCollection: selectedSmartCollection,
        favoriteOnly,
        ...catalogFilterInput,
        sortBy,
        ...(sortDirection ? { sortDirection } : {}),
        query: searchQuery,
        workflow: !catalogUsesOrdinaryCursor.current,
        cursor: nextCursor,
        totalCountHint: catalogTotal,
        limit: 500
      });
      if (request !== catalogRequest.current) return;
      const additions = mapCatalogAssets(page.items).filter((photo) => {
        if (loadedCatalogIds.current.has(photo.id)) return false;
        loadedCatalogIds.current.add(photo.id);
        return true;
      });
      loadedCatalogCount.current += additions.length;
      if (additions.length > 0) setCatalogPhotos((current) => [...current, ...additions]);
      setCatalogTotal((current) => Math.max(current, page.totalCount, loadedCatalogCount.current));
      setNextCursor(page.nextCursor);
    } catch (error) {
      if (request === catalogRequest.current) setNavigationNotice(error instanceof Error ? error.message : '无法继续加载照片');
    } finally {
      if (request === catalogRequest.current) {
        catalogPagePending.current = false;
        setLoadingMore(false);
      }
    }
  }, [nextCursor, loadingMore, selectedFolderId, selectedFolderIds, selectedTagId, selectedAlbumId, selectedSmartCollection, favoriteOnly, catalogFilterInput, sortBy, sortDirection, searchQuery, catalogTotal, setNavigationNotice]);

  useEffect(() => {
    if (activeTab !== 'library' || viewerPhoto || viewerPreloading || catalogDataScope !== selectionScope || !nextCursor || loadingMore || catalogPhotos.length >= 1_200) return;
    let timer = 0;
    const loadWhenIdle = () => {
      const idleFor = Date.now() - catalogUserActivityAt.current;
      if (idleFor < 1_200 || Date.now() - watchedCatalogEventAt.current < 2_400) {
        timer = window.setTimeout(loadWhenIdle, 350);
        return;
      }
      void loadMoreCatalog();
    };
    // Give the initial page time to render. Once idle prefetch has started,
    // keep the idle check but avoid another full pause between pages.
    timer = window.setTimeout(loadWhenIdle, catalogPhotos.length > 200 ? 150 : 1_200);
    return () => window.clearTimeout(timer);
  }, [activeTab, viewerPhoto, viewerPreloading, catalogDataScope, selectionScope, nextCursor, loadingMore, catalogPhotos.length, loadMoreCatalog]);

  const isDemo = E2E_DEMO_MODE && catalogReady && catalogTotal === 0 && catalogFolders.length === 0;
  const availablePhotos = useMemo(() => {
    if (catalogReady && !isDemo) return catalogPhotos;
    return photos.filter((photo) => (!searchQuery.trim() || photo.fileName.toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase()))
      && (photoFilters.mediaType === 'all' || mediaTypeForFormat(photo.format) === photoFilters.mediaType)
      && (photoFilters.minimumRating === null || (photoFilters.ratingOperator === 'eq' ? photo.rating === photoFilters.minimumRating : photoFilters.ratingOperator === 'lte' ? photo.rating <= photoFilters.minimumRating : photo.rating >= photoFilters.minimumRating))
      && (!photoFilters.flags.length || photoFilters.flags.includes(photo.flag ?? 'unflagged'))
      && (!photoFilters.colors.length || (photo.labelColor && photoFilters.colors.includes(photo.labelColor)))
      && (!favoriteOnly || photo.favorite));
  }, [catalogReady, isDemo, catalogPhotos, searchQuery, photoFilters, favoriteOnly]);
  useEffect(() => {
    const open = () => setTaskDrawerOpen(true);
    window.addEventListener(OPEN_TASK_DRAWER_EVENT, open);
    return () => window.removeEventListener(OPEN_TASK_DRAWER_EVENT, open);
  }, []);
  useEffect(() => {
    if (isDemo) return;
    let active = true;
    const refresh = () => {
      void window.desktopApi.listTaskPage({ includeBatchMembers: true, limit: 20, cursor: null }).then((page) => {
        if (active) {
          setGlobalTasks((current) => current.length === page.items.length && page.items.every((task, index) =>
            current[index]?.id === task.id && current[index]?.updatedAt === task.updatedAt
            && current[index]?.status === task.status && current[index]?.progress === task.progress
          ) ? current : page.items);
          setGlobalTaskCounts((current) => current.activeCount === page.activeCount && current.queuedCount === page.queuedCount
            && current.failedCount === page.failedCount && current.pausedCount === page.pausedCount ? current
            : { activeCount: page.activeCount, queuedCount: page.queuedCount, failedCount: page.failedCount, pausedCount: page.pausedCount });
        }
      }).catch(() => undefined);
    };
    refresh();
    const interval = window.setInterval(refresh, 1_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [isDemo]);
  useEffect(() => {
    if (workflowAssetIds.length === 0) return;
    setWorkflowAssetMeta((current) => {
      let changed = false;
      const next = { ...current };
      for (const id of workflowAssetIds) {
        if (next[id]) continue;
        const photo = availablePhotos.find((item) => item.id === id);
        if (!photo) continue;
        next[id] = { id: photo.id, fileName: photo.fileName, src: photo.src, ...(photo.thumbnailSrc ? { thumbnailSrc: photo.thumbnailSrc } : {}), format: photo.format };
        changed = true;
      }
      return changed ? next : current;
    });
  }, [availablePhotos, workflowAssetIds]);
  const contextSelectedIds = useMemo(() => quickPhoto ? new Set<string>() : viewerPhoto && sharedSelection.selectedIds.size === 0 ? new Set([viewerPhoto.id]) : sharedSelection.selectedIds, [quickPhoto, viewerPhoto, sharedSelection.selectedIds]);
  const catalogImportProcessed = catalogImportProgress && importAffectsFolders(catalogImportProgress, selectedFolderIds.length ? selectedFolderIds : selectedFolderId ? [selectedFolderId] : [])
    ? catalogImportProgress.processed : null;
  const relationGrouping = useCatalogGrouping({
    ...catalogFilterInput,
    folderId: selectedFolderIds.length > 1 ? null : selectedFolderId,
    folderIds: selectedFolderIds.length > 1 ? selectedFolderIds : [],
    albumId: selectedAlbumId, tagId: selectedTagId, smartCollection: selectedSmartCollection,
    favoriteOnly, query: searchQuery, sortBy, sortDirection
  }, catalogReady && !isDemo && catalogImportProcessed === null ? photoFilters.groupingMode : undefined, photoFilters.burstGap ?? 1_000, catalogChangeAffectsSelection);
  const relationEntries = relationGrouping.page?.entries;
  const relationPhotos = useMemo(() => relationEntries ? mapCatalogAssets(relationEntries.map(({ asset }) => asset)) : undefined, [relationEntries]);
  const relationGroups = useMemo(() => relationEntries
    ? new Map(relationEntries.map(({ asset, group, count }) => [asset.id, { group, count }]))
    : undefined, [relationEntries]);
  const visibleCatalogPhotos = relationPhotos ?? availablePhotos;
  const globalFocusPhoto = quickPhoto ?? viewerPhoto ?? visibleCatalogPhotos.find((photo) => photo.id === sharedSelection.focusId)
    ?? catalogPhotos.find((photo) => photo.id === sharedSelection.focusId)
    ?? visibleCatalogPhotos.find((photo) => photo.id === selectedAssetId)
    ?? visibleCatalogPhotos[0];
  const contextPhotos = useMemo(() => {
    if (quickPhoto) return [];
    if (!viewerPhoto) return visibleCatalogPhotos;
    return [viewerPhoto, ...viewerPhotos.filter((photo) => photo.id !== viewerPhoto.id)];
  }, [quickPhoto, viewerPhoto, viewerPhotos, visibleCatalogPhotos]);
  const resolveAiInputPhotos = useCallback(async (assetIds: string[]) => {
    const byId = new Map(contextPhotos.map((photo) => [photo.id, photo]));
    const originals = assetIds.flatMap((id) => byId.has(id) ? [byId.get(id)!] : []);
    if (readVersionTarget() !== 'raw' || isDemo || !originals.length) return originals;
    const resolved: Photo[] = [];
    for (let offset = 0; offset < originals.length; offset += 500) {
      const ids = originals.slice(offset, offset + 500).map((photo) => photo.id);
      resolved.push(...mapCatalogAssets((await window.desktopApi.resolveCatalogRawSources(ids)).filter((asset): asset is CatalogAsset => asset !== null)));
    }
    return resolved;
  }, [contextPhotos, isDemo]);
  const addAssetsToWorkflow = useCallback(async (assetIds: string[]) => {
    const selectedPhotos = await resolveAiInputPhotos(assetIds).catch(() => {
      window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: '无法读取所选照片的 RAW 文件。' }));
      return [];
    });
    const validIds = [...new Set(selectedPhotos.map((photo) => photo.id))];
    if (!validIds.length) return;
    setWorkflowAssetIds((current) => {
      const next = [...current, ...validIds.filter((id) => !current.includes(id))];
      const added = next.length - current.length;
      window.dispatchEvent(new CustomEvent(OPERATION_NOTICE_EVENT, { detail: added > 0 ? `已加入 ${added} 张照片到 AI 批量修图${added < validIds.length ? `，${validIds.length - added} 张已在修图列表中` : ''}。` : '所选照片已在 AI 批量修图中。' }));
      return next;
    });
    setWorkflowAssetMeta((current) => {
      const next = { ...current };
      for (const photo of selectedPhotos) {
        next[photo.id] = { id: photo.id, fileName: photo.fileName, src: photo.src, ...(photo.thumbnailSrc ? { thumbnailSrc: photo.thumbnailSrc } : {}), format: photo.format };
      }
      return next;
    });
  }, [resolveAiInputPhotos]);
  const addAssetsAsReferences = useCallback(async (assetIds: string[]) => {
    const itemId = currentWorkflowItemId;
    if (!itemId || (!workflowAssetIds.includes(itemId) && !workflowPromptItems.some((item) => item.id === itemId))) return;
    const selectedPhotos = await resolveAiInputPhotos(assetIds).catch(() => {
      setReferenceNotice('无法读取所选照片的 RAW 文件。');
      return null;
    });
    if (!selectedPhotos) return;
    const validIds = [...new Set(selectedPhotos.map((photo) => photo.id))].filter((id) => id !== itemId);
    const promptItem = workflowPromptItems.some((item) => item.id === itemId);
    const existing = promptItem ? workflowPromptItems.find((item) => item.id === itemId)?.referenceAssetIds ?? [] : workflowReferenceAssetIds[itemId] ?? [];
    const limit = promptItem ? 8 : 7;
    const additions = validIds.filter((id) => !existing.includes(id)).slice(0, Math.max(0, limit - existing.length));
    if (!additions.length) { setReferenceNotice(existing.length >= limit ? '这一项最多支持 8 张输入图片。' : '所选图片已在参考图列表中。'); return; }
    if (promptItem) setWorkflowPromptItems((items) => items.map((item) => item.id === itemId ? { ...item, referenceAssetIds: [...item.referenceAssetIds, ...additions] } : item));
    else setWorkflowReferenceAssetIds((current) => ({ ...current, [itemId]: [...(current[itemId] ?? []), ...additions] }));
    setReferenceNotice('');
  }, [resolveAiInputPhotos, currentWorkflowItemId, workflowAssetIds, workflowPromptItems, workflowReferenceAssetIds]);
  const removeWorkflowAsset = useCallback((assetId: string) => {
    setWorkflowAssetIds((current) => current.filter((id) => id !== assetId));
    setWorkflowAssetMeta((current) => {
      const next = { ...current };
      delete next[assetId];
      return next;
    });
  }, []);
  const moveWorkflowAsset = useCallback((assetId: string, direction: -1 | 1) => setWorkflowAssetIds((current) => {
    const index = current.indexOf(assetId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= current.length) return current;
    const next = [...current];
    const currentValue = next[index];
    const targetValue = next[target];
    if (currentValue === undefined || targetValue === undefined) return current;
    next[index] = targetValue;
    next[target] = currentValue;
    return next;
  }), []);
  const displayTotal = isDemo ? 128 : catalogTotal;
  useEffect(() => {
    if (!catalogReady || catalogDataScope !== selectionScope) return;
    const scopeChanged = selectionScopeRef.current !== selectionScope;
    selectionScopeRef.current = selectionScope;
    const visibleIds = new Set(availablePhotos.map((photo) => photo.id));
    setSharedSelection((current) => {
      const restored = scopeChanged && savedSelection.scope === selectionScope;
      const base: CatalogSelection = restored ? { selectedIds: new Set(savedSelection.ids), anchorId: savedSelection.anchorId, focusId: savedSelection.focusId, automatic: savedSelection.automatic }
        : scopeChanged ? { selectedIds: new Set<string>(), anchorId: null, focusId: null } : current;
      const pending = nextCursor !== null && (!scopeChanged || restored);
      const retained = [...base.selectedIds].filter((id) => visibleIds.has(id) || pending);
      const preferred = restored && base.focusId && (visibleIds.has(base.focusId) || pending) ? base.focusId
        : selectedAssetId && (visibleIds.has(selectedAssetId) || pending) ? selectedAssetId
        : base.focusId && (visibleIds.has(base.focusId) || pending) ? base.focusId : retained.at(-1) ?? availablePhotos[0]?.id ?? null;
      if (!scopeChanged && retained.length === current.selectedIds.size && current.focusId === preferred) return current;
      const selectedIds = new Set(retained.length > 0 ? retained : preferred ? [preferred] : []);
      return { selectedIds, anchorId: selectedIds.has(base.anchorId ?? '') ? base.anchorId : preferred, focusId: preferred,
        automatic: base.automatic === true || (retained.length === 0 && selectedIds.size > 0) };
    });
  }, [availablePhotos, catalogReady, catalogDataScope, nextCursor, savedSelection, selectedAssetId, selectionScope]);
  useEffect(() => {
    if (!catalogReady || catalogDataScope !== selectionScope || selectionScopeRef.current !== selectionScope) return;
    const save = () => {
      try { localStorage.setItem(CATALOG_SELECTION_KEY, JSON.stringify({ scope: selectionScope, ids: [...sharedSelection.selectedIds].slice(0, 5_000), anchorId: sharedSelection.anchorId, focusId: sharedSelection.focusId, automatic: sharedSelection.automatic })); }
      catch { /* restricted storage */ }
    };
    const timeout = window.setTimeout(save, 250);
    window.addEventListener('beforeunload', save);
    return () => { window.clearTimeout(timeout); window.removeEventListener('beforeunload', save); };
  }, [catalogReady, catalogDataScope, selectionScope, sharedSelection]);
  const fetchViewerEdge = (direction: 'before' | 'after'): Promise<Photo[]> => {
    const paging = viewerPaging.current;
    if (!paging || !paging[direction]) return Promise.resolve([]);
    if (paging.pending[direction]) return paging.pending[direction];
    const edge = direction === 'before' ? viewerSourcePhotos.current[0] : viewerSourcePhotos.current.at(-1);
    if (!edge) return Promise.resolve([]);
    const cursor: CatalogAssetCursor = {
      id: edge.id, modifiedAt: edge.modifiedAt ?? 0,
      ...(paging.input.sortBy === 'fileName' ? { sortValue: edge.fileName } : paging.input.sortBy === 'rating' ? { sortValue: edge.rating } : {})
    };
    const request = viewerRequest.current;
    const promise = window.desktopApi.listCatalogAssetPage({ ...paging.input, cursor, cursorDirection: direction, totalCountHint: paging.totalCount, limit: 100 })
      .then((page) => {
        if (request !== viewerRequest.current || viewerPaging.current !== paging) return [];
        const additions = mapCatalogAssets(page.items);
        paging[direction] = page.nextCursor !== null;
        if (!additions.length) return [];
        const currentId = viewerPhotoRef.current?.id;
        const source = direction === 'before' ? [...additions, ...viewerSourcePhotos.current] : [...viewerSourcePhotos.current, ...additions];
        const position = source.findIndex((item) => item.id === currentId);
        const start = Math.max(0, Math.min(source.length - 300, position - 150));
        if (start > 0) paging.before = true;
        if (start + 300 < source.length) paging.after = true;
        viewerSourcePhotos.current = source.slice(start, start + 300);
        showViewerWindow(viewerSourcePhotos.current, viewerSourcePhotos.current.findIndex((item) => item.id === currentId));
        return additions;
      }).catch(() => [] as Photo[]).finally(() => { if (paging.pending[direction] === promise) delete paging.pending[direction]; });
    paging.pending[direction] = promise;
    return promise;
  };
  const navigateViewerBoundary = (direction: -1 | 1) => {
    const currentId = viewerPhotoRef.current?.id;
    void fetchViewerEdge(direction < 0 ? 'before' : 'after').then(() => {
      if (viewerPhotoRef.current?.id !== currentId) return;
      const source = viewerSourcePhotos.current;
      const next = source[source.findIndex((item) => item.id === currentId) + direction];
      if (next) {
        setViewerPhoto(viewerMetadataPatches.current.get(next.id) ?? next);
        setViewerResultId(undefined);
        showViewerWindow(source, source.findIndex((item) => item.id === next.id));
      }
    });
  };
  const openedPhoto = quickPhoto ?? viewerPhoto;
  const canShowPhotoControls = Boolean(openedPhoto && !openedPhoto.liveMotionUrl && (openedPhoto.temporary || !isDemo) && canDevelopPhoto(openedPhoto));
  const activeDockPanel = (side: 'left' | 'right') => {
    const panels = dockGroups[side];
    const selected = side === 'left' ? dockGroups.activeLeft : dockGroups.activeRight;
    if (!canShowPhotoControls && selected === 'develop') return panels.find((panel) => panel !== 'develop');
    return panels.includes(selected) ? selected : panels[0];
  };
  const leftDockPanel = activeDockPanel('left');
  const rightDockPanel = activeDockPanel('right');
  const developPanelVisible = (panelVisibility.right && rightDockPanel === 'develop')
    || (panelVisibility.left && leftDockPanel === 'develop');
  const developViewFor = (photo: Photo | null): DevelopView | undefined => {
    if (!developPanelVisible || !canShowPhotoControls || !photo) return undefined;
    return developedView?.assetId === photo.id && developedView.view.panelOpen ? developedView.view : undefined;
  };
  const workspaceProps: LibraryWorkspaceProps = {
    view: 'library',
    active: !viewerPhoto && !quickPhoto,
    onOpenViewer: (assetId, assetIds, options) => void openViewer(assetId, assetIds, options),
    onBrowseVersion: leavePhotoDevelop,
    onOpenDevelop: openDevelopDock,
    onOpenDevelopPresets: openDevelopPresets,
    developView: developViewFor(viewerPhoto),
    artworkDock: viewerPhoto ? artworkDock : null,
    onNavigateViewerBoundary: navigateViewerBoundary,
    availablePhotos: relationPhotos ?? availablePhotos,
    relationGroups,
    relationGroupingStatus: relationGrouping.status,
    retryRelationGrouping: relationGrouping.retry,
    catalogFolders,
    catalogAlbums,
    catalogSmartCollections,
    catalogTags,
    exportPresets,
    isDemo,
    selectedFolderId,
    selectedFolderIds,
    catalogPhotoFolderIds,
    selectedAlbumId,
    selectedSmartCollection,
    selectedTagId,
    selectedAssetId,
    selection: sharedSelection,
    totalCount: relationGrouping.page?.total ?? displayTotal,
    catalogCountPending,
    catalogWorkflowPending,
    catalogImportProcessed,
    catalogTiming,
    filterSearch: searchDraft,
    photoFilters,
    onPhotoFiltersChange: setPhotoFilters,
    sortDirection,
    onSortDirectionChange: setSortDirection,
    onSearchChange: setSearchDraft,
    favoriteOnly,
    sortBy,
    hasMore: relationPhotos ? relationGrouping.hasMore : nextCursor !== null,
    loadingMore: relationPhotos ? relationGrouping.loadingMore : loadingMore,
    catalogDataScope,
    catalogExternalRevision,
    searchQuery,
    onSelectedAssetChange: setSelectedAssetId,
    onSelectionChange: setSharedSelection,
    onFavoriteOnlyChange: setFavoriteOnly,
    onSortByChange: setSortBy,
    onSelectFolder: (id) => {
      activeCatalogFolderIds.current = id ? [id] : [];
      if (id !== selectedFolderId || selectedFolderIds.length > 1) beginCatalogFolderSwitch();
      setSelectedFolderId(id);
      setSelectedFolderIds(activeCatalogFolderIds.current);
      setSelectedAlbumId(null);
      setSelectedSmartCollection(null);
    },
    onSelectFolders: (ids) => { activeCatalogFolderIds.current = ids; beginCatalogFolderSwitch(); setSelectedFolderIds(ids); setSelectedFolderId(ids[0] ?? null); setSelectedAlbumId(null); setSelectedSmartCollection(null); },
    onSelectAlbum: (id) => { setSelectedAlbumId(id); setSelectedFolderId(null); setSelectedFolderIds([]); setSelectedSmartCollection(null); },
    onSelectSmartCollection: (id) => { setSelectedSmartCollection(id); setSelectedFolderId(null); setSelectedFolderIds([]); setSelectedAlbumId(null); },
    onSelectTag: setSelectedTagId,
    onLoadMore: relationPhotos ? relationGrouping.loadMore : () => void loadMoreCatalog(),
    onRefreshCatalog: refreshCatalog,
    onRefreshAlbums: refreshCatalog,
    onImportFolders: importFolders,
    onRelinkFolder: relinkFolder,
    onSynchronizeFolder: synchronizeFolder,
    onRevealFolder: revealFolder,
    onUnregisterFolder: unregisterFolder,
    onMoveFolder: moveFolder,
    onOpenTaskCenter: () => openWorkspaceTab('tasks'),
    onOpenTemplates: () => openWorkspaceTab('templates'),
    onAddAssetsToWorkflow: (ids) => { addAssetsToWorkflow(ids); openWorkspaceTab('batch'); },
    onAddAssetsToAgent: (ids) => { addAssetsToWorkflow(ids); addDockPanel('agent', 'right'); setPanelVisibility((current) => ({ ...current, right: true })); },
    onAddAssetsToBatch: (ids) => { addAssetsToWorkflow(ids); openWorkspaceTab('batch'); },
    onStartSmartAnalysis: (text, assetIds = []) => { setAgentLaunchRequest({ id: crypto.randomUUID(), text, assetIds }); addDockPanel('agent', 'right'); setPanelVisibility((current) => ({ ...current, right: true })); }
  };
  const openViewer = async (assetId: string, assetIds?: string[], options: ViewerOpenOptions = {}) => {
    const ordinaryCursor = catalogUsesOrdinaryCursor.current;
    const request = ++viewerRequest.current;
    const origin = viewerOrigin.current ?? {
      focus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      drawerOpen: taskDrawerOpen,
      scroll: Array.from(document.querySelectorAll<HTMLElement>('.workspace-source-page *'))
        .filter((element) => element.scrollTop > 0 || element.scrollLeft > 0)
        .map((element) => ({ element, top: element.scrollTop, left: element.scrollLeft }))
    };
    setViewerPreloading(true);
    try {
      const catalogSequence = !isDemo && !photoFilters.groupBy.length && assetIds === undefined && !options.target && !options.results;
      const ids = [...new Set([...(catalogSequence ? [assetId] : assetIds ?? availablePhotos.map((item) => item.id)), ...(options.results?.map((result) => result.assetId) ?? [])])];
      if (options.results) {
        const liveResults = (await Promise.all([...new Set(options.results.map((result) => result.assetId))].map((id) => window.desktopApi.listGenerationResults(id)))).flat();
        const liveById = new Map(liveResults.map((result) => [result.id, result]));
        const results = options.results.flatMap((result) => liveById.has(result.id) ? [liveById.get(result.id)!] : []);
        options = { ...options, results, resultId: results.some((result) => result.id === options.resultId) ? options.resultId : results[0]?.id };
      }
      if (!ids.includes(assetId)) ids.push(assetId);
      const byId = new Map(catalogSequence ? [] : availablePhotos.map((item) => [item.id, item] as const));
      const missing = ids.filter((id) => !byId.has(id));
      if (!catalogSequence) for (let offset = 0; offset < missing.length; offset += 500) {
        const page = await window.desktopApi.listCatalogAssetPage({ assetIds: missing.slice(offset, offset + 500), limit: 500 });
        for (const item of mapCatalogAssets(page.items)) byId.set(item.id, item);
      }
      if (request !== viewerRequest.current) return;
      const photo = catalogSequence ? availablePhotos.find((item) => item.id === assetId) : byId.get(assetId);
      if (!photo) {
        setNavigationNotice('该任务的图片已从图库移除，无法打开。');
        return;
      }
      const openingSource = options.resultId
        ? options.results?.find((result) => result.id === options.resultId)?.resultUrl
        : undefined;
      const previewSource = openingSource ?? photo.src;
      if (mediaTypeForFormat(photo.format) !== 'video' && !photo.liveMotionUrl && previewSource) {
        const image = new window.Image();
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => { if (settled) return; settled = true; resolve(); };
          const decode = () => { void image.decode().then(() => { rememberDecodedImage(previewSource); if (image.naturalHeight > 0) rememberImageAspectRatio(previewSource, image.naturalWidth / image.naturalHeight); finish(); }, finish); };
          image.onload = decode;
          image.onerror = finish;
          window.setTimeout(finish, 1_500);
          image.src = previewSource;
          if (image.complete) {
            if (image.naturalWidth > 0) decode();
            else finish();
          }
        });
      }
      if (request !== viewerRequest.current) return;
      viewerOrigin.current = origin;
      viewerCatalogScope.current = JSON.stringify([selectedFolderId, selectedFolderIds.length > 1 ? selectedFolderIds : [], selectedAlbumId, selectedSmartCollection, selectedTagId]);
      let sourcePhotos = catalogSequence ? [photo] : ids.flatMap((id) => byId.has(id) ? [byId.get(id)!] : []);
      if (catalogSequence) {
        const input: ListCatalogAssetsInput = {
          ...catalogFilterInput, folderId: selectedFolderIds.length > 1 ? null : selectedFolderId,
          folderIds: selectedFolderIds.length > 1 ? selectedFolderIds : [], tagId: selectedTagId,
          albumId: selectedAlbumId, smartCollection: selectedSmartCollection, favoriteOnly, sortBy,
          ...(sortDirection ? { sortDirection } : {}), query: searchQuery, workflow: !ordinaryCursor
        };
        const anchor: CatalogAssetCursor = {
          id: photo.id, modifiedAt: photo.modifiedAt ?? 0,
          ...(sortBy === 'fileName' ? { sortValue: photo.fileName } : sortBy === 'rating' ? { sortValue: photo.rating } : {})
        };
        const [beforePage, afterPage] = await Promise.all([
          window.desktopApi.listCatalogAssetPage({ ...input, cursor: anchor, cursorDirection: 'before', limit: 100 }),
          window.desktopApi.listCatalogAssetPage({ ...input, cursor: anchor, cursorDirection: 'after', limit: 100 })
        ]);
        if (request !== viewerRequest.current) return;
        sourcePhotos = [...mapCatalogAssets(beforePage.items), photo, ...mapCatalogAssets(afterPage.items)];
        viewerPaging.current = { input, totalCount: afterPage.totalCount, before: beforePage.nextCursor !== null, after: afterPage.nextCursor !== null, pending: {} };
      }
      const selectedPosition = sourcePhotos.findIndex((item) => item.id === photo.id);
      const windowSource = sourcePhotos;
      if (!catalogSequence) viewerPaging.current = null;
      viewerSourcePhotos.current = windowSource;
      viewerMetadataPatches.current.clear();
      showViewerWindow(windowSource, windowSource.findIndex((item) => item.id === photo.id));
      setViewerDisplayedFile(null);
      setViewerPhoto(photo);
      setViewerResultId(options.resultId);
      setViewerOptions(options);
      if (!options.develop) leavePhotoDevelop();
    } catch {
      if (request === viewerRequest.current) setNavigationNotice('无法读取图片，请检查图库和原文件是否可用。');
    } finally {
      if (request === viewerRequest.current) setViewerPreloading(false);
    }
  };
  openViewerRef.current = (assetId, assetIds) => { void openViewer(assetId, assetIds); };

  const selectViewerResult = (result: GenerationResult) => {
    const next = viewerPhotos.find((photo) => photo.id === result.assetId);
    if (!next) return;
    setViewerPhoto(next);
    setViewerResultId(result.id);
    if (availablePhotos.some((photo) => photo.id === next.id)) {
      setSelectedAssetId(next.id);
      setSharedSelection({ selectedIds: new Set([next.id]), anchorId: next.id, focusId: next.id });
    }
    window.requestAnimationFrame(() => document.querySelector<HTMLElement>('.inline-photo-viewer .canvas-wrap')?.focus({ preventScroll: true }));
  };
  const removeViewerResult = (resultId: string) => {
    const sequence = viewerOptions.results;
    if (!sequence) return;
    const remaining = sequence.filter((result) => result.id !== resultId);
    setViewerOptions((current) => ({ ...current, results: remaining }));
    const next = remaining[Math.min(sequence.findIndex((result) => result.id === resultId), remaining.length - 1)];
    if (next) selectViewerResult(next);
    else closeViewer();
  };

  const unregisterFromNavigation = async (folderId: string) => {
    const folder = catalogFolders.find((item) => item.id === folderId);
    await unregisterFolder(folderId);
    setNavigationNotice(`已从图库移除「${folder?.name ?? '文件夹'}」，磁盘文件和已有元数据保持不变。`);
  };
  const trashFoldersFromNavigation = async (folderIds: string[]) => {
    let trashed = 0;
    let missing = 0;
    try {
      for (const folderId of folderIds) {
        const result = await window.desktopApi.trashCatalogFolder(folderId);
        if (result === 'trashed') trashed += 1;
        else missing += 1;
      }
    } finally {
      workspaceProps.onSelectFolder(null);
      await refreshCatalog(null);
    }
    setNavigationNotice([
      trashed ? `已将 ${trashed} 个文件夹移到系统回收站。` : '',
      missing ? `已从图库移除 ${missing} 个磁盘上已不存在的文件夹。` : ''
    ].filter(Boolean).join(''));
  };
  const dropAssetsFromNavigation = async (folderId: string, assetIds: string[], copy: boolean) => {
    if (isDemo || assetIds.length === 0) return;
    try {
      const input = { assetIds, targetFolderId: folderId, mergeRawPairs: Boolean(photoFilters.groupingMode) };
      const report = copy ? await window.desktopApi.copyCatalogAssets(input) : await window.desktopApi.moveCatalogAssets(input);
      if (report.status !== 'completed') setNavigationNotice(report.rolledBack ? '拖放操作失败，文件已恢复到原位置。' : `拖放操作未能完整恢复，请记录操作号 ${report.operationId}。`);
      else if ('copied' in report) setNavigationNotice(`已复制 ${report.copied} 个文件。`);
      else setNavigationNotice(`已移动 ${report.moved} 个文件${report.skipped ? `，${report.skipped} 个原本就在目标文件夹` : ''}。`);
      void refreshCatalog(selectedFolderId, true, false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setNavigationNotice(message.includes('TARGET_FOLDER_NOT_FOUND') ? '目标文件夹已变化，请刷新图库后重试。' : message.includes('ASSET_HAS_ACTIVE_TASKS') ? '所选照片有正在运行的任务，完成后再移动。' : message.includes('EACCES') || message.includes('EPERM') ? '无法写入目标文件夹，请检查磁盘权限。' : `拖放操作失败：${message.replace(/^Error invoking remote method [^:]+: /u, '').slice(0, 120)}`);
    }
  };

  const updateSmartCollection = (id: string, collection: CatalogSmartCollection | null) => {
    smartCollectionsRequest.current += 1;
    setCatalogSmartCollections((current) => {
      if (!collection) return current.filter((item) => item.id !== id);
      return current.some((item) => item.id === id)
        ? current.map((item) => item.id === id ? collection : item)
        : [...current, collection];
    });
    if (collection && id === selectedSmartCollection) void refreshCatalog(undefined, true, false);
  };

  const navigationPanel = <Sidebar folders={catalogFolders} albums={catalogAlbums} smartCollections={catalogSmartCollections} totalCount={catalogTotal} selectedFolderId={selectedFolderId} selectedFolderIds={selectedFolderIds} selectedAlbumId={selectedAlbumId} selectedSmartCollection={selectedSmartCollection} allPhotosSelected={!selectedFolderId && !selectedAlbumId && !selectedSmartCollection && !selectedTagId && !favoriteOnly && !searchDraft.trim() && photoFilters.mediaType === 'all' && !photoFilters.minimumRating && photoFilters.flags.length === 0 && photoFilters.colors.length === 0} tags={catalogTags} selectedTagId={selectedTagId} navigationLoading={navigationLoading} onFolderNavigationRead={readSidebarFolders} onSelectFolder={workspaceProps.onSelectFolder} onSelectFolders={workspaceProps.onSelectFolders} onSelectAlbum={workspaceProps.onSelectAlbum} onSelectSmartCollection={workspaceProps.onSelectSmartCollection} onSmartCollectionChanged={updateSmartCollection} onSelectAllPhotos={() => { workspaceProps.onSelectFolder(null); setSelectedTagId(null); setFavoriteOnly(false); setSearchDraft(''); setSearchQuery(''); setPhotoFilters((current) => ({ ...current, mediaType: 'all', minimumRating: null, flags: [], colors: [] })); }} onRefreshAlbums={refreshCatalog} onFolderChanged={(folder, previousId) => setCatalogFolders((current) => [...current.filter((item) => item.id !== folder.id && item.id !== previousId), folder])} onImportFolders={importFolders} onRelinkFolder={relinkFolder} onSynchronizeFolder={synchronizeFolder} onSyncXmp={syncFolderXmp} onStartSmartAnalysis={(text) => workspaceProps.onStartSmartAnalysis?.(text)} onRevealFolder={revealFolder} onUnregisterFolder={unregisterFromNavigation} onTrashFolders={trashFoldersFromNavigation} onMoveFolder={moveFolder} onDropAssets={dropAssetsFromNavigation} onImportExternalMedia={async (paths, folderId) => importExternalMedia(paths, folderId)} onSelectTag={setSelectedTagId} isDemo={isDemo} />;
  const selectDockPanel = (side: 'left' | 'right', panel: DockPanelId) => {
    activateDockPanel(side, panel);
    if ((panel === 'develop' || panel === 'artwork') && activeTab === 'library' && !viewerPhoto && !quickPhoto && !isDemo
      && globalFocusPhoto && canDevelopPhoto(globalFocusPhoto)) {
      void openViewer(globalFocusPhoto.id, undefined, { develop: panel === 'develop' });
    }
  };

  const developNeighborId = (photo: Photo): string | undefined => {
    if (photo.temporary) {
      const index = quickSession?.items.findIndex((item) => item.id === photo.id) ?? -1;
      return index >= 0 ? quickSession?.items[index + 1]?.id : undefined;
    }
    const photos = viewerSourcePhotos.current;
    const index = photos.findIndex((item) => item.id === photo.id);
    return index >= 0 && canDevelopPhoto(photos[index + 1] ?? photo) ? photos[index + 1]?.id : undefined;
  };

  const filmComposer = {
    folder: !isDemo && selectedFolderId ? catalogFolders.find((folder) => folder.id === selectedFolderId)?.name ?? '当前文件夹' : undefined,
    selectionCount: isDemo ? 0 : filmSelection.size, requirement: filmRequirement, setRequirement: setFilmRequirement, progress: filmProgress, start: () => startFolderFilm(), handoff: () => startFolderFilm(true)
  };
  const containsVideoEditor = (node: WorkspaceLayoutNode): boolean => node.kind === 'leaf'
    ? node.tab === 'video-editor' : containsVideoEditor(node.first) || containsVideoEditor(node.second);
  const renderDockPanel = (panel: DockPanelId) => {
    if (panel === 'edit' || panel === 'artwork') {
      const videoOpen = editorProject && containsVideoEditor(workspaceLayout) && !viewerPhoto && !quickPhoto;
      const photoOpen = viewerPhoto && !quickPhoto && canDevelopPhoto(viewerPhoto) && !isDemo;
      if (panel === 'artwork' && (photoOpen || videoOpen)) {
        return <div key={photoOpen ? 'photo-artwork-dock' : 'video-artwork-dock'} className="clip-dock-mount" ref={setArtworkDock} />;
      }
      if (panel === 'edit' && videoOpen) return <div key="active-clip-dock" className="clip-dock-mount" ref={setClipDock} />;
      return <div key="inactive-clip-dock" className="dock-empty">{globalFocusPhoto && !isDemo && !globalFocusPhoto.temporary && mediaTypeForFormat(globalFocusPhoto.format) === 'video'
        ? <button type="button" className="secondary-action compact" onClick={() => void editSourceVideo(globalFocusPhoto, panel)}>编辑所选视频</button>
        : panel === 'artwork' ? '打开照片或视频工程添加素材' : '打开视频工程开始剪辑'}</div>;
    }
    if (panel === 'develop') return openedPhoto && canShowPhotoControls
      ? <PhotoDevelop assetId={openedPhoto.id}
          requestedTool={developToolRequest?.assetId === openedPhoto.id ? developToolRequest.tool : undefined} onToolOpened={clearDevelopToolRequest}
          onShowBackgroundResult={(result) => {
            const side = dockGroups.left.includes('develop') ? 'left' : 'right';
            activateDockPanel(side, dockGroups[side].find((item) => item !== 'develop') ?? 'details');
            void openViewer(result.assetId, viewerSourcePhotos.current.map((photo) => photo.id), { resultId: result.id, results: [result] });
          }}
          selectedIds={openedPhoto.temporary
            ? (quickSelection.selectedIds.has(openedPhoto.id) ? [...quickSelection.selectedIds] : [])
            : (sharedSelection.selectedIds.has(openedPhoto.id) ? [...sharedSelection.selectedIds] : [])}
          neighborId={developNeighborId(openedPhoto)}
          presetsOpen={developPresetsOpen} onClosePresets={() => setDevelopPresetsOpen(false)} onViewChange={onDevelopViewChange}
          onClose={leavePhotoDevelop} />
      : <div className="dock-empty">选择照片开始修图</div>;
    if (panel === 'navigation') return navigationPanel;
    if (panel === 'agent') return <AgentDockPanel selectedIds={contextSelectedIds} photos={contextPhotos} launchRequest={agentLaunchRequest} onOpenResult={(result, results, assetIds) => { void openViewer(result.assetId, assetIds, { resultId: result.id, results }); }} onOpenAsset={(assetId, assetIds) => { void openViewer(assetId, assetIds); }} onClose={() => hideDockPanel('agent')} onCollapse={() => setPanelVisibility((current) => ({ ...current, [dockGroups.left.includes('agent') ? 'left' : 'right']: false }))} onMove={() => moveDockPanel('agent', 'right', 'details')} />;
    if (panel === 'details') {
      if ((!catalogReady && !viewerPhoto && !quickPhoto) || !globalFocusPhoto) return null;
      const selectedIds = quickPhoto ? quickSelection.selectedIds : contextSelectedIds;
      const socialLinkAssetIds = isDemo && !quickPhoto ? [] : selectedIds.size
        ? [...selectedIds].sort() : [globalFocusPhoto.id];
      return <GlobalDetailsPanel photo={globalFocusPhoto} socialLinkAssetIds={socialLinkAssetIds} onUpdateTags={isDemo || globalFocusPhoto.temporary ? undefined : async (update) => {
        const tags = await window.desktopApi.updateCatalogTags({ assetIds: [globalFocusPhoto.id], mergeRawPairs: Boolean(photoFilters.groupingMode), ...update });
        setCatalogTags(tags);
      }} displayedFile={viewerPhoto && viewerDisplayedFile && (viewerDisplayedFile.kind === 'result' ? viewerDisplayedFile.result.assetId === viewerPhoto.id : viewerDisplayedFile.photo.id === viewerPhoto.id || viewerPhoto.workflow?.members.some((member) => member.asset.id === viewerDisplayedFile.photo.id)) ? viewerDisplayedFile : undefined} />;
    }
    return <div className="ai-dock-with-films"><GlobalAiPanel onOpenBatch={() => openWorkspaceTab('batch')} photo={globalFocusPhoto} selectedIds={contextSelectedIds}
      selectionIncludesVideo={contextPhotos.some((photo) => contextSelectedIds.has(photo.id) && mediaTypeForFormat(photo.format) === 'video')}
      isDemo={isDemo} workspaceTab={activeTab} onOpenTemplates={() => openWorkspaceTab('templates')} onAddAssetsToWorkflow={addAssetsToWorkflow} onAddAssetsAsReferences={addAssetsAsReferences} currentWorkflowItemId={currentWorkflowItemId && (workflowAssetIds.includes(currentWorkflowItemId) || workflowPromptItems.some((item) => item.id === currentWorkflowItemId)) ? currentWorkflowItemId : null} referenceNotice={referenceNotice} workflowAssetIds={workflowAssetIds} tasks={globalTasks} workflowRules={workflowRules} onWorkflowRulesChange={setWorkflowRules} workflowTemplateId={workflowTemplateId} onWorkflowTemplateChange={setWorkflowTemplateId} />
      <div className="video-ai-dock"><FilmComposer {...filmComposer} open={() => openWorkspaceTab('auto-films')} /></div>
    </div>;
  };
  const renderWorkspaceTab = (tab: WorkspaceTab): React.ReactNode => {
    if (tab === 'video-editor') return editorProject
      ? <VideoEditor key={editorProject.id} project={editorProject} clipDock={!viewerPhoto && !quickPhoto ? clipDock : null}
          artworkDock={!viewerPhoto && !quickPhoto ? artworkDock : null} onSaved={noteEditorSaved}
          onClose={() => openWorkspaceTab('video-projects')} onExportStateChange={setVideoExportState} />
      : <main className="video-editor-empty"><Clapperboard size={26} /><h2>没有正在编辑的工程</h2>
          <button className="secondary-action" type="button" onClick={() => openWorkspaceTab('video-projects')}>返回项目</button></main>;
    if (tab === 'video-projects' || tab === 'auto-films') return <FilmWorkspace key={tab} page={tab} projects={videoProjects}
      kind={videoProjectKind} setKind={setVideoProjectKind} composer={filmComposer} openProject={editVideoProject} createProject={createVideoProject} deleteProject={deleteVideoProject}
      renderProject={renderVideoProject} rendering={renderingFilms} />;
    if (tab === 'library') return !catalogReady
      ? <main className="workspace-loading" role="status"><LoaderCircle size={14} className="loading-spinner" /><span>正在读取图库</span></main>
      : catalogLoadError ? <main className="workspace-loading" role="alert"><span>图库读取失败：{catalogLoadError}</span><button type="button" className="primary-action compact" onClick={() => void refreshCatalog()}>重试</button></main>
        : <LibraryWorkspace {...workspaceProps} />;
    if (tab === 'batch' || tab === 'workflow') return <AiWorkflowPage photos={availablePhotos} focusId={sharedSelection.focusId} workflowAssetIds={workflowAssetIds} workflowAssetMeta={workflowAssetMeta} tasks={globalTasks} globalRules={workflowRules} onGlobalRulesChange={setWorkflowRules} selectedPromptTemplates={selectedPromptTemplates} onSelectedPromptTemplatesChange={setSelectedPromptTemplates} templateId={workflowTemplateId} outputFolderId={selectedFolderIds.length <= 1 ? selectedFolderId : null} outputFolderName={catalogFolders.find((folder) => folder.id === selectedFolderId)?.name ?? '当前文件夹'} enablePromptItems={tab === 'batch'} referenceAssetIds={workflowReferenceAssetIds} onReferenceAssetIdsChange={setWorkflowReferenceAssetIds} promptItems={workflowPromptItems} onPromptItemsChange={setWorkflowPromptItems} currentWorkflowItemId={currentWorkflowItemId} onCurrentWorkflowItemChange={setCurrentWorkflowItemId} onRemoveAsset={removeWorkflowAsset} onMoveAsset={moveWorkflowAsset} onClearAssets={() => { setWorkflowAssetIds([]); setWorkflowAssetMeta({}); }} onOpenTasks={() => openWorkspaceTab('tasks')} onOpenViewer={(assetId, assetIds, options) => void openViewer(assetId, assetIds, options)} onFocusAsset={(id) => setSharedSelection((current) => ({ ...current, focusId: id }))} />;
    if (tab === 'settings') return <SettingsPage onExportPresetsChange={setExportPresets} settingsSection={settingsSection} onSettingsSectionChange={setSettingsSection} />;
    if (tab === 'templates') return <TemplatePage />;
    return <TaskCenterPage onCatalogChanged={refreshCatalog} onOpenViewer={(assetId, assetIds, options) => void openViewer(assetId, assetIds, options)} photos={availablePhotos} />;
  };
  const updateWorkspaceNode = (node: WorkspaceLayoutNode, path: number[], update: (split: Extract<WorkspaceLayoutNode, { kind: 'split' }>) => WorkspaceLayoutNode): WorkspaceLayoutNode => {
    if (path.length === 0) return node.kind === 'split' ? update(node) : node;
    if (node.kind !== 'split') return node;
    const [head, ...tail] = path;
    return head === 0 ? { ...node, first: updateWorkspaceNode(node.first, tail, update) } : { ...node, second: updateWorkspaceNode(node.second, tail, update) };
  };
  const resizeWorkspaceSplit = (event: React.PointerEvent<HTMLDivElement>, path: number[], orientation: 'vertical' | 'horizontal') => {
    if (event.button !== 0) return;
    const container = event.currentTarget.parentElement;
    if (!container) return;
    event.preventDefault();
    const bounds = container.getBoundingClientRect();
    const update = (pointer: PointerEvent) => {
      const position = orientation === 'vertical' ? pointer.clientX - bounds.left : pointer.clientY - bounds.top;
      const size = orientation === 'vertical' ? bounds.width : bounds.height;
      const ratio = clamp(position / Math.max(1, size) * 100, 25, 75);
      setWorkspaceLayout((current) => updateWorkspaceNode(current, path, (split) => ({ ...split, ratio })));
    };
    const finish = () => {
      window.removeEventListener('pointermove', update);
      document.documentElement.classList.remove(orientation === 'vertical' ? 'is-resizing-columns' : 'is-resizing-rows');
    };
    document.documentElement.classList.add(orientation === 'vertical' ? 'is-resizing-columns' : 'is-resizing-rows');
    window.addEventListener('pointermove', update);
    window.addEventListener('pointerup', finish, { once: true });
    window.addEventListener('pointercancel', finish, { once: true });
  };
  const splitWorkspaceLeaf = (node: WorkspaceLayoutNode, target: WorkspaceTab, dragged: WorkspaceTab, orientation: 'vertical' | 'horizontal', side: 'before' | 'after'): WorkspaceLayoutNode => {
    if (node.kind === 'leaf') {
      if (node.tab !== target) return node;
      const draggedNode: WorkspaceLayoutNode = { kind: 'leaf', tab: dragged };
      return side === 'before' ? { kind: 'split', orientation, ratio: 50, first: draggedNode, second: node } : { kind: 'split', orientation, ratio: 50, first: node, second: draggedNode };
    }
    return { ...node, first: splitWorkspaceLeaf(node.first, target, dragged, orientation, side), second: splitWorkspaceLeaf(node.second, target, dragged, orientation, side) };
  };
  const removeWorkspaceLeaf = (node: WorkspaceLayoutNode, tab: WorkspaceTab): WorkspaceLayoutNode | null => {
    if (node.kind === 'leaf') return node.tab === tab ? null : node;
    const first = removeWorkspaceLeaf(node.first, tab); const second = removeWorkspaceLeaf(node.second, tab);
    return first && second ? { ...node, first, second } : first ?? second;
  };
  const handleWorkspaceTabDrop = (event: React.DragEvent<HTMLElement>, targetTab: WorkspaceTab) => {
    const tab = event.dataTransfer.getData('application/x-photoallisai-workspace-tab') as WorkspaceTab;
    if (!tab || !openTabs.includes(tab) || videoExportBusyRef.current) { setWorkspaceDropTarget(null); return; }
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / Math.max(1, bounds.width);
    const y = (event.clientY - bounds.top) / Math.max(1, bounds.height);
    const xEdge = Math.min(x, 1 - x);
    const yEdge = Math.min(y, 1 - y);
    if (xEdge >= .24 && yEdge >= .24) {
      event.preventDefault();
      setWorkspaceDropTarget(null);
      setWorkspaceLayout({ kind: 'leaf', tab });
      setActiveTab(tab);
      return;
    }
    let orientation: WorkspaceSplit['orientation'];
    let side: WorkspaceSplit['side'];
    if (Math.min(x, 1 - x) < 0.24 && Math.min(x, 1 - x) <= Math.min(y, 1 - y)) { orientation = 'vertical'; side = x < 0.5 ? 'before' : 'after'; }
    else if (Math.min(y, 1 - y) < 0.24) { orientation = 'horizontal'; side = y < 0.5 ? 'before' : 'after'; }
    else { setWorkspaceDropTarget(null); return; }
    setWorkspaceDropTarget(null);
    setWorkspaceLayout((current) => {
      if (targetTab === tab) return current;
      const withoutDragged = removeWorkspaceLeaf(current, tab) ?? { kind: 'leaf', tab: targetTab };
      return splitWorkspaceLeaf(withoutDragged, targetTab, tab, orientation, side);
    });
  };
  const handleWorkspaceTabDragOver = (event: React.DragEvent<HTMLElement>, targetTab: WorkspaceTab) => {
    if (videoExportBusyRef.current || !event.dataTransfer.types.includes('application/x-photoallisai-workspace-tab')) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / Math.max(1, bounds.width);
    const y = (event.clientY - bounds.top) / Math.max(1, bounds.height);
    const xEdge = Math.min(x, 1 - x);
    const yEdge = Math.min(y, 1 - y);
    setWorkspaceDropTarget({ tab: targetTab, edge: xEdge < .24 && xEdge <= yEdge ? x < .5 ? 'left' : 'right' : yEdge < .24 ? y < .5 ? 'top' : 'bottom' : 'center' });
  };
  const renderWorkspaceNode = (node: WorkspaceLayoutNode, path: number[] = []): React.ReactNode => {
    if (node.kind === 'leaf') {
      const isDropTarget = workspaceDropTarget?.tab === node.tab;
      return <section className="workspace-split-pane" data-workspace-tab={node.tab} onDragOver={(event) => handleWorkspaceTabDragOver(event, node.tab)} onDragLeave={() => setWorkspaceDropTarget(null)} onDrop={(event) => handleWorkspaceTabDrop(event, node.tab)}>{isDropTarget && workspaceDropTarget && <div className={`workspace-drop-target is-${workspaceDropTarget.edge}`} aria-hidden="true"><span>{workspaceDropTarget.edge === 'center' ? '合并为标签页' : '在此分栏'}</span></div>}{renderWorkspaceTab(node.tab)}</section>;
    }
    return <div className={`workspace-split is-${node.orientation}`} style={node.orientation === 'vertical' ? { gridTemplateColumns: `${node.ratio}fr 5px ${100 - node.ratio}fr` } : { gridTemplateRows: `${node.ratio}fr 5px ${100 - node.ratio}fr` }}>{renderWorkspaceNode(node.first, [...path, 0])}<div className={`workspace-split-handle is-${node.orientation}`} role="separator" tabIndex={0} aria-orientation={node.orientation} aria-valuemin={25} aria-valuemax={75} aria-valuenow={node.ratio} aria-label="调整分栏比例" onPointerDown={(event) => resizeWorkspaceSplit(event, path, node.orientation)} onKeyDown={(event) => { const decrease = node.orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp'; const increase = node.orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown'; if (event.key !== decrease && event.key !== increase) return; event.preventDefault(); setWorkspaceLayout((current) => updateWorkspaceNode(current, path, (split) => ({ ...split, ratio: clamp(split.ratio + (event.key === increase ? 2 : -2), 25, 75) }))); }} />{renderWorkspaceNode(node.second, [...path, 1])}</div>;
  };

  return (
    <div className="app-shell" onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }} onDrop={(event) => {
      if (droppedAssetIds(event.dataTransfer)) { event.preventDefault(); finishPhotoDrag(); return; }
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      const paths = window.desktopApi.getDroppedFilePaths([...event.dataTransfer.files]);
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-folder-id]')?.dataset.folderId ?? null : null;
      if (paths.length) void importExternalMedia(paths, target ?? selectedFolderId);
    }}>
      <AppHeader active={activeTab} openTabs={openTabs} tabsLocked={videoExportBusy} onChange={setActiveTab} onClose={closeWorkspaceTab} onOpen={openWorkspaceTab} onReorder={reorderWorkspaceTabs} onImport={() => void importFolders()} search={searchDraft} onSearchChange={setSearchDraft} />
      {!sessionReady ? <main className="workspace-loading" role="status"><LoaderCircle size={14} className="loading-spinner" /><span>正在恢复工作区</span></main>
        : <div className="global-workspace-shell" style={{ gridTemplateColumns: `${panelVisibility.left ? globalLayout.leftWidth : 0}px ${panelVisibility.left ? 5 : 0}px minmax(0, 1fr) ${panelVisibility.right ? 5 : 0}px ${panelVisibility.right ? globalLayout.rightWidth : 0}px` }}>
              <div className="workspace-side-panel dock-panel-shell" hidden={!panelVisibility.left}>
                <DockTabs side="left" panels={dockGroups.left} active={leftDockPanel ?? dockGroups.activeLeft} onActivate={(panel) => selectDockPanel('left', panel)} onDropPanel={moveDockPanel} onHidePanel={hideDockPanel} onAddPanel={addDockPanel} />
                <div className="dock-panel-content">{leftDockPanel ? renderDockPanel(leftDockPanel) : <div className="dock-empty">拖入面板，或用 + 添加</div>}</div>
              </div>
              <div className="workspace-side-splitter" hidden={!panelVisibility.left}><PaneSplitter orientation="vertical" value={globalLayout.leftWidth} minimum={160} maximum={420} label="调整左侧目录栏宽度" onChange={(value) => setGlobalLayout('leftWidth', value)} /></div>
              <div className="workspace-page-stack">
              <div className="workspace-source-page" inert={Boolean(viewerPhoto)} aria-hidden={viewerPhoto ? true : undefined} style={viewerPhoto ? { visibility: 'hidden' } : undefined}>
              <div className="workspace-tab-page">{renderWorkspaceNode(workspaceLayout)}</div>
              </div>
              {viewerPhoto && <InlinePhotoViewer workspace={workspaceProps} photo={viewerPhoto} items={viewerPhotos} totalCount={viewerPaging.current?.totalCount ?? viewerSourcePhotos.current.length} onPhotoChange={(photo) => {
                const windowIndex = viewerPhotos.findIndex((item) => item.id === photo.id);
                if (windowIndex >= 0 && (windowIndex < VIEWER_WINDOW_MARGIN || windowIndex >= viewerPhotos.length - VIEWER_WINDOW_MARGIN)) {
                  const position = viewerWindowOffset.current + windowIndex;
                  if (viewerWindowStart(position, viewerSourcePhotos.current.length) !== viewerWindowOffset.current) showViewerWindow(viewerSourcePhotos.current, position);
                }
                setViewerPhoto(viewerMetadataPatches.current.get(photo.id) ?? photo);
                setViewerResultId(undefined);
                const sourceIndex = viewerSourcePhotos.current.findIndex((item) => item.id === photo.id);
                if (viewerPaging.current?.before && sourceIndex < VIEWER_WINDOW_MARGIN) void fetchViewerEdge('before');
                if (viewerPaging.current?.after && sourceIndex >= viewerSourcePhotos.current.length - VIEWER_WINDOW_MARGIN) void fetchViewerEdge('after');
              }} onClose={closeViewer} resultId={viewerResultId} options={viewerOptions} onSelectResult={selectViewerResult} onRemoveResult={removeViewerResult} onDisplayedFileChange={setViewerDisplayedFile} />}
              {quickSession && quickPhoto && <QuickPhotoViewer key={quickSession.selectedId} session={quickSession} photo={quickPhoto} onPhotoChange={setQuickPhoto} onOpenDevelop={openDevelopDock} onOpenDevelopPresets={openDevelopPresets} selection={quickSelection} setSelection={setQuickSelection} developView={developViewFor(quickPhoto)} onClose={() => { quickSessionRef.current = null; setQuickSession(null); setQuickPhoto(null); }} />}
              {viewerPreloading && <div className="viewer-preload-indicator" role="status"><LoaderCircle size={14} className="loading-spinner" />正在准备预览</div>}
              </div>
              <div className="workspace-side-splitter" hidden={!panelVisibility.right}><PaneSplitter orientation="vertical" value={globalLayout.rightWidth} minimum={240} maximum={520} label="调整右侧 AI 面板宽度" invert onChange={(value) => setGlobalLayout('rightWidth', value)} /></div>
              <div hidden={!panelVisibility.right} className="workspace-side-panel dock-panel-shell">
                <DockTabs side="right" panels={dockGroups.right} active={rightDockPanel ?? dockGroups.activeRight} onActivate={(panel) => selectDockPanel('right', panel)} onDropPanel={moveDockPanel} onHidePanel={hideDockPanel} onAddPanel={addDockPanel} />
                <div className="dock-panel-content">{rightDockPanel ? renderDockPanel(rightDockPanel) : <div className="dock-empty">拖入面板，或用 + 添加</div>}</div>
              </div>
              {navigationNotice && <div className="operation-toast global-navigation-notice" role="status">{navigationNotice}<button type="button" aria-label="关闭提示" onClick={() => setNavigationNotice('')}><X size={13} /></button></div>}
            </div>}
      <TaskBar panelVisibility={panelVisibility} onTogglePanel={(side) => { panelsBeforeHide.current = null; setPanelVisibility((current) => ({ ...current, [side]: !current[side] })); }} suspended={Boolean(viewerPhoto || quickPhoto)} open={taskDrawerOpen} onToggle={() => setTaskDrawerOpen((value) => !value)} onOpenTaskCenter={() => { setTaskDrawerOpen(false); openWorkspaceTab('tasks'); }} onOpenViewer={(assetId, assetIds, options) => void openViewer(assetId, assetIds, options)} tasks={isDemo ? null : globalTasks} counts={globalTaskCounts} photos={availablePhotos} />
    </div>
  );
}
