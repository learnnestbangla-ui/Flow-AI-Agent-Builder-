import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Inbox,
  Wrench,
} from 'lucide-react';
import type {
  AgentItem,
  IntegrationItem,
  ModalType,
  NotificationItem,
  PageRoute,
  TemplateItem,
  WorkflowItem,
} from '../types/flowpro';
import {
  ClayAvatar,
  ClayEmptyState,
  ClaySegmented,
  ClaySkeleton,
  ClayToggle,
} from '../components/ui/ClayPrimitives';
import { ClayRobotIllustration, FlowProLogo } from '../components/ui/ServiceIcon';

const SETTINGS_STORAGE_KEY = 'flowpro.settings.v1';

export function SettingsPage({
  darkMode,
  onToggleDark,
  onToast,
  onOpenModal,
}: {
  darkMode: boolean;
  onToggleDark: () => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
  onOpenModal: (m: ModalType) => void;
}) {
  const [tab, setTab] = useState<'general' | 'notifications' | 'appearance' | 'advanced'>('general');
  const [autoSave, setAutoSave] = useState(true);
  const [lang, setLang] = useState('English');
  const [tz, setTz] = useState('Asia/Dhaka');
  const [defaultView, setDefaultView] = useState('Grid');
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [failedAlerts, setFailedAlerts] = useState(true);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      if (typeof parsed.autoSave === 'boolean') setAutoSave(parsed.autoSave);
      if (typeof parsed.lang === 'string') setLang(parsed.lang);
      if (typeof parsed.tz === 'string') setTz(parsed.tz);
      if (typeof parsed.defaultView === 'string') setDefaultView(parsed.defaultView);
      if (typeof parsed.emailAlerts === 'boolean') setEmailAlerts(parsed.emailAlerts);
      if (typeof parsed.failedAlerts === 'boolean') setFailedAlerts(parsed.failedAlerts);
    } catch { /* Keep defaults when browser-local settings cannot be read. */ }
  }, []);

  const handleSave = () => {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ autoSave, lang, tz, defaultView, emailAlerts, failedAlerts }));
      onToast('Preferences saved in this browser.', 'success');
    } catch { onToast('Browser storage is unavailable; preferences were not saved.', 'error'); }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
          Settings
        </h1>
        <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">
          Configure workspace preferences, appearance, notifications, and language.
        </p>
      </div>

      {/* Matches Reference 2 #12 Settings Page */}
      <div className="clay-card p-6 sm:p-8 space-y-6">
        <div className="overflow-x-auto pb-1">
          <ClaySegmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'general', label: 'General' },
              { value: 'notifications', label: 'Notifications' },
              { value: 'appearance', label: 'Appearance' },
              { value: 'advanced', label: 'Advanced' },
            ]}
          />
        </div>

        {tab === 'general' ? (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 clay-inset p-4 rounded-2xl">
              <label htmlFor="set-lang" className="text-sm font-bold">Language</label>
              <select id="set-lang" value={lang} onChange={(e) => setLang(e.target.value)} className="clay-input h-10 px-3 text-sm sm:w-56">
                <option>English</option>
                <option>Bengali</option>
                <option>Spanish</option>
                <option>German</option>
                <option>Japanese</option>
              </select>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 clay-inset p-4 rounded-2xl">
              <label htmlFor="set-tz" className="text-sm font-bold">Timezone</label>
              <select id="set-tz" value={tz} onChange={(e) => setTz(e.target.value)} className="clay-input h-10 px-3 text-sm sm:w-56">
                <option>Asia/Dhaka</option>
                <option>UTC</option>
                <option>America/Los_Angeles</option>
                <option>Europe/London</option>
              </select>
            </div>
            <div className="flex items-center justify-between gap-2 clay-inset p-4 rounded-2xl">
              <div>
                <p className="text-sm font-bold">Auto Save</p>
                <p className="text-xs text-[#757282] dark:text-[#B7B3C7]">Automatically save canvas edits</p>
              </div>
              <ClayToggle checked={autoSave} color="purple" label="Auto Save" onChange={setAutoSave} />
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 clay-inset p-4 rounded-2xl">
              <label htmlFor="set-view" className="text-sm font-bold">Default View</label>
              <select id="set-view" value={defaultView} onChange={(e) => setDefaultView(e.target.value)} className="clay-input h-10 px-3 text-sm sm:w-56">
                <option>Grid</option>
                <option>List</option>
                <option>Compact</option>
              </select>
            </div>
          </div>
        ) : null}

        {tab === 'notifications' ? (
          <div className="space-y-3.5">
            <div className="clay-inset p-4 rounded-2xl flex items-center justify-between">
              <div>
                <p className="text-sm font-bold">Email summaries</p>
                <p className="text-xs text-[#757282]">Weekly workflow performance digest</p>
              </div>
              <ClayToggle checked={emailAlerts} color="purple" label="Email summaries" onChange={setEmailAlerts} />
            </div>
            <div className="clay-inset p-4 rounded-2xl flex items-center justify-between">
              <div>
                <p className="text-sm font-bold">Execution failure alerts</p>
                <p className="text-xs text-[#757282]">Notify immediately on HTTP errors</p>
              </div>
              <ClayToggle checked={failedAlerts} color="purple" label="Execution failure alerts" onChange={setFailedAlerts} />
            </div>
          </div>
        ) : null}

        {tab === 'appearance' ? (
          <div className="space-y-4">
            <div className="clay-inset p-4 rounded-2xl flex items-center justify-between">
              <div>
                <p className="text-sm font-bold">Dark Mode</p>
                <p className="text-xs text-[#757282]">Toggle between pure white Claymorphism & dark studio</p>
              </div>
              <ClayToggle checked={darkMode} color="purple" label="Dark Mode" onChange={onToggleDark} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => darkMode && onToggleDark()}
                className={`p-5 rounded-2xl border text-center font-bold text-sm cursor-pointer ${
                  !darkMode ? 'bg-white border-[#8950F5] ring-2 ring-[#8950F5]/30' : 'clay-inset border-transparent'
                }`}
              >
                Light Clay (Default)
              </button>
              <button
                type="button"
                onClick={() => !darkMode && onToggleDark()}
                className={`p-5 rounded-2xl border text-center font-bold text-sm cursor-pointer ${
                  darkMode ? 'bg-[#1C1A29] text-white border-[#8950F5] ring-2 ring-[#8950F5]/30' : 'clay-inset border-transparent'
                }`}
              >
                Dark Studio
              </button>
            </div>
          </div>
        ) : null}

        {tab === 'advanced' ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'shortcuts' })}
              className="clay-btn-secondary w-full py-3 px-4 text-sm font-semibold text-left cursor-pointer"
            >
              View Keyboard Shortcuts →
            </button>
            <button
              type="button"
              onClick={() => onOpenModal({ type: 'feedback' })}
              className="clay-btn-secondary w-full py-3 px-4 text-sm font-semibold text-left cursor-pointer"
            >
              Send UI/UX Feedback →
            </button>
          </div>
        ) : null}

        <p className="text-xs text-[#92909D]">Preferences are stored in this browser only. Email delivery is not configured.</p>
        <button
          type="button"
          onClick={handleSave}
          className="clay-btn-primary w-full py-3.5 text-sm font-bold cursor-pointer"
        >
          Save Browser Preferences
        </button>
      </div>
    </div>
  );
}

