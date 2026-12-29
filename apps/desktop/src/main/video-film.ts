import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { VideoFilmLut } from '@photoallisai/contracts';
import { rawDevelopInterpreter, rawDevelopScript, spektraLabDirectory } from './raw-develop-runtime';

function filmRuntime() {
  const interpreter = rawDevelopInterpreter();
  const directory = interpreter && spektraLabDirectory(interpreter);
  return interpreter && directory ? { interpreter, directory } : null;
}

export function videoFilmAvailable(): boolean {
  return Boolean(filmRuntime());
}

const size = 33;
let lut: Promise<VideoFilmLut> | undefined;

export function videoFilmLut(): Promise<VideoFilmLut> {
  const runtime = filmRuntime();
  if (!runtime) return Promise.reject(new Error('当前未配置 SpektraLab 胶片引擎。'));
  if (!lut) {
    lut = promisify(execFile)(runtime.interpreter, ['-I', rawDevelopScript('film.py'), runtime.directory, String(size)], {
      encoding: 'buffer', timeout: 30_000, maxBuffer: 512 * 1024
    }).then(({ stdout }) => {
      if (stdout.length !== size ** 3 * 6) throw new Error('胶片引擎返回了无效的 LUT。');
      const rgb = new Uint16Array(size ** 3 * 3);
      for (let i = 0; i < rgb.length; i++) rgb[i] = stdout.readUInt16LE(i * 2);
      return { size, rgb };
    }).catch((cause: unknown) => {
      lut = undefined;
      throw new Error('无法生成视频胶片 LUT，请检查本机 SpektraLab 引擎。', { cause });
    });
  }
  return lut;
}
