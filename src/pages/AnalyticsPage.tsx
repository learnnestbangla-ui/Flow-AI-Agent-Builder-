import React, { useEffect, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { AlertCircle, Database, RefreshCw } from 'lucide-react';
import * as api from '../services/api';

const COLORS = ['#8950F5', '#438CEB', '#39B980', '#D48A18', '#5865F2', '#EA4335'];
const formatNumber = (value: number | null | undefined) => value === null || value === undefined ? '—' : new Intl.NumberFormat().format(value);
const formatDuration = (value: number | null | undefined) => value === null || value === undefined ? '—' : `${value < 10 ? value.toFixed(1) : Math.round(value)}s`;

export function AnalyticsPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = () => {
    setLoading(true); setError('');
    void api.getAnalytics().then(setData).catch((e: Error) => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const cards = [
    { label: 'Total Executions', value: formatNumber(data?.totalExecutions), note: data ? `${data.successfulExecutions ?? 0} successful` : 'Loading persisted runs' },
    { label: 'Avg Run Duration', value: formatDuration(data?.averageExecutionSeconds), note: 'Measured from execution records' },
    { label: 'Success Rate', value: data?.successRate === null || data?.successRate === undefined ? '—' : `${data.successRate}%`, note: 'Completed runs only' },
    { label: 'AI Tokens Used', value: 'Unavailable', note: data?.aiTokensUsed?.reason ?? 'Provider usage is not persisted' },
  ];
  const models = (data?.aiModelShare ?? []).map((m: any, i: number) => ({ ...m, color: COLORS[i % COLORS.length] }));
  const integrations = data?.integrationUsage ?? [];
  const hasActivity = Boolean(data?.activityAvailable);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">Analytics</h1>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">Workflow throughput and integration usage from persisted backend records.</p>
        </div>
        <button type="button" onClick={load} className="clay-btn-secondary px-3 py-2 text-xs font-bold flex items-center gap-2 cursor-pointer"><RefreshCw size={14} /> Refresh</button>
      </div>

      {error ? <div className="clay-card-sm p-4 text-sm text-[#C93B47] flex items-center gap-2"><AlertCircle size={17} /> {error}</div> : null}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((k) => <div key={k.label} className="clay-card-sm p-5">
          <p className="text-xs font-semibold text-[#92909D]">{k.label}</p>
          <div className="mt-2 text-2xl font-extrabold text-[#24232B] dark:text-white tabular-nums">{loading && !data ? '…' : k.value}</div>
          <p className="text-[11px] text-[#92909D] mt-1">{k.note}</p>
        </div>)}
      </div>

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 clay-card p-6">
          <h2 className="text-lg font-extrabold mb-1">Execution Volume Trend</h2>
          <p className="text-xs text-[#92909D] mb-4">Persisted workflow runs over the past six calendar months</p>
          {hasActivity ? <div className="h-[260px] w-full"><ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data.monthlyActivity}>
              <defs><linearGradient id="anFill" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#8950F5" stopOpacity={0.35} /><stop offset="95%" stopColor="#8950F5" stopOpacity={0} /></linearGradient></defs>
              <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#92909D' }} />
              <Tooltip /><Area type="monotone" dataKey="executions" stroke="#8950F5" strokeWidth={3} fill="url(#anFill)" />
            </AreaChart>
          </ResponsiveContainer></div> : <EmptyChart text="No timestamped execution records yet. Run a workflow to populate this chart." />}
        </div>

        <div className="lg:col-span-4 clay-card p-6 flex flex-col">
          <h2 className="text-lg font-extrabold mb-1">AI Model Share</h2>
          <p className="text-xs text-[#92909D] mb-4">Assistant messages grouped by persisted provider/model</p>
          {models.length ? <><div className="h-[190px] w-full"><ResponsiveContainer width="100%" height="100%"><PieChart>
            <Pie data={models} dataKey="value" nameKey="name" innerRadius={48} outerRadius={78} paddingAngle={4}>{models.map((entry: any) => <Cell key={entry.name} fill={entry.color} />)}</Pie><Tooltip />
          </PieChart></ResponsiveContainer></div>
          <div className="space-y-2 mt-2">{models.map((m: any) => <div key={m.name} className="flex items-center justify-between text-xs font-semibold"><div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: m.color }} /><span>{m.name}</span></div><span className="font-mono tabular-nums">{m.value}</span></div>)}</div></> : <EmptyChart text="No AI invocations recorded. Token usage is never estimated." />}
        </div>
      </div>

      <div className="clay-card p-6">
        <div className="flex items-center justify-between mb-1"><h2 className="text-lg font-extrabold">Top Integrations</h2><Database size={18} className="text-[#8950F5]" /></div>
        <p className="text-xs text-[#92909D] mb-4">Recorded connector actions and outgoing webhook deliveries</p>
        {integrations.length ? <div className="h-[220px] w-full"><ResponsiveContainer width="100%" height="100%"><BarChart data={integrations}>
          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#92909D' }} /><Tooltip /><Bar dataKey="runs" fill="#8950F5" radius={[12, 12, 0, 0]} />
        </BarChart></ResponsiveContainer></div> : <EmptyChart text="No connector or webhook deliveries recorded yet." />}
      </div>
      {data?.generatedAt ? <p className="text-[11px] text-[#92909D]">Snapshot generated {new Date(data.generatedAt).toLocaleString()} · Source: backend analytics</p> : null}
    </div>
  );
}

function EmptyChart({ text }: { text: string }) {
  return <div className="h-[180px] clay-inset rounded-2xl flex items-center justify-center text-center p-6 text-sm text-[#92909D]">{text}</div>;
}
