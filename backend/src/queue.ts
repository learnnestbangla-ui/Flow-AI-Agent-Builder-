import crypto from 'node:crypto';
import type { Store } from './store.js';
import { runWorkflow, type ExecLog } from './engine.js';
import { config } from './config.js';
import { decryptSecret } from './security.js';
import { nextCronRun, presetToCron } from './scheduler.js';

export { nextCronRun, presetToCron };
export interface QueueAdapter { enqueue(job: any): Promise<any>; start(): void; stop(): Promise<void>; }
const iso = () => new Date().toISOString();
const uid = (p: string) => `${p}-${crypto.randomUUID()}`;

export class DbQueue implements QueueAdapter {
  private timer: NodeJS.Timeout | null = null;
  private active = 0;
  private pumping = false;
  private stopping = false;
  private workerId = crypto.randomUUID();
  private inFlight = new Set<Promise<void>>();
  private cancelled = new Set<string>();
  onExecutionUpdate?: (execution: any) => void;
  constructor(private store: Store, private vectorManager?: any, private mcpManager?: any) {}

  async enqueue(job: any) {
    if (!job?.id || !job?.type) throw new Error('A queue job requires id and type');
    const record = { ...job, status: job.status ?? 'pending', attempts: job.attempts ?? 0, createdAt: job.createdAt ?? iso(), workerId: this.workerId };
    if (this.store.insertIfAbsent) {
      const inserted = await this.store.insertIfAbsent('jobs', record);
      return inserted ? record : await this.store.get('jobs', job.id);
    }
    const existing = await this.store.get('jobs', job.id);
    if (existing) return existing;
    await this.store.upsert('jobs', record); return record;
  }
  start() {
    if (this.timer) return;
    this.stopping = false;
    this.timer = setInterval(() => { void this.pump(); }, 600);
    this.timer.unref?.();
    void this.recoverStaleJobs();
    void this.pump();
  }
  async stop() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await Promise.allSettled([...this.inFlight]);
  }
  private async claim() {
    if (this.store.claimNextJob) return this.store.claimNextJob();
    const jobs = await this.store.list<any>('jobs');
    const next = jobs.filter((j) => j.status === 'pending' && (!j.runAfter || Date.parse(j.runAfter) <= Date.now())).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
    if (!next) return null;
    next.status = 'running'; next.attempts = (next.attempts ?? 0) + 1; next.claimedAt = iso(); next.workerId = this.workerId;
    await this.store.upsert('jobs', next); return next;
  }
  async pump() {
    if (this.pumping || this.stopping || this.active >= config.workerConcurrency) return;
    this.pumping = true;
    try {
      await this.resumeDueWaits();
      while (!this.stopping && this.active < config.workerConcurrency) {
        const next = await this.claim();
        if (!next) break;
        this.active++;
        let promise: Promise<void>;
        promise = this.processJob(next).catch(async (error) => { console.error('[worker]', error instanceof Error ? error.message : error); }).finally(() => { this.active--; this.inFlight.delete(promise); });
        this.inFlight.add(promise);
        void promise;
      }
    } catch (error) { console.error('[worker:pump]', error instanceof Error ? error.message : error); }
    finally { this.pumping = false; }
  }
  private async processJob(job: any) {
    try {
      if (job.type === 'execute-workflow' || job.type === 'resume-execution') await this.runExecutionJob(job, job.type === 'resume-execution');
      else throw new Error(`Unsupported queue job type: ${job.type}`);
      job.status = 'completed'; job.finishedAt = iso();
    } catch (error) {
      const max = job.maxAttempts ?? 3;
      job.error = error instanceof Error ? error.message : String(error);
      if ((job.attempts ?? 0) < max) {
        job.status = 'pending'; job.runAfter = new Date(Date.now() + Math.min(1000 * 2 ** (job.attempts ?? 1), 15000)).toISOString();
      } else {
        job.status = 'dead';
        await this.store.upsert('deadLetterJobs', { ...job, error: job.error, deadAt: iso() });
        const execution = await this.store.get<any>('executions', job.executionId);
        if (execution) { execution.status = 'failed'; execution.errorMessage = job.error; execution.completedAt = iso(); await this.store.upsert('executions', execution); this.onExecutionUpdate?.(execution); }
      }
    } finally { job.finishedAt = iso(); await this.store.upsert('jobs', job); }
  }
  private async credentialsForWorkflow(workflow: any): Promise<Record<string, string>> {
    const credentials: Record<string, string> = {};
    const integrations = await this.store.list<any>('integrations');
    for (const cred of await this.store.list<any>('credentials')) {
      if (!cred.encrypted) continue;
      try {
        const value = decryptSecret(cred.encrypted);
        const integration = integrations.find((i) => i.id === cred.integrationId);
        if (integration?.credentialEnv) credentials[integration.credentialEnv] = value;
        if (cred.integrationId) credentials[cred.integrationId] = value;
      } catch { /* A bad credential is reported on use, never logged. */ }
    }
    for (const key of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'TELEGRAM_BOT_TOKEN', 'SLACK_BOT_TOKEN', 'DISCORD_WEBHOOK_URL', 'DATABASE_URL', 'MYSQL_URL']) if (process.env[key]) credentials[key] = process.env[key]!;
    return credentials;
  }
  private async runExecutionJob(job: any, resume = false) {
    const ex = await this.store.get<any>('executions', job.executionId);
    if (!ex) throw new Error(`Execution ${job.executionId} not found`);
    if (ex.completedAt && !resume) return;
    if (resume && ex.status !== 'waiting') return;
    const wf = await this.store.get<any>('workflows', ex.workflowId);
    if (!wf) throw new Error(`Workflow ${ex.workflowId} not found`);
    ex.status = 'running'; ex.startedAtIso ??= iso(); ex._cancelRequested = this.cancelled.has(ex.id) || ex._cancelRequested === true;
    await this.store.upsert('executions', ex); this.onExecutionUpdate?.(ex);
    const pendingWrites = new Set<Promise<void>>();
    const persistLog = (log: ExecLog) => {
      const write = (async () => {
        const step = { id: `step-${ex.id}-${log.nodeId}`, workspaceId: ex.workspaceId ?? 'ws-demo', executionId: ex.id, nodeId: log.nodeId, node: log.node, type: log.type, status: log.status, input: log.input ?? null, output: log.output ?? null, durationMs: log.durationMs, message: log.message, at: log.time, createdAt: iso(), updatedAt: iso() };
        await this.store.upsert('executionSteps', step);
        await this.store.upsert('executionLogs', { id: `log-${ex.id}-${log.nodeId}-${logsLength(log, ex.logs)}`, workspaceId: ex.workspaceId ?? 'ws-demo', executionId: ex.id, node: log.node, message: log.message, status: log.status, payload: log, createdAt: iso(), updatedAt: iso() });
      })();
      pendingWrites.add(write); write.catch(() => {}).finally(() => pendingWrites.delete(write));
    };
    const toolRunner = this.mcpManager ? async (request: any) => {
      if (!request.agentId || !request.tool) throw new Error('MCP node requires an agent and approved tool');
      const tools = await this.mcpManager.listAgentTools(request.agentId);
      const tool = tools.find((t: any) => t.id === request.tool || t.name === request.tool);
      if (!tool) throw new Error('MCP tool not found');
      return this.mcpManager.invokeTool(request.agentId, tool.id, request.input?.arguments ?? request.input ?? {});
    } : undefined;
    const result = await runWorkflow(wf.definition, { input: ex.inputData ?? {}, resume: resume ? ex.resumeState : undefined,
      isCancelled: () => this.cancelled.has(ex.id) || ex._cancelRequested === true, onLog: persistLog,
      credentials: await this.credentialsForWorkflow(wf), vectorManager: this.vectorManager, toolRunner });
    await Promise.allSettled([...pendingWrites]);
    Object.assign(ex, { status: result.status, logs: result.logs, outputData: result.outputData, nodeOutputs: result.nodeOutputs,
      stepsCompleted: result.stepsCompleted, totalSteps: result.totalSteps, errorsCount: result.status === 'failed' ? 1 : 0,
      errorMessage: result.errorMessage, waitingOn: result.waitingOn, resumeAt: result.resumeAt,
      resumeState: result.resumeState ?? (result.status === 'waiting' ? ex.resumeState : undefined),
      completedAt: result.status === 'waiting' ? undefined : iso(), updatedAt: iso() });
    await this.store.upsert('executions', ex); this.onExecutionUpdate?.(ex);
    if (result.status !== 'waiting' && !ex._counterRecorded) {
      wf.executions = (wf.executions ?? 0) + 1; wf.lastRun = 'Just now'; wf.updatedAt = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      ex._counterRecorded = true; await this.store.upsert('workflows', wf); await this.store.upsert('executions', ex);
    }
  }
  private async resumeDueWaits() {
    const now = Date.now();
    for (const ex of await this.store.list<any>('executions')) {
      if (ex.status !== 'waiting' || !ex.resumeState || !ex.resumeAt || Date.parse(ex.resumeAt) > now) continue;
      const active = (await this.store.list<any>('jobs')).some((j) => j.executionId === ex.id && j.type === 'resume-execution' && ['pending', 'running'].includes(j.status));
      if (active) continue;
      await this.enqueue({ id: uid('job-resume'), type: 'resume-execution', executionId: ex.id, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
    }
  }
  async resumeExecution(executionId: string) {
    const ex = await this.store.get<any>('executions', executionId);
    if (!ex || ex.status !== 'waiting') throw new Error('Execution is not waiting');
    const active = (await this.store.list<any>('jobs')).some((j) => j.executionId === executionId && j.type === 'resume-execution' && ['pending', 'running'].includes(j.status));
    if (active) return active;
    return this.enqueue({ id: uid('job-resume'), type: 'resume-execution', executionId, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
  }
  async cancel(executionId: string) {
    this.cancelled.add(executionId);
    const ex = await this.store.get<any>('executions', executionId);
    if (ex) { ex._cancelRequested = true; await this.store.upsert('executions', ex); this.onExecutionUpdate?.(ex); }
  }
  private async recoverStaleJobs() {
    const staleBefore = Date.now() - Math.max(60_000, config.maxExecutionMs + 30_000);
    for (const job of await this.store.list<any>('jobs')) {
      if (job.status === 'running' && job.claimedAt && Date.parse(job.claimedAt) < staleBefore) {
        job.status = 'pending'; job.runAfter = iso(); job.workerId = this.workerId; await this.store.upsert('jobs', job);
      }
    }
  }
}
function logsLength(log: ExecLog, logs: ExecLog[] = []) { return logs.filter((l) => l.nodeId === log.nodeId).length + 1; }
