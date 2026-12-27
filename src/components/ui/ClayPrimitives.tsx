import React from 'react';
import { AlertCircle, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import type { ExecutionStatus } from '../../types/flowpro';

interface ClayToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  color?: 'green' | 'purple';
  label: string;
  disabled?: boolean;
}

export function ClayToggle({
  checked,
  onChange,
  color = 'green',
  label,
  disabled = false,
}: ClayToggleProps) {
  const activeBg = color === 'green' ? 'bg-[#39B980]' : 'bg-[#8950F5]';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={`clay-toggle-track relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8950F5]/50 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? activeBg : 'bg-[#DFDDE6] dark:bg-[#36324A]'
      }`}
    >
      <span
        className={`clay-toggle-thumb inline-block h-6 w-6 transform rounded-full transition-transform duration-200 ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export function ClaySegmented<T extends string>({
  options,
  value,
  onChange,
  className = '',
}: {
  options: { value: T; label: string; badge?: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      className={`clay-inset inline-flex flex-wrap items-center gap-1 p-1.5 rounded-2xl ${className}`}
      role="tablist"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-xl whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer ${
              active
                ? 'clay-nav-active text-white'
                : 'text-[#6A6778] dark:text-[#B7B3C7] hover:text-[#24232B] dark:hover:text-white'
            }`}
          >
            {opt.label}
            {opt.badge ? (
              <span
                className={`ml-1.5 text-[11px] font-medium ${
                  active ? 'text-white/90' : 'text-[#39B980]'
                }`}
              >
                {opt.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function ClayProgressRing({
  percent,
  size = 132,
  stroke = 11,
  color = '#39B980',
  label,
}: {
  percent: number;
  size?: number;
  stroke?: number;
  color?: string;
  label?: string;
}) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (Math.max(0, Math.min(100, percent)) / 100) * circ;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          className="text-[#ECEAF1] dark:text-[#2C283E]"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          className="transition-all duration-500 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-extrabold text-[#24232B] dark:text-white tabular-nums">
          {percent}%
        </span>
        {label ? (
          <span className="text-[11px] font-medium text-[#757282] dark:text-[#B7B3C7] mt-0.5">
            {label}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function ExecutionStatusBadge({ status }: { status: ExecutionStatus }) {
  const cfg: Record<ExecutionStatus, { label: string; cls: string; icon: React.ReactNode }> = {
    success: {
      label: 'Success',
      cls: 'text-[#1E8E5E] dark:text-[#63E6AB] bg-[#E8F8F0] dark:bg-[#193A2C]',
      icon: <CheckCircle2 size={13} />,
    },
    running: {
      label: 'Running',
      cls: 'text-[#2B6EC8] dark:text-[#7BB4FF] bg-[#EBF3FE] dark:bg-[#1B2D48]',
      icon: <Loader2 size={13} className="animate-spin" />,
    },
    waiting: {
      label: 'Waiting',
      cls: 'text-[#B28312] dark:text-[#F6D46B] bg-[#FEF6E2] dark:bg-[#3A3015]',
      icon: <Clock size={13} />,
    },
    failed: {
      label: 'Failed',
      cls: 'text-[#C93B47] dark:text-[#FF8C96] bg-[#FDECEC] dark:bg-[#3E1F25]',
      icon: <AlertCircle size={13} />,
    },
  };
  const item = cfg[status];
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold whitespace-nowrap ${item.cls}`}>
      {item.icon}
      {item.label}
    </span>
  );
}

export function ClayAvatar({ name = 'Islam', size = 38 }: { name?: string; size?: number }) {
  return (
    <div
      className="rounded-full overflow-hidden shrink-0 border-2 border-white dark:border-[#2C283E]"
      style={{
        width: size,
        height: size,
        boxShadow: '0 6px 14px -4px rgba(112,64,232,0.28)',
        background: 'linear-gradient(145deg, #F0E9FF 0%, #D9C8FF 100%)',
      }}
      aria-label={`${name} avatar`}
    >
      <svg viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden="true">
        <circle cx="32" cy="24" r="12" fill="#4B3B78" />
        <path d="M12 58c1.5-11 9.5-18 20-18s18.5 7 20 18H12Z" fill="#7040E8" />
        <circle cx="32" cy="26" r="9.5" fill="#F2C8A9" />
        <path d="M22.5 23c1-6 6-9.5 11.5-8 3 .8 6 3 6.5 7.5-3-1.5-6-2-9.5-2-3.2 0-6 .8-8.5 2.5Z" fill="#2A233A" />
        <circle cx="28.8" cy="26.5" r="1.1" fill="#24232B" />
        <circle cx="35.2" cy="26.5" r="1.1" fill="#24232B" />
        <path d="M29.2 30.8c1.6 1.2 4 1.2 5.6 0" stroke="#A66552" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </div>
  );
}

export function ClayEmptyState({
  title,
  description,
  actionLabel,
  onAction,
  icon,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon: React.ReactNode;
}) {
  return (
    <div className="clay-card p-10 flex flex-col items-center justify-center text-center max-w-lg mx-auto">
      <div className="clay-icon-tile w-16 h-16 bg-[#F0E9FF] dark:bg-[#2A2147] flex items-center justify-center text-[#8950F5] mb-5">
        {icon}
      </div>
      <h3 className="text-lg font-bold text-[#24232B] dark:text-white">{title}</h3>
      <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-2 leading-relaxed">{description}</p>
      {actionLabel && onAction ? (
        <button type="button" onClick={onAction} className="clay-btn-primary px-5 py-2.5 text-sm font-semibold mt-6 cursor-pointer">
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

export function ClaySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="clay-card-sm p-4 flex items-center gap-4 animate-pulse">
          <div className="w-11 h-11 rounded-2xl bg-[#ECEAF1] dark:bg-[#2C283E] shrink-0" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-1/3 rounded-lg bg-[#ECEAF1] dark:bg-[#2C283E]" />
            <div className="h-2.5 w-1/2 rounded-lg bg-[#F3F1F7] dark:bg-[#231F36]" />
          </div>
          <div className="w-12 h-7 rounded-full bg-[#ECEAF1] dark:bg-[#2C283E]" />
        </div>
      ))}
    </div>
  );
}
