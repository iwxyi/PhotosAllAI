import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { CatalogAsset, CatalogImportProgress, DesktopApi, MenuCommand } from '@photoallisai/contracts';

const api: DesktopApi = {
  openPhotoDevelop: (assetId) => ipcRenderer.invoke('photo-develop.open.v1', assetId),
  getPhotoArtwork: (id) => ipcRenderer.invoke('photo-develop.artwork.get.v1', id),
  savePhotoArtwork: (request) => ipcRenderer.invoke('photo-develop.artwork.save.v1', request),
  savePhotoDevelop: (request) => ipcRenderer.invoke('photo-develop.save.v1', request),
  flushPhotoDevelop: () => ipcRenderer.invoke('photo-develop.flush.v1'),
  previewPhotoDevelop: (request) => ipcRenderer.invoke('photo-develop.preview.v1', request),
  warmPhotoDevelop: (sessionId, assetId) => ipcRenderer.invoke('photo-develop.warm.v1', sessionId, assetId),
  exportPhotoDevelop: (request) => ipcRenderer.invoke('photo-develop.export.v1', request),
  compositePhotoDevelop: (request) => ipcRenderer.invoke('photo-develop.composite.v1', request),
  generatePhotoDevelopBackground: (request) => ipcRenderer.invoke('photo-develop.generate-background.v1', request),
  editPhotoDevelopSelection: (input) => ipcRenderer.invoke('photo-develop.selection.v1', input),
  getPhotoDevelopMarks: (assetIds) => ipcRenderer.invoke('photo-develop.marks.v1', assetIds),
  onPhotoDevelopChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, ids: string[], refresh: boolean) => listener(ids, refresh);
    ipcRenderer.on('photo-develop.changed.v1', handler);
    return () => ipcRenderer.removeListener('photo-develop.changed.v1', handler);
  },
  closePhotoDevelop: (sessionId) => ipcRenderer.invoke('photo-develop.close.v1', sessionId),
  onVideoAnalysisChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, assetId: string) => listener(assetId);
    ipcRenderer.on('video.analysis.changed', handler);
    return () => ipcRenderer.removeListener('video.analysis.changed', handler);
  },
  listVideoHighlights: (assetId) => ipcRenderer.invoke('video.highlights.list', assetId),
  editVideoHighlight: (input) => ipcRenderer.invoke('video.highlights.edit', input),
  listVideoProjects: () => ipcRenderer.invoke('video.projects.list'),
  getVideoProjectDirectory: () => ipcRenderer.invoke('video.projects.directory'),
  chooseVideoProjectDirectory: () => ipcRenderer.invoke('video.projects.choose-directory'),
  openSourceVideoProject: (input) => ipcRenderer.invoke('video.projects.open-source', input),
  createVideoProject: (input) => ipcRenderer.invoke('video.projects.create', input),
  saveVideoProject: (input) => ipcRenderer.invoke('video.projects.save', input),
  deleteVideoProject: (id) => ipcRenderer.invoke('video.projects.delete', id),
  renderAutoFilm: (id) => ipcRenderer.invoke('video.projects.render', id),
  startAutoFilms: (input) => ipcRenderer.invoke('video.projects.auto-start', input),
  copyAutoFilmHandoff: (input) => ipcRenderer.invoke('video.projects.auto-handoff', input),
  getAutoFilmProgress: () => ipcRenderer.invoke('video.projects.auto-progress'),
  importVideoProjectResource: (kind) => ipcRenderer.invoke('video.projects.resource', kind),
  exportVideoEdit: (input) => ipcRenderer.invoke('video.edit.export.v1', input) as ReturnType<DesktopApi['exportVideoEdit']>,
  videoFilmAvailable: () => ipcRenderer.invoke('video.edit.film-available.v1'),
  videoFilmLut: () => ipcRenderer.invoke('video.edit.film-lut.v1'),
  restoreVideoEdit: (input) => ipcRenderer.invoke('video.edit.restore.v1', input) as ReturnType<DesktopApi['restoreVideoEdit']>,
  getCacheActivity: () => ipcRenderer.invoke('cache.activity.v1') as ReturnType<DesktopApi['getCacheActivity']>,
  cancelPreviewRequest: (requestId) => ipcRenderer.send('image.preview.cancel.v1', requestId),
  createAgentSession: (input) => ipcRenderer.invoke('agent.sessions.create.v1', input),
  getMcpStatus: () => ipcRenderer.invoke('agent.mcp.status.v1'),
  setMcpEnabled: (enabled) => ipcRenderer.invoke('agent.mcp.enable.v1', enabled),
  listAgentSessions: () => ipcRenderer.invoke('agent.sessions.list.v1'),
  getAgentSession: (id) => ipcRenderer.invoke('agent.sessions.get.v1', id),
  deleteAgentSession: (id) => ipcRenderer.invoke('agent.sessions.delete.v1', id),
  sendAgentMessage: (input) => ipcRenderer.invoke('agent.sessions.send.v1', input),
  controlAgentSession: (input) => ipcRenderer.invoke('agent.sessions.control.v1', input),
  getFileDetails: (id) => ipcRenderer.invoke('image.details.v1', id),
  getCatalogVideoDuration: (id) => ipcRenderer.invoke('catalog.assets.video-duration.v1', id),
  getGenerationResultDetails: (id) => ipcRenderer.invoke('generation.result.details.v1', id),
  getFileDetailsPage: (ids) => ipcRenderer.invoke('image.details.page.v1', ids),
  openAssetExternally: (id) => ipcRenderer.invoke('image.open-external.v1', id),
  linkImageDirectory: (id) => ipcRenderer.invoke('image.link-directory.v1', id),
  openImages: (paths) => ipcRenderer.invoke('image.open.v1', paths),
  takePendingOpenImages: () => ipcRenderer.invoke('image.pending.v1'),
  listTemporaryMediaPage: (input) => ipcRenderer.invoke('image.temporary.page.v1', input) as ReturnType<DesktopApi['listTemporaryMediaPage']>,
  onOpenImages: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, session: Parameters<typeof listener>[0]) => listener(session);
    ipcRenderer.on('image.opened.v1', handler);
    return () => ipcRenderer.removeListener('image.opened.v1', handler);
  },
  onOpenImagesProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, session: Parameters<typeof listener>[0]) => listener(session);
    ipcRenderer.on('image.open.progress.v1', handler);
    return () => ipcRenderer.removeListener('image.open.progress.v1', handler);
  },
  getDroppedFilePaths: (files) => files.map((file) => webUtils.getPathForFile(file)).filter(Boolean),
  getFileWorkflowConfig: () => ipcRenderer.invoke('file-workflow.config.get.v1') as ReturnType<DesktopApi['getFileWorkflowConfig']>,
  saveFileWorkflowConfig: (input) => ipcRenderer.invoke('file-workflow.config.save.v1', input) as ReturnType<DesktopApi['saveFileWorkflowConfig']>,
  previewFileWorkflow: (input) => ipcRenderer.invoke('file-workflow.preview.v1', input) as ReturnType<DesktopApi['previewFileWorkflow']>,
  onCatalogChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, updatedAssets?: CatalogAsset[], affectedRootId?: string, source?: 'watcher') => listener(updatedAssets, affectedRootId, source);
    ipcRenderer.on('catalog.changed.v1', handler);
    return () => ipcRenderer.removeListener('catalog.changed.v1', handler);
  },
  isCatalogEditLocked: (ids) => ipcRenderer.invoke('catalog.import-lock.status.v1', ids),
  onCatalogImportLockChanged: (listener) => {
    ipcRenderer.on('catalog.import-lock.changed.v1', listener);
    return () => ipcRenderer.removeListener('catalog.import-lock.changed.v1', listener);
  },
  onCatalogImportProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: CatalogImportProgress) => listener(progress);
    ipcRenderer.on('catalog.import.progress.v1', handler);
    return () => ipcRenderer.removeListener('catalog.import.progress.v1', handler);
  },
  onMenuCommand: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, command: MenuCommand) => listener(command);
    ipcRenderer.on('menu.command.v1', handler);
    return () => ipcRenderer.removeListener('menu.command.v1', handler);
  },
  updateMenuState: (state) => {
    ipcRenderer.send('menu.state.update.v1', state);
  },
  getAppInfo: () => ipcRenderer.invoke('app.info.v1') as ReturnType<DesktopApi['getAppInfo']>,
  getAppSettings: () => ipcRenderer.invoke('app.settings.get.v1') as ReturnType<DesktopApi['getAppSettings']>,
  saveAppSettings: (input) => ipcRenderer.invoke('app.settings.save.v1', input) as ReturnType<DesktopApi['saveAppSettings']>,
  onDeveloperModeChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, enabled: boolean) => listener(enabled);
    ipcRenderer.on('app.developer-mode.changed.v1', handler);
    return () => ipcRenderer.removeListener('app.developer-mode.changed.v1', handler);
  },
  getDiagnosticSnapshot: () => ipcRenderer.invoke('app.diagnostics.v1') as ReturnType<DesktopApi['getDiagnosticSnapshot']>,
  exportDiagnosticSnapshot: () => ipcRenderer.invoke('app.diagnostics.export.v1') as ReturnType<DesktopApi['exportDiagnosticSnapshot']>,
  runLibraryIntegrityCheck: () => ipcRenderer.invoke('app.integrity.scan.v1') as ReturnType<DesktopApi['runLibraryIntegrityCheck']>,
  backupDatabase: () => ipcRenderer.invoke('app.database.backup.v1') as ReturnType<DesktopApi['backupDatabase']>,
  backupLibrary: () => ipcRenderer.invoke('app.library.backup.v1') as ReturnType<DesktopApi['backupLibrary']>,
  verifyLibraryBackup: () => ipcRenderer.invoke('app.library.backup.verify.v1') as ReturnType<DesktopApi['verifyLibraryBackup']>,
  restoreLibraryBackup: () => ipcRenderer.invoke('app.library.restore.v1') as ReturnType<DesktopApi['restoreLibraryBackup']>,
  getWorkspaceSession: () =>
    ipcRenderer.invoke('workspace.session.get.v1') as ReturnType<DesktopApi['getWorkspaceSession']>,
  saveWorkspaceSession: (session) =>
    ipcRenderer.invoke('workspace.session.save.v1', session) as ReturnType<DesktopApi['saveWorkspaceSession']>,
  listCatalogAssets: () =>
    ipcRenderer.invoke('catalog.assets.list.v1') as ReturnType<DesktopApi['listCatalogAssets']>,
  reportCatalogTiming: (sample) => ipcRenderer.send('catalog.performance.v1', sample),
  startCatalogGrouping: (id, input, mode, gap) => ipcRenderer.invoke('catalog.grouping.start.v1', id, input, mode, gap),
  resolveCatalogRawSources: (assetIds) => ipcRenderer.invoke('catalog.raw-sources.v1', assetIds),
  resolveCatalogPreviewCompanion: (assetId) => ipcRenderer.invoke('catalog.preview-companion.v1', assetId),
  readCatalogGrouping: (id, offset) => ipcRenderer.invoke('catalog.grouping.page.v1', id, offset),
  catalogGroupingProgress: (id) => ipcRenderer.invoke('catalog.grouping.progress.v1', id),
  cancelCatalogGrouping: (id) => ipcRenderer.invoke('catalog.grouping.cancel.v1', id),
  resolveCatalogAssetCount: (token, diagnosticId) =>
    ipcRenderer.invoke('catalog.assets.count.v1', token, diagnosticId) as ReturnType<DesktopApi['resolveCatalogAssetCount']>,
  listCatalogAssetPage: (input, diagnosticId, previewWorkflow) =>
    ipcRenderer.invoke('catalog.assets.page.v1', input, diagnosticId, previewWorkflow) as ReturnType<DesktopApi['listCatalogAssetPage']>,
  listCatalogFolders: (input) =>
    ipcRenderer.invoke('catalog.folders.list.v1', input) as ReturnType<DesktopApi['listCatalogFolders']>,
  onCatalogFoldersRelocated: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, relocations: Array<[string, string]>) => listener(relocations);
    ipcRenderer.on('catalog.folders.relocated.v1', handler);
    return () => ipcRenderer.removeListener('catalog.folders.relocated.v1', handler);
  },
  onCatalogFolderNavigationChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('catalog.folders.navigation.changed.v1', handler);
    return () => ipcRenderer.removeListener('catalog.folders.navigation.changed.v1', handler);
  },
  listCatalogFolderNavigation: (input) =>
    ipcRenderer.invoke('catalog.folders.navigation.v1', input) as ReturnType<DesktopApi['listCatalogFolderNavigation']>,
  listCatalogTags: () =>
    ipcRenderer.invoke('catalog.tags.list.v1') as ReturnType<DesktopApi['listCatalogTags']>,
  listCatalogTagChoices: () =>
    ipcRenderer.invoke('catalog.tags.choices.v1') as ReturnType<DesktopApi['listCatalogTagChoices']>,
  deleteCatalogTag: (tagId) =>
    ipcRenderer.invoke('catalog.tags.delete.v1', tagId) as ReturnType<DesktopApi['deleteCatalogTag']>,
  listCatalogAlbums: () =>
    ipcRenderer.invoke('catalog.albums.list.v1') as ReturnType<DesktopApi['listCatalogAlbums']>,
  listCatalogSmartCollections: () =>
    ipcRenderer.invoke('catalog.smart-collections.list.v1') as ReturnType<DesktopApi['listCatalogSmartCollections']>,
  saveCatalogSmartCollection: (input) =>
    ipcRenderer.invoke('catalog.smart-collection.save.v1', input) as ReturnType<DesktopApi['saveCatalogSmartCollection']>,
  deleteCatalogSmartCollection: (id) =>
    ipcRenderer.invoke('catalog.smart-collection.delete.v1', id) as ReturnType<DesktopApi['deleteCatalogSmartCollection']>,
  saveCatalogAlbum: (input) =>
    ipcRenderer.invoke('catalog.album.save.v1', input) as ReturnType<DesktopApi['saveCatalogAlbum']>,
  deleteCatalogAlbum: (albumId) =>
    ipcRenderer.invoke('catalog.album.delete.v1', albumId) as ReturnType<DesktopApi['deleteCatalogAlbum']>,
  updateCatalogAlbumAssets: (input) =>
    ipcRenderer.invoke('catalog.album.assets.update.v1', input) as ReturnType<DesktopApi['updateCatalogAlbumAssets']>,
  updateCatalogMetadata: (input) =>
    ipcRenderer.invoke('catalog.metadata.update.v1', input) as ReturnType<DesktopApi['updateCatalogMetadata']>,
  syncCatalogXmp: (input) =>
    ipcRenderer.invoke('catalog.metadata.xmp.sync.v1', input) as ReturnType<DesktopApi['syncCatalogXmp']>,
  refreshCatalogCache: (input) =>
    ipcRenderer.invoke('catalog.cache.refresh.v1', input) as ReturnType<DesktopApi['refreshCatalogCache']>,
  chooseLightroomCatalog: () => ipcRenderer.invoke('lightroom.catalog.choose.v1') as ReturnType<DesktopApi['chooseLightroomCatalog']>,
  chooseLightroomTarget: () => ipcRenderer.invoke('lightroom.target.choose.v1') as ReturnType<DesktopApi['chooseLightroomTarget']>,
  previewLightroomImport: (input) => ipcRenderer.invoke('lightroom.import.preview.v1', input) as ReturnType<DesktopApi['previewLightroomImport']>,
  applyLightroomImport: (token) => ipcRenderer.invoke('lightroom.import.apply.v1', token) as ReturnType<DesktopApi['applyLightroomImport']>,
  listCatalogSocialLinks: (assetIds) =>
    ipcRenderer.invoke('catalog.social-links.list.v1', assetIds) as ReturnType<DesktopApi['listCatalogSocialLinks']>,
  onCatalogSocialLinksChanged: (listener) => {
    const channel = 'catalog.social-links.changed.v1';
    const handler = () => listener();
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
  updateCatalogSocialLink: (input) =>
    ipcRenderer.invoke('catalog.social-links.update.v1', input) as ReturnType<DesktopApi['updateCatalogSocialLink']>,
  updateCatalogTags: (input) =>
    ipcRenderer.invoke('catalog.tags.update.v1', input) as ReturnType<DesktopApi['updateCatalogTags']>,
  moveCatalogAssets: (input) =>
    ipcRenderer.invoke('catalog.assets.move.v1', input) as ReturnType<DesktopApi['moveCatalogAssets']>,
  copyCatalogAssets: (input) =>
    ipcRenderer.invoke('catalog.assets.copy.v1', input) as ReturnType<DesktopApi['copyCatalogAssets']>,
  actOnDisplayedFile: (item, action) => ipcRenderer.invoke('catalog.files.displayed-action.v1', item, action),
  copyDisplayedFiles: (input) =>
    ipcRenderer.invoke('catalog.files.clipboard.v1', input) as ReturnType<DesktopApi['copyDisplayedFiles']>,
  copyDisplayedImage: (input) =>
    ipcRenderer.invoke('catalog.image.clipboard.v1', input) as ReturnType<DesktopApi['copyDisplayedImage']>,
  importExternalMedia: (input) =>
    ipcRenderer.invoke('catalog.media.import.v1', input) as ReturnType<DesktopApi['importExternalMedia']>,
  pasteExternalMedia: (input) =>
    ipcRenderer.invoke('catalog.media.paste.v1', input) as ReturnType<DesktopApi['pasteExternalMedia']>,
  startDisplayedFilesDrag: (input, requestId) => ipcRenderer.send('catalog.files.drag.v1', input, requestId),
  canStartDisplayedFilesDrag: (input) => ipcRenderer.sendSync('catalog.files.drag.preflight.v1', input) === true,
  onDisplayedFilesDrag: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, requestId: string, paths: string[], preparing?: boolean) => listener(requestId, paths, preparing);
    ipcRenderer.on('catalog.files.drag.ready.v1', handler);
    return () => ipcRenderer.removeListener('catalog.files.drag.ready.v1', handler);
  },
  previewCatalogCompanions: (assetIds) =>
    ipcRenderer.invoke('catalog.assets.companions.v1', assetIds) as ReturnType<DesktopApi['previewCatalogCompanions']>,
  renameCatalogAsset: (input) =>
    ipcRenderer.invoke('catalog.asset.rename.v1', input) as ReturnType<DesktopApi['renameCatalogAsset']>,
  renameCatalogAssets: (input) =>
    ipcRenderer.invoke('catalog.assets.rename.v1', input) as ReturnType<DesktopApi['renameCatalogAssets']>,
  removeCatalogAssets: (input) =>
    ipcRenderer.invoke('catalog.assets.remove.v1', input) as ReturnType<DesktopApi['removeCatalogAssets']>,
  trashCatalogAssets: (input) =>
    ipcRenderer.invoke('catalog.assets.trash.v1', input) as ReturnType<DesktopApi['trashCatalogAssets']>,
  listFileOperationHistory: () =>
    ipcRenderer.invoke('files.operations.list.v1') as ReturnType<DesktopApi['listFileOperationHistory']>,
  listBackgroundFileTasks: () =>
    ipcRenderer.invoke('files.background.list.v1') as ReturnType<DesktopApi['listBackgroundFileTasks']>,
  setCatalogDimensionIndexPaused: (paused) =>
    ipcRenderer.invoke('catalog.dimension-index.pause.v1', paused) as ReturnType<DesktopApi['setCatalogDimensionIndexPaused']>,
  reportUserActivity: () => { ipcRenderer.send('app.user-activity.v1'); },
  undoFileOperation: (input) =>
    ipcRenderer.invoke('files.operations.undo.v1', input) as ReturnType<DesktopApi['undoFileOperation']>,
  importFolders: () =>
    ipcRenderer.invoke('catalog.folders.import.v1') as ReturnType<
      DesktopApi['importFolders']
    >,
  relinkCatalogFolder: (folderId) =>
    ipcRenderer.invoke('catalog.folder.relink.v1', folderId) as ReturnType<DesktopApi['relinkCatalogFolder']>,
  renameCatalogFolder: (input) =>
    ipcRenderer.invoke('catalog.folder.rename.v1', input) as ReturnType<DesktopApi['renameCatalogFolder']>,
  createCatalogFolder: (input) =>
    ipcRenderer.invoke('catalog.folder.create.v1', input) as ReturnType<DesktopApi['createCatalogFolder']>,
  moveCatalogFolder: (input) =>
    ipcRenderer.invoke('catalog.folder.move.v1', input) as ReturnType<DesktopApi['moveCatalogFolder']>,
  synchronizeCatalogFolder: (folderId) =>
    ipcRenderer.invoke('catalog.folder.synchronize.v1', folderId) as ReturnType<DesktopApi['synchronizeCatalogFolder']>,
  setActiveCatalogFolders: (folderIds) => { ipcRenderer.send('catalog.folders.active.v1', folderIds); },
  revealCatalogFolder: (folderId) =>
    ipcRenderer.invoke('catalog.folder.reveal.v1', folderId) as ReturnType<DesktopApi['revealCatalogFolder']>,
  unregisterCatalogFolder: (input) =>
    ipcRenderer.invoke('catalog.folder.unregister.v1', input) as ReturnType<DesktopApi['unregisterCatalogFolder']>,
  trashCatalogFolder: (folderId) =>
    ipcRenderer.invoke('catalog.folder.trash.v1', folderId) as ReturnType<DesktopApi['trashCatalogFolder']>,
  revealCatalogAsset: (assetId) =>
    ipcRenderer.invoke('catalog.asset.reveal.v1', assetId) as ReturnType<DesktopApi['revealCatalogAsset']>,
  listProviderProfiles: () =>
    ipcRenderer.invoke('providers.list.v1') as ReturnType<DesktopApi['listProviderProfiles']>,
  saveProviderProfile: (input) =>
    ipcRenderer.invoke('providers.save.v1', input) as ReturnType<DesktopApi['saveProviderProfile']>,
  deleteProviderProfile: (profileId) =>
    ipcRenderer.invoke('providers.delete.v1', profileId) as ReturnType<DesktopApi['deleteProviderProfile']>,
  testProviderConnection: (input) =>
    ipcRenderer.invoke('providers.test.v1', input) as ReturnType<DesktopApi['testProviderConnection']>,
  listTaskPage: (input) => ipcRenderer.invoke('tasks.page.v1', input) as ReturnType<DesktopApi['listTaskPage']>,
  listTaskGroupPage: (input) => ipcRenderer.invoke('tasks.groups.page.v1', input) as ReturnType<DesktopApi['listTaskGroupPage']>,
  listTaskGroupMembers: (input) => ipcRenderer.invoke('tasks.groups.members.v1', input) as ReturnType<DesktopApi['listTaskGroupMembers']>,
  listTaskBatch: (input) => ipcRenderer.invoke('tasks.batch.v1', input) as ReturnType<DesktopApi['listTaskBatch']>,
  getTask: (taskId) => ipcRenderer.invoke('tasks.get.v1', taskId) as ReturnType<DesktopApi['getTask']>,
  enqueueTask: (input) =>
    ipcRenderer.invoke('tasks.enqueue.v1', input) as ReturnType<DesktopApi['enqueueTask']>,
  cancelTask: (taskId) =>
    ipcRenderer.invoke('tasks.cancel.v1', taskId) as ReturnType<DesktopApi['cancelTask']>,
  deleteTasks: (input) => ipcRenderer.invoke('tasks.delete.v1', input) as ReturnType<DesktopApi['deleteTasks']>,
  clearTaskHistory: (input) => ipcRenderer.invoke('tasks.history.clear.v1', input) as ReturnType<DesktopApi['clearTaskHistory']>,
  actOnTaskBatch: (input) => ipcRenderer.invoke('tasks.batch.action.v1', input) as ReturnType<DesktopApi['actOnTaskBatch']>,
  pauseTask: (taskId) =>
    ipcRenderer.invoke('tasks.pause.v1', taskId) as ReturnType<DesktopApi['pauseTask']>,
  resumeTask: (taskId) =>
    ipcRenderer.invoke('tasks.resume.v1', taskId) as ReturnType<DesktopApi['resumeTask']>,
  retryTask: (taskId) =>
    ipcRenderer.invoke('tasks.retry.v1', taskId) as ReturnType<DesktopApi['retryTask']>,
  retryFailedTasks: () => ipcRenderer.invoke('tasks.retry-all-failed.v1') as ReturnType<DesktopApi['retryFailedTasks']>,
  moveQueuedTask: (input) =>
    ipcRenderer.invoke('tasks.move.v1', input) as ReturnType<DesktopApi['moveQueuedTask']>,
  retryFailedGenerationTasks: (input = {}) =>
    ipcRenderer.invoke('tasks.generation.retry-failed.v1', input) as ReturnType<DesktopApi['retryFailedGenerationTasks']>,
  updateQueuedGenerationTask: (input) =>
    ipcRenderer.invoke('tasks.generation.update.v1', input) as ReturnType<DesktopApi['updateQueuedGenerationTask']>,
  updateQueuedGenerationTasks: (input) =>
    ipcRenderer.invoke('tasks.generation.update-many.v1', input) as ReturnType<DesktopApi['updateQueuedGenerationTasks']>,
  resizeQueuedGenerationBatch: (input) =>
    ipcRenderer.invoke('tasks.generation.resize.v1', input) as ReturnType<DesktopApi['resizeQueuedGenerationBatch']>,
  listPromptTemplates: () =>
    ipcRenderer.invoke('templates.list.v1') as ReturnType<DesktopApi['listPromptTemplates']>,
  getPromptTemplate: (templateId) =>
    ipcRenderer.invoke('templates.get.v1', templateId) as ReturnType<DesktopApi['getPromptTemplate']>,
  planGenerationShots: (input) =>
    ipcRenderer.invoke('generation.shots.plan.v1', input) as ReturnType<DesktopApi['planGenerationShots']>,
  savePromptTemplate: (input) =>
    ipcRenderer.invoke('templates.save.v1', input) as ReturnType<DesktopApi['savePromptTemplate']>,
  archivePromptTemplate: (templateId) =>
    ipcRenderer.invoke('templates.archive.v1', templateId) as ReturnType<DesktopApi['archivePromptTemplate']>,
  resumeTemplateCompilation: () => ipcRenderer.invoke('templates.compile.resume.v1') as Promise<void>,
  retryTemplateCompilation: (templateId) => ipcRenderer.invoke('templates.compile.retry.v1', templateId) as Promise<void>,
  onTemplateCompilationChanged: (listener) => {
    const handler = (_event: unknown, active: Parameters<typeof listener>[0]) => listener(active);
    ipcRenderer.on('templates.compilation.changed.v1', handler);
    return () => ipcRenderer.removeListener('templates.compilation.changed.v1', handler);
  },
  editAnalysisText: (input) => ipcRenderer.invoke('analysis.text.edit.v1', input),
  listAnalysisRevisions: (assetId) =>
    ipcRenderer.invoke('analysis.list.v1', { assetId }) as ReturnType<DesktopApi['listAnalysisRevisions']>,
  listGenerationResults: (assetId) =>
    ipcRenderer.invoke('generation.results.list.v1', { assetId }) as ReturnType<DesktopApi['listGenerationResults']>,
  listGenerationFamily: (assetId) =>
    ipcRenderer.invoke('generation.family.list.v1', { assetId }) as ReturnType<DesktopApi['listGenerationFamily']>,
  listGenerationFamilyPage: (assetIds) =>
    ipcRenderer.invoke('generation.family.page.v1', assetIds) as ReturnType<DesktopApi['listGenerationFamilyPage']>,
  listGenerationCardSummaries: (assetIds) =>
    ipcRenderer.invoke('generation.cards.page.v1', assetIds) as ReturnType<DesktopApi['listGenerationCardSummaries']>,
  countGenerationFamilies: (assetIds) =>
    ipcRenderer.invoke('generation.family.counts.v1', assetIds) as ReturnType<DesktopApi['countGenerationFamilies']>,
  listGenerationResultsPage: (assetIds) =>
    ipcRenderer.invoke('generation.results.page.v1', assetIds) as ReturnType<DesktopApi['listGenerationResultsPage']>,
  onGenerationResultsChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, assetId: string) => listener(assetId);
    ipcRenderer.on('generation.results.changed.v1', handler);
    return () => ipcRenderer.removeListener('generation.results.changed.v1', handler);
  },
  listTrashedGenerationResults: (assetId) =>
    ipcRenderer.invoke('generation.results.trash.list.v1', { assetId }) as ReturnType<DesktopApi['listTrashedGenerationResults']>,
  trashGenerationResult: (input) =>
    ipcRenderer.invoke('generation.result.trash.v1', input) as ReturnType<DesktopApi['trashGenerationResult']>,
  restoreGenerationResult: (input) =>
    ipcRenderer.invoke('generation.result.restore.v1', input) as ReturnType<DesktopApi['restoreGenerationResult']>,
  getGenerationTrashSummary: () =>
    ipcRenderer.invoke('generation.trash.summary.v1') as ReturnType<DesktopApi['getGenerationTrashSummary']>,
  emptyGenerationTrash: () =>
    ipcRenderer.invoke('generation.trash.empty.v1') as ReturnType<DesktopApi['emptyGenerationTrash']>,
  updateGenerationResultReview: (input) =>
    ipcRenderer.invoke('generation.result.review.update.v1', input) as ReturnType<DesktopApi['updateGenerationResultReview']>,
  revealGenerationResult: (resultId) =>
    ipcRenderer.invoke('generation.result.reveal.v1', resultId) as ReturnType<DesktopApi['revealGenerationResult']>,
  exportGenerationResults: (input) =>
    ipcRenderer.invoke('generation.results.export.v1', input) as ReturnType<DesktopApi['exportGenerationResults']>,
  getExportTaskReport: (taskId) =>
    ipcRenderer.invoke('export.report.get.v1', taskId) as ReturnType<DesktopApi['getExportTaskReport']>,
  revealExportDestination: (taskId) =>
    ipcRenderer.invoke('export.destination.reveal.v1', taskId) as ReturnType<DesktopApi['revealExportDestination']>,
  listExportPresets: () => ipcRenderer.invoke('export.presets.list.v1') as ReturnType<DesktopApi['listExportPresets']>,
  saveExportPreset: (input) => ipcRenderer.invoke('export.presets.save.v1', input) as ReturnType<DesktopApi['saveExportPreset']>,
  deleteExportPreset: (presetId) => ipcRenderer.invoke('export.presets.delete.v1', presetId) as ReturnType<DesktopApi['deleteExportPreset']>
  , getImageCacheStats: () => ipcRenderer.invoke('cache.stats.get.v1') as ReturnType<DesktopApi['getImageCacheStats']>
  , pruneImageCache: (input) => ipcRenderer.invoke('cache.prune.v1', input) as ReturnType<DesktopApi['pruneImageCache']>
  , clearFolderImageCache: (folderId) => ipcRenderer.invoke('cache.folder.clear.v1', folderId) as ReturnType<DesktopApi['clearFolderImageCache']>
};

contextBridge.exposeInMainWorld('desktopApi', Object.freeze(api));
