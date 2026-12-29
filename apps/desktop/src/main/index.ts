import { readFilmVideo } from './auto-film-media';
import { videoHighlightEditSchema } from '@photoallisai/contracts';
import { AutoFilms } from './auto-films';
import { ExternalFilms } from './external-films';
import { VideoProjects, videoProjectId } from './video-projects';
import { autoFilmInputSchema, mediaTypeForFormat, saveVideoProjectSchema, videoProjectTimelineSchema } from '@photoallisai/contracts';
import { preparePhotoDevelopBackground, registerPhotoDevelop } from './photo-develop';
import { CatalogImportLocks } from './catalog-import-locks';
import { measureCatalogSync } from './catalog-sync-measurement';
import { addPerformanceSample, recentPerformance, recordPerformanceElapsed } from './performance-samples';
import { createHash, randomUUID } from 'node:crypto';
import type { EventEmitter } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { appendFileSync, constants as fsConstants, createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { copyFile, mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { CatalogImportWorkerMessage } from './catalog-import-worker';
import type { CatalogImportProgress } from '@photoallisai/contracts';
import { imageSizeFromFile } from 'image-size/fromFile';
import { z } from 'zod';

import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, protocol, safeStorage, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import {
  appInfoSchema,
  backgroundFileTaskSchema,
  createAgentSessionSchema,
  agentSessionIdSchema,
  agentSendSchema,
  agentControlSchema,
  appSettingsSchema,
  fileWorkflowConfigSchema,
  previewFileWorkflowInputSchema,
  diagnosticSnapshotSchema,
  cacheActivitySchema,
  diagnosticExportResultSchema,
  databaseBackupResultSchema,
  libraryBackupResultSchema,
  libraryBackupVerificationResultSchema,
  libraryRestoreResultSchema,
  catalogAssetRemovalInputSchema,
  catalogAssetRemovalReportSchema,
  catalogSnapshotSchema,
  catalogAlbumSchema,
  catalogSmartCollectionSchema,
  saveSmartCollectionInputSchema,
  deleteCatalogTagInputSchema,
  copyCatalogAssetsInputSchema,
  copyDisplayedFilesInputSchema,
  copyCatalogAssetsReportSchema,
  catalogCompanionPreviewInputSchema,
  catalogCompanionPreviewSchema,
  catalogFolderSyncReportSchema,
  enqueueTaskInputSchema,
  taskBatchInputSchema,
  exportGenerationResultsInputSchema,
  exportTaskPayloadSchema,
  generationResultIdInputSchema,
  saveExportPresetInputSchema,
  exportPresetSchema,
  imageCacheStatsSchema,
  pruneImageCacheInputSchema,
  editAnalysisTextInputSchema,
  listAnalysisInputSchema,
  listCatalogAssetsInputSchema,
  listTaskPageInputSchema,
  listGenerationResultsInputSchema,
  listGenerationResultsPageInputSchema,
  moveQueuedTaskInputSchema,
  updateGenerationResultReviewInputSchema,
  moveCatalogAssetsInputSchema,
  moveCatalogAssetsReportSchema,
  moveCatalogFolderInputSchema,
  moveCatalogFolderResultSchema,
  renameCatalogAssetInputSchema,
  renameCatalogAssetsInputSchema,
  renameCatalogAssetsReportSchema,
  renameCatalogAssetReportSchema,
  relinkCatalogFolderResultSchema,
  renameCatalogFolderInputSchema,
  createCatalogFolderInputSchema,
  renameCatalogFolderResultSchema,
  resizeQueuedGenerationBatchInputSchema,
  retryFailedGenerationTasksInputSchema,
  updateQueuedGenerationTaskInputSchema,
  updateQueuedGenerationTasksInputSchema,
  savePromptTemplateInputSchema,
  saveProviderProfileInputSchema,
  taskIdSchema,
  deleteTasksInputSchema,
  clearTaskHistoryInputSchema,
  taskBatchActionInputSchema,
  updateCatalogMetadataInputSchema,
  syncCatalogXmpInputSchema,
  syncCatalogXmpReportSchema,
  refreshCatalogCacheInputSchema,
  lightroomImportOptionsSchema,
  updateCatalogTagsInputSchema,
  socialLinkAssetIdsSchema,
  updateSocialLinkInputSchema,
  unregisterCatalogFolderInputSchema,
  unregisterCatalogFolderReportSchema,
  undoFileOperationInputSchema,
  undoFileOperationReportSchema,
  saveCatalogAlbumInputSchema,
  updateCatalogAlbumAssetsInputSchema,
  workspaceSessionSchema,
  videoEditInputSchema,
  videoEditRestoreInputSchema,
  temporaryMediaPageInputSchema,
  menuStateSchema
} from '@photoallisai/contracts';
import { fileDetailsPageInputSchema, fileDetailsPageSchema, fileDetailsSchema, quickViewSessionSchema } from '@photoallisai/contracts';
import type { AppSettings, GenerationResult, MenuCommand, MenuState, QuickViewSession } from '@photoallisai/contracts';

import { CatalogService } from './catalog-service';
import { exportVideoEdit, restoreVideoBackup } from './video-edit-service';
import { videoFilmAvailable, videoFilmLut } from './video-film';
import { LightroomImportService } from './lightroom-import-service';
import { isDirectPreviewImage, ImageFileService } from './image-file-service';
import { TemporaryMediaIndex } from './temporary-media-index';
import { identifyMediaFormat, isSupportedBrowseMedia } from './media-format-registry';
import { CatalogWatcher } from './catalog-watcher';
import { XmpMetadataService } from './xmp-metadata-service';
import { AnalysisService } from './analysis-service';
import { ImageCacheService, type ImageVariant } from './image-cache-service';
import { GenerationService } from './generation-service';
import { countGenerationFamilies, refreshGenerationFamilyCounts } from './generation-family-counts';
import { ExportService } from './export-service';
import { ExportPresetService } from './export-preset-service';
import { FileOperationService } from './file-operation-service';
import { readFilesFromClipboard, writeFilesToClipboard } from './file-clipboard';
import { ProviderService } from './provider-service';
import { replaceRegularFileSafely } from './safe-file-write';
import { TaskService } from './task-service';
import { AgentRuntime } from './agent-runtime';
import { AgentStore } from './agent-store';
import { ProviderAgentModel } from './agent-model';
import { planTextShots, TemplateCompilationQueue } from './template-rule-compiler';
import { AgentVision } from './agent-vision';
import { LocalImageAnalysis } from './local-image-analysis';
import { CatalogGroupingService } from './catalog-grouping-service';
import { catalogGroupingModeSchema } from '@photoallisai/contracts';
import { createAgentTools } from './agent-tools';
import { createAgentAppTools } from './agent-app-tools';
import { createAgentProgramTools } from './agent-program-tools';
import { AgentMcpServer } from './agent-mcp';
import { galleryInspectionScript } from './gallery-inspection';
import { TaskRunner } from './task-runner';
import { AgentProcessor } from './agent-processor';
import { toRendererTask } from './task-sanitizer';
import { TemplateService } from './template-service';
import { WorkspaceService } from './workspace-service';
import { AppSettingsService } from './app-settings-service';
import { FileWorkflowService } from './file-workflow-service';
import { DatabaseBackupService } from './database-backup-service';
import { LibraryBackupService } from './library-backup-service';
import { DatabaseMigrationService } from './database-migration-service';
import { LibraryRestoreService } from './library-restore-service';
import { LibraryIntegrityService } from './library-integrity-service';
import { BackgroundFileTasks } from './background-file-tasks';
import { classifyAutomaticBackupFailure, classifyAutomaticBackupResult, type AutomaticBackupStatus } from './automatic-backup-status';
import { settleBeforeShutdown } from './shutdown-coordinator';
import { createStartupFailureDialog, writeStartupFailureLog } from './startup-failure';
import { getWindowChromeOptions } from './window-chrome';
import { ignoreClosedStdioPipe } from './stdio-pipe';

ignoreClosedStdioPipe(process.stdout);
ignoreClosedStdioPipe(process.stderr);

const APP_ORIGIN = 'app://photoallisai';
const APPLICATION_SCHEMA_VERSION = 4;
const backgroundFileTasks = new BackgroundFileTasks();
const watcherTaskIds = new Map<string, string>();
let lastUserActivityAt = Date.now();
let lastWatchedCatalogChangeAt = 0;
let watchedDimensionIndexTimer: ReturnType<typeof setTimeout> | undefined;
let watchedNavigationTimer: ReturnType<typeof setTimeout> | undefined;
const watchedCatalogQuietMs = 2_500;
const maintenanceIdle = () => Date.now() - lastUserActivityAt >= 30_000;
let catalogImportLockNotification: ReturnType<typeof setTimeout> | undefined;
const catalogImportLocks = new CatalogImportLocks(() => {
  if (catalogImportLockNotification) return;
  catalogImportLockNotification = setTimeout(() => {
    catalogImportLockNotification = undefined;
    if (shuttingDown) return;
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.import-lock.changed.v1');
  }, 40);
});
const catalogAssetPaths = (ids: readonly string[]) => ids.flatMap((id) => {
  const asset = catalog.resolveAssetFile(id);
  return asset ? [asset.path] : [];
});
const catalogFolderPaths = (ids: readonly string[]) => ids.flatMap((id) => {
  const folder = catalog.resolveFolderLocation(id);
  return folder ? [folder.path] : [];
});
async function withCatalogEdit<T>(paths: string[], execute: () => Promise<T>): Promise<T> {
  const release = catalogImportLocks.beginEdit(paths);
  try { return await execute(); } finally { release(); }
}
let catalog: CatalogService;
let catalogImportWorker: Worker | null = null;
let catalogGrouping: CatalogGroupingService;
let localImages: LocalImageAnalysis;
let mergeRawPairsSetting = true;
let fileWorkflows: FileWorkflowService;
let catalogWatcher: CatalogWatcher;
let folderVerificationTimer: ReturnType<typeof setInterval> | undefined;
let xmpMetadata: XmpMetadataService;
let imageCache: ImageCacheService;
let imageFiles: ImageFileService;
let photoDevelopMedia: ReturnType<typeof registerPhotoDevelop> | undefined;
let temporaryMediaIndex: TemporaryMediaIndex;
let pendingOpenPaths: string[] = [];
let pendingOpenSession: QuickViewSession | null = null;
let openingImages = Promise.resolve();
let providers: ProviderService;
let tasks: TaskService;
let templates: TemplateService;
let templateCompilation: TemplateCompilationQueue;
let analysis: AnalysisService;
let generation: GenerationService;
let exportService: ExportService;
let exportPresets: ExportPresetService;
let fileOperations: FileOperationService;
let taskRunner: TaskRunner;
let agentRuntime: AgentRuntime;
let videoProjects: VideoProjects;
let autoFilms: AutoFilms;
let externalFilms: ExternalFilms;
let agentMcp: AgentMcpServer;
let workspace: WorkspaceService;
let appSettings: AppSettingsService;
let databaseBackup: DatabaseBackupService;
let libraryBackup: LibraryBackupService;
let libraryRestore: LibraryRestoreService;
let libraryIntegrity: LibraryIntegrityService;
let contentHashTimer: NodeJS.Timeout | undefined;
let contentHashPass: Promise<void> | undefined;
let contentHashPassRunning = false;
let contentHashTaskId: string | null = null;
let contentHashProcessed = 0;
let shuttingDown = false;
let shutdownStarted = false;
let shutdownFinished = false;
const videoExportWindows = new Set<number>();
let videoExportCloseNoticeOpen = false;

function showVideoExportCloseNotice(movingProjects = false): void {
  if (videoExportCloseNoticeOpen) return;
  videoExportCloseNoticeOpen = true;
  void dialog.showMessageBox({
    type: 'info', title: movingProjects ? '正在迁移视频工程' : '正在导出视频',
    message: movingProjects ? '请等工程迁移完成后再关闭。' : '请等视频导出完成后再关闭。',
    detail: movingProjects ? '迁移完成后可以关闭窗口或退出应用。' : '正在写入视频。导出完成或失败后，可以正常关闭窗口或退出应用。',
    buttons: [movingProjects ? '继续迁移' : '继续导出'], noLink: true,
  }).catch((error) => console.error('[video export] close notice failed', error)).finally(() => { videoExportCloseNoticeOpen = false; });
}
let mainWindow: BrowserWindow | null = null;
let startupReady = false;
let menuState: MenuState = {
  activeTab: 'library', hasSelection: false, selectionCount: 0,
  hasVisionProvider: false, hasGenerationProvider: false, taskCount: 0, hasRunningTask: false
};
let appLocale: AppSettings['locale'] = 'zh-CN';
const menuText = {
  'zh-CN': { file: '文件', edit: '编辑', library: '图库', photo: '照片', ai: 'AI', view: '查看', window: '窗口', help: '帮助', workflow: 'AI 工作流', openLibrary: '打开图库', addFolder: '添加关联文件夹…', closeWorkspace: '关闭当前工作区', refresh: '刷新图库', tasks: '打开任务中心', selectAll: '全选', clear: '取消全选', openViewer: '打开看图', fit: '适合窗口', zoom: '100% 查看', toggle: '原图 / 生成图切换', analyze: '分析选中照片', generate: '生成修图结果', templates: '提示词模板', settings: '设置', shortcuts: '快捷键', idle: '任务队列空闲', running: '任务队列正在运行', quit: '退出' },
  'en-US': { file: 'File', edit: 'Edit', library: 'Library', photo: 'Photo', ai: 'AI', view: 'View', window: 'Window', help: 'Help', workflow: 'AI Workflow', openLibrary: 'Open Library', addFolder: 'Add Linked Folder…', closeWorkspace: 'Close Workspace', refresh: 'Refresh Library', tasks: 'Open Task Center', selectAll: 'Select All', clear: 'Clear Selection', openViewer: 'Open Viewer', fit: 'Fit Image', zoom: 'View at 100%', toggle: 'Toggle Original / Generated', analyze: 'Analyze Selected Photos', generate: 'Generate Edited Results', templates: 'Prompt Templates', settings: 'Settings', shortcuts: 'Shortcuts', idle: 'Task queue idle', running: 'Task queue running', quit: 'Quit' }
} as const;
let startupRecovery = {
  trashPurges: { total: 0, recovered: 0, conflicts: 0, failed: 0 },
  fileOperations: { total: 0, resolved: 0, failed: 0 },
  generationWrites: { total: 0, recovered: 0, failed: 0 },
  automaticBackup: { status: 'pending' as AutomaticBackupStatus }
};

function sendMenuCommand(command: MenuCommand): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('menu.command.v1', command);
}

function validateImageId(id: unknown): string {
  if (typeof id !== 'string' || !/^[0-9a-f-]{20,40}$/iu.test(id)) throw new Error('INVALID_ASSET_ID');
  return id;
}

function reportOpenFailure(error: unknown): void {
  dialog.showErrorBox('无法打开文件', error instanceof Error ? error.message : String(error));
}

async function openImagePaths(paths: string[], notify = true): Promise<QuickViewSession> {
  const earlyProgress: QuickViewSession[] = [];
  const openState: { sessionId: string | undefined } = { sessionId: undefined };
  const operation = openingImages.then(() => imageFiles.open(paths, (progress) => {
    const update = temporaryMediaIndex ? { ...progress, items: [], indexed: true, totalCount: imageFiles.pageTemporary(progress.sessionId!, 0, 1).totalCount } : progress;
    if (!openState.sessionId) { earlyProgress.push(update); return; }
    const pending = pendingOpenSession;
    if (notify && pending && pending.sessionId === progress.sessionId) {
      // The pending session belongs to the main process until the renderer takes it.
      // Appending a batch in place avoids copying and validating the entire directory
      // once per progress event (quadratic work for large directories).
      if (!pending.indexed) pending.items.push(...progress.items);
      pending.complete = progress.complete;
      pending.totalCount = update.totalCount;
      if (progress.complete && !pending.indexed) pending.items.sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true }));
      return;
    }
    mainWindow?.webContents.send('image.open.progress.v1', quickViewSessionSchema.parse(update));
  }));
  openingImages = operation.then(() => undefined, () => undefined);
  let session = quickViewSessionSchema.parse(await operation);
  openState.sessionId = session.sessionId;
  for (const progress of earlyProgress) {
    if (progress.sessionId !== session.sessionId) continue;
    if (!session.indexed) session.items.push(...progress.items);
    session.complete = progress.complete;
    if (session.indexed) session.totalCount = imageFiles.pageTemporary(session.sessionId!, 0, 1).totalCount;
  }
  if (session.complete && !session.indexed) session = { ...session, items: session.items.sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true })) };
  if (session.indexed) session = { ...session, items: session.items.filter((item) => item.id === session.selectedId), totalCount: imageFiles.pageTemporary(session.sessionId!, 0, 1).totalCount };
  if (notify) {
    pendingOpenSession = session;
    showMainWindow();
    mainWindow?.webContents.send('image.opened.v1', session);
  }
  return session;
}

async function openImageDialog(notify = true): Promise<QuickViewSession | null> {
  const selection = await dialog.showOpenDialog({
    title: appLocale === 'en-US' ? 'Open Files' : '打开文件', properties: ['openFile', 'multiSelections']
  });
  return selection.canceled ? null : openImagePaths(selection.filePaths, notify);
}

function commandItem(label: string, command: MenuCommand, options: Partial<MenuItemConstructorOptions> = {}): MenuItemConstructorOptions {
  return { label, click: () => sendMenuCommand(command), ...options };
}

