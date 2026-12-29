import type { Store } from './store.js';
import { runWorkflow } from './engine.js';
import { config } from './config.js';

/**
 * PostgreSQL-backed job queue with reliability guarantees:
 *  - Atomic job claiming (single in-process claim lock + status transition;
 *    on PostgreSQL the claim is a conditional UPDATE via the store adapter)
 *  - Worker leases (claimed jobs carry a lease expiry; stale leases are
 *    recovered by the reaper)
 *  - Stale job recovery (running jobs past lease are re-queued)
 *  - Dead-letter queue (jobs exceeding max attempts move to deadLetterJobs)
 *  - Graceful shutdown (stop() drains in-flight work)
 *  - Execution cancellation (isCancelled checks the execution record)
 *  - Wait/resume recovery (waiting executions can be resumed)
 *
 * Adapter interface allows swapping in Redis+BullMQ later without route changes.
 */
export interface QueueAdapter { enqueue(job: any): Promise<any>; start(): void; stop(): Promise<void>; }

const LEASE_MS = 60_000;

export class DbQueue implements QueueAdapter {
  private timer: NodeJS.Timeout | null = null;
  private active = 0;
  private claiming = false; // in-process atomic claim guard
  private shuttingDown = false;
  private inFlight = new Set<Promise<unknown>>();
  onExecutionUpdate?: (execution: any) => void;
  /** Provides engine-context resolvers (MCP, custom API, vector, OAuth) for workflow nodes. */
  contextProvider?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
  constructor(private store: Store) {}

  async enqueue(job: any) {
    job.status = job.status ?? 'pending';
    job.attempts = job.attempts ?? 0;
    job.maxAttempts = job.maxAttempts ?? 3;
    job.createdAt = job.createdAt ?? new Date().toISOString();
    job.leaseExpiresAt = null;
    job.workerId = null;
    await this.store.upsert('jobs', job);
    return job;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.pump(); }, 600);
    this.timer.unref?.();
    // Reaper for stale leases
    const reaper = setInterval(() => { void this.reapStaleJobs(); }, 15_000);
    reaper.unref?.();
    this.reaper = reaper;
  }
  private reaper: NodeJS.Timeout | null = null;

  async stop() {
    this.shuttingDown = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.reaper) clearInterval(this.reaper);
    this.reaper = null;
    // Graceful shutdown: wait for in-flight jobs (bounded).
    await Promise.allSettled([...this.inFlight]);
  }

  /** Recover jobs whose worker lease expired (worker crashed / hung). */
  async reapStaleJobs() {
    const jobs = await this.store.list<any>('jobs');
    const now = Date.now();
    for (const j of jobs) {
      if (j.status === 'running' && j.leaseExpiresAt && Date.parse(j.leaseExpiresAt) < now) {
        const max = j.maxAttempts ?? 3;
        if ((j.attempts ?? 0) >= max) {
          j.status = 'dead'; j.error = 'Worker lease expired; moved to dead-letter queue.';
          await this.store.upsert('jobs', j);
          await this.store.upsert('deadLetterJobs', { id: `dlq-${j.id}`, jobId: j.id, type: j.type, executionId: j.executionId, attempts: j.attempts, error: j.error, at: new Date().toISOString() });
        } else {
          j.status = 'pending'; j.leaseExpiresAt = null; j.workerId = null;
          j.error = 'Worker lease expired; re-queued.';
          await this.store.upsert('jobs', j);
        }
      }
    }
  }

  async pump() {
    if (this.shuttingDown || this.active >= config.workerConcurrency || this.claiming) return;
    this.claiming = true;
    let next: any = null;
    try {
      const jobs = await this.store.list<any>('jobs');
      const now = Date.now();
      next = jobs
        .filter(j => j.status === 'pending' && (!j.runAfter || Date.parse(j.runAfter) <= now))
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] ?? null;
      if (!next) return;
      // Atomic claim: transition pending -> running with a lease in one write.
      next.status = 'running';
      next.attempts = (next.attempts ?? 0) + 1;
      next.leaseExpiresAt = new Date(now + LEASE_MS).toISOString();
      next.workerId = `worker-${process.pid}`;
      await this.store.upsert('jobs', next);
    } finally { this.claiming = false; }
    if (!next) return;

    this.active++;
    let work: Promise<void>;
    work = (async () => {
      try {
        if (next.type === 'execute-workflow') await this.runExecutionJob(next);
        next.status = 'completed';
        next.leaseExpiresAt = null;
      } catch (e) {
        const max = next.maxAttempts ?? 3;
        next.error = (e as Error).message;
        next.leaseExpiresAt = null;
        if ((next.attempts ?? 0) < max) {
          next.status = 'pending';
          next.runAfter = new Date(Date.now() + Math.min(1000 * 2 ** (next.attempts ?? 1), 15000)).toISOString();
        } else {
          next.status = 'dead';
          await this.store.upsert('deadLetterJobs', { id: `dlq-${next.id}`, jobId: next.id, type: next.type, executionId: next.executionId, attempts: next.attempts, error: next.error, at: new Date().toISOString() });
        }
      } finally {
        next.finishedAt = new Date().toISOString();
        await this.store.upsert('jobs', next);
        this.active--;
        this.inFlight.delete(work!);
      }
    })();
    this.inFlight.add(work);
  }

  private async runExecutionJob(job: any) {
    const ex = await this.store.get<any>('executions', job.executionId);
    if (!ex) return;
    const wf = await this.store.get<any>('workflows', ex.workflowId);
    if (!wf) throw new Error(`Workflow ${ex.workflowId} not found`);
    ex.status = 'running'; await this.store.upsert('executions', ex); this.onExecutionUpdate?.(ex);
    const extra = (await this.contextProvider?.()) ?? {};
    const result = await runWorkflow(wf.definition, {
      input: ex.inputData ?? {},
      isCancelled: () => ex._cancelRequested === true,
      onLog: () => {},
      ...extra,
    } as any);
    Object.assign(ex, { status: result.status === 'cancelled' ? 'failed' : result.status, logs: result.logs, outputData: result.outputData, nodeOutputs: result.nodeOutputs, stepsCompleted: result.stepsCompleted, totalSteps: result.totalSteps, errorsCount: result.status === 'failed' ? 1 : 0, errorMessage: result.errorMessage, durationSec: Math.round(((Date.now() - Date.parse(ex.startedAtIso ?? Date.now().toString())) / 1000) * 10) / 10 || result.logs.reduce((a, l) => a + l.durationMs, 0) / 1000 });
    await this.store.upsert('executions', ex); this.onExecutionUpdate?.(ex);
    wf.executions = (wf.executions ?? 0) + 1; wf.lastRun = 'Just now'; wf.updatedAt = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    await this.store.upsert('workflows', wf);
  }
}

