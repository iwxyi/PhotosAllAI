/// <reference types="vite/client" />

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AutoFilmInput, CatalogAsset } from '@photoallisai/contracts';
import { z } from 'zod';
import instructions from '../../../../docs/external-film-agent.md?raw';
import { filmSchema, reviewWindowSchema, type ReviewRecord } from './auto-film-director';
import type { AutoFilms, PreparedAutoFilm } from './auto-films';

const submitSchema = z.object({
  films: z.array(filmSchema).max(8),
  note: z.string().max(600),
  reviewSummary: z.string().max(700).optional()
});
const planSchema = z.toJSONSchema(submitSchema);
const taskLifetime = 2 * 60 * 60 * 1000;
type Receipt = {
  summary: string;
  projects: Array<{ id: string; title: string; output: { duration: number } | undefined; roughCut: unknown; renderError: string | undefined }>;
};
type Task = {
  token: string; expires: number;
  input: AutoFilmInput; assets: CatalogAsset[];
  stage: 'waiting' | 'preparing' | 'ready' | 'publishing' | 'done' | 'failed';
  prepared?: PreparedAutoFilm; reviewed: ReviewRecord[]; reviewsInFlight: number;
  receipt?: Receipt; error?: string;
};

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (!request.headers['content-type']?.toLowerCase().startsWith('application/json')) {
    throw new RequestError(415, '需要 application/json');
  }
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 1024 * 1024) {
      request.resume();
      throw new RequestError(413, '请求内容过大');
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError(400, 'JSON 格式有误'); }
}

