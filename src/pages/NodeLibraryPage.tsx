import React, { useState } from 'react';
import { BookOpen, Plus, Search, Star, X } from 'lucide-react';
import * as api from '../services/api';
import type { NodeCategory, NodeLibraryItem, PageRoute } from '../types/flowpro';
import { ClaySegmented } from '../components/ui/ClayPrimitives';
import { ServiceIcon } from '../components/ui/ServiceIcon';

interface NodeLibraryPageProps {
  onNavigate: (route: PageRoute) => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

type LibraryFilter = 'all' | NodeCategory | 'favorites' | 'recent';

export function NodeLibraryPage({ onNavigate }: NodeLibraryPageProps) {
  const [library, setLibrary] = useState<NodeLibraryItem[]>([]);
  const [libraryError, setLibraryError] = useState('');
  React.useEffect(() => { api.listNodes().then((n) => { setLibrary(n); }).catch((error: Error) => setLibraryError(error.message)); }, []);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<LibraryFilter>('all');
  const [favorites, setFavorites] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(library.filter((n) => n.favorite).map((n) => [n.id, true]))
  );
  const [selected, setSelected] = useState<NodeLibraryItem | null>(null);
  React.useEffect(() => { setSelected((current) => current ?? library[0] ?? null); }, [library]);

