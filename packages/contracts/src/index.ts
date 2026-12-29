import { factRecordSchema, templateRuleSchema } from './template-facts';
export * from './template-facts';
import { z } from 'zod';
import type { AgentSession, AgentSessionSummary, McpStatus } from './agent';
import type { FileWorkflowConfig, FileWorkflowScope } from './file-workflow';
export * from './file-workflow';
import { videoSpeedMinimum, videoSpeedMaximum, videoClipTiming } from './video-timing';
export * from './video-timing';
import { artworkLayersSchema, type ArtworkLayer } from './artwork';
export * from './artwork';

export const appInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.enum(['darwin', 'win32', 'linux'])
});

export type AppInfo = z.infer<typeof appInfoSchema>;

export const libraryIntegrityReportSchema = z.object({
  status: z.enum(['healthy', 'warning', 'error']),
  databaseStatus: z.enum(['ok', 'corrupt', 'unreadable']),
  activeGenerationResults: z.number().int().nonnegative(),
  trashedGenerationResults: z.number().int().nonnegative(),
  pendingGenerationWrites: z.number().int().nonnegative(),
  staleGenerationWriteIntents: z.number().int().nonnegative(),
  unsafeGenerationWriteIntents: z.number().int().nonnegative(),
  missingActiveFiles: z.number().int().nonnegative(),
  missingTrashFiles: z.number().int().nonnegative(),
  unsafeManagedPaths: z.number().int().nonnegative(),
  unsafeTrashPaths: z.number().int().nonnegative(),
  nonRegularFiles: z.number().int().nonnegative(),
  inaccessibleFiles: z.number().int().nonnegative(),
  unexpectedGeneratedFiles: z.number().int().nonnegative(),
  unexpectedTrashFiles: z.number().int().nonnegative(),
  checkedAt: z.number().int().nonnegative()
});
export type LibraryIntegrityReport = z.infer<typeof libraryIntegrityReportSchema>;

export const performanceSampleSchema = z.object({
  id: z.string().uuid(),
  phase: z.enum(['catalog-query', 'catalog-count', 'catalog-ipc', 'catalog-first-card', 'catalog-first-thumbnail', 'catalog-long-task',
    'analysis-provider', 'generation-provider', 'export-run', 'backup-snapshot']),
  elapsedMs: z.number().min(0).max(86_400_000),
  at: z.number().int().nonnegative()
});
export type PerformanceSample = z.infer<typeof performanceSampleSchema>;

export const diagnosticSnapshotSchema = z.object({
  appVersion: z.string(),
  platform: z.enum(['darwin', 'win32', 'linux']),
  catalog: z.object({ assets: z.number().int().nonnegative(), offline: z.number().int().nonnegative() }),
  catalogWatcher: z.object({
    watchedFolders: z.number().int().nonnegative(),
    activeWatchers: z.number().int().nonnegative(),
    watchFailures: z.number().int().nonnegative(),
    reconciliationFailures: z.number().int().nonnegative(),
    reconciling: z.boolean(),
    fullScans: z.number().int().nonnegative(),
    fullScanMsTotal: z.number().int().nonnegative()
  }),
  providers: z.object({ total: z.number().int().nonnegative(), enabled: z.number().int().nonnegative() }),
  backgroundFiles: z.object({ running: z.number().int().nonnegative() }),
  tasks: z.record(z.string(), z.number().int().nonnegative()),
  cache: z.object({
    files: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
    performance: z.object({
      activeDecodes: z.number().int().nonnegative(),
      pendingDecodes: z.number().int().nonnegative(),
      inFlightPreviews: z.number().int().nonnegative(),
      hits: z.number().int().nonnegative(),
      misses: z.number().int().nonnegative(),
      decodes: z.number().int().nonnegative(),
      abortedConsumers: z.number().int().nonnegative(),
      canceledQueued: z.number().int().nonnegative(),
      decodeMsTotal: z.number().nonnegative(),
      queueWaitMsTotal: z.number().nonnegative(),
      createMsTotal: z.number().nonnegative(),
      sourceStatMsTotal: z.number().nonnegative(),
      nativeDecodeMsTotal: z.number().nonnegative(),
      nativeReadMsTotal: z.number().nonnegative(),
      nativeResizeMsTotal: z.number().nonnegative(),
      externalDecodeMsTotal: z.number().nonnegative(),
      jpegEncodeMsTotal: z.number().nonnegative(),
      cacheWriteMsTotal: z.number().nonnegative(),
      cachePayloadWriteMsTotal: z.number().nonnegative(),
      cachePublishMsTotal: z.number().nonnegative(),
      cacheCleanupMsTotal: z.number().nonnegative()
      ,eventLoopDelayMaxMs: z.number().nonnegative(),
      eventLoopDelayMeanMs: z.number().nonnegative()
    }),
    raw: z.object({ nativeImage: z.boolean(), imageMagick: z.boolean(), sips: z.boolean() })
  }),
  startupRecovery: z.object({
    trashPurges: z.object({
      total: z.number().int().nonnegative(),
      recovered: z.number().int().nonnegative(),
      conflicts: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative()
    }),
    fileOperations: z.object({
      total: z.number().int().nonnegative(),
      resolved: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative()
    }),
    generationWrites: z.object({
      total: z.number().int().nonnegative(),
      recovered: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative()
    }),
    automaticBackup: z.object({
      status: z.enum(['pending', 'completed', 'skipped', 'failed'])
    })
  }),
  integrity: libraryIntegrityReportSchema,
  recentPerformance: z.array(performanceSampleSchema).max(64).optional()
});
export type DiagnosticSnapshot = z.infer<typeof diagnosticSnapshotSchema>;

export const cacheActivitySchema = z.object({
  thumbnailPending: z.number().int().nonnegative(),
  thumbnailCompleted: z.number().int().nonnegative(),
  activeDecodes: z.number().int().nonnegative(),
  pendingDecodes: z.number().int().nonnegative()
});
export type CacheActivity = z.infer<typeof cacheActivitySchema>;

export const diagnosticExportResultSchema = z.object({
  canceled: z.boolean(),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable()
});
export type DiagnosticExportResult = z.infer<typeof diagnosticExportResultSchema>;

export const databaseBackupResultSchema = z.object({
  canceled: z.boolean(),
  destinationPath: z.string().nullable(),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable()
});
export type DatabaseBackupResult = z.infer<typeof databaseBackupResultSchema>;
export const libraryBackupResultSchema = z.object({
  canceled: z.boolean(),
  databaseBytes: z.number().int().nonnegative(),
  generatedFiles: z.number().int().nonnegative(),
  generatedBytes: z.number().int().nonnegative(),
  manifestSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable()
});
export type LibraryBackupResult = z.infer<typeof libraryBackupResultSchema>;
export const libraryBackupVerificationResultSchema = z.object({
  canceled: z.boolean(),
  createdAt: z.string().datetime().nullable(),
  databaseBytes: z.number().int().nonnegative(),
  generatedFiles: z.number().int().nonnegative(),
  generatedBytes: z.number().int().nonnegative()
});
export type LibraryBackupVerificationResult = z.infer<typeof libraryBackupVerificationResultSchema>;
export const libraryRestoreResultSchema = z.object({
  canceled: z.boolean(),
  createdAt: z.string().datetime().nullable(),
  databaseBytes: z.number().int().nonnegative(),
  generatedFiles: z.number().int().nonnegative(),
  generatedBytes: z.number().int().nonnegative()
});
export type LibraryRestoreResult = z.infer<typeof libraryRestoreResultSchema>;

export const appSettingsSchema = z.object({
  generationStorageMode: z.enum(['managed', 'portable']).default('managed'),
  developerMode: z.boolean().default(false),
  mergeRawPairs: z.boolean().default(true),
  theme: z.enum([
    'system', 'dark', 'light',
    'darkroom-charcoal', 'darkroom-graphite', 'darkroom-gold', 'darkroom-cyan',
    'whitebox-paper', 'whitebox-cool', 'whitebox-warm', 'whitebox-open',
    'film-fuji', 'film-kodak', 'film-silver', 'film-faded',
    'east-paper', 'east-ink', 'east-vermilion', 'east-bamboo',
    'muted-morandi', 'muted-salt', 'muted-latte', 'muted-rose',
    'neon-cyber', 'neon-rain', 'neon-lamp', 'neon-dawn',
    'editorial-news', 'editorial-hk', 'editorial-polaroid', 'editorial-typewriter',
    'future-metal', 'future-glass', 'future-black', 'future-blue',
    'studio-dark', 'studio-light', 'ocean-dark', 'carbon-dark', 'porcelain-light', 'rose-light', 'forest-dark'
  ]).default('system'),
  locale: z.enum(['zh-CN', 'en-US']).default('zh-CN'),
  cacheMaxBytes: z.number().int().min(1024 ** 3).max(50 * 1024 ** 3).default(5 * 1024 ** 3)
});
export type AppSettings = z.infer<typeof appSettingsSchema>;

export const workspaceTabSchema = z.union([
  z.enum(['library', 'viewer', 'video-editor', 'video-projects', 'auto-films', 'batch', 'workflow', 'templates', 'tasks', 'settings']),
  z.templateLiteral(['task:', z.string().max(160)])
]);
export type WorkspaceTab = z.infer<typeof workspaceTabSchema>;

export const videoLookSchema = z.enum(['original', 'soft', 'vivid', 'mono', 'warm']);
export type VideoFilmLut = { size: number; rgb: Uint16Array };
export const videoColorSchema = z.object({
  brightness: z.number().min(-.35).max(.35),
  contrast: z.number().min(.5).max(1.5),
  saturation: z.number().min(0).max(2)
});
export const videoMusicSchema = z.object({ id: z.string().uuid(), name: z.string(), volume: z.number().min(0).max(1), originalVolume: z.number().min(0).max(1) });
export const videoTransitionSchema = z.enum(['cut', 'fade-black', 'fade-white']);
export const videoSegmentSchema = z.object({
    assetId: z.string().min(1),
    kind: z.enum(['image', 'video']).optional(),
    start: z.number().finite().nonnegative(),
    end: z.number().finite().positive(),
    speed: z.number().min(videoSpeedMinimum).max(videoSpeedMaximum).optional(),
    speedChange: z.enum(['auto', 'smooth', 'instant']).optional(),
    crop: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().positive().max(1), height: z.number().positive().max(1) }),
    transform: z.object({ scale: z.number().min(.05).max(8), x: z.number().min(-10).max(10), y: z.number().min(-10).max(10) }).optional(),
    color: videoColorSchema.optional(),
    look: videoLookSchema.or(z.literal('portra400')).optional(),
    lut: z.object({ id: z.string().uuid(), name: z.string() }).optional(),
    transition: videoTransitionSchema.optional(),
    artwork: artworkLayersSchema.optional()
});
const validVideoSegment = (segment: z.infer<typeof videoSegmentSchema>) =>
  segment.end > segment.start && (segment.kind !== 'image' || (segment.speed ?? 1) === 1)
  && segment.crop.x + segment.crop.width <= 1.000001 && segment.crop.y + segment.crop.height <= 1.000001;
export function videoClipDuration(clip: z.infer<typeof videoSegmentSchema>, previous?: z.infer<typeof videoSegmentSchema>): number {
  return videoClipTiming(clip, previous).duration;
}
export const videoEditInputSchema = z.object({
  canvasAspect: z.number().finite().min(.1).max(10).optional(),
  encoding: z.enum(['h264', 'ffv1']).optional(),
  segments: z.array(videoSegmentSchema.refine(validVideoSegment)).min(1).max(100),
  music: videoMusicSchema.optional(),
  mode: z.enum(['new', 'replace'])
}).refine((input) => input.mode !== 'replace' || input.encoding !== 'ffv1', { message: '无损 FFV1 导出需要新增 MKV 文件', path: ['encoding'] });
export type VideoEditInput = z.infer<typeof videoEditInputSchema>;
export const videoEditRestoreInputSchema = z.object({ assetId: z.string().min(1), backupToken: z.string().uuid() });
export type VideoEditRestoreInput = z.infer<typeof videoEditRestoreInputSchema>;
export type VideoEditResult = { path: string; assetId: string | null; backupToken: string | null };

