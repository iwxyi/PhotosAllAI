import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { app } from 'electron';

export function rawDevelopInterpreter(): string | undefined {
  const binary = process.platform === 'win32' ? join('Scripts', 'python.exe') : join('bin', 'python');
  return process.env.PHOTOALLISAI_RAW_PYTHON
    ?? [join(app.getPath('userData'), 'raw-develop', binary), resolve(__dirname, '../../../../.cache/raw-develop', binary)].find(existsSync);
}

export function rawDevelopScript(file: 'render.py' | 'film.py'): string {
  return app.isPackaged ? join(process.resourcesPath, 'raw-develop', file) : resolve(__dirname, '../../raw-develop', file);
}

export function spektraLabDirectory(interpreter: string): string | undefined {
  if (process.platform !== 'darwin') return undefined;
  const root = process.env.PHOTOALLISAI_SPEKTRALAB ?? resolve(dirname(interpreter), '../spektralab');
  return existsSync(join(root, 'libspektralab_engine.dylib'))
    && existsSync(join(root, 'EngineResources', 'spektralab.metallib')) ? root : undefined;
}
