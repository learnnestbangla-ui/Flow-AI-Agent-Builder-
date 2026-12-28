import type { Store } from './store.js';
import { config } from './config.js';

const iso = () => new Date().toISOString();
function dateOf(record: any): Date | null { const value = record.startedAtIso ?? record.createdAt ?? record.startedAt; if (!value) return null; const date = new Date(value); return Number.isNaN(date.getTime()) ? null : date; }
function monthKey(date: Date) { return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`; }
function monthLabel(key: string) { return new Date(`${key}-01T00:00:00Z`).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }); }
function dayKey(date: Date) { return date.toISOString().slice(0, 10); }
function average(values: number[]): number | null { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; }

export async function analyticsSnapshot(store: Store) {
  const [workflows, executions, agents, messages, connectorLogs, mcpExecutions, webhookEvents, jobs, definitions] = await Promise.all([
    store.list<any>('workflows'), store.list<any>('executions'), store.list<any>('agents'), store.list<any>('agentMessages'),
    store.list<any>('connectorExecutionLogs'), store.list<any>('mcpToolExecutions'), store.list<any>('webhookEvents'), store.list<any>('jobs'), store.list<any>('connectorDefinitions'),
  ]);
  const byStatus: Record<string, number> = {};
  for (const execution of executions) byStatus[execution.status ?? 'unknown'] = (byStatus[execution.status ?? 'unknown'] ?? 0) + 1;
  const completed = executions.filter((e) => ['success', 'failed', 'cancelled'].includes(e.status));
  const successful = executions.filter((e) => e.status === 'success').length;
  const durations = executions.map((e) => {
    if (Number.isFinite(Number(e.durationSec))) return Number(e.durationSec);
    const start = dateOf(e); const end = e.completedAt ? new Date(e.completedAt) : null;
    return start && end && !Number.isNaN(end.getTime()) ? (end.getTime() - start.getTime()) / 1000 : null;
  }).filter((n): n is number => n !== null && n >= 0);
  const dated = executions.map((e) => ({ execution: e, date: dateOf(e) })).filter((x): x is { execution: any; date: Date } => Boolean(x.date));
  const monthly = new Map<string, number>(); const daily = new Map<string, number>();
  for (const { date } of dated) { const mk = monthKey(date); const dk = dayKey(date); monthly.set(mk, (monthly.get(mk) ?? 0) + 1); daily.set(dk, (daily.get(dk) ?? 0) + 1); }
  const now = new Date(); const monthSeries: Array<{ key: string; month: string; executions: number }> = [];
  for (let i = 5; i >= 0; i--) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); const key = monthKey(d); monthSeries.push({ key, month: monthLabel(key), executions: monthly.get(key) ?? 0 }); }
  const daySeries: Array<{ date: string; executions: number }> = [];
  for (let i = 29; i >= 0; i--) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)); const key = dayKey(d); daySeries.push({ date: key, executions: daily.get(key) ?? 0 }); }
  const providerCounts: Record<string, number> = {};
  for (const message of messages.filter((m) => m.role === 'assistant')) { const key = message.provider ?? message.model ?? 'unknown'; providerCounts[key] = (providerCounts[key] ?? 0) + 1; }
  const integrationCounts: Record<string, number> = {};
  for (const log of connectorLogs) integrationCounts[log.connectorId] = (integrationCounts[log.connectorId] ?? 0) + 1;
  for (const event of webhookEvents.filter((e) => e.direction === 'outgoing')) integrationCounts.webhooks = (integrationCounts.webhooks ?? 0) + 1;
  const names = new Map(definitions.map((d) => [d.id, d.name]));
  const integrationUsage = Object.entries(integrationCounts).map(([id, count]) => ({ id, name: names.get(id) ?? id, runs: count })).sort((a, b) => b.runs - a.runs);
  const successRate = completed.length ? Math.round((successful / completed.length) * 1000) / 10 : null;
  return {
    workflows: workflows.length, activeWorkflows: workflows.filter((w) => w.active).length,
    totalExecutions: executions.length, executionsByStatus: byStatus, successfulExecutions: successful, failedExecutions: byStatus.failed ?? 0,
    successRate, averageExecutionSeconds: average(durations), perWorkflow: workflows.map((w) => {
      const own = executions.filter((e) => e.workflowId === w.id); const ownCompleted = own.filter((e) => ['success', 'failed', 'cancelled'].includes(e.status));
      return { id: w.id, name: w.name, executions: own.length, successRate: ownCompleted.length ? Math.round(own.filter((e) => e.status === 'success').length / ownCompleted.length * 1000) / 10 : null };
    }),
    aiAgentUsage: { agents: agents.length, invocations: messages.filter((m) => m.role === 'assistant').length, available: true },
    aiModelShare: Object.entries(providerCounts).map(([name, value]) => ({ name, value })),
    aiTokensUsed: { value: null, available: false, reason: 'Provider token usage is not persisted; no estimate is shown.' },
    integrationUsage, mcpToolUsage: mcpExecutions.filter((e) => e.status === 'success').length,
    apiUsage: connectorLogs.length + webhookEvents.filter((e) => e.direction === 'outgoing').length,
    dailyActivity: daySeries, monthlyActivity: monthSeries, activityAvailable: dated.length > 0,
    workerHealth: { status: store.kind === 'postgres' ? 'ok' : 'development', store: store.kind, demoMode: config.demoMode, uptimeSec: Math.round(process.uptime()), available: true },
    queueHealth: { pending: jobs.filter((j) => j.status === 'pending').length, running: jobs.filter((j) => j.status === 'running').length, dead: jobs.filter((j) => j.status === 'dead').length, available: true },
    generatedAt: iso(),
  };
}

export async function dashboardSnapshot(store: Store) {
  const [analytics, workflows, executions] = await Promise.all([analyticsSnapshot(store), store.list<any>('workflows'), store.list<any>('executions')]);
  return { stats: { workflows: analytics.workflows, activeWorkflows: analytics.activeWorkflows, executions: analytics.totalExecutions, agents: analytics.aiAgentUsage.agents, avgSuccessRate: analytics.successRate }, recentWorkflows: workflows.slice(0, 6), recentExecutions: executions.slice(0, 6) };
}

export async function adminSnapshot(store: Store) {
  const [analytics, workflows, executions, agents, auditLogs] = await Promise.all([analyticsSnapshot(store), store.list<any>('workflows'), store.list<any>('executions'), store.list<any>('agents'), store.list<any>('auditLogs')]);
  return { metrics: { ...analytics.workerHealth, queue: analytics.queueHealth }, health: { status: 'ok', db: store.kind }, counts: { workflows: workflows.length, activeWorkflows: analytics.activeWorkflows, executions: executions.length, agents: agents.length, auditLogs: auditLogs.length, mcpToolExecutions: analytics.mcpToolUsage, apiCalls: analytics.apiUsage }, analytics };
}