export function GlobalSearchPage({
  query,
  workflows,
  agents,
  integrations,
  templates,
  onNavigate,
}: {
  query: string;
  workflows: WorkflowItem[];
  agents: AgentItem[];
  integrations: IntegrationItem[];
  templates: TemplateItem[];
  onNavigate: (r: PageRoute) => void;
}) {
  const q = query.trim().toLowerCase();
  const wfHits = workflows.filter((w) => !q || w.name.toLowerCase().includes(q));
  const agHits = agents.filter((a) => !q || a.name.toLowerCase().includes(q));
  const intHits = integrations.filter((i) => !q || i.name.toLowerCase().includes(q));
  const tplHits = templates.filter((t) => !q || t.name.toLowerCase().includes(q));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold">Global Search Results</h1>
        <p className="text-sm text-[#757282] mt-1">
          Showing matches {q ? `for "${query}"` : 'across Demo Workspace'}
        </p>
      </div>
      <div className="grid md:grid-cols-2 gap-5">
        <div className="clay-card p-5 space-y-2.5">
          <h2 className="text-base font-extrabold">Workflows ({wfHits.length})</h2>
          {wfHits.map((w) => (
            <button key={w.id} type="button" onClick={() => onNavigate('workflows')} className="w-full clay-inset p-3 rounded-xl text-left text-sm font-semibold hover:text-[#8950F5] cursor-pointer">
              {w.name}
            </button>
          ))}
        </div>
        <div className="clay-card p-5 space-y-2.5">
          <h2 className="text-base font-extrabold">AI Agents ({agHits.length})</h2>
          {agHits.map((a) => (
            <button key={a.id} type="button" onClick={() => onNavigate('agents')} className="w-full clay-inset p-3 rounded-xl text-left text-sm font-semibold hover:text-[#8950F5] cursor-pointer">
              {a.name}
            </button>
          ))}
        </div>
        <div className="clay-card p-5 space-y-2.5">
          <h2 className="text-base font-extrabold">Integrations ({intHits.length})</h2>
          {intHits.slice(0, 6).map((i) => (
            <button key={i.id} type="button" onClick={() => onNavigate('integrations')} className="w-full clay-inset p-3 rounded-xl text-left text-sm font-semibold hover:text-[#8950F5] cursor-pointer">
              {i.name}
            </button>
          ))}
        </div>
        <div className="clay-card p-5 space-y-2.5">
          <h2 className="text-base font-extrabold">Templates ({tplHits.length})</h2>
          {tplHits.slice(0, 6).map((t) => (
            <button key={t.id} type="button" onClick={() => onNavigate('templates')} className="w-full clay-inset p-3 rounded-xl text-left text-sm font-semibold hover:text-[#8950F5] cursor-pointer">
              {t.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function NotificationsCenterPage({
  notifications,
  onMarkAllRead,
}: {
  notifications: NotificationItem[];
  onMarkAllRead: () => void;
}) {
  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl sm:text-3xl font-extrabold">Notifications Center</h1>
        <button type="button" onClick={onMarkAllRead} className="clay-btn-secondary px-4 py-2 text-xs font-bold cursor-pointer">
          Mark all read
        </button>
      </div>
      <div className="space-y-3">
        {notifications.map((n) => (
          <div key={n.id} className="clay-card-sm p-4 sm:p-5 flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-extrabold text-[#24232B] dark:text-white">{n.title}</p>
              <p className="text-xs sm:text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">{n.description}</p>
            </div>
            <span className="text-xs text-[#92909D] whitespace-nowrap">{n.time}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProfileAndInfoPage({
  mode,
  onNavigate,
}: {
  mode: 'profile' | 'help' | 'docs' | 'about' | 'states' | 'not-found' | 'maintenance';
  onNavigate: (r: PageRoute) => void;
}) {
  if (mode === 'profile') {
    return (
      <div className="clay-card p-8 max-w-2xl space-y-6">
        <div className="flex items-center gap-5">
          <ClayAvatar name="Islam" size={76} />
          <div>
            <h1 className="text-2xl font-extrabold">Islam</h1>
            <p className="text-sm text-[#757282]">Demo profile only · not an authenticated user</p>
            <p className="text-xs text-[#8950F5] font-semibold mt-1">UI Preview Profile (No account system)</p>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4 text-sm">
          <div className="clay-inset p-4 rounded-2xl">
            <p className="text-xs text-[#92909D]">Role</p>
            <p className="font-bold mt-1">Workspace Owner</p>
          </div>
          <div className="clay-inset p-4 rounded-2xl">
            <p className="text-xs text-[#92909D]">Active Plan</p>
            <p className="font-bold mt-1 text-[#8950F5]">Pro Preview</p>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'about') {
    return (
      <div className="clay-card p-8 max-w-2xl space-y-4">
        <div className="flex items-center gap-3">
          <FlowProLogo size={44} />
          <div>
            <h1 className="text-2xl font-extrabold">About FlowPro</h1>
            <p className="text-xs text-[#8950F5] font-semibold">Visual Automation & AI Agent Studio</p>
          </div>
        </div>
        <p className="text-sm text-[#757282] dark:text-[#B7B3C7] leading-relaxed">
          FlowPro brings visual workflow automation, multi-agent AI orchestration, developer code utilities,
          and sketching workspaces together in a unified 100% Claymorphism experience.
        </p>
      </div>
    );
  }

  if (mode === 'docs' || mode === 'help') {
    return (
      <div className="space-y-6 max-w-4xl">
        <h1 className="text-2xl sm:text-3xl font-extrabold">{mode === 'docs' ? 'Documentation' : 'Help Center'}</h1>
        <div className="grid sm:grid-cols-2 gap-5">
          {[
            { title: 'Visual Workflow Builder', desc: 'Learn how to drag nodes, wire edges, and inspect configurations.' },
            { title: 'AI Agent Builder', desc: 'Combine LLMs, memory windows, tools, and knowledge sources.' },
            { title: 'Node Library Guide', desc: 'Reference docs for Triggers, Actions, Logic, and AI nodes.' },
            { title: 'Integrations & Credentials', desc: 'Overview of OAuth previews, API keys, and custom webhooks.' },
          ].map((doc) => (
            <div key={doc.title} className="clay-card-sm p-6 space-y-2">
              <BookOpen size={20} className="text-[#8950F5]" />
              <h2 className="text-base font-extrabold">{doc.title}</h2>
              <p className="text-xs sm:text-sm text-[#757282] dark:text-[#B7B3C7]">{doc.desc}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (mode === 'states') {
    return (
      <div className="space-y-8">
        <h1 className="text-2xl sm:text-3xl font-extrabold">UI States Gallery</h1>
        <div className="grid lg:grid-cols-2 gap-6 items-start">
          <ClayEmptyState
            title="No items yet"
            description="Your workspace list is empty. Create a workflow or explore templates to get started."
            actionLabel="Go Home"
            onAction={() => onNavigate('home')}
            icon={<Inbox size={26} />}
          />
          <div className="clay-card p-6 space-y-4">
            <h2 className="text-base font-extrabold">Loading Skeleton</h2>
            <ClaySkeleton rows={3} />
          </div>
          <div className="clay-card p-8 text-center space-y-3">
            <div className="w-16 h-16 rounded-full bg-[#39B980] text-white flex items-center justify-center mx-auto shadow-lg">
              <CheckCircle2 size={32} />
            </div>
            <h2 className="text-xl font-extrabold">Success!</h2>
            <p className="text-sm text-[#757282]">Workflow saved successfully.</p>
          </div>
          <div className="clay-card p-8 text-center space-y-3 flex flex-col items-center">
            <ClayRobotIllustration variant="error" size={76} />
            <h2 className="text-xl font-extrabold">Something went wrong!</h2>
            <p className="text-sm text-[#757282]">Please try again later.</p>
            <div className="flex gap-3 mt-2">
              <button type="button" onClick={() => onNavigate('home')} className="clay-btn-primary px-5 py-2 text-xs font-bold cursor-pointer">Try Again</button>
              <button type="button" onClick={() => onNavigate('home')} className="clay-btn-secondary px-5 py-2 text-xs font-bold cursor-pointer">Go Home</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'maintenance') {
    return (
      <div className="clay-card p-10 max-w-lg mx-auto text-center space-y-4 mt-8">
        <div className="clay-icon-tile w-16 h-16 bg-[#FEF6E2] text-[#D48A18] flex items-center justify-center mx-auto">
          <Wrench size={30} />
        </div>
        <h1 className="text-2xl font-extrabold">Scheduled Maintenance</h1>
        <p className="text-sm text-[#757282]">FlowPro preview studio is performing a brief visual upgrade. Be right back!</p>
        <button type="button" onClick={() => onNavigate('home')} className="clay-btn-primary px-6 py-2.5 text-sm font-bold cursor-pointer">
          Return to Dashboard
        </button>
      </div>
    );
  }

  // 404 page matching Reference 2 #20 Error Page style
  return (
    <div className="clay-card p-10 max-w-md mx-auto text-center space-y-4 mt-8 flex flex-col items-center">
      <div className="relative">
        <ClayRobotIllustration variant="error" size={88} />
        <span className="absolute -bottom-1 -right-2 w-8 h-8 rounded-full bg-[#FEF4D9] text-[#F2A93B] flex items-center justify-center shadow-md">
          <AlertTriangle size={18} />
        </span>
      </div>
      <h1 className="text-2xl font-extrabold text-[#24232B] dark:text-white">Something went wrong!</h1>
      <p className="text-sm text-[#757282] dark:text-[#B7B3C7]">We couldn’t find that page (404). Please head back home.</p>
      <div className="flex gap-3 pt-2">
        <button type="button" onClick={() => onNavigate('home')} className="clay-btn-primary px-5 py-2.5 text-sm font-bold cursor-pointer">
          Try Again
        </button>
        <button type="button" onClick={() => onNavigate('home')} className="clay-btn-secondary px-5 py-2.5 text-sm font-bold cursor-pointer">
          Go Home
        </button>
      </div>
    </div>
  );
}
