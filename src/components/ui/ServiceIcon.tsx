import React from 'react';
import {
  Activity,
  Bot,
  Braces,
  Clock,
  Code2,
  Database,
  FileSpreadsheet,
  FileText,
  Filter,
  GitBranch,
  GitMerge,
  Globe,
  HardDrive,
  Mail,
  MessageSquare,
  Play,
  Repeat,
  Send,
  Share2,
  Sparkles,
  Table2,
  Webhook,
  Zap,
} from 'lucide-react';

interface ServiceIconProps {
  iconKey: string;
  size?: number;
  className?: string;
}

export function ServiceIcon({ iconKey, size = 22, className = '' }: ServiceIconProps) {
  switch (iconKey) {
    case 'gmail':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H7l5 4.2L17 5h1.5A2.5 2.5 0 0 1 21 7.5v9A2.5 2.5 0 0 1 18.5 19H17V9.8l-5 4.1-5-4.1V19H5.5A2.5 2.5 0 0 1 3 16.5v-9Z" fill="#EA4335" />
          <path d="M3 7.5V16.5A2.5 2.5 0 0 0 5.5 19H7V9.8L3 6.6v.9Z" fill="#4285F4" />
          <path d="M21 7.5V16.5A2.5 2.5 0 0 1 18.5 19H17V9.8l4-3.2v.9Z" fill="#34A853" />
          <path d="M7 5l5 4.2L17 5h1.5L12 10.6 5.5 5H7Z" fill="#FBBC04" fillOpacity="0.25" />
        </svg>
      );
    case 'sheets':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="2.5" width="16" height="19" rx="3" fill="#0F9D58" />
          <rect x="7" y="8" width="10" height="8" rx="1.2" fill="#FFFFFF" fillOpacity="0.95" />
          <path d="M7 12h10M12 8v8" stroke="#0F9D58" strokeWidth="1.4" />
        </svg>
      );
    case 'drive':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M8.5 4h7l5.5 9.5-3.5 6H6.5L3 13.5 8.5 4Z" fill="#4285F4" fillOpacity="0.18" />
          <path d="M8.5 4h7L21 13.5h-7L8.5 4Z" fill="#FBBC04" />
          <path d="M8.5 4L3 13.5l3.5 6 5.5-9.5L8.5 4Z" fill="#0F9D58" />
          <path d="M6.5 19.5h11l3.5-6H10l-3.5 6Z" fill="#4285F4" />
        </svg>
      );
    case 'telegram':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#229ED9" />
          <path d="M16.9 7.8 6.4 11.9c-.7.3-.7.9-.1 1.1l2.7.8 6.2-3.9c.3-.2.6-.1.3.2l-5 4.6-.2 2.9c.3 0 .4-.1.6-.3l1.4-1.3 2.9 2.1c.5.3.9.1 1-.5l1.8-8.6c.2-.8-.3-1.2-.8-1Z" fill="#FFFFFF" />
        </svg>
      );
    case 'slack':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="3" y="10" width="8" height="3" rx="1.5" fill="#36C5F0" />
          <rect x="13" y="11" width="8" height="3" rx="1.5" fill="#ECB22E" />
          <rect x="10" y="3" width="3" height="8" rx="1.5" fill="#2EB67D" />
          <rect x="11" y="13" width="3" height="8" rx="1.5" fill="#E01E5A" />
          <circle cx="9.5" cy="16.5" r="1.7" fill="#E01E5A" />
          <circle cx="14.5" cy="7.5" r="1.7" fill="#2EB67D" />
          <circle cx="7.5" cy="7.5" r="1.7" fill="#36C5F0" />
          <circle cx="16.5" cy="16.5" r="1.7" fill="#ECB22E" />
        </svg>
      );
    case 'discord':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M18.9 6.6A14 14 0 0 0 15.4 5.5l-.4.9a12.8 12.8 0 0 0-6 0l-.4-.9a14 14 0 0 0-3.5 1.1C3 9.7 2.4 12.7 2.7 15.6A14 14 0 0 0 7 17.8l.9-1.4a8.8 8.8 0 0 1-1.4-.7l.3-.3a10.2 10.2 0 0 0 10.4 0l.3.3c-.4.3-.9.5-1.4.7l.9 1.4a14 14 0 0 0 4.3-2.2c.4-3.3-.6-6.3-2.4-9Z" fill="#5865F2" />
          <circle cx="9.2" cy="12.6" r="1.3" fill="#FFFFFF" />
          <circle cx="14.8" cy="12.6" r="1.3" fill="#FFFFFF" />
        </svg>
      );
    case 'notion':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="3.5" width="16" height="17" rx="3" fill="#FFFFFF" stroke="#24232B" strokeWidth="1.8" />
          <path d="M8.5 16.5V7.8l7 8.7V7.8" stroke="#24232B" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'openai':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9.2" stroke="#10A37F" strokeWidth="1.8" strokeDasharray="3.2 2" />
          <path d="M12 6.5a5.5 5.5 0 0 1 4.8 8.2M12 17.5a5.5 5.5 0 0 1-4.8-8.2M7.2 12h9.6" stroke="#10A37F" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case 'gemini':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M12 2.5C12.7 8 16 11.3 21.5 12 16 12.7 12.7 16 12 21.5 11.3 16 8 12.7 2.5 12 8 11.3 11.3 8 12 2.5Z" fill="#438CEB" />
        </svg>
      );
    case 'claude':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9M3 12h18" stroke="#D97757" strokeWidth="2.1" strokeLinecap="round" />
        </svg>
      );
    case 'supabase':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M13.5 3 5.5 13h6.5l-1.5 8 8-10H12l1.5-8Z" fill="#3ECF8E" />
        </svg>
      );
    case 'airtable':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M12 4 4 8l8 4 8-4-8-4Z" fill="#FCB400" />
          <path d="M4 9.5v6L11 19v-6L4 9.5Z" fill="#18BFFF" />
          <path d="M20 9.5v6L13 19v-6l7-3.5Z" fill="#F82B60" />
        </svg>
      );
    case 'postgres':
      return <Database size={size} className={`text-[#336791] ${className}`} />;
    case 'mysql':
      return <Table2 size={size} className={`text-[#00758F] ${className}`} />;
    case 'webhook':
      return <Webhook size={size} className={`text-[#8950F5] ${className}`} />;
    case 'http':
      return <Globe size={size} className={`text-[#438CEB] ${className}`} />;
    case 'schedule':
      return <Clock size={size} className={`text-[#438CEB] ${className}`} />;
    case 'if':
      return <GitBranch size={size} className={`text-[#F2A93B] ${className}`} />;
    case 'switch':
      return <Share2 size={size} className={`text-[#F2A93B] ${className}`} />;
    case 'merge':
      return <GitMerge size={size} className={`text-[#8950F5] ${className}`} />;
    case 'loop':
      return <Repeat size={size} className={`text-[#438CEB] ${className}`} />;
    case 'filter':
      return <Filter size={size} className={`text-[#39B980] ${className}`} />;
    case 'router':
      return <Activity size={size} className={`text-[#8950F5] ${className}`} />;
    case 'code':
      return <Code2 size={size} className={`text-[#438CEB] ${className}`} />;
    case 'json':
      return <Braces size={size} className={`text-[#7040E8] ${className}`} />;
    case 'play':
      return <Play size={size} className={`text-[#8950F5] ${className}`} />;
    case 'file':
      return <FileText size={size} className={`text-[#39B980] ${className}`} />;
    case 'database':
      return <Database size={size} className={`text-[#8950F5] ${className}`} />;
    case 'sparkles':
      return <Sparkles size={size} className={`text-[#8950F5] ${className}`} />;
    case 'email':
      return <Mail size={size} className={`text-[#EA4335] ${className}`} />;
    case 'spreadsheet':
      return <FileSpreadsheet size={size} className={`text-[#39B980] ${className}`} />;
    case 'bot':
      return <Bot size={size} className={`text-[#8950F5] ${className}`} />;
    case 'chat':
      return <MessageSquare size={size} className={`text-[#229ED9] ${className}`} />;
    case 'send':
      return <Send size={size} className={`text-[#229ED9] ${className}`} />;
    case 'hdd':
      return <HardDrive size={size} className={`text-[#438CEB] ${className}`} />;
    default:
      return <Zap size={size} className={`text-[#8950F5] ${className}`} />;
  }
}