  const toggleFav = (id: string) => {
    setFavorites((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const filtered = library.filter((n) => {
    if (category === 'favorites' && !favorites[n.id]) return false;
    if (category === 'recent' && !n.recent) return false;
    if (
      category !== 'all' &&
      category !== 'favorites' &&
      category !== 'recent' &&
      n.category !== category
    ) {
      return false;
    }
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return n.name.toLowerCase().includes(q) || n.description.toLowerCase().includes(q);
  });

  const sections: { key: NodeCategory; title: string }[] = [
    { key: 'triggers', title: 'Triggers' },
    { key: 'actions', title: 'Actions' },
    { key: 'ai', title: 'AI & Tools' },
    { key: 'logic', title: 'Logic' },
    { key: 'transform', title: 'Data Transformation' },
    { key: 'utility', title: 'Utility & Custom' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
            Node Library
          </h1>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">
            Browse triggers, actions, logic routers, AI models, and custom nodes.
          </p>
        </div>
        <button
          type="button"
          disabled
          title="Custom node creation is not configured"
          className="clay-btn-primary px-5 py-2.5 text-sm font-bold flex items-center gap-2 cursor-not-allowed opacity-60"
        >
          <Plus size={16} /> Custom Node Builder unavailable
        </button>
      </div>

      {/* Search & Category Tabs (matching reference #3 and #6) */}
      <div className="clay-card-sm p-4 space-y-3.5">
        <div className="relative">
          <Search size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#92909D]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search nodes..."
            aria-label="Search nodes"
            className="clay-input w-full h-11 pl-11 pr-4 text-sm"
          />
        </div>
        <div className="overflow-x-auto pb-1">
          <ClaySegmented<LibraryFilter>
            value={category}
            onChange={setCategory}
            options={[
              { value: 'all', label: 'All' },
              { value: 'triggers', label: 'Triggers' },
              { value: 'actions', label: 'Actions' },
              { value: 'ai', label: 'AI' },
              { value: 'logic', label: 'Logic' },
              { value: 'transform', label: 'Transform' },
              { value: 'utility', label: 'Utility' },
              { value: 'favorites', label: 'Favorites' },
              { value: 'recent', label: 'Recent' },
            ]}
          />
        </div>
      </div>

      {libraryError ? <div className="clay-card-sm p-4 text-sm text-[#C93B47]">Node registry unavailable: {libraryError}</div> : null}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          {sections
            .filter((sec) => filtered.some((n) => n.category === sec.key))
            .map((sec) => {
              const items = filtered.filter((n) => n.category === sec.key);
              return (
                <section key={sec.key} className="clay-card-sm p-5">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-base font-extrabold text-[#24232B] dark:text-white">{sec.title}</h2>
                    <button
                      type="button"
                      onClick={() => setCategory(sec.key)}
                      className="text-xs font-bold text-[#8950F5] hover:underline cursor-pointer"
                    >
                      See all →
                    </button>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {items.map((node) => {
                      const active = selected?.id === node.id;
                      return (
                        <div
                          key={node.id}
                          className={`p-3 rounded-2xl border flex items-center gap-3 transition-all ${
                            active
                              ? 'bg-[#F5F0FF] dark:bg-[#271F43] border-[#C9B3FC] dark:border-[#5C44A3]'
                              : 'clay-inset border-transparent hover:border-[#E2D8FD]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelected(node)}
                            className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div
                              className="clay-icon-tile w-11 h-11 flex items-center justify-center shrink-0"
                              style={{ backgroundColor: node.bg }}
                            >
                              <ServiceIcon iconKey={node.iconKey} size={22} />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-[#24232B] dark:text-white truncate">{node.name}</p>
                              <p className="text-[11.5px] text-[#757282] dark:text-[#B7B3C7] truncate">{node.subtitle}</p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleFav(node.id)}
                            aria-label={`Favorite ${node.name}`}
                            className="p-1.5 rounded-lg hover:bg-white/60 cursor-pointer shrink-0"
                          >
                            <Star
                              size={15}
                              className={favorites[node.id] ? 'text-[#F2C94C] fill-[#F2C94C]' : 'text-[#B5B2C2]'}
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
        </div>

        {/* Node Details & Docs Panel */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24">
          {selected ? (
            <div className="clay-card p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div
                    className="clay-icon-tile w-14 h-14 flex items-center justify-center shrink-0"
                    style={{ backgroundColor: selected.bg }}
                  >
                    <ServiceIcon iconKey={selected.iconKey} size={28} />
                  </div>
                  <div>
                    <h3 className="text-lg font-extrabold text-[#24232B] dark:text-white">{selected.name}</h3>
                    <p className="text-xs text-[#8950F5] font-semibold capitalize">{selected.category} node</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Close details"
                  className="text-[#92909D] hover:text-[#24232B] cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <p className="text-sm text-[#757282] dark:text-[#B7B3C7] leading-relaxed">{selected.description}</p>
              {selected.capabilityLabel ? <p className={`text-xs font-bold rounded-xl px-3 py-2 ${selected.executionCapability === 'executable' ? 'bg-[#E8F8F0] text-[#1E8E5E]' : 'bg-[#FEF6E2] text-[#9A6A14]'}`}>{selected.capabilityLabel}</p> : null}

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="clay-inset p-3 rounded-xl">
                  <p className="font-bold text-[#24232B] dark:text-white mb-1">Inputs</p>
                  <p className="text-[#757282] dark:text-[#B7B3C7]">
                    {selected.inputs.length > 0 ? selected.inputs.join(', ') : 'Event start'}
                  </p>
                </div>
                <div className="clay-inset p-3 rounded-xl">
                  <p className="font-bold text-[#24232B] dark:text-white mb-1">Outputs</p>
                  <p className="text-[#757282] dark:text-[#B7B3C7]">{selected.outputs.join(', ')}</p>
                </div>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-extrabold text-[#24232B] dark:text-white">Configuration Preview</p>
                {selected.configFields.map((f) => (
                  <div key={f.key}>
                    <label className="block text-[11.5px] font-semibold text-[#757282] mb-1">{f.label}</label>
                    {f.type === 'select' ? (
                      <select defaultValue={f.defaultValue} className="clay-input w-full h-10 px-3 text-xs">
                        {(f.options ?? []).map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    ) : f.type === 'textarea' ? (
                      <textarea rows={2} defaultValue={f.defaultValue} className="clay-input w-full p-2.5 text-xs font-mono resize-none" />
                    ) : (
                      <input defaultValue={f.defaultValue} className="clay-input w-full h-10 px-3 text-xs" />
                    )}
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => onNavigate('workflow-editor')}
                  className="clay-btn-primary w-full py-2.5 text-sm font-bold cursor-pointer"
                >
                  Open Workflow Builder
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('docs')}
                  className="clay-btn-secondary w-full py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BookOpen size={14} /> View Documentation
                </button>
              </div>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
