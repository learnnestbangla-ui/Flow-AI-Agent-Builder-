import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  Search,
  Star,
  Upload,
} from 'lucide-react';
import type { ModalType, TemplateCategory, TemplateItem } from '../types/flowpro';
import { filterTemplates, formatCompactCount } from '../utils/flowHelpers';
import { ClaySegmented } from '../components/ui/ClayPrimitives';
import { ServiceIcon } from '../components/ui/ServiceIcon';

interface TemplatesPageProps {
  templates: TemplateItem[];
  onToggleFavorite: (id: string) => void;
  onUseTemplate: (name: string) => void;
  onOpenModal: (m: ModalType) => void;
}

type TplFilter = 'all' | 'favorites' | 'mine' | 'recent' | TemplateCategory;

export function TemplatesPage({
  templates,
  onToggleFavorite,
  onUseTemplate,
  onOpenModal,
}: TemplatesPageProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<TplFilter>('all');
  const [detailTemplate, setDetailTemplate] = useState<TemplateItem | null>(null);

  const filtered = filterTemplates(templates, query, category);

  if (detailTemplate) {
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setDetailTemplate(null)}
          className="clay-btn-secondary px-4 py-2 text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft size={14} /> Back to Marketplace
        </button>

        {/* Matches Reference 2 #11 Workflow Templates Detail */}
        <div className="clay-card p-6 sm:p-8 grid lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-6 space-y-4">
            <div className="flex items-center gap-4">
              <div
                className="clay-icon-tile w-16 h-16 flex items-center justify-center shrink-0"
                style={{ backgroundColor: detailTemplate.bg }}
              >
                <ServiceIcon iconKey={detailTemplate.iconKey} size={32} />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold text-[#24232B] dark:text-white">
                  {detailTemplate.name}
                </h1>
                <p className="text-xs font-semibold text-[#8950F5] capitalize mt-0.5">
                  {detailTemplate.category} · {detailTemplate.rating} rating · {formatCompactCount(detailTemplate.uses)} uses
                </p>
              </div>
            </div>
            <p className="text-sm text-[#757282] dark:text-[#B7B3C7] leading-relaxed">
              {detailTemplate.description}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                onClick={() => onUseTemplate(detailTemplate.name)}
                className="clay-btn-primary px-6 py-3 text-sm font-bold cursor-pointer"
              >
                Use Template
              </button>
              <button
                type="button"
                onClick={() => onOpenModal({ type: 'template-preview', template: detailTemplate })}
                className="clay-btn-secondary px-5 py-3 text-sm font-semibold cursor-pointer"
              >
                Quick Modal Preview
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-5">
            <div className="clay-inset p-6 rounded-3xl flex items-center justify-center gap-3 flex-wrap">
              {detailTemplate.steps.map((s, idx) => (
                <React.Fragment key={s.label}>
                  <div className="clay-card-sm p-3.5 flex flex-col items-center gap-2 min-w-[88px]">
                    <div
                      className="clay-icon-tile w-11 h-11 flex items-center justify-center"
                      style={{ backgroundColor: s.bg }}
                    >
                      <ServiceIcon iconKey={s.iconKey} size={22} />
                    </div>
                    <span className="text-[11px] font-bold text-[#24232B] dark:text-white">{s.label}</span>
                  </div>
                  {idx < detailTemplate.steps.length - 1 ? (
                    <span className="text-[#8950F5] font-extrabold text-xl">→</span>
                  ) : null}
                </React.Fragment>
              ))}
            </div>
            <div className="clay-card-sm p-5">
              <h2 className="text-sm font-extrabold text-[#24232B] dark:text-white mb-3">Included Features</h2>
              <ul className="space-y-2">
                {detailTemplate.features.map((f) => (
                  <li key={f} className="flex items-center gap-2.5 text-sm text-[#5F5C6E] dark:text-[#C5C0D8]">
                    <CheckCircle2 size={17} className="text-[#39B980] shrink-0" />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Clay Purple Banner matching reference #7 & #10 */}
      <section className="clay-banner p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="clay-icon-tile w-14 h-14 bg-white/85 dark:bg-[#2E2552] flex items-center justify-center shrink-0">
            <Star size={28} className="text-[#8950F5] fill-[#8950F5]" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
              Ready-to-use Templates
            </h1>
            <p className="text-sm text-[#5F5C6E] dark:text-[#CFC8EA] mt-0.5">
              Start instantly with pre-built visual automations and AI workflows
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onOpenModal({ type: 'save-template' })}
          className="clay-btn-primary px-5 py-2.5 text-sm font-bold flex items-center gap-2 self-start sm:self-center cursor-pointer"
        >
          <Upload size={16} /> Save Workflow as Template
        </button>
      </section>

      <div className="clay-card-sm p-4 space-y-3.5">
        <div className="relative">
          <Search size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#92909D]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search templates..."
            aria-label="Search templates"
            className="clay-input w-full h-11 pl-11 pr-4 text-sm"
          />
        </div>
        <div className="overflow-x-auto pb-1">
          <ClaySegmented<TplFilter>
            value={category}
            onChange={setCategory}
            options={[
              { value: 'all', label: 'All' },
              { value: 'ai', label: 'AI' },
              { value: 'business', label: 'Business' },
              { value: 'productivity', label: 'Productivity' },
              { value: 'marketing', label: 'Marketing' },
              { value: 'sales', label: 'Sales' },
              { value: 'ecommerce', label: 'E-commerce' },
              { value: 'support', label: 'Support' },
              { value: 'developer', label: 'Developer' },
              { value: 'favorites', label: 'Favorites' },
              { value: 'mine', label: 'My Templates' },
              { value: 'recent', label: 'Recent' },
            ]}
          />
        </div>
      </div>

      {/* Template Grid matching reference #7 */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
        {filtered.map((tpl) => (
          <div key={tpl.id} className="clay-card-sm p-5 flex flex-col hover:-translate-y-1 transition-transform">
            <div className="flex items-start justify-between gap-2 mb-3.5">
              <div
                className="clay-icon-tile w-12 h-12 flex items-center justify-center shrink-0"
                style={{ backgroundColor: tpl.bg }}
              >
                <ServiceIcon iconKey={tpl.iconKey} size={24} />
              </div>
              <button
                type="button"
                onClick={() => onToggleFavorite(tpl.id)}
                aria-label={`Favorite ${tpl.name}`}
                className="p-1.5 rounded-xl hover:bg-[#F5F2FD] dark:hover:bg-[#231F36] cursor-pointer"
              >
                <Star
                  size={16}
                  className={tpl.favorite ? 'text-[#F2C94C] fill-[#F2C94C]' : 'text-[#B8B4C4]'}
                />
              </button>
            </div>
            <h3 className="text-base font-extrabold text-[#24232B] dark:text-white leading-snug">{tpl.name}</h3>
            <p className="text-xs text-[#757282] dark:text-[#B7B3C7] mt-1.5 line-clamp-2 flex-1">
              {tpl.description}
            </p>
            <div className="flex items-center justify-between text-[11.5px] text-[#92909D] mt-3 tabular-nums">
              <span className="capitalize">{tpl.category}</span>
              <span>{formatCompactCount(tpl.uses)} uses</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 mt-4">
              <button
                type="button"
                onClick={() => setDetailTemplate(tpl)}
                className="clay-btn-secondary py-2 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
              >
                <Eye size={13} /> Preview
              </button>
              <button
                type="button"
                onClick={() => onUseTemplate(tpl.name)}
                className="clay-btn-primary py-2 text-xs font-bold cursor-pointer"
              >
                Use
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