export function FlowProLogo({ size = 34 }: { size?: number }) {
  return (
    <div
      className="flex items-center justify-center rounded-xl shrink-0"
      style={{
        width: size,
        height: size,
        background: 'linear-gradient(145deg, #A375FF 0%, #8950F5 55%, #6B3CE3 100%)',
        boxShadow:
          '0 8px 18px -5px rgba(137,80,245,0.5), inset 0 2px 3px rgba(255,255,255,0.45), inset 0 -2px 5px rgba(68,26,170,0.3)',
      }}
      aria-hidden="true"
    >
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="none">
        <path
          d="M13 2.5L5.2 13.1h6.1l-.9 8.4L18.8 10.9h-6.1l.3-8.4Z"
          fill="#FFFFFF"
          fillOpacity="0.96"
        />
      </svg>
    </div>
  );
}

export function ClayLightningHero() {
  return (
    <div className="clay-bolt-tile w-20 h-20 sm:w-24 sm:h-24 flex items-center justify-center shrink-0">
      <svg width="48" height="48" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="boltGrad" x1="12" y1="6" x2="36" y2="42" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#DED0FF" />
          </linearGradient>
        </defs>
        <path
          d="M27.5 6L11.5 27.5H23L20.5 42L36.5 20.5H25L27.5 6Z"
          fill="url(#boltGrad)"
          stroke="rgba(255,255,255,0.65)"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function ClayRobotIllustration({ variant = 'agent', size = 68 }: { variant?: 'agent' | 'error'; size?: number }) {
  const isError = variant === 'error';
  return (
    <div
      className="flex items-center justify-center rounded-[22px] shrink-0 relative"
      style={{
        width: size,
        height: size,
        background: isError
          ? 'linear-gradient(145deg, #F3EDFF 0%, #E7DCFE 100%)'
          : 'linear-gradient(145deg, #EFE8FF 0%, #DFD1FE 100%)',
        boxShadow:
          '0 12px 24px -8px rgba(137,80,245,0.28), inset 0 2px 4px rgba(255,255,255,0.9), inset 0 -3px 6px rgba(137,80,245,0.16)',
      }}
      aria-hidden="true"
    >
      <svg width={size * 0.72} height={size * 0.72} viewBox="0 0 48 48" fill="none">
        <line x1="24" y1="5" x2="24" y2="12" stroke="#8950F5" strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="24" cy="5" r="3" fill={isError ? '#EC5A65' : '#A174FF'} />
        <rect x="8" y="13" width="32" height="25" rx="10" fill="#8950F5" />
        <rect x="13" y="19" width="22" height="12" rx="6" fill="#2A1C54" />
        {isError ? (
          <>
            <path d="M18 23l3.5 3.5m0-3.5L18 26.5M26.5 23l3.5 3.5m0-3.5-3.5 3.5" stroke="#FF808A" strokeWidth="2.2" strokeLinecap="round" />
          </>
        ) : (
          <>
            <circle cx="19.5" cy="25" r="2.7" fill="#63F5C2" />
            <circle cx="28.5" cy="25" r="2.7" fill="#63F5C2" />
          </>
        )}
        <rect x="4" y="21" width="4" height="9" rx="2" fill="#7040E8" />
        <rect x="40" y="21" width="4" height="9" rx="2" fill="#7040E8" />
        <rect x="18" y="40" width="12" height="3.5" rx="1.75" fill="#7040E8" opacity="0.4" />
      </svg>
    </div>
  );
}
