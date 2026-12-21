import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { cp, mkdtemp, realpath, rm } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { videoEditInputSchema, videoProjectSchema, type VideoProject, type VideoProjectTimeline } from '@photoallisai/contracts';
import { z } from 'zod';
import { exportVideoEdit } from './video-edit-service';
import { runFilmMedia } from './auto-film-media';

const musicExtensions = ['.mp3', '.m4a', '.wav', '.ogg', '.aac'];
export type ProjectResource = 'lut' | 'music';
export const videoProjectId = z.string().uuid();

export class VideoProjects {
  readonly rendering = new Set<string>();
  private migration: Promise<{ path: string; cleanupPending: boolean }> | undefined;
  private root: string;

  get directory() { return this.root; }
  get moving() { return Boolean(this.migration); }
  private get files() { return join(this.root, 'projects'); }
  private get media() { return join(this.root, 'media'); }

  constructor(root: string, private readonly resolveAsset: (id: string) => string | null,
    private readonly directorySetting?: string) {
    const configured = directorySetting && existsSync(directorySetting) ? readFileSync(directorySetting, 'utf8') : undefined;
    this.root = configured && isAbsolute(configured) ? configured : root;
    if (this.root === root) {
      mkdirSync(this.files, { recursive: true });
      mkdirSync(this.media, { recursive: true });
    }
  }

  async ready() { await this.migration?.catch(() => undefined); }

  moveDirectory(target: string): Promise<{ path: string; cleanupPending: boolean }> {
    if (this.migration || this.rendering.size) throw new Error('请等待当前视频工程操作完成');
    const move = this.migrate(target).finally(() => { this.migration = undefined; });
    this.migration = move;
    return move;
  }

  private async migrate(target: string): Promise<{ path: string; cleanupPending: boolean }> {
    const setting = this.directorySetting;
    if (!setting) throw new Error('无法保存视频工程目录设置');
    const [source, destination] = await Promise.all([realpath(this.root), realpath(target)]);
    if (source === destination) return { path: this.root, cleanupPending: false };
    const contains = (parent: string, child: string) => {
      const fromParent = relative(parent, child);
      return fromParent !== '..' && !fromParent.startsWith('..' + sep) && !isAbsolute(fromParent);
    };
    const directories = ['projects', 'media'];
    if (directories.some((name) => contains(join(source, name), destination))) {
      throw new Error('请在当前工程的数据文件夹之外选择迁移位置');
    }
    const checkDestination = () => {
      if (directories.some((name) => existsSync(join(destination, name)))) throw new Error('目标目录已有 projects 或 media 文件夹，请选择其他目录');
    };
    checkDestination();
    const staging = await mkdtemp(join(destination, '.photoallisai-projects-'));
    const installed: string[] = [];
    const nextSetting = setting + '.tmp';
    try {
      for (const name of directories) await cp(join(source, name), join(staging, name), { recursive: true, errorOnExist: true, force: false });
      checkDestination();
      for (const name of directories) {
        const path = join(destination, name);
        // Reserve the destination first so a concurrent creator is never overwritten.
        mkdirSync(path);
        installed.push(path);
        const stagedDirectory = join(staging, name);
        for (const entry of readdirSync(stagedDirectory)) renameSync(join(stagedDirectory, entry), join(path, entry));
      }
      mkdirSync(dirname(setting), { recursive: true });
      writeFileSync(nextSetting, destination, 'utf8');
      renameSync(nextSetting, setting);
      this.root = destination;
    } catch (error) {
      await Promise.allSettled([...installed, nextSetting].map((path) => rm(path, { recursive: true, force: true })));
      throw error;
    } finally {
      await rm(staging, { force: true, recursive: true }).catch((error: unknown) => console.error('[video projects] staging cleanup', error));
    }
    const cleanup = await Promise.allSettled(directories.map((name) => rm(join(source, name), { recursive: true, force: true })));
    return { path: destination, cleanupPending: cleanup.some((result) => result.status === 'rejected') };
  }

  private file(id: string) { return join(this.files, videoProjectId.parse(id) + '.json'); }

  private write(project: VideoProject): VideoProject {
    const file = this.file(project.id);
    const next = file + '.tmp';
    writeFileSync(next, JSON.stringify(project, null, 2), 'utf8');
    renameSync(next, file);
    return project;
  }

  get(id: string): VideoProject {
    const file = this.file(id);
    if (!existsSync(file)) throw new Error('找不到视频工程');
    return videoProjectSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  }