export const videoProjectTimelineSchema = z.object({
  clips: z.array(videoSegmentSchema.extend({
    key: z.string().min(1),
    role: z.string().max(400).optional()
  }).refine(validVideoSegment)).max(100),
  ratio: z.enum(['original', '16:9', '9:16', '1:1', '4:3']),
  mediaAssetIds: z.array(z.string().min(1)).max(400).optional(),
  music: videoMusicSchema.optional()
});
export type VideoProjectTimeline = z.infer<typeof videoProjectTimelineSchema>;
export const roughCutIssueSchema = z.object({
  at: z.number().nonnegative(),
  observed: z.string().trim().min(1).max(250),
  expected: z.string().trim().min(1).max(250)
});
export const roughCutAuditSchema = z.object({
  status: z.enum(['approved', 'needs-review', 'unavailable']),
  revised: z.boolean(),
  opening: z.string().max(350),
  initialOpening: z.string().max(350).optional(),
  summary: z.string().max(550),
  issues: z.array(roughCutIssueSchema).max(4)
});
export type RoughCutAudit = z.infer<typeof roughCutAuditSchema>;
export const videoProjectSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['manual', 'automatic']),
  sourceAssetId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(100),
  createdAt: z.number(),
  updatedAt: z.number(),
  revision: z.number().int().nonnegative(),
  timeline: videoProjectTimelineSchema,
  story: z.object({
    folderId: z.string(), requirement: z.string(),
    description: z.string(), story: z.string(), emotion: z.string(), meaning: z.string(),
    direction: z.object({
      model: z.string(),
      agent: z.literal('external').optional(),
      reviewed: z.array(z.object({
        assetId: z.string(), fileName: z.string().optional(), start: z.number().nonnegative(), end: z.number().nonnegative(), question: z.string()
      })).max(12),
      summary: z.string().max(700),
      warnings: z.array(z.string()).max(8),
      roughCut: roughCutAuditSchema.optional()
    }).optional()
  }).optional(),
  output: z.object({ revision: z.number(), duration: z.number().positive(), version: z.string().uuid() }).optional(),
  renderError: z.string().optional()
});
export type VideoProject = z.infer<typeof videoProjectSchema>;
export const saveVideoProjectSchema = videoProjectSchema.pick({ id: true, title: true, timeline: true, revision: true });
export const autoFilmInputSchema = z.object({
  folderId: z.string().min(1).optional(),
  assetIds: z.array(z.string().min(1)).min(1).max(10_000).optional(),
  requirement: z.string().trim().max(1000)
}).refine((input) => input.folderId !== undefined || input.assetIds !== undefined, '请选择要剪辑的素材');
export type AutoFilmInput = z.infer<typeof autoFilmInputSchema>;
export type AutoFilmProgress = { active: boolean; text: string; error?: string; externalPending?: boolean };

export const workspaceSessionV1Schema = z.object({
  version: z.literal(1),
  openTabs: z.array(workspaceTabSchema).min(1).max(100)
    .refine((items) => new Set(items).size === items.length, 'Workspace tabs must be unique')
    .refine((items) => items.includes('library'), 'Library tab must remain open'),
  activeTab: workspaceTabSchema,
  library: z.object({
    selectedFolderId: z.string().min(1).nullable(),
    selectedTagId: z.string().uuid().nullable(),
    selectedAssetId: z.string().min(1).nullable(),
    searchQuery: z.string().max(500)
  })
}).refine((session) => session.openTabs.includes(session.activeTab), {
  message: 'Active workspace tab must be open'
});
export type WorkspaceSessionV1 = z.infer<typeof workspaceSessionV1Schema>;

const workspaceFolderLocationSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{32}$/u),
  rootId: z.string().regex(/^[a-f0-9]{32}$/u),
  relativePath: z.string().min(1).max(4096)
});
export type WorkspaceFolderLocation = z.infer<typeof workspaceFolderLocationSchema>;

export const workspaceSessionSchema = z.object({
  version: z.literal(2),
  openTabs: z.array(workspaceTabSchema).min(1).max(100)
    .refine((items) => new Set(items).size === items.length, 'Workspace tabs must be unique')
    .refine((items) => items.includes('library'), 'Library tab must remain open'),
  activeTab: workspaceTabSchema,
  library: z.object({
    selectedFolderId: z.string().min(1).nullable(),
    selectedAlbumId: z.string().uuid().nullable(),
    selectedFolderIds: z.array(z.string().min(1)).max(500).default([]),
    folderLocations: z.array(workspaceFolderLocationSchema).max(256).optional(),
    selectedSmartCollection: z.string().min(1).nullable(),
    selectedTagId: z.string().uuid().nullable(),
    selectedAssetId: z.string().min(1).nullable(),
    favoriteOnly: z.boolean(),
    sortBy: z.enum(['modifiedAt', 'fileName', 'rating']),
    sortDirection: z.enum(['asc', 'desc']).optional(),
    searchQuery: z.string().max(500)
  })
}).refine((session) => session.openTabs.includes(session.activeTab), {
  message: 'Active workspace tab must be open'
});
export type WorkspaceSession = z.infer<typeof workspaceSessionSchema>;

export const menuCommandSchema = z.enum([
  'open-library', 'open-viewer', 'open-batch', 'open-workflow', 'open-templates', 'open-tasks', 'open-settings',
  'import-folders', 'refresh-catalog', 'select-all', 'clear-selection',
  'analyze-selection', 'generate-selection', 'open-task-center', 'open-prompt-templates',
  'toggle-original', 'fit-image', 'zoom-100', 'close-workspace', 'show-shortcuts'
]);
export type MenuCommand = z.infer<typeof menuCommandSchema>;

export const menuStateSchema = z.object({
  activeTab: workspaceTabSchema,
  hasSelection: z.boolean(),
  selectionCount: z.number().int().nonnegative(),
  hasVisionProvider: z.boolean(),
  hasGenerationProvider: z.boolean(),
  taskCount: z.number().int().nonnegative(),
  hasRunningTask: z.boolean()
});
export type MenuState = z.infer<typeof menuStateSchema>;

export const openPathResultSchema = z.object({
  canceled: z.boolean(),
  paths: z.array(z.string())
});

export type OpenPathResult = z.infer<typeof openPathResultSchema>;

export const catalogTagSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(100),
  assetCount: z.number().int().nonnegative()
});
export type CatalogTag = z.infer<typeof catalogTagSchema>;
export const deleteCatalogTagInputSchema = z.string().uuid();
export type DeleteCatalogTagInput = z.input<typeof deleteCatalogTagInputSchema>;

const catalogAssetBaseSchema = z.object({
  id: z.string(),
  folderId: z.string(),
  directoryId: z.string().optional(),
  relativePath: z.string().optional(),
  fileName: z.string(),
  format: z.string(),
  sizeBytes: z.number().nonnegative(),
  modifiedAt: z.number().nonnegative(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  rating: z.number().int().min(0).max(5),
  labelColor: z.enum(['red', 'yellow', 'green', 'blue', 'purple']).nullable().default(null),
  flag: z.enum(['picked', 'rejected', 'unflagged']).default('unflagged'),
  favorite: z.boolean(),
  offline: z.boolean(),
  tags: z.array(catalogTagSchema.omit({ assetCount: true })),
  thumbnailUrl: z.string(),
  previewUrl: z.string(),
  liveMotionUrl: z.string().optional()
});

export const fileWorkflowGroupSchema = z.object({
  id: z.string(), key: z.string(), name: z.string(),
  stages: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  members: z.array(z.object({ stageId: z.string(), stageName: z.string(), variant: z.string(), asset: catalogAssetBaseSchema }))
});
export type FileWorkflowGroup = z.infer<typeof fileWorkflowGroupSchema>;
export const fileWorkflowStatusSchema = z.object({
  enabled: z.boolean(), matched: z.number(), unmatched: z.number(), conflicts: z.number()
});
export const catalogAssetSchema = catalogAssetBaseSchema.extend({
  workflow: fileWorkflowGroupSchema.optional(),
  workflowConflict: z.boolean().optional()
});

export type CatalogAsset = z.infer<typeof catalogAssetSchema>;

export const fileDetailsSchema = z.object({
  path: z.string(), sizeBytes: z.number().nonnegative(), modifiedAt: z.number().nonnegative(),
  width: z.number().positive().optional(), height: z.number().positive().optional(),
  camera: z.string().optional(), lens: z.string().optional(), takenAt: z.string().optional(),
  cameraMake: z.string().optional(), cameraModel: z.string().optional(),
  lensMake: z.string().optional(), lensModel: z.string().optional(),
  city: z.string().optional(), country: z.string().optional(),
  exposure: z.string().optional(), aperture: z.number().positive().optional(),
  exposureSeconds: z.number().positive().optional(),
  iso: z.number().positive().optional(), focalLength: z.number().positive().optional(),
  metadataWarning: z.string().optional()
});
export type FileDetails = z.infer<typeof fileDetailsSchema>;
export const fileDetailsPageInputSchema = z.array(z.string().min(1)).min(1).max(256);
export const fileDetailsPageSchema = z.record(z.string(), fileDetailsSchema.nullable());
export const quickViewSessionSchema = z.object({
  items: z.array(catalogAssetSchema), selectedId: z.string(), directory: z.string(),
  sessionId: z.string().optional(), complete: z.boolean().optional(), indexed: z.boolean().optional(), totalCount: z.number().int().nonnegative().optional()
});
export type QuickViewSession = z.infer<typeof quickViewSessionSchema>;
export const temporaryMediaPageInputSchema = z.object({
  sessionId: z.string().uuid(), offset: z.number().int().nonnegative(), limit: z.number().int().min(1).max(500), selectedId: z.string().optional()
});
export type TemporaryMediaPageInput = z.infer<typeof temporaryMediaPageInputSchema>;
export const temporaryMediaPageSchema = z.object({ items: z.array(catalogAssetSchema), totalCount: z.number().int().nonnegative(), selectedPosition: z.number().int().nonnegative().nullable().optional() });
export type TemporaryMediaPage = z.infer<typeof temporaryMediaPageSchema>;

export const catalogAssetCursorSchema = z.object({
  modifiedAt: z.number().nonnegative(),
  id: z.string().min(1),
  sortValue: z.union([z.string(), z.number()]).optional()
});
export type CatalogAssetCursor = z.infer<typeof catalogAssetCursorSchema>;

export const videoMediaFormats = ['MOV', 'MP4', 'M4V', 'WEBM'] as const;
export function mediaTypeForFormat(format: string): 'image' | 'video' {
  return (videoMediaFormats as readonly string[]).includes(format.replace(/^\./u, '').toUpperCase()) ? 'video' : 'image';
}

export const listCatalogAssetsInputSchema = z.object({
  assetIds: z.array(z.string().min(1)).min(1).max(500).optional(),
  mergeRawPairs: z.boolean().default(false),
  folderId: z.string().min(1).nullable().default(null),
  tagId: z.string().uuid().nullable().default(null),
  albumId: z.string().uuid().nullable().default(null),
  smartCollection: z.string().min(1).nullable().default(null),
  favoriteOnly: z.boolean().default(false),
  folderIds: z.array(z.string().min(1)).max(500).default([]),
  dateFrom: z.number().nonnegative().nullable().default(null),
  dateTo: z.number().nonnegative().nullable().default(null),
  months: z.array(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/u)).max(120).default([]),
  formats: z.array(z.string().min(1).max(20)).max(50).default([]),
  mediaType: z.enum(['all', 'image', 'video']).default('all'),
  minimumRating: z.number().int().min(0).max(5).nullable().default(null),
  ratingOperator: z.enum(['eq', 'gte', 'lte']).default('gte'),
  flags: z.array(z.enum(['picked', 'rejected', 'unflagged'])).default([]),
  colors: z.array(z.enum(['red', 'yellow', 'green', 'blue', 'purple'])).default([]),
  sortBy: z.enum(['modifiedAt', 'fileName', 'rating']).default('modifiedAt'),
  sortDirection: z.enum(['asc', 'desc']).optional(),
  query: z.string().max(500).default(''),
  workflow: z.boolean().default(true),
  cursor: catalogAssetCursorSchema.nullable().default(null),
  cursorDirection: z.enum(['after', 'before']).default('after'),
  totalCountHint: z.number().int().nonnegative().max(10_000_000).optional(),
  deferTotalCount: z.boolean().optional(),
  offset: z.number().int().nonnegative().max(10_000_000).optional(),
  limit: z.number().int().min(1).max(500).default(200)
});

export type ListCatalogAssetsInput = z.input<typeof listCatalogAssetsInputSchema>;

export const catalogGroupingModeSchema = z.enum(['burst', 'similar']);
export type CatalogGroupingMode = z.infer<typeof catalogGroupingModeSchema>;
export type CatalogGroupingPage = {
  total: number;
  nextOffset: number | null;
  entries: Array<{ asset: CatalogAsset; group: number; count: number }>;
};

export const catalogAssetPageSchema = z.object({
  items: z.array(catalogAssetSchema),
  totalCount: z.number().int().nonnegative(),
  nextCursor: catalogAssetCursorSchema.nullable(),
  countToken: z.string().uuid().optional(),
  workflowStatus: fileWorkflowStatusSchema.optional(),
  workflowPending: z.literal(true).optional()
});

export type CatalogAssetPage = z.infer<typeof catalogAssetPageSchema>;

