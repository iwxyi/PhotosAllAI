import { createRequire } from 'node:module';
import { sep } from 'node:path';

const require = createRequire(import.meta.url);

export function bundledVideoBinary(name: 'ffmpeg' | 'ffprobe'): string {
  const module = (name === 'ffprobe' ? require('ffprobe-static') : require('@ffmpeg-installer/ffmpeg')) as { path: string };
  return module.path.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`);
}
