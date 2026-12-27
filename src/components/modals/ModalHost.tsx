import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  FileText,
  Image as ImageIcon,
  Keyboard,
  Search,
  ShieldCheck,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AgentItem,
  ApiKeyItem,
  ModalType,
  PageRoute,
  WorkflowItem,
} from '../../types/flowpro';
import { validateWorkflowName } from '../../utils/flowHelpers';
import { ExecutionStatusBadge } from '../ui/ClayPrimitives';
import { ServiceIcon } from '../ui/ServiceIcon';

interface ModalHostProps {
  modal: ModalType;
  onClose: () => void;
  onNavigate: (route: PageRoute) => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
  onCreateWorkflow: (name: string, description: string) => void;
  onRenameWorkflow: (id: string, name: string) => void;
  onDuplicateWorkflow: (wf: WorkflowItem) => void;
  onDeleteWorkflow: (id: string) => void;
  onCreateAgent: (name: string, model: string, description: string) => void;
  onDeleteAgent: (id: string) => void;
  onToggleIntegration: (id: string, connected: boolean) => void;
  onCreateApiKey: (name: string, scope: string) => void;
  onDeleteApiKey: (id: string) => void;
  onUseTemplate: (name: string) => void;
  onRetryExecution: (id: string) => void;
  onCancelExecution: (id: string) => void;
  onSelectPlan: (planName: string) => void;
  onRunWorkflow?: (workflowName: string) => void;
}