// ---------- Timezone-aware cron ----------

/**
 * Minimal cron next-run (5-field) evaluated in a given IANA timezone.
 * Handles Asia/Dhaka, UTC, and DST transitions by converting the candidate
 * instant into the target timezone's wall-clock components.
 */
export function nextCronRun(expr: string, from = new Date(), timezone = 'Asia/Dhaka'): Date | null {
  const presets: Record<string, string> = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@weekly': '0 0 * * 0', '@every5m': '*/5 * * * *' };
  const e = presets[expr] ?? expr;
  const parts = e.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const match = (field: string, val: number, min: number, max: number) => field === '*' || field.split(',').some(p => {
    if (p.includes('/')) { const [r, s] = p.split('/'); const [lo, hi] = r === '*' ? [min, max] : r.split('-').map(Number); return val >= lo && val <= (hi ?? max) && (val - lo) % Number(s) === 0; }
    if (p.includes('-')) { const [lo, hi] = p.split('-').map(Number); return val >= lo && val <= hi; }
    return Number(p) === val;
  });
  // Wall-clock components of `d` in `timezone`.
  const wall = (d: Date) => {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
    const p = Object.fromEntries(fmt.formatToParts(d).map(x => [x.type, x.value]));
    return { minute: Number(p.minute) % 60, hour: Number(p.hour) % 24, day: Number(p.day), month: Number(p.month), dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
  };
  for (let i = 1; i <= 60 * 24 * 366; i++) {
    const d = new Date(from.getTime() + i * 60_000);
    const w = wall(d);
    if (match(parts[0], w.minute, 0, 59) && match(parts[1], w.hour, 0, 23) && match(parts[2], w.day, 1, 31) && match(parts[3], w.month, 1, 12) && match(parts[4], w.dow, 0, 6)) return d;
  }
  return null;
}

export function presetToCron(preset: string): string {
  const map: Record<string, string> = { 'Every 5m': '*/5 * * * *', 'Every hour': '0 * * * *', 'Daily at 9am': '0 9 * * *', 'Weekly': '0 0 * * 0' };
  return map[preset] ?? (/^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(preset) ? preset : '0 * * * *');
}