export const catalogFolderSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  countsPending: z.literal(true).optional(),
  assetCount: z.number().int().nonnegative(),
  offlineCount: z.number().int().nonnegative(),
  parentId: z.string().nullable().default(null),
  rootId: z.string(),
  depth: z.number().int().nonnegative().default(0),
  isRoot: z.boolean().default(true),
  missing: z.boolean().optional()
});

export type CatalogFolder = z.infer<typeof catalogFolderSchema>;
export type CatalogNavigationFolder = CatalogFolder & { hasChildren: boolean };
export type CatalogFolderNavigation = { folders: CatalogNavigationFolder[]; stale: boolean };

export const renameCatalogFolderInputSchema = z.object({
  folderId: z.string().regex(/^[a-f0-9]{32}$/u),
  name: z.string().trim().min(1).max(255).refine((value) => !/[\\/]/u.test(value), 'Folder name must not contain path separators')
});
export type RenameCatalogFolderInput = z.infer<typeof renameCatalogFolderInputSchema>;
export const renameCatalogFolderResultSchema = z.object({ folder: catalogFolderSchema });
export type RenameCatalogFolderResult = z.infer<typeof renameCatalogFolderResultSchema>;
export const createCatalogFolderInputSchema = z.object({ parentFolderId: z.string().regex(/^[a-f0-9]{32}$/u) });
export type CreateCatalogFolderInput = z.infer<typeof createCatalogFolderInputSchema>;

export const moveCatalogFolderInputSchema = z.object({
  sourceFolderId: z.string().regex(/^[a-f0-9]{32}$/u),
  targetFolderId: z.string().regex(/^[a-f0-9]{32}$/u)
});
export type MoveCatalogFolderInput = z.infer<typeof moveCatalogFolderInputSchema>;
export const moveCatalogFolderResultSchema = z.object({ folder: catalogFolderSchema });
export type MoveCatalogFolderResult = z.infer<typeof moveCatalogFolderResultSchema>;

export const catalogFolderSyncReportSchema = z.object({
  discovered: z.number().int().nonnegative(),
  offline: z.number().int().nonnegative()
});
export type CatalogFolderSyncReport = z.infer<typeof catalogFolderSyncReportSchema>;

export const unregisterCatalogFolderInputSchema = z.object({
  folderId: z.string().regex(/^[a-f0-9]{32}$/u)
});
export type UnregisterCatalogFolderInput = z.infer<typeof unregisterCatalogFolderInputSchema>;
export const unregisterCatalogFolderReportSchema = z.object({
  folderId: z.string().regex(/^[a-f0-9]{32}$/u),
  assetCount: z.number().int().nonnegative()
});
export type UnregisterCatalogFolderReport = z.infer<typeof unregisterCatalogFolderReportSchema>;

export const relinkCatalogFolderResultSchema = z.object({
  folder: catalogFolderSchema,
  matched: z.number().int().nonnegative(),
  discovered: z.number().int().nonnegative(),
  offline: z.number().int().nonnegative()
});
export type RelinkCatalogFolderResult = z.infer<typeof relinkCatalogFolderResultSchema>;

export const catalogAlbumSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(120),
  assetCount: z.number().int().nonnegative(),
  createdAt: z.number().nonnegative(),
  updatedAt: z.number().nonnegative()
});
export type CatalogAlbum = z.infer<typeof catalogAlbumSchema>;

export const saveCatalogAlbumInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120)
});
export type SaveCatalogAlbumInput = z.infer<typeof saveCatalogAlbumInputSchema>;

export const updateCatalogAlbumAssetsInputSchema = z.object({
  albumId: z.string().uuid(),
  assetIds: z.array(z.string().min(1)).min(1).max(10_000),
  mode: z.enum(['add', 'remove']),
  mergeRawPairs: z.boolean().optional()
});
export type UpdateCatalogAlbumAssetsInput = z.infer<typeof updateCatalogAlbumAssetsInputSchema>;

export const smartCollectionScopeSchema = z.object({
  all: z.boolean().default(true),
  favorites: z.boolean().default(false),
  folders: z.boolean().default(false),
  albums: z.boolean().default(false),
  folderIds: z.array(z.string().min(1)).max(500).default([]),
  albumIds: z.array(z.string().uuid()).max(500).default([])
});
export const smartCollectionConditionSchema = z.object({
  field: z.enum(['rating', 'favorite', 'flag', 'labelColor', 'tag', 'fileName', 'folderName', 'format', 'sizeBytes', 'modifiedAt', 'importedAt', 'importedWithinDays', 'offline', 'analyzed', 'generated', 'reviewState', 'albumName', 'width', 'height', 'cameraMake', 'cameraModel', 'lensMake', 'lensModel', 'city', 'country', 'takenAt', 'exposureSeconds', 'aperture', 'focalLength', 'iso']),
  operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'startsWith', 'endsWith', 'regex', 'isSet', 'isNotSet']),
  value: z.union([z.string().max(500), z.number().finite(), z.boolean(), z.null()])
});
export const smartCollectionRuleSchema = z.object({
  version: z.literal(1),
  scope: smartCollectionScopeSchema,
  match: z.enum(['all', 'any']),
  conditions: z.array(smartCollectionConditionSchema).max(50)
});
export type SmartCollectionRule = z.infer<typeof smartCollectionRuleSchema>;
export const catalogSmartCollectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  rule: smartCollectionRuleSchema,
  assetCount: z.number().int().nonnegative(),
  isDefault: z.boolean(),
  indexing: z.boolean().default(false)
});
export type CatalogSmartCollection = z.infer<typeof catalogSmartCollectionSchema>;
export const saveSmartCollectionInputSchema = z.object({ id: z.string().min(1).optional(), name: z.string().trim().min(1).max(120), rule: smartCollectionRuleSchema });
export type SaveSmartCollectionInput = z.infer<typeof saveSmartCollectionInputSchema>;

export const moveCatalogAssetsInputSchema = z.object({
  assetIds: z.array(z.string().min(1)).min(1).max(10_000),
  targetFolderId: z.string().min(1),
  includeCompanions: z.boolean().optional(),
  mergeRawPairs: z.boolean().optional()
});

export type MoveCatalogAssetsInput = z.infer<typeof moveCatalogAssetsInputSchema>;

export const moveCatalogAssetsReportSchema = z.object({
  operationId: z.string().uuid(),
  status: z.enum(['completed', 'failed']),
  total: z.number().int().nonnegative(),
  moved: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  rolledBack: z.boolean(),
  files: z.array(z.object({
    assetId: z.string().min(1),
    fileName: z.string().min(1),
    previousFileName: z.string().min(1)
  })),
  errorCode: z.string().min(1).nullable()
});

export type MoveCatalogAssetsReport = z.infer<typeof moveCatalogAssetsReportSchema>;

export const copyCatalogAssetsInputSchema = moveCatalogAssetsInputSchema;
export type CopyCatalogAssetsInput = z.infer<typeof copyCatalogAssetsInputSchema>;
export const copyDisplayedFilesInputSchema = z.object({
  items: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('asset'), assetId: z.string().min(1) }),
    z.object({ kind: z.literal('displayed-asset'), assetId: z.string().min(1) }),
    z.object({ kind: z.literal('result'), resultId: z.string().uuid() }),
    z.object({ kind: z.literal('generation-target'), assetId: z.string().min(1), fallbackAssetId: z.string().min(1), target: z.enum(['latest', 'preferred']) })
  ])).min(1).max(1000),
  includeRawPairs: z.boolean().optional()
});
export type CopyDisplayedFilesInput = z.infer<typeof copyDisplayedFilesInputSchema>;

export const copyCatalogAssetsReportSchema = z.object({
  operationId: z.string().uuid(),
  status: z.enum(['completed', 'failed']),
  total: z.number().int().nonnegative(),
  copied: z.number().int().nonnegative(),
  rolledBack: z.boolean(),
  files: z.array(z.object({
    sourceAssetId: z.string().min(1),
    assetId: z.string().min(1),
    fileName: z.string().min(1)
  })),
  errorCode: z.string().min(1).nullable()
});
export type CopyCatalogAssetsReport = z.infer<typeof copyCatalogAssetsReportSchema>;

export const catalogCompanionPreviewSchema = z.object({
  files: z.array(z.object({
    sourceAssetId: z.string().min(1),
    fileName: z.string().min(1),
    kind: z.enum(['raw', 'jpeg', 'xmp']),
    assetId: z.string().min(1).nullable(),
    bytes: z.number().int().nonnegative()
  })),
  totalBytes: z.number().int().nonnegative()
});
export type CatalogCompanionPreview = z.infer<typeof catalogCompanionPreviewSchema>;
export const catalogCompanionPreviewInputSchema = z.array(z.string().min(1)).min(1).max(10_000);

export const renameCatalogAssetInputSchema = z.object({
  assetId: z.string().min(1),
  fileName: z.string().min(1).max(255),
  mergeRawPairs: z.boolean().optional()
});
export type RenameCatalogAssetInput = z.infer<typeof renameCatalogAssetInputSchema>;

export const renameCatalogAssetReportSchema = z.object({
  operationId: z.string().uuid(),
  status: z.enum(['completed', 'failed']),
  assetId: z.string().min(1),
  previousFileName: z.string().min(1),
  fileName: z.string().min(1),
  rolledBack: z.boolean(),
  errorCode: z.string().min(1).nullable()
});
export type RenameCatalogAssetReport = z.infer<typeof renameCatalogAssetReportSchema>;
export const renameCatalogAssetsInputSchema = z.object({
  items: z.array(renameCatalogAssetInputSchema).min(1).max(10_000)
});
export type RenameCatalogAssetsInput = z.infer<typeof renameCatalogAssetsInputSchema>;
export const renameCatalogAssetsReportSchema = z.object({
  total: z.number().int().nonnegative(),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  reports: z.array(renameCatalogAssetReportSchema)
});
export type RenameCatalogAssetsReport = z.infer<typeof renameCatalogAssetsReportSchema>;

export const catalogAssetRemovalInputSchema = z.object({
  assetIds: z.array(z.string().min(1)).min(1).max(10_000),
  mergeRawPairs: z.boolean().optional()
});
export type CatalogAssetRemovalInput = z.infer<typeof catalogAssetRemovalInputSchema>;

export const catalogAssetRemovalReportSchema = z.object({
  operationId: z.string().uuid(),
  kind: z.enum(['remove', 'trash']),
  status: z.enum(['completed', 'partial', 'failed']),
  total: z.number().int().nonnegative(),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  failures: z.array(z.object({ assetId: z.string().min(1), errorCode: z.string().min(1) }))
});
export type CatalogAssetRemovalReport = z.infer<typeof catalogAssetRemovalReportSchema>;

export const fileOperationHistoryItemSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['move', 'copy', 'rename', 'remove', 'trash']),
  status: z.enum(['planned', 'executing', 'compensating', 'undoing', 'completed', 'undone', 'partial', 'failed', 'compensation_failed']),
  total: z.number().int().nonnegative(),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  fileNames: z.array(z.string().min(1)),
  createdAt: z.number().nonnegative(),
  completedAt: z.number().nonnegative().nullable(),
  errorCode: z.string().nullable(),
  undoable: z.boolean()
});
export type FileOperationHistoryItem = z.infer<typeof fileOperationHistoryItemSchema>;

export const backgroundFileTaskSchema = z.object({
  id: z.string().uuid(), label: z.string(), status: z.enum(['running', 'paused', 'completed', 'failed']),
  processed: z.number().int().nonnegative(), total: z.number().int().nonnegative().nullable(),
  startedAt: z.number().nonnegative(), updatedAt: z.number().nonnegative(), error: z.string().nullable()
});
export type BackgroundFileTask = z.infer<typeof backgroundFileTaskSchema>;

export const undoFileOperationInputSchema = z.object({ operationId: z.string().uuid() });
export type UndoFileOperationInput = z.infer<typeof undoFileOperationInputSchema>;
export const undoFileOperationReportSchema = z.object({
  operationId: z.string().uuid(),
  status: z.enum(['completed', 'failed']),
  total: z.number().int().nonnegative(),
  undone: z.number().int().nonnegative(),
  rolledBack: z.boolean(),
  files: z.array(z.object({
    assetId: z.string().min(1),
    previousFileName: z.string().min(1),
    fileName: z.string().min(1)
  })),
  errorCode: z.string().min(1).nullable()
});
export type UndoFileOperationReport = z.infer<typeof undoFileOperationReportSchema>;

export const updateCatalogMetadataInputSchema = z.object({
  assetIds: z.array(z.string().min(1)).min(1).max(10_000),
  rating: z.number().int().min(0).max(5).optional(),
  labelColor: z.enum(['red', 'yellow', 'green', 'blue', 'purple']).nullable().optional(),
  flag: z.enum(['picked', 'rejected', 'unflagged']).optional(),
  favorite: z.boolean().optional(),
  mergeRawPairs: z.boolean().optional()
}).refine((input) => input.rating !== undefined || input.labelColor !== undefined || input.flag !== undefined || input.favorite !== undefined, {
  message: 'At least one metadata field is required'
});

