import React, { useState } from 'react';
import { CheckCircle2, Plug2, Plus, Search } from 'lucide-react';
import type { IntegrationCategory, IntegrationItem, ModalType } from '../types/flowpro';
import { ClaySegmented } from '../components/ui/ClayPrimitives';
import { ServiceIcon } from '../components/ui/ServiceIcon';
import { IntegrationToolsPanel, type IntegrationToolTab } from '../components/IntegrationToolsPanel';

interface IntegrationsPageProps {
  integrations: IntegrationItem[];
  onOpenModal: (m: ModalType) => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

type FilterTab = 'all' | 'connected' | 'disconnected' | IntegrationCategory;

export function IntegrationsPage({ integrations, onOpenModal, onToast }: IntegrationsPageProps) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<FilterTab>('all');
  const [showTools, setShowTools] = useState(false);
  const [toolTab, setToolTab] = useState<IntegrationToolTab>('mcp');

  const filtered = integrations.filter((app) => {
    if (tab === 'connected' && !app.connected) return false;
    if (tab === 'disconnected' && app.connected) return false;
    if (
      tab !== 'all' &&
      tab !== 'connected' &&
      tab !== 'disconnected' &&
      !app.categories.includes(tab)
    ) {
      return false;
    }
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return app.name.toLowerCase().includes(q) || app.description.toLowerCase().includes(q);
  });

  const connectedCount = integrations.filter((i) => i.connected).length;

  if (showTools) {
    return <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => setShowTools(false)} className="clay-btn-secondary px-4 py-2 text-xs font-bold cursor-pointer">← Services</button>
        <div className="overflow-x-auto pb-1"><ClaySegmented<IntegrationToolTab> value={toolTab} onChange={setToolTab} options={[
          { value: 'mcp', label: 'MCP' }, { value: 'oauth', label: 'OAuth' }, { value: 'apis', label: 'Custom APIs' },
          { value: 'webhooks', label: 'Webhooks' }, { value: 'knowledge', label: 'Knowledge' },
        ]} /></div>
      </div>
      <IntegrationToolsPanel tab={toolTab} onToast={onToast} />
    </div>;
  }

  return (
    <div className="space-y-6">
      {/* Clay Banner matching reference #5 */}
      <section className="clay-banner p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="clay-icon-tile w-12 h-12 sm:w-14 sm:h-14 bg-white/85 dark:bg-[#2E2552] text-[#8950F5] flex items-center justify-center shrink-0">
            <Plug2 size={26} />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl lg:text-[26px] font-extrabold text-[#24232B] dark:text-white tracking-tight">
              Connect Your Favorite Apps
            </h1>
            <p className="text-xs sm:text-sm text-[#5F5C6E] dark:text-[#CFC8EA] mt-0.5">
              {integrations.length} catalog services · {connectedCount} verified connections in Demo Workspace
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 self-start sm:self-center">
          <button type="button" onClick={() => { setToolTab('mcp'); setShowTools(true); }} className="clay-btn-secondary px-4 py-2.5 text-sm font-bold cursor-pointer">Integration tools</button>
          <button type="button" onClick={() => { setToolTab('apis'); setShowTools(true); }} className="clay-btn-primary px-5 py-2.5 text-sm font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap"><Plus size={17} /> Add Custom API</button>
        </div>
      </section>

      {/* Search & Categories */}
      <div className="clay-card-sm p-3.5 space-y-3">
        <div className="relative">
          <Search size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#92909D]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search integrations..."
            aria-label="Search integrations"
            className="clay-input w-full h-10 pl-11 pr-4 text-sm"
          />
        </div>
        <div className="overflow-x-auto pb-1">
          <ClaySegmented<FilterTab>
            value={tab}
            onChange={setTab}
            options={[
              { value: 'all', label: 'All' },
              { value: 'popular', label: 'Popular' },
              { value: 'ai', label: 'AI' },
              { value: 'communication', label: 'Communication' },
              { value: 'productivity', label: 'Productivity' },
              { value: 'database', label: 'Database' },
              { value: 'developer', label: 'Developer' },
              { value: 'connected', label: 'Connected' },
              { value: 'disconnected', label: 'Disconnected' },
            ]}
          />
        </div>
      </div>

      {/* Grid matching reference #5 */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {filtered.map((app) => (
          <div
            key={app.id}
            className="clay-card-sm p-4 sm:p-5 flex flex-col items-center text-center"
          >
            <div
              className="clay-icon-tile w-14 h-14 flex items-center justify-center mb-3.5"
              style={{ backgroundColor: app.bg }}
            >
              <ServiceIcon iconKey={app.iconKey} size={30} />
            </div>
            <h3 className="text-sm sm:text-base font-extrabold text-[#24232B] dark:text-white">{app.name}</h3>
            <p className="text-xs text-[#757282] dark:text-[#B7B3C7] mt-1 line-clamp-2 flex-1">
              {app.description}
            </p>
            <div className="mt-3 text-[11px] font-semibold flex items-center gap-1">
              {app.connected ? (
                <span className="text-[#269E6B] flex items-center gap-1">
                  <CheckCircle2 size={13} /> Connected
                </span>
              ) : (
                <span className="text-[#92909D]">Not connected</span>
              )}
            </div>
            <button
              type="button"
              onClick={() =>
                app.connected
                  ? onOpenModal({ type: 'disconnect-integration', integration: app })
                  : onOpenModal({ type: 'connect-integration', integration: app })
              }
              className={`w-full mt-3.5 py-2 text-xs font-bold cursor-pointer ${
                app.connected ? 'clay-btn-secondary' : 'clay-btn-primary'
              }`}
            >
              {app.connected ? 'Manage' : 'Connect'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
