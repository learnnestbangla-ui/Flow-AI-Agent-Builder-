import React, { useState } from 'react';
import { AlertTriangle, Check, CreditCard, Crown, FileText } from 'lucide-react';
import type { ModalType } from '../types/flowpro';
import { calculatePlanPrice } from '../utils/flowHelpers';
import { ClaySegmented } from '../components/ui/ClayPrimitives';

interface BillingPageProps {
  currentPlan: string;
  onOpenModal: (m: ModalType) => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

const PLANS = [
  {
    name: 'Free',
    monthly: 0,
    audience: 'For personal experiments',
    features: ['3 Active Workflows', '1,000 Executions/mo', 'Basic Integrations', 'Community Templates'],
  },
  {
    name: 'Pro',
    monthly: 9.99,
    audience: 'For makers & small teams',
    popular: true,
    features: ['Unlimited Workflows', '100K Executions/mo', 'AI Agents & Memory', 'Premium Support'],
  },
  {
    name: 'Business',
    monthly: 29,
    audience: 'For scaling operations',
    features: ['500K Executions/mo', 'Multi-Agent Builder', 'Team Roles & Audit Logs', 'Priority Runners'],
  },
  {
    name: 'Enterprise',
    monthly: 99,
    audience: 'For large organizations',
    features: ['Unlimited Executions', 'Dedicated VPC Option', 'Custom SLA & SSO', 'Solutions Architect'],
  },
];

export function BillingPage({ currentPlan, onOpenModal, onToast }: BillingPageProps) {
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');

  return (
    <div className="space-y-6">
      {/* Banner matching reference #9 */}
      <section className="clay-banner p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="clay-icon-tile w-14 h-14 bg-white/90 dark:bg-[#2E2552] flex items-center justify-center shrink-0">
            <Crown size={28} className="text-[#F2B829] fill-[#F2C94C]" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
              Upgrade Your Plan
            </h1>
            <p className="text-sm text-[#5F5C6E] dark:text-[#CFC8EA] mt-0.5">
              Unlock more powerful features · All billing screens are Demo Mode placeholders
            </p>
          </div>
        </div>
        <ClaySegmented
          value={cycle}
          onChange={setCycle}
          options={[
            { value: 'monthly', label: 'Monthly' },
            { value: 'yearly', label: 'Yearly', badge: 'Save 20%' },
          ]}
        />
      </section>

      {/* Usage Limit Warning */}
      <div className="rounded-2xl bg-[#FEF6E2] dark:bg-[#3A3015] border border-[#F5DC93] dark:border-[#6A571E] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-sm font-semibold text-[#8A6108] dark:text-[#F6D46B]">
          <AlertTriangle size={18} className="shrink-0" />
          <span>Demo workspace usage preview: 8,500 of 10,000 monthly sample executions reached (85%).</span>
        </div>
        <button
          type="button"
          onClick={() => onOpenModal({ type: 'upgrade-plan', targetPlan: 'Pro' })}
          className="clay-btn-primary px-4 py-2 text-xs font-bold whitespace-nowrap cursor-pointer"
        >
          Increase Limit
        </button>
      </div>

      {/* Pricing Grid */}
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-5">
        {PLANS.map((plan) => {
          const price = calculatePlanPrice(plan.monthly, cycle);
          const isCurrent = currentPlan === plan.name;
          return (
            <div
              key={plan.name}
              className={`p-6 flex flex-col rounded-3xl ${
                plan.popular
                  ? 'clay-card ring-2 ring-[#8950F5] ring-offset-2 dark:ring-offset-[#111019]'
                  : 'clay-card-sm'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-xl font-extrabold text-[#24232B] dark:text-white">{plan.name}</h2>
                {plan.popular ? (
                  <span className="text-[11px] font-bold text-[#8950F5]">Popular</span>
                ) : null}
              </div>
              <p className="text-xs text-[#92909D] mb-4">{plan.audience}</p>
              <div className="flex items-baseline gap-1 mb-5">
                <span className="text-3xl font-extrabold text-[#24232B] dark:text-white tabular-nums">
                  ${price}
                </span>
                <span className="text-xs text-[#92909D]">/ month</span>
              </div>
              <ul className="space-y-2.5 flex-1 mb-6">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-center gap-2 text-xs sm:text-sm text-[#5F5C6E] dark:text-[#C5C0D8]">
                    <Check size={15} className="text-[#39B980] shrink-0" />
                    {f}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={isCurrent}
                onClick={() =>
                  plan.monthly < (PLANS.find((p) => p.name === currentPlan)?.monthly ?? 0)
                    ? onOpenModal({ type: 'downgrade-plan', targetPlan: plan.name })
                    : onOpenModal({ type: 'upgrade-plan', targetPlan: plan.name })
                }
                className={`w-full py-2.5 text-sm font-bold cursor-pointer ${
                  isCurrent
                    ? 'clay-btn-secondary opacity-70 cursor-default'
                    : plan.popular
                    ? 'clay-btn-primary'
                    : 'clay-btn-secondary'
                }`}
              >
                {isCurrent ? 'Current Plan' : plan.name === 'Free' ? 'Downgrade' : 'Upgrade'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Usage & Billing Overview */}
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="clay-card p-6 space-y-4">
          <h2 className="text-lg font-extrabold">Usage Statistics</h2>
          {[
            { label: 'Executions', value: '8,500 / 10,000', pct: 85, color: '#8950F5' },
            { label: 'Active Workflows', value: '4 / 12', pct: 34, color: '#39B980' },
            { label: 'AI Agent Tokens', value: '420K / 1M', pct: 42, color: '#438CEB' },
          ].map((u) => (
            <div key={u.label} className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold">
                <span>{u.label}</span>
                <span className="font-mono tabular-nums text-[#757282] dark:text-[#B7B3C7]">{u.value}</span>
              </div>
              <div className="h-3 rounded-full clay-inset overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${u.pct}%`, backgroundColor: u.color }} />
              </div>
            </div>
          ))}
        </section>

        <section className="clay-card p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">Invoice History</h2>
            <div className="flex items-center gap-2 text-xs text-[#757282]">
              <CreditCard size={15} className="text-[#8950F5]" /> Visa •••• 4242 (Demo)
            </div>
          </div>
          {[
            { id: 'INV-2026-12', date: 'Dec 01, 2026', amount: '$9.99', status: 'Paid' },
            { id: 'INV-2026-11', date: 'Nov 01, 2026', amount: '$9.99', status: 'Paid' },
            { id: 'INV-2026-10', date: 'Oct 01, 2026', amount: '$0.00', status: 'Free' },
          ].map((inv) => (
            <div key={inv.id} className="clay-inset p-3.5 rounded-2xl flex items-center justify-between text-xs sm:text-sm">
              <div className="flex items-center gap-2.5">
                <FileText size={16} className="text-[#8950F5]" />
                <span className="font-mono font-bold">{inv.id}</span>
                <span className="text-[#92909D]">{inv.date}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono font-bold tabular-nums">{inv.amount}</span>
                <button
                  type="button"
                  onClick={() => onToast('Invoices are unavailable because payment processing is disabled.', 'info')}
                  className="text-xs font-bold text-[#8950F5] hover:underline cursor-pointer"
                >
                  PDF
                </button>
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
