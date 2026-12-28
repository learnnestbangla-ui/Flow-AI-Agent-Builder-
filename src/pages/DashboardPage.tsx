import React from 'react';
import {
  Activity,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  GitBranch,
  LayoutGrid,
  Plug2,
  Plus,
  Zap,
} from 'lucide-react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import type { ExecutionItem, ModalType, PageRoute, WorkflowItem } from '../types/flowpro';
import { computeWorkflowStats, formatCompactCount } from '../utils/flowHelpers';
import { ClayToggle, ExecutionStatusBadge } from '../components/ui/ClayPrimitives';
import { ClayLightningHero, ServiceIcon } from '../components/ui/ServiceIcon';

interface DashboardPageProps {
  workflows: WorkflowItem[];
  executions: ExecutionItem[];
  onToggleWorkflow: (id: string) => void;
  onOpenWorkflow: (wf: WorkflowItem) => void;
  onNavigate: (route: PageRoute) => void;
  onOpenModal: (modal: ModalType) => void;
  darkMode: boolean;
}

export function DashboardPage({
  workflows,
  executions,
  onToggleWorkflow,
  onOpenWorkflow,
  onNavigate,
  onOpenModal,
  darkMode,
}: DashboardPageProps) {
  const stats = computeWorkflowStats(workflows);
  const hasSuccessRates = workflows.some((workflow) => typeof workflow.successRate === 'number');
  const usageData = React.useMemo(() => {
    const now = new Date(); const counts = new Map<string, number>();
    for (const execution of executions) {
      const date = new Date(execution.startedAtIso ?? execution.startedAt);
      if (Number.isNaN(date.getTime())) continue;
      const key = `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from({ length: 6 }, (_, index) => {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (5 - index), 1));
      const key = `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
      return { month: date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), executions: counts.get(key) ?? 0 };
    });
  }, [executions]);
  const averageDuration = executions.length ? Math.round(executions.reduce((sum, execution) => sum + execution.durationSec, 0) / executions.length * 10) / 10 : null;

  const statCards = [
    {
      label: 'Workflows',
      value: String(stats.total),
      sub: `${stats.active} active`,
      icon: <GitBranch size={22} className="text-[#7040E8]" />,
      bg: 'bg-[#F0E9FF] dark:bg-[#2A2147]',
      tint: 'from-[#F6F2FF] to-[#FFFFFF] dark:from-[#231C3A] dark:to-[#1C1A29]',
    },
    {
      label: 'Executions',
      value: formatCompactCount(stats.totalExecutions),
      sub: 'This month',
      icon: <Zap size={22} className="text-[#D48A18]" />,
      bg: 'bg-[#FEF3DD] dark:bg-[#3A2D15]',
      tint: 'from-[#FFF8EC] to-[#FFFFFF] dark:from-[#2A2318] dark:to-[#1C1A29]',
    },
    {
      label: 'Success',
      value: hasSuccessRates ? `${stats.avgSuccessRate}%` : '—',
      sub: hasSuccessRates ? 'Reliability' : 'No completed runs',
      icon: <CheckCircle2 size={22} className="text-[#269E6B]" />,
      bg: 'bg-[#E6F8F0] dark:bg-[#193A2C]',
      tint: 'from-[#EEFBF4] to-[#FFFFFF] dark:from-[#172B23] dark:to-[#1C1A29]',
    },
    {
      label: 'Avg Duration',
      value: averageDuration === null ? '—' : `${averageDuration}s`,
      sub: 'Measured executions',
      icon: <Clock size={22} className="text-[#3578D6]" />,
      bg: 'bg-[#E8F2FE] dark:bg-[#1B2C45]',
      tint: 'from-[#F0F6FF] to-[#FFFFFF] dark:from-[#182334] dark:to-[#1C1A29]',
    },
  ];

  const quickActions = [
    {
      label: 'New Workflow',
      desc: 'Start on visual canvas',
      icon: <Plus size={20} className="text-[#8950F5]" />,
      bg: 'bg-[#F0E9FF] dark:bg-[#2A2147]',
      onClick: () => onOpenModal({ type: 'create-workflow' }),
    },
    {
      label: 'Browse Templates',
      desc: 'Pre-built automations',
      icon: <LayoutGrid size={20} className="text-[#EA4335]" />,
      bg: 'bg-[#FDECEB] dark:bg-[#3B2022]',
      onClick: () => onNavigate('templates'),
    },
    {
      label: 'Add Integration',
      desc: 'Connect favorite apps',
      icon: <Plug2 size={20} className="text-[#438CEB]" />,
      bg: 'bg-[#EBF3FE] dark:bg-[#1B2D48]',
      onClick: () => onNavigate('integrations'),
    },
    {
      label: 'Build AI Agent',
      desc: 'Tools & chat playground',
      icon: <Bot size={20} className="text-[#39B980]" />,
      bg: 'bg-[#E8F8F0] dark:bg-[#193A2C]',
      onClick: () => onNavigate('agents'),
    },
  ];

  const recentActivity = [
    { title: 'AI Email Assistant executed', meta: '12 steps · 3.2s', time: '2m ago', color: '#39B980' },
    { title: 'Data Sync Flow running batch 2', meta: '96 of 148 rows synced', time: '6m ago', color: '#438CEB' },
    { title: 'Customer Support Agent updated', meta: 'Added Gmail Draft tool', time: '1h ago', color: '#8950F5' },
    { title: 'Template imported by Islam', meta: 'Email to Google Sheets', time: '3h ago', color: '#F2C94C' },
  ];

  return (
    <div className="space-y-6">
      {/* Hero Greeting Card (matches reference #1 and #3) */}
      <section className="clay-card p-6 sm:p-8 flex items-center justify-between gap-6">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#8950F5] mb-1.5">Demo Workspace</p>
          <h1 className="text-2xl sm:text-3xl lg:text-[34px] font-extrabold tracking-tight text-[#24232B] dark:text-white leading-tight">
            {darkMode ? 'Good evening, Islam' : 'Good afternoon, Islam'} <span aria-hidden="true">👋</span>
          </h1>
          <p className="text-sm sm:text-base text-[#757282] dark:text-[#B7B3C7] mt-1.5">
            Automate your work, save time! Build visual workflows and smart AI agents.
          </p>
          <div className="flex flex-wrap items-center gap-3 mt-5">
            <button
              type="button"
              onClick={() => onNavigate('workflow-editor')}
              className="clay-btn-primary px-5 py-2.5 text-sm font-bold flex items-center gap-2 cursor-pointer"
            >
              <Plus size={17} /> Open Workflow Builder
            </button>
            <button
              type="button"
              onClick={() => onNavigate('templates')}
              className="clay-btn-secondary px-5 py-2.5 text-sm font-semibold cursor-pointer"
            >
              Explore Templates
            </button>
          </div>
        </div>
        <div className="hidden sm:block">
          <ClayLightningHero />
        </div>
      </section>

      {/* 4 Stat Cards */}
      <section aria-label="Workspace statistics" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => (
          <div
            key={card.label}
            className={`clay-card-sm p-5 bg-gradient-to-b ${card.tint} flex flex-col items-start gap-3`}
          >
            <div className={`clay-icon-tile w-12 h-12 ${card.bg} flex items-center justify-center`}>
              {card.icon}
            </div>
            <div>
              <p className="text-2xl sm:text-[28px] font-extrabold text-[#24232B] dark:text-white tracking-tight tabular-nums leading-none">
                {card.value}
              </p>
              <p className="text-xs sm:text-sm font-semibold text-[#5F5C6E] dark:text-[#B7B3C7] mt-1.5">
                {card.label}
              </p>
              <p className="text-[11px] text-[#92909D] mt-0.5">{card.sub}</p>
            </div>
          </div>
        ))}
      </section>

      {/* Quick Actions */}
      <section>
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="text-lg font-extrabold text-[#24232B] dark:text-white tracking-tight">Quick Actions</h2>
          <button
            type="button"
            onClick={() => onNavigate('nodes')}
            className="text-xs font-bold text-[#8950F5] hover:underline flex items-center gap-1 cursor-pointer"
          >
            See all <ArrowRight size={13} />
          </button>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {quickActions.map((qa) => (
            <button
              key={qa.label}
              type="button"
              onClick={qa.onClick}
              className="clay-card-sm p-4 flex items-center gap-3.5 text-left hover:-translate-y-0.5 transition-transform cursor-pointer"
            >
              <div className={`clay-icon-tile w-11 h-11 ${qa.bg} flex items-center justify-center shrink-0`}>
                {qa.icon}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#24232B] dark:text-white truncate">{qa.label}</p>
                <p className="text-[11.5px] text-[#92909D] truncate">{qa.desc}</p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Main 2-column grid */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Recent Workflows */}
        <section className="lg:col-span-7 clay-card p-5 sm:p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-extrabold text-[#24232B] dark:text-white tracking-tight">
              Recent Workflows
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('workflows')}
              className="text-xs font-bold text-[#8950F5] hover:underline flex items-center gap-1 cursor-pointer"
            >
              See all <ArrowRight size={13} />
            </button>
          </div>
          <div className="space-y-3">
            {workflows.slice(0, 4).map((wf) => (
              <div
                key={wf.id}
                className="clay-inset p-3.5 sm:p-4 rounded-2xl flex items-center justify-between gap-3 hover:border-[#D9C8FF] dark:hover:border-[#4B3A80] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onOpenWorkflow(wf)}
                  className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div
                    className="clay-icon-tile w-11 h-11 flex items-center justify-center shrink-0"
                    style={{ backgroundColor: wf.bg }}
                  >
                    <ServiceIcon iconKey={wf.iconKey} size={22} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#24232B] dark:text-white truncate">{wf.name}</p>
                    <p className="text-xs text-[#92909D] truncate mt-0.5">
                      Last run: {wf.lastRun} · {formatCompactCount(wf.executions)} runs
                    </p>
                  </div>
                </button>
                <ClayToggle
                  checked={wf.active}
                  onChange={() => onToggleWorkflow(wf.id)}
                  color="green"
                  label={`Toggle ${wf.name}`}
                />
              </div>
            ))}
          </div>
        </section>

        {/* Right column: Usage Growth Chart + Activity Timeline */}
        <div className="lg:col-span-5 space-y-6">
          <section className="clay-card p-5 sm:p-6">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-base font-extrabold text-[#24232B] dark:text-white">Usage Growth</h2>
                <p className="text-xs text-[#92909D]">Monthly workflow executions</p>
              </div>
              <span className="px-2.5 py-1 rounded-xl text-xs font-bold bg-[#E8F8F0] dark:bg-[#193A2C] text-[#1E8E5E] dark:text-[#63E6AB] tabular-nums">
                {executions.length} recorded
              </span>
            </div>
            <div className="h-[168px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={usageData} margin={{ top: 8, right: 6, left: 6, bottom: 0 }}>
                  <defs>
                    <linearGradient id="fpPurpleFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8950F5" stopOpacity={0.34} />
                      <stop offset="95%" stopColor="#8950F5" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#92909D' }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '14px',
                      border: '1px solid #ECEAF1',
                      boxShadow: '0 10px 24px rgba(112,64,232,0.14)',
                      fontSize: '12px',
                    }}
                  />
                  <Area type="monotone" dataKey="executions" stroke="#8950F5" strokeWidth={2.8} fill="url(#fpPurpleFill)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="clay-card p-5 sm:p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-extrabold text-[#24232B] dark:text-white">Activity Feed</h2>
              <button
                type="button"
                onClick={() => onNavigate('executions')}
                className="text-xs font-bold text-[#8950F5] hover:underline cursor-pointer"
              >
                View logs
              </button>
            </div>
            <div className="space-y-3.5">
              {recentActivity.map((act, i) => (
                <div key={i} className="flex items-start gap-3">
                  <span
                    className="w-2.5 h-2.5 rounded-full mt-1.5 shrink-0"
                    style={{ backgroundColor: act.color }}
                    aria-hidden="true"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs sm:text-sm font-semibold text-[#24232B] dark:text-white truncate">{act.title}</p>
                    <p className="text-[11.5px] text-[#92909D]">{act.meta}</p>
                  </div>
                  <span className="text-[11px] text-[#92909D] whitespace-nowrap">{act.time}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* Recent Executions Strip */}
      <section className="clay-card p-5 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <Activity size={18} className="text-[#8950F5]" />
            <h2 className="text-lg font-extrabold text-[#24232B] dark:text-white tracking-tight">Recent Executions</h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('executions')}
            className="text-xs font-bold text-[#8950F5] hover:underline cursor-pointer"
          >
            See all →
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[600px]">
            <thead>
              <tr className="text-[11.5px] font-semibold text-[#92909D] border-b border-[#ECEAF1] dark:border-[#2C283E]">
                <th className="pb-2.5 pr-4">Execution ID</th>
                <th className="pb-2.5 pr-4">Workflow</th>
                <th className="pb-2.5 pr-4">Status</th>
                <th className="pb-2.5 pr-4 text-right">Duration</th>
                <th className="pb-2.5 text-right">Started</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEAF1] dark:divide-[#2C283E]">
              {executions.slice(0, 4).map((ex) => (
                <tr key={ex.id} className="hover:bg-[#F8F7FB] dark:hover:bg-[#231F36] transition-colors">
                  <td className="py-3 pr-4 font-mono text-xs font-semibold text-[#7040E8] dark:text-[#C5AEFF]">{ex.id}</td>
                  <td className="py-3 pr-4 text-sm font-semibold text-[#24232B] dark:text-white">{ex.workflowName}</td>
                  <td className="py-3 pr-4"><ExecutionStatusBadge status={ex.status} /></td>
                  <td className="py-3 pr-4 text-xs text-right font-mono tabular-nums text-[#757282] dark:text-[#B7B3C7]">{ex.durationSec}s</td>
                  <td className="py-3 text-xs text-right text-[#92909D]">{ex.startedAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
