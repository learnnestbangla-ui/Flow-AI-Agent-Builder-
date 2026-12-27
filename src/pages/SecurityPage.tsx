import React, { useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { ApiKeyItem, IntegrationItem, ModalType } from '../types/flowpro';
import { ClaySegmented, ClayToggle } from '../components/ui/ClayPrimitives';
import { ServiceIcon } from '../components/ui/ServiceIcon';

interface SecurityPageProps {
  apiKeys: ApiKeyItem[];
  integrations: IntegrationItem[];
  onOpenModal: (m: ModalType) => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

type SecTab = 'apikeys' | 'oauth' | 'permissions' | 'access' | 'audit' | 'privacy';

export function SecurityPage({
  apiKeys,
  integrations,
  onOpenModal,
  onToast,
}: SecurityPageProps) {
  const [tab, setTab] = useState<SecTab>('apikeys');
  const [privacyToggles, setPrivacyToggles] = useState({
    encryptLogs: true,
    maskSecrets: true,
    auditRetention: true,
    shareTelemetry: false,
  });

  const connectedApps = integrations.filter((i) => i.connected);

  return (
    <div className="space-y-6">
      {/* Shield Hero matching reference #8 */}
      <section className="clay-card p-6 sm:p-8 flex flex-col sm:flex-row items-center gap-6">
        <div
          className="w-20 h-20 sm:w-24 sm:h-24 rounded-[28px] flex items-center justify-center shrink-0"
          style={{
            background: 'linear-gradient(145deg, #B592FF 0%, #8950F5 55%, #6A38DF 100%)',
            boxShadow:
              '0 18px 34px -10px rgba(137,80,245,0.48), inset 0 3px 5px rgba(255,255,255,0.5), inset 0 -5px 10px rgba(74,31,180,0.32)',
          }}
        >
          <Lock size={40} className="text-white" />
        </div>
        <div className="text-center sm:text-left flex-1">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
            Security First
          </h1>
          <p className="text-sm sm:text-base text-[#757282] dark:text-[#B7B3C7] mt-1">
            Your data is always protected · Demo UI mockup (no real credentials stored)
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpenModal({ type: 'create-apikey' })}
          className="clay-btn-primary px-5 py-2.5 text-sm font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap"
        >
          <Plus size={16} /> New API Key
        </button>
      </section>

      <div className="overflow-x-auto pb-1">
        <ClaySegmented<SecTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'apikeys', label: 'API Keys' },
            { value: 'oauth', label: 'OAuth Connections' },
            { value: 'permissions', label: 'Permissions' },
            { value: 'access', label: 'Access Control' },
            { value: 'audit', label: 'Audit Log' },
            { value: 'privacy', label: 'Privacy' },
          ]}
        />
      </div>

      {tab === 'apikeys' ? (
        <section className="clay-card p-5 sm:p-6 space-y-3">
          {apiKeys.map((k) => (
            <div
              key={k.id}
              className="clay-inset p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="clay-icon-tile w-11 h-11 bg-white dark:bg-[#1C1A29] text-[#8950F5] flex items-center justify-center shrink-0">
                  <KeyRound size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-[#24232B] dark:text-white truncate">{k.name}</p>
                  <p className="text-xs font-mono text-[#757282] dark:text-[#B7B3C7]">{k.prefix} · {k.scope}</p>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-bold text-[#269E6B] flex items-center gap-1">
                  <CheckCircle2 size={14} /> Connected
                </span>
                <span className="text-[11px] text-[#92909D] hidden sm:inline">Used {k.lastUsed}</span>
                <button
                  type="button"
                  onClick={() => onOpenModal({ type: 'delete-apikey', apiKey: k })}
                  aria-label={`Revoke ${k.name}`}
                  className="clay-btn-secondary w-9 h-9 flex items-center justify-center text-[#C93B47] cursor-pointer"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={() => onToast('Credential vault synced (demo)', 'success')}
            className="clay-btn-primary w-full py-3 text-sm font-bold flex items-center justify-center gap-2 mt-4 cursor-pointer"
          >
            <ShieldCheck size={17} /> Manage Credentials
          </button>
        </section>
      ) : null}

      {tab === 'oauth' ? (
        <section className="clay-card p-5 sm:p-6 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {connectedApps.map((app) => (
            <div key={app.id} className="clay-inset p-4 rounded-2xl flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="clay-icon-tile w-10 h-10 flex items-center justify-center shrink-0" style={{ backgroundColor: app.bg }}>
                  <ServiceIcon iconKey={app.iconKey} size={20} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{app.name}</p>
                  <p className="text-[11px] text-[#92909D] truncate">{app.accountLabel ?? 'Connected'}</p>
                </div>
              </div>
              <span className="text-[11px] font-bold text-[#269E6B] shrink-0">Active</span>
            </div>
          ))}
        </section>
      ) : null}

      {tab === 'permissions' || tab === 'access' ? (
        <section className="clay-card p-6 space-y-4">
          <h2 className="text-lg font-extrabold">Workspace Roles & Access Control</h2>
          {[
            { role: 'Owner', members: 1, desc: 'Full workspace, billing, security, and workflow permissions.' },
            { role: 'Admin', members: 2, desc: 'Manage workflows, integrations, and team credentials.' },
            { role: 'Builder', members: 5, desc: 'Create and test workflows and AI agents.' },
            { role: 'Viewer', members: 4, desc: 'Read-only access to dashboards, analytics, and execution logs.' },
          ].map((r) => (
            <div key={r.role} className="clay-inset p-4 rounded-2xl flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-extrabold">{r.role}</p>
                <p className="text-xs text-[#757282] dark:text-[#B7B3C7]">{r.desc}</p>
              </div>
              <span className="text-xs font-bold text-[#8950F5] whitespace-nowrap">{r.members} member{r.members > 1 ? 's' : ''}</span>
            </div>
          ))}
        </section>
      ) : null}

      {tab === 'audit' ? (
        <section className="clay-card p-6 space-y-3">
          <h2 className="text-lg font-extrabold mb-2">Security Activity & Audit Log</h2>
          {[
            { actor: 'Islam', action: 'Updated Gmail OAuth preview scopes', time: '12m ago' },
            { actor: 'Islam', action: 'Generated demo API key (OpenAI Production)', time: '2h ago' },
            { actor: 'System', action: 'Completed automated workspace schema validation', time: 'Yesterday' },
            { actor: 'Maya Patel', action: 'Exported AI Email Assistant workflow JSON', time: '2 days ago' },
          ].map((entry, idx) => (
            <div key={idx} className="clay-inset p-3.5 rounded-2xl flex items-center justify-between gap-3 text-xs sm:text-sm">
              <div>
                <span className="font-bold text-[#7040E8] mr-1.5">{entry.actor}</span>
                <span className="text-[#24232B] dark:text-white">{entry.action}</span>
              </div>
              <span className="text-[11px] text-[#92909D] whitespace-nowrap">{entry.time}</span>
            </div>
          ))}
        </section>
      ) : null}

      {tab === 'privacy' ? (
        <section className="clay-card p-6 space-y-3.5">
          <h2 className="text-lg font-extrabold">Data Privacy Settings</h2>
          {[
            { key: 'encryptLogs' as const, label: 'Mask sensitive payload fields in logs', desc: 'Automatically redact tokens and passwords.' },
            { key: 'maskSecrets' as const, label: 'Hide API key previews by default', desc: 'Display only the final 4 characters.' },
            { key: 'auditRetention' as const, label: 'Keep 90-day security audit trail', desc: 'Retain change logs across demo sessions.' },
            { key: 'shareTelemetry' as const, label: 'Share anonymous UX diagnostics', desc: 'Optional product improvement signal.' },
          ].map((item) => (
            <div key={item.key} className="clay-inset p-4 rounded-2xl flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-bold">{item.label}</p>
                <p className="text-xs text-[#757282] dark:text-[#B7B3C7]">{item.desc}</p>
              </div>
              <ClayToggle
                checked={privacyToggles[item.key]}
                color="purple"
                label={item.label}
                onChange={(next) => setPrivacyToggles((p) => ({ ...p, [item.key]: next }))}
              />
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
