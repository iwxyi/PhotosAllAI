import { parentPort, workerData } from 'node:worker_threads';
import { CatalogService } from './catalog-service';

export type CatalogImportWorkerMessage =
  | { type: 'progress'; processed: number; folderId: string; changed: boolean }
  | { type: 'done'; importedCount: number };

async function runImport(): Promise<void> {
  const port = parentPort;
  if (!port) throw new Error('Catalog importer requires a worker thread');
  const { databasePath, paths } = workerData as { databasePath: string; paths: string[] };
  const catalog = new CatalogService(databasePath, 'pending', true);
  let importedCount: number;
  try {
    importedCount = await catalog.importFolders(paths, undefined, (processed, _imported, folderId, changed) => {
      port.postMessage({ type: 'progress', processed, folderId, changed } satisfies CatalogImportWorkerMessage);
    });
  } finally {
    catalog.close();
  }
  port.postMessage({ type: 'done', importedCount } satisfies CatalogImportWorkerMessage);
}

await runImport();