export type UpdateCatalogMetadataInput = z.infer<typeof updateCatalogMetadataInputSchema>;

export const syncCatalogXmpInputSchema = z.object({
  direction: z.enum(['read', 'write']),
  assetIds: z.array(z.string().min(1)).max(10_000).optional(),
  folderIds: z.array(z.string().min(1)).min(1).max(100).optional(),
  mergeRawPairs: z.boolean().optional()
}).refine((input) => Number(Boolean(input.assetIds?.length)) + Number(Boolean(input.folderIds?.length)) === 1, {
  message: 'Provide either assetIds or folderIds'
});
export type SyncCatalogXmpInput = z.infer<typeof syncCatalogXmpInputSchema>;
export const syncCatalogXmpReportSchema = z.object({
  processed: z.number().int().nonnegative(), updated: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(), failed: z.number().int().nonnegative()
});
export type SyncCatalogXmpReport = z.infer<typeof syncCatalogXmpReportSchema>;
export const refreshCatalogCacheInputSchema = z.object({
  assetIds: z.array(z.string().min(1)).max(10_000).optional(),
  folderIds: z.array(z.string().min(1)).min(1).max(100).optional(),
  mergeRawPairs: z.boolean().optional()
}).refine((input) => Number(Boolean(input.assetIds?.length)) + Number(Boolean(input.folderIds?.length)) === 1, {
  message: 'Provide either assetIds or folderIds'
});
export type RefreshCatalogCacheInput = z.infer<typeof refreshCatalogCacheInputSchema>;

export const lightroomMappingSchema = z.object({
  sourceRoot: z.string().min(1),
  targetRoot: z.string().min(1)
});
export type LightroomMapping = z.infer<typeof lightroomMappingSchema>;
export const lightroomImportOptionsSchema = z.object({
  mappings: z.array(lightroomMappingSchema).max(100),
  policy: z.enum(['fill-empty', 'overwrite'])
});
export type LightroomImportOptions = z.infer<typeof lightroomImportOptionsSchema>;
export type LightroomImportPreview = {
  token: string;
  catalogName: string;
  sourceRoots: string[];
  sourceCount: number;
  linkedCount: number;
  matchedCount: number;
  changedCount: number;
  unmatchedCount: number;
  ambiguousCount: number;
  unknownLabels: Array<{ label: string; count: number }>;
  examples: Array<{ fileName: string; ratingBefore: number; ratingAfter: number; colorBefore: string | null; colorAfter: string | null }>;
};

export const updateCatalogTagsInputSchema = z.object({
  assetIds: z.array(z.string().min(1)).min(1).max(10_000),
  addTags: z.array(z.string().min(1).max(100)).max(50).default([]),
  removeTagIds: z.array(z.string().uuid()).max(50).default([]),
  mergeRawPairs: z.boolean().optional()
}).refine((input) => input.addTags.length > 0 || input.removeTagIds.length > 0, {
  message: 'At least one tag operation is required'
});
export type UpdateCatalogTagsInput = z.input<typeof updateCatalogTagsInputSchema>;

export const socialLinkSchema = z.object({
  platform: z.string().trim().min(1).max(100),
  url: z.string().trim().max(8192).refine((url) => /^https?:\/\//iu.test(url) && URL.canParse(url))
});
export const socialLinkAssetIdsSchema = z.array(z.string().min(1)).min(1);
export const updateSocialLinkInputSchema = z.object({
  assetIds: socialLinkAssetIdsSchema,
  previous: socialLinkSchema.optional(),
  next: socialLinkSchema.optional()
}).refine(({ previous, next }) => Boolean(previous || next));
export type SocialLink = z.infer<typeof socialLinkSchema>;
export type UpdateSocialLinkInput = z.input<typeof updateSocialLinkInputSchema>;
export type CatalogSocialLinks = { platforms: string[]; links: Array<SocialLink & { assetIds: string[] }> };

export const catalogSnapshotSchema = z.object({
  importedCount: z.number().int().nonnegative()
});

export type CatalogSnapshot = z.infer<typeof catalogSnapshotSchema>;

export type CatalogImportProgress = {
  folderIds: string[];
  processed: number;
  complete: boolean;
};

export const providerKindSchema = z.enum(['openai-compatible', 'nanobanana-compatible', 'acedata-nano-banana']);
export type ProviderKind = z.infer<typeof providerKindSchema>;

export const providerPurposeSchema = z.enum(['vision', 'generation']);
export type ProviderPurpose = z.infer<typeof providerPurposeSchema>;

const providerHeaderNameSchema = z.string().min(1).max(100).regex(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u);
const providerHeaderValueSchema = z.string().max(2_000).refine((value) => !/[\r\n]/u.test(value));
const forbiddenProviderHeaders = new Set([
  'accept', 'authorization', 'connection', 'content-length', 'content-type', 'cookie', 'cookie2',
  'expect', 'forwarded', 'host', 'origin', 'proxy-authorization', 'referer', 'set-cookie', 'te',
  'trailer', 'transfer-encoding', 'upgrade', 'user-agent', 'via', 'x-forwarded-for',
  'x-forwarded-host', 'x-forwarded-proto'
]);

export const providerCustomHeadersSchema = z.record(providerHeaderNameSchema, providerHeaderValueSchema)
  .refine((headers) => Object.keys(headers).length <= 20, { message: 'Too many custom headers' })
  .superRefine((headers, context) => {
    const names = new Set<string>();
    for (const name of Object.keys(headers)) {
      const normalized = name.toLowerCase();
      if (names.has(normalized)) {
        context.addIssue({ code: 'custom', message: 'Duplicate custom header name', path: [name] });
      }
      names.add(normalized);
      if (forbiddenProviderHeaders.has(normalized) || normalized.startsWith('proxy-') || normalized.startsWith('sec-')) {
        context.addIssue({ code: 'custom', message: 'Forbidden custom header', path: [name] });
      }
    }
  });

export const providerProfileSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(80),
  kind: providerKindSchema,
  purpose: providerPurposeSchema,
  baseUrl: z.string().url(),
  modelId: z.string().min(1).max(200),
  requestTimeoutMs: z.number().int().min(10_000).max(600_000).default(300_000),
  retryCount: z.number().int().min(0).max(5).default(2),
  customHeaders: providerCustomHeadersSchema.default({}),
  hasCredential: z.boolean(),
  enabled: z.boolean(),
  isDefault: z.boolean().optional(),
  updatedAt: z.number().nonnegative()
});

export type ProviderProfile = z.infer<typeof providerProfileSchema>;

export const saveProviderProfileInputSchema = providerProfileSchema
  .omit({ id: true, hasCredential: true, updatedAt: true })
  .extend({
    id: z.string().uuid().optional(),
    apiKey: z.string().max(10_000).optional()
  });

export type SaveProviderProfileInput = z.input<typeof saveProviderProfileInputSchema>;

export const connectionTestSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  latencyMs: z.number().nonnegative()
});

export type ConnectionTest = z.infer<typeof connectionTestSchema>;

/** A durable, multi-step photo editing workflow planned from natural language. */
export const taskKindSchema = z.enum(['analysis', 'collection-analysis', 'generation', 'agent', 'export']);
export const taskBatchInputSchema = z.object({ kind: taskKindSchema, batchId: z.string().min(1).max(160) });
export type TaskBatchInput = z.infer<typeof taskBatchInputSchema>;
export const taskStatusSchema = z.enum([
  'draft', 'queued', 'paused', 'preparing', 'uploading', 'processing',
  'downloading', 'saving', 'completed', 'failed', 'canceled'
]);

export const persistedTaskSchema = z.object({
  id: z.string().uuid(),
  kind: taskKindSchema,
  assetId: z.string().nullable(),
  assetFileName: z.string().optional(),
  status: taskStatusSchema,
  position: z.number().int().nonnegative(),
  progress: z.number().min(0).max(1),
  attempt: z.number().int().nonnegative(),
  payload: z.record(z.string(), z.unknown()),
  result: z.record(z.string(), z.unknown()).nullable().default(null),
  errorCode: z.string().nullable(),
  createdAt: z.number().nonnegative(),
  updatedAt: z.number().nonnegative()
});

export type PersistedTask = z.infer<typeof persistedTaskSchema>;

export const taskListCursorSchema = z.object({
  sortGroup: z.number().int().min(0).max(2),
  position: z.number().int().nonnegative(),
  createdAt: z.number().nonnegative(),
  id: z.string().uuid()
});
export type TaskListCursor = z.infer<typeof taskListCursorSchema>;

export const listTaskPageInputSchema = z.object({
  includeBatchMembers: z.boolean().default(false),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: taskListCursorSchema.nullable().default(null)
});
export type ListTaskPageInput = z.input<typeof listTaskPageInputSchema>;

export const taskPageSchema = z.object({
  items: z.array(persistedTaskSchema),
  totalCount: z.number().int().nonnegative(),
  queuedCount: z.number().int().nonnegative(),
  pausedCount: z.number().int().nonnegative(),
  activeCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  failedGenerationCount: z.number().int().nonnegative(),
  nextCursor: taskListCursorSchema.nullable()
});
export type TaskPage = z.infer<typeof taskPageSchema>;

export const taskGroupPageInputSchema = z.object({
  category: z.enum(['all', 'generation', 'file']).default('all'),
  view: z.enum(['all', 'running', 'failed', 'history']).default('all'),
  limit: z.number().int().min(1).max(100).default(30),
  cursor: z.object({ priority: z.number().int().min(0).max(3), createdAt: z.number().nonnegative(), id: z.string().min(1) }).nullable().default(null)
});
export type TaskGroupPageInput = z.input<typeof taskGroupPageInputSchema>;
export const clearTaskHistoryInputSchema = taskGroupPageInputSchema.pick({ category: true, view: true });
export type ClearTaskHistoryInput = z.input<typeof clearTaskHistoryInputSchema>;
export const taskGroupSummarySchema = z.object({
  id: z.string(), batchId: z.string(), kind: taskKindSchema, first: persistedTaskSchema,
  memberCount: z.number().int().nonnegative(), assetCount: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(), completed: z.number().int().nonnegative(),
  active: z.number().int().nonnegative(), queued: z.number().int().nonnegative(),
  paused: z.number().int().nonnegative(), failed: z.number().int().nonnegative(), canceled: z.number().int().nonnegative(),
  pausable: z.number().int().nonnegative(), cancelable: z.number().int().nonnegative(), retryable: z.number().int().nonnegative(),
  createdAt: z.number().nonnegative(), updatedAt: z.number().nonnegative(), priority: z.number().int().min(0).max(3)
});
export type TaskGroupSummary = z.infer<typeof taskGroupSummarySchema>;
export const taskGroupPageSchema = z.object({
  items: z.array(taskGroupSummarySchema), totalCount: z.number().int().nonnegative(),
  runningCount: z.number().int().nonnegative(), failedCount: z.number().int().nonnegative(),
  historyCount: z.number().int().nonnegative(),
  clearableCount: z.number().int().nonnegative(),
  nextCursor: taskGroupPageInputSchema.shape.cursor
});
export type TaskGroupPage = z.infer<typeof taskGroupPageSchema>;
export const taskGroupMembersInputSchema = z.object({
  kind: taskKindSchema, batchId: z.string().min(1).max(160), limit: z.number().int().min(1).max(100).default(50),
  cursor: z.object({ createdAt: z.number().nonnegative(), id: z.string().uuid() }).nullable().default(null)
});
export type TaskGroupMembersInput = z.input<typeof taskGroupMembersInputSchema>;
export const taskGroupMembersPageSchema = z.object({ items: z.array(persistedTaskSchema), nextCursor: taskGroupMembersInputSchema.shape.cursor });
export type TaskGroupMembersPage = z.infer<typeof taskGroupMembersPageSchema>;

export const moveQueuedTaskInputSchema = z.object({
  taskId: z.string().uuid(),
  direction: z.union([z.literal(-1), z.literal(1)])
});
export type MoveQueuedTaskInput = z.infer<typeof moveQueuedTaskInputSchema>;

export const retryFailedGenerationTasksInputSchema = z.object({
  limit: z.number().int().min(1).max(1_000).default(1_000)
});
export type RetryFailedGenerationTasksInput = z.input<typeof retryFailedGenerationTasksInputSchema>;

export const retryFailedGenerationTasksReportSchema = z.object({
  retried: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative()
});
export type RetryFailedGenerationTasksReport = z.infer<typeof retryFailedGenerationTasksReportSchema>;

export const enqueueTaskInputSchema = z.object({
  kind: taskKindSchema,
  requestId: z.string().uuid().optional(),
  assetId: z.string().nullable().default(null),
  payload: z.record(z.string(), z.unknown()).default({})
});

