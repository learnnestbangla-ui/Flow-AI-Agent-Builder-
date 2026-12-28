import React, { useEffect, useState } from 'react';
import { Activity, BarChart3, Clock, FileTerminal, GitBranch, HeartPulse, LayoutDashboard, RefreshCw, Settings, Users } from 'lucide-react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import * as api from '../services/api';

type AdminTab = 'overview' | 'users' | 'workflows' | 'revenue' | 'health' | 'logs' | 'settings';

export function AdminPage({ onToast }: { onToast: (message: string, type?: 'success' | 'info' | 'error') => void }) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = () => {
    setLoading(true); setError('');
    void Promise.all([api.getAdmin(), api.getAuditLogs()]).then(([snapshot, audit]) => { setData(snapshot); setLogs(audit); })
      .catch((e: Error) => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const nav: { id: AdminTab; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={16} /> },
    { id: 'users', label: 'Users', icon: <Users size={16} /> },
    { id: 'workflows', label: 'Workflows', icon: <GitBranch size={16} /> },
    { id: 'revenue', label: 'Revenue', icon: <BarChart3 size={16} /> },
    { id: 'health', label: 'System Health', icon: <HeartPulse size={16} /> },
    { id: 'logs', label: 'System Logs', icon: <FileTerminal size={16} /> },
    { id: 'settings', label: 'Settings', icon: <Settings size={16} /> },
  ];
  const counts = data?.counts ?? {};
  const metrics = data?.metrics ?? {};
  const kpis = [
    { label: 'Workflows', value: counts.workflows ?? '—', icon: <GitBranch size={20} />, color: '#8950F5' },
    { label: 'Executions', value: counts.executions ?? '—', icon: <Activity size={20} />, color: '#39B980' },
    { label: 'AI Agents', value: counts.agents ?? '—', icon: <Users size={20} />, color: '#438CEB' },
    { label: 'Success Rate', value: data?.analytics?.successRate === null || data?.analytics?.successRate === undefined ? '—' : `${data.analytics.successRate}%`, icon: <BarChart3 size={20} />, color: '#D48A18' },
  ];

  return <div className="space-y-6">
    <div className="flex items-start justify-between gap-4">
      <div><h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">Admin Panel</h1>
        <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">Persisted platform activity, worker health, and audit records.</p></div>
      <button type="button" onClick={load} className="clay-btn-secondary px-3 py-2 text-xs font-bold flex items-center gap-2 cursor-pointer"><RefreshCw size={14} /> Refresh</button>
    </div>
    {error ? <div className="clay-card-sm p-4 text-sm text-[#C93B47]">{error}</div> : null}
    <div className="grid lg:grid-cols-12 gap-6 items-start">
      <aside className="lg:col-span-3 clay-card-sm p-3 space-y-1">
        {nav.map((item) => <button key={item.id} type="button" onClick={() => setTab(item.id)} className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer transition-all ${tab === item.id ? 'clay-nav-active text-white' : 'text-[#5F5C6E] dark:text-[#B7B3C7] hover:bg-[#F5F2FD] dark:hover:bg-[#231F36]'}`}>{item.icon}{item.label}</button>)}
      </aside>
      <div className="lg:col-span-9 space-y-6">
        {(tab === 'overview' || tab === 'workflows') ? <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{kpis.map((kpi) => <div key={kpi.label} className="clay-card-sm p-4">
            <div className="clay-icon-tile w-10 h-10 bg-[#F0E9FF] dark:bg-[#2A2147] flex items-center justify-center mb-3" style={{ color: kpi.color }}>{kpi.icon}</div>
            <p className="text-2xl font-extrabold text-[#24232B] dark:text-white tabular-nums">{loading && !data ? '…' : kpi.value}</p><p className="text-xs text-[#92909D] mt-0.5">{kpi.label}</p>
          </div>)}</div>
          <div className="clay-card p-6"><div className="flex items-center justify-between mb-4"><div><h2 className="text-lg font-extrabold">Execution Activity</h2><p className="text-xs text-[#92909D]">Six-month persisted execution trend</p></div><span className="text-xs text-[#92909D]">No estimated growth</span></div>
            {data?.analytics?.activityAvailable ? <div className="h-[240px]"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data.analytics.monthlyActivity}><defs><linearGradient id="adminFill" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#8950F5" stopOpacity={0.35} /><stop offset="95%" stopColor="#8950F5" stopOpacity={0.02} /></linearGradient></defs><XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#92909D' }} /><Tooltip /><Area type="monotone" dataKey="executions" stroke="#8950F5" strokeWidth={3} fill="url(#adminFill)" /></AreaChart></ResponsiveContainer></div> : <Empty text="No timestamped executions yet." />}
          </div>
          <div className="clay-card p-6"><h2 className="text-base font-extrabold mb-3">Recent Audit Activities</h2>{logs.length ? <div className="space-y-3">{logs.slice(0, 6).map((entry) => <div key={entry.id} className="clay-inset p-3.5 rounded-2xl"><p className="text-xs sm:text-sm font-bold">{entry.action}</p><p className="text-[11px] text-[#92909D] mt-1">{entry.createdAt ? new Date(entry.createdAt).toLocaleString() : 'Recorded activity'}</p></div>)}</div> : <Empty text="No audit events recorded yet." />}</div>
        </> : null}

        {tab === 'users' ? <div className="clay-card p-6"><h2 className="text-lg font-extrabold mb-3">User Management</h2><Empty text="User registration and login are disabled in this deployment. No user directory or membership metrics are available." /><p className="text-xs text-[#92909D] mt-4">External OAuth connections are managed separately under Security.</p></div> : null}

        {tab === 'revenue' ? <div className="clay-card p-6"><h2 className="text-lg font-extrabold mb-3">Revenue Analytics</h2><Empty text="Revenue analytics and payment processing are disabled. No charges, invoices, or payment records are collected." /></div> : null}

        {tab === 'health' ? <div className="grid sm:grid-cols-2 gap-4">
          <HealthCard title="Backend Store" value={metrics.store ?? 'unknown'} detail={metrics.demoMode ? 'Demo Mode · file/development storage' : 'Configured storage'} />
          <HealthCard title="Process Uptime" value={`${metrics.uptimeSec ?? 0}s`} detail="Measured from the backend process" />
          <HealthCard title="Queue" value={`${metrics.queue?.pending ?? 0} pending`} detail={`${metrics.queue?.running ?? 0} running · ${metrics.queue?.dead ?? 0} dead-letter`} />
          <HealthCard title="Integration Activity" value={`${counts.apiCalls ?? 0} calls`} detail={`${counts.mcpToolExecutions ?? 0} successful MCP tool runs`} />
        </div> : null}

        {tab === 'logs' ? <div className="clay-card p-6 space-y-2.5 font-mono text-xs"><h2 className="text-lg font-extrabold font-sans mb-3">Audit Log</h2>{logs.length ? logs.map((entry) => <div key={entry.id} className="clay-inset p-3 rounded-xl text-[#24232B] dark:text-[#D9D4EB]">{entry.createdAt ? new Date(entry.createdAt).toISOString() : ''} · {entry.action} · {entry.actor ?? 'system'}</div>) : <Empty text="No audit events have been persisted." />}</div> : null}

        {tab === 'settings' ? <div className="clay-card p-6 space-y-4"><h2 className="text-lg font-extrabold">Platform Configuration</h2>
          <SettingRow label="Registration / login" value="Disabled" description="Intentionally disabled; no registration endpoint is enabled." />
          <SettingRow label="Payment processing" value="Disabled" description="Demo plan previews do not process payments." />
          <SettingRow label="Storage mode" value={metrics.store ?? 'unknown'} description="Change DATABASE_URL and server environment variables to configure production storage." />
          <SettingRow label="Admin authentication" value="Environment controlled" description="Set ADMIN_API_TOKEN and API_AUTH_REQUIRED on the server; browser settings cannot change server security." />
          <p className="text-xs text-[#92909D]">Server configuration is read-only in this UI.</p>
        </div> : null}
      </div>
    </div>
  </div>;
}

function Empty({ text }: { text: string }) { return <div className="clay-inset p-5 rounded-2xl text-sm text-[#92909D]">{text}</div>; }
function HealthCard({ title, value, detail }: { title: string; value: string; detail: string }) { return <div className="clay-inset p-4 rounded-2xl space-y-2"><div className="flex items-center gap-2"><Clock size={15} className="text-[#8950F5]" /><p className="text-sm font-bold">{title}</p></div><p className="text-lg font-extrabold">{value}</p><p className="text-xs text-[#757282] dark:text-[#B7B3C7]">{detail}</p></div>; }
function SettingRow({ label, value, description }: { label: string; value: string; description: string }) { return <div className="clay-inset p-4 rounded-2xl flex items-center justify-between gap-4"><div><p className="text-sm font-bold">{label}</p><p className="text-xs text-[#757282] dark:text-[#B7B3C7]">{description}</p></div><span className="text-xs font-bold text-[#8950F5] whitespace-nowrap">{value}</span></div>; }
