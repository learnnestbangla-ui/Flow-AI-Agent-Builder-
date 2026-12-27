import type {
  ExecutionItem,
  ExecutionStatus,
  TemplateCategory,
  TemplateItem,
  WorkflowItem,
} from '../types/flowpro';

export function computeWorkflowStats(workflows: WorkflowItem[]) {
  const total = workflows.length;
  const active = workflows.filter((w) => w.active).length;
  const inactive = total - active;
  const totalExecutions = workflows.reduce((acc, w) => acc + w.executions, 0);
  const avgSuccessRate =
    total === 0
      ? 0
      : Math.round((workflows.reduce((acc, w) => acc + w.successRate, 0) / total) * 10) / 10;

  return { total, active, inactive, totalExecutions, avgSuccessRate };
}

export function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

export function filterWorkflows(
  workflows: WorkflowItem[],
  query: string,
  status: 'all' | 'active' | 'inactive'
): WorkflowItem[] {
  const q = query.trim().toLowerCase();
  return workflows.filter((w) => {
    if (status === 'active' && !w.active) return false;
    if (status === 'inactive' && w.active) return false;
    if (!q) return true;
    return (
      w.name.toLowerCase().includes(q) ||
      w.description.toLowerCase().includes(q) ||
      w.tags.some((t) => t.toLowerCase().includes(q))
    );
  });
}

export function filterTemplates(
  templates: TemplateItem[],
  query: string,
  category: 'all' | 'favorites' | 'mine' | 'recent' | TemplateCategory
): TemplateItem[] {
  const q = query.trim().toLowerCase();
  return templates.filter((t) => {
    if (category === 'favorites' && !t.favorite) return false;
    if (category === 'mine' && !t.mine) return false;
    if (category === 'recent' && !t.recent) return false;
    if (
      category !== 'all' &&
      category !== 'favorites' &&
      category !== 'mine' &&
      category !== 'recent' &&
      t.category !== category
    ) {
      return false;
    }
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q) ||
      t.category.toLowerCase().includes(q)
    );
  });
}

export function computeExecutionSummary(executions: ExecutionItem[]) {
  const counts: Record<ExecutionStatus, number> = {
    success: 0,
    running: 0,
    waiting: 0,
    failed: 0,
  };
  let totalDuration = 0;
  for (const ex of executions) {
    counts[ex.status] += 1;
    totalDuration += ex.durationSec;
  }
  const total = executions.length;
  const successPercent = total === 0 ? 100 : Math.round((counts.success / total) * 100);
  const avgDuration = total === 0 ? 0 : Math.round((totalDuration / total) * 10) / 10;

  return { total, counts, successPercent, avgDuration };
}

export function calculatePlanPrice(monthlyPrice: number, cycle: 'monthly' | 'yearly'): number {
  if (monthlyPrice <= 0) return 0;
  if (cycle === 'monthly') return Math.round(monthlyPrice * 100) / 100;
  return Math.round(monthlyPrice * 0.8 * 100) / 100;
}

export function getAgentDemoReply(prompt: string, agentName: string, model: string): string {
  const p = prompt.trim().toLowerCase();
  if (!p) return `Ready to help! I'm ${agentName} running on ${model}.`;
  if (p.includes('email') || p.includes('refund') || p.includes('order')) {
    return `[${agentName} · ${model}] I analyzed the customer message, flagged sentiment as Positive-Neutral, looked up Order #FP-4092 in Google Sheets, and drafted a friendly response with tracking link. Ready to send via Gmail.`;
  }
  if (p.includes('summary') || p.includes('report') || p.includes('stats')) {
    return `[${agentName} · ${model}] Summary generated: 8.5K workflow executions completed this cycle with 99.9% success rate. Top performer: AI Email Assistant (3,120 runs, 2.1s avg).`;
  }
  if (p.includes('json') || p.includes('schema') || p.includes('api')) {
    return `{\n  "agent": "${agentName}",\n  "model": "${model}",\n  "status": "ok",\n  "confidence": 0.96,\n  "nextAction": "route_to_telegram"\n}`;
  }
  return `[${agentName} · ${model}] Processed your prompt ("${prompt.trim().slice(0, 48)}"). Triggered 2 enabled tools (Web Search, Code Interpreter) and structured the output cleanly in demo mode.`;
}

export function validateWorkflowName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Please enter a workflow name.';
  if (trimmed.length < 3) return 'Workflow name must be at least 3 characters.';
  if (trimmed.length > 60) return 'Workflow name must be 60 characters or fewer.';
  return null;
}

export function detectCodeLanguage(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    html: 'HTML',
    css: 'CSS',
    js: 'JavaScript',
    ts: 'TypeScript',
    py: 'Python',
    java: 'Java',
    kt: 'Kotlin',
    c: 'C',
    cpp: 'C++',
    cs: 'C#',
    php: 'PHP',
    dart: 'Dart',
    sql: 'SQL',
    json: 'JSON',
    xml: 'XML',
    yml: 'YAML',
    yaml: 'YAML',
    md: 'Markdown',
    sh: 'Bash',
  };
  return map[ext] ?? 'Text';
}
