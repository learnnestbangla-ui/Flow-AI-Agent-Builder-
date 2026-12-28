import crypto from 'node:crypto';
import { CronExpressionParser } from 'cron-parser';
import type { Store } from './store.js';
import { config } from './config.js';

const iso = () => new Date().toISOString();
const presets: Record<string, string> = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@weekly': '0 0 * * 0', '@every5m': '*/5 * * * *' };

export function validateTimezone(timezone: string): string {
  const value = String(timezone || 'UTC');
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date()); }
  catch { throw new Error(`Invalid IANA timezone: ${value}`); }
  return value;
}

/** Timezone-aware cron calculation, including DST transitions through the cron parser. */
export function nextCronRun(expr: string, from = new Date(), timezone = 'UTC'): Date | null {
  try {
    const expression = presets[expr] ?? expr;
    validateTimezone(timezone);
    const parsed = CronExpressionParser.parse(expression, { currentDate: from, tz: timezone });
    return parsed.next().toDate();
  } catch { return null; }
}
export function presetToCron(preset: string): string {
  const map: Record<string, string> = { 'Every 5m': '*/5 * * * *', 'Every hour': '0 * * * *', 'Daily at 9am': '0 9 * * *', Weekly: '0 0 * * 0' };
  return map[preset] ?? (presets[preset] ?? preset);
}

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  constructor(private store: Store, private enqueue: (job: any) => Promise<any>) {}
  start() {
    if (this.timer || !config.schedulerEnabled) return;
    void this.tick();
    this.timer = setInterval(() => { void this.tick(); }, 5000);
    this.timer.unref?.();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const claim = async (schedule: any) => {
        const scheduledFor = schedule.nextRunAt;
        const next = nextCronRun(schedule.cron, new Date(), schedule.timezone ?? 'UTC');
        return { ...schedule, nextRunAt: next?.toISOString() ?? null, lastRunAt: scheduledFor ?? iso(), updatedAt: iso() };
      };
      let schedule: any;
      if (this.store.claimDueSchedule) schedule = await this.store.claimDueSchedule(claim);
      else {
        // Compatibility for custom Store implementations; built-in stores use row locks.
        const due = (await this.store.list<any>('schedules')).find((s) => s.active && s.nextRunAt && Date.parse(s.nextRunAt) <= Date.now());
        schedule = due ? await claim(due) : null;
        if (schedule) await this.store.upsert('schedules', schedule);
      }
      if (!schedule?.workflowId || !schedule.scheduledFor) return;
      const workflow = await this.store.get<any>('workflows', schedule.workflowId);
      if (!workflow || workflow.active === false) return;
      const key = crypto.createHash('sha256').update(`${schedule.id}:${schedule.scheduledFor}`).digest('hex').slice(0, 24);
      const executionId = `exec-schedule-${key}`;
      const existing = await this.store.get('executions', executionId);
      if (existing) return;
      const execution = { id: executionId, displayId: `#sched_${key.slice(0, 6)}`, workspaceId: 'ws-demo', workflowId: workflow.id, workflowName: workflow.name,
        status: 'pending', startedAt: new Date().toLocaleString(), startedAtIso: iso(), durationSec: 0, stepsCompleted: 0,
        totalSteps: workflow.definition?.nodes?.length ?? 0, errorsCount: 0, trigger: 'Schedule', scheduleId: schedule.id, scheduledFor: schedule.scheduledFor,
        logs: [], inputData: { scheduledFor: schedule.scheduledFor, timezone: schedule.timezone ?? 'UTC' }, outputData: {} };
      await this.store.upsert('executions', execution);
      await this.enqueue({ id: `job-schedule-${key}`, type: 'execute-workflow', executionId, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
    } catch (error) { console.error('[scheduler]', error instanceof Error ? error.message : error); }
    finally { this.ticking = false; }
  }
}