export type EnqueueTaskInput = z.infer<typeof enqueueTaskInputSchema>;
export const taskIdSchema = z.string().uuid();
export const deleteTasksInputSchema = z.object({
  scope: z.enum(['task', 'batch', 'below', 'below-batches', 'batch-unfinished', 'all', 'unfinished']),
  taskId: taskIdSchema.optional(),
  orderedTaskIds: z.array(taskIdSchema).max(10_000).default([])
}).refine((input) => ['all', 'unfinished'].includes(input.scope) || Boolean(input.taskId), 'Task ID is required');
export type DeleteTasksInput = z.input<typeof deleteTasksInputSchema>;
export const taskBatchActionInputSchema = z.object({ taskId: taskIdSchema, action: z.enum(['retry', 'pause', 'resume', 'cancel']) });
export type TaskBatchActionInput = z.input<typeof taskBatchActionInputSchema>;

export const agentStepKindSchema = z.enum([
  'select', 'deduplicate', 'rank', 'rate', 'adjust', 'generate', 'move', 'delete', 'export'
]);
export type AgentStepKind = z.infer<typeof agentStepKindSchema>;

export const agentSelectionRuleSchema = z.object({
  /** Optional explicit input set. Omit to use the workspace selection. */
  assetIds: z.array(z.string().min(1)).max(10_000).optional(),
  limit: z.number().int().positive().max(10_000).optional(),
  minimumQuality: z.number().min(0).max(100).optional(),
  excludeBlurry: z.boolean().default(false),
  excludeNearDuplicates: z.boolean().default(false),
  ranking: z.enum(['quality', 'aesthetic', 'sharpness', 'composition', 'custom']).default('aesthetic'),
  rankingInstruction: z.string().max(4_000).default('')
}).refine((rule) => !rule.assetIds || new Set(rule.assetIds).size === rule.assetIds.length, {
  message: 'Agent assetIds must be unique'
});
export type AgentSelectionRule = z.infer<typeof agentSelectionRuleSchema>;

export const agentPerAssetPromptSchema = z.object({
  assetId: z.string().min(1),
  prompt: z.string().max(50_000),
  negativePrompt: z.string().max(20_000).default(''),
  enabled: z.boolean().default(true)
});
export type AgentPerAssetPrompt = z.infer<typeof agentPerAssetPromptSchema>;

export const agentStepSchema = z.object({
  id: z.string().min(1).max(100),
  kind: agentStepKindSchema,
  instruction: z.string().max(20_000).default(''),
  selection: agentSelectionRuleSchema.optional(),
  assetIds: z.array(z.string().min(1)).max(10_000).optional(),
  rating: z.number().int().min(0).max(5).optional(),
  prompt: z.string().max(50_000).default(''),
  perAssetPrompts: z.array(agentPerAssetPromptSchema).max(10_000).default([]),
  providerProfileId: z.string().uuid().nullable().default(null),
  templateId: z.string().uuid().nullable().default(null),
  outputDirectory: z.string().trim().max(4_096).nullable().default(null),
  targetFolderId: z.string().min(1).nullable().default(null),
  confirm: z.boolean().default(false),
  style: z.string().max(500).nullable().default(null),
  dependsOn: z.array(z.string().min(1).max(100)).max(100).default([])
}).refine((step) => new Set(step.dependsOn).size === step.dependsOn.length, {
  message: 'Agent step dependencies must be unique'
});
export type AgentStep = z.infer<typeof agentStepSchema>;

export const agentTaskPayloadSchema = z.object({
  instruction: z.string().trim().min(1).max(50_000),
  globalPrompt: z.string().max(50_000).default(''),
  selection: z.preprocess((value) => value ?? {}, agentSelectionRuleSchema),
  perAssetPrompts: z.array(agentPerAssetPromptSchema).max(10_000).default([]),
  steps: z.array(agentStepSchema).min(1).max(100),
  outputDirectory: z.string().trim().max(4_096).nullable().default(null),
  confirmHighImpact: z.boolean().default(false),
  dryRun: z.boolean().default(false),
  planVersion: z.number().int().positive().default(1)
}).superRefine((payload, context) => {
  const ids = new Set<string>();
  for (const [index, step] of payload.steps.entries()) {
    if (ids.has(step.id)) context.addIssue({ code: 'custom', path: ['steps', index, 'id'], message: 'Agent step ids must be unique' });
    ids.add(step.id);
    if (step.kind === 'generate' && !step.providerProfileId) {
      context.addIssue({ code: 'custom', path: ['steps', index, 'providerProfileId'], message: 'Generation steps require a provider profile' });
    }
  }
  for (const [index, step] of payload.steps.entries()) {
    for (const dependency of step.dependsOn) {
      if (!ids.has(dependency)) context.addIssue({ code: 'custom', path: ['steps', index, 'dependsOn'], message: `Unknown dependency: ${dependency}` });
    }
  }
  if (new Set(payload.perAssetPrompts.map((item) => item.assetId)).size !== payload.perAssetPrompts.length) {
    context.addIssue({ code: 'custom', path: ['perAssetPrompts'], message: 'Per-asset prompts must be unique by assetId' });
  }
});
export type AgentTaskPayload = z.infer<typeof agentTaskPayloadSchema>;

export const agentTaskResultSchema = z.object({
  selectedAssetIds: z.array(z.string().min(1)).default([]),
  removedAssetIds: z.array(z.string().min(1)).default([]),
  ratedAssetIds: z.array(z.string().min(1)).default([]),
  generatedResultIds: z.array(z.string().uuid()).default([]),
  movedAssetIds: z.array(z.string().min(1)).default([]),
  completedSteps: z.array(z.string().min(1)).default([]),
  skippedSteps: z.array(z.string().min(1)).default([]),
  warnings: z.array(z.string().max(2_000)).default([]),
  dryRun: z.boolean().default(false)
});
export type AgentTaskResult = z.infer<typeof agentTaskResultSchema>;
export const updateQueuedGenerationTaskInputSchema = z.object({
  taskId: taskIdSchema,
  prompt: z.string().trim().min(1).max(50_000)
});
export type UpdateQueuedGenerationTaskInput = z.infer<typeof updateQueuedGenerationTaskInputSchema>;
export const updateQueuedGenerationTasksInputSchema = z.object({
  taskIds: z.array(taskIdSchema).min(1).max(10_000),
  providerProfileId: z.string().uuid().optional(),
  prompt: z.string().trim().min(1).max(50_000).optional(),
  templateId: z.string().uuid().nullable().optional(),
  templateVersion: z.number().int().positive().nullable().optional(),
  resize: z.object({
    batchId: z.string().uuid(),
    assetId: z.string().min(1),
    count: z.number().int().min(1).max(20)
  }).optional()
}).refine((input) => input.providerProfileId !== undefined || input.prompt !== undefined, {
  message: 'GENERATION_TASK_PATCH_EMPTY'
}).refine((input) => (input.templateId === undefined) === (input.templateVersion === undefined), {
  message: 'GENERATION_TEMPLATE_SNAPSHOT_INCOMPLETE'
});
export type UpdateQueuedGenerationTasksInput = z.infer<typeof updateQueuedGenerationTasksInputSchema>;
export const resizeQueuedGenerationBatchInputSchema = z.object({
  batchId: z.string().uuid(),
  assetId: z.string().min(1),
  count: z.number().int().min(1).max(20)
});
export type ResizeQueuedGenerationBatchInput = z.infer<typeof resizeQueuedGenerationBatchInputSchema>;

export const normalizedRegionSchema = z.object({
  kind: z.literal('normalized_box'),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1)
}).refine((region) => region.x + region.width <= 1.001 && region.y + region.height <= 1.001, {
  message: 'Region must fit inside normalized image bounds'
});

export const analysisIssueSchema = z.object({
  type: z.string().min(1).max(100),
  severity: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  description: z.string().min(1).max(2_000)
});

export const adjustmentSuggestionSchema = z.object({
  parameter: z.string().min(1).max(100),
  value: z.number(),
  unit: z.string().max(30),
  confidence: z.number().min(0).max(1),
  reason: z.string().min(1).max(1_000)
});

export const generativeActionSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.enum([
    'remove_object', 'replace_background', 'relight', 'outpaint',
    'repair', 'recompose', 'other'
  ]),
  target: z.string().min(1).max(1_000),
  region: normalizedRegionSchema.nullable(),
  instruction: z.string().min(1).max(4_000),
  preserve: z.array(z.string().min(1).max(500)).max(50),
  risk: z.enum(['low', 'medium', 'high']),
  confidence: z.number().min(0).max(1),
  enabled: z.boolean()
});

export const catalogAnnotationSchema = z.object({
  shortDescription: z.string().min(1).max(500),
  longDescription: z.string().max(5_000),
  scenes: z.array(z.string().min(1).max(100)).max(50),
  subjects: z.array(z.string().min(1).max(100)).max(50),
  objects: z.array(z.string().min(1).max(100)).max(100),
  mood: z.array(z.string().min(1).max(100)).max(30),
  colors: z.array(z.string().min(1).max(100)).max(30),
  keywords: z.array(z.string().min(1).max(100)).max(100),
  ocrText: z.string().max(10_000).default('')
});

export const videoMomentSchema = z.object({
  start: z.number().nonnegative(),
  end: z.number().positive(),
  kind: z.enum(['atmosphere', 'gesture', 'event', 'action']),
  description: z.string().trim().min(1).max(350),
  confidence: z.enum(['low', 'medium', 'high']).optional()
});
export const videoIntervalSchema = videoMomentSchema.pick({ start: true, end: true })
  .refine((interval) => interval.end > interval.start);
const videoAdviceReasonSchema = z.string().trim().min(1).max(500);
export const videoAdviceSchema = z.object({
  trim: z.object({
    start: z.number().nonnegative(), end: z.number().positive(), reason: videoAdviceReasonSchema,
    source: z.enum(['local', 'model']).optional()
  }).refine((interval) => interval.end > interval.start).optional(),
  rotation: z.object({
    clockwiseDegrees: z.number().min(-180).max(180).refine((angle) => Math.abs(angle) >= .5),
    evidenceTimes: z.array(z.number().nonnegative()).min(2).max(8),
    reason: videoAdviceReasonSchema
  }).optional(),
  other: z.array(z.object({
    kind: z.enum(['stabilization', 'exposure', 'reframe', 'audio', 'continuity']),
    time: z.number().nonnegative(),
    reason: videoAdviceReasonSchema
  })).max(8).optional()
});
export type VideoAdvice = z.infer<typeof videoAdviceSchema>;
export const videoVisualAnalysisSchema = z.object({
  duration: z.number().positive(),
  hasAudio: z.boolean(),
  sampleTimes: z.array(z.number().nonnegative()).max(80),
  moments: z.array(videoMomentSchema.refine((moment) => moment.end > moment.start)).max(18),
  advice: videoAdviceSchema.optional(),
  evidence: z.object({
    nativeFrames: z.number().int().nonnegative(),
    cuts: z.array(z.number().nonnegative()).max(24),
    transientCandidates: z.array(z.number().nonnegative()).max(12),
    silence: z.array(videoIntervalSchema).max(12),
    displayRotation: z.number().nullable()
  }).optional(),
  analysisVersion: z.number().int().positive().optional(),
  modelId: z.string().optional(),
  highlightsKey: z.string().optional()
});
export type VideoVisualAnalysis = z.infer<typeof videoVisualAnalysisSchema>;
export const videoHighlightSchema = z.object({
  id: z.string().uuid(),
  time: z.number().nonnegative()
});
export type VideoHighlight = z.infer<typeof videoHighlightSchema>;
export const videoHighlightEditSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), assetId: z.string().min(1), time: videoHighlightSchema.shape.time }),
  z.object({ action: z.literal('move'), assetId: z.string().min(1), id: videoHighlightSchema.shape.id, time: videoHighlightSchema.shape.time }),
  z.object({ action: z.literal('remove'), assetId: z.string().min(1), id: videoHighlightSchema.shape.id })
]);
export type VideoHighlightEdit = z.infer<typeof videoHighlightEditSchema>;
export function videoHighlightWindow(time: number, duration: number): { start: number; end: number } {
  const start = Math.max(0, Math.min(time - 1.5, duration - 3));
  return { start, end: Math.min(duration, start + 3) };
}

export const analysisResultSchema = z.object({
  schemaVersion: z.literal('1.0'),
  facts: factRecordSchema.optional(),
  video: videoVisualAnalysisSchema.optional(),
  summary: z.string().min(1).max(1_000),
  report: z.string().min(1).max(20_000),
  quality: z.object({
    overallScore: z.number().min(0).max(100),
    issues: z.array(analysisIssueSchema).max(100)
  }),
  adjustments: z.object({
    global: z.array(adjustmentSuggestionSchema).max(100),
    local: z.array(adjustmentSuggestionSchema.extend({
      target: z.string().min(1).max(500),
      region: normalizedRegionSchema.nullable()
    })).max(100)
  }),
  generativeActions: z.array(generativeActionSchema).max(100),
  catalog: catalogAnnotationSchema,
  generationRecommendation: z.object({
    recommended: z.boolean(),
    templateId: z.string().nullable(),
    reason: z.string().max(2_000)
  })
});