  list(): VideoProject[] {
    const projects: VideoProject[] = [];
    for (const name of readdirSync(this.files)) {
      if (!name.endsWith('.json')) continue;
      const id = videoProjectId.safeParse(name.slice(0, -5));
      if (!id.success) continue;
      try { projects.push(this.get(id.data)); }
      catch (error) { console.error('[video projects] Unable to read project', name, error); }
    }
    return projects.sort((left, right) => right.updatedAt - left.updatedAt);
  }

  findSource(assetId: string): VideoProject | undefined {
    return this.list().find((project) => project.sourceAssetId === assetId);
  }

  create(title: string, timeline: VideoProjectTimeline = { clips: [], ratio: 'original' }, story?: VideoProject['story'], sourceAssetId?: string): VideoProject {
    const now = Date.now();
    return this.write(videoProjectSchema.parse({
      id: randomUUID(), sourceAssetId, kind: story ? 'automatic' : 'manual', title, timeline, story, revision: 0, createdAt: now, updatedAt: now
    }));
  }

  save(input: Pick<VideoProject, 'id' | 'title' | 'timeline' | 'revision'>): VideoProject {
    const project = this.get(input.id);
    if (input.revision !== project.revision) throw new Error('工程已在其他窗口更新，请重新打开后编辑');
    return this.write({ ...project, title: input.title, timeline: input.timeline, revision: project.revision + 1, updatedAt: Date.now() });
  }

  delete(id: string): void {
    if (this.rendering.has(id)) throw new Error('请等待工程渲染完成');
    rmSync(this.file(id));
  }

  importResource(kind: ProjectResource, source: string, name: string): { id: string; name: string } {
    const extension = extname(source).toLowerCase();
    const allowed = kind === 'lut' ? ['.cube'] : musicExtensions;
    if (!allowed.includes(extension)) throw new Error('不支持的文件格式');
    if (kind === 'lut') {
      const data = readFileSync(source, 'utf8');
      if (!/^\s*LUT_3D_SIZE\s+(?:[2-9]|[1-5]\d|6[0-5])\s*$/mu.test(data)) throw new Error('请选择有效的 3D .cube LUT（尺寸 2–65）');
    } else if (!name) throw new Error('请选择配乐文件');
    const id = randomUUID();
    copyFileSync(source, join(this.media, id + extension));
    return { id, name };
  }

  resource = (kind: ProjectResource, id: string): string => {
    videoProjectId.parse(id);
    const extensions = kind === 'lut' ? ['.cube'] : musicExtensions;
    const file = extensions.map((extension) => join(this.media, id + extension)).find(existsSync);
    if (!file) throw new Error(kind === 'lut' ? '找不到 LUT 文件' : '找不到配乐文件');
    return file;
  };

  outputFile(version: string, poster = false): string {
    return join(this.media, videoProjectId.parse(version) + (poster ? '.jpg' : '.mp4'));
  }

  async renderTimeline(timeline: VideoProjectTimeline, destination: string): Promise<void> {
    const { clips, ratio, music } = timeline;
    const [width, height] = ratio.split(':').map(Number);
    const edit = videoEditInputSchema.parse({
      mode: 'new', encoding: 'h264', segments: clips, music,
      canvasAspect: width && height ? width / height : undefined
    });
    await exportVideoEdit(edit, this.resolveAsset, destination, this.resource);
  }

  async render(id: string): Promise<VideoProject> {
    const project = this.get(id);
    if (project.kind !== 'automatic') throw new Error('请选择自动剪辑工程');
    if (this.rendering.has(id)) throw new Error('这个工程正在渲染');
    this.rendering.add(id);
    const version = randomUUID();
    const output = this.outputFile(version);
    const poster = this.outputFile(version, true);
    try {
      await this.renderTimeline(project.timeline, output);
      const json = await runFilmMedia('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', output]);
      const duration = z.coerce.number().positive().parse(JSON.parse(json.toString()).format?.duration);
      await runFilmMedia('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(duration / 3), '-i', output,
        '-frames:v', '1', '-vf', 'scale=640:-2', '-y', poster]);
      const latest = this.get(id);
      const current = { ...latest };
      delete current.renderError;
      const updated = this.write({ ...current, output: { version, duration, revision: project.revision }, updatedAt: Date.now() });
      if (latest.output) {
        for (const oldFile of [this.outputFile(latest.output.version), this.outputFile(latest.output.version, true)]) {
          try { rmSync(oldFile, { force: true }); } catch (error) { console.error('[video projects] Unable to remove old render', error); }
        }
      }
      return updated;
    } catch (error) {
      rmSync(output, { force: true });
      rmSync(poster, { force: true });
      this.write({ ...this.get(id), renderError: (error instanceof Error ? error.message : String(error)).slice(0, 1500) });
      throw error;
    } finally {
      this.rendering.delete(id);
    }
  }
}