function json(response: ServerResponse, status: number, data: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

/** A copied task grants local access only to its frozen material set and a new automatic project. */
export class ExternalFilms {
  private task: Task | undefined;
  private binding: Promise<string> | undefined;
  private readonly http = createServer((request, response) => {
    void this.handle(request, response).catch((error: unknown) => {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof RequestError) json(response, error.status, { error: error.message });
      else {
        console.error('[external film]', error);
        json(response, 500, { error: '剪辑工具执行失败' });
      }
    });
  });

  constructor(private readonly films: AutoFilms) {
    this.http.requestTimeout = 15_000;
    this.http.headersTimeout = 10_000;
  }

  get pending(): boolean {
    const task = this.task;
    return !!task && task.expires > Date.now() && task.stage !== 'done' && task.stage !== 'failed';
  }

  async handoff(input: AutoFilmInput): Promise<string> {
    if (this.films.progress.active || this.task?.reviewsInFlight) throw new Error('请等待当前剪辑处理完成');
    const assets = this.films.collectAssets(input);
    if (!this.binding) this.binding = this.listen().catch((error: unknown) => { this.binding = undefined; throw error; });
    const base = await this.binding;
    if (this.films.progress.active || this.task?.reviewsInFlight) throw new Error('请等待当前剪辑处理完成');
    const token = randomBytes(32).toString('hex');
    this.task = { token, expires: Date.now() + taskLifetime, input, assets, stage: 'waiting', reviewed: [], reviewsInFlight: 0 };
    this.films.progress = { active: false, text: '已复制剪辑指令，粘贴到外部 Agent 即可开始' };
    return `${instructions.trim()}

## 当前任务连接

本机任务地址 ${base}
任务令牌 ${token}

先执行：
curl -fsS -H 'Authorization: Bearer ${token}' '${base}/evidence'
`;
  }

  async stop(): Promise<void> {
    this.task = undefined;
    await this.binding?.catch(() => undefined);
    if (this.http.listening) await new Promise<void>((resolve) => this.http.close(() => resolve()));
  }

  private async listen(): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      this.http.once('error', reject);
      this.http.listen(0, '127.0.0.1', () => {
        this.http.removeListener('error', reject);
        resolve();
      });
    });
    const address = this.http.address();
    if (!address || typeof address === 'string') throw new Error('无法启动本机剪辑连接');
    return `http://127.0.0.1:${address.port}`;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.headers.origin || request.headers.host !== `127.0.0.1:${(this.http.address() as { port: number }).port}`) {
      throw new RequestError(403, '只接受本机终端请求');
    }
    const task = this.task;
    if (!task) throw new RequestError(401, '没有可用的剪辑任务');
    const supplied = Buffer.from(request.headers.authorization ?? '');
    const expected = Buffer.from(`Bearer ${task.token}`);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new RequestError(401, '剪辑任务令牌无效');
    if (task.expires <= Date.now() && task.stage !== 'publishing' && task.stage !== 'preparing') {
      throw new RequestError(410, '剪辑任务已过期，请从应用重新复制');
    }
    if (request.method === 'GET' && request.url === '/status') {
      json(response, 200, { stage: task.stage, ...task.receipt, error: task.error });
      return;
    }
    if (request.method === 'GET' && request.url === '/evidence') {
      if (task.stage === 'waiting') this.prepare(task);
      if (task.stage === 'preparing') { json(response, 202, { stage: task.stage }); return; }
      if (!task.prepared) throw new RequestError(409, task.error ?? '素材分析未就绪');
      json(response, 200, { requirement: task.input.requirement, evidence: task.prepared.evidence, unavailable: task.prepared.unavailable, planSchema });
      return;
    }
    if (request.method !== 'POST' || (request.url !== '/review' && request.url !== '/submit')) throw new RequestError(404, '没有这个剪辑工具');
    const body = await readJson(request);
    if (task !== this.task) throw new RequestError(410, '剪辑任务已被更新');
    if (request.url === '/submit' && (task.stage === 'publishing' || task.receipt)) {
      json(response, task.receipt ? 200 : 202, { stage: task.stage, ...task.receipt });
      return;
    }
    const prepared = task.prepared;
    if (task.stage !== 'ready' || !prepared) throw new RequestError(409, task.error ?? '剪辑任务未就绪，请查看 /status');

    if (request.url === '/review') {
      const window = reviewWindowSchema.safeParse(body);
      if (!window.success) throw new RequestError(400, '请提供素材 ID、开始、结束和回看问题');
      if (task.reviewsInFlight >= 3) throw new RequestError(429, '当前有三个回看请求正在处理，请稍后重试');
      task.reviewsInFlight++;
      try {
        const result = await this.films.reviewExternal(prepared, window.data, AbortSignal.timeout(30_000));
        if (!result) throw new RequestError(422, '无法回看该素材或区间，请检查素材范围和原片时长');
        task.reviewed.push(result.reviewed);
        if (task.reviewed.length > 8) task.reviewed.shift();
        response.writeHead(200, {
          'Content-Type': result.mime, 'Cache-Control': 'no-store', 'X-Film-Review': encodeURIComponent(result.metadata)
        }).end(result.image);
      } finally { task.reviewsInFlight--; }
      return;
    }

    if (this.films.progress.active || task.reviewsInFlight) throw new RequestError(409, '应用正处理另一项剪辑工作，请稍后提交');
    const plan = submitSchema.safeParse(body);
    if (!plan.success) { json(response, 422, { problems: plan.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) }); return; }
    const problems = this.films.externalProblems(plan.data.films, prepared);
    if (problems.length) { json(response, 422, { problems }); return; }
    task.stage = 'publishing';
    this.films.progress = { active: true, text: '正在检查外部 Agent 的剪辑方案' };
    void this.publish(task, prepared, plan.data);
    json(response, 202, { stage: task.stage });
  }

  private prepare(task: Task): void {
    if (this.films.progress.active) throw new RequestError(409, '应用正处理另一批成片，请稍后读取素材');
    task.stage = 'preparing';
    this.films.progress = { active: true, text: '正在为外部 Agent 准备素材分析' };
    void this.films.prepare(task.assets, new AbortController().signal).then((prepared) => {
      task.prepared = prepared;
      task.stage = 'ready';
      task.expires = Date.now() + taskLifetime;
      this.films.progress = { active: false, text: '外部 Agent 正在选镜，可继续使用应用' };
    }, (error: unknown) => this.fail(task, error));
  }

  private async publish(task: Task, prepared: PreparedAutoFilm, plan: z.infer<typeof submitSchema>): Promise<void> {
    try {
      const result = await this.films.publish(task.input, prepared, {
        ...plan, reviewSummary: plan.reviewSummary ?? '', reviewed: task.reviewed, warnings: []
      }, new AbortController().signal, true);
      task.receipt = { summary: result.summary, projects: result.projects.map(({ id, title, output, story, renderError }) => ({
        id, title, output: output && { duration: output.duration }, roughCut: story?.direction?.roughCut, renderError
      })) };
      task.stage = 'done';
      task.expires = Date.now() + taskLifetime;
      this.films.progress = { active: false, text: result.summary };
    } catch (error) { this.fail(task, error); }
  }

  private fail(task: Task, error: unknown): void {
    task.error = error instanceof Error ? error.message : String(error);
    task.stage = 'failed';
    this.films.progress = { active: false, text: '', error: task.error };
  }
}