function buildApplicationMenu(): void {
  const text = menuText[appLocale];
  const hasPhotos = menuState.hasSelection;
  const onLibrary = menuState.activeTab === 'library' || menuState.activeTab === 'viewer';
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    {
      label: text.file, submenu: [
        { label: appLocale === 'en-US' ? 'Open Files…' : '打开文件…', accelerator: 'CmdOrCtrl+O', click: () => { void openImageDialog().catch(reportOpenFailure); } },
        commandItem(text.openLibrary, 'open-library', { accelerator: 'CmdOrCtrl+Shift+L' }),
        commandItem(text.addFolder, 'import-folders', { accelerator: 'CmdOrCtrl+Shift+O' }),
        commandItem(text.closeWorkspace, 'close-workspace', { enabled: menuState.activeTab !== 'library', accelerator: 'CmdOrCtrl+W' }),
        { type: 'separator' },
        { role: 'quit', label: process.platform === 'darwin' ? `${text.quit} PhotoAllIsAI` : text.quit }
      ]
    },
    {
      label: text.edit, submenu: [
        commandItem(text.selectAll, 'select-all', { accelerator: 'CmdOrCtrl+A' }),
        commandItem(text.clear, 'clear-selection', { enabled: hasPhotos, accelerator: 'CmdOrCtrl+Shift+A' }),
        { type: 'separator' },
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: appLocale === 'en-US' ? 'Cut' : '剪切' },
        { role: 'copy', label: appLocale === 'en-US' ? 'Copy' : '复制' },
        { role: 'paste', label: appLocale === 'en-US' ? 'Paste' : '粘贴' }
      ]
    },
    {
      label: text.library, submenu: [
        commandItem(text.refresh, 'refresh-catalog', { enabled: onLibrary, accelerator: 'CmdOrCtrl+R' }),
        commandItem(text.tasks, 'open-task-center', { accelerator: 'CmdOrCtrl+J' }),
        { type: 'separator' },
        { label: '当前排序和筛选由图库工具栏控制', enabled: false }
      ]
    },
    {
      label: text.photo, submenu: [
        commandItem(text.openViewer, 'open-viewer', { enabled: hasPhotos, accelerator: 'CmdOrCtrl+Enter' }),
        commandItem(text.fit, 'fit-image', { enabled: menuState.activeTab === 'viewer' && hasPhotos }),
        commandItem(text.zoom, 'zoom-100', { enabled: menuState.activeTab === 'viewer' && hasPhotos }),
        commandItem(text.toggle, 'toggle-original', { enabled: menuState.activeTab === 'viewer' && hasPhotos })
      ]
    },
    {
      label: text.ai, submenu: [
        commandItem(text.workflow, 'open-workflow'),
        commandItem(text.analyze, 'analyze-selection', { enabled: hasPhotos && menuState.hasVisionProvider }),
        commandItem(text.generate, 'generate-selection', { enabled: hasPhotos && menuState.hasGenerationProvider }),
        { type: 'separator' },
        commandItem(text.tasks, 'open-task-center'),
        commandItem(text.templates, 'open-prompt-templates')
      ]
    },
    {
      label: text.view, submenu: [
        commandItem(text.library, 'open-library', { type: 'normal' }),
        commandItem(text.openViewer, 'open-viewer', { enabled: menuState.hasSelection }),
        commandItem(text.workflow, 'open-workflow'),
        commandItem(text.templates, 'open-templates'),
        commandItem(`${text.tasks}${menuState.taskCount > 0 ? ` · ${menuState.taskCount}` : ''}`, 'open-tasks'),
        commandItem(text.settings, 'open-settings'),
        { type: 'separator' },
        { label: menuState.hasRunningTask ? text.running : text.idle, enabled: false }
      ]
    },
    {
      label: text.window, submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        ...(process.platform === 'darwin' ? [{ role: 'front' as const, label: '置于最前' }] : [])
      ]
    },
    {
      label: text.help, submenu: [
        commandItem(text.shortcuts, 'show-shortcuts'),
        { role: 'about', label: '关于 PhotoAllIsAI' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createDiagnosticSnapshot() {
  const [profiles, cacheStats, raw, integrity] = await Promise.all([providers.list(), imageCache.getStats(), imageCache.getDecoderCapabilities(), libraryIntegrity.scan()]);
  const taskCounts = tasks.getStatusCounts();
  return diagnosticSnapshotSchema.parse({
    appVersion: app.getVersion(),
    platform: process.platform,
    catalog: catalog.getStats(),
    catalogWatcher: catalogWatcher.getStats(),
    providers: { total: profiles.length, enabled: profiles.filter((profile) => profile.enabled).length },
    backgroundFiles: { running: backgroundFileTasks.list().filter((task) => task.status === 'running').length },
    tasks: taskCounts,
    cache: { ...cacheStats, performance: imageCache.getPerformanceStats(), raw },
    startupRecovery,
    recentPerformance: recentPerformance(),
    integrity
  });
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'photoasset',
    privileges: { standard: true, secure: true, supportFetchAPI: true }
  },
  {
    scheme: 'photoresult',
    privileges: { standard: true, secure: true, supportFetchAPI: true }
  },
  {
    scheme: 'photovideo',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true }
  }
]);

async function relocatePortableAfterFileOperation(
  assetId: string,
  previous: { path: string; fileName: string } | null
): Promise<void> {
  if (!previous) return;
  const next = catalog.resolveAssetFile(assetId);
  if (!next) return;
  await generation.relocatePortableResults(assetId, previous.path, next.path, previous.fileName, next.fileName);
}

