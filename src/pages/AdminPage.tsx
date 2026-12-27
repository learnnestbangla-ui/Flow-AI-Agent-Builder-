import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  DollarSign,
  FileTerminal,
  GitBranch,
  HeartPulse,
  LayoutDashboard,
  Settings,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from 'recharts';
import { USAGE_GROWTH_DATA } from '../data/mockData';
import { ClayToggle } from '../components/ui/ClayPrimitives';

type AdminTab = 'overview' | 'users' | 'workflows' | 'revenue' | 'health' | 'logs' | 'settings';

export function AdminPage({
  onToast,
}: {
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [flags, setFlags] = useState({
    maintenanceMode: false,
    allowRegistrations: true,
    aiBetaAgents: true,
  });

  const adminNav: { id: AdminTab; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={16} /> },
    { id: 'users', label: 'Users', icon: <Users size={16} /> },
    { id: 'workflows', label: 'Workflows', icon: <GitBranch size={16} /> },
    { id: 'revenue', label: 'Revenue', icon: <DollarSign size={16} /> },
    { id: 'health', label: 'System Health', icon: <HeartPulse size={16} /> },
    { id: 'logs', label: 'System Logs', icon: <FileTerminal size={16} /> },
    { id: 'settings', label: 'Settings', icon: <Settings size={16} /> },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
          Admin Panel
        </h1>
        <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">
          Platform overview, analytics, user directory, health monitoring, and system logs.
        </p>
      </div>

      {/* Matches Reference 1 #10 dual-column Admin Panel layout */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-3 clay-card-sm p-3 space-y-1">
          {adminNav.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer transition-all ${
                tab === item.id
                  ? 'clay-nav-active text-white'
                  : 'text-[#5F5C6E] dark:text-[#B7B3C7] hover:bg-[#F5F2FD] dark:hover:bg-[#231F36]'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </aside>

        <div className="lg:col-span-9 space-y-6">
          {tab === 'overview' || tab === 'revenue' || tab === 'workflows' ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: 'Total Users', value: '12.5K', bg: 'bg-[#F0E9FF] dark:bg-[#2A2147]', color: '#8950F5', icon: <Users size={20} /> },
                  { label: 'Executions', value: '1.2M', bg: 'bg-[#E8F8F0] dark:bg-[#193A2C]', color: '#39B980', icon: <Activity size={20} /> },
                  { label: 'Monthly Rev', value: '$48.2K', bg: 'bg-[#EBF3FE] dark:bg-[#1B2D48]', color: '#438CEB', icon: <DollarSign size={20} /> },
                  { label: 'Avg Success', value: '99.7%', bg: 'bg-[#FEF6E2] dark:bg-[#3A3015]', color: '#D48A18', icon: <BarChart3 size={20} /> },
                ].map((kpi) => (
                  <div key={kpi.label} className="clay-card-sm p-4">
                    <div className={`clay-icon-tile w-10 h-10 ${kpi.bg} flex items-center justify-center mb-3`} style={{ color: kpi.color }}>
                      {kpi.icon}
                    </div>
                    <p className="text-2xl font-extrabold text-[#24232B] dark:text-white tabular-nums">{kpi.value}</p>
                    <p className="text-xs text-[#92909D] mt-0.5">{kpi.label}</p>
                  </div>
                ))}
              </div>

              <div className="clay-card p-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-lg font-extrabold text-[#24232B] dark:text-white">
                      {tab === 'revenue' ? 'Revenue Analytics' : 'Usage Growth'}
                    </h2>
                    <p className="text-xs text-[#92909D]">6-month platform trend</p>
                  </div>
                  <span className="px-3 py-1 rounded-xl text-xs font-bold bg-[#E8F8F0] dark:bg-[#193A2C] text-[#1E8E5E] dark:text-[#63E6AB]">
                    +48%
                  </span>
                </div>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {tab === 'revenue' ? (
                      <BarChart data={USAGE_GROWTH_DATA}>
                        <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#92909D' }} />
                        <Tooltip />
                        <Bar dataKey="revenue" fill="#8950F5" radius={[10, 10, 0, 0]} />
                      </BarChart>
                    ) : (
                      <AreaChart data={USAGE_GROWTH_DATA}>
                        <defs>
                          <linearGradient id="adminFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#8950F5" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#8950F5" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#92909D' }} />
                        <Tooltip />
                        <Area type="monotone" dataKey="users" stroke="#8950F5" strokeWidth={3} fill="url(#adminFill)" />
                      </AreaChart>
                    )}
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="clay-card p-6">
                <h2 className="text-base font-extrabold mb-3">Recent Activities</h2>
                <div className="space-y-3">
                  {[
                    { title: 'New user registered', detail: 'maya.patel@northwind.io joined Pro preview', time: '2m ago' },
                    { title: 'Workflow milestone', detail: '1.2M total platform demo executions reached', time: '24m ago' },
                    { title: 'Integration spike', detail: 'Google Gemini node usage up +31% this week', time: '2h ago' },
                  ].map((act, i) => (
                    <div key={i} className="clay-inset p-3.5 rounded-2xl flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#F0E9FF] dark:bg-[#2A2147] text-[#8950F5] flex items-center justify-center shrink-0">
                          <Users size={16} />
                        </div>
                        <div>
                          <p className="text-xs sm:text-sm font-bold">{act.title}</p>
                          <p className="text-[11.5px] text-[#757282] dark:text-[#B7B3C7]">{act.detail}</p>
                        </div>
                      </div>
                      <span className="text-[11px] text-[#92909D] whitespace-nowrap">{act.time}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : null}

          {tab === 'users' ? (
            <div className="clay-card p-6 overflow-x-auto">
              <h2 className="text-lg font-extrabold mb-4">User Management</h2>
              <table className="w-full text-left min-w-[540px]">
                <thead>
                  <tr className="text-xs text-[#92909D] border-b border-[#ECEAF1] dark:border-[#2C283E]">
                    <th className="pb-2.5 pr-4">Name</th>
                    <th className="pb-2.5 pr-4">Role</th>
                    <th className="pb-2.5 pr-4">Plan</th>
                    <th className="pb-2.5 text-right">Workflows</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEAF1] dark:divide-[#2C283E] text-sm">
                  {[
                    { name: 'Islam', role: 'Owner', plan: 'Pro', wf: 12 },
                    { name: 'Maya Patel', role: 'Admin', plan: 'Business', wf: 28 },
                    { name: 'Liam Chen', role: 'Builder', plan: 'Pro', wf: 9 },
                    { name: 'Sofia Gomez', role: 'Viewer', plan: 'Free', wf: 3 },
                  ].map((u) => (
                    <tr key={u.name}>
                      <td className="py-3 pr-4 font-bold">{u.name}</td>
                      <td className="py-3 pr-4 text-[#757282] dark:text-[#B7B3C7]">{u.role}</td>
                      <td className="py-3 pr-4 text-[#8950F5] font-semibold">{u.plan}</td>
                      <td className="py-3 text-right font-mono tabular-nums">{u.wf}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {tab === 'health' ? (
            <div className="clay-card p-6 grid sm:grid-cols-2 gap-4">
              {[
                { name: 'Workflow Runner Pool', value: '99.98% Healthy', pct: 98, color: '#39B980' },
                { name: 'AI Agent Gateway', value: '99.92% Healthy', pct: 95, color: '#8950F5' },
                { name: 'Webhook Edge Queue', value: '42ms Avg Response', pct: 91, color: '#438CEB' },
                { name: 'Error Monitoring', value: '0.12% Error Rate', pct: 12, color: '#F2C94C' },
              ].map((s) => (
                <div key={s.name} className="clay-inset p-4 rounded-2xl space-y-2">
                  <p className="text-sm font-bold">{s.name}</p>
                  <p className="text-xs text-[#757282] dark:text-[#B7B3C7]">{s.value}</p>
                  <div className="h-2.5 rounded-full bg-[#E6E3EE] dark:bg-[#2C283E] overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${s.pct}%`, backgroundColor: s.color }} />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {tab === 'logs' ? (
            <div className="clay-card p-6 space-y-2.5 font-mono text-xs">
              <h2 className="text-lg font-extrabold font-sans mb-3">System Logs (Demo Preview)</h2>
              {[
                '[10:24:33] INFO  worker-02 completed execution #wf_123456 in 3.2s',
                '[10:22:06] INFO  sync-job batch 2/3 writing to Google Sheets',
                '[09:48:03] WARN  retry scheduled for inventory.demo HTTP 429',
                '[09:12:08] INFO  slack notification dispatched to #sales-inbound',
              ].map((line, i) => (
                <div key={i} className="clay-inset p-3 rounded-xl text-[#24232B] dark:text-[#D9D4EB]">
                  {line}
                </div>
              ))}
            </div>
          ) : null}

          {tab === 'settings' ? (
            <div className="clay-card p-6 space-y-4">
              <h2 className="text-lg font-extrabold">Platform Configuration</h2>
              {[
                { key: 'allowRegistrations' as const, label: 'Enable workspace invites', desc: 'Allow admins to invite new collaborators.' },
                { key: 'aiBetaAgents' as const, label: 'Enable Multi-Agent Builder', desc: 'Expose visual agent-to-agent topology.' },
                { key: 'maintenanceMode' as const, label: 'Maintenance mode banner', desc: 'Display scheduled maintenance preview.' },
              ].map((f) => (
                <div key={f.key} className="clay-inset p-4 rounded-2xl flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-bold">{f.label}</p>
                    <p className="text-xs text-[#757282] dark:text-[#B7B3C7]">{f.desc}</p>
                  </div>
                  <ClayToggle
                    checked={flags[f.key]}
                    color="purple"
                    label={f.label}
                    onChange={(next) => setFlags((prev) => ({ ...prev, [f.key]: next }))}
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={() => onToast('Admin configuration saved (demo)', 'success')}
                className="clay-btn-primary px-6 py-2.5 text-sm font-bold cursor-pointer"
              >
                Save Platform Settings
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
