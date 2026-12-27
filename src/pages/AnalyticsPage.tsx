import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from 'recharts';
import { USAGE_GROWTH_DATA } from '../data/mockData';

const MODEL_SHARE = [
  { name: 'GPT-4o', value: 44, color: '#8950F5' },
  { name: 'Gemini 2.5', value: 34, color: '#438CEB' },
  { name: 'Claude 3.7', value: 22, color: '#39B980' },
];

const TOP_APPS = [
  { app: 'Gmail', runs: 3120 },
  { app: 'Sheets', runs: 2540 },
  { app: 'Telegram', runs: 1980 },
  { app: 'Slack', runs: 1420 },
  { app: 'Notion', runs: 1110 },
];

export function AnalyticsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
          Analytics
        </h1>
        <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">
          Workflow throughput, success metrics, AI token share, and top app usage.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Executions', value: '8,540', delta: '+48%' },
          { label: 'Avg Run Duration', value: '2.9s', delta: '-14%' },
          { label: 'Success Rate', value: '99.7%', delta: '+0.4%' },
          { label: 'AI Tokens Used', value: '420K', delta: '+22%' },
        ].map((k) => (
          <div key={k.label} className="clay-card-sm p-5">
            <p className="text-xs font-semibold text-[#92909D]">{k.label}</p>
            <div className="flex items-baseline justify-between mt-2">
              <span className="text-2xl font-extrabold text-[#24232B] dark:text-white tabular-nums">{k.value}</span>
              <span className="text-xs font-bold text-[#269E6B]">{k.delta}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 clay-card p-6">
          <h2 className="text-lg font-extrabold mb-1">Execution Volume Trend</h2>
          <p className="text-xs text-[#92909D] mb-4">Completed workflow runs over the past 6 months</p>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={USAGE_GROWTH_DATA}>
                <defs>
                  <linearGradient id="anFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#8950F5" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#8950F5" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#92909D' }} />
                <Tooltip />
                <Area type="monotone" dataKey="executions" stroke="#8950F5" strokeWidth={3} fill="url(#anFill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 clay-card p-6 flex flex-col">
          <h2 className="text-lg font-extrabold mb-1">AI Model Share</h2>
          <p className="text-xs text-[#92909D] mb-4">Agent invocations by provider</p>
          <div className="h-[190px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={MODEL_SHARE} dataKey="value" innerRadius={48} outerRadius={78} paddingAngle={4}>
                  {MODEL_SHARE.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-2 mt-2">
            {MODEL_SHARE.map((m) => (
              <div key={m.name} className="flex items-center justify-between text-xs font-semibold">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: m.color }} />
                  <span>{m.name}</span>
                </div>
                <span className="font-mono tabular-nums">{m.value}%</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="clay-card p-6">
        <h2 className="text-lg font-extrabold mb-1">Top Integrations</h2>
        <p className="text-xs text-[#92909D] mb-4">Total node executions by connected service</p>
        <div className="h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={TOP_APPS}>
              <XAxis dataKey="app" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#92909D' }} />
              <Tooltip />
              <Bar dataKey="runs" fill="#8950F5" radius={[12, 12, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