let exifIndexRunning = false;
let dimensionIndexPriorityFolderId: string | null = null;
let dimensionIndexSelectionRevision = 0;
let dimensionIndexSelectedFolderId: string | null = null;
let dimensionIndexHasFolderSelection = false;
let dimensionIndexPaused = false;
let dimensionIndexContinueGlobal = false;
let dimensionIndexTaskId: string | null = null;
let dimensionIndexProcessed = 0;
let dimensionIndexResumeWaiter: (() => void) | null = null;
let dimensionIndexForegroundRemaining = 0;
let lastDimensionIndexStartAt = 0;
let lastDimensionIndexForegroundAt = 0;
let dimensionIndexScheduleTimer: ReturnType<typeof setTimeout> | null = null;
function queueCatalogDimensionIndex(priorityFolderId?: string | null, foreground = false): void {
  if (dimensionIndexScheduleTimer) clearTimeout(dimensionIndexScheduleTimer);
  dimensionIndexScheduleTimer = setTimeout(() => {
    dimensionIndexScheduleTimer = null;
    if (!shuttingDown) scheduleCatalogDimensionIndex(priorityFolderId, foreground);
  }, 500);
}
function scheduleCatalogDimensionIndex(priorityFolderId?: string | null, foreground = false, refreshPriority = false): void {
  if (priorityFolderId) {
    if (dimensionIndexSelectedFolderId !== priorityFolderId || !dimensionIndexHasFolderSelection || refreshPriority) dimensionIndexSelectionRevision += 1;
    dimensionIndexPriorityFolderId = priorityFolderId;
    dimensionIndexSelectedFolderId = priorityFolderId;
    dimensionIndexHasFolderSelection = true;
  } else if (foreground) {
    const returningFromFolder = dimensionIndexHasFolderSelection;
    if (returningFromFolder || dimensionIndexPriorityFolderId !== null) dimensionIndexSelectionRevision += 1;
    dimensionIndexPriorityFolderId = null;
    dimensionIndexSelectedFolderId = null;
    dimensionIndexHasFolderSelection = false;
    if (returningFromFolder) dimensionIndexForegroundRemaining = Math.max(dimensionIndexForegroundRemaining, 128);
  }
  if (foreground && Date.now() - lastDimensionIndexForegroundAt >= 30_000) {
    dimensionIndexForegroundRemaining = Math.max(dimensionIndexForegroundRemaining, 128);
    lastDimensionIndexForegroundAt = Date.now();
  }
  if (exifIndexRunning || shuttingDown || dimensionIndexPaused || catalogImportWorker) return;
  const now = Date.now();
  if (!priorityFolderId && !foreground && dimensionIndexForegroundRemaining === 0 && now - lastDimensionIndexStartAt < 15_000) return;
  exifIndexRunning = true;
  lastDimensionIndexStartAt = now;
  const initialSelectionRevision = dimensionIndexSelectionRevision;
  setImmediate(() => {
    void (async () => {
      let changesSinceCatalogEvent = 0;
      let lastCatalogEventAt = Date.now();
      let globalAfterId = '';
      let foregroundAfterId = '';
      let priorityAfterId = '';
      let pendingIds: string[] = [];
      let priorityFolderId = dimensionIndexPriorityFolderId;
      let selectionRevision = dimensionIndexSelectionRevision;
      let suspendAfterFolder = false;
      try {
        const initialRemaining = await catalog.countUnindexedDimensionsInBackground(priorityFolderId);
        if (shuttingDown || dimensionIndexPaused) return;
        if (initialSelectionRevision !== dimensionIndexSelectionRevision) {
          // A different selected folder needs its own total and work queue.
          if (!dimensionIndexPriorityFolderId) queueCatalogDimensionIndex(null, true);
          return;
        }
        if (initialRemaining === 0) {
          dimensionIndexPriorityFolderId = null;
          if (!priorityFolderId) {
            if (dimensionIndexTaskId) backgroundFileTasks.finish(dimensionIndexTaskId);
            dimensionIndexTaskId = null;
            dimensionIndexProcessed = 0;
          }
          return;
        }
        dimensionIndexTaskId ??= backgroundFileTasks.start('图片尺寸索引', initialRemaining);
        const taskId = dimensionIndexTaskId;
        backgroundFileTasks.resume(taskId);
        for (;;) {
          if (shuttingDown) break;
          if (dimensionIndexPaused) {
            backgroundFileTasks.pause(taskId);
            await new Promise<void>((resolve) => {
              dimensionIndexResumeWaiter = resolve;
              if (!dimensionIndexPaused || shuttingDown) {
                dimensionIndexResumeWaiter = null;
                resolve();
              }
            });
            dimensionIndexResumeWaiter = null;
            if (shuttingDown) break;
            backgroundFileTasks.resume(taskId);
          }
          if (selectionRevision !== dimensionIndexSelectionRevision) {
            selectionRevision = dimensionIndexSelectionRevision;
            priorityFolderId = dimensionIndexPriorityFolderId;
            priorityAfterId = '';
            pendingIds = [];
          }
          const folderId = priorityFolderId ?? (dimensionIndexContinueGlobal ? null : dimensionIndexSelectedFolderId);
          if (catalogImportWorker || Date.now() - lastWatchedCatalogChangeAt < watchedCatalogQuietMs
            || imageCache.getActivityStats().thumbnailPending > 0 || !folderId && dimensionIndexForegroundRemaining === 0 && !maintenanceIdle()) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            continue;
          }
          const foregroundBatch = !folderId && dimensionIndexForegroundRemaining > 0;
          if (!pendingIds.length) pendingIds = folderId
            ? catalog.listDimensionIndexCandidates(16, folderId, priorityAfterId)
            : foregroundBatch
              ? catalog.listDimensionIndexCandidates(Math.min(16, dimensionIndexForegroundRemaining), null, foregroundAfterId, true)
              : catalog.listDimensionIndexCandidates(16, null, globalAfterId);
          if (!pendingIds.length && folderId) {
            if (dimensionIndexPriorityFolderId === folderId) dimensionIndexPriorityFolderId = null;
            if (dimensionIndexHasFolderSelection && dimensionIndexSelectedFolderId === folderId && !dimensionIndexContinueGlobal) {
              suspendAfterFolder = true;
              break;
            }
            priorityFolderId = null;
            priorityAfterId = '';
            continue;
          }
          if (!pendingIds.length) break;
          const assetId = pendingIds.shift()!;
          if (folderId) priorityAfterId = assetId;
          else if (foregroundBatch) foregroundAfterId = assetId;
          else globalAfterId = assetId;
          if (foregroundBatch) dimensionIndexForegroundRemaining = Math.max(0, dimensionIndexForegroundRemaining - 1);
          try {
            const details = await imageFiles.details(assetId);
            catalog.saveExifDetails(assetId, details);
          } catch { /* Keep unindexable assets out of the gallery and continue the queue. */ }
          dimensionIndexProcessed += 1;
          changesSinceCatalogEvent += 1;
          backgroundFileTasks.update(taskId, dimensionIndexProcessed, Math.max(initialRemaining, dimensionIndexProcessed));
          if (changesSinceCatalogEvent >= 128 || Date.now() - lastCatalogEventAt >= 2_000) {
            changesSinceCatalogEvent = 0;
            lastCatalogEventAt = Date.now();
            for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1', []);
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        if (dimensionIndexProcessed > 0) for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1');
        if (suspendAfterFolder) {
          if (dimensionIndexProcessed === 0) backgroundFileTasks.discard(taskId);
          else {
            backgroundFileTasks.update(taskId, dimensionIndexProcessed, dimensionIndexProcessed);
            backgroundFileTasks.finish(taskId);
          }
          dimensionIndexTaskId = null;
          dimensionIndexProcessed = 0;
          dimensionIndexContinueGlobal = false;
        } else if (dimensionIndexPaused || shuttingDown) backgroundFileTasks.pause(taskId);
        else {
          backgroundFileTasks.finish(taskId);
          dimensionIndexTaskId = null;
          dimensionIndexProcessed = 0;
          dimensionIndexContinueGlobal = false;
        }
      } catch (error) {
        if (dimensionIndexTaskId) backgroundFileTasks.finish(dimensionIndexTaskId, error);
        if (selectionRevision === dimensionIndexSelectionRevision) dimensionIndexPriorityFolderId = null;
        dimensionIndexTaskId = null;
      }
      finally {
        exifIndexRunning = false;
        if (!shuttingDown && !dimensionIndexPaused && dimensionIndexPriorityFolderId) scheduleCatalogDimensionIndex(dimensionIndexPriorityFolderId);
      }
    })();
  });
}
function setCatalogDimensionIndexPaused(paused: boolean): void {
  dimensionIndexPaused = paused;
  if (!paused) dimensionIndexContinueGlobal = true;
  if (dimensionIndexTaskId) {
    if (paused) backgroundFileTasks.pause(dimensionIndexTaskId);
    else backgroundFileTasks.resume(dimensionIndexTaskId);
  }
  if (!paused) {
    lastDimensionIndexStartAt = 0;
    dimensionIndexResumeWaiter?.();
    dimensionIndexResumeWaiter = null;
    if (!exifIndexRunning) scheduleCatalogDimensionIndex(dimensionIndexPriorityFolderId, !dimensionIndexPriorityFolderId);
  }
}
function scheduleSmartCollectionExifIndex(): void {
  if (catalog.hasExifSmartCollections()) scheduleCatalogDimensionIndex();
}

function publishExternalFolderRelocations(): void {
  const relocations = catalog.takeExternalFolderRelocations();
  if (!relocations.length) return;
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.folders.relocated.v1', relocations);
}

function registerIpc(databasePath: string): void {
  photoDevelopMedia = registerPhotoDevelop(catalog, imageFiles, async ({ assetId, providerProfileId, prompt, snapshot }) => {
    if (catalogImportLocks.active) catalogImportLocks.assertEditable(catalogAssetPaths([assetId, snapshot.sourceAssetId]));
    const provider = await providers.resolve(providerProfileId);
    if (provider.profile.purpose !== 'generation') throw new Error('请先配置图像生成模型。');
    const task = tasks.enqueue({
      kind: 'generation', assetId,
      payload: { batchId: randomUUID(), resultIndex: 1, providerProfileId, prompt, maskedDevelop: snapshot,
        storageMode: 'managed', templateId: null, templateVersion: null, disabledActionIds: [], userInstruction: prompt }
    });
    taskRunner.wake();
    return task.id;
  });
  ipcMain.handle('catalog.import-lock.status.v1', (_event, input: unknown) => {
    const ids = z.array(z.string().min(1)).max(10_000).parse(input);
    return catalogImportLocks.active && catalogImportLocks.blocks(catalogAssetPaths(ids));
  });
  const importExternalMedia = async (input: unknown, fromClipboard: boolean): Promise<number> => {
    if (!input || typeof input !== 'object') throw new Error('INVALID_MEDIA_IMPORT');
    const { paths, targetFolderId } = input as { paths?: unknown; targetFolderId?: unknown };
    if (targetFolderId !== null && targetFolderId !== undefined && (typeof targetFolderId !== 'string' || !/^[a-f0-9]{32}$/u.test(targetFolderId))) throw new Error('INVALID_FOLDER_ID');
    if (paths !== undefined && (!Array.isArray(paths) || paths.length > 1000 || !paths.every((item) => typeof item === 'string' && isAbsolute(item) && !item.includes('\0')))) throw new Error('INVALID_MEDIA_PATHS');
    const sourcePaths = fromClipboard ? readFilesFromClipboard() : paths as string[];
    const folder = targetFolderId ? catalog.resolveFolderLocation(targetFolderId) : null;
    if (targetFolderId && !folder) throw new Error('CATALOG_FOLDER_NOT_FOUND');
    const directory = folder?.path ?? join(app.getPath('userData'), 'Imported Media');
    await mkdir(directory, { recursive: true });
    const destination = await realpath(directory);
    const release = catalogImportLocks.beginScan([destination]);
    try {
      const copied: string[] = [];
      const nameFor = (name: string, index: number) => {
        const extension = extname(name);
        return index === 1 ? name : `${name.slice(0, -extension.length || undefined)} (${index})${extension}`;
      };
      for (const requestedPath of [...new Set(sourcePaths)]) {
        const source = await realpath(requestedPath).catch(() => null);
        if (!source || !isSupportedBrowseMedia(source) || !(await stat(source)).isFile()) continue;
        for (let index = 1; ; index += 1) {
          const target = join(destination, nameFor(basename(source), index));
          try {
            await copyFile(source, target, fsConstants.COPYFILE_EXCL);
            copied.push(target);
            break;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          }
        }
      }
      if (fromClipboard && sourcePaths.length === 0) {
        const image = clipboard.readImage();
        if (!image.isEmpty()) {
          const name = `Clipboard image ${new Date().toISOString().replace(/[:.]/gu, '-')}.png`;
          for (let index = 1; ; index += 1) {
            const target = join(destination, nameFor(name, index));
            try {
              await writeFile(target, image.toPNG(), { flag: 'wx' });
              copied.push(target);
              break;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
            }
          }
        }
      }
      if (copied.length === 0) return 0;
      if (!folder) await catalog.importFolders([destination]);
      else {
        const root = catalog.resolveFolderPath(folder.id)!;
        for (const filePath of copied) await catalog.synchronizeImportedFile(root, relative(root, filePath));
      }
      catalogWatcher.watchFolders(catalog.listFolderPaths());
      return copied.length;
    } finally { release(); }
  };
  ipcMain.handle('catalog.media.import.v1', (_event, input: unknown) => importExternalMedia(input, false));
  ipcMain.handle('catalog.media.paste.v1', (_event, input: unknown) => importExternalMedia(input, true));
  ipcMain.handle('image.details.v1', async (_event, id: unknown) => {
    const assetId = validateImageId(id);
    const details = fileDetailsSchema.parse(await imageFiles.details(assetId));
    catalog.saveExifDetails(assetId, details);
    return details;
  });
  ipcMain.handle('catalog.assets.video-duration.v1', async (_event, id: unknown) => {
    const assetId = validateImageId(id);
    const temporaryPath = imageFiles.resolveTemporary(assetId);
    if (!temporaryPath) return imageCache.getVideoDuration(assetId);
    const metadata = await stat(temporaryPath).catch(() => null);
    return metadata?.isFile()
      ? imageCache.getVideoDuration(assetId, { path: temporaryPath, sizeBytes: metadata.size, modifiedAt: metadata.mtimeMs })
      : null;
  });
  ipcMain.handle('image.details.page.v1', async (_event, rawIds: unknown) => {
    const ids = fileDetailsPageInputSchema.parse(rawIds);
    const cached = catalog.getCachedFileDetails(ids);
    const details: Record<string, Awaited<ReturnType<typeof imageFiles.details>> | null> = {};
    for (let offset = 0; offset < ids.length; offset += 24) {
      const entries = await Promise.all(ids.slice(offset, offset + 24).map(async (id) => {
        if (cached[id]) return [id, cached[id]] as const;
        return [id, await imageFiles.details(id).then((item) => { catalog.saveExifDetails(id, item); return item; }).catch(() => null)] as const;
      }));
      Object.assign(details, Object.fromEntries(entries));
    }
    return fileDetailsPageSchema.parse(details);
  });
  ipcMain.handle('image.open-external.v1', async (_event, id: unknown) => {
    const source = imageFiles.resolve(validateImageId(id));
    if (!source || !existsSync(source)) throw new Error('图片文件已移动或不可访问');
    const error = await shell.openPath(source);
    if (error) throw new Error(error);
  });
  ipcMain.handle('image.link-directory.v1', async (_event, id: unknown) => {
    const source = imageFiles.resolve(validateImageId(id));
    if (!source || !existsSync(source)) throw new Error('图片文件已移动或不可访问');
    const release = catalogImportLocks.beginScan([dirname(source)]);
    try { await catalog.importFolders([dirname(source)]); } finally { release(); }
    catalogWatcher.watchFolders(catalog.listFolderPaths());
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1');
  });
  ipcMain.handle('image.open.v1', async (_event, paths: unknown) => {
    if (paths === undefined) return openImageDialog(false);
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > 1000 || !paths.every((item) => typeof item === 'string' && isAbsolute(item) && !item.includes('\0'))) throw new Error('INVALID_IMAGE_PATHS');
    return openImagePaths(paths, false);
  });
  ipcMain.handle('image.pending.v1', () => { const session = pendingOpenSession; pendingOpenSession = null; return session; });
  ipcMain.handle('image.temporary.page.v1', (_event, input: unknown) => {
    const { sessionId, offset, limit, selectedId } = temporaryMediaPageInputSchema.parse(input);
    return imageFiles.pageTemporary(sessionId, offset, limit, selectedId);
  });
  ipcMain.handle('file-workflow.config.get.v1', () => fileWorkflows.get());
  ipcMain.handle('file-workflow.config.save.v1', async (_event, input: unknown) => {
    const saved = await fileWorkflows.save(fileWorkflowConfigSchema.parse(input));
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1');
    return saved;
  });
  ipcMain.handle('file-workflow.preview.v1', (_event, input: unknown) => {
    const parsed = previewFileWorkflowInputSchema.parse(input);
    return fileWorkflows.page({ folderId: parsed.folderId, albumId: parsed.albumId, limit: 100 }, parsed.config);
  });
  ipcMain.on('menu.state.update.v1', (_event, input: unknown) => {
    try {
      menuState = menuStateSchema.parse(input);
      buildApplicationMenu();
    } catch {
      // Menu state is advisory; an invalid update must not interrupt the renderer.
    }
  });
  ipcMain.handle('app.info.v1', () =>
    appInfoSchema.parse({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform
    })
  );
  ipcMain.handle('app.settings.get.v1', () => appSettings.get());
  ipcMain.handle('app.settings.save.v1', async (_event, input: unknown) => {
    const previous = await appSettings.get();
    const parsed = appSettingsSchema.parse({ ...previous, ...(input && typeof input === 'object' ? input : {}) });
    const saved = await appSettings.save(parsed);
    appLocale = saved.locale;
    mergeRawPairsSetting = saved.mergeRawPairs;
    buildApplicationMenu();
    if (saved.cacheMaxBytes !== previous.cacheMaxBytes) await imageCache.setMaxBytes(saved.cacheMaxBytes);
    if (saved.mergeRawPairs !== previous.mergeRawPairs) for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1');
    if (saved.developerMode !== previous.developerMode) {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send('app.developer-mode.changed.v1', saved.developerMode);
    }
    return saved;
  });
  ipcMain.handle('app.diagnostics.v1', createDiagnosticSnapshot);
  ipcMain.handle('app.integrity.scan.v1', () => libraryIntegrity.scan());
  ipcMain.handle('app.diagnostics.export.v1', async () => {
    const selection = await dialog.showSaveDialog({
      title: '导出脱敏诊断文件',
      buttonLabel: '保存诊断文件',
      defaultPath: join(app.getPath('documents'), `PhotoAllIsAI-diagnostics-${Date.now()}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (selection.canceled || !selection.filePath) {
      return diagnosticExportResultSchema.parse({ canceled: true, bytes: 0, sha256: null });
    }
    const content = Buffer.from(JSON.stringify({ generatedAt: new Date().toISOString(), snapshot: await createDiagnosticSnapshot() }, null, 2));
    await replaceRegularFileSafely(selection.filePath, content);
    return diagnosticExportResultSchema.parse({
      canceled: false,
      bytes: content.byteLength,
      sha256: createHash('sha256').update(content).digest('hex')
    });
  });
  ipcMain.handle('app.database.backup.v1', async () => {
    const selection = await dialog.showSaveDialog({
      title: '备份图库数据库',
      buttonLabel: '保存备份',
      defaultPath: join(app.getPath('documents'), 'PhotoAllIsAI-catalog.sqlite'),
      filters: [{ name: 'SQLite 数据库', extensions: ['sqlite'] }]
    });
    if (selection.canceled || !selection.filePath) {
      return databaseBackupResultSchema.parse({ canceled: true, destinationPath: null, bytes: 0, sha256: null });
    }
    const result = await databaseBackup.create(selection.filePath);
    return databaseBackupResultSchema.parse({ canceled: false, ...result });
  });
  ipcMain.handle('app.library.backup.v1', async () => {
    const selection = await dialog.showOpenDialog({
      title: '选择完整图库备份位置',
      buttonLabel: '备份到此处',
      properties: ['openDirectory', 'createDirectory']
    });
    if (selection.canceled || !selection.filePaths[0]) {
      return libraryBackupResultSchema.parse({ canceled: true, databaseBytes: 0, generatedFiles: 0, generatedBytes: 0, manifestSha256: null });
    }
    const result = await libraryBackup.create(selection.filePaths[0]);
    return libraryBackupResultSchema.parse({ canceled: false, ...result });
  });
  ipcMain.handle('app.library.backup.verify.v1', async () => {
    const selection = await dialog.showOpenDialog({
      title: '选择要验证的图库备份包',
      buttonLabel: '验证此备份',
      properties: ['openDirectory']
    });
    if (selection.canceled || !selection.filePaths[0]) {
      return libraryBackupVerificationResultSchema.parse({ canceled: true, createdAt: null, databaseBytes: 0, generatedFiles: 0, generatedBytes: 0 });
    }
    const result = await libraryBackup.verify(selection.filePaths[0]);
    return libraryBackupVerificationResultSchema.parse({ canceled: false, ...result });
  });
  ipcMain.handle('app.library.restore.v1', async () => {
    const selection = await dialog.showOpenDialog({
      title: '选择要恢复的完整图库备份包',
      buttonLabel: '选择此备份',
      properties: ['openDirectory']
    });
    if (selection.canceled || !selection.filePaths[0]) {
      return libraryRestoreResultSchema.parse({ canceled: true, createdAt: null, databaseBytes: 0, generatedFiles: 0, generatedBytes: 0 });
    }
    const confirmation = await dialog.showMessageBox({
      type: 'warning',
      title: '恢复图库备份',
      message: '恢复后应用将立即重启',
      detail: '当前图库会完整保留为恢复前副本。备份包不包含原图，恢复后仍可能需要重新定位原图文件夹。',
      buttons: ['取消', '验证并恢复'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    });
    if (confirmation.response !== 1) {
      return libraryRestoreResultSchema.parse({ canceled: true, createdAt: null, databaseBytes: 0, generatedFiles: 0, generatedBytes: 0 });
    }
    const result = await libraryRestore.stage(selection.filePaths[0]);
    setTimeout(() => {
      app.relaunch();
      app.quit();
    }, 500).unref();
    return libraryRestoreResultSchema.parse({ canceled: false, ...result });
  });
  ipcMain.handle('workspace.session.get.v1', () => workspace.get());
  ipcMain.handle('workspace.session.save.v1', (_event, input: unknown) => {
    const session = workspaceSessionSchema.parse(input);
    if (shuttingDown) return session;
    const { selectedFolderId, selectedFolderIds } = session.library;
    session.library.folderLocations = catalog.folderLocationsForWorkspace(selectedFolderId ? [selectedFolderId, ...selectedFolderIds] : selectedFolderIds);
    return workspace.saveInBackground(session, catalogImportWorker !== null);
  });

  const videoEditBackups = new Map<string, { assetId: string; path: string; backupPath: string }>();
  const runVideoExport = async (event: IpcMainInvokeEvent, input: unknown) => {
    const edit = videoEditInputSchema.parse(input);
    const first = catalog.resolveAssetFile(edit.segments[0]!.assetId);
    if (!first || identifyMediaFormat(first.path)?.kind !== (edit.segments[0]!.kind === 'image' ? 'image' : 'video')) throw new Error('首段素材不可用');
    for (const segment of edit.segments) {
      const source = catalog.resolveAssetFile(segment.assetId);
      if (!source || identifyMediaFormat(source.path)?.kind !== (segment.kind === 'image' ? 'image' : 'video')) throw new Error('片段来源不可用');
    }
    if (edit.mode === 'replace' && (edit.segments.some((segment) => segment.assetId !== edit.segments[0]!.assetId) || !['.mp4', '.mov', '.m4v'].includes(extname(first.path).toLowerCase()))) {
      throw new Error('只有单一来源的 MP4、MOV 或 M4V 可替换原视频');
    }
    let destination = first.path;
    if (edit.mode === 'replace') {
      const confirmation = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender)!, {
        type: 'warning', title: '替换原视频', message: `将替换 ${basename(first.path)}`,
        detail: `原文件会保存在同目录的 .photoallisai-backups 文件夹中，导出后可在视频编辑页撤销替换。符合条件的剪切会直接复制码流。`,
        buttons: ['取消', '确认替换'], defaultId: 0, cancelId: 0, noLink: true
      });
      if (confirmation.response !== 1) return null;
    }
    if (edit.mode === 'new') {
      const lossless = edit.encoding !== 'h264';
      const outputExtension = lossless ? 'mkv' : 'mp4';
      const selected = await dialog.showSaveDialog({
        title: lossless ? '无损导出视频' : '导出视频', defaultPath: join(dirname(first.path), `${basename(first.path, extname(first.path))}-edited.${outputExtension}`),
        filters: [{ name: lossless ? '无损 Matroska 视频' : 'MP4 视频', extensions: [outputExtension] }]
      });
      if (selected.canceled || !selected.filePath) return null;
      destination = selected.filePath.toLowerCase().endsWith(`.${outputExtension}`) ? selected.filePath : `${selected.filePath}.${outputExtension}`;
      if (edit.segments.some((segment) => catalog.resolveAssetFile(segment.assetId)?.path === destination)) throw new Error('导出位置不能覆盖来源视频');
    }
    const exportResult = await exportVideoEdit(edit, (id) => catalog.resolveAssetFile(id)?.path ?? null, destination, videoProjects.resource);
    await catalog.synchronizeExportedFiles([destination], (file, info) => catalogWatcher.noteIndexedExport(file, info));
    if (edit.mode === 'replace') await imageCache.clearAssets([edit.segments[0]!.assetId]);
    const updated = edit.mode === 'replace' ? catalog.listAssetPage({ assetIds: [edit.segments[0]!.assetId], limit: 1 }).items : undefined;
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1', updated);
    const assetId = edit.mode === 'replace' ? edit.segments[0]!.assetId : null;
    const backupToken = assetId && exportResult.backupPath ? randomUUID() : null;
    if (backupToken && assetId && exportResult.backupPath) videoEditBackups.set(backupToken, { assetId, path: destination, backupPath: exportResult.backupPath });
    return { path: destination, assetId, backupToken };
  };
  ipcMain.handle('video.edit.film-available.v1', () => videoFilmAvailable());
  ipcMain.handle('video.edit.film-lut.v1', () => videoFilmLut());
  ipcMain.handle('video.edit.export.v1', async (event, input: unknown) => {
    const senderId = event.sender.id;
    if (shuttingDown || videoProjects.moving || videoExportWindows.has(senderId)) throw new Error('当前无法开始新的视频导出');
    videoExportWindows.add(senderId);
    try { return await runVideoExport(event, input); }
    finally { videoExportWindows.delete(senderId); }
  });
  ipcMain.handle('video.projects.list', () => videoProjects.list());
  ipcMain.handle('video.projects.directory', () => videoProjects.directory);
  ipcMain.handle('video.projects.choose-directory', async (event) => {
    const choice = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender)!, {
      title: '选择视频工程目录', defaultPath: videoProjects.directory, properties: ['openDirectory', 'createDirectory']
    });
    if (choice.canceled || !choice.filePaths[0]) return null;
    if (shuttingDown || videoExportWindows.size || autoFilms.progress.active || videoProjects.rendering.size) {
      throw new Error('请等待视频导出或自动成片完成后再迁移工程');
    }
    return videoProjects.moveDirectory(choice.filePaths[0]);
  });
  ipcMain.handle('video.projects.open-source', async (_event, input: unknown) => {
    const { assetId, draft } = z.object({ assetId: z.string().min(1), draft: videoProjectTimelineSchema.optional() }).parse(input);
    await videoProjects.ready();
    const existing = videoProjects.findSource(assetId);
    if (existing) return existing;
    const source = catalog.resolveAssetFile(assetId);
    if (!source || mediaTypeForFormat(extname(source.path)) !== 'video') throw new Error('找不到原视频');
    const timeline = draft ?? {
      ratio: 'original' as const,
      clips: [{ key: randomUUID(), assetId, start: 0, end: (await readFilmVideo(source.path)).timelineEnd, crop: { x: 0, y: 0, width: 1, height: 1 } }]
    };
    await videoProjects.ready();
    if (shuttingDown) throw new Error('应用正在退出');
    return videoProjects.findSource(assetId) ?? videoProjects.create(source.fileName.slice(0, 100), timeline, undefined, assetId);
  });
  ipcMain.handle('video.projects.create', async (_event, input: unknown) => {
    await videoProjects.ready();
    const { title, timeline } = z.object({ title: z.string().trim().min(1).max(100), timeline: videoProjectTimelineSchema.optional() }).parse(input);
    return videoProjects.create(title, timeline);
  });
  ipcMain.handle('video.projects.save', async (_event, input: unknown) => {
    await videoProjects.ready();
    return videoProjects.save(saveVideoProjectSchema.parse(input));
  });
  ipcMain.handle('video.projects.delete', async (event, input: unknown) => {
    const id = videoProjectId.parse(input);
    const project = videoProjects.get(id);
    const answer = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender)!, {
      type: 'warning', message: `删除工程「${project.title}」？`, detail: '工程时间线将被移除，原素材和已渲染的视频文件保留。',
      buttons: ['取消', '删除工程'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (answer.response !== 1) return false;
    await videoProjects.ready();
    videoProjects.delete(id);
    return true;
  });
  ipcMain.handle('video.projects.render', async (_event, input: unknown) => {
    await videoProjects.ready();
    if (shuttingDown) throw new Error('应用正在退出');
    return videoProjects.render(videoProjectId.parse(input));
  });
  ipcMain.handle('video.projects.auto-start', (_event, input: unknown) => {
    if (shuttingDown) throw new Error('应用正在退出');
    autoFilms.start(autoFilmInputSchema.parse(input));
  });
  ipcMain.handle('video.projects.auto-handoff', async (_event, input: unknown) => {
    if (shuttingDown) throw new Error('应用正在退出');
    clipboard.writeText(await externalFilms.handoff(autoFilmInputSchema.parse(input)));
  });
  ipcMain.handle('video.projects.auto-progress', () => ({ ...autoFilms.progress, externalPending: externalFilms.pending }));
  ipcMain.handle('video.projects.resource', async (_event, input: unknown) => {
    const kind = z.enum(['lut', 'music']).parse(input);
    const selected = await dialog.showOpenDialog({
      title: kind === 'lut' ? '为当前片段选择 LUT' : '选择项目配乐',
      properties: ['openFile'],
      filters: kind === 'lut' ? [{ name: '3D LUT', extensions: ['cube'] }]
        : [{ name: '音频', extensions: ['mp3', 'm4a', 'wav', 'ogg', 'aac'] }]
    });
    const file = selected.filePaths[0];
    if (selected.canceled || !file) return null;
    if (kind === 'lut' && (await stat(file)).size > 25 * 1024 * 1024) throw new Error('LUT 文件过大');
    await videoProjects.ready();
    return videoProjects.importResource(kind, file, basename(file));
  });
  ipcMain.handle('video.edit.restore.v1', async (_event, input: unknown) => {
    const parsed = videoEditRestoreInputSchema.parse(input);
    const backup = videoEditBackups.get(parsed.backupToken);
    if (!backup || backup.assetId !== parsed.assetId || catalog.resolveAssetFile(backup.assetId)?.path !== backup.path) throw new Error('VIDEO_BACKUP_EXPIRED');
    await restoreVideoBackup(backup.path, backup.backupPath);
    videoEditBackups.delete(parsed.backupToken);
    await catalog.synchronizeExportedFiles([backup.path], (file, info) => catalogWatcher.noteIndexedExport(file, info));
    await imageCache.clearAssets([backup.assetId]);
    const updated = catalog.listAssetPage({ assetIds: [backup.assetId], limit: 1 }).items;
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1', updated);
  });

  ipcMain.handle('catalog.assets.list.v1', () => catalog.listAssets());
  const diagnosticId = (value: unknown) => {
    const parsed = z.string().uuid().safeParse(value);
    return parsed.success ? parsed.data : undefined;
  };
  ipcMain.on('catalog.performance.v1', (_event, sample: unknown) => addPerformanceSample(sample));
  ipcMain.handle('catalog.assets.count.v1', async (_event, token: unknown, rawDiagnosticId: unknown) => {
    if (shuttingDown) return null;
    const started = performance.now();
    const id = diagnosticId(rawDiagnosticId);
    try { return await catalog.resolveDeferredAssetCount(z.string().uuid().parse(token)); }
    finally { if (id) recordPerformanceElapsed('catalog-count', started, id); }
  });
  ipcMain.handle('catalog.assets.page.v1', async (_event, input: unknown, rawDiagnosticId: unknown, previewWorkflow: unknown) => {
    if (shuttingDown) return { items: [], totalCount: 0, nextCursor: null };
    const settings = await appSettings.get();
    const parsed = listCatalogAssetsInputSchema.parse(input);
    const started = performance.now();
    const id = diagnosticId(rawDiagnosticId);
    if (catalog.needsFolderNavigationForSelection(parsed.folderId ? [parsed.folderId] : parsed.folderIds)) {
      await catalog.listFoldersInBackground(settings.mergeRawPairs);
      if (shuttingDown) return { items: [], totalCount: 0, nextCursor: null };
    }
    const page = await fileWorkflows.page({ ...parsed, mergeRawPairs: settings.mergeRawPairs && !parsed.assetIds }, undefined, previewWorkflow === true)
      .finally(() => { if (id) recordPerformanceElapsed('catalog-query', started, id); });
    if (shuttingDown) return page;
    if (parsed.folderId && dimensionIndexHasFolderSelection && parsed.folderId === dimensionIndexSelectedFolderId) {
      queueCatalogDimensionIndex(parsed.folderId);
    } else if (!parsed.folderId && !dimensionIndexHasFolderSelection && !parsed.cursor) {
      queueCatalogDimensionIndex(null, true);
    }
    return page;
  });
  const groupingOwners = new WeakSet<Electron.WebContents>();
  const groupingId = z.string().uuid();
  ipcMain.handle('catalog.grouping.start.v1', (event, rawId: unknown, input: unknown, mode: unknown, gap: unknown) => {
    const owner = event.sender;
    if (!groupingOwners.has(owner)) {
      groupingOwners.add(owner);
      const ownerId = owner.id;
      owner.once('destroyed', () => catalogGrouping.cancel(ownerId));
    }
    if (shuttingDown) return null;
    return catalogGrouping.start(owner.id, groupingId.parse(rawId), listCatalogAssetsInputSchema.parse(input),
      catalogGroupingModeSchema.parse(mode), z.number().int().min(100).max(60_000).parse(gap));
  });
  ipcMain.handle('catalog.grouping.page.v1', (event, id: unknown, offset: unknown) =>
    catalogGrouping.page(event.sender.id, groupingId.parse(id), z.number().int().nonnegative().parse(offset)));
  ipcMain.handle('catalog.grouping.progress.v1', (event, id: unknown) =>
    catalogGrouping.progress(event.sender.id, groupingId.parse(id)));
  ipcMain.handle('catalog.grouping.cancel.v1', (event, id: unknown) =>
    catalogGrouping.cancel(event.sender.id, groupingId.parse(id)));
  let backgroundFolderList: ReturnType<CatalogService['listFoldersInBackground']> | null = null;
  const refreshFolderTreeWhenIdle = () => {
    if (!backgroundFolderList) backgroundFolderList = (async () => {
      while (!shuttingDown && (Date.now() - lastUserActivityAt < 3_000 || tasks.hasActiveTasks() || catalogWatcher.getStats().reconciling || imageCache.getActivityStats().thumbnailPending > 0)) {
        await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
      }
      if (shuttingDown) return [];
      return catalog.listFoldersInBackground((await appSettings.get()).mergeRawPairs);
    })().finally(() => { backgroundFolderList = null; });
    return backgroundFolderList;
  };
  let notifyAfterFolderTreeRefresh = false;
  ipcMain.handle('catalog.folders.list.v1', async (_event, input: unknown) => {
    scheduleCatalogDimensionIndex();
    if (input && typeof input === 'object' && (input as { background?: unknown }).background === true) {
      return refreshFolderTreeWhenIdle();
    }
    const includeUnindexed = Boolean(input && typeof input === 'object' && (input as { includeUnindexed?: unknown }).includeUnindexed === true);
    return catalog.listFoldersInBackground((await appSettings.get()).mergeRawPairs, includeUnindexed);
  });
  ipcMain.handle('catalog.folders.navigation.v1', async (_event, input: unknown) => {
    const request = input && typeof input === 'object' ? input as { expandedIds?: unknown; selectedFolderIds?: unknown } : {};
    const ids = (values: unknown) => Array.isArray(values) ? values.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128 && !id.includes('\0')).slice(0, 256) : [];
    const settings = await appSettings.get();
    const expanded = ids(request.expandedIds);
    const selected = ids(request.selectedFolderIds);
    const finish = measureCatalogSync('sidebar-response');
    const navigation = catalog.listFolderNavigation(expanded, selected, settings.mergeRawPairs, false);
    finish();
    if (navigation.stale && !notifyAfterFolderTreeRefresh) {
      notifyAfterFolderTreeRefresh = true;
      // Let the renderer paint the available rows and accept input before counting the tree.
      void new Promise<void>((resolve) => setTimeout(resolve, 200)).then(async () => {
        if (!shuttingDown) await catalog.listFoldersInBackground(settings.mergeRawPairs);
        if (!shuttingDown) for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.folders.navigation.changed.v1');
      }).catch((error: unknown) => {
        console.error('Failed to refresh folder navigation', error);
      }).finally(() => { notifyAfterFolderTreeRefresh = false; });
    }
    return navigation;
  });
  const mergePhotoPairs = (requested?: boolean) => requested || mergeRawPairsSetting;
  ipcMain.handle('catalog.tags.list.v1', async () => catalog.listTags(mergePhotoPairs()));
  ipcMain.handle('catalog.tags.choices.v1', () => catalog.listTagChoices());
  ipcMain.handle('catalog.tags.delete.v1', (_event, input: unknown) => {
    catalog.deleteTag(deleteCatalogTagInputSchema.parse(input));
  });
  ipcMain.handle('catalog.albums.list.v1', async () => catalog.listAlbums(mergePhotoPairs()));
  ipcMain.handle('catalog.smart-collections.list.v1', async () => { scheduleSmartCollectionExifIndex(); return catalog.listSmartCollectionsInBackground(undefined, mergePhotoPairs()); });
  ipcMain.handle('catalog.smart-collection.save.v1', async (_event, input: unknown) => {
    const saved = catalogSmartCollectionSchema.parse(await catalog.saveSmartCollectionInBackground(saveSmartCollectionInputSchema.parse(input), mergePhotoPairs()));
    scheduleSmartCollectionExifIndex();
    return saved;
  });
  ipcMain.handle('catalog.smart-collection.delete.v1', (_event, input: unknown) => catalog.deleteSmartCollection(String(input)));
  ipcMain.handle('catalog.album.save.v1', (_event, input: unknown) =>
    catalogAlbumSchema.parse(catalog.saveAlbum(saveCatalogAlbumInputSchema.parse(input), mergePhotoPairs()))
  );
  ipcMain.handle('catalog.album.delete.v1', (_event, input: unknown) => {
    const albumId = String(input);
    catalog.deleteAlbum(albumId);
  });
  ipcMain.handle('catalog.album.assets.update.v1', async (_event, input: unknown) => {
    const parsed = updateCatalogAlbumAssetsInputSchema.parse(input);
    if (catalogImportLocks.active) catalogImportLocks.assertEditable(catalogAssetPaths(parsed.assetIds));
    return catalogAlbumSchema.parse(catalog.updateAlbumAssets(parsed, mergePhotoPairs(parsed.mergeRawPairs)));
  });
  ipcMain.handle('catalog.metadata.update.v1', async (_event, input: unknown) => {
    const parsed = updateCatalogMetadataInputSchema.parse(input);
    if (catalogImportLocks.active) catalogImportLocks.assertEditable(catalogAssetPaths(parsed.assetIds));
    const updated = catalog.updateMetadata(parsed, mergePhotoPairs(parsed.mergeRawPairs));
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1', updated);
    return updated;
  });
  ipcMain.handle('catalog.metadata.xmp.sync.v1', async (_event, input: unknown) => {
    const parsed = syncCatalogXmpInputSchema.parse(input);
    const release = catalogImportLocks.beginEdit([
      ...catalogAssetPaths(parsed.assetIds ?? []), ...catalogFolderPaths(parsed.folderIds ?? [])
    ]);
    const backgroundTaskId = backgroundFileTasks.start(parsed.direction === 'read' ? '读取 XMP 元数据' : '保存 XMP 元数据');
    try {
      const report = syncCatalogXmpReportSchema.parse(await xmpMetadata.sync({
        direction: parsed.direction,
        ...(parsed.assetIds ? { assetIds: parsed.direction === 'write' && mergePhotoPairs(parsed.mergeRawPairs)
          ? catalog.listRawSourceIds(parsed.assetIds) : parsed.assetIds } : {}),
        ...(parsed.folderIds ? { folderIds: parsed.folderIds } : {})
      }, (processed) => backgroundFileTasks.update(backgroundTaskId, processed)));
      if (report.updated > 0) for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1');
      backgroundFileTasks.finish(backgroundTaskId);
      return report;
    } catch (error) {
      backgroundFileTasks.finish(backgroundTaskId, error);
      throw error;
    } finally { release(); }
  });
  ipcMain.handle('catalog.cache.refresh.v1', async (_event, input: unknown) => {
    const parsed = refreshCatalogCacheInputSchema.parse(input);
    const assetIds = parsed.assetIds
      ? mergePhotoPairs(parsed.mergeRawPairs) ? catalog.listRawPairIds(parsed.assetIds) : parsed.assetIds
      : [...new Set(parsed.folderIds!.flatMap((folderId) => catalog.listAssetIdsInFolder(folderId)))];
    localImages.clearFeatureCache();
    const taskId = backgroundFileTasks.start('更新缩略图与元数据缓存', assetIds.length);
    let processed = 0;
    let failed = 0;
    try {
      for (let offset = 0; offset < assetIds.length; offset += 64) {
        const batch = assetIds.slice(offset, offset + 64);
        catalogGrouping.invalidate(batch);
        await imageCache.clearAssets(batch);
        let cursor = 0;
        const workers = Array.from({ length: Math.min(2, batch.length) }, async () => {
          while (cursor < batch.length) {
            const assetId = batch[cursor++];
            if (!assetId) continue;
            try {
              const details = await imageFiles.details(assetId, true);
              catalog.saveExifDetails(assetId, details);
              if (!await imageCache.getOrCreate(assetId, 'thumbnail', undefined, 'background')) failed += 1;
            } catch { failed += 1; }
            processed += 1;
            backgroundFileTasks.update(taskId, processed, assetIds.length);
          }
        });
        await Promise.all(workers);
      }
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1');
      backgroundFileTasks.finish(taskId);
      return { processed, failed };
    } catch (error) {
      backgroundFileTasks.finish(taskId, error);
      throw error;
    }
  });
  const lightroomImport = new LightroomImportService(catalog);
  let lightroomCatalogName = '';
  let lightroomSelectionToken = '';
  ipcMain.handle('lightroom.catalog.choose.v1', async () => {
    const selection = await dialog.showOpenDialog({
      title: '选择 Lightroom Classic 目录',
      properties: ['openFile'],
      filters: [{ name: 'Lightroom Classic 目录', extensions: ['lrcat'] }]
    });
    if (selection.canceled || !selection.filePaths[0]) return null;
    const selected = selection.filePaths[0];
    if (extname(selected).toLowerCase() !== '.lrcat') throw new Error('请选择 .lrcat 文件');
    const roots = lightroomImport.select(selected);
    lightroomCatalogName = basename(selected);
    lightroomSelectionToken = randomUUID();
    return { token: lightroomSelectionToken, catalogName: lightroomCatalogName, sourceRoots: roots };
  });
  ipcMain.handle('lightroom.target.choose.v1', async () => {
    const selection = await dialog.showOpenDialog({ title: '选择当前照片目录', properties: ['openDirectory'] });
    return selection.canceled ? null : selection.filePaths[0] ?? null;
  });
  ipcMain.handle('lightroom.import.preview.v1', (_event, input: unknown) => {
    const raw = input as { token?: unknown };
    if (raw?.token !== lightroomSelectionToken || !lightroomCatalogName) throw new Error('请先选择 Lightroom 目录');
    return lightroomImport.preview({ ...lightroomImportOptionsSchema.parse(raw), catalogName: lightroomCatalogName });
  });
  ipcMain.handle('lightroom.import.apply.v1', (_event, token: unknown) => {
    if (typeof token !== 'string') throw new Error('导入预览已失效');
    const result = lightroomImport.apply(token);
    if (result.updated) for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1');
    return result;
  });
  ipcMain.handle('catalog.social-links.list.v1', (_event, input: unknown) =>
    catalog.listSocialLinks(socialLinkAssetIdsSchema.parse(input), (id) => imageFiles.resolveTemporary(id)));
  ipcMain.handle('catalog.social-links.update.v1', (_event, input: unknown) => {
    const saved = catalog.updateSocialLink(updateSocialLinkInputSchema.parse(input), (id) => imageFiles.resolveTemporary(id));
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.social-links.changed.v1');
    return saved;
  });
  ipcMain.handle('catalog.tags.update.v1', async (_event, input: unknown) => {
    const parsed = updateCatalogTagsInputSchema.parse(input);
    if (catalogImportLocks.active) catalogImportLocks.assertEditable(catalogAssetPaths(parsed.assetIds));
    const mergeRawPairs = mergePhotoPairs(parsed.mergeRawPairs);
    const tags = catalog.updateTags(parsed, mergeRawPairs);
    if (parsed.assetIds.length === 1) {
      const assetIds = mergeRawPairs ? catalog.listRawPairIds(parsed.assetIds) : parsed.assetIds;
      const { items } = catalog.listAssetPage({ assetIds, mergeRawPairs: false, workflow: false, limit: assetIds.length });
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1', items);
    }
    return tags;
  });
  ipcMain.handle('catalog.assets.companions.v1', async (_event, input: unknown) =>
    catalogCompanionPreviewSchema.parse(await fileOperations.previewCompanions(catalogCompanionPreviewInputSchema.parse(input)))
  );
  ipcMain.handle('catalog.raw-sources.v1', (_event, input: unknown) => {
    const ids = z.array(z.string().min(1)).min(1).max(500).parse(input);
    const sources = catalog.listRawSourceIds(ids);
    const page = catalog.listAssetPage({ assetIds: [...new Set(sources)], workflow: false, limit: sources.length });
    const byId = new Map(page.items.map((asset) => [asset.id, asset]));
    return sources.map((id) => byId.get(id) ?? null);
  });
  ipcMain.handle('catalog.preview-companion.v1', async (_event, input: unknown) => {
    const assetId = validateImageId(input);
    if (imageFiles.resolveTemporary(assetId)) return imageFiles.resolveTemporaryPreviewCompanion(assetId);
    const companionId = catalog.listRawPairIds([assetId]).find((id) => id !== assetId);
    return companionId ? catalog.listAssetPage({ assetIds: [companionId], workflow: false, limit: 1 }).items[0] ?? null : null;
  });
  ipcMain.handle('catalog.assets.move.v1', async (_event, input: unknown) => {
    const parsed = moveCatalogAssetsInputSchema.parse(input);
    const mergeRawPairs = parsed.mergeRawPairs || (await appSettings.get()).mergeRawPairs;
    const sourceIds = mergeRawPairs ? catalog.listRawPairIds(parsed.assetIds) : parsed.assetIds;
    const companions = parsed.includeCompanions ? await fileOperations.previewCompanions(sourceIds) : { files: [] };
    const affectedIds = [...sourceIds, ...companions.files.flatMap((file) => file.assetId ? [file.assetId] : [])];
    const previous = new Map(affectedIds.map((assetId) => [assetId, catalog.resolveAssetFile(assetId)]));
    const report = moveCatalogAssetsReportSchema.parse(await fileOperations.move({ ...parsed, mergeRawPairs }));
    if (report.status === 'completed') {
      await Promise.allSettled(report.files.map((file) => relocatePortableAfterFileOperation(file.assetId, previous.get(file.assetId) ?? null)));
    }
    return report;
  });
  ipcMain.handle('catalog.assets.copy.v1', async (_event, input: unknown) => {
    const parsed = copyCatalogAssetsInputSchema.parse(input);
    return copyCatalogAssetsReportSchema.parse(await fileOperations.copy({
      ...parsed, mergeRawPairs: parsed.mergeRawPairs || (await appSettings.get()).mergeRawPairs
    }));
  });
  const resolveDisplayedItems = (input: unknown, mergeRawPairs: boolean) => {
    const request = copyDisplayedFilesInputSchema.parse(input);
    const assetIds = new Set(request.items.flatMap((item) => item.kind === 'asset' ? [item.assetId] : []));
    const items = request.includeRawPairs
      ? [...request.items, ...catalog.listRawPairIds([...assetIds]).filter((id) => !assetIds.has(id)).map((assetId) => ({ kind: 'asset' as const, assetId }))]
      : request.items;
    const missing = items.flatMap((item) => item.kind === 'generation-target' ? [item.assetId] : []);
    const summaries = missing.length ? generation.listCardSummaries(missing, mergeRawPairs) : {};
    return items.map((item) => {
      if (item.kind !== 'generation-target') return item;
      const result = summaries[item.assetId]?.[item.target];
      return result ? { kind: 'result' as const, resultId: result.id }
        : { kind: 'displayed-asset' as const, assetId: item.fallbackAssetId };
    });
  };
  function verifyDisplayedPaths(paths: (string | null | undefined)[]): string[] {
    if (paths.some((filePath) => {
      try { return !filePath || !statSync(filePath).isFile(); } catch { return true; }
    })) throw new Error('COPY_FILE_NOT_FOUND');
    return [...new Set(paths as string[])];
  }
  const resolveDisplayedPaths = async (input: unknown, mergeRawPairs: boolean): Promise<string[]> => {
    const paths = await Promise.all(resolveDisplayedItems(input, mergeRawPairs).map(async (item) => {
      if (item.kind === 'result') return generation.resolveResultFile(item.resultId);
      const developed = item.kind === 'displayed-asset' ? await photoDevelopMedia?.getPublished(item.assetId, 'full') : null;
      return developed ?? imageFiles.resolve(item.assetId);
    }));
    return verifyDisplayedPaths(paths);
  };
  ipcMain.handle('catalog.files.displayed-action.v1', async (_event, item: unknown, input: unknown) => {
    const action = z.enum(['open', 'reveal', 'copy-path']).parse(input);
    const [file] = await resolveDisplayedPaths({ items: [item] }, mergePhotoPairs());
    if (!file) throw new Error('FILE_NOT_FOUND');
    if (action === 'copy-path') clipboard.writeText(file);
    else if (action === 'reveal') shell.showItemInFolder(file);
    else {
      const reason = await shell.openPath(file);
      if (reason) throw new Error(reason);
    }
  });
  ipcMain.handle('catalog.files.clipboard.v1', async (_event, input: unknown) => {
    const paths = await resolveDisplayedPaths(input, mergePhotoPairs());
    writeFilesToClipboard(paths);
    return paths.length;
  });
  ipcMain.handle('catalog.image.clipboard.v1', async (_event, input: unknown) => {
    const paths = await resolveDisplayedPaths(input, mergePhotoPairs());
    if (paths.length !== 1) throw new Error('COPY_IMAGE_REQUIRES_ONE_FILE');
    const image = nativeImage.createFromPath(paths[0]!);
    if (image.isEmpty()) throw new Error('COPY_IMAGE_UNSUPPORTED_FORMAT');
    clipboard.writeImage(image);
  });
  const fileDragIcon = nativeImage.createFromBuffer(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAA2ElEQVR4nO3aMQrCQAAFUQ9q7Qk8tGVqm9gqGBJlzROdgdQzfGS3WA+HiIiIiNjGNF1m/fEB/tnPA7SfB2g/D9B+HqD9DwH3J/M8X/nHB9jj6lv6BZABRID28wDt5wHazwO0f1OAOPkb4JsG+GX/ywHH82ke9b3jH04DNEBnQAPIAO3nAdrPA7S/W6ABGqAzoAFkgPbzAO3nAdq/6y0wwj+cBmiAzoAGkAHazwO0f/FfYp9+Hn/2VE4GWEIHaD8P0H4eoP08QPt5gPbv+iS+9lQeEREREbHODWzKz7f7aftrAAAAAElFTkSuQmCC',
    'base64'
  ));
  ipcMain.on('catalog.files.drag.preflight.v1', (event, input: unknown) => {
    try {
      const pending = resolveDisplayedItems(input, mergePhotoPairs()).flatMap((item) =>
        item.kind === 'displayed-asset' && photoDevelopMedia?.hasEdits(item.assetId) && !photoDevelopMedia.peekPublished(item.assetId)
          ? [item.assetId] : []);
      for (const id of new Set(pending)) void photoDevelopMedia?.getPublished(id, 'full').catch(() => undefined);
      event.returnValue = pending.length === 0;
    } catch { event.returnValue = false; }
  });
  ipcMain.on('catalog.files.drag.v1', (event, input: unknown, requestId: unknown) => {
    if (typeof requestId !== 'string') return;
    try {
      const paths = verifyDisplayedPaths(resolveDisplayedItems(input, mergePhotoPairs()).map((item) => {
        if (item.kind === 'result') return generation.resolveResultFile(item.resultId);
        if (item.kind === 'displayed-asset' && photoDevelopMedia?.hasEdits(item.assetId)) {
          const ready = photoDevelopMedia.peekPublished(item.assetId);
          if (ready) return ready;
          void photoDevelopMedia.getPublished(item.assetId, 'full').catch(() => undefined);
          throw new Error('DEVELOPED_FILE_PENDING');
        }
        return imageFiles.resolve(item.assetId);
      }));
      event.reply('catalog.files.drag.ready.v1', requestId, paths);
      // Keep the native drag badge small and avoid decoding a full resolution
      // source image on the main thread. The complete path list carries the files.
      event.sender.startDrag({ file: paths[0]!, files: paths, icon: fileDragIcon });
    } catch (error) {
      event.reply('catalog.files.drag.ready.v1', requestId, [], error instanceof Error && error.message === 'DEVELOPED_FILE_PENDING');
    }
  });
  const snapshotRenameSources = (assetIds: string[], merged: boolean) => new Map(
    (merged ? catalog.listRawPairIds(assetIds) : assetIds).map((id) => [id, catalog.resolveAssetFile(id)])
  );
  const relocateRenamedSources = async (previous: ReturnType<typeof snapshotRenameSources>) => {
    await Promise.allSettled([...previous].flatMap(([id, asset]) =>
      asset && catalog.resolveAssetFile(id)?.path !== asset.path ? [relocatePortableAfterFileOperation(id, asset)] : []));
  };
  ipcMain.handle('catalog.asset.rename.v1', async (_event, input: unknown) => {
    const parsed = renameCatalogAssetInputSchema.parse(input);
    const mergeRawPairs = parsed.mergeRawPairs || (await appSettings.get()).mergeRawPairs;
    const previous = snapshotRenameSources([parsed.assetId], mergeRawPairs);
    try {
      return renameCatalogAssetReportSchema.parse(await fileOperations.rename({ ...parsed, mergeRawPairs }));
    } finally { await relocateRenamedSources(previous); }
  });
  ipcMain.handle('catalog.assets.rename.v1', async (_event, input: unknown) => {
    const parsed = renameCatalogAssetsInputSchema.parse(input);
    const mergeRawPairs = (await appSettings.get()).mergeRawPairs;
    const items = parsed.items.map((item) => ({ ...item, mergeRawPairs: mergeRawPairs || item.mergeRawPairs }));
    const previous = snapshotRenameSources(items.map(({ assetId }) => assetId), items.some((item) => item.mergeRawPairs));
    try {
      return renameCatalogAssetsReportSchema.parse(await fileOperations.renameMany({ items }));
    } finally { await relocateRenamedSources(previous); }
  });
  const removalInput = async (input: unknown) => {
    const parsed = catalogAssetRemovalInputSchema.parse(input);
    return { ...parsed, mergeRawPairs: parsed.mergeRawPairs || (await appSettings.get()).mergeRawPairs };
  };
  ipcMain.handle('catalog.assets.remove.v1', async (_event, input: unknown) =>
    catalogAssetRemovalReportSchema.parse(await fileOperations.removeFromCatalog(await removalInput(input))));
  ipcMain.handle('catalog.assets.trash.v1', async (_event, input: unknown) =>
    catalogAssetRemovalReportSchema.parse(await fileOperations.moveToSystemTrash(await removalInput(input))));
  ipcMain.handle('files.operations.list.v1', () => fileOperations.listHistory());
  ipcMain.handle('files.background.list.v1', () => backgroundFileTasks.list().map((item) => backgroundFileTaskSchema.parse(item)));
  ipcMain.handle('catalog.dimension-index.pause.v1', (_event, input: unknown) => {
    if (typeof input !== 'boolean') throw new Error('INVALID_PAUSE_STATE');
    setCatalogDimensionIndexPaused(input);
  });
  ipcMain.on('app.user-activity.v1', () => { lastUserActivityAt = Date.now(); });
  ipcMain.handle('files.operations.undo.v1', async (_event, input: unknown) => {
    const parsed = undoFileOperationInputSchema.parse(input);
    const previous = new Map(fileOperations.getUndoAssetIds(parsed.operationId)
      .map((assetId) => [assetId, catalog.resolveAssetFile(assetId)]));
    const report = undoFileOperationReportSchema.parse(await fileOperations.undo(parsed));
    if (report.status === 'completed') {
      await Promise.allSettled(report.files.map((file) =>
        relocatePortableAfterFileOperation(file.assetId, previous.get(file.assetId) ?? null)
      ));
    }
    return report;
  });

  ipcMain.handle('catalog.folders.import.v1', async () => {
    if (catalogImportWorker) throw new Error('已有文件夹正在索引');
    const result = await dialog.showOpenDialog({
      title: '添加照片文件夹',
      properties: ['openDirectory', 'multiSelections']
    });
    if (result.canceled || shuttingDown) return null;
    if (catalogImportWorker) throw new Error('已有文件夹正在索引');

    const roots = await Promise.all(result.filePaths.map((path) => realpath(path).catch(() => path)));
    if (catalogImportWorker) throw new Error('已有文件夹正在索引');
    const release = catalogImportLocks.beginScan(roots);
    const taskId = backgroundFileTasks.start(`关联文件夹：${result.filePaths.map((filePath) => basename(filePath) || filePath).join('、')}`);
    const folders = new Set<string>();
    let processed = 0;
    let lastPublished = -Infinity;
    let changedSincePublish = false;
    const publish = (complete: boolean, navigationChanged: boolean) => {
      const progress: CatalogImportProgress = { folderIds: [...folders], processed, complete };
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('catalog.import.progress.v1', progress);
        if (navigationChanged) window.webContents.send('catalog.folders.navigation.changed.v1');
      }
    };
    try {
      const worker = new Worker(new URL('./catalog-import-worker.js', import.meta.url), {
        workerData: { databasePath, paths: result.filePaths }
      });
      catalogImportWorker = worker;
      const importedCount = await new Promise<number>((resolve, reject) => {
        worker.on('message', (message: CatalogImportWorkerMessage) => {
          if (message.type === 'done') {
            resolve(message.importedCount);
            return;
          }
          const firstForFolder = message.changed && !folders.has(message.folderId);
          if (message.changed) folders.add(message.folderId);
          processed = message.processed;
          changedSincePublish ||= message.changed;
          backgroundFileTasks.update(taskId, processed);
          if (!shuttingDown && (firstForFolder || changedSincePublish && performance.now() - lastPublished >= 1_000)) {
            publish(false, firstForFolder);
            lastPublished = performance.now();
            changedSincePublish = false;
          }
        });
        worker.once('error', reject);
        worker.once('exit', (code) => reject(new Error(`文件夹索引提前结束 (${code})`)));
      });
      backgroundFileTasks.finish(taskId);
      return catalogSnapshotSchema.parse({ importedCount });
    } catch (error) {
      backgroundFileTasks.finish(taskId, error);
      throw error;
    } finally {
      catalogImportWorker = null;
      release();
      if (!shuttingDown) {
        catalogWatcher.watchFolders(catalog.listFolderPaths());
        publish(true, true);
        queueCatalogDimensionIndex(dimensionIndexSelectedFolderId, !dimensionIndexSelectedFolderId);
      }
    }
  });
  ipcMain.handle('catalog.folder.relink.v1', async (_event, input: unknown) => {
    const folderId = String(input);
    if (!/^[a-f0-9]{32}$/u.test(folderId)) throw new Error('INVALID_FOLDER_ID');
    const previousPath = catalog.resolveFolderPath(folderId);
    const result = await dialog.showOpenDialog({
      title: '重新定位照片文件夹',
      buttonLabel: '选择新位置',
      ...(previousPath ? { defaultPath: dirname(previousPath) } : {}),
      properties: ['openDirectory']
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const nextPath = result.filePaths[0];
    const report = await withCatalogEdit([...catalogFolderPaths([folderId]), nextPath], () => catalog.relinkFolder(folderId, nextPath));
    await Promise.allSettled(report.relocations.map((item) => generation.relocatePortableResults(
      item.assetId,
      item.previousPath,
      item.nextPath,
      item.previousFileName,
      item.nextFileName
    )));
    catalogWatcher.watchFolders(catalog.listFolderPaths());
    return relinkCatalogFolderResultSchema.parse(report);
  });
  ipcMain.handle('catalog.folder.synchronize.v1', async (_event, input: unknown) => {
    const folderId = String(input);
    if (!/^[a-f0-9]{32}$/u.test(folderId)) throw new Error('INVALID_FOLDER_ID');
    const release = catalogImportLocks.beginScan(catalogFolderPaths([folderId]));
    try {
      const report = await catalog.synchronizeFolder(folderId);
      publishExternalFolderRelocations();
      await Promise.allSettled(catalog.takeExternalRelocations().map((item) => generation.relocatePortableResults(
        item.assetId, item.previousPath, item.nextPath, item.previousFileName, item.nextFileName
      )));
      return catalogFolderSyncReportSchema.parse(report);
    } finally { release(); }
  });
  ipcMain.on('catalog.folders.active.v1', (_event, input: unknown) => {
    if (!Array.isArray(input)) return;
    catalogWatcher.prioritizeBrowsing(650);
    const selected = input.filter((id): id is string => typeof id === 'string' && /^[a-f0-9]{32}$/u.test(id)).slice(0, 8);
    const roots = catalog.listFolderPaths();
    const scopes = selected.flatMap((id) => {
      const folderPath = catalog.resolveFolderPath(id);
      if (!folderPath) return [];
      const rootPath = roots.find((root) => folderPath === root || folderPath.startsWith(root + sep));
      return rootPath ? [{ id, path: folderPath, rootPath }] : [];
    });
    catalogWatcher.setActiveFolders(scopes);
    if (scopes.length) catalogWatcher.verifyActiveFolders();
    if (selected[0]) queueCatalogDimensionIndex(selected[0]);
    else queueCatalogDimensionIndex(null, true);
  });
  ipcMain.handle('catalog.folder.reveal.v1', (_event, input: unknown) => {
    const folderId = String(input);
    if (!/^[a-f0-9]{32}$/u.test(folderId)) throw new Error('INVALID_FOLDER_ID');
    const folderPath = catalog.resolveFolderPath(folderId);
    if (!folderPath || !existsSync(folderPath)) return false;
    shell.showItemInFolder(folderPath);
    return true;
  });
  ipcMain.handle('catalog.folder.rename.v1', async (_event, input: unknown) => {
    const parsed = renameCatalogFolderInputSchema.parse(input);
    const report = await withCatalogEdit(catalogFolderPaths([parsed.folderId]), () => catalog.renameFolder(parsed));
    await Promise.allSettled(report.relocations.map((item) => generation.relocatePortableResults(
      item.assetId, item.previousPath, item.nextPath, item.previousFileName, item.nextFileName
    )));
    catalogWatcher.watchFolders(catalog.listFolderPaths());
    return renameCatalogFolderResultSchema.parse(report);
  });
  ipcMain.handle('catalog.folder.create.v1', async (_event, input: unknown) => {
    const parsed = createCatalogFolderInputSchema.parse(input);
    const report = await withCatalogEdit(catalogFolderPaths([parsed.parentFolderId]), () => catalog.createFolder(parsed));
    return renameCatalogFolderResultSchema.parse(report);
  });
  ipcMain.handle('catalog.folder.move.v1', async (_event, input: unknown) => {
    const parsed = moveCatalogFolderInputSchema.parse(input);
    const report = await withCatalogEdit(catalogFolderPaths([parsed.sourceFolderId, parsed.targetFolderId]), () => catalog.moveFolder(parsed));
    await Promise.allSettled(report.relocations.map((item) => generation.relocatePortableResults(
      item.assetId,
      item.previousPath,
      item.nextPath,
      item.previousFileName,
      item.nextFileName
    )));
    catalogWatcher.watchFolders(catalog.listFolderPaths());
    return moveCatalogFolderResultSchema.parse(report);
  });
  ipcMain.handle('catalog.folder.unregister.v1', (_event, input: unknown) => {
    const { folderId } = unregisterCatalogFolderInputSchema.parse(input);
    catalogImportLocks.assertEditable(catalogFolderPaths([folderId]));
    const report = catalog.unregisterFolder(folderId);
    catalogWatcher.watchFolders(catalog.listFolderPaths());
    return unregisterCatalogFolderReportSchema.parse(report);
  });
  ipcMain.handle('catalog.folder.trash.v1', async (_event, input: unknown) => {
    const folderId = String(input);
    if (!/^[a-f0-9]{32}$/u.test(folderId)) throw new Error('INVALID_FOLDER_ID');
    const result = await withCatalogEdit(catalogFolderPaths([folderId]), () => catalog.trashFolder(folderId, (folderPath) => shell.trashItem(folderPath)));
    catalogWatcher.watchFolders(catalog.listFolderPaths());
    return result;
  });
  ipcMain.handle('catalog.asset.reveal.v1', (_event, input: unknown) => {
    const assetId = String(input);
    if (!/^[0-9a-f-]{20,40}$/iu.test(assetId)) throw new Error('INVALID_ASSET_ID');
    const source = imageFiles.resolve(assetId);
    if (!source || !existsSync(source)) return false;
    shell.showItemInFolder(source);
    return true;
  });

  ipcMain.handle('providers.list.v1', () => providers.list());
  ipcMain.handle('providers.save.v1', (_event, input: unknown) =>
    providers.save(saveProviderProfileInputSchema.parse(input))
  );
  ipcMain.handle('providers.delete.v1', async (_event, input: unknown) => {
    const profileId = String(input);
    if (tasks.hasActiveProvider(profileId)) {
      throw new Error('PROVIDER_HAS_ACTIVE_TASKS');
    }
    await providers.delete(profileId);
  });
  ipcMain.handle('providers.test.v1', (_event, input: unknown) =>
    providers.test(saveProviderProfileInputSchema.parse(input))
  );
  ipcMain.handle('tasks.page.v1', (_event, input: unknown) => {
    const page = tasks.listPage(listTaskPageInputSchema.parse(input));
    return { ...page, items: page.items.map((task) => ({
      ...toRendererTask(task),
      ...(task.assetId ? { assetFileName: catalog.resolveAssetFile(task.assetId)?.fileName } : {})
    })) };
  });
  ipcMain.handle('tasks.groups.page.v1', (_event, input: unknown) => {
    const page = tasks.listGroupPage(input as Parameters<typeof tasks.listGroupPage>[0]);
    return { ...page, items: page.items.map((group) => ({ ...group, first: {
      ...toRendererTask(group.first),
      ...(group.first.assetId ? { assetFileName: catalog.resolveAssetFile(group.first.assetId)?.fileName } : {})
    } })) };
  });
  ipcMain.handle('tasks.groups.members.v1', (_event, input: unknown) => {
    const page = tasks.listGroupMembersPage(input as Parameters<typeof tasks.listGroupMembersPage>[0]);
    return { ...page, items: page.items.map((task) => ({ ...toRendererTask(task),
      ...(task.assetId ? { assetFileName: catalog.resolveAssetFile(task.assetId)?.fileName } : {}) })) };
  });
  ipcMain.handle('tasks.batch.v1', (_event, input: unknown) => {
    const { kind, batchId } = taskBatchInputSchema.parse(input);
    return tasks.listBatch(kind, batchId).map((task) => ({ ...toRendererTask(task),
      ...(task.assetId ? { assetFileName: catalog.resolveAssetFile(task.assetId)?.fileName } : {}) }));
  });
  ipcMain.handle('export.report.get.v1', (_event, taskId: unknown) => {
    const task = tasks.find(taskIdSchema.parse(taskId));
    if (task?.kind !== 'export') return null;
    const payload = exportTaskPayloadSchema.parse(task.payload);
    return exportService.readReport(task.id, payload.resultIds, task.status === 'canceled');
  });
  ipcMain.handle('tasks.get.v1', (_event, taskId: unknown) => {
    const task = tasks.find(taskIdSchema.parse(taskId));
    return task ? toRendererTask(task) : null;
  });
  ipcMain.handle('agent.sessions.create.v1', (_event, input: unknown) => agentRuntime.create(createAgentSessionSchema.parse(input).assetIds));
  ipcMain.handle('agent.sessions.list.v1', () => agentRuntime.listSummaries());
  ipcMain.handle('agent.mcp.status.v1', () => agentMcp.status());
  ipcMain.handle('agent.mcp.enable.v1', (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') throw new Error('INVALID_MCP_ENABLED');
    return agentMcp.setEnabled(enabled);
  });
  ipcMain.handle('agent.sessions.get.v1', (_event, id: unknown) => agentRuntime.get(agentSessionIdSchema.parse(id)));
  ipcMain.handle('agent.sessions.delete.v1', (_event, id: unknown) => agentRuntime.delete(agentSessionIdSchema.parse(id)));
  ipcMain.handle('agent.sessions.send.v1', (_event, input: unknown) => { const value = agentSendSchema.parse(input); return agentRuntime.send(value.sessionId, value.text, value.assetIds); });
  ipcMain.handle('agent.sessions.control.v1', (_event, input: unknown) => { const value = agentControlSchema.parse(input); return agentRuntime.control(value.sessionId, value.action, value.callId); });
  ipcMain.handle('tasks.enqueue.v1', async (_event, input: unknown) => {
    const parsed = enqueueTaskInputSchema.parse(input);
    if (parsed.kind === 'generation' && parsed.payload.maskedDevelop) throw new Error('请从修图蒙版提交背景任务。');
    if (parsed.assetId && catalogImportLocks.active) catalogImportLocks.assertEditable(catalogAssetPaths([parsed.assetId]));
    if (parsed.kind === 'agent') throw new Error('请使用 Agent 会话安排任务。');
    if (parsed.kind === 'export') throw new Error('EXPORT_TASK_REQUIRES_DIRECTORY_SELECTION');
    if (parsed.kind === 'analysis' || parsed.kind === 'collection-analysis') {
      parsed.payload.locale ??= (await appSettings.get()).locale;
    }
    if (parsed.requestId) {
      if (parsed.kind !== 'generation' || parsed.payload.task_type !== 'planned' || !parsed.payload.plan_id) throw new Error('INVALID_PLAN_TASK');
      const previous = tasks.find(parsed.requestId);
      if (previous) {
        if (previous.kind !== parsed.kind || previous.assetId !== parsed.assetId || !isDeepStrictEqual(previous.payload, parsed.payload)) {
          throw new Error('GENERATION_PLAN_TASK_CONFLICT');
        }
        return toRendererTask(previous);
      }
    }
    const task = tasks.enqueue(parsed, parsed.requestId);
    taskRunner.wake();
    return toRendererTask(task);
  });
  ipcMain.handle('tasks.cancel.v1', (_event, taskId: unknown) => {
    const id = taskIdSchema.parse(taskId);
    taskRunner.cancel(id);
    return toRendererTask(tasks.cancel(id));
  });
  ipcMain.handle('tasks.delete.v1', async (_event, rawInput: unknown) => {
    const input = deleteTasksInputSchema.parse(rawInput);
    const targets = tasks.deletionTargets(input);
    if (!targets.length) return { deletedIds: [] };
    const running = targets.filter((task) => ['preparing', 'uploading', 'processing', 'downloading', 'saving'].includes(task.status));
    if (running.length || targets.length > 1 || input.scope !== 'task') {
      const confirmation = await dialog.showMessageBox({
        type: 'question', title: '删除任务',
        message: `删除 ${targets.length} 条任务？`,
        detail: `${running.length ? `其中 ${running.length} 条正在执行，将停止处理。\n` : ''}仅删除任务记录，保留原图、分析结果和已生成的文件。`,
        buttons: ['取消', '删除'], defaultId: 0, cancelId: 0, noLink: true
      });
      if (confirmation.response !== 1) return { deletedIds: [] };
    }
    for (const task of targets) taskRunner.cancel(task.id);
    return { deletedIds: tasks.deleteTasks(targets.map((task) => task.id)) };
  });
  ipcMain.handle('tasks.history.clear.v1', async (_event, rawInput: unknown) => {
    const { category, view } = clearTaskHistoryInputSchema.parse(rawInput);
    const taskCount = tasks.countClearableHistory(category, view);
    const fileCount = category === 'generation' ? 0 : fileOperations.countClearableHistory(view);
    const backgroundCount = category === 'generation' ? 0 : backgroundFileTasks.countClearableHistory(view);
    const total = taskCount + fileCount + backgroundCount;
    if (total === 0) return { deletedTasks: 0, deletedFileOperations: 0, deletedBackgroundTasks: 0 };
    const confirmation = await dialog.showMessageBox({
      type: 'question', title: '清空任务记录',
      message: `清空当前筛选下 ${total} 条已结束记录？`,
      detail: '运行中、排队和暂停的任务会保留。原图和生成文件不会删除；清空文件操作记录后无法再从此处撤销。',
      buttons: ['取消', '清空'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (confirmation.response !== 1) return { deletedTasks: 0, deletedFileOperations: 0, deletedBackgroundTasks: 0 };
    return {
      deletedTasks: tasks.clearHistory(category, view),
      deletedFileOperations: category === 'generation' ? 0 : fileOperations.clearHistory(view),
      deletedBackgroundTasks: category === 'generation' ? 0 : backgroundFileTasks.clearHistory(view)
    };
  });
  ipcMain.handle('tasks.batch.action.v1', (_event, rawInput: unknown) => {
    const input = taskBatchActionInputSchema.parse(rawInput);
    const eligible = {
      retry: ['failed', 'canceled'], pause: ['queued', 'preparing', 'uploading', 'processing', 'downloading'],
      resume: ['paused'], cancel: ['draft', 'queued', 'paused', 'preparing', 'uploading', 'processing', 'downloading']
    }[input.action];
    const targets = tasks.batchForTask(input.taskId).filter((task) => eligible.includes(task.status)
      && !(input.action === 'retry' && task.errorCode === 'GENERATION_RESULT_UNCERTAIN'));
    for (const task of targets) {
      tasks[input.action](task.id);
      if (input.action === 'pause' || input.action === 'cancel') taskRunner.cancel(task.id);
    }
    if (input.action === 'retry' || input.action === 'resume') taskRunner.wake();
    return targets.length;
  });
  ipcMain.handle('tasks.pause.v1', (_event, taskId: unknown) => {
    const id = taskIdSchema.parse(taskId);
    const task = tasks.pause(id);
    taskRunner.cancel(id);
    return toRendererTask(task);
  });
  ipcMain.handle('tasks.resume.v1', (_event, taskId: unknown) => {
    const task = tasks.resume(taskIdSchema.parse(taskId));
    taskRunner.wake();
    return toRendererTask(task);
  });
  ipcMain.handle('tasks.retry.v1', (_event, taskId: unknown) => {
    const task = tasks.retry(taskIdSchema.parse(taskId));
    taskRunner.wake();
    return toRendererTask(task);
  });
  ipcMain.handle('tasks.retry-all-failed.v1', () => {
    const failed = tasks.list().filter((task) => task.status === 'failed' && task.errorCode !== 'GENERATION_RESULT_UNCERTAIN');
    for (const task of failed) tasks.retry(task.id);
    if (failed.length) taskRunner.wake();
    return failed.length;
  });
  ipcMain.handle('tasks.move.v1', (_event, input: unknown) =>
    toRendererTask(tasks.moveQueued(moveQueuedTaskInputSchema.parse(input)))
  );
  ipcMain.handle('tasks.generation.retry-failed.v1', (_event, input: unknown) => {
    const report = tasks.retryFailedGenerations(retryFailedGenerationTasksInputSchema.parse(input ?? {}));
    if (report.retried > 0) taskRunner.wake();
    return report;
  });
  ipcMain.handle('tasks.generation.update.v1', (_event, input: unknown) =>
    tasks.updateQueuedGeneration(updateQueuedGenerationTaskInputSchema.parse(input))
  );
  ipcMain.handle('tasks.generation.update-many.v1', async (_event, input: unknown) => {
    const parsed = updateQueuedGenerationTasksInputSchema.parse(input);
    if (parsed.providerProfileId) {
      const profile = (await providers.list()).find((item) => item.id === parsed.providerProfileId);
      if (!profile || profile.purpose !== 'generation' || !profile.enabled) throw new Error('GENERATION_PROVIDER_NOT_AVAILABLE');
    }
    const result = tasks.updateQueuedGenerations(parsed);
    if (parsed.resize) taskRunner.wake();
    return result;
  });
  ipcMain.handle('tasks.generation.resize.v1', (_event, input: unknown) => {
    const result = tasks.resizeQueuedGenerationBatch(resizeQueuedGenerationBatchInputSchema.parse(input));
    taskRunner.wake();
    return result;
  });
  ipcMain.handle('templates.list.v1', () => templates.list());
  ipcMain.handle('templates.get.v1', (_event, input: unknown) => {
    const templateId = String(input);
    if (!/^[0-9a-f-]{36}$/iu.test(templateId)) throw new Error('INVALID_TEMPLATE_ID');
    return templates.get(templateId);
  });
  ipcMain.handle('templates.save.v1', (_event, input: unknown) =>
    templateCompilation.save(savePromptTemplateInputSchema.parse(input)));
  ipcMain.handle('templates.compile.resume.v1', () => templateCompilation.resume());
  ipcMain.handle('templates.compile.retry.v1', (_event, templateId: unknown) =>
    templateCompilation.retry(z.string().uuid().parse(templateId)));
  ipcMain.handle('generation.shots.plan.v1', (_event, input: unknown) => {
    const { prompt, count } = z.object({ prompt: z.string().trim().min(1).max(50_000), count: z.number().int().min(2).max(8) }).strict().parse(input);
    return planTextShots(prompt, count, providers);
  });
  ipcMain.handle('templates.archive.v1', (_event, input: unknown) => {
    const templateId = String(input);
    if (!/^[0-9a-f-]{36}$/iu.test(templateId)) throw new Error('INVALID_TEMPLATE_ID');
    templates.archive(templateId);
  });
  ipcMain.handle('video.highlights.list', (_event, input: unknown) => {
    return analysis.listVideoHighlights(z.string().min(1).parse(input));
  });
  ipcMain.handle('video.highlights.edit', async (_event, input: unknown) => {
    const edit = videoHighlightEditSchema.parse(input);
    const asset = catalog.resolveAssetFile(edit.assetId);
    if (!asset || identifyMediaFormat(asset.path)?.kind !== 'video') throw new Error('找不到已入库的原视频');
    const duration = edit.action === 'remove' ? undefined : (await readFilmVideo(asset.path)).duration;
    return analysis.editVideoHighlight(edit, duration);
  });
  ipcMain.handle('analysis.text.edit.v1', (_event, input: unknown) => {
    return analysis.editText(editAnalysisTextInputSchema.parse(input));
  });
  ipcMain.handle('analysis.list.v1', (_event, input: unknown) => {
    const { assetId } = listAnalysisInputSchema.parse(input);
    return analysis.list(assetId);
  });
  ipcMain.handle('generation.results.list.v1', (_event, input: unknown) => {
    const { assetId } = listGenerationResultsInputSchema.parse(input);
    if (shuttingDown) return [];
    return generation.list(assetId);
  });
  const fillMissingGenerationDimensions = async (results: readonly Pick<GenerationResult, 'id' | 'width' | 'height'>[]): Promise<void> => {
    const missing = new Map<string, Pick<GenerationResult, 'id' | 'width' | 'height'>[]>();
    for (const result of results) {
      if (result.width && result.height) continue;
      const copies = missing.get(result.id);
      if (copies) copies.push(result);
      else missing.set(result.id, [result]);
    }
    const pending = [...missing];
    for (let offset = 0; offset < pending.length && !shuttingDown; offset += 6) {
      await Promise.all(pending.slice(offset, offset + 6).map(async ([id, copies]) => {
        const filePath = generation.resolveResultFile(id);
        if (!filePath) return;
        const dimensions = await imageSizeFromFile(filePath).catch(() => null);
        if (shuttingDown) return;
        const rotated = dimensions?.orientation && [5, 6, 7, 8].includes(dimensions.orientation);
        const width = rotated ? dimensions?.height : dimensions?.width;
        const height = rotated ? dimensions?.width : dimensions?.height;
        if (!width || !height) return;
        for (const result of copies) Object.assign(result, { width, height });
        generation.saveResultDimensions(id, width, height, false);
      }));
    }
  };
  ipcMain.handle('generation.family.list.v1', async (_event, input: unknown) => {
    const { assetId } = listGenerationResultsInputSchema.parse(input);
    if (shuttingDown) return [];
    return generation.listFamilyPage([assetId], mergePhotoPairs())[assetId] ?? [];
  });
  ipcMain.handle('generation.family.page.v1', async (_event, input: unknown) => {
    const assetIds = listGenerationResultsPageInputSchema.parse(input);
    if (shuttingDown) return {};
    const page = generation.listFamilyPage(assetIds, mergePhotoPairs());
    await fillMissingGenerationDimensions(Object.values(page).flat());
    return page;
  });
  ipcMain.handle('generation.cards.page.v1', async (_event, input: unknown) => {
    const assetIds = listGenerationResultsPageInputSchema.parse(input);
    if (shuttingDown) return {};
    const summaries = generation.listCardSummaries(assetIds, mergePhotoPairs());
    const previews = Object.values(summaries).flatMap(({ latest, preferred }) => latest === preferred ? [latest] : [latest, preferred]);
    await fillMissingGenerationDimensions(previews.filter((item) => item !== null));
    return summaries;
  });
  ipcMain.handle('generation.family.counts.v1', async (_event, input: unknown) => {
    const assetIds = listGenerationResultsPageInputSchema.parse(input);
    if (shuttingDown) return {};
    const counts = await countGenerationFamilies(join(app.getPath('userData'), 'library', 'catalog.sqlite'), assetIds);
    if (mergePhotoPairs()) {
      const pairedIds = catalog.listAssetsWithRawPairs(assetIds);
      for (const [id, summary] of Object.entries(generation.listCardSummaries(pairedIds, true))) counts[id] = summary.count;
    }
    return counts;
  });
  ipcMain.handle('generation.results.page.v1', async (_event, input: unknown) => {
    const assetIds = listGenerationResultsPageInputSchema.parse(input);
    if (shuttingDown) return {};
    const page = generation.listPage(assetIds);
    await fillMissingGenerationDimensions(Object.values(page).flat());
    return page;
  });
  ipcMain.handle('generation.results.trash.list.v1', (_event, input: unknown) => {
    const { assetId } = listGenerationResultsInputSchema.parse(input);
    if (shuttingDown) return [];
    return generation.listTrashed(assetId);
  });
  ipcMain.handle('generation.result.trash.v1', (_event, input: unknown) =>
    generation.trash(generationResultIdInputSchema.parse(input).resultId)
  );
  ipcMain.handle('generation.result.restore.v1', (_event, input: unknown) =>
    generation.restore(generationResultIdInputSchema.parse(input).resultId)
  );
  ipcMain.handle('generation.trash.summary.v1', () => generation.getTrashSummary());
  ipcMain.handle('generation.trash.empty.v1', () => generation.emptyTrash());
  ipcMain.handle('generation.result.review.update.v1', (_event, input: unknown) =>
    generation.updateReview(updateGenerationResultReviewInputSchema.parse(input))
  );
  ipcMain.handle('generation.result.reveal.v1', (_event, input: unknown) => {
    const resultId = String(input);
    if (!/^[0-9a-f-]{36}$/iu.test(resultId)) throw new Error('INVALID_RESULT_ID');
    const filePath = generation.resolveResultFile(resultId);
    if (!filePath || !existsSync(filePath)) return false;
    shell.showItemInFolder(filePath);
    return true;
  });
  ipcMain.handle('generation.result.details.v1', async (_event, input: unknown) => {
    const { resultId } = generationResultIdInputSchema.parse({ resultId: input });
    const filePath = generation.resolveResultFile(resultId);
    if (!filePath) throw new Error('生成版本不可用');
    const metadata = await stat(filePath);
    if (!metadata.isFile()) throw new Error('生成文件不可用');
    const dimensions = await imageSizeFromFile(filePath).catch(() => null);
    const rotated = dimensions?.orientation && [5, 6, 7, 8].includes(dimensions.orientation);
    const width = rotated ? dimensions?.height : dimensions?.width;
    const height = rotated ? dimensions?.width : dimensions?.height;
    if (width && height) generation.saveResultDimensions(resultId, width, height);
    return fileDetailsSchema.parse({ path: filePath, sizeBytes: metadata.size, modifiedAt: metadata.mtimeMs,
      ...(width && height ? { width, height } : {}) });
  });
  ipcMain.handle('generation.results.export.v1', async (_event, input: unknown) => {
    const { resultIds, presetId } = exportGenerationResultsInputSchema.parse(input);
    const selection = await dialog.showOpenDialog({
      title: '导出生成图片',
      buttonLabel: '导出到此处',
      properties: ['openDirectory', 'createDirectory']
    });
    if (selection.canceled || !selection.filePaths[0]) {
      return null;
    }
    const preset = presetId ? exportPresets.list().find((item) => item.id === presetId) : undefined;
    if (presetId && !preset) throw new Error('EXPORT_PRESET_NOT_FOUND');
    const task = tasks.enqueue({
      kind: 'export',
      assetId: null,
      payload: exportTaskPayloadSchema.parse({
        resultIds,
        destinationDirectory: selection.filePaths[0],
        preset
      })
    });
    taskRunner.wake();
    return toRendererTask(task);
  });
  ipcMain.handle('export.destination.reveal.v1', async (_event, taskId: unknown) => {
    const task = tasks.find(taskIdSchema.parse(taskId));
    if (task?.kind !== 'export') return false;
    const payload = exportTaskPayloadSchema.safeParse(task.payload);
    if (!payload.success || !existsSync(payload.data.destinationDirectory)) return false;
    return await shell.openPath(payload.data.destinationDirectory) === '';
  });
  ipcMain.handle('export.presets.list.v1', () => exportPresets.list());
  ipcMain.handle('export.presets.save.v1', (_event, input: unknown) =>
    exportPresetSchema.parse(exportPresets.save(saveExportPresetInputSchema.parse(input)))
  );
  ipcMain.handle('export.presets.delete.v1', (_event, input: unknown) => {
    exportPresets.delete(String(input));
  });
  ipcMain.handle('cache.stats.get.v1', async () => imageCacheStatsSchema.parse(await imageCache.getStats()));
  ipcMain.handle('cache.activity.v1', () => cacheActivitySchema.parse(imageCache.getActivityStats()));
  ipcMain.handle('cache.prune.v1', async (_event, input: unknown) => {
    const result = await imageCache.prune(pruneImageCacheInputSchema.parse(input).maxBytes);
    return result;
  });
  ipcMain.handle('cache.folder.clear.v1', async (_event, folderId: unknown) => {
    if (typeof folderId !== 'string' || !folderId) throw new Error('FOLDER_NOT_FOUND');
    return imageCache.clearAssets(catalog.listAssetIdsInFolder(folderId));
  });
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: 'PhotoAllIsAI',
    width: 1480,
    height: 940,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#111311',
    show: false,
    ...getWindowChromeOptions(process.platform),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  // Electron 37's visibilityChanged listener calls isVisible() after the native
  // window may have been destroyed by a late show/hide event.
  const visibilityChanged = window.listeners('show').find((listener) => listener.name === 'visibilityChanged');
  if (visibilityChanged) {
    const emitter = window as unknown as EventEmitter;
    const guardVisibility = () => {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) visibilityChanged();
    };
    for (const eventName of ['show', 'hide', 'minimize', 'maximize', 'restore']) {
      emitter.removeListener(eventName, visibilityChanged as (...args: unknown[]) => void);
      emitter.on(eventName, guardVisibility);
    }
  }
  let closing = false;
  window.on('focus', () => {
    if (shuttingDown) return;
    catalogWatcher?.verifyActiveFolders();
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') void shell.openExternal(url);
    return { action: 'deny' };
  });

  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`[renderer] failed to load ${validatedURL}: ${errorCode} ${errorDescription}`);
    if (!window.isDestroyed()) {
      void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><body style="margin:0;background:#111311;color:#d9ded2;font:14px system-ui;padding:32px"><h2>PhotoAllIsAI 无法加载</h2><p>渲染页面加载失败，请重新启动应用。</p><small>${errorCode} ${errorDescription}</small></body></html>`)}`);
    }
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[renderer] process gone: ${details.reason} (exit ${details.exitCode})`);
    traceCrash(`renderer-process-gone reason=${details.reason} exit=${details.exitCode}`);
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(APP_ORIGIN) && !process.env.ELECTRON_RENDERER_URL) event.preventDefault();
  });

  window.once('ready-to-show', () => {
    if (!closing && !window.isDestroyed() && !shuttingDown) {
      window.show();
      window.focus();
    }
  });
  window.on('close', (event) => {
    if (videoExportWindows.has(window.webContents.id) || videoProjects?.moving) {
      event.preventDefault();
      showVideoExportCloseNotice(videoProjects?.moving);
      return;
    }
    closing = true;
  });
  window.on('closed', () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    const rendererUrl = new URL(process.env.ELECTRON_RENDERER_URL);
    if (process.env.PHOTOALLISAI_E2E_DEMO === '1') rendererUrl.searchParams.set('e2e-demo', '1');
    void window.loadURL(rendererUrl.toString());
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'), process.env.PHOTOALLISAI_E2E_DEMO === '1'
      ? { query: { 'e2e-demo': '1' } }
      : undefined);
  }
  return window;
}

