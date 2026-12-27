import type { Store } from './store.js';
import { runWorkflow } from './engine.js';
import { config } from './config.js';

/**
 * PostgreSQL-backed job queue (jobs live in execution_queue / file-store `jobs`).
 * Adapter interface allows swapping in Redis+BullMQ later without route changes.
 */
export interface QueueAdapter { enqueue(job: any): Promise<any>; start(): void; stop(): void; }
export class DbQueue implements QueueAdapter {
  private timer: NodeJS.Timeout | null = null;
  private active = 0;
  onExecutionUpdate?: (execution: any) => void;
  constructor(private store: Store) {}
  async enqueue(job: any) { job.status = job.status ?? 'pending'; job.attempts = job.attempts ?? 0; job.createdAt = job.createdAt ?? new Date().toISOString(); await this.store.upsert('jobs', job); return job; }
  start() { if (this.timer) return; this.timer = setInterval(() => { void this.pump(); }, 600); this.timer.unref?.(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  async pump() {
    if (this.active >= config.workerConcurrency) return;
    const jobs = await this.store.list<any>('jobs');
    const next = jobs.filter(j => j.status === 'pending' && (!j.runAfter || Date.parse(j.runAfter) <= Date.now())).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
    if (!next) return;
    this.active++;
    next.status = 'running'; next.attempts = (next.attempts ?? 0) + 1; await this.store.upsert('jobs', next);
    try {
      if (next.type === 'execute-workflow') await this.runExecutionJob(next);
      next.status = 'completed';
    } catch (e) {
      const max = next.maxAttempts ?? 3;
      if (next.attempts < max) { next.status = 'pending'; next.runAfter = new Date(Date.now() + Math.min(1000 * 2 ** next.attempts, 15000)).toISOString(); }
      else next.status = 'failed';
      next.error = (e as Error).message;
    } finally { next.finishedAt = new Date().toISOString(); await this.store.upsert('jobs', next); this.active--; }
  }
  private async runExecutionJob(job: any) {
    const ex = await this.store.get<any>('executions', job.executionId);
    if (!ex) return;
    const wf = await this.store.get<any>('workflows', ex.workflowId);
    if (!wf) throw new Error(`Workflow ${ex.workflowId} not found`);
    ex.status = 'running'; await this.store.upsert('executions', ex); this.onExecutionUpdate?.(ex);
    const result = await runWorkflow(wf.definition, { input: ex.inputData ?? {}, isCancelled: () => ex._cancelRequested === true || (this as any)._cancelled?.has?.(ex.id) });
    Object.assign(ex, { status: result.status === 'cancelled' ? 'failed' : result.status, logs: result.logs, outputData: result.outputData, nodeOutputs: result.nodeOutputs, stepsCompleted: result.stepsCompleted, totalSteps: result.totalSteps, errorsCount: result.status === 'failed' ? 1 : 0, errorMessage: result.errorMessage, durationSec: Math.round(((Date.now() - Date.parse(ex.startedAtIso ?? Date.now().toString())) / 1000) * 10) / 10 || result.logs.reduce((a, l) => a + l.durationMs, 0) / 1000 });
    await this.store.upsert('executions', ex); this.onExecutionUpdate?.(ex);
    // increment workflow counters
    wf.executions = (wf.executions ?? 0) + 1; wf.lastRun = 'Just now'; wf.updatedAt = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    await this.store.upsert('workflows', wf);
  }
}

/** Minimal cron next-run (5-field, supporting * , lists, ranges, steps) in workspace tz (default Asia/Dhaka). */
export function nextCronRun(expr: string, from = new Date()): Date | null {
  const presets: Record<string, string> = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@weekly': '0 0 * * 0', '@every5m': '*/5 * * * *' };
  const e = presets[expr] ?? expr;
  const parts = e.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const match = (field: string, val: number, min: number, max: number) => field === '*' || field.split(',').some(p => {
    if (p.includes('/')) { const [r, s] = p.split('/'); const [lo, hi] = r === '*' ? [min, max] : r.split('-').map(Number); return val >= lo && val <= (hi ?? max) && (val - lo) % Number(s) === 0; }
    if (p.includes('-')) { const [lo, hi] = p.split('-').map(Number); return val >= lo && val <= hi; }
    return Number(p) === val;
  });
  for (let i = 1; i <= 60 * 24 * 366; i++) {
    const d = new Date(from.getTime() + i * 60_000);
    if (match(parts[0], d.getUTCMinutes(), 0, 59) && match(parts[1], d.getUTCHours(), 0, 23) && match(parts[2], d.getUTCDate(), 1, 31) && match(parts[3], d.getUTCMonth() + 1, 1, 12) && match(parts[4], d.getUTCDay(), 0, 6)) return d;
  }
  return null;
}
export function presetToCron(preset: string): string {
  const map: Record<string, string> = { 'Every 5m': '*/5 * * * *', 'Every hour': '0 * * * *', 'Daily at 9am': '0 9 * * *', 'Weekly': '0 0 * * 0' };
  return map[preset] ?? (/^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(preset) ? preset : '0 * * * *');
}