export type AnalysisResult = z.infer<typeof analysisResultSchema>;

export const retouchPlanSchema = z.object({
  goal: z.string().trim().min(1).max(4_000),
  allowedChanges: z.string().trim().max(4_000).default(''),
  preserve: z.string().trim().max(4_000).default(''),
  review: z.string().trim().max(4_000).default(''),
  actionTypes: z.array(generativeActionSchema.shape.type).max(7).optional(),
  minimumConfidence: z.number().min(0).max(1).optional(),
  skipHighRisk: z.boolean().optional(),
  useTemplateBody: z.boolean().optional(),
  ruleBody: z.boolean().optional(),
  variants: z.array(z.object({ name: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(20_000) })).max(8)
    .refine((variants) => new Set(variants.map(({ name }) => name)).size === variants.length, '变体名称须唯一').optional(),
  rules: z.array(templateRuleSchema).max(12).optional()
}).strict();
export type RetouchPlan = z.infer<typeof retouchPlanSchema>;

export const promptTemplateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(120),
  description: z.string().max(2_000),
  body: z.string().min(1).max(20_000),
  plan: retouchPlanSchema.optional(),
  compilationStatus: z.enum(['pending', 'compiled', 'failed']).optional(),
  compilationError: z.string().optional(),
  exampleImage: z.string().max(8_000_000).refine((value) => value === '' || /^data:image\/[a-z0-9.+-]+;base64,/iu.test(value)),
  version: z.number().int().positive(),
  createdAt: z.number().nonnegative(),
  updatedAt: z.number().nonnegative()
});

export type PromptTemplate = z.infer<typeof promptTemplateSchema>;
export type ActiveTemplateCompilation = Pick<PromptTemplate, 'id' | 'version'> | null;

export const savePromptTemplateInputSchema = promptTemplateSchema.omit({
  id: true, version: true, createdAt: true, updatedAt: true, compilationStatus: true, compilationError: true
}).extend({ compileBody: z.boolean().optional(), id: z.string().uuid().optional(), description: z.string().trim().max(2_000).default(''), exampleImage: z.string().max(8_000_000).refine((value) => value === '' || /^data:image\/[a-z0-9.+-]+;base64,/iu.test(value)).optional() });

export const promptTemplateSummarySchema = promptTemplateSchema.pick({ id: true, name: true, description: true, version: true, updatedAt: true, compilationStatus: true });
export type PromptTemplateSummary = z.infer<typeof promptTemplateSummarySchema>;

export type SavePromptTemplateInput = Omit<z.infer<typeof savePromptTemplateInputSchema>, 'exampleImage'> & { exampleImage?: string | undefined };

export const analysisRevisionSchema = z.object({
  id: z.string().uuid(),
  assetId: z.string(),
  providerProfileId: z.string().uuid(),
  result: analysisResultSchema,
  createdAt: z.number().nonnegative(),
  textEditedAt: z.number().nonnegative().optional()
});

export type AnalysisRevision = z.infer<typeof analysisRevisionSchema>;

export const editAnalysisTextInputSchema = z.object({
  assetId: z.string().min(1),
  revisionId: z.string().uuid(),
  textEditedAt: analysisRevisionSchema.shape.textEditedAt,
  summary: analysisResultSchema.shape.summary.trim().min(1),
  report: analysisResultSchema.shape.report.trim().min(1),
  momentDescriptions: z.array(videoMomentSchema.shape.description).max(18)
});
export type EditAnalysisTextInput = z.infer<typeof editAnalysisTextInputSchema>;

export const listAnalysisInputSchema = z.object({ assetId: z.string().min(1) });
export const listGenerationResultsInputSchema = z.object({ assetId: z.string().min(1) });
export const listGenerationResultsPageInputSchema = z.array(z.string().min(1)).max(500);
export const analysisTaskPayloadSchema = z.object({
  batchId: z.string().uuid().optional(),
  locale: z.enum(['zh-CN', 'en-US']).optional(),
  providerProfileId: z.string().uuid(),
  mode: z.enum(['catalog', 'full']).default('full')
});

export const collectionAnalysisTaskPayloadSchema = z.object({
  locale: z.enum(['zh-CN', 'en-US']).optional(),
  providerProfileId: z.string().uuid(),
  assetIds: z.array(z.string().min(1)).min(2).max(200)
    .refine((items) => new Set(items).size === items.length, 'Collection assets must be unique')
});

export const collectionAnalysisReportSchema = z.object({
  summary: z.string().min(1).max(4_000),
  groups: z.array(z.object({
    title: z.string().min(1).max(200),
    assetIds: z.array(z.string().min(1)).min(2).max(100),
    reason: z.string().min(1).max(2_000)
  })).max(100),
  keepAssetIds: z.array(z.string().min(1)).max(200),
  reviewAssetIds: z.array(z.string().min(1)).max(200),
  recommendations: z.array(z.string().min(1).max(1_000)).max(100)
});
export type CollectionAnalysisReport = z.infer<typeof collectionAnalysisReportSchema>;

export const generationTaskPayloadSchema = z.object({
  maskedDevelop: z.lazy(() => maskedDevelopSnapshotSchema).optional(),
  sourceResultId: z.string().uuid().optional(),
  inputSources: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('asset'), assetId: z.string().min(1) }),
    z.object({ kind: z.literal('result'), resultId: z.string().uuid() })
  ])).max(8).optional(),
  outputFolderId: z.string().min(1).max(300).optional(),
  textItemId: z.string().uuid().optional(),
  submissionId: z.string().uuid().optional(),
  providerProfileId: z.string().uuid(),
  batchId: z.string().uuid(),
  prompt: z.string().min(1).max(50_000),
  templateId: z.string().uuid().nullable().default(null),
  templateVersion: z.number().int().positive().nullable().default(null),
  resultIndex: z.number().int().positive(),
  task_type: z.enum(['direct', 'planned']).optional(),
  plan_id: z.string().uuid().optional(),
  aspectRatio: z.string().regex(/^[1-9]\d?:[1-9]\d?$/u).optional(),
  storageMode: z.enum(['managed', 'portable']).default('managed'),
  analysisRevisionId: z.string().uuid().optional(),
  disabledActionIds: z.array(z.string().min(1).max(200)).max(1_000).optional().default([]),
  userInstruction: z.string().max(20_000).optional().default('')
}).superRefine((payload, context) => {
  if (payload.maskedDevelop && (payload.outputFolderId || payload.sourceResultId || payload.inputSources)) {
    context.addIssue({ code: 'custom', message: 'Masked edits require one catalog source', path: ['maskedDevelop'] });
  }
  if (payload.outputFolderId) {
    if (payload.sourceResultId || !payload.textItemId) {
      context.addIssue({ code: 'custom', message: 'Folder generation requires a text item and no legacy source result', path: ['outputFolderId'] });
    }
  } else if (payload.textItemId || payload.inputSources?.length === 0) {
    context.addIssue({ code: 'custom', message: 'Image inputs are required', path: ['inputSources'] });
  }
});

export const generationResultSchema = z.object({
  id: z.string().uuid(),
  assetId: z.string(),
  batchId: z.string().uuid(),
  inputSources: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('asset'), assetId: z.string().min(1) }),
    z.object({ kind: z.literal('result'), resultId: z.string().uuid() })
  ])).max(8).optional(),
  outputFolderId: z.string().min(1).max(300).optional(),
  version: z.number().int().positive(),
  fileName: z.string().min(1),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  resultUrl: z.string(),
  prompt: z.string(),
  providerProfileId: z.string().uuid(),
  templateId: z.string().uuid().nullable(),
  templateVersion: z.number().int().positive().nullable(),
  storageMode: z.enum(['managed', 'portable']).default('managed'),
  reviewState: z.enum(['undecided', 'accepted', 'rejected', 'preferred']),
  createdAt: z.number().nonnegative()
});

export type GenerationResult = z.infer<typeof generationResultSchema>;
export type GenerationCardPreview = Pick<GenerationResult, 'id' | 'resultUrl' | 'width' | 'height'>;
export type GenerationCardSummary = { count: number; preferred: GenerationCardPreview | null; latest: GenerationCardPreview | null };

export const trashedGenerationResultSchema = generationResultSchema.extend({
  trashedAt: z.number().nonnegative()
});
export type TrashedGenerationResult = z.infer<typeof trashedGenerationResultSchema>;

export const generationResultIdInputSchema = z.object({ resultId: z.string().uuid() });
export type GenerationResultIdInput = z.infer<typeof generationResultIdInputSchema>;

export const generationTrashSummarySchema = z.object({
  resultCount: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative(),
  missingFiles: z.number().int().nonnegative(),
  unsafePaths: z.number().int().nonnegative()
});
export type GenerationTrashSummary = z.infer<typeof generationTrashSummarySchema>;

export const emptyGenerationTrashReportSchema = z.object({
  total: z.number().int().nonnegative(),
  purged: z.number().int().nonnegative(),
  missingFiles: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  freedBytes: z.number().int().nonnegative()
});
export type EmptyGenerationTrashReport = z.infer<typeof emptyGenerationTrashReportSchema>;

export const updateGenerationResultReviewInputSchema = z.object({
  resultId: z.string().uuid(),
  reviewState: z.enum(['undecided', 'accepted', 'rejected', 'preferred'])
});
export type UpdateGenerationResultReviewInput = z.infer<typeof updateGenerationResultReviewInputSchema>;

export const exportGenerationResultsInputSchema = z.object({
  resultIds: z.array(z.string().uuid()).min(1).max(10_000),
  presetId: z.string().uuid().nullable().default(null)
});

export type ExportGenerationResultsInput = z.infer<typeof exportGenerationResultsInputSchema>;

export const exportPresetSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(80),
  format: z.enum(['original', 'jpeg', 'png']),
  quality: z.number().int().min(1).max(100),
  maxDimension: z.number().int().min(256).max(20_000).nullable(),
  conflictPolicy: z.enum(['auto-rename', 'skip']),
  namingPattern: z.string().min(1).max(160),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative()
});
export type ExportPreset = z.infer<typeof exportPresetSchema>;

export const exportTaskPayloadSchema = z.object({
  resultIds: z.array(z.string().uuid()).min(1).max(10_000),
  destinationDirectory: z.string().trim().min(1).max(4_096),
  preset: exportPresetSchema.optional()
});

export type ExportTaskPayload = z.infer<typeof exportTaskPayloadSchema>;

export const saveExportPresetInputSchema = exportPresetSchema.omit({ id: true, createdAt: true, updatedAt: true }).extend({
  id: z.string().uuid().optional(),
  quality: z.number().int().min(1).max(100).optional().default(90),
  maxDimension: z.number().int().min(256).max(20_000).nullable().optional().default(null)
});
export type SaveExportPresetInput = z.input<typeof saveExportPresetInputSchema>;

export const exportProgressSchema = z.object({
  id: z.string().uuid().nullable(),
  canceled: z.boolean(),
  total: z.number().int().nonnegative(),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative()
});

export const exportReportSchema = exportProgressSchema.extend({
  files: z.array(z.object({ resultId: z.string().uuid(), fileName: z.string().min(1) })),
  failures: z.array(z.object({ resultId: z.string().uuid(), errorCode: z.string().min(1) }))
});

export type ExportProgress = z.infer<typeof exportProgressSchema>;
export type ExportReport = z.infer<typeof exportReportSchema>;

export const imageCacheStatsSchema = z.object({
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative()
});
export type ImageCacheStats = z.infer<typeof imageCacheStatsSchema>;
export const pruneImageCacheInputSchema = z.object({ maxBytes: z.number().int().nonnegative().max(100 * 1024 * 1024 * 1024) });