const customUserData = process.env.PHOTOALLISAI_USER_DATA;
if (customUserData) app.setPath('userData', customUserData);

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.exit(0);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function showMainWindow(): void {
  if (!startupReady || shuttingDown) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// Register before async startup so Dock and second-instance events are never lost.
app.on('open-file', (event, file) => {
  event.preventDefault();
  if (startupReady) void openImagePaths([file]).catch(reportOpenFailure);
  else pendingOpenPaths.push(file);
});
app.on('second-instance', (_event, argv) => {
  showMainWindow();
  const paths = argv.filter((arg) => isAbsolute(arg) && isSupportedBrowseMedia(arg));
  if (paths.length) {
    if (startupReady) void openImagePaths(paths).catch(reportOpenFailure);
    else pendingOpenPaths.push(...paths);
  }
});
app.on('activate', showMainWindow);

let startupStage = '准备启动';
const startupStartedAt = performance.now();
let startupStageStartedAt = startupStartedAt;
function traceCrash(phase: string): void {
  if (process.env.PHOTOALLISAI_CRASH_TRACE !== '1') return;
  try {
    const logPath = join(app.getPath('userData'), 'logs', 'crash-trace.log');
    mkdirSync(dirname(logPath), { recursive: true });
    appendFileSync(logPath, `${new Date().toISOString()} pid=${process.pid} ${phase}\n`);
  } catch { /* Diagnostics must not change shutdown behavior. */ }
}
function enterStartupStage(stage: string): void {
  if (process.env.PHOTOALLISAI_STARTUP_TRACE === '1') {
    try {
      const logPath = join(app.getPath('userData'), 'logs', 'startup-timing.log');
      mkdirSync(dirname(logPath), { recursive: true });
      appendFileSync(logPath, `${new Date().toISOString()} ${startupStage} ${Math.round(performance.now() - startupStageStartedAt)}ms total=${Math.round(performance.now() - startupStartedAt)}ms\n`);
    } catch { /* Diagnostics must never block startup. */ }
  }
  startupStage = stage;
  startupStageStartedAt = performance.now();
}
app.whenReady().then(async () => {
  if (!hasLock) return;
  enterStartupStage('检查待恢复图库');
  const libraryDirectory = join(app.getPath('userData'), 'library');
  const prospectiveDatabasePath = join(libraryDirectory, 'catalog.sqlite');
  libraryBackup = new LibraryBackupService(prospectiveDatabasePath, join(libraryDirectory, 'generated'));
  libraryRestore = new LibraryRestoreService(libraryDirectory, libraryBackup);
  try {
    await libraryRestore.applyPending();
  } catch (error) {
    if (!existsSync(libraryDirectory)) throw error;
    await libraryRestore.quarantinePending();
  }
  mkdirSync(libraryDirectory, { recursive: true });
  const databasePath = prospectiveDatabasePath;
  enterStartupStage('检查数据库与迁移');
  const migration = new DatabaseMigrationService(databasePath);
  const migrationCheckpoint = await migration.prepare(APPLICATION_SCHEMA_VERSION);
  enterStartupStage('读取工作区与设置');
  workspace = new WorkspaceService(databasePath);
  appSettings = new AppSettingsService(join(app.getPath('userData'), 'settings', 'app.json'));
  const initialAppSettings = await appSettings.get();
  appLocale = initialAppSettings.locale;
  mergeRawPairsSetting = initialAppSettings.mergeRawPairs;
  databaseBackup = new DatabaseBackupService(databasePath);
  enterStartupStage('初始化图库');
  catalog = new CatalogService(databasePath, 'pending');
  catalog.prepareFolderNavigation(workspace.get().library);
  catalog.deferNameSortBackfill(() => {
    if (!shuttingDown) for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1');
  });
  xmpMetadata = new XmpMetadataService(catalog);
  temporaryMediaIndex = new TemporaryMediaIndex();
  imageFiles = new ImageFileService(catalog, temporaryMediaIndex);
  fileWorkflows = new FileWorkflowService(join(app.getPath('userData'), 'settings', 'file-workflows.json'), catalog);
  enterStartupStage('准备关联文件夹监听');
  const notifyCatalogSynchronization = async (root: string) => {
    const finishNotification = measureCatalogSync('sidebar-invalidation');
    lastWatchedCatalogChangeAt = Date.now();
    clearTimeout(watchedDimensionIndexTimer);
    watchedDimensionIndexTimer = setTimeout(() => {
      if (shuttingDown) return;
      if (dimensionIndexHasFolderSelection && dimensionIndexSelectedFolderId) scheduleCatalogDimensionIndex(dimensionIndexSelectedFolderId, false, true);
      else scheduleCatalogDimensionIndex(null, true);
    }, watchedCatalogQuietMs);
    publishExternalFolderRelocations();
    // Roots are reconciled separately, but their counts share one sidebar.
    if (!watchedNavigationTimer) watchedNavigationTimer = setTimeout(() => {
      watchedNavigationTimer = undefined;
      if (shuttingDown) return;
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.folders.navigation.changed.v1');
    }, 250);
    finishNotification();
    await Promise.allSettled(catalog.takeExternalRelocations().map((item) => generation.relocatePortableResults(
      item.assetId, item.previousPath, item.nextPath, item.previousFileName, item.nextFileName
    )));
    const affectedRootId = catalog.findNonOverlappingRootId(root);
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1', undefined, affectedRootId, 'watcher');
  };
  catalogWatcher = new CatalogWatcher(catalog, {
    enabled: !(process.env.PHOTOALLISAI_USER_DATA && process.env.PHOTOALLISAI_WATCH_BENCH === '1'
      && process.env.PHOTOALLISAI_WATCH_DISABLED === '1'),
    lockIncomingWrite: (file) => catalogImportLocks.beginIncomingWrite(file, () => {
      try {
        const current = statSync(file);
        return current.isFile() && catalog.isCatalogFileCurrent(file, current.size, current.mtimeMs);
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT';
      }
    }),
    debounceMs: 1_500,
    canRunBackgroundScan: () => !shuttingDown && !catalogImportWorker && Date.now() - lastUserActivityAt >= 3_000 && !tasks?.hasActiveTasks(),
    onXmpChanged: async (filePath) => (await xmpMetadata.importChangedFile(filePath)) > 0,
    onFullScanStart: (folder) => { watcherTaskIds.set(folder, backgroundFileTasks.start(`复查文件夹：${basename(folder)}`)); },
    onFullScanEnd: (folder, error) => {
      const id = watcherTaskIds.get(folder);
      if (id) backgroundFileTasks.finish(id, error);
      watcherTaskIds.delete(folder);
    },
    onChanged: notifyCatalogSynchronization
  });
  catalogWatcher.setActiveFolders([]);
  enterStartupStage('初始化文件操作与任务');
  fileOperations = new FileOperationService(databasePath, undefined, {
    trashItem: (filePath) => shell.trashItem(filePath)
  }, process.platform, catalog, (paths) => catalogImportLocks.beginEdit(paths));
  tasks = new TaskService(databasePath);
  templates = new TemplateService(databasePath);
  imageCache = new ImageCacheService(
    join(app.getPath('userData'), 'cache', 'images'), catalog, undefined, initialAppSettings.cacheMaxBytes
  );
  await imageCache.cleanupTemporaryFiles();
  void imageCache.prune(initialAppSettings.cacheMaxBytes);
  enterStartupStage('初始化模型服务');
  providers = new ProviderService(join(app.getPath('userData'), 'settings', 'providers.json'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (value) => safeStorage.encryptString(value).toString('base64'),
    decrypt: (value) => safeStorage.decryptString(Buffer.from(value, 'base64'))
  });
  templateCompilation = new TemplateCompilationQueue(templates, providers, (active) => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('templates.compilation.changed.v1', active);
  });
  analysis = new AnalysisService(databasePath, providers, imageCache, async () => (await appSettings.get()).locale, (assetId) => {
    const asset = catalog.resolveAssetFile(assetId);
    return asset ? `${asset.modifiedAt}:${asset.sizeBytes}` : undefined;
  }, (assetId) => {
    const path = catalog.resolveAssetFile(assetId)?.path;
    return path && identifyMediaFormat(path)?.kind === 'video' ? path : undefined;
  }, (assetId) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) window.webContents.send('video.analysis.changed', assetId);
    }
  });
  let countRefresh = Promise.resolve();
  generation = new GenerationService(
    databasePath,
    join(libraryDirectory, 'generated'),
    providers,
    { getOrCreate: async (assetId, variant, source, priority, signal) => {
      signal?.throwIfAborted();
      const developed = await photoDevelopMedia?.getPublished(assetId, 'full');
      signal?.throwIfAborted();
      if (!developed) return imageCache.getOrCreate(assetId, variant, source, priority, signal);
      const version = await stat(developed);
      return imageCache.getOrCreate(assetId, variant, {
        path: developed, modifiedAt: version.mtimeMs, sizeBytes: version.size
      }, priority, signal);
    } },
    catalog,
    undefined,
    undefined,
    (assetId, resultId) => {
      const notify = () => {
        for (const window of BrowserWindow.getAllWindows()) window.webContents.send('generation.results.changed.v1', assetId);
      };
      if (!resultId) { notify(); return; }
      countRefresh = countRefresh.then(() => refreshGenerationFamilyCounts(databasePath, resultId)).catch((error) => {
        console.error('Failed to refresh generation family counts', error);
      });
      void countRefresh.then(notify);
    },
    (assetId, snapshot, signal) => preparePhotoDevelopBackground(catalog, imageFiles, assetId, snapshot, signal)
  );
  catalogWatcher.watchFolders(catalog.listFolderPaths());
  folderVerificationTimer = setInterval(() => {
    if (!shuttingDown) catalogWatcher.verifyNextRoot();
  }, 180_000);
  folderVerificationTimer.unref();
  enterStartupStage('恢复中断的文件操作');
  const trashPurges = await generation.recoverInterruptedTrashPurges();
  const recoveredFileOperations = await fileOperations.recoverInterruptedOperations(async (change) => {
    await generation.relocatePortableResults(
      change.assetId, change.previousPath, change.path, change.previousFileName, change.fileName
    );
  });
  const generationWrites = await generation.recoverInterruptedWrites();
  for (const taskId of tasks.uncertainGenerationTaskIds()) {
    const committed = await generation.findCommittedTaskResult(taskId);
    if (committed) tasks.recoverCommittedGeneration(taskId, committed);
  }
  startupRecovery = {
    trashPurges,
    fileOperations: recoveredFileOperations,
    generationWrites,
    automaticBackup: { status: 'pending' as AutomaticBackupStatus }
  };
  libraryIntegrity = new LibraryIntegrityService(databasePath, join(libraryDirectory, 'generated'));
  exportService = new ExportService(databasePath, generation);
  exportPresets = new ExportPresetService(databasePath);
  enterStartupStage('完成数据库迁移');
  await migration.complete(APPLICATION_SCHEMA_VERSION, migrationCheckpoint);
  taskRunner = new TaskRunner(tasks, analysis, generation, {
    export: async (rawPayload, signal, taskId) => {
      signal?.throwIfAborted();
      const payload = exportTaskPayloadSchema.parse(rawPayload);
      const started = performance.now();
      const report = await exportService.exportToDirectory(
        payload.resultIds,
        payload.destinationDirectory,
        payload.preset,
        signal,
        taskId,
        (progress) => tasks.reportExportProgress(taskId, progress),
        async (paths) => {
          const roots = await catalog.synchronizeExportedFiles(paths, (file, info) => catalogWatcher.noteIndexedExport(file, info));
          for (const root of roots) await notifyCatalogSynchronization(root);
        }
      ).finally(() => recordPerformanceElapsed('export-run', started));
      signal?.throwIfAborted();
      return report;
    }
  }, new AgentProcessor({ catalog: { listAssets: catalog.listAssets.bind(catalog), updateMetadata: catalog.updateMetadata.bind(catalog), updateTags: catalog.updateTags.bind(catalog), removeFromCatalog: (input) => fileOperations.removeFromCatalog(input) }, files: { move: (input) => fileOperations.move(input) }, generation, providers }));
  enterStartupStage('初始化 Agent');
  const agentVision = new AgentVision(providers, imageCache, generation);
  videoProjects = new VideoProjects(join(libraryDirectory, 'video-projects'), (id) => catalog.resolveAssetFile(id)?.path ?? null,
    join(app.getPath('userData'), 'settings', 'video-project-directory'));
  autoFilms = new AutoFilms(catalog, videoProjects, agentVision, analysis);
  externalFilms = new ExternalFilms(autoFilms);
  localImages = new LocalImageAnalysis(imageCache);
  catalogGrouping = new CatalogGroupingService(join(libraryDirectory, 'grouping-cache.sqlite'),
    (input) => fileWorkflows.page({ ...input, mergeRawPairs: !input.assetIds }),
    (id) => imageFiles.captureForGrouping(id),
    (ids) => catalog.listRawSourceIds(ids).map((id, index) => {
      if (id === ids[index]) return null;
      const asset = catalog.resolveAssetFile(id);
      return asset ? { id, sizeBytes: asset.sizeBytes, modifiedAt: asset.modifiedAt } : null;
    }),
    async (id, signal) => (await localImages.inspect([id], signal)).items[0]?.hash);

  const agentChanged = () => { for (const window of BrowserWindow.getAllWindows()) window.webContents.send('catalog.changed.v1'); };
  const agentTools = [...createAgentTools({
    catalog, providers, analysis, generation, files: fileOperations, tasks, localImages, templates,
    inspect: (input, signal) => agentVision.inspect(input, signal),
    wake: () => taskRunner.wake(),
    changed: agentChanged
  }), ...createAgentAppTools({ catalog, generation, files: fileOperations, workflows: fileWorkflows, tasks, wake: () => taskRunner.wake(), changed: agentChanged }),
  ...createAgentProgramTools({ catalog, generation, files: fileOperations, tasks, templates, providers, imageCache, exportPresets, settings: appSettings,
    wake: () => taskRunner.wake(), cancelTask: (id) => taskRunner.cancel(id), changed: agentChanged,
    watchFolders: () => catalogWatcher.watchFolders(catalog.listFolderPaths()), diagnostics: createDiagnosticSnapshot,
    relocate: relocatePortableAfterFileOperation,
    settingsChanged: async () => {
      const settings = await appSettings.get();
      appLocale = settings.locale;
      buildApplicationMenu();
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send('app.developer-mode.changed.v1', settings.developerMode);
      await imageCache.setMaxBytes(settings.cacheMaxBytes);
    }
  })].map((tool) => {
    if (!['files.move', 'files.rename', 'files.rename-many', 'files.undo'].includes(tool.name)) return tool;
    const execute = tool.execute;
    return { ...tool, execute: async (args: unknown, context: Parameters<typeof execute>[1]) => {
      const ids = tool.name === 'files.undo' ? fileOperations.getUndoAssetIds(String((args as { operationId: string }).operationId)) : context.session.assetIds;
      const before = new Map(ids.map((id) => [id, catalog.resolveAssetFile(id)]));
      try { return await execute(args, context); }
      finally {
        for (const [id, previous] of before) await relocatePortableAfterFileOperation(id, previous);
        agentChanged();
      }
    } };
  });
  agentRuntime = new AgentRuntime(new AgentStore(databasePath), new ProviderAgentModel(providers), agentTools, (id) => { const task = tasks.find(id); if (task && !['completed', 'failed', 'canceled'].includes(task.status)) { tasks.cancel(id); taskRunner.cancel(id); } });
  agentMcp = new AgentMcpServer(agentRuntime, async (session, kind, id) => {
    const allowed = kind === 'original' ? session.assetIds.includes(id) : session.assetIds.some((assetId) => generation.list(assetId).some((r) => r.id === id));
    if (!allowed) throw new Error('图片超出会话范围');
    return agentVision.preview(id, kind);
  }, async () => {
    const window = BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed() && !candidate.webContents.isLoading());
    if (!window) return { available: false, reason: 'WINDOW_NOT_READY' };
    return window.webContents.executeJavaScript(galleryInspectionScript);
  });
  void databaseBackup.createAutomatic(join(libraryDirectory, 'backups'))
    .then((result) => {
      startupRecovery.automaticBackup.status = classifyAutomaticBackupResult(result);
    })
    .catch(() => {
      startupRecovery.automaticBackup.status = classifyAutomaticBackupFailure();
    });
  const scheduleContentHashPass = (delayMs = 2_000) => {
    if (shuttingDown) return;
    contentHashTimer = setTimeout(async () => {
      if (shuttingDown) return;
      const otherFileWorkActive = backgroundFileTasks.list().some((task) => task.status === 'running' && task.id !== contentHashTaskId);
      const active = tasks.hasActiveTasks() || otherFileWorkActive || !maintenanceIdle();
      let nextDelay = active ? 30_000 : 60_000;
      if (!active && !contentHashPassRunning) {
        contentHashPassRunning = true;
        contentHashPass = (async () => {
          try {
            const result = await catalog.indexPendingContentHashes(
              32, 256 * 1024 * 1024,
              () => !shuttingDown && maintenanceIdle() && !tasks.hasActiveTasks()
                && !backgroundFileTasks.list().some((task) => task.status === 'running' && task.id !== contentHashTaskId),
              64 * 1024 * 1024
            );
            if (result.remaining > 0 || contentHashTaskId) {
              contentHashTaskId ??= backgroundFileTasks.start('文件指纹索引');
              contentHashProcessed += result.indexed;
              backgroundFileTasks.update(contentHashTaskId, contentHashProcessed, contentHashProcessed + result.remaining);
              if (result.remaining === 0) {
                backgroundFileTasks.finish(contentHashTaskId);
                contentHashTaskId = null;
              }
            }
            nextDelay = result.remaining === 0 ? 5 * 60_000 : result.indexed > 0 ? 2_000 : 30_000;
          } catch (error) {
            if (contentHashTaskId) backgroundFileTasks.finish(contentHashTaskId, error);
            contentHashTaskId = null;
            // Hash indexing is opportunistic and must never block normal catalog work.
          } finally {
            contentHashPassRunning = false;
          }
        })();
        await contentHashPass;
        contentHashPass = undefined;
      }
      scheduleContentHashPass(nextDelay);
    }, delayMs);
    contentHashTimer.unref();
  };
  scheduleContentHashPass(60_000);

  enterStartupStage('注册图片协议');
  const activePreviewRequests = new Map<string, AbortController>();
  const canceledPreviewRequests = new Map<string, number>();
  const validPreviewRequestId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id);
  ipcMain.on('image.preview.cancel.v1', (_event, id: unknown) => {
    if (!validPreviewRequestId(id)) return;
    const active = activePreviewRequests.get(id);
    if (active) { active.abort(); return; }
    const now = Date.now();
    canceledPreviewRequests.set(id, now);
    for (const [key, at] of canceledPreviewRequests) {
      if (now - at > 5_000) canceledPreviewRequests.delete(key);
    }
    while (canceledPreviewRequests.size > 1_024) canceledPreviewRequests.delete(canceledPreviewRequests.keys().next().value!);
  });
  protocol.handle('photoasset', async (request) => {
    if (shuttingDown) return new Response('Shutting down', { status: 503 });
    const url = new URL(request.url);
    if (!['thumbnail', 'medium', 'preview', 'original', 'temporary', 'temporary-thumbnail'].includes(url.host)) {
      return new Response('Not found', { status: 404 });
    }
    const assetId = url.pathname.slice(1);
    if (url.host === 'temporary-thumbnail') traceCrash(`thumbnail-start ${assetId}`);
    if (!/^[0-9a-f-]{20,40}$/i.test(assetId)) return new Response('Invalid asset', { status: 400 });
    const requestId = url.searchParams.get('requestId');
    const controller = validPreviewRequestId(requestId) ? new AbortController() : null;
    if (controller && requestId) {
      activePreviewRequests.set(requestId, controller);
      if (canceledPreviewRequests.delete(requestId) || request.signal.aborted) controller.abort();
    }
    const onAbort = () => controller?.abort();
    if (controller) request.signal.addEventListener('abort', onAbort, { once: true });
    const signal = controller?.signal ?? request.signal;

    try {
      if (url.searchParams.has('develop')) {
        const file = await photoDevelopMedia?.getPublished(assetId, 'preview', url.searchParams.get('priority') === 'visible' ? 'visible' : 'background', url.searchParams.get('source') === 'displayed');
        if (file) {
          if (url.host === 'thumbnail' || url.host === 'temporary-thumbnail' || url.host === 'medium') {
            const version = await stat(file);
            const reduced = await imageCache.getOrCreate(assetId, url.host === 'medium' ? 'medium' : 'thumbnail',
              { path: file, modifiedAt: version.mtimeMs, sizeBytes: version.size }, undefined, signal);
            if (reduced) return net.fetch(pathToFileURL(reduced).toString());
          }
          return net.fetch(pathToFileURL(file).toString());
        }
      }
      if (url.host === 'original' || url.host === 'temporary' || url.host === 'temporary-thumbnail') {
        const source = imageFiles.resolve(assetId);
        if (!source) return new Response('Not found', { status: 404 });
        if (url.host !== 'temporary-thumbnail' && isDirectPreviewImage(source)) return net.fetch(pathToFileURL(source).toString());
        if (url.host === 'original') return new Response('Original decoding unavailable', { status: 415 });
        const metadata = await stat(source);
        const preview = await imageCache.getOrCreate(assetId, url.host === 'temporary-thumbnail' ? 'thumbnail' : 'preview', { path: source, modifiedAt: metadata.mtimeMs, sizeBytes: metadata.size }, url.searchParams.get('priority') === 'visible' ? 'visible' : undefined, signal);
        if (url.host === 'temporary-thumbnail') traceCrash(`thumbnail-done ${assetId}`);
        return preview ? net.fetch(pathToFileURL(preview).toString()) : new Response('Preview unavailable', { status: 422 });
      }
      const imagePath = await imageCache.getOrCreate(assetId, url.host as ImageVariant, undefined, url.searchParams.get('priority') === 'visible' ? 'visible' : undefined, signal);
      if (!imagePath) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(imagePath).toString());
    } catch {
      return new Response('Preview unavailable', { status: 422 });
    } finally {
      if (controller) request.signal.removeEventListener('abort', onAbort);
      if (requestId && activePreviewRequests.get(requestId) === controller) activePreviewRequests.delete(requestId);
    }
  });

  protocol.handle('photoresult', (request) => {
    const url = new URL(request.url);
    if (url.host !== 'result') return new Response('Not found', { status: 404 });
    const resultId = url.pathname.slice(1);
    if (!/^[0-9a-f-]{36}$/i.test(resultId)) return new Response('Invalid result', { status: 400 });
    const resultPath = generation.resolveResultFile(resultId);
    if (!resultPath) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(resultPath).toString());
  });

  protocol.handle('photovideo', (request) => {
    if (shuttingDown) return new Response('Shutting down', { status: 503 });
    try {
      const url = new URL(request.url);
      if (!['temporary', 'asset', 'project', 'poster', 'music'].includes(url.host)) return new Response('Not found', { status: 404 });
      const assetId = url.pathname.slice(1);
      if (!/^[0-9a-f-]{20,40}$/i.test(assetId)) return new Response('Invalid asset', { status: 400 });
      const isProjectMedia = ['project', 'poster', 'music'].includes(url.host);
      if (isProjectMedia && !videoProjectId.safeParse(assetId).success) return new Response('Invalid project media', { status: 400 });
      let source: string | null;
      try {
        source = url.host === 'asset' ? catalog.resolveAssetFile(assetId)?.path ?? null
          : url.host === 'temporary' ? imageFiles.resolve(assetId)
            : url.host === 'music' ? videoProjects.resource('music', assetId) : videoProjects.outputFile(assetId, url.host === 'poster');
      } catch { return new Response('Not found', { status: 404 }); }
      if (!source || (!isProjectMedia && identifyMediaFormat(source)?.kind !== 'video')) return new Response('Not found', { status: 404 });
      let size: number;
      try { size = statSync(source).size; } catch { return new Response('Not found', { status: 404 }); }
      const extension = extname(source).toLowerCase();
      const contentTypes: Record<string, string> = { '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/x-m4v',
        '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.aac': 'audio/aac' };
      const contentType = contentTypes[extension] ?? 'video/mp4';
      const headers = new Headers({ 'Accept-Ranges': 'bytes', 'Content-Type': contentType });
      const origin = request.headers.get('origin');
      const rendererUrl = process.env.ELECTRON_RENDERER_URL;
      if (origin && url.host === 'asset' && (origin === 'null' || rendererUrl && origin === new URL(rendererUrl).origin)) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Vary', 'Origin');
      }
      const range = request.headers.get('range');
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/u.exec(range.trim());
        if (!match || size === 0) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' } });
        const suffixLength = match[1] === '' ? Number(match[2]) : 0;
        const start = match[1] === '' ? Math.max(0, size - suffixLength) : Number(match[1]);
        const end = match[2] === '' || match[1] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
          return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' } });
        }
        const stream = createReadStream(source, { start, end });
        const abort = () => stream.destroy(new Error('Video request aborted'));
        request.signal.addEventListener('abort', abort, { once: true });
        stream.once('close', () => request.signal.removeEventListener('abort', abort));
        headers.set('Content-Length', String(end - start + 1));
        headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
        return new Response(Readable.toWeb(stream) as ReadableStream, { status: 206, headers });
      }
      headers.set('Content-Length', String(size));
      if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
      const stream = createReadStream(source);
      const abort = () => stream.destroy(new Error('Video request aborted'));
      request.signal.addEventListener('abort', abort, { once: true });
      stream.once('close', () => request.signal.removeEventListener('abort', abort));
      return new Response(Readable.toWeb(stream) as ReadableStream, { status: 200, headers });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ERR_INVALID_STATE') {
        return new Response('Catalog unavailable', { status: 503 });
      }
      console.error('[video] failed to resolve video source', error);
      return new Response('Video unavailable', { status: 500 });
    }
  });

  enterStartupStage('注册应用接口');
  registerIpc(databasePath);
  taskRunner.start();
  startupReady = true;
  enterStartupStage('打开主窗口');
  showMainWindow();
  enterStartupStage('主窗口已创建');
  buildApplicationMenu();
  const startupPaths = [...pendingOpenPaths, ...process.argv.filter((arg) => isAbsolute(arg) && isSupportedBrowseMedia(arg))];
  pendingOpenPaths = [];
  if (startupPaths.length) void openImagePaths([...new Set(startupPaths)]).catch(reportOpenFailure);
}).catch((error: unknown) => {
  console.error('[startup] failed to open library', error);
  const logPath = join(app.getPath('userData'), 'logs', 'startup-failure.log');
  const logged = writeStartupFailureLog(logPath, startupStage, error);
  const failure = createStartupFailureDialog(error, startupStage, logged ? logPath : undefined);
  dialog.showErrorBox(failure.title, failure.content);
  app.exit(1);
});

