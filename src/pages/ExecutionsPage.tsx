import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Play,
  RotateCcw,
  Search,
  Square,
  Timer,
} from 'lucide-react';
import type { ExecutionItem, ExecutionStatus, ModalType } from '../types/flowpro';
import { computeExecutionSummary } from '../utils/flowHelpers';
import {
  ClayProgressRing,
  ClaySegmented,
  ExecutionStatusBadge,
} from '../components/ui/ClayPrimitives';

interface ExecutionsPageProps {
  executions: ExecutionItem[];
  onOpenModal: (m: ModalType) => void;
}

export function ExecutionsPage({ executions, onOpenModal }: ExecutionsPageProps) {
  const [filter, setFilter] = useState<'all' | ExecutionStatus>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(executions[0]?.id ?? '');
  const [detailTab, setDetailTab] = useState<'logs' | 'input' | 'output' | 'timeline' | 'details'>('logs');

  const summary = computeExecutionSummary(executions);
  const filtered = executions.filter((ex) => {
    if (filter !== 'all' && ex.status !== filter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return ex.workflowName.toLowerCase().includes(q) || ex.id.toLowerCase().includes(q);
  });

  const selected = executions.find((e) => e.id === selectedId) ?? filtered[0] ?? executions[0];
  const progressPct = selected
    ? Math.round((selected.stepsCompleted / Math.max(1, selected.totalSteps)) * 100)
    : 100;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
            Execution Engine
          </h1>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">
            Monitor live runs, inspect step timelines, inputs, outputs, and logs.
          </p>
        </div>
        {selected ? (
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'download-logs', executionId: selected.id })}
            className="clay-btn-secondary px-4 py-2.5 text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer"
          >
            <Download size={16} /> Download Log
          </button>
        ) : null}
      </div>

      {/* Top Success Banner & Ring matching reference #6 */}
      <div className="grid lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 clay-card p-6 flex flex-col items-center justify-center text-center gap-5">
          <div className="w-full rounded-2xl bg-[#E8F8F0] dark:bg-[#193A2C] px-4 py-3 flex items-center gap-3 text-left">
            <div className="w-9 h-9 rounded-full bg-[#39B980] text-white flex items-center justify-center shrink-0">
              <CheckCircle2 size={20} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-[#1E7F55] dark:text-[#6EEBB3] truncate">
                {selected?.status === 'failed'
                  ? 'Execution Encountered an Error'
                  : selected?.status === 'running'
                  ? 'Workflow Currently Running'
                  : 'Workflow Executed Successfully!'}
              </p>
              <p className="text-xs text-[#2E8C63] dark:text-[#A4F2CE] tabular-nums">
                Completed in {selected?.durationSec ?? 3.2}s · {selected?.totalSteps ?? 12} steps
              </p>
            </div>
          </div>

          <ClayProgressRing
            percent={progressPct}
            size={146}
            stroke={12}
            color={selected?.status === 'failed' ? '#EC5A65' : selected?.status === 'running' ? '#438CEB' : selected?.status === 'waiting' ? '#F2C94C' : '#39B980'}
            label={selected?.status === 'success' ? 'Completed' : selected?.status}
          />

          <div className="grid grid-cols-3 gap-3 w-full">
            <div className="clay-inset p-3 rounded-2xl">
              <Play size={16} className="text-[#438CEB] mx-auto mb-1" />
              <p className="text-base font-extrabold text-[#24232B] dark:text-white tabular-nums">{selected?.totalSteps ?? 0}</p>
              <p className="text-[11px] text-[#92909D]">Steps</p>
            </div>
            <div className="clay-inset p-3 rounded-2xl">
              <Timer size={16} className="text-[#8950F5] mx-auto mb-1" />
              <p className="text-base font-extrabold text-[#24232B] dark:text-white tabular-nums">{selected?.durationSec ?? 0}s</p>
              <p className="text-[11px] text-[#92909D]">Time</p>
            </div>
            <div className="clay-inset p-3 rounded-2xl">
              <CheckCircle2 size={16} className={selected?.errorsCount ? 'text-[#EC5A65] mx-auto mb-1' : 'text-[#39B980] mx-auto mb-1'} />
              <p className="text-base font-extrabold text-[#24232B] dark:text-white tabular-nums">
                {selected?.errorsCount ? `${selected.errorsCount}` : '0'}
              </p>
              <p className="text-[11px] text-[#92909D]">{selected?.errorsCount ? 'Errors' : 'No Errors'}</p>
            </div>
          </div>
        </div>

        {/* Details & Logs Card matching reference #9 */}
        <div className="lg:col-span-7 clay-card p-6 flex flex-col">
          {selected ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-lg font-extrabold text-[#24232B] dark:text-white">{selected.workflowName}</h2>
                  <p className="text-xs text-[#92909D] font-mono tabular-nums">
                    {selected.id} · {selected.startedAt}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <ExecutionStatusBadge status={selected.status} />
                  {selected.status === 'running' ? (
                    <button
                      type="button"
                      onClick={() => onOpenModal({ type: 'cancel-execution', execution: selected })}
                      className="clay-btn-danger px-3 py-1.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Square size={12} /> Cancel
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenModal({ type: 'retry-execution', execution: selected })}
                      className="clay-btn-secondary px-3 py-1.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw size={12} /> Retry
                    </button>
                  )}
                </div>
              </div>

              {selected.errorMessage ? (
                <div className="rounded-2xl bg-[#FDECEC] dark:bg-[#3E1F25] border border-[#F8C2C7] dark:border-[#6A2D37] p-3.5 text-xs font-semibold text-[#C93B47] dark:text-[#FF8C96] mb-4">
                  {selected.errorMessage}
                </div>
              ) : null}

              <div className="mb-4 overflow-x-auto pb-1">
                <ClaySegmented
                  value={detailTab}
                  onChange={setDetailTab}
                  options={[
                    { value: 'logs', label: 'Logs' },
                    { value: 'input', label: 'Input Data' },
                    { value: 'output', label: 'Output Data' },
                    { value: 'timeline', label: 'Timeline' },
                    { value: 'details', label: 'Details' },
                  ]}
                />
              </div>

              <div className="clay-inset p-4 rounded-2xl flex-1 overflow-y-auto min-h-[200px]">
                {detailTab === 'logs' ? (
                  <div className="space-y-3">
                    {selected.logs.map((log, i) => (
                      <div key={i} className="flex items-start gap-3 text-xs">
                        <span
                          className="w-2.5 h-2.5 rounded-full mt-1 shrink-0"
                          style={{
                            backgroundColor:
                              log.status === 'success'
                                ? '#39B980'
                                : log.status === 'running'
                                ? '#438CEB'
                                : log.status === 'waiting'
                                ? '#F2C94C'
                                : '#EC5A65',
                          }}
                        />
                        <span className="font-mono text-[#92909D] tabular-nums shrink-0">{log.time}</span>
                        <span className="font-bold text-[#24232B] dark:text-white shrink-0">{log.node}</span>
                        <span className="text-[#757282] dark:text-[#B7B3C7] flex-1">{log.message}</span>
                        <span className="font-mono text-[#92909D] tabular-nums shrink-0">{log.durationMs}ms</span>
                      </div>
                    ))}
                  </div>
                ) : detailTab === 'input' ? (
                  <pre className="text-xs font-mono text-[#24232B] dark:text-[#E5E0F5] whitespace-pre-wrap">
                    {JSON.stringify(selected.inputData, null, 2)}
                  </pre>
                ) : detailTab === 'output' ? (
                  <pre className="text-xs font-mono text-[#24232B] dark:text-[#E5E0F5] whitespace-pre-wrap">
                    {JSON.stringify(selected.outputData, null, 2)}
                  </pre>
                ) : detailTab === 'timeline' ? (
                  <div className="space-y-3">
                    {selected.logs.map((log, i) => (
                      <div key={i} className="space-y-1">
                        <div className="flex justify-between text-xs font-semibold">
                          <span>{log.node}</span>
                          <span className="font-mono tabular-nums text-[#8950F5]">{log.durationMs}ms</span>
                        </div>
                        <div className="h-2.5 rounded-full bg-[#E8E5F0] dark:bg-[#2C283E] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, Math.max(12, log.durationMs / 25))}%`,
                              backgroundColor: log.status === 'failed' ? '#EC5A65' : log.status === 'running' ? '#438CEB' : '#8950F5',
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <dl className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <dt className="text-[#92909D]">Execution ID</dt>
                      <dd className="font-mono font-bold mt-0.5">{selected.id}</dd>
                    </div>
                    <div>
                      <dt className="text-[#92909D]">Trigger Source</dt>
                      <dd className="font-bold mt-0.5">{selected.trigger}</dd>
                    </div>
                    <div>
                      <dt className="text-[#92909D]">Started</dt>
                      <dd className="font-bold mt-0.5">{selected.startedAt}</dd>
                    </div>
                    <div>
                      <dt className="text-[#92909D]">Steps Progress</dt>
                      <dd className="font-bold mt-0.5 tabular-nums">{selected.stepsCompleted} / {selected.totalSteps}</dd>
                    </div>
                  </dl>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Execution History Table */}
      <section className="clay-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <ClaySegmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `All (${summary.total})` },
              { value: 'success', label: `Success (${summary.counts.success})` },
              { value: 'running', label: `Running (${summary.counts.running})` },
              { value: 'waiting', label: `Waiting (${summary.counts.waiting})` },
              { value: 'failed', label: `Failed (${summary.counts.failed})` },
            ]}
          />
          <div className="relative w-full md:w-64">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#92909D]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search executions..."
              className="clay-input w-full h-10 pl-10 pr-4 text-sm"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[640px]">
            <thead>
              <tr className="text-[11.5px] font-semibold text-[#92909D] border-b border-[#ECEAF1] dark:border-[#2C283E]">
                <th className="pb-2.5 pr-4">ID</th>
                <th className="pb-2.5 pr-4">Workflow</th>
                <th className="pb-2.5 pr-4">Trigger</th>
                <th className="pb-2.5 pr-4">Status</th>
                <th className="pb-2.5 pr-4 text-right">Duration</th>
                <th className="pb-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEAF1] dark:divide-[#2C283E]">
              {filtered.map((ex) => (
                <tr
                  key={ex.id}
                  onClick={() => setSelectedId(ex.id)}
                  className={`cursor-pointer transition-colors ${
                    ex.id === selected?.id
                      ? 'bg-[#F5F0FF] dark:bg-[#261E42]'
                      : 'hover:bg-[#F8F7FB] dark:hover:bg-[#231F36]'
                  }`}
                >
                  <td className="py-3 pr-4 font-mono text-xs font-semibold text-[#7040E8]">{ex.id}</td>
                  <td className="py-3 pr-4 text-sm font-bold text-[#24232B] dark:text-white">{ex.workflowName}</td>
                  <td className="py-3 pr-4 text-xs text-[#757282] dark:text-[#B7B3C7]">{ex.trigger}</td>
                  <td className="py-3 pr-4"><ExecutionStatusBadge status={ex.status} /></td>
                  <td className="py-3 pr-4 text-right text-xs font-mono tabular-nums">{ex.durationSec}s</td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenModal({ type: 'execution-details', execution: ex });
                      }}
                      className="text-xs font-bold text-[#8950F5] hover:underline cursor-pointer"
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