export * from './agent';
export const photoDevelopCurveChannels = ['rgb', 'red', 'green', 'blue'] as const;
export const photoDevelopHslColors = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const;
export const photoDevelopMaxCurvePoints = 16;
const photoDevelopCurveSchema = z.array(z.object({
  x: z.number().int().min(0).max(255),
  y: z.number().int().min(0).max(255)
})).min(2).max(photoDevelopMaxCurvePoints).refine(
  (points) => points[0]?.x === 0 && points.at(-1)?.x === 255
    && points.every((point, index) => index === 0 || point.x > points[index - 1]!.x),
  'Curve points must span 0–255 in strictly increasing input order'
);
const photoDevelopColorOffset = z.number().int().min(-100).max(100);
const photoDevelopHslSchema = z.object({ hue: photoDevelopColorOffset, saturation: photoDevelopColorOffset, lightness: photoDevelopColorOffset });
export const photoDevelopMaxMasks = 16;
export const photoDevelopGroups = ['light', 'whiteBalance', 'film', 'color', 'curves', 'hsl', 'detail'] as const;
export type PhotoDevelopGroup = typeof photoDevelopGroups[number];
const photoDevelopPointSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });
export const photoDevelopMaxMaskComponents = 128;
export const photoDevelopMaxBrushPoints = 1024;
export const photoDevelopPersonRegions = ['person', 'background', 'face', 'body', 'hair', 'clothes'] as const;
export const photoDevelopSceneRegions = ['sky', 'grass', 'ground', 'road', 'water', 'trees'] as const;
export const photoDevelopSemanticRegions = [...photoDevelopPersonRegions, ...photoDevelopSceneRegions] as const;
export const photoDevelopLocalSliders = ['contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'saturation'] as const;
const photoDevelopMaskShapes = [
  z.object({
    kind: z.enum(['linear', 'radial']), start: photoDevelopPointSchema, end: photoDevelopPointSchema,
    feather: z.number().min(0.01).max(1)
  }).refine(({ kind, start, end }) => kind === 'linear'
    ? Math.hypot(end.x - start.x, end.y - start.y) >= 0.005
    : Math.min(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) >= 0.005,
  'The gradient must cover a nonzero image region'),
  z.object({ kind: z.literal('brush'), points: z.array(photoDevelopPointSchema).min(1).max(photoDevelopMaxBrushPoints),
    radius: z.number().min(0.005).max(0.2), feather: z.number().min(0.01).max(1) }),
  z.object({ kind: z.enum(['color', 'luminance']), sample: photoDevelopPointSchema,
    tolerance: z.number().min(0.01).max(1) }),
  z.object({ kind: z.literal('semantic'), region: z.enum(photoDevelopSemanticRegions), anchor: photoDevelopPointSchema.optional() })
] as const;
const photoDevelopMaskShapeSchema = z.union(photoDevelopMaskShapes);
const photoDevelopMaskComponentSchema = z.object({
  operation: z.enum(['add', 'subtract', 'intersect']), shape: photoDevelopMaskShapeSchema
});
const photoDevelopMaskSchema = photoDevelopMaskShapeSchema.and(z.object({
  id: z.uuid(),
  exposure: z.number().min(-4).max(4),
  local: z.partialRecord(z.enum(photoDevelopLocalSliders), photoDevelopColorOffset).optional(),
  inverted: z.boolean(),
  enabled: z.boolean(),
  components: z.array(photoDevelopMaskComponentSchema).max(photoDevelopMaxMaskComponents).optional()
}));
export type PhotoDevelopMask = z.infer<typeof photoDevelopMaskSchema>;
export type PhotoDevelopMaskShape = z.infer<typeof photoDevelopMaskShapeSchema>;
export type PhotoDevelopMaskComponent = z.infer<typeof photoDevelopMaskComponentSchema>;
export type PhotoDevelopSemanticRegion = typeof photoDevelopSemanticRegions[number];

const cropRectSchema = z.object({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().min(.01).max(1), height: z.number().min(.01).max(1)
}).refine(({ x, y, width, height }) => x + width <= 1.000001 && y + height <= 1.000001);
const photoDevelopGeometrySchema = z.object({
  crop: cropRectSchema, turns: z.number().int().min(0).max(3),
  angle: z.number().min(-45).max(45), flipX: z.boolean(), flipY: z.boolean()
});
export type PhotoDevelopCropRect = z.infer<typeof cropRectSchema>;
export type PhotoDevelopGeometry = z.infer<typeof photoDevelopGeometrySchema>;
const detailAmount = z.number().int().min(0).max(100);
const photoDevelopDetailSchema = z.object({
  sharpening: z.number().int().min(0).max(150), radius: z.number().min(.5).max(3),
  sharpDetail: detailAmount, masking: detailAmount,
  luminance: detailAmount, luminanceDetail: detailAmount, luminanceContrast: detailAmount,
  color: detailAmount, colorDetail: detailAmount, colorSmoothness: detailAmount
});
export type PhotoDevelopDetail = z.infer<typeof photoDevelopDetailSchema>;

export const photoDevelopAdjustmentsSchema = z.object({
  exposure: z.number().min(-4).max(4),
  contrast: z.number().int().min(-100).max(100).default(0),
  highlights: z.number().int().min(-100).max(100).default(0),
  shadows: z.number().int().min(-100).max(100).default(0),
  whites: z.number().int().min(-100).max(100).default(0),
  blacks: z.number().int().min(-100).max(100).default(0),
  temperature: z.number().min(-1).max(1),
  tint: z.number().min(-1).max(1),
  preset: z.enum(['none', 'warm', 'mono']),
  strength: z.number().min(0).max(1),
  curves: z.partialRecord(z.enum(photoDevelopCurveChannels), photoDevelopCurveSchema).default({}),
  hsl: z.partialRecord(z.enum(photoDevelopHslColors), photoDevelopHslSchema).default({}),
  color: z.object({ vibrance: photoDevelopColorOffset, saturation: photoDevelopColorOffset }).optional(),
  geometry: photoDevelopGeometrySchema.optional(),
  detail: photoDevelopDetailSchema.optional(),
  film: z.object({
    stock: z.enum(['kodak_portra_400', 'kodak_ektar_100']),
    paper: z.enum(['kodak_portra_endura', 'kodak_ektacolor_edge']),
    grain: z.boolean(),
    halation: z.boolean()
  }).optional(),
  artwork: artworkLayersSchema.optional(),
  bypassed: z.partialRecord(z.enum(photoDevelopGroups), z.literal(true)).default({}),
  masks: z.array(photoDevelopMaskSchema).max(photoDevelopMaxMasks).refine(
    (masks) => new Set(masks.map(({ id }) => id)).size === masks.length, 'Duplicate mask IDs').default([])
});
export const photoDevelopRequestSchema = z.object({
  sessionId: z.uuid(),
  sourceId: z.string().min(1).max(256),
  adjustments: photoDevelopAdjustmentsSchema
});
export type PhotoDevelopRequest = z.infer<typeof photoDevelopRequestSchema>;
export const maskedDevelopSnapshotSchema = z.object({
  sourceAssetId: z.string().min(1).max(256),
  sizeBytes: z.number().int().nonnegative(),
  modifiedAt: z.number().nonnegative(),
  changeTime: z.number().nonnegative(),
  adjustments: photoDevelopAdjustmentsSchema,
  maskId: z.uuid(),
  protectMask: z.boolean().default(true)
}).refine((snapshot) => snapshot.adjustments.masks.some((mask) => mask.id === snapshot.maskId), 'Protection mask is required');
export type MaskedDevelopSnapshot = z.infer<typeof maskedDevelopSnapshotSchema>;
export const photoDevelopDiagnosticSchema = z.enum(['clipping', 'whites', 'blacks', 'sharpMask']);
export type PhotoDevelopDiagnostic = z.infer<typeof photoDevelopDiagnosticSchema>;
export type PhotoDevelopPreviewRequest = PhotoDevelopRequest & { diagnostic?: PhotoDevelopDiagnostic; overlayMaskId?: string; detectRegions?: boolean; editCrop?: boolean; draft?: boolean };
export type PhotoDevelopAdjustments = z.infer<typeof photoDevelopAdjustmentsSchema>;
export type PhotoDevelopSource = { id: string; fileName: string; format: string; raw: boolean; adjustments: PhotoDevelopAdjustments | null };
export type PhotoDevelopSave = PhotoDevelopRequest & {
  targetIds?: string[];
  changed?: (keyof PhotoDevelopAdjustments)[];
};
export type PhotoDevelopSelection = { assetIds: string[] };
export type PhotoDevelopAction = 'copy' | 'paste' | 'reset';
export type PhotoDevelopExport = { paths: string[]; failed: number };

export type PhotoDevelopFrame = {
  sourceWidth: number; sourceHeight: number; matrix: [number, number, number, number, number, number];
};
export type PhotoDevelopPreview = { url: string; width: number; height: number; optics: boolean; frame?: PhotoDevelopFrame; maskUrl?: string; maskWarning?: string; maskRegions?: PhotoDevelopSemanticRegion[] };

export interface DesktopApi {
  openPhotoDevelop(assetId: string): Promise<{ sessionId: string; sources: PhotoDevelopSource[]; semanticAvailable: boolean; sceneAvailable: boolean; backgroundAvailable: boolean; filmAvailable: boolean }>;
  getPhotoArtwork(assetId: string): Promise<ArtworkLayer[]>;
  savePhotoArtwork(request: { assetId: string; layers: ArtworkLayer[] }): Promise<void>;
  savePhotoDevelop(request: PhotoDevelopSave): Promise<void>;
  flushPhotoDevelop(): Promise<void>;
  previewPhotoDevelop(request: PhotoDevelopPreviewRequest): Promise<PhotoDevelopPreview | null>;
  warmPhotoDevelop(sessionId: string, assetId: string): Promise<void>;
  exportPhotoDevelop(input: PhotoDevelopSelection): Promise<PhotoDevelopExport | null>;
  compositePhotoDevelop(input: PhotoDevelopRequest & { maskId: string; protectMask: boolean }): Promise<string | null>;
  generatePhotoDevelopBackground(input: PhotoDevelopRequest & { maskId: string; providerProfileId: string; prompt: string; protectMask: boolean }): Promise<string>;
  editPhotoDevelopSelection(input: PhotoDevelopSelection & { action: PhotoDevelopAction }): Promise<number>;
  getPhotoDevelopMarks(assetIds: string[]): Promise<string[]>;
  onPhotoDevelopChanged(listener: (assetIds: string[], refresh: boolean) => void): () => void;
  closePhotoDevelop(sessionId: string): Promise<void>;
  exportVideoEdit(input: VideoEditInput): Promise<VideoEditResult | null>;
  videoFilmAvailable(): Promise<boolean>;
  videoFilmLut(): Promise<VideoFilmLut>;
  listVideoProjects(): Promise<VideoProject[]>;
  listVideoHighlights(assetId: string): Promise<VideoHighlight[]>;
  editVideoHighlight(input: VideoHighlightEdit): Promise<VideoHighlight[]>;
  onVideoAnalysisChanged(listener: (assetId: string) => void): () => void;
  getVideoProjectDirectory(): Promise<string>;
  chooseVideoProjectDirectory(): Promise<{ path: string; cleanupPending: boolean } | null>;
  openSourceVideoProject(input: { assetId: string; draft?: VideoProjectTimeline }): Promise<VideoProject>;
  createVideoProject(input: { title: string; timeline?: VideoProjectTimeline }): Promise<VideoProject>;
  saveVideoProject(input: Pick<VideoProject, 'id' | 'title' | 'timeline' | 'revision'>): Promise<VideoProject>;
  deleteVideoProject(id: string): Promise<boolean>;
  renderAutoFilm(id: string): Promise<VideoProject>;
  startAutoFilms(input: AutoFilmInput): Promise<void>;
  copyAutoFilmHandoff(input: AutoFilmInput): Promise<void>;
  getAutoFilmProgress(): Promise<AutoFilmProgress>;
  importVideoProjectResource(kind: 'lut' | 'music'): Promise<{ id: string; name: string } | null>;
  restoreVideoEdit(input: VideoEditRestoreInput): Promise<void>;
  getCacheActivity(): Promise<CacheActivity>;
  cancelPreviewRequest(requestId: string): void;
  createAgentSession(input: { assetIds: string[] }): Promise<AgentSession>;
  getMcpStatus(): Promise<McpStatus>;
  setMcpEnabled(enabled: boolean): Promise<McpStatus>;
  listAgentSessions(): Promise<AgentSessionSummary[]>;
  getAgentSession(id: string): Promise<AgentSession>;
  deleteAgentSession(id: string): Promise<void>;
  sendAgentMessage(input: { sessionId: string; text: string; assetIds?: string[] }): Promise<AgentSession>;
  controlAgentSession(input: { sessionId: string; action: 'pause' | 'resume' | 'cancel' | 'approve' | 'reject'; callId?: string }): Promise<AgentSession>;
  getFileWorkflowConfig(): Promise<FileWorkflowConfig>;
  saveFileWorkflowConfig(input: FileWorkflowConfig): Promise<FileWorkflowConfig>;
  previewFileWorkflow(input: FileWorkflowScope & { config: FileWorkflowConfig }): Promise<CatalogAssetPage>;
  onCatalogChanged(listener: (updatedAssets?: CatalogAsset[], affectedRootId?: string, source?: 'watcher') => void): () => void;
  isCatalogEditLocked(assetIds: string[]): Promise<boolean>;
  onCatalogImportLockChanged(listener: () => void): () => void;
  onCatalogImportProgress(listener: (progress: CatalogImportProgress) => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  updateMenuState(state: MenuState): void;
  getAppInfo(): Promise<AppInfo>;
  getAppSettings(): Promise<AppSettings>;
  saveAppSettings(input: Partial<AppSettings>): Promise<AppSettings>;
  onDeveloperModeChanged(listener: (enabled: boolean) => void): () => void;
  getDiagnosticSnapshot(): Promise<DiagnosticSnapshot>;
  exportDiagnosticSnapshot(): Promise<DiagnosticExportResult>;
  runLibraryIntegrityCheck(): Promise<LibraryIntegrityReport>;
  backupDatabase(): Promise<DatabaseBackupResult>;
  backupLibrary(): Promise<LibraryBackupResult>;
  verifyLibraryBackup(): Promise<LibraryBackupVerificationResult>;
  restoreLibraryBackup(): Promise<LibraryRestoreResult>;
  getWorkspaceSession(): Promise<WorkspaceSession>;
  saveWorkspaceSession(session: WorkspaceSession): Promise<WorkspaceSession>;
  listCatalogAssets(): Promise<CatalogAsset[]>;
  listCatalogAssetPage(input: ListCatalogAssetsInput, diagnosticId?: string, previewWorkflow?: boolean): Promise<CatalogAssetPage>;
  startCatalogGrouping(id: string, input: ListCatalogAssetsInput, mode: CatalogGroupingMode, gap: number): Promise<CatalogGroupingPage | null>;
  resolveCatalogRawSources(assetIds: string[]): Promise<Array<CatalogAsset | null>>;
  resolveCatalogPreviewCompanion(assetId: string): Promise<CatalogAsset | null>;
  readCatalogGrouping(id: string, offset: number): Promise<CatalogGroupingPage | null>;
  catalogGroupingProgress(id: string): Promise<{ scanned: number; matching: boolean } | null>;
  cancelCatalogGrouping(id: string): Promise<void>;
  resolveCatalogAssetCount(token: string, diagnosticId?: string): Promise<number | null>;
  reportCatalogTiming(sample: PerformanceSample): void;
  listCatalogFolders(input?: { background?: boolean; includeUnindexed?: boolean }): Promise<CatalogFolder[]>;
  onCatalogFoldersRelocated(listener: (relocations: Array<[string, string]>) => void): () => void;
  onCatalogFolderNavigationChanged(listener: () => void): () => void;
  listCatalogFolderNavigation(input: { expandedIds: string[]; selectedFolderIds: string[] }): Promise<CatalogFolderNavigation>;
  listCatalogTags(): Promise<CatalogTag[]>;
  listCatalogTagChoices(): Promise<Pick<CatalogTag, 'id' | 'name'>[]>;
  deleteCatalogTag(tagId: DeleteCatalogTagInput): Promise<void>;
  listCatalogAlbums(): Promise<CatalogAlbum[]>;
  listCatalogSmartCollections(): Promise<CatalogSmartCollection[]>;
  saveCatalogSmartCollection(input: SaveSmartCollectionInput): Promise<CatalogSmartCollection>;
  deleteCatalogSmartCollection(id: string): Promise<void>;
  saveCatalogAlbum(input: SaveCatalogAlbumInput): Promise<CatalogAlbum>;
  deleteCatalogAlbum(albumId: string): Promise<void>;
  updateCatalogAlbumAssets(input: UpdateCatalogAlbumAssetsInput): Promise<CatalogAlbum>;
  updateCatalogMetadata(input: UpdateCatalogMetadataInput): Promise<CatalogAsset[]>;
  syncCatalogXmp(input: SyncCatalogXmpInput): Promise<SyncCatalogXmpReport>;
  refreshCatalogCache(input: RefreshCatalogCacheInput): Promise<{ processed: number; failed: number }>;
  chooseLightroomCatalog(): Promise<{ token: string; catalogName: string; sourceRoots: string[] } | null>;
  chooseLightroomTarget(): Promise<string | null>;
  previewLightroomImport(input: { token: string } & LightroomImportOptions): Promise<LightroomImportPreview>;
  applyLightroomImport(token: string): Promise<{ updated: number; skipped: number }>;
  updateCatalogTags(input: UpdateCatalogTagsInput): Promise<CatalogTag[]>;
  listCatalogSocialLinks(assetIds: string[]): Promise<CatalogSocialLinks>;
  onCatalogSocialLinksChanged(listener: () => void): () => void;
  updateCatalogSocialLink(input: UpdateSocialLinkInput): Promise<SocialLink | null>;
  moveCatalogAssets(input: MoveCatalogAssetsInput): Promise<MoveCatalogAssetsReport>;
  copyCatalogAssets(input: CopyCatalogAssetsInput): Promise<CopyCatalogAssetsReport>;
  actOnDisplayedFile(item: CopyDisplayedFilesInput['items'][number], action: 'open' | 'reveal' | 'copy-path'): Promise<void>;
  copyDisplayedFiles(input: CopyDisplayedFilesInput): Promise<number>;
  copyDisplayedImage(input: CopyDisplayedFilesInput): Promise<void>;
  importExternalMedia(input: { paths: string[]; targetFolderId?: string | null }): Promise<number>;
  pasteExternalMedia(input: { targetFolderId?: string | null }): Promise<number>;
  startDisplayedFilesDrag(input: CopyDisplayedFilesInput, requestId: string): void;
  canStartDisplayedFilesDrag(input: CopyDisplayedFilesInput): boolean;
  onDisplayedFilesDrag(listener: (requestId: string, paths: string[], preparing?: boolean) => void): () => void;
  previewCatalogCompanions(assetIds: string[]): Promise<CatalogCompanionPreview>;
  renameCatalogAsset(input: RenameCatalogAssetInput): Promise<RenameCatalogAssetReport>;
  renameCatalogAssets(input: RenameCatalogAssetsInput): Promise<RenameCatalogAssetsReport>;
  removeCatalogAssets(input: CatalogAssetRemovalInput): Promise<CatalogAssetRemovalReport>;
  trashCatalogAssets(input: CatalogAssetRemovalInput): Promise<CatalogAssetRemovalReport>;
  listFileOperationHistory(): Promise<FileOperationHistoryItem[]>;
  listBackgroundFileTasks(): Promise<BackgroundFileTask[]>;
  setCatalogDimensionIndexPaused(paused: boolean): Promise<void>;
  reportUserActivity(): void;
  undoFileOperation(input: UndoFileOperationInput): Promise<UndoFileOperationReport>;
  importFolders(): Promise<CatalogSnapshot | null>;
  relinkCatalogFolder(folderId: string): Promise<RelinkCatalogFolderResult | null>;
  renameCatalogFolder(input: RenameCatalogFolderInput): Promise<RenameCatalogFolderResult>;
  createCatalogFolder(input: CreateCatalogFolderInput): Promise<RenameCatalogFolderResult>;
  moveCatalogFolder(input: MoveCatalogFolderInput): Promise<MoveCatalogFolderResult>;
  synchronizeCatalogFolder(folderId: string): Promise<CatalogFolderSyncReport>;
  setActiveCatalogFolders(folderIds: string[]): void;
  revealCatalogFolder(folderId: string): Promise<boolean>;
  unregisterCatalogFolder(input: UnregisterCatalogFolderInput): Promise<UnregisterCatalogFolderReport>;
  trashCatalogFolder(folderId: string): Promise<'trashed' | 'missing'>;
  revealCatalogAsset(assetId: string): Promise<boolean>;
  getFileDetails(assetId: string): Promise<FileDetails>;
  getCatalogVideoDuration(assetId: string): Promise<number | null>;
  getGenerationResultDetails(resultId: string): Promise<FileDetails>;
  getFileDetailsPage(assetIds: string[]): Promise<Record<string, FileDetails | null>>;
  openAssetExternally(assetId: string): Promise<void>;
  linkImageDirectory(assetId: string): Promise<void>;
  openImages(paths?: string[]): Promise<QuickViewSession | null>;
  takePendingOpenImages(): Promise<QuickViewSession | null>;
  listTemporaryMediaPage(input: TemporaryMediaPageInput): Promise<TemporaryMediaPage>;
  onOpenImages(listener: (session: QuickViewSession) => void): () => void;
  onOpenImagesProgress(listener: (session: QuickViewSession) => void): () => void;
  getDroppedFilePaths(files: File[]): string[];
  listProviderProfiles(): Promise<ProviderProfile[]>;
  saveProviderProfile(input: SaveProviderProfileInput): Promise<ProviderProfile>;
  deleteProviderProfile(profileId: string): Promise<void>;
  testProviderConnection(input: SaveProviderProfileInput): Promise<ConnectionTest>;
  listTaskPage(input: ListTaskPageInput): Promise<TaskPage>;
  listTaskGroupPage(input: TaskGroupPageInput): Promise<TaskGroupPage>;
  listTaskGroupMembers(input: TaskGroupMembersInput): Promise<TaskGroupMembersPage>;
  listTaskBatch(input: TaskBatchInput): Promise<PersistedTask[]>;
  getTask(taskId: string): Promise<PersistedTask | null>;
  enqueueTask(input: EnqueueTaskInput): Promise<PersistedTask>;
  cancelTask(taskId: string): Promise<PersistedTask>;
  deleteTasks(input: DeleteTasksInput): Promise<{ deletedIds: string[] }>;
  clearTaskHistory(input: ClearTaskHistoryInput): Promise<{ deletedTasks: number; deletedFileOperations: number; deletedBackgroundTasks: number }>;
  actOnTaskBatch(input: TaskBatchActionInput): Promise<number>;
  pauseTask(taskId: string): Promise<PersistedTask>;
  resumeTask(taskId: string): Promise<PersistedTask>;
  retryTask(taskId: string): Promise<PersistedTask>;
  retryFailedTasks(): Promise<number>;
  moveQueuedTask(input: MoveQueuedTaskInput): Promise<PersistedTask>;
  retryFailedGenerationTasks(input?: RetryFailedGenerationTasksInput): Promise<RetryFailedGenerationTasksReport>;
  updateQueuedGenerationTask(input: UpdateQueuedGenerationTaskInput): Promise<PersistedTask>;
  updateQueuedGenerationTasks(input: UpdateQueuedGenerationTasksInput): Promise<PersistedTask[]>;
  resizeQueuedGenerationBatch(input: ResizeQueuedGenerationBatchInput): Promise<PersistedTask[]>;
  listPromptTemplates(): Promise<PromptTemplate[]>;
  getPromptTemplate(templateId: string): Promise<PromptTemplate>;
  planGenerationShots(input: { prompt: string; count: number }): Promise<string[]>;
  savePromptTemplate(input: SavePromptTemplateInput): Promise<PromptTemplate>;
  archivePromptTemplate(templateId: string): Promise<void>;
  resumeTemplateCompilation(): Promise<void>;
  retryTemplateCompilation(templateId: string): Promise<void>;
  onTemplateCompilationChanged(listener: (active: ActiveTemplateCompilation) => void): () => void;
  editAnalysisText(input: EditAnalysisTextInput): Promise<AnalysisRevision>;
  listAnalysisRevisions(assetId: string): Promise<AnalysisRevision[]>;
  listGenerationResults(assetId: string): Promise<GenerationResult[]>;
  listGenerationFamily(assetId: string): Promise<GenerationResult[]>;
  listGenerationFamilyPage(assetIds: string[]): Promise<Record<string, GenerationResult[]>>;
  listGenerationCardSummaries(assetIds: string[]): Promise<Record<string, GenerationCardSummary>>;
  countGenerationFamilies(assetIds: string[]): Promise<Record<string, number>>;
  listGenerationResultsPage(assetIds: string[]): Promise<Record<string, GenerationResult[]>>;
  onGenerationResultsChanged(listener: (assetId: string) => void): () => void;
  listTrashedGenerationResults(assetId: string): Promise<TrashedGenerationResult[]>;
  trashGenerationResult(input: GenerationResultIdInput): Promise<TrashedGenerationResult>;
  restoreGenerationResult(input: GenerationResultIdInput): Promise<GenerationResult>;
  getGenerationTrashSummary(): Promise<GenerationTrashSummary>;
  emptyGenerationTrash(): Promise<EmptyGenerationTrashReport>;
  updateGenerationResultReview(input: UpdateGenerationResultReviewInput): Promise<GenerationResult>;
  revealGenerationResult(resultId: string): Promise<boolean>;
  exportGenerationResults(input: ExportGenerationResultsInput): Promise<PersistedTask | null>;
  getExportTaskReport(taskId: string): Promise<ExportReport | null>;
  revealExportDestination(taskId: string): Promise<boolean>;
  listExportPresets(): Promise<ExportPreset[]>;
  saveExportPreset(input: SaveExportPresetInput): Promise<ExportPreset>;
  deleteExportPreset(presetId: string): Promise<void>;
  getImageCacheStats(): Promise<ImageCacheStats>;
  pruneImageCache(input: z.input<typeof pruneImageCacheInputSchema>): Promise<{ removedFiles: number; removedBytes: number }>;
  clearFolderImageCache(folderId: string): Promise<{ removedFiles: number; removedBytes: number }>;
}
