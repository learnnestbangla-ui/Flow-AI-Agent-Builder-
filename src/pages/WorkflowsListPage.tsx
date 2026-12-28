import React, { useState } from 'react';
import {
  Copy,
  Download,
  Edit3,
  MoreVertical,
  Plus,
  Search,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ModalType, WorkflowItem } from '../types/flowpro';
import { computeWorkflowStats, filterWorkflows, formatCompactCount } from '../utils/flowHelpers';
import { ClayEmptyState, ClaySegmented, ClayToggle } from '../components/ui/ClayPrimitives';
import { ServiceIcon } from '../components/ui/ServiceIcon';

interface WorkflowsListPageProps {
  workflows: WorkflowItem[];
  onToggleWorkflow: (id: string) => void;
  onOpenWorkflow: (wf: WorkflowItem) => void;
  onOpenModal: (modal: ModalType) => void;
}

export function WorkflowsListPage({
  workflows,
  onToggleWorkflow,
  onOpenWorkflow,
  onOpenModal,
}: WorkflowsListPageProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);

  const stats = computeWorkflowStats(workflows);
  const filtered = filterWorkflows(workflows, query, filter);

  return (
    <div className="space-y-6">
      {/* Header row matching reference #4 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
            My Workflows
          </h1>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">
            Manage, toggle, share, and edit your visual automations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'import-workflow' })}
            className="clay-btn-secondary px-4 py-2.5 text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer"
          >
            <Upload size={16} /> Import
          </button>
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'create-workflow' })}
            className="clay-btn-primary px-5 py-2.5 text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer"
          >
            <Plus size={17} /> New Workflow
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <ClaySegmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `All (${stats.total})` },
            { value: 'active', label: `Active (${stats.active})` },
            { value: 'inactive', label: `Inactive (${stats.inactive})` },
          ]}
        />
        <div className="relative w-full md:w-72">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#92909D]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search workflows..."
            aria-label="Search workflows"
            className="clay-input w-full h-10 pl-10 pr-4 text-sm"
          />
        </div>
      </div>

      {/* List */}
      {filtered.length === 0 ? (
        <ClayEmptyState
          title="No matching workflows"
          description="Try clearing your search filter or create a brand new automation on the visual canvas."
          actionLabel="Create Workflow"
          onAction={() => onOpenModal({ type: 'create-workflow' })}
          icon={<Search size={26} />}
        />
      ) : (
        <div className="space-y-3.5">
          {filtered.map((wf) => (
            <div
              key={wf.id}
              className="clay-card-sm p-4 sm:p-5 flex items-center justify-between gap-4 relative hover:-translate-y-0.5 transition-transform"
            >
              <button
                type="button"
                onClick={() => onOpenWorkflow(wf)}
                className="flex items-center gap-4 min-w-0 flex-1 text-left cursor-pointer"
              >
                <div
                  className="clay-icon-tile w-12 h-12 sm:w-14 sm:h-14 flex items-center justify-center shrink-0"
                  style={{ backgroundColor: wf.bg }}
                >
                  <ServiceIcon iconKey={wf.iconKey} size={26} />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm sm:text-base font-bold text-[#24232B] dark:text-white truncate">
                    {wf.name}
                  </h3>
                  <p className="text-xs text-[#757282] dark:text-[#B7B3C7] truncate mt-0.5 max-w-2xl">
                    {wf.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#92909D] mt-1.5 tabular-nums">
                    <span>Last run: {wf.lastRun}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatCompactCount(wf.executions)} runs</span>
                    <span aria-hidden="true">·</span>
                    <span>{wf.successRate === null ? 'No completed runs' : `${wf.successRate}% success`}</span>
                    <span aria-hidden="true">·</span>
                    <span>{wf.nodesCount} nodes</span>
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-3 shrink-0">
                <ClayToggle
                  checked={wf.active}
                  onChange={() => onToggleWorkflow(wf.id)}
                  color="green"
                  label={`Toggle ${wf.name}`}
                />
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setMenuOpenId((prev) => (prev === wf.id ? null : wf.id))}
                    aria-label={`Actions for ${wf.name}`}
                    className="clay-btn-secondary w-9 h-9 flex items-center justify-center cursor-pointer text-[#757282]"
                  >
                    <MoreVertical size={16} />
                  </button>
                  {menuOpenId === wf.id ? (
                    <div className="clay-card-sm absolute right-0 mt-2 w-48 p-1.5 z-30">
                      {[
                        {
                          label: 'Open Editor',
                          icon: <Edit3 size={14} />,
                          action: () => onOpenWorkflow(wf),
                        },
                        {
                          label: 'Rename',
                          icon: <Edit3 size={14} />,
                          action: () => onOpenModal({ type: 'rename-workflow', workflow: wf }),
                        },
                        {
                          label: 'Duplicate',
                          icon: <Copy size={14} />,
                          action: () => onOpenModal({ type: 'duplicate-workflow', workflow: wf }),
                        },
                        {
                          label: 'Share',
                          icon: <Share2 size={14} />,
                          action: () => onOpenModal({ type: 'share-workflow', workflowName: wf.name }),
                        },
                        {
                          label: 'Export',
                          icon: <Download size={14} />,
                          action: () => onOpenModal({ type: 'export-workflow', workflowName: wf.name }),
                        },
                      ].map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => {
                            setMenuOpenId(null);
                            opt.action();
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold hover:bg-[#F5F2FD] dark:hover:bg-[#231F36] cursor-pointer"
                        >
                          {opt.icon}
                          {opt.label}
                        </button>
                      ))}
                      <div className="my-1 border-t border-[#ECEAF1] dark:border-[#2C283E]" />
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpenId(null);
                          onOpenModal({ type: 'delete-workflow', workflow: wf });
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#C93B47] hover:bg-[#FDECEC] dark:hover:bg-[#3E1F25] cursor-pointer"
                      >
                        <Trash2 size={14} /> Delete
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
