import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { VideoProjects } from './video-projects';

let temp: string;
beforeEach(async () => { temp = await mkdtemp(join(tmpdir(), 'photoallisai-video-projects-')); });
afterEach(async () => { await rm(temp, { recursive: true, force: true }); });

it('moves project data and reads the new directory after restarting', async () => {
  const original = join(temp, 'original');
  const destination = join(original, 'new');
  const setting = join(temp, 'settings', 'video-project-directory');
  const projects = new VideoProjects(original, () => null, setting);
  await mkdir(destination);
  const project = projects.create('视频.mp4', undefined, undefined, 'source-id');
  const musicFile = join(temp, 'music.mp3');
  await writeFile(musicFile, 'resource');
  const music = projects.importResource('music', musicFile, 'music.mp3');
  await writeFile(join(original, 'unrelated.txt'), 'keep');
  expect(await projects.moveDirectory(destination)).toEqual({ path: await realpath(destination), cleanupPending: false });
  expect(existsSync(join(original, 'projects'))).toBe(false);
  expect(existsSync(join(original, 'media'))).toBe(false);
  expect(await readFile(join(original, 'unrelated.txt'), 'utf8')).toBe('keep');
  const reopened = new VideoProjects(original, () => null, setting);
  expect(reopened.findSource('source-id')).toEqual(project);
  expect(await readFile(reopened.resource('music', music.id), 'utf8')).toBe('resource');
  expect(reopened.save({ ...project, title: '新工程名' }).id).toBe(project.id);
  expect(new VideoProjects(original, () => null, setting).get(project.id).title).toBe('新工程名');
});

it('preserves the active directory if saving the new location fails', async () => {
  const original = join(temp, 'original');
  const destination = join(temp, 'new');
  const blockedParent = join(temp, 'not-a-folder');
  const projects = new VideoProjects(original, () => null, join(blockedParent, 'directory'));
  const project = projects.create('仍在原目录');
  await mkdir(destination);
  await writeFile(blockedParent, 'block writes');
  await expect(projects.moveDirectory(destination)).rejects.toThrow();
  expect(projects.directory).toBe(original);
  expect(projects.get(project.id)).toEqual(project);
  expect(existsSync(join(destination, 'projects'))).toBe(false);
  expect(existsSync(join(destination, 'media'))).toBe(false);
});