app.on('window-all-closed', () => {
  // A dev window depends on a live Vite server. Do not leave an invisible
  // Electron process holding the lock after closing that development session.
  if (process.platform !== 'darwin' || process.env.ELECTRON_RENDERER_URL) app.quit();
});

app.on('before-quit', (event) => {
  traceCrash('before-quit');
  if (shutdownFinished || !hasLock) return;
  event.preventDefault();
  if (shutdownStarted) return;
  if (videoExportWindows.size || autoFilms?.progress.active || videoProjects?.moving || videoProjects?.rendering.size) {
    showVideoExportCloseNotice(videoProjects?.moving);
    return;
  }
  shutdownStarted = true;
  shuttingDown = true;
  traceCrash('shutdown-start');
  // Bound the entire shutdown, including watcher and database cleanup failures.
  const deadline = setTimeout(() => {
    console.error('[shutdown] cleanup timed out; terminating process');
    process.exit(0);
  }, 10_000);
  void (async () => {
    try {
      if (contentHashTimer) clearTimeout(contentHashTimer);
      catalogGrouping?.close();
      traceCrash('watcher-stop-start');
      clearInterval(folderVerificationTimer);
      clearTimeout(watchedDimensionIndexTimer);
      clearTimeout(watchedNavigationTimer);
      catalogWatcher?.stop();
      traceCrash('watcher-stop-done');
      const result = await settleBeforeShutdown([
        ...(catalogImportWorker ? [catalogImportWorker.terminate()] : []),
        ...(workspace ? [workspace.flush()] : []),
        ...(photoDevelopMedia ? [photoDevelopMedia.close()] : []),
        ...(imageCache ? [imageCache.stop().then(() => traceCrash('image-cache-stopped'))] : []),
        ...(imageFiles ? [imageFiles.close()] : []),
        ...(xmpMetadata ? [xmpMetadata.close()] : []),
        ...(fileWorkflows ? [fileWorkflows.stop()] : []),
        ...(templateCompilation ? [templateCompilation.stop()] : []),
        ...(taskRunner ? [taskRunner.stop()] : []),
        ...(agentRuntime ? [agentRuntime.stop()] : []),
        ...(agentMcp ? [agentMcp.stop()] : []),
        ...(externalFilms ? [externalFilms.stop()] : []),
        ...(contentHashPass ? [contentHashPass] : [])
      ], 9_000);
      traceCrash(`services-stop-${result}`);
      if (result === 'timed-out') {
        console.error('[shutdown] service stop timed out; terminating process');
        process.exit(0);
        return;
      }
      for (const [name, service] of Object.entries({ agentRuntime, workspace, generation, exportService, exportPresets, analysis, templates, tasks, fileOperations, catalog })) {
        try {
          traceCrash(`close-${name}-start`);
          service?.close();
          traceCrash(`close-${name}-done`);
        } catch (error) {
          console.error('[shutdown] failed to close service', error);
          traceCrash(`close-${name}-error`);
        }
      }
      temporaryMediaIndex.close();
      traceCrash('temporary-index-close-done');
    } catch (error) {
      console.error('[shutdown] cleanup failed', error);
    } finally {
      shutdownFinished = true;
      clearTimeout(deadline);
      // Quick Look promises must settle before Electron disposes the V8 isolate.
      // A forced process.exit() alone also runs native teardown and is not a fix.
      traceCrash('app-quit');
      app.quit();
    }
  })();
});

// electron-vite terminates its child on restart / Ctrl+C. Use the same cleanup.
process.on('SIGTERM', () => app.quit());
process.on('SIGINT', () => app.quit());