function ModalFrame({
  title,
  subtitle,
  onClose,
  maxWidth = 'max-w-md',
  children,
}: {
  title?: string;
  subtitle?: string;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label="Close dialog"
        className="absolute inset-0 bg-[#1B1633]/40 backdrop-blur-[3px] cursor-pointer"
        onClick={onClose}
      />
      <div className={`relative clay-card-lg w-full ${maxWidth} p-6 sm:p-7 z-10 max-h-[90vh] overflow-y-auto`}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="clay-btn-secondary w-9 h-9 flex items-center justify-center absolute top-4 right-4 cursor-pointer text-[#757282] dark:text-[#B7B3C7]"
        >
          <X size={16} />
        </button>
        {title ? (
          <div className="pr-10 mb-5">
            <h2 className="text-xl font-extrabold text-[#24232B] dark:text-white tracking-tight">{title}</h2>
            {subtitle ? (
              <p className="text-xs sm:text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">{subtitle}</p>
            ) : null}
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}

export function ModalHost(props: ModalHostProps) {
  const { modal, onClose, onToast } = props;
  const [textA, setTextA] = useState('');
  const [textB, setTextB] = useState('');
  const [selectVal, setSelectVal] = useState('GPT-4o');
  const [exportFormat, setExportFormat] = useState<'JSON' | 'PNG' | 'PDF'>('JSON');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  if (!modal) return null;

  const resetAndClose = () => {
    setTextA('');
    setTextB('');
    setErrorMsg(null);
    onClose();
  };

  if (modal.type === 'create-workflow') {
    return (
      <ModalFrame
        title="Create Workflow"
        subtitle="Start a new automation in Demo Workspace"
        onClose={resetAndClose}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const err = validateWorkflowName(textA);
            if (err) {
              setErrorMsg(err);
              return;
            }
            props.onCreateWorkflow(textA.trim(), textB.trim() || 'Custom FlowPro automation workflow.');
            resetAndClose();
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="wf-name" className="block text-xs font-bold text-[#24232B] dark:text-white mb-1.5">
              Workflow Name
            </label>
            <input
              id="wf-name"
              value={textA}
              onChange={(e) => {
                setTextA(e.target.value);
                setErrorMsg(null);
              }}
              placeholder="e.g. Daily Lead Digest"
              className="clay-input w-full h-11 px-3.5 text-sm"
            />
            {errorMsg ? <p className="text-xs font-semibold text-[#C93B47] mt-1.5">{errorMsg}</p> : null}
          </div>
          <div>
            <label htmlFor="wf-desc" className="block text-xs font-bold text-[#24232B] dark:text-white mb-1.5">
              Description
            </label>
            <textarea
              id="wf-desc"
              rows={3}
              value={textB}
              onChange={(e) => setTextB(e.target.value)}
              placeholder="Briefly explain what this workflow automates"
              className="clay-input w-full p-3.5 text-sm resize-none"
            />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
              Cancel
            </button>
            <button type="submit" className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer">
              Create Workflow
            </button>
          </div>
        </form>
      </ModalFrame>
    );
  }

  if (modal.type === 'rename-workflow') {
    const initial = textA || modal.workflow.name;
    return (
      <ModalFrame title="Rename Workflow" onClose={resetAndClose}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const err = validateWorkflowName(initial);
            if (err) {
              setErrorMsg(err);
              return;
            }
            props.onRenameWorkflow(modal.workflow.id, initial.trim());
            resetAndClose();
          }}
          className="space-y-4"
        >
          <input
            value={initial}
            onChange={(e) => {
              setTextA(e.target.value);
              setErrorMsg(null);
            }}
            aria-label="New workflow name"
            className="clay-input w-full h-11 px-3.5 text-sm"
          />
          {errorMsg ? <p className="text-xs font-semibold text-[#C93B47]">{errorMsg}</p> : null}
          <div className="flex justify-end gap-2.5">
            <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
              Cancel
            </button>
            <button type="submit" className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer">
              Save Name
            </button>
          </div>
        </form>
      </ModalFrame>
    );
  }

  if (modal.type === 'duplicate-workflow') {
    return (
      <ModalFrame
        title="Duplicate Workflow"
        subtitle={`Create a copy of "${modal.workflow.name}"`}
        onClose={resetAndClose}
      >
        <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mb-5">
          All nodes, visual connections, and settings will be cloned into a new inactive workflow.
        </p>
        <div className="flex justify-end gap-2.5">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              props.onDuplicateWorkflow(modal.workflow);
              resetAndClose();
            }}
            className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Duplicate
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'delete-workflow') {
    return (
      <ModalFrame onClose={resetAndClose} maxWidth="max-w-sm">
        <div className="text-center py-2">
          <div className="w-16 h-16 rounded-full bg-[#FEF4D9] dark:bg-[#3A3015] flex items-center justify-center mx-auto mb-4 text-[#F2A93B] shadow-md">
            <AlertTriangle size={30} />
          </div>
          <h2 className="text-xl font-extrabold text-[#24232B] dark:text-white">Are you sure?</h2>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1.5">
            Delete “{modal.workflow.name}”? This action cannot be undone.
          </p>
          <div className="grid grid-cols-2 gap-3 mt-6">
            <button type="button" onClick={resetAndClose} className="clay-btn-secondary py-2.5 text-sm font-semibold cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                props.onDeleteWorkflow(modal.workflow.id);
                resetAndClose();
              }}
              className="clay-btn-primary py-2.5 text-sm font-semibold cursor-pointer"
            >
              Delete
            </button>
          </div>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'share-workflow') {
    const url = `https://flowpro.app/workflow/${modal.workflowName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 18)}`;
    return (
      <ModalFrame
        title="Share Workflow"
        subtitle="Share your workflow with others"
        onClose={resetAndClose}
      >
        <div className="flex items-center gap-2 mb-5">
          <input readOnly value={url} aria-label="Share link" className="clay-input flex-1 h-11 px-3 text-xs font-mono" />
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(url).catch(() => {});
              onToast('Share link copied to clipboard', 'success');
            }}
            className="clay-btn-primary px-4 h-11 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Copy size={14} /> Copy
          </button>
        </div>
        <div className="flex items-center justify-center gap-3 mb-5">
          {['X / Twitter', 'Facebook', 'LinkedIn', 'Telegram'].map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => onToast(`Opened ${ch} share preview`, 'info')}
              className="clay-btn-secondary px-3 py-2 text-[11px] font-semibold cursor-pointer"
            >
              {ch}
            </button>
          ))}
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={resetAndClose} className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer">
            Close
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'export-workflow') {
    return (
      <ModalFrame title="Export Workflow" subtitle={`Choose format for ${modal.workflowName}`} onClose={resetAndClose}>
        <div className="grid grid-cols-3 gap-3 mb-6">
          {(
            [
              { id: 'JSON', icon: <FileJson size={20} /> },
              { id: 'PNG', icon: <ImageIcon size={20} /> },
              { id: 'PDF', icon: <FileText size={20} /> },
            ] as const
          ).map((fmt) => {
            const active = exportFormat === fmt.id;
            return (
              <button
                key={fmt.id}
                type="button"
                onClick={() => setExportFormat(fmt.id)}
                className={`p-4 rounded-2xl border flex flex-col items-center gap-2 font-bold text-xs cursor-pointer transition-all ${
                  active
                    ? 'clay-nav-active text-white border-transparent'
                    : 'clay-card-sm text-[#24232B] dark:text-white'
                }`}
              >
                {fmt.icon}
                {fmt.id}
              </button>
            );
          })}
        </div>
        <div className="flex justify-end gap-2.5">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onToast(`Exported ${modal.workflowName}.${exportFormat.toLowerCase()} (demo)`, 'success');
              resetAndClose();
            }}
            className="clay-btn-primary px-5 py-2.5 text-sm font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={15} /> Export
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'import-workflow') {
    return (
      <ModalFrame title="Import Workflow" subtitle="Supports FlowPro JSON workflow exports" onClose={resetAndClose}>
        <div className="clay-inset border-2 border-dashed border-[#CBB6FA] dark:border-[#4B3A80] p-8 rounded-2xl text-center mb-5">
          <div className="w-12 h-12 rounded-2xl bg-[#F0E9FF] dark:bg-[#2A2147] text-[#8950F5] flex items-center justify-center mx-auto mb-3">
            <UploadCloud size={24} />
          </div>
          <p className="text-sm font-bold text-[#24232B] dark:text-white">Drag & drop your file here</p>
          <p className="text-xs text-[#8950F5] font-semibold mt-1">or click to browse</p>
          <p className="text-[11px] text-[#92909D] mt-2">Supports: JSON files</p>
        </div>
        <div className="flex justify-end gap-2.5">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              props.onCreateWorkflow('Imported JSON Flow', 'Imported from sample FlowPro JSON schema.');
              resetAndClose();
            }}
            className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Import Sample File
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'run-workflow') {
    return (
      <ModalFrame title="Run Workflow Preview" subtitle={`Simulate execution for "${modal.workflowName}"`} onClose={resetAndClose}>
        <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mb-5">
          This run is queued on the FlowPro backend worker, executes each node for real, and records its log in the Execution Engine. Integrations without live credentials run in clearly-labelled Demo Mode.
        </p>
        <div className="flex justify-end gap-2.5">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              if (props.onRunWorkflow) {
                props.onRunWorkflow(modal.workflowName);
              } else {
                onToast(`Executed "${modal.workflowName}" — 12 steps passed in 3.2s`, 'success');
                props.onNavigate('executions');
              }
              resetAndClose();
            }}
            className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Run Now
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'create-agent') {
    return (
      <ModalFrame title="Create AI Agent" subtitle="Configure a new autonomous assistant" onClose={resetAndClose}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!textA.trim()) {
              setErrorMsg('Please enter an agent name.');
              return;
            }
            props.onCreateAgent(textA.trim(), selectVal, textB.trim() || 'Smart multi-tool AI agent for FlowPro.');
            resetAndClose();
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="agent-name" className="block text-xs font-bold mb-1.5">Agent Name</label>
            <input
              id="agent-name"
              value={textA}
              onChange={(e) => {
                setTextA(e.target.value);
                setErrorMsg(null);
              }}
              placeholder="e.g. Sales Qualifier Bot"
              className="clay-input w-full h-11 px-3.5 text-sm"
            />
            {errorMsg ? <p className="text-xs font-semibold text-[#C93B47] mt-1">{errorMsg}</p> : null}
          </div>
          <div>
            <label htmlFor="agent-model" className="block text-xs font-bold mb-1.5">Select Model</label>
            <select
              id="agent-model"
              value={selectVal}
              onChange={(e) => setSelectVal(e.target.value)}
              className="clay-input w-full h-11 px-3.5 text-sm"
            >
              <option value="GPT-4o">GPT-4o</option>
              <option value="Gemini 2.5 Pro">Gemini 2.5 Pro</option>
              <option value="Claude 3.7 Sonnet">Claude 3.7 Sonnet</option>
            </select>
          </div>
          <div>
            <label htmlFor="agent-desc" className="block text-xs font-bold mb-1.5">Description</label>
            <textarea
              id="agent-desc"
              rows={2}
              value={textB}
              onChange={(e) => setTextB(e.target.value)}
              placeholder="What should this agent accomplish?"
              className="clay-input w-full p-3 text-sm resize-none"
            />
          </div>
          <div className="flex justify-end gap-2.5">
            <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
              Cancel
            </button>
            <button type="submit" className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer">
              Create Agent
            </button>
          </div>
        </form>
      </ModalFrame>
    );
  }

  if (modal.type === 'delete-agent') {
    const ag: AgentItem = modal.agent;
    return (
      <ModalFrame onClose={resetAndClose} maxWidth="max-w-sm">
        <div className="text-center py-2">
          <div className="w-16 h-16 rounded-full bg-[#FDECEC] dark:bg-[#3E1F25] flex items-center justify-center mx-auto mb-4 text-[#EC5A65]">
            <AlertTriangle size={28} />
          </div>
          <h2 className="text-xl font-extrabold text-[#24232B] dark:text-white">Delete Agent?</h2>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1.5">
            Remove “{ag.name}” from your AI Agent workspace?
          </p>
          <div className="grid grid-cols-2 gap-3 mt-6">
            <button type="button" onClick={resetAndClose} className="clay-btn-secondary py-2.5 text-sm font-semibold cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                props.onDeleteAgent(ag.id);
                resetAndClose();
              }}
              className="clay-btn-danger py-2.5 text-sm font-semibold cursor-pointer"
            >
              Delete
            </button>
          </div>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'connect-integration') {
    const app = modal.integration;
    return (
      <ModalFrame onClose={resetAndClose} maxWidth="max-w-md">
        <div className="flex items-center gap-3.5 mb-5">
          <div className="clay-icon-tile w-14 h-14 flex items-center justify-center" style={{ backgroundColor: app.bg }}>
            <ServiceIcon iconKey={app.iconKey} size={28} />
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-[#24232B] dark:text-white">
              Connect {app.name}
            </h2>
            <p className="text-xs text-[#757282] dark:text-[#B7B3C7]">
              Sync your {app.name} account securely (demo preview)
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 clay-inset p-4 rounded-2xl mb-5">
          <ul className="space-y-2.5">
            {app.permissions.map((perm) => (
              <li key={perm} className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#24232B] dark:text-white">
                <CheckCircle2 size={16} className="text-[#39B980] shrink-0" />
                {perm}
              </li>
            ))}
          </ul>
          <div className="w-16 h-16 rounded-2xl bg-white dark:bg-[#1C1A29] flex items-center justify-center shadow-md shrink-0 relative">
            <ServiceIcon iconKey={app.iconKey} size={32} />
            <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#39B980] text-white flex items-center justify-center shadow-sm">
              <ShieldCheck size={13} />
            </span>
          </div>
        </div>

        {app.authType === 'apikey' ? (
          <div className="mb-4">
            <label htmlFor="api-key-val" className="block text-xs font-bold mb-1.5">
              API Key / Token (Demo placeholder)
            </label>
            <input
              id="api-key-val"
              type="password"
              value={textA}
              onChange={(e) => setTextA(e.target.value)}
              placeholder="fp-demo-••••••••••••••••"
              className="clay-input w-full h-11 px-3.5 text-sm"
            />
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => {
            props.onToggleIntegration(app.id, true);
            resetAndClose();
          }}
          className="clay-btn-primary w-full py-3 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <ShieldCheck size={17} />
          {app.authType === 'oauth' ? `Connect with ${app.name}` : `Save ${app.name} Credentials`}
        </button>
        <p className="text-[11px] text-center text-[#92909D] mt-3">
          UI demo preview only · No external account is connected
        </p>
      </ModalFrame>
    );
  }

  if (modal.type === 'disconnect-integration') {
    return (
      <ModalFrame
        title={`Disconnect ${modal.integration.name}?`}
        subtitle="Workflows using this app will pause until reconnected."
        onClose={resetAndClose}
        maxWidth="max-w-sm"
      >
        <div className="flex justify-end gap-2.5 mt-4">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              props.onToggleIntegration(modal.integration.id, false);
              resetAndClose();
            }}
            className="clay-btn-danger px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Disconnect
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'custom-api') {
    return (
      <ModalFrame title="Add Custom API Integration" subtitle="Configure a reusable HTTP or Webhook endpoint" onClose={resetAndClose}>
        <div className="space-y-3.5">
          <input placeholder="Integration name (e.g. Internal CRM)" className="clay-input w-full h-11 px-3.5 text-sm" />
          <div className="grid grid-cols-3 gap-2">
            <select aria-label="HTTP Method" className="clay-input h-11 px-3 text-sm">
              <option>GET</option>
              <option>POST</option>
              <option>PUT</option>
            </select>
            <input placeholder="https://api.example.com/v1" className="clay-input col-span-2 h-11 px-3.5 text-sm" />
          </div>
          <textarea rows={3} placeholder='{"Authorization": "Bearer ..."}' className="clay-input w-full p-3 text-xs font-mono resize-none" />
          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onToast('Custom API integration saved in demo workspace', 'success');
                resetAndClose();
              }}
              className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer"
            >
              Save Integration
            </button>
          </div>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'create-apikey') {
    return (
      <ModalFrame title="Create API Key" subtitle="Mock credential entry for UI preview" onClose={resetAndClose}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!textA.trim()) {
              setErrorMsg('Please provide a key label.');
              return;
            }
            props.onCreateApiKey(textA.trim(), textB.trim() || 'Workflows · Read');
            resetAndClose();
          }}
          className="space-y-4"
        >
          <input
            value={textA}
            onChange={(e) => {
              setTextA(e.target.value);
              setErrorMsg(null);
            }}
            placeholder="Key label (e.g. Staging Webhook)"
            className="clay-input w-full h-11 px-3.5 text-sm"
          />
          {errorMsg ? <p className="text-xs font-semibold text-[#C93B47]">{errorMsg}</p> : null}
          <input
            value={textB}
            onChange={(e) => setTextB(e.target.value)}
            placeholder="Scope (e.g. AI Models · Read/Write)"
            className="clay-input w-full h-11 px-3.5 text-sm"
          />
          <div className="flex justify-end gap-2.5">
            <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
              Cancel
            </button>
            <button type="submit" className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer">
              Generate Key
            </button>
          </div>
        </form>
      </ModalFrame>
    );
  }

  if (modal.type === 'delete-apikey') {
    const k: ApiKeyItem = modal.apiKey;
    return (
      <ModalFrame title="Revoke API Key?" subtitle={`Revoke "${k.name}" (${k.prefix})`} onClose={resetAndClose} maxWidth="max-w-sm">
        <div className="flex justify-end gap-2.5 mt-4">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              props.onDeleteApiKey(k.id);
              resetAndClose();
            }}
            className="clay-btn-danger px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Revoke
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'execution-details') {
    const ex = modal.execution;
    return (
      <ModalFrame title="Execution Details" subtitle={`${ex.workflowName} · ${ex.id}`} onClose={resetAndClose} maxWidth="max-w-xl">
        <div className="flex items-center justify-between gap-3 mb-4">
          <ExecutionStatusBadge status={ex.status} />
          <span className="text-xs text-[#757282] dark:text-[#B7B3C7] tabular-nums">{ex.durationSec}s · {ex.startedAt}</span>
        </div>
        <div className="clay-inset p-3.5 rounded-2xl space-y-2 mb-4 max-h-56 overflow-y-auto">
          {ex.logs.map((l, i) => (
            <div key={i} className="flex items-center gap-3 text-xs">
              <span className="font-mono text-[#92909D] tabular-nums">{l.time}</span>
              <span className="font-bold text-[#24232B] dark:text-white">{l.node}</span>
              <span className="text-[#757282] dark:text-[#B7B3C7] flex-1 truncate">{l.message}</span>
              <span className="font-mono text-[#92909D] tabular-nums">{l.durationMs}ms</span>
            </div>
          ))}
        </div>
        <div className="flex justify-end gap-2.5">
          <button type="button" onClick={resetAndClose} className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer">
            Close
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'retry-execution') {
    return (
      <ModalFrame title="Retry Execution" subtitle={`Re-run ${modal.execution.id} (${modal.execution.workflowName})?`} onClose={resetAndClose} maxWidth="max-w-sm">
        <div className="flex justify-end gap-2.5 mt-4">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              props.onRetryExecution(modal.execution.id);
              resetAndClose();
            }}
            className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Retry Run
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'cancel-execution') {
    return (
      <ModalFrame title="Cancel Running Execution?" subtitle={`Stop ${modal.execution.id} immediately?`} onClose={resetAndClose} maxWidth="max-w-sm">
        <div className="flex justify-end gap-2.5 mt-4">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Keep Running
          </button>
          <button
            type="button"
            onClick={() => {
              props.onCancelExecution(modal.execution.id);
              resetAndClose();
            }}
            className="clay-btn-danger px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Stop Run
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'download-logs') {
    return (
      <ModalFrame title="Download Execution Logs" subtitle={`Export logs for ${modal.executionId}`} onClose={resetAndClose} maxWidth="max-w-sm">
        <div className="flex flex-col gap-2.5">
          {['Plain Text (.log)', 'Structured JSON (.json)', 'Spreadsheet (.csv)'].map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => {
                onToast(`Downloaded ${modal.executionId} as ${fmt}`, 'success');
                resetAndClose();
              }}
              className="clay-btn-secondary w-full py-2.5 px-4 text-sm font-semibold flex items-center justify-between cursor-pointer"
            >
              <span>{fmt}</span>
              <Download size={15} className="text-[#8950F5]" />
            </button>
          ))}
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'template-preview') {
    const t = modal.template;
    return (
      <ModalFrame title={t.name} subtitle={t.description} onClose={resetAndClose} maxWidth="max-w-xl">
        <div className="clay-inset p-5 rounded-2xl flex items-center justify-center gap-3 flex-wrap mb-5">
          {t.steps.map((s, idx) => (
            <React.Fragment key={s.label}>
              <div className="clay-card-sm px-4 py-3 flex items-center gap-2.5">
                <div className="clay-icon-tile w-9 h-9 flex items-center justify-center" style={{ backgroundColor: s.bg }}>
                  <ServiceIcon iconKey={s.iconKey} size={18} />
                </div>
                <span className="text-xs font-bold text-[#24232B] dark:text-white">{s.label}</span>
              </div>
              {idx < t.steps.length - 1 ? <span className="text-[#8950F5] font-bold text-lg">→</span> : null}
            </React.Fragment>
          ))}
        </div>
        <div className="mb-6">
          <p className="text-xs font-bold text-[#24232B] dark:text-white mb-2">Features</p>
          <ul className="grid sm:grid-cols-2 gap-2">
            {t.features.map((f) => (
              <li key={f} className="flex items-center gap-2 text-xs text-[#757282] dark:text-[#B7B3C7]">
                <CheckCircle2 size={15} className="text-[#39B980]" />
                {f}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex justify-end gap-2.5">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Close
          </button>
          <button
            type="button"
            onClick={() => {
              props.onUseTemplate(t.name);
              resetAndClose();
            }}
            className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Use Template
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'save-template') {
    return (
      <ModalFrame title="Save as Template" subtitle="Share this workflow inside your template gallery" onClose={resetAndClose}>
        <div className="space-y-3.5">
          <input placeholder="Template name" className="clay-input w-full h-11 px-3.5 text-sm" />
          <textarea rows={3} placeholder="Short description for teammates" className="clay-input w-full p-3 text-sm resize-none" />
          <div className="flex justify-end gap-2.5">
            <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onToast('Template saved to My Templates', 'success');
                resetAndClose();
              }}
              className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer"
            >
              Save Template
            </button>
          </div>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'upgrade-plan' || modal.type === 'downgrade-plan') {
    const isUp = modal.type === 'upgrade-plan';
    return (
      <ModalFrame
        title={isUp ? `Upgrade to ${modal.targetPlan}` : `Switch to ${modal.targetPlan}`}
        subtitle="Preview plan change — no payment is processed in Demo Mode."
        onClose={resetAndClose}
        maxWidth="max-w-sm"
      >
        <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mb-5">
          {isUp
            ? 'Unlock higher execution limits, unlimited workflows, and priority AI agents.'
            : 'Your workspace limits will update at the end of the simulated billing period.'}
        </p>
        <div className="flex justify-end gap-2.5">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              props.onSelectPlan(modal.targetPlan);
              resetAndClose();
            }}
            className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer"
          >
            Confirm Preview
          </button>
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'shortcuts') {
    const rows = [
      ['Cmd / Ctrl + K', 'Open Quick Search'],
      ['Cmd / Ctrl + S', 'Save Workflow'],
      ['Space + Drag', 'Pan Workflow Canvas'],
      ['Shift + Click', 'Multi-select Nodes'],
      ['Cmd / Ctrl + Z', 'Undo last edit'],
    ];
    return (
      <ModalFrame title="Keyboard Shortcuts" onClose={resetAndClose}>
        <div className="space-y-2.5">
          {rows.map(([key, label]) => (
            <div key={key} className="flex items-center justify-between py-2 border-b border-[#ECEAF1] dark:border-[#2C283E] last:border-0">
              <span className="text-sm text-[#757282] dark:text-[#B7B3C7]">{label}</span>
              <kbd className="clay-inset px-2.5 py-1 text-[11px] font-mono font-semibold text-[#24232B] dark:text-white rounded-lg">{key}</kbd>
            </div>
          ))}
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'help' || modal.type === 'feedback') {
    const isHelp = modal.type === 'help';
    return (
      <ModalFrame
        title={isHelp ? 'Help Center' : 'Send Feedback'}
        subtitle={isHelp ? 'Quick links for exploring FlowPro' : 'Share ideas for our upcoming releases'}
        onClose={resetAndClose}
      >
        {isHelp ? (
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'Documentation', target: 'docs' as PageRoute },
              { label: 'UI States Gallery', target: 'states' as PageRoute },
              { label: 'About FlowPro', target: 'about' as PageRoute },
              { label: '404 Preview', target: 'not-found' as PageRoute },
            ].map((item) => (
              <button
                key={item.target}
                type="button"
                onClick={() => {
                  resetAndClose();
                  props.onNavigate(item.target);
                }}
                className="clay-btn-secondary p-4 text-xs font-bold text-left cursor-pointer"
              >
                {item.label} →
              </button>
            ))}
            <button
              type="button"
              onClick={() => props.onNavigate('maintenance')}
              className="clay-btn-secondary p-4 text-xs font-bold text-left cursor-pointer"
            >
              Maintenance View →
            </button>
            <button
              type="button"
              onClick={() => onClose()}
              className="clay-btn-secondary p-4 text-xs font-bold text-left cursor-pointer flex items-center gap-1.5"
            >
              <Keyboard size={14} className="text-[#8950F5]" /> Close Help
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <textarea rows={4} placeholder="Tell us what you love or what we should improve..." className="clay-input w-full p-3.5 text-sm resize-none" />
            <div className="flex justify-end gap-2.5">
              <button type="button" onClick={resetAndClose} className="clay-btn-secondary px-4 py-2.5 text-sm font-semibold cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onToast('Thanks for your feedback!', 'success');
                  resetAndClose();
                }}
                className="clay-btn-primary px-5 py-2.5 text-sm font-semibold cursor-pointer"
              >
                Submit Feedback
              </button>
            </div>
          </div>
        )}
      </ModalFrame>
    );
  }

  if (modal.type === 'quick-search') {
    const allLinks: { label: string; route: PageRoute }[] = [
      { label: 'Main Dashboard', route: 'home' },
      { label: 'Visual Workflow Builder', route: 'workflow-editor' },
      { label: 'AI Agent Builder', route: 'agents' },
      { label: 'Node Library', route: 'nodes' },
      { label: 'Integration Marketplace', route: 'integrations' },
      { label: 'Execution Engine', route: 'executions' },
      { label: 'Template Marketplace', route: 'templates' },
      { label: 'Security & Credentials', route: 'security' },
      { label: 'Subscription & Pricing', route: 'billing' },
      { label: 'Admin Panel', route: 'admin' },
      { label: 'Code Workspace', route: 'code' },
      { label: 'Drawing Workspace', route: 'drawing' },
    ];
    const links = allLinks.filter((l) => l.label.toLowerCase().includes(searchTerm.toLowerCase()));

    return (
      <ModalFrame title="Quick Jump" onClose={resetAndClose}>
        <div className="relative mb-3">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#92909D]" />
          <input
            autoFocus
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Jump to any page..."
            className="clay-input w-full h-11 pl-10 pr-4 text-sm"
          />
        </div>
        <div className="max-h-64 overflow-y-auto space-y-1">
          {links.map((l) => (
            <button
              key={l.route}
              type="button"
              onClick={() => {
                props.onNavigate(l.route);
                resetAndClose();
              }}
              className="w-full text-left px-3.5 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#F0E9FF] dark:hover:bg-[#2A2147] cursor-pointer"
            >
              {l.label}
            </button>
          ))}
        </div>
      </ModalFrame>
    );
  }

  if (modal.type === 'success' || modal.type === 'warning' || modal.type === 'error') {
    const icon =
      modal.type === 'success' ? (
        <div className="w-16 h-16 rounded-full bg-[#39B980] text-white flex items-center justify-center mx-auto mb-4 shadow-lg">
          <CheckCircle2 size={32} />
        </div>
      ) : modal.type === 'warning' ? (
        <div className="w-16 h-16 rounded-full bg-[#F2C94C] text-[#4E3A08] flex items-center justify-center mx-auto mb-4 shadow-lg">
          <AlertTriangle size={32} />
        </div>
      ) : (
        <div className="w-16 h-16 rounded-full bg-[#EC5A65] text-white flex items-center justify-center mx-auto mb-4 shadow-lg">
          <XCircle size={32} />
        </div>
      );
    return (
      <ModalFrame onClose={resetAndClose} maxWidth="max-w-sm">
        <div className="text-center py-2">
          {icon}
          <h2 className="text-xl font-extrabold text-[#24232B] dark:text-white">{modal.title}</h2>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1.5">{modal.message}</p>
          <button type="button" onClick={resetAndClose} className="clay-btn-primary px-8 py-2.5 text-sm font-bold mt-6 cursor-pointer">
            OK
          </button>
        </div>
      </ModalFrame>
    );
  }

  // confirm modal
  return (
    <ModalFrame onClose={resetAndClose} maxWidth="max-w-sm">
      <div className="text-center py-2">
        <div className="w-16 h-16 rounded-full bg-[#FEF4D9] dark:bg-[#3A3015] flex items-center justify-center mx-auto mb-4 text-[#F2A93B]">
          <AlertTriangle size={28} />
        </div>
        <h2 className="text-xl font-extrabold text-[#24232B] dark:text-white">{modal.title}</h2>
        <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1.5">{modal.message}</p>
        <div className="grid grid-cols-2 gap-3 mt-6">
          <button type="button" onClick={resetAndClose} className="clay-btn-secondary py-2.5 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              modal.onConfirm();
              resetAndClose();
            }}
            className="clay-btn-primary py-2.5 text-sm font-semibold cursor-pointer"
          >
            {modal.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}
